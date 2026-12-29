// A ticket made from a message (Max, 27 Dec 2026), server side. The one place that reads and writes which ticket came from which message
// (hub_chat_tickets, sql/message-tickets.sql). Who closed the ticket, and when, is written there by the database itself, whatever screen closes it.
// Rules kept here: a ticket is made only by somebody who is in that conversation and may use Tickets; a private or confidential ticket shows
// its number and whether it is closed, nothing more, to whoever may not open it; and nobody reads a conversation through a ticket.
// Until the script was run: no button, no block, and nothing else in the Hub changes. Every function answers { ok, why, ... } and never throws.
// Server only. SWC-safe: var + string concatenation only.
import { CHAT_LINES, CHAT_TABLE, CHAT_LINE_COLS, isMember, cleanKey, isChatId } from './chats';
import { TICKET_LEVELS, TICKET_TEXT_MAX, TICKET_PEOPLE_MAX, cleanTitle, cleanDay, ticketPeopleOf } from './chat-tickets';
import { loadUserPermissions } from './server-permissions';
import { canSeeTicket, canUseModule, isSuperCtx, ticketAssignees } from './assistant-guard';
import { isActiveUser } from './active-users';
import { withFiles } from './chat-files-server';
import { ringTicketEvent } from './record-alerts-server';
import { goneNow, goneWhy } from './chat-removed-server'; // v55.83-AMF
import { chatGone, lineGone } from './chat-removed';

export var CHAT_TICKETS = 'hub_chat_tickets';
var LINK_COLS = 'id, chat_id, line_id, ticket_id, ticket_number, made_by, with_files, done, done_by, done_at';
var TICKET_COLS = 'id, ticket_number, status, assigned_to, additional_assignees, created_by, due_date, closed_by, closed_at, is_private, private_to, is_confidential';
export var OUTSIDE = ['accountant', 'client', 'customer', 'vendor']; // people outside the company never get a ticket of a conversation
var AGAIN_MS = 60000;      // a database where the script was not run is asked again after a minute
var MAY_MS = 60000;        // what a person may do is asked again after a minute
var WAIT_MS = 4000;        // the alert and the email go out while the person waits, at most this long: the ticket itself is saved already

function low(v) { return String(v || '').toLowerCase(); }
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
function notThere(e) { var c = String((e && e.code) || ''); return c === '42P01' || c === 'PGRST205' || c === 'PGRST202' || c === '42883'; }

var off = { at: 0 }; var may = {};
export function forgetTickets() { off = { at: 0 }; may = {}; } // for the tests
function isOff() { return off.at > 0 && Date.now() - off.at < AGAIN_MS; }
async function mayOf(db, me) {
  var k = low(me); var m = may[k];
  if (m && Date.now() - m.at < MAY_MS) { return m.ctx; }
  var ctx = await loadUserPermissions(db, me);
  if (!ctx || ctx.readError) { return ctx || null; } // never remembered
  if (Object.keys(may).length > 200) { may = {}; }
  may[k] = { at: Date.now(), ctx: ctx };
  return ctx;
}

// what the screen may know about one ticket. ticket undefined = it was deleted
function shown(link, ticket, ctx, me) {
  var out = { line: Number(link.line_id), number: String(link.ticket_number || ''), id: null, state: 'gone', status: '', who: [], due: null, by: null, at: null, made_by: low(link.made_by) };
  if (!ticket) { return out; }
  out.state = ticket.status === 'Closed' ? 'closed' : ticket.status === 'Resolved' ? 'resolved' : 'open';
  if (out.state !== 'open') { out.by = link.done ? link.done_by : ticket.closed_by; out.at = link.done ? link.done_at : ticket.closed_at; }
  if (!canUseModule(ctx, 'Tickets') || !canSeeTicket(ticket, low(me), isSuperCtx(ctx))) { out.hidden = true; return out; }
  out.id = ticket.id; out.status = String(ticket.status || ''); out.due = ticket.due_date || null; out.who = ticketAssignees(ticket).map(low);
  return out;
}
// ids of people are compared in small letters everywhere
function plain(t) { return t && Object.assign({}, t, { assigned_to: t.assigned_to ? low(t.assigned_to) : null, created_by: low(t.created_by), private_to: low(t.private_to) }); }

// The tickets of one conversation. The caller already knows that this person is in it. Answers { can, list }: can = this person gets the
// button; list = null when it could not be read now (the screen then keeps what it has).
export async function ticketsOfChat(db, me, chatId) {
  if (isOff()) { return { can: false, list: [] }; }
  var got = await Promise.all([ask(db.from(CHAT_TICKETS).select(LINK_COLS).eq('chat_id', low(chatId)).order('id', { ascending: true }).limit(300)), mayOf(db, me)]);
  if (got[0].error) { if (notThere(got[0].error)) { off = { at: Date.now() }; return { can: false, list: [] }; } return { can: undefined, list: null }; }
  off = { at: 0 };
  var links = got[0].data || []; var can = canUseModule(got[1], 'Tickets');
  if (!links.length) { return { can: can, list: [] }; }
  var newest = {}; links.forEach(function (l) { newest[l.line_id] = l; }); // a message whose ticket was deleted can have a newer one
  links = Object.keys(newest).map(function (k) { return newest[k]; });
  var t = await ask(db.from('tickets').select(TICKET_COLS).in('id', links.map(function (l) { return l.ticket_id; })).limit(300));
  if (t.error) { return { can: can, list: null }; }
  var by = {}; (t.data || []).forEach(function (x) { by[low(x.id)] = plain(x); });
  return { can: can, list: links.map(function (l) { return shown(l, by[low(l.ticket_id)], got[1], me); }) };
}

// who = one person, or everybody who gets it
async function tell(db, me, who, ticket, title, env, nowMs, made) {
  var jobs = [ringTicketEvent(db, me, ticket.ticket_id, 'assigned', env, nowMs)]; // it looks itself: once per ticket, only right after it was made
  if (made) {
    // read only now: that file opens the email connection as soon as it is read, and nothing else in Messages needs it
    jobs.push(import('./notify-server').then(function (n) { return n.notifyTicketAssignedServer([].concat(who), ticket.ticket_number + ' ' + title, me); }));
  }
  var t = null; var cap = new Promise(function (r) { t = setTimeout(r, WAIT_MS); });
  await Promise.race([Promise.all(jobs.map(function (j) { return Promise.resolve(j).catch(function () { return null; }); })), cap]);
  clearTimeout(t);
}
// May this person make tickets, and may the other one (or everybody in a list) get one? '' = yes, else why not.
export async function mayGive(db, me, who) {
  var ids = [].concat(who);
  var got = await Promise.all([loadUserPermissions(db, me), ask(db.from('users').select('id, role, active').in('id', ids).limit(ids.length))]);
  if (!got[0] || got[0].readError || got[1].error) { return 'read'; }
  if (!canUseModule(got[0], 'Tickets')) { return 'ticket_off'; }
  var fine = (got[1].data || []).filter(function (p) { return isActiveUser(p) && OUTSIDE.indexOf(low(p.role)) === -1; }).map(function (p) { return low(p.id); });
  return ids.every(function (id) { return fine.indexOf(low(id)) !== -1; }) ? '' : 'ticket_who';
}
// v55.83-ALY: the others who get it too. Only on a ticket that this very press made (also when its first answer was lost) and that has nobody
// added yet: what somebody changed on the ticket since then stays. false = it could not be written.
async function addOthers(db, me, made, key, more) {
  if (!more.length) { return true; }
  if (made.made !== true) {
    var mine = await ask(db.from(CHAT_TICKETS).select('ticket_id').eq('ticket_id', made.ticket_id).eq('made_by', me).eq('send_key', key).limit(1));
    if (mine.error) { return false; }
    if (!(mine.data || []).length) { return true; } // somebody else made it: it stays as it is
  }
  for (var i = 0; i < 2; i++) {
    var r = await ask(db.from('tickets').update({ additional_assignees: JSON.stringify(more) }).eq('id', made.ticket_id).is('additional_assignees', null).select('id'));
    if (!r.error) { return true; }
  }
  return false;
}
// Make it. b = { id (the conversation), line, title, text, who, more, due, level, only, files, key }. Answers { ok, why, ticket, already, alone }
// (already = somebody made one of this message before: that one is given back and no second one is made; more = who else gets it; alone = the
// ticket is made, but the others could not be added to it).
export async function ticketFromMessage(db, me, b, env, nowMs) {
  var key = cleanKey(b.key); var title = cleanTitle(b.title); var text = String(b.text == null ? '' : b.text).trim();
  var who = low(b.who); var line = Number(b.line); var level = String(b.level || 'medium');
  if (!isChatId(b.id) || !Number.isSafeInteger(line) || line < 1 || !key) { return { ok: false, why: 'bad' }; }
  if (!title) { return { ok: false, why: 'ticket_title' }; }
  if (text.length > TICKET_TEXT_MAX) { return { ok: false, why: 'ticket_long' }; }
  var all = ticketPeopleOf(who, b.more); var more = all.slice(1);
  if (!isChatId(who) || !all.every(isChatId) || all.length > TICKET_PEOPLE_MAX) { return { ok: false, why: 'ticket_who' }; }
  if (b.due && !cleanDay(b.due)) { return { ok: false, why: 'ticket_day' }; }
  if (!TICKET_LEVELS.some(function (l) { return l[0] === level; })) { return { ok: false, why: 'bad' }; }
  var bad = await mayGive(db, me, all) || await goneWhy(db, me, b.id, line); if (bad) { return { ok: false, why: bad }; }
  var r = await ask(db.rpc('hub_ticket_from_message', { p_me: me, p_chat: low(b.id), p_line: line, p_title: title, p_text: text, p_who: who, p_due: cleanDay(b.due), p_level: level, p_only: b.only === true, p_files: b.files === true, p_key: key }));
  if (r.error) {
    var m = String(r.error.message || '');
    return { ok: false, why: notThere(r.error) ? 'ticket_not_ready' : /ticket_not_yours/.test(m) ? 'not_yours' : /ticket_line/.test(m) ? 'ticket_line' : 'ticket_write' };
  }
  var made = Array.isArray(r.data) ? r.data[0] : r.data;
  if (!made || !made.ticket_id) { return { ok: false, why: 'ticket_write' }; }
  var added = await addOthers(db, me, made, key, more); // before the alert: it goes to everybody who is on the ticket
  if (made.made === true) { // the same notes that the Tickets screen leaves: the audit trail and the daily log
    await Promise.all([ask(db.from('audit_log').insert({ table_name: 'tickets', record_id: made.ticket_id, action: 'create', new_values: { ticket_number: made.ticket_number, title: title, from_message: line }, changed_by: me })),
      ask(db.from('daily_log').insert({ user_id: me, entry_text: 'Created ' + made.ticket_number + ' from a message' + (b.only === true ? ' [CONFIDENTIAL]' : ': ' + title), log_category: 'ticket', auto_generated: true, log_date: new Date().toISOString().substring(0, 10) }))]);
  }
  var told = (added ? all : [who]).filter(function (p) { return p !== low(me); });
  await tell(db, me, told, made, title, env, nowMs, made.made === true && told.length > 0);
  var now = await ticketsOfChat(db, me, b.id);
  var t = (now.list || []).filter(function (x) { return x.line === line; })[0] || null;
  return { ok: true, ticket: t, number: String(made.ticket_number || ''), already: made.made !== true && !!t && t.made_by !== low(me), alone: !added };
}

// On the ticket: the message it was made of. Answers { ok, from }: from = null when it was not made of one, or this person may not open the
// ticket. The way to the conversation (chat, line) is given only to the people in it; the files only when they were sent along with the ticket.
export async function messageOfTicket(db, me, ticketId) {
  if (!isChatId(ticketId)) { return { ok: false, why: 'bad' }; }
  if (isOff()) { return { ok: true, from: null }; }
  var got = await Promise.all([ask(db.from(CHAT_TICKETS).select(LINK_COLS).eq('ticket_id', low(ticketId)).limit(1)), ask(db.from('tickets').select(TICKET_COLS).eq('id', low(ticketId)).limit(1)), mayOf(db, me)]);
  if (got[0].error && notThere(got[0].error)) { off = { at: Date.now() }; return { ok: true, from: null }; }
  if (got[0].error || got[1].error) { return { ok: false, why: 'read' }; }
  var link = (got[0].data || [])[0]; var ticket = plain((got[1].data || [])[0]);
  if (!link || !ticket || !canUseModule(got[2], 'Tickets') || !canSeeTicket(ticket, low(me), isSuperCtx(got[2]))) { return { ok: true, from: null }; }
  var two = await Promise.all([ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS + ', send_key').eq('id', link.line_id).limit(1)), ask(db.from(CHAT_TABLE).select('id, people').eq('id', link.chat_id).limit(1))]);
  var l = (two[0].data || [])[0]; var chat = (two[1].data || [])[0];
  if (two[0].error || two[1].error || !l || !chat) { return { ok: false, why: 'read' }; }
  var gone = await goneNow(db); if (!gone) { return { ok: false, why: 'read' }; }
  if (chatGone(gone, link.chat_id) || lineGone(gone, link.line_id)) { return { ok: true, from: { by: low(l.person_id), at: l.at, removed: true } }; } // v55.83-AMF: the ticket stays; its message, the files of it and the way to it are gone
  var from = { by: low(l.person_id), at: l.at };
  if (link.with_files === true) {
    var f = (await withFiles(db, link.chat_id, [l]))[0] || {};
    if (f.files) { from.files = f.files; }
    if (f.files_failed) { from.files_failed = true; }
  }
  if (isMember(chat, me)) { from.chat = low(link.chat_id); from.line = Number(link.line_id); }
  return { ok: true, from: from };
}

// v55.83-ALU: a ticket made of a note in the calendar (note-tickets-server.js) goes the same way: these are the parts that both use.
export { mayOf as ticketRights, shown as shownTicket, plain as plainTicket, tell as tellTicket, notThere as ticketsNotThere, TICKET_COLS };
