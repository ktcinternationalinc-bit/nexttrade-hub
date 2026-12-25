// v55.83 — "What is missing, where to fix it, and ✓ Corrected" (Max, 10 Dec 2026).
//   Orders: "this tool needs to be a little bit more precise with explaining what's missing. So what stage it's in, what items are missing,
//            or it's looking for, or where we are right now."
//   Work feed: "They need to have a button that will take me to the exact place where i can update or fix the issue. and a confirm button
//              that it was corrected."
// What runs here (all REAL code, fake database / server only):
//   1. lib/order-sections.js + lib/order-next-move.js — the warehouse's own stage rule (OrderStageRules::missingStageFields), on the
//      1002-9148 shape (bonded Houston order to Egypt, shipped, paperwork open) and the special cases (N/A, untracked, load time, BL / CAD /
//      CargoX, obsolete, closed / cancelled).
//   2. OrderMonitorTab's NextMove, server-rendered: Now → Next, the FULL list (no "+1 more"), green ✓ / yellow ✗ / grey ?, section links.
//   3. lib/work-feed-corrected.js — which "said corrected" counts, what the feed hides / marks.
//   4. /api/work-feed/corrected — the REAL route (who may, one row per click, audit row, missing table = plain words, nothing deleted).
//   5. WorkFeed.jsx under the in-memory hook driver: Fix in Nextrade / Open the invoice / Order report → buttons; ✓ Corrected hides the
//      item while the Hub checks again; still there → "STILL NOT FIXED · said corrected … by you"; gone → Resolved with "confirmed".
// Run: node __tests__/test-v55-83-whats-missing.js
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; };
function stub(file, exp) { var id = require.resolve(file); var m0 = new Module(id); m0.filename = id; m0.loaded = true; m0.exports = exp; require.cache[id] = m0; }
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('What is missing, where to fix it, ✓ Corrected (Max 10 Dec)');

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';

// ── fake database for the ✓ Corrected route ──
var DB = { rows: [], users: [], perms: {}, audit: [], missing: false, floor: null, nextId: 1 };
function missingErr() { return { message: 'relation "public.work_feed_corrections" does not exist', code: '42P01' }; }
function q(table) {
  var st = { filters: [], ins: null, upd: null, single: false, limit: null };
  var api = {
    select: function () { return api; }, order: function () { return api; }, limit: function (n) { st.limit = n; return api; },
    eq: function (c, v) { st.filters.push(function (r) { return r[c] === v; }); return api; },
    in: function (c, vs) { st.filters.push(function (r) { return vs.indexOf(r[c]) >= 0; }); return api; },
    gte: function (c, v) { st.filters.push(function (r) { return String(r[c]) >= String(v); }); return api; },
    lte: function (c, v) { st.filters.push(function (r) { return String(r[c]) <= String(v); }); return api; },
    is: function (c, v) { st.filters.push(function (r) { return (r[c] === undefined ? null : r[c]) === v; }); return api; },
    insert: function (row) { st.ins = row; return api; }, update: function (row) { st.upd = row; return api; },
    single: function () { st.single = true; return run(); }, maybeSingle: function () { st.single = true; return run(); },
    then: function (res, rej) { return run().then(res, rej); }
  };
  function match(r) { return st.filters.every(function (f) { return f(r); }); }
  function run() {
    if (table === 'users') { var u = DB.users.filter(match)[0] || null; return Promise.resolve({ data: u, error: null }); }
    if (table !== 'work_feed_corrections') { return Promise.resolve({ data: [], error: null }); }
    if (DB.missing) { return Promise.resolve({ data: null, error: missingErr() }); }
    if (st.ins && DB.insertFail) { // the insert's answer is lost: either nothing was written, or it was written and the answer never came back
      if (DB.insertFail === 'wroteThenLost') { DB.rows.push(Object.assign({ id: 'c' + (DB.nextId++), said_at: new Date().toISOString(), confirmed_at: null }, st.ins)); }
      return Promise.resolve({ data: null, error: { message: 'fetch failed: socket hang up' } });
    }
    if (st.ins) {
      if (DB.rows.some(function (r) { return r.request_id === st.ins.request_id; })) { return Promise.resolve({ data: null, error: { message: 'duplicate key value violates unique constraint', code: '23505' } }); }
      var row = Object.assign({ id: 'c' + (DB.nextId++), said_at: new Date().toISOString(), confirmed_at: null }, st.ins); DB.rows.push(row);
      return Promise.resolve({ data: Object.assign({}, row), error: null });
    }
    if (st.upd) { var hit = DB.rows.filter(match); hit.forEach(function (r) { Object.assign(r, st.upd); }); return Promise.resolve({ data: hit.map(function (r) { return { id: r.id }; }), error: null }); }
    var rows = DB.rows.filter(match).map(function (r) { return Object.assign({}, r); });
    return Promise.resolve({ data: st.single ? rows[0] || null : rows, error: null });
  }
  return api;
}
stub('@supabase/supabase-js', { createClient: function () { return { from: q }; } });
stub(path.join(root, 'src/lib/verified-caller.js'), { verifiedCaller: function (req, body) { var id = req.headers.get('x-test-user'); if (!id) { return Promise.resolve({ error: 'Sign in again', status: 401 }); } if (body && body.user_id && body.user_id !== id) { return Promise.resolve({ error: 'not you', status: 403 }); } return Promise.resolve({ userId: id }); } });
stub(path.join(root, 'src/lib/audit-server.js'), { audit: function (db, actor, action, entity, id, details) { DB.audit.push({ actor: actor, action: action, entity: entity, id: id, details: details }); return Promise.resolve(); } });
stub(path.join(root, 'src/lib/server-permissions.js'), {
  loadUserPermissions: function (db, id) { var u = DB.users.filter(function (x) { return x.id === id; })[0]; return Promise.resolve({ role: u ? u.role : null, isSuperAdmin: !!(u && u.role === 'super_admin'), mp: DB.perms[id] || {}, readError: null }); },
  userHasPermission: function (ctx, p) { return ctx.isSuperAdmin === true || (ctx.mp || {})[p] === true; }
});
stub(path.join(root, 'src/lib/visibility-window-server.js'), { windowFloorFor: function (db, ctx) { return Promise.resolve(ctx && ctx.isSuperAdmin ? { floor: null } : { floor: DB.floor }); } });

var L = require(path.join(root, 'src/lib/order-lifecycle.js'));
var M = require(path.join(root, 'src/lib/order-next-move.js'));
var S = require(path.join(root, 'src/lib/order-sections.js'));
var C = require(path.join(root, 'src/lib/work-feed-corrected.js'));
var T = require(path.join(root, 'src/lib/work-feed-tasks.js'));

// ════ 1. where it is and where it goes next ════
var LINK = 'https://nextradeindustries.com/admin/orders/edit-order/9148';
check('01: a section link is the order’s Nextrade edit page + the section’s form (the Hub’s own items have none)',
  S.sectionLink(LINK, 'post_loading_documentation') === LINK + '#post_loading_documentation_status_submission' && S.sectionLink(LINK, 'preload') === LINK + '#preload_status_submission'
  && S.sectionLink(LINK, 'shipped') === LINK + '#shipped_status_submission' && S.sectionLink(LINK, 'order_details') === LINK && S.sectionLink(LINK, 'hub') === null && S.sectionLink(null, 'preload') === null);
check('02: only a real Nextrade order edit page is linked (no http, no script, no other page, no ready-made #)',
  [LINK.replace('https', 'http'), 'javascript:alert(1)//admin/orders/edit-order/1', LINK + '#x', 'https://nextradeindustries.com/admin/orders/9148', 'https://evil.test/admin/orders/edit-order/1 x'].every(function (l) { return S.sectionLink(l, 'preload') === null; }));

// 1002-9148: bonded Houston order to Egypt, shipped 18 May, paperwork partly done (the shape Max named)
var order = { id: 9148, release_number: '1002-9148', customer_name: 'Example buyer', customer_id: 5, country: 'Egypt', status: 'shipped', shipped_date: '2026-05-18', warehouse_name: 'USA', is_bonded_order: 1 };
var rows = { preload: { deposit_received: 'yes', deposit_amount: '' },
  shipping_in_process: { freight_forwarder: 'X', best_rate_received: 'y', shipping_line: 'MSC', booking_completed: 'yes', booking_number: 'B1', erd: '2026-05-10', sailing_date: '', load_date: '2026-05-17 09:00:00', truker_name: 'AMB', trucker_quote: '500', release_notes: 'yes', arrival_date: '2026-06-20', america_reference: 'A1', acid_received: 'yes', acid_number: '123', shipping_doc_type: '', order_payment_type: '' },
  shipped: { item_shipped_scanned_out: 'yes' }, post_loading_documentation: { pre_shipping_docs: 'yes', final_doc_submitted_to_ff: 'no', ktc_report_sent: '' } };
var ev = L.evaluateOrder({ order: order, rows: rows, invoices: [], history: [] }, Date.parse('2026-12-10T15:00:00Z'));
var m = M.nextMove(ev, rows, { untracked: {}, obsolete: false });
check('03: 1002-9148 — Now: Shipped → Next: Post Load Documentation, entered in Nextrade’s Post Load Documentation section',
  m.now.label === 'Shipped' && m.next.label === 'Post Load Documentation' && m.next.section === 'post_loading_documentation', m.now);
var st = {}; m.needs.forEach(function (it) { st[it.key] = it.state + (it.answer ? ':' + it.answer : ''); });
check('04: the FULL list the next move needs: Pre-Shipping Docs ✓, Final Docs to FF answered “no” (not done), KTC Report ✗, Customer Email ✗',
  st.pre_shipping_docs === 'done' && st.final_doc_submitted_to_ff === 'answered:no' && st.ktc_report_sent === 'missing' && st.customer_email_all_paper_work === 'missing', st);
var notSent = m.needs.filter(function (it) { return it.state === 'not_sent'; }).map(function (it) { return it.label; });
check('05: bonded Houston order: the 8 bonded details the warehouse checks but does not send are listed as “not sent to the Hub — check in Nextrade”',
  notSent.join('|') === 'Bill of Lading / Waybill Number|Seal Photo|Container / Trailer Number|AES ITN|Seal Number|Inspector|Sign-off Date|Owner Name'
  && m.needs.filter(function (it) { return it.state === 'not_sent'; }).every(function (it) { return it.section === 'order_details' && it.why === S.NOT_SENT_WORDS; }), notSent);
check('06: earlier answers that will block End Stage are named apart (document type, payment type — in Shipping In Process)',
  m.blocks_later.length === 1 && m.blocks_later[0].label === 'End Stage' && m.blocks_later[0].items.map(function (it) { return it.key + '@' + it.section; }).join() === 'shipping_doc_type@shipping_in_process,order_payment_type@shipping_in_process', m.blocks_later);
check('07: left open in stages already reached (the Hub will not close the order): Deposit (amount not set — Pre-Load) and Sailing Date (Shipping In Process)',
  m.earlier_open.map(function (it) { return it.label + '@' + it.section; }).join() === 'Deposit@preload,Sailing Date@shipping_in_process', m.earlier_open);
check('08: the one-line summary', M.nextMoveLine(m) === 'Now: Shipped → Next: Post Load Documentation · 1 of 4 done · 8 to check in Nextrade', M.nextMoveLine(m));
check('09: the Hub’s own “outstanding” list is unchanged (deposit, document type, payment type, sailing date)', ev.outstanding.map(function (i) { return i.label; }).join('|').indexOf('Sailing Date') >= 0 && ev.outstanding.length === 4, ev.outstanding.map(function (i) { return i.label; }));

function sc(stage, o, r, extra) { return M.stageChecklist(stage, Object.assign({ order: o || order, rows: r || rows, items: [], untracked: {}, obsolete: false }, extra || {})); }
function stateOf(list, key) { var it = list.filter(function (x) { return x.key === key; })[0]; return it ? it.state : 'absent'; }
var na = sc('post_loading_documentation', null, null, { items: [{ key: 'ktc_report_sent', status: 'na', why: 'set N/A by Max — not needed for this buyer' }] });
check('10: a person’s N/A on the Orders report (kept with a reason) counts as N/A; an N/A without that reason does not', stateOf(na, 'ktc_report_sent') === 'na'
  && stateOf(sc('post_loading_documentation', null, null, { items: [{ key: 'ktc_report_sent', status: 'na', why: 'warehouse' }] }), 'ktc_report_sent') === 'missing');
var unt = sc('shipping_in_process', null, null, { untracked: { shipping_doc_type: true } });
check('11: a field this warehouse copy does not have yet is “untracked”, never done', stateOf(unt, 'shipping_doc_type') === 'untracked');
var noTime = sc('shipping_in_process', null, Object.assign({}, rows, { shipping_in_process: Object.assign({}, rows.shipping_in_process, { load_date: '2026-05-17 00:00:00' }) }));
check('12: a load date without a time is not done — the Hub needs the time for the 30-hour rule', stateOf(noTime, 'load_date') === 'answered' && /load time is missing/.test(noTime.filter(function (x) { return x.key === 'load_date'; })[0].why));
var endRows = Object.assign({}, rows, { shipping_in_process: Object.assign({}, rows.shipping_in_process, { shipping_doc_type: 'original_bl', order_payment_type: 'cad' }) });
var endBl = sc('end_stage', null, endRows);
var endSwb = sc('end_stage', Object.assign({}, order, { country: 'United States' }), Object.assign({}, rows, { shipping_in_process: Object.assign({}, rows.shipping_in_process, { shipping_doc_type: 'swb', order_payment_type: 'non_bank' }) }));
check('13: End Stage follows the earlier answers: Original BL → BL Received; CAD → documents to bank; Egypt → CargoX; SWB / non-bank / USA → none of them',
  stateOf(endBl, 'bl_received') === 'missing' && stateOf(endBl, 'final_document_to_bank') === 'missing' && stateOf(endBl, 'final_document_to_cargox') === 'missing'
  && ['bl_received', 'final_document_to_bank', 'final_document_to_cargox'].every(function (k) { return stateOf(endSwb, k) === 'absent'; }));
check('14: obsolete goods on the order add “Obsolete Report Updated” to Post Load Documentation', stateOf(sc('post_loading_documentation', null, null, { obsolete: true }), 'obelete_report_updated') === 'missing'
  && stateOf(sc('post_loading_documentation'), 'obelete_report_updated') === 'absent');
check('15: a Canada (not bonded USA) order has no “not sent” bonded details', !sc('post_loading_documentation', Object.assign({}, order, { warehouse_name: 'Canada' })).some(function (x) { return x.state === 'not_sent'; }));
var closedM = M.nextMove(L.evaluateOrder({ order: Object.assign({}, order, { status: 'closed' }), rows: rows, invoices: [], history: [] }, Date.now()), rows, {});
check('Warehouse close only requires customer Final Payment', sc('closed').map(function(x) { return x.key; }).join() === 'final_payment_closed');
check('Waiting is still closed for the team', /waiting for final bill/.test(M.nextMove({order:{status:'closed', close_stage:'closed_waiting_final_bill'}}, {}, {}).note));
var cancM = M.nextMove(L.evaluateOrder({ order: Object.assign({}, order, { status: 'cancelled' }), rows: rows, invoices: [], history: [] }, Date.now()), rows, {});
check('16: closed and cancelled orders have no next move, only a plain note', closedM.next === null && !!closedM.note && cancM.next === null && !!cancM.note, [closedM.note, cancM.note]);
var preM = M.nextMove(L.evaluateOrder({ order: Object.assign({}, order, { status: 'preload' }), rows: { preload: rows.preload, shipping_in_process: {} }, invoices: [], history: [] }, Date.now()), { preload: rows.preload, shipping_in_process: {} }, {});
check('17: a Pre-Load order: Next = Shipping In Process with every field Nextrade checks (booking number, ERD, ACID for Egypt, the 10 bonded details …)',
  preM.next.label === 'Shipping In Process' && ['booking_number', 'erd', 'acid_received', 'acid_number', 'load_date'].every(function (k) { return stateOf(preM.needs, k) === 'missing'; })
  && preM.needs.filter(function (x) { return x.state === 'not_sent'; }).length === 10, preM.needs.map(function (x) { return x.key + ':' + x.state; }));

// ════ 2. the Orders screen shows it (real component, server-rendered) ════
var React = require(path.join(root, 'node_modules/react'));
var RDS = require(path.join(root, 'node_modules/react-dom/server'));
var OMT = require(path.join(root, 'src/components/OrderMonitorTab.jsx'));
var html = RDS.renderToStaticMarkup(React.createElement(OMT.NextMove, { m: m, link: LINK }));
function count(re) { return (html.match(re) || []).length; }
check('18: the row says “Now: Shipped → Next: Post Load Documentation” and how many of the next move’s items are done', /Now: Shipped<span[^>]*> → <\/span>Next: Post Load Documentation/.test(html) && html.indexOf('1 of 4 done') >= 0, html.substring(0, 400));
check('19: every item the next move needs is on screen — the FULL list, nothing cut to “+1 more”', count(/data-next-item="(pre_shipping_docs|final_doc_submitted_to_ff|ktc_report_sent|customer_email_all_paper_work)"/g) === 4 && !/\+\s*\d+\s*more/.test(html));
check('20: green ✓ for done, yellow ✗ for missing / answered-but-not-done, grey ? for not sent to the Hub',
  /data-state="done"[\s\S]{0,600}background:#157347[\s\S]{0,80}✓/.test(html) && count(/background:#facc15/g) >= 3 && /background:#d1d5db[^>]*>\?/.test(html), html.substring(0, 1200));
check('21: “answered no” says what was answered', /Final Docs Submitted to FF[\s\S]{0,120}no/.test(html));
check('22: each section name opens Nextrade at that section (new tab); the bonded details point at the top of the order page',
  html.indexOf('href="' + LINK + '#post_loading_documentation_status_submission"') >= 0 && html.indexOf('target="_blank"') >= 0
  && /data-next-not-sent="8"/.test(html) && html.indexOf('not sent to the Hub — check in Nextrade') >= 0 && html.indexOf('href="' + LINK + '"') >= 0);
check('23: “Will block End Stage” and “Left open in stages already reached” are their own lists, each item with where to enter it',
  /data-next-blocks="end_stage"/.test(html) && html.indexOf('Will block End Stage:') >= 0 && /data-next-earlier="2"/.test(html)
  && html.indexOf(LINK + '#preload_status_submission') >= 0 && html.indexOf(LINK + '#shipping_in_process_status_submission') >= 0);
var htmlNoLink = RDS.renderToStaticMarkup(React.createElement(OMT.NextMove, { m: m, link: null }));
check('24: without a Nextrade address the section names still show (no link)', htmlNoLink.indexOf('Post Load Documentation') >= 0 && htmlNoLink.indexOf('href=') < 0);
var OMTsrc = fs.readFileSync(path.join(root, 'src/components/OrderMonitorTab.jsx'), 'utf8');
check('25: the Orders list row and the Order report both use it; the closing check shows every open item (no cut-off)',
  OMTsrc.indexOf('<NextMove m={r.next_move} link={r.links && r.links.nextrade} />') >= 0 && OMTsrc.indexOf('data-testid="order-next-move"') >= 0 && OMTsrc.indexOf('closure.missing.slice(0, 4)') < 0);

// ════ 3. which "said corrected" counts ════
var NOW = Date.parse('2026-12-10T20:00:00Z');
check('26: item keys → their feed task (only live tasks; no bad shapes)', C.correctedTask('order_paperwork:nextrade-live:12:1002-9148') === 'order_paperwork' && C.correctedTask('bill_validate:b1') === 'bill_validate'
  && C.correctedTask('collections:1') === null && C.correctedTask('nope:1') === null && C.correctedTask('bill_validate:') === null && C.correctedTask('bill_validate:a\nb') === null && C.correctedTask(5) === null);
check('27: a key list is cleaned (unknown dropped, no repeats) and capped', JSON.stringify(C.cleanKeys(['bill_validate:b1', 'bill_validate:b1', 'x:1', 7])) === '["bill_validate:b1"]' && C.cleanKeys('x') === null);
var claimRows = [
  { id: '1', item_key: 'bill_validate:b1', said_by: 'u-sam', said_by_name: 'Sam', said_at: '2026-12-10T18:00:00Z', confirmed_at: null },
  { id: '2', item_key: 'bill_validate:b2', said_by: 'u-sam', said_at: '2026-12-09T18:00:00Z', confirmed_at: null },
  { id: '3', item_key: 'bill_validate:b2', said_by: 'u-max', said_at: '2026-12-10T10:00:00Z', confirmed_at: '2026-12-10T11:00:00Z' },
  { id: '4', item_key: 'bill_validate:b3', said_by: 'u-sam', said_at: '2026-10-01T10:00:00Z', confirmed_at: null },
  { id: '5', item_key: 'bill_validate:b4', said_by: 'u-sam', said_at: '2026-12-01T10:00:00Z', confirmed_at: null },
  { id: '6', item_key: 'bill_validate:b9', said_by: 'u-sam', said_at: '2026-12-10T10:00:00Z', confirmed_at: null }];
var oc = C.openClaims(claimRows, ['bill_validate:b1', 'bill_validate:b2', 'bill_validate:b3', 'bill_validate:b4'], NOW, '2026-12-05');
check('28: open claims: the latest per item, not confirmed, within 45 days, inside the history window, only for the items asked',
  Object.keys(oc).join() === 'bill_validate:b1' && oc['bill_validate:b1'].said_by_name === 'Sam', oc);
var x1 = { key: 'bill_validate:b1', title: 'Bill 1' }; var q1 = { key: SHIP = 'shipping_quotes_missing:nextrade-live:7', title: 'Release R7' }; var SHIP;
var claim = { said_at: '2026-12-10T18:00:00Z', said_by: 'u-sam', said_by_name: 'Sam' };
check('29: what the feed does: just pressed → hidden while the Hub checks; said corrected and still there → still open; a Warehouse quote said corrected after the last shipping sync → waits for the next sync',
  C.correctedState(x1, null, { pending: { 'bill_validate:b1': true } }) === 'hide' && C.correctedState(x1, claim, {}) === 'still_open' && C.correctedState(x1, null, {}) === null
  && C.correctedState(q1, claim, { shippingSyncedAt: '2026-12-10T17:00:00Z' }) === 'wait_sync' && C.correctedState(q1, claim, { shippingSyncedAt: '2026-12-10T19:00:00Z' }) === 'still_open' && C.correctedState(q1, claim, {}) === 'wait_sync');
check('30: the words: “said corrected 10 Dec, 1:00 PM by Sam” (Eastern time) — “by you” for the person looking', C.correctedBy(claim, 'u-max') === 'said corrected 10 Dec, 1:00 PM by Sam' && C.correctedBy(claim, 'u-sam') === 'said corrected 10 Dec, 1:00 PM by you', C.correctedBy(claim, 'u-max'));
var applied = C.applyCorrected([{ key: 'bill_validate', items: [x1, { key: 'bill_validate:b5', title: 'Bill 5' }] }, { key: 'shipping_quotes_missing', items: [q1] }], { 'bill_validate:b1': claim, 'shipping_quotes_missing:nextrade-live:7': claim }, { shippingSyncedAt: '2026-12-10T17:00:00Z' }, 'u-max');
check('31: applied to the feed: the still-open one is marked, the quote waiting for the sync leaves the list (its empty group too)',
  applied.groups.length === 1 && applied.groups[0].items[0].corrected.state === 'still_open' && !applied.groups[0].items[1].corrected && applied.waiting.join() === 'Release R7' && applied.hidden.length === 0);

var staleG = C.applyCorrected([{ key: 'bill_validate', stale: true, items: [x1] }, { key: 'shipping_quotes_missing', items: [Object.assign({}, q1, { stale: true })] }], { 'bill_validate:b1': claim, 'shipping_quotes_missing:nextrade-live:7': claim }, { shippingSyncedAt: '2026-12-10T19:00:00Z' }, 'u-max');
check('31b: Codex 10 Dec 19:08 — when the list on screen is the last good copy (its refresh failed), an item said corrected is “not yet verified”, never “still not fixed”; pressed-and-pending still hides',
  C.correctedState(x1, claim, {}, { stale: true }) === 'unverified' && C.correctedState(Object.assign({}, x1, { stale: true }), claim, {}) === 'unverified' && C.correctedState(x1, null, {}, { stale: true }) === null
  && C.correctedState(x1, claim, { pending: { 'bill_validate:b1': true } }, { stale: true }) === 'hide' && staleG.groups.length === 2 && staleG.groups.every(function (g) { return g.items[0].corrected.state === 'unverified'; }));

// ════ 4. the REAL /api/work-feed/corrected route ════
var R = require(path.join(root, 'src/app/api/work-feed/corrected/route.js'));
function req(user, body) { return { headers: { get: function (h) { return h === 'x-test-user' ? user : null; } }, json: function () { return Promise.resolve(body || {}); } }; }
async function call(user, body) { var r = await R.POST(req(user, Object.assign(user ? { user_id: user } : {}, body || {}))); return { status: r.status, j: await r.json() }; }
DB.users = [{ id: 'u-max', name: 'Max', role: 'super_admin' }, { id: 'u-sam', name: 'Sam Signer', role: 'staff' }, { id: 'u-eg', name: 'Egypt Desk', role: 'staff' }, { id: 'u-old', name: 'Old', role: null }];
DB.perms = { 'u-sam': { 'accounting.clickbooks.access': true, 'bills.manage': true }, 'u-eg': { Treasury: true } };
var ORDER_KEY = 'order_paperwork:nextrade-live:12:1002-9148';

(async function () {
  var r0 = await call(null, { action: 'claims', keys: ['bill_validate:b1'] });
  var rOld = await call('u-old', { action: 'claims', keys: ['bill_validate:b1'] });
  check('32: no sign-in → refused; a user whose access cannot be read → refused', r0.status === 401 && rOld.status === 503);
  DB.missing = true;
  var rm = await call('u-sam', { action: 'claims', keys: ['bill_validate:b1'] });
  var rs = await call('u-sam', { action: 'say', key: 'bill_validate:b1', request_id: 'wfc-test-0001' });
  check('33: before the SQL is run: the list answers ready:false (the feed shows no button) and pressing says so plainly — nothing saved',
    rm.status === 200 && rm.j.ready === false && rs.status === 503 && /one-time database step/.test(rs.j.error) && DB.rows.length === 0, [rm, rs]);
  DB.missing = false;
  var s1 = await call('u-sam', { action: 'say', key: 'bill_validate:b1', request_id: 'wfc-test-0001' });
  check('34: Sam says bill b1 is corrected: one row (task, who, name, click id) and one audit row; the answer is the claim',
    s1.status === 200 && s1.j.ok && s1.j.claim.said_by === 'u-sam' && s1.j.claim.said_by_name === 'Sam Signer' && DB.rows.length === 1 && DB.rows[0].task === 'bill_validate' && DB.rows[0].item_key === 'bill_validate:b1'
    && DB.audit.length === 1 && DB.audit[0].action === 'work_feed_corrected' && DB.audit[0].id === 'bill_validate:b1' && DB.audit[0].actor === 'u-sam', [s1, DB.rows, DB.audit]);
  var s1b = await call('u-sam', { action: 'say', key: 'bill_validate:b1', request_id: 'wfc-test-0001' });
  var s1c = await call('u-sam', { action: 'say', key: 'bill_validate:b2', request_id: 'wfc-test-0001' });
  check('35: the same click sent twice = still one row (already recorded); the same click id for another item is refused', s1b.status === 200 && s1b.j.already_recorded === true && DB.rows.length === 1 && s1c.status === 409 && DB.rows.length === 1);
  var s2 = await call('u-sam', { action: 'say', key: ORDER_KEY, request_id: 'wfc-test-0002' });
  var s3 = await call('u-sam', { action: 'say', key: 'nope:1', request_id: 'wfc-test-0003' });
  var s4 = await call('u-sam', { action: 'say', key: 'bill_validate:b1', request_id: 'x' });
  var s5 = await call('u-max', { action: 'say', key: 'bill_validate:b1', request_id: 'wfc-test-0005', feed_for: 'u-sam' });
  check('36: refused, nothing saved: a task Sam’s switches do not show (orders), an unknown item, no click id, and pressing it on someone else’s feed (team view is read-only)',
    s2.status === 403 && s3.status === 400 && s4.status === 400 && s5.status === 403 && DB.rows.length === 1, [s2.status, s3.status, s4.status, s5.status]);
  var c1 = await call('u-max', { action: 'claims', keys: ['bill_validate:b1', ORDER_KEY] });
  var c2 = await call('u-sam', { action: 'claims', keys: ['bill_validate:b1', ORDER_KEY] });
  DB.rows.push({ id: 'cx', item_key: ORDER_KEY, task: 'order_paperwork', said_by: 'u-max', said_by_name: 'Max', said_at: new Date().toISOString(), confirmed_at: null, request_id: 'wfc-test-0006' });
  var c3 = await call('u-sam', { action: 'claims', keys: ['bill_validate:b1', ORDER_KEY] });
  check('37: claims: Max sees Sam’s; Sam never gets a claim for a task his switches do not show (the order item), even when one exists',
    c1.j.ready === true && c1.j.claims['bill_validate:b1'].said_by_name === 'Sam Signer' && !!c2.j.claims['bill_validate:b1'] && !c3.j.claims[ORDER_KEY], [c1.j, c3.j]);
  DB.floor = new Date(Date.now() + 86400000).toISOString().substring(0, 10);
  var c4 = await call('u-sam', { action: 'claims', keys: ['bill_validate:b1'] });
  DB.floor = null;
  check('38: claims follow the person’s history window', c4.status === 200 && Object.keys(c4.j.claims).length === 0);
  var e1 = await call('u-eg', { action: 'claims', keys: ['invoice_bank:i1'] }); var e2 = await call('u-sam', { action: 'say', key: 'invoice_bank:i1', request_id: 'wfc-test-0007' });
  check('39: Egypt invoice items follow the Egyptian Treasury switch', e1.status === 200 && e1.j.ready === true && e2.status === 403);
  var k1 = await call('u-max', { action: 'confirmed', keys: ['bill_validate:b1', 'bill_validate:b9'] });
  var k2 = await call('u-max', { action: 'confirmed', keys: ['bill_validate:b1'] });
  var c5 = await call('u-max', { action: 'claims', keys: ['bill_validate:b1'] });
  check('40: confirmed: the open row gets confirmed_at once (a second time changes nothing); a confirmed item has no open claim; nothing is deleted',
    k1.j.confirmed === 1 && !!DB.rows[0].confirmed_at && k2.j.confirmed === 0 && Object.keys(c5.j.claims).length === 0 && DB.rows.length === 2, [k1.j, k2.j]);
  DB.insertFail = 'wroteThenLost'; var u1 = await call('u-sam', { action: 'say', key: 'bill_validate:b4', request_id: 'wfc-test-0101' });
  DB.insertFail = null; var u2 = await call('u-sam', { action: 'say', key: 'bill_validate:b4', request_id: 'wfc-test-0101' });
  DB.insertFail = 'unknown'; var u3 = await call('u-sam', { action: 'say', key: 'bill_validate:b5', request_id: 'wfc-test-0102' });
  DB.insertFail = null; var u4 = await call('u-sam', { action: 'say', key: 'bill_validate:b5', request_id: 'wfc-test-0102' });
  check('40b: Codex 11 Dec 13:50 — the insert answer is lost: the route says “not confirmed … press ✓ Corrected again or refresh”, never “nothing changed”; the same click sent again is saved once (already recorded if it was written, saved now if it was not)',
    u1.status === 503 && u1.j.unconfirmed === true && /^✓ Corrected was not confirmed — the Hub could not tell whether it was saved\. Press ✓ Corrected again or ↻ Refresh to check\.$/.test(u1.j.error) && !/[Nn]othing (changed|was saved)/.test(u1.j.error)
    && u2.status === 200 && u2.j.already_recorded === true && u3.status === 503 && u3.j.unconfirmed === true && u4.status === 200 && u4.j.ok === true && !u4.j.already_recorded
    && DB.rows.filter(function (r) { return r.request_id === 'wfc-test-0101'; }).length === 1 && DB.rows.filter(function (r) { return r.request_id === 'wfc-test-0102'; }).length === 1, [u1, u2, u3, u4]);
  var ROUTE = fs.readFileSync(path.join(root, 'src/app/api/work-feed/corrected/route.js'), 'utf8');
  check('41: the route never deletes, never touches any other table than its own + the users name + the audit row; SWC-safe (no arrow functions / template strings)',
    !/\.delete\(|\.upsert\(/.test(ROUTE) && (ROUTE.match(/db\.from\('([a-z_]+)'\)/g) || []).every(function (s) { return /users/.test(s); }) && !/=>|`/.test(ROUTE));

  await feedScreen();
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack); process.exit(1); });

// ════ 5. the feed screen (real WorkFeed.jsx under the in-memory hook driver) ════
async function feedScreen() {
  var srv = { calls: [], ready: false, claims: {}, bills: [], orderTasks: [], resolved: [], gate: null, synced: '2026-12-10T12:00:00.000Z', quotes: [] };
  var ownAll = {}; T.ORDER_FEED_KEYS.concat(['bill_validate', 'shipping_quotes_missing']).forEach(function (k) { ownAll[k] = { primary: 'u-max', backup: null }; });
  function answer(j) { return { status: 200, json: function () { return Promise.resolve(j); } }; }
  stub(path.join(root, 'src/lib/hub-fetch.js'), { hubFetch: function (url, opts) {
    if (url.indexOf('/api/work-feed/assignments') >= 0) { return Promise.resolve(answer({ ok: true, tasks: ownAll, names: {} })); }
    var b = JSON.parse(opts.body); srv.calls.push({ url: url, action: b.action, key: b.key, keys: b.keys, rid: b.request_id });
    if (url === '/api/work-feed/corrected') {
      if (b.action === 'claims') { var cl = {}; (b.keys || []).forEach(function (k) { if (srv.claims[k]) { cl[k] = srv.claims[k]; } }); return Promise.resolve(answer({ ok: true, ready: srv.ready, claims: srv.ready ? cl : {} })); }
      if (b.action === 'say' && srv.sayMode === 'lost') { return Promise.reject(new TypeError('Failed to fetch')); }
      if (b.action === 'say' && srv.sayMode === 'html') { return Promise.resolve({ status: 504, json: function () { return Promise.reject(new SyntaxError('Unexpected token <')); } }); }
      if (b.action === 'say' && srv.sayMode === 'unconfirmed') { return Promise.resolve({ status: 503, json: function () { return Promise.resolve({ ok: false, unconfirmed: true, error: '✓ Corrected was not confirmed — the Hub could not tell whether it was saved. Press ✓ Corrected again or ↻ Refresh to check.' }); } }); }
      if (b.action === 'say' && srv.sayMode === 'refused') { return Promise.resolve({ status: 403, json: function () { return Promise.resolve({ ok: false, error: 'Your switches do not show this work feed task, so it cannot be marked corrected.' }); } }); }
      if (b.action === 'say') { var c0 = { said_at: '2026-12-10T19:30:00.000Z', said_by: 'u-max', said_by_name: 'Max' }; srv.claims[b.key] = c0; return Promise.resolve(answer({ ok: true, claim: c0 })); }
      if (b.action === 'confirmed') { (b.keys || []).forEach(function (k) { delete srv.claims[k]; }); return Promise.resolve(answer({ ok: true, confirmed: (b.keys || []).length })); }
    }
    var j = url.endsWith('/order-monitor') ? { ok: true, source: 'nextrade-live', taskKeys: T.ORDER_FEED_KEYS.slice(), tasks: srv.orderTasks, resolved: srv.resolved.filter(function (k) { return (b.checks || []).indexOf(k) >= 0; }) }
      : url.endsWith('/shipping') ? { ok: true, source: 'nextrade-live', stale: srv.quotesStale === true, synced_at: srv.synced, tasks: srv.quotes }
      : url.indexOf('/bills') >= 0 ? { ok: true, bills: srv.bills } : { ok: true, packages: [], funding_open: [] };
    if (srv.gate && url.indexOf('/bills') >= 0) { var g = srv.gate; return g.promise.then(function () { return answer(j); }); }
    return Promise.resolve(answer(j));
  } });
  var opened = []; var events = [];
  global.window = { scrollY: 0, scrollTo: function () {}, dispatchEvent: function (e) { events.push(e); } };
  global.CustomEvent = function (type, o) { this.type = type; this.detail = o && o.detail; };
  var H = { states: [], effects: [], refs: [], idx: 0, dirty: false, pending: [] };
  var realUseState = React.useState, realUseEffect = React.useEffect, realUseRef = React.useRef;
  React.useState = function (init) { var i = H.idx++; if (!(i in H.states)) { H.states[i] = typeof init === 'function' ? init() : init; } return [H.states[i], function (v) { H.states[i] = typeof v === 'function' ? v(H.states[i]) : v; H.dirty = true; }]; };
  React.useEffect = function (fn, deps) { var i = H.idx++; var prev = H.effects[i]; var changed = !prev || !deps || deps.some(function (d, k) { return d !== prev.deps[k]; }); if (changed) { H.effects[i] = { deps: deps }; H.pending.push(fn); } };
  React.useRef = function (init) { var i = H.idx++; if (!(i in H.refs)) { H.refs[i] = { current: init }; } return H.refs[i]; };
  var WF = require(path.join(root, 'src/components/WorkFeed.jsx'));
  var props = { userProfile: { id: 'u-max', role: 'super_admin' }, isSuperAdmin: true, modulePerms: {}, invoices: [], invoicesStatus: null, backN: 0, onOpen: function (t, info) { opened.push(t); } };
  var out = null;
  function render() { H.idx = 0; H.pending = []; out = WF.WorkFeedView(props); var fx = H.pending; H.pending = []; fx.forEach(function (f) { f(); }); }
  async function flush() { render(); for (var i = 0; i < 40; i++) { await new Promise(function (r) { setImmediate(r); }); if (H.dirty) { H.dirty = false; render(); i = 0; } } }
  function findAll(n, pred, acc0) { acc0 = acc0 || []; if (!n || typeof n !== 'object') { return acc0; } if (Array.isArray(n)) { n.forEach(function (x) { findAll(x, pred, acc0); }); return acc0; } if (pred(n)) { acc0.push(n); } findAll(n.props && n.props.children, pred, acc0); return acc0; }
  function txt(n) { if (n === null || n === undefined || typeof n === 'boolean') { return ''; } if (typeof n === 'string' || typeof n === 'number') { return String(n); } if (Array.isArray(n)) { return n.map(txt).join(''); } return txt(n.props && n.props.children); }
  function byAttr(name, value) { return findAll(out, function (n) { return n.props && (value === undefined ? n.props[name] !== undefined : n.props[name] === value); }); }
  async function openAll() { findAll(out, function (n) { return n.type === 'button' && n.props['data-feed-group-toggle'] && n.props['aria-expanded'] === false; }).forEach(function (b) { b.props.onClick(); }); await flush(); }
  function row(key) { return byAttr('data-feed-item', key)[0]; }
  function buttonIn(n, label) { return findAll(n, function (x) { return x.type === 'button' && txt(x) === label; })[0]; }
  function refresh() { findAll(out, function (n) { return n.type === 'button' && /↻ Refresh/.test(txt(n)); })[0].props.onClick(); }
  function resolvedTile() { findAll(out, function (n) { return n.type === 'button' && /✓ Resolved/.test(txt(n)); })[0].props.onClick(); }
  function todoTile() { findAll(out, function (n) { return n.type === 'button' && /^To do/.test(txt(n)); })[0].props.onClick(); }

  var PAGE = 'https://nextradeindustries.com/admin/orders/edit-order/';
  var PAPER = 'order_paperwork:nextrade-live:12:1002-9148'; var NOINV = 'order_no_invoice:nextrade-live:13:1002-9149'; var SCAN = 'order_scan_stage:nextrade-live:14:1002-9150';
  srv.orderTasks = [
    { key: PAPER, title: 'Release 1002-9148', issue: 'Release 1002-9148 shipped with Warehouse paperwork still open.', steps: ['Press “Fix in Nextrade → Post Load Documentation ↗”.', 'In Post Load Documentation, fill in: KTC Report Sent.'], todo: 'x', stuck: false, paperworkReady: false,
      target: { kind: 'order', id: 12, source: 'nextrade-live', release: '1002-9148' }, fix: { kind: 'nextrade', href: PAGE + '12#post_loading_documentation_status_submission', section: 'post_loading_documentation', label: 'Post Load Documentation' } },
    { key: NOINV, title: 'Release 1002-9149', issue: 'Release 1002-9149 shipped and has a draft KTC invoice that has not been issued.', steps: ['Press “Open the invoice →”.', 'Open the existing draft and finish it.'], todo: 'x', stuck: false, paperworkReady: false,
      target: { kind: 'order', id: 13, source: 'nextrade-live', release: '1002-9149' }, fix: { kind: 'invoice', id: 'inv-7' } },
    { key: SCAN, title: 'Release 1002-9150', issue: 'Release 1002-9150 shows a completed scan-out.', steps: ['Press “Fix in Nextrade → Shipped ↗”.', 'Enter the shipped date.'], todo: 'x', stuck: true, paperworkReady: false,
      target: { kind: 'order', id: 14, source: 'nextrade-live', release: '1002-9150' }, fix: { kind: 'nextrade', href: PAGE + '14#shipped_status_submission', section: 'shipped', label: 'Shipped' } }];
  srv.bills = [{ id: 'b1', vendor_name: 'Example Trucking', bill_number: '5001', status: 'OPEN', record_status: 'active', validation_status: 'pending', created_at: '2026-11-20', due_date: '2026-12-30', total_amount: 500, open: 500 }];
  srv.quotes = [{ key: 'shipping_quotes_missing:nextrade-live:7', title: 'Release R7', issue: 'Release R7 is missing the shipping rate.', steps: ['Open the release.', 'Enter the rate.'], target: { kind: 'warehouse_quote', href: PAGE + '7' } }];
  srv.claims[SCAN] = { said_at: '2026-12-09T15:00:00.000Z', said_by: 'u-sam', said_by_name: 'Sam' }; // someone else said it earlier

  // before the SQL: no ✓ Corrected button, the super admin is told why
  await flush(); await openAll();
  check('42: before the SQL is run there is no ✓ Corrected button anywhere, and the super admin sees one line saying the database step is needed',
    byAttr('data-feed-corrected').length === 0 && byAttr('data-testid', 'feed-corrected-not-installed').length === 1 && /^✓ Corrected is not switched on yet/.test(txt(byAttr('data-testid', 'feed-corrected-not-installed')[0])) && byAttr('data-feed-item').length === 5, byAttr('data-feed-item').map(function (n) { return n.props['data-feed-item']; }));
  srv.ready = true; refresh(); await flush(); await openAll();
  var paper = row(PAPER);
  var fixA = findAll(paper, function (n) { return n.type === 'a' && n.props['data-feed-fix'] === PAPER; })[0];
  check('43: an order item has “Fix in Nextrade → Post Load Documentation ↗” going to that order’s page at that section, in a new tab',
    !!fixA && txt(fixA) === 'Fix in Nextrade → Post Load Documentation ↗' && fixA.props.href === PAGE + '12#post_loading_documentation_status_submission' && fixA.props.target === '_blank' && /noopener/.test(fixA.props.rel));
  var orep = buttonIn(paper, 'Order report →');
  check('44: next to it, the Hub’s Order report stays one click away (“Order report →”, plain outline); no second “Go resolve →” on that row', !!orep && !buttonIn(paper, 'Go resolve →') && orep.props.style.background === 'transparent');
  orep.props.onClick();
  check('45: “Order report →” still opens the Order report on that release (same jump as before)', opened.length === 1 && opened[0].kind === 'order' && opened[0].id === 12);
  var invBtn = buttonIn(row(NOINV), 'Open the invoice →');
  invBtn.props.onClick();
  check('46: an order with one draft invoice: “Open the invoice →” opens the invoice editor on it (Accounting → Invoices, editor asked for that id)',
    opened.length === 2 && opened[1].kind === 'acct' && opened[1].sub === 'invoices' && global.window.__ntOpenInvoiceEdit === 'inv-7' && events.some(function (e) { return e.type === 'nt-open-invoice-edit' && e.detail === 'inv-7'; }));
  check('47: other items keep their own button (a bill: “Go resolve →”; a Warehouse quote: “Open release ↗”)', !!buttonIn(row('bill_validate:b1'), 'Go resolve →') && findAll(row('shipping_quotes_missing:nextrade-live:7'), function (n) { return n.type === 'a' && /Open release/.test(txt(n)); }).length === 1);
  check('48: every item has a ✓ Corrected button once the database step is done', byAttr('data-feed-corrected').length === 5);
  var scanRow = row(SCAN); var mark = findAll(scanRow, function (n) { return n.props && n.props['data-feed-still-open'] === SCAN; })[0];
  check('49: an item someone said corrected earlier, which the Hub still sees: “STILL NOT FIXED · Said corrected 9 Dec, 10:00 AM by Sam — the Hub checked again and still sees the problem.”',
    !!mark && /^STILL NOT FIXEDSaid corrected 9 Dec, 10:00 AM by Sam — the Hub checked again and still sees the problem\.$/.test(txt(mark)), mark && txt(mark));

  // press ✓ Corrected on the bill; the Hub re-checks (held open here to see the in-between state)
  var resolveGate; srv.gate = { promise: new Promise(function (r) { resolveGate = r; }) };
  buttonIn(row('bill_validate:b1'), '✓ Corrected').props.onClick(); await flush();
  var say = srv.calls.filter(function (c) { return c.action === 'say'; });
  check('50: pressing ✓ Corrected sends who-said-it for that item with a one-time click id', say.length === 1 && say[0].key === 'bill_validate:b1' && /^wfc-[a-z0-9]+-[a-z0-9]+$/.test(say[0].rid), say);
  check('51: while the Hub checks again the item is out of the list and a line says so', !row('bill_validate:b1') && /Bill|5001/.test(txt(byAttr('data-testid', 'feed-corrected-notice')[0])) && /checking it again now/.test(txt(byAttr('data-testid', 'feed-corrected-notice')[0])));
  resolveGate(); srv.gate = null; await flush(); await openAll();
  var billMark = byAttr('data-feed-still-open', 'bill_validate:b1')[0];
  check('52: the Hub still sees the bill unvalidated → it comes back, marked STILL NOT FIXED · said corrected … by you; the line says so',
    !!row('bill_validate:b1') && !!billMark && /by you — the Hub checked again and still sees the problem/.test(txt(billMark)) && /still sees the problem/.test(txt(byAttr('data-testid', 'feed-corrected-notice')[0])));

  // the bill is validated; Refresh → gone → Resolved, confirmed
  srv.bills = []; refresh(); await flush();
  var conf = srv.calls.filter(function (c) { return c.action === 'confirmed'; });
  check('53: once the Hub no longer sees it, the Hub records it as confirmed (only that item)', conf.length === 1 && JSON.stringify(conf[0].keys) === '["bill_validate:b1"]', conf);
  resolvedTile(); await flush();
  var cnote = byAttr('data-feed-confirmed', 'bill_validate:b1')[0];
  check('54: Resolved shows it with “✓ Said corrected 10 Dec, 2:30 PM by you — the Hub checked again and confirmed it is fixed.”', !!cnote && txt(cnote) === '✓ Said corrected 10 Dec, 2:30 PM by you — the Hub checked again and confirmed it is fixed.', cnote && txt(cnote));
  todoTile(); await flush(); await openAll();

  // an order item: fixed in Nextrade, then ✓ Corrected → the warehouse check no longer shows it → Resolved
  srv.orderTasks = srv.orderTasks.filter(function (t) { return t.key !== PAPER; }); srv.resolved = [PAPER];
  buttonIn(row(PAPER), '✓ Corrected').props.onClick(); await flush();
  var conf2 = srv.calls.filter(function (c) { return c.action === 'confirmed'; });
  check('55: an order item said corrected after the fix in Nextrade: the warehouse re-check confirms it, it moves to Resolved', !row(PAPER) && conf2.length === 2 && JSON.stringify(conf2[1].keys) === JSON.stringify([PAPER])
    && /it is fixed\. It moved to ✓ Resolved\./.test(txt(byAttr('data-testid', 'feed-corrected-notice')[0])));

  // Warehouse quotes change only at the shipping sync: said corrected after the last sync → waits (not "still not fixed")
  buttonIn(row('shipping_quotes_missing:nextrade-live:7'), '✓ Corrected').props.onClick(); await flush(); await openAll();
  check('56: a Warehouse quote said corrected after the last shipping sync waits for the next sync (a line says so), not called “still not fixed”',
    !row('shipping_quotes_missing:nextrade-live:7') && /checks it at the next sync/.test(txt(byAttr('data-testid', 'feed-corrected-waiting')[0])) && byAttr('data-feed-still-open', 'shipping_quotes_missing:nextrade-live:7').length === 0);
  srv.synced = '2026-12-10T21:00:00.000Z'; refresh(); await flush(); await openAll();
  check('57: after the next sync, if the quote is still missing it comes back marked STILL NOT FIXED', !!row('shipping_quotes_missing:nextrade-live:7') && byAttr('data-feed-still-open', 'shipping_quotes_missing:nextrade-live:7').length === 1);
  srv.quotesStale = true; refresh(); await flush(); await openAll();
  var unv = byAttr('data-feed-unverified', 'shipping_quotes_missing:nextrade-live:7')[0];
  check('57b: the Warehouse quote list could not be refreshed (last good copy shown): the quote said corrected reads “NOT YET VERIFIED … the last refresh of this list failed”, not “STILL NOT FIXED”',
    !!unv && /^NOT YET VERIFIEDSaid corrected .* by you — the last refresh of this list failed, so the Hub has not checked it again yet\. Press ↻ Refresh in a moment\.$/.test(txt(unv)) && byAttr('data-feed-still-open', 'shipping_quotes_missing:nextrade-live:7').length === 0, unv && txt(unv));
  srv.quotesStale = false; refresh(); await flush(); await openAll();
  check('57c: once the list refreshes again and the quote is still missing, it is “STILL NOT FIXED” again', byAttr('data-feed-still-open', 'shipping_quotes_missing:nextrade-live:7').length === 1 && byAttr('data-feed-unverified').length === 0);
  // Codex 11 Dec 13:50 — a lost answer is “not confirmed”, never “nothing changed”; pressing again re-sends the SAME click id
  function notice() { return txt(byAttr('data-testid', 'feed-corrected-notice')[0]); }
  function saysFor(k) { return srv.calls.filter(function (c) { return c.action === 'say' && c.key === k; }); }
  var lostTexts = [];
  srv.sayMode = 'lost'; buttonIn(row(SCAN), '✓ Corrected').props.onClick(); await flush(); await openAll(); lostTexts.push(notice());
  srv.sayMode = 'html'; buttonIn(row(SCAN), '✓ Corrected').props.onClick(); await flush(); await openAll(); lostTexts.push(notice());
  srv.sayMode = 'unconfirmed'; buttonIn(row(SCAN), '✓ Corrected').props.onClick(); await flush(); await openAll(); lostTexts.push(notice());
  check('57d: no answer, an unreadable answer, or the server saying it could not tell → “not confirmed … Press ✓ Corrected again or ↻ Refresh to check”, never “Nothing changed”; the item and its button stay',
    lostTexts.length === 3 && lostTexts.every(function (t) { return t === 'Release 1002-9150: not confirmed — the Hub did not answer clearly, so it may or may not be saved. Press ✓ Corrected again or ↻ Refresh to check.'; })
    && !!row(SCAN) && !!buttonIn(row(SCAN), '✓ Corrected'), lostTexts);
  srv.sayMode = null; buttonIn(row(SCAN), '✓ Corrected').props.onClick(); await flush(); await openAll();
  var sc = saysFor(SCAN);
  check('57e: pressing again after a lost answer re-sends the same click id every time (the server saves it once)', sc.length === 4 && sc.every(function (c) { return c.rid === sc[0].rid; }) && /^wfc-/.test(sc[0].rid), sc.map(function (c) { return c.rid; }));
  srv.sayMode = 'refused'; buttonIn(row(NOINV), '✓ Corrected').props.onClick(); await flush(); await openAll(); var rtx = notice();
  srv.sayMode = null; buttonIn(row(NOINV), '✓ Corrected').props.onClick(); await flush(); var ni = saysFor(NOINV);
  check('57f: a clear refusal shows the server’s own words (no “not confirmed”, no “Nothing changed”), and the next press is a new click',
    rtx === 'Release 1002-9149: Your switches do not show this work feed task, so it cannot be marked corrected.' && ni.length === 2 && ni[0].rid !== ni[1].rid, [rtx, ni]);
  check('57g: “Nothing changed” is gone from the ✓ Corrected screen and route', !/Nothing changed/.test(fs.readFileSync(path.join(root, 'src/components/WorkFeed.jsx'), 'utf8')) && !/Nothing changed/.test(fs.readFileSync(path.join(root, 'src/app/api/work-feed/corrected/route.js'), 'utf8')));
  var WFsrc = fs.readFileSync(path.join(root, 'src/components/WorkFeed.jsx'), 'utf8');
  check('58: a team member’s feed (read-only view) never shows Fix / ✓ Corrected buttons', /\{!subject && x\.fix\?\.kind === 'nextrade'/.test(WFsrc) && /\{!subject && x\.fix\?\.kind === 'invoice'/.test(WFsrc) && /\{!subject && fx0\.ready === true && <button/.test(WFsrc));
  React.useState = realUseState; React.useEffect = realUseEffect; React.useRef = realUseRef;
}
