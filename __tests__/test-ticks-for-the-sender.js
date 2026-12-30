// Ticks for the sender — v55.83-AJA. Max 20 Dec 2026: "The sender cannot see whether a message reached the phone or was open. That's
// important." Whoever sends a team message, assigns or answers a ticket, or asks Max about a draft sees per person how far the alert got.
// PROVES (the REAL rules, the REAL server code and routes with a pretend database and pretend phones that open what the Hub locks for
// them, the REAL alerts program of the phone in a pretend phone, the REAL screens drawn as HTML; no network, no live data; invented people):
//   1. the rules: every state, only the lines of the newest ring, never more than is known;
//   2. the alert leaves with a one-time token per device; the Hub keeps only a fingerprint; a slow or broken history never stops an alert;
//   3. the phone's report without a sign-in: one line at most, the same empty answer to everybody, a made-up token never reaches the database;
//   4. who may read the ticks: the person who sent it, the owner; a ticket only for who may see that ticket; no token leaves;
//   5. everything that read the history before reads the same as before;
//   6. the phone: shows and opens first, reports apart from it;
//   7. the three screens, and how often they ask;
//   8. where it is plugged in.
//   node __tests__/test-ticks-for-the-sender.js
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var crypto = require('crypto');
require('sucrase/register');
var sucrase = require('sucrase');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false;
process.exitCode = 1; // a test that stops half-way must fail
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END (' + pass + ' passed so far)'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function j(x) { return JSON.stringify(x); }

// ── invented people and things
function uid(c) { return c.repeat(8) + '-' + c.repeat(4) + '-4' + c.repeat(3) + '-8' + c.repeat(3) + '-' + c.repeat(12); }
var BOSS = uid('f'), DANA = uid('a'), SAM = uid('b'), LEE = uid('c'), KIM = uid('d'), PAT = uid('7');
var USERS = [{ id: BOSS, name: 'Boss', active: true }, { id: DANA, name: 'Dana', active: true }, { id: SAM, name: 'Sam', active: true }, { id: LEE, name: 'Lee', active: true }, { id: KIM, name: 'Kim', active: true }, { id: PAT, name: 'Pat', active: true }];
var TKT = '12121212-1212-4212-8212-121212121212', TKT2 = '13131313-1313-4313-8313-131313131313', MSG = '15151515-1515-4515-8515-151515151515', MSG2 = '16161616-1616-4616-8616-161616161616';
var T0 = Date.parse('2026-12-24T15:00:00Z'); var MIN = 60000;
function iso(ms) { return new Date(ms).toISOString(); }

// ── the parts the routes stand on, pretended
var WHO = null; // the signed-in person
var guardsPath = require.resolve('../src/lib/route-guards');
require.cache[guardsPath] = { id: guardsPath, filename: guardsPath, loaded: true, exports: {
  requireSignedIn: async function () { return WHO || { error: 'Sign in to the Hub first.', status: 401 }; },
  isAdminRole: function (r) { return r === 'super_admin' || r === 'admin'; },
  guardFail: function (r) { return Response.json({ ok: false, error: r.error }, { status: r.status || 401 }); } } };
var hfPath = require.resolve('../src/lib/hub-fetch');
require.cache[hfPath] = { id: hfPath, filename: hfPath, loaded: true, exports: { hubFetch: function () { return Promise.reject(new Error('no network in this test')); } } };
var SERVICE_DB = null; var clientsMade = [];
var sbPath = require.resolve('@supabase/supabase-js');
require.cache[sbPath] = { id: sbPath, filename: sbPath, loaded: true, exports: { createClient: function (url, key) { clientsMade.push(key); return { from: function (t) { return SERVICE_DB.from(t); } }; } } };

var WP = require('../src/lib/web-push-lite');
var PA = require('../src/lib/phone-alerts');
var SRV = require('../src/lib/phone-alerts-server');
var T = require('../src/lib/alert-ticks');
var R = require('../src/lib/alert-receipts-server');
var AR = require('../src/lib/alert-rules');
var AM = require('../src/lib/all-messages');
var TM = require('../src/lib/team-messages');
var DOOR = require('../src/app/api/phone-alerts/route.js');
var RECEIPT = require('../src/app/api/phone-receipt/route.js');
var React = require('react');
var RDS = require('react-dom/server');
var SCREEN = require('../src/components/AlertTicks');
var BOARD = require('../src/components/TeamMessageBoard');

// ── pretend phones: each has its own keys and can open what is locked for it (the receiving half of RFC 8291)
function makePhone(id, userId, label) {
  var ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys(); var auth = crypto.randomBytes(16);
  var apple = /iPhone|iPad|Mac/.test(label);
  return { ecdh: ecdh, authRaw: auth, row: { id: id, user_id: userId, endpoint: (apple ? 'https://web.push.apple.com/pretend-' : 'https://fcm.googleapis.com/fcm/send/pretend-') + id, p256dh: WP.b64u(ecdh.getPublicKey()), auth: WP.b64u(auth), active: true, device_label: label } };
}
function openOnPhone(phone, body) {
  var buf = Buffer.from(body); var salt = buf.subarray(0, 16); var idlen = buf[20]; var asPublic = buf.subarray(21, 21 + idlen); var locked = buf.subarray(21 + idlen);
  var shared = phone.ecdh.computeSecret(asPublic); var z = Buffer.from([0]);
  var ikm = Buffer.from(crypto.hkdfSync('sha256', shared, phone.authRaw, Buffer.concat([Buffer.from('WebPush: info'), z, phone.ecdh.getPublicKey(), asPublic]), 32));
  var cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm'), z]), 16));
  var nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: nonce'), z]), 12));
  var d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(locked.subarray(locked.length - 16));
  var plain = Buffer.concat([d.update(locked.subarray(0, locked.length - 16)), d.final()]);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString('utf8'));
}
var jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
var ENV = { HUB_PUSH_PRIVATE_KEY: jwk.d, HUB_PUSH_PUBLIC_KEY: WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(jwk.x), WP.fromB64u(jwk.y)])), NEXT_PUBLIC_SUPABASE_URL: 'https://pretend.example', SUPABASE_SERVICE_ROLE_KEY: 'pretend-server-key', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'pretend-public-key' };
Object.keys(ENV).forEach(function (k) { process.env[k] = ENV[k]; });
var sent = []; var refuseId = null; var order = [];
global.fetch = async function (url, init) { order.push('alert'); sent.push({ url: String(url), body: init.body }); return { ok: true, status: refuseId && String(url).indexOf(refuseId) > 0 ? 500 : 201, text: async function () { return ''; } }; };
function gotBy(phone) { var s = sent.filter(function (x) { return x.url === phone.row.endpoint; }).pop(); return s ? openOnPhone(phone, s.body) : null; }

// ── a pretend database that keeps the rules of the real history: a report counts once, no line is ever changed or deleted
function makeDb() {
  var db = { calls: [], failOn: {}, hang: {}, clock: T0, seq: 0, forbidden: [], max: 1000, tables: { hub_push_subscriptions: [], hub_loop_events: [], announcements: [], announcement_acks: [], tickets: [], ticket_comments: [], users: USERS.slice(), preload_invoice_asks_1: [], module_permissions: [] } };
  function Q(name) { this.name = name; this.filters = []; this.op = 'select'; this.payload = null; this.lim = null; this.ord = null; this.cols = ''; this.note = []; }
  var add = function (fn) { return function (c, v) { this.note.push([c, v]); this.filters.push(function (r) { return fn(r[c], v); }); return this; }; };
  Q.prototype.select = function (c) { this.cols = c || '*'; return this; };
  Q.prototype.eq = add(function (a, b) { return a === b; }); Q.prototype.neq = add(function (a, b) { return a !== b; });
  Q.prototype.gt = add(function (a, b) { return a > b; }); Q.prototype.gte = add(function (a, b) { return a >= b; }); Q.prototype.lt = add(function (a, b) { return a < b; }); Q.prototype.lte = add(function (a, b) { return a <= b; });
  Q.prototype.in = add(function (a, b) { return b.indexOf(a) >= 0; }); Q.prototype.is = add(function (a, b) { return (a === undefined ? null : a) === b; });
  Q.prototype.order = function (c, o) { this.ord = [c, o && o.ascending === false ? -1 : 1]; return this; };
  Q.prototype.limit = function (n) { this.lim = n; return this; };
  Q.prototype.maybeSingle = function () { this.one = true; return this; }; Q.prototype.single = Q.prototype.maybeSingle;
  Q.prototype.update = function (p) { this.op = 'update'; this.payload = p; return this; };
  Q.prototype.insert = function (p) { this.op = 'insert'; this.payload = p; return this; };
  Q.prototype.delete = function () { this.op = 'delete'; return this; };
  Q.prototype.run = function () {
    var self = this; var t = db.tables[this.name];
    db.calls.push({ table: this.name, op: this.op, cols: this.cols, note: this.note }); order.push(this.name + ':' + this.op);
    if (db.failOn[this.name + ':' + this.op] || !t) { return { data: null, error: { code: 'XX000', message: 'refused for the test' } }; }
    if (this.op === 'insert') {
      var rows = [].concat(this.payload).map(function (p) { return Object.assign({}, p); });
      if (this.name === 'hub_loop_events') {
        for (var i = 0; i < rows.length; i++) {
          var r = rows[i];
          if (r.token_hash && t.concat(rows.slice(0, i)).some(function (x) { return x.token_hash === r.token_hash && x.kind === r.kind; })) { return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
          if (!/^[A-Z]{2,6}:.{1,80}$/.test(r.subject) || !/^[a-z_]{2,30}$/.test(r.kind)) { return { data: null, error: { code: '23514', message: 'check' } }; }
        }
        rows = rows.map(function (x) { db.clock += 1000; return Object.assign({ id: ++db.seq, loop_id: null, actor_id: null, person_id: null, note: null, data: {}, token_hash: null, at: iso(db.clock) }, x); });
      }
      rows.forEach(function (x) { t.push(x); });
      return { data: rows, error: null };
    }
    if (this.op === 'delete' || (this.op === 'update' && this.name === 'hub_loop_events')) { db.forbidden.push(this.name + ':' + this.op); return { data: null, error: { message: 'add-only' } }; }
    var found = t.filter(function (r2) { return self.filters.every(function (f) { return f(r2); }); });
    if (this.op === 'update') { found.forEach(function (r3) { Object.assign(r3, self.payload); }); return { data: found, error: null }; }
    if (this.ord) { found = found.slice().sort(function (a, b) { var x = a[self.ord[0]], y = b[self.ord[0]]; return (x < y ? -1 : x > y ? 1 : 0) * self.ord[1]; }); }
    found = found.slice(0, Math.min(this.lim === null ? db.max : this.lim, db.max));
    found = found.map(function (r4) { return Object.assign({}, r4); });
    return { data: this.one ? (found[0] || null) : found, error: null };
  };
  Q.prototype.then = function (res, rej) { if (db.hang[this.name + ':' + this.op]) { return new Promise(function () {}); } return Promise.resolve().then(this.run.bind(this)).then(res, rej); };
  db.from = function (n) { return new Q(n); };
  db.log = db.tables.hub_loop_events;
  return db;
}
var kinds = function (list) { return list.map(function (l) { return l.kind; }).join(); };
var when = function (v) { return v ? 'at ' + String(v).substring(11, 16) : ''; };
async function report(token, k, more) {
  var body = typeof token === 'string' && more === 'raw' ? token : j({ t: token, k: k });
  var res = await RECEIPT.POST(new Request('https://hub.example/api/phone-receipt', { method: 'POST', body: body }));
  return { status: res.status, text: await res.text(), all: j([res.status, Array.from(res.headers.entries()).sort()]) };
}
async function askTicks(db, who, about) {
  WHO = Object.assign({ db: db, role: 'staff', authUserId: null }, who);
  var res = await DOOR.POST(new Request('https://hub.example/api/phone-alerts', { method: 'POST', body: j({ action: 'ticks', about: about }) }));
  return { status: res.status, j: await res.json() };
}
var states = function (answer, about) { return ((answer.j.ticks || {})[about] || []).map(function (x) { return x.name + ':' + x.t.state; }).join(); };

(async function () {
  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. The rules');
  var id = 0;
  var line = function (kind, person, o) { return Object.assign({ id: ++id, subject: 'TKT:' + TKT, kind: kind, actor_id: null, person_id: person, at: iso(T0 + id * MIN), data: {} }, o || {}); };
  var ring = function (person, name, o, d) { return line('rang', person, Object.assign({ actor_id: DANA, data: Object.assign({ ring: name, started: Number(name.split('-')[0]), devices: 1, delivered: 1 }, d || {}) }, o || {})); };
  var dev = function (kind, person, name, device, blind) { var d = { ring: name, device: device }; if (blind) { d.blind = true; } return line(kind, person, { data: d }); };
  var me = { userId: DANA, role: 'staff' };
  var one = function (events, who) { var r = T.ticksOf(events, 'TKT:' + TKT, who || me); return r.length === 1 ? r[0].t : r; };
  var A = '1000-aa', B = '2000-bb';
  var base = [ring(SAM, A), dev('sent', SAM, A, 'Android phone')];
  check('sent: the phone service took it, no report yet', one(base).state === 'sent' && one(base).blind === false && one(base).at === base[1].at);
  var r1 = base.concat([dev('reached', SAM, A, 'Android phone')]);
  check('on the phone, with the time the phone said so', one(r1).state === 'reached' && one(r1).on === 'phone' && one(r1).at === r1[2].at);
  var r2 = r1.concat([dev('tapped', SAM, A, 'Android phone')]);
  check('tapped is its own step, not "opened"', one(r2).state === 'tapped' && T.tickFinal(one(r2)) === false);
  var r3 = r2.concat([line('opened', SAM, { actor_id: SAM, data: { via: 'hub' } })]);
  check('opened in the Hub: the last step', one(r3).state === 'opened' && one(r3).at === r3[4].at && T.tickFinal(one(r3)) === true);
  check('opened counts also when the phone never reported (an iPhone that shows the alert by itself)', one(base.concat([line('opened', SAM)])).state === 'opened');
  var ip = [ring(SAM, A), dev('sent', SAM, A, 'iPhone', true)];
  check('a device that cannot report: sent, and marked as "cannot report"', one(ip).state === 'sent' && one(ip).blind === true && one(ip).apple === true);
  check('an old alert on another phone: whether it arrived is simply not known', one([ring(SAM, A), dev('sent', SAM, A, 'Android phone', true)]).blind === true && one([ring(SAM, A), dev('sent', SAM, A, 'Android phone', true)]).apple === false);
  check('an iPhone and a computer that can report: not called blind', one(ip.concat([dev('sent', SAM, A, 'Windows computer')])).blind === false);
  check('refused by every device; and no device at all', one([ring(SAM, A), dev('refused', SAM, A, 'iPhone')]).state === 'refused' && one([ring(SAM, A, {}, { devices: 0 })]).state === 'none');
  check('one device refused, the other took it: sent', one([ring(SAM, A), dev('refused', SAM, A, 'iPhone'), dev('sent', SAM, A, 'Android phone')]).state === 'sent');
  var pc = [ring(SAM, A), dev('sent', SAM, A, 'Windows computer'), dev('reached', SAM, A, 'Windows computer')];
  check('it says computer when only the computer has it, and phone as soon as the phone has it too', one(pc).on === 'computer' && one(pc.concat([dev('reached', SAM, A, 'Android phone')])).on === 'phone');
  var second = r3.concat([ring(SAM, B), dev('sent', SAM, B, 'Android phone')]);
  check('a newer alert starts again: the older one was opened, this one is only sent', one(second).state === 'sent');
  check('a late report about the OLDER alert is not news about the newer one', one(second.concat([dev('reached', SAM, A, 'Android phone')])).state === 'sent' && one(second.concat([dev('reached', SAM, B, 'Android phone')])).state === 'reached');
  var mixed = [ring(SAM, B), dev('sent', SAM, B, 'Android phone'), ring(SAM, A), dev('sent', SAM, A, 'Android phone'), dev('reached', SAM, A, 'Android phone')];
  check('two alerts whose lines were added out of order: the one that started later is the newest', one(mixed).state === 'sent');
  check('one line of another person says nothing about this one', one(base.concat([line('opened', LEE), dev('reached', LEE, A, 'Android phone')])).state === 'sent');
  check('only the alerts I sent', T.ticksOf([ring(SAM, A, { actor_id: LEE })], 'TKT:' + TKT, me).length === 0 && T.ticksOf([ring(SAM, A, { actor_id: null })], 'TKT:' + TKT, me).length === 0);
  check('the owner sees all, but not the ones to their own phone', T.ticksOf([ring(SAM, A, { actor_id: LEE }), ring(BOSS, A)], 'TKT:' + TKT, { userId: BOSS, role: 'super_admin' }).map(function (x) { return x.id; }).join() === SAM);
  check('an admin is not the owner', T.ticksOf([ring(SAM, A, { actor_id: LEE })], 'TKT:' + TKT, { userId: BOSS, role: 'admin' }).length === 0);
  check('a copy to an added name and an alert passed on after 2 hours were not sent by me', T.ticksOf([ring(SAM, A, {}, { via: 'copy' }), ring(LEE, A, {}, { via: 'passed' })], 'TKT:' + TKT, me).length === 0);
  check('another record is another record', T.ticksOf(base, 'TKT:' + TKT2, me).length === 0);
  check('what may be asked about: a message, a ticket, a draft; nothing else', T.tickSubject('MSG:' + MSG) === 'MSG:' + MSG && T.tickSubject('tkt:' + TKT.toUpperCase()) === 'TKT:' + TKT && T.tickSubject('ASK:9001') === 'ASK:9001'
    && ['CHAT:' + TKT, 'WIRE:' + TKT, 'ASK:0', 'ASK:9001,x', 'TKT:1', 'MSG:' + MSG + '%', '', null, {}, 'OWN:x'].every(function (v) { return T.tickSubject(v) === ''; }));
  var line1 = function (t) { return T.tickBlock(t).label + ' | ' + T.tickLine(t, 'Sam', when); };
  check('the words, each state', j([one(base), one(r1), one(pc), one(r2), one(r3), one(ip), one([ring(SAM, A), dev('sent', SAM, A, 'Android phone', true)]), { state: 'refused', at: iso(T0) }, { state: 'none', at: iso(T0) }].map(function (t) { return line1(t).replace(/at \d\d:\d\d/, 'TIME'); })) === j([
    'Sent | Sam · TIME · the phone has not reported yet', 'On the phone | Sam · TIME', 'On the computer | Sam · TIME', 'Tapped | Sam · TIME', 'Opened | Sam · TIME',
    'Sent | Sam · TIME · an iPhone cannot report back for this alert', 'Sent | Sam · TIME · whether it arrived is not known', 'Not reached | Sam · TIME · it could not be sent to the phone. It waits in the Hub', 'No phone | Sam · no phone with alerts on. It waits in the Hub']),
    [one(base), one(r1), one(pc), one(r2), one(r3), one(ip)].map(line1));
  check('a ticket: private = its person only; confidential = creator and assignees; the owner all; a missing ticket nobody',
    T.maySeeTicket({ id: TKT }, { userId: PAT }) === true && T.maySeeTicket({ id: TKT, is_private: true, private_to: LEE, created_by: DANA }, { userId: DANA }) === false && T.maySeeTicket({ id: TKT, is_private: true, private_to: LEE }, { userId: LEE }) === true
    && T.maySeeTicket({ id: TKT, is_confidential: true, created_by: DANA, assigned_to: SAM, additional_assignees: j([LEE]) }, { userId: PAT, role: 'admin' }) === false && [DANA, SAM, LEE].every(function (u) { return T.maySeeTicket({ id: TKT, is_confidential: true, created_by: DANA, assigned_to: SAM, additional_assignees: j([LEE]) }, { userId: u }); })
    && T.maySeeTicket({ id: TKT, is_private: true, private_to: LEE }, { userId: BOSS, role: 'super_admin' }) === true && T.maySeeTicket(null, { userId: BOSS, role: 'super_admin' }) === false);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. The alert leaves (the REAL sending code, pretend phones that open it)');
  var db = makeDb();
  var samIphone = makePhone('d1', SAM, 'iPhone'); var samPc = makePhone('d2', SAM, 'Windows computer'); var leeAndroid = makePhone('d3', LEE, 'Android phone');
  db.tables.hub_push_subscriptions.push(samIphone.row, samPc.row, leeAndroid.row);
  db.tables.tickets.push({ id: TKT, ticket_number: 'TKT-0412', title: 'typed words', assigned_to: SAM, additional_assignees: j([LEE, KIM]), created_by: DANA, is_private: false, is_confidential: false });
  var alert = PA.ticketPush('reply', { id: TKT, ticket_number: 'TKT-0412', title: 'typed words' }, 'Dana');
  order.length = 0;
  var rung = await SRV.ringPeople(db, [SAM, LEE, KIM], alert, ENV, { actorId: DANA });
  var pI = gotBy(samIphone), pC = gotBy(samPc), pA = gotBy(leeAndroid);
  var tokens = [pI.r, pC.r, pA.r];
  check('every device got the alert with its own token', rung.delivered === 3 && tokens.every(function (t) { return R.receiptTokenOk(t, ENV); }) && new Set(tokens).size === 3, tokens);
  var plain = Object.assign({}, pA); delete plain.r;
  check('nothing else in the alert changed: the same lines as before, in the same order', j(plain) === j(alert) && pI.web_push === 8030 && pI.notification.navigate === 'https://hub.ktcus.com' + alert.url, [plain, alert]);
  check('the fingerprints were written down BEFORE the first alert left', order.indexOf('hub_loop_events:insert') >= 0 && order.indexOf('hub_loop_events:insert') < order.indexOf('alert'), order);
  var armed = db.log.filter(function (l) { return l.kind === 'armed'; });
  check('one fingerprint per device, and the token itself is nowhere in the database', armed.length === 3 && armed.every(function (l, i) { return l.token_hash === crypto.createHash('sha256').update(tokens[i]).digest('hex'); }) && tokens.every(function (t) { return j(db.tables).indexOf(t) < 0; }));
  var names = db.log.filter(function (l) { return l.data.ring; }).map(function (l) { return l.data.ring; });
  check('all lines of one ring carry one name', new Set(names).size === 1 && names.length === db.log.length);
  check('who sent it, and the lines as they were (one rang per person, one per device)', kinds(db.log) === 'armed,armed,armed,rang,sent,sent,rang,sent,rang' && db.log.filter(function (l) { return l.kind === 'rang'; }).every(function (l) { return l.actor_id === DANA; }), kinds(db.log));
  var sentOf = function (label) { return db.log.filter(function (l) { return l.kind === 'sent' && l.data.device === label; })[0].data; };
  check('the iPhone shows an alert about a record by itself: marked as cannot report. The others can', sentOf('iPhone').blind === true && sentOf('Windows computer').blind === undefined && sentOf('Android phone').blind === undefined);
  var db2 = makeDb(); db2.tables.hub_push_subscriptions.push(samIphone.row); sent.length = 0;
  await SRV.ringPeople(db2, [SAM], PA.teamMessagePush({ id: MSG, priority: 'info', created_at: iso(T0) }, 'Dana'), ENV, { actorId: DANA });
  check('a team message goes to an iPhone as an ordinary alert (no page of its own): that one can report', !gotBy(samIphone).web_push && R.receiptTokenOk(gotBy(samIphone).r, ENV) && db2.log.filter(function (l) { return l.kind === 'sent'; })[0].data.blind === undefined);
  // the history is slow, refuses, or is not there: the alert leaves all the same
  var db3 = makeDb(); db3.tables.hub_push_subscriptions.push(leeAndroid.row); db3.failOn['hub_loop_events:insert'] = true; sent.length = 0;
  var rung3 = await SRV.ringPeople(db3, [LEE], alert, ENV, { actorId: DANA });
  check('the history refuses: the alert goes out as before this build, without a token', rung3.delivered === 1 && j(gotBy(leeAndroid)) === j(alert) && rung3.per[0].tells === false);
  var db4 = makeDb(); db4.hang['hub_loop_events:insert'] = true; sent.length = 0;
  var started = Date.now();
  var slow = R.armRing(db4, [leeAndroid.row], alert, DANA, ENV); var slowRing = await slow; var took = Date.now() - started;
  check('the history never answers: waited for no longer than ' + R.ARM_WAIT_MS + ' ms, then without a token', took < R.ARM_WAIT_MS + 700 && took >= R.ARM_WAIT_MS - 50 && Object.keys(slowRing.tokens).length === 0 && !!slowRing.mark && R.ARM_WAIT_MS <= 3000, took);
  check('no key, no name, a test alert: nothing is armed', Object.keys((await R.armRing(makeDb(), [leeAndroid.row], alert, DANA, {})).tokens).length === 0 && Object.keys((await R.armRing(makeDb(), [leeAndroid.row], { kind: 'odd' }, DANA, ENV)).tokens).length === 0 && Object.keys((await R.armRing(makeDb(), [leeAndroid.row], PA.testPush(), DANA, ENV)).tokens).length === 0);
  check('a database that throws never reaches the caller', Object.keys((await R.armRing({ from: function () { throw new Error('down'); } }, [leeAndroid.row], alert, DANA, ENV)).tokens).length === 0);
  var own = Object.assign({}, alert, { inside: 'the owner\'s own words' }); sent.length = 0; await SRV.ringPeople(makeDbWith(leeAndroid), [LEE], own, ENV, { actorId: BOSS });
  check('the owner\'s own words still never leave the Hub', j(gotBy(leeAndroid)).indexOf('own words') < 0 && !!gotBy(leeAndroid).r);
  check('the alert still carries no typed word', j(pA).indexOf('typed') < 0);
  function makeDbWith(p) { var d = makeDb(); d.tables.hub_push_subscriptions.push(p.row); return d; }

  // Only a signed-in self-test may arm TEST:alert. The real route and receipt handler run with simulated subscriptions.
  var testDb = makeDb(); testDb.clock = Date.now();
  var minePhone = makePhone('self-phone', SAM, 'Android phone');
  var mineDesk = makePhone('self-desk', SAM, 'Windows computer');
  var mineOff = makePhone('self-off', SAM, 'Android phone'); mineOff.row.active = false;
  testDb.tables.hub_push_subscriptions.push(minePhone.row, mineDesk.row, mineOff.row, leeAndroid.row);
  async function pressTest(who) {
    WHO = who; sent.length = 0;
    return DOOR.POST(new Request('https://hub.example/api/phone-alerts', { method: 'POST',
      body: j({ action: 'test', userId: LEE, id: leeAndroid.row.id, subscription: leeAndroid.row }) }));
  }
  var selfWho = { db: testDb, userId: SAM, role: 'team' };
  check('a signed-out test sends and arms nothing', (await pressTest(null)).status === 401 && !sent.length && !testDb.log.length);
  check('foreign or inactive rows cannot arm a self-test', !Object.keys((await R.armSelfTest(selfWho, [leeAndroid.row], ENV)).tokens).length &&
    !Object.keys((await R.armSelfTest(selfWho, [mineOff.row], ENV)).tokens).length && !testDb.log.length);
  var selfResult = await (await pressTest(selfWho)).json();
  var mobile = gotBy(minePhone); var desktop = gotBy(mineDesk);
  check('only my two active devices, once each, no new response fields', j(selfResult) === j({ ok: true, devices: 2, delivered: 2 }) &&
    sent.length === 2 && mobile && desktop && !gotBy(mineOff) && !gotBy(leeAndroid));
  check('both devices get different receipt tokens, never sent to the screen or written in plain text', R.receiptTokenOk(mobile.r, ENV) &&
    R.receiptTokenOk(desktop.r, ENV) && mobile.r !== desktop.r && j(testDb.log).indexOf(mobile.r) < 0 && j(testDb.log).indexOf(desktop.r) < 0);
  var selfName = testDb.log[0].data.ring;
  check('provider acceptance is not arrival, all five lines belong to this test and person', kinds(testDb.log) === 'armed,armed,rang,sent,sent' &&
    testDb.log.every(function (r) { return r.subject === 'TEST:alert' && r.person_id === SAM && r.data.ring === selfName && !r.data.blind; }));
  SERVICE_DB = testDb;
  await report(mobile.r, 'reached'); await report(mobile.r, 'reached'); await report(mobile.r, 'tapped');
  check('actual phone receipt and tap are attributed once to the right device and test', kinds(testDb.log) === 'armed,armed,rang,sent,sent,reached,tapped' &&
    testDb.log.slice(-2).every(function (r) { return r.subject === 'TEST:alert' && r.person_id === SAM &&
      r.data.ring === selfName && r.data.device === 'Android phone' && r.token_hash === R.tokenHash(mobile.r); }));
  await pressTest(selfWho);
  var nextName = testDb.log[testDb.log.length - 1].data.ring;
  await report(desktop.r, 'reached');
  check('a later test gets fresh tokens and cannot inherit an old receipt', nextName !== selfName && gotBy(minePhone).r !== mobile.r &&
    testDb.log[testDb.log.length - 1].data.ring === selfName &&
    !testDb.log.some(function (r) { return r.data.ring === nextName && (r.kind === 'reached' || r.kind === 'tapped'); }));
  var withoutProof = makeDbWith(minePhone);
  withoutProof.failOn['hub_loop_events:insert'] = true;
  var missing = await (await pressTest({ db: withoutProof, userId: SAM, role: 'super_admin' })).json();
  check('a failed history write still sends once, with no token, no new delivery claim and no fake receipt',
    sent.length === 1 && missing.delivered === 1 && !gotBy(minePhone).r && !withoutProof.log.length);
  sent.length = 0; WHO = null; SERVICE_DB = null;

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. The phone reports (the REAL route, no sign-in)');
  SERVICE_DB = db; WHO = null; db.calls.length = 0;
  var good = await report(pA.r, 'reached');
  var reachedLine = db.log[db.log.length - 1];
  check('a true token adds ONE line: which alert, whose, which device', reachedLine.kind === 'reached' && reachedLine.person_id === LEE && reachedLine.subject === 'TKT:' + TKT && reachedLine.actor_id === null && reachedLine.token_hash === R.tokenHash(pA.r) && j(reachedLine.data) === j({ ring: names[0], device: 'Android phone' }), reachedLine);
  check('with the server\'s own key, never the public one', clientsMade.length === 1 && clientsMade[0] === 'pretend-server-key');
  var n0 = db.log.length;
  var again = await report(pA.r, 'reached');
  check('a repeat adds nothing', db.log.length === n0);
  db.calls.length = 0; for (var q = 0; q < 50; q++) { await report(pA.r, 'reached'); }
  check('the same report fifty times over: the database is asked once more and then left alone', db.log.length === n0 && db.calls.length === 2, db.calls.length);
  db.calls.length = 0;
  var made = crypto.randomBytes(30).toString('base64url'); var bad = await report(made, 'reached');
  var turned = await report(pA.r.substring(0, 39) + (pA.r.charAt(39) === 'A' ? 'B' : 'A'), 'reached');
  var odd = [await report('not json at all', '', 'raw'), await report(j({ t: { a: 1 }, k: 'reached' }), '', 'raw'), await report('null', '', 'raw'), await report('', '', 'raw'), await report(j({ t: pA.r, k: 'tapped', x: 'y'.repeat(300) }), '', 'raw')];
  check('a made-up token, a changed one, nonsense, or a long message never reaches the database', db.calls.length === 0 && db.log.length === n0, db.calls);
  check('everybody gets the same empty answer: nothing tells whether it counted', [again, bad, turned].concat(odd).every(function (x) { return x.all === good.all && x.text === ''; }) && good.status === 204, [good, bad]);
  var others = ['opened', 'rang', 'armed', 'sent', 'REACHED', '', '__proto__'];
  for (var i = 0; i < others.length; i++) { await report(pA.r, others[i]); }
  check('a phone can only say "reached" or "tapped": it can never mark an alert opened', db.log.length === n0 && T.RECEIPT_KINDS.join() === 'reached,tapped');
  check('a token of another Hub\'s key is worth nothing here', R.receiptTokenOk(R.newReceiptToken({ HUB_PUSH_PRIVATE_KEY: 'another' }), ENV) === false && R.receiptTokenOk(R.newReceiptToken(ENV), {}) === false && R.newReceiptToken({}) === '');
  var armedAt = new Date(armed[1].at).getTime(); var day = 24 * 60 * MIN;
  check('after two weeks it adds nothing any more', await R.recordReceipt(db, pC.r, 'reached', ENV, armedAt + 14 * day + 1000) === false && db.log.length === n0 && await R.recordReceipt(db, pC.r, 'reached', ENV, armedAt + 14 * day - 1000) === true && db.log.length === n0 + 1);
  check('a database that fails is not heard by the phone', await R.recordReceipt({ from: function () { throw new Error('down'); } }, pC.r, 'tapped', ENV, armedAt) === false);
  check('a true token whose alert was never written down adds nothing', await R.recordReceipt(db, R.newReceiptToken(ENV), 'reached', ENV, armedAt) === false && db.log.length === n0 + 1);
  check('nothing in the history was changed or deleted', db.forbidden.length === 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4. Who may read the ticks (the REAL route)');
  var tk = 'TKT:' + TKT; db.calls.length = 0;
  var dana = await askTicks(db, { userId: DANA }, [tk]);
  check('Dana, who answered the ticket: each person with their own state', states(dana, tk) === 'Kim:none,Lee:reached,Sam:reached' && dana.j.ticks[tk].filter(function (x) { return x.name === 'Sam'; })[0].t.on === 'computer', dana.j);
  check('no token, no fingerprint, no device address in the question or the answer', db.calls.every(function (c) { return !/token|endpoint|\*/.test(c.cols); }) && !/[0-9a-f]{64}|https?:|token/.test(j(dana.j)), db.calls.map(function (c) { return c.cols; }));
  check('Sam, who only got the alert, sees nothing; Pat neither', states(await askTicks(db, { userId: SAM }, [tk]), tk) === '' && states(await askTicks(db, { userId: PAT, role: 'admin' }, [tk]), tk) === '');
  check('the owner sees it', states(await askTicks(db, { userId: BOSS, role: 'super_admin' }, [tk]), tk) === 'Kim:none,Lee:reached,Sam:reached');
  await report(pA.r, 'tapped'); await SRV.markAlertOpened(db, SAM, db.log.filter(function (l) { return l.kind === 'rang' && l.person_id === SAM; })[0].id);
  check('later: Lee tapped it, Sam opened it in the Hub', states(await askTicks(db, { userId: DANA }, [tk]), tk) === 'Kim:none,Lee:tapped,Sam:opened');
  db.tables.tickets[0].is_confidential = true; db.tables.tickets[0].created_by = LEE;
  check('the ticket became confidential and Dana is not on it: Dana no longer reads its ticks', states(await askTicks(db, { userId: DANA }, [tk]), tk) === '');
  db.tables.tickets[0].is_confidential = false;
  check('a ticket that is not there: nothing', states(await askTicks(db, { userId: DANA }, ['TKT:' + TKT2]), 'TKT:' + TKT2) === '');
  WHO = null; var noSign = await DOOR.POST(new Request('https://hub.example/api/phone-alerts', { method: 'POST', body: j({ action: 'ticks', about: [tk] }) }));
  check('not signed in: refused', noSign.status === 401);
  // team messages
  var ms = 'MSG:' + MSG; db2.tables.announcements.push({ id: MSG, posted_by: DANA }, { id: MSG2, posted_by: LEE });
  check('a team message: the one who sent it, and the owner; not another admin', states(await askTicks(db2, { userId: DANA }, [ms]), ms) === 'Sam:sent' && states(await askTicks(db2, { userId: BOSS, role: 'super_admin' }, [ms]), ms) === 'Sam:sent' && states(await askTicks(db2, { userId: PAT, role: 'admin' }, [ms]), ms) === '');
  db2.tables.announcements[0].posted_by = 'the-sign-in-id-of-dana';
  check('sent under the sign-in id instead of the Hub id: still theirs', states(await askTicks(db2, { userId: DANA, authUserId: 'the-sign-in-id-of-dana' }, [ms]), ms) === 'Sam:sent' && states(await askTicks(db2, { userId: DANA }, [ms]), ms) === '');
  // a draft
  var db5 = makeDb(); db5.tables.hub_push_subscriptions.push(makePhone('d9', BOSS, 'iPhone').row); var ASK = require('../src/lib/preload-ask'); var dr = 'ASK:9001';
  var draftTicks = async function (d, who, asks) { var r = await R.askTicksFor(d, { userId: who }, 9001, asks); return { status: r.ok ? 200 : 503, j: r }; };
  var q1 = { id: 1, asked_by: DANA, asked_at: iso(db5.clock), answered_at: null, answered_by: null, closed_at: null };
  await SRV.ringPeople(db5, [BOSS], ASK.askPush({ order_id: 9001, invoice_number: 'TEST 9001', release_number: '1002-9001' }, 'Dana'), ENV, { actorId: DANA });
  check('a question about a draft: only the one who asked', states(await draftTicks(db5, DANA, [q1]), dr) === 'Boss:sent' && states(await draftTicks(db5, LEE, [q1]), dr) === '' && states(await draftTicks(db5, BOSS, [q1]), dr) === '');
  db5.calls.length = 0; var side = await askTicks(db5, { userId: DANA }, [dr]); var sideOwner = await askTicks(db5, { userId: BOSS, role: 'super_admin' }, [dr]);
  check('a draft is never answered here, not even to the owner or to the one who asked: only its own route does, which checks the draft first', side.status === 200 && j(side.j.ticks) === '{}' && j(sideOwner.j.ticks) === '{}' && db5.calls.length === 0);
  // Lee asks again about the same draft: from then on it is about that question, and what happens with it is no news about the first one
  db5.clock += 10 * MIN; var q1b = Object.assign({}, q1, { closed_at: iso(db5.clock), closed_reason: 'superseded' }); var q2 = { id: 2, asked_by: LEE, asked_at: iso(db5.clock), answered_at: null, answered_by: null, closed_at: null };
  await SRV.ringPeople(db5, [BOSS], ASK.askPush({ order_id: 9001, invoice_number: 'TEST 9001', release_number: '1002-9001' }, 'Lee'), ENV, { actorId: LEE });
  await SRV.markAlertOpened(db5, BOSS, db5.log.filter(function (l) { return l.kind === 'rang' && l.actor_id === LEE; })[0].id);
  check('somebody else asked again and that one was opened: the first asker is not told "Opened", the second one is', states(await draftTicks(db5, DANA, [q2, q1b]), dr) === '' && states(await draftTicks(db5, LEE, [q2, q1b]), dr) === 'Boss:opened');
  // the same person asks again: the older alert of that person does not count for the new question
  var q3 = { id: 3, asked_by: LEE, asked_at: iso(db5.clock + 10 * MIN), answered_at: null, answered_by: null, closed_at: null };
  check('asked again and nobody was alerted about it: the opened alert of the older question is not shown for it', states(await draftTicks(db5, LEE, [q1b, q3, q2]), dr) === '');
  // the answer
  db5.clock += 10 * MIN; var q2a = Object.assign({}, q2, { answered_at: iso(db5.clock), answered_by: BOSS });
  await SRV.ringPeople(db5, [LEE], ASK.answerPush({ order_id: 9001, invoice_number: 'TEST 9001', release_number: '1002-9001' }, 'looks_good'), ENV, { actorId: BOSS });
  check('answered: the one who answered sees whether the answer arrived; the asker sees no line any more', states(await draftTicks(db5, BOSS, [q2a, q1b]), dr) === 'Lee:none' && states(await draftTicks(db5, LEE, [q2a, q1b]), dr) === '');
  check('a closed question, no question, or a time that cannot be read: no line', states(await draftTicks(db5, LEE, [Object.assign({}, q2, { closed_at: iso(db5.clock) })]), dr) === '' && states(await draftTicks(db5, LEE, []), dr) === '' && states(await draftTicks(db5, LEE, [Object.assign({}, q2, { asked_at: 'x' })]), dr) === '');
  check('who may have a line at all: the one who asked while it waits, the one who answered after that', !!T.askScope([q2], { userId: LEE }) && T.askScope([q2], { userId: DANA }) === null && !!T.askScope([q2a], { userId: BOSS }) && T.askScope([q2a], { userId: LEE }) === null && T.askScope([q2], null) === null);
  var scoped = { actor: LEE, person: '', since: T0 }; var other = { id: 1, subject: dr, kind: 'rang', actor_id: DANA, person_id: BOSS, at: iso(T0 + MIN), data: {} };
  check('and only the alerts of that person, also when somebody else rang after the question', T.ringsFor([other], { userId: LEE }, scoped).length === 0 && T.ringsFor([Object.assign({}, other, { actor_id: LEE })], { userId: LEE }, scoped).length === 1);
  // what cannot be read is not shown as "nothing"
  db5.failOn['hub_loop_events:select'] = true; var broken = await draftTicks(db5, LEE, [q2]);
  check('the history cannot be read: said so, never shown as "nobody was alerted"', broken.status === 503 && broken.j.ok === false);
  db.failOn['tickets:select'] = true; var broken2 = await askTicks(db, { userId: DANA }, [tk]); db.failOn = {};
  check('the ticket cannot be read: refused, not shown', broken2.status === 503);
  db5.failOn = {}; var tktNo = function (n) { return ('0000000' + n).slice(-8) + '-0000-4000-8000-000000000000'; };
  var many = []; for (var m = 1; m <= 40; m++) { many.push('TKT:' + tktNo(m)); db5.tables.tickets.push({ id: tktNo(m), created_by: DANA }); } many.push('junk', null); db5.calls.length = 0;
  await askTicks(db5, { userId: DANA }, many);
  check('at most ' + R.ABOUT_MAX + ' things in one question, read a few at a time', db5.calls.filter(function (c) { return c.table === 'hub_loop_events'; }).length === 5 && [].concat.apply([], db5.calls.filter(function (c) { return c.table === 'hub_loop_events'; }).map(function (c) { return c.note[0][1]; })).length === R.ABOUT_MAX, db5.calls.length);
  db5.calls.length = 0; await askTicks(db5, { userId: DANA }, 'junk'); check('nothing sensible asked: the database is not touched', db5.calls.length === 0);
  // a busy record next to a quiet one: the answer is cut, so each is read by itself and nobody is left out
  var db6 = makeDb();
  var tk1 = 'TKT:' + TKT, tk2 = 'TKT:' + TKT2; db6.tables.tickets.push({ id: TKT, created_by: DANA }, { id: TKT2, created_by: DANA });
  await db6.from('hub_loop_events').insert([{ subject: tk1, kind: 'rang', actor_id: DANA, person_id: LEE, data: { ring: '1-q', started: 1, devices: 0 } }]);
  var busy = []; for (var b = 0; b < 1200; b++) { busy.push({ subject: tk2, kind: 'rang', actor_id: DANA, person_id: SAM, data: { ring: b + '-x', started: b + 1, devices: 0 } }); }
  await db6.from('hub_loop_events').insert(busy);
  var both = await askTicks(db6, { userId: DANA }, [tk1, tk2]);
  check('a very busy record does not push a quiet one out of the answer', states(both, tk1) === 'Lee:none' && states(both, tk2) === 'Sam:none', both.j);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n5. Everything that read the history before reads the same');
  var isNew = function (l) { return l.kind === 'armed' || l.kind === 'reached' || l.kind === 'tapped'; };
  var db7 = makeDb(); db7.tables.hub_push_subscriptions.push(leeAndroid.row); sent.length = 0;
  await SRV.ringPeople(db7, [LEE], alert, ENV, { actorId: DANA }); var tok7 = gotBy(leeAndroid).r;
  await R.recordReceipt(db7, tok7, 'reached', ENV, db7.clock); await R.recordReceipt(db7, tok7, 'tapped', ENV, db7.clock);
  var with7 = await SRV.myAlerts(db7, LEE, db7.clock + MIN);
  var kept = db7.log.slice(); db7.log.length = 0; kept.filter(function (l) { return !isNew(l); }).forEach(function (l) { db7.log.push(l); });
  var without7 = await SRV.myAlerts(db7, LEE, db7.clock + MIN);
  check('my own alerts: the same list with and without the phone\'s reports, and a tap does not complete it', kept.length === 5 && j(with7) === j(without7) && with7.list.length === 1 && with7.list[0].done_at === null && with7.list[0].opened_at === null, with7);
  db7.log.length = 0; kept.forEach(function (l) { db7.log.push(l); });
  var ringLine = kept.filter(function (l) { return l.kind === 'rang'; })[0];
  check('a phone\'s report cannot be "opened" by anybody as if it were an alert', (await SRV.markAlertOpened(db7, LEE, kept.filter(function (l) { return l.kind === 'reached'; })[0] ? db7.log.filter(function (l) { return l.kind === 'reached'; })[0].id : 0)).why === 'not_yours');
  var watch = rd('src/lib/alert-watch-server.js'); var watchKinds = (watch.match(/\.(?:eq|in)\('kind', [^)]+\)/g) || []);
  check('the job that passes an alert on after 2 hours asks only for "rang" and "opened"', watchKinds.length > 0 && watchKinds.every(function (x) { return !/armed|reached|tapped|sent/.test(x); }), watchKinds);
  check('and a tap alone does not stop it', typeof AR.toPassOn === 'function' && !/tapped|reached/.test(rd('src/lib/alert-rules.js')));
  var readers = ['src/lib/all-messages.js', 'src/lib/all-messages-server.js', 'src/lib/chats-server.js', 'src/lib/own-alerts-server.js', 'src/lib/alert-watch-server.js', 'src/lib/phone-alerts-server.js'];
  var loose = readers.filter(function (f) { var t = rd(f); return t.split('from(ALERT_LOG).select(').slice(1).some(function (p) { var stmt = p.substring(0, 420).split(';')[0]; return !/'kind'/.test(stmt) && !/\.eq\('id'/.test(stmt); }); });
  check('every place that reads the history asks for its kinds by name (a new kind cannot slip in)', loose.length === 0, loose);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n6. The phone (the REAL alerts program, public/sw.js, in a pretend phone)');
  var swText = rd('public/sw.js');
  function phone(o) {
    o = o || {}; var h = {}; var log = []; var waits = [];
    var self = { addEventListener: function (n, f) { h[n] = f; }, skipWaiting: function () {}, location: { origin: 'https://hub.ktcus.com' },
      clients: { claim: function () { return Promise.resolve(); }, matchAll: function () { return Promise.resolve(o.windows || []); }, openWindow: function (u) { log.push('open ' + u); return Promise.resolve(); } },
      registration: { showNotification: function (t, opt) { log.push('show ' + t); self.shown = opt; return Promise.resolve(); } } };
    var box = { self: self, URL: URL, setTimeout: setTimeout };
    if (o.fetch !== 'none') { box.fetch = function (u, init) { log.push('tell ' + JSON.parse(init.body).k); self.told = (self.told || []).concat([{ url: u, init: init }]); if (o.fetch === 'throw') { throw new Error('x'); } return o.fetch === 'fail' ? Promise.reject(new Error('offline')) : Promise.resolve({ status: 204 }); }; }
    vm.runInNewContext(swText, box);
    var fire = async function (n, ev) { ev.waitUntil = function (p) { waits.push(p); }; h[n](ev); var ended = await Promise.allSettled(waits); return ended.every(function (x) { return x.status === 'fulfilled'; }); };
    return { log: log, self: self, waits: waits, push: function (d) { return fire('push', { data: { json: function () { return d; } } }); }, tap: function (data) { return fire('notificationclick', { notification: { close: function () { log.push('close'); }, data: data } }); } };
  }
  var ph = phone(); await ph.push(pA);
  check('the alert is shown first, then the phone reports it', ph.log.join() === 'show ' + pA.title + ',tell reached', ph.log);
  var told = ph.self.told[0];
  check('the report is the token and one word: no sign-in, no cookies, nothing about the person or the alert', told.url === '/api/phone-receipt' && told.init.method === 'POST' && told.init.credentials === 'omit' && told.init.keepalive === true && told.init.body === j({ t: pA.r, k: 'reached' }) && Object.keys(told.init.headers).join() === 'Content-Type' && told.init.body.length < 200, told);
  check('the token stays with the alert for the tap', ph.self.shown.data.r === pA.r && ph.self.shown.data.url === alert.url);
  var ph2 = phone(); await ph2.tap(ph.self.shown.data);
  check('a tap: the Hub opens at the ticket, and the phone reports the tap', ph2.log.indexOf('open ' + alert.url) > 0 && ph2.log.indexOf('tell tapped') > 0 && ph2.self.told[0].init.body === j({ t: pA.r, k: 'tapped' }), ph2.log);
  var offline = phone({ fetch: 'fail' }); var okOff = await offline.push(pA); var okOff2 = await offline.tap({ url: alert.url, r: pA.r });
  var thrown = phone({ fetch: 'throw' }); var okThrow = await thrown.push(pA) && await thrown.tap({ url: alert.url, r: pA.r });
  var none = phone({ fetch: 'none' }); var okNone = await none.push(pA) && await none.tap({ url: alert.url, r: pA.r });
  check('no connection, or a browser that cannot send: the alert still shows and the tap still opens', okOff && okOff2 && okThrow && okNone && [offline, thrown, none].every(function (p) { return p.log.indexOf('show ' + pA.title) === 0 && p.log.indexOf('open ' + alert.url) > 0; }), [offline.log, thrown.log, none.log]);
  var old = phone(); await old.push(alert); await old.tap({ url: alert.url }); await old.tap(undefined);
  check('an alert without a token: exactly as before, nothing is sent', !old.self.told && old.waits.length === 3 && old.log[0] === 'show ' + alert.title);
  var odd2 = phone(); await odd2.push(Object.assign({}, alert, { r: 'x"}' })); await odd2.push(Object.assign({}, alert, { r: { a: 1 } }));
  check('something that is not a token is not passed on', !odd2.self.told && odd2.self.shown.data.r === '');

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n7. The screens');
  var html = function (el) { return RDS.renderToStaticMarkup(el); };
  var list = [{ id: SAM, name: 'Sam', t: one(r3) }, { id: LEE, name: 'Lee', t: one(ip) }, { id: KIM, name: 'Kim', t: { state: 'none', at: iso(T0) } }];
  var strip = html(React.createElement(SCREEN.TickStrip, { list: list, fmtWhen: when, ar: true }));
  check('one line per person: the solid block, the name, the time', (strip.match(/data-ticks="block"/g) || []).length === 3 && strip.replace(/<[^>]+>/g, '').indexOf('Opened اتفتح') > 0 && strip.indexOf('Sam · at ') > 0 && strip.indexOf('no phone with alerts on') > 0);
  check('nobody was alerted by this person: nothing is drawn at all', html(React.createElement(SCREEN.TickStrip, { list: [] })) === '' && html(React.createElement(SCREEN.default, { about: tk })) === '');
  check('black letters on solid blocks, square corners, light words on true black', strip.indexOf('background:#000000') > 0 && !/border-radius:(?!2px)/.test(strip) && (strip.match(/background:#(3ddc97|6fb1ff|aab4c0|ffb020);color:#000000/g) || []).length === 3);
  var ACKS = [{ announcement_id: MSG, user_id: LEE, acked_at: iso(T0) }];
  var MSGS = [{ id: MSG, title: 'Count the yard', priority: 'info', active: true, target_user: null, posted_by: DANA, created_at: iso(T0) }];
  var rows = TM.teamMessageBoardRows(MSGS, ACKS, USERS);
  check('the message list knows who it still waits for, by id; the names it showed are the same', rows[0].waitingPeople.map(function (p) { return p.name; }).join() === rows[0].waiting.join() && rows[0].waiting.join() === 'Boss,Sam,Kim,Pat');
  var phones = {}; phones[ms] = [{ id: SAM, name: 'x', t: one(r1) }, { id: LEE, name: 'x', t: one(r1) }, { id: KIM, name: 'x', t: { state: 'none' } }];
  var bh = html(React.createElement(BOARD.TeamMessageBoardPanel, { rows: rows, fmtWhen: when, phones: phones }));
  check('Team messages: a line for each person who has not acknowledged and was alerted; Lee acknowledged, so no line', (bh.match(/data-ticks="block"/g) || []).length === 2 && bh.indexOf('On the phone') > 0 && bh.indexOf('Kim · no phone with alerts on') > 0 && !/data-ticks="words"[^>]*>Lee/.test(bh) && bh.indexOf('Not acknowledged: Boss, Sam, Kim, Pat') > 0);
  var bh0 = html(React.createElement(BOARD.TeamMessageBoardPanel, { rows: rows, fmtWhen: when }));
  check('without ticks the list is as before', bh0.indexOf('data-ticks') < 0 && bh0.indexOf('data-team-board="phones"') < 0 && bh0.indexOf('Acknowledged: Lee') > 0);
  check('only messages that still wait on somebody are asked about', BOARD.phoneSubjects([{ id: MSG, state: 'waiting' }, { id: MSG2, state: 'done' }, { id: 'z', state: 'archived' }]).join() === ms);

  // how often the screen asks: the REAL hook, with a pretend clock
  function runHook(answers, o) {
    o = o || {}; var code = sucrase.transform(rd('src/components/AlertTicks.jsx'), { transforms: ['imports', 'jsx'] }).code;
    var asked = []; var timers = []; var heard = {}; var state; var doc = { visibilityState: o.hidden ? 'hidden' : 'visible' }; var stop = null;
    var hooks = Object.assign({}, React, { useState: function (v) { state = v; return [v, function (x) { state = x; }]; }, useRef: function (v) { return { current: v }; }, useEffect: function (f) { stop = f(); } });
    var ex = {};
    vm.runInNewContext(code, { exports: ex, document: doc, window: { addEventListener: function (n, f) { heard[n] = f; }, removeEventListener: function (n) { delete heard[n]; } },
      setTimeout: function (f, ms) { timers.push({ f: f, ms: ms }); return timers.length; }, clearTimeout: function (n) { if (timers[n - 1]) { timers[n - 1].off = true; } }, Object: Object, JSON: JSON, Array: Array,
      require: function (d) { return d === 'react' ? hooks : d === '../lib/alert-ticks' ? T : { hubFetch: function (u, init) { asked.push(JSON.parse(init.body)); var a = answers.length > 1 ? answers.shift() : answers[0]; return a === 'fail' ? Promise.reject(new Error('x')) : Promise.resolve({ json: function () { return Promise.resolve(a); } }); } }; } });
    ex.useAlertTicks(o.about || [tk]);
    var settle = function () { return new Promise(function (r) { setImmediate(function () { setImmediate(r); }); }); };
    return { asked: asked, heard: heard, doc: doc, state: function () { return state; }, stop: function () { stop && stop(); }, settle: settle,
      next: async function () { var t = timers.filter(function (x) { return !x.off && !x.done; })[0]; if (!t) { return 0; } t.done = true; t.f(); await settle(); return t.ms; } };
  }
  var ans = function (t) { var x = {}; if (t) { x[tk] = [{ id: SAM, name: 'Sam', t: t }]; } return { ok: true, ticks: x }; };
  var hk = runHook([ans(null)]); await hk.settle();
  check('somebody who alerted nobody: the Hub is asked once, and not again', hk.asked.length === 1 && j(hk.asked[0]) === j({ action: 'ticks', about: [tk] }) && (await hk.next()) === 0);
  var hk2 = runHook([ans(one(base)), ans(one(r1)), ans(one(r1)), ans(one(r3))]); await hk2.settle();
  var pace = [await hk2.next(), await hk2.next(), await hk2.next(), await hk2.next()];
  check('while an alert is on its way: after 10 seconds, then once a minute, and no more once it was opened', pace.join() === '10000,60000,60000,0' && hk2.asked.length === 4 && hk2.state()[tk][0].t.state === 'opened', [pace, hk2.asked.length]);
  var hk3 = runHook([ans(null), ans(one(base))]); await hk3.settle(); hk3.heard[SCREEN.RANG_EVENT](); await hk3.settle();
  check('I answer the ticket: read again at once', hk3.asked.length === 2 && hk3.state()[tk][0].t.state === 'sent');
  var hk4 = runHook([ans(one(base)), ans(one(r3))]); await hk4.settle(); hk4.doc.visibilityState = 'hidden'; await hk4.next(); await hk4.next();
  check('nobody is looking at the screen: the Hub is not asked', hk4.asked.length === 1);
  hk4.doc.visibilityState = 'visible'; await hk4.next(); check('looked at again: it is', hk4.asked.length === 2);
  var hk5 = runHook([ans(one(base)), 'fail']); await hk5.settle(); await hk5.next();
  check('one reading that fails keeps what was known, and it is tried again', hk5.state()[tk][0].t.state === 'sent' && (await hk5.next()) === 60000);
  hk5.stop(); check('the screen is closed: nothing keeps running', (await hk5.next()) === 0 && !hk5.heard[SCREEN.RANG_EVENT]);
  var hk6 = runHook([ans(null)], { about: [] }); await hk6.settle(); check('nothing to ask about (the closed message list): nothing is asked', hk6.asked.length === 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n8. Where it is plugged in');
  var tickets = rd('src/components/TicketsTab.jsx');
  var gridAt = tickets.indexOf('{/* KEY DETAILS GRID */}'); var stripAt = tickets.indexOf("<AlertTicks key={'ticks-' + sel.id} about={'TKT:' + String(sel.id).toLowerCase()}");
  check('the ticket: the line stands under the box with the assignees', gridAt > 0 && stripAt > gridAt && tickets.slice(gridAt, stripAt).indexOf('Assigned To') > 0 && tickets.split('<AlertTicks').length === 2);
  check('after an alert was sent the ticket asks again', tickets.indexOf('window.dispatchEvent(new Event(RANG_EVENT));') > 0);
  var askBox = rd('src/components/PreloadAskBox.jsx');
  check('the draft: under the questions, for a saved draft only', askBox.indexOf("<AlertTicks about={'ASK:' + Number(orderId)} again={rang} fmtWhen={when}") > askBox.indexOf('{asks.map(ask => <AskEntry') && askBox.indexOf("Number(orderId) > 0 ? ticksWorthShowing(asks, mayAnswer) : ''") > 0);
  var AB = require('../src/components/PreloadAskBox'); var w = AB.ticksWorthShowing; var qa = { id: '7', state: 'waiting', answered_at: null }, qb = { id: '6', state: 'looks_good', answered_at: iso(T0) };
  check('only the newest question counts: the maker while it waits, the owner once it is answered', w([qa, qb], false) === '7:asked' && w([qa, qb], true) === '' && w([qb], true) === '6:answered' && w([qb, qa], false) === '' && w([], true) === '' && w(null, false) === '');
  check('the line says what it is about: the question, or the answer', askBox.indexOf("mayAnswer ? 'Phone alert about your answer' : 'Phone alert about this question'") > 0);
  var askSrc = rd('src/app/api/accounting/preload-invoices/ask/route.js');
  var iFn = askSrc.indexOf('async function ring(db, userIds, alert, push, asker) {'); var fnText = askSrc.slice(iFn, askSrc.indexOf('\n}\n', iFn) + 3); var got = [];
  var ringFn = new Function('alertPeople', 'ringPeople', 'rows', 'return ' + fnText)(async function (d, k, ids) { return { people: ids }; }, async function (d, ids, p, env, opts) { got.push([ids.join(), p.kind, opts && opts.actorId]); }, null);
  var bell = { from: function () { return { insert: function () { return Promise.resolve({ error: null }); } }; } };
  await ringFn(bell, [BOSS], {}, { kind: 'preload_ask' }, DANA); await ringFn(bell, [DANA], {}, { kind: 'preload_answer' }, BOSS);
  check('the question goes out in the name of the one who asked, the answer in the name of the one who answered', j(got) === j([[BOSS, 'preload_ask', DANA], [DANA, 'preload_answer', BOSS]]) && /answerPush\(draft, body\.answer\), actor\)/.test(askSrc) && /askPush\(draft, askerName\), actor\)/.test(askSrc), got);
  var door = rd('src/app/api/phone-alerts/route.js');
  check('the question sits after the sign-in, and the person is never taken from the screen', door.indexOf("if (action === 'ticks') {") > door.indexOf('var who = await requireSignedIn(req);') && door.indexOf('ticksAbout(db, { userId: who.userId, authUserId: who.authUserId, role: who.role }, body.about)') > 0);
  // the 200 bytes are counted while reading: a body that says nothing about its length, or lies about it, is put down at once
  var pulled = 0; var endless = new ReadableStream({ pull: function (c) { pulled++; c.enqueue(new Uint8Array(150).fill(32)); } }, { highWaterMark: 0 });
  SERVICE_DB = makeDb(); var big = await RECEIPT.POST(new Request('https://hub.example/api/phone-receipt', { method: 'POST', body: endless, duplex: 'half', headers: { 'content-length': '70' } }));
  check('an endless report is cut off after 200 bytes and never reaches the database', big.status === 204 && pulled <= 3 && SERVICE_DB.calls.length === 0, pulled);
  var recSrc = rd('src/lib/alert-receipts-server.js'); var recRoute = rd('src/app/api/phone-receipt/route.js');
  check('the call without a sign-in: small, answers nothing, tells no log', recRoute.indexOf('console.') < 0 && recRoute.indexOf('Response.json') < 0 && recRoute.indexOf('new Response(null, { status: 204') > 0 && /export var maxDuration = 10;/.test(recRoute) && !/export (async function|var) (GET|PUT|DELETE|PATCH)/.test(recRoute));
  check('server code in the house style, and nothing is ever changed or deleted', [recSrc, recRoute, rd('src/lib/alert-ticks.js')].every(function (s) { return !/\b(const|let)\s/.test(s) && s.indexOf('=>') < 0 && s.indexOf('`') < 0 && s.replace(/createH(ash|mac)\([^\n]*?\)\.update\(/g, '').indexOf('.update(') < 0 && s.indexOf('.delete(') < 0; }));
  check('the screens never say that somebody else can read or see this', !/(owner|admin)[^\n]{0,40}(can read|can see|sees)/i.test(bh + strip) && !/(owner|admin)[^\n]{0,40}(can read|can see|sees)/i.test(T.tickLine.toString() + T.tickBlock.toString()));
  var news = rd('src/components/WhatsNewWidget.jsx'); var at = news.indexOf("{ version: 'v55.83-AJA'"); var entry = news.slice(at, news.indexOf('\n  ] },', at));
  check('What\'s New: one entry, in English and Arabic', at > 0 && news.split("version: 'v55.83-AJA'").length === 2 && /[؀-ۿ]/.test(entry) && /iPhone/.test(entry), entry.slice(0, 200));
  check('no staff line in What\'s New says that the owner sees more', !/(owner|admin|Max)[^']{0,60}(sees|can read|can see)/i.test(entry.split('superAdminOnly')[0]));
  check('the page names the newest build (this one, or a later one)', /\{\/\* v55\.83-(AJ[A-Z]|A[K-Z][A-Z])[0-9.]* — newest build/.test(rd('src/app/page.jsx')));
  check('this test is in the runner list', rd('scripts/run-accounting-bank-regression.js').indexOf("'test-ticks-for-the-sender.js'") > 0);

  finished = true; process.exitCode = fail ? 1 : 0;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
})().catch(function (e) { console.log('  ✗ the test stopped: ' + (e && e.stack || e)); });
