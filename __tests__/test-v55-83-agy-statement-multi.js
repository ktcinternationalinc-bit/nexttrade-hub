// v55.83-AGY — Tax portal → Bank reconciliation & statements → "+ Add many PDFs" (Max 12 Dec 2026: "I just put them all in one. You
// verify that they're all the same account. Again, you only look at the last 4 digits ... it puts it in the correct order"; "Right now,
// let's focus on 25 and 26 for the statements. Yes, that's exactly what I want.")
//   1. the rules (src/lib/statement-multi.js): which PDF is offered, in what order, what is never added
//   2. the screen (BankStatementsPortal.jsx): the button, one account, the same upload steps as one PDF, a lost answer is "not confirmed"
//   node __tests__/test-v55-83-agy-statement-multi.js
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function rd(rel) { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); }
var M = require('../src/lib/statement-multi.js');
console.log('Tax portal: add many statement PDFs at once');

console.log('1. the rules');
function seg(four, from, to, closing, checked) { return { lastFour: four, periodFrom: from, periodTo: to, closing: closing, checked: !!checked, lines: [] }; }
var r1 = M.multiFromRead({ accounts: [seg('6338', '2025-01-01', '2025-01-31', 123456, true)] }, '6338');
check('the PDF shows this account’s last 4 → matched, its dates and closing taken', r1.match && !r1.other && !r1.needs_confirm && r1.from === '2025-01-01' && r1.to === '2025-01-31' && r1.closing === 123456 && r1.checked, r1);
var r2 = M.multiFromRead({ accounts: [seg('1234', '2025-02-01', '2025-02-28', 5)] }, '6338');
check('the PDF shows ANOTHER account’s last 4 → never offered (says which last 4 it has)', !r2.match && r2.other && r2.fours.join() === '1234' && !r2.seg, r2);
var r3 = M.multiFromRead({ accounts: [seg('1234', '2025-03-01', '2025-03-31', 7), seg('6338', '2025-03-01', '2025-03-31', 9)] }, '6338');
check('a PDF with two accounts (one of them this one) → only this account’s part is used', r3.match && r3.closing === 9 && r3.fours.join() === '1234,6338', r3);
var r4 = M.multiFromRead({ accounts: [seg(null, '2025-04-01', '2025-04-30', 11)] }, '6338');
check('no account number readable → needs a person to tick “this PDF is for this account” (dates still taken)', !r4.match && !r4.other && r4.needs_confirm && r4.from === '2025-04-01', r4);
var r5 = M.multiFromRead(null, '6338');
check('a PDF that could not be read (scanned / protected) → needs the tick and typed dates', !r5.read_ok && r5.needs_confirm && r5.from === '' && r5.to === '', r5);
var r6 = M.multiFromRead({ accounts: [seg(null, '2025-04-01', '2025-04-30', 11), seg(null, '2025-05-01', '2025-05-31', 12)] }, '6338');
check('two numberless parts → no dates guessed', r6.needs_confirm && r6.from === '' && r6.to === '', r6);

function it(id, o) { return Object.assign({ id: id, name: id + '.pdf', size: 1000, sha: 'sha-' + id, state: '' }, o); }
var A = Object.assign(it('a'), r1);
check('matched with dates in 2025 → Ready', M.multiState([A], 0) === 'ready');
check('another account → not added', M.multiState([Object.assign(it('b'), r2)], 0) === 'other_account' && M.multiSkipped('other_account'));
var C4 = Object.assign(it('c'), r4);
check('numberless: waits for the tick; ticked → Ready', M.multiState([C4], 0) === 'confirm' && M.multiState([Object.assign({}, C4, { confirmed: true })], 0) === 'ready');
var D5 = Object.assign(it('d'), r5, { confirmed: true });
check('unreadable + ticked: waits for typed dates; typed → Ready; end before start → refused', M.multiState([D5], 0) === 'no_dates' && M.multiState([Object.assign({}, D5, { from: '2025-06-01', to: '2025-06-30' })], 0) === 'ready' && M.multiState([Object.assign({}, D5, { from: '2025-06-30', to: '2025-06-01' })], 0) === 'bad_dates');
check('a date that does not exist (31 Feb) → refused', M.multiState([Object.assign({}, D5, { from: '2025-02-01', to: '2025-02-31' })], 0) === 'bad_dates');
check('only 2025 and 2026 (by END date): ending Dec 2024 or Jan 2027 → not added; ending 31 Dec 2026 → Ready', M.multiState([Object.assign(it('e'), r1, { from: '2024-12-01', to: '2024-12-31' })], 0) === 'out_of_range' && M.multiState([Object.assign(it('f'), r1, { from: '2026-12-15', to: '2027-01-14' })], 0) === 'out_of_range' && M.multiState([Object.assign(it('g'), r1, { from: '2026-12-01', to: '2026-12-31' })], 0) === 'ready');
check('a statement starting in Dec 2024 and ending in Jan 2025 counts (end date)', M.multiState([Object.assign(it('h'), r1, { from: '2024-12-16', to: '2025-01-15' })], 0) === 'ready');
var dupList = [A, Object.assign(it('a2'), r1, { sha: A.sha })];
check('the same PDF twice in the list → the second is not added', M.multiState(dupList, 0) === 'ready' && M.multiState(dupList, 1) === 'same_file');
var ovList = [A, Object.assign(it('o'), r1, { from: '2025-01-15', to: '2025-02-14' })];
check('dates overlapping another PDF in the list → the later one is not added', M.multiState(ovList, 1) === 'overlap');
var skipFirst = [Object.assign(it('x'), r2, { from: '2025-01-01', to: '2025-01-31' }), A];
check('a PDF that is not added never blocks another (another account with the same dates)', M.multiState(skipFirst, 1) === 'ready');
check('saving / saved / failed keep their state', M.multiState([Object.assign({}, A, { state: 'saved' })], 0) === 'saved' && M.multiState([Object.assign({}, A, { state: 'failed' })], 0) === 'failed');
check('a saved one still blocks an overlapping one after it', M.multiState([Object.assign({}, A, { state: 'saved' }), Object.assign(it('p'), r1, { from: '2025-01-10', to: '2025-01-20' })], 1) === 'overlap');
check('not a PDF / bigger than 50 MB → not added', M.multiState([it('q', { not_pdf: true })], 0) === 'not_pdf' && M.multiState([it('r', { too_big: true })], 0) === 'too_big');
var sorted = M.multiSort([Object.assign(it('m3'), { from: '2025-03-01', to: '2025-03-31' }), Object.assign(it('nodate'), { from: '', to: '' }), Object.assign(it('m1'), { from: '2025-01-01', to: '2025-01-31' }), Object.assign(it('m2'), { from: '2025-02-01', to: '2025-02-28' })]);
check('put in date order (by statement end), files without dates last', sorted.map(function (x) { return x.id; }).join() === 'm1,m2,m3,nodate', sorted.map(function (x) { return x.id; }));
var cnt = M.multiCounts([A, Object.assign(it('b'), r2), C4, Object.assign({}, A, { id: 's', state: 'saved', sha: 'z', from: '2025-05-01', to: '2025-05-31' }), Object.assign({}, A, { id: 'f', state: 'failed' }), it('rd', { state: 'reading' })]);
check('counts: ready / not added / needs you / saved / not saved / reading', cnt.ready === 1 && cnt.skipped === 1 && cnt.waiting === 1 && cnt.saved === 1 && cnt.failed === 1 && cnt.reading === 1, cnt);
// Codex 16:05: the list must not slow down as it grows (the first version grew exponentially). Count every row read.
function counted(list) { var n = { reads: 0 }; var px = new Proxy(list, { get: function (t, k) { if (typeof k === 'string' && /^[0-9]+$/.test(k)) { n.reads++; } return t[k]; } }); return { list: px, n: n }; }
function months(n, start) { var out = []; for (var m = 0; m < n; m++) { var y = 2025 + Math.floor(m / 12); var mm = (m % 12) + 1; var d = new Date(Date.UTC(y, mm, 0)).getUTCDate(); var f = y + '-' + (mm < 10 ? '0' : '') + mm; out.push(Object.assign(it('mo' + m), r1, { sha: 's' + m, from: f + '-01', to: f + '-' + d })); } return out; }
var c24 = counted(months(24)); var t0 = Date.now(); var s24 = M.multiStates(c24.list); var ms24 = Date.now() - t0;
check('24 monthly statements (2025–2026): all Ready, worked out with at most 24² row reads (was exponential)', s24.length === 24 && s24.every(function (x) { return x === 'ready'; }) && c24.n.reads <= 24 * 24 + 24 * 4, { reads: c24.n.reads, ms: ms24 });
var sixty = []; for (var q = 0; q < 60; q++) { var dd = new Date(Date.UTC(2025, 0, 1 + q * 12)); var ee = new Date(Date.UTC(2025, 0, 1 + q * 12 + 11)); sixty.push(Object.assign(it('w' + q), r1, { sha: 'w' + q, from: dd.toISOString().slice(0, 10), to: ee.toISOString().slice(0, 10) })); }
var c60 = counted(sixty); var t1 = Date.now(); var s60 = M.multiStates(c60.list); var cn60 = M.multiCounts(sixty); var ms60 = Date.now() - t1;
check('60 statements that do not overlap (the most at once): all Ready, bounded row reads, quick', s60.every(function (x) { return x === 'ready'; }) && cn60.ready === 60 && c60.n.reads <= 60 * 60 + 60 * 4 && ms60 < 500, { reads: c60.n.reads, ms: ms60, ready: cn60.ready });
check('multiState for one row = the same answer as the whole list', sixty.every(function (x, i) { return i % 7 !== 0 || M.multiState(sixty, i) === s60[i]; }) && M.multiState(ovList, 1) === M.multiStates(ovList)[1]);
var mixed = M.multiCounts([Object.assign({}, A, { state: 'saved' }), Object.assign(it('rf'), r1, { state: 'failed', error: 'refused' }), Object.assign(it('lo'), r1, { state: 'failed', unconfirmed: true })]);
check('a mixed batch: saved / refused (not saved) / answer lost (not confirmed) are counted apart', mixed.saved === 1 && mixed.failed === 1 && mixed.unconfirmed === 1, mixed);
check('limits: 60 PDFs at a time, 300 MB together, 2025-01-01 to 2026-12-31', M.MULTI_MAX_FILES === 60 && M.MULTI_MAX_TOTAL_BYTES === 300 * 1048576 && M.MULTI_FROM === '2025-01-01' && M.MULTI_TO === '2026-12-31');

console.log('2. the screen');
var bs = rd('src/components/BankStatementsPortal.jsx');
check('“+ Add many PDFs” next to “+ Add a statement PDF”, for the same people (canUpload); the single upload stays', /\{canUpload && <button type="button" style=\{btn\} onClick=\{function \(\) \{ setMulti\(true\); setUpload\(null\); setOpenId\(null\); \}\}>\+ Add many PDFs<\/button>\}/.test(bs) && />\+ Add a statement PDF<\/button>/.test(bs));
check('one account: the account is chosen first; company and account are locked once PDFs are in the list', /disabled=\{!account \|\| running\}/.test(bs) && (bs.match(/disabled=\{running \|\| items\.length > 0\}/g) || []).length === 2);
check('the file box takes many PDFs at once', /<input type="file" multiple accept="application\/pdf,\.pdf" onChange=\{pick\}/.test(bs));
check('each PDF read in the browser with the same reader as one PDF, then the strict last-4 rule', /readPages\(buf\)\.then\(function \(pages\) \{ return readStatement\(pages\); \}/.test(bs) && /var r = multiFromRead\(read, four\);/.test(bs));
check('the PDF bytes are kept only for a PDF that may be saved (another account’s is dropped at once)', /buf: r\.match \|\| r\.needs_confirm \? buf : null/.test(bs));
check('saved through the same two server steps as one PDF (the server keeps its own checks)', /api\(Object\.assign\(\{ action: 'upload_start', period_from: it\.from, period_to: it\.to \}, common\)\)/.test(bs) && /action: 'upload_done', file_id: st\.file_id/.test(bs) && /uploadToSignedUrl\(st\.path, st\.token, blob/.test(bs));
check('“Save all ready” saves only Ready ones, one at a time, re-checking each just before', /var st0 = multiStates\(itemsRef\.current\);\n    var queue = itemsRef\.current\.filter\(function \(it, i\) \{ return st0\[i\] === 'ready'; \}\)/.test(bs) && /if \(idx < 0 \|\| multiStates\(itemsRef\.current\)\[idx\] !== 'ready'\) \{ next\(\); return; \}/.test(bs) && /\.then\(next\);\n    \}\n    next\(\);\n  \}\n  var counts/.test(bs));
check('a lost last answer → “Not confirmed” (never “Not saved”); the Hub-call answers say when they were lost', /if \(d && d\.lost\) \{ var e = new Error\(MULTI_NOT_CONFIRMED\); e\.unconfirmed = true; throw e; \}/.test(bs) && (bs.match(/ok: false, lost: true, error:/g) || []).length === 2 && /it\.unconfirmed \? 'NOT CONFIRMED' : 'NOT SAVED'/.test(bs));
check('each saved PDF: its own statement, an Open button, and the reader’s lines kept for Auto-tick', /props\.onOpen\(it\.statement_id\)/.test(bs) && /if \(it\.seg && props\.onSaved\) \{ props\.onSaved\(sid, it\.seg\); \}/.test(bs) && /onSaved=\{function \(sid, read\) \{ if \(read\) \{ readCache\.current\[sid\] = read; \} \}\}/.test(bs));
check('the board is read again after saving', /<MultiUpload grid=\{grid\} onClose=\{function \(\) \{ setMulti\(false\); \}\} onDone=\{loadGrid\}/.test(bs) && /props\.onDone\(\); return;/.test(bs));
check('the words on the screen: last 4 only, date order, 2025–2026 only', /only the last 4 digits of the account, the statement dates and the closing balance are used\. A PDF for another account is never added\. They go in date order; only statements ending in 2025 or 2026\./.test(bs));
var whats = rd('src/components/WhatsNewWidget.jsx');
check('the end summary says “not confirmed” apart from “not saved” (Codex 16:05)', /\(c\.unconfirmed \? ' ' \+ c\.unconfirmed \+ ' not confirmed — the answer was lost; press Refresh to see if they were saved/.test(bs) && /counts\.unconfirmed \? ' · ' \+ counts\.unconfirmed \+ ' not confirmed'/.test(bs));
check('the screen works out the list once per draw (no per-row recount)', /var counts = multiCounts\(items\); var states = multiStates\(items\);/.test(bs) && /var s = states\[i\]; var skipped/.test(bs) && !/multiState\(items, i\)/.test(bs));
var pr = rd('src/components/accounting-portal/PortalReports.jsx');
check('Readiness: Matched transactions and Difference (USD) centered under their headings (Codex’s 2-line change; account, month and status unchanged)', /ARCHIVE_RECONCILIATION_COLUMNS\.map\(function \(h, i\) \{ return <th key=\{h\} scope="col" style=\{i >= 3 \? Object\.assign\(\{\}, head, \{ textAlign: 'center' \}\) : head\}>/.test(pr) && (pr.match(/<td style=\{Object\.assign\(\{\}, num, \{ textAlign: 'center' \}\)\}>/g) || []).length === 2);
check('What’s New has AGY with Max’s words', /version: 'v55\.83-AGY'/.test(whats) && /I just put them all in one/.test(whats));
check('the badge is AGY or a later build', /v55\.83-A(G[Y-Z]|[H-Z][A-Z])/.test(rd('src/app/page.jsx')));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
