// ============================================================
// v55.83-AEL — Max 7 Dec 2026: "I really need this easier on the eyes, more user friendly." Sibling of the AEK contrast test.
// The Hub dark skin (globals.css) turns Tailwind bg-white into a dark glass card with LIGHT text, forces LIGHT text on every
// bg-*-50 tint and on text-slate-700/800/900. So the new light validation boxes carry `hub-light`, use INLINE colours with dark
// text, and never use those classes. The real components are rendered (react-dom/server) with synthetic issues: the decision
// row sits right UNDER each issue, the answered issue shows who / when / why with "change", and the wire's "Settled at
// validation" box lists each bill's answers. Run: node __tests__/test-v55-83-ael-light-validation-contrast.js
// ============================================================
var fs = require('fs'); var path = require('path');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var React = require('react'); var renderToStaticMarkup = require('react-dom/server').renderToStaticMarkup;
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }
var failures = 0, passes = 0;
function ok(label, cond, hint) { if (cond) { passes++; console.log('✓ ' + label); } else { failures++; console.log('✗ ' + label + (hint ? ' — ' + hint : '')); } }

var BAD_CLASS = /\b(bg-white|bg-slate-50|text-slate-(?:300|400|500|600|700|800|900)|bg-(?:blue|sky|cyan|emerald|green|teal|lime|amber|yellow|orange|red|rose|pink|purple|indigo|violet|fuchsia)-50)\b/;
function badClasses(src) { var out = []; (src.match(/className="[^"]*"/g) || []).forEach(function (c) { if (BAD_CLASS.test(c)) { out.push(c); } }); return out; }
// text colours used in these boxes must be dark enough on white (no near-white / pale greys as TEXT)
var LIGHT_TEXT = /\bcolor: '#(?:e2e8f0|cbd5e1|f1f5f9|f8fafc|94a3b8|d4d4d4|e5e7eb|fef3c7|fde68a)'/;

// ── 1. the new component: hub-light roots, inline dark colours, none of the dark-skin classes
var ID = read('src/components/IssueDecisions.jsx');
ok('IssueDecisions: the issue list root carries hub-light on white with dark text', /<div className="hub-light" style=\{\{ marginTop: 10, background: '#ffffff', color: INK,/.test(ID));
ok('IssueDecisions: the "Settled at validation" box carries hub-light on white', /<div className="hub-light" style=\{\{ marginBottom: 8, padding: '8px 10px', borderRadius: 8, background: '#ffffff'/.test(ID));
ok('IssueDecisions: no bg-white / bg-*-50 / text-slate-* classes', badClasses(ID).length === 0, badClasses(ID).join(' | '));
ok('IssueDecisions: no pale text colour', !LIGHT_TEXT.test(ID), (ID.match(LIGHT_TEXT) || [''])[0]);
ok('IssueDecisions: ink is dark (#0f172a)', /var INK = '#0f172a'/.test(ID));
ok('IssueDecisions: the "Why?" box is a light input (nt-light) with dark text', /className="nt-light" style=\{\{ width: '100%', padding: '6px 8px', borderRadius: 8, color: INK, background: '#ffffff'/.test(ID));
ok('globals.css: a textarea placeholder on white is readable too', /input\.nt-light::placeholder, textarea\.nt-light::placeholder \{ color: #64748b !important; opacity: 1; \}/.test(read('src/app/globals.css')));

// ── 2. Bills → validate: the box is white + hub-light, no dark-skin classes inside it
var BT = read('src/components/BillsTab.jsx');
var a = BT.indexOf('<div className="hub-light rounded-xl p-4 mb-3" style={{ background: \'#ffffff\', border: \'1px solid #cbd5e1\', color: \'#0f172a\' }}>');
var b = BT.indexOf('{validating.err && <div', a);
var box = a > 0 && b > a ? BT.substring(a, b) : '';
ok('Bills: the validation box is white with hub-light and dark text', a > 0 && b > a);
ok('Bills: no bg-white / bg-*-50 / text-slate-* classes in the validation box', box && badClasses(box).length === 0, badClasses(box).join(' | '));
ok('Bills: no pale text colour in the validation box', box && !LIGHT_TEXT.test(box), (box.match(LIGHT_TEXT) || [''])[0]);
ok('Bills: the old amber panel and the dark "Flag for review" bar are gone', BT.indexOf("background: '#fffbeb', border: '1px solid #f59e0b'") < 0 && BT.indexOf('className="rounded bg-amber-800 px-2 py-1 font-bold text-white') < 0);
ok('Bills: "Flag for review" opens from a small link, not a big bar', box.indexOf('⚑ Something else wrong (a new charge, a freight issue)? Flag it for review…') > 0 && box.indexOf('validating.flagOpen') > 0);
ok('Bills: the issues come BEFORE the Mark validated row', box.indexOf('<IssueDecisions') > 0 && box.indexOf('<IssueDecisions') < box.indexOf('>✓ Mark validated</button>'));

// ── 3. wire pop-up, Warehouse check panels
var WP = read('src/components/WirePackagesPanel.jsx');
ok('Wire pop-up: the validate form is white with hub-light', WP.indexOf('className="hub-light rounded-lg p-3" style={{ background: \'#ffffff\', border: \'1px solid #cbd5e1\', color: \'#0f172a\', minWidth: 300 }}') > 0);
var WC = read('src/components/WarehouseCheckBox.jsx');
var fv = WC.substring(WC.indexOf('export function FirstValidation(p)'), WC.indexOf('export function FirstValidationFor('));
ok('Warehouse check: the first-validation panel is white with hub-light and dark text', /className="hub-light mt-1 rounded-lg px-3 py-2 text-\[12px\]" style=\{\{ background: '#ffffff', border: '1px solid #c7d2fe', color: '#0f172a' \}\}/.test(fv));
ok('Warehouse check: no dark-skin classes in the first-validation panel', badClasses(fv).length === 0, badClasses(fv).join(' | '));

// ── 4. rendered: the decision row is right UNDER each issue
var C = require(path.join(root, 'src/components/IssueDecisions.jsx'));
var N = require(path.join(root, 'src/lib/price-issue-notes.js'));
var flags = [
  { code: 'shipment_amount_differs', rule_id: '10021219:Nextrade Warehouse estimate', text: '1002-1219 · trucking billed $2,450.00 vs Nextrade Warehouse estimate $1,850.00 (+$600.00).', expected: 1850, actual: 2450 },
  { code: 'shipment_order_required', rule_id: '1002796', text: 'Verify the Warehouse order for 1002-796 before validating.', blocking: true, overridable: true },
  { code: 'shipment_duplicate_bill', rule_id: '10021219:b9', text: '1002-1219 already has a trucking bill (T-9).', blocking: true }];
var dec = {}; dec[N.issueKey(flags[1], 1)] = { decision: 'validated', note: 'Order from 2023, before the Hub copied the Warehouse', by_name: 'Clerk One', at: '2026-12-07T15:04:00Z' };
var html = renderToStaticMarkup(React.createElement(C.default, { flags: flags, decisions: dec, onDecide: function () {}, onDispute: function () {}, meName: 'Clerk One' }));
var t1 = html.indexOf('1. Trucking billed more than the warehouse estimate'), t2 = html.indexOf('2. This order is not in the Hub’s copy of the Warehouse (usually an older order)') /* reworded v55.83-AFX — Max 10 Dec: explain what “no Warehouse order found” means */, t3 = html.indexOf('3. This release already has a bill like this');
ok('rendered: plain words for each issue, in order (no code shown as the title)', t1 > 0 && t2 > t1 && t3 > t2 && html.indexOf('>shipment_amount_differs<') < 0);
var card1 = html.substring(t1, t2);
ok('rendered: under issue 1 — what the Hub saw, the figures, a Why? box, ✓ Validated and ✗ Disputed', card1.indexOf('trucking billed $2,450.00') > 0 && card1.indexOf('billed $2,450.00 · expected $1,850.00 · +$600.00') > 0 && card1.indexOf('<textarea') > 0 && card1.indexOf('✓ Validated') > card1.indexOf('<textarea') && card1.indexOf('✗ Disputed') > 0);
var card2 = html.substring(t2, t3);
ok('rendered: issue 2 answered — shows who, when, why and a "change" link (no Why box)', card2.indexOf('✓ Validated') > 0 && card2.indexOf(' by Clerk One') > 0 && card2.indexOf('Dec 7') > 0 && card2.indexOf('Why: “Order from 2023') > 0 && card2.indexOf('>change<') > 0 && card2.indexOf('<textarea') < 0);
var card3 = html.substring(t3);
ok('rendered: issue 3 (must be corrected) — ✓ Validated is disabled, ✗ Disputed is there', /<button type="button" disabled=""[^>]*>✓ Validated<\/button>/.test(card3) && card3.indexOf('✗ Disputed') > 0 && card3.indexOf('cannot be validated with a note') > 0);
ok('rendered: the count of answered issues is shown', html.indexOf('1 of 3 answered') > 0);
var wire = renderToStaticMarkup(React.createElement(C.SettledAtValidation, { lines: [
  { bill_id: 'b1', bill: { vendor_name: 'Example Trucking', bill_number: 'T-1' }, settled: { by_name: 'Clerk One', at: '2026-12-07T15:05:00Z', issue_decisions: [{ issue: 'Trucking billed more than the warehouse estimate', figures: 'billed $2,450.00 · expected $1,850.00 · +$600.00', decision: 'validated', note: 'Vendor agreed the extra line haul by email', by_name: 'Clerk One', at: '2026-12-07T15:04:00Z' }], changes: [{ text: 'amount lowered $2450.00 → $2300.00 (vendor agreed, Dispatcher)', by_name: 'Clerk One', at: '2026-12-07T15:03:00Z' }] } },
  { bill_id: 'b2', bill: { vendor_name: 'Example Clean', bill_number: 'C-2' }, settled: { by_name: 'Clerk Two', issue_decisions: [], changes: [] } }] }));
ok('rendered wire box: heading, the bill, each answer with why / who, and what was changed', wire.indexOf('Settled at validation — read before signing') > 0 && wire.indexOf('Example Trucking · bill T-1 — validated by Clerk One') > 0
  && wire.indexOf('✓ Validated') > 0 && wire.indexOf('Why: “Vendor agreed the extra line haul by email”') > 0 && wire.indexOf('amount lowered $2450.00 → $2300.00') > 0 && wire.indexOf('Example Clean') < 0);
ok('rendered wire box: nothing to show → no box', renderToStaticMarkup(React.createElement(C.SettledAtValidation, { lines: [{ bill_id: 'x', bill: {}, settled: null }] })) === '');

console.log('\n' + passes + ' passed, ' + failures + ' failed');
if (failures) { process.exit(1); }
