// Offline. The only writes are to arrays. No credentials, push devices or network.
require('sucrase/register');
const assert = require('node:assert/strict');
const { observeCanadaInvoices } = require('../src/lib/canada-invoice-alerts-server');
const { ALERT_RECIPIENTS_DEFAULT, invoiceState, releasesOf } = require('../src/lib/order-lifecycle');
const { myAlertList, settleAlerts, alertWaitWords } = require('../src/lib/phone-alerts');
const { alertFacts } = require('../src/lib/phone-alerts-server');
const { alertPoint } = require('../src/lib/alert-point');
const { checkChange } = require('../src/lib/alert-rules');
const { thingsOf } = require('../src/lib/one-list');
const { pointNow } = require('../src/lib/order-point');
const { canCreateInvoice, canViewInvoices } = require('../src/lib/bank-permissions');
const { relKey } = require('../src/lib/profitability');
const original = Date.parse('2026-12-30T15:00:00Z');
const env = { VERCEL_ENV: 'production', CANADA_INVOICE_ALERTS_FROM: new Date(original).toISOString() };
const person = '10000000-0000-4000-8000-000000000001';
const login = ALERT_RECIPIENTS_DEFAULT[2].toLowerCase();
const base = { id: 21, customer_name: 'Sample Textiles', status: 'pending', release_number: '1001-500',
  canada_domestic: 1, is_draft: 0, in_house_order: 0, created_at: '2026-12-30 10:00:00' };
const event = (changes = {}, invoices = []) => {
  const order = { ...base, ...changes };
  const found = invoices.filter(i => [...releasesOf(i.release_number), ...releasesOf(i.po_so_number)].includes(relKey(order.release_number)));
  return { order, invoice: invoiceState(order, found) };
};
const feed = (orders, ms = original) => ({
  cfg: { host: 'nextradeindustries.com', source: 'nextrade-live' },
  feed: { ok: true, source: 'nextrade-live' }, generated_at: new Date(ms).toISOString(), orders
});

function memory() {
  const db = {
    now: original,
    hub_alert_marks: [], hub_loop_events: [], hub_alert_rules_now: [],
    module_permissions: ['orders.monitor', 'invoice.view', 'invoice.create', 'accounting.view'].map(module_name =>
      ({ user_id: person, module_name, has_access: true })),
    users: [{ id: person, email: login, active: true, role: 'team' },
      { id: 'other', email: 'different@example.invalid', active: true, role: 'super_admin' }],
    from(table) {
      assert(Array.isArray(db[table]), 'Unexpected table ' + table);
      const filters = [];
      let limit = Infinity;
      let by;
      return {
        select() { return this; },
        eq(k, v) { filters.push(r => r[k] === v); return this; },
        gt(k, v) { filters.push(r => r[k] > v); return this; },
        order(k) { by = k; return this; },
        ilike(k, v) { filters.push(r => r[k].toLowerCase() === v.toLowerCase()); return this; },
        in(k, arr) { filters.push(r => arr.includes(r[k])); return this; },
        limit(n) { limit = n; return this; },
        async insert(row) {
          assert(['hub_alert_marks', 'hub_loop_events'].includes(table));
          if (table === 'hub_alert_marks' && db[table].some(r => r.mark === row.mark)) return { error: { code: '23505' } };
          if (db.failWrite === table) return { error: { code: 'interrupted' } };
          db[table].push({ ...row, id: db[table].length + 1, at: new Date(db.now).toISOString() });
          return db.lostAnswer === table ? { error: { code: 'timeout' } } : { error: null };
        },
        then(ok) {
          if (db.failRead === table) return ok({ error: { code: 'unavailable' } });
          const found = db[table].filter(r => filters.every(f => f(r)));
          if (by) found.sort((a, b) => a[by] < b[by] ? -1 : a[by] > b[by] ? 1 : 0);
          return ok({ data: found.slice(0, limit) });
        }
      };
    }
  };
  return db;
}
const run = (db, orders = [event()], config = env) => observeCanadaInvoices(db, feed(orders, db.now), config);
async function alerts(db) {
  const list = myAlertList(db.hub_loop_events, person);
  return settleAlerts(list, await alertFacts(db, person, list));
}

// Exercise the real event and scheduled handlers, including their invoice join.
async function monitor() {
  const { FakeDb } = require('./fake-supabase');
  const db = new FakeDb({ hub_alert_marks: [{ cols: ['mark'] }] });
  const sample = memory();
  db.t.users = sample.users;
  db.t.module_permissions = sample.module_permissions;
  db.rpc = () => ({ abortSignal: () => ({ error: null }) });
  const from = db.from;
  db.from = table => {
    const q = from(table);
    q.abortSignal = () => q;
    return q;
  };
  const stub = (module, exports) => {
    const file = require.resolve(module);
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
  };
  stub('@supabase/supabase-js', { createClient: () => db });
  stub('../src/lib/notify-server', { sendAlertEmail: () => assert.fail('Unexpected email') });
  const fake = { ok: true, source: 'nextrade-live', orders: [base], requirements: [], status_history: [] };
  global.fetch = async () => Response.json(fake);
  Object.assign(process.env, env, {
    NEXTRADE_FEED_URL: 'https://nextradeindustries.com/api/hub/shipping', NEXTRADE_FEED_ALLOW_LIVE: 'yes',
    NEXTRADE_FEED_TOKEN: 'offline-only', CRON_SECRET: 'offline-only'
  });
  Date.now = () => original + 60000;
  const route = require('../src/app/api/accounting/order-monitor/route.js');
  const url = 'https://test.invalid/api/accounting/order-monitor';
  const ping = await route.POST(new Request(url, { method: 'POST', headers: { 'x-hub-feed-token': 'offline-only' },
    body: JSON.stringify({ event: 'stage_saved', order_id: base.id }) }));
  const first = await ping.json();
  assert.equal(first.ok, true, first.error);
  assert.equal(first.summary.canada_invoices.created, 1);
  assert.equal(db.t.hub_loop_events[0].person_id, person);
  // FakeDb does not automatically supply the database-generated numeric event ID and time.
  Object.assign(db.t.hub_loop_events[0], { id: 2, at: new Date(Date.now()).toISOString() });
  db.t.hub_loop_events.push({ id: 1, subject: 'LIST:' + person, kind: 'list_on', person_id: person });
  stub('../src/lib/route-guards', { requireSignedIn: async () => ({ db, userId: person }) });
  const inbox = require('../src/app/api/one-list/route.js');
  const readList = async () => (await inbox.POST(new Request('https://test.invalid/api/one-list', {
    method: 'POST', body: JSON.stringify({ action: 'list' })
  }))).json();
  const list = await readList();
  assert.equal(list.ok, true, list.error);
  const item = list.things.find(x => x.key === 'order:21');
  assert.equal(item.open.to, 'order');
  assert.equal(item.open.id, '21');
  assert.equal(item.open.point, 'invoice');
  const actionable = pointNow(item.open.point, { ...base, stage: 'closed', invoice: { state: 'missing_overdue' } });
  assert.equal(actionable.state, 'open');
  assert.equal(actionable.steps[0].go.kind, 'invoices');
  assert.match(actionable.steps[0].text, /1001-500/);
  const access = Object.fromEntries(db.t.module_permissions.map(r => [r.module_name, r.has_access]));
  assert(canViewInvoices(false, access, 'team') && canCreateInvoice(false, access, 'team'));
  db.t.accounting_invoices.push({ id: 8, po_so_number: '1001-444 / 1001-500', record_status: 'active', approval_status: 'draft' });
  const cron = await route.GET(new Request(url + '?job=deadline', { headers: { authorization: 'Bearer offline-only' } }));
  const second = await cron.json();
  assert.equal(second.ok, true, second.error);
  assert.equal(second.summary.canada_invoices.closed, 1);
  db.t.hub_alert_marks.forEach(r => { r.at = r.created_at; });
  assert.equal((await readList()).things.some(x => x.key === 'order:21'), false);
  assert.equal(db.t.hub_loop_events.filter(r => r.kind === 'rang').length, 1);
}

(async () => {
  const priorOrder = { id: 1761, release_number: '1001-1706', status: 'shipped', created_at: '2026-12-29 00:00:00' };
  const replay = memory();
  await run(replay, [event({ ...priorOrder, id: 1762 }), event({ ...priorOrder, release_number: '1001-17060' })]);
  assert.equal(replay.hub_loop_events.length, 0, 'No other historical orders');
  await run(replay, [event(priorOrder)]);
  assert.equal(replay.hub_loop_events.length, 1, 'One approved historical shipment');
  await run(replay, [event(priorOrder)]);
  assert.equal(replay.hub_loop_events.length, 1, 'Do not repeat the reminder');
  const db = memory();
  await run(db, undefined, { ...env, VERCEL_ENV: 'preview' });
  await observeCanadaInvoices(db, { ...feed([event()]), feed: { ok: true, source: 'staging' } }, env);
  await run(db, [
    { created_at: '2026-12-30 09:59:59', updated_at: '2026-12-30 10:00:00' },
    { created_at: 'bad' }, { created_at: '2026-12-30T15:00:01Z' }, { status: 'cancelled' },
    { status: 'unknown' }, { is_draft: 1 }, { in_house_order: 1 },
    { customer_name: 'Test order' }, { release_number: '' }, { canada_domestic: false },
    { canada_domestic: undefined }
  ].map((o, i) => event({ ...o, id: i + 1 })));
  assert.equal(db.hub_alert_marks.length, 0);
  const setting = { kind: 'canada_invoice', on: true, people: null, next: [] };
  assert.equal(checkChange({ ...setting, people: [person] }, { [person]: true }).ok, false);
  assert.equal(checkChange({ ...setting, next: [person] }, { [person]: true }).ok, false);
  assert.equal(checkChange({ ...setting, on: false }, {}).ok, true);
  const paused = memory();
  paused.hub_alert_rules_now.push({ kind: setting.kind, is_on: false });
  assert.equal((await run(paused)).created, 0);
  paused.hub_alert_rules_now[0] = { kind: setting.kind, is_on: true, on_since: new Date(original + 1000).toISOString() };
  paused.now += 60000;
  assert.equal((await run(paused)).created, 0);
  assert.equal((await run(paused, [event({ created_at: '2026-12-30 10:00:02' })])).created, 1);
  const invoice = { record_status: 'active', approval_status: 'draft', number: 'X', po_so_number: '1001-200 / 1001-500' };
  const closed = { status: 'closed', shipped_date: '2026-12-30' };
  const missed = memory();
  assert.equal((await run(missed, [event(closed, [{ ...invoice, record_status: 'inactive' }])])).created, 1);
  assert.equal((await run(missed, [event(closed)])).closed, 0);
  assert.equal((await run(missed, [event({ canada_domestic: null })])).closed, 0);
  assert.equal((await alerts(missed))[0].done_at, null);
  assert.equal((await run(missed, [event(closed, [{ ...invoice, record_status: null }])])).closed, 1);
  assert.equal((await run(memory(), [event(closed, [{ ...invoice, record_status: undefined }])])).created, 0);
  await run(db, [event({}, [invoice])]);
  assert.equal(db.hub_loop_events.length, 0);
  const issued = { created_at: '2026-12-01 08:00:00', released_at: '2026-12-30 10:00:00' };
  const candidate = event(issued, [{ ...invoice, record_status: 'void' }, { ...invoice, po_so_number: '1001-5000' }]);
  await Promise.all([run(db, [candidate]), run(db, [candidate])]);
  assert.equal(db.hub_loop_events.length, 1);
  const [line] = db.hub_loop_events;
  assert.equal(line.person_id, person);
  assert.equal(line.kind, 'rang');
  assert.equal(line.data.devices, 0);
  assert.deepEqual(myAlertList([line], 'other'), []);
  assert.equal(line.data.url, '/?order=21');
  assert.equal(line.data.title, 'Canada domestic inland order 1001-500 was created');
  assert.match(line.data.body, /Sample Textiles.*create the KTC invoice/);
  db.hub_loop_events.push({ id: 2, person_id: person, subject: line.subject, kind: 'opened', at: new Date(original).toISOString() });
  db.now += 16 * 60000;
  await run(db, [event({ release_number: '1001-501' })]);
  const [open] = await alerts(db);
  assert.equal(open.done_at, null);
  assert.equal(open.times, 1);
  assert.equal(alertPoint(open), 'invoice');
  assert.match(alertWaitWords(open.what), /invoice/);
  const list = a => thingsOf({ alerts: [a], tasks: {}, own: {} }, db.now).items;
  assert.equal(list(open)[0].title, 'Order 1001-500');
  assert.equal(list({ ...open, title: 'Canada order 1001-500 was created' })[0].title, 'Order 1001-500');
  assert.equal(list(open)[0].open.id, '21');
  assert.equal((await run(db, [event({}, [invoice])])).closed, 1);
  db.failRead = 'hub_alert_marks';
  assert.equal((await alerts(db))[0].done_at, null);
  db.failRead = '';
  const [done] = await alerts(db);
  assert(done.done_at);
  assert.equal(done.done_how, 'Invoice created');
  assert.equal(list(done).length, 0);
  assert.equal((await run(db)).created, 0);

  const second = memory();
  for (let n = 0; n < 501; n++) second.hub_alert_marks.push({ what: 'canada_invoice', subject: 'CAINV:' + (n + 300), mark: 'a:' + n });
  await run(second, [event({ canada_domestic: 'yes', release_number: '1002-800' })]);
  const actual = { ...invoice, po_so_number: '', release_number: '1002-800, 1002-801', approval_status: 'internal_review' };
  assert.equal((await run(second, [event({ release_number: '1002-800' }, [actual])])).closed, 1);
  for (const change of [{ status: 'cancelled' }, { canada_domestic: 0 }]) {
    const withdraw = memory();
    await run(withdraw);
    assert.equal((await run(withdraw, [event(change)])).closed, 1);
  }
  for (const prevent of [
    d => { d.users[0].active = false; }, d => { d.users[0].role = 'client'; },
    d => { d.module_permissions.find(r => r.module_name === 'invoice.create').has_access = false; },
    d => { d.users[0].email = 'unrelated@example.invalid'; },
    d => { d.users.push({ ...d.users[0], id: 'duplicate' }); },
    d => { d.module_permissions.push({ user_id: person, module_name: 'orders.monitor', has_access: false }); }
  ]) {
    const locked = memory();
    prevent(locked);
    assert.equal((await run(locked)).waiting, 1);
    assert.equal(locked.hub_loop_events.length, 0);
    assert.equal(locked.hub_alert_marks.length, 0);
  }
  for (const fail of ['failWrite', 'lostAnswer']) {
    const retry = memory();
    retry[fail] = 'hub_loop_events';
    await assert.rejects(run(retry));
    retry[fail] = '';
    retry.now += 15 * 60000;
    await Promise.all([run(retry), run(retry)]);
    assert.equal(retry.hub_loop_events.length, 1);
  }
  await monitor();
  console.log('PASS Canada creation, permissions, backlog, draft release, private delivery, retries, deduplication, invoice and withdrawal closure');
})().catch(err => { console.error(err); process.exitCode = 1; });
