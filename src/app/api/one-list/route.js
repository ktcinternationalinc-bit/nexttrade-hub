// /api/one-list — v55.83-ALX, one list of what waits for a person (a trial, off for everybody until the owner turns it on for somebody).
// Every call needs the sign-in token; the person is the verified signed-in person, never an id from the screen.
//   POST { action: 'mine' }                 -> { ok, state, later, now }                       is it on for me? on | may (I went back to the old way) | off
//   POST { action: 'list' }                 -> { ok, state, later, now, things, asleep, lost } what waits for me; without the list when it is not on
//   POST { action: 'old' | 'new' }          -> { ok, state }                                   the old way, and the list again (one press, both ways)
//   POST { action: 'later' }                -> { ok, later }                                   Remind me in 30 minutes, on every device of mine
//   POST { action: 'shown', n, lines }      -> { ok }                                          the box came by itself (counted, nothing else)
//   the owner's own sign-in only (the same door as Alerts & messages):
//   POST { action: 'people' }               -> { ok, people: [{ id, name, state }] }
//   POST { action: 'give', person, on }     -> { ok, people }
// Nothing here changes an alert, a ticket, a message or an order. SWC-safe: var + string concatenation only.
import { requireSignedIn, guardFail } from '../../../lib/route-guards';
import { loadUserPermissions } from '../../../lib/server-permissions';
import { ownerCheck } from '../../../lib/alert-rules-server';
import { listSwitch, ownPress, listPeople, giveList, myOneList } from '../../../lib/one-list-server';

export var dynamic = 'force-dynamic';
export var runtime = 'nodejs';
export var maxDuration = 30;

function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } }); }
var SORRY = 'This could not be read right now. Try again.';
var WHY = { read: [SORRY, 503], write: ['This could not be saved right now. Press again.', 503], off: ['The list is not switched on for you.', 403], who: ['That person is not on the team.', 404] };
function refused(why) { var w = WHY[why] || WHY.read; return answer({ ok: false, error: w[0], why: why }, w[1]); }

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person.' }, 403); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) { body = {}; }
  var action = String(body.action || ''); var db = who.db; var me = String(who.userId).toLowerCase(); var now = Date.now();

  if (action === 'people' || action === 'give') {
    var own = await ownerCheck(db, me);
    if (own.ok !== true) { return own.why === 'read' ? refused('read') : answer({ ok: false, error: 'Only the owner switches this.' }, 403); }
    if (action === 'give') { var g = await giveList(db, me, body.person, body.on === true); return g.ok ? answer({ ok: true, people: g.people }) : refused(g.why); }
    var all = await listPeople(db); return all ? answer({ ok: true, people: all }) : refused('read');
  }
  if (action === 'old' || action === 'new' || action === 'later' || action === 'shown') {
    var p = await ownPress(db, me, action, body, now);
    return p.ok ? answer({ ok: true, state: p.state, later: p.later || 0, now: now }) : refused(p.why);
  }
  if (action !== 'mine' && action !== 'list') { return answer({ ok: false, error: 'Unknown action.' }, 400); }
  var s = await listSwitch(db, me); if (!s) { return refused('read'); }
  var later = s.later > now ? s.later : 0; // over is over: a time that has passed is not told again
  if (action === 'mine' || s.state !== 'on') { return answer({ ok: true, state: s.state, later: later, now: now }); }
  var ctx = null; try { ctx = await loadUserPermissions(db, who.userId); } catch (eP) { ctx = null; }
  if (!ctx || (ctx.readError && ctx.isSuperAdmin !== true)) { return refused('read'); }
  var l = null; try { l = await myOneList(db, me, ctx, now); } catch (eL) { l = null; }
  return l && l.ok ? answer({ ok: true, state: s.state, later: later, now: now, things: l.things, asleep: l.asleep, lost: l.lost }) : refused('read');
}
