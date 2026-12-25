// Accounting portal Build 1 — the screen pieces rendered with made-up data (react-dom/server): the grid's colours and marks by
// statement END month, the 2025 KTC archive months, the sticky account column with last 4 only; a hidden payroll line; the reader's
// note. The screen only shows what the server answered (tests of the server: test-accounting-portal-statements-route.js).
var fs = require('fs');
var path = require('path');
var Module = require('module');
require('../node_modules/sucrase/register');
var React = require('react');
var ReactDOMServer = require('react-dom/server');

var pass = 0, failN = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + String(info).slice(0, 600) : '')); } }

var file = path.join(__dirname, '..', 'src', 'components', 'BankStatementsPortal.jsx');
var src = fs.readFileSync(file, 'utf8');
var code = require('sucrase').transform(src, { transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', filePath: file }).code;
var m = new Module(file); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
var real = Module.createRequire(file);
m.require = function (name) {
  if (name === '../lib/supabase') { return { supabase: {} }; }
  if (name === '../lib/hub-fetch') { return { hubFetch: function () { throw new Error('no network in this test'); } }; }
  return real(name);
};
m._compile(code, file);
var UI = m.exports;
function html(el) { return ReactDOMServer.renderToStaticMarkup(el); }

var grid = {
  companies: [{ key: 'ktc', name: 'KTC', rights: { view: true, upload: true } }, { key: 'nextrade', name: 'Nextrade', rights: { view: true, upload: false } }],
  accounts: [
    { company: 'ktc', account_key: 'bank:0101:firsttestbank', kind: 'bank', last_four: '0101', bank_name: 'First Test Bank', source: 'feed' },
    { company: 'ktc', account_key: 'card:0404:cardtestbank', kind: 'card', last_four: '0404', bank_name: 'Card Test Bank', source: 'feed' },
    { company: 'nextrade', account_key: 'manual:30000000-0000-4000-8000-000000000001', kind: 'bank', last_four: '0202', bank_name: 'Old Test Bank', source: 'manual' },
  ],
  statements: [
    { id: 's1', company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-01-15', period_to: '2025-02-14', effective: 'reconciled', files: 1 },
    { id: 's2', company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-02-15', period_to: '2025-03-14', effective: 'recheck', files: 1 },
    { id: 's3', company: 'ktc', account_key: 'card:0404:cardtestbank', period_from: '2026-11-04', period_to: '2026-12-03', effective: 'open', files: 1 },
  ],
  archive: [{ company: 'ktc', last_four: '0101', month: '2025-01', status: 'reconciled', matched_count: 5, difference_minor: 0 }, { company: 'ktc', last_four: '0999', month: '2025-04', status: 'needs_review', matched_count: 2, difference_minor: 125 }],
};
var g = html(React.createElement(UI.Grid, { grid: grid, openId: 's2', onOpen: function () {}, onEmpty: function () {} }));
var rows = g.split('<tr>').slice(2);
function cellsOf(row) { return row.split('<td').slice(2).map(function (c) { var html = c.split('</td>')[0]; var text = html.slice(html.indexOf('>') + 1).replace(/<[^>]*>/g, ''); var bg = html.match(/background:(#[0-9a-f]{6})/); return (bg ? bg[1] : '') + '|' + text; }); }
var bankRow = rows.filter(function (r) { return /First Test Bank/.test(r); })[0];
var cells = cellsOf(bankRow);
check('24 month columns, Jan 25 … Dec 26', (g.match(/<th[ >]/g) || []).length === 25 && /Jan 25/.test(g) && /Dec 26/.test(g));
check('a statement counts in the month it ENDS: Feb (reconciled, green ✓), Mar (Recheck, amber R)', cells[1] === '#16a34a|✓' && cells[2] === '#ca8a04|R', cells.slice(0, 4));
check('January keeps the archive reconciliation and asks for the missing original PDF', cells[0] === '#16a34a|A?' && /Reconciled \(2025 archive\), PDF missing/.test(bankRow), cells[0]);
check('a due month with no statement asks for a PDF in yellow', cells[3] === '#facc15|?' && /Apr 25, No statement, PDF missing/.test(bankRow), cells[3]);
var cardRow = rows.filter(function (r) { return /Card Test Bank/.test(r); })[0];
check('the card’s statement ending in Dec 26 is red (uploaded, not reconciled)', cellsOf(cardRow)[23] === '#dc2626|!' && /card/.test(cardRow));
check('an archive-only account still gets a row, its difference amber', /Archive only/.test(g) && cellsOf(rows.filter(function (r) { return /Archive only/.test(r); })[0])[3] === '#ca8a04|A!?');
check('accounts show the last 4 only; the account column is sticky; the open statement is outlined', /••0101/.test(g) && /position:sticky;left:0/.test(g) && /outline:2px solid #fff/.test(g));
check('the manual account is marked as added by hand', /Old Test Bank ••0202/.test(g) && /added by hand/.test(g));
check('no rounded corners', !/border-radius/.test(g));

var lg = html(React.createElement(UI.LineGroup, { title: 'On this statement’s dates', card: false, add: { l3: true }, rem: {}, toggle: function () {}, tickable: function (l) { return !l.payroll_hidden; },
  lines: [{ id: 'l1', date: '2025-01-03', text: 'Customer deposit ref ••9012', amount: 100000, cleared: 'auto', cleared_amount: 100000 },
    { id: 'l2', date: '2025-01-15', text: 'Payroll (hidden)', amount: null, cleared: 'manual', cleared_amount: null, payroll_hidden: true },
    { id: 'l3', date: '2025-01-20', text: 'Wire out', amount: -2500, cleared: null }] }));
check('lines: money in / out columns, ticked-from-PDF note', /1,000\.00/.test(lg) && /25\.00/.test(lg) && /ticked from the PDF/.test(lg));
check('a hidden payroll line: words only, no amount', /Payroll \(hidden\)<\/td><td[^>]*>—<\/td><td[^>]*>—<\/td>/.test(lg));
check('a line ticked here but not saved yet is highlighted', /background:#1e293b/.test(lg));

var rn = html(React.createElement(UI.ReaderNote, { found: { bankName: 'Chase', warnings: ['This PDF holds 2 accounts.'] }, account: { last_four: '0102' }, verification: { other: false, fours: ["0102"] },
  read: { lastFour: '0102', periodFrom: '2025-01-01', periodTo: '2025-01-31', opening: 100000, closing: 120000, lines: [{}, {}, {}], checked: true } }));
check('reader note shows the extracted account, balance check and multi-account warning', /ADDS UP/.test(rn) && /••0102/.test(rn) && /2 accounts/.test(rn));
var wrong = html(React.createElement(UI.ReaderNote, {found: {}, account: {last_four: '0101'}, verification: {other: true, fours: ['0102']}, read: {checked: true, lines: []}}));
check('a different last four shows the two masked accounts instead of a reassuring balance', /role="alert"/.test(wrong) && /••0102/.test(wrong) && /••0101/.test(wrong) && !/ADDS UP/.test(wrong));
var legend = html(React.createElement(UI.Legend));
check('legend: reconciliation, missing PDF and the END-date rule', /Reconciled/.test(legend) && /Recheck/.test(legend) && /Needs reconciliation/.test(legend) && /Missing statement PDF/.test(legend) && /archive/.test(legend) && /END date/.test(legend));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
