// v55.83-AHL — transfers the Wave / QuickBooks way, server side (Max 13 Dec 2026: "transfers between company bank accounts have to work the
// way they work with wave or quickbooks and accepted by accounting standards"; "make sure that the transfers are aligned and they're working
// and they're not double counted … or we have to make a list of those transfers to fix them in the system").
//   transferCheck   READ ONLY: every Hub bank line marked as a transfer (KTC, Nextrade, RTM), each with what is wrong and the fix
//   pairLines       one transfer, two sides (KTC: the same guards as KTC transactions' pairing; Nextrade / RTM: hub_company_pair_transfer)
//   unpairGroup     both sides back to no category (KTC now does what Nextrade / RTM always did)
//   recategorize    takes "Transfer" off one line that is not paired (another category, or none)
//   recordOther     the other side is an account that is not in the Hub: its name is kept on the line (needs the AHL database update)
//   autoPair        after a line is marked as a transfer: when exactly one line matches (same amount, other way, within 3 days, another own
//                   account, no category or a rule's, or marked as a transfer too), the two are paired; otherwise it waits on the check
// Every change: one history row per line (category_change) + an audit row. Nothing is ever deleted. SWC-safe: var + string concatenation.
import { randomUUID } from 'crypto';
import { CATEGORY_COMPANY_IDS, recordCategoryChange, categoriesNow, setKtcLine, setCompanyLine } from './category-hub-server';
import { checkTransfers, transferCounts, sidesFor, isTransferLine, isOwnTransferLine, catOf, TRANSFER_DAYS } from './transfer-check';
import { isTransferCategory } from './category-rules';
import { realAccounts, realKeyOf } from './duplicate-detect';
import { loadBankAccounts } from './duplicates-server';
import { autoReviewIfComplete } from './bank-allocation-server';
import { audit } from './audit-server';

var COMPANY_OF = {}; Object.keys(CATEGORY_COMPANY_IDS).forEach(function (k) { COMPANY_OF[CATEGORY_COMPANY_IDS[k]] = k; });
var COLS = 'id, date, posted_date, amount_abs, direction, account_id, name, merchant_name, classification, category_source, company_category, company_category_source, transfer_group_id, pending, review_status, wave_business_id';
export var TRANSFERS_SQL_MISSING = 'Recording an account that is not in the Hub needs one database update first (sql/v55-83-AHL-transfers.sql). Nothing was changed.';
function addDays(d, n) { return new Date(Date.parse(String(d).substring(0, 10) + 'T00:00:00Z') + n * 86400000).toISOString().substring(0, 10); }
function isUuid(x) { return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(x || '')); }
function withCompany(rows) { return (rows || []).filter(function (r) { return COMPANY_OF[r.wave_business_id]; }).map(function (r) { return Object.assign({}, r, { company: COMPANY_OF[r.wave_business_id] }); }); }

// { 'company:key': kind } and the transfer keys of each company
export async function transferKinds(db) {
  var kinds = {}; var keys = { ktc: ['transfer'], nextrade: ['own_transfer', 'card_payment'], rtm: ['own_transfer', 'card_payment'] };
  var k = await db.from('expense_categories').select('key, kind');
  if (k.error) { return { error: k.error }; }
  (k.data || []).forEach(function (c) { kinds['ktc:' + c.key] = c.kind || null; if (c.kind === 'transfer' && keys.ktc.indexOf(c.key) < 0) { keys.ktc.push(c.key); } });
  var c2 = await db.from('company_categories').select('company_id, key, kind').in('company_id', [CATEGORY_COMPANY_IDS.nextrade, CATEGORY_COMPANY_IDS.rtm]);
  if (c2.error) { return { error: c2.error }; }
  (c2.data || []).forEach(function (c) { var co = COMPANY_OF[c.company_id]; kinds[co + ':' + c.key] = c.kind || null; if (c.kind === 'transfer' && keys[co].indexOf(c.key) < 0) { keys[co].push(c.key); } });
  return { kinds: kinds, keys: keys };
}
export async function accountMap(db) {
  var a = await db.from('plaid_accounts').select('plaid_account_id, name, mask, type, wave_business_id');
  if (a.error) { return { error: a.error }; }
  var out = {}; (a.data || []).forEach(function (x) { out[x.plaid_account_id] = { type: x.type || null, label: (x.name || 'Account') + (x.mask ? ' ••' + x.mask : ''), company: COMPANY_OF[x.wave_business_id] || null }; });
  return { map: out };
}
async function readPaged(build) {
  var out = [];
  for (var pg = 0; pg < 20; pg++) {
    var r = await build().order('date', { ascending: false }).order('id', { ascending: true }).range(pg * 1000, pg * 1000 + 999);
    if (r.error) { return { error: r.error }; }
    out = out.concat(r.data || []); if (!r.data || r.data.length < 1000) { break; }
  }
  return { data: out };
}

// o: { visible, floor, withOther (the AHL column is there) } → { rows, counts, accounts_outside }
export async function transferCheck(db, o) {
  var opts = o || {};
  var tk = await transferKinds(db); if (tk.error) { return { error: 'The categories could not be read.' }; }
  var am = await accountMap(db); if (am.error) { return { error: 'The bank accounts could not be read.' }; }
  var cols = COLS + (opts.withOther ? ', transfer_other_account_name' : '');
  var cos = [CATEGORY_COMPANY_IDS.nextrade, CATEGORY_COMPANY_IDS.rtm]; var three = [CATEGORY_COMPANY_IDS.ktc].concat(cos);
  var coKeys = tk.keys.nextrade.concat(tk.keys.rtm.filter(function (k) { return tk.keys.nextrade.indexOf(k) < 0; }));
  var ktcM = await readPaged(function () { return db.from('bank_transactions').select(cols).eq('wave_business_id', CATEGORY_COMPANY_IDS.ktc).in('classification', tk.keys.ktc); });
  var coM = await readPaged(function () { return db.from('bank_transactions').select(cols).in('wave_business_id', cos).in('company_category', coKeys); });
  var grM = await readPaged(function () { return db.from('bank_transactions').select(cols).in('wave_business_id', three).not('transfer_group_id', 'is', null); });
  if (ktcM.error || coM.error || grM.error) { return { error: 'The bank lines could not be read.' }; }
  var marked = withCompany(ktcM.data.concat(coM.data, grM.data));
  // the lines that could be the other side: the same amounts, within 3 days of the marked lines, in any of the three companies
  var amounts = {}; var lo = null; var hi = null;
  marked.forEach(function (l) { amounts[Math.round((Number(l.amount_abs) || 0) * 100)] = true; var d = String(l.posted_date || l.date || '').substring(0, 10); if (!lo || d < lo) { lo = d; } if (!hi || d > hi) { hi = d; } });
  var pool = [];
  var amts = Object.keys(amounts);
  for (var i = 0; i < amts.length && lo; i += 100) {
    var chunk = amts.slice(i, i + 100).map(function (c) { return Number(c) / 100; });
    var pr = await readPaged(function () { return db.from('bank_transactions').select(cols).in('wave_business_id', three).in('amount_abs', chunk).gte('date', addDays(lo, -TRANSFER_DAYS - 2)).lte('date', addDays(hi, TRANSFER_DAYS + 2)); });
    if (pr.error) { return { error: 'The bank lines could not be read.' }; }
    pool = pool.concat(withCompany(pr.data));
  }
  var seen = {}; var all = [];
  marked.concat(pool).forEach(function (l) { if (!seen[l.id]) { seen[l.id] = true; all.push(l); } });
  // private accounts and the visibility window: a line the person may not see is neither listed nor offered
  all = all.filter(function (l) { return (!opts.visible || opts.visible(l)) && (!opts.floor || String(l.posted_date || l.date || '') >= opts.floor); });
  var rows = checkTransfers({ lines: all, kinds: tk.kinds, accounts: am.map });
  rows.forEach(function (r) { if (r.flag === 'paired_ok' || (r.other && r.other.company === r.company)) { r.kind_words = r.kind_words || null; } });
  return { rows: rows, counts: transferCounts(rows) };
}

// o: { id, company, wide (±90 days, any amount), q (words / amount / date), visible, withOther } → the lines that can be this transfer's other side
export async function transferSides(db, o) {
  if (!isUuid(o.id)) { return { error: 'Pick a line.', status: 400 }; }
  var lr = await linesById(db, [o.id]);
  if (lr.error) { return { error: 'The line could not be read.', status: 503 }; }
  var l = lr.data[0];
  if (!l || l.company !== o.company || (o.visible && !o.visible(l))) { return { error: 'That line was not found.', status: 404 }; }
  if (l.transfer_group_id) { return { error: 'This line is already paired — unpair it first.', status: 409 }; }
  var wide = o.wide === true; var span = wide ? 90 : TRANSFER_DAYS; var d = String(l.posted_date || l.date || '').substring(0, 10);
  var cq = db.from('bank_transactions').select(COLS).eq('wave_business_id', CATEGORY_COMPANY_IDS[l.company]).eq('direction', l.direction === 'out' ? 'in' : 'out')
    .gte('date', addDays(d, -span - (wide ? 0 : 2))).lte('date', addDays(d, span + (wide ? 0 : 2))).is('transfer_group_id', null).neq('pending', true);
  if (!wide) { cq = cq.gte('amount_abs', (Number(l.amount_abs) || 0) - 0.005).lte('amount_abs', (Number(l.amount_abs) || 0) + 0.005); }
  var cr = await cq.order('date', { ascending: false }).limit(wide ? 400 : 40);
  if (cr.error) { return { error: 'The other accounts’ lines could not be read.', status: 503 }; }
  var real = realAccounts(await loadBankAccounts(db)); var am = await accountMap(db); var acc = am.map || {};
  var list = withCompany(cr.data).filter(function (c) { return c.review_status !== 'duplicate' && c.account_id && realKeyOf(c.account_id, real) !== realKeyOf(l.account_id, real) && (!o.visible || o.visible(c)); });
  if (!wide) { list = sidesFor(l, list); }
  var qq = String(o.q || '').trim().toLowerCase();
  if (qq) { list = list.filter(function (c) { return (String(c.merchant_name || '') + ' ' + String(c.name || '') + ' ' + (Number(c.amount_abs) || 0).toFixed(2) + ' ' + String(c.date || '') + ' ' + ((acc[c.account_id] || {}).label || '')).toLowerCase().indexOf(qq) >= 0; }); }
  var amt = Number(l.amount_abs) || 0;
  if (wide) { list.sort(function (a, b) { return Math.abs((Number(a.amount_abs) || 0) - amt) - Math.abs((Number(b.amount_abs) || 0) - amt); }); list = list.slice(0, 40); }
  var view = function (c) { return { id: c.id, date: String(c.posted_date || c.date || '').substring(0, 10), amount: Number(c.amount_abs) || 0, direction: c.direction, account: (acc[c.account_id] || {}).label || null,
    card: (acc[c.account_id] || {}).type === 'credit', text: (String(c.merchant_name || '') + ' ' + String(c.name || '')).trim().substring(0, 120), category: catOf(c), same_amount: Math.abs((Number(c.amount_abs) || 0) - amt) <= 0.005 }; };
  return { line: Object.assign(view(l), { own_transfer: isOwnTransferLine(l), company: l.company }), candidates: list.map(view), wide: wide };
}

async function linesById(db, ids) {
  var r = await db.from('bank_transactions').select(COLS).in('id', ids);
  if (r.error) { return { error: r.error }; }
  return { data: withCompany(r.data) };
}

// o: { by, a, b, scope (privateScope), visible, screen } — both sides become ONE transfer
export async function pairLines(db, o) {
  if (!isUuid(o.a) || !isUuid(o.b) || o.a === o.b) { return { error: 'Pick two different lines.', status: 400 }; }
  var lr = await linesById(db, [o.a, o.b]);
  if (lr.error) { return { error: 'The two lines could not be read. Nothing was changed.', status: 503 }; }
  if (lr.data.length !== 2 || (o.visible && lr.data.some(function (l) { return !o.visible(l); }))) { return { error: 'Both lines must be lines you can see.', status: 404 }; }
  var A = lr.data[0]; var B = lr.data[1];
  if (o.company && (A.company !== o.company && B.company !== o.company)) { return { error: 'Both lines must be lines you can see.', status: 404 }; }
  if (A.company !== B.company) { return { error: A.company === 'rtm' || B.company === 'rtm' ? 'Money between KTC and RTM is not a transfer between own accounts (KTC → RTM is fees). Nothing was changed.' : 'These two lines belong to different companies — that is not a transfer between own accounts. Nothing was changed.', status: 409 }; }
  if (A.pending === true || B.pending === true) { return { error: 'A line is still pending — pair it once it settles. Nothing was changed.', status: 409 }; }
  if (A.review_status === 'duplicate' || B.review_status === 'duplicate') { return { error: 'One of them is a marked duplicate copy — pair the original. Nothing was changed.', status: 409 }; }
  if (A.transfer_group_id || B.transfer_group_id) { return { error: 'One of them is already paired — unpair it first. Nothing was changed.', status: 409 }; }
  if (A.direction === B.direction) { return { error: 'A transfer needs one money-out line and one money-in line. Nothing was changed.', status: 409 }; }
  if (Math.abs((Number(A.amount_abs) || 0) - (Number(B.amount_abs) || 0)) > 0.005) { return { error: 'The amounts differ — a transfer has the same amount on both sides. Nothing was changed.', status: 409 }; }
  var real = realAccounts(await loadBankAccounts(db));
  if (!A.account_id || !B.account_id || realKeyOf(A.account_id, real) === realKeyOf(B.account_id, real)) { return { error: 'Both lines are in the same bank account — that is not a transfer. Nothing was changed.', status: 409 }; }
  var company = A.company; var before = {}; before[A.id] = catOf(A); before[B.id] = catOf(B);
  var key = 'transfer'; var gid = null;
  if (company === 'ktc') {
    gid = randomUUID();
    var up = await db.from('bank_transactions').update({ transfer_group_id: gid, classification: 'transfer', category_source: 'classification', updated_by: o.by })
      .in('id', [A.id, B.id]).is('transfer_group_id', null).select('id');
    if (up.error) { return { error: 'Not saved (' + up.error.message + '). Nothing was changed.', status: 500 }; }
    if (!up.data || up.data.length !== 2) {
      if (up.data && up.data.length === 1) { await db.from('bank_transactions').update({ transfer_group_id: null, classification: before[up.data[0].id], category_source: before[up.data[0].id] ? 'classification' : null }).eq('id', up.data[0].id).eq('transfer_group_id', gid); }
      return { error: 'Someone changed one of these lines a moment ago — refresh. Nothing was changed.', status: 409 };
    }
    try { await autoReviewIfComplete(db, [A.id, B.id], o.by); } catch (eR) { /* reviewing is best effort, as on KTC transactions */ }
    await audit(db, o.by, 'transfer_paired', 'bank_transaction', A.id + '+' + B.id, { transfer_group_id: gid, via: o.screen || 'transfers' });
  } else {
    var sc = o.scope || {};
    var rp = await db.rpc('hub_company_pair_transfer', { p: { a: A.id, b: B.id, company_id: CATEGORY_COMPANY_IDS[company], actor: o.by, hidden_accounts: sc.all ? null : Object.keys(sc.hidden || {}), restricted: !sc.all } });
    if (rp.error) { var m = String(rp.error.message || ''); return { error: /HUB_GUARD:/.test(m) ? m.replace(/^[\s\S]*HUB_GUARD:\s*/, '') + ' Nothing was changed.' : 'Not saved (' + (m || 'database error') + '). Nothing was changed.', status: 409 }; }
    gid = rp.data && rp.data.transfer_group_id; key = (rp.data && rp.data.category) || 'own_transfer';
  }
  var ch = await recordCategoryChange(db, o.by, { company: company, screen: o.screen || 'transfers', after: key, lines: [{ id: A.id, before: before[A.id] }, { id: B.id, before: before[B.id] }], extra: { transfer_group_id: gid, paired: true } });
  return { paired: [A.id, B.id], transfer_group_id: gid, category: key, change_id: ch.change_id };
}

// o: { by, group_id, scope, visible, screen } — both sides back to no category (KTC too, like Nextrade / RTM)
export async function unpairGroup(db, o) {
  if (!isUuid(o.group_id)) { return { error: 'Which transfer?', status: 400 }; }
  var g = await db.from('bank_transactions').select(COLS).eq('transfer_group_id', o.group_id);
  if (g.error) { return { error: 'The transfer could not be read. Nothing was changed.', status: 503 }; }
  var lines = withCompany(g.data);
  if (!lines.length) { return { error: 'That transfer was not found (maybe already unpaired) — refresh.', status: 404 }; }
  if (o.visible && lines.some(function (l) { return !o.visible(l); })) { return { error: 'One side of this transfer is in an account you cannot see — only someone who sees it can unpair it.', status: 403 }; }
  if (o.company && !lines.some(function (l) { return l.company === o.company; })) { return { error: 'That transfer was not found.', status: 404 }; }
  var company = lines[0].company;
  if (lines.some(function (l) { return l.company !== company; })) { company = 'mixed'; }
  if (company === 'ktc' || company === 'mixed') {
    var ktcIds = lines.filter(function (l) { return l.company === 'ktc'; }).map(function (l) { return l.id; });
    var up = await db.from('bank_transactions').update({ transfer_group_id: null, classification: null, category_source: 'cleared', updated_by: o.by }).in('id', ktcIds).eq('transfer_group_id', o.group_id).select('id');
    if (up.error) { return { error: 'Not saved (' + up.error.message + '). Nothing was changed.', status: 500 }; }
    var other = lines.filter(function (l) { return l.company !== 'ktc'; }).map(function (l) { return l.id; });
    if (other.length) { await db.from('bank_transactions').update({ transfer_group_id: null }).in('id', other).eq('transfer_group_id', o.group_id); }
    await audit(db, o.by, 'transfer_unpaired', 'transfer_group', o.group_id, { legs: lines.length, cleared: true, via: o.screen || 'transfers' });
    await recordCategoryChange(db, o.by, { company: 'ktc', screen: o.screen || 'transfers', after: null, lines: lines.filter(function (l) { return l.company === 'ktc'; }).map(function (l) { return { id: l.id, before: catOf(l) }; }), extra: { unpaired: o.group_id } });
    return { unpaired: lines.length };
  }
  var sc = o.scope || {};
  var rp = await db.rpc('hub_company_unpair_transfer', { p: { transfer_group_id: o.group_id, company_id: CATEGORY_COMPANY_IDS[company], actor: o.by, hidden_accounts: sc.all ? null : Object.keys(sc.hidden || {}), restricted: !sc.all } });
  if (rp.error) { var m = String(rp.error.message || ''); return { error: /HUB_GUARD:/.test(m) ? m.replace(/^[\s\S]*HUB_GUARD:\s*/, '') + ' Nothing was changed.' : 'Not saved (' + (m || 'database error') + '). Nothing was changed.', status: 409 }; }
  await recordCategoryChange(db, o.by, { company: company, screen: o.screen || 'transfers', after: null, lines: lines.map(function (l) { return { id: l.id, before: catOf(l) }; }), extra: { unpaired: o.group_id } });
  return { unpaired: lines.length };
}

// o: { by, id, category_key (null = none), visible, allowPayroll, screen } — "Transfer" off a line that is not paired
export async function recategorize(db, o) {
  if (!isUuid(o.id)) { return { error: 'Pick a line.', status: 400 }; }
  var lr = await linesById(db, [o.id]);
  if (lr.error) { return { error: 'The line could not be read. Nothing was changed.', status: 503 }; }
  var l = lr.data[0];
  if (!l || (o.company && l.company !== o.company) || (o.visible && !o.visible(l))) { return { error: 'That line was not found.', status: 404 }; }
  if (l.transfer_group_id) { return { error: 'This line is paired — unpair it first. Nothing was changed.', status: 409 }; }
  var key = o.category_key || null;
  if (key && isTransferCategory(l.company, key)) { return { error: 'Pick a category that is not a transfer (or none).', status: 400 }; }
  var res;
  if (l.company === 'ktc') {
    if (key) { var k = await db.from('expense_categories').select('key, kind').eq('key', key).limit(1); if (k.error || !(k.data || []).length) { return { error: 'Pick one of KTC’s categories.', status: 400 }; } if (k.data[0].kind === 'transfer') { return { error: 'Pick a category that is not a transfer (or none).', status: 400 }; } }
    res = await setKtcLine(db, o.by, l, key, { expected: catOf(l) });
  } else {
    var cat = null;
    if (key) { var c = await db.from('company_categories').select('key, label, kind, is_payroll, active, direction').eq('company_id', CATEGORY_COMPANY_IDS[l.company]).eq('key', key).limit(1); if (c.error || !(c.data || []).length || c.data[0].active === false) { return { error: 'Pick one of the company’s categories.', status: 400 }; } cat = c.data[0]; if (cat.kind === 'transfer') { return { error: 'Pick a category that is not a transfer (or none).', status: 400 }; } }
    res = await setCompanyLine(db, o.by, l.company, l, cat, { expected: catOf(l), allowPayroll: o.allowPayroll === true });
  }
  if (!res.ok) { return { error: res.code === 'changed' ? 'The line changed a moment ago — refresh. Nothing was changed.' : (res.error || 'Not saved.'), status: 409 }; }
  var ch = await recordCategoryChange(db, o.by, { company: l.company, screen: o.screen || 'transfers', after: key, lines: [{ id: l.id, before: catOf(l) }] });
  return { id: l.id, category_key: key, change_id: ch.change_id };
}

// o: { by, id, name, visible } — the other side is an account outside the Hub: its name stays on the line (the line stays a transfer)
export async function recordOther(db, o) {
  if (!isUuid(o.id)) { return { error: 'Pick a line.', status: 400 }; }
  var name = String(o.name || '').trim().substring(0, 120);
  if (name.length < 3) { return { error: 'Type the other account’s name (for example “Savings ••1234”).', status: 400 }; }
  var lr = await linesById(db, [o.id]);
  if (lr.error) { return { error: 'The line could not be read. Nothing was changed.', status: 503 }; }
  var l = lr.data[0];
  if (!l || (o.company && l.company !== o.company) || (o.visible && !o.visible(l))) { return { error: 'That line was not found.', status: 404 }; }
  var tk = await transferKinds(db); if (tk.error) { return { error: 'The categories could not be read. Nothing was changed.', status: 503 }; }
  if (l.transfer_group_id || !isOwnTransferLine(l)) { return { error: 'Only a transfer with no other side in the Hub can name an outside account.', status: 409 }; }
  var up = await db.from('bank_transactions').update({ transfer_other_account_name: name, transfer_other_set_by: o.by, transfer_other_set_at: new Date().toISOString() }).eq('id', l.id).is('transfer_group_id', null).select('id');
  if (up.error) { return /transfer_other/.test(String(up.error.message || '')) ? { error: TRANSFERS_SQL_MISSING, status: 409, sql_missing: true } : { error: 'Not saved (' + up.error.message + ').', status: 500 }; }
  if (!up.data || !up.data.length) { return { error: 'The line changed a moment ago — refresh. Nothing was changed.', status: 409 }; }
  await audit(db, o.by, 'transfer_other_account_recorded', 'bank_transaction', l.id, { company: l.company, name: name });
  return { id: l.id, name: name };
}

// After a save marked lines as a transfer: pair each one that has exactly one possible other side (never a line a person booked as
// income / expense — that one is listed on the check for a person to decide). o: { by, company, ids, scope, visible, screen }
export async function autoPair(db, o) {
  var out = { paired: [], waiting: [] };
  try {
    var ids = (o.ids || []).filter(isUuid).slice(0, 50);
    if (!ids.length) { return out; }
    var tk = await transferKinds(db); if (tk.error) { return out; }
    var lr = await linesById(db, ids); if (lr.error) { return out; }
    var todo = lr.data.filter(function (l) { return !l.transfer_group_id && l.pending !== true && l.review_status !== 'duplicate' && isOwnTransferLine(l) && (!o.visible || o.visible(l)); });
    for (var i = 0; i < todo.length; i++) {
      var l = todo[i]; var d = String(l.posted_date || l.date || '').substring(0, 10);
      var cq = await db.from('bank_transactions').select(COLS).eq('wave_business_id', CATEGORY_COMPANY_IDS[l.company]).eq('direction', l.direction === 'out' ? 'in' : 'out')
        .gte('amount_abs', (Number(l.amount_abs) || 0) - 0.005).lte('amount_abs', (Number(l.amount_abs) || 0) + 0.005).gte('date', addDays(d, -TRANSFER_DAYS - 2)).lte('date', addDays(d, TRANSFER_DAYS + 2)).limit(50);
      if (cq.error) { out.waiting.push(l.id); continue; }
      var sides = sidesFor(l, withCompany(cq.data).filter(function (c) { return !o.visible || o.visible(c); }));
      var okSides = sides.filter(function (c) { var cat = catOf(c); var src = c.company === 'ktc' ? c.category_source : c.company_category_source; return !cat || src === 'rule' || isOwnTransferLine(c); });
      if (sides.length !== 1 || okSides.length !== 1) { out.waiting.push(l.id); continue; }
      var p = await pairLines(db, { by: o.by, a: l.id, b: okSides[0].id, scope: o.scope, visible: o.visible, screen: o.screen });
      if (p.error) { out.waiting.push(l.id); } else { out.paired.push({ id: l.id, other_id: okSides[0].id, transfer_group_id: p.transfer_group_id }); }
    }
  } catch (e) { out.error = (e && e.message) || 'auto pair failed'; }
  return out;
}
