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

// the bills on this release (the same filter the answer uses; the route reads payments / credits / bank lines for these only)
export function billsOnRelease(release, bills, warehouseRows) {
  var want = relKey(cleanRelease(release));
  if (!want) { return []; }
  var index = indexWarehouseShippingReferences(warehouseRows || []);
  return (bills || []).filter(function (b) {
    if (!b || b.record_status !== 'active') { return false; } // void / deleted never leave the Hub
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
  var hub = String(opts.hubUrl || '').replace(/\/+$/, '');
  billsOnRelease(release, opts.bills, opts.warehouseRows).forEach(function (b) {
    var rels = billReleases(b, index);
    var keys = rels.map(function (r) { return r.key; });
    var mine = pays.filter(function (p) { return p.bill_id === b.id; });
    var cr = Number(credits[b.id]) || 0;
    var bal = billOpenBalance(b, mine, cr);
    var st = billStatus(b, mine, cr);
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
      payments: payments
    });
  });
  ['freight', 'trucking', 'unsorted'].forEach(function (k) {
    out[k].sort(function (x, y) { return String(x.bill_date || '').localeCompare(String(y.bill_date || '')) || String(x.bill_number || '').localeCompare(String(y.bill_number || '')) || String(x.bill_id).localeCompare(String(y.bill_id)); });
  });
  return out;
}
