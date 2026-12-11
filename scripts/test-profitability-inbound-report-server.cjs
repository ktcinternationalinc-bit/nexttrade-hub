const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { transform } = require('sucrase');
require('sucrase/register');
const filename = path.resolve(__dirname, '../src/lib/profitability-inbound-report-server.js');
const source = 'nextrade-live';
let events, evidence, feed, resolver;
const deps = {
  './profitability-inbound-mappings-server': {
    readInboundPages: require('../src/lib/profitability-inbound-mappings-server').readInboundPages,
    inboundMappingError: (message, status) => Object.assign(new Error(message), { status }),
    loadInboundMappingEvidence: async (db, scope) => { events.push({ kind: 'mapping', scope }); if (evidence instanceof Error) throw evidence; return evidence; },
  },
  './profitability-inbound-order-server': { resolveInboundOrderEvidence: args => { events.push({ kind: 'resolve', args }); return resolver(args); } },
  './weight-check-feed-server': { receiptsFeedConfig: () => feed },
};
const mod = new Module(filename, module); mod.filename = filename; mod.paths = module.paths;
mod.require = name => { assert.ok(deps[name], name); return deps[name]; };
mod._compile(transform(fs.readFileSync(filename, 'utf8'), { transforms: ['imports'] }).code, filename);
const { loadInboundReportContext } = mod.exports;
const rows = count => Array.from({ length: count }, (_, i) => ({ id: i + 1, source, section: 'main', order_id: i + 1, in_latest_feed: true, superseded: false }));
function setup() {
  events = []; feed = { source }; evidence = { receiptVersions: [], calculated: { orders: [] }, bills: [] };
  resolver = ({ orderIds }) => orderIds.map(order_id => ({ order_id, usable_for_costing: false }));
}
function db(reads = [], failPage = null) { return { from(table) {
  assert.equal(table, 'pnl_inbound_order_reads');
  const query = { select: () => query, eq: (field, value) => { assert.equal(field, 'source'); assert.equal(value, source); return query; },
    order: () => query, range: async (from, to) => {
      events.push({ kind: 'read', from, to });
      return from === failPage ? { error: { message: 'synthetic' } } : { data: reads.slice(from, to + 1) };
    } };
  return query;
} }; }
const run = (database, extra = {}) => loadInboundReportContext(database, { warehouseRows: rows(1), warehouseSource: source,
  floor: '2025-01-01', env: { PNL_INBOUND_RECEIPT_COSTS: 'yes' }, ...extra });
let passed = 0;
async function test(name, fn) { setup(); await fn(); console.log('ok ' + ++passed + ' - ' + name); }
(async () => {
  await test('release gate off makes no source/database calls', async () => {
    assert.equal(await run(null, { env: {} }), null); assert.deepEqual(events, []);
  });
  await test('only explicit yes activates receipt calculations', async () => {
    for (const value of ['true', '1', 'YES', 'no']) assert.equal(await run(null, { env: { PNL_INBOUND_RECEIPT_COSTS: value } }), null);
    assert.deepEqual(events, []);
  });
  await test('source mismatch fails before source reads', async () => {
    await assert.rejects(run(null, { warehouseSource: 'nextrade-staging' }), /sources do not agree/); assert.equal(events.length, 0);
  });
  await test('invalid feed configuration fails before reads', async () => {
    feed = { error: 'synthetic token unavailable' }; await assert.rejects(run(null), /sources do not agree/); assert.equal(events.length, 0);
  });
  await test('loader receives the authorized floor and exact source', async () => {
    await run(db()); assert.deepEqual(events[0].scope, { source, floor: '2025-01-01', strict: false });
  });
  await test('uninstalled or failed mapping source never silently falls back', async () => {
    evidence = new Error('not installed'); await assert.rejects(run(db()), /not installed/); assert.equal(events.length, 1);
  });
  await test('251 proof rows require a second page', async () => {
    await run(db(rows(251))); assert.equal(events.filter(e => e.kind === 'read').length, 2);
    assert.equal(events.find(e => e.kind === 'resolve').args.reads.length, 251);
  });
  await test('later proof page failure cannot produce partial costs', async () => {
    await assert.rejects(run(db(rows(251), 250)), /No partial result/); assert.ok(!events.some(e => e.kind === 'resolve'));
  });
  await test('full read limit fails closed', async () => {
    await assert.rejects(run(db(rows(20000))), /safe read limit/); assert.ok(!events.some(e => e.kind === 'resolve'));
  });
  await test('proof resolution batches canonical orders at 100', async () => {
    const result = await run(db(), { warehouseRows: rows(201) });
    assert.deepEqual(events.filter(e => e.kind === 'resolve').map(e => e.args.orderIds.length), [100, 100, 1]);
    assert.equal(result.proofs.length, 201);
  });
  await test('other sources, obsolete and superseded orders cannot request proofs', async () => {
    const result = await run(db(), { warehouseRows: [...rows(1), ...rows(4).map((row, i) => ({ ...row, order_id: i + 2,
      ...[{ source: 'nextrade-staging' }, { section: 'obsolete' }, { superseded: true }, { in_latest_feed: false }][i] }))] });
    assert.deepEqual(result.proofs.map(p => p.order_id), ['1']);
  });
  await test('invalid current identity cannot produce a partial report', async () => {
    await assert.rejects(run(db(), { warehouseRows: [{ ...rows(1)[0], order_id: 'draft' }] }), /identity/);
  });
  await test('failed saved proof remains unusable, not guessed from receipt count', async () => {
    const result = await run(db()); assert.equal(result.proofs[0].usable_for_costing, false);
  });
  await test('output shares exact calculated evidence without writes or network', async () => {
    const result = await run(db()); assert.equal(result.calculated, evidence.calculated); assert.equal(result.bills, evidence.bills);
    assert.ok(events.every(e => ['mapping', 'read', 'resolve'].includes(e.kind)));
  });
  console.log(passed + '/' + passed + ' PASS');
})().catch(error => { console.error(error); process.exitCode = 1; });
