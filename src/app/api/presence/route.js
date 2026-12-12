// /api/presence — "I am here" from any Hub page (v55.83-AGZ, Team right now; Max 12 Dec 2026: "shows people as off when they are in").
// POST { kind: 'seen' | 'active' } with the sign-in token. Writes ONLY the verified signed-in person's own line for today (New York day):
// a new line when there is none yet (someone who stayed signed in from yesterday), else last_seen (and last_active for 'active') on
// today's newest line. Never a logout, never another person, nothing deleted. The rules: src/lib/presence-day.js.
// SWC-safe: var + string concatenation only.
import { requireSignedIn, sameCaller, guardFail } from '../../../lib/route-guards';
import { presenceWrite, nyDayOf, PRESENCE_KINDS } from '../../../lib/presence-day';

export var dynamic = 'force-dynamic';
var NO_STORE = { 'Cache-Control': 'private, no-store' };
function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: NO_STORE }); }

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  if (!sameCaller(who, body.user_id)) { return answer({ ok: false, error: 'The user in the request is not the signed-in user.' }, 403); }
  if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person, so nothing was written.' }, 200); }
  var kind = PRESENCE_KINDS[body.kind] ? body.kind : 'seen';
  var db = who.db;
  var nowIso = new Date().toISOString();
  var today = nyDayOf(nowIso);
  var r;
  try { r = await db.from('user_sessions').select('id, date, login_at').eq('user_id', who.userId).eq('date', today).order('login_at', { ascending: false }).limit(20); }
  catch (eR) { r = { error: eR }; }
  if (!r || r.error) { return answer({ ok: false, error: 'Today\'s line could not be read — nothing was written.' }, 503); }
  var w = presenceWrite(r.data || [], who.userId, nowIso, kind);
  var res;
  try { res = w.insert ? await db.from('user_sessions').insert(w.insert) : await db.from('user_sessions').update(w.update).eq('id', w.id).eq('user_id', who.userId); }
  catch (eW) { res = { error: eW }; }
  if (!res || res.error) { return answer({ ok: false, error: 'Today\'s line could not be saved.' }, 503); }
  return answer({ ok: true, day: w.day, created: !!w.insert });
}
