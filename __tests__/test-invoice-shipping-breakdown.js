// The invoice window shows the release number and how the shipping was broken down; the printed invoice and the PDF carry the release number and
// nothing internal. Max, 30 Dec 2026: "if I click in it, to show me ... how it was broken down", "a field that shows the actual cost and the
// customer cost for each one of them", "there should be at least a $500 difference ... if it's not, there should just be a warning, a soft
// warning", "What is the release number ... there should be a reference in the invoice itself".
// 1. the figures and the warning (pure)  2. the REAL /api/accounting/profitability route on invented orders and bills, without a network: who gets
// it, what a person without access to bills gets, and that nothing is written  3. the screen as it is drawn  4. the printed page and the PDF.
// Every name, number and amount is made up.   node __tests__/test-invoice-shipping-breakdown.js
var fs = require('fs'); var path = require('path'); var Module = require('module');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://x.test'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'x'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'x';
var ROOT = path.join(__dirname, '..'); require('sucrase/register');
var { FakeDb } = require('./fake-supabase.js'); var FX = require('./helpers/shipping-cost-fixture.js');
var pass = 0; var fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
var B = require('../src/lib/invoice-shipping-breakdown');

console.log('1. The figures and the soft warning');
function items() { return [].slice.call(arguments).map(function (a, i) { return { id: i + 1, description: a[0], quantity: 1, unit_price: a[1], line_total: a[1] }; }); }
var c1 = B.shippingCharges(items(['PVC sheets', 9000], ['SHIPPING & TRUCKING COSTS', 5800]));
var c2 = B.shippingCharges(items(['Ocean freight', 3000], ['Trucking', 2500]));
var c3 = B.shippingCharges(items(['Shipping costs', 4000], ['Fuel surcharge', 150]));
check('one line for both, two lines apart, a lone shipping line = both, a surcharge stands apart', c1.both === 580000 && c1.trucking === null && c2.freight === 300000 && c2.trucking === 250000 && c2.both === null && c3.both === 400000 && c3.other === 15000, [c1, c2, c3]);
check('no shipping line on the invoice: nothing is made up', JSON.stringify(B.shippingCharges(items(['PVC sheets', 9000]))) === '{"lines":[],"freight":null,"trucking":null,"both":null,"other":null}');
check('expected cost, in the order of the Hub: the box, the price on the invoice, typed in the warehouse, the estimate',
  B.expectedCost({ amount: 3050 }, { typedCents: 1, expectedCents: 2 }).cents === 305000 && B.expectedCost({ amount: 10, note: 'from the wire list' }, null).from === 'wire'
  && B.expectedCost(null, { estimateSource: 'Invoice', expectedCents: 700, typedCents: 5 }).from === 'invoice' && B.expectedCost(null, { typedCents: 5, expectedCents: 9 }).from === 'warehouse' && B.expectedCost(null, { typedCents: null, expectedCents: 9 }).from === 'estimate' && B.expectedCost(null, null).cents === null);
check('the warning: exactly 500 above the cost is fine, one cent less is not; it says the figures', B.shippingWarning(510000, 560000, null) === '' && /only \$499\.99 above the cost/.test(B.shippingWarning(510000, 559999, null)) && /It should be at least \$500(\.00)? above/.test(B.shippingWarning(510000, 559999, null)), [B.shippingWarning(510000, 559999, null)]);
check('... below the cost, and nothing above it', /below the cost/.test(B.shippingWarning(510000, 400000, null)) && /nothing above the cost/.test(B.shippingWarning(510000, 510000, null)));
check('... never when the cost is not known, or the shipping is inside the price', B.shippingWarning(null, 100, null) === '' && B.shippingWarning(510000, 1, 'CNF_INCLUDED') === '' && B.shippingWarning(510000, null, null) === '');
function rel(typed, extra) { return B.releaseRows(Object.assign({ typed: typed, figures: {}, lanes: null, billsState: 'none' }, extra)); }
var box = rel({ freight: { amount: 3050 }, trucking: { amount: 2050 }, bond: { amount: 200 } });
var s1 = B.shippingSummary([box], items(['SHIPPING & TRUCKING COSTS', 5800]), null); var s2 = B.shippingSummary([box], items(['SHIPPING & TRUCKING COSTS', 5400]), null);
check('3,050 + 2,050 typed, 5,800 charged: 700 above, no warning; 5,400 charged: warning. The bond is information and is not in the sum', s1.costCents === 510000 && s1.chargedCents === 580000 && s1.warning === '' && box.bondCents === 20000 && /only \$300(\.00)? above/.test(s2.warning), [s1, s2.warning]);
var oth = rel({ freight: { amount: 3050 }, trucking: { amount: 2050 }, other: { amount: 400, note: 'storage' } });
check('an "Other" cost counts in the cost', B.shippingSummary([oth], items(['SHIPPING & TRUCKING COSTS', 5800]), null).costCents === 550000 && /only \$300/.test(B.shippingSummary([oth], items(['SHIPPING & TRUCKING COSTS', 5800]), null).warning));
check('one part is not known: no cost, no warning', B.shippingSummary([rel({ freight: { amount: 3050 } })], items(['SHIPPING', 100]), null).costCents === null && B.shippingSummary([rel({ freight: { amount: 3050 } })], items(['SHIPPING', 100]), null).warning === '');
check('nothing typed, nothing billed: empty', rel({}).empty === true && box.empty === false);

console.log('2. The server');
var INV = '11111111-2222-4333-8444-555555555555';
var data = FX.records(); Object.assign(data, { pl_release_part_estimates: [
  { release_key: '10029101', part: 'freight', amount: 3000, note: null }, { release_key: '10029101', part: 'trucking', amount: 1800, note: null }, { release_key: '10029101', part: 'bond', amount: 200, note: null },
  { release_key: '10029106', part: 'freight', amount: 900, note: null }, { release_key: '10029106', part: 'trucking', amount: 1500, note: null }, { release_key: '10029106', part: 'other', amount: 60, note: 'storage' }], vendor_bill_events: [] });
var writes = []; var who = {};
function connect() {
  var db = new FakeDb({}); db.t = data; var from = db.from;
  db.from = function (t) { if (!data[t]) { throw new Error('Unexpected table ' + t); } var q = from.call(db, t); ['insert', 'update', 'upsert', 'delete'].forEach(function (op) { var was = q[op]; q[op] = function () { writes.push(t + '.' + op); return was.apply(q, arguments); }; }); return q; };
  db.storage = { from: function () { return { info: function () { return Promise.resolve({ data: { metadata: { size: 9 } } }); } }; } };
  return db;
}
var stubs = { '@supabase/supabase-js': { createClient: connect }, 'verified-caller': { verifiedCaller: function () { return Promise.resolve({ userId: 'u1' }); } },
  'server-permissions': { loadUserPermissions: function () { return Promise.resolve(who); }, userHasPermission: function (v, k) { return !!(v && v[k]); }, assertPermission: function (db, u, k) { return Promise.resolve(who[k] ? { ok: true, ctx: who } : { ok: false, ctx: who, error: 'no', status: 403 }); } },
  'revenue-visibility': { revenueScope: function () { return Promise.resolve({ canSee: true, ctx: who }); }, withInsight: function (x) { return x; }, insightNote: function (x) { return x; }, stripRevenue: function (x) { return x; }, stripProfitabilitySales: function (x) { return x; } },
  'visibility-window-server': { windowFloorFor: function () { return Promise.resolve({ floor: null }); }, clampFrom: function (d) { return d; } },
  'payroll-bills': { payrollBillScope: function () { return Promise.resolve({}); }, payrollFilteredDb: function (db) { return db; }, requestNamesPayroll: function () { return false; }, pnlAccess: function () { return Promise.resolve(!!who['pnl.view']); } },
  'audit-server': { audit: function () { return Promise.resolve(); } } };
var load = Module._load; var POST;
Module._load = function (name) { return stubs[name] || stubs[String(name).split('/').pop()] || load.apply(this, arguments); };
try { POST = require('../src/app/api/accounting/profitability/route.js').POST; } finally { Module._load = load; }
function call(rights, body) { who = rights; return POST(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }); }); }
var ALL = { role: 'manager', 'pnl.view': true, 'invoices.edit': true, 'orders.monitor': true, 'accounting.view': true, 'accounting.clickbooks.access': true, 'bills.view': true };
function part(j, r, p) { var b = (j.releases || []).filter(function (x) { return x.release === r; })[0]; return b ? b.rows.filter(function (x) { return x.part === p; })[0] : null; }

(async function () {
  var no = await call({ role: 'staff', 'invoices.view': true }, { action: 'shipping_breakdown', releases: ['1002-9101'], invoice_id: INV });
  var no2 = await call({ role: 'staff', 'invoices.view': true }, { action: 'release_orders', releases: ['1002-9101'] });
  check('a person who may only see invoices is refused, and gets no figure', no._status === 403 && no2._status === 403 && !no.releases && !no2.orders && !/3000|1800|2100/.test(JSON.stringify([no, no2])), [no, no2]);
  var a = await call(ALL, { action: 'shipping_breakdown', releases: ['1002-9106'], invoice_id: INV });
  var tr = part(a, '1002-9106', 'trucking'); var fr = part(a, '1002-9106', 'freight'); var ot = part(a, '1002-9106', 'other');
  check('for each part: what was expected, and what the bill says with its number', a.ok && tr.expectedCents === 150000 && tr.actualCents === 145000 && tr.bills.map(function (b) { return b.number; }).join() === 'RO-12' && tr.checked === true && fr.expectedCents === 90000 && fr.actualCents === null && fr.state === 'none', [tr, fr]);
  check('"Other" with its note', ot && ot.expectedCents === 6000 && ot.note === 'storage', ot);
  var sum = B.shippingSummary(a.releases, items(['Shipping and trucking', 2900]), a.terms);
  check('the bill takes the place of the expected amount in the cost: 900 + 1,450 + 60 = 2,410; 2,900 charged is only 490 above', sum.costCents === 241000 && sum.allBilled === false && /only \$490/.test(sum.warning), sum);
  var bo = await call(ALL, { action: 'shipping_breakdown', releases: ['1002-9101', ' 1002-9106 '], invoice_id: INV });
  check('several releases: one block for each, the bond as information', bo.releases.length === 2 && bo.releases[0].bondCents === 20000 && bo.releases[1].bondCents === null, bo.releases && bo.releases.map(function (r) { return r.release; }));
  check('the order behind the release, for a person who may open orders', a.orders['10029106'] === '9106', a.orders);
  var inv = await call({ role: 'staff', 'invoices.edit': true }, { action: 'shipping_breakdown', releases: ['1002-9106'], invoice_id: INV });
  var tr2 = part(inv, '1002-9106', 'trucking');
  check('who types the shipping but may not see bills: the typed amounts, "you need access" and no bill amount, no bill number, no order link', inv.ok && tr2.expectedCents === 150000 && tr2.actualCents === null && tr2.state === 'no_access' && !/145000|1450|RO-12/.test(JSON.stringify(inv)) && !Object.keys(inv.orders).length, inv);
  var none = await call(ALL, { action: 'shipping_breakdown', releases: ['1002-4444'], invoice_id: INV });
  check('a release nobody typed anything for, not in the warehouse list: empty', none.ok && none.releases[0].empty === true && none.releases[0].order_known === false, none);
  check('no margin or profit in any answer', !/margin|profit"/i.test(JSON.stringify([a, bo, inv]).replace(/profitability/g, '')));
  check('it reads only: nothing was written', writes.length === 0, writes);

  console.log('3. The screen');
  var React = require('react'); global.React = React; var RS = require('react-dom/server'); var UI = require('../src/components/InvoiceShippingBreakdown.jsx');
  function draw(j, its) { return RS.renderToStaticMarkup(React.createElement(UI.default, { invoiceId: INV, releases: ['1002-9106'], items: its, initialData: j, call: function () { return new Promise(function () {}); } })); }
  var h = draw(a, items(['Shipping and trucking', 2900]));
  check('expected, actual cost and customer charge stand in their columns, with the bill number, the total and the soft warning', ['Expected', 'Actual cost', 'Charged to the customer', '1,500', '1,450', 'RO-12', 'No bill yet', 'storage', '2,900', 'data-shipping-warning'].every(function (w) { return h.indexOf(w) >= 0; }), h.slice(0, 1200));
  check('no warning when 500 or more is left', draw(a, items(['Shipping and trucking', 2910])).indexOf('data-shipping-warning') < 0);
  check('nothing typed: it says so, and where it is typed', /Nothing is typed for this release yet/.test(draw(none, [])) && /Inside the shipping/.test(draw(none, [])));
  check('no profit or margin word on it; it says it is internal', !/profit|margin/i.test(h.replace(/ style="[^"]*"/g, '')) && /Internal\. Never printed, never sent to the customer/.test(h));
  var tab = rd('src/components/AccountingInvoicesTab.jsx'); var peek = rd('src/components/InvoicePeek.jsx');
  check('both invoice windows draw the button only when the server said yes', /viewShip\.allowed && isTransportLine/.test(tab) && /ship\.allowed && isTransportLine/.test(peek) && /allowed: !!\(j && j\.ok\)/.test(rd('src/components/InvoiceShippingBreakdown.jsx')));
  check('the release number is a field of the read-only window, for an invoice only', /Release number/.test(tab) && /<ReleaseNumbers/.test(tab));

  console.log('4. The printed invoice and the PDF');
  var at = tab.indexOf('  function printDoc(row) {'); var body = tab.slice(at, tab.indexOf('\n  }\n', at) + 4);
  function print(kind, row) {
    var html = ''; var q = { select: function () { return q; }, eq: function () { return q; }, order: function () { return { then: function (f) { f({ data: items(['PVC sheets', 9000], ['SHIPPING & TRUCKING COSTS', 5800]) }); } }; } };
    var make = new Function('supabase', 'isInvoice', 'customers', 'company', 'hubPaidMap', 'businessName', 'window', 'toast', 'esc', 'fmt', 'roundMoney', 'isInvoiceSettled', body + '\nreturn printDoc;');
    make({ from: function () { return q; } }, function () { return kind === 'invoice'; }, [{ id: 'c', company_name: 'Sample Buyer' }], { company_name: 'Sample Co' }, {}, 'Sample', { open: function () { return { document: { open: function () {}, write: function (t) { html = t; }, close: function () {} } }; } }, { error: function () {} },
      function (s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }, function (n) { return Number(n).toFixed(2); }, function (n) { return Math.round(n * 100) / 100; }, function () { return false; })(row);
    return html;
  }
  var ROW = { id: INV, invoice_number: 'DEMO 7001', proforma_number: 'P-7', invoice_date: '2026-10-01', due_date: '2026-10-31', proforma_date: '2026-10-01', valid_until: '2026-10-31', accounting_customer_id: 'c', total_amount: 14800, release_number: '1002-9106' };
  var p1 = print('invoice', ROW); var p2 = print('invoice', Object.assign({}, ROW, { release_number: ' ' })); var p3 = print('proforma', ROW);
  check('the printed invoice has the release number under the dates', /Due: 2026-10-31<br>Release: 1002-9106<\/div>/.test(p1), p1.slice(600, 1500));
  check('no release number: no line; a proforma is as before', p2.length > 500 && p2.indexOf('Release') < 0 && p3.length > 500 && p3.indexOf('Release') < 0);
  check('nothing internal is printed', !/broken down|Actual cost|Expected|Trucking<|Bond|margin|cost is/i.test(p1.replace(/<style>[^]*<\/style>/, '').replace(/ style="[^"]*"/g, '').replace('SHIPPING & TRUCKING COSTS', '').replace('SHIPPING &amp; TRUCKING COSTS', '')) && !/breakdown|part_estimates|ReleaseNumbers/i.test(body));
  var PDF = require('../src/lib/invoice-pdf').buildInvoicePdf;
  var f = function (r) { return PDF({ invoice: Object.assign({}, ROW, { release_number: r }), items: items(['PVC sheets', 9000], ['Shipping', 5800]), customer: { company_name: 'Sample Buyer' }, company: { company_name: 'Sample Co' }, paid: 0 }); };
  var f1 = f('1002-9106').bytes.toString('latin1'); var f2 = f('').bytes.toString('latin1'); var f3 = f('1002-9101, 1002-9102, 1002-9103, 1002-9104, 1002-9106');
  check('the PDF has the release number under the due date, and no line without one', /\(Due: 2026-10-31\) Tj ET\nBT [^\n]*\(Release: 1002-9106\) Tj/.test(f1) && f2.indexOf('Release') < 0, f1.slice(400, 1100));
  check('several releases are wrapped inside the page', f3.ok && f3.bytes.toString('latin1').indexOf('1002-9106') > 0 && !/\(Release: 1002-9101, 1002-9102, 1002-9103, 1002-9104, 1002-9106\)/.test(f3.bytes.toString('latin1')));
  check('the PDF is never given anything internal', !/invoice-shipping-breakdown|part_estimates|vendor_bill/.test(rd('src/lib/invoice-pdf.js')));

  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) { process.exitCode = 1; }
})().catch(function (e) { console.log('  ✗ crashed: ' + (e && e.stack || e)); process.exitCode = 1; });
