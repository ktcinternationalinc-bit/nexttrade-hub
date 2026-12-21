// v55.83-AIG — alerts about a record that is not a draft invoice: a ticket (assigned to someone, answered) and a wire that waits for
// a signature. Max 20 Dec 2026, asked which other events should ring a phone and pop up on the screen: "1 and 2".
// Everything here is an extra on top of the work itself: it never throws, it changes no ticket and no wire, and it rings through
// ringPeople like every other alert (so each one is written down, pops up in the Hub and is listed under Home → Phone alerts).
// The people are always worked out here from the Hub's own records, never taken from the screen.
import { ringPeople } from './phone-alerts-server';
import { ALERT_LOG, ticketPush, ticketPeople, wirePush, isRecordId, TICKET_EVENT_MS, RING_AGAIN_MS } from './phone-alerts';
import { loadUserPermissions, userHasPermission } from './server-permissions';

export var WIRE_ALERT_WAIT_MS = 6000; // a wire action waits at most this long for the alerts to leave, then answers anyway
var TICKET_COLS = 'id, ticket_number, priority, assigned_to, additional_assignees, created_by, is_private, created_at';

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
// ticket, or they wrote a line on it (a reply, or the note the Hub adds when a helper is added).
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
    var wanted = Array.isArray(only) ? only.filter(function (x) { return isRecordId(x); }).slice(0, 30) : [];
    var people = ticketPeople(t, actorId, what, wanted);
    if (!people.length) { out.note = 'nobody'; return out; }
    var openedAt = new Date(t.created_at).getTime();
    var fresh = what === 'assigned' && t.created_by === actorId && isFinite(openedAt) && now - openedAt <= TICKET_EVENT_MS && now - openedAt > -60000;
    if (!fresh) {
      var since = new Date(now - TICKET_EVENT_MS).toISOString();
      var c = db.from('ticket_comments').select('id, is_system, created_at').eq('ticket_id', id).eq('created_by', actorId).gte('created_at', since);
      if (what === 'reply') { c = c.eq('is_system', false); } // a reply is a line the person wrote, not a note the Hub added
      c = await c.limit(1);
      if (!c || c.error) { out.ok = false; out.note = 'read'; return out; }
      if (!(c.data || []).length) { out.note = 'not_fresh'; return out; }
    }
    var who = await activePeople(db, people.concat([actorId]));
    if (!who.ok) { out.ok = false; out.note = 'read'; return out; }
    var push = ticketPush(what, t, who.names[actorId] || '');
    var done = await rungJustNow(db, 'TKT:' + id, push.kind, now - RING_AGAIN_MS);
    people = people.filter(function (p) { return who.active.indexOf(p) !== -1 && !done[p]; });
    if (!people.length) { out.note = 'nobody'; return out; }
    var rr = await ringPeople(db, people, push, env, { actorId: actorId });
    out.people = people.length; out.devices = rr.devices; out.delivered = rr.delivered;
    return out;
  } catch (err) { out.ok = false; out.note = 'error'; return out; }
}

// Everyone who may sign a wire: active, with Accounting open to them and "Wires: Sign Off". skip = ids left out.
export async function wireSigners(db, skip) {
  try {
    var u = await db.from('users').select('id, name, active').limit(500);
    if (!u || u.error) { return { ok: false, people: [], names: {} }; }
    var names = {}; var list = [];
    (u.data || []).forEach(function (x) { if (!x || !x.id) { return; } names[x.id] = x.name || ''; if (x.active !== false && (skip || []).indexOf(x.id) === -1) { list.push(x.id); } });
    var ctxs = await Promise.all(list.slice(0, 200).map(function (id) { return loadUserPermissions(db, id).then(function (ctx) { return { id: id, ctx: ctx }; }, function () { return { id: id, ctx: null }; }); }));
    var people = [];
    ctxs.forEach(function (x) { if (x.ctx && userHasPermission(x.ctx, 'accounting.clickbooks.access') && userHasPermission(x.ctx, 'wires.signoff')) { people.push(x.id); } });
    return { ok: true, people: people, names: names };
  } catch (e) { return { ok: false, people: [], names: {} }; }
}

// A wire now waits for a signature: ring the people who may sign it. slot 1 = it just passed its check (not the person who ran
// the check: they are on the wire already); slot 2 = the first signature was just written (not the first signer, who may not sign
// second, and it names them). A wire that was already rung about for the 1st signature since its last first signature is not rung
// about again (it is still on those people's Waiting list). Answers { ok, people, devices, delivered } and never throws.
export async function ringWireSigners(db, pkg, slot, actorId, env) {
  var out = { ok: true, people: 0, devices: 0, delivered: 0, note: '' };
  try {
    var p = pkg || {};
    var id = String(p.id || '').toLowerCase();
    if (!isRecordId(id) || (slot !== 1 && slot !== 2)) { out.ok = false; out.note = 'bad'; return out; }
    var s = await wireSigners(db, [actorId]);
    if (!s.ok) { out.ok = false; out.note = 'read'; return out; }
    var people = s.people;
    var push = wirePush(slot, p, slot === 2 ? (s.names[actorId] || '') : '');
    if (slot === 1) {
      var last = new Date(p.signoff1_at || 0).getTime();
      var done = await rungJustNow(db, 'WIRE:' + id, push.kind, (isFinite(last) && last > 0 ? last : Date.now() - 14 * 24 * 60 * 60 * 1000));
      people = people.filter(function (x) { return !done[x]; });
    }
    if (!people.length) { out.note = 'nobody'; return out; }
    var rr = await ringPeople(db, people, push, env, { actorId: actorId });
    out.people = people.length; out.devices = rr.devices; out.delivered = rr.delivered;
    return out;
  } catch (err) { out.ok = false; out.note = 'error'; return out; }
}

// The same, for a route that must answer soon: it waits for the alerts at most WIRE_ALERT_WAIT_MS and never throws.
export function alertWireSigners(db, pkg, slot, actorId, env, waitMs) {
  var limit = Number(waitMs) > 0 ? Number(waitMs) : WIRE_ALERT_WAIT_MS;
  return new Promise(function (resolve) {
    var settled = false;
    var end = function (v) { if (!settled) { settled = true; resolve(v); } };
    var timer = setTimeout(function () { end({ ok: false, people: 0, devices: 0, delivered: 0, note: 'slow' }); }, limit);
    ringWireSigners(db, pkg, slot, actorId, env).then(function (v) { clearTimeout(timer); end(v); }, function () { clearTimeout(timer); end({ ok: false, people: 0, devices: 0, delivered: 0, note: 'error' }); });
  });
}
