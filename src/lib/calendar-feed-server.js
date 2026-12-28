// v55.83-ALV — what the private link of the phone's own calendar gives (Max 28 Dec 2026, calendar step 4): the person's OWN entries as a
// calendar file, to read only. Whoever has the link needs no sign-in, so:
//   - anything that is wrong is the same plain "not there" (404): a word that is no link, a link that was switched off or replaced, a person who
//     does not work here any more, an outside person, and somebody for whom the Calendar is switched off;
//   - only the title, the day, the time and how long it takes. No text, no place, no customer field, no other person, no orders;
//   - 60 readings an hour, from a month ago to half a year ahead, at most 1,000 entries;
//   - the secret is looked up by its fingerprint and never written anywhere.
// Server only. Never throws. SWC-safe: var + string concatenation only.
import { isOn } from './calendar-rules';
import { addDays } from './recurrence';
import { NEW_YORK, onClock } from './meeting-clock';
import { linkFile } from './calendar-ics';
import { SECRET, hashOf } from './calendar-person-server';
import { loadUserPermissions } from './server-permissions';
import { canUseModule } from './assistant-guard';
import { OUTSIDE } from './alert-rules-server';

export var READS_AN_HOUR = 60; export var DAYS_BACK = 31; export var DAYS_AHEAD = 180; export var MOST = 1000;
var GONE = { status: 404, text: 'Not found' };
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }

// file = what stands at the end of the address: "<secret>.ics" → { status, text, file: true when the text is the calendar }
export async function feedFor(db, file, nowMs) {
  var secret = String(file || '').replace(/\.ics$/, ''); if (!SECRET.test(secret)) { return GONE; }
  var l = await ask(db.rpc('calendar_link_read', { p_hash: hashOf(secret), p_most: READS_AN_HOUR })); if (l.error) { return /^(PGRST202|42883)$/.test(String(l.error.code || '')) ? GONE : { status: 503, text: 'Please try again later' }; } // not there yet, or the database does not answer now
  var hit = (l.data || [])[0]; if (!hit || !hit.person_id) { return GONE; }
  var me = String(hit.person_id).toLowerCase();
  var u = await ask(db.from('users').select('id, active, role').eq('id', me).limit(1)); if (u.error) { return { status: 503, text: 'Please try again later' }; }
  var p = (u.data || [])[0]; if (!p || p.active !== true || !p.role || OUTSIDE.indexOf(p.role) !== -1) { return GONE; }
  var ctx = await loadUserPermissions(db, me); if (!ctx || ctx.readError) { return { status: 503, text: 'Please try again later' }; } if (!canUseModule(ctx, 'Calendar')) { return GONE; }
  if (hit.fine !== true) { return { status: 429, text: 'Too often. Please try again in an hour.' }; }
  var today = onClock(nowMs, NEW_YORK).date;
  var r = await ask(db.from('calendar_events').select('*').or('created_by.eq.' + me + ',assigned_to.eq.' + me + ',attendees.cs.{' + me + '}').is('cancelled_at', null)
    .gte('event_date', addDays(today, -DAYS_BACK)).lte('event_date', addDays(today, DAYS_AHEAD)).order('event_date').order('id').limit(MOST));
  if (r.error) { return { status: 503, text: 'Please try again later' }; }
  return { status: 200, file: true, text: linkFile((r.data || []).filter(function (e) { return isOn(e, me); }), nowMs) };
}
