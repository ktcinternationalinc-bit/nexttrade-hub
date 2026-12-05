// Inbound auto-link (Max, 5 Dec 2026: "This should be an automated process ... from the get-go").
// The REAL linker, route, manual save path, work feed and costing engine, loaded on the synthetic in-memory db of the inbound
// work feed tests (scripts/test-inbound-bill-work-feed-server.cjs). Only the database function hub_save_pnl_inbound_cost_mapping
// is played here, by a JS stand-in that applies its guards (actor, revision, snapshot, receipt version/hash, full-receipt
// pounds, capacity). No network, no live data, no SQL.
// Run: node __tests__/test-inbound-autolink.js
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { harness, seedReceipt, ACTOR, SOURCE, ORIGIN } = require('../scripts/test-inbound-bill-work-feed-server.cjs');

const SUPER = '66666666-6666-4666-8666-666666666666';
const LIB = 'src/lib/inbound-autolink-server.js';
const ROUTE = 'src/app/api/accounting/inbound-autolink/route.js';
let n = 0;
const uuid = () => { n++; const hex = n.toString(16).padStart(12, '0'); return 'aaaaaaaa-0000-4000-8000-' + hex; };

function setup(options = {}) {
  const h = harness(options);
  h.tables.users.push({ id: SUPER, role: 'super_admin' });
  h.state.env.CRON_SECRET = 'synthetic-cron-secret-0123456789';
  const evidence = h.load('src/lib/profitability-inbound-evidence.js'), canonical = h.load('src/lib/weight-check.js').canonical;
  const original = h.db.rpc;
  h.saves = [];
  // the database function, played in JS with its guards; writes only the two mapping tables, never deletes
  h.db.rpc = async function (name, args) {
    if (name !== 'hub_save_pnl_inbound_cost_mapping') return original.call(this, name, args);
    h.calls.push({ kind: 'rpc', name }); h.saves.push(structuredClone(args.p));
    const p = args.p, fail = code => ({ data: null, error: { message: code } });
    const line = h.tables.vendor_bill_lines.find(row => row.id === p.bill_line_id);
    if (!line) return fail('INBOUND_NOT_FOUND: BILL_LINE');
    const bill = h.tables.vendor_bills.find(row => row.id === line.bill_id);
    if (!h.tables.users.some(user => user.id === p.actor && user.role)) return fail('INBOUND_FORBIDDEN: ACTOR');
    const previous = h.tables.pnl_inbound_cost_versions.filter(v => v.bill_line_id === line.id).reduce((m, v) => Math.max(m, v.revision), 0);
    if (previous !== p.revision) return fail('INBOUND_CONFLICT: REVISION');
    if (canonical(p.bill_snapshot) !== canonical(evidence.inboundBillSnapshot(bill, line))) return fail('INBOUND_SOURCE_CHANGED: BILL_SNAPSHOT');
    const cents = Math.round((line.cost_amount ?? line.amount) * 100);
    let sum = 0; const parts = [];
    for (const part of p.parts) {
      sum += part.amount_cents; if (sum > cents) return fail('INBOUND_AMOUNT_OVERALLOCATED: LINE_CENTS');
      const receipt = h.tables.wc_receipt_versions.filter(r => r.source === p.source && r.receipt_id === part.receipt_id).sort((a, b) => b.version_no - a.version_no)[0];
      if (!receipt || receipt.version_no !== part.receipt_version || receipt.content_hash !== part.receipt_hash) return fail('INBOUND_RECEIPT_CHANGED: VERSION_OR_HASH');
      const basis = evidence.inboundReceiptBasis({ ...receipt.data, state: receipt.state });
      const total = basis.logs.reduce((m, log) => m + Number(log.weight), 0);
      if (part.covered_weight_lb > total || (part.coverage_kind === 'full_receipt' && part.covered_weight_lb !== total)) return fail('INBOUND_RECEIPT_INVALID: COVERAGE');
      parts.push({ receipt_id: part.receipt_id, receipt_version: receipt.version_no, receipt_hash: receipt.content_hash, receipt_basis: basis,
        amount_cents: part.amount_cents, covered_weight_lb: part.covered_weight_lb, coverage_kind: part.coverage_kind });
    }
    const version = { id: crypto.randomUUID(), bill_id: bill.id, bill_line_id: line.id, revision: p.revision + 1, source: p.source,
      bill_snapshot: p.bill_snapshot, source_hash: 'md5-standin', source_total_cents: cents, actor_id: p.actor, reason: p.reason.trim() };
    h.tables.pnl_inbound_cost_versions.push(version);
    const saved = parts.map(part => ({ id: crypto.randomUUID(), version_id: version.id, ...part }));
    h.tables.pnl_inbound_cost_parts.push(...saved);
    return { data: structuredClone({ version, parts: saved }), error: null };
  };
  h.lib = () => h.load(LIB);
  h.job = (extra = {}) => h.lib().runInboundAutoLinkJob(h.db, { env: h.state.env, ...extra });
  return h;
}
function receipt(h, id, reference, extra = {}) { return seedReceipt(h, { id, extra: { reference_number: reference, ...extra } }); }
function bill(h, { number = '14488', vendor = 'NexPac Corporation', validated = true, ...extra } = {}, lines = []) {
  const business = h.load('src/lib/business-of.js').US_WAVE_BUSINESS_ID;
  const row = { id: uuid(), bill_number: number, vendor_name: vendor, bill_date: '2026-06-30', wave_business_id: business, bill_type: 'trucking',
    shipment_direction: 'inbound', release_number: null, other_reference: '', record_status: 'active', currency: 'USD', disputed: false,
    validation_status: validated ? 'validated' : 'pending', ...extra };
  h.tables.vendor_bills.push(row);
  const made = lines.map(([description, amount, more]) => {
    const line = { id: uuid(), bill_id: row.id, line_kind: 'charge', description, qty: 1, unit: null, amount, cost_amount: amount, ...(more || {}) };
    h.tables.vendor_bill_lines.push(line); return line;
  });
  return { bill: row, lines: made };
}
const June = h => bill(h, {}, [
  ['Freight Kronos Invoice # KLNX167 - 06/05/26 - 80209228 (BONDED) | 725', 725],
  ['Freight Kronos Invoice # KLNX164 - 06/02/26 - 80209397 | 450', 450],
  ['SYNERGY EL PASO', 300]]);
const reasons = out => Object.fromEntries(out.skipped.map(s => [s.receipt_id, s.reason]));

test('links exactly the lines that name one load, with the whole load and the whole line amount, through the manual save', async () => {
  const h = setup(); receipt(h, '11', '80209228'); receipt(h, '12', '80209397'); receipt(h, '13', '80299999');
  const june = June(h);
  const out = await h.job({ apply: true });
  assert.equal(out.ok, true, JSON.stringify(out)); assert.equal(out.apply, true);
  assert.deepEqual(out.links.map(l => [l.receipt_id, l.bill_line_id, l.status, l.amount_cents, l.covered_weight_lb, l.coverage_kind]).sort(),
    [['11', june.lines[0].id, 'linked', 72500, 1000, 'full_receipt'], ['12', june.lines[1].id, 'linked', 45000, 1000, 'full_receipt']]);
  assert.equal(reasons(out)['13'], 'no_bill_line_names_this_load');
  assert.equal(h.tables.pnl_inbound_cost_versions.length, 2); assert.equal(h.tables.pnl_inbound_cost_parts.length, 2);
  // the manual save path: same RPC, revision 0, the line's own snapshot, recorded under the one super admin, Hub reason
  for (const save of h.saves) { assert.equal(save.revision, 0); assert.equal(save.actor, SUPER); assert.equal(save.source, SOURCE); assert.equal(save.floor, null); }
  assert.equal(h.tables.pnl_inbound_cost_versions.find(v => v.bill_line_id === june.lines[0].id).reason, 'Linked automatically: bill 14488 line names load 80209228');
  assert(!h.tables.pnl_inbound_cost_versions.some(v => v.bill_line_id === june.lines[2].id), 'a line naming no load stays unlinked');
  assert.equal(out.actor.via, 'sole_super_admin'); assert.deepEqual(h.violations, []);
  // the work feed: both linked loads leave the "no trucking bill linked" list; the third says the Hub links it by itself
  h.state.profiles = [{ profile_id: ACTOR }];
  const feed = await h.direct();
  assert.deepEqual(feed.tasks.map(t => t.receipt.id), ['13']);
  assert(feed.tasks[0].issue.endsWith('No trucking bill names this load yet — the Hub links it by itself when the bill arrives.'), feed.tasks[0].issue);
  assert.deepEqual(feed.coverage.filter(c => c.state === 'covered').map(c => c.receipt_id).sort(), ['11', '12']);
  // the intake tier (no dollars) says it too, right after the load line
  const intake = await h.direct({ tier: 'intake' });
  assert.match(intake.tasks[0].issue, /has no trucking bill linked\. No trucking bill names this load yet — the Hub links it by itself when the bill arrives\. No bill carrying/);
});

test('skips a reference that is on two bill lines, and a line that names two loads', async () => {
  const h = setup(); receipt(h, '11', '80209228'); receipt(h, '12', '80211707'); receipt(h, '14', '80233333');
  bill(h, {}, [['Freight Kronos Invoice # KLNX167 - 80209228', 725]]);
  bill(h, { number: '14489' }, [['Freight - Kronos Invoice # KLNX178 - 80209228 re-billed', 700], ['Freight - Kronos 80211707 + 80233333', 900]]);
  const out = await h.job({ apply: true });
  assert.deepEqual(out.links, []);
  assert.deepEqual(reasons(out), { 11: 'reference_on_several_bill_lines', 12: 'bill_line_names_several_loads', 14: 'bill_line_names_several_loads' });
  assert.equal(h.tables.pnl_inbound_cost_versions.length, 0);
});

test('skips an unvalidated, disputed or non-USD bill, a non-charge line, a void bill and a payroll bill', async () => {
  const h = setup();
  receipt(h, '11', '80200011'); receipt(h, '12', '80200012'); receipt(h, '13', '80200013'); receipt(h, '14', '80200014'); receipt(h, '15', '80200015'); receipt(h, '16', '80200016');
  bill(h, { number: 'A', validated: false }, [['Freight 80200011', 100]]);
  bill(h, { number: 'B', disputed: true }, [['Freight 80200012', 100]]);
  bill(h, { number: 'C', currency: 'CAD' }, [['Freight 80200013', 100]]);
  bill(h, { number: 'D' }, [['Freight 80200014', 100, { line_kind: 'item' }]]);
  bill(h, { number: 'E', record_status: 'void' }, [['Freight 80200015', 100]]);
  bill(h, { number: 'F', vendor: 'Warehouse staff payroll' }, [['Freight 80200016', 100]]);
  const out = await h.job({ apply: true });
  assert.deepEqual(out.links, []);
  assert.deepEqual(reasons(out), { 11: 'bill_not_validated', 12: 'bill_disputed', 13: 'bill_not_usd', 14: 'bill_line_not_a_charge',
    15: 'no_bill_line_names_this_load', 16: 'no_bill_line_names_this_load' });
  assert.equal(h.tables.pnl_inbound_cost_versions.length, 0);
});

test('never touches a load a person mapped, nor a line that was ever mapped (a retired mapping stays retired)', async () => {
  const h = setup(); const r11 = receipt(h, '11', '80209228'); receipt(h, '12', '80209397');
  const june = June(h);
  const other = bill(h, { number: 'OTHER' }, [['Inbound trucking', 900]]);
  const evidence = h.load('src/lib/profitability-inbound-evidence.js');
  // a person mapped load 11 on another line
  h.tables.pnl_inbound_cost_versions.push({ id: 'person-1', bill_id: other.bill.id, bill_line_id: other.lines[0].id, revision: 1, source: SOURCE,
    source_hash: 'x', source_total_cents: 90000, actor_id: ACTOR, reason: 'Mapped by hand', bill_snapshot: evidence.inboundBillSnapshot(other.bill, other.lines[0]) });
  h.tables.pnl_inbound_cost_parts.push({ id: 'person-part', version_id: 'person-1', receipt_id: '11', receipt_basis: evidence.inboundReceiptBasis(r11.data),
    receipt_hash: r11.content_hash, amount_cents: 90000, covered_weight_lb: 1000, coverage_kind: 'full_receipt' });
  // a person retired a mapping on the line that names load 12 (no parts in the latest version)
  h.tables.pnl_inbound_cost_versions.push({ id: 'person-2', bill_id: june.bill.id, bill_line_id: june.lines[1].id, revision: 2, source: SOURCE,
    source_hash: 'y', source_total_cents: 45000, actor_id: ACTOR, reason: 'Retired by hand', bill_snapshot: {} });
  const before = structuredClone(h.tables.pnl_inbound_cost_versions);
  const out = await h.job({ apply: true });
  assert.deepEqual(out.links, []);
  assert.deepEqual(reasons(out), { 11: 'receipt_already_mapped', 12: 'bill_line_already_mapped' });
  assert.deepEqual(h.tables.pnl_inbound_cost_versions, before); assert.equal(h.saves.length, 0);
});

test('is idempotent: a second run changes nothing', async () => {
  const h = setup(); receipt(h, '11', '80209228'); receipt(h, '12', '80209397'); June(h);
  const first = await h.job({ apply: true }); assert.equal(first.counts.linked, 2);
  const versions = structuredClone(h.tables.pnl_inbound_cost_versions), parts = structuredClone(h.tables.pnl_inbound_cost_parts);
  const second = await h.job({ apply: true });
  assert.equal(second.counts.linked, 0); assert.deepEqual(second.links, []);
  assert.deepEqual(reasons(second), { 11: 'receipt_already_mapped', 12: 'receipt_already_mapped' });
  assert.deepEqual(h.tables.pnl_inbound_cost_versions, versions); assert.deepEqual(h.tables.pnl_inbound_cost_parts, parts);
});

test('dry run (the default) lists exactly what it would link and writes nothing', async () => {
  const h = setup(); receipt(h, '11', '80209228'); receipt(h, '12', '80209397'); const june = June(h);
  const before = structuredClone(h.tables);
  const out = await h.job({});
  assert.equal(out.apply, false); assert.equal(out.counts.would_link, 2); assert.equal(out.counts.linked, 0);
  assert.deepEqual(out.links.map(l => [l.receipt_id, l.reference, l.bill_number, l.status, l.amount_cents]),
    [['11', '80209228', '14488', 'would_link', 72500], ['12', '80209397', '14488', 'would_link', 45000]]);
  assert.equal(out.links[0].bill_line_id, june.lines[0].id);
  assert.deepEqual(h.tables, before); assert.equal(h.saves.length, 0);
  assert(!h.calls.some(c => c.kind === 'rpc' && c.name === 'hub_save_pnl_inbound_cost_mapping'));
});

test('after a bill is validated: links only that bill\'s lines, never fails the validation', async () => {
  const h = setup(); receipt(h, '11', '80209228'); receipt(h, '12', '80211707');
  const june = bill(h, {}, [['Freight Kronos 80209228', 725]]);
  bill(h, { number: '14489' }, [['Freight Kronos 80211707', 650]]);
  const r = await h.lib().inboundAutoLinkAfterValidation(h.db, june.bill.id, h.state.env);
  assert.deepEqual(r, { ok: true, linked: 1, failed: 0 });
  assert.deepEqual(h.tables.pnl_inbound_cost_versions.map(v => v.bill_line_id), [june.lines[0].id]);
  h.tables.users = h.tables.users.filter(u => u.id !== SUPER); // no super admin to record it under: nothing saved, still no throw
  const r2 = await h.lib().inboundAutoLinkAfterValidation(h.db, june.bill.id, h.state.env);
  assert.equal(r2.ok, false); assert.equal(r2.linked, 0);
});

test('product bills are no longer offered as trucking candidates; exact description matches stay', async () => {
  // NexPac product bill (LBS / YDS lines + Commission 12.5%) carrying the receipt's NexPac bill number
  const h = setup(); receipt(h, '11', '80209228', { nexpac_bill: '14278' });
  bill(h, { number: '14278', bill_type: 'supplier' }, [['Kraft paper 42in', 5000, { line_kind: 'item', unit: 'LBS' }],
    ['Coating chemical', 800, { line_kind: 'item', unit: 'YDS' }], ['Commission 12.5%', 725, { line_kind: 'commission' }]]);
  let feed = await h.direct();
  assert.equal(feed.tasks.length, 1); assert.deepEqual(feed.tasks[0].candidate_bills, []);
  assert.equal(feed.tasks[0].state, 'bill_review');
  const lib = h.load('src/lib/inbound-bill-work-feed-server.js');
  assert.equal(lib.productOnlyBill({ bill_type: 'supplier' }, [{ line_kind: 'item', unit: 'LBS', description: 'Paper' }, { line_kind: 'charge', description: 'Commission 12.5%' }]), true);
  // unsure = kept: a charge line with no unit, a freight word, a trucking bill type, or no lines at all
  assert.equal(lib.productOnlyBill({}, [{ line_kind: 'item', unit: 'LBS', description: 'Paper' }, { line_kind: 'charge', description: 'Pallet wrap' }]), false);
  assert.equal(lib.productOnlyBill({}, [{ line_kind: 'item', unit: 'LBS', description: 'Freight per lb' }]), false);
  assert.equal(lib.productOnlyBill({ bill_type: 'trucking' }, [{ line_kind: 'item', unit: 'LBS', description: 'Paper' }]), false);
  assert.equal(lib.productOnlyBill({}, []), false);
  // the same header match with a real freight charge line is still offered
  const h2 = setup(); receipt(h2, '11', '80209228', { nexpac_bill: '14278' });
  const kept = bill(h2, { number: '14278', bill_type: 'supplier' }, [['Kraft paper 42in', 5000, { line_kind: 'item', unit: 'LBS' }], ['Freight to warehouse', 300]]);
  feed = await h2.direct(); assert.deepEqual(feed.tasks[0].candidate_bills.map(b => b.bill_id), [kept.bill.id]);
  // an exact description match (charge line naming the load) is always offered, even on an unvalidated bill
  const h3 = setup(); receipt(h3, '11', '80209228');
  const named = bill(h3, { validated: false }, [['Freight Kronos Invoice # KLNX167 - 06/05/26 - 80209228 (BONDED)', 725]]);
  feed = await h3.direct(); assert.deepEqual(feed.tasks[0].candidate_bills.map(b => b.bill_id), [named.bill.id]);
  assert.equal(feed.tasks[0].state, 'bill_not_linked');
  assert(!feed.tasks[0].issue.includes('links it by itself'), 'a load whose reference is on a bill line is not told it is waiting');
});

test('the timer route refuses without the CRON bearer and is a dry run unless apply=true', async () => {
  const h = setup(); receipt(h, '11', '80209228'); June(h);
  const route = h.load(ROUTE);
  for (const auth of [null, 'Bearer wrong', 'synthetic-cron-secret-0123456789']) {
    const res = await route.GET(new Request(ORIGIN + '/api/accounting/inbound-autolink?apply=true', { headers: auth ? { authorization: auth } : {} }));
    assert.equal(res.status, 401);
  }
  assert.equal(h.tables.pnl_inbound_cost_versions.length, 0);
  const auth = { authorization: 'Bearer synthetic-cron-secret-0123456789' };
  let res = await route.GET(new Request(ORIGIN + '/api/accounting/inbound-autolink', { headers: auth }));
  let out = await res.json(); assert.equal(res.status, 200, JSON.stringify(out)); assert.equal(out.apply, false); assert.equal(out.counts.would_link, 1);
  assert.equal(h.tables.pnl_inbound_cost_versions.length, 0);
  res = await route.GET(new Request(ORIGIN + '/api/accounting/inbound-autolink?apply=true', { headers: auth }));
  out = await res.json(); assert.equal(out.counts.linked, 1); assert.equal(h.tables.pnl_inbound_cost_versions.length, 1);
  assert.equal(out.trigger, 'timer');
  delete h.state.env.CRON_SECRET; // no secret set: refused even with the old bearer
  res = await route.GET(new Request(ORIGIN + '/api/accounting/inbound-autolink?apply=true', { headers: auth })); assert.equal(res.status, 401);
});

test('the super admin call needs a sign-in token and the super admin role', async () => {
  const h = setup(); receipt(h, '11', '80209228'); June(h);
  const route = h.load(ROUTE);
  const post = (body, headers) => route.POST(new Request(ORIGIN + '/api/accounting/inbound-autolink', { method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
  let res = await post({ apply: true, user_id: SUPER }, {}); assert.equal(res.status, 401); // no token: a user id in the body is not enough
  res = await post({ apply: true }, { authorization: 'Bearer synthetic-cron-secret-0123456789' }); assert.equal(res.status, 401);
  // a signed-in person with every cost switch but not the super admin
  h.state.profiles = [{ profile_id: ACTOR }];
  res = await post({ apply: true }, { authorization: 'Bearer synthetic-bearer' }); assert.equal(res.status, 403);
  assert.equal(h.tables.pnl_inbound_cost_versions.length, 0);
  // the super admin: dry run by default, apply on request, recorded under the super admin who pressed it
  h.state.profiles = [{ profile_id: SUPER }];
  res = await post({}, { authorization: 'Bearer synthetic-bearer' }); let out = await res.json();
  assert.equal(res.status, 200, JSON.stringify(out)); assert.equal(out.apply, false); assert.equal(h.tables.pnl_inbound_cost_versions.length, 0);
  res = await post({ apply: true }, { authorization: 'Bearer synthetic-bearer' }); out = await res.json();
  assert.equal(out.counts.linked, 1); assert.equal(out.actor.via, 'signed_in_super_admin'); assert.equal(h.tables.pnl_inbound_cost_versions[0].actor_id, SUPER);
});

test('worked example: load ref 80209228, 36,182 lb, bill line $725 vs the 2 cents/lb estimate, spread per pallet and per order', async () => {
  const engine = setup().load('src/lib/profitability-inbound-costs.js');
  // four pallets by scanned pounds: two on release 1002-1201, one on 1002-1202, one still in stock
  const logs = [['p1', '9500', 1, '1002-1201'], ['p2', '9200', 1, '1002-1201'], ['p3', '8900', 2, '1002-1202'], ['p4', '8582', null, null]].map(([id, weight, order, release]) => order
    ? { id, weight, is_scan_out: 1, out_count: 1, out_order_id: String(order), out_release_number: release, out_status: 'shipped', out_shipped_date: '2026-06-20', out_in_house: 0, out_draft: 0 }
    : { id, weight, is_scan_out: 0, out_count: 0 });
  const receipts = [{ source: SOURCE, id: '2067', state: 'present', read_complete: true, is_draf: 0, warehouse: { name: 'USA' }, logs }];
  const estimate = engine.buildProfitabilityInboundCosts({ receipts });
  assert.equal(estimate.receipts[0].remaining_estimate_cents, 72364); // 36,182 lb x $0.02 = $723.64
  const billed = engine.buildProfitabilityInboundCosts({ receipts, allocations: [{ id: 'auto', source: SOURCE, receipt_id: '2067', bill_id: 'b', bill_line_id: 'l',
    component: 'inbound_trucking', currency: 'USD', amount_cents: 72500, covered_weight_lb: 36182, coverage_kind: 'full_receipt', approved: true, bill_status: 'validated' }] });
  const pallets = Object.fromEntries(billed.receipts[0].shares.map(s => [s.log_id, s.inbound_allowance_cents]));
  const before = Object.fromEntries(estimate.receipts[0].shares.map(s => [s.log_id, s.inbound_allowance_cents]));
  assert.deepEqual(before, { p1: 19000, p2: 18400, p3: 17800, p4: 17164 });
  assert.deepEqual(pallets, { p1: 19036, p2: 18435, p3: 17833, p4: 17196 }); // $725 x pallet lb / 36,182 lb, exact to the cent
  assert.equal(Object.values(pallets).reduce((a, b) => a + b, 0), 72500);
  const orders = Object.fromEntries(billed.orders.map(o => [o.order_id, [o.inbound_allowance_cents, o.remaining_estimate_cents]]));
  assert.deepEqual(orders, { 1: [37471, 0], 2: [17833, 0] }); // release 1002-1201: $374.71 (was $374.00); 1002-1202: $178.33 (was $178.00); in stock: $171.96 (was $171.64)
});
