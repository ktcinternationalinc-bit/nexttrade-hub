// Invoices try-out: column sort + late rows (Max 5 Dec 2026: "I need to be able to sort by due date, or customers, or
// whatever the case is, the balance, highest balance, or the paid amounts ... And the ones that are late should be in
// red or a very light pink, so we can assess who's late and who's not.")
// 1. the helpers (src/lib/invoice-sort-late.js): number / date / text order, blanks last both ways, ties keep newest first,
//    click once = ▲ ascending, again = ▼ descending; the late rule (balance > 0 and due before today; paid, zero-balance,
//    overpaid, voided, archived never late).
// 2. the REAL AccountingInvoicesTab, server-rendered with seeded rows (its data loaders stubbed): every sortable column on
//    the try-out screen, Late only filter + count, red rows + "LATE · N days" tag, proformas; the CSV follows the order shown.
// 3. the old screens (no props.merged) render exactly as before: newest first, plain header, no tint, no tag.
// Display only: nothing here saves, loads or recalculates. Run: node __tests__/test-invoices-sort-late.js
var fs = require('fs'); var path = require('path');
var ROOT = path.join(__dirname, '..');
var R = function (f) { return fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'); };
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
var React, renderToStaticMarkup, sucrase;
try { React = require('react'); renderToStaticMarkup = require('react-dom/server').renderToStaticMarkup; sucrase = require('sucrase'); } catch (e) { console.log('  ✗ react / react-dom / sucrase needed: ' + e.message); process.exit(1); }

// ── tiny module loader: real src/lib files, stubbed data access + child components ──
var cache = {};
var STUB = new Proxy({}, { get: function (t, k) { if (k === '__esModule') { return true; } if (k === 'then') { return undefined; } return function () { return null; }; } });
var STUB_LIBS = { 'supabase': 1, 'hub-fetch': 1, 'fetch-all-rows': 1 };
function loadFile(abs, patch) {
  if (!patch && cache[abs]) { return cache[abs].exports; }
  var src = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
  if (patch) { src = patch(src); }
  var code = sucrase.transform(src, { transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', production: true, filePath: abs }).code;
  var mod = { exports: {} }; if (!patch) { cache[abs] = mod; }
  var req = function (m) {
    if (m === 'react' || m === 'react/jsx-runtime' || m === 'react-dom') { return require(m); }
    if (m.charAt(0) !== '.') { return STUB; }
    var base = path.basename(m);
    if (STUB_LIBS[base]) { return STUB; }
    var resolved = path.resolve(path.dirname(abs), m);
    if (path.basename(path.dirname(resolved)) === 'components') { return STUB; } // child screens / pop-ups: not under test
    var file = fs.existsSync(resolved + '.js') ? resolved + '.js' : (fs.existsSync(resolved + '.jsx') ? resolved + '.jsx' : resolved);
    return loadFile(file);
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, req); // eslint-disable-line no-new-func
  return mod.exports;
}
function loadEsm(f) { return loadFile(path.join(ROOT, f)); }

// ── 1. helpers ──
var H = loadEsm('src/lib/invoice-sort-late.js');
function ids(list) { return list.map(function (r) { return r.id; }).join(','); }
var base = [
  { id: 'a', n: 'INV-9', c: 'beta', d: '2026-11-01', t: 100 },
  { id: 'b', n: 'INV-10', c: 'Alpha', d: '', t: 250 },
  { id: 'c', n: 'inv-2', c: 'charlie', d: '2026-10-05', t: null },
  { id: 'd', n: 'INV-11', c: 'Beta', d: '2026-11-25', t: 0 },
  { id: 'e', n: '', c: '—', d: null, t: 75.5 }
];
function val(r, k) { return k === 'number' ? r.n : k === 'customer' ? r.c : k === 'due_date' ? r.d : k === 'total' ? r.t : null; }
ok(ids(H.sortInvoiceRows(base, null, val)) === 'a,b,c,d,e', 'no sort chosen = the order given (newest first stays the default)');
ok(ids(H.sortInvoiceRows(base, { key: 'total', dir: 'asc' }, val)) === 'd,e,a,b,c', 'numbers sort as numbers, low to high (0 is a value, blank last)');
ok(ids(H.sortInvoiceRows(base, { key: 'total', dir: 'desc' }, val)) === 'b,a,e,d,c', 'numbers high to low, blank still last');
ok(ids(H.sortInvoiceRows(base, { key: 'due_date', dir: 'asc' }, val)) === 'c,a,d,b,e', 'dates oldest first, blanks (empty and null) last');
ok(ids(H.sortInvoiceRows(base, { key: 'due_date', dir: 'desc' }, val)) === 'd,a,c,b,e', 'dates newest first, blanks last');
ok(ids(H.sortInvoiceRows(base, { key: 'customer', dir: 'asc' }, val)) === 'b,a,d,c,e', 'text A–Z ignoring case (beta = Beta keep their order), "—" (no customer) last');
ok(ids(H.sortInvoiceRows(base, { key: 'customer', dir: 'desc' }, val)) === 'c,a,d,b,e', 'text Z–A, ties keep their order, blank last');
ok(ids(H.sortInvoiceRows(base, { key: 'number', dir: 'asc' }, val)) === 'c,a,b,d,e', 'invoice numbers in number order (INV-2 < INV-9 < INV-10 < INV-11), case ignored, blank last');
ok(ids(H.sortInvoiceRows(base, { key: 'nope', dir: 'asc' }, val)) === 'a,b,c,d,e', 'an unknown column changes nothing');
var before = ids(base); H.sortInvoiceRows(base, { key: 'total', dir: 'asc' }, val);
ok(ids(base) === before, 'sorting returns a new list, the rows given are not reordered');
ok(H.compareInvoiceSortValues('2026-01-05T10:00:00Z', '2026-01-05', 'date') === 0 && H.compareInvoiceSortValues('9', '10', 'num') < 0, 'a timestamp compares on its day; "9" < "10" as numbers');
var s1 = H.nextInvoiceSort(null, 'balance'); var s2 = H.nextInvoiceSort(s1, 'balance'); var s3 = H.nextInvoiceSort(s2, 'balance'); var s4 = H.nextInvoiceSort(s2, 'paid');
ok(s1.key === 'balance' && s1.dir === 'asc' && s2.dir === 'desc' && s3.dir === 'asc' && s4.key === 'paid' && s4.dir === 'asc', 'click once ▲ ascending, again ▼ descending, again ▲; another column starts ascending');
ok(Object.keys(H.INVOICE_SORT_COLUMNS).join(',') === 'number,release,customer,inv_date,due_date,total,paid,balance,source,status'
  && H.INVOICE_SORT_COLUMNS.total === 'num' && H.INVOICE_SORT_COLUMNS.paid === 'num' && H.INVOICE_SORT_COLUMNS.balance === 'num'
  && H.INVOICE_SORT_COLUMNS.inv_date === 'date' && H.INVOICE_SORT_COLUMNS.due_date === 'date' && H.INVOICE_SORT_COLUMNS.customer === 'text', 'every column of the list can be sorted, each by its kind');
// the late rule
var T = '2026-12-05';
ok(H.invoiceDaysLate({ due_date: '2026-11-25' }, 100, T) === 10, 'balance owed, due 10 days ago = 10 days late');
ok(H.invoiceDaysLate({ due_date: '2026-12-04' }, 0.01, T) === 1, 'one cent owed, due yesterday = 1 day late');
ok(H.invoiceDaysLate({ due_date: '2026-12-05' }, 100, T) === 0, 'due today is not late yet');
ok(H.invoiceDaysLate({ due_date: '2026-12-20' }, 100, T) === 0, 'due later is not late');
ok(H.invoiceDaysLate({ due_date: null }, 100, T) === 0 && H.invoiceDaysLate({ due_date: '' }, 100, T) === 0 && H.invoiceDaysLate({ due_date: 'soon' }, 100, T) === 0, 'no (or unreadable) due date is never late');
ok(H.invoiceDaysLate({ due_date: '2026-11-01' }, 0, T) === 0, 'paid (zero balance) is never late');
ok(H.invoiceDaysLate({ due_date: '2026-11-01' }, 0.004, T) === 0, 'a rounding fraction of a cent is not money owed');
ok(H.invoiceDaysLate({ due_date: '2026-11-01' }, -50, T) === 0, 'overpaid is never late');
['void', 'cancelled', 'archived', 'deleted'].forEach(function (rs) { ok(H.invoiceDaysLate({ due_date: '2026-11-01', record_status: rs }, 100, T) === 0, rs + ' is never late'); });
ok(H.invoiceDaysLate({ due_date: '2026-11-01', record_status: 'active' }, 100, T) === 34, 'an active record is judged normally');
['DRAFT', 'Draft'].forEach(function (ws) { ok(H.invoiceDaysLate({ due_date: '2026-11-01', record_status: 'active', approval_status: 'draft', wave_status: ws }, 5000, T) === 0, 'a Wave draft (' + ws + ', never finalized) is never late, whatever the amount (Max 5 Dec)'); });
['draft', 'internal_review', ' Draft '].forEach(function (ap) { ok(H.invoiceDaysLate({ due_date: '2026-11-01', record_status: 'active', approval_status: ap }, 199.99, T) === 0, 'a Hub ' + ap.trim() + ' invoice with less than $200 left is open but not late (Max 5 Dec)'); });
ok(H.invoiceDaysLate({ due_date: '2026-11-01', record_status: 'active', approval_status: 'draft' }, 200, T) === 34, 'a Hub draft with $200+ left is still late (Hub drafts are real invoices, Max 14 Oct)');
ok(H.invoiceDaysLate({ due_date: '2026-11-01', record_status: 'active', approval_status: 'internal_review' }, 5000, T) === 34, 'internal review with $200+ left is still late');
ok(H.invoiceDaysLate({ due_date: '2026-11-01', record_status: 'active', approval_status: 'approved' }, 50, T) === 34, 'an APPROVED invoice under $200 is still late (only drafts / internal review lose the red)');
ok(H.invoiceDaysLate({ due_date: '2026-11-01', record_status: 'active', approval_status: 'approved', wave_status: 'OVERDUE' }, 5000, T) === 34, 'a sent Wave invoice past due is still late');
ok(H.invoiceDaysLate({ due_date: '2026-11-01T00:00:00Z' }, 100, T) === 34, 'a timestamp due date counts by its day');
ok(H.invoiceDaysLate({ due_date: '2026-02-28' }, 1, '2026-03-01') === 1 && H.invoiceDaysLate({ due_date: '2025-12-31' }, 1, '2026-01-01') === 1, 'days are counted across month / year ends');
ok(H.localToday(new Date(2026, 0, 7, 23, 30)) === '2026-01-07', 'today = the local calendar day (not the UTC one)');

// ── 2. the real invoice list on the try-out screen ──
var BO = loadEsm('src/lib/business-of.js');
var US = BO.US_WAVE_BUSINESS_ID;
function ymdAdd(days) { var d = new Date(); d.setDate(d.getDate() + days); return H.localToday(d); }
var CUSTOMERS = [{ id: 'c1', company_name: 'beta Co', business_tag: 'us' }, { id: 'c2', company_name: 'Alpha', business_tag: 'us' }, { id: 'c3', company_name: 'charlie', business_tag: 'us' }];
function inv(o) { return Object.assign({ wave_business_id: US, currency: 'USD', approval_status: 'approved', source: 'hub', record_status: 'active', wave_imported_paid: 0 }, o); }
var INVOICES = [
  inv({ id: 'A', invoice_number: 'INV-9', accounting_customer_id: 'c1', invoice_date: '2026-11-01', due_date: ymdAdd(-10), total_amount: 100 }),            // open, 10 days late
  inv({ id: 'B', invoice_number: 'INV-10', accounting_customer_id: 'c2', invoice_date: '2026-11-20', due_date: null, total_amount: 250, wave_imported_paid: 50, source: 'wave_import' }), // part-paid 75, no due date
  inv({ id: 'C', invoice_number: 'INV-2', accounting_customer_id: 'c3', invoice_date: '2026-10-05', due_date: ymdAdd(-40), total_amount: 80, wave_imported_paid: 80 }), // paid, past due: NOT late
  inv({ id: 'D', invoice_number: 'INV-11', accounting_customer_id: 'c1', invoice_date: '2026-11-25', due_date: ymdAdd(1), total_amount: 300 }),             // due tomorrow
  inv({ id: 'E', invoice_number: 'INV-12', accounting_customer_id: 'c2', invoice_date: '2026-09-01', due_date: ymdAdd(-5), total_amount: 500, record_status: 'void' }), // voided: hidden, never late
  inv({ id: 'F', invoice_number: 'INV-13', accounting_customer_id: 'cX', invoice_date: null, due_date: ymdAdd(-1), total_amount: 60 })                      // no customer, no date, 1 day late
];
var HUBPAID = { B: 25 };
var PROFORMAS = [
  { id: 'P1', proforma_number: 'PF-3', accounting_customer_id: 'c3', proforma_date: '2026-11-02', valid_until: '2026-11-30', total_amount: 40, status: 'draft', wave_business_id: US, currency: 'USD' },
  { id: 'P2', proforma_number: 'PF-12', accounting_customer_id: 'c2', proforma_date: '2026-11-10', valid_until: null, total_amount: 900, status: 'sent', wave_business_id: US, currency: 'USD' },
  { id: 'P3', proforma_number: 'PF-1', accounting_customer_id: 'c1', proforma_date: '2026-10-01', valid_until: '2026-10-15', total_amount: 10, status: 'converted', wave_business_id: US, currency: 'USD' }
];
var aiSrc = R('src/components/AccountingInvoicesTab.jsx');
function seedPatch(src) {
  function sw(a, b) { if (src.indexOf(a) < 0) { throw new Error('seed point moved: ' + a); } src = src.replace(a, b); }
  sw('var [loading, setLoading] = useState(true);', 'var [loading, setLoading] = useState(false);');
  sw('var [customers, setCustomers] = useState([]);', 'var [customers, setCustomers] = useState(global.__AIT_SEED.customers);');
  sw('var [invoices, setInvoices] = useState([]);', 'var [invoices, setInvoices] = useState(global.__AIT_SEED.invoices);');
  sw('var [proformas, setProformas] = useState([]);', 'var [proformas, setProformas] = useState(global.__AIT_SEED.proformas);');
  sw('var [hubPaidMap, setHubPaidMap] = useState({});', 'var [hubPaidMap, setHubPaidMap] = useState(global.__AIT_SEED.hubPaid);');
  return src;
}
var AIT = loadFile(path.join(ROOT, 'src/components/AccountingInvoicesTab.jsx'), seedPatch).default;
function render(props) {
  global.__AIT_SEED = { customers: CUSTOMERS, invoices: INVOICES, proformas: PROFORMAS, hubPaid: HUBPAID };
  return renderToStaticMarkup(React.createElement(AIT, Object.assign({ userProfile: { id: 'u1', role: 'super_admin' }, isSuperAdmin: true, toast: { success: function () {}, error: function () {} } }, props)));
}
function merged(extra) { return { merged: Object.assign({ biz: 'US', search: '', showArchived: false, payFilter: 'all', onCounts: function () {}, sort: null, onSort: function () {}, onPickCustomer: function () {}, onCustSort: function () {} }, extra || {}) }; }
function order(html) { var out = []; var re = /font-mono text-slate-200 cursor-pointer">((?:INV|PF)-\d+)/g; var m; while ((m = re.exec(html))) { out.push(m[1]); } return out.join(','); }
function mo(sort, extra) { return order(render(Object.assign(merged(Object.assign({ sort: sort }, extra || {})), { defaultMode: (extra && extra.__mode) || 'invoices' }))); }

var h0 = render(Object.assign(merged(), { defaultMode: 'invoices' }));
ok(order(h0) === 'INV-11,INV-10,INV-9,INV-2,INV-13', 'try-out, no sort chosen: newest first as today (void row hidden)');
ok(/5 shown · newest first/.test(h0), 'says "newest first" while no column is chosen');
['number', 'release', 'customer', 'inv_date', 'due_date', 'total', 'paid', 'balance', 'source', 'status'].forEach(function (k) { ok(h0.indexOf('data-sort-col="' + k + '"') >= 0, 'header "' + k + '" is a sort button on the try-out'); });
ok(h0.indexOf('>Actions<') >= 0 && h0.indexOf('data-sort-col="actions"') < 0, 'Actions stays a plain header');
var cases = [
  [{ key: 'customer', dir: 'asc' }, 'INV-10,INV-11,INV-9,INV-2,INV-13', 'Customer A–Z (Alpha, beta Co ×2 newest first, charlie), no customer last'],
  [{ key: 'customer', dir: 'desc' }, 'INV-2,INV-11,INV-9,INV-10,INV-13', 'Customer Z–A, no customer still last'],
  [{ key: 'due_date', dir: 'asc' }, 'INV-2,INV-9,INV-13,INV-11,INV-10', 'Due date oldest first, no due date last'],
  [{ key: 'due_date', dir: 'desc' }, 'INV-11,INV-13,INV-9,INV-2,INV-10', 'Due date newest first, no due date last'],
  [{ key: 'balance', dir: 'desc' }, 'INV-11,INV-10,INV-9,INV-13,INV-2', 'Balance highest first (300, 175, 100, 60, 0) — the balance shown'],
  [{ key: 'balance', dir: 'asc' }, 'INV-2,INV-13,INV-9,INV-10,INV-11', 'Balance lowest first'],
  [{ key: 'paid', dir: 'desc' }, 'INV-2,INV-10,INV-11,INV-9,INV-13', 'Paid highest first (80, 75 = Wave 50 + Hub 25, then the zeros newest first)'],
  [{ key: 'total', dir: 'desc' }, 'INV-11,INV-10,INV-9,INV-2,INV-13', 'Total highest first'],
  [{ key: 'number', dir: 'asc' }, 'INV-2,INV-9,INV-10,INV-11,INV-13', 'Number in number order'],
  [{ key: 'inv_date', dir: 'asc' }, 'INV-2,INV-9,INV-10,INV-11,INV-13', 'Inv date oldest first, no date last'],
  [{ key: 'inv_date', dir: 'desc' }, 'INV-11,INV-10,INV-9,INV-2,INV-13', 'Inv date newest first, no date last'],
  [{ key: 'source', dir: 'desc' }, 'INV-10,INV-11,INV-9,INV-2,INV-13', 'Source Wave before Hub when reversed'],
  [{ key: 'release', dir: 'asc' }, 'INV-11,INV-10,INV-9,INV-2,INV-13', 'Release # all blank: the order stays newest first']
];
cases.forEach(function (c) { var got = mo(c[0]); ok(got === c[1], c[2] + ' (got ' + got + ')'); });
var hs = render(Object.assign(merged({ sort: { key: 'balance', dir: 'desc' } }), { defaultMode: 'invoices' }));
ok(/data-sort-col="balance"[^>]*>Balance ▼<\/button>/.test(hs) && /5 shown · sorted by Balance ▼/.test(hs) && hs.indexOf('↺ newest first') >= 0, 'the active column shows ▼, the line says what it is sorted by, and a button goes back to newest first');
ok(/data-sort-col="balance"[^>]*>Balance ▲<\/button>/.test(render(Object.assign(merged({ sort: { key: 'balance', dir: 'asc' } }), { defaultMode: 'invoices' }))), 'ascending shows ▲');
ok(order(render(Object.assign(merged({ sort: { key: 'balance', dir: 'desc' }, payFilter: 'open' }), { defaultMode: 'invoices' }))) === 'INV-11,INV-10,INV-9,INV-13', 'sort works together with the Open filter');
ok(order(render(Object.assign(merged({ sort: { key: 'customer', dir: 'asc' }, search: 'beta' }), { defaultMode: 'invoices' }))) === 'INV-11,INV-9', 'sort works together with the search');
ok(order(render(Object.assign(merged({ sort: { key: 'customer', dir: 'asc' }, biz: 'EG' }), { defaultMode: 'invoices' }))) === '', 'sort works together with the US / Egypt switch (no US invoice leaks into Egypt)');

// late rows
function txt(h) { return h.replace(/<!-- -->/g, ''); }
function rowOf(html, num) { var i = html.indexOf('cursor-pointer">' + num + '<'); if (i < 0) { i = html.indexOf('cursor-pointer">' + num); } var s = html.lastIndexOf('<div class="grid items-center', i); var e = html.indexOf('<div class="grid items-center', i); return html.substring(s, e < 0 ? html.length : e); }
ok(/data-late="10"/.test(rowOf(h0, 'INV-9')) && /background:#3a0d12/.test(rowOf(h0, 'INV-9')) && txt(rowOf(h0, 'INV-9')).indexOf('LATE · 10 days<') >= 0, 'owed and 10 days past due: dark red row + "LATE · 10 days" by the due date');
ok(/data-late="1"/.test(rowOf(h0, 'INV-13')) && txt(rowOf(h0, 'INV-13')).indexOf('LATE · 1 day<') >= 0, '1 day past due: "LATE · 1 day"');
ok(!/data-late|3a0d12|LATE ·/.test(rowOf(h0, 'INV-2')), 'paid (past due date) is never tinted');
ok(!/data-late|3a0d12|LATE ·/.test(rowOf(h0, 'INV-11')) && !/data-late|3a0d12|LATE ·/.test(rowOf(h0, 'INV-10')), 'due later / no due date: not tinted');
var hArch = render(Object.assign(merged({ showArchived: true }), { defaultMode: 'invoices' }));
ok(order(hArch).indexOf('INV-12') >= 0 && !/data-late|3a0d12|LATE ·/.test(rowOf(hArch, 'INV-12')), 'a voided invoice (shown with archived) is never tinted');
ok(/>2 late<\/span>/.test(h0), 'the list says how many are late (2)');
var hLate = render(Object.assign(merged({ payFilter: 'late' }), { defaultMode: 'invoices' }));
ok(order(hLate) === 'INV-9,INV-13', 'Late only shows exactly the late invoices');
ok(order(render(Object.assign(merged({ payFilter: 'late', sort: { key: 'due_date', dir: 'asc' } }), { defaultMode: 'invoices' }))) === 'INV-9,INV-13', 'Late only + sort by due date: the oldest debt first');
ok(order(render(Object.assign(merged({ payFilter: 'late', showArchived: true }), { defaultMode: 'invoices' }))) === 'INV-9,INV-13', 'Late only never includes the voided one');
ok(/mergedCounts = \{ all: displayRows\.length, open: 0, paid: 0, draft: 0, late: 0, customers: mergedCustomers\.length \};/.test(aiSrc) && /if \(mergedDaysLate\(r\) > 0\) \{ mergedCounts\.late \+= 1; \}/.test(aiSrc)
  && /mergedCounts\.draft, mergedCounts\.late, mergedCounts\.customers\]\.join\('\|'\)/.test(aiSrc), 'the Late only count goes up to the header with the other counts (and a change in it is reported)');

// proformas on the try-out
var hp = render(Object.assign(merged({ sort: { key: 'total', dir: 'desc' } }), { defaultMode: 'proformas' }));
ok(order(hp) === 'PF-12,PF-3,PF-1', 'proformas sort too (Total highest first)');
ok(order(render(Object.assign(merged({ sort: { key: 'due_date', dir: 'asc' } }), { defaultMode: 'proformas' }))) === 'PF-1,PF-3,PF-12', 'proformas: Valid until oldest first, blank last');
ok(order(render(Object.assign(merged({ sort: { key: 'number', dir: 'asc' } }), { defaultMode: 'proformas' }))) === 'PF-1,PF-3,PF-12', 'proformas: number order');
ok(/data-sort-col="due_date"[^>]*>Valid until/.test(hp) && hp.indexOf('data-sort-col="paid"') < 0 && hp.indexOf('data-sort-col="balance"') < 0 && hp.indexOf('data-sort-col="release"') < 0 && hp.indexOf('data-sort-col="source"') < 0, 'proformas: only the columns they fill are sort buttons');
ok(!/data-late|3a0d12|LATE ·/.test(hp), 'proformas are never tinted late');

// CSV follows the order shown
var iSort = aiSrc.indexOf('if (M && M.sort) { displayRows = sortInvoiceRows(displayRows, M.sort, mergedSortValue); }');
var iCsv = aiSrc.indexOf('function mergedCsv() {');
var iMap = aiSrc.indexOf('displayRows.map(function (row) {');
ok(iSort > 0 && iCsv > iSort && iMap > iSort && /function mergedCsv\(\) \{\n    if \(!displayRows\.length\) \{ return; \}[\s\S]*?displayRows\.forEach\(function \(r\) \{/.test(aiSrc), 'the CSV writes displayRows after the sort, so its rows are in the order shown');
ok(aiSrc.indexOf("'source', 'in_wave', 'days_late']") >= 0 && aiSrc.indexOf("r.wave_invoice_id ? 'yes' : 'no', mergedDaysLate(r) || '']") >= 0, 'the CSV carries the days late');

// ── 3. the old screens without props.merged ──
var hOld = render({ defaultMode: 'invoices' });
ok(order(hOld) === 'INV-11,INV-10,INV-9,INV-2,INV-13', 'old Invoices screen: newest first');
ok(!/data-sort-col|data-late|3a0d12|LATE ·|sorted by|↺ newest first| late<\/span>/.test(hOld), 'old Invoices screen: no sort buttons, no red rows, no LATE tag, no late count');
ok(/5 shown · newest first/.test(hOld), 'old Invoices screen: still says newest first');
ok(hOld.indexOf('<div class="px-2 py-1.5">Number</div><div class="px-2 py-1.5">Release #</div><div class="px-2 py-1.5">Customer</div><div class="px-2 py-1.5">Inv date</div><div class="px-2 py-1.5">Due date</div><div class="px-2 py-1.5 text-right">Total</div>') >= 0, 'old Invoices screen: the same plain header');
ok(hOld.indexOf('grid-template-columns:92px 96px minmax(140px,1fr) 82px 82px 92px 82px 90px 54px 98px 142px') >= 0 && hOld.indexOf('min-width:1010px') >= 0, 'old Invoices screen: same column widths');
var hOldPf = render({ defaultMode: 'proformas' });
ok(!/data-sort-col|data-late|LATE ·/.test(hOldPf) && hOldPf.indexOf('>Valid until</div>') >= 0, 'old Proformas screen: unchanged header, no sort, no tint');
ok(/function mergedDaysLate\(r\) \{ if \(!M \|\| !isInvoice\(\)\) \{ return 0; \}/.test(aiSrc), 'late is worked out only on the try-out, only for invoices');
ok(/\{!M && <div className="bg-slate-800 text-\[11px\] font-extrabold grid"/.test(aiSrc) && /\{M && <div className="bg-slate-800 text-\[11px\] font-extrabold grid"/.test(aiSrc), 'old header for the old screens, sort header only on the try-out');
// nothing new saves or loads
var lib = R('src/lib/invoice-sort-late.js');
var WRITE = /hubFetch\(|[^a-zA-Z]fetch\(|supabase|\.insert\(|\.update\(|\.delete\(|dbInsert\(|dbUpdate\(|dbDelete\(|\.rpc\(|logActivity\(|^import /m;
ok(!WRITE.test(lib), 'the sort / late helpers import nothing and save or load nothing');
var newLines = aiSrc.split('\n').filter(function (l) { return !/^import /.test(l) && /mergedDaysLate|mergedSortValue|sortInvoiceRows|nextInvoiceSort|MERGED_HEAD|lateDays|M\.sort|M\.onSort/.test(l); });
ok(newLines.length > 10 && newLines.every(function (l) { return !WRITE.test(l); }), 'no sort / late line in the invoice list saves or loads anything');

// ── 4. the try-out header: Late only chip + one sort for every view ──
(function () {
  var mt = R('src/components/InvoicesMergedTab.jsx');
  ok(/var \[sort, setSort\] = useState\(null\);/.test(mt), 'the try-out starts with no column sort (newest first)');
  ok(mt.indexOf("payFilter: view, onCounts: setCounts, sort: sort, onSort: setSort,") >= 0 &&mt.indexOf("payFilter: 'all', sort: sort, onSort: setSort, onModeChange:") >= 0, 'the same sort goes to the invoice views and to Proformas (kept when switching view, business or search)');
  ok(mt.indexOf("view === 'late'") >= 0 && mt.indexOf("v[0] === 'late' || v[0] === 'all' || v[0] === 'customers' ? countOf(v[0])") >= 0, 'Late only is a list view with its count');
  var code = sucrase.transform(mt, { transforms: ['jsx', 'imports'], production: true }).code;
  var seen = [];
  var mod = { exports: {} };
  var req = function (m) { if (m === 'react') { return React; } return { __esModule: true, default: function (p) { seen.push(p); return null; } }; };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, req); // eslint-disable-line no-new-func
  var html = renderToStaticMarkup(React.createElement(mod.exports.default, { userProfile: { id: 'u1' } }));
  ok(/>Drafts<\/button><button[^>]*>Late only<\/button><button[^>]*>All<\/button>/.test(html), 'the Late only chip sits next to Open / Paid / Drafts');
  ok(/title="Money still owed and the due date has passed[^"]*"[^>]*background:#14181d;color:#fca5a5;border:1px solid #7f1d1d/.test(html), 'Late only reads red even when not chosen');
})();

// ── 5. By customer + one-customer strip (Max 5 Dec: "sort by customer and get their aggregated values ... if I search for
// the customer, I should see what he's done, what his totals are, how much he owes") ──
(function () {
  // the helper: sums are the row sums (to the cent), late rule, oldest unpaid due, last invoice
  var items = [
    { customerId: 'x', name: 'X', total: 0.1, paid: 0, balance: 0.1, daysLate: 3, invoiceDate: '2026-01-02', dueDate: '2026-02-01' },
    { customerId: 'y', name: 'Y', total: 50, paid: 50, balance: 0, daysLate: 0, invoiceDate: '2026-03-01', dueDate: '2026-01-01' },
    { customerId: 'x', name: 'X', total: 0.2, paid: 0.05, balance: 0.15, daysLate: 0, invoiceDate: '2026-04-09', dueDate: '2026-01-20' },
    { customerId: 'x', name: 'X', total: 1234.57, paid: 1000, balance: 234.57, daysLate: 0, invoiceDate: null, dueDate: null },
    { customerId: null, name: '—', total: 9, paid: 0, balance: 9, daysLate: 1, invoiceDate: '2026-05-05', dueDate: '2026-05-01' }
  ];
  var A = H.aggregateByCustomer(items);
  var x = A[0], y = A[1], z = A[2];
  ok(A.length === 3 && x.customerId === 'x' && y.customerId === 'y' && z.customerId === '', 'one line per customer (rows with no customer together)');
  ok(x.count === 3 && x.invoiced === 1234.87 && x.paid === 1000.05 && x.owed === 234.82, 'customer figures = the sum of its rows, to the cent (0.1 + 0.2 + 1234.57 = 1234.87)');
  ok(x.late_owed === 0.1 && x.late_count === 1, 'late owed = the balances of its late rows only');
  ok(x.oldest_unpaid_due === '2026-01-20' && x.last_invoice === '2026-04-09', 'oldest unpaid due = earliest due date that still has a balance; last invoice = newest invoice date');
  ok(y.owed === 0 && y.late_owed === 0 && y.oldest_unpaid_due === null, 'a paid customer owes nothing and has no unpaid due date (its past due date does not count)');
  function sumC(list, k) { var c = 0; list.forEach(function (i) { c += Math.round(i[k] * 100); }); return c; }
  ok(sumC(A, 'invoiced') === sumC(items, 'total') && sumC(A, 'paid') === sumC(items, 'paid') && sumC(A, 'owed') === sumC(items, 'balance'), 'all customers together = all rows together');
  ok(H.aggregateByCustomer([]).length === 0, 'no rows, no customers');
  ok(H.sortInvoiceRows(A, H.CUSTOMER_DEFAULT_SORT, function (g, k) { return g[k]; }, H.CUSTOMER_SORT_COLUMNS).map(function (g) { return g.customerId; }).join(',') === 'x,,y', 'By customer opens with who owes the most first');

  // the real list: By customer view
  function custOrder(html) { var out = []; var re = /data-cust-row="([^"]*)"/g; var m; while ((m = re.exec(html))) { out.push(m[1]); } return out.join(','); }
  function custRow(html, id) { var i = html.indexOf('data-cust-row="' + id + '"'); var s = html.lastIndexOf('<div', i); var e = html.indexOf('data-cust-row=', i + 10); return txt(html.substring(s, e < 0 ? html.length : e)); }
  var hc = render(Object.assign(merged({ payFilter: 'customers' }), { defaultMode: 'invoices' }));
  ok(hc.indexOf('data-by-customer="1"') >= 0 && order(hc) === '', 'By customer shows customer lines instead of invoice rows');
  ok(custOrder(hc) === 'c1,c2,cX,c3', 'default: who owes the most first (beta Co 400, Alpha 175, no customer 60, charlie 0)');
  var r1 = custRow(hc, 'c1');
  ok(r1.indexOf('>beta Co<') >= 0 && r1.indexOf('>2<') >= 0 && r1.indexOf('>400.00<') >= 0 && r1.indexOf('>0.00<') >= 0 && r1.indexOf('100.00 (1 late)') >= 0 && r1.indexOf('>' + ymdAdd(-10) + '<') >= 0 && r1.indexOf('>2026-11-25<') >= 0 && /data-late="1"/.test(r1) && /background:#3a0d12/.test(r1),
    'beta Co: 2 invoices, invoiced 400, paid 0, owed 400, late 100 (1 late), oldest unpaid due 10 days ago, last invoice 25 Nov, tinted red');
  var r2 = custRow(hc, 'c2');
  ok(r2.indexOf('>Alpha<') >= 0 && r2.indexOf('>250.00<') >= 0 && r2.indexOf('>75.00<') >= 0 && r2.indexOf('>175.00<') >= 0 && !/data-late|3a0d12/.test(r2), 'Alpha: invoiced 250, paid 75 (Wave 50 + Hub 25, as its row), owed 175, not late');
  var r3 = custRow(hc, 'c3');
  ok(r3.indexOf('>80.00<') >= 0 && !/data-late|3a0d12/.test(r3) && r3.indexOf('>2026-10-05<') >= 0, 'charlie: paid in full — never late though its due date passed');
  ok(hc.indexOf('500.00') < 0 && hc.indexOf('750.00') < 0, 'the voided invoice is left out of every total');
  var hca = render(Object.assign(merged({ payFilter: 'customers', showArchived: true }), { defaultMode: 'invoices' }));
  ok(custRow(hca, 'c2').indexOf('>750.00<') >= 0 && custRow(hca, 'c2').indexOf('>2<') >= 0 && !/data-late/.test(custRow(hca, 'c2')), 'with "Show archived / voided" ticked the voided invoice counts in its customer (as its row shows), never as late');
  // the totals are the rows' own figures: sum of the customer lines = sum of the invoice rows on All
  var allRows = render(Object.assign(merged({ payFilter: 'all' }), { defaultMode: 'invoices' }));
  ok(/5 shown/.test(allRows) && /4 customers · 5 invoices · sorted by Owed ▼/.test(hc), 'By customer covers exactly the invoices All shows (5 invoices, 4 customers)');
  ok(custOrder(render(Object.assign(merged({ payFilter: 'customers', custSort: { key: 'name', dir: 'asc' } }), { defaultMode: 'invoices' }))) === 'c2,c1,c3,cX', 'sort by customer name A–Z, no customer last');
  ok(custOrder(render(Object.assign(merged({ payFilter: 'customers', custSort: { key: 'late_owed', dir: 'desc' } }), { defaultMode: 'invoices' }))) === 'c1,cX,c2,c3', 'sort by late owed, highest first');
  ok(custOrder(render(Object.assign(merged({ payFilter: 'customers', custSort: { key: 'oldest_unpaid_due', dir: 'asc' } }), { defaultMode: 'invoices' }))) === 'c1,cX,c2,c3', 'sort by oldest unpaid due, oldest first, none last');
  ok(custOrder(render(Object.assign(merged({ payFilter: 'customers', custSort: { key: 'last_invoice', dir: 'desc' } }), { defaultMode: 'invoices' }))) === 'c1,c2,c3,cX', 'sort by last invoice, newest first, none last');
  ok(custOrder(render(Object.assign(merged({ payFilter: 'customers', custSort: { key: 'count', dir: 'desc' } }), { defaultMode: 'invoices' }))) === 'c1,c2,c3,cX', 'sort by number of invoices');
  ['name', 'count', 'invoiced', 'paid', 'owed', 'late_owed', 'oldest_unpaid_due', 'last_invoice'].forEach(function (k) { ok(hc.indexOf('data-cust-sort-col="' + k + '"') >= 0, 'By customer column "' + k + '" is a sort button'); });
  ok(custOrder(render(Object.assign(merged({ payFilter: 'customers', search: 'beta' }), { defaultMode: 'invoices' }))) === 'c1', 'By customer works with the search');
  ok(custOrder(render(Object.assign(merged({ payFilter: 'customers', biz: 'EG' }), { defaultMode: 'invoices' }))) === '', 'By customer keeps the businesses apart (no US customer under Egypt)');
  ok(/onClick=\{function \(\) \{ if \(typeof M\.onPickCustomer === 'function'\) \{ M\.onPickCustomer\(g\.customerId, g\.name\); \} \}\}/.test(aiSrc), 'clicking a customer line opens that customer’s invoices');

  // a customer picked: the normal rows, only theirs, with the strip
  var hp1 = render(Object.assign(merged({ payFilter: 'all', customerId: 'c1' }), { defaultMode: 'invoices' }));
  ok(order(hp1) === 'INV-11,INV-9', 'picked customer: only their invoice rows, newest first');
  function strip(html) { var i = html.indexOf('data-cust-summary="'); if (i < 0) { return ''; } return txt(html.substring(i, html.indexOf('data-by-customer', i) > 0 ? html.indexOf('data-by-customer', i) : html.indexOf('border border-slate-700 rounded mb-4', i))); }
  var s1 = strip(hp1);
  ok(s1.indexOf('data-cust-summary="c1"') === 0 && s1.indexOf('>beta Co<') >= 0 && s1.indexOf('>2<') >= 0 && s1.indexOf('>400.00<') >= 0 && s1.indexOf('100.00 (1 late)') >= 0 && s1.indexOf('>' + ymdAdd(-10) + '<') >= 0 && s1.indexOf('✕ all customers') >= 0, 'strip: invoices, invoiced, paid, owed, late owed and oldest unpaid due of the picked customer, with a way back');
  ok(order(render(Object.assign(merged({ payFilter: 'open', customerId: 'c2' }), { defaultMode: 'invoices' }))) === 'INV-10', 'a picked customer works with the Open / Paid / Late filters');
  // the search finds one customer → strip over ALL of their invoices (not only the rows the search matched)
  var hs1 = render(Object.assign(merged({ payFilter: 'all', search: 'beta' }), { defaultMode: 'invoices' }));
  ok(strip(hs1).indexOf('data-cust-summary="c1"') === 0 && strip(hs1).indexOf('>400.00<') >= 0 && strip(hs1).indexOf('✕ all customers') < 0, 'search finds one customer: their strip shows above the list');
  var hs2 = render(Object.assign(merged({ payFilter: 'all', search: 'INV-9' }), { defaultMode: 'invoices' }));
  ok(order(hs2) === 'INV-9' && strip(hs2).indexOf('>2<') >= 0 && strip(hs2).indexOf('>400.00<') >= 0, 'search finds one invoice: the strip still shows the whole customer (2 invoices, 400 owed)');
  ok(strip(render(Object.assign(merged({ payFilter: 'all', search: 'alpha' }), { defaultMode: 'invoices' }))).indexOf('>175.00<') >= 0, 'search for another customer: their own figures');
  ok(strip(h0) === '', 'several customers shown: no strip');
  ok(strip(hc) === '', 'By customer view: no strip (the lines already show it)');
  ok(strip(render(Object.assign(merged({ search: 'charlie' }), { defaultMode: 'proformas' }))) === '', 'proformas: no strip');
  // strip respects archived: the voided invoice is in Alpha's strip only when archived rows are shown
  var sa = strip(render(Object.assign(merged({ payFilter: 'all', customerId: 'c2', showArchived: true }), { defaultMode: 'invoices' })));
  ok(sa.indexOf('>750.00<') >= 0 && sa.indexOf('incl. archived / voided') >= 0 && strip(render(Object.assign(merged({ payFilter: 'all', customerId: 'c2' }), { defaultMode: 'invoices' }))).indexOf('>250.00<') >= 0, 'strip leaves voided invoices out unless "Show archived / voided" is ticked');

  // old screens: none of it
  ok(!/data-cust-|data-by-customer|By customer|✕ all customers/.test(hOld) && !/data-cust-|data-by-customer/.test(hOldPf), 'old screens: no customer lines, no strip');
  ok(/if \(M && isInvoice\(\)\) \{\n {4}if \(M\.customerId\)/.test(aiSrc), 'the customer filter runs only on the try-out invoice list');
  var custLines = aiSrc.split('\n').filter(function (l) { return !/^import /.test(l) && /mergedCust|aggregateByCustomer|mergedByCust|onPickCustomer|custSort|custCols/.test(l); });
  ok(custLines.length > 10 && custLines.every(function (l) { return !WRITE.test(l); }), 'no By customer line saves or loads anything');
  var mt2 = R('src/components/InvoicesMergedTab.jsx');
  ok(/function chooseBiz\(b\) \{ if \(b !== biz\) \{ setCust\(null\); \} setBiz\(b\); \}/.test(mt2) && /function pickCustomer\(id, name\) \{ if \(!id\) \{ setCust\(null\); return; \} setCust\(\{ id: id, name: name \|\| '' \}\); setView\('all'\); \}/.test(mt2), 'picking a customer opens All with their rows; switching business drops the picked customer');
})();

console.log('invoices-sort-late: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }
