// v55.83-ALK — "This is New York time" / "This is Cairo time" on a calendar entry that does not say its clock. Only the person who made
// it (or the owner) can say it. For a repeating meeting one answer covers all days to come, and its waiting reminder e-mails move with it:
// public.calendar_clock_set (sql/calendar-clock.sql) does that in one go.
import { requireSignedIn, guardFail } from '../../../../lib/route-guards';
import { cleanClock, maySayClock } from '../../../../lib/meeting-clock';
import { clockSaid } from '../../../../lib/calendar-change-server';

export const dynamic = 'force-dynamic';
var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var reply = function (data, status) { return Response.json(data, { status: status || 200, headers: { 'Cache-Control': 'private, no-store' } }); };

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  try {
    var b = await req.json().catch(function () { return {}; });
    var zone = cleanClock(b && b.clock);
    if (!zone || !ID.test(String((b && b.id) || ''))) { return reply({ ok: false, error: 'Choose New York time or Cairo time.' }, 400); }
    var e = await who.db.from('calendar_events').select('*').eq('id', b.id).maybeSingle();
    if (e.error) { throw e.error; }
    if (!e.data) { return reply({ ok: false, error: 'This entry is no longer in the calendar.' }, 404); }
    if (!maySayClock(e.data, who.userId, who.role)) { return reply({ ok: false, error: 'Only the person who made this entry can say its clock.' }, 403); }
    var r = await who.db.rpc('calendar_clock_set', { p_event: e.data.id, p_zone: zone });
    if (r.error) { throw r.error; }
    var told = 0; try { told = await clockSaid(who.db, who.userId, e.data, zone, process.env, Date.now()); } catch (e2) { /* the clock is saved */ } // v55.83-ALQ: another hour for the people on it, so they are told
    return reply({ ok: true, entries: Number(r.data) || 0, clock: zone, told: told });
  } catch (err) { return reply({ ok: false, error: 'It could not be saved. Please try again.' }, 503); }
}
