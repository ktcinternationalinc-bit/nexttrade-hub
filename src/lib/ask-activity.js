// Nadia / Jenna / Sara and Ask the Hub know what a team member did (Max 9 Dec 2026: "if I ask a question on what this person did
// yesterday, or what activities, or did it work on any bills? Did it validate any bills? Did it enter any invoices? It should know
// details about what this person does ... All this data is available").
// When the question (or the last few turns) names a team member, the assistant is given that person's last 7 days from the SAME
// records and the SAME access rule as Admin → Team activity (team-activity-server.js): sign-in / sign-out per day, and every Hub
// action the Hub records (invoices, invoice lines, customers, bills validated / disputed, wire reviews and signatures, tickets, daily
// log). Who may see whom is decided here on the server from the verified signed-in person: the super admin sees everyone; a manager
// sees only the people under them (never themselves); anyone else is told plainly that it is not open to them. Read-only.
// Server-only. SWC-safe: var + string concatenation.
import { activityAccess, loadHubActions, nyDay } from './team-activity-server';
import { teamAttendance } from './team-attendance';

export var ACTIVITY_DAYS = 7;
export var MAX_PEOPLE = 3;
var MAX_LINES_PER_DAY = 40;
var READ_TIMEOUT_MS = 8000;

function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function low(x) { return String(x || '').toLowerCase(); }
function wordRe(w) { return new RegExp('(^|[^\\p{L}\\p{N}])' + escRe(w) + '(?![\\p{L}\\p{N}])', 'iu'); }

// The team members a set of texts names, most important text first (the question, then the newest earlier turns).
// A full name wins; a first name (3+ letters) also counts — when two people share it, both are given and the assistant is told.
// Pure. → [{ user, by: 'full' | 'first', shared: bool }]
export function namedPeople(texts, users) {
  var list = (Array.isArray(users) ? users : []).filter(function (u) { return u && u.id && String(u.name || '').trim() && u.is_ai !== true; });
  var firstCount = {};
  list.forEach(function (u) { var f = low(String(u.name).trim().split(/\s+/)[0]); firstCount[f] = (firstCount[f] || 0) + 1; });
  var out = []; var seen = {};
  (Array.isArray(texts) ? texts : []).forEach(function (txt) {
    var s = String(txt || '');
    if (!s.trim() || out.length >= MAX_PEOPLE) { return; }
    var full = []; var first = [];
    list.forEach(function (u) {
      if (seen[u.id]) { return; }
      var nm = String(u.name).trim().replace(/\s+/g, ' ');
      var f = nm.split(' ')[0];
      if (nm.indexOf(' ') > 0 && wordRe(nm).test(s)) { full.push(u); return; }
      if (f.length >= 3 && wordRe(f).test(s)) { first.push(u); }
    });
    // "Omar Second" named in full → the other Omar is not meant
    var fullFirsts = full.map(function (u) { return low(String(u.name).trim().split(/\s+/)[0]); });
    first = first.filter(function (u) { return fullFirsts.indexOf(low(String(u.name).trim().split(/\s+/)[0])) < 0; });
    full.concat(first).forEach(function (u) {
      if (seen[u.id] || out.length >= MAX_PEOPLE) { return; }
      seen[u.id] = true;
      var f0 = low(String(u.name).trim().split(/\s+/)[0]);
      out.push({ user: u, by: full.indexOf(u) >= 0 ? 'full' : 'first', shared: full.indexOf(u) < 0 && firstCount[f0] > 1 });
    });
  });
  return out;
}

// the New York days from (today − n + 1) to today, newest first
export function lastDays(todayNy, n) {
  var out = []; var d = new Date(String(todayNy) + 'T12:00:00Z');
  for (var i = 0; i < n; i++) { out.push(d.toISOString().substring(0, 10)); d.setUTCDate(d.getUTCDate() - 1); }
  return out;
}
var NY_TIME = null; var NY_WEEKDAY = null;
export function nyTime(iso) {
  try { if (!NY_TIME) { NY_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }); } return NY_TIME.format(new Date(iso)); }
  catch (e) { return String(iso || '').substring(11, 16); }
}
function weekday(day) {
  try { if (!NY_WEEKDAY) { NY_WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }); } return NY_WEEKDAY.format(new Date(day + 'T12:00:00Z')); }
  catch (e) { return ''; }
}
function duration(s) { return s == null ? 'unavailable' : Math.floor(s / 3600) + ' h ' + Math.floor(s / 60) % 60 + ' min' + (s % 60 ? ' ' + (s % 60) + ' sec' : ''); }

// One person's days → plain lines for the assistant. Pure.
export function personLines(person, days, events, dayList, problems) {
  var byDay = {};
  (events || []).forEach(function (e) { var d = nyDay(e.at); if (d) { (byDay[d] = byDay[d] || []).push(e); } });
  var clock = {}; (days || []).forEach(function (d) { clock[d.date] = d; });
  var lines = ['-- ' + String(person.name || '').trim() + (person.role ? ' (' + person.role + ')' : '') + ' · ' + dayList[dayList.length - 1] + ' to ' + dayList[0]];
  dayList.forEach(function (day) {
    var c = clock[day]; var ev = (byDay[day] || []).slice().sort(function (a, b) { return Date.parse(a.at) - Date.parse(b.at); });
    var head = day + ' (' + weekday(day) + '): ';
    if (c) {
      head += c.overnight ? 'already signed in' : c.first_in ? 'first sign-in ' + nyTime(c.first_in) : 'sign-in time unavailable';
      head += ', ' + (c.last_out ? (c.last_out_kind === 'timed_out' ? 'last idle sign-out ' : 'last signed out ') + nyTime(c.last_out)
        : c.last_out_kind === 'open' ? 'still signed in' : c.last_out_kind === 'continues' ? 'continues overnight' : 'sign-out time unavailable');
      head += c.legacy ? ', older login estimate ' + duration(c.logged_seconds) + ', active and idle time unmeasured'
        : ', ' + duration(c.logged_seconds) + ' signed in across Hub and Warehouse, active ' + duration(c.active_seconds) + ', idle ' + duration(c.idle_seconds);
      head += ', idle logouts ' + (c.idle_logouts == null ? 'unavailable' : c.idle_logouts);
    } else { head += problems && problems.indexOf('attendance') >= 0 ? 'attendance unavailable' : 'no sign-in recorded'; }
    head += ev.length ? '; ' + ev.length + ' recorded action' + (ev.length === 1 ? '' : 's') + ':' : '; no recorded actions.';
    lines.push(head);
    ev.slice(0, MAX_LINES_PER_DAY).forEach(function (e) { lines.push('   ' + nyTime(e.at) + ' · ' + String(e.text || '').replace(/\s+/g, ' ').substring(0, 180)); });
    if (ev.length > MAX_LINES_PER_DAY) { lines.push('   … and ' + (ev.length - MAX_LINES_PER_DAY) + ' more that day (open Admin → Team activity for the full list).'); }
  });
  if (problems && problems.length) { lines.push('   Could not be read (so the list may be short): ' + problems.join('; ')); }
  return lines;
}

function withTimeout(p, ms, fallback) {
  var tm = null;
  var late = new Promise(function (resolve) { tm = setTimeout(function () { resolve(fallback); }, ms); });
  return Promise.race([p, late]).then(function (v) { clearTimeout(tm); return v; }, function () { clearTimeout(tm); return fallback; });
}

// The block added to the assistant's instructions, or '' when the texts name nobody.
// db: the service-role client (the access rule above is applied here, before anything is read).
export async function activityContext(db, askerId, texts, nowIso) {
  if (!db || !askerId) { return ''; }
  var uRes;
  try { uRes = await db.from('users').select('id, name, email, role, active, reports_to, is_ai'); } catch (eU) { return ''; }
  var users = (uRes && !uRes.error && Array.isArray(uRes.data)) ? uRes.data : [];
  var named = namedPeople(texts, users);
  if (!named.length) { return ''; }
  var viewer = users.find(function (u) { return low(u.id) === low(askerId); }) || null;
  var todayNy = nyDay(nowIso || new Date().toISOString());
  var dayList = lastDays(todayNy, ACTIVITY_DAYS);
  var range = { from: dayList[dayList.length - 1], to: dayList[0], days: ACTIVITY_DAYS };
  var out = ['', '===== TEAM ACTIVITY — real Hub records (the same as Admin → Team activity), New York days =====',
    'Use ONLY these lines to answer what a person did: sign-in / sign-out times, invoices and invoice lines, customers, bills (validated, disputed, …),',
    'wire reviews and signatures, tickets, daily-log notes. Name the records (invoice / bill / customer) the lines name. A day with no lines = nothing was',
    'recorded that day — say so, never guess. These lines cover ' + range.from + ' to ' + range.to + '; for older days, or warehouse scans, say to open',
    'Admin → Team activity. Never show money amounts from here (there are none). Answer in the language the user wrote in.'];
  for (var i = 0; i < named.length; i++) {
    var n = named[i]; var p = n.user;
    var gate = activityAccess(users, viewer, String(p.id));
    if (!gate.ok) { out.push('-- ' + String(p.name || '').trim() + ': NOT OPEN to this user — ' + gate.error + ' Say exactly that; give nothing about this person\'s activity.'); continue; }
    if (n.shared) { out.push('(Note: more than one team member is called "' + String(p.name).trim().split(/\s+/)[0] + '" — say which one you mean, or ask.)'); }
    var read = await withTimeout((async function (pid) {
      var days = []; var probs = [];
      try {
        days = await teamAttendance(db, users, viewer, pid, range, nowIso);
      } catch (eS) { probs.push('attendance'); }
      var hub = await loadHubActions(db, pid, range, { superAdmin: gate.superAdmin });
      return { days: days, events: hub.events, problems: probs.concat(hub.problems) };
    })(String(p.id)), READ_TIMEOUT_MS, null);
    if (!read) { out.push('-- ' + String(p.name || '').trim() + ': the records could not be read in time — say so and suggest Admin → Team activity.'); continue; }
    out = out.concat(personLines(p, read.days, read.events, dayList, read.problems));
  }
  out.push('===========================================');
  return out.join('\n') + '\n';
}
