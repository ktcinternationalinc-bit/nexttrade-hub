// v55.83-ALQ — the one door for the calendar (calendar-change-server.js): a new entry, move, call off, put back, postpone, done, yes or no.
// The person is always the one who is signed in, never an id from the page; who may do what is checked there again.
//   POST { id, action, scope, change, date, yes, reason }, or { action: 'add', ...the new entry }     GET ?id=...  → who changed what
import { requireSignedIn, guardFail } from '../../../../lib/route-guards';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { canUseModule } from '../../../../lib/assistant-guard';
import { addEntry, changeEntry, entryHistory } from '../../../../lib/calendar-change-server';

export var dynamic = 'force-dynamic';
export var maxDuration = 60;
var reply = function (data, status) { return Response.json(data, { status: status || 200, headers: { 'Cache-Control': 'private, no-store' } }); };
var STATUS = { not_yours: 403, not_invited: 403, gone: 404, read: 503, write: 503 };

async function allowed(who, followUp) {
  var ctx = await loadUserPermissions(who.db, who.userId);
  if (!ctx || ctx.readError) { return { ok: false, error: 'Your access could not be checked. Nothing was changed. Please try again.', status: 503 }; }
  var crm = canUseModule(ctx, 'CRM'); // a follow-up is made and finished on the page of a customer, also by somebody without the Calendar
  return canUseModule(ctx, 'Calendar') || (crm && followUp) ? { ok: true, crm: crm } : { ok: false, error: 'The Calendar is switched off for you.', status: 403 };
}

export async function POST(req) {
  var who = await requireSignedIn(req); if (who.error) { return guardFail(who); }
  try {
    var b = await req.json().catch(function () { return null; }); if (!b || typeof b !== 'object') { return reply({ ok: false, error: 'Nothing came with the request.' }, 400); }
    // Yes or No to an invitation: always, also for somebody whose Calendar is switched off
    var a = { ok: true, crm: false };
    if (b.action !== 'answer') { a = await allowed(who, b.action === 'done' || (b.action === 'add' && !!b.task)); if (!a.ok) { return reply({ ok: false, error: a.error }, a.status); } }
    var me = { id: who.userId, role: who.role, crm: a.crm };
    var r = b.action === 'add' ? await addEntry(who.db, me, b, process.env, Date.now()) : await changeEntry(who.db, me, b, process.env, Date.now());
    return reply(r, r.ok ? 200 : STATUS[r.why] || 400);
  } catch (err) { return reply({ ok: false, error: 'It could not be saved. Please look at the calendar before you try again.' }, 503); }
}

export async function GET(req) {
  var who = await requireSignedIn(req); if (who.error) { return guardFail(who); }
  try {
    var a = await allowed(who); if (!a.ok) { return reply({ ok: false, error: a.error }, a.status); }
    var r = await entryHistory(who.db, new URL(req.url).searchParams.get('id'));
    return reply(r, r.ok ? 200 : STATUS[r.why] || 400);
  } catch (err) { return reply({ ok: false, error: 'The changes could not be read. Please try again.' }, 503); }
}
