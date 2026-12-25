// "OPEN BILL" OPENS THAT BILL (Max, 25 Dec 2026: "when i click on the bill it just takes me to the generic billing page..instead of the exact
// bill that is in question"). Accounting kept a list of the screens that may open Bills on a bill. The order page got its "Open bill" buttons on
// 25 Dec and was not on that list, nor was the new Profitability: Bills opened without the bill. There is no list any more.
// Part 1 WORKS the real Accounting screen: every screen it gives an "open this bill" is pressed, and what reaches Bills is read.
// Part 2: the one line above the bill. Part 3: how Bills uses it. The clicks in a real browser, computer and phone:
//   PLAYWRIGHT_MODULE_PATH=... node scripts/test-open-exact-bill-ui.cjs
// OPEN_BILL_REPO = another copy of the Hub (the version before the fix: checks 1, 2 and 3 fail there). Every name and number is invented.
var path = require('path'); var fs = require('fs'); var Module = require('module');
var here = path.join(__dirname, '..'); var root = path.resolve(process.env.OPEN_BILL_REPO || here);
require(path.join(here, 'node_modules/sucrase/register'));
global.React = require('react');
var mount = require('./helpers/mini-react.js').mount;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
function same(label, a, b) { check(label, JSON.stringify(a) === JSON.stringify(b), a); }
function read(f) { return fs.readFileSync(path.join(root, f), 'utf8').split('\r\n').join('\n'); }

console.log('Part 1: the real Accounting screen');
var heard = {}; // the jumps other screens ask for (window events)
global.window = { scrollY: 640, scrollTo: function () {}, addEventListener: function (t, f) { heard[t] = f; }, removeEventListener: function (t, f) { if (heard[t] === f) { delete heard[t]; } }, dispatchEvent: function () {} };
global.CustomEvent = function (type, o) { this.type = type; this.detail = o && o.detail; };
var screens = {}; // name → what Accounting gave that screen the last time it was drawn
function standIn(name) { var f = function (p) { screens[name] = p; return null; }; Object.defineProperty(f, 'name', { value: name }); return f; }
var origLoad = Module._load;
Module._load = function (request, parent) {
  if (parent && /AccountingTab\.jsx$/.test(String(parent.filename || ''))) {
    if (/^\.\/[A-Za-z]/.test(request)) { return { __esModule: true, default: standIn(request.slice(2)), fetchHistory: function () { return new Promise(function () {}); } }; }
    if (/use-bank-visibility$/.test(request)) { return { useBankVisibility: function () { return {}; } }; }
  }
  return origLoad.apply(this, arguments);
};
var Accounting; try { Accounting = require(path.join(root, 'src/components/AccountingTab.jsx')).default; } finally { Module._load = origLoad; }
function open(extra) { screens = {}; return mount(React.createElement(Accounting, Object.assign({ toast: {}, user: null, userProfile: { id: 'u1', role: 'super_admin' }, isSuperAdmin: true, modulePerms: {}, onReturn: null, frameNav: true }, extra))); }
// press "open this bill" on a screen, then draw again; only the screens drawn now are in the list
async function press(page, screen, args) { var give = screens[screen]; screens = {}; give.onOpenBill.apply(null, args); await page.settle(3); return screens.BillsTab || null; }
var DOORS = [['orders', 'OrderMonitorTab'], ['waiting', 'WaitingTab'], ['profitability', 'ProfitabilityTab'], ['profitability_cash_flow', 'ProfitabilityCashFlowTab'], ['profitability_merged', 'ProfitabilityMergedTab'], ['wires', 'WiresTab'], ['rtm_wires', 'CompanyBooksTab']];

(async function () {
  var reached = {}, labels = {}, page, bills;
  for (var i = 0; i < DOORS.length; i++) {
    page = open({ deepLink: { sub: DOORS[i][0] } });
    bills = await press(page, DOORS[i][1], [{ id: 'bill-1', bill_number: 'OX-1', title: 'Sample vendor' }]);
    reached[DOORS[i][0]] = bills && bills.openBillTarget ? bills.openBillTarget.id : null; labels[DOORS[i][0]] = bills && bills.openedFromLabel;
    page.close();
  }
  same('1: every screen that opens a bill gets Bills on that bill (before: orders and both Profitability screens got the general page)', reached,
    { orders: 'bill-1', waiting: 'bill-1', profitability: 'bill-1', profitability_cash_flow: 'bill-1', profitability_merged: 'bill-1', wires: 'bill-1', rtm_wires: 'bill-1' });
  var AT = read('src/components/AccountingTab.jsx');
  var given = (AT.match(/onOpenBill=\{/g) || []).length;
  same('1b: these are all of them: a new screen with this button belongs in the list above', given, DOORS.length);

  page = open({ deepLink: { sub: 'orders' } });
  bills = await press(page, 'OrderMonitorTab', [{ id: 'bill-1', bill_number: 'OX-1', title: 'Sample vendor', from: 'order 1002-9101', note: 'Press Edit.' }]);
  same('2: from an order: Bills knows the bill, what to do on it and which order it came from; the Back button names that order',
    [bills.openBillTarget && bills.openBillTarget.bill_number, bills.openBillTarget && bills.openBillTarget.note, bills.openedFromLabel, !!page.button(/^← Back to\s+order 1002-9101$/)], ['OX-1', 'Press Edit.', 'order 1002-9101', true]);
  var first = bills.openBillTarget && bills.openBillTarget.n;
  if (page.button(/^← Back to /)) { page.press(page.button(/^← Back to /)); }
  check('2b: Back is the order again, and Bills is gone', !!screens.OrderMonitorTab && !page.button(/^← Back to /), page.text());
  await new Promise(function (r) { setTimeout(r, 5); });
  bills = await press(page, 'OrderMonitorTab', [{ id: 'bill-1', bill_number: 'OX-1' }]);
  check('3: the same bill pressed again opens again (it is a new press)', bills.openBillTarget && bills.openBillTarget.id === 'bill-1' && bills.openBillTarget.n !== first, bills.openBillTarget);
  page.press(page.button(/^← Back to /)); bills = await press(page, 'OrderMonitorTab', [{ id: 'bill-2', bill_number: 'OX-2' }]);
  same('3b: and another bill is that other bill', bills.openBillTarget && bills.openBillTarget.id, 'bill-2');
  page.close();

  // a jump to Bills that is NOT about one bill never opens the bill of an earlier press
  page = open({ deepLink: { sub: 'waiting' } }); screens.WaitingTab.onGo('bills'); await page.settle(3);
  same('4: "Bills" from a list is the whole list', screens.BillsTab.openBillTarget, null); page.close();
  page = open({ deepLink: { sub: 'bills', bill: { id: 'bill-1', bill_number: 'OX-1' } }, onReturn: function () {}, returnLabel: 'your work feed' });
  same('5: from the work feed: the bill, and one Back button, to the feed', [screens.BillsTab.openBillTarget.id, screens.BillsTab.openedFromLabel, page.all(function (n) { return n.type === 'button' && /← Back to/.test(page.text(n)); }).length], ['bill-1', 'your work feed', 1]); page.close();
  // no access to the books that hold Bills: a sentence with the bill, never another screen without a word
  page = open({ isSuperAdmin: false, userProfile: { id: 'u2', role: 'viewer' }, modulePerms: { 'accounting.wavehub.access': true }, deepLink: { sub: 'bills', bill: { id: 'bill-1', bill_number: 'OX-1', fromLink: true } } });
  var why = 'Bill OX-1 cannot be shown: you do not have access to Bills.';
  check('6: a person without the books that hold Bills reads why the bill does not open', page.text().indexOf(why) >= 0 && !screens.BillsTab, page.text()); page.close();
  page = open({ isSuperAdmin: false, userProfile: { id: 'u3', role: 'viewer' }, modulePerms: {}, deepLink: { sub: 'bills', bill: { id: 'bill-1', bill_number: 'OX-1', fromLink: true } } });
  check('6b: also a person without Accounting at all', page.text().indexOf(why) === 0 && page.text().indexOf('Accounting is locked for your account.') > 0, page.text()); page.close();

  page = open({ permsReady: false, isSuperAdmin: false, userProfile: { id: 'u3', role: 'viewer' }, modulePerms: {}, deepLink: { sub: 'bills', bill: { id: 'bill-1', bill_number: 'OX-1', fromLink: true } } });
  same('6c: while the switches of this person are still being read: opening, not "no access"', page.text(), 'Bill OX-1 is opening…'); page.close();
  // the bill is paid through Wires: Back is that bill, then the screen it was opened from
  page = open({ deepLink: { sub: 'orders' } }); bills = await press(page, 'OrderMonitorTab', [{ id: 'bill-1', bill_number: 'OX-1', from: 'order 1002-9101' }]);
  var asked = bills.wholeListAsk, number = bills.openBillTarget.n;
  async function pay() { heard['hub-open-nextrade-wire']({ detail: { bill_ids: ['bill-1'] } }); await page.settle(3); }
  await pay(); check('6d: in Wires the bill and the order stay loaded behind it', !!screens.WiresTab && screens.BillsTab.active === false && !!screens.OrderMonitorTab);
  page.press(page.button(/^← Back to/)); await page.settle(3);
  same('6e: Back: the same press of the same bill, and its own way back', [screens.BillsTab.active, screens.BillsTab.openBillTarget && screens.BillsTab.openBillTarget.n === number, screens.BillsTab.wholeListAsk === asked, screens.BillsTab.openedFromLabel, !!page.button(/^← Back to\s+order 1002-9101$/)], [true, true, true, 'order 1002-9101', true]);
  await pay(); heard['hub-open-warehouse-check']({ detail: { wire_id: 'w1' } }); await page.settle(3);
  same('6f: from Wires, a jump to Bills that is not about one bill asks for the whole list', [screens.BillsTab.openBillTarget, screens.BillsTab.wholeListAsk > asked], [null, true]); page.close();

  // the menu while Bills is already on the screen: the order is left for good, a visit to Wires does not bring it back
  page = open({ deepLink: { sub: 'orders' }, frameNav: false }); bills = await press(page, 'OrderMonitorTab', [{ id: 'bill-1', bill_number: 'OX-1', from: 'order 1002-9101' }]);
  page.press(page.button('💸 Bills')); await page.settle(3);
  var gone = !page.button(/^← Back to/); await pay(); page.press(page.button(/^← Back to/)); await page.settle(3);
  same('6g: Bills from the menu, then Wires and Back: no way back to an order that was left', [gone, screens.BillsTab.active, screens.BillsTab.openBillTarget, !!page.button(/^← Back to/)], [true, true, null, false]); page.close();

  console.log('Part 2: the line above the bill');
  var O = require(path.join(root, 'src/lib/one-bill.js'));
  var T = { id: 'bill-1', bill_number: 'OX-1', title: 'Sample vendor · bill OX-1' };
  same('7: the bill is there', O.oneBillLine(T, { bill: { bill_number: 'OX-1', record_status: 'active' }, read: true, from: 'order 1002-9101' }), { tone: 'plain', text: 'Bill OX-1, opened from order 1002-9101. Only this bill is shown.' });
  same('8: deleted, or not for this person', O.oneBillLine(T, { bill: null, read: true }), { tone: 'bad', text: 'Bill OX-1 cannot be shown. It was deleted, or you do not have access to it.' });
  same('9: void', O.oneBillLine(T, { bill: { bill_number: 'OX-1', record_status: 'void' }, read: true }), { tone: 'bad', text: 'Bill OX-1 is void. It is kept for the record only.' });
  same('10: still reading; reading failed', [O.oneBillLine(T, { read: false }).text, O.oneBillLine(T, { read: false, failed: true }).text], ['Bill OX-1 is opening…', 'Bill OX-1 is not open yet. Press “Try again”.']);
  same('11: a bill without a number is called by its vendor, also when the title of the list says so', [O.billName({ title: 'Sample vendor · bill —' }), O.billName({ title: 'Sample vendor' }), O.billName({}), O.billName(null), O.billName({ title: 'Bill without number' }), O.billName({ title: 'Bill' }), O.billName({ title: 'Sample vendor / No bill number / 1002-9101' })], ['The bill of Sample vendor', 'The bill of Sample vendor', 'This bill', 'This bill', 'This bill', 'This bill', 'The bill of Sample vendor']);
  same('12: a link carries no number: the line takes it from the bill', O.oneBillLine({ id: 'bill-1', bill_number: '', title: '' }, { bill: { bill_number: 'OX-1', record_status: 'active' }, read: true, from: 'a link from the warehouse' }).text, 'Bill OX-1, opened from a link from the warehouse. Only this bill is shown.');

  console.log('Part 3: Bills shows that bill alone');
  var BT = read('src/components/BillsTab.jsx');
  check('13: the list is that one bill, found by its id: no search, filter, group or section decides', BT.indexOf('if (oneBill) { return oneRow ? [billRow(oneRow)] : []; }') > 0 && BT.indexOf('return x.id === oneBill.id;') > 0);
  check('14: the general page (balances, tabs, search, boxes, list line) is not around it, also while the bills are still being read', BT.indexOf('{!oneBill && <>\n    <header className={tableStyles.header}>') > 0 && BT.indexOf('{(!oneBill || box) && <div className={tableStyles.boxes}') > 0
    && BT.indexOf("{panel !== 'weightcheck' && !oneBill && <div className={tableStyles.listLine}>") > 0 && BT.indexOf("{panel !== 'weightcheck' && (!oneBill || oneRow) && <BillsTableViewport") > 0 && BT.indexOf('useState(props.openBillTarget && props.openBillTarget.id ? props.openBillTarget : null)') > 0);
  // two things may not carry one name in this screen: the later one silently wins (the list being read was taken for a document being read)
  var top = BT.slice(BT.indexOf('export default function BillsTab')).split('\n').filter(function (l) { return /^  (var|const|let) /.test(l); }).join('\n'), names = {};
  top.replace(/(?:var|const|let|;)\s+(?:\[\s*(\w+)\s*,\s*(\w+)\s*\]|(\w+))\s*=/g, function (all, a, b, c) { [a, b, c].forEach(function (n) { if (n) { names[n] = (names[n] || 0) + 1; } }); return all; });
  same('14a: no name is declared twice in Bills', [names.reading, names.setReading, names.listReading, Object.keys(names).filter(function (n) { return names[n] > 1; })], [1, 1, 1, []]);
  check('14d: another bill closes a tool, a box or the full screen left open; the menu brings the whole list also when the bill was hidden behind Wires', BT.indexOf("xlSeen.current = xlN; setPanel(null); setBox(''); setMaxed(false); setOneBill(props.openBillTarget); }, [xlN]);") > 0 && BT.indexOf('askSeen.current = props.wholeListAsk; setOneBill(null); }, [props.wholeListAsk]);') > 0);
  var PT = read('src/components/ProfitabilityTab.jsx');
  check('14b: Profitability: the pop-up of one bill opens that bill (it said "Go to Bills" and went to the general page)', PT.indexOf("goBillsLabel={props.onOpenBill && billPeek.row.bill_id ? 'Open this bill' : ''}") > 0 && PT.indexOf("props.onOpenBill({ id: r.bill_id, bill_number: r.bill_number || '', title: r.vendor || '' });") > 0);
  check('14c: a jump inside Bills to another bill leaves the one-bill screen first', /function showBillInList\(f\) \{\s*closePanels\(\);[^\n]*setOneBill\(null\); setListView\('all'\);/.test(BT));
  var OC = read('src/components/OrderBillsAndCosts.jsx');
  check('15: every bill button of the order goes through one place, with the order and the next step', (OC.match(/onOpenBill\(\{/g) || []).length === 1 && OC.indexOf("from: 'order ' + (order.release_number || order.id)") > 0 && OC.indexOf("openBill(step.bill, step.how, step.card ? undefined : 'bill_validate')") > 0);
  console.log('\n' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack); process.exit(1); });
