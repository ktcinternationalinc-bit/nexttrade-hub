// No network: actual SQL runs only in disposable PGlite.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const babel = require('next/dist/compiled/babel/core');
function load(file, dependencies = {}) {
  const code = babel.transformSync(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    babelrc: false, configFile: false, plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')],
  }).code;
  const exports = {};
  new Function('require', 'exports', code)(name => dependencies[name] || require(name), exports);
  return exports;
}
const server = load('src/lib/profitability-report-selections-server.js');
const perms = load('src/lib/server-permissions.js', {
  './permission-aliases.js': load('src/lib/permission-aliases.js'),
  './bank-visibility.js': { BankVisibilityError: Error }, './work-feed-tasks.js': { COST_ENTRY_PERMISSION: 'pnl.record_costs' },
});
const history = load('src/lib/visibility-window-server.js', { './visibility-window': load('src/lib/visibility-window.js') });
const actor = '11111111-1111-4111-8111-111111111111';
const input = { action: 'set', basis: 'profitability', month: '2026-06', currency: 'USD', kind: 'category', key: 'freight', included: false, revision: 0 };
const document = (extra = {}) => ({ company_id: 'KTC', basis: 'profitability', month: '2026-06', currency: 'USD', revision: 1,
  decisions: { categories: { freight: { included: false, revision: 1 } }, items: {} }, ...extra });
let count = 0;
async function test(name, fn) { await fn(); count++; console.log('PASS ' + name); }

async function routeTests() {
  let ctx = { isSuperAdmin: true }, caller = { userId: actor }, result = { data: [] }, calls = [], windowData = { data: [] };
  const db = {
    from(table) {
      if (table === 'app_settings') {
        const q = { select: () => q, or: () => q, eq: () => q, limit: async () => windowData }; return q;
      }
      assert.equal(table, 'profitability_report_selections'); calls.push(['from', table]);
      const q = {};
      for (const method of ['select', 'eq', 'gte', 'lte', 'order']) q[method] = (...args) => { calls.push([method, ...args]); return q; };
      q.range = async (...args) => { calls.push(['range', ...args]); return typeof result === 'function' ? result(...args) : result; };
      return q;
    },
    async rpc(name, args) { calls.push(['rpc', name, args]); return result; },
  };
  const route = load('src/app/api/accounting/profitability-report-selections/route.js', {
    'next/server': { NextResponse: { json: (data, options) => Response.json(data, options) } },
    '@supabase/supabase-js': { createClient: () => db },
    '../../../../lib/verified-caller': { verifiedCaller: async () => caller },
    '../../../../lib/server-permissions': { ...perms, loadUserPermissions: async () => ctx },
    '../../../../lib/accounting-access': load('src/lib/accounting-access.js'),
    '../../../../lib/visibility-window-server': history,
    '../../../../lib/profitability-report-selections-server': server,
  });
  const originals = [process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY];
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.invalid'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'not-a-real-key';
  async function post(body, status = 200) {
    const response = await route.POST(new Request('http://localhost/api/accounting/profitability-report-selections', { method: 'POST', body: JSON.stringify(body) }));
    const out = await response.json(); assert.equal(response.status, status, JSON.stringify(out));
    assert.equal(response.headers.get('cache-control'), 'private, no-store'); return out;
  }
  const list = { action: 'list', from: '2026-06-01', to: '2026-08-31' };
  const grants = { role: 'admin', isSuperAdmin: false, mp: Object.fromEntries([
    'accounting.clickbooks.access', 'pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
    'accounting.view_totals', 'accounting.view_invoicing', 'accounting.change_dates',
  ].map(key => [key, true])), deny: {} };
  try {
    await test('authentication, every report permission, read failures and super-admin-only writes', async () => {
      calls = []; caller = { error: 'Unauthorized', status: 401 }; await post(list, 401); caller = { userId: actor };
      ctx = { isSuperAdmin: true, readError: 'unavailable' }; await post(list, 503);
      ctx = { role: 'admin', mp: {} }; await post(list, 403);
      for (const key of Object.keys(grants.mp).filter(k => k !== 'accounting.change_dates')) {
        ctx = { ...grants, mp: { ...grants.mp, [key]: false }, deny: { [key]: true } }; await post(list, 403);
      }
      ctx = grants; await post(input, 403); assert.deepEqual(calls, []); ctx = { isSuperAdmin: true };
    });
    await test('bounded request body rejects oversized streams and foreign companies', async () => {
      for (const action of ['unknown', 'delete']) await post({ action }, 400);
      await post({ ...list, company_id: 'NEXTRADE_BOOKS' }, 400);
      await post({ ...list, company: 'Canada' }, 400);
      await post({ ...list, junk: 'x'.repeat(server.REPORT_SELECTION_LIMITS.request_bytes) }, 413);
      await assert.rejects(() => server.readReportSelectionRequest(new Request('http://localhost', { method: 'POST', body: '{}', headers: { 'content-length': '9000' } })), e => e.status === 413);
    });
    await test('set validates boolean, month, basis, currency, revision and prototype keys', async () => {
      calls = [];
      for (const bad of [{ included: 'false' }, { month: '2026-13' }, { month: '2018-12' }, { basis: 'invoice' }, { currency: 'GBP' },
        { revision: -1 }, { revision: 0.5 }, { revision: 2147483647 }, { key: '__proto__' }, { key: 'constructor' }, { key: 'prototype' },
        { key: 'x'.repeat(301) }, { key: ' padded ' }, { key: 'bad\nkey' }]) await post({ ...input, ...bad }, 400);
      assert.deepEqual(calls, []);
    });
    await test('set calls only dedicated RPC with trusted actor/floor/company, returns row document', async () => {
      calls = []; result = { data: { row: document() } };
      const out = await post({ ...input, actor: 'spoof', floor: '1900-01-01', decisions: { items: { injected: true } } });
      assert.equal(out.row.revision, 1); assert.equal(calls.length, 1);
      assert.equal(calls[0][1], 'hub_set_profitability_report_selection');
      assert.deepEqual(calls[0][2].p, { actor, floor: null, company_id: 'KTC', basis: input.basis, month: input.month,
        currency: input.currency, kind: input.kind, key: input.key, included: false, revision: 0 });
    });
    await test('list returns bounded KTC documents only, never reads source monetary tables', async () => {
      calls = []; result = { data: [document()] }; const out = await post(list);
      assert.equal(out.rows.length, 1); assert(out.can_manage); assert.equal(out.decisions_redacted, false);
      assert(calls.some(c => c[0] === 'eq' && c[1] === 'company_id' && c[2] === 'KTC'));
      assert(!calls.find(c => c[0] === 'select')[1].includes('amount'));
      assert.deepEqual(calls.at(-1), ['range', 0, 23]);
    });
    await test('staff cannot see private/payroll item or category keys in separate list API', async () => {
      ctx = grants; result = { data: [document({ decisions: { categories: { payroll: { included: false, revision: 1 } },
        items: { 'private-bank-id': { included: true, revision: 1 } } } })] };
      const out = await post(list); assert(out.decisions_redacted); assert.equal(out.can_manage, false);
      assert.equal(out.rows[0].revision, 1); assert.deepEqual(out.rows[0].decisions, { categories: {}, items: {} });
      assert(!JSON.stringify(out).includes('private-bank-id')); assert(!JSON.stringify(out).includes('payroll'));
      ctx = { isSuperAdmin: true };
    });
    await test('history failures close reads; partial floor months are omitted and writes refused', async () => {
      ctx = grants; calls = []; windowData = { error: { message: 'setting unavailable' } }; await post(list, 503); assert.deepEqual(calls, []);
      windowData = { data: [{ value: { window: 'custom', customFrom: '2026-06-15' } }] };
      result = { data: [document(), document({ month: '2026-07' })] };
      const out = await post(list); assert.deepEqual(out.rows.map(r => r.month), ['2026-07']); assert.equal(out.visibility_floor, '2026-06-15');
      calls = []; await assert.rejects(() => server.setReportSelection(db, input, actor, '2026-06-15'), e => e.status === 403); assert.deepEqual(calls, []);
      await assert.rejects(() => server.loadReportSelections(db, { ...list, floor: 'invalid' }), e => e.status === 503);
      ctx = { isSuperAdmin: true }; result = { data: [document()] }; windowData = { error: { message: 'not read for super admin' } };
      assert.equal((await post(list)).rows.length, 1); windowData = { data: [] };
    });
    await test('pagination reads every page and fails closed on page failure or invalid documents', async () => {
      const data = [];
      for (const month of ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05']) for (const basis of ['profitability', 'cash']) for (const currency of ['USD', 'CAD', 'EUR']) data.push(document({ month, basis, currency }));
      result = (start, end) => ({ data: data.slice(start, end + 1) });
      assert.equal((await server.loadReportSelections(db, { from: '2026-01-15', to: '2026-05-20' })).length, 30);
      result = start => start ? { error: { message: 'secret database error' } } : { data: data.slice(0, 24) };
      await assert.rejects(() => server.loadReportSelections(db, { from: '2026-01-01', to: '2026-05-31' }), e => e.status === 503 && !e.message.includes('secret'));
      result = { data: [document({ decisions: JSON.parse('{"categories":{},"items":{"__proto__":{"included":true,"revision":1}}}') })] };
      await post(list, 503);
    });
    await test('conflict, storage absence and limit errors return actionable sanitized status', async () => {
      for (const [message, status] of [['REPORT_SELECTION_REVISION_CONFLICT', 409], ['REPORT_SELECTION_HISTORY_WINDOW', 403], ['REPORT_SELECTION_LIMIT', 413]]) {
        result = { error: { message: message + ' secret' } }; const out = await post(input, status); assert(!out.error.includes('secret'));
      }
      result = { error: { code: 'PGRST205' } }; await post(list, 503);
      result = { data: { row: document({ revision: 99 }) } }; await post(input, 503);
    });
  } finally {
    for (const [index, key] of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].entries()) {
      if (originals[index] === undefined) delete process.env[key]; else process.env[key] = originals[index];
    }
  }
}

async function sqlTests() {
  let PGlite;
  try { ({ PGlite } = require('@electric-sql/pglite')); }
  catch { ({ PGlite } = createRequire(path.resolve(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite')); }
  const db = new PGlite();
  const run = async (sql, params = []) => (await db.query(sql, params)).rows;
  const set = async (patch = {}) => (await run('select public.hub_set_profitability_report_selection($1::jsonb) result',
    [JSON.stringify({ ...input, actor, floor: null, company_id: 'KTC', ...patch })]))[0].result.row;
  const rows = () => run('select * from public.profitability_report_selections order by month,basis,currency');
  const events = () => run('select * from public.profitability_report_selection_events order by month,basis,currency,revision');
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role; create table public.accounting_invoices(id int, marker text); insert into public.accounting_invoices values(1,'unchanged');");
    const sql = fs.readFileSync(path.join(__dirname, '../sql/profitability-report-selections.sql'), 'utf8');
    await test('actual PostgreSQL migration installs and replays', async () => { await db.exec(sql); await db.exec(sql); });
    await db.exec('set role service_role');
    await test('CAS creation expects zero and every single-entry set stamps the new document revision', async () => {
      await assert.rejects(() => set({ revision: 1 }), /REPORT_SELECTION_REVISION_CONFLICT/);
      const first = await set(); assert.equal(first.revision, 1); assert.deepEqual(first.decisions.categories.freight, { included: false, revision: 1 });
      await assert.rejects(() => set(), /REPORT_SELECTION_REVISION_CONFLICT/);
      const second = await set({ kind: 'item', key: 'bill:synthetic', included: true, revision: 1 });
      assert.equal(second.revision, 2); assert.equal(second.decisions.categories.freight.revision, 1); assert.equal(second.decisions.items['bill:synthetic'].revision, 2);
      const third = await set({ revision: 2 }); assert.equal(third.decisions.categories.freight.revision, 3); assert.equal(third.decisions.items['bill:synthetic'].revision, 2);
      const fourth = await set({ kind: 'item', key: 'bill:synthetic', included: true, revision: 3 });
      assert.equal(fourth.revision, 4); assert.equal(fourth.decisions.items['bill:synthetic'].revision, 4);
    });
    await test('audit records before/after and failed stale mutations leave document/audit unchanged', async () => {
      const audit = await events(), before = await rows(); assert.equal(audit.length, 4);
      assert.equal(audit[0].before_row, null); assert.equal(audit[0].actor_id, actor);
      assert.equal(audit[3].before_row.revision, 3); assert.equal(audit[3].after_row.revision, 4);
      await assert.rejects(() => set({ revision: 2 }), /REPORT_SELECTION_REVISION_CONFLICT/);
      assert.deepEqual(await rows(), before); assert.deepEqual(await events(), audit);
    });
    await test('basis, month and currency are isolated documents; no monetary source writes', async () => {
      for (const patch of [{ basis: 'cash' }, { month: '2026-07' }, { currency: 'CAD' }, { currency: 'EUR' }]) assert.equal((await set(patch)).revision, 1);
      assert.equal((await rows()).length, 5);
    });
    await test('database rejects company, prototype keys, bad types, missing floor and partial history month', async () => {
      const before = await rows(), audit = await events();
      for (const patch of [{ company_id: 'NEXTRADE_BOOKS' }, { key: '__proto__' }, { key: 'constructor' }, { included: 'false' },
        { revision: '4' }, { month: '2026-13' }, { key: 'x'.repeat(301) }, { key: 'x\ny' }, { floor: undefined }]) {
        await assert.rejects(() => set({ revision: 4, ...patch }), /REPORT_SELECTION_INVALID/);
      }
      await assert.rejects(() => set({ revision: 4, floor: '2026-06-02' }), /REPORT_SELECTION_HISTORY_WINDOW/);
      assert.deepEqual(await rows(), before); assert.deepEqual(await events(), audit);
      assert.equal((await set({ revision: 4, floor: '2026-06-01' })).revision, 5);
    });
    await test('document size/count validation and atomic RPC limit failure', async () => {
      const items = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => ['item:' + i, { included: true, revision: 1 }]));
      const d = { categories: {}, items };
      assert.equal((await run('select public.profitability_report_decisions_valid($1::jsonb,1) ok', [JSON.stringify(d)]))[0].ok, true);
      await run("update public.profitability_report_selections set decisions=$1::jsonb where month='2026-07'", [JSON.stringify(d)]);
      const before = await rows(), audit = await events();
      await assert.rejects(() => set({ month: '2026-07', revision: 1, kind: 'item', key: 'one-more' }), /REPORT_SELECTION_LIMIT/);
      assert.deepEqual(await rows(), before); assert.deepEqual(await events(), audit);
      const huge = { categories: {}, items: Object.fromEntries(Array.from({ length: 1000 }, (_, i) => ['x'.repeat(290) + i, { included: false, revision: 1 }])) };
      assert.equal((await run('select public.profitability_report_decisions_valid($1::jsonb,1) ok', [JSON.stringify(huge)]))[0].ok, false);
    });
    await test('audit insertion failure rolls document update back in the same RPC', async () => {
      await db.exec("reset role; create function public.smoke_reject_selection_audit() returns trigger language plpgsql as $$ begin raise exception 'synthetic audit unavailable'; end $$; create trigger smoke_reject_selection_audit before insert on public.profitability_report_selection_events for each row execute function public.smoke_reject_selection_audit(); set role service_role;");
      const before = await rows(), audit = await events();
      await assert.rejects(() => set({ revision: 5 }), /synthetic audit unavailable/);
      assert.deepEqual(await rows(), before); assert.deepEqual(await events(), audit);
      await db.exec('reset role; drop trigger smoke_reject_selection_audit on public.profitability_report_selection_events; drop function public.smoke_reject_selection_audit(); set role service_role;');
    });
    await test('RLS service-only access, no deletes or audit mutation; anon/auth RPC denied', async () => {
      await assert.rejects(() => run('delete from public.profitability_report_selections'), /permission denied/);
      await assert.rejects(() => run('update public.profitability_report_selection_events set included=false'), /permission denied/);
      await assert.rejects(() => run('delete from public.profitability_report_selection_events'), /permission denied/);
      for (const role of ['anon', 'authenticated']) {
        await db.exec('reset role; set role ' + role);
        await assert.rejects(rows, /permission denied/); await assert.rejects(events, /permission denied/); await assert.rejects(() => set(), /permission denied/);
      }
      await db.exec('reset role');
      assert.deepEqual(await run('select * from public.accounting_invoices'), [{ id: 1, marker: 'unchanged' }]);
      assert.equal((await run("select count(*)::int n from pg_class where relname in ('profitability_report_selections','profitability_report_selection_events') and relrowsecurity"))[0].n, 2);
    });
    await test('reusable rollback smoke executes twice and preserves every existing document and audit', async () => {
      const smoke = fs.readFileSync(path.join(__dirname, '../sql/test-profitability-report-selections-rollback.sql'), 'utf8');
      const before = await rows(), audit = await events();
      await db.exec(smoke); await db.exec(smoke);
      assert.deepEqual(await rows(), before); assert.deepEqual(await events(), audit);
    });
  } finally { await db.close(); }
}
(async () => { await routeTests(); await sqlTests(); console.log(count + ' report-selection backend/SQL checks passed (no live calls).'); })()
  .catch(error => { console.error(error); process.exitCode = 1; });
