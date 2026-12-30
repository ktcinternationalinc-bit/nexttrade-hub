// v55.83-AMI: the messages of a conversation stay readable on a small screen. Before, the red box of a problem took the whole window. Invented people and words.
require('sucrase/register');
const React = global.React = require('react'); const { renderToStaticMarkup } = require('react-dom/server');
const { ProblemStrip, startsShort, SHORT_WINDOW } = require('../src/components/ChatProblem'); const HC = require('../src/components/HubChats');
const fs = require('fs'), path = require('path'); const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
let bad = 0, n = 0; const ok = (name, v, i) => { n++; if (!v) { bad++; console.log('  ✗ ' + name, i === undefined ? '' : JSON.stringify(i).slice(0, 300)); } else console.log('  ✓ ' + name); };
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', N = { [A]: 'Boss', [B]: 'Sam', [C]: 'Lee' };
const at = '2026-12-29T15:00:00Z', no = () => {};
const pr = x => Object.assign({ id: 1, by: A, person: B, from: at, people: [{ person: B, from: at }], solved: null, check: { bill: 'x', keys: ['bill_extra'], line: 1 } }, x);
const strip = (me, x, p) => renderToStaticMarkup(React.createElement(ProblemStrip, Object.assign({ problem: pr(p), boss: me === A, owner: me === A, me, nameOf: v => N[v], fmtWhen: () => '10:00 AM', people: me === A ? [{ id: B, name: 'Sam' }, { id: C, name: 'Lee' }] : [], onMark: no }, x)));
const has = (h, k) => h.includes('data-hub-chats="' + k + '"');

const whole = strip(C, { short: false }), lee = strip(C, { short: true }), sam = strip(B, { short: true }), boss = strip(A, { short: true }), bossAll = strip(A, { short: false });
ok('high window: the whole box as before, and Less folds it', has(whole, 'problem-check') && has(whole, 'problem-solve') && has(whole, 'problem-fold') && /Less ▴/.test(whole));
ok('small window: what it is and who is responsible stay', /Problem not solved/.test(lee) && /Responsible: Sam/.test(lee) && /data-short="1"/.test(lee));
ok('small window: the long explanation stands under More', !has(lee, 'problem-check') && /More ▾/.test(lee) && /المزيد/.test(lee));
ok('somebody who is not responsible is not led to press "It is solved" to get rid of the box', !has(lee, 'problem-solve'));
ok('the responsible person keeps the button', has(sam, 'problem-solve') && has(sam, 'problem-fold') && !has(sam, 'problem-check'));
ok('the owner keeps it too, the other buttons stand under More', has(boss, 'problem-solve') && !has(boss, 'problem-off') && !has(boss, 'problem-who-else') && has(bossAll, 'problem-off') && has(bossAll, 'problem-who-else'));
const waits = { solved: { at, by: B, how: 'waiting' } };
ok('waiting to be confirmed, small window: the owner still has both answers', ['problem-confirm', 'problem-again', 'problem-fold'].every(k => has(strip(A, { short: true }, waits), k)));
ok('waiting, for the others: one badge, the words, More', /Waiting to be confirmed/.test(strip(C, { short: true }, waits)) && has(strip(C, { short: true }, waits), 'problem-fold'));
ok('without a window (on the server) nothing is folded', startsShort() === false && !/data-short="1"/.test(strip(C, {})));
global.window = { innerHeight: 625 }; ok('a laptop starts short', startsShort() && /data-short="1"/.test(strip(C, {})));
global.window = { innerHeight: SHORT_WINDOW }; ok('a high window does not', !startsShort() && /data-short="0"/.test(strip(C, {}))); delete global.window;

const lines = [1, 2, 3].map(i => ({ id: i, chat_id: 'x', person_id: [A, B, C][i % 3], body: 'Line ' + i, at, kind: 'text' }));
const view = renderToStaticMarkup(React.createElement(HC.ChatThreadView, { chat: { id: 'x', people: [A, B, C], subject: 'Test' }, me: C, nameOf: v => N[v], fmtWhen: () => '10:00', lines, members: [], marks: [], open: true, text: '', onText: no, onSend: no, onClose: no, onWindow: no, onBack: no, onAddFiles: no, files: [], canFiles: true }));
const box = view.match(/data-hub-chats="lines" style="([^"]*)"/);
ok('the messages always keep a part of the height', HC.THREAD_LINES >= 120 && !!box && box[1].includes('min-height:' + HC.THREAD_LINES + 'px') && /flex:1 1 0/.test(box[1]), box && box[1]);
ok('when nothing more fits, the window itself scrolls: nothing is out of reach', /data-hub-chats="thread" style="[^"]*overflow-y:auto/.test(view));
ok('the help lines go on a small window, the buttons stay', /max-height:820px/.test(HC.THREAD_CSS) && /close-words/.test(HC.THREAD_CSS) && /alert-words/.test(HC.THREAD_CSS) && !/close-window|close-chat/.test(HC.THREAD_CSS) && has(view, 'alert-words') && has(view, 'close-words') && has(view, 'close-window'));
ok('the page really uses these rules', src('src/components/HubChats.jsx').includes('<style>{THREAD_CSS}</style>'));
// v55.83-AMU: the words of the one list over a message are one line on a small window
const WS = require('../src/components/WaitStrip.jsx'); const resp = p => renderToStaticMarkup(React.createElement(WS.YouAreResponsible, p || {}));
ok('a small window: one line, English and Arabic, and the rest one press away', /data-folded="1"/.test(resp({ short: true })) && /You are responsible/.test(resp({ short: true })) && /until it is closed/.test(resp({ short: true })) && /dir="rtl"/.test(resp({ short: true })) && />This stays on your list/.test(resp({ short: true })) === false);
ok('a high window: all of it', /data-folded="0"/.test(resp({ short: false })) && /A reply or Acknowledge does not close it/.test(resp({ short: false })));
global.window = { innerHeight: 625 }; ok('a laptop starts with the one line', /data-folded="1"/.test(resp())); delete global.window; ok('without a window (on the server) nothing is folded there', /data-folded="0"/.test(resp()));
ok('the box to write in and Urgent are lower only inside a conversation on a small window', /max-height:820px\).*\[data-hub-chats="thread"\] textarea.*urgent-choice/.test(HC.THREAD_CSS));
ok('the name on the top left: KTC LIVE HUB', /<h1[^>]*><span className="text-emerald-400">KTC<\/span> LIVE HUB<\/h1>/.test(src('src/app/page.jsx')) && !/NEXTTRADE HUB<\/h1>/.test(src('src/app/page.jsx')));
console.log('\n' + (n - bad) + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
