// Offline cron fixture. Exercise the actual feed, order evaluator, badges and delivery RPC mapper.
const assert = require('node:assert/strict');
const Module = require('node:module');
require('sucrase/register');

const latest = '2026-12-15 14:30:00';
const feed = {
  ok: true, source: 'nextrade-live', status_history: [],
  orders: [1, 2, 3].map(id => ({ id, status: 'preload', release_number: '1001-100' + id })),
  requirements: [
    { order_id: 1, order_status: 'shipping_in_process', america_reference: '1001-1001-1883', updated_at: latest, unrelated: 'omit' },
    { order_id: 1, order_status: 'shipping_in_process', america_reference: '1700', updated_at: '2026-11-15 14:30:00' },
    { order_id: 2, order_status: 'shipping_in_process', america_reference: '1884', updated_at: latest },
  ]
};
Object.assign(process.env, {
  VERCEL_ENV: 'production', CRON_SECRET: 'fixture-cron', NEXTRADE_FEED_ALLOW_LIVE: 'yes',
  NEXTRADE_FEED_URL: 'https://nextradeindustries.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 'fixture-token'
});
global.fetch = async url => {
  assert.equal(url, process.env.NEXTRADE_FEED_URL + '?shipped_since=2024-01-01');
  return Response.json(feed);
};

let observed, evaluated;
const db = {
  from(table) {
    const chain = { data: [], error: null };
    for (const method of ['select','eq','is','in','not','range','order','abortSignal']) chain[method] = () => chain;
    if (table === 'order_review_runs') {
      chain.insert = chain.update = () => chain;
      chain.single = () => ({ data: { id: 'fixture' } });
    }
    return chain;
  },
  rpc(name, payload) {
    if (name === 'observe_work_delivery_24') observed = payload.p_rows;
    return { abortSignal: async () => ({ error: null }) };
  }
};
const stub = new Module(require.resolve('@supabase/supabase-js'));
stub.loaded = true;
stub.exports = { createClient: () => db };
require.cache[stub.id] = stub;
const observer = require('../src/lib/observe-delivery-24');
const actual = observer.observeOrderTiming;
observer.observeOrderTiming = (db, all) => {
  evaluated = all.orders;
  return actual(db, all);
};
const { GET } = require('../src/app/api/accounting/order-monitor/route');

(async () => {
  const res = await GET(new Request('https://example.test/api/accounting/order-monitor?job=deadline', {
    headers: { authorization: 'Bearer fixture-cron' }
  }));
  const body = await res.json();
  assert.equal(body.ok, true, body.error);
  assert.equal(body.summary.orders, 3);
  assert.deepEqual(observed.map(row => [row.id, row.release, row.ref, row.stamp]), [
    ['1', '1001-1001', '1001-1001-1883', latest],
    ['2', '1001-1002', '1884', latest],
    ['3', '1001-1003', null, null]
  ]);
  assert.deepEqual(evaluated.map(ev => ev.america_match?.number), [1883, 1884, undefined]);
  assert.doesNotMatch(JSON.stringify(evaluated), /"reference_row"/);
  assert.deepEqual(Object.keys(evaluated[0].reference_row).sort(), ['america_reference', 'updated_at']);
  console.log('PASS cron keeps current Warehouse references for delivery observations without serializing the private row');
})().catch(error => { console.error(error); process.exitCode = 1; });
