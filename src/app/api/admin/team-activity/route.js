// /api/admin/team-activity — Team activity report (Max 6 Dec 2026). Read-only: nothing is written anywhere.
// The caller is the VERIFIED signed-in person (requireSignedIn); who they may see is decided here (team-activity-server.js):
// super admin → everyone; a manager → only the people under them (direct and below), never themselves; anyone else → refused.
//   POST { action: 'now' }                                     → super admin only: who is in today / idle / gone (new Home)
//   POST { action: 'people' }                                  → the people the caller may open
//   POST { action: 'report', person_id, from, to }             → in/out per day + Hub actions + NT warehouse actions, one timeline
// SWC-safe: var + string concatenation only.
import { requireSignedIn, sameCaller, guardFail } from '../../../../lib/route-guards';
import { activityAccess, peopleForViewer, cleanRange, loadHubActions, fetchWarehouseActivity, timeline, nyDay } from '../../../../lib/team-activity-server';
import { teamAttendance } from '../../../../lib/team-attendance';

export var dynamic = 'force-dynamic';
var API_BUILD_MARKER = 'team-activity-v1';
var NO_STORE = { 'Cache-Control': 'private, no-store' };

function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: NO_STORE }); }

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  if (!sameCaller(who, body.user_id)) { return answer({ ok: false, error: 'The user in the request is not the signed-in user.' }, 403); }
  var db = who.db;
  var uRes;
  try { uRes = await db.from('users').select('id, name, email, role, active, reports_to'); } catch (eU) { uRes = { error: eU }; }
  if (!uRes || uRes.error || !Array.isArray(uRes.data)) { return answer({ ok: false, error: 'The team list could not be read right now — nothing was shown. Try again.' }, 503); }
  var users = uRes.data;
  var viewer = users.find(function (u) { return String(u.id).toLowerCase() === String(who.userId).toLowerCase(); }) || null;
  var action = body.action || 'people';

  // Old Home clients use this shape. The current Home uses the same presence RPC.
  if (action === 'now') {
    var gNow = activityAccess(users, viewer, null);
    if (!gNow.ok) { return answer({ ok: false, error: gNow.error }, gNow.status); }
    if (!gNow.superAdmin) { return answer({ ok: false, error: 'Team right now is for the super admin only.' }, 403); }
    var nowIso = new Date().toISOString();
    var todayNy = nyDay(nowIso);
    var nRes;
    try { nRes = await db.rpc('session_activity_presence'); } catch (eN) { nRes = { error: eN }; }
    if (!nRes || nRes.error) { return answer({ ok: false, error: 'Today\'s sign-ins could not be read right now — nothing was shown.' }, 503); }
    var states = ['active', 'idle', 'signed_out'];
    var people = peopleForViewer(users, viewer).map(function (p) {
      var row = nRes.data.find(function (s) { return s.id === p.id; });
      var rank = states.indexOf(row && row.status);
      if (rank < 0) { return null; }
      return { id: p.id, name: p.name, status: ['in', 'idle', 'left'][rank], label: ['IN NOW', 'IDLE', 'LOGGED OUT'][rank], minutes: null };
    }).filter(Boolean);
    var ranks = ['in','idle','left'];
    people.sort(function (a,b) { return ranks.indexOf(a.status) - ranks.indexOf(b.status); });
    return answer({ ok: true, marker: API_BUILD_MARKER, day: todayNy, people: people });
  }

  if (action === 'people') {
    var gate = activityAccess(users, viewer, null);
    if (!gate.ok) { return answer({ ok: false, error: gate.error }, gate.status); }
    return answer({ ok: true, marker: API_BUILD_MARKER, super_admin: gate.superAdmin, people: peopleForViewer(users, viewer) });
  }

  if (action !== 'report') { return answer({ ok: false, error: 'Unknown action.' }, 400); }
  var access = activityAccess(users, viewer, body.person_id);
  if (!access.ok) { return answer({ ok: false, error: access.error }, access.status); }
  var person = users.find(function (u) { return String(u.id).toLowerCase() === String(body.person_id).toLowerCase(); });
  var range = cleanRange(body.from, body.to, nyDay(new Date().toISOString()));
  if (range.error) { return answer({ ok: false, error: range.error }, 400); }

  var days = []; var sessionsProblem = null;
  try {
    days = await teamAttendance(db, users, viewer, person.id, range);
  } catch (eS) { sessionsProblem = 'Combined attendance is unavailable. Refresh to retry. Recorded work is shown separately.'; }

  var hub = await loadHubActions(db, person.id, range, { superAdmin: access.superAdmin });
  var wh = await fetchWarehouseActivity(process.env, person.email, range);

  var totalSeconds = days.reduce(function (n,d) { return n + (d.logged_seconds || 0); }, 0);
  var totalMin = sessionsProblem || (days.length && !days.some(function (d) { return d.logged_seconds != null; })) ? null : totalSeconds / 60;
  return answer({
    ok: true, marker: API_BUILD_MARKER,
    person: { id: person.id, name: String(person.name || '').trim(), role: person.role || '' },
    range: range,
    days: days, total_minutes: totalMin,
    hub: { count: hub.events.length, problems: hub.problems, truncated: hub.truncated },
    warehouse: wh.ok ? { ok: true, count: wh.events.length, matched: wh.matched, truncated: wh.truncated, site: wh.site }
      : { ok: false, not_installed: !!wh.not_installed, error: wh.error },
    sessions_problem: sessionsProblem,
    timeline: timeline(days, hub.events, wh.ok ? wh.events : []),
  });
}
