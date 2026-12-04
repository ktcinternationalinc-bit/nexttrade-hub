// New wire payability only. Real routes/helpers against MemDB; no network or SQL.
// Run: node __tests__/test-wire-validated-payability.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
delete process.env.ANTHROPIC_API_KEY;
global.fetch = () => { throw new Error('Network forbidden in wire payability tests'); };
require(path.join(root, 'node_modules/sucrase/register'));
const MemDB = require('./helpers/memdb-wires');
let db;
const originalLoad = Module._load;
Module._load = function (name) {
  if (name === '@supabase/supabase-js') return { createClient: () => db };
  if (/lib[\\/]verified-caller(\.js)?$/.test(name)) return require('./helpers/stub-verified-caller');
  return originalLoad.apply(this, arguments);
};
// ACA: a passing Warehouse Check comparison for each goods bill (assemble stubbed as in test-wire-warehouse-second-signature.js)
require('../src/lib/weight-check-server').assemble = async (_db, ids) => ({ items: ids.map(b => ({ bill_ids: [b], bill_lines: [{ bill_id: b }], item_key: 'wh-' + b, kind: 'product',
  comparison_fp: 'fp-1', outcome: 'equal', last_verified_at: '2026-11-28T11:00:00.000Z', state: 'unreviewed' })) });
const route = require('../src/app/api/accounting/wire-packages/route');
const W = require('../src/lib/wire-audit');
const T = require('../src/lib/wire-bill-tree');
const F = require('../src/lib/wire-fill');
const S = require('../src/lib/wire-package-server');
const { loadPackage } = require('../src/lib/wire-package-load');
const V = require('../src/lib/wire-vendor-auto-close');
const US = require('../src/lib/business-of').US_WAVE_BUSINESS_ID;
const TODAY = require('../src/lib/et-time').todayET();
let checks = 0;
function check(name, ok, detail) { assert.ok(ok, name + (detail ? ': ' + JSON.stringify(detail) : '')); checks++; console.log('PASS ' + name); }
function id(n) { return 'aa100000-0000-4000-8000-' + String(n).padStart(12, '0'); }
function seed(kind = 'affiliate', status = 'validated') {
  const payee = kind === 'affiliate' ? 'NextTrade Industries' : kind === 'vendor' ? 'Example Vendor' : 'RTM Capital';
  db = new MemDB({
    users: [{ id: 'u1', name: 'Preparer', role: 'staff', active: true }, { id: 'u2', name: 'Signer', role: 'staff', active: true }, { id: 'u9', name: 'Admin', role: 'super_admin', active: true }, { id: 'viewer', role: 'staff', active: true }],
    module_permissions: ['u1', 'u2'].flatMap(user => ['accounting.clickbooks.access', 'wires.prepare', 'wires.signoff', 'wires.send', 'wires.override', 'bills.view', 'bills.weight_check.view'].map(key => ({ user_id: user, module_name: key, has_access: true }))).concat(
      ['accounting.clickbooks.access', 'wires.view'].map(key => ({ user_id: 'viewer', module_name: key, has_access: true }))),
    vendor_bills: [{ id: id(1), vendor_name: 'Example Vendor', bill_number: 'B-1', bill_date: '2026-11-01', total_amount: 100, record_status: 'active', validation_status: status,
      paid_via: kind === 'vendor' ? null : payee, shipment_direction: 'inbound', other_reference: 'PO-1', bill_type: 'supplier', wave_business_id: US }],
    company_bill_links: kind === 'affiliate' ? [{ id: 'link', company_id: 'NEXTRADE_BOOKS', bill_id: id(1), status: 'active' }] : [],
    wire_packages: [], wire_package_lines: [], vendor_bill_payments: [], wire_package_files: [], wire_package_overrides: [], wire_bill_reviews: [], hub_audit_log: [],
    paid_through_parties: [], bank_transactions: [], expense_rules: [],
    // v55.83-ACA (101bf4f1): the second signer confirms the bill in Warehouse Check — its vendor is in scope (as test-wire-warehouse-second-signature.js)
    wc_vendor_scope: [{ version: 1, vendor_keys: ['example vendor'], vendor_names: ['Example Vendor'] }], wc_decisions: [],
  });
  db.hooks = { wc_decisions: { insert(row) { if (db.t.wc_decisions.some(x => x.id === row.id)) return { code: '23505' }; row.at = new Date().toISOString(); } } };
  db.partialWires = true;
  db.rpcs = { hub_payment_guards_installed: () => true };
  return { payee_kind: kind, payee_name: payee, lines: [{ bill_id: id(1), amount: 60 }] };
}
async function call(body, user = 'u1') {
  const res = await route.POST({ json: async () => ({ user_id: user, ...body }), headers: require('./helpers/test-sign-in').signedHeaders(user) });
  return { ...await res.json(), http: res.status };
}
const pkg = key => db.t.wire_packages.find(p => p.id === key);
function snapshot() { return JSON.stringify(['vendor_bills', 'wire_packages', 'wire_package_lines', 'vendor_bill_payments', 'wire_package_files', 'wire_package_overrides', 'hub_audit_log'].map(t => db.t[t])); }
async function draft(body) {
  const r = await call({ action: 'save_draft', ...body });
  assert.equal(r.ok, true, JSON.stringify(r)); return r.id;
}
async function sign(key, user) {
  const first = pkg(key).signoff1_by;
  if (first && first !== user) { // ACA: after the first signature the second signer confirms in Warehouse Check instead of review_bill
    const confirmed = await call({ action: 'confirm_warehouse_bill', id: key, bill_id: id(1), comparisons: ['wh-' + id(1) + ':fp-1'] }, user);
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  } else if (!first) {
  const review = await call({ action: 'review_bill', id: key, bill_id: id(1) }, user);
  assert.equal(review.ok, true, JSON.stringify(review));
  }
  return call({ action: 'signoff', id: key, note: 'Verified bill and amounts against the records' }, user);
}
async function approved(body) {
  const key = await draft(body);
  assert.equal((await sign(key, 'u1')).ok, true);
  assert.equal((await sign(key, 'u2')).ok, true);
  return key;
}
// Interleave a validation change/failure at the final authoritative query,
// after the initial package/bill snapshot and its audit have already been read.
function atValidationRead(effect) {
  const from = db.from.bind(db);
  db.from = function (table) {
    const q = from(table); const select = q.select;
    q.select = function (cols) {
      if (table === 'vendor_bills' && cols === 'id, vendor_name, bill_number, validation_status') {
        const run = q.run;
        q.run = function () { const error = effect(); return error ? { data: null, error: { message: error } } : run.call(q); };
      }
      return select.apply(q, arguments);
    };
    return q;
  };
}

(async function () {
  const pending = { id: 'pending', vendor_name: 'Vendor', validation_status: 'pending', nextrade_bill: true, open: 100 };
  const valid = { ...pending, id: 'valid', validation_status: 'validated', open: 80 };
  for (const status of [null, undefined, '', 'pending', 'reopened', 'approved', 'VALIDATED', true]) {
    check('strict validation state: ' + status, !W.wireReady({ ...pending, validation_status: status }));
  }
  check('existing selection does not exempt reopened bill', !T.canTick(pending, { pending: '25' }));
  check('visible list retains unvalidated bills', T.wireBillsToShow([pending, valid], {}, false).length === 2);
  const picks = T.tickGroup({ pending: '25', valid: '40' }, [pending, valid], true);
  check('group selection drops unvalidated picks, preserves valid typed amount', !picks.pending && picks.valid === '40');
  const totals = T.groupTotals([pending, valid], { pending: '25', valid: '40' });
  check('group totals count all displayed bills, only valid picks payable', totals.count === 2 && totals.open === 180 && totals.tickable === 1 && totals.ticked === 1 && totals.pay === 40);
  const preset = T.presetPick({ pending: '25' }, [pending], 'pending');
  check('preset cannot retain an unvalidated pick', !preset.ticked && !preset.picks.pending && /validat/.test(preset.why));
  const fill = F.fillToAmount([pending, valid], 50, {});
  check('amount-fill skips NextTrade unvalidated bill', fill.ok && !fill.picks.pending && Number(fill.picks.valid) === 50);

  for (const kind of ['affiliate', 'service_provider', 'vendor']) {
    const body = seed(kind, 'pending');
    const listed = await call({ action: 'open_bills', ...body });
    check(kind + ' unvalidated bill displayed, never fabricated as validated', listed.ok && listed.bills.length === 1 && listed.bills[0].validation_status === 'pending' && listed.not_validated.length === 1, listed);
    const before = snapshot();
    const denied = await call({ action: 'save_draft', ...body, past: true, nextrade_bill: true, validation_status: 'validated', lines: [{ bill_id: id(1), amount: 50, validation_status: 'validated' }] });
    check(kind + ' new allocation rejects forged flags without writes', !denied.ok && denied.http === 409 && /not validated/.test(denied.error) && snapshot() === before, denied);
    const superDenied = await call({ action: 'save_draft', ...body }, 'u9');
    check(kind + ' super admin cannot bypass new payment rule', !superDenied.ok && snapshot() === before, superDenied);
  }

  let body = seed('affiliate');
  let key = await draft(body);
  db.t.vendor_bills[0].validation_status = 'pending';
  let before = snapshot();
  let denied = await call({ action: 'save_draft', ...body, id: key, lines: [{ bill_id: id(1), amount: 70 }] });
  check('reopened existing draft line cannot be reallocated', !denied.ok && snapshot() === before, denied);
  const reopenedList = await call({ action: 'open_bills', ...body, package_id: key });
  check('reopened selected bill remains displayed but is not tickable', reopenedList.bills.length === 1 && !T.canTick(reopenedList.bills[0], { [id(1)]: '60' }));
  const otherList = await call({ action: 'open_bills', ...body });
  check('partially reserved unvalidated bill stays visible', otherList.bills.length === 1 && otherList.bills[0].open === 40 && otherList.not_validated.length === 1);

  body = seed('affiliate', 'pending');
  const legacy = { id: id(10), seq: 1, status: 'draft', payee_kind: 'affiliate', payee_name: body.payee_name, fee_amount: 0, updated_at: '2026-11-01T00:00:00Z' };
  db.t.wire_packages.push(legacy);
  db.t.wire_package_lines.push({ id: id(11), package_id: legacy.id, bill_id: id(1), amount: 60, is_open: true });
  let loaded = await loadPackage(db, legacy.id);
  Object.assign(legacy, { check_hash: loaded.hash, check_pass: true, checked_at: TODAY, ai_ok: true, signoff1_by: 'u1', signoff1_hash: loaded.hash, signoff2_by: 'u2', signoff2_hash: loaded.hash });
  before = snapshot();
  denied = await call({ action: 'signoff', id: legacy.id, note: 'Old passing audit must not authorize payment' }, 'u9');
  check('legacy NextTrade passing audit cannot authorize another signature', !denied.ok && snapshot() === before, denied);
  denied = await call({ action: 'mark_sent', id: legacy.id, sent_date: TODAY, bank_reference: 'ref-123', proof_path: 'pv/wire-proof.pdf' });
  check('legacy approved NextTrade exception cannot be sent', !denied.ok && /not validated/i.test(denied.error) && snapshot() === before, denied);
  const blocked = (await loadPackage(db, legacy.id)).live.checks.find(c => c.code === 'BILL_NOT_VALIDATED');
  const override = await call({ action: 'override_check', id: legacy.id, check_key: W.checkKey(blocked), reason: 'Attempt to override validation' }, 'u9');
  check('validation block is never overridable', !override.ok && !W.OVERRIDABLE.BILL_NOT_VALIDATED && snapshot() === before, override);
  const legacyHash = loaded.hash;
  legacy.status = 'attached';
  legacy.check_result = { pass: true, checks: [{ code: 'NEXTRADE_BILL', level: 'info', text: 'Historical approval' }] };
  before = snapshot();
  loaded = await loadPackage(db, legacy.id);
  const history = await call({ action: 'get', id: legacy.id });
  check('historical attached wire stays complete with unchanged fingerprint/records', history.ok && loaded.hash === legacyHash && loaded.status === 'complete' && snapshot() === before, history.error);

  body = seed('vendor', 'pending');
  const past = await call({ action: 'open_bills', ...body, past: true }, 'u9');
  check('intentional super-admin past-payment picker remains available', past.ok && past.bills.length === 1 && past.not_validated.length === 0);

  for (const action of ['save_draft', 'signoff', 'mark_sent', 'funding_send']) {
    body = seed();
    key = action === 'save_draft' ? null : action === 'signoff' ? await draft(body) : await approved(body);
    if (action === 'signoff') assert.equal((await call({ action: 'review_bill', id: key, bill_id: id(1) })).ok, true);
    let rpcCalls = 0;
    if (action === 'funding_send') {
      pkg(key).funding_txn_id = id(90);
      const current = await loadPackage(db, key);
      Object.assign(pkg(key), { check_hash: current.hash, signoff1_hash: current.hash, signoff2_hash: current.hash });
      db.rpcs.wire_request_send = () => { rpcCalls++; return { ok: true }; };
    }
    atValidationRead(() => { db.t.vendor_bills[0].validation_status = 'pending'; });
    const packageBefore = JSON.stringify(db.t.wire_packages);
    const paymentBefore = JSON.stringify(db.t.vendor_bill_payments);
    denied = await call(action === 'save_draft' ? { action, ...body } : action === 'signoff' ? { action, id: key, note: 'Verified every bill against records' } : { action: 'mark_sent', id: key, sent_date: TODAY, bank_reference: 'ref-123', proof_path: 'pv/wire-proof.pdf' });
    check(action + ' final recheck rejects reopen after earlier read, no payment/signature', !denied.ok && /Unvalidated/.test(denied.error) && JSON.stringify(db.t.wire_packages) === packageBefore && JSON.stringify(db.t.vendor_bill_payments) === paymentBefore && db.t.wire_package_files.length === 0 && rpcCalls === 0, denied);
  }

  body = seed(); before = snapshot();
  atValidationRead(() => 'validation read unavailable');
  denied = await call({ action: 'save_draft', ...body });
  check('validation read failure fails closed with no writes', !denied.ok && denied.http === 503 && snapshot() === before, denied);
  seed();
  const missing = await S.checkWireBillValidation(db, [{ bill_id: id(999) }]);
  check('missing validation row fails closed', !missing.ok && /missing bill/.test(missing.error));

  body = seed('vendor'); key = await approved(body);
  loaded = await loadPackage(db, key);
  db.t.vendor_bills[0].validation_status = 'pending'; before = snapshot();
  const bank = { id: id(90), direction: 'out', amount_abs: 60, date: TODAY, wave_business_id: US, name: 'WIRE EXAMPLE VENDOR' };
  denied = await V.sendVendorWireFromBank(db, loaded, bank, 'u1');
  check('bank-feed send reloads stale approved package', !denied.ok && snapshot() === before, denied);
  db.t.bank_transactions.push(bank);
  const auto = await V.autoCloseVendorWires(db, {});
  check('auto-close cannot pay reopened bill', auto.closed.length === 0 && db.t.vendor_bill_payments.length === 0 && pkg(key).status === 'draft', auto);

  body = seed(); key = await draft(body);
  denied = await call({ action: 'signoff', id: key }, 'viewer');
  check('signoff permission still enforced', !denied.ok && denied.http === 403, denied);
  denied = await call({ action: 'signoff', id: key, note: 'Have not opened the bill yet' });
  check('per-bill review still required', !denied.ok && /check every bill/.test(denied.error), denied);
  assert.equal((await sign(key, 'u1')).ok, true);
  denied = await sign(key, 'u1');
  check('two different signers still required', !denied.ok && /DIFFERENT/.test(denied.error), denied);
  assert.equal((await sign(key, 'u2')).ok, true);
  const sent = await call({ action: 'mark_sent', id: key, sent_date: TODAY, bank_reference: 'ref-123', proof_path: 'pv/wire-proof.pdf' });
  check('validated NextTrade wire still saves, reviews, signs twice and sends', sent.ok && pkg(key).status === 'sent', sent);

  // Render and exercise the actual picker row, extracted by AST (not a rewritten fixture).
  const parser = require('@babel/parser');
  const React = require('react');
  const renderToStaticMarkup = require('react-dom/server').renderToStaticMarkup;
  const sucrase = require('sucrase');
  const source = fs.readFileSync(path.join(root, 'src/components/WirePackagesPanel.jsx'), 'utf8');
  let rowNode;
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'VariableDeclarator' && node.id.name === 'renderRow') rowNode = node.init;
    Object.values(node).forEach(value => Array.isArray(value) ? value.forEach(walk) : value && value.type && walk(value));
  }
  walk(parser.parse(source, { sourceType: 'module', plugins: ['jsx'] }));
  assert.ok(rowNode);
  const code = sucrase.transform('const row = ' + source.slice(rowNode.start, rowNode.end) + ';', { transforms: ['jsx'] }).code;
  let toggles = 0;
  const renderRow = new Function('React', 'ed', 'wireReady', 'pickedVendor', 'togglePick', 'INK', 'MUTED', 'SUB', 'ValidateInline', 'perms', 'userProfile', 'toast', 'loadBills', 'BillFields', 'busy', 'saveField', 'fmt', 'setEd', 'scopeBills', 'scoped', code + '\nreturn row;')(
    React, { kind: 'affiliate', picks: { pending: '25' } }, W.wireReady, null, () => { toggles++; }, '#111', '#555', '#333', () => null, {}, {}, {}, () => {}, () => null, false, () => {}, n => String(n), () => {},
    new Map(), false); // ABW (d8f2c6b4): the row also reads the selected-bills scope; none here
  const row = renderRow(pending);
  const html = renderToStaticMarkup(React.createElement('table', null, React.createElement('tbody', null, row)));
  const checkbox = row.props.children[0].props.children;
  row.props.onClick();
  check('real picker row labels Unvalidated, checkbox disabled/unselected, row cannot select', html.includes('Unvalidated') && html.includes('Not payable') && checkbox.props.disabled && !checkbox.props.checked && toggles === 0);
  check('reopened picked bill has no payment amount input', !/value="25"/.test(html));
  renderRow(valid).props.onClick();
  check('real validated row is selectable', toggles === 1);
  console.log('\n' + checks + ' wire payability checks passed. No live data or SQL used.');
})().catch(error => { console.error(error); process.exitCode = 1; });
