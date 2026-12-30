// Phone alerts, server side — v55.83-AIA. The one place that rings people's phones: the phone-alerts route uses it for team messages
// and tests, and other Hub routes use ringPeople() when something needs a person (first: Ask Max on a Preload draft).
// Server only (it reads the private half of the alert key). An alert is an extra: ringPeople never throws and never undoes the work
// that caused it. Nothing is deleted: a phone that is gone is marked off with the reason.
// SWC-safe: var + string concatenation only.
import { randomBytes } from 'crypto';
import { PUSH_TABLE, PUSH_SUBJECT, reachList, reachCounts, phoneOpensIt, withPhoneLink, ALERT_LOG, ALERT_LOG_COLS, ALERTS_DAYS, alertLines, myAlertList, alertCloses, settleAlerts, alertSleeps, maySleepAlerts, SLEPT, SLEPT_DONE, ALERT_DONE, placesOn } from './phone-alerts';
import { goneNow } from './chat-removed-server'; // v55.83-AMF
import { CHAT_GONE_WORDS, chatGone, lineGone } from './chat-removed';
import { CHAT_MEMBERS, CHAT_LINES, CHAT_TABLE, CHAT_LINK, isMember, shownSubject } from './chats'; // v55.83-AIH: an alert about a conversation is completed when the person has read that far
import { answeredNow } from './answer-waiting'; // v55.83-AKO
import { isCalendarAlert, startOfAlert, soonOver, earlyOver } from './meeting-soon'; // v55.83-ALK
import { ASK_TABLE } from './preload-ask'; // v55.83-AIC.3: a question about a draft is completed when the Hub's own record of it says answered or closed
import { sendWebPush, publicKeyFromPrivate } from './web-push-lite';
import { completedCanadaInvoices } from './canada-invoice-alerts-server';
import { settleRequestsNow } from './invoice-settled'; // Max 30 Dec 2026
import { reasonsFor } from './device-reason-server'; // v55.83-AMJ: why a device is not on
import { armRing, deviceTells } from './alert-receipts-server'; // v55.83-AJA: a phone reports back that the alert arrived, for the person who sent it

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
// v55.83-AJA — ring (from armRing): each device then gets its own one-time token in its own copy of the alert, to report back with
export async function ringDevices(db, subs, alert, k, ring) {
  var payload = Object.assign({}, alert); delete payload.good_for; delete payload.inside; // v55.83-AIP — the owner's own words never leave the Hub: no phone company gets them, no lock screen shows them
  delete payload.topic; // v55.83-ALH — the subject in full, for the Hub; what a phone may show of it stands in the body
  var text = JSON.stringify(payload);
  // v55.83-AIC.1 — Max 20 Dec, after tapping a real alert on his iPhone: "it took me just to the hub ... it should take me exactly to
  // the information that I need". For an iPhone or iPad the same alert also says which page it opens, so the phone itself goes there.
  var textPhone = JSON.stringify(withPhoneLink(payload));
  // v55.83-AMX — Max 30 Dec 2026: "yeah send all highest priority". Every alert asks the phone to show it at once, also when the phone is
  // asleep (Android may hold a normal one back until somebody picks it up). This is only how fast it travels. What an URGENT alert is stays
  // in the alert itself (payload.urgent): only that one stays on the screen, and only an urgent message has to be answered.
  var nowIso = new Date().toISOString();
  var tokens = (ring && ring.tokens) || {};
  var results = await Promise.all((subs || []).map(function (s) {
    var words = phoneOpensIt(s) ? textPhone : text;
    if (tokens[s.id]) { words = JSON.stringify(Object.assign(JSON.parse(words), { r: tokens[s.id] })); }
    return sendWebPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, words, { subject: PUSH_SUBJECT, publicKey: k.publicKey, privateKey: k.privateKey, urgent: true, ttl: Number(alert && alert.good_for) || undefined })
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
  var per = results.map(function (x) { return { user_id: x.sub.user_id, ok: !!x.r.ok, label: String(x.sub.device_label || 'Device'), tells: deviceTells(x.sub, payload, ring) }; });
  return { devices: (subs || []).length, delivered: delivered, per: per };
}

// v55.83-AIC.2 — every alert is written down (see ALERT_LOG in phone-alerts.js): one "rang" line per person, so the Hub page can
// open the newest alert by itself and list them on Home. An extra, like the alert itself: it never throws and undoes nothing.
// Where the history table is not there, nothing is written and nothing else changes.
// ring (v55.83-AJA) = the ring armRing made: its lines carry the same name as the phones' reports about it.
export async function noteRing(db, people, payload, per, actorId, ring) {
  try {
    var rows = alertLines(payload, people, per, actorId, ring ? ring.started : Date.now(), ring ? ring.mark : randomBytes(6).toString('hex'));
    if (!rows.length) { return false; }
    var w = await db.from(ALERT_LOG).insert(rows);
    return !(w && w.error);
  } catch (err) { return false; }
}

// v55.83-AIC.3 — what the Hub's own records say about the alerts that still wait: is the question on that draft answered or closed,
// did this person acknowledge that team message. Read only, and only when such an alert waits. Never throws: what cannot be read
// is simply not known, and the alert keeps waiting.
export async function alertFacts(db, userId, list) {
  var facts = { asks: [], acks: [], wires: [], wires_asked: [], chats: [], places: null, answered: {}, meetings: {} };
  if ((list || []).some(function (a) { return a && !a.done_at && a.what === 'canada_invoice'; })) {
    try { facts.canadaInvoices = await completedCanadaInvoices(db, list); } catch (e) { /* still waiting */ }
  }
  var meets = (list || []).filter(function (a) { return a && !a.done_at && isCalendarAlert(a.what) && startOfAlert(a); }).slice(0, 60); // v55.83-ALK
  var setup = false; var orders = []; var msgs = []; var wireIds = []; var chatIds = []; var late = []; var settles = [];
  (list || []).forEach(function (a) {
    if (!a || a.done_at) { return; }
    var id = String(a.subject || '').replace(/^[A-Z]{2,6}:/, '');
    var closes = alertCloses(a.what);
    if (closes === 'setup') { setup = true; } // v55.83-AKN
    if (closes === 'answered' && userId) { late.push(id); } // v55.83-AKO
    if (closes === 'settle' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) { settles.push(id); }
    if (closes === 'answer' && /^[1-9][0-9]{0,14}$/.test(id) && orders.indexOf(Number(id)) === -1) { orders.push(Number(id)); }
    // a team message is named by its id in the messages table (a uuid): anything else is left out, so one odd name cannot spoil the read
    if (closes === 'ack' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) && msgs.indexOf(id) === -1) { msgs.push(id); }
    // v55.83-AIG — a wire that waits for a signature is named by its id in the wires table
    if (closes === 'sign' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) && wireIds.indexOf(id.toLowerCase()) === -1) { wireIds.push(id.toLowerCase()); }
    // v55.83-AIH — a new line in a conversation is named by the conversation's id
    if (closes === 'read' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) && chatIds.indexOf(id.toLowerCase()) === -1) { chatIds.push(id.toLowerCase()); }
  });
  if (setup) { var mine = await devicesOf(db, [userId]); if (mine.ok) { facts.places = placesOn(mine.subs); } }
  if (settles.length) { try { var sr = await settleRequestsNow(db, settles); if (sr.ok) { facts.settles = sr.by; } } catch (eS) { /* not known: they keep waiting */ } }
  if (late.length) { try { facts.answered = await answeredNow(db, userId, late, Date.now()); } catch (e0) { /* not known */ } }
  if (meets.length) {
    try {
      var ids = meets.map(function (a) { return a.subject.substring(5, 41); });
      var ev = await db.from('calendar_events').select('id, event_type, completed, event_date, event_time, time_zone, all_day, status, event_status, cancelled_at, assigned_to, attendees, declined_by').in('id', ids).limit(100);
      if (ev && !ev.error) {
        meets.forEach(function (a) {
          var over = soonOver((ev.data || []).filter(function (x) { return x.id === a.subject.substring(5, 41); })[0] || null, userId, startOfAlert(a), Date.now());
          if (over) { facts.meetings[a.subject] = over; }
          var early = earlyOver(a, Date.now()); if (early) { facts.meetings[a.id] = early; } // v55.83-ALQ
        });
      }
    } catch (eM) { /* not known */ }
  }
  if (orders.length) {
    try {
      var q = await db.from(ASK_TABLE).select('order_id, asked_at, answer, answered_at, closed_at, closed_reason').in('order_id', orders).order('asked_at', { ascending: false }).limit(300);
      if (q && !q.error) { facts.asks = q.data || []; }
    } catch (e1) { /* not known */ }
  }
  if (msgs.length) {
    try {
      var k = await db.from('announcement_acks').select('announcement_id, acked_at').eq('user_id', userId).in('announcement_id', msgs).limit(300);
      if (k && !k.error) { facts.acks = k.data || []; }
    } catch (e2) { /* not known */ }
  }
  if (wireIds.length) {
    try {
      var w = await db.from('wire_packages').select('id, status, signoff1_at, signoff2_at, updated_at').in('id', wireIds).limit(300);
      // only a read that answered says which wires are there: one that was asked for and did not come back is gone
      if (w && !w.error) { facts.wires = w.data || []; facts.wires_asked = wireIds; }
    } catch (e3) { /* not known */ }
  }
  if (chatIds.length) {
    try {
      var c = await db.from(CHAT_MEMBERS).select('chat_id, read_line_id, read_at').eq('person_id', userId).in('chat_id', chatIds).limit(300);
      if (c && !c.error) { facts.chats = c.data || []; }
    } catch (e4) { /* not known */ }
  }
  return facts;
}

// v55.83-AMF — the alerts about what a super admin deleted in Messages are finished. Of a deleted conversation the alert says no word any more, also
// not its subject; pressing it says that the conversation was removed. An alert about a deleted message is finished when nothing else in that
// conversation waits to be read by this person. Read only when there is an alert about a conversation. Not known now = the alerts stay as they are.
var CHAT_IN = /^(?:CHAT|ANSW):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
export async function withoutGone(db, userId, list) {
  var chatOf = function (a) { var m = String((a && a.subject) || '').match(CHAT_IN) || String((a && a.url) || '').match(CHAT_LINK); return m ? m[1].toLowerCase() : ''; };
  if (!(list || []).some(chatOf)) { return list; }
  var gone = await goneNow(db); if (!gone || !gone.any) { return list; }
  var out = list.map(function (a) { return !chatGone(gone, chatOf(a)) ? a : Object.assign({}, a, { topic: '', body: CHAT_GONE_WORDS.en }, a.done_at ? {} : { done_at: a.at, done_how: ALERT_DONE.chat_gone }); });
  var of = function (a) { return a && !a.done_at && alertCloses(a.what) === 'read' && lineGone(gone, a.line) ? chatOf(a) : ''; };
  var ids = out.map(of).filter(function (id, i, all) { return id && all.indexOf(id) === i; });
  if (!ids.length || !userId) { return out; }
  try {
    var m = await db.from(CHAT_MEMBERS).select('chat_id, read_line_id').eq('person_id', userId).in('chat_id', ids).limit(300);
    if (!m || m.error) { return out; }
    var read = {}; ids.forEach(function (id) { read[id] = 0; }); (m.data || []).forEach(function (x) { read[String(x.chat_id).toLowerCase()] = Number(x.read_line_id) || 0; });
    var l = await db.from(CHAT_LINES).select('id, chat_id').in('chat_id', ids).eq('kind', 'text').neq('person_id', userId).gt('id', Math.min.apply(null, ids.map(function (id) { return read[id]; }))).order('id', { ascending: false }).limit(1000);
    if (!l || l.error) { return out; }
    var waits = {}; (l.data || []).forEach(function (x) { var id = String(x.chat_id).toLowerCase(); if (Number(x.id) > read[id] && !lineGone(gone, x.id)) { waits[id] = true; } });
    return out.map(function (a) { var id = of(a); return id && !waits[id] ? Object.assign({}, a, { done_at: a.at, done_how: ALERT_DONE.msg_gone }) : a; });
  } catch (e) { return out; }
}

// v55.83-ALH — an alert about a conversation that was written down without a subject (before this version, or the conversation had none then)
// shows the one it has now. One small read by number, and only when there is such an alert; only of a conversation this person is in.
// Could not be read = the alert stays as it is.
export async function withTopics(db, userId, list) {
  var chatOf = function (a) { var m = a && !a.topic && a.body !== CHAT_GONE_WORDS.en ? String(a.url || '').match(CHAT_LINK) : null; return m ? m[1].toLowerCase() : ''; };
  var ids = []; (list || []).forEach(function (a) { var id = chatOf(a); if (id && ids.indexOf(id) === -1) { ids.push(id); } });
  if (!ids.length) { return list; }
  try {
    var r = await db.from(CHAT_TABLE).select('id, subject, people').in('id', ids).limit(100);
    if (!r || r.error) { return list; }
    var of = {}; (r.data || []).forEach(function (c) { if (c && isMember(c, userId)) { of[String(c.id).toLowerCase()] = shownSubject(c.subject); } });
    return list.map(function (a) { var t = of[chatOf(a)]; return t ? Object.assign({}, a, { topic: t, body: String(a.body || '').replace(/^No subject yet\.[^\n]*\n/, '') }) : a; });
  } catch (err) { return list; }
}

// The signed-in person's own alerts of the last two weeks, newest first, each one waiting or completed. Never throws: { ok, list }.
export async function myAlerts(db, userId, nowMs) {
  try {
    if (!userId) { return { ok: false, list: [] }; }
    var since = new Date((Number(nowMs) || Date.now()) - ALERTS_DAYS * 24 * 60 * 60 * 1000).toISOString();
    var r = await db.from(ALERT_LOG).select(ALERT_LOG_COLS).eq('person_id', userId).in('kind', ['rang', 'opened', SLEPT, SLEPT_DONE]).gte('at', since).order('id', { ascending: false }).limit(500);
    if (!r || r.error) { return { ok: false, list: [] }; }
    var list = await withoutGone(db, userId, myAlertList(r.data || [], userId));
    var two = await Promise.all([alertFacts(db, userId, list), withTopics(db, userId, list)]);
    return { ok: true, list: settleAlerts(two[1], two[0]) };
  } catch (err) { return { ok: false, list: [] }; }
}

// v55.83-AJK — the owner put one of their alerts to sleep (Max 24 Dec 2026: "I can sleep, like a sleep button, so it doesn't come up
// again ... it remains on the open until the other person closes it. That's only for the super admin."). One "slept" line is added:
// the history is add-only and nothing in it is changed. Only the owner (role comes from the sign-in), only an alert that rang for
// them, only the kinds that can sleep, and once per alert.
export async function sleepAlert(db, userId, role, id, nowMs) {
  try {
    var n = Number(id);
    if (!maySleepAlerts(role)) { return { ok: false, why: 'not_owner' }; }
    if (!userId || !Number.isSafeInteger(n) || n <= 0) { return { ok: false, why: 'bad' }; }
    var f = await db.from(ALERT_LOG).select('id, loop_id, subject, kind, person_id, data').eq('id', n).limit(1);
    if (!f || f.error) { return { ok: false, why: 'read' }; }
    var ring = (f.data || [])[0];
    if (!ring || ring.kind !== 'rang' || ring.person_id !== userId) { return { ok: false, why: 'not_yours' }; }
    var what = String((ring.data || {}).what || '');
    if (!alertSleeps(what)) { return { ok: false, why: 'kind' }; }
    // only the lines my alerts still read (ALERTS_DAYS): an older one no longer keeps the box away, so it must not stop a new line either
    var since = new Date((Number(nowMs) || Date.now()) - ALERTS_DAYS * 24 * 60 * 60 * 1000).toISOString();
    var seen = await db.from(ALERT_LOG).select('id, kind, data').eq('person_id', userId).eq('subject', ring.subject).in('kind', [SLEPT, SLEPT_DONE]).gte('at', since).order('id', { ascending: false }).limit(40);
    if (!seen || seen.error) { return { ok: false, why: 'read' }; }
    var last = (seen.data || []).filter(function (e) { return String((e.data || {}).what || '') === what; })[0];
    if (last && last.kind === SLEPT) { return { ok: true, already: true }; } // it sleeps already
    var w = await db.from(ALERT_LOG).insert({ loop_id: ring.loop_id || null, subject: ring.subject, kind: SLEPT, actor_id: userId, person_id: userId, data: { via: 'hub', rang: n, what: what } });
    if (!w || w.error) { return { ok: false, why: 'write' }; }
    return { ok: true };
  } catch (err) { return { ok: false, why: 'error' }; }
}

// v55.83-AJK — "it closes on its own when the other person closes it": the 10-minute job asks which pieces of work are still open
// (openTasks(db, nowMs): a Map by alert name, or null when it could not be read; the job asks it strictly) and writes one "slept_done" line for every
// sleeping alert whose work is not among them. Nothing sleeps = one small read and nothing else. Not read = nothing is written,
// and it is tried again 10 minutes later. Answers how many were closed.
export var SLEPT_AT_ONCE = 50;
export async function closeSleptAlerts(db, nowMs, openTasks) {
  try {
    var now = Number(nowMs) || Date.now();
    var since = new Date(now - ALERTS_DAYS * 24 * 60 * 60 * 1000).toISOString();
    var r = await db.from(ALERT_LOG).select('id, loop_id, subject, kind, person_id, data').in('kind', [SLEPT, SLEPT_DONE]).gte('at', since).order('id', { ascending: true }).limit(1000);
    if (!r || r.error) { return 0; }
    var asleep = {}; // person | work | kind of alert → the line that put it to sleep, while nothing closed it afterwards
    (r.data || []).forEach(function (e) {
      if (!e || !e.person_id || !e.subject) { return; }
      var key = e.person_id + '|' + e.subject + '|' + String((e.data || {}).what || '');
      if (e.kind === SLEPT_DONE) { delete asleep[key]; } else if (!asleep[key]) { asleep[key] = e; }
    });
    var waiting = Object.keys(asleep).map(function (k) { return asleep[k]; }).filter(function (e) { return alertSleeps(String((e.data || {}).what || '')); });
    if (!waiting.length || typeof openTasks !== 'function') { return 0; }
    var open = await openTasks(db, now);
    if (!open || typeof open.has !== 'function') { return 0; } // not known: they keep sleeping
    if (!open.size) { return 0; } // no open work at all is far more likely a read that came back empty than the truth: nothing is closed on that
    var count = 0;
    for (var i = 0; i < waiting.length && count < SLEPT_AT_ONCE; i++) {
      var e = waiting[i];
      if (open.has(e.subject)) { continue; } // still open: it keeps sleeping
      var w = await db.from(ALERT_LOG).insert({ loop_id: e.loop_id || null, subject: e.subject, kind: SLEPT_DONE, actor_id: null, person_id: e.person_id, data: { via: 'hub', slept: Number(e.id) || 0, what: String((e.data || {}).what || '') } });
      if (w && !w.error) { count++; }
    }
    return count;
  } catch (err) { return 0; }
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

// The switched-on devices of these people: { ok, subs }. ok = false: it could not be read. A job that writes "this was rung about" before it
// rings asks this first, so that a read that fails leaves nothing written down and is simply tried again.
export async function devicesOf(db, userIds) {
  try {
    var subs = await db.from(PUSH_TABLE).select(PUSH_SUB_COLS).in('user_id', userIds).eq('active', true).limit(1000);
    return subs && !subs.error && Array.isArray(subs.data) ? { ok: true, subs: subs.data } : { ok: false, subs: [] };
  } catch (err) { return { ok: false, subs: [] }; }
}

// opts.subs = the devices, when the caller read them already (devicesOf).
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
    var dev = opts && Array.isArray(opts.subs) ? { ok: true, subs: opts.subs } : await devicesOf(db, ids);
    if (!dev.ok) { return out; }
    var ring = await armRing(db, dev.subs, payload, opts && opts.actorId, env || process.env); // v55.83-AJA: the one-time tokens, written down before the alert leaves
    var r = await ringDevices(db, dev.subs, payload, k, ring);
    out.devices = r.devices; out.delivered = r.delivered;
    out.per = r.per; // v55.83-AIH: which person's device took it (a conversation shows "on the phone" from this)
    out.noted = await noteRing(db, ids, payload, r.per, opts && opts.actorId, ring); // v55.83-AIC.2: written down for each person, with or without a phone
    return out;
  } catch (err) { return out; }
}

// Who can be reached (the owner's list): every active person with the devices that ring for them. Never the device address or its keys.
export var REACH_COLS = 'id, user_id, device_label, active, last_seen_at, last_ok_at, last_error_at, ended_at, ended_reason';
export async function reachOverview(db, nowMs) {
  try {
    var u = await db.from('users').select('id, name, active').limit(500);
    if (!u || u.error) { return { ok: false, list: [], counts: reachCounts([]) }; }
    // every device that rings, and (apart) the newest ones that went off, so a long history can never push a ringing device out of the list
    var s = await db.from(PUSH_TABLE).select(REACH_COLS).eq('active', true).limit(2000);
    if (!s || s.error) { return { ok: false, list: [], counts: reachCounts([]) }; }
    var e = await db.from(PUSH_TABLE).select(REACH_COLS).eq('active', false).order('ended_at', { ascending: false }).limit(1000);
    if (!e || e.error) { return { ok: false, list: [], counts: reachCounts([]) }; }
    var subs = (s.data || []).concat(e.data || []); var list = reachList(u.data || [], subs);
    var why = await reasonsFor(db, list.filter(function (p) { return p.missing.length; }).map(function (p) { return p.id; }), nowMs || Date.now());
    if (why) { list = reachList(u.data || [], subs, why); }
    return { ok: true, list: list, counts: reachCounts(list) };
  } catch (err) { return { ok: false, list: [], counts: reachCounts([]) }; }
}
