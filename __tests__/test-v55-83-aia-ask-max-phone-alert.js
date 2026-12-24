// v55.83-AIA — Ask Max rings the phone, and a tap on the alert opens that draft invoice itself.
// Max 20 Dec 2026, about an approval card that only named the invoice: "She asks about an invoice. Where is the invoice. I should be
// able to click on it to see it." Then "Yes" to: the phone alert for Ask Max, where a tap opens the invoice with the answer buttons.
// PROVES (the REAL Ask Max route and the REAL sender on a pretend database with pretend phones, the REAL sw.js in a sandbox, and the
// text of the changed files; no network, no live data, no SQL; invented people, invoices and devices):
//   1. the phone wording: who asks and which invoice and release; never the customer, an amount or anything a person typed; the link
//      is <hub>/?ask=<order number>;
//   2. the shared sender: off without both keys (it does not even read the devices), rings only switched-on devices of the people
//      named, a phone can open what it gets, a phone that is gone is marked off and kept, and it never throws;
//   3. the route: asking rings the owners' phones (not the asker's), asking twice rings once, the answer rings the asker's phone,
//      and a phone service that is down changes nothing about the question, the answer or the bell;
//   4. sw.js: a tap passes the link to an open Hub window and brings it to the front, or opens the Hub at the link;
//   5. the page: the link is read only as a whole number, opens USA · Money in → Invoices on that draft with the new menu or the old,
//      and never replaces something open and unsaved; What's New says it in plain words.
//   node __tests__/test-v55-83-aia-ask-max-phone-alert.js
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var crypto = require('crypto');
var Module = require('module');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function fake(mod, exports) { var id = require.resolve(mod); var stub = new Module(id); stub.loaded = true; stub.exports = exports; require.cache[id] = stub; }

var WP = require('../src/lib/web-push-lite');

// ── pretend phones and a pretend key pair for the Hub (the receiving half of RFC 8291, written here on its own)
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
  return { priv: jwk.d, pub: WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(jwk.x), WP.fromB64u(jwk.y)])) };
}

// ── a pretend database: counts every read per table, refuses any delete
var tables = {}; var reads = {}; var deletes = 0; var nextId = 1; var failTable = '';
function from(name) {
  var filters = []; var op = 'select'; var payload = null; var single = false; var lim = null;
  var api = {
    select: function () { return api; },
    eq: function (c, v) { filters.push(function (r) { return String(r[c]) === String(v); }); return api; },
    is: function (c, v) { filters.push(function (r) { return (r[c] === undefined ? null : r[c]) === v; }); return api; },
    in: function (c, vs) { filters.push(function (r) { return vs.map(String).indexOf(String(r[c])) >= 0; }); return api; },
    order: function () { return api; },
    limit: function (n) { lim = n; return api; },
    insert: function (p) { op = 'insert'; payload = p; return api; },
    update: function (p) { op = 'update'; payload = p; return api; },
    delete: function () { deletes++; throw new Error('a delete was tried'); },
    maybeSingle: function () { single = true; return api; },
    then: function (res, rej) { return Promise.resolve().then(run).then(res, rej); }
  };
  function run() {
    reads[name] = (reads[name] || 0) + 1;
    if (failTable === name) { return { data: null, error: { message: 'the database is away' } }; }
    var t = tables[name];
    if (!t) { return { data: null, error: { code: '42P01', message: 'relation "' + name + '" does not exist' } }; }
    var found;
    if (op === 'insert') {
      found = (Array.isArray(payload) ? payload : [payload]).map(function (v) {
        var row = Object.assign({}, v);
        if (name === 'preload_invoice_asks_1') {
          row = Object.assign({ id: nextId++, asked_at: '2026-12-20T15:00:00Z', answer: null, answer_note: null, answered_revision: null,
            answered_by: null, answered_by_name: null, answered_at: null, closed_at: null, closed_reason: null }, v);
        }
        t.push(row); return row;
      });
    } else {
      found = t.filter(function (r) { return filters.every(function (f) { return f(r); }); });
      if (op === 'update') { found.forEach(function (r) { Object.assign(r, payload); }); }
      if (lim !== null) { found = found.slice(0, lim); }
    }
    if (single) { return { data: found[0] || null, error: null }; }
    return { data: found, error: null };
  }
  return api;
}
var db = { from: from };

// ── pretend phone services
var sent = []; var serviceAnswer = {}; var serviceDown = false;
global.fetch = async function (url, init) {
  if (serviceDown) { throw new Error('the phone service is down'); }
  sent.push({ url: String(url), init: init });
  return { status: serviceAnswer[String(url)] || 201 };
};

var CUSTOMER = 'Sample Buyer LLC', AMOUNT = '4321.55', QUESTION = 'Is 4321.55 right for Sample Buyer LLC?';
function leaks(text) { return [CUSTOMER, AMOUNT, QUESTION, 'Sample Buyer', '4321'].filter(function (s) { return String(text).indexOf(s) >= 0; }); }

var K = makeServerKeys();
var phoneOwnerA = makePhone('https://fcm.googleapis.com/fcm/send/owner-android');
var phoneOwnerOld = makePhone('https://web.push.apple.com/owner-old-iphone');
var phoneOwnerB = makePhone('https://web.push.apple.com/owner-two-iphone');
var phoneMaker = makePhone('https://fcm.googleapis.com/fcm/send/maker-android');
var phoneOther = makePhone('https://fcm.googleapis.com/fcm/send/someone-else');
var byEndpoint = {}; [phoneOwnerA, phoneOwnerOld, phoneOwnerB, phoneMaker, phoneOther].forEach(function (p) { byEndpoint[p.endpoint] = p; });
function line(id, userId, phone, active) { return { id: id, user_id: userId, endpoint: phone.endpoint, p256dh: phone.p256dh, auth: phone.auth, active: active }; }
function reset() {
  nextId = 1; reads = {}; sent = []; serviceAnswer = {}; serviceDown = false; failTable = '';
  tables = {
    preload_invoice_asks_1: [],
    preload_invoice_drafts_27: [
      { order_id: 10, revision: 1, status: 'draft', invoice_number: 'AMERICA 9001', release_number: '1002-9001', warehouse_customer: CUSTOMER,
        header: { invoice_date: '2026-12-20', total: AMOUNT }, created_at: '2026-12-20T10:00:00Z', invoice_id: null }
    ],
    users: [
      { id: 'maker-1', name: 'Mia Maker', role: 'team', active: true }, { id: 'owner-1', name: 'Olive Owner', role: 'super_admin', active: true },
      { id: 'owner-2', name: 'Otto Owner', role: 'super_admin', active: true }, { id: 'owner-gone', name: 'Old Owner', role: 'super_admin', active: false },
      { id: 'other-1', name: 'Sam Staff', role: 'team', active: true }
    ],
    notifications: [],
    hub_push_subscriptions: [
      line('d1', 'owner-1', phoneOwnerA, true), line('d2', 'owner-1', phoneOwnerOld, false), line('d3', 'owner-2', phoneOwnerB, true),
      line('d4', 'maker-1', phoneMaker, true), line('d5', 'other-1', phoneOther, true)
    ]
  };
}
function opened() { return sent.map(function (s) { var p = byEndpoint[s.url]; return { to: s.url, d: JSON.parse(openOnPhone(p, s.init.body)) }; }); }

async function main() {
  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. What the phone shows');
  var ASK = require('../src/lib/preload-ask');
  var draft = { order_id: 10, revision: 1, status: 'draft', invoice_number: 'AMERICA 9001', release_number: '1002-9001', warehouse_customer: CUSTOMER, header: { total: AMOUNT } };
  var ap = ASK.askPush(draft, 'Mia Maker');
  check('the alert says who asks and that it is about a draft invoice', ap.title === 'KTC Hub · Mia Maker asks about a draft invoice', ap.title);
  check('it names the invoice and the release, so he knows which one', ap.body.indexOf('Invoice AMERICA 9001 · release 1002-9001') === 0, ap.body);
  check('it says the tap opens it, and that his answer is not required', /Tap to open it and answer\./.test(ap.body) && /confirmed without your answer/.test(ap.body), ap.body);
  check('no customer, no amount, nothing a person typed', leaks(JSON.stringify(ap)).length === 0, leaks(JSON.stringify(ap)));
  check('the link opens that draft: /?ask=<order number>', ap.url === '/?ask=10' && ASK.askLink(draft) === '/?ask=10', ap.url);
  check('it fits a phone alert (title up to 120, text up to 200 characters)', ap.title.length <= 120 && ap.body.length <= 200, [ap.title.length, ap.body.length]);
  check('one alert per draft: a newer one replaces the older on the phone', ap.tag === 'preload-ask-10' && ap.kind === 'preload_ask', ap);
  check('a very long name cannot push the title past the limit', ASK.askPush(draft, new Array(40).join('Long Name ')).title.length <= 120);
  check('no name on record: it says Staff', ASK.askPush(draft, '').title === 'KTC Hub · Staff asks about a draft invoice');
  var good = ASK.answerPush(draft, 'looks_good'), chg = ASK.answerPush(draft, 'changes');
  check('the answer alert: looks good is advice, and only Confirm invoice posts it', good.title === 'KTC Hub · Max: looks good (advice)' && /Only Confirm invoice posts it\./.test(good.body), good);
  check('the answer alert: changes asked', chg.title === 'KTC Hub · Max asks for changes' && !/Only Confirm/.test(chg.body), chg);
  check('the answer alert opens the same draft and carries no customer, amount or typed text', good.url === '/?ask=10' && chg.url === '/?ask=10' && leaks(JSON.stringify([good, chg])).length === 0);
  var bell = ASK.askAlert(draft, 'Mia Maker');
  check('the bell notice inside the Hub is worded as before', bell.title === 'Draft invoice: a second look is asked (optional)' && /Waiting for your answer/.test(bell.body), bell);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. The shared sender (lib/phone-alerts-server.js)');
  var PS = require('../src/lib/phone-alerts-server');
  check('no keys: off', PS.pushKeys({}).ready === false && PS.pushKeys({}).why === 'keys_missing');
  check('one key only: off', PS.pushKeys({ HUB_PUSH_PUBLIC_KEY: K.pub }).ready === false);
  check('two keys that are not a pair: off', PS.pushKeys({ HUB_PUSH_PUBLIC_KEY: K.pub, HUB_PUSH_PRIVATE_KEY: makeServerKeys().priv }).why === 'keys_not_a_pair');
  var ENV = { HUB_PUSH_PUBLIC_KEY: K.pub, HUB_PUSH_PRIVATE_KEY: K.priv };
  check('a real pair: on', PS.pushKeys(ENV).ready === true && PS.pushKeys(ENV).publicKey === K.pub);

  reset();
  var off = await PS.ringPeople(db, ['owner-1'], { title: 'x' }, {});
  check('off: nobody is rung and the devices are not even read', off.ready === false && sent.length === 0 && !reads.hub_push_subscriptions, [off, reads]);
  var none = await PS.ringPeople(db, [], { title: 'x' }, ENV);
  check('nobody named: nothing happens', none.people === 0 && sent.length === 0 && !reads.hub_push_subscriptions);

  reset();
  var r1 = await PS.ringPeople(db, ['owner-1', 'owner-2', 'owner-1', null], { kind: 't', title: 'KTC Hub · test', body: 'Hello', url: '/?ask=10' }, ENV);
  check('it rings the switched-on devices of the people named, each once', r1.ready && r1.people === 2 && r1.devices === 2 && r1.delivered === 2, r1);
  check('a switched-off device and other people\'s phones stay silent', sent.map(function (s) { return s.url; }).sort().join('|') === [phoneOwnerA.endpoint, phoneOwnerB.endpoint].sort().join('|'));
  var got = opened();
  check('each phone can open what it got, and reads the same alert', got.length === 2 && got.every(function (g) { return g.d.title === 'KTC Hub · test' && g.d.url === '/?ask=10'; }), got);
  check('the result is written on each device line', tables.hub_push_subscriptions.filter(function (l) { return l.last_ok_at; }).map(function (l) { return l.id; }).join(',') === 'd1,d3');

  reset(); serviceAnswer[phoneOwnerA.endpoint] = 410;
  var r2 = await PS.ringPeople(db, ['owner-1'], { title: 'x' }, ENV);
  var d1 = tables.hub_push_subscriptions[0];
  check('a phone that is gone is marked off with the reason and kept', r2.delivered === 0 && d1.active === false && d1.ended_reason === 'gone' && tables.hub_push_subscriptions.length === 5, d1);

  reset(); serviceDown = true;
  var r3 = await PS.ringPeople(db, ['owner-1'], { title: 'x' }, ENV);
  check('the phone service is down: it answers 0 delivered and does not throw', r3.ready && r3.devices === 1 && r3.delivered === 0 && /Not delivered/.test(tables.hub_push_subscriptions[0].last_error || ''), r3);
  reset(); failTable = 'hub_push_subscriptions';
  var r4 = await PS.ringPeople(db, ['owner-1'], { title: 'x' }, ENV);
  check('the devices cannot be read: nothing is sent and it does not throw', r4.devices === 0 && sent.length === 0, r4);
  var r5 = await PS.ringPeople({ from: function () { throw new Error('boom'); } }, ['owner-1'], { title: 'x' }, ENV);
  check('even a database that throws cannot break the caller', r5.delivered === 0);
  check('nothing was deleted', deletes === 0);
  var libText = rd('src/lib/phone-alerts-server.js');
  check('the shared sender never deletes and never returns the private key to a caller', libText.indexOf('.delete(') < 0 && !/return \{[^}]*privateKey[^}]*devices/.test(libText));

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. The Ask Max route rings the phones');
  var actor = null;
  var peoplePerms = {
    'maker-1': { role: 'team', perms: ['invoices.view', 'invoices.create'] },
    'owner-1': { role: 'super_admin', isSuperAdmin: true, perms: [] }
  };
  fake('@supabase/supabase-js', { createClient: function () { return db; } });
  fake('../src/lib/verified-caller', { verifiedCaller: async function () { return actor ? { userId: actor } : { error: 'Sign in again.', status: 401 }; } });
  fake('../src/lib/server-permissions', {
    loadUserPermissions: async function (_, userId) { return peoplePerms[userId] || { role: null }; },
    userHasPermission: function (ctx, key) { return ctx.isSuperAdmin === true || (ctx.perms || []).indexOf(key) >= 0; } });
  fake('../src/lib/visibility-window-server', { windowFloorFor: async function () { return { floor: null }; } });
  var ROUTE = require('../src/app/api/accounting/preload-invoices/ask/route');
  async function post(body) {
    var res = await ROUTE.POST(new Request('https://example.test/api', { method: 'POST', body: JSON.stringify(body) }));
    var j = await res.json(); return { status: res.status, j: j, raw: JSON.stringify(j) };
  }
  process.env.HUB_PUSH_PUBLIC_KEY = K.pub; process.env.HUB_PUSH_PRIVATE_KEY = K.priv;

  reset(); actor = 'maker-1';
  var a1 = await post({ action: 'ask', order_id: 10, revision: 1, note: QUESTION });
  check('the question is saved and the bell rings both owners, as before', a1.status === 200 && a1.j.ok === true && a1.j.alerted === 2 && tables.notifications.length === 2, a1.j);
  var ph = opened();
  check('both owners\' switched-on phones ring; the asker\'s own phone does not', ph.map(function (p) { return p.to; }).sort().join('|') === [phoneOwnerA.endpoint, phoneOwnerB.endpoint].sort().join('|'), ph.map(function (p) { return p.to; }));
  check('the phone says who asks and which invoice', ph.every(function (p) { return p.d.title === 'KTC Hub · Mia Maker asks about a draft invoice' && /AMERICA 9001 · release 1002-9001/.test(p.d.body); }), ph[0] && ph[0].d);
  check('the tap goes to that draft', ph.every(function (p) { return p.d.url === '/?ask=10' && p.d.kind === 'preload_ask'; }));
  check('the phone gets no customer, no amount and not the question she typed', leaks(JSON.stringify(ph)).length === 0, leaks(JSON.stringify(ph)));
  check('the answer to the browser carries no key and no phone address', a1.raw.indexOf(K.priv) < 0 && a1.raw.indexOf('fcm.googleapis.com') < 0 && a1.raw.indexOf('push.apple.com') < 0);

  sent = [];
  var a2 = await post({ action: 'ask', order_id: 10, revision: 1, note: QUESTION });
  check('pressing Ask Max twice on the same draft: one question, no second ring', a2.status === 200 && a2.j.alerted === 0 && sent.length === 0 && tables.preload_invoice_asks_1.length === 1, [a2.j, sent.length]);

  sent = []; actor = 'owner-1';
  var askId = String(tables.preload_invoice_asks_1[0].id);
  var b1 = await post({ action: 'answer', ask_id: askId, revision: 1, answer: 'looks_good', note: '' });
  var ph2 = opened();
  check('the answer is saved and the asker\'s bell rings, as before', b1.status === 200 && b1.j.ok === true && b1.j.alerted === 1 && tables.preload_invoice_asks_1[0].answer === 'looks_good', b1.j);
  check('the asker\'s phone rings with the answer; the owners\' phones do not', ph2.length === 1 && ph2[0].to === phoneMaker.endpoint && ph2[0].d.title === 'KTC Hub · Max: looks good (advice)', ph2);
  check('her tap opens the same draft', ph2[0] && ph2[0].d.url === '/?ask=10' && ph2[0].d.kind === 'preload_answer');

  reset(); actor = 'maker-1'; serviceDown = true;
  var c1 = await post({ action: 'ask', order_id: 10, revision: 1, note: '' });
  check('the phone service is down: the question is still saved and the bell still rings', c1.status === 200 && c1.j.ok === true && c1.j.alerted === 2 && tables.preload_invoice_asks_1.length === 1 && tables.notifications.length === 2, c1.j);

  reset(); actor = 'maker-1'; failTable = 'hub_push_subscriptions';
  var c2 = await post({ action: 'ask', order_id: 10, revision: 1, note: '' });
  check('the devices table cannot be read: Ask Max works exactly as before', c2.status === 200 && c2.j.alerted === 2 && sent.length === 0, c2.j);

  reset(); actor = 'maker-1'; delete process.env.HUB_PUSH_PUBLIC_KEY; delete process.env.HUB_PUSH_PRIVATE_KEY;
  var c3 = await post({ action: 'ask', order_id: 10, revision: 1, note: '' });
  check('phone alerts not set up: the bell rings, no phone is called and the devices are not read', c3.status === 200 && c3.j.alerted === 2 && sent.length === 0 && !reads.hub_push_subscriptions, [c3.j, reads]);
  check('nothing was deleted anywhere', deletes === 0);

  var routeText = rd('src/app/api/accounting/preload-invoices/ask/route.js');
  check('the number the route answers is still the bell\'s', /let rang = 0;[\s\S]{0,400}return rang;/.test(routeText));
  check('the phone ring sits behind its own try, after the bell', /catch \{ rang = 0; \}\n  if \(push\) \{ try \{ await ringPeople\(db, ids, push, undefined, \{ actorId: asker \}\); \} catch \{/.test(routeText));
  check('the route allows time for the phones', /export const maxDuration = 30;/.test(routeText));
  var paRoute = rd('src/app/api/phone-alerts/route.js');
  check('the phone-alerts route uses the same shared sender (one copy of the key check and the sending)',
    /import \{ pushKeys, ringDevices, PUSH_SUB_COLS[^}]*\} from '\.\.\/\.\.\/\.\.\/lib\/phone-alerts-server';/.test(paRoute) && paRoute.indexOf('function keys()') < 0 && paRoute.indexOf('async function ring(') < 0 && paRoute.indexOf('.delete(') < 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4. The tap (public/sw.js)');
  var swText = rd('public/sw.js');
  function runSw(windows, url) {
    var handlers = {}; var log = { posted: [], focused: 0, openedAt: null, closed: 0 };
    var list = windows.map(function () { return { focus: function () { log.focused++; return Promise.resolve(); }, postMessage: function (m) { log.posted.push(m); } }; });
    var self = {
      addEventListener: function (n, f) { handlers[n] = f; }, skipWaiting: function () {},
      clients: { claim: function () { return Promise.resolve(); }, matchAll: function () { return Promise.resolve(list); }, openWindow: function (u) { log.openedAt = u; return Promise.resolve(); } },
      registration: { showNotification: function () { return Promise.resolve(); } },
      location: { origin: 'https://hub.ktcus.com' } // AIC: the alerts program works a link out the way the browser reads it
    };
    vm.runInNewContext(swText, { self: self, URL: URL });
    var waits = [];
    handlers.notificationclick({ notification: { close: function () { log.closed++; }, data: { url: url } }, waitUntil: function (p) { waits.push(p); } });
    return Promise.all(waits).then(function () { return log; });
  }
  var t1 = await runSw([1], '/?ask=10');
  check('the Hub is open: the tap tells it which draft, then brings it to the front', t1.posted.length === 1 && t1.posted[0].type === 'hub-open' && t1.posted[0].url === '/?ask=10' && t1.focused === 1 && t1.openedAt === null, t1);
  var t2 = await runSw([], '/?ask=10');
  check('the Hub is closed: the tap opens it at that draft', t2.openedAt === '/?ask=10' && t2.posted.length === 0, t2);
  var t3 = await runSw([1], '/');
  check('a team-message alert still only brings the Hub to the front', t3.posted.length === 0 && t3.focused === 1, t3);
  var t4 = await runSw([], 'https://elsewhere.example/?ask=10');
  check('a link to another site is never opened: the Hub opens at its front page', t4.openedAt === '/', t4);
  var t5 = await runSw([1], '//elsewhere.example/?ask=10');
  check('nor is one passed to an open Hub window', t5.posted.length === 0 && t5.focused === 1, t5);
  check('the small phone program still has no fetch handler and keeps no page or request (AIC.1: only the link of a tapped alert)', swText.indexOf("addEventListener('fetch'") < 0 && swText.split('caches.').length - 1 === 1 && swText.indexOf('caches.open(TAP_STORE)') > 0 && swText.indexOf('.match(') < 0 && swText.indexOf('.addAll(') < 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n5. The page opens the draft');
  var box = rd('src/components/PhoneAlerts.jsx');
  check('the alerts box listens for the tap and hands the link to the page', box.indexOf("navigator.serviceWorker.addEventListener('message', onAlertTap)") > 0 && box.indexOf("d.type !== 'hub-open'") > 0 && box.indexOf('openLinkRef.current(d.url)') > 0);
  check('it stops listening when it goes away', box.indexOf("navigator.serviceWorker.removeEventListener('message', onAlertTap)") > 0);
  check('only a link inside the Hub is ever handed on', box.indexOf("d.url.charAt(0) !== '/'") > 0 && box.indexOf("d.url.charAt(1) === '/'") > 0);
  var page = rd('src/app/page.jsx');
  var mTap = page.match(/const m = String\(link \|\| ''\)\.match\((\/.+?\/)\);/);
  var mLoad = page.match(/m = String\(window\.location\.search \|\| ''\)\.match\((\/.+?\/)\); \} catch \(e\) \{ m = null; \}/);
  check('the page reads the link in two places (tap while open, and opened by the alert)', !!mTap && !!mLoad);
  var reTap = mTap ? new RegExp(mTap[1].slice(1, -1)) : /$^/; var reLoad = mLoad ? new RegExp(mLoad[1].slice(1, -1)) : /$^/;
  check('a tap link is accepted only as /?ask=<whole number>', reTap.test('/?ask=10') && reTap.exec('/?ask=10')[1] === '10' &&
    ['/?ask=0', '/?ask=-3', '/?ask=1.5', '/?ask=abc', '/?ask=10&x=1', '//x.example/?ask=1', '/other?ask=1', '/?ask=1234567890123456'].every(function (s) { return !reTap.test(s); }));
  check('the address-bar link is read the same way, also next to other things', reLoad.exec('?ask=10')[1] === '10' && reLoad.exec('?x=1&ask=77')[1] === '77' && reLoad.exec('?ask=5&y=2')[1] === '5' &&
    ['?ask=0', '?ask=abc', '?task=10', '?ask=10abc'].every(function (s) { return !reLoad.test(s); }));
  var open = page.slice(page.indexOf('const openAskDraft = (order) => {'), page.indexOf('// the Hub was closed: the alert opened it'));
  check('the draft opens in Accounting on the Invoices screen, carrying the order number', open.indexOf("setAcctDeepLink({ sub: 'invoices', ask })") > 0 && open.indexOf("navigate('accounting'); setAcctDeepLink({ sub: 'invoices', ask });") > 0 && /Number\.isSafeInteger\(orderNo\) \|\| orderNo <= 0\) return;/.test(open));
  check('already in Accounting: it switches to Invoices with the new menu or the old one', open.indexOf("if (newFrameOn) setFrameAcctSub({ k: 'invoices', n: ask.n }); else setAskFrameSub({ k: 'invoices', n: ask.n });") > 0 && page.indexOf('frameSub={newFrameOn ? frameAcctSub : askFrameSub}') > 0);
  check('signed out: the link is kept and opens right after sign-in', open.indexOf("window.history.replaceState(window.history.state, '', '/?ask=' + m[1])") > 0 && /\}, \[userProfile\?\.id\]\); \/\/ eslint-disable-line react-hooks\/exhaustive-deps/.test(page.slice(page.indexOf('// the Hub was closed: the alert opened it'), page.indexOf('// the Hub was closed: the alert opened it') + 900)));
  check('the link is taken out of the address bar once used', page.indexOf("u.searchParams.delete('ask')") > 0);
  check('the alerts box is given the page\'s opener', page.indexOf('onOpenLink={openHubLink}') > 0);
  check('the older bill link from the warehouse is untouched', page.indexOf("u0.searchParams.delete('bill')") > 0 && page.indexOf("setAcctDeepLink({ sub: 'bills', bill: { id: m0[1].toLowerCase()") > 0);

  var inv = rd('src/components/AccountingInvoicesTab.jsx');
  var eff = inv.slice(inv.indexOf('const askJump = props.deepLink && props.deepLink.ask;'), inv.indexOf('var [americaResult, setAmericaResult] = useState(null);'));
  check('the Invoices screen opens that draft through the same door as Open draft', eff.indexOf('openPreload(row);') > 0 && eff.indexOf('preloadData.drafts.find(d => Number(d.order_id) === Number(askJump.order))') > 0);
  check('it waits for the Drafts list, and tries once per alert', eff.indexOf('if (!preloadData || busy || preloadPending.current) return;') > 0 && eff.indexOf('askJumpHandled === askJump.n') > 0 && eff.indexOf('askJumpHandled = askJump.n;') > 0 && /\nlet askJumpHandled = 0;\n/.test(inv));
  check('coming back to Invoices later does not open the same draft again (the mark is kept outside the screen)', inv.indexOf('let askJumpHandled = 0;') < inv.indexOf('export default function AccountingInvoicesTab(props) {') && eff.indexOf('useRef(') < 0);
  check('it never replaces an invoice or draft that is open (unsaved typing stays)', eff.indexOf('if (editing) { toast.error(') > 0 && eff.indexOf('if (editing) { toast.error(') < eff.indexOf('openPreload(row);'));
  check('once open, it brings the Ask Max box (question and answer buttons) into view', eff.indexOf('document.querySelector(\'section[aria-label="Ask Max"]\')') > eff.indexOf('openPreload(row);') && eff.indexOf('box.scrollIntoView(') > 0 && rd('src/components/PreloadAskBox.jsx').indexOf('<section aria-label="Ask Max"') > 0);
  check('a draft that is gone, or the wrong business, is said in plain words', eff.indexOf('It may already be confirmed.') > 0 && eff.indexOf('Switch to the US business to open the draft from that alert.') > 0);
  check('Open draft under Waiting for your answer is unchanged', inv.indexOf("if (!row) { toast.error('That draft is not in the list right now. Open Drafts and refresh.'); return; }") > 0 && inv.indexOf('<PreloadAsksStrip key={\'asks-\' + viewer} version={preloadVersion} busy={busy} onOpen={openAskedDraft} />') > 0);

  var wn = rd('src/components/WhatsNewWidget.jsx');
  var at = wn.indexOf("{ version: 'v55.83-AIA'"); var entry = at >= 0 ? wn.slice(at, wn.indexOf("{ version: 'v55.83-AHZ'")) : '';
  check('What\'s New has the entry, above the earlier ones', at > 0 && at < wn.indexOf("{ version: 'v55.83-AHZ'"));
  check('it says the phone rings, that the tap opens the draft itself, and that the bell is unchanged', /rings/.test(entry) && /opens that draft/.test(entry) && /bell/.test(entry), entry.slice(0, 300));
  check('it has a line in Arabic', /[؀-ۿ]{3,}/.test(entry));
  check('the technical note is for the super admin only', /superAdminOnly: true/.test(entry));
  var runner = rd('scripts/run-accounting-bank-regression.js');
  check('this test is in the runner list', runner.indexOf("test-v55-83-aia-ask-max-phone-alert.js") > 0);
  var mine = [libText, rd('__tests__/test-v55-83-aia-ask-max-phone-alert.js')].join('\n');
  check('no real staff member, customer or account is named in the new files', !new RegExp(['Yas' + 'meen', 'Jas' + 'mine', 'Hai' + 'tham', 'Lo' + 'gan'].join('|'), 'i').test(mine));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}
main().catch(function (e) { console.log('TEST CRASHED: ' + (e && e.stack || e)); process.exit(1); });
