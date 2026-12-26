// One bill on one line (Max, 24 Dec 2026: "make this more cleaner and precise and professional looking ... especially that middle part with all
// those buttons"; "This part, more than anything, needs to be cleaned up"). The rule of this change: nothing may disappear, only move.
// Part 1 runs the REAL rules (src/lib/bill-row.js) on every kind of bill and compares them with the conditions the old buttons had.
// Part 2 are source checks of the screen (what a button does, what opens a box); how it looks was checked on real pictures.
var fs = require('fs'); var path = require('path'); var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var R = require(path.join(root, 'src/lib/bill-row.js'));
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n'); }
var S = read('src/components/BillsTab.jsx'); var C = read('src/components/BillsTable.module.css');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 500))); }

console.log(' Part 1 — every kind of bill, every right');
// the buttons as they were on the row before this change, each with its own condition (v55.83-AJL)
function before(b, x) {
  var m = x.canManage; var a = b.record_status === 'active'; var o = [];
  if (a && b.validation_status !== 'validated' && m) { o.push('validate'); } // the PENDING chip opened the validation for a person who may
  if (m && b.bank_payment_eligible && a && b.open > 0.005) { o.push('pay'); }
  if (x.payNt) { o.push('pay_nt'); }
  if (m && x.hasPayment) { o.push('undo_pay'); }
  o.push('history');
  if (m && a) { o.push('edit'); }
  if (m) { o.push('duplicate'); }
  if (m && a && b.disputed !== true) { o.push('dispute'); }
  if (m && b.disputed === true) { o.push('resolve'); }
  if (m && a && b.validation_status === 'validated') { o.push('reopen'); }
  if (m && a) { o.push('void'); }
  if (m && b.record_status !== 'deleted') { o.push('delete'); }
  return o;
}
var tried = 0, wrongSet = [], twice = [], mainOff = [], apart = [], hidden = [];
['active', 'void', 'deleted'].forEach(function (record_status) { ['validated', 'pending', null].forEach(function (validation_status) { [true, false, null].forEach(function (disputed) { [0, 0.004, 50].forEach(function (open) {
  [true, false].forEach(function (eligible) { [null, { state: 'on_wire', amount: 50, wire: 'WP-1' }].forEach(function (wire_state) { [true, false].forEach(function (payNt) { [true, false].forEach(function (hasPayment) { [true, false].forEach(function (canManage) {
    var b = { record_status: record_status, validation_status: validation_status, disputed: disputed, open: open, bank_payment_eligible: eligible, wire_state: wire_state };
    var x = { canManage: canManage, payNt: payNt, hasPayment: hasPayment }; var where = JSON.stringify([b, x]); tried++;
    var acts = R.billActions(b, x); var main = R.mainAction(b, acts); var bar = R.barActions(acts, main);
    var shown = (main ? [main] : []).concat(bar.left, bar.right);
    if (shown.slice().sort().join() !== before(b, x).sort().join()) { wrongSet.push([where, shown.sort().join(), before(b, x).sort().join()]); }
    if (shown.some(function (k, i) { return shown.indexOf(k) !== i; })) { twice.push(where); }
    if (main && (acts.indexOf(main) < 0 || ['resolve', 'validate', 'pay', 'pay_nt'].indexOf(main) < 0)) { mainOff.push(where); }
    if (bar.left.some(function (k) { return k === 'void' || k === 'delete'; }) || bar.right.some(function (k) { return k !== 'void' && k !== 'delete'; })) { apart.push(where); }
    if (!canManage && shown.some(function (k) { return k !== 'history' && k !== 'pay_nt'; })) { hidden.push(where); }
  }); }); }); }); });
}); }); }); });
check('1: on ' + tried + ' kinds of bill the line and its bar hold exactly the buttons the row had: none lost, none added', tried === 2592 && wrongSet.length === 0, wrongSet[0]);
check('2: no button stands twice', twice.length === 0, twice[0]);
check('3: the button on the line is always one the bill really has, and always a next step', mainOff.length === 0, mainOff[0]);
check('4: Void and Delete stand apart, and only those two', apart.length === 0, apart[0]);
check('5: a person who may only look gets no button that changes a bill', hidden.length === 0, hidden[0]);
function main(o, x) { var b = Object.assign({ record_status: 'active', validation_status: 'validated', disputed: false, open: 50, bank_payment_eligible: true }, o); return R.mainAction(b, R.billActions(b, Object.assign({ canManage: true, payNt: false, hasPayment: false }, x))); }
check('6: one next step for each state', main({}) === 'pay' && main({}, { payNt: true }) === 'pay_nt' && main({ validation_status: 'pending' }) === 'validate' && main({ disputed: true }) === 'resolve' && main({ open: 0 }) === null && main({ record_status: 'void' }) === null && main({ wire_state: { state: 'ready' } }) === null);
check('7: a bill on a wire can still be paid from a bank line, from the bar, as before', R.barActions(R.billActions({ record_status: 'active', validation_status: 'validated', open: 50, bank_payment_eligible: true, wire_state: {} }, { canManage: true }), null).left.indexOf('pay') >= 0);

console.log('   the words on the line');
var money = function (n) { return Number(n).toFixed(2); };
function st(o) { return R.statusBlock(o).tone + ':' + R.statusBlock(o).text; }
check('8: the status is one solid block', st({ status: 'OPEN' }) === 'open:Not paid' && st({ status: 'PARTIAL' }) === 'part:Part paid' && st({ status: 'PAID' }) === 'paid:Paid' && st({ status: 'VOID' }) === 'void:Void' && st({ status: 'DISPUTED' }) === 'bad:Disputed' && st({ status: 'OPEN', wire_state: {} }) === 'wire:On a wire' && st({ status: 'PAID', wire_state: {} }) === 'paid:Paid');
check('9: a bill that is NOT validated is always said, also on a wire; Validated is not repeated there', R.validationLine({ record_status: 'active', status: 'OPEN', wire_state: {}, validation_status: 'pending' }).text === 'Not validated' && R.validationLine({ record_status: 'active', status: 'OPEN', wire_state: {}, validation_status: 'validated' }) === null && R.validationLine({ record_status: 'active', status: 'OPEN', validation_status: 'validated' }).text === '✓ Validated' && R.validationLine({ record_status: 'active', validation_draft: { at: 'x' } }).text === 'Validation started' && R.validationLine({ record_status: 'void' }) === null);
check('10: a price question stays red until it is answered', R.priceLine({ price_check_status: 'flagged' }).tone === 'bad' && R.priceLine({ price_check_status: 'flagged', price_resolved_note: 'x' }).tone === 'good' && R.priceLine({ price_check_status: 'no_rules' }) === null);
function due(o) { return R.dueLine(Object.assign({ record_status: 'active', open: 5, due_date: '2026-01-10' }, o), '2026-01-12').late; }
check('11: late only when something is still owed on an active bill', due({}) === '2 days late' && due({ due_date: '2026-01-11' }) === '1 day late' && due({ due_date: '2026-01-12' }) === null && due({ open: 0 }) === null && due({ record_status: 'void' }) === null && R.dueLine({}, '2026-01-12').text === 'No due date');
function facts(o, w) { return R.vendorFacts(Object.assign({ record_status: 'active', attachment_path: 'x' }, o), w || {}).map(function (f) { return f.text; }).join(' | '); }
check('12: what is missing on a bill is said under the vendor', facts({ attachment_path: null, validation_status: 'pending' }) === 'Type and category not set | No file' && facts({ bill_type: 'trucking', category_source: 'rule_conflict' }, { type: 'Trucking' }) === 'Trucking | Category rules disagree' && facts({ bill_type: 'trucking', category: 'x', paid_via: 'Sample Payer' }, { type: 'Trucking', category: 'Trucking', direction: 'Inbound' }) === 'Trucking | Inbound | via Sample Payer', [facts({ attachment_path: null, validation_status: 'pending' })]);
check('13: the box for advances never shows a total that leaves a hidden balance out', R.heldLine({ parties: [{ advance: 10 }, { advance: null }] }, null, money) === 'Balance hidden for you' && R.heldLine({ parties: [{ advance: 10.1 }, { advance: 0.2 }] }, null, money) === '$10.30 in advances' && R.heldLine(null, 'x', money) === 'Could not be read' && R.heldLine(null, null, money) === 'Loading…');

console.log(' Part 2 — the screen (source checks)');
var act = S.slice(S.indexOf('function billAction(key, b) {'), S.indexOf('function actionButton('));
var does = { resolve: /closePanels\(\); setRowAsk\(\{ kind: 'resolve', bill: b, text: '' \}\)/, validate: /openValidationFor\(b\)/, pay: /setPaying\(pp\); findLines\(pp, '', ''\)/, pay_nt: /payNtGroup\(\[b\]/, edit: /closePanels\(\); setEditing\(Object\.assign\(\{\}, b\)\)/, duplicate: /setEditing\(\{ vendor_name: b\.vendor_name, bill_number: '', bill_date: TODAY/, dispute: /setDisputing\(\{ bill: b \}\)/, reopen: /kind: 'reopen', bill: b/, undo_pay: /kind: 'undo_pay', bill: b, text: '', payment: null/, history: /openHistory\(b\)/, void: /kind: 'void_bill', bill: b/ };
var off = Object.keys(does).filter(function (k) { var i = act.indexOf("key === '" + k + "')"); if (i < 0) { return true; } var j = act.indexOf("key === '", i + 5); return !does[k].test(act.slice(i, j < 0 ? act.length : j)); });
check('14: each button still does what it did', off.length === 0 && /label: 'Delete'[^\n]*closePanels\(\); setRowAsk\(\{ kind: 'delete', bill: b, text: '' \}\)/.test(act), off);
check('15: the line shows one main button and View; the bar shows every other one', /\{main && actionButton\(main, b, tableStyles\.rowMain, true\)\}/.test(S) && /bar\.left\.map\(function \(k\) \{ return actionButton\(k, b, tableStyles\.control\); \}\)/.test(S) && /<div className=\{tableStyles\.apart\}>\{bar\.right\.map\(function \(k\) \{ return actionButton\(k, b, tableStyles\.danger\); \}\)\}<\/div>/.test(S));
check('16: which buttons: the person’s right, the NexTrade rule and the payments, as before', S.indexOf("billActions(b, { canManage: canManage, payNt: b.nextrade_bill === true && payableIds([b]).length > 0, hasPayment: paysOf(b.id).some(function (p0) { return !p0.voided; }), canWrite: chatsAreReady() && ") > 0); // v55.83-AKR: + a message about it, which is no right on the bill
check('17: the row keeps the mark other screens scroll to, and opening a bill from another screen is as it was', S.indexOf("<tr id={'bill-row-' + b.id}") > 0 && S.indexOf("document.getElementById('bill-row-' + f.id)") > 0 && S.indexOf('setExpanded(f.id)') > 0 && S.indexOf('if (needsV) { openValidationFor(b); }') > 0);
['owe', 'funds'].forEach(function (k) { check('18: the box "' + k + '" keeps its part loaded while it is folded', new RegExp('id="nt-bills-box-' + k + '" hidden=\\{box !== \'' + k + '\'').test(S)); });
check('19: "Pay" for a partner and the fund link from the P&L open the box they land in', /window\.addEventListener\('hub-pay-party', onAdvance\); window\.addEventListener\(NEXTRADE_PAY_OPENING_EVENT, onFunds\);/.test(S) && /if \(props\.fundsTarget && props\.fundsTarget\.n\) \{ onFunds\(\); \}/.test(S) && /setBox\('funds'\)/.test(S) && /openTarget=\{props\.fundsTarget \|\| null\}/.test(S));
check('20: a filter that is folded is still counted on its button', /'Filters' \+ \(filtersOn \? ' \(' \+ filtersOn \+ ' on\)' : ''\)/.test(S) && /filtersOn = \[typeF, dirF, priceF, valF\]\.filter\(Boolean\)\.length/.test(S), (S.match(/filtersOn = [^\n]*/) || [])[0]);
check('21: a folded part is really hidden', /\.drawer\[hidden\][^{]*\{ display: none/.test(C), (C.match(/[^\n]*\[hidden\][^\n]*/) || [])[0]);
var cols = Number((S.match(/BILL_COLUMN_COUNT = (\d+)/) || [])[1]); var row = S.slice(S.indexOf('<tr id={\'bill-row-\''), S.indexOf('</tr>', S.indexOf('<tr id={\'bill-row-\'')));
var head = S.slice(S.indexOf("{th([['Vendor', 'vendor']])}"), S.indexOf('</thead>', S.indexOf("{th([['Vendor', 'vendor']])}")));
check('22: the headings, the bill line and the group lines have the same ' + cols + ' columns', cols === 9 && (row.match(/<td[ >]/g) || []).length === cols && (head.match(/\{th\(\[/g) || []).length + (head.match(/<th /g) || []).length === cols, [cols, (row.match(/<td[ >]/g) || []).length, (head.match(/\{th\(\[/g) || []).length + (head.match(/<th /g) || []).length]);
check('23: the typing fields under a bill are white with dark text (they were black on this screen)', /var inp = '[^']*\btext-slate-900\b[^']*\bnt-light\b[^']*';/.test(S) && !/var inp = '[^']*bg-white/.test(S) && /input\.nt-light, select\.nt-light, textarea\.nt-light \{\n  background: #ffffff !important;\n  color: #0f172a !important;/.test(read('src/app/globals.css')));

console.log('\nBills, one line per bill: ' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
