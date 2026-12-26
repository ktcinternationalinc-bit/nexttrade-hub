// v55.83-ALA — one press on Confirm does the whole job on a statement that has lines the Hub does not have (made-up company data, offline).
// Max 26 Dec 2026: "if it's asking me to confirm on the statement and I confirm … it should update it on the hub", and "KTC, RTM, Premiere,
// Next Trade, everything should have the same functionality".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const sucrase = require('sucrase');
require('sucrase/register');
function compile(relative, stub, extra = '') {
  const file = path.resolve(__dirname, '..', relative);
  const mod = new Module(file); mod.filename = file;
  const local = Module.createRequire(file);
  mod.require = key => stub[key] || local(key);
  mod._compile(sucrase.transform(fs.readFileSync(file, 'utf8') + extra, { transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', filePath: file }).code, file);
  return mod.exports;
}
const ui = compile('src/components/BankStatementsPortal.jsx', { '../lib/supabase': {}, '../lib/hub-fetch': { hubFetch() { throw Error('offline'); } } });
const { statementAdditions, otherSideOf } = require('../src/lib/statement-additions');
const { diagnose } = require('../src/lib/statement-compare');
const PRIVATE = 'bc_' + '7'.repeat(32);

// a small Hub: one open statement, its bank lines, and the same rules the server applies to each step
function hub(o = {}) {
  const lines = o.pdfLines || [{ date: '2026-02-09', amount: -3200000, text: 'Withdrawal' }, { date: '2026-02-09', amount: 3000000, text: 'Online Transfer From Chk ...1111' }];
  const have = o.have || []; const opening = 250000; const company = o.company || 'rtm';
  const pdf = { checked: true, unread: 0, fileId: 'pdf', kind: 'bank', lastFour: '2222', periodFrom: '2026-02-01', periodTo: '2026-02-27',
    opening, closing: opening + lines.reduce((n, l) => n + l.amount, 0), lines };
  const d = { ok: true, company, account: { kind: 'bank', bank_name: 'Test Bank', last_four: '2222' }, first_statement: true, prior: null, can_open_pdf: true,
    files: [{ id: 'pdf' }], rights: { manage: true, approve: true, reconcile: true, upload: true, payroll: true }, missing_lines: [], events: [],
    statement: { id: 's', revision: 3, status: 'open', effective: 'open', opening_minor: null, closing_minor: pdf.closing, closing_source: 'read', period_from: pdf.periodFrom, period_to: pdf.periodTo },
    sum: { opening: null, difference: null }, lines: have.map((l, i) => ({ ...l, id: 'h' + i, in_period: true })), ...(o.detail || {}) };
  const view = () => ({ ok: true, company, source: 'feed', can_add_line: !o.block, add_block: o.block || null, hub: d.lines.map(l => ({ ...l, source: 'feed' })), ...(o.view ? o.view(d) : {}) });
  const writes = [], sent = [];
  async function ask(b) {
    if (b.action === 'detail') return structuredClone(d);
    if (b.action === 'compare_lines') return structuredClone(view());
    writes.push(b.action); sent.push(structuredClone(b));
    if (o.fail && o.fail[b.action]) return structuredClone(o.fail[b.action]);
    assert.equal(b.statement_id, 's'); assert.equal(b.revision, d.statement.revision);
    if (b.action === 'set_opening') { d.statement.opening_minor = d.sum.opening = b.minor; d.statement.opening_source = 'typed'; d.statement.revision++; }
    else if (b.action === 'approve_opening') { d.statement.opening_approved_by_name = 'Boss'; d.statement.revision++; }
    else if (b.action === 'add_statement_lines') {
      let n = 0; b.selected.forEach(g => { for (let i = 0; i < g.missing; i++) { d.lines.push({ id: 'new' + d.lines.length, date: g.date, amount: g.amount, text: g.text, in_period: true }); n++; } });
      return { ok: true, imported: n };
    } else if (b.action === 'add_statement_line') { d.lines.push({ id: 'one' + d.lines.length, date: b.date, amount: b.amount, text: b.description, in_period: true }); return { ok: true, imported: 1 }; }
    else if (b.action === 'auto_reconcile') { d.statement.status = d.statement.effective = 'reconciled'; d.statement.revision++; }
    else throw Error('unexpected ' + b.action);
    return { ok: true, revision: d.statement.revision, count: lines.length };
  }
  const known = () => { const x = structuredClone(d); if (!x.prior && !x.statement.opening_approved_by_name) { x.statement.opening_minor = pdf.opening; x.statement.opening_approved_by_name = 'x'; } return x; };
  const groups = () => statementAdditions(known(), pdf, view());
  const press = (selected, change) => { const shown = structuredClone(d), preview = structuredClone(pdf); const pick = selected || groups(); if (change) change(d, pdf); return ui.confirmStatementLines(shown, preview, 'pdf', pick, false, ask, async () => pdf); };
  return { d, pdf, view, writes, sent, ask, groups, press };
}

test('one press: opening saved and approved, both lines added, compared again, locked at 0.00 — the same for every company', async () => {
  for (const company of ['ktc', 'nextrade', 'rtm', PRIVATE]) {
    const h = hub({ company });
    assert.equal(h.groups().length, 2, company);
    const out = await h.press();
    assert.equal(out.locked, true, company + ': ' + out.text);
    assert.deepEqual(h.writes, ['set_opening', 'approve_opening', 'add_statement_lines', 'auto_reconcile'], company);
    assert.match(out.text, /^Done: the opening 2,500\.00 is saved and approved; 2 lines added\. .*difference 0\.00.*locked/);
    assert.equal(h.sent[2].confirmed, true); assert.equal(h.sent[2].file_id, 'pdf');
  }
});

test('a single missing line on a month with a previous statement works the same way, and touches no opening', async () => {
  const lines = [{ date: '2026-02-05', amount: 2500, text: 'Interest' }, { date: '2026-02-12', amount: -900, text: 'Service fee' }];
  const h = hub({ pdfLines: lines, have: [lines[0]], detail: { first_statement: false, prior: { id: 'p', period_to: '2026-01-31', closing_minor: 250000, status: 'reconciled', effective: 'reconciled' }, sum: { opening: 250000, difference: null } } });
  assert.deepEqual(h.groups().map(g => g.text), ['Service fee']);
  const out = await h.press();
  assert.equal(out.locked, true, out.text);
  assert.deepEqual(h.writes, ['add_statement_lines', 'auto_reconcile']);
});

test('an opening already typed with the PDF’s amount is only approved; another amount is never overwritten', async () => {
  const typed = hub(); Object.assign(typed.d.statement, { opening_minor: 250000, opening_source: 'typed' }); typed.d.sum.opening = 250000;
  assert.equal((await typed.press()).locked, true);
  assert.deepEqual(typed.writes, ['approve_opening', 'add_statement_lines', 'auto_reconcile']);
  const other = hub(); Object.assign(other.d.statement, { opening_minor: 111, opening_source: 'typed' });
  const out = await other.press();
  assert.equal(out.ok, false); assert.deepEqual(other.writes, []); assert.match(out.text, /^Nothing was changed\. The opening saved here is 1\.11, the PDF opens at 2,500\.00/);
});

test('a refused step stops there and the answer says what is saved and what is not', async () => {
  const no = { ok: false, error: 'Refused for the test.' };
  let h = hub({ fail: { set_opening: no } }); let out = await h.press();
  assert.deepEqual(h.writes, ['set_opening']); assert.match(out.text, /^Nothing was changed\. Refused/); assert.equal(out.changed, false);
  h = hub({ fail: { approve_opening: no } }); out = await h.press();
  assert.deepEqual(h.writes, ['set_opening', 'approve_opening']); assert.doesNotMatch(out.text, /Nothing was changed/); assert.match(out.text, /opening is saved, but not approved/); assert.equal(out.changed, true);
  h = hub({ fail: { add_statement_lines: no } }); out = await h.press();
  assert.equal(h.writes.at(-1), 'add_statement_lines'); assert.match(out.text, /^Not finished\. Done: the opening 2,500\.00 is saved and approved\. Not done: Refused/);
  h = hub({ fail: { auto_reconcile: no } }); out = await h.press();
  assert.equal(out.locked, false); assert.match(out.text, /^Done: .*2 lines added\. The month stays open\. .*Refused/);
  h = hub({ fail: { add_statement_lines: { ok: false, lost: true, error: 'The Hub could not be reached.' } }, detail: { first_statement: false, prior: { id: 'p', period_to: '2026-01-31', closing_minor: 250000, status: 'reconciled', effective: 'reconciled' }, sum: { opening: 250000 } } });
  out = await h.press(); assert.doesNotMatch(out.text, /Nothing was changed/); assert.match(out.text, /Press Check again/); assert.equal(out.changed, true);
});

test('nothing is written when the statement, the PDF or the lines are not the ones that were shown', async () => {
  for (const change of [d => { d.statement.revision++; }, (d, p) => { p.fileId = 'other'; }, (d, p) => { p.unread = 1; }, (d, p) => { p.opening++; },
    (d, p) => { p.lines = [p.lines[0], { ...p.lines[1], date: '2026-02-10' }]; }, d => { d.statement.closing_minor++; }, d => { d.rights.manage = false; }]) {
    const h = hub(); const out = await h.press(null, change);
    assert.equal(out.ok, false, String(change)); assert.deepEqual(h.writes, [], String(change)); assert.match(out.text, /^Nothing was changed\./);
  }
  const h = hub(); const out = await h.press([{ ...h.groups()[0], amount: -1 }]);
  assert.ok(!h.writes.includes('add_statement_lines') && !h.writes.includes('add_statement_line')); assert.equal(out.ok, false);
  assert.match((await hub().press([])).text, /Tick at least one line/);
});

test('a line left out keeps the month open', async () => {
  const h = hub(); const out = await h.press([h.groups()[0]]);
  assert.equal(out.locked, false); assert.ok(!h.writes.includes('auto_reconcile')); assert.match(out.text, /1 line added\. The month stays open/);
});

test('when the server cannot read the PDF again, each line is added on its own, without the PDF’s words', async () => {
  const h = hub({ fail: { add_statement_lines: { ok: false, code: 'pdf_unread', error: 'no' } } }); const out = await h.press();
  assert.equal(out.locked, true, out.text);
  assert.deepEqual(h.writes, ['set_opening', 'approve_opening', 'add_statement_lines', 'add_statement_line', 'add_statement_line', 'auto_reconcile']);
  h.sent.filter(b => b.action === 'add_statement_line').forEach(b => assert.ok(b.read.lines.every(l => Object.keys(l).join() === 'date,amount')));
  const twice = [{ date: '2026-02-09', amount: 1000, text: 'Deposit' }, { date: '2026-02-09', amount: 1000, text: 'Deposit' }];
  const t = hub({ pdfLines: twice, fail: { add_statement_lines: { ok: false, code: 'pdf_unread', error: 'no' } } }); const stopped = await t.press();
  assert.ok(!t.writes.includes('add_statement_line')); assert.match(stopped.text, /more than once/);
});

test('with another difference left, one line can still be added; the month stays open', async () => {
  const h = hub({ have: [{ date: '2026-02-20', amount: 777, text: 'Not on the statement' }] });
  assert.deepEqual(h.groups(), []);
  const out = await h.press([{ date: '2026-02-09', amount: -3200000, text: 'Withdrawal', count: 1, ids: [], missing: 1 }]);
  assert.equal(out.ok, true); assert.equal(out.locked, false); assert.ok(h.writes.includes('add_statement_line')); assert.ok(!h.writes.includes('auto_reconcile'));
});

test('KTC: the bank side is used, and a line the Wave record already has (or older than the bank feed) is not proposed', () => {
  const wave = lines => d => ({ source: 'wave', wave_last_day: '2026-10-31', cross_from: '2026-01-05', bank_lines: d.lines.map(l => ({ ...l, source: 'feed' })), hub: lines.map((l, i) => ({ ...l, id: 'w' + i, source: 'wave' })) });
  assert.equal(hub({ company: 'ktc', view: wave([]) }).groups().length, 2);
  assert.deepEqual(hub({ company: 'ktc', view: wave([{ date: '2026-02-09', amount: -3200000 }]) }).groups().map(g => g.amount), [3000000]);
  assert.equal(hub({ company: 'ktc', view: d => ({ ...wave([])(d), cross_from: '2026-03-01' }) }).groups().length, 0);
});

test('when a line cannot be added the exact reason is shown, never "check the import permissions"', () => {
  const words = (o, view, busy, change) => { const h = hub(o); if (change) change(h.d, h.pdf); const b = ui.addBlockOf(h.d, h.pdf, view || h.view(), 'pdf', busy || {}); return b && (b.label + (b.statement_id ? ' [' + b.statement_id + ']' : '')); };
  assert.equal(words(), null);
  const prior = { first_statement: false, prior: { id: 'p', period_to: '2026-01-31', closing_minor: 250000, effective: 'reconciled' } };
  assert.equal(words({ detail: prior }), null);
  assert.match(words({}, null, { ticks: true }), /ticks that are not saved/);
  assert.match(words({}, null, { editing: true }), /correcting a line/);
  assert.match(words({ detail: { ...prior, gap: true } }), /missing between 2026-01-31 and 2026-02-01/);
  assert.match(words({ detail: { ...prior, prior: { ...prior.prior, closing_minor: 5 } } }), /opens at 2,500\.00, .*closes at 0\.05.* \[p\]$/);
  assert.match(words({}, null, null, d => { d.rights.manage = false; }), /super admin approves its opening/);
  assert.match(words({}, null, null, d => { d.files.push({ id: 'two' }); }), /Type its opening/);
  assert.match(words({}, null, null, d => { d.statement.changed_lines = 1; }), /changed at the bank/);
  assert.match(words({}, null, null, (d, p) => { p.unread = 2; }), /could not be read in full/);
  assert.match(words({}, null, null, d => { d.statement.closing_minor = 7; }), /closing saved here \(0\.07\)/);
  assert.match(words({}, null, null, d => { d.archive = { reconciled: true }; }), /2025 archive/);
  for (const [code, text] of [['right', /people who may import/], ['currency', /not in US dollars/], ['not_linked', /bank list/], ['link_unclear', /more than once/]]) assert.match(words({ block: code }), text);
  const h = hub({ detail: { ...prior, prior: { ...prior.prior, closing_minor: 5 } } }); const c = ui.statementComparison(h.d, h.pdf, h.view()).c;
  const item = diagnose(c, { source: 'feed', canAdd: false, addBlock: ui.addBlockOf(h.d, h.pdf, h.view(), 'pdf', {}) }).find(x => x.kind === 'missing');
  assert.equal(item.suggest.action, 'open_prior'); assert.equal(item.suggest.statement_id, 'p'); assert.match(item.suggest.label, /closes at 0\.05/);
  assert.doesNotMatch(fs.readFileSync(path.resolve(__dirname, '../src/lib/statement-compare.js'), 'utf8'), /import permissions/);
});

test('the other side of the money: named = found, same day and large = probably, same direction in the same company = careful', () => {
  const own = { company: 'rtm', last_four: '2222' }; const row = x => ({ company: 'ktc', company_name: 'KTC', last_four: '1111', date: '2026-02-09', amount: -3000000, text: 'Online Transfer to CHK ...2222', ...x });
  const line = { date: '2026-02-09', amount: 3000000, text: 'Online Transfer From Chk ...1111' };
  assert.equal(otherSideOf(line, [row()], own).other.sure, true);
  assert.equal(otherSideOf(line, [row({ date: '2026-02-12' })], own).other.date, '2026-02-12');
  assert.equal(otherSideOf(line, [row({ date: '2026-02-19' })], own).other, null);
  const plain = { date: '2026-02-09', amount: -3200000, text: 'Withdrawal' }; const dep = row({ company: 'nextrade', last_four: '3333', amount: 3200000, text: 'Remote deposit' });
  assert.equal(otherSideOf(plain, [dep], own).other.sure, false);
  assert.equal(otherSideOf(plain, [{ ...dep, date: '2026-02-10' }], own).other, null);
  assert.equal(otherSideOf(plain, [dep, { ...dep, last_four: '4444' }], own).other, null);
  assert.equal(otherSideOf({ ...plain, amount: -2500 }, [{ ...dep, amount: 2500 }], own).other, null);
  const twin = row({ company: 'rtm', last_four: '5555', amount: -3200000, text: 'Withdrawal' });
  assert.equal(otherSideOf(plain, [twin], own).again.last_four, '5555');
  assert.equal(otherSideOf(plain, [{ ...twin, company: 'ktc' }], own).again, null);
  assert.deepEqual(otherSideOf(plain, [{ ...twin, last_four: '2222' }], own), { other: null, again: null });
});

test('the box shows the lines, the other side and every step; a line that may be on another account starts unticked', () => {
  const React = require('react'); const html = p => require('react-dom/server').renderToStaticMarkup(React.createElement(ui.SuggestedAdditions, p));
  const groups = hub().groups(); const row = { company_name: 'KTC', last_four: '1111', date: '2026-02-09', amount: -3000000, text: 'Transfer' };
  const full = html({ groups, firstOpening: 250000, account: 'RTM', sideOf: g => g.amount > 0 ? { other: { ...row, sure: true } } : null });
  assert.match(full, /Saves 2,500\.00 as the opening balance/); assert.match(full, /Confirm: add 2 lines/); assert.match(full, /The other side is in the Hub: KTC ••1111/); assert.match(full, /locks the month only if the difference is 0\.00/);
  const careful = html({ groups, sideOf: g => g.amount < 0 ? { other: null, again: { ...row, amount: g.amount } } : null });
  assert.match(careful, /Careful/); assert.match(careful, /Confirm: add 1 line</); assert.match(careful, /stays open/); assert.doesNotMatch(careful, /opening balance/);
});

// ---- the server ----
function server(o = {}) {
  const asked = [];
  const db = { from(table) {
    const q = { table, f: {} };
    ['select', 'eq', 'in', 'gte', 'lte', 'limit', 'order'].forEach(k => { q[k] = (a, b) => { q.f[k + ':' + a] = b; return q; }; });
    q.then = (yes, no) => Promise.resolve().then(() => { asked.push(q); return (o[table] || (() => ({ data: [] })))(q); }).then(yes, no);
    return q;
  } };
  const mod = compile('src/lib/statement-portal-server.js', {}, `
    export function pick(db,cid,ids,four){return addTarget(db,cid,ids,four);}
    export function side(who,body,rights){statementRow=async()=>({s:{id:'s'},company:'rtm',rights});return otherSideAction(who,body);}`);
  return { mod, db, asked };
}
test('an account linked more than once: the line goes to the live link of that company that holds the most lines', async () => {
  const accounts = [{ plaid_account_id: 'old', connection_id: 'c1', mask: '2222', wave_business_id: 'co' }, { plaid_account_id: 'big', connection_id: 'c2', mask: '2222', wave_business_id: 'co' },
    { plaid_account_id: 'small', connection_id: 'c2', mask: '2222', wave_business_id: 'co' }, { plaid_account_id: 'foreign', connection_id: 'c2', mask: '2222', wave_business_id: 'other' }];
  const counts = { old: 900, big: 40, small: 3, foreign: 999 };
  const run = async (extra = {}) => { const s = server({ plaid_accounts: () => ({ data: accounts }), bank_connections: () => ({ data: [{ id: 'c1', status: 'archived', wave_business_id: 'co' }, { id: 'c2', status: 'active', wave_business_id: 'co' }] }),
    bank_transactions: q => ({ count: counts[q.f['eq:account_id']] }), ...extra }); return s.mod.pick(s.db, 'co', accounts.map(a => a.plaid_account_id), '2222'); };
  assert.equal(await run(), 'big');
  assert.equal(await run({ bank_transactions: () => ({ error: {} }) }), null);
  assert.equal(await run({ bank_connections: () => ({ data: [] }) }), null);
  assert.equal(await server().mod.pick({}, 'co', ['only'], '2222'), 'only');
});
test('the other side is looked up only on companies and accounts this person may see in full, by date and amount alone', async () => {
  const rows = [{ account_id: 'a1', wave_business_id: 'K', date: '2026-02-09', direction: 'out', amount_abs: 30000, name: 'Transfer to ...2222 ref 123456789' },
    { account_id: 'a2', wave_business_id: 'K', date: '2026-02-09', direction: 'out', amount_abs: 30000, name: 'hidden' }, { account_id: 'a1', wave_business_id: 'K', date: '2026-02-09', direction: 'out', amount_abs: 30000, name: 'dup', review_status: 'duplicate' }];
  const s = server({ bank_transactions: () => ({ data: rows }), plaid_accounts: () => ({ data: [{ plaid_account_id: 'a1', mask: '1111' }, { plaid_account_id: 'a2', mask: '9999', is_private: true }] }) });
  const who = { db: s.db, companies: ['ktc', 'rtm', 'nextrade'], ids: { ktc: 'K', rtm: 'R', nextrade: 'N' }, names: { ktc: 'KTC', rtm: 'RTM' }, rights: { ktc: { payroll: true }, rtm: { payroll: true }, nextrade: { payroll: false } }, privateAll: false, floor: null };
  const body = { statement_id: 's', lines: [{ date: '2026-02-09', amount: 3000000, text: 'words that must not be used' }] };
  const out = await (await s.mod.side(who, body, { payroll: true })).json();
  assert.equal(out.rows.length, 1); assert.equal(out.rows[0].amount, -3000000); assert.equal(out.rows[0].last_four, '1111'); assert.doesNotMatch(out.rows[0].text, /123456789/);
  assert.deepEqual(s.asked[0].f['in:wave_business_id'], ['K', 'R']); assert.deepEqual(s.asked[0].f['in:amount_abs'], [30000]);
  assert.equal((await (await s.mod.side({ ...who, privateAll: true }, body, { payroll: true })).json()).rows.length, 2);
  assert.equal((await s.mod.side(who, body, { payroll: false })).status, 403);
  for (const lines of [[], [{ date: 'x', amount: 5 }], [{ date: '2026-02-09', amount: 0 }], Array(61).fill(body.lines[0])]) assert.equal((await s.mod.side(who, { ...body, lines }, { payroll: true })).status, 400);
});
test('no company is refused by its kind any more', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../src/lib/statement-portal-server.js'), 'utf8');
  assert.doesNotMatch(src, /can_add_line = [^;]*bankCompanyId/); assert.doesNotMatch(src, /add_block = [^;]*bankCompanyId/);
  assert.doesNotMatch(fs.readFileSync(path.resolve(__dirname, '../src/components/BankStatementsPortal.jsx'), 'utf8'), /verifiedStart = d\.company/);
});
