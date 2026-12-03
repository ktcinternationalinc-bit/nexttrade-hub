// Repeatable, synthetic-only receipt/RTM/NT regression gate. Logs stay outside
// the repo; a source change during the run invalidates the combined result.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const suites = [
  'scripts/test-profitability-inbound-costs.cjs',
  'scripts/test-profitability-inbound-mappings.cjs',
  'scripts/test-profitability-inbound-mappings-route.cjs',
  'scripts/test-profitability-inbound-mappings-sql.cjs',
  'scripts/test-profitability-inbound-concurrency.cjs',
  'scripts/test-profitability-inbound-mapping-view.cjs',
  'scripts/test-profitability-inbound-order-feed.cjs',
  'scripts/test-profitability-inbound-order-server.cjs',
  'scripts/test-profitability-inbound-order-route.cjs',
  'scripts/test-profitability-inbound-order-sql.cjs',
  'scripts/test-profitability-inbound-project.cjs',
  'scripts/test-profitability-inbound-report-server.cjs',
  'scripts/test-profitability-inbound-report-integration.cjs',
  'scripts/test-profitability-inbound-history.cjs',
  'scripts/test-inbound-bill-work-feed-server.cjs',
  'scripts/test-inbound-bill-work-feed-route.cjs',
  'scripts/test-work-feed-inbound.cjs',
  '__tests__/test-v55-83-aaa-work-feed.js',
  '__tests__/test-inbound-bill-work-feed.js',
  '__tests__/test-pallet-link-feed.js',
  'scripts/test-profitability-cash-flow.js',
  'scripts/test-profitability-cash-route.js',
  'scripts/test-profitability-rtm-source.js',
  'scripts/test-profitability-rtm-overlap.js',
  'scripts/test-profitability-order-costs.js',
  'scripts/test-profitability-nexttrade-product-costs.js',
  'scripts/test-profitability-ktc-priority.js',
  'scripts/test-cnf-invoice-revenue.js',
  'scripts/test-profitability-origin-costs.js',
  'scripts/test-profitability-report-selections.js',
  'scripts/test-profitability-report-selections-backend.js',
  'scripts/test-profitability-sales-selection.js',
  'scripts/test-nextrade-exact-cost.js',
  'scripts/test-nextrade-exact-cost-server.js',
  'scripts/test-nextrade-exact-cost-sql.js',
  'scripts/test-nextrade-cost-mapping.js',
  'scripts/test-nextrade-cost-availability.js',
];
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pnl-receipt-release-'));
function fingerprint() {
  const hash = createHash('sha256');
  function visit(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) { hash.update(path.relative(root, file)); hash.update(fs.readFileSync(file)); }
    }
  }
  for (const dir of ['src', 'scripts', '__tests__', 'supabase/migrations', 'sql']) visit(path.join(root, dir));
  return hash.digest('hex');
}
const before = fingerprint(), results = [];
console.log('Artifacts: ' + output);
for (const suite of suites) {
  const start = Date.now();
  const result = spawnSync(process.execPath, [suite], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 180000,
    maxBuffer: 16000000, env: { ...process.env, PNL_INBOUND_RECEIPT_COSTS: '' } });
  const log = result.stdout + result.stderr + (result.error ? '\n' + result.error.stack : '');
  fs.writeFileSync(path.join(output, path.basename(suite) + '.log'), log);
  const item = { suite, status: result.status, signal: result.signal, milliseconds: Date.now() - start };
  results.push(item); console.log((result.status === 0 ? 'PASS ' : 'FAIL ') + suite);
  if (result.status !== 0) console.log(log.slice(-8000));
}
const after = fingerprint(), stable = before === after;
fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ before, after, stable, results }, null, 2));
console.log(results.filter(r => r.status === 0).length + '/' + results.length + ' suites passed; source stable: ' + stable);
if (!stable || results.some(r => r.status !== 0)) process.exitCode = 1;
