// v55.83-ALU — a decision or a job in the notes of a calendar entry becomes a ticket (Max 28 Dec 2026, step 3 of the calendar plan), tied both
// ways: the note shows the ticket and whether it is closed, the ticket shows the entry it came from. The same way as a ticket made of a message
// (chat-tickets-server.js): the same checks, the same numbers, the same alert and e-mail to whoever gets it. Whether it is open or closed is
// always read from the ticket itself; nothing about it is kept a second time (hub_note_tickets, sql/calendar-results.sql).
// Until the script was run: no button, and nothing else changes. Every function answers { ok, why, ... } and never throws.
// Server only. SWC-safe: var + string concatenation only.
import { cleanKey } from './chats';
import { TICKET_TEXT_MAX, cleanDay, firstTitle } from './chat-tickets';
import { ticketRights, shownTicket, plainTicket, tellTicket, ticketsNotThere, mayGive, TICKET_COLS } from './chat-tickets-server';
import { canSeeTicket, canUseModule, isSuperCtx } from './assistant-guard';
import { NOTE_OUT, mayChange, peopleOf } from './calendar-rules';

export var NOTE_TICKETS = 'hub_note_tickets';
export var TICKET_NOTES = ['decision', 'action_item'];
var LINK_COLS = 'id, event_id, note_id, ticket_id, ticket_number, made_by, made_at';
var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var WHY = {
  bad: 'Something is missing. Please open the notes again.', read: 'It could not be read. Nothing was made. Please try again.', gone: 'This entry is no longer in the calendar.', note_gone: 'This note is no longer there.',
  not_yours: 'Only the people who are on this entry can make a ticket of a note.', ticket_who: 'Choose who does it, from the people who work here now.', ticket_day: 'Choose the day it has to be done.',
  ticket_off: 'Tickets are switched off for you.', ticket_note: 'Only a decision or an action becomes a ticket.', ticket_long: 'This note is too long for a ticket.', ticket_not_ready: 'This is not switched on yet.', ticket_write: 'The ticket could not be saved. Please try again.'
};
export function noteWhy(why) { return WHY[why] || WHY.ticket_write; }
function no(why) { return { ok: false, why: why, error: noteWhy(why) }; }
function low(v) { return String(v || '').toLowerCase(); }
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }

// The tickets of the notes of one entry: { ok, ready, can, list }. can = this person gets the button. The notes are read by everybody who has the
// Calendar; a private ticket shows its number and whether it is closed, nothing more, to whoever may not open it.
export async function ticketsOfEntry(db, me, eventId) {
  if (!ID.test(low(eventId))) { return no('bad'); }
  var got = await Promise.all([ask(db.from(NOTE_TICKETS).select(LINK_COLS).eq('event_id', low(eventId)).order('id', { ascending: true }).limit(300)), ticketRights(db, me)]);
  if (got[0].error) { return ticketsNotThere(got[0].error) ? { ok: true, ready: false, can: false, list: [] } : no('read'); }
  var can = canUseModule(got[1], 'Tickets'); var newest = {}; (got[0].data || []).forEach(function (l) { newest[l.note_id] = l; }); // a note whose ticket was deleted can have a newer one
  var links = Object.keys(newest).map(function (k) { return newest[k]; }); if (!links.length) { return { ok: true, ready: true, can: can, list: [] }; }
  var t = await ask(db.from('tickets').select(TICKET_COLS).in('id', links.map(function (l) { return l.ticket_id; })).limit(300)); if (t.error) { return no('read'); }
  var by = {}; (t.data || []).forEach(function (x) { by[low(x.id)] = plainTicket(x); });
  return { ok: true, ready: true, can: can, list: links.map(function (l) { return Object.assign(shownTicket(l, by[low(l.ticket_id)], got[1], me), { line: null, note: low(l.note_id) }); }) };
}

// Make it. who = { id, role }, b = { event, note, who, due, key }. The words of the note are the ticket. Answers { ok, number, list, already }.
export async function ticketFromNote(db, who, b, env, nowMs) {
  var me = low(who && who.id); var event = low(b.event); var note = low(b.note); var to = low(b.who); var key = cleanKey(b.key);
  if (!ID.test(me) || !ID.test(event) || !ID.test(note) || !key) { return no('bad'); } if (!ID.test(to)) { return no('ticket_who'); } if (!cleanDay(b.due)) { return no('ticket_day'); }
  var got = await Promise.all([ask(db.from('calendar_events').select('id, title, event_type, assigned_to, attendees, created_by').eq('id', event).limit(1)), ask(db.from('meeting_notes').select('id, event_id, author_id, note_text, note_kind').eq('id', note).eq('event_id', event).limit(1))]);
  if (got[0].error || got[1].error) { return no('read'); }
  var ev = (got[0].data || [])[0]; var n = (got[1].data || [])[0]; if (!ev) { return no('gone'); } if (!n || n.note_text === NOTE_OUT) { return no('note_gone'); }
  if (peopleOf(ev).indexOf(me) === -1 && n.author_id !== me && !mayChange(ev, me, who.role)) { return no('not_yours'); }
  if (TICKET_NOTES.indexOf(n.note_kind) === -1) { return no('ticket_note'); }
  var text = String(n.note_text || '').trim(); if (text.length > TICKET_TEXT_MAX) { return no('ticket_long'); } var title = firstTitle('', text); if (!title) { return no('note_gone'); }
  var bad = await mayGive(db, me, to); if (bad) { return no(bad); }
  var r = await ask(db.rpc('hub_ticket_from_note', { p_me: me, p_event: event, p_note: note, p_title: title, p_text: text, p_who: to, p_due: cleanDay(b.due), p_key: key }));
  if (r.error) { return no(ticketsNotThere(r.error) ? 'ticket_not_ready' : /ticket_note/.test(String(r.error.message || '')) ? 'ticket_note' : 'ticket_write'); }
  var made = Array.isArray(r.data) ? r.data[0] : r.data; if (!made || !made.ticket_id) { return no('ticket_write'); }
  if (made.made === true) { // the same notes that the Tickets screen leaves, and one in the history of the entry
    await Promise.all([ask(db.from('audit_log').insert({ table_name: 'tickets', record_id: made.ticket_id, action: 'create', new_values: { ticket_number: made.ticket_number, title: title, from_note: note, from_event: event }, changed_by: me })),
      ask(db.from('audit_log').insert({ table_name: 'calendar_events', record_id: event, action: 'update', new_values: { what: 'ticket', ticket_number: made.ticket_number, note: note }, changed_by: me })),
      ask(db.from('daily_log').insert({ user_id: me, entry_text: 'Created ' + made.ticket_number + ' from a note: ' + title, log_category: 'ticket', auto_generated: true, log_date: new Date(nowMs).toISOString().substring(0, 10) }))]);
    await tellTicket(db, me, to, made, title, env, nowMs, to !== me);
  }
  var all = await ticketsOfEntry(db, me, event); var t = (all.list || []).filter(function (x) { return x.note === note; })[0] || null;
  return { ok: true, number: String(made.ticket_number || ''), list: all.list || null, ticket: t, already: made.made !== true && !!t && t.made_by !== me };
}

// On the ticket: the entry it came from. from = null when it did not come from one, or this person may not open the ticket.
// calendar = the person may use the Calendar: only then the title of the entry is said and there is a button.
export async function noteOfTicket(db, me, ticketId) {
  var id = low(ticketId); if (!ID.test(id)) { return no('bad'); }
  var got = await Promise.all([ask(db.from(NOTE_TICKETS).select(LINK_COLS).eq('ticket_id', id).limit(1)), ask(db.from('tickets').select(TICKET_COLS).eq('id', id).limit(1)), ticketRights(db, me)]);
  if (got[0].error) { return ticketsNotThere(got[0].error) ? { ok: true, from: null } : no('read'); } if (got[1].error) { return no('read'); }
  var link = (got[0].data || [])[0]; var ticket = plainTicket((got[1].data || [])[0]);
  if (!link || !ticket || !canUseModule(got[2], 'Tickets') || !canSeeTicket(ticket, low(me), isSuperCtx(got[2]))) { return { ok: true, from: null }; }
  var e = await ask(db.from('calendar_events').select('id, title, event_type, event_date, event_time, time_zone, all_day, assigned_to, attendees').eq('id', link.event_id).limit(1)); if (e.error) { return no('read'); }
  var ev = (e.data || [])[0]; if (!ev) { return { ok: true, from: null }; }
  var opens = canUseModule(got[2], 'Calendar') || peopleOf(ev).indexOf(low(me)) !== -1;
  return { ok: true, from: Object.assign({ by: low(link.made_by), at: link.made_at, type: ev.event_type }, opens ? { event: low(ev.id), title: ev.title, event_date: ev.event_date, event_time: ev.event_time, time_zone: ev.time_zone, all_day: ev.all_day } : {}) };
}
