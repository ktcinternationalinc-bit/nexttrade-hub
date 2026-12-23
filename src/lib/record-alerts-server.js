// v55.83-AIG — alerts about a record that is not a draft invoice: a ticket (assigned to someone, answered) and a wire that waits for
// a signature. Max 20 Dec 2026, asked which other events should ring a phone and pop up on the screen: "1 and 2".
// Everything here is an extra on top of the work itself: it never throws, it changes no ticket and no wire, and it rings through
// ringPeople like every other alert (so each one is written down, pops up in the Hub and is listed under Home → Phone alerts).
// The people are always worked out here from the Hub's own records, never taken from the screen.
import { ringPeople } from './phone-alerts-server';
import { ALERT_LOG, ticketPush, ticketCopyPush, ticketPeople, wirePush, isRecordId, TICKET_EVENT_MS, RING_AGAIN_MS } from './phone-alerts';
import { loadUserPermissions, userHasPermission } from './server-permissions';
import { permFamily } from './permission-aliases';
import { alertPeople, ticketCopies } from './alert-rules-server'; // v55.83-AIJ — who gets it is Max's own list (Set-up → Alerts & messages); with no list saved, exactly the people below

export var WIRE_ALERT_WAIT_MS = 6000; // a wire action waits at most this long for the alerts to leave, then answers anyway
var TICKET_COLS = 'id, ticket_number, priority, assigned_to, additional_assignees, created_by, is_private, is_confidential, created_at';

// the active people among these ids, and everybody's name: { ok, active: [ids], names: { id: name } }
async function activePeople(db, ids) {
  try {
    if (!ids.length) { return { ok: true, active: [], names: {} }; }
    var u = await db.from('users').select('id, name, active').in('id', ids).limit(200);
    if (!u || u.error) { return { ok: false, active: [], names: {} }; }
    var active = []; var names = {};
    (u.data || []).forEach(function (x) { if (!x || !x.id) { return; } names[x.id] = x.name || ''; if (x.active !== false) { active.push(x.id); } });
    return { ok: true, active: active, names: names };
  } catch (e) { return { ok: false, active: [], names: {} }; }
}

// the people who were already rung for this very alert a moment ago (a double press, two open screens): { id: true }
async function rungJustNow(db, subject, what, sinceMs) {
  var out = {};
  try {
    var r = await db.from(ALERT_LOG).select('person_id, data, at').eq('subject', subject).eq('kind', 'rang').gte('at', new Date(sinceMs).toISOString()).limit(300);
    if (!r || r.error) { return out; }
    (r.data || []).forEach(function (e) { if (e && e.person_id && e.data && e.data.what === what) { out[e.person_id] = true; } });
  } catch (e2) { /* not known: ring */ }
  return out;
}

// A ticket was just given to someone, or just answered. actorId = the verified signed-in person; what = 'assigned' | 'reply';
// only = (assigned) ring just these helpers, the ones added now. Answers { ok, people, devices, delivered, note } and never throws.
// It rings only for something the Hub's records show this person did on this ticket in the last 10 minutes: they opened the
// ticket (assigned), the Hub wrote its note that they gave it to someone (assigned), or they wrote a reply (reply). A reply
// cannot be passed off as "assigned to you", and a line dated in the future counts for nothing.
export async function ringTicketEvent(db, actorId, ticketId, what, env, nowMs, only) {
  var out = { ok: true, people: 0, devices: 0, delivered: 0, note: '' };
  try {
    var id = String(ticketId || '').toLowerCase();
    if (!actorId || !isRecordId(id) || (what !== 'assigned' && what !== 'reply')) { out.ok = false; out.note = 'bad'; return out; }
    var now = Number(nowMs) || Date.now();
    var r = await db.from('tickets').select(TICKET_COLS).eq('id', id).limit(1);
    if (!r || r.error) { out.ok = false; out.note = 'read'; return out; }
    var t = (r.data || [])[0];
    if (!t) { out.note = 'no_ticket'; return out; }
    // a list of people was named: only those of them who are on the ticket (a list with nobody valid in it rings nobody)
    var wanted = Array.isArray(only) ? only.filter(function (x) { return isRecordId(x); }).slice(0, 30) : null;
    var people = ticketPeople(t, actorId, what, wanted);
    if (!people.length && (what !== 'reply' || t.is_private === true)) { out.note = 'nobody'; return out; } // v55.83-AIJ: a reply can still go to the names added to that alert
    var openedAt = new Date(t.created_at).getTime();
    var fresh = what === 'assigned' && t.created_by === actorId && isFinite(openedAt) && now - openedAt <= TICKET_EVENT_MS && now - openedAt > -60000;
    if (!fresh) {
      var since = new Date(now - TICKET_EVENT_MS).toISOString();
      var until = new Date(now + 60000).toISOString();
      // a reply is a line the person wrote; "assigned" is the note the Hub adds when a ticket is given to someone
      var c = await db.from('ticket_comments').select('id, is_system, created_at').eq('ticket_id', id).eq('created_by', actorId).eq('is_system', what !== 'reply').gte('created_at', since).lte('created_at', until).limit(1);
      if (!c || c.error) { out.ok = false; out.note = 'read'; return out; }
      if (!(c.data || []).length) { out.note = 'not_fresh'; return out; }
    }
    // v55.83-AIJ — the names added to this alert, and whether it is switched on at all
    var added = await ticketCopies(db, what === 'reply' ? 'ticket_reply' : 'ticket_assigned', t, actorId, people);
    if (!added.on) { out.note = 'off'; return out; }
    if (!people.length && !added.people.length) { out.note = 'nobody'; return out; }
    var who = await activePeople(db, people.concat(added.people, [actorId]));
    if (!who.ok) { out.ok = false; out.note = 'read'; return out; }
    var push = ticketPush(what, t, who.names[actorId] || '');
    var done = await rungJustNow(db, 'TKT:' + id, push.kind, now - RING_AGAIN_MS);
    var toldTo = who.names[people[0]] || ''; // v55.83-AIJ: who the ticket was given to, for the added names
    var mine = function (p) { return who.active.indexOf(p) !== -1 && !done[p]; };
    people = people.filter(mine);
    var copies = added.people.filter(mine);
    if (!people.length && !copies.length) { out.note = 'nobody'; return out; }
    push.event = what + ':' + now; // one event, also when it rings in two parts
    var rr = people.length ? await ringPeople(db, people, push, env, { actorId: actorId }) : { devices: 0, delivered: 0 };
    out.people = people.length; out.devices = rr.devices; out.delivered = rr.delivered;
    if (copies.length) {
      var rc = await ringPeople(db, copies, Object.assign(ticketCopyPush(what, t, who.names[actorId] || '', toldTo), { event: push.event }), env, { actorId: actorId });
      out.people += copies.length; out.devices += rc.devices; out.delivered += rc.delivered;
    }
    return out;
  } catch (err) { out.ok = false; out.note = 'error'; return out; }
}

// Everyone who may sign a wire: active, with Accounting open to them and "Wires: Sign Off". skip = ids left out.
// One read finds the few people who have the sign-off switch on at all (it is never given by a role: only the owner, or a person
// it was switched on for); the Hub's full permission rules are then asked only about those few.
export async function wireSigners(db, skip) {
  try {
    var u = await db.from('users').select('id, name, role, active').limit(500);
    if (!u || u.error) { return { ok: false, people: [], names: {} }; }
    var has = {};
    try {
      var m = await db.from('module_permissions').select('user_id').in('module_name', permFamily('wires.signoff')).eq('has_access', true).limit(1000);
      if (m && !m.error) { (m.data || []).forEach(function (r) { if (r && r.user_id) { has[r.user_id] = true; } }); }
    } catch (eM) { /* not known: only the owner counts */ }
    var names = {}; var list = [];
    (u.data || []).forEach(function (x) {
      if (!x || !x.id) { return; }
      names[x.id] = x.name || '';
      if (x.active !== false && (skip || []).indexOf(x.id) === -1 && (x.role === 'super_admin' || has[x.id])) { list.push(x.id); }
    });
    var ctxs = await Promise.all(list.slice(0, 60).map(function (id) { return loadUserPermissions(db, id).then(function (ctx) { return { id: id, ctx: ctx }; }, function () { return { id: id, ctx: null }; }); }));
    var people = [];
    ctxs.forEach(function (x) { if (x.ctx && userHasPermission(x.ctx, 'accounting.clickbooks.access') && userHasPermission(x.ctx, 'wires.signoff')) { people.push(x.id); } });
    return { ok: true, people: people, names: names };
  } catch (e) { return { ok: false, people: [], names: {} }; }
}

// A wire now waits for a signature: ring the people who may sign it. slot 1 = it just passed its check (not the person who ran
// the check: they are on the wire already); slot 2 = the first signature was just written (not the first signer, who may not sign
// second, and it names them). The 1st signature is asked for once per round: a wire that was already rung about since its last
// first signature (or in the last two weeks, when it never had one) is not rung about again, and nothing more is read. It is
// still on those people's Waiting list. Answers { ok, people, devices, delivered } and never throws.
export async function ringWireSigners(db, pkg, slot, actorId, env, nowMs) {
  var out = { ok: true, people: 0, devices: 0, delivered: 0, note: '' };
  try {
    var p = pkg || {};
    var id = String(p.id || '').toLowerCase();
    if (!isRecordId(id) || (slot !== 1 && slot !== 2)) { out.ok = false; out.note = 'bad'; return out; }
    var now = Number(nowMs) || Date.now();
    if (slot === 1) {
      var last = new Date(p.signoff1_at || 0).getTime();
      var round = await rungJustNow(db, 'WIRE:' + id, 'wire_sign_1', (isFinite(last) && last > 0 ? last : now - 14 * 24 * 60 * 60 * 1000));
      if (Object.keys(round).length) { out.note = 'already'; return out; }
    }
    var s = await wireSigners(db, [actorId]);
    if (!s.ok) { out.ok = false; out.note = 'read'; return out; }
    // v55.83-AIJ — of the people who may sign, the ones on Max's list. The person who just did the step before (slot 2: the first signer) never gets it.
    var w = await alertPeople(db, slot === 2 ? 'wire_sign_2' : 'wire_sign_1', s.people, { may: s.people, skip: [actorId] });
    if (!w.on) { out.note = 'off'; return out; }
    var people = w.people;
    if (!people.length) { out.note = 'nobody'; return out; }
    var push = wirePush(slot, p, slot === 2 ? (s.names[actorId] || '') : '');
    var rr = await ringPeople(db, people, push, env, { actorId: actorId });
    out.people = people.length; out.devices = rr.devices; out.delivered = rr.delivered;
    return out;
  } catch (err) { out.ok = false; out.note = 'error'; return out; }
}

// The same, for a route that must answer soon: it waits for the alerts at most WIRE_ALERT_WAIT_MS and never throws.
export function alertWireSigners(db, pkg, slot, actorId, env, waitMs, nowMs) {
  var limit = Number(waitMs) > 0 ? Number(waitMs) : WIRE_ALERT_WAIT_MS;
  return new Promise(function (resolve) {
    var settled = false;
    var end = function (v) { if (!settled) { settled = true; resolve(v); } };
    var timer = setTimeout(function () { end({ ok: false, people: 0, devices: 0, delivered: 0, note: 'slow' }); }, limit);
    ringWireSigners(db, pkg, slot, actorId, env, nowMs).then(function (v) { clearTimeout(timer); end(v); }, function () { clearTimeout(timer); end({ ok: false, people: 0, devices: 0, delivered: 0, note: 'error' }); });
  });
}
