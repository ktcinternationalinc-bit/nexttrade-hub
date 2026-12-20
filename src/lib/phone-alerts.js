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

// touch = the device itself says it is a touch device. An iPad in "desktop site" mode calls itself a Mac; with touch it is an iPad.
export function deviceLabel(ua, touch) {
  var s = String(ua || '');
  if (/iPhone/i.test(s)) { return 'iPhone'; }
  if (/iPad/i.test(s)) { return 'iPad'; }
  if (/Android/i.test(s)) { return /Mobile/i.test(s) ? 'Android phone' : 'Android tablet'; }
  if (/Windows/i.test(s)) { return 'Windows computer'; }
  if (/Macintosh|Mac OS X/i.test(s)) { return touch === true ? 'iPad' : 'Mac'; }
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

// ---- Everyone reachable, always (Max 20 Dec 2026: "It shouldn't be a turn off" / "I don't think every alert goes out marked as urgent.
// It shouldn't.") ----
// Why a device line was switched off. Nothing is deleted: the line stays with its reason.
//   turned_off        the owner (super-admin) switched this device off        gone      the phone service says the address is dead
//   signed_out        the person pressed Sign out on that device               removed_by_owner   the owner removed it (a lost phone)
export var ENDED = { turnedOff: 'turned_off', gone: 'gone', signedOut: 'signed_out', removed: 'removed_by_owner' };
export var ENDED_WORDS = { turned_off: 'switched off', gone: 'no longer answers', signed_out: 'signed out', removed_by_owner: 'removed by the owner' };

// a device a person carries (a phone or a tablet), as opposed to a computer on a desk
export function isCarried(label) { return /iPhone|iPad|Android/i.test(String(label || '')); }

// Who can be reached. One line per active person, problems first:
//   reach 'none' (no device rings) → 'computer_only' (rings only on a desk) → 'phone' (a phone or tablet rings)
// devices = the lines that are on (never the address or the keys); lastEnded = the newest switched-off line, to say why nobody is reached.
export function reachList(users, subs) {
  var byUser = {};
  (subs || []).forEach(function (s) {
    if (!s || !s.user_id) { return; }
    if (!byUser[s.user_id]) { byUser[s.user_id] = []; }
    byUser[s.user_id].push(s);
  });
  var rank = { none: 0, computer_only: 1, phone: 2 };
  var out = filterActiveUsers(users || []).filter(function (u) { return u && u.id; }).map(function (u) {
    var lines = byUser[u.id] || [];
    var on = lines.filter(function (s) { return s.active === true; });
    var ended = lines.filter(function (s) { return s.active !== true && s.ended_at; })
      .sort(function (a, b) { return String(b.ended_at).localeCompare(String(a.ended_at)); })[0] || null;
    var carried = on.some(function (s) { return isCarried(s.device_label); });
    return {
      id: u.id, name: String(u.name || '').trim() || 'No name',
      reach: !on.length ? 'none' : (carried ? 'phone' : 'computer_only'),
      devices: on.map(function (s) {
        return { id: s.id, label: s.device_label || 'Device', carried: isCarried(s.device_label), last_seen_at: s.last_seen_at || null, last_ok_at: s.last_ok_at || null, last_error_at: s.last_error_at || null };
      }).sort(function (a, b) { return String(b.last_seen_at || '').localeCompare(String(a.last_seen_at || '')); }),
      lastEnded: ended ? { label: ended.device_label || 'Device', reason: ended.ended_reason || '', at: ended.ended_at } : null,
    };
  });
  out.sort(function (a, b) { return (rank[a.reach] - rank[b.reach]) || a.name.localeCompare(b.name); });
  return out;
}

export function reachCounts(list) {
  var c = { people: 0, phone: 0, computer_only: 0, none: 0 };
  (list || []).forEach(function (p) { c.people++; if (c[p.reach] !== undefined) { c[p.reach]++; } });
  return c;
}

// The bar that stays on a phone or tablet until alerts are on there ('none' = no bar). A computer never shows it: the Hub's own
// pop-up reaches a person at a desk. 'turn_on' is one tap; the others need steps, which the Phone alerts box shows.
export function gateState(d) {
  var x = d || {};
  if (!x.signedIn || !(x.isIos || x.isAndroid)) { return 'none'; }
  if (x.ownerOff) { return 'none'; } // the owner switched this device off: the bar does not ask the owner to undo it
  var s = alertState(x);
  if (s === 'on' || s === 'not_ready') { return 'none'; }
  return s === 'off' ? 'turn_on' : s;
}

// may this person switch a device off? Only the owner. Everyone else: alerts stay on (signing out is the one thing that stops a device).
export function mayTurnOff(role) { return role === 'super_admin'; }
