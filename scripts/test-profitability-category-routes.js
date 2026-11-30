// Real category route handlers, synthetic in-memory storage only. No credentials or network.
// Run: node scripts/test-profitability-category-routes.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { transform } = require('sucrase');
const { FakeDb } = require('../__tests__/fake-supabase');
const root = path.resolve(__dirname, '..');
const US = 'fixture-ktc', NT = 'NEXTRADE_BOOKS';

function harness(kind, options = {}) {
  const db = new FakeDb(), calls = [], writes = [];
  const company = kind === 'bank' ? US : NT;
  const line = { id: 'line1', wave_business_id: company, account_id: 'public', date: '2026-11-18', posted_date: '2026-11-18',
    pending: false, review_status: 'reviewed', direction: 'out', amount_abs: 10, classification: 'rent', company_category: 'rent', ...options.line };
  db.t.bank_transactions = [line];
  db.t.expense_categories = [{ key: 'utilities', active: true, kind: 'expense' }];
  db.t.company_categories = [{ company_id: NT, key: 'utilities', active: true, kind: 'expense' }];
  db.t.plaid_accounts = [{ plaid_account_id: 'public', name: 'Operating', mask: '1234' }];
  db.t.company_category_map = [];
  if (options.readError) db.fail.bank_transactions = { select: 'Synthetic read failure' };
  const from = db.from.bind(db);
  db.from = table => {
    const q = from(table), exec = q.exec.bind(q);
    const call = { table, filters: [] }; calls.push(call);
    for (const op of ['eq', 'is', 'in']) {
      const original = q[op].bind(q);
      q[op] = (key, value) => { call.filters.push([op, key, value]); return original(key, value); };
    }
    q.exec = () => {
      call.op = q.op;
      if (q.op !== 'select') {
        writes.push({ table, op: q.op, patch: q.patch, filters: call.filters });
        if (table === 'bank_transactions' && q.patch?.classification && options.race) line.classification = 'insurance';
      }
      // Reads are snapshots, as with JSON database responses, never live references to storage.
      return structuredClone(exec());
    };
    return q;
  };
  db.rpc = async name => {
    calls.push({ rpc: name });
    assert.equal(name, 'hub_company_books_installed', 'Unexpected database RPC');
    return { data: true, error: null };
  };
  const stubs = {
    'business-of': { US_WAVE_BUSINESS_ID: US },
    'verified-caller': { verifiedCaller: async () => options.unsigned ? { error: 'Sign in', status: 401 } : { userId: 'user1' } },
    'server-permissions': { assertPermission: async () => options.denied ? { ok: false, status: 403, error: 'Denied' } : { ok: true, ctx: {} } },
    'payroll-bills': { payrollBillScope: async () => ({ isSuper: true }), payrollFilteredDb: value => value, requestNamesPayroll: () => false },
    'private-accounts-server': { privateScope: async () => ({ all: false }), isPrivateRow: row => row.account_id === 'private' },
    'payroll-visibility': { payrollScope: async () => ({ isSuperAdmin: true, canSee: true }), payrollKeys: () => ({}) },
    'visibility-window-server': { windowFloorFor: async () => ({ floor: '2026-06-01' }) },
    'audit-server': { audit: async (...args) => { writes.push({ audit: args.slice(1) }); } },
    'expense-rules-server': {
      waveAccountForCategory: async () => null,
      learnRule: async () => { throw new Error('Report category changes must not learn rules'); },
    },
    'category-undo-server': { readLine: async () => null },
    'bank-allocation-server': { autoReviewIfComplete: async () => [] },
    'nextrade-bills-server': {
      partyName: async () => 'NextTrade',
      categorizeLine: async (database, source, category) => {
        assert.equal(database, db);
        writes.push({ categorize: source.id, category: category?.key });
        line.company_category = category?.key || null;
        return { ok: true, action: 'updated' };
      },
    },
  };
  const modules = new Map();
  function load(file) {
    if (modules.has(file)) return modules.get(file).exports;
    const module = { exports: {} }; modules.set(file, module);
    const localRequire = name => {
      if (name === 'next/server') return { NextResponse: { json: (body, init) => Response.json(body, init) } };
      if (name === '@supabase/supabase-js') return { createClient: () => db };
      assert(name.startsWith('.'), 'Unexpected external dependency: ' + name);
      const key = path.basename(name, '.js');
      if (stubs[key]) return stubs[key];
      if (['companies', 'pending-guard', 'bank-rule-match'].includes(key)) return load(path.resolve(path.dirname(file), name + '.js'));
      // Unused imports fail immediately if a tested route starts invoking them.
      return new Proxy({}, { get: (_, property) => {
        if (property === '__esModule') return true;
        return () => { throw new Error('Unexpected dependency call: ' + key + '.' + String(property)); };
      } });
    };
    const code = transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'], filePath: file }).code;
    new Function('require', 'module', 'exports', 'process', 'fetch', code)(localRequire, module, module.exports,
      { env: { SUPABASE_SERVICE_ROLE_KEY: 'synthetic', NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid' } },
      () => { throw new Error('Network forbidden'); });
    return module.exports;
  }
  const route = load(path.join(root, 'src/app/api/accounting', kind === 'bank' ? 'expense-rules' : 'company-books', 'route.js'));
  async function run(extra = {}) {
    const pick = { ids: ['line1'], expected_category: 'rent', ...extra };
    const body = kind === 'bank'
      ? { action: 'bulk_classify', payload: { classification: 'utilities', report_pick: true, single_pick: true, ...pick } }
      : { action: 'set_category', company: 'nextrade', category_key: 'utilities', learn: false, ...pick };
    const response = await route.POST(new Request('https://example.invalid/api', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));
    return { status: response.status, body: await response.json() };
  }
  return { run, db, line, calls, writes };
}

for (const kind of ['bank', 'nexttrade']) {
  const field = kind === 'bank' ? 'classification' : 'company_category';
  test(kind + ': stale report category returns 409 before any write', async () => {
    const h = harness(kind, { line: { [field]: 'insurance' } });
    const result = await h.run();
    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.match(result.body.error, /changed.*refresh/i);
    assert.equal(h.line[field], 'insurance');
    assert.deepEqual(h.writes, []);
  });
  test(kind + ': matching, null and omitted expectations retain successful saves', async () => {
    for (const [before, expected] of [['rent', 'rent'], [null, null], ['insurance', undefined]]) {
      const h = harness(kind, { line: { [field]: before } });
      const result = await h.run({ expected_category: expected });
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(result.body.ok, true);
      assert.equal(h.line[field], 'utilities');
      assert.equal(kind === 'bank' ? result.body.updated : result.body.saved, 1);
      if (kind === 'bank') {
        const update = h.writes.find(write => write.patch?.classification);
        assert(update.filters.some(([op, key, value]) => op === (before === null ? 'is' : 'eq') && key === 'classification' && value === before));
        assert.equal(result.body.rules_learned, 0);
      } else assert.deepEqual(result.body.learned, []);
    }
  });
  test(kind + ': null expectation rejects a newly categorized row', async () => {
    const h = harness(kind);
    assert.equal((await h.run({ expected_category: null })).status, 409);
    assert.deepEqual(h.writes, []);
  });
  test(kind + ': row authorization precedes stale-category disclosure', async () => {
    for (const line of [{ account_id: 'private' }, { wave_business_id: 'other-company' }]) {
      const h = harness(kind, { line });
      const result = await h.run({ expected_category: 'stale' });
      assert.equal(result.status, kind === 'bank' ? 404 : 409, JSON.stringify(result.body));
      assert.doesNotMatch(result.body.error, /category.*changed/i);
      assert.deepEqual(h.writes, []);
    }
  });
  test(kind + ': authentication, permissions, pending rows and failed reads never write', async () => {
    for (const [options, status] of [[{ unsigned: true }, 401], [{ denied: true }, 403], [{ line: { pending: true } }, 409], [{ readError: true }, 503]]) {
      const h = harness(kind, options), result = await h.run();
      assert.equal(result.status, status, JSON.stringify(result.body));
      assert.deepEqual(h.writes, []);
    }
  });
  test(kind + ': expected category cannot authorize a multi-row report save', async () => {
    const h = harness(kind);
    h.db.t.bank_transactions.push({ ...h.line, id: 'line2' });
    const result = await h.run({ ids: ['line1', 'line2'] });
    assert.equal(result.status, kind === 'bank' ? 400 : 409, JSON.stringify(result.body));
    assert.deepEqual(h.writes, []);
  });
}

test('bank: concurrent change after read fails the atomic classification comparison', async () => {
  for (const before of ['rent', null]) {
    const h = harness('bank', { line: { classification: before }, race: true });
    const result = await h.run({ expected_category: before });
    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.equal(h.line.classification, 'insurance');
    assert.equal(h.writes.length, 1, 'No audit, rule or secondary write after rejected compare-and-set');
  }
});
