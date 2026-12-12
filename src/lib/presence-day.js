// "Team right now" — who is in (v55.83-AGZ; Max 11 Dec 2026: "im in sytem and so is yasmeen yet shows us as off/ and reasonfor that";
// 12 Dec: "Team right now: shows people as off when they are in  BUILD THIS ... or deply it").
// Why people showed as off while working:
//   1. Only the main Hub page told the Hub "I am here". The Tax portal (/tax-pack) and /watch did not, so leaving the main page for the
//      Tax portal marked the person "left" (closing / leaving a page writes logout_at) and nothing ever said they were back.
//   2. A day's line (user_sessions) was written only on the sign-in page, so someone who stayed signed in from yesterday had no line
//      today and showed "NOT TODAY" all day.
// Now every Hub page pings /api/presence (PresencePing in the root layout): the server writes today's line if there is none and keeps
// its last-seen / last-active times current — for the signed-in person only. Pure: what to write for one ping. SWC-safe: var + concat.
// v55.83-AHA (Codex's AGZ review, 12 Dec):
//   - a page-close "logout" (leaving or reloading a Hub page writes logout_at with no reason) is undone by a later ping from the same day —
//     the person did not leave, they moved to another Hub page — so hours run to the real last moment;
//   - a line closed by Log out ('manual') or by the 2-hour idle sign-out ('auto_timeout') is never reopened: a new line starts;
//   - two tabs opening at the same moment can each write a first line; the later one is closed at once as 'presence_duplicate'
//     (never deleted) so a day is not counted twice.

export var PRESENCE_KINDS = { seen: true, active: true }; // seen = the page is open and in front; active = mouse / keys / touch / scroll
export var DUPLICATE_REASON = 'presence_duplicate';
var CLOSED_FOR_GOOD = { manual: true, auto_timeout: true };
var DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

function ms(iso) { if (!iso) { return null; } var t = Date.parse(iso); return isNaN(t) ? null : t; }

// The New York day of a moment (the same day the sign-in page and Team right now use).
export function nyDayOf(iso) {
  var t = new Date(iso);
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(t); }
  catch (e) { return t.toISOString().substring(0, 10); }
}

function usable(rows, today) {
  return (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.id && String(r.date || '').substring(0, 10) === today && r.logout_reason !== DUPLICATE_REASON; });
}

// rows: the person's user_sessions lines for today (any order; id, date, login_at, logout_at, logout_reason); kind: 'seen' | 'active'.
// Answers { insert: row } when there is no open line today, else { id, update: fields } for the NEWEST line only.
export function presenceWrite(rows, userId, nowIso, kind) {
  var today = nyDayOf(nowIso);
  var active = kind === 'active';
  var mine = usable(rows, today);
  mine.sort(function (a, b) { return String(b.login_at || '').localeCompare(String(a.login_at || '')); });
  var newest = mine[0];
  var nowMs = ms(nowIso);
  if (!newest || (newest.logout_at && CLOSED_FOR_GOOD[newest.logout_reason] && (ms(newest.logout_at) || 0) <= nowMs)) {
    var ins = { user_id: userId, date: today, login_at: nowIso, last_seen: nowIso };
    if (active) { ins.last_active = nowIso; }
    return { insert: ins, day: today };
  }
  var upd = { last_seen: nowIso };
  if (active) { upd.last_active = nowIso; }
  var reopened = false;
  if (newest.logout_at && !newest.logout_reason && (ms(newest.logout_at) || 0) <= nowMs) { upd.logout_at = null; reopened = true; }
  return { id: newest.id, update: upd, day: today, reopened: reopened };
}

// After a first-line insert: is the line just written a twin of another open line written moments earlier (two tabs at once)?
export function isDuplicateFirstLine(rows, insertedId) {
  var list = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.id && r.logout_reason !== DUPLICATE_REASON; });
  var me = list.filter(function (r) { return String(r.id) === String(insertedId); })[0];
  if (!me) { return false; }
  var meAt = ms(me.login_at); if (meAt === null) { return false; }
  return list.some(function (r) {
    if (String(r.id) === String(insertedId) || r.logout_at) { return false; }
    var at = ms(r.login_at);
    return at !== null && (at < meAt || (at === meAt && String(r.id) < String(insertedId))) && meAt - at <= DUPLICATE_WINDOW_MS;
  });
}
