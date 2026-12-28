// v55.83-SY — turns the Hub's real rows (invoices, invoice lines, bills, bill lines, and the report set-up tables) into the
// input of the profitability engine, runs it, and returns the three views. Pure: it is handed rows and returns numbers.
// It reads invoices and bills; it never changes them.
//
// Order of work (it matters — Max: "Calculate them before report grouping or filtering so a filtered view cannot
// change a shipment's costs"):
//   1. every invoice that shares a release with an invoice in the chosen period is brought in, so a release's costs are
//      split across ALL of its goods, not only the ones inside the period;
//   2. pounds per release are worked out; 3. each transportation / brokerage / bonded bill is split between its releases;
//   4. the engine splits each release's share across its goods; 5. only THEN are the period's rows summed and grouped.
import { warehouseOutboundForRelease, inferBasis, statedBasis, isWarehouseTestRow, indexWarehouseShippingReferences, outboundBillReleases, warehouseContainers, outboundBillConflicts, billCanSupplyActual, unresolvedBillOrder } from './warehouse-shipping';
import { basisOfTerms, invoiceEstimatesByRelease, minShippingCharge, isSurchargeOnlyLine } from './shipping-terms'; // v55.83-TG (+ UE surcharge rule)
import { billLineUnit, BONDED_PER_HOUSTON_RELEASE, nameKey, relKey, unitKey, buildCells, summarize, reconcile, resolveCost, splitBillAcrossReleases, releaseOrigin, supplierCostOrigin, isTransportLine, suggestBasis, DEFAULT_UNIT_FACTORS, r2, isFoamLine, foamEvidenceConflict, foamFactors, isHeadlinerLine, headlinerFactors, soldUnitOnlyFactors, yardsPerSoldUnit } from './profitability';
import { projectInboundOrderCosts } from './profitability-inbound-project';
import { partsOfShares, sharesOfBill, typedEstimates } from './bill-releases'; // one bill for several releases: the share of each order

// "1001-1567 / 1001-1570", "1002-88 & 1002-89", "1001-1, 1001-2" → the separate release numbers on one invoice or bill
export function splitReleases(text) {
  var out = []; var seen = {};
  String(text || '').split(/\s*(?:[,;&\/+]|\band\b)\s*/i).forEach(function (part) {
    var raw = part.trim(); var k = relKey(raw);
    if (k && !seen[k]) { seen[k] = true; out.push({ key: k, raw: raw }); }
  });
  return out;
}
// v55.83-TL — paper / foil goods carry no bond charge (Max, Nov 17)
export function isPaperOrFoil(text) { return /\bpapers?\b|\bfoils?\b/i.test(String(text || '')); }
function isLive(i) { var st = i.record_status; return st !== 'void' && st !== 'cancelled' && st !== 'archived' && st !== 'deleted'; }
function lineName(it) { return String(it.wave_product_name || it.description || '').trim() || '(no description)'; }

// v55.83-SCO (Max 8 Dec: "there's certain vendors that do both our shipping, freight, and our trucking ... if you can see and break it
// out by the bill, that's great") — which part ONE line of a trucking / shipping bill is for: 'trucking', 'freight', 'both' (the line
// itself names both) or null (cannot tell). Words only; the bill type is never used here.
var TRUCK_WORDS = /\b(truck(?:ing|er|s)?|dray(?:age)?|deliver(?:y|ed|ies)?|pick[\s-]?up|chassis|haul(?:ing|age)?|cartage|inland|local\s+transport|ftl|ltl|flatbed|lumper|detention)\b/i;
var FREIGHT_WORDS = /\b(freight|ocean|sea|vessel|forward(?:ing|er)?|bill\s+of\s+lading|b\/l|bl\s+fee|thc|terminal\s+handling|isf|ams|ens|baf|caf|o\/f|port\s+(?:fee|charge)s?|documentation|doc\s+fee|telex|courier|air\s*freight)\b/i;
export function billLinePart(text) {
  var s = String(text || '');
  var t = TRUCK_WORDS.test(s); var f = FREIGHT_WORDS.test(s);
  if (t && f) { return 'both'; }
  return t ? 'trucking' : (f ? 'freight' : null);
}
// The parts of a whole trucking / shipping bill, read from its own lines:
//   null                         → the lines do not tell: the bill counts under its bill type (as before)
//   { split: { freight, trucking } } → every line is told apart: fractions of the bill (they add up to 1)
//   { unsplit: true, why }       → the bill shows BOTH parts but some money cannot be told apart: one combined amount, a person splits it
export function billPartsFromLines(bill, lines) {
  var own = bill.bill_type === 'trucking' ? 'trucking' : 'freight';
  var rows = (lines || []).filter(function (l) { var k = String(l.line_kind || 'item'); return k !== 'tax' && k !== 'payment' && k !== 'discount' && k !== 'total' && k !== 'note' && (Number(l.amount) || 0) !== 0; });
  if (!rows.length) { return null; }
  var sums = { freight: 0, trucking: 0 }; var both = 0; var unknown = 0;
  rows.forEach(function (l) { var p = billLinePart(l.description); var a = Number(l.amount) || 0; if (p === 'both') { both += a; } else if (p) { sums[p] += a; } else { unknown += a; } });
  var hasT = Math.abs(sums.trucking) > 0.004; var hasF = Math.abs(sums.freight) > 0.004;
  if (!hasT && !hasF && !(Math.abs(both) > 0.004)) { return null; }
  if (Math.abs(both) > 0.004) { return { unsplit: true, why: 'a line names both freight and trucking' }; }
  var other = own === 'trucking' ? 'freight' : 'trucking';
  var otherSeen = other === 'trucking' ? hasT : hasF;
  if (!otherSeen) { return null; } // only its own part is named: the bill type stands (unknown lines stay with it, as before)
  if (Math.abs(unknown) > 0.004) { return { unsplit: true, why: 'some lines cannot be told apart' }; }
  var tot = sums.freight + sums.trucking; if (!(tot > 0) || sums.freight < 0 || sums.trucking < 0) { return { unsplit: true, why: 'the line amounts do not add up' }; }
  return { split: { freight: sums.freight / tot, trucking: sums.trucking / tot } };
}
function money(v) { return '$' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

// D5 (Max 9 Dec) — plain words for why a line kept the 2¢ / lb inbound default instead of the actual receipt cost
var INBOUND_DEFAULT_WORDS = {
  warehouse_order_identity_unresolved: 'the warehouse order for this release was not found',
  complete_order_evidence_required: 'the warehouse order has no complete scan-in record yet',
  warehouse_order_changed: 'the warehouse order changed after it was checked',
  order_pallet_population_differs: 'the pallets on the order differ from the pallets that were costed',
  order_inbound_cost_unknown: 'the order’s inbound cost could not be worked out',
  product_presentation_allocation_unresolved: 'the cost could not be shared between the products on this order',
  no_reviewed_receipt_cost_mapping: 'no inbound trucking bill is linked (reviewed) to these pallets yet',
  order_cost_conservation_unverified: 'the order’s cost did not add up exactly when shared out'
};
function inboundDefaultReason(c, contextLoaded) {
  var f = c.inbound_receipt_review && c.inbound_receipt_review.flags || [];
  if (f.length) { return INBOUND_DEFAULT_WORDS[f[0]] || String(f[0]).replace(/_/g, ' '); }
  return contextLoaded ? 'no warehouse order with receipt costs matched this release' : 'actual receipt costs were not read this time';
}

export function assembleProfitability(d) {
  var from = d.date_from || ''; var to = d.date_to || '';
  var flags = []; var unallocated = [];

  // ── the set-up a person made ──
  var factors = { units: Object.assign({}, DEFAULT_UNIT_FACTORS) };
  (d.factors || []).forEach(function (f) { var u = unitKey(f.unit); if (u && Number(f.pounds_per_unit) > 0) { factors.units[u] = Number(f.pounds_per_unit); } });
  // v55.83-TB (Max, Nov 16: "if we merge later with the same name to a group that we forgot to add in the first place, just merge
  // any and all with the same Name") — groups whose names are the same (ignoring capitals, spaces and punctuation) are ONE product.
  // The OLDEST group is the one shown; the others' descriptions and supplier links are added to it.
  var groupById = {}; var canonOf = {}; var canonByName = {};
  (d.groups || []).filter(function (g) { return g.active !== false; }).sort(function (a, b) { return String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id)); }).forEach(function (g) {
    var k = nameKey(g.display_name) || ('id:' + g.id);
    if (!canonByName[k]) { canonByName[k] = g.id; groupById[g.id] = { id: g.id, name: g.display_name, invoice_names: [], bill_names: [], merged_group_ids: [] }; }
    else { groupById[canonByName[k]].merged_group_ids.push(g.id); }
    canonOf[g.id] = canonByName[k];
  });
  var groupOfInvoiceName = {}; var billKeysOfGroup = {}; var seenName = {};
  (d.groupNames || []).forEach(function (n) {
    var gid = canonOf[n.group_id];
    if (n.active === false || !gid || !groupById[gid]) { return; }
    var sk = gid + '|' + n.source + '|' + n.name_key; if (seenName[sk]) { return; } seenName[sk] = true; // the same name in two same-name groups counts once
    if (n.source === 'invoice') { groupOfInvoiceName[n.name_key] = groupById[gid]; groupById[gid].invoice_names.push({ key: n.name_key, name: n.raw_name }); }
    else { (billKeysOfGroup[gid] = billKeysOfGroup[gid] || []).push(n.name_key); groupById[gid].bill_names.push({ key: n.name_key, name: n.raw_name }); }
  });
  var unitOfName = {}; (d.nameUnits || []).forEach(function (u) { unitOfName[u.name_key] = u.unit; });
  // v55.83-VX — descriptions a person chose to KEEP IN YARDS (not converted to pounds). previewKeep = { name_key: true / false }
  // overrides the saved choice for a before / after preview only; nothing is stored by it.
  var keepOfName = {}; (d.nameUnits || []).forEach(function (u) { if (u.keep_unit === true) { keepOfName[u.name_key] = true; } });
  Object.keys(d.previewKeep || {}).forEach(function (k) { if (d.previewKeep[k] === true) { keepOfName[k] = true; } else { delete keepOfName[k]; } });
  var unitOfLine = {}; (d.lineUnits || []).forEach(function (u) { unitOfLine[u.invoice_item_id] = u.unit; });
  var kindOf = {}; (d.nameKinds || []).forEach(function (k) { kindOf[k.name_key] = k.kind; }); // v55.83-TD
  var custBasis = {}; (d.customerTerms || []).forEach(function (t) { custBasis[t.customer_id] = t.basis; }); // v55.83-TE
  var lineCost = {}; (d.lineCosts || []).forEach(function (x) { lineCost[x.invoice_item_id] = x; }); var groupCost = {}; (d.groupCosts || []).forEach(function (x) { groupCost[x.group_id] = x; }); // TE — typed by hand
  var termsOf = {}; (d.terms || []).forEach(function (t) { termsOf[t.invoice_id] = t; });
  var relPoundsOfLine = {}; (d.lineReleasePounds || []).forEach(function (x) { (relPoundsOfLine[x.invoice_item_id] = relPoundsOfLine[x.invoice_item_id] || {})[x.release_key] = Number(x.pounds) || 0; });
  var estimateOf = {}; (d.estimates || []).forEach(function (e) { estimateOf[e.release_key] = Number(e.outbound_estimate); });
  // v55.83-TG — the warehouse's shipping costs per release (shown always; USED only when Max's switch is on)
  var warehouseOn = d.warehouseOn === true; var whByRel = {};
  // Codex 16 Nov (P1): a TEST order is quarantined — it never reaches basis inference, cost status, the split or totals
  (d.warehouseRows || []).forEach(function (w) { if (w.release_key && !w.superseded && !isWarehouseTestRow(w)) { (whByRel[w.release_key] = whByRel[w.release_key] || []).push(w); } });
  function whHasCost(keys) { return keys.some(function (k) { return (whByRel[k] || []).some(function (w) { return w.section === 'main' && !w.conflict && ((Number(w.freight_used) || 0) > 0 || (Number(w.trucking_used) || 0) > 0 || (Number(w.manual_freight) || 0) > 0 || (Number(w.manual_trucking) || 0) > 0); }); }); }

  // ── invoices ──
  var live = (d.invoices || []).filter(isLive).filter(function (i) { return (i.currency || 'USD') === 'USD'; });
  var relRaw = {}; var relsOfInv = {};
  live.forEach(function (i) { relsOfInv[i.id] = splitReleases(i.release_number); relsOfInv[i.id].forEach(function (r) { relRaw[r.key] = r.raw; }); });
  function inPeriod(i) { var dt = String(i.invoice_date || '').substring(0, 10); return (!from || dt >= from) && (!to || dt <= to); }
  var periodIds = {}; var periodRels = {};
  live.forEach(function (i) { if (inPeriod(i)) { periodIds[i.id] = true; relsOfInv[i.id].forEach(function (r) { periodRels[r.key] = true; }); } });
  var scope = live.filter(function (i) { return periodIds[i.id] || relsOfInv[i.id].some(function (r) { return periodRels[r.key]; }); });
  var scopeIds = {}; scope.forEach(function (i) { scopeIds[i.id] = true; });
  var itemsOf = {};
  (d.items || []).forEach(function (it) { if (scopeIds[it.invoice_id]) { (itemsOf[it.invoice_id] = itemsOf[it.invoice_id] || []).push(it); } });

  var engineInvoices = scope.map(function (i) {
    var t = termsOf[i.id] || {};
    var lines = (itemsOf[i.id] || []).filter(function (it) { return (Number(it.quantity) || 0) !== 0 || (Number(it.unit_price) || 0) !== 0; }).map(function (it) {
      var nm = lineName(it);
      return { id: it.id, description: nm, qty: Number(it.quantity) || 0, unit: unitOfLine[it.id] || unitOfName[nameKey(nm)] || '', unit_price: Number(it.unit_price) || 0,
        amount: r2((Number(it.quantity) || 0) * (Number(it.unit_price) || 0)), release_pounds: relPoundsOfLine[it.id] || null,
        // v55.83-VX — kept in yards (the engine applies it only to a line sold in yards / linear metres)
        // v55.83-WG (Max, Nov 20: "For the headliner, since I'm buying it in yards, we're going to keep it as yards ... Forget about
        // that conversion. The only thing we're going to convert is anything with PVC, PVC foam") — a HEADLINER line is always kept
        // in yards, by rule (its product name or description says headliner), once the keep-in-yards columns exist.
        keep_unit: keepOfName[nameKey(nm)] === true || (d.keep_unit_ready === true && isHeadlinerLine(it.wave_product_name, it.description)),
        headliner: isHeadlinerLine(it.wave_product_name, it.description), // v55.83-VQ — headliner = 1.25 lb per yard
        foam: isFoamLine(it.wave_product_name, it.description), foam_conflict: foamEvidenceConflict(it.wave_product_name, it.description), // v55.83-UZ — "anything with foam": product name or description
        transport: kindOf[nameKey(nm)] === 'transport' ? true : (kindOf[nameKey(nm)] === 'goods' ? false : undefined) };
    });
    var text = lines.map(function (l) { return l.description; }).join(' · ');
    // v55.83-TG (Max, Nov 16) — CNF / Ex Works by the rule: a shipping-charge LINE with an amount = Ex Works; no such line and the
    // warehouse order has shipping costs = CNF. Used only when nothing was set by a person; labelled 'inferred'; conflicts flagged.
    // Refined by Max the same day: the invoice should SAY CNF or EXW; CNF may or may not have a shipping line (none = in the
    // price); EXW should have one; saying neither is always flagged for review. Later: learn each customer's history.
    var tBasis = t.basis || custBasis[i.accounting_customer_id] || null; var tSource = t.basis ? 'invoice' : (custBasis[i.accounting_customer_id] ? 'customer' : null);
    // v55.83-TG — the shipping terms chosen ON THE INVOICE are the one value (same row); they decide the basis
    if (t.shipping_terms && basisOfTerms(t.shipping_terms)) { tBasis = basisOfTerms(t.shipping_terms); tSource = 'invoice_form'; }
    // v55.83-TJ (Max, Nov 17: "if there is a shipping line then assume it is exw or cnf with shipping NOT included in the price and
    // cost of the goods") — an invoice with a shipping line that carries an amount: the goods price is goods only and the shipping is
    // charged on that line. Not set by anyone → EXW, or CNF when the invoice text says CNF. Only "CNF included" chosen on the form
    // overrides it. Noted on the invoice, so a person can still set it differently.
    var hasShipLine = lines.some(function (l) { return (l.transport === true || (l.transport !== false && isTransportLine(l.description))) && l.amount > 0; });
    var saidText = statedBasis(text); var effTerms = t.shipping_terms || null;
    // v55.83-UE (Max, Nov 18) — CNF with the shipping INSIDE the price (e.g. Maa Kirpa) plus a SURCHARGE line: the surcharge is extra
    // transport income; the invoice stays "CNF, shipping included". Shipping cost remains a cost, not customer revenue.
    // Only a line that names freight / trucking / shipping / delivery counts as the shipping being charged separately.
    var hasFreightLine = lines.some(function (l) { return (l.transport === true || (l.transport !== false && isTransportLine(l.description))) && l.amount > 0 && !(l.transport !== true && isSurchargeOnlyLine(l.description)); });
    var surchargeOnCnf = hasShipLine && !hasFreightLine && t.shipping_terms !== 'CNF_SEPARATE' && t.shipping_terms !== 'EXW' && (tBasis === 'CNF' || (!tBasis && saidText === 'CNF'));
    if (surchargeOnCnf) { if (!tBasis) { tBasis = 'CNF'; tSource = 'invoice_text'; } effTerms = 'CNF_INCLUDED'; }
    if (hasShipLine && t.shipping_terms !== 'CNF_INCLUDED' && !surchargeOnCnf) {
      if (!tBasis) { tBasis = saidText === 'CNF' ? 'CNF' : 'EXW'; tSource = 'shipping_line_rule'; flags.push({ kind: 'basis_assumed_from_shipping_line', invoice: i.invoice_number, invoice_id: i.id, basis: tBasis }); }
      if (!effTerms) { effTerms = tBasis === 'EXW' ? 'EXW' : ((tBasis === 'CNF' || tBasis === 'TRUCKING_INCLUDED') ? 'CNF_SEPARATE' : null); }
    }
    var charged = false;
    if (warehouseOn) {
      charged = surchargeOnCnf ? false : lines.some(function (l) { return (l.transport === true || (l.transport !== false && isTransportLine(l.description))) && l.amount > 0; }); // UE: a surcharge on CNF-included is not 'shipping charged on a line'
      var relKeys = relsOfInv[i.id].map(function (r) { return r.key; });
      var whCost = whHasCost(relKeys);
      var said = statedBasis(text);
      var fl = function (kind) { flags.push({ kind: kind, invoice: i.invoice_number, invoice_id: i.id, basis_source: tSource }); };
      if (said === 'BOTH') { fl('basis_invoice_says_both_cnf_and_exw'); }
      if (tBasis) { if ((said === 'CNF' || said === 'EXW') && said !== tBasis && (tBasis === 'CNF' || tBasis === 'EXW')) { fl('basis_set_differs_from_invoice_text'); } }
      else if (said === 'CNF' || said === 'EXW') { tBasis = said; tSource = 'invoice_text'; }
      else if (relKeys.length) { var inf = inferBasis(charged, whCost); if (inf) { tBasis = inf; tSource = 'inferred'; } fl('basis_not_stated_on_invoice'); }
      if (tBasis === 'EXW' && !charged && whCost) { fl('basis_exw_without_shipping_line'); }
      if (charged && relKeys.some(function (k) { return (whByRel[k] || []).some(function (w) { return w.section === 'main' && w.cost_status === 'customer_own_transport'; }); })) { fl('own_transport_but_invoice_charges_shipping'); }
    }
    return { id: i.id, number: i.invoice_number, date: String(i.invoice_date || '').substring(0, 10), customer: (d.customerNames || {})[i.accounting_customer_id] || '(unknown customer)',
      customer_id: i.accounting_customer_id || null, basis: tBasis, basis_source: tSource, charged_transport: charged,
      customer_does_trucking: t.customer_does_trucking === true, customer_does_freight: t.customer_does_freight === true, // v55.83-SCO
      shipping_terms: t.shipping_terms || null, effective_terms: effTerms, has_shipping_line: hasShipLine, surcharge_on_cnf: surchargeOnCnf, shipping_cost_estimate: t.shipping_cost_estimate === undefined || t.shipping_cost_estimate === null ? null : Number(t.shipping_cost_estimate),
      embedded_transport: t.embedded_transport === undefined ? null : t.embedded_transport, manual_embedded: t.embedded_transport !== undefined && t.embedded_transport !== null && t.embedded_transport !== '', releases: relsOfInv[i.id].map(function (r) { return r.key; }), lines: lines,
      _suggest: suggestBasis(text, lines.some(function (l) { return isTransportLine(l.description); })) };
  });

  // ── bills ──
  var billById = {}; (d.bills || []).forEach(function (b) { if (b.record_status === 'active' && b.disputed !== true) { billById[b.id] = b; } });
  var linesOfBill = {}; (d.billLines || []).forEach(function (l) { if (billById[l.bill_id]) { (linesOfBill[l.bill_id] = linesOfBill[l.bill_id] || []).push(l); } }); // v55.83-SCO
  var costLines = []; var badUnitLines = 0;
  (d.billLines || []).forEach(function (l) {
    var b = billById[l.bill_id];
    if (!b || l.line_kind !== 'item') { return; }
    if (b.bill_type === 'trucking' || b.bill_type === 'shipping' || b.bill_type === 'bonded_brokerage') { return; } // those are services, not goods
    if (b.bill_type === 'other_services' || b.shipment_direction === 'operational') { return; } // v55.83-ZY — a service / not for a shipment: never a cost of goods
    costLines.push({ line_id: l.id, bill_id: b.id, bill_number: b.bill_number, vendor: b.vendor_name, bill_date: b.bill_date, release: b.release_number, description: l.description, qty: l.qty, unit: l.unit, cost_amount: l.cost_amount, amount: l.amount, commission_amount: l.commission_amount });
  });
  var linkedBillKeys = {}; Object.keys(billKeysOfGroup).forEach(function (g) { billKeysOfGroup[g].forEach(function (k) { linkedBillKeys[k] = true; }); });
  costLines.forEach(function (l) { if (linkedBillKeys[nameKey(l.description)] && !billLineUnit(l)) { badUnitLines++; flags.push({ kind: 'bill_line_unit_unknown', bill: l.bill_number, vendor: l.vendor, line: l.description, unit: l.unit || null }); } });

  var linkStats = {}; // v55.83-TE — per product group: linked supplier lines found / with a usable unit / earliest date
  Object.keys(billKeysOfGroup).forEach(function (g) { var want = {}; billKeysOfGroup[g].forEach(function (k) { want[k] = true; }); var st = { lines: 0, usable: 0, first: '' };
    costLines.forEach(function (l) { if (!want[nameKey(l.description)]) { return; } st.lines++; if (billLineUnit(l)) { st.usable++; var dt = String(l.bill_date || '').substring(0, 10); if (dt && (!st.first || dt < st.first)) { st.first = dt; } } });
    linkStats[g] = st; });
  function groupOf(desc) { return groupOfInvoiceName[nameKey(desc)] || null; }
  var supplierPools = { HOUSTON: [], CANADA: [] };
  costLines.forEach(function (line) {
    var origin = supplierCostOrigin(line);
    if (supplierPools[origin]) { supplierPools[origin].push(line); }
  });
  // v55.83-UL — supplier descriptions that come FREE (Max: Texas Cardboard): their $0 is a real zero cost
  var freeNameKeys = {}; (d.freeBillNames || []).forEach(function (f) { if (f && f.name_key && f.active !== false) { freeNameKeys[f.name_key] = true; } });
  function costOf(inv, cell) {
    var keys = cell.group_id ? (billKeysOfGroup[cell.group_id] || []) : [];
    // Use this cell's release, not the invoice's other releases or product name.
    var origin = cell.release ? releaseOrigin(relRaw[cell.release] || cell.release, '').origin : '';
    var supplierLines = supplierPools[origin] || [];
    if (keys.length && !origin) { cell.flags.push('supplier_origin_unknown'); }
    else if (keys.length && !supplierLines.some(function (l) { return keys.indexOf(nameKey(l.description)) >= 0; })) { cell.flags.push('supplier_origin_pool_missing'); }
    // v55.83-VX — a line kept in yards: only supplier lines in yards / linear metres can cost it (no weight conversion); a cost typed
    // by hand counts only when it was typed per yard, and a per-pound one is never reinterpreted. No typed commission (Max: NO).
    if (cell.keep_unit === true) {
      var fxK = soldUnitOnlyFactors(); var ydPer = yardsPerSoldUnit(cell.sold_unit) || 1; // $ per YARD from the bills → $ per shipping pound of this line, so pounds × rate = its yards × $ per yard
      var fbK = keys.length ? resolveCost({ billNameKeys: keys, invoiceDate: inv.date, releases: inv.releases, productKey: cell.product_key }, supplierLines, { windowDays: d.windowDays > 0 ? d.windowDays : 90, factors: fxK, freeNameKeys: freeNameKeys }) : null;
      var wantK = {}; keys.forEach(function (k) { wantK[k] = true; });
      if (supplierLines.some(function (l) { var bu = billLineUnit(l); return wantK[nameKey(l.description)] && (bu === 'lb' || bu === 'kg' || bu === 't'); })) { cell.flags.push('supplier_line_by_weight_not_used'); }
      if (fbK && fbK.base_per_lb !== null && fbK.base_per_lb !== undefined && cell.unit_factor > 0) { fbK = Object.assign({}, fbK, { per_yard: fbK.base_per_lb, base_per_lb: fbK.base_per_lb * ydPer / cell.unit_factor, commission_per_lb: (fbK.commission_per_lb === null || fbK.commission_per_lb === undefined) ? fbK.commission_per_lb : fbK.commission_per_lb * ydPer / cell.unit_factor }); }
      if (fbK && !fbK.cost_unknown && fbK.base_per_lb !== null) { return fbK; }
      var mK = (cell.line_id && lineCost[cell.line_id]) ? { x: lineCost[cell.line_id], level: 'sale' } : ((cell.group_id && groupCost[cell.group_id]) ? { x: groupCost[cell.group_id], level: 'product default' } : null);
      if (mK && Number(mK.x.cost_per_lb) > 0) {
        if (mK.x.cost_unit === 'sold_unit' && cell.unit_factor > 0) { return { base_per_lb: Number(mK.x.cost_per_lb) / cell.unit_factor, commission_per_lb: 0, method: 'manual', level: mK.level, note: mK.x.note || null, sources: [], per_sold_unit: Number(mK.x.cost_per_lb) }; }
        cell.flags.push('typed_cost_is_per_pound');
      }
      return fbK;
    }
    // nothing linked on purpose = no cost from bills; similar names are never assumed to be the same product
    var fromBills = keys.length ? resolveCost({ billNameKeys: keys, invoiceDate: inv.date, releases: inv.releases, productKey: cell.product_key }, supplierLines, { windowDays: d.windowDays > 0 ? d.windowDays : 90, factors: cell.headliner === true ? headlinerFactors(factors) : (cell.foam === true ? foamFactors(factors) : factors), freeNameKeys: freeNameKeys }) : null; // v55.83-UZ — a foam sale's purchases in yards weigh 3 lb per yard too, so cost per yard is unchanged. v55.83-VQ (Codex 22:50 P1) — the same for headliner (1.25): the purchases are turned into pounds with the SAME table as the sale, so 100 yards bought for $30 and sold as 100 yards still cost $30
    // v55.83-TE — only now a cost typed by hand: this sale's own, else the product's default
    var m = (cell.line_id && lineCost[cell.line_id]) ? { x: lineCost[cell.line_id], level: 'sale' } : ((cell.group_id && groupCost[cell.group_id]) ? { x: groupCost[cell.group_id], level: 'product default' } : null);
    // v55.83-TJ — a cost a person typed wins over the "bought before our first bill" assumption
    if (fromBills && !fromBills.cost_unknown && fromBills.base_per_lb !== null && !(fromBills.method === 'assumed_earliest' && m && Number(m.x.cost_per_lb) > 0)) { return fromBills; }
    m =(cell.line_id && lineCost[cell.line_id]) ? { x: lineCost[cell.line_id], level: 'sale' } : ((cell.group_id && groupCost[cell.group_id]) ? { x: groupCost[cell.group_id], level: 'product default' } : null);
    if (m && Number(m.x.cost_per_lb) > 0 && m.x.cost_unit === 'sold_unit') { cell.flags.push('typed_cost_is_per_yard'); return fromBills; } // v55.83-VX — a per-yard figure is never used as per pound
    if (m && Number(m.x.cost_per_lb) > 0) { return { base_per_lb: Number(m.x.cost_per_lb), commission_per_lb: Number(m.x.commission_per_lb) || 0, method: 'manual', level: m.level, note: m.x.note || null, sources: [] }; }
    return fromBills;
  }

  // pass 1 — pounds per release (a release is usable for a split only when every goods line on it has its pounds)
  var p1 = buildCells({ invoices: engineInvoices, groupOf: groupOf, factors: factors });
  var relPounds = {}; var relBad = {};
  // v55.83-VT (Max, Nov 20: "i have NO IDEA what I am supposed to fix") — WHICH descriptions on a release have no weight, so the
  // screen can name them and fix the unit right there. The invoice is named only when it is inside the report's own dates.
  var relBadNames = {};
  p1.cells.forEach(function (c) { if (!c.release || !(c.pounds === null || !(c.pounds > 0))) { return; } var nm = String(c.description || '').trim(); if (!nm) { return; } var lst = relBadNames[c.release] || (relBadNames[c.release] = []);
    if (lst.some(function (b) { return b.name === nm; })) { return; } lst.push(periodIds[c.invoice_id] ? { name: nm, invoice: c.invoice || null, invoice_id: c.invoice_id || null } : { name: nm, older: true }); });
  p1.cells.forEach(function (c) { if (!c.release) { return; } if (c.pounds === null || !(c.pounds > 0)) { relBad[c.release] = true; } else { relPounds[c.release] = (relPounds[c.release] || 0) + c.pounds; } });
  Object.keys(relBad).forEach(function (k) { delete relPounds[k]; });
  var relKnown = {}; p1.cells.forEach(function (c) { if (c.release) { relKnown[c.release] = true; } });

  var outbound = {}; var brokerage = {}; var bonded = {}; var bondBill = {}; var bondBillInfo = {}; var bondedFrom = {}; var truckCount = {}; var actualBonded = [];
  // what one bill of a release counts for its freight or its trucking: whole cents when its own lines hold both, else its share
  function partAmount(b, name) { return b.part_amounts ? b.part_amounts[name] : b.share !== undefined ? b.share : b.amount; }
  function addShare(map, rel, amount, bill, field) {
    if (field) { var o = map[rel] || (map[rel] = { actual: null, estimate: null, bills: [] }); o.actual = r2((o.actual || 0) + amount); o.bills.push(bill); }
    else { map[rel] = r2((map[rel] || 0) + amount); }
  }
  const shippingIndex = indexWarehouseShippingReferences(d.warehouseRows || []);
  const shippingConflicts = outboundBillConflicts(Object.values(billById), shippingIndex);
  const hubEstimates = typedEstimates(d.partEstimates);
  Object.keys(billById).forEach(function (id) {
    var b = billById[id]; var type = b.bill_type;
    if (b.shipment_direction === 'operational') { return; } // v55.83-ZY — Operational = not for a shipment: never on a release or its P&L
    // v55.83-ZY (Codex ZY-01) — an Other services bill tied to a shipment (a release in this report, not Operational) is never silently
    // dropped: it is listed under "Amounts NOT yet placed" and flagged, so that container's margin never looks complete without it
    if (type === 'other_services') {
      var relsS = splitReleases(b.release_number); var mineS = relsS.filter(function (r) { return relKnown[r.key]; });
      if (!mineS.length) { return; }
      var amtS = r2(b.total_amount); var relWords = mineS.map(function (r) { return r.raw; });
      unallocated.push({ what: 'other_services_on_release', bill: b.bill_number, vendor: b.vendor_name, release: relWords.join(', '), amount: amtS, why: 'an Other services bill tied to this shipment — NOT counted in that container’s profit yet (the profit shown is without it)' });
      flags.push({ kind: 'service_bill_on_release_not_counted', bill: b.bill_number, vendor: b.vendor_name, releases: relWords, amount: amtS });
      return;
    }
    if (type !== 'trucking' && type !== 'shipping' && type !== 'bonded_brokerage') { return; }
    const link = type === 'bonded_brokerage' ? { releases: splitReleases(b.release_number) } : outboundBillReleases(b, shippingIndex);
    var rels = link.releases;
    var mineRels = rels.filter(function (r) { return relKnown[r.key]; });
    var amount = r2(b.total_amount);
    var info = { bill_id: b.id, bill_number: b.bill_number, vendor: b.vendor_name, bill_date: b.bill_date, amount: amount, type: type };
    if (link.unresolved && b.shipment_direction !== 'inbound' && inPeriod({ invoice_date: b.bill_date })) {
      unallocated.push({ what: 'container bill needs review', bill: b.bill_number, vendor: b.vendor_name, bill_date: b.bill_date, amount, why: 'No single warehouse order could be verified for ' + link.unresolved.join(', ') + '. Confirm the release on the bill.' });
    }
    if (link.containers) info.matched_containers = link.containers;
    if (link.invoice) info.matched_invoice = link.invoice;
    if (type === 'bonded_brokerage') {
      var isBonded = /bond/i.test(String(b.vendor_name || ''));
      // v55.83-TC — bonded is the standard $200 per Houston shipment; actual bonded bills are listed for comparison, never added on top
      // v55.83-TN (Max, Nov 17: 'no need for brokerage column as bonded are the same thing') — a brokerage bill IS the bond cost, so it is
      // listed for comparison only, like a bonded bill; the standard $200 per Houston container is what goes into the P&L (never both).
      // v55.83-TN (Max, Nov 17: "the actual brokerage bills for a specific release can override the $200, but only if sure; otherwise keep
      // 200") — SURE = the bill names exactly ONE release, it is a Houston (1002-) release, and that release is in this report. Then the
      // bill amount REPLACES the $200 for that container. A bill with no release, several releases or a non-Houston release is listed for
      // comparison only and the $200 stays.
      if (rels.length === 1 && mineRels.length === 1 && releaseOrigin(rels[0].raw, '').origin === 'HOUSTON') {
        var bk = rels[0].key; bondBill[bk] = r2((bondBill[bk] || 0) + amount); (bondBillInfo[bk] = bondBillInfo[bk] || []).push(info);
        return;
      }
      if (inPeriod({ invoice_date: b.bill_date })) { actualBonded.push(Object.assign({ why_not_used: !rels.length ? 'no release number' : (rels.length > 1 ? 'covers several releases' : 'not a Houston release') }, info)); }
      return;
      if (!rels.length) { if (inPeriod({ invoice_date: b.bill_date })) { unallocated.push({ what: isBonded ? 'bonded_pool' : 'brokerage_pool', bill: b.bill_number, vendor: b.vendor_name, bill_date: b.bill_date, amount: amount, why: 'no release number on this bill — it must be assigned to Houston releases by a person' }); } return; }
      if (!mineRels.length) { return; }
      var notHouston = rels.filter(function (r) { return releaseOrigin(r.raw, '').origin !== 'HOUSTON'; });
      if (notHouston.length) { flags.push({ kind: 'brokerage_bill_on_non_houston_release', bill: b.bill_number, vendor: b.vendor_name, releases: notHouston.map(function (r) { return r.raw; }), amount: amount }); unallocated.push({ what: isBonded ? 'bonded' : 'brokerage', bill: b.bill_number, vendor: b.vendor_name, amount: amount, why: 'its release is not a Houston release (or its origin is unknown)' }); return; }
      var sB = splitBillAcrossReleases({ amount: amount, releases: rels.map(function (r) { return { release: r.raw }; }) }, relPounds);
      if (sB.problem && sB.problem !== 'duplicate_release_link') { flags.push({ kind: 'bill_split_unresolved', bill: b.bill_number, vendor: b.vendor_name, why: sB.problem, amount: amount }); unallocated.push({ what: isBonded ? 'bonded' : 'brokerage', bill: b.bill_number, amount: amount, why: sB.problem }); return; }
      Object.keys(sB.shares).forEach(function (rel) { addShare(isBonded ? bonded : brokerage, rel, sB.shares[rel], info, false); });
      return;
    }
    // trucking / shipping: only OUTBOUND bills are our outbound transportation expense
    if (!mineRels.length) { return; }
    if (b.shipment_direction !== 'outbound') { flags.push({ kind: 'transport_bill_not_marked_outbound', bill: b.bill_number, vendor: b.vendor_name, releases: rels.map(function (r) { return r.raw; }), direction: b.shipment_direction || null, amount: amount }); return; }
    const orderIssue = unresolvedBillOrder(b);
    if (orderIssue) {
      unallocated.push({ what: 'shipment order needs review', bill: b.bill_number, vendor: b.vendor_name, bill_date: b.bill_date, amount, release: rels.map(r => r.raw).join(', '), why: orderIssue.text });
      return;
    }
    if (rels.some(r => !billCanSupplyActual(b, shippingConflicts.get(r.key + ':' + type)))) {
      unallocated.push({ what: 'duplicate transport bill', bill: b.bill_number, vendor: b.vendor_name, bill_date: b.bill_date, amount, release: rels.map(r => r.raw).join(', '), why: 'Only one ' + (type === 'shipping' ? 'shipping' : 'trucking') + ' bill is allowed per release. Check the other bill before counting this cost.' });
      return;
    }
    // One bill for several releases: the shares the bill itself shows (the same rule, or what a person typed there), never by weight: an order
    // without pounds does not make the bill disappear, and the shares always add up to the bill.
    if (rels.length > 1 && d.billShares === null) { // the typed shares could not be read: this bill waits, it is never shared by a guess
      unallocated.push({ what: 'shares of the bill could not be read', bill: b.bill_number, vendor: b.vendor_name, bill_date: b.bill_date, amount, release: rels.map(r => r.raw).join(', '), why: 'This bill is for several releases and the share of each one could not be read. Load the report again.' });
      return;
    }
    const shared = rels.length > 1 ? sharesOfBill(b, rels, linesOfBill[b.id] || [], { index: shippingIndex, typed: hubEstimates, saved: d.billShares }) : null;
    if (shared) { info.shared_between = rels.map(function (r) { return r.raw; }); info.share_rule = shared.words; }
    var sT = splitBillAcrossReleases({ amount: amount, releases: rels.map(function (r, i) { return { release: r.raw, share: shared ? shared.shares[i].cents / 100 : undefined }; }) }, relPounds);
    if (sT.problem && sT.problem !== 'duplicate_release_link') { flags.push({ kind: 'bill_split_unresolved', bill: b.bill_number, vendor: b.vendor_name, why: sT.problem, amount: amount }); unallocated.push({ what: 'outbound_cost', bill: b.bill_number, amount: amount, why: sT.problem }); return; }
    // v55.83-SCO — the bill's own lines decide its parts (a vendor that does both); a bill that shows both but cannot be told apart is
    // ONE combined amount for the release, flagged for a person to split
    var bp = billPartsFromLines(b, linesOfBill[b.id]);
    var relsOfBill = Object.keys(sT.shares); var partCents = bp && bp.split ? partsOfShares(relsOfBill.map(function (rel) { return Math.round(sT.shares[rel] * 100); }), bp.split.freight) : null;
    if (bp && bp.split) { info.part_split = bp.split; if ((type === 'trucking' ? bp.split.trucking : bp.split.freight) < 0.9999) { flags.push({ kind: 'bill_split_by_its_lines', bill: b.bill_number, bill_id: b.id, vendor: b.vendor_name, bill_type: type, releases: rels.map(function (r) { return r.raw; }), amount: amount, freight: r2(partCents.reduce(function (s, one) { return s + one.freight; }, 0) / 100), trucking: r2(partCents.reduce(function (s, one) { return s + one.trucking; }, 0) / 100) }); } }
    if (bp && bp.unsplit) { info.unsplit = true; info.unsplit_why = bp.why; }
    relsOfBill.forEach(function (rel, i) {
      addShare(outbound, rel, sT.shares[rel], Object.assign({ share: sT.shares[rel], part_amounts: partCents ? { freight: partCents[i].freight / 100, trucking: partCents[i].trucking / 100 } : null }, info), true);
      if (type === 'trucking') { truckCount[rel] = (truckCount[rel] || 0) + 1; }
    });
  });
  Object.keys(truckCount).forEach(function (rel) { if (truckCount[rel] > 1) { flags.push({ kind: 'two_trucking_bills_on_one_release', release: relRaw[rel] || rel, count: truckCount[rel], bills: (outbound[rel].bills || []).filter(function (x) { return x.type === 'trucking'; }).map(function (x) { return x.bill_number; }) }); } });
  // v55.83-TC — $200 bonded per Houston (1002-) shipment. v55.83-TL (Max, Nov 17: "anything coming out of the USA that's not paper or
  // [foil] should have a $200 bond charge on that container") — a container carrying only paper / foil has no bond charge.
  var noBondRel = {};
  p1.cells.forEach(function (c) { if (!c.release) { return; } if (!isPaperOrFoil(c.description) && !isPaperOrFoil(c.product)) { noBondRel[c.release] = false; } else if (noBondRel[c.release] === undefined) { noBondRel[c.release] = true; } });
  Object.keys(relKnown).forEach(function (rel) {
    if (bondBill[rel] !== undefined) { bonded[rel] = bondBill[rel]; bondedFrom[rel] = 'bill ' + bondBillInfo[rel].map(function (x) { return x.bill_number; }).join(', '); return; } // a bill for this one container wins
    if (releaseOrigin(relRaw[rel] || rel, '').origin === 'HOUSTON') { bonded[rel] = noBondRel[rel] === true ? 0 : BONDED_PER_HOUSTON_RELEASE; bondedFrom[rel] = noBondRel[rel] === true ? 'none — paper / foil' : 'standard $200'; }
  });
  // v55.83-TL (Max, Nov 17: "trucking is its own type of business ... add columns for the trucking and the freight forwarding or
  // shipping, two different columns. So when you have one number, you can show it ... we should manually be able to enter it, and
  // then it gets overridden if you have a bill ... for that specific release number") — per release, EACH PART on its own:
  //   1 the Hub bill for that part (trucking bill / shipping bill) = final
  //   2 a figure typed in the Hub for that part (this release)
  //   3 Nextrade "Shipping In Progress" (estimate)
  // A part with nothing stays empty; the other part is still shown and used. Older typed totals are used only when no part is known.
  // v55.83-YE (Max, 23 Nov: "The first thing that always overrides everything is going to be the actual bill ... The shipping costs, the
  // invoices shipping cost box, whenever it's filled, that becomes the first thing ... besides the actual [bill] ... whatever's in the
  // next trade warehouse estimate, you use that third. And then the fourth would be typed by hand in either the hub or in the P&L
  // boxes.") — THE ORDER NOW, for each release:
  //   1 the bill for a part (always; a later bill that differs still wins)
  //   2 the invoice's "Our shipping cost" box whenever filled (ONE amount for trucking + freight together)
  //   3 typed by hand (rev2, Max 23 Nov: "if we manually enter it. So that will override it"): a part typed in the Hub (also $0), the total
  //     typed for the release, the P&L boxes
  //   4 NextTrade warehouse: a typed correction first, then Shipping In Progress
  //   EXW with no shipping line on every invoice of the release (rev2: "if it's X work, then the shipping is zero, and our cost is zero
  //   ... unless there's a bill that overrides it") = $0; only a bill changes that
  // With the box filled, only BILLS count beside it: both parts billed → the bills; one part billed → the box stays the cost unless
  // that bill alone is larger (VS rule, the box as the combined amount); no bill → the box.
  function numOrNull(v) { return v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : r2(v); }
  var typedPart = {}; (d.partEstimates || []).forEach(function (e) { var o = typedPart[e.release_key] || (typedPart[e.release_key] = {}); var v = numOrNull(e.amount); if (v !== null && (e.part === 'trucking' || e.part === 'freight')) { o[e.part] = { amount: v, note: e.note || null }; } });
  // v55.83-WH (Max, Nov 20: "a way to signify what the charges are for in terms of shipping to break it down internally ... the 2100
  // also includes bond fees. It might include something else") — the internal breakdown of a shipping charge, typed on the invoice:
  //   trucking / freight  → the same typed parts as before (a bill replaces ONLY its own part)
  //   other               → a shipping cost of its own (labelled), added to the release's shipping cost exactly once
  //   bond                → INFORMATION only: the bond cost is already in goods cost ($ per Houston container), never deducted twice
  var otherPart = {}; var bondInfo = {};
  (d.partEstimates || []).forEach(function (e) { var v2 = numOrNull(e.amount); if (v2 === null) { return; } if (e.part === 'other' && v2 > 0) { otherPart[e.release_key] = { amount: v2, note: e.note || null }; } if (e.part === 'bond') { bondInfo[e.release_key] = { amount: v2, note: e.note || null }; } });
  // v55.83-VS (Codex 07:30) — worked out here, before the parts, because the shipping cost typed on the invoice is a COMBINED
  // amount too (freight + trucking we expect to pay) and gets the same protection as a combined total typed for the release.
  // Order between the two combined sources is unchanged: the total typed for the release first, the invoice form second.
  var invEst = invoiceEstimatesByRelease(engineInvoices.map(function (iv) { return { invoice_id: iv.id, invoice_number: iv.number, shipping_terms: iv.shipping_terms, shipping_cost_estimate: iv.shipping_cost_estimate, releases: iv.releases }; }), relPounds);
  (invEst.__unresolved || []).forEach(function (u) { flags.push({ kind: 'invoice_shipping_estimate_split_unresolved', invoice: u.invoice, releases: u.releases.map(function (k) { return relRaw[k] || k; }), amount: u.amount }); });
  delete invEst.__unresolved;
  // v55.83-WE (Max, Nov 20: "i updated [it] to be EXW. trucking cost is no longer unknown if just exw. Means we don't cover any
  // shipping ... it should know what the assumed thing is — it is 0") — a release whose invoices ALL say EXW on the invoice form,
  // none of them charging shipping on a line: we pay no trucking and no freight. It is a known 0 (like the customer's own
  // transport), used only when there is no bill, no typed figure, no warehouse figure and no combined amount for the release.
  var relExw = {}; var relNotExw = {};
  engineInvoices.forEach(function (iv) { (iv.releases || []).forEach(function (k) { if (iv.shipping_terms === 'EXW' && !iv.has_shipping_line) { relExw[k] = true; } else { relNotExw[k] = true; } }); });
  // v55.83-SCO (Max 8 Dec: "customers doing their trucking or customers doing their freight ... automatically 0") — the two switches on
  // the invoice, for every release on it. A part is the customer's only when EVERY invoice of the release says so (one invoice that does
  // not → we pay part of it → the normal order). EXW with no shipping line means both, as before.
  var custDoes = {};
  engineInvoices.forEach(function (iv) { (iv.releases || []).forEach(function (k) { var o = custDoes[k] || (custDoes[k] = { trucking: true, freight: true });
    if (!iv.customer_does_trucking) { o.trucking = false; } if (!iv.customer_does_freight) { o.freight = false; } }); });
  function customerDoes(rel, name) { return !!(custDoes[rel] && custDoes[rel][name]); }
  var whUsed = {}; var partsUsed = {};
  // v55.83-YE — the invoice box (rank 2) for a release, or null (shared by the cost and the Containers list)
  function boxOf(rel) { return (invEst[rel] && invEst[rel].amount !== null && invEst[rel].amount !== undefined && !isNaN(Number(invEst[rel].amount))) ? r2(invEst[rel].amount) : null; }
  Object.keys(relKnown).forEach(function (rel) {
    var o = outbound[rel] || { actual: null, estimate: null, bills: [] };
    var wRows = warehouseOn ? (whByRel[rel] || []).filter(function (w) { return w.section === 'main' && !w.superseded; }) : [];
    if (wRows.length > 1) { flags.push({ kind: 'warehouse_cost_not_usable', release: relRaw[rel] || rel, why: 'release on several warehouse orders' }); }
    var wRow = wRows.length === 1 && !wRows[0].conflict ? wRows[0] : null;
    if (wRows.length === 1 && wRows[0].conflict) { flags.push({ kind: 'warehouse_cost_not_usable', release: relRaw[rel] || rel, why: 'test order or release on two warehouse orders' }); }
    // YE — the invoice box for this release (1 combined amount), or null when no invoice of the release has it filled
    var box = boxOf(rel);
    // YE rev2 — every invoice of the release is EXW with no shipping line = the customer ships it himself (several invoices, one not EXW
    // or with a shipping line → we ship part of it → the normal order, as before)
    var exwOnly = !!(relExw[rel] && !relNotExw[rel]);
    var relTotal = (estimateOf[rel] !== undefined && !isNaN(Number(estimateOf[rel]))) ? r2(estimateOf[rel]) : null;
    if (exwOnly) {
      var tpX = typedPart[rel] || {}; var typedNonZero = [tpX.trucking, tpX.freight].some(function (x) { return x && Number(x.amount) > 0; });
      if (box !== null && box > 0 || typedNonZero || (relTotal !== null && relTotal > 0)) { flags.push({ kind: 'amount_on_customer_shipped_release', release: relRaw[rel] || rel, box: box, typed_trucking: tpX.trucking ? tpX.trucking.amount : null, typed_freight: tpX.freight ? tpX.freight.amount : null, release_total: relTotal, used: 0, why: 'EXW with no shipping line — the customer ships it himself; our cost is $0 unless a bill comes in' }); }
    }
    var typed = typedPart[rel] || {};
    var ambTrucking = typed.trucking && /^from Wires Sent\.xlsx:\s*AMB\b/i.test(typed.trucking.note || '') ? typed.trucking.amount : null;
    function matchesTruckingWire(amount) {
      return ambTrucking !== null && amount !== null && amount > 0 && Math.abs(amount - ambTrucking) <= 0.5;
    }
    function part(name, billType) {
      // v55.83-SCO — a bill split by its own lines gives each part its lines' share; a bill that cannot be split is kept out here (it is
      // the combined amount below); any other bill counts under its bill type, as before
      var bl = (o.bills || []).filter(function (b) { return !b.unsplit && (b.part_split ? b.part_split[name] > 0.00001 : b.type === billType); });
      if (bl.length) {
        var amtB = r2(bl.reduce(function (s0, b) { return s0 + partAmount(b, name); }, 0));
        if (customerDoes(rel, name)) { flags.push({ kind: 'bill_for_part_customer_does', release: relRaw[rel] || rel, part: name, amount: amtB, bills: bl.map(function (b) { return b.bill_number; }), why: 'the invoice says the customer does their own ' + name + ', but a bill for it is in the Hub — the bill is used; check which is right' }); }
        return { amount: amtB, kind: 'bill', from: 'bill ' + bl.map(function (b) { var s = b.bill_number || '(no number)'; if (b.part_split) { s += ' (its ' + name + ' lines)'; } if (b.share !== undefined && Math.abs(b.share - b.amount) > 0.005) { s += ' — this release’s share of ' + money(b.amount); } return s; }).join(', ') };
      }
      // v55.83-SCO — the customer does this part (ticked on every invoice of the release): $0, never "needs to be entered"; only a bill changes it
      if (customerDoes(rel, name) && !exwOnly) { return { amount: 0, kind: 'own_transport', from: 'the customer does their own ' + name + ' (ticked on the invoice)' }; }
      // YE rev2 (Max 23 Nov: "if it's X work [EXW], then the shipping is zero, and our cost is zero ... unless there's a bill that overrides
      // it. Otherwise, it's zero") — the customer ships it himself (every invoice of the release EXW with no shipping line): $0, only a bill
      // changes that (a box, a typed figure or a warehouse estimate from before the customer took the shipping over is NOT used — flagged)
      if (exwOnly) { return { amount: 0, kind: 'own_transport', from: 'EXW on the invoice — the customer arranges the shipping (no cost to us)' }; }
      if (box !== null) { return null; } // YE 2 — the box is filled: only a BILL counts beside it (typed and warehouse figures are not used)
      // YE rev2 3 (Max: "unless an override also overrides the estimate, shipping estimate ... from the warehouse ... if we manually enter
      // it. So that will override it") — a figure typed by hand in the Hub (also $0) comes BEFORE the warehouse
      var tp = typed[name];
      var importedTruckingAsFreight = name === 'freight' && tp && /^MasterReport FF wire\b/i.test(tp.note || '') && matchesTruckingWire(tp.amount);
      if (tp && !importedTruckingAsFreight) { return { amount: tp.amount, kind: 'manual', from: 'typed in the Hub' + (tp.note ? ' — ' + tp.note : '') }; }
      if (importedTruckingAsFreight) { flags.push({ kind: 'freight_wire_matches_trucking', release: relRaw[rel] || rel, amount: tp.amount, why: 'MasterReport freight wire matches the AMB trucking wire. Verify a separate forwarder invoice or payment.' }); }
      if (relTotal !== null) { return null; } // a total typed by hand for the release is ALSO a manual figure: it beats the warehouse parts
      if (wRow) { // YE rev2 4 — NextTrade warehouse: a typed correction first, then Shipping In Progress
        var wm = numOrNull(wRow['manual_' + name]); if (wm !== null) { return { amount: wm, kind: 'manual', from: 'typed correction (warehouse)' }; }
        var u = numOrNull(wRow[name + (wRow[name + '_kind'] === 'bill' ? '_estimate' : '_used')]);
        if (name === 'freight' && !wRow.freight_invoice && u === numOrNull(wRow.freight_final) && matchesTruckingWire(u)) {
          if (!importedTruckingAsFreight) { flags.push({ kind: 'freight_wire_matches_trucking', release: relRaw[rel] || rel, amount: u, why: 'Warehouse freight wire matches the AMB trucking wire. Verify a separate forwarder invoice or payment.' }); }
          u = numOrNull(wRow.freight_estimate);
        }
        if (u !== null) { return { amount: u, kind: wRow[name + '_kind'] === 'own_transport' ? 'own_transport' : 'estimate', from: wRow[name + '_kind'] === 'own_transport' ? 'customer’s own transport (Nextrade)' : 'Nextrade Shipping In Progress' }; }
      }
      return null;
    }
    var t = part('trucking', 'trucking'); var f = part('freight', 'shipping');
    var pu = { trucking: t, freight: f, legacy_total: null };
    partsUsed[rel] = pu;
    // v55.83-SCO (Max 8 Dec) — a bill that covers BOTH freight and trucking but cannot be split by its lines: not guessed. It is ONE
    // combined amount for the release (a bill, so it beats every estimate, box or typed figure); another part's own bill still counts
    // beside it. Flagged so a person splits it (Work Feed, with a button to the bill).
    var ubl = (o.bills || []).filter(function (b) { return b.unsplit; });
    if (ubl.length) {
      var ubAmt = r2(ubl.reduce(function (s0, b) { return s0 + (b.share !== undefined ? b.share : b.amount); }, 0));
      ubl.forEach(function (b) { flags.push({ kind: 'bill_covers_freight_and_trucking', release: relRaw[rel] || rel, release_key: rel, bill: b.bill_number, bill_id: b.bill_id, vendor: b.vendor, amount: b.share !== undefined ? b.share : b.amount, why: 'bill covers freight and trucking — split it (' + (b.unsplit_why || 'its lines cannot be told apart') + ')' }); });
      var tB = t && (t.kind === 'bill' || t.kind === 'own_transport') ? t : null; var fB = f && (f.kind === 'bill' || f.kind === 'own_transport') ? f : null;
      pu.trucking = tB; pu.freight = fB;
      pu.combined_total = ubAmt; pu.combined_remainder = ubAmt; pu.combined_from = 'bill ' + ubl.map(function (b) { return b.bill_number || '(no number)'; }).join(', ') + ' — covers freight and trucking, not split yet';
      var ou = outbound[rel] || (outbound[rel] = o);
      ou.actual = r2(ubAmt + (tB ? tB.amount : 0) + (fB ? fB.amount : 0)); ou.estimate = null; ou.partial = false; ou.unsplit_bill = true;
      return;
    }
    // YE (b) — the parts typed under "Inside the shipping" fill the box (XV); when the box was changed afterwards they differ: the box wins, said
    var tpB = typedPart[rel] || {};
    if (box !== null && tpB.trucking && tpB.freight && Math.abs(r2(tpB.trucking.amount + tpB.freight.amount) - box) > 0.005) { flags.push({ kind: 'typed_parts_differ_from_invoice_box', release: relRaw[rel] || rel, typed_trucking: tpB.trucking.amount, typed_freight: tpB.freight.amount, box: box, used: 'invoice box' }); }
    if (!t && !f) {
      if (box !== null) { // YE 2 — no bill: the invoice box is the cost (before any warehouse or hand-typed figure)
        var lb = outbound[rel] || (outbound[rel] = o); lb.actual = null; lb.estimate = box; lb.from_invoice_form = true; pu.legacy_total = box; pu.combined_from = 'invoice form';
        if (invEst[rel].differ) { flags.push({ kind: 'invoice_shipping_estimates_differ', release: relRaw[rel] || rel, invoices: invEst[rel].invoices, used: invEst[rel].amount }); }
      } else if (estimateOf[rel] !== undefined && !isNaN(Number(estimateOf[rel]))) { var lo = outbound[rel] || (outbound[rel] = o); lo.actual = null; lo.estimate = r2(estimateOf[rel]); pu.legacy_total = lo.estimate; }
      return;
    }
    var oo = outbound[rel] || (outbound[rel] = o);
    var amt = r2((t ? t.amount : 0) + (f ? f.amount : 0));
    // v55.83-VS (Max to Codex, Nov 20: a combined shipping amount "may cover both shipping and trucking"; a manual trucking 0 "must
    // NOT replace or zero out" it) — THE RULE when a single combined total is recorded for the release:
    //   - no part known            → the combined total is the cost (as before);
    //   - BOTH parts known          → trucking + freight is the cost: an explicit split replaces the combined total (as before);
    //   - exactly ONE part known    → the combined total STAYS the cost. The known part (also 0) is shown as that part; the rest
    //     stays "combined, breakdown not separated" — it is NOT relabelled as the other part, and nothing is counted twice.
    //     Only when the one known part alone is larger than the combined total does the larger figure win, and it is flagged.
    // YE — the combined amount: the invoice box first (rank 2), the total typed for the release only when the box is empty (rank 3, typed
    // by hand); a release the customer ships himself (EXW, no shipping line) has none — its cost is $0 unless a bill (rev2)
    var comb = null; var combFromInvoice = false;
    if (exwOnly) { comb = null; }
    else if (box !== null) { comb = box; combFromInvoice = true; }
    else if (relTotal !== null) { comb = relTotal; }
    var combinedKept = false;
    if (comb !== null && (!t || !f)) {
      var one = t || f;
      if (one.amount > comb + 0.005) { flags.push({ kind: 'part_exceeds_combined_total', release: relRaw[rel] || rel, part: t ? 'trucking' : 'freight', part_amount: one.amount, combined_total: comb }); }
      else { amt = comb; }
      combinedKept = true; pu.combined_total = comb; pu.combined_remainder = r2(amt - one.amount); pu.combined_from = combFromInvoice ? 'invoice form' : 'typed for the release';
      if (combFromInvoice) { oo.from_invoice_form = true; if (invEst[rel].differ) { flags.push({ kind: 'invoice_shipping_estimates_differ', release: relRaw[rel] || rel, invoices: invEst[rel].invoices, used: invEst[rel].amount }); } }
    }
    // WH — "other" is added once, only where the cost is built from its parts (a combined amount already includes everything)
    var oth = (!combinedKept && otherPart[rel]) ? otherPart[rel] : null;
    if (oth) { amt = r2(amt + oth.amount); pu.other = { amount: oth.amount, label: oth.note || 'other shipping cost' }; }
    var known = [t, f].filter(function (x) { return !!x; });
    var allBill = !oth && known.every(function (x) { return x.kind === 'bill'; });
    // Codex 16 Nov (P1) kept: when Nextrade has the order and says a part is still missing, a bill for the other part is not "complete"
    var partial = !!wRow && (!t || !f) && !combinedKept; // with a combined total the whole cost is known, so nothing is "partly missing"
    if (allBill && !partial && !combinedKept) { oo.actual = amt; oo.estimate = null; } else { oo.actual = null; oo.estimate = amt; }
    oo.partial = partial;
    if (wRow && known.some(function (x) { return x.kind !== 'bill' && x.from.indexOf('Nextrade') >= 0; })) { whUsed[rel] = { final: false, amount: amt, row: wRow }; oo.warehouse = { amount: amt, final: false, order_id: wRow.order_id, link: wRow.source_link }; }
    if (partial) { flags.push({ kind: 'warehouse_cost_not_usable', release: relRaw[rel] || rel, why: (!t ? 'trucking' : 'freight') + ' missing in the warehouse — the other part is used' }); }
  });

  // v55.83-TG — the shipping cost typed ON THE INVOICE: an ESTIMATE, used only when the release has no bill, no typed release
  // estimate and no warehouse figure. A bill always replaces it (Max: "Final confirmed value is based on bill").
  Object.keys(invEst).forEach(function (rel) {
    if (!relKnown[rel]) { return; }
    var o = outbound[rel];
    if (o && ((o.actual !== null && o.actual !== undefined) || (o.estimate !== null && o.estimate !== undefined))) { return; }
    o = outbound[rel] || (outbound[rel] = { actual: null, estimate: null, bills: [] });
    o.estimate = invEst[rel].amount; o.from_invoice_form = true;
    // Codex 07:30 — the same "combined, not separated" mark as a total typed for the release: known money, not missing parts
    if (partsUsed[rel] && !partsUsed[rel].trucking && !partsUsed[rel].freight) { partsUsed[rel].legacy_total = r2(invEst[rel].amount); partsUsed[rel].combined_from = 'invoice form'; }
    if (invEst[rel].differ) { flags.push({ kind: 'invoice_shipping_estimates_differ', release: relRaw[rel] || rel, invoices: invEst[rel].invoices, used: invEst[rel].amount }); }
  });

  // pass 2 — everything
  var lineCostCorrections = Array.isArray(d.lineCostCorrections)
    ? new Map(d.lineCostCorrections.map(function (row) { return [row.invoice_item_id, row]; })) : null;
  var full = buildCells({ invoices: engineInvoices, groupOf: groupOf, costOf: costOf, lineCostCorrections: lineCostCorrections,
    outbound: outbound, brokerage: brokerage, bonded: bonded, factors: factors });
  // Shipping cost shares support markup checks only; they never become revenue.
  var shareOf = {}; var shareKind = {}; var shareBad = {};
  full.cells.forEach(function (c) {
    if (c.outbound_cost === null || c.outbound_cost === undefined) { shareBad[c.invoice_id] = true; return; }
    shareOf[c.invoice_id] = r2((shareOf[c.invoice_id] || 0) + c.outbound_cost);
    if (c.outbound_kind === 'estimate') { shareKind[c.invoice_id] = 'estimate'; }
  });
  // v55.83-TG (Max, Nov 16) — what we CHARGE for shipping must be at least our shipping cost + 7% on "CNF with a separate shipping
  // line", and on EXW when a shipping line was added. EXW with no shipping line must have no shipping cost of ours.
  engineInvoices.forEach(function (iv) {
    var t2 = iv.effective_terms; if (t2 !== 'CNF_SEPARATE' && t2 !== 'EXW') { return; }
    var chargedAmt = r2(iv.lines.reduce(function (s, l) { return s + ((l.transport === true || (l.transport !== false && isTransportLine(l.description))) ? (Number(l.amount) || 0) : 0); }, 0));
    var cost = shareBad[iv.id] ? null : (shareOf[iv.id] || 0);
    var kindC = shareKind[iv.id] === 'estimate' ? 'estimate' : 'bill';
    if (t2 === 'EXW' && !(chargedAmt > 0)) { if (cost > 0) { flags.push({ kind: 'exw_but_shipping_cost_on_release', invoice: iv.number, invoice_id: iv.id, cost: cost, cost_kind: kindC }); } return; }
    if (t2 === 'CNF_SEPARATE' && !(chargedAmt > 0)) { flags.push({ kind: 'cnf_separate_without_shipping_line', invoice: iv.number, invoice_id: iv.id }); return; }
    if (cost === null) { flags.push({ kind: 'shipping_markup_not_checkable', invoice: iv.number, invoice_id: iv.id, charged: chargedAmt }); return; }
    var need = minShippingCharge(cost);
    if (chargedAmt < need - 0.005) { flags.push({ kind: 'shipping_charged_below_cost_plus_7pct', invoice: iv.number, invoice_id: iv.id, charged: chargedAmt, cost: cost, cost_kind: kindC, minimum: need, short_by: r2(need - chargedAmt) }); }
  });
  var suggestOf = {}; engineInvoices.forEach(function (i) { suggestOf[i.id] = i._suggest; });
  full.cells.forEach(function (c) {
    var ro = c.release ? releaseOrigin(relRaw[c.release] || c.release, '') : { origin: '', source: 'no release' };
    c.release_raw = c.release ? (relRaw[c.release] || c.release) : ''; c.origin = ro.origin; c.origin_source = ro.source;
    c.cost_origin = supplierPools[ro.origin] ? ro.origin : null;
    c.outbound_bills = c.release && outbound[c.release] ? outbound[c.release].bills : [];
    // v55.83-TL — this sale's share of the release's TRUCKING and FREIGHT, each on its own (same pounds share as the outbound total).
    // freight = outbound − trucking, so the two always add up to the outbound column exactly.
    c.bonded_from = c.release ? (bondedFrom[c.release] || null) : null; // v55.83-TN — standard $200, none (paper / foil) or the bill
    var pu = c.release ? partsUsed[c.release] : null; var ob0 = c.release ? outbound[c.release] : null;
    c.shipping_total_resolved = !!ob0 && !ob0.partial && c.outbound_cost !== null && c.outbound_cost !== undefined;
    var relTot = ob0 ? (ob0.actual !== null && ob0.actual !== undefined ? ob0.actual : ob0.estimate) : null;
    c.trucking_cost = null; c.freight_cost = null; c.trucking_kind = pu && pu.trucking ? pu.trucking.kind : null; c.freight_kind = pu && pu.freight ? pu.freight.kind : null;
    c.trucking_from = pu && pu.trucking ? pu.trucking.from : null; c.freight_from = pu && pu.freight ? pu.freight.from : null;
    // v55.83-VS (Codex 07:00 P1) — a single shipping total typed for the release (older way), not divided into trucking and freight:
    // the money IS known. The screen must say "not divided", never "missing".
    // … and (Max to Codex) the part of a combined total that stays undivided after ONE part was typed: also known money.
    c.shipping_total_unsplit = pu && pu.legacy_total !== null && pu.legacy_total !== undefined ? pu.legacy_total : (pu && pu.combined_remainder !== undefined ? pu.combined_remainder : null);
    c.weight_blockers = (c.release && relBadNames[c.release]) ? relBadNames[c.release] : [];
    c.shipping_other = null; c.shipping_other_label = null; c.bond_inside_shipping = (c.release && bondInfo[c.release]) ? bondInfo[c.release].amount : null;
    c.shipping_combined = c.shipping_total_unsplit !== null; c.shipping_combined_from = c.shipping_combined ? ((pu && pu.combined_from) || 'typed for the release') : null;
    if (pu && c.outbound_cost !== null && c.outbound_cost !== undefined && relTot > 0) {
      var tAmt = pu.trucking ? pu.trucking.amount : 0;
      if (pu.trucking) { c.trucking_cost = r2(c.outbound_cost * tAmt / relTot); }
      // Codex 07:20 P1 — with a combined total kept, EACH known part is its own share of the cost (its own amount ÷ the release
      // total); what is left is the combined remainder, never added to freight. Without a combined total freight is the rest, so
      // trucking + freight = outbound to the cent, as before.
      if (pu.combined_remainder !== undefined) {
        if (pu.freight) { c.freight_cost = r2(c.outbound_cost * pu.freight.amount / relTot); }
        c.shipping_combined_share = r2(c.outbound_cost - (c.trucking_cost || 0) - (c.freight_cost || 0)); // this sale's share of the undivided remainder: parts + this = outbound, to the cent
      } else {
        if (pu.other) { c.shipping_other = r2(c.outbound_cost * pu.other.amount / relTot); c.shipping_other_label = pu.other.label; }
        if (pu.freight) { c.freight_cost = r2(c.outbound_cost - (c.trucking_cost || 0) - (c.shipping_other || 0)); }
      }
    } else if (pu && relTot === 0 && c.outbound_cost === 0) { if (pu.trucking) { c.trucking_cost = 0; } if (pu.freight) { c.freight_cost = 0; } if (pu.combined_remainder !== undefined) { c.shipping_combined_share = 0; } }
    if (pu && pu.legacy_total !== null && pu.legacy_total !== undefined && c.outbound_cost !== null && c.outbound_cost !== undefined) { c.shipping_combined_share = c.outbound_cost; } // nothing divided: the whole share is combined
    if (c.group_id && !(billKeysOfGroup[c.group_id] || []).length) { c.flags.push('no_bill_description_linked'); }
    if (!c.group_id && c.base_cost === null) { c.flags.push('not_grouped_no_cost_source'); }
    // v55.83-TE (Max, Nov 16: "why does the second not have an avg cost") — say WHY a cost is missing, one reason per sale
    if (c.base_cost === null) {
      c.cost_missing_reason = c.cost_correction_applied ? 'corrected cost rate needed'
        : c.pounds === null ? 'unit not set'
        : !c.group_id ? 'not in a product group'
        : !(billKeysOfGroup[c.group_id] || []).length ? 'no supplier description linked'
        : c.flags.indexOf('supplier_origin_unknown') >= 0 ? 'release origin is unknown; supplier pool not selected'
        : c.flags.indexOf('supplier_origin_pool_missing') >= 0 ? 'no linked supplier purchases with matching release origin'
        : c.flags.indexOf('purchase_line_without_cost') >= 0 ? 'a linked supplier bill line has no cost'
        : c.flags.indexOf('allocation_unresolved_missing_weight') >= 0 ? 'a weight on the invoice is missing'
        : !(linkStats[c.group_id] || {}).lines ? 'the linked supplier descriptions have no bill lines in the Hub'
        : !(linkStats[c.group_id] || {}).usable ? 'the linked supplier bill lines have no unit (lb / kg / ton …)'
        : 'no linked purchase dated on or before this sale (first one: ' + linkStats[c.group_id].first + ')';
    }
  });
  if (d.inboundCostContext) {
    var inboundProjection = projectInboundOrderCosts(Object.assign({}, d.inboundCostContext, { cells: full.cells }));
    full.cells = inboundProjection.cells;
    inboundProjection.orders.filter(function (order) { return !order.applied; }).forEach(function (order) {
      flags.push({ kind: 'inbound_receipt_estimate_retained', release: order.release, reasons: order.flags });
    });
  }
  var cells = full.cells.filter(function (c) { return periodIds[c.invoice_id]; });
  cells.forEach(function (c) { c.name_key = nameKey(c.description); });
  // D3 (Max 9 Dec: "you're going to stretch it") — a direct load costed from its same-release supplier bill is charged the bill's
  // rate × the quantity SOLD, even when more was sold than the bill shows. When that happens it is said on the load and becomes a Work
  // Feed item ("It's likely the customer's invoiced on a different weight than the supplier ... you should make a note of it to someone
  // so they can take a look at it"). Counted over every sale of the release (not only these dates), shown when the release is in them.
  var soldVsBilled = {};
  full.cells.forEach(function (c) {
    if (c.cost_method !== 'release' || !c.release || !(c.pounds > 0)) { return; }
    var srcs = c.cost_sources || []; if (!srcs.length) { return; }
    var sk = c.release + '|' + srcs.map(function (x) { return String(x.bill_id) + ':' + String(x.line_id || x.description || ''); }).sort().join(',');
    var o = soldVsBilled[sk] || (soldVsBilled[sk] = { release: c.release, release_raw: c.release_raw || c.release, product: c.product, sources: srcs, sold_lb: 0, cells: [], invoices: {} });
    o.sold_lb += c.pounds; o.cells.push(c); o.invoices[c.invoice_id] = c.invoice;
  });
  var inPeriodIds = {}; full.cells.forEach(function (c) { if (periodIds[c.invoice_id]) { inPeriodIds[c.invoice_id + '|' + (c.line_id || '') + '|' + c.release] = true; } });
  Object.keys(soldVsBilled).forEach(function (sk) {
    var o = soldVsBilled[sk];
    var billed = o.sources.reduce(function (t, x) { return t + (Number(x.pounds) || 0); }, 0);
    if (!(billed > 0) || !(o.sold_lb > billed + 0.5)) { return; }
    var diff = Math.round((o.sold_lb - billed) * 100) / 100;
    var bills = []; var seenB = {}; o.sources.forEach(function (x) { if (x.bill_id && !seenB[x.bill_id]) { seenB[x.bill_id] = true; bills.push({ bill_id: x.bill_id, bill_number: x.bill_number || null, vendor: x.vendor || null }); } });
    var note = 'Sold ' + Math.round(o.sold_lb).toLocaleString('en-US') + ' lb on release ' + o.release_raw + ' but the supplier bill shows ' + Math.round(billed).toLocaleString('en-US') + ' lb (' + Math.round(diff).toLocaleString('en-US') + ' lb more sold). The cost is stretched: the bill\'s rate × the pounds sold. Likely: the customer was invoiced on a different weight than the supplier billed; or a second supplier bill is not entered yet; or a typing mistake on the invoice or the bill.';
    o.cells.forEach(function (c) { if (c.flags.indexOf('release_sold_more_than_billed') < 0) { c.flags.push('release_sold_more_than_billed'); } c.sold_more_than_billed = { billed_lb: Math.round(billed * 100) / 100, sold_lb: Math.round(o.sold_lb * 100) / 100, diff_lb: diff, note: note }; });
    var shown = o.cells.some(function (c) { return inPeriodIds[c.invoice_id + '|' + (c.line_id || '') + '|' + c.release]; });
    if (shown) { flags.push({ kind: 'release_sold_more_than_billed', release: o.release, release_raw: o.release_raw, product: o.product, billed_lb: Math.round(billed * 100) / 100, sold_lb: Math.round(o.sold_lb * 100) / 100, diff_lb: diff, bills: bills,
      invoices: Object.keys(o.invoices).map(function (id) { return { invoice_id: id, invoice: o.invoices[id] }; }), note: note }); }
  });
  // D5 (Max 9 Dec) — every line says what its inbound rests on: the actual receipt cost, the 2¢ / lb default, or none (1001- / 1003-)
  var inboundBasis = { actual: 0, default_2c: 0, none: 0 };
  cells.forEach(function (c) {
    c.inbound_basis = c.inbound_receipt_cost && c.inbound_receipt_cost.applied === true ? 'actual' : (c.inbound_exempt || Number(c.inbound_allowance) === 0) ? 'none' : 'default_2c';
    inboundBasis[c.inbound_basis]++;
    // D5 — WHY a line stayed on the 2¢ default, in plain words (first reason the receipt check gave; none = no receipt cost reached it)
    c.inbound_default_reason = c.inbound_basis !== 'default_2c' ? null : inboundDefaultReason(c, !!d.inboundCostContext);
  });
  var inPeriodFlag = function (f) { return !f.invoice_id || periodIds[f.invoice_id]; };
  flags = flags.concat(full.flags.filter(inPeriodFlag));
  unallocated = unallocated.concat(full.unallocated.filter(function (u) { return !u.invoice_id || periodIds[u.invoice_id]; }));

  var byProduct = summarize(cells, function (c) { return c.product_key; }, function (c) { return c.product; });
  byProduct.forEach(function (r) { r.grouped = r.key.indexOf('g:') === 0; });
  // v55.83-TA (Max, Nov 16: "merged with all numbers aggregated as one line with the averages showing on top line and underlying
  // values below it") — the same cells summed per ORIGINAL description inside each merged product. The lines underneath always
  // add up to the top line, because both are sums of the very same cells.
  var byProductName = summarize(cells.filter(function (c) { return c.product_key.indexOf('g:') === 0; }), function (c) { return c.product_key + '||' + c.name_key; }, function (c) { return String(c.description || '').trim(); });
  byProductName.forEach(function (r) { var ix = r.key.indexOf('||'); r.parent = r.key.substring(0, ix); r.name_key = r.key.substring(ix + 2); });
  byProductName.sort(function (a, b) { return b.goods_revenue - a.goods_revenue; });
  var byCustomer = summarize(cells, function (c) { return c.customer; });
  var byInvoice = summarize(cells, function (c) { return c.invoice_id; }, function (c) { return c.invoice; });
  // count the reasons behind every row's missing cost (same keys as the rows themselves)
  function whyMissing(rows, keyFn) {
    // v55.83-TJ (Max, Nov 17: "messages need to be more meaningful and link us directly to where we make the change") — each reason
    // also carries the product group it is about (when it is one group), the earliest sale date and the description, so the screen can
    // say it in plain words and open the exact place to fix it
    var m = {}; cells.forEach(function (c) { if (!c.cost_missing_reason) { return; } var k = keyFn(c); var o = m[k] || (m[k] = {});
      var e = o[c.cost_missing_reason] || (o[c.cost_missing_reason] = { sales: 0, groups: {}, first_sale: '', names: {} });
      e.sales++; if (c.group_id) { e.groups[c.group_id] = true; } e.names[String(c.description || '').trim()] = true;
      var dt = String(c.invoice_date || '').substring(0, 10); if (dt && (!e.first_sale || dt < e.first_sale)) { e.first_sale = dt; } });
    rows.forEach(function (r) { var o = m[r.key]; r.cost_missing_why = o ? Object.keys(o).map(function (w) { var e = o[w]; var gs = Object.keys(e.groups);
      return { why: w, sales: e.sales, group_id: gs.length === 1 ? gs[0] : null, first_sale: e.first_sale || null, names: Object.keys(e.names).slice(0, 5) }; }).sort(function (a, b) { return b.sales - a.sales; }) : []; });
  }
  whyMissing(byProduct, function (c) { return c.product_key; }); whyMissing(byProductName, function (c) { return c.product_key + '||' + c.name_key; });
  whyMissing(byCustomer, function (c) { return c.customer; }); whyMissing(byInvoice, function (c) { return c.invoice_id; });
  var invMeta = {}; engineInvoices.forEach(function (i) { invMeta[i.id] = { id: i.id, number: i.number, date: i.date, customer: i.customer, customer_id: i.customer_id, basis: i.basis, basis_source: i.basis_source, suggested_basis: i._suggest, shipping_terms: i.shipping_terms || null, shipping_cost_estimate: i.shipping_cost_estimate, embedded_transport: i.manual_embedded ? i.embedded_transport : null, embedded_used: 0, embedded_source: null, releases: i.releases.map(function (k) { return { key: k, raw: relRaw[k] || k }; }) }; });
  byInvoice.forEach(function (r) { r.invoice = invMeta[r.key] || null; });
  var totals = summarize(cells, function () { return 'all'; })[0] || null;
  var sortRev = function (a, b) { return b.goods_revenue - a.goods_revenue; };

  // ── the lists a person works from to set things up ──
  var invNames = {}; cells.forEach(function (c) { var k = nameKey(c.description); var o = invNames[k] || (invNames[k] = { key: k, name: String(c.description).trim(), lines: 0, qty: 0, invoiced: 0, unit: unitOfName[k] || '', keep_unit: keepOfName[k] === true || (d.keep_unit_ready === true && isHeadlinerLine(String(c.description), '')), keep_rule: d.keep_unit_ready === true && isHeadlinerLine(String(c.description), ''), group_id: c.group_id, group: c.group_id ? c.product : null }); o.lines++; o.qty += c.orig_qty; o.invoiced = r2(o.invoiced + c.invoiced); });
  var billNames = {}; costLines.forEach(function (l) { var k = nameKey(l.description); if (!k) { return; } var o = billNames[k] || (billNames[k] = { key: k, name: String(l.description).trim(), lines: 0, qty: 0, cost: 0, units: {}, vendors: {}, last_date: '' }); o.lines++; o.qty += Number(l.qty) || 0; var cst = Number(l.cost_amount != null && l.cost_amount !== '' ? l.cost_amount : l.amount); if (cst > 0) { o.cost = r2(o.cost + cst); } o.units[billLineUnit(l) || '?'] = true; if (!unitKey(l.unit) && billLineUnit(l)) { o.unit_from_name = true; } if (billLineUnit(l)) { o.usable = (o.usable || 0) + 1; } o.vendors[l.vendor || '?'] = true; if (String(l.bill_date || '') > o.last_date) { o.last_date = String(l.bill_date || ''); } });

  return {
    period: { from: from || null, to: to || null }, totals: totals,
    by_product: byProduct.sort(sortRev), by_product_names: byProductName, by_customer: byCustomer.sort(sortRev), by_invoice: byInvoice.sort(function (a, b) { return String((b.invoice && b.invoice.date) || '').localeCompare(String((a.invoice && a.invoice.date) || '')); }),
    cells: cells, flags: flags, unallocated: unallocated,
    inbound_stock_sources: inboundProjection ? inboundProjection.stock_sources : [],
    inbound_order_reviews: inboundProjection ? inboundProjection.orders : [],
    inbound_basis_counts: inboundBasis,
    reconciled: { product: reconcile(cells, byProduct).ok, product_names: reconcile(cells.filter(function (c) { return c.product_key.indexOf('g:') === 0; }), byProductName).ok, customer: reconcile(cells, byCustomer).ok, invoice: reconcile(cells, byInvoice).ok },
    groups: Object.keys(groupById).map(function (k) { var g0 = groupById[k]; g0.link_stats = linkStats[k] || { lines: 0, usable: 0, first: '' }; return g0; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }),
    invoice_names: Object.keys(invNames).map(function (k) { return invNames[k]; }).sort(function (a, b) { return b.invoiced - a.invoiced; }),
    transport_names: (function () { // v55.83-TD — the descriptions counted as shipping charged to the customer
      var t = {};
      engineInvoices.forEach(function (iv) { if (!periodIds[iv.id]) { return; } iv.lines.forEach(function (l) {
        var isT = l.transport === true || (l.transport !== false && isTransportLine(l.description)); if (!isT) { return; }
        var k = nameKey(l.description); var o = t[k] || (t[k] = { key: k, name: String(l.description).trim(), lines: 0, invoiced: 0, how: kindOf[k] === 'transport' ? 'marked by you' : 'recognised by its name' });
        o.lines++; o.invoiced = r2(o.invoiced + l.amount); }); });
      return Object.keys(t).map(function (k) { return t[k]; }).sort(function (a, b) { return b.invoiced - a.invoiced; });
    })(),
    kinds_ready: d.kinds_ready !== false, customer_terms_ready: d.customer_terms_ready !== false, manual_costs_ready: d.manual_costs_ready !== false, keep_unit_ready: d.keep_unit_ready === true, part_estimates_ready: d.part_estimates_ready === true, customer_does_ready: d.customer_does_ready === true, group_costs: d.groupCosts || [],
    customer_basis: d.customerTerms || [],
    // v55.83-TE — every container (release) in the period with its shipping cost, so a missing one can be filled in one place
    containers: (function () {
      // v55.83-SCO (Max 8 Dec: how is "Shipping cost used" made up?) — the figure in words: each part with where it came from, the
      // combined amount when it is not divided, and every part nobody knows yet as "Unknown — needs to be entered"
      function usedBreakdown(rel) {
        var pu = partsUsed[rel]; if (!pu) { return null; }
        var bits = [];
        if (pu.freight) { bits.push('freight ' + money(pu.freight.amount) + ' (' + pu.freight.from + ')'); }
        if (pu.trucking) { bits.push('trucking ' + money(pu.trucking.amount) + ' (' + pu.trucking.from + ')'); }
        if (pu.other) { bits.push(pu.other.label + ' ' + money(pu.other.amount) + ' (typed on the invoice)'); }
        var comb = pu.legacy_total !== null && pu.legacy_total !== undefined ? pu.legacy_total : (pu.combined_remainder !== undefined ? pu.combined_remainder : null);
        if (comb !== null) { bits.push((bits.length ? 'the rest, ' : '') + 'freight and trucking together ' + money(comb) + ' (' + (pu.combined_from || 'typed for the release') + ' — not divided)'); }
        var missing = comb !== null ? [] : ['freight', 'trucking'].filter(function (p) { return !pu[p]; });
        var text = bits.length ? '= ' + bits.join(' + ') : '';
        if (missing.length) { text += (text ? ' · ' : '') + missing.map(function (p) { return p + ': Unknown — needs to be entered'; }).join(' · '); }
        return { text: text, missing: missing, unsplit_bill: !!(outbound[rel] && outbound[rel].unsplit_bill) };
      }
      // Max 4 Dec 2026 ("I'm looking at the transport P&L and I looked at the cost is incorrect, I should be able to change it there") —
      // each part exactly as the cost uses it (amount, kind bill / manual / estimate / own_transport, where it comes from) plus the
      // combined amount when it is not divided, so the change box on the shipment shows the same figure as the report
      function usedParts(rel) {
        var pu = partsUsed[rel]; if (!pu) { return null; }
        function one(x) { return x ? { amount: x.amount, kind: x.kind, from: x.from } : null; }
        var comb = pu.legacy_total !== null && pu.legacy_total !== undefined ? pu.legacy_total : (pu.combined_remainder !== undefined ? pu.combined_remainder : null);
        return { freight: one(pu.freight), trucking: one(pu.trucking), combined: comb, combined_from: comb !== null ? (pu.combined_from || 'typed for the release') : null };
      }
      var m = {};
      cells.forEach(function (c) {
        if (!c.release) { return; }
        var o = m[c.release] || (m[c.release] = { key: c.release, raw: c.release_raw, origin: c.origin, pounds: 0, invoices: {}, customers: {} });
        if (c.pounds > 0) { o.pounds += c.pounds; } o.invoices[c.invoice] = true; o.customers[c.customer] = true;
      });
      return Object.keys(m).map(function (k) {
        var o = m[k]; var ob = outbound[k] || { actual: null, estimate: null, bills: [] };
        // v55.83-TG (Max, Nov 16 workflow) — freight and trucking SEPARATELY: the first estimate, the billed amount (final), the
        // difference (flagged when not equal). Final is confirmed only by a bill; with no bill the estimate is what is used.
        var wRow = (whByRel[k] || []).filter(function (w) { return w.section === 'main' && !w.conflict; });
        wRow = wRow.length === 1 ? wRow[0] : null;
        function partOf(name, billType) {
          var bl = (ob.bills || []).filter(function (b) { return !b.unsplit && (b.part_split ? b.part_split[name] > 0.00001 : b.type === billType); }); // v55.83-SCO — by its lines
          var bill = bl.length ? r2(bl.reduce(function (s, b) { return s + partAmount(b, name); }, 0)) : null;
          var est = null; var from = null;
          var typed = typedPart[k] && typedPart[k][name] ? typedPart[k][name].amount : null; // v55.83-TL — typed in the Hub for this part
          // v55.83-YE (rev2) — the same order as the cost: the customer ships it himself (EXW, no shipping line) → $0; the invoice box
          // filled → no part has its own estimate (the box is ONE amount); a figure typed in the Hub (3rd) before the warehouse (4th); a
          // total typed for the release (also by hand) keeps the warehouse parts out
          if (relExw[k] && !relNotExw[k]) { est = 0; from = 'EXW — the customer ships it'; }
          else if (customerDoes(k, name)) { est = 0; from = 'the customer does their own ' + name; } // v55.83-SCO
          else if (boxOf(k) === null) {
            if (typed !== null) { est = typed; from = 'typed in the Hub'; }
            else if (wRow && !(estimateOf[k] !== undefined && !isNaN(Number(estimateOf[k])))) {
              var man = wRow['manual_' + name];
              if (man !== null && man !== undefined && man !== '') { est = r2(man); from = 'typed correction'; }
              else if (wRow[name + '_estimate'] !== null && wRow[name + '_estimate'] !== undefined) { est = r2(wRow[name + '_estimate']); from = 'warehouse quote'; }
              else if (wRow[name + '_final'] !== null && wRow[name + '_final'] !== undefined) { est = r2(wRow[name + '_final']); from = 'warehouse payment (no quote)'; }
              else if (wRow[name + '_kind'] === 'own_transport') { est = 0; from = 'customer’s own transport (inferred)'; }
              else if (wRow[name + '_used'] !== null && wRow[name + '_used'] !== undefined && wRow[name + '_kind'] !== 'bill') { est = r2(wRow[name + '_used']); from = 'warehouse'; }
            }
          }
          var wire = wRow && wRow[name + '_final'] !== null && wRow[name + '_final'] !== undefined ? r2(wRow[name + '_final']) : null;
          var diff = bill !== null && est !== null ? r2(bill - est) : null;
          return { estimate: est, estimate_from: from, typed: typed, bill: bill, customer_does: customerDoes(k, name) || !!(relExw[k] && !relNotExw[k]), bills: bl.map(function (b) { return { bill_number: b.bill_number, vendor: b.vendor, date: b.bill_date, amount: r2(partAmount(b, name)), by_lines: !!b.part_split, matched_containers: b.matched_containers, matched_invoice: b.matched_invoice }; }),
            used: bill !== null ? bill : est, status: bill !== null ? 'final_billed' : (est !== null ? 'estimate' : 'missing'),
            difference: diff, differs: diff !== null && Math.abs(diff) > 1, warehouse_payment: wire, payment_differs_from_bill: wire !== null && bill !== null && Math.abs(wire - bill) > 1 };
        }
        var pF = partOf('freight', 'shipping'); var pT = partOf('trucking', 'trucking');
        // YE — the invoice box (2nd) is the combined estimate whenever filled; then both parts' own estimates; then the release total
        var exwK = !!(relExw[k] && !relNotExw[k]); var bxK = exwK ? null : boxOf(k); // rev2 — a customer-shipped release has no combined estimate
        var combEst = exwK ? 0 : bxK !== null ? bxK : (pF.estimate !== null && pT.estimate !== null ? r2(pF.estimate + pT.estimate) : (ob.from_invoice_form || estimateOf[k] !== undefined ? ob.estimate : null));
        var parts = { freight: pF, trucking: pT, estimate_total: combEst, bill_total: pF.bill !== null || pT.bill !== null ? r2((pF.bill || 0) + (pT.bill || 0)) : null,
          final_confirmed: pF.bill !== null && pT.bill !== null, combined_estimate_from: exwK ? 'EXW — the customer ships it' : bxK !== null ? 'invoice form' : (pF.estimate !== null && pT.estimate !== null ? (pF.estimate_from === 'typed in the Hub' && pT.estimate_from === 'typed in the Hub' ? 'typed in the Hub' : (pF.estimate_from === 'typed in the Hub' || pT.estimate_from === 'typed in the Hub' ? 'typed in the Hub + warehouse' : 'warehouse')) : (ob.from_invoice_form ? 'invoice form' : (estimateOf[k] !== undefined ? 'typed release estimate' : null))) };
        if (!exwK && pF.customer_does && pT.customer_does) { parts.combined_estimate_from = 'the customer does it'; } // v55.83-SCO
        parts.invoice_box = bxK; // Max 4 Dec — the invoice's "Our shipping cost" box (null when empty): while it is filled a typed part is not used
        parts.total_difference = parts.final_confirmed && combEst !== null ? r2(parts.bill_total - combEst) : null;
        parts.total_differs = parts.total_difference !== null && Math.abs(parts.total_difference) > 1;
        var ub = usedBreakdown(k);
        return { key: k, raw: o.raw, origin: o.origin, pounds: Math.round(o.pounds), invoices: Object.keys(o.invoices), customers: Object.keys(o.customers), parts: parts,
          used_breakdown: ub ? ub.text : '', needs_entry: ub ? ub.missing : [], unsplit_bill: ub ? ub.unsplit_bill : false,
          used_parts: usedParts(k), // Max 4 Dec — what each part really uses in the cost, for the change box on the shipment
          shipping_actual: ob.actual, shipping_estimate: ob.estimate === undefined ? null : ob.estimate, bills: (ob.bills || []).map(function (b) { return { bill_number: b.bill_number, vendor: b.vendor, amount: b.share !== undefined ? b.share : b.amount, type: b.type }; }),
          status: whUsed[k] ? (whUsed[k].final ? 'warehouse_final' : 'warehouse_estimate') : (ob.actual !== null && ob.actual !== undefined ? 'bill' : (ob.estimate !== null && ob.estimate !== undefined ? 'estimate' : 'missing')),
          warehouse_used: whUsed[k] ? ob.warehouse : null, warehouse: (whByRel[k] || []).filter(function (w) { return w.section === 'main'; }).map(function (w) { return { id: w.id, order_id: w.order_id, release_number: w.release_number, container_numbers: warehouseContainers(w), status: w.status, cost_status: w.cost_status, freight_used: w.freight_used, freight_kind: w.freight_kind, trucking_used: w.trucking_used, trucking_kind: w.trucking_kind, manual_freight: w.manual_freight, manual_trucking: w.manual_trucking, combined_used: w.combined_used, bill_checks: w.bill_checks || [], flags: w.flags || [], link: w.source_link }; }) };
      }).sort(function (a, b) { var r = { missing: 0, estimate: 1, warehouse_estimate: 1, warehouse_final: 2, bill: 2 }; return r[a.status] - r[b.status] || String(a.raw).localeCompare(String(b.raw)); });
    })(),
    counts_container_cost_used: 0, warehouse_on: warehouseOn, warehouse_releases_used: Object.keys(whUsed).length,
    bill_names: Object.keys(billNames).map(function (k) { var o = billNames[k]; return { key: o.key, name: o.name, lines: o.lines, usable_lines: o.usable || 0, unit_from_name: !!o.unit_from_name, qty: o.qty, cost: o.cost, units: Object.keys(o.units), vendors: Object.keys(o.vendors), last_date: o.last_date }; }).sort(function (a, b) { return b.cost - a.cost; }),
    factors: factors.units, window_days: d.windowDays > 0 ? d.windowDays : 90,
    bonded_per_houston_release: BONDED_PER_HOUSTON_RELEASE, actual_bonded_bills: actualBonded, actual_bonded_total: r2(actualBonded.reduce(function (t, x) { return t + (Number(x.amount) || 0); }, 0)),
    counts: { invoices_in_period: Object.keys(periodIds).length, invoices_brought_in_for_shared_releases: scope.length - Object.keys(periodIds).length, cells: cells.length, bill_lines_with_unknown_unit: badUnitLines }
  };
}
