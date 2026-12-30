// /api/one-list — v55.83-AMQ, My open items: everything that is open for a person, in one list (Max 30 Dec 2026).
// Every call needs the sign-in token; the person is the verified signed-in person, never an id from the screen.
//   POST { action: 'list' }                -> { ok, on, now, rang, due, later, seen, things, asleep, lost }
//        on = the one alert of the morning is switched on (Alerts & messages); rang = when it rang today; due = the list has to come by itself now;
//        later = "Remind me in 30 minutes" is running until then; seen = when the list was on the screen last
//   POST { action: 'later' }               -> { ok, later }   Remind me in 30 minutes, on every device of mine
//   POST { action: 'shown', n, groups }    -> { ok }          the list was on the screen: it does not come by itself again for this alert
// Nothing here changes an alert, a ticket, a message, a bill or an order. SWC-safe: var + string concatenation only.
import { requireSignedIn, guardFail } from '../../../lib/route-guards';
import { loadUserPermissions } from '../../../lib/server-permissions';
import { listState, ownPress, myOneList } from '../../../lib/one-list-server';

export var dynamic = 'force-dynamic';
export var runtime = 'nodejs';
export var maxDuration = 30;

function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } }); }
var WHY = { read: ['This could not be read right now. Try again.', 503], write: ['This could not be saved right now. Press again.', 503] };
function refused(why) { var w = WHY[why] || WHY.read; return answer({ ok: false, error: w[0], why: why }, w[1]); }

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person.' }, 403); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) { body = {}; }
  var action = String(body.action || ''); var db = who.db; var me = String(who.userId).toLowerCase(); var now = Date.now();
  if (action === 'later' || action === 'shown') {
    var p = await ownPress(db, me, action, body, now);
    return p.ok ? answer({ ok: true, later: p.later || 0, now: now }) : refused(p.why);
  }
  if (action !== 'list') { return answer({ ok: false, error: 'Unknown action.' }, 400); }
  var s = await listState(db, me, now); if (!s) { return refused('read'); }
  if (!s.on) { return answer({ ok: true, on: false, now: now }); }
  var ctx = null; try { ctx = await loadUserPermissions(db, who.userId); } catch (eP) { ctx = null; }
  if (!ctx || (ctx.readError && ctx.isSuperAdmin !== true)) { return refused('read'); }
  var l = null; try { l = await myOneList(db, me, ctx, now); } catch (eL) { l = null; }
  return l && l.ok ? answer({ ok: true, on: true, now: now, rang: s.rang, due: s.due, later: s.later, seen: s.seen, things: l.things, asleep: l.asleep, lost: l.lost }) : refused('read');
}
