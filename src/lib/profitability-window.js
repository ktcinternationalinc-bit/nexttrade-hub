// v55.83-UD (Codex 12:15 P1 · Max's history-window rule) — what an employee with a finite history window may see of the
// Profitability answer. The engine still COSTS permitted sales with older purchases (the numbers stay right); only the RECORDS of
// bills dated before the window's first day are taken out of the answer: cost sources, the "no cost" bill lines, the bill-name list's
// quantities / costs / vendors / dates and a group's first-link date. Totals are never changed. Pure. SWC-safe.

function before(d, floor) { return !!d && String(d).substring(0, 10) < floor; }

// The legacy policy above is unchanged pending the owner's decision. New receipt
// costing filters bills BEFORE calculation; redaction is an additional safeguard.
var INBOUND_PROOF_KEYS = ['order_id', 'read_id', 'receipt_id', 'receipt_hash', 'bill_hash', 'bill_line_id',
  'allocation_ids', 'scan_ids', 'source_generated_at', 'generated_at', 'checked_at'];
function dateOnly(value) {
  var date = typeof value === 'string' ? value.slice(0, 10) : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date + 'T00:00:00Z'))
    && new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) === date ? date : null;
}
function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function list(value) { return Array.isArray(value) ? value : []; }
function receiptEvidence(value) { return object(value) && (value.allocation_kind === 'receipt_inbound'
  || value.allocation_basis === 'fixed_order_cost_prorated_to_invoice_lines'); }
function addDate(dates, id, date) {
  if (!id) { return; }
  if (date === '' || date === undefined) {
    if (!Object.prototype.hasOwnProperty.call(dates, id)) { dates[id] = ''; }
    return;
  }
  var value = dateOnly(date);
  if (Object.prototype.hasOwnProperty.call(dates, id) && dates[id] !== '' && dates[id] !== value) { dates[id] = null; }
  else { dates[id] = value; }
}

// Server-only metadata for the FINAL cash-response projection. Build from the
// unredacted source report before its bill records are removed. Never serialize it.
export function inboundBillDateIndex(report) {
  var dates = Object.create(null), ids = new Set();
  function walk(value) {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!object(value)) { return; }
    if (receiptEvidence(value)) {
      list(value.bills).forEach(function (bill) { ids.add(bill.bill_id); addDate(dates, bill.bill_id, bill.date || bill.bill_date); });
      list(value.allocations).forEach(function (part) { if (part.bill_id) { ids.add(part.bill_id); } });
    }
    if (value.bill_id && (value.status === 'receipt_inventory_snapshot' || value.component === 'inbound_allowance'
      || value.component === 'inbound_trucking')) { ids.add(value.bill_id); }
    Object.keys(value).forEach(function (key) { walk(value[key]); });
  }
  walk(report);
  ids.forEach(function (id) { if (id && !Object.prototype.hasOwnProperty.call(dates, id)) { dates[id] = ''; } });
  return dates;
}

function hiddenEvidence() { return { history_hidden: true }; }

// Final response projection only. Do not pass this output back into a costing or
// RTM engine: hidden identities are deliberately gone, not invented placeholders.
export function redactInboundReportEvidence(report, floor, options) {
  if (!report || (floor && !dateOnly(floor))) { if (floor && !dateOnly(floor)) { throw new Error('Invalid inbound history floor.'); } return report; }
  var dates = inboundBillDateIndex(report);
  var supplied = options && options.billDates;
  if (supplied instanceof Map) { supplied.forEach(function (date, id) { addDate(dates, id, date); }); }
  else if (object(supplied)) { Object.keys(supplied).forEach(function (id) { addDate(dates, id, supplied[id]); }); }
  var hiddenOrders = new Set(), visibleOrders = new Set();
  function restricted(id) { return !!floor && (!id || !dates[id] || dates[id] < floor); }
  function hiddenPart(part) { return object(part) && part.bill_id
    && Object.prototype.hasOwnProperty.call(dates, part.bill_id) && restricted(part.bill_id); }
  function inspect(value) {
    if (Array.isArray(value)) { value.forEach(inspect); return; }
    if (!object(value)) { return; }
    if (receiptEvidence(value) && value.order_id != null) {
      var hidden = list(value.allocations).some(hiddenPart) || list(value.bills).some(hiddenPart) || value.history_hidden === true;
      (hidden ? hiddenOrders : visibleOrders).add(String(value.order_id));
    }
    Object.keys(value).forEach(function (key) { inspect(value[key]); });
  }
  inspect(report);
  function walk(value, parentKey) {
    if (Array.isArray(value)) {
      var kept = [], hidden = [];
      value.forEach(function (row) {
        var hideProof = floor && parentKey === 'inbound_order_reviews' && object(row)
          && (hiddenOrders.has(String(row.order_id)) || !visibleOrders.has(String(row.order_id)));
        if (hiddenPart(row) || hideProof) { hidden.push(row); }
        else { kept.push(walk(row, null)); }
      });
      if (hidden.length) {
        var marker = hiddenEvidence();
        marker.id = 'restricted-inbound-history';
        marker.label = 'Historical cost evidence restricted';
        kept.push(marker);
      }
      return kept;
    }
    if (!object(value)) { return value; }
    var result = {};
    Object.keys(value).forEach(function (key) {
      if (key === 'inbound_bill_dates' || key === 'inbound_bill_summaries') { return; }
      if (key === 'bill_ids' && floor) { result[key] = list(value[key]).filter(function (id) {
        return !Object.prototype.hasOwnProperty.call(dates, id) || !restricted(id);
      }); return; }
      if (floor && (key === 'sourceId' || key === 'bill_id') && Object.prototype.hasOwnProperty.call(dates, value[key]) && restricted(value[key])) {
        result[key] = null; result.history_hidden = true; return;
      }
      result[key] = walk(value[key], key);
    });
    if (receiptEvidence(value) && floor) {
      var hiddenAllocations = list(value.allocations).filter(hiddenPart), hiddenBills = list(value.bills).filter(hiddenPart);
      if (hiddenAllocations.length || hiddenBills.length || value.history_hidden) {
        result.history_hidden = true;
        result.bills = list(value.bills).filter(function (row) { return !hiddenPart(row); }).map(function (row) { return walk(row, null); });
        result.allocations = list(value.allocations).filter(function (row) { return !hiddenPart(row); }).map(function (row) { return walk(row, null); });
        if (hiddenAllocations.length) {
          result.hidden_allocations = hiddenEvidence();
        }
        INBOUND_PROOF_KEYS.forEach(function (key) { delete result[key]; });
        if (typeof value.source === 'string' && value.source !== 'nextrade-live' && value.source !== 'nextrade-staging') {
          result.source = 'Original scan-in weights; historical bill details restricted';
        }
      }
    }
    if (floor && parentKey === 'inbound_receipt_review' && (hiddenOrders.has(String(value.order_id))
      || !visibleOrders.has(String(value.order_id)))) {
      result = hiddenEvidence();
      if (typeof value.applied === 'boolean') { result.applied = value.applied; }
      if (value.applied === false) { result.status = 'estimate_retained'; }
    }
    return result;
  }
  return walk(report, null);
}

export function projectForWindow(out, floor) {
  if (!floor || !out) { return out; }
  var oldBill = {};
  (out.cells || []).forEach(function (c) {
    var keep = []; var hidden = 0;
    (c.cost_sources || []).forEach(function (s) { if (!s.bill_date || before(s.bill_date, floor)) { hidden++; if (s.bill_id) { oldBill[s.bill_id] = true; } } else { keep.push(s); } });
    c.cost_sources = keep; if (hidden) { c.cost_sources_hidden = hidden; }
  });
  (out.cells || []).forEach(function (c) {
    if (c.missing_cost_lines && c.missing_cost_lines.length) {
      var n0 = c.missing_cost_lines.length;
      c.missing_cost_lines = c.missing_cost_lines.filter(function (m) { return !(m.bill_id && oldBill[m.bill_id]); });
      if (c.missing_cost_lines.length < n0) { c.missing_cost_lines_hidden = n0 - c.missing_cost_lines.length; }
    }
  });
  // the bill-name set-up list sums EVERY purchase line ever: names and units only (no quantities, costs, vendors or dates)
  if (Array.isArray(out.bill_names)) {
    out.bill_names = out.bill_names.map(function (b) { return { key: b.key, name: b.name, units: b.units, usable_lines: b.usable_lines, unit_from_name: b.unit_from_name, history_hidden: true }; });
  }
  (out.groups || []).forEach(function (g) { if (g.link_stats && before(g.link_stats.first, floor)) { g.link_stats = { lines: g.link_stats.lines, usable: g.link_stats.usable, first: null }; } });
  out.window_floor = floor;
  if (list(out.inbound_order_reviews).length || list(out.cells).some(function (cell) {
    return cell.inbound_receipt_review || cell.inbound_receipt_cost;
  })) {
    out.inbound_history = { basis: 'in_window_evidence', limited: true, floor: floor,
      label: 'Limited history: inbound receipt costs use bill evidence from ' + floor
        + ' onward only. Estimates remain where eligible in-window evidence is unavailable.' };
    if (!String(out.bills_note || '').includes(out.inbound_history.label)) {
      out.bills_note = [out.bills_note, out.inbound_history.label].filter(Boolean).join(' ');
    }
  }
  return redactInboundReportEvidence(out, floor);
}
