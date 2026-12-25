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

const ORDER_TABLES = ['pl_warehouse_shipping', 'pnl_inbound_order_reads', 'wc_fetch_runs', 'wc_receipt_seen'];
const WRITES = { pnl_inbound_order_reads: ['insert'], wc_receipt_versions: ['insert'], wc_receipt_seen: ['insert'], wc_fetch_runs: ['insert', 'update'] };
// Same semantics as the order-route test's database (scripts/test-profitability-inbound-order-route.cjs).
function orderQuery(h, table) {
  const call = { kind: 'query', table, operation: 'select', filters: [], sorts: [] };
  let execution;
  async function execute() {
    h.calls.push(call);
    if (call.operation !== 'select' && !WRITES[table]?.includes(call.operation)) { h.violations.push(table + '.' + call.operation); throw new Error('Forbidden ' + table + '.' + call.operation); }
    if (call.operation !== 'select') h.writes.push({ table, operation: call.operation });
    const matches = row => call.filters.every(([op, field, value]) => op === 'eq' ? row[field] === value : op === 'is' ? (row[field] ?? null) === value
      : op === 'in' ? value.includes(row[field]) : op === 'overlaps' ? Array.isArray(row[field]) && row[field].some(v => value.includes(v))
      : op === 'gte' ? row[field] != null && row[field] >= value : op === 'lte' ? row[field] != null && row[field] <= value : (() => { throw new Error('filter ' + op); })());
    let rows;
    if (call.operation === 'insert') {
      rows = (Array.isArray(call.payload) ? call.payload : [call.payload]).map(row => structuredClone(row));
      let serial = Math.max(0, ...h.tables[table].map(row => Number(row.id) || 0));
      rows.forEach(row => {
        if (row.id === undefined) row.id = table === 'wc_fetch_runs' ? crypto.randomUUID() : ++serial;
        const now = new Date(h.state.now).toISOString();
        if (table === 'pnl_inbound_order_reads') row.created_at ??= now;
        if (table === 'wc_fetch_runs') { row.started_at ??= now; row.finished_at ??= null; }
        if (table === 'wc_receipt_versions') row.fetched_at ??= now;
      });
      h.tables[table].push(...structuredClone(rows));
    } else {
      rows = h.tables[table].filter(matches);
      if (call.operation === 'update') rows.forEach(row => Object.assign(row, structuredClone(call.payload)));
    }
    rows = structuredClone(rows);
    rows.sort((a, b) => { for (const [field, opts] of call.sorts) { const r = a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0; if (r) return opts?.ascending === false ? -r : r; } return 0; });
    if (call.range) rows = rows.slice(call.range[0], call.range[1] + 1);
    if (call.limit !== undefined) rows = rows.slice(0, call.limit);
    if (call.columns && call.columns !== '*') rows = rows.map(row => Object.fromEntries(call.columns.split(',').map(k => [k.trim(), row[k.trim()]])));
    if (call.single) return rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'Expected one row' } };
    return { data: call.operation !== 'select' && !call.columns ? null : rows, error: null };
  }
  const q = { select(columns = '*') { call.columns = columns; return q; }, order(field, opts) { call.sorts.push([field, opts]); return q; },
    range(a, b) { call.range = [a, b]; return q; }, limit(n) { call.limit = n; return q; }, single() { call.single = true; return q; },
    maybeSingle() { call.single = true; return q; }, then(yes, no) { execution ||= execute(); return execution.then(yes, no); } };
  for (const op of ['eq', 'is', 'in', 'overlaps', 'gte', 'lte']) q[op] = (field, value) => { call.filters.push([op, field, structuredClone(value)]); return q; };
  for (const op of ['insert', 'update', 'upsert', 'delete']) q[op] = payload => { call.operation = op; call.payload = structuredClone(payload); return q; };
  return q;
}

function setup(options = {}) {
  const h = harness(options);
  h.tables.users.push({ id: SUPER, role: 'super_admin' });
  h.state.env.CRON_SECRET = 'synthetic-cron-secret-0123456789';
  const evidence = h.load('src/lib/profitability-inbound-evidence.js'), canonical = h.load('src/lib/weight-check.js').canonical;
  // the warehouse-evidence tables the panel's refresh writes (append-only here, like the database grants), on a small builder
  for (const table of ORDER_TABLES) h.tables[table] ||= [];
  const harnessFrom = h.db.from;
  h.writes = [];
  h.db.from = table => ORDER_TABLES.includes(table) || table === 'wc_receipt_versions' ? orderQuery(h, table) : harnessFrom(table);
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

// ---- the Pallet-to-inbound links read, stored by the Hub itself (same code as the panel's "Refresh selected") ----
const shippingRow = (extra = {}) => ({ source: SOURCE, section: 'main', order_id: '101', release_number: '1002-1159', customer_name: 'Synthetic customer',
  status: 'shipped', shipped_date: '2026-06-24', conflict: false, flags: [], in_latest_feed: true, superseded: false, ...extra });
// the warehouse's order answer for one order: its pallet links, the receipts and the pallets (scan-ins) of those receipts
function orderAnswer(h, orderId, receipts) {
  return { ok: true, mode: 'order_ids', source: SOURCE, site: 'nextradeindustries.com', generated_at: new Date(h.state.now).toISOString(),
    truncated: false, truncated_ids: [], not_found_ids: [], items: [], lookups: {},
    order_manifests: [{ order_id: Number(orderId), section: 'main', state: 'present', release_number: '1002-1159', status: 'shipped',
      shipped_date: '2026-06-24', is_draft: 0, in_house_order: 0, updated_at: '2026-06-24T12:00:00Z', link_count: receipts.length, read_complete: true,
      links: receipts.map(([id]) => ({ link_id: 5000 + Number(id), scan_in_id: Number(id) * 100, receipt_id: Number(id) })) }],
    receipts: receipts.map(([id, reference]) => ({ id: Number(id), receipt_date: '2026-06-20', is_draf: 0, log_count: 1, item_count: 0,
      reference_number: reference, warehouse: { id: '1', name: 'USA' } })),
    logs: receipts.map(([id]) => ({ id: Number(id) * 100, scan_in_inventory_id: Number(id), weight: 1000, is_scan_out: 1, out_count: 1,
      out_order_id: Number(orderId), out_release_number: '1002-1159', out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 })) };
}
function warehouseRead(h, answers) {
  h.warehouse = [];
  return async (url, opts) => {
    const ids = new URL(url).searchParams.get('order_ids');
    h.warehouse.push(ids);
    assert.equal(opts.method, 'GET'); assert.equal(opts.headers['X-Hub-Feed-Token'], h.state.env.NEXTRADE_RECEIPTS_TOKEN);
    assert.equal(new URL(url).hostname, 'nextradeindustries.com');
    return answers[ids] ? Response.json(answers[ids]) : new Response('', { status: 503 });
  };
}

test('order reads: the dry run counts the orders on linked loads, calls no warehouse and writes nothing', async () => {
  const h = setup(); receipt(h, '11', '80209228'); receipt(h, '12', '80209397'); June(h);
  h.tables.pl_warehouse_shipping.push(shippingRow());
  await h.job({ apply: true, orders: false }); // the links exist (as after the validation hook)
  const before = structuredClone(h.tables);
  h.writes.length = 0;
  const fetchImpl = warehouseRead(h, {});
  const out = await h.job({ fetchImpl });
  assert.equal(out.apply, false);
  const o = out.order_reads;
  assert.deepEqual([o.apply, o.linked_loads, o.orders_on_linked_loads, o.already_ready, o.would_read, o.read_ready, o.waiting_for_next_run],
    [false, 2, 1, 0, 1, 0, 0], JSON.stringify(o));
  assert.deepEqual(o.orders.map(e => [e.order_id, e.release_number, e.loads, e.status]), [['101', '1002-1159', ['11', '12'], 'would_read']]);
  assert.deepEqual(h.warehouse, []); assert.deepEqual(h.writes, []); assert.deepEqual(h.tables, before);
});

test('order reads: apply stores the read through the panel\'s refresh code, under the automatic actor; the order is then ready', async () => {
  const h = setup(); receipt(h, '11', '80209228'); receipt(h, '12', '80209397'); June(h);
  h.tables.pl_warehouse_shipping.push(shippingRow());
  const shippingBefore = structuredClone(h.tables.pl_warehouse_shipping);
  const fetchImpl = warehouseRead(h, { 101: orderAnswer(h, '101', [['11', '80209228'], ['12', '80209397']]) });
  const out = await h.job({ apply: true, fetchImpl });
  assert.equal(out.counts.linked, 2);
  const o = out.order_reads;
  assert.deepEqual([o.apply, o.linked_loads, o.orders_on_linked_loads, o.read_ready, o.read_not_ready, o.read_failed, o.would_read],
    [true, 2, 1, 1, 0, 0, 0], JSON.stringify(o));
  assert.deepEqual(h.warehouse, ['101']); // one read-only warehouse call, one order
  // the panel's tables only: a 'recheck' fetch run, the receipts seen, and the order read recorded under the automatic actor
  assert.equal(h.tables.wc_fetch_runs.length, 1); assert.equal(h.tables.wc_fetch_runs[0].trigger, 'recheck');
  assert.equal(h.tables.wc_fetch_runs[0].triggered_by, SUPER); assert.equal(h.tables.wc_fetch_runs[0].ok, true);
  const read = h.tables.pnl_inbound_order_reads.at(-1);
  assert.equal(read.ok, true); assert.equal(read.actor_id, SUPER); assert.deepEqual(read.requested_order_ids, ['101']);
  assert(h.writes.every(w => Object.keys(WRITES).includes(w.table) && WRITES[w.table].includes(w.operation)), JSON.stringify(h.writes));
  assert.deepEqual(h.tables.pl_warehouse_shipping, shippingBefore); assert.deepEqual(h.violations, []);
  // the stored proof is usable for costing: the next run reads nothing and counts the order as ready
  const order = h.load('src/lib/profitability-inbound-order-server.js');
  const proofs = await order.loadStoredInboundOrderProofs(h.db, { source: SOURCE, orderIds: ['101'] });
  assert.equal(proofs[0].usable_for_costing, true, JSON.stringify(proofs[0].flags));
  const again = await h.job({ apply: true, fetchImpl });
  assert.deepEqual([again.order_reads.already_ready, again.order_reads.read_ready, again.order_reads.would_read], [1, 0, 0]);
  assert.deepEqual(h.warehouse, ['101']);
  // and the profit switches: release 1002-1159 (2,000 lb on the invoice) now carries the two real bill lines, not 2 cents/lb
  const report = h.load('src/lib/profitability-inbound-report-server.js'), project = h.load('src/lib/profitability-inbound-project.js');
  const cell = () => ({ invoice_id: 'i1', line_id: 'l1', invoice_date: '2026-06-24', release: '10021159', pounds: 2000, product_net_revenue: 1000,
    base_cost: 400, commission: 20, inbound_allowance: 40, brokerage: 0, bonded: 10, goods_revenue: 1000, transport_revenue: 150,
    transport_profit: 100, goods_profit: 500, complete: false, flags: [] });
  const off = await report.loadInboundReportContext(h.db, { warehouseRows: h.tables.pl_warehouse_shipping, warehouseSource: SOURCE, env: h.state.env });
  assert.equal(off, null); // PNL_INBOUND_RECEIPT_COSTS not 'yes': the report keeps 2 cents/lb
  const ctx = await report.loadInboundReportContext(h.db, { warehouseRows: h.tables.pl_warehouse_shipping, warehouseSource: SOURCE,
    env: { ...h.state.env, PNL_INBOUND_RECEIPT_COSTS: 'yes' } });
  const projected = project.projectInboundOrderCosts({ ...ctx, cells: [cell()] });
  assert.equal(projected.orders[0].applied, true, JSON.stringify(projected.orders[0].flags));
  assert.equal(projected.cells[0].inbound_allowance, 1175); // $725 + $450: both whole loads left on order 101
  assert.equal(projected.cells[0].inbound_receipt_cost.confirmed_cents, 117500);
});

test('order reads: skips orders that are not shipped, waits 6 h after a failed read, and the validation hook reads none', async () => {
  const h = setup(); receipt(h, '11', '80209228'); June(h);
  // order 101 is in shipping but still loading: not eligible, never read
  h.tables.pl_warehouse_shipping.push(shippingRow({ status: 'loading' }));
  const fetchImpl = warehouseRead(h, {});
  let out = await h.job({ apply: true, fetchImpl });
  assert.equal(out.counts.linked, 1);
  assert.deepEqual([out.order_reads.orders_on_linked_loads, out.order_reads.not_shipped_or_not_eligible, out.order_reads.read_ready], [1, 1, 0], JSON.stringify(out.order_reads));
  assert.deepEqual(h.warehouse, []); assert.equal(h.tables.pnl_inbound_order_reads.length, 0);
  // shipped now, but the warehouse is down: one failure marker (the panel's own), nothing else
  h.tables.pl_warehouse_shipping[0].status = 'shipped';
  out = await h.job({ apply: true, fetchImpl });
  assert.equal(out.ok, true); assert.deepEqual([out.order_reads.read_failed, out.order_reads.read_ready], [1, 0], JSON.stringify(out.order_reads));
  assert.equal(h.tables.pnl_inbound_order_reads.length, 1); assert.equal(h.tables.pnl_inbound_order_reads[0].ok, false);
  // within 6 hours it is not retried; after 6 hours it is
  out = await h.job({ apply: true, fetchImpl });
  assert.deepEqual([out.order_reads.checked_recently, out.order_reads.read_failed], [1, 0]); assert.equal(h.warehouse.length, 1);
  h.state.now += 6 * 3600000 + 1000;
  out = await h.job({ apply: true, fetchImpl });
  assert.equal(out.order_reads.read_failed, 1); assert.equal(h.warehouse.length, 2);
  // the validation hook links but never reads the warehouse (the timer stores the read)
  const h2 = setup(); receipt(h2, '11', '80209228'); const b = bill(h2, {}, [['Freight Kronos 80209228', 725]]);
  h2.tables.pl_warehouse_shipping.push(shippingRow());
  const r = await h2.lib().inboundAutoLinkAfterValidation(h2.db, b.bill.id, h2.state.env);
  assert.deepEqual(r, { ok: true, linked: 1, failed: 0 });
  assert.equal(h2.tables.pnl_inbound_order_reads.length, 0); assert.equal(h2.tables.wc_fetch_runs.length, 0);
});

test('order reads: at most 20 warehouse reads a run, the rest wait for the next run', async () => {
  const h = setup(); const lib = h.lib();
  const plan = { linked_loads: 1, orders_on_linked_loads: 25, ready: [], recently_checked: [], not_eligible: [], not_in_shipping: [],
    to_read: Array.from({ length: 25 }, (_, i) => ({ order_id: String(i + 1), loads: ['11'], flags: [] })) };
  const fetchImpl = warehouseRead(h, {});
  const reads = await lib.readInboundOrders(h.db, plan, { source: SOURCE, actorId: SUPER, env: h.state.env, fetchImpl });
  assert.equal(lib.INBOUND_ORDER_READS_PER_RUN, 20);
  assert.equal(h.warehouse.length, 20); assert.equal(reads.filter(r => r.status === 'not_attempted').length, 5);
  assert.equal(reads.filter(r => r.status === 'failed').length, 20);
});

// Max, 6 Dec 2026 ("Yes, fix the matching"): a name + date load reference is named by a line with the same date and name words
// in any order and any date style. Synthetic names only.
test('name + date references: same date and every name word, any order or date style, link; a misspelt name or another date does not', async () => {
  const h = setup();
  receipt(h, '21', 'Acme Rio Bravo - 7/16/2026');   // the line writes 07/16/26 and puts the date first
  receipt(h, '22', 'acme rio bravo 6/2/26');        // the line writes 06/02/26 in capitals, no dashes
  receipt(h, '23', 'Zenith - Norte - 7/14/26');     // the line misspells the name: no link
  receipt(h, '24', 'Acme Rio Bravo - 8/11/26');     // no line has this date: no link
  receipt(h, '25', 'Missing Paperwork - 7/16/26');  // generic words only: never treated as a name
  const july = bill(h, { number: '14489' }, [
    ['Freight - Carrier Invoice # 0000001-1 - 07/16/26 - Acme - Rio Bravo', 2300],
    ['Freight - Carrier Invoice # KLC0001 - 07/14/2026 - Zenit - Norte', 800]]);
  const june = bill(h, {}, [['Freight Carrier Invoice # KLNX0001 - 06/02/26 - ACME RIO BRAVO', 2270]]);
  const out = await h.job({ apply: true });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(out.links.map(l => [l.receipt_id, l.bill_line_id, l.status, l.amount_cents]).sort(),
    [['21', july.lines[0].id, 'linked', 230000], ['22', june.lines[0].id, 'linked', 227000]]);
  const why = reasons(out);
  assert.equal(why['23'], 'no_bill_line_names_this_load'); assert.equal(why['24'], 'no_bill_line_names_this_load');
  assert.equal(why['25'], 'no_bill_line_names_this_load');
  assert.equal(h.tables.pnl_inbound_cost_versions.find(v => v.bill_line_id === july.lines[0].id).reason,
    'Linked automatically: bill 14489 line names load Acme Rio Bravo - 7/16/2026');
  assert.deepEqual(h.violations, []);
});

test('name + date rule on its own: dates, generic words, joined words', () => {
  const m = setup().load('src/lib/inbound-reference-match.js');
  assert.deepEqual(m.datesIn('a 07/16/26 b 7-16-2026 c 2/30/26 d 13/01/26'), ['2026-07-16', '2026-07-16']);
  assert.equal(m.nameDateReference('80209228'), null);
  assert.equal(m.nameDateReference('Missing Paperwork - 12/2/26'), null);
  assert.equal(m.nameDateReference('Acme - 7/1/26 and 7/2/26'), null, 'two dates: unsure, no rule');
  assert.deepEqual(m.nameDateReference('Acme Rio Bravo - 7/16/2026').words, ['ACME', 'RIO', 'BRAVO']);
  assert.equal(m.descriptionNamesNameDate('07/16/26 - Bravo Rio Acme', 'Acme Rio Bravo - 7/16/2026'), true);
  assert.equal(m.descriptionNamesNameDate('07/16/26 - ACME RIOBRAVO', 'Acme Rio Bravo - 7/16/2026'), true, 'two neighbouring words run together');
  assert.equal(m.descriptionNamesNameDate('07/16/26 - ACMERIOBRAVO', 'Acme Rio Bravo - 7/16/2026'), true, 'all name words run together');
  assert.equal(m.descriptionNamesNameDate('07/16/26 - Acme', 'Acme Rio Bravo - 7/16/2026'), false, 'a name word missing');
  assert.equal(m.descriptionNamesNameDate('07/17/26 - Acme Rio Bravo', 'Acme Rio Bravo - 7/16/2026'), false, 'another day');
  assert.equal(m.descriptionNamesNameDate('07/16/25 - Acme Rio Bravo', 'Acme Rio Bravo - 7/16/2026'), false, 'another year');
});

// ---- Max 9 Dec ("YES" to the small bill-linking fix): a one-load bill that writes the load number only in its header ----
const Medusa = (h, extra = {}, lines = [['Laredo TX - San Antonio tx', 1000]]) =>
  bill(h, { number: '1700', vendor: 'MEDUSA Logistics LLC', release_number: '80222715', bill_date: '2026-12-04', ...extra }, lines);

test('header: a one-line inbound bill whose header names one load links it (MEDUSA 1700 "80222715" = load "80222715 - Buckland")', async () => {
  const h = setup(); receipt(h, '21', '80222715 - Buckland'); receipt(h, '22', '80299999');
  const medusa = Medusa(h);
  const dry = await h.job({});
  assert.deepEqual(dry.links.map(l => [l.receipt_id, l.bill_line_id, l.via, l.status, l.amount_cents]), [['21', medusa.lines[0].id, 'header', 'would_link', 100000]]);
  assert.equal(h.saves.length, 0);
  const out = await h.job({ apply: true });
  assert.deepEqual(out.links.map(l => [l.receipt_id, l.status, l.covered_weight_lb, l.coverage_kind]), [['21', 'linked', 1000, 'full_receipt']]);
  assert.equal(reasons(out)['22'], 'no_bill_line_names_this_load');
  assert.equal(h.tables.pnl_inbound_cost_versions.length, 1);
  assert.equal(h.tables.pnl_inbound_cost_versions[0].reason, 'Linked automatically: bill 1700 header names load 80222715 - Buckland');
  assert.equal(h.saves[0].actor, SUPER); assert.equal(h.saves[0].revision, 0);
  // a second run changes nothing
  const again = await h.job({ apply: true });
  assert.equal(again.counts.linked, 0); assert.equal(reasons(again)['21'], 'receipt_already_mapped');
  assert.equal(h.tables.pnl_inbound_cost_versions.length, 1); assert.deepEqual(h.violations, []);
});

test('header: the header written the other way round (header has the longer reference) also links', async () => {
  const h = setup(); receipt(h, '21', '80222715');
  Medusa(h, { release_number: 'Load 80222715 - Buckland' });
  const out = await h.job({ apply: true });
  assert.deepEqual(out.links.map(l => [l.receipt_id, l.via, l.status]), [['21', 'header', 'linked']]);
});

test('header: skipped when the bill has two lines, its one line names a load, two headers name the load, or the header names two loads', async () => {
  const h = setup();
  receipt(h, '21', '80220001'); receipt(h, '22', '80220002'); receipt(h, '23', '80220003'); receipt(h, '24', '80220004');
  receipt(h, '25', '80220005'); receipt(h, '26', '80220005 - B');
  bill(h, { number: 'TWO', release_number: '80220001' }, [['Freight', 600], ['Fuel surcharge', 50]]);
  bill(h, { number: 'NAMES', release_number: '80220002' }, [['Freight 80220004', 600]]);
  bill(h, { number: 'H1', release_number: '80220003' }, [['Freight', 600]]);
  bill(h, { number: 'H2', release_number: '80220003' }, [['Freight', 610]]);
  bill(h, { number: 'BOTH', release_number: '80220005' }, [['Freight', 600]]);
  const out = await h.job({ apply: true });
  const r = reasons(out);
  assert.equal(r['21'], 'header_bill_not_one_line');
  assert.equal(r['22'], 'header_bill_line_names_a_load');
  assert.equal(r['23'], 'reference_on_several_bill_headers');
  assert.equal(r['25'], 'bill_header_names_several_loads'); assert.equal(r['26'], 'bill_header_names_several_loads');
  // load 24 is named by the line of bill NAMES (the line rule), so it links through that line, not through a header
  assert.deepEqual(out.links.map(l => [l.receipt_id, l.via, l.bill_number]), [['24', 'line', 'NAMES']]);
  assert.equal(h.tables.pnl_inbound_cost_versions.length, 1);
});

test('a load that came in is never linked to a line of a bill marked outbound or operational (Max 24 Dec 2026)', async () => {
  const h = setup(); receipt(h, '51', '80260001'); receipt(h, '52', '80260002'); receipt(h, '53', '80260003');
  bill(h, { number: 'OUT', shipment_direction: 'outbound' }, [['Freight 80260001', 600]]);
  bill(h, { number: 'OPS', shipment_direction: 'operational' }, [['Freight 80260002', 600]]);
  bill(h, { number: 'OPEN', shipment_direction: null }, [['Freight 80260003', 600]]);
  const out = await h.job({ apply: true });
  assert.deepEqual(out.links.map(l => [l.receipt_id, l.bill_number]), [['53', 'OPEN']]);
  assert.equal(reasons(out)['51'], 'bill_not_inbound'); assert.equal(reasons(out)['52'], 'bill_not_inbound');
});

test('an outbound bill that also names the load never stands in the way of the right inbound bill (Max 24 Dec 2026)', async () => {
  const h = setup(); receipt(h, '61', '80260011'); receipt(h, '62', '80260012');
  bill(h, { number: 'OUT-A', shipment_direction: 'outbound' }, [['Freight 80260011', 600]]);
  bill(h, { number: 'IN-A', shipment_direction: 'inbound' }, [['Freight 80260011', 600]]);
  bill(h, { number: 'OUT-B', shipment_direction: 'outbound' }, [['Freight 80260012', 600]]);
  bill(h, { number: 'IN-B', shipment_direction: 'inbound', release_number: '80260012' }, [['Freight', 600]]);
  const out = await h.job({ apply: true });
  assert.deepEqual(out.links.map(l => [l.receipt_id, l.bill_number]).sort(), [['61', 'IN-A'], ['62', 'IN-B']]);
});

test('header: a line naming the load always wins; sale releases, outbound and unvalidated bills never link by header', async () => {
  const h = setup(); receipt(h, '31', '80240001'); receipt(h, '32', '80240002'); receipt(h, '33', '80240003'); receipt(h, '34', '80240004');
  const kronos = bill(h, { number: '14490' }, [['Freight Kronos Invoice # KLNX200 - 80240001', 725]]);
  const header = Medusa(h, { number: '1701', release_number: '80240001' });
  bill(h, { number: 'OUT', release_number: '80240002', shipment_direction: 'outbound' }, [['Freight', 600]]);
  bill(h, { number: 'SALE', release_number: '1002-80240003' }, [['Freight', 600]]);
  bill(h, { number: 'PEND', release_number: '80240004', validated: false }, [['Freight', 600]]);
  const out = await h.job({ apply: true });
  assert.deepEqual(out.links.map(l => [l.receipt_id, l.via, l.bill_line_id]), [['31', 'line', kronos.lines[0].id]]);
  assert(!h.tables.pnl_inbound_cost_versions.some(v => v.bill_line_id === header.lines[0].id), 'the header bill is not linked when a line names the load');
  const r = reasons(out);
  assert.equal(r['32'], 'no_bill_line_names_this_load'); assert.equal(r['33'], 'no_bill_line_names_this_load');
  assert.equal(r['34'], 'bill_not_validated');
});

test('header: validating the bill links its header load right away; another bill\'s validation leaves it alone', async () => {
  const h = setup(); receipt(h, '21', '80222715 - Buckland'); receipt(h, '41', '80250001');
  const other = bill(h, { number: '14491' }, [['Freight Kronos 80250001', 700]]);
  const medusa = Medusa(h);
  const r1 = await h.lib().inboundAutoLinkAfterValidation(h.db, other.bill.id, h.state.env);
  assert.deepEqual(r1, { ok: true, linked: 1, failed: 0 });
  assert.deepEqual(h.tables.pnl_inbound_cost_versions.map(v => v.bill_line_id), [other.lines[0].id]);
  const r2 = await h.lib().inboundAutoLinkAfterValidation(h.db, medusa.bill.id, h.state.env);
  assert.deepEqual(r2, { ok: true, linked: 1, failed: 0 });
  assert.deepEqual(h.tables.pnl_inbound_cost_versions.map(v => v.bill_line_id), [other.lines[0].id, medusa.lines[0].id]);
});

test('header reference rules on their own', () => {
  const h = setup(); const lib = h.lib();
  assert.equal(lib.headerLoadReference({ shipment_direction: 'inbound', release_number: ' 80222715 ' }), '80222715');
  assert.equal(lib.headerLoadReference({ shipment_direction: 'outbound', release_number: '80222715' }), null);
  assert.equal(lib.headerLoadReference({ shipment_direction: 'inbound', release_number: '1002-1159' }), null);
  assert.equal(lib.headerLoadReference({ shipment_direction: 'inbound', release_number: '1001 - 1022' }), null);
  assert.equal(lib.headerLoadReference({ shipment_direction: 'inbound', release_number: '12345' }), null);
  assert.equal(lib.headerLoadReference({ shipment_direction: 'inbound', release_number: null }), null);
  const ref = lib.autoLinkReference({ reference_number: '80222715 - Buckland' });
  assert.equal(lib.headerNamesReference('80222715', ref), true);
  assert.equal(lib.headerNamesReference('802227150', ref), false);
  assert.equal(lib.headerNamesReference('8022271', ref), false);
});
