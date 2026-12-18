// Exercise RTM plan preparation and linkage in memory. No live database, bank or email.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { transform } = require('sucrase');
require('sucrase/register');
const { bankSnapshot } = require('../src/lib/rtm-bank-reconciliation');
const planCode = transform(fs.readFileSync(path.join(__dirname, '../src/lib/rtm-wire-plan-server.js'), 'utf8'),
  { transforms: ['imports'] }).code;
const line = { id: 'bank-line', date: '2026-11-17', posted_date: '2026-11-18', iso_currency: 'USD',
  name: 'Wire to Sample Transport', wave_business_id: 'RTM_BOOKS', account_id: 'rtm', direction: 'out', amount_abs: 1025 };
const request = { wire_date: '2026-11-16', currency: 'USD', note: 'Transport wire', bank_fee: '10.00',
  allocations: [{ bill_id: 'a', amount: '800.25' }, { bill_id: 'b', amount: '199.75' }] };
const plan = { ...request, id: 'plan', status: 'waiting', bills_total: '1000.00', bank_transaction_id: null,
  created_by: 'maker', sent_by: 'maker', signoff_by: 'reviewer', signoff_at: '2026-11-16T14:00:00Z' };

function fixture(fail) {
  const saved = structuredClone(plan);
  const tables = {
    rtm_wire_plans: [saved],
    vendor_bills: ['a', 'b', 'reserved', 'todo', 'disputed', 'other'].map(id => ({
      id, wave_business_id: 'KTC', record_status: 'active', vendor_name: 'Sample Transport',
      currency: 'USD', validation_status: id === 'todo' ? 'pending' : 'validated',
      disputed: id === 'disputed', total_amount: 1000
    })),
    company_bill_links: [{ bill_id: 'other', status: 'active', company_id: 'NEXTRADE_BOOKS' }],
    wire_package_lines: [{ bill_id: 'reserved', is_open: true }],
    vendor_bill_payments: [{ bill_id: 'a', amount: 100 }, { bill_id: 'a', amount: 900, voided: true }]
  };
  const calls = [], scopeDates = [];
  const db = {
    from(table) {
      assert.ok(tables[table], 'unexpected plan query ' + table);
      let rows = tables[table], patch;
      const query = {
        select() { return query; }, order() { return query; },
        eq(k, v) { rows = rows.filter(r => r[k] === v); return query; },
        is(k, v) { return query.eq(k, v); },
        in(k, values) { rows = rows.filter(r => values.includes(r[k])); return query; },
        range(a, b) { rows = rows.slice(a, b + 1); return query; },
        update(fields) { assert.equal(table, 'rtm_wire_plans'); patch = fields; return query; },
        then(resolve) {
          if (patch) rows.forEach(r => Object.assign(r, patch));
          resolve({ data: structuredClone(rows), error: null });
        }
      };
      return query;
    },
    async rpc(name, { p }) {
      calls.push({ name, p, claimed: saved.bank_transaction_id });
      if (fail === 'guard') return { error: { message: 'HUB_GUARD: Bill balance changed.' } };
      if (fail === 'interrupted') throw new Error('Connection lost before the response');
      return { data: { id: 'reconciliation', ok: true, funding_pending: 1000 } };
    }
  };
  const modules = {
    './business-of': { US_WAVE_BUSINESS_ID: 'KTC' },
    './vendor-credits-server': { loadBillCredits: async () => ({ byBill: { a: 49.75 } }) },
    './private-accounts-server': { privateScope: async () => ({}), isPrivateRow: () => false },
    './audit-server': { audit: async () => {} },
    './rtm-funding-server': { pooledFundingScope: async (raw, client, scope, paidDate) => {
      scopeDates.push(paidDate);
      if (fail === 'scope') throw new Error('Could not verify funding scope.');
      if (fail === 'missing-history') return { eligible_funding_ids: [], prior_usage: [], funding_lookup_failed: true };
      return { eligible_funding_ids: [], prior_usage: [] };
    } },
    './rtm-bank-reconciliation': require('../src/lib/rtm-bank-reconciliation'),
    './rtm-wire-plan-match': require('../src/lib/rtm-wire-plan-match')
  };
  const server = {};
  new Function('require', 'exports', planCode)(id => {
    assert.ok(modules[id], 'unexpected plan dependency ' + id);
    return modules[id];
  }, server);
  return { server, db, calls, scopeDates, saved };
}

test('pooled USD setup protects bill balances without asking for a transfer', async () => {
  const { server, db, calls } = fixture();
  const waiting = [{ id: 'draft', status: 'draft', allocations: [{ bill_id: 'a', amount: '50.00' }] }];
  const setup = await server.loadRtmSetup(db, db, {}, 'USD', waiting);
  assert.equal(setup.pooled, true);
  assert.deepEqual(setup.funding, []);
  assert.equal(calls.length, 0);
  assert.deepEqual(setup.bills.map(b => b.id).sort(), ['a', 'b', 'reserved']);
  assert.equal(setup.bills.find(b => b.id === 'a').open, 800.25);
  assert.deepEqual(setup.to_validate.map(b => b.id), ['todo']);
  const clean = server.checkNewPlan(request, setup);
  assert.deepEqual(clean.allocations, request.allocations);
  assert.equal(clean.bills_total, '1000.00');
  assert.equal(clean.bank_fee, '10.00');
  const invalid = allocations => assert.ok(server.checkNewPlan({ ...request, allocations }, setup).error);
  invalid([{ bill_id: 'a', amount: '1.00' }, { bill_id: 'a', amount: '2.00' }]);
  for (const amount of ['800.26', '0', '-1', '1.005']) invalid([{ bill_id: 'a', amount }]);
  for (const bill_id of ['reserved', 'todo', 'other', 'disputed']) invalid([{ bill_id, amount: '1' }]);
});

for (const oldSplit of [false, true]) {
  test(oldSplit ? 'old splits become one amount per bill at linkage' : 'a new plan links even without identified KTC funding', async () => {
    const { server, db, saved, calls, scopeDates } = fixture();
    if (oldSplit) saved.allocations = [
      { bill_id: 'a', funding_id: 'old-1', amount: '600.13' },
      { bill_id: 'b', funding_id: 'old-2', amount: '199.75' },
      { bill_id: 'a', funding_id: 'old-2', amount: '200.12' }
    ];
    const original = structuredClone(saved.allocations);
    const result = await server.linkPlanToLine(db, structuredClone(saved), line, { actor: 'maker', auto: oldSplit });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(scopeDates, [line.posted_date], 'scope uses bank posting, not plan date');
    assert.equal(calls.length, 1);
    const { name, p, claimed } = calls[0];
    assert.equal(name, 'hub_rtm_bank_reconcile_pool');
    assert.equal(claimed, line.id);
    assert.equal(p.pool, true);
    assert.equal(p.plan_id, plan.id);
    assert.equal(p.action, 'approve');
    assert.equal(p.actor, 'maker');
    assert.equal(p.already_paid, true);
    assert.equal(p.bank_transaction_id, line.id);
    assert.equal(p.request_id, 'rtmplan:plan:bank-line');
    assert.deepEqual(p.bank_snapshot, bankSnapshot(line));
    assert.deepEqual(p.eligible_funding_ids, []);
    assert.deepEqual(p.prior_usage, []);
    assert.deepEqual(p.allocations, request.allocations);
    assert.equal(Number(p.bank_fee), 25, 'extra RTM debit stays separate from bill portions');
    assert.equal(saved.status, 'linked');
    assert.equal(saved.reconciliation_id, 'reconciliation');
    assert.deepEqual(saved.allocations, original, 'signed history is preserved');
    const retry = await server.linkPlanToLine(db, plan, line, { actor: 'other', auto: false });
    assert.equal(retry.ok, false);
    assert.equal(calls.length, 1, 'a stale caller cannot reclaim a linked plan');
  });
}

test('missing history permits the confirmed wire link with no assumed KTC funding', async () => {
  const { server, db, saved, calls } = fixture('missing-history');
  const result = await server.linkPlanToLine(db, plan, line, { actor: 'maker', auto: true });
  assert.equal(result.ok, true);
  assert.equal(saved.status, 'linked');
  assert.equal(calls[0].p.funding_lookup_failed, true);
  assert.deepEqual(calls[0].p.eligible_funding_ids, []);
});

test('a scope exception occurs before the bank line is claimed', async () => {
  const { server, db, saved, calls } = fixture('scope');
  await assert.rejects(server.linkPlanToLine(db, plan, line, { actor: 'maker', auto: true }), /funding scope/);
  assert.equal(saved.bank_transaction_id, null);
  assert.equal(calls.length, 0);
});

test('a rejected reconciliation frees its claim for retry', async () => {
  const { server, db, saved, calls } = fixture('guard');
  const result = await server.linkPlanToLine(db, plan, line, { actor: 'maker', auto: true });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'Bill balance changed.');
  assert.equal(calls[0].claimed, line.id);
  assert.equal(saved.status, 'waiting');
  assert.equal(saved.bank_transaction_id, null);
  assert.equal(saved.reconciliation_id, undefined);
});

test('interrupted RPC may have committed, so recovery retains the claim', async () => {
  const { server, db, saved, calls } = fixture('interrupted');
  const result = await server.linkPlanToLine(db, plan, line, { actor: 'maker', auto: true });
  assert.equal(result.ok, false);
  assert.equal(saved.status, 'waiting');
  assert.equal(saved.bank_transaction_id, line.id);
  await server.linkPlanToLine(db, plan, line, { actor: 'maker', auto: true });
  assert.equal(calls.length, 1);
});
