// My day — "Out of the ordinary" (super admin try-out, 5 Dec 2026). Pins:
// 1. the grouping only re-groups the watch answer: every line is a watch finding / flagged bill, unchanged; US and Egypt never mixed
// 2. every kind of finding the watch can produce has a plain sentence
// 3. the screen reads the watch route only (no saving), opens records through the work feed's own hand-over, new look on its own box
// 4. wiring: super admin only (menu gate + mount), the watch route still refuses anyone else, nothing lost in the menu / register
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

// ── 1. the grouping ──
var lib = R('src/lib/myday-super.js');
var L = loadEsm(lib);
function f(area, sev, kind, date, amount, id) { return { area: area, severity: sev, kind: kind, title: 'T ' + kind, detail: 'D ' + id, who: 'P' + id, ref: 'R' + id, date: date, amount: amount, id: id }; }
var data = {
  findings: [
    f('bill', 'high', 'paid_unvalidated', '2026-12-01', 500, 1),
    f('bill', 'high', 'paid_unvalidated', '2026-11-20', 700, 2),
    f('bill', 'medium', 'amount_high', '2026-12-03', 9000, 3),
    f('bill', 'high', 'amount_high', '2026-12-04', 40000, 4),
    f('invoice', 'high', 'bank_details', '2026-08-01', 1200, 5),
    f('invoice', 'low', 'no_release', '2026-12-02', 300, 6),
    f('egypt_invoice', 'low', 'overpaid', '2026-12-02', 250000, 7),
    f('invoice', 'medium', 'brand_new_kind', '2026-12-02', 10, 8)
  ],
  flagged_bills: [
    { id: 11, vendor: 'V1', bill_number: 'B11', bill_date: '2026-11-01', total: 1000, paid: 1000, last_paid: '2026-11-30', pay_state: 'paid', price_flag_ever: true, kinds: ['price_at_import'], validation_status: 'validated', validated_by_name: 'Sam' },
    { id: 12, vendor: 'V2', bill_number: 'B12', bill_date: '2026-11-01', total: 1000, paid: 0, last_paid: null, pay_state: 'unpaid', price_flag_ever: true, kinds: ['price_now'] },
    { id: 13, vendor: 'V3', bill_number: 'B13', bill_date: '2026-11-01', total: 1000, paid: 400, last_paid: '2026-12-02', pay_state: 'part_paid', price_flag_ever: false, kinds: ['duplicate_warning'] }
  ]
};
var all = L.mydayCards(data, 'all', '2026-12-05');
var usKeys = all.US.map(function (c) { return c.key; }); var egKeys = all.EG.map(function (c) { return c.key; });
ok(egKeys.join(',') === 'egypt_invoice:overpaid', 'Egypt section holds only Egypt invoices');
ok(usKeys.every(function (k) { return k.indexOf('egypt_invoice') !== 0; }), 'US section never holds an Egypt line');
ok(all.US.every(function (c) { return c.business === 'US'; }) && all.EG.every(function (c) { return c.business === 'EG'; }), 'each card knows its one business (totals are per business, never mixed)');
var linesIn = 0; all.US.concat(all.EG).forEach(function (c) { linesIn += c.items.length; });
ok(linesIn === data.findings.length + 1, 'every watch finding is on a card, plus the one flagged-then-paid bill (no line dropped or invented)');
var a8 = null; all.US.forEach(function (c) { c.items.forEach(function (x) { if (x.id === 8) { a8 = x; } }); });
ok(!!a8 && Object.keys(data.findings[7]).every(function (k) { return a8[k] === data.findings[7][k]; }) && typeof a8._key === 'string', 'a line is the watch finding itself, every field unchanged (plus its key for Confirm / Remove, Max 8 Dec)');
var fp = all.US.filter(function (c) { return c.kind === 'flagged_paid'; })[0];
ok(fp && fp.count === 1 && fp.items[0].id === 11 && fp.severity === 'high', 'flagged-then-paid = the /watch 3rd-audit default: a price flag at any time AND money paid (unpaid and non-price flags left out)');
ok(fp && /^1 bill flagged by the Hub's price check was paid anyway$/.test(fp.title), 'flagged-then-paid card says it in one plain sentence');
var ah = all.US.filter(function (c) { return c.key === 'bill:amount_high'; })[0];
ok(ah && ah.severity === 'high' && ah.count === 2 && ah.total === 49000 && ah.items[0].id === 4, 'a card takes the worst level of its lines, adds its amounts, worst line first');
ok(all.US[0].severity === 'high' && all.US[all.US.length - 1].severity === 'low', 'cards are ordered HIGH → MEDIUM → LOW');
var pu = all.US.filter(function (c) { return c.key === 'bill:paid_unvalidated'; })[0];
ok(pu && pu.title === '2 bills were paid but never validated', 'plain sentence with the count (paid but never validated)');
var nk = all.US.filter(function (c) { return c.key === 'invoice:brand_new_kind'; })[0];
ok(nk && nk.title === '1 × T brand_new_kind', 'a kind of finding with no sentence yet still shows, with the watch\'s own words');
ok(all.sev.high === 5 && all.sev.medium === 2 && all.sev.low === 2, 'HIGH / MEDIUM / LOW count lines');
var d30 = L.mydayCards(data, '30', '2026-12-05');
ok(L.periodStart('30', '2026-12-05') === '2026-11-05' && d30.start === '2026-11-05', 'last 30 days starts 5 Nov for 5 Dec');
ok(!d30.US.some(function (c) { return c.key === 'invoice:bank_details'; }), 'a line dated before the period is left out of the period view');
var d7 = L.mydayCards(data, '7', '2026-12-05');
var pu7 = d7.US.filter(function (c) { return c.key === 'bill:paid_unvalidated'; })[0];
ok(pu7 && pu7.count === 1 && pu7.items[0].id === 1, 'last 7 days keeps only recent lines');
ok(L.mydayCards(null, '30', '2026-12-05').US.length === 0, 'no answer = empty, no crash');
ok(L.MYDAY_PERIODS.map(function (p) { return p[0]; }).join(',') === '7,30,90,all', 'periods: 7 / 30 / 90 days / all time');
ok(!/hubFetch|fetch\(|supabase|insert|update\(|\.delete\(/.test(lib), 'the grouping reads and saves nothing (it only applies the saved Confirm / Remove choices it is given, Max 8 Dec)');

// ── 2. a plain sentence for every kind the watch produces ──
var watch = R('src/lib/super-admin-watch.js');
var kinds = {}; var m; var re = /finding\([a-z_']+, [^,]+, '([a-z_]+)'/g;
while ((m = re.exec(watch))) { kinds[m[1]] = 1; }
if (watch.indexOf("dev < 0 ? 'price_low' : 'price_high'") >= 0) { kinds.price_low = 1; kinds.price_high = 1; } // the one kind chosen by a ?: in the watch
var kl = Object.keys(kinds);
ok(kl.length >= 14, 'watch kinds read (' + kl.length + ')');
kl.forEach(function (k) { ok(lib.indexOf(":" + k + "': function") >= 0, 'plain sentence for watch kind "' + k + '"'); });

// ── 3. the screen ──
var sc = R('src/components/MyDaySuperTab.jsx');
ok(sc.indexOf("hubFetch('/api/super-admin/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'load' }) })") >= 0, 'reads the super-admin watch exactly as /watch does');
ok((sc.match(/hubFetch\(/g) || []).length === 3 && (sc.match(/hubFetch\('\/api\/super-admin\/watch'/g) || []).length === 2 && sc.indexOf("hubFetch('/api/accounting/order-monitor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'report', ") > 0 && !/supabase|dbInsert|dbUpdate|dbDelete|\.rpc\(|logActivity|bank-write/.test(sc), 'the screen calls the watch route (load + Confirm / Remove / Undo, Max 8 Dec), reads the Orders list (Max 26 Dec: shipments in a wrong status) and nothing else');
ok(sc.indexOf("props.onOpen({ kind: 'bill', id: f.id, bill_number: f.ref, title: f.title }, info)") >= 0, 'a bill opens through the work feed\'s own hand-over');
ok(sc.indexOf("props.onOpen({ kind: 'invoice', id: f.id }, info)") >= 0 && /if \(card\.area === 'egypt_invoice'\)/.test(sc), 'an Egypt invoice opens in Sales through the same hand-over');
ok(/if \(card\.area === 'invoice'\) \{ setPeekId\(f\.id\); return; \}/.test(sc) && /<InvoicePeek invoiceId=\{peekId\}/.test(sc) && sc.indexOf("window.__ntOpenInvoiceEdit = id2; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: id2 }))") >= 0, 'a US invoice opens in the existing peek; Edit uses the usual invoice hand-over');
ok(sc.indexOf("{cards && Section({ biz: 'US' })}") >= 0 && sc.indexOf("{cards && Section({ biz: 'EG' })}") >= 0, 'two separate sections: US, then Egypt');
ok(/usd \? money\(c\.total\) : plainNum\(c\.total\)/.test(sc), 'US totals in dollars, Egypt totals as entered (never a $ on Egypt money)');
ok(sc.split('data-hub-look').length === 2 && /<div data-hub-look="black" style=\{\{ background: '#000000'/.test(sc), 'new look on its own box only');
ok(sc.indexOf('href="/watch"') >= 0 && /props\.onHome && <Btn onClick=\{props\.onHome\}/.test(sc), 'links to the full watch page and to the work feed (nothing removed from either)');
(function () {
  var React, renderToStaticMarkup, sucrase;
  try { React = require('react'); renderToStaticMarkup = require('react-dom/server').renderToStaticMarkup; sucrase = require('sucrase'); } catch (e) { ok(false, 'react / react-dom / sucrase available for the render check: ' + e.message); return; }
  var code = sucrase.transform(R('src/components/MyDaySuperTab.jsx'), { transforms: ['jsx', 'imports'], production: true }).code;
  var mod = { exports: {} };
  var req = function (x) { if (x === 'react') { return React; } if (x === '../lib/hub-fetch') { return { hubFetch: function () { return new Promise(function () {}); } }; } if (x === '../lib/myday-super') { return L; } if (x === '../lib/order-status-watch') { return { wrongStatus: function () { return []; } }; } if (x === './PhoneAlerts') { return { hereBecause: function () {} }; } if (x === './InvoicePeek') { return { default: function () { return null; }, __esModule: true }; } throw new Error('unexpected import ' + x); };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, req); // eslint-disable-line no-new-func
  var html = renderToStaticMarkup(React.createElement(mod.exports.default, { userProfile: { id: 'u1', role: 'super_admin' }, onOpen: function () {}, onHome: function () {} }));
  ok(html.indexOf('data-hub-look="black"') >= 0 && html.indexOf('My day · out of the ordinary') >= 0 && html.indexOf('TRY-OUT · SUPER ADMIN') >= 0, 'renders: title + try-out tag in the new look');
  ['Last 7 days', 'Last 30 days', 'Last 90 days', 'All time', '↻ Refresh', 'My work feed →', 'Full watch page ↗', 'Reading bills and invoices…'].forEach(function (w) { ok(html.indexOf(w) >= 0, 'shows "' + w + '"'); });
})();

// ── 4. wiring ──
var page = R('src/app/page.jsx');
ok(page.indexOf("  { id: 'mydaysuper', label: 'Out of the ordinary / غير عادي', icon: '🚩' },\n") >= 0, 'page: one new top screen (later try-outs may follow it in the list)');
ok(page.indexOf("if (userProfile?.role === 'super_admin') return TABS; // super admin sees all") >= 0 && page.indexOf("      if (t.id === 'mydaysuper') { return false; } // My day try-out: super admin only") >= 0, 'page: only the super admin sees it in any menu');
ok(page.indexOf("{tab === 'mydaysuper' && isSuperAdmin && (\n          <SafeSection label=\"Out of the ordinary\"><MyDaySuperTab userProfile={userProfile} onOpen={openFromFeed} onHome={() => setTab('dashboard')} /></SafeSection>") >= 0, 'page: mounted only for the super admin, with the work feed\'s hand-over');
ok(page.replace(/\s+/g, ' ').indexOf('<WorkFeed userProfile={userProfile} isSuperAdmin={isSuperAdmin} modulePerms={modulePerms} invoices={invoices} invoicesStatus={invoicesStatus} onOpen={openFromFeed} backN={feedBackN} shippingReview={shippingReview} onReviewHandled={() => setShippingReview(null)} />') >= 0, 'the home work feed retains its inputs and clears the returned shipping review once handled');
var route = R('src/app/api/super-admin/watch/route.js');
ok(/if \(ctx\.isSuperAdmin !== true\) \{ return out\(\{ ok: false, error: 'This page is for the super admin only\.' \}, 403\); \}/.test(route) && /if \(ctx\.readError\)/.test(route), 'the watch route still refuses anyone but the super admin (and refuses when access cannot be read)');
var reg = JSON.parse(R('src/lib/hub-nav-registry.json'));
var my = reg.groups.filter(function (g) { return g.id === 'myday'; })[0];
var mw = my && my.screens.filter(function (s) { return s.id === 'mywork'; })[0];
ok(mw && mw.tabs.map(function (t) { return t.id; }).join(',') === 'feed,waiting,mytasks,mydaysuper', 'menu: under My day › My work, after the work feed, Waiting for me and My tasks');
var rg = JSON.parse(R('__tests__/fixtures/hub-screen-register.json')).rows.filter(function (r) { return r.d === 'mydaysuper'; });
ok(rg.length === 10 && rg[0].k === 'Screen', 'screen register: the try-out and what is inside it (10 lines)');

console.log('myday-super: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }
