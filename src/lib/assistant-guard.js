// Assistant lock-down (Max 8 Dec 2026: "Yes, start step 1"). The Hub assistant (Nadia / Jenna / Sara, /api/ask and /api/ask-v2)
// may only show or do what the signed-in person's OWN screens already let them. Server-side only. SWC-safe (var + concat).
//
//   • WHO: the routes resolve the caller from the verified sign-in token (verifiedCaller / assertPermission remember it per
//     request); the userId given here is that verified person, never the one the browser put in the body.
//   • WHAT THEY MAY SEE: the same rule as the menu (page.jsx visibleTabs). Tickets / Calendar / Shipping Rates are on unless the
//     super admin switched them OFF for that person; money screens (Sales, Treasury, Checks, Debts, Customers, Inventory) only with
//     an explicit ON. Private and confidential tickets follow the Tickets screen (canSeeTicket). Super admin: everything.
//   • WHAT THEY MAY CHANGE: each action has the rule of the screen that does the same thing (CHANGE_RULES below).
//   • NOTHING CHANGES WITHOUT A YES: the assistant only PROPOSES a change; the change runs when the person presses Yes, and is
//     checked again here at that moment (the screen sends the action back; the server never trusts that it was allowed before).
//   • A failed permission read refuses (fail closed). An outside accountant gets nothing from the assistant.
import { loadUserPermissions, assertPermission } from './server-permissions.js';
import { isAccountantRole } from './accountant-fence.js';
import { bothTimes } from './meeting-clock.js'; // v55.83-ALK: a time is always said on both clocks

export var NOT_DONE = 'Not done — ';

function on(ctx, name) { return !!(ctx && ctx.mp && ctx.mp[name] === true); }
function off(ctx, name) { return !!(ctx && ctx.deny && ctx.deny[name] === true); }
export function isSuperCtx(ctx) { return !!(ctx && ctx.isSuperAdmin === true); }
// the Tickets screen's "admin" (isAdminRole): admin or super admin; owner counts as admin everywhere else in the Hub
export function isAdminCtx(ctx) { var r = ctx && ctx.role; return r === 'super_admin' || r === 'admin' || r === 'owner'; }
function usable(ctx) { return !!ctx && !(ctx.readError && !isSuperCtx(ctx)) && !(!isSuperCtx(ctx) && isAccountantRole(ctx.role)); }

// Screens that are open unless switched OFF for the person (page.jsx: no explicit row → shown)
export function canUseModule(ctx, name) {
  if (!usable(ctx)) { return false; }
  if (isSuperCtx(ctx)) { return true; }
  return !off(ctx, name);
}
// Money screens: only with an explicit ON under one of the names (page.jsx: no explicit row → hidden, admin included)
export function canSeeMoneyModule(ctx, names) {
  if (!usable(ctx)) { return false; }
  if (isSuperCtx(ctx)) { return true; }
  var list = Array.isArray(names) ? names : [names];
  var i;
  for (i = 0; i < list.length; i++) { if (off(ctx, list[i])) { return false; } }
  for (i = 0; i < list.length; i++) { if (on(ctx, list[i])) { return true; } }
  return false;
}
// What the assistant may read for this person (one place, used by both routes)
export function readScope(ctx) {
  return {
    tickets: canUseModule(ctx, 'Tickets'),
    calendar: canUseModule(ctx, 'Calendar'),
    shipping: canUseModule(ctx, 'Shipping Rates'),
    // v55.83-AFJ (Max 9 Dec): nothing of the Egypt business without the Egypt Treasury switch — Sales / Checks / Debts need it too
    sales: canSeeMoneyModule(ctx, ['Treasury']) && canSeeMoneyModule(ctx, ['Sales']),
    treasury: canSeeMoneyModule(ctx, ['Treasury']),
    checks: canSeeMoneyModule(ctx, ['Treasury']) && canSeeMoneyModule(ctx, ['Checks', 'Treasury']),
    debts: canSeeMoneyModule(ctx, ['Treasury']) && canSeeMoneyModule(ctx, ['Debts']),
    customers: canSeeMoneyModule(ctx, ['Customers']),
    inventory: canSeeMoneyModule(ctx, ['Inventory']),
    team: isSuperCtx(ctx) // sign-ins, team profiles, everyone's tickets / log: super admin only (unchanged)
  };
}

// ---- tickets: the Tickets screen's rules (TicketsTab canSeeTicket / canEditTicketContent) ----
export function ticketAssignees(t) {
  var list = [];
  if (t && t.assigned_to) { list.push(t.assigned_to); }
  try {
    var extra = t && t.additional_assignees;
    if (typeof extra === 'string') { extra = JSON.parse(extra || '[]'); }
    if (Array.isArray(extra)) { extra.forEach(function (x) { if (x && list.indexOf(x) < 0) { list.push(x); } }); }
  } catch (e) { /* bad list = no extra assignees */ }
  return list;
}
export function canSeeTicket(t, userId, isSuperAdmin) {
  if (!t) { return false; }
  if (isSuperAdmin === true) { return true; }
  if (t.is_private) { return !!userId && t.private_to === userId; }
  if (t.is_confidential) { return !!userId && (t.created_by === userId || ticketAssignees(t).indexOf(userId) >= 0); }
  return true;
}
export function filterVisibleTickets(rows, userId, isSuperAdmin) {
  return (rows || []).filter(function (t) { return canSeeTicket(t, userId, isSuperAdmin); });
}
export function canChangeTicket(ctx, t, userId) {
  if (!canUseModule(ctx, 'Tickets')) { return { ok: false, error: 'the Tickets screen is switched off for you.' }; }
  if (!canSeeTicket(t, userId, isSuperCtx(ctx))) { return { ok: false, error: 'that ticket is not one you can open.' }; }
  if (isAdminCtx(ctx)) { return { ok: true }; }
  if (t.created_by === userId || ticketAssignees(t).indexOf(userId) >= 0) { return { ok: true }; }
  return { ok: false, error: 'only the person who opened the ticket, its assignees or an admin can change it.' };
}
// ---- calendar: your own events (made by you or for you), or an admin ----
export function canChangeEvent(ctx, ev, userId) {
  if (!canUseModule(ctx, 'Calendar')) { return { ok: false, error: 'the Calendar is switched off for you.' }; }
  if (!ev) { return { ok: false, error: 'no matching event.' }; }
  if (isAdminCtx(ctx)) { return { ok: true }; }
  if (ev.created_by === userId || ev.assigned_to === userId) { return { ok: true }; }
  return { ok: false, error: 'that event belongs to someone else — ask them or an admin.' };
}

// ---- the changes the assistant can propose; each runs only after the person's Yes ----
export var CHANGE_ACTIONS = {
  create_ticket: 'Create a ticket', update_ticket: 'Change a ticket',
  create_event: 'Add a calendar event', update_event: 'Move or change a calendar event', delete_event: 'Cancel a calendar event',
  add_meeting_notes: 'Add meeting notes',
  create_reminder: 'Post a reminder', create_personal_reminder: 'Set a personal reminder',
  send_team_message: 'Send a team message',
  create_rate: 'Log a shipping rate',
  flag_invoice: 'Flag an invoice'
};
export function isChangeAction(type) { return Object.prototype.hasOwnProperty.call(CHANGE_ACTIONS, String(type || '')); }

function clockWords(a) { return a.due_time ? ' at ' + String(a.due_time).substring(0, 5) + (a.time_zone === 'America/New_York' ? ' New York time' : a.time_zone === 'Africa/Cairo' ? ' Cairo time' : '') : ''; } // v55.83-ALQ
function reminderTargets(a) {
  var t = a && (a.target_users || a.assigned_to);
  if (!t) { return ['all']; }
  if (Array.isArray(t)) { return t.map(String); }
  return [String(t)];
}

// Pure rule (no database): may this person ask for this change at all? Row checks (which ticket / event) run where the row is read.
export function changeRule(ctx, action, userId) {
  var type = action && action.type;
  if (!usable(ctx)) {
    if (ctx && ctx.readError) { return { ok: false, status: 503, error: 'your permissions could not be read right now. Nothing was changed — try again.' }; }
    return { ok: false, status: 403, error: 'the assistant cannot make changes for this sign-in.' };
  }
  if (!isChangeAction(type)) { return { ok: false, status: 400, error: 'the assistant does not know how to "' + String(type || 'nothing') + '".' }; }
  if (type === 'create_ticket' || type === 'update_ticket') {
    if (!canUseModule(ctx, 'Tickets')) { return { ok: false, status: 403, error: 'the Tickets screen is switched off for you.' }; }
    return { ok: true };
  }
  if (type === 'create_event' || type === 'update_event' || type === 'delete_event' || type === 'add_meeting_notes') {
    if (!canUseModule(ctx, 'Calendar')) { return { ok: false, status: 403, error: 'the Calendar is switched off for you.' }; }
    return { ok: true };
  }
  if (type === 'create_personal_reminder') { return { ok: true }; }
  if (type === 'create_reminder') {
    var targets = reminderTargets(action);
    // Named people (yourself or teammates) = allowed for everyone: Max's "everyone can send to everyone" rule for the assistant.
    // The WHOLE team ("all" / no one named) = a pinned team reminder, like Post Reminder on the home screen: admins or the switch.
    var wholeTeam = targets.length === 0 || targets.some(function (x) { return String(x).toLowerCase() === 'all'; });
    if (!wholeTeam) { return { ok: true }; }
    if (isAdminCtx(ctx) || (on(ctx, 'Post Reminders') && !off(ctx, 'Post Reminders'))) { return { ok: true }; }
    return { ok: false, status: 403, error: 'a reminder for the whole team needs the "Post Reminders" switch. You can still set one for yourself or for named people.' };
  }
  if (type === 'send_team_message') {
    var to = action.target_user_id;
    if (!to || String(to) === 'all' || Array.isArray(to)) { return { ok: false, status: 400, error: 'a team message goes to one person — name who.' }; }
    return { ok: true };
  }
  if (type === 'create_rate') {
    if (!isAdminCtx(ctx)) { return { ok: false, status: 403, error: 'only admins can log shipping rates, because rates feed customer quotes.' }; }
    if (!canUseModule(ctx, 'Shipping Rates')) { return { ok: false, status: 403, error: 'the Shipping Rates screen is switched off for you.' }; }
    return { ok: true };
  }
  if (type === 'flag_invoice') {
    // v55.83-AFJ (Max 9 Dec): an Egypt invoice — never without the Egypt Treasury switch (no invoices.edit fallback either)
    if (!canSeeMoneyModule(ctx, ['Treasury'])) { return { ok: false, status: 403, error: 'flagging an invoice needs the Egypt "Treasury" switch — invoices belong to the Egypt business.' }; }
    // the Sales screen's own edit rule (page.jsx canEditInvoices): super admin, "Edit Invoices" or "Sales" switched ON
    if (canSeeMoneyModule(ctx, ['Edit Invoices', 'Sales'])) { return { ok: true }; }
    return { ok: false, status: 403, error: 'flagging an invoice needs the "Edit Invoices" or "Sales" switch.', tryPerm: 'invoices.edit' };
  }
  return { ok: false, status: 400, error: 'unknown change.' };
}

// The one server check for a change (proposal time AND at the Yes). Loads the person's switches with the same reader the
// permission check uses; flag_invoice also accepts the canonical "invoices.edit" through assertPermission (verified sign-in).
export async function checkAssistantAction(db, userId, action, request) {
  if (!userId) { return { ok: false, status: 401, error: NOT_DONE + 'sign in again — the assistant could not confirm who you are.' }; }
  var ctx = await loadUserPermissions(db, userId);
  var rule = changeRule(ctx, action, userId);
  if (!rule.ok && rule.tryPerm && usable(ctx)) {
    var perm = await assertPermission(db, userId, rule.tryPerm, request);
    if (perm && perm.ok) { return { ok: true, ctx: ctx }; }
  }
  if (!rule.ok) { return { ok: false, status: rule.status || 403, error: NOT_DONE + rule.error, ctx: ctx }; }
  return { ok: true, ctx: ctx };
}

// Plain words for the Yes / No card
function nameOf(users, id) {
  if (!id) { return ''; }
  if (String(id) === 'all') { return 'everyone'; }
  var u = (users || []).find(function (x) { return x && x.id === id; });
  return (u && u.name) || 'a team member';
}
export function describeAssistantAction(a, users) {
  var t = a && a.type;
  var s = function (v) { return String(v == null ? '' : v).substring(0, 160); };
  if (t === 'create_ticket') { return 'Create ticket “' + s(a.title) + '”' + (a.assigned_to ? ' for ' + nameOf(users, a.assigned_to) : '') + (a.due_date ? ', due ' + s(a.due_date) : '') + (a.priority ? ', priority ' + s(a.priority) : ''); }
  if (t === 'update_ticket') {
    var ch = [];
    if (a.status) { ch.push('status → ' + s(a.status)); }
    if (a.priority) { ch.push('priority → ' + s(a.priority)); }
    if (a.assigned_to) { ch.push('give it to ' + nameOf(users, a.assigned_to)); }
    if (a.due_date !== undefined) { ch.push('due → ' + (a.due_date ? s(a.due_date) : 'none')); }
    if (a.new_title) { ch.push('title → “' + s(a.new_title) + '”'); }
    if (a.description !== undefined) { ch.push('new description'); }
    if (a.add_comment || a.comment) { ch.push('add a note'); }
    return 'Change ticket ' + s(a.ticket_number || a.title || '') + (ch.length ? ': ' + ch.join(', ') : '');
  }
  if (t === 'create_event') { return 'Add “' + s(a.title) + '” to the calendar on ' + s(a.event_date) + (a.event_time ? ' at ' + (bothTimes(a) || s(a.event_time)) : '') + (a.assigned_to ? ' for ' + nameOf(users, a.assigned_to) : ''); }
  if (t === 'update_event') { return 'Change the event “' + s(a.title_match || a.event_id || '') + '”' + (a.new_event_date ? ' → ' + s(a.new_event_date) : '') + (a.new_event_time ? ' at ' + (a.time_zone && bothTimes({ event_date: a.new_event_date || a.event_date, event_time: a.new_event_time, time_zone: a.time_zone }) || s(a.new_event_time)) : '') + (a.new_title ? ', new title “' + s(a.new_title) + '”' : ''); }
  if (t === 'delete_event') { return 'Cancel the event “' + s(a.title_match || a.event_id || '') + '”' + (a.event_date ? ' on ' + s(a.event_date) : ''); }
  if (t === 'add_meeting_notes') { return 'Add notes to the meeting “' + s(a.event_title || a.event_id || '') + '”'; }
  if (t === 'create_reminder') { return 'Reminder for ' + reminderTargets(a).map(function (x) { return nameOf(users, x); }).join(', ') + ': “' + s(a.task || a.title) + '”' + (a.due_date ? ' on ' + s(a.due_date) : '') + clockWords(a); }
  if (t === 'create_personal_reminder') { return 'Reminder in your calendar: “' + s(a.task) + '”' + (a.due_date ? ' on ' + s(a.due_date) : '') + clockWords(a); }
  if (t === 'send_team_message') { return 'Message to ' + nameOf(users, a.target_user_id) + ': “' + s(a.message || a.content) + '”' + (a.urgent ? ' (urgent)' : ''); }
  if (t === 'create_rate') { return 'Log rate ' + s(a.vendor_name) + ' ' + s(a.origin) + ' → ' + s(a.destination) + ' ' + s(a.currency || 'USD') + ' ' + s(a.rate_amount); }
  if (t === 'flag_invoice') { return 'Flag invoice ' + s(a.order_number || a.invoice_id) + ' as ' + (a.flag === 'priority' ? 'priority' : 'at risk'); }
  return CHANGE_ACTIONS[t] || 'Change';
}
// What the screen gets back instead of a done change: the action itself (sent back with the Yes) and the plain words
export function proposalFor(action, users) {
  return { action: action, summary: describeAssistantAction(action, users), label: CHANGE_ACTIONS[action && action.type] || 'Change' };
}

// Sign-in log (login_events: occurred_at, event_type, user_id). One row per user: last seen, sign-ins in the window, last event.
export function summarizeLoginEvents(rows) {
  var byUser = {};
  (rows || []).forEach(function (ev) {
    if (!ev || !ev.user_id) { return; }
    var at = ev.occurred_at;
    var cur = byUser[ev.user_id];
    if (!cur) { cur = byUser[ev.user_id] = { last_seen: at, last_event: ev.event_type, logins: 0 }; }
    else if (at && (!cur.last_seen || at > cur.last_seen)) { cur.last_seen = at; cur.last_event = ev.event_type; }
    if (ev.event_type === 'login') { cur.logins++; }
  });
  return byUser;
}
