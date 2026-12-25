// Release-costs feed for the warehouse Close section (Max, 10 Dec 2026: "for the close section, you should be able to connect the
// freight forwarder bills and the trucker payment directly ... There should be either a freight forwarder payment and or a trucker
// payment."). Drives the REAL route GET /api/hub-feed/release-costs with a fake database. MADE-UP data only (the repo is public).
// Run: node __tests__/test-release-costs-feed.js
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
function stub(file, exp) { var id = require.resolve(file); var m0 = new Module(id); m0.filename = id; m0.loaded = true; m0.exports = exp; require.cache[id] = m0; }
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('Release-costs feed (warehouse Close section, Max 10 Dec)');

var US = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'; // KTC's US business id (already in src/lib/business-of.js)
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'; process.env.NEXT_PUBLIC_APP_URL = 'https://hub.example.test';
var TOKEN = 'test-token-0123456789abcdefghijklmnopqrstuv';

// ── fake database ──
var DB, READS;
function freshDb() {
  READS = [];
  DB = { vendor_bills: [], vendor_bill_payments: [], vendor_credit_applications: [], wire_package_lines: [], wire_packages: [], bank_transactions: [], plaid_accounts: [], pl_warehouse_shipping: [], errors: {}, writes: [] };
}
function q(table) {
  var st = { filters: [], range: null };
  var api = {
    select: function () { return api; }, order: function () { return api; },
    eq: function (c, v) { st.filters.push(function (r) { return r[c] === v; }); return api; },
    in: function (c, vs) { st.filters.push(function (r) { return vs.indexOf(r[c]) >= 0; }); return api; },
    range: function (a, b) { st.range = [a, b]; return api; },
    insert: function () { DB.writes.push(table); return api; }, update: function () { DB.writes.push(table); return api; }, delete: function () { DB.writes.push(table); return api; }, upsert: function () { DB.writes.push(table); return api; },
    then: function (res, rej) { return run().then(res, rej); }
  };
  function run() {
    READS.push(table);
    if (DB.errors[table]) { return Promise.resolve({ data: null, error: { message: DB.errors[table] } }); }
    var rows = (DB[table] || []).filter(function (r) { return st.filters.every(function (f) { return f(r); }); }).map(function (r) { return Object.assign({}, r); });
    if (st.range) { rows = rows.slice(st.range[0], st.range[1] + 1); }
    return Promise.resolve({ data: rows, error: null });
  }
  return api;
}
stub('@supabase/supabase-js', { createClient: function () { return { from: q,
  storage: { from: function (bucket) { return { info: async function (file) {
    if (DB.errors.storage) { return { error: { status: DB.errors.storage } }; }
    return bucket === 'bills-private' && file === 'pv/1234567890-proof.pdf' ? { data: { size: 789 } } : { error: { status: 404 } };
  } }; } },
  rpc: function (n) { return Promise.resolve({ data: n === 'hub_vendor_credits_installed', error: null }); } }; } });

var R = require(path.join(root, 'src/app/api/hub-feed/release-costs/route.js'));
var logs = []; var realLog = console.log, realWarn = console.warn, realErr = console.error;
async function call(release, opts) {
  opts = opts || {};
  var h = {}; if (opts.token !== null) { h['X-Release-Costs-Token'] = opts.token === undefined ? TOKEN : opts.token; } if (opts.source !== null) { h['X-Release-Source'] = opts.source === undefined ? 'nextrade-live' : opts.source; }
  var u = 'https://hub.example.test/api/hub-feed/release-costs' + (release === null ? '' : '?release=' + encodeURIComponent(release)) + (opts.order ? '&order_id=' + opts.order : '');
  if (opts.index) { u += '?view=close-index'; }
  if (opts.index || opts.scope) { h['X-Close-Orders'] = Buffer.from(JSON.stringify(opts.scope || [[REL,'','Sample']])).toString('base64'); }
  console.log = function (s) { logs.push(String(s)); }; console.warn = function (s) { logs.push(String(s)); }; console.error = function (s) { logs.push(String(s)); };
  try { var r = await R.GET(new Request(u, { headers: h })); var text = await r.text(); var j = null; try { j = JSON.parse(text); } catch (e) {} return { status: r.status, text: text, j: j, cache: r.headers.get('cache-control') }; }
  finally { console.log = realLog; console.warn = realWarn; console.error = realErr; }
}
function bill(o) { return Object.assign({ record_status: 'active', validation_status: 'validated', currency: 'USD', wave_business_id: US, shipment_direction: 'outbound', bill_type: 'shipping', other_reference: null, warehouse_reference: null, original_total_amount: null }, o); }
var REL = '1002-9148';

(async function () {
  // ── 1. who may ask ──
  freshDb(); delete process.env.WAREHOUSE_RELEASE_COSTS_TOKEN;
  var off1 = await call(REL);
  process.env.WAREHOUSE_RELEASE_COSTS_TOKEN = 'short-secret';
  var off2 = await call(REL, { token: 'short-secret' });
  check('01: no secret configured (or one under 32 characters) → 503, the feed is off — and nothing is read', off1.status === 503 && off2.status === 503 && /not configured/.test(off1.j.error) && READS.length === 0, [off1, off2]);
  process.env.WAREHOUSE_RELEASE_COSTS_TOKEN = TOKEN;
  var n1 = await call(REL, { token: null }); var n2 = await call(REL, { token: TOKEN.slice(0, -1) + 'X' }); var n3 = await call(REL, { token: TOKEN + 'x' }); var n4 = await call(REL, { token: '' });
  check('02: missing, wrong, longer or empty token → 401 with an EMPTY body; nothing is read; a line is logged (no secret in it)',
    [n1, n2, n3, n4].every(function (r) { return r.status === 401 && r.text === ''; }) && READS.length === 0 && logs.some(function (l) { return /\[release-costs\] refused/.test(l) && l.indexOf(TOKEN) < 0; }), [n1.status, n2.status, n3.status, n4.status, n1.text]);
  check('03: every answer is sent Cache-Control: no-store (200, 401, 503)', off1.cache === 'no-store' && n1.cache === 'no-store');
  var s1 = await call(REL, { source: null }); var s2 = await call(REL, { source: 'somewhere-else' }); var s3 = await call(null); var s4 = await call('<script>');
  check('04: X-Release-Source must be nextrade-live or nextrade-staging; a release number is required and must look like one → 400',
    s1.status === 400 && s2.status === 400 && s3.status === 400 && s4.status === 400 && READS.length === 0, [s1.status, s2.status, s3.status, s4.status]);

  // ── 2. what comes back ──
  logs = [];
  var e0 = await call(REL, { source: 'nextrade-staging', order: '77' });
  check('05: no bills on the release → ok with three empty lists; staging is allowed and the ask is logged with source, release and order id',
    e0.status === 200 && e0.j.ok === true && e0.j.release_number === REL && e0.j.freight.length === 0 && e0.j.trucking.length === 0 && e0.j.unsorted.length === 0 && /^\d{4}-\d{2}-\d{2}T/.test(e0.j.generated_at)
    && logs.some(function (l) { return /\[release-costs\] source=nextrade-staging release=1002-9148 order_id=77 freight=0 trucking=0 unsorted=0/.test(l); }), [e0.j, logs]);

  freshDb();
  DB.vendor_bills = [
    bill({ id: 'b-ff1', vendor_name: 'Example Forwarding', bill_number: 'FF-100', bill_date: '2026-05-20', total_amount: 1000, original_total_amount: 1200, release_number: '1002-9148' }),
    bill({ id: 'b-tr1', vendor_name: 'Example Trucking', bill_number: 'TR-7', bill_date: '2026-05-18', bill_type: 'trucking', total_amount: 450, release_number: '1002-9148' }),
    bill({ id: 'b-tr2', vendor_name: 'Example Trucking', bill_number: 'TR-8', bill_date: '2026-05-19', bill_type: 'trucking', total_amount: 125.5, validation_status: 'pending', release_number: ' 1002-9148 ' }),
    bill({ id: 'b-multi', vendor_name: 'Example Forwarding', bill_number: 'FF-200', bill_date: '2026-05-21', total_amount: 3000, release_number: '1002-9148 / 1002-9150' }),
    bill({ id: 'b-cont', vendor_name: 'Example Forwarding', bill_number: 'FF-300', bill_date: '2026-05-22', total_amount: 80, release_number: null, other_reference: 'Container EXMU1234565' }),
    bill({ id: 'b-broker', vendor_name: 'Example Customs', bill_number: 'CB-1', bill_date: '2026-05-23', bill_type: 'bonded_brokerage', total_amount: 200, release_number: '1002-9148' }),
    bill({ id: 'b-nodir', vendor_name: 'Example Trucking', bill_number: 'TR-9', bill_date: '2026-05-24', bill_type: 'trucking', shipment_direction: null, total_amount: 60, release_number: '1002-9148' }),
    // never returned:
    bill({ id: 'b-void', bill_number: 'V-1', record_status: 'void', total_amount: 5, release_number: '1002-9148' }),
    bill({ id: 'b-del', bill_number: 'D-1', record_status: 'deleted', total_amount: 5, release_number: '1002-9148' }),
    bill({ id: 'b-in', bill_number: 'IN-1', bill_type: 'trucking', shipment_direction: 'inbound', total_amount: 5, release_number: '1002-9148' }),
    bill({ id: 'b-op', bill_number: 'OP-1', bill_type: 'other_services', shipment_direction: 'operational', total_amount: 5, release_number: '1002-9148' }),
    bill({ id: 'b-eg', bill_number: 'EG-1', wave_business_id: 'EGYPT-BUSINESS', currency: 'EGP', total_amount: 5, release_number: '1002-9148' }),
    bill({ id: 'b-near', bill_number: 'N-1', total_amount: 5, release_number: '1002-91480' }),
    bill({ id: 'b-other', bill_number: 'O-1', total_amount: 5, release_number: '1002-9150' })];
  DB.pl_warehouse_shipping = [{ id: 1, source: 'nextrade-live', section: 'main', order_id: 9148, release_number: '1002-9148', release_key: '10029148', status: 'shipped', in_latest_feed: true, superseded: false, conflict: false, detail: { container_numbers: ['EXMU1234565'] }, flags: [] }];
  DB.vendor_bill_payments = [
    { id: 'p1', bill_id: 'b-ff1', amount: 1000, paid_date: '2026-05-25', bank_transaction_id: 't-pnc', method: 'bank', voided: false },
    { id: 'p2', bill_id: 'b-tr1', amount: 200, paid_date: '2026-05-26', bank_transaction_id: 't-chase', method: 'bank', voided: false },
    { id: 'p3', bill_id: 'b-tr1', amount: 250, paid_date: '2026-05-27', bank_transaction_id: null, method: 'manual', voided: true },
    { id: 'p4', bill_id: 'b-multi', amount: 3000, paid_date: '2026-05-28', bank_transaction_id: 't-priv', method: 'bank', voided: false },
    { id: 'p5', bill_id: 'b-cont', amount: 80, paid_date: '2026-05-20', bank_transaction_id: null, method: 'rtm', voided: false },
    { id: 'p9', bill_id: 'b-other', amount: 5, paid_date: '2026-05-28', bank_transaction_id: 't-pnc', method: 'bank', voided: false }];
  DB.bank_transactions = [{ id: 't-pnc', bank_source: 'PNC Bank', check_number: '5521', account_id: 'acc-pnc', name: 'SECRET TEXT' }, { id: 't-chase', bank_source: 'JPMorgan Chase', check_number: null, account_id: 'acc-chase' },
    { id: 't-priv', bank_source: 'PNC Bank', check_number: '9999', account_id: 'acc-private' }];
  DB.plaid_accounts = [{ plaid_account_id: 'acc-private', is_private: true }, { plaid_account_id: 'acc-pnc', is_private: false }];
  DB.vendor_credit_applications = [{ id: 'c1', credit_id: 'vc1', kind: 'bill', bill_id: 'b-broker', amount: 200, applied_date: '2026-05-30', voided: false }];
  DB.wire_package_lines = [{ id: 'w1', package_id: 'pk1', bill_id: 'b-cont', payment_id: 'p5', is_open: false, rtm_paid_date: '2026-05-23', rtm_file_id: 'f1', rtm_confirmed_at: '2026-05-23T20:00:00Z' }];
  DB.wire_packages = [{ id: 'pk1', status: 'attached' }];

  var a = await call(' 1002-9148 ');
  var j = a.j || {};
  function find(lane, id) { return (j[lane] || []).filter(function (x) { return x.bill_id === id; })[0]; }
  check('06: the lanes — outbound shipping bills = freight forwarder, outbound trucking bills = trucker; the rest on the release = unsorted',
    a.status === 200 && (j.freight || []).map(function (x) { return x.bill_id; }).join() === 'b-ff1,b-multi,b-cont' && (j.trucking || []).map(function (x) { return x.bill_id; }).join() === 'b-tr1,b-tr2'
    && (j.unsorted || []).map(function (x) { return x.bill_id; }).join() === 'b-broker,b-nodir', [j.freight, j.trucking, j.unsorted]);
  check('07: never returned: void and deleted bills, inbound and operational bills, an Egypt bill, another release, a release that only starts the same', ['b-void', 'b-del', 'b-in', 'b-op', 'b-eg', 'b-near', 'b-other'].every(function (id) { return !JSON.stringify(j).includes('"' + id + '"'); }));
  var ff = find('freight', 'b-ff1');
  check('08: one paid freight bill, exactly in the agreed shape (money as strings with 2 decimals, New York dates, the bank, the check number)', JSON.stringify(ff) === JSON.stringify({
    bill_id: 'b-ff1', vendor_name: 'Example Forwarding', bill_number: 'FF-100', bill_date: '2026-05-20', currency: 'USD', total: '1000.00', invoiced_total: '1200.00', amount_for_release: '1000.00', other_releases: [],
    validated: true, status: 'paid', paid_total: '1000.00', open_total: '0.00', hub_link: 'https://hub.example.test/?bill=b-ff1', credited_total: '0.00', credits: [],
    payments: [{ payment_id: 'p1', paid_on: '2026-05-25', amount: '1000.00', bank: 'PNC', reference: '5521' }],
    wire_status: 'missing_file', wire_verified_total: '0.00', official: false }), ff);
  check('09: total = what is owed after the vendor-agreed reduction; invoiced_total = what the vendor invoiced', ff && ff.total === '1000.00' && ff.invoiced_total === '1200.00' && find('trucking', 'b-tr1').invoiced_total === '450.00');
  var t1 = find('trucking', 'b-tr1');
  check('10: a part-paid trucking bill: part_paid, paid 200.00, open 250.00; its void payment is left out (never counted, never listed); Chase named',
    t1 && t1.status === 'part_paid' && t1.paid_total === '200.00' && t1.open_total === '250.00' && t1.payments.length === 1 && t1.payments[0].payment_id === 'p2' && t1.payments[0].bank === 'Chase' && t1.payments[0].reference === null, t1);
  var t2 = find('trucking', 'b-tr2');
  check('11: two trucking bills in one lane, oldest first; an unvalidated bill is listed with validated: false; money 125.50', t2 && t2.validated === false && t2.status === 'open' && t2.total === '125.50' && t2.open_total === '125.50' && t2.payments.length === 0);
  var mu = find('freight', 'b-multi');
  check('12: a bill across two releases: amount_for_release is null (the Hub splits by pounds in Profitability), other_releases names the other one',
    mu && mu.amount_for_release === null && JSON.stringify(mu.other_releases) === '["1002-9150"]' && mu.total === '3000.00', mu);
  check('13: a payment from a private bank account gives neither the bank nor its check number (bank: Other, reference: null)', mu && mu.payments[0].bank === 'Other' && mu.payments[0].reference === null);
  var co = find('freight', 'b-cont');
  check('14: a bill that names only the container is on the release through the warehouse record — the same link the Bills screen and Profitability use', !!co && co.amount_for_release === '80.00');
  check('15: a wire paid through RTM Capital carries its confirmed vendor wire date (as on the Bills screen); no bank line → bank Other', co && co.payments[0].paid_on === '2026-05-23' && co.payments[0].bank === 'Other');
  var br = find('unsorted', 'b-broker');
  check('16: a vendor credit that covers the bill makes it paid with nothing paid in cash (paid 0.00, open 0.00)', br && br.status === 'paid' && br.paid_total === '0.00' && br.open_total === '0.00', br);
  check('16b: the credit is shown: credited_total 200.00 and the application (credit, date, amount), so paid + credited + open = total can be read (Codex 10 Dec)',
    br && br.credited_total === '200.00' && JSON.stringify(br.credits) === JSON.stringify([{ credit_id: 'vc1', applied_on: '2026-05-30', amount: '200.00' }]), br);
  check('16c: on every bill paid + credited + open = total (no bill here is overpaid)', ['freight', 'trucking', 'unsorted'].every(function (k) { return j[k].every(function (x) { return Math.abs(Number(x.paid_total) + Number(x.credited_total) + Number(x.open_total) - Number(x.total)) < 0.005; }); }), j);
  check('16d: the answer says it matches on the release number only (order_id and the source are logged, never used to match)', j.matched_by === 'release_number');
  var L = require(path.join(root, 'src/lib/release-costs-feed.js'));
  var hb = { id: 'h1', record_status: 'active', shipment_direction: 'outbound', bill_type: 'shipping', release_number: '1002-9148', total_amount: 100, currency: 'USD', wave_business_id: US, validation_status: 'validated', bill_date: '2026-06-01' };
  var hr = L.buildReleaseCosts({ release: '1002-9148', bills: [hb], payments: [{ id: 'hp', bill_id: 'h1', amount: 80, paid_date: '2026-06-02', voided: false }], credits: { h1: 20 },
    creditApps: [{ id: 'ha', credit_id: 'hc', kind: 'bill', bill_id: 'h1', amount: 20, applied_date: '2026-06-03', voided: false }, { id: 'hv', credit_id: 'hc2', kind: 'bill', bill_id: 'h1', amount: 99, applied_date: '2026-06-04', voided: true }, { id: 'hr', credit_id: 'hc', kind: 'refund', bill_id: 'h1', amount: 5, applied_date: '2026-06-05', voided: false }], warehouseRows: [], bankLines: {}, privateAccounts: {}, hubUrl: '' }).freight[0];
  check('16e: bill 100, paid 80, credit 20 = paid; paid 80.00, credited 20.00, open 0.00; a void credit and a refund are not listed (same rule as the total)',
    hr && hr.status === 'paid' && hr.paid_total === '80.00' && hr.credited_total === '20.00' && hr.open_total === '0.00' && hr.credits.length === 1 && hr.credits[0].credit_id === 'hc', hr);
  check('17: no other bill data: each bill has exactly the agreed fields (no notes, attachments, categories, bank text)',
    ['freight', 'trucking', 'unsorted'].every(function (k) { return j[k].every(function (x) { return Object.keys(x).join() === 'bill_id,vendor_name,bill_number,bill_date,currency,total,invoiced_total,amount_for_release,other_releases,validated,status,paid_total,open_total,hub_link,credited_total,credits,payments,wire_status,wire_verified_total,official'; }); })
    && !/SECRET TEXT|acc-pnc|acc-private/.test(a.text));
  check('18: payments and bank lines are read only for the bills on this release (the other release’s payment is not in the answer)', !/"p9"/.test(a.text));
  check('19: nothing is written anywhere', DB.writes.length === 0);

  // ── 3. failures ──
  DB.errors.vendor_credit_applications = 'boom';
  var f1 = await call(REL);
  delete DB.errors.vendor_credit_applications;
  check('20: vendor credits cannot be read → 500 (never a wrong paid / open)', f1.status === 500 && f1.j.ok === false && f1.cache === 'no-store');
  DB.errors.plaid_accounts = 'permission denied';
  var f2 = await call(REL);
  delete DB.errors.plaid_accounts;
  check('21: the private-account list cannot be read → still answers, but every bank and check number is withheld', f2.status === 200 && f2.j.freight[0].payments[0].bank === 'Other' && f2.j.freight[0].payments[0].reference === null);
  DB.errors.pl_warehouse_shipping = 'relation "public.pl_warehouse_shipping" does not exist';
  var f3 = await call(REL);
  delete DB.errors.pl_warehouse_shipping;
  check('22: no warehouse table yet → bills that name the release still come back (the container-only one cannot be placed)', f3.status === 200 && !!f3.j.freight.length && !JSON.stringify(f3.j).includes('b-cont'));
  DB.errors.vendor_bills = 'timeout';
  var f4 = await call(REL);
  delete DB.errors.vendor_bills;
  check('23: the bills cannot be read → 500 with a plain error (no database message leaked)', f4.status === 500 && !/timeout/.test(f4.text));

  // A single bank wire can cover several invoices. Only the allocation for
  // this actual bill counts, even when a memo names the same invoice.
  freshDb();
  var vendorBill = bill({ id: 'bill-x', bill_number: 'TR-30', bill_type: 'trucking', total_amount: 1500, release_number: REL, attachment_path: 'pv/1234567890-proof.pdf' });
  var entry = { id: 'p-x', bill_id: vendorBill.id, method: 'wire', amount: 1500, paid_date: '2026-05-22', bank_transaction_id: 'bank-x', voided: false };
  var txn = { id: 'bank-x', date: '2026-05-22', wave_business_id: US, direction: 'out', pending: false, amount_abs: 6015, name: 'TR-30', iso_currency: 'USD' };
  var pkg = { id: 'pkg-x', payee_kind: 'vendor', status: 'attached', bank_transaction_id: txn.id, approved_total: 6000, bank_fee: 15 };
  var alloc = { id: 'alloc-x', bill_id: vendorBill.id, package_id: pkg.id, is_open: false, amount: 1500, payment_id: entry.id };
  DB.vendor_bills = [vendorBill];
  DB.vendor_bill_payments = [entry];
  DB.bank_transactions = [txn];
  DB.wire_packages = [pkg];
  var other = { id: 'alloc-z', bill_id: 'bill-z', package_id: pkg.id, is_open: false, amount: 4500, payment_id: 'p-z' };
  DB.wire_package_lines = [alloc, other];
  async function expectWire(label, status, sum) {
    var got = await call(REL);
    var b = got.j && got.j.trucking && got.j.trucking[0];
    check(label, got.status === 200 && b && b.wire_status === status && b.wire_verified_total === (sum || '0.00') &&
      !/pkg-x|bank-x|alloc-x|proof\.pdf|attachment_path|approved_total/.test(got.text), b);
  }
  await expectWire('A settled multi-bill wire credits only its exact allocation, excluding fees', 'verified', '1500.00');
  txn.wave_business_id = 'RTM_BOOKS';
  await expectWire('Direct vendor wire paid from RTM books', 'verified', '1500.00');
  txn.iso_currency = 'EGP';
  await expectWire('An RTM wire cannot cross currencies', 'unmatched');
  txn.iso_currency = 'USD';
  txn.wave_business_id = US;
  txn.third_party_payer = 'RTM Capital';
  await expectWire('KTC funding cannot prove a vendor payment', 'unmatched');
  txn.third_party_payer = null;
  pkg.fee_amount = 10; pkg.approved_total = 6010; txn.amount_abs = 6025;
  await expectWire('Service fee in approval and separate bank fee both excluded from cash', 'verified', '1500.00');
  pkg.fee_amount = 0; pkg.approved_total = 6000; txn.amount_abs = 6015;
  other.amount = 4499.99;
  await expectWire('A one cent gap elsewhere in the wire needs reconciliation', 'unmatched');
  other.amount = 4500;
  for (var tuple of [
    [vendorBill, 'attachment_path', '', 'missing_file'], [vendorBill, 'attachment_path', 'pv/lost.pdf', 'missing_file'],
    [vendorBill, 'validation_status', 'pending', 'unvalidated'], [vendorBill, 'disputed', true, 'unvalidated'],
    [entry, 'voided', true], [entry, 'amount', 1499.99], [entry, 'method', 'manual'], [entry, 'method', 'historical'],
    [entry, 'bank_transaction_id', 'wrong-bank'], [txn, 'pending', true], [txn, 'direction', 'in'],
    [entry, 'paid_date', null], [txn, 'posted_date', '2999-01-01'], [txn, 'date', null],
    [txn, 'review_status', 'duplicate'], [txn, 'wave_business_id', 'other'], [txn, 'amount_abs', 6000],
    [pkg, 'status', 'sent'], [pkg, 'status', 'reversed'], [pkg, 'bank_transaction_id', null],
    [alloc, 'is_open', true], [alloc, 'payment_id', 'other-payment'], [alloc, 'amount', 1499.99],
    [alloc, 'bill_id', 'other-bill', 'no_wire'], [DB.errors, 'storage', 503, 'unavailable'],
    [DB.errors, 'wire_packages', 'outage', 'unavailable']
  ]) {
    var prev = tuple[0][tuple[1]];
    tuple[0][tuple[1]] = tuple[2];
    await expectWire('Not verified when ' + tuple[1] + ' = ' + tuple[2], tuple[3] || 'unmatched');
    tuple[0][tuple[1]] = prev;
  }
  DB.wire_package_lines = [];
  await expectWire('A bank reference without a wire allocation cannot verify', 'no_wire');
  DB.vendor_bill_payments = [];
  DB.vendor_credit_applications = [{id:'c-1',credit_id:'credit-1',kind:'bill',bill_id:vendorBill.id,amount:1500,voided:false}];
  await expectWire('Full credit settles with zero vendor cash', 'credited');
  DB.vendor_credit_applications[0].amount = 1499.99;
  await expectWire('Partial credit is still waiting for a payment', 'no_wire');
  DB.vendor_credit_applications = [];
  DB.vendor_bill_payments = [entry];
  vendorBill.vendor_name = 'Sample Trucking';
  check('Validated original can finalize before payment', (await call(REL)).j.trucking[0].official === true);
  check('Index needs the machine secret', (await call(null, { index: true, token: null })).status === 401);
  var ci = await call(null, { index: true });
  var sameVendor = require(path.join(root,'src/lib/release-vendor.js')).sameVendor;
  check('Punctuated vendor abbreviations match full vendor names', sameVendor('A.M.B.', 'AMB Logistic LLC') && sameVendor('amb','AMB Logistic'));
  check('Generic names alone or different vendors never match', !sameVendor('Logistics','Sample Logistics') && !sameVendor('ONTREK','AMB Logistic'));
  check('Index compares the current shipping vendor', ci.j.rows[0].vendor_matches === true);
  check('No unrelated releases leave the index', !(await call(null, {index:true, scope:[['OTHER-1','','Sample']]})).j.rows.length);
  var spaced = ' ' + REL.toLowerCase() + ' ';
  var normalized = await call(null, {index:true, scope:[[spaced,'','Sample']]});
  check('Whitespace and case refer to the same scoped release', normalized.status === 200 && normalized.j.rows.length === 1 && normalized.j.rows[0].release === REL);
  check('Duplicate normalized releases require a review', (await call(null, {index:true, scope:[[REL,'','Sample'],[spaced,'','Other']]})).status === 400);
  check('Oversized vendor names stay unconfirmed', (await call(null, {index:true, scope:[[REL,'','x'.repeat(256)]]})).status === 400);
  check('Single order uses the same vendor rule', (await call(REL,{scope:[[REL,'','Different']]})).j.trucking[0].vendor_matches === false);
  check('Only document state and matching fields leave the index', ci.j.rows.length === 1 &&
    ci.j.rows[0].release === REL && ci.j.rows[0].document === 'present' && ci.j.rows[0].role === 'trucking' &&
    !/pkg-x|proof.pdf|bill-x|TR-30|amount|payment|bank|1500/.test(JSON.stringify(ci.j.rows)), ci.j);
  DB.vendor_bills.push(Object.assign({}, vendorBill, { id: 'duplicate', validation_status: 'pending' }));
  check('Multiple possible bills need review', !(await call(REL)).j.trucking[0].official && !(await call(null, { index: true })).j.rows.length);
  DB.vendor_bills.pop();
  DB.vendor_bills = [Object.assign({}, vendorBill, {deleted_at:'2026-12-02T09:30:00Z'})];
  check('A removed bill cannot be used for closing even if still marked active', !(await call(null, {index:true})).j.rows.length && !(await call(REL)).j.trucking.length);
  for (var override of [{disputed:true},{currency:'CAD'},{validation_status:'pending'},{attachment_path:''},{vendor_name:''},{total_amount:0},{release_number:REL+', 1002-9944'}]) {
    DB.vendor_bills = [Object.assign({}, vendorBill, override)];
    check('No automatic promotion for ' + JSON.stringify(override), !(await call(null, { index:true })).j.rows.length);
  }
  DB.vendor_bills = [vendorBill];
  DB.errors.storage = 503;
  check('Storage outage keeps bill unconfirmed', (await call(null, {index:true})).j.rows[0].document === 'unavailable' && !(await call(REL)).j.trucking[0].official);
  DB.errors.storage = null;
  DB.wire_package_lines = [alloc, other];
  other.amount = 4550;
  entry.amount = alloc.amount = 1450;
  await expectWire('A partial wire does not verify the whole bill', 'partial', '1450.00');
  DB.bank_transactions.push(Object.assign({}, txn, { id: 'bank-y', amount_abs: 50 }));
  DB.wire_packages.push(Object.assign({}, pkg, { id: 'pkg-y', bank_transaction_id: 'bank-y', approved_total: 50, bank_fee: 0 }));
  DB.vendor_bill_payments.push(Object.assign({}, entry, { id: 'p-y', bank_transaction_id: 'bank-y', amount: 50 }));
  DB.wire_package_lines.push(Object.assign({}, alloc, { id: 'alloc-y', payment_id: 'p-y', package_id: 'pkg-y', amount: 50 }));
  await expectWire('Two independent matched wires verify one invoice', 'verified', '1500.00');
  DB.wire_package_lines.pop();
  await expectWire('A second ledger payment without proof cannot fill the gap', 'partial', '1450.00');
  DB.vendor_bill_payments.pop();
  DB.vendor_credit_applications = [{ id: 'adjustment', credit_id: 'credit', kind: 'bill', bill_id: vendorBill.id, amount: 50, voided: false }];
  await expectWire('A posted vendor credit covers the rest without inflating verified cash', 'verified', '1450.00');
  var loadWires = require(path.join(root, 'src/lib/release-wire-server.js')).loadVerifiedWires;
  var testDb = require('@supabase/supabase-js').createClient();
  var feedStatus = (await loadWires(testDb, [vendorBill])).get(vendorBill.id);
  check('Manager feed uses identical wire proof and separates credit', feedStatus.status === 'verified' &&
    feedStatus.verified === '1450.00' && Number(feedStatus.credited) === 50 && feedStatus.document === 'present', feedStatus);
  DB.errors.wire_packages = 'outage';
  check('A wire outage leaves the document check intact', (await loadWires(testDb, [vendorBill])).get(vendorBill.id).status === 'unavailable');
  DB.errors.wire_packages = null;
  pkg.payee_kind = 'service_provider';
  entry.method = 'rtm';
  await expectWire('An intermediary transfer needs onward payment proof', 'unmatched');
  Object.assign(alloc, { rtm_confirmed_at: '2026-05-26T13:00:00Z', rtm_paid_date: '2026-05-25', rtm_file_id: 'evidence' });
  await expectWire('Receipt on an intermediary transfer still needs RTM debit', 'unmatched');
  txn.third_party_payer = 'RTM Capital';
  var debit = Object.assign({}, txn, { id:'rtm-bank', third_party_payer:null, wave_business_id:'RTM_BOOKS', date:'2026-05-25' });
  DB.bank_transactions.push(debit);
  var rec = { id:'rec-one', bank_transaction_id:debit.id, reversed_at:null, bank_fee:15 };
  var link = { id:'link-x', reconciliation_id:rec.id, payment_id:entry.id, reversed_at:null };
  var sibling = Object.assign({}, entry, {id:'rtm-other', bill_id:'bill-z',amount:4550});
  DB.vendor_bill_payments.push(sibling);
  DB.rtm_bank_reconciliations = [rec];
  DB.rtm_bank_payment_links = [link, Object.assign({}, link, {id:'link-z',payment_id:sibling.id})];
  await expectWire('Funding plus a separate posted RTM reconciliation counts only once', 'verified','1450.00');
  DB.wire_package_lines = [];
  await expectWire('Historical RTM match can stand alone without a newer package', 'verified','1450.00');
  check('Shared loader uses the RTM allocation too', (await loadWires(testDb,[vendorBill])).get(vendorBill.id).verified === '1450.00');
  for (var mutation of [[debit,'wave_business_id','other'],[debit,'amount_abs',6014.99],[debit,'pending',true],
      [debit,'review_status','duplicate'],[debit,'transfer_group_id','a'],[debit,'direction','in'],[debit,'iso_currency','EGP'],
      [sibling,'voided',true],[sibling,'amount',4550.01],[rec,'reversed_at','2026-05-26'],[txn,'third_party_payer',null],
      [txn,'date','2026-06-01'],[txn,'pending',true],[link,'reversed_at','2026-05-26','no_wire']]) {
    var previous = mutation[0][mutation[1]];
    mutation[0][mutation[1]] = mutation[2];
    await expectWire('RTM cannot confirm when ' + mutation[1] + ' changes', mutation[3] || 'unmatched');
    mutation[0][mutation[1]] = previous;
  }
  check('Wire proof is read only', DB.writes.length === 0);

  // ── 4. what the token opens: only this GET ──
  check('24: the route exports only GET (and its freshness settings): the token opens nothing else', Object.keys(R).filter(function (k) { return /^[A-Z]+$/.test(k); }).join() === 'GET' && R.revalidate === 0 && R.fetchCache === 'force-no-store' && R.dynamic === 'force-dynamic');
  var SRC = fs.readFileSync(path.join(root, 'src/app/api/hub-feed/release-costs/route.js'), 'utf8');
  check('25: no Hub sign-in check and no permission rule in it (a machine feed, like the product-cost feed); constant-time compare; SWC-safe; never writes',
    !/assertPermission|verifiedCaller|requireUser/.test(SRC) && /timingSafeEqual/.test(SRC) && !/=>|`/.test(SRC) && !/\.(insert|upsert|delete)\(/.test(SRC) && (SRC.match(/\.update\(/g) || []).length === 1 && /createHash\('sha256'\)\.update\(/.test(SRC));
  var TAX = fs.readFileSync(path.join(root, '__tests__/test-v55-83-tax-pack-access.js'), 'utf8');
  check('26: the route-walk test lists it as machine-only (only a secret gets in)', TAX.indexOf("'/api/hub-feed/release-costs'") > 0);
  var PAGE = fs.readFileSync(path.join(root, 'src/app/page.jsx'), 'utf8').split('\r\n').join('\n');
  check('27a: <hub>/?bill=<id> asks Accounting for that bill as a link from outside (fromLink), once the person is signed in',
    /\[\?&\]bill=\(\[0-9a-f\]\{8\}/.test(PAGE) && PAGE.indexOf("setAcctDeepLink({ sub: 'bills', bill: { id: m0[1].toLowerCase(), bill_number: '', title: '', section: '', fromLink: true } });") > 0
    && /if \(billLinkDone\.current \|\| !userProfile\?\.id\) return;/.test(PAGE));
  // 27b-d (Codex 10 Dec FAIL): the REAL AccountingTab, server-rendered, with every screen it holds replaced by an empty stand-in and Bills
  // replaced by one that records what it was asked to open. Proves the bill target reaches Bills from a link, and that the old paths are unchanged.
  var React = require(path.join(root, 'node_modules/react'));
  var RDS = require(path.join(root, 'node_modules/react-dom/server'));
  global.React = React; // the screens are written for the Next.js JSX runtime; the test transform needs React in scope
  var seen = [];
  var origLoad = Module._load;
  Module._load = function (request, parent) {
    if (parent && /AccountingTab\.jsx$/.test(String(parent.filename || '')) && /^\.\/[A-Za-z]/.test(request)) {
      if (request === './BillsTab') { return { __esModule: true, default: function BillsStandIn(p) { seen.push({ target: p.openBillTarget || null, label: p.openedFromLabel, page: null }); return null; } }; }
      return { __esModule: true, default: function StandIn() { return null; }, fetchHistory: function () { return Promise.resolve({}); } };
    }
    return origLoad.apply(this, arguments);
  };
  var ACC;
  try { ACC = require(path.join(root, 'src/components/AccountingTab.jsx')).default; } finally { Module._load = origLoad; }
  function renderAcc(extra) {
    seen = [];
    var props = Object.assign({ toast: {}, user: { id: 'u1' }, userProfile: { id: 'u1', role: 'super_admin' }, isSuperAdmin: true, modulePerms: {}, onReload: function () {}, onReturn: null, returnLabel: '', returnNote: '' }, extra);
    var html; try { html = RDS.renderToStaticMarkup(React.createElement(ACC, props)); } catch (eR) { return { error: String(eR && eR.message) }; }
    // AKE (25 Dec): the one Back button is the bar above Bills, no longer a second one inside it
    return seen.length ? Object.assign(seen[seen.length - 1], { page: html, backs: (html.match(/← Back to/g) || []).length }) : null;
  }
  var viaLink = renderAcc({ deepLink: { sub: 'bills', bill: { id: 'b-ff1', bill_number: '', title: '', section: '', fromLink: true } } });
  check('27b: a link from the warehouse: Accounting hands Bills that exact bill, says where it came from, and shows no Back button',
    !!viaLink && !viaLink.error && viaLink.target && viaLink.target.id === 'b-ff1' && viaLink.label === 'a link from the warehouse' && viaLink.backs === 0, viaLink);
  var noFlag = renderAcc({ deepLink: { sub: 'bills', bill: { id: 'b-ff1', bill_number: '', title: '', section: '' } } });
  check('27c: the same bill without the link mark and without a work-feed Back still opens nothing by itself (old behaviour kept)', !!noFlag && !noFlag.error && noFlag.target === null, noFlag);
  var back0 = function () {};
  var viaFeed = renderAcc({ deepLink: { sub: 'bills', bill: { id: 'b-tr1', bill_number: '', title: '', section: '' } }, onReturn: back0, returnLabel: 'your work feed' });
  check('27d: from the work feed it still opens the bill with its Back to the feed (unchanged)', !!viaFeed && !viaFeed.error && viaFeed.target && viaFeed.target.id === 'b-tr1' && viaFeed.label === 'your work feed' && viaFeed.backs === 1 && viaFeed.page.indexOf('← Back to your work feed</button>') > 0, viaFeed);

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log = realLog; console.log('CRASH', e && e.stack); process.exit(1); });
