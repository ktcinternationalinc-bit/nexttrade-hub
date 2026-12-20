// v55.83-AHZ — phone alerts: the rules, with no browser and no database in them (so they can be tested and shared by the
// screen and the server route). An alert on the lock screen says only WHO sent a team message; the message itself is read in the Hub.
// SWC-safe: var + string concatenation only.
import { filterActiveUsers } from './active-users';

export var PUSH_TABLE = 'hub_push_subscriptions';
export var PUSH_SUBJECT = 'https://hub.ktcus.com';
export var SEND_WINDOW_MS = 10 * 60 * 1000; // a team message can ring phones only in its first 10 minutes
export var MAX_DEVICES_PER_PERSON = 10;

// the only places the Hub will ever send an alert to: Google (Android, Chrome), Apple (iPhone, iPad, Mac), Mozilla, Microsoft
var HOSTS = { 'fcm.googleapis.com': 1, 'updates.push.services.mozilla.com': 1 };
var HOST_ENDS = ['.push.apple.com', '.notify.windows.com', '.push.services.mozilla.com'];

export function pushEndpointOk(endpoint) {
  var s = String(endpoint || '');
  if (s.length < 20 || s.length > 2000) { return false; }
  var u;
  try { u = new URL(s); } catch (e) { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) { return false; }
  var h = String(u.hostname || '').toLowerCase();
  if (HOSTS[h]) { return true; }
  for (var i = 0; i < HOST_ENDS.length; i++) {
    if (h.length > HOST_ENDS[i].length && h.lastIndexOf(HOST_ENDS[i]) === h.length - HOST_ENDS[i].length) { return true; }
  }
  return false;
}

// what the browser hands over when a person turns alerts on → { endpoint, p256dh, auth } or null when it is not a real one
export function cleanSubscription(raw) {
  if (!raw || typeof raw !== 'object') { return null; }
  var keys = raw.keys && typeof raw.keys === 'object' ? raw.keys : {};
  var endpoint = String(raw.endpoint || '');
  var p256dh = String(keys.p256dh || '').replace(/=+$/, '');
  var auth = String(keys.auth || '').replace(/=+$/, '');
  if (!pushEndpointOk(endpoint)) { return null; }
  if (!/^[A-Za-z0-9_-]{87}$/.test(p256dh) || p256dh.charAt(0) !== 'B') { return null; }
  if (!/^[A-Za-z0-9_-]{22}$/.test(auth)) { return null; }
  return { endpoint: endpoint, p256dh: p256dh, auth: auth };
}

export function deviceLabel(ua) {
  var s = String(ua || '');
  if (/iPhone/i.test(s)) { return 'iPhone'; }
  if (/iPad/i.test(s)) { return 'iPad'; }
  if (/Android/i.test(s)) { return /Mobile/i.test(s) ? 'Android phone' : 'Android tablet'; }
  if (/Windows/i.test(s)) { return 'Windows computer'; }
  if (/Macintosh|Mac OS X/i.test(s)) { return 'Mac'; }
  return 'Other device';
}

export function recentEnough(announcement, nowMs) {
  var t = announcement && announcement.created_at ? new Date(announcement.created_at).getTime() : NaN;
  if (!isFinite(t)) { return false; }
  var age = (nowMs || Date.now()) - t;
  return age > -60000 && age <= SEND_WINDOW_MS;
}

// whose phones ring for one team message: the one person it was sent to, or every active person except the sender
export function teamMessageRecipients(announcement, users) {
  if (!announcement || announcement.active === false) { return []; }
  if (announcement.target_user) { return [announcement.target_user]; }
  var out = [];
  var list = filterActiveUsers(users || []);
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].id && list[i].id !== announcement.posted_by) { out.push(list[i].id); }
  }
  return out;
}

// what the phone shows. Never the message itself: only who sent it.
export function teamMessagePush(announcement, senderName) {
  var a = announcement || {};
  var from = String(senderName || '').trim();
  var urgent = a.priority === 'urgent';
  return {
    kind: 'team_message',
    id: a.id || '',
    title: (urgent ? 'URGENT · ' : '') + 'KTC Hub · message' + (from ? ' from ' + from : ''),
    body: 'Open the Hub to read it and acknowledge.',
    tag: 'team-msg-' + (a.id || 'x'),
    urgent: urgent,
    url: '/',
  };
}

export function testPush() {
  return { kind: 'test', id: '', title: 'KTC Hub · test alert', body: 'Phone alerts work on this device.', tag: 'hub-test', urgent: false, url: '/' };
}

// which of the six screens the "Phone alerts" box shows on this device
//   not_ready  — the Hub side is not switched on yet        ios_install — iPhone / iPad: add the Hub to the Home Screen first
//   unsupported — this browser cannot show alerts            blocked     — the person blocked alerts for the Hub on this device
//   on / off   — alerts are on / off on this device
export function alertState(d) {
  var x = d || {};
  if (x.serverReady === false) { return 'not_ready'; }
  var can = !!x.hasSW && !!x.hasPush && !!x.hasNotification;
  if (x.isIos && !x.standalone && !can) { return 'ios_install'; }
  if (x.isIos && !x.standalone && !x.subscribed) { return 'ios_install'; }
  if (!can) { return 'unsupported'; }
  if (x.permission === 'denied') { return 'blocked'; }
  if (x.permission === 'granted' && x.subscribed) { return 'on'; }
  return 'off';
}
