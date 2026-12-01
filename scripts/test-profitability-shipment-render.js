// Read-only rendering check; no browser, credentials, network or database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const babel = require('next/dist/compiled/babel/core');
require('sucrase/register');
const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');
const source = fs.readFileSync(path.join(__dirname, '../src/components/ProfitabilityOrderCosts.jsx'), 'utf8');
const compiled = babel.transformSync(source, { babelrc: false, configFile: false,
  presets: [require('next/dist/compiled/babel/preset-react')],
  plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
const moduleExports = {};
let selectedMetric = null;
new Function('require', 'exports', compiled)(name => name.endsWith('.module.css') ? {}
  : name === 'react' ? { ...React, useState: initial => React.useState(initial === null ? selectedMetric : initial) }
  : name.startsWith('../lib/') ? require('../src/lib/' + name.slice(7)) : require(name), moduleExports);
const report = buildProfitabilityCashFlow({ profitability: { reviewed_costs_only: true, cells: [{
  invoice_id: 'invoice-a', line_id: 'line-a', invoice: 'TEST-A', customer: 'Test customer',
  invoice_date: '2026-06-10', release: '1002-test', goods_revenue: 100, transport_revenue: 5,
  base_cost: 40, commission: 1, inbound_allowance: 2, brokerage: 0, bonded: 0,
  trucking_cost: 10, freight_cost: 0, goods_profit: 47, transport_profit: 5, profit: 52,
  cnf_shipping_included: true, cnf_shipping_cost: 10,
}] } }, { from: '2026-06-01', to: '2026-06-30' });
const render = canInvoice => renderToStaticMarkup(React.createElement(moduleExports.default, {
  rows: report.profitability.rows, format: n => n == null ? 'Not available' : '$' + (n / 100).toFixed(2),
  onOpen() {}, canInvoice, canBill: true,
}));
const html = render(true);
for (const label of ['Gross product P&amp;L', 'Shipment expenses', 'Transport P&amp;L', 'Net shipment P&amp;L']) {
  assert(html.includes(`aria-label="TEST-A ${label} breakdown" aria-expanded="false"`), label);
}
assert(html.includes('Invoice TEST-A'));
assert(!render(false).includes('>Invoice TEST-A'));
assert(html.includes('$50.00') && html.includes('$3.00') && html.includes('$5.00') && html.includes('$52.00'));
for (const [metric, label, expected, unwanted] of [
  ['gross', 'Gross product P&amp;L', 'Supplier cost', 'Commission /'],
  ['expenses', 'Shipment expenses', 'Commission', 'Product cost /'],
  ['transport', 'Transport P&amp;L', 'Separately deducted transport', 'Product cost /'],
  ['net', 'Net shipment P&amp;L', 'Total order costs', 'unknown marker'],
]) {
  selectedMetric = { key: JSON.stringify(['invoice-a', '1002-test', 'USD']), metric };
  const opened = render(true);
  const panel = opened.slice(opened.indexOf(`aria-label="TEST-A ${label} calculation"`), opened.indexOf('Shipment costs only;'));
  assert(panel.includes(expected), `${metric} formula`);
  assert(!panel.includes(unwanted), `${metric} must not include unrelated cost components`);
  assert(panel.includes('Close TEST-A calculation'));
}
console.log('PASS four accessible shipment drilldown controls, original amounts, and invoice permission guard');
console.log('PASS each selected panel renders its exact formula and relevant cost evidence only');
