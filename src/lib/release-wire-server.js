// Payment evidence for the management feed. Server-side only.
import { docBucket } from './bill-doc';
import { fetchAllPagesStrict } from './paged-fetch';
import { creditsByBill } from './vendor-credits';
import { applyVendorWirePaymentDates } from './vendor-wire-payment-dates';
import { isUsBill, releaseWireStatus, nyDate } from './release-costs-feed';

export async function readIn(db, table, cols, col, ids, orderBy = 'id') {
  var out = [];
  for (var i = 0; i < ids.length; i += 100) {
    var group = ids.slice(i, i + 100);
    var rows = await fetchAllPagesStrict(function (from, to) {
      return db.from(table).select(cols).in(col, group).order(orderBy).range(from, to);
    });
    out = out.concat(rows);
  }
  return out;
}

// A path alone can point at a removed or empty object. Read metadata only,
// and never hand the warehouse a file path, signed URL or storage error.
async function billDocument(db, bill) {
  var path = String(bill.attachment_path || '').trim();
  if (!path || /(^|\/)\.{1,2}(\/|$)|[?#%\\]|^\//.test(path)) { return 'missing_file'; }
  try {
    var result = await db.storage.from(docBucket(path)).info(path);
    if (result.error) {
      return Number(result.error.status || result.error.statusCode) === 404 || result.error.code === 'NoSuchKey'
        ? 'missing_file' : 'unavailable';
    }
    var data = result.data || {};
    var size = data.size == null && data.metadata ? data.metadata.size : data.size;
    return Number(size) > 0 ? 'present' : Number(size) === 0 ? 'missing_file' : 'unavailable';
  } catch (e) { return 'unavailable'; }
}

export async function documentStates(db, bills) {
  var files = new Map();
  for (var i = 0; i < bills.length; i += 8) {
    await Promise.all(bills.slice(i, i + 8).map(async function (bill) {
      files.set(bill.id, await billDocument(db, bill));
    }));
  }
  return files;
}

export async function wireProofForRelease(db, files, ids, bankIds, payments) {
  var lines = await readIn(db, 'wire_package_lines', 'id, package_id, bill_id, payment_id, amount, is_open, rtm_paid_date, rtm_file_id, rtm_confirmed_at', 'bill_id', ids);
  var pkgIds = Array.from(new Set(lines.map(function (line) { return line.package_id; }).filter(Boolean)));
  var packages = await readIn(db, 'wire_packages', 'id, status, payee_kind, approved_total, fee_amount, bank_fee, funding_txn_id, bank_transaction_id', 'id', pkgIds);
  var liveIds = payments.filter(function (p) { return p.voided === false && p.id; }).map(function (p) { return p.id; });
  var linkCols = 'id, payment_id, reconciliation_id, reversed_at';
  var matches = await readIn(db, 'rtm_bank_payment_links', linkCols, 'payment_id', liveIds);
  var recIds = Array.from(new Set(matches.filter(function (l) { return l.reversed_at === null; }).map(function (l) { return l.reconciliation_id; })));
  var recs = await readIn(db, 'rtm_bank_reconciliations', 'id, bank_transaction_id, bank_fee, reversed_at', 'id', recIds);
  var links = (await readIn(db, 'rtm_bank_payment_links', linkCols, 'reconciliation_id', recIds))
    .filter(function (l) { return l.reversed_at === null; });
  var parts = await readIn(db, 'vendor_bill_payments', 'id, bill_id, bank_transaction_id, amount, voided, paid_date', 'id',
    Array.from(new Set(links.map(function (l) { return l.payment_id; }))));
  var allBanks = Array.from(new Set(bankIds.concat(recs.concat(parts).map(function (r) { return r.bank_transaction_id; })).filter(Boolean)));
  var bank = await readIn(db, 'bank_transactions', 'id, date, posted_date, direction, pending, review_status, wave_business_id, iso_currency, amount_abs, third_party_payer, transfer_group_id, matched_invoice_id', 'id', allBanks);
  // A single debit can cover bills from many releases. Check the entire
  // allocation against the authorized amount, exposing only this bill's share.
  var allocations = await readIn(db, 'wire_package_lines', 'id, package_id, payment_id, amount, is_open', 'package_id', pkgIds);
  function keyed(row) { return [row.id, row]; }
  return { files: files, lines: lines, allocations: allocations, packages: new Map(packages.map(keyed)), bank: new Map(bank.map(keyed)),
    rtm: { links: links, records: new Map(recs.map(keyed)), payments: new Map(parts.map(keyed)) } };
}

// Management feed adapter. Pass active vendor_bills including attachment_path,
// wave_business_id, currency, validation_status, disputed and total_amount.
export async function loadVerifiedWires(db, bills) {
  var results = new Map();
  var candidates = (bills || []).filter(function (b) {
    return b && b.id && b.record_status === 'active' && !b.deleted_at && isUsBill(b) && b.currency === 'USD';
  });
  if (!candidates.length) { return results; }
  var ids = candidates.map(function (b) { return b.id; });
  var files = await documentStates(db, candidates);
  var proof = null; var payments = []; var credits = {};
  try {
    var rows = await readIn(db, 'vendor_bill_payments', 'id, bill_id, amount, paid_date, bank_transaction_id, method, voided', 'bill_id', ids);
    var live = rows.filter(function (p) { return p.voided !== true; });
    var bankIds = Array.from(new Set(live.map(function (p) { return p.bank_transaction_id; }).filter(Boolean)));
    // A truncated credit total could turn an overpayment into a verified wire.
    var applications = await readIn(db, 'vendor_credit_applications', 'id, kind, bill_id, amount, voided', 'bill_id', ids);
    credits = creditsByBill(applications);
    proof = await wireProofForRelease(db, files, ids, bankIds, live);
    payments = applyVendorWirePaymentDates(live, proof.lines.filter(function (line) {
      var pkg = proof.packages.get(line.package_id);
      return pkg && pkg.status === 'attached';
    }));
  } catch (e) { proof = null; }
  var today = nyDate(new Date().toISOString());
  candidates.forEach(function (bill) {
    var mine = payments.filter(function (p) { return p.bill_id === bill.id; });
    var credit = credits[bill.id] || 0;
    var status = releaseWireStatus(bill, mine, credit, proof, today);
    results.set(String(bill.id), { status: status.wire_status, verified: status.wire_verified_total,
      credited: proof ? credit : null, document: files.get(bill.id) });
  });
  return results;
}
