// Focused real-component render/callback checks. No network, credentials or live writes.
// Run: node scripts/test-profitability-rtm-wire-render.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const babel = require('next/dist/compiled/babel/core');
const parser = require('@babel/parser');
const { FileText, Pencil } = require('lucide-react');
const root = path.resolve(__dirname, '..');
function declarations(file) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const nodes = [];
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type) nodes.push(node);
    Object.values(node).forEach(value => {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value.type === 'string') visit(value);
    });
  }
  visit(parser.parse(source, { sourceType: 'module', plugins: ['jsx'] }));
  return { source, nodes, code: name => {
    const node = nodes.find(node => node.type === 'FunctionDeclaration' && node.id.name === name);
    assert(node, `${name} exists in the real component`);
    return source.slice(node.start, node.end);
  } };
}
const parent = declarations('src/components/ProfitabilityCashFlowTab.jsx');
const expense = declarations('src/components/ProfitabilityExpenseSelection.jsx');
const transform = source => babel.transformSync(source, { babelrc: false, configFile: false,
  presets: [require('next/dist/compiled/babel/preset-react')],
  plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
const labels = {};
new Function('exports', transform(fs.readFileSync(path.join(root, 'src/lib/profitability-cash-drilldown.js'), 'utf8')))(labels);
const code = ['formatCents', 'words', 'list', 'SourceRows', 'WireReconciliation'].map(parent.code)
  .concat(['reviewSourceAmounts', 'reviewTreatment'].map(expense.code)).join('\n');
const ui = new Function('React', 'styles', 'sourceLabel', 'FileText', 'Pencil',
  transform(code) + '\nreturn { SourceRows, WireReconciliation };')(React, {}, labels.sourceLabel, FileText, Pencil);
const pending = {
  id: 'wire-a:approved:link-a', sourceId: 'link-a', sourceType: 'wire_approved_bill',
  bill_id: 'bill-pending', ref: 'PENDING-1', who: 'Supplier A', company: 'KTC',
  date: '2026-11-05', bill_date: '2026-11-04', currency: 'USD', category: 'inbound_allowance',
  cents: 45000, signed_cents: null, included: false, status: 'approved_payment_pending',
  request_label: 'Request A', approved_at: '2026-11-06T12:00:00Z',
  reason: 'Bill linked by two signatures. Payment is pending.', reduces_professional_fees: false,
  bill_total_cents: 60000, cost_overlap_cents: 30000, provisional_overlap_reduction_cents: 30000,
  validated_fee_reduction_cents: 0, funding_not_represented_cents: 15000, bill_unfunded_cents: 15000,
  cost_coverage_status: 'partial', cost_coverage: [{ id: 'cost-a', bill_id: 'bill-pending',
    component_id: 'invoice-a:line-a:inbound_allowance', represented_cents: 30000,
    component: 'inbound_allowance', invoice_id: 'invoice-a', ref: 'INV-RTM-184', who: 'Eastern Materials', release: '1001-267',
    date: '2026-10-01', outside_period: true, report_excluded: true },
  { id: 'unrelated-cost', bill_id: 'unrelated-bill', component_id: 'UNRELATED', represented_cents: 99900 }],
};
const validated = { ...pending, id: 'wire-a:allocation:payment-b', sourceId: 'payment-b',
  sourceType: 'wire_allocation', bill_id: 'bill-validated', ref: 'VALIDATED-2',
  status: 'allocation', reason: 'Explains parent wire; not another bank withdrawal',
  request_label: null, approved_at: null, paid_date: '2026-11-07', cents: 20000, signed_cents: -20000,
  bill_total_cents: 20000, cost_overlap_cents: 20000, provisional_overlap_reduction_cents: 0,
  validated_fee_reduction_cents: 20000, funding_not_represented_cents: 0, bill_unfunded_cents: 0,
  reduces_professional_fees: true, cost_coverage_status: 'covered', cost_coverage: [],
};
const wire = { id: 'wire-a', party: 'RTM', date: '2026-11-05', currency: 'USD', valid: true,
  sent_cents: 100000, allocated_cents: 20000, approved_pending_cents: 45000,
  fee_cents: 1000, refunded_cents: 5000, cost_overlap_cents: 50000,
  provisional_overlap_reduction_cents: 30000, validated_fee_reduction_cents: 20000,
  provisional_fee_cents: 44000, funding_balance_cents: 29000, uncategorized_cents: 29000,
  rows: [pending, validated, { id: 'wire-a:unresolved', sourceType: 'wire_remainder',
    currency: 'USD', cents: 29000, signed_cents: -29000, status: 'provisional_fee', included: false }],
};
const sourceProps = { canBill: true, canInvoice: true, onOpen() {}, onOpenWire() {} };
const render = (wireGroups, props = {}) => renderToStaticMarkup(React.createElement(ui.WireReconciliation,
  { wireGroups, sourceProps: { ...sourceProps, ...props } }));
const before = JSON.stringify(wire);
const html = render([wire]);
for (const [label, amount] of [
  ['Original KTC transfer', '$1,000.00'], ['Represented cost within funding', '$500.00'],
  ['Deduction for bills awaiting validation', '$300.00'], ['Reduction from validated linked bills', '$200.00'],
  ['Remaining provisional Professional Fees', '$440.00'], ['Posted bill payments', '$200.00'],
  ['Two signatures, payment pending', '$450.00'],
  ['Funding difference after payments, approvals, fees and returns', '$290.00'],
]) assert(html.includes(`<dt>${label}</dt><dd>${amount}`), label);
for (const text of ['Full bill $600.00', 'PENDING-1', 'VALIDATED-2',
  'Pending-validation deduction: $300.00', 'Validated deduction: $200.00',
  'Funding not represented by costs: $150.00', 'Bill unfunded portion: $150.00',
  'Bill unfunded portion: $0.00', 'Cost coverage: partial', 'Cost coverage: covered',
  'Validation: no eligible validated bill link', 'Validation: active, validated, undisputed bill link',
  'Recorded payment date 2026-11-07', 'Two signatures; payment pending. Signatures do not prove bank settlement.',
  'Unallocated cash; not the provisional fee total', 'not an extra deduction',
  'Outside this period', 'Excluded by saved report selection', 'cost-a',
  'Inbound allowance / INV-RTM-184 (Eastern Materials) / Release 1001-267: $300.00',
  'Open invoice evidence: INV-RTM-184',
  'Open bill evidence: bill-pending', 'Open bill evidence: bill-validated', 'id="profitability-wire-wire-a"']) {
  assert(html.includes(text), text);
}
assert(!html.includes('UNRELATED') && !html.includes('unrelated-cost') && !html.includes('unrelated-bill'));
assert(!html.includes('funding stays in Professional Fees until'));
assert.equal(JSON.stringify(wire), before, 'Presentation never mutates engine metadata');
const stockMarkup = render([{ ...wire, inventory_funding_cents: 15000, provisional_fee_cents: 29000,
  rows: [{ ...pending, bill_validation_status: 'pending', inventory_funding_cents: 15000,
    funding_unexplained_cents: 0, inventory_funding_sources: [{ id: 'stock-source', remaining_cents: 15000,
      source_quantity: 500, unit: 'lb', status: 'source_quantity_remaining' }] }] }]);
assert(stockMarkup.includes('<dt>Goods funding outside sold costs</dt><dd>$150.00'));
assert(stockMarkup.includes('not an expense or fee'));
assert(stockMarkup.includes('Remaining source purchase cost: $150.00 from 500 lb purchased'));
assert(stockMarkup.includes('Unvalidated - blocked for new payable wires.'));
assert(stockMarkup.includes('Linked funding still unexplained: $0.00'));
const classifiedGoods = render([{ ...wire, rows: [{ ...pending, inventory_funding_cents: 15000,
  inventory_funding_sources: [{ id: 'purpose-only', status: 'goods_classification_review' }] }] }]);
assert(classifiedGoods.includes('physical stock still needs reconciliation'));
const validatedPending = render([{ ...wire, rows: [{ ...pending, reduces_professional_fees: true,
  provisional_overlap_reduction_cents: 0, validated_fee_reduction_cents: 30000 }] }]);
assert(validatedPending.includes('Validation: active, validated, undisputed bill link'));
assert(validatedPending.includes('Two signatures; payment pending.'));
assert(!validatedPending.includes('Posted payment allocation; bank settlement'));
const paidUnvalidated = render([{ ...wire, rows: [{ ...validated, reduces_professional_fees: false,
  provisional_overlap_reduction_cents: 20000, validated_fee_reduction_cents: 0 }] }]);
assert(paidUnvalidated.includes('Validation: no eligible validated bill link'));
assert(paidUnvalidated.includes('Posted payment allocation; bank settlement is separate evidence.'));
assert(paidUnvalidated.includes('Pending-validation deduction: $200.00'));
assert(!paidUnvalidated.includes('Two signatures; payment pending.'));

// Supplied metadata is authoritative, even when it is deliberately non-reconciling.
const supplied = render([{ ...wire, provisional_fee_cents: 12345, cost_overlap_cents: 9876 }]);
assert(supplied.includes('<dt>Remaining provisional Professional Fees</dt><dd>$123.45'));
assert(supplied.includes('<dt>Represented cost within funding</dt><dd>$98.76'));
const missing = { ...wire, valid: false, provisional_fee_cents: null, cost_overlap_cents: undefined,
  provisional_overlap_reduction_cents: undefined, validated_fee_reduction_cents: undefined, rows: [] };
const incomplete = render([missing]);
assert(incomplete.includes('<dt>Remaining provisional Professional Fees</dt><dd>Not available'));
assert(incomplete.includes('<dt>Deduction for bills awaiting validation</dt><dd>Not supplied / restricted'));
assert(incomplete.includes('Incomplete or conflicting allocation evidence'));
assert(incomplete.includes('Unreconciled allocation evidence'));
assert(!incomplete.includes('<dt>Remaining provisional Professional Fees</dt><dd>$0.00'));
assert(render([{ ...wire, provisional_fee_cents: 0 }])
  .includes('<dt>Remaining provisional Professional Fees</dt><dd>$0.00'));
assert(render([{ ...missing, funding_balance_cents: -500 }])
  .includes('<dt>Funding difference after payments, approvals, fees and returns</dt><dd>-$5.00'));
assert(render([{ ...wire, rows: [{ ...pending, cost_coverage_status: 'conflict', bill_unfunded_cents: null }] }])
  .includes('Bill unfunded portion: Not available'));
assert(render([{ ...wire, rows: [{ ...pending, cost_coverage_status: 'not_supplied', cost_overlap_cents: undefined }] }])
  .includes('Represented cost within funding: Not supplied / restricted'));
assert(!render([wire], { canBill: false }).includes('Open bill evidence:'));
assert(!render([wire], { canInvoice: false }).includes('Open invoice evidence:'));
assert(!render([{ ...wire, rows: [{ ...pending, currency: 'CAD' }] }]).includes('Open bill evidence:'));
assert(!render([{ ...wire, rows: [{ ...pending, currency: 'CAD' }] }]).includes('Open invoice evidence:'));
const expenseCoverage = render([{ ...wire, rows: [{ ...pending, cost_coverage: [{ id: 'expense-cost', bill_id: pending.bill_id,
  component_id: 'expense:bill-pending', component: 'rent', ref: 'BILL-RENT-9', who: 'Fixture landlord', represented_cents: 30000 }] }] }]);
assert(expenseCoverage.includes('Rent / BILL-RENT-9 (Fixture landlord): $300.00'));
assert(!expenseCoverage.includes('Open invoice evidence:'));
const legacyCoverage = render([{ ...wire, rows: [{ ...pending, cost_coverage: [{ id: 'legacy-cost', bill_id: pending.bill_id,
  component_id: 'legacy-component', represented_cents: 30000 }] }] }]);
assert(legacyCoverage.includes('Represented cost / Reference not supplied: $300.00'));
assert(legacyCoverage.includes('<summary>Source details</summary><small>Component: legacy-component</small><small>Source identity: legacy-cost</small>'));
const restricted = render([{ ...wire, rows: [{ ...pending, status: 'restricted' }] }]);
for (const text of ['Open bill evidence:', 'Open invoice evidence:', 'Represented cost evidence', 'Pending-validation deduction:', 'cost-a']) {
  assert(!restricted.includes(text), 'Restricted row omits ' + text);
}
const legacy = render([{ id: 'wire-old', currency: 'USD', sent_cents: 10000, allocated_cents: 0,
  fee_cents: 0, uncategorized_cents: 10000, rows: [] }]);
assert(legacy.includes('<dt>Uncategorized funding</dt><dd>$100.00'));
assert(!legacy.includes('Remaining provisional Professional Fees'));
assert(render([]).includes('No wire explanations returned.'));
// Max 4 Dec: the top line shows the original amount and what is still left to allocate.
assert(html.includes('<span>Original $1,000.00</span>') && html.includes('<span>Remaining to allocate $290.00</span>'), 'Wire top line shows original and remaining');
assert(legacy.includes('<span>Remaining to allocate $100.00</span>'), 'Legacy wire top line shows remaining');
assert(render([{ ...wire, uncategorized_cents: null }]).includes('<span>Remaining to allocate: not confirmed</span>'), 'Unknown remainder is never shown as zero');

function elements(node) {
  if (!node || typeof node !== 'object') return [];
  return [node, ...React.Children.toArray(node.props?.children).flatMap(elements)];
}
let opened = null, openedWire = null;
const explanation = { ...pending, sourceType: 'rtm_payment_explanation', wire_id: wire.id,
  report_excluded: true, report_selected: false, report_contribution_cents: 0 };
const rowProps = { rows: [explanation], context: 'profitability', ...sourceProps,
  expenseEvidence: () => [], onOpen: row => { opened = row; }, onOpenWire: id => { openedWire = id; } };
const review = renderToStaticMarkup(React.createElement(ui.SourceRows, rowProps));
assert(review.includes('Wire reconciliation; not an additional expense'));
assert(!review.includes('Linked bill leaves Professional Fees in place'));
assert(review.includes('Pending-validation deduction: $300.00'));
const buttons = elements(ui.SourceRows(rowProps)).filter(node => node.type === 'button');
buttons.find(node => node.props.title === 'Open invoice evidence: INV-RTM-184').props.onClick();
assert.deepEqual(opened, { invoice_id: 'invoice-a', ref: 'INV-RTM-184', who: 'Eastern Materials', currency: 'USD' });
assert(!Object.hasOwn(opened, 'bill_id') && !Object.hasOwn(opened, 'bill_ids'), 'Invoice evidence never inherits bill targets');
buttons.find(node => node.props.title === 'Open bill evidence: bill-pending').props.onClick();
assert.equal(opened.bill_id, pending.bill_id);
assert.equal(opened.ref, pending.ref);
assert.equal(opened.report_excluded, true, 'Saved selection is preserved by navigation');
buttons.find(node => React.Children.toArray(node.props.children).includes('RTM wire')).props.onClick();
assert.equal(openedWire, wire.id);
const denied = elements(ui.SourceRows({ ...rowProps, rows: [{ ...explanation, status: 'restricted' }] }));
assert(!denied.some(node => node.type === 'button'), 'Restricted rows expose neither bill nor wire destinations');

let billTarget = null;
function sourceOpener(canBill) {
  return new Function('canInvoice', 'canBill', 'onOpenBill', 'openedFeeBill', 'setPeek',
    parent.code('openSource') + '\nreturn openSource;')(false, canBill, target => { billTarget = target; },
    { current: null }, () => {});
}
sourceOpener(true)(opened);
assert.equal(billTarget.id, pending.bill_id);
assert.equal(billTarget.bill_number, pending.ref);
billTarget = null;
sourceOpener(false)(opened);
sourceOpener(true)({ ...opened, status: 'restricted' });
assert.equal(billTarget, null, 'Existing bill destination enforces permission and restricted-row guards');

const scrolls = [], focuses = [];
const destination = { open: false, scrollIntoView: options => scrolls.push(options),
  querySelector: selector => { assert.equal(selector, 'summary'); return { focus: options => focuses.push(options) }; } };
const openWire = new Function('document', parent.code('openWire') + '\nreturn openWire;')({
  getElementById: id => id === 'profitability-wire-wire-a' ? destination : null,
});
openWire('wire-a');
assert.equal(destination.open, true);
assert.deepEqual(scrolls, [{ block: 'start' }]);
assert.deepEqual(focuses, [{ preventScroll: true }]);
openWire('missing-wire');
const mount = parent.nodes.find(node => node.type === 'JSXOpeningElement' && node.name.name === 'WireReconciliation');
assert(mount.attributes.some(attr => attr.name?.name === 'wireGroups'
  && parent.source.slice(attr.value.expression.start, attr.value.expression.end) === 'report.cash.wireGroups'));
assert(mount.attributes.some(attr => attr.name?.name === 'sourceProps'));
assert(parent.source.includes('if (refresh === lastManualRefresh.current) return undefined;'), 'Manual-refresh guard remains');
console.log('PASS RTM wire presentation: supplied amounts, pending/validated distinctions, unfunded bills, incomplete/restricted/legacy states and existing bill/wire callbacks');
