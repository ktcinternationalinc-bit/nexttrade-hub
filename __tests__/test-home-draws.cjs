// v55.83-ALQ.1 — Max 28 Dec 2026: "KTC Hub encountered an error. Can't find variable: upcomingEvents".
// A line was taken out of the older Home and a box below still used it. Reading the text of the file did not show it; drawing the page does.
//   1  the older Home is really drawn, in both of its parts, also with entries in the calendar
//   2  no file of the Hub uses a name that is neither made nor imported there (the ones known before this test are listed and may only get fewer)
// Invented people only.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:9'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test'; // no real address: nothing is read here
require('sucrase/register');
const React = global.React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.join(__dirname, '..');
let n = 0; const ok = (v, why) => { assert.ok(v, why); n += 1; };

// 1. the page, drawn. The calendar of the person is given through useState, the way the page keeps it after reading.
const file = path.join(root, 'src/components/PersonalDashboard.jsx');
const { todayET } = require('../src/lib/et-time');
const today = todayET(); const day = d => new Date(Date.parse(today + 'T12:00:00Z') + d * 86400000).toISOString().substring(0, 10);
const me = 'aaaaaaaa-0000-4000-8000-000000000001'; const other = 'aaaaaaaa-0000-4000-8000-000000000002';
const ev = (id, d, more) => Object.assign({ id, title: 'Entry ' + id, event_type: 'meeting', event_date: day(d), event_time: '10:00', time_zone: 'America/New_York', created_by: other, assigned_to: other, attendees: [] }, more);
const events = [ev('one', 0, { attendees: [me] }), ev('two', 1, { attendees: [me] }), ev('three', 6, { created_by: me }), ev('four', 2), ev('five', 3, { attendees: [me], declined_by: [me] })];
const Home = require('../src/components/PersonalDashboard').default;
const props = x => Object.assign({ user: { id: me }, userProfile: { id: me, name: 'Dana', role: 'user' }, isAdmin: false, isSuperAdmin: false, invoices: [], customers: [], navigate() {}, fE: v => String(v), users: [{ id: me, name: 'Dana' }, { id: other, name: 'Sam' }], onOpenEvent() {} }, x);
const draw = x => renderToStaticMarkup(React.createElement(Home, props(x)));
for (const part of ['ai', 'rest', 'both', undefined]) { for (const boss of [false, true]) { ok(typeof draw({ renderSection: part, isAdmin: boss, isSuperAdmin: boss }) === 'string', 'drawn: ' + part); } }
ok(draw({ renderSection: 'rest' }).includes('0 in the next 7 days'), 'nothing in the calendar');
const real = React.useState; let given = 0;
const source = fs.readFileSync(file, 'utf8');
const place = source.split('useState(').slice(1).findIndex((_, i) => source.split('useState(').slice(0, i + 1).join('useState(').endsWith('const [events, setEvents] = '));
ok(place >= 0, 'the page keeps its calendar entries in "events"');
React.useState = v => { const r = real(v); given += 1; return given === place + 1 ? [events, r[1]] : r; };
let html = ''; try { delete require.cache[file]; const Again = require('../src/components/PersonalDashboard').default; given = 0; html = renderToStaticMarkup(React.createElement(function Only() { return Again(props({ renderSection: 'rest' })); })); } finally { React.useState = real; }
ok(html.includes('2 in the next 7 days'), 'mine in the next 7 days, without what I said no to and without what is not mine');
ok(html.includes('Entry one') && !html.includes('Entry two'), 'the list below stays the list of today');

// 2. a fault in one part of Home does not stop the whole Hub
const page = fs.readFileSync(path.join(root, 'src/app/page.jsx'), 'utf8');
const mounts = page.split('<PersonalDashboard ').slice(0, -1);
ok(mounts.length === 2 && mounts.every(b => b.slice(-240).includes('<SafeSection label="This part of Home">')), 'both parts stand in their own frame');

// 3. names that do not exist, in every file
const B = path.join(root, 'node_modules/next/dist/compiled/babel');
const parser = require(B + '/parser'); const traverse = require(B + '/traverse').default;
const KNOWN = new Set(Object.getOwnPropertyNames(globalThis).concat(('window document navigator localStorage sessionStorage location history alert confirm prompt fetch FileReader Image Notification Audio AudioContext MediaRecorder MediaSource SpeechSynthesisUtterance speechSynthesis '
  + 'IntersectionObserver ResizeObserver MutationObserver requestAnimationFrame cancelAnimationFrame getComputedStyle matchMedia DOMParser Node Element HTMLElement KeyboardEvent MouseEvent CustomEvent XMLHttpRequest ClipboardItem EventSource Worker caches createImageBitmap '
  + 'require module exports process Buffer global __dirname __filename arguments undefined').split(' ')));
// Known before 28 Dec 2026, each to be repaired by itself. A repaired one is taken off this list.
const OLD = ['src/app/api/accounting/wire-packages/route.js alreadyOn', 'src/app/page.jsx profile', 'src/components/AIGreeter.jsx fmtET', 'src/components/AIGreeter.jsx fireStop', 'src/components/DailyLogTab.jsx setFormData',
  'src/components/InventoryOverview.jsx stats', 'src/components/InventoryReceiving.jsx load'];
const EGYPT_RULES = 'src/components/EgyptBankTab.jsx ';
const EGYPT = ['rulesModalOpen', 'canManageNormalRules', 'setRulesModalOpen', 'openRuleEditor', 'ruleBusy', 'applyRules', 'applyingRules', 'canManagePrivateRules', 'rules', 'deleteRule', 'ruleEditOpen', 'ruleDraft', 'setRuleEditOpen', 'setRuleDraft', 'saveRule'];
const allowed = new Set(OLD.concat(EGYPT.map(k => EGYPT_RULES + k)));
const missing = [];
const look = (code, name) => { const ast = parser.parse(code, { sourceType: 'unambiguous', allowReturnOutsideFunction: true, plugins: ['jsx'] }); const out = []; traverse(ast, { Program(q) { for (const k of Object.keys(q.scope.globals)) { if (!KNOWN.has(k)) { out.push(name + ' ' + k); } } q.stop(); } }); return out; };
ok(look('export default function A() { return <b>{gone.length}</b>; }', 'x').join() === 'x gone', 'the check itself sees such a name');
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { walk(p); } else if (/\.(jsx?|mjs|cjs)$/.test(e.name)) { missing.push(...look(fs.readFileSync(p, 'utf8'), path.relative(root, p).split(path.sep).join('/'))); } } };
walk(path.join(root, 'src'));
const fresh = missing.filter(m => !allowed.has(m));
ok(fresh.length === 0, 'used but never made: ' + fresh.join(' | '));
console.log(n + ' passed, 0 failed');
