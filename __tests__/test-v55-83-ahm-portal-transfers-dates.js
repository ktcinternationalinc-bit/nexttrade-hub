// v55.83-AHM — Tax portal → Transactions (Max 13 Dec 2026, "Yes, build all three"):
//   (a) the two halves of a Wave transfer (its other side a Wave "Transfers" account — Transfer Clearing, Transfers between KTC
//       accounts — or only KTC's own bank / card accounts) say "Transfer", never the red "Not categorised";
//   (b) a date typed outside the loaded period switches the period at the top to Custom dates and reloads, so dates work across years.
// Runs the pure rule, KTC's book month (ktcWaveMonth) on a made-up tax record, the screen's pure date rule, and the screens' source.
// Every name and amount here is made up ("Fixture …").
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'x'; // the screen file loads the browser client
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra))); }
function rd(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }

var CH = require(path.join(root, 'src/lib/category-hub.js'));
var CHS = require(path.join(root, 'src/lib/category-hub-server.js'));

// A made-up tax record: Wave lines, two per transaction
var n = 0;
function wl(txn, date, account, type, group, debit, credit, desc) {
  n++; return { month_start: date.substring(0, 7) + '-01', source_row: n, posted_date: date, wave_posted_date: null, wave_transaction_id: txn, transaction_ref: txn,
    account_name: account, account_type: type, account_group: group, debit_minor: debit, credit_minor: credit, description: desc, line_description: null, vendor: null, customer: null, memo: null };
}
var CARD = 'Fixture card (9001)'; var CHK = 'Fixture checking (9002)'; var SAV = 'Fixture savings (9003)';
var LINES = [
  // T1 / T2 — Wave's two transactions for one card payment, each with Transfer Clearing as the other side
  wl('fx-t1', '2026-01-01', CARD, 'Credit Card', 'Liability', 100000, 0, 'Fixture AUTOMATIC PAYMENT'),
  wl('fx-t1', '2026-01-01', 'Transfer Clearing', 'Transfers', 'Asset', 0, 100000, 'Fixture AUTOMATIC PAYMENT'),
  wl('fx-t2', '2026-01-01', CHK, 'Cash and Bank', 'Asset', 0, 100000, 'Created Transfer: Fixture AUTOMATIC PAYMENT'),
  wl('fx-t2', '2026-01-01', 'Transfer Clearing', 'Transfers', 'Asset', 100000, 0, 'Created Transfer: Fixture AUTOMATIC PAYMENT'),
  // T3 — the other Wave transfer account name
  wl('fx-t3', '2026-01-05', SAV, 'Cash and Bank', 'Asset', 25000, 0, 'Fixture move in'),
  wl('fx-t3', '2026-01-05', 'Transfers between KTC accounts', 'Transfers', 'Asset', 0, 25000, 'Fixture move in'),
  // T4 — one transaction between two own accounts (no clearing line)
  wl('fx-t4', '2026-01-07', CHK, 'Cash and Bank', 'Asset', 0, 5000, 'Fixture to savings'),
  wl('fx-t4', '2026-01-07', SAV, 'Cash and Bank', 'Asset', 5000, 0, 'Fixture to savings'),
  // T5 — a spending line (not a transfer)
  wl('fx-t5', '2026-01-08', CARD, 'Credit Card', 'Liability', 0, 1234, 'Fixture taxi'),
  wl('fx-t5', '2026-01-08', 'Fixture Travel', 'Operating Expense', 'Expense', 1234, 0, 'Fixture taxi'),
  // T6 — a customer payment (Accounts Receivable): not a transfer, stays as it was
  wl('fx-t6', '2026-01-09', CHK, 'Cash and Bank', 'Asset', 77700, 0, 'Fixture customer payment'),
  wl('fx-t6', '2026-01-09', 'Accounts Receivable', 'System Receivable Invoice', 'Asset', 0, 77700, 'Fixture customer payment'),
  // T7 — a Transfers line together with an expense line: income / expense wins, not a transfer
  wl('fx-t7', '2026-01-10', CHK, 'Cash and Bank', 'Asset', 0, 3000, 'Fixture mixed'),
  wl('fx-t7', '2026-01-10', 'Transfer Clearing', 'Transfers', 'Asset', 1000, 0, 'Fixture mixed'),
  wl('fx-t7', '2026-01-10', 'Fixture Travel', 'Operating Expense', 'Expense', 2000, 0, 'Fixture mixed')
];
function txnOf(id) { return LINES.filter(function (l) { return l.wave_transaction_id === id; }); }

(async function () {
  console.log('\n(a) the rule: which Wave transactions are transfers');
  check('a1 card half with Transfer Clearing → transfer, the other side named', JSON.stringify(CH.waveTransferOf(txnOf('fx-t1'), txnOf('fx-t1')[0])) === JSON.stringify({ account: 'Transfer Clearing' }), CH.waveTransferOf(txnOf('fx-t1'), txnOf('fx-t1')[0]));
  check('a2 bank half with Transfer Clearing → transfer', !!CH.waveTransferOf(txnOf('fx-t2'), txnOf('fx-t2')[0]));
  check('a3 "Transfers between KTC accounts" → transfer', (CH.waveTransferOf(txnOf('fx-t3'), txnOf('fx-t3')[0]) || {}).account === 'Transfers between KTC accounts');
  var t4 = CH.waveTransferOf(txnOf('fx-t4'), txnOf('fx-t4')[0]);
  check('a4 two own bank accounts, nothing else → transfer, the other account named', t4 && t4.account === SAV, t4);
  check('a5 a spending line → not a transfer', CH.waveTransferOf(txnOf('fx-t5'), txnOf('fx-t5')[0]) === null);
  check('a6 a customer payment (Accounts Receivable) → not a transfer', CH.waveTransferOf(txnOf('fx-t6'), txnOf('fx-t6')[0]) === null);
  check('a7 a Transfers line with an expense line → not a transfer (income / expense wins)', CH.waveTransferOf(txnOf('fx-t7'), txnOf('fx-t7')[0]) === null);
  check('a8 one lone bank line → not a transfer', CH.waveTransferOf([txnOf('fx-t4')[0]], txnOf('fx-t4')[0]) === null && CH.waveTransferOf([], null) === null);
  check('a9 the Wave type name is "Transfers"', CH.WAVE_TRANSFER_TYPE === 'Transfers');

  console.log('\n(a) KTC’s book month (the rows Tax portal → Transactions shows)');
  function thenable(v) { var q = { select: function () { return q; }, eq: function () { return q; }, in: function () { return q; }, gte: function () { return q; }, lte: function () { return q; }, order: function () { return q; }, range: function () { return q; }, then: function (a, b) { return Promise.resolve(v).then(a, b); } }; return q; }
  var calls = [];
  var db = {
    from: function (t) { calls.push('from:' + t); return thenable({ data: [], error: null }); },
    rpc: function (name, a) {
      calls.push('rpc:' + name);
      if (name === 'wave_history_ledger_totals') { return Promise.resolve({ data: [], error: null }); }
      if (name === 'wave_history_ledger_lines') { return Promise.resolve({ data: a.p_after_month ? [] : LINES.filter(function (l) { return l.posted_date >= a.p_from && l.posted_date <= a.p_to; }), error: null }); }
      return Promise.resolve({ data: null, error: { message: 'unexpected rpc ' + name } });
    }
  };
  var wm = await CHS.ktcWaveMonth(db, { from: '2026-01-01', to: '2026-01-31', payroll: true });
  check('b1 the month reads', !wm.error && Array.isArray(wm.rows), wm.error);
  function rowOf(desc, acct) { return (wm.rows || []).filter(function (r) { return r.description === desc && r.wave_account === acct; })[0] || null; }
  var r1 = rowOf('Fixture AUTOMATIC PAYMENT', CARD); var r2 = rowOf('Created Transfer: Fixture AUTOMATIC PAYMENT', CHK);
  check('b2 both halves of the card payment are rows', !!r1 && !!r2);
  check('b3 both halves say tax_transfer, other side Transfer Clearing', r1 && r2 && r1.tax_transfer === true && r2.tax_transfer === true && r1.tax_transfer_account === 'Transfer Clearing' && r2.tax_transfer_account === 'Transfer Clearing', [r1, r2]);
  check('b4 they are still "none" for the tax reports (nothing to move)', r1 && r1.tax_kind === 'none' && r1.move === null);
  var r4a = rowOf('Fixture to savings', CHK); var r4b = rowOf('Fixture to savings', SAV);
  check('b5 own-account transfer: each half names the other account', r4a && r4b && r4a.tax_transfer && r4a.tax_transfer_account === SAV && r4b.tax_transfer_account === CHK, [r4a, r4b]);
  var r5 = rowOf('Fixture taxi', CARD); var r6 = rowOf('Fixture customer payment', CHK); var r7 = rowOf('Fixture mixed', CHK);
  check('b6 spending / customer payment / mixed lines are NOT transfers', r5 && r6 && r7 && r5.tax_transfer === false && r6.tax_transfer === false && r7.tax_transfer === false && r5.tax_transfer_account === null, [r5, r6, r7]);
  check('b7 a Transfer Clearing line is never a row of its own (only bank / card lines are)', (wm.rows || []).every(function (r) { return r.wave_account !== 'Transfer Clearing' && r.wave_account !== 'Transfers between KTC accounts'; }));
  check('b8 read only: no table was written (only reads and the two tax-record readers)', calls.every(function (c) { return c === 'from:plaid_accounts' || c === 'rpc:wave_history_ledger_totals' || c === 'rpc:wave_history_ledger_lines'; }), calls);

  console.log('\n(b) a date outside the period: the period it asks for');
  var PT = require(path.join(root, 'src/components/accounting-portal/PortalTransactions.jsx'));
  var W = PT.widenedPeriod;
  check('c1 the screen exports the pure rule', typeof W === 'function' && typeof PT.fullDate === 'function');
  check('c2 From 2025-12-20 with 2026 chosen, To empty → 2025-12-20 to 2026-12-31', JSON.stringify(W('from', '2025-12-20', '', '2026-01-01', '2026-12-31')) === JSON.stringify({ from: '2025-12-20', to: '2026-12-31' }));
  check('c3 To typed first (2026-01-06), then From 2025-12-20 → exactly 2025-12-20 to 2026-01-06', JSON.stringify(W('from', '2025-12-20', '2026-01-06', '2026-01-01', '2026-12-31')) === JSON.stringify({ from: '2025-12-20', to: '2026-01-06' }));
  check('c4 To 2027-01-15 with 2026 chosen → 2026-01-01 to 2027-01-15', JSON.stringify(W('to', '2027-01-15', '', '2026-01-01', '2026-12-31')) === JSON.stringify({ from: '2026-01-01', to: '2027-01-15' }));
  check('c5 From after the period’s end → runs to that year’s 31 Dec', JSON.stringify(W('from', '2027-03-01', '', '2026-01-01', '2026-12-31')) === JSON.stringify({ from: '2027-03-01', to: '2027-12-31' }));
  check('c6 To before the period’s start → starts that year’s 1 Jan', JSON.stringify(W('to', '2025-06-30', '', '2026-01-01', '2026-12-31')) === JSON.stringify({ from: '2025-01-01', to: '2025-06-30' }));
  check('c7 the same period → nothing changes (null)', W('from', '2026-01-01', '', '2026-01-01', '2026-12-31') === null);
  check('c8 half-typed years are not dates yet (0002-…, 0202-…), 2000–2100 only', !PT.fullDate('0002-12-20') && !PT.fullDate('0202-12-20') && !PT.fullDate('1999-12-31') && PT.fullDate('2025-12-20') && !PT.fullDate(''));
  check('c9 the RTM year (1 Nov – 31 Oct) works the same way', JSON.stringify(W('from', '2025-09-15', '', '2025-11-01', '2026-10-31')) === JSON.stringify({ from: '2025-09-15', to: '2026-10-31' }));

  console.log('\n(a)+(b) the screens');
  var src = rd('src/components/accounting-portal/PortalTransactions.jsx').split('\r\n').join('\n');
  check('d1 the category cell shows Transfer (not red) for a tax-record transfer with no Hub category', /if \(!r\.category && r\.tax_transfer\) \{ return <span title=\{transferWords\(r\)\}><Status theme=\{T\} value="credit" label=\{TRANSFER_TEXT\} \/><\/span>; \}/.test(src));
  check('d2 "Not categorised only" leaves tax-record transfers out', src.indexOf('if (uncat && (r.category_key || r.tax_transfer)) { return false; }') >= 0);
  check('d3 the category filter has "Transfer (tax record)"', src.indexOf("if (taxTr) { list.unshift([TAX_TRANSFER_KEY, TRANSFER_TEXT + ' (tax record)']); }") >= 0 && src.indexOf("(r.category_key || (r.tax_transfer ? TAX_TRANSFER_KEY : NONE_KEY)) !== cat") >= 0);
  check('d4 the text, the download and the search say Transfer', src.indexOf("category_text: l.category || (l.tax_transfer ? TRANSFER_TEXT : NOT_CAT)") >= 0 && /l\.tax_transfer \? 'Transfer — ' \+ \(l\.tax_transfer_account/.test(src));
  check('d5 the line panel says Transfer (tax record), not the red status', src.indexOf("['Category', row.category || (row.tax_transfer ? TRANSFER_TEXT + ' (tax record)' : NOT_CAT)]") >= 0 && src.indexOf("f[0] === 'Category' && !row.category && !row.tax_transfer ?") >= 0);
  check('d6 the change box explains: needs no category; a pick changes the Hub line only', src.indexOf('It needs no category. A category picked here changes the Hub line only, not the tax record.') >= 0);
  check('d7 the date boxes are no longer held inside the period when the portal can switch it', src.indexOf('min={canWiden ? undefined : periodFrom}') >= 0 && src.indexOf('max={canWiden ? undefined : periodTo}') >= 0 && src.indexOf('min={periodFrom} max=') < 0);
  check('d8 typing waits for the whole date, Enter or leaving the box switches at once', src.indexOf("widenTimer.current = setTimeout(widenNow, 900)") >= 0 && (src.match(/onBlur=\{widenNow\}/g) || []).length === 2 && (src.match(/if \(e\.key === 'Enter'\) \{ widenNow\(\); \}/g) || []).length === 2);
  check('d9 the boxes keep what was typed after the reload; another period clears them', src.indexOf('if (kd && kd.from === from && kd.to === to) { setDFrom(kd.dFrom || \'\'); setDTo(kd.dTo || \'\'); } else { setDFrom(\'\'); setDTo(\'\'); setWidened(\'\'); }') >= 0);
  check('d10 the screen says what happens', src.indexOf('Outside the period: the period at the top changes to Custom dates') >= 0 && src.indexOf("'Period at the top: Custom dates ' + widened") >= 0);
  var ap = rd('src/components/accounting-portal/AccountingPortal.jsx');
  check('d11 the portal passes onPeriod: Custom dates with those dates, the report cleared', ap.indexOf("onPeriod={function (p) { setKind('custom'); setCFrom(p.from); setCTo(p.to); clearReport(); }}") >= 0);
  var srv = rd('src/lib/category-hub-server.js');
  check('d12 the book month adds tax_transfer / tax_transfer_account only for "none" lines', srv.indexOf("var wt = side.kind === 'none' && r.wave_transaction_id ? waveTransferOf(txn, r) : null;") >= 0 && srv.indexOf('tax_transfer: !!wt, tax_transfer_account: wt ? wt.account : null,') >= 0);
  check('d13 server code keeps var + concatenation (no template literals in the changed lib files)', rd('src/lib/category-hub.js').indexOf('`') < 0 || rd('src/lib/category-hub.js').split('waveTransferOf')[1].split('\n}\n')[0].indexOf('`') < 0);
  var crlf = ['src/components/accounting-portal/PortalTransactions.jsx', 'src/components/accounting-portal/AccountingPortal.jsx', 'src/lib/category-hub.js', 'src/lib/category-hub-server.js'].every(function (f) { var s = rd(f); return s.indexOf('\r\n') >= 0 && s.split('\r\n').join('').indexOf('\n') < 0; });
  check('d14 CRLF kept in every changed file', crlf);
  var badge = rd('src/app/page.jsx'); var wn = rd('src/components/WhatsNewWidget.jsx');
  // the badge moves on with each later build (v55.83-AHO onwards); the What’s New entry stays
  check('d15 badge v55.83-AHM or later and a What’s New entry above AHL', /v55\.83-AH[M-Z]/.test(badge) && wn.indexOf("'v55.83-AHM'") >= 0 && wn.indexOf("'v55.83-AHM'") < wn.indexOf("'v55.83-AHL'"));

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  if (failN) { process.exit(1); }
})().catch(function (e) { console.log('CRASH', e && e.stack || e); process.exit(1); });
