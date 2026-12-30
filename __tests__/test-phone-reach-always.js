// Everyone reachable, always — stage 0 of the Hub Loop plan.
// Max 20 Dec 2026, after reading the gaps: "I don't think every alert goes out marked as urgent. It shouldn't." and
// "It shouldn't be a turn off, but it should always [ring]."
// PROVES (pure rules, the REAL sender, the REAL route with a pretend database and pretend phones, the REAL box rendered to HTML, the
// REAL alerts program run in a sandbox, and the text of the changed files; no network, no live data, no SQL; invented people):
//   1. only an alert that says it is urgent is sent as urgent; a test, a question and an ordinary message go as normal alerts;
//   2. there is no off switch for the team: only the owner switches a device off; Sign out stops the device it is pressed on;
//   3. a saved device moves to another person only when the caller proves it is that device; an address alone moves nothing;
//   4. the owner's list: who can be reached, problems first, never the device address or keys; Remove marks a device off, deletes
//      nothing, and the Hub's own page-load check never brings a removed device back;
//   5. a team message rings for the message the screen names, so two sent seconds apart each ring for themselves;
//   6. the bar on a phone: one tap when that is all it takes, never on a computer, never once alerts are on;
//   7. the alerts program: only Hub pages are ever opened, the window in front gets the tap, a changed address is taken at once;
//   8. the page: Sign out stops this device before the sign-in is dropped; the mount, the send and What's New are in place;
//   9. the Hub's own record decides, not the phone's memory: a removed or switched-off device stays off through a sign-out and a
//      sign-in; Sign out is RUN here against a pretend phone (it tells the Hub, keeps the phone's address, never waits past 2.5 s).
//   node __tests__/test-phone-reach-always.js
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var crypto = require('crypto');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }

var WP = require('../src/lib/web-push-lite');
var PA = require('../src/lib/phone-alerts');
var BOX = require('../src/components/PhoneAlerts');
var React = require('react');
var RDS = require('react-dom/server');

function makePhone(endpoint) {
  var ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  return { endpoint: endpoint, p256dh: WP.b64u(ecdh.getPublicKey()), auth: WP.b64u(crypto.randomBytes(16)) };
}
function handOver(p) { return { endpoint: p.endpoint, keys: { p256dh: p.p256dh, auth: p.auth } }; }
function makeServerKeys() {
  var kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  var jwk = kp.privateKey.export({ format: 'jwk' });
  return { priv: jwk.d, pub: WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(jwk.x), WP.fromB64u(jwk.y)])) };
}
var K = makeServerKeys();
var id = function (n) { return '60000000-0000-4000-8000-0000000000' + String(n).padStart(2, '0'); };
var OWNER = id(1), ADMIN = id(2), ANA = id(3), BEN = id(4), CAL = id(5), GONE = id(6);
var USERS = [{ id: OWNER, name: 'Olive Owner', active: true }, { id: ADMIN, name: 'Adam Admin', active: true }, { id: ANA, name: 'Ana Sample', active: true },
  { id: BEN, name: 'Ben Sample', active: true }, { id: CAL, name: 'Cal Sample', active: true }, { id: GONE, name: 'Gone Sample', active: false }];
var IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)';
var ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari';
var WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

console.log('\n1. The rules');
check('a phone or a tablet is a device a person carries; a computer is not', PA.isCarried('iPhone') && PA.isCarried('iPad') && PA.isCarried('Android phone') && PA.isCarried('Android tablet') && !PA.isCarried('Windows computer') && !PA.isCarried('Mac') && !PA.isCarried(''));
check('only the owner may switch a device off', PA.mayTurnOff('super_admin') && !PA.mayTurnOff('admin') && !PA.mayTurnOff('team') && !PA.mayTurnOff('staff') && !PA.mayTurnOff('') && !PA.mayTurnOff(undefined));
var lines = [
  { id: 'd1', user_id: ANA, device_label: 'iPhone', active: true, last_seen_at: '2026-12-20T12:00:00Z', last_ok_at: '2026-12-20T12:05:00Z', endpoint: 'https://secret.example/1', p256dh: 'KEY', auth: 'AUTH' },
  { id: 'd2', user_id: ANA, device_label: 'Windows computer', active: true, last_seen_at: '2026-12-19T12:00:00Z' },
  { id: 'd3', user_id: BEN, device_label: 'Windows computer', active: true, last_seen_at: '2026-12-20T12:00:00Z' },
  { id: 'd4', user_id: CAL, device_label: 'Android phone', active: false, ended_at: '2026-12-18T12:00:00Z', ended_reason: 'signed_out' },
  { id: 'd5', user_id: CAL, device_label: 'iPhone', active: false, ended_at: '2026-12-19T12:00:00Z', ended_reason: 'removed_by_owner' },
  { id: 'd6', user_id: GONE, device_label: 'iPhone', active: true },
];
var list = PA.reachList(USERS, lines);
check('the list has every active person once, and nobody who left', list.length === 5 && list.every(function (p) { return p.id !== GONE; }), list.map(function (p) { return p.name; }));
check('problems first: not reachable, then computer only, then on a phone; by name inside each', JSON.stringify(list.map(function (p) { return p.name + ':' + p.reach; })) === JSON.stringify(['Adam Admin:none', 'Cal Sample:none', 'Olive Owner:none', 'Ben Sample:computer_only', 'Ana Sample:phone']), list.map(function (p) { return p.name + ':' + p.reach; }));
var ana = list.filter(function (p) { return p.id === ANA; })[0];
check('a person is on a phone when at least one carried device rings; the newest opened device is first', ana.devices.length === 2 && ana.devices[0].label === 'iPhone' && ana.devices[0].carried === true && ana.devices[1].carried === false);
var cal = list.filter(function (p) { return p.id === CAL; })[0];
check('for a person nobody reaches, the list says which device went off last and why', cal.devices.length === 0 && cal.lastEnded && cal.lastEnded.label === 'iPhone' && cal.lastEnded.reason === 'removed_by_owner');
check('the list never carries a device address or its keys', JSON.stringify(list).indexOf('secret.example') < 0 && JSON.stringify(list).indexOf('KEY') < 0 && JSON.stringify(list).indexOf('AUTH') < 0);
check('the counts add up', JSON.stringify(PA.reachCounts(list)) === JSON.stringify({ people: 5, phone: 1, computer_only: 1, none: 3 }), PA.reachCounts(list));
check('every reason a device went off has plain words', ['turned_off', 'gone', 'signed_out', 'removed_by_owner'].every(function (k) { return typeof PA.ENDED_WORDS[k] === 'string' && PA.ENDED_WORDS[k].length > 3; }));

var can = { hasSW: true, hasPush: true, hasNotification: true, signedIn: true, serverReady: true };
check('the bar: an Android phone with alerts not on yet needs one tap', PA.gateState(Object.assign({ isAndroid: true, permission: 'default' }, can)) === 'turn_on');
check('the bar: an iPhone in Safari (not on the Home Screen) is shown the steps', PA.gateState({ isIos: true, standalone: false, signedIn: true, serverReady: true }) === 'ios_install');
check('the bar: a phone where alerts were blocked is shown the steps', PA.gateState(Object.assign({ isAndroid: true, permission: 'denied' }, can)) === 'blocked');
check('the bar: a phone browser that cannot show alerts is told so', PA.gateState({ isAndroid: true, signedIn: true, serverReady: true }) === 'unsupported');
check('the bar is never shown once alerts are on', PA.gateState(Object.assign({ isAndroid: true, permission: 'granted', subscribed: true }, can)) === 'none');
check('the bar is never shown on a computer', PA.gateState(Object.assign({ permission: 'default' }, can)) === 'none');
check('the bar does not ask the owner to undo the owner\'s own Turn off', PA.gateState(Object.assign({ isAndroid: true, permission: 'granted', subscribed: false, ownerOff: true }, can)) === 'none' && PA.gateState(Object.assign({ isAndroid: true, permission: 'granted', subscribed: false }, can)) === 'turn_on');
check('an iPad that calls itself a Mac (desktop site mode) is listed as an iPad when the device says it is a touch device', PA.deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true) === 'iPad' && PA.deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)') === 'Mac' && PA.deviceLabel(WINDOWS, true) === 'Windows computer' && PA.isCarried('iPad'));
check('the bar is never shown to someone who is not signed in, or before the Hub side is switched on', PA.gateState(Object.assign({ isAndroid: true }, can, { signedIn: false })) === 'none' && PA.gateState(Object.assign({ isAndroid: true }, can, { serverReady: false })) === 'none');

console.log('\n2. Only "Now" is urgent');
var sent = [];
global.fetch = async function (url, init) { sent.push({ url: String(url), init: init }); return { status: 201 }; };
var SRV = require('../src/lib/phone-alerts-server');
var ASK = require('../src/lib/preload-ask');
function Q(tables, name) { this.t = tables; this.name = name; this.filters = []; this.op = 'select'; this.payload = null; this.lim = null; this.ord = null; }
var deletes = 0;
Q.prototype.select = function () { return this; };
Q.prototype.eq = function (c, v) { this.filters.push(function (r) { return r[c] === v; }); return this; };
Q.prototype.in = function (c, vs) { this.filters.push(function (r) { return vs.indexOf(r[c]) >= 0; }); return this; };
Q.prototype.order = function (c, o) { this.ord = [c, o && o.ascending === false ? -1 : 1]; return this; };
Q.prototype.limit = function (n) { this.lim = n; return this; };
Q.prototype.update = function (p) { this.op = 'update'; this.payload = p; return this; };
Q.prototype.insert = function (p) { this.op = 'insert'; this.payload = p; return this; };
Q.prototype.delete = function () { deletes++; throw new Error('a delete was tried'); };
Q.prototype.run = function () {
  var self = this; var t = this.t[this.name];
  if (!t) { return { data: null, error: { message: 'relation "' + this.name + '" does not exist' } }; }
  if (this.op === 'insert') { var row = Object.assign({ id: 'line-' + (t.length + 1), active: true }, this.payload); t.push(row); return { data: [row], error: null }; }
  var rows = t.filter(function (r) { return self.filters.every(function (f) { return f(r); }); });
  if (this.op === 'update') { rows.forEach(function (r) { Object.assign(r, self.payload); }); return { data: rows, error: null }; }
  if (this.ord) { rows = rows.slice().sort(function (a, b) { return String(a[self.ord[0]]).localeCompare(String(b[self.ord[0]])) * self.ord[1]; }); }
  if (this.lim !== null) { rows = rows.slice(0, this.lim); }
  return { data: rows, error: null };
};
Q.prototype.then = function (res, rej) { return Promise.resolve().then(this.run.bind(this)).then(res, rej); };
function fakeDb(tables) { return { from: function (n) { return new Q(tables, n); } }; }

var WHO = null;
var guardsPath = require.resolve('../src/lib/route-guards');
require.cache[guardsPath] = { id: guardsPath, filename: guardsPath, loaded: true, exports: {
  requireSignedIn: async function () { return WHO || { error: 'Sign in to the Hub first.', status: 401 }; },
  isAdminRole: function (r) { return r === 'super_admin' || r === 'admin'; },
  guardFail: function (r) { return Response.json({ ok: false, error: r.error }, { status: r.status || 401 }); } } };
function ask(body, ua) { return { headers: { get: function (h) { return String(h).toLowerCase() === 'user-agent' ? (ua || IPHONE) : ''; } }, json: async function () { return body; } }; }
var ROUTE = require('../src/app/api/phone-alerts/route.js');
async function call(body, ua) { var res = await ROUTE.POST(ask(body, ua)); var j = await res.json(); return { status: res.status, j: j, raw: JSON.stringify(j) }; }

(async function () {
  process.env.HUB_PUSH_PUBLIC_KEY = K.pub; process.env.HUB_PUSH_PRIVATE_KEY = K.priv;
  var tables = { users: USERS.slice(), announcements: [], hub_push_subscriptions: [] };
  var db = fakeDb(tables);
  var kk = SRV.pushKeys(process.env);
  var one = makePhone('https://fcm.googleapis.com/fcm/send/urgency-check-1234567890');
  var urgencyOf = async function (payload) { sent.length = 0; await SRV.ringDevices(db, [{ id: 'x', endpoint: one.endpoint, p256dh: one.p256dh, auth: one.auth }], payload, kk); return sent[0] ? sent[0].init.headers.Urgency : 'nothing sent'; };
  // v55.83-AMX — Max 30 Dec 2026: "yeah send all highest priority" (before, since 20 Dec, only an urgent one went at high priority)
  check('every alert asks the phone to show it at once, whatever it says about itself', await urgencyOf({ title: 'a', urgent: true }) === 'high' && await urgencyOf({ title: 'a', urgent: false }) === 'high' && await urgencyOf({ title: 'a' }) === 'high' && await urgencyOf(PA.testPush()) === 'high');
  check('team messages, Ask Max questions and their answers too', await urgencyOf(PA.teamMessagePush({ id: 1, priority: 'info' }, 'Olive Owner')) === 'high' && await urgencyOf(PA.teamMessagePush({ id: 1, priority: 'urgent' }, 'Olive Owner')) === 'high' && await urgencyOf(ASK.askPush({ order_id: 12, invoice_number: 'INV-1' }, 'Ana Sample')) === 'high' && await urgencyOf(ASK.answerPush({ order_id: 12, invoice_number: 'INV-1' }, 'approved')) === 'high');
  check('only the word urgent inside the alert keeps it on the screen until it is pressed; that is not changed (test-alert-tap-opens-record opens the alert and reads it)', rd('public/sw.js').indexOf('requireInteraction: !!d.urgent,') > 0 && PA.testPush().urgent === false && PA.teamMessagePush({ id: 1, priority: 'info' }, 'Olive Owner').urgent === false && PA.teamMessagePush({ id: 1, priority: 'urgent' }, 'Olive Owner').urgent === true);

  console.log('\n3. No off switch for the team; Sign out stops the device');
  var asOwner = { userId: OWNER, authUserId: 'auth-owner', role: 'super_admin', db: db };
  var asAdmin = { userId: ADMIN, authUserId: 'auth-admin', role: 'admin', db: db };
  var asAna = { userId: ANA, authUserId: 'auth-ana', role: 'team', db: db };
  var asBen = { userId: BEN, authUserId: 'auth-ben', role: 'team', db: db };
  var anaPhone = makePhone('https://fcm.googleapis.com/fcm/send/ana-android-1234567890');
  var adminPhone = makePhone('https://web.push.apple.com/admin-iphone-1234567890');
  var ownerPc = makePhone('https://wns2-par02p.notify.windows.com/w/?token=owner-pc-1234567890');
  var lineOf = function (p) { return tables.hub_push_subscriptions.filter(function (x) { return x.endpoint === p.endpoint; })[0] || {}; };
  WHO = asAna; var r = await call({ action: 'subscribe', subscription: handOver(anaPhone) }, ANDROID);
  WHO = asAdmin; await call({ action: 'subscribe', subscription: handOver(adminPhone) }, IPHONE);
  WHO = asOwner; await call({ action: 'subscribe', subscription: handOver(ownerPc) }, WINDOWS);
  check('three people turned alerts on', tables.hub_push_subscriptions.length === 3 && tables.hub_push_subscriptions.every(function (x) { return x.active === true; }));
  WHO = asAna; r = await call({ action: 'config' });
  check('the Hub tells the screen that a team member may not switch off', r.j.ok && r.j.mayTurnOff === false);
  r = await call({ action: 'unsubscribe', endpoint: anaPhone.endpoint });
  check('a team member cannot switch their own device off', r.status === 403 && lineOf(anaPhone).active === true && /stay on/i.test(r.j.error || ''), r.j);
  WHO = asAdmin; r = await call({ action: 'unsubscribe', endpoint: adminPhone.endpoint });
  check('an admin cannot either', r.status === 403 && lineOf(adminPhone).active === true);
  WHO = asOwner; r = await call({ action: 'config' });
  check('the owner may', r.j.mayTurnOff === true);
  r = await call({ action: 'unsubscribe', endpoint: ownerPc.endpoint });
  check('the owner switches off the owner\'s own device, and the line is kept with its reason', r.j.ok && lineOf(ownerPc).active === false && lineOf(ownerPc).ended_reason === 'turned_off' && tables.hub_push_subscriptions.length === 3);
  r = await call({ action: 'subscribe', subscription: handOver(ownerPc), quiet: true }, WINDOWS);
  check('the Hub\'s own page-load check does not undo the owner\'s Turn off', r.j.ok && r.j.off === true && r.j.reason === 'turned_off' && lineOf(ownerPc).active === false && lineOf(ownerPc).ended_reason === 'turned_off', r.j);
  r = await call({ action: 'unsubscribe', endpoint: anaPhone.endpoint });
  check('Turn off only ever acts on the caller\'s own device, also for the owner', lineOf(anaPhone).active === true);
  WHO = asBen; r = await call({ action: 'sign_out_device', endpoint: anaPhone.endpoint });
  check('Sign out cannot stop somebody else\'s device', lineOf(anaPhone).active === true);
  WHO = asAna; r = await call({ action: 'sign_out_device', endpoint: anaPhone.endpoint });
  check('Sign out stops the device it is pressed on, and keeps the line', r.j.ok && lineOf(anaPhone).active === false && lineOf(anaPhone).ended_reason === 'signed_out' && !!lineOf(anaPhone).ended_at && tables.hub_push_subscriptions.length === 3);
  r = await call({ action: 'sign_out_device' });
  check('Sign out with no device named changes nothing', r.status === 400);
  delete process.env.HUB_PUSH_PRIVATE_KEY;
  WHO = asAdmin; r = await call({ action: 'sign_out_device', endpoint: adminPhone.endpoint });
  check('Sign out works even while phone alerts are not switched on in the Hub', r.j.ok && lineOf(adminPhone).ended_reason === 'signed_out');
  process.env.HUB_PUSH_PRIVATE_KEY = K.priv;
  WHO = asAna; r = await call({ action: 'subscribe', subscription: handOver(anaPhone), quiet: true }, ANDROID);
  check('signing in again brings the device back by itself (the page-load check)', r.j.ok && !r.j.removed && lineOf(anaPhone).active === true && lineOf(anaPhone).ended_reason === null && lineOf(anaPhone).user_id === ANA);

  console.log('\n4. A device moves only when the caller proves it is that device');
  var thief = { endpoint: anaPhone.endpoint, keys: { p256dh: makePhone('x').p256dh, auth: makePhone('x').auth } };
  WHO = asBen; r = await call({ action: 'subscribe', subscription: thief }, ANDROID);
  check('knowing a device\'s address alone moves nothing', r.status === 409 && lineOf(anaPhone).user_id === ANA && lineOf(anaPhone).p256dh === anaPhone.p256dh && lineOf(anaPhone).active === true, { status: r.status, user: lineOf(anaPhone).user_id });
  r = await call({ action: 'subscribe', subscription: thief, quiet: true }, ANDROID);
  check('nor does the quiet page-load check', r.status === 409 && lineOf(anaPhone).user_id === ANA);
  r = await call({ action: 'subscribe', subscription: handOver(anaPhone) }, ANDROID);
  check('the real device, with a new person signed in on it, rings for that person', r.j.ok && lineOf(anaPhone).user_id === BEN && lineOf(anaPhone).active === true && tables.hub_push_subscriptions.length === 3);
  WHO = asAna; r = await call({ action: 'subscribe', subscription: handOver(anaPhone), quiet: true }, ANDROID);
  check('and goes back when the first person signs in on it again', r.j.ok && lineOf(anaPhone).user_id === ANA);

  console.log('\n5. The owner\'s list, and removing a lost phone');
  WHO = asAna; r = await call({ action: 'people' });
  check('a team member does not see the list', r.status === 403 && !r.j.list);
  WHO = asAdmin; r = await call({ action: 'people' });
  check('an admin does not see it either', r.status === 403 && !r.j.list);
  r = await call({ action: 'remove_device', id: lineOf(anaPhone).id });
  check('and cannot remove a device', r.status === 403 && lineOf(anaPhone).active === true);
  WHO = asOwner; r = await call({ action: 'people' });
  var names = (r.j.list || []).map(function (p) { return p.name + ':' + p.reach; });
  check('the owner sees every active person, problems first', r.j.ok && JSON.stringify(names) === JSON.stringify(['Adam Admin:none', 'Ben Sample:none', 'Cal Sample:none', 'Olive Owner:none', 'Ana Sample:phone']), names);
  check('with the counts', JSON.stringify(r.j.counts) === JSON.stringify({ people: 5, phone: 1, computer_only: 0, none: 4 }), r.j.counts);
  check('the answer never carries a device address or a key', r.raw.indexOf('googleapis') < 0 && r.raw.indexOf('push.apple') < 0 && r.raw.indexOf(anaPhone.p256dh) < 0 && r.raw.indexOf(anaPhone.auth) < 0 && r.raw.indexOf('endpoint') < 0);
  var adminLine = (r.j.list || []).filter(function (p) { return p.id === ADMIN; })[0] || {};
  check('for someone not reached it says which device went off last and why', adminLine.lastEnded && adminLine.lastEnded.label === 'iPhone' && adminLine.lastEnded.reason === 'signed_out', adminLine);
  delete process.env.HUB_PUSH_PRIVATE_KEY;
  r = await call({ action: 'people' });
  check('the list can be read even while phone alerts are not switched on', r.j.ok && (r.j.list || []).length === 5);
  process.env.HUB_PUSH_PRIVATE_KEY = K.priv;
  r = await call({ action: 'remove_device' });
  check('Remove with no device named changes nothing', r.status === 400);
  r = await call({ action: 'remove_device', id: lineOf(anaPhone).id });
  check('the owner removes a phone: it is marked off with the reason, the line is kept, and the new list comes back', r.j.ok && lineOf(anaPhone).active === false && lineOf(anaPhone).ended_reason === 'removed_by_owner' && tables.hub_push_subscriptions.length === 3
    && (r.j.list || []).filter(function (p) { return p.id === ANA; })[0].reach === 'none', { line: lineOf(anaPhone).ended_reason });
  r = await call({ action: 'remove_device', id: lineOf(anaPhone).id });
  check('removing it a second time says it is already off', r.status === 404);
  sent.length = 0; WHO = asAna; r = await call({ action: 'test' });
  check('a removed phone gets no alert', r.status === 400 && sent.length === 0);
  r = await call({ action: 'subscribe', subscription: handOver(anaPhone), quiet: true }, ANDROID);
  check('the Hub\'s own page-load check never brings a removed phone back', r.j.ok && r.j.off === true && r.j.reason === 'removed_by_owner' && lineOf(anaPhone).active === false && lineOf(anaPhone).ended_reason === 'removed_by_owner');
  r = await call({ action: 'sign_out_device', endpoint: anaPhone.endpoint });
  var afterOut = await call({ action: 'subscribe', subscription: handOver(anaPhone), quiet: true }, ANDROID);
  check('nor after the person signs out and in again on it: the Hub\'s record decides, not the phone', r.j.ok && afterOut.j.off === true && lineOf(anaPhone).active === false && lineOf(anaPhone).ended_reason === 'removed_by_owner', { out: r.j, back: afterOut.j, reason: lineOf(anaPhone).ended_reason });
  var goneFetch = global.fetch; global.fetch = async function () { return { status: 410 }; };
  await SRV.ringDevices(db, [{ id: lineOf(anaPhone).id, endpoint: anaPhone.endpoint, p256dh: anaPhone.p256dh, auth: anaPhone.auth }], PA.testPush(), kk);
  global.fetch = goneFetch;
  check('an alert that was already on its way when the phone was removed cannot rewrite why it is off', lineOf(anaPhone).ended_reason === 'removed_by_owner' && lineOf(anaPhone).active === false, lineOf(anaPhone).ended_reason);
  r = await call({ action: 'subscribe', subscription: handOver(anaPhone) }, ANDROID);
  check('a person pressing Turn on on that phone does', r.j.ok && !r.j.removed && lineOf(anaPhone).active === true && lineOf(anaPhone).ended_reason === null);
  var ipad = makePhone('https://web.push.apple.com/ana-ipad-1234567890');
  r = await call({ action: 'subscribe', subscription: handOver(ipad), touch: true }, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.0 Safari/605.1.15');
  check('an iPad in desktop-site mode is saved as an iPad, so the list counts it as a carried device', r.j.ok && lineOf(ipad).device_label === 'iPad', lineOf(ipad).device_label);
  r = await call({ action: 'sign_out_device', endpoint: ipad.endpoint });
  for (var fi = 0; fi < 9; fi++) { tables.hub_push_subscriptions.push({ id: 'fill-' + fi, user_id: ANA, endpoint: 'https://fcm.googleapis.com/fcm/send/fill-' + fi + '-1234567890', p256dh: 'x', auth: 'y', active: true, device_label: 'Windows computer' }); }
  r = await call({ action: 'subscribe', subscription: handOver(ipad), quiet: true }, IPHONE);
  check('the limit of devices per person also holds when a device comes back on', r.status === 400 && lineOf(ipad).active === false && /Ask the owner to remove one/.test(r.j.error || ''), { status: r.status, active: lineOf(ipad).active });
  tables.hub_push_subscriptions = tables.hub_push_subscriptions.filter(function (x) { return String(x.id).indexOf('fill-') !== 0; });
  for (var hi = 0; hi < 2100; hi++) { tables.hub_push_subscriptions.unshift({ id: 'old-' + hi, user_id: BEN, endpoint: 'old-' + hi, device_label: 'Android phone', active: false, ended_at: '2026-11-01T00:00:00Z', ended_reason: 'signed_out' }); }
  WHO = asOwner; r = await call({ action: 'people' });
  var anaNow = (r.j.list || []).filter(function (p) { return p.id === ANA; })[0] || {};
  check('a long history of devices that went off can never push a ringing device out of the owner\'s list', r.j.ok && anaNow.reach === 'phone' && (anaNow.devices || []).length === 1, { reach: anaNow.reach, n: (anaNow.devices || []).length });
  tables.hub_push_subscriptions = tables.hub_push_subscriptions.filter(function (x) { return String(x.id).indexOf('old-') !== 0; });
  WHO = asAna;
  check('nothing was ever deleted', deletes === 0 && rd('src/app/api/phone-alerts/route.js').indexOf('.delete(') < 0 && rd('src/lib/phone-alerts-server.js').indexOf('.delete(') < 0);

  console.log('\n6. A team message rings for the message the screen names');
  var now = Date.now();
  tables.announcements.push({ id: 71, title: 'first', priority: 'info', target_user: ANA, posted_by: OWNER, active: true, created_at: new Date(now - 4000).toISOString() });
  tables.announcements.push({ id: 72, title: 'second', priority: 'info', target_user: BEN, posted_by: OWNER, active: true, created_at: new Date(now - 1000).toISOString() });
  tables.announcements.push({ id: 73, title: 'not mine', priority: 'info', target_user: ANA, posted_by: ADMIN, active: true, created_at: new Date(now - 500).toISOString() });
  var benPhone = makePhone('https://fcm.googleapis.com/fcm/send/ben-android-1234567890');
  WHO = asBen; await call({ action: 'subscribe', subscription: handOver(benPhone) }, ANDROID);
  WHO = asOwner; sent.length = 0; r = await call({ action: 'send_latest', id: 71 });
  check('the first of two messages rings its own person, though a newer one exists', r.j.ok && r.j.people === 1 && r.j.devices === 1 && sent.length === 1 && sent[0].url === anaPhone.endpoint, { people: r.j.people, sent: sent.length });
  sent.length = 0; r = await call({ action: 'send_latest', id: '72' });
  check('the second rings its own person, on that person\'s phone', r.j.ok && r.j.people === 1 && r.j.devices === 1 && sent.length === 1 && sent[0].url === benPhone.endpoint, { devices: r.j.devices, sent: sent.map(function (s) { return s.url; }) });
  sent.length = 0; r = await call({ action: 'send_latest', id: 73 });
  check('naming somebody else\'s message rings nobody', r.j.ok && r.j.devices === 0 && sent.length === 0 && /No message of yours/.test(r.j.note || ''));
  sent.length = 0; r = await call({ action: 'send_latest' });
  check('an older open screen that names no message still rings for the sender\'s newest, as before', r.j.ok && r.j.people === 1 && sent.length === 1 && sent[0].url === benPhone.endpoint, sent.map(function (s) { return s.url; }));
  WHO = asAna; r = await call({ action: 'send_latest', id: 71 });
  check('a team member still cannot ring phones', r.status === 403);
  var routeText = rd('src/app/api/phone-alerts/route.js');
  check('the route file keeps the house style for routes (var, no arrow functions, no template strings)', !/\b(const|let)\s/.test(routeText) && routeText.indexOf('=>') < 0 && routeText.indexOf('`') < 0);
  check('the route still takes the person from the sign-in only', routeText.indexOf('body.user_id') < 0 && routeText.indexOf('body.userId') < 0 && /var who = await requireSignedIn\(req\);/.test(routeText));

  console.log('\n7. The box and the bar');
  var render = function (props) { return RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsPanel, Object.assign({ device: {}, onClose: function () {} }, props))); };
  var hTeam = render({ state: 'on', mine: 1 });
  check('a team member with alerts on sees no Turn off, and is told alerts stay on', hTeam.indexOf('data-phone-alerts="turn-off"') < 0 && hTeam.indexOf('data-phone-alerts="stays-on"') > 0 && hTeam.indexOf('Alerts stay on for everyone') > 0 && hTeam.indexOf('data-phone-alerts="test"') > 0);
  check('a team member never sees the list of people', hTeam.indexOf('data-phone-alerts="people"') < 0);
  var reach = { loading: false, error: '', list: PA.reachList(USERS, lines), counts: PA.reachCounts(PA.reachList(USERS, lines)) };
  var hOwner = render({ state: 'on', mine: 1, canTurnOff: true, reach: reach, armed: 'd2', onRemoveDevice: function () {} });
  check('the owner keeps Turn off and gets the list', hOwner.indexOf('data-phone-alerts="turn-off"') > 0 && hOwner.indexOf('data-phone-alerts="stays-on"') < 0 && hOwner.indexOf('data-phone-alerts="people"') > 0 && hOwner.indexOf('Who can be reached') > 0);
  check('the list shows the counts in words', hOwner.indexOf('1 of 5 on a phone · 1 computer only · 3 not reachable') > 0);
  check('each person has one solid status block: Not reachable, Computer only, On a phone', (hOwner.match(/data-phone-alerts="person"/g) || []).length === 5 && hOwner.indexOf('Not reachable') > 0 && hOwner.indexOf('Computer only') > 0 && hOwner.indexOf('On a phone') > 0);
  check('the order on screen is problems first', hOwner.indexOf('Adam Admin') < hOwner.indexOf('Ben Sample') && hOwner.indexOf('Ben Sample') < hOwner.indexOf('Ana Sample') && hOwner.indexOf('Adam Admin') > 0);
  check('each device that rings has a Remove button; the one pressed once asks for a second press', (hOwner.match(/data-phone-alerts="remove-device"/g) || []).length === 3 && (hOwner.match(/data-armed="yes"/g) || []).length === 1 && hOwner.indexOf('Press again') > 0);
  check('for a person nobody reaches it says why in plain words', hOwner.indexOf('No device rings for this person. Last one: iPhone, removed by the owner') > 0 && hOwner.indexOf('Alerts were never turned on.') > 0);
  check('the list never shows a device address or key', hOwner.indexOf('secret.example') < 0 && hOwner.indexOf('KEY') < 0);
  var evil = render({ state: 'on', canTurnOff: true, reach: { list: [{ id: 'z', name: '<img src=x onerror=1>', reach: 'none', devices: [], lastEnded: null }], counts: null }, onRemoveDevice: function () {} });
  check('a name is shown as text, never as page code', evil.indexOf('<img') < 0 && evil.indexOf('&lt;img') > 0);
  var bar = function (props) { return RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsGate, props)); };
  var bOn = bar({ gate: 'turn_on', onPress: function () {}, onHide: null });
  check('the one-tap bar says alerts are required, in English and Arabic, with one button and no way to put it away', bOn.indexOf('data-gate="turn_on"') > 0 && bOn.indexOf('Phone alerts are required') > 0 && bOn.indexOf('تشغيل التنبيهات') > 0 && bOn.indexOf('data-phone-alerts="gate-press"') > 0 && bOn.indexOf('gate-hide') < 0 && bOn.indexOf('>Turn on<') > 0);
  var bIos = bar({ gate: 'ios_install', onPress: function () {}, onHide: function () {} });
  check('the iPhone bar leads to the steps, and can be put away until the Hub is opened again', bIos.indexOf('add the Hub to your Home Screen first') > 0 && bIos.indexOf('Show me how') > 0 && bIos.indexOf('data-phone-alerts="gate-hide"') > 0);
  check('the blocked and cannot-show bars have their own words', bar({ gate: 'blocked', onPress: function () {} }).indexOf('blocked on this phone') > 0 && bar({ gate: 'unsupported', onPress: function () {} }).indexOf('this browser cannot show them') > 0);
  check('no bar for "none" or an unknown state', bar({ gate: 'none' }) === '' && bar({ gate: 'whatever' }) === '');
  check('a failure is shown on the bar as text', bar({ gate: 'turn_on', error: '<b>Alerts were not allowed</b>', onPress: function () {} }).indexOf('&lt;b&gt;Alerts were not allowed') > 0);
  check('while turning on, the button says so and cannot be pressed twice', bar({ gate: 'turn_on', busy: true, onPress: function () {} }).indexOf('Turning on…') > 0 && bar({ gate: 'turn_on', busy: true, onPress: function () {} }).indexOf('disabled') > 0);
  check('a date is shown as day and month', BOX.dayWords('2026-12-20T12:00:00Z') === '20 Dec' && BOX.dayWords('') === '' && BOX.dayWords('nonsense') === '');
  var boxText = rd('src/components/PhoneAlerts.jsx');
  check('the look: inline colours on true black, square corners, no class names', boxText.indexOf('className') < 0 && !/borderRadius: (?!2\b)\d/.test(boxText));
  check('the box never talks to the database itself', boxText.indexOf('supabase') < 0 && boxText.indexOf('dbInsert') < 0);
  check('the bar\'s one tap asks the phone first thing (Apple requires it): it calls the same turnOn', /onPress=\{gate === 'turn_on' \? turnOn : function \(\) \{ if \(onOpen\) \{ onOpen\(\); \} \}\}/.test(boxText));
  check('the one-tap bar cannot be put away, unless that tap just failed: then "Later" is offered so nobody is stuck behind it', /onHide=\{gate === 'turn_on' && !error \? null : function \(\) \{ setHidden\(true\); \}\}/.test(boxText)
    && bar({ gate: 'turn_on', error: 'Alerts were not allowed on this device.', onPress: function () {}, onHide: function () {} }).indexOf('data-phone-alerts="gate-hide"') > 0);
  check('the bar sits under the Hub\'s dialogs and gives the page room underneath, so it never covers a button', /zIndex: 45,/.test(boxText) && boxText.indexOf("document.body.style.paddingBottom = '84px';") > 0 && boxText.indexOf('document.body.style.paddingBottom = before;') > 0);
  check('the page-load check says it is the Hub\'s own (quiet), a person\'s Turn on does not', boxText.indexOf("c({ action: 'subscribe', subscription: sub.toJSON(), quiet: true, touch: !!(d.isIos || d.isAndroid) })") > 0 && boxText.indexOf("callRef.current({ action: 'subscribe', subscription: sub.toJSON(), touch: !!(device && (device.isIos || device.isAndroid)) })") > 0);
  check('the screen shows alerts as on only when the Hub saved the device: a refused or failed save is "not on"', boxText.indexOf('var on = !!(r && r.ok && !r.off);') > 0 && boxText.indexOf('setSubscribed(on);') > boxText.indexOf('var on = !!(r && r.ok && !r.off);'));
  check('nothing about whether alerts are on is remembered on the device (AIC.1: only the link of a tapped alert, under one name; AIG: and, for this browser window only, the time the sign-in reminder was last shown), and the device never drops its own alert address (only when the Hub key changed)', (boxText.match(/localStorage\.(getItem|setItem|removeItem)\(/g) || []).length === 3 && (boxText.match(/localStorage\.(getItem|setItem|removeItem)\(TAP_LOCAL_KEY/g) || []).length === 3 && (boxText.match(/sessionStorage\.(getItem|setItem|removeItem)\(/g) || []).length === 3 && (boxText.match(/sessionStorage\.(getItem|setItem|removeItem)\(LOGIN_NOTE/g) || []).length === 3 && boxText.indexOf("var LOGIN_NOTE = 'hub.alerts.login';") > 0 && (boxText.match(/\.unsubscribe\(\)/g) || []).length === 1 && boxText.indexOf('return old.unsubscribe().then(make);') > 0);
  check('Turn off in the box is the owner\'s alone, and it only marks the Hub\'s line', /var turnOff = function \(\) \{\s*if \(busy \|\| !isOwner\) \{ return; \}/.test(boxText) && boxText.indexOf("callRef.current({ action: 'unsubscribe', endpoint: sub.endpoint })") > 0 && boxText.indexOf("setOffReason('turned_off'); setSubscribed(false);") > 0);
  // Sign out, RUN against a pretend phone (no pinned text)
  var setNav = function (v) { Object.defineProperty(globalThis, 'navigator', { value: v, configurable: true, writable: true }); };
  var realNav = globalThis.navigator;
  var dropped = 0;
  var phoneSub = { endpoint: 'https://fcm.googleapis.com/fcm/send/this-phone-1234567890', unsubscribe: function () { dropped++; return Promise.resolve(true); } };
  setNav({ serviceWorker: { getRegistration: function () { return Promise.resolve({ pushManager: { getSubscription: function () { return Promise.resolve(phoneSub); } } }); } } });
  var told = [];
  var t0 = Date.now();
  await BOX.stopAlertsHere(function (b) { told.push(b); return Promise.resolve({ ok: true }); });
  check('Sign out tells the Hub which device stops, and the phone keeps its alert address', told.length === 1 && told[0].action === 'sign_out_device' && told[0].endpoint === phoneSub.endpoint && dropped === 0 && Date.now() - t0 < 1000, { told: told, dropped: dropped });
  t0 = Date.now();
  await BOX.stopAlertsHere(function () { return new Promise(function () {}); });
  var waited = Date.now() - t0;
  check('when the Hub does not answer, Sign out waits 2.5 seconds at most and goes on', waited >= 2300 && waited < 3500, waited);
  var threw = false;
  try { await BOX.stopAlertsHere(function () { return Promise.reject(new Error('offline')); }); await BOX.stopAlertsHere(function () { throw new Error('broken'); }); } catch (eS) { threw = true; }
  check('a failure on the way can never fail the sign-out', threw === false);
  setNav({ serviceWorker: { getRegistration: function () { throw new Error('service workers are switched off'); } } });
  told.length = 0; threw = false; t0 = Date.now();
  try { await BOX.stopAlertsHere(function (b) { told.push(b); return Promise.resolve({ ok: true }); }); } catch (eS2) { threw = true; }
  check('a browser where alerts are switched off inside: Sign out goes straight on, nothing is asked', threw === false && told.length === 0 && Date.now() - t0 < 1000);
  setNav({});
  told.length = 0; t0 = Date.now();
  await BOX.stopAlertsHere(function (b) { told.push(b); return Promise.resolve({ ok: true }); });
  check('a browser that cannot show alerts at all: the same', told.length === 0 && Date.now() - t0 < 1000);
  setNav(realNav);

  console.log('\n8. The alerts program on the phone');
  var swText = rd('public/sw.js');
  function runSw(windows) {
    var handlers = {}; var log = { posted: [], focused: [], openedAt: null, subscribedWith: null };
    var listW = windows.map(function (w, i) { return { focused: !!w.focused, visibilityState: w.visible ? 'visible' : 'hidden', focus: function () { log.focused.push(i); return Promise.resolve(); }, postMessage: function (m) { log.posted.push({ to: i, m: m }); } }; });
    var self = {
      addEventListener: function (n, f) { handlers[n] = f; }, skipWaiting: function () {}, location: { origin: 'https://hub.ktcus.com' },
      clients: { claim: function () { return Promise.resolve(); }, matchAll: function () { return Promise.resolve(listW); }, openWindow: function (u) { log.openedAt = u; return Promise.resolve(); } },
      registration: { showNotification: function () { return Promise.resolve(); }, pushManager: { subscribe: function (o) { log.subscribedWith = o; return Promise.resolve({}); } } }
    };
    vm.runInNewContext(swText, { self: self, URL: URL });
    return { handlers: handlers, log: log };
  }
  async function tap(windows, url) {
    var s = runSw(windows); var waits = [];
    s.handlers.notificationclick({ notification: { close: function () {}, data: { url: url } }, waitUntil: function (p) { waits.push(p); } });
    await Promise.all(waits);
    return s.log;
  }
  var TAB = String.fromCharCode(9), BS = String.fromCharCode(92), NL = String.fromCharCode(10);
  var t1 = await tap([], '/?ask=12');
  check('a tap with the Hub closed opens the Hub at the record', t1.openedAt === '/?ask=12');
  var bad = ['/' + TAB + '/evil.example/x', '/' + NL + '/evil.example', '//evil.example', '/' + BS + 'evil.example', '/' + BS + BS + 'evil.example', 'https://evil.example/x', 'javascript:alert(1)', '', null];
  var opened = [];
  for (var bi = 0; bi < bad.length; bi++) { opened.push((await tap([], bad[bi])).openedAt); }
  check('nothing that only looks like a Hub page is ever opened: a hidden tab, a line break, two slashes, a backslash, another site', opened.every(function (o) { return o === '/'; }), opened);
  var t2 = await tap([{}, { visible: true }, { focused: true, visible: true }, {}], '/?ask=12');
  check('with several Hub windows open, the one in front gets the record and comes forward', t2.posted.length === 1 && t2.posted[0].to === 2 && t2.posted[0].m.type === 'hub-open' && t2.posted[0].m.url === '/?ask=12' && JSON.stringify(t2.focused) === '[2]' && t2.openedAt === null, t2);
  var t3 = await tap([{}, { visible: true }], '/?ask=12');
  check('with none in front, one that is showing', t3.posted.length === 1 && t3.posted[0].to === 1 && JSON.stringify(t3.focused) === '[1]');
  var t4 = await tap([{}, {}], '/');
  check('a plain alert only brings the Hub forward', t4.posted.length === 0 && t4.focused.length === 1 && t4.openedAt === null);
  var s5 = runSw([{}, {}]); var w5 = [];
  s5.handlers.pushsubscriptionchange({ oldSubscription: { options: { applicationServerKey: 'THE-HUB-KEY' } }, waitUntil: function (p) { w5.push(p); } });
  await Promise.all(w5);
  check('when the phone changes the device\'s alert address, a new one is taken at once with the same Hub key, and every open Hub page is told to save it',
    s5.log.subscribedWith && s5.log.subscribedWith.applicationServerKey === 'THE-HUB-KEY' && s5.log.subscribedWith.userVisibleOnly === true && s5.log.posted.length === 2 && s5.log.posted.every(function (p) { return p.m.type === 'hub-resubscribe'; }), s5.log);
  var s6 = runSw([]); var w6 = [];
  s6.handlers.pushsubscriptionchange({ waitUntil: function (p) { w6.push(p); } });
  await Promise.all(w6);
  check('with no old address to go by it does nothing and does not fail (the next Hub page load saves it)', s6.log.subscribedWith === null && s6.log.posted.length === 0);
  check('the page saves the new address when it is told', boxText.indexOf("if (d && d.type === 'hub-resubscribe') { if (checkRef.current) { checkRef.current(); } return; }") > 0);
  check('the alerts program still does only alerts: no fetch handler, no page or request kept (AIC.1: only the link of a tapped alert is written down; v55.83-AJA: the only thing it sends is the tick)', swText.indexOf("addEventListener('fetch'") < 0 && swText.split('caches.').length - 1 === 1 && swText.indexOf('caches.open(TAP_STORE)') > 0 && swText.indexOf('.addAll(') < 0 && swText.indexOf('.match(') < 0 && swText.split('fetch(').length - 1 === 1 && swText.indexOf("return fetch('/api/phone-receipt', {") > 0 && swText.indexOf('importScripts') < 0);

  console.log('\n9. The page');
  var page = rd('src/app/page.jsx');
  check('the box is mounted once, now with a way to open it from the bar and the owner flag', (page.match(/<PhoneAlerts /g) || []).length === 1 && page.indexOf('<PhoneAlerts open={phoneAlertsOpen} onClose={() => setPhoneAlertsOpen(false)} onOpen={() => setPhoneAlertsOpen(true)} signedIn={!!userProfile?.id} isOwner={isSuperAdmin} onOpenLink={openHubLink}') > 0);
  var outAt = page.indexOf('const handleSignOut = async () => {');
  var stopAt = page.indexOf('await stopAlertsHere(', outAt);
  var dropAt = page.indexOf('await supabase.auth.signOut();', outAt);
  check('Sign out stops this device BEFORE the sign-in is dropped, inside a try so it can never hold the sign-out', outAt > 0 && stopAt > outAt && dropAt > stopAt && /try \{ await stopAlertsHere\(\(b\) => hubFetch\('\/api\/phone-alerts'[^\n]*\); \} catch \(alertErr\)/.test(page));
  check('only the Sign out button stops a device: the automatic sign-out after idle time does not', rd('src/components/SessionActivityProvider.jsx').indexOf('stopAlertsHere') < 0 && (page.match(/stopAlertsHere\(/g) || []).length === 1);
  check('the team message send names the message it just saved', /const savedMsg = await dbInsert\('announcements', \{/.test(page) && page.indexOf("body: JSON.stringify({ action: 'send_latest', id: savedMsg && savedMsg.id ? savedMsg.id : undefined })") > 0);
  var news = rd('src/components/WhatsNewWidget.jsx');
  check('What\'s New tells the team alerts are required now, and the owner about the list', /Phone alerts are now required/.test(news) && /Who can be reached/.test(news));
  var runner = rd('scripts/run-accounting-bank-regression.js');
  check('this test is in the runner list', runner.indexOf("'test-phone-reach-always.js'") > 0);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log('TEST CRASHED: ' + (e && e.stack ? e.stack : e)); process.exit(1); });
