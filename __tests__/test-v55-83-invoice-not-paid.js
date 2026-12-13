// Not paid on closed invoices (Max, 13 Dec 2026: "why are we assuming these are all written off" and "it should actually show the
// 'not paid balance' of each of those that are assumed written off"). RUNS the real helpers (src/lib/invoice-closed.js) and the real
// Tax portal sales server (src/lib/accounting-portal-server.js: sales / salesInvoice / salesStatement) on an in-memory database
// stand-in, the real Excel / PDF builders, and checks the screen source and the add-only SQL. SYNTHETIC numbers only (public repo).
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'service-key';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }
console.log('Not paid on closed invoices — plain words, never "written off"');

var H = require(path.join(root, 'src/lib/invoice-closed.js'));
var S = require(path.join(root, 'src/lib/accounting-portal-server.js'));
var X = require(path.join(root, 'src/lib/accounting-portal-export.js'));
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;

// ── 1. the helpers
console.log('1. helpers');
var under = { closed_reason: 'Under $200 left (Max, 5 Dec 2026)', closed_amount: 90 };
var before = { closed_reason: 'Paid before 2025 (Max, 5 Dec 2026)', closed_amount: 400 };
check('words: bank fee / cents short / short / before 2025 / test → Void / not checked yet — and never "written off"',
  H.CLOSED_KIND_WORDS.bank_fee === 'Paid — bank fee' && H.CLOSED_KIND_WORDS.cents === 'Paid — cents short' && H.CLOSED_KIND_WORDS.short === 'Paid — short' &&
  H.CLOSED_KIND_WORDS.before_2025 === 'Paid — before 2025' && H.CLOSED_KIND_WORDS.test === 'Void — test invoice' && H.CLOSED_KIND_WORDS.unchecked === 'Paid — not checked yet' &&
  !/writ/i.test(JSON.stringify(H.CLOSED_KIND_WORDS)), H.CLOSED_KIND_WORDS);
check('kind: not closed → null; a review row wins; "Paid before 2025" with no review → before_2025; any other reason with no review → unchecked',
  H.closedKindOf({}, null) === null && H.closedKindOf({ closed_reason: '  ' }, { kind: 'bank_fee' }) === null && H.closedKindOf(under, { kind: 'bank_fee' }) === 'bank_fee' &&
  H.closedKindOf(before, null) === 'before_2025' && H.closedKindOf(under, null) === 'unchecked' && H.closedKindOf(under, { kind: 'written_off' }) === 'unchecked');
check('why: the review note; with none, "Marked paid: <reason>" (+ "Not checked against the bank line yet." when unchecked); "" when not closed',
  H.closedWhy(under, { kind: 'bank_fee', note: ' Bank took $90 from the wire ' }) === 'Bank took $90 from the wire' &&
  H.closedWhy(before, null) === 'Marked paid: Paid before 2025 (Max, 5 Dec 2026)' &&
  H.closedWhy(under, null) === 'Marked paid: Under $200 left (Max, 5 Dec 2026). Not checked against the bank line yet.' && H.closedWhy({}, null) === '' &&
  H.closedWhy(under, { kind: 'short', note: '   ' }) === 'Marked paid: Under $200 left (Max, 5 Dec 2026)');
var lr = H.latestCloseReviews([
  { id: 1, accounting_invoice_id: 'a', kind: 'short', note: 'old', decided_at: '2026-12-13T10:00:00Z' },
  { id: 2, accounting_invoice_id: 'a', kind: 'bank_fee', note: 'new', decided_at: '2026-12-14T10:00:00Z' },
  { id: 3, accounting_invoice_id: 'b', kind: 'cents', note: 'x', decided_at: '2026-12-13T10:00:00Z' },
  { id: 4, accounting_invoice_id: 'b', kind: 'short', note: 'y', decided_at: '2026-12-13T10:00:00Z' },
  { id: 5, accounting_invoice_id: 'c', kind: 'nonsense', note: 'z', decided_at: '2026-12-20T10:00:00Z' }]);
check('newest review per invoice (newest decided_at, then the highest id); an unknown kind is ignored', lr.a.id === 2 && lr.b.id === 4 && !lr.c, lr);
var hsrc = read('src/lib/invoice-closed.js');
check('helpers stay SWC-safe (var + concat: no arrow functions, template strings, const / let); the old helpers are still there unchanged',
  !/=>|`|\bconst\b|\blet\b/.test(hsrc.replace(/\/\/[^\n]*/g, '')) && /export function invoiceClosedTag\(row\)/.test(hsrc) && /label: 'Closed: ' \+ short/.test(hsrc) && /export function wavePaidWithoutClosed\(row\)/.test(hsrc));

// ── 2. the real sales server on an in-memory database
console.log('2. Tax portal → Sales (the real server)');
var DB; var FAIL = {};
function fakeDb() {
  function q(table) {
    var st = { filters: [], single: false, rng: null };
    function run() {
      if (FAIL[table]) { return { data: null, error: FAIL[table] }; }
      var hit = (DB[table] || []).filter(function (r) { return st.filters.every(function (f) { return f(r); }); });
      if (st.rng) { hit = hit.slice(st.rng[0], st.rng[1] + 1); }
      return { data: st.single ? (hit[0] || null) : hit, error: null };
    }
    var b = {
      select: function () { return b; }, order: function () { return b; },
      eq: function (c, v) { st.filters.push(function (r) { return r[c] === v; }); return b; },
      lte: function (c, v) { st.filters.push(function (r) { return r[c] != null && r[c] <= v; }); return b; },
      gte: function (c, v) { st.filters.push(function (r) { return r[c] != null && r[c] >= v; }); return b; },
      in: function (c, vs) { st.filters.push(function (r) { return vs.indexOf(r[c]) >= 0; }); return b; },
      range: function (a, z) { st.rng = [a, z]; return b; },
      maybeSingle: function () { st.single = true; return b; },
      then: function (ok, no) { return Promise.resolve(run()).then(ok, no); }
    };
    return b;
  }
  return { from: q };
}
function uid(n) { return '00000000-0000-4000-8000-' + String(1000000000000 + n).substring(1); }
var C1 = uid(1); var I = { fee: uid(11), before: uid(12), unchecked: uid(13), test: uid(14), twice: uid(15), open: uid(16), cents: uid(17) };
function inv(id, num, date, total, extra) {
  return Object.assign({ id: id, invoice_number: num, invoice_date: date, due_date: date, accounting_customer_id: C1, total_amount: total, wave_imported_paid: 0, currency: 'USD',
    wave_business_id: US, wave_status: 'SENT', approval_status: 'approved', record_status: 'active', source: 'wave_import', wave_invoice_id: 'W-' + num,
    closed_reason: null, closed_amount: null, closed_at: null, release_number: null, po_so_number: null, terms: null, settled_at: null, notes: '' }, extra || {});
}
function closedUnder(total, left) { return { wave_imported_paid: total, closed_reason: 'Under $200 left (Max, 5 Dec 2026)', closed_amount: left, closed_at: '2026-12-05T15:01:32Z' }; }
function seed() {
  DB = {
    accounting_invoices: [
      inv(I.fee, 'S-1', '2025-06-08', 1000, closedUnder(1000, 90)),
      inv(I.before, 'S-2', '2025-02-01', 500, { wave_imported_paid: 500, closed_reason: 'Paid before 2025 (Max, 5 Dec 2026)', closed_amount: 120, closed_at: '2026-12-05T15:01:32Z' }),
      inv(I.unchecked, 'S-3', '2025-07-01', 300, closedUnder(300, 35)),
      inv(I.test, 'test', '2025-09-18', 2, closedUnder(2, 2)),
      inv(I.twice, 'S-5', '2025-08-01', 800, closedUnder(800, 47)),
      inv(I.open, 'S-6', '2025-10-01', 700, { wave_imported_paid: 200 }),
      inv(I.cents, 'S-7', '2025-11-01', 250.2, closedUnder(250.2, 0.2))],
    accounting_invoice_payments: [], accounting_invoice_items: [], customer_credits: [],
    accounting_customers: [{ id: C1, company_name: 'Sample Buyer', contact_name: '', email: '', phone: '', status: 'active', record_status: 'active' }],
    invoice_close_reviews: [
      { id: 1, accounting_invoice_id: I.fee, kind: 'bank_fee', fee_shown: 90, note: 'Bank took $90 from the wire (shown on the bank line)', decided_by: 'Max (test)', decided_at: '2026-12-13T12:00:00Z' },
      { id: 2, accounting_invoice_id: I.test, kind: 'test', fee_shown: null, note: 'Test invoice, never a sale', decided_by: 'Max (test)', decided_at: '2026-12-13T12:00:00Z' },
      { id: 3, accounting_invoice_id: I.twice, kind: 'short', fee_shown: null, note: 'Customer paid $47.00 less; the bank line shows no fee', decided_by: 'Max (test)', decided_at: '2026-12-13T12:00:00Z' },
      { id: 4, accounting_invoice_id: I.twice, kind: 'bank_fee', fee_shown: 47, note: 'Bank took $47 from the wire (found later)', decided_by: 'Max (test)', decided_at: '2026-12-14T09:00:00Z' },
      { id: 5, accounting_invoice_id: I.cents, kind: 'cents', fee_shown: null, note: 'Paid $0.20 short (rounding)', decided_by: 'Max (test)', decided_at: '2026-12-13T12:00:00Z' }]
  };
  FAIL = {};
}
function W() { return { db: fakeDb(), raw: fakeDb(), company: 'ktc', today: '2026-12-13', floor: null, superAdmin: false, privateAll: false }; }
var YEAR = { from: '2025-01-01', to: '2025-12-31' };
function byId(list, id) { return (list || []).filter(function (x) { return x.id === id; })[0]; }

(async function () {
  try {
    seed();
    var s = (await S.sales(W(), YEAR)).body;
    var r = {}; Object.keys(I).forEach(function (k) { r[k] = byId(s.invoices, I[k]); });
    check('sales answers ok with all 7 invoices of 2025', s.ok === true && s.invoices.length === 7, s);
    check('bank fee: status marked_paid (never "written_off"), Paid — bank fee, Not paid 90, Why = the review note, Balance 0',
      r.fee.status === 'marked_paid' && r.fee.closed_words === 'Paid — bank fee' && r.fee.not_paid === 90 && r.fee.why === 'Bank took $90 from the wire (shown on the bank line)' && r.fee.balance === 0 && r.fee.paid === 910, r.fee);
    check('paid before 2025 with no review row: Paid — before 2025, Not paid 120, Why "Marked paid: Paid before 2025 (Max, 5 Dec 2026)"',
      r.before.status === 'marked_paid' && r.before.closed_words === 'Paid — before 2025' && r.before.not_paid === 120 && r.before.why === 'Marked paid: Paid before 2025 (Max, 5 Dec 2026)', r.before);
    check('under $200 left with no review row: Paid — not checked yet, Not paid 35, Why says it is not checked against the bank line',
      r.unchecked.closed_words === 'Paid — not checked yet' && r.unchecked.not_paid === 35 && /Not checked against the bank line yet\.$/.test(r.unchecked.why), r.unchecked);
    check('two reviews on one invoice: the newest (bank fee, found later) is shown', r.twice.closed_kind === 'bank_fee' && r.twice.why === 'Bank took $47 from the wire (found later)' && r.twice.not_paid === 47, r.twice);
    check('cents: Paid — cents short, Not paid 0.20', r.cents.closed_words === 'Paid — cents short' && r.cents.not_paid === 0.2, r.cents);
    check('test invoice: status void, Void — test invoice (never a sale)', r.test.status === 'void' && r.test.closed_kind === 'test' && r.test.closed_words === 'Void — test invoice', r.test);
    check('an invoice that is not closed: Not paid and Why blank (null), status open, balance 500', r.open.not_paid === null && r.open.why === null && r.open.closed_kind === null && r.open.status === 'open' && r.open.balance === 500, r.open);
    var bad = s.invoices.filter(function (x) { return Math.abs(x.total - x.paid - (x.not_paid || 0) - x.balance) > 0.005; });
    check('on EVERY row Total = Paid + Not paid + Balance', bad.length === 0, bad);
    check('no invoice reads "written_off" any more', s.invoices.every(function (x) { return x.status !== 'written_off'; }), s.invoices.map(function (x) { return x.status; }));
    var wo = s.writeoffs;
    check('Not paid tab: the 5 marked-paid invoices (not the void test invoice), each with Not paid, the plain words and Why',
      wo.length === 5 && !byId(wo, I.test) && byId(wo, I.fee).not_paid === 90 && byId(wo, I.fee).amount === 90 && byId(wo, I.fee).kind === 'closed' &&
      byId(wo, I.fee).kind_words === 'Paid — bank fee' && byId(wo, I.fee).reason === 'Bank took $90 from the wire (shown on the bank line)' && byId(wo, I.fee).on === '2026-12-05', wo);
    var cu = s.customers.filter(function (c) { return c.customer_id === C1; })[0];
    check('the customer counts 6 invoices (the void test invoice is not a sale) and invoiced 3,550.20', cu.invoices === 6 && cu.invoiced === 3550.2, cu);
    check('the notes say plainly: marked paid, Not paid, Why, nothing booked as a write-off', s.notes.some(function (n) { return /Marked paid = closed in the Hub without the full money/.test(n) && /Nothing is booked as a write-off/.test(n); }), s.notes);

    // one invoice
    var one = (await S.salesInvoice(W(), { id: I.fee })).body;
    check('one invoice (the detail): Not paid 90 and Why from its review; status marked_paid', one.ok === true && one.invoice.not_paid === 90 && one.invoice.why === 'Bank took $90 from the wire (shown on the bank line)' && one.invoice.status === 'marked_paid' && one.invoice.closed_on === '2026-12-05', one.invoice);
    var oneT = (await S.salesInvoice(W(), { id: I.test })).body;
    check('the test invoice opened on its own reads void', oneT.ok === true && oneT.invoice.status === 'void' && oneT.invoice.closed_words === 'Void — test invoice', oneT.invoice);

    // the customer statement
    var stt = (await S.salesStatement(W(), { customer_id: C1, from: '2025-01-01', to: '2025-12-31' })).body;
    var mp = (stt.lines || []).filter(function (l) { return l.type === 'Marked paid'; });
    check('statement: a "Marked paid" line per short invoice with the plain words and why (5 lines), no "Closed" wording; the test invoice is left out',
      stt.ok === true && mp.length === 5 && mp.some(function (l) { return l.credit === 90 && /^Paid — bank fee\. Bank took \$90 from the wire/.test(l.description); }) &&
      (stt.lines || []).every(function (l) { return l.ref !== 'test' && l.type !== 'Closed'; }), stt.lines);
    check('statement closing balance = the open invoice only (500)', stt.closing === 500, stt.closing);

    // the reviews table not installed yet → the closed reason is shown, nothing breaks
    seed(); FAIL.invoice_close_reviews = { code: '42P01', message: 'relation "public.invoice_close_reviews" does not exist' };
    var s2 = (await S.sales(W(), YEAR)).body;
    var f2 = byId(s2.invoices, I.fee); var t2 = byId(s2.invoices, I.test);
    check('table not installed yet: sales still answers; the bank-fee invoice reads "Paid — not checked yet" with "Marked paid: Under $200 left …"; the test invoice is marked paid (not void) until its row exists',
      s2.ok === true && f2.closed_kind === 'unchecked' && f2.not_paid === 90 && /^Marked paid: Under \$200 left/.test(f2.why) && t2.status === 'marked_paid', [f2, t2]);
    var one2 = (await S.salesInvoice(W(), { id: I.fee })).body;
    check('… and one invoice opens the same way', one2.ok === true && one2.invoice.closed_kind === 'unchecked', one2);
    // any other read error → nothing shown (fails closed)
    seed(); FAIL.invoice_close_reviews = { code: '57014', message: 'canceling statement due to statement timeout' };
    var s3 = await S.sales(W(), YEAR); var one3 = await S.salesInvoice(W(), { id: I.fee });
    check('any other read error of the reviews → 503 and nothing shown (sales and one invoice)', s3.status === 503 && s3.body.ok === false && one3.status === 503, [s3, one3]);

    // ── 3. the downloads: the same columns as the screen (a blank Not paid stays blank, the total is a number)
    console.log('3. Excel / PDF');
    seed(); var s4 = (await S.sales(W(), YEAR)).body;
    var cols = [{ key: 'number', label: 'Number' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'paid', label: 'Paid', type: 'money' },
      { key: 'not_paid', label: 'Not paid', type: 'money' }, { key: 'why', label: 'Why' }, { key: 'balance', label: 'Balance', type: 'money' }];
    var rows = s4.invoices.filter(function (x) { return x.status !== 'void'; });
    var tot = {}; ['total', 'paid', 'not_paid', 'balance'].forEach(function (k) { tot[k] = Math.round(rows.reduce(function (a, x) { return a + (Number(x[k]) || 0); }, 0) * 100) / 100; });
    var doc = { title: 'Sales — Invoices', company: 'KTC', period: '2025', notes: [], sections: [{ heading: 'Invoices', columns: cols, rows: rows, totals: tot }] };
    var sh = X.excelSheets(doc)[0]; var hdr = sh.rows[sh.headerRow || 0];
    var openRow = sh.rows.filter(function (rr) { return rr[0] === 'S-6'; })[0]; var feeRow = sh.rows.filter(function (rr) { return rr[0] === 'S-1'; })[0]; var last = sh.rows[sh.rows.length - 1];
    check('Excel: a "Not paid" and a "Why" column; the open invoice\'s Not paid is blank, the bank-fee one is 90 with its why; the total row adds Not paid (292.20)',
      sh.rows.some(function (rr) { return rr.indexOf('Not paid') >= 0 && rr.indexOf('Why') >= 0; }) && openRow[3] === '' && feeRow[3] === 90 && /Bank took \$90/.test(feeRow[4]) && last[3] === 292.2 && tot.total === Math.round((tot.paid + tot.not_paid + tot.balance) * 100) / 100, [hdr, openRow, feeRow, last, tot]);
    var html = X.printableHtml(doc);
    check('PDF: the same Not paid / Why columns and the total', /<th class="n">Not paid<\/th>/.test(html) && /<th>Why<\/th>/.test(html) && /\$292\.20/.test(html));

    // ── 4. the screen source and the SQL
    console.log('4. the screen and the SQL');
    var ps = read('src/components/accounting-portal/PortalSales.jsx'); var kit = read('src/components/AccountingPortalKit.jsx');
    check('Invoices list: Not paid (money) and Why columns sit between Paid and Balance; the totals add not_paid',
      /cols\.push\(\{ key: 'paid', label: 'Paid', type: 'money' \}\);[\s\S]{0,300}key: 'not_paid', label: 'Not paid', type: 'money'[\s\S]{0,200}key: 'why', label: 'Why'[\s\S]{0,100}key: 'balance', label: 'Balance'/.test(ps) &&
      /totalsOf\(counted, nt \? \['total'\] : \['total', 'paid', 'not_paid', 'balance'\]\)/.test(ps));
    check('the filter chip says "Marked paid" (no "Written off" chip); a marked-paid row shows its own words in the status block', /\['marked_paid', 'Marked paid'\]/.test(ps) && !/\['written_off', 'Written off'\]/.test(ps) &&
      /label=\{r\.status_words\}/.test(ps) && /r\.closed_words && \(st === 'marked_paid' \|\| r\.closed_kind === 'test'\)/.test(ps));
    check('the Write-offs tab is now "Not paid": columns Not paid + Why, download "Sales — Not paid"; the detail says Not paid / Why / Marked paid on',
      /\['writeoffs', 'Not paid'\]/.test(ps) && /key: 'amount', label: 'Not paid', type: 'money' \}, \{ key: 'reason', label: 'Why' \}/.test(ps) && /'Sales — Not paid'/.test(ps) &&
      /\['Not paid', closedPart > 0\.005/.test(ps) && /\['Why', closedPart > 0\.005/.test(ps) && /\['Marked paid on'/.test(ps) && !/'Closed part'/.test(ps));
    check('the kit knows the "Marked paid" status block', /marked_paid: \['blue', 'Marked paid'\]/.test(kit));
    var srv = read('src/lib/accounting-portal-server.js');
    check('server and screen stay SWC-safe', ['src/lib/accounting-portal-server.js', 'src/components/accounting-portal/PortalSales.jsx'].every(function (p) { return !/=>|`|\bconst\b|\blet\b/.test(read(p).replace(/\/\/[^\n]*/g, '')); }) &&
      /readIn\(db, 'invoice_close_reviews', CLOSE_REVIEW_COLS/.test(srv));
    var sql = read('sql/v55-83-invoice-close-reviews.sql'); var body = sql.replace(/--[^\n]*/g, '');
    check('SQL is add-only: one new table (RLS on, browser revoked), guards that refuse UPDATE / DELETE / TRUNCATE; no ALTER of an existing table, no DROP TABLE, no UPDATE / DELETE / INSERT of data',
      /CREATE TABLE IF NOT EXISTS public\.invoice_close_reviews/.test(body) && /ENABLE ROW LEVEL SECURITY/.test(body) && /REVOKE ALL ON public\.invoice_close_reviews FROM anon, authenticated/.test(body) &&
      /BEFORE UPDATE OR DELETE ON public\.invoice_close_reviews/.test(body) && /BEFORE TRUNCATE ON public\.invoice_close_reviews/.test(body) &&
      /kind IN \('bank_fee', 'cents', 'short', 'before_2025', 'test'\)/.test(body) && !/ALTER TABLE(?! public\.invoice_close_reviews)/.test(body) && !/DROP TABLE/i.test(body) &&
      !/^\s*(UPDATE|DELETE|INSERT)\b/im.test(body) && /NOT RUN/.test(sql));
    // the 85 real rows live outside the repo: here only synthetic invoice numbers (S-1 …) and synthetic ids (00000000-0000-4000-8000-…)
    var mine = sql + read('__tests__/test-v55-83-invoice-not-paid.js').replace(/\/\/ the 85 real rows[\s\S]*$/, '');
    var ids = mine.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [];
    check('no business data in the repo: no real invoice number and no real invoice id in the SQL or this test', !/AMERICA ?\d{4}/i.test(mine) && ids.every(function (x) { return /^00000000-0000-4000-8000-/.test(x); }), ids);
  } catch (e) { failN++; console.log('  ✗ FAIL: crashed ' + (e && e.stack || e)); }
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  if (failN) { process.exit(1); }
})();
