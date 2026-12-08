// v55.83 wire one-list (Max 8 Dec 2026): the second signer's ONE list — one result per bill (PASS / PASS — REVIEWED / FAIL /
// SERVICE / CAN'T CHECK), one action per line, who approved a difference (figures, when, note), the first validator's record under
// each bill, the counter, and the signature at the bottom of the same list. Proves (1) the pure words and results, (2) the route's
// warehouse_review_status gives each bill its result + approvals by name + the comparisons it shows, and a confirmation sent with
// those comparisons is accepted while an old one is still refused, (3) the real component renders the list from that data.
// Synthetic names only (the repo is public).
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'x';
require(path.join(__dirname, '../node_modules/sucrase/register'));

let pass = 0;
function check(label, fn) { fn(); pass++; console.log('  ✓ ' + label); }

const lib = require('../src/lib/wire-warehouse-review.js');
const ui = require('../src/lib/wire-sign-checklist.js');

const base = { comparison_fp: 'fp', last_verified_at: '2026-12-01T00:00:00Z' };
const matched = Object.assign({ item_key: 'g1', outcome: 'matched', state: 'unreviewed', product_label: 'Widget A' }, base);
const accepted = Object.assign({ item_key: 'g2', outcome: 'discrepancy', state: 'accepted', product_label: 'Widget B',
  figures: { billed: 3957, received: 4562, unit: 'lb', diff: 605, pct: 15.29 },
  decision: { kind: 'accept_discrepancy', actor: 'u-ann', at: '2026-12-08T16:55:37Z', reason: 'Pallet tare revised' } }, base);
const open = Object.assign({ item_key: 'g3', outcome: 'discrepancy', state: 'unreviewed', product_label: 'Widget C', outcome_words: 'Weight / quantity discrepancy',
  figures: { billed: 100, received: 120, unit: 'lb', diff: 20, pct: 20 } }, base);
const noReceipt = Object.assign({ item_key: 'b:x|unlinked', kind: 'bill', outcome: 'no_receipt', state: 'accepted', outcome_words: 'No receipt found',
  decision: { kind: 'accept_discrepancy', actor: 'u-ann', at: '2026-12-07T21:50:40Z', reason: 'received in the obsoletes section' } }, base);

console.log('1. results and words');
check('a matched line passes; an accepted difference passes; an undecided one does not', () => {
  assert.equal(lib.passingWireRow(matched), true);
  assert.equal(lib.passingWireRow(accepted), true);
  assert.equal(lib.passingWireRow(open), false);
  assert.equal(lib.passingWireComparison([matched, accepted]), true);
  assert.equal(lib.passingWireComparison([matched, open]), false);
});
check('a changed figure after the decision blocks again (needs_revalidation)', () => {
  assert.equal(lib.passingWireRow(Object.assign({}, accepted, { state: 'needs_revalidation' })), false);
});
check('approvals list only the passing lines a PERSON passed, with the figures as they stood', () => {
  const a = lib.wireBillApprovals([matched, accepted, open, noReceipt]);
  assert.equal(a.length, 2);
  assert.equal(a[0].label, 'Widget B'); assert.equal(a[0].figures.received, 4562); assert.equal(a[0].reason, 'Pallet tare revised');
  assert.equal(a[1].figures, null); assert.equal(a[1].outcome, 'no_receipt');
});
check('failing lists the lines still to decide', () => {
  const f = lib.wireBillFailing([matched, accepted, open]);
  assert.deepEqual(f.map(x => x.label), ['Widget C']);
});
check('one result per bill: PASS vs PASS — REVIEWED vs FAIL vs SERVICE vs CAN’T CHECK', () => {
  assert.equal(lib.wireBillResult({ approvals: [] }), 'pass');
  assert.equal(lib.wireBillResult({ approvals: [{}] }), 'reviewed');
  assert.equal(lib.wireBillResult({ reason: 'Confirm the receipt…' }), 'fail');
  assert.equal(lib.wireBillResult({ service: true }), 'service');
  assert.equal(lib.wireBillResult({ blocked: true, reason: 'outside' }), 'blocked');
  assert.equal(ui.RESULT_LOOK.reviewed.label, 'PASS — REVIEWED');
  assert.notEqual(ui.RESULT_LOOK.reviewed.bg, ui.RESULT_LOOK.pass.bg); // reads differently at a glance
});
check('one action per line', () => {
  assert.equal(ui.lineAction({ result: 'pass' }).label, 'Confirm');
  assert.equal(ui.lineAction({ result: 'reviewed' }).label, 'Confirm');
  assert.equal(ui.lineAction({ result: 'fail' }).label, 'Look at it');
  assert.equal(ui.lineAction({ result: 'service', service: true }).label, 'View bill');
  assert.equal(ui.lineAction({ result: 'pass', confirmed: true }), null);
  assert.equal(ui.lineAction({ result: 'blocked' }), null);
});
check('the approval line says who, when, the figures and the note', () => {
  const w = ui.approvalWords({ kind: 'accept_discrepancy', by_name: 'Ann Example', at: '2026-12-08T16:55:37Z', label: 'Widget B', reason: 'Pallet tare revised',
    figures: { billed: 3957, received: 4562, unit: 'lb', diff: 605, pct: 15.29 } });
  assert.equal(w, 'Difference approved by Ann Example · Dec 8, 11:55 AM ET — Widget B billed 3,957 lb vs warehouse 4,562 lb (+605 lb, +15.29%) — note: “Pallet tare revised”');
  assert.match(ui.approvalWords({ by_name: 'Ann Example', label: 'The bill as a whole', outcome_words: 'No receipt found', reason: 'obsoletes' }), /The bill as a whole — no receipt found — note: “obsoletes”/);
});
check('the first validator: who / when, each issue with its note, each change', () => {
  const v = ui.validatorLines({ by_name: 'Bo Sample', at: '2026-12-08T16:43:00Z', issue_decisions: [{ issue: 'Price check', decision: 'validated', note: 'agreed price', by_name: 'Bo Sample' }],
    changes: [{ text: 'Amount $45,000.00 → $45,250.00', by_name: 'Bo Sample' }] });
  assert.equal(v.who, 'Bo Sample · Dec 8, 11:43 AM ET');
  assert.equal(v.items[0].mark, '✓ Validated —'); assert.equal(v.items[0].note, 'Why: “agreed price”');
  assert.equal(v.items[1].mark, 'Changed —'); assert.equal(v.items[1].text, 'Amount $45,000.00 → $45,250.00');
  assert.equal(ui.validatorLines({ by_name: 'Bo Sample' }).items[0].text, 'No issues raised. Nothing changed.');
});
check('the counter and the numbered path', () => {
  const bills = [{ bill_number: '1', confirmed: true, result: 'pass' }, { bill_number: '2', result: 'fail' }, { bill_number: '3', result: 'service', service: true }];
  assert.equal(lib.wireChecklistCounter(bills).text, '1 of 3 confirmed — 2 left: bill 2 needs your approval · bill 3 (service) to view and confirm');
  assert.equal(lib.wireChecklistCounter(bills.map(b => Object.assign({}, b, { confirmed: true }))).text, '3 of 3 confirmed — you can sign now.');
  const st = ui.checklistSteps(bills, false);
  assert.deepEqual(st.map(s => s.state), ['current', 'waiting', 'waiting']);
  assert.equal(st[1].sub, '1 bill needs your approval');
  assert.deepEqual(ui.checklistSteps(bills.map(b => Object.assign({}, b, { confirmed: true })), false).map(s => s.state), ['done', 'done', 'current']);
});

// ── 2. the route
const MemDB = require('./helpers/memdb-wires');
const billIds = ['c1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002'];
const serviceId = 'c1000000-0000-0000-0000-000000000003';
const db = new MemDB({
  users: [['first', 'Ann Example'], ['second', 'Cy Second']].map(([id, name]) => ({ id, name, role: 'super_admin', active: true })),
  vendor_bills: billIds.map((id, i) => ({ id, bill_number: 'G-' + i, vendor_name: 'NexPac Corporation', bill_date: '2026-11-01',
    record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', other_reference: 'R-' + i, total_amount: 400, validation_status: 'validated' })).concat({
    id: serviceId, bill_number: 'S-1', vendor_name: 'NexPac Corporation', bill_date: '2026-11-01',
    record_status: 'active', bill_type: 'supplier', shipment_direction: 'operational', total_amount: 80, validation_status: 'validated' }),
  wc_decisions: [{ id: 'd0000000-0000-0000-0000-000000000001', item_key: 'b:' + serviceId + '|unlinked', kind: 'accept_discrepancy', actor: 'first',
    at: '2026-12-07T21:57:38Z', reason: 'operational fees are not in the warehouse', bill_ids: [serviceId] }],
});
db.hooks = { wc_decisions: { insert(row) {
  if (db.t.wc_decisions.some(existing => existing.id === row.id)) return { code: '23505' };
  row.at = new Date().toISOString();
} } };
function stub(file, exports) {
  const id = require.resolve(file);
  require.cache[id] = Object.assign(new Module(id), { filename: id, loaded: true, exports });
}
stub('@supabase/supabase-js', { createClient: () => db });
stub('../src/lib/verified-caller.js', { verifiedCaller: async (_req, body) => ({ userId: body.user_id }) });
const warehouse = require('../src/lib/weight-check-server.js');
const rows = [
  Object.assign({}, matched, { item_key: 'k0', bill_ids: [billIds[0]], bill_lines: [{ bill_id: billIds[0] }], kind: 'product' }),
  Object.assign({}, accepted, { item_key: 'k1', bill_ids: [billIds[1]], bill_lines: [{ bill_id: billIds[1] }], kind: 'product', decision: Object.assign({}, accepted.decision, { actor: 'first' }) }),
];
stub('../src/lib/weight-check-server.js', Object.assign({}, warehouse, {
  assemble: async (_db, ids) => ({ items: rows.filter(row => ids.includes(row.bill_ids[0])) }),
}));
const route = require('../src/app/api/accounting/wire-packages/route.js');
async function call(user, action, params) {
  const res = await route.POST({ json: async () => Object.assign({ user_id: user, action }, params), headers: require('./helpers/test-sign-in').signedHeaders(user) });
  return Object.assign(await res.json(), { status: res.status });
}

(async function () {
  console.log('2. the route');
  const draft = await call('first', 'save_draft', { payee_kind: 'vendor', payee_name: 'NexPac Corporation',
    lines: billIds.map(bill_id => ({ bill_id, amount: 400 })).concat({ bill_id: serviceId, amount: 80 }) });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const id = draft.id;
  assert.equal((await call('first', 'run_check', { id })).pass, true);
  for (const bill_id of [...billIds, serviceId]) assert.equal((await call('first', 'review_bill', { id, bill_id })).ok, true);
  assert.equal((await call('first', 'signoff', { id, note: 'Checked every bill and approval.' })).slot, 1);

  const status = await call('second', 'warehouse_review_status', { id });
  const byNo = Object.fromEntries(status.bills.map(b => [b.bill_number, b]));
  check('every bill on the wire is listed, goods and service', () => assert.equal(status.bills.length, 3));
  check('a bill that matched by itself reads PASS', () => { assert.equal(byNo['G-0'].result, 'pass'); assert.equal(byNo['G-0'].approvals.length, 0); });
  check('a bill passed by an approved difference reads PASS — REVIEWED, with who (by name), when, figures, note', () => {
    const b = byNo['G-1']; assert.equal(b.result, 'reviewed');
    assert.equal(b.approvals[0].by_name, 'Ann Example'); assert.equal(b.approvals[0].reason, 'Pallet tare revised'); assert.equal(b.approvals[0].figures.billed, 3957);
    assert.equal(b.approvals[0].actor, undefined); // ids stay on the server
  });
  check('a service bill reads SERVICE and shows the Warehouse check review note by name', () => {
    const s = byNo['S-1']; assert.equal(s.result, 'service'); assert.equal(s.service_note.by_name, 'Ann Example'); assert.match(s.service_note.reason, /operational fees/);
  });
  check('each goods bill carries the comparisons shown', () => assert.deepEqual(byNo['G-1'].version, ['k1:fp']));

  const ok = await call('second', 'confirm_warehouse_bill', { id, bill_id: billIds[1], comparisons: byNo['G-1'].version });
  check('confirming with the comparisons shown is accepted', () => { assert.equal(ok.ok, true); assert.equal(ok.bills.find(b => b.bill_id === billIds[1]).confirmed, true); });
  rows[0].comparison_fp = 'fp-new';
  const stale = await call('second', 'confirm_warehouse_bill', { id, bill_id: billIds[0], comparisons: byNo['G-0'].version });
  check('a figure that changed after the list was read is refused (re-confirm on the new figures)', () => assert.equal(stale.status, 409));
  const early = await call('second', 'signoff', { id, note: 'all checked' });
  check('signing still waits for every bill', () => assert.equal(early.status, 409));
  const fresh = await call('second', 'warehouse_review_status', { id });
  const g0 = fresh.bills.find(b => b.bill_id === billIds[0]);
  assert.equal((await call('second', 'confirm_warehouse_bill', { id, bill_id: billIds[0], comparisons: g0.version })).ok, true);
  assert.equal((await call('second', 'confirm_warehouse_bill', { id, bill_id: serviceId, comparisons: [] })).ok, true);
  const signed = await call('second', 'signoff', { id, note: 'all checked' });
  check('once every bill is confirmed the second signature goes through', () => assert.equal(signed.approved, true, JSON.stringify(signed)));

  // ── 3. the real component, rendered
  console.log('3. the component');
  stub('../src/components/WeightCheckInvoices.jsx', { __esModule: true, default: function () { return null; } });
  stub('../src/components/BillDocViewer.jsx', { __esModule: true, default: function () { return null; } });
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const Checklist = require('../src/components/WireSignChecklist.jsx').default;
  const lines = [{ bill_id: billIds[1], amount: 400, bill: { bill_number: 'G-1' }, settled: { by_name: 'Bo Sample', at: '2026-12-08T16:43:00Z', issue_decisions: [{ issue: 'Weight difference', decision: 'validated', note: 'tare' }] } }];
  const html = renderToStaticMarkup(React.createElement(Checklist, { defaultOpen: true, pkg: { id, seq: 19 }, lines, wc: { bills: status.bills }, signoff1: { name: 'Ann Example', at: '2026-12-08T15:00:00Z', note: 'Checked every bill' },
    note: '', setNote() {}, onSign() {}, signBlocked: false, api: async () => ({}), toast: null }));
  check('one button names the count', () => assert.match(html, /Check the bills \(3\)/));
  check('the numbered path is shown', () => { assert.match(html, /Check bills/); assert.match(html, /Approve any failures/); assert.match(html, />Sign</); });
  check('PASS, PASS — REVIEWED and SERVICE each appear once as a block', () => {
    assert.equal((html.match(/data-testid="result-block"[^>]*>PASS</g) || []).length, 1);
    assert.equal((html.match(/>PASS — REVIEWED</g) || []).length, 1);
    assert.equal((html.match(/>SERVICE</g) || []).length, 1);
  });
  check('the approved difference is spelled out on the line', () => assert.match(html, /Difference approved by Ann Example · Dec 8, 11:55 AM ET — Widget B billed 3,957 lb vs warehouse 4,562 lb/));
  check('the first validator and the first signer are shown', () => { assert.match(html, /1ST VALIDATOR/); assert.match(html, /Bo Sample/); assert.match(html, /Why: “tare”/); assert.match(html, /1ST SIGNATURE/); assert.match(html, /Note: “Checked every bill”/); });
  check('the counter and a locked Sign while bills are left', () => {
    assert.match(html, /0 of 3 confirmed — 3 left/);
    assert.match(html, /data-testid="sign-second" disabled=""/);
  });
  check('no general Warehouse check tools in the list', () => { assert.doesNotMatch(html, /Tolerance|Vendors checked|Show \(last reading\)/); });
  const allDone = status.bills.map(b => Object.assign({}, b, { confirmed: true }));
  const html2 = renderToStaticMarkup(React.createElement(Checklist, { defaultOpen: true, pkg: { id }, lines, wc: { bills: allDone }, signoff1: null, note: '', setNote() {}, onSign() {}, signBlocked: false, api: async () => ({}) }));
  check('all confirmed: Sign as 2nd is enabled right there', () => { assert.match(html2, /3 of 3 confirmed — you can sign now/); assert.doesNotMatch(html2, /data-testid="sign-second" disabled/); });
  console.log('wire sign one-list: ' + pass + '/' + pass + ' passed');
})().catch(function (error) { console.error(error); process.exitCode = 1; });
