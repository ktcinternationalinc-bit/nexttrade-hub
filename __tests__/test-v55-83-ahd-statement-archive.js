// v55.83-AHD — Tax portal → Bank reconciliation & statements: uploaded statements and the 2025 KTC archive.
// Max 12 Dec 2026: "If something was previously reconciled and I upload the statements, just leave them as previously reconciled.
// There's no need to re-reconcile them again." and "I want you to finish the SQL on the statements. Finish it."
// Every account number, amount and name here is made up (the repo is public). No network, no live database.
// PROVES:
//   1. the shared rule (statement-reconcile.js): archive month dates (May ending 30 May / June from 31 May, Aug 29 / Sep 30, Nov 28 /
//      Dec 29 line up; 4+ days off do not), the archive check (agrees / differs / dates / no closing / unavailable), the words, what a
//      statement and a grid cell show (a reconciled archive month stays "Reconciled (2025 archive)" with a separate Recheck note);
//   2. the report and the Home board use the same rule;
//   3. the screen: the grid cell (green A, plus an amber RECHECK strip when the PDF differs), the archive banner and its Accept button,
//      the legend, the history words, the "accept the months that agree" list;
//   4. after an upload (afterUploadSteps): accept from the archive when it agrees; "not installed" says nothing breaks; a difference is
//      Recheck with no call; a PDF added to a reconciled statement keeps it reconciled (another closing = a note); otherwise reconcile by
//      itself ONLY when autoReconcilePlan says yes — the yes / no cases;
//   5. the REAL route: grid archive checks (same account only, KTC only), detail archive block and can_accept, upload_done keeps the
//      status and says when the closing differs, archive_accept (rights, not installed, refusals in words);
//   6. the SQL for real on PGlite (Postgres 16): acct_stmt_accept_archive accepts ONLY in the allowed case, refuses a wrong closing,
//      a card / shared last 4 / other company, broken chain, a month not reconciled, bad dates, ticks, a stale revision, a locked
//      statement and the browser roles; 12 months accepted in order with real period boundaries; January 2026 reconciles by its lines on
//      top of December; reopen works; re-running is safe; the rollback keeps every row.
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var Module = require('module');
require('sucrase/register');
var React = require('react');
var ReactDOMServer = require('react-dom/server');

var ROOT = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

var R = require('../src/lib/statement-reconcile.js');
var REP = require('../src/lib/statement-report.js');
var RB = require('../src/lib/portal-recon-board.js');

// ---------- 1. the shared rule ----------
console.log('1. the shared rule: dates, the archive check, the words, what a statement and a cell show');
var md = R.archiveMonthDates('2025-02');
check('archive month dates: Feb 2025 = 1–28 Feb; Feb 2024 = 1–29 Feb; nonsense → null', md.from === '2025-02-01' && md.to === '2025-02-28' && R.archiveMonthDates('2024-02').to === '2024-02-29' && R.archiveMonthDates('2025-13') === null && R.archiveMonthDates('x') === null);
var realPeriods = [['2025-05-01', '2025-05-30', '2025-05'], ['2025-05-31', '2025-06-30', '2025-06'], ['2025-08-01', '2025-08-29', '2025-08'], ['2025-08-30', '2025-09-30', '2025-09'],
  ['2025-11-01', '2025-11-28', '2025-11'], ['2025-11-29', '2025-12-31', '2025-12'], ['2025-02-01', '2025-02-28', '2025-02'], ['2025-03-01', '2025-03-28', '2025-03']];
check('real bank periods line up: 1–30 May, 31 May–30 Jun, 1–29 Aug, 30 Aug–30 Sep, 1–28 Nov, 29 Nov–31 Dec (and 3 days early at most)', realPeriods.every(function (p) { return R.archiveDatesMatch(p[0], p[1], p[2]); }), realPeriods.filter(function (p) { return !R.archiveDatesMatch(p[0], p[1], p[2]); }));
var wrongPeriods = [['2025-03-01', '2025-03-27', '2025-03'], ['2025-01-05', '2025-01-31', '2025-01'], ['2025-01-01', '2025-01-20', '2025-01'], ['2025-01-15', '2025-02-14', '2025-02'],
  ['2025-05-31', '2025-06-30', '2025-05'], ['2025-04-27', '2025-05-31', '2025-05'], ['bad', '2025-05-31', '2025-05']];
check('no calendar month is guessed: ends 4 days early, starts 4 days late, half a month, mid-month to mid-month, another month → do not line up', wrongPeriods.every(function (p) { return !R.archiveDatesMatch(p[0], p[1], p[2]); }), wrongPeriods.filter(function (p) { return R.archiveDatesMatch(p[0], p[1], p[2]); }));
var ARCH = { opening_minor: 1000000, closing_minor: 1012345 };
var cA = R.archiveCheck({ period_from: '2025-01-01', period_to: '2025-01-31', closing_minor: 1012345 }, ARCH);
var cD = R.archiveCheck({ period_from: '2025-01-01', period_to: '2025-01-31', closing_minor: 1012395 }, ARCH);
var cT = R.archiveCheck({ period_from: '2025-01-06', period_to: '2025-01-31', closing_minor: 1012345 }, ARCH);
var cN = R.archiveCheck({ period_from: '2025-01-01', period_to: '2025-01-31', closing_minor: null }, ARCH);
var cU = R.archiveCheck({ period_from: '2025-01-01', period_to: '2025-01-31', closing_minor: 1012345 }, null);
check('the closing equal to the cent → agrees, difference 0', cA.state === 'agrees' && cA.difference_minor === 0 && cA.month === '2025-01' && cA.archive_closing_minor === 1012345);
check('50 cents more → differs, difference +0.50 (statement − archive)', cD.state === 'differs' && cD.difference_minor === 50);
check('dates 5 days off → "dates" (closings not compared); no closing → no_closing; archive numbers unreadable → unavailable', cT.state === 'dates' && cT.difference_minor === null && cN.state === 'no_closing' && cU.state === 'unavailable');
var nD = R.archiveNote(cD); var nT = R.archiveNote(cT);
check('the Recheck words say the concrete difference and that the archive stays reconciled', /^Recheck: the closing on this statement \(10,123\.95\) is not the 2025 archive closing \(10,123\.45\) — difference 0\.50\. The archive month stays reconciled/.test(nD), nD);
check('…and the dates when they do not line up', /^Recheck: this statement runs 2025-01-06 to 2025-01-31; the 2025 archive month runs 2025-01-01 to 2025-01-31\. The dates do not line up/.test(nT), nT);
check('no note when it agrees or when the archive could not be read', R.archiveNote(cA) === null && R.archiveNote(cU) === null && /equals the 2025 archive closing \(10,123\.45\) to the cent/.test(R.archiveAgreeText(cA)));
var shA = R.statementShownStatus({ status: 'reconciled', effective: 'reconciled', reconciled_basis: 'archive' }, cA);
var shO = R.statementShownStatus({ status: 'open', effective: 'open' }, cD);
var shL = R.statementShownStatus({ status: 'reconciled', effective: 'reconciled', reconciled_basis: 'lines' }, null);
check('accepted from the archive → "Reconciled (2025 archive)"; by its lines → "Reconciled"', shA.key === 'reconciled' && shA.label === 'Reconciled (2025 archive)' && shA.basis === 'archive' && shL.label === 'Reconciled' && shL.basis === 'lines');
check('an open statement in a reconciled archive month keeps the archive status, with the Recheck note beside it', shO.key === 'archive' && shO.label === 'Reconciled (2025 archive)' && shO.note === nD);
var shR = R.statementShownStatus({ status: 'open', effective: 'open', reopened: true }, cA);
check('AHF: a statement a person reopened is NOT kept green by the archive — Not reconciled, with the reason', shR.key === 'open' && shR.label === R.STATUS_LABELS.open && shR.note === R.REOPENED_NOTE && /Reopened by a person/.test(shR.note));
var mcR = R.monthCellStatus([{ id: 's9', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', effective: 'open', reopened: true, files: 1, archive_check: cA }], { status: 'reconciled', matched_count: 41, difference_minor: 0 });
check('AHF: …and its month cell shows open with the note (the amber RECHECK strip), not the archive green', mcR.status === 'open' && mcR.note === R.REOPENED_NOTE);
check('AHF: a reopened statement that was never reconciled again still shows the archive status only when it was NOT reopened', R.statementShownStatus({ status: 'open', effective: 'open' }, cA).key === 'archive');
check('without an archive month an open statement is "Not reconciled"; void is void', R.statementShownStatus({ status: 'open', effective: 'open' }, null).key === 'open' && R.statementShownStatus({ status: 'void', effective: 'void' }, cA).key === 'void');
var AR = { status: 'reconciled', matched_count: 41, difference_minor: 0 };
var mc0 = R.monthCellStatus([], AR);
var mcA = R.monthCellStatus([{ id: 's1', period_from: '2025-01-01', period_to: '2025-01-31', effective: 'open', files: 1, archive_check: cA }], AR);
var mcD = R.monthCellStatus([{ id: 's1', period_from: '2025-01-01', period_to: '2025-01-31', effective: 'open', files: 1, archive_check: cD }], AR);
var mcR = R.monthCellStatus([{ id: 's1', period_from: '2025-01-01', period_to: '2025-01-31', effective: 'reconciled', reconciled_basis: 'archive', files: 1, archive_check: cA }], AR);
var mcRv = R.monthCellStatus([{ id: 's1', period_from: '2025-01-01', period_to: '2025-01-31', effective: 'open', files: 1, archive_check: cA }], { status: 'needs_review', matched_count: 3, difference_minor: 125 });
var mcX = R.monthCellStatus([{ id: 's1', period_from: '2025-01-01', period_to: '2025-01-31', effective: 'recheck', files: 1 }, { id: 's2', period_from: '2025-01-01', period_to: '2025-01-31', effective: 'open', files: 1, archive_check: cA }], AR);
check('a reconciled archive month with no PDF → archive (title: lines matched, difference 0.00)', mc0.status === 'archive' && /41 lines matched, difference 0\.00/.test(mc0.title));
check('the PDF uploaded and it agrees → still archive (green), no note — never back to "not reconciled"', mcA.status === 'archive' && mcA.note === null && mcA.id === 's1');
check('the PDF differs → still archive, with the separate Recheck note (in the title too)', mcD.status === 'archive' && mcD.note === nD && mcD.title.indexOf(nD) >= 0);
check('accepted from the archive → reconciled, basis archive', mcR.status === 'reconciled' && mcR.basis === 'archive');
check('an archive month that needs review never lends its status: the open statement is open', mcRv.status === 'open' && mcRv.note === null && /needs review \(difference 1\.25\)/.test(mcRv.title));
check('a Recheck statement still wins the cell (worst first)', mcX.status === 'recheck' && mcX.count === 2);

// ---------- 2. the report and the Home board ----------
console.log('2. the report and the Home board use the same rule');
var dOpen = { statement: { status: 'open', effective: 'open', period_from: '2025-01-01', period_to: '2025-01-31' }, archive: { month: '2025-01', reconciled: true, matched_count: 41, difference_minor: 0, check: cD } };
check('report status of an open statement in a reconciled archive month = "Reconciled (2025 archive)"', REP.statusText(dOpen) === 'Reconciled (2025 archive)');
check('report: a "2025 archive" row with the Recheck note', /^Reconciled in the 2025 KTC archive \(41 lines matched, difference 0\.00\)\. /.test(REP.archiveReportText(dOpen)) && REP.archiveReportText(dOpen).indexOf(nD) >= 0);
var dAcc = { statement: { status: 'reconciled', effective: 'reconciled', reconciled_basis: 'archive', reconciled_by_name: 'Test Accountant', reconciled_at: '2026-12-12T10:00:00Z', closing_minor: 1012345, opening_minor: 1000000, opening_source: 'archive', period_from: '2025-01-01', period_to: '2025-01-31' },
  account: { kind: 'bank', last_four: '0101', bank_name: 'First Test Bank' }, archive: { month: '2025-01', reconciled: true, matched_count: 41, difference_minor: 0, check: cA, accepted: true },
  sum: { opening: 1000000, closing: 1012345, cleared_in: 0, cleared_out: 0, cleared_count: 0, book: 1000000, difference: 12345 }, outstanding: { in: 0, out: 0, count: 0 }, report: {}, lines: [], files: [] };
var repRows = (function () { try { return REP.reportSummaryRows(dAcc, 'KTC'); } catch (e) { return [['error', e.message]]; } })();
var flat = JSON.stringify(repRows);
check('report of an accepted month: status, "accepted from the 2025 archive" beside who reconciled, and the archive row', /Reconciled \(2025 archive\)/.test(flat) && /\(accepted from the 2025 archive\)/.test(flat) && /Accepted from the archive: The closing on this statement equals the 2025 archive closing/.test(flat), flat.slice(0, 600));
var bGrid = { accounts: [{ company: 'ktc', account_key: 'bank:0101:firsttestbank', kind: 'bank', last_four: '0101', bank_name: 'First Test Bank' }],
  statements: [{ id: 'b1', company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-01-01', period_to: '2025-01-31', effective: 'open', files: 1, archive_check: cD },
    { id: 'b2', company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-02-01', period_to: '2025-02-28', effective: 'reconciled', reconciled_basis: 'archive', files: 1 }],
  archive: [{ last_four: '0101', month: '2025-01', status: 'reconciled', matched_count: 41, difference_minor: 0 }, { last_four: '0101', month: '2025-02', status: 'reconciled', matched_count: 30, difference_minor: 0 }] };
var bb = RB.reconBoard(bGrid, 'ktc', '2025-01-01', '2025-12-31', '2025-04-15');
var bCells = bb.rows[0].cells;
check('Home board: January kept as archive with its note, February reconciled from the archive; both count as reconciled; 1 note', bCells[0].status === 'archive' && bCells[0].note === nD && bCells[1].status === 'reconciled' && bCells[1].basis === 'archive' && bb.totals.reconciled === 2 && bb.totals.notes === 1, bb.totals);
var boardUi = read('src/components/accounting-portal/PortalReconBoard.jsx');
check('Home board screen: the note in the cell title, an amber underline, the legend and the count', /c\.note/.test(boardUi) && /borderBottom: c\.note \? '4px solid ' \+ C\.check : undefined/.test(boardUi) && /archive month\{t\.notes === 1 \? '' : 's'\} to recheck/.test(boardUi) && /Archive kept; the new PDF differs \(Recheck\)/.test(boardUi));

// ---------- 3. the screen ----------
console.log('3. the screen');
var file = path.join(ROOT, 'src', 'components', 'BankStatementsPortal.jsx');
var src = fs.readFileSync(file, 'utf8');
var code = require('sucrase').transform(src, { transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', filePath: file }).code;
var m = new Module(file); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
var realReq = Module.createRequire(file);
m.require = function (name) {
  if (name === '../lib/supabase') { return { supabase: {} }; }
  if (name === '../lib/hub-fetch') { return { hubFetch: function () { throw new Error('no network in this test'); } }; }
  return realReq(name);
};
m._compile(code, file);
var UI = m.exports;
function html(el) { return ReactDOMServer.renderToStaticMarkup(el); }
var sGrid = {
  companies: [{ key: 'ktc', name: 'KTC', rights: { view: true, upload: true, reconcile: true } }],
  accounts: [{ company: 'ktc', account_key: 'bank:0101:firsttestbank', kind: 'bank', last_four: '0101', bank_name: 'First Test Bank', source: 'feed' }],
  statements: [
    { id: 'g1', company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-01-01', period_to: '2025-01-31', effective: 'open', files: 1, archive_check: cA, revision: 2 },
    { id: 'g2', company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-02-01', period_to: '2025-02-28', effective: 'open', files: 1, archive_check: R.archiveCheck({ period_from: '2025-02-01', period_to: '2025-02-28', closing_minor: 500 }, { opening_minor: 1, closing_minor: 400 }), revision: 1 },
    { id: 'g3', company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-03-01', period_to: '2025-03-31', effective: 'reconciled', reconciled_basis: 'archive', files: 1, archive_check: cA, revision: 3 },
    { id: 'g4', company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-04-01', period_to: '2025-04-30', effective: 'open', files: 1 },
  ],
  archive: ['2025-01', '2025-02', '2025-03'].map(function (ym) { return { company: 'ktc', last_four: '0101', month: ym, status: 'reconciled', matched_count: 9, difference_minor: 0 }; }),
};
var gh = html(React.createElement(UI.Grid, { grid: sGrid, openId: null, onOpen: function () {}, onEmpty: function () {} }));
var gRow = gh.split('<tr>').slice(2).filter(function (r) { return /First Test Bank/.test(r); })[0] || '';
var gCells = gRow.split('<td').slice(2);
function cellText(c) { var mk = c.match(/<(?:button|div)\b[^>]*>([^<]*)</); var bg = c.match(/background:(#[0-9a-f]{6})/); return (bg ? bg[1] : '') + '|' + (mk ? mk[1] : ''); }
check('Jan: the PDF agrees → green A, no RECHECK strip', cellText(gCells[0]) === '#16a34a|A' && !/RECHECK/.test(gCells[0]), cellText(gCells[0] || ''));
check('Feb: the PDF differs → still green A, plus the amber RECHECK strip; the hover says the difference', cellText(gCells[1]) === '#16a34a|A' && /data-recheck="1"/.test(gCells[1]) && /RECHECK/.test(gCells[1]) && /difference 1\.00/.test(gCells[1]), (gCells[1] || '').slice(0, 400));
check('Mar: accepted from the archive → green A✓; Apr (no archive month) → red !', cellText(gCells[2]) === '#16a34a|A✓' && cellText(gCells[3]) === '#dc2626|!', [cellText(gCells[2] || ''), cellText(gCells[3] || '')]);
var lg = html(React.createElement(UI.Legend, {}));
check('the legend explains the RECHECK strip (the archive stays reconciled)', /RECHECK<\/span>under a month: the new PDF does not agree with the 2025 archive \(the archive stays reconciled/.test(lg));
var acc = UI.acceptableArchive(sGrid);
check('AHF: the bulk accept button never re-accepts a month a person reopened on purpose', UI.acceptableArchive({ statements: [{ id: "r1", company: "ktc", effective: "open", reopened: true, archive_check: { state: "agrees" }, revision: 3, period_to: "2025-01-31" }] }).length === 0 && UI.acceptableArchive({ statements: [{ id: "r2", company: "ktc", effective: "open", archive_check: { state: "agrees" }, revision: 3, period_to: "2025-01-31" }] }).length === 1);
check('"Accept the 2025 archive months that agree": only open KTC statements whose check agrees, oldest first, with their revision', acc.length === 1 && acc[0].id === 'g1' && acc[0].revision === 2);
var bnA = html(React.createElement(UI.ArchiveBanner, { d: { statement: { status: 'open' }, archive: { month: '2025-01', reconciled: true, matched_count: 41, difference_minor: 0, closing_minor: 1012345, check: cA, can_accept: true } }, working: false, onAccept: function () {} }));
check('banner (agrees): reconciled in the 2025 archive, no need to reconcile again, and the Accept button', /Reconciled in the 2025 KTC archive<\/b> \(41 lines matched, difference 0\.00; archive closing 10,123\.45\)/.test(bnA) && /no need to reconcile it again/.test(bnA) && />Accept from the 2025 archive<\/button>/.test(bnA), bnA.slice(0, 500));
var bnD = html(React.createElement(UI.ArchiveBanner, { d: { statement: { status: 'open' }, archive: { month: '2025-01', reconciled: true, matched_count: 41, difference_minor: 0, closing_minor: 1012345, check: cD, can_accept: false } }, working: false, onAccept: function () {} }));
check('banner (differs): the archive status plus the amber Recheck line; no Accept button', /Reconciled in the 2025 KTC archive/.test(bnD) && bnD.indexOf(nD) >= 0 && /background:#ca8a04/.test(bnD) && !/Accept from the 2025 archive/.test(bnD));
var bnR = html(React.createElement(UI.ArchiveBanner, { d: { statement: { status: 'open' }, archive: { month: '2025-04', reconciled: false, matched_count: 3, difference_minor: 125, check: null } } }));
check('banner (archive month needs review): says so; the statement is reconciled on its own lines', /needs review \(difference 1\.25\)/.test(bnR) && /reconciled on its own lines/.test(bnR));
check('history words: accepted from the archive; reopened says it was', /^Accepted as reconciled from the 2025 archive \(2025-01\): closing 10,123\.45 equals the archive closing to the cent; locked$/.test(UI.eventText({ action: 'archive_accept', after: { month: '2025-01-01', closing_minor: 1012345 }, before: {} }))
  && /^Reopened \(it was accepted from the 2025 archive\): check again$/.test(UI.eventText({ action: 'reopen', before: { basis: 'archive' }, after: { reason: 'check again' } })), UI.eventText({ action: 'archive_accept', after: { month: '2025-01-01', closing_minor: 1012345 }, before: {} }));
check('the statement panel: archive banner + accept through the same route action; the badge uses the shared rule; the previous archive month is not called "not reconciled"', /<ArchiveBanner d=\{d\} working=\{working\} onAccept=\{function \(\) \{ act\(\{ action: 'archive_accept' \}/.test(src) && /STATUS_COLOR\[shownStatus\(d\)\.key\]/.test(src) && /d\.prior_archive && d\.prior_archive\.reconciled === true/.test(src));
var whats = read('src/components/WhatsNewWidget.jsx');
check('What’s New: AHD at the top with Max’s words, the SQL file to run once, and a super-admin Technical item', whats.indexOf("version: 'v55.83-AHD'") > 0 && whats.indexOf("version: 'v55.83-AHD'") < whats.indexOf("version: 'v55.83-AHC'") && /just leave them as previously reconciled/.test(whats) && /sql\/v55-83-AHD-statement-accept-archive\.sql/.test(whats) && /superAdminOnly: true, text: 'Technical: shared rule monthCellStatus/.test(whats));
check('the badge is AHD or a later build', /v55\.83-A(H[D-Z]|[I-Z][A-Z])/.test(read('src/components/WhatsNewWidget.jsx')) && read('src/app/page.jsx').includes('BUILD_HISTORY[0].version'));
check('one upload and many uploads both run the after-upload steps (many: one at a time, in date order)', /return afterUploadSteps\(d, read, rights\)\.then\(function \(res\) \{ props\.onSaved\(d\.statement_id, read, res\); \}/.test(src) && /return afterUploadSteps\(d, it\.seg \|\| null, rightsByCompany\.get\(it\.account\.company\)\)\.then/.test(src));

// ---------- 4. after an upload ----------
console.log('4. after an upload: accept from the archive, keep, or reconcile by itself only when nothing is left to judge');
function fakeCall(answers) {
  var calls = [];
  var f = function (body) { calls.push(body); var a = answers[body.action]; var v = typeof a === 'function' ? a(body) : a; return Promise.resolve(v === undefined ? { ok: false, error: 'not expected' } : v); };
  f.calls = calls; return f;
}
var RIGHTS = { view: true, upload: true, reconcile: true };
// a statement detail as the route gives it: prior reconciled (closing 1,000.00), two Hub lines in the period
function detail(over) {
  var d = { ok: true, statement: { id: 'st1', status: 'open', effective: 'open', period_from: '2026-01-01', period_to: '2026-01-31', closing_minor: 106000, revision: 3, opening_source: null },
    account: { kind: 'bank', last_four: '0101' }, prior: { id: 'p1', period_to: '2025-12-31', closing_minor: 100000, status: 'reconciled', effective: 'reconciled' }, first_statement: false, chain_break: false,
    sum: { opening: 100000 }, too_many_lines: false, payroll_hidden_count: 0, missing_lines: [],
    lines: [{ id: 'h1', date: '2026-01-06', amount: 10000, in_period: true, cleared: null }, { id: 'h2', date: '2026-01-21', amount: -4000, in_period: true, cleared: null }] };
  return Object.assign(d, over || {});
}
var READ = { lastFour: '0101', kind: 'bank', periodFrom: '2026-01-01', periodTo: '2026-01-31', checked: true, opening: 100000, closing: 106000, lines: [{ date: '2026-01-05', amount: 10000 }, { date: '2026-01-20', amount: -4000 }] };
function readWith(over) { return Object.assign({}, READ, over || {}); }

(async function () {
  try {
    var p = R.autoReconcilePlan(READ, detail());
    check('YES: the PDF adds up, opening = previous closing, every PDF line has exactly one Hub line (±3 days), difference 0 → tick both', p.ok === true && p.add.join() === 'h1,h2' && p.count === 2 && p.difference === 0, p);
    function no(name, rd, d, re) { var x = R.autoReconcilePlan(rd, d); check('NO: ' + name, x.ok === false && x.reasons.some(function (r) { return re.test(r); }), x); }
    no('wrong PDF account', readWith({lastFour:'9999'}), detail(), /account number/);
    no('missing PDF account', readWith({lastFour:null}), detail(), /account number/);
    no('different PDF period', readWith({periodFrom:'2025-12-31'}), detail(), /PDF dates/);
    no('different account type', readWith({kind:'card'}), detail(), /account type/);
    no('unread PDF lines', readWith({unread:1}), detail(), /read completely/);
    no('missing closing', readWith({closing:null}), detail(), /no closing balance/);
    no('gap after prior statement', READ, detail({gap:true}), /gap or overlap/);
    no('two same-day entries with only one distinct Hub ID', readWith({closing:120000,lines:[{date:'2026-01-05',amount:10000},{date:'2026-01-05',amount:10000}]}), detail({statement:Object.assign(detail().statement,{closing_minor:120000}),lines:[{id:'a',date:'2026-01-05',amount:10000,in_period:true},{id:'a',date:'2026-01-05',amount:10000,in_period:true}]}), /multiple possible/);
    no('the PDF does not add up (reader not checked)', readWith({ checked: false }), detail(), /do not add up to its closing balance/);
    no('the PDF opening is not the previous closing (the difference is named)', readWith({ opening: 100500 }), detail(), /opening on the PDF 1,005\.00 vs the previous closing 1,000\.00 \(difference 5\.00\)/);
    no('the PDF closing is not the saved closing', readWith({ closing: 106100 }), detail(), /closing on the PDF 1,061\.00 vs the closing saved 1,060\.00/);
    no('a PDF line with no Hub line', readWith({ lines: [{ date: '2026-01-05', amount: 10000 }, { date: '2026-01-20', amount: -4000 }, { date: '2026-01-25', amount: -1234 }] }), detail(), /1 PDF line with no Hub line \(same amount, within 3 days\): 2026-01-25 \u221212\.34/);
    no('a Hub line 4 days away does not count', READ, detail({ lines: [{ id: 'h1', date: '2026-01-09', amount: 10000, in_period: true }, { id: 'h2', date: '2026-01-21', amount: -4000, in_period: true }] }), /PDF line with no Hub line/);
    no('two Hub lines of the same amount near one PDF line (no guessing)', READ, detail({ lines: [{ id: 'h1', date: '2026-01-06', amount: 10000, in_period: true }, { id: 'h1b', date: '2026-01-04', amount: 10000, in_period: true }, { id: 'h2', date: '2026-01-21', amount: -4000, in_period: true }] }), /more than one Hub line of 100\.00 within 3 days/);
    no('a missing feed is distinct from a missing PDF', READ, detail({ lines: [] }), /PDF present. 2 statement entries, 0 Hub transactions for 2026-01-01 to 2026-01-31. Sync the bank or import/);
    no('the PDF shows nothing but the Hub has lines', readWith({ lines: [], closing: 100000 }), detail({ statement: Object.assign(detail().statement, { closing_minor: 100000 }) }), /the PDF shows no activity, but the Hub has 2 bank lines/);
    no('the previous statement is not reconciled', READ, detail({ prior: { id: 'p1', period_to: '2025-12-31', closing_minor: 100000, status: 'open', effective: 'open' } }), /previous statement \(ending 2025-12-31\) is not reconciled yet/);
    no('a first statement without an approved typed opening', READ, detail({ prior: null, first_statement: true, statement: Object.assign(detail().statement, { opening_source: 'typed', opening_minor: 100000 }) }), /first statement of the account: its opening balance must be typed once and approved by a second person/);
    no('lines already ticked', READ, detail({ lines: [{ id: 'h1', date: '2026-01-06', amount: 10000, in_period: true, cleared: 'manual' }, { id: 'h2', date: '2026-01-21', amount: -4000, in_period: true }] }), /already ticked/);
    no('an extra unmatched Hub row requires review', readWith({ lines: [{ date: '2026-01-05', amount: 10000 }] }), detail(), /no separate PDF match/);
    no('every line matched but the sum is still off', readWith({ lines: [{ date: '2026-01-05', amount: 10000 }] }), detail({ lines: [{ id: 'h1', date: '2026-01-05', amount: 10000, in_period: true }] }), /the difference would be \u221240\.00, not 0\.00/);
    no('the statement is already reconciled', READ, detail({ statement: Object.assign(detail().statement, { status: 'reconciled' }) }), /already reconciled/);
    no('the PDF could not be read here', null, detail(), /could not be read here/);
    var okFirst = R.autoReconcilePlan(READ, detail({ prior: null, first_statement: true, statement: Object.assign(detail().statement, { opening_source: 'typed', opening_minor: 100000, opening_approved_by_name: 'Second Person' }) }));
    check('YES: a first statement whose typed opening a second person approved', okFirst.ok === true, okFirst);

    var c1 = fakeCall({ archive_accept: { ok: true, revision: 5, basis: 'archive' } });
    var r1 = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', created: true, status: 'open', revision: 4, archive: { month: '2025-01', reconciled: true, check: cA } }, READ, RIGHTS, c1);
    check('archive month and it agrees → accepted from the archive (one call: archive_accept with the statement and its revision)', r1.kind === 'archive' && /^Accepted as reconciled from the 2025 archive\./.test(r1.text) && c1.calls.length === 1 && c1.calls[0].action === 'archive_accept' && c1.calls[0].statement_id === 'st1' && c1.calls[0].revision === 4, [r1, c1.calls]);
    var c2 = fakeCall({ archive_accept: { ok: false, code: 'archive_not_installed', error: 'x' } });
    var r2 = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', status: 'open', revision: 4, archive: { month: '2025-01', reconciled: true, check: cA } }, READ, RIGHTS, c2);
    check('before the SQL is run: kept as Reconciled (2025 archive), "nothing breaks"', r2.kind === 'archive' && /not installed yet — nothing breaks/.test(r2.text), r2);
    var c3 = fakeCall({});
    var r3 = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', status: 'open', revision: 4, archive: { month: '2025-01', reconciled: true, check: cD } }, READ, RIGHTS, c3);
    check('the PDF differs → Recheck with the difference, the archive status kept, nothing called', r3.kind === 'recheck' && /^Kept as Reconciled \(2025 archive\)\. Recheck: the closing on this statement \(10,123\.95\)/.test(r3.text) && c3.calls.length === 0, r3);
    var c3b = fakeCall({});
    var r3b = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', status: 'open', revision: 4, archive: { month: '2025-01', reconciled: true, check: cA } }, READ, { view: true, upload: true }, c3b);
    check('someone who may upload but not reconcile: kept as archive, nothing called', r3b.kind === 'archive' && c3b.calls.length === 0);
    var c4 = fakeCall({});
    var r4 = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', created: false, status: 'reconciled', reconciled_basis: 'lines', revision: 9, closing_note: null }, READ, RIGHTS, c4);
    check('a PDF added to a statement already reconciled → it stays Reconciled, nothing called', r4.kind === 'kept' && /stays Reconciled: adding a PDF never changes that/.test(r4.text) && c4.calls.length === 0, r4);
    var r5 = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', created: false, status: 'reconciled', reconciled_basis: 'archive', revision: 9, closing_note: { saved_minor: 1012345, pdf_minor: 1012400, difference_minor: 55, text: 'Recheck: the PDF just added shows a closing of 10,124.00 …' } }, READ, RIGHTS, fakeCall({}));
    check('…and when that PDF shows another closing: still Reconciled (2025 archive), the note shown as Recheck', r5.kind === 'recheck' && /stays Reconciled \(2025 archive\)/.test(r5.text) && /Recheck: the PDF just added shows a closing of 10,124\.00/.test(r5.text), r5);
    var c6 = fakeCall({ detail: detail(), auto_reconcile: function (b) { return { ok: true, revision: b.revision + 2 }; } });
    var r6 = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', status: 'open', revision: 3, archive: null }, READ, RIGHTS, c6);
    check('everything agrees: one atomic write, never separate tick/reconcile requests (v55.83-AHG: the read lines go without their words)', r6.kind === 'reconciled' && c6.calls.map(function (x) { return x.action; }).join() === 'detail,auto_reconcile' && c6.calls[1].read.opening === READ.opening && c6.calls[1].read.closing === READ.closing && JSON.stringify(c6.calls[1].read.lines) === JSON.stringify(READ.lines.map(function (l) { return { date: l.date, amount: l.amount }; })) && c6.calls[1].revision === 3 && /2 PDF lines matched/.test(r6.text), [r6, c6.calls]);
    var c7 = fakeCall({ detail: detail() });
    var r7 = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', status: 'open', revision: 3 }, readWith({ opening: 99000 }), RIGHTS, c7);
    check('…a doubt → nothing ticked, "Recheck:" with the reasons', r7.kind === 'recheck' && /^Not reconciled automatically — nothing was ticked\. Recheck: opening on the PDF 990\.00 vs the previous closing 1,000\.00/.test(r7.text) && c7.calls.length === 1, r7);
    var c8 = fakeCall({ detail: detail(), auto_reconcile: { ok: false, error: 'The difference is 0.01.' } });
    var r8 = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', status: 'open', revision: 3 }, READ, RIGHTS, c8);
    check('database refusal: read back, no compensating untick request', r8.kind === 'recheck' && c8.calls.map(function (x) { return x.action; }).join() === 'detail,auto_reconcile,detail' && /0.01/.test(r8.text), [r8, c8.calls]);
    var reads = 0;
    var lost = fakeCall({detail:function () { reads++; return reads===1 ? detail() : detail({statement:{effective:'reconciled'}}); },auto_reconcile:{ok:false,lost:true}});
    var lostResult = await UI.autoReconcileSteps('st1',READ,lost);
    check('lost committed response: verified by readback, never reversed', lostResult.kind==='reconciled' && lost.calls.map(function(x){return x.action;}).join()==='detail,auto_reconcile,detail');
    var c9 = fakeCall({});
    var r9 = await UI.afterUploadSteps({ ok: true, statement_id: 'st1', status: 'open', revision: 3 }, READ, { view: true, upload: true }, c9);
    check('…no right to reconcile → nothing is ticked or called', r9.kind === 'none' && c9.calls.length === 0);

    await routeTests();
    await sqlTests();
  } catch (e) {
    failN++; console.log('  ✗ the test itself failed: ' + (e && e.stack ? e.stack : e));
  }
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();

// ---------- 5. the REAL route ----------
async function routeTests() {
  console.log('5. the route: grid, detail, upload_done, archive_accept');
  var KTC = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk', NT = 'NEXTRADE_BOOKS';
  function U(n) { return '40000000-0000-4000-8000-' + ('000000000000' + n).slice(-12); }
  var P = { super: U(1), acct: U(2), viewer: U(3), ntacct: U(4) };
  var A = { super: U(11), acct: U(12), viewer: U(13), ntacct: U(14) };
  var TOK = {}; var AUTH_OF = {}; var PROFILE_OF = {};
  Object.keys(P).forEach(function (k) { TOK[k] = 'eyJhbGciOiJIUzI1NiJ9.ahd-' + k + '.sig'; AUTH_OF[TOK[k]] = A[k]; PROFILE_OF[A[k]] = P[k]; });
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test-key';
  process.env.HUB_SUPER_ADMIN_AUTH_USER_IDS = A.super;
  var ACCOUNTS = [
    { company_id: KTC, account_key: 'bank:0101:firsttestbank', kind: 'bank', last_four: '0101', bank_name: 'First Test Bank', currency: 'USD', is_private: false, payroll_account: false, source: 'feed', feed_ids: ['f1'] },
    { company_id: KTC, account_key: 'bank:0707:firsttestbank', kind: 'bank', last_four: '0707', bank_name: 'First Test Bank', currency: 'USD', is_private: false, payroll_account: false, source: 'feed', feed_ids: ['f7'] },
    { company_id: KTC, account_key: 'bank:0707:othertestbank', kind: 'bank', last_four: '0707', bank_name: 'Other Test Bank', currency: 'USD', is_private: false, payroll_account: false, source: 'feed', feed_ids: ['f8'] },
    { company_id: KTC, account_key: 'card:0303:cardtestbank', kind: 'card', last_four: '0303', bank_name: 'Card Test Bank', currency: 'USD', is_private: false, payroll_account: false, source: 'feed', feed_ids: ['f3'] },
    { company_id: NT, account_key: 'bank:0909:firsttestbank', kind: 'bank', last_four: '0909', bank_name: 'First Test Bank', currency: 'USD', is_private: false, payroll_account: false, source: 'feed', feed_ids: ['f9'] },
  ];
  var S, CALLS, OBJECTS, MISSING;
  var ARCHIVE = [
    { account_mask: '0101', month: '2025-01-01', status: 'reconciled', matched_count: 41, difference_cents: 0, opening: 1000000, closing: 1012345 },
    { account_mask: '0101', month: '2025-02-01', status: 'reconciled', matched_count: 30, difference_cents: 0, opening: 1012345, closing: 1010045 },
    { account_mask: '0101', month: '2025-03-01', status: 'needs_review', matched_count: 12, difference_cents: 125, opening: 1010045, closing: 1060045 },
    { account_mask: '0707', month: '2025-01-01', status: 'reconciled', matched_count: 2, difference_cents: 0, opening: 1000, closing: 2000 },
    { account_mask: '0303', month: '2025-01-01', status: 'reconciled', matched_count: 2, difference_cents: 0, opening: 1000, closing: 2000 },
  ];
  function reset() {
    S = {
      users: [{ id: P.super, role: 'super_admin', name: 'Owner' }, { id: P.acct, role: 'accountant', name: 'Outside Accountant' }, { id: P.viewer, role: 'staff', name: 'Report Reader' }, { id: P.ntacct, role: 'accountant', name: 'Other Accountant' }],
      module_permissions: [{ user_id: P.acct, module_name: 'accountant.statements.ktc', has_access: true }, { user_id: P.ntacct, module_name: 'accountant.statements.nextrade', has_access: true }]
        .concat(['tax_pack.view', 'tax_pack.company.ktc'].map(function (x) { return { user_id: P.viewer, module_name: x, has_access: true }; })),
      financial_visibility_permissions: [], app_settings: [], company_categories: [], expense_categories: [],
      acct_stmt_statements: [
        { id: U(101), company_id: KTC, account_key: 'bank:0101:firsttestbank', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', revision: 2, closing_minor: 1012345, opening_minor: null, reconciled_basis: null },
        { id: U(102), company_id: KTC, account_key: 'bank:0101:firsttestbank', period_from: '2025-02-01', period_to: '2025-02-28', status: 'open', revision: 1, closing_minor: 1010145, opening_minor: null, reconciled_basis: null },
        { id: U(103), company_id: KTC, account_key: 'bank:0101:firsttestbank', period_from: '2025-03-01', period_to: '2025-03-31', status: 'open', revision: 1, closing_minor: 1060045, opening_minor: null, reconciled_basis: null },
        { id: U(104), company_id: KTC, account_key: 'bank:0707:firsttestbank', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', revision: 1, closing_minor: 2000, reconciled_basis: null },
        { id: U(105), company_id: KTC, account_key: 'card:0303:cardtestbank', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', revision: 1, closing_minor: 2000, reconciled_basis: null },
        { id: U(106), company_id: NT, account_key: 'bank:0909:firsttestbank', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', revision: 1, closing_minor: 2000, reconciled_basis: null },
        { id: U(107), company_id: KTC, account_key: 'bank:0101:firsttestbank', period_from: '2025-04-01', period_to: '2025-04-30', status: 'reconciled', revision: 6, closing_minor: 1070000, opening_minor: 1060045, reconciled_basis: 'lines' },
      ],
      acct_stmt_files: [],
    };
    CALLS = { rpc: [] }; OBJECTS = {}; MISSING = {};
  }
  function vis(companies, priv) { return ACCOUNTS.filter(function (a) { return companies.indexOf(a.company_id) >= 0 && (priv || !a.is_private); }); }
  function stmt(id) { return S.acct_stmt_statements.filter(function (x) { return x.id === id; })[0] || null; }
  var RPC = {
    bank_visibility_profile_for_identity: function (a) { var p = PROFILE_OF[a.p_auth_user_id]; return { data: p ? [{ profile_id: p }] : [] }; },
    acct_stmt_grid: function (a) {
      return { data: { accounts: vis(a.p_companies, a.p_private), statements: S.acct_stmt_statements.filter(function (s) { return a.p_companies.indexOf(s.company_id) >= 0; })
        .map(function (s) { return { id: s.id, company_id: s.company_id, account_key: s.account_key, period_from: s.period_from, period_to: s.period_to, effective: s.status === 'reconciled' ? 'reconciled' : 'open', files: 1, has_closing: true }; }),
        archive: a.p_companies.indexOf(KTC) >= 0 ? ARCHIVE.map(function (x) { return { account_mask: x.account_mask, month: x.month, status: x.status, matched_count: x.matched_count, difference_cents: x.difference_cents }; }) : [] } };
    },
    acct_stmt_account_list: function (a) { return { data: vis(a.p_companies, a.p_private) }; },
    acct_stmt_detail: function (a) {
      var s = stmt(a.p_statement); if (!s) { return { data: null }; }
      var acc = vis([s.company_id], a.p_private).filter(function (x) { return x.account_key === s.account_key; })[0];
      var prior = S.acct_stmt_statements.filter(function (x) { return x.company_id === s.company_id && x.account_key === s.account_key && x.period_to < s.period_from; }).sort(function (x, y) { return x.period_to < y.period_to ? 1 : -1; })[0] || null;
      return { data: { statement: Object.assign({}, s, { effective: s.status === 'reconciled' ? 'reconciled' : 'open', closing_source: 'read' }), account: acc,
        prior: prior ? { id: prior.id, period_from: prior.period_from, period_to: prior.period_to, closing_minor: prior.closing_minor, status: prior.status, effective: prior.status === 'reconciled' ? 'reconciled' : 'open' } : null,
        lines: [], missing_lines: [], files: [], events: [], line_count: 0 } };
    },
    tax_pack_archive_reconciliations: function (a) {
      if (MISSING.archive) { return { error: { code: 'PGRST202', message: 'no such function' } }; }
      return { data: ARCHIVE.filter(function (x) { return x.month >= a.p_from && x.month <= a.p_to; }).map(function (x) { return { account_mask: x.account_mask, month: x.month, status: x.status, matched_count: x.matched_count, difference_cents: x.difference_cents }; }) };
    },
    monthly_bank_ktc_archive_statement: function (a) {
      var x = ARCHIVE.filter(function (y) { return y.month === a.p_month && y.account_mask === a.p_last_four && y.status === 'reconciled'; })[0];
      return { data: x ? { opening: x.opening, closing: x.closing, count: x.matched_count, deposits: 0, withdrawals: 0, verifiedAt: '2026-12-01T00:00:00Z' } : null };
    },
    acct_stmt_file_add: function (a) {
      var target = S.acct_stmt_statements.filter(function (x) { return x.company_id === a.p_company && x.account_key === a.p_account_key && x.period_from === a.p_from && x.period_to === a.p_to; })[0];
      S.acct_stmt_files.push({ id: a.p_file, statement_id: target ? target.id : U(199), company_id: a.p_company, account_key: a.p_account_key, sha256: a.p_sha256 });
      return { data: { ok: true, statement_id: target ? target.id : U(199), file_id: a.p_file, created: !target } };
    },
    acct_stmt_accept_archive: function (a) {
      if (MISSING.accept) { return { error: { code: 'PGRST202', message: 'Could not find the function' } }; }
      if (MISSING.answer) { return { data: MISSING.answer }; }
      return { data: { ok: true, revision: a.p_revision + 1, signature: 'a'.repeat(64), basis: 'archive' } };
    },
  };
  function val(r, c) { return r[c] === undefined ? null : r[c]; }
  function builder(table) {
    var st = { filters: [], limit: null, write: false };
    var api = {
      eq: function (c, v) { st.filters.push(function (r) { return val(r, c) === v; }); },
      neq: function (c, v) { st.filters.push(function (r) { return val(r, c) !== v; }); },
      lte: function (c, v) { st.filters.push(function (r) { return val(r, c) <= v; }); },
      gte: function (c, v) { st.filters.push(function (r) { return val(r, c) >= v; }); },
      in: function (c, a) { st.filters.push(function (r) { return (a || []).indexOf(val(r, c)) >= 0; }); },
      limit: function (n) { st.limit = n; },
      update: function () { st.write = true; }, insert: function () { st.write = true; }, upsert: function () { st.write = true; }, delete: function () { st.write = true; },
    };
    function result() {
      if (st.write) { CALLS.writes = (CALLS.writes || 0) + 1; return { data: null, error: { message: 'writes are not allowed in this test' } }; }
      var got = (S[table] || []).filter(function (r) { return st.filters.every(function (f) { return f(r); }); });
      if (st.limit) { got = got.slice(0, st.limit); }
      return { data: got.map(function (r) { return Object.assign({}, r); }), error: null };
    }
    var proxy = new Proxy({}, { get: function (t, k) {
      if (k === 'then') { return function (res, rej) { return Promise.resolve(result()).then(res, rej); }; }
      if (k === 'maybeSingle' || k === 'single') { return function () { var r = result(); return Promise.resolve(r.error ? r : { data: r.data[0] || null, error: null }); }; }
      return function () { if (api[k]) { api[k].apply(null, arguments); } return proxy; };
    } });
    return proxy;
  }
  var fakeDb = {
    auth: { getUser: function (t) { var id = AUTH_OF[t] || null; return Promise.resolve(id ? { data: { user: { id: id } }, error: null } : { data: { user: null }, error: { message: 'bad' } }); } },
    rpc: function (name, args) {
      CALLS.rpc.push({ name: name, args: args });
      var f = RPC[name]; var r = f ? f(args || {}) : { data: null, error: { code: 'PGRST202', message: 'no such function' } };
      return Promise.resolve({ data: r.data === undefined ? null : r.data, error: r.error || null });
    },
    from: function (t) { return builder(t); },
    storage: { from: function (bucket) {
      return {
        createSignedUploadUrl: function (p) { return Promise.resolve({ data: { signedUrl: 'https://db.test/up', token: 'up-token', path: p }, error: null }); },
        download: function (p) { var b = OBJECTS[bucket + '|' + p]; return Promise.resolve(b ? { data: new Blob([b]), error: null } : { data: null, error: { message: 'Object not found' } }); },
      };
    } },
  };
  var stubPath = path.join(__dirname, '.ahd-statements-supabase-stub.js');
  fs.writeFileSync(stubPath, 'module.exports = { createClient: function () { return global.__AHD_FAKE_DB; } };\n');
  global.__AHD_FAKE_DB = fakeDb;
  var origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request) { if (request === '@supabase/supabase-js') { return stubPath; } return origResolve.apply(this, arguments); };
  try {
    var route = require('../src/app/api/accounting/statements/route.js');
    var SRV = require('../src/lib/statement-portal-server.js');
    var call = async function (who, body) {
      var h = { origin: 'https://hub.test', 'content-type': 'application/json' };
      if (who) { h.authorization = 'Bearer ' + TOK[who]; }
      var r = await route.POST(new Request('https://hub.test/api/accounting/statements', { method: 'POST', body: JSON.stringify(body), headers: h }));
      return { status: r.status, j: await r.json() };
    };
    var rpcs = function (n) { return CALLS.rpc.filter(function (c) { return c.name === n; }); };

    reset();
    var g = await call('acct', { action: 'grid' });
    var byId = {}; (g.j.statements || []).forEach(function (s) { byId[s.id] = s; });
    var nums = rpcs('monthly_bank_ktc_archive_statement');
    check('grid: archive numbers are read only for reconciled archive months that have a statement of THE account with those last 4 (Jan + Feb of ••0101)', g.status === 200 && nums.length === 2 && nums.every(function (c) { return c.args.p_last_four === '0101'; }) && nums.map(function (c) { return c.args.p_month; }).sort().join() === '2025-01-01,2025-02-01', nums.map(function (c) { return c.args; }));
    check('grid: January agrees (with its revision), February differs by 1.00 — the statement−archive difference', byId[U(101)].archive_check.state === 'agrees' && byId[U(101)].revision === 2 && byId[U(102)].archive_check.state === 'differs' && byId[U(102)].archive_check.difference_minor === 100, [byId[U(101)].archive_check, byId[U(102)].archive_check]);
    check('grid: no check for a month the archive does not show as reconciled, a card, a shared last 4, or another company', !byId[U(103)].archive_check && !byId[U(104)].archive_check && !byId[U(105)].archive_check && !byId[U(106)]);
    check('grid: no 9+ digit number in the answer', !/\d{9,}/.test(JSON.stringify(g.j).replace(/"[0-9a-f-]{36}"/g, '""').replace(/"[A-Za-z0-9]{40,}"/g, '""')));
    reset();
    await call('ntacct', { action: 'grid' });
    check('grid for someone without KTC: the archive is not read at all', rpcs('monthly_bank_ktc_archive_statement').length === 0 && rpcs('tax_pack_archive_reconciliations').length === 0);

    reset();
    var d1 = await call('acct', { action: 'detail', statement_id: U(101) });
    check('detail (agrees): archive month 2025-01, reconciled, 41 lines matched, archive closing, can_accept for the accountant', d1.status === 200 && d1.j.archive && d1.j.archive.month === '2025-01' && d1.j.archive.reconciled === true && d1.j.archive.matched_count === 41 && d1.j.archive.closing_minor === 1012345 && d1.j.archive.check.state === 'agrees' && d1.j.archive.can_accept === true && d1.j.archive.accepted === false, d1.j.archive);
    var d1v = await call('viewer', { action: 'detail', statement_id: U(101) });
    check('…a view-only person sees the archive but cannot accept', d1v.status === 200 && d1v.j.archive.reconciled === true && d1v.j.archive.can_accept === false);
    var d2 = await call('acct', { action: 'detail', statement_id: U(102) });
    check('detail (differs): no Accept, the check says differs; the previous month (open) is kept as archive (prior_archive)', d2.j.archive.check.state === 'differs' && d2.j.archive.can_accept === false && d2.j.prior_archive && d2.j.prior_archive.reconciled === true && d2.j.prior_archive.check.state === 'agrees', [d2.j.archive, d2.j.prior_archive]);
    var d3 = await call('acct', { action: 'detail', statement_id: U(103) });
    check('detail (archive month needs review): reconciled false with its difference, no numbers read', d3.j.archive && d3.j.archive.reconciled === false && d3.j.archive.difference_minor === 125 && !d3.j.archive.can_accept);
    var d4 = await call('acct', { action: 'detail', statement_id: U(104) });
    var d5 = await call('acct', { action: 'detail', statement_id: U(105) });
    check('detail: a shared last 4 and a card are never matched to the archive', d4.j.archive === null && d5.j.archive === null);
    var d7 = await call('acct', { action: 'detail', statement_id: U(107) });
    check('detail: a statement reconciled by its lines says so (basis lines)', d7.j.statement.reconciled_basis === 'lines' && d7.j.archive === null);
    reset(); MISSING.archive = true;
    var d1m = await call('acct', { action: 'detail', statement_id: U(101) });
    check('detail when the archive cannot be read: "unavailable", nothing else breaks', d1m.status === 200 && d1m.j.archive && d1m.j.archive.unavailable === true && d1m.j.archive.can_accept === false);

    console.log('   upload_done: the status is kept and a different closing is a note');
    reset();
    S.acct_stmt_statements.push({ id: U(108), company_id: KTC, account_key: 'bank:0101:firsttestbank', period_from: '2025-05-01', period_to: '2025-05-30', status: 'reconciled', revision: 4, closing_minor: 1080000, opening_minor: 1070000, reconciled_basis: 'lines' });
    var pdf = Buffer.alloc(3000, 0x20); Buffer.from('%PDF-1.4\n% made-up second copy\n').copy(pdf);
    var h = crypto.createHash('sha256').update(pdf).digest('hex');
    var base = { company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-05-01', period_to: '2025-05-30', sha256: h, bytes: pdf.length, statement_id: U(108) };
    var st = await call('acct', Object.assign({ action: 'upload_start' }, base));
    OBJECTS['bank-statements|' + st.j.path] = pdf;
    var up = await call('acct', Object.assign({ action: 'upload_done', file_id: st.j.file_id, ticket: st.j.ticket, expires_at: st.j.expires_at, closing_minor: 1080100, closing_source: 'read' }, base));
    check('a second PDF added to a reconciled statement: saved, still reconciled (status + basis returned), no write by the Hub', st.status === 200 && up.status === 200 && up.j.ok === true && up.j.created === false && up.j.status === 'reconciled' && up.j.reconciled_basis === 'lines' && up.j.revision === 4 && !CALLS.writes, up.j);
    check('…its other closing comes back as a note with the difference; the saved closing is kept', up.j.closing_note && up.j.closing_note.saved_minor === 1080000 && up.j.closing_note.pdf_minor === 1080100 && up.j.closing_note.difference_minor === 100 && /^Recheck: the PDF just added shows a closing of 10,801\.00; the statement’s saved closing is 10,800\.00 \(difference 1\.00\)\. Nothing was changed: the statement keeps its closing and stays Reconciled\.$/.test(up.j.closing_note.text), up.j.closing_note);
    reset();
    var pdf2 = Buffer.alloc(3100, 0x20); Buffer.from('%PDF-1.4\n% made-up january\n').copy(pdf2);
    var base2 = { company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-01-01', period_to: '2025-01-31', sha256: crypto.createHash('sha256').update(pdf2).digest('hex'), bytes: pdf2.length, statement_id: U(101) };
    var st2 = await call('acct', Object.assign({ action: 'upload_start' }, base2));
    OBJECTS['bank-statements|' + st2.j.path] = pdf2;
    var up2 = await call('acct', Object.assign({ action: 'upload_done', file_id: st2.j.file_id, ticket: st2.j.ticket, expires_at: st2.j.expires_at, closing_minor: 1012345, closing_source: 'read' }, base2));
    check('a January PDF of ••0101: the answer carries the archive check (agrees), status open, revision — so the screen can accept it', up2.status === 200 && up2.j.status === 'open' && up2.j.revision === 2 && up2.j.closing_note === null && up2.j.archive && up2.j.archive.reconciled === true && up2.j.archive.check.state === 'agrees', up2.j);

    console.log('   archive_accept');
    reset();
    var a0 = await call('viewer', { action: 'archive_accept', statement_id: U(101), revision: 2 });
    check('a view-only person cannot accept (403), the database is not asked', a0.status === 403 && rpcs('acct_stmt_accept_archive').length === 0);
    var a1 = await call('acct', { action: 'archive_accept', statement_id: U(101), revision: 2, user_id: P.super });
    var ac = rpcs('acct_stmt_accept_archive')[0];
    check('the accountant accepts: the database is asked with the statement, its revision, the SIGNED-IN person and private off', a1.status === 200 && a1.j.ok === true && a1.j.revision === 3 && a1.j.basis === 'archive' && ac.args.p_statement === U(101) && ac.args.p_revision === 2 && ac.args.p_actor === P.acct && ac.args.p_private === false, [a1.j, ac && ac.args]);
    var a2 = await call('acct', { action: 'archive_accept', statement_id: U(101), revision: 'x' });
    check('a bad revision is refused before the database', a2.status === 400 && rpcs('acct_stmt_accept_archive').length === 1);
    var a3 = await call('super', { action: 'archive_accept', statement_id: U(106), revision: 1 });
    check('another company (Nextrade) → "not in the 2025 KTC archive", the database is not asked', a3.status === 409 && a3.j.code === 'no_archive' && rpcs('acct_stmt_accept_archive').length === 1);
    MISSING.accept = true;
    var a4 = await call('acct', { action: 'archive_accept', statement_id: U(101), revision: 2 });
    check('before the SQL is run: 503 archive_not_installed, the words say it stays Reconciled (2025 archive) and nothing breaks', a4.status === 503 && a4.j.code === 'archive_not_installed' && a4.j.error === SRV.ARCHIVE_STEP_MISSING && /nothing breaks/.test(a4.j.error) && /sql\/v55-83-AHD-statement-accept-archive\.sql/.test(a4.j.error));
    MISSING.accept = false;
    var refusals = [
      [{ error: 'archive_difference', difference: 50, closing: 1012395, archive_closing: 1012345, month: '2025-01-01' }, /^Recheck: the closing on this statement \(10,123\.95\) is not the 2025 archive closing \(10,123\.45\) — difference 0\.50\. Nothing was changed/],
      [{ error: 'archive_dates', period_from: '2025-01-06', period_to: '2025-01-31', archive_from: '2025-01-01', archive_to: '2025-01-31' }, /^Recheck: this statement runs 2025-01-06 to 2025-01-31; the 2025 archive month runs 2025-01-01 to 2025-01-31/],
      [{ error: 'archive_chain', prior_to: '2024-12-31', prior_closing: 999000, archive_opening: 1000000 }, /^Recheck: the previous statement \(ending 2024-12-31\) closes at 9,990\.00, but this month’s 2025 archive opening is 10,000\.00 — difference 10\.00\. The chain does not hold/],
      [{ error: 'archive_chain', archive_prior_month: '2024-12-01', prior_closing: null, archive_opening: 1000000 }, /^Recheck: the previous archive month \(2024-12\) is not reconciled, but this month’s 2025 archive opening is 10,000\.00\. The chain does not hold/],
      [{ error: 'archive_opening', opening: 1000100, archive_opening: 1000000 }, /^Recheck: the opening typed on this statement \(10,001\.00\) is not the 2025 archive opening \(10,000\.00\)/],
      [{ error: 'archive_not_reconciled', month: '2025-01-01' }, /not reconciled in the 2025 archive/],
      [{ error: 'archive_account' }, /a card, or not the only KTC bank account with those last 4 digits/],
      [{ error: 'has_ticks' }, /never both: untick them first/],
      [{ error: 'prior_open', prior_to: '2024-12-31' }, /2024-12-31/],
      [{ error: 'locked' }, /./],
    ];
    for (var i = 0; i < refusals.length; i++) {
      MISSING.answer = refusals[i][0];
      var rr = await call('acct', { action: 'archive_accept', statement_id: U(101), revision: 2 });
      check('refusal "' + refusals[i][0].error + '" → 409 in plain words, nothing changed', rr.status === 409 && rr.j.ok === false && rr.j.code === refusals[i][0].error && refusals[i][1].test(rr.j.error) && (refusals[i][0].error === 'locked' || refusals[i][0].error === 'prior_open' || /Nothing was changed|nothing was changed/.test(rr.j.error)), rr.j);
    }
    MISSING.answer = null;
    reset();
    var autoDenied = await call('viewer', {action:'auto_reconcile',statement_id:U(107),revision:6,read:READ});
    check('automatic endpoint refuses view-only access',autoDenied.status===403 && rpcs('acct_stmt_auto_reconcile').length===0);
    var oldDetail = RPC.acct_stmt_detail;
    var target = stmt(U(107)); Object.assign(target,{status:'open',period_from:'2026-01-01',period_to:'2026-01-31',closing_minor:106000,opening_minor:null});
    RPC.acct_stmt_detail = function(a) {
      var r=oldDetail(a); if(a.p_statement!==U(107))return r;
      r.data.prior={id:U(108),period_from:'2025-12-01',period_to:'2025-12-31',closing_minor:100000,status:'reconciled',effective:'reconciled'};
      r.data.lines=[{id:U(201),date:'2026-01-06',amount:10000},{id:U(202),date:'2026-01-21',amount:-4000}];
      r.data.files=[{id:U(301),bytes:100,sha256:'a'.repeat(64)}];
      return r;
    };
    RPC.acct_stmt_auto_reconcile=function(a){ return {data:{ok:true,revision:a.p_revision+2,count:2}}; };
    var autoStale = await call('acct',{action:'auto_reconcile',statement_id:U(107),revision:5,read:READ});
    check('automatic endpoint rejects a stale revision',autoStale.status===409 && rpcs('acct_stmt_auto_reconcile').length===0);
    var wrongPdf = await call('acct',{action:'auto_reconcile',statement_id:U(107),revision:6,read:readWith({lastFour:'9999'})});
    check('automatic endpoint independently rejects wrong-account PDF',wrongPdf.status===409 && wrongPdf.j.code==='auto_recheck' && rpcs('acct_stmt_auto_reconcile').length===0,wrongPdf.j);
    var autoOk = await call('acct',{action:'auto_reconcile',statement_id:U(107),revision:6,read:READ,user_id:P.super});
    var autoArgs=rpcs('acct_stmt_auto_reconcile')[0];
    check('automatic endpoint recomputes plan and uses verified actor, source snapshot and one RPC',autoOk.j.ok && autoArgs.args.p_actor===P.acct && autoArgs.args.p_lines.length===2 && autoArgs.args.p_lines[0].amount===10000 && autoArgs.args.p_opening===100000,[autoOk.j,autoArgs]);
    RPC.acct_stmt_auto_reconcile=function(){return {error:{message:'connection lost'}};};
    var autoLost=await call('acct',{action:'auto_reconcile',statement_id:U(107),revision:6,read:READ});
    check('automatic endpoint reports uncertain write honestly',autoLost.status===503 && autoLost.j.lost===true && !/Nothing was changed/.test(autoLost.j.error),autoLost.j);
    RPC.acct_stmt_detail=oldDetail;
    check('the route never writes a table itself', !CALLS.writes);
    var srvSrc = read('src/lib/statement-portal-server.js');
    check('server lib: var + string concatenation (no template literals); the action is dispatched', srvSrc.indexOf(String.fromCharCode(96)) < 0 && /if \(action === 'archive_accept'\) \{ return await acceptArchive\(who, body\); \}/.test(srvSrc));
  } finally {
    Module._resolveFilename = origResolve;
    try { fs.unlinkSync(stubPath); } catch (e) {}
  }
}

// ---------- 6. the SQL for real (PGlite) ----------
async function sqlTests() {
  console.log('6. the SQL on a real Postgres 16 (PGlite)');
  var PGlite;
  try { PGlite = require('@electric-sql/pglite').PGlite; }
  catch (e) {
    try { PGlite = Module.createRequire(path.resolve(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite').PGlite; }
    catch (e2) { failN++; console.log('  ✗ PGlite not found (set PGLITE_DIR) — the SQL part did not run'); return; }
  }
  var KTC = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
  function U(n) { return '50000000-0000-4000-8000-' + ('000000000000' + n).slice(-12); }
  var ALICE = U(1), BOB = U(2);
  var install = read('sql/accounting-portal-statements.sql');
  var ahd = read('sql/v55-83-AHD-statement-accept-archive.sql');
  var ahdBack = read('sql/v55-83-AHD-statement-accept-archive-ROLLBACK.sql');
  var fixture = [
    'create role anon; create role authenticated; create role service_role bypassrls;',
    'create schema storage;',
    'create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);',
    'create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);',
    'alter table storage.objects enable row level security;',
    'create table public.users (id uuid primary key, name text);',
    'create table public.bank_connections (id uuid primary key, institution_name text);',
    'create table public.plaid_accounts (id uuid primary key, connection_id uuid, plaid_account_id text, name text, mask text, type text,',
    '  iso_currency text, wave_business_id text, is_private boolean, excluded_wave_business_id text, hide_unlinked_transactions boolean);',
    'create table public.bank_transactions (id uuid primary key, wave_business_id text, account_id text, date date, posted_date date,',
    '  amount_abs numeric(14,2), direction text, pending boolean, review_status text, iso_currency text, name text, merchant_name text,',
    '  category text, hub_category text, company_category text, classification text, wave_category_name text);',
    // the archive (made-up months) and two stand-ins with the live functions' shapes
    'create table public.test_archive (account_mask text, month_start date, status text, matched_count int, difference_cents bigint, opening_cents bigint, closing_cents bigint);',
    'create function public.tax_pack_archive_reconciliations(p_from date, p_to date) returns jsonb language sql stable as $$',
    "  select coalesce(jsonb_agg(jsonb_build_object('account_mask', account_mask, 'month', month_start, 'status', status, 'matched_count', matched_count, 'difference_cents', difference_cents) order by account_mask, month_start), '[]'::jsonb)",
    "  from public.test_archive where month_start >= p_from and (month_start + interval '1 month' - interval '1 day')::date <= p_to $$;",
    'create function public.monthly_bank_ktc_archive_statement(p_month date, p_last_four text) returns jsonb language sql stable as $$',
    "  select jsonb_build_object('opening', opening_cents, 'closing', closing_cents, 'count', matched_count, 'verifiedAt', '2026-12-01T00:00:00Z')",
    "  from public.test_archive where month_start = p_month and account_mask = p_last_four and status = 'reconciled' $$;",
    'alter default privileges in schema public grant all on tables to anon, authenticated, service_role;',
  ].join('\n');
  var db = new PGlite();
  var asService = false;
  async function rows(q, p) { return (await db.query(q, p)).rows; }
  async function one(q, p) { return (await rows(q, p))[0]; }
  async function val(q, p) { var o = await one(q, p); return o ? o[Object.keys(o)[0]] : undefined; }
  async function owner(fn) { var was = asService; await db.exec('reset role'); asService = false; try { return await fn(); } finally { if (was) { await db.exec('set role service_role'); asService = true; } } }
  async function fnc(f, args) { return (await one('select public.' + f + ' as r', args)).r; }
  async function rev(id) { return Number(await val('select revision from public.acct_stmt_statements where id = $1', [id])); }
  async function accept(id, actor, r) { return fnc('acct_stmt_accept_archive($1,$2,$3,false)', [id, r === undefined ? await rev(id) : r, actor === undefined ? ALICE : actor]); }
  async function eff(id) { return owner(function () { return val('select public.acct_stmt_effective($1) as v', [id]); }); }
  var shaN = 0; function sha() { shaN++; return crypto.createHash('sha256').update('made-up statement ' + shaN).digest('hex'); }
  var fileN = 100; async function addStmt(key, from, to, closing, company, folder) {
    fileN++; var fid = U(fileN);
    var r = await fnc("acct_stmt_file_add($1,$2,false,null,$3,$4,$5,$6,$7,$8,$9,2048,$10)", [company || KTC, key, from, to, closing, closing === null ? null : 'read', fid, (folder || 'ktc') + '/' + fid + '.pdf', sha(), ALICE]);
    if (!r.ok) { throw new Error('file_add ' + key + ' ' + from + ': ' + JSON.stringify(r)); }
    return r.statement_id;
  }
  try {
    await db.exec(fixture);
    await db.exec(install);
    await db.exec(ahd);
    await db.exec(ahd);
    await db.exec(read('sql/statement-auto-atomic.sql'));
    await db.exec(read('sql/statement-auto-atomic.sql'));
    check('SQL atomic reconcile is server-only', await val("select has_function_privilege('service_role','public.acct_stmt_auto_reconcile(uuid,integer,uuid,boolean,jsonb,bigint,bigint)','execute') and not has_function_privilege('authenticated','public.acct_stmt_auto_reconcile(uuid,integer,uuid,boolean,jsonb,bigint,bigint)','execute') and not has_function_privilege('anon','public.acct_stmt_auto_reconcile(uuid,integer,uuid,boolean,jsonb,bigint,bigint)','execute')") === true);
    check('SQL: the base install, then the AHD file twice — no error (re-runnable)', true);
    var cons = {}; (await rows("select conname, pg_get_constraintdef(oid) d from pg_constraint where conname in ('acct_stmt_statements_opening_source_check','acct_stmt_events_action_check','acct_stmt_statements_reconciled_basis_check')")).forEach(function (x) { cons[x.conname] = x.d; });
    check('SQL: the named checks (as on live) now allow the archive opening, the archive_accept history row and the basis (only when reconciled)', /'archive'/.test(cons.acct_stmt_statements_opening_source_check || '') && /'archive_accept'/.test(cons.acct_stmt_events_action_check || '') && /'reconcile'/.test(cons.acct_stmt_events_action_check || '') && /status = 'reconciled'/.test(cons.acct_stmt_statements_reconciled_basis_check || ''), cons);
    var priv = await one("select has_function_privilege('service_role','public.acct_stmt_accept_archive(uuid,integer,uuid,boolean)','execute') s, has_function_privilege('authenticated','public.acct_stmt_accept_archive(uuid,integer,uuid,boolean)','execute') a, has_function_privilege('anon','public.acct_stmt_accept_archive(uuid,integer,uuid,boolean)','execute') n, has_function_privilege('authenticated','public.acct_stmt_reopen(uuid,integer,uuid,boolean,text)','execute') ra");
    var fdef = await one("select prosecdef, proconfig::text cfg from pg_proc where proname = 'acct_stmt_accept_archive'");
    check('SQL: only the Hub server (service role) may call it; security definer with an empty search_path, like its siblings', priv.s === true && priv.a === false && priv.n === false && priv.ra === false && fdef.prosecdef === true && /search_path=/.test(fdef.cfg) && !/search_path=[a-z]/.test(fdef.cfg), [priv, fdef]);

    await db.query("insert into public.users values ($1,'Alice Accountant'),($2,'Bob Second')", [ALICE, BOB]);
    await db.query("insert into public.bank_connections values ($1,'First Test Bank'),($2,'Other Test Bank'),($3,'Card Test Bank')", [U(3), U(4), U(5)]);
    // KTC ••0101 and ••0505 (one bank each), ••0707 at two banks (shared last 4), a KTC card ••0303, a Nextrade bank ••0909
    var pa =[[U(21), U(3), 'feed-a', '0101', 'depository', KTC], [U(22), U(3), 'feed-b', '0505', 'depository', KTC], [U(23), U(3), 'feed-c1', '0707', 'depository', KTC],
      [U(24), U(4), 'feed-c2', '0707', 'depository', KTC], [U(25), U(5), 'feed-d', '0303', 'credit', KTC], [U(26), U(3), 'feed-e', '0909', 'depository', 'NEXTRADE_BOOKS']];
    for (var pi = 0; pi < pa.length; pi++) {
      await db.query("insert into public.plaid_accounts values ($1,$2,$3,'Test account',$4,$5,'USD',$6,false,null,false)", pa[pi]);
    }
    // the 2025 archive of ••0101: 12 reconciled months that chain (made-up numbers)
    var deltas = [12345, -2300, 50000, -7777, 1000, 250, -99999, 31415, 2718, -1414, 6000, -500];
    var open = 1000000; var A01 = [];
    for (var mi = 0; mi < 12; mi++) {
      var ym = '2025-' + (mi < 9 ? '0' : '') + (mi + 1);
      A01.push({ ym: ym, opening: open, closing: open + deltas[mi] });
      await db.query("insert into public.test_archive values ('0101', $1, 'reconciled', $2, 0, $3, $4)", [ym + '-01', 20 + mi, open, open + deltas[mi]]);
      open += deltas[mi];
    }
    await db.query([
      'insert into public.test_archive values',
      "('0505','2025-02-01','reconciled',5,0,50000,60000), ('0505','2025-03-01','reconciled',6,0,60000,65000), ('0505','2025-04-01','needs_review',7,300,65000,70000),",
      "('0707','2025-01-01','reconciled',2,0,1000,2000), ('0303','2025-01-01','reconciled',2,0,1000,2000), ('0909','2025-01-01','reconciled',2,0,1000,2000)"].join('\n'));
    await db.query("insert into public.bank_transactions (id, wave_business_id, account_id, date, posted_date, amount_abs, direction, pending, review_status, iso_currency, name) values ($1,$4,'feed-a','2025-01-10','2025-01-10',50.00,'in',false,null,'USD','Deposit'), ($2,$4,'feed-a','2026-01-05','2026-01-05',100.00,'in',false,null,'USD','January deposit'), ($3,$4,'feed-a','2026-01-20','2026-01-20',40.00,'out',false,null,'USD','January payment')", [U(31), U(32), U(33), KTC]);

    await db.exec('set role service_role'); asService = true;
    var A = 'bank:0101:firsttestbank';
    // the 12 statements of ••0101 with the bank's own period boundaries; March 1 cent off, July without a closing
    var periods = [['2025-01-01', '2025-01-31'], ['2025-02-01', '2025-02-28'], ['2025-03-01', '2025-03-31'], ['2025-04-01', '2025-04-30'], ['2025-05-01', '2025-05-30'], ['2025-05-31', '2025-06-30'],
      ['2025-07-01', '2025-07-31'], ['2025-08-01', '2025-08-29'], ['2025-08-30', '2025-09-30'], ['2025-10-01', '2025-10-31'], ['2025-11-01', '2025-11-28'], ['2025-11-29', '2025-12-31']];
    var IDS = [];
    for (var k = 0; k < 12; k++) {
      var cl = k === 2 ? A01[k].closing + 1 : k === 6 ? null : A01[k].closing;
      IDS.push(await addStmt(A, periods[k][0], periods[k][1], cl));
    }
    check('SQL: 12 statements of ••0101 uploaded (May 1–30, Jun from 31 May, Aug 1–29, Sep from 30 Aug, Nov 1–28, Dec from 29 Nov)', IDS.length === 12);
    var r;
    r = await accept(IDS[1]);
    check('SQL refuses: February before January is reconciled (the chain) → prior_open', r.error === 'prior_open' && r.prior_to === '2025-01-31', r);
    r = await accept(IDS[0], null);
    check('SQL refuses: no person → invalid', r.error === 'invalid', r);
    r = await accept(IDS[0], ALICE, (await rev(IDS[0])) + 5);
    check('SQL refuses: a stale revision', r.error === 'revision', r);
    var tk = await fnc("acct_stmt_tick($1,$2,$3,false,$4::uuid[],null,'manual')", [IDS[0], await rev(IDS[0]), ALICE, [U(31)]]);
    r = await accept(IDS[0]);
    check('SQL refuses: lines ticked on it (never a mix of ticks and the archive) → has_ticks', tk.ok && r.error === 'has_ticks', [tk, r]);
    await fnc("acct_stmt_tick($1,$2,$3,false,null,$4::uuid[],'manual')", [IDS[0], await rev(IDS[0]), ALICE, [U(31)]]);
    var revBefore = await rev(IDS[0]);
    r = await accept(IDS[0]);
    var j1 = await one('select status, reconciled_basis, opening_minor, opening_source, closing_minor, reconciled_by, reconciled_at is not null at_set, reconciled_signature, revision from public.acct_stmt_statements where id = $1', [IDS[0]]);
    check('SQL accepts January (unticked again; closing = archive closing to the cent; no earlier archive month)', r.ok === true && r.basis === 'archive' && /^[0-9a-f]{64}$/.test(r.signature) && r.revision === revBefore + 1, r);
    check('SQL records it: reconciled, basis archive, the archive opening, who and when, the signature, revision + 1', j1.status === 'reconciled' && j1.reconciled_basis === 'archive' && Number(j1.opening_minor) === A01[0].opening && j1.opening_source === 'archive' && Number(j1.closing_minor) === A01[0].closing && j1.reconciled_by === ALICE && j1.at_set === true && j1.reconciled_signature === r.signature && j1.revision === revBefore + 1 && await eff(IDS[0]) === 'reconciled', j1);
    var ev = await one("select actor, before, after from public.acct_stmt_events where statement_id = $1 and action = 'archive_accept'", [IDS[0]]);
    check('SQL writes ONE history row archive_accept, with before and after (month, basis, opening, closing, difference 0)', ev && ev.actor === ALICE && ev.before.status === 'open' && ev.after.basis === 'archive' && ev.after.month === '2025-01-01' && Number(ev.after.opening_minor) === A01[0].opening && Number(ev.after.closing_minor) === A01[0].closing && ev.after.difference_minor === 0, ev);
    r = await accept(IDS[0]);
    check('SQL refuses: accepting it again (locked)', r.error === 'locked', r);
    r = await accept(IDS[1]);
    check('SQL accepts February on top of January', r.ok === true, r);
    r = await accept(IDS[2]);
    check('SQL refuses: March 1 cent off the archive closing → archive_difference with the numbers', r.error === 'archive_difference' && Number(r.difference) === 1 && Number(r.closing) === A01[2].closing + 1 && Number(r.archive_closing) === A01[2].closing, r);
    await fnc("acct_stmt_set_balance($1,$2,$3,false,'closing',$4,'typed')", [IDS[2], await rev(IDS[2]), ALICE, A01[2].closing]);
    r = await accept(IDS[2]);
    check('SQL accepts March once the closing is the archive closing', r.ok === true, r);
    for (var q = 3; q <= 5; q++) { r = await accept(IDS[q]); if (!r.ok) { break; } }
    check('SQL accepts April, May (ends 30 May) and June (starts 31 May)', r.ok === true, r);
    r = await accept(IDS[6]);
    check('SQL refuses: July has no closing yet', r.error === 'no_closing', r);
    await fnc("acct_stmt_set_balance($1,$2,$3,false,'closing',$4,'typed')", [IDS[6], await rev(IDS[6]), ALICE, A01[6].closing]);
    r = await accept(IDS[6]);
    var r8 = await accept(IDS[7]);
    check('SQL accepts July (closing typed) and August (ends 29 Aug)', r.ok === true && r8.ok === true, [r, r8]);
    await owner(function () { return db.query("update public.test_archive set opening_cents = opening_cents + 5 where account_mask = '0101' and month_start = '2025-09-01'"); });
    r = await accept(IDS[8]);
    check('SQL refuses: the archive opening of September is not August’s closing → archive_chain (with both numbers)', r.error === 'archive_chain' && r.prior_to === '2025-08-29' && Number(r.prior_closing) === A01[7].closing && Number(r.archive_opening) === A01[8].opening + 5, r);
    await owner(function () { return db.query("update public.test_archive set opening_cents = opening_cents - 5 where account_mask = '0101' and month_start = '2025-09-01'"); });
    r = await accept(IDS[8]);
    check('SQL accepts September (starts 30 Aug) once the chain holds', r.ok === true, r);
    await owner(function () { return db.query("update public.test_archive set status = 'needs_review', difference_cents = 75 where account_mask = '0101' and month_start = '2025-10-01'"); });
    r = await accept(IDS[9]);
    check('SQL refuses: October needs review in the archive → archive_not_reconciled', r.error === 'archive_not_reconciled', r);
    await owner(function () { return db.query("update public.test_archive set status = 'reconciled', difference_cents = 5 where account_mask = '0101' and month_start = '2025-10-01'"); });
    r = await accept(IDS[9]);
    check('SQL refuses: an archive month marked reconciled but with a difference ≠ 0.00', r.error === 'archive_not_reconciled', r);
    await owner(function () { return db.query("update public.test_archive set difference_cents = 0 where account_mask = '0101' and month_start = '2025-10-01'"); });
    for (var q2 = 9; q2 <= 11; q2++) { r = await accept(IDS[q2]); if (!r.ok) { break; } }
    check('SQL accepts October, November (ends 28 Nov) and December (starts 29 Nov)', r.ok === true, r);
    var effs = []; for (var e1 = 0; e1 < 12; e1++) { effs.push(await eff(IDS[e1])); }
    var cnt = await one("select count(*) filter (where status = 'reconciled' and reconciled_basis = 'archive')::int n, (select count(*)::int from public.acct_stmt_events where action = 'archive_accept') ev from public.acct_stmt_statements where account_key = $1", [A]);
    check('SQL: all 12 months of 2025 reconciled from the archive, each still Reconciled (not Recheck), 12 history rows', effs.every(function (x) { return x === 'reconciled'; }) && cnt.n === 12 && cnt.ev === 12, [effs, cnt]);

    var JAN26 = await addStmt(A, '2026-01-01', '2026-01-31', A01[11].closing + 6000);
    r = await accept(JAN26);
    check('SQL refuses: January 2026 is not in the archive → no_archive', r.error === 'no_archive', r);
    var ar = await rev(JAN26);
    var eventsBefore = await val('select count(*)::int from public.acct_stmt_events where statement_id=$1',[JAN26]);
    var snap = [{id:U(32),date:'2026-01-05',amount:10000},{id:U(33),date:'2026-01-20',amount:-4000}];
    async function atomic(lines, revision) { return fnc('acct_stmt_auto_reconcile($1,$2,$3,false,$4::jsonb,$5,$6)',[JAN26,revision,ALICE,JSON.stringify(lines),A01[11].closing,A01[11].closing+6000]); }
    var rejected = await atomic(snap.slice(0,1),ar);
    check('SQL final sum refusal rolls back ticks, revision and events atomically', rejected.error==='difference' && await rev(JAN26)===ar && await val('select count(*)::int from public.acct_stmt_cleared where statement_id=$1',[JAN26])===0 && await val('select count(*)::int from public.acct_stmt_events where statement_id=$1',[JAN26])===eventsBefore,rejected);
    var changed = await atomic([Object.assign({},snap[0],{amount:10001}),snap[1]],ar);
    check('SQL changed source snapshot refuses without ticks',changed.error==='changed' && await rev(JAN26)===ar,changed);
    var dup = await atomic([snap[0],snap[0]],ar);
    check('SQL duplicate source IDs refused',dup.error==='invalid',dup);
    var t26 = {ok:true};
    var rc26 = await atomic(snap,ar);
    check('SQL stale retry cannot add ticks or reconcile twice',(await atomic(snap,ar)).error==='revision');
    var j26 = await one('select opening_minor, opening_source, reconciled_basis from public.acct_stmt_statements where id = $1', [JAN26]);
    check('SQL: January 2026 reconciles by its lines on top of December accepted from the archive (opening = December’s closing)', t26.ok && rc26.ok === true && Number(j26.opening_minor) === A01[11].closing && j26.opening_source === 'carried' && j26.reconciled_basis === null && await eff(JAN26) === 'reconciled', [t26, rc26, j26]);

    var ro = await fnc("acct_stmt_reopen($1,$2,$3,false,'check the archive again')", [IDS[11], await rev(IDS[11]), BOB]);
    var jr = await one('select status, reconciled_basis, opening_minor, opening_source, reconciled_by from public.acct_stmt_statements where id = $1', [IDS[11]]);
    var evr = await one("select before, after from public.acct_stmt_events where statement_id = $1 and action = 'reopen'", [IDS[11]]);
    check('SQL reopen of an accepted month: open again, basis and archive opening cleared, history says it was the archive', ro.ok === true && jr.status === 'open' && jr.reconciled_basis === null && jr.opening_minor === null && jr.opening_source === null && jr.reconciled_by === null && evr.before.basis === 'archive' && evr.after.reason === 'check the archive again', [ro, jr, evr]);
    check('SQL: January 2026 is still Reconciled while December is reopened (December’s closing did not change)', await eff(JAN26) === 'reconciled');
    r = await accept(IDS[11]);
    check('SQL: December accepted again after the reopen', r.ok === true, r);
    var roJan26 = await fnc("acct_stmt_reopen($1,$2,$3,false,'recheck the lines')", [JAN26, await rev(JAN26), BOB]);
    var jj = await one('select opening_minor, opening_source from public.acct_stmt_statements where id = $1', [JAN26]);
    check('SQL reopen of a month reconciled by its lines works as before (carried opening cleared)', roJan26.ok === true && jj.opening_minor === null && jj.opening_source === null, [roJan26, jj]);

    var B = 'bank:0505:firsttestbank';
    var bBad = await addStmt(B, '2025-03-05', '2025-03-31', 65000);
    r = await accept(bBad);
    check('SQL refuses: ••0505 statement starting 5 March (4 days late) → archive_dates with both periods', r.error === 'archive_dates' && r.period_from === '2025-03-05' && r.archive_from === '2025-03-01' && r.archive_to === '2025-03-31', r);
    await fnc("acct_stmt_void($1,$2,$3,false,'dates were wrong')", [bBad, await rev(bBad), ALICE]);
    var BM = await addStmt(B, '2025-03-01', '2025-03-31', 65001);
    r = await accept(BM);
    check('SQL refuses: ••0505 March closing 650.01 vs archive 650.00', r.error === 'archive_difference' && Number(r.difference) === 1, r);
    await fnc("acct_stmt_set_balance($1,$2,$3,false,'closing',65000,'typed')", [BM, await rev(BM), ALICE]);
    await fnc("acct_stmt_set_balance($1,$2,$3,false,'opening',60100,'typed')", [BM, await rev(BM), ALICE]);
    r = await accept(BM);
    check('SQL refuses: an opening typed on the first statement that is not the archive opening → archive_opening', r.error === 'archive_opening' && Number(r.opening) === 60100 && Number(r.archive_opening) === 60000, r);
    await fnc("acct_stmt_set_balance($1,$2,$3,false,'opening',60000,'typed')", [BM, await rev(BM), ALICE]);
    await owner(function () { return db.query("update public.test_archive set closing_cents = 59999 where account_mask = '0505' and month_start = '2025-02-01'"); });
    r = await accept(BM);
    check('SQL refuses: first statement, but the previous ARCHIVE month does not close at this opening → archive_chain', r.error === 'archive_chain' && String(r.archive_prior_month) === '2025-02-01' && Number(r.prior_closing) === 59999 && Number(r.archive_opening) === 60000, r);
    await owner(function () { return db.query("update public.test_archive set status = 'needs_review' where account_mask = '0505' and month_start = '2025-02-01'"); });
    r = await accept(BM);
    check('SQL refuses: first statement, previous archive month not reconciled → archive_chain', r.error === 'archive_chain', r);
    await owner(function () { return db.query("update public.test_archive set status = 'reconciled', closing_cents = 60000 where account_mask = '0505' and month_start = '2025-02-01'"); });
    r = await accept(BM);
    var jb = await one('select status, reconciled_basis, opening_minor, opening_source from public.acct_stmt_statements where id = $1', [BM]);
    check('SQL accepts ••0505 March (first statement; the previous archive month closes at its opening); the typed opening stays "typed"', r.ok === true && jb.status === 'reconciled' && jb.reconciled_basis === 'archive' && Number(jb.opening_minor) === 60000 && jb.opening_source === 'typed', [r, jb]);
    var roB = await fnc("acct_stmt_reopen($1,$2,$3,false,'look at it again')", [BM, await rev(BM), ALICE]);
    var jb2 = await one('select opening_minor, opening_source from public.acct_stmt_statements where id = $1', [BM]);
    check('SQL reopen keeps a typed opening (only carried / archive openings are cleared)', roB.ok === true && Number(jb2.opening_minor) === 60000 && jb2.opening_source === 'typed', jb2);
    r = await accept(BM);
    var BA = await addStmt(B, '2025-04-01', '2025-04-30', 70000);
    var rA = await accept(BA);
    var BY = await addStmt(B, '2025-05-01', '2025-05-31', 70000);
    var rY = await accept(BY);
    check('SQL refuses: ••0505 April needs review in the archive; May has no archive month', r.ok === true && rA.error === 'archive_not_reconciled' && rY.error === 'no_archive', [r, rA, rY]);

    var C1 = await addStmt('bank:0707:firsttestbank', '2025-01-01', '2025-01-31', 2000);
    var D1 = await addStmt('card:0303:cardtestbank', '2025-01-01', '2025-01-31', 2000);
    var E1 = await addStmt('bank:0909:firsttestbank', '2025-01-01', '2025-01-31', 2000, 'NEXTRADE_BOOKS', 'nextrade');
    var rC = await accept(C1); var rD = await accept(D1); var rE = await accept(E1);
    check('SQL refuses the wrong account: two KTC bank accounts share ••0707 → archive_account; a card → archive_account; Nextrade → no_archive', rC.error === 'archive_account' && rD.error === 'archive_account' && rE.error === 'no_archive', [rC, rD, rE]);
    var openRows = await one("select count(*)::int n from public.acct_stmt_statements where id = any($1::uuid[]) and status = 'open' and reconciled_basis is null", [[C1, D1, E1, BA, BY]]);
    check('SQL: every refused statement is still open, untouched', openRows.n === 5, openRows);

    await db.exec('reset role'); await db.exec('set role authenticated'); asService = false;
    var denied = null; try { await db.query('select public.acct_stmt_accept_archive($1,1,$2,false)', [C1, ALICE]); } catch (e3) { denied = e3; }
    await db.exec('reset role'); await db.exec('set role anon');
    var denied2 = null; try { await db.query('select public.acct_stmt_accept_archive($1,1,$2,false)', [C1, ALICE]); } catch (e4) { denied2 = e4; }
    await db.exec('reset role');
    check('SQL: a signed-in browser (authenticated) and anon are refused — no right to call it', denied && /permission denied/.test(denied.message) && denied2 && /permission denied/.test(denied2.message), [denied && denied.message, denied2 && denied2.message]);

    var before = await one("select count(*)::int n, count(*) filter (where reconciled_basis = 'archive')::int a, (select count(*)::int from public.acct_stmt_events) ev from public.acct_stmt_statements");
    await db.exec(ahd);
    var after1 = await one("select count(*)::int n, count(*) filter (where reconciled_basis = 'archive')::int a, (select count(*)::int from public.acct_stmt_events) ev from public.acct_stmt_statements");
    check('SQL: running the AHD file again with data in place changes no row', JSON.stringify(before) === JSON.stringify(after1) && before.a === 13, [before, after1]);
    await db.exec(install); await db.exec(ahd);
    var after2 = await one("select count(*)::int n, count(*) filter (where reconciled_basis = 'archive')::int a from public.acct_stmt_statements");
    check('SQL: the base file run again, then this file again — rows unchanged, the AHD reopen back', after2.n === before.n && after2.a === before.a && /reconciled_basis = null/.test(await val("select prosrc from pg_proc where proname = 'acct_stmt_reopen'")));
    await db.exec(ahdBack);
    var gone = await val("select count(*)::int from pg_proc where proname = 'acct_stmt_accept_archive'");
    var after3 = await one("select count(*)::int n, count(*) filter (where reconciled_basis = 'archive')::int a, (select count(*)::int from public.acct_stmt_events where action = 'archive_accept') ev from public.acct_stmt_statements");
    await db.exec('set role service_role'); asService = true;
    var roAfter = await fnc("acct_stmt_reopen($1,$2,$3,false,'after the rollback')", [IDS[10], await rev(IDS[10]), BOB]);
    await db.exec('reset role'); asService = false;
    check('SQL rollback: the function is gone; every accepted month, its basis and its history row are kept; reopen still works', gone === 0 && after3.n === before.n && after3.a === before.a && after3.ev >= 14 && roAfter.ok === true, [gone, after3, roAfter]);
    await db.exec(ahd);
    check('SQL: installing again after the rollback brings the function back', await val("select count(*)::int from pg_proc where proname = 'acct_stmt_accept_archive'") === 1);
    var sqlText = ahd + ahdBack;
    check('SQL files: add-only — no delete / truncate / drop table / drop column; the rollback drops only the function', !/\bdelete\s+from\b|\btruncate\b|\bdrop\s+table\b|\bdrop\s+column\b/i.test(sqlText.replace(/--[^\n]*/g, '')) && /drop function if exists public\.acct_stmt_accept_archive\(uuid, integer, uuid, boolean\);/.test(ahdBack));
  } finally {
    await db.close();
  }
}
