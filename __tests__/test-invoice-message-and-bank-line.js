// The invoice on the window: a message about it, and the bank line behind each payment. Max, 30 Dec 2026:
//   "I should also be able to send a message. There should be a send a message for this invoice that will link that invoice to the message."
//   "I need to be able to click on any of these payments, and it would take me to the transaction page, show me which payment was matched."
// 1. the message and its door  2. the words of a payment, and how one bank line was divided  3. the REAL Accounting, Invoices and Bank Review
// screens worked end to end: open the invoice, press a payment, see its line, go back to the same window  4. who gets no link.
// In-memory records, no network; every name, number and amount is made up.   node __tests__/test-invoice-message-and-bank-line.js
var fs = require('fs'); var path = require('path'); var Module = require('module'); var ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'node_modules/sucrase/register')); require.extensions['.css'] = function (m) { m.exports = {}; };
var React = require('react'); global.React = React; var html = require('react-dom/server').renderToStaticMarkup;
var mount = require('./helpers/mini-react.js').mount; var FakeDb = require('./fake-supabase.js').FakeDb;
var pass = 0; var fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function rd(f) { return fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'); }
var U = function (n) { return '00000000-0000-4000-8000-' + ('000000000000' + n).slice(-12); };

// the page around the screens
var heard = {}; var store = {}; var said = [];
global.localStorage = { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } };
global.CustomEvent = function (type, o) { this.type = type; this.detail = o && o.detail; };
global.window = { scrollY: 0, innerWidth: 1280, localStorage: global.localStorage, scrollTo: function () {}, addEventListener: function (t, f) { (heard[t] = heard[t] || []).push(f); },
  removeEventListener: function (t, f) { heard[t] = (heard[t] || []).filter(function (x) { return x !== f; }); }, dispatchEvent: function (e) { (heard[e.type] || []).slice().forEach(function (f) { f(e); }); } };
global.fetch = function () { return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ value: null }); } }); };

var CH = require('../src/lib/chats'); var IM = require('../src/lib/invoice-message'); var CR = require('../src/lib/chat-reply'); var BL = require('../src/lib/bank-line-division');
var USW = require('../src/lib/business-of').US_WAVE_BUSINESS_ID;

console.log('1. A message about the invoice');
var ID = U(1); var INV = { id: ID, invoice_number: 'DEMO 7001', total_amount: 27400, release_number: '1002-9201' };
var m = IM.invoiceMessage({ invoice: INV, customer: 'Sample Buyer Ltd' });
check('the invoice and the customer are the subject; the words end with the door; it is kept apart from any other new conversation', m.subject === 'Invoice DEMO 7001 · Sample Buyer Ltd' && m.slot === 'invoice:' + ID
  && m.text === 'Please advise on this matter.\n\nInvoice DEMO 7001 · Sample Buyer Ltd\n\nOpen the invoice: https://hub.ktcus.com/?inv=' + ID, m);
check('no amount goes with it: whoever may not see invoices learns the number only', !/27,?400|\$/.test(m.text + m.subject));
check('without a number, without a customer, and a number that starts with the word itself', IM.invoiceMessage({ invoice: { id: ID }, customer: '—' }).subject === 'Invoice without a number' && IM.invoiceMessage({ invoice: { id: ID, invoice_number: 'Invoice 9' } }).subject === 'Invoice 9');
check('the link is a door, in capitals too', JSON.stringify(CH.linkParts('Look\nOpen the invoice: https://hub.ktcus.com/?inv=' + ID.toUpperCase())) === JSON.stringify([{ text: 'Look\n' }, { invoice: ID }]));
check('another site, something behind it, or not an invoice id: only words', ['https://hub.ktcus.com.evil.test/?inv=' + ID, 'https://evil.test/?inv=' + ID, 'https://hub.ktcus.com/?inv=' + ID + 'a', 'https://hub.ktcus.com/?inv=' + ID + '&x=1', 'https://hub.ktcus.com/?inv=12'].every(function (s) { return CH.linkParts(s).every(function (p) { return p.text !== undefined; }); }));
check('orders, bills, agreements and meetings are doors as before', CH.linkParts(CH.orderLinkLine(9301))[0].order === '9301' && CH.linkParts(CH.billLinkLine(ID))[0].bill === ID && CH.linkParts(CH.agreementLinkLine(ID))[0].agreement === ID && CH.linkParts(CH.meetLinkLine(ID))[0].meeting === ID);
check('a phone gets the invoice without the name of the customer', CH.phoneSubject(m.subject) === 'Invoice DEMO 7001');
check('also for a number typed as INVOICE 9001: the word stands once, the name of the customer never reaches a phone', ['INVOICE 9001', 'invoice 9001', 'Invoice 9001'].every(function (n) { return CH.phoneSubject(IM.invoiceMessage({ invoice: { id: ID, invoice_number: n }, customer: 'Example Buyer' }).subject) === 'Invoice 9001'; }));
check('a quote of it does not show the long address', CR.quoteWords(m.text).indexOf('http') === -1 && CR.quoteWords(CH.invoiceLinkLine(ID)) === 'Invoice');
var HC = require('../src/components/HubChats.jsx');
var door = html(React.createElement(HC.LineWords, { text: m.text, onInvoice: function () {} })); var none = html(React.createElement(HC.LineWords, { text: m.text, onInvoice: null }));
check('in the conversation it is one button that opens the invoice', /data-hub-chats="open-invoice"/.test(door) && door.indexOf('/?inv=' + ID) > 0 && /Open the invoice/.test(door), door);
check('a person who may not open invoices reads that in words, and gets no door', none.indexOf('data-hub-chats="no-invoice"') > 0 && none.indexOf('?inv=') === -1 && /You do not have access to invoices/.test(none), none);
var page = rd('src/app/page.jsx'); var chats = rd('src/components/HubChats.jsx');
check('the door opens the invoice alone, over the conversation, only for whoever has the Invoices screen', /onInvoice=\{accountingScreenVisible\('invoices', \{[^}]*\}\) \? setInvoiceOver : null\}/.test(page) && (chats.match(/onInvoice=\{(onInvoice|onInvoice \|\| null|lookUp\(onInvoice \|\| null\))\}/g) || []).length >= 3);

console.log('2. Where a payment came from, and how a bank line was divided');
var src = function (p) { var r = BL.paymentSource(p); return r.words + (r.line ? ' [' + r.line + ']' : ''); };
check('plain words for every kind', src({ source: 'plaid_match', bank_transaction_id: 't1' }) === 'Matched to a bank line [t1]' && src({ source: 'cash', bank_transaction_id: null }) === 'Cash on Hand' && src({ source: 'customer_credit', bank_transaction_id: 't2' }) === 'From a credit of the customer [t2]'
  && src({ source: '' }) === 'Typed by hand, no bank line' && src({ source: 'wave_import' }) === 'wave import, no bank line' && src({ source: 'plaid_match', bank_transaction_id: 't1', voided: true }) === 'Taken back, it does not count');
var F = { line: { id: 't1', amount: -8000, direction: 'in' }, pays: [{ id: 'p2', accounting_invoice_id: 'i2', amount: 1500 }, { id: 'p1', accounting_invoice_id: 'i1', amount: 5500 }, { id: 'p9', accounting_invoice_id: 'i1', amount: 700, voided: true }],
  invoices: [{ id: 'i1', invoice_number: 'DEMO 7001', accounting_customer_id: 'c1' }], customers: [{ id: 'c1', company_name: 'Sample Buyer Ltd' }], payId: 'p1' };
var d = BL.lineDivision(F);
check('one line on two invoices: the whole line, the pressed payment first, the other one, and what is left', d.wholeCents === 800000 && d.moneyIn === true && d.rows.map(function (r) { return r.what + '|' + r.who + '|' + r.cents + '|' + r.here; }).join() === 'Invoice DEMO 7001|Sample Buyer Ltd|550000|true,An invoice that is not in your list||150000|false' && d.restCents === 100000 && d.several, d);
var d2 = BL.lineDivision(Object.assign({}, F, { alloc: { split: 400 }, parked: [{ id: 'u', amount: 250, accounting_customer_id: null }], credits: [{ id: 'k', amount: 350, accounting_customer_id: 'c1' }] }));
check('category, credit and parked money are parts too; every part and the rest make the whole line', d2.restCents === 0 && d2.rows.reduce(function (n, r) { return n + r.cents; }, 0) === 800000 && d2.rows.length === 5, d2);
var d3 = BL.lineDivision(Object.assign({}, F, { payId: 'gone' })); check('a payment that is not on the line any more is not claimed', d3.here === null && d3.rows.every(function (r) { return !r.here; }));
check('more given out than the line holds is said, not hidden', BL.lineDivision({ line: { amount: -10 }, pays: [{ id: 'a', amount: 12.5 }] }).restCents === -250);
var Box = require('../src/components/BankLineDivision.jsx').default;
var masked = html(React.createElement(Box, Object.assign({}, F, { from: { invoice: 'DEMO 7001', paymentId: 'p1' }, seeAmounts: false })));
check('without "Bank: See Amounts" only the payment of the own invoice shows a figure', masked.indexOf('$5,500.00') > 0 && masked.indexOf('8,000') === -1 && masked.indexOf('1,500') === -1 && masked.indexOf('1,000') === -1, masked);
check('money that LEFT the account behind a customer payment is called out', /left the account/.test(html(React.createElement(Box, Object.assign({}, F, { line: { id: 't1', amount: 8000, direction: 'out' }, from: { paymentId: 'p1' } })))) && !/left the account/.test(html(React.createElement(Box, Object.assign({}, F, { from: { paymentId: 'p1' } })))));

console.log('3. The real screens: invoice → payment → bank line → back');
var I1 = U(1), I2 = U(2);
function world() {
  var db = new FakeDb({}); var t = db.t;
  var inv = function (id, no, total) { return { id: id, invoice_number: no, invoice_date: '2026-10-01', due_date: '2026-10-31', accounting_customer_id: 'c1', total_amount: total, wave_imported_paid: 0, approval_status: 'approved', record_status: 'active', source: 'hub', currency: 'USD', wave_business_id: USW, created_at: '2026-10-01T10:00:00Z' }; };
  t.hub_invoice_register_32 = [inv(I1, 'DEMO 7001', 9000), inv(I2, 'DEMO 7002', 1500)]; t.accounting_invoices = t.hub_invoice_register_32;
  t.accounting_customers = [{ id: 'c1', company_name: 'Sample Buyer Ltd', wave_business_id: USW }];
  t.accounting_invoice_items = [{ id: 'l1', invoice_id: I1, sort_order: 1, description: 'PVC SHEETS', quantity: 1, unit_price: 9000, line_total: 9000 }];
  var line = function (id, amount, day, x) { return Object.assign({ id: id, amount: amount, amount_abs: Math.abs(amount), direction: amount < 0 ? 'in' : 'out', posted_date: day, name: 'SAMPLE WIRE ' + id, account_id: 'acc1', wave_business_id: USW, review_status: 'unreviewed', iso_currency: 'USD' }, x); };
  // T-OLD is behind 6,000 newer lines: the screen reads the newest 6,000 only
  t.bank_transactions = [line('T-A', -8000, '2026-10-05', { review_status: 'approved' }), line('T-OLD', -2000, '2025-01-05'), line('T-HID', -300, '2026-10-07', { wave_business_id: 'another-company' })];
  for (var i = 0; i < 6050; i++) { t.bank_transactions.push(line('F' + i, 5 + i, '2026-11-01', { account_id: 'acc2' })); }
  var pay = function (id, invId, amount, tx, x) { return Object.assign({ id: id, accounting_invoice_id: invId, amount: amount, bank_transaction_id: tx, source: 'plaid_match', sync_status: 'pending_wave_sync', payment_date: '2026-10-05', voided: false }, x); };
  t.accounting_invoice_payments = [pay('p1', I1, 5500, 'T-A'), pay('p2', I2, 1500, 'T-A'), pay('p3', I1, 2000, 'T-OLD', { payment_date: '2026-10-06' }), pay('p4', I1, 100, null, { source: 'cash', payment_date: '2026-10-08' }), pay('p5', I1, 300, 'T-HID', { payment_date: '2026-10-07' })];
  t.payment_matches = [{ id: 'm1', bank_transaction_id: 'T-A', invoice_id: I1, matched_amount: 5500 }, { id: 'm2', bank_transaction_id: 'T-A', invoice_id: I2, matched_amount: 1500 }];
  t.plaid_accounts = [{ id: 'a1', plaid_account_id: 'acc1', name: 'Sample Checking', mask: '0001' }];
  t.wave_business_registry = [{ wave_business_id: USW, label: 'Sample books', is_production: true, writes_enabled: true }];
  db.rpc = function () { return Promise.resolve({ data: null, error: null }); }; db.auth = { getSession: function () { return Promise.resolve({ data: { session: null } }); } };
  return db;
}
store.ktc_active_wave_business = USW; // the company chosen on top
var db = world(); var writes = []; var screens = {};
function standIn(name) { var f = function (p) { screens[name] = p; return null; }; Object.defineProperty(f, 'name', { value: name }); return f; }
var REAL = { './AccountingInvoicesTab': 1, './BankReviewTab': 1, './NewScreenSwitch': 1 }; // 30 Dec 2026: Invoices is mounted through the super admin's old / new switch
var load = Module._load;
Module._load = function (n, parent) {
  var from = String((parent && parent.filename) || '');
  if (/(^|\/)supabase$/.test(n)) { var w = function (table) { writes.push(table); return Promise.resolve({ data: null, error: null }); };
    return { supabase: { from: function (t) { return db.from(t); }, rpc: function () { return db.rpc(); }, auth: db.auth }, dbInsert: w, dbUpdate: w, dbDelete: w, logActivity: function () {} }; }
  if (/hub-fetch$/.test(n)) { var ans = { hubFetch: function () { return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ ok: false, error: 'nothing in this test' }); } }); } }; ans.authHeaders = ans.hubHeaders = function () { return Promise.resolve({}); }; return ans; }
  if (/AccountingTab\.jsx$/.test(from)) {
    if (/use-bank-visibility$/.test(n)) { return { useBankVisibility: function () { return {}; } }; }
    if (/^\.\/[A-Za-z]/.test(n) && !REAL[n]) { return { __esModule: true, default: standIn(n.slice(2)), fetchHistory: function () { return new Promise(function () {}); } }; }
  }
  if (/use-new-screens$/.test(n)) { return { useNewScreens: function () { return false; } }; } // this file follows the OLD Invoices: the super admin who chose "old"
  if (/NewScreenSwitch\.jsx$/.test(from) && /^\.\/(AccountingDashboard|InvoicesProTab|UsaOverviewTab)$/.test(n)) { return { __esModule: true, default: standIn(n.slice(2)) }; } // the old Invoices stays the real one
  if (/(AccountingInvoicesTab|BankReviewTab)\.jsx$/.test(from) && /^\.\/(ProformaLinkBox|ProformaPeek|InvoicePeek|CustomsInvoiceBox|InvoiceHistory|InvoiceSettleBox|CashOnHandPanel|PreloadAskBox|PreloadInvoicePanel|CustomerDoesBox|HubChats|SiloBanner)$/.test(n)) {
    var nothing = standIn(n.slice(2)); return { __esModule: true, default: nothing, proformaLinksApi: function () { return Promise.resolve({}); }, CashInvoiceReceipt: nothing, PreloadAsksStrip: nothing, PreloadOrder: nothing, CustomerShippingOptions: nothing, matchingDrafts: function () { return []; },
      updatePreload: function () {}, sendAsk: function () {}, chatsAreReady: function () { return true; }, openNewMessage: function (f) { said.push(f); return true; } }; }
  return load.apply(this, arguments);
};
var Accounting = require('../src/components/AccountingTab.jsx').default;
var toast = { success: function (w) { said.push('ok ' + w); }, error: function (w) { said.push('no ' + w); } };
function open(extra) { screens = {}; var p = mount(React.createElement(Accounting, Object.assign({ toast: toast, user: null, userProfile: { id: 'u1', role: 'super_admin' }, isSuperAdmin: true, modulePerms: {}, onReload: function () {}, onReturn: null, frameNav: true, deepLink: { sub: 'invoices' } }, extra)));
  p.box.querySelector = function () { return null; }; return p; }
var shown = function (p) { // the words of what is really on the screen: a screen that waits behind Back is in the tree, but hidden
  var out = []; (function walk(l) { l.forEach(function (n) { if (typeof n === 'string') { out.push(n); return; } if (n.props && n.props.style && n.props.style.display === 'none') { return; } walk(n.children); }); })(p.all(function () { return true; }).slice(0, 1)); return out.join(' ').replace(/\s+/g, ' '); };
var mark = function (p, k, v) { return p.all(function (n) { return n.props[k] !== undefined && (v === undefined || n.props[k] === v); }); };
async function look(p, no) { // open the invoice from the list, as a person does
  var row = p.all(function (n) { return n.type === 'div' && p.text(n).indexOf(no) >= 0 && p.all(function (b) { return b.type === 'button' && /^view$/i.test(p.text(b)); }, n).length === 1; }).pop();
  p.press(p.all(function (b) { return b.type === 'button' && /^view$/i.test(p.text(b)); }, row)[0]); await p.settle(20);
}

(async function () {
  var p = open(); await p.settle(60); await look(p, 'DEMO 7001');
  var btn = mark(p, 'data-invoice-message')[0]; check('the window has "Send a message" at the top', !!btn && /Send a message/.test(p.text(btn)));
  if (btn) { p.press(btn); } var sent = said.filter(function (x) { return x && x.slot; })[0];
  check('it opens a new conversation about exactly this invoice; nothing is sent and nothing is written', !!sent && sent.slot === 'invoice:' + I1 && sent.subject === 'Invoice DEMO 7001 · Sample Buyer Ltd' && /\?inv=/.test(sent.text) && writes.length === 0, sent);
  var rows = mark(p, 'data-invoice-payment'); var see = mark(p, 'data-invoice-payment-line');
  check('four payments; the three matched ones can be pressed, the cash one says what it is and has no button', rows.length === 4 && see.length === 3 && rows.filter(function (r) { return r.props['data-invoice-payment'] === 'plain'; }).map(function (r) { return p.text(r); }).join().indexOf('Cash on Hand') > 0 && p.text().indexOf('plaid_match') === -1, rows.map(function (r) { return p.text(r); }));
  rows[0].props.onClick({}); await p.settle(80);
  var box = mark(p, 'data-bank-line-box')[0]; var words = box ? p.text(box) : '';
  check('a press on the payment opens Bank Review on that line, on top: an approved line too', !!box && box.props['data-bank-line-box'] === '1' && /The bank line behind the payment on invoice DEMO 7001/.test(words) && /SAMPLE WIRE T-A/.test(words) && /Sample Checking/.test(words), words || shown(p).slice(0, 300));
  check('the whole amount and how it was divided', /\$5,500\.00 of the \$8,000\.00 on the bank line is this payment/.test(words) && /Invoice DEMO 7002 Sample Buyer Ltd \$1,500\.00/.test(words) && /Not given to anything yet \$1,000\.00/.test(words) && /The whole bank line, money in \$8,000\.00/.test(words), words);
  check('the pressed payment is marked, and only that one', mark(p, 'data-bank-line-here', '1').length === 1 && /DEMO 7001.*The payment you pressed.*\$5,500\.00/.test(p.text(mark(p, 'data-bank-line-here', '1')[0])));
  check('the line itself is open too, with its own panel, and nothing of the invoice window is left on the screen', /Matched/.test(shown(p)) && !/Payment history/.test(shown(p)));
  var backs = p.all(function (n) { return n.type === 'button' && /^← Back to invoice DEMO 7001$/.test(p.text(n)); });
  check('Back names the invoice', backs.length >= 1, p.all(function (n) { return n.type === 'button' && /Back/.test(p.text(n)); }).map(function (n) { return p.text(n); }));
  p.press(backs[0]); await new Promise(function (r) { setTimeout(r, 90); }); await p.settle(20);
  check('Back is the same window on the same invoice', /Payment history/.test(shown(p)) && /View invoice · DEMO 7001/.test(shown(p)) && mark(p, 'data-bank-line-box').length === 0, shown(p).slice(0, 400));

  mark(p, 'data-invoice-payment-line')[1].props.onClick({ stopPropagation: function () {} }); await p.settle(80);
  box = mark(p, 'data-bank-line-box')[0]; words = box ? p.text(box) : '';
  check('another payment right after it opens ITS line, also when that line is older than the 6,000 the screen reads', /SAMPLE WIRE T-OLD/.test(words) && /The whole bank line is this one payment/.test(words), words);
  // while the person is at the bank, somebody takes the match back
  db.t.accounting_invoice_payments.filter(function (x) { return x.id === 'p3'; })[0].voided = true;
  p.press(p.all(function (n) { return n.type === 'button' && /^← Back to invoice DEMO 7001$/.test(p.text(n)); })[0]); await new Promise(function (r) { setTimeout(r, 90); }); await p.settle(80);
  check('back again: a payment that was taken back meanwhile says so, and it cannot be pressed any more', /Taken back, it does not count/.test(shown(p)) && mark(p, 'data-invoice-payment-line').length === 2, shown(p).slice(-900));

  mark(p, 'data-invoice-payment-line')[1].props.onClick({ stopPropagation: function () {} }); await p.settle(80);
  box = mark(p, 'data-bank-line-box')[0]; words = box ? p.text(box) : '';
  check('a line this person cannot see here: it says so in plain words, and shows nothing of it', !!box && box.props['data-bank-line-box'] === 'missing' && /not shown here/.test(words) && words.indexOf('T-HID') === -1 && !/\$/.test(words), words);
  check('nothing was written anywhere', writes.length === 0, writes); p.close();

  console.log('4. Who gets no link');
  var invoicesOnly = { 'accounting.view': true, 'accounting.wavehub.access': true, 'accounting.clickbooks.access': true, 'accounting.view_invoicing': true, 'invoices.view': true, 'Invoices: View': true };
  p = open({ isSuperAdmin: false, userProfile: { id: 'u2', role: 'staff' }, modulePerms: invoicesOnly }); await p.settle(60); await look(p, 'DEMO 7001');
  check('without "Bank: View" the payments are only words: no button, no press', mark(p, 'data-invoice-payment').length === 4 && mark(p, 'data-invoice-payment-line').length === 0 && mark(p, 'data-invoice-payment').every(function (r) { return !r.props.onClick; }) && /Matched to a bank line/.test(shown(p)), shown(p).slice(0, 400)); p.close();
  p = open({ isSuperAdmin: false, userProfile: { id: 'u3', role: 'staff' }, modulePerms: Object.assign({ 'bank.view': true }, invoicesOnly) }); await p.settle(60); await look(p, 'DEMO 7001');
  check('with it, the button is there', mark(p, 'data-invoice-payment-line').length === 2); p.close();
  // the ordinary visits stay as they were
  p = open({ deepLink: { sub: 'review', txnId: 'T-A' } }); await p.settle(80);
  check('Bank Review opened from the Bank tab is as before: the line is open, without the box', mark(p, 'data-bank-line-box').length === 0 && /Matched/.test(shown(p)) && said.indexOf('ok Opened the transaction for matching.') >= 0); p.close();
  var inv = rd('src/components/AccountingInvoicesTab.jsx'); var print = inv.slice(inv.indexOf('function printDoc'), inv.indexOf('function printDoc') + 9000);
  check('nothing of this is printed or in the PDF', !/bank-line|paymentSource|Send a message|data-invoice-payment/.test(print + rd('src/lib/invoice-pdf.js')));
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log('  ✗ STOPPED ' + (e && e.stack)); process.exit(1); });
