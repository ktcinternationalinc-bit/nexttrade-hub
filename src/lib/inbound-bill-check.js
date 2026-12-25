// INBOUND trucking bills: the warehouse check. Max, 20 Dec 2026: "Warehouse check is supposed to check the bill and if there is any
// discrepancy." His plan, approved the same day:
//   1. Load found: is the load on the bill in the warehouse, received and complete?
//   2. Bonded: does the bond charge on the bill match bonded / not bonded in the warehouse?
//   3. Amount: is it the trucker's usual amount for that kind of load (bonded / not bonded)? Rules staff change under Price rules.
//   4. Billed twice: does another bill, or a line of a monthly freight bill, name the same load?
// Any difference is a flag in validation, answered ✓ Validated or ✗ Disputed with a reason, the same as the outbound flags.
//
// Outbound shipping / trucking bills keep their own check (shipping-bill-check.js); nothing here changes it. This check runs only
// for a TRUCKING bill marked INBOUND (or picked Inbound while validating), never for the supplier whose monthly bill lists the loads
// (isNexpac: that bill validates as before; its lines are only used for "billed twice"). The check READS what the Hub holds — the
// stored warehouse receipts (wc_receipt_versions, wc_links, wc_ref_searches), the price rules and the other bills — and writes nothing.
// lookUpInboundLoads (a person's click) asks the warehouse for the bill's load numbers through the Warehouse check's own look-up.
// Max 24 Dec 2026 (two reports: loads that WERE in the warehouse came back as "not found", because the Hub only holds the receipts
// somebody asked for): when the Hub does not hold the load, checkInboundLoad asks the warehouse for it by itself and compares again.
//
// Rules (each reuses an existing Hub rule):
//  • The load number of the bill: the Warehouse ref typed while validating, the bill's reference, or its header number — never a
//    sale release (100x-…), which is an outbound order, not an inbound load.
//  • Load ↔ receipt: a person's confirmed link wins and a rejected one never counts; otherwise the typed reference pairs of the
//    Warehouse check (weight-check.js proposeLinks), then the auto-linker's whole-token header rule (6+ letters / digits).
//  • Received and complete: the receipt is present, not a draft, and the Hub read it whole (as bill-shipment-details indexInboundReceipts).
//  • Bonded: a bond line on the bill ("Bond", "In-bond", "Bonded") against the receipt's bonded order flag.
//  • Usual amount: an active price rule for the vendor whose words say INBOUND and BONDED / NOT BONDED (fixed amount per load),
//    compared with the bill total within the rule's allowed difference. These rules are left out of the ordinary line-by-line price
//    check. No rule = not compared, said as a note.
//  • Billed twice: another active trucking bill whose reference names the same load, or a charge line on another active bill that
//    names it (descriptionNamesReference, whole token, 6+) — counted when that other bill is validated or came in first, like the
//    outbound duplicate rule, so two open bills never both point at each other.
//  • Vendor bill for the goods (Max 20 Dec, added the same day): an active supplier bill whose reference names the load, or one a
//    person linked to the same warehouse receipt. None = an issue.
//  • The check could not run (receipts unreadable): the outbound "check unavailable" pattern — the Hub never reports a discrepancy
//    it could not check, and the bill waits for a working check before it can be validated.
// SWC-safe: var + string concatenation.
import { normText } from './bill-lines';
import { isNexpac, normRef, proposeLinks } from './weight-check';
import { descriptionNamesReference } from './inbound-bill-work-feed-server';
import { receiptsFeedConfig } from './weight-check-feed-server';
import { latestVersions, recheckWarehouse } from './weight-check-server';
import { fetchAllRows } from './profitability-load-server';
import { saleReleaseOf, mayNameSaleRelease } from './inbound-load-entry';

export var INBOUND_CHECK_BUILD = 'inbound-bill-check-v1';
export var INBOUND_MIN_REFERENCE = 6;
export var INBOUND_FLAG_PREFIX = 'shipment_inbound_';

var BOND_RX = /\b(in[\s-]?bond|bonded|bond)\b/i;
// QA 20 Dec: "Non-Bonded", "(not bonded)", "no bond", "unbonded" say the opposite — taken out before the bond words are looked for
var NOT_BOND_RX = /\b(non|not|no|un)[\s-]*(in[\s-]?)?bond(ed)?\b/gi;
function isBondCharge(l) { return !!l && BOND_RX.test(String(l.description || '').replace(NOT_BOND_RX, ' ')) && (cents(l.amount) || 0) > 0; }
var TRUE_V = [true, 1, '1'];
var FALSE_V = [false, 0, '0'];

function text(v) { return v == null ? '' : String(v).trim(); }
function cents(v) { if (v === '' || v == null) { return null; } var n = Number(v); return isFinite(n) ? Math.round(n * 100) : null; }
function dollars(c) { return '$' + (Math.abs(Number(c) || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function flag(code, words, extra) { return Object.assign({ code: INBOUND_FLAG_PREFIX + code, text: words }, extra || {}); }
function receiptOrder(bill) { return String(bill.created_at || bill.bill_date || '') + '|' + String(bill.id); }
function nameOf(v) { return v && typeof v === 'object' ? text(v.name) : text(v); }
function quoted(s) { return '“' + String(s).substring(0, 160) + '”'; }

// NexPac's own bills keep validating as before (its monthly freight bill lists many loads, one per line: those lines are used
// only to see whether a load is billed twice)
export function isInboundTruckingBill(bill) {
  return !!bill && bill.bill_type === 'trucking' && bill.shipment_direction === 'inbound' && !isNexpac(bill.vendor_name);
}

// the bill's load numbers, in the order a person would trust them: typed in validation, the bill reference, the header number
export function billLoadReferences(bill) {
  var out = []; var seen = {};
  [['warehouse_reference', bill && bill.warehouse_reference], ['other_reference', bill && bill.other_reference], ['release_number', bill && bill.release_number]].forEach(function (p) {
    var raw = text(p[1]); var norm = normRef(raw);
    if (!raw || raw.length > 160 || !norm || saleReleaseOf(raw) || seen[norm]) { return; }
    seen[norm] = true; out.push({ field: p[0], raw: raw, norm: norm });
  });
  return out;
}
export function billSaleReleases(bill) {
  var out = [];
  [bill && bill.warehouse_reference, bill && bill.other_reference, bill && bill.release_number].forEach(function (v) { var s = saleReleaseOf(v); if (s && out.indexOf(s) < 0) { out.push(s); } });
  return out;
}

// true = the bill charges a bond, false = it has lines and none is a bond, null = no lines to tell
export function billChargesBond(lines) {
  var ls = (lines || []).filter(function (l) { return l && l.line_kind !== 'commission'; });
  if (!ls.length) { return null; }
  return ls.some(isBondCharge);
}
function bondLines(lines) {
  return (lines || []).filter(isBondCharge);
}

export function receiptBonded(r) {
  var v = r && r.is_bonded_order;
  return TRUE_V.indexOf(v) >= 0 ? true : FALSE_V.indexOf(v) >= 0 ? false : null;
}
// lines scanned in = the warehouse's log rows; null = not said. Never the item count: on live it is 0 on most receipts that do have
// scanned lines (130 of 215 on 20 Dec), so it would call real loads "not received"
function scannedCount(r) {
  var v = r && r.log_count != null && r.log_count !== '' ? r.log_count : null;
  return v == null || !isFinite(Number(v)) ? null : Number(v);
}
// QA 20 Dec: a finished receipt with nothing scanned in is not a received load
export function receiptReady(r) {
  return !!r && !r.missing && r.state === 'present' && r.read_complete === true && TRUE_V.indexOf(r.is_draf) < 0 && scannedCount(r) !== 0;
}
function receiptWhyCode(r) {
  if (!r || r.missing) { return 'not_in_copy'; }
  if (r.state !== 'present') { return 'removed'; }
  if (TRUE_V.indexOf(r.is_draf) >= 0) { return 'draft'; }
  if (scannedCount(r) === 0 && r.read_complete === true) { return 'nothing_scanned'; }
  return 'not_read_whole';
}
function receiptWhy(r) {
  if (!r || r.missing) { return 'is linked to this bill but is not in the Hub’s copy of the warehouse receipts'; }
  if (r.state !== 'present') { return 'is marked removed in the warehouse'; }
  if (TRUE_V.indexOf(r.is_draf) >= 0) { return 'is still a draft in the warehouse (not finished)'; }
  if (scannedCount(r) === 0 && r.read_complete === true) { return 'has nothing scanned in yet'; }
  return 'was not read completely by the Hub';
}
export function receiptSummary(r) {
  return {
    receipt_id: String(r.id), reference: text(r.reference_number) || null, supplier: nameOf(r.supplier) || null, warehouse: nameOf(r.warehouse) || null,
    received: text(r.receipt_date).substring(0, 10) || null, bonded: receiptBonded(r), items: r.item_count == null || r.item_count === '' ? null : Number(r.item_count),
    rows: r.log_count == null || r.log_count === '' ? null : Number(r.log_count),
    draft: TRUE_V.indexOf(r.is_draf) >= 0, complete: r.read_complete === true, ready: receiptReady(r),
  };
}
// true = this receipt is the load that the number names (the same rule as the Check warehouse button)
export function loadIsNumber(load, raw) {
  var own = text(load && load.reference); var n = text(raw);
  return !!own && !!n && (descriptionNamesReference(own, n, INBOUND_MIN_REFERENCE) || descriptionNamesReference(n, own, INBOUND_MIN_REFERENCE));
}
function receiptWords(s) {
  return 'receipt ' + s.receipt_id + (s.reference ? ' (' + s.reference + ')' : '') + (s.supplier ? ', ' + s.supplier : '') + (s.received ? ', received ' + s.received : '') +
    (s.bonded === true ? ', bonded' : s.bonded === false ? ', not bonded' : '') +
    (s.rows ? ', ' + s.rows + ' line' + (s.rows === 1 ? '' : 's') + ' scanned in' : s.items ? ', ' + s.items + ' item' + (s.items === 1 ? '' : 's') : '');
}

// ── Price rules: the usual amount of one inbound load ─────────────────────────────────────────────────────────────────────────────
// A rule is an inbound-load rate when its words say INBOUND and BONDED or NOT BONDED (NON BONDED, NONBONDED, UNBONDED).
export function inboundRateKind(rule) {
  if (!rule) { return null; }
  var w = String(rule.item_match == null ? '' : rule.item_match).toUpperCase(); // raw words: normText drops text in brackets (QA 20 Dec)
  if (!/\bINBOUND\b/.test(w)) { return null; }
  if (/\b(NOT|NON|UN|NO)[\s-]*BOND(ED)?\b/.test(w)) { return 'not_bonded'; }
  if (/\bBONDED\b/.test(w)) { return 'bonded'; }
  return null;
}
// only a rule the inbound check really uses is kept out of the line-by-line check (QA 20 Dec: never a rule checked nowhere)
export function isInboundRateRule(rule) {
  return !!inboundRateKind(rule) && (!rule.bill_type || rule.bill_type === 'trucking') && rule.expected_amount != null && rule.expected_amount !== '';
}
// a vendor's words inside a vendor name, word for word (QA 20 Dec: "AMB" is not inside "Cambridge")
function vendorHas(name, words) { var m = normText(words); return !m || (' ' + normText(name) + ' ').indexOf(' ' + m + ' ') >= 0; }
// the most specific active rule of each kind for this bill: its vendor (longest name wins) beats a rule for any vendor
export function inboundRates(rules, bill) {
  var best = { bonded: null, not_bonded: null };
  var vendor = normText(bill && bill.vendor_name);
  (rules || []).forEach(function (r) {
    var kind = inboundRateKind(r);
    if (!kind || r.active === false || r.expected_amount == null || r.expected_amount === '') { return; }
    if (r.bill_type && r.bill_type !== 'trucking') { return; }
    var m = normText(r.vendor_match);
    if (m && !vendorHas(vendor, m)) { return; }
    var cur = best[kind];
    if (!cur || m.length > normText(cur.vendor_match).length) { best[kind] = r; }
  });
  return best;
}
export function hasInboundRates(rules, bill) { var r = inboundRates(rules, bill); return !!(r.bonded || r.not_bonded); }
// the direction the validation panel SUGGESTS for a bill with none: Inbound for a trucker with usual inbound-load amounts, unless one of
// the bill's numbers may be a sale release (any spelling), the last check matched a Warehouse order or an estimate, or the bill is marked
// another type. A suggestion only: nothing is picked or saved until a person clicks it.
export function suggestInbound(rules, bill) {
  if (!bill || bill.shipment_direction || (bill.bill_type && bill.bill_type !== 'trucking') || isNexpac(bill.vendor_name)) { return null; }
  if ([bill.release_number, bill.other_reference, bill.warehouse_reference, (bill.validation_draft || {}).warehouse_reference].some(mayNameSaleRelease) || goesOut(bill.price_check)) { return null; }
  return hasInboundRates(rules, bill) ? 'inbound' : null;
}
// a check that proves a truck going OUT: a Warehouse order was matched (also one that only the container or the invoice number points to),
// or an estimate was found for it. c = a stored check or a fresh one
export function goesOut(c) {
  var x = c || {};
  return [x.orders, x.shipment_orders, x.comparisons, x.shipment_comparisons].some(function (l) { return Array.isArray(l) && l.length > 0; }) || !!(x.estimate || x.shipment_estimate) ||
    (Array.isArray(x.flags) && x.flags.some(function (f) { return f && f.code === 'shipment_order_conflict'; }));
}

// Which check a bill gets (QA 20 Dec: bills outside the check were skipped silently):
//  'inbound'      trucking + inbound (not the NexPac monthly bill) — the warehouse check
//  'assumed'      the vendor has usual inbound-load amounts under Price rules (so its bills are inbound trucking) and the bill's type
//                 and direction are not picked yet (or only one of them, the right one) — checked as inbound, said in a note
//  'type_differs' that vendor, but the bill is marked another type, or outbound / operational — an issue, answered like the others
//  'monthly'      the NexPac monthly freight bill (trucking): its lines are looked up on the other trucking bills (billed twice)
//  null           everything else — no change
export function inboundCheckScope(bill, rules) {
  if (!bill) { return null; }
  if (isNexpac(bill.vendor_name)) { return bill.bill_type === 'trucking' ? 'monthly' : null; }
  if (isInboundTruckingBill(bill)) { return 'inbound'; }
  if (!hasInboundRates(rules, bill)) { return null; }
  var t = bill.bill_type || null; var d = bill.shipment_direction || null;
  if ((t === null || t === 'trucking') && (d === null || d === 'inbound')) { return 'assumed'; }
  return 'type_differs';
}
var TYPE_WORDS = { trucking: 'Trucking', shipping: 'Shipping', bonded_brokerage: 'Bonded / brokerage', supplier: 'Supplier', other_services: 'Other services' };
// received = the warehouse receipts (receiptSummary) that name the load number of a bill marked Outbound: then the warehouse itself says
// the goods came IN, and the issue says that instead of asking about a Warehouse order (Max 24 Dec 2026)
export function typeDiffersFlag(bill, received) {
  var t = bill.bill_type || null; var d = bill.shipment_direction || null;
  var marked = [t ? (TYPE_WORDS[t] || t) : null, d ? d.charAt(0).toUpperCase() + d.slice(1) : null].filter(Boolean).join(' · ');
  if (received && received.length) {
    return flag('type_differs', 'This bill is marked ' + marked + ', but its load came IN to the warehouse: ' + received.map(receiptWords).join('; ') + '. Pick ' + (t === 'trucking' ? '' : 'Trucking and ') + 'Inbound in step 2. If the truck really took goods out to a customer, say why and put the sale release (100x-…) on the bill.',
      { rule_id: (t || 'none') + ':' + (d || 'none') + ':' + received.map(function (r) { return r.receipt_id; }).join(',') });
  }
  return flag('type_differs', 'Price rules have the usual inbound-load amounts for ' + (text(bill.vendor_name) || 'this vendor') + ', so its bills are inbound trucking, but this bill is marked ' + (marked || 'differently') + '. If it is an inbound truck, pick Trucking and Inbound in step 2 so the warehouse check runs; if not, say why.',
    { rule_id: (t || 'none') + ':' + (d || 'none') });
}

function rateWords(rule) {
  return 'price rule: ' + (rule.vendor_match || 'any vendor') + ' ' + quoted(rule.item_match) + ', ±' + Number(rule.tolerance_pct == null ? 0 : rule.tolerance_pct) + '% allowed';
}

// ── 1. which warehouse receipt(s) this bill is for ──────────────────────────────────────────────────────────────────────────────
export function inboundLoadCandidates(bill, refs, receipts, links) {
  var latest = {};
  (links || []).forEach(function (l) {
    if (!l || String(l.bill_id) !== String(bill.id)) { return; }
    var k = String(l.receipt_id);
    if (!latest[k] || String(latest[k].at || '') <= String(l.at || '')) { latest[k] = l; }
  });
  var byId = {}; (receipts || []).forEach(function (r) { byId[String(r.id)] = r; });
  var confirmed = Object.keys(latest).filter(function (k) { return latest[k].state === 'confirmed'; }).sort();
  if (confirmed.length) { return { via: 'link', receipts: confirmed.map(function (k) { return byId[k] || { id: k, missing: true }; }) }; }
  var found = {};
  (refs || []).forEach(function (ref) {
    var probe = Object.assign({}, bill, { other_reference: ref.raw });
    (receipts || []).forEach(function (r) {
      var k = String(r.id);
      if (latest[k] && latest[k].state === 'rejected') { return; }
      if (proposeLinks(probe, [r]).candidates.length) { found[k] = r; }
    });
  });
  // none by the typed pairs: the auto-linker's header rule (inbound-autolink-server headerNamesReference) — the load number and the
  // receipt's Reference No name each other as a whole run of letters / digits, either way round, 6+ long ("12345678" = "12345678 - Yard B")
  if (!Object.keys(found).length) {
    (refs || []).forEach(function (ref) {
      (receipts || []).forEach(function (r) {
        var k = String(r.id); var own = text(r.reference_number);
        if (!own || r.state === 'removed' || (latest[k] && latest[k].state === 'rejected')) { return; }
        if (descriptionNamesReference(own, ref.raw, INBOUND_MIN_REFERENCE) || descriptionNamesReference(ref.raw, own, INBOUND_MIN_REFERENCE)) { found[k] = r; }
      });
    });
  }
  return { via: 'reference', receipts: Object.keys(found).sort().map(function (k) { return found[k]; }) };
}

// ── the check itself (pure): ctx = { receipts, links, rules, otherBills, namingLines, searches, copyUpdated, supplierBills, supplierLinks } ───────────────────────
// searches: the Hub's earlier look-ups of a load number in the warehouse (wc_ref_searches: ref_norm, found, at) · copyUpdated: when
// the Hub last stored a warehouse receipt — so "not found" says whether the warehouse was asked, never more than the Hub knows
// otherBills: other ACTIVE bills (any type; only not-disputed trucking bills are compared) · namingLines: [{ bill, line }] lines of
// other active bills (the server reads the ones whose words contain a load number of this bill)
export function compareInboundBill(bill, lines, ctx) {
  var c = ctx || {};
  var flags = []; var notes = [];
  var refs = billLoadReferences(bill);
  var sales = billSaleReleases(bill);
  var result = { build: INBOUND_CHECK_BUILD, flags: flags, notes: notes, references: refs.map(function (r) { return r.raw; }), load: null, loads: [], bonded_on_bill: billChargesBond(lines), comparisons: [], checked: 0 };
  var amount = cents(bill.total_amount);

  // 1. load found, received and complete
  var cand = inboundLoadCandidates(bill, refs, c.receipts || [], c.links || []);
  var ready = cand.receipts.filter(receiptReady);
  var waiting = cand.receipts.filter(function (r) { return !receiptReady(r); });
  result.loads = cand.receipts.filter(function (r) { return !r.missing; }).map(receiptSummary);
  var refWords = refs.map(function (r) { return r.raw; }).join(', ');
  if (!refs.length && cand.via !== 'link') {
    flags.push(flag('no_reference', sales.length
      ? 'This inbound trucking bill names sale release ' + sales.join(', ') + ', which is an outbound order, not a warehouse load. If the truck delivered to a customer, mark the bill Outbound; if it brought goods in, type the load number in “Load number” in the warehouse load box (step 1) and press “Find the load in the warehouse & compare”.'
      : 'This inbound trucking bill names no load number, so the Hub cannot find the load in the warehouse or its vendor bill. Find the load number on the bill itself (open the PDF) or on the warehouse Scan In screen by the delivery date, type it in “Load number” in the warehouse load box (step 1) and press “Find the load in the warehouse & compare”. Or say how you know which load it is.',
      { rule_id: sales.length ? 'sale:' + sales.map(normRef).join(',') : 'none' }));
  } else if (!cand.receipts.length) {
    var asked = (c.searches || []).filter(function (s) { return s && refs.some(function (r) { return r.norm === s.ref_norm; }); })
      .sort(function (a, b) { return String(b.at || '').localeCompare(String(a.at || '')); })[0];
    var none = !!asked && Number(asked.found) === 0;
    flags.push(flag('load_not_found', none
      ? 'The warehouse had no receipt with exactly this number (' + refWords + ') when the Hub last asked (' + text(asked.at).substring(0, 10) + '). Check the number on the bill and on the warehouse Scan In screen; if the number was wrong, type the right one in “Load number” (step 1) and press the button again.'
      : 'The Hub has not read load ' + refWords + ' from the warehouse yet' + (c.copyUpdated ? ' (its copy of the warehouse receipts was last updated ' + text(c.copyUpdated).substring(0, 10) + ')' : '') + '. Press “Find the load in the warehouse & compare” in the warehouse load box (step 1) to ask the warehouse. If it is still not found, look it up on the warehouse Scan In screen and say what you found: received or not, bonded or not.',
      { rule_id: refs.map(function (r) { return r.norm; }).join(',') + ':' + (none ? 'warehouse_has_none' : 'not_read_yet'), missing: none ? 'warehouse_has_none' : 'not_read_yet' }));
  } else if (!ready.length) {
    flags.push(flag('not_received', waiting.map(function (r) { return 'Load ' + (text(r.reference_number) || refWords) + ' — warehouse receipt ' + String(r.id) + ' ' + receiptWhy(r) + '.'; }).join(' ') + ' Check the load is fully received before validating.',
      { rule_id: waiting.map(function (r) { return String(r.id) + ':' + receiptWhyCode(r); }).join(',') }));
  } else if (ready.length > 1) {
    flags.push(flag('load_several', 'The bill’s load number ' + (refWords || '(from the links)') + ' matches ' + ready.length + ' warehouse receipts: ' + ready.map(function (r) { return receiptWords(receiptSummary(r)); }).join('; ') + '. Check which load this bill is for: type that receipt’s full reference in “Load number” (step 1) and press the button again, or say which one it is.',
      { rule_id: ready.map(function (r) { return String(r.id); }).join(',') }));
  } else {
    result.load = receiptSummary(ready[0]);
    result.checked++;
    notes.push({ code: 'INBOUND_LOAD_FOUND', text: 'Warehouse: ' + receiptWords(result.load) + '.' });
  }

  // 2. bonded on the bill = bonded in the warehouse
  var whStates = ready.map(receiptBonded);
  var whBond = whStates.length && whStates.every(function (s) { return s === whStates[0]; }) ? whStates[0] : null;
  var billBond = result.bonded_on_bill;
  var loadName = result.load ? (result.load.reference || ('receipt ' + result.load.receipt_id)) : refWords;
  if (ready.length === 1 && whBond === null) { notes.push({ code: 'INBOUND_BOND_UNKNOWN', text: 'The warehouse receipt does not say whether the load is bonded, so the bond charge was not compared.' }); }
  if (billBond === null && ready.length) { notes.push({ code: 'INBOUND_NO_LINES', text: 'The bill has no lines yet, so its bond charge and its charges could not be read. Add the lines to compare them.' }); }
  if (ready.length && whBond !== null && billBond !== null) {
    result.checked++;
    if (billBond !== whBond) {
      var bl = bondLines(lines);
      flags.push(flag('bond_differs', billBond
        ? 'The bill charges a bond (' + bl.map(function (l) { return text(l.description) + ' ' + dollars(cents(l.amount)); }).join(', ') + ') but the warehouse has load ' + loadName + ' as NOT bonded.'
        : 'The warehouse has load ' + loadName + ' as a BONDED order, but the bill has no bond charge.',
        { rule_id: ready.map(function (r) { return String(r.id); }).join(',') + ':' + (billBond ? 'bond_billed' : 'bond_not_billed') }));
    }
  }

  // 3. the usual amount for this load (Price rules)
  var kind = whBond !== null ? whBond : billBond;
  var basis = whBond !== null ? 'the warehouse' : 'the bill’s own lines';
  var rates = inboundRates(c.rules || [], bill);
  if (bill.currency && bill.currency !== 'USD') {
    notes.push({ code: 'INBOUND_NOT_USD', text: 'The bill is in ' + bill.currency + ', so it was not compared with the usual US-dollar amount.' });
  } else if (!rates.bonded && !rates.not_bonded) {
    notes.push({ code: 'INBOUND_NO_RATE', text: 'No usual amount is set for ' + (text(bill.vendor_name) || 'this vendor') + ' inbound loads under Price rules, so the amount was not compared.' });
  } else if (kind === null) {
    notes.push({ code: 'INBOUND_BOND_UNKNOWN_AMOUNT', text: 'Neither the warehouse nor the bill says whether the load is bonded, so the usual amount was not compared.' });
  } else {
    var rule = kind ? rates.bonded : rates.not_bonded;
    if (!rule) {
      notes.push({ code: 'INBOUND_NO_RATE', text: 'No usual amount is set for a ' + (kind ? 'bonded' : 'not bonded') + ' ' + (text(bill.vendor_name) || '') + ' load under Price rules, so the amount was not compared.' });
    } else if (amount !== null) {
      var expected = cents(rule.expected_amount);
      var within = function (rl) { var e = cents(rl.expected_amount); return Math.abs(amount - e) <= Math.max(0, Math.round(Math.abs(e) * Math.max(0, Number(rl.tolerance_pct == null ? 0 : rl.tolerance_pct)) / 100)); };
      result.checked++;
      result.comparisons.push({ source: 'Usual ' + (kind ? 'bonded' : 'not bonded') + ' load (' + (text(rule.vendor_match) || 'any vendor') + ')', expected: expected / 100, actual: amount / 100, rule_id: rule.id });
      // QA 20 Dec — one cause, one issue: when the bond charge already differs from the warehouse and the amount is exactly the usual
      // amount for the load AS BILLED (bonded / not bonded), the bond issue says it all
      var asBilled = billBond === null ? null : (billBond ? rates.bonded : rates.not_bonded);
      var bondExplains = flags.some(function (f) { return f.code === INBOUND_FLAG_PREFIX + 'bond_differs'; }) && !!asBilled && billBond !== kind && within(asBilled);
      if (bondExplains) {
        notes.push({ code: 'INBOUND_AMOUNT_AS_BILLED', text: 'The amount ' + dollars(amount) + ' is the usual one for a ' + (billBond ? 'bonded' : 'not bonded') + ' load, as billed; the bond issue above is the difference.' });
      } else if (!within(rule)) {
        var lineList = (lines || []).filter(function (l) { return l && l.line_kind !== 'commission'; }).map(function (l) { return text(l.description) + ' ' + dollars(cents(l.amount)); }).join(' · ');
        flags.push(flag('amount_differs', 'Billed ' + dollars(amount) + ' for a ' + (kind ? 'bonded' : 'not bonded') + ' load (bonded or not: from ' + basis + '); the usual amount is ' + dollars(expected) + ' (' + (amount > expected ? '+' : '−') + dollars(amount - expected) + ').' +
          (lineList ? ' Lines: ' + lineList + '.' : '') + ' [' + rateWords(rule) + ']',
          { rule_id: String(rule.id) + ':' + (kind ? 'bonded' : 'not_bonded') + ':' + amount, expected: expected / 100, actual: amount / 100 }));
      }
    }
  }

  // 4. the same load billed twice
  var loadRefs = []; var seenL = {};
  function addRef(raw) { var r = text(raw); var n = normRef(r); if (!r || n.length < INBOUND_MIN_REFERENCE || seenL[n]) { return; } seenL[n] = true; loadRefs.push({ raw: r, norm: n }); }
  refs.forEach(function (r) { addRef(r.raw); });
  ready.concat(waiting).forEach(function (r) { if (!r.missing) { addRef(r.reference_number); } });
  var ownNo = normRef(bill.bill_number); var ownNoRaw = text(bill.bill_number);
  var vendorN = normText(bill.vendor_name);
  var sameVendor = function (o) { var v = normText(o && o.vendor_name); return !!v && !!vendorN && (v === vendorN || vendorHas(v, vendorN) || vendorHas(vendorN, v)); };
  if (loadRefs.length || ownNo.length >= 5) {
    var mine = receiptOrder(bill);
    var counts = function (other) { return other.validation_status === 'validated' || receiptOrder(other) < mine; };
    var hits = []; var hitKeys = {};
    (c.otherBills || []).forEach(function (o) {
      if (!o || String(o.id) === String(bill.id) || o.record_status !== 'active' || o.disputed === true) { return; }
      if (o.bill_type !== 'trucking' && !sameVendor(o)) { return; } // QA 20 Dec: the same trucker's second bill counts whatever its type
      if (o.shipment_direction === 'outbound' || o.shipment_direction === 'operational') { return; }
      var heads = billLoadReferences(o);
      var lr = loadRefs.filter(function (L) { return heads.some(function (h) { return h.norm === L.norm || descriptionNamesReference(h.raw, L.raw, INBOUND_MIN_REFERENCE) || descriptionNamesReference(L.raw, h.raw, INBOUND_MIN_REFERENCE); }); })[0];
      if (!lr || !counts(o)) { return; }
      var k = 'bill:' + o.id; if (hitKeys[k]) { return; } hitKeys[k] = true;
      hits.push({ key: k, load: lr.raw, words: (text(o.vendor_name) || 'a vendor') + ' bill ' + (text(o.bill_number) || '(no number)') + ' (' + dollars(cents(o.total_amount)) + (o.validation_status === 'validated' ? ', validated' : '') + ')' });
    });
    (c.namingLines || []).forEach(function (x) {
      var o = x && x.bill; var l = x && x.line;
      if (!o || !l || String(o.id) === String(bill.id) || o.record_status !== 'active' || o.disputed === true) { return; }
      if (l.line_kind && l.line_kind !== 'charge') { return; }
      if (o.bill_type && o.bill_type !== 'trucking' && o.bill_type !== 'shipping') { return; } // a goods / customs bill line is not freight
      var desc = String(l.description || '');
      var lr = loadRefs.filter(function (L) { return descriptionNamesReference(desc, L.raw, INBOUND_MIN_REFERENCE); })[0];
      // QA 20 Dec: no load number on the bill — its own invoice number on another bill's freight line names it too
      if (!lr && ownNo.length >= 5 && descriptionNamesReference(desc, ownNoRaw, 5)) { lr = { raw: ownNoRaw, own: true }; }
      if (!lr) { return; } // QA 20 Dec: a line counts whatever its bill's date or status (the monthly bill often comes later)
      var k = 'line:' + (l.id || (o.id + '#' + l.line_no)); if (hitKeys[k]) { return; } hitKeys[k] = true;
      hits.push({ key: k, load: lr.raw, own: lr.own === true, words: (text(o.vendor_name) || 'a vendor') + ' bill ' + (text(o.bill_number) || '(no number)') + ' line ' + (l.line_no || '?') + ' ' + quoted(text(l.description)) + ' (' + dollars(cents(l.amount)) + (o.validation_status === 'validated' ? ', validated' : '') +
        (o.shipment_direction === 'outbound' ? ', marked Outbound' : o.shipment_direction === 'operational' ? ', marked Operational' : '') + ')' }); // the line itself names the load that came in, so it counts whatever its bill is marked, and the mark is said
    });
    result.checked++;
    if (hits.length) {
      flags.push(flag('billed_twice', (hits[0].own ? 'This bill (invoice ' + hits[0].load + ')' : 'Load ' + hits[0].load) + ' is also billed on ' + hits.map(function (h) { return h.words; }).join('; ') + '. Check that this load is not paid twice.',
        { rule_id: hits.map(function (h) { return h.key; }).sort().join(','), actual: amount === null ? undefined : amount / 100 }));
    }
  }

  // 5. the vendor bill for the goods on this load. Max, 20 Dec 2026: "Inbound bill from trucking should have corresponding associated
  // vendor bill as one of checks." An active SUPPLIER bill whose reference names the load (the same whole-number rule), or one a person
  // linked to the same warehouse receipt (Warehouse check link, latest answer wins). None = an issue, answered like the others.
  result.vendor_bills = [];
  if (loadRefs.length) {
    var receiptIds = ready.concat(waiting).filter(function (r) { return !r.missing; }).map(function (r) { return String(r.id); });
    var lastLink = {};
    (c.supplierLinks || []).forEach(function (l) { if (!l) { return; } var k = String(l.bill_id) + '|' + String(l.receipt_id); if (!lastLink[k] || String(lastLink[k].at || '') <= String(l.at || '')) { lastLink[k] = l; } });
    var vbSeen = {};
    (c.supplierBills || []).forEach(function (o) {
      if (!o || String(o.id) === String(bill.id) || o.record_status !== 'active' || o.bill_type !== 'supplier' || vbSeen[o.id] || sameVendor(o)) { return; } // QA 20 Dec: never the trucker's own bill
      var heads = billLoadReferences(o);
      var byRef = loadRefs.some(function (L) { return heads.some(function (h) { return h.norm === L.norm || descriptionNamesReference(h.raw, L.raw, INBOUND_MIN_REFERENCE) || descriptionNamesReference(L.raw, h.raw, INBOUND_MIN_REFERENCE); }); });
      var byLink = receiptIds.some(function (rid) { var l = lastLink[String(o.id) + '|' + rid]; return !!l && l.state === 'confirmed'; });
      if (!byRef && !byLink) { return; }
      vbSeen[o.id] = true;
      result.vendor_bills.push({ id: o.id, vendor: text(o.vendor_name) || null, bill_number: text(o.bill_number) || null, total: cents(o.total_amount) === null ? null : cents(o.total_amount) / 100,
        validation_status: o.validation_status || null, disputed: o.disputed === true, via: byRef ? 'reference' : 'link' });
    });
    result.checked++;
    var vbLoad = loadRefs[0].raw;
    if (!result.vendor_bills.length) {
      flags.push(flag('no_vendor_bill', 'No vendor bill for the goods on load ' + vbLoad + ' is in the Hub yet: no supplier bill names this load number, and none is linked to the same warehouse receipt (Bills → Warehouse check). The supplier may not have billed it yet. Check it was billed, or say why there is none.',
        { rule_id: loadRefs.map(function (L) { return L.norm; }).join(',') }));
    } else {
      notes.push({ code: 'INBOUND_VENDOR_BILL', text: 'Vendor bill for the goods on load ' + vbLoad + ': ' + result.vendor_bills.map(function (v) { return (v.vendor || 'a vendor') + ' bill ' + (v.bill_number || '(no number)') + (v.total === null ? '' : ' (' + dollars(Math.round(v.total * 100)) + (v.validation_status === 'validated' ? ', validated' : '') + (v.disputed ? ', disputed' : '') + ')'); }).join('; ') + '.' });
    }
  }
  return result;
}

// ── the NexPac monthly freight bill (QA 20 Dec): its freight lines name loads (and the trucker's invoice numbers). A load that is also
// billed on a trucking bill of its own → billed twice, whichever bill came first or was validated (a validated bill is never checked
// again, so the later monthly bill has to say it). Pure: otherBills = active trucking bills whose header or number names a line's number.
export function freightLineTokens(desc) {
  var out = [];
  (String(desc == null ? '' : desc).toUpperCase().match(/[A-Z0-9]+/g) || []).forEach(function (t) { if (t.length >= INBOUND_MIN_REFERENCE && /\d/.test(t) && out.indexOf(t) < 0) { out.push(t); } });
  return out;
}
export function compareMonthlyFreightBill(bill, lines, otherBills) {
  var flags = []; var hits = []; var seen = {};
  (lines || []).forEach(function (l) {
    if (!l || (l.line_kind && l.line_kind !== 'charge')) { return; }
    var toks = freightLineTokens(l.description);
    if (!toks.length) { return; }
    (otherBills || []).forEach(function (o) {
      if (!o || String(o.id) === String(bill.id) || o.record_status !== 'active' || o.disputed === true || o.bill_type !== 'trucking' || isNexpac(o.vendor_name)) { return; }
      if (o.shipment_direction === 'outbound' || o.shipment_direction === 'operational') { return; }
      var heads = billLoadReferences(o).map(function (h) { return h.raw; }); if (text(o.bill_number)) { heads.push(text(o.bill_number)); }
      var tok = toks.filter(function (t) { return heads.some(function (h) { return normRef(h) === t || descriptionNamesReference(h, t, INBOUND_MIN_REFERENCE); }); })[0];
      if (!tok) { return; }
      var k = 'mline:' + (l.id || l.line_no) + '>bill:' + o.id; if (seen[k]) { return; } seen[k] = true;
      hits.push({ key: k, words: 'line ' + (l.line_no || '?') + ' ' + quoted(text(l.description)) + ' (' + dollars(cents(l.amount)) + ') names ' + tok + ', also billed on ' + (text(o.vendor_name) || 'a vendor') + ' bill ' + (text(o.bill_number) || '(no number)') + ' (' + dollars(cents(o.total_amount)) + (o.validation_status === 'validated' ? ', validated' : '') + ')' });
    });
  });
  if (hits.length) {
    flags.push(flag('billed_twice', 'This monthly freight bill has loads that are also billed on their own: ' + hits.map(function (h) { return h.words; }).join('; ') + '. Check that these loads are not paid twice.',
      { rule_id: hits.map(function (h) { return h.key; }).sort().join(',') }));
  }
  return { build: INBOUND_CHECK_BUILD, monthly: true, flags: flags, notes: [], checked: 1, hits: hits.length };
}
export async function checkMonthlyFreightBill(db, bill, lines) {
  var tokens = [];
  (lines || []).forEach(function (l) { if (l && (!l.line_kind || l.line_kind === 'charge')) { freightLineTokens(l.description).forEach(function (t) { if (tokens.indexOf(t) < 0) { tokens.push(t); } }); } });
  if (!tokens.length) { return null; }
  var others = []; var seenB = {};
  for (var i = 0; i < tokens.length; i += 20) {
    var part = tokens.slice(i, i + 20); var filt = [];
    part.forEach(function (t) { ['bill_number', 'other_reference', 'warehouse_reference', 'release_number'].forEach(function (f) { filt.push(f + '.ilike.%' + t + '%'); }); });
    var rows = await fetchAllRows(function () { return db.from('vendor_bills').select('id, bill_number, vendor_name, created_at, total_amount, bill_type, shipment_direction, release_number, other_reference, warehouse_reference, validation_status, record_status, disputed')
      .eq('record_status', 'active').eq('bill_type', 'trucking').neq('id', bill.id).or(filt.join(',')).order('id'); });
    rows.forEach(function (b) { if (!seenB[b.id]) { seenB[b.id] = true; others.push(b); } });
  }
  return compareMonthlyFreightBill(bill, lines, others);
}

// every stored receipt version's reference keys (no receipt contents) — read once per batch when a cache object is given
async function receiptKeyRows(db, source, cache) {
  if (cache && cache.keyRows && cache.source === source) { return cache.keyRows; }
  var rows = await fetchAllRows(function () { return db.from('wc_receipt_versions').select('receipt_id, refs, fetched_at').eq('source', source).order('id'); });
  // code review 20 Dec: the reader stops at 40,000 rows (today a few hundred) — never cut off silently: the check says it could not run
  if (rows.length >= 39000) { throw new Error('The Hub’s copy of the warehouse receipts is too large to read whole here (' + rows.length + ' rows).'); }
  if (cache) { cache.keyRows = rows; cache.source = source; }
  return rows;
}
function keyNames(key, norm) {
  var k = text(key);
  return !!k && !!norm && (k === norm || (norm.length >= INBOUND_MIN_REFERENCE && k.indexOf(norm) >= 0) || (k.length >= INBOUND_MIN_REFERENCE && norm.indexOf(k) >= 0));
}

// ── "🔎 Check warehouse" (read only): the receipts in the Hub's copy whose reference names this load number ─────────────────────
// → { source, receipts: [receiptSummary + { matched }], searched: { at, found } | null, copy_updated }
export async function findInboundReceipts(db, env, reference) {
  var cfg = receiptsFeedConfig(env || process.env);
  var source = cfg && cfg.source;
  if (!source) { return { source: null, receipts: [], searched: null, copy_updated: null, error: 'The warehouse receipts are not set up in the Hub.' }; }
  var raw = text(reference); var norm = normRef(raw);
  if (!norm || norm.length < 4) { return { source: source, receipts: [], searched: null, copy_updated: null }; }
  var rows = await receiptKeyRows(db, source, null);
  var ids = {}; var copyUpdated = null;
  rows.forEach(function (row) {
    if (row.fetched_at && (!copyUpdated || String(row.fetched_at) > copyUpdated)) { copyUpdated = String(row.fetched_at); }
    if ((row.refs || []).some(function (k) { return keyNames(k, norm); })) { ids[String(row.receipt_id)] = true; }
  });
  var versions = await latestVersions(db, source, Object.keys(ids));
  var list = Object.keys(versions).map(function (id) { var v = versions[id]; return Object.assign({}, v.data || {}, { id: String(id), source: source, state: v.state }); })
    .filter(function (r) { return r.state !== 'removed'; });
  var probe = { id: '-', other_reference: raw };
  var matched = list.filter(function (r) {
    var own = text(r.reference_number);
    return proposeLinks(probe, [r]).candidates.length > 0 || (!!own && (descriptionNamesReference(own, raw, INBOUND_MIN_REFERENCE) || descriptionNamesReference(raw, own, INBOUND_MIN_REFERENCE)));
  });
  var s = await db.from('wc_ref_searches').select('ref_norm, found, at').eq('source', source).eq('ref_norm', norm).order('at', { ascending: false }).limit(1);
  var searched = s && !s.error && s.data && s.data[0] ? { at: s.data[0].at, found: Number(s.data[0].found) || 0 } : null;
  return { source: source, receipts: matched.map(receiptSummary), searched: searched, copy_updated: copyUpdated };
}

// ── a person's click: ask the warehouse for this bill's load numbers (the Warehouse check's own look-up — recheckWarehouse stores
// what comes back in the Hub's copy and records the search). Reads the warehouse only; changes nothing there.
export async function lookUpInboundLoads(db, env, userId, bill, fetchImpl, trigger) {
  var refs = billLoadReferences(bill);
  if (!refs.length) { return { ok: false, asked: [], error: 'The bill names no load number to look up. Type it in “Warehouse ref” first.' }; }
  var cfg = receiptsFeedConfig(env || process.env);
  if (!cfg || !cfg.source) { return { ok: false, asked: refs.map(function (r) { return r.raw; }), error: 'The warehouse receipts are not set up in the Hub.' }; }
  var links = bill.id ? await fetchAllRows(function () { return db.from('wc_links').select('bill_id, receipt_id, source, state, at').eq('source', cfg.source).eq('bill_id', bill.id).eq('state', 'confirmed').order('id'); }) : [];
  var asks = refs.map(function (r) { return { id: bill.id, vendor_name: bill.vendor_name, bill_number: bill.bill_number, other_reference: r.raw }; });
  var rr = await recheckWarehouse(db, env || process.env, userId, trigger || 'recheck', asks, links, fetchImpl, refs.map(function (r) { return r.norm; }));
  // complete = the whole answer came back for every one of these numbers (only then a search is recorded)
  var whole = refs.every(function (r) { return (rr.searches || []).some(function (s) { return s.source === cfg.source && s.ref_norm === r.norm; }); });
  return { ok: rr.ok === true, complete: rr.ok === true && whole, asked: refs.map(function (r) { return r.raw; }), error: rr.ok ? null : (rr.error || 'The warehouse could not be read.'), run_id: rr.run_id || null, counts: rr.counts || null };
}

// ── the Hub asks by itself (Max 24 Dec 2026) ────────────────────────────────────────────────────────────────────────────────────
// The same narrow look-up as the button (this bill's own load numbers, read only), so nobody has to press anything for a load that IS in
// the warehouse. Kept light on the warehouse: a number asked in the last 10 minutes is not asked again (also when its answer was not
// complete, or is still on its way: every such look-up writes down its numbers when it starts), nothing is asked for 2 minutes after the
// warehouse did not answer, and it waits 8 seconds at most. It never throws: the check then uses what the Hub holds.
export var AUTO_ASK_AGAIN_MS = 10 * 60000;
export var AUTO_ASK_PAUSE_MS = 2 * 60000;
export var AUTO_ASK_WAIT_MS = 8000;
// the whole answer (its body too) must arrive within the time, not only its first line
export function fetchWithin(ms, fetchImpl) {
  return async function (url, init) {
    var ctl = new AbortController(); var timer = setTimeout(function () { ctl.abort(); }, ms);
    var late = new Promise(function (ok, no) { ctl.signal.addEventListener('abort', function () { no(new Error('no answer in time')); }); });
    late.catch(function () { /* only read through the races below */ });
    try {
      var res = await Promise.race([(fetchImpl || fetch)(url, Object.assign({}, init, { signal: ctl.signal })), late]);
      var body = res.ok ? await Promise.race([res.json(), late]) : null;
      return { ok: res.ok, status: res.status, json: async function () { return body; } };
    } finally { clearTimeout(timer); }
  };
}
var askingNow = {}; // look-ups running on this server: the same number asked twice at the same moment shares one question
// → { read: true, at, complete } the warehouse answered just now · { read: false, why: 'no_number' | 'not_set_up' | 'asked_recently' | 'asking_now' | 'no_answer', at, complete }
export async function readLoadFromWarehouse(db, env, bill, opts) {
  var o = opts || {};
  try {
    var e = env || process.env; var cfg = receiptsFeedConfig(e);
    if (!cfg || !cfg.source) { return { read: false, why: 'not_set_up' }; }
    var refs = billLoadReferences(bill).filter(function (r) { return r.norm.length >= INBOUND_MIN_REFERENCE && /\d/.test(r.norm); });
    if (!refs.length) { return { read: false, why: 'no_number' }; }
    var plain = refs.map(function (r) { return r.norm; }).filter(function (n) { return /^[A-Z0-9]+$/.test(n); });
    var again = o.againMs == null ? AUTO_ASK_AGAIN_MS : o.againMs; var now = Date.now();
    var isoAgo = function (ms) { return new Date(now - ms).toISOString(); }; var within = function (at, ms) { return Date.parse(at) >= now - ms; };
    var searches = plain.length ? await db.from('wc_ref_searches').select('ref_norm, at').eq('source', cfg.source).in('ref_norm', plain).gte('at', isoAgo(again)).order('at', { ascending: false }) : null;
    var done = (searches && !searches.error && searches.data) || [];
    var runs = await db.from('wc_fetch_runs').select('id, started_at, finished_at, ok, counts').gte('started_at', isoAgo(Math.max(again, AUTO_ASK_PAUSE_MS))).order('started_at', { ascending: false }).limit(500);
    var rows = ((runs && !runs.error && runs.data) || []).filter(function (x) { return x.counts && Array.isArray(x.counts.asked); }); // a bill's own look-ups, by itself or by the button
    var state = function (n) { // what is already known of this number: { why, at, complete } or null = not asked lately
      var s = done.filter(function (x) { return x.ref_norm === n; })[0];
      if (s) { return { why: 'asked_recently', at: s.at, complete: true }; }
      var r = rows.filter(function (x) { return x.ok !== false && within(x.started_at, again) && x.counts.asked.indexOf(n) >= 0; })[0];
      return r ? { why: r.finished_at || !within(r.started_at, 60000) ? 'asked_recently' : 'asking_now', at: r.started_at, complete: (r.counts.answered || []).indexOf(n) >= 0 } : null;
    };
    var left = refs.filter(function (r) { return !state(r.norm); });
    if (!left.length) {
      var all = refs.map(function (r) { return state(r.norm); }); var open = all.filter(function (x) { return !x.complete; });
      return Object.assign({ read: false }, open.filter(function (x) { return x.why === 'asking_now'; })[0] || open[0] || all[0]);
    }
    var bad = rows.filter(function (x) { return x.ok === false && within(x.started_at, AUTO_ASK_PAUSE_MS); })[0];
    if (bad) { return { read: false, why: 'no_answer', at: bad.started_at }; }
    var key = cfg.source + ' ' + left.map(function (r) { return r.norm; }).sort().join(' ');
    if (!askingNow[key]) {
      askingNow[key] = lookUpInboundLoads(db, e, o.actorId || null, { id: bill.id || null, vendor_name: bill.vendor_name, bill_number: bill.bill_number, warehouse_reference: left[0].raw, other_reference: left[1] && left[1].raw, release_number: left[2] && left[2].raw }, fetchWithin(o.waitMs || AUTO_ASK_WAIT_MS, o.fetchImpl), 'bill_open')
        .finally(function () { delete askingNow[key]; });
    }
    var got = await askingNow[key];
    return got.ok ? { read: true, at: new Date().toISOString(), complete: got.complete === true } : { read: false, why: 'no_answer', at: new Date().toISOString() };
  } catch (eAsk) { return { read: false, why: 'no_answer', at: new Date().toISOString() }; }
}
// the Hub does not hold a finished receipt for the bill's load number
export function loadNotHeld(check) {
  return !!check && !check.not_set_up && (check.flags || []).some(function (f) { return f && (f.code === INBOUND_FLAG_PREFIX + 'load_not_found' || f.code === INBOUND_FLAG_PREFIX + 'not_received'); });
}
// the check; and when the Hub does not hold the load yet, the warehouse is asked once and the bill is compared again.
// opts: { ask, actorId, cache, fetchImpl } — ask = a person who manages bills is saving or opening this one bill (never a batch or a viewer)
export async function checkInboundLoad(db, bill, lines, rules, env, opts) {
  var o = opts || {};
  var first = await checkInboundTruckingBill(db, bill, lines, rules, env, o.cache);
  if (o.ask !== true || !loadNotHeld(first)) { return first; }
  var asked = await readLoadFromWarehouse(db, env, bill, { actorId: o.actorId, fetchImpl: o.fetchImpl });
  if (asked.read) {
    if (o.cache) { delete o.cache.keyRows; }
    first = await checkInboundTruckingBill(db, bill, lines, rules, env, o.cache);
    if (!asked.complete && loadNotHeld(first)) { first.notes.push({ code: 'INBOUND_WAREHOUSE_NOT_COMPLETE', text: 'The answer of the warehouse was not complete just now, so it is not known whether the load is there. Press the button in a minute to try again.' }); }
    return first;
  }
  if (asked.why === 'no_answer') { first.notes.push({ code: 'INBOUND_WAREHOUSE_NO_ANSWER', text: 'The warehouse did not answer just now, so the bill was compared with what the Hub had already read. Press the button in a minute to try again.' }); }
  return first;
}

// ── server: read what the Hub holds, then compare. Throws when the receipts cannot be read (the caller says "check unavailable"). ──
export async function checkInboundTruckingBill(db, bill, lines, rules, env, cache) {
  if (!isInboundTruckingBill(bill)) { return null; }
  var cfg = receiptsFeedConfig(env || process.env);
  var source = cfg && cfg.source;
  // receipts not set up in the Hub at all (a settings state, as the Bills list treats it: nothing shown) → said plainly, nothing compared,
  // never an invented issue. A receipts read that FAILS throws below (the caller: check could not run, validation waits).
  if (!source) {
    return { build: INBOUND_CHECK_BUILD, not_set_up: true, flags: [], references: billLoadReferences(bill).map(function (r) { return r.raw; }), load: null, loads: [], bonded_on_bill: billChargesBond(lines), comparisons: [], vendor_bills: [], checked: 0,
      notes: [{ code: 'INBOUND_NOT_SET_UP', text: 'The warehouse receipts are not set up in the Hub' + (cfg && cfg.error ? ' (' + cfg.error + ')' : '') + ', so this inbound bill was not compared with the warehouse.' }] };
  }
  var refs = billLoadReferences(bill);
  var links = await fetchAllRows(function () { return db.from('wc_links').select('bill_id, receipt_id, source, state, at').eq('source', source).eq('bill_id', bill.id).order('id'); });
  var ids = {};
  links.forEach(function (l) { ids[String(l.receipt_id)] = true; });
  // every stored receipt's reference keys (small: no receipt contents) → the receipts one of the bill's load numbers could name,
  // by either rule; their latest copy is then read whole and the pure rules decide
  var norms = refs.map(function (r) { return r.norm; });
  var plainNorms = norms.filter(function (n) { return /^[A-Z0-9]+$/.test(n); }); // only plain keys go into the in() filter (QA 20 Dec)
  var searches = [];
  var copyUpdated = null;
  if (norms.length) {
    var keyRows = await receiptKeyRows(db, source, cache);
    keyRows.forEach(function (row) {
      if (row.fetched_at && (!copyUpdated || String(row.fetched_at) > copyUpdated)) { copyUpdated = String(row.fetched_at); }
      var hit = (row.refs || []).some(function (k) { return norms.some(function (n) { return keyNames(k, n); }); });
      if (hit) { ids[String(row.receipt_id)] = true; }
    });
    if (plainNorms.length) { searches = await fetchAllRows(function () { return db.from('wc_ref_searches').select('ref_norm, found, at').eq('source', source).in('ref_norm', plainNorms).order('at', { ascending: false }); }); }
  }
  var versions = await latestVersions(db, source, Object.keys(ids));
  var receipts = Object.keys(versions).map(function (id) { var v = versions[id]; return Object.assign({}, v.data || {}, { id: String(id), source: source, state: v.state }); });

  // the load numbers to look for elsewhere: the bill's own and its receipts' Reference No
  var loadRaw = refs.map(function (r) { return r.raw; });
  receipts.forEach(function (r) { if (text(r.reference_number)) { loadRaw.push(text(r.reference_number)); } });
  var tokens = [];
  loadRaw.forEach(function (raw) {
    if (normRef(raw).length < INBOUND_MIN_REFERENCE) { return; }
    var t = (raw.toUpperCase().match(/[A-Z0-9]+/g) || []).sort(function (a, b) { return b.length - a.length; })[0];
    if (t && t.length >= 3 && tokens.indexOf(t) < 0) { tokens.push(t); }
  });
  var otherBills = []; var namingLines = []; var supplierBills = []; var supplierLinks = [];
  // the bill's own invoice number, as another bill's freight line would print it (QA 20 Dec: bills with no load number)
  var ownTokens = (text(bill.bill_number).toUpperCase().match(/[A-Z0-9]+/g) || []).filter(function (t) { return t.length >= 5; });
  var lineTokens = tokens.concat(ownTokens.filter(function (t) { return tokens.indexOf(t) < 0; }));
  if (tokens.length) {
    var headerFilter = [];
    tokens.forEach(function (t) { ['other_reference', 'warehouse_reference', 'release_number'].forEach(function (f) { headerFilter.push(f + '.ilike.%' + t + '%'); }); });
    // every active bill naming the load in its header, any type: trucking (and the same trucker's other bills) for "billed twice",
    // supplier bills for the vendor bill of the goods — the pure rules sort them
    otherBills = await fetchAllRows(function () { return db.from('vendor_bills').select('id, bill_number, vendor_name, bill_date, created_at, total_amount, currency, bill_type, shipment_direction, release_number, other_reference, warehouse_reference, validation_status, record_status, disputed')
      .eq('record_status', 'active').neq('id', bill.id).or(headerFilter.join(',')).order('id'); });
    supplierBills = otherBills.filter(function (b) { return b.bill_type === 'supplier'; });
  }
  if (lineTokens.length) {
    var found = await fetchAllRows(function () { return db.from('vendor_bill_lines').select('id, bill_id, line_no, line_kind, description, amount').or(lineTokens.map(function (t) { return 'description.ilike.%' + t + '%'; }).join(',')).neq('bill_id', bill.id).order('id'); });
    var needIds = []; found.forEach(function (l) { if (needIds.indexOf(String(l.bill_id)) < 0) { needIds.push(String(l.bill_id)); } });
    var byId = {}; otherBills.forEach(function (b) { byId[String(b.id)] = b; });
    var missing = needIds.filter(function (id) { return !byId[id]; });
    for (var i = 0; i < missing.length; i += 100) {
      var chunk = missing.slice(i, i + 100);
      var more = await fetchAllRows(function () { return db.from('vendor_bills').select('id, bill_number, vendor_name, bill_date, created_at, total_amount, currency, bill_type, shipment_direction, release_number, other_reference, warehouse_reference, validation_status, record_status, disputed').in('id', chunk).order('id'); });
      more.forEach(function (b) { byId[String(b.id)] = b; });
    }
    found.forEach(function (l) { var b = byId[String(l.bill_id)]; if (b) { namingLines.push({ bill: b, line: l }); } });
  }
  // 5. …or a supplier bill a person linked to the same warehouse receipt
  var rIds = Object.keys(versions);
  if (rIds.length) {
    supplierLinks = await fetchAllRows(function () { return db.from('wc_links').select('bill_id, receipt_id, source, state, at').eq('source', source).in('receipt_id', rIds).neq('bill_id', bill.id).order('id'); });
    var haveS = {}; supplierBills.forEach(function (b) { haveS[String(b.id)] = true; });
    var needS = []; supplierLinks.forEach(function (l) { var k = String(l.bill_id); if (!haveS[k] && needS.indexOf(k) < 0) { needS.push(k); } });
    for (var j = 0; j < needS.length; j += 100) {
      var chunkS = needS.slice(j, j + 100);
      var moreS = await fetchAllRows(function () { return db.from('vendor_bills').select('id, bill_number, vendor_name, bill_date, created_at, total_amount, currency, bill_type, shipment_direction, release_number, other_reference, warehouse_reference, validation_status, record_status, disputed').in('id', chunkS).eq('record_status', 'active').eq('bill_type', 'supplier').order('id'); });
      supplierBills = supplierBills.concat(moreS);
    }
  }
  return compareInboundBill(bill, lines, { receipts: receipts, links: links, rules: rules, otherBills: otherBills, namingLines: namingLines, searches: searches, copyUpdated: copyUpdated, supplierBills: supplierBills, supplierLinks: supplierLinks });
}
