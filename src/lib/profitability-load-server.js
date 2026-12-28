// v55.83-UD — the ONE loader for the Profitability report AND the P&L (Max, Nov 18 2026: "why isn't the P&L typed costs
// working ... avg costs are all blank" → the P&L now uses the same cost engine as Profitability). Moved here unchanged from
// src/app/api/accounting/profitability/route.js ('report'), so both screens read exactly the same data the same way.
// Server only (service-role client passed in). SWC-safe: var + string concatenation only.
import { businessOfInvoice } from './business-of';
import { releasesOn, savedShares } from './bill-releases';

var PAGE = 1000; var MAX_ROWS = 40000;
export async function fetchAllRows(buildQ, options) {
  var strict = options && options.strict === true;
  var out = []; var from = 0; var expected = null; var seen = new Set();
  while (out.length < MAX_ROWS || strict) {
    var query = buildQ();
    var res = await query.range(from, from + PAGE - 1);
    if (strict && (!res || !Array.isArray(res.data))) { throw strictReadError('Missing profitability source rows.'); }
    if (res.error) { throw new Error(res.error.message); }
    var rows = res.data || [];
    if (strict) {
      if (!Number.isSafeInteger(res.count) || res.count < 0) { throw strictReadError('Profitability source count is unavailable.'); }
      if (res.count > MAX_ROWS) { throw strictReadError('Profitability source exceeds the safe read limit.', 413); }
      if (expected !== null && expected !== res.count) { throw strictReadError('Profitability source changed during pagination.'); }
      expected = res.count;
      if (rows.length > PAGE || out.length + rows.length > expected || (!rows.length && out.length < expected)) { throw strictReadError('Profitability source pagination is incomplete.'); }
      rows.forEach(function (row) {
        var fields = query.snapshotFields || [];
        var keys = query.snapshotKeys || ['id'];
        if (!row || fields.some(function (field) { return !Object.prototype.hasOwnProperty.call(row, field) || row[field] === undefined; })) { throw strictReadError('Incomplete profitability source row.'); }
        if (keys.some(function (key) { return row[key] === null || row[key] === undefined || row[key] === ''; })) { throw strictReadError('Missing profitability source identity.'); }
        var identity = JSON.stringify(keys.map(function (key) { return row[key]; }));
        if (seen.has(identity)) { throw strictReadError('Duplicate profitability source identity.'); }
        seen.add(identity);
      });
    }
    for (var i = 0; i < rows.length; i++) { out.push(rows[i]); }
    if (strict) { if (out.length === expected) { break; } from += rows.length; continue; }
    if (rows.length < PAGE) { break; }
    from += PAGE;
  }
  return out;
}
function strictReadError(message, status) { var error = new Error(message); error.status = status || 503; return error; }

// Exact counts distinguish a server-capped page from EOF; stable unique ordering
// and identity checks prevent silently losing or double-counting paginated rows.
function strictReader(client) {
  return { from: function (table) { return { select: function (columns) {
    var fields = columns.split(',').map(function (field) { return field.trim().split(':')[0]; });
    var query = client.from(table).select(columns, { count: 'exact' });
    var keys = table === 'pl_line_release_pounds' ? ['invoice_item_id', 'release_key']
      : table === 'pl_release_part_estimates' ? ['release_key', 'part'] : [fields[0]];
    keys.forEach(function (key) { query = query.order(key, { ascending: true }); });
    query.snapshotFields = fields; query.snapshotKeys = keys;
    return query;
  } }; } };
}
export function missingPlTable(msg) { return /pl_[a-z_]+/.test(String(msg || '')) && /does not exist|schema cache|not find/i.test(String(msg || '')); }

// Returns { setup_needed: true } when the report set-up tables are not there yet; otherwise
// { input (ready for assembleProfitability, without dates), billsNote, whNote }.
export async function loadProfitabilityInput(db, options) {
  var strict = options && options.strict === true;
  if (strict) { db = strictReader(db); }
  var fetchAll = function (build) { return fetchAllRows(build, { strict: strict }); }; var missingTable = missingPlTable;
  var setup;
  try {
    setup = {
      groups: await fetchAll(function () { return db.from('pl_product_groups').select('id, display_name, active, created_at'); }),
      groupNames: await fetchAll(function () { return db.from('pl_group_names').select('id, group_id, source, name_key, raw_name, active'); }),
      nameUnits: await fetchAll(function () { return db.from('pl_name_units').select('name_key, raw_name, unit'); }),
      lineUnits: await fetchAll(function () { return db.from('pl_line_units').select('invoice_item_id, unit'); }),
      factors: await fetchAll(function () { return db.from('pl_unit_factors').select('unit, pounds_per_unit, note'); }),
      terms: await fetchAll(function () { return db.from('pl_invoice_terms').select('invoice_id, basis, embedded_transport'); }),
      lineReleasePounds: await fetchAll(function () { return db.from('pl_line_release_pounds').select('invoice_item_id, release_key, pounds'); }),
      estimates: await fetchAll(function () { return db.from('pl_release_estimates').select('release_key, outbound_estimate, note'); })
    };
    // v55.83-VX — "keep in yards" per description, and typed costs per yard (the report still runs before the columns exist)
    try { setup.nameUnits = await fetchAll(function () { return db.from('pl_name_units').select('name_key, raw_name, unit, keep_unit'); }); setup.keep_unit_ready = true; }
    catch (eKU) { if (strict) { throw eKU; } setup.keep_unit_ready = false; }
    // v55.83-TG — the shipping terms chosen on the invoice (same row; works before the new columns exist)
    try { setup.terms = await fetchAll(function () { return db.from('pl_invoice_terms').select('invoice_id, basis, embedded_transport, shipping_terms, shipping_cost_estimate'); }); setup.shipping_terms_ready = true; }
    catch (eST) { if (strict) { throw eST; } setup.shipping_terms_ready = false; }
    // v55.83-SCO (Max 8 Dec) — "customer does their own trucking / freight" switches on the invoice; before the SQL is run the
    // columns are not there: the report runs as before and the switches are hidden
    try { var cdo = await fetchAll(function () { return db.from('pl_invoice_terms').select('invoice_id, customer_does_trucking, customer_does_freight'); });
      var cdoBy = {}; cdo.forEach(function (r) { cdoBy[r.invoice_id] = r; });
      (setup.terms || []).forEach(function (t) { var r = cdoBy[t.invoice_id]; if (r) { t.customer_does_trucking = r.customer_does_trucking === true; t.customer_does_freight = r.customer_does_freight === true; } });
      setup.customer_does_ready = true; }
    catch (eCD) { if (strict) { throw eCD; } setup.customer_does_ready = false; }
    // v55.83-TD — a person's "shipping charge / product" marks (the report still runs before this table exists)
    try { setup.nameKinds = await fetchAll(function () { return db.from('pl_name_kinds').select('name_key, raw_name, kind'); }); setup.kinds_ready = true; }
    catch (eK) { if (strict || !missingTable(eK && eK.message)) { throw eK; } setup.nameKinds = []; setup.kinds_ready = false; }
    // v55.83-TE — customers' usual pricing basis (the report still runs before this table exists)
    try { setup.customerTerms = await fetchAll(function () { return db.from('pl_customer_terms').select('customer_id, customer_name, basis'); }); setup.customer_terms_ready = true; }
    catch (eCT) { if (strict || !missingTable(eCT && eCT.message)) { throw eCT; } setup.customerTerms = []; setup.customer_terms_ready = false; }
    // v55.83-TE — costs typed by hand (the report still runs before these tables exist)
    try { setup.lineCosts = await fetchAll(function () { return db.from('pl_line_costs').select('invoice_item_id, cost_per_lb, commission_per_lb, note'); }); setup.groupCosts = await fetchAll(function () { return db.from('pl_group_costs').select('group_id, cost_per_lb, commission_per_lb, note'); }); setup.manual_costs_ready = true;
      if (setup.keep_unit_ready) { try { setup.lineCosts = await fetchAll(function () { return db.from('pl_line_costs').select('invoice_item_id, cost_per_lb, commission_per_lb, note, cost_unit'); }); setup.groupCosts = await fetchAll(function () { return db.from('pl_group_costs').select('group_id, cost_per_lb, commission_per_lb, note, cost_unit'); }); } catch (eCU) { if (strict) { throw eCU; } setup.keep_unit_ready = false; } } }
    catch (eMC) { if (strict || !missingTable(eMC && eMC.message)) { throw eMC; } setup.lineCosts = []; setup.groupCosts = []; setup.manual_costs_ready = false; }
    // v55.83-TL — trucking / freight typed per release (the report still runs before this table exists)
    try { setup.partEstimates = await fetchAll(function () { return db.from('pl_release_part_estimates').select('release_key, part, amount, note'); }); setup.part_estimates_ready = true; }
    catch (ePE) { if (strict || !missingTable(ePE && ePE.message)) { throw ePE; } setup.partEstimates = []; setup.part_estimates_ready = false; }
    // v55.83-UL — supplier descriptions that come free ($0 = a real zero cost); the report still runs before this table exists
    try { setup.freeBillNames = await fetchAll(function () { return db.from('pl_free_bill_names').select('name_key, raw_name, active'); }); setup.free_names_ready = true; }
    catch (eFN) { if (strict || !missingTable(eFN && eFN.message)) { throw eFN; } setup.freeBillNames = []; setup.free_names_ready = false; }
  } catch (eS) {
    if (!strict && missingTable(eS && eS.message)) { return { setup_needed: true }; }
    throw eS;
  }
  var inv = await fetchAll(function () {
    return db.from('accounting_invoices').select('id, invoice_number, accounting_customer_id, invoice_date, total_amount, record_status, currency, source, wave_invoice_id, wave_business_id, release_number').order('invoice_date', { ascending: false });
  });
  var custNames = {}; var custTag = {};
  try {
    var cs = await fetchAll(function () { return db.from('accounting_customers').select('id, company_name, contact_name, business_tag'); });
    cs.forEach(function (c) { custNames[c.id] = c.company_name || c.contact_name || ''; if (c.business_tag) { custTag[c.id] = c.business_tag; } });
  } catch (eC) { if (strict) { throw eC; } /* names only */ }
  inv = inv.filter(function (i) { return businessOfInvoice(i, custTag) === 'US'; });
  var items = await fetchAll(function () { return db.from('accounting_invoice_items').select('id, invoice_id, description, quantity, unit_price, wave_product_name'); });
  try {
    setup.lineCostCorrections = await fetchAll(function () {
      return db.from('pl_line_cost_corrections').select('invoice_item_id, description, rate, unit, needs_cost, updated_at').order('invoice_item_id');
    });
  } catch (error) {
    if (strict || !missingTable(error.message)) throw error;
  }
  var bills = []; var billLines = []; var billsNote = null; var billShares = new Map();
  try {
    bills = await fetchAll(function () { return db.from('vendor_bills').select('id, vendor_name, bill_number, bill_date, currency, total_amount, record_status, validation_status, bill_type, shipment_direction, release_number, other_reference, warehouse_reference, disputed, shipment_releases:price_check->shipment_releases, shipment_match:price_check->shipment_match, shipment_flags:price_check->flags, shipment_comparisons:price_check->shipment_comparisons').order('id'); });
    billLines = await fetchAll(function () { return db.from('vendor_bill_lines').select('id, bill_id, line_kind, description, qty, unit, unit_price, amount, cost_amount, commission_amount'); });
  } catch (eB) { if (strict) { throw eB; } billsNote = 'The bills could not be read (' + ((eB && eB.message) || 'error') + ') — every cost shows as missing.'; }
  // The shares people typed on a bill for several releases (kept as events of the bill, the newest counts); most reports have none to read.
  // They could not be read → null: those bills wait and the report says so. The usual shares are never shown in their place.
  if (bills.some(function (b) { return releasesOn(b.release_number).length > 1 || (b.shipment_releases || []).length > 1; })) {
    try { billShares = savedShares(await fetchAll(function () { return db.from('vendor_bill_events').select('id, bill_id, details, created_at').eq('kind', 'release_shares').order('id'); })); }
    catch (eSh) { if (strict) { throw eSh; } billShares = null; billsNote = billsNote || 'The shares of the bills for several releases could not be read (' + ((eSh && eSh.message) || 'error') + ') — those bills are not counted until they can be read. Load the report again.'; }
  }
  // v55.83-TG — shipping costs synced from the Nextrade warehouse: always shown on Containers, used in the numbers only when the switch is on
  var whRows = []; var whOn = false; var whNote = null;
  try {
    // v55.83-TJ (Max, Nov 17: "use the estimate in the Nextrade warehouse system ... until we get the verified value from the actual
    // bill and flag if there are any differences") — always used; no switch. A Hub bill always replaces it; differences are flagged.
    whOn = true;
    var whA = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle(); if (whA.error) { throw new Error(whA.error.message); }
    var whSource = whA.data ? whA.data.value : 'nextrade-staging';
    if (strict && (!whA.data || ['nextrade-live', 'nextrade-staging'].indexOf(whSource) < 0)) { throw strictReadError('Warehouse source is not explicitly configured.'); }
    whRows = await fetchAll(function () { return db.from('pl_warehouse_shipping').select('id, source, section, order_id, release_number, release_key, status, shipped_date, in_latest_feed, superseded, conflict, cost_status, freight_used, freight_kind, freight_forwarder, trucking_used, trucking_kind, trucker_name, freight_estimate, freight_final, freight_invoice, trucking_estimate, trucking_final, trucking_invoice, manual_freight, manual_trucking, combined_used, invoice_matches, bill_checks, flags, detail, source_link').eq('source', whSource).eq('superseded', false).eq('in_latest_feed', true); });
  } catch (eW) { if (strict) { throw eW; } whRows = []; whOn = false; whNote = /pl_warehouse/.test(String(eW && eW.message)) ? 'Warehouse shipping costs are not set up yet (sql/v55-83-TG-warehouse-shipping.sql).' : 'Warehouse shipping costs could not be read (' + ((eW && eW.message) || 'error') + ') — the report runs without them.'; }
  return { input: Object.assign({ invoices: inv, items: items, customerNames: custNames, bills: bills, billLines: billLines, billShares: billShares, windowDays: 90, warehouseRows: whRows, warehouseSource: whSource, warehouseOn: whOn }, setup), billsNote: billsNote, whNote: whNote };
}
