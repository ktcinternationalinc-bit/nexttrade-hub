// NexTrade bill sections — the REAL WirePackagesPanel component, run (Codex 3 Dec 18:42 P1: "Helper/source-pattern tests do not prove
// component runtime"). A tiny stand-in for React runs the component's own hooks (useState / useEffect / useRef) and re-renders on state
// changes; the server is a fake hubFetch whose open_bills answers the test releases in the order it chooses. Nothing else is mocked out of
// the component: its own api(), withPayees(), loadBills(), the preset effect, presetPickMany and isCurrentBillsReply all run.
// Proves: (1) opening a wire runs loadBills without a ReferenceError (billsSeq is owned by WirePackagesPanel); (2) an older answer for the
// SAME payee that arrives after the newer one is dropped (the 40-vs-80 case); (3) an older answer for ANOTHER payee is dropped.
var path = require('path'); var Module = require('module');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'x';
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; }; // v55.83-AJH: the bill screens have a style file
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }

// ── a minimal React: hooks by call order, effects after render, re-render while state changed
var hooks = []; var idx = 0; var effects = []; var dirty = false; var Comp = null; var curProps = null; var renderError = null;
var FakeReact = {
  useState: function (init) { var i = idx++; if (!(i in hooks)) { hooks[i] = { v: typeof init === 'function' ? init() : init }; } var h = hooks[i];
    return [h.v, function (nv) { var val = typeof nv === 'function' ? nv(h.v) : nv; if (val !== h.v) { h.v = val; dirty = true; } }]; },
  useRef: function (init) { var i = idx++; if (!(i in hooks)) { hooks[i] = { current: init }; } return hooks[i]; },
  useEffect: function (fn, deps) { var i = idx++; var h = hooks[i]; var changed = !h || !deps || deps.some(function (d, k) { return d !== h.deps[k]; }); if (changed) { hooks[i] = { deps: deps }; effects.push(fn); } },
  createElement: function (type, props) { return { type: type, props: props }; },
  Fragment: 'fragment'
};
function render(props) {
  curProps = props;
  for (var n = 0; n < 50; n++) {
    idx = 0; effects = []; dirty = false;
    try { Comp(curProps); } catch (e) { renderError = e; return; }
    var ef = effects; ef.forEach(function (f) { try { f(); } catch (e) { renderError = e; } });
    if (!dirty) { return; }
  }
}
function tick() { return new Promise(function (r) { setImmediate(r); }); }
async function settle() { for (var k = 0; k < 30; k++) { await tick(); if (dirty) { render(curProps); } } }

// ── fake server: payees / funding answer at once; every open_bills waits until the test releases it
var openBills = []; // { payee, resolve }
function answer(data) { return Promise.resolve({ status: 200, json: function () { return Promise.resolve(data); } }); }
function fakeHubFetch(url, init) {
  var body = {}; try { body = JSON.parse((init && init.body) || '{}'); } catch (e) { body = {}; }
  if (body.action === 'payees') { return answer({ ok: true, parties: [{ name: 'NextTrade Industries', kind: 'affiliate' }, { name: 'Other Affiliate', kind: 'affiliate' }] }); }
  if (body.action === 'funding_lines') { return answer({ ok: true, lines: [] }); }
  if (body.action === 'open_bills') { return new Promise(function (resolve) { openBills.push({ payee: body.payee_name, resolve: function (data) { resolve({ status: 200, json: function () { return Promise.resolve(data); } }); } }); }); }
  return answer({ ok: true, packages: [], rows: [], list: [] });
}

var realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'react') { return Object.assign({ __esModule: true, default: FakeReact }, FakeReact); }
  if (request === 'react-dom') { return { __esModule: true, createPortal: function (el) { return el; } }; } // v55.83-AEG: the Validate-now pop-up imports createPortal; the fake React has no real renderer
  if (/lib[\\/]hub-fetch$/.test(request)) { return { __esModule: true, hubFetch: fakeHubFetch }; }
  if (/lib[\\/]supabase$/.test(request)) { return { __esModule: true, supabase: { storage: { from: function () { return {}; } } } }; }
  if (/\.\/(BillLinesPanel|WireInboxPanel)$/.test(request)) { var Dummy = function () { return null; }; return { __esModule: true, default: Dummy, PriceCheckBox: Dummy }; }
  return realLoad.apply(this, arguments);
};
Comp = require(path.join(root, 'src/components/WirePackagesPanel.jsx')).default;
global.window = global.window || { addEventListener: function () {}, removeEventListener: function () {}, dispatchEvent: function () {} };

function editor() { var hit = null; hooks.forEach(function (h) { if (h && h.v && typeof h.v === 'object' && h.v.kind === 'affiliate' && h.v.picks) { hit = h.v; } }); return hit; }
function billsFor(open) { return { ok: true, bills: [{ id: 'n9', nextrade_bill: true, vendor_name: 'INTUIT 34120526 TAX', bill_number: 'NT-9', open: open, validation_status: 'validated' }] }; }
var toast = { error: function () {}, success: function () {} };
var base = { userProfile: { id: 'u1' }, toast: toast, perms: { 'wires.create': true } };

(async function () {
  console.log('── the real WirePackagesPanel');
  render(Object.assign({}, base)); await settle();
  check('it renders and runs its effects with no error (normal opening)', !renderError, renderError && String(renderError.stack || renderError).substring(0, 400));

  // (2) same payee: preset 1 asks for bills, preset 2 (the group Pay ▸) asks again; the NEWER answer (open 80) comes first, the older (40) after
  render(Object.assign({}, base, { preset: { payee: 'NextTrade Industries', bill_ids: ['n9'], group_label: 'Taxes', n: 1 } })); await settle();
  render(Object.assign({}, base, { preset: { payee: 'NextTrade Industries', bill_ids: ['n9'], group_label: 'Taxes → Intuit', n: 2 } })); await settle();
  check('a group Pay ▸ opens a NextTrade wire and asks for its bills, without a ReferenceError (billsSeq is owned by WirePackagesPanel)', !renderError && openBills.length === 2 && openBills[0].payee === 'NextTrade Industries', { err: renderError && String(renderError), asked: openBills.length });
  openBills[1].resolve(billsFor(80)); await settle();
  var e1 = editor();
  check('the newer answer ticks the bill for what is owed now: $80', !!e1 && e1.picks.n9 === '80' && e1.bills && e1.bills[0].open === 80, e1 && { picks: e1.picks, bills: e1.bills });
  openBills[0].resolve(billsFor(40)); await settle();
  var e2 = editor();
  check('the OLDER same-payee answer (open $40) arriving afterwards changes nothing: still $80 ticked, the $80 bill list kept', !!e2 && e2.picks.n9 === '80' && e2.bills[0].open === 80 && !renderError, e2 && { picks: e2.picks, bills: e2.bills });
  // v55.83-ABW (on main) lists the selected bills in the editor and warns ONLY when a bill could not be ticked; a clean group Pay has no note
  check('nothing was skipped: no red "could not be ticked" warning', !!e2 && !(e2.presetMsg && e2.presetMsg.bad), e2 && e2.presetMsg);

  // (3) payee switch: a preset for another payee, then one for NextTrade; the other payee's answer arrives last
  render(Object.assign({}, base, { preset: { payee: 'Other Affiliate', bill_ids: ['x1'], n: 3 } })); await settle();
  render(Object.assign({}, base, { preset: { payee: 'NextTrade Industries', bill_ids: ['n9'], n: 4 } })); await settle();
  var a3 = openBills[2]; var a4 = openBills[3];
  check('both requests went out, for the right payees', !!a3 && !!a4 && a3.payee === 'Other Affiliate' && a4.payee === 'NextTrade Industries', openBills.map(function (o) { return o.payee; }));
  a4.resolve(billsFor(80)); await settle();
  a3.resolve({ ok: true, bills: [{ id: 'x1', vendor_name: 'Other bill', open: 999, validation_status: 'validated' }] }); await settle();
  var e3 = editor();
  check('the other payee’s late answer is dropped: the editor stays on NextTrade with its own bill ticked', !!e3 && e3.payee === 'NextTrade Industries' && e3.picks.n9 === '80' && e3.picks.x1 === undefined && e3.bills.length === 1 && e3.bills[0].id === 'n9', e3 && { payee: e3.payee, picks: e3.picks, bills: e3.bills });

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('  ✗ FAIL: harness crashed ' + String(e && e.stack || e).substring(0, 600)); process.exit(1); });
