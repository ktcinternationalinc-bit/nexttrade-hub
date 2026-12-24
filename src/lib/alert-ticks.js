// v55.83-AJA — ticks for the sender: THE RULES. Max 20 Dec 2026: "The sender cannot see whether a message reached the phone or was
// open. That's important." Whoever sends a team message, assigns or answers a ticket, or asks Max about a draft sees for each
// person how far the alert got: Sent, On the phone, Opened, with the time, or that the person has no phone with alerts on.
// This file has no browser and no database in it, so every rule is tested on its own. The lines come from the alert history the
// Hub already keeps (ALERT_LOG in phone-alerts.js); the server side is lib/alert-receipts-server.js.
//   rang     one line per person: the alert went out                                             (since AIC.2)
//   sent     one line per device whose phone service took it; refused = it did not                (since AIC.2)
//   armed    one line per device, written before sending: the fingerprint of that alert's own one-time token
//   reached  the device itself reported: the alert arrived
//   tapped   the device itself reported: the alert was tapped. A word of its own on purpose: 'opened' completes an alert in other
//            parts of the Hub, and a tap alone (signed out, or put down again) must not complete anything
//   opened   the person opened it in the Hub, signed in                                           (since AIC.2)
// Never more than is known: what no line says is said as not known. SWC-safe: var + string concatenation only.
import { isCarried } from './phone-alerts';

export var TICK_KINDS = ['rang', 'sent', 'refused', 'reached', 'tapped', 'opened']; // the lines the ticks are read from ('armed' is not needed: a report carries the name of its ring)
export var RECEIPT_KINDS = ['reached', 'tapped'];

// What a screen may ask about: MSG:<team message id>, TKT:<ticket id>, ASK:<order number of a draft>. '' = not one of these.
var UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
var ABOUT = new RegExp('^(?:(?:MSG|TKT):' + UUID + '|ASK:[1-9][0-9]{0,14})$');
export function tickSubject(v) {
  var s = String(v || '');
  var m = s.match(/^(MSG|TKT|ASK):(.+)$/i);
  s = m ? m[1].toUpperCase() + ':' + m[2].toLowerCase() : '';
  return ABOUT.test(s) ? s : '';
}

// Who may see a ticket: the same rule as the Tickets screen. The owner sees all; a private one only its person; a confidential one
// its creator and its people; every other ticket everyone.
export function maySeeTicket(ticket, who) {
  var t = ticket || {}; var w = who || {};
  if (!t.id || !w.userId) { return false; }
  if (w.role === 'super_admin') { return true; }
  if (t.is_private) { return t.private_to === w.userId; }
  if (t.is_confidential) {
    var extra = [];
    try { extra = JSON.parse(t.additional_assignees || '[]'); } catch (e) { extra = []; }
    return t.created_by === w.userId || t.assigned_to === w.userId || (Array.isArray(extra) && extra.indexOf(w.userId) !== -1);
  }
  return true;
}

function num(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
function started(e) { return Number(e.data && e.data.started) || 0; }
// The later of two rings is the one that STARTED later (a slow database can add the lines of two rings out of order).
function later(a, b) {
  if (started(a) > 0 && started(b) > 0 && started(a) !== started(b)) { return started(a) > started(b); }
  return num(a.id) > num(b.id);
}

// Which rings the person asking may see: the ones they sent themselves; the owner of the Hub all of them. Left out for everybody:
// a copy to a name that was added to the alert, and an alert that was passed on to the next person (neither was sent by them), and
// alerts to the person asking (their own phone is no news to them).
//
// A draft can be asked about more than once, so its rings are taken for ONE question only (askScope, below): one = { actor, person, since }.
export function ringsFor(events, who, one) {
  var w = who || {};
  return (events || []).filter(function (e) {
    if (!e || e.kind !== 'rang' || !e.person_id || e.person_id === w.userId) { return false; }
    var via = String((e.data && e.data.via) || '');
    if (via === 'copy' || via === 'passed') { return false; }
    if (one) { return !!one.actor && e.actor_id === one.actor && (!one.person || e.person_id === one.person) && new Date(e.at).getTime() >= one.since; }
    return w.role === 'super_admin' || (!!e.actor_id && (e.actor_id === w.userId || e.actor_id === w.authUserId));
  });
}

// Ask Max: which alert is worth a line now? Only one about the CURRENT question of the draft (the newest one; asks = its questions).
//   while it waits: whoever asked it sees whether the question arrived     once answered: whoever answered sees whether the answer arrived
// An older question on the same draft is history: what happened with it says nothing about this one. null = no line.
export function askScope(asks, who) {
  var a = null; var me = (who && who.userId) || '';
  (asks || []).forEach(function (x) { if (x && (!a || num(x.id) > num(a.id))) { a = x; } });
  if (!a || !me || a.closed_at) { return null; }
  var from = a.answered_at ? a.answered_at : a.asked_at;
  var since = new Date(from).getTime() - 2000; // the two times can come from two clocks
  if (!from || !(since > 0) || (a.answered_at ? a.answered_by : a.asked_by) !== me) { return null; }
  return { actor: me, person: a.answered_at ? a.asked_by : '', since: since };
}

// How far the newest of these rings got with one person:
//   { state, at, rang_at, on: 'phone' | 'computer', blind, apple }
//   state  opened   they opened it in the Hub after it rang          tapped   they tapped the alert (whether they read on is not known)
//          reached  it is on their phone or computer                 sent     the phone service took it; blind = no device that took it can report
//          (apple = one of those is an iPhone or iPad, which shows an alert about a record by itself and never tells us)
//          refused  no device of theirs could be reached             none     they have no device with alerts on
// null = it never rang for this person. Only the lines of THAT ring count: a late report about an older alert is not news about the newer one.
export function tickOf(events, rings, personId) {
  var ring = null;
  (rings || []).forEach(function (e) { if (e && e.person_id === personId && (!ring || later(e, ring))) { ring = e; } });
  if (!ring) { return null; }
  var name = String((ring.data && ring.data.ring) || '');
  var out = { state: Number(ring.data && ring.data.devices) > 0 ? 'refused' : 'none', at: ring.at, rang_at: ring.at, on: 'phone', blind: false, apple: false };
  var got = { sent: null, reached: null, tapped: null, opened: null };
  var canTell = false; var apple = false;
  var first = function (kind, e) { if (!got[kind] || num(e.id) < num(got[kind].id)) { got[kind] = e; } };
  (events || []).forEach(function (e) {
    if (!e || e.person_id !== personId || e.subject !== ring.subject) { return; }
    if (e.kind === 'opened') { if (num(e.id) > num(ring.id)) { first('opened', e); } return; }
    if (!name || String((e.data && e.data.ring) || '') !== name) { return; }
    if (e.kind === 'sent') { first('sent', e); if (!(e.data && e.data.blind)) { canTell = true; } if (/iPhone|iPad/i.test(String((e.data && e.data.device) || ''))) { apple = true; } }
    if (e.kind === 'reached' || e.kind === 'tapped') { first(e.kind, e); }
  });
  // a computer took it as well as the phone: the phone is what the sender wants to know about
  (events || []).forEach(function (e) {
    if (e && e.kind === 'reached' && e.person_id === personId && e.subject === ring.subject && name && String((e.data && e.data.ring) || '') === name
      && got.reached && !isCarried(got.reached.data && got.reached.data.device) && isCarried(e.data && e.data.device)) { got.reached = e; }
  });
  var step = got.opened ? 'opened' : got.tapped ? 'tapped' : got.reached ? 'reached' : got.sent ? 'sent' : '';
  if (!step) { return out; }
  out.state = step; out.at = got[step].at;
  if (step === 'reached' || step === 'tapped') { out.on = isCarried(got[step].data && got[step].data.device) ? 'phone' : 'computer'; }
  if (step === 'sent') { out.blind = !canTell; out.apple = out.blind && apple; }
  return out;
}

// Everybody the person asking rang about one thing: [{ id, t }], in the order they were first rung.
export function ticksOf(events, subject, who, one) {
  var mine = (events || []).filter(function (e) { return e && e.subject === subject; });
  var rings = ringsFor(mine, who, one);
  var ids = [];
  rings.slice().sort(function (a, b) { return num(a.id) - num(b.id); }).forEach(function (e) { if (ids.indexOf(e.person_id) === -1) { ids.push(e.person_id); } });
  return ids.map(function (id) { return { id: id, t: tickOf(mine, rings, id) }; }).filter(function (x) { return !!x.t; });
}

// Nothing more can happen: the screen stops asking.
export function tickFinal(t) { return !!t && t.state === 'opened'; }

// The solid block. tone: green = opened, blue = on the way and arrived, grey = sent, amber = needs attention
export function tickBlock(t) {
  var x = t || {};
  if (x.state === 'opened') { return { label: 'Opened', ar: 'اتفتح', tone: 'green' }; }
  if (x.state === 'tapped') { return { label: 'Tapped', ar: 'ضغط عليه', tone: 'blue' }; }
  if (x.state === 'reached') { return x.on === 'computer' ? { label: 'On the computer', ar: 'على الكمبيوتر', tone: 'blue' } : { label: 'On the phone', ar: 'على الموبايل', tone: 'blue' }; }
  if (x.state === 'sent') { return { label: 'Sent', ar: 'اتبعت', tone: 'grey' }; }
  if (x.state === 'refused') { return { label: 'Not reached', ar: 'ما وصلش', tone: 'amber' }; }
  return { label: 'No phone', ar: 'مفيش موبايل', tone: 'amber' };
}
// The words beside it: one short line. Only what the lines say.
export function tickLine(t, name, fmtWhen) {
  var x = t || {};
  var who = String(name || '').replace(/\s+/g, ' ').trim().substring(0, 40) || 'Someone';
  var at = '';
  try { at = x.at ? (fmtWhen ? String(fmtWhen(x.at)) : String(x.at).substring(0, 16).replace('T', ' ')) : ''; } catch (e) { at = ''; }
  var when = at ? ' · ' + at : '';
  if (x.state === 'sent') { return who + when + (x.apple ? ' · an iPhone cannot report back for this alert' : x.blind ? ' · whether it arrived is not known' : ' · the phone has not reported yet'); }
  if (x.state === 'refused') { return who + when + ' · it could not be sent to the phone. It waits in the Hub'; }
  if (x.state === 'none') { return who + ' · no phone with alerts on. It waits in the Hub'; }
  return who + when;
}
