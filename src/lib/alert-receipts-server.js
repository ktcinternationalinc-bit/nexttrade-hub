// v55.83-AJA — ticks for the sender, server side (the rules and the words are in lib/alert-ticks.js). Three things live here:
//   armRing        before an alert leaves: a one-time token for each device, its fingerprint written in the alert history
//   recordReceipt  a phone reports with that token that the alert arrived or was tapped. NO SIGN-IN: the phone's alerts program has none
//   ticksAbout     the sender reads how far their alerts got
// No new table: the lines go in the history every alert is already written in (add-only; a report counts once, the database refuses a
// second one). Nothing here changes or deletes a line, and nothing here can stop an alert: an alert without a token still rings.
// SWC-safe: var + string concatenation only.
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { ALERT_LOG, alertSubject, phoneOpensIt, withPhoneLink, testPush } from './phone-alerts';
import { TICK_KINDS, RECEIPT_KINDS, tickSubject, maySeeTicket, ticksOf, askScope } from './alert-ticks';

export var RECEIPT_DAYS = 14;    // a phone that was off for a while can still report; later than this it adds nothing
export var ARM_WAIT_MS = 2500;   // the one write before an alert leaves is waited for no longer than this
export var ABOUT_MAX = 20;       // things asked about in one question (the team message list shows 20)
var ABOUT_GROUP = 4; var ABOUT_ROWS = 900; // read in small groups, well under the 1000 lines one answer may carry, so a cut answer is noticed

// The Hub server's own database client, for the one call that has no sign-in. Only with the server key, never the public one. Made once.
var SERVICE = { key: '', db: null };
export function serviceDb(env) {
  var e = env || {};
  var url = e.NEXT_PUBLIC_SUPABASE_URL || e.SUPABASE_URL;
  var key = e.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) { return null; }
  if (SERVICE.db && SERVICE.key === url + '|' + key) { return SERVICE.db; }
  try { SERVICE = { key: url + '|' + key, db: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) }; return SERVICE.db; } catch (err) { return null; }
}

// A token checks itself: 24 random characters + 16 that only this Hub can make from them (with its own alerts key). A made-up token
// is thrown away before the database is touched, so guessing costs the Hub nothing.
function tokenMac(env, rand) {
  var k = String((env || {}).HUB_PUSH_PRIVATE_KEY || '').trim();
  return k ? crypto.createHmac('sha256', 'hub-alert-receipt-v1:' + k).update(String(rand)).digest('base64url').substring(0, 16) : '';
}
export function newReceiptToken(env) {
  var rand = crypto.randomBytes(18).toString('base64url');
  var mac = tokenMac(env, rand);
  return mac ? rand + mac : '';
}
export function receiptTokenOk(token, env) {
  var t = typeof token === 'string' ? token : '';
  if (!/^[A-Za-z0-9_-]{40}$/.test(t)) { return false; }
  var want = tokenMac(env, t.substring(0, 24));
  if (!want) { return false; }
  try { return crypto.timingSafeEqual(Buffer.from(t.substring(24)), Buffer.from(want)); } catch (e) { return false; }
}
export function tokenHash(token) { return crypto.createHash('sha256').update(String(token)).digest('hex'); }

// a wait that gives up: it answers 'late' when the time is over or the write fails. The write itself may still land; that does no harm.
function within(ms, wait, late) {
  return new Promise(function (resolve) {
    var over = false;
    var end = function (v) { if (!over) { over = true; clearTimeout(timer); resolve(v); } };
    var timer = setTimeout(function () { end(late); }, ms);
    Promise.resolve(wait).then(end, function () { end(late); });
  });
}

// Before an alert leaves. Answers the ring: { started, mark, tokens: { device id: token } }. No token for an alert that is not written
// down, for one with no devices, and when the fingerprints could not be saved in time: such an alert rings exactly as before, and the
// sender then sees only "sent".
export async function armRing(db, subs, payload, actorId, env) {
  return prepareRing(db, subs, payload, actorId, env, false);
}

// Only the signed-in self-test may arm a test. Keep generic test pushes untracked.
// The signed-in identity and its saved, active subscriptions come from the server.
export async function armSelfTest(who, subs, env) {
  var me = who && !who.error && who.userId;
  var mine = me && who.db && Array.isArray(subs) && subs.length && subs.every(function (s) {
    return s && s.id && s.active === true && s.user_id === me;
  });
  return prepareRing(who && who.db, subs, testPush(), me, env, !!mine);
}

async function prepareRing(db, subs, payload, actorId, env, selfTest) {
  var ring = { started: Date.now(), mark: crypto.randomBytes(6).toString('hex'), tokens: {} };
  try {
    var subject = alertSubject(payload);
    if (!subject || (payload && payload.kind === 'test' && !selfTest)) { return ring; }
    var tokens = {}; var rows = [];
    (subs || []).forEach(function (s) {
      var t = s && s.id && s.user_id ? newReceiptToken(env) : '';
      if (!t) { return; }
      tokens[s.id] = t;
      rows.push({ subject: subject, kind: 'armed', actor_id: actorId || null, person_id: s.user_id, token_hash: tokenHash(t),
        data: { ring: ringName(ring), device: String(s.device_label || 'Device').substring(0, 40) } });
    });
    if (!rows.length) { return ring; }
    var w = await within(ARM_WAIT_MS, db.from(ALERT_LOG).insert(rows), null);
    if (w && !w.error) { ring.tokens = tokens; }
    return ring;
  } catch (err) { return ring; }
}
export function ringName(ring) { return String(ring.started) + '-' + String(ring.mark).substring(0, 24); }

// Can this device say that the alert arrived? Not without a token, and not when the phone shows the alert by itself: an iPhone or
// iPad does that with an alert about a record (AIC.1), and then no program of ours runs that could report.
export function deviceTells(sub, payload, ring) {
  if (!ring || !ring.tokens || !sub || !ring.tokens[sub.id]) { return false; }
  return !(phoneOpensIt(sub) && withPhoneLink(payload) !== payload);
}

// The phone's report. All it can ever do is add one line ("reached" or "tapped") for the alert that carried this token, within two
// weeks. A repeat is refused by the database. Never throws; what it answers is for the tests, the route tells nobody.
export async function recordReceipt(db, token, kind, env, nowMs) {
  try {
    if (RECEIPT_KINDS.indexOf(kind) === -1 || !receiptTokenOk(token, env)) { return false; }
    var h = tokenHash(token);
    var f = await db.from(ALERT_LOG).select('subject, person_id, data, at').eq('token_hash', h).eq('kind', 'armed').limit(1);
    var a = f && !f.error ? (f.data || [])[0] : null;
    if (!a) { return false; }
    var age = (Number(nowMs) || Date.now()) - new Date(a.at).getTime();
    if (!(age <= RECEIPT_DAYS * 24 * 60 * 60 * 1000)) { return false; }
    var d = a.data || {};
    var w = await db.from(ALERT_LOG).insert({ subject: a.subject, kind: kind, actor_id: null, person_id: a.person_id, token_hash: h,
      data: { ring: String(d.ring || ''), device: String(d.device || 'Device') } });
    return !(w && w.error);
  } catch (err) { return false; }
}

// Which of these may this person ask about? A team message: the one who sent it. A ticket: whoever may see that ticket. The owner of
// the Hub: all. A draft is never asked about here: that goes through the Ask Max route (askTicksFor below), which first checks invoice
// access and that this draft may be seen. Answers { ok, list }.
async function allowed(db, who, subjects) {
  var idsOf = function (kind) { return subjects.filter(function (s) { return s.indexOf(kind + ':') === 0; }).map(function (s) { return s.substring(4); }); };
  var may = {};
  var msgs = idsOf('MSG');
  if (msgs.length) {
    var m = await db.from('announcements').select('id, posted_by').in('id', msgs).limit(ABOUT_MAX);
    if (!m || m.error) { return { ok: false, list: [] }; }
    (m.data || []).forEach(function (a) { if (a && (who.role === 'super_admin' || (a.posted_by && (a.posted_by === who.userId || a.posted_by === who.authUserId)))) { may['MSG:' + String(a.id).toLowerCase()] = true; } });
  }
  var tkts = idsOf('TKT');
  if (tkts.length) {
    var t = await db.from('tickets').select('id, assigned_to, additional_assignees, created_by, is_private, private_to, is_confidential').in('id', tkts).limit(ABOUT_MAX);
    if (!t || t.error) { return { ok: false, list: [] }; }
    (t.data || []).forEach(function (x) { if (maySeeTicket(x, who)) { may['TKT:' + String(x.id).toLowerCase()] = true; } });
  }
  return { ok: true, list: subjects.filter(function (s) { return may[s] === true; }) };
}
async function linesAbout(db, subjects) {
  var r = await db.from(ALERT_LOG).select('id, subject, kind, actor_id, person_id, data, at').in('subject', subjects).in('kind', TICK_KINDS).order('id', { ascending: false }).limit(ABOUT_ROWS);
  return r && !r.error ? { ok: true, rows: r.data || [], full: (r.data || []).length >= ABOUT_ROWS } : { ok: false, rows: [], full: false };
}
// The names beside the ticks, in the order of the alphabet.
async function named(db, ticks) {
  var ids = [];
  Object.keys(ticks).forEach(function (s) { ticks[s].forEach(function (x) { if (ids.indexOf(x.id) === -1) { ids.push(x.id); } }); });
  var names = {};
  if (ids.length) {
    var u = await db.from('users').select('id, name').in('id', ids).limit(500);
    if (u && !u.error) { (u.data || []).forEach(function (x) { if (x && x.id) { names[x.id] = String(x.name || '').trim(); } }); }
  }
  Object.keys(ticks).forEach(function (s) {
    ticks[s] = ticks[s].map(function (x) { return { id: x.id, name: names[x.id] || 'Someone', t: x.t }; })
      .sort(function (x, y) { return x.name.localeCompare(y.name); });
  });
  return ticks;
}
// Ask Max: how far the alert about the current question of one draft got, for whoever asked it, or for whoever answered it.
// ONLY for a caller that has already checked that this person may see this draft. asks = the questions of that draft, as saved. Never throws.
export async function askTicksFor(db, who, orderId, asks) {
  try {
    var s = tickSubject('ASK:' + orderId); var one = askScope(asks, who);
    if (!s || !one) { return { ok: true, ticks: {} }; }
    var g = await linesAbout(db, [s]);
    if (!g.ok) { return { ok: false, ticks: {} }; }
    var list = ticksOf(g.rows, s, who, one); var ticks = {};
    if (list.length) { ticks[s] = list; }
    return { ok: true, ticks: await named(db, ticks) };
  } catch (err) { return { ok: false, ticks: {} }; }
}

// The sender's question. who = { userId, authUserId, role }, the verified signed-in person; about = ['MSG:<id>', 'TKT:<id>'].
// Answers { ok, ticks: { about: [{ id, name, t }] } }; what may not be seen, or never rang, is simply not in it. Never throws. No token,
// no fingerprint and no device address is read here.
export async function ticksAbout(db, who, about) {
  try {
    if (!who || !who.userId) { return { ok: false, ticks: {} }; }
    var subjects = [];
    (Array.isArray(about) ? about : [about]).forEach(function (v) { var s = tickSubject(v); if (s && subjects.indexOf(s) === -1 && subjects.length < ABOUT_MAX) { subjects.push(s); } });
    if (!subjects.length) { return { ok: true, ticks: {} }; }
    var a = await allowed(db, who, subjects);
    if (!a.ok) { return { ok: false, ticks: {} }; }
    var ticks = {};
    var put = function (s, rows) { var list = ticksOf(rows, s, who); if (list.length) { ticks[s] = list; } };
    for (var i = 0; i < a.list.length; i += ABOUT_GROUP) {
      var group = a.list.slice(i, i + ABOUT_GROUP);
      var g = await linesAbout(db, group);
      if (!g.ok) { return { ok: false, ticks: {} }; }
      if (!g.full || group.length === 1) { group.forEach(function (s) { put(s, g.rows); }); continue; } // one thing alone: its newest lines are all there
      for (var j = 0; j < group.length; j++) { // the answer came back full: ask about each by itself, so that nobody is left out
        var one = await linesAbout(db, [group[j]]);
        if (!one.ok) { return { ok: false, ticks: {} }; }
        put(group[j], one.rows);
      }
    }
    return { ok: true, ticks: await named(db, ticks) };
  } catch (err) { return { ok: false, ticks: {} }; }
}
