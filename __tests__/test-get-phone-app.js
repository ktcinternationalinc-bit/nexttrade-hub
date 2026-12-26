// "Get the KTC Hub on your phone" — v55.83-AKG.
// Max 25 Dec 2026: "Please send a message to those who have not download the phone app. A button so they can download it", and, the
// same day: "there should be a link there showing all the time until they'll download it themselves".
// PROVES (the REAL rules, the REAL drawings made to text, the text of the changed files; no network, no database, no live data):
//   1. the code for the camera, read back square by square, says exactly the address of the page;
//   2. every kind of phone and browser gets its own steps;
//   3. who is asked on a computer: only a person whose phone does not ring, and only when the Hub said so;
//   4. the message opens by itself once a day, the tab stays;
//   5. what the page, the message and the tab say;
//   6. how it is wired in the Hub, and that the public page reads nothing;
//   7. deliberate breaks are caught.
// The clicks in a real browser: PLAYWRIGHT_MODULE_PATH=... node scripts/test-get-phone-app-ui.cjs
//   node __tests__/test-get-phone-app.js
var fs = require('fs'); var path = require('path'); var Module = require('module');
require('sucrase/register');
var React = require('react'); var RDS = require('react-dom/server');
var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false;
process.exitCode = 1;
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 500) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function loadLib(from, to) {
  var src = rd('src/lib/get-app.js');
  if (from) { if (src.split(from).length !== 2) { throw new Error('break not found: ' + from); } src = src.replace(from, function () { return to; }); }
  var m = new Module('get-app-copy'); m.paths = module.paths;
  m._compile(require('sucrase').transform(src, { transforms: ['imports'] }).code, path.join(ROOT, 'src/lib/get-app-copy.js'));
  return m.exports;
}

// ---- the code, read back from the drawing (version 3, level M: 29 squares, 44 letters of data and 26 of correction, one block)
function squares(p, n) {
  var g = []; for (var i = 0; i < n; i++) { g.push(new Array(n).fill(0)); }
  p.replace(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g, function (all, x, y, w, back) { if (w !== back) { throw new Error('a piece that does not close'); } for (var k = 0; k < Number(w); k++) { g[Number(y)][Number(x) + k] = 1; } return ''; });
  if (p.replace(/M\d+ \d+h\d+v1h-\d+z/g, '') !== '') { throw new Error('something else is in the drawing'); }
  return g;
}
function readCode(g) {
  var n = g.length; var fixed = [];
  for (var r = 0; r < n; r++) { fixed.push([]); for (var c = 0; c < n; c++) {
    fixed[r].push((r < 9 && c < 9) || (r < 9 && c >= n - 8) || (r >= n - 8 && c < 9) || r === 6 || c === 6 || (Math.abs(r - 22) < 3 && Math.abs(c - 22) < 3)); } }
  var word = 0; for (var i = 0; i < 15; i++) { var row = i < 6 ? i : (i < 8 ? i + 1 : n - 15 + i); word |= g[row][8] << i; }
  word ^= 0x5412; var level = word >> 13; var mask = (word >> 10) & 7;
  var turn = [function (a, b) { return (a + b) % 2 === 0; }, function (a) { return a % 2 === 0; }, function (a, b) { return b % 3 === 0; }, function (a, b) { return (a + b) % 3 === 0; },
    function (a, b) { return (Math.floor(a / 2) + Math.floor(b / 3)) % 2 === 0; }, function (a, b) { return a * b % 2 + a * b % 3 === 0; }, function (a, b) { return (a * b % 2 + a * b % 3) % 2 === 0; }, function (a, b) { return ((a + b) % 2 + a * b % 3) % 2 === 0; }][mask];
  var bits = ''; var up = true;
  for (var col = n - 1; col > 0; col -= 2) { if (col === 6) { col--; }
    for (var s = 0; s < n; s++) { var y = up ? n - 1 - s : s; [col, col - 1].forEach(function (x) { if (!fixed[y][x]) { bits += g[y][x] ^ (turn(y, x) ? 1 : 0); } }); }
    up = !up; }
  var words = []; for (var w = 0; w < 70; w++) { words.push(parseInt(bits.slice(w * 8, w * 8 + 8), 2)); }
  var exp = [], log = [], v = 1; for (var e = 0; e < 255; e++) { exp[e] = v; log[v] = e; v <<= 1; if (v & 256) { v ^= 285; } }
  var wrong = 0; for (var q = 0; q < 26; q++) { var sum = 0; words.forEach(function (d) { sum = d ^ (sum ? exp[(log[sum] + q) % 255] : 0); }); if (sum) { wrong++; } }
  var len = parseInt(bits.slice(4, 12), 2); var text = ''; for (var t = 0; t < len; t++) { text += String.fromCharCode(parseInt(bits.slice(12 + t * 8, 20 + t * 8), 2)); }
  return { level: level, mode: bits.slice(0, 4), wrong: wrong, text: text };
}

var UA = {
  safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/159.0.0.0 Mobile/15E148 Safari/604.1',
  iosGoogle: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/380.0 Mobile/15E148 Safari/604.1',
  iosEdge: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/143.0.0.0 Mobile/15E148 Safari/605.1.15',
  iosInside: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/140.0.0.0 Mobile Safari/537.36',
  androidInside: 'Mozilla/5.0 (Linux; Android 15; SM-S921B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
};

function rules(L) {
  var bad = []; var ok = function (n, v) { if (!v) { bad.push(n); } };
  var got; try { got = readCode(squares(L.QR_PATH, L.QR_SIZE)); } catch (e) { got = { text: String(e.message) }; }
  ok('the code says exactly the address of the page, and every correction letter is right', got.text === L.PHONE_PAGE && got.mode === '0100' && got.level === 0 && got.wrong === 0);
  ok('the address is the page of the live Hub', L.PHONE_PAGE === 'https://hub.ktcus.com/phone' && L.PHONE_PAGE_WORDS === 'hub.ktcus.com/phone' && L.CHROME_LINK === 'intent://hub.ktcus.com/phone#Intent;scheme=https;package=com.android.chrome;end');
  var k = L.phoneKind;
  ok('an iPhone in Safari', k(UA.safari, 5) === 'iphone'); ok('an iPad, which says it is a Mac', k(UA.ipad, 5) === 'iphone'); ok('a real Mac is a computer', k(UA.ipad, 0) === 'computer');
  ok('an iPhone in another app', k(UA.iosChrome, 5) === 'iphone_other' && k(UA.iosEdge, 5) === 'iphone_other' && k(UA.iosGoogle, 5) === 'iphone_other' && k(UA.iosInside, 5) === 'iphone_other');
  ok('Android in Chrome or Samsung', k(UA.android, 5) === 'android' && k(UA.samsung, 5) === 'android'); ok('Android inside another app', k(UA.androidInside, 5) === 'android_app');
  ok('Windows, and nothing known', k(UA.windows, 0) === 'computer' && k(UA.windows, 10) === 'computer' && k('', 0) === 'computer' && k(null) === 'computer');
  var pc = { signedIn: true, serverReady: true, isIos: false, isAndroid: false, phoneOn: false }; var a = function (o) { return L.askForPhone(Object.assign({}, pc, o || {})); };
  ok('on a computer, no phone of theirs rings: asked', a() === true);
  ok('their phone rings: never asked again', a({ phoneOn: true }) === false);
  ok('the Hub did not say: not asked', a({ serverReady: null }) === false && a({ serverReady: false }) === false && L.askForPhone({ signedIn: true, serverReady: true }) === false && L.askForPhone(null) === false);
  ok('not on the phone itself (it has its own bar), not signed out', a({ isIos: true }) === false && a({ isAndroid: true }) === false && a({ signedIn: false }) === false);
  var f = function (o) { return L.feedLink(Object.assign({}, pc, { standalone: false }, o || {})); };
  ok('the line on Home: the message on a computer, the page on a phone', f() === 'box' && f({ isIos: true }) === 'page' && f({ isAndroid: true }) === 'page');
  ok('no line: a phone rings, the Hub did not say, signed out, or this is the app itself', f({ phoneOn: true }) === '' && f({ phoneOn: true, isIos: true }) === '' && f({ phoneOn: undefined }) === '' && f({ serverReady: null }) === '' && f({ signedIn: false }) === '' && f({ isAndroid: true, standalone: true }) === '' && f({ isIos: true, standalone: true }) === '' && L.feedLink(null) === '');
  var H = 3600000; var T = Date.parse('2026-12-26T14:00:00Z');
  ok('never shown here, or a broken note: it opens', L.openByItself(0, T) && L.openByItself(NaN, T) && L.openByItself(undefined, T) && L.openByItself(T + H, T));
  ok('once a day: not again the same day, again the next morning', !L.openByItself(T - H, T) && !L.openByItself(T - 9 * H, T) && L.openByItself(T - 21 * H, T));
  return bad;
}

(function () {
  console.log('\n1–4. The rules');
  var L = loadLib(); var bad = rules(L); check('the real rules pass every step', bad.length === 0, bad);

  console.log('\n5. What is on the screen');
  var G = require('../src/components/GetPhoneApp'); var draw = function (el) { return RDS.renderToStaticMarkup(el); };
  var page = function (p) { return draw(React.createElement(G.PhonePage, Object.assign({ onInstall: function () {}, onCopy: function () {} }, p))); };
  var has = function (h, m) { return h.indexOf('data-get-app="' + m + '"') >= 0; };
  var an = page({ kind: 'android' });
  check('Android: one big download button, then open the icon, Turn on, Allow; Arabic beside it', has(an, 'install') && />Download the KTC Hub app/.test(an) && /<b>Turn on<\/b>/.test(an) && /<b>Allow<\/b>/.test(an) && /نزّل التطبيق/.test(an) && !has(an, 'iphone') && !has(an, 'computer') && !has(an, 'not-ready'));
  check('Android, pressed before Chrome was ready: says so and gives the way by hand', has(page({ kind: 'android', pressed: true }), 'not-ready') && /Add to Home screen/.test(page({ kind: 'android', pressed: true })) && !has(page({ kind: 'android', pressed: true, canInstall: true }), 'not-ready'));
  var ai = page({ kind: 'android', installed: true }); check('Android, installed: no download button any more, only what comes next', !has(ai, 'install') && /KTC Hub is on your phone/.test(ai) && /Turn on/.test(ai));
  var ap = page({ kind: 'android_app' }); check('Android inside another app: to Chrome first', has(ap, 'open-chrome') && ap.indexOf(L.CHROME_LINK) > 0 && !has(ap, 'install'));
  var ip = page({ kind: 'iphone' });
  check('iPhone: no button that cannot work, the three taps with the new and the older Safari', !has(ip, 'install') && /Apple has no download button/.test(ip) && /•••/.test(ip) && /older iPhone/.test(ip) && /Add to Home Screen/.test(ip) && /iOS 16\.4/.test(ip) && !has(ip, 'not-safari'));
  var io = page({ kind: 'iphone_other' }); check('iPhone in another app: Safari first, with a Copy the link button', has(io, 'not-safari') && has(io, 'copy') && /Copy the link/.test(io) && /Now paste it in Safari/.test(page({ kind: 'iphone_other', copied: true })));
  var co = page({ kind: 'computer' }); check('opened on a computer: the code for the camera', has(co, 'code') && has(co, 'computer') && !has(co, 'install'));
  var ia = page({ kind: 'iphone', inApp: true }); check('opened inside the app: it says so and opens the Hub', has(ia, 'in-app') && /href="\/"/.test(ia) && !has(ia, 'iphone'));
  check('before the phone is known: one moment, no wrong steps', has(page({ kind: '' }), 'checking') && !has(page({ kind: '' }), 'iphone') && !has(page({ kind: '' }), 'android'));
  var box = draw(React.createElement(G.GetPhoneBox, { onClose: function () {} })); var done = draw(React.createElement(G.GetPhoneBox, { done: true, onClose: function () {} })); var tab = draw(React.createElement(G.GetPhoneTab, { onClick: function () {} }));
  check('the message on a computer: the code, three steps, the address to type, Later', has(box, 'code') && has(box, 'scan') && box.indexOf('hub.ktcus.com/phone') > 0 && />Later</.test(box) && /not connected yet/.test(box) && /yellow tab on the right edge/.test(box));
  check('once the phone rings: all set, and nothing left to scan', has(done, 'box') && /All set/.test(done) && !has(done, 'code') && />Close</.test(done));
  check('the tab says what it is', /GET THE PHONE APP/.test(tab) && /position:fixed/.test(tab));
  check('the code has its white border of four squares', /viewBox="0 0 37 37"/.test(box) && /translate\(4 4\)/.test(box));

  console.log('\n6. In the Hub');
  var pa = rd('src/components/PhoneAlerts.jsx'); var pg = rd('src/app/phone/page.jsx'); var gp = rd('src/components/GetPhoneApp.jsx');
  check('this computer first, then the phone; never beside the required box', pa.indexOf("var wantsPhone = !open && mounted && known && settled && desk === 'none' && askForPhone(facts);") > 0 && pa.indexOf("if (desk !== 'none' && typeof document") < pa.indexOf('(wantsPhone || getBox)) {'));
  check('it opens by itself once a day, and not right after the phone steps of the computer box', pa.indexOf("if (openByItself(lastAsked(), Date.now())) { noteAsked(); setGetBox('ask'); }") > 0 && pa.indexOf('useEffect(function () { if (deskDone) { noteAsked(); } }, [deskDone]);') > 0);
  check('a browser that keeps nothing gets the tab, not a box at every page', /function lastAsked\(\) \{ try \{ .* catch \(e\) \{ return Date\.now\(\); \} \}/.test(gp));
  check('it notices the phone by itself: every 10 seconds with the message open, else every 5 minutes, only in front', pa.indexOf("getBox === 'ask' ? 10000 : 300000") > 0 && pa.indexOf("if (document.visibilityState === 'hidden' || !callRef.current) { return; }") > 0 && pa.indexOf("j.minePhones > 0) { setPhoneOn(true); setGetBox(function (b) { return b === 'ask' ? 'done' : b; }); }") > 0);
  var home = rd('src/app/page.jsx');
  check('Home: the line stands above the phone alerts and the work feed; the link under Also here is there for everybody', home.indexOf('<GetPhoneFeedLine />') > 0 && home.indexOf('<GetPhoneFeedLine />') < home.indexOf('<PhoneAlertsFeed onOpenLink') && /\n\s+nhAlso\.push\(\{ label: 'Get the phone app', onClick: openGetPhone \}\);/.test(home) && home.indexOf("import { GetPhoneFeedLine, openGetPhone, openSetup } from '../components/GetPhoneApp';") > 0);
  check('the line follows what the Hub says and is taken away when it changes; a phone goes to the page, a computer opens the message', pa.indexOf("var places = mounted && known && settled ? placesLeft(facts) : null;") > 0 && pa.indexOf("sayPlaces(places); return function () { sayPlaces(null); };") > 0 && pa.indexOf("if (onAPhone) { window.location.assign('/phone'); return; } noteAsked(); setGetBox('ask');") > 0);
  var line = function (k) { return draw(React.createElement(G.PlacesFeedLine, { places: k, onSteps: function () {} })); }; var pcOn = { phone: false, computer: true, here: 'computer' };
  check('the line (AKN: both places): the button of what is missing, Arabic too, and nothing when both are on', has(line(pcOn), 'feed-line') && has(line(pcOn), 'steps-phone') && !has(line(pcOn), 'steps-computer') && /نزّل/.test(line(pcOn)) && line(null) === '');
  var more = draw(React.createElement(G.GetPhoneBox, { more: true, onClose: function () {} })); check('opened by a person whose phone rings: for a second phone, not "not connected"', /new or a second phone/.test(more) && !/not connected yet/.test(more) && has(more, 'code') && />Close</.test(more) && !/yellow tab/.test(more));
  check('signing out closes it', pa.indexOf("if (!signedIn) { setGetBox(''); }") > 0);
  check('the computer box shows the code with its phone steps', pa.indexOf('data-phone-alerts="desk-phone-code"') > 0);
  check('alerts for the person open in front of the message (870 under 880)', gp.indexOf('zIndex: 870') > 0 && pa.indexOf('zIndex: 880') > 0);
  check('the public page reads nothing: no sign-in, no database, no call to the Hub', !/supabase|hub-fetch|hubFetch|fetch\(|\/api\//.test(pg + gp.replace(/\/\/.*$/gm, '') + rd('src/lib/get-app.js')));
  check('the install question of Chrome is kept from the first moment, asked once, and only by a press', pg.indexOf("window.addEventListener('beforeinstallprompt'") > 0 && pg.indexOf('e.preventDefault();window.__hubInstall=e') > 0 && pg.indexOf('dangerouslySetInnerHTML={{ __html: KEEP }}') > 0 && (pg.match(/\.prompt\(\)/g) || []).length === 1);
  check('the app opens at the front page of the Hub (public/manifest.json)', JSON.parse(rd('public/manifest.json')).start_url === '/' && JSON.parse(rd('public/manifest.json')).display === 'standalone');

  console.log('\n7. Deliberate breaks');
  [['one square of the code is wrong', "export var QR_PATH = 'M0 0h7v1h-7z", "export var QR_PATH = 'M0 0h7v1h-7zM12 12h1v1h-1z"],
    ['another address than the code', "export var PHONE_PAGE = 'https://hub.ktcus.com/phone';", "export var PHONE_PAGE = 'https://hub.ktcus.com/app';"],
    ['Edge on an iPhone counts as Safari', '&& !/CriOS|FxiOS|EdgiOS|GSA|OPiOS|DuckDuckGo/i.test(s)', ''],
    ['an iPad counts as a computer', "|| (/Macintosh/i.test(s) && Number(touchPoints) > 1)", ''],
    ['asked although the phone rings', 'return x.phoneOn === false;', 'return true;'],
    ['asked although the Hub did not answer', "x.serverReady !== true) { return false; }", 'x.serverReady === false) { return false; }'],
    ['asked on the phone itself', 'if (x.isIos || x.isAndroid) { return false; }', ''],
    ['the line stays although the phone rings', "x.serverReady !== true || x.phoneOn !== false", 'x.serverReady !== true'],
    ['the line shows inside the app on the phone', "return x.standalone ? '' : 'page';", "return 'page';"],
    ['the message opens at every page', 'return nowMs - last >= ASK_AGAIN_MS;', 'return true;'],
    ['the message never comes back', 'return nowMs - last >= ASK_AGAIN_MS;', 'return false;'],
  ].forEach(function (b) { var r; try { r = rules(loadLib(b[1], b[2])); } catch (e) { r = /break not found/.test(e.message) ? [] : [e.message]; if (!r.length) { console.log('     · ' + e.message); } } check('caught: ' + b[0], r.length > 0, r); });

  console.log('\n' + pass + ' passed, ' + fail + ' failed'); finished = true; process.exitCode = fail ? 1 : 0;
})();
