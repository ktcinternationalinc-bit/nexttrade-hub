// Max, 24 Dec 2026 — two reports from the team about inbound trucking bills:
//  1. "Check warehouse" said no match for a load that WAS in the warehouse: the Hub holds only the receipts somebody asked for, and
//     nobody had asked. → The Hub now asks the warehouse by itself (saving, opening, Check warehouse), a little and never twice.
//  2. An inbound bill was told its load "is not in the Warehouse orders" (the OUTBOUND check, 5 issues): typing a load number in
//     "Release #" picked Outbound by itself. → A load number never picks Outbound, and a load the warehouse RECEIVED never gets the
//     outbound order issues.
// The real rules, the real check and the real bills route run here on an in-memory database and a pretend warehouse. Invented names
// and numbers only.
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
var FEED = { NEXTRADE_FEED_URL: 'https://fix.nextrade-staging.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 'test-only-not-a-real-token-0123456789' };
delete process.env.NEXTRADE_RECEIPTS_URL; Object.assign(process.env, FEED);
require(path.join(root, 'node_modules/sucrase/register'));
var MemDB = require('./helpers/memdb-wires.js');
var mockPath = path.join(__dirname, 'helpers', 'mock-supabase-js.js');
if (!fs.existsSync(mockPath)) { fs.writeFileSync(mockPath, 'module.exports={createClient:function(){return global.__db;}};'); }
var orig = Module._resolveFilename;
Module._resolveFilename = function (req) { if (req === '@supabase/supabase-js') { return mockPath; } if (/lib[\/]verified-caller(.js)?$/.test(req)) { return path.join(__dirname, 'helpers', 'stub-verified-caller.js'); } return orig.apply(this, arguments); };
var R = function (p) { return fs.readFileSync(path.join(root, p), 'utf8').split('\r\n').join('\n'); };
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
var SRC = 'nextrade-staging';

// ---------------------------------------------------------------- a pretend warehouse behind the real receipts address
var W = { receipts: [], asked: [], mode: 'ok' };
var rid = 5000; function received(ref, x) { rid++; return Object.assign({ id: rid, reference_number: ref, nexpac_bill: null, supplier_id: 1, warehouse_id: 1, is_draf: 0, is_bonded_order: 0, receipt_date: '2026-11-25', log_count: 3, item_count: 0, supplier: { id: 1, name: 'Northwind Mills' }, warehouse: { id: 1, name: 'USA' }, info: { cgt_reference: null } }, x || {}); }
async function warehouse(url, init) {
  var u = new URL(String(url)); if (u.hostname !== 'fix.nextrade-staging.com') { throw new Error('unexpected address ' + u.hostname); }
  var refs = (u.searchParams.get('refs') || '').split(',').filter(Boolean); var ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean);
  W.asked.push(refs.concat(ids).join(','));
  if (W.mode === 'gate') { await W.gate; }
  if (W.mode === 'down') { throw new Error('connect ECONNREFUSED'); }
  if (W.mode === 'slow') { await new Promise(function (ok, no) { init.signal.addEventListener('abort', function () { var e = new Error('aborted'); e.name = 'AbortError'; no(e); }); }); }
  if (W.mode === 'slow_body') { return { ok: true, status: 200, json: function () { return new Promise(function () { /* never ends */ }); } }; }
  var recs = W.receipts.filter(function (r) { return refs.indexOf(String(r.reference_number).replace(/[^A-Z0-9]/gi, '').toUpperCase()) >= 0 || ids.indexOf(String(r.id)) >= 0; });
  var logs = []; recs.forEach(function (r) { for (var i = 0; i < r.log_count; i++) { logs.push({ id: r.id * 10 + i, scan_in_inventory_id: r.id, weight: '100' }); } });
  return { ok: true, status: 200, json: async function () { return { ok: true, source: SRC, site: 'fix.nextrade-staging.com', generated_at: '2026-12-24T10:00:00Z', mode: 'refs', receipts: JSON.parse(JSON.stringify(recs)), logs: logs, items: [], lookups: {}, not_found_ids: [], truncated: W.mode === 'partial', truncated_ids: [], obsolete: { ok: true, complete: true, receipts: [] } }; } };
}
global.fetch = warehouse;

var TRUCKER = 'Harbor Haul Logistics LLC'; var OTHER = 'Bayside Drayage Co';
var GRANTS = { boss: ['accounting.clickbooks.access', 'bills.manage', 'bills.view'], viewer: ['accounting.clickbooks.access', 'bills.view', 'bills.weight_check.view'], checker: ['accounting.clickbooks.access', 'bills.manage', 'bills.view', 'bills.weight_check.view', 'bills.weight_check.validate'] };
function freshDb() {
  var mp = []; Object.keys(GRANTS).forEach(function (u) { GRANTS[u].forEach(function (k) { mp.push({ user_id: u, module_name: k, has_access: true }); }); });
  var db = new MemDB({
    users: [{ id: 'boss', name: 'Pat Example', role: 'staff', active: true }, { id: 'viewer', name: 'Sam Example', role: 'staff', active: true }, { id: 'checker', name: 'Lee Example', role: 'staff', active: true }], module_permissions: mp,
    vendor_bills: [], vendor_bill_lines: [], vendor_bill_payments: [], vendor_bill_events: [], hub_audit_log: [], wire_packages: [], wire_package_lines: [], expense_rules: [], paid_through_parties: [], bill_commission_rules: [],
    bill_price_rules: [
      { id: 'r-b', vendor_match: 'Harbor Haul', bill_type: 'trucking', item_match: 'INBOUND BONDED LOAD', expected_amount: 725, tolerance_pct: 0, active: true },
      { id: 'r-n', vendor_match: 'Harbor Haul', bill_type: 'trucking', item_match: 'INBOUND NOT BONDED LOAD', expected_amount: 450, tolerance_pct: 0, active: true }],
    pl_warehouse_settings: [{ key: 'active_source', value: SRC }], pl_release_part_estimates: [],
    pl_warehouse_shipping: [{ id: 1, source: SRC, section: 'main', order_id: 900, release_key: '1002900', release_number: '1002-900', status: 'shipped', conflict: false, superseded: false, in_latest_feed: true, flags: [], detail: {}, trucking_estimate: 700 }],
    wc_receipt_versions: [], wc_receipt_seen: [], wc_ref_searches: [], wc_fetch_runs: [], wc_links: [], nexttrade_orders: [], inv_shipments: [],
  });
  // what the real database fills in by itself (column defaults)
  db.hooks = { hub_audit_log: { after: function (r) { if (!r.at) { r.at = new Date().toISOString(); } } }, vendor_bills: { after: function (r) { if (!r.record_status) { r.record_status = 'active'; } if (!r.validation_status) { r.validation_status = 'pending'; } } }, wc_ref_searches: { after: function (r) { if (!r.at) { r.at = new Date().toISOString(); } } }, wc_fetch_runs: { after: function (r) { if (!r.started_at) { r.started_at = new Date().toISOString(); } } }, wc_receipt_versions: { after: function (r) { if (!r.fetched_at) { r.fetched_at = new Date().toISOString(); } } } };
  db.rpcs = { hub_shipping_bill_guard_installed: function () { return true; } };
  // the shared pretend database does not know ilike inside or(…) (how the other bills of a load are found): it is worked out here
  var Q = Object.getPrototypeOf(db.from('users')); if (!Q.orBefore) { Q.orBefore = Q.or; Q.or = function (expr) {
    if (!/\.ilike\./.test(expr)) { return this.orBefore(expr); }
    var parts = expr.split(/,(?=\w+\.ilike\.)/).map(function (p) { var b = p.split('.ilike.'); return { col: b[0], has: b[1].replace(/%/g, '').toLowerCase() }; });
    return this.in('id', (this.db.t[this.name] || []).filter(function (r) { return parts.some(function (p) { return r[p.col] != null && String(r[p.col]).toLowerCase().indexOf(p.has) >= 0; }); }).map(function (r) { return r.id; })); }; }
  global.__db = db; return db;
}
var n = 0;
function addBill(db, x, lines) { n++; var b = Object.assign({ id: 'c0000000-0000-0000-0000-' + String(n).padStart(12, '0'), vendor_name: TRUCKER, bill_number: 'HH-' + (100 + n), bill_date: '2026-11-25', created_at: '2026-12-01T00:00:00Z', total_amount: 450, currency: 'USD', bill_type: 'trucking', shipment_direction: 'inbound', other_reference: null, release_number: null, warehouse_reference: null, record_status: 'active', validation_status: 'pending', disputed: false, validation_draft: null, price_check: null, price_check_status: null, price_resolved_note: null }, x || {}); db.t.vendor_bills.push(b);
  (lines || [{ description: 'Freight Charges', amount: b.total_amount }]).forEach(function (l, i) { db.t.vendor_bill_lines.push({ id: 'l' + n + '-' + i, bill_id: b.id, line_no: i + 1, description: l.description, amount: l.amount, line_kind: 'charge', qty: null, unit: null, unit_price: null }); }); return b; }
var BONDED = [{ description: 'Freight Charges', amount: 450 }, { description: 'Bond', amount: 150 }, { description: 'Warehouse Entry', amount: 125 }];
function codes(c) { return ((c && c.flags) || []).map(function (f) { return f.code; }); }
function words(c) { return ((c && c.flags) || []).map(function (f) { return f.text; }).join(' | '); }
function outboundIssue(c) { return codes(c).some(function (k) { return ['shipment_order_required', 'shipment_extra_charge', 'shipment_estimate_missing', 'shipment_order_conflict'].indexOf(k) >= 0; }) || /Warehouse orders the Hub receives/.test(words(c)); }
function ago(ms) { return new Date(Date.now() - ms).toISOString(); }
function later(db, ms) { db.t.wc_ref_searches.forEach(function (s) { s.at = new Date(Date.parse(s.at) - ms).toISOString(); }); db.t.wc_fetch_runs.forEach(function (r) { r.started_at = new Date(Date.parse(r.started_at) - ms).toISOString(); }); }

var E = require(path.join(root, 'src/lib/inbound-load-entry.js'));
var IB = require(path.join(root, 'src/lib/inbound-bill-check.js'));
var BLS = require(path.join(root, 'src/lib/bill-lines-server.js'));
var BX = require(path.join(root, 'src/lib/bill-extract.js'));
var billsRoute = require(path.join(root, 'src/app/api/accounting/bills/route.js'));
async function call(user, body) { var res = await billsRoute.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: user }, body)); }, headers: require('./helpers/test-sign-in').signedHeaders(user) }); var j = await res.json(); j._status = res.status; return j; }

(async function () {
  console.log('1 — a load number is not a sale release');
  var SALE = ['1002-900', '1001-456', 'IH-1002-9', 'REL 1003-77', '1002 900', 'Release: 1002-900', '1002-1203 & 1002-1204', '1002 – 900'];
  check('a sale release picks Outbound (dash or space, in-house orders, labels, two releases)', SALE.every(function (v) { return E.directionForRelease(v) === 'outbound'; }), SALE.map(E.directionForRelease));
  var NOT = ['LD 4521', 'BOL-4521', 'PO 778', 'YARD', '10012345', '1002900', 'R-1', 'TEST', '1002-', '1002'];
  check('point 6: ONLY a sale release does: LD 4521, BOL-4521, PO 778, YARD, 10012345 pick nothing, typed letter by letter or read on import', NOT.every(function (v) { return E.directionForRelease(v) === null && !typeAll(v, { shipment_direction: null }).shipment_direction && BX.importSort({ release_number: v }).shipment_direction === null; }), NOT.map(E.directionForRelease));
  check('a warehouse load number, a container or a BOL number picks nothing', ['70100001', '80', '7010-0001', '70100001-1002-1203', '70100001 - Yard B', 'MSKU1234567', 'REF: 70100001'].every(function (v) { return E.directionForRelease(v) === null; }), ['70100001', '80', '7010-0001', '70100001-1002-1203', '70100001 - Yard B', 'MSKU1234567', 'REF: 70100001'].map(E.directionForRelease));
  check('one character, or nothing, picks nothing', E.directionForRelease('1') === null && E.directionForRelease('') === null && E.directionForRelease(null) === null);
  function typeAll(number, start) { var b = Object.assign({}, start); for (var i = 1; i <= number.length; i++) { var v = number.slice(0, i); b = Object.assign({}, b, { release_number: v }, E.directionWhileTyping(b, v)); } return b; }
  var t1 = typeAll('70100001', { shipment_direction: null }); var t2 = typeAll('1002-900', { shipment_direction: null });
  check('typing it letter by letter on the bill form: 70100001 leaves the direction open, 1002-900 picks Outbound', !t1.shipment_direction && t2.shipment_direction === 'outbound' && t2.direction_source === 'release_number', [t1, t2]);
  var t3 = typeAll('MSKU1234567', { shipment_direction: null });
  check('an Outbound the form picked by itself is taken back once the number is not a sale release; an emptied box changes nothing', !t3.shipment_direction && !t3.direction_source && !typeAll('70100001', { shipment_direction: 'outbound', direction_source: 'release_number' }).shipment_direction && Object.keys(E.directionWhileTyping({ shipment_direction: 'outbound', direction_source: 'release_number' }, '')).length === 0, t3);
  check('a direction a PERSON picked is never touched (Inbound or Outbound)', typeAll('70100001', { shipment_direction: 'outbound', direction_source: 'manual' }).shipment_direction === 'outbound' && typeAll('1002-900', { shipment_direction: 'inbound', direction_source: 'manual' }).shipment_direction === 'inbound');
  check('import: a load number read as the release leaves the direction open; a sale release is still Outbound; the vendor’s own default still counts', BX.importSort({ bill_type: 'trucking', release_number: '70100001' }).shipment_direction === null && BX.importSort({ release_number: '1002-900' }).direction_source === 'release_number' && BX.importSort({ release_number: '70100001' }, null, 'inbound').shipment_direction === 'inbound');
  function nf(asked, last, dir) { return E.nothingFoundWords('70100009', { receipts_asked: asked, receipts_searched: last }, dir == null ? 'inbound' : dir); }
  var none0 = { at: ago(0), found: 0 };
  check('“nothing found” in plain words: none with exactly this number (asked just now / asked at …), did not answer, being asked now, outbound', /has no receipt with exactly this number: 70100009 \(asked just now\)/.test(nf({ read: true, complete: true, at: ago(0) }, none0)) && /exactly this number: 70100009 \(asked at /.test(nf({ read: false, why: 'asked_recently', complete: true, at: ago(9000) }, none0)) &&
    /did not answer/.test(nf({ read: false, why: 'no_answer' }, null, '')) && /is asking the warehouse for 70100009 right now/.test(nf({ read: false, why: 'asking_now' })) && E.nothingFoundWords('1002-1', {}, 'outbound') === 'No order going OUT has this number: 1002-1.');
  check('point 5: an answer that was not complete is never “none”, also when an older search said none; nor is a search that did find something', [nf({ read: true, complete: false }, none0), nf({ read: true }, null), nf({ read: false, why: 'asked_recently', complete: false }, none0)].every(function (w) { return /was not complete/.test(w) && !/has no receipt/.test(w); }) && nf({ read: true, complete: true }, { found: 1 }) === 'The Hub has no warehouse receipt with this number: 70100009. The warehouse did find a receipt for it. Look for it on the warehouse Scan In screen.' && nf({ read: true, complete: true }, { found: 1 }, '') === 'No warehouse record in the Hub matches 70100009. The warehouse did find a receipt for it. Look for it on the warehouse Scan In screen.');

  console.log('2 — the Hub asks the warehouse by itself');
  var db = freshDb(); W.receipts = [received('70100101'), received('70100102', { is_bonded_order: 1, receipt_date: '2026-09-03' })];
  var b1 = addBill(db, { other_reference: '70100101' });
  var a0 = await BLS.runPriceCheck(db, b1.id, null, {});
  check('without asking (a batch, a viewer): the load the Hub never read is "not found", and the warehouse is not asked', codes(a0.check).indexOf('shipment_inbound_load_not_found') >= 0 && W.asked.length === 0, [codes(a0.check), W.asked]);
  var a1 = await BLS.runPriceCheck(db, b1.id, null, { askWarehouse: true, actorId: 'boss' });
  check('REPORT 1: saving or opening the bill finds the load in the warehouse with no extra step', a1.ok && a1.check.inbound.load && a1.check.inbound.load.reference === '70100101' && a1.check.inbound.load.received === '2026-11-25' && codes(a1.check).every(function (c) { return c === 'shipment_inbound_no_vendor_bill'; }), a1.check);
  check('…one question for this one number, recorded as the bill being opened, with who opened it', W.asked.length === 1 && W.asked[0] === '70100101' && db.t.wc_fetch_runs.length === 1 && db.t.wc_fetch_runs[0].trigger === 'bill_open' && db.t.wc_fetch_runs[0].triggered_by === 'boss' && db.t.wc_fetch_runs[0].ok === true, [W.asked, db.t.wc_fetch_runs]);
  check('…and the result is saved on the bill', b1.price_check && b1.price_check.inbound.load.reference === '70100101');
  await BLS.runPriceCheck(db, b1.id, null, { askWarehouse: true });
  check('the load is held now → the warehouse is not asked again', W.asked.length === 1, W.asked);

  var b2 = addBill(db, { other_reference: '70100199' });
  var c1 = await BLS.runPriceCheck(db, b2.id, null, { askWarehouse: true }); var c2 = await BLS.runPriceCheck(db, b2.id, null, { askWarehouse: true });
  check('a load the warehouse does not have → "the warehouse had no receipt", asked once, not on every opening', codes(c1.check).indexOf('shipment_inbound_load_not_found') >= 0 && /The warehouse had no receipt with exactly this number \(70100199\)/.test(words(c1.check)) && codes(c2.check).indexOf('shipment_inbound_load_not_found') >= 0 && W.asked.length === 2, [words(c1.check), W.asked]);
  later(db, 11 * 60000); W.receipts.push(received('70100199'));
  var c3 = await BLS.runPriceCheck(db, b2.id, null, { askWarehouse: true });
  check('ten minutes later it is asked again: received in the meantime → found', W.asked.length === 3 && c3.check.inbound.load && c3.check.inbound.load.reference === '70100199', [W.asked, c3.check.inbound]);
  W.receipts.push(received('70100150', { is_draf: 1 })); var b3 = addBill(db, { other_reference: '70100150' });
  var d1 = await BLS.runPriceCheck(db, b3.id, null, { askWarehouse: true });
  W.receipts[W.receipts.length - 1].is_draf = 0; later(db, 11 * 60000);
  var d2 = await BLS.runPriceCheck(db, b3.id, null, { askWarehouse: true });
  check('a receipt that was still a draft is read again when the bill is opened later, and is then complete', codes(d1.check).indexOf('shipment_inbound_not_received') >= 0 && d2.check.inbound.load && d2.check.inbound.load.ready === true, [codes(d1.check), codes(d2.check)]);

  // the warehouse does not answer
  W.asked = []; W.mode = 'down'; var b4 = addBill(db, { other_reference: '70100201' }); var b5 = addBill(db, { other_reference: '70100202' });
  var e1 = await BLS.runPriceCheck(db, b4.id, null, { askWarehouse: true });
  check('the warehouse does not answer → the bill is still checked with what the Hub holds, and it says so', e1.ok && codes(e1.check).indexOf('shipment_inbound_load_not_found') >= 0 && /has not read load 70100201/.test(words(e1.check)) && e1.check.inbound.notes.some(function (x) { return /did not answer just now/.test(x.text); }), e1.check);
  W.mode = 'ok'; W.receipts.push(received('70100202'));
  await BLS.runPriceCheck(db, b5.id, null, { askWarehouse: true });
  check('…and it is left alone for two minutes, for every bill', W.asked.length === 1, W.asked);
  db.t.wc_fetch_runs.forEach(function (r) { r.started_at = ago(3 * 60000); });
  var e3 = await BLS.runPriceCheck(db, b5.id, null, { askWarehouse: true });
  check('…then asked again → found', W.asked.length === 2 && e3.check.inbound.load && e3.check.inbound.load.reference === '70100202', W.asked);
  W.mode = 'slow'; var s0 = Date.now(); var sl = await IB.readLoadFromWarehouse(db, FEED, { other_reference: '70100203' }, { waitMs: 60 }); var sMs = Date.now() - s0;
  db.t.wc_fetch_runs.forEach(function (r) { r.started_at = ago(3 * 60000); }); W.mode = 'slow_body';
  var s1 = Date.now(); var sl2 = await IB.readLoadFromWarehouse(db, FEED, { other_reference: '70100204' }, { waitMs: 60 }); var sMs2 = Date.now() - s1;
  check('a warehouse that hangs (no answer, or an answer that never ends) holds nobody up: it stops at the time limit', sl.read === false && sl.why === 'no_answer' && sMs < 2000 && sl2.read === false && sl2.why === 'no_answer' && sMs2 < 2000 && IB.AUTO_ASK_WAIT_MS <= 10000, [sl, sMs, sl2, sMs2]);
  W.mode = 'ok'; db.t.wc_fetch_runs.forEach(function (r) { r.started_at = ago(3 * 60000); }); W.asked = [];

  var b6 = addBill(db, { other_reference: '70100210', validation_status: 'validated' });
  await BLS.runPriceCheck(db, b6.id, null, { askWarehouse: true });
  var none = await IB.readLoadFromWarehouse(db, FEED, { other_reference: '1002-900' }); var short = await IB.readLoadFromWarehouse(db, FEED, { other_reference: '701' });
  check('never asked: a validated bill, a sale release, a number too short to be a load', W.asked.length === 0 && none.why === 'no_number' && short.why === 'no_number', [W.asked, none, short]);
  check('receipts not set up in the Hub → nothing is asked, nothing breaks', (await IB.readLoadFromWarehouse(db, {}, { other_reference: '70100101' })).why === 'not_set_up');

  console.log('3 — the load number typed in the validation panel is remembered');
  W.receipts.push(received('70100301')); var b7 = addBill(db, { other_reference: null, validation_draft: { checks: {}, warehouse_reference: '70100301' } });
  var f1 = await BLS.runPriceCheck(db, b7.id, null, { askWarehouse: true });
  check('a bill with no number of its own: every later check uses the number a person typed (it said "names no load number" 10 seconds after the load was found)', codes(f1.check).indexOf('shipment_inbound_no_reference') < 0 && f1.check.inbound.load && f1.check.inbound.load.reference === '70100301', f1.check);
  var f2 = await BLS.runPriceCheck(db, b7.id, null, { shippingFields: { warehouse_reference: '70100101' }, readOnly: true });
  check('…a number given with the check itself wins over the remembered one', f2.check.inbound.references.length === 1 && f2.check.inbound.references[0] === '70100101', f2.check.inbound.references);
  var o0 = addBill(db, { vendor_name: OTHER, shipment_direction: 'outbound', release_number: null, total_amount: 700, validation_draft: { warehouse_reference: '1002-900' } });
  var f3 = await BLS.runPriceCheck(db, o0.id, null, {});
  check('…an OUTBOUND bill is checked exactly as before (the remembered number is for inbound loads only)', codes(f3.check).indexOf('shipment_order_required') >= 0, codes(f3.check));

  console.log('4 — an inbound load never gets the outbound order issues');
  var g1b = addBill(db, { shipment_direction: 'outbound', direction_source: 'release_number', release_number: '70100102', other_reference: '70100102', total_amount: 725 }, BONDED);
  var g1 = await BLS.runPriceCheck(db, g1b.id, null, { askWarehouse: true });
  check('REPORT 2: marked Outbound, but the warehouse RECEIVED the load → no "not in the Warehouse orders", no extra charge, no missing estimate (it was 5 issues)', !outboundIssue(g1.check), [codes(g1.check), words(g1.check)]);
  check('…one issue says it plainly: the load came in, which receipt, and to pick Inbound', codes(g1.check)[0] === 'shipment_inbound_type_differs' && /marked Trucking · Outbound, but its load came IN to the warehouse: receipt \d+ \(70100102\), Northwind Mills, received 2026-09-03, bonded/.test(g1.check.flags[0].text) && /Pick Inbound in step 2/.test(g1.check.flags[0].text), words(g1.check));
  check('…the inbound comparison is there too (load found, bond, usual amount), and the box knows the bill is marked Outbound', g1.check.inbound && g1.check.inbound.marked_outbound === true && g1.check.inbound.load.bonded === true && g1.check.inbound.comparisons[0].expected === 725 && codes(g1.check).filter(function (c) { return c !== 'shipment_inbound_no_vendor_bill'; }).length === 1, g1.check);
  g1b.shipment_direction = 'inbound'; g1b.direction_source = 'manual'; var g2 = await BLS.runPriceCheck(db, g1b.id, null, { askWarehouse: true });
  check('…once Inbound is picked, that issue is gone', codes(g2.check).indexOf('shipment_inbound_type_differs') < 0 && g2.check.inbound.marked_outbound === false && g2.check.inbound.load, codes(g2.check));
  W.asked = []; var h1b = addBill(db, { shipment_direction: 'outbound', release_number: '70100999', total_amount: 725 }, BONDED);
  var h1 = await BLS.runPriceCheck(db, h1b.id, null, { askWarehouse: true });
  check('marked Outbound and the warehouse has NO such load → the outbound check stays as it was (order not found stops it, plus "marked differently")', codes(h1.check).indexOf('shipment_order_required') >= 0 && codes(h1.check).indexOf('shipment_inbound_type_differs') >= 0 && !h1.check.inbound && W.asked.length === 1, [codes(h1.check), W.asked]);
  W.asked = []; var i1b = addBill(db, { shipment_direction: 'outbound', release_number: '1002-900', total_amount: 725 });
  var i1 = await BLS.runPriceCheck(db, i1b.id, null, { askWarehouse: true });
  var i2b = addBill(db, { vendor_name: OTHER, shipment_direction: 'outbound', release_number: '1002-900', total_amount: 725 }); var i2 = await BLS.runPriceCheck(db, i2b.id, null, { askWarehouse: true });
  check('a real outbound bill (sale release 1002-900) keeps its Warehouse order and its estimate check, and no load is looked for', i1.check.shipment_orders.length === 1 && codes(i1.check).indexOf('shipment_amount_differs') >= 0 && i2.check.shipment_orders.length === 1 && codes(i2.check).indexOf('shipment_amount_differs') >= 0 && !i2.check.inbound && W.asked.length === 0, [codes(i1.check), codes(i2.check), W.asked]);
  W.asked = []; var i3b = addBill(db, { shipment_direction: 'outbound', release_number: '1002-900', other_reference: '70100102', total_amount: 700 }); var i3 = await BLS.runPriceCheck(db, i3b.id, null, { askWarehouse: true });
  check('an outbound bill that names a sale release AND a load that came in: the sale release decides, the outbound check is unchanged', i3.check.shipment_orders.length === 1 && !i3.check.inbound && !/came IN to the warehouse/.test(words(i3.check)) && W.asked.length === 0, [codes(i3.check), i3.check.inbound]);
  // inbound AND outbound (Max 24 Dec): the inbound fix must not weaken the outbound check, however the sale release is written
  var spell = ['1002-900', '1002 900', '1002900', 'REL 1002-900', 'IH-1002-9', '70100102 / 1002-900', '1001-456']; var weak = [];
  for (var si = 0; si < spell.length; si++) {
    var sb = addBill(db, { shipment_direction: 'outbound', release_number: spell[si], other_reference: '70100102', total_amount: 725 }, BONDED); var sr = await BLS.runPriceCheck(db, sb.id, null, { askWarehouse: true });
    if (!outboundIssue(sr.check) || sr.check.inbound || /came IN to the warehouse/.test(words(sr.check)) || (/^1002.?900/.test(spell[si]) && sr.check.shipment_orders.length !== 1)) { weak.push([spell[si], codes(sr.check)]); }
  }
  check('OUTBOUND stays as strong: a trucker with inbound rules, a sale release in any spelling and a received load number on the same bill → the full outbound check', weak.length === 0, weak);
  var u1b = addBill(db, { shipment_direction: null, release_number: '1002 900', other_reference: '70100102', total_amount: 725 }, BONDED); var u1 = await BLS.runPriceCheck(db, u1b.id, null, { askWarehouse: true });
  check('…the same while the direction is not picked yet: the Warehouse order is still found and compared', (u1.check.shipment_orders || []).length === 1 && codes(u1.check).indexOf('shipment_extra_charge') >= 0, codes(u1.check));
  db.t.pl_release_part_estimates.push({ release_key: 'R1', part: 'trucking', amount: 700 }); var e1b = addBill(db, { shipment_direction: 'outbound', release_number: 'R-1', other_reference: '70100102', total_amount: 900 }); var e1 = await BLS.runPriceCheck(db, e1b.id, null, { askWarehouse: true });
  check('…and when the Hub holds an estimate for the bill’s release (that too proves a truck going out): compared with it as before, and “Who paid the extra?” still has its estimate', codes(e1.check).indexOf('shipment_amount_differs') >= 0 && !e1.check.inbound && e1.check.shipment_estimate && e1.check.shipment_estimate.cents === 70000, [codes(e1.check), e1.check.shipment_estimate]);
  check('…a load that came in and is marked Outbound by mistake is never asked “Who paid the extra?”: it has no estimate', !g1.check.shipment_estimate && require(path.join(root, 'src/lib/bill-extra.js')).billExtra({ bill_type: 'trucking', shipment_direction: 'outbound', total_amount: 725, price_check: g1.check }) === null, g1.check.shipment_estimate);
  check('which texts can name a sale release (any spelling), and which cannot', spell.every(E.mayNameSaleRelease) && !['70100102', 'MSKU1234567', 'R-1', '', null, '80100212', 'Yard 7'].some(E.mayNameSaleRelease));
  var j1b = addBill(db, { shipment_direction: null, release_number: '70100102', total_amount: 725 }, BONDED); var j1 = await BLS.runPriceCheck(db, j1b.id, null, { askWarehouse: true });
  check('direction not picked yet, load number in Release # → checked as an inbound truck only, no outbound issue', !outboundIssue(j1.check) && j1.check.inbound.assumed === true && j1.check.inbound.load.reference === '70100102', codes(j1.check));
  db.t.pl_warehouse_shipping.push({ id: 2, source: SRC, section: 'main', order_id: 901, release_key: '1002901', release_number: '1002-901', status: 'shipped', conflict: false, superseded: false, in_latest_feed: true, flags: [], detail: {} });
  var kb = addBill(db, { shipment_direction: null, release_number: '1002-901', other_reference: null, total_amount: 725 }, BONDED); var k1 = await BLS.runPriceCheck(db, kb.id, null, { askWarehouse: true });
  check('direction not picked yet but a SALE release on the bill → the Warehouse order is still looked up, as before', (k1.check.shipment_orders || []).length === 1, k1.check);

  console.log('5 — the bills screen’s own doors (the real route)');
  db = freshDb(); W.asked = []; W.receipts = [received('70100401'), received('70100402'), received('70100403')];
  var base = { vendor_name: TRUCKER, bill_date: '2026-11-25', total_amount: 450, bill_type: 'trucking' };
  var s2 = await call('boss', { action: 'save_bill', bill: Object.assign({ bill_number: 'HH-N1', release_number: '70100401' }, base), confirm_duplicate: true });
  var n1 = db.t.vendor_bills.filter(function (b) { return b.bill_number === 'HH-N1'; })[0];
  check('a new bill typed with a load number in Release #: not Outbound, and the load is found while saving', s2.ok && n1 && !n1.shipment_direction && !n1.direction_source && n1.release_number === '70100401' && s2.price_check.inbound.load.reference === '70100401' && !outboundIssue(s2.price_check), [s2, n1]);
  var old = addBill(db, { shipment_direction: null, other_reference: '70100402' });
  var s3 = await call('boss', { action: 'save_bill', bill: Object.assign({}, base, { id: old.id, bill_number: old.bill_number, other_reference: '70100402', release_number: '70100402', shipment_direction: 'outbound', direction_source: 'release_number' }) });
  check('a browser tab opened BEFORE this version still sends its own "Outbound": it is dropped, the bill keeps its direction, no outbound wording comes back', s3.ok && old.release_number === '70100402' && old.shipment_direction === null && !outboundIssue(s3.price_check) && s3.price_check.inbound.load.reference === '70100402', [s3, old]);
  var s4 = await call('boss', { action: 'save_bill', bill: Object.assign({}, base, { id: old.id, bill_number: old.bill_number, release_number: '70100402', shipment_direction: 'outbound', direction_source: 'manual' }) });
  check('Outbound picked by a PERSON is kept, and the answer is the one plain issue', s4.ok && old.shipment_direction === 'outbound' && !outboundIssue(s4.price_check) && s4.price_check.flags[0].code === 'shipment_inbound_type_differs', [s4, old]);
  var s5 = await call('boss', { action: 'save_bill', bill: Object.assign({ bill_number: 'BD-1', release_number: '1002-900' }, base, { vendor_name: OTHER }), confirm_duplicate: true });
  var n5 = db.t.vendor_bills.filter(function (b) { return b.bill_number === 'BD-1'; })[0];
  check('a new bill typed with a SALE release is still Outbound by itself', s5.ok && n5.shipment_direction === 'outbound' && n5.direction_source === 'release_number', [s5, n5]);

  W.asked = []; var m1 = await call('boss', { action: 'match_reference', reference: '70100403', direction: 'inbound' });
  check('REPORT 1: "Check warehouse" asks the warehouse when the Hub does not hold the load, and shows it', m1.ok && m1.receipts.length === 1 && m1.receipts[0].reference === '70100403' && m1.receipts[0].ready === true && m1.receipts_asked.read === true && W.asked.length === 1, [m1, W.asked]);
  var m2 = await call('boss', { action: 'match_reference', reference: '70100499', direction: 'inbound' }); var m3 = await call('boss', { action: 'match_reference', reference: '70100499', direction: 'inbound' });
  check('…a number the warehouse does not have: says it was asked just now; pressing again within a minute does not ask twice', m2.ok && m2.receipts.length === 0 && m2.receipts_asked.read === true && m3.receipts_asked.why === 'asked_recently' && W.asked.length === 2 && /asked just now/.test(E.nothingFoundWords('70100499', m2, 'inbound')), [m2, m3, W.asked]);
  await call('boss', { action: 'match_reference', reference: '70100498', direction: 'outbound' }); await call('viewer', { action: 'match_reference', reference: '70100497', direction: 'inbound' });
  check('…never for an outbound bill, and never for a person who only views', W.asked.length === 2, W.asked);
  W.asked = []; var vb = addBill(db, { other_reference: '70100496' });
  var v1 = await call('viewer', { action: 'bill_lines', id: vb.id }); var askedByViewer = W.asked.length; var v2 = await call('boss', { action: 'bill_lines', id: vb.id });
  check('opening a bill: a viewer’s opening asks nothing; a person who manages bills has it looked up', v1.ok && askedByViewer === 0 && v2.ok && W.asked.length === 1 && W.asked[0] === '70100496', [v1._status, askedByViewer, W.asked]);
  W.receipts.push(received('70100495')); W.asked = []; var ic = addBill(db, { other_reference: '70100495' });
  var x1 = await call('boss', { action: 'inbound_check', id: ic.id, look_up: false });
  check('the step 1 box finds the load without its button, for everybody who manages bills', x1.ok && x1.inbound.load && x1.inbound.load.reference === '70100495' && W.asked.length === 1, x1);
  var x2 = await call('boss', { action: 'inbound_check', id: ic.id, look_up: true });
  check('…the button itself keeps its own right (Warehouse check: Validate) and still says so', x2.ok && x2.look_up.ok === false && /Warehouse check: Validate/.test(x2.look_up.error) && x2.inbound.load, x2.look_up);
  var sp = await call('boss', { action: 'save_validation_progress', id: ic.id, bill_type: 'trucking', shipment_direction: 'inbound', draft: { warehouse_reference: '70100495' } });
  check('saving the panel’s progress still works', sp.ok, sp);

  var lb1 = addBill(db, { shipment_direction: null }); var lb2 = addBill(db, { shipment_direction: null, release_number: '1002-900' }); var lb3 = addBill(db, { shipment_direction: null, vendor_name: OTHER });
  var spelled = [{ release_number: '1002 900' }, { other_reference: 'IH-1002-9' }, { other_reference: 'PO 1002-900' }, { other_reference: 'BOL 4455 / 1002-900' }, { warehouse_reference: '1002900' }, { validation_draft: { warehouse_reference: '1002-900' } }, { other_reference: '70100403', price_check: { shipment_orders: [{ release: '1' }] } }, { other_reference: '70100403', price_check: { shipment_estimate: { cents: 1 } } }].map(function (x) { return addBill(db, Object.assign({ shipment_direction: null, other_reference: null }, x)); });
  var li = await call('boss', { action: 'list' }); function dd(id) { var hit = (li.bills || []).filter(function (b) { return b.id === id; })[0]; return hit ? hit.suggested_direction || null : 'missing'; }
  check('an inbound trucker’s bill opens with Inbound SUGGESTED; not one with a sale release on it, not another vendor’s', li.ok && dd(lb1.id) === 'inbound' && dd(lb2.id) === null && dd(lb3.id) === null, [li.error, dd(lb1.id), dd(lb2.id), dd(lb3.id)]);
  check('point 2: no suggestion when any of the three number boxes may name a sale release (1002 900, IH-1002-9, PO 1002-900, BOL 4455 / 1002-900), or a Warehouse order or estimate was matched', spelled.every(function (b) { return dd(b.id) === null; }), spelled.map(function (b) { return [b.release_number || b.other_reference || b.warehouse_reference, dd(b.id)]; }));
  check('…it is never handed over as a picked direction (default_direction is a vendor rule only)', li.bills.every(function (b) { return !b.default_direction; }));
  var bl1 = await call('boss', { action: 'bill_lines', id: lb1.id }); var tick = await call('boss', { action: 'save_validation_progress', id: lb1.id, bill_type: 'trucking', shipment_direction: null, draft: { checks: { matches_records: true }, warehouse_reference: '' } });
  check('…a tick in the panel saves no direction: the bill stays undecided until a person clicks one', bl1.suggested_direction === 'inbound' && !bl1.default_direction && tick.ok && lb1.shipment_direction === null && lb1.validation_draft.checks.matches_records === true, [bl1.suggested_direction, bl1.default_direction, lb1.shipment_direction]);

  console.log('6 — the second reading (24 Dec)');
  db = freshDb(); W.mode = 'ok'; W.asked = []; W.receipts = [received('70100601', { is_draf: 1 }), received('70100602', { log_count: 0 }), received('70100603')];
  var dr1 = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: 'outbound', release_number: '70100601' }).id, null, { askWarehouse: true }); var dr2 = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: 'outbound', release_number: '70100602' }).id, null, { askWarehouse: true });
  check('point 1: marked Outbound and the receipt is a draft, or has nothing scanned in → not “came IN”: the outbound stop stays as it was', [dr1, dr2].every(function (x) { return codes(x.check).indexOf('shipment_order_required') >= 0 && !x.check.inbound && !/came IN/.test(words(x.check)); }), [codes(dr1.check), codes(dr2.check), words(dr1.check)]);

  await IB.readLoadFromWarehouse(db, FEED, { other_reference: '70100603' }); // the Hub holds this load now
  var os = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: 'outbound', bill_type: 'other_services', release_number: '70100603' }).id, null, { askWarehouse: true });
  check('an “Other services” bill (waiting time, storage) keeps its own outbound questions, also when the load came in', codes(os.check).indexOf('shipment_additional_service') >= 0 && !os.check.inbound, codes(os.check));
  db.t.pl_warehouse_shipping.push(Object.assign({}, db.t.pl_warehouse_shipping[0], { id: 7, order_id: 907, release_key: '1002907', release_number: '1002-907', detail: { container_numbers: ['TCNU1234567'] } }));
  var cf = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: 'outbound', release_number: '70100603', other_reference: 'TCNU1234567' }).id, null, {});
  check('the load came in, but the container on the bill points to an outbound order → the blocking outbound issues stay', codes(cf.check).indexOf('shipment_order_conflict') >= 0 && codes(cf.check).indexOf('shipment_order_required') >= 0 && !cf.check.inbound, codes(cf.check));

  db.t.pl_release_part_estimates.push({ release_key: 'R1', part: 'trucking', amount: 700 });
  var ev = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: null, release_number: 'R-1', other_reference: '70100699', total_amount: 900 }).id, null, {});
  check('direction not picked and no sale release, but the Hub holds an estimate for the number → the outbound comparison stays', codes(ev.check).indexOf('shipment_amount_differs') >= 0 && ev.check.shipment_estimate, codes(ev.check));

  // 3. the number typed in Bills, then the same bill validated from the wire's window (which sends no load number)
  var OKALL = { matches_records: true, goods_received: true, charges_accurate: true };
  db.t.vendor_bills.push({ id: 'goods', vendor_name: 'Northwind Mills', bill_number: 'NW-9', bill_date: '2026-11-20', created_at: '2026-11-20T00:00:00Z', total_amount: 5000, currency: 'USD', bill_type: 'supplier', shipment_direction: 'inbound', other_reference: '70100603', record_status: 'active', validation_status: 'validated' });
  var w1 = addBill(db, { other_reference: null });
  await call('boss', { action: 'save_validation_progress', id: w1.id, draft: { checks: {}, warehouse_reference: '70100603' } });
  var wt = await call('boss', { action: 'save_validation_progress', id: w1.id, draft: { checks: OKALL, notes: 'Checked the receipt and the rate with the yard' } });
  var wl = await call('boss', { action: 'bill_lines', id: w1.id });
  check('point 3: a tick in the wire’s “Validate now” window keeps the load number typed in Bills; the bill still finds its load', wt.ok && w1.validation_draft.warehouse_reference === '70100603' && wl.price_check.inbound.load && codes(wl.price_check).indexOf('shipment_inbound_no_reference') < 0, [w1.validation_draft, codes(wl.price_check)]);
  var wv = await call('boss', { action: 'validate_bill', id: w1.id, checks: OKALL, notes: 'Checked the receipt and the rate with the yard', shipment_direction: 'inbound', bill_type: 'trucking', price_resolution: '' });
  check('…validated from that window: the number is stored on the bill', wv.ok && w1.validation_status === 'validated' && w1.warehouse_reference === '70100603', [wv, w1.warehouse_reference]);
  var w2 = await BLS.runPriceCheck(db, addBill(db, { other_reference: '70100603', created_at: '2026-12-02T00:00:00Z' }).id, null, {});
  check('…so a second bill for the same load is flagged as billed twice (one trucking bill per load)', codes(w2.check).indexOf('shipment_inbound_billed_twice') >= 0 && words(w2.check).indexOf(w1.bill_number) >= 0, codes(w2.check));
  var w3 = addBill(db, { other_reference: null, validation_draft: { warehouse_reference: '70100603' } }); var w3s = await call('boss', { action: 'save_validation_progress', id: w3.id, draft: { checks: {}, warehouse_reference: '' } });
  check('…a person who empties the box in Bills does empty it', w3s.ok && w3.validation_draft.warehouse_reference === '', w3.validation_draft);
  var w4 = addBill(db, { vendor_name: OTHER, shipment_direction: 'outbound', release_number: '1002-900', total_amount: 700, other_reference: null, validation_draft: { warehouse_reference: '1002-901' } });
  var w4v = await call('boss', { action: 'validate_bill', id: w4.id, checks: OKALL, notes: 'Checked the order and the estimate', shipment_direction: 'outbound', bill_type: 'trucking', price_resolution: '' });
  check('…an OUTBOUND bill validated from the wire is as before: nothing is taken over from what was typed', w4v.ok && w4.validation_status === 'validated' && !w4.warehouse_reference, [w4v, w4.warehouse_reference]);

  // 4. at most once in ten minutes, whatever the number looks like and however the answer was
  db = freshDb(); W.asked = []; W.receipts = [received('70100701')];
  var odd = ['70100711, 70100712', '70100713 (yard)', '[70100714]'];
  for (var oi = 0; oi < odd.length; oi++) { for (var ok2 = 0; ok2 < 3; ok2++) { await IB.readLoadFromWarehouse(db, FEED, { other_reference: odd[oi] }); } }
  check('point 4: a number with a comma or brackets is asked once, not on every opening', W.asked.length === odd.length, W.asked);
  W.asked = []; W.mode = 'partial'; var pa = []; for (var pi = 0; pi < 3; pi++) { pa.push(await IB.readLoadFromWarehouse(db, FEED, { other_reference: '70100715' })); }
  check('…nor again after an answer that was not complete', W.asked.length === 1 && pa[0].read === true && pa[0].complete === false && pa[1].why === 'asked_recently' && pa[1].complete === false, [W.asked, pa]);
  var pw = await call('boss', { action: 'match_reference', reference: '70100716', direction: 'inbound' });
  check('point 5: “Check warehouse” after such an answer says so, never “the warehouse has none”', pw.ok && /was not complete/.test(E.nothingFoundWords('70100716', pw, 'inbound')) && !/has no receipt/.test(E.nothingFoundWords('70100716', pw, 'inbound')), [pw.receipts_asked, pw.receipts_searched]);
  var pb = await BLS.runPriceCheck(db, addBill(db, { other_reference: '70100717' }).id, null, { askWarehouse: true });
  check('…and the bill’s own check says it too', pb.check.inbound.notes.some(function (x) { return x.code === 'INBOUND_WAREHOUSE_NOT_COMPLETE'; }) && /has not read load 70100717/.test(words(pb.check)), pb.check.inbound.notes);
  W.mode = 'gate'; W.asked = []; var open; W.gate = new Promise(function (k) { open = k; });
  var three = Promise.all([1, 2, 3].map(function () { return IB.readLoadFromWarehouse(db, FEED, { other_reference: '70100701' }); }));
  await new Promise(function (k) { setTimeout(k, 60); });
  var writ = db.t.wc_fetch_runs.filter(function (r) { return !r.finished_at; }); var second = IB.readLoadFromWarehouse(db, FEED, { other_reference: '70100701', release_number: '70100702' });
  await new Promise(function (k) { setTimeout(k, 60); }); open(); var th = await three; var other = await second;
  check('three at the same moment → one question, and all three get the answer', W.asked.filter(function (x) { return x === '70100701'; }).length === 1 && th.every(function (x) { return x.read === true && x.complete === true; }), [W.asked, th]);
  check('…the look-up writes down its number when it starts, so a request on another server sees it (only the number that is new is asked)', writ.length === 1 && writ[0].counts.asked[0] === '70100701' && W.asked.indexOf('70100702') >= 0 && W.asked.length === 2 && other.read === true, [writ, W.asked]);
  W.mode = 'ok'; W.asked = []; db.t.wc_fetch_runs.push({ id: 'run-x', trigger: 'bill_open', source: SRC, started_at: ago(5000), finished_at: null, ok: null, counts: { asked: ['70100720'] } });
  var un = await IB.readLoadFromWarehouse(db, FEED, { other_reference: '70100720' });
  check('…an unfinished look-up of the same number counts: not asked again, and it says it is being asked', W.asked.length === 0 && un.why === 'asking_now', un);

  // 6b. the line “No Warehouse order found for this bill yet” in both validation windows
  var Rdr = require('react-dom/server'), Rct = require('react'), Tab = require(path.join(root, 'src/components/ValidateSteps.jsx')).ShipmentCompareTable; var drawn = function (c) { return Rdr.renderToStaticMarkup(Rct.createElement(Tab, { check: c })); };
  var oa = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: null, other_reference: '70100701' }).id, null, { askWarehouse: true }); var ob = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: 'outbound', release_number: '70100701' }).id, null, {});
  var od = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: null, other_reference: 'PO 1002-555' }).id, null, {}); var oe = await BLS.runPriceCheck(db, addBill(db, { vendor_name: OTHER, shipment_direction: 'outbound', release_number: '70100701' }).id, null, {});
  check('an inbound load is not told “No Warehouse order found”; a bill that may name a sale release, and another vendor’s bill, still are', drawn(oa.check) === '' && drawn(ob.check) === '' && /No Warehouse order found/.test(drawn(od.check)) && /No Warehouse order found/.test(drawn(oe.check)), [drawn(oa.check).slice(0, 80), drawn(ob.check).slice(0, 80), drawn(od.check).slice(0, 80), drawn(oe.check).slice(0, 80)]);

  // 7. a bill opened again: its old number is stored on the bill, a new one was typed
  W.receipts.push(received('70100801')); W.receipts.push(received('70100802'));
  var ro = addBill(db, { other_reference: null, warehouse_reference: '70100801', validation_draft: { warehouse_reference: '70100802' } });
  var r1 = await BLS.runPriceCheck(db, ro.id, null, { askWarehouse: true }); var r2x = await BLS.runPriceCheck(db, ro.id, null, { askWarehouse: true, readOnly: true, shippingFields: { warehouse_reference: '70100801' } });
  check('point 7: the newly typed number wins over the old stored one; a number sent with the check wins over both', r1.check.inbound.load.reference === '70100802' && r2x.check.inbound.load.reference === '70100801', [r1.check.inbound.references, r2x.check.inbound.references]);
  var hid2 = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: 'outbound', release_number: null, other_reference: null, warehouse_reference: '1002-555', validation_draft: { warehouse_reference: '70100802' } }).id, null, { askWarehouse: true });
  var hid = await BLS.runPriceCheck(db, addBill(db, { shipment_direction: 'outbound', release_number: null, other_reference: null, warehouse_reference: '1002-900', total_amount: 900, validation_draft: { warehouse_reference: '70100802' } }).id, null, { askWarehouse: true });
  check('…but a typed load number never hides a sale release stored on an outbound bill', hid.check.shipment_orders.length === 1 && codes(hid.check).indexOf('shipment_amount_differs') >= 0 && !hid.check.inbound && codes(hid2.check).indexOf('shipment_order_required') >= 0 && !hid2.check.inbound, [codes(hid.check), codes(hid2.check)]);

  // 8. only the signed-in import asks
  var XS = require(path.join(root, 'src/lib/bill-extract-server.js')); W.asked = [];
  var draftOf = function (no, ref) { return { vendor_name: TRUCKER, bill_number: no, bill_date: '2026-11-25', total_amount: 450, bill_type: 'trucking', other_reference: ref, lines: [{ description: 'Freight Charges', amount: 450 }] }; };
  var rowOf = function (no) { return { vendor_name: TRUCKER, bill_number: no, bill_date: '2026-11-25', total_amount: 450, currency: 'USD', validation_status: 'pending' }; };
  var im1 = await XS.insertImportedBill(db, rowOf('HH-M1'), draftOf('HH-M1', '70100901')); var byMail = W.asked.length;
  await XS.insertImportedBill(db, rowOf('HH-M2'), draftOf('HH-M2', '70100902'), { askWarehouse: true, actorId: 'boss' });
  var doors = ['email-scan', 'inbound'].map(function (d) { return R('src/app/api/accounting/bills/' + d + '/route.js'); });
  check('point 8: a bill from the e-mail doors never asks the warehouse; the import by a signed-in person does, in that person’s name', im1.data && byMail === 0 && W.asked.length === 1 && W.asked[0] === '70100902' && db.t.wc_fetch_runs[db.t.wc_fetch_runs.length - 1].triggered_by === 'boss' && doors.every(function (s) { return s.indexOf('insertImportedBill(db, {') > 0 && s.indexOf('askWarehouse') < 0; }) && R('src/app/api/accounting/bills/route.js').indexOf('gD, { askWarehouse: true, actorId: userId });') > 0, [byMail, W.asked]);

  // 9. the button while the warehouse is down
  W.mode = 'down'; W.asked = []; var dn = addBill(db, { other_reference: '70100950' });
  var d9 = await call('checker', { action: 'inbound_check', id: dn.id, look_up: true }); var once = W.asked.length; var d9b = await call('checker', { action: 'inbound_check', id: dn.id, look_up: true });
  check('point 9: the button asks once when the warehouse is down, and pressing again within a minute asks nothing', d9.ok && d9.look_up.ok === false && once === 1 && W.asked.length === 1 && d9b.ok && /less than a minute ago/.test(d9b.look_up.error), [once, W.asked, d9.look_up, d9b.look_up]);
  W.mode = 'ok'; later(db, 11 * 60000); W.asked = []; W.receipts.push(received('70100961')); var fx = addBill(db, { other_reference: null });
  var f1 = await call('checker', { action: 'inbound_check', id: fx.id, look_up: true, warehouse_reference: '70100960' }); var f2x = await call('checker', { action: 'inbound_check', id: fx.id, look_up: true, warehouse_reference: '70100960' }); var f3 = await call('checker', { action: 'inbound_check', id: fx.id, look_up: true, warehouse_reference: '70100961' });
  check('…with the warehouse up: the same number again asks nothing, and a number corrected within the minute is asked and found', f1.ok && !f1.inbound.load && f2x.ok && f3.inbound.load && f3.inbound.load.reference === '70100961' && W.asked.join() === '70100960,70100961', [W.asked, f1.look_up, f3.look_up]);
  db.t.wc_fetch_runs.push({ id: 'run-y', trigger: 'bill_open', source: SRC, started_at: ago(5 * 60000), finished_at: null, ok: null, counts: { asked: ['70100970'] } }); var old = await IB.readLoadFromWarehouse(db, FEED, { other_reference: '70100970' });
  check('…a look-up that never finished is not called “right now” after a minute, and is still not repeated', old.why === 'asked_recently' && old.complete === false && W.asked.length === 2, old);

  // the last reading (24 Dec): A, B and what was left of 5
  db = freshDb(); W.mode = 'ok'; W.receipts = [received('70100661')]; await IB.readLoadFromWarehouse(db, FEED, { other_reference: '70100661' });
  var an = []; var an4 = ['LD 4521', '70100662', '70100661', null]; for (var ai = 0; ai < 4; ai++) { an.push((await BLS.runPriceCheck(db, addBill(db, { shipment_direction: 'outbound', release_number: an4[ai], other_reference: '70100661' }).id, null, {})).check); }
  check('marked Outbound, and the received load is only another number on the bill → the order in Release # is still asked for; Release # is the load itself, or empty → “came IN”', [0, 1].every(function (i) { return codes(an[i]).indexOf('shipment_order_required') >= 0 && !an[i].inbound; }) && [2, 3].every(function (i) { return codes(an[i]).indexOf('shipment_order_required') < 0 && /came IN/.test(words(an[i])); }), an.map(codes));
  var WIDE = ['1002–555', '1002—555', '1002.555', '1002/555', '1002_555', 'KTC1002-555', 'SO1002-555', 'KTC 1002-900', 'PO# 1002-900', '1002900', '1002.900', '1002−555', '1002 / 555', 'BOL 4455 / 1002-900'];
  check('B: any dash, a dot, a slash, an underscore, or letters right in front → it may be a sale release', WIDE.every(E.mayNameSaleRelease) && E.mayNameSaleRelease('1002-555') && E.mayNameSaleRelease('IH-1002-1'), WIDE.filter(function (v) { return !E.mayNameSaleRelease(v); }));
  check('…a plain load number, a container or other text still is not', ['70100101', '80100255', 'TCNU1234567', 'LD 4521', 'YARD', 'PO 44', '', null].every(function (v) { return !E.mayNameSaleRelease(v); }));
  db = freshDb(); W.asked = []; W.mode = 'ok';
  db.t.bill_commission_rules = [{ id: 'cr1', vendor_match: 'Kestrel Supply', rate: 1, active: true, default_direction: 'inbound' }, { id: 'cr2', vendor_match: 'Osprey Freight', rate: 1, active: true, default_direction: 'outbound' }];
  var saveNew = async function (vendor, rel, k) { var r = await call('boss', { action: 'save_bill', bill: { vendor_name: vendor, bill_number: 'KS-' + k, bill_date: '2026-11-25', total_amount: 100 + k, bill_type: 'supplier', release_number: rel } }); var hit = db.t.vendor_bills.filter(function (b) { return b.bill_number === 'KS-' + k; })[0]; return hit ? hit.shipment_direction || null : 'not saved: ' + r.error; };
  var got = []; for (var wi = 0; wi < WIDE.length; wi++) { got.push(await saveNew('Kestrel Supply Inc', WIDE[wi], wi)); }
  check('A: a new bill of a vendor that is always Inbound is not saved as Inbound with a possible sale release on it: open for a person (or Outbound for a plain one)', got.every(function (d) { return d === null || d === 'outbound'; }), WIDE.map(function (v, i) { return v + ' → ' + got[i]; }));
  var plainOnes = [await saveNew('Kestrel Supply Inc', '1002-900', 80), await saveNew('Kestrel Supply Inc', '70100101', 81), await saveNew('Kestrel Supply Inc', '', 82), await saveNew('Osprey Freight', 'KTC 1002-900', 83)];
  check('…a plain release is Outbound, a load number or nothing still takes the usual Inbound, and a usual Outbound is kept', plainOnes.join() === 'outbound,inbound,inbound,outbound', plainOnes);
  check('…the import does the same', WIDE.every(function (v) { return BX.importSort({ release_number: v }, null, 'inbound').shipment_direction !== 'inbound' && BX.importSort({ release_number: v }, null, 'operational').shipment_direction !== 'operational' && BX.importSort({ release_number: v }, null, 'outbound').shipment_direction === 'outbound'; }) && BX.importSort({ release_number: '70100101' }, null, 'inbound').shipment_direction === 'inbound' && BX.importSort({ release_number: null }, null, 'inbound').direction_source === 'vendor_default');
  var ks = db.t.vendor_bills.filter(function (b) { return b.bill_number === 'KS-7'; })[0]; var kl = addBill(db, { vendor_name: 'Kestrel Supply Inc', bill_type: 'supplier', shipment_direction: null }); var lst = await call('boss', { action: 'list' });
  var pre = function (id) { return (lst.bills.filter(function (b) { return b.id === id; })[0] || {}).default_direction || null; }; var one = await call('boss', { action: 'bill_lines', id: ks.id }); var two = await call('boss', { action: 'bill_lines', id: kl.id });
  check('…and the validation panel does not pre-pick Inbound for it afterwards, in Bills or on a wire', ks.release_number === 'KTC 1002-900' && !ks.shipment_direction && pre(ks.id) === null && !one.default_direction && pre(kl.id) === 'inbound' && two.default_direction === 'inbound', [ks.shipment_direction, pre(ks.id), one.default_direction, pre(kl.id), two.default_direction]);
  W.asked = []; var c1 = await call('boss', { action: 'match_reference', reference: '70100655, PO 44', direction: 'inbound' }); var c2 = await call('boss', { action: 'match_reference', reference: '70100655, PO 44', direction: 'inbound' });
  check('5: “70100655, PO 44” pressed twice after a complete answer → both times “no receipt with exactly this number”, asked once', W.asked.length === 1 && [c1, c2].every(function (c) { return /has no receipt with exactly this number: 70100655, PO 44/.test(E.nothingFoundWords('70100655, PO 44', c, 'inbound')); }), [E.nothingFoundWords('70100655, PO 44', c1, 'inbound'), E.nothingFoundWords('70100655, PO 44', c2, 'inbound')]);

  console.log('7 — the screen and who may ask');
  var bt = R('src/components/BillsTab.jsx'); var rt = R('src/app/api/accounting/bills/route.js'); var bls = R('src/lib/bill-lines-server.js');
  check('both bill forms use the one typing rule; no form picks Outbound for any two characters any more', bt.split('directionWhileTyping(editing, rv)').length === 3 && !/rv\.trim\(\)\.length >= 2/.test(bt));
  check('the "Check warehouse" answer is on its own line, wraps and is never wider than the screen (it was cut off)', /<div style=\{\{ flexBasis: '100%' \}\}><div data-testid="warehouse-ref-answer"[^>]*80vw[^>]*whiteSpace: 'normal'/.test(bt));
  check('the load number typed in the step 1 box is dark on white (the light-box mark; without it the dark theme made it almost white on white)', /<input className="nt-light" value=\{p\.reference/.test(R('src/components/InboundLoadBox.jsx')));
  check('it no longer sends people to another button', !/press “Find the load in the warehouse” in step 1/.test(bt));
  check('validating itself never asks the warehouse (a person’s answers are judged against what they saw), nor does the batch after a rule change', /runPriceCheck\(db, body\.id, null, \{ actorId: userId, shippingFields, requireShipping: shipmentValidation \|\| inboundValidation \}\)/.test(rt) && /runPriceCheck\(db, todo\[i\]\.id, pre, \{ actorId: o\.actorId \}\)/.test(bls));
  var wp = R('src/components/WirePackagesPanel.jsx');
  check('the import message names the vendor’s usual direction, not “Outbound”', /srt\.direction_source === 'vendor_default' \? 'Direction: ' \+ BILL_DIRECTION_LABEL\[srt\.shipment_direction\]/.test(bt) && /BILL_DIRECTION_LABEL/.test(bt.slice(0, bt.indexOf('export default'))));
  check('point 2, the screens: a suggestion is drawn and named, never put in the picked direction, in Bills and in the wire’s window', /dir: \(b\.shipment_direction === 'inbound' \|\| b\.shipment_direction === 'outbound'\) \? b\.shipment_direction : \(b\.default_direction \|\| ''\)/.test(bt) && /data-testid="direction-suggested"/.test(bt) && /setDirSuggest\(j\.suggested_direction \|\| ''\)/.test(wp) && !/setDir\([^)]*suggest/i.test(wp) && /Suggested: Inbound\. Click it to confirm/.test(wp));
  check('the browser never loads the server check', !/inbound-bill-check/.test(bt) && !/^import/m.test(R('src/lib/inbound-load-entry.js')));

  console.log('\n' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error('CRASH', (e && e.stack) || e); process.exit(1); });
