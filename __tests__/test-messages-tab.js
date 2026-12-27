// The Messages tab on the right edge — v55.83-ALD.
// Max 27 Dec 2026: "I need the message tab that's on the right-hand side there to be more prevalent. So when you're on your computer, you could
// see it much bigger on the side. It's too small. And then when there's something that's awaiting your acknowledgement ... it should be blinking."
// PROVES (the REAL rules and the REAL drawing; invented people, no network, no live data):
//   1. what waits: messages and agreements, one conversation counted once, what is answered no longer; 2. how the tab looks and what it says;
//   3. its sizes, the room the page leaves and the phone-app tab above it; 4. the pages that use it, What's New and the runner list.
// Pressing it, and the tab while Messages runs: test-message-boxes.js and test-agreements.js.
//   node __tests__/test-messages-tab.js
var fs = require('fs'); var path = require('path');
require('sucrase/register');
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 500) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
var React = require('react'); var S = require('react-dom/server');
var T = require(path.join(ROOT, 'src/lib/side-tabs.js')); var HC = require(path.join(ROOT, 'src/components/HubChats.jsx')); var G = require(path.join(ROOT, 'src/components/GetPhoneApp.jsx'));
var draw = function (c, p) { return S.renderToStaticMarkup(React.createElement(c, p)); };

console.log('\n1. What waits');
var C1 = 'aaaaaaaa-1111-4111-8111-111111111111', C2 = 'bbbbbbbb-2222-4222-8222-222222222222', C3 = 'cccccccc-3333-4333-8333-333333333333';
var row = function (id, fresh, news) { return { id: id, fresh: fresh, news: news || null }; };
var say = function (rows, asks, done) { var s = T.tabState(rows, asks, done); return [s.waits, s.news, s.fresh, s.ask ? s.ask.id : null].join(' '); };
check('nothing: nothing waits', say([], []) === '0 0 0 ' && say(null, null) === '0 0 0 ' && say([row(C1, 0)], []) === '0 0 0 ');
check('a message I neither opened nor acknowledged waits', say([row(C1, 2, { n: 2, top: 9 }), row(C2, 0)], []) === '1 1 1 ');
check('acknowledged but not opened: new, and nothing waits', say([row(C1, 1)], []) === '0 0 1 ');
check('an agreement waits for my answer: it counts, and it is the one that opens', say([row(C1, 0)], [{ id: 'a1', chat: C1 }]) === '1 0 0 a1');
check('its message in the conversation is the same matter: still only the agreement', say([row(C1, 1, { n: 1, top: 9, asks: 1 })], [{ id: 'a1', chat: C1.toUpperCase() }]) === '1 0 1 a1');
check('another message beside it: one conversation, and Messages opens', say([row(C1, 2, { n: 2, top: 9, asks: 1 })], [{ id: 'a1', chat: C1 }]) === '1 1 1 ');
check('two conversations and an agreement in a third: three', say([row(C1, 1, { n: 1, top: 3 }), row(C2, 1, { n: 1, top: 4 })], [{ id: 'a1', chat: C3 }]) === '3 2 2 ');
check('answered here just now, or only an ending to look at: it does not wait', say([], [{ id: 'a1', chat: C1 }, { id: 'a2', chat: C2, ended: 'agreed' }], { a1: true }) === '0 0 0 ');
check('the oldest agreement is the one that opens', say([], [{ id: 'a1', chat: C1 }, { id: 'a2', chat: C2 }], { a1: true }) === '1 0 0 a2' && say([], [{ id: 'a1', chat: C1 }, { id: 'a2', chat: C2 }]) === '2 0 0 a1');

console.log('\n2. How it looks');
var words = function (h) { return h.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'); };
var quiet = draw(HC.ChatsTab, { count: 0 }); var wait = draw(HC.ChatsTab, { count: 5, waits: 2 }); var news = draw(HC.ChatsTab, { count: 3 }); var lost = draw(HC.ChatsTab, { count: 0, notSent: true });
check('nothing waits: solid gold, steady, no number', /background:#f5b800/.test(quiet) && quiet.indexOf('data-hub-blink') < 0 && quiet.indexOf('tab-new') < 0 && words(quiet) === '|MESSAGES|', words(quiet));
check('something waits: the whole tab blinks, and says how many', /<button[^>]*data-hub-blink="tab"/.test(wait) && words(wait) === '|2|WAITING|MESSAGES|' && /aria-label="Messages, 2 waiting for you"/.test(wait), words(wait));
check('without movement it stays red', /<button[^>]*background:#ff5d5d/.test(wait));
check('acknowledged, not opened: gold, steady, with the number', news.indexOf('data-hub-blink') < 0 && words(news) === '|3|NEW|MESSAGES|' && /aria-label="Messages, 3 new"/.test(news));
check('a message of mine did not go out: the mark, and it says so', words(lost) === '|!|MESSAGES|' && /title="A message was not sent: press here"/.test(lost));
check('more than 99', words(draw(HC.ChatsTab, { waits: 140 })) === '|99+|WAITING|MESSAGES|');
var hc = rd('src/components/HubChats.jsx');
check('it blinks red and gold about once a second, and not for a person who asks for less movement', /@keyframes hub-chats-tab\{0%,55%\{background:#ff5d5d\}56%,100%\{background:#f5b800\}\}/.test(hc) && /\[data-hub-blink="tab"\]\{animation:hub-chats-tab 1\.1s step-end infinite\}/.test(hc) && /prefers-reduced-motion: reduce\)\{\[data-hub-blink\]\{animation:none\}\}/.test(hc));

console.log('\n3. Its size and the room for it');
var css = T.MESSAGES_TAB_CSS;
check('every rule closes', [css, T.PHONE_TAB_CSS].every(function (c) { return c.split('{').length === c.split('}').length; }));
check('on a phone it keeps its size; from 1024 on it is 72 wide, on a very wide screen 120', css.indexOf('{top:42%;width:33px;') > 0 && /@media \(min-width:1024px\)\{\[data-hub-chats="tab"\]\{top:calc\(50% - 145px\);width:72px/.test(css) && /@media \(min-width:2200px\) and \(min-height:900px\)\{\[data-hub-chats="tab"\]\{top:calc\(50% - 231px\);width:120px/.test(css));
check('the page leaves more room than the tab is wide; a page with its own width only while the tab would lie over it', /min-width:1024px\)\{main\[data-tab-room="wide"\]\{padding-right:84px\}\}/.test(css) && /max-width:1589px\)\{main\[data-tab-room="page"\]\{padding-right:84px\}\}/.test(css) && /main\[data-tab-room="wide"\]\{padding-right:132px\}/.test(css));
check('printed pages leave no room', css.split('main[').length - 1 === 3 && css.split('@media screen and').length - 1 === 3);
var phone = draw(G.GetPhoneTab, { onClick: function () {} });
check('GET THE PHONE APP stands 8 above it at every size', T.PHONE_TAB_CSS.indexOf('bottom:calc(58% + 8px)') > 0 && T.PHONE_TAB_CSS.indexOf('bottom:calc(50% + 153px)') > 0 && T.PHONE_TAB_CSS.indexOf('bottom:calc(50% + 239px)') > 0 && /GET THE PHONE APP/.test(phone));

console.log('\n4. Where it is used');
var pg = rd('src/app/page.jsx'); var run = rd('scripts/run-accounting-bank-regression.js');
check('the page says whether it uses the whole window: the warehouse and the wide view', /<main role="main"[^>]*data-tab-room=\{tab === 'ntwarehouse' \|\| tab === 'ntwarehouse-staging' \|\| pageIsWide\(tab, acctSub, wideView\) \? 'wide' : 'page'\}/.test(pg));
check('the rule for the room is only there together with the tab', hc.indexOf('<style>{BLINK + PHONE_BOXES + MESSAGES_TAB_CSS}</style>') > 0 && pg.indexOf('MESSAGES_TAB_CSS') < 0);
check('What’s New tells it', /v55\.83-ALD/.test(rd('src/components/WhatsNewWidget.jsx')));
check('the runner list has this test', run.indexOf('test-messages-tab.js') > 0);
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0;
