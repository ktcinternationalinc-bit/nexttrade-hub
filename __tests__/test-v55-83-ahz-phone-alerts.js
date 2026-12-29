// v55.83-AHZ — phone alerts: a team message rings the phone, on iPhone and on Android.
// Max 19 Dec 2026: "these notifications come on your phone if you're out"; 20 Dec 2026: "It should work on Google phones as well".
// PROVES (pure rules, the REAL sender, the REAL route with a pretend database and pretend phones, the REAL box rendered to HTML, and
// the text of the changed files; no network, no live data, no SQL run; invented people and invented devices):
//   1. the alert is locked for one phone exactly as the published standard example (RFC 8291), and a phone can open what the Hub sends;
//   2. the Hub proves itself to the phone service with a signature that checks out, and only known phone services are ever called;
//   3. who rings: the one person a message is for, or every active person except the sender; the alert says WHO sent it, never the message;
//   4. the route: needs a sign-in, acts only for the signed-in person, an admin alone rings phones and only for a message they just sent,
//      a device that is gone is marked off and kept, nothing is ever deleted, the private key never leaves the server;
//   5. the small phone program (sw.js): shows the alert, opens the Hub on a tap, and does nothing else (no fetch handler, no caching);
//   6. the box: the right words and steps for on / off / blocked / iPhone not on the Home Screen / not possible / not switched on yet;
//   7. the app icons exist in the sizes Android and iPhone need; page.jsx, layout.jsx, the SQL file and What's New are add-only.
//   node __tests__/test-v55-83-ahz-phone-alerts.js
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var crypto = require('crypto');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }

var WP = require('../src/lib/web-push-lite');
var PA = require('../src/lib/phone-alerts');
var BOX = require('../src/components/PhoneAlerts');
var React = require('react');
var RDS = require('react-dom/server');

// ── a pretend phone: it has its own key pair and can open what is sent to it (the receiving half of RFC 8291, written here on its own)
function makePhone(endpoint) {
  var ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  var auth = crypto.randomBytes(16);
  return { ecdh: ecdh, authRaw: auth, endpoint: endpoint, p256dh: WP.b64u(ecdh.getPublicKey()), auth: WP.b64u(auth) };
}
function openOnPhone(phone, body) {
  var buf = Buffer.from(body);
  var salt = buf.subarray(0, 16); var idlen = buf[20]; var asPublic = buf.subarray(21, 21 + idlen); var locked = buf.subarray(21 + idlen);
  var shared = phone.ecdh.computeSecret(asPublic);
  var z = Buffer.from([0]);
  var ikm = Buffer.from(crypto.hkdfSync('sha256', shared, phone.authRaw, Buffer.concat([Buffer.from('WebPush: info'), z, phone.ecdh.getPublicKey(), asPublic]), 32));
  var cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm'), z]), 16));
  var nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: nonce'), z]), 12));
  var d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(locked.subarray(locked.length - 16));
  var plain = Buffer.concat([d.update(locked.subarray(0, locked.length - 16)), d.final()]);
  return plain.subarray(0, plain.length - 1).toString('utf8');
}
function makeServerKeys() {
  var kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  var jwk = kp.privateKey.export({ format: 'jwk' });
  return { publicKeyObject: kp.publicKey, priv: jwk.d, pub: WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(jwk.x), WP.fromB64u(jwk.y)])) };
}

console.log('\n1. The alert is locked for one phone, by the published standard');
var rfc = WP.encryptPayload(Buffer.from('When I grow up, I want to be a watermelon'),
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
  { asPrivate: WP.fromB64u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: WP.fromB64u('DGv6ra1nlYgDCS1FRnbzlw') });
check('the standard\'s own example (RFC 8291, appendix A) comes out byte for byte',
  WP.b64u(rfc) === 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
var phoneA = makePhone('https://fcm.googleapis.com/fcm/send/device-a');
var sealed = WP.encryptPayload(Buffer.from('{"title":"hello هلا"}'), phoneA.p256dh, phoneA.auth);
check('a phone opens what the Hub locked for it (English and Arabic)', openOnPhone(phoneA, sealed) === '{"title":"hello هلا"}');
var phoneB = makePhone('https://web.push.apple.com/device-b');
var cannot = false; try { openOnPhone(phoneB, sealed); } catch (e) { cannot = true; }
check('another phone cannot open it', cannot);
check('two alerts with the same words never look the same on the wire', WP.b64u(WP.encryptPayload(Buffer.from('x'), phoneA.p256dh, phoneA.auth)) !== WP.b64u(WP.encryptPayload(Buffer.from('x'), phoneA.p256dh, phoneA.auth)));
var bad1 = false; try { WP.encryptPayload(Buffer.from('x'), 'AAAA', phoneA.auth); } catch (e) { bad1 = true; }
var bad2 = false; try { WP.encryptPayload(Buffer.from('x'), phoneA.p256dh, 'AAAA'); } catch (e) { bad2 = true; }
var bad3 = false; try { WP.encryptPayload(Buffer.alloc(3001), phoneA.p256dh, phoneA.auth); } catch (e) { bad3 = true; }
check('a wrong phone key, a wrong phone secret or an over-long text is refused', bad1 && bad2 && bad3);

console.log('\n2. The Hub proves itself; only known phone services are called');
var K = makeServerKeys();
var vh = WP.vapidHeader('https://fcm.googleapis.com/fcm/send/abc', PA.PUSH_SUBJECT, K.pub, K.priv, 1700000000000);
var vm1 = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(vh) || [];
var claims = {}; try { claims = JSON.parse(WP.fromB64u(vm1[2]).toString()); } catch (e) { claims = {}; }
check('the signature checks out with the public key', !!vm1[3] && crypto.verify('sha256', Buffer.from(vm1[1] + '.' + vm1[2]), { key: K.publicKeyObject, dsaEncoding: 'ieee-p1363' }, WP.fromB64u(vm1[3])));
check('the note names the phone service, the Hub, and runs out after 12 hours', claims.aud === 'https://fcm.googleapis.com' && claims.sub === 'https://hub.ktcus.com' && claims.exp === 1700000000 + 43200, claims);
check('the public key travels with it; the private key does not', vm1[4] === K.pub && vh.indexOf(K.priv) < 0);
check('the public half can be worked out from the private half (so a mismatched pair is caught)', WP.publicKeyFromPrivate(K.priv) === K.pub);
var okHosts = ['https://fcm.googleapis.com/fcm/send/x1234567890', 'https://web.push.apple.com/Qx1234567890', 'https://updates.push.services.mozilla.com/wpush/v2/x12345', 'https://db5p.notify.windows.com/w/?token=x1234567'];
var badHosts = ['http://fcm.googleapis.com/fcm/send/x1234567890', 'https://fcm.googleapis.com.evil.example/fcm/send/x1', 'https://evil.example/fcm.googleapis.com/x12345', 'https://xpush.apple.com/Qx1234567890123',
  'https://localhost/x12345678901234567', 'https://10.0.0.5/x1234567890123456789', 'https://user:pw@fcm.googleapis.com/fcm/send/x1', 'https://fcm.googleapis.com:8443/fcm/send/x12', 'javascript:alert(1)//aaaaaaaaaaaa', '', null];
check('Google, Apple, Mozilla and Microsoft alert addresses are accepted', okHosts.every(PA.pushEndpointOk), okHosts.map(PA.pushEndpointOk));
check('anything else is refused: plain http, look-alike names, local addresses, a name with a password, an odd port', badHosts.every(function (h) { return !PA.pushEndpointOk(h); }), badHosts.map(PA.pushEndpointOk));
var goodSub = { endpoint: phoneA.endpoint + '-1234567890', keys: { p256dh: phoneA.p256dh, auth: phoneA.auth } };
check('a real hand-over from a browser is accepted and trimmed to the three things kept', JSON.stringify(Object.keys(PA.cleanSubscription(goodSub) || {})) === '["endpoint","p256dh","auth"]');
check('a hand-over with a wrong address or wrong keys is refused', PA.cleanSubscription({ endpoint: 'https://evil.example/aaaaaaaaaaaaaaaaaaaa', keys: goodSub.keys }) === null
  && PA.cleanSubscription({ endpoint: goodSub.endpoint, keys: { p256dh: 'short', auth: phoneA.auth } }) === null && PA.cleanSubscription({ endpoint: goodSub.endpoint, keys: { p256dh: phoneA.p256dh } }) === null && PA.cleanSubscription(null) === null);

console.log('\n3. Who rings, and what the phone shows');
var id = function (n) { return '50000000-0000-4000-8000-0000000000' + String(n).padStart(2, '0'); };
var OWNER = id(1), ANA = id(2), BEN = id(3), GONE = id(4), STAFF = id(5);
var USERS = [{ id: OWNER, name: 'Olive Owner', active: true, role: 'super_admin' }, { id: ANA, name: 'Ana Sample', active: true }, { id: BEN, name: 'Ben Sample', active: true }, { id: GONE, name: 'Gone Sample', active: false }, { id: STAFF, name: 'Sam Staff', active: true }];
var nowIso = new Date().toISOString();
var MSG_ALL = { id: id(21), title: 'SECRET TITLE about a customer', body: 'SECRET BODY with numbers', priority: 'urgent', target_user: null, posted_by: OWNER, active: true, created_at: nowIso };
var MSG_ONE = { id: id(22), title: 'Private words', body: 'for Ana only', priority: 'info', target_user: ANA, posted_by: OWNER, active: true, created_at: nowIso };
check('a message to everyone rings every active person except the sender', JSON.stringify(PA.teamMessageRecipients(MSG_ALL, USERS)) === JSON.stringify([ANA, BEN, STAFF]));
check('a message to one person rings that person only', JSON.stringify(PA.teamMessageRecipients(MSG_ONE, USERS)) === JSON.stringify([ANA]));
check('an archived message rings nobody', PA.teamMessageRecipients(Object.assign({}, MSG_ALL, { active: false }), USERS).length === 0 && PA.teamMessageRecipients(null, USERS).length === 0);
var shown = PA.teamMessagePush(MSG_ALL, 'Olive Owner');
check('the phone shows who sent it', shown.title === 'URGENT · KTC Hub · message from Olive Owner' && shown.body === 'Open the Hub to read it and acknowledge.', shown);
check('the phone never shows the message itself', JSON.stringify(shown).indexOf('SECRET') < 0 && JSON.stringify(PA.teamMessagePush(MSG_ONE, 'Olive Owner')).indexOf('Private') < 0 && JSON.stringify(PA.teamMessagePush(MSG_ONE, 'Olive Owner')).indexOf('Ana only') < 0);
check('a second alert for the same message replaces the first on the phone (one tag per message)', shown.tag === 'team-msg-' + MSG_ALL.id && PA.teamMessagePush(MSG_ONE, '').tag !== shown.tag);
check('a message rings phones only in its first 10 minutes', PA.recentEnough(MSG_ALL, Date.now()) && !PA.recentEnough(Object.assign({}, MSG_ALL, { created_at: new Date(Date.now() - 11 * 60000).toISOString() }), Date.now()) && !PA.recentEnough({}, Date.now()));
check('devices are named in plain words', PA.deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)') === 'iPhone' && PA.deviceLabel('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari') === 'Android phone'
  && PA.deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64)') === 'Windows computer' && PA.deviceLabel('') === 'Other device');

console.log('\n4. The server route');
var routeText = rd('src/app/api/phone-alerts/route.js');
var guardsText = rd('src/lib/route-guards.js');
check('the real sign-in guard has the three things the route uses', /export async function requireSignedIn\(/.test(guardsText) && /export function isAdminRole\(/.test(guardsText) && /export function guardFail\(/.test(guardsText));
// the route runs for real below; only the sign-in check, the database and the phone services are pretend
var WHO = null;
var guardsPath = require.resolve('../src/lib/route-guards');
require.cache[guardsPath] = { id: guardsPath, filename: guardsPath, loaded: true, exports: {
  requireSignedIn: async function () { return WHO || { error: 'Sign in to the Hub first.', status: 401 }; },
  isAdminRole: function (r) { return r === 'super_admin' || r === 'admin'; },
  guardFail: function (r) { return Response.json({ ok: false, error: r.error }, { status: r.status || 401 }); } } };
var deletes = 0;
function fakeDb(tables) {
  function Q(name) { this.name = name; this.filters = []; this.op = 'select'; this.payload = null; this.lim = null; this.ord = null; }
  Q.prototype.select = function () { return this; };
  Q.prototype.eq = function (c, v) { this.filters.push(function (r) { return r[c] === v; }); return this; };
  Q.prototype.in = function (c, vs) { this.filters.push(function (r) { return vs.indexOf(r[c]) >= 0; }); return this; };
  Q.prototype.order = function (c, o) { this.ord = [c, o && o.ascending === false ? -1 : 1]; return this; };
  Q.prototype.limit = function (n) { this.lim = n; return this; };
  Q.prototype.update = function (p) { this.op = 'update'; this.payload = p; return this; };
  Q.prototype.insert = function (p) { this.op = 'insert'; this.payload = p; return this; };
  Q.prototype.delete = function () { deletes++; throw new Error('a delete was tried'); };
  Q.prototype.run = function () {
    var self = this; var t = tables[this.name];
    if (!t) { return { data: null, error: { message: 'relation "' + this.name + '" does not exist' } }; }
    if (this.op === 'insert') { var row = Object.assign({ id: 'line-' + (t.length + 1), active: true }, this.payload); t.push(row); return { data: [row], error: null }; }
    var rows = t.filter(function (r) { return self.filters.every(function (f) { return f(r); }); });
    if (this.op === 'update') { rows.forEach(function (r) { Object.assign(r, self.payload); }); return { data: rows, error: null }; }
    if (this.ord) { rows = rows.slice().sort(function (a, b) { return String(a[self.ord[0]]).localeCompare(String(b[self.ord[0]])) * self.ord[1]; }); }
    if (this.lim !== null) { rows = rows.slice(0, this.lim); }
    return { data: rows, error: null };
  };
  Q.prototype.then = function (res, rej) { return Promise.resolve().then(this.run.bind(this)).then(res, rej); };
  return { from: function (n) { return new Q(n); } };
}
var sent = []; var answers = {};
global.fetch = async function (url, init) { sent.push({ url: String(url), init: init }); return { status: answers[String(url)] || 201 }; };
function ask(body, ua) { return { headers: { get: function (h) { return String(h).toLowerCase() === 'user-agent' ? (ua || 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)') : ''; } }, json: async function () { return body; } }; }
var ROUTE = require('../src/app/api/phone-alerts/route.js');
async function call(body, ua) { var res = await ROUTE.POST(ask(body, ua)); var j = await res.json(); return { status: res.status, j: j, raw: JSON.stringify(j) }; }

(async function () {
  var tables = { users: USERS.slice(), announcements: [], hub_push_subscriptions: [] };
  var db = fakeDb(tables);
  var asOwner = { userId: OWNER, authUserId: 'auth-owner', role: 'super_admin', db: db };
  var asAna = { userId: ANA, authUserId: 'auth-ana', role: 'staff', db: db };
  var asBen = { userId: BEN, authUserId: 'auth-ben', role: 'staff', db: db };
  delete process.env.HUB_PUSH_PUBLIC_KEY; delete process.env.HUB_PUSH_PRIVATE_KEY;

  WHO = null;
  var r = await call({ action: 'config' });
  check('no sign-in: refused, nothing shown', r.status === 401 && r.j.ok === false);
  WHO = { userId: '', authUserId: 'auth-x', role: '', db: db };
  r = await call({ action: 'config' });
  check('a sign-in with no Hub person: refused', r.status === 403);

  WHO = asAna;
  r = await call({ action: 'config' });
  check('before the two Vercel settings exist: "not switched on", no key handed out', r.j.ok && r.j.ready === false && r.j.why === 'keys_missing' && r.j.publicKey === '');
  r = await call({ action: 'subscribe', subscription: goodSub });
  check('before the settings exist nothing can be saved', r.status === 503 && tables.hub_push_subscriptions.length === 0);
  process.env.HUB_PUSH_PUBLIC_KEY = K.pub; process.env.HUB_PUSH_PRIVATE_KEY = makeServerKeys().priv;
  r = await call({ action: 'config' });
  check('two settings that are not a pair: "not switched on"', r.j.ready === false && r.j.why === 'keys_not_a_pair' && r.j.publicKey === '');
  process.env.HUB_PUSH_PRIVATE_KEY = K.priv;
  var noTable = fakeDb({ users: USERS.slice(), announcements: [] });
  WHO = Object.assign({}, asAna, { db: noTable });
  r = await call({ action: 'config' });
  check('before the SQL is run (no table): "not switched on"', r.j.ok && r.j.ready === false && r.j.why === 'table_missing');
  WHO = asAna;
  r = await call({ action: 'config' });
  check('with the table and a matching pair: switched on, the public key is handed out', r.j.ready === true && r.j.publicKey === K.pub && r.j.mine === 0);
  check('the private key is never in an answer', r.raw.indexOf(K.priv) < 0);

  r = await call({ action: 'subscribe', subscription: { endpoint: 'https://evil.example/collect/aaaaaaaaaaaaaaaa', keys: goodSub.keys } });
  check('a device address that is not a phone service: refused, nothing saved, nothing called', r.status === 400 && tables.hub_push_subscriptions.length === 0 && sent.length === 0);
  var anaPhone = makePhone('https://fcm.googleapis.com/fcm/send/ana-android-1234567890');
  r = await call({ action: 'subscribe', user_id: OWNER, subscription: { endpoint: anaPhone.endpoint, keys: { p256dh: anaPhone.p256dh, auth: anaPhone.auth } } }, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit Chrome Mobile Safari');
  var line = tables.hub_push_subscriptions[0] || {};
  check('turning alerts on saves the device for the SIGNED-IN person (a user id from the screen is ignored)', r.j.ok && r.j.mine === 1 && tables.hub_push_subscriptions.length === 1 && line.user_id === ANA && line.device_label === 'Android phone' && line.active === true, line);
  r = await call({ action: 'subscribe', subscription: { endpoint: anaPhone.endpoint, keys: { p256dh: anaPhone.p256dh, auth: anaPhone.auth } } });
  check('the same device again: the same line, not a second one', r.j.ok && tables.hub_push_subscriptions.length === 1);
  var anaIphone = makePhone('https://web.push.apple.com/ana-iphone-1234567890');
  await call({ action: 'subscribe', subscription: { endpoint: anaIphone.endpoint, keys: { p256dh: anaIphone.p256dh, auth: anaIphone.auth } } });
  WHO = asBen;
  var benPhone = makePhone('https://fcm.googleapis.com/fcm/send/ben-android-1234567890');
  await call({ action: 'subscribe', subscription: { endpoint: benPhone.endpoint, keys: { p256dh: benPhone.p256dh, auth: benPhone.auth } } });
  WHO = asOwner;
  var ownerPhone = makePhone('https://web.push.apple.com/owner-iphone-1234567890');
  await call({ action: 'subscribe', subscription: { endpoint: ownerPhone.endpoint, keys: { p256dh: ownerPhone.p256dh, auth: ownerPhone.auth } } });
  check('four devices of three people are saved', tables.hub_push_subscriptions.length === 4);

  WHO = asAna; sent.length = 0;
  r = await call({ action: 'test' });
  check('a test alert goes to my own devices only', r.j.ok && r.j.devices === 2 && r.j.delivered === 2 && sent.length === 2 && sent.every(function (s) { return s.url === anaPhone.endpoint || s.url === anaIphone.endpoint; }), sent.map(function (s) { return s.url; }));
  var first = sent.filter(function (s) { return s.url === anaPhone.endpoint; })[0] || { init: { headers: {} } };
  check('it is sent the way the phone services ask: signed, locked, kept for a day; a test is a normal alert, not an urgent one (AIC: only "Now" is urgent)', /^vapid t=.+, k=/.test(first.init.headers.Authorization || '') && first.init.headers['Content-Encoding'] === 'aes128gcm' && first.init.headers.TTL === '86400' && first.init.headers.Urgency === 'normal' && first.init.method === 'POST', first.init.headers);
  var opened = ''; try { opened = openOnPhone(anaPhone, first.init.body); } catch (e) { opened = 'CANNOT OPEN'; }
  check('Ana\'s phone opens it and reads the test words', opened.indexOf('"title":"KTC Hub · test alert"') > 0 && opened.indexOf('Phone alerts work on this device.') > 0, opened);
  check('a delivered alert is written on the device\'s line', tables.hub_push_subscriptions.filter(function (x) { return x.user_id === ANA; }).every(function (x) { return !!x.last_ok_at; }));

  // a team message to everyone, sent by the owner
  tables.announcements.push(Object.assign({}, MSG_ALL));
  WHO = asAna; sent.length = 0;
  r = await call({ action: 'send_latest' });
  check('someone who is not an admin cannot ring the team\'s phones', r.status === 403 && sent.length === 0);
  WHO = asOwner; sent.length = 0; answers[anaIphone.endpoint] = 410;
  r = await call({ action: 'send_latest' });
  var urls = sent.map(function (s) { return s.url; }).sort();
  check('the sender\'s message rings every active person\'s devices, and not the sender\'s own', r.j.ok && r.j.people === 3 && r.j.devices === 3 && urls.length === 3 && urls.indexOf(ownerPhone.endpoint) < 0 && urls.indexOf(benPhone.endpoint) >= 0 && urls.indexOf(anaPhone.endpoint) >= 0, { j: r.j, urls: urls });
  var benGot = ''; try { benGot = openOnPhone(benPhone, sent.filter(function (s) { return s.url === benPhone.endpoint; })[0].init.body); } catch (e) { benGot = 'CANNOT OPEN'; }
  check('Ben\'s phone reads: urgent, who sent it, and to open the Hub', benGot.indexOf('URGENT · KTC Hub · message from Olive Owner') > 0 && benGot.indexOf('Open the Hub to read it and acknowledge.') > 0, benGot);
  check('the message itself is not in what the phone gets', benGot.indexOf('SECRET') < 0);
  var goneLine = tables.hub_push_subscriptions.filter(function (x) { return x.endpoint === anaIphone.endpoint; })[0] || {};
  check('a phone that no longer accepts alerts is marked off with the reason, and its line is kept', r.j.delivered === 2 && goneLine.active === false && goneLine.ended_reason === 'gone' && !!goneLine.ended_at && tables.hub_push_subscriptions.length === 4, goneLine);
  sent.length = 0; delete answers[anaIphone.endpoint];
  r = await call({ action: 'send_latest' });
  check('the next alert skips the phone that is gone', r.j.devices === 2 && sent.length === 2);

  // a message to one person
  tables.announcements.push(Object.assign({}, MSG_ONE, { created_at: new Date(Date.now() + 1000).toISOString() }));
  sent.length = 0;
  r = await call({ action: 'send_latest' });
  check('a message to one person rings that person\'s devices only', r.j.ok && r.j.people === 1 && sent.length === 1 && sent[0].url === anaPhone.endpoint, sent.map(function (s) { return s.url; }));
  tables.announcements.length = 0;
  tables.announcements.push(Object.assign({}, MSG_ALL, { created_at: new Date(Date.now() - 11 * 60000).toISOString() }));
  sent.length = 0;
  r = await call({ action: 'send_latest' });
  check('an old message (over 10 minutes) rings nobody', r.j.ok && r.j.devices === 0 && sent.length === 0);
  tables.announcements.length = 0;
  tables.announcements.push(Object.assign({}, MSG_ALL, { posted_by: ANA }));
  sent.length = 0;
  r = await call({ action: 'send_latest' });
  check('an admin cannot ring phones for somebody else\'s message', r.j.devices === 0 && sent.length === 0);

  WHO = asBen;
  r = await call({ action: 'unsubscribe', endpoint: anaPhone.endpoint });
  var anaLine = tables.hub_push_subscriptions.filter(function (x) { return x.endpoint === anaPhone.endpoint; })[0] || {};
  check('nobody can switch off another person\'s device', anaLine.active === true);
  WHO = asAna;
  r = await call({ action: 'unsubscribe', endpoint: anaPhone.endpoint });
  check('AIC: there is no off switch for the team: my own Turn off is refused and my device stays on', r.status === 403 && anaLine.active === true);
  r = await call({ action: 'sign_out_device', endpoint: anaPhone.endpoint });
  check('signing out on the device marks it off and keeps the line', r.j.ok && anaLine.active === false && anaLine.ended_reason === 'signed_out' && tables.hub_push_subscriptions.length === 4);
  WHO = asBen;
  r = await call({ action: 'subscribe', subscription: { endpoint: anaPhone.endpoint, keys: { p256dh: anaPhone.p256dh, auth: anaPhone.auth } } });
  check('a phone handed to another person rings for the person signed in on it now', r.j.ok && anaLine.user_id === BEN && anaLine.active === true && anaLine.ended_at === null && tables.hub_push_subscriptions.length === 4);
  r = await call({ action: 'something_else' });
  check('an unknown request changes nothing', r.status === 400);
  check('nothing was ever deleted', deletes === 0 && routeText.indexOf('.delete(') < 0);
  check('the route takes the person from the sign-in only', routeText.indexOf('body.user_id') < 0 && routeText.indexOf('body.userId') < 0 && /var who = await requireSignedIn\(req\);/.test(routeText));
  check('the route file follows the house style for routes (var, no arrow functions, no template strings)', !/\b(const|let)\s/.test(routeText) && routeText.indexOf('=>') < 0 && routeText.indexOf('`') < 0);

  await rest();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log('  ✗ the route test stopped: ' + (e && e.stack || e)); process.exit(1); });

async function rest() {
  console.log('\n5. The small phone program (sw.js)');
  var swText = rd('public/sw.js');
  var handlers = {}; var shownList = []; var opened = []; var focused = 0; var windows = [];
  var self = {
    addEventListener: function (n, f) { handlers[n] = f; },
    skipWaiting: function () {},
    registration: { showNotification: function (t, o) { shownList.push({ t: t, o: o }); return Promise.resolve(); } },
    clients: { claim: function () { return Promise.resolve(); }, matchAll: function () { return Promise.resolve(windows); }, openWindow: function (u) { opened.push(u); return Promise.resolve(); } },
  };
  vm.runInNewContext(swText, { self: self });
  check('it listens for an alert and for a tap, and for nothing about Hub pages', !!handlers.push && !!handlers.notificationclick && !handlers.fetch && swText.split('caches.').length - 1 === 1 && swText.indexOf('caches.open(TAP_STORE)') > 0 && swText.indexOf('.match(') < 0 && swText.indexOf('.addAll(') < 0 && swText.indexOf("'fetch'") < 0, Object.keys(handlers)); // AIC.1: it writes down the link of a tapped alert, nothing else
  var waits = [];
  handlers.push({ data: { json: function () { return shown; } }, waitUntil: function (p) { waits.push(p); } });
  var n1 = shownList[0] || { o: {} };
  check('an alert is shown with who sent it, the Hub icon, and stays up when urgent', n1.t === 'URGENT · KTC Hub · message from Olive Owner' && n1.o.body === 'Open the Hub to read it and acknowledge.' && n1.o.icon === '/icon-192.png' && n1.o.badge === '/icon-badge.png' && n1.o.requireInteraction === true && n1.o.tag === shown.tag && n1.o.data.url === '/', n1);
  handlers.push({ data: { json: function () { throw new Error('not json'); } }, waitUntil: function () {} });
  handlers.push({ data: null, waitUntil: function () {} });
  check('a broken or empty alert still shows something plain (a phone must always show an alert)', shownList.length === 3 && shownList[1].t === 'KTC Hub' && shownList[2].o.body === 'Open the Hub.');
  handlers.push({ data: { json: function () { return { title: 'x', url: '//evil.example/steal' }; } }, waitUntil: function () {} });
  handlers.push({ data: { json: function () { return { title: 'x', url: 'https://evil.example/' }; } }, waitUntil: function () {} });
  check('an alert can only ever open a Hub page', shownList[3].o.data.url === '/' && shownList[4].o.data.url === '/');
  var closed = 0;
  var p1 = null;
  handlers.notificationclick({ notification: { close: function () { closed++; }, data: { url: '/' } }, waitUntil: function (p) { p1 = p; } });
  await p1; // AIC.1: the alerts program looks for open windows one step later (after the tapped link is written down), so let the first tap finish
  windows = [{ focus: function () { focused++; return Promise.resolve(); } }];
  var p2 = null;
  handlers.notificationclick({ notification: { close: function () { closed++; }, data: { url: '/' } }, waitUntil: function (p) { p2 = p; } });
  check('a tap closes the alert', closed === 2 && !!p1 && !!p2);
  await Promise.all([p1, p2]);
  check('with no Hub window open a tap opens the Hub; with one open it brings it to the front', opened.length === 1 && opened[0] === '/' && focused === 1, { opened: opened, focused: focused });

  console.log('\n6. The Phone alerts box');
  var render = function (props) { return RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsPanel, Object.assign({ device: {}, onClose: function () {} }, props))); };
  var hOn = render({ state: 'on', mine: 2, canTurnOff: true }); // AIC: Turn off is the owner's alone
  check('on (the owner): says so, offers a test alert and Turn off, with the Arabic lines', hOn.indexOf('On for this device') > 0 && hOn.indexOf('data-phone-alerts="test"') > 0 && hOn.indexOf('data-phone-alerts="turn-off"') > 0 && hOn.indexOf('data-phone-alerts="turn-on"') < 0 && hOn.indexOf('تجربة') > 0 && hOn.indexOf('إيقاف التنبيهات') > 0 && hOn.indexOf('2 devices of yours') > 0);
  var hOff = render({ state: 'off' });
  check('off: one gold button to turn alerts on', hOff.indexOf('Off on this device') > 0 && hOff.indexOf('data-phone-alerts="turn-on"') > 0 && hOff.indexOf('Turn on alerts on this device') > 0 && hOff.indexOf('تشغيل التنبيهات') > 0 && hOff.indexOf('data-phone-alerts="test"') < 0);
  var hIos = render({ state: 'ios_install', device: { isIos: true } });
  check('iPhone not on the Home Screen: the five steps, and no button that cannot work', hIos.indexOf('Add to Home Screen first') > 0 && hIos.indexOf('Tap the Share button') > 0 && hIos.indexOf('Add to Home Screen, then Add') > 0 && hIos.indexOf('iOS 16.4') > 0 && hIos.indexOf('data-phone-alerts="turn-on"') < 0);
  var hBlocked = render({ state: 'blocked' });
  check('blocked: where to allow it on Android, iPhone and a computer', hBlocked.indexOf('Blocked on this device') > 0 && /Computer: click the lock/.test(hBlocked) && /Apps → KTC Hub → Notifications/.test(render({ state: 'blocked', device: { isAndroid: true } })) && /iPhone: Settings/.test(render({ state: 'blocked', device: { isIos: true } })) && hBlocked.indexOf('data-phone-alerts="turn-on"') < 0);
  var hNo = render({ state: 'unsupported' });
  check('a browser that cannot: says which browser to use', hNo.indexOf('Not possible in this browser') > 0 && hNo.indexOf('On an Android phone use Chrome') > 0);
  var hNot = render({ state: 'not_ready', device: { isAndroid: true } });
  check('Hub side not switched on yet: says so plainly, no button', hNot.indexOf('Not switched on in the Hub yet') > 0 && hNot.indexOf('Nothing is wrong with your device') > 0 && hNot.indexOf('<button type="button" data-phone-alerts="turn-on"') < 0 && hNot.indexOf('android-tip') < 0);
  check('while it checks: no button yet', render({ state: 'checking' }).indexOf('data-phone-alerts="turn-on"') < 0 && render({ state: 'checking' }).indexOf('Checking') > 0);
  check('Android: the Install button when Chrome offers it, otherwise the three-dots tip', render({ state: 'off', device: { isAndroid: true }, canInstall: true }).indexOf('Install the Hub app on this device') > 0
    && render({ state: 'off', device: { isAndroid: true }, canInstall: false }).indexOf('three dots at the top right') > 0 && render({ state: 'on', device: { isAndroid: true, standalone: true }, canInstall: true }).indexOf('data-phone-alerts="install"') < 0);
  check('a failure is shown in red, a result in green', render({ state: 'off', error: 'That did not work.' }).indexOf('role="alert"') > 0 && render({ state: 'on', note: 'Test alert sent to 1 of 1 device.' }).indexOf('data-phone-alerts="note"') > 0);
  check('busy: the button says so and cannot be pressed twice', /disabled=""[^>]*>Turning on…/.test(render({ state: 'off', busy: 'on' })));
  check('words typed by nobody: a message in the error line is shown as text, never as page code', render({ state: 'off', error: '<img src=x onerror=1>' }).indexOf('<img') < 0);
  var boxText = rd('src/components/PhoneAlerts.jsx');
  check('the look: inline colours on true black, square corners, no class names', boxText.indexOf('className') < 0 && boxText.indexOf("bg: '#000000'") > 0 && !/borderRadius: (?!2\b)\d/.test(boxText));
  check('the box never talks to the database itself', boxText.indexOf('supabase') < 0 && boxText.indexOf('dbInsert') < 0);
  check('the question to the phone is asked first thing inside the tap (Apple requires it)', /var turnOn = function \(\) \{\s*if \(busy\) \{ return; \}\s*setBusy\('on'\); setError\(''\); setNote\(''\);\s*var ask;\s*try \{ ask = Notification\.requestPermission\(\);/.test(boxText) && boxText.indexOf('ask = Notification.requestPermission();') < boxText.indexOf('return ensureSub(publicKey);'));
  var S = PA.alertState;
  var full = { hasSW: true, hasPush: true, hasNotification: true, permission: 'default', serverReady: true };
  check('which screen shows when', S(Object.assign({}, full, { serverReady: false })) === 'not_ready'
    && S({ isIos: true, standalone: false, hasSW: true, hasPush: false, hasNotification: false, serverReady: true }) === 'ios_install'
    && S(Object.assign({}, full, { isIos: true, standalone: true })) === 'off'
    && S({ hasSW: false, hasPush: false, hasNotification: false, serverReady: true }) === 'unsupported'
    && S(Object.assign({}, full, { permission: 'denied' })) === 'blocked'
    && S(Object.assign({}, full, { permission: 'granted', subscribed: true })) === 'on'
    && S(Object.assign({}, full, { permission: 'granted', subscribed: false })) === 'off'
    && S(full) === 'off');

  console.log('\n7. Icons, the page, the SQL and What\'s New');
  function pngSize(rel) { var b = fs.readFileSync(path.join(ROOT, rel)); var sig = b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'; return sig ? b.readUInt32BE(16) + 'x' + b.readUInt32BE(20) : 'not a png'; }
  check('the app icons are real pictures in the sizes Android and iPhone need', pngSize('public/icon-192.png') === '192x192' && pngSize('public/icon-512.png') === '512x512' && pngSize('public/apple-touch-icon.png') === '180x180' && pngSize('public/icon-badge.png') === '96x96');
  var man = JSON.parse(rd('public/manifest.json'));
  var has = function (size, purpose) { return (man.icons || []).some(function (i) { return i.sizes === size && i.purpose === purpose && i.type === 'image/png' && fs.existsSync(path.join(ROOT, 'public', i.src)); }); };
  check('the app description lists them (192 and 512, plain and for round masks), and still opens as an app', has('192x192', 'any') && has('512x512', 'any') && has('192x192', 'maskable') && has('512x512', 'maskable') && man.display === 'standalone' && man.start_url === '/' && man.name === 'KTC NextTrade Hub');
  var layout = rd('src/app/layout.jsx');
  check('the iPhone Home Screen icon is a PNG, and the page icon file now exists', layout.indexOf('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />') > 0 && fs.existsSync(path.join(ROOT, 'public/icon.svg')) && layout.indexOf('<link rel="icon" href="/icon.svg" type="image/svg+xml" />') > 0);
  var page = rd('src/app/page.jsx');
  var mountAt = page.indexOf('<PhoneAlerts ');
  var boardAt = page.indexOf('<TeamMessageBoard ');
  var searchAt = page.indexOf('{/* Global Search Modal */}');
  check('the box is mounted once, with the windows that open on every screen', mountAt > boardAt && mountAt < searchAt && page.indexOf('<PhoneAlerts ', mountAt + 1) < 0 && (page.match(/import PhoneAlerts(, \{ stopAlertsHere[^}]*\})? from '\.\.\/components\/PhoneAlerts'/g) || []).length === 1);
  check('it opens from the new Home for everyone, not only admins', page.indexOf("\n              nhAlso.push({ label: 'Phone alerts · this device', onClick: function () { setPhoneAlertsOpen(true); } });") > 0);
  var insAt = page.indexOf("await dbInsert('announcements', {");
  var ringAt = page.indexOf("body: JSON.stringify({ action: 'send_latest'"); // AIC: the call also names the message it just saved
  var mailAt = page.indexOf('if (sendEmail) {', insAt);
  check('phones ring right after the team message is saved, and can never stop or fail the send', insAt > 0 && ringAt > insAt && ringAt < mailAt && /try \{ hubFetch\('\/api\/phone-alerts'[^\n]*\.catch\(\(\) => \{\}\); \} catch \(pushErr\)/.test(page));
  check('yesterday\'s pop-up, the who-acknowledged list, the alarm and the send form are all still there', page.indexOf('<TeamMessagePopup') > 0 && boardAt > 0 && page.indexOf('playAlarmSound(priority === \'urgent\')') > 0 && page.indexOf('📢 SEND NOW') > 0 && page.indexOf("nhAlso.push({ label: 'Team messages · who acknowledged'") > 0);
  var sql = rd('sql/v55-83-AHZ-phone-alerts.sql');
  var sqlCode = sql.split('\n').map(function (l) { var c = l.indexOf('--'); return c >= 0 ? l.slice(0, c) : l; }).join('\n');
  check('the SQL adds one table and changes nothing that exists', (sqlCode.match(/CREATE TABLE/g) || []).length === 1 && sqlCode.indexOf('CREATE TABLE IF NOT EXISTS public.hub_push_subscriptions') >= 0 && !/\b(DROP|DELETE|TRUNCATE|UPDATE\s+public|INSERT\s+INTO)\b/i.test(sqlCode) && (sqlCode.match(/ALTER TABLE/g) || []).length === 1 && sqlCode.indexOf('ALTER TABLE public.hub_push_subscriptions ENABLE ROW LEVEL SECURITY') >= 0);
  check('browsers get no access; the Hub server gets read, add and change, never delete', sqlCode.indexOf('REVOKE ALL ON public.hub_push_subscriptions FROM PUBLIC, anon, authenticated, service_role;') >= 0 && sqlCode.indexOf('GRANT SELECT, INSERT, UPDATE ON public.hub_push_subscriptions TO service_role;') >= 0 && (sqlCode.match(/GRANT /g) || []).length === 1 && sqlCode.indexOf('CREATE POLICY') < 0);
  check('the table name in the SQL is the one the route uses', PA.PUSH_TABLE === 'hub_push_subscriptions');
  var wnText = rd('src/components/WhatsNewWidget.jsx');
  var histText = wnText.slice(wnText.indexOf('export const BUILD_HISTORY = ['));
  var hist = (histText.match(/\{ version: 'v55\.83-[A-Z0-9.]+'/g) || []).map(function (m) { return { version: m.replace("{ version: '", '').replace("'", '') }; });
  var histAt = hist.findIndex(function (h) { return h.version === 'v55.83-AHZ'; }); // later builds sit above it (v55.83-AIA onward)
  check('What’s New: this build is there, yesterday\'s is right under it', histAt >= 0 && hist[histAt + 1] && hist[histAt + 1].version === 'v55.83-AHY', hist.slice(0, 3).map(function (h) { return h.version; }));
  var topText = histText.slice(histText.indexOf("{ version: 'v55.83-AHZ'"), histText.indexOf("{ version: 'v55.83-AHY'"));
  check('What’s New says where the box is, for Android and iPhone, in plain words with an Arabic line', topText.indexOf('Phone alerts · this device') > 0 && topText.indexOf('Android') > 0 && topText.indexOf('iPhone') > 0 && topText.indexOf('تنبيهات الموبايل') > 0 && topText.indexOf('`') < 0);
  check('no real person, customer or account is named in the new files', [routeText, boxText, swText, rd('src/lib/phone-alerts.js'), rd('src/lib/web-push-lite.js'), sql].every(function (t) { return !/Yasmeen|Haitham|Logan|Jasmine|Kronos|Chase|\b\d{9,}\b/.test(t); }));
}
