const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('sucrase/register');

// Render the real grid with synthetic months. No account or file requests.
const file = path.resolve(__dirname, '../src/components/BankStatementsPortal.jsx');
const mod = new Module(file);
mod.filename = file;
mod.paths = Module._nodeModulePaths(path.dirname(file));
const local = Module.createRequire(file);
mod.require = name => {
  if (name === '../lib/supabase') return { supabase: {} };
  if (name === '../lib/hub-fetch') return { hubFetch: () => assert.fail('Unexpected request') };
  if (name === '../lib/et-time') return { todayET: () => '2025-10-15' };
  return local(name);
};
mod._compile(require('sucrase').transform(fs.readFileSync(file, 'utf8'), {
  transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', filePath: file
}).code, file);

function cells({ upload = false, accounts = true, statements = [], archive = [], floor = null } = {}) {
  const grid = {
    companies: [{ key: 'ktc', name: 'Example', rights: { view: true, upload } }],
    accounts: accounts ? [{ company: 'ktc', account_key: 'sample', kind: 'bank', last_four: '4321' }] : [],
    archive: archive.map(a => ({ last_four: '4321', ...a })), statements, floor
  };
  const html = renderToStaticMarkup(React.createElement(mod.exports.Grid, { grid }));
  return [...html.matchAll(/<td title="[^"]*"[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1]);
}

const month = (number, changes) => ({
  company: 'ktc', account_key: 'sample', id: 'item-' + number, files: 0, effective: 'reconciled',
  period_from: '2025-0' + number + '-01', period_to: '2025-0' + number + '-28', ...changes
});
const missing = /<span aria-label="PDF missing"[^>]*background:#facc15[^>]*>\?<\/span>/;

test('archive history without a PDF retains its own status and has no upload action', () => {
  const [jan, feb, mar] = cells({ accounts: false, upload: true, archive: [
    { month: '2025-01', status: 'reconciled' }, { month: '2025-02', status: 'review' }
  ] });
  assert.match(jan, /Reconciled \(2025 archive\), PDF missing/);
  assert.match(jan, /background:#16a34a[^>]*>A<span/);
  assert.match(feb, /background:#ca8a04[^>]*>A!<span/);
  for (const cell of [jan, feb, mar]) {
    assert.match(cell, missing);
    assert.doesNotMatch(cell, /<button/);
  }
});

test('missing file badge preserves basis, count and effective state on existing statements', () => {
  const rows = cells({ upload: true, statements: [
    month(1), month(2, { reconciled_basis: 'archive' }), month(3, { reconciled_basis: 'wave' }),
    month(4, { reconciled_basis: 'note' }), month(5, { effective: 'open' }),
    month(6, { effective: 'recheck' }), month(7), month(7, { id: 'extra' }), month(8, { files: 1 })
  ] });
  for (const [i, mark] of ['✓', 'A✓', 'W✓', 'N✓', '!', 'R', '✓×2'].entries()) {
    assert.ok(rows[i].includes('>' + mark + '<span'), 'visible mark ' + mark);
    assert.match(rows[i], /<button[^>]*aria-label="View statement/);
    assert.match(rows[i], missing);
  }
  assert.match(rows[7], />✓<\/button>/);
  assert.doesNotMatch(rows[7], /PDF missing/);
});

test('empty months preserve access, history floor and current-month rules', () => {
  const rows = cells({ upload: true, floor: '2025-02-01' });
  assert.match(rows[1], /<button[^>]*aria-label="Add statement/);
  assert.match(rows[1], missing);
  assert.doesNotMatch(rows[1], /✓|>A</);
  for (const i of [0, 9, 10]) assert.doesNotMatch(rows[i], /PDF missing/);
  assert.doesNotMatch(cells()[1], /<button/);
});
