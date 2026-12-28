// Every pop-up about a conversation says what the conversation is about — v55.83-ALH.
// Max 27 Dec 2026: "When the pop-ups come up that show you that somebody responded, it should have the topic of the conversation. Okay, what
// conversation we're talking about, because it just says open something up. I don't know what we're talking about. The topic should be there."
// PROVES (the REAL server code with a pretend database, pretend phones that open what they really get, the REAL alerts program public/sw.js, and
// the REAL boxes drawn to text; no network, no live data; invented people):
//   1. a new message, a reply to a team message, an agreement asked and answered, a message without an answer for 48 hours: the subject is
//      the first line on an Android phone or a computer, and on an iPhone;
//   2. only the subject: not what was written, no title of an agreement, and not the customer or vendor the Hub itself put into a subject;
//   3. no subject: who is in the conversation, never an empty label; could not be read: the alert goes as before; long and Arabic subjects;
//   4. alerts written down before this: the subject is looked up, only for a person who is in that conversation;
//   5. the boxes and the list inside the Hub: the subject stands before the button;
//   6. who is alerted, when it rings and what completes an alert is as before.
//   node __tests__/test-message-topic.js
var fs = require('fs'); var path = require('path'); var crypto = require('crypto'); var vm = require('vm');
require('sucrase/register');
var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false; process.exitCode = 1;
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }

var CH = require('../src/lib/chats'); var CS = require('../src/lib/chats-server'); var AS = require('../src/lib/agreements-server');
var PA = require('../src/lib/phone-alerts'); var SRV = require('../src/lib/phone-alerts-server'); var AL = require('../src/lib/answer-late-server');
var AP = require('../src/lib/alert-point'); var RU = require('../src/lib/alert-rules'); var WP = require('../src/lib/web-push-lite');
var OM = require('../src/lib/order-message'); var BM = require('../src/lib/bill-message');
var React = global.React = require('react'); var RDS = require('react-dom/server');
var BOX = require('../src/components/PhoneAlerts'); var HC = require('../src/components/HubChats'); var HA = require('../src/components/HubAgreements');

function uid(c) { return c.repeat(8) + '-' + c.repeat(4) + '-4' + c.repeat(3) + '-8' + c.repeat(3) + '-' + c.repeat(12); }
var DANA = uid('a'), SAM = uid('b'), LEE = uid('c'), KIM = uid('d'), BOSS = uid('f'), REX = uid('e');
var C1 = uid('1'), C2 = uid('2'), C3 = uid('3'), A1 = uid('7'), M1 = uid('9');
var NAMES = {}; NAMES[DANA] = 'Dana'; NAMES[SAM] = 'Sam'; NAMES[LEE] = 'Lee'; NAMES[KIM] = 'Kim'; NAMES[BOSS] = 'Boss'; NAMES[REX] = 'Rex';
function nameOf(id) { return NAMES[String(id).toLowerCase()] || ''; }
var ARABIC = '\u0623\u0633\u0639\u0627\u0631 \u0627\u0644\u062d\u0627\u0648\u064a\u0627\u062a (2027)';
var SECRET = 'the truck left at 1:40 with 22 pallets';
var FSI = '\u2068', PDI = '\u2069';

// ── pretend phones: each has its own keys and opens what is really sent to it
function phone(id, user, label, host) {
  var ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys(); var auth = crypto.randomBytes(16);
  return { ecdh: ecdh, raw: auth, row: { id: id, user_id: user, endpoint: 'https://' + host + '/pretend-' + id, p256dh: WP.b64u(ecdh.getPublicKey()), auth: WP.b64u(auth), active: true, device_label: label } };
}
function open(p, body) {
  var buf = Buffer.from(body); var salt = buf.subarray(0, 16); var n = buf[20]; var pub = buf.subarray(21, 21 + n); var locked = buf.subarray(21 + n); var z = Buffer.from([0]);
  var h = function (ikm, s, info, len) { return Buffer.from(crypto.hkdfSync('sha256', ikm, s, info, len)); };
  var ikm = h(p.ecdh.computeSecret(pub), p.raw, Buffer.concat([Buffer.from('WebPush: info'), z, p.ecdh.getPublicKey(), pub]), 32);
  var d = crypto.createDecipheriv('aes-128-gcm', h(ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm'), z]), 16), h(ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: nonce'), z]), 12));
  d.setAuthTag(locked.subarray(locked.length - 16));
  var plain = Buffer.concat([d.update(locked.subarray(0, locked.length - 16)), d.final()]); return plain.subarray(0, plain.length - 1).toString('utf8');
}
var PHONES = { android: phone('p1', SAM, 'Android phone', 'fcm.googleapis.com'), iphone: phone('p2', SAM, 'iPhone', 'web.push.apple.com'), dana: phone('p3', DANA, 'Windows computer', 'wns2-bl2p.notify.windows.com'), lee: phone('p4', LEE, 'Android phone', 'fcm.googleapis.com'), kim: phone('p5', KIM, 'Android phone', 'fcm.googleapis.com') };
var got = [];
global.fetch = function (url, o) {
  var p = Object.keys(PHONES).map(function (k) { return PHONES[k]; }).filter(function (x) { return x.row.endpoint === String(url); })[0];
  got.push({ to: p.row.id, text: open(p, o.body) });
  return Promise.resolve({ ok: true, status: 201, text: async function () { return ''; } });
};
// what the REAL alerts program shows for it
function shows(text) {
  var on = {}; var out = null;
  var self = { addEventListener: function (n, f) { on[n] = f; }, skipWaiting: function () {}, location: { origin: 'https://hub.ktcus.com' }, clients: {}, registration: { showNotification: function (t, o) { out = { title: t, body: o.body, tag: o.tag }; return Promise.resolve(); } } };
  vm.runInNewContext(rd('public/sw.js'), { self: self, URL: URL, Response: Response, setTimeout: setTimeout });
  on.push({ data: { json: function () { return JSON.parse(text); } }, waitUntil: function () {} }); return out;
}
function to(id) { return got.filter(function (g) { return g.to === id; }).map(function (g) { return g.text; }); }

// ── a pretend database: the real chain, awaited
function makeDb(subject, people) {
  var db = { broken: '', asked: [], n: 100, now: Date.parse('2026-12-30T15:00:00Z'), t: { hub_chats: [], hub_chat_members: [], hub_chat_lines: [], hub_loop_events: [], hub_push_subscriptions: Object.keys(PHONES).map(function (k) { return PHONES[k].row; }),
    users: [[DANA, 'team', KIM], [SAM, 'team', KIM], [LEE, 'team', BOSS], [KIM, 'admin', BOSS], [BOSS, 'super_admin', null], [REX, 'team', BOSS]].map(function (u) { return { id: u[0], name: NAMES[u[0]], active: true, role: u[1], reports_to: u[2] }; }),
    announcements: [], hub_agreements: [], hub_agreement_answers: [], hub_alert_marks: [], announcement_acks: [] } };
  db.rpc = async function (name) { return name === 'hub_messages_version' ? { data: 1, error: null } : { data: [], error: null }; };
  db.from = function (table) {
    var q = { op: 'select', f: [], lim: 1e6, ord: null, a: 0, b: 1e6, cols: '' }; var api = {};
    var num = function (v) { return typeof v === 'number' ? v : /^\d+$/.test(String(v)) ? Number(v) : String(v); };
    var run = function () {
      if (q.op === 'select') { db.asked.push(table + ': ' + q.cols); }
      if (db.broken && (table + ': ' + q.cols).indexOf(db.broken) === 0) { return { data: null, error: { message: 'pretend fault' } }; }
      var rows = db.t[table] || []; var hit = rows.filter(function (r) { return q.f.every(function (f) { return f(r); }); });
      if (q.op === 'insert' || q.op === 'upsert') {
        var made = (Array.isArray(q.p) ? q.p : [q.p]).map(function (p) { return Object.assign(table === 'hub_chats' ? { id: C3, started_at: new Date(db.now).toISOString(), closed_at: null, last_line_id: 0, last_line_at: new Date(db.now).toISOString(), subject: null } : { id: ++db.n, at: new Date(db.now += 1000).toISOString() }, p); });
        if (table === 'hub_chat_members') { made = made.filter(function (m) { return !rows.some(function (r) { return r.chat_id === m.chat_id && r.person_id === m.person_id; }); }).map(function (m) { return Object.assign({ read_line_id: 0, rang_line_id: 0, rang_ok: false }, m); }); }
        made.forEach(function (p) { rows.push(p); }); return { data: made, error: null };
      }
      if (q.op === 'update') { hit.forEach(function (r) { Object.assign(r, q.p); }); return { data: hit, error: null }; }
      if (q.ord) { hit = hit.slice().sort(function (a, b) { var x = num(a[q.ord[0]]), y = num(b[q.ord[0]]); return (x < y ? -1 : x > y ? 1 : 0) * (q.ord[1] ? 1 : -1); }); }
      return { data: hit.slice(q.a, q.b + 1).slice(0, q.lim).map(function (r) { return Object.assign({}, r); }), error: null };
    };
    var w = function (fn) { return function (a, b) { q.f.push(fn(a, b)); return api; }; };
    Object.assign(api, { select: function (c) { q.cols = c || ''; return api; }, insert: function (p) { q.op = 'insert'; q.p = p; return api; }, upsert: function (p) { q.op = 'upsert'; q.p = p; return api; }, update: function (p) { q.op = 'update'; q.p = p; return api; },
      eq: w(function (k, v) { return function (r) { return String(r[k]) === String(v); }; }), neq: w(function (k, v) { return function (r) { return String(r[k]) !== String(v); }; }), is: w(function (k, v) { return function (r) { return (r[k] === undefined ? null : r[k]) === v; }; }),
      not: function () { return api; }, contains: w(function (k, v) { return function (r) { return v.every(function (x) { return (r[k] || []).indexOf(x) >= 0; }); }; }), in: w(function (k, v) { return function (r) { return v.map(String).indexOf(String(r[k])) >= 0; }; }), like: w(function (k, v) { return function (r) { return String(r[k]).indexOf(v.replace(/%$/, '')) === 0; }; }),
      gt: w(function (k, v) { return function (r) { return num(r[k]) > num(v); }; }), gte: w(function (k, v) { return function (r) { return num(r[k]) >= num(v); }; }), lt: w(function (k, v) { return function (r) { return num(r[k]) < num(v); }; }), lte: w(function (k, v) { return function (r) { return num(r[k]) <= num(v); }; }),
      or: function () { return api; }, order: function (k, o) { q.ord = q.ord || [k, !!(o && o.ascending)]; return api; }, limit: function (n) { q.lim = n; return api; }, range: function (a, b) { q.a = a; q.b = b; return api; }, then: function (a, b) { return Promise.resolve().then(run).then(a, b); } });
    return api;
  };
  db.chat = function (id, who, sub) { db.t.hub_chats.push({ id: id, started_by: who[0], people: who, people_key: 'k' + id, about_message: null, subject: sub, closed_at: null, closed_by: null, last_line_id: 0, started_at: '2026-12-20T10:00:00Z', last_line_at: new Date(db.now).toISOString() });
    who.forEach(function (p) { db.t.hub_chat_members.push({ chat_id: id, person_id: p, read_line_id: 0, read_at: null, seen_at: null, rang_line_id: 0, rang_ok: false, rang_at: null }); }); };
  if (people) { db.chat(C1, people, subject); }
  db.rang = function (person) { return db.t.hub_loop_events.filter(function (e) { return e.kind === 'rang' && e.person_id === person; }); };
  return db;
}
var kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
var ENV = { HUB_PUSH_PRIVATE_KEY: kp.d, HUB_PUSH_PUBLIC_KEY: WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(kp.x), WP.fromB64u(kp.y)])) };
var K = 0; function key() { return 'send-key-000000000' + (++K); }
async function say(db, f) { got = []; return CS.sayInChat(db, DANA, C1, SECRET, ENV, db.now, Object.assign({ key: key() }, f)); }
var html = function (type, props) { return RDS.renderToStaticMarkup(React.createElement(type, props)); };
var words = function (h) { return h.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'); };
var noop = function () {};

(async function () {
  console.log('\n1. The subject is the first line, on every kind of device');
  var db = makeDb('Container prices', [DANA, SAM]); var r = await say(db);
  var a = shows(to('p1')[0]); var i = JSON.parse(to('p2')[0]).notification;
  check('a new message: Android and computers', r.ok && a.title === 'KTC Hub · message from Dana' && a.body === 'Subject: Container prices\nOpen it to read it and answer.', a);
  check('a new message: an iPhone, which shows it by itself, says the same', i.title === a.title && i.body === a.body && /\/\?chat=/.test(i.navigate), i);
  var h = db.rang(SAM)[0].data;
  check('written down for the Hub: the subject apart, the words without it, and what the phone showed', h.topic === 'Container prices' && h.body === 'Open it to read it and answer.' && h.push === a.body, h);
  db = makeDb(); db.t.announcements.push({ id: M1, title: 'New price list', body: SECRET, posted_by: SAM, target_user: null, active: true }); got = [];
  r = await CS.replyToMessage(db, DANA, M1, SECRET, ENV, db.now, key()); a = to('p1')[0] && shows(to('p1')[0]);
  check('a reply to a team message: its title is the subject', r.ok && a && a.title === 'KTC Hub · Dana replied to your message' && /^Subject: New price list\nOpen it to read it and answer\.$/.test(a.body), a);
  db = makeDb('Container prices', [DANA, SAM, LEE]); r = await say(db, { agreement: A1, asked: [SAM] }); a = shows(to('p1')[0]); var l = shows(to('p4')[0]);
  check('an agreement is asked: the person asked, and the others in the conversation', a.title === 'KTC Hub · Dana asks you to agree' && l.title === 'KTC Hub · message from Dana (group)' && [a, l].every(function (x) { return /^Subject: Container prices\n/.test(x.body); }), [a, l]);
  var agree = function (d) { d.t.hub_agreements.push({ id: A1, number: 14, chat_id: C1, made_by: DANA, send_key: key(), people: [SAM], subject: 'Private title', words: SECRET, belongs_to: null }); d.t.hub_chat_lines.push({ id: 50, chat_id: C1, person_id: DANA, kind: 'text', body: 'x', agreement_id: A1, at: new Date(d.now).toISOString() }); };
  db = makeDb('Container prices', [DANA, SAM]); agree(db); got = []; await AS.answerAgreement(db, SAM, A1, 'not_agreed', SECRET, ENV); a = to('p3')[0] && shows(to('p3')[0]);
  check('an agreement is answered: the one who asked', a && a.title === 'KTC Hub · Sam did not agree to agreement 14' && a.body === 'Subject: Container prices\nOpen it to see it.', a);
  db = makeDb('Container prices', [DANA, SAM]); agree(db); db.broken = 'hub_chats: id, subject, people'; got = []; await AS.answerAgreement(db, SAM, A1, 'agreed', '', ENV); a = to('p3')[0] && shows(to('p3')[0]);
  check('the subject could not be read just then: the alert goes all the same, as before', a && a.title === 'KTC Hub · everybody agreed to agreement 14' && a.body === 'Open it to see it.', a);
  // 48 hours
  var late = async function (d, people) { d.t.hub_chat_lines.push({ id: 60, chat_id: C1, person_id: BOSS, kind: 'text', at: '2026-12-28T15:00:00Z', agreement_id: null, body: SECRET });
    if (people) { d.t.hub_loop_events.push({ id: 61, kind: 'chat_acked', subject: 'CHAT:' + C1, person_id: KIM, at: '2026-12-28T15:30:00Z', line: '60' }); }
    got = []; var out = []; await AL.answerLate(d, RU.withStarts({}), Date.parse('2026-12-30T15:05:00Z'), async function (m, who, push) { out.push({ m: m, who: who, push: push }); await SRV.ringPeople(d, who, push, ENV, {}); return true; }, function () { return false; }); return out; };
  db = makeDb('Container prices', [BOSS, SAM]); var L = await late(db); a = to('p1')[0] && shows(to('p1')[0]);
  check('nobody answered for 48 hours: the person', L.length === 1 && a && /You did not answer a message for 48 hours$/.test(a.title) && /^Subject: Container prices\nA message from Boss still waits/.test(a.body) && /[\u0600-\u06ff]/.test(a.body), a);
  db = makeDb('Container prices', [BOSS, SAM, KIM]); L = await late(db, true); a = to('p5')[0] && shows(to('p5')[0]);
  check('... and the manager', L.length === 2 && a && /Your team did not answer/.test(a.title) && /^Subject: Container prices\nSam did not answer a message from Boss\./.test(a.body), a);
  db = makeDb('Container prices', [BOSS, SAM]); db.broken = 'hub_chats: id, subject'; L = await late(db); a = to('p1')[0] && shows(to('p1')[0]);
  check('... its subject could not be read: told all the same', L.length === 1 && a && /^A message from Boss still waits/.test(a.body), a);
  db = makeDb('Container prices', [BOSS, SAM]); db.t.hub_chat_lines.push({ id: 60, chat_id: C1, person_id: SAM, kind: 'text', at: '2026-12-30T14:00:00Z', agreement_id: null, body: 'x' }); await AL.answerLate(db, RU.withStarts({}), db.now, noop, function () { return false; });
  check('... nobody has to be told: the subjects are not even read', !db.asked.some(function (x) { return x === 'hub_chats: id, subject'; }), db.asked);

  console.log('\n2. Only the subject');
  db = makeDb('Container prices', [DANA, SAM]); await say(db); var out = to('p1').concat(to('p2')).join('\n');
  check('not one word of what was written leaves the Hub, and neither do the fields for the Hub itself', out.indexOf('truck') < 0 && !('topic' in JSON.parse(to('p1')[0])) && !('inside' in JSON.parse(to('p1')[0])), out);
  db = makeDb('Container prices', [DANA, SAM]); agree(db); got = []; await AS.answerAgreement(db, SAM, A1, 'not_agreed', SECRET, ENV); out = got.map(function (g) { return g.text; }).join('');
  check('nor the title of an agreement, its words or the reason', out.length > 0 && !/Private title|truck/.test(out), out);
  var om = OM.orderMessage({ report: { id: 9301, release_number: '1002-9301', customer: 'Bright Pools' } }).subject; var bm = BM.billMessage({ bill: { id: M1, bill_number: 'B-77', vendor_name: 'Fast Trucks' } }).subject; var bm2 = BM.billMessage({ bill: { id: M1, vendor_name: 'Fast Trucks' } }).subject;
  check('the subjects the Hub fills in from an order and a bill do carry a name from the record', om === 'Order 1002-9301 · Bright Pools' && bm === 'Bill B-77 · Fast Trucks' && bm2 === 'Bill without a number · Fast Trucks', [om, bm, bm2]);
  db = makeDb(om, [DANA, SAM]); await say(db); a = shows(to('p1')[0]);
  check('a phone gets the order without the customer', a.body.split('\n')[0] === 'Subject: Order 1002-9301' && got.map(function (g) { return g.text; }).join('').indexOf('Bright') < 0, a);
  check('... and the bill without the vendor', CH.phoneSubject(bm) === 'Bill B-77' && CH.phoneSubject(bm2) === 'Bill without a number');
  check('... while inside the Hub it stands in full', db.rang(SAM)[0].data.topic === om);
  check('what a person types stays as typed, also with a dot in the middle', CH.phoneSubject('Rent · 2027') === 'Rent · 2027' && CH.phoneSubject('Orders of May · late') === 'Orders of May · late' && CH.phoneSubject('Order 1002-9301 is late') === 'Order 1002-9301 is late');

  console.log('\n3. No subject, long ones, Arabic');
  db = makeDb(null, [DANA, SAM]); await say(db); a = shows(to('p1')[0]);
  check('two people: whose conversation it is', a.body === 'No subject yet. Your conversation with Dana.\nOpen it to read it and answer.', a);
  check('... written down the same way, with no empty subject', !('topic' in db.rang(SAM)[0].data) && db.rang(SAM)[0].data.body === a.body);
  db = makeDb('', [DANA, SAM, LEE]); await say(db); check('a group: who is in it', shows(to('p1')[0]).body.split('\n')[0] === 'No subject yet. Group: Dana, Sam and Lee.', to('p1'));
  check('a big group: three names and how many more; names not known: how many', CH.noSubjectWords('Dana', ['Dana', 'Sam', 'Lee', 'Kim', 'Boss'], 5) === 'No subject yet. Group: Dana, Sam, Lee and 2 more.' && CH.noSubjectWords('Sam', [], 4) === 'No subject yet. A group of 4 people.' && CH.noSubjectWords('', [], 0) === 'No subject yet.');
  check('not known at all (no subject was read): nothing is claimed about it', CH.chatPush(C1, 'Dana', { line: 5 }).body === 'Open it to read it and answer.' && CH.topicLine('Dana', {}) === '' && CH.topicLine('Dana', { subject: null }) === '');
  var never = [undefined, null, '', '   ', '\u202e', 'x'].map(function (s) { return CH.chatPush(C1, 'Dana', { subject: s, count: 2 }).body; });
  check('never an empty label', never.every(function (b) { return !/Subject:\s*(\n|$)/.test(b); }), never);
  var long = new Array(12).join('container prices '); var cut = CH.shownSubject(long);
  check('a very long one is cut after a whole word, with three dots', Array.from(cut).length <= 80 && /(container|prices)…$/.test(cut), cut);
  check('... also without a single space, and a face is never cut in half', Array.from(CH.shownSubject(new Array(200).join('x'))).length === 80 && CH.shownSubject(new Array(200).join('😀')).indexOf('\ufffd') < 0 && Array.from(CH.shownSubject(new Array(200).join('😀'))).every(function (c) { return c === '😀' || c === '…'; }));
  check('a subject of the full 80 letters stays whole', CH.shownSubject(new Array(81).join('x')) === new Array(81).join('x'));
  db = makeDb(ARABIC, [DANA, SAM]); await say(db); a = shows(to('p1')[0]);
  check('an Arabic subject keeps its own direction inside the English line, brackets included', a.body === 'Subject: ' + FSI + ARABIC + PDI + '\nOpen it to read it and answer.', a);
  check('an English one carries no hidden marks, and marks a person pasted are taken out', !/[\u200e-\u206f]/.test(CH.topicLine('Dana', { subject: 'Rent' })) && CH.shownSubject('ab\u202ecd\u2066') === 'abcd');
  check('two lines typed as one subject become one line', CH.topicLine('Dana', { subject: 'Rent\n2027' }) === 'Subject: Rent 2027');
  check('the phone program and the Hub cut at the same number, and the longest alert fits', new RegExp('d\\.body \\|\\| \'Open the Hub\\.\'\\)\\.substring\\(0, ' + PA.ALERT_BODY_MAX + '\\)').test(rd('public/sw.js')) && CH.chatPush(C1, 'Dana', { subject: '', names: [new Array(90).join('W'), new Array(90).join('W'), new Array(90).join('W')], count: 31 }).body.length < PA.ALERT_BODY_MAX);

  console.log('\n4. Alerts written down before this');
  var old = function (d, who, x) { d.t.hub_loop_events.push(Object.assign({ id: ++d.n, subject: 'CHAT:' + C1, kind: 'rang', person_id: who, at: new Date(d.now).toISOString() }, x, { data: Object.assign({ what: 'chat_line', title: 'KTC Hub · message from Dana', body: 'Open it to read it and answer.', url: '/?chat=' + C1, line: 90, devices: 1, delivered: 1, on: ['iPhone'] }, x && x.data) })); };
  db = makeDb('Container prices', [DANA, SAM]); old(db, SAM); var m = (await SRV.myAlerts(db, SAM, db.now)).list;
  check('it shows the subject its conversation has now', m.length === 1 && m[0].topic === 'Container prices' && m[0].body === 'Open it to read it and answer.' && !m[0].done_at, m);
  old(db, SAM, { subject: 'ANSW:' + C1 + ':60', data: { what: 'answer_late', body: 'A message from Dana still waits for your answer.' } }); db.asked = []; m = (await SRV.myAlerts(db, SAM, db.now)).list;
  check('the 48-hour one too, with one reading for all of them', m.length === 2 && m.every(function (x) { return x.topic === 'Container prices'; }) && db.asked.filter(function (x) { return x === 'hub_chats: id, subject, people'; }).length === 1, db.asked);
  old(db, REX); m = (await SRV.myAlerts(db, REX, db.now)).list; check('never for somebody who is not in that conversation', m.length === 1 && !m[0].topic, m);
  db.broken = 'hub_chats: id, subject, people'; m = (await SRV.myAlerts(db, SAM, db.now)); check('it cannot be read: the alerts are there all the same, as before', m.ok && m.list.length === 2 && !m.list[0].topic, m);
  db = makeDb('Rent 2027', [DANA, SAM]); old(db, SAM, { data: { body: 'No subject yet. Your conversation with Dana.\nOpen it to read it and answer.' } }); m = (await SRV.myAlerts(db, SAM, db.now)).list;
  check('it had none then and has one now: the subject, and no longer "No subject yet"', m[0].topic === 'Rent 2027' && m[0].body === 'Open it to read it and answer.', m);
  db = makeDb('Container prices', [DANA, SAM]); await say(db); db.asked = []; m = (await SRV.myAlerts(db, SAM, db.now)).list;
  check('an alert that has its subject costs no extra reading', m[0].topic === 'Container prices' && !db.asked.some(function (x) { return /^hub_chats:/.test(x); }), db.asked);
  db.t.hub_chat_members.forEach(function (x) { x.read_line_id = 999; }); m = (await SRV.myAlerts(db, SAM, db.now)).list; check('and it is completed as before, when the person has read that far', !!m[0].done_at && m[0].done_how === PA.ALERT_DONE.read && m[0].topic === 'Container prices', m);

  console.log('\n5. Inside the Hub');
  var alert = function (x) { return Object.assign({ id: 5, subject: 'CHAT:' + C1, what: 'chat_line', title: 'KTC Hub · message from Dana', body: 'Open it to read it and answer.', url: '/?chat=' + C1, at: '2026-12-30T15:00:00Z', times: 1, devices: 1, delivered: 1, on: ['iPhone'] }, x); };
  var before = function (h9, first, then) { var x = h9.indexOf(first), y = h9.indexOf(then); return x >= 0 && y > x; };
  var card = function (x) { return html(BOX.AlertPopupCard, { alert: alert(x), count: 1, armed: true, fmtWhen: function () { return 'today'; }, onOpen: noop, onLater: noop }); };
  var c = card({ topic: 'Container prices' }); check('the alert box: the subject under who wrote, before the button and before what to do', before(c, 'message from Dana', 'data-phone-alerts="pop-topic"') && before(c, 'Container prices', 'What to do') && before(c, 'Container prices', 'Open it<'), words(c));
  c = card({ topic: 'Container prices' }); check('... what to do stays as it was', /What to do\|Read it and answer\./.test(words(c)), words(c));
  c = card({ body: 'No subject yet. Your conversation with Dana.\nOpen it to read it and answer.' }); check('... without a subject: who it is with, and still what to do', !/pop-topic/.test(c) && /No subject yet\. Your conversation with Dana\.\|What to do\|Read it and answer\./.test(words(c)), words(c));
  c = card({ topic: ARABIC }); check('... Arabic in its own direction', c.indexOf('SUBJECT: <bdi>' + ARABIC + '</bdi>') > 0);
  c = card({ topic: '<b>x</b>' }); check('... what a person typed is shown as text', c.indexOf('&lt;b&gt;x&lt;/b&gt;') > 0);
  c = html(BOX.PhoneAlertsList, { list: [alert({ topic: 'Container prices' })], view: 'waiting', fmtWhen: function () { return 'today'; }, onOpen: noop }); check('the list on Home', before(c, 'message from Dana', 'Container prices') && before(c, 'Container prices', 'OPEN'), words(c));
  c = html(BOX.PhoneAlertsList, { list: [alert({ what: 'preload_answer', subject: 'ASK:5', url: '/?ask=5' })], view: 'waiting', fmtWhen: function () { return 'today'; }, onOpen: noop }); check('... an alert about something else has no such line', c.length > 0 && !/SUBJECT|feed-topic/.test(c));
  var box = function (f, behind) { return html(HC.MessageBoxesView, { front: Object.assign({ id: 5, chat: C1, from: DANA, at: '2026-12-30T15:00:00Z', start: 'Hello', cut: false, group: false, problem: '', subject: 'Container prices', people: [DANA, SAM] }, f), behind: behind || [], waiting: 1, nameOf: nameOf, fmtWhen: function () { return 'today'; }, armed: true, onOpen: noop, onAck: noop, onLater: noop, onFront: noop }); };
  c = box(); check('the box of a message: the subject before the words and the buttons', before(c, 'SUBJECT: <bdi>Container prices</bdi>', 'Hello') && before(c, 'Hello', 'Open and reply'), words(c));
  c = box({ problem: 'mine' }); check('... a problem message: the problem and the subject', before(c, 'You are responsible', 'Container prices') && before(c, 'Container prices', 'Hello'));
  c = box({ subject: '' }); check('... without one: whose conversation', /No subject yet\. Your conversation with Dana\./.test(c) && !/SUBJECT/.test(c), words(c));
  c = box({ subject: '', group: true, people: [DANA, SAM, LEE] }); check('... or who is in the group', /No subject yet\. Group: Dana, Sam and Lee\./.test(c));
  c = box({ subject: '', people: undefined }); check('... the people were not sent (a page and a Hub of two versions for a minute): no line, and it still works', !/box-subject/.test(c) && /Hello/.test(c));
  c = box({}, [{ id: 4, chat: C2, from: LEE, at: null, subject: 'Rent 2027' }, { id: 3, chat: C3, from: KIM, at: null, subject: '' }]); check('the ones that wait behind it say their subject in their bar, and one without a subject says who', c.indexOf('From Lee · <bdi>Rent 2027</bdi>') > 0 && c.indexOf('Message from Kim</span>') > 0, words(c));
  check('... on a phone the time makes room for it: a second line that is not shown', (c.match(/height:40px;[^"]*flex-wrap:wrap;overflow:hidden/g) || c.match(/line-height:40px;flex-wrap:wrap;overflow:hidden/g) || []).length === 2, c.match(/data-hub-chats="box-to-front"[^>]*/));
  var ask = { id: A1, number: 14, chat: C1, by: DANA, at: null, subject: 'Price from January', words: 'It is so.', belongs: '', people: [SAM], names: {}, attached: { files: [], links: [], invoices: [] } };
  c = html(HA.AgreementBox, { ask: ask, about: 'Container prices', waiting: 1, me: SAM, nameOf: nameOf, call: noop, onDone: noop, onLater: noop, onAskFirst: noop }); check('the box that asks for an agreement: the conversation it belongs to, then the agreement', before(c, 'SUBJECT: <bdi>Container prices</bdi>', 'Price from January') && before(c, 'Price from January', 'I agree'), words(c));
  c = html(HA.AgreementEnded, { ask: Object.assign({ ended: 'agreed' }, ask), about: 'Container prices', nameOf: nameOf, call: noop, onDone: noop, onRead: noop }); check('... and the box that says how it ended', before(c, 'Container prices', 'Price from January'));
  c = html(HA.AgreementBox, { ask: ask, about: '', waiting: 1, me: SAM, nameOf: nameOf, call: noop, onDone: noop, onLater: noop, onAskFirst: noop }); check('... no subject: the title of the agreement alone, no empty label', !/SUBJECT/.test(c) && /Price from January/.test(c));
  db = makeDb(null, [DANA, SAM]); await say(db); var bx = await CS.myChats(db, SAM, false, db.now); check('the Hub sends the people with each box', bx.boxes && bx.boxes.length === 1 && bx.boxes[0].people.length === 2 && bx.boxes[0].subject === '', bx.boxes);
  var hc = rd('src/components/HubChats.jsx'); check('people are told that the subject is in the phone alert, where they type it and where they write', /note="shows in the phone alert">Subject</.test(hc) && /a phone alert that says who wrote and the subject, not what\./.test(hc));

  console.log('\n6. Nothing else changed');
  var p0 = CH.chatPush(C1, 'Dana', { line: 9 }), p1 = CH.chatPush(C1, 'Dana', { line: 9, subject: 'Rent 2027' });
  check('the name of the alert, its link, its line, its place on the phone and that it is never urgent', ['kind', 'id', 'title', 'tag', 'url', 'line', 'urgent'].every(function (k) { return p0[k] === p1[k]; }) && PA.alertSubject(p0) === PA.alertSubject(p1));
  db = makeDb('Rent 2027', [DANA, SAM]); await say(db); var first = got.length; await say(db); check('a second line before the first is read does not ring again', first === 2 && got.length === 0);
  check('the words of other alerts are read as before', AP.boxWords({ what: 'wire_sign_1', body: 'It passed its check. Open it to check the bills and sign.' }).how === 'Check the bills and sign.' && AP.boxWords({ what: 'ticket_assigned', body: 'Open it to read it and answer.' }).body === '');
  var news = rd('src/components/WhatsNewWidget.jsx'); var at = news.indexOf('names its subject'); check("What's New says it, in Arabic too, and the runner knows this test", at > 0 && /[\u0600-\u06ff]/.test(news.slice(at, at + 2500)) && rd('scripts/run-accounting-bank-regression.js').indexOf('test-message-topic.js') > 0);

  finished = true; console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.error(e); process.exit(1); });
