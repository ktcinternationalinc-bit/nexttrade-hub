// Read-only reconciliation against existing Hub data. No database or report writes.
// Usage: node scripts/verify-profitability-sales-live.js <env-directory>
// Or: node scripts/verify-profitability-sales-live.js --snapshot <read-only-export.json>
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
require('sucrase/register');
const snapshotPath = process.argv[2] === '--snapshot' ? process.argv[3] : null;
if (!snapshotPath) require('@next/env').loadEnvConfig(path.resolve(process.argv[2] || path.join(__dirname, '..')));
const { createClient } = require('@supabase/supabase-js');
const { loadProfitabilityInput } = require('../src/lib/profitability-load-server');
const { assembleProfitability } = require('../src/lib/profitability-assemble');
const { loadCashProfitability } = require('../src/lib/profitability-cash-source');
const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');

function snapshotDb(tables, reads) {
  return { from(table) {
    assert(Array.isArray(tables[table]), 'Missing snapshot table: ' + table);
    let rows = tables[table].slice(), start = 0, end = Infinity, single = false;
    const q = {
      select() { return q; },
      eq(field, value) { rows = rows.filter(row => row[field] === value); return q; },
      or(expression) {
        rows = rows.filter(row => expression.split(',').some(part => {
          const [field, op, ...rest] = part.split('.');
          const value = rest.join('.');
          assert(['is', 'eq'].includes(op));
          return op === 'is' && value === 'null' ? row[field] == null
            : value === 'false' ? row[field] === false : String(row[field]) === value;
        }));
        return q;
      },
      order(field, options) { rows.sort((a, b) => String(a[field]).localeCompare(String(b[field])) * (options?.ascending === false ? -1 : 1)); return q; },
      range(a, b) { start = a; end = b; return q; },
      maybeSingle() { single = true; return q; },
      then(resolve, reject) {
        reads.set(reads.size, table);
        const result = structuredClone(rows.slice(start, end + 1));
        return Promise.resolve({ data: single ? result[0] || null : result, error: null }).then(resolve, reject);
      },
    };
    return q;
  } };
}

async function main() {
  if (!snapshotPath) assert(process.env.NEXT_PUBLIC_SUPABASE_URL && !process.env.NEXT_PUBLIC_SUPABASE_URL.includes('placeholder') && process.env.SUPABASE_SERVICE_ROLE_KEY, 'Real read credentials or a database snapshot are required');
  const reads = new Map();
  const db = snapshotPath ? snapshotDb(JSON.parse(fs.readFileSync(snapshotPath, 'utf8')), reads)
    : createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, options = {}) => {
      assert.equal(options.method || 'GET', 'GET', 'Only SELECT requests allowed');
      // Reuse identical reads so the old/new comparison uses the same fetched rows.
      const key = String(url);
      if (!reads.has(key)) reads.set(key, fetch(url, { ...options, signal: AbortSignal.timeout(45000) }).then(async response =>
        ({ body: await response.text(), status: response.status, headers: [...response.headers] })));
      const response = await reads.get(key);
      return new Response(response.body, { status: response.status, headers: response.headers });
    } },
  });
  const started = new Date().toISOString();
  const loaded = await loadProfitabilityInput(db);
  assert(!loaded.setup_needed && !loaded.billsNote && !loaded.whNote, 'All legacy sources must load');
  const source = await loadCashProfitability(db, { from: '2026-06-01', to: '2026-11-30', floor: null });
  const results = [];
  for (let month = 6; month <= 11; month++) {
    const from = `2026-${String(month).padStart(2, '0')}-01`;
    const to = `2026-${String(month).padStart(2, '0')}-${new Date(Date.UTC(2026, month, 0)).getUTCDate()}`;
    const legacy = assembleProfitability({ ...loaded.input, date_from: from, date_to: to });
    const report = buildProfitabilityCashFlow({ profitability: source }, { from, to, currency: 'USD', includeKtc: false });
    const totals = report.profitability.totals;
    const sum = field => legacy.cells.some(c => c[field] == null) ? null
      : legacy.cells.reduce((n, c) => n + Math.round(c[field] * 100), 0);
    assert.equal(totals.goods_revenue_cents, sum('goods_revenue'), from + ': goods sales mismatch');
    assert.equal(totals.transport_revenue_cents, sum('transport_revenue'), from + ': shipping revenue mismatch');
    const legacyIds = [...new Set(legacy.cells.map(c => c.invoice_id))].sort();
    const newIds = [...new Set(report.profitability.rows.filter(r => r.included && r.category === 'goods_revenue').map(r => r.invoice_id))].sort();
    assert.deepEqual(newIds, legacyIds, from + ': invoice population mismatch');
    for (const category of ['goods_revenue', 'transport_revenue']) {
      const actual = report.profitability.rows.filter(r => r.included && r.category === category);
      assert.equal(actual.length, legacy.cells.length, from + ': source line count');
      for (const cell of legacy.cells) {
        const row = actual.find(r => r.invoice_id === cell.invoice_id && r.line_id === cell.line_id
          && (r.release || '') === (cell.release_raw || cell.release || ''));
        assert(row, from + ': missing invoice line/release');
        assert.equal(row.cents, cell[category] == null ? null : Math.round(cell[category] * 100), from + ': source line amount');
      }
    }
    results.push({ month: from.slice(0, 7), invoices: legacyIds.length, goods_sales_cents: totals.goods_revenue_cents,
      shipping_charged_cents: totals.transport_revenue_cents, combined_cents: totals.revenue_cents, parity: 'PASS' });
  }
  const full = buildProfitabilityCashFlow({ profitability: source }, { from: '2026-06-01', to: '2026-11-30', currency: 'USD', includeKtc: false });
  const completeTotal = field => results.every(row => Number.isFinite(row[field]))
    ? results.reduce((n, row) => n + row[field], 0) : null;
  assert.equal(full.profitability.totals.goods_revenue_cents, completeTotal('goods_sales_cents'), 'Full-period goods sales must preserve unknown monthly amounts');
  assert.equal(full.profitability.totals.transport_revenue_cents, completeTotal('shipping_charged_cents'), 'Full-period shipping charges must preserve unknown monthly amounts');
  console.log(JSON.stringify({ started, finished: new Date().toISOString(), readOnly: true,
    mode: snapshotPath ? 'database snapshot replay' : 'live GET reads', reads: reads.size, results }, null, 2));
}
module.exports = { snapshotDb };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
