// Team activity report — Max 6 Dec 2026: "I should have ... the time you logged in and the time you log out ... an activity for each
// team member. And also any work they do on the NT warehouse should also show up in their activity under admin ... only anyone who's a
// manager can have access to the activity reports for the people under them, not for themselves, for the people under them."
// Server-only. SWC-safe: var + string concatenation.
//
// WHO MAY SEE WHOM (decided here, on the server, from the verified signed-in person — never from the browser):
//   • super admin → every active team member;
//   • anyone else → only the active people UNDER them in users.reports_to (direct and below, any depth), never themselves;
//   • a person with nobody under them is not a manager → refused.
// IN / OUT: user_sessions (written at Clock In on the sign-in page; logout_at at Log out = "manual", or when the Hub signs an idle
// person out = "auto_timeout"). A session with no sign-out shows the last moment the Hub saw them (last_seen / last_active), marked
// "no sign-out". Hours per day = the union of that day's sessions (two tabs open at once count once), each session capped at 16h;
// a session the Hub closed for idleness ends at the person's last activity, not at the moment the Hub noticed.
// WORK: what the Hub already records per person (audit_log, hub_audit_log, vendor_bill_events, customer_history, NT invoice/cost
// events, daily_log entries). Only WHAT was done and WHEN, never money figures or old/new values.
// NT WAREHOUSE: read from the warehouse's /api/hub-feed/activity address (same token and address rules as the other warehouse feeds),
// matched by the person's e-mail. That address does not exist on the warehouse yet — until Max approves that warehouse change the
// report says so plainly instead of showing nothing.
import { isActiveUser } from './active-users';
import { warehouseFeedConfig, feedIdentityProblem } from './warehouse-feed-config';

export var MAX_RANGE_DAYS = 31;
export var SESSION_CAP_MS = 16 * 60 * 60 * 1000;
var PER_SOURCE_LIMIT = 500;
var UUID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function low(x) { return String(x || '').toLowerCase(); }

// ids of the active people under viewerId (direct and below, any depth). Cycle-safe; never contains viewerId.
export function peopleUnder(users, viewerId) {
  var list = Array.isArray(users) ? users : [];
  var me = low(viewerId);
  var kids = {};
  list.forEach(function (u) { if (u && u.id && u.reports_to) { var k = low(u.reports_to); (kids[k] = kids[k] || []).push(u); } });
  var seen = {}; seen[me] = true;
  var out = [];
  var queue = [me];
  while (queue.length) {
    var cur = queue.shift();
    (kids[cur] || []).forEach(function (u) {
      var id = low(u.id);
      if (seen[id]) { return; }
      seen[id] = true;
      queue.push(id); // walk on through an inactive person too, so their own team stays under the manager
      if (isActiveUser(u)) { out.push(String(u.id)); }
    });
  }
  return out;
}

// → { ok: true, superAdmin } | { ok: false, status, error }
export function activityAccess(users, viewer, subjectId) {
  if (!viewer || !viewer.id || !isActiveUser(viewer)) { return { ok: false, status: 403, error: 'Your sign-in does not resolve to one active Hub user.' }; }
  var isSuper = viewer.role === 'super_admin';
  var under = isSuper ? null : peopleUnder(users, viewer.id);
  if (!isSuper && under.length === 0) { return { ok: false, status: 403, error: 'Activity reports are for managers only — nobody in the Hub reports to you.' }; }
  if (subjectId === undefined || subjectId === null || subjectId === '') { return { ok: true, superAdmin: isSuper }; }
  if (typeof subjectId !== 'string' || !UUID_RE.test(subjectId)) { return { ok: false, status: 404, error: 'That activity report is unavailable.' }; }
  if (!isSuper && low(subjectId) === low(viewer.id)) { return { ok: false, status: 403, error: 'A manager cannot open their own activity report — only the reports of the people under them.' }; }
  var person = (Array.isArray(users) ? users : []).find(function (u) { return u && low(u.id) === low(subjectId); });
  if (!person || !isActiveUser(person)) { return { ok: false, status: 404, error: 'That activity report is unavailable.' }; }
  if (!isSuper && under.map(low).indexOf(low(subjectId)) < 0) { return { ok: false, status: 403, error: 'That person is not under you, so their activity report is not shown to you.' }; }
  return { ok: true, superAdmin: isSuper };
}

// the people the viewer may pick (name order). Super admin: every active person, themselves included.
export function peopleForViewer(users, viewer) {
  var list = Array.isArray(users) ? users : [];
  var isSuper = viewer && viewer.role === 'super_admin';
  var allowed = {};
  if (isSuper) { list.forEach(function (u) { if (isActiveUser(u) && u.is_ai !== true) { allowed[low(u.id)] = true; } }); }
  else { peopleUnder(list, viewer && viewer.id).forEach(function (id) { allowed[low(id)] = true; }); }
  var byId = {}; list.forEach(function (u) { if (u && u.id) { byId[low(u.id)] = u; } });
  return list.filter(function (u) { return u && allowed[low(u.id)]; }).map(function (u) {
    var m = u.reports_to ? byId[low(u.reports_to)] : null;
    return { id: String(u.id), name: String(u.name || u.email || '').trim(), role: u.role || '', reports_to_name: m ? String(m.name || '').trim() : '' };
  }).sort(function (a, b) { return a.name.localeCompare(b.name); });
}

// from/to: 'YYYY-MM-DD' (New York days, as the rest of the Hub); defaults to the last 7 days. → { from, to } | { error }
export function cleanRange(from, to, todayIso) {
  var t = DATE_RE.test(String(to || '')) ? String(to) : String(todayIso || new Date().toISOString().substring(0, 10));
  var f = DATE_RE.test(String(from || '')) ? String(from) : null;
  if (!f) { var d = new Date(t + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 6); f = d.toISOString().substring(0, 10); }
  if (isNaN(Date.parse(f + 'T00:00:00Z')) || isNaN(Date.parse(t + 'T00:00:00Z'))) { return { error: 'The dates are not valid.' }; }
  if (f > t) { return { error: 'The start date is after the end date.' }; }
  var days = Math.round((Date.parse(t + 'T00:00:00Z') - Date.parse(f + 'T00:00:00Z')) / 86400000) + 1;
  if (days > MAX_RANGE_DAYS) { return { error: 'Pick ' + MAX_RANGE_DAYS + ' days or fewer at a time.' }; }
  return { from: f, to: t, days: days };
}

function ms(x) { var n = x ? Date.parse(x) : NaN; return isNaN(n) ? null : n; }

// user_sessions rows → per-day in/out. Pure.
export function workdays(sessions) {
  var byDay = {};
  (Array.isArray(sessions) ? sessions : []).forEach(function (s) {
    if (!s) { return; }
    var inMs = ms(s.login_at);
    if (inMs === null) { return; }
    var day = DATE_RE.test(String(s.date || '')) ? String(s.date) : new Date(inMs).toISOString().substring(0, 10);
    var outMs = ms(s.logout_at);
    var kind = 'signed_out';
    if (outMs !== null) { kind = s.logout_reason === 'auto_timeout' ? 'timed_out' : 'signed_out'; }
    else {
      var seen = Math.max(ms(s.last_active) || 0, ms(s.last_seen) || 0);
      outMs = seen > inMs ? seen : null;
      kind = 'no_sign_out';
    }
    var capped = false;
    var endMs = outMs === null ? inMs : outMs;
    // signed out by the Hub for being idle: the idle stretch is not work — hours end at their last activity (when it is inside the session)
    var lastAct = ms(s.last_active);
    var idleFrom = null;
    if (kind === 'timed_out' && lastAct !== null && lastAct > inMs && lastAct < endMs) { endMs = lastAct; idleFrom = new Date(lastAct).toISOString(); }
    if (endMs < inMs) { endMs = inMs; }
    if (endMs - inMs > SESSION_CAP_MS) { endMs = inMs + SESSION_CAP_MS; capped = true; }
    (byDay[day] = byDay[day] || []).push({ id: s.id || null, in_at: new Date(inMs).toISOString(), out_at: outMs === null ? null : new Date(outMs).toISOString(),
      out_kind: kind, idle_from: idleFrom, capped: capped, minutes: Math.round((endMs - inMs) / 60000), _s: inMs, _e: endMs });
  });
  return Object.keys(byDay).sort().reverse().map(function (day) {
    var list = byDay[day].sort(function (a, b) { return a._s - b._s; });
    var total = 0; var curS = null; var curE = null;
    list.forEach(function (x) {
      if (curS === null) { curS = x._s; curE = x._e; return; }
      if (x._s <= curE) { if (x._e > curE) { curE = x._e; } return; }
      total += curE - curS; curS = x._s; curE = x._e;
    });
    if (curS !== null) { total += curE - curS; }
    var lastOut = null; var lastKind = null;
    list.forEach(function (x) { var e = x.out_at ? Date.parse(x.out_at) : null; if (e !== null && (lastOut === null || e > lastOut)) { lastOut = e; lastKind = x.out_kind; } });
    return { date: day, first_in: list[0].in_at, last_out: lastOut === null ? null : new Date(lastOut).toISOString(), last_out_kind: lastKind,
      minutes: Math.round(total / 60000), sessions: list.map(function (x) { return { id: x.id, in_at: x.in_at, out_at: x.out_at, out_kind: x.out_kind, idle_from: x.idle_from, capped: x.capped, minutes: x.minutes }; }) };
  });
}

// ---- Hub actions -------------------------------------------------------------------------------------------------------------
var NAME_FIELDS = ['ticket_number', 'invoice_number', 'proforma_number', 'bill_number', 'quote_number', 'release_number', 'reference_number', 'product_code', 'customer_name', 'title', 'name',
  'order_number', 'check_number', 'account_name', 'recipient_name', 'bank_name', 'currency', 'description']; // audit coverage (Max 9 Dec): names of the newly covered tables
var PRIVATE_TABLE_RE = /payroll|salary|salaries|advance|password|token|secret/i;
var TABLE_WORDS = {
  tickets: 'ticket', ticket_comments: 'ticket comment', accounting_invoices: 'invoice', accounting_invoice_items: 'invoice line', invoices: 'invoice',
  invoice_items: 'invoice line', accounting_proformas: 'proforma', accounting_proforma_items: 'proforma line', inventory_stock_receipts: 'stock receipt',
  inventory_shipment_headers: 'shipment', inventory_products: 'product', customers: 'customer', accounting_customers: 'customer', calendar_events: 'calendar event',
  treasury: 'treasury entry', shipping_rates: 'shipping rate', open_account_entries: 'open-account entry', open_accounts: 'open account', follow_ups: 'follow-up',
  client_notes: 'client note', daily_log: 'daily log entry', egypt_bank_transactions: 'Egypt bank line',
  // audit coverage (Max 9 Dec 2026): the tables that now leave an audit line (screens + the trigger SQL waiting for Max's yes)
  egypt_bank_accounts: 'Egypt bank account', egypt_bank_rules: 'Egypt bank rule', checks: 'check', expense_rules: 'category rule', fx_rates: 'FX rate',
  warehouse_advances: 'warehouse advance', warehouse_expenses: 'warehouse expense', warehouse_buckets: 'warehouse bucket', warehouse_bucket_entries: 'warehouse bucket entry',
  open_account_invoices: 'open-account invoice', open_account_invoice_items: 'open-account invoice line', purchase_orders: 'purchase order', purchase_order_items: 'purchase order line',
  customs_clearances: 'customs clearance', customs_rates: 'customs rate', customs_settings: 'customs settings', categories: 'category', business_entities: 'business entity',
  inv_adjustments: 'stock adjustment', inv_movements: 'stock movement', inv_shipments: 'Egypt stock shipment', inv_shipment_skus: 'Egypt stock shipment line', inv_fx_rates: 'stock FX rate',
  nexpac_expected_shipments: 'NexPac expected shipment', nexpac_expected_lines: 'NexPac expected line', inventory_list_rules: 'inventory list rule',
  contact_log: 'contact log entry', customer_quotes: 'customer quote', quote_companies: 'quote company', vendor_contacts: 'vendor contact', meeting_notes: 'meeting note', attachments: 'attachment',
  users: 'team member settings', module_permissions: 'permission', team_profiles: 'team profile', notification_prefs: 'notification settings', company_profile: 'company profile'
};
function short(x, n) { var s = String(x === null || x === undefined ? '' : x).replace(/\s+/g, ' ').trim(); return s.length > n ? s.substring(0, n - 1) + '…' : s; }
function nameFrom(obj) {
  if (!obj || typeof obj !== 'object') { return ''; }
  for (var i = 0; i < NAME_FIELDS.length; i++) { var v = obj[NAME_FIELDS[i]]; if (typeof v === 'string' || typeof v === 'number') { var s = short(v, 60); if (s && s !== '***' && s !== '[hidden]') { return s; } } } // a masked money / secret value is never a name
  return '';
}
function verb(a) {
  var x = low(a);
  if (x === 'insert' || x === 'create' || x === 'created') { return 'Added'; }
  if (x === 'update' || x === 'updated' || x === 'edit') { return 'Changed'; }
  if (x === 'delete' || x === 'deleted') { return 'Removed'; }
  return x ? x.charAt(0).toUpperCase() + x.substring(1).replace(/_/g, ' ') : 'Did';
}
function words(x) { return String(x || '').replace(/_/g, ' ').trim(); }

// one row of each source → { at, source, text }. Pure. Returns null for rows that must not be shown.
export function hubEvent(source, row, opts) {
  if (!row) { return null; }
  var superAdmin = !!(opts && opts.superAdmin);
  if (source === 'audit_log') {
    if (!superAdmin && PRIVATE_TABLE_RE.test(String(row.table_name || ''))) { return null; }
    var what = TABLE_WORDS[row.table_name] || words(row.table_name);
    var nm = nameFrom(row.new_values) || nameFrom(row.old_values);
    return { at: row.created_at, source: 'Hub', area: what, text: verb(row.action) + ' ' + what + (nm ? ' — ' + nm : '') };
  }
  if (source === 'hub_audit_log') {
    if (!superAdmin && PRIVATE_TABLE_RE.test(String(row.entity || '') + ' ' + String(row.action || ''))) { return null; }
    // audit coverage (Max 9 Dec): downloads / exports / prints → "Downloaded bills.csv (bills)" / "Printed (invoices)"
    if (row.action === 'downloaded' || row.action === 'printed') {
      return { at: row.at || row.created_at, source: 'Hub', area: words(row.entity), text: short((row.action === 'downloaded' ? 'Downloaded ' + (row.entity_id ? short(row.entity_id, 80) : 'a file') : 'Printed') + (row.entity ? ' (' + words(row.entity) + ')' : ''), 160) };
    }
    return { at: row.at || row.created_at, source: 'Hub', area: words(row.entity), text: short(words(row.action) + (row.entity ? ' · ' + words(row.entity) : '') + (row.entity_id ? ' ' + short(row.entity_id, 40) : ''), 160) };
  }
  if (source === 'vendor_bill_events') {
    var bl = opts && opts.bills && row.bill_id ? opts.bills[row.bill_id] : null; // which bill (Max 9 Dec: "did she validate any bills?")
    return { at: row.created_at, source: 'Hub', area: 'bill', text: 'Bill — ' + words(row.kind) + (bl ? ' — ' + short([bl.vendor_name, bl.bill_number].filter(Boolean).join(' '), 80) : '') };
  }
  if (source === 'customer_history') {
    return { at: row.changed_at, source: 'Hub', area: 'customer', text: verb(row.action) + ' customer' + (row.customer_name ? ' — ' + short(row.customer_name, 60) : '') };
  }
  if (source === 'nextrade_sales_invoice_events') {
    return { at: row.created_at, source: 'Hub', area: 'NexTrade invoice', text: 'NexTrade invoice — ' + words(row.action || 'changed') };
  }
  if (source === 'nextrade_cost_mapping_events') {
    return { at: row.created_at, source: 'Hub', area: 'NexTrade cost', text: 'NexTrade cost mapping' + (row.product_code ? ' — ' + short(row.product_code, 40) : '') };
  }
  if (source === 'daily_log') {
    if (low(row.log_category) === 'login') { return null; } // sign-ins are already the IN column
    if (!superAdmin && PRIVATE_TABLE_RE.test(String(row.log_category || ''))) { return null; }
    return { at: row.created_at, source: 'Hub', area: words(row.log_category || 'log'), text: short(row.entry_text, 200) };
  }
  return null;
}

// which table → which column names the person, which column is the time
export var HUB_SOURCES = [
  { table: 'audit_log', who: 'changed_by', at: 'created_at', cols: 'id, table_name, action, changed_by, created_at, new_values, old_values' },
  { table: 'hub_audit_log', who: 'actor_id', at: 'at', cols: 'id, at, created_at, actor_id, action, entity, entity_id' },
  { table: 'vendor_bill_events', who: 'actor_id', at: 'created_at', cols: 'id, bill_id, kind, actor_id, created_at' },
  { table: 'customer_history', who: 'changed_by', at: 'changed_at', cols: 'id, customer_name, action, changed_by, changed_at' },
  { table: 'nextrade_sales_invoice_events', who: 'actor_id', at: 'created_at', cols: 'id, action, actor_id, created_at' },
  { table: 'nextrade_cost_mapping_events', who: 'actor_id', at: 'created_at', cols: 'id, product_code, actor_id, created_at' },
  { table: 'daily_log', who: 'user_id', at: 'created_at', cols: 'id, user_id, log_category, entry_text, created_at' },
];

// the UTC window that covers the New York days from..to (padded a day each side, then trimmed by day below)
export function utcWindow(range) {
  var a = new Date(range.from + 'T00:00:00Z'); a.setUTCDate(a.getUTCDate() - 1);
  var b = new Date(range.to + 'T00:00:00Z'); b.setUTCDate(b.getUTCDate() + 2);
  return { from: a.toISOString(), to: b.toISOString() };
}
var NY_DAY = null;
export function nyDay(iso) {
  var t = ms(iso); if (t === null) { return null; }
  try {
    if (!NY_DAY) { NY_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }); }
    return NY_DAY.format(new Date(t));
  } catch (e) { return new Date(t).toISOString().substring(0, 10); }
}

// read every Hub source for one person. Each source is read on its own: one failing source is reported, never hides the others.
export async function loadHubActions(db, personId, range, opts) {
  var win = utcWindow(range);
  var events = []; var problems = []; var truncated = [];
  var billRows = []; // vendor_bill_events rows: named by their bill (vendor + bill number) after the reads
  await Promise.all(HUB_SOURCES.map(async function (src) {
    try {
      var res = await db.from(src.table).select(src.cols).eq(src.who, personId).gte(src.at, win.from).lt(src.at, win.to).order(src.at, { ascending: false }).limit(PER_SOURCE_LIMIT);
      if (res && res.error) { problems.push(src.table + ': ' + (res.error.message || 'could not be read')); return; }
      var rows = (res && res.data) || [];
      if (rows.length >= PER_SOURCE_LIMIT) { truncated.push(src.table); }
      if (src.table === 'vendor_bill_events') { billRows = rows; return; }
      rows.forEach(function (r) { var ev = hubEvent(src.table, r, opts); if (ev && ev.at) { events.push(ev); } });
    } catch (e) { problems.push(src.table + ': ' + ((e && e.message) || 'could not be read')); }
  }));
  if (billRows.length) {
    var bills = {}; var ids = [];
    billRows.forEach(function (r) { if (r.bill_id && ids.indexOf(r.bill_id) < 0) { ids.push(r.bill_id); } });
    try { // a failed name look-up only leaves the bill unnamed — the event is still shown
      var bRes = ids.length ? await db.from('vendor_bills').select('id, vendor_name, bill_number').in('id', ids.slice(0, 500)) : null;
      ((bRes && !bRes.error && bRes.data) || []).forEach(function (b) { bills[b.id] = b; });
    } catch (eB) { /* unnamed */ }
    var bOpts = Object.assign({}, opts || {}, { bills: bills });
    billRows.forEach(function (r) { var ev = hubEvent('vendor_bill_events', r, bOpts); if (ev && ev.at) { events.push(ev); } });
  }
  events = events.filter(function (e) { var d = nyDay(e.at); return d && d >= range.from && d <= range.to; });
  return { events: events, problems: problems, truncated: truncated };
}

// ---- NT warehouse ----------------------------------------------------------------------------------------------------------
// …/api/hub-feed/shipping (or …/api/hub-feed) → …/api/hub-feed/activity
export function warehouseActivityUrl(feedUrl) {
  var u = new URL(feedUrl); u.search = ''; u.hash = '';
  u.pathname = u.pathname.replace(/\/+$/, '').replace(/\/(shipping|grade-flow|receipts|activity)$/, '') + '/activity';
  return u.toString();
}

// the warehouse's answer → events. Pure. Expected shape (proposed, not built on the warehouse yet):
//   { ok: true, source: 'nextrade-live', user: { email, name } | null, events: [{ at, module, action, ref, detail }], truncated: bool }
export function normaliseWarehouseActivity(ans, cfg, email) {
  var idp = feedIdentityProblem(ans, cfg);
  if (idp) { return { ok: false, error: idp }; }
  if (!ans || ans.ok !== true || !Array.isArray(ans.events)) { return { ok: false, error: 'The warehouse answered, but not in the expected shape for activity.' }; }
  if (ans.user && ans.user.email && low(ans.user.email).trim() !== low(email).trim()) { return { ok: false, error: 'The warehouse answered for a different person — refused.' }; }
  var out = [];
  ans.events.forEach(function (e) {
    if (!e || ms(e.at) === null) { return; }
    var text = short([words(e.module), words(e.action)].filter(Boolean).join(' — ') + (e.ref ? ' · ' + short(e.ref, 60) : '') + (e.detail ? ' (' + short(e.detail, 100) + ')' : ''), 220);
    out.push({ at: new Date(ms(e.at)).toISOString(), source: 'NT warehouse', area: words(e.module) || 'warehouse', text: text || 'Warehouse action' });
  });
  return { ok: true, events: out, matched: !!ans.user, truncated: ans.truncated === true, site: cfg.host };
}

// never throws. → { ok, events, … } | { ok: false, not_installed?, error }
export async function fetchWarehouseActivity(env, email, range, fetchImpl) {
  var cfg = warehouseFeedConfig(env);
  if (cfg.error) { return { ok: false, error: cfg.error }; }
  if (!email) { return { ok: false, error: 'This person has no e-mail in the Hub, so their warehouse account cannot be matched.' }; }
  var url; try { url = new URL(warehouseActivityUrl(cfg.url)); } catch (eU) { return { ok: false, error: 'The warehouse address is not usable.' }; }
  url.searchParams.set('email', String(email).trim().toLowerCase());
  url.searchParams.set('from', range.from);
  url.searchParams.set('to', range.to);
  var f = fetchImpl || fetch; var ans;
  try {
    var ctl = new AbortController(); var tm = setTimeout(function () { ctl.abort(); }, 15000);
    var res = await f(url.toString(), { headers: { 'X-Hub-Feed-Token': cfg.token, 'Accept': 'application/json' }, signal: ctl.signal, cache: 'no-store', redirect: 'error' });
    clearTimeout(tm);
    if (res.status === 404) { return { ok: false, not_installed: true, error: 'The NT warehouse does not send who-did-what to the Hub yet. It needs one new read-only warehouse address (/api/hub-feed/activity), which is a warehouse change only Max can approve.' }; }
    if (!res.ok) { return { ok: false, error: 'The warehouse answered HTTP ' + res.status + (res.status === 401 ? ' (the token was refused)' : '') + '.' }; }
    ans = await res.json();
  } catch (eF) { return { ok: false, error: 'Could not reach the warehouse (' + ((eF && eF.name === 'AbortError') ? 'no answer within 15 seconds' : 'network error') + ').' }; }
  var n = normaliseWarehouseActivity(ans, cfg, email);
  if (n.ok) { n.events = n.events.filter(function (e) { var d = nyDay(e.at); return d && d >= range.from && d <= range.to; }); }
  return n;
}

// newest first, sign-ins and sign-outs woven in so the day reads as one line
export function timeline(days, hubEvents, whEvents) {
  var all = [];
  (days || []).forEach(function (d) {
    d.sessions.forEach(function (s) {
      all.push({ at: s.in_at, source: 'Clock', area: 'in', text: 'Clocked in (signed in)' });
      if (s.out_at) { all.push({ at: s.out_at, source: 'Clock', area: 'out', text: s.out_kind === 'signed_out' ? 'Signed out' : s.out_kind === 'timed_out' ? 'Signed out by the Hub (idle)' : 'Last seen — no sign-out' }); }
    });
  });
  (hubEvents || []).forEach(function (e) { all.push(e); });
  (whEvents || []).forEach(function (e) { all.push(e); });
  return all.sort(function (a, b) { return (ms(b.at) || 0) - (ms(a.at) || 0); });
}
