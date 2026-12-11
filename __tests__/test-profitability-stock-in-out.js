// Profitability → In & out (stock) — Max 9 Dec 2026: per month from June 1, bought on supplier bills vs sold on invoices, the NT
// warehouse's scans in and out, what is left, worth at the average selling price after CNF, what we paid, possible future profit.
// "get the June 1st as of amounts from ... the NT warehouse ... scanned in items that had not been scanned out yet" / "from the feed".
// Charges / commission on bills are services (no unit, not goods); a goods line with no unit is pounds.
// Runs the real pure functions and the feed reader against a fake warehouse (no network, no database). All values are made up.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var S = require(path.join(root, 'src/lib/stock-in-out.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }

var months = S.monthsFrom('2026-06-01', '2026-08-20');
check('months from June 1 to today: Jun, Jul, Aug', months.join(',') === '2026-06,2026-07,2026-08', months);
check('the first day after a month (Dec → next Jan)', S.firstDayAfter('2026-12') === '2027-01-01' && S.firstDayAfter('2026-06') === '2026-07-01');

console.log('— the warehouse: starting stock on June 1 = scanned in before June 1 and not shipped / purged before it');
function log(o) { return Object.assign({ id: 1, weight: '1000', yards: null, is_scan_out: 0, out_count: 0, out_draft: 0, out_in_house: 0, out_status: null, out_shipped_date: null }, o); }
var receipts = [
  { id: '1', receipt_date: '2026-05-10 09:00:00', warehouse: { id: '1', name: 'HOUSTON' }, logs: [
    log({ id: 11, weight: '1000' }), // still here all along
    log({ id: 12, weight: '500', is_scan_out: 1, out_count: 1, out_status: 'shipped', out_shipped_date: '2026-05-20 08:00:00' }), // left in May
    log({ id: 13, weight: '700', is_scan_out: 1, out_count: 1, out_status: 'closed', out_shipped_date: '2026-06-15 08:00:00' }), // left in June
    log({ id: 14, weight: '300', yards: '2000' }) // a yard line
  ] },
  { id: '2', receipt_date: '2026-05-30 09:00:00', warehouse: { id: '2', name: 'CANADA' }, logs: [
    log({ id: 21, weight: '400', is_scan_out: 1, out_count: 1, out_in_house: 1, out_status: 'shipped', out_shipped_date: '2026-07-02 08:00:00' }), // IH purge in July
    log({ id: 22, weight: '600', is_scan_out: 1, out_count: 1, out_status: 'loading', out_shipped_date: null }) // on an order, not shipped
  ] },
  { id: '3', receipt_date: '2026-06-05 09:00:00', warehouse: { id: '1', name: 'HOUSTON' }, logs: [log({ id: 31, weight: '2000' })] },
  { id: '4', receipt_date: '2026-07-05 09:00:00', is_draf: 1, warehouse: { id: '1', name: 'HOUSTON' }, logs: [log({ id: 41, weight: '9999' })] }, // draft: left out
  { id: '5', receipt_date: '2026-07-07 09:00:00', warehouse: { id: '1', name: 'HOUSTON' }, logs: [
    log({ id: 51, weight: '800', is_scan_out: 1, out_count: 2, out_status: 'shipped', out_shipped_date: '2026-07-20 08:00:00' }) // on two orders: unclear, stays
  ] }
];
var wt = S.warehouseTotals(receipts, months);
check('June 1 stock = 1,000 + 700 (left 15 Jun) + 400 (purged July) + 600 (not shipped) = 2,700 lb; the May shipment is gone', wt.opening.lb === 2700, wt.opening);
check('…+ 2,000 yd from the yard line (counted in yards, not its weight)', wt.opening.yd === 2000, wt.opening);
check('…split by warehouse: CANADA 1,000 lb, HOUSTON 1,700 lb + 2,000 yd', JSON.stringify(wt.opening.by_warehouse) === JSON.stringify([{ warehouse: 'CANADA', lb: 1000, yd: 0 }, { warehouse: 'HOUSTON', lb: 1700, yd: 2000 }]), wt.opening.by_warehouse);
check('June: scanned in 2,000 lb, left 700 lb', wt.rows['2026-06'].scanned_in.lb === 2000 && wt.rows['2026-06'].scanned_out.lb === 700, wt.rows['2026-06']);
check('July: the IH purge (400 lb) is its own column, never "left"', wt.rows['2026-07'].purged.lb === 400 && wt.rows['2026-07'].scanned_out.lb === 0, wt.rows['2026-07']);
var juneIH = { out_count: 1, out_in_house: 1, out_order_id: 42, out_release_number: 'IH-42', out_shipped_date: '2026-06-03' };
var trace = S.warehouseTotals([{ receipt_date: '2026-05-31', logs: [
  log(Object.assign({}, juneIH, { weight: 18.25 })), log(Object.assign({}, juneIH, { yards: 41.75 })),
  log(Object.assign({}, juneIH, { out_release_number: 'IH-43', out_order_id: 43, weight: 10 })),
  log(Object.assign({}, juneIH, { out_draft: 1, weight: 20 }))
] }], months);
check('June IH groups scan lines by order in native units and preserves the pre-IH opening',
  trace.opening.lb === 48.25 && trace.opening.yd === 41.75 && trace.rows['2026-06'].scanned_out.lb === 0 &&
  trace.rows['2026-06'].ih_orders.length === 2 && trace.rows['2026-06'].ih_orders[0].release === 'IH-42' &&
  trace.rows['2026-06'].ih_orders[0].lb === 18.25 && trace.rows['2026-06'].ih_orders[0].yd === 41.75 &&
  trace.rows['2026-06'].purged.lb === 28.25 && trace.rows['2026-06'].end_stock.lb === 20);
check('a draft receipt is left out (9,999 lb never counted)', wt.skipped_drafts === 1 && wt.rows['2026-07'].scanned_in.lb === 800, wt);
check('June month end = 2,700 + 2,000 − 700 = 4,000 lb', wt.rows['2026-06'].end_stock.lb === 4000, wt.rows['2026-06'].end_stock);
check('July month end = 4,000 − 400 purged + 800 (on two orders: unclear, stays counted) = 4,400 lb', wt.rows['2026-07'].end_stock.lb === 4400, wt.rows['2026-07'].end_stock);
check('on an order but not shipped by the rule is reported: 600 + 800 = 1,400 lb', wt.on_order_not_shipped.lb === 1400, wt.on_order_not_shipped);

console.log('— supplier bills: goods only; charges / commission are services; a goods line with no unit is pounds');
check('commission / charge lines are not goods', S.billLineGoods({ line_kind: 'commission', qty: 1, unit: null }) === null && S.billLineGoods({ line_kind: 'charge', qty: 1, unit: null }) === null);
check('a goods line with no unit = pounds (assumed)', JSON.stringify(S.billLineGoods({ line_kind: 'item', qty: 16160, unit: null })) === JSON.stringify({ lb: 16160, yd: 0, assumed_lb: true }));
check('LBS → lb, YDS → yd, KG → lb ×2.20462, LINEAR METER → yd ×1.0936, HOURS → not goods', S.billLineGoods({ line_kind: 'item', qty: 10, unit: 'LBS' }).lb === 10 && S.billLineGoods({ line_kind: 'item', qty: 10, unit: 'YDS' }).yd === 10 && Math.abs(S.billLineGoods({ line_kind: 'item', qty: 100, unit: 'KG' }).lb - 220.462) < 0.001 && Math.abs(S.billLineGoods({ line_kind: 'item', qty: 100, unit: 'LINEAR METER' }).yd - 109.36) < 0.01 && S.billLineGoods({ line_kind: 'item', qty: 3, unit: 'HOURS' }) === null);
var bills = [
  { id: 'b1', record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', bill_date: '2026-06-12' },
  { id: 'b2', record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', bill_date: '2026-07-03' },
  { id: 'b3', record_status: 'active', bill_type: 'trucking', shipment_direction: 'inbound', bill_date: '2026-07-03' }, // not a supplier bill
  { id: 'b4', record_status: 'void', bill_type: 'supplier', shipment_direction: 'inbound', bill_date: '2026-07-03' } // void
];
var lines = [
  { bill_id: 'b1', line_kind: 'item', qty: 10000, unit: 'LBS', amount: 1200 },
  { bill_id: 'b1', line_kind: 'commission', qty: 1, unit: null, amount: 150 },
  { bill_id: 'b1', line_kind: 'charge', qty: 1, unit: null, amount: 45250 }, // operational fee
  { bill_id: 'b2', line_kind: 'item', qty: 5000, unit: null, amount: 700 }, // goods, no unit → lb
  { bill_id: 'b2', line_kind: 'item', qty: 1000, unit: 'YDS', amount: 900 },
  { bill_id: 'b3', line_kind: 'item', qty: 99999, unit: 'LBS', amount: 1 },
  { bill_id: 'b4', line_kind: 'item', qty: 99999, unit: 'LBS', amount: 1 }
];
var bt = S.billTotals(bills, lines, months);
check('June bought: 10,000 lb for $1,200 — the $45,250 fee and the commission are NOT goods', bt.rows['2026-06'].lb === 10000 && bt.rows['2026-06'].usd_lb === 1200 && bt.rows['2026-06'].yd === 0, bt.rows['2026-06']);
check('July bought: 5,000 lb (no unit → lb, flagged) + 1,000 yd; trucking and void bills left out', bt.rows['2026-07'].lb === 5000 && bt.rows['2026-07'].yd === 1000 && bt.rows['2026-07'].assumed_lb_lines === 1 && bt.rows['2026-07'].bills === 1, bt.rows['2026-07']);
check('August: no bill → 0, 0 bills', bt.rows['2026-08'].bills === 0 && bt.rows['2026-08'].lb === 0, bt.rows['2026-08']);

console.log('— sold: the Profitability sale lines; the average price is after the CNF shipping we pay');
var cells = [
  { invoice_date: '2026-06-20', pounds: 8000, keep_unit: false, goods_revenue: 4000, goods_price_confirmed: true, cnf_shipping_included: true, cnf_shipping_cost: 800 },
  { invoice_date: '2026-07-20', pounds: 2000, keep_unit: false, goods_revenue: 1100, goods_price_confirmed: true, cnf_shipping_included: false, cnf_shipping_cost: null },
  { invoice_date: '2026-07-21', pounds: 1000, keep_unit: false, goods_revenue: 900, goods_price_confirmed: true, cnf_shipping_included: true, cnf_shipping_cost: null }, // CNF, shipping unknown: volume yes, price no
  { invoice_date: '2026-07-22', pounds: 300, keep_unit: true, sold_yards: 500, goods_revenue: 1000, goods_price_confirmed: true }
];
var stt = S.saleTotals(cells, months);
check('June sold 8,000 lb; net $3,200 over 8,000 priced lb', stt.rows['2026-06'].lb === 8000 && stt.rows['2026-06'].net_lb === 3200 && stt.rows['2026-06'].priced_lb === 8000, stt.rows['2026-06']);
check('July sold 3,000 lb + 500 yd; the CNF line with unknown shipping counts in volume, not in the price', stt.rows['2026-07'].lb === 3000 && stt.rows['2026-07'].yd === 500 && stt.rows['2026-07'].priced_lb === 2000 && stt.rows['2026-07'].net_yd === 1000, stt.rows['2026-07']);

console.log('— the report: leftover, worth, paid, possible future profit');
var rep = S.buildStockReport({ months: months, warehouse: wt, bills: bt, sales: stt });
var jun = rep.rows[0]; var jul = rep.rows[1];
check('the report starts June 1 with the warehouse starting stock', rep.start_date === '2026-06-01' && rep.opening.lb === 2700, rep.opening);
check('June price = $3,200 / 8,000 = $0.40 / lb (after CNF); paid = $1,200 / 10,000 = $0.12 / lb', jun.price_lb === 0.4 && jun.cost_lb === 0.12, jun);
check('June worth = 4,000 lb × 0.40 = $1,600; paid 4,000 × 0.12 = $480; future profit $1,120', jun.worth === 1600 && jun.paid === 480 && jun.future_profit === 1120, jun);
check('…the 2,000 yd are NOT valued in June (no yard sale or yard bill yet) and the screen says why', jun.valued.yd === 0 && jun.valued.lb === 4000 && jun.why_no_value.join('|') === 'yards not valued: no yard sales with a price in the last 3 months', jun);
check('July price = last 3 months: (3,200 + 1,100) / (8,000 + 2,000) = $0.43 / lb; $2 / yd', jul.price_lb === 0.43 && jul.price_yd === 2, jul);
check('July paid = bills since June 1: (1,200 + 700) / 15,000 = $0.1267 / lb; $0.90 / yd', jul.cost_lb === 0.1267 && jul.cost_yd === 0.9, jul);
check('July: leftover 4,400 lb + 2,000 yd → worth 4,400×0.43 + 2,000×2 = $5,892', jul.worth === 5892, jul);
var aug = rep.rows[2];
check('August (no sales in it, but July is in the last 3 months) still has a price', aug.price_lb !== null, aug);
var rep2 = S.buildStockReport({ months: months, warehouse: wt, bills: S.billTotals([], [], months), sales: stt });
check('no supplier bill at all → no "paid" or future profit, and it says why (never a made-up figure)', rep2.rows[0].future_profit === null && rep2.rows[0].why_no_value.indexOf('pounds not valued: no supplier bill in pounds yet') >= 0, rep2.rows[0]);
var rep3 = S.buildStockReport({ months: months, warehouse: null, bills: bt, sales: stt });
check('warehouse not readable → bills and invoices still shown, warehouse columns empty, no value', rep3.opening === null && rep3.rows[0].leftover === null && rep3.rows[0].bought.lb === 10000 && rep3.rows[0].worth === null, rep3.rows[0]);
var hid = S.stripStockMoney(S.buildStockReport({ months: months, warehouse: wt, bills: bt, sales: stt }), false, true);
check('no revenue switch → price, worth and future profit hidden; volumes and paid stay', hid.rows[0].price_lb === undefined && hid.rows[0].worth === undefined && hid.rows[0].future_profit === undefined && hid.rows[0].paid === 480 && hid.rows[0].leftover.lb === 4000 && hid.money_hidden === true, hid.rows[0]);
var hid2 = S.stripStockMoney(S.buildStockReport({ months: months, warehouse: wt, bills: bt, sales: stt }), true, false);
check('no profit & margin switch → future profit hidden, worth stays', hid2.rows[0].future_profit === undefined && hid2.rows[0].worth === 1600, hid2.rows[0]);

console.log('— reading the whole warehouse through the feed (fake warehouse, ids asked in blocks of 100)');
var SV = require(path.join(root, 'src/lib/stock-in-out-server.js'));
var env = { NEXTRADE_FEED_URL: 'https://fix.nextrade-staging.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 'test-token-not-real-000000000000' };
var exist = {}; [1, 2, 3, 150, 151, 260, 700, 1300].forEach(function (i) { exist[i] = true; });
var calls = 0; var tooBig = { '151': true };
function fakeFetch(url, opts) {
  calls++; var u = new URL(url); var ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean);
  var single = ids.length === 1;
  var recs = []; var logs = []; var nf = []; var trunc = [];
  ids.forEach(function (id) {
    if (!exist[Number(id)]) { nf.push(id); return; }
    if (tooBig[id] && !single) { trunc.push(id); return; }
    recs.push({ id: Number(id), receipt_date: '2026-05-01 00:00:00', log_count: 1, item_count: 0, warehouse: { id: 1, name: 'HOUSTON' } });
    logs.push({ id: Number(id) * 10, scan_in_inventory_id: Number(id), weight: '100', yards: null, is_scan_out: 0 });
  });
  var body = { ok: true, source: 'nextrade-staging', site: 'fix.nextrade-staging.com', generated_at: '2026-12-09T10:00:00Z', receipts: recs, logs: logs, items: [], not_found_ids: nf, truncated: trunc.length > 0, truncated_ids: trunc, lookups: {} };
  return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(body); } });
}
SV.readAllReceipts(env, 0, fakeFetch).then(function (r) {
  check('the feed reader works with the staging address', r.ok === true, r);
  if (r.ok) {
    var got = r.receipts.map(function (x) { return Number(x.id); }).sort(function (a, b) { return a - b; });
    check('every receipt is found across gaps of up to 400 numbers (1,2,3,150,151,260,700); 1300 is past 400 empty numbers', got.join(',') === '1,2,3,150,151,260,700', got);
    check('a receipt too big for a block is asked again on its own (151)', got.indexOf(151) >= 0 && r.not_read.length === 0, r.not_read);
    check('it stops after 400 empty numbers past the last receipt (last = 700)', r.last_receipt === 700, r.last_receipt);
  }
  return SV.readAllReceipts(env, 1300, fakeFetch);
}).then(function (rK) {
  check('…but never before the highest receipt the Hub has already seen (Warehouse check copies: 1300)', rK.ok && rK.last_receipt === 1300, rK.last_receipt);
  return SV.readAllReceipts({}, 0, fakeFetch);
}).then(function (r2) {
  check('no warehouse address set → "not read", never "no stock"', r2.ok === false && /warehouse|address|NEXTRADE/i.test(r2.error || ''), r2);
}).then(function () {
  console.log('— the screen and the route');
  var route = fs.readFileSync(path.join(root, 'src/app/api/accounting/stock-in-out/route.js'), 'utf8');
  check('route: signed-in caller, Open Profitability, payroll rule, visibility window, revenue + margin switches', route.indexOf('verifiedCaller(req, body, createClient)') > 0 && route.indexOf("assertPermission(db, userId, 'pnl.view', req)") > 0 && route.indexOf('payrollFilteredDb(db, pay)') > 0 && route.indexOf('windowFloorFor(db, pv.ctx)') > 0 && route.indexOf('revenueScope(db, userId)') > 0 && route.indexOf('MARGIN_PERMISSION') > 0);
  check('route: var + string concatenation only (no const / let / template strings)', !/\b(const|let)\s/.test(route.replace(/export const maxDuration/, '')) && route.indexOf('`') < 0);
  check('route writes nothing (no insert / update / upsert / delete)', !/\.(insert|update|upsert|delete)\(/.test(route));
  var srv = fs.readFileSync(path.join(root, 'src/lib/stock-in-out-server.js'), 'utf8');
  check('server reads only (no insert / update / upsert / delete)', !/\.(insert|update|upsert|delete)\(/.test(srv));
  check('opening is June 1; a later visibility floor starts on the exact allowed day', SV.inventoryStartDate(null) === '2026-06-01' && SV.inventoryStartDate('2026-08-18') === '2026-08-18');
  var tab = fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8');
  check('Profitability has the "📦 In & out (stock)" button and shows the view', tab.indexOf("['stock', '📦 In & out (stock)']") > 0 && tab.indexOf("{view === 'stock' && <ProfitabilityStockInOut userProfile={userProfile} />}") > 0 && tab.indexOf("import ProfitabilityStockInOut from './ProfitabilityStockInOut';") > 0);
  var merged = fs.readFileSync(path.join(root, 'src/components/ProfitabilityMergedTab.jsx'), 'utf8');
  check('the merged Profitability screen has it under By product', merged.indexOf("['stock', 'In & out (stock)']") > 0);
  var ui = fs.readFileSync(path.join(root, 'src/components/ProfitabilityStockInOut.jsx'), 'utf8');
  check('the monthly report explains scan weight and missing bills', ui.includes('about 55 lb') && ui.includes('No supplier goods bill'));
  check('the monthly report distinguishes inventory sources, cash and valuation', ['shipped_current', 'shipped_carry', 'shipped_opening', 'Payments on goods bills', 'Estimated inventory cost', 'Potential gross profit'].every(label => ui.includes(label)));
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  if (failN) { process.exit(1); }
}).catch(function (e) { console.log('  ✗ FAIL: threw ' + (e && e.stack)); process.exit(1); });
