// v55.83-AMA — 28 Dec 2026: an Android phone whose browser has "Desktop site" on calls itself a Linux computer, without the word Android.
// The Hub took it for a computer: the box of the computer, "Other device" in the list, and a reminder every day to set up a phone that was set up.
// PROVES, on the REAL files with pretend devices and a pretend database (no network, no live data, invented people):
//   1. the rule: that phone and that tablet are a phone; a Linux laptop with a touch screen, a Chromebook and every other computer are not;
//   2. what the Hub reads from the device, and what follows: the bar of the phone, never the box of the computer, and "phone" in the steps;
//   3. the route: the line of that phone that was saved as "Other device" gets its right name by the Hub's own check, and the reminder stops;
//   4. the page hub.ktcus.com/phone shows the steps for the phone;
//   5. deliberate breaks: every wrong version must be caught.
//   node __tests__/test-v55-83-phone-desktop-mode.cjs
const fs = require('fs'), path = require('path'), Module = require('module'), crypto = require('crypto');
require('sucrase/register');
const ROOT = path.join(__dirname, '..'), rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0, finished = false; process.exitCode = 1;
process.on('exit', () => { if (!finished) console.log('TEST STOPPED BEFORE ITS END'); });
const check = (name, ok, info) => { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } };

const TAIL = ' AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 ';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64)' + TAIL + 'Safari/537.36';
// ua, fingers the screen feels, the finger is the main pointer, the browser says it can hover, the screen
const D = (ua, touchPoints, finger, hover, w, h, more) => ({ ua, touchPoints, finger, hover, w, h, permission: 'default', ...more });
const PHONES = {
  'a phone with "Desktop site" on': D(LINUX, 5, true, false, 412, 915),
  'a Samsung phone in that mode, which wrongly says that it can hover': D('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/140.0.0.0 Safari/537.36', 5, true, true, 384, 832),
  'the same phone, turned': D(LINUX, 5, true, false, 915, 412),
  'Firefox on a phone in that mode': D('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 5, true, false, 412, 915),
  'a large Android tablet, where that mode is on from the start': D(LINUX, 10, true, false, 1480, 924),
};
const COMPUTERS = {
  'a Linux laptop with a touch screen': D(LINUX, 10, false, true, 1920, 1080),
  'a small Linux laptop with a touch screen': D(LINUX, 10, false, true, 1366, 768),
  'a Linux computer without a touch screen': D(LINUX, 0, false, true, 1920, 1080),
  'a large Linux touch screen on the wall, without a mouse': D(LINUX, 10, true, false, 1920, 1080),
  'a Linux computer that feels one finger only': D(LINUX, 1, true, false, 800, 480),
  'a Chromebook with a touch screen, folded': D('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)' + TAIL + 'Safari/537.36', 10, true, false, 1280, 800),
  'a Windows tablet without its keyboard': D('Mozilla/5.0 (Windows NT 10.0; Win64; x64)' + TAIL + 'Safari/537.36', 10, true, false, 1368, 912),
  'a Mac': D('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15', 0, false, true, 1512, 982),
};
const PLAIN = D('Mozilla/5.0 (Linux; Android 10; K)' + TAIL + 'Mobile Safari/537.36', 5, true, false, 412, 915);
const TABLET = D('Mozilla/5.0 (Linux; Android 10; K)' + TAIL + 'Safari/537.36', 5, true, false, 800, 1280);
const IPAD = D(COMPUTERS['a Mac'].ua, 5, true, false, 820, 1180);

// the pretend browser the real readDevice() asks
let on = PLAIN;
const nav = { get userAgent() { return on.ua; }, get maxTouchPoints() { return on.touchPoints; }, serviceWorker: {} };
Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
globalThis.window = { navigator: nav, PushManager: function () {}, get screen() { return { width: on.w, height: on.h }; },
  matchMedia: q => { if (on.noMedia) { throw new Error('an old browser'); } return { matches: { '(pointer: coarse)': on.finger, '(pointer: fine)': !on.finger, '(hover: none)': !on.hover, '(hover: hover)': on.hover, '(display-mode: standalone)': !!on.app }[q] === true }; } };
globalThis.Notification = { get permission() { return on.permission; } };

function copy(changes) { // the same files, loaded apart, with deliberate faults
  const load = Module._load, copies = new Map(), compile = s => require('sucrase').transform(s, { transforms: ['jsx', 'imports'], production: true }).code;
  const file = p => ['', '.js', '.jsx'].map(x => p + x).find(p2 => { try { return fs.statSync(p2).isFile(); } catch (e) { return false; } });
  const need = f => { if (copies.has(f)) return copies.get(f).exports; const m = new Module(f); m.filename = f; m.paths = Module._nodeModulePaths(path.dirname(f)); copies.set(f, m);
    let s = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); for (const [a, b] of changes[path.basename(f).replace(/\.jsx?$/, '')] || []) { if (s.split(a).length !== 2) throw Error('break not found once: ' + a); s = s.split(a).join(b); }
    m.require = n => { const g = n.startsWith('.') ? file(path.resolve(path.dirname(f), n)) : null; return g ? need(g) : load(n, m, false); }; m._compile(compile(s), f); return m.exports; };
  return n => need(file(path.join(ROOT, 'src', n)));
}

function rules(get) {
  const bad = []; const ok = (n, v, info) => { if (!v) bad.push(n + (info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 200))); };
  const M = get('lib/desktop-mode'), P = get('lib/phone-alerts'), G = get('lib/get-app'), B = get('components/PhoneAlerts');
  const read = d => { on = d; return B.readDevice(); };
  const facts = (d, more) => ({ ...read(d), signedIn: true, serverReady: true, subscribed: false, phoneOn: false, computerOn: false, ownerOff: false, ...more });
  const touch = d => { const x = read(d); return !!(x.isIos || x.isAndroid); }; // what the page sends along
  for (const [name, d] of Object.entries(PHONES)) {
    ok(name + ': an Android phone', read(d).isAndroid === true && read(d).isIos === false);
    ok(name + ': its name in the list', P.deviceLabel(d.ua, touch(d)) === 'Android phone', P.deviceLabel(d.ua, touch(d)));
    ok(name + ': the bar of the phone, not the box of the computer', P.gateState(facts(d)) === 'turn_on' && P.deskGateState(facts(d)) === 'none');
    ok(name + ': the steps say phone', G.placesLeft(facts(d)).here === 'phone' && G.feedLink(facts(d)) === 'page' && G.askForPhone(facts(d)) === false);
    ok(name + ': alerts are on here = the phone is done, the computer is not', JSON.stringify(G.placesLeft(facts(d, { subscribed: true }))) === '{"phone":true,"computer":false,"here":"phone"}');
    ok(name + ': the page /phone shows the steps of the phone', G.phoneKind(d.ua, d.touchPoints, (on = d, M.isPhoneInDesktopMode(window))) === 'android');
  }
  for (const [name, d] of Object.entries(COMPUTERS)) {
    ok(name + ': stays a computer', read(d).isAndroid === false && read(d).isIos === false && !P.isCarried(P.deviceLabel(d.ua, touch(d))), P.deviceLabel(d.ua, touch(d)));
    ok(name + ': the box of the computer, not the bar of the phone', P.gateState(facts(d)) === 'none' && P.deskGateState(facts(d)) === 'turn_on' && G.placesLeft(facts(d)).here === 'computer');
    ok(name + ': the page /phone shows the code for the camera', G.phoneKind(d.ua, d.touchPoints, (on = d, M.isPhoneInDesktopMode(window))) === 'computer');
  }
  // everything as it was
  ok('a phone and a tablet that say Android', P.deviceLabel(PLAIN.ua, touch(PLAIN)) === 'Android phone' && P.deviceLabel(TABLET.ua, touch(TABLET)) === 'Android tablet' && G.phoneKind(PLAIN.ua, 5) === 'android');
  ok('an iPad that says it is a Mac', read(IPAD).isIos === true && read(IPAD).isAndroid === false && P.deviceLabel(IPAD.ua, touch(IPAD)) === 'iPad' && P.gateState(facts(IPAD)) === 'ios_install');
  ok('a page from before says no touch, or nothing: the same answer as before', P.deviceLabel(LINUX, false) === 'Other device' && P.deviceLabel(LINUX) === 'Other device' && P.deviceLabel('', true) === 'Other device' && P.deviceLabel(COMPUTERS['a Windows tablet without its keyboard'].ua, true) === 'Windows computer');
  ok('Ubuntu and a Chromebook never call themselves such a phone', !M.saysLinuxComputer('Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0') && !M.saysLinuxComputer(COMPUTERS['a Chromebook with a touch screen, folded'].ua) && !M.saysLinuxComputer(PLAIN.ua) && !M.saysLinuxComputer(null));
  ok('not known = a computer, and nothing breaks', !M.phoneInDesktopMode(null) && !M.phoneInDesktopMode({ ua: LINUX, touchPoints: 5, finger: true }) && !M.phoneInDesktopMode({ ua: LINUX, touchPoints: 5, finger: true, shortSide: NaN }) && !M.isPhoneInDesktopMode(null) && !M.isPhoneInDesktopMode({}) && read({ ...PHONES['the same phone, turned'], noMedia: true }).isAndroid === false);
  // alerts blocked on that phone, or a browser that cannot ring: the words of the phone
  const mine = PHONES['a phone with "Desktop site" on'];
  ok('blocked on that phone: its bar says so', P.gateState(facts({ ...mine, permission: 'denied' })) === 'blocked');
  ok('another phone of this person rings: nothing is asked here', P.gateState(facts(mine, { phoneOn: true })) === 'none' && P.deskGateState(facts(mine, { phoneOn: true })) === 'none');
  return bad;
}
const BREAKS = [
  ['a touch screen alone is enough (a Linux laptop becomes a phone)', 'desktop-mode', ' && x.finger === true', ''],
  ['any screen will do', 'desktop-mode', ' && Number(x.shortSide) < DESK_SCREEN_FROM', ''],
  ['one finger is enough', 'desktop-mode', 'Number(x.touchPoints) > 1', 'Number(x.touchPoints) > 0'],
  ['"no hover" is asked for (Samsung phones are lost)', 'desktop-mode', "finger: win.matchMedia('(pointer: coarse)').matches === true", "finger: win.matchMedia('(pointer: coarse)').matches === true && win.matchMedia('(hover: none)').matches === true"],
  ['a Chromebook counts', 'desktop-mode', '/X11; Linux/i.test(s) && !/Android|CrOS|Windows|Macintosh/i.test(s)', '/X11; /i.test(s)'],
  ['the width in place of the short side', 'desktop-mode', 'Math.min(Number(win.screen.width), Number(win.screen.height))', 'Number(win.screen.width)'],
  ['the page does not ask', 'PhoneAlerts', '/Android/i.test(ua) || isPhoneInDesktopMode(window)', '/Android/i.test(ua)'],
  ['the list does not know the name', 'phone-alerts', "  if (touch === true && saysLinuxComputer(s)) { return 'Android phone'; }\n", ''],
  ['every Linux computer is a phone in the list', 'phone-alerts', 'if (touch === true && saysLinuxComputer(s))', 'if (saysLinuxComputer(s))'],
  ['the page /phone shows the code', 'get-app', "return asDesktop === true ? 'android' : 'computer';", "return 'computer';"],
];

// ---- the pretend database and sign-in for the real route
const uid = c => c.repeat(8) + '-' + c.repeat(4) + '-4' + c.repeat(3) + '-8' + c.repeat(3) + '-' + c.repeat(12);
const DANA = uid('a'), SAM = uid('b');
function database(t) {
  const db = { t, from(name) { const f = []; let op = 'select', what = null, lim = null; const q = { select: () => q, order: () => q, limit: n => { lim = n; return q; }, eq: (k, v) => { f.push(r => r[k] === v); return q; }, in: (k, l) => { f.push(r => l.includes(r[k])); return q; }, like: (k, v) => { f.push(r => String(r[k]).startsWith(v.replace(/%$/, ''))); return q; },
    update: p => { op = 'update'; what = p; return q; }, insert: p => { op = 'insert'; what = p; return q; }, delete: () => { throw new Error('a delete was tried'); },
    then(a, b) { const run = () => { if (op === 'insert') { const r = { id: 'line-' + (t[name].length + 1), ...what }; t[name].push(r); return { data: [r], error: null }; } let rows = t[name].filter(r => f.every(x => x(r))); if (op === 'update') rows.forEach(r => Object.assign(r, what)); if (lim !== null) rows = rows.slice(0, lim); return { data: rows, error: null }; }; return Promise.resolve().then(run).then(a, b); } }; return q; } };
  return db;
}

(async () => {
  console.log('\n1 and 2. The rule, and what follows from it');
  let bad = rules(n => require('../src/' + n)); check('the real rules pass every step', !bad.length, bad); bad.forEach(b => console.log('     · ' + b));

  console.log('\n3. The device in the list, by the real route');
  let WHO = null; const guards = require.resolve('../src/lib/route-guards');
  require.cache[guards] = { id: guards, filename: guards, loaded: true, exports: { requireSignedIn: async () => WHO || { error: 'Sign in', status: 401 }, isAdminRole: () => false, guardFail: r => Response.json({ ok: false }, { status: r.status }) } };
  const WP = require('../src/lib/web-push-lite'), ROUTE = require('../src/app/api/phone-alerts/route.js'), S = require('../src/lib/setup-reminder-server'), R = require('../src/lib/alert-rules'), P = require('../src/lib/phone-alerts'), B = require('../src/components/PhoneAlerts');
  const kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  process.env.HUB_PUSH_PRIVATE_KEY = kp.d; process.env.HUB_PUSH_PUBLIC_KEY = WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(kp.x), WP.fromB64u(kp.y)]));
  const device = name => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { endpoint: 'https://fcm.googleapis.com/fcm/send/' + name + '-1234567890', keys: { p256dh: WP.b64u(e.getPublicKey()), auth: WP.b64u(crypto.randomBytes(16)) } }; };
  const db = database({ users: [{ id: DANA, role: 'team', active: true }, { id: SAM, role: 'team', active: true }], hub_push_subscriptions: [], hub_alert_marks: [] });
  const lines = db.t.hub_push_subscriptions;
  const call = async (body, ua) => (await ROUTE.POST({ headers: { get: h => (/^user-agent$/i.test(h) ? ua : '') }, json: async () => body })).json();
  const says = d => { on = d; const x = B.readDevice(); return !!(x.isIos || x.isAndroid); };
  const morning = async () => { const got = []; await S.setupMorning(db, R.withStarts({}), Date.parse('2026-12-28T08:05:00-05:00'), async (mark, to, push) => { got.push((to[0] === DANA ? 'Dana' : 'Sam') + ': ' + push.title.replace('KTC Hub · ', '')); return true; }, () => false); return got.filter(x => /^Dana/.test(x)); };
  const PHONE = PHONES['a phone with "Desktop site" on'], hand = device('dana-phone');
  WHO = { db, userId: DANA, authUserId: DANA, role: 'team' };
  await call({ action: 'subscribe', subscription: hand, quiet: true, touch: false }, LINUX); // the Hub from before
  check('before: the phone was saved as "Other device", counted as a computer, and the reminder came', lines.length === 1 && lines[0].device_label === 'Other device' && (await call({ action: 'config' }, LINUX)).minePhones === 0 && JSON.stringify(await morning()) === '["Dana: Your phone does not get alerts yet"]', [lines[0], await morning()]);
  const id = lines[0].id; let r = await call({ action: 'subscribe', subscription: hand, quiet: true, touch: says(PHONE) }, LINUX);
  check('the Hub is opened there once: the same line is an Android phone now', r.ok && lines.length === 1 && lines[0].id === id && lines[0].device_label === 'Android phone' && lines[0].active === true, lines);
  r = await call({ action: 'config' }, LINUX); check('it counts as a phone, not as a computer', r.minePhones === 1 && r.mineComputers === 0, r);
  check('the owner sees this person as reached on a phone', P.reachList([{ id: DANA, name: 'Dana', active: true }], lines)[0].reach === 'phone');
  check('the reminder about the phone stops; what is left is the real computer', JSON.stringify(await morning()) === '["Dana: Your computer does not get alerts yet"]', await morning());
  const pc = device('dana-pc'); await call({ action: 'subscribe', subscription: pc, touch: says(COMPUTERS['a Windows tablet without its keyboard']) }, COMPUTERS['a Windows tablet without its keyboard'].ua);
  check('with the computer on too, no reminder comes', (await morning()).length === 0 && lines.length === 2, lines.map(x => x.device_label));
  WHO = { db, userId: SAM, authUserId: SAM, role: 'team' }; const laptop = device('sam-laptop');
  await call({ action: 'subscribe', subscription: laptop, quiet: true, touch: says(COMPUTERS['a Linux laptop with a touch screen']) }, LINUX);
  check('a Linux laptop with a touch screen is saved as before, not as a phone', lines[2].device_label === 'Other device' && !P.isCarried(lines[2].device_label), lines[2]);
  Object.assign(lines[0], { active: false, ended_reason: 'removed_by_owner', device_label: 'Other device' }); WHO = { db, userId: DANA, authUserId: DANA, role: 'team' };
  r = await call({ action: 'subscribe', subscription: hand, quiet: true, touch: true }, LINUX);
  check('a phone the owner removed stays off all the same', r.off === true && lines[0].active === false, r);

  console.log('\n4. How it is wired');
  const pa = rd('src/components/PhoneAlerts.jsx'), pg = rd('src/app/phone/page.jsx');
  check('where alerts are allowed already, the check at every opening saves the device by itself, with what the device is', pa.includes("var d = readDevice();\n    setDevice(d);") && pa.includes("if (!ready || !key || !d.hasSW || !d.hasPush || d.permission !== 'granted') {") && pa.includes("quiet: true, touch: !!(d.isIos || d.isAndroid) })"));
  check('the page /phone asks the same rule', pg.includes('phoneKind(navigator.userAgent, navigator.maxTouchPoints, isPhoneInDesktopMode(window))'));
  check('nobody else looks for the word Android alone', (() => { const found = []; const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(jsx?|mjs)$/.test(e.name) && /\/Android\/i?\.test\(/.test(fs.readFileSync(p, 'utf8'))) found.push(e.name); }); walk(path.join(ROOT, 'src')); return found.sort().join() === 'PhoneAlerts.jsx,get-app.js,phone-alerts.js'; })());
  const news = rd('src/components/WhatsNewWidget.jsx'), at = news.indexOf("{ version: 'v55.83-AMA'"), top = news.slice(at, news.indexOf("{ version: 'v55.83-ALY'"));
  check('What\'s New: English and Arabic', at > 0 && /Desktop site/.test(top) && /[؀-ۿ]{3,}/.test(top));

  console.log('\n5. Deliberate breaks');
  for (const [name, file, a, b] of BREAKS) { let found; try { found = rules(copy({ [file]: [[a, b]] })); } catch (e) { found = /break not found/.test(e.message) ? [] : [e.message]; if (!found.length) console.log('     · ' + e.message); } check('caught: ' + name, found.length > 0); }
  bad = rules(copy({})); check('and the unbroken copy passes', !bad.length, bad);
  finished = true; console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0; process.exit(process.exitCode);
})().catch(e => { console.log('FAILED', e); process.exit(1); });
