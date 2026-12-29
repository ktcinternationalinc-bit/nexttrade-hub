// v55.83-AMJ — why a phone or a computer gets no alerts: written down when the device says it, read for the owner's list. The words and the rules are in
// device-reason.js. It is the Hub's add-only record (hub_loop_events): nothing new in the database, nothing changed or deleted.
// SWC-safe: var + string concatenation only.
import { createHash } from 'crypto';
import { DEVICE_KIND, OPENED_DAYS, cleanReport, deviceSubject, reportKey } from './device-reason';

// A device says why it is not on. One line a day for the same person, kind of device and reason (the fingerprint makes a second one impossible).
export async function noteDevice(db, personId, body, label, nowMs) {
  var r = cleanReport(body); if (!r || !personId) { return { ok: false, why: 'bad' }; }
  var day = new Date(nowMs || Date.now()).toISOString().substring(0, 10);
  var mark = createHash('sha256').update([personId, reportKey(r), String(label || ''), day].join('|')).digest('hex');
  try {
    var w = await db.from('hub_loop_events').insert({ subject: deviceSubject(personId), kind: DEVICE_KIND, actor_id: personId, person_id: personId, token_hash: mark, data: { place: r.place, state: r.state, why: r.why, label: String(label || '').substring(0, 30) } });
    if (w && w.error && String(w.error.code || '') !== '23505') { return { ok: false, why: 'write' }; }
    return { ok: true };
  } catch (e) { return { ok: false, why: 'write' }; }
}
// what the devices of these people said, and when they opened the Hub on what. Only for the owner's list; when it cannot be read, the list shows without it.
export async function reasonsFor(db, ids, nowMs) {
  var out = { reports: {}, opened: {}, nowMs: nowMs };
  if (!ids.length) { return out; }
  var put = function (box, id, v) { var k = String(id || '').toLowerCase(); if (!box[k]) { box[k] = []; } box[k].push(v); };
  var since = new Date(nowMs - OPENED_DAYS * 86400000).toISOString();
  try {
    var got = await Promise.all([
      db.from('hub_loop_events').select('person_id, at, data').in('subject', ids.map(deviceSubject)).eq('kind', DEVICE_KIND).order('id', { ascending: false }).limit(500),
      db.from('login_events').select('user_id, occurred_at, user_agent').in('user_id', ids).eq('event_type', 'login').gte('occurred_at', since).not('user_agent', 'is', null).order('occurred_at', { ascending: false }).limit(1000)
    ]);
    if (got[0].error || got[1].error) { return null; }
    (got[0].data || []).forEach(function (r) { put(out.reports, r.person_id, { at: r.at, data: r.data }); });
    (got[1].data || []).forEach(function (r) { put(out.opened, r.user_id, { at: r.occurred_at, ua: r.user_agent }); });
    return out;
  } catch (e) { return null; }
}
