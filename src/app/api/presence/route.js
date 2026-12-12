// /api/presence — "I am here" from any Hub page (v55.83-AGZ, Team right now; Max 12 Dec 2026: "shows people as off when they are in").
// POST { kind: 'seen' | 'active' } with the sign-in token. Writes ONLY the verified signed-in person's own line for today (New York day):
// a new line when there is none yet (someone who stayed signed in from yesterday), else last_seen (and last_active for 'active') on
// today's newest line. v55.83-AHA: a page-close logout on that line is undone (they moved to another Hub page); Log out / idle sign-out
// lines are never reopened (a new line starts); a twin first line from two tabs at once is closed as 'presence_duplicate'. Nothing is
// ever deleted and no other person is touched. The rules: src/lib/presence-day.js. SWC-safe: var + string concatenation only.
import { requireSignedIn, sameCaller, guardFail } from '../../../lib/route-guards';
import { presenceWrite, isDuplicateFirstLine, nyDayOf, PRESENCE_KINDS, DUPLICATE_REASON } from '../../../lib/presence-day';

export var dynamic = 'force-dynamic';
var NO_STORE = { 'Cache-Control': 'private, no-store' };
var COLS = 'id, date, login_at, logout_at, logout_reason';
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
  function readToday() { return db.from('user_sessions').select(COLS).eq('user_id', who.userId).eq('date', today).order('login_at', { ascending: false }).limit(20); }
  var r;
  try { r = await readToday(); } catch (eR) { r = { error: eR }; }
  if (!r || r.error) { return answer({ ok: false, error: 'Today\'s line could not be read — nothing was written.' }, 503); }
  var w = presenceWrite(r.data || [], who.userId, nowIso, kind);
  var res;
  try { res = w.insert ? await db.from('user_sessions').insert(w.insert).select('id').single() : await db.from('user_sessions').update(w.update).eq('id', w.id).eq('user_id', who.userId); }
  catch (eW) { res = { error: eW }; }
  if (!res || res.error) { return answer({ ok: false, error: 'Today\'s line could not be saved.' }, 503); }
  var twin = false;
  if (w.insert && res.data && res.data.id) {
    var r2;
    try { r2 = await readToday(); } catch (eR2) { r2 = null; }
    if (r2 && !r2.error && isDuplicateFirstLine(r2.data || [], res.data.id)) {
      twin = true;
      try { await db.from('user_sessions').update({ logout_at: w.insert.login_at, logout_reason: DUPLICATE_REASON }).eq('id', res.data.id).eq('user_id', who.userId); } catch (eD) { /* the twin stays open; Team right now still reads right */ }
    }
  }
  return answer({ ok: true, day: w.day, created: !!w.insert && !twin, reopened: !!w.reopened });
}
