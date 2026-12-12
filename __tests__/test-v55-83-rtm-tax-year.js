// RTM tax year + RTM / Nextrade Wave in Transaction history + daily-feed check (Max 8 Dec 2026: "RTM's fiscal year ends at the end of
// October"; "in history.. only ktc and nt are showing"; "put a feed in every day … continuously update KTC, Nextrade, RTM").
// RUNS the real pure helpers on SYNTHETIC data only (the repo is public). Static checks for the route, page and panel wiring.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }
function read(f) { return fs.readFileSync(path.join(root, f), 'utf8'); }
function J(x) { return JSON.stringify(x); }
console.log('RTM tax year, history books, daily feed');

var L = require(path.join(root, 'src/lib/tax-pack-reports.js'));
var A = require(path.join(root, 'src/lib/ktc-wave-archive.js'));

// ---------- RTM: 1 Nov – 31 Oct ----------
check('RTM tax year 2025 = 1 Nov 2024 – 31 Oct 2025', J(L.periodOf('2025', 'year', null, null, null, 'rtm')) === J({ from: '2024-11-01', to: '2025-10-31' }));
check('RTM tax year 2026 = 1 Nov 2025 – 31 Oct 2026', J(L.yearPeriod('rtm', '2026')) === J({ from: '2025-11-01', to: '2026-10-31' }));
check('RTM Q1 = Nov–Jan across the year end', J(L.periodOf('2025', 'quarter', '1', null, null, 'rtm')) === J({ from: '2024-11-01', to: '2025-01-31' }));
check('RTM Q4 = Aug–Oct', J(L.periodOf('2025', 'quarter', '4', null, null, 'rtm')) === J({ from: '2025-08-01', to: '2025-10-31' }));
check('RTM month 1 = Nov of the year before, month 12 = Oct', J(L.periodOf('2025', 'month', '1', null, null, 'rtm')) === J({ from: '2024-11-01', to: '2024-11-30' }) && J(L.periodOf('2025', 'month', '12', null, null, 'rtm')) === J({ from: '2025-10-01', to: '2025-10-31' }));
check('RTM month 4 of tax year 2024 = Feb 2024 (leap day)', L.periodOf('2024', 'month', '4', null, null, 'rtm').to === '2024-02-29');
check('RTM month names run Nov … Oct', L.monthNames('rtm').join(',') === 'Nov,Dec,Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct');
check('the tax year a day falls in (RTM)', L.fiscalYearOf('rtm', '2024-11-01') === '2025' && L.fiscalYearOf('rtm', '2025-10-31') === '2025' && L.fiscalYearOf('rtm', '2025-11-01') === '2026');
check('RTM year buttons include 2027 (started 1 Nov 2026), named FY', L.yearsFor('rtm').join(',') === '2025,2026,2027' && L.yearName('rtm', '2025') === 'FY2025');
// the calendar-year companies are unchanged
check('KTC / Nextrade stay on the calendar year', J(L.periodOf('2025', 'year', null, null, null, 'ktc')) === J({ from: '2025-01-01', to: '2025-12-31' }) && J(L.periodOf('2026', 'quarter', '2', null, null, 'nextrade')) === J({ from: '2026-04-01', to: '2026-06-30' }) && L.fiscalYearOf('ktc', '2025-11-15') === '2025');
check('no company given = calendar year (old callers)', J(L.periodOf('2025', 'year')) === J({ from: '2025-01-01', to: '2025-12-31' }) && L.periodOf('2025', 'month', '2').to === '2025-02-28');
check('KTC / Nextrade years and names unchanged', L.yearsFor('ktc').join(',') === '2025,2026' && L.yearName('ktc', '2025') === '2025' && L.monthNames('ktc')[0] === 'Jan');
check('custom dates still free for RTM', J(L.periodOf('2025', 'custom', null, '2025-03-01', '2025-03-31', 'rtm')) === J({ from: '2025-03-01', to: '2025-03-31' }));

// ---------- readiness on the RTM tax year ----------
var segs = L.segmentsFor('rtm', '2024-11-01', '2025-10-31');
function cnt(months) { var o = {}; months.forEach(function (m) { o[m] = 3; }); return o; }
var full = L.monthsOf('2024-11-01', '2025-10-31');
var r1 = L.readiness({ company: 'rtm', year: '2025', year_from: '2024-11-01', year_to: '2025-10-31', today: '2026-12-08', segments: segs, monthCounts: { hub_bank: cnt(full) }, reconciledMonths: full, payrollMonths: {} });
var mItem = r1.items.filter(function (x) { return x.area === 'Months with no data'; })[0];
check('readiness checks Nov 2024 – Oct 2025 for RTM FY2025', mItem && mItem.level === 'ok' && /2024-11 to 2025-10/.test(mItem.text), mItem);
var r2 = L.readiness({ company: 'rtm', year: '2025', year_from: '2024-11-01', year_to: '2025-10-31', today: '2026-12-08', segments: segs, monthCounts: { hub_bank: cnt(full.slice(2)) }, reconciledMonths: full, payrollMonths: {} });
var gap = r2.items.filter(function (x) { return x.area === 'Months with no data'; })[0];
check('a missing Nov / Dec 2024 is a gap', gap && gap.level === 'gap' && /2024-11/.test(gap.text) && /2024-12/.test(gap.text), gap);
check('RTM readiness explains the Nov–Oct year and where the Wave books are', r1.items.some(function (x) { return /1 Nov – 31 Oct/.test(x.text) && /Transaction history/.test(x.text); }));
var r3 = L.readiness({ company: 'ktc', year: '2025', today: '2026-12-08', segments: [], monthCounts: {}, reconciledMonths: [], payrollMonths: {} });
check('KTC readiness still the calendar year (no year_from given)', r3.year === '2025' && !r3.items.some(function (x) { return /Tax year/.test(x.text); }));
check('no feed lines when no feed status is given', !r1.items.some(function (x) { return x.area === 'Daily feed'; }));

// ---------- daily feed ----------
var feeds = [
  { label: 'Checking ••1111', newest: '2026-12-07', daily: true, status: 'ok' },
  { label: 'Savings ••2222', newest: '2026-11-20', daily: true, status: 'ok' },
  { label: 'Card ••3333', newest: '2026-12-01', daily: true, status: 'error' },
  { label: 'Market ••4444', newest: '2026-11-02', daily: false, status: 'ok' },
];
var r4 = L.readiness({ company: 'rtm', year: '2027', year_from: '2026-11-01', year_to: '2027-10-31', today: '2026-12-08', segments: L.segmentsFor('rtm', '2026-11-01', '2026-12-08'), monthCounts: { hub_bank: { '2026-11': 1, '2026-12': 1 } }, reconciledMonths: [], payrollMonths: {}, feeds: feeds });
function feed(re) { return r4.items.filter(function (x) { return x.area === 'Daily feed' && re.test(x.text); })[0]; }
check('fresh linked account = ok', feed(/1111/) && feed(/1111/).level === 'ok');
check('linked account quiet for 18 days = gap', feed(/2222/) && feed(/2222/).level === 'gap' && /2026-11-20/.test(feed(/2222/).text));
check('link in error = gap, reconnect', feed(/3333/) && feed(/3333/).level === 'gap' && /Reconnect/.test(feed(/3333/).text));
check('file-only account = check, upload each month', feed(/4444/) && feed(/4444/).level === 'check' && /uploaded statements/.test(feed(/4444/).text));
check('the running year says it is not over yet', r4.items.some(function (x) { return /Tax year 2027 \(2026-11-01 → 2027-10-31\) is not over yet/.test(x.text); }));

// ---------- Transaction history books ----------
check('books: KTC, Nextrade Wave, Nextrade QuickBooks, RTM Wave', Object.keys(A.BOOKS).join(',') === 'ktc,nextrade,nextrade_qbo,rtm');
check('RTM book: Wave to 31 Dec 2023, Hub from 1 Nov 2024, tax year to October', A.bookOf('rtm').last_day === '2023-12-31' && A.bookOf('rtm').hub_from === '2024-11-01' && A.bookOf('rtm').fy_end_month === 10);
check('Nextrade Wave book ends 31 May 2026', A.bookOf('nextrade').last_day === '2026-05-31' && A.bookOf('nextrade').source === 'Wave');
check('each book opens with its own company switch (RTM → rtm, Nextrade Wave → nextrade)', A.BOOK_COMPANY.rtm === 'rtm' && A.BOOK_COMPANY.nextrade === 'nextrade' && A.BOOK_COMPANY.nextrade_qbo === 'nextrade' && A.BOOK_COMPANY.ktc === 'ktc');
check('unknown book still refused', A.bookOf('kandil_egypt') === null && A.bookOf('__proto__') === null);

// ---------- wiring (static) ----------
var panel = read('src/components/KtcWaveArchivePanel.jsx');
check('panel lists the RTM and Nextrade Wave books', /\['nextrade', 'Nextrade Industries — Wave', '2026-05-31', 2021, 12\]/.test(panel) && /\['rtm', 'RTM Capital — Wave', '2023-12-31', 2022, 10\]/.test(panel));
check('panel: RTM year buttons are tax years (Nov–Oct) and a new book opens on its own last year', /Tax year /.test(panel) && /function yearRange/.test(panel) && /setFrom\(r\.from\)/.test(panel));
check('panel: Nextrade Wave and QuickBooks never added together', /never added together/.test(panel));
var route = read('src/app/api/accounting/tax-pack/route.js');
check('route: readiness on the company tax year', /fiscalYearOf\(company, from\)/.test(route) && /year_from: yp\.from/.test(route));
check('route: feed status only for the year still running, using the viewer’s private and payroll grants', /if \(yp\.to >= today\) \{ var fs = await feedStatus\(db, company, who\.privateAll === true, who\.payroll\)/.test(route));
var server = read('src/lib/tax-pack-server.js');
var fsFn = server.substring(server.indexOf('export async function feedStatus'), server.indexOf('export async function bankCategories'));
check('feed status never reads the access token', fsFn.length > 100 && !/access_token/.test(fsFn) && /select\('id, last_sync_status'\)/.test(fsFn));
check('feed status leaves private accounts out unless allowed', /privateAll === true \|\| a\.is_private !== true/.test(fsFn));
check('feed status is read-only', !/\.(insert|update|upsert|delete)\(/.test(fsFn));
// CHANGED ON PURPOSE (accounting portal shell, 12 Dec 2026): /tax-pack is now a thin page that mounts the portal in
// src/components/accounting-portal/, so "the page" here is the page plus the portal shell files (__tests__/helpers/accounting-portal-source.js).
var page = require('./helpers/accounting-portal-source').portalSource(root);
check('page: years, months and whole-year Excel follow the company', /yearsFor\(company\)\.map/.test(page) && /monthNames\(company\)\.map/.test(page) && /periodOf\(year, 'year', null, null, null, company\)/.test(page) && /yearName\(company, year\) \+ '\.xlsx'/.test(page));
check('page: the import line carries every new helper', /import \{[^}]*yearsFor, yearPeriod, yearName, monthNames, fiscalEnd \} from '\.\.\/\.\.\/lib\/tax-pack-reports'/.test(page));
var arch = read('src/app/api/accounting/ktc-wave-archive/route.js');
check('history route message names RTM', /KTC, Nextrade or RTM/.test(arch));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
if (failN) { process.exit(1); }
