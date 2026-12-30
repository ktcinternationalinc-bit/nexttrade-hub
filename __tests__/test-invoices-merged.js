// Invoices merge (5 Dec 2026, Max: "Yes, start Invoices"; "the underneath logic must remain the same"; "two different
// businesses ... keep those separated").
// 1. The Open / Paid / Drafts rule of the try-out screen is the All Invoices rule, word for word, and cannot drift.
// 2. The two old screens it reuses (AccountingInvoicesTab, BusinessBooksTab) are unchanged when props.merged is absent:
//    every addition is behind the merged switch, and none of the additions saves, deletes or fetches anything.
// 3. The new screen shows ONE business at a time (US or Egypt, never both), keeps every view of the three old screens,
//    and really renders (server render with the two old screens stubbed).
// 4. It is super admin only, and the three old menu entries still exist.
// Run: node __tests__/test-invoices-merged.js
var fs = require('fs'); var path = require('path');
var R = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'); };
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
function loadEsm(src) {
  var names = [];
  var cjs = src.replace(/^import[^\n]*\n/gm, '')
    .replace(/export function ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'function ' + n; })
    .replace(/export (?:var|const|let) ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'var ' + n; });
  cjs += '\n;module.exports = {' + names.map(function (n) { return n + ': ' + n; }).join(',') + '};';
  var mod = { exports: {} }; new Function('module', 'exports', cjs)(mod, mod.exports); return mod.exports; // eslint-disable-line no-new-func
}

// ── 1. the status rule ──
var S = loadEsm(R('src/lib/invoice-list-status.js'));
function st(o, paid) { return S.invoiceListStatus(Object.assign({ total_amount: 100, approval_status: 'approved' }, o), paid); }
ok(st({}, 0) === 'unpaid' && S.invoiceListGroup('unpaid') === 'open', 'approved, nothing paid = Open');
ok(st({}, 40) === 'partial' && S.invoiceListGroup('partial') === 'open', 'approved, part paid = Open');
ok(st({}, 100) === 'paid' && S.invoiceListGroup('paid') === 'paid', 'fully paid = Paid');
ok(st({}, 100.004) === 'paid', 'a rounding cent is still Paid');
ok(st({}, 120) === 'credit' && S.invoiceListGroup('credit') === 'other', 'overpaid = shown under All only (as on All Invoices)');
ok(st({ approval_status: 'draft' }, 0) === 'draft' && S.invoiceListGroup('draft') === 'draft', 'not approved, nothing paid = Drafts');
ok(st({ approval_status: 'internal_review' }, 0) === 'draft', 'in review = Drafts');
ok(st({ approval_status: 'draft' }, 30) === 'partial', 'a draft with money on it is Open, not a draft (same as All Invoices)');
ok(st({ approval_status: null, wave_status: 'SENT' }, 0) === 'unpaid', 'a Wave invoice is judged by its Wave status, not the Hub approval');
ok(st({ approval_status: 'approved', wave_status: 'DRAFT' }, 0) === 'draft', 'a Wave draft is a draft');
var bb = R('src/components/BusinessBooksTab.jsx');
for (const approval_status of ['draft','internal_review','approved']) {
  const old={approval_status,hub_invoice_status:'confirmed'};
  ok(st(old,0)==='unpaid' && st(old,40)==='partial' && st(old,100)==='paid', 'confirmed invoices use payment status regardless of historical approval');
  ok(st({...old,wave_status:'DRAFT'},100)==='paid', 'a paid Wave invoice keeps its payments after the Hub confirmation');
}
ok(bb.includes("fetchAllRows('hub_invoice_register_32'") && bb.includes('&& !isWaveDraft') && bb.includes("if (statusFilter === 'confirmed') { return r.confirmed; }"), 'the books show confirmed invoices and keep Wave exclusions');
var RULE = [
  "    var isDraft = i.hub_invoice_status !== 'confirmed' && (i.wave_status ? i.wave_status === 'DRAFT' : i.approval_status !== 'approved');",
  "    if (i.hub_invoice_status === 'confirmed') { cConfirmed += 1; }",
  "    var st;",
  "    if (isDraft && Math.abs(bal - total) < 0.005 && paid < 0.005 && bal > 0.005) { st = 'DRAFT'; cOpen += 1; }",
  "    else if (bal < -0.005) { st = 'CREDIT'; cCredit += 1; }",
  "    else if (bal <= 0.005) { st = 'PAID'; cPaid += 1; }",
  "    else if (paid > 0.005) { st = 'PARTIAL'; cOpen += 1; }",
  "    else { st = 'UNPAID'; cOpen += 1; }"
].join('\n');
ok(bb.indexOf(RULE) >= 0, 'All Invoices still uses the status rule this screen copied (if it changes, change src/lib/invoice-list-status.js the same way)');
var lib = R('src/lib/invoice-list-status.js');
ok(lib.indexOf("var isDraft = i.hub_invoice_status !== 'confirmed' && (i.wave_status ? i.wave_status === 'DRAFT' : i.approval_status !== 'approved');") >= 0
  && lib.indexOf('if (isDraft && Math.abs(bal - total) < 0.005 && paid < 0.005 && bal > 0.005)') >= 0
  && lib.indexOf('if (bal < -0.005)') >= 0 && lib.indexOf('if (bal <= 0.005)') >= 0 && lib.indexOf('if (paid > 0.005)') >= 0, 'the copy has the same thresholds');
ok(bb.indexOf("payByInv[p.accounting_invoice_id] = (payByInv[p.accounting_invoice_id] || 0) + (Number(p.amount) || 0);") >= 0
  && bb.indexOf("var paid = r2((Number(i.wave_imported_paid) || 0) + (payByInv[i.id] || 0));") >= 0, 'All Invoices paid = Wave imported + non-void Hub payments');
var ai = R('src/components/AccountingInvoicesTab.jsx');
ok(/var paid = roundMoney\(waveImp \+ hub\);/.test(ai) && /if \(isPaymentVoid\(p\)\) \{ return; \}\n\s*paidMap\[p\.accounting_invoice_id\]/.test(ai), 'the invoice list feeds the rule the same paid figure (Wave imported + non-void Hub payments)');

// ── 2. the old screens are unchanged without props.merged ──
ok(/\n  var M = props\.merged \|\| null;\n  if \(M\) \{ search = M\.search \|\| ''; bizFilter = M\.biz === 'EG' \? 'EG' : 'US'; showArchived = M\.showArchived === true; \}\n/.test(ai), 'invoice list: business / search / archived are taken from the header ONLY when merged');
ok(/if \(M && isInvoice\(\)\) \{\n(?: {4}.*\n){0,3} {4}mergedCounts = /.test(ai) && /if \(M\.payFilter && M\.payFilter !== 'all'\) \{ displayRows = displayRows\.filter/.test(ai), 'invoice list: the Open / Paid / Drafts filter runs only when merged');
ok(/\{!M && <div className="flex (?:flex-wrap )?gap-1">\n\s*<button onClick=\{function \(\) \{ setMode\('invoices'\)/.test(ai), 'invoice list: the old Invoices / Proformas / archived buttons are still there on the old screen');
ok(ai.indexOf("{isInvoice() && !M && [['US', '🇺🇸 US'], ['EG', '🇪🇬 Egypt'], ['ALL', 'All']].map(") >= 0, 'invoice list: the old screen keeps its US / Egypt / All buttons (the merged screen never offers All)');
ok(/\{!M && <input value=\{search\} onChange=\{function \(e\) \{ setSearch\(e\.target\.value\); \}\}/.test(ai) && /\{M && !PRO && <button onClick=\{mergedCsv\}/.test(ai), 'invoice list: old search box on the old screen, CSV only on the merged one (30 Dec 2026: the new Invoices has it in its header)');
ok(/useEffect\(function \(\) \{ if \(M && typeof M\.onCounts === 'function'\) \{ M\.onCounts\(mergedCounts\); \} \}, \[mergedCountsKey\]\);/.test(ai), 'invoice list: counts are reported only when merged, and only when they change (no render loop)');
ok(/\n  var M = props\.merged \|\| null;\n  if \(M\) \{ biz = M\.biz === 'EG' \? 'EG' : 'US'; q = M\.search \|\| ''; \}\n  var dk = !!M;\n/.test(bb), 'All Invoices: business / search from the header ONLY when merged; the black look ONLY when merged');
ok(/function dkCard\(base, tone\) \{ if \(!dk\) \{ return base; \}/.test(bb) && /function dkBtn\(base, act\) \{ if \(!dk\) \{ return base; \}/.test(bb) && /\n  if \(dk\) \{ STATUS_STYLE = /.test(bb), 'All Invoices: without the switch every style is the old one');
// Settled invoices (Max 10 + 11 Dec 2026) put a teal branch in front; every row that is not settled keeps the old colours, word for word.
ok(bb.indexOf(" : (dk ? { background: i % 2 ? '#0b0d10' : '#000000', color: '#ffffff', borderColor: '#303a46' } : { background: i % 2 ? '#f8fafc' : '#fff', color: '#0f172a' })}>") >= 0 && bb.indexOf('style={r.settled ? (dk ? ') >= 0, 'All Invoices: old row colours kept for the old screen (a settled row is teal)');
ok(bb.indexOf("{!M && [['US', '🇺🇸 US (USD)'], ['EG', '🇪🇬 Egypt (EGP)']].map(function (b) {") >= 0 && bb.indexOf('{!M && <input value={q}') >= 0, 'All Invoices: old business buttons and search on the old screen');
// none of the merge lines save, delete or fetch
function mergeLines(src) { return src.split('\n').filter(function (l) { return /\bM\b|merged|dkCard|dkBtn|\bdk\b/.test(l); }); }
var WRITE = /hubFetch\(|[^a-zA-Z]fetch\(|supabase\.from\(|\.insert\(|\.update\(|\.delete\(|dbInsert\(|dbUpdate\(|dbDelete\(|\.rpc\(|bank-write|logActivity\(/;
ok(mergeLines(ai).every(function (l) { return !WRITE.test(l); }), 'invoice list: no merge line saves, deletes or loads anything');
ok(mergeLines(bb).every(function (l) { return !WRITE.test(l); }), 'All Invoices: no merge line saves, deletes or loads anything');
var mt = R('src/components/InvoicesMergedTab.jsx');
ok(!WRITE.test(mt) && mt.indexOf('supabase') < 0, 'the new screen itself saves and loads nothing (layout only)');

// ── 3. the new screen ──
ok(/var \[biz, setBiz\] = useState\('US'\);/.test(mt) && mt.indexOf("'ALL'") < 0 && !/>\s*All businesses/.test(mt), 'one business at a time, US first; there is no "both businesses" choice');
ok(/<AccountingInvoicesTab key="im-invoices" \{\.\.\.props\} onGo=\{onGoInside\} defaultMode="invoices"\n\s*merged=\{\{ biz: biz, search: search, showArchived: showArchived, payFilter: view, onCounts: setCounts, sort: sort, onSort: setSort,\n\s*customerId: cust \? cust\.id : null, onPickCustomer: pickCustomer, custSort: custSort, onCustSort: setCustSort \}\} \/>/.test(mt), 'Open / Paid / Drafts / Late only / All / By customer = the existing invoice list (editor, approvals, Wave, payments, print, import, duplicate, delete, release #)');
ok(/<AccountingInvoicesTab key="im-proformas" \{\.\.\.props\} onGo=\{onGoInside\} defaultMode="proformas"/.test(mt), 'Proformas = the existing proforma list (print, link, convert)');
ok(/<BusinessBooksTab \{\.\.\.props\} onGo=\{onGoInside\} merged=\{\{ biz: biz, search: search \}\} \/>/.test(mt), 'Totals & matching = the existing All Invoices screen (period, cards, sort, match, CSV)');
ok(/if \(target === 'invoices'\) \{ setView\('all'\); return; \}/.test(mt), 'Edit from an invoice peek opens the editor inside this screen');
var V = loadEsm(mt.replace(/^'use client';\n/, '').replace(/export default function[\s\S]*$/, '').replace(/function Btn[\s\S]*?\n\}\n/, ''));
ok(V.MERGED_VIEWS.map(function (v) { return v[0]; }).join(',') === 'open,paid,draft,late,all,customers,proformas,totals', 'views: Open, Paid, Drafts, Late only, All, By customer, Proformas, Totals & matching');
// real server render, the two old screens stubbed so the props they receive can be checked
(function () {
  var React, renderToStaticMarkup, sucrase;
  try { React = require('react'); renderToStaticMarkup = require('react-dom/server').renderToStaticMarkup; sucrase = require('sucrase'); } catch (e) { ok(false, 'react / react-dom / sucrase available for the render check: ' + e.message); return; }
  var code = sucrase.transform(R('src/components/InvoicesMergedTab.jsx'), { transforms: ['jsx', 'imports'], production: true }).code;
  var seen = [];
  function stub(name) { return function (p) { seen.push({ name: name, merged: p.merged, mode: p.defaultMode, hasGo: typeof p.onGo === 'function', user: p.userProfile }); return React.createElement('div', { 'data-stub': name }); }; }
  var mod = { exports: {} };
  var req = function (m) { if (m === 'react') { return React; } if (m === './AccountingInvoicesTab') { return { default: stub('AccountingInvoicesTab'), __esModule: true }; } if (m === './BusinessBooksTab') { return { default: stub('BusinessBooksTab'), __esModule: true }; } throw new Error('unexpected import ' + m); };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, req); // eslint-disable-line no-new-func
  var html = renderToStaticMarkup(React.createElement(mod.exports.default, { userProfile: { id: 'u1', role: 'super_admin' }, onGo: function () {} }));
  ok(html.indexOf('data-hub-look="black"') >= 0, 'renders inside the new look');
  ok(html.indexOf('🇺🇸 US · USD') >= 0 && html.indexOf('🇪🇬 Egypt · EGP') >= 0, 'shows the two business buttons');
  ['Open', 'Paid', 'Drafts', 'Late only', 'All', 'By customer', 'Proformas', 'Totals &amp; matching', 'Show archived / voided'].forEach(function (w) { ok(html.indexOf(w) >= 0, 'shows "' + w.replace('&amp;', '&') + '"'); });
  ok(seen.length === 1 && seen[0].name === 'AccountingInvoicesTab' && seen[0].mode === 'invoices', 'opens on the invoice list');
  var m0 = seen[0] && seen[0].merged;
  ok(m0 && m0.biz === 'US' && m0.payFilter === 'open' && m0.search === '' && m0.showArchived === false && typeof m0.onCounts === 'function' && m0.sort === null && typeof m0.onSort === 'function', 'opens on US, Open, no search, archived hidden, newest first (no column sort chosen)');
  ok(seen[0] && seen[0].hasGo && seen[0].user && seen[0].user.id === 'u1', 'the invoice list gets the signed-in person and the navigation, as on the old screen');
})();

// ── 4. wiring: super admin only, old screens kept ──
var at = R('src/components/AccountingTab.jsx');
ok(/\['invoices_merged', 'Invoices \(new · try-out\)'\]/.test(at) && /if \(tab\[0\] === 'invoices_merged'\) \{ return isSuper; \}/.test(at), 'Accounting strip: new link, super admin only');
ok(/\(sub === 'invoices_merged' && !isSuper\)/.test(at) && /\{alive\('invoices_merged'\) && isSuper && <div style=\{shown\('invoices_merged'\)\}><InvoicesMergedTab key=\{'acct-im\|' \+ waveKey\} \{\.\.\.props\} onGo=\{goFrom\} onOpenBankLine=\{mayOpenLine \? openPaymentLine : null\} \/><\/div>\}/.test(at), 'a deep link cannot open it for anyone else; it follows the Wave business filter like Invoices');
// 30 Dec 2026: Invoices stays alive while the bank line of a payment is looked at, so Back is the same window
// 30 Dec 2026 (later): Invoices is mounted through the super admin's old / new switch; everybody else gets the old screen itself (test-new-screens-switch.js)
ok(/\{alive\('invoices'\) && <div style=\{shown\('invoices'\)\}><InvoicesScreen key=\{'acct-inv\|' \+ waveKey\} \{\.\.\.props\} defaultMode="invoices" onOpenBankLine=\{mayOpenLine \? openPaymentLine : null\} onGoNew=\{goFrom\} \/><\/div>\}/.test(at)
  && /if \(!isSuper\) \{ return <AccountingInvoicesTab \{\.\.\.old\} \/>; \}/.test(R('src/components/NewScreenSwitch.jsx'))
  && /\{alive\('all_invoices'\) && <div style=\{shown\('all_invoices'\)\}><BusinessBooksTab \{\.\.\.props\} onGo=\{goFrom\} \/><\/div>\}/.test(at)
  && /\{sub === 'proformas' && <AccountingInvoicesTab key=\{'acct-pf\|' \+ waveKey\} \{\.\.\.props\} defaultMode="proformas" \/>\}/.test(at), 'the three old screens are still mounted exactly as before (no merged prop)');
var nv = R('src/lib/accounting-nav-visibility.js');
ok(/'invoices_merged'/.test(nv) && /if \(k === 'invoices_merged' && !isSuper\) \{ return false; \}/.test(nv), 'new menu: super admin only');
ok(/WAVE_SCREENS = \[[^\]]*'invoices_merged'/.test(R('src/lib/accounting-access.js')), 'same hub switch as Invoices (Wave hub)');
var reg = JSON.parse(R('src/lib/hub-nav-registry.json'));
var invScreen = null; reg.groups.forEach(function (g) { (g.screens || []).forEach(function (s) { if (s.id === 'invoices') { invScreen = s; } }); });
ok(invScreen && invScreen.tabs.map(function (t) { return t.id; }).join(',') === 'invoices,all_invoices,proformas,invoices_merged', 'menu registry: the try-out sits under Invoices, after the three old entries');
var rg = JSON.parse(R('__tests__/fixtures/hub-screen-register.json')).rows.filter(function (r) { return r.d === 'accounting:invoices_merged'; });
ok(rg.length === 12 && rg[0].k === 'Screen', 'screen register: the try-out and what is inside it (12 lines)');

// ── 5. review fixes (5 Dec): archived rows, convert hand-over, counts, CSV currency ──
ok(ai.indexOf("function mergedGroup(r) { var rs = r.record_status; if (rs === 'void' || rs === 'cancelled' || rs === 'archived' || rs === 'deleted') { return 'other'; } return invoiceListGroup(invoiceListStatus(r, rowCalc(r).paid)); }") >= 0, 'void / cancelled / archived / deleted invoices count under All only, never Open or Drafts (as All Invoices)');
ok(ai.indexOf("useEffect(function () { if (M && typeof M.onModeChange === 'function' && mode !== (props.defaultMode || 'invoices')) { M.onModeChange(mode); } }, [mode]);") >= 0, 'after Convert to invoice the try-out screen is told the list became an invoice list (only when merged)');
ok(ai.indexOf(".then(function () { toast.success('Converted to invoice'); setMode('invoices'); load(); loadLinkMap(); })") >= 0, 'the Convert to invoice flow itself is unchanged');
ok(mt.indexOf("payFilter: 'all', sort: sort, onSort: setSort, onModeChange: function (m) { if (m === 'invoices') { setView('all'); } } }} />}") >= 0, 'the try-out moves to All invoices after a convert, so the new invoice is in view');
ok(mt.indexOf('setCounts(null)') < 0, 'switching business never blanks the counts');
ok(ai.indexOf("'balance', 'currency', 'list_status'") >= 0 && ai.indexOf("'total', 'currency', 'status']") >= 0 && ai.split("String(r.currency || 'USD').toUpperCase()").length === 3, 'the CSV carries the currency for invoices and proformas');

// ── 6. proformas split US / Egypt (Max 5 Dec: "SPLIT"), by the invoice rule, try-out screen only ──
ok(ai.indexOf(".filter(function (r) { if (M && !isInvoice()) { return businessOfInvoice(r, custTagByIdOS) === bizFilter; } if (!isInvoice()) { return true; } if (bizFilter === 'ALL') { return true; } return businessOfInvoice(r, custTagByIdOS) === bizFilter; })") >= 0, 'proformas: split by the invoice rule only on the try-out; the old Proformas screen still lists them all');
ok(mt.indexOf('they carry no US / Egypt mark') < 0 && mt.indexOf('Proformas split by the same rule as invoices') >= 0, 'the try-out explains how proformas are split');
(function () {
  var B = loadEsm(R('src/lib/business-of.js')); var US = B.US_WAVE_BUSINESS_ID; var tags = { ce: 'egypt', cu: 'us' };
  ok(B.businessOfInvoice({ wave_business_id: US, currency: 'USD', accounting_customer_id: 'ce' }, tags) === 'US', 'a USD proforma in the US Wave business is US, even for an Egypt-marked customer (Max 19 Nov: by currency)');
  ok(B.businessOfInvoice({ wave_business_id: US, currency: 'EUR', source: 'wave_import' }, tags) === 'US', 'a EUR proforma in the US Wave business is US');
  ok(B.businessOfInvoice({ wave_business_id: null, currency: 'USD', accounting_customer_id: 'ce' }, tags) === 'EG', 'a proforma with no Wave business for an Egypt-marked customer is Egypt');
  ok(B.businessOfInvoice({ wave_business_id: null, currency: 'USD', accounting_customer_id: 'cu', source: 'hub' }, tags) === 'US', 'a proforma with no Wave business for a US-marked customer is US');
  ok(B.businessOfInvoice({ wave_business_id: null, currency: 'USD', accounting_customer_id: 'cx', source: 'hub' }, tags) === 'EG', 'no Wave business and no customer mark = Egypt, exactly as for an invoice');
})();

console.log('invoices-merged: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }
