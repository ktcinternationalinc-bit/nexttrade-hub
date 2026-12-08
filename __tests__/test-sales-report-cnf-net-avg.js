// Sales Report: the average price per lb / yd leaves out the CNF shipping KTC pays (Max 7 Dec 2026: "Do the Sales Report too", after
// v55.83-AEL did it on Profitability). Runs the REAL route with a fake database and a stand-in for the Profitability engine (which
// supplies the CNF shipping per invoice line), the REAL shared rules and the REAL cells. Every invoice, customer and figure is made up,
// except the shape of the Maa Kirpa example Max was shown (24,020 kg for $29,304.40, $3,839.58 CNF shipping).
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var Module = require('module');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('Sales Report — averages after the CNF shipping we pay');

function stub(file, exportsObj) { var id = require.resolve(file); var m0 = new Module(id); m0.filename = id; m0.loaded = true; m0.exports = exportsObj; require.cache[id] = m0; }
var world = { tables: {}, cells: [], loadFails: false };
function chain(table) { var q = {};
  q.select = function () { return q; };
  ['order', 'eq', 'gte', 'lte', 'in', 'not', 'or', 'neq', 'is'].forEach(function (k) { q[k] = function () { return q; }; });
  q.range = function (a) { return Promise.resolve({ data: a === 0 ? (world.tables[table] || []) : [], error: null }); };
  return q; }
stub(path.join(root, 'node_modules/next/server.js'), { NextResponse: { json: function (body, init) { return { status: (init && init.status) || 200, body: body }; } } });
stub('@supabase/supabase-js', { createClient: function () { return { from: chain }; } });
stub(path.join(root, 'src/lib/server-permissions.js'), { assertPermission: async function () { return { ok: true, ctx: {} }; } });
stub(path.join(root, 'src/lib/visibility-window-server.js'), { windowFloorFor: async function () { return { floor: null }; }, clampFrom: function (d0) { return d0; } });
stub(path.join(root, 'src/lib/verified-caller.js'), require('./helpers/stub-verified-caller.js'));
stub(path.join(root, 'src/lib/business-of.js'), { businessOfInvoice: function () { return 'US'; } });
// the Profitability engine, as the Sales Report sees it: a loader and the cells (line_id + the CNF shipping on that line)
var engineDates = null;
stub(path.join(root, 'src/lib/profitability-load-server.js'), { loadProfitabilityInput: async function () { if (world.loadFails) { throw new Error('timeout'); } return { input: { marker: 1 } }; } });
stub(path.join(root, 'src/lib/profitability-assemble.js'), { assembleProfitability: function (d) { engineDates = [d.date_from, d.date_to, d.marker]; return { cells: world.cells }; } });

var P = require(path.join(root, 'src/lib/profitability.js'));
var S = require(path.join(root, 'src/lib/sales-units.js'));
var CNF = require(path.join(root, 'src/lib/sales-report-cnf.js'));
var ROUTE = require(path.join(root, 'src/app/api/accounting/sales-report/route.js'));
function post() { return ROUTE.POST({ json: async function () { return { user_id: 'u1', date_from: '2026-06-01', date_to: '2026-12-31' }; }, headers: { get: function () { return 'Bearer x'; } } }); }
function inv(id, cust) { return { id: id, invoice_number: 'T-' + id, accounting_customer_id: cust, invoice_date: '2026-09-14', total_amount: 0, record_status: 'active', currency: 'USD' }; }
function item(id, invId, name, qty, price) { return { id: id, invoice_id: invId, description: '', quantity: qty, unit_price: price, wave_product_name: name }; }
function seed() {
  world.loadFails = false;
  world.tables = {
    accounting_invoices: [inv('i1', 'c1'), inv('i2', 'c2'), inv('i3', 'c1')],
    accounting_customers: [{ id: 'c1', company_name: 'Buyer CNF', contact_name: null, business_tag: null }, { id: 'c2', company_name: 'Buyer FOB', contact_name: null, business_tag: null }],
    accounting_invoice_items: [item('l1', 'i1', 'Grade A PVC', 24020, 1.22), item('l9', 'i1', 'SHIPPING SURCHARGE', 1, 500), item('l2', 'i2', 'Release paper', 1000, 0.5), item('l3', 'i3', 'Grade A PVC', 1000, 1.22)],
    pl_name_units: [{ name_key: P.nameKey('Grade A PVC'), unit: 'kg', keep_unit: false }, { name_key: P.nameKey('Release paper'), unit: 'lb', keep_unit: false }]
  };
  // l1 is CNF with a known $3,839.58 (here split over two releases); l2 is FOB (no CNF cell); l3 is CNF with no shipping cost yet
  world.cells = [{ line_id: 'l1', cnf_shipping_included: true, cnf_shipping_cost: 3000 }, { line_id: 'l1', cnf_shipping_included: true, cnf_shipping_cost: 839.58 },
    { line_id: 'l2', cnf_shipping_included: false, cnf_shipping_cost: 0 }, { line_id: 'l3', cnf_shipping_included: true, cnf_shipping_cost: null }];
}
function rowOf(list, name) { return (list || []).filter(function (r) { return r.product === name; })[0] || {}; }
var KG = 2.20462;

(async function () {
  // ── the shared rule on its own
  var m = CNF.cnfShippingByLine([{ line_id: 'a', cnf_shipping_included: true, cnf_shipping_cost: 100.1 }, { line_id: 'a', cnf_shipping_included: true, cnf_shipping_cost: 0.2 },
    { line_id: 'b', cnf_shipping_included: false, cnf_shipping_cost: 50 }, { line_id: 'c', cnf_shipping_included: true, cnf_shipping_cost: null }, { line_id: 'd', cnf_shipping_included: true, cnf_shipping_cost: 0 }]);
  check('per line: the release shares of one line add up (100.10 + 0.20 = 100.30), in cents', m.ship.a === 100.3, m);
  check('per line: an FOB line takes nothing off, a CNF line with $0 takes nothing off, a CNF line with no cost is listed as unknown', !('b' in m.ship) && !('d' in m.ship) && m.unknown.c === 1 && !('c' in m.ship), m);
  check('netLine: amount less its known shipping; FOB unchanged; unknown flagged', CNF.netLine(1000, 'a', m).net === 899.7 && CNF.netLine(1000, 'b', m).net === 1000 && CNF.netLine(1000, 'c', m).unknown === true);
  var bad = await CNF.loadCnfShippingByLine({}, '2026-06-01', null, { load: async function () { throw new Error('x'); }, assemble: function () { return { cells: [] }; } });
  check('loader failure → no shipping taken off, and a note for the screen (never a broken report)', bad.ok === false && Object.keys(bad.ship).length === 0 && bad.note === CNF.CNF_LOAD_NOTE, bad);
  var setup = await CNF.loadCnfShippingByLine({}, null, null, { load: async function () { return { setup_needed: true }; }, assemble: function () { throw new Error('not called'); } });
  check('Profitability not set up → same fallback', setup.ok === false && setup.note === CNF.CNF_LOAD_NOTE);

  // ── the REAL route
  seed(); var r = await post(); var b = r.body; var t = b.totals || {};
  check('ROUTE answers ok', r.status === 200 && b.ok === true, b);
  check('the engine is asked for the SAME period as the report (2026-06-01 → 2026-12-31)', engineDates && engineDates[0] === '2026-06-01' && engineDates[1] === '2026-12-31' && engineDates[2] === 1, engineDates);
  var pvc = rowOf(b.products, 'Grade A PVC'); var paper = rowOf(b.products, 'Release paper');
  var lb1 = 24020 * KG; var lb3 = 1000 * KG;
  var want = Math.round((29304.4 - 3839.58 + 1220) / (lb1 + lb3) * 10000) / 10000; var wantG = Math.round((29304.4 + 1220) / (lb1 + lb3) * 10000) / 10000;
  check('CNF product: Avg $ / lb = (revenue − $3,839.58 CNF shipping) ÷ pounds = ' + want + ' (invoiced ' + wantG + ')', pvc.avg_price_per_lb === want && pvc.avg_price_per_lb_gross === wantG, pvc);
  check('CNF product: the row says $3,839.58 was taken off and 1 CNF line has no shipping cost yet', pvc.cnf_shipping === 3839.58 && pvc.cnf_unknown_lines === 1, pvc);
  check('CNF product: revenue is NOT changed (29,304.40 + 1,220.00 = 30,524.40)', pvc.revenue === 30524.4, pvc.revenue);
  check('FOB product: average = invoice price 0.50, invoiced 0.50, nothing taken off', paper.avg_price_per_lb === 0.5 && paper.avg_price_per_lb_gross === 0.5 && paper.cnf_shipping === 0 && paper.cnf_unknown_lines === 0, paper);
  var names = pvc.names || [];
  check('the descriptions under a merged product carry the same net average', names.length === 1 && names[0].avg_price_per_lb === want, names);
  var cp = (b.customer_products || []).filter(function (x) { return x.customer === 'Buyer CNF'; })[0] || {};
  check('customer × product rows use the net average too (what the customer rows show)', cp.avg_price_per_lb === want && S.qtyAvgText(cp).indexOf('$' + want.toFixed(4) + ' / lb') > 0, cp);
  check('TOTALS: product sales, shipping charged and grand total unchanged (30,524.40 + 500 surcharge + 500 paper)', t.product_revenue === 31024.4 && t.shipping_revenue === 500 && t.grand_total === 31524.4 && t.pounds_revenue === 31024.4, t);
  var wantT = Math.round((31024.4 - 3839.58) / (lb1 + lb3 + 1000) * 10000) / 10000;
  check('TOTALS: avg $ / lb after CNF shipping = ' + wantT + '; invoiced average kept; $3,839.58 and 1 unknown line reported', t.avg_price_per_lb === wantT && t.avg_price_per_lb_gross === Math.round(31024.4 / (lb1 + lb3 + 1000) * 10000) / 10000 && t.cnf_shipping === 3839.58 && t.cnf_unknown_lines === 1 && t.cnf_loaded === true && t.cnf_note === null, t);
  check('TOTALS: the top tile says the average is after CNF shipping', S.totalsText(t).small === 'avg $' + wantT.toFixed(4) + ' / lb after CNF shipping', S.totalsText(t));
  var cust = (b.customers || []).filter(function (x) { return x.customer === 'Buyer CNF'; })[0] || {};
  check('customer table: product revenue and shipping unchanged (30,524.40 / 500)', cust.revenue === 30524.4 && cust.shipping === 500, cust);

  // ── Max's example on its own: AMERICA 1810 (24,020 kg = 52,955 lb, $29,304.40, $3,839.58) → $0.5534 before, $0.4809 after
  world.tables.accounting_invoice_items = [item('l1', 'i1', 'Grade A PVC', 24020, 1.22)]; world.cells = [{ line_id: 'l1', cnf_shipping_included: true, cnf_shipping_cost: 3839.58 }];
  var ex = rowOf((await post()).body.products, 'Grade A PVC');
  check('Max’s example: $0.5534 / lb as invoiced → $0.4809 / lb after the CNF shipping', ex.avg_price_per_lb_gross === 0.5534 && ex.avg_price_per_lb === 0.4809, ex);

  // ── yards
  world.tables.accounting_invoice_items = [item('y1', 'i1', 'Mesh fabric', 1000, 2)]; world.tables.pl_name_units = [{ name_key: P.nameKey('Mesh fabric'), unit: 'yd', keep_unit: true }];
  world.cells = [{ line_id: 'y1', cnf_shipping_included: true, cnf_shipping_cost: 100 }];
  var y = rowOf((await post()).body.products, 'Mesh fabric');
  check('goods kept in yards: $2,000 for 1,000 yd less $100 CNF shipping = $1.9000 / yd (invoiced $2.0000)', y.avg_price_per_yd === 1.9 && y.avg_price_per_yd_gross === 2 && y.pounds === 0, y);

  // ── the engine cannot be loaded → today's averages, and the answer says so
  seed(); world.loadFails = true; var bf = (await post()).body; var pf = rowOf(bf.products, 'Grade A PVC');
  check('engine down: the report still answers, averages are the invoiced ones, the note is sent', bf.ok === true && pf.avg_price_per_lb === wantG && pf.avg_price_per_lb_gross === wantG && bf.totals.cnf_loaded === false && bf.totals.cnf_note === CNF.CNF_LOAD_NOTE, [pf, bf.totals]);
  check('engine down: the tile keeps the old words (nothing was taken off)', S.totalsText(bf.totals).small === 'avg $' + bf.totals.avg_price_per_lb.toFixed(4) + ' / lb');

  // ── the screen
  var React = require('react'); var RS = require('react-dom/server'); var C = require(path.join(root, 'src/components/SalesUnitCells.jsx'));
  function ah(row) { return RS.renderToStaticMarkup(React.createElement(C.SalesAvgCell, { row: row })); }
  check('screen: an FOB row looks exactly as before (no grey line, no note)', ah(paper) === '<span><span>$0.5000</span></span>', ah(paper));
  var h = ah(pvc);
  check('screen: a CNF row shows the net average, the invoiced price in grey under it, and the amber "shipping not known yet" line', h.indexOf('$' + want.toFixed(4)) > 0 && h.indexOf('invoiced $' + wantG.toFixed(4) + ' / lb') > 0 && h.indexOf('1 CNF line(s): shipping not known yet') > 0, h);
  check('screen: yards rows show the invoiced per-yard price', ah(y).indexOf('invoiced $2.0000 / yd') > 0, ah(y));
  var ui = fs.readFileSync(path.join(root, 'src/components/SalesReportTab.jsx'), 'utf8');
  check('screen: the Avg column explains it, the tile shows the CNF shipping taken off, the unknown lines and the load note', ui.indexOf('(Revenue − the CNF shipping we pay) ÷ pounds') > 0 && ui.indexOf("'CNF shipping we pay ' + fmt(tt.cnf_shipping) + ' taken off the averages'") > 0 && ui.indexOf('{tt.cnf_note}') > 0 && ui.indexOf("'avg_price_per_lb_gross', 'avg_price_per_yd_gross', 'cnf_shipping'") > 0);
  var rt = fs.readFileSync(path.join(root, 'src/app/api/accounting/sales-report/route.js'), 'utf8'); var lib = fs.readFileSync(path.join(root, 'src/lib/sales-report-cnf.js'), 'utf8');
  check('server style: no backticks, arrow functions or let / const in the new rule; the route keeps its own style', lib.indexOf(String.fromCharCode(96)) < 0 && !/=>/.test(lib) && !/\b(let|const)\s/.test(lib) && rt.indexOf(String.fromCharCode(96)) < 0);

  console.log('\nsales-report-cnf-net-avg: ' + pass + ' passed, ' + failN + ' failed');
  if (failN) { process.exit(1); }
})().catch(function (e) { console.log('CRASH', e && e.stack); process.exit(1); });
