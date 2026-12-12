// "Team right now" — who is in (v55.83-AGZ; Max 11 Dec 2026: "im in sytem and so is yasmeen yet shows us as off/ and reasonfor that";
// 12 Dec: "Team right now: shows people as off when they are in  BUILD THIS ... or deply it").
// Why people showed as off while working:
//   1. Only the main Hub page told the Hub "I am here". The Tax portal (/tax-pack) and /watch did not, so leaving the main page for the
//      Tax portal marked the person "left" (closing / leaving a page writes logout_at) and nothing ever said they were back.
//   2. A day's line (user_sessions) was written only on the sign-in page, so someone who stayed signed in from yesterday had no line
//      today and showed "NOT TODAY" all day.
// Now every Hub page pings /api/presence (PresencePing in the root layout): the server writes today's line if there is none and keeps
// its last-seen / last-active times current — for the signed-in person only. Pure: what to write for one ping. SWC-safe: var + concat.

export var PRESENCE_KINDS = { seen: true, active: true }; // seen = the page is open; active = mouse / keys / touch / scroll

// The New York day of a moment (the same day the sign-in page and Team right now use).
export function nyDayOf(iso) {
  var t = new Date(iso);
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(t); }
  catch (e) { return t.toISOString().substring(0, 10); }
}

// rows: the person's user_sessions lines for today (any order); kind: 'seen' | 'active'.
// Answers { insert: row } when there is no line today, else { id, update: fields } for the NEWEST line only (the old browser write
// changed every line of the day at once).
export function presenceWrite(rows, userId, nowIso, kind) {
  var today = nyDayOf(nowIso);
  var active = kind === 'active';
  var mine = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.id && String(r.date || '').substring(0, 10) === today; });
  if (!mine.length) {
    var ins = { user_id: userId, date: today, login_at: nowIso, last_seen: nowIso };
    if (active) { ins.last_active = nowIso; }
    return { insert: ins, day: today };
  }
  mine.sort(function (a, b) { return String(b.login_at || '').localeCompare(String(a.login_at || '')); });
  var upd = { last_seen: nowIso };
  if (active) { upd.last_active = nowIso; }
  return { id: mine[0].id, update: upd, day: today };
}
