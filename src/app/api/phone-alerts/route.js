// /api/phone-alerts — v55.83-AHZ, phone alerts (Max 19 Dec 2026: "notifications come on your phone if you're out").
// Every call needs the sign-in token; the person is the verified signed-in person, never an id from the screen.
//   POST { action: 'config' }                      -> { ok, ready, publicKey, mine }            is the Hub side on, and how many of my devices are on
//   POST { action: 'subscribe', subscription }     -> { ok, mine }                               this device rings for me (saved or refreshed)
//   POST { action: 'unsubscribe', endpoint }       -> { ok }                                     this device stops (the line is kept, marked off)
//   POST { action: 'test' }                        -> { ok, devices, delivered }                 a test alert to MY devices only
//   POST { action: 'send_latest' }                 -> { ok, people, devices, delivered }         ring the phones for the team message I just sent
// The alert says only who sent the message. Nothing is ever deleted: a device that is gone is marked off with the reason.
// Table: sql/v55-83-AHZ-phone-alerts.sql (browser has no access; only this route, with the server key).
// SWC-safe: var + string concatenation only.
import { requireSignedIn, isAdminRole, guardFail } from '../../../lib/route-guards';
import { PUSH_TABLE, PUSH_SUBJECT, MAX_DEVICES_PER_PERSON, cleanSubscription, deviceLabel, recentEnough, teamMessageRecipients, teamMessagePush, testPush } from '../../../lib/phone-alerts';
import { sendWebPush, publicKeyFromPrivate } from '../../../lib/web-push-lite';

export var dynamic = 'force-dynamic';
export var runtime = 'nodejs';
export var maxDuration = 30;

var NO_STORE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
var SUB_COLS = 'id, user_id, endpoint, p256dh, auth, active';
function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: NO_STORE }); }

// the two Vercel settings. ready only when both are there AND they are a pair.
function keys() {
  var pub = String(process.env.HUB_PUSH_PUBLIC_KEY || '').trim();
  var priv = String(process.env.HUB_PUSH_PRIVATE_KEY || '').trim();
  if (!pub || !priv) { return { ready: false, why: 'keys_missing', publicKey: '' }; }
  var pair = false;
  try { pair = publicKeyFromPrivate(priv) === pub.replace(/=+$/, ''); } catch (e) { pair = false; }
  if (!pair) { return { ready: false, why: 'keys_not_a_pair', publicKey: '' }; }
  return { ready: true, why: '', publicKey: pub.replace(/=+$/, ''), privateKey: priv };
}

async function myDevices(db, userId) {
  try {
    var r = await db.from(PUSH_TABLE).select('id').eq('user_id', userId).eq('active', true).limit(50);
    if (r.error) { return { ok: false, n: 0 }; }
    return { ok: true, n: (r.data || []).length };
  } catch (e) { return { ok: false, n: 0 }; }
}

// send one payload to a list of saved devices and write the result on each line
async function ring(db, subs, payload, k) {
  var text = JSON.stringify(payload);
  var nowIso = new Date().toISOString();
  var results = await Promise.all((subs || []).map(function (s) {
    return sendWebPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, text, { subject: PUSH_SUBJECT, publicKey: k.publicKey, privateKey: k.privateKey, urgent: true })
      .then(function (r) { return { sub: s, r: r }; }, function () { return { sub: s, r: { ok: false, status: 0, gone: false } }; });
  }));
  var delivered = 0;
  await Promise.all(results.map(function (x) {
    var patch;
    if (x.r.ok) { delivered++; patch = { last_ok_at: nowIso }; }
    else if (x.r.gone) { patch = { active: false, ended_at: nowIso, ended_reason: 'gone', last_error: 'The phone no longer accepts alerts (' + x.r.status + ').', last_error_at: nowIso }; }
    else { patch = { last_error: 'Not delivered (' + (x.r.status || x.r.error || 'no answer') + ').', last_error_at: nowIso }; }
    return db.from(PUSH_TABLE).update(patch).eq('id', x.sub.id).then(function () { return null; }, function () { return null; });
  }));
  return { devices: (subs || []).length, delivered: delivered };
}

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person, so phone alerts cannot be set.' }, 403); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  var action = String(body.action || 'config');
  var db = who.db;
  var k = keys();

  if (action === 'config') {
    var mine = await myDevices(db, who.userId);
    return answer({ ok: true, ready: k.ready && mine.ok, why: !k.ready ? k.why : (mine.ok ? '' : 'table_missing'), publicKey: k.ready ? k.publicKey : '', mine: mine.n });
  }

  if (!k.ready) { return answer({ ok: false, error: 'Phone alerts are not switched on in the Hub yet.', why: k.why }, 503); }

  if (action === 'subscribe') {
    var sub = cleanSubscription(body.subscription);
    if (!sub) { return answer({ ok: false, error: 'This device did not give a valid alert address, so nothing was saved.' }, 400); }
    var ua = String(req.headers.get('user-agent') || '').substring(0, 300);
    var nowIso = new Date().toISOString();
    var found;
    try { found = await db.from(PUSH_TABLE).select(SUB_COLS).eq('endpoint', sub.endpoint).limit(1); } catch (eF) { found = { error: eF }; }
    if (!found || found.error) { return answer({ ok: false, error: 'Phone alerts could not be saved right now — nothing was changed.' }, 503); }
    var row = (found.data || [])[0];
    var res;
    try {
      if (row) {
        // the same phone again: refreshed, and it now rings for whoever is signed in on it
        res = await db.from(PUSH_TABLE).update({ user_id: who.userId, p256dh: sub.p256dh, auth: sub.auth, active: true, last_seen_at: nowIso, device_label: deviceLabel(ua), user_agent: ua, ended_at: null, ended_reason: null }).eq('id', row.id);
      } else {
        var have = await myDevices(db, who.userId);
        if (have.n >= MAX_DEVICES_PER_PERSON) { return answer({ ok: false, error: 'Alerts are already on for ' + have.n + ' of your devices. Turn one off first.' }, 400); }
        res = await db.from(PUSH_TABLE).insert({ user_id: who.userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, active: true, device_label: deviceLabel(ua), user_agent: ua });
      }
    } catch (eW) { res = { error: eW }; }
    if (!res || res.error) { return answer({ ok: false, error: 'Phone alerts could not be saved right now — nothing was changed.' }, 503); }
    var after = await myDevices(db, who.userId);
    return answer({ ok: true, mine: after.n });
  }

  if (action === 'unsubscribe') {
    var ep = String(body.endpoint || '');
    if (!ep) { return answer({ ok: false, error: 'No device was named.' }, 400); }
    var off;
    try { off = await db.from(PUSH_TABLE).update({ active: false, ended_at: new Date().toISOString(), ended_reason: 'turned_off' }).eq('endpoint', ep).eq('user_id', who.userId); } catch (eO) { off = { error: eO }; }
    if (!off || off.error) { return answer({ ok: false, error: 'This could not be saved right now.' }, 503); }
    return answer({ ok: true });
  }

  if (action === 'test') {
    var t;
    try { t = await db.from(PUSH_TABLE).select(SUB_COLS).eq('user_id', who.userId).eq('active', true).limit(MAX_DEVICES_PER_PERSON); } catch (eT) { t = { error: eT }; }
    if (!t || t.error) { return answer({ ok: false, error: 'Your devices could not be read right now.' }, 503); }
    if (!(t.data || []).length) { return answer({ ok: false, error: 'Alerts are not on for any of your devices yet.' }, 400); }
    var tr = await ring(db, t.data, testPush(), k);
    return answer({ ok: true, devices: tr.devices, delivered: tr.delivered });
  }

  if (action === 'send_latest') {
    // only the people who can use "Message the team" ring phones, and only for a message they themselves just sent
    if (!isAdminRole(who.role)) { return answer({ ok: false, error: 'Only an admin sends team messages.' }, 403); }
    var ids = [who.userId];
    if (who.authUserId && who.authUserId !== who.userId) { ids.push(who.authUserId); }
    var a;
    try { a = await db.from('announcements').select('id, title, priority, target_user, posted_by, active, created_at').in('posted_by', ids).order('created_at', { ascending: false }).limit(1); } catch (eA) { a = { error: eA }; }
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
    var rr = await ring(db, subs.data || [], teamMessagePush(msg, senderName), k);
    return answer({ ok: true, people: people.length, devices: rr.devices, delivered: rr.delivered });
  }

  return answer({ ok: false, error: 'Unknown action.' }, 400);
}
