// /api/phone-alerts — v55.83-AHZ, phone alerts (Max 19 Dec 2026: "notifications come on your phone if you're out").
// Every call needs the sign-in token; the person is the verified signed-in person, never an id from the screen.
//   POST { action: 'config' }                      -> { ok, ready, publicKey, mine }            is the Hub side on, and how many of my devices are on
//   POST { action: 'subscribe', subscription }     -> { ok, mine }                               this device rings for me (saved or refreshed)
//   POST { action: 'unsubscribe', endpoint }       -> { ok }                                     this device stops (the line is kept, marked off)
//   POST { action: 'test' }                        -> { ok, devices, delivered }                 a test alert to MY devices only
//   POST { action: 'send_latest', id }             -> { ok, people, devices, delivered }         ring the phones for the team message I just sent
// v55.83-AIC — everyone reachable, always (Max 20 Dec: "It shouldn't be a turn off"):
//   POST { action: 'subscribe', subscription, quiet } quiet = the Hub's own page-load check; it never brings back a device the owner removed
//   POST { action: 'unsubscribe', endpoint }       -> owner (super-admin) only; everyone else's alerts stay on
//   POST { action: 'sign_out_device', endpoint }   -> { ok }                                     I pressed Sign out here: this device stops for me
//   POST { action: 'people' }                      -> { ok, list, counts }                       owner only: who can be reached, on which device
//   POST { action: 'remove_device', id }           -> { ok, list, counts }                       owner only: switch one device off (a lost phone)
// v55.83-AIC.2 — the Hub itself knows which alerts it sent (Max 20 Dec, after the retest on his iPhone: "Didn't work."):
//   POST { action: 'my_alerts' }                   -> { ok, list, now }                          MY alerts of the last two weeks, newest first (v55.83-AIC.3: each one waiting or completed)
//   POST { action: 'alert_opened', id }            -> { ok }                                     I opened that alert in the Hub (one history line is added)
// v55.83-AIG — tickets ring too (Max 20 Dec: "1 and 2"):
//   POST { action: 'ticket_event', id, what, to }  -> { ok, people, devices, delivered }         I just assigned ('assigned') or answered ('reply') that ticket
// v55.83-AJA — ticks for the sender (Max 20 Dec: "The sender cannot see whether a message reached the phone or was open."):
//   POST { action: 'ticks', about: ['MSG:<id>'] }  -> { ok, ticks }                              how far MY alerts about that message, ticket or draft got, per person
// v55.83-AMJ — why a device is not on (Max 29 Dec 2026):
//   POST { action: 'device_state', place, state, why } -> { ok }                                 MY device says in fixed words why it gets no alerts; the owner reads it in 'people'
// The alert says only who sent the message. Nothing is ever deleted: a device that is gone is marked off with the reason.
// Table: sql/v55-83-AHZ-phone-alerts.sql (browser has no access; only this route, with the server key).
// SWC-safe: var + string concatenation only.
import { requireSignedIn, isAdminRole, guardFail } from '../../../lib/route-guards';
import { PUSH_TABLE, MAX_DEVICES_PER_PERSON, cleanSubscription, deviceLabel, recentEnough, teamMessageRecipients, teamMessagePush, testPush, ENDED, mayTurnOff, isCarried } from '../../../lib/phone-alerts';
import { ringTicketEvent } from '../../../lib/record-alerts-server'; // v55.83-AIG: a ticket assigned or answered rings too
import { ticksAbout, armSelfTest } from '../../../lib/alert-receipts-server'; // v55.83-AJA
import { noteDevice } from '../../../lib/device-reason-server'; // v55.83-AMJ
import { pushKeys, ringDevices, PUSH_SUB_COLS, reachOverview, noteRing, ringPeople, myAlerts, markAlertOpened, sleepAlert } from '../../../lib/phone-alerts-server'; // v55.83-AIA: the keys check and the sending moved there, unchanged, so other routes ring phones the same way

export var dynamic = 'force-dynamic';
export var runtime = 'nodejs';
export var maxDuration = 30;

var NO_STORE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
var SUB_COLS = PUSH_SUB_COLS;
function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: NO_STORE }); }

async function myDevices(db, userId) {
  try {
    var r = await db.from(PUSH_TABLE).select('id, device_label').eq('user_id', userId).eq('active', true).limit(50);
    if (r.error) { return { ok: false, n: 0, phones: 0 }; }
    // v55.83-AIC.2: + how many of them are a phone or tablet (the bar stops asking once one of those rings)
    return { ok: true, n: (r.data || []).length, phones: (r.data || []).filter(function (x) { return isCarried(x.device_label); }).length };
  } catch (e) { return { ok: false, n: 0, phones: 0 }; }
}

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person, so phone alerts cannot be set.' }, 403); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  var action = String(body.action || 'config');
  var db = who.db;
  var k = pushKeys(process.env);

  if (action === 'config') {
    var mine = await myDevices(db, who.userId);
    return answer({ ok: true, ready: k.ready && mine.ok, why: !k.ready ? k.why : (mine.ok ? '' : 'table_missing'), publicKey: k.ready ? k.publicKey : '', mine: mine.n, minePhones: mine.phones, mineComputers: mine.n - mine.phones, mayTurnOff: mayTurnOff(who.role) });
  }

  // v55.83-AIC.2 — my own alerts, as the Hub wrote them down. They need no alert keys, so they sit before the "switched on" check.
  if (action === 'my_alerts') {
    var mineA = await myAlerts(db, who.userId, Date.now());
    return answer({ ok: true, list: mineA.list, known: mineA.ok, now: Date.now() });
  }
  // v55.83-AJK — Sleep: the owner's box for that alert never comes back; the alert closes by itself when its work is finished.
  // The person and the role are the signed-in ones, never anything the screen sends.
  if (action === 'alert_sleep') {
    var sl = await sleepAlert(db, who.userId, who.role, body.id, Date.now());
    if (!sl.ok) {
      if (sl.why === 'not_owner') { return answer({ ok: false, error: 'Only the owner can put an alert to sleep.' }, 403); }
      if (sl.why === 'kind') { return answer({ ok: false, error: 'This kind of alert cannot be put to sleep.' }, 400); }
      if (sl.why === 'not_yours' || sl.why === 'bad') { return answer({ ok: false, error: 'That alert is not one of yours.' }, 404); }
      return answer({ ok: false, error: 'This could not be saved right now.' }, 503);
    }
    return answer({ ok: true });
  }
  if (action === 'alert_opened') {
    var op = await markAlertOpened(db, who.userId, body.id);
    if (!op.ok) { return answer({ ok: false, error: op.why === 'not_yours' || op.why === 'bad' ? 'That alert is not one of yours.' : 'This could not be saved right now.' }, op.why === 'not_yours' || op.why === 'bad' ? 404 : 503); }
    return answer({ ok: true });
  }

  // v55.83-AJA — how far the alerts of this person got. Only their own (the owner of the Hub: all); for a ticket only who may see it.
  if (action === 'ticks') {
    var tk = await ticksAbout(db, { userId: who.userId, authUserId: who.authUserId, role: who.role }, body.about);
    if (!tk.ok) { return answer({ ok: false, error: 'This could not be read right now.' }, 503); }
    return answer({ ok: true, ticks: tk.ticks });
  }

  // v55.83-AIG — a ticket was just assigned or answered by this person: the people on that ticket get the alert (phone, pop-up, Home).
  // The Hub reads the ticket itself: who is on it, and that this person really did it in the last 10 minutes. Nothing is changed.
  if (action === 'ticket_event') {
    var te = await ringTicketEvent(db, who.userId, body.id, String(body.what || ''), process.env, Date.now(), Array.isArray(body.to) ? body.to : null);
    if (!te.ok) { return answer({ ok: false, error: te.note === 'bad' ? 'That is not a ticket alert.' : 'The ticket could not be read, so nobody was alerted.' }, te.note === 'bad' ? 400 : 503); }
    return answer({ ok: true, people: te.people, devices: te.devices, delivered: te.delivered, note: te.note });
  }

  // v55.83-AMJ — this device says why it is not on: fixed words only, about the signed-in person only. The screen never waits for it.
  if (action === 'device_state') {
    var ds = await noteDevice(db, who.userId, body, deviceLabel(String(req.headers.get('user-agent') || '').substring(0, 300), body.place === 'phone'), Date.now());
    if (!ds.ok) { return answer({ ok: false, error: ds.why === 'bad' ? 'That is not a state of a device.' : 'This could not be saved right now.' }, ds.why === 'bad' ? 400 : 503); }
    return answer({ ok: true });
  }

  // v55.83-AIC — the person pressed Sign out on this device: it stops ringing for them (the line is kept, marked signed out).
  // Signing in again there turns it back on by itself. It needs no alert keys, so it sits before the "switched on" check.
  if (action === 'sign_out_device') {
    var epS = String(body.endpoint || '');
    if (!epS) { return answer({ ok: false, error: 'No device was named.' }, 400); }
    var so;
    try { so = await db.from(PUSH_TABLE).update({ active: false, ended_at: new Date().toISOString(), ended_reason: ENDED.signedOut }).eq('endpoint', epS).eq('user_id', who.userId).eq('active', true); } catch (eSO) { so = { error: eSO }; }
    if (!so || so.error) { return answer({ ok: false, error: 'This could not be saved right now.' }, 503); }
    return answer({ ok: true });
  }

  // v55.83-AIC — the owner's list: who can be reached and on which device, and removing one device (a lost phone).
  if (action === 'people' || action === 'remove_device') {
    if (!mayTurnOff(who.role)) { return answer({ ok: false, error: 'Only the owner sees and changes this list.' }, 403); }
    if (action === 'remove_device') {
      var rid = String(body.id || '');
      if (!rid) { return answer({ ok: false, error: 'No device was named.' }, 400); }
      var rm;
      try { rm = await db.from(PUSH_TABLE).update({ active: false, ended_at: new Date().toISOString(), ended_reason: ENDED.removed }).eq('id', rid).eq('active', true).select('id'); } catch (eR) { rm = { error: eR }; }
      if (!rm || rm.error) { return answer({ ok: false, error: 'This could not be saved right now — nothing was changed.' }, 503); }
      if (!(rm.data || []).length) { return answer({ ok: false, error: 'That device is already off.' }, 404); }
    }
    var ov = await reachOverview(db);
    if (!ov.ok) { return answer({ ok: false, error: 'The list could not be read right now.' }, 503); }
    return answer({ ok: true, list: ov.list, counts: ov.counts });
  }

  if (!k.ready) { return answer({ ok: false, error: 'Phone alerts are not switched on in the Hub yet.', why: k.why }, 503); }

  if (action === 'subscribe') {
    var sub = cleanSubscription(body.subscription);
    if (!sub) { return answer({ ok: false, error: 'This device did not give a valid alert address, so nothing was saved.' }, 400); }
    var quiet = body.quiet === true; // the Hub's own check on page load, not a person pressing Turn on
    var ua = String(req.headers.get('user-agent') || '').substring(0, 300);
    var nowIso = new Date().toISOString();
    var found;
    try { found = await db.from(PUSH_TABLE).select(SUB_COLS + ', ended_reason').eq('endpoint', sub.endpoint).limit(1); } catch (eF) { found = { error: eF }; }
    if (!found || found.error) { return answer({ ok: false, error: 'Phone alerts could not be saved right now — nothing was changed.' }, 503); }
    var row = (found.data || [])[0];
    // v55.83-AIC — a saved device moves to another person only when the caller proves it IS that device: the two keys only the
    // device and the Hub know must match. Knowing a device's address alone moves nothing.
    if (row && row.user_id !== who.userId && (row.p256dh !== sub.p256dh || row.auth !== sub.auth)) {
      return answer({ ok: false, error: 'This device could not be saved. Turn alerts on again on the device itself.' }, 409);
    }
    // a device the owner removed (a lost phone) or switched off is not brought back by the Hub's own page-load check: only by a
    // person pressing Turn on there. The Hub's record decides, so it holds after a sign-out, a new browser tab or cleared storage.
    if (row && quiet && row.active === false && (row.ended_reason === ENDED.removed || row.ended_reason === ENDED.turnedOff)) {
      var stay = await myDevices(db, who.userId);
      return answer({ ok: true, off: true, reason: row.ended_reason, mine: stay.n });
    }
    var label = deviceLabel(ua, body.touch === true);
    // the limit also holds when a device comes back on or moves to this person
    if (!row || row.active === false || row.user_id !== who.userId) {
      var have = await myDevices(db, who.userId);
      if (have.n >= MAX_DEVICES_PER_PERSON) { return answer({ ok: false, error: 'Alerts are already on for ' + have.n + ' of your devices. Ask the owner to remove one you no longer use.' }, 400); }
    }
    var res;
    try {
      if (row) {
        // the same phone again: refreshed, and it now rings for whoever is signed in on it
        res = await db.from(PUSH_TABLE).update({ user_id: who.userId, p256dh: sub.p256dh, auth: sub.auth, active: true, last_seen_at: nowIso, device_label: label, user_agent: ua, ended_at: null, ended_reason: null }).eq('id', row.id);
      } else {
        res = await db.from(PUSH_TABLE).insert({ user_id: who.userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, active: true, device_label: label, user_agent: ua });
      }
    } catch (eW) { res = { error: eW }; }
    if (!res || res.error) { return answer({ ok: false, error: 'Phone alerts could not be saved right now — nothing was changed.' }, 503); }
    var after = await myDevices(db, who.userId);
    return answer({ ok: true, mine: after.n });
  }

  if (action === 'unsubscribe') {
    // v55.83-AIC (Max 20 Dec: "It shouldn't be a turn off") — alerts stay on for everyone; only the owner switches a device off
    if (!mayTurnOff(who.role)) { return answer({ ok: false, error: 'Phone alerts stay on for everyone. Only the owner can switch a device off.' }, 403); }
    var ep = String(body.endpoint || '');
    if (!ep) { return answer({ ok: false, error: 'No device was named.' }, 400); }
    var off;
    try { off = await db.from(PUSH_TABLE).update({ active: false, ended_at: new Date().toISOString(), ended_reason: ENDED.turnedOff }).eq('endpoint', ep).eq('user_id', who.userId).eq('active', true); } catch (eO) { off = { error: eO }; }
    if (!off || off.error) { return answer({ ok: false, error: 'This could not be saved right now.' }, 503); }
    return answer({ ok: true });
  }

  if (action === 'test') {
    var t;
    try { t = await db.from(PUSH_TABLE).select(SUB_COLS).eq('user_id', who.userId).eq('active', true).limit(MAX_DEVICES_PER_PERSON); } catch (eT) { t = { error: eT }; }
    if (!t || t.error) { return answer({ ok: false, error: 'Your devices could not be read right now.' }, 503); }
    if (!(t.data || []).length) { return answer({ ok: false, error: 'Alerts are not on for any of your devices yet.' }, 400); }
    var selfRing = await armSelfTest(who, t.data, process.env);
    var tr = await ringDevices(db, t.data, testPush(), k, selfRing);
    await noteRing(db, [who.userId], testPush(), tr.per, who.userId, selfRing);
    return answer({ ok: true, devices: tr.devices, delivered: tr.delivered });
  }

  if (action === 'send_latest') {
    // only the people who can use "Message the team" ring phones, and only for a message they themselves just sent
    if (!isAdminRole(who.role)) { return answer({ ok: false, error: 'Only an admin sends team messages.' }, 403); }
    var ids = [who.userId];
    if (who.authUserId && who.authUserId !== who.userId) { ids.push(who.authUserId); }
    var a;
    // v55.83-AIC — the screen now names the message it just saved, so two messages sent seconds apart each ring for themselves.
    // (An older open screen sends no id: then it is the sender's newest message, as before.) Still only the sender's own message.
    var msgId = body.id === undefined || body.id === null ? '' : String(body.id).substring(0, 80);
    try {
      var aq = db.from('announcements').select('id, title, priority, target_user, posted_by, active, created_at').in('posted_by', ids);
      if (msgId) { aq = aq.eq('id', /^[0-9]+$/.test(msgId) ? Number(msgId) : msgId); }
      a = await aq.order('created_at', { ascending: false }).limit(1);
    } catch (eA) { a = { error: eA }; }
    if (!a || a.error) { return answer({ ok: false, error: 'The message could not be read, so no phone rang.' }, 503); }
    var msg = (a.data || [])[0];
    if (!msg || msg.active === false || !recentEnough(msg, Date.now())) { return answer({ ok: true, people: 0, devices: 0, delivered: 0, note: 'No message of yours from the last 10 minutes.' }); }
    var u;
    try { u = await db.from('users').select('id, name, active').limit(500); } catch (eU) { u = { error: eU }; }
    if (!u || u.error) { return answer({ ok: false, error: 'The team list could not be read, so no phone rang.' }, 503); }
    var users = u.data || [];
    var people = teamMessageRecipients(msg, users);
    if (!people.length) { return answer({ ok: true, people: 0, devices: 0, delivered: 0 }); }
    var senderName = '';
    for (var i = 0; i < users.length; i++) { if (users[i].id === msg.posted_by) { senderName = users[i].name || ''; } }
    var subs;
    try { subs = await db.from(PUSH_TABLE).select(SUB_COLS).in('user_id', people).eq('active', true).limit(1000); } catch (eS) { subs = { error: eS }; }
    if (!subs || subs.error) { return answer({ ok: false, error: 'The phone list could not be read, so no phone rang.' }, 503); }
    // v55.83-AJA: through ringPeople like every other alert: sent, written down for each person (AIC.2), and with the ticks for the sender
    var rr = await ringPeople(db, people, teamMessagePush(msg, senderName), process.env, { actorId: who.userId, subs: subs.data || [] });
    return answer({ ok: true, people: people.length, devices: rr.devices, delivered: rr.delivered });
  }

  return answer({ ok: false, error: 'Unknown action.' }, 400);
}
