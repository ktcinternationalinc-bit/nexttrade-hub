// NT sales list flag (Max 4 Dec 2026). Presentation-only: no network, browser or database access.
// On the NextTrade sales list a counted line with no product cost is flagged on its own group ("No product cost"),
// with the plain-words fix and the button to the place to fix it. Lines that have a cost, service lines and
// lines that are not counted are never flagged.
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
let pass = 0;
function check(name, fn) { fn(); pass++; console.log('  ✓ ' + name); }

const nt = load('src/components/ProfitabilityNexttradeCosts.jsx');
const base = { company: 'NextTrade', included: true, currency: 'USD', month: '2026-07' };
const sale = (inv, ref, i, description, extra = {}) => ({ ...base, id: inv + ':s' + i, sourceType: 'nexttrade_invoice_line',
  nextrade_invoice_id: inv, ref, who: 'NexPac Inc', line_index: i, description, cents: 35000, ...extra });
const cost = (inv, ref, i, extra) => ({ ...base, id: inv + ':c' + i, sourceType: 'nexttrade_product_cost', nextrade_invoice_id: inv, ref, line_index: i, ...extra });
const all = [
  sale('i1610', '1001-1610', 0, 'AFOC'),
  cost('i1610', '1001-1610', 0, { cents: null, quantity: 200, unit: 'lb', cost_unit: 'lb', product_code: 'AFOC', line_kind: 'product',
    reason: 'Explicit NextTrade product code and unit mapping is required', nexttrade_mapping: null }),
  sale('i1603', '1001-1603', 0, 'ARPC'),
  cost('i1603', '1001-1603', 0, { cents: 61000, quantity: 10896, unit: 'lb', product_code: 'ARPC', line_kind: 'product',
    nexttrade_mapping: { product_code: 'ARPC', unit: 'lb', group_id: 'g-paper' } }),
  sale('i9', '1001-0009', 0, 'Rewinding'),
  cost('i9', '1001-0009', 0, { cents: 0, line_kind: 'service', cost_evidence: { method: 'not_applicable' } }),
  sale('iX', '1001-1576', 0, 'AF2C', { included: false }),
  cost('iX', '1001-1576', 0, { cents: null, included: false, product_code: 'AF2C', reason: 'Invoice not selected' }),
];

check('the AFOC line with no mapping gets a link fix naming the invoice', () => {
  const fixes = nt.nexttradeSalesCostFixes(all.filter(r => r.nextrade_invoice_id === 'i1610' && r.sourceType === 'nexttrade_invoice_line'), all);
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].kind, 'link');
  assert.equal(fixes[0].code, 'AFOC');
  assert.equal(fixes[0].ref, '1001-1610');
  assert.match(fixes[0].title, /AFOC \(pounds\) is not linked to a KTC product yet/);
  assert(fixes[0].steps.some(step => /NextTrade-only group/.test(step)), 'the steps mention NextTrade-only groups');
});
check('a costed line, a service line and a not-counted line are never flagged', () => {
  for (const inv of ['i1603', 'i9', 'iX']) {
    assert.deepEqual(nt.nexttradeSalesCostFixes(all.filter(r => r.nextrade_invoice_id === inv && r.sourceType === 'nexttrade_invoice_line'), all), [], inv);
  }
});
check('KTC rows and empty input give no fix', () => {
  assert.deepEqual(nt.nexttradeSalesCostFixes([{ sourceType: 'invoice_line', included: true }], all), []);
  assert.deepEqual(nt.nexttradeSalesCostFixes(null, null), []);
});
check('the same product twice on one list shows one fix', () => {
  const twice = [sale('i1610', '1001-1610', 0, 'AFOC'), sale('i1610', '1001-1610', 1, 'AFOC')];
  const costs = [all[1], { ...all[1], id: 'c2', line_index: 1 }];
  assert.equal(nt.nexttradeSalesCostFixes(twice, costs).length, 1);
});
check('the fix box renders the button that opens the mapping', () => {
  const [fix] = nt.nexttradeSalesCostFixes([all[0]], all);
  const html = renderToStaticMarkup(React.createElement(nt.FixBox, { fix: { ...fix, title: fix.ref + ': ' + fix.title }, onOpenCosts() {} }));
  assert.match(html, /1001-1610: AFOC \(pounds\) is not linked/);
  assert.match(html, /Link AFOC to a KTC product/);
});
check('the sales list wires the flag, the fix box and its buttons into each list group', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'src/components/ProfitabilityCashFlowTab.jsx'), 'utf8');
  assert.match(src, /import ProfitabilityNexttradeCosts, \{ FixBox, nexttradeSalesCostFixes \} from '\.\/ProfitabilityNexttradeCosts';/);
  const body = src.slice(src.indexOf('function renderDetailGroup'), src.indexOf('function openMetric'));
  assert.match(body, /const ntFixes = nexttradeSalesCostFixes\(otherRows, section\.rows\);/);
  assert.match(body, /data-testid="nt-sales-no-cost"[^>]*>No product cost</);
  assert.match(body, /ntFixes\.map\(fix => <FixBox [\s\S]*onOpenCosts=\{canReviewNextradeCosts \? openNextradeCosts : undefined\} onOpenCostGroup=\{onOpenCostGroup\}/);
});
console.log('NT sales list flag: ' + pass + ' passed');
