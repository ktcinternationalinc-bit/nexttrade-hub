// v55.83-AHL — transfers the Wave / QuickBooks way, and the check of every transfer already marked (Max 13 Dec 2026: "transfers between
// company bank accounts have to work the way they work with wave or quickbooks and accepted by accounting standards"; "make sure that all
// of the transfers that we have are working the way they should work from an accounting perspective … not double counted").
// Runs the pure check, the server steps (pair, unpair, take Transfer off, an outside account, the automatic pairing) on an in-memory
// database, the REAL categories route's transfer actions, the SQL file's text, and the screens' source.
// Every name and amount here is made up ("Fixture …").
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
require(path.join(root, 'node_modules/sucrase/register'));
var MemDB = require('./helpers/memdb-wires.js');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }
var mockPath = path.join(__dirname, 'helpers', 'mock-supabase-js.js');
fs.writeFileSync(mockPath, 'module.exports={createClient:function(){return global.__db;}};');
var orig = Module._resolveFilename;
Module._resolveFilename = function (req) { if (req === '@supabase/supabase-js') { return mockPath; } if (/lib[\/]verified-caller(.js)?$/.test(req)) { return path.join(__dirname, 'helpers', 'stub-verified-caller.js'); } return orig.apply(this, arguments); };
function rd(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }

var TC = require(path.join(root, 'src/lib/transfer-check.js'));
var TS = require(path.join(root, 'src/lib/transfer-check-server.js'));
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var NT = 'NEXTRADE_BOOKS'; var RTM = 'RTM_BOOKS';
function id(n) { return '33333333-3333-4333-8333-' + String(1000000000000 + n).substring(1); }
var GID = '44444444-4444-4444-8444-444444444444'; var GID2 = '44444444-4444-4444-8444-555555555555';
function ln(n, o) {
  return Object.assign({ id: id(n), name: 'Fixture line ' + n, merchant_name: null, direction: 'out', classification: null, category_source: null, category_verified: false, review_status: 'unreviewed',
    amount_abs: 500, date: '2026-11-10', posted_date: '2026-11-10', pending: false, account_id: 'fx-ktc-chk', wave_business_id: US, transfer_group_id: null, company_category: null, company_category_source: null }, o || {});
}
var ACCOUNTS = [
  { plaid_account_id: 'fx-ktc-chk', name: 'Fixture KTC checking', mask: '1111', type: 'depository', wave_business_id: US, connection_id: 'c1' },
  { plaid_account_id: 'fx-ktc-sav', name: 'Fixture KTC savings', mask: '2222', type: 'depository', wave_business_id: US, connection_id: 'c1' },
  { plaid_account_id: 'fx-ktc-card', name: 'Fixture KTC card', mask: '3333', type: 'credit', wave_business_id: US, connection_id: 'c1' },
  { plaid_account_id: 'fx-rtm-chk', name: 'Fixture RTM checking', mask: '4444', type: 'depository', wave_business_id: RTM, connection_id: 'c2' },
  { plaid_account_id: 'fx-rtm-sav', name: 'Fixture RTM savings', mask: '5555', type: 'depository', wave_business_id: RTM, connection_id: 'c2' },
  { plaid_account_id: 'fx-nt-chk', name: 'Fixture NT checking', mask: '6666', type: 'depository', wave_business_id: NT, connection_id: 'c3' },
  { plaid_account_id: 'fx-nt-card', name: 'Fixture NT card', mask: '7777', type: 'credit', wave_business_id: NT, connection_id: 'c3' }
];
function acctMap() { var m = {}; ACCOUNTS.forEach(function (a) { m[a.plaid_account_id] = { type: a.type, label: a.name + ' ••' + a.mask }; }); return m; }
var KINDS = { 'ktc:transfer': 'transfer', 'ktc:intercompany_transfer': 'transfer', 'ktc:office': 'expense', 'ktc:professional_fees': 'expense',
  'nextrade:own_transfer': 'transfer', 'nextrade:card_payment': 'transfer', 'nextrade:supplies': 'expense', 'rtm:own_transfer': 'transfer', 'rtm:card_payment': 'transfer', 'rtm:fees': 'expense' };
function withCo(rows) { return rows.map(function (r) { return Object.assign({ company: r.wave_business_id === US ? 'ktc' : r.wave_business_id === NT ? 'nextrade' : 'rtm' }, r); }); }
function rowOf(rows, n) { return rows.filter(function (r) { return r.id === id(n); })[0] || null; }

function freshDb(lines) {
  var db = new MemDB({
    users: [{ id: 'u1', role: 'super_admin', name: 'Fixture Owner' }], module_permissions: [],
    plaid_accounts: ACCOUNTS.map(function (a) { return Object.assign({ is_private: false }, a); }), bank_connections: [{ id: 'c1', institution_name: 'Fixture Bank', status: 'active' }, { id: 'c2', institution_name: 'Fixture Bank B', status: 'active' }, { id: 'c3', institution_name: 'Fixture Bank C', status: 'active' }],
    expense_categories: [{ key: 'office', label: 'Fixture Office', kind: 'expense' }, { key: 'professional_fees', label: 'Fixture Professional fees', kind: 'expense' }, { key: 'transfer', label: 'Transfer', kind: 'transfer' }, { key: 'intercompany_transfer', label: 'Fixture InterCompany', kind: 'transfer' }],
    company_categories: [{ company_id: NT, key: 'own_transfer', label: 'Transfer between own accounts', kind: 'transfer', active: true }, { company_id: NT, key: 'card_payment', label: 'Credit card payment (transfer)', kind: 'transfer', active: true },
      { company_id: NT, key: 'supplies', label: 'Fixture Supplies', kind: 'expense', active: true }, { company_id: RTM, key: 'own_transfer', label: 'Transfer between own accounts', kind: 'transfer', active: true },
      { company_id: RTM, key: 'card_payment', label: 'Credit card payment (transfer)', kind: 'transfer', active: true }, { company_id: RTM, key: 'fees', label: 'Fixture Fees', kind: 'expense', active: true, is_payroll: false, direction: 'any' }],
    bank_transactions: lines, hub_audit_log: [], app_settings: []
  });
  // the Nextrade / RTM pairing step (hub_company_pair_transfer): both lines of the company, the card decides the category, one transaction
  db.rpcs = {
    hub_company_pair_transfer: function (a) {
      var p = a.p; var A = db.t.bank_transactions.filter(function (x) { return x.id === p.a; })[0]; var B = db.t.bank_transactions.filter(function (x) { return x.id === p.b; })[0];
      if (!p.actor) { return { data: null, error: { message: 'HUB_GUARD: no signed-in person.' } }; }
      if (!A || !B || A.wave_business_id !== p.company_id || B.wave_business_id !== p.company_id) { return { data: null, error: { message: 'HUB_GUARD: both lines must belong to this company.' } }; }
      var card = ACCOUNTS.some(function (x) { return (x.plaid_account_id === A.account_id || x.plaid_account_id === B.account_id) && x.type === 'credit'; });
      var key = card ? 'card_payment' : 'own_transfer';
      [A, B].forEach(function (x) { x.company_category = key; x.company_category_source = 'manual'; x.transfer_group_id = GID2; });
      return { data: { ok: true, transfer_group_id: GID2, category: key }, error: null };
    },
    hub_company_unpair_transfer: function (a) {
      var p = a.p; var n = 0; db.t.bank_transactions.forEach(function (x) { if (x.transfer_group_id === p.transfer_group_id) { x.transfer_group_id = null; x.company_category = null; x.company_category_source = null; n++; } });
      return { data: { ok: true, unpaired: n }, error: null };
    }
  };
  return db;
}

(async function main() {
  console.log('1. the check (pure): every line marked as a transfer, what is wrong, the fix');
  var lines = withCo([
    // a correct KTC pair: checking → savings, the same day
    ln(1, { classification: 'transfer', transfer_group_id: GID, direction: 'out', account_id: 'fx-ktc-chk' }), ln(2, { classification: 'transfer', transfer_group_id: GID, direction: 'in', account_id: 'fx-ktc-sav', date: '2026-11-11', posted_date: '2026-11-11' }),
    // a lone KTC transfer, its other side has no category → pair (safe)
    ln(3, { classification: 'transfer', amount_abs: 120, date: '2026-10-01', posted_date: '2026-10-01' }), ln(4, { amount_abs: 120, direction: 'in', account_id: 'fx-ktc-sav', date: '2026-10-02', posted_date: '2026-10-02' }),
    // a lone KTC transfer whose other side a person booked as Office → counted twice
    ln(5, { classification: 'transfer', amount_abs: 77, date: '2026-09-01', posted_date: '2026-09-01' }), ln(6, { amount_abs: 77, direction: 'in', account_id: 'fx-ktc-sav', classification: 'office', category_source: 'classification', date: '2026-09-01', posted_date: '2026-09-01' }),
    // KTC → RTM marked as a transfer → between two companies (fees)
    ln(7, { classification: 'transfer', amount_abs: 900, date: '2026-08-05', posted_date: '2026-08-05' }), ln(8, { wave_business_id: RTM, account_id: 'fx-rtm-chk', amount_abs: 900, direction: 'in', date: '2026-08-06', posted_date: '2026-08-06' }),
    // KTC InterCompany with no RTM side: money with another company, not listed
    ln(9, { classification: 'intercompany_transfer', amount_abs: 333, date: '2026-07-01', posted_date: '2026-07-01' }),
    // a pair whose amounts differ
    ln(10, { classification: 'transfer', transfer_group_id: '44444444-4444-4444-8444-000000000010', amount_abs: 50 }), ln(11, { classification: 'transfer', transfer_group_id: '44444444-4444-4444-8444-000000000010', amount_abs: 55, direction: 'in', account_id: 'fx-ktc-sav' }),
    // three lines in one pair
    ln(12, { classification: 'transfer', transfer_group_id: '44444444-4444-4444-8444-000000000012', amount_abs: 60, date: '2026-06-01', posted_date: '2026-06-01' }), ln(13, { classification: 'transfer', transfer_group_id: '44444444-4444-4444-8444-000000000012', amount_abs: 60, direction: 'in', account_id: 'fx-ktc-sav', date: '2026-06-01', posted_date: '2026-06-01' }), ln(14, { classification: 'transfer', transfer_group_id: '44444444-4444-4444-8444-000000000012', amount_abs: 60, direction: 'in', account_id: 'fx-ktc-card', date: '2026-06-01', posted_date: '2026-06-01' }),
    // a lone transfer with nothing anywhere
    ln(15, { classification: 'transfer', amount_abs: 4321, date: '2026-05-01', posted_date: '2026-05-01' }),
    // a lone transfer whose outside account was written down
    ln(16, { classification: 'transfer', amount_abs: 4444, date: '2026-05-02', posted_date: '2026-05-02', transfer_other_account_name: 'Fixture outside savings' }),
    // a Nextrade card payment with two possible other sides → pick one
    ln(17, { wave_business_id: NT, account_id: 'fx-nt-chk', company_category: 'card_payment', company_category_source: 'rule', amount_abs: 210, date: '2026-04-10', posted_date: '2026-04-10' }),
    ln(18, { wave_business_id: NT, account_id: 'fx-nt-card', amount_abs: 210, direction: 'in', date: '2026-04-10', posted_date: '2026-04-10' }), ln(19, { wave_business_id: NT, account_id: 'fx-nt-card', amount_abs: 210, direction: 'in', date: '2026-04-11', posted_date: '2026-04-11' }),
    // a pair 9 days apart
    ln(20, { classification: 'transfer', transfer_group_id: '44444444-4444-4444-8444-000000000020', amount_abs: 70, date: '2026-03-01', posted_date: '2026-03-01' }), ln(21, { classification: 'transfer', transfer_group_id: '44444444-4444-4444-8444-000000000020', amount_abs: 70, direction: 'in', account_id: 'fx-ktc-sav', date: '2026-03-10', posted_date: '2026-03-10' }),
    // a duplicate copy and a pending line are never listed
    ln(22, { classification: 'transfer', review_status: 'duplicate', amount_abs: 81 }), ln(23, { classification: 'transfer', pending: true, amount_abs: 82 })
  ]);
  var rows = TC.checkTransfers({ lines: lines, kinds: KINDS, accounts: acctMap() });
  check('a correct pair: both sides "Paired correctly"', rowOf(rows, 1).flag === 'paired_ok' && rowOf(rows, 2).flag === 'paired_ok' && rowOf(rows, 1).kind_words === 'Transfer between own accounts', [rowOf(rows, 1), rowOf(rows, 2)]);
  var r3 = rowOf(rows, 3);
  check('one side missing, one blank line matches (same amount, other way, 1 day, another account) → "pair them" (safe)', r3.flag === 'one_side_missing' && r3.fix.kind === 'pair' && r3.fix.safe === true && r3.fix.other_id === id(4), r3);
  check('the blank line is not itself listed (it is not marked as a transfer)', !rowOf(rows, 4));
  var r5 = rowOf(rows, 5);
  check('the other side is booked as Office by a person → "Counted twice"; fix pairs them (not marked safe)', r5.flag === 'double_counted' && r5.fix.kind === 'pair' && r5.fix.other_id === id(6) && !r5.fix.safe && r5.other.category === 'office', r5);
  var r7 = rowOf(rows, 7);
  check('KTC → RTM marked as a transfer → "Between two companies", KTC books it as Professional Fees', r7.flag === 'other_company' && /Professional Fees/.test(r7.fix.words) && r7.other.company === 'rtm', r7);
  check('KTC InterCompany with no RTM side is not listed (money with another company has one side in these books)', !rowOf(rows, 9));
  check('a pair whose amounts differ → "The two sides do not agree" → Unpair', rowOf(rows, 10).flag === 'mismatch' && rowOf(rows, 10).fix.kind === 'unpair' && /50\.00 and \$55\.00/.test(rowOf(rows, 10).fix.words), rowOf(rows, 10));
  check('three lines in one pair → "Paired with more than one line" → Unpair', rowOf(rows, 12).flag === 'paired_twice' && rowOf(rows, 13).flag === 'paired_twice' && rowOf(rows, 12).fix.kind === 'unpair');
  check('nothing matches → one side missing: record the outside account or give it a category', rowOf(rows, 15).flag === 'one_side_missing' && rowOf(rows, 15).fix.kind === 'record_or_recategorize');
  check('an outside account written down → "Other side is an account outside the Hub", not a problem', rowOf(rows, 16).flag === 'outside_hub' && /Fixture outside savings/.test(rowOf(rows, 16).fix.words));
  check('two possible other sides → "pick the right one" (never guessed)', rowOf(rows, 17).flag === 'one_side_missing' && rowOf(rows, 17).fix.kind === 'choose' && rowOf(rows, 17).candidates.length === 2, rowOf(rows, 17));
  check('a pair 9 days apart is listed to check (dates disagree)', rowOf(rows, 20).flag === 'mismatch' && /9 days apart/.test(rowOf(rows, 20).fix.words), rowOf(rows, 20));
  check('a duplicate copy and a pending line are never listed', !rowOf(rows, 22) && !rowOf(rows, 23));
  check('problems first: the first rows are the worst', rows[0].rank <= rows[rows.length - 1].rank && rows[rows.length - 1].flag === 'paired_ok' || rows[rows.length - 1].flag === 'outside_hub');
  var cnt = TC.transferCounts(rows);
  check('counts: "to fix" leaves out paired correctly and outside accounts', cnt.problems === rows.filter(function (r) { return r.flag !== 'paired_ok' && r.flag !== 'outside_hub'; }).length && cnt.paired_ok === 2 && cnt.outside_hub === 1, cnt);
  check('the other side: 3 days, the other way, another account, not paired / pending / a copy', TC.sidesFor(ln(90, { company: 'ktc' }), withCo([ln(91, { direction: 'in', account_id: 'fx-ktc-sav', date: '2026-11-13', posted_date: '2026-11-13' }), ln(92, { direction: 'in', account_id: 'fx-ktc-sav', date: '2026-11-14', posted_date: '2026-11-14' }),
    ln(93, { direction: 'in', account_id: 'fx-ktc-chk' }), ln(94, { direction: 'out', account_id: 'fx-ktc-sav' }), ln(95, { direction: 'in', account_id: 'fx-ktc-sav', transfer_group_id: GID }), ln(96, { direction: 'in', account_id: 'fx-ktc-sav', pending: true }), ln(97, { direction: 'in', account_id: 'fx-ktc-sav', review_status: 'duplicate' }), ln(98, { direction: 'in', account_id: 'fx-ktc-sav', amount_abs: 500.01 })])).map(function (x) { return x.id; }).join() === id(91));
  check('names: "Card payment" when one side is a card, else "Transfer between own accounts"', TC.transferName({ account_id: 'fx-ktc-chk' }, { account_id: 'fx-ktc-card' }, acctMap()) === 'Card payment' && TC.transferName({ account_id: 'fx-ktc-chk' }, { account_id: 'fx-ktc-sav' }, acctMap()) === 'Transfer between own accounts');

  console.log('2. the server steps on an in-memory database');
  var db = freshDb([ln(1, { classification: 'transfer' }), ln(2, { direction: 'in', account_id: 'fx-ktc-sav' }), ln(3, { direction: 'in', account_id: 'fx-ktc-chk' }), ln(4, { wave_business_id: RTM, account_id: 'fx-rtm-chk', direction: 'in' }), ln(5, { direction: 'in', account_id: 'fx-ktc-sav', amount_abs: 501 })]);
  var bad1 = await TS.pairLines(db, { by: 'u1', a: id(1), b: id(3), company: 'ktc' });
  check('pair: both lines in the same account → refused, nothing changed', !!bad1.error && /same bank account/.test(bad1.error) && !db.t.bank_transactions[0].transfer_group_id, bad1);
  var bad2 = await TS.pairLines(db, { by: 'u1', a: id(1), b: id(4), company: 'ktc' });
  check('pair: KTC with RTM → refused ("KTC → RTM is fees")', !!bad2.error && /KTC and RTM/.test(bad2.error), bad2);
  var bad3 = await TS.pairLines(db, { by: 'u1', a: id(1), b: id(5), company: 'ktc' });
  check('pair: amounts differ → refused', !!bad3.error && /amounts differ/.test(bad3.error), bad3);
  var ok1 = await TS.pairLines(db, { by: 'u1', a: id(1), b: id(2), company: 'ktc', screen: 'transfers' });
  var L1 = db.t.bank_transactions[0]; var L2 = db.t.bank_transactions[1];
  check('pair: one transfer, two sides — the same group, both "transfer"', !ok1.error && L1.transfer_group_id && L1.transfer_group_id === L2.transfer_group_id && L2.classification === 'transfer', ok1);
  var hist = db.t.hub_audit_log.filter(function (a) { return a.action === 'category_change'; });
  check('pair: the line that changed gets a history row (screen "Transfers check"), plus the audit row', hist.length === 1 && hist[0].entity_id === id(2) && hist[0].details.screen === 'transfers' && db.t.hub_audit_log.some(function (a) { return a.action === 'transfer_paired'; }), hist);
  var again = await TS.pairLines(db, { by: 'u1', a: id(1), b: id(2), company: 'ktc' });
  check('pair: already paired → refused', !!again.error && /already paired/.test(again.error));
  var un1 = await TS.unpairGroup(db, { by: 'u1', group_id: L1.transfer_group_id, company: 'ktc' });
  check('unpair (KTC): both lines lose the group AND the category, like Nextrade / RTM; source "cleared"', !un1.error && !L1.transfer_group_id && !L2.transfer_group_id && L1.classification === null && L2.classification === null && L1.category_source === 'cleared', un1);
  check('unpair: history rows say what they were (before "transfer")', db.t.hub_audit_log.filter(function (a) { return a.action === 'category_change' && a.details.after === null && a.details.before === 'transfer'; }).length === 2);
  check('unpair: another company\'s transfer → not found', !!(await TS.unpairGroup(db, { by: 'u1', group_id: GID, company: 'rtm' })).error);

  console.log('3. picking Transfer: paired by itself only when exactly one line can be the other side');
  var db2 = freshDb([ln(1, { classification: 'transfer', category_source: 'classification' }), ln(2, { direction: 'in', account_id: 'fx-ktc-sav', date: '2026-11-12', posted_date: '2026-11-12' }),
    ln(3, { classification: 'transfer', amount_abs: 40 }), ln(4, { direction: 'in', account_id: 'fx-ktc-sav', amount_abs: 40 }), ln(5, { direction: 'in', account_id: 'fx-ktc-card', amount_abs: 40 }),
    ln(6, { classification: 'transfer', amount_abs: 30 }), ln(7, { direction: 'in', account_id: 'fx-ktc-sav', amount_abs: 30, classification: 'office', category_source: 'classification' }),
    ln(8, { classification: 'transfer', amount_abs: 20 }), ln(9, { direction: 'in', account_id: 'fx-ktc-sav', amount_abs: 20, date: '2026-11-20', posted_date: '2026-11-20' })]);
  var ap = await TS.autoPair(db2, { by: 'u1', company: 'ktc', ids: [id(1), id(3), id(6), id(8)], screen: 'all_transactions' });
  var T = function (n) { return db2.t.bank_transactions.filter(function (x) { return x.id === id(n); })[0]; };
  check('one blank line matches → paired by itself', ap.paired.length === 1 && ap.paired[0].id === id(1) && T(1).transfer_group_id && T(1).transfer_group_id === T(2).transfer_group_id && T(2).classification === 'transfer', ap);
  check('two lines match → not paired (the screen asks which account)', !T(3).transfer_group_id && ap.waiting.indexOf(id(3)) >= 0);
  check('the only match is a line a person booked → not paired (listed on the check for a person to decide)', !T(6).transfer_group_id && T(7).classification === 'office' && ap.waiting.indexOf(id(6)) >= 0);
  check('the match is 10 days away → not paired', !T(8).transfer_group_id && ap.waiting.indexOf(id(8)) >= 0);
  var db3 = freshDb([ln(1, { wave_business_id: NT, account_id: 'fx-nt-chk', company_category: 'card_payment', company_category_source: 'manual', amount_abs: 210 }), ln(2, { wave_business_id: NT, account_id: 'fx-nt-card', amount_abs: 210, direction: 'in' })]);
  var ap3 = await TS.autoPair(db3, { by: 'u1', company: 'nextrade', ids: [id(1)], scope: { all: true } });
  check('Nextrade: a card payment pairs through the company step (Card payment on both sides)', ap3.paired.length === 1 && db3.t.bank_transactions[1].company_category === 'card_payment' && db3.t.bank_transactions[1].transfer_group_id === GID2, ap3);

  console.log('4. take Transfer off, an account outside the Hub');
  var db4 = freshDb([ln(1, { classification: 'transfer', category_source: 'classification' }), ln(2, { classification: 'transfer', transfer_group_id: GID })]);
  var rc0 = await TS.recategorize(db4, { by: 'u1', id: id(1), category_key: 'intercompany_transfer', company: 'ktc' });
  check('take Transfer off: another transfer category is refused', !!rc0.error, rc0);
  var rc1 = await TS.recategorize(db4, { by: 'u1', id: id(1), category_key: 'professional_fees', company: 'ktc' });
  check('take Transfer off: the line gets its category, with a history row', !rc1.error && db4.t.bank_transactions[0].classification === 'professional_fees' && db4.t.hub_audit_log.some(function (a) { return a.action === 'category_change' && a.details.before === 'transfer' && a.details.after === 'professional_fees'; }), rc1);
  check('take Transfer off a paired line → refused (unpair first)', /unpair it first/.test((await TS.recategorize(db4, { by: 'u1', id: id(2), category_key: 'office', company: 'ktc' })).error || ''));
  var db5 = freshDb([ln(1, { classification: 'transfer' })]);
  check('outside account: a name shorter than 3 letters is refused', (await TS.recordOther(db5, { by: 'u1', id: id(1), name: 'x', company: 'ktc' })).status === 400);
  var ro = await TS.recordOther(db5, { by: 'u1', id: id(1), name: 'Fixture outside savings ••9', company: 'ktc' });
  check('outside account: the name, who and when are kept on the line; it stays a transfer; audit row', !ro.error && db5.t.bank_transactions[0].transfer_other_account_name === 'Fixture outside savings ••9' && db5.t.bank_transactions[0].transfer_other_set_by === 'u1' && db5.t.bank_transactions[0].classification === 'transfer' && db5.t.hub_audit_log.some(function (a) { return a.action === 'transfer_other_account_recorded'; }), ro);
  check('outside account: another company\'s line → not found', (await TS.recordOther(db5, { by: 'u1', id: id(1), name: 'Fixture name', company: 'rtm' })).status === 404);

  console.log('5. the whole check on the database (read only)');
  var db6 = freshDb([ln(1, { classification: 'transfer', amount_abs: 120 }), ln(2, { amount_abs: 120, direction: 'in', account_id: 'fx-ktc-sav' }), ln(3, { classification: 'transfer', amount_abs: 900 }), ln(4, { wave_business_id: RTM, account_id: 'fx-rtm-chk', amount_abs: 900, direction: 'in' }),
    ln(5, { wave_business_id: RTM, account_id: 'fx-rtm-chk', company_category: 'own_transfer', company_category_source: 'manual', amount_abs: 15 }), ln(6, { classification: 'transfer', amount_abs: 999, account_id: 'fx-ktc-chk', is_private_fixture: true })]);
  var before6 = JSON.stringify(db6.t.bank_transactions);
  var ck = await TS.transferCheck(db6, { visible: function (l) { return !l.is_private_fixture; } });
  check('reads every company; changes nothing', !ck.error && JSON.stringify(db6.t.bank_transactions) === before6, ck.error);
  check('KTC lone transfer → pair; KTC → RTM → two companies; RTM own transfer alone → one side missing', rowOf(ck.rows, 1).fix.kind === 'pair' && rowOf(ck.rows, 3).flag === 'other_company' && rowOf(ck.rows, 5).flag === 'one_side_missing', ck.rows);
  check('a line the person may not see is not listed', !rowOf(ck.rows, 6));

  console.log('6. the categories route (real): transfers / transfer_sides / transfer_pair / transfer_unpair');
  var route = require(path.join(root, 'src/app/api/accounting/categories/route.js'));
  var signIn = require('./helpers/test-sign-in');
  async function call(db, body, user) { global.__db = db; var r = await route.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: user || 'u1' }, body)); }, headers: signIn.signedHeaders(user || 'u1') }); return { status: r.status, j: await r.json() }; }
  var db7 = freshDb([ln(1, { classification: 'transfer', amount_abs: 120 }), ln(2, { amount_abs: 120, direction: 'in', account_id: 'fx-ktc-sav' }), ln(3, { wave_business_id: RTM, account_id: 'fx-rtm-chk', company_category: 'own_transfer', amount_abs: 15 })]);
  var c1 = await call(db7, { action: 'transfers', company: 'ktc' });
  check('transfers (KTC): only KTC rows; counts; the tax-record note', c1.status === 200 && c1.j.rows.length === 1 && c1.j.rows[0].company === 'ktc' && c1.j.counts.problems === 1 && /tax record/.test(c1.j.tax_record_note || ''), c1.j);
  var c2 = await call(db7, { action: 'transfers', company: 'all' });
  check('transfers (all three, super admin): KTC and RTM rows', c2.status === 200 && c2.j.rows.length === 2, c2.j);
  var c3 = await call(db7, { action: 'transfer_sides', company: 'ktc', id: id(1) });
  check('transfer_sides: the one line on another account', c3.status === 200 && c3.j.candidates.length === 1 && c3.j.candidates[0].id === id(2) && c3.j.candidates[0].account === 'Fixture KTC savings ••2222', c3.j);
  var c4 = await call(db7, { action: 'transfer_pair', company: 'ktc', a: id(1), b: id(2) });
  check('transfer_pair: paired, plain message', c4.status === 200 && /one transfer, two sides/.test(c4.j.message) && db7.t.bank_transactions[1].classification === 'transfer', c4.j);
  var c5 = await call(db7, { action: 'transfer_pair', company: 'rtm', a: id(1), b: id(2) });
  check('transfer_pair with the wrong company → refused', c5.status >= 400, c5.j);
  var c6 = await call(db7, { action: 'transfer_unpair', company: 'ktc', group_id: db7.t.bank_transactions[0].transfer_group_id });
  check('transfer_unpair: both lines have no category now', c6.status === 200 && db7.t.bank_transactions[0].classification === null && db7.t.bank_transactions[1].classification === null, c6.j);

  console.log('7. SQL, screens, code rules');
  var sql = rd('sql/v55-83-AHL-transfers.sql'); var rb = rd('sql/v55-83-AHL-transfers-ROLLBACK.sql');
  check('SQL: add only (ADD COLUMN IF NOT EXISTS ×3, one name check), no DELETE / DROP / UPDATE', (sql.match(/ADD COLUMN IF NOT EXISTS/g) || []).length === 3 && /bank_transactions_transfer_other_name_chk/.test(sql) && !/\bDELETE\b|\bDROP\b|\bUPDATE\b|\bTRUNCATE\b/i.test(sql.replace(/--[^\n]*/g, '')));
  check('undo: drops the name check only (keeps the columns and names)', /DROP CONSTRAINT IF EXISTS bank_transactions_transfer_other_name_chk/.test(rb) && !/DROP COLUMN/i.test(rb));
  var src = ['src/lib/transfer-check.js', 'src/lib/transfer-check-server.js'].map(rd).join('\n');
  check('server code: no arrow functions, template strings, const or let', !/=>|`|\bconst\b|\blet\b/.test(src.replace(/\/\/[^\n]*/g, '')));
  var panel = rd('src/components/TransferCheckPanel.jsx');
  check('screen: the check list (problems first, filters, one-click fixes) and "which account?" window', /export default function TransferCheckPanel/.test(panel) && /export function TransferSidePicker/.test(panel) && /transfer_record_other/.test(panel) && /The other account is not in the Hub/.test(panel));
  check('screen: dark palette has no near-white text on a near-white box (light-box rule)', !/background: '#f[0-9a-f]{5}'[^}]*color: '#f/.test(panel));
  var mounts = ['src/components/AllTransactionsTab.jsx', 'src/components/CompanyBooksTab.jsx', 'src/components/accounting-portal/PortalTransactions.jsx'].map(rd);
  check('the check opens from KTC transactions, the Nextrade / RTM books and the Tax portal', mounts.every(function (s) { return /<TransferCheckPanel/.test(s); }));
  var er = rd('src/app/api/accounting/expense-rules/route.js'); var bw = rd('src/app/api/accounting/bank-write/route.js'); var cb = rd('src/app/api/accounting/company-books/route.js');
  check('every save path pairs by itself after Transfer (KTC transactions, Bank review, the books)', /autoPair\(db, \{ by: by, company: 'ktc'/.test(er) && /autoPair\(db, \{ by: by, company: 'ktc', ids: \[cRes\.data\[0\]\.id\]/.test(bw) && /autoPair\(db, \{ by: userId, company: comp\.key/.test(cb));
  check('KTC unpair takes the category off too (classification null, source cleared)', /update\(\{ transfer_group_id: null, classification: null, category_source: 'cleared', updated_by: by \}\)\.eq\('transfer_group_id', gid2\)/.test(er));

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
