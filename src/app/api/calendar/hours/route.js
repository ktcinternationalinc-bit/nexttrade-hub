// v55.83-ALT — working hours and days off (calendar-hours-server.js). The person is always the one who is signed in, never an id from the page.
//   GET → { ready, hours, off, free }     POST { action: 'hours' | 'off' | 'back', ... }     off and back: only a super admin, as in Attendance
import { requireSignedIn, guardFail } from '../../../../lib/route-guards';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { canUseModule } from '../../../../lib/assistant-guard';
import { readHours, saveHours, addDaysOff, takeDaysOffBack } from '../../../../lib/calendar-hours-server';

export var dynamic = 'force-dynamic';
export var maxDuration = 30;
var reply = function (data, status) { return Response.json(data, { status: status || 200, headers: { 'Cache-Control': 'private, no-store' } }); };
var STATUS = { not_yours: 403, not_owner: 403, read: 503, write: 503, half: 503, log: 503, not_ready: 409 };

async function allowed(who) {
  var ctx = await loadUserPermissions(who.db, who.userId);
  if (!ctx || ctx.readError) { return { ok: false, error: 'Your access could not be checked. Nothing was changed. Please try again.', status: 503 }; }
  return canUseModule(ctx, 'Calendar') ? { ok: true } : { ok: false, error: 'The Calendar is switched off for you.', status: 403 };
}

export async function GET(req) {
  var who = await requireSignedIn(req); if (who.error) { return guardFail(who); }
  try {
    var a = await allowed(who); if (!a.ok) { return reply({ ok: false, error: a.error }, a.status); }
    var r = await readHours(who.db, Date.now()); return reply(r, r.ok ? 200 : STATUS[r.why] || 400);
  } catch (err) { return reply({ ok: false, error: 'The working hours could not be read. Please try again.' }, 503); }
}

export async function POST(req) {
  var who = await requireSignedIn(req); if (who.error) { return guardFail(who); }
  try {
    var b = await req.json().catch(function () { return null; }); if (!b || typeof b !== 'object') { return reply({ ok: false, error: 'Nothing came with the request.' }, 400); }
    var a = await allowed(who); if (!a.ok) { return reply({ ok: false, error: a.error }, a.status); }
    var me = { id: who.userId, role: who.role };
    var r = b.action === 'hours' ? await saveHours(who.db, me, b, process.env) : b.action === 'off' ? await addDaysOff(who.db, me, b, process.env, Date.now()) : b.action === 'back' ? await takeDaysOffBack(who.db, me, b, process.env) : { ok: false, error: 'This is not something the calendar can do.' };
    return reply(r, r.ok ? 200 : STATUS[r.why] || 400);
  } catch (err) { return reply({ ok: false, error: 'It could not be saved. Please look at it again before you try once more.' }, 503); }
}
