// NT exact cost matching — NexTrade exact cost matching. Synthetic, read-only: no network, database, browser or file writes.
const assert = require('node:assert/strict');
require('sucrase/register');
require.extensions['.css'] = module => { module.exports = new Proxy({}, { get: (_, key) => String(key) }); };
// The screen imports the bill viewer, whose browser client needs an address at load time; nothing is ever called.
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://synthetic.invalid';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'synthetic';
const X = require('../src/lib/nextrade-exact-cost');
const { buildNexttradeProductCosts } = require('../src/lib/profitability-cash-source');
const { buildProfitabilityCashFlow: build } = require('../src/lib/profitability-cash-flow');
const { orderStatus, candidateForRanking } = require('../src/components/NextradeCostMatchPanel');
let passed = 0;
function test(name, run) { run(); passed++; console.log('PASS ' + name); }

const INV = '11111111-1111-4111-8111-111111111111';
const invoice = (extra = {}, line = {}) => ({ id: INV, source_key: 'wave:1', source_hash: 'h1', revision: 1,
  company_id: 'NEXTRADE_BOOKS', source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21',
  invoice_number: '1001-1581', invoice_date: '2026-06-10', customer: 'VINYL TRENDS', currency: 'USD', status: 'POSTED',
  included: true, subtotal: 1450.88, tax: 0, total: 1450.88,
  line_items: [{ id: 'nt-evidence:e1:1', position: 1, line_kind: 'product', product_code: 'ARPC', description: 'ARPC',
    quantity: '9068', unit: 'lb', unit_price: '0.16', amount: 1450.88, ...line }], ...extra });
const bills = () => [
  { id: 'b1', bill_number: '14353', vendor_name: 'NexPac Corporation', bill_date: '2026-06-08', record_status: 'active', release_number: null, bill_type: 'supplier' },
  { id: 'b2', bill_number: '14354', vendor_name: 'NexPac Corporation', bill_date: '2026-06-08', record_status: 'active', release_number: null, bill_type: 'supplier' },
  { id: 'bt', bill_number: '14280', vendor_name: 'NexPac Corporation', bill_date: '2026-06-04', record_status: 'active', release_number: null, bill_type: 'supplier' },
  { id: 'brel', bill_number: '14481', vendor_name: 'NexPac Corporation', bill_date: '2026-06-02', record_status: 'active', release_number: '1001-1567', bill_type: 'supplier' },
];
const billLines = () => [
  { id: 'l1', bill_id: 'b1', line_kind: 'item', description: 'Cambridge PVC (LBS)', qty: 6000, unit: 'LBS', amount: 600, cost_amount: null },
  { id: 'l2', bill_id: 'b2', line_kind: 'item', description: 'Cambridge PVC (LBS)', qty: 5000, unit: 'LBS', amount: 333.33, cost_amount: null },
  { id: 'lt', bill_id: 'bt', line_kind: 'item', description: 'Texas Paper (LBS)', qty: 13192.5, unit: 'LBS', amount: 659.63, cost_amount: null },
  { id: 'ly', bill_id: 'b1', line_kind: 'item', description: 'Cambridge Obsoletes (YDS)', qty: 10000, unit: 'YDS', amount: 12500, cost_amount: null },
  { id: 'lrel', bill_id: 'brel', line_kind: 'item', description: 'Cambridge PVC (LBS)', qty: 1000, unit: 'LBS', amount: 100, cost_amount: null },
  { id: 'lu', bill_id: 'b2', line_kind: 'item', description: 'Roll goods (LBS)', qty: 1000, unit: 'LBS', amount: 100, cost_amount: null },
  { id: 'lrelu', bill_id: 'brel', line_kind: 'item', description: 'Roll goods (LBS)', qty: 500, unit: 'LBS', amount: 50, cost_amount: null },
];
const input = () => ({ groups: [], groupNames: [], nameUnits: [], bills: bills(), billLines: billLines() });
const reviews = new Map([['b1', 'validated'], ['b2', 'pending'], ['bt', 'validated'], ['brel', 'validated']]);
const m = (id, bill_line_id, quantity, extra = {}) => ({ id, nextrade_invoice_id: INV, invoice_source_hash: 'h1', line_position: 1,
  product_code: 'ARPC', unit: 'lb', bill_id: billLines().find(l => l.id === bill_line_id).bill_id, bill_line_id, quantity, state: 'active', ...extra });
const cost = (matches, inv = invoice(), opts = {}) => buildNexttradeProductCosts([inv], input(), [], { billReviews: reviews, exactMatches: matches, ...opts })[0];

test('origin from release and from bill words', () => {
  assert.equal(X.releaseOrigin('1001-1581'), 'CANADA');
  assert.equal(X.releaseOrigin('1002-1152'), 'HOUSTON');
  assert.equal(X.releaseOrigin('NT-9'), null);
  assert.equal(X.billLineOrigin('Cambridge Seconds (LBS)'), 'CANADA');
  assert.equal(X.billLineOrigin('Decking (CAM)'), 'CANADA');
  assert.equal(X.billLineOrigin('Release Paper (TEX) - Inventory'), 'HOUSTON');
  assert.equal(X.billLineOrigin('Obsolete Roll Goods'), null);
});

test('apportion keeps a fully used bill line exact to the cent', () => {
  const parts = X.apportionBillLine(33333, 3, [{ id: 'a', quantity: 1 }, { id: 'b', quantity: 1 }, { id: 'c', quantity: 1 }]);
  assert.equal([...parts.values()].reduce((a, b) => a + b, 0), 33333);
  const half = X.apportionBillLine(1001, 2, [{ id: 'a', quantity: 1 }]);
  assert.ok([500, 501].includes(half.get('a')));
});

test('a fully matched line costs exactly its bill lines (two bills)', () => {
  const r = cost([m('m1', 'l1', 6000), m('m2', 'l2', 3068)]);
  assert.equal(r.reason, null);
  // 6000 of 6000 lb x $600 = 60000c ; 3068 of 5000 lb x $333.33 = 20452.3... -> 20452c
  assert.equal(r.cost_cents, 60000 + Math.round(33333 * 3068 / 5000));
  assert.equal(r.cost_evidence.method, 'exact_match');
  assert.equal(r.cost_evidence.estimate, false);
  assert.equal(r.allocations.length, 2);
  assert.deepEqual(r.allocations.map(a => a.bill_line_id), ['l1', 'l2']);
  assert.equal(r.cost_evidence.bills.find(b => b.bill_id === 'b2').review_status, 'pending');
});

test('partly matched with no estimate for the rest: known subtotal kept, total unknown (never a part cost)', () => {
  const r = cost([m('m1', 'l1', 5000)]);
  assert.equal(r.cost_cents, null);
  assert.match(r.reason, /5000 of 9068 lb matched exactly \(500\.00\); the other 4068 lb have no cost yet/);
  assert.equal(r.exact_known_cost_cents, 50000);
  assert.deepEqual(r.allocations, []);
});

test('partly matched with a reliable estimate: exact part + estimate for the rest, labelled estimate', () => {
  const typed = [{ id: 't1', product_key: 'ARPC', unit: 'lb', currency: 'USD', cost_per_unit: 0.1, effective_from: '2026-01-01' }];
  const r = buildNexttradeProductCosts([invoice()], input(), typed, { billReviews: reviews, exactMatches: [m('m1', 'l1', 6000)] })[0];
  assert.equal(r.reason, null, r.reason);
  const rest = Math.round(90680 * 3068 / 9068);
  assert.equal(r.cost_cents, 60000 + rest);
  assert.equal(r.cost_evidence.method, 'exact_match_partial');
  assert.equal(r.cost_evidence.estimate, true);
  assert.equal(r.cost_evidence.estimated_cents, rest);
  assert.equal(r.cost_evidence.estimate_method, 'typed_effective_cost');
  assert.deepEqual(r.allocations.filter(a => a.bill_line_id).map(a => a.bill_line_id), ['l1']);
});

test('a bill line any KTC order already uses (same release or purchase average) needs review, never a second use', () => {
  for (const cost_method of ['release', 'purchase_average']) {
    const ktcCells = [{ cost_method, cost_sources: [{ bill_id: 'b1', description: 'Cambridge PVC (LBS)' }] }];
    const r = cost([m('m1', 'l1', 6000), m('m2', 'l2', 3068)], invoice(), { ktcCells });
    assert.equal(r.cost_cents, null, cost_method);
    assert.match(r.reason, /also used by a KTC order/);
  }
  const other = cost([m('m1', 'l1', 6000), m('m2', 'l2', 3068)], invoice(), { ktcCells: [{ cost_method: 'purchase_average', cost_sources: [{ bill_id: 'zz', description: 'Cambridge PVC (LBS)' }] }] });
  assert.notEqual(other.cost_cents, null);
});

test('a bill line that changed what it is goes back for review; a changed amount is re-read', () => {
  const snap = { bill_line_qty: 6000, bill_line_cost: 600, bill_line_unit: 'lb', bill_line_description: 'Cambridge PVC (LBS)' };
  const changed = cost([m('m1', 'l1', 6000, { ...snap, bill_line_qty: 5999 }), m('m2', 'l2', 3068)]);
  assert.equal(changed.cost_cents, null);
  assert.match(changed.reason, /changed \(quantity, unit or wording\)/);
  const repriced = cost([m('m1', 'l1', 6000, { ...snap, bill_line_cost: 590 }), m('m2', 'l2', 3068)]);
  assert.equal(repriced.reason, null);
  assert.equal(repriced.allocations[0].allocated_cents, 60000);
  assert.match(repriced.cost_evidence.notes[0], /amount changed/);
  const sold = cost([m('m1', 'l1', 6000, { sold_quantity: 9000 }), m('m2', 'l2', 3068)]);
  assert.match(sold.reason, /quantity sold on this invoice line changed/);
});

test('the warehouse must be proven: unknown wording only on a bill tied to this release', () => {
  assert.match(cost([m('m1', 'lu', 1000), m('m2', 'l1', 6000), m('m3', 'l2', 2068)]).reason, /cannot be confirmed/);
  const inv = invoice({ invoice_number: '1001-1567', subtotal: 50, total: 50 }, { quantity: '500', amount: 50 });
  const r = buildNexttradeProductCosts([inv], input(), [], { billReviews: reviews, exactMatches: [m('m1', 'lrelu', 500)] })[0];
  assert.equal(r.reason, null, r.reason);
  assert.equal(r.cost_cents, 5000);
  const nowhere = invoice({ invoice_number: 'NT-77' });
  assert.match(buildNexttradeProductCosts([nowhere], input(), [], { billReviews: reviews, exactMatches: [m('m1', 'l1', 6000), m('m2', 'l2', 3068)] })[0].reason, /does not say which warehouse/);
});

test('over matched is refused', () => {
  const r = cost([m('m1', 'l1', 6000), m('m2', 'l2', 5000)]);
  assert.equal(r.cost_cents, null);
  assert.match(r.reason, /only 9068 lb sold/);
});

test('a bill line used beyond what it holds (across orders) is refused', () => {
  const other = m('mx', 'l1', 1, { nextrade_invoice_id: '22222222-2222-4222-8222-222222222222' });
  const r = cost([m('m1', 'l1', 6000), m('m2', 'l2', 3068), other]);
  assert.equal(r.cost_cents, null);
  assert.match(r.reason, /more than it holds/);
});

test('wrong warehouse, wrong release, wrong unit refused', () => {
  assert.match(cost([m('m1', 'lt', 9068)]).reason, /Different warehouse/);
  assert.match(cost([m('m1', 'lrel', 1000), m('m2', 'l1', 6000), m('m3', 'l2', 2068)]).reason, /belongs to release 1001-1567/);
  assert.match(cost([m('m1', 'ly', 9068, { unit: 'yd' })]).reason, /different unit/);
});

test('invoice changed after matching = review, no cost', () => {
  const r = cost([m('m1', 'l1', 6000), m('m2', 'l2', 3068)], invoice({ source_hash: 'h2' }));
  assert.equal(r.cost_cents, null);
  assert.match(r.reason, /changed in Wave/);
});

test('removed matches are ignored; no match falls back to the old rules', () => {
  const r = cost([m('m1', 'l1', 6000, { state: 'removed' })]);
  assert.notEqual(r.cost_evidence?.method, 'exact_match');
  assert.ok(r.reason);
});

test('exact match wins over a mapping', () => {
  const r = cost([m('m1', 'l1', 6000), m('m2', 'l2', 3068)], invoice(), { nexttradeMappings: [{ product_code: 'ARPC', unit: 'lb', group_id: 'g', revision: 1 }] });
  assert.equal(r.cost_evidence.method, 'exact_match');
});

test('a disputed bill makes the match unusable', () => {
  const inp = input(); inp.bills[0].disputed = true;
  const r = buildNexttradeProductCosts([invoice()], inp, [], { billReviews: reviews, exactMatches: [m('m1', 'l1', 6000), m('m2', 'l2', 3068)] })[0];
  assert.equal(r.cost_cents, null);
  assert.match(r.reason, /disputed/);
});

test('yards match yards, never converted', () => {
  const inv = invoice({ subtotal: 11823, total: 11823 }, { product_code: 'AFOC', description: 'AFOC', quantity: '5630', unit: 'yard', amount: 11823 });
  const r = buildNexttradeProductCosts([inv], input(), [], { billReviews: reviews,
    exactMatches: [m('m1', 'ly', 5630, { unit: 'yd', product_code: 'AFOC' })] })[0];
  assert.equal(r.reason, null);
  assert.equal(r.cost_cents, Math.round(1250000 * 5630 / 10000));
});

test('ranking: usable lines only, preferred first, before-sale first', () => {
  const c = billLines().map(l => ({ bill: { ...bills().find(b => b.id === l.bill_id) }, line: l, left_qty: l.qty, name_key: l.description.toLowerCase() }));
  const sale = { unit: 'lb', quantity: 9068, currency: 'USD', release: '1001-1581', invoice_date: '2026-06-10' };
  const ranked = X.rankCandidates(sale, c, { preferred: ['cambridge pvc (lbs)'] });
  assert.deepEqual(ranked.map(x => x.line.id), ['l1', 'l2']); // Texas, yards and the other release are left out
  const full = X.rankCandidates(sale, c.map(x => x.line.id === 'l1' ? { ...x, left_qty: 0 } : x));
  assert.deepEqual(full.map(x => x.line.id), ['l2']);
});

test('the Profitability report shows the exact cost once, as a bill amount (not an estimate)', () => {
  const matches = [m('m1', 'l1', 6000), m('m2', 'l2', 3068)];
  const records = buildNexttradeProductCosts([invoice()], input(), [], { billReviews: reviews, exactMatches: matches });
  const report = build({ profitability: { cells: [], reviewed_costs_only: true, cost_review_available: true, nexttrade_product_costs: records },
    periods: [{ from: '2026-06-01', to: '2026-06-30', stats: { raw_bank_transactions: [], raw_bills: [], bill_payment_links: [],
      nexttrade_invoices_available: true, nexttrade_invoice_sources: [invoice()], nexttrade_expense_sources: [] } }] },
    { from: '2026-06-01', to: '2026-06-30', includeNexttradeSales: true, includeNexttrade: true });
  const costRows = report.profitability.rows.filter(r => r.sourceType === 'nexttrade_product_cost');
  assert.equal(costRows.length, 1);
  assert.equal(costRows[0].cents, records[0].cost_cents);
  assert.equal(costRows[0].costing_basis, 'exact_match');
  assert.equal(costRows[0].estimated_cents, 0);
  assert.equal(costRows[0].order_profit_cents, 145088 - records[0].cost_cents);
});

test('screen helpers: order status and candidate shape', () => {
  assert.equal(orderStatus({ evidence: true, lines: [{ status: 'matched' }, { status: 'service' }] }), 'matched');
  assert.equal(orderStatus({ evidence: true, lines: [{ status: 'part_matched' }] }), 'part_matched');
  assert.equal(orderStatus({ evidence: true, lines: [{ status: 'not_matched' }] }), 'not_matched');
  assert.equal(orderStatus({ evidence: false, lines: [] }), 'no_evidence');
  const shaped = candidateForRanking({ bill_line_id: 'l1', bill_id: 'b1', qty: 10, cost_cents: 100, unit: 'lb', description: 'Cambridge PVC (LBS)', left_qty: 10, currency: 'USD' });
  assert.equal(X.matchRefusal({ sale: { unit: 'lb', currency: 'USD', release: '1001-1' }, bill: shaped.bill, line: shaped.line, leftQty: 10 }), null);
});

console.log(passed + ' passed');
