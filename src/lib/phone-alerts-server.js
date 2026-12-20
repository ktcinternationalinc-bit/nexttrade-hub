// Phone alerts, server side — v55.83-AIA. The one place that rings people's phones: the phone-alerts route uses it for team messages
// and tests, and other Hub routes use ringPeople() when something needs a person (first: Ask Max on a Preload draft).
// Server only (it reads the private half of the alert key). An alert is an extra: ringPeople never throws and never undoes the work
// that caused it. Nothing is deleted: a phone that is gone is marked off with the reason.
// SWC-safe: var + string concatenation only.
import { PUSH_TABLE, PUSH_SUBJECT, reachList, reachCounts, phoneOpensIt, withPhoneLink } from './phone-alerts';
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
  return { devices: (subs || []).length, delivered: delivered };
}

// Ring every switched-on device of these people with one alert. Answers { ready, people, devices, delivered } and never throws.
// When phone alerts are not set up (no keys) it does nothing at all: it does not even read the devices table.
export async function ringPeople(db, userIds, payload, env) {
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
