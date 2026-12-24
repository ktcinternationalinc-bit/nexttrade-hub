// v55.83-AFX (provisional letter) — wires, Max 10 Dec 2026:
//  (1) "When you validate now, it should also do the warehouse check as well before the user is able to validate it ... and then it should go
//      through the same process" → the Validate now window runs the Warehouse check as it opens, shows it as step 1 of the same 4 steps as
//      💸 Bills, and ✓ Mark validated stays off until the check has run.
//  (2) "a really strong split ... the colors of the validated versus the colors of the unvalidated" → RTM new wire: solid green / solid red.
//  (3) "when sending wire for nexpac to vendor directly .. i am not able to select multiple validated bills..only one" → a vendor chip
//      switches the direct wire to that vendor (other ticks come off, named); a greyed bill has "Switch this wire to …".
// Part 1 runs the REAL vendor-switch helper. Part 2 RENDERS the real Validate now window (react-dom/server) in three states by giving
// its state hooks starting values. Part 3 are source checks (not a browser: clicks and the live Warehouse answer need a signed-in look).
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; }; // v55.83-AJH: the bill screens have a style file
var mockPath = path.join(__dirname, 'helpers', 'mock-supabase-js.js');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (req) { if (req === '@supabase/supabase-js') { return mockPath; } return origResolve.apply(this, arguments); };
// hubFetch stub (Part 4 drives the real callbacks): answers immediately, or waits until the test releases it
var hubFetchPath = require.resolve(path.join(root, 'src/lib/hub-fetch.js'));
var hf = { calls: [], answer: null, defer: false, waiting: [] };
var hm = new Module(hubFetchPath); hm.filename = hubFetchPath; hm.loaded = true;
hm.exports = { __esModule: true, hubFetch: function (url, init) { var body = JSON.parse(init.body); hf.calls.push(body);
  function reply(a, status) { return { status: status || 200, json: function () { return Promise.resolve(a); } }; }
  if (hf.defer) { return new Promise(function (res) { hf.waiting.push({ body: body, answer: function (a, status) { res(reply(a, status)); } }); }); }
  return Promise.resolve(reply(typeof hf.answer === 'function' ? hf.answer(body) : hf.answer)); } };
require.cache[hubFetchPath] = hm;
global.__db = { storage: { from: function () { return { createSignedUrl: function () { return Promise.resolve({ data: null }); } }; } } };
var React = require('react'); var renderToStaticMarkup = require('react-dom/server').renderToStaticMarkup;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }

console.log('AFX — wire Validate now: Warehouse check first; vendor switch; validated / not validated split');
console.log(' Part 1 — switchWireVendor (real)');
var T = require(path.join(root, 'src/lib/wire-bill-tree.js'));
var bills = [{ id: 'c1', vendor_name: 'Concentric, LLC', bill_number: '60-334942' }, { id: 'n1', vendor_name: 'NexPac Corporation', bill_number: '14370' }, { id: 'n2', vendor_name: 'NexPac Corporation', bill_number: '14467' }];
var sw = T.switchWireVendor(bills, { c1: '362.68', n1: '100.00', gone: '5.00' }, 'NexPac Corporation');
check('1: switching to NexPac takes the Concentric tick off and names it; NexPac ticks stay', sw.picks.c1 === undefined && sw.picks.n1 === '100.00' && sw.dropped.length === 1 && sw.dropped[0].bill_number === '60-334942', sw);
check('2: a tick on a bill no longer in the list is left alone', sw.picks.gone === '5.00');
var sw2 = T.switchWireVendor(bills, { n1: '1', n2: '2' }, 'NexPac Corporation');
check('3: several bills of the same vendor all stay ticked (the multi-select Max needs)', sw2.picks.n1 === '1' && sw2.picks.n2 === '2' && sw2.dropped.length === 0, sw2);

console.log(' Part 2 — the real Validate now window, rendered');
var WP = require(path.join(root, 'src/components/WirePackagesPanel.jsx'));
var origUseState = React.useState;
function renderWith(over, props) {
  var n = 0;
  React.useState = function (init) { n++; if (n <= 18 && Object.prototype.hasOwnProperty.call(over, n)) { return [over[n], function () {}]; } return origUseState.call(React, init); };
  try { return renderToStaticMarkup(React.createElement(WP.ValidateInline, Object.assign({ billId: 'b1', total: 1435, label: 'AMB Logistic bill 36226 · $1,435.00', dir: 'outbound', btype: 'trucking', userId: 'u1', canValidate: true }, props || {}))); }
  finally { React.useState = origUseState; }
}
function markBtn(html) { var m = html.match(/<button[^>]*>✓ Mark validated<\/button>/); return m ? m[0] : ''; }
// state order in ValidateInline: 1 open, 2 ck, 3 how, 4 err, 5 busy, 6 dir, 7 btype, 8 pc, 9 res, 10 savedTxt, 11 ar, 12 pn, 13 dec, 14 chk, 15 chkErr, 16 billLines, 17 billFile, 18 wcState
var hA = renderWith({ 1: true });
check('4: just opened — "Checking this bill against the Warehouse…", the 4-step bar and steps 1–4 are there', hA.indexOf('Checking this bill against the Warehouse…') > 0 && hA.indexOf('data-testid="validate-step-bar"') > 0 && ['validate-step-1', 'validate-step-2', 'validate-step-3', 'validate-step-4'].every(function (k) { return hA.indexOf('data-testid="' + k + '"') > 0; }));
check('5: just opened — ✓ Mark validated is OFF, and "Still needed" says to wait for the Warehouse check', /disabled=""/.test(markBtn(hA)) && hA.indexOf('wait for the Warehouse check to finish (step 1)') > 0, markBtn(hA));
check('6: step 1 comes first: the Warehouse check line is above Bill type and direction', hA.indexOf('data-testid="wire-validate-check"') > 0 && hA.indexOf('data-testid="wire-validate-check"') < hA.indexOf('data-testid="validate-step-2"'));
check('7: the Warehouse Check of weights is loading inside step 1 (a trucking bill is not a service bill)', hA.indexOf('Warehouse Check: loading…') > hA.indexOf('data-testid="validate-step-1"') && hA.indexOf('Warehouse Check: loading…') < hA.indexOf('data-testid="validate-step-2"'));
var pcOk = { check: { status: 'ok', flags: [], shipment_orders: [{ order_id: 77, release: '1002-1211' }], shipment_comparisons: [{ source: 'Hub estimate', expected: 1435, actual: 1435 }] }, status: 'ok' };
var hB = renderWith({ 1: true, 2: { matches_records: true, goods_received: true, charges_accurate: true }, 3: 'Checked the release and the POD', 6: 'outbound', 7: 'trucking', 8: pcOk, 14: 'done', 16: [{ id: 'l1', description: 'Line Haul', amount: 1435 }], 17: null, 18: 'ok' });
check('8: check done — "✓ Warehouse check run just now", the Warehouse order and the estimate comparison show', hB.indexOf('✓ Warehouse check run just now for this bill') > 0 && hB.indexOf('Warehouse order 77') > 0 && hB.indexOf('data-testid="shipment-compare"') > 0);
check('9: check done and steps 1–3 complete — ✓ Mark validated is ON and the bar says Ready', !/disabled=""/.test(markBtn(hB)) && markBtn(hB) !== '' && hB.indexOf('Ready — press ✓ Mark validated') > 0, markBtn(hB));
check('10: the charges read from the bill show beside the bill (same as 💸 Bills)', hB.indexOf('data-testid="wire-validate-bill-and-charges"') > 0 && hB.indexOf('Line Haul') > 0 && hB.indexOf('$1,435.00') > 0);
var hC = renderWith({ 1: true, 14: 'failed', 15: 'HTTP 500' });
check('11: check failed — it says so, offers ↻ Run the Warehouse check again, and Mark validated stays OFF', hC.indexOf('⛔ The Warehouse check did not run: HTTP 500') > 0 && hC.indexOf('↻ Run the Warehouse check again') > 0 && /disabled=""/.test(markBtn(hC)) && hC.indexOf('the Warehouse check did not run — press ↻ Run the Warehouse check again (step 1)') > 0);
var hD = renderWith({ 1: true, 6: 'operational', 7: 'other_services', 14: 'done', 8: { check: { status: 'ok', flags: [] }, status: 'ok' } });
check('12: a service / operational bill gets no weights box (same rule as 💸 Bills) and is not held waiting for one', hD.indexOf('Warehouse Check: loading…') < 0 && hD.indexOf('wait for the Warehouse Check of weights') < 0);
var hE = renderWith({});
check('13: closed — still the small ⛔ not validated + ✓ Validate now button', hE.indexOf('⛔ not validated') >= 0 && hE.indexOf('✓ Validate now') > 0 && hE.indexOf('validate-step-bar') < 0);

console.log(' Part 3 — source checks');
var P = fs.readFileSync(path.join(root, 'src/components/WirePackagesPanel.jsx'), 'utf8');
var Q = fs.readFileSync(path.join(root, 'src/components/RtmWirePlans.jsx'), 'utf8');
var X = fs.readFileSync(path.join(root, 'src/components/WarehouseCheckBox.jsx'), 'utf8');
var R = fs.readFileSync(path.join(root, 'src/app/api/accounting/bills/route.js'), 'utf8');
check('14: opening the window runs the check (begin → runCheck → bill_lines, which re-runs the Warehouse order check on the server)', /function begin\(\) \{\r?\n    setOpen\(true\);\r?\n    runCheck\(\)\.then\(/.test(P) && /function runCheck\(\) \{\r?\n    wcKeyRef\.current = wcKeyRef\.current \+ 1; setWcState\('loading'\);[^\n]*\r?\n    setChk\('running'\); setChkErr\(''\);\r?\n    return post\(\{ action: 'bill_lines', id: p\.billId \}\)/.test(P));
check('15: Mark validated is off until the order check is done AND the weights answered (or do not apply)', /<button onClick=\{save\} disabled=\{busy \|\| chk !== 'done' \|\| !weightsOk\}/.test(P) && /var weightsOk = !weighs \|\| wcState === 'ok' \|\| wcState === 'na';/.test(P));
check('16: the weights box reports start + result with the key it was started for; the window only accepts the current key', /if \(full && props\.onLoaded\) \{ props\.onLoaded\(j, weightsReadState\(j\), key\); \}/.test(X) && /onLoaded=\{function \(j, st, k\) \{ if \(k === wcKeyRef\.current\) \{ setWcState\(st\); \} \}\}/.test(P) && /<button onClick=\{save\} disabled=\{busy \|\| chk !== 'done' \|\| !weightsOk\}/.test(P));
check('17: bill_lines also returns the bill file path (for the bill viewer)', /attachment_path: blB\.data\.attachment_path \|\| null, validation_draft:/.test(R));
check('18: a vendor chip on a direct wire switches the wire; a greyed bill offers the switch', /if \(ed\.kind === 'vendor' && \(ed\.fillVendors \|\| \[\]\)\.indexOf\(v\.vendor\) < 0\) \{ switchVendor\(v\.vendor\); return; \}/.test(P) && /\{'Switch this wire to ' \+ b\.vendor_name\}/.test(P) && /switchVendor\(b\.vendor_name, b\)/.test(P) && P.indexOf("'another vendor — this wire pays ' + pickedVendor + ' only'") > 0);
check('19: RTM new wire — validated in a solid green block, not validated in a solid red block', /data-testid="rtm-validated-list" className="hub-light" style=\{\{ border: '3px solid #15803d'/.test(Q) && /style=\{\{ background: '#15803d', color: '#ffffff', margin: 0 \}\}>✓ Validated — ready to add/.test(Q) && /data-testid="rtm-not-validated-list" className="hub-light mb-3" style=\{\{ border: '3px solid #b91c1c'/.test(Q) && /style=\{\{ background: '#b91c1c', color: '#ffffff', margin: 0 \}\}>⛔ NOT VALIDATED/.test(Q) && /background: '#fef2f2', color: '#450a0a'/.test(Q) && /background: '#f0fdf4', color: '#052e16'/.test(Q));
var WN = fs.readFileSync(path.join(root, 'src/components/WhatsNewWidget.jsx'), 'utf8');
check('20: What’s New explains all three in plain words', /Wires → ✓ Validate now \(Max 10 Dec\)/.test(WN) && /Wires → A vendor directly \(Max 10 Dec/.test(WN) && /RTM Wires → New RTM wire: the bills are now two sharp blocks/.test(WN));

(async function () {
console.log(' Part 4 — Codex 17:18 (P1): a FAILED weights read never counts as done — real callbacks, step by step');
var WCB = require(path.join(root, 'src/components/WarehouseCheckBox.jsx'));
var rs = WCB.weightsReadState;
check('21: weightsReadState — answered → ok; not in the check / not switched on → na; timeout, HTTP 500, unreadable, other 403, nothing → failed',
  rs({ ok: true }) === 'ok' && rs({ ok: false, out_of_scope: true }) === 'na' && rs({ ok: false, http_status: 403, error: 'Needs Warehouse check: View' }) === 'na'
  && rs({ ok: false, uncertain: true, error: 'Could not reach the Hub server.' }) === 'failed' && rs({ ok: false, http_status: 500, error: 'boom' }) === 'failed'
  && rs({ ok: false, http_status: 403, error: 'Not allowed' }) === 'failed' && rs(null) === 'failed' && rs('x') === 'failed');
// a tiny stand-in for React's state: calls the REAL ValidateInline / WarehouseCheckBox as functions, keeps their state between calls
function harness(Comp, props) {
  var st = {}; var refs = {}; var effects = {}; var pending = [];
  function run(newProps) { if (newProps) { props = newProps; } var i = 0, r = 0, e = 0; var oS = React.useState, oR = React.useRef, oE = React.useEffect;
    React.useState = function (init) { var k = i++; if (!(k in st)) { st[k] = typeof init === 'function' ? init() : init; } return [st[k], function (v) { st[k] = typeof v === 'function' ? v(st[k]) : v; }]; };
    React.useRef = function (init) { var k = r++; if (!(k in refs)) { refs[k] = { current: init }; } return refs[k]; };
    React.useEffect = function (fn, deps) { var k = e++; var prev = effects[k]; if (!prev || !deps || deps.some(function (d, j) { return d !== prev.deps[j]; })) { pending.push({ k: k, fn: fn, deps: deps }); } };
    try { var out = Comp(props); } finally { React.useState = oS; React.useRef = oR; React.useEffect = oE; }
    var todo = pending; pending = []; todo.forEach(function (p) { var prev = effects[p.k]; if (prev && typeof prev.cleanup === 'function') { prev.cleanup(); } effects[p.k] = { deps: p.deps, cleanup: p.fn() }; });
    return out; }
  function unmount() { Object.keys(effects).forEach(function (k) { if (typeof effects[k].cleanup === 'function') { effects[k].cleanup(); } }); }
  return { run: run, st: st, unmount: unmount };
}
function walk(node, fn) { if (node == null || typeof node === 'boolean') { return; } if (Array.isArray(node)) { node.forEach(function (c) { walk(c, fn); }); return; } if (typeof node !== 'object' || !node.props) { return; } fn(node); walk(node.props.children, fn); }
function textOf(node) { if (node == null || typeof node === 'boolean') { return ''; } if (typeof node === 'string' || typeof node === 'number') { return String(node); } if (Array.isArray(node)) { return node.map(textOf).join(''); } return node.props ? textOf(node.props.children) : ''; }
function find(tree, pred) { var hit = null; walk(tree, function (el) { if (!hit && pred(el)) { hit = el; } }); return hit; }
function button(tree, txt) { return find(tree, function (el) { return el.type === 'button' && textOf(el).indexOf(txt) >= 0; }); }
function box(tree) { return find(tree, function (el) { return el.type === WCB.default; }); }
var VS = require(path.join(root, 'src/components/ValidateSteps.jsx'));
function stepDetail(tree, n) { var bar = find(tree, function (el) { return el.type === VS.ValidateStepBar; }); var st0 = bar && (bar.props.steps || []).filter(function (x) { return x.n === n; })[0]; return st0 ? String(st0.detail) + (st0.done ? ' [done]' : '') : ''; }
function flush() { return new Promise(function (r) { setTimeout(r, 0); }); }
hf.defer = false; hf.calls.length = 0;
hf.answer = function (b) { return b.action === 'bill_lines' ? { ok: true, price_check: { status: 'ok', flags: [] }, price_check_status: 'ok', lines: [{ id: 'l1', description: 'Line Haul', amount: 1435 }], attachment_path: null, validation_draft: null } : { ok: true }; };
var h = harness(WP.ValidateInline, { billId: 'b1', total: 1435, label: 'AMB Logistic bill 36226', dir: 'outbound', btype: 'trucking', userId: 'u1', canValidate: true });
var t = h.run(); button(t, '✓ Validate now').props.onClick(); await flush(); await flush();
h.st[1] = { matches_records: true, goods_received: true, charges_accurate: true }; h.st[2] = 'Checked the release and the POD';
t = h.run(); var b1 = box(t);
check('22: opened — order check answered, weights still loading → Mark validated OFF', t && b1 && b1.props.reloadKey === 1 && button(t, '✓ Mark validated').props.disabled === true && textOf(t).indexOf('wait for the Warehouse Check of weights to load') >= 0, b1 && b1.props.reloadKey);
b1.props.onStart(1); b1.props.onLoaded({ ok: false, uncertain: true, error: 'Could not reach the Hub server.' }, rs({ ok: false, uncertain: true }), 1);
t = h.run();
check('23: Codex’s case — bill_lines OK but the weights read FAILED → Mark validated stays OFF, not Ready, says it did not load', button(t, '✓ Mark validated').props.disabled === true && stepDetail(t, 4).indexOf('Ready') < 0 && stepDetail(t, 1).indexOf('[done]') < 0 && !!find(t, function (el) { return el.props['data-testid'] === 'wire-validate-weights-failed'; }) && textOf(t).indexOf('the Warehouse Check of weights did not load, or its Recheck of the warehouse failed — press ↻ Run the Warehouse check again (step 1)') >= 0);
var before = hf.calls.filter(function (c) { return c.action === 'bill_lines'; }).length;
button(t, '↻ Run the Warehouse check again').props.onClick(); await flush(); await flush();
t = h.run(); var b2 = box(t);
check('24: ↻ again re-runs the order check AND the weights read (new key) — still OFF while it loads', hf.calls.filter(function (c) { return c.action === 'bill_lines'; }).length === before + 1 && b2.props.reloadKey === 2 && button(t, '✓ Mark validated').props.disabled === true, b2 && b2.props.reloadKey);
b1.props.onLoaded({ ok: true, items: [] }, 'ok', 1); t = h.run();
check('25: a late answer for the OLD check (key 1) does not satisfy the new one', button(t, '✓ Mark validated').props.disabled === true);
b2.props.onLoaded({ ok: true, items: [] }, 'ok', 2); t = h.run();
check('26: the new weights read answers → Mark validated ON and Ready', button(t, '✓ Mark validated').props.disabled === false && stepDetail(t, 4) === 'Ready — press ✓ Mark validated' && stepDetail(t, 1).indexOf('[done]') > 0, stepDetail(t, 4));
button(t, 'close — finish later').props.onClick(); t = h.run(); button(t, '✓ Validate now').props.onClick(); await flush(); await flush(); t = h.run(); var b3 = box(t);
b2.props.onLoaded({ ok: true, items: [] }, 'ok', 2); t = h.run();
check('27: close and reopen → checked again from the start (key 3), OFF until its own weights answer; the old answer does not count', b3.props.reloadKey === 3 && button(t, '✓ Mark validated').props.disabled === true && textOf(t).indexOf('wait for the Warehouse Check of weights to load') >= 0);
b3.props.onLoaded({ ok: false, out_of_scope: true }, rs({ ok: false, out_of_scope: true }), 3); t = h.run();
check('28: a bill that is not in the weights check (na) does not hold validation', button(t, '✓ Mark validated').props.disabled === false);
// the weights box itself: only the newest read answers; nothing after it is gone
hf.defer = true; hf.waiting.length = 0; var heard = [];
var cb = { bill: { id: 'b1' }, reloadKey: 1, onStart: function (k) { heard.push('start' + k); }, onLoaded: function (j, s2, k) { heard.push(s2 + k); } };
var w = harness(WCB.default, cb); w.run();
w.run(Object.assign({}, cb, { reloadKey: 2 }));
check('29: the box starts a new read when the key changes (two reads waiting)', hf.waiting.length === 2 && heard.join(',') === 'start1,start2', heard);
hf.waiting[1].answer({ ok: true, items: [] }); await flush(); await flush(); hf.waiting[0].answer({ ok: true, items: [] }); await flush(); await flush();
check('30: the OLD read finishing late is dropped — only key 2 is reported', heard.join(',') === 'start1,start2,ok2', heard);
w.run(Object.assign({}, cb, { reloadKey: 3 })); w.unmount(); hf.waiting[2].answer({ ok: true, items: [] }); await flush(); await flush();
check('31: nothing is reported after the box is gone (window closed)', heard.join(',') === 'start1,start2,ok2,start3', heard);
hf.defer = false;
console.log(' Part 5 — Codex 17:28: a Recheck whose live warehouse refresh FAILED is not done — the real box inside the real window');
check('32: weightsReadState — ok:true with recheck.ok=false → failed; ok:true with a good recheck → ok; plain read → ok',
  rs({ ok: true, items: [], recheck: { ok: false, error: 'Could not reach the warehouse' } }) === 'failed' && rs({ ok: true, items: [], recheck: { ok: true, run_id: 'r1' } }) === 'ok' && rs({ ok: true, items: [], recheck: null }) === 'ok');
var whAnswer = { ok: true, items: [], permissions: { validate: true }, feed: { source: 'nextrade-live' } };
hf.calls.length = 0;
hf.answer = function (b) { if (b.action === 'bill_lines') { return { ok: true, price_check: { status: 'ok', flags: [] }, price_check_status: 'ok', lines: [{ id: 'l1', description: 'Line Haul', amount: 1435 }], attachment_path: null, validation_draft: null }; } return whAnswer; };
var h5 = harness(WP.ValidateInline, { billId: 'b5', total: 1435, label: 'AMB Logistic bill 36226', dir: 'outbound', btype: 'trucking', userId: 'u1', canValidate: true });
var t5 = h5.run(); button(t5, '✓ Validate now').props.onClick(); await flush(); await flush();
h5.st[1] = { matches_records: true, goods_received: true, charges_accurate: true }; h5.st[2] = 'Checked the release and the POD';
t5 = h5.run(); var wb = harness(WCB.default, box(t5).props); var bt = wb.run(); await flush(); await flush(); bt = wb.run(); t5 = h5.run();
check('33: the real box reads the weights by itself (action bill) and its answer reaches the window → Mark validated ON', hf.calls.some(function (c) { return c.action === 'bill' && c.bill_id === 'b5'; }) && button(t5, '✓ Mark validated').props.disabled === false);
whAnswer = { ok: true, items: [], permissions: { validate: true }, feed: { source: 'nextrade-live' }, recheck: { ok: false, error: 'Could not reach the warehouse' } };
var rb = button(bt, '↻ Recheck warehouse'); rb.props.onClick(); await flush(); await flush(); bt = wb.run(); t5 = h5.run();
check('34: the box’s own ↻ Recheck warehouse FAILS (ok:true, recheck.ok=false) → Mark validated OFF, not Ready, the window says so', !!rb && hf.calls.some(function (c) { return c.action === 'recheck'; }) && button(t5, '✓ Mark validated').props.disabled === true && stepDetail(t5, 4).indexOf('Ready') < 0 && !!find(t5, function (el) { return el.props['data-testid'] === 'wire-validate-weights-failed'; }) && textOf(bt).indexOf('Recheck failed: Could not reach the warehouse') >= 0);
whAnswer = { ok: true, items: [], permissions: { validate: true }, feed: { source: 'nextrade-live' }, recheck: { ok: true, run_id: 'r2' } };
button(bt, '↻ Recheck warehouse').props.onClick(); await flush(); await flush(); bt = wb.run(); t5 = h5.run();
check('35: a Recheck that DOES read the warehouse → Mark validated ON again', button(t5, '✓ Mark validated').props.disabled === false);
whAnswer = { ok: true, items: [], permissions: { validate: true }, feed: { source: 'nextrade-live' }, recheck: { ok: false, error: 'HTTP 502' } };
button(bt, '↻ Recheck warehouse').props.onClick(); await flush(); await flush(); bt = wb.run(); t5 = h5.run();
var offAgain = button(t5, '✓ Mark validated').props.disabled === true;
whAnswer = { ok: true, items: [], permissions: { validate: true }, feed: { source: 'nextrade-live' } };
button(t5, '↻ Run the Warehouse check again').props.onClick(); await flush(); await flush(); t5 = h5.run(); bt = wb.run(box(t5).props); await flush(); await flush(); bt = wb.run(); t5 = h5.run();
check('36: after a failed refresh, ↻ Run the Warehouse check again re-reads the order check and the weights (new key) → ON only when that read answers', offAgain && box(t5).props.reloadKey === 2 && hf.calls.filter(function (c) { return c.action === 'bill' && c.bill_id === 'b5'; }).length === 2 && button(t5, '✓ Mark validated').props.disabled === false);
wb.unmount();
hf.defer = false;
console.log('\nAFX wire Validate now / vendor switch / split: ' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('  ✗ FAIL: harness error ' + (e && e.stack || e)); process.exit(1); });
