const assert = require('node:assert/strict');
const { test } = require('node:test');
require('sucrase/register');
const { inboundOrderIds, normaliseInboundOrderAnswer, fetchInboundOrderReceipts } = require('../src/lib/profitability-inbound-order-feed');
const config = { source: 'nextrade-live', host: 'nextradeindustries.com' };
const NOW = Date.parse('2026-12-03T14:00:00Z');
const env = { NEXTRADE_RECEIPTS_URL: 'https://nextradeindustries.com/api/hub-feed/shipping',
  NEXTRADE_RECEIPTS_TOKEN: 'synthetic-feed-token', NEXTRADE_RECEIPTS_ALLOW_LIVE: 'yes' };
const clone = value => structuredClone(value);
function fixture() {
  const order = { order_id: 101, section: 'main', state: 'present', release_number: '1002-1159',
    status: 'shipped', shipped_date: '2026-06-24', is_draft: 0, in_house_order: 0,
    updated_at: '2026-06-24 10:00:00', link_count: 2, read_complete: true,
    links: [{ link_id: 501, scan_in_id: 1001, receipt_id: 11 }, { link_id: 502, scan_in_id: 1002, receipt_id: 12 }] };
  return { ok: true, mode: 'order_ids', source: config.source, site: config.host, generated_at: '2026-12-03T14:00:00Z',
    order_manifests: [order], truncated: false, truncated_ids: [], not_found_ids: [], items: [], lookups: {},
    receipts: [{ id: 11, reference_number: 'MAY-LOAD', receipt_date: '2026-05-20', is_draf: 0, log_count: 1, item_count: 0,
      warehouse: { id: 1, name: 'Houston' } },
    { id: 12, reference_number: 'JUNE-LOAD', receipt_date: '2026-06-01', is_draf: 0, log_count: 2, item_count: 0,
      warehouse: { id: 1, name: 'Houston' } }],
    logs: [{ id: 1001, scan_in_inventory_id: 11, weight: '100.125', is_scan_out: 1, out_count: 1, out_order_id: 101,
      out_release_number: '1002-1159', out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 },
    { id: 1002, scan_in_inventory_id: 12, weight: '200.875', is_scan_out: 1, out_count: 1, out_order_id: 101,
      out_release_number: '1002-1159', out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 },
    { id: 1003, scan_in_inventory_id: 12, weight: 400, is_scan_out: 0, out_count: 0 }] };
}
const read = (answer, freshness = {}) => normaliseInboundOrderAnswer(answer, config, [101], { now: NOW, ...freshness });

test('request identities are stable order IDs, not releases or dates', () => {
  assert.deepEqual(inboundOrderIds([101, '102']), ['101', '102']);
  for (const value of [[], [0], [-1], ['1002-1159'], ['101abc'], ['1e2'], [true], [101, '101'], Array.from({ length: 101 }, (_, i) => i + 1)])
    assert.throws(() => inboundOrderIds(value));
});
test('mixed old and current receipts prove original pounds and retain unsold receipt pallets', () => {
  const result = read(fixture());
  assert.equal(result.ok, true); assert.equal(result.complete, true);
  assert.equal(result.orders[0].source_scanned_weight_lb, 301);
  assert.equal(result.orders[0].order_id, '101'); assert.equal(result.orders[0].section, 'main');
  assert.equal(result.receipts[0].receipt_date, '2026-05-20');
  assert.equal(result.receipts[1].logs.length, 2, 'Whole receipt, including stock, must be retained');
});
test('invoice weight, outbound selling unit and tare cannot change original weight basis', () => {
  const answer = fixture(); answer.invoice_weight = 90000; answer.tare = 110;
  answer.logs.forEach(log => { log.unit = 'Y'; log.yards = 8888; log.pl_weight = 6666; });
  assert.equal(read(answer).orders[0].source_scanned_weight_lb, 301);
});

test('warehouse timestamps normalize to the local shipping day, retaining original receipt evidence', () => {
  for (const sourceDate of ['2026-06-24 06:28:00', '2026-06-24T23:28:00-05:00', '2026-06-24']) {
    const answer = fixture(); answer.order_manifests[0].shipped_date = sourceDate;
    answer.logs.filter(log => log.out_order_id).forEach(log => { log.out_shipped_date = sourceDate; });
    const before = clone(answer), result = read(answer);
    assert.equal(result.complete, true);
    assert.equal(result.orders[0].shipped_date, '2026-06-24');
    assert.equal(result.orders[0].source_scanned_weight_lb, 301);
    assert.equal(result.receipts[0].logs[0].out_shipped_date, sourceDate);
    assert.deepEqual(answer, before);
  }
});

test('bad warehouse dates and different shipping days never become ready evidence', () => {
  for (const sourceDate of ['2026-02-30 06:28:00', '2026-06-24 25:00:00', '06/24/2026', '2026-06-24garbage']) {
    const answer = fixture(); answer.order_manifests[0].shipped_date = sourceDate;
    answer.logs.filter(log => log.out_order_id).forEach(log => { log.out_shipped_date = sourceDate; });
    assert.equal(read(answer).complete, false);
    assert(read(answer).orders[0].flags.includes('order_not_shipped'));
  }
  const answer = fixture(); answer.order_manifests[0].shipped_date = '2026-06-24 06:28:00';
  answer.logs[0].out_shipped_date = '2026-06-25 06:28:00';
  assert(read(answer).orders[0].flags.includes('outbound_link_conflict'));
});
test('legacy warehouse answer is explicit unsupported, not zero or complete', () => {
  const answer = fixture(); answer.mode = 'refs'; delete answer.order_manifests;
  const result = read(answer); assert.equal(result.ok, false); assert.equal(result.not_supported, true); assert.equal(result.complete, false);
});
test('wrong source and missing snapshot time cannot certify order coverage', () => {
  const answer = fixture(); answer.source = 'nextrade-staging'; assert.equal(read(answer).ok, false);
  answer.source = config.source; delete answer.generated_at; assert.equal(read(answer).ok, false);
});
test('omitted, repeated, wrong-section or unexpected order manifests fail whole request', () => {
  for (const mutate of [a => { a.order_manifests = []; }, a => a.order_manifests.push(clone(a.order_manifests[0])),
    a => { a.order_manifests[0].section = 'obsolete'; }, a => { a.order_manifests[0].order_id = 999; }]) {
    const answer = fixture(); mutate(answer); assert.equal(read(answer).ok, false);
  }
});
test('explicit missing order remains a review issue, not confirmed zero-cost shipment', () => {
  const answer = fixture(); answer.order_manifests[0] = { order_id: 101, section: 'main', state: 'not_found',
    read_complete: true, link_count: 0, links: [] };
  answer.receipts = []; answer.logs = [];
  const result = read(answer); assert.equal(result.ok, true); assert.equal(result.complete, false);
  assert(result.orders[0].flags.includes('order_not_found')); assert.equal(result.orders[0].source_scanned_weight_lb, null);
});
test('receipt truncation and missing whole-receipt rows block actual replacement', () => {
  for (const mutate of [a => { a.truncated = true; }, a => { delete a.truncated; }, a => { a.truncated_ids = [12]; },
    a => { a.logs.pop(); }, a => { a.receipts.pop(); }]) {
    const answer = fixture(); mutate(answer); const result = read(answer);
    assert.equal(result.complete, false); assert.equal(result.orders[0].usable_for_costing, false);
  }
});
test('incomplete or false link count is not hidden by valid remaining pallets', () => {
  const answer = fixture(); answer.order_manifests[0].link_count = 3;
  assert(read(answer).orders[0].flags.includes('order_membership_incomplete'));
  answer.order_manifests[0].link_count = 2; answer.order_manifests[0].read_complete = false;
  assert.equal(read(answer).complete, false);
});
test('orphan scan/receipt membership stays visible and unusable', () => {
  const answer = fixture(); answer.order_manifests[0].links[1].receipt_id = null;
  answer.receipts = answer.receipts.filter(receipt => receipt.id === 11);
  answer.logs = answer.logs.filter(log => log.scan_in_inventory_id === 11);
  const result = read(answer); assert(result.orders[0].flags.includes('orphan_pallet_membership'));
  assert.equal(result.orders[0].links.length, 2); assert.equal(result.complete, false);
});
test('duplicate pallet links are never silently reduced to one', () => {
  const answer = fixture(); answer.order_manifests[0].links[1] = { link_id: 503, scan_in_id: 1001, receipt_id: 11 };
  answer.receipts = answer.receipts.filter(receipt => receipt.id === 11);
  answer.logs = answer.logs.filter(log => log.scan_in_inventory_id === 11);
  assert(read(answer).orders[0].flags.includes('multiple_order_memberships'));
  answer.order_manifests[0].links[1].link_id = 501;
  assert(read(answer).orders[0].flags.includes('repeated_membership_link'));
});
test('same scan on two requested orders invalidates both', () => {
  const answer = fixture(); answer.order_manifests.push({ ...clone(answer.order_manifests[0]), order_id: 102,
    link_count: 1, links: [{ link_id: 503, scan_in_id: 1001, receipt_id: 11 }] });
  const result = normaliseInboundOrderAnswer(answer, config, [101, 102], { now: NOW });
  assert.equal(result.ok, true); assert(result.orders.every(order => order.flags.includes('multiple_order_memberships')));
});
test('current outbound link must agree with authoritative membership and order status', () => {
  for (const patch of [{ out_order_id: 102 }, { out_count: 2 }, { is_scan_out: 0 }, { out_draft: 1 },
    { out_in_house: 1 }, { out_shipped_date: '2026-07-01' }, { out_release_number: '1002-OTHER' }, { out_status: 'closed' }]) {
    const answer = fixture(); Object.assign(answer.logs[0], patch);
    assert(read(answer).orders[0].flags.includes('outbound_link_conflict'));
  }
});
test('draft, IH, not-shipped and missing order flags cannot become sale evidence', () => {
  for (const patch of [{ is_draft: 1 }, { is_draft: null }, { in_house_order: 1 }, { in_house_order: null }, { status: 'loading' }, { shipped_date: null }]) {
    const answer = fixture(); Object.assign(answer.order_manifests[0], patch); assert.equal(read(answer).complete, false);
  }
});
test('original receipt draft or invalid weight is unresolved, not zero', () => {
  const answer = fixture(); answer.receipts[0].is_draf = 1;
  assert(read(answer).orders[0].flags.includes('receipt_basis_not_ready'));
  answer.receipts[0].is_draf = 0; answer.logs[0].weight = null;
  assert(read(answer).orders[0].flags.includes('scan_weight_not_ready'));
});
test('duplicate receipt or scan identities cannot produce confirmed cost coverage', () => {
  const answer = fixture(); answer.receipts.push(clone(answer.receipts[0]));
  assert(read(answer).orders[0].flags.includes('receipt_missing_or_conflicting'));
  answer.receipts.pop(); answer.logs.push(clone(answer.logs[0])); answer.receipts[0].log_count++;
  assert(read(answer).orders[0].flags.includes('scan_missing_or_conflicting'));
});
test('allowlist drops manifest prices, customer and private notes; input order is unchanged', () => {
  const answer = fixture(); Object.assign(answer.order_manifests[0], { price: 123, customer: 'Private', secret: 'Private' });
  Object.assign(answer.order_manifests[0].links[0], { price: 99, note: 'Private' });
  const before = clone(answer), result = read(answer);
  assert(!JSON.stringify(result).includes('Private')); assert(!('price' in result.orders[0])); assert.deepEqual(answer, before);
  answer.order_manifests[0].links.reverse(); answer.logs.reverse(); answer.receipts.reverse();
  assert.deepEqual(read(answer).orders, result.orders);
});
test('bounded GET uses configured approved source, token header, no redirects and no writes', async t => {
  t.mock.method(Date, 'now', () => NOW);
  let called = 0;
  const result = await fetchInboundOrderReceipts(env, [101], async (url, options) => {
    called++; assert.equal(url, 'https://nextradeindustries.com/api/hub-feed/receipts?order_ids=101');
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error'); assert.equal(options.cache, 'no-store');
    assert.equal(options.headers['X-Hub-Feed-Token'], 'synthetic-feed-token'); assert(options.signal instanceof AbortSignal);
    return Response.json(fixture());
  });
  assert.equal(called, 1); assert.equal(result.complete, true);
});
test('unapproved host, missing live approval and invalid request never send token', async () => {
  let calls = 0; const fetch = async () => { calls++; throw new Error('unexpected request'); };
  assert.equal((await fetchInboundOrderReceipts({ ...env, NEXTRADE_RECEIPTS_URL: 'https://unapproved.example/api/hub-feed' }, [101], fetch)).ok, false);
  assert.equal((await fetchInboundOrderReceipts({ ...env, NEXTRADE_RECEIPTS_ALLOW_LIVE: 'no' }, [101], fetch)).ok, false);
  assert.equal((await fetchInboundOrderReceipts(env, ['release-101'], fetch)).ok, false); assert.equal(calls, 0);
});
test('HTTP, malformed, oversized and network failures retain explicit unavailable status', async () => {
  for (const fetch of [async () => new Response('', { status: 401 }), async () => new Response('not json'),
    async () => new Response('{}', { headers: { 'content-length': '32000001' } }), async () => { throw new Error('synthetic-feed-token'); }]) {
    const result = await fetchInboundOrderReceipts(env, [101], fetch);
    assert.equal(result.ok, false); assert.equal(result.complete, false); assert(!result.error.includes('synthetic-feed-token'));
  }
});

function shipSibling(answer, orderId = 101) {
  Object.assign(answer.logs.find(log => log.id === 1003), { is_scan_out: 1, out_count: 1, out_order_id: orderId,
    out_release_number: orderId === 101 ? '1002-1159' : '1002-OTHER', out_status: 'shipped',
    out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 });
}
function assertBlocked(result, expectedFlag) {
  assert.equal(result.ok, true); assert.equal(result.complete, false);
  assert.equal(result.orders[0].read_complete, false);
  assert.equal(result.orders[0].usable_for_costing, false);
  assert.equal(result.orders[0].source_scanned_weight_lb, null);
  assert(result.orders[0].flags.includes(expectedFlag), JSON.stringify(result.orders[0].flags));
}

test('reverse membership rejects the unlisted 400 lb scan despite self-consistent manifest counts', () => {
  const answer = fixture(), manifest = clone(answer.order_manifests);
  shipSibling(answer);
  assert.deepEqual(answer.order_manifests, manifest);
  assert.equal(answer.order_manifests[0].link_count, answer.order_manifests[0].links.length);
  const result = read(answer);
  assertBlocked(result, 'order_membership_mismatch');
  assert.equal(result.receipts[1].logs.length, 2, 'Unlisted scan stays visible as receipt evidence');
  assert.equal(result.receipts[1].logs[1].id, 1003);
  answer.order_manifests[0].links.push({ link_id: 503, scan_in_id: 1003, receipt_id: 12 });
  answer.order_manifests[0].link_count++;
  assert.equal(read(answer).complete, true);
  assert.equal(read(answer).orders[0].source_scanned_weight_lb, 701);
});

test('reverse membership uses raw out_ambiguous candidates even when the selected outbound ID is another order', () => {
  for (const directId of [null, 102]) {
    const answer = fixture(); shipSibling(answer, 102);
    Object.assign(answer.logs[2], { out_count: 2, out_order_id: directId,
      out_ambiguous: [{ order_id: 101, customer: 'PRIVATE-CANDIDATE' }, { order_id: 102 }] });
    const result = read(answer);
    assertBlocked(result, 'order_membership_mismatch');
    assert(result.orders[0].flags.includes('order_membership_ambiguous'));
    assert(!JSON.stringify(result).includes('PRIVATE-CANDIDATE'));
    assert(!('out_ambiguous' in result.receipts[1].logs[1]));
  }
});

test('ambiguity still blocks a listed scan even when the reverse sets agree', () => {
  const answer = fixture(); answer.logs[0].out_ambiguous = [{ order_id: 101 }];
  const result = read(answer);
  assertBlocked(result, 'order_membership_ambiguous');
  assert(!result.orders[0].flags.includes('order_membership_mismatch'));
});

test('unknown or incomplete sibling attribution cannot be silently treated as unassigned stock', () => {
  for (const patch of [
    { out_count: 2, out_order_id: null },
    { out_count: 2, out_order_id: null, out_ambiguous: [] },
    { out_count: 2, out_order_id: 102, out_ambiguous: [{ order_id: 102 }] },
    { out_count: 2, out_order_id: 102, out_ambiguous: [{ order_id: 103 }, { order_id: 104 }] },
    { out_count: 1, out_order_id: null }, { out_count: true, out_order_id: 102 },
    { out_count: null }, { out_count: 0, is_scan_out: 1 }
  ]) {
    const answer = fixture(); Object.assign(answer.logs[2], patch);
    assertBlocked(read(answer), 'order_membership_ambiguous');
  }
});

test('malformed ambiguous candidates fail closed without exposing candidate metadata', () => {
  for (const out_ambiguous of [true, 'PRIVATE-CANDIDATE', {}, [null], ['101'], [{ order_id: '1002-1159' }], [{ customer: 'PRIVATE-CANDIDATE' }]]) {
    const answer = fixture(); answer.logs[2].out_ambiguous = out_ambiguous;
    const result = read(answer);
    assert.equal(result.ok, false); assert.equal(result.complete, false);
    assert.match(result.error, /ambiguous order membership is malformed/);
    assert(!JSON.stringify(result).includes('PRIVATE-CANDIDATE')); assert(!result.receipts);
  }
});

test('complete ambiguous candidates confined to other orders preserve full receipt logs without blocking this order', () => {
  const answer = fixture();
  Object.assign(answer.logs[2], { is_scan_out: 1, out_count: 2, out_order_id: null,
    out_ambiguous: [{ order_id: 102 }, { order_id: 103 }] });
  const result = read(answer);
  assert.equal(result.complete, true); assert.equal(result.orders[0].source_scanned_weight_lb, 301);
  assert.equal(result.receipts[1].logs.length, 2); assert.equal(result.receipts[1].logs[1].weight, 400);
});

test('pallets assigned to other orders remain in the whole-receipt denominator', () => {
  const answer = fixture(); shipSibling(answer, 102);
  const result = read(answer);
  assert.equal(result.complete, true); assert.equal(result.orders[0].source_scanned_weight_lb, 301);
  assert.equal(result.receipts[1].logs.length, 2);
  assert.equal(result.receipts[1].logs.reduce((n, log) => n + Number(log.weight), 0), 600.875);
});

test('reverse membership separates two requested orders sharing a receipt and blocks cross-order reassignment', () => {
  const answer = fixture(); shipSibling(answer, 102);
  answer.order_manifests.push({ ...clone(answer.order_manifests[0]), order_id: 102, release_number: '1002-OTHER',
    link_count: 1, links: [{ link_id: 503, scan_in_id: 1003, receipt_id: 12 }] });
  const good = normaliseInboundOrderAnswer(answer, config, [101, 102], { now: NOW });
  assert.equal(good.complete, true); assert.deepEqual(good.orders.map(order => order.source_scanned_weight_lb), [301, 400]);
  shipSibling(answer, 101);
  const bad = normaliseInboundOrderAnswer(answer, config, [101, 102], { now: NOW });
  assert.equal(bad.complete, false);
  assert(bad.orders.every(order => !order.usable_for_costing && order.flags.includes('order_membership_mismatch')));
});

test('ambiguous candidates block every requested candidate order, not just the manifest owner', () => {
  const answer = fixture(); shipSibling(answer, 102);
  answer.order_manifests.push({ ...clone(answer.order_manifests[0]), order_id: 102, release_number: '1002-OTHER',
    link_count: 1, links: [{ link_id: 503, scan_in_id: 1003, receipt_id: 12 }] });
  Object.assign(answer.logs[2], { out_count: 2, out_order_id: null, out_ambiguous: [{ order_id: 101 }, { order_id: 102 }] });
  const result = normaliseInboundOrderAnswer(answer, config, [101, 102], { now: NOW });
  assert.equal(result.complete, false);
  assert(result.orders.every(order => !order.usable_for_costing && order.flags.includes('order_membership_ambiguous')));
});

test('unrelated receipt rows reject the response without returning supplier or private notes', () => {
  const answer = fixture();
  answer.receipts.push({ id: 99, is_draf: 0, log_count: 1, item_count: 0,
    supplier: { id: 77, name: 'UNRELATED-SUPPLIER' }, info: { discrepancy_note: 'PRIVATE-RECEIPT-NOTE' } });
  answer.logs.push({ id: 9999, scan_in_inventory_id: 99, weight: 100, is_scan_out: 0, out_count: 0 });
  const result = read(answer);
  assert.equal(result.ok, false); assert.equal(result.complete, false); assert.match(result.error, /unrelated receipt/);
  assert(!result.receipts); assert(!JSON.stringify(result).includes('UNRELATED-SUPPLIER'));
  assert(!JSON.stringify(result).includes('PRIVATE-RECEIPT-NOTE'));
});

test('removing the only reference to a receipt cannot leave its evidence silently in scope', () => {
  const answer = fixture(); answer.order_manifests[0].links.pop(); answer.order_manifests[0].link_count--;
  const result = read(answer);
  assert.equal(result.ok, false); assert.equal(result.complete, false); assert.match(result.error, /unrelated receipt/);
});

test('orphan raw logs cannot disappear through receipt normalization', () => {
  const answer = fixture();
  answer.logs.push({ ...clone(answer.logs[0]), id: 9999, scan_in_inventory_id: 99 });
  const result = read(answer);
  assert.equal(result.ok, false); assert.equal(result.complete, false); assert.match(result.error, /orphan receipt logs/);
});

test('freshness defaults accept boundary ages but reject snapshots beyond five minutes or one minute ahead', () => {
  for (const [offset, complete] of [[-300000, true], [-300001, false], [0, true], [60000, true], [60001, false]]) {
    const answer = fixture(); answer.generated_at = new Date(NOW + offset).toISOString();
    const result = read(answer);
    assert.equal(result.complete, complete, String(offset));
    assert.equal(result.ok, complete, String(offset));
    if (!complete) assert(!result.orders && !result.receipts);
  }
});

test('stale, far-future and unparseable timestamps cannot certify current membership', () => {
  for (const generated_at of ['2020-01-01T00:00:00Z', '2099-01-01T00:00:00Z', '', 'not-a-date', null, NOW]) {
    const answer = fixture(); answer.generated_at = generated_at;
    assert.equal(read(answer).ok, false); assert.equal(read(answer).complete, false);
  }
});

test('explicit freshness policy overrides are deterministic and preserve the original snapshot time', () => {
  const answer = fixture(), before = clone(answer);
  assert.equal(read(answer, { now: NOW + 1001, maxAgeMs: 1000 }).complete, false);
  const oldAllowed = read(answer, { now: NOW + 600000, maxAgeMs: 600000 });
  assert.equal(oldAllowed.complete, true); assert.equal(oldAllowed.generated_at, answer.generated_at);
  assert.equal(read(answer, { now: NOW - 2001, maxFutureMs: 2000 }).complete, false);
  assert.equal(read(answer, { now: NOW - 2000, maxFutureMs: 2000 }).complete, true);
  assert.equal(read(answer, { maxAgeMs: 0, maxFutureMs: 0 }).complete, true);
  assert.deepEqual(answer, before);
});

test('invalid freshness policies fail closed rather than disabling timestamp checks', () => {
  for (const options of [{ now: NaN }, { now: null }, { now: '2026-12-03' }, { maxAgeMs: Infinity },
    { maxAgeMs: -1 }, { maxAgeMs: '300000' }, { maxFutureMs: NaN }, { maxFutureMs: -1 }, { maxFutureMs: null }]) {
    const result = read(fixture(), options);
    assert.equal(result.ok, false); assert.equal(result.complete, false); assert.match(result.error, /freshness policy is invalid/);
  }
});

test('normalizer defaults to the current clock when no explicit freshness options are supplied', t => {
  let clock = NOW; t.mock.method(Date, 'now', () => clock);
  assert.equal(normaliseInboundOrderAnswer(fixture(), config, [101]).complete, true);
  clock += 300001;
  assert.equal(normaliseInboundOrderAnswer(fixture(), config, [101]).complete, false);
});

test('fetch wrapper checks live time after reading the body and never trusts the response time as now', async t => {
  let clock = NOW; t.mock.method(Date, 'now', () => clock);
  const fakeFetch = async () => Response.json(fixture());
  assert.equal((await fetchInboundOrderReceipts(env, [101], fakeFetch)).complete, true);
  clock = NOW + 300001;
  const stale = await fetchInboundOrderReceipts(env, [101], fakeFetch);
  assert.equal(stale.complete, false); assert.match(stale.error, /stale/);
  clock = NOW - 60001;
  const future = await fetchInboundOrderReceipts(env, [101], fakeFetch);
  assert.equal(future.complete, false); assert.match(future.error, /future/);
  clock = NOW;
  const delayed = await fetchInboundOrderReceipts(env, [101], async () => {
    const body = new TextEncoder().encode(JSON.stringify(fixture()));
    return new Response(new ReadableStream({ pull(controller) {
      clock = NOW + 300001; controller.enqueue(body); controller.close();
    } }));
  });
  assert.equal(delayed.complete, false); assert.match(delayed.error, /stale/);
});
