// RTM Wires — a wire set up BEFORE the bank line (Max, 6 Dec 2026: "create the wire there and select the exact ones and the
// amount, and then you will look for those bank feeds, and you'll automatically connect it when the bank feed appears").
// The REAL matcher + server library on a small in-memory database (synthetic names only — the repo is public). The database
// function hub_rtm_bank_reconcile_pool is played by a stand-in that records what it was asked. Plus wiring checks on the route, the
// bank sync, the statement import, the bank-line way and the RTM Wires screen. No network, no live data, no SQL.
// Run: node __tests__/test-rtm-wire-plans.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { transform } = require('sucrase');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const US = 'US-BOOKS';

function loader(stubs) {
  const modules = new Map();
  function load(file) {
    file = path.resolve(ROOT, file);
    if (modules.has(file)) return modules.get(file).exports;
    const code = transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code;
    const mod = { exports: {} }; modules.set(file, mod);
    function req(name) {
      const base = path.basename(name).replace(/\.js$/, '');
      if (stubs[base]) return stubs[base];
      if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name.endsWith('.js') ? name : name + '.js'));
      throw new Error('unexpected import ' + name);
    }
    new Function('require', 'module', 'exports', code)(req, mod, mod.exports);
    return mod.exports;
  }
  return load;
}

// --- a tiny database: select / insert / update with eq, is, in, gte, order, range, limit, maybeSingle, single ---------------------
function memdb(tables, rpcs) {
  const calls = [];
  function from(table) {
    const q = { table, op: 'select', filters: [], payload: null, one: null, lim: null };
    const api = {
      select() { return api; }, order() { return api; },
      eq(f, v) { q.filters.push(r => r[f] === v); return api; },
      is(f, v) { q.filters.push(r => (r[f] ?? null) === v); return api; },
      in(f, v) { q.filters.push(r => v.includes(r[f])); return api; },
      gte(f, v) { q.filters.push(r => r[f] != null && r[f] >= v); return api; },
      limit(n) { q.lim = n; return api; },
      range(a, b) { q.range = [a, b]; return api; },
      update(p) { q.op = 'update'; q.payload = p; return api; },
      insert(p) { q.op = 'insert'; q.payload = p; return api; },
      maybeSingle() { q.one = 'maybe'; return api; }, single() { q.one = 'single'; return api; },
      then(res, rej) { return Promise.resolve(run()).then(res, rej); },
    };
    function run() {
      calls.push({ table, op: q.op });
      const rows = tables[table] || (tables[table] = []);
      if (q.op === 'insert') {
        const list = (Array.isArray(q.payload) ? q.payload : [q.payload]).map(r => Object.assign({ id: 'id-' + table + '-' + (rows.length + 1), created_at: '2026-12-06T10:00:00Z', updated_at: '2026-12-06T10:00:00Z', status: 'waiting', bank_transaction_id: null }, structuredClone(r)));
        if (table === 'rtm_wire_plans') list.forEach(r => { if (!Array.isArray(r.allocations) || !r.allocations.length) throw new Error('check violated'); });
        rows.push(...list);
        return { data: q.one ? list[0] : list, error: null };
      }
      let hit = rows.filter(r => q.filters.every(f => f(r)));
      if (q.op === 'update') {
        if (table === 'rtm_wire_plans' && q.payload.bank_transaction_id) {
          const clash = rows.some(r => r.bank_transaction_id === q.payload.bank_transaction_id && r.status !== 'cancelled' && !hit.includes(r));
          if (clash) return { data: null, error: { message: 'duplicate key value violates unique constraint "rtm_wire_plans_one_bank_line"' } };
        }
        hit.forEach(r => Object.assign(r, structuredClone(q.payload)));
        return { data: hit.map(r => ({ id: r.id })), error: null };
      }
      if (q.range) hit = hit.slice(q.range[0], q.range[1] + 1);
      if (q.lim) hit = hit.slice(0, q.lim);
      if (q.one) return { data: hit[0] ? structuredClone(hit[0]) : null, error: null };
      return { data: structuredClone(hit), error: null };
    }
    return api;
  }
  return { from, calls, rpc: async (name, args) => { calls.push({ rpc: name, args }); return rpcs[name](args); } };
}

const load = loader({
  'business-of': { US_WAVE_BUSINESS_ID: US },
  'private-accounts-server': { privateScope: async () => ({}), isPrivateRow: (row, scope) => !!(scope && scope.hidden && scope.hidden[row.account_id]) },
  'rtm-funding-server': { pooledFundingScope: async () => ({ eligible_funding_ids: ['visible'], prior_usage: [] }) },
  'vendor-credits-server': { loadBillCredits: async () => ({ byBill: {} }) },
  'audit-server': { audit: async () => {} },
});
const M = load('src/lib/rtm-wire-plan-match.js');
const S = load('src/lib/rtm-wire-plan-server.js');

const line = (id, date, amount, name, extra) => Object.assign({ id, date, posted_date: date, amount_abs: amount, iso_currency: 'USD', name, merchant_name: '', account_id: 'acct-rtm', wave_business_id: 'RTM_BOOKS', direction: 'out', pending: false, review_status: null, transfer_group_id: null, matched_invoice_id: null }, extra || {});
const plan = (id, wire_date, total, fee, vendors, extra) => Object.assign({ id, status: 'waiting', wire_date, currency: 'USD', bills_total: total, bank_fee: fee, vendors }, extra || {});

test('matcher: same amount to the cent links by itself; nothing yet = waits', () => {
  const d = M.decideRtmWirePlans([plan('p1', '2026-12-01', 10000, 25, ['Acme Paper Mills'])], [line('L1', '2026-12-03', 10025, 'WIRE TO OTHER')], '2026-12-06', {});
  assert.equal(d[0].decision, 'auto'); assert.equal(d[0].line_id, 'L1'); assert.equal(d[0].extra, 0);
  const none = M.decideRtmWirePlans([plan('p1', '2026-12-01', 10000, 25, [])], [line('L1', '2026-12-03', 9999.99, 'x')], '2026-12-06', {});
  assert.equal(none[0].decision, 'none');
});

test('matcher: up to $100 over is an extra charge, $100.01 over is not', () => {
  const ok = M.decideRtmWirePlans([plan('p1', '2026-12-01', 5000, 0, [])], [line('L1', '2026-12-02', 5100, 'x')], '2026-12-06', {});
  assert.equal(ok[0].decision, 'auto'); assert.equal(ok[0].extra, 100);
  const over = M.decideRtmWirePlans([plan('p1', '2026-12-01', 5000, 0, [])], [line('L1', '2026-12-02', 5100.01, 'x')], '2026-12-06', {});
  assert.equal(over[0].decision, 'none');
});

test('matcher: nearest the wire date, 4 months back counts, older or future lines do not', () => {
  const lines = [line('far', '2026-08-05', 700, 'x'), line('near', '2026-11-28', 700, 'x'), line('old', '2026-07-01', 700, 'x'), line('future', '2026-12-20', 700, 'x')];
  const d = M.decideRtmWirePlans([plan('p1', '2026-12-01', 700, 0, [])], lines, '2026-12-06', {});
  assert.equal(d[0].line_id, 'near');
  assert.deepEqual(d[0].candidates.map(c => c.id).sort(), ['far', 'near']);
});

test('matcher: a line naming the vendor wins; two lines equally near → a person picks', () => {
  const named = M.decideRtmWirePlans([plan('p1', '2026-12-01', 900, 0, ['Zenith Fibre Co'])], [line('a', '2026-12-01', 900, 'WIRE A/C: OTHER'), line('b', '2026-12-04', 900, 'WIRE A/C: ZENITH FIBRE')], '2026-12-06', {});
  assert.equal(named[0].line_id, 'b');
  const tie = M.decideRtmWirePlans([plan('p1', '2026-12-03', 900, 0, [])], [line('a', '2026-12-01', 900, 'x'), line('b', '2026-12-05', 900, 'y')], '2026-12-06', {});
  assert.equal(tie[0].decision, 'person');
});

test('matcher: a line two waiting wires could both be → a person picks; used / pending / money-in lines never count', () => {
  const two = M.decideRtmWirePlans([plan('p1', '2026-12-01', 400, 0, []), plan('p2', '2026-12-02', 400, 0, [])], [line('a', '2026-12-02', 400, 'x')], '2026-12-06', {});
  assert.deepEqual(two.map(d => d.decision), ['person', 'person']);
  const bad = [line('used', '2026-12-02', 400, 'x'), line('pend', '2026-12-02', 400, 'x', { pending: true }), line('in', '2026-12-02', 400, 'x', { direction: 'in' }), line('dup', '2026-12-02', 400, 'x', { review_status: 'duplicate' })];
  const d = M.decideRtmWirePlans([plan('p1', '2026-12-01', 400, 0, [])], bad, '2026-12-06', { used: 1 });
  assert.equal(d[0].decision, 'none');
});

test('vendor words skip generic words', () => {
  assert.deepEqual(M.vendorWords('Acme Logistics Inc'), ['ACME']);
  assert.equal(M.lineNamesVendor({ name: 'ONLINE DOMESTIC WIRE TRANSFER A/C: ACME PAPER' }, ['Acme Paper LLC']), true);
  assert.equal(M.lineNamesVendor({ name: 'ONLINE DOMESTIC WIRE TRANSFER' }, ['Acme Logistics Inc']), false);
});

const setup = {
  bills: [{ id: 'b1', vendor_name: 'Acme Paper', bill_number: 'A-1', open: 1000, reserved: false }, { id: 'b2', vendor_name: 'Zenith Fibre', bill_number: 'Z-9', open: 250, reserved: true }],
  funding: [{ id: 'f1', date: '2026-11-20', unallocated: 800 }, { id: 'f2', date: '2026-11-25', unallocated: 5000 }],
};

test('a pooled plan accepts a bill without a transfer and checks its open balance', () => {
  const pooled = { ...setup, pooled: true, funding: [] };
  const body = { wire_date: '2026-12-06', note: 'December wire', allocations: [{ bill_id: 'b1', amount: '1000.00' }] };
  assert.deepEqual(S.checkNewPlan(body, pooled).allocations, body.allocations);
  assert.ok(S.checkNewPlan({ ...body, allocations: [{ bill_id: 'b1', amount: '1000.01' }] }, pooled).error);
});

test('legacy setup: exact bills, amounts within what is open and what the funding has left', () => {
  const ok = S.checkNewPlan({ wire_date: '2026-12-06', note: 'December RTM wire', bank_fee: '25', allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '600' }, { bill_id: 'b1', funding_id: 'f2', amount: '400' }] }, setup);
  assert.equal(ok.error, undefined); assert.equal(ok.bills_total, '1000.00'); assert.equal(ok.bank_fee, '25.00');
  assert.match(S.checkNewPlan({ wire_date: '2026-12-06', note: 'x wire', allocations: [{ bill_id: 'b1', funding_id: 'f2', amount: '1000.01' }] }, setup).error, /more than what is still open/);
  assert.match(S.checkNewPlan({ wire_date: '2026-12-06', note: 'x wire', allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '800.01' }] }, setup).error, /has only \$800.00 left/);
  assert.match(S.checkNewPlan({ wire_date: '2026-12-06', note: 'x wire', allocations: [{ bill_id: 'b2', funding_id: 'f2', amount: '10' }] }, setup).error, /open wire/);
  assert.match(S.checkNewPlan({ wire_date: '2026-12-06', note: 'x wire', allocations: [{ bill_id: 'zz', funding_id: 'f2', amount: '10' }] }, setup).error, /no longer payable/);
  assert.match(S.checkNewPlan({ wire_date: '', note: 'x wire', allocations: [{ bill_id: 'b1', funding_id: 'f2', amount: '10' }] }, setup).error, /wire date/);
  assert.match(S.checkNewPlan({ wire_date: '2026-12-06', note: 'x', allocations: [{ bill_id: 'b1', funding_id: 'f2', amount: '10' }] }, setup).error, /note/);
  assert.match(S.checkNewPlan({ wire_date: '2026-12-06', note: 'x wire', allocations: [{ bill_id: 'b1', funding_id: 'f2', amount: '10' }, { bill_id: 'b1', funding_id: 'f2', amount: '5' }] }, setup).error, /twice/);
});

test('waiting wires hold their bills and funding; linked / cancelled ones do not', () => {
  const w = S.waitingPortions([
    { id: 'p1', status: 'waiting', allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '100.50' }] },
    { id: 'p2', status: 'linked', allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '999' }] },
    { id: 'p3', status: 'waiting', allocations: [{ bill_id: 'b1', funding_id: 'f2', amount: '10' }] },
  ]);
  assert.deepEqual(w.byBill, { b1: 11050 }); assert.deepEqual(w.byFunding, { f1: 10050, f2: 1000 });
});

function world() {
  const tables = {
    rtm_wire_plans: [{ id: 'p1', created_by: 'u-maker', status: 'waiting', wire_date: '2026-12-01', currency: 'USD', bills_total: 1000, bank_fee: 25, note: 'December RTM wire', bank_transaction_id: null, updated_at: '2026-12-06T10:00:00Z',
      allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '1000.00' }] }],
    vendor_bills: [{ id: 'b1', vendor_name: 'Acme Paper' }],
    bank_transactions: [line('L1', new Date().toISOString().substring(0, 10), 1050, 'ONLINE DOMESTIC WIRE TRANSFER A/C: ACME PAPER')],
    rtm_bank_reconciliations: [], vendor_bill_payments: [], wire_packages: [], plaid_accounts: [],
  };
  const rpcs = { hub_rtm_bank_reconcile_pool: () => ({ data: { ok: true, id: 'rec-1' }, error: null }) };
  return { tables, rpcs, db: memdb(tables, rpcs) };
}

test('the bank line arrives → linked via the pool, the extra $25 counted as RTM fee', async () => {
  const w = world();
  const r = await S.autoLinkRtmWirePlans(w.db, {});
  assert.equal(r.linked.length, 1);
  const call = w.db.calls.find(c => c.rpc === 'hub_rtm_bank_reconcile_pool');
  assert.equal(call.args.p.pool, true); assert.equal(call.args.p.plan_id, 'p1');
  assert.deepEqual(call.args.p.eligible_funding_ids, ['visible']);
  assert.equal(call.args.p.action, 'approve'); assert.equal(call.args.p.already_paid, true);
  assert.equal(call.args.p.bank_fee, '50.00'); assert.equal(call.args.p.actor, 'u-maker');
  assert.equal(call.args.p.request_id, 'rtmplan:p1:L1');
  assert.deepEqual(call.args.p.allocations, [{ bill_id: 'b1', amount: '1000.00' }]);
  assert.deepEqual(Object.keys(call.args.p.bank_snapshot).sort(), ['account_id', 'amount', 'currency', 'date', 'name']);
  const p = w.tables.rtm_wire_plans[0];
  assert.equal(p.status, 'linked'); assert.equal(p.bank_transaction_id, 'L1'); assert.equal(p.reconciliation_id, 'rec-1'); assert.equal(p.linked_auto, true); assert.equal(p.extra_charge, 25);
  const again = await S.autoLinkRtmWirePlans(w.db, {});
  assert.equal(again.linked.length, 0);
  assert.equal(w.db.calls.filter(c => c.rpc).length, 1);
});

test('the database refuses (e.g. bill paid another way) → nothing recorded, the line let go, the reason kept for a person', async () => {
  const w = world();
  w.rpcs.hub_rtm_bank_reconcile_pool = () => ({ data: null, error: { message: 'HUB_GUARD: allocation exceeds the bill balance.' } });
  const r = await S.autoLinkRtmWirePlans(w.db, {});
  assert.equal(r.linked.length, 0); assert.equal(r.needs_person, 1);
  const p = w.tables.rtm_wire_plans[0];
  assert.equal(p.status, 'waiting'); assert.equal(p.bank_transaction_id, null);
  assert.equal(p.last_check.decision, 'failed'); assert.equal(p.last_check.why, 'allocation exceeds the bill balance.');
});

test('a bank line already reconciled, paying bills or on a card is never used', async () => {
  for (const mark of ['rec', 'pay', 'card']) {
    const w = world();
    if (mark === 'rec') w.tables.rtm_bank_reconciliations.push({ id: 'r0', bank_transaction_id: 'L1', reversed_at: null });
    if (mark === 'pay') w.tables.vendor_bill_payments.push({ id: 'pp', bank_transaction_id: 'L1', voided: false });
    if (mark === 'card') w.tables.plaid_accounts.push({ plaid_account_id: 'acct-rtm', type: 'credit' });
    const r = await S.autoLinkRtmWirePlans(w.db, {});
    assert.equal(r.linked.length, 0, mark); assert.equal(w.db.calls.filter(c => c.rpc).length, 0, mark);
  }
});

test('a person links the wrong amount → refused before anything is written', async () => {
  const w = world();
  const r = await S.linkPlanToLine(w.db, w.tables.rtm_wire_plans[0], line('L9', '2026-12-02', 2000, 'x'), { actor: 'u-person', auto: false });
  assert.equal(r.ok, false); assert.match(r.error, /must be the same, or up to \$100 more/);
  assert.equal(w.db.calls.length, 0);
});

test('two runs at once: the second cannot claim the same wire', async () => {
  const w = world();
  w.tables.rtm_wire_plans[0].bank_transaction_id = 'L-other';
  const r = await S.linkPlanToLine(w.db, Object.assign({}, w.tables.rtm_wire_plans[0], { bank_transaction_id: null }), w.tables.bank_transactions[0], { actor: 'u', auto: true });
  assert.equal(r.ok, false); assert.equal(w.db.calls.filter(c => c.rpc).length, 0);
});

test('a run that stopped after the database recorded it is finished on the next look', async () => {
  const w = world();
  w.tables.rtm_wire_plans[0].bank_transaction_id = 'L1';
  w.tables.rtm_bank_reconciliations.push({ id: 'rec-9', bank_transaction_id: 'L1', request_id: 'rtmplan:p1:L1', reversed_at: null });
  await S.autoLinkRtmWirePlans(w.db, {});
  assert.equal(w.tables.rtm_wire_plans[0].status, 'linked'); assert.equal(w.tables.rtm_wire_plans[0].reconciliation_id, 'rec-9');
  assert.equal(w.db.calls.filter(c => c.rpc).length, 0);
});

test('table not installed → the callers carry on (fail-soft), nothing linked', async () => {
  const db = { from: () => ({ select() { return this; }, eq() { return this; }, in() { return this; }, order() { return Promise.resolve({ data: null, error: { code: '42P01', message: 'relation "rtm_wire_plans" does not exist' } }); } }) };
  const r = await S.autoLinkRtmWirePlans(db, {});
  assert.equal(r.missing, true); assert.equal(r.linked.length, 0);
});

test('wiring: route, bank sync, statement import, bank-line way, screen, SQL', () => {
  const route = read('src/app/api/accounting/rtm-wire-plans/route.js');
  assert.match(route, /export async function POST/);
  for (const a of ['list', 'setup', 'create', 'link', 'cancel']) assert.ok(route.includes("'" + a + "'"), a);
  assert.match(route, /company\.rtm\.manage[\s\S]*advances\.manage[\s\S]*bills\.manage/);
  assert.match(route, /import \{[^}]*autoLinkRtmWirePlans[^}]*\} from '..\/..\/..\/..\/lib\/rtm-wire-plan-server'/);
  assert.doesNotMatch(route, /\.delete\(/);
  const sync = read('src/app/api/plaid/transactions/route.js');
  assert.match(sync, /^import \{ autoLinkRtmWirePlans \} from '..\/..\/..\/..\/lib\/rtm-wire-plan-server';/m);
  assert.match(sync, /rtmWires = await autoLinkRtmWirePlans\(supabase/);
  const imp = read('src/app/api/accounting/statement-import/route.js');
  assert.match(imp, /^import \{ autoLinkRtmWirePlans \} from '..\/..\/..\/..\/lib\/rtm-wire-plan-server';/m);
  assert.match(imp, /silo === 'RTM_BOOKS'\) \{ try \{ rtmW = await autoLinkRtmWirePlans\(d/);
  const rec = read('src/app/api/accounting/rtm-bank-reconciliation/route.js');
  assert.match(rec, /^import \{ loadWaitingPlans, waitingPortions \} from '..\/..\/..\/..\/lib\/rtm-wire-plan-server';/m);
  assert.match(rec, /Object\.keys\(promised\.byBill\)\.forEach\(id => reserved\.add\(id\)\)/);
  assert.match(rec, /promised\.byFunding\[f\.id\]/);
  const tab = read('src/components/CompanyBooksTab.jsx');
  assert.match(tab, /^import RtmWirePlans from '.\/RtmWirePlans';/m);
  assert.match(tab, /\{rtmWirePortal && !reconciledWires && <RtmWirePlans /);
  const ui = read('src/components/RtmWirePlans.jsx');
  assert.match(ui, /^'use client';/);
  assert.match(ui, /\/api\/accounting\/rtm-wire-plans/);
  assert.match(ui, /^import \{ moneyCents \} from '..\/lib\/rtm-bank-reconciliation';/m);
  const sql = read('sql/rtm-wire-plans.sql');
  assert.match(sql, /enable row level security/); assert.match(sql, /revoke all on public\.rtm_wire_plans from anon, authenticated/);
  assert.match(sql, /before delete on public\.rtm_wire_plans/); assert.match(sql, /before truncate on public\.rtm_wire_plans/);
  assert.match(sql, /rtm_wire_plans_one_bank_line/);
  assert.doesNotMatch(sql, /^\s*(delete|drop table|truncate)\b/im);
});
