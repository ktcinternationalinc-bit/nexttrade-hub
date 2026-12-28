// v55.83-ALI — under my own message in Messages: ONE short line that says how far it got, and a press opens who did what (Max 27 Dec 2026).
// Invented people. The real rules (lib/chats.js) and the real drawing (ChatReceipts.jsx, ChatThreadView).
require('sucrase/register');
var fs = require('fs'); var path = require('path'); var ROOT = path.join(__dirname, '..');
var React = require('react'); var S = require('react-dom/server');
var CH = require('../src/lib/chats.js'); var RC = require('../src/components/ChatReceipts.jsx'); var HC = require('../src/components/HubChats.jsx');
var bad = 0; var n = 0;
function check(name, ok, info) { n++; if (!ok) { bad++; } console.log((ok ? '  ✓ ' : '  ✗ ') + name + (ok ? '' : '  → ' + JSON.stringify(info))); }
var ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
var NAMES = {}; NAMES[ME] = 'Dana'; NAMES[SAM] = 'Sam'; NAMES[LEE] = 'Lee'; NAMES[KIM] = 'Kim';
var nameOf = function (id) { return NAMES[id] || ''; }; var fmt = function (v) { return new Date(v).toISOString().slice(11, 16); }; var AT = '2026-12-27T19:20:00Z';
var none = function (why) { return { person_id: SAM, state: 'none', at: null, why: why || '' }; };
var acked = { person_id: SAM, state: 'acked', at: AT, why: '' }, opened = { person_id: SAM, state: 'opened', at: AT, why: '', acked: false }, openedAcked = { person_id: SAM, state: 'opened', at: AT, why: '', acked: true }, replied = { person_id: SAM, state: 'replied', at: AT, why: '' };
var times = function (x, k) { var o = []; for (var i = 0; i < k; i++) { o.push(x); } return o; };
var says = function (list) { var r = CH.fatesLine(list, fmt); return r && r.tone + ': ' + r.parts.map(function (p) { return p.text + (p.tone && p.tone !== r.tone ? ' (' + p.tone + ')' : ''); }).join(' · '); };

console.log('1. Several people: the words and the colour');
[['nobody opened it: red, with the number', times(none('rang'), 3), 'red: 3 of 3 not opened'],
  ['some did not: amber, how many are missing first', [none('rang'), none('rang'), opened], 'amber: 2 of 3 not opened'],
  ['some did not, one replied: both are said', [none('rang'), none('rang'), replied], 'amber: 2 of 3 not opened · 1 replied'],
  ['all opened it, nobody replied: green, and it says so', times(opened, 3), 'green: All 3 opened it · no reply yet (amber)'],
  ['all opened it, one replied', [opened, opened, replied], 'green: All 3 opened it · 1 replied'],
  ['all opened it, one said "got it" with Acknowledge', [opened, openedAcked, replied], 'green: All 3 opened it · 1 replied · 1 acknowledged'],
  ['all replied: nothing else to say', times(replied, 3), 'green: All 3 replied'],
  ['two people', times(opened, 2), 'green: Both opened it · no reply yet (amber)'], ['two people, both replied', times(replied, 2), 'green: Both replied'],
  ['acknowledged on the box is not opened, but it is not nothing: amber', times(acked, 2), 'amber: 2 of 2 not opened · 2 acknowledged'],
  ['an alert that could not arrive is said, in red', [none('no_phone'), none('rang'), replied], 'amber: 2 of 3 not opened · 1 replied · 1 has alerts off (red)'],
  ['two of them', [none('no_phone'), none('no_phone'), none('')], 'red: 3 of 3 not opened · 2 have alerts off'],
  ['many people', times(none('rang'), 4).concat(times(opened, 7), [replied]), 'amber: 4 of 12 not opened · 1 replied'], ['many people, all opened', times(opened, 11).concat([replied]), 'green: All 12 opened it · 1 replied'],
].forEach(function (c) { check(c[0] + ': ' + c[2], says(c[1]) === c[2], says(c[1])); });
var FOUR = [none('rang'), none('no_phone'), none(''), acked, opened, openedAcked, replied]; var wrong = [];
FOUR.forEach(function (a) { FOUR.forEach(function (b) { FOUR.forEach(function (c) { var l = [a, b, c]; var r = CH.fatesLine(l, fmt); var left = l.filter(function (f) { return f.state === 'none' || f.state === 'acked'; }).length; var rep = l.filter(function (f) { return f.state === 'replied'; }).length; var t = r.parts.map(function (p) { return p.text; }).join(' · ');
  if ((r.tone === 'green') !== (left === 0) || (left > 0 && t.indexOf(left + ' of 3 not opened') !== 0) || (rep > 0 && rep < 3 && t.indexOf(rep + ' replied') < 0) || (left === 0 && rep === 0 && !l.some(function (f) { return f.acked; }) && t.indexOf('no reply yet') < 0) || r.more !== true || !r.ar || r.parts[0].tone !== r.tone) { wrong.push(t + ' ' + r.tone); } }); }); });
check('all 343 ways for three people: green only when all opened it, the missing number always first, replies never left out', wrong.length === 0, wrong.slice(0, 5));

console.log('2. One other person');
[['not opened, the alert arrived', [none('rang')], 'red: Not opened', true], ['not opened, no alerts on', [none('no_phone')], 'red: Not opened · alerts off', true], ['not opened, nothing more is known', [none('')], 'red: Not opened', true],
  ['acknowledged only', [acked], 'blue: Acknowledged 19:20 · not opened yet (amber)', false], ['opened', [opened], 'green: Opened 19:20 · no reply yet (amber)', false], ['opened and acknowledged', [openedAcked], 'green: Opened 19:20 · acknowledged', false], ['replied', [replied], 'green: Replied 19:20', false],
].forEach(function (c) { check(c[0] + ': ' + c[2] + (c[3] ? ', and it opens' : ''), says(c[1]) === c[2] && CH.fatesLine(c[1], fmt).more === c[3], says(c[1])); });
check('a clock that fails never breaks the line', CH.fatesLine([replied], function () { throw new Error('x'); }).parts[0].text === 'Replied');
check('nobody else in it: no line', CH.fatesLine([], fmt) === null && CH.fatesLine(null, fmt) === null);

console.log('3. The drawing');
var draw = function (x) { return S.renderToStaticMarkup(x); }; var plain = function (h) { return h.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'); };
var pressed = function (fn) { var was = React.useState; React.useState = function (v) { return v === false ? [true, function () {}] : was(v); }; try { return fn(); } finally { React.useState = was; } };
var mem = function (id, x) { return Object.assign({ person_id: id, read_line_id: 0, read_at: null, rang_line_id: 0, rang_ok: false, rang_at: null }, x || {}); };
var P = { line: { id: 5 }, members: [mem(ME), mem(SAM, { read_line_id: 9 }), mem(LEE, { rang_line_id: 5, rang_ok: true, rang_at: AT }), mem(KIM, { rang_line_id: 5 })], lines: [{ id: 7, kind: 'text', person_id: SAM, at: AT }], marks: [], me: ME, nameOf: nameOf, fmtWhen: fmt };
var el = function (x) { return React.createElement(RC.LineFates, Object.assign({}, P, x || {})); };
var shut = draw(el()); var open = pressed(function () { return draw(el()); });
check('closed: a real button that says it is closed, the words with Arabic, and no name', /<button type="button" data-hub-chats="fates-line" aria-expanded="false"/.test(shut) && plain(shut).indexOf('2 of 3 not opened') > 0 && shut.indexOf('lang="ar"') > 0 && !/Sam|Lee|Kim/.test(shut), plain(shut));
check('open: it says so, and points to the names', /aria-expanded="true" aria-controls="fates-of-5"/.test(open) && open.indexOf('id="fates-of-5"') > 0);
check('open: nothing that stood there before is lost (name, block, when, whether the alert arrived)', /Lee\|No answer\|[^|]+\|Not opened\. The alert reached a phone or computer\.\|/.test(plain(open)) && /Kim\|No answer\|[^|]+\|Not opened\. No phone or computer with alerts on\.\|/.test(plain(open)) && /Sam\|Replied\|[^|]+\|19:20\|/.test(plain(open)) && (open.match(/data-hub-chats="fate"/g) || []).length === 3, plain(open));
check('open: who did the least stands on top, and I am not in it', open.indexOf('Lee') < open.indexOf('Sam') && open.indexOf('Kim') < open.indexOf('Sam') && open.indexOf('Dana') < 0);
var one = { members: [mem(ME), mem(SAM, { read_line_id: 9 })] };
check('one other person who replied: a plain line, nothing to press, also when it was open before', draw(el(one)).indexOf('<button') < 0 && draw(el(one)).indexOf('Replied 19:20') > 0 && pressed(function () { return draw(el(one)); }).indexOf('data-hub-chats="fate"') < 0);
check('the colour is on the line, and never the only sign: the words say it too', shut.indexOf('data-tone="amber"') > 0 && draw(el({ members: P.members.map(function (m) { return Object.assign({}, m, { read_line_id: 9 }); }) })).indexOf('data-tone="green"') > 0);
var view = function (x) { return draw(React.createElement(HC.ChatThreadView, Object.assign({ chat: { id: '11111111-1111-4111-8111-111111111111', people: [ME, SAM, LEE, KIM], closed_at: null }, me: ME, nameOf: nameOf, fmtWhen: fmt, members: P.members, marks: [], open: true, text: '' }, x))); };
var L = [{ id: 4, kind: 'text', person_id: ME, body: 'one', at: AT }, { id: 5, kind: 'text', person_id: ME, body: 'two', at: AT }, { id: 7, kind: 'text', person_id: SAM, body: 'three', at: AT }];
var html = view({ lines: L });
check('in a conversation: one line under each of mine, the newest too, none under the others, all closed', (html.match(/data-hub-chats="fates-line"/g) || []).length === 2 && html.indexOf('aria-expanded="true"') < 0 && html.lastIndexOf('fates-line') < html.indexOf('line-theirs'));
check('an agreement keeps its own state line', view({ lines: [{ id: 5, kind: 'text', person_id: ME, body: 'x', at: AT, agreement_id: 'a1' }], agreeRow: function () { return { id: 'a1', subject: 'Prices', state: 'waiting', by: ME, people: [ME, SAM], waiting: [SAM], answers: [] }; } }).indexOf('data-hub-chats="fates"') < 0);

console.log('4. How it is written');
var src = fs.readFileSync(path.join(ROOT, 'src/components/ChatReceipts.jsx'), 'utf8'); var chats = fs.readFileSync(path.join(ROOT, 'src/components/HubChats.jsx'), 'utf8');
check('a finger has 44 points on a phone, and the keyboard shows where it is', /pointer:coarse\)\{button\[data-hub-chats="fates-line"\]\{min-height:44px\}\}/.test(RC.RECEIPTS_CSS) && RC.RECEIPTS_CSS.indexOf(':focus-visible{outline:2px solid') > 0 && chats.indexOf('<style>{RECEIPTS_CSS}</style>') > 0);
check('open or closed belongs to the message (its key is its number), so a refresh leaves it as it is', chats.indexOf("<div key={l.id} data-line={l.id} data-hub-chats={mineLine ? 'line-mine' : 'line-theirs'}") > 0 && src.indexOf('useState(false)') > 0);
check('opening it only moves the lines when the names would be out of sight', src.indexOf('if (up > 0) { area.scrollTop += up; }') > 0 && src.indexOf('scrollIntoView') < 0);
check('no word about who else can read messages, and no promise of privacy', !/private|owner|admin|nobody else/i.test(src));
console.log(bad ? bad + ' of ' + n + ' wrong' : 'All ' + n + ' right'); process.exit(bad ? 1 : 0);
