// v55.83-ALD — the tabs on the right edge of every screen: MESSAGES and, above it, GET THE PHONE APP.
// Max 27 Dec 2026: "I need the message tab that's on the right-hand side there to be more prevalent. So when you're on your computer, you
// could see it much bigger on the side. It's too small. And then when there's something that's awaiting your acknowledgement ... it should
// be blinking." He saw the pictures and said "Yes, build it".
//   - on a computer the tab is big, and bigger still on a very wide screen; on a phone and in a narrow window it keeps its small size;
//   - the page leaves room on the right where the big tab would lie over it. The rule is only there while the Messages tab is there.
// Every size stands here once. Pure: no screen, no database. SWC-safe: var + string concatenation only.

export var TAB_BIG_FROM = 1024;                                  // from this width the tab is big (the left menu stands open from here too)
export var TAB_HUGE = '(min-width:2200px) and (min-height:900px)'; // and here it is as large as on the picture of the wide screen
// width of the tab, half its height with a number on it (so that it stands in the middle), and the room the page leaves for it
var BIG = { w: 72, half: 145, room: 84 };
var HUGE = { w: 120, half: 231, room: 132 };
var PAGE_END = 1590;                                             // a page that is not wide ends left of the tab from this width on: no room needed

function t(name) { return '[data-hub-chats="' + name + '"]'; }
function middle(s) { return 'calc(50% - ' + s.half + 'px)'; }

export var MESSAGES_TAB_CSS = t('tab') + '{top:42%;width:33px;padding:10px 0;gap:8px;box-shadow:none}'
  + t('tab-icon') + ',' + t('tab-what') + '{display:none}'
  + t('tab-new') + ',' + t('tab-not-sent') + '{min-width:20px;padding:2px 4px;font-size:12px}'
  + t('tab-word') + '{font-size:11px;letter-spacing:.18em}'
  + '@media (min-width:' + TAB_BIG_FROM + 'px){'
  + t('tab') + '{top:' + middle(BIG) + ';width:' + BIG.w + 'px;padding:18px 0;gap:13px;box-shadow:-10px 0 18px -10px rgba(0,0,0,.8)}'
  + t('tab-icon') + '{display:block;width:34px;height:34px}' + t('tab-what') + '{display:block;font-size:10.5px;margin-top:4px}'
  + t('tab-new') + ',' + t('tab-not-sent') + '{width:58px;min-width:0;padding:6px 0 7px;font-size:32px}'
  + t('tab-word') + '{font-size:21px;letter-spacing:.14em}}'
  + '@media ' + TAB_HUGE + '{'
  + t('tab') + '{top:' + middle(HUGE) + ';width:' + HUGE.w + 'px;padding:26px 0;gap:20px}'
  + t('tab-icon') + '{width:58px;height:58px}' + t('tab-what') + '{font-size:16px}'
  + t('tab-new') + ',' + t('tab-not-sent') + '{width:106px;font-size:54px}'
  + t('tab-word') + '{font-size:35px}}'
  // the page: data-tab-room="wide" uses the whole window, "page" stops at its own width
  + '@media screen and (min-width:' + TAB_BIG_FROM + 'px){main[data-tab-room="wide"]{padding-right:' + BIG.room + 'px}}'
  + '@media screen and (min-width:' + TAB_BIG_FROM + 'px) and (max-width:' + (PAGE_END - 1) + 'px){main[data-tab-room="page"]{padding-right:' + BIG.room + 'px}}'
  + '@media screen and ' + TAB_HUGE + '{main[data-tab-room="wide"]{padding-right:' + HUGE.room + 'px}}';

// GET THE PHONE APP stands right above it. Beside the small tab it is the narrow one it was; above the big one its words lie flat, so that
// both fit on the screen of a laptop.
function above(s) { return 'calc(50% + ' + (s.half + 8) + 'px)'; }
export var PHONE_TAB_CSS = '[data-get-app="tab"]{bottom:calc(58% + 8px);padding:12px 6px}[data-get-app="tab"] span{writing-mode:vertical-rl;font-size:11px;letter-spacing:.16em}'
  + '@media (min-width:' + TAB_BIG_FROM + 'px){[data-get-app="tab"]{bottom:' + above(BIG) + ';width:' + BIG.w + 'px;padding:8px 3px}[data-get-app="tab"] span{writing-mode:horizontal-tb;display:block;font-size:12px;line-height:1.3;letter-spacing:.04em}}'
  + '@media ' + TAB_HUGE + '{[data-get-app="tab"]{bottom:' + above(HUGE) + ';width:' + HUGE.w + 'px;padding:12px 6px}[data-get-app="tab"] span{font-size:18px}}';

// What the tab says. rows = my conversations, asks = the agreements that wait for my answer, answered = { agreement: true } (the ones I
// just answered here). The tab is only there while Messages is closed, so nothing counts as "on the screen".
//   waits  conversations with a message I neither opened nor acknowledged, or with an agreement I have to answer; one with both counts once
//   news   the ones where a message waits that is more than the agreement itself (r.news.asks = the messages that only ask for my answer)
//   fresh  conversations with something I did not open yet (acknowledged ones too)
//   ask    the agreement to open when nothing but agreements waits
// v55.83-ALW — waiting = the list "Messages waiting for you" as it shows in Messages and on Home (null = not known yet): then waits is
// exactly the number of its lines, so the tab blinks as well for a message that was opened and has no answer yet.
export function tabState(rows, asks, answered, waiting) {
  var low = function (v) { return String(v || '').toLowerCase(); };
  var seen = {}; var news = 0; var fresh = 0; var asksIn = {};
  var open = (asks || []).filter(function (a) { return a && !a.ended && (answered || {})[a.id] !== true; });
  open.forEach(function (a) { var k = low(a.chat) || 'agreement ' + low(a.id); asksIn[k] = true; seen[k] = true; });
  (rows || []).forEach(function (r) {
    if (!r) { return; }
    if (r.fresh > 0) { fresh++; }
    if (r.news) { seen[low(r.id)] = true; if (!(asksIn[low(r.id)] && Number(r.news.asks) >= Number(r.news.n))) { news++; } }
  });
  var chats = waiting ? waiting.filter(function (r) { return r.kind !== 'agreement'; }).length : 0;
  return { waits: waiting ? waiting.length : Object.keys(seen).length, news: news, fresh: fresh, ask: !news && !chats && open.length ? open[0] : null };
}
// The lines that still wait: without the agreement I just answered here. rows = null stays null (not known).
export function stillWaits(rows, answered) { return rows ? rows.filter(function (r) { return r && !(r.kind === 'agreement' && (answered || {})[r.id] === true); }) : null; }
export function waitParts(rows) {
  var all = (rows || []).filter(Boolean);
  return { fresh: all.filter(function (r) { return !r.opened; }), opened: all.filter(function (r) { return !!r.opened; }) };
}
// Home: a message stands there once. An alert about a message (or an agreement in that conversation) that is on the list is not shown beside it,
// not as completed either: it was opened, but the message still waits. The alert of 8 AM is about the same list. The alert to a manager
// about somebody else's message stays.
export function alertsBeside(list, waiting) {
  list = (list || []).filter(function (a) { return !(a && a.what === 'my_items'); }); // v55.83-AMQ: MY OPEN ITEMS stands above them, with its number
  var rows = waiting || []; if (!rows.length) { return list; }
  var on = {}; rows.forEach(function (r) { on[String(r.chat).toLowerCase()] = true; });
  return (list || []).filter(function (a) {
    if (!a) { return false; }
    if (a.what === 'messages_wait') { return false; }
    var m = a.what === 'chat_line' || a.what === 'answer_late' ? String(a.subject || '').match(/^[A-Z]{2,6}:([0-9a-f-]{36})(:[0-9]+)?(:team)?$/i) : null;
    return !m || !!m[3] || on[m[1].toLowerCase()] !== true;
  });
}
