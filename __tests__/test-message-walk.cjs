// v55.83-AMO: Previous and Next in Messages (Max 30 Dec 2026). Invented people and words.
require('sucrase/register');
const React = global.React = require('react'); const { renderToStaticMarkup } = require('react-dom/server');
const { walkOrder, keepWalk, walkAt } = require('../src/lib/message-walk'); const { default: ChatWalk, WALK_CSS } = require('../src/components/ChatWalk');
const fs = require('fs'), path = require('path'); const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
let bad = 0, n = 0; const ok = (name, v, i) => { n++; if (!v) { bad++; console.log('  ✗ ' + name, i === undefined ? '' : JSON.stringify(i).slice(0, 300)); } else console.log('  ✓ ' + name); };
const id = x => ('0' + x).slice(-1).repeat(8) + '-1111-4111-8111-111111111111';
const row = (x, open = true) => ({ id: id(x), open }); const list = [row(1), row(2), row(3), row(4), row(5, false), row(6, false)];
const waits = [{ kind: 'agreement', chat: id(2), id: 'z' }, { kind: 'chat', chat: id(3).toUpperCase() }, { kind: 'chat', chat: id(1) }];
const is = (a, b) => JSON.stringify(a) === JSON.stringify(b.map(id));

const o = walkOrder(list, waits);
ok('the order of the list: what waits first, then the other open ones', is(o.open, [3, 1, 2, 4]), o.open);
ok('the closed ones are a round of their own', is(o.closed, [5, 6]));
ok('not known what waits: the list as it is', is(walkOrder(list, null).open, [1, 2, 3, 4]));
ok('a line that waits for a conversation that is not in the list is left out', is(walkOrder(list, [{ kind: 'chat', chat: id(9) }]).open, [1, 2, 3, 4]));

let w = keepWalk(null, list, waits, id(3)); let a = walkAt(w, id(3));
ok('first one: no Previous, Next is the second', a.n === 1 && a.of === 4 && a.prev === null && a.next === id(1) && a.open);
// it was read: it no longer waits, and somebody wrote in 4, so the list looks different now
const later = [row(4), row(1), row(2), row(3), row(5, false), row(6, false)];
w = keepWalk(w, later, [{ kind: 'chat', chat: id(1) }], id(1)); a = walkAt(w, id(1));
ok('read on the way: Next does not jump, Previous goes back to where I was', a.n === 2 && a.prev === id(3) && a.next === id(2), a);
w = keepWalk(w, later.map(r => r.id === id(1) ? row(1, false) : r), [], id(1)); a = walkAt(w, id(1));
ok('I closed it: it keeps its place, and Next goes on with the open ones', a.n === 2 && a.of === 4 && a.next === id(2) && a.open);
w = keepWalk(w, [row(7)].concat(later), [], id(2)); a = walkAt(w, id(2));
ok('a new conversation comes at the end, so Next reaches it', is(w.ids, [3, 1, 2, 4, 7]) && a.n === 3 && a.of === 5);
w = keepWalk(w, later.filter(r => r.id !== id(4)), [], id(2));
ok('a deleted one is gone', is(w.ids, [3, 1, 2]) && walkAt(w, id(2)).next === null);
ok('the last one: no Next', walkAt(w, id(2)).n === 3 && walkAt(w, id(2)).prev === id(1));
w = keepWalk(w, later, [], id(6)); a = walkAt(w, id(6));
ok('a closed one was opened: the closed round, and it says so', is(w.ids, [5, 6]) && a.open === false && a.n === 2 && a.next === null);
ok('one that is not in the list (yet): no buttons', keepWalk(null, later, [], id(9)) === null && walkAt(null, id(9)) === null);
ok('its own list is never changed', is(list.map(r => r.id), [1, 2, 3, 4, 5, 6]));

const draw = at => renderToStaticMarkup(React.createElement(ChatWalk, { at, onGo: () => {} }));
const mid = draw({ n: 3, of: 27, open: true, prev: id(1), next: id(2) }), first = draw({ n: 1, of: 27, open: true, prev: null, next: id(2) });
ok('both buttons, in two languages, and where I am', /Previous/.test(mid) && /السابقة/.test(mid) && /Next/.test(mid) && /التالية/.test(mid) && />3 of 27</.test(mid) && !/disabled/.test(mid));
ok('at the first one Previous is off, Next is not', /data-hub-chats="walk-prev" disabled/.test(first) && !/data-hub-chats="walk-next" disabled/.test(first));
ok('the closed round says closed', /2 of 2 closed/.test(draw({ n: 2, of: 2, open: false, prev: id(1), next: null })));
ok('one conversation only: nothing to walk through', draw({ n: 1, of: 1, open: true, prev: null, next: null }) === '' && draw(null) === '');
ok('big enough for a thumb', /min-height:44px/.test(mid) && /38px/.test(WALK_CSS));
const hc = src('src/components/HubChats.jsx');
ok('it stands on top of every conversation, and opens it the way a line of the list does', hc.includes('<ChatWalk at={steps} onGo={openChatHere} />\n        {bodyView}') && hc.includes('<style>{WALK_CSS}</style>'));
ok('the list and a closed panel forget the order, a form over a conversation keeps it', /if \(!s\.panel \|\| view === 'list' \|\| view === 'new'\) \{ walk\.current = null; \}/.test(hc));
console.log('\n' + (n - bad) + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
