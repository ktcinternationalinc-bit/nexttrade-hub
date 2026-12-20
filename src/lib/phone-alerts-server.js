// Phone alerts, server side — v55.83-AIA. The one place that rings people's phones: the phone-alerts route uses it for team messages
// and tests, and other Hub routes use ringPeople() when something needs a person (first: Ask Max on a Preload draft).
// Server only (it reads the private half of the alert key). An alert is an extra: ringPeople never throws and never undoes the work
// that caused it. Nothing is deleted: a phone that is gone is marked off with the reason.
// SWC-safe: var + string concatenation only.
import { randomBytes } from 'crypto';
import { PUSH_TABLE, PUSH_SUBJECT, reachList, reachCounts, phoneOpensIt, withPhoneLink, ALERT_LOG, ALERT_LOG_COLS, ALERTS_DAYS, alertLines, myAlertList } from './phone-alerts';
import { sendWebPush, publicKeyFromPrivate } from './web-push-lite';

export var PUSH_SUB_COLS = 'id, user_id, endpoint, p256dh, auth, active, device_label'; // v55.83-AIC.1: + what kind of device it is (an iPhone gets the link it opens by itself)

// the two Vercel settings. ready only when both are there AND they are a pair.
export function pushKeys(env) {
  var e = env || process.env || {};
  var pub = String(e.HUB_PUSH_PUBLIC_KEY || '').trim();
  var priv = String(e.HUB_PUSH_PRIVATE_KEY || '').trim();
  if (!pub || !priv) { return { ready: false, why: 'keys_missing', publicKey: '' }; }
  var pair = false;
  try { pair = publicKeyFromPrivate(priv) === pub.replace(/=+$/, ''); } catch (err) { pair = false; }
  if (!pair) { return { ready: false, why: 'keys_not_a_pair', publicKey: '' }; }
  return { ready: true, why: '', publicKey: pub.replace(/=+$/, ''), privateKey: priv };
}

// send one payload to a list of saved devices and write the result on each line
export async function ringDevices(db, subs, payload, k) {
  var text = JSON.stringify(payload);
  // v55.83-AIC.1 — Max 20 Dec, after tapping a real alert on his iPhone: "it took me just to the hub ... it should take me exactly to
  // the information that I need". For an iPhone or iPad the same alert also says which page it opens, so the phone itself goes there.
  var textPhone = JSON.stringify(withPhoneLink(payload));
  // Max 20 Dec: not every alert is urgent. Only an alert that says so (urgent: true, a 'Now') is sent as urgent; the rest go as normal alerts.
  var urgentFlag = !!(payload && payload.urgent === true);
  var nowIso = new Date().toISOString();
  var results = await Promise.all((subs || []).map(function (s) {
    return sendWebPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, phoneOpensIt(s) ? textPhone : text, { subject: PUSH_SUBJECT, publicKey: k.publicKey, privateKey: k.privateKey, urgent: urgentFlag })
      .then(function (r) { return { sub: s, r: r }; }, function () { return { sub: s, r: { ok: false, status: 0, gone: false } }; });
  }));
  var delivered = 0;
  await Promise.all(results.map(function (x) {
    var patch;
    if (x.r.ok) { delivered++; patch = { last_ok_at: nowIso }; }
    else if (x.r.gone) { patch = { active: false, ended_at: nowIso, ended_reason: 'gone', last_error: 'The phone no longer accepts alerts (' + x.r.status + ').', last_error_at: nowIso }; }
    else { patch = { last_error: 'Not delivered (' + (x.r.status || x.r.error || 'no answer') + ').', last_error_at: nowIso }; }
    // only a line that is still on is written to: a device the owner removed in the meantime keeps its own reason
    return db.from(PUSH_TABLE).update(patch).eq('id', x.sub.id).eq('active', true).then(function () { return null; }, function () { return null; });
  }));
  // v55.83-AIC.2: + what happened on each device (whose it is, taken or not, what kind of device), for the alert's own history line
  var per = results.map(function (x) { return { user_id: x.sub.user_id, ok: !!x.r.ok, label: String(x.sub.device_label || 'Device') }; });
  return { devices: (subs || []).length, delivered: delivered, per: per };
}

// v55.83-AIC.2 — every alert is written down (see ALERT_LOG in phone-alerts.js): one "rang" line per person, so the Hub page can
// open the newest alert by itself and list them on Home. An extra, like the alert itself: it never throws and undoes nothing.
// Where the history table is not there, nothing is written and nothing else changes.
export async function noteRing(db, people, payload, per, actorId) {
  try {
    var rows = alertLines(payload, people, per, actorId, Date.now(), randomBytes(6).toString('hex'));
    if (!rows.length) { return false; }
    var w = await db.from(ALERT_LOG).insert(rows);
    return !(w && w.error);
  } catch (err) { return false; }
}

// The signed-in person's own alerts of the last two weeks, newest first. Never throws: { ok, list }.
export async function myAlerts(db, userId, nowMs) {
  try {
    if (!userId) { return { ok: false, list: [] }; }
    var since = new Date((Number(nowMs) || Date.now()) - ALERTS_DAYS * 24 * 60 * 60 * 1000).toISOString();
    var r = await db.from(ALERT_LOG).select(ALERT_LOG_COLS).eq('person_id', userId).in('kind', ['rang', 'opened']).gte('at', since).order('id', { ascending: false }).limit(500);
    if (!r || r.error) { return { ok: false, list: [] }; }
    return { ok: true, list: myAlertList(r.data || [], userId) };
  } catch (err) { return { ok: false, list: [] }; }
}

// The person opened one of their alerts in the Hub: one "opened" line is added (the history is add-only; nothing is changed).
// Only the person the alert rang for can do it, and only once per ring.
export async function markAlertOpened(db, userId, id) {
  try {
    var n = Number(id);
    if (!userId || !Number.isSafeInteger(n) || n <= 0) { return { ok: false, why: 'bad' }; }
    var f = await db.from(ALERT_LOG).select('id, loop_id, subject, kind, person_id').eq('id', n).limit(1);
    if (!f || f.error) { return { ok: false, why: 'read' }; }
    var ring = (f.data || [])[0];
    if (!ring || ring.kind !== 'rang' || ring.person_id !== userId) { return { ok: false, why: 'not_yours' }; }
    var seen = await db.from(ALERT_LOG).select('id').eq('person_id', userId).eq('subject', ring.subject).eq('kind', 'opened').gt('id', n).limit(1);
    if (!seen || seen.error) { return { ok: false, why: 'read' }; }
    if ((seen.data || []).length) { return { ok: true, already: true }; }
    var w = await db.from(ALERT_LOG).insert({ loop_id: ring.loop_id || null, subject: ring.subject, kind: 'opened', actor_id: userId, person_id: userId, data: { via: 'hub', rang: n } });
    if (!w || w.error) { return { ok: false, why: 'write' }; }
    return { ok: true };
  } catch (err) { return { ok: false, why: 'error' }; }
}

// Ring every switched-on device of these people with one alert. Answers { ready, people, devices, delivered } and never throws.
// When phone alerts are not set up (no keys) it does nothing at all: it does not even read the devices table.
export async function ringPeople(db, userIds, payload, env, opts) {
  var out = { ready: false, people: 0, devices: 0, delivered: 0 };
  try {
    var ids = [];
    (userIds || []).forEach(function (id) { if (id && ids.indexOf(id) === -1) { ids.push(id); } });
    out.people = ids.length;
    if (!ids.length || !payload || typeof payload !== 'object') { return out; }
    var k = pushKeys(env);
    if (!k.ready) { return out; }
    out.ready = true;
    var subs = await db.from(PUSH_TABLE).select(PUSH_SUB_COLS).in('user_id', ids).eq('active', true).limit(1000);
    if (!subs || subs.error) { return out; }
    var r = await ringDevices(db, subs.data || [], payload, k);
    out.devices = r.devices; out.delivered = r.delivered;
    await noteRing(db, ids, payload, r.per, opts && opts.actorId); // v55.83-AIC.2: written down for each person, with or without a phone
    return out;
  } catch (err) { return out; }
}

// Who can be reached (the owner's list): every active person with the devices that ring for them. Never the device address or its keys.
export var REACH_COLS = 'id, user_id, device_label, active, last_seen_at, last_ok_at, last_error_at, ended_at, ended_reason';
export async function reachOverview(db) {
  try {
    var u = await db.from('users').select('id, name, active').limit(500);
    if (!u || u.error) { return { ok: false, list: [], counts: reachCounts([]) }; }
    // every device that rings, and (apart) the newest ones that went off, so a long history can never push a ringing device out of the list
    var s = await db.from(PUSH_TABLE).select(REACH_COLS).eq('active', true).limit(2000);
    if (!s || s.error) { return { ok: false, list: [], counts: reachCounts([]) }; }
    var e = await db.from(PUSH_TABLE).select(REACH_COLS).eq('active', false).order('ended_at', { ascending: false }).limit(1000);
    if (!e || e.error) { return { ok: false, list: [], counts: reachCounts([]) }; }
    var list = reachList(u.data || [], (s.data || []).concat(e.data || []));
    return { ok: true, list: list, counts: reachCounts(list) };
  } catch (err) { return { ok: false, list: [], counts: reachCounts([]) }; }
}
