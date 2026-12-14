// v55.83-AHS — Max 14 Dec: "Yes, small fix first". A person with "Invoice: Create" (and not "Invoice: Edit") saved invoices on the
// invoice screen, but the server refused the two steps that save who pays shipping / trucking (set_shipping_terms and
// set_customer_does) because it asked for "Invoice: Edit" only. The invoice was saved, its shipping terms never were.
// This test runs the REAL invoice-write route against a fake database. Made-up names and numbers only (the repo is public).
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'placeholder'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'placeholder';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra))); }
function read(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }
console.log('AHS — the person who makes the invoice can save its shipping terms and who-pays switches');

var state;
function fresh(o) {
  state = Object.assign({ perms: {}, status: 'draft', invoiceMissing: false, invoiceReadError: null, terms: null, audit: [], log: [],
    items: [{ description: 'Fixture goods', quantity: 1000, unit_price: 1.5, line_total: 1500 }, { description: 'Shipping Costs', quantity: 1, unit_price: 900, line_total: 900 }] }, o || {});
}
function run(st) {
  if (st.table === 'accounting_invoices') {
    if (st.op !== 'select') { state.log.push('WRITE-INVOICE'); }
    if (state.invoiceReadError) { return { data: null, error: { message: state.invoiceReadError } }; }
    return { data: state.invoiceMissing ? null : { id: 'inv-fixture-1', release_number: '1002-9001', approval_status: state.status }, error: null };
  }
  if (st.table === 'accounting_invoice_items') { return { data: state.items, error: null }; }
  if (st.table === 'hub_audit_log') { if (st.op === 'insert') { state.audit.push(st.row); } return { data: [], error: null }; }
  if (st.table === 'pl_release_part_estimates') { return { data: [], error: null }; }
  if (st.table === 'pl_invoice_terms') {
    if (st.op === 'upsert') { state.terms = Object.assign({}, state.terms || {}, st.row); state.log.push('save-terms'); return { data: [state.terms], error: null }; }
    return { data: state.terms, error: null };
  }
  return { data: [], error: null };
}
function q(table) {
  var st = { table: table, op: 'select', filters: {} };
  var b = { select: function () { return b; }, eq: function (k, v) { st.filters[k] = v; return b; }, in: function (k, v) { st.filters[k] = v; return b; }, order: function () { return b; }, limit: function () { return b; },
    insert: function (row) { st.op = 'insert'; st.row = row; return b; }, upsert: function (row) { st.op = 'upsert'; st.row = row; return b; }, update: function () { st.op = 'update'; return b; }, delete: function () { st.op = 'delete'; return b; },
    maybeSingle: function () { return Promise.resolve(run(st)); }, then: function (res, rej) { return Promise.resolve(run(st)).then(res, rej); } };
  return b;
}
var asked = [];
var realLoad = Module._load;
Module._load = function (request) {
  if (request === 'next/server') { return { NextResponse: { json: function (body, init) { return { body: body, status: (init && init.status) || 200 }; } } }; }
  if (request === '@supabase/supabase-js') { return { createClient: function () { return { from: q }; } }; }
  if (/verified-caller$/.test(request)) { return { verifiedCaller: function () { return Promise.resolve({ userId: 'user-fixture' }); } }; }
  if (/server-permissions$/.test(request)) {
    return { loadUserPermissions: async function () { return {}; }, userHasPermission: function () { return false; }, revenueSwitchedOff: function () { return false; },
      assertPermission: function (db, uid, perm) { asked.push(perm); return Promise.resolve(state.perms[perm] ? { ok: true } : { ok: false, status: 403, error: 'Missing permission: ' + perm }); } };
  }
  if (/invoice-extract-server$/.test(request)) { return { readInvoiceFromBase64: function () { return Promise.resolve(null); } }; }
  return realLoad.apply(this, arguments);
};
var route = require(path.join(root, 'src/app/api/accounting/invoice-write/route.js'));
Module._load = realLoad;
function call(body) { return route.POST({ json: function () { return Promise.resolve(Object.assign({ invoice_id: 'inv-fixture-1' }, body)); }, headers: { get: function () { return null; } } }); }
var TERMS = { action: 'set_shipping_terms', shipping_terms: 'CNF_SEPARATE', shipping_cost_estimate: 800 };
var CREATE_ONLY = { 'invoices.create': true };
var EDITOR = { 'invoices.edit': true };

(async function () {
  // ── 1. the defect and the fix: Create only, new (draft) invoice ──
  fresh({ perms: CREATE_ONLY });
  var r = await call(TERMS);
  check('1: Create only + draft invoice → the shipping terms SAVE (before AHS: refused every time)', r.status === 200 && r.body.ok === true && state.terms && state.terms.shipping_terms === 'CNF_SEPARATE' && Number(state.terms.shipping_cost_estimate) === 800, r);
  check('2: …and the save is on the audit trail as before', state.audit.some(function (a) { return a.action === 'invoice_shipping_terms_set'; }), state.audit.map(function (a) { return a.action; }));
  fresh({ perms: CREATE_ONLY, status: 'internal_review' });
  r = await call(TERMS);
  check('3: Create only + invoice sent for review (not approved yet) → saves', r.status === 200 && r.body.ok === true, r);
  fresh({ perms: CREATE_ONLY });
  r = await call({ action: 'set_shipping_terms', shipping_terms: 'EXW', shipping_cost_estimate: '' });
  check('4: Create only + EXW → saves with no cost (EXW rule unchanged)', r.status === 200 && r.body.ok === true && state.terms.shipping_terms === 'EXW' && state.terms.shipping_cost_estimate === null, r);

  // ── 2. what stays closed ──
  fresh({ perms: CREATE_ONLY, status: 'approved' });
  r = await call(TERMS);
  check('5: Create only + APPROVED invoice → refused (403), nothing saved, and the message says Edit or reopen', r.status === 403 && r.body.ok === false && state.terms === null && /approved/i.test(r.body.error) && /Invoice: Edit/.test(r.body.error), r);
  fresh({ perms: { 'invoices.view': true } });
  r = await call(TERMS);
  check('6: View only (no Create, no Edit) → refused (403) with the Edit message, nothing saved', r.status === 403 && state.terms === null && /invoices\.edit/.test(r.body.error), r);
  fresh({ perms: CREATE_ONLY, invoiceMissing: true });
  r = await call(TERMS);
  check('7: Create only + invoice not found → 404, nothing saved', r.status === 404 && state.terms === null, r);
  fresh({ perms: CREATE_ONLY, invoiceReadError: 'fixture read failure' });
  r = await call(TERMS);
  check('8: Create only + the invoice cannot be read → 500, nothing saved (never a guess)', r.status === 500 && state.terms === null && /Could not read the invoice/.test(r.body.error), r);
  fresh({ perms: CREATE_ONLY });
  r = await call({ action: 'set_shipping_terms', shipping_terms: 'CNF_SEPARATE', shipping_cost_estimate: '' });
  check('9: Create only + CNF with no cost → still refused by the existing rule (CNF needs the cost)', r.status === 400 && /CNF needs the shipping cost/.test(r.body.error) && state.terms === null, r);

  // ── 3. editors unchanged ──
  fresh({ perms: EDITOR, status: 'approved' });
  asked = [];
  r = await call(TERMS);
  check('10: Edit + approved invoice → saves as before (editors unchanged)', r.status === 200 && r.body.ok === true, r);
  check('11: for an editor the Edit switch is asked first and nothing else is needed', asked[0] === 'invoices.edit' && asked.indexOf('invoices.create') < 0, asked);

  // ── 4. the customer-does-trucking / freight switches: the same rule ──
  fresh({ perms: CREATE_ONLY });
  r = await call({ action: 'set_customer_does', part: 'trucking', value: true });
  check('12: Create only + draft → "customer does the trucking" switch saves', r.status === 200 && r.body.ok === true && state.terms && state.terms.customer_does_trucking === true, r);
  fresh({ perms: CREATE_ONLY, status: 'approved' });
  r = await call({ action: 'set_customer_does', part: 'freight', value: true });
  check('13: Create only + approved → the switch is refused (403), nothing saved', r.status === 403 && state.terms === null, r);
  fresh({ perms: {} });
  r = await call({ action: 'set_customer_does', part: 'freight', value: true });
  check('14: no invoice switches at all → refused (403)', r.status === 403 && state.terms === null, r);

  // ── 5. source: only these two steps change ──
  var src = read('src/app/api/accounting/invoice-write/route.js');
  check('15 (source): set_shipping_terms and set_customer_does use the new check', /if \(action === 'set_shipping_terms'\) \{\s*var sg = await assertTermsWriter\(db, by, req, invoiceId\);/.test(src) && /if \(action === 'set_customer_does'\) \{\s*var scd = await assertTermsWriter\(db, by, req, invoiceId\);/.test(src));
  check('16 (source): no other action uses it', src.split('await assertTermsWriter(').length - 1 === 2);
  check('17 (source): approval, reopen and line-product gates are unchanged', /var permKey = \(status === 'approved'\) \? 'invoices\.approve' : 'invoices\.edit';/.test(src) && /if \(action === 'reopen'\) \{\s*var rgate = await assertPermission\(db, by, 'invoices\.approve', req\);/.test(src) && /if \(action === 'set_line_product'\) \{\s*var lgate = await assertPermission\(db, by, 'invoices\.edit', req\);/.test(src));
  var perms = read('src/lib/bank-permissions.js');
  check('18 (source): the reason — the invoice screen lets Create save an invoice (canCreateInvoice accepts invoice.create)', /export function canCreateInvoice[^\n]*'invoice\.create'/.test(perms));
  var tab = read('src/components/AccountingInvoicesTab.jsx');
  check('19 (source): the screen still sends the terms after the invoice is saved, and still says PARTLY SAVED if that step fails', tab.indexOf("action: 'set_shipping_terms'") > 0 && tab.indexOf('PARTLY SAVED: the invoice is saved') > 0);
  var me = read('__tests__/test-v55-83-ahs-invoice-terms-maker.js');
  check('20: made-up names only in this test (Fixture …)', /Fixture goods/.test(me) && !/[A-Z]{4,} (?:EGYPT|INC|LLC)\b/.test(me));

  console.log('\nAHS: ' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
