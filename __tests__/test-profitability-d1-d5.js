// Max 9 Dec 2026, open Profitability decisions:
// D1 "we should have a P&L based on whatever data we currently have. If there's no data at all, that's different. But you have to also
//    advise that there is no data on how to fix it. Take us right there." → ONE totalling rule on every screen: a sale line counts only
//    when every cost on it has a figure (bill / invoice box / typed / estimate); a line with a cost that has no figure is left out WHOLE
//    and counted as "N sale line(s) · $X with no cost data", with a button to the list of those sales.
// D5 "I would use the actual cost, but if there's some data missing, you always default to the 2 cents." → the inbound receipt-cost
//    read never breaks a report; every line says actual / 2¢ default / none.
// Real assembler + real server helper on made-up values; no network, no database.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var A = require(path.join(root, 'src/lib/profitability-assemble.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }

function run(release, bills) {
  return A.assembleProfitability({ date_from: '', date_to: '', windowDays: 90, warehouseOn: false, customerNames: {}, bills: bills || [], billLines: [], warehouseRows: [],
    invoices: [{ id: 'i1', invoice_number: 'HOU 7', accounting_customer_id: 'x', invoice_date: '2026-09-22', record_status: 'active', currency: 'USD', release_number: release }],
    items: [{ id: 'l1', invoice_id: 'i1', description: 'Paper per LBs', quantity: 10000, unit_price: 0.1 }, { id: 'l2', invoice_id: 'i1', description: 'Trucking', quantity: 1, unit_price: 300 }],
    nameUnits: [{ name_key: 'paper per lbs', unit: 'lb' }] });
}

console.log('— D1: one rule — the whole line is left out when a cost has no figure');
var trk = { id: 't1', bill_number: 'T-1', vendor_name: 'Trucker', bill_date: '2026-09-25', total_amount: 250, record_status: 'active', bill_type: 'trucking', shipment_direction: 'outbound', release_number: '1002-901' };
var r = run('1002-901', [trk]);
var c = r.cells[0];
check('the trucking bill gives the transport half a profit ($300 charged − $250 bill = $50)', c.transport_profit === 50, c.transport_profit);
check('the goods cost has no figure (no supplier purchase linked) → goods profit unknown', c.goods_profit === null, c.goods_profit);
check('…so the WHOLE line is out of the profit: the known $50 transport half is NOT counted on its own any more', c.profit === 0 && c.transport_profit_counted === 0 && c.goods_profit_counted === 0, c);
check('…and it is counted as a sale line with no cost data, with all of its revenue ($1,000 + $300)', c.uncounted_lines === 1 && c.uncounted_revenue === 1300, [c.uncounted_lines, c.uncounted_revenue]);
check('the period total carries the count and the dollars for the screen', r.totals.uncounted_lines === 1 && r.totals.uncounted_revenue === 1300 && r.totals.profit === 0, r.totals);
var eng = fs.readFileSync(path.join(root, 'src/lib/profitability.js'), 'utf8');
var proj = fs.readFileSync(path.join(root, 'src/lib/profitability-inbound-project.js'), 'utf8');
check('the engine and the receipt-cost recalculation use the same whole-line rule', /var lineKnown = c\.goods_profit !== null && c\.transport_profit !== null;/.test(eng) && /c\.goods_profit_counted = lineKnown \? c\.goods_profit : 0;/.test(eng)
  && /cell\.goods_profit_counted = lineKnown \? cell\.goods_profit : 0;/.test(proj));

console.log('— D1: the screen says it and takes you there');
var ui = fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8');
check('a warning box shows "N sale line(s) · $X with no cost data — left out of the profit total"', /data-d1-no-cost="1"/.test(ui) && /with no cost data — left out of the profit total/.test(ui) && /tt\.uncounted_lines/.test(ui));
check('one click opens the invoice list showing only those sales', /Show these sales and fix them/.test(ui) && /setMissingOnly\(true\); setSearchQ\(''\); setView\('invoice'\)/.test(ui) && /if \(missingOnly && isInvoice\) \{ rows = rows\.filter\(function \(r0\) \{ return \(r0\.uncounted_lines \|\| 0\) > 0; \}\); \}/.test(ui));
check('…with a way back to all invoices', /Show all invoices/.test(ui));
check('the box is only for people who may see profit', /\{showProfit && \(tt\.uncounted_lines \|\| 0\) > 0 &&/.test(ui));

console.log('— D5: inbound actual where it exists, 2¢ default otherwise');
check('a Texas load with no receipt cost keeps the 2¢ / lb default (10,000 lb → $200) and says so', c.inbound_allowance === 200 && c.inbound_basis === 'default_2c' && r.inbound_basis_counts.default_2c === 1, [c.inbound_allowance, c.inbound_basis, r.inbound_basis_counts]);
check('…and says WHY it is on the default (receipt costs not read this time)', c.inbound_default_reason === 'actual receipt costs were not read this time' && r.cells.every(function (x) { return x.inbound_basis !== 'actual'; }), c.inbound_default_reason);
var rr = A.assembleProfitability({ date_from: '', date_to: '', windowDays: 90, warehouseOn: false, customerNames: {}, bills: [], billLines: [], warehouseRows: [], inboundCostContext: { source: 'nextrade-live', warehouseRows: [], proofs: [], calculated: [], bills: [] },
  invoices: [{ id: 'i1', invoice_number: 'HOU 7', accounting_customer_id: 'x', invoice_date: '2026-09-22', record_status: 'active', currency: 'USD', release_number: '1002-77' }],
  items: [{ id: 'l1', invoice_id: 'i1', description: 'Paper per LBs', quantity: 10000, unit_price: 0.1 }], nameUnits: [{ name_key: 'paper per lbs', unit: 'lb' }] });
var cr = rr.cells.filter(function (x) { return x.inbound_basis === 'default_2c'; })[0];
check('receipt costs read, but this load has no warehouse order with them → 2¢ default with that reason', cr && cr.inbound_allowance === 200 && /warehouse order/.test(cr.inbound_default_reason || ''), cr && [cr.inbound_allowance, cr.inbound_default_reason]);
check('a line the receipt check stopped gives the check’s reason in plain words', (function () { var src = fs.readFileSync(path.join(root, 'src/lib/profitability-assemble.js'), 'utf8'); return /no_reviewed_receipt_cost_mapping: 'no inbound trucking bill is linked \(reviewed\) to these pallets yet'/.test(src) && /c\.inbound_receipt_review && c\.inbound_receipt_review\.flags/.test(src); })());
check('each line on the screen says "actual receipt cost" or "2¢ default — why"', /data-d5-line-basis="actual"/.test(fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8')) && /'2¢ default' \+ \(c\.inbound_default_reason/.test(fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8')));
var rc = run('1001-55', []);
check('a 1001- load has no inbound (Max 8 Dec rule kept) and says "none"', rc.cells[0].inbound_allowance === 0 && rc.cells[0].inbound_basis === 'none' && rc.inbound_basis_counts.none === 1, [rc.cells[0].inbound_allowance, rc.inbound_basis_counts]);
var S = require(path.join(root, 'src/lib/profitability-inbound-report-server.js'));
(async function () {
  var off = await S.loadInboundReportContextSafe({}, { env: {} });
  check('switch off in Vercel → no receipt costs, no note, every line on the 2¢ default', off.context === null && off.note === null && off.switch_on === false, off);
  var failingDb = { from: function () { throw new Error('read failed'); } };
  var on = await S.loadInboundReportContextSafe(failingDb, { env: { PNL_INBOUND_RECEIPT_COSTS: 'yes' }, warehouseRows: [], warehouseSource: 'nextrade-live' });
  check('switch on but the read fails → the report is NOT stopped: no context, 2¢ default for all, a note saying why', on.context === null && on.switch_on === true && /2¢ \/ lb default/.test(on.note || ''), on);
  var route = fs.readFileSync(path.join(root, 'src/app/api/accounting/profitability/route.js'), 'utf8');
  var cash = fs.readFileSync(path.join(root, 'src/lib/profitability-cash-source.js'), 'utf8');
  check('the Profitability route uses the safe read and passes the note to the screen', /loadInboundReportContextSafe\(payrollFilteredDb\(db, payZD\)/.test(route) && /out\.inbound_note = inbSafe\.note/.test(route) && !/await loadInboundReportContext\(/.test(route));
  check('the Profitability & Cash Flow source keeps safe fallback; only explicit strict capture rejects it', /loadInboundReportContextSafe\(db, \{ \.\.\.loaded\.input, floor, strict \}\)/.test(cash) && /strict = false/.test(cash) && /if \(strict && inboundNote\) reject\(/.test(cash) && /result\.inbound_note = inboundNote/.test(cash));
  check('the screen shows how many lines are on the actual receipt cost vs the 2¢ default, and the note', /data-d5-inbound-basis="1"/.test(ui) && /data\.inbound_note/.test(ui));
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();
