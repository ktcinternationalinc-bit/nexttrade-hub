// v55.83-AHN — Max 13 Dec 2026: "I click on the button and nothing happens. It still shows it as red". Reconcile is refused while the
// month before is open; for KTC those are 2025 archive months not yet accepted. Reconcile now accepts them first (oldest first, the
// database checks each), then reconciles, and every answer shows by the button. The browser run is scripts/test-statement-fixes-ui.cjs.
var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(name, ok) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ ' + name); } }
var UI = fs.readFileSync(path.join(ROOT, 'src/components/BankStatementsPortal.jsx'), 'utf8');
var UIT = fs.readFileSync(path.join(ROOT, 'scripts/test-statement-fixes-ui.cjs'), 'utf8');
console.log('1. the page hands the 2025 archive months that agree to the open statement');
check('StatementPanel gets acceptable={acceptable} (the same list as the green Accept button at the top)', /<StatementPanel\s[^>]*key=\{openId\} id=\{openId\} acceptable=\{acceptable\}/.test(UI));
check('only the same company and account, and only months that end before this one starts', /s\.company === d\.company && s\.account_key === s0\.account_key && s\.period_to < s0\.period_from/.test(UI));
console.log('2. the chain');
check('each month is accepted with archive_accept + its own revision, oldest first (the list is sorted by the page)', /action: 'archive_accept', statement_id: s\.id, revision: s\.revision/.test(UI) && /a\.period_to < b\.period_to \? -1/.test(UI));
check('a refused month stops the chain: this month is NOT reconciled, and the answer names the month and what was accepted', /could not be accepted from the 2025 archive — /.test(UI) && /This month is not reconciled yet/.test(UI) && /setFixOpen\(s\.id\)/.test(UI));
check('after accepting, the revision is read again before reconciling (no stale revision)', /action: 'detail', statement_id: props\.id \}\)\.then\(function \(det\) \{[\s\S]{0,200}det\.statement\.revision/.test(UI));
check('Reconcile (Wave record), Reconcile with a note and the tick Reconcile all use the chain', /reconcileChain\(\{ action: 'reconcile_wave' \}/.test(UI) && /reconcileChain\(\{ action: 'reconcile_note'/.test(UI) && /reconcileChain\(\{ action: 'reconcile' \}/.test(UI));
check('the tick Reconcile keeps the old single step when nothing needs accepting', /if \(archiveFirst\(\)\.length\) \{ if \(window\.confirm\(chainWords/.test(UI) && /\} else \{ act\(\{ action: 'reconcile' \}, 'Reconciled and locked\.'\); \}/.test(UI));
check('the confirm box names the months it accepts first', /First it accepts ' \+ \(list\.length === 1 \? 'the earlier month ' : list\.length \+ ' earlier months '\)/.test(UI) && /chainWords\(archiveFirst\(\)\) \+ 'Reconcile and lock this statement on KTC/.test(UI));
console.log('3. the answer is seen');
check('the answer shows under the pressed button (fixMsg) and at the bottom (msg)', /function say\(text\) \{ setFixMsg\(text\); setMsg\(text\); setMsgBad/.test(UI));
check('a refusal is red at the bottom too (was grey)', /color: msgBad \? '#fca5a5'/.test(UI) && /setMsgBad\(true\); setMsg\(\(j && j\.error\) \|\| 'Not done\.'\);/.test(UI));
check('Working… is grey, Done green, anything else red; a refusal has an Open that statement button', /\/\^Done\/\.test\(t\) \? '#86efac' : \/\^Working\/\.test\(t\) \? C\.dim : '#fca5a5'/.test(UI) && (UI.match(/fixColor\(props\.fixMsg\)/g) || []).length === 2 && /data-open-blocker="1"/.test(UI) && /onOpenStatement=\{props\.onOpen\}/.test(UI));
check('the header tells it: Reconcile accepts those months first', /data-chain-note="1"/.test(UI) && /Reconcile does that for you: it first accepts/.test(UI));
console.log('4. the browser run covers it');
check('browser run: a refused Nov is red, nothing reconciled, Open that statement opens Nov', /a month before that cannot be accepted: the answer is RED next to the button/.test(UIT));
check('browser run: one click accepts the open months oldest first, then reconcile_wave; green', /one click: accepts the months still open/.test(UIT) && /\['archive_accept','detail','reconcile_wave'\]/.test(UIT));
check('browser run: another account’s month is never accepted', /x\.statement_id==='stX'/.test(UIT));
console.log('');
console.log(failN ? 'FAILED: ' + failN + ' of ' + (pass + failN) : 'ALL ' + pass + ' PASSED');
if (failN) { process.exitCode = 1; }
