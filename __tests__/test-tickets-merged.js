// Consolidation #6 (11 Dec 2026): Tickets + System tickets on one super-admin try-out screen. Pins:
// 1. each side is the OLD screen with exactly the props of its own tab (TicketsTab element and SystemTicketsPanel props byte-equal)
// 2. the Excel export is the Tickets screen's own (same columns, same file name), and the old one is still there
// 3. the old Tickets / System tickets tabs, the bell / calendar / dashboard links and the two components are unchanged
// 4. super admin only (menu gate + mount); menu + register: nothing lost; the screen itself reads and saves nothing
var fs = require('fs'); var path = require('path');
var R = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'); };
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
var page = R('src/app/page.jsx');
var mt = R('src/components/TicketsMergedTab.jsx');

// ── 1. same screens, same props ──
var oldT0 = page.indexOf('          <SafeSection label="Tickets"><TicketsTab ');
var oldEl = oldT0 >= 0 ? page.substring(oldT0 + '          <SafeSection label="Tickets">'.length, page.indexOf('}} /></SafeSection>', oldT0) + '}} />'.length) : '';
var m0 = page.indexOf("{tab === 'ticketsmerged' && isSuperAdmin && (");
var mBlock = m0 >= 0 ? page.substring(m0, page.indexOf('/></SafeSection>\n        )}', m0)) : '';
var newEl = (/work=\{(<TicketsTab [\s\S]*?\}\} \/>)\}\n/.exec(mBlock) || [])[1] || '';
ok(oldEl.length > 300 && /^<TicketsTab toast=\{toast\} customers=\{customers\}/.test(oldEl), 'old Tickets mount read');
ok(newEl.replace(/\n  /g, '\n') === oldEl, 'Work tickets = the Tickets screen with EXACTLY the props of its own tab (deep link, return-to-tab, permissions)');
var oldSys = '            <SystemTicketsPanel\n              userId={userProfile?.id || user?.id}\n              isAdmin={isAdmin}\n              getUserName={getUserName}\n              sanitize={sanitize}\n              toast={toast}\n            />';
ok(page.indexOf("{tab === 'systemtickets' && (\n          <SafeSection label=\"System Tickets\">\n" + oldSys) >= 0, 'the System tickets tab is unchanged');
var newSys = (/hub=\{<SystemTicketsPanel ([^>]*) \/>\}/.exec(mBlock) || [])[1] || '';
ok(newSys === 'userId={userProfile?.id || user?.id} isAdmin={isAdmin} getUserName={getUserName} sanitize={sanitize} toast={toast}', 'Hub problems = the System tickets screen with exactly its props');

// ── 2. the Excel export ──
var oldX = (/\{tab === 'tickets' && \(\n\s*<button onClick=\{(\(\) => exportExcel\(dashTickets\.map[\s\S]*?'Tickets_Export', 'Tickets'\))\}/.exec(page) || [])[1] || '';
var newX = (/onExportWork=\{(\(\) => exportExcel\([\s\S]*?'Tickets_Export', 'Tickets'\))\}\n/.exec(mBlock) || [])[1] || '';
ok(oldX.length > 100, 'the old Tickets Excel button is still in the top line');
ok(newX === oldX, 'the try-out exports the same columns to the same file name');
ok(/\{view === 'work' && props\.onExportWork && <Btn onClick=\{props\.onExportWork\}/.test(mt), 'Export Excel shows on the Work tickets side');

// ── 3. old screens and links ──
ok(page.indexOf("{tab === 'tickets' && (\n          <SafeSection label=\"Tickets\"><TicketsTab ") >= 0, 'the Tickets tab is still mounted as before');
ok((page.match(/setTab\('tickets'\)/g) || []).length >= 2 && page.indexOf("setTab('ticketsmerged')") < 0, 'bell / calendar / dashboard links still open the old Tickets tab');
ok(page.split('<TicketsTab ').length - 1 === 2 && page.split('<SystemTicketsPanel').length - 1 === 2, 'each old screen mounted once more (inside the try-out) and nowhere else new');
ok(!/supabase|hubFetch|fetch\(|dbInsert|dbUpdate|dbDelete|logActivity/.test(mt), 'the try-out screen itself reads and saves nothing');
ok(mt.indexOf('data-hub-look') < 0, 'no own look mark: the new menu gives the Team area its look (Tickets is a Team screen)');

// ── 4. super admin only, nothing lost ──
ok(page.indexOf("  { id: 'ticketsmerged', label: 'Tickets + Hub problems / تذاكر', icon: '🎫' },\n") >= 0, 'page: one new top screen');
ok(page.indexOf("if (userProfile?.role === 'super_admin') return TABS; // super admin sees all") >= 0 && page.indexOf("      if (t.id === 'ticketsmerged') { return false; } // Consolidation #6 try-out: super admin only") >= 0, 'only the super admin sees it in any menu');
ok(/\{tab === 'ticketsmerged' && isSuperAdmin && \(/.test(page), 'mounted only for the super admin');
var reg = JSON.parse(R('src/lib/hub-nav-registry.json'));
var team = reg.groups.filter(function (g) { return g.id === 'team'; })[0];
var ts = team && team.screens.filter(function (s) { return s.id === 'tickets'; })[0];
ok(ts && ts.tabs.map(function (t) { return t.id; }).join(',') === 'tickets,ticketsmerged', 'menu: Team › Tickets, after the old Tickets entry (System tickets keeps its place in Set-up)');
var rg = JSON.parse(R('__tests__/fixtures/hub-screen-register.json')).rows.filter(function (r) { return r.d === 'ticketsmerged'; });
ok(rg.length === 5 && rg[0].k === 'Screen', 'screen register: the try-out and what is inside it (5 lines)');
var V = (function () { var src = mt.replace(/^'use client';\n/, '').replace(/^import[^\n]*\n/gm, '').replace(/export default function[\s\S]*$/, '').replace(/function Btn[\s\S]*?\n\}\n/, '').replace(/export var /g, 'var '); return new Function(src + '\nreturn { TICKET_VIEWS: TICKET_VIEWS };')(); })(); // eslint-disable-line no-new-func
ok(V.TICKET_VIEWS.map(function (v) { return v[0]; }).join(',') === 'work,hub', 'switch: Work tickets, Hub problems');
(function () {
  var React, render, sucrase;
  try { React = require('react'); render = require('react-dom/server').renderToStaticMarkup; sucrase = require('sucrase'); } catch (e) { ok(false, 'react / sucrase available: ' + e.message); return; }
  var code = sucrase.transform(R('src/components/TicketsMergedTab.jsx'), { transforms: ['jsx', 'imports'], production: true }).code;
  var mod = { exports: {} }; new Function('module', 'exports', 'require', code)(mod, mod.exports, function (x) { if (x === 'react') { return React; } throw new Error('unexpected ' + x); }); // eslint-disable-line no-new-func
  var html = render(React.createElement(mod.exports.default, { work: React.createElement('div', { 'data-stub': 'work' }), hub: React.createElement('div', { 'data-stub': 'hub' }), onExportWork: function () {} }));
  ok(html.indexOf('data-stub="work"') >= 0 && html.indexOf('data-stub="hub"') < 0, 'opens on Work tickets (one side at a time)');
  ok(html.indexOf('Work tickets') >= 0 && html.indexOf('Hub problems') >= 0 && html.indexOf('Export Excel') >= 0 && html.indexOf('TRY-OUT · SUPER ADMIN') >= 0, 'shows the switch, the export and the try-out tag');
})();

console.log('tickets-merged: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }
