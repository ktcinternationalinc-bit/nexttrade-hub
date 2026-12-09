// Transaction history: the chosen year button lights up (Max 8 Dec 2026: "need to highlight the year ... it does not now").
// Static checks on the panel (no business data; the repo is public).
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(label, cond) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label); }
console.log('Transaction history year highlight');
var s = fs.readFileSync(path.join(root, 'src/components/KtcWaveArchivePanel.jsx'), 'utf8');
var line = s.split('\n').filter(function (l) { return l.indexOf('years.map(') >= 0; })[0] || '';
check('year button knows whether it is the chosen period (from + to match, As-of reports match the end day)', /var on = to === yTo && \(asOf \|\| from === r\.from\)/.test(line));
check('the end day is capped at the book’s last day, same as the click', /var yTo = r\.to < lastDay \? r\.to : lastDay/.test(line) && /function year\(y\) \{ var r = yearRange\(y, fyEnd\); setFrom\(r\.from\); setTo\(r\.to < lastDay \? r\.to : lastDay\); \}/.test(s));
check('chosen year uses the same solid blue as the chosen business', /on \? 'border-sky-700 bg-sky-700 text-white font-semibold' : 'border-slate-300'/.test(line) && /business === b\[0\] \? 'border-sky-700 bg-sky-700 text-white'/.test(s));
check('screen readers hear which year is chosen (aria-pressed)', /aria-pressed=\{on\}/.test(line));
check('category lines open right under the row clicked (Max 8 Dec), not at the bottom', s.indexOf('{isOpen && lines && <tr><td colSpan={5} className="pb-3">{linesBox()}</td></tr>}') >= 0 && s.indexOf('{lines && <div className="mt-4 rounded border border-sky-200 p-3">') < 0);
check('a second click on the open category closes it; Close also clears it', s.indexOf("if (openAcct === account && lines) { setLines(null); setOpenAcct(''); return; }") >= 0 && s.indexOf("setLines(null); setOpenAcct(''); }} className=\"text-xs underline\">Close") >= 0);
check('the open row is marked (arrow + aria-expanded) and shows Reading while it loads', s.indexOf('aria-expanded={isOpen && !!lines}') >= 0 && s.indexOf('Reading the lines') >= 0);
check('payroll lines left out are still said, inside the opened lines', /function linesBox\(\)[\s\S]*payroll_left_out > 0/.test(s));
console.log('\n' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
