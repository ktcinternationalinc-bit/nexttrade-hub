// An invoice was marked settled and waits for the super admin (Max, 30 Dec 2026: "it needs to send me, the super admin, a message that I need to
// confirm it ... it should send me a message on my alert ... and it should be there until I complete it").
// WHO: the owner of the Hub (hub_owner). Where that is not set, every active super admin. Never the person who asked.
// WHAT THE PHONE SAYS: the invoice number and who asked. Never the customer, the amount or the note.
// The alert opens that invoice with the Confirm button on top (<hub>/?inv=<invoice id>). Opening it finishes nothing: it closes when the
// question is answered, taken back, or nothing is owed any more (invoice-settled.js settleRequestsNow). It also stands in "My open items".
// An extra, like every alert: it never throws and undoes nothing. SWC-safe: var + string concatenation only.
import { ringPeople } from './phone-alerts-server';
import { personName } from './phone-alerts';
import { ownerId, readRule } from './alert-rules-server';
import { alertIsOn } from './alert-rules';
import { isActiveUser } from './active-users';

export var SETTLE_ALERT_WAIT_MS = 6000;

// { ok, people } the ids that have to confirm
export async function settleConfirmers(db) {
  try {
    var owner = await ownerId(db);
    var r = await db.from('users').select('id, role, active').eq('role', 'super_admin').limit(50);
    if (!r || r.error || !Array.isArray(r.data)) { return { ok: false, people: [] }; }
    var all = r.data.filter(isActiveUser).map(function (u) { return String(u.id).toLowerCase(); });
    return { ok: true, people: owner && all.indexOf(owner) !== -1 ? [owner] : all };
  } catch (e) { return { ok: false, people: [] }; }
}

export function settlePush(inv, byName) {
  var no = String((inv && inv.invoice_number) || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().substring(0, 40);
  var id = String((inv && inv.id) || '').toLowerCase();
  return { kind: 'settle_confirm', id: id, title: 'KTC Hub · ' + (no ? 'Invoice ' + no : 'An invoice') + ': is it settled?',
    body: (personName(byName) || 'Somebody') + ' says it is settled and nobody should look for this money any more. It still counts as owed.\nOpen it to confirm it, or say no.',
    tag: 'settle-' + id, urgent: false, url: '/?inv=' + id };
}

export async function ringSettle(db, inv, actorId, byName, env) {
  var out = { ok: true, people: 0, note: '' };
  try {
    var s = await readRule(db, 'settle_confirm');
    if (s.known && !alertIsOn('settle_confirm', s.rule)) { out.note = 'off'; return out; } // it stands in My open items all the same
    var who = await settleConfirmers(db); var me = String(actorId || '').toLowerCase();
    var people = who.people.filter(function (id) { return id !== me; });
    if (!who.ok || !people.length) { out.ok = who.ok; out.note = who.ok ? 'nobody' : 'read'; return out; }
    await ringPeople(db, people, settlePush(inv, byName), env, { actorId: actorId });
    out.people = people.length; return out;
  } catch (e) { return { ok: false, people: 0, note: 'error' }; }
}
// The same for a route that must answer soon.
export function alertSettle(db, inv, actorId, byName, env, waitMs) {
  return new Promise(function (resolve) {
    var timer = setTimeout(function () { resolve({ ok: false, people: 0, note: 'slow' }); }, Number(waitMs) || SETTLE_ALERT_WAIT_MS);
    ringSettle(db, inv, actorId, byName, env).then(function (v) { clearTimeout(timer); resolve(v); });
  });
}
