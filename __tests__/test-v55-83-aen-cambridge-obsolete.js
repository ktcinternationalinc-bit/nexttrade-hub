// v55.83-AEN — Warehouse check finds Cambridge Obsoletes bills in the warehouse's OBSOLETE system (Max, 7 Dec 2026).
// Max: "with the Cambridge bill, for the obsoletes, you have to look in the obsolete system. That's where it's scanned in."
// Part 1: the rules (lib/weight-check-obsolete.js). Part 2: the REAL route on an in-memory database (harness copied from the XB
// route test) and a fake warehouse that answers like build 2026.12.07-obsolete-feed. Part 3: the screen. All names and figures made up.
var path = require('path'); var fs = require('fs'); var Module = require('module'); var crypto = require('crypto');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('AEN — Cambridge Obsoletes bills: the OBSOLETE system');
// ---------------- in-memory database (just enough of the Supabase query builder)
var T = {}; var seq = 0;
function uuid() { seq++; return '00000000-0000-4000-8000-' + String(seq).padStart(12, '0'); }
function tbl(n) { return T[n] || (T[n] = []); }
var IMMUTABLE = { wc_receipt_versions: 1, wc_ref_searches: 1, wc_links: 1, wc_product_maps: 1, wc_tolerances: 1, wc_decisions: 1, wc_reports: 1, wc_report_items: 1 };
var world = { perms: {}, superAdmin: false, floor: null, feed: null, feedCalls: 0, uid: 'u-staff' };
function Q(name) {
  var st = { name: name, f: [], ord: [], lim: null, rng: null, op: 'select', vals: null, sel: '*', single: 0, inLen: 0 };
  var q = {
    select: function (s) { if (st.op === 'select') { st.sel = s || '*'; } else { st.ret = true; } return q; },
    eq: function (k, v) { st.f.push(function (r) { return String(r[k]) === String(v); }); return q; },
    is: function (k, v) { st.f.push(function (r) { return v === null ? (r[k] === null || r[k] === undefined) : r[k] === v; }); return q; },
    in: function (k, vs) { var s = (vs || []).map(String); st.inLen += s.reduce(function (n, x) { return n + encodeURIComponent(x).length + 3; }, 0); q.url = { pathname: '/rest/v1/' + name, href: 'https://db.test/rest/v1/' + name + '?' + 'x'.repeat(st.inLen) }; st.f.push(function (r) { return s.indexOf(String(r[k])) >= 0; }); return q; },
    gte: function (k, v) { st.f.push(function (r) { return r[k] != null && String(r[k]) >= String(v); }); return q; },
    lte: function (k, v) { st.f.push(function (r) { return r[k] != null && String(r[k]) <= String(v); }); return q; },
    gt: function (k, v) { st.f.push(function (r) { return r[k] != null && String(r[k]) > String(v); }); return q; },
    lt: function (k, v) { st.f.push(function (r) { return r[k] != null && String(r[k]) < String(v); }); return q; },
    neq: function (k, v) { st.f.push(function (r) { return String(r[k]) !== String(v); }); return q; },
    overlaps: function (k, vs) { st.f.push(function (r) { return (r[k] || []).some(function (x) { return vs.indexOf(x) >= 0; }); }); return q; },
    order: function (k, o) { st.ord.push([k, !(o && o.ascending === false)]); return q; },
    limit: function (n) { st.lim = n; return q; },
    range: function (a, b) { st.rng = [a, b]; return q; },
    maybeSingle: function () { st.single = 1; return q; },
    single: function () { st.single = 2; return q; },
    insert: function (v) { st.op = 'insert'; st.vals = Array.isArray(v) ? v : [v]; return q; },
    update: function (v) { st.op = 'update'; st.vals = v; return q; },
    delete: function () { st.op = 'delete'; return q; },
    then: function (res, rej) { try { return Promise.resolve(exec(st)).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); } }
  };
  return q;
}
function now() { return new Date(Date.now() + (seq++)).toISOString(); }
function exec(st) {
  // before Max runs the XB SQL: PostgREST's real answer for a table that is not there (PGRST205)
  if (world.noScopeTable && st.name === 'wc_vendor_scope') { return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.wc_vendor_scope' in the schema cache" } }; }
  if (world.noSql && /^wc_/.test(st.name)) { world.noSqlHits = (world.noSqlHits || 0) + 1; return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public." + st.name + "' in the schema cache" } }; }
  if (world.maxInLen && st.inLen > world.maxInLen) { world.tooLongHits = (world.tooLongHits || 0) + 1; return { data: null, error: { message: 'Bad Request' }, status: 400 }; }
  var rows = tbl(st.name);
  if (st.op === 'insert') {
    if (world.failInsert && world.failInsert[st.name]) { return { data: null, error: { message: world.failInsert[st.name] } }; }
    var made = st.vals.map(function (v) { var r = Object.assign({ id: st.name === 'wc_receipt_versions' || st.name === 'wc_ref_searches' ? ++seq : uuid(), at: now(), started_at: now() }, JSON.parse(JSON.stringify(v))); rows.push(r); return r; });
    return { data: st.single ? made[0] : made, error: null };
  }
  var hit = rows.filter(function (r) { return st.f.every(function (f) { return f(r); }); });
  if (st.op === 'update') {
    if (IMMUTABLE[st.name]) { return { data: null, error: { message: 'XB: UPDATE on ' + st.name + ' is refused' } }; }
    hit.forEach(function (r) { Object.assign(r, st.vals); }); return { data: hit, error: null };
  }
  if (st.op === 'delete') { return { data: null, error: { message: 'XB: DELETE refused in tests' } }; }
  hit = hit.slice();
  st.ord.slice().reverse().forEach(function (o) { hit.sort(function (a, b) { var x = a[o[0]], y = b[o[0]]; var c = (x == null ? '' : x) < (y == null ? '' : y) ? -1 : ((x == null ? '' : x) > (y == null ? '' : y) ? 1 : 0); if (typeof x === 'number' && typeof y === 'number') { c = x - y; } return o[1] ? c : -c; }); });
  if (st.rng) { hit = hit.slice(st.rng[0], st.rng[1] + 1); }
  if (st.lim != null) { hit = hit.slice(0, st.lim); }
  hit = JSON.parse(JSON.stringify(hit));
  if (st.single) { return { data: hit[0] || null, error: hit[0] || st.single === 1 ? null : { message: 'no rows' } }; }
  return { data: hit, error: null };
}
var storage = { files: {} };
var dbObj = {
  from: function (n) { return Q(n); },
  rpc: function (fn, args) {
    if (world.noSql && /^wc_/.test(fn)) { return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.' + fn + '(p_items, p_report) in the schema cache' } }); }
    if (fn !== 'wc_save_report') { return Promise.resolve({ data: null, error: { message: 'unknown rpc' } }); }
    var y = new Date().getFullYear(); var n = tbl('wc_reports').length + 1; var id = uuid();
    tbl('wc_reports').push(Object.assign({ id: id, report_no: 'WC-' + y + '-' + String(n).padStart(4, '0'), run_at: now() }, args.p_report));
    args.p_items.forEach(function (it, i) { tbl('wc_report_items').push(Object.assign({ report_id: id, seq: i + 1 }, JSON.parse(JSON.stringify(it)))); });
    return Promise.resolve({ data: { id: id, report_no: 'WC-' + y + '-' + String(n).padStart(4, '0'), items: args.p_items.length }, error: null });
  },
  storage: { from: function () { return { upload: function (p, buf) { storage.files[p] = buf.length; return Promise.resolve({ data: { path: p }, error: null }); }, createSignedUrl: function (p) { return Promise.resolve({ data: { signedUrl: 'https://signed/' + p }, error: null }); } }; } }
};

// ---------------- stubs
function stub(file, exportsObj) { var id = require.resolve(file); var m0 = new Module(id); m0.filename = id; m0.loaded = true; m0.exports = exportsObj; require.cache[id] = m0; }
stub(path.join(root, 'node_modules/next/server.js'), { NextResponse: { json: function (body, init) { return { status: (init && init.status) || 200, body: body }; } } });
stub('@supabase/supabase-js', { createClient: function () { return dbObj; } });
stub(path.join(root, 'src/lib/verified-caller.js'), { verifiedCaller: async function () { return world.uid ? { userId: world.uid } : { error: 'Sign in again', status: 401 }; } });
stub(path.join(root, 'src/lib/server-permissions.js'), { assertPermission: async function (db, userId, key) { if (world.superAdmin) { return { ok: true, via: 'super_admin', ctx: { isSuperAdmin: true } }; } return world.perms[key] ? { ok: true, via: 'permission', ctx: {} } : { ok: false, status: 403 }; } });
stub(path.join(root, 'src/lib/visibility-window-server.js'), { windowFloorFor: async function () { return { floor: world.floor }; }, clampFrom: function (d0, f) { return f && d0 < f ? f : d0; } });
stub(path.join(root, 'src/lib/audit-server.js'), { audit: async function (db, actor, act, ent, id, det) { tbl('audit').push({ actor: actor, action: act, entity_id: id, details: det }); } });

// ================================================================ Part 1 — the rules
var O = require(path.join(root, 'src/lib/weight-check-obsolete.js'));
var W = require(path.join(root, 'src/lib/weight-check.js'));
var NEX = 'NexPac Corporation';
function L(no, desc, qty, unit, o) { return Object.assign({ id: 'l' + no, line_no: no, line_kind: 'item', description: desc, qty: qty, unit: unit, unit_price: 1.25, amount: qty * 1.25 }, o || {}); }
function COMM(no, amt) { return { id: 'c' + no, line_no: no, line_kind: 'commission', description: 'Commission 12.5%', qty: 1, unit: null, unit_price: amt, amount: amt }; }
function pal(id, rid, yd, rolls, o) { return Object.assign({ id: id, stock_pallet_id: rid, storage_unit: 'SU' + id, yard_sum: yd, yard_unit: 'YD', no_of_rolls: rolls, weight_sum: 0, weight_unit: 'LB', lot_number: '', is_scan_out: 0, is_missing: 0, is_revert: 0, release_number: null, material_number: 'M' + id, material_name: 'Grain A', color_name: 'Colour B', grain_name: 'grain a' }, o || {}); }
function block(recs, o) {
  var pallets = []; recs.forEach(function (r) { (r.p || []).forEach(function (p) { pallets.push(p); }); });
  return Object.assign({ version: 1, system: 'obsolete', ok: true, truncated: false, truncated_ids: [], pallets: pallets,
    receipts: recs.map(function (r) { return Object.assign({ id: r.id, reference_number: r.ref, nexpac_bill: r.nb || 'TBA', receipt_date: '2026-11-02', supplier: { id: 1, name: 'Supplier One' }, warehouse: { id: 2, name: 'CANADA' }, bond: null,
      pallet_count: r.count != null ? r.count : (r.p || []).length, pallets_sent: (r.p || []).length, yards_total: 0, rolls_total: 0, weight_total: 0, price: 12.5, location: 'A1' }, r.extra || {}); }) }, o || {});
}

check('a line that says Obsolete → strong; yard lines only → weak; pound lines only → not looked up', O.obsoleteBillKind([L(1, 'Cambridge Obsoletes (YDS)', 10, 'YDS')]) === 'strong' && O.obsoleteBillKind([L(1, 'Texas Thirds (YDS)', 10, 'YDS')]) === 'weak' && O.obsoleteBillKind([L(1, 'Cambridge Thirds (LBS)', 10, 'LBS')]) === null);
check('a commission or charge line saying obsolete is not a product line', O.obsoleteBillKind([{ line_kind: 'charge', description: 'Obsolete handling fee', qty: 1 }]) === null);
var rf = O.obsoleteRefs({ vendor_name: NEX, bill_number: '50001', other_reference: 'CGT REFERENCE# 71000511 & 71000525' });
check('refs: the whole reference, EACH long number inside it, and the NexPac bill number', rf.map(function (r) { return r.norm; }).join(',') === 'CGTREFERENCE71000511&71000525,71000511,71000525,50001' && rf[3].basis === 'nexpac_bill', rf);
check('refs: another vendor’s bill number is never used', O.obsoleteRefs({ vendor_name: 'Other Vendor Ltd', bill_number: '50001', other_reference: '70000023' }).map(function (r) { return r.norm; }).join(',') === '70000023');
check('an older warehouse feed (no obsolete block) → present: false (fail soft)', O.normaliseObsoleteBlock(undefined, 'nextrade-staging').present === false && O.normaliseObsoleteBlock(null, 'x').present === false);
var nb = O.normaliseObsoleteBlock(block([{ id: 188, ref: '70000023', p: [pal(1, 188, 60, 1), pal(2, 188, 2009, 7)] }, { id: 189, ref: '70000024', count: 3, p: [pal(3, 189, 5, 1)] }]), 'nextrade-staging');
var n0 = nb.receipts[0];
check('obsolete receipt stored as id obs-<id>, its own source "<source>:obsolete", refs = reference + NEXPAC Bill', n0.id === 'obs-188' && n0.source === 'nextrade-staging:obsolete' && n0.system === 'obsolete' && n0.refs.join(',') === '70000023,TBA', n0);
check('allowlist: a price / location sent by mistake is dropped', !('price' in n0) && !('location' in n0));
check('a receipt whose pallets did not all arrive is incomplete (never evidence)', n0.read_complete === true && nb.receipts[1].read_complete === false && nb.complete === false);
check('summary: "Obsolete system receipt 70000023 · 2 pallets · 2,069 yd · 8 rolls"', O.obsoleteSummary(n0) === 'Obsolete system receipt 70000023 · 2 pallets · 2,069 yd · 8 rolls', O.obsoleteSummary(n0));
var bA = { id: 'BA', vendor_name: NEX, bill_number: '50023', other_reference: '70000023' };
function stored(rid, ref, pallets, o) { var b = O.normaliseObsoleteBlock(block([{ id: rid, ref: ref, p: pallets }]), 'nextrade-staging'); return Object.assign(b.receipts[0], o || {}); }
var sA = stored(188, '70000023', [pal(1, 188, 60, 1), pal(2, 188, 2009, 7)]);
var srch = function (norms, n) { var o = {}; norms.forEach(function (x) { o[x] = { found: n, at: '2026-12-07T10:00:00Z' }; }); return o; };
var cA = O.compareObsolete({ bill: bA, lines: [L(1, 'Cambridge Obsoletes (YDS)', 2069, 'YDS'), COMM(2, 323.28)], kind: 'strong', refs: O.obsoleteRefs(bA), receipts: [sA], searches: Object.assign(srch(['70000023'], 1), srch(['50023'], 0)) });
check('FOUND, same yards → equal, “Found in the OBSOLETE system — yards equal”, decidable (validate)', cA.item.outcome === 'equal' && cA.item.obsolete.outcome_words === 'Found in the OBSOLETE system — yards equal' && W.allowedDecisions('equal').indexOf('validate_match') >= 0, cA.item);
check('…figures: billed 2069 yd, scanned 2069 yd, 8 rolls, 2 pallets; a yards check with no tolerance', cA.item.figures.billed === 2069 && cA.item.figures.received === 2069 && cA.item.figures.received_rolls === 8 && cA.item.figures.scans === 2 && cA.item.figures.checks.yards.result === 'equal' && cA.item.figures.checks.yards.tol === null);
check('…commission basis: 12.5% = $323.28 on $2,586.25 billed (consistent)', cA.item.obsolete.commission.pct === 12.5 && cA.item.obsolete.commission.basis_amount === 2586.25 && cA.item.obsolete.commission.consistent === true, cA.item.obsolete.commission);
var cl = O.obsoleteCardLine(cA.item.obsolete, cA.item.figures);
check('card line: "✓ Found in the OBSOLETE system — Obsolete system receipt 70000023 · 2 pallets · 2,069 yd · 8 rolls" + the commission line', cl.ok && cl.text === '✓ Found in the OBSOLETE system — Obsolete system receipt 70000023 · 2 pallets · 2,069 yd · 8 rolls' && /^Commission 12\.5% = \$323\.28 on \$2,586\.25 billed for 2,069 yd$/.test(cl.commission), cl);
var cB = O.compareObsolete({ bill: bA, lines: [L(1, 'Cambridge Obsoletes (YDS)', 2070, 'YDS')], kind: 'strong', refs: O.obsoleteRefs(bA), receipts: [sA], searches: srch(['70000023'], 1) });
check('billed 1 yd MORE than scanned → discrepancy, "never allowed", needs a note', cB.item.outcome === 'discrepancy' && /billed MORE than was scanned into the OBSOLETE system \(1 yd\)/.test(cB.item.reasons.join(' ')) && cB.item.figures.diff === -1 && W.allowedDecisions('discrepancy').indexOf('validate_match') < 0);
check('card line for a difference says both figures and "Needs a note"', /^Found in the OBSOLETE system, but the yards differ: billed 2,070 yd, scanned 2,069 yd \(-1 yd\)/.test(O.obsoleteCardLine(cB.item.obsolete, cB.item.figures).text));
var cC = O.compareObsolete({ bill: bA, lines: [L(1, 'Cambridge Obsoletes (YDS)', 2069, 'YDS')], kind: 'strong', refs: O.obsoleteRefs(bA), receipts: [], searches: srch(['70000023', '50023'], 0) });
check('NOT FOUND (searched) → "Not found in the OBSOLETE system", red, decidable only with a note', cC.item.outcome === 'product_missing' && cC.item.obsolete.outcome_words === 'Not found in the OBSOLETE system' && cC.item.receipt_keys.length === 0 && /CGT reference 70000023, NexPac bill 50023/.test(cC.item.reasons[0]));
check('card line: "Not found in the OBSOLETE system — looked for CGT reference 70000023, NexPac bill 50023. Needs a note."', O.obsoleteCardLine(cC.item.obsolete, cC.item.figures).text === 'Not found in the OBSOLETE system — looked for CGT reference 70000023, NexPac bill 50023. Needs a note.');
var cS = O.compareObsolete({ bill: bA, lines: [L(1, 'Cambridge Obsoletes (YDS)', 2069, 'YDS')], kind: 'strong', refs: O.obsoleteRefs(bA), receipts: [sA], searches: srch(['70000023'], 0) });
check('a stored receipt the latest search no longer finds is NOT evidence (removed scan-in) → not found', cS.item.outcome === 'product_missing');
var cN = O.compareObsolete({ bill: bA, lines: [L(1, 'Cambridge Obsoletes (YDS)', 2069, 'YDS')], kind: 'strong', refs: O.obsoleteRefs(bA), receipts: [], searches: {} });
check('never searched (old warehouse feed) → no item, a note "the OBSOLETE system was not checked yet"', !cN.item && /OBSOLETE system was not checked yet/.test(cN.note));
var cW = O.compareObsolete({ bill: bA, lines: [L(1, 'Texas Thirds (YDS)', 2069, 'YDS')], kind: 'weak', refs: O.obsoleteRefs(bA), receipts: [], searches: srch(['70000023', '50023'], 0) });
check('a yards-only bill (weak) not found there → nothing (the regular "no receipt" stays)', !cW.item && !cW.note);
var cW2 = O.compareObsolete({ bill: bA, lines: [L(1, 'Texas Thirds (YDS)', 2069, 'YDS')], kind: 'weak', refs: O.obsoleteRefs(bA), receipts: [sA], searches: srch(['70000023'], 1) });
check('…but a yards-only bill FOUND in the obsolete system is compared there', cW2.item && cW2.item.outcome === 'equal');
var sA2 = stored(190, '70000023', [pal(9, 190, 5, 1)]);
var cAmb = O.compareObsolete({ bill: bA, lines: [L(1, 'Cambridge Obsoletes (YDS)', 2069, 'YDS')], kind: 'strong', refs: O.obsoleteRefs(bA), receipts: [sA, sA2], searches: srch(['70000023'], 2) });
check('one reference on TWO obsolete scan-ins → cannot compare, a person checks (never guessed)', cAmb.item.outcome === 'cannot_compare' && /on 2 obsolete scan-ins/.test(cAmb.item.reasons[0]));
var bE = { id: 'BE', vendor_name: NEX, bill_number: '50525', other_reference: 'CGT REFERENCE# 71000511 & 71000525' };
var cE = O.compareObsolete({ bill: bE, lines: [L(1, 'Texas Obsoletes (YDS)', 300, 'YDS')], kind: 'strong', refs: O.obsoleteRefs(bE), receipts: [stored(201, '71000511', [pal(21, 201, 100, 2)]), stored(202, '71000525', [pal(22, 202, 200, 3)])], searches: srch(['71000511', '71000525'], 1) });
check('two references on one bill → both obsolete scan-ins, added up (100 + 200 = 300 yd, 5 rolls)', cE.item.outcome === 'equal' && cE.item.receipt_keys.length === 2 && cE.item.figures.received_rolls === 5, cE.item && cE.item.reasons);
var cM = O.compareObsolete({ bill: bA, lines: [L(1, 'Obsolete Roll Goods (Linear Meter)', 100, 'LINEAR METER')], kind: 'strong', refs: O.obsoleteRefs(bA), receipts: [stored(203, '70000023', [pal(23, 203, 109.36133, 1)])], searches: srch(['70000023'], 1) });
check('a bill in linear metres is converted to yards (100 m = 109.361 yd)', cM.item.figures.billed === 109.361 && cM.item.outcome === 'equal' && cM.item.figures.diff === 0, cM.item.figures);
check('the comparison fingerprint input says it is the obsolete system and lists the pallets', cA.item.inputs.system === 'obsolete' && cA.item.inputs.logs.length === 2 && cA.item.item_key === 'b:BA|obsolete');

// ================================================================ Part 2 — the real route
var wh = { regular: [], regularLogs: {}, obsolete: [], sendObsolete: true, calls: [] };
function nref(v) { return W.normRef(v); }
global.fetch = async function (url, init) {
  var u = new URL(url); wh.calls.push(u.search);
  if (!init || init.redirect !== 'error' || init.headers['X-Hub-Feed-Token'] !== 'tok-0123456789abcdef0123456789abcdef') { return { ok: false, status: 401, json: async function () { return {}; } }; }
  if (u.pathname !== '/api/hub-feed/receipts') { return { ok: false, status: 404, json: async function () { return {}; } }; }
  var ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean); var refs = (u.searchParams.get('refs') || '').split(',').filter(Boolean);
  var recs = wh.regular.filter(function (r) { return ids.length ? ids.indexOf(String(r.id)) >= 0 : refs.some(function (x) { return [r.reference_number, r.nexpac_bill, r.info && r.info.cgt_reference].map(nref).indexOf(x) >= 0; }); });
  var logs = []; recs.forEach(function (r) { (wh.regularLogs[r.id] || []).forEach(function (l) { logs.push(Object.assign({ scan_in_inventory_id: r.id }, l)); }); });
  var ans = { ok: true, source: 'nextrade-staging', site: 'fix.nextrade-staging.com', generated_at: '2026-12-07T12:00:00Z', mode: ids.length ? 'ids' : 'refs',
    receipts: recs.map(function (r) { return Object.assign({ log_count: (wh.regularLogs[r.id] || []).length, item_count: 0 }, r); }), logs: logs, items: [], lookups: {},
    not_found_ids: ids.filter(function (i) { return !recs.some(function (r) { return String(r.id) === i; }); }), truncated: false, truncated_ids: [] };
  if (!ids.length && wh.sendObsolete) {
    var oh = wh.obsolete.filter(function (r) { return refs.some(function (x) { return [r.ref, r.nb].map(nref).indexOf(x) >= 0; }); });
    ans.obsolete = block(oh);
  }
  return { ok: true, status: 200, json: async function () { return ans; } };
};
process.env.NEXTRADE_FEED_URL = 'https://fix.nextrade-staging.com/api/hub-feed/shipping'; process.env.NEXTRADE_FEED_TOKEN = 'tok-0123456789abcdef0123456789abcdef';
var ROUTE = require(path.join(root, 'src/app/api/accounting/weight-check/route.js'));
function call(body) { return ROUTE.POST({ json: async function () { return body; }, headers: { get: function () { return null; } } }); }
var US = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
function addBill(id, no, ref, lines) { tbl('vendor_bills').push({ id: id, vendor_name: NEX, bill_number: no, bill_date: '2026-09-30', other_reference: ref, record_status: 'active', wave_business_id: US, bill_type: 'supplier', shipment_direction: 'inbound', attachment_path: null, validation_status: 'validated' }); lines.forEach(function (l, i) { tbl('vendor_bill_lines').push(Object.assign({ id: uuid(), bill_id: id }, l, { line_no: i + 1 })); }); }
var BA = 'a0000000-0000-4000-8000-0000000000a1', BB = 'a0000000-0000-4000-8000-0000000000b2', BC = 'a0000000-0000-4000-8000-0000000000c3', BD = 'a0000000-0000-4000-8000-0000000000d4', BF = 'a0000000-0000-4000-8000-0000000000f6', BG = 'a0000000-0000-4000-8000-0000000000e7';
addBill(BA, '50023', '70000023', [L(1, 'Cambridge Obsoletes (YDS)', 2069, 'YDS'), COMM(2, 323.28)]);
addBill(BB, '50904', '70000904', [L(1, 'Cambridge Obsoletes (YDS)', 959, 'YDS'), COMM(2, 149.84)]);
addBill(BC, '50999', '70009999', [L(1, 'Cambridge Obsoletes (YDS)', 500, 'YDS')]);
addBill(BD, '50089', '70000089', [L(1, 'Texas Obsoletes (YDS)', 620, 'YDS')]);
addBill(BF, '50555', '70005555', [L(1, 'Texas Thirds (YDS)', 1000, 'YDS')]);
addBill(BG, '50777', '70000777', [L(1, 'Cambridge Obsoletes (YDS)', 100, 'YDS')]);
wh.obsolete = [{ id: 188, ref: '70000023', p: [pal(1, 188, 60, 1), pal(2, 188, 2009, 7)] }, { id: 185, ref: '70000904', nb: 'N/A', p: [pal(5, 185, 480, 3), pal(6, 185, 480, 2)] }, { id: 177, ref: '70000777', p: [pal(7, 177, 100, 1)] }];
wh.regular = [{ id: 2199, reference_number: '70000089', nexpac_bill: null, is_draf: 0, info: { cgt_reference: null }, supplier: { id: 1, name: 'Supplier One' }, warehouse: { id: 1, name: 'USA' } }];
wh.regularLogs = { 2199: [{ id: 9001, unit: 'L', product_type: 8, cgt: 3, weight: '0', yards: '620', rolls: '4' }] };
world.perms = { 'accounting.view': 1, 'bills.view': 1, 'bills.weight_check.view': 1, 'bills.weight_check.validate': 1, 'bills.weight_check.accept': 1 };
function itemsOf(r) { return (r && r.body && r.body.items) || []; }
function one(r, suffix) { return itemsOf(r).filter(function (i) { return i.item_key.slice(-suffix.length) === suffix; })[0] || null; }

(async function () {
  var rA = await call({ action: 'recheck', bill_id: BA });
  var iA = one(rA, '|obsolete');
  check('ROUTE: Recheck asks the warehouse by the bill’s reference and NexPac bill number', rA.status === 200 && wh.calls.some(function (q) { return /refs=/.test(q) && /70000023/.test(decodeURIComponent(q)) && /50023/.test(decodeURIComponent(q)); }), [rA.status, rA.body && rA.body.error, wh.calls]);
  check('ROUTE: found in the OBSOLETE system → item b:<bill>|obsolete, equal, "Found in the OBSOLETE system — yards equal"', iA && iA.outcome === 'equal' && iA.outcome_words === 'Found in the OBSOLETE system — yards equal' && iA.kind === 'product', iA);
  check('ROUTE: the regular "No receipt found" line is gone for that bill', !one(rA, '|unlinked'));
  check('ROUTE: the item names the receipt "Obsolete system receipt 70000023 · 2 pallets · 2,069 yd · 8 rolls"', iA && iA.obsolete && iA.obsolete.receipts[0].summary === 'Obsolete system receipt 70000023 · 2 pallets · 2,069 yd · 8 rolls');
  check('ROUTE: the receipt is shown as OBSOLETE system (warehouse, pallets, yards, rolls)', iA && iA.receipts.length === 1 && iA.receipts[0].system === 'obsolete' && iA.receipts[0].warehouse === 'OBSOLETE system · CANADA · 2 pallets · 2069 yd · 8 rolls', iA && iA.receipts);
  check('ROUTE: commission basis on the item (12.5% of $2,586.25 = $323.28)', iA && iA.obsolete.commission && iA.obsolete.commission.consistent === true);
  var vers = tbl('wc_receipt_versions');
  check('STORAGE: obsolete receipts are kept under their OWN source (nextrade-staging:obsolete) — never mixed with the regular receipts', vers.some(function (v) { return v.source === 'nextrade-staging:obsolete' && v.receipt_id === 'obs-188'; }) && !vers.some(function (v) { return v.source === 'nextrade-staging' && /^obs-/.test(v.receipt_id); }), vers.map(function (v) { return v.source + ':' + v.receipt_id; }));
  check('STORAGE: the obsolete search is recorded for the obsolete source (found 1)', tbl('wc_ref_searches').some(function (s) { return s.source === 'nextrade-staging:obsolete' && s.ref_norm === '70000023' && s.found === 1; }));
  var dA = await call({ action: 'decide', bill_id: BA, item_key: iA.item_key, kind: 'validate_match', reason: 'Matches the obsolete scan-in', expected_fp: iA.comparison_fp });
  var rA2 = await call({ action: 'bill', bill_id: BA }); var iA2 = one(rA2, '|obsolete');
  check('DECIDE: Approved (validate) on an obsolete match is saved and the line shows reviewed', dA.status === 200 && dA.body.ok && iA2.state === 'validated', [dA.status, dA.body && dA.body.error, iA2 && iA2.state]);

  // two bills with the same obsolete reference, checked together: the second is never offered the obsolete scan-in as a REGULAR receipt
  var BH = 'a0000000-0000-4000-8000-0000000000a8'; addBill(BH, '50024', '70000023', [L(1, 'Cambridge Obsoletes (YDS)', 2069, 'YDS')]);
  var rP = await call({ action: 'report_preview', date_from: '2026-09-01', date_to: '2026-09-30', all: true });
  var pRows = (rP.body && rP.body.rows) || []; var hRows = pRows.filter(function (x) { return (x.bill_ids || []).indexOf(BH) >= 0; });
  check('REPORT: two bills on one obsolete reference, checked together → both compared in the OBSOLETE system, never proposed as a regular receipt', rP.status === 200 && pRows.some(function (x) { return x.item_key === 'b:' + BA + '|obsolete'; }) && hRows.length === 1 && hRows[0].item_key === 'b:' + BH + '|obsolete' && !(hRows[0].candidates || []).length, [rP.status, rP.body && rP.body.error, hRows.map(function (x) { return x.item_key + ' ' + x.outcome; })]);
  tbl('vendor_bills').forEach(function (b) { if (b.id === BH) { b.record_status = 'deleted'; } });
  var rB = await call({ action: 'recheck', bill_id: BB }); var iB = one(rB, '|obsolete');
  check('ROUTE: yards differ (959 billed, 960 scanned) → discrepancy with the difference (+1 yd)', iB && iB.outcome === 'discrepancy' && iB.figures.diff === 1 && iB.outcome_words === 'Found in the OBSOLETE system — yards differ', iB);
  var dB0 = await call({ action: 'decide', bill_id: BB, item_key: iB.item_key, kind: 'accept_discrepancy', reason: '', expected_fp: iB.comparison_fp });
  var dB1 = await call({ action: 'decide', bill_id: BB, item_key: iB.item_key, kind: 'accept_discrepancy', reason: 'One yard more scanned than billed - fine', expected_fp: iB.comparison_fp });
  check('DECIDE: a yards difference needs a note (refused without, saved with)', dB0.status === 400 && dB1.status === 200 && dB1.body.ok, [dB0.status, dB1.status, dB1.body && dB1.body.error]);

  var rC = await call({ action: 'recheck', bill_id: BC }); var iC = one(rC, '|obsolete');
  check('ROUTE: not in the regular scan-ins and not in the OBSOLETE system → "Not found in the OBSOLETE system" (an issue needing a note)', iC && iC.outcome === 'product_missing' && iC.outcome_words === 'Not found in the OBSOLETE system' && iC.allowed.indexOf('accept_discrepancy') >= 0 && iC.allowed.indexOf('report_issue') >= 0, iC);

  var rD = await call({ action: 'recheck', bill_id: BD });
  check('ROUTE: Texas Obsoletes found in the REGULAR scan-ins keep the regular comparison (no obsolete line)', !one(rD, '|obsolete') && itemsOf(rD).some(function (i) { return i.preview || i.needs_link; }), itemsOf(rD).map(function (i) { return i.item_key + ' ' + i.outcome; }));

  var rF = await call({ action: 'recheck', bill_id: BF });
  check('ROUTE: a yards-only bill found nowhere keeps the regular "No receipt found" (nothing new)', !one(rF, '|obsolete') && one(rF, '|unlinked') && one(rF, '|unlinked').outcome === 'no_receipt');

  wh.sendObsolete = false;
  var rG = await call({ action: 'recheck', bill_id: BG }); var uG = one(rG, '|unlinked');
  check('OLD WAREHOUSE FEED (no obsolete block): no obsolete line, the regular line stays and says the OBSOLETE system was not checked yet', !one(rG, '|obsolete') && uG && uG.outcome === 'no_receipt' && /OBSOLETE system was not checked yet/.test(uG.reasons.join(' ')), uG);
  wh.sendObsolete = true;
  var rG2 = await call({ action: 'recheck', bill_id: BG });
  check('…once the warehouse sends it, the same bill is found there', one(rG2, '|obsolete') && one(rG2, '|obsolete').outcome === 'equal');

  wh.obsolete = wh.obsolete.filter(function (r) { return r.id !== 177; });
  var rG3 = await call({ action: 'recheck', bill_id: BG });
  check('a scan-in removed from the OBSOLETE system → the stored copy is no longer evidence → not found', one(rG3, '|obsolete') && one(rG3, '|obsolete').outcome === 'product_missing');
  check('nothing written to bills or bill lines', tbl('vendor_bills').every(function (b) { return b.validation_status === 'validated'; }));

  // ================================================================ Part 3 — the screen
  var React = require('react'); var renderToStaticMarkup = require('react-dom/server').renderToStaticMarkup; var sucrase = require('sucrase');
  var wcSrc = fs.readFileSync(path.join(root, 'src/components/WeightCheckInvoices.jsx'), 'utf8');
  check('SCREEN: the card shows <ObsoleteNotes inv={inv} /> right under the receipts line', /'No warehouse receipt linked yet'\}<\/div>\s*<ObsoleteNotes inv=\{inv\} \/>/.test(wcSrc));
  var code = sucrase.transform(wcSrc, { transforms: ['jsx', 'imports'], production: true }).code;
  var mod = { exports: {} };
  var req = function (m) { if (m === 'react') { return React; } if (m === '../lib/weight-check-obsolete') { return O; } if (m === '../lib/weight-check') { return W; } return {}; };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, req); // eslint-disable-line no-new-func
  var NotesC = mod.exports.ObsoleteNotes;
  var hA = renderToStaticMarkup(React.createElement(NotesC, { inv: { rows: [iA2] } }));
  check('SCREEN: found → a light hub-light green box "✓ Found in the OBSOLETE system — Obsolete system receipt 70000023 · 2 pallets · 2,069 yd · 8 rolls"', /class="hub-light rounded-lg border p-2 bg-green-50"/.test(hA) && hA.indexOf('✓ Found in the OBSOLETE system — Obsolete system receipt 70000023 · 2 pallets · 2,069 yd · 8 rolls') >= 0 && /Commission 12\.5% = \$323\.28/.test(hA), hA);
  var hC = renderToStaticMarkup(React.createElement(NotesC, { inv: { rows: [iC] } }));
  check('SCREEN: not found → a hub-light red box "Not found in the OBSOLETE system — looked for CGT reference 70009999, NexPac bill 50999. Needs a note."', /bg-red-50/.test(hC) && /hub-light/.test(hC) && hC.indexOf('Not found in the OBSOLETE system — looked for CGT reference 70009999, NexPac bill 50999. Needs a note.') >= 0, hC);
  check('SCREEN: a card without obsolete lines shows nothing new', renderToStaticMarkup(React.createElement(NotesC, { inv: { rows: [{ item_key: 'x', outcome: 'equal' }] } })) === '');
  var badBoxes = (wcSrc.match(/className=\{?['"][^'"]*bg-(green|red)-50[^'"]*['"]/g) || []).filter(function (c) { return c.indexOf('hub-light') < 0; });
  check('SCREEN: every new light box carries hub-light (v55.83-AEK)', badBoxes.length === 0, badBoxes);
  var srvSrc = fs.readFileSync(path.join(root, 'src/lib/weight-check-server.js'), 'utf8') + fs.readFileSync(path.join(root, 'src/lib/weight-check-obsolete.js'), 'utf8');
  check('house rule: no template strings, no let / const / arrow functions in the new server code', !/`/.test(srvSrc) && !/\b(let|const)\s/.test(srvSrc) && !/=>/.test(srvSrc));

  console.log('\nAEN: ' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('  ✗ FAIL: crashed ' + (e && e.stack)); process.exit(1); });
