// 25 Dec 2026 — what is paid on an invoice comes from the live payments, never from the stored figure. Numbers are made up.
var path = require('path'); var fs = require('fs'); var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }
var L = require(path.join(root, 'src/lib/invoice-paid-live.js'));
var by = L.livePaidCents([{ id: 1, accounting_invoice_id: 'a', amount: '60.10' }, { id: 2, accounting_invoice_id: 'a', amount: 39.9 }, { id: 2, accounting_invoice_id: 'a', amount: 39.9 },
  { id: 3, accounting_invoice_id: 'a', amount: 500, voided: true }, { id: 4, accounting_invoice_id: 'a', amount: 500, sync_status: 'reversed' }, { id: 5, accounting_invoice_id: null, amount: 9 }, null, { id: 6, accounting_invoice_id: 'b', amount: 0.1 }, { id: 7, accounting_invoice_id: 'b', amount: 0.2 }]);
check('live payments are added in cents, each once, without the void and reversed ones', by.a === 10000 && by.b === 30 && Object.keys(by).length === 2, by);
var src = [{ id: 'a', total_amount: 100, amount_paid: 0, balance_due: 100, invoice_number: 'S-1' }, { id: 'c', total_amount: '50', wave_imported_paid: '20', amount_paid: 0, balance_due: 50 }, { id: 'b', total_amount: 0.2, wave_imported_paid: null, amount_paid: 9, balance_due: 9 }];
var out = L.withLivePaid(src, by);
check('stored 0 but paid by matches = paid; Wave paid counts; the rest of the row stays', out[0].amount_paid === 100 && out[0].balance_due === 0 && out[0].invoice_number === 'S-1' && out[1].amount_paid === 20 && out[1].balance_due === 30, out);
check('more paid than the total: open is 0, never a minus; a stored figure that is too high is corrected as well', out[2].amount_paid === 0.3 && out[2].balance_due === 0, out[2]);
check('the rows handed in are not changed; nothing given = nothing back', src[0].amount_paid === 0 && L.withLivePaid(null, by).length === 0 && Object.keys(L.livePaidCents(null)).length === 0);
function read(f) { return fs.readFileSync(path.join(root, f), 'utf8'); }
var users = { 'src/app/api/accounting/profitability/route.js': 1, 'src/app/api/accounting/cash/route.js': 1, 'src/app/api/accounting/ktc-worklists/route.js': 1, 'src/app/api/super-admin/watch/route.js': 1, 'src/lib/tax-pack-server.js': 1, 'src/components/BankReviewTab.jsx': 1 };
Object.keys(users).forEach(function (f) { var t = read(f); check(f + ' imports the rule and uses it', /import \{ livePaidCents, withLivePaid \} from '[^']*invoice-paid-live'/.test(t) && /[^.\w]withLivePaid\(/.test(t.split('\n').filter(function (l) { return !/^import/.test(l); }).join('\n'))); });
['src/app/api/accounting/cash/route.js', 'src/app/api/accounting/ktc-worklists/route.js', 'src/app/api/super-admin/watch/route.js', 'src/app/api/accounting/profitability/route.js'].forEach(function (f) { check(f + ' no longer reads the stored paid or open figure of an invoice', !/from\('accounting_invoices'\)\.select\('[^']*(amount_paid|balance_due)/.test(read(f)) && !/'accounting_invoices', '[^']*(amount_paid|balance_due)/.test(read(f))); });
check('Bank Review keeps the stored figures when the payments cannot be read', /payRead \? withLivePaid\(/.test(read('src/components/BankReviewTab.jsx')) && /!res\[8\]\.error/.test(read('src/components/BankReviewTab.jsx')));

// the real reader behind "paid in the Hub, open in Wave"
(async function () {
  var T = require(path.join(root, 'src/lib/tax-pack-server.js')); var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
  var db = { accounting_invoices: [{ id: 'a', invoice_number: 'S-1', total_amount: 100, wave_imported_paid: 0, payment_status: 'unpaid', record_status: 'active', wave_business_id: US }, { id: 'c', invoice_number: 'S-2', total_amount: 50, wave_imported_paid: 20, payment_status: 'partial', record_status: 'active', wave_business_id: US },
    { id: 'd', invoice_number: 'S-3', total_amount: 10, wave_imported_paid: 10, payment_status: 'paid', record_status: 'active', wave_business_id: US }, { id: 'e', invoice_number: 'S-4', total_amount: 0, wave_imported_paid: 0, payment_status: 'unpaid', record_status: 'active', wave_business_id: US }],
    accounting_invoice_payments: [{ id: 1, accounting_invoice_id: 'a', amount: 100, voided: false }] };
  function chain(t) { var f = []; var q = { select: function () { return q; }, order: function () { return q; }, eq: function (k, v) { f.push(function (r) { return r[k] === v; }); return q; }, range: function (x, y) { return Promise.resolve(q.fail ? { data: null, error: { message: 'no' } } : { data: db[t].filter(function (r) { return f.every(function (g) { return g(r); }); }).slice(x, y + 1), error: null }); } }; return q; }
  var h = await T.hubPaidInvoiceNumbers({ from: chain });
  check('paid in the Hub: a matched invoice that is stored as unpaid is in the list, a part-paid and an empty one are not', h.numbers && Object.keys(h.numbers).sort().join() === 'S-1,S-3', h);
  console.log(failN === 0 ? 'ALL PASS (' + pass + ')' : failN + ' FAILED, ' + pass + ' passed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('  ✗ FAIL: threw ' + (e && e.stack)); process.exit(1); });
