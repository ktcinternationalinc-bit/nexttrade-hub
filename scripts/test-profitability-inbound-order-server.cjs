const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { transform } = require('sucrase');
const filename = path.resolve(__dirname, '../src/lib/profitability-inbound-order-server.js');
let answer, current, fetches, stores;
const clone = value => JSON.parse(JSON.stringify(value));
const modules = new Map();
function loadLocal(file) {
  file = path.resolve(__dirname, '../src/lib', file);
  if (modules.has(file)) return modules.get(file).exports;
  const local = { exports: {} }; modules.set(file, local);
  const requireLocal = name => {
    if (name === 'crypto') return require('node:crypto');
    assert(name.startsWith('.'), 'Unexpected external dependency: ' + name);
    return loadLocal(path.resolve(path.dirname(file), name.endsWith('.js') ? name : name + '.js'));
  };
  new Function('require', 'module', 'exports', 'fetch', transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code)(
    requireLocal, local, local.exports, () => { throw new Error('No network permitted in server fixtures'); });
  return local.exports;
}
const feed = loadLocal('profitability-inbound-order-feed.js');
const { receiptHash } = loadLocal('weight-check-server.js');
const dependencies = {
  './profitability-inbound-order-feed': { ...feed, fetchInboundOrderReceipts: async () => { fetches++; return clone(answer); } },
  './weight-check-server': { latestVersions: async () => clone(current), receiptHash,
    storeAnswer: async () => { stores++; return { stored_new_versions: 1, unchanged: 0 }; } },
  './profitability-inbound-mappings-server': { inboundMappingError: (message, status = 400) => Object.assign(new Error(message), { status }) },
  './weight-check': loadLocal('weight-check.js'),
  './profitability-report-selections-server': { validSelectionDate: date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') },
  './warehouse-shipping': { isWarehouseTestRow: row => row.flags?.includes('TEST') },
};
const mod = new Module(filename, module);
mod.filename = filename; mod.paths = module.paths;
mod.require = name => { assert.ok(dependencies[name], 'Unexpected dependency ' + name); return dependencies[name]; };
mod._compile(transform(fs.readFileSync(filename, 'utf8'), { transforms: ['imports'] }).code, filename);
const api = mod.exports, source = 'nextrade-live';
// Use the real parser and hash for a whole receipt, including its unsold pallet.
const snapshotTime = '2026-12-03T14:00:01Z';
const fixture = feed.normaliseInboundOrderAnswer({ ok: true, source, mode: 'order_ids', generated_at: snapshotTime,
  truncated: false, truncated_ids: [], items: [],
  order_manifests: [{ order_id: 101, section: 'main', state: 'present', release_number: '1002-1159', status: 'shipped',
    shipped_date: '2026-06-24', is_draft: 0, in_house_order: 0, read_complete: true, link_count: 1,
    links: [{ link_id: 701, receipt_id: 7, scan_in_id: 71 }] }],
  receipts: [{ id: 7, is_draf: 0, receipt_date: '2026-05-20', log_count: 2, item_count: 0,
    warehouse: { id: 1, name: 'Synthetic warehouse' } }],
  logs: [{ id: 71, scan_in_inventory_id: 7, weight: 100, is_scan_out: 1, out_count: 1, out_order_id: 101,
    out_release_number: '1002-1159', out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 },
  { id: 72, scan_in_inventory_id: 7, weight: 200, is_scan_out: 0, out_count: 0 }]
}, { source }, [101], { now: Date.parse(snapshotTime) });
assert.equal(fixture.complete, true);
const order = fixture.orders[0];
const version = { source, receipt_id: '7', version_no: 1, content_hash: receiptHash(fixture.receipts[0]), state: 'present',
  data: clone(fixture.receipts[0]) };
const read = { id: 1, source, requested_order_ids: ['101'], started_at: '2026-12-03T14:00:00Z',
  created_at: '2026-12-03T14:00:05Z', generated_at: '2026-12-03T14:00:01Z', ok: true,
  orders: [order], receipt_versions: [{ receipt_id: '7', version_no: 1, content_hash: version.content_hash }] };
const resolve = (reads = [read], receiptVersions = [version], extra = {}) => api.resolveInboundOrderEvidence({ source, orderIds: ['101'], reads, receiptVersions, ...extra });
let passed = 0;
async function test(name, fn) { await fn(); console.log('ok ' + ++passed + ' - ' + name); }
function fakeDb({ failSave = false, failAudit = false, failFinish = false } = {}) {
  const events = [];
  return { events, from(table) {
    assert.ok(['wc_fetch_runs', 'pnl_inbound_order_reads'].includes(table), 'No accounting writes: ' + table);
    const q = { select: () => q, single: async () => result, eq: () => q, is: async () => result };
    let result;
    return {
      insert(row) {
        events.push({ table, kind: 'insert', row: clone(row) });
        result = { data: { id: table === 'wc_fetch_runs' ? 'run-1' : 2, created_at: new Date().toISOString() }, error: null };
        if (table === 'pnl_inbound_order_reads' && (row.ok && failSave || !row.ok && failAudit)) result = { error: { message: 'synthetic failure' } };
        return Object.assign(q, { then: (yes, no) => Promise.resolve(result).then(yes, no) });
      },
      update(row) { events.push({ table, kind: 'update', row: clone(row) }); result = failFinish ? { error: {} } : { error: null }; return q; },
    };
  } };
}
function setup() {
  fetches = 0; stores = 0;
  current = { 7: clone(version) };
  answer = { ...clone(fixture), generated_at: new Date().toISOString() };
}
const refresh = db => api.refreshInboundOrderEvidence(db, {}, { source, userId: 'actor', orderIds: ['101'] });

async function main() {
  await test('whole dated order proof remains usable as an explicit as-of snapshot', () => {
    const result = resolve()[0]; assert.equal(result.usable_for_costing, true); assert.equal(result.as_of_snapshot, true);
    assert.equal(result.generated_at, read.generated_at);
  });
  await test('missing proof is unknown, never a zero-cost order', () => assert.deepEqual(resolve([])[0].flags, ['order_membership_not_checked']));
  await test('failed latest read blocks older success', () => {
    const result = resolve([read, { ...read, id: 2, ok: false, orders: [], error: 'offline' }])[0];
    assert.equal(result.usable_for_costing, false); assert.ok(result.flags.includes('latest_order_check_failed'));
  });
  for (const [name, patch] of Object.entries({ version: { version_no: 2 }, hash: { content_hash: 'changed' },
    removed: { state: 'removed' }, incomplete: { data: { ...version.data, read_complete: false } }, source: { source: 'nextrade-staging' } })) {
    await test('changed receipt ' + name + ' invalidates attribution', () => assert.ok(resolve([read], [{ ...version, ...patch }])[0].flags.includes('order_receipt_evidence_changed')));
  }
  await test('missing and repeated receipt references are rejected', () => {
    for (const refs of [[], [read.receipt_versions[0], read.receipt_versions[0]]]) assert.ok(resolve([{ ...read, receipt_versions: refs }])[0].flags.includes('order_receipt_evidence_changed'));
  });
  await test('other-source order read cannot authorize live cost', () => assert.equal(resolve([{ ...read, source: 'nextrade-staging' }])[0].usable_for_costing, false));
  await test('unusable and repeated order manifests cannot authorize costs', () => {
    for (const orders of [[{ ...order, usable_for_costing: false }], [order, order], [{ ...order, section: 'obsolete' }]]) {
      assert.ok(resolve([{ ...read, orders }])[0].flags.includes('order_membership_not_ready'));
    }
  });
  await test('overlapping reads cannot silently choose a winner; later deliberate read resolves it', () => {
    const race = { ...read, id: 2, created_at: '2026-12-03T14:00:06Z' };
    assert.ok(resolve([read, race])[0].flags.includes('overlapping_order_checks'));
    const later = { ...read, id: 3, started_at: '2026-12-03T14:00:07Z', generated_at: '2026-12-03T14:00:08Z', created_at: '2026-12-03T14:00:09Z' };
    assert.equal(resolve([read, race, later])[0].usable_for_costing, true);
  });
  await test('invalid historical snapshot clock rejected', () => {
    for (const patch of [{ generated_at: '2020-01-01' }, { generated_at: '2099-01-01' }, { started_at: 'invalid' }, { created_at: '2026-12-02' }]) {
      assert.ok(resolve([{ ...read, ...patch }])[0].flags.includes('order_read_time_invalid'));
    }
  });
  await test('original objects are untouched', () => { const before = JSON.stringify({ read, version }); resolve(); assert.equal(JSON.stringify({ read, version }), before); });
  await test('refresh appends whole receipt and order evidence only', async () => {
    setup(); const db = fakeDb(); const result = await refresh(db);
    assert.equal(result.ok, true); assert.equal(fetches, 1); assert.equal(stores, 1);
    const saved = db.events.find(event => event.table === 'pnl_inbound_order_reads').row;
    assert.deepEqual(saved.receipt_versions, read.receipt_versions); assert.deepEqual(saved.requested_order_ids, ['101']);
    assert.equal(saved.actor_id, 'actor'); assert.equal(db.events.filter(e => e.kind === 'update').length, 1);
  });
  await test('unsupported feed records failure without receipt writes', async () => {
    setup(); answer = { ok: false, error: 'Unsupported warehouse feed' }; const db = fakeDb();
    await assert.rejects(() => refresh(db), /could not be verified/); assert.equal(stores, 0);
    assert.equal(db.events[0].row.ok, false); assert.deepEqual(db.events[0].row.orders, []);
  });
  await test('different warehouse source never gets imported', async () => {
    setup(); answer.source = 'nextrade-staging'; const db = fakeDb(); await assert.rejects(() => refresh(db), /source changed/); assert.equal(stores, 0);
  });
  await test('receipt race blocks successful order proof', async () => {
    setup(); current[7].content_hash = 'raced'; const db = fakeDb(); await assert.rejects(() => refresh(db), /changed/);
    assert.equal(db.events.filter(e => e.table === 'pnl_inbound_order_reads' && e.row.ok).length, 0);
  });
  await test('incomplete receipt never authorizes proof', async () => {
    setup(); answer.receipts[0].read_complete = false; const db = fakeDb(); await assert.rejects(() => refresh(db), /incomplete/);
  });
  await test('uncertain save appends failure and never claims success', async () => {
    setup(); const db = fakeDb({ failSave: true }); await assert.rejects(() => refresh(db), /not confirmed saved/);
    assert.equal(db.events.filter(e => e.table === 'pnl_inbound_order_reads' && e.row.ok === false).length, 1);
  });
  await test('failure history write failure is explicit', async () => {
    setup(); answer = { ok: false, error: 'offline' }; const db = fakeDb({ failAudit: true }); await assert.rejects(() => refresh(db), /failure could not be recorded/);
  });
  await test('incomplete run finishing invalidates successful proof', async () => {
    setup(); const db = fakeDb({ failFinish: true }); await assert.rejects(() => refresh(db), /completion/);
    assert.equal(db.events.filter(e => e.table === 'pnl_inbound_order_reads').at(-1).row.ok, false);
  });
  await test('invalid requests fail before external read or write', async () => {
    setup(); const db = fakeDb(); await assert.rejects(() => api.refreshInboundOrderEvidence(db, {}, { source, userId: 'actor', orderIds: [] }));
    assert.equal(fetches, 0); assert.equal(db.events.length, 0);
  });
  await test('six refresh orders are rejected with 400 before any warehouse read or write', async () => {
    setup(); const db = fakeDb();
    await assert.rejects(() => api.refreshInboundOrderEvidence(db, {}, { source, userId: 'actor', orderIds: [101, 102, 103, 104, 105, 106] }),
      error => error.status === 400 && /1 and 5/.test(error.message));
    assert.equal(fetches, 0); assert.equal(stores, 0); assert.deepEqual(db.events, []);
  });
  await test('repeated normalized order identities fail before any warehouse read or write', async () => {
    setup(); const db = fakeDb();
    await assert.rejects(() => api.refreshInboundOrderEvidence(db, {}, { source, userId: 'actor', orderIds: [101, '101'] }),
      error => error.status === 400 && /repeated/.test(error.message));
    assert.equal(fetches, 0); assert.equal(stores, 0); assert.deepEqual(db.events, []);
  });
  console.log(`${passed}/${passed} PASS`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
