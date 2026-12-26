// Alerts on in both places — v55.83-AKN. Max 26 Dec 2026: "Gets alerts and instructions until he has downloaded in both places. And
// reminders to those who have not done in both places", and "Reminder should be in English and Arabic to download these alerts on phone
// and computer".
// PROVES, on the REAL files with a pretend database and pretend devices (no network, no live data, invented people):
//   1. what is missing: the phone, the computer, both; nothing is asked when the Hub does not know;
//   2. the words: English and Arabic, no name and nothing a person typed;
//   3. the morning: once a day from 8 AM Eastern, only the person it is about, not on Sunday, not after noon, until both are on;
//   4. it closes only when a phone AND a computer get alerts; opening it is not enough;
//   5. the screens: the line, the box, the steps for the computer, every door to them;
//   6. deliberate breaks: every wrong version must be caught.
//   node __tests__/test-alerts-both-places.js
const fs = require('fs'), path = require('path'), Module = require('module');
require('sucrase/register');
const ROOT = path.join(__dirname, '..'), rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0, finished = false; process.exitCode = 1;
process.on('exit', () => { if (!finished) console.log('TEST STOPPED BEFORE ITS END'); });
const check = (name, ok, info) => { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } };
const uid = c => c.repeat(8) + '-' + c.repeat(4) + '-4' + c.repeat(3) + '-8' + c.repeat(3) + '-' + c.repeat(12);
const [BOSS, DANA, SAM, LEE, KIM, REX, GONE, PAT] = ['f', 'a', 'b', 'c', 'd', 'e', '9', '7'].map(uid);
const NAMES = { [BOSS]: 'Boss', [DANA]: 'Dana', [SAM]: 'Sam', [LEE]: 'Lee', [KIM]: 'Kim', [REX]: 'Rex', [GONE]: 'Gone', [PAT]: 'Pat' };
const et = (date, clock) => Date.parse(date + 'T' + clock + ':00-05:00');
const ARABIC = /[؀-ۿ]{3,}/;

// Boss: both. Dana: computer only. Sam: phone only. Lee: nothing. Kim: a phone that was switched off + a computer. Rex: outside accountant. Pat: tablet + computer.
const people = () => [[BOSS, 'super_admin'], [DANA, 'team'], [SAM, 'team'], [LEE, 'team'], [KIM, 'team'], [REX, 'accountant'], [PAT, 'team']].map(([id, role]) => ({ id, role, active: true })).concat([{ id: GONE, role: 'team', active: false }]);
const devices = () => [[BOSS, 'iPhone', 1], [BOSS, 'Windows computer', 1], [DANA, 'Windows computer', 1], [SAM, 'Android phone', 1], [KIM, 'iPhone', 0], [KIM, 'Windows computer', 1], [PAT, 'iPad', 1], [PAT, 'Mac', 1]].map(([user_id, device_label, on]) => ({ user_id, device_label, active: !!on }));
function database(o = {}) {
  const t = { users: people(), hub_push_subscriptions: devices(), hub_alert_marks: [], ...o }; const db = { t, broken: '', wrote: 0,
    from(name) { const f = []; const q = { select: () => q, limit: () => q, eq: (k, v) => { f.push(r => r[k] === v); return q; }, in: (k, l) => { f.push(r => l.includes(r[k])); return q; }, order: () => q, like: (k, v) => { f.push(r => String(r[k]).startsWith(v.replace(/%$/, ''))); return q; },
      insert() { db.wrote++; return q; }, update() { db.wrote++; return q; }, delete() { db.wrote++; return q; },
      then(a, b) { return Promise.resolve(db.broken === name ? { data: null, error: { message: 'pretend fault' } } : { data: t[name].filter(r => f.every(x => x(r))), error: null }).then(a, b); } }; return q; } };
  return db;
}
async function rules(m) {
  const bad = []; const ok = (n, v, info) => { if (!v) bad.push(n + (info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 260))); };
  const P = m.lib('phone-alerts'), G = m.lib('get-app'), S = m.lib('setup-reminder-server'), R = m.lib('alert-rules');
  // 1 · what is missing
  const pc = { signedIn: true, serverReady: true, subscribed: true, isIos: false, isAndroid: false, phoneOn: false, computerOn: true };
  const left = o => { const x = G.placesLeft({ ...pc, ...o }); return x ? [x.phone, x.computer, x.here].join() : null; };
  ok('computer on, phone not: the phone is asked for', left() === 'false,true,computer', left());
  ok('phone on, computer not', left({ subscribed: false, computerOn: false, phoneOn: true }) === 'true,false,computer');
  ok('nothing on', left({ subscribed: false, computerOn: false }) === 'false,false,computer');
  ok('both on: nothing is asked', left({ phoneOn: true }) === null && left({ phoneOn: true, computerOn: false }) === null);
  ok('read on the phone: this device is the phone', left({ isIos: true, computerOn: false }) === 'true,false,phone' && left({ isAndroid: true, computerOn: true }) === null && left({ isIos: true, subscribed: false, computerOn: true }) === 'false,true,phone');
  ok('the Hub did not say, signed out, or the owner switched this device off: nothing', left({ serverReady: null }) === null && left({ serverReady: false }) === null && left({ computerOn: null }) === null && left({ phoneOn: undefined }) === null && left({ signedIn: false }) === null && left({ ownerOff: true }) === null && G.placesLeft(null) === null);
  const on = l => { const x = P.placesOn(l); return x.phone + ',' + x.computer; };
  ok('a phone or a tablet is the phone, everything else the computer, and only what is on counts', on(devices().filter(d => d.user_id === BOSS)) === 'true,true' && on(devices().filter(d => d.user_id === KIM)) === 'false,true' && on(devices().filter(d => d.user_id === PAT)) === 'true,true' && on(null) === 'false,false');
  // 2 · the words
  const all = [{}, { computer: true }, { phone: true }].map(P.setupPush);
  ok('three messages: both, the phone, the computer', /· Your phone and your computer do not/.test(all[0].title) && /· Your phone does not/.test(all[1].title) && /· Your computer does not/.test(all[2].title), all.map(x => x.title));
  ok('each in English and in Arabic, and it says download', all.every(x => ARABIC.test(x.body) && /[A-Z][a-z]+ /.test(x.body)) && /Download the KTC Hub on your phone/.test(all[0].body) && /نزّل/.test(all[0].body) && /Download the KTC Hub on your phone/.test(all[1].body) && /نزّل/.test(all[1].body) && /شغّل/.test(all[2].body));
  ok('every one opens the steps', all.every(x => x.url === '/?setup=both' && x.kind === 'setup_both') && P.alertOpens('/?setup=both') === '/?setup=both' && P.alertOpens('/?setup=x') === '' && P.alertSubject(all[0]) === 'SETUP:both');
  // 3 · the morning
  const morning = async (db, date, clock, saved = {}) => { const got = []; const n = await S.setupMorning(db, R.withStarts(saved), et(date, clock), async (mark, to, push) => { if (db.t.hub_alert_marks.some(x => x.mark === mark.mark)) return false; db.t.hub_alert_marks.push(mark); got.push(NAMES[to[0]] + (to.length > 1 ? '+' : '') + ' ' + push.title.split('Your ')[1].split(' ')[0] + (/and your/.test(push.title) ? '+computer' : '')); return true; }, () => false); return { n, got: got.sort().join(' | ') }; };
  let db = database(); const WANT = 'Dana phone | Kim phone | Lee phone+computer | Sam computer';
  ok('before 8: nothing', (await morning(db, '2026-12-28', '07:50')).got === '');
  let r = await morning(db, '2026-12-28', '08:05'); ok('8 AM: everybody who misses one, only about themselves; not who has both, an outside accountant, or somebody who left', r.got === WANT && r.n === 4, r);
  ok('not again that day', (await morning(db, '2026-12-28', '08:15')).got === '');
  db.t.hub_push_subscriptions.push({ user_id: DANA, device_label: 'iPhone', active: true });
  r = await morning(db, '2026-12-29', '08:05'); ok('the next day again, without the person who did it', r.got === 'Kim phone | Lee phone+computer | Sam computer', r);
  ok('not on Sunday, not after noon', (await morning(database(), '2026-12-27', '08:05')).got === '' && (await morning(database(), '2026-12-28', '12:05')).got === '' && (await morning(database(), '2026-12-28', '11:55')).n === 4);
  ok('switched OFF is OFF', (await morning(database(), '2026-12-28', '08:05', { setup_both: { on: false } })).got === '');
  for (const name of ['users', 'hub_push_subscriptions', 'hub_alert_marks']) { db = database(); db.broken = name; ok(name + ' cannot be read: nobody is told something that may be wrong', (await morning(db, '2026-12-28', '08:05')).n === 0); }
  ok('it changes nothing in the database itself', db.wrote === 0);
  // 4 · until both are on
  const al = { id: 1, what: 'setup_both', subject: 'SETUP:both', at: '2026-12-28T13:05:00Z', opened_at: '2026-12-28T13:06:00Z', done_at: null };
  const settled = places => !!P.settleAlerts([al], { places })[0].done_at;
  ok('opened is not done; one place is not done; both is', !settled(null) && !settled({ phone: true, computer: false }) && !settled({ phone: false, computer: true }) && settled({ phone: true, computer: true }));
  ok('it comes back at the next sign-in while it is open', P.alertsAtLogin([al]).join() === '1' && P.alertsAtLogin([{ ...al, done_at: 'x' }]).length === 0);
  ok('one switch, ON from the start, and no other names', R.alertRow('setup_both').alone === true && R.withStarts({}).setup_both.on === true && R.checkChange({ kind: 'setup_both', on: false, people: null, next: [] }, {}).ok && !R.checkChange({ kind: 'setup_both', on: true, people: [KIM], next: [] }, {}).ok && !R.checkChange({ kind: 'setup_both', on: true, people: null, next: [KIM] }, {}).ok);
  return bad;
}
function copy(changes) { // the same files, loaded apart, with deliberate faults
  const load = Module._load, copies = new Map(), compile = s => require('sucrase').transform(s, { transforms: ['jsx', 'imports'], production: true }).code;
  const need = f => { if (copies.has(f)) return copies.get(f).exports; const m = new Module(f); m.filename = f; m.paths = Module._nodeModulePaths(path.dirname(f)); copies.set(f, m);
    let s = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); for (const [a, b] of changes[path.basename(f, '.js')] || []) { if (s.split(a).length !== 2) throw Error('break not found once: ' + a); s = s.split(a).join(b); }
    m.require = n => { const g = n.startsWith('.') ? path.resolve(path.dirname(f), n).replace(/(\.js)?$/, '.js') : null; return g && fs.existsSync(g) ? need(g) : load(n, m, false); }; m._compile(compile(s), f); return m.exports; };
  return { lib: n => need(path.join(ROOT, 'src/lib', n + '.js')) };
}
const BREAKS = [
  ['one place is enough', 'get-app', 'return p.phone && p.computer ? null : p;', 'return p.phone || p.computer ? null : p;'],
  ['asks before the Hub said', 'get-app', " || typeof x.computerOn !== 'boolean') { return null; }", ') { return null; }'],
  ['a device that is off counts', 'phone-alerts', 'return s && s.active !== false; });\n  return { phone', 'return !!s; });\n  return { phone'],
  ['the Arabic is missing', 'phone-alerts', "body: w[1] + '\\n' + w[2], tag: 'setup-both'", "body: w[1], tag: 'setup-both'"],
  ['opening it finishes it', 'phone-alerts', "if (w === 'setup_both') { return 'setup'; }", ''],
  ['one place finishes it', 'phone-alerts', 'f.places && f.places.phone && f.places.computer', 'f.places && (f.places.phone || f.places.computer)'],
  ['the accountant gets it', 'setup-reminder-server', 'OUTSIDE.indexOf(u.role) === -1 && ', ''],
  ['it rings on Sunday', 'setup-reminder-server', ' || isSunday(today)', ''],
  ['it rings after noon', 'setup-reminder-server', ' || hour >= MORNING_TO_HOUR', ''],
  ['only once ever', 'setup-reminder-server', "return 'setup:' + day + ':' +", "return 'setup:' +"],
  ['who has both gets it too', 'setup-reminder-server', '.filter(function (u) { return !(u.places.phone && u.places.computer); })', ''],
  ['the switch does nothing', 'setup-reminder-server', '!(rules.setup_both && rules.setup_both.on) || ', ''],
  ['other names can be added', 'alert-rules', 'if (row.alone && ', 'if (false && '],
];

(async () => {
  let bad = await rules({ lib: n => require('../src/lib/' + n) }); check('the real rules pass every step', !bad.length, bad); bad.forEach(b => console.log('     · ' + b));
  for (const [name, file, a, b] of BREAKS) { let found; try { found = await rules(copy({ [file]: [[a, b]] })); } catch (e) { found = /break not found/.test(e.message) ? [] : [e.message]; if (!found.length) console.log('     · ' + e.message); } check('caught: ' + name, found.length > 0); }
  bad = await rules(copy({})); check('and the unbroken copy passes', !bad.length, bad);

  // ── the facts of one person, from the real reading
  const PS = require('../src/lib/phone-alerts-server');
  const F = async id => (await PS.alertFacts(database(), id, [{ id: 1, what: 'setup_both', subject: 'SETUP:both', at: '2026-12-28T13:05:00Z', done_at: null }])).places;
  check('where alerts reach a person is read from that person\'s own devices', JSON.stringify([await F(BOSS), await F(DANA), await F(SAM)]) === JSON.stringify([{ phone: true, computer: true }, { phone: false, computer: true }, { phone: true, computer: false }]), [await F(BOSS), await F(DANA), await F(SAM)]);

  // ── the screens
  const React = require('react'), RDS = require('react-dom/server'), G = require('../src/components/GetPhoneApp');
  const draw = (c, p) => RDS.renderToStaticMarkup(React.createElement(c, p)), has = (h, m) => h.includes('data-get-app="' + m + '"'), noop = () => {};
  const none = { phone: false, computer: false, here: 'computer' }, noPc = { phone: true, computer: false, here: 'phone' };
  const line = draw(G.PlacesFeedLine, { places: none, onSteps: noop });
  check('the line: both places, a button to the steps of each, English and Arabic', has(line, 'steps-phone') && has(line, 'steps-computer') && /both places: phone and computer/.test(line) && /الموبايل والكمبيوتر/.test(line) && /خطوات الموبايل/.test(line) && /خطوات الكمبيوتر/.test(line));
  const half = draw(G.PlacesFeedLine, { places: noPc, onSteps: noop }); check('what is done says Done and has no button', has(half, 'steps-computer') && !has(half, 'steps-phone') && />Done</.test(half) && />Not yet</.test(half));
  check('nothing when both are on', draw(G.PlacesFeedLine, { places: null, onSteps: noop }) === '');
  const box = draw(G.PlacesBox, { places: none, onSteps: noop, onClose: noop }); check('the box of the reminder: the same two rows, and Later', has(box, 'steps-phone') && has(box, 'steps-computer') && />Later</.test(box) && ARABIC.test(box));
  const pc = draw(G.ComputerBox, { onClose: noop }); check('the computer steps, for somebody reading them on the phone: four steps, each in Arabic too', /hub\.ktcus\.com/.test(pc) && /Turn on alerts/.test(pc) && /Allow/.test(pc) && (pc.match(/dir="rtl"/g) || []).length >= 6);
  check('done: said so in both languages', /All set/.test(draw(G.ComputerBox, { done: true, onClose: noop })) && /تمام/.test(draw(G.ComputerBox, { done: true, onClose: noop })) && /All set/.test(draw(G.PlacesBox, { places: null, onSteps: noop, onClose: noop })));
  const PA = require('../src/components/PhoneAlerts'), PH = require('../src/lib/phone-alerts'); const push = PH.setupPush({ computer: true });
  const card = draw(PA.AlertPopupCard, { alert: { id: 1, what: 'setup_both', subject: 'SETUP:both', title: push.title, body: push.body, url: push.url, at: '2026-12-28T13:05:00Z' }, count: 1, armed: true, onOpen: noop, onLater: noop });
  check('the pop-up of the reminder shows both languages on their own lines, each in its own direction', /Download the KTC Hub on your phone/.test(card) && /نزّل/.test(card) && /pop-body" dir="auto" style="white-space:pre-line;unicode-bidi:plaintext/.test(card), card.slice(0, 300));

  // ── the doors
  const pa = rd('src/components/PhoneAlerts.jsx'), home = rd('src/app/page.jsx'), route = rd('src/app/api/phone-alerts/route.js'), am = rd('src/components/AlertsMessages.jsx');
  check('"All set" only when the Hub said both are on', pa.includes("if (getBox === 'both' && !places && !bothOn) { return null; }"));
  check('the reminder waits behind the Hub\'s own box about the same thing, and does not pop up right after it was put away', pa.includes("if (alertsBox.asking) { due = due.filter(function (x) { return x.what !== 'setup_both'; }); }") && (pa.match(/setupSeen\(\);/g) || []).length === 2);
  check('opened from the address, from a tapped alert, and after signing in', /setup=both\$\/i\.test\(String\(link/.test(home) && home.includes("openSetup(''); return;") && home.includes("boxThenOpen('/?setup=both');") && pa.includes('[?&](setup)=(both)'));
  check('the Hub says how many computers a person has', route.includes('mineComputers: mine.n - mine.phones'));
  check('Alerts & messages: ON or OFF, and no "Add a person" on this row', (am.match(/\{row\.alone \? null : <Add mark=/g) || []).length === 2);
  check('the list of who can be reached says what is missing', JSON.stringify(PH.reachList(people().map(u => ({ ...u, name: NAMES[u.id] })), devices()).filter(p => p.missing.length).map(p => p.name + ':' + p.missing.join('+')).sort()) === JSON.stringify(['Dana:phone', 'Kim:phone', 'Lee:phone+computer', 'Rex:phone+computer', 'Sam:computer']) && pa.includes('Not set up yet: {p.missing.join'), PH.reachList(people().map(u => ({ ...u, name: NAMES[u.id] })), devices()).map(p => [p.name, p.missing]));
  const news = rd('src/components/WhatsNewWidget.jsx'); const top = news.slice(news.indexOf("{ version: 'v55.83-AKN'"), news.indexOf("{ version: 'v55.83-AKM'"));
  check('What\'s New: English and Arabic', top.length > 200 && ARABIC.test(top) && /phone/.test(top) && /computer/.test(top));
  finished = true; console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0;
})();
