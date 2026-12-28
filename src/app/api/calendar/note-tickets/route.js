// v55.83-ALU — a ticket made of a note of a calendar entry (note-tickets-server.js).
//   GET ?event=... → { ready, can, list }: the tickets of its notes      GET ?ticket=... → { from }: the entry a ticket came from
//   POST { event, note, who, due, key } → makes it
// The person is always the one who is signed in; who may do what is looked up again there.
import { requireSignedIn, guardFail } from '../../../../lib/route-guards';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { canUseModule } from '../../../../lib/assistant-guard';
import { noteOfTicket, ticketFromNote, ticketsOfEntry } from '../../../../lib/note-tickets-server';

export var dynamic = 'force-dynamic';
export var maxDuration = 60;
var reply = function (data, status) { return Response.json(data, { status: status || 200, headers: { 'Cache-Control': 'private, no-store' } }); };
var STATUS = { not_yours: 403, ticket_off: 403, gone: 404, note_gone: 404, read: 503, ticket_write: 503 };
async function calendarOff(who) {
  var ctx = await loadUserPermissions(who.db, who.userId);
  return !ctx || ctx.readError ? { error: 'Your access could not be checked. Nothing was made. Please try again.', status: 503 } : canUseModule(ctx, 'Calendar') ? null : { error: 'The Calendar is switched off for you.', status: 403 };
}

export async function GET(req) {
  var who = await requireSignedIn(req); if (who.error) { return guardFail(who); }
  try {
    var q = new URL(req.url).searchParams; var r;
    if (q.get('ticket')) { r = await noteOfTicket(who.db, who.userId, q.get('ticket')); }
    else { var off = await calendarOff(who); if (off) { return reply({ ok: false, error: off.error }, off.status); } r = await ticketsOfEntry(who.db, who.userId, q.get('event')); }
    return reply(r, r.ok ? 200 : STATUS[r.why] || 400);
  } catch (err) { return reply({ ok: false, error: 'It could not be read. Please try again.' }, 503); }
}

export async function POST(req) {
  var who = await requireSignedIn(req); if (who.error) { return guardFail(who); }
  try {
    var b = await req.json().catch(function () { return null; }); if (!b || typeof b !== 'object') { return reply({ ok: false, error: 'Nothing came with the request.' }, 400); }
    var off = await calendarOff(who); if (off) { return reply({ ok: false, error: off.error }, off.status); }
    var r = await ticketFromNote(who.db, { id: who.userId, role: who.role }, b, process.env, Date.now());
    return reply(r, r.ok ? 200 : STATUS[r.why] || 400);
  } catch (err) { return reply({ ok: false, error: 'The ticket could not be saved. Please look at the notes before you try again.' }, 503); }
}
