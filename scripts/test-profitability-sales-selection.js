// Standalone, local-only component fixture. Never imports the main report tab or contacts production.
// node scripts/test-profitability-sales-selection.js --unit
// Default and --unit run only Node render/state/handler tests. No browser is launched.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const repo = path.resolve(__dirname, '..'), req = createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core');
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
const componentFile = 'src/components/ProfitabilitySalesSelection.jsx';
const css = read('src/components/ProfitabilitySalesSelection.module.css');
const styles = Object.fromEntries([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(match => [match[1], match[1]]));
const compile = file => babel.transformSync(read(file), { babelrc: false, configFile: false,
  presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
const helpers = {};
new Function('exports', compile('src/lib/profitability-report-selections.js'))(helpers);
const component = {};
new Function('exports', 'require', compile(componentFile))(component, name => name === 'react' ? req('react')
  : name === 'lucide-react' ? req('lucide-react') : name.endsWith('.module.css') ? styles
    : name.endsWith('profitability-report-selections') ? helpers : { hubFetch: () => { throw new Error('No API in unit tests'); } });
const ntId = n => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const nt = (n, extra = {}) => ({ id: `nt:${n}:line1`, company: 'NextTrade', sourceType: 'nexttrade_invoice_line',
  nextrade_invoice_id: ntId(n), source_key: `wave:${n}`, ref: `NT-${n}`, who: 'Paper buyer', date: '2026-11-10', month: '2026-11', currency: 'USD',
  cents: 6000, source_line_amount_cents: 6000, invoice_subtotal_cents: 10000, invoice_tax_cents: 500, invoice_total_cents: 10500,
  invoice_status: 'SENT', invoice_selected: false, revision: 1, included: false, description: 'Recovered fiber rolls', ...extra });
const ntLines = (n, extra = {}) => [nt(n, extra), nt(n, { ...extra, id: `nt:${n}:line2`, cents: 4000, source_line_amount_cents: 4000, description: 'Freight service' })];
const ktc = (n, extra = {}) => ({ id: `sales:invoice:ktc-${n}`, company: 'KTC', sourceType: 'invoice_selection', invoice_id: `ktc-${n}`,
  category: 'sales:KTC', selection_item_key: `sales:invoice:ktc-${n}`, selection_category_key: 'sales:KTC', selection_basis: 'profitability',
  ref: `KTC-${n}`, who: 'Export customer', date: '2026-11-12', month: '2026-11', currency: 'USD', cents: 12000,
  selection_eligible: true, report_selected: true, source_included: true, included: true, ...extra });
const document = { company_id: 'KTC', basis: 'profitability', month: '2026-11', currency: 'USD', revision: 4,
  decisions: { categories: {}, items: { 'bill:untouched': { included: false, revision: 4 } } } };
function fixture() {
  const headers = [ktc(1), ktc(2), ktc(3, { date: '2026-12-02', month: '2026-12' }), ktc(4, { source_reason: 'Draft invoice', selection_eligible: false, included: false })];
  return { revision: 'fixture-1', generated_at: '2026-12-01T00:00:00Z', settings: { currency: 'USD' },
    can_manage_selections: true, can_manage_nexttrade_invoices: true, selection_preferences: [document],
    profitability: { totals: { revenue_cents: 12300 }, salesSelectionRows: headers, rows: [
      ...headers.flatMap(header => [{ ...header, id: `${header.id}:goods`, sourceType: 'invoice_line', category: 'goods_revenue', cents: 10000, description: 'KTC product description' },
        { ...header, id: `${header.id}:shipping`, sourceType: 'invoice_line', category: 'transport_revenue', cents: 2000, description: 'Delivery service' }]),
      ...ntLines(1), ...ntLines(2, { currency: 'CAD', invoice_status: 'DRAFT' }), ...ntLines(3, { invoice_status: 'DELETED' }),
      ...ntLines(4, { date: '2026-05-31', month: '2026-05' }), ...ntLines(5, { invoice_subtotal_cents: 20000 }),
    ] } };
}
let count = 0;
function test(name, run) { run(); count++; console.log('PASS ' + name); }
const { salesSelectionInvoices: invoices, salesSelectionRestriction: restriction } = component;
test('invoice headers are grouped once with excluded imports and native tax-exclusive subtotals', () => {
  const report = fixture(), before = JSON.stringify(report), result = invoices(report);
  assert.equal(result.length, 9);
  assert.equal(result.filter(row => row.company === 'NextTrade').length, 5);
  assert.equal(result.find(row => row.id === ntId(1)).cents, 10000);
  assert.equal(result.find(row => row.id === ntId(1)).lines.length, 2);
  assert.equal(result.find(row => row.id === ntId(2)).currency, 'CAD');
  assert.equal(result.find(row => row.id === 'sales:invoice:ktc-1').lines.length, 2);
  assert.equal(JSON.stringify(report), before);
});
test('import identity never falls back to the KTC invoice id and duplicate lines do not double count', () => {
  const report = fixture();
  report.profitability.rows.push(...ntLines(1));
  assert.equal(invoices(report).find(row => row.id === ntId(1)).lines.length, 2);
  report.profitability.rows = ntLines(1, { nextrade_invoice_id: null, invoice_id: 'ktc-secret' });
  assert.equal(invoices(report).at(-1).id, null);
  assert.match(restriction(invoices(report).at(-1)), /identity/);
});
test('draft import selectable; invalid, void, deleted, early and conflicting invoices fail closed', () => {
  const report = fixture(), imported = invoices(report).filter(row => row.company === 'NextTrade');
  assert.equal(restriction(imported.find(row => row.id === ntId(2))), '');
  for (const id of [3, 4, 5]) assert.notEqual(restriction(imported.find(row => row.id === ntId(id))), '');
  report.profitability.rows.push(nt(1, { revision: 2 }));
  assert.match(restriction(invoices(report).find(row => row.id === ntId(1))), /review/);
  for (const invoice_status of ['VOID', 'VOIDED', 'CANCELLED', 'CANCELED', 'UNKNOWN']) {
    assert.notEqual(restriction(invoices({ profitability: { rows: ntLines(1, { invoice_status }) } })[0]), '');
  }
});
test('KTC invoice metadata controls eligibility and does not import shipment cost rows', () => {
  const report = fixture();
  report.profitability.rows.push({ ...ktc(1), sourceType: 'invoice_line', category: 'base_cost', cents: 900000 });
  const result = invoices(report), row = result.find(row => row.invoice_id === 'ktc-1');
  assert.equal(row.cents, 12000); assert.equal(row.lines.length, 2); assert.equal(restriction(row), '');
  assert.notEqual(restriction(result.find(row => row.invoice_id === 'ktc-4')), '');
});
test('real server render includes separate native currencies, descriptions and no imported-invoice KTC open button', () => {
  const React = req('react'), { renderToStaticMarkup } = req('react-dom/server');
  const html = renderToStaticMarkup(React.createElement(component.default, { report: fixture(), userId: 'fixture-user', canInvoice: true, onOpen() {} }));
  assert.match(html, /Amount excl\. tax/); assert.match(html, /Recovered fiber rolls/); assert.match(html, /Draft \/ provisional/);
  assert.equal((html.match(/aria-label="Report choice for NextTrade invoice NT-1"/g) || []).length, 1);
  assert.match(html, /value="include">Include/); assert.match(html, /value="exclude" selected="">Exclude/);
  assert.doesNotMatch(html, /type="checkbox"/);
  assert.equal((html.match(/aria-label="Open KTC invoice/g) || []).length, 4);
  assert.doesNotMatch(html, /Open KTC invoice NT-/);
  assert.equal(renderToStaticMarkup(React.createElement(component.default, { report: fixture(), active: false })), '');
});

(async () => {
  const stateCount = await require('./test-profitability-sales-selection-state')({ compile, componentFile, helpers, fixture, document, ntId });
  console.log(`\n${count + stateCount} sales-selection Node tests passed. No browser, network or database access.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
