// v55.83-VY — the records the shared funds calculation (party-funds.js) needs, read from the database in ONE place so the
// reading itself can be run in a test (Codex 13:37: "Execute the route with a mocked DB for these cases").
// Read-only: select only. var + concat (it is used by an API route).
//
// WHICH WIRE PACKAGES COUNT (Codex 13:37): a package belongs to a company's transfer either because the transfer FUNDS it
// (funding_txn_id — a funded request) or because the package is ATTACHED to that bank line (bank_transaction_id with
// funding_txn_id empty — an ordinary wire: the supported older case). Both are fetched, a package returned by both is taken
// once, and:
//   • attached  → its fee is an explicit service fee on that transfer (funding id, else the attached bank line)
//   • not sent yet and FUNDED → it reserves money on the funding transfer (the helper's own rule)
//   • not sent yet and NOT funded (an ordinary wire being prepared) → nothing: it reserves no held funds
import { partyFundsBreakdown, FUNDING_DESTINATIONS, fundingIdentity } from './party-funds';
import { readRtmJuneStart, withoutBankBalanceNotes, RTM_PARTY, RTM_START_DAY } from './rtm-june-start'; // v55.83-AKU
import { packageFingerprint, packageLabel, wireStatus, WIRE_FINGERPRINT_BILL_FIELDS } from './wire-audit';

// o: { fetchAll(buildQuery) → rows, businessId, parties, pays, bills (by id), entries, from, to }
// Returns { funds: partyFundsBreakdown(...) result, lines: the company bank lines found, requests: what was handed to the helper }.
// v55.83-XO — the ONLY error that means "starting balances are not installed yet": the table itself does not exist
// (Postgres 42P01 / PostgREST PGRST205). Everything else is a read failure.
export function isMissingOpeningsTable(err) {
  var e = err || {}; var m = String(e.message || '');
  if (e.code === '42P01' || e.code === 'PGRST205') { return true; }
  return /relation\s+"?(public\.)?party_opening_balances"?\s+does not exist/i.test(m) || /Could not find the table\s+'?(public\.)?party_opening_balances'?/i.test(m);
}
export function openingsUnavailable(err) {
  var u = new Error('the starting balances with RTM / NextTrade could not be read (' + String((err && err.message) || 'read error') + ')');
  u.code = 'XO_UNAVAILABLE'; return u;
}
export async function loadPartyFunds(db, o) {
  var fetchAll = o.fetchAll; var biz = o.businessId;
  var sel = 'id, date, posted_date, amount_abs, classification, third_party_payer, name, merchant_name, direction, transfer_group_id';
  var marked = await fetchAll(function () { return db.from('bank_transactions').select(sel).eq('wave_business_id', biz).eq('direction', 'out').not('third_party_payer', 'is', null).neq('pending', true).neq('review_status', 'duplicate').order('id', { ascending: true }); });
  var destOr = FUNDING_DESTINATIONS.map(function (d) { return 'name.ilike.%' + d.suffix + '%,merchant_name.ilike.%' + d.suffix + '%'; }).join(',');
  var byText = await fetchAll(function () { return db.from('bank_transactions').select(sel).eq('wave_business_id', biz).eq('direction', 'out').is('third_party_payer', null).neq('pending', true).neq('review_status', 'duplicate').or(destOr).order('id', { ascending: true }); });
  var lines = []; var seen = {};
  (marked || []).concat(byText || []).forEach(function (t) {
    if (seen[t.id]) { return; }
    if (!t.third_party_payer && t.transfer_group_id) { return; } // a paired transfer between KTC's own accounts is never money sent to a company
    var line = { id: t.id, date: t.posted_date || t.date, amount_abs: t.amount_abs, third_party_payer: t.third_party_payer, name: (t.name || '') + (t.merchant_name && t.merchant_name !== t.name ? ' ' + t.merchant_name : ''), direction: 'out', classification: t.classification };
    if (!fundingIdentity(line)) { return; } // the text query is wide (any "9909"); only the shared identity rule decides
    seen[t.id] = true; lines.push(line);
  });
  var ids = lines.map(function (x) { return x.id; }); var isLine = {}; ids.forEach(function (id) { isLine[id] = true; });
  var pkById = {}; var requestsComplete = true;
  for (var i = 0; i < ids.length; i += 200) {
    var part = ids.slice(i, i + 200);
    var a = await db.from('wire_packages').select('*').in('funding_txn_id', part);
    if (!a.error) { (a.data || []).forEach(function (w) { pkById[w.id] = w; }); }
    else { requestsComplete = false; }
    var b = await db.from('wire_packages').select('*').in('bank_transaction_id', part);
    if (!b.error) { (b.data || []).forEach(function (w) { pkById[w.id] = w; }); }
    else { requestsComplete = false; }
  }
  var pkIds = Object.keys(pkById); var pkLines = [];
  for (var j = 0; j < pkIds.length; j += 200) {
    var l = await fetchAll(function () {
      return db.from('wire_package_lines').select('id, package_id, bill_id, amount, is_open, payment_id')
        .in('package_id', pkIds.slice(j, j + 200)).order('id', { ascending: true });
    }).catch(function () { requestsComplete = false; return []; });
    pkLines = pkLines.concat(l || []);
  }
  var linesByPackage = new Map();
  pkLines.forEach(function (line) {
    if (!linesByPackage.has(line.package_id)) { linesByPackage.set(line.package_id, []); }
    linesByPackage.get(line.package_id).push(line);
  });
  var signedRequests = new Set(pkIds.filter(function (id) {
    var w = pkById[id];
    return w.payee_kind === 'service_provider' && w.status === 'draft' && isLine[w.funding_txn_id]
      && w.signoff1_by && w.signoff2_by && w.signoff1_by !== w.signoff2_by;
  }));
  var signedBillIds = Array.from(new Set(pkLines.filter(function (l) { return signedRequests.has(l.package_id); }).map(function (l) { return l.bill_id; })));
  var fingerprintBills = new Map();
  for (var s = 0; s < signedBillIds.length; s += 200) {
    var result = await (o.approvalDb || db).from('vendor_bills').select(WIRE_FINGERPRINT_BILL_FIELDS + ', category, disputed').in('id', signedBillIds.slice(s, s + 200));
    if (result.error) { requestsComplete = false; break; }
    (result.data || []).forEach(function (bill) { fingerprintBills.set(bill.id, bill); });
  }
  var requests = [];
  var knownPaymentIds = new Set((o.pays || []).filter(function (p) { return p.voided !== true; }).map(function (p) { return p.id; }));
  pkIds.forEach(function (id) {
    var w = pkById[id]; var funded = w.funding_txn_id && isLine[w.funding_txn_id] ? w.funding_txn_id : null;
    var attachedTo = w.bank_transaction_id && isLine[w.bank_transaction_id] ? w.bank_transaction_id : null;
    var source = funded || (w.status === 'attached' ? attachedTo : null);
    if (!source) { return; } // an ordinary wire that is not sent yet reserves nothing; a package of another line is not ours
    var lines = linesByPackage.get(id) || [];
    var approvedLines = [];
    var paidRowsMissing = funded && w.payee_kind === 'service_provider' && w.status !== 'reversed' && w.status !== 'cancelled'
      && lines.some(function (line) { return line.payment_id && !knownPaymentIds.has(line.payment_id); });
    var approvalMissing = signedRequests.has(id) && (!lines.length || lines.some(function (line) { return !fingerprintBills.has(line.bill_id); }));
    if (signedRequests.has(id) && !approvalMissing) {
      var signedLines = lines.map(function (line) { return { ...line, bill: fingerprintBills.get(line.bill_id) }; });
      if (wireStatus(w, packageFingerprint(w, signedLines)) === 'approved') { approvedLines = signedLines; }
    }
    requests.push({ id: w.id, label: packageLabel(w), approved_at: w.signoff2_at, approval_missing: approvalMissing || paidRowsMissing,
      status: w.status, funding_txn_id: source, bank_transaction_id: w.bank_transaction_id || null, fee_amount: w.fee_amount,
      sent_date: w.sent_date || w.sent_at || w.attached_at || null, lines: lines, approved_lines: approvedLines });
  });
  // v55.83-WF — the lines of the bills these transfers paid (which lines a portion covers). A failed read is said, never guessed.
  var billIds = []; (o.pays || []).forEach(function (p) { if (isLine[p.bank_transaction_id] && p.bill_id && billIds.indexOf(p.bill_id) < 0) { billIds.push(p.bill_id); } });
  var billLines = []; for (var k = 0; k < billIds.length && billLines !== null; k += 200) {
    var bl = await db.from('vendor_bill_lines').select('id, bill_id, amount').in('bill_id', billIds.slice(k, k + 200));
    if (bl.error) { billLines = null; } else { billLines = billLines.concat(bl.data || []); }
  }
  // v55.83-XO — the starting balances and the bill payments made from them (sql/v55-83-XO-starting-balance.sql). Read here so
  // every caller gets them without changing its own payment query. Before XO is installed the table is not there: no starting
  // balance, nothing else changes (openings_installed = false). A payment from a starting balance that the caller's own list
  // already has gets the balance's id; one it does not have is added (counted once: by its id).
  // (Codex 22 Nov 14:52 P2) ONLY a table that is really not there yet (XO not installed) means "no starting balance". Any other
  // failure (permission, timeout, …) throws XO_UNAVAILABLE: the caller answers 503 — never figures without the balances.
  var openings = []; var openingsInstalled = false; var pays = o.pays || [];
  var oq = await db.from('party_opening_balances').select('id, party, amount, as_of, reason, visible_to_staff, corrects_id, created_at, request_id').order('created_at', { ascending: true }).limit(5000);
  if (oq.error && !isMissingOpeningsTable(oq.error)) { throw openingsUnavailable(oq.error); }
  if (!oq.error) {
    openingsInstalled = true; openings = oq.data || [];
    if (openings.length) {
      var op;
      try { op = await fetchAll(function () { return db.from('vendor_bill_payments').select('id, bill_id, amount, paid_date, bank_transaction_id, party_opening_id, voided, method').not('party_opening_id', 'is', null).order('id', { ascending: true }); }); }
      catch (eOp) { throw openingsUnavailable(eOp); }
      var opById = {}; (op || []).forEach(function (p) { opById[p.id] = p; });
      var seenPay = {};
      pays = pays.map(function (p) { seenPay[p.id] = true; return opById[p.id] ? Object.assign({}, p, { party_opening_id: opById[p.id].party_opening_id }) : p; });
      (op || []).forEach(function (p) { if (!seenPay[p.id] && p.voided !== true) { pays.push(p); } });
      openings = withoutBankBalanceNotes(openings, pays); // v55.83-AKU: RTM's bank balance of 1 June is a note, not money to pay bills from
    }
  }
  // v55.83-XR — the bank date of each money-in line a refund arrived on (posted_date, else date): refunds are dated by it. A failed read
  // leaves the map empty; the calculation then uses the typed date and says so (refund_date_basis) — never a silent guess.
  var refundLineDates = {}; var rIds = [];
  (o.entries || []).forEach(function (e) { if (e && e.kind === 'refund' && e.bank_transaction_id && rIds.indexOf(e.bank_transaction_id) < 0) { rIds.push(e.bank_transaction_id); } });
  for (var r = 0; r < rIds.length; r += 200) {
    var rq = await db.from('bank_transactions').select('id, date, posted_date').in('id', rIds.slice(r, r + 200));
    if (rq.error) { refundLineDates = {}; break; }
    (rq.data || []).forEach(function (x) { refundLineDates[x.id] = String(x.posted_date || x.date || '').substring(0, 10) || null; });
  }
  // v55.83-AKU — RTM's count starts on 1 June 2026 with what it held for KTC that day. A failed read is said (nothing held is shown), never guessed.
  var starts = {};
  if ((o.parties || []).some(function (x) { return x && x.name === RTM_PARTY; })) {
    try { var js = await readRtmJuneStart(o.startDb || db, fetchAll, pays); if (js) { starts[RTM_PARTY] = js; } }
    catch (eJs) { starts[RTM_PARTY] = { as_of: RTM_START_DAY, failed: true }; }
  }
  var funds = partyFundsBreakdown({ starts: starts, parties: o.parties, bankLines: lines, pays: pays, bills: o.bills || {}, requests: requests, requestsComplete: requestsComplete, entries: o.entries || [], billLines: billLines, refundLineDates: refundLineDates, openings: openings, from: o.from, to: o.to });
  return { funds: funds, lines: lines, requests: requests, openings: openings, openings_installed: openingsInstalled };
}
