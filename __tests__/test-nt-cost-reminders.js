// NT cost reminders (Max 4 Dec 2026). Presentation-only: no network, browser or database access.
// Every NexTrade order without a product cost names what is missing on each line, where to fix it, and has a
// button that goes there; the "Not counted" lists name the customer beside each release number.
require('sucrase/register');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { transform } = require('sucrase');

function load(rel) {
  const exportsObj = {};
  const code = transform(fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8'), { transforms: ['jsx', 'imports'] }).code;
  new Function('require', 'exports', code)(name => {
    if (name.endsWith('.module.css')) return new Proxy({}, { get: (_, key) => key });
    return require(name);
  }, exportsObj);
  return exportsObj;
}
const nt = load('src/components/ProfitabilityNexttradeCosts.jsx');
const format = value => Number.isFinite(value) ? '$' + (value / 100).toFixed(2) : 'Not available';
const base = { company: 'NextTrade', included: true, nextrade_invoice_id: 'nt1574', currency: 'USD', ref: '1001-1574',
  who: 'Bal Trading', date: '2026-06-24', month: '2026-06' };
const sale = (i, description, cents) => ({ ...base, id: 'sale' + i, sourceType: 'nexttrade_invoice_line', line_index: i, description, cents });
const cost = (i, extra) => ({ ...base, id: 'cost' + i, sourceType: 'nexttrade_product_cost', line_index: i, ...extra });
const rows = [
  sale(0, 'AFOT\n\nOBSOLETE PVC LEATHER', 1185660),
  cost(0, { cents: null, quantity: 5646, unit: 'yd', cost_unit: 'yd', product_code: 'AFOT', line_kind: 'product',
    reason: 'Product cost requires compatible source units; no length-to-weight conversion applied',
    nexttrade_mapping: { product_code: 'AFOT', unit: 'yd', group_id: 'g-obsolete', revision: 1 }, mapped_group_name: 'Obsolete Leather' }),
  sale(1, 'Rewinding to 60yd rolls', 24180),
  cost(1, { cents: 0, quantity: 2418, unit: null, line_kind: 'service', cost_evidence: { method: 'not_applicable' } }),
  sale(2, 'AFOAM\n\nAutomotive Foam back rolls', 127424),
  cost(2, { cents: null, quantity: 1448, unit: 'lb', cost_unit: 'lb', product_code: 'AFOAM', line_kind: 'product',
    reason: 'Explicit NextTrade product code and unit mapping is required', nexttrade_mapping: null }),
];
const opened = [];
const html = renderToStaticMarkup(React.createElement(nt.default, { rows, format, canBill: true, onOpen() {},
  onOpenCosts() {}, onOpenCostGroup: target => opened.push(target), costRange: { from: '2026-06-01', to: '2026-06-30' } }));

// 1. The section-level reminder names the order and the customer.
assert(html.includes('data-testid="nt-cost-missing-summary"'));
assert(html.includes('1 of 1 Nextrade orders have no product cost yet'));
assert(html.includes('1001-1574 / Bal Trading'));
// 2. Yards linked to a group with no rate: says which group, what to type, and the button goes to that group.
assert(html.includes('AFOT (yards) is linked to Obsolete Leather, but Obsolete Leather has no cost per yard yet'));
assert(html.includes('When no supplier bill gives a cost, use:') && html.includes('per yard (goods kept in yards)'));
assert(html.includes('Set the cost on Obsolete Leather'));
// 3. Unlinked code: says it is not linked and offers the link button.
assert(html.includes('AFOAM (pounds) is not linked to a KTC product yet.'));
assert(html.includes('Link AFOAM to a KTC product'));
// 4. Service line reads as a service, not as a $0.00 product cost, and never asks for a fix.
// (Max 4 Dec, typed line costs: the wording now says a cost can be entered — changed on purpose.)
assert(html.includes('Service, no cost entered'));
assert(!html.includes('Rewinding to 60yd rolls is not linked'));
// 5. The stored invoice copy is shown line by line.
assert(html.includes('Invoice copy stored in the Hub') && html.includes('5,646 yd') && html.includes('1,448 lb'));
// 6. Unknown cost still never turns sales into profit (unchanged rule).
assert(html.includes('Profit: Not available') && html.includes('Product cost needs linking. Sales are not treated as profit.'));

// 7. The fix helper itself.
const fix = nt.nexttradeCostFix(rows[1]);
assert.equal(fix.kind, 'rate'); assert.equal(fix.groupId, 'g-obsolete'); assert.equal(fix.unit, 'yd');
assert.equal(nt.nexttradeCostFix(rows[3]), null, 'service lines need no fix');
assert.equal(nt.nexttradeCostFix({ ...rows[1], cents: 1234 }), null, 'a costed line needs no fix');
assert.equal(nt.nexttradeCostFix(rows[5]).kind, 'link');
assert.equal(nt.nexttradeCostFix({ ...rows[5], reason: 'Supplier product quantity overallocated across selected invoices' }).kind, 'other');

// 8. Without the Set-up permission there is no dead button, only words.
const noSetup = renderToStaticMarkup(React.createElement(nt.default, { rows, format, onOpen() {}, onOpenCosts() {} }));
assert(!noSetup.includes('Set the cost on Obsolete Leather</button>') && noSetup.includes('Ask someone who can to set the cost on Obsolete Leather'));

// 9. A fully costed order shows no reminder at all.
const costed = rows.map(r => r.sourceType === 'nexttrade_product_cost' && r.cents === null ? { ...r, cents: 100000, reason: null } : r);
const okHtml = renderToStaticMarkup(React.createElement(nt.default, { rows: costed, format, onOpen() {}, onOpenCosts() {} }));
assert(!okHtml.includes('nt-cost-missing-summary') && !okHtml.includes('nt-cost-fix'));

// 10. Customer beside the release number in source lists ("Not counted").
const tabSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/ProfitabilityCashFlowTab.jsx'), 'utf8');
const helperSrc = tabSrc.slice(tabSrc.indexOf('const SALE_ROW_TYPES'), tabSrc.indexOf('// end release customers'));
assert(helperSrc.length > 100, 'release-customer helpers found');
const helpers = {};
new Function('exports', 'list', transform(helperSrc.replace(/export function/g, 'function') + '\nexports.releaseCustomerMap = releaseCustomerMap; exports.releaseCustomerWords = releaseCustomerWords;', { transforms: ['imports'] }).code)(helpers, v => Array.isArray(v) ? v : []);
const map = helpers.releaseCustomerMap([
  { sourceType: 'invoice_line', release: '1002-1157', who: 'MAA KIRPA' },
  { sourceType: 'nexttrade_product_cost', ref: '1001-1574', who: 'Bal Trading' },
  { sourceType: 'vendor_bill', release: '1002-1157', who: 'Some trucker' },
]);
assert.equal(helpers.releaseCustomerWords({ sourceType: 'vendor_bill', release: '1002-1157', who: 'Some trucker' }, map), ' / Customer: MAA KIRPA');
assert.equal(helpers.releaseCustomerWords({ sourceType: 'vendor_bill', release: '1001-1574, 1002-1157' }, map), ' / Customer: Bal Trading, MAA KIRPA');
assert.equal(helpers.releaseCustomerWords({ sourceType: 'vendor_bill', release: '1002-9999' }, map), ' / Customer not found for this release');
assert.equal(helpers.releaseCustomerWords({ sourceType: 'invoice_line', release: '1002-1157', who: 'MAA KIRPA' }, map), ' / Customer: MAA KIRPA');
assert.equal(helpers.releaseCustomerWords({ sourceType: 'vendor_bill' }, map), '');
assert(tabSrc.includes('Release / order: {row.release}{releaseCustomerWords(row, releaseCustomers)}'));
assert(tabSrc.includes('onOpenCosts={canReviewNextradeCosts ? openNextradeCosts : undefined} onOpenCostGroup={onOpenCostGroup}'));
assert(tabSrc.includes('data-testid="nt-cost-reminder"') && tabSrc.includes('missingNextradeCostOrders'));

// 11. Server rows carry the linked group (display only).
const flowSrc = fs.readFileSync(path.resolve(__dirname, '../src/lib/profitability-cash-flow.js'), 'utf8');
assert(flowSrc.includes('mapped_group_name: matching ? cost.mapped_group_name || null : null'));
const { buildNexttradeProductCosts } = require('../src/lib/profitability-cash-source');
const records = buildNexttradeProductCosts([{ id: 'i1', company_id: 'NEXTRADE_BOOKS', source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21',
  invoice_number: '1001-1574', invoice_date: '2026-06-24', customer: 'Bal Trading', currency: 'USD', included: true, status: 'POSTED',
  subtotal: 11856.6, tax: 0, total: 11856.6, revision: 1,
  line_items: [{ id: 'l0', description: 'AFOT\n\nOBSOLETE PVC LEATHER', product_code: 'AFOT', line_kind: 'product', quantity: 5646, unit: 'yd', unit_price: 2.1, amount: 11856.6, position: 1 }] }],
  { bills: [], billLines: [], groups: [{ id: 'g-obsolete', display_name: 'Obsolete Leather', active: true, created_at: '2026-11-16' }], groupNames: [], nameUnits: [], groupCosts: [] },
  [], { nexttradeMappings: [{ product_code: 'AFOT', unit: 'yd', group_id: 'g-obsolete', revision: 1 }] });
assert.equal(records[0].mapped_group_name, 'Obsolete Leather');
assert.equal(records[0].cost_cents, null, 'no per-yard rate: still no cost (nothing guessed)');
const withRate = buildNexttradeProductCosts([{ id: 'i1', company_id: 'NEXTRADE_BOOKS', source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21',
  invoice_number: '1001-1574', invoice_date: '2026-06-24', customer: 'Bal Trading', currency: 'USD', included: true, status: 'POSTED',
  subtotal: 11856.6, tax: 0, total: 11856.6, revision: 1,
  line_items: [{ id: 'l0', description: 'AFOT\n\nOBSOLETE PVC LEATHER', product_code: 'AFOT', line_kind: 'product', quantity: 5646, unit: 'yd', unit_price: 2.1, amount: 11856.6, position: 1 }] }],
  { bills: [], billLines: [], groups: [{ id: 'g-obsolete', display_name: 'Obsolete Leather', active: true, created_at: '2026-11-16' }], groupNames: [], nameUnits: [],
    groupCosts: [{ group_id: 'g-obsolete', cost_per_lb: 1.5, cost_unit: 'sold_unit' }] },
  [], { nexttradeMappings: [{ product_code: 'AFOT', unit: 'yd', group_id: 'g-obsolete', revision: 1 }] });
assert.equal(withRate[0].cost_cents, 846900, 'a per-yard rate on the KTC group costs the yards line: 5,646 x $1.50');
console.log('PASS NT cost reminders: named orders, per-line fix steps + buttons, service lines, stored invoice copy, customer beside release, linked group on rows');
