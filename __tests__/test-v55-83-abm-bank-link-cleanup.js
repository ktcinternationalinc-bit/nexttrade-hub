// ═══════════════════════════════════════════════════════════════════════════
// v55.83-ABM — Max, 3 Dec 2026:
//  "IF I WANT TO DELETE DUPLICATE BANK [links] IT SHOULD TELL ME WHICH LINKS DO NOT HAVE ANY MATCHING -- AND IF THEY DO TO REMOVE
//   ALL THE LINKS EXCEPT FOR THE ONES THAT HAVE TRANSACTIONS THAT ARE MATCHING"
//  asked whether the Hub should move the matched lines of the duplicate link to the main link: "Yes, move them"
// The REAL engine (lib/bank-link-cleanup.js) on the in-memory database. Shaped like the live case: two live links to the same
// Chase accounts for one company, an older removed link, a link of ANOTHER company to the same accounts, and a second bank.
// ═══════════════════════════════════════════════════════════════════════════
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
require(path.join(root, 'node_modules/sucrase/register'));
var MemDB = require('./helpers/memdb-wires.js');
var BC = require(path.join(root, 'src/lib/bank-link-cleanup.js'));
var R = function (p) { return fs.readFileSync(path.join(root, p), 'utf8'); };
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }

var KTC = 'KTC_BOOKS'; var RTM = 'RTM_BOOKS';
var K = 'c0000000-0000-0000-0000-00000000000a', D = 'c0000000-0000-0000-0000-00000000000b', OLD = 'c0000000-0000-0000-0000-00000000000c',
  RL = 'c0000000-0000-0000-0000-00000000000d', MT = 'c0000000-0000-0000-0000-00000000000e', MT0 = 'c0000000-0000-0000-0000-00000000000f', CASH = 'c0000000-0000-0000-0000-000000000010';
var seq = 0;
function tx(conn, acct, extra) { seq++; return Object.assign({ id: 't0000000-0000-0000-0000-' + String(seq).padStart(12, '0'), connection_id: conn, account_id: acct, wave_business_id: conn === RL ? RTM : KTC, review_status: 'unreviewed', classification: null, company_category: null, wave_account_id: null, category_verified: false, matched_at: null, matched_invoice_id: null, transfer_group_id: null, linked_id: null }, extra || {}); }
function seed(opts) {
  var o = opts || {}; seq = 0;
  var t = [];
  for (var i = 0; i < 8; i++) { t.push(tx(K, i < 5 ? 'kA1' : 'kA2', i < 3 ? { classification: 'technology' } : {})); }      // 8 kept on the main link (3 with a category)
  t.push(tx(K, 'kA2', { review_status: 'duplicate' })); t.push(tx(K, 'kA2', { review_status: 'duplicate' }));                 // 2 copies on the main link
  var d1 = tx(D, 'dA2', { classification: 'customer_payment', review_status: 'reviewed' });                                    // matched: an invoice payment points at it
  var d2 = tx(D, 'dA2', { classification: 'transfer', transfer_group_id: 'g1' });                                              // matched: a transfer pair
  var d3 = tx(D, 'dA1', { classification: 'technology' });                                                                     // a category only
  var d4 = tx(D, 'dA1');                                                                                                       // nothing on it yet
  var d5 = tx(D, 'dA2');                                                                                                       // only a VOIDED bill payment → nothing on it
  var d6 = tx(D, 'dA2', { review_status: 'duplicate' }); var d7 = tx(D, 'dA2', { review_status: 'duplicate' });                // copies
  var dl = o.copiesOnly ? [d6, d7] : [d1, d2, d3, d4, d5, d6, d7];
  if (o.stuck) { dl.push(tx(D, 'dA9', { classification: 'fees' })); }                                                         // an account the main link does not have
  t = t.concat(dl);
  var o1 = tx(OLD, 'oA', { classification: 'cogs' }); var o2 = tx(OLD, 'oA', { review_status: 'duplicate' });
  t.push(o1, o2);
  t.push(tx(RL, 'rA'), tx(RL, 'rA'));
  t.push(tx(MT, 'm1', { classification: 'fees' })); t.push(tx(MT0, 'm0', { review_status: 'duplicate' }));
  var accounts = [
    { connection_id: K, plaid_account_id: 'kA1', mask: '3774', name: 'CARD', wave_business_id: KTC }, { connection_id: K, plaid_account_id: 'kA2', mask: '6338', name: 'CHECKING', wave_business_id: KTC },
    { connection_id: D, plaid_account_id: 'dA1', mask: '3774', name: 'CARD', wave_business_id: KTC }, { connection_id: D, plaid_account_id: 'dA2', mask: '6338', name: 'CHECKING', wave_business_id: null },
    { connection_id: D, plaid_account_id: 'dA9', mask: '9999', name: 'SAVINGS', wave_business_id: KTC },
    { connection_id: OLD, plaid_account_id: 'oA', mask: '6338', name: 'CHECKING', wave_business_id: KTC },
    { connection_id: RL, plaid_account_id: 'rA', mask: '6338', name: 'CHECKING', wave_business_id: RTM },
    { connection_id: MT, plaid_account_id: 'm1', mask: '8303', name: 'MT', wave_business_id: KTC }, { connection_id: MT0, plaid_account_id: 'm0', mask: '8303', name: 'MT', wave_business_id: KTC },
    { connection_id: CASH, plaid_account_id: 'cash', mask: 'CASH', name: 'Cash', wave_business_id: KTC }];
  if (o.twoSameMask) { accounts.push({ connection_id: K, plaid_account_id: 'kA2b', mask: '6338', name: 'CHECKING 2', wave_business_id: KTC }); }
  var db = new MemDB({
    bank_connections: [
      { id: K, institution_id: 'ins_56', institution_name: 'Chase', status: 'active', wave_business_id: KTC, created_at: '2026-11-17T10:00:00Z', last_synced: '2026-12-03T10:00:00Z', last_sync_status: 'ok' },
      { id: D, institution_id: 'ins_56', institution_name: 'Chase', status: 'active', wave_business_id: KTC, created_at: '2026-11-18T10:00:00Z', last_synced: '2026-12-03T11:00:00Z', last_sync_status: 'ok' },
      { id: OLD, institution_id: 'ins_56', institution_name: 'Chase', status: 'archived', wave_business_id: KTC, created_at: '2026-06-20T10:00:00Z', last_synced: null, last_sync_status: 'error' },
      { id: RL, institution_id: 'ins_56', institution_name: 'Chase', status: 'active', wave_business_id: RTM, created_at: '2026-12-02T10:00:00Z', last_synced: null, last_sync_status: 'ok' },
      { id: MT, institution_id: 'ins_27', institution_name: 'M&T Bank', status: 'active', wave_business_id: KTC, created_at: '2026-11-07T10:00:00Z' },
      { id: MT0, institution_id: 'ins_27', institution_name: 'M&T Bank', status: 'archived', wave_business_id: KTC, created_at: '2026-11-06T10:00:00Z' },
      { id: CASH, institution_id: null, institution_name: 'Chase', status: 'manual', wave_business_id: KTC, created_at: '2026-11-25T10:00:00Z' }],
    plaid_accounts: accounts, bank_transactions: t, hub_audit_log: [],
    accounting_invoice_payments: o.copiesOnly ? [] : [{ id: 'ip1', bank_transaction_id: d1.id, voided: false, amount: 100 }, { id: 'ip2', bank_transaction_id: d1.id, voided: null, amount: 50 }],
    bank_transaction_splits: o.copiesOnly ? [] : [{ id: 's1', bank_transaction_id: d1.id }],
    vendor_bill_payments: [{ id: 'vp0', bank_transaction_id: d5.id, voided: true }, { id: 'vp1', bank_transaction_id: o1.id, voided: false }],
    wire_packages: [{ id: 'w1', bank_transaction_id: d7.id, funding_txn_id: null, status: 'attached' }],
  });
  return { db: db, d: { d1: d1, d2: d2, d3: d3, d4: d4, d5: d5, d6: d6, d7: d7 }, o1: o1 };
}
function linkOf(pic, id) { var hit = null; pic.groups.forEach(function (g) { g.links.forEach(function (l) { if (l.id === id) { hit = l; } }); }); return hit; }
function groupOf(pic, id) { var hit = null; pic.groups.forEach(function (g) { g.links.forEach(function (l) { if (l.id === id) { hit = g; } }); }); return hit; }
function conn(db, id) { return db.t.bank_connections.filter(function (c) { return c.id === id; })[0]; }
function row(db, id) { return db.t.bank_transactions.filter(function (r) { return r.id === id; })[0]; }
function failing(db, table, when, err) { // make one kind of call on one table fail, the way the database would
  var orig = db.from.bind(db);
  db.from = function (name) {
    var q = orig(name);
    if (name !== table) { return q; }
    var run = q.run.bind(q);
    q.run = function () { if (when(q)) { return { data: null, error: err }; } return run(); };
    return q;
  };
}

console.log('ABM — duplicate bank links: what each link holds, the kept lines move, then the duplicate is removed');
(async function () {
  // ── 1. the picture
  var S = seed(); var db = S.db; var total0 = db.t.bank_transactions.length;
  var pic = await BC.loadPicture(db);
  var rtmPicture = await BC.loadPicture(db, RTM);
  check('company view: RTM with one link sees no KTC cleanup groups', rtmPicture.groups.length === 0);
  var outOfScope = await BC.cleanDuplicateLink(db, D, 'actor', null, RTM);
  check('company view: RTM cannot clean a KTC duplicate', outOfScope.status === 404 && conn(db, D).status === 'active');
  var mixed = seed().db;
  mixed.t.plaid_accounts.push({ connection_id: D, plaid_account_id: 'mixed', mask: '9909', wave_business_id: RTM });
  // CHANGED ON PURPOSE 4 Dec (GM, review a04ea90f): a shared link used to be dropped from the company view, which also dropped the whole
  // group (so the real duplicate was never listed). It is now SHOWN, marked shared, and still never removed from this company's view.
  var lMixed = linkOf(await BC.loadPicture(mixed, KTC), D);
  check('company view: a link shared with another company is SHOWN, marked shared — never removable from this company’s view', !!lMixed && lMixed.shared === true && lMixed.verdict === 'shared', lMixed);
  var cMixed = await BC.cleanDuplicateLink(mixed, D, 'u1', null, KTC);
  check('company view: cleaning the shared link from this company is refused, nothing written', cMixed.ok === false && /another company/.test(cMixed.error) && conn(mixed, D).status === 'active' && mixed.t.hub_audit_log.length === 0, cMixed);
  var gC = groupOf(pic, D); var gM = groupOf(pic, MT);
  check('1a: two banks have more than one link for the same company; the other company’s link and the cash account are not part of it', pic.groups.length === 2 && !!gC && !!gM && !linkOf(pic, RL) && !linkOf(pic, CASH) && gC.links.length === 3 && gM.links.length === 2, pic.groups.map(function (g) { return [g.key, g.links.length]; }));
  check('1b: the Hub keeps the live link that holds the most kept lines', gC.keeper_id === K && linkOf(pic, K).keeper === true && linkOf(pic, K).verdict === 'keep' && linkOf(pic, K).kept === 8 && linkOf(pic, K).copies === 2 && linkOf(pic, K).categorised === 3, linkOf(pic, K));
  var lD = linkOf(pic, D);
  check('1c: the duplicate link: 7 lines, 2 copies, 5 kept — 2 matched, 1 with a category, 2 with nothing on them', lD.lines === 7 && lD.copies === 2 && lD.kept === 5 && lD.matched === 2 && lD.categorised === 1 && lD.plain === 2, lD);
  check('1d: a voided bill payment does not count as a match; a wire on a COPY is flagged on its own', lD.plain === 2 && lD.copies_with_work === 1, lD);
  check('1e: all 5 kept lines can move (the kept link has the same account endings) → “move, then remove”', lD.movable === 5 && lD.stuck === 0 && lD.verdict === 'move_then_remove' && lD.live === true, lD);
  // CHANGED ON PURPOSE 4 Dec (GM): a removed link that still holds a kept (here matched) line is NOT "nothing to do" — that line sat
  // hidden from the Bank screen. It now says "finish moving" (1 line to the same account ending on the kept link).
  check('1f: a link removed earlier is listed with what it still holds (1 matched line) and offers to finish moving it', linkOf(pic, OLD).verdict === 'finish_move' && linkOf(pic, OLD).live === false && linkOf(pic, OLD).matched === 1 && linkOf(pic, OLD).copies === 1 && linkOf(pic, OLD).movable === 1 && linkOf(pic, OLD).movable_matched === 1 && gC.pending_moves === 1 && gC.hidden_lines === 1, linkOf(pic, OLD));
  check('1g: live duplicates are counted (1 here; the second bank has one live link only)', pic.live_duplicates === 1 && gC.live_duplicates === 1 && gM.live_duplicates === 0 && gM.keeper_id === MT, [pic.live_duplicates, gM]);
  var pub = BC.publicPicture(pic);
  check('1h: what goes to the screen carries counts and a confirmation — never the list of lines', JSON.stringify(pub).indexOf('"moves"') < 0 && JSON.stringify(pub).indexOf(S.d.d1.id) < 0 && typeof linkOf(pub, D).confirmation === 'string' && linkOf(pub, D).movable === 5, linkOf(pub, D));

  // ── 2. which link is kept (pure)
  var c2 = [{ id: 'a', institution_name: 'X', status: 'active', wave_business_id: KTC, created_at: '2026-01-02' }, { id: 'b', institution_name: 'X', status: 'active', wave_business_id: KTC, created_at: '2026-01-01' }];
  var a2 = [{ connection_id: 'a', plaid_account_id: 'a1', mask: '1' }, { connection_id: 'b', plaid_account_id: 'b1', mask: '1' }];
  var p2 = BC.buildPicture(c2, a2, [{ id: 'x1', connection_id: 'a', account_id: 'a1' }, { id: 'x2', connection_id: 'b', account_id: 'b1' }], {});
  check('2a: equal on every count → the older link is kept', p2.groups[0].keeper_id === 'b', p2.groups[0]);
  var p2b = BC.buildPicture(c2, a2, [{ id: 'x1', connection_id: 'a', account_id: 'a1' }, { id: 'x3', connection_id: 'a', account_id: 'a1' }, { id: 'x2', connection_id: 'b', account_id: 'b1' }], {});
  check('2b: more kept lines wins over age', p2b.groups[0].keeper_id === 'a', p2b.groups[0]);
  var p2c = BC.buildPicture(c2, [{ connection_id: 'a', plaid_account_id: 'a1', mask: '1' }, { connection_id: 'b', plaid_account_id: 'b1', mask: '2' }], [], {});
  check('2c: two links to DIFFERENT accounts of one bank are not duplicates', p2c.groups.length === 0 && p2c.live_duplicates === 0, p2c);
  var p2d = BC.buildPicture([c2[0], Object.assign({}, c2[1], { status: 'archived' })], a2, [{ id: 'x2', connection_id: 'b', account_id: 'b1', classification: 'fees' }], {});
  // CHANGED ON PURPOSE 4 Dec (GM): the removed link still holds a categorised line → "finish moving", not "only listed"
  check('2d: one live link and one removed link that still holds a kept line → no live duplicate, the removed one offers “finish moving”', p2d.live_duplicates === 0 && p2d.groups[0].keeper_id === 'a' && p2d.groups[0].pending_moves === 1 && p2d.groups[0].links.filter(function (l) { return l.verdict === 'finish_move' && l.movable === 1; }).length === 1, p2d.groups[0]);
  var p2d2 = BC.buildPicture([c2[0], Object.assign({}, c2[1], { status: 'archived' })], a2, [{ id: 'x2', connection_id: 'b', account_id: 'b1', review_status: 'duplicate' }], {});
  check('2d2: a removed link holding only copies → nothing to do, only listed', p2d2.groups[0].pending_moves === 0 && p2d2.groups[0].links.filter(function (l) { return l.verdict === 'removed'; }).length === 1, p2d2.groups[0]);
  check('2e: helpers: what counts as matched / as a category / as a copy', BC.rowIsMatched({ transfer_group_id: 'g' }) && BC.rowIsMatched({ matched_invoice_id: 'i' }) && !BC.rowIsMatched({ classification: 'x' }) && BC.rowHasCategory({ classification: 'x' }) && BC.rowHasCategory({ review_status: 'approved' }) && !BC.rowHasCategory({ review_status: 'unreviewed' }) && BC.isCopy({ review_status: 'duplicate' }) && !BC.isCopy({ review_status: null }));

  // ── 3. cleaning asks first; a stale answer writes nothing
  var before = JSON.stringify(db.t.bank_transactions) + JSON.stringify(db.t.bank_connections);
  var ask = await BC.cleanDuplicateLink(db, D, 'u1', null);
  check('3a: the first call only says what will happen and hands back a confirmation — nothing written', ask.ok === false && ask.needs_confirmation === true && typeof ask.confirmation === 'string' && ask.link && ask.link.movable === 5 && ask.link.moves === undefined && JSON.stringify(db.t.bank_transactions) + JSON.stringify(db.t.bank_connections) === before && db.t.hub_audit_log.length === 0, ask);
  db.t.bank_transactions.push(tx(D, 'dA1', { classification: 'fees' }));                                                       // the link changes while the person decides
  var stale = await BC.cleanDuplicateLink(db, D, 'u1', ask.confirmation);
  check('3b: the link changed in between → the old confirmation is refused, nothing written, a new one is handed back', stale.ok === false && stale.needs_confirmation === true && stale.confirmation !== ask.confirmation && conn(db, D).status === 'active' && db.t.hub_audit_log.length === 0, stale);
  db.t.bank_transactions.pop();

  // ── 4. the clean-up itself
  var ask2 = await BC.cleanDuplicateLink(db, D, 'u1', null);
  var done = await BC.cleanDuplicateLink(db, D, 'u1', ask2.confirmation);
  check('4a: done: the duplicate link is removed (archived, not deleted) and 5 lines were moved', done.ok === true && done.removed === true && done.moved === 5 && done.asked === 5 && done.stayed === 0 && done.kept_link === K && conn(db, D).status === 'archived' && db.t.bank_connections.length === 7, done);
  var kept = ['d1', 'd2', 'd3', 'd4', 'd5'].map(function (k) { return row(db, S.d[k].id); });
  check('4b: each moved line now sits on the kept link, on the account with the SAME ending', kept.every(function (r) { return !!r && r.connection_id === K; }) && row(db, S.d.d1.id).account_id === 'kA2' && row(db, S.d.d2.id).account_id === 'kA2' && row(db, S.d.d5.id).account_id === 'kA2' && row(db, S.d.d3.id).account_id === 'kA1' && row(db, S.d.d4.id).account_id === 'kA1', kept.map(function (r) { return [r.connection_id, r.account_id]; }));
  check('4c: the lines are the SAME records — category, review status and transfer pair untouched', row(db, S.d.d1.id).classification === 'customer_payment' && row(db, S.d.d1.id).review_status === 'reviewed' && row(db, S.d.d2.id).transfer_group_id === 'g1' && row(db, S.d.d3.id).classification === 'technology');
  check('4d: every match still points at its line — no payment, split or wire row was touched', db.t.accounting_invoice_payments.length === 2 && db.t.accounting_invoice_payments.every(function (p) { return p.bank_transaction_id === S.d.d1.id; }) && db.t.bank_transaction_splits[0].bank_transaction_id === S.d.d1.id && db.t.wire_packages[0].bank_transaction_id === S.d.d7.id && db.t.vendor_bill_payments.length === 2);
  check('4e: the copies stay with the removed link; no line was deleted anywhere', row(db, S.d.d6.id).connection_id === D && row(db, S.d.d7.id).connection_id === D && row(db, S.d.d6.id).review_status === 'duplicate' && db.t.bank_transactions.length === total0, [db.t.bank_transactions.length, total0]);
  check('4f: other links and the other company’s link are untouched', db.t.bank_transactions.filter(function (r) { return r.connection_id === RL; }).length === 2 && row(db, S.o1.id).connection_id === OLD && conn(db, K).status === 'active' && conn(db, RL).status === 'active' && conn(db, OLD).status === 'archived');
  var logDel = db.t.hub_audit_log.filter(function (h) { return h.action === 'bank_link_deleted'; }); var logMove = db.t.hub_audit_log.filter(function (h) { return h.action === 'bank_link_lines_moved'; });
  var det = (logMove[0] && logMove[0].details) || {};
  check('4g: the history records the removal and the FULL list of moved lines (line, old account, new account) so it can be put back', logDel.length === 1 && String(logDel[0].entity_id) === D && logDel[0].details.duplicate_of === K && logMove.length === 1 && det.moved === 5 && det.asked === 5 && det.to_connection === K && det.from_connection === D && det.lines.length === 5 && det.lines.every(function (m) { return m.id && m.from_account && m.to_account; }) && det.lines.filter(function (m) { return m.id === S.d.d3.id; })[0].from_account === 'dA1' && det.lines.filter(function (m) { return m.id === S.d.d3.id; })[0].to_account === 'kA1', [logDel, det]);
  var pic4 = await BC.loadPicture(db);
  check('4h: afterwards: no live duplicate left; the kept link holds 13 kept lines; the removed link holds only its 2 copies', pic4.live_duplicates === 0 && linkOf(pic4, K).kept === 13 && linkOf(pic4, K).matched === 2 && linkOf(pic4, D).verdict === 'removed' && linkOf(pic4, D).kept === 0 && linkOf(pic4, D).copies === 2, [linkOf(pic4, K), linkOf(pic4, D)]);

  // ── 5. what is refused
  var again = await BC.cleanDuplicateLink(db, D, 'u1', null);
  check('5a: a link already removed is refused', again.ok === false && /already removed/.test(again.error) && !again.needs_confirmation, again);
  var S5 = seed(); var askK = await BC.cleanDuplicateLink(S5.db, K, 'u1', null);
  check('5b: the link the Hub keeps cannot be cleaned away', askK.ok === false && /keeps/.test(askK.error) && conn(S5.db, K).status === 'active', askK);
  var askR = await BC.cleanDuplicateLink(S5.db, RL, 'u1', null); var askX = await BC.cleanDuplicateLink(S5.db, 'c0000000-0000-0000-0000-0000000000ff', 'u1', null);
  check('5c: another company’s link to the same accounts, or an unknown link, is not a duplicate (404)', askR.ok === false && askR.status === 404 && askX.status === 404 && conn(S5.db, RL).status === 'active', [askR, askX]);
  var askM = await BC.cleanDuplicateLink(S5.db, MT, 'u1', null);
  check('5d: the only live link of a bank is its kept link', askM.ok === false && /keeps/.test(askM.error), askM);

  // ── 6. a duplicate with nothing kept on it: simply removed
  var S6 = seed({ copiesOnly: true }); var pic6 = await BC.loadPicture(S6.db); var l6 = linkOf(pic6, D);
  check('6a: only copies on it → “safe to remove”, nothing to move', l6.kept === 0 && l6.copies === 2 && l6.verdict === 'remove' && l6.movable === 0, l6);
  var a6 = await BC.cleanDuplicateLink(S6.db, D, 'u1', null); var d6 = await BC.cleanDuplicateLink(S6.db, D, 'u1', a6.confirmation);
  check('6b: removed; no line moved; its copies stay with it', d6.ok === true && d6.moved === 0 && conn(S6.db, D).status === 'archived' && S6.db.t.bank_transactions.filter(function (r) { return r.connection_id === D; }).length === 2, d6);

  // ── 7. a line on an account the kept link does not have stays in the books under the removed link
  var S7 = seed({ stuck: true }); var pic7 = await BC.loadPicture(S7.db); var l7 = linkOf(pic7, D);
  // CHANGED ON PURPOSE 4 Dec (GM, review a04ea90f): removing the link used to leave the sixth line on a removed link for good (hidden
  // from the Bank screen while the box said it "stays in the books"). Now the link is NOT removed while a kept line has nowhere to go.
  check('7a: 6 kept, 5 could move, 1 cannot (no such account on the kept link) → the link is blocked, not removed', l7.kept === 6 && l7.movable === 5 && l7.stuck === 1 && l7.verdict === 'blocked_stuck', l7);
  var before7 = JSON.stringify(S7.db.t.bank_transactions) + JSON.stringify(S7.db.t.bank_connections);
  var d7 = await BC.cleanDuplicateLink(S7.db, D, 'u1', null);
  check('7b: cleaning it is refused, says why, and writes nothing (the sixth line is never guessed onto another account)', d7.ok === false && !d7.needs_confirmation && /nowhere to go/.test(d7.error) && conn(S7.db, D).status === 'active' && JSON.stringify(S7.db.t.bank_transactions) + JSON.stringify(S7.db.t.bank_connections) === before7 && S7.db.t.hub_audit_log.length === 0, d7);
  var S7b = seed({ twoSameMask: true }); var l7b = linkOf(await BC.loadPicture(S7b.db), D);
  check('7c: the kept link has TWO accounts with that ending → the Hub does not guess which; those lines stay', l7b.movable === 2 && l7b.stuck === 3, l7b);

  // ── 8. half a count is never acted on
  var S8 = seed(); failing(S8.db, 'payment_matches', function () { return true; }, { code: '57014', message: 'statement timeout' });
  var pic8 = await BC.loadPicture(S8.db); var a8 = await BC.cleanDuplicateLink(S8.db, D, 'u1', null);
  check('8a: a table of matches could not be read → the picture says “limited” and the clean-up is refused, nothing written', pic8.limited === true && BC.publicPicture(pic8).limited === true && a8.ok === false && /will not decide/.test(a8.error) && conn(S8.db, D).status === 'active' && S8.db.t.hub_audit_log.length === 0, a8);
  var S8b = seed(); failing(S8b.db, 'order_deposit_links', function () { return true; }, { code: '42P01', message: 'relation "order_deposit_links" does not exist' });
  var pic8b = await BC.loadPicture(S8b.db);
  check('8b: a table this installation does not have is simply skipped (not “limited”)', pic8b.limited === false && linkOf(pic8b, D).matched === 2, [pic8b.limited, linkOf(pic8b, D)]);

  // ── 9. the database refuses a move half way
  var S9 = seed(); var a9 = await BC.cleanDuplicateLink(S9.db, D, 'u1', null);
  var from9 = S9.db.from; // kept so 9b can put the database back to normal
  failing(S9.db, 'bank_transactions', function (q) { return q.op === 'update' && q.payload && q.payload.account_id === 'kA1'; }, { message: 'row refused' });   // the second account's lines
  var d9 = await BC.cleanDuplicateLink(S9.db, D, 'u1', a9.confirmation);
  var on9 = S9.db.t.bank_transactions.filter(function (r) { return r.connection_id === D && r.review_status !== 'duplicate'; }).length;
  var log9 = S9.db.t.hub_audit_log.filter(function (h) { return h.action === 'bank_link_lines_moved'; })[0];
  check('9a: it says so plainly: the link is removed, 3 of 5 moved, 2 stay in the books under the removed link — and the history has exactly that', d9.ok === false && d9.removed === true && d9.moved === 3 && d9.asked === 5 && /3 of 5/.test(d9.error) && conn(S9.db, D).status === 'archived' && on9 === 2 && !!log9 && log9.details.moved === 3 && log9.details.lines.length === 3 && log9.details.error === 'row refused', [d9, on9]);

  // ── 9b. (4 Dec) the half-done move can be finished: the removed link offers "finish moving" and the rest moves, nothing doubled
  S9.db.from = from9;
  var pic9 = await BC.loadPicture(S9.db); var l9 = linkOf(pic9, D);
  check('9b: afterwards the removed link says “finish moving” with exactly the 2 lines left (not “already removed, nothing to do”)', l9.verdict === 'finish_move' && l9.movable === 2 && l9.live === false && groupOf(pic9, D).pending_moves === 3 && pic9.pending_moves === 3, [l9, groupOf(pic9, D).pending_moves]); // 2 here + the older removed link's 1 (see 1f)
  var a9b = await BC.cleanDuplicateLink(S9.db, D, 'u1', null);
  var d9b = await BC.cleanDuplicateLink(S9.db, D, 'u1', a9b.confirmation);
  var all9 = ['d1', 'd2', 'd3', 'd4', 'd5'].map(function (k) { return row(S9.db, S9.d[k].id); });
  var logs9 = S9.db.t.hub_audit_log.filter(function (h) { return h.action === 'bank_link_lines_moved'; });
  check('9c: finishing moves the 2 lines, does NOT archive again, and the history now covers all 5 exactly once', d9b.ok === true && d9b.finishing === true && d9b.moved === 2 && all9.every(function (r) { return r.connection_id === K; }) && S9.db.t.hub_audit_log.filter(function (h) { return h.action === 'bank_link_deleted'; }).length === 1 && logs9.length === 2 && logs9[1].details.finishing === true && logs9[0].details.lines.length + logs9[1].details.lines.length === 5, [d9b, logs9.map(function (h) { return h.details.moved; })]);
  check('9d: the 2 copies still sit on the removed link; no line deleted; then it is really done', S9.db.t.bank_transactions.filter(function (r) { return r.connection_id === D; }).length === 2 && S9.db.t.bank_transactions.length === total0 && /already removed/.test((await BC.cleanDuplicateLink(S9.db, D, 'u1', null)).error));

  // ── 11. (4 Dec, review a04ea90f) the kept link is the one that is UPDATING — the Hub never removes the only working link
  var NOW = Date.parse('2026-12-04T12:00:00Z');
  var c11 = [{ id: 'dead', institution_name: 'X', status: 'active', wave_business_id: KTC, created_at: '2026-01-01', last_synced: '2026-11-01T00:00:00Z', last_sync_status: 'error' },
    { id: 'works', institution_name: 'X', status: 'active', wave_business_id: KTC, created_at: '2026-02-01', last_synced: '2026-12-04T08:00:00Z', last_sync_status: 'ok' }];
  var a11 = [{ connection_id: 'dead', plaid_account_id: 'd1', mask: '1' }, { connection_id: 'works', plaid_account_id: 'w1', mask: '1' }];
  var t11 = [{ id: 'y1', connection_id: 'dead', account_id: 'd1' }, { id: 'y2', connection_id: 'dead', account_id: 'd1' }, { id: 'y3', connection_id: 'dead', account_id: 'd1' }, { id: 'y4', connection_id: 'works', account_id: 'w1' }];
  var p11 = BC.buildPicture(c11, a11, t11, {}, { now: NOW });
  check('11a: the link that is updating is kept even though the dead one holds more lines; its lines would move to the working one', p11.groups[0].keeper_id === 'works' && p11.groups[0].keeper_syncing === true && linkOf(p11, 'dead').verdict === 'move_then_remove' && linkOf(p11, 'dead').movable === 3, p11.groups[0]);
  var p11b = BC.buildPicture([Object.assign({}, c11[0]), Object.assign({}, c11[1], { last_synced: '2026-11-20T00:00:00Z' })], a11, t11, {}, { now: NOW });
  check('11b: when NO link is updating, the one with the most lines is kept and the picture says it is not updating', p11b.groups[0].keeper_id === 'dead' && p11b.groups[0].keeper_syncing === false && p11b.groups[0].keeper_last_sync_status === 'error', p11b.groups[0]);
  check('11c: “updating” = live, last pull ok, within ' + BC.SYNC_FRESH_DAYS + ' days; a removed link never is', BC.linkSyncing(c11[1], NOW) === true && BC.linkSyncing(c11[0], NOW) === false && BC.linkSyncing(Object.assign({}, c11[1], { status: 'archived' }), NOW) === false && BC.linkSyncing(Object.assign({}, c11[1], { last_synced: null }), NOW) === false);
  var tok11 = BC.confirmToken(p11.groups[0], linkOf(p11, 'dead')); var tok11b = BC.confirmToken(Object.assign({}, p11.groups[0], { keeper_syncing: false }), linkOf(p11, 'dead'));
  check('11d: if the kept link stops updating between the two clicks, the confirmation no longer matches (nothing written)', tok11 !== tok11b);

  // ── 12. (4 Dec) a line whose twin (same account ending, day, amount, direction) is already on the kept link never moves (no double count)
  var c12 = [{ id: 'keep', institution_name: 'X', status: 'active', wave_business_id: KTC, created_at: '2026-01-01', last_synced: '2026-12-04T08:00:00Z', last_sync_status: 'ok' },
    { id: 'dup', institution_name: 'X', status: 'active', wave_business_id: KTC, created_at: '2026-02-01', last_synced: '2026-11-01T00:00:00Z', last_sync_status: 'error' }];
  var a12 = [{ connection_id: 'keep', plaid_account_id: 'k1', mask: '7' }, { connection_id: 'dup', plaid_account_id: 'u1', mask: '7' }];
  var t12 = [
    { id: 'k-a', connection_id: 'keep', account_id: 'k1', posted_date: '2026-10-01', amount_abs: 100, direction: 'in' },
    { id: 'u-a', connection_id: 'dup', account_id: 'u1', posted_date: '2026-10-01', amount_abs: 100, direction: 'in', matched_invoice_id: 'inv9' }, // twin of k-a, matched
    { id: 'u-b', connection_id: 'dup', account_id: 'u1', posted_date: '2026-10-01', amount_abs: 100, direction: 'in' },                             // a SECOND line of that money: only one twin on the kept link
    { id: 'u-c', connection_id: 'dup', account_id: 'u1', posted_date: '2026-10-02', amount_abs: 55, direction: 'out' },                             // unique
    { id: 'u-d', connection_id: 'dup', account_id: 'u1', posted_date: null, date: null, amount_abs: 100, direction: 'in' }];                        // no day → never called a twin
  var p12 = BC.buildPicture(c12, a12, t12, {}, { now: NOW }); var l12 = linkOf(p12, 'dup');
  var moved12 = (l12.moves || []).map(function (m) { return m.id; }).sort();
  check('12a: twins are counted per line (one twin on the kept link consumes one line), matched twins flagged, the rest moves', l12.twins === 1 && l12.twins_matched === 1 && moved12.join(',') === 'u-b,u-c,u-d' && l12.movable === 3, [l12.twins, l12.twins_matched, moved12]);
  var S12 = new MemDB({ bank_connections: c12, plaid_accounts: a12, bank_transactions: JSON.parse(JSON.stringify(t12)), hub_audit_log: [] });
  var a12c = await BC.cleanDuplicateLink(S12, 'dup', 'u1', null, null, { now: NOW });
  var d12 = await BC.cleanDuplicateLink(S12, 'dup', 'u1', a12c.confirmation, null, { now: NOW });
  var r12 = function (id) { return S12.t.bank_transactions.filter(function (r) { return r.id === id; })[0]; };
  check('12b: done: the matched twin stays on the removed link with its match; the other 3 moved; the history says 1 twin', d12.ok === true && d12.twins === 1 && d12.moved === 3 && r12('u-a').connection_id === 'dup' && r12('u-a').matched_invoice_id === 'inv9' && r12('u-c').connection_id === 'keep' && S12.t.hub_audit_log.filter(function (h) { return h.action === 'bank_link_lines_moved'; })[0].details.copies_of_kept_lines === 1, [d12, r12('u-a')]);

  // ── 13. (4 Dec) a removed link with kept lines and no live link to go to is listed, never acted on
  var p13 = BC.buildPicture([Object.assign({}, c12[0], { status: 'archived' }), Object.assign({}, c12[1], { status: 'archived' })], a12, t12, {}, { now: NOW });
  check('13a: two removed links, no live one → “removed, no link to keep”, nothing to move', p13.groups[0].keeper_id === null && p13.groups[0].links.every(function (l) { return l.verdict === 'removed_no_keeper' && l.movable === 0; }) && p13.groups[0].hidden_lines === 5, p13.groups[0]);

  // ── 10. the code itself
  var lib = R('src/lib/bank-link-cleanup.js'); var route = R('src/app/api/accounting/bank-link-cleanup/route.js'); var tab = R('src/components/BankTab.jsx'); var box = R('src/components/BankLinkCleanup.jsx');
  var libCode = lib.replace(/\/\/[^\n]*/g, ''); var routeCode = route.replace(/\/\/[^\n]*/g, '');
  check('10a: nothing is ever deleted by the engine or the route', !/\.delete\(/.test(libCode) && !/\.delete\(/.test(routeCode));
  check('10b: the link is archived BEFORE its lines move (a sync can never pull a moved line back)', libCode.indexOf("update({ status: 'archived' })") > 0 && libCode.indexOf("update({ status: 'archived' })") < libCode.indexOf('update({ connection_id: group.keeper_id'));
  check('10c: a move changes only which link and account the line sits on', /update\(\{ connection_id: group\.keeper_id, account_id: part\[0\]\.to_account \}\)/.test(libCode) && /\.eq\('connection_id', link\.id\)\.eq\('account_id', part\[0\]\.from_account\)/.test(libCode));
  check('10d: the route acts only for the verified signed-in person with “bank.connections” (or the super admin)', /authorizeBankIdentity\(req, createClient, process\.env\)/.test(routeCode) && /assertPermission\(db, by, 'bank\.connections', req\)/.test(routeCode) && /var by = access\.profileId/.test(routeCode));
  check('10e: cleaning also needs sight of restricted (payroll) lines', /payrollBillScope\(db, by\)/.test(routeCode) && /pay\.canSeeLines !== true/.test(routeCode) && routeCode.indexOf('pay.canSeeLines !== true') < routeCode.indexOf('cleanDuplicateLink(db, body.connection_id'));
  [['src/lib/bank-link-cleanup.js', libCode], ['src/app/api/accounting/bank-link-cleanup/route.js', routeCode]].forEach(function (f) {
    check('10f: ' + f[0] + ' keeps the API code style (var + string joins only)', !/\b(let|const)\s/.test(f[1]) && !/=>/.test(f[1]) && f[1].indexOf('`') < 0 && !/\?\./.test(f[1]), f[0]);
  });
  check('10g: Bank scopes cleanup to the selected company and reloads afterwards', /import BankLinkCleanup from '\.\/BankLinkCleanup'/.test(tab) && /<BankLinkCleanup key=\{activeBiz\} canManage=\{canManageLinks\} companyId=\{activeBiz\} onDone=\{loadData\}/.test(tab));
  check('10h: the box asks before it acts, in plain words, and sends the confirmation back', /window\.confirm\(text\)/.test(box) && /confirmation: first\.confirmation/.test(box) && /Nothing is deleted/.test(box) && /Every match and category stays exactly as it is/.test(box));
  check('10k: (4 Dec) the picture says up front whether this person may press the button; the box disables it and says why', /can_clean: canClean/.test(routeCode) && /payP\.canSeeLines === true/.test(routeCode) && /pic\.can_clean === false/.test(box) && /can_clean_note/.test(box));
  check('10l: (4 Dec) the box offers “Finish moving” for a removed link that still holds kept lines, and warns when the kept link is not updating', /Finish moving: /.test(box) && /l\.verdict === 'finish_move'/.test(box) && /The kept link is not updating/.test(box) && /g\.pending_moves > 0/.test(box));
  var sync = R('src/app/api/plaid/transactions/route.js').replace(/\/\/[^\n]*/g, '');
  check('10m: (4 Dec) a bank sync re-checks the link and where each line sits RIGHT BEFORE it writes (no write onto a removed link, no pulling a moved line back)', sync.indexOf('guardRowsBeforeWrite(supabase, conn.id, rows)') > 0 && sync.indexOf('guardRowsBeforeWrite(supabase, conn.id, rows)') < sync.indexOf(".upsert(rows, { onConflict: 'plaid_transaction_id' })") && /if \(writeGuard\.stop\)/.test(sync) && /rows = writeGuard\.rows;/.test(sync));
  var sql = R('sql/v55-83-ABM-reconnect-duplicate-self-alias.sql');
  check('10i: the database fix applied on 3 Dec is on record, safe to run twice, and changes nothing unless it finds its one place', /if keeper = new\.id then return new; end if;/.test(sql) && /already fixed/.test(sql) && /if n <> 1 then raise exception/.test(sql) && !/drop |delete from|truncate/i.test(sql));
  var wn = R('src/components/WhatsNewWidget.jsx');
  check('10j: the ABM release note follows ABL', wn.indexOf("version: 'v55.83-ABM'") > 0 && wn.indexOf("version: 'v55.83-ABM'") < wn.indexOf("version: 'v55.83-ABL'"));

  console.log('\nABM bank link clean-up: ' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack || e); process.exit(1); });
