// v55.83-ALV — what I chose for my own calendar (calendar-person-server.js). The person is always the one who is signed in, never an id from the page.
//   GET → { ready, lang, may, on, link }     POST { action: 'lang' | 'orders' | 'link_new' | 'link_off', ... }     a new link is in the answer once, and only there
import { requireSignedIn, guardFail } from '../../../../lib/route-guards';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { canUseModule } from '../../../../lib/assistant-guard';
import { readMine, changeMine } from '../../../../lib/calendar-person-server';

export var dynamic = 'force-dynamic';
export const revalidate = 0; // read anew every time
export const fetchCache = 'force-no-store';
export var maxDuration = 30;
var reply = function (data, status) { return Response.json(data, { status: status || 200, headers: { 'Cache-Control': 'private, no-store' } }); };
var STATUS = { side: 403, read: 503, write: 503, not_ready: 409 };

async function allowed(who) {
  var ctx = await loadUserPermissions(who.db, who.userId);
  if (!ctx || ctx.readError) { return { error: 'Your access could not be checked. Nothing was changed. Please try again.', status: 503 }; }
  return canUseModule(ctx, 'Calendar') ? { ctx: ctx } : { error: 'The Calendar is switched off for you.', status: 403 };
}

export async function GET(req) {
  var who = await requireSignedIn(req); if (who.error) { return guardFail(who); }
  try {
    var a = await allowed(who); if (a.error) { return reply({ ok: false, error: a.error }, a.status); }
    var r = await readMine(who.db, String(who.userId).toLowerCase(), a.ctx); return reply(r, r.ok ? 200 : STATUS[r.why] || 400);
  } catch (err) { return reply({ ok: false, error: 'It could not be read. Please try again.' }, 503); }
}

export async function POST(req) {
  var who = await requireSignedIn(req); if (who.error) { return guardFail(who); }
  try {
    var b = await req.json().catch(function () { return null; }); if (!b || typeof b !== 'object') { return reply({ ok: false, error: 'Nothing came with the request.' }, 400); }
    var a = await allowed(who); if (a.error) { return reply({ ok: false, error: a.error }, a.status); }
    var r = await changeMine(who.db, String(who.userId).toLowerCase(), a.ctx, b, Date.now()); return reply(r, r.ok ? 200 : STATUS[r.why] || 400);
  } catch (err) { return reply({ ok: false, error: 'It could not be saved. Please look at it again before you try once more.' }, 503); }
}
