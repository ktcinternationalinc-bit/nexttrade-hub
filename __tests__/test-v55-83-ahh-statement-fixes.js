// v55.83-AHH — why each difference happens and the suggested fix, the fix / reconcile actions on the server, and the screen.
// Max 13 Dec 2026: "you should be able to tell me where the issue is and what your suggestion to do ... you have to give me a
// suggestion on why it's happening". Made-up figures and names only (the repo is public). The SQL itself runs in
// __tests__/sql-v55-83-ahh-statement-fixes.mjs (PGlite); here: the rule (statement-compare.js diagnose), the server actions
// (statement-portal-server.js, with a made-up database), and the screen's wiring (BankStatementsPortal.jsx).
var fs = require('fs');
var path = require('path');
require('../node_modules/sucrase/register');
var ROOT = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
var C = require('../src/lib/statement-compare.js');

console.log('1. the same card payment twice: the transfer Wave made + the bank download booked to an expense');
var period = { from: '2026-01-01', to: '2026-01-30' };
var OWN = ['FIXTURE CHECKING (338)', 'FIXTURE CARD (416)'];
var pdfJan = { opening: 100000, closing: 135000, unread: 0, lines: [
  { date: '2026-01-02', amount: -10000, text: 'FIXTURE CARD CO PAYMENT' },
  { date: '2026-01-10', amount: 50000, text: 'DEPOSIT' },
  { date: '2026-01-20', amount: -5000, text: 'FEE' }] };
function w(id, date, amount, text, category, txn) { return { id: id, date: date, amount: amount, text: text, source: 'wave', category: category, ref: { wave_transaction_id: txn, wave_date: null } }; }
var hubJan = [
  w('w:1', '2026-01-01', -10000, 'Created Transfer: AUTOMATIC PAYMENT - THANK', 'Transfer Clearing', 'CT1'),
  w('w:2', '2026-01-02', -10000, 'FIXTURE CARD CO PAYMENT', 'Cost of goods sold', 'DL1'),
  w('w:3', '2026-01-10', 50000, 'Customer deposit', 'Sales', 'D1'),
  w('w:4', '2026-01-20', -5000, 'Bank fee', 'Bank fees', 'E1')];
var c = C.compareStatement({ kind: 'bank', period: period, pdf: pdfJan, hub: hubJan, saved: { hub_opening: 100000, prior_closing: 100000 } });
var ctx = { own_accounts: OWN, neighbours: [], prior: { id: 'p1', period_to: '2025-12-31', status: 'reconciled' }, can_fix: true, fix_range: { from: '2026-01-01', to: '2026-10-31' }, source: 'wave' };
var items = C.diagnose(c, ctx);
var dup = items.filter(function (i) { return i.kind === 'extra'; })[0];
check('the comparison finds 1 extra line: the 1 Jan transfer (the 2 Jan copy matched the bank line)', c.groups.extra.length === 1 && c.groups.extra[0].hub[0].id === 'w:1' && c.difference === 10000, c.groups.extra);
check('why: the same money twice, the bank once, the transfer is the right one, the expense copy counts it a second time',
  dup && /twice/.test(dup.why) && /The bank shows it once, on 2026-01-02/.test(dup.why) && /The transfer is the right one/.test(dup.why) && /Cost of goods sold counts the same money a second time/.test(dup.why), dup && dup.why);
check('suggested fix: take out the 2 Jan copy booked to Cost of goods sold, keep the transfer',
  dup.suggest && dup.suggest.action === 'exclude' && dup.suggest.wave_transaction_id === 'DL1' && dup.suggest.keep_transaction_id === 'CT1' && /Take out the 2026-01-02 copy booked to Cost of goods sold/.test(dup.suggest.label), dup.suggest);
check('…it says what happens: the line agrees, the expense goes down by the amount, the transfer stays',
  /agrees with the statement/.test(dup.suggest.effect) && /Cost of goods sold goes down by 100\.00/.test(dup.suggest.effect) && /The 2026-01-01 line stays/.test(dup.suggest.effect), dup.suggest.effect);
check('…the reason kept with the fix names the statement', /^Statement 2026-01-01 to 2026-01-30: Take out/.test(dup.suggest.reason) && dup.suggest.reason.length >= 10, dup.suggest.reason);
check('other ways: change the date, take this line out instead, reconcile with a note', dup.alts.some(function (a) { return a.action === 'date'; }) && dup.alts.some(function (a) { return a.action === 'exclude' && a.wave_transaction_id === 'CT1'; }) && dup.alts.some(function (a) { return a.action === 'note'; }), dup.alts);
// after the fix: the copy is gone → the transfer matches the bank's 2 Jan line, everything agrees
var c2 = C.compareStatement({ kind: 'bank', period: period, pdf: pdfJan, hub: hubJan.filter(function (h) { return h.id !== 'w:2'; }), saved: { hub_opening: 100000, prior_closing: 100000 } });
check('after taking it out, the statement agrees (the transfer matches the bank’s 2 Jan line)', c2.status === 'agrees' && c2.difference === 0 && c2.hub.closing === 135000, [c2.status, c2.difference]);

console.log('2. the other reasons');
// both copies booked to an expense → take out the one not on the statement
var hubB = [w('a', '2026-01-02', -10000, 'Payment', 'Supplies', 'A1'), w('b', '2026-01-04', -10000, 'Payment', 'Supplies', 'B1'), w('c', '2026-01-10', 50000, 'Deposit', 'Sales', 'D1'), w('d', '2026-01-20', -5000, 'Fee', 'Bank fees', 'E1')];
var dB = C.diagnose(C.compareStatement({ kind: 'bank', period: period, pdf: pdfJan, hub: hubB, saved: {} }), ctx).filter(function (i) { return i.kind === 'extra'; })[0];
check('two copies, neither a transfer: one of the two is a copy → take out the one the bank does not have', dB && /One of the two is a copy/.test(dB.why) && dB.suggest.wave_transaction_id === 'B1' && dB.suggest.keep_transaction_id === 'A1', dB);
// a line the bank has on the statement BEFORE this one
var nbCtx = Object.assign({}, ctx, { neighbours: [{ position: 'before', period_from: '2025-12-01', period_to: '2025-12-31', lines: [{ date: '2025-12-02', amount: -7700 }] }, { position: 'after', period_from: '2026-01-31', period_to: '2026-02-27', lines: [{ date: '2026-02-03', amount: -7700 }] }] });
var hubN = hubJan.filter(function (h) { return h.id !== 'w:2'; }).concat([w('n', '2026-01-28', -7700, 'Cheque 9', 'Repairs', 'N1')]);
var dN = C.diagnose(C.compareStatement({ kind: 'bank', period: period, pdf: pdfJan, hub: hubN, saved: {} }), nbCtx).filter(function (i) { return i.kind === 'extra'; })[0];
check('a line found on the next statement: why + change the Hub date to the bank’s date', dN && /the statement after this one \(2026-01-31 to 2026-02-27\) has money out 77\.00 on 2026-02-03/.test(dN.why) && dN.suggest.action === 'date' && dN.suggest.wave_transaction_id === 'N1' && dN.suggest.counts_on === '2026-02-03', dN);
var dN2 = C.diagnose(C.compareStatement({ kind: 'bank', period: period, pdf: pdfJan, hub: hubN, saved: {} }), Object.assign({}, ctx, { neighbours: [{ position: 'before', period_from: '2025-12-01', period_to: '2025-12-31', lines: [] }] })).filter(function (i) { return i.kind === 'extra'; })[0];
check('found nowhere: says where it looked and what usually causes it; no automatic fix — check first', dN2 && /nor on the statement 2025-12-01 to 2025-12-31/.test(dN2.why) && /never went through/.test(dN2.why) && dN2.suggest.action === 'none' && dN2.alts.some(function (a) { return a.action === 'exclude'; }), dN2);
// a statement line the Hub dates 20 days later (in the next month)
var cF = C.compareStatement({ kind: 'bank', period: period, pdf: { opening: 100000, closing: 95000, lines: [{ date: '2026-01-05', amount: -5000, text: 'FEE' }] }, hub: [w('f', '2026-01-25', -1, 'x', 'y', 'X'), w('g', '2026-02-24', -5000, 'Fee', 'Bank fees', 'G1')], saved: {} });
var dF = C.diagnose(cF, ctx).filter(function (i) { return i.kind === 'missing'; })[0];
check('on the statement, the Hub has it 50 days later → found in the far lines, date fix offered', cF.far.length === 1 && dF && /counts in February 2026/.test(dF.why) && dF.suggest.action === 'date' && dF.suggest.wave_transaction_id === 'G1' && dF.suggest.counts_on === '2026-01-05', dF);
// same amount 5 days apart → change the date
var cD = C.compareStatement({ kind: 'bank', period: period, pdf: { opening: 0, closing: -5000, lines: [{ date: '2026-01-05', amount: -5000, text: 'FEE' }] }, hub: [w('h', '2026-01-11', -5000, 'Fee', 'Bank fees', 'H1')], saved: {} });
var dD = C.diagnose(cD, ctx).filter(function (i) { return i.kind === 'date_off'; })[0];
check('same amount 6 days apart → why (Wave had another date) + change the Hub date to the bank’s', dD && /6 days apart/.test(dD.why) && dD.suggest.action === 'date' && dD.suggest.counts_on === '2026-01-05' && dD.suggest.wave_transaction_id === 'H1', dD);
// not in the Hub at all
var dM = C.diagnose(C.compareStatement({ kind: 'bank', period: period, pdf: { opening: 0, closing: -333, lines: [{ date: '2026-01-05', amount: -333, text: 'X' }] }, hub: [], saved: {} }), ctx)[0];
check('missing everywhere → why (not entered in Wave) and what to do; reconcile with a note offered', dM && /not entered/.test(dM.why) && dM.suggest.action === 'none' && dM.alts.some(function (a) { return a.action === 'note'; }), dM);
// the Hub has it the other way round
var dR = C.diagnose(C.compareStatement({ kind: 'bank', period: period, pdf: { opening: 0, closing: -400, lines: [{ date: '2026-01-05', amount: -400, text: 'X' }] }, hub: [w('r', '2026-01-05', 400, 'Refund?', 'Sales', 'R1')], saved: {} }), ctx).filter(function (i) { return i.kind === 'missing'; })[0];
check('the Hub has it the other way round → said so', dR && /the other way round/.test(dR.why), dR);
// the opening differs because an earlier statement is not fixed yet
var cO = C.compareStatement({ kind: 'bank', period: { from: '2026-01-31', to: '2026-02-27' }, pdf: { opening: 135000, closing: 135000, lines: [{ date: '2026-02-05', amount: 0 }] }, hub: [], saved: { hub_opening: 125000 } });
var dO = C.diagnose(cO, Object.assign({}, ctx, { prior: { id: 'jan', period_to: '2026-01-30', status: 'open' } })).filter(function (i) { return i.kind === 'hub_opening'; })[0];
check('the opening differs and the previous statement is open → "fix the statement ending 2026-01-30 first" (opens it)', dO && /BEFORE this statement/.test(dO.why) && dO.suggest.action === 'open_prior' && dO.suggest.statement_id === 'jan', dO);
// no right to fix, or a bank feed line → the suggestion is said, but no button
var dNo = C.diagnose(c, Object.assign({}, ctx, { can_fix: false })).filter(function (i) { return i.kind === 'extra'; })[0];
check('without the right to fix: the same why, the suggestion says it cannot be done from here (no button)', dNo && dNo.suggest.action === 'none' && /cannot be done from here/.test(dNo.suggest.label) && dNo.alts.every(function (a) { return a.action === 'note'; }), dNo);
var d2025 = C.diagnose(c, Object.assign({}, ctx, { fix_range: { from: '2026-02-01', to: '2026-10-31' } })).filter(function (i) { return i.kind === 'extra'; })[0];
check('outside the fix days (1 Jan – 31 Oct 2026): no button either', d2025.suggest.action === 'none', d2025.suggest);
check('a transfer is told from its words or its account (Transfer Clearing, Created Transfer, an own bank / card account)', C.isTransferLine({ text: 'Created Transfer: x' }) && C.isTransferLine({ category: 'Transfer Clearing' }) && C.isTransferLine({ category: 'FIXTURE CARD (416)' }, OWN) && !C.isTransferLine({ category: 'Sales', text: 'Deposit' }, OWN));

console.log('3. the server: compare_lines says what may be fixed; the fix / reconcile actions');
var SRV = read('src/lib/statement-portal-server.js');
check('compare_lines reads the Hub 45 days around the statement (for "found in another month"), compares ±10', /var FAR_DAYS = 45;/.test(SRV) && /var wlo = addDays\(s\.period_from, -FAR_DAYS\)/.test(SRV) && /window: \{ from: lo, to: hi \}, far: \{ from: wlo, to: whi \}/.test(SRV));
check('…and sends the own accounts, the statements before / after (their PDFs are read in the browser), the fixes made, and what may be done', /out\.own_accounts = pick\.own\.map/.test(SRV) && /out\.neighbours = await neighbourStatements\(who, s\)/.test(SRV) && /out\.fixes = fl\.fixes/.test(SRV) && /out\.can_fix = !!\(wave && !fl\.missing && sr\.rights\.reconcile && s\.status === 'open' && s\.period_to >= FIX_FIRST_DAY && s\.period_from <= KTC_WAVE_LAST_DAY\)/.test(SRV));
check('the Wave reconcile is offered only for KTC statements ending 1 Jan – 31 Oct 2026 that are open', /out\.can_reconcile_wave = !!\(wave && !fl\.missing && sr\.rights\.reconcile && s\.status === 'open' && s\.period_to >= FIX_FIRST_DAY && s\.period_to <= KTC_WAVE_LAST_DAY/.test(SRV));
check('fixes: reconcile right AND the PDF right, KTC only, a reason of 10+ characters, the person’s window passed to the database',
  /if \(!sr\.rights\.reconcile\) \{ return fail\('Fixing lines is for/.test(SRV) && /if \(!sr\.rights\.payroll\) \{ return fail\(NO_PAYROLL_PDF, 403\); \}\r?\n  if \(sr\.company !== 'ktc'\)/.test(SRV) && /if \(why\.length < 10\)/.test(SRV) && /var notBefore = who\.floor \|\| null;/.test(SRV));
check('a lost answer on a write is never reported as "Nothing was changed"', /The answer from the database was lost\. Press Check again to see whether the fix was saved/.test(SRV));
check('the Wave names for the reconcile are found on the server (never taken from the browser)', /var pick = await waveNamesFor\(who, cid, acc, sr\.s\.period_to\);/.test(SRV) && /p_names: pick\.names/.test(SRV) && !/body\.names/.test(SRV));
check('the dispatcher knows the 5 new actions', /action === 'fix_date' \|\| action === 'fix_exclude' \|\| action === 'fix_undo'/.test(SRV) && /action === 'reconcile_wave'/.test(SRV) && /action === 'reconcile_note'/.test(SRV));
check('detail says how a month was reconciled (lines / archive / wave / note) and shows the note', /function basisOf\(b\) \{ return b === 'archive' \|\| b === 'wave' \|\| b === 'note' \? b : 'lines'; \}/.test(SRV) && /reconciled_note: basis === 'note'/.test(SRV));

console.log('4. the screen');
var UI = read('src/components/BankStatementsPortal.jsx');
check('each item shows Why and the Suggested fix, with "Do the suggested fix" and the other ways', /Why: /.test(UI) && /Suggested fix: /.test(UI) && /Do the suggested fix/.test(UI) && /Fix it another way/.test(UI));
check('a fix asks to confirm, saying what changes, then compares again', /window\.confirm\(/.test(UI) && /action: 'fix_exclude'/.test(UI) && /action: 'fix_date'/.test(UI) && /runCompare\(false\)/.test(UI));
check('the fixes made on this statement are listed, each with Undo (a reason asked)', /Fixes made from this statement/.test(UI) && /action: 'fix_undo'/.test(UI));
check('Reconcile on the Wave record when everything agrees; Reconcile with a note when a difference is left', /action: 'reconcile_wave'/.test(UI) && /Reconcile \(Wave record\)/.test(UI) && /action: 'reconcile_note'/.test(UI) && /Reconcile with a note/.test(UI));
check('the statements before and after are read in the browser (their words never leave it)', /j\.neighbours/.test(UI) && /neighbourReads/.test(UI));
check('the header says Reconciled (Wave record) / Reconciled with a note (amber, with the note)', /Reconciled \(Wave record\)/.test(UI) && /Reconciled with a note/.test(UI) && /reconciled_note/.test(UI));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
