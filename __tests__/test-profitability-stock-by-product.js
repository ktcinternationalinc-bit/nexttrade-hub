// Profitability → In & out (stock) BY PRODUCT — Max 9 Dec 2026: "Box seconds and folds are in their own place ... Thirds USA and
// thirds Canada together. Obsoletes USA, obsoletes Canada together. All the others are separate." Value both ways (paid / worth).
// June 1 stock is the start; outs take from goods received since June first, then from the June 1 stock. CAM = pounds; every goods
// line is counted, a unit nobody knows is shown, never dropped. Runs the real pure functions on made-up values.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var P = require(path.join(root, 'src/lib/stock-by-product.js'));
var S = require(path.join(root, 'src/lib/stock-in-out.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }

console.log('— product lines (Max 9 Dec)');
function k(x) { return P.productLine(x).key; }
check('Seconds USA / Seconds Canada / Grade A Seconds / Premium Seconds → Seconds', ['Seconds USA', 'Seconds Canada', 'Grade A Seconds', 'Premium Seconds', 'Texas Seconds (YDS)'].every(function (n) { return k(n) === 'seconds'; }));
check('Thirds USA / Thirds Canada / Grade C Thirds / Fortis Thirds → Thirds', ['Thirds USA', 'Thirds Canada', 'Grade C Thirds', 'Fortis Thirds', 'Cambridge Thirds (LBS)'].every(function (n) { return k(n) === 'thirds'; }));
check('Obsoletes USA / Cambridge Obsoletes / Obsolete Leather → Obsoletes', ['Obsoletes USA', 'Cambridge Obsoletes (YDS)', 'Obsolete Leather'].every(function (n) { return k(n) === 'obsoletes'; }));
check('Max 9 Dec (corrected): Folds and Box Seconds TOGETHER on one line, box seconds NOT in Seconds', ['Box Seconds', 'Cambridge Boxed Seconds (LBS)', 'Folds Texas', 'Texas Third Folds (LBS)', 'Folds PVC', 'FOLDS WITH FABRICS BY TON'].every(function (n) { return k(n) === 'folds_box'; }) && P.productLine('Box Seconds').label === 'Folds + Box Seconds');
check('Fortis Thirds goes under Thirds (Max 9 Dec)', k('Fortis Thirds') === 'thirds' && k('FORTIS MATERIAL BY TONS') === 'thirds');
check('Stock PVC Foam and First Quality Egypt PVC stay on their own lines (not Seconds, not PVC)', P.productLine('Stock PVC Foam').label === 'PVC Foam' && P.productLine('First Quality Egypt PVC').label === 'First Quality Egypt PVC' && k('Cambridge PVC (LBS)') === 'pvc');
check('Paper (incl. cardboard / release paper), Roofing, Boat decking each on their own', k('Paper Canada') === 'paper' && k('Cardboard Paper') === 'paper' && k('Release Paper (CAM)') === 'paper' && k('Roofing') === 'roofing' && k('PVC Boat Decking') === 'boat_decking' && k('Decking (CAM)') === 'boat_decking');
check('Chemicals / Plastisol and Fabrics on their own', k('Plastisol Chemicals') === 'chemicals' && k('Texas Chemicals (LBS)') === 'chemicals' && k('Auto Fabrics') === 'fabrics' && k('Fabrics Canada') === 'fabrics');
check('Headliner "2nd" is Headliner, not Seconds', k('Headliner By-Lam 2nd Assorted - BLK') === 'headliner');
check('a product no rule knows becomes its OWN line by its name (place words taken off)', P.productLine('Miatex Goods').key === 'other:miatex goods' && P.productLine('Vinyl Auto VA 111').label === 'Vinyl Auto VA 111');
check('no name at all → Not sorted yet', k('') === 'not_sorted');

console.log('— USA / Canada');
check('warehouse CANADA → Canada; USA / Non-Bonded USA → USA', P.regionOfWarehouse('CANADA', 'Boat Decking') === 'Canada' && P.regionOfWarehouse('Non-Bonded USA', 'Thirds USA') === 'USA');
check('bill: Cambridge / (CAM) → Canada, Texas / (TEX) → USA, else place not known', P.regionOfBillLine({ description: 'Decking (CAM)', unit: 'CAM' }) === 'Canada' && P.regionOfBillLine({ description: 'Texas Paper (LBS)' }) === 'USA' && P.regionOfBillLine({ description: 'Vinyl Auto VA 111' }) === 'Place not known');
check('sale: release 1001- Canada, 1002- USA, other place not known', P.regionOfRelease('1001-1587') === 'Canada' && P.regionOfRelease('1002-88') === 'USA' && P.regionOfRelease('1003-054') === 'Place not known');

console.log('— bill lines: CAM = pounds, no unit = pounds, a unit nobody knows is shown, services are not goods');
check('CAM counts as pounds (Max 9 Dec)', JSON.stringify(P.billGoods({ qty: 100, unit: 'CAM' })) === JSON.stringify({ lb: 100, yd: 0, cam: true }));
check('no unit → pounds', P.billGoods({ qty: 50, unit: '' }).lb === 50);
check('linear metres → yards', Math.abs(P.billGoods({ qty: 470, unit: 'LINEAR METER' }).yd - 514) < 1);
check('a commission / charge line is not goods', P.billGoods({ qty: 1, unit: '', line_kind: 'charge' }) === null && P.billGoods({ qty: 1, line_kind: 'commission' }) === null);
check('an unknown unit is NOT dropped: it comes back as "unit not understood"', P.billGoods({ qty: 9, unit: 'BALES' }).unknown_unit === 'BALES');

console.log('— the board on a small made-up warehouse');
var months = S.monthsFrom('2026-06-01', '2026-07-15');
function log(o) { return Object.assign({ weight: '0', yards: null, is_scan_out: 0, out_count: 0, out_draft: 0, out_in_house: 0, out_status: null, out_shipped_date: null }, o); }
function shipped(d) { return { is_scan_out: 1, out_count: 1, out_status: 'shipped', out_shipped_date: d + ' 08:00:00' }; }
var lookups = { cgt_grades: { '1': 'Thirds USA', '6': 'Thirds Canada', '12': 'Box Seconds', '99': 'Mystery Grade' }, product_types: { '1': 'Leather' } };
var receipts = [
  // June 1 stock: Thirds USA 1,000 yd + Thirds Canada 2,000 lb
  { id: '1', receipt_date: '2026-05-10', warehouse: { name: 'USA' }, logs: [log({ cgt: 1, product_type: 1, weight: '900', yards: '1000' })] },
  { id: '2', receipt_date: '2026-05-12', warehouse: { name: 'CANADA' }, logs: [log({ cgt: 6, product_type: 1, weight: '2000' }), log(Object.assign({ cgt: 6, product_type: 1, weight: '300' }, shipped('2026-05-20')))] },
  // June: Thirds Canada 500 lb in; July: 1,200 lb of Thirds Canada leaves (500 new + 700 from the June 1 stock)
  { id: '3', receipt_date: '2026-06-03', warehouse: { name: 'CANADA' }, logs: [log({ cgt: 6, product_type: 1, weight: '500' })] },
  { id: '4', receipt_date: '2026-05-01', warehouse: { name: 'CANADA' }, logs: [] },
  // Thirds USA scanned in pounds only at the Non-Bonded USA warehouse (no yards on the line)
  { id: '5', receipt_date: '2026-06-10', warehouse: { name: 'Non-Bonded USA' }, logs: [log({ cgt: 1, product_type: 1, weight: '800' })] },
  { id: '6', receipt_date: '2026-06-11', warehouse: { name: 'USA' }, logs: [log({ cgt: 99, product_type: 1, weight: '50' })] },
  { id: '7', receipt_date: '2026-06-12', is_draf: 1, warehouse: { name: 'USA' }, logs: [log({ cgt: 1, weight: '9999' })] }
];
// the July outs of Thirds Canada: mark 500 (new) + 700 (of the 2,000 old) as shipped — modelled as two pallet lines leaving
receipts[1].logs.push(log(Object.assign({ cgt: 6, product_type: 1, weight: '0' }, {})));
receipts[2].logs[0] = log(Object.assign({ cgt: 6, product_type: 1, weight: '500' }, shipped('2026-07-02')));
receipts[1].logs[0] = log({ cgt: 6, product_type: 1, weight: '1300' });
receipts[1].logs.push(log(Object.assign({ cgt: 6, product_type: 1, weight: '700' }, shipped('2026-07-03'))));
var bills = [{ id: 'b1', record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', bill_date: '2026-06-15', bill_number: 'X1' },
  { id: 'b2', record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', bill_date: '2026-06-20', bill_number: 'X2' },
  { id: 'b3', record_status: 'void', bill_type: 'supplier', shipment_direction: 'inbound', bill_date: '2026-06-20' }];
var billLines = [
  { bill_id: 'b1', description: 'Texas Thirds (YDS)', item_key: 'texas thirds', qty: 1000, unit: 'YDS', amount: 300 },
  { bill_id: 'b1', description: 'Cambridge Thirds (LBS)', item_key: 'cambridge thirds', qty: 600, unit: 'LBS', amount: 60 },
  { bill_id: 'b1', description: 'Operational fee', qty: 1, unit: '', line_kind: 'charge', amount: 45000 },
  { bill_id: 'b2', description: 'Decking (CAM)', item_key: 'decking', qty: 400, unit: 'CAM', amount: 40 },
  { bill_id: 'b2', description: 'Odd goods', qty: 7, unit: 'BALES', amount: 70 },
  { bill_id: 'b3', description: 'Cambridge Thirds (LBS)', qty: 99999, unit: 'LBS', amount: 99999 }
];
var cells = [
  { invoice_date: '2026-07-01', product: 'Grade C Thirds', release: '10015', release_raw: '1001-5', pounds: 1000, goods_revenue: 500, goods_price_confirmed: true, cnf_shipping_included: true, cnf_shipping_cost: 100 },
  { invoice_date: '2026-07-01', product: 'Grade C Thirds', release: '1002-5', keep_unit: true, sold_yards: 200, pounds: 150, goods_revenue: 200, goods_price_confirmed: true }
];
var pt = P.productTotals({ months: months, receipts: receipts, lookups: lookups, bills: bills, billLines: billLines, cells: cells });
var board = P.buildProductBoard(pt, '2026-07-15');
function line(key) { return board.lines.filter(function (l) { return l.key === key; })[0]; }
function place(key, pl) { var L = line(key); return L ? L.places.filter(function (p) { return p.place === pl; })[0] : null; }
var th = line('thirds'); var thC = place('thirds', 'Canada'); var thU = place('thirds', 'USA');
check('Thirds is ONE line with USA and Canada under it', th && thC && thU && th.places.length === 2, th && th.places.map(function (p) { return p.place; }));
check('Thirds Canada June 1 stock = 1,300 + 700 = 2,000 lb (the May shipment is gone)', thC.opening.lb === 2000, thC.opening);
check('Thirds USA June 1 stock = 1,000 yd (yard line counted in yards)', thU.opening.yd === 1000 && thU.opening.lb === 0, thU.opening);
check('Thirds Canada: 500 lb received since June, 1,200 lb left the warehouse in July', thC.scanned_in.lb === 500 && thC.left_wh.lb === 1200, thC);
check('outs come from the new goods first: left of the received-since-June = 0, left of the June 1 stock = 2,000 − 700 = 1,300', thC.left_new.lb === 0 && thC.left_old.lb === 1300 && thC.left_total.lb === 1300, [thC.left_old, thC.left_new]);
check('the month table starts the walk at June 1: end of June old 2,000 / new 500', thC.months[0].left_old.lb === 2000 && thC.months[0].left_new.lb === 500, thC.months[0]);
check('Thirds Canada average paid = $60 / 600 lb = $0.10', thC.cost_lb === 0.1, thC.cost_lb);
check('Thirds Canada average selling price after CNF = ($500 − $100) / 1,000 lb = $0.40', thC.price_lb === 0.4, thC.price_lb);
check('Thirds Canada left now is all June 1 stock → costed at Max\'s start-up cost: paid 1,300 × $0.15 = $195, worth 1,300 × 0.40 = $520, profit $325', thC.left_value.paid === 195 && thC.left_value.worth === 520 && thC.left_value.profit === 325, thC.left_value);
check('June 1 value BOTH ways: paid 2,000 × $0.15 start-up cost = $300, worth 2,000 × 0.40 = $800', thC.start_value.paid === 300 && thC.start_value.worth === 800 && thC.start_cost_lb === 0.15, thC.start_value);
check('June 1 Thirds USA yards costed through the rolls\' scanned weight: $0.15 × 900 lb / 1,000 yd = $0.135 / yd → paid $135', thU.start_cost_yd === 0.135 && thU.start_value.paid === 135, [thU.start_cost_yd, thU.start_value]);
check('by-pallet note: of the June 1 Thirds Canada pallets, 2,000 − 700 that left = 1,300 still there', thC.left_old_by_pallet.lb === 1300, thC.left_old_by_pallet);
check('Thirds USA: 800 lb scanned in POUNDS on a product billed in yards → named as a cause', thU.scanned_in.lb === 800 && thU.causes.some(function (c) { return c.code === 'yards_scanned_as_pounds' && /800 lb/.test(c.text); }), thU.causes);
check('Thirds USA price per yard from the yard sale: $200 / 200 yd = $1.00; paid $0.30 / yd', thU.price_yd === 1 && thU.cost_yd === 0.3, [thU.price_yd, thU.cost_yd]);
check('Thirds USA left: 1,000 yd + 800 lb; the 800 lb has no pound price/bill → named, yards valued', thU.left_total.yd === 1000 && thU.left_total.lb === 800 && thU.left_value.worth === 1000 && thU.left_value.missing.length > 0, thU.left_value);
check('line total adds USA + Canada in dollars: worth $520 + $1,000', th.total.left_value.worth === 1520, th.total.left_value);
var bd = place('boat_decking', 'Canada');
check('CAM bill line counted as 400 lb of Boat decking, Canada; nothing scanned → "never scanned" cause', bd && bd.bought.lb === 400 && bd.causes.some(function (c) { return c.code === 'never_scanned'; }), bd);
check('the BALES line is shown as "unit not understood" (not dropped) with its dollars', board.unknown_units.length === 1 && board.unknown_units[0].unit === 'BALES' && board.unknown_units[0].usd === 70, board.unknown_units);
check('the $45,000 operational fee is a service: not in bought dollars', board.grand.bought_usd === 300 + 60 + 40, board.grand.bought_usd);
check('a void bill is left out', thC.bought.lb === 600, thC.bought);
check('a draft receipt is left out (no 9,999 lb anywhere)', JSON.stringify(board).indexOf('9999') < 0);
check('an unknown warehouse grade becomes its own line by name', !!line('other:mystery grade'));
check('Seconds / Thirds / Obsoletes come first, own-name lines after the named lines', board.lines[0].key === 'thirds' && board.lines[board.lines.length - 1].key.indexOf('other:') === 0, board.lines.map(function (l) { return l.key; }));
check('grand total keeps pounds and yards side by side, never added together', board.grand.qty.left_total.lb === 1300 + 800 + 50 && board.grand.qty.left_total.yd === 1000, board.grand.qty.left_total);
check('a sale is placed by the WRITTEN release (engine cells carry release "10015" + release_raw "1001-5" → Canada, not "Place not known")', thC.sold.lb === 1000 && !place('thirds', 'Place not known'), [thC.sold, th.places.map(function (p) { return p.place; })]);
check('regionOfRelease never guesses from a bare key: "10015" alone is Place not known', P.regionOfRelease('10015') === 'Place not known' && P.regionOfRelease('1001-5') === 'Canada' && P.regionOfRelease('1002 - 955') === 'USA');
check('bill months counted (2 bills in June, void left out)', board.bills_per_month['2026-06'] === 2 && board.bills_per_month['2026-07'] === 0, board.bills_per_month);
check('a month with far fewer bills than the busiest is named (July 0 vs June 2)', board.thin_bill_months.length === 1 && board.thin_bill_months[0].month === '2026-07', board.thin_bill_months);

console.log('— GM\'s example to Max (9 Dec): old 100,000; June 50,000 in / 30,000 out; July 10,000 in / 45,000 out');
var m2 = S.monthsFrom('2026-06-01', '2026-07-31'); var rc = [{ id: 'a', receipt_date: '2026-05-01', warehouse: { name: 'CANADA' }, logs: [] }];
rc[0].logs.push(log({ cgt: 6, weight: '100000' }));
rc.push({ id: 'b', receipt_date: '2026-06-02', warehouse: { name: 'CANADA' }, logs: [log(Object.assign({ cgt: 6, weight: '30000' }, shipped('2026-06-20'))), log({ cgt: 6, weight: '20000' })] });
rc.push({ id: 'c', receipt_date: '2026-07-02', warehouse: { name: 'CANADA' }, logs: [log({ cgt: 6, weight: '10000' })] });
// 45,000 out in July, physically from the June 1 pallets (the counting rule ignores which pallet)
rc.push({ id: 'd', receipt_date: '2026-05-02', warehouse: { name: 'CANADA' }, logs: [log(Object.assign({ cgt: 6, weight: '45000' }, shipped('2026-07-10')))] });
rc[0].logs[0] = log({ cgt: 6, weight: '55000' });
var exampleBoard = P.buildProductBoard(P.productTotals({ months: m2, receipts: rc, lookups: lookups, bills: [], billLines: [], cells: [] }), '2026-07-31');
var gx = exampleBoard.lines[0].places[0];
check('start 100,000 lb old', gx.opening.lb === 100000, gx.opening);
check('end of June: new 20,000, old 100,000', gx.months[0].left_new.lb === 20000 && gx.months[0].left_old.lb === 100000, gx.months[0]);
check('end of July: new 0, old 85,000 (30,000 new used up, 15,000 off the old)', gx.months[1].left_new.lb === 0 && gx.months[1].left_old.lb === 85000, gx.months[1]);
var june = exampleBoard.monthly[0]; var july = exampleBoard.monthly[1];
check('June movement: open 100,000 + 50,000 received - 30,000 shipped from current receipts = close 120,000',
  june.opening.lb === 100000 && june.received.lb === 50000 && june.shipped_current.lb === 30000 && june.shipped_carry.lb === 0 && june.shipped_opening.lb === 0 && june.closing.lb === 120000);
check('July movement: use 10,000 current receipts, then 20,000 carried post-June, then 15,000 from the June 1 balance',
  july.opening.lb === june.closing.lb && july.shipped.lb === 45000 && july.shipped_current.lb === 10000 && july.shipped_carry.lb === 20000 && july.shipped_opening.lb === 15000 && july.closing.lb === 85000);
check('June cannot use future July sales to assign a June profit',
  board.monthly[0].valuation_status === 'unavailable' && board.monthly[0].possible_profit === null);
check('July profit aggregates only product/region/unit portions with both rates; missing 850 lb remain visible',
  board.monthly[1].valuation_status === 'partial' && board.monthly[1].unvalued.lb === 850 && board.monthly[1].unvalued.yd === 0 &&
  board.monthly[1].inventory_cost === 330 && board.monthly[1].estimated_sales_value === 1520 && board.monthly[1].possible_profit === 1190);
check('distinct goods without a parsed unit still contribute their bill dollars; services and voids do not', board.monthly[0].billed_usd === 470);
check('monthly bill quantities include CAM in pounds, keep yards separate, and flag the bale line separately',
  board.monthly[0].billed_quantity.lb === 1000 && board.monthly[0].billed_quantity.yd === 1000 && board.monthly[0].billed_unknown_lines === 1);
check('a month without bills shows zero billed quantity and unknown lines',
  board.monthly[1].billed_quantity.lb === 0 && board.monthly[1].billed_quantity.yd === 0 && board.monthly[1].billed_unknown_lines === 0);
var emptyBoard = P.buildProductBoard(P.productTotals({ months: m2 }), '2026-07-31');
check('read of empty stock differs from positive stock with no prices', emptyBoard.monthly[0].valuation_status === 'empty' &&
  emptyBoard.monthly[0].possible_profit === 0 && exampleBoard.monthly[0].valuation_status === 'unavailable' && exampleBoard.monthly[0].possible_profit === null);
check('…while by pallet 55,000 of the June 1 pallets are still there — a note only', gx.left_old_by_pallet.lb === 55000, gx.left_old_by_pallet);
check('a product with no start-up cost (Boat decking) shows its June 1 quantity, value blank, says why', (function () { var bx = P.buildProductBoard(P.productTotals({ months: m2, receipts: [{ id: 'z', receipt_date: '2026-05-01', warehouse: { name: 'CANADA' }, logs: [log({ cgt: 37, weight: '500' })] }], lookups: { cgt_grades: { '37': 'Boat Decking' } }, bills: [], billLines: [], cells: [] }), '2026-07-31').lines[0].places[0]; return bx.opening.lb === 500 && bx.start_value.paid === null && /no start-up cost set/.test(bx.start_value.missing.join(' ')); })());

console.log('— purges are LOST product, not a sale (Max 9 Dec)');
function purged(d) { return { is_scan_out: 1, out_count: 1, out_in_house: 1, out_status: 'shipped', out_shipped_date: d + ' 08:00:00' }; }
var rp = JSON.parse(JSON.stringify(rc)); rp[0].logs[0] = log({ cgt: 6, weight: '50000' });
rp.push({ id: 'e', receipt_date: '2026-05-03', warehouse: { name: 'CANADA' }, logs: [log(Object.assign({ cgt: 6, weight: '5000' }, purged('2026-06-25')))] });
var gp = P.buildProductBoard(P.productTotals({ months: m2, receipts: rp, lookups: lookups, bills: [], billLines: [], cells: [] }), '2026-07-31');
var pp = gp.lines[0].places[0];
check('same start 100,000 lb; a June 1 pallet of 5,000 lb is purged in June', pp.opening.lb === 100000 && pp.purged.lb === 5000 && pp.purged_old.lb === 5000, pp.purged);
check('the purge is not a sale: "left the warehouse" stays 75,000 (30,000 + 45,000), the purge apart', pp.left_wh.lb === 75000, pp.left_wh);
check('the purge comes off the stock it came from (old), NOT off the new goods: June end new 20,000, old 95,000', pp.months[0].left_new.lb === 20000 && pp.months[0].left_old.lb === 95000, pp.months[0]);
check('July: 30,000 new used up, 15,000 off the old → old 80,000', pp.months[1].left_new.lb === 0 && pp.months[1].left_old.lb === 80000, pp.months[1]);
check('monthly bridge separates June write-off of 5,000 lb from 30,000 lb shipped and ties to July opening',
  gp.monthly[0].purged.lb === 5000 && gp.monthly[0].shipped.lb === 30000 && gp.monthly[0].closing.lb === 115000 &&
  gp.monthly[1].opening.lb === 115000);
var fractionalBoard = P.buildProductBoard(P.productTotals({ months: m2, lookups: lookups, receipts: [
  { receipt_date: '2026-06-11', warehouse: { name: 'USA' }, logs: [log({ cgt: 1, weight: 0.35 }), log({ cgt: 99, weight: 0.35 })] }
] }), '2026-07-31');
check('fractional warehouse quantities survive product-level aggregation and carry to next month',
  fractionalBoard.monthly[0].closing.lb === 0.7 && fractionalBoard.monthly[1].opening.lb === 0.7);
// Before June 1 an actual pallet is 100 lb. June receives 10 lb and ships 100 lb;
// July receives 15 lb but a 10 lb June pallet is written off. Its physical cohort
// was used first by the June accounting model, so the write-off must still reduce stock.
var crossVintageBoard = P.buildProductBoard(P.productTotals({ months: m2, lookups: lookups, receipts: [
  { receipt_date: '2026-05-02', warehouse: { name: 'USA' }, logs: [log(Object.assign({ cgt: 1, weight: 100 }, shipped('2026-06-21')))] },
  { receipt_date: '2026-06-03', warehouse: { name: 'USA' }, logs: [log(Object.assign({ cgt: 1, weight: 10 }, purged('2026-07-03')))] },
  { receipt_date: '2026-07-01', warehouse: { name: 'USA' }, logs: [log({ cgt: 1, weight: 15 })] }
] }), '2026-07-31');
check('the stock bridge reconciles a write-off even if modeled and actual pallet vintages differ',
  crossVintageBoard.monthly[1].opening.lb === 10 && crossVintageBoard.monthly[1].purged.lb === 10 &&
  crossVintageBoard.monthly[1].closing.lb === 15 && crossVintageBoard.monthly[1].purged_unmatched.lb === 0);
var mixedIhReceipts = [
  { receipt_date: '2026-05-10', warehouse: { name: 'Canada' }, logs: [
    log({ cgt: 6, weight: 80 }), log({ cgt: 6, yards: 3 }),
    log(Object.assign({ cgt: 6, weight: 20 }, purged('2026-06-01'))), log(Object.assign({ cgt: 6, yards: 2 }, purged('2026-06-01'))),
    log(Object.assign({ cgt: 6, weight: 400 }, purged('2026-05-31')))
  ] },
  { receipt_date: '2026-06-02', warehouse: { name: 'Canada' }, logs: [
    log({ cgt: 6, weight: 50 }), log({ cgt: 6, yards: 3 }),
    log(Object.assign({ cgt: 6, weight: 10 }, shipped('2026-06-05'))), log(Object.assign({ cgt: 6, yards: 4 }, shipped('2026-06-05'))),
    log(Object.assign({ cgt: 6, weight: 7 }, purged('2026-06-29'))), log(Object.assign({ cgt: 6, yards: 6 }, purged('2026-06-29'))),
    log(Object.assign({ cgt: 6, weight: 3 }, purged('2026-07-03'))), log(Object.assign({ cgt: 6, yards: 2 }, purged('2026-07-03')))
  ] }
];
var mixedIh = P.buildProductBoard(P.productTotals({ months: m2, receipts: mixedIhReceipts, lookups: lookups }), '2026-07-31').monthly;
check('the June 1 physical opening includes pallets deducted on June IH orders and excludes May IH',
  mixedIh[0].opening.lb === 100 && mixedIh[0].opening.yd === 5);
check('June shows both June IH orders, separately from real shipments, split between opening and new stock by unit',
  mixedIh[0].purged.lb === 27 && mixedIh[0].purged.yd === 8 &&
  mixedIh[0].purged_opening.lb === 20 && mixedIh[0].purged_opening.yd === 2 &&
  mixedIh[0].purged_new.lb === 7 && mixedIh[0].purged_new.yd === 6 &&
  mixedIh[0].shipped.lb === 10 && mixedIh[0].shipped.yd === 4 &&
  mixedIh[0].closing.lb === 133 && mixedIh[0].closing.yd === 8);
check('July opens with the post-June-IH closing balance and deducts only July IH',
  mixedIh[1].opening.lb === 133 && mixedIh[1].opening.yd === 8 &&
  mixedIh[1].purged.lb === 3 && mixedIh[1].purged.yd === 2 && mixedIh[1].purged_opening.lb === 0 &&
  mixedIh[1].purged_new.lb === 3 && mixedIh[1].purged_new.yd === 2 &&
  mixedIh[1].closing.lb === 130 && mixedIh[1].closing.yd === 6);
var physical = S.warehouseTotals(mixedIhReceipts, m2);
check('modeled monthly closing reconciles with the independent physical pallet snapshot for both units in both months',
  mixedIh.every(function (row) {
    return ['lb', 'yd'].every(function (u) {
      return row.opening[u] + row.received[u] - row.shipped[u] - row.purged[u] === row.closing[u] &&
        row.purged_opening[u] + row.purged_new[u] + row.purged_unmatched[u] === row.purged[u] &&
        row.closing[u] === physical.rows[row.month].end_stock[u];
    });
  }));
var cutoff = '2026-06-20';
var cutoffReceipts = [
  { receipt_date: '2026-05-20', warehouse: { name: 'Canada' }, logs: [log(Object.assign({ cgt: 6, weight: 30 }, purged('2026-06-19'))), log({ cgt: 6, weight: 90 })] },
  { receipt_date: '2026-06-19', warehouse: { name: 'Canada' }, logs: [log({ cgt: 6, weight: 22 }), log(Object.assign({ cgt: 6, weight: 18 }, shipped('2026-06-19')))] },
  { receipt_date: cutoff, warehouse: { name: 'Canada' }, logs: [log(Object.assign({ cgt: 6, weight: 35 }, shipped(cutoff))), log(Object.assign({ cgt: 6, weight: 3 }, purged('2026-07-01')))] }
];
var cutWarehouse = S.warehouseTotals(cutoffReceipts, m2, cutoff);
var cutBills = bills.map(function (b) { return Object.assign({}, b, { bill_date: b.id === 'b1' ? cutoff : '2026-06-19' }); });
var cutSales = [Object.assign({}, cells[0], { invoice_date: '2026-06-19', goods_revenue: 99999 }), Object.assign({}, cells[0], { invoice_date: cutoff })];
var cutInput = { months: m2, startDate: cutoff, openingRatesApply: true, receipts: cutoffReceipts, lookups: lookups, bills: cutBills, billLines: billLines, cells: cutSales };
var cutBoard = P.buildProductBoard(P.productTotals(cutInput), '2026-07-31');
var cutJune = cutBoard.monthly[0];
check('opening after the final June IH includes pre-cutoff receipts on hand and removes all earlier physical shipments and write-offs',
  cutWarehouse.start_date === cutoff && cutWarehouse.opening.lb === 112 && cutBoard.start_date === cutoff && cutJune.opening.lb === 112);
check('the cutoff day is inclusive for movements and the June IH is excluded from both report paths',
  cutWarehouse.rows[m2[0]].purged.lb === 0 && cutWarehouse.rows[m2[0]].scanned_in.lb === 38 && cutWarehouse.rows[m2[0]].scanned_out.lb === 35 &&
  cutJune.received.lb === 38 && cutJune.shipped.lb === 35 && cutJune.purged.lb === 0 && cutJune.closing.lb === 115 &&
  cutJune.closing_opening.lb === 112 && cutBoard.monthly[1].purged.lb === 3 && cutBoard.monthly[1].opening.lb === 115);
check('first partial month excludes earlier bill dollars and earlier sales from the price; uses approved opening-stock rate',
  cutJune.billed_usd === 360 && cutJune.estimated_sales_value === 46 && cutJune.inventory_cost === 17.1 && cutJune.valuation_status === 'complete');
check('first partial month excludes the pre-opening CAM and bale quantities alongside their invoice dollars',
  cutJune.billed_quantity.lb === 600 && cutJune.billed_quantity.yd === 1000 && cutJune.billed_unknown_lines === 0);
var restricted = P.buildProductBoard(P.productTotals(Object.assign({}, cutInput, { openingRatesApply: false })), '2026-07-31').monthly[0];
check('restricted later windows do not use the approved post-IH opening rates',
  restricted.unvalued.lb === 112 && restricted.valuation_status === 'partial');
var boundary = P.buildProductBoard(P.productTotals(Object.assign({}, cutInput, { months: ['2026-07'], startDate: '2026-07-01' })), '2026-07-31');
check('a June 30 cutoff may start July with the approved opening rates', boundary.start_date === '2026-07-01' && boundary.lines[0].places[0].start_cost_lb === 0.15);
check('lost at what we paid: 5,000 lb × $0.15 start-up cost = $750 (and in the grand total)', pp.lost_paid === 750 && gp.grand.lost_paid === 750, [pp.lost_paid, gp.grand.lost_paid]);
var ui2 = fs.readFileSync(path.join(root, 'src/components/StockByProductBoard.jsx'), 'utf8');
check('the screen says "lost (purged)" and "Purged is lost, not sold"', /lost \(purged\)/.test(ui2) && /Purged is lost, not sold/.test(ui2));

console.log('— money a person may not see');
var b2 = JSON.parse(JSON.stringify(board)); P.stripBoardMoney(b2, false, false);
var c2 = b2.lines.filter(function (l) { return l.key === 'thirds'; })[0].places.filter(function (p) { return p.place === 'Canada'; })[0];
check('no revenue switch: worth, price and profit hidden; paid and volumes stay', c2.left_value.worth === undefined && c2.left_value.profit === undefined && c2.price_lb === undefined && c2.left_value.paid === 195 && c2.left_total.lb === 1300 && b2.grand.left_value.worth === undefined, c2.left_value);
var b3 = JSON.parse(JSON.stringify(board)); P.stripBoardMoney(b3, true, false);
check('revenue but no margin switch: worth shown, profit hidden', b3.grand.left_value.worth !== undefined && b3.grand.left_value.profit === undefined && b3.money_hidden === true);
check('month overview also strips restricted price/profit fields before serialization while retaining quantities',
  b2.monthly[1].estimated_sales_value === undefined && b2.monthly[1].possible_profit === undefined && b2.monthly[1].closing.yd === 1000 &&
  b3.monthly[1].estimated_sales_value === 1520 && b3.monthly[1].possible_profit === undefined);

console.log('— wiring');
var srv = fs.readFileSync(path.join(root, 'src/lib/stock-in-out-server.js'), 'utf8');
var route = fs.readFileSync(path.join(root, 'src/app/api/accounting/stock-in-out/route.js'), 'utf8');
var ui = fs.readFileSync(path.join(root, 'src/components/ProfitabilityStockInOut.jsx'), 'utf8');
var board2 = fs.readFileSync(path.join(root, 'src/components/StockByProductBoard.jsx'), 'utf8');
check('the feed reader returns the warehouse names (lookups) for grades and product types', /not_read: notRead/.test(srv) && /lookups: lookups/.test(srv));
check('the server builds the board from the same warehouse read, bills and engine lines', /report\.by_product = buildProductBoard\(productTotals\(/.test(srv));
check('the route strips the board money by the revenue / margin switches', /stripBoardMoney\(report\.by_product, rs\.canSee === true/.test(route));
check('the route stays var + string concatenation (no template strings)', route.indexOf('`') < 0 && srv.indexOf('`') < 0);
check('the screen imports and shows the board', /import StockByProductBoard from '\.\/StockByProductBoard'/.test(ui) && /<StockByProductBoard board=\{rep\.by_product\} \/>/.test(ui));
check('the month table starts with its effective opening stock', />Opening stock</.test(board2) && /data-start-line/.test(board2));
check('light boxes use hub-light; long list has a full-list switch', /hub-light/.test(board2) && /Show full list/.test(board2));
check('the bought vs scanned explanation is on the screen', /Why "bought" and "scanned in" are not the same/.test(board2) && /Billed in yards, scanned in pounds/.test(board2));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
