// RELEASE COSTS FEED (Max, 10 Dec 2026: "for the close section, you should be able to connect the freight forwarder bills and the
// trucker payment directly ... There should be either a freight forwarder payment and or a trucker payment.")
//
// Pure rules, no database. Given ONE release number and what the route read (bills, their payments, vendor credits, the warehouse
// shipping rows, the bank lines the payments sit on), it answers the warehouse Close section:
//   { ok, release_number, generated_at, freight:[Bill], trucking:[Bill], unsorted:[Bill] }
// The release link is the SAME one the Hub already uses for outbound shipping bills (Bills → Warehouse check and the Profitability
// shipping cost): a shipping / trucking bill → outboundBillReleases (the release typed on the bill, else the link kept at validation,
// else a unique warehouse reference / container / invoice); any other bill → the release typed on it (splitReleases).
// The match is exact: the release number trimmed and upper-cased (the Hub's release key).
// Lanes: an OUTBOUND shipping bill = the freight forwarder (freight); an OUTBOUND trucking bill = the trucker (trucking). Everything
// else on the release (direction not marked outbound, a customs broker / other services bill, no bill type) → unsorted.
// Never returned: void or deleted bills (a vendor bill has no draft state in the Hub), inbound or operational bills, void payments,
// anything of another business (Egypt), any other bill or field. House style: var + concat (SWC-safe), like the routes.
import { indexWarehouseShippingReferences, outboundBillReleases, splitReleases } from './warehouse-shipping';
import { relKey } from './profitability';
import { billOpenBalance, billStatus } from './cashflow';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { RTM_COMPANY_ID } from './companies';

// A ledger payment alone is not proof of a bank-linked wire. Match by the actual
// package, line, payment and bank IDs, never the text on a statement or a memo.
function cents(value) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) { return null; }
  var n = Math.round(Number(value) * 100);
  return Number.isSafeInteger(n) ? n : null;
}

function posted(value, today) {
  var day = nyDate(value);
  if (!day || day > today) { return false; }
  var d = new Date(day + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

function reconciledPackage(pkg, line, allocations) {
  var matched = false;
  var seen = new Set();
  var sum = 0;
  for (var i = 0; i < allocations.length; i++) {
    var item = allocations[i];
    if (item.package_id !== pkg.id) { continue; }
    var amount = cents(item.amount);
    if (!amount || item.is_open !== false || !item.payment_id || seen.has(item.payment_id)) { return false; }
    seen.add(item.payment_id);
    sum += amount;
    if (item.id === line.id && item.payment_id === line.payment_id && amount === cents(line.amount)) { matched = true; }
  }
  var serviceFee = cents(pkg.fee_amount == null ? 0 : pkg.fee_amount);
  return matched && serviceFee !== null && sum + serviceFee === cents(pkg.approved_total);
}

function postedDebit(bank, today) {
  return !!bank && bank.direction === 'out' && bank.pending === false && bank.iso_currency === 'USD' &&
    bank.review_status !== 'duplicate' && !bank.transfer_group_id && !bank.matched_invoice_id &&
    posted(bank.posted_date || bank.date, today) && !!cents(bank.amount_abs);
}

// RTM history is allocated through bank reconciliations. The payment's bank ID
// points to KTC funding, so the actual vendor debit MUST be a second bank row.
function rtmAllocation(payment, proof, today) {
  var links = proof.rtm.links.filter(function (l) { return l.payment_id === payment.id; });
  if (links.length !== 1) { return false; }
  var rec = proof.rtm.records.get(links[0].reconciliation_id);
  if (!rec || !rec.id || rec.reversed_at !== null) { return false; }
  var debit = proof.bank.get(rec.bank_transaction_id);
  if (!postedDebit(debit, today) || debit.wave_business_id !== RTM_COMPANY_ID || debit.third_party_payer) { return false; }
  var sum = cents(rec.bank_fee);
  if (sum === null) { return false; }
  var seen = new Set();
  var funded = new Map();
  var matched = false;
  for (var i = 0; i < proof.rtm.links.length; i++) {
    var link = proof.rtm.links[i];
    if (link.reconciliation_id !== rec.id) { continue; }
    var part = proof.rtm.payments.get(link.payment_id);
    if (!link.id || !part || seen.has(part.id) || !part.bill_id || part.voided !== false || !cents(part.amount) ||
        !posted(part.paid_date, today)) { return false; }
    var funding = proof.bank.get(part.bank_transaction_id);
    var used = (funded.get(part.bank_transaction_id) || 0) + cents(part.amount);
    if (!postedDebit(funding, today) || funding.wave_business_id !== US_WAVE_BUSINESS_ID ||
        funding.third_party_payer !== 'RTM Capital' || cents(funding.amount_abs) < used ||
        nyDate(funding.posted_date || funding.date) > nyDate(debit.posted_date || debit.date)) { return false; }
    funded.set(part.bank_transaction_id, used);
    seen.add(part.id);
    sum += cents(part.amount);
    if (part.id === payment.id && part.bill_id === payment.bill_id && cents(part.amount) === cents(payment.amount) &&
        part.bank_transaction_id === payment.bank_transaction_id && payment.voided === false) { matched = true; }
  }
  return matched && sum === cents(debit.amount_abs);
}

function verifiedAllocation(line, payment, pkg, bank, today) {
  if (!line.id || !line.package_id || line.is_open !== false || !payment || !payment.id || payment.voided !== false ||
      line.payment_id !== payment.id || line.bill_id !== payment.bill_id || !pkg || pkg.status !== 'attached' ||
      pkg.id !== line.package_id || !pkg.bank_transaction_id || pkg.bank_transaction_id !== payment.bank_transaction_id ||
      !postedDebit(bank, today) || bank.id !== pkg.bank_transaction_id || bank.third_party_payer ||
      [US_WAVE_BUSINESS_ID, RTM_COMPANY_ID].indexOf(bank.wave_business_id) < 0 ||
      !posted(payment.paid_date, today)) { return false; }
  var amount = cents(line.amount);
  var approved = cents(pkg.approved_total);
  var bankAmount = cents(bank.amount_abs);
  var fee = cents(pkg.bank_fee == null ? 0 : pkg.bank_fee);
  if (!amount || amount !== cents(payment.amount) || !approved || amount > approved || !bankAmount || fee === null) { return false; }
  return pkg.payee_kind === 'vendor' && !pkg.funding_txn_id && payment.method === 'wire' && approved + fee === bankAmount;
}

export function releaseWireStatus(bill, payments, credit, proof, today) {
  function answer(status, verified) {
    return { wire_status: status, wire_verified_total: money((verified || 0) / 100) };
  }
  if (!proof) { return answer('unavailable'); }
  var file = proof.files.get(bill.id);
  if (file !== 'present') { return answer(file === 'missing_file' ? file : 'unavailable'); }
  if (bill.record_status !== 'active' || bill.deleted_at || !isUsBill(bill) || bill.validation_status !== 'validated' || bill.disputed) { return answer('unvalidated'); }
  var lines = proof.lines.filter(function (line) { return line.bill_id === bill.id; });
  var linked = payments.filter(function (p) { return proof.rtm && proof.rtm.links.some(function (l) { return l.payment_id === p.id; }); });
  var total = cents(bill.total_amount);
  var credited = cents(credit);
  if (!total || credited === null || bill.currency !== 'USD') { return answer('unmatched'); }
  if (!lines.length && !linked.length) {
    if (credited > total || (credited === total && payments.length)) { return answer('unmatched'); }
    return answer(credited === total ? 'credited' : 'no_wire');
  }
  var verified = 0;
  var counted = new Set();
  for (var j = 0; j < linked.length; j++) {
    var p = linked[j];
    if (counted.has(p.id) || !rtmAllocation(p, proof, today)) { return answer('unmatched'); }
    counted.add(p.id);
    verified += cents(p.amount);
  }
  var byPayment = new Map(payments.map(function (p) { return [p.id, p]; }));
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var payment = byPayment.get(line.payment_id);
    var pkg = proof.packages.get(line.package_id);
    if (!verifiedAllocation(line, payment, pkg, payment && proof.bank.get(payment.bank_transaction_id), today)) { continue; }
    if (!reconciledPackage(pkg, line, proof.allocations) || counted.has(payment.id)) { return answer('unmatched'); }
    counted.add(payment.id);
    verified += cents(line.amount);
  }
  if (!verified || verified + credited > total) { return answer('unmatched', verified); }
  if (verified + credited < total) { return answer('partial', verified); }
  // A second live ledger entry would make the certificate ambiguous.
  return answer(counted.size === payments.length ? 'verified' : 'unmatched', verified);
}

export var RELEASE_COSTS_BUILD = 'v55.83-release-costs-feed';
export var RELEASE_SOURCES = ['nextrade-live', 'nextrade-staging'];

// the release asked for: trimmed, upper-cased; letters, digits and dashes only (e.g. 1002-1148). null = not a release number.
export function cleanRelease(raw) {
  var s = String(raw == null ? '' : raw).trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{2,39}$/.test(s) || !/\d/.test(s)) { return null; }
  return s;
}

// money as a string with 2 decimals ("1250.00"); never "-0.00"
export function money(v) {
  var n = Math.round((Number(v) || 0) * 100) / 100;
  if (Object.is(n, -0) || Math.abs(n) < 0.005) { n = 0; }
  return n.toFixed(2);
}

// a New York calendar date (YYYY-MM-DD). A plain date stays as it is; a timestamp is turned into the New York date.
export function nyDate(v) {
  if (v === null || v === undefined || v === '') { return null; }
  var s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { return s; }
  var d = new Date(s); if (isNaN(d.getTime())) { return null; }
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
  catch (e) { return s.substring(0, 10); }
}

// the bank a payment left from, from the bank line's institution (PNC / Chase); anything else, or no bank line = Other
export function bankWord(source) {
  var s = String(source || '');
  if (/\bpnc\b/i.test(s)) { return 'PNC'; }
  if (/chase|jp\s*morgan/i.test(s)) { return 'Chase'; }
  return 'Other';
}

// a US bill: KTC's US business (or no business set on a US-dollar bill). Egypt and any other business never leave the Hub here.
export function isUsBill(b) {
  if (!b) { return false; }
  if (b.wave_business_id) { return b.wave_business_id === US_WAVE_BUSINESS_ID; }
  return !b.currency || String(b.currency).toUpperCase() === 'USD';
}

// which lane a bill on the release goes in
export function laneOf(b) {
  if (b.shipment_direction === 'outbound' && b.bill_type === 'shipping') { return 'freight'; }
  if (b.shipment_direction === 'outbound' && b.bill_type === 'trucking') { return 'trucking'; }
  return 'unsorted';
}

// the releases a bill is on (the Hub's own link, see the top)
export function billReleases(b, index) {
  var link = (b.bill_type === 'shipping' || b.bill_type === 'trucking') ? outboundBillReleases(b, index) : { releases: splitReleases(b.release_number) };
  return (link && link.releases) || [];
}

// Determine bill eligibility independently of any bank reads. A second active
// candidate, even one awaiting validation, makes an automatic match unsafe.
export function closeCandidates(bills, warehouseRows) {
  var index = indexWarehouseShippingReferences(warehouseRows || []);
  var candidates = new Map();
  (bills || []).forEach(function (bill) {
    var role = laneOf(bill);
    if (role === 'unsorted' || bill.deleted_at || bill.record_status !== 'active' || !isUsBill(bill)) { return; }
    var links = billReleases(bill, index);
    links.forEach(function (link) {
      var release = cleanRelease(link.raw);
      if (!release) { return; }
      var key = release + '/' + role;
      var eligible = !candidates.has(key) && links.length === 1 && bill.id && bill.validation_status === 'validated' &&
        !bill.disputed && bill.currency === 'USD' && cents(bill.total_amount) && String(bill.bill_number || '').trim() &&
        String(bill.vendor_name || '').trim() && bill.attachment_path;
      candidates.set(key, eligible ? { release: release, role: role, bill: bill } : null);
    });
  });
  return Array.from(candidates.values()).filter(Boolean);
}

// the bills on this release (the same filter the answer uses; the route reads payments / credits / bank lines for these only)
export function billsOnRelease(release, bills, warehouseRows) {
  var want = relKey(cleanRelease(release));
  if (!want) { return []; }
  var index = indexWarehouseShippingReferences(warehouseRows || []);
  return (bills || []).filter(function (b) {
    if (!b || b.deleted_at || b.record_status !== 'active') { return false; } // void / deleted never leave the Hub
    if (b.shipment_direction === 'inbound' || b.shipment_direction === 'operational') { return false; }
    if (!isUsBill(b)) { return false; }
    return billReleases(b, index).some(function (r) { return r.key === want; });
  });
}

// opts: { release, bills, payments, credits: {billId: credited}, creditApps: [vendor_credit_applications rows] (the detail), warehouseRows, bankLines: {id: {bank_source, check_number, account_id}},
//         privateAccounts: {plaid_account_id: true} | null (null = could not be read: every bank reference is withheld),
//         hubUrl, now }
export function buildReleaseCosts(opts) {
  var release = cleanRelease(opts.release);
  var want = relKey(release);
  var index = indexWarehouseShippingReferences(opts.warehouseRows || []);
  // matched_by (Codex 10 Dec): bills are matched on the release number ONLY. order_id and X-Release-Source are logged, never used to
  // match, so a release number used in two warehouse sections (main and obsolete) gets the same bills in both.
  var out = { ok: true, release_number: release, matched_by: 'release_number', generated_at: new Date(opts.now || Date.now()).toISOString(), freight: [], trucking: [], unsorted: [] };
  if (!want) { return out; }
  var pays = (opts.payments || []).filter(function (p) { return p && p.voided !== true; });
  var credits = opts.credits || {};
  var creditApps = (opts.creditApps || []).filter(function (a) { return a && a.voided !== true && (a.kind || 'bill') === 'bill' && a.bill_id; }); // the same live bill credits the total counts (creditsByBill)
  var banks = opts.bankLines || {};
  var priv = opts.privateAccounts;
  var today = nyDate(out.generated_at);
  var official = new Set(closeCandidates(opts.bills, opts.warehouseRows).filter(function (c) {
    return c.release === release && opts.files && opts.files.get(c.bill.id) === 'present';
  }).map(function (c) { return c.bill.id; }));
  var hub = String(opts.hubUrl || '').replace(/\/+$/, '');
  billsOnRelease(release, opts.bills, opts.warehouseRows).forEach(function (b) {
    var rels = billReleases(b, index);
    var keys = rels.map(function (r) { return r.key; });
    var mine = pays.filter(function (p) { return p.bill_id === b.id; });
    var cr = Number(credits[b.id]) || 0;
    var bal = billOpenBalance(b, mine, cr);
    var st = billStatus(b, mine, cr);
    var wire = releaseWireStatus(b, mine, cr, opts.wireProof, today);
    var others = []; rels.forEach(function (r) { if (r.key !== want && others.indexOf(r.raw) < 0) { others.push(String(r.raw).trim().toUpperCase()); } });
    var total = Number(b.total_amount) || 0;
    var invoiced = (b.original_total_amount === null || b.original_total_amount === undefined || b.original_total_amount === '') ? total : Number(b.original_total_amount);
    var payments = mine.slice().sort(function (x, y) { return String(x.paid_date || '').localeCompare(String(y.paid_date || '')) || String(x.id).localeCompare(String(y.id)); })
      .map(function (p) {
        var line = p.bank_transaction_id ? banks[p.bank_transaction_id] || null : null;
        var hidden = !!line && (priv === null || priv === undefined || (line.account_id && priv[line.account_id] === true));
        return {
          payment_id: p.id,
          paid_on: nyDate(p.paid_date),
          amount: money(p.amount), // only the part applied to THIS bill (one Hub payment row = one bill)
          bank: line && !hidden ? bankWord(line.bank_source) : 'Other',
          reference: line && !hidden && line.check_number ? String(line.check_number).substring(0, 40) : null
        };
      });
    out[laneOf(b)].push({
      bill_id: b.id,
      vendor_name: b.vendor_name || null,
      bill_number: b.bill_number || null,
      bill_date: nyDate(b.bill_date),
      currency: String(b.currency || 'USD').toUpperCase(),
      total: money(total), // what is owed (after a vendor-agreed reduction at validation)
      invoiced_total: money(invoiced), // what the vendor invoiced
      amount_for_release: keys.length === 1 ? money(total) : null, // several releases: the Hub splits by pounds in Profitability, not here
      other_releases: others,
      validated: b.validation_status === 'validated',
      status: st === 'PAID' ? 'paid' : st === 'PARTIAL' ? 'part_paid' : 'open',
      paid_total: money(bal.paid),
      open_total: money(Math.max(0, bal.open)),
      hub_link: hub ? hub + '/?bill=' + encodeURIComponent(b.id) : null,
      // v55.83-AGB (Codex 10 Dec) — vendor credits applied to this bill, so paid_total + credited_total + open_total = total can be read
      // (bill 100, paid 80, credit 20 = paid, open 0). credits: each live application, oldest first.
      credited_total: money(cr),
      credits: creditApps.filter(function (a) { return a.bill_id === b.id; })
        .sort(function (x, y) { return String(x.applied_date || '').localeCompare(String(y.applied_date || '')) || String(x.id).localeCompare(String(y.id)); })
        .map(function (a) { return { credit_id: a.credit_id || null, applied_on: nyDate(a.applied_date), amount: money(a.amount) }; }),
      payments: payments,
      wire_status: wire.wire_status,
      wire_verified_total: wire.wire_verified_total,
      official: official.has(b.id)
    });
  });
  ['freight', 'trucking', 'unsorted'].forEach(function (k) {
    out[k].sort(function (x, y) { return String(x.bill_date || '').localeCompare(String(y.bill_date || '')) || String(x.bill_number || '').localeCompare(String(y.bill_number || '')) || String(x.bill_id).localeCompare(String(y.bill_id)); });
  });
  return out;
}
