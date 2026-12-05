// 5 Dec 2026 (Max): "I should be able to open invoices by selecting any of these overdue ARs or paid in period" — every row in a
// dashboard card's list opens that invoice (the same InvoicePeek pop-up the Customers overview and Books use).
var fs = require('fs'); var path = require('path');
var src = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'AccountingDashboard.jsx'), 'utf8');
var tab = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'AccountingTab.jsx'), 'utf8');
var pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; } else { fail++; console.log('FAIL: ' + m); } }
ok(/import InvoicePeek from '\.\/InvoicePeek'/.test(src), 'imports InvoicePeek');
ok(/var \[peekId, setPeekId\] = useState\(null\)/.test(src), 'has peekId state');
ok(/onClick=\{t\.id \? function \(\) \{ setPeekId\(t\.id\); \}/.test(src), 'each drill row opens its invoice');
ok(/title=\{t\.id \? 'Open this invoice'/.test(src), 'row says it opens the invoice');
ok(/\{peekId && <InvoicePeek invoiceId=\{peekId\}/.test(src), 'renders the pop-up');
ok(/nt-open-invoice-edit/.test(src) && /props\.onGoInvoices/.test(src), 'Edit goes to the Invoices screen with that invoice');
ok(/onGoInvoices=\{function \(\) \{ goFrom\('invoices'\); \}\}/.test(tab), 'AccountingTab passes onGoInvoices');
// every card's rows carry the invoice id
var paidAgg = /paidAgg\[iid\] = \{ id: iid,/.test(src); ok(paidAgg, 'Paid in period rows carry the invoice id');
ok(/creditRows\.push\(\{ id: i\.id,/.test(src), 'Customer credit rows carry the invoice id');
console.log('dashboard-open-invoice: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }
