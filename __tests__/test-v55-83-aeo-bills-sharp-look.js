// ============================================================
// v55.83-AEO — Max 7 Dec 2026, on the Bills screen: "make this cleaner, sharper, more professional looking ...
// it just looks so messy", then: "those late boxes should be aligned. No matter what, it should always be
// aligned", and: "I should also be able to expand the page to see the bills ... so I don't have to scroll".
//
// Display only. This test fails if:
//  - a style name the Bills screen uses is missing from its style sheet (the element would lose its look);
//  - the vendor-line columns stop being fixed widths (a flexible column breaks the alignment line by line);
//  - the full-list switch, or any tool / status / filter the screen had before, goes missing.
// ============================================================
var fs = require('fs');
var path = require('path');
var root = path.join(__dirname, '..');
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }
var failures = [];
function ok(label, cond, hint) {
  if (cond) { console.log('✓ ' + label); }
  else { failures.push(label + (hint ? ' — ' + hint : '')); console.log('✗ ' + label + (hint ? ' — ' + hint : '')); }
}

var css = read('src/components/BillsTable.module.css');
var jsx = read('src/components/BillsTab.jsx');
var adv = read('src/components/AdvancesPanel.jsx');
var funds = read('src/components/FundsHeldPanel.jsx');

// 1. every style name used by the screen exists in the style sheet
var used = {};
(jsx.match(/tableStyles\.[A-Za-z0-9_]+/g) || []).forEach(function (m) { used[m.split('.')[1]] = true; });
var missing = Object.keys(used).filter(function (name) { return !new RegExp('\\.' + name + '(?![A-Za-z0-9_-])').test(css); });
ok('every tableStyles name used in BillsTab.jsx is defined in BillsTable.module.css (' + Object.keys(used).length + ' names)', missing.length === 0, 'missing: ' + missing.join(', '));

// 2. vendor lines: fixed columns, so the late box / count / next due line up on every line
var gridRule = (css.match(/\.group \.groupMeta \{[^}]*\}/) || [''])[0];
var cols = (gridRule.match(/grid-template-columns:\s*([^;]+);/) || [])[1] || '';
var firstFour = cols.split(/\s+/).slice(0, 4);
ok('vendor line is a grid', /display:\s*grid/.test(gridRule));
// one-line bill (24 Dec 2026): the cell is equally wide on every line (fixed table), so the name takes what is left and the rest are fixed
var parts = cols.replace(/minmax\(0,\s*1fr\)/, 'REST').split(/\s+/);
ok('vendor line: the name takes what is left; bills, late and next-due columns are FIXED widths', parts.length === 4 && parts[0] === 'REST' && parts.slice(1).every(function (c) { return /^[0-9.]+rem$/.test(c); }), cols);
ok('vendor line: its cell is equally wide on every line (fixed table, the same four columns)', /\.table \{[^}]*table-layout: fixed;/.test(css) && /function headLine\([\s\S]{0,260}<td colSpan=\{4\}>\{name\}<\/td>/.test(jsx));
var nestedCols = ((css.match(/\.group \.groupMeta\.nested \{[^}]*grid-template-columns:\s*([^;]+);/) || [])[1] || '').split(/\s+/);
var indent = parseFloat((css.match(/\.nested \{ padding-left:\s*([0-9.]+)rem/) || [])[1]);
ok('indented vendor line: only the name gives way to the indent, so the boxes still line up',
  indent > 0 && nestedCols.join('') === '' && /justify-content: start;/.test(gridRule), nestedCols.join(' '));
ok('every item on a vendor line stays on one row', /\.group \.groupMeta > \* \{ grid-row: 1; \}/.test(css));
ok('late box has its own column', /\.group \.groupMeta > \.lateTag \{ grid-column: 3;/.test(css));
ok('bill count has its own column', /\.group \.groupMeta > span:not\(\[class\]\):nth-child\(2\) \{ grid-column: 2; \}/.test(css));
ok('next due / names has its own column', /\.group \.groupMeta > span:not\(\[class\]\):nth-child\(n \+ 3\) \{ grid-column: 4; \}/.test(css));
ok('duplicates box stands under Status on every vendor line', /<\/div>, dollars\(g\), g\.duplicates > 0 \|\| g\.payroll \? <>/.test(jsx) && /<td colSpan=\{2\}>\{side \? <div className=\{tableStyles\.groupSide\}>/.test(jsx));
ok('NexTrade category line: bills and vendors are two items (count column + next column)',
  jsx.indexOf("<span>{c.count + (c.count === 1 ? ' bill' : ' bills')}</span>") > 0 && jsx.indexOf("<span>{c.vendors.length + (c.vendors.length === 1 ? ' vendor' : ' vendors')}</span>") > 0);

// 3. the full-list switch
ok('full list: style removes the inner scroll box', /\.viewport\[data-full='true'\] \{ max-height: none; \}/.test(css));
ok('full list: the table gets the switch state', jsx.indexOf('<BillsTableViewport full={fullList || !!oneBill} onToggleFull={oneBill ? null : toggleFullList}>') > 0 /* AKE: a bill opened alone is always in full height, without the switch */ && jsx.indexOf("data-full={full ? 'true' : 'false'}") > 0);
ok('full list: a switch under the table and one on the line above it', jsx.indexOf('className={tableStyles.fullToggle}') > 0 && jsx.indexOf("{fullList ? 'Fit list to screen' : 'Show full list'}") > 0);
ok('full list: the choice is kept on that computer', jsx.indexOf("window.localStorage.setItem('hub_bills_full_list'") > 0 && jsx.indexOf("window.localStorage.getItem('hub_bills_full_list') === '1'") > 0);
ok('full list: useEffect / useState are imported', /import React, \{[^}]*useEffect[^}]*\} from 'react'/.test(jsx) && /import React, \{[^}]*useState[^}]*\} from 'react'/.test(jsx));

// 4. nothing removed from the screen
['reports', 'payments', 'repeating', 'nextrade', 'vcredits', 'statement', 'duplicates', 'weightcheck', 'rules', 'catrules'].forEach(function (key) {
  ok('tool still on the screen: ' + key, jsx.indexOf("['" + key + "', '") > 0);
});
ok('status filters still six', jsx.indexOf("[['open', 'Open'], ['paid', 'Paid'], ['duplicates', 'Possible duplicates'], ['disputed', 'Disputed'], ['void', 'Void'], ['all', 'All']]") > 0);
['Scan mailbox now', 'Test mailbox connection', 'Import bills', '+ Add bill', 'Refresh', 'Expand vendors', 'Collapse vendors', 'Reset filters', 'Show balance', 'What do we owe'].forEach(function (t) {
  ok('still on the screen: ' + t, jsx.indexOf(t) > 0);
});
ok('Advances strip still mounted, with its button', jsx.indexOf('<AdvancesPanel ') > 0 && adv.indexOf("'Advances & fees'") > 0 && adv.indexOf('Advances held') > 0);
ok('Funds strip still mounted, opens the same panel', jsx.indexOf('<FundsHeldPanel ') > 0 && funds.indexOf('id="nt-funds-held"') > 0 && funds.indexOf("'Funds with RTM / NextTrade'") > 0);

// 5. the look: labelled rows, square edges, solid tags with readable text
// the five labelled strips became one search line and one row of named boxes (24 Dec 2026)
[['tools', 'Tools'], ['mailbox', 'Mailbox'], ['owe', 'What do we owe?'], ['funds', 'Advances and funds'], ['review', 'Shipping to review'], ['extra', 'Who paid the extra?']].forEach(function (b) {
  ok('box: ' + b[1] + ', with the part it opens', jsx.indexOf("key: '" + b[0] + "', label: '" + b[1] + "'") > 0 && jsx.indexOf('id="nt-bills-box-' + b[0] + '"') > 0);
});
ok('the status, search and filter lines are named for a screen reader', ['Bill status', 'Search bills', 'Filters', 'Group bills by', 'Sort by'].every(function (l) { return jsx.indexOf('aria-label="' + l + '"') > 0; }));
ok('square corners inside the Bills screen', /\.screen :global\(\[class\*='rounded'\]\) \{ border-radius: 2px !important; \}/.test(css));
ok('late = solid red, white text; awaiting validation = solid amber, black text; duplicates = solid purple',
  /\.lateTag \{ background: var\(--bills-red\); \}/.test(css) && /\.waitTag \{ background: #f59e0b; color: #0a0a0a; \}/.test(css) && /\.duplicateCount \{ background: #6b21a8; \}/.test(css) && /\.duplicateCount, \.lateTag, \.waitTag, \.tag \{[^}]*color: #fff;/.test(css));
ok('awaiting validation uses its own amber box, not the red late box', jsx.indexOf('var wait = waiting ? <span className={tableStyles.waitTag}') > 0);
ok('table header stays opaque black with white text', /th \{[^}]*background: var\(--bills-ink\) !important;[^}]*color: #fff !important;/.test(css));

if (failures.length) { console.log('\n' + failures.length + ' FAILED'); process.exit(1); }
console.log('\nAll passed');
