// Help · New menu guide (Max 11 Dec 2026: "a help button ... that they can open it up and see exactly what's going on").
// Builds the guide's data FROM THE CODE, so it can never drift from the menus people really see:
//   • the old left-hand menu and the Accounting strip (src/app/page.jsx, src/components/AccountingTab.jsx)
//   • the new menu (src/lib/hub-nav-registry.json)
//   • which hub each Accounting screen belongs to (src/lib/accounting-access.js)
//   • what is inside each screen (__tests__/fixtures/hub-screen-register.json)
// and writes:
//   src/lib/menu-guide-data.json      — the data (screen and switch names only, never business data)
//   src/lib/menu-guide-template.js    — the page the Help button shows and downloads (from scripts/menu-guide-template.html)
// Run after ANY change to a menu, a screen name, a screen's permission rule or the register:
//   node scripts/build-menu-guide.js
// __tests__/test-menu-guide-fresh.js fails when the written files no longer match the code.
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

var ROOT = path.join(__dirname, '..');
function rd(rel, root) { return fs.readFileSync(path.join(root || ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function grab(txt, start, end, what) {
  var i = txt.indexOf(start);
  if (i < 0) { throw new Error('menu guide: cannot find ' + what + ' ("' + start + '"). The code moved: update scripts/build-menu-guide.js.'); }
  var j = txt.indexOf(end, i + start.length);
  if (j < 0) { throw new Error('menu guide: cannot find the end of ' + what + '.'); }
  return txt.slice(i + start.length - 1, j + end.length).replace(/;\s*$/, '');
}
function evalList(src, what) {
  try { return (new Function('return ' + src))(); } catch (e) { throw new Error('menu guide: cannot read ' + what + ': ' + e.message); }
}
function sha(s) { return crypto.createHash('sha1').update(s).digest('hex').slice(0, 12); }

// ── who may open each screen, in plain words (the rules of page.jsx visibleTabs and src/lib/accounting-nav-visibility.js) ──
// These words are written by hand. The code they describe is fingerprinted below: when it changes, this script stops and asks
// for the words to be checked again (then set WHO_REVIEWED_FOR to the new fingerprint it prints).
var WHO_REVIEWED_FOR = 'd646c4b77299'; // checked 11 Dec 2026 (help-menu-guide build) against page.jsx visibleTabs and accountingScreenVisible; re-checked after AGL (Tickets + Hub problems try-out: super admin only) and AIJ (Alerts & messages: the owner's own sign-in only) and My tasks (only a person who has something there)
function sw(n) { return 'Needs the "' + n + '" switch'; }
function unless(n) { return 'Everyone, unless the "' + n + '" switch is turned off for them'; }
var WHO_TOP = {
  dashboard: [unless('Dashboard'), 'all'], sales: [sw('Sales'), 'sw'], customers: [sw('Customers'), 'sw'], quotes: [unless('Quotes'), 'all'],
  treasury: [sw('Treasury'), 'sw'], checks: [sw('Treasury'), 'sw'], egyptbank: [sw('Egypt Bank'), 'sw'], bank: [sw('Bank'), 'sw'],
  debts: [sw('Debts'), 'sw'], openaccounts: ['Everyone signed in', 'all'], reports: [sw('Reports'), 'sw'], warehouse: [sw('Warehouse'), 'sw'],
  ntwarehouse: ['Everyone signed in (the warehouse asks for its own sign-in)', 'all'], 'ntwarehouse-staging': ['Everyone signed in (test copy, its own sign-in)', 'all'],
  inventory: [sw('Inventory'), 'sw'], customs: [sw('Customs'), 'sw'], shipping: [unless('Shipping Rates'), 'all'], crm: [unless('CRM'), 'all'],
  sourcing: [sw('Commercial: Sourcing desk'), 'sw'], training: ['Everyone, unless "Training: Hide the library from this person" is ticked', 'all'],
  tickets: [unless('Tickets'), 'all'], systemtickets: ['Everyone signed in', 'all'], comms: ['Everyone signed in', 'all'], calendar: [unless('Calendar'), 'all'],
  dailylog: [unless('Daily Log'), 'all'], admin: [sw('Admin'), 'sw'], ai: [unless('AI Assistant'), 'all'],
  social: ['Super admin only', 'sa'], brand: ['Super admin only', 'sa'], seo: ['Super admin only', 'sa'],
  settings: [sw('Settings'), 'sw'], import: [sw('Import'), 'sw'], releases: ['Everyone signed in (what each person may do inside is checked separately)', 'all'],
  canadahistory: [sw('Archive: Canada History'), 'sw'], vault: ['Only people given a vault or a folder in it', 'sw'], mydaysuper: ['Super admin only (try-out)', 'sa'],
  ticketsmerged: ['Super admin only (try-out)', 'sa'],
  alertsmessages: ['Only the owner’s own sign-in (not every super admin)', 'sa'], // v55.83-AIJ
  mytasks: ['A person who has a report card or a task with a Done button; everybody when the owner switches on “Everybody sees their own list”', 'all'],
};
var EXTRA = {
  all_txns: '"Bank: Categorize Transactions"', categories: '"Bank: Categorize Transactions"', cash: '"Bank: See private accounts"',
  orders: '"Orders: Monitor" or "Orders: Manage"', waiting: 'any Bills or Wires switch', bills: '"Bills: View" or "Bills: Manage"',
  wires: 'any Wires switch (View, Prepare, Sign Off or Send)', rtm_wires: '"RTM books: View" + ("P2 · Bank & Financial Summary" or "RTM Wires") + "Bills: View"',
  profitability: '"P&L: View" (Open Profitability)',
  profitability_cash_flow: '"P&L: View", "See profit & margin", "See sales & revenue", "P2 · Bank & Financial Summary", "P3 · Invoicing & Collections" and "Managerial accounting insight"',
  pnl: '"P&L: View", "See profit & margin", "See sales & revenue" and "Open P&L (typed costs)"', journals: '"Journals: Write" or "Journals: Approve"',
  clickbooks_reports: 'the full financial dashboard, and only while Financial Reports is switched on for the whole Hub', wavehistory: 'the Wave History list the server keeps (it decides who)',
  nextrade: '"Nextrade books: View" or "Manage"', rtm: '"RTM books: View" or "Manage"', audit: '"Audit: View Trail"',
};
var SUPER_ONLY_ACCT = { profitability_merged: 'Super admin only (try-out)', invoices_merged: 'Super admin only (try-out)', archived_books: 'Super admin only', clickbooks_admin: 'Super admin only (and only while ClickBooks is switched on)' };

// the register lines are written for developers in places: a few plain-word fixes, and lines that only name code are left out
var FIXES = [[/^PersonalDashboard: /, ''], [/Date ModeBar/, 'Date bar'], [/ \(ReleasePauseBar\)/, ''], [/ \(briefing-open-crm\)/, ''], [/, PersonalDashboard/, ''], [/openTicketId deep links/, 'Ticket links'], [/ \(onGo\('bills'\)\)/, ''], [/ \(BankTab onGoToBankReview, page\.jsx goToBankReview\)/, ''], [/ via window event [a-z-]+/g, ''], [/needs_clarification/, 'needs clarification']];
var SKIP = /No way to reach it found|props\.deepLink|no caller found|window event/;
function clean(s) { return String(s).replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}]/gu, '').replace(/\s+/g, ' ').trim(); }
function plainGroup(s) { return clean(s).replace(/^[^A-Za-z]+/, ''); }

function buildGuide(root) {
  var page = rd('src/app/page.jsx', root); var acct = rd('src/components/AccountingTab.jsx', root);
  var TABS = evalList(grab(page, 'const TABS = [', '\n];', 'the TABS list in page.jsx'), 'TABS');
  var SIDEBAR = evalList(grab(page, '{!newFrameOn && [', '\n            ]', 'the old left menu groups in page.jsx'), 'the old left menu');
  if (page.indexOf('<span className="text-zinc-700">// </span>NT WAREHOUSE') < 0 || page.indexOf("navigate('ntwarehouse-staging')") < 0) { throw new Error('menu guide: the NT WAREHOUSE block of the old menu moved: update scripts/build-menu-guide.js.'); }
  SIDEBAR.push({ group: 'NT WAREHOUSE', items: ['ntwarehouse', 'ntwarehouse-staging'] });
  var ATABS = evalList(grab(acct, 'var tabs = [', '\n  ];', 'the Accounting tabs list'), 'Accounting tabs');
  var wh = /tabs\.push\(\['wavehistory', '([^']+)'\]\)/.exec(acct); var ab = /tabs\.push\(\['archived_books', '([^']+)'\]\)/.exec(acct); var cs = /\['cash', '([^']+)'\]\);/.exec(acct);
  if (!wh || !ab || !cs) { throw new Error('menu guide: the Accounting screens added outside the tabs list (Wave History, Transaction history, Cash on Hand) moved.'); }
  ATABS.push(['wavehistory', wh[1]], ['archived_books', ab[1]], ['cash', cs[1]]);
  var TAB_GROUPS = evalList(grab(acct, 'var TAB_GROUPS = [', '\n  ];', 'the Accounting rows (TAB_GROUPS)'), 'TAB_GROUPS');
  var navVis = rd('src/lib/accounting-nav-visibility.js', root);
  var AKEYS = evalList(grab(navVis, 'export var ACCOUNTING_KEYS = [', '];', 'ACCOUNTING_KEYS'), 'ACCOUNTING_KEYS');
  var access = rd('src/lib/accounting-access.js', root);
  var KTC = evalList(grab(access, 'export var KTC_SCREENS = [', '];', 'KTC_SCREENS'), 'KTC_SCREENS');
  var WAVE = evalList(grab(access, 'export var WAVE_SCREENS = [', '];', 'WAVE_SCREENS'), 'WAVE_SCREENS');
  var REG = JSON.parse(rd('src/lib/hub-nav-registry.json', root));
  var REGISTER = JSON.parse(rd('__tests__/fixtures/hub-screen-register.json', root)).rows;

  // the code the WHO words describe
  var visBlock = grab(page, 'const TAB_MODULE_MAP = {', '}, [userProfile, modulePerms, vaultAccess, alertsOwner, myTasksOn]);', 'the visibleTabs rules in page.jsx');
  var acctRule = grab(navVis, 'export function accountingScreenVisible(k, ctx) {', '\n}', 'accountingScreenVisible');
  var rulesPrint = sha(visBlock + '\n' + acctRule + '\n' + JSON.stringify([KTC, WAVE]));
  if (WHO_REVIEWED_FOR && rulesPrint !== WHO_REVIEWED_FOR) {
    throw new Error('menu guide: who-may-open rules changed in the code (page.jsx visibleTabs, accountingScreenVisible or the hub screen lists). ' +
      'Check the WHO_TOP / EXTRA words in scripts/build-menu-guide.js still say the same, then set WHO_REVIEWED_FOR = \'' + rulesPrint + '\' and run node scripts/build-menu-guide.js');
  }

  var topLabel = function (id) { var t = TABS.filter(function (x) { return x.id === id; })[0]; return t ? clean(t.label.split(' / ')[0]) : id; };
  var acctLabel = function (k) { var t = ATABS.filter(function (x) { return x[0] === k; })[0]; return t ? clean(t[1]) : k; };
  var hubWords = function (k) { return KTC.indexOf(k) >= 0 ? '"P1a · ClickBooks (KTC Hub) Access"' : WAVE.indexOf(k) >= 0 ? '"P1b · Wave Hub Access"' : 'either accounting access (P1a ClickBooks or P1b Wave)'; };
  var problems = [];

  var dests = [];
  TABS.forEach(function (t) { if (t.id !== 'accounting') { dests.push({ key: t.id, top: true }); } });
  AKEYS.forEach(function (k) { dests.push({ key: 'accounting:' + k, top: false, k: k }); });
  dests.forEach(function (d) {
    if (d.top) {
      var g = SIDEBAR.filter(function (x) { return x.items.indexOf(d.key) >= 0; })[0];
      d.oldName = d.key === 'ntwarehouse-staging' ? 'NT Warehouse (STAGING · TEST)' : topLabel(d.key);
      d.old = g ? [plainGroup(g.group), d.oldName] : null;
      d.oldGroup = g ? plainGroup(g.group) : 'No button';
      var w = WHO_TOP[d.key];
      if (!w) { problems.push('no "who may open it" words for the screen "' + d.key + '": add them to WHO_TOP in scripts/build-menu-guide.js'); w = ['(not described yet)', 'sw']; }
      d.who = w[0]; d.whoKind = w[1];
    } else {
      var r = TAB_GROUPS.filter(function (x) { return x[1].indexOf(d.k) >= 0; })[0];
      d.oldName = acctLabel(d.k);
      d.oldRow = r ? plainGroup(r[0]) : '';
      d.old = r ? ['USA FINANCE', 'Accounting', d.oldRow, d.oldName] : null;
      d.oldGroup = r ? 'Accounting · ' + d.oldRow.split(' — ')[0] : 'No button';
      if (SUPER_ONLY_ACCT[d.k]) { d.who = SUPER_ONLY_ACCT[d.k]; d.whoKind = 'sa'; } else { d.who = 'Needs ' + hubWords(d.k) + (EXTRA[d.k] ? ' + ' + EXTRA[d.k] : ''); d.whoKind = 'sw'; }
    }
    delete d.k;
  });
  // where it lives in the new menu
  var destKey = function (tb) { return tb.s ? 'accounting:' + tb.s : tb.t; };
  var homes = {};
  REG.groups.forEach(function (g) { g.screens.forEach(function (sc) { sc.tabs.forEach(function (tb) {
    var k = destKey(tb); (homes[k] = homes[k] || []).push({ g: g.label, gid: g.id, line: sc.label, tab: tb.label, many: sc.tabs.length > 1, gAr: g.ar || '', lineAr: sc.ar || '' });
  }); }); });
  dests.forEach(function (d) {
    var h = homes[d.key] || [];
    if (h.length !== 1) { problems.push('the screen "' + d.key + '" has ' + h.length + ' places in the new menu (one expected)'); }
    d.nw = h[0] ? (h[0].many ? [h[0].g, h[0].line, h[0].tab] : [h[0].g, h[0].line]) : null;
    d.nwAr = h[0] && h[0].gAr && h[0].lineAr ? [h[0].gAr, h[0].lineAr] : null; // the Arabic names of its new menu place (v55.83-AGV)
    d.newGroup = h[0] ? h[0].g : 'Not in the new menu';
    d.name = h[0] ? h[0].tab : d.oldName;
    d.flag = !d.old ? 'new-only' : !d.nw ? 'old-only' : '';
    d.renamed = !!(d.old && d.nw && d.oldName.toLowerCase().replace(/[^a-z]/g, '') !== d.name.toLowerCase().replace(/[^a-z]/g, ''));
  });
  Object.keys(homes).forEach(function (k) { if (!dests.some(function (d) { return d.key === k; })) { problems.push('a new menu line points at "' + k + '", which is not a screen in the code'); } });

  var inside = [];
  REGISTER.forEach(function (r) {
    if (r.k === 'Screen' || !r.nm || SKIP.test(r.nm)) { return; }
    // The searchable and downloadable guide is shared with all staff.
    // Keep alert settings in the guide and omit the message-history section.
    if (r.d === 'alertsmessages' && /^(Every message sent in the Hub|Filters: conversations, team messages|One message in full, and per person)/.test(r.nm)) { return; }
    var nm = r.nm; FIXES.forEach(function (f) { nm = nm.replace(f[0], f[1]); }); nm = clean(nm);
    if (nm.length >= 3) { inside.push({ d: r.d, k: r.k, t: nm }); }
  });

  return {
    note: 'Generated by scripts/build-menu-guide.js from the menu code. Do not edit by hand: run node scripts/build-menu-guide.js',
    newMenuSuperOnly: page.indexOf("const mayUseNewFrame = userProfile?.role === 'super_admin';") >= 0,
    rulesPrint: rulesPrint,
    oldSidebar: SIDEBAR.map(function (g) { return { group: plainGroup(g.group), items: g.items }; }),
    acctRows: TAB_GROUPS.map(function (g) { return { row: plainGroup(g[0]), items: g[1] }; }),
    newMenu: REG.groups.map(function (g) { return { id: g.id, label: g.label, ar: g.ar || '', lines: g.screens.map(function (sc) { return { label: sc.label, tabs: sc.tabs.map(function (tb) { return { key: destKey(tb), label: tb.label }; }) }; }) }; }),
    dests: dests, inside: inside, problems: problems,
  };
}

function templateModule(root) {
  var html = rd('scripts/menu-guide-template.html', root);
  return '// Generated by scripts/build-menu-guide.js from scripts/menu-guide-template.html. Do not edit by hand.\n' +
    '// The Help · New menu guide page; __DATA__ is replaced by src/lib/menu-guide-data.json (plus who is looking).\n' +
    'export var MENU_GUIDE_TEMPLATE = ' + JSON.stringify(html) + ';\n';
}
// one record per line, so a change to the menu shows as a small, readable difference
function dataText(data) {
  return '{\n' + Object.keys(data).map(function (k) {
    var v = data[k];
    return JSON.stringify(k) + ': ' + (Array.isArray(v) && v.length ? '[\n' + v.map(function (x) { return '  ' + JSON.stringify(x); }).join(',\n') + '\n]' : JSON.stringify(v));
  }).join(',\n') + '\n}\n';
}

module.exports = { buildGuide: buildGuide, templateModule: templateModule, dataText: dataText };

if (require.main === module) {
  var data = buildGuide(ROOT);
  fs.writeFileSync(path.join(ROOT, 'src/lib/menu-guide-data.json'), dataText(data));
  fs.writeFileSync(path.join(ROOT, 'src/lib/menu-guide-template.js'), templateModule(ROOT));
  console.log('menu guide: ' + data.dests.length + ' screens, ' + data.newMenu.length + ' new menu groups, ' + data.inside.length + ' lines inside screens; who-rules fingerprint ' + data.rulesPrint +
    (WHO_REVIEWED_FOR ? '' : ' (set WHO_REVIEWED_FOR to it)'));
  if (data.problems.length) { console.log('PROBLEMS:\n - ' + data.problems.join('\n - ')); process.exitCode = 1; }
}
