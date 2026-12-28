// A small made-up Hub for the tests of the calendar: a database in memory, the REAL server code behind the doors of the calendar, and a stand-in for
// the browser, so that a test can draw and work the real screens. Invented people, orders and numbers only. No network, no live data.
var path = require('path');
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..', '..');
var RealDate = Date; var clock = { t: RealDate.parse('2026-12-28T15:00:00Z') }; // Monday, 10 AM New York, 5 PM Cairo
function lib(rel) { return require(path.join(ROOT, rel)); }
function put(rel, exports) { var p = path.join(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports: exports }; }
var u = function (c) { return [8, 4, 4, 4, 12].map(function (l, i) { return (i === 2 ? '4' : i === 3 ? '8' : c) + c.repeat(l - 1); }).join('-'); };
var P = { DANA: u('a'), SAM: u('b'), LEE: u('c'), KIM: u('d'), LEFT: u('e'), BOOKS: u('f'), MAYA: u('1'), OWNER: u('2'), CUST: u('9') };
var PEOPLE = [[P.DANA, 'sales', 'Dana', true], [P.SAM, 'sales', 'Sam', true], [P.LEE, 'sales', 'Lee', true], [P.KIM, 'sales', 'Kim', true], [P.LEFT, 'sales', 'Robin', false], [P.BOOKS, 'accountant', 'Books', true], [P.MAYA, 'admin', 'Maya', true], [P.OWNER, 'super_admin', 'Morgan', true]];

// o.links = false: before sql/calendar-links.sql was run
function makeDb(o) {
  var db = { links: !(o && o.links === false), failOn: {}, writes: [], n: 0, rpcs: [], t: { calendar_events: [], calendar_person: [], calendar_hours: [], attendance_calendar_30: [], module_permissions: [], tickets: [], meeting_notes: [], hub_note_tickets: [], audit_log: [], scheduled_reminders: [], daily_log: [], follow_ups: [],
    customers: [{ id: P.CUST, name: 'Blue Pools' }], pl_warehouse_settings: [{ key: 'active_source', value: 'one' }], pl_warehouse_shipping: [], inventory_shipment_headers: [], users: PEOPLE.map(function (x) { return { id: x[0], role: x[1], name: x[2], active: x[3], email: x[2].toLowerCase() + '@example.com' }; }) } };
  var DEF = { calendar_events: { completed: false, status: 'scheduled', attendees: [], declined_by: [], decline_reasons: {}, all_day: false, notes_count: 0, is_series_master: false, recurrence_interval: 1, accepted_by: null, other_times: null, not_held_reason: null, length_min: null }, calendar_person: { us_orders: false, egypt_orders: false, lang: null, link_hash: null, link_made_at: null, link_read_at: null, link_hour: null, link_reads: 0 } };
  var fault = function (table, q) {
    if (!db.links && table === 'calendar_person') { return { code: 'PGRST205', message: 'not in the schema cache' }; }
    if (!db.links && table === 'calendar_events' && (/phone_uid/.test(q.c || '') || (q.p && [].concat(q.p).some(function (r) { return 'phone_uid' in r; })))) { return { code: 'PGRST204', message: 'no such column' }; }
    return db.failOn[table + ':' + q.op] || db.failOn[table] ? { message: 'pretend fault' } : null;
  };
  db.from = function (table) {
    var q = { op: 'select', f: [], ord: [], lim: 1000, from: 0 }; var has = function (r, c) { return r[c] === undefined ? null : r[c]; };
    var run = function () {
      var bad = fault(table, q); if (bad) { return { data: null, error: bad }; } var all = db.t[table] || (db.t[table] = []); var hit = function (r) { return q.f.every(function (g) { return g(r); }); }; var out = [];
      if (q.op === 'select') { out = all.filter(hit); q.ord.slice().reverse().forEach(function (x) { out.sort(function (a, b) { return (a[x[0]] < b[x[0]] ? -1 : a[x[0]] > b[x[0]] ? 1 : 0) * (x[1] ? 1 : -1); }); }); out = out.slice(q.from, q.from + q.lim); }
      else {
        db.writes.push([table, q.op, q.p]); var before = JSON.stringify(all);
        if (q.op === 'update') { all.filter(hit).forEach(function (r) { Object.assign(r, q.p); out.push(r); }); }
        else { [].concat(q.p).forEach(function (p) { var k = q.o && q.o.onConflict; var old = k ? all.filter(function (r) { return k.split(',').every(function (c) { return String(r[c]) === String(p[c]); }); })[0] : null; if (old) { Object.assign(old, p); out.push(old); } else { var n = Object.assign({ id: '88888888-8888-4888-8888-' + ('000000000000' + (++db.n)).slice(-12) }, DEF[table] || {}, p); if (table === 'calendar_events') { if (!db.links) { delete n.phone_uid; } else if (n.phone_uid === undefined) { n.phone_uid = null; } } all.push(n); out.push(n); } }); }
      }
      if (q.op !== 'select' && table === 'calendar_events') { var days = {}; if (all.some(function (r) { var k = r.series_id && r.series_id + '|' + r.event_date; if (k && days[k]) { return true; } days[k] = true; return false; })) { db.t[table] = JSON.parse(before); return { data: null, error: { code: '23505', message: 'a day stands only once in a repeating entry' } }; } } // the rule of the live table, for the whole statement
      var copy = JSON.parse(JSON.stringify(out)); return { data: q.one ? copy[0] || null : copy, error: null };
    };
    var f = function (g) { q.f.push(g); return api; };
    var api = { then: function (a, b) { return Promise.resolve().then(run).then(a, b); }, select: function (c) { if (q.op === 'select') { q.c = c; } return api; }, order: function (c, x) { q.ord.push([c, !x || x.ascending !== false]); return api; }, limit: function (n) { q.lim = Math.min(n, 1000); return api; }, range: function (a, b) { q.from = a; q.lim = Math.min(b - a + 1, 1000); return api; }, single: function () { q.one = true; return api; }, maybeSingle: function () { q.one = true; return api; },
      insert: function (p) { q.op = 'insert'; q.p = p; return api; }, update: function (p) { q.op = 'update'; q.p = p; return api; }, upsert: function (p, x) { q.op = 'upsert'; q.p = p; q.o = x; return api; }, not: function () { return api; }, neq: function (c, v) { return f(function (r) { return has(r, c) !== v; }); },
      eq: function (c, v) { return f(function (r) { return String(has(r, c)) === String(v); }); }, is: function (c, v) { return f(function (r) { return has(r, c) === v; }); }, in: function (c, v) { return f(function (r) { return v.map(String).indexOf(String(has(r, c))) !== -1; }); }, gte: function (c, v) { return f(function (r) { return has(r, c) !== null && r[c] >= v; }); }, lte: function (c, v) { return f(function (r) { return has(r, c) !== null && r[c] <= v; }); }, gt: function (c, v) { return f(function (r) { return has(r, c) !== null && r[c] > v; }); }, lt: function (c, v) { return f(function (r) { return has(r, c) !== null && r[c] < v; }); },
      or: function (s) { var parts = s.split(/,(?![^{]*\})/).map(function (x) { var m = x.match(/^(\w+)\.(eq|cs)\.\{?([^}]*)\}?$/); if (!m) { throw new Error('or: ' + x); } return m; }); return f(function (r) { return parts.some(function (m) { return m[2] === 'eq' ? r[m[1]] === m[3] : (r[m[1]] || []).indexOf(m[3]) !== -1; }); }); } };
    return api;
  };
  // the function of the script, in memory (the script itself is tested on Postgres)
  db.rpc = function (name, a) {
    db.rpcs.push([name, a]); if (db.failOn['rpc:' + name]) { return Promise.resolve({ data: null, error: { message: 'pretend fault' } }); }
    if (name === 'calendar_answer') { // sql/calendar-results.sql
      var p = a.p_person; var no = function (l) { return (l || []).filter(function (x) { return x !== p; }); }; var hit = db.t.calendar_events.filter(function (e) { return a.p_ids.indexOf(e.id) !== -1 && !e.cancelled_at; });
      hit.forEach(function (e) { e.accepted_by = no(e.accepted_by).concat(a.p_answer === 'yes' ? [p] : []); e.declined_by = no(e.declined_by).concat(a.p_answer === 'no' ? [p] : []); e.decline_reasons = Object.assign({}, e.decline_reasons); delete e.decline_reasons[p]; if (a.p_answer === 'no' && a.p_reason) { e.decline_reasons[p] = a.p_reason; } e.other_times = Object.assign({}, e.other_times); delete e.other_times[p]; if (a.p_answer === 'time') { e.other_times[p] = a.p_time; } });
      return Promise.resolve({ data: JSON.parse(JSON.stringify(hit)), error: null });
    }
    if (name === 'hub_ticket_from_note') { var t = { id: '66666666-6666-4666-8666-' + ('000000000000' + (++db.n)).slice(-12), ticket_number: 'TKT-0041', assigned_to: a.p_who, created_by: a.p_me, status: 'New', title: a.p_title }; db.t.tickets.push(t); db.t.hub_note_tickets.push({ id: db.n, event_id: a.p_event, note_id: a.p_note, ticket_id: t.id, ticket_number: t.ticket_number, made_by: a.p_me, made_at: new RealDate(clock.t).toISOString(), send_key: a.p_key }); return Promise.resolve({ data: [{ ticket_id: t.id, ticket_number: t.ticket_number, made: true }], error: null }); }
    if (name !== 'calendar_link_read' || !db.links) { return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'no function' } }); }
    var r = db.t.calendar_person.filter(function (x) { return x.link_hash === a.p_hash; })[0]; if (!r) { return Promise.resolve({ data: [], error: null }); }
    var h = new RealDate(clock.t).toISOString().slice(0, 13); r.link_reads = r.link_hour === h ? r.link_reads + 1 : 1; r.link_hour = h; var fine = r.link_reads <= a.p_most; if (fine) { r.link_read_at = new RealDate(clock.t).toISOString(); } return Promise.resolve({ data: [{ person_id: r.person_id, fine: fine }], error: null });
  };
  return db;
}
var N = 0;
function entry(db, o) {
  var e = Object.assign({ id: '77777777-7777-4777-8777-' + ('000000000000' + (++N)).slice(-12), title: 'Loading plan', event_date: '2026-12-30', event_time: '10:00:00', time_zone: 'America/New_York', event_type: 'meeting', all_day: false, recurring: 'none', recurrence_interval: 1, recurring_end: null, series_id: null, is_series_master: false, original_event_date: null,
    assigned_to: P.DANA, created_by: P.DANA, attendees: [P.DANA, P.SAM], declined_by: [], accepted_by: [], decline_reasons: {}, other_times: null, not_held_reason: null, length_min: null, status: 'scheduled', event_status: null, cancelled_at: null, cancelled_by: null, cancellation_reason: null, completed: false, customer_id: null, location: null, join_link: null, description: null, notes_count: 0, created_at: '2026-12-20T15:00:00Z', updated_at: '2026-12-20T15:00:00Z' }, db.links ? { phone_uid: null } : {}, o);
  db.t.calendar_events.push(e); return e;
}
function series(db, first, pattern, last, o) { var REC = lib('src/lib/recurrence.js'); var id = '55555555-5555-4555-8555-' + ('000000000000' + (++N)).slice(-12); var out = []; for (var k = 0; k < 400; k++) { var d = REC.nthOccurrence(first, pattern, (o || {}).recurrence_interval || 1, k); if (d > last) { break; } out.push(entry(db, Object.assign({ series_id: id, recurring: pattern, is_series_master: k === 0, event_date: d }, o))); } return out; }

// What a person may open: the REAL reader of the switches over this table. allow(db, person, 'Inventory', true | false)
function allow(db, id, name, on) { db.t.module_permissions = (db.t.module_permissions || []).filter(function (r) { return !(r.user_id === id && r.module_name === name); }).concat([{ user_id: id, module_name: name, has_access: on }]); }
function permissions(db, id) { return lib('src/lib/server-permissions.js').loadUserPermissions(db, id); }

// The browser: only what the calendar asks of it. The clock stands still.
var told = [], doors = []; var kept = {}; var heard = {}; var now = { db: null, me: null };
function browser(width) {
  var D = function () { var a = Array.prototype.slice.call(arguments); return this instanceof D ? Reflect.construct(RealDate, a.length ? a : [clock.t], new.target || D) : new RealDate(clock.t).toString(); };
  D.prototype = Object.create(RealDate.prototype); D.prototype.constructor = D; D.now = function () { return clock.t; }; D.parse = RealDate.parse; D.UTC = RealDate.UTC; global.Date = D;
  global.window = { innerWidth: width || 1280, innerHeight: 800, scrollY: 0, location: { origin: 'https://hub.example', href: 'https://hub.example/', search: '' }, localStorage: { getItem: function (k) { return k in kept ? kept[k] : null; }, setItem: function (k, v) { kept[k] = String(v); }, removeItem: function (k) { delete kept[k]; } },
    addEventListener: function (n, f) { (heard[n] = heard[n] || []).push(f); }, removeEventListener: function (n, f) { heard[n] = (heard[n] || []).filter(function (x) { return x !== f; }); }, dispatchEvent: function (e) { (heard[e.type] || []).slice().forEach(function (f) { f(e); }); return true; }, scrollTo: function () {}, matchMedia: function () { return { matches: false, addEventListener: function () {}, removeEventListener: function () {} }; }, setTimeout: setTimeout, clearTimeout: clearTimeout, confirm: function () { return true; }, open: function () {} };
  global.document = { hidden: false, visibilityState: 'visible', activeElement: null, body: { style: {}, nodeType: 1 }, documentElement: { style: {}, clientWidth: width || 1280 }, addEventListener: function () {}, removeEventListener: function () {}, querySelector: function () { return null; }, querySelectorAll: function () { return []; }, getElementById: function () { return null; } }; global.window.document = global.document;
  global.localStorage = global.window.localStorage; global.CustomEvent = function (n, o) { this.type = n; this.detail = o && o.detail; }; global.alert = function (w) { told.push('alert: ' + w); }; global.window.alert = global.alert; global.confirm = function (w) { told.push('confirm: ' + w); return true; }; global.window.confirm = global.confirm;
}
function stubs() {
  var from = function (t) { return now.db.from(t); };
  put('src/lib/supabase.js', { supabase: { from: from, rpc: function (a, b) { return now.db.rpc(a, b); }, auth: { getSession: function () { return Promise.resolve({ data: {} }); } }, channel: function () { return { on: function () { return this; }, subscribe: function () { return this; } }; }, removeChannel: function () {} }, dbInsert: function (t, r) { return from(t).insert(r); }, dbUpdate: function (t, id, p) { return from(t).update(p).eq('id', id); }, logActivity: function () { return Promise.resolve(); } });
  put('src/lib/hub-fetch.js', { hubFetch: async function (url, o) {
    var b = o && o.body ? JSON.parse(o.body) : null; doors.push([url, b]); var db = now.db, id = now.me, role = (db.t.users.filter(function (x) { return x.id === id; })[0] || {}).role, me = { id: id, role: role, crm: true }, ctx = await permissions(db, id), t = clock.t;
    var CH = lib('src/lib/calendar-change-server.js'), H = lib('src/lib/calendar-hours-server.js'), NT = lib('src/lib/note-tickets-server.js'), MINE = lib('src/lib/calendar-person-server.js'), ORD = lib('src/lib/calendar-orders-server.js');
    var r = /calendar\/mine/.test(url) ? (b ? MINE.changeMine(db, id, ctx, b, t) : MINE.readMine(db, id, ctx)) : /calendar\/orders/.test(url) ? ORD.orderDays(db, id, ctx, t) : /calendar\/change\?id=/.test(url) ? CH.entryHistory(db, url.split('id=')[1]) : /calendar\/change/.test(url) ? (b.action === 'add' ? CH.addEntry(db, me, b, {}, t) : CH.changeEntry(db, me, b, {}, t))
      : /calendar\/hours/.test(url) ? (!b ? H.readHours(db, t) : b.action === 'hours' ? H.saveHours(db, me, b, {}) : b.action === 'off' ? H.addDaysOff(db, me, b, {}, t) : H.takeDaysOffBack(db, me, b, {})) : /note-tickets/.test(url) ? (b ? NT.ticketFromNote(db, me, b, {}, t) : NT.ticketsOfEntry(db, id, url.split('event=')[1])) : Promise.resolve({ ok: true });
    return Promise.resolve(r).then(function (x) { return { ok: x.ok !== false, status: x.ok !== false ? 200 : 400, json: function () { return Promise.resolve(JSON.parse(JSON.stringify(x))); } }; });
  } });
}
module.exports = { ROOT: ROOT, lib: lib, put: put, P: P, PEOPLE: PEOPLE, makeDb: makeDb, entry: entry, series: series, allow: allow, permissions: permissions, browser: browser, stubs: stubs, told: told, doors: doors, kept: kept, now: now, clock: clock, nameOf: function (id) { var x = PEOPLE.filter(function (y) { return y[0] === id; })[0]; return x ? x[2] : 'Somebody'; } };
