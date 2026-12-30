// v55.83-ALP — what the person opened and is still in (Max 28 Dec 2026: "when user opens hub and receive several alerts. You click on once to
// open but it just takes you to the next alert").
// Open means: that one thing is on the screen, and nothing covers it until the person goes back, closes it or asks for the next one. Every box
// that comes by itself (an alert, a daily list, a message, an agreement, a team message) asks here first. While something is open it waits, and
// it is counted on a strip with NEXT (components/WaitStrip.jsx). Waiting changes nothing about it: it is not opened, not read, not put off.
// Only what the person asks for comes over what is open: NEXT, or a tap on that very alert on the phone.
// One small store for the whole page; nothing of it is kept anywhere else. No JSX here, so the tests read it as it is.
export var OPEN_KEEP_MS = 30 * 60 * 1000;  // a thing that was opened is left alone at least this long
export var OPEN_QUIET_MS = 5 * 60 * 1000;  // after that the boxes come once nothing was pressed for this long (the person went away and left it open)

// on = what is open: 'record' (an order, a bill, a wire, a ticket …), 'messages', 'agreement', 'meeting', 'list', 'setup', and the box of an
// alert or a message that was tapped ('alert-box', 'message-box'). waits = what waits, by kind.
// v55.83-AMQ: quiet = the one list (OneList.jsx) is on the screen, has to come first, or the person goes through it: the boxes do not come by themselves,
// except what cannot wait; bar = what the strip says while the person goes through it: { n, words, title, ar, done, resp, list: shows the list, next: opens
// the next thing }; listed = when the list was looked at last: what was there by then stands in the list and does not come once more as a box.
var box = { on: {}, touched: 0, waits: {}, listeners: [], turn: 0, quiet: false, bar: null, listed: 0, ended: '', up: {} };
function tell() { box.listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { /* a screen that is gone */ } }); }
export function onNowOpen(fn) { box.listeners.push(fn); return function () { box.listeners = box.listeners.filter(function (x) { return x !== fn; }); }; }

// What is over is taken away for good: the boxes that came then must not go again because the person moves the mouse to press them.
function holds(x, nowMs) { return !!x && (x.until ? nowMs < x.until : nowMs - x.at < OPEN_KEEP_MS || nowMs - box.touched < OPEN_QUIET_MS); }
function clean(nowMs) {
  var gone = false;
  Object.keys(box.on).forEach(function (k) { if (!holds(box.on[k], nowMs)) { delete box.on[k]; gone = true; box.ended = 'time'; } });
  return gone;
}
// key = the kind of thing, id = which one (nothing = it is closed). until = it was left without being finished (the person went on to another
// screen by the menu): it keeps the boxes away until then, whatever happens.
export function nowOpen(key, id, until) {
  var old = box.on[key]; var v = id ? String(id) : ''; var u = Number(until) || 0;
  if (!v) { if (old) { delete box.on[key]; box.ended = 'closed'; tell(); } return; }
  if (old && old.id === v) { if (old.until !== u) { old.until = u; tell(); } return; }
  box.on[key] = { id: v, at: Date.now(), until: u }; box.turn += 1; tell();
}
// How the last thing that was open ended: 'closed' = the person closed it or went back; 'time' = its time was up (they had left it, or were away).
export function endedHow() { return box.ended; }
// Goes up with every new thing that is opened: a box that was asked for over the last one was not asked for over this one.
export function openTurn() { return box.turn; }
// Is the person in something? except = the box that asks, when it is the one that was tapped.
export function somethingOpen(nowMs, except) { return Object.keys(box.on).some(function (k) { return k !== except && holds(box.on[k], nowMs); }); }
export function isOpenNow(key) { return holds(box.on[key], Date.now()); }
export function touched(nowMs) { var gone = clean(nowMs); box.touched = nowMs; if (gone) { tell(); } }
export function lookAgain(nowMs) { if (clean(nowMs)) { tell(); } }

// What waits. w = { n, first: the words of the next one, hot: it cannot wait long, show: puts that one in front } or null.
var ORDER = ['team', 'alerts', 'agreements', 'messages'];
export function waitsHere(kind, w) {
  var old = box.waits[kind] || null; var was = old ? [old.n, old.first, old.hot].join('|') : ''; var is = w && w.n > 0 ? [w.n, w.first, w.hot].join('|') : '';
  if (is) { box.waits[kind] = w; } else { delete box.waits[kind]; }
  if (was !== is) { tell(); }
}
function nextOne() {
  var all = ORDER.map(function (k) { return box.waits[k]; }).filter(Boolean);
  return all.filter(function (w) { return w.hot; })[0] || all[0] || null;
}
// { n, first, hot }: how many wait, all kinds together, and the one that NEXT shows
export function allWaiting() {
  var w = nextOne();
  if (box.bar) { return { n: box.bar.n, first: w && w.hot ? w.first || '' : '', hot: !!(w && w.hot) }; } // one list, one number
  return { n: ORDER.reduce(function (n, k) { return n + (box.waits[k] ? box.waits[k].n : 0); }, 0), first: w ? w.first || '' : '', hot: !!(w && w.hot) };
}
export function showNext() { var w = nextOne(); if (box.bar && !(w && w.hot)) { box.bar.next(); return; } if (w && w.show) { w.show(); } }
export function setQuiet(on) { if (box.quiet !== !!on) { box.quiet = !!on; tell(); } }
export function isQuiet() { return box.quiet; }
export function setListed(at) { var v = Number(at) || 0; if (box.listed !== v) { box.listed = v; tell(); } }
export function onTheList(at) { var t = typeof at === 'number' ? at : Date.parse(at); return box.listed > 0 && isFinite(t) && t <= box.listed; } // at and listed: the Hub's clock
// A box that comes by itself says that it is on the screen (id) or gone (''): the list does not take its place. Nothing else asks for it.
export function popUp(kind, id) { var was = box.up[kind]; if (id) { box.up[kind] = id; } else { delete box.up[kind]; } if (was && !id && box.quiet) { tell(); } }
export function somePopUp() { return Object.keys(box.up).length > 0; }
export function setBar(b) { var say = function (x) { return x ? [x.n, x.more, x.words, x.title, x.ar, x.done, x.resp].join('|') : ''; }; var was = say(box.bar); box.bar = b || null; if (say(box.bar) !== was) { tell(); } }
export function listBar() { return box.bar; }
export function moreWords(n) { return n + (n === 1 ? ' more waits for you' : ' more wait for you'); }
export function moreArabic(n) { return n === 1 ? 'لسه حاجة واحدة مستنياك' : 'لسه ' + n + ' مستنيينك'; }
// Another person signs in, or a test starts again: nothing is open.
export function forgetOpen() { box.on = {}; box.ended = 'time'; box.touched = 0; tell(); } // quiet and bar belong to the one list, up to the boxes: they forget them themselves
export function forgetWaits() { box.waits = {}; tell(); }
