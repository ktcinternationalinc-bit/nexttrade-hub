// Closed invoices (Max 5 Dec 2026: "anything before 2025 ... we can mark it paid"; "Anything less than $200 owed, it should be
// marked paid"). RUNS the real helpers, the real Wave invoice import route (fake database + fake Wave answer, sign-in stubbed) and
// the real tax-pack invoice reader, on SYNTHETIC numbers only (the repo is public).
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'; process.env.WAVE_ACCESS_TOKEN = 'wave-token';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('Closed invoices (paid before 2025 / under $200 left / paid in Wave)');

// ---------- a small in-memory Supabase stand-in ----------
var DB = {};
function makeDb() {
  function q(table) {
    var st = { table: table, op: 'select', filters: [], payload: null, lim: null, rng: null, single: false };
    function rows() { return (DB[table] = DB[table] || []); }
    function match(r) { return st.filters.every(function (f) { return f(r); }); }
    function run() {
      var all = rows(); var hit = all.filter(match);
      if (st.op === 'update') { hit.forEach(function (r) { Object.assign(r, st.payload); }); return { data: hit, error: null }; }
      if (st.op === 'delete') { DB[table] = all.filter(function (r) { return !match(r); }); return { data: hit, error: null }; }
      if (st.op === 'insert') { var ins = [].concat(st.payload).map(function (r, i) { return Object.assign({ id: table + '-new-' + all.length + '-' + i }, r); }); ins.forEach(function (r) { all.push(r); }); return { data: st.single ? ins[0] : ins, error: null }; }
      if (st.closedMissing && table === 'accounting_invoices') { return { data: null, error: { message: 'column accounting_invoices.closed_reason does not exist' } }; }
      if (st.rng) { hit = hit.slice(st.rng[0], st.rng[1] + 1); }
      if (st.lim != null) { hit = hit.slice(0, st.lim); }
      return { data: st.single ? (hit[0] || null) : hit, error: null };
    }
    var b = {
      select: function () { if (st.op === 'select') { st.op = 'select'; } return b; },
      eq: function (c, v) { st.filters.push(function (r) { return r[c] === v; }); return b; },
      is: function (c, v) { st.filters.push(function (r) { return (r[c] == null) === (v === null); }); return b; },
      not: function (c, o, v) { if (c === 'closed_reason' && global.__CLOSED_COLUMN_MISSING) { st.closedMissing = true; } st.filters.push(function (r) { return r[c] != null; }); return b; },
      in: function (c, vs) { st.filters.push(function (r) { return vs.indexOf(r[c]) >= 0; }); return b; },
      lte: function (c, v) { st.filters.push(function (r) { return r[c] != null && r[c] <= v; }); return b; },
      order: function () { return b; },
      limit: function (n) { st.lim = n; return b; },
      range: function (a, z) { st.rng = [a, z]; return b; },
      single: function () { st.single = true; return b; },
      maybeSingle: function () { st.single = true; return b; },
      update: function (p) { st.op = 'update'; st.payload = p; return b; },
      insert: function (p) { st.op = 'insert'; st.payload = p; return b; },
      delete: function () { st.op = 'delete'; return b; },
      then: function (ok, no) { return Promise.resolve(run()).then(ok, no); }
    };
    return b;
  }
  return { from: q };
}

// ---------- stubs: the Supabase client, the sign-in check and the permission check ----------
var stubDir = __dirname;
var stubs = {};
function stub(name, body) { var f = path.join(stubDir, '.invoice-close-' + name + '-stub.js'); fs.writeFileSync(f, body); return f; }
stubs.supa = stub('supa', 'module.exports = { createClient: function () { return global.__FAKE_DB; } };\n');
stubs.wc = stub('wc', 'module.exports = { waveCaller: function (req, id) { return Promise.resolve({ userId: "u1", cron: false }); } };\n');
stubs.perm = stub('perm', 'module.exports = { assertPermission: function () { return Promise.resolve({ ok: true }); } };\n');
var wcPath = path.join(root, 'src/lib/wave-caller.js'); var permPath = path.join(root, 'src/lib/server-permissions.js');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) {
  if (req === '@supabase/supabase-js' && parent && /import-invoices/.test(parent.filename || '')) { return stubs.supa; }
  var r = origResolve.apply(this, arguments);
  if (r === wcPath) { return stubs.wc; }
  if (r === permPath && parent && /import-invoices/.test(parent.filename || '')) { return stubs.perm; }
  return r;
};

(async function () {
  try {
    // ---------- the helpers ----------
    var H = require(path.join(root, 'src/lib/invoice-closed.js'));
    var closedRow = { closed_reason: 'Paid before 2025 (Max, 5 Dec 2026)', closed_amount: 40, closed_at: '2026-12-05T10:00:00Z', wave_imported_paid: 100, total_amount: 100 };
    var t = H.invoiceClosedTag(closedRow);
    check('tag: "Closed: paid before 2025" with the full reason, the amount and "no money received" in the tooltip', t && t.label === 'Closed: paid before 2025' && /Paid before 2025 \(Max, 5 Dec 2026\)/.test(t.title) && /40\.00/.test(t.title) && /No money was recorded as received/.test(t.title), t);
    check('tag: under $200 left / paid in Wave read the same way', H.invoiceClosedTag({ closed_reason: 'Under $200 left (Max, 5 Dec 2026)' }).label === 'Closed: under $200 left' && H.invoiceClosedTag({ closed_reason: 'Paid in Wave (Max, 5 Dec 2026)' }).label === 'Closed: paid in Wave');
    check('tag: none for an invoice that is not closed (null, empty, spaces)', H.invoiceClosedTag({}) === null && H.invoiceClosedTag({ closed_reason: '' }) === null && H.invoiceClosedTag({ closed_reason: '   ' }) === null && H.invoiceClosedTag(null) === null);
    check('Wave-paid part = wave_imported_paid minus the closed amount (never below 0); untouched when not closed', H.wavePaidWithoutClosed(closedRow) === 60 && H.wavePaidWithoutClosed({ wave_imported_paid: 55 }) === 55 && H.wavePaidWithoutClosed({ closed_reason: 'x', closed_amount: 90, wave_imported_paid: 50 }) === 0);
    var kept = H.keepClosedMoney({ invoice_number: 'A', total_amount: 1, amount_paid: 2, wave_imported_paid: 3, balance_due: 4, payment_status: 'partial', wave_status: 'OVERDUE' }, true);
    check('re-import of a closed invoice drops only the money fields', JSON.stringify(Object.keys(kept).sort()) === JSON.stringify(['invoice_number', 'wave_status']), kept);
    check('re-import of an open invoice keeps every field', Object.keys(H.keepClosedMoney({ total_amount: 1, amount_paid: 2 }, false)).length === 2);

    // ---------- the real Wave import route ----------
    var BIZ = 'BIZ-SYNTH';
    function seed() {
      DB = {
        accounting_invoices: [
          { id: 'inv-closed', wave_invoice_id: 'W1', wave_business_id: BIZ, invoice_number: 'S-1', total_amount: 100, amount_paid: 100, wave_imported_paid: 100, balance_due: 0, payment_status: 'paid', closed_reason: 'Paid before 2025 (Max, 5 Dec 2026)', closed_amount: 40 },
          { id: 'inv-open', wave_invoice_id: 'W2', wave_business_id: BIZ, invoice_number: 'S-2', total_amount: 50, amount_paid: 0, wave_imported_paid: 0, balance_due: 50, payment_status: 'unpaid', closed_reason: null }
        ],
        accounting_invoice_items: [], accounting_customers: [{ id: 'c1', wave_customer_id: 'WC1', wave_business_id: BIZ }],
        accounting_invoice_payments: [], businesses: [{ id: 'b1' }], wave_sync_log: []
      };
    }
    function waveNode(id, num, total, paid, due) { return { id: id, invoiceNumber: num, poNumber: null, status: due > 0 ? 'PARTIAL' : 'PAID', invoiceDate: '2023-01-01', dueDate: '2023-02-01', memo: null, total: { value: String(total), currency: { code: 'USD' } }, amountPaid: { value: String(paid) }, amountDue: { value: String(due) }, customer: { id: 'WC1', name: 'Synthetic' }, items: [{ product: { name: 'P' }, description: 'line', quantity: 1, price: total, total: { value: String(total) } }] }; }
    global.fetch = function () { return Promise.resolve({ status: 200, ok: true, json: function () { return Promise.resolve({ data: { business: { id: BIZ, invoices: { pageInfo: { currentPage: 1, totalPages: 1, totalCount: 2 }, edges: [{ node: waveNode('W1', 'S-1', 100, 60, 40) }, { node: waveNode('W2', 'S-2', 50, 50, 0) }] } } } }); } }); };
    global.__FAKE_DB = makeDb();
    var route = require(path.join(root, 'src/app/api/wave/import-invoices/route.js'));
    function req() { return { headers: { get: function () { return ''; } }, json: function () { return Promise.resolve({ businessId: BIZ, userId: 'u1' }); } }; }
    seed();
    var res = await route.POST(req()); var j = await res.json();
    var c = DB.accounting_invoices.filter(function (r) { return r.id === 'inv-closed'; })[0];
    var o = DB.accounting_invoices.filter(function (r) { return r.id === 'inv-open'; })[0];
    check('import: runs and says one closed invoice was kept closed', j.ok === true && j.report.closed_kept === 1 && j.report.updated === 2, j);
    check('import: the closed invoice keeps its Hub money (Wave still shows 40 open) and its marker', c.wave_imported_paid === 100 && c.amount_paid === 100 && c.balance_due === 0 && c.payment_status === 'paid' && c.closed_reason === 'Paid before 2025 (Max, 5 Dec 2026)' && c.closed_amount === 40, c);
    check('import: other fields of the closed invoice still refresh from Wave', c.wave_status === 'PARTIAL' && c.last_synced_hash && c.wave_sync_status === 'synced', c);
    check('import: an invoice that is not closed still takes Wave\'s paid figure exactly as before', o.wave_imported_paid === 50 && o.amount_paid === 50 && o.balance_due === 0 && o.payment_status === 'paid', o);
    check('import: no payment row is ever made', DB.accounting_invoice_payments.length === 0);

    // 25 Dec 2026 — money matched only in the Hub stays on the invoice when Wave is read again
    var keepFetch = global.fetch;
    global.fetch = function () { return Promise.resolve({ status: 200, ok: true, json: function () { return Promise.resolve({ data: { business: { id: BIZ, invoices: { pageInfo: { currentPage: 1, totalPages: 1, totalCount: 2 }, edges: [{ node: waveNode('W2', 'S-2', 50, 20, 30) }] } } } }); } }); };
    async function reimport(pays) { seed(); DB.accounting_invoice_payments = pays; var rr = await route.POST(req()); var jj = await rr.json(); return { j: jj, inv: DB.accounting_invoices.filter(function (r) { return r.id === 'inv-open'; })[0], rows: DB.accounting_invoice_payments.length }; }
    var h1 = await reimport([{ id: 'h1', accounting_invoice_id: 'inv-open', amount: 30, voided: false, wave_payment_id: null }]);
    check('import: 20 paid in Wave + 30 matched only in the Hub on an invoice of 50 = paid', h1.j.ok === true && h1.inv.wave_imported_paid === 20 && h1.inv.amount_paid === 50 && h1.inv.balance_due === 0 && h1.inv.payment_status === 'paid' && h1.rows === 1, h1);
    var h2 = await reimport([{ id: 'h1', accounting_invoice_id: 'inv-open', amount: 20, voided: false, wave_payment_id: 'WP1' }]);
    check('import: a payment the Hub sent to Wave is counted once', h2.inv.wave_imported_paid === 0 && h2.inv.amount_paid === 20 && h2.inv.balance_due === 30 && h2.inv.payment_status === 'partial', h2);
    var h3 = await reimport([{ id: 'h1', accounting_invoice_id: 'inv-open', amount: 20, voided: false, wave_payment_id: 'WP1' }, { id: 'h2', accounting_invoice_id: 'inv-open', amount: 10, voided: false, wave_payment_id: null }, { id: 'h3', accounting_invoice_id: 'inv-open', amount: 20, voided: true, sync_status: 'void', wave_payment_id: null }]);
    check('import: one sent to Wave, one only in the Hub, one voided = 30 paid, 20 open', h3.inv.wave_imported_paid === 0 && h3.inv.amount_paid === 30 && h3.inv.balance_due === 20 && h3.inv.payment_status === 'partial', h3);
    global.fetch = keepFetch;

    // the column not installed yet → import works exactly as before (nothing is closed)
    seed(); DB.accounting_invoices.forEach(function (r) { delete r.closed_reason; delete r.closed_amount; }); global.__CLOSED_COLUMN_MISSING = true;
    res = await route.POST(req()); j = await res.json(); global.__CLOSED_COLUMN_MISSING = false;
    c = DB.accounting_invoices.filter(function (r) { return r.id === 'inv-closed'; })[0];
    check('import without the new column: works as before (Wave paid 60 taken), nothing kept', j.ok === true && j.report.closed_kept === 0 && c.wave_imported_paid === 60, j);

    var rsrc = fs.readFileSync(path.join(root, 'src/app/api/wave/import-invoices/route.js'), 'utf8');
    check('import: any other read error of the closed list stops the import (fail closed)', /Aborted: could not read which invoices the Hub closed as paid/.test(rsrc) && /if \(\/closed_reason\/\.test\(String\(clRes\.error\.message/.test(rsrc));
    var hsrc = fs.readFileSync(path.join(root, 'src/lib/invoice-closed.js'), 'utf8');
    check('SWC-safe: helpers + route (no arrows, no template literals, no const/let)', !/=>|`|\bconst |\blet /.test(hsrc + rsrc));

    // ---------- the real tax-pack invoice reader (aging after 31 Oct 2026) ----------
    var TS = require(path.join(root, 'src/lib/tax-pack-server.js'));
    var TR = require(path.join(root, 'src/lib/tax-pack-reports.js'));
    var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
    DB = {
      accounting_invoices: [
        { id: 'a1', invoice_number: 'T-1', invoice_date: '2023-03-01', due_date: '2023-04-01', total_amount: 500, wave_imported_paid: 500, approval_status: 'approved', record_status: 'active', accounting_customer_id: 'k1', wave_business_id: US, closed_reason: 'Paid before 2025 (Max, 5 Dec 2026)', closed_amount: 200 },
        { id: 'a2', invoice_number: 'T-2', invoice_date: '2026-11-10', due_date: '2026-12-10', total_amount: 300, wave_imported_paid: 0, approval_status: 'approved', record_status: 'active', accounting_customer_id: 'k1', wave_business_id: US },
        { id: 'a3', invoice_number: 'T-3', invoice_date: '2025-05-01', due_date: '2025-06-01', total_amount: 80, wave_imported_paid: 30, approval_status: 'approved', record_status: 'active', accounting_customer_id: 'k1', wave_business_id: US }
      ],
      accounting_customers: [{ id: 'k1', company_name: 'Synthetic Co' }],
      accounting_invoice_payments: [{ accounting_invoice_id: 'a2', amount: 100, payment_date: '2026-11-20', voided: false }]
    };
    var hi = await TS.hubInvoices(makeDb(), '2026-11-30');
    var ag = TR.agingFromDocs('ar', 'hub_invoices', hi.docs, hi.pays, '2026-11-30');
    var nums = ag.items.map(function (x) { return x.number + ':' + x.open_minor; }).sort();
    check('tax-pack aging: a closed / Wave-paid invoice is not open; partly Wave-paid shows only the rest; dated Hub payments still count', JSON.stringify(nums) === JSON.stringify(['T-2:20000', 'T-3:5000']), nums);
    check('tax-pack aging: the Wave / closed part is an undated figure counted on the invoice date, never a payment row', hi.pays.filter(function (p) { return p.doc_id === 'a1'; }).length === 1 && hi.pays.filter(function (p) { return p.doc_id === 'a1'; })[0].date === '2023-03-01');

    // ---------- the screens ----------
    var inv = fs.readFileSync(path.join(root, 'src/components/AccountingInvoicesTab.jsx'), 'utf8');
    check('Invoices list: small grey "Closed: ..." tag with its reason on the row, and on the open invoice\'s Status line', /import \{ invoiceClosedTag \} from '\.\.\/lib\/invoice-closed'/.test(inv) && /isInvoice\(\) && invoiceClosedTag\(row\) \? <span className="ml-1 text-\[9px\] rounded px-1 py-0\.5" style=\{\{ background: '#e2e8f0', color: '#475569' \}\} title=\{invoiceClosedTag\(row\)\.title\}>\{invoiceClosedTag\(row\)\.label\}<\/span>/.test(inv) && /invoiceClosedTag\(viewing\)\.label/.test(inv));
    check('Invoices list: the paid / balance figures are still the one canonical sum (wave_imported_paid + Hub payment rows)', /var paid = roundMoney\(waveImp \+ hub\);/.test(inv));
    var peek = fs.readFileSync(path.join(root, 'src/components/InvoicePeek.jsx'), 'utf8');
    check('Invoice peek: "paid in Wave" leaves out the closed part; the closed part is said in words', /import \{ invoiceClosedTag, wavePaidWithoutClosed \} from '\.\.\/lib\/invoice-closed'/.test(peek) && /Includes \$\{fmt\(wavePaidWithoutClosed\(d\.inv\)\)\} paid in Wave/.test(peek) && /closed without a payment \(no money recorded as received\)/.test(peek));
    var led = fs.readFileSync(path.join(root, 'src/components/CustomerLedger.jsx'), 'utf8');
    check('Customer statement: the closed part is its own "Closed" line, not a Wave payment', /import \{ invoiceClosedTag, wavePaidWithoutClosed \} from '\.\.\/lib\/invoice-closed'/.test(led) && /type: 'Closed'/.test(led) && /desc: 'Wave-imported paid', debit: 0, credit: wpo/.test(led));
  } catch (e) { failN++; console.log('  ✗ FAIL: threw ' + (e && e.stack)); }
  Object.keys(stubs).forEach(function (k) { try { fs.unlinkSync(stubs[k]); } catch (e) {} });
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();
