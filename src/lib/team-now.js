// "Team right now" on the new Home (Max 8 Dec 2026: "go for the redesign of the dashboard"). Super admin only — the route decides.
// Pure: today's sign-in sessions (user_sessions, New York day) → one line per person: IN NOW / IDLE n MIN / LEFT hh:mm / NOT TODAY.
// Read-only; nothing here writes. SWC-safe: var + string concatenation only.

var IN_NOW_MINUTES = 15; // active (mouse / keys) in the last 15 minutes = in now

function ms(iso) { if (!iso) { return null; } var t = Date.parse(iso); return isNaN(t) ? null : t; }
function low(v) { return String(v || '').toLowerCase(); }
function nyClock(t) {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(t)); }
  catch (e) { return new Date(t).toISOString().substring(11, 16); }
}

// people: [{ id, name }] (already only who the viewer may see); sessions: today's user_sessions rows; nowIso: the time to measure from.
export function teamNow(people, sessions, nowIso) {
  var now = ms(nowIso) || Date.now();
  var byUser = {};
  (Array.isArray(sessions) ? sessions : []).forEach(function (s) {
    if (!s || !s.user_id) { return; }
    var k = low(s.user_id);
    var lastAct = Math.max(ms(s.last_active) || 0, ms(s.last_seen) || 0, ms(s.login_at) || 0);
    var cur = byUser[k];
    if (!cur || lastAct > cur.lastAct) { byUser[k] = { lastAct: lastAct, loggedOut: ms(s.logout_at), loginAt: ms(s.login_at) }; }
  });
  var rows = (Array.isArray(people) ? people : []).map(function (p) {
    var s = byUser[low(p.id)];
    var row = { id: String(p.id), name: String(p.name || '').trim(), status: 'not_today', label: 'NOT TODAY', minutes: null, rank: 3 };
    if (!s || !s.lastAct) { return row; }
    var idleMin = Math.max(0, Math.round((now - s.lastAct) / 60000));
    if (s.loggedOut && s.loggedOut >= s.lastAct - 1000) {
      row.status = 'left'; row.label = 'LEFT ' + nyClock(s.loggedOut); row.minutes = idleMin; row.rank = 2;
    } else if (idleMin <= IN_NOW_MINUTES) {
      row.status = 'in'; row.label = 'IN NOW'; row.minutes = idleMin; row.rank = 0;
    } else {
      row.status = 'idle'; row.minutes = idleMin; row.rank = 1;
      row.label = idleMin < 120 ? 'IDLE ' + idleMin + ' MIN' : 'IDLE ' + Math.floor(idleMin / 60) + ' H';
    }
    return row;
  });
  rows.sort(function (a, b) { return a.rank - b.rank || (a.minutes === null ? 0 : a.minutes) - (b.minutes === null ? 0 : b.minutes) || a.name.localeCompare(b.name); });
  return rows.map(function (r) { return { id: r.id, name: r.name, status: r.status, label: r.label, minutes: r.minutes }; });
}
