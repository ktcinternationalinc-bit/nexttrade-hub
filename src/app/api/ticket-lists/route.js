// /api/ticket-lists — v55.83-AJG, the four daily ticket lists of the pop-up box (Max 24 Dec 2026): due tomorrow, due today, all my
// overdue tickets, and the tickets I opened that somebody else closed. Every call needs the sign-in token; the person is the verified
// signed-in person, never an id from the screen.
//   POST { action: 'list', list: 'soon' | 'today' | 'late' | 'closed', of } -> { ok, list, of, who, today, rows }   of = '' my own, 'team' or a person (only for the people the owner put on that alert)
//   POST { action: 'looked', id }                                           -> { ok }                               I looked at this closed ticket
// It changes no ticket. "Looked at" is one line in the add-only history (hub_loop_events).
// SWC-safe: var + string concatenation only.
import { requireSignedIn, guardFail } from '../../../lib/route-guards';
import { loadUserPermissions } from '../../../lib/server-permissions';
import { canGet } from '../../../lib/alert-rules-server';
import { ticketList, lookedAt } from '../../../lib/ticket-reminders-server';

export var dynamic = 'force-dynamic';
export var runtime = 'nodejs';
export var maxDuration = 30;

var NO_STORE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: NO_STORE }); }
var WHY = {
  bad: ['That request is not complete.', 400],
  read: ['The list could not be read right now. Try again.', 503],
  write: ['This could not be saved right now.', 503],
  not_yours: ['This list belongs to somebody else.', 403],
};
function refused(why) { var w = WHY[why] || WHY.read; return answer({ ok: false, error: w[0], why: why }, w[1]); }

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person, so it has no tickets.' }, 403); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) { body = {}; }
  var ctx = null;
  try { ctx = await loadUserPermissions(who.db, who.userId); } catch (eP) { ctx = null; }
  if (!ctx || (ctx.readError && ctx.isSuperAdmin !== true)) { return refused('read'); }
  if (!canGet('ticket', ctx)) { return answer({ ok: false, error: 'The Tickets screen is switched off for you.', why: 'no_tickets' }, 403); }
  var action = String(body.action || '');
  if (action === 'list') {
    var l = await ticketList(who.db, who.userId, ctx.isSuperAdmin === true, String(body.list || ''), String(body.of || '').toLowerCase(), Date.now());
    return l.ok ? answer(l) : refused(l.why);
  }
  if (action === 'looked') {
    var k = await lookedAt(who.db, who.userId, body.id);
    return k.ok ? answer({ ok: true }) : refused(k.why);
  }
  return refused('bad');
}
