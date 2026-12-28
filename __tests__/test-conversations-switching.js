// v55.83-AIH — Messages: what happens when a person moves on while something is still on its way. The real screen code runs here with a
// pretend React, a pretend clock and a pretend Hub (no browser, no network). Found in the review of 23 Dec 2026, before going live:
//   1. a line that could not be sent goes back into the box of ITS OWN conversation, never into the one that was opened meanwhile;
//   2. a line that came after the person walked off is not marked read, and leaving says so;
//   3. a conversation whose first reading failed is read in full by the retry (earlier lines, the team message it answers);
//   4. "Remind me later" on a team message tells the page, so that its alarm is quiet as long as the box is away.
// Run: node __tests__/test-conversations-switching.js
var path = require('path'); var fs = require('fs'); var Module = require('module');
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, got) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (got === undefined ? '' : '   got: ' + JSON.stringify(got))); } }
process.on('exit', function () { if (!finished) { console.log('THE TEST DID NOT FINISH'); process.exitCode = 1; } });
var finished = false;

// ── the pretend React: hooks in a list, the tree as plain objects
var hooks = [], idx = 0, pend = [], dirty = false;
function same(a, b) { return a && b && a.length === b.length && a.every(function (x, i) { return Object.is(x, b[i]); }); }
var React = {
  createElement: function (type, props) { return { type: type, props: Object.assign({}, props || {}, { children: [].slice.call(arguments, 2) }) }; },
  Fragment: 'fragment',
  useState: function (init) { var list = hooks; var i = idx++; if (!list[i]) { list[i] = { v: typeof init === 'function' ? init() : init }; }
    return [list[i].v, function (n) { var o = list[i].v; var v = typeof n === 'function' ? n(o) : n; if (!Object.is(o, v)) { list[i].v = v; dirty = true; } }]; },
  createContext: function (v) { return { v: v }; }, useContext: function (c) { return c.v; }, // v55.83-ALV: the language of the calendar
  useRef: function (v) { var i = idx++; if (!hooks[i]) { hooks[i] = { current: v }; } return hooks[i]; },
  useEffect: function (fn, deps) { var list = hooks; var i = idx++; var h = list[i]; if (!h || !deps || !same(h.deps, deps)) { list[i] = { deps: deps, off: h && h.off }; pend.push(function () { if (h && h.off) { h.off(); } list[i].off = fn(); }); } },
};
React.default = React; React.__esModule = true;
var load = Module._load;
Module._load = function (n) { if (n === 'react') { return React; } if (n === 'react-dom') { return { createPortal: function (x) { return x; } }; } return load.apply(this, arguments); };
require(path.join(ROOT, 'node_modules', 'sucrase', 'register'));

// ── the pretend clock and window
var T0 = Date.UTC(2026, 11, 23, 15, 0, 0); var clock = T0; var timers = []; var timerN = 0;
Date.now = function () { return clock; };
global.setTimeout = function (fn, ms) { timers.push({ id: ++timerN, at: clock + (Number(ms) || 0), fn: fn }); return timerN; };
global.clearTimeout = function (id) { timers = timers.filter(function (t) { return t.id !== id; }); };
global.setInterval = function (fn, ms) { timers.push({ id: ++timerN, at: clock + ms, fn: fn, every: ms }); return timerN; };
global.clearInterval = global.clearTimeout;
var on = {};
function listen(name, fn) { (on[name] = on[name] || []).push(fn); }
function unlisten(name, fn) { on[name] = (on[name] || []).filter(function (x) { return x !== fn; }); }
global.document = { visibilityState: 'visible', addEventListener: listen, removeEventListener: unlisten };
global.window = { addEventListener: listen, removeEventListener: unlisten };
function fire(name) { (on[name] || []).slice().forEach(function (fn) { fn({}); }); }

var HC = require(path.join(ROOT, 'src/components/HubChats.jsx'));
var CH = require(path.join(ROOT, 'src/lib/chats.js'));
var ME = '11111111-1111-4111-8111-111111111111', SAM = '22222222-2222-4222-8222-222222222222', LEE = '33333333-3333-4333-8333-333333333333';
var A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', N = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
var TEAM = [{ id: SAM, name: 'Sam', active: true }, { id: LEE, name: 'Lee', active: true }];

// ── the pretend Hub
var hub, calls, hold, lineN;
function reset() { hub = {}; calls = []; hold = null; lineN = 100; hub[A] = { who: SAM, lines: [line(A, SAM, 'hello from Sam')], about: { title: 'TEST 9001' }, more: true }; hub[B] = { who: LEE, lines: [line(B, LEE, 'hello from Lee')] }; }
function line(chat, who, body) { return { id: ++lineN, chat_id: chat, person_id: who, kind: 'text', body: body, at: new Date(clock).toISOString() }; }
function row(id) { return { id: id, open: true, people: [ME, hub[id].who], fresh: 0, last: null }; }
function answer(b) {
  if (b.action === 'list') { return { ok: true, ready: true, list: [row(A), row(B)] }; }
  var c = hub[b.id];
  var chat = c && { id: b.id, people: [ME, c.who], closed_at: null };
  if (b.action === 'open') { return { ok: true, chat: chat, members: [], lines: c.lines.slice(), more: !!c.more, about: c.about || null }; }
  if (b.action === 'look') { return { ok: true, chat: chat, members: [], lines: c.lines.filter(function (l) { return l.id > (b.after || 0); }), more: false }; }
  if (b.action === 'say') { var l = line(b.id, ME, b.text); c.lines.push(l); return { ok: true, line: l }; }
  if (b.action === 'start') { hub[N] = { who: SAM, lines: [line(N, ME, b.text)] }; return { ok: true, id: N }; }
  return { ok: true };
}
function call(b) {
  calls.push(b);
  if (hold && hold.action === b.action && !hold.ok) { var h = hold; return new Promise(function (ok, no) { h.ok = ok; h.no = no; h.b = b; }); }
  return Promise.resolve(answer(b));
}
function last(action, id) { return calls.filter(function (c) { return c.action === action && (!id || c.id === id); }).pop(); }

// ── drawing, looking and pressing
var tree;
function draw() { var n = 0; do { dirty = false; idx = 0; pend = []; tree = HC.default({ call: call, signedIn: true, myId: ME, teamUsers: TEAM }); pend.forEach(function (f) { f(); }); n++; } while (dirty && n < 50); }
async function settle() { for (var i = 0; i < 6; i++) { await new Promise(function (r) { setImmediate(r); }); draw(); } }
async function later(ms) { // the clock runs on, second by second
  var end = clock + ms;
  while (clock < end) {
    clock = Math.min(end, clock + 500);
    var due = timers.filter(function (t) { return t.at <= clock; });
    for (var i = 0; i < due.length; i++) { var t = due[i]; if (timers.indexOf(t) < 0) { continue; } if (t.every) { t.at = clock + t.every; } else { timers = timers.filter(function (x) { return x !== t; }); } t.fn(); }
    if (due.length) { await settle(); }
  }
  await settle();
}
function find(t, test) { if (!t || typeof t !== 'object') { return null; } if (Array.isArray(t)) { for (var i = 0; i < t.length; i++) { var r = find(t[i], test); if (r) { return r; } } return null; } if (test(t)) { return t; } return find(t.props && t.props.children, test); }
function comp(name) { return find(tree, function (t) { return t.type && t.type.name === name; }); }
function mark(m) { return find(tree, function (t) { return t.props && t.props['data-hub-chats'] === m; }); }
function words(t) { if (t === null || t === undefined || typeof t === 'boolean') { return ''; } if (typeof t !== 'object') { return String(t); } if (Array.isArray(t)) { return t.map(words).join(''); } return words(t.props && t.props.children); }
async function fresh() { HC.forgetChats(); hooks = []; timers = []; on = {}; clock += 3600000; document.visibilityState = 'visible'; reset(); draw(); await settle(); }
async function open(id) { HC.openChatHere(id); await settle(); }
var view = function () { var v = comp('ChatThreadView'); return v && v.props; };
async function type(t) { fire('keydown'); view().onText(t); draw(); }
async function press() { view().onSend(); await settle(); }

(async function () {
  console.log('\n1. A line that could not be sent');
  await fresh(); await open(A); await type('Private words for Sam'); hold = { action: 'say' }; await press();
  await open(B);
  check('another conversation is opened while the line is on its way: its box is empty', view().chat.id === B && view().text === '');
  hold.no(new Error('network')); await settle();
  check('it fails: the words do NOT appear in the other conversation, and no error of it either', view().chat.id === B && view().text === '' && view().error === '', { text: view().text, error: view().error });
  var strip = mark('not-sent');
  check('Messages says on top which message was not sent', !!strip && /Your message to Sam was not sent\./.test(words(strip)), words(strip));
  var firstKey = last('say').key;
  await type('Words for Lee'); await press();
  check('what is written for Lee goes to Lee, and only that', last('say').id === B && last('say').text === 'Words for Lee');
  mark('not-sent-open').props.onClick(); await settle();
  check('"Open it": the words are back in their own box, with the reason', view().chat.id === A && view().text === 'Private words for Sam' && /could not be sent/.test(view().error), view().text);
  check('and the notice is gone', !mark('not-sent'));
  await press();
  check('Send: it goes to Sam, once, with the key of the first try', last('say').id === A && last('say').text === 'Private words for Sam' && last('say').key === firstKey && view().text === '' && view().error === '');

  await fresh(); await open(A); await type('Words for Sam'); hold = { action: 'say' }; await press();
  HC.closeChatsPanel(); await settle(); hold.ok({ ok: false, error: 'This could not be saved right now.' }); await settle();
  check('the panel was closed meanwhile: the tab on the edge says so', comp('ChatsTab').props.notSent === true);
  await open(A);
  check('opening the conversation brings the words and the reason back', view().text === 'Words for Sam' && view().error === 'This could not be saved right now.');
  check('nothing is left over: no notice, no mark on the tab', !mark('not-sent'));

  await fresh(); await open(A); await type('One'); hold = { action: 'say' }; await press(); await type('Two'); hold.no(new Error('x')); await settle();
  check('the conversation still shows: the words come back in front of what was typed since', view().text === 'One\nTwo' && /could not be sent/.test(view().error), view().text);

  await fresh(); await open(A); await type('Did it arrive?'); hold = { action: 'say' }; await press(); await open(B);
  hub[A].lines.push(line(A, ME, 'Did it arrive?')); hold.no(new Error('the answer was lost')); await settle(); await open(A);
  check('the line was saved after all (only the answer was lost): opening the conversation takes the words out of the box, so it is not sent twice', view().text === '' && view().error === '' && view().lines.filter(function (l) { return l.body === 'Did it arrive?'; }).length === 1, view().text);
  await fresh(); hub[A].lines.push(line(A, ME, 'ok')); await open(A); await type('ok'); hold = { action: 'say' }; await press(); await open(B); hold.no(new Error('x')); await settle(); await open(A);
  check('the same word sent on another day does not count as this one', view().text === 'ok');

  await fresh(); await open(A); hold = { action: 'close' }; view().onClose(); await settle(); await open(B); hold.no(new Error('x')); await settle();
  check('closing a conversation fails after another was opened: no error in the other one', view().chat.id === B && view().error === '');

  await fresh(); HC.openChatsPanel(); await settle(); comp('ChatListView').props.onNew(); await settle();
  comp('ChatNewView').props.onToggle(SAM); draw(); comp('ChatNewView').props.onText('A first line'); draw(); hold = { action: 'start' }; comp('ChatNewView').props.onStart(); await settle();
  var hs = hold; await open(B); await type('half a thought'); hs.ok(answer(hs.b)); await settle();
  check('a new conversation starts while another was opened: the person is not taken away from what they are typing', view().chat.id === B && view().text === 'half a thought');
  await fresh(); HC.openChatsPanel(); await settle(); comp('ChatListView').props.onNew(); await settle();
  comp('ChatNewView').props.onToggle(SAM); draw(); comp('ChatNewView').props.onText('A first line'); draw(); hold = { action: 'start' }; comp('ChatNewView').props.onStart(); await settle();
  await open(B); hold.no(new Error('x')); await settle();
  check('it could not be started: Messages says so, not the other conversation', view().error === '' && /Your new conversation was not started\./.test(words(mark('not-sent'))));
  mark('not-sent-open').props.onClick(); await settle();
  check('"Open it" shows the new conversation as it was: the person, the words, the reason', comp('ChatNewView').props.picked[SAM] === true && comp('ChatNewView').props.text === 'A first line' && /could not be started/.test(comp('ChatNewView').props.error));

  await fresh(); await open(A); await type('Important words'); hold = { action: 'say' }; await press(); hold.no(new Error('x')); await settle(); await open(B);
  check('it failed while it showed, then another conversation is opened: nothing in the other box, and Messages says it was not sent', view().text === '' && /to Sam was not sent/.test(words(mark('not-sent'))));
  await open(A);
  check('back again: the words and the reason are there', view().text === 'Important words' && /could not be sent/.test(view().error) && !mark('not-sent'), view().text);
  await fresh(); await open(A); await type('half written'); await open(B); check('words that were only typed stay with their conversation too, with no notice', view().text === '' && !mark('not-sent'));
  await type('for Lee'); await open(A); var backA = view().text; await open(B);
  check('each conversation keeps its own', backA === 'half written' && view().text === 'for Lee', [backA, view().text]);

  var THERE = { ok: false, why: 'other_open', other: B, error: 'x' };
  await fresh(); await open(A); await type('Line for Sam'); hold = { action: 'say' }; await press(); await open(B); hold.ok(THERE); await settle();
  check('the line belongs in the conversation that shows already: it is put in its box, with the reason', view().text === 'Line for Sam' && /already have an open conversation/.test(view().note) && !mark('not-sent'));
  await fresh(); await open(B); await type('First lost line'); hold = { action: 'say' }; await press(); await open(A); hold.no(new Error('x')); await settle();
  await type('Second line'); hold = { action: 'say' }; await press(); hold.ok(THERE); await settle();
  check('two lines meet in one box: none of them is lost', view().chat.id === B && /First lost line/.test(view().text) && /Second line/.test(view().text) && !mark('not-sent'), view().text);

  await fresh(); await open(A); await type('Pay the driver'); hold = { action: 'say' }; await press(); var h1 = hold; hub[A].lines.push(line(A, ME, 'Pay the driver'));
  fire('pointermove'); await later(15000); h1.no(new Error('timeout')); await settle();
  check('the line already shows when its answer is lost: the words do not come back, so it cannot be sent twice', view().text === '' && view().error === '' && view().lines.filter(function (l) { return l.body === 'Pay the driver'; }).length === 1, view().text);

  console.log('\n2. A line that came after the person walked off');
  await fresh(); await open(A); fire('pointermove'); await later(6000);
  var before = hub[A].lines[0].id;
  check('the line that showed when it was opened is read', calls.some(function (c) { return c.action === 'look' && c.read === before; }));
  await later(30000); var came = line(A, SAM, 'an answer'); hub[A].lines.push(came); calls = []; await later(20000);
  check('it shows on the screen', view().lines.some(function (l) { return l.id === came.id; }));
  check('nobody touched the Hub since: it is NOT marked read', !calls.some(function (c) { return Number(c.read) >= came.id; }));
  await later(120000);
  var bye = last('leave', A);
  check('two minutes with no touch: the Hub is told that the person is gone, and the line is not called read', !!bye && !(Number(bye.read) >= came.id), bye);
  calls = []; fire('pointermove'); await settle(); await later(2000);
  check('the person is back and touches the Hub: now it is read', calls.some(function (c) { return c.action === 'look' && c.read === came.id; }), calls);

  await fresh(); await open(A); await later(3000); var quick = line(A, SAM, 'a quick answer'); hub[A].lines.push(quick); calls = []; fire('pointermove'); await later(8000);
  check('a line that comes while the person is at the screen is read at once', calls.some(function (c) { return c.action === 'look' && c.read === quick.id; }));
  await later(16000); fire('pointerdown'); await later(1000); HC.closeChatsPanel(); await settle();
  check('closing the panel says how far the person read (their phone does not ring for what they saw)', last('leave', A).read === quick.id, last('leave', A));
  await fresh(); await open(A); await later(20000); var unseen = line(A, SAM, 'just before the phone locked'); hub[A].lines.push(unseen); await later(11000);
  document.visibilityState = 'hidden'; fire('visibilitychange'); await settle();
  check('the phone locks by itself with a line nobody touched: leaving does not call it read', !!last('leave', A) && !(Number(last('leave', A).read) >= unseen.id), last('leave', A));

  Object.defineProperty(global, 'navigator', { value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)' }, configurable: true });
  await fresh(); await open(A); await type('Did it leave?'); await press(); await later(20000); var yes = line(A, SAM, 'Yes'); hub[A].lines.push(yes); await later(8000);
  document.visibilityState = 'hidden'; fire('visibilitychange'); await settle();
  check('the person reads the answer without touching and locks the phone themself: it is read, and their phone does not ring', last('leave', A).read === yes.id, last('leave', A));
  Object.defineProperty(global, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Linux; Android 16)' }, configurable: true });
  await fresh(); await open(A); await type('Did it leave?'); await press(); await later(6000); var dark = line(A, SAM, 'Yes'); hub[A].lines.push(dark); await later(9000);
  var showed = view().lines.some(function (l) { return l.id === dark.id; }); calls = []; document.visibilityState = 'hidden'; fire('visibilitychange'); await settle();
  check('an Android phone can go dark by itself after 15 seconds: hidden 15 seconds after a touch does not call a line read that came later', showed && !!last('leave', A) && !(Number(last('leave', A).read) >= dark.id), [showed, last('leave', A)]);
  check('put away by hand = hidden within 14 seconds of a touch (iPhone 29), with the line on the screen for 2 seconds', CH.putAway(1000, 10000, 14000) && !CH.putAway(1000, 10000, 15000) && CH.putAway(1000, 20000, 29000, true) && !CH.putAway(1000, 20000, 30000, true) && !CH.putAway(1000, 12500, 14000));
  check('an iPad that calls itself a Mac counts as one; a real Mac and a PC do not', HC.isApple({ userAgent: 'Macintosh', maxTouchPoints: 5 }) && !HC.isApple({ userAgent: 'Macintosh', maxTouchPoints: 0 }) && !HC.isApple({ userAgent: 'Windows NT 10.0' }) && !HC.isApple(null));

  await fresh(); await open(A); await later(3000); var sneaky = line(A, SAM, 'came just before'); hub[A].lines.push(sneaky); calls = []; await type('My line'); await press();
  var said = last('say'); var firstLook = calls.filter(function (c) { return c.action === 'look'; })[0];
  check('I write while a line of somebody else has not reached my screen: the Hub hears how far I really saw', said.seen > 0 && said.seen < sneaky.id, said);
  check('and the look right after it does not call that line read; it is read once it shows', (!firstLook || !(Number(firstLook.read) >= sneaky.id)) && view().lines.some(function (l) { return l.id === sneaky.id; }), firstLook);
  await later(3000); check('read a moment later', calls.some(function (c) { return c.action === 'look' && c.read >= sneaky.id; }));

  console.log('\n2b. "On my screen" is still on its way when the person leaves');
  var leaves = function (id) { return calls.filter(function (c) { return c.action === 'leave' && c.id === id; }).length; };
  await fresh(); hold = { action: 'look' }; await open(A); var slowLook = hold; check('the first look says "on my screen"', !!slowLook.b && slowLook.b.id === A && slowLook.b.here === true, slowLook.b);
  await open(B); var early = leaves(A); slowLook.ok(answer(slowLook.b)); await settle();
  check('another conversation is opened, then that answer comes: the Hub is told again that the first one is not on the screen', leaves(A) === early + 1 && leaves(B) === 0, [early, leaves(A)]);
  await fresh(); hold = { action: 'look' }; await open(A); slowLook = hold; await open(B); await open(A); early = leaves(A); slowLook.ok(answer(slowLook.b)); await settle();
  check('it was opened again meanwhile: that is not taken back', leaves(A) === early && view().chat.id === A, [early, leaves(A)]);
  HC.closeChatsPanel(); await settle(); check('and closing it says so', leaves(A) === early + 1);
  await fresh(); hold = { action: 'look' }; await open(A); slowLook = hold; document.visibilityState = 'hidden'; fire('visibilitychange'); await settle(); early = leaves(A); slowLook.no(new Error('x')); await settle();
  check('the same when the Hub goes out of sight, and when that look fails', early === 1 && leaves(A) === 2, [early, leaves(A)]);
  calls = []; document.visibilityState = 'visible'; fire('visibilitychange'); await settle();
  check('back in sight: "on my screen" is said again at once', calls.some(function (c) { return c.action === 'look' && c.id === A && c.here === true; }), calls);

  console.log('\n3. The first reading failed');
  await fresh(); hold = { action: 'open' }; HC.openChatHere(A); await settle(); hold.no(new Error('x')); await settle(); calls = []; await later(12000);
  check('the retry reads the conversation in full, not only its newest lines', calls.filter(function (c) { return c.action === 'open' && c.id === A; }).length === 1 && !!view());
  check('so the earlier lines can be reached and the team message it answers shows', !!view() && view().more === true && !!view().about && view().about.title === 'TEST 9001');
  document.visibilityState = 'hidden'; await fresh(); hold = { action: 'open' }; HC.openChatHere(A); await settle(); hold.no(new Error('x')); await settle(); document.visibilityState = 'hidden'; calls = []; await later(60000);
  check('a hidden Hub does not ask', !calls.some(function (c) { return c.action === 'open' || c.action === 'look'; }));
  document.visibilityState = 'visible'; fire('visibilitychange'); await settle();
  check('back in sight: it is read at once', !!view() && view().chat.id === A);

  await fresh(); hold = { action: 'open' }; HC.openChatHere(A); await settle(); calls = []; await later(15000);
  check('the first reading never gets an answer: for 20 seconds the Hub waits', calls.filter(function (c) { return c.action === 'open' || c.action === 'look'; }).length === 0 && !view());
  await later(8000);
  check('then it is asked again, once, and the conversation shows', calls.filter(function (c) { return c.action === 'open'; }).length === 1 && !!view() && view().chat.id === A);
  await fresh(); await open(A); await later(5000); document.visibilityState = 'hidden'; fire('visibilitychange'); await later(70000); hold = { action: 'open' }; document.visibilityState = 'visible'; fire('visibilitychange'); await settle();
  hub[A].lines.push(line(A, SAM, 'new since')); await later(26000);
  check('the same after a long sleep: new lines show again', view().lines.some(function (l) { return l.body === 'new since'; }));
  await fresh(); var plain = answer; answer = function (b) { return b.action === 'open' ? { ok: false, why: 'not_yours' } : plain(b); }; HC.openChatHere(A); await settle(); calls = []; await later(90000); answer = plain;
  check('a conversation that is not mine is not asked for again and again', calls.filter(function (c) { return c.action !== 'list'; }).length === 0, calls);

  await fresh(); await open(A); await later(5000); hold = { action: 'look' }; await later(5000); check('a look goes out and never gets an answer', !!hold.b); hold.ok = hold.ok || true;
  hub[A].lines.push(line(A, SAM, 'after the hang')); calls = []; await later(25000);
  check('after 20 seconds the conversation is read afresh, and the new line shows', calls.some(function (c) { return c.action === 'open' && c.id === A; }) && view().lines.some(function (l) { return l.body === 'after the hang'; }), calls.map(function (c) { return c.action; }));
  await fresh(); var quickCall = call; call = function (b) { if (b.action !== 'open') { return quickCall(b); } calls.push(b); return new Promise(function (ok) { setTimeout(function () { ok(answer(b)); }, 25000); }); };
  HC.openChatHere(A); await settle(); await later(75000); call = quickCall;
  check('a slow line (25 seconds for every answer): the Hub waits longer each time, and the conversation shows', !!view() && view().chat.id === A && calls.filter(function (c) { return c.action === 'open'; }).length <= 3, calls.map(function (c) { return c.action; }));

  await fresh(); await open(A); await type('Saved after all'); hold = { action: 'say' }; await press(); hub[A].lines.push(line(A, ME, 'Saved after all')); hold.no(new Error('x')); await settle();
  comp('ChatThreadView').props.onBack(); await settle();
  check('it failed and the person goes to the list: Messages says so there', !!mark('not-sent') && /to Sam was not sent/.test(words(mark('not-sent'))));
  await open(B); await type('for Lee'); await press(); calls = []; await open(A);
  check('the line was saved after all: back in the conversation it is not in the box again, so it is never saved twice', view().text === '' && view().error === '' && !mark('not-sent') && view().lines.filter(function (l) { return l.body === 'Saved after all'; }).length === 1, [view().text, view().error]);
  await fresh(); await open(A); await type('Did not go'); hold = { action: 'say' }; await press(); hold.no(new Error('x')); await settle(); HC.closeChatsPanel(); await settle();
  check('it failed and the person closes Messages: the tab carries the mark', !!comp('ChatsTab') && comp('ChatsTab').props.notSent === true);
  await open(A); check('and the words are in their box', view().text === 'Did not go' && /could not be sent/.test(view().error), view().text);

  console.log('\n4. Remind me later, and the room under the clock');
  HC.forgetChats(); hooks = []; timers = []; on = {};
  var TM = require(path.join(ROOT, 'src/components/TeamMessagePopup.jsx')); var told = []; var out;
  var pop = function () { var n = 0; do { dirty = false; idx = 0; pend = []; out = TM.default({ messages: [{ id: 'm1', title: 'TEST', priority: 'normal', posted_by: SAM, target_user: ME, created_at: new Date(T0).toISOString() }], acks: [], teamUsers: TEAM, myId: ME, onAcknowledge: function () {}, canReply: true, onPutOff: function (id, until) { told.push([id, until - clock]); } }); pend.forEach(function (f) { f(); }); n++; } while (dirty && n < 50); };
  pop(); clock += 2000; timers.slice().forEach(function (t) { if (t.at <= clock) { t.fn(); } }); pop();
  find(out, function (t) { return t.type && t.type.name === 'TeamMessageCard'; }).props.onRemindLater(); pop();
  check('the box goes, and the page is told which message and for how long', out === null && told.length === 1 && told[0][0] === 'm1' && told[0][1] === TM.REMIND_LATER_MS, told);
  var page = fs.readFileSync(path.join(ROOT, 'src/app/page.jsx'), 'utf8').split('\r\n').join('\n');
  check('the page keeps its alarm quiet for that message and that person only, as long as the box is away', page.indexOf("onPutOff={(id, until) => { annPutOff.current[userProfile?.id + '|' + id] = until; }}") > 0 && page.indexOf("const unacked = active.filter(a => !myAcks.has(a.id) && !(Number(annPutOff.current[myId + '|' + a.id]) > Date.now()));") > 0 && page.indexOf('const annPutOff = useRef({});') > 0 && page.indexOf('const annPutOff = useRef({});') < page.indexOf('annPutOff.current[myId'));
  check('the Hub as an app on an iPhone fills the whole screen: room under the clock', /54px/.test(HC.topRoom({ standalone: true }, { innerHeight: 844, screen: { height: 844 } })));
  check('everywhere else no extra room', [HC.topRoom({ standalone: true }, { innerHeight: 797, screen: { height: 844 } }), HC.topRoom({}, { innerHeight: 844, screen: { height: 844 } }), HC.topRoom(null, null)].every(function (s) { return s === 'env(safe-area-inset-top, 0px)'; }));
  check('touched after a line came, or up to five seconds before: seen; earlier: not', CH.touchedSince(1000, 6000) === true && CH.touchedSince(1000, 6001) === false && CH.touchedSince(9000, 6000) === true && CH.touchedSince(0, 0) === true);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  finished = true; process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log('TEST CRASHED: ' + (e && e.stack || e)); process.exit(1); });
