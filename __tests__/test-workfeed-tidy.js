// Work feed tidy-up (Max, 5 Dec: "This whole part is so confusing ... I want the drill downs as drill downs, so I can open them up and see
// everything regarding each subject line, so I don't have to see 1,000 things ... Clear it up."). DISPLAY AND WORDING ONLY.
// The REAL work-feed-plain.js + WorkFeed.jsx (under the same in-memory hook driver as the AAA lifecycle test) + the two inbound panels
// (rendered). Checks: every group starts closed with one plain sentence; How to fix / Details are closed until pressed; the opened panels
// have a plain title, one sentence and "← Back to my work feed"; every action button that was on screen before is still there once the
// group is opened; nothing new is fetched or saved by opening and closing.
// Run: node __tests__/test-workfeed-tidy.js
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; }; // CSS layout is covered by browser tests.
function stub(file, exp) { var id = require.resolve(file); var m0 = new Module(id); m0.filename = id; m0.loaded = true; m0.exports = exp; require.cache[id] = m0; }
stub('@supabase/supabase-js', { createClient: function () { return {}; } });
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder';
// Every request stays pending: the feed on screen is the one this test puts there, and the count proves opening / closing reads nothing.
var calls = [];
// v55.83-AFI (Max 9 Dec: "I only see my stuff") — the feed shows only the tasks the person owns or backs up in Work assignments. The
// owners list here names the person on screen as owner of every task, so everything this test puts on the feed is still shown and every
// check below is unchanged. (Ownership itself is proven in test-feed-mine-egypt.js.)
var FT0 = require(path.join(root, 'src/lib/work-feed-tasks.js'));
// u-max is the BACKUP of every task, so the order on screen is still decided by priority / stuck (check 24); check 25 covers a main-person group.
function allMine(who) { var t = {}; FT0.FEED_TASKS.forEach(function (x) { t[x.key] = { primary: null, backup: who }; }); return { ok: true, tasks: t, names: {} }; }
stub(path.join(root, 'src/lib/hub-fetch.js'), { hubFetch: function (url) { calls.push(url); if (url.indexOf('/api/work-feed/assignments') >= 0) { return Promise.resolve({ status: 200, json: function () { return Promise.resolve(allMine('u-max')); } }); } return new Promise(function () {}); } });
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
console.log('Work feed tidy-up — closed headings with one plain sentence, How to fix behind a fold, Back on every opened panel');

var PL = require(path.join(root, 'src/lib/work-feed-plain.js'));
var T = require(path.join(root, 'src/lib/work-feed-tasks.js'));
var F = require(path.join(root, 'src/lib/work-feed.js'));
var W = require(path.join(root, 'src/lib/waiting-list.js'));
var PW = require(path.join(root, 'src/lib/profitability-work-feed.js'));

// ── 1. one plain sentence for EVERY group key ──
var keys = new Set(T.FEED_TASKS.map(function (t) { return t.key; }));
F.INBOUND_FEED_KEYS.concat(PW.COST_FEED_KEYS, T.ORDER_FEED_KEYS, [T.SHIPPING_QUOTE_TASK, 'invoice_bank']).forEach(function (k) { keys.add(k); });
var bills = [
  { id: 'b1', vendor_name: 'Kronos', bill_number: '14746', status: 'OPEN', record_status: 'active', validation_status: 'pending', created_at: '2026-11-20', due_date: '2026-12-10', total_amount: 500, open: 500 },
  { id: 'b2', vendor_name: 'AMB', bill_number: '900', status: 'OPEN', record_status: 'active', validation_status: 'pending', price_check_status: 'flagged', created_at: '2026-11-26', due_date: '2026-12-01', total_amount: 80, open: 80 },
  { id: 'b3', vendor_name: 'NexPac', bill_number: '14743', status: 'OPEN', record_status: 'active', validation_status: 'validated', created_at: '2026-11-01', due_date: '2026-11-25', total_amount: 1000, open: 1000 }
];
var wires = [
  { id: 'w1', label: 'W-12', payee_name: 'RTM', status: 'awaiting_1st', created_at: '2026-11-26', bills: 2, total: 300 },
  { id: 'w2', label: 'W-13', payee_name: 'NextTrade', status: 'ready_to_send', created_at: '2026-11-26', bills: 1, total: 50 }
];
var funding = [{ id: 'f1', payee: 'RTM', date: '2026-11-01', amount: 1000, used: 400, remaining: 600 }];
var waiting = W.waitingFor({ bills: bills, wires: wires, funding: funding, perms: { bills: true, prepare: true, signoff: true, send: true }, userId: 'me', today: '2026-11-27' });
waiting.sections.forEach(function (s) { keys.add(s.key); });
var WAIT_KEYS = ['bill_flags', 'bill_validate', 'bill_ready', 'wire_fix', 'wire_sign', 'wire_send', 'wire_bank', 'wire_proof', 'transfer_unused'];
WAIT_KEYS.forEach(function (k) { keys.add(k); });
var words = function (s) { return s.trim().split(/\s+/).length; };
var missing = [...keys].filter(function (k) { return typeof PL.GROUP_PLAIN[k] !== 'string' || !PL.GROUP_PLAIN[k].trim(); });
check('01: every group key (' + keys.size + ': work-feed-tasks, Waiting-for-me sections, invoices, costs, Warehouse, orders, inbound) has a plain sentence', missing.length === 0, missing);
var long = [...keys].filter(function (k) { return PL.GROUP_PLAIN[k] && words(PL.GROUP_PLAIN[k]) >= 25; });
check('02: each sentence is under 25 words', long.length === 0, long.map(function (k) { return k + ':' + words(PL.GROUP_PLAIN[k]); }));
var jargon = [...keys].filter(function (k) { return /cost mapping|evidence|receipt|allocation|silo/i.test(PL.GROUP_PLAIN[k] || ''); });
check('03: no jargon in them (cost mapping / evidence / receipt / allocation / silo)', jargon.length === 0, jargon);
check('04: no stray sentence for a key that does not exist', Object.keys(PL.GROUP_PLAIN).every(function (k) { return keys.has(k); }), Object.keys(PL.GROUP_PLAIN).filter(function (k) { return !keys.has(k); }));
check('05: the inbound sentence says what it is and why it matters (estimate, 2¢ per lb)', /no trucking bill/.test(PL.GROUP_PLAIN.inbound_bill_missing) && /2¢ per lb/.test(PL.GROUP_PLAIN.inbound_bill_missing));
check('06: work-feed-plain.js is pure wording (no imports, no fetch, no amounts computed)', !/^\s*import /m.test(fs.readFileSync(path.join(root, 'src/lib/work-feed-plain.js'), 'utf8')) && !/fetch\(|supabase/.test(fs.readFileSync(path.join(root, 'src/lib/work-feed-plain.js'), 'utf8')));

// ── 2. helpers: status block, owner words, compact line, steps once per group ──
check('07: status block: red STUCK when anything is stuck, amber WAITING when an item waits a day or the list is not refreshed, else OPEN',
  PL.groupTone({ items: [{ stuck: true }, { stuck: true }, {}] }).label === '2 STUCK' && PL.groupTone({ items: [{ stuck: true }] }).tone === 'stuck'
  && PL.groupTone({ items: [{ age: 3 }] }).tone === 'waiting' && PL.groupTone({ stale: true, items: [{}] }).tone === 'waiting'
  && PL.groupTone({ items: [{ age: 0 }] }).tone === 'open' && PL.groupTone(null).tone === 'open');
check('08: owner words: "No owner yet" when nobody is assigned; nothing claimed when assignments could not be read',
  PL.ownerWords('Owner: not assigned') === 'No owner yet' && PL.ownerWords('') === '' && PL.ownerWords('Owner: you') === 'Owner: you');
var inboundItem = { key: 'inbound_bill_missing:nextrade-live:2067', group: 'inbound_bill_missing', state: 'bill_not_linked', tier: 'mapping', title: 'Load 2067 - bill not linked to this load',
  issue: 'Load 2067 - received 2026-06-05, bonded: 36,182 lb has no trucking bill linked. Profit is using the estimate ($723.64) instead. A bill that may be for this load is entered but not linked: K-1 (Kronos).',
  steps: ['Press Go resolve - Bills opens.', 'Open the bill named here and check it is for this load.', 'Link it to load 2067. When the whole load is covered it leaves this list.'],
  todo: 'Link the trucking bill to load 2067.', amount: '$723.64 estimate', chip: 'in shipped orders', stuck: true, priority: 'high', weight_lb: 36182.4,
  receipt: { source: 'nextrade-live', id: '2067', date: '2026-06-05', bonded: true, reference: null },
  target: { kind: 'inbound_cost_mapping', source: 'nextrade-live', receipt_id: '2067', candidate_bill_ids: ['k1'] } };
var fact = PL.rowFact(inboundItem, new Date('2026-12-05T12:00:00Z'));
check('09: an inbound load is ONE compact line: "Load 2067 · received 5 Jun · 36,182 lb · …"; the long explanation moves behind How to fix',
  /^Load 2067 · received 5 Jun · 36,182 lb · a possible bill is entered, not tied yet$/.test(fact.text) && fact.explanation === inboundItem.issue, fact);
check('10: a short issue stays as it is (nothing hidden for nothing)', PL.rowFact({ issue: 'W-12 → RTM: waiting for your signature.' }).text === 'W-12 → RTM: waiting for your signature.' && PL.rowFact({ issue: 'W-12 → RTM: waiting for your signature.' }).explanation === '');
var sharedGroup = { key: 'bill_validate', items: [{ steps: ['a', 'b'] }, { steps: ['a', 'b'] }] };
check('11: steps shared by every item are shown ONCE for the group, and an item with the same steps has no own How to fix',
  PL.groupSteps(sharedGroup).shared === true && PL.groupSteps(sharedGroup).steps.join() === 'a,b' && PL.itemHelp({ issue: 'x', steps: ['a', 'b'] }, PL.groupSteps(sharedGroup)) === null);
var mixed = { key: 'inbound_bill_missing', items: [inboundItem, Object.assign({}, inboundItem, { steps: ['other'] })] };
check('12: when items differ, the group shows its plain guide and each item keeps its own steps behind its How to fix',
  PL.groupSteps(mixed).shared === false && PL.groupSteps(mixed).steps.length === 3 && PL.itemHelp(inboundItem, PL.groupSteps(mixed)).steps.join('|') === inboundItem.steps.join('|'));

// ── 3. the panels a button opens: plain title, one sentence, ← Back to my work feed ──
var React = require(path.join(root, 'node_modules/react')); var RS = require(path.join(root, 'node_modules/react-dom/server'));
var IP = require(path.join(root, 'src/components/InboundCostMappingsPanel.jsx'));
var OP = require(path.join(root, 'src/components/InboundOrderEvidencePanel.jsx'));
function html(el) { try { return RS.renderToString(el); } catch (e) { return 'CRASH ' + e.message; } }
var intro = PL.inboundIntro(inboundItem);
var hIn = html(React.createElement(IP.default, { userProfile: { id: 'me' }, from: '2026-01-01', to: '2026-12-05', focusTarget: inboundItem.target, onClose: function () {}, intro: intro, backLabel: PL.BACK_TO_FEED, ordersIntro: PL.PALLET_LINKS_INTRO }));
check('13: trucking-bill panel from the feed: plain title + one sentence + "← Back to my work feed" (same guarded close as the X)',
  hIn.indexOf('CRASH') < 0 && hIn.indexOf('data-testid="feed-panel-back"') > 0 && hIn.indexOf('← Back to my work feed') > 0 && hIn.indexOf('Tie a trucking bill to load 2067') > 0 && hIn.indexOf('2¢ per lb') > 0, hIn.substring(0, 300));
check('14: …and the technical panel underneath is unchanged (its own title, close button, Refresh mappings)', hIn.indexOf('Inbound trucking allocations') > 0 && hIn.indexOf('Close inbound cost mappings') > 0 && hIn.indexOf('Refresh mappings') > 0);
check('15: the pallet links fold is labelled as an optional check', hIn.indexOf('Pallet-to-inbound links (optional check)') > 0);
var hPlain = html(React.createElement(IP.default, { userProfile: { id: 'me' }, from: '2026-01-01', to: '2026-12-05', onClose: function () {} }));
check('16: opened from Profitability (no intro / backLabel) the panel is exactly as before: no feed Back, no intro', hPlain.indexOf('feed-panel') < 0 && hPlain.indexOf('<summary>Pallet-to-inbound links</summary>') > 0, hPlain.substring(0, 200));
var hOrd = html(React.createElement(OP.default, { userProfile: { id: 'me' }, from: '2026-01-01', to: '2026-12-05', onClose: function () {}, intro: PL.PALLET_LINKS_INTRO, backLabel: PL.BACK_TO_FEED, onBack: function () {} }));
check('17: pallet links panel from the feed: one plain sentence + "← Back to my work feed"', hOrd.indexOf('data-testid="feed-panel-back"') > 0 && hOrd.indexOf('Optional check: which shipped orders used pallets') > 0 && hOrd.indexOf('Pallet-to-inbound links') > 0);
var hOrd0 = html(React.createElement(OP.default, { userProfile: { id: 'me' }, from: '2026-01-01', to: '2026-12-05', onClose: function () {} }));
check('18: …and unchanged without those props', hOrd0.indexOf('feed-panel') < 0 && hOrd0.indexOf('Close order receipt evidence') > 0);
var IPsrc = fs.readFileSync(path.join(root, 'src/components/InboundCostMappingsPanel.jsx'), 'utf8'); var OPsrc = fs.readFileSync(path.join(root, 'src/components/InboundOrderEvidencePanel.jsx'), 'utf8');
check('19: Back goes through each panel’s own close (unsaved-change and save-in-progress guards), never around it',
  IPsrc.indexOf("data-testid=\"feed-panel-back\" disabled={busy === 'save'} onClick={close}") > 0 && OPsrc.indexOf("data-testid=\"feed-panel-back\" disabled={busy === 'refresh'} onClick={() => closeThen(onBack)}") > 0
  && OPsrc.indexOf("function close() { closeThen(null); }") > 0);

// ── 4. the feed itself under the hook driver (same driver as test-v55-83-aaa-work-feed-lifecycle.js) ──
var H = { states: [], effects: [], refs: [], idx: 0, dirty: false, pending: [] };
var realUseState = React.useState, realUseEffect = React.useEffect, realUseRef = React.useRef;
React.useState = function (init) { var i = H.idx++; if (!(i in H.states)) { H.states[i] = typeof init === 'function' ? init() : init; } return [H.states[i], function (v) { H.states[i] = typeof v === 'function' ? v(H.states[i]) : v; H.dirty = true; }]; };
React.useEffect = function (fn, deps) { var i = H.idx++; var prev = H.effects[i]; var changed = !prev || !deps || deps.some(function (d, k) { return d !== prev.deps[k]; }); if (changed) { H.effects[i] = { deps: deps }; H.pending.push(fn); } };
React.useRef = function (init) { var i = H.idx++; if (!(i in H.refs)) { H.refs[i] = { current: init }; } return H.refs[i]; };
var WF = require(path.join(root, 'src/components/WorkFeed.jsx'));
var props = {}; var out = null;
function render() { H.idx = 0; H.pending = []; out = WF.WorkFeedView(props); var fx = H.pending; H.pending = []; fx.forEach(function (f) { f(); }); }
async function flush() { render(); for (var i = 0; i < 30; i++) { await new Promise(function (r) { setImmediate(r); }); if (H.dirty) { H.dirty = false; render(); i = 0; } } }
function findAll(n, pred, acc0) { acc0 = acc0 || []; if (!n || typeof n !== 'object') { return acc0; } if (Array.isArray(n)) { n.forEach(function (x) { findAll(x, pred, acc0); }); return acc0; } if (pred(n)) { acc0.push(n); } findAll(n.props && n.props.children, pred, acc0); return acc0; }
function txt(n) { if (n === null || n === undefined || typeof n === 'boolean') { return ''; } if (typeof n === 'string' || typeof n === 'number') { return String(n); } if (Array.isArray(n)) { return n.map(txt).join(''); } return txt(n.props && n.props.children); }
function byAttr(name, value) { return findAll(out, function (n) { return n.props && (value === undefined ? n.props[name] !== undefined : n.props[name] === value); }); }
function toggles(open) { return findAll(out, function (n) { return n.type === 'button' && n.props['data-feed-group-toggle'] && (open === undefined || n.props['aria-expanded'] === open); }); }
function helpBodies() { return findAll(out, function (n) { return n.props && /^(group|item):/.test(n.props['data-feed-fold-body'] || ''); }); }
async function openAll() { toggles(false).forEach(function (b) { b.props.onClick(); }); await flush(); }
function clickTile(re) { findAll(out, function (n) { return n.type === 'button' && re.test(txt(n)) && !n.props['data-feed-group-toggle']; })[0].props.onClick(); }

(async function () {
  props = { userProfile: { id: 'u-max', role: 'super_admin' }, isSuperAdmin: true, modulePerms: {}, invoices: [], invoicesStatus: null, backN: 0, onOpen: function (t) { jumps.push(t); } };
  var jumps = [];
  await flush();
  // the feed on screen: every kind of item the feed can show (bills + wires, Egypt invoice, cost entry, Warehouse quote, order, inbound daily + older)
  var costTasks = [{ group: 'supplier_costs_missing', key: 'supplier_costs_missing:p1:pound', title: 'Foil — no supplier cost', todo: 'Enter the supplier cost in USD per pound. It applies to the missing lines shown here.', entry: { kind: 'supplier', per: 'pound', lines: [{ id: 'l1' }] }, detail: 'Jun 2026 · 1 line', issue: 'Foil — no supplier cost. Jun 2026 · 1 line.', steps: ['Enter the supplier cost in USD per pound. It applies to the missing lines shown here.'], target: { kind: 'cost_entry' } },
    { group: 'shipment_costs_missing', key: 'shipment_costs_missing:pounds:Foil', title: 'Foil — missing unit', todo: 'Choose the unit for these product lines.', entry: { kind: 'unit' }, detail: 'Jun 2026 · 2 lines', issue: 'Foil — missing unit. Jun 2026 · 2 lines.', steps: ['Choose the unit for these product lines.'], target: { kind: 'cost_entry' } }];
  var shippingTasks = [{ key: 'shipping_quotes_missing:nextrade-live:7', title: 'Release R7', issue: 'Release R7 is missing the shipping rate.', steps: ['Open the release in Warehouse and go to Shipping In Process.', 'Enter the shipping rate and save the release.'], target: { kind: 'warehouse_quote', href: 'https://example.test/admin/orders/edit-order/7' } }];
  var backfillItem = Object.assign({}, inboundItem, { key: 'inbound_bill_backfill:nextrade-live:1500', group: 'inbound_bill_backfill', stuck: false, priority: 'normal', receipt: Object.assign({}, inboundItem.receipt, { id: '1500', date: '2026-03-02' }), target: Object.assign({}, inboundItem.target, { receipt_id: '1500' }) });
  var inbound = { ok: true, stale: false, source: 'nextrade-live', tier: 'mapping', readOnly: false, scope: { user_id: 'u-max', key: 'k' }, scopeKey: 'nextrade-live|k', tasks: [inboundItem], backfill: [backfillItem], resolvable: [], skipped: [], notice: '',
    coverageLine: 'Checked the 3 warehouse loads stored in the Hub; the newest stored copy is from 1 Dec 2026, 09:30 UTC.' };
  var built = F.buildFeed({ waiting: waiting, invoices: [{ id: 'i1', order_number: 'EG-1', customer_name: 'A', total_pending_bank: 100 }], costTasks: costTasks, shippingTasks: shippingTasks, inbound: inbound });
  var orderGroup = { key: 'order_no_invoice', lane: 'main', area: 'Orders', title: T.taskOf('order_no_invoice').label, items: [{ key: 'order_no_invoice:nextrade-live:5:R5', title: 'Release R5', issue: 'Release R5 shipped and has no KTC invoice. Warehouse marks the customer paperwork complete.', steps: ['Open the Order report and check its linked invoices and any match warnings.', 'Verify the release and customer before creating the invoice.'], todo: 'Open the Order report.', stuck: false, target: { kind: 'order', id: 5, source: 'nextrade-live', release: 'R5' } }] };
  var feed = F.tally(built.groups.concat([orderGroup]), inbound);
  H.states[1] = feed; H.dirty = true; await flush();
  var allGroups = feed.groups; var lanes = { main: [], pay: [], backfill: [] }; allGroups.forEach(function (g) { lanes[g.lane || 'main'].push(g); });
  check('20: the test feed has every kind of group (bills, wires, invoices, costs, Warehouse, orders, inbound, pay lane, older loads)', ['bill_validate', 'wire_sign', 'invoice_bank', 'supplier_costs_missing', 'shipment_costs_missing', 'shipping_quotes_missing', 'order_no_invoice', 'inbound_bill_missing', 'bill_ready', 'inbound_bill_backfill'].every(function (k) { return allGroups.some(function (g) { return g.key === k; }); }), allGroups.map(function (g) { return g.key; }));

  // collapsed by default
  check('21: every group of the To do list starts CLOSED: one heading row each, no item rows on screen', toggles().length === lanes.main.length && toggles(false).length === lanes.main.length && byAttr('data-feed-item').length === 0, { toggles: toggles().length, main: lanes.main.length, items: byAttr('data-feed-item').length });
  check('22: each closed heading shows the plain sentence for its group (also while closed)', lanes.main.every(function (g) { return byAttr('data-testid', 'feed-group-plain').some(function (p) { return txt(p) === PL.GROUP_PLAIN[g.key]; }); }));
  check('23: each heading shows its count and a status block; a group with a stuck item says STUCK', toggles().every(function (b) { return findAll(b, function (n) { return n.props && n.props['data-testid'] === 'feed-group-status'; }).length === 1; }) && /1 STUCK/.test(txt(toggles().filter(function (b) { return b.props['data-feed-group-toggle'] === 'inbound_bill_missing'; })[0])));
  var order = toggles().map(function (b) { return b.props['data-feed-group-toggle']; });
  check('24: order: high priority / mine first (inbound), then groups with something stuck, then the rest', order[0] === 'inbound_bill_missing' && (function () { var firstPlain = order.findIndex(function (k) { var g = allGroups.find(function (x) { return x.key === k; }); return k !== 'inbound_bill_missing' && !g.items.some(function (x) { return x.stuck; }); }); return order.slice(firstPlain).every(function (k) { return !allGroups.find(function (x) { return x.key === k; }).items.some(function (x) { return x.stuck; }); }); })(), order);
  check('25: sortFeedGroups keeps sortMineFirst first, then stuck', WF.sortFeedGroups([{ key: 'a', items: [] }, { key: 'b', items: [{ stuck: true }] }, { key: 'c', items: [] }], { c: 'primary' }).map(function (g) { return g.key; }).join() === 'c,b,a');
  check('26: tiles keep their counts and each has a short plain label', byAttr('data-testid', 'feed-tile-hint').length === 5 && ['To do', 'Stuck', 'Bills not paid', 'Older loads', 'Resolved'].every(function (w) { return findAll(out, function (n) { return n.type === 'button' && txt(n).indexOf(w) >= 0 && n.props.title; }).length >= 1; }));
  check('27: the long "Trucking bills: Checked the … warehouse loads" sentence is behind a closed Details fold', byAttr('data-testid', 'inbound-coverage-line').length === 0 && byAttr('data-feed-fold', 'details:inbound-coverage').length === 1);
  byAttr('data-feed-fold', 'details:inbound-coverage')[0].props.onClick(); await flush();
  check('28: …and pressing Details shows it, unchanged', /^Trucking bills: Checked the 3 warehouse loads/.test(txt(byAttr('data-testid', 'inbound-coverage-line')[0] || '')));

  // open one group: one compact row per item, How to fix closed
  var n0 = calls.length;
  toggles(false).filter(function (b) { return b.props['data-feed-group-toggle'] === 'bill_validate'; })[0].props.onClick(); await flush();
  check('29: opening a group shows its items (and only that group opens)', byAttr('data-feed-item').length === allGroups.find(function (g) { return g.key === 'bill_validate'; }).items.length && toggles(true).length === 1);
  check('30: How to fix is CLOSED by default: no steps on screen until it is pressed', helpBodies().length === 0 && byAttr('data-feed-fold', 'group:bill_validate').length === 1 && txt(out).indexOf('Mark validated') < 0);
  byAttr('data-feed-fold', 'group:bill_validate')[0].props.onClick(); await flush();
  check('31: the group’s How to fix shows the steps ONCE for the group', helpBodies().length === 1 && (txt(out).match(/Mark validated/g) || []).length === 1);
  check('32: opening and closing groups and folds reads nothing from the server', calls.length === n0, calls.slice(n0));
  toggles(true)[0].props.onClick(); await flush();
  check('33: pressing the heading again closes it', byAttr('data-feed-item').length === 0);
  toggles(false)[0].props.onClick(); await flush(); toggles(true)[0].props.onClick(); await flush();

  // every action button that was there before is there once its group is opened — every lane
  var seen = { 'Go resolve →': 0, 'Review cost mapping': 0, 'Enter cost': 0, 'Enter unit': 0, 'Enter weights': 0, links: 0 }; var expected = { 'Go resolve →': 0, 'Review cost mapping': 0, 'Enter cost': 0, 'Enter unit': 0, 'Enter weights': 0, links: 0 };
  allGroups.forEach(function (g) { g.items.slice(0, 15).forEach(function (x) { if (x.target && x.target.kind === 'warehouse_quote') { expected.links++; } else { expected[x.target && x.target.kind === 'inbound_cost_mapping' ? 'Review cost mapping' : x.entry ? 'Enter ' + (x.entry.kind === 'unit' ? 'unit' : x.entry.kind === 'release_split' ? 'weights' : 'cost') : 'Go resolve →']++; } }); });
  var itemsSeen = 0;
  for (var lane of [/^To do/, /Bills not paid/, /^Older loads/]) {
    clickTile(lane); await flush(); await openAll();
    itemsSeen += byAttr('data-feed-item').length;
    Object.keys(seen).forEach(function (label) { if (label !== 'links') { seen[label] += findAll(out, function (n) { return n.type === 'button' && txt(n) === label; }).length; } });
    seen.links += findAll(out, function (n) { return n.type === 'a' && n.props.href && /Open release/.test(txt(n)); }).length;
  }
  check('34: every item is still on screen once its group is opened (all three lists)', itemsSeen === allGroups.reduce(function (s, g) { return s + Math.min(15, g.items.length); }, 0), { itemsSeen: itemsSeen });
  check('35: every action button / link that was on screen before still renders (same labels, same count)', JSON.stringify(seen) === JSON.stringify(expected), { seen: seen, expected: expected });
  clickTile(/^To do/); await flush();
  check('36: back on To do the groups opened stay open, and the Warehouse link still goes to the exact release', toggles(false).length === 0 && findAll(out, function (n) { return n.type === 'a' && n.props.href === 'https://example.test/admin/orders/edit-order/7'; }).length === 1);
  var inboundRow = byAttr('data-feed-item', inboundItem.key)[0];
  check('37: an inbound row is ONE compact line with STUCK, the estimate and its button; the long explanation is not on screen', !!inboundRow && /^Load 2067 · received 5 Jun( 2026)? · 36,182 lb/.test(txt(byAttr('data-feed-fact', inboundItem.key)[0])) && /STUCK/.test(txt(inboundRow)) && /\$723\.64 estimate/.test(txt(inboundRow)) && txt(out).indexOf('Profit is using the estimate') < 0);
  byAttr('data-feed-fold', 'item:' + inboundItem.key)[0].props.onClick(); await flush();
  var itemBody = byAttr('data-feed-fold-body', 'item:' + inboundItem.key)[0];
  check('38: its own How to fix holds the full explanation (the steps it shares with its group sit once in the group’s How to fix)', !!itemBody && txt(itemBody).indexOf('Profit is using the estimate ($723.64) instead.') >= 0 && txt(itemBody).indexOf('Link it to load 2067.') < 0);
  byAttr('data-feed-fold', 'group:inbound_bill_missing')[0].props.onClick(); await flush();
  check('38b: …and the group’s How to fix has those steps', txt(byAttr('data-feed-fold-body', 'group:inbound_bill_missing')[0]).indexOf('Link it to load 2067.') >= 0);
  var goBefore = jumps.length;
  findAll(out, function (n) { return n.type === 'button' && txt(n) === 'Go resolve →'; })[0].props.onClick();
  check('39: Go resolve still opens the exact place (same onOpen jump as before)', jumps.length === goBefore + 1 && !!jumps[jumps.length - 1].kind);

  // the panels that open inside the feed
  findAll(out, function (n) { return n.type === 'button' && txt(n) === 'Enter cost'; })[0].props.onClick(); await flush();
  var costPanel = byAttr('data-testid', 'feed-panel-cost-entry')[0];
  check('40: Enter cost opens a framed section with a plain title, one sentence and "← Back to my work feed"', !!costPanel && costPanel.props['aria-label'] === 'Enter the supplier cost' && /Enter the supplier cost in USD per pound/.test(txt(costPanel)) && findAll(costPanel, function (n) { return n.props && n.props['data-testid'] === 'feed-panel-back' && txt(n) === '← Back to my work feed'; }).length === 1);
  check('41: …with the same cost entry form inside (unchanged)', findAll(costPanel, function (n) { return n.props && n.props.task && n.props.task.key === costTasks[0].key && typeof n.props.onSaved === 'function'; }).length === 1);
  findAll(costPanel, function (n) { return n.props && n.props['data-testid'] === 'feed-panel-back'; })[0].props.onClick(); await flush();
  check('42: Back closes it and returns to the feed', byAttr('data-testid', 'feed-panel-cost-entry').length === 0);
  findAll(out, function (n) { return n.type === 'button' && txt(n) === 'Review cost mapping'; })[0].props.onClick(); await flush();
  var inPanel = byAttr('data-testid', 'feed-panel-inbound')[0];
  var inEl = inPanel && findAll(inPanel, function (n) { return n.type === IP.default; })[0];
  check('43: Review cost mapping opens the trucking-bill panel in a framed section, with the plain title / sentence and the Back label passed in', !!inEl && inEl.props.backLabel === 'Back to my work feed' && inEl.props.intro.title === 'Tie a trucking bill to load 2067' && inEl.props.ordersIntro === PL.PALLET_LINKS_INTRO && inEl.props.focusTarget === inboundItem.target);
  inEl.props.onClose(); await flush();
  check('44: its Back / close returns to the feed', byAttr('data-testid', 'feed-panel-inbound').length === 0);
  check('45: nothing was read or saved by any of this (no new request)', calls.length === n0, calls.slice(n0));

  // Back from a jump: the group holding the item still open opens by itself, so the marked row is visible
  React.useState = realUseState; React.useEffect = realUseEffect; React.useRef = realUseRef;
  var U = fs.readFileSync(path.join(root, 'src/components/WorkFeed.jsx'), 'utf8');
  check('46: after Back, the group holding the still-open item opens by itself (the banner points at it)', U.indexOf('const isOpen = !!openMem.groups[g.key] || returnedHere;') > 0);
  check('47: open groups are remembered while the page is open, per person (never one person’s to another)', U.indexOf("if (openMem.user !== me) { openMem = { user: me, groups: {} }; }") > 0);
  check('48: sharp black look kept: square edges, no rounded classes, true black', U.indexOf("var BG = '#000000'") >= 0 && U.indexOf('rounded-') < 0);

  console.log('\n' + pass + ' passed, ' + failN + ' failed'); if (failN) { process.exit(1); }
})().catch(function (e) { console.log('CRASH ' + (e && e.stack || e)); process.exit(1); });
