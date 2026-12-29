// /api/open-lists — v55.83-AKZ, the daily lists of work that is still open, for the box on the screen (Max 26 Dec 2026): what is still open
// for one of the owner's own alerts, Egypt invoices with no transaction attached, and the vendor bills of the day before that are not
// validated. Every call needs the sign-in token; the person is the verified signed-in person, never an id from the screen.
//   POST { action: 'list', list: 'egypt' | 'bills' | 'own_...' | 'messages' } -> { ok, list, today, title, under, rows }
//   POST { action: 'ack', chat, lines } -> { ok }   v55.83-ALI: Acknowledge on a line of the list of messages
// Who may read a list: whoever can open the records on it (Egypt: the Egypt Treasury switch; bills: Accounting + Bills: Manage; orders: Accounting
// + Orders: Monitor; messages: the signed-in person's own, nobody else's). Reading a list changes nothing.
// SWC-safe: var + string concatenation only.
import { requireSignedIn, guardFail } from '../../../lib/route-guards';
import { loadUserPermissions } from '../../../lib/server-permissions';
import { isOpenList } from '../../../lib/open-lists';
import { openListFor } from '../../../lib/open-lists-server';
import { ackFromList } from '../../../lib/message-morning-server';

export var dynamic = 'force-dynamic';
export var runtime = 'nodejs';
export var maxDuration = 30;

function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } }); }
var WHY = {
  bad: ['That request is not complete.', 400],
  read: ['The list could not be read right now. Try again.', 503],
  not_yours: ['You do not have the right to open this list in the Hub.', 403],
  gone: ['This alert was taken out of the list.', 404],
  not_mine: ['That conversation is not one of yours.', 404],
  not_saved: ['It could not be saved right now. Press Acknowledge again.', 503],
  urgent_answer: ['This message is urgent: it needs a written answer. Open it and write back.', 409], // v55.83-AMG
};
function refused(why) { var w = WHY[why] || WHY.read; return answer({ ok: false, error: w[0], why: why }, w[1]); }

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person, so it has no lists.' }, 403); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) { body = {}; }
  if (body.action === 'ack') {
    var k = null;
    try { k = await ackFromList(who.db, who.userId, body.chat, body.lines); } catch (eA) { k = null; }
    return k && k.ok ? answer({ ok: true }) : refused(k ? k.why : 'not_saved');
  }
  var list = String(body.list || '').toLowerCase();
  if (body.action !== 'list' || !isOpenList(list)) { return refused('bad'); }
  var ctx = null;
  try { ctx = await loadUserPermissions(who.db, who.userId); } catch (eP) { ctx = null; }
  if (!ctx || (ctx.readError && ctx.isSuperAdmin !== true)) { return refused('read'); }
  var l = null;
  try { l = await openListFor(who.db, ctx, list, Date.now(), who.userId); } catch (eL) { l = null; }
  return l && l.ok ? answer(l) : refused(l ? l.why : 'read');
}
