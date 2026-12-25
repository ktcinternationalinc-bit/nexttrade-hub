// Inbound trucking: the Hub links a warehouse load (receipt) to the trucking bill line that names it, by itself.
// Max, 5 Dec 2026: "This should be an automated process. Doesn't need someone manually to do it... You should be able to link
// them directly... That should be an automated process from the get-go."
//
// NexPac sends one monthly freight bill that lists every Kronos truck, one line per load, e.g.
//   "Freight Kronos Invoice # KLNX167 - 06/05/26 - 80209228 (BONDED) | 725"
// and the warehouse receipt carries the same load reference (data.reference_number = 80209228).
//
// A bill line is linked to a receipt ONLY when ALL of these hold:
//   1. the bill is active, USD, not disputed and validated (validation_status 'validated'), on the KTC (US) books and inside the
//      permitted history (visibleBill + usableBill, the same checks the manual save makes);
//   2. the line is a charge line whose description names the receipt's reference number as a whole token
//      (descriptionNamesReference, the Work Feed's token rule), the reference being at least 6 characters; OR, for a
//      name + date reference ("Synergy El Paso - 7/16/2026"), the line has the same date and every name word in any order
//      ("07/16/26 - Synergy - El Paso"; inbound-reference-match.js, Max 6 Dec);
//   3. that reference appears in exactly ONE line of an active bill, across every bill this connection can read;
//   4. that line names exactly ONE stored receipt (any reference of any receipt of this warehouse source);
//   5. the receipt has no current mapping, and the line has never been mapped (no version at all, retired ones included, so a
//      person's "Retire mapping" is never undone by the Hub);
//   6. the receipt is complete and verified (receiptProblem, the Work Feed's readiness rule).
// Max, 9 Dec ("YES" to the small bill-linking fix): a ONE-LOAD bill that writes the load number only in the bill's header
// (Release / reference field), e.g. MEDUSA 1700 "80222715" with one line "Laredo TX - San Antonio tx", also links, when:
//   a. no line of any active bill names that load (a line naming it always decides, as above);
//   b. the bill is an inbound bill, its header reference is not a sale release (100x-…) and has at least 6 letters / digits;
//   c. the header names exactly ONE stored receipt (the reference written either way round as a whole token run:
//      header "80222715" = receipt "80222715 - Buckland"), and no other active bill's header names that receipt;
//   d. the bill has exactly ONE line, and that line names no load itself;
//   then rules 1, 5 and 6 and the editor's check apply exactly as for a line. Reason: "... bill <number> header names load ...".
// The mapping covers the whole load ("Full receipt": every scanned pound of the receipt, as the editor's Full receipt choice)
// and the line's full amount. It is checked by the editor's own checkMappingDraft and saved by saveInboundCostMapping, the
// manual save path (RPC hub_save_pnl_inbound_cost_mapping, with its lock, revision, snapshot, payroll and capacity guards).
// Reason saved: "Linked automatically: bill <number> line names load <reference>". A person can change or retire it in the
// cost mapping editor like any other mapping. Nothing is ever deleted or overwritten; a second run changes nothing.
// Payroll bills are never read here (the connection always leaves payroll out, even for the super admin).
// Server only. SWC-safe: var + string concatenation.
import { normRef } from './weight-check';
import { descriptionNamesReference, receiptProblem } from './inbound-bill-work-feed-server';
import { descriptionNamesNameDate, nameDateReference } from './inbound-reference-match';
import { inboundBillSnapshot, saveInboundCostMapping, usableBill, visibleBill } from './profitability-inbound-mappings-server';
import { checkMappingDraft, mappingAmountCents, receiptChoices } from './profitability-inbound-mapping-view';
import { validSelectionDate } from './profitability-report-selections-server';
import { loadPayrollBills, payrollFilteredDb } from './payroll-bills';
import { loadUserPermissions } from './server-permissions';
import { windowFloorFor } from './visibility-window-server';
import { receiptsFeedConfig } from './weight-check-feed-server';
import { listInboundOrderEvidence, refreshInboundOrderEvidence } from './profitability-inbound-order-server';

export var INBOUND_AUTOLINK_BUILD = 'inbound-autolink-v1';
export var INBOUND_AUTOLINK_REASON_PREFIX = 'Linked automatically: ';
export var INBOUND_AUTOLINK_MIN_REFERENCE = 6;
// Optional: the Hub user (users.id, must be a super admin) the automatic runs (timer, after a bill is validated) save as.
// Not set: the one super admin. The reason text always marks the mapping as made by the Hub.
export var INBOUND_AUTOLINK_ACTOR_ENV = 'INBOUND_AUTOLINK_ACTOR_ID';

var SOURCES = { 'nextrade-live': 1, 'nextrade-staging': 1 };
var UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
var PAGE = 250, MAX_ROWS = 20000, BATCH = 100, TOKENS_PER_QUERY = 40;
var BILL_COLUMNS = 'id,bill_number,vendor_name,bill_date,wave_business_id,bill_type,shipment_direction,release_number,record_status,currency,disputed,validation_status';
var LINE_COLUMNS = 'id,bill_id,line_kind,description,qty,unit,amount,cost_amount';
var RECEIPT_COLUMNS = 'id,source,receipt_id,version_no,content_hash,state,data,fetched_at';

function text(v) { return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; }
function autoLinkError(message, status) { var e = new Error(message); e.status = status || 503; e.autoLinkSafe = true; return e; }

async function readPages(build, label) {
  var rows = [];
  for (var offset = 0; ; offset += PAGE) {
    var res;
    try { res = await build().range(offset, offset + PAGE - 1); } catch (e) { throw autoLinkError(label + ' could not be read. Nothing was linked.'); }
    if (res && res.error) {
      var missing = ['42P01', 'PGRST205'].indexOf(res.error.code) >= 0;
      throw autoLinkError(label + (missing ? ' needs its database setup. Nothing was linked.' : ' could not be read. Nothing was linked.'));
    }
    if (!res || !Array.isArray(res.data)) { throw autoLinkError(label + ' could not be read. Nothing was linked.'); }
    rows = rows.concat(res.data);
    if (rows.length > MAX_ROWS) { throw autoLinkError(label + ' exceeds the safe read limit. Nothing was linked.', 413); }
    if (res.data.length < PAGE) { return rows; }
  }
}

async function readByIds(db, table, columns, field, ids, label) {
  var rows = [];
  for (var i = 0; i < ids.length; i += BATCH) {
    var batch = ids.slice(i, i + BATCH);
    rows = rows.concat(await readPages(function () { return db.from(table).select(columns).in(field, batch).order('id'); }, label));
  }
  return rows;
}

// the reference as the linker uses it: the receipt's own Reference No, at least 6 letters / digits once separators are dropped
export function autoLinkReference(receipt) {
  var raw = text(receipt && receipt.reference_number);
  if (!raw || raw.length > 160 || normRef(raw).length < INBOUND_AUTOLINK_MIN_REFERENCE) { return null; }
  var tokens = raw.toUpperCase().match(/[A-Z0-9]+/g);
  if (!tokens || !tokens.length) { return null; }
  // the longest token: any text naming the whole reference contains it, so it narrows the database read without losing a line
  var longest = tokens.slice().sort(function (a, b) { return b.length - a.length || (a < b ? -1 : a > b ? 1 : 0); })[0];
  // Max, 6 Dec: a name + date reference ("Synergy El Paso - 7/16/2026") is also found by its longest NAME word, because the
  // line may write the date another way ("07/16/26"). Any line naming the whole reference contains that word too.
  var nameDate = nameDateReference(raw);
  return { raw: raw, longest: nameDate ? nameDate.longest : longest, nameDate: nameDate };
}

// rule 2: the whole reference as a token run, or (name + date references) the same date and every name word in any order
function names(description, ref) {
  var d = typeof description === 'string' ? description.toUpperCase() : '';
  if (d.indexOf(ref.longest) < 0) { return false; }
  return descriptionNamesReference(description, ref.raw, INBOUND_AUTOLINK_MIN_REFERENCE)
    || (!!ref.nameDate && descriptionNamesNameDate(description, ref.nameDate));
}

export function isAutoLinkReason(reason) { return typeof reason === 'string' && reason.indexOf(INBOUND_AUTOLINK_REASON_PREFIX) === 0; }
export function autoLinkReason(bill, ref, via) {
  return (INBOUND_AUTOLINK_REASON_PREFIX + 'bill ' + (text(bill && bill.bill_number).slice(0, 120) || String(bill && bill.id)) + (via === 'header' ? ' header names load ' : ' line names load ') + ref.raw).slice(0, 1000);
}

// Max, 9 Dec: the bill header's reference (release_number) of an inbound bill, when it can name a load: not a sale release
// (1001- / 1002- / 1003- …), at least 6 letters / digits once separators are dropped
export function headerLoadReference(bill) {
  if (!bill || bill.shipment_direction !== 'inbound') { return null; }
  var raw = text(bill.release_number);
  if (!raw || raw.length > 160 || /^100\d\s*-/.test(raw) || normRef(raw).length < INBOUND_AUTOLINK_MIN_REFERENCE) { return null; }
  return raw;
}
// rule c: the header and the receipt's reference name each other as a whole token run, either way round
export function headerNamesReference(header, ref) {
  if (!header || !ref) { return false; }
  return descriptionNamesReference(header, ref.raw, INBOUND_AUTOLINK_MIN_REFERENCE) || descriptionNamesReference(ref.raw, header, INBOUND_AUTOLINK_MIN_REFERENCE);
}

function latestReceipts(rows, source) {
  var out = new Map(), conflict = new Set();
  rows.forEach(function (row) {
    if (!row || row.source !== source || !text(row.receipt_id) || !Number.isSafeInteger(row.version_no) || row.version_no < 1) { return; }
    var id = text(row.receipt_id), prev = out.get(id);
    if (prev && prev.version_no === row.version_no && prev.content_hash !== row.content_hash) { conflict.add(id); }
    if (!prev || row.version_no > prev.version_no) { out.set(id, row); }
  });
  conflict.forEach(function (id) { var r = out.get(id); if (r) { out.set(id, Object.assign({}, r, { autolinkConflict: true })); } });
  return out;
}

// What the Hub would link now. db must leave payroll out (runInboundAutoLinkJob builds it). Reads only.
// opts: { source, floor (null = all history), billIds (optional: only lines of these bills) }
export async function planInboundAutoLinks(db, opts) {
  var o = opts || {};
  var source = o.source, floor = o.floor || null;
  if (!SOURCES[source] || (floor !== null && !validSelectionDate(floor))) { throw autoLinkError('Warehouse source or history scope could not be verified. Nothing was linked.'); }
  var onlyBills = Array.isArray(o.billIds) ? new Set(o.billIds.map(String)) : null;

  // 1. stored receipts of this warehouse source (latest copy of each)
  var receiptRows = await readPages(function () { return db.from('wc_receipt_versions').select(RECEIPT_COLUMNS).eq('source', source).order('id'); }, 'Stored warehouse receipts');
  var receipts = latestReceipts(receiptRows, source);
  var refs = [];
  receipts.forEach(function (row, id) {
    var ref = autoLinkReference(row.data);
    if (ref) { refs.push({ receipt_id: id, ref: ref, row: row }); }
  });

  // 2. every mapping ever saved: a line with any version (retired included) is a person's or an earlier run's; a receipt in a
  //    current mapping is covered already
  var versions = await readPages(function () { return db.from('pnl_inbound_cost_versions').select('id,bill_line_id,revision,source').order('id'); }, 'Inbound cost mappings');
  var linesWithHistory = new Set(), latestByLine = new Map();
  versions.forEach(function (v) {
    if (!v) { return; }
    linesWithHistory.add(String(v.bill_line_id));
    var prev = latestByLine.get(String(v.bill_line_id));
    if (!prev || Number(v.revision) > Number(prev.revision)) { latestByLine.set(String(v.bill_line_id), v); }
  });
  var current = Array.from(latestByLine.values());
  var sourceOfVersion = new Map(current.map(function (v) { return [String(v.id), v.source]; }));
  var parts = await readByIds(db, 'pnl_inbound_cost_parts', 'id,version_id,receipt_id', 'version_id', current.map(function (v) { return v.id; }), 'Inbound cost mapping parts');
  var mappedReceipts = new Set();
  parts.forEach(function (p) { if (p && sourceOfVersion.has(String(p.version_id))) { mappedReceipts.add(sourceOfVersion.get(String(p.version_id)) + '|' + text(p.receipt_id)); } });

  // 3. bill lines that could name a reference (narrowed by the database on the longest token, decided here by the token rule)
  var tokens = Array.from(new Set(refs.map(function (r) { return r.ref.longest; }))).sort();
  var lineMap = new Map();
  for (var t = 0; t < tokens.length; t += TOKENS_PER_QUERY) {
    var filter = tokens.slice(t, t + TOKENS_PER_QUERY).map(function (tok) { return 'description.ilike.%' + tok + '%'; }).join(',');
    var found = await readPages(function () { return db.from('vendor_bill_lines').select(LINE_COLUMNS).or(filter).order('id'); }, 'Bill lines');
    found.forEach(function (line) { if (line && line.id) { lineMap.set(String(line.id), line); } });
  }
  var lines = Array.from(lineMap.values());
  var bills = await readByIds(db, 'vendor_bills', BILL_COLUMNS, 'id', Array.from(new Set(lines.map(function (l) { return String(l.bill_id); }))), 'Bills');
  var billMap = new Map(bills.map(function (b) { return [String(b.id), b]; }));
  // Max 24 Dec: a load that came IN takes an inbound bill (or one with no direction yet); lines of outbound / operational bills are only named as the reason
  var notInbound = function (b) { return b.shipment_direction === 'outbound' || b.shipment_direction === 'operational'; };
  var namedActive = lines.filter(function (l) { var b = billMap.get(String(l.bill_id)); return !!b && b.record_status === 'active'; });
  var activeLines = namedActive.filter(function (l) { return !notInbound(billMap.get(String(l.bill_id))); });
  var otherSideLines = namedActive.filter(function (l) { return notInbound(billMap.get(String(l.bill_id))); });

  // 4. (Max 9 Dec) one-load bills that name the load only in the header: active inbound bills whose header can name a load,
  //    with their lines
  var headerBills = (await readPages(function () { return db.from('vendor_bills').select(BILL_COLUMNS).eq('record_status', 'active').eq('shipment_direction', 'inbound').order('id'); }, 'Bills'))
    .filter(function (b) { return !!headerLoadReference(b); })
    .map(function (b) { var h = headerLoadReference(b); return { bill: b, header: h, receipts: refs.filter(function (r) { return headerNamesReference(h, r.ref); }).map(function (r) { return r.receipt_id; }) }; })
    .filter(function (hb) { return hb.receipts.length > 0; });
  var headerLines = await readByIds(db, 'vendor_bill_lines', LINE_COLUMNS, 'bill_id', headerBills.map(function (hb) { return hb.bill.id; }), 'Bill lines');
  headerBills.forEach(function (hb) { hb.lines = headerLines.filter(function (l) { return String(l.bill_id) === String(hb.bill.id); }); });

  var links = [], skipped = [];
  function skip(entry, reason, extra) { skipped.push(Object.assign({ receipt_id: entry.receipt_id, reference: entry.ref.raw, reason: reason }, extra || {})); }
  refs.sort(function (a, b) { return a.receipt_id < b.receipt_id ? -1 : a.receipt_id > b.receipt_id ? 1 : 0; });
  refs.forEach(function (entry) {
    var row = entry.row;
    var date = text(row.data && row.data.receipt_date).slice(0, 10);
    if (floor && (!validSelectionDate(date) || date < floor)) { return; } // outside the permitted history: never linked, never listed
    var naming = activeLines.filter(function (l) { return names(l.description, entry.ref); });
    var byHeader = naming.length === 0 ? headerBills.filter(function (hb) { return hb.receipts.indexOf(entry.receipt_id) >= 0; }) : [];
    var otherSide = naming.length === 0 && byHeader.length === 0 ? otherSideLines.filter(function (l) { return names(l.description, entry.ref); }) : [];
    if (onlyBills && naming.length === 0 && !byHeader.some(function (hb) { return onlyBills.has(String(hb.bill.id)); }) && !otherSide.some(function (l) { return onlyBills.has(String(l.bill_id)); })) { return; }
    if (onlyBills && naming.length > 0 && !naming.some(function (l) { return onlyBills.has(String(l.bill_id)); })) { return; }
    if (mappedReceipts.has(source + '|' + entry.receipt_id)) { return skip(entry, 'receipt_already_mapped'); }
    if (otherSide.length) { var os = billMap.get(String(otherSide[0].bill_id)); return skip(entry, 'bill_not_inbound', { bill_id: os.id, bill_number: text(os.bill_number) || null, bill_line_id: otherSide[0].id }); }
    if (naming.length === 0 && byHeader.length === 0) { return skip(entry, 'no_bill_line_names_this_load'); }
    if (naming.length > 1) { return skip(entry, 'reference_on_several_bill_lines', { bill_line_ids: naming.map(function (l) { return l.id; }).sort() }); }
    var via = 'line', line, bill;
    if (naming.length === 1) {
      line = naming[0]; bill = billMap.get(String(line.bill_id));
    } else {
      // Max 9 Dec: the load is named only in a bill header
      if (byHeader.length > 1) { return skip(entry, 'reference_on_several_bill_headers', { bill_ids: byHeader.map(function (hb) { return hb.bill.id; }).sort() }); }
      var hb = byHeader[0];
      var at = { bill_id: hb.bill.id, bill_number: text(hb.bill.bill_number) || null };
      if (hb.receipts.length !== 1) { return skip(entry, 'bill_header_names_several_loads', Object.assign({ receipt_ids: hb.receipts.slice().sort() }, at)); }
      if (hb.lines.length !== 1) { return skip(entry, 'header_bill_not_one_line', Object.assign({ line_count: hb.lines.length }, at)); }
      line = hb.lines[0]; bill = hb.bill; via = 'header';
      if (refs.some(function (other) { return names(line.description, other.ref); })) { return skip(entry, 'header_bill_line_names_a_load', Object.assign({ bill_line_id: line.id }, at)); }
    }
    var where = { bill_id: bill.id, bill_number: text(bill.bill_number) || null, bill_line_id: line.id };
    if (via === 'line') {
      var loads = refs.filter(function (other) { return names(line.description, other.ref); }).map(function (other) { return other.receipt_id; });
      if (new Set(loads).size !== 1) { return skip(entry, 'bill_line_names_several_loads', Object.assign({ receipt_ids: loads.sort() }, where)); }
    }
    if (linesWithHistory.has(String(line.id))) { return skip(entry, 'bill_line_already_mapped', where); }
    if (bill.validation_status !== 'validated') { return skip(entry, 'bill_not_validated', where); }
    if (bill.disputed === true) { return skip(entry, 'bill_disputed', where); }
    if (bill.currency !== 'USD') { return skip(entry, 'bill_not_usd', where); }
    if (!visibleBill(bill, floor)) { return skip(entry, 'bill_outside_ktc_books_or_history', where); }
    if (line.line_kind !== 'charge') { return skip(entry, 'bill_line_not_a_charge', where); }
    // the line's amount in cents exactly as the editor reads it (cost amount first, half-up like the database)
    var rawAmount = line.cost_amount !== null && line.cost_amount !== undefined ? line.cost_amount : line.amount;
    var cents = mappingAmountCents(typeof rawAmount === 'number' ? rawAmount.toFixed(6).replace(/\.?0+$/, '') : rawAmount, true);
    if (!usableBill(bill, line) || cents === null || !(cents > 0)) { return skip(entry, 'bill_line_amount_not_usable', where); }
    var problem = row.autolinkConflict ? 'receipt_copies_conflict' : receiptProblem(row, source);
    if (problem) { return skip(entry, 'receipt_not_ready', Object.assign({ detail: problem }, where)); }
    // the editor's own check, with the editor's Full receipt choice: all scanned pounds, the whole line amount
    var receipt = Object.assign({}, row.data, { state: row.state, version_no: row.version_no, content_hash: row.content_hash });
    var choice = receiptChoices([receipt])[0];
    if (!choice || !choice.ready || !(choice.weight_lb > 0)) { return skip(entry, 'receipt_not_ready', Object.assign({ detail: (choice && choice.reason) || 'no weight' }, where)); }
    var eligible = Object.assign({}, line, { bill: bill, eligible: usableBill(bill, line) });
    var checked = checkMappingDraft({ line: eligible, receipts: [receipt], source: source,
      parts: [{ receipt_id: choice.id, amount: (cents / 100).toFixed(2), covered_weight_lb: String(choice.weight_lb), coverage_kind: 'full_receipt' }] });
    if (!checked.ok || checked.payloadParts.length !== 1 || checked.payloadParts[0].amount_cents !== checked.source_cents) {
      return skip(entry, 'mapping_check_failed', Object.assign({ detail: (checked.errors || []).join(' ') }, where));
    }
    links.push({ receipt_id: entry.receipt_id, reference: entry.ref.raw, bill_id: bill.id, bill_number: text(bill.bill_number) || null,
      vendor: text(bill.vendor_name) || null, bill_date: bill.bill_date, bill_line_id: line.id, description: text(line.description).slice(0, 200),
      amount_cents: checked.payloadParts[0].amount_cents, covered_weight_lb: checked.payloadParts[0].covered_weight_lb, coverage_kind: 'full_receipt',
      via: via, reason: autoLinkReason(bill, entry.ref, via), parts: checked.payloadParts, snapshot: inboundBillSnapshot(bill, line) });
  });
  return { source: source, floor: floor, receipts_checked: receipts.size, references_usable: refs.length, links: links, skipped: skipped };
}

function counts(plan, links) {
  var byReason = {};
  plan.skipped.forEach(function (s) { byReason[s.reason] = (byReason[s.reason] || 0) + 1; });
  return { receipts_checked: plan.receipts_checked, references_usable: plan.references_usable,
    would_link: links.filter(function (l) { return l.status === 'would_link'; }).length,
    linked: links.filter(function (l) { return l.status === 'linked'; }).length,
    failed: links.filter(function (l) { return l.status === 'failed'; }).length,
    skipped: plan.skipped.length, skipped_by_reason: byReason };
}

// Plan, then (apply === true) save each link through the manual save path. Default: dry run, nothing written.
// opts: { source, floor, apply, actorId (a Hub users.id the save records), billIds }
export async function runInboundAutoLink(db, opts) {
  var o = opts || {};
  var apply = o.apply === true;
  if (apply && !UUID.test(String(o.actorId || ''))) { throw autoLinkError('No Hub user to record the automatic links under. Nothing was linked.'); }
  var plan = await planInboundAutoLinks(db, o);
  var links = [];
  for (var i = 0; i < plan.links.length; i++) {
    var l = plan.links[i];
    var out = { receipt_id: l.receipt_id, reference: l.reference, bill_id: l.bill_id, bill_number: l.bill_number, vendor: l.vendor, bill_date: l.bill_date,
      bill_line_id: l.bill_line_id, description: l.description, amount_cents: l.amount_cents, covered_weight_lb: l.covered_weight_lb,
      coverage_kind: l.coverage_kind, via: l.via, reason: l.reason, status: apply ? 'linked' : 'would_link' };
    if (apply) {
      try {
        var saved = await saveInboundCostMapping(db, { bill_line_id: l.bill_line_id, revision: 0, bill_snapshot: l.snapshot, parts: l.parts, reason: l.reason },
          { source: plan.source, floor: plan.floor, userId: o.actorId });
        out.version_id = saved && saved.version ? saved.version.id : null;
      } catch (e) {
        out.status = 'failed'; out.error = (e && e.status && e.message) || 'The link could not be saved.';
      }
    }
    links.push(out);
  }
  return { ok: true, build: INBOUND_AUTOLINK_BUILD, apply: apply, source: plan.source, floor: plan.floor, links: links, skipped: plan.skipped,
    counts: counts(plan, links) };
}

// ---- Pallet-to-inbound links, stored by the Hub itself (Max 5 Dec: "fully automatic") ----
// Real inbound cost reaches an order's profit only when the order has a stored, complete "Pallet-to-inbound links" read
// (pnl_inbound_order_reads). The panel's "Refresh selected" stores it by hand; here the Hub stores it for every shipped order
// that holds pallets of a linked load, through the SAME code: listInboundOrderEvidence (which orders are eligible, inside the
// permitted history, not test rows) and refreshInboundOrderEvidence (one read-only warehouse read per order, the same
// receiptsFeedConfig source rules incl. NEXTRADE_RECEIPTS_ALLOW_LIVE, the same tables: wc_fetch_runs, wc_receipt_versions,
// wc_receipt_seen, pnl_inbound_order_reads). Nothing in the warehouse is changed.
export var INBOUND_ORDER_READS_PER_RUN = 20;          // at most this many warehouse reads per run (one order each)
export var INBOUND_ORDER_READ_BUDGET_MS = 150000;     // no new read starts after this long (each read can take up to 40 s)
export var INBOUND_ORDER_RECHECK_AFTER_MS = 6 * 3600000; // an order already checked (failed / not ready) is re-read at most every 6 h
var ORDER_ID = /^[1-9]\d{0,15}$/;

function dayMinus(day, days) { var d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); }

// Which orders need a stored read now. Reads only (no warehouse call). opts: { source, floor, today 'YYYY-MM-DD', nowMs }
export async function planInboundOrderReads(db, opts) {
  var o = opts || {}, source = o.source, floor = o.floor || null;
  var today = validSelectionDate(o.today) ? o.today : new Date().toISOString().slice(0, 10);
  var nowMs = typeof o.nowMs === 'number' ? o.nowMs : Date.now();
  if (!SOURCES[source]) { throw autoLinkError('Warehouse source could not be verified. No order was read.'); }
  // linked loads = receipts in a current mapping of this source (a person's or the Hub's)
  var versions = await readPages(function () { return db.from('pnl_inbound_cost_versions').select('id,bill_line_id,revision,source').order('id'); }, 'Inbound cost mappings');
  var latestByLine = new Map();
  versions.forEach(function (v) { var prev = latestByLine.get(String(v.bill_line_id)); if (!prev || Number(v.revision) > Number(prev.revision)) { latestByLine.set(String(v.bill_line_id), v); } });
  var current = Array.from(latestByLine.values()).filter(function (v) { return v.source === source; });
  var parts = await readByIds(db, 'pnl_inbound_cost_parts', 'id,version_id,receipt_id', 'version_id', current.map(function (v) { return v.id; }), 'Inbound cost mapping parts');
  var loadIds = Array.from(new Set(parts.map(function (p) { return text(p.receipt_id); }).filter(Boolean))).sort();
  var plan = { linked_loads: loadIds.length, orders_on_linked_loads: 0, ready: [], to_read: [], recently_checked: [], not_eligible: [], not_in_shipping: [] };
  if (!loadIds.length) { return plan; }
  var rows = [];
  for (var i = 0; i < loadIds.length; i += BATCH) {
    var batch = loadIds.slice(i, i + BATCH);
    rows = rows.concat(await readPages(function () { return db.from('wc_receipt_versions').select('id,receipt_id,version_no,state,data').eq('source', source).in('receipt_id', batch).order('id'); }, 'Stored warehouse receipts'));
  }
  var receipts = latestReceipts(rows.map(function (r) { return Object.assign({ source: source }, r); }), source);
  var wanted = new Map(), earliest = null;
  receipts.forEach(function (row, receiptId) {
    var logs = row && row.data && Array.isArray(row.data.logs) ? row.data.logs : [];
    logs.forEach(function (log) {
      var id = text(log && log.out_order_id);
      if (!ORDER_ID.test(id)) { return; }
      if (!wanted.has(id)) { wanted.set(id, new Set()); }
      wanted.get(id).add(receiptId);
      var d = text(log.out_shipped_date).slice(0, 10);
      if (validSelectionDate(d) && (!earliest || d < earliest)) { earliest = d; }
    });
  });
  plan.orders_on_linked_loads = wanted.size;
  if (!wanted.size) { return plan; }
  // the panel's own list: shipped main orders of this source in the permitted history (a month of slack on the ship date)
  var oldest = dayMinus(today, 3650);
  var from = earliest ? dayMinus(earliest, 31) : oldest;
  if (from < oldest) { from = oldest; }
  if (from < '2019-01-01') { from = '2019-01-01'; }
  var listed = await listInboundOrderEvidence(db, { from: from, to: today }, { source: source, floor: floor });
  var byId = new Map(listed.orders.map(function (row) { return [String(row.order_id), row]; }));
  Array.from(wanted.keys()).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (id) {
    var row = byId.get(id);
    var entry = { order_id: id, release_number: row ? text(row.release_number) || null : null, loads: Array.from(wanted.get(id)).sort() };
    if (!row) { return plan.not_in_shipping.push(entry); }
    if (!row.eligible) { return plan.not_eligible.push(entry); }
    var ev = row.evidence || {};
    entry.flags = Array.isArray(ev.flags) ? ev.flags.slice() : [];
    if (ev.usable_for_costing === true) { return plan.ready.push(entry); }
    var checked = Date.parse(ev.checked_at || '');
    if (Number.isFinite(checked) && nowMs - checked < INBOUND_ORDER_RECHECK_AFTER_MS) { return plan.recently_checked.push(entry); }
    plan.to_read.push(entry);
  });
  // never-checked orders first, then the oldest order number
  plan.to_read.sort(function (a, b) {
    var na = a.flags.indexOf('order_membership_not_checked') >= 0 ? 0 : 1, nb = b.flags.indexOf('order_membership_not_checked') >= 0 ? 0 : 1;
    return na - nb || Number(a.order_id) - Number(b.order_id);
  });
  return plan;
}

// Store the reads: one order per call of the panel's refresh code (so a slow warehouse never writes a "time limit" failure
// for orders it did not reach). opts: { source, actorId, env, limit, budgetMs, fetchImpl }
export async function readInboundOrders(db, plan, opts) {
  var o = opts || {};
  var started = Date.now(), limit = Number.isSafeInteger(o.limit) ? o.limit : INBOUND_ORDER_READS_PER_RUN;
  var budget = typeof o.budgetMs === 'number' ? o.budgetMs : INBOUND_ORDER_READ_BUDGET_MS;
  var out = [];
  for (var i = 0; i < plan.to_read.length; i++) {
    var entry = plan.to_read[i];
    if (i >= limit || Date.now() - started > budget) { out.push(Object.assign({}, entry, { status: 'not_attempted' })); continue; }
    try {
      var r = await refreshInboundOrderEvidence(db, o.env || {}, { source: o.source, userId: o.actorId, orderIds: [entry.order_id] }, o.fetchImpl);
      var first = (r.results || [])[0] || {};
      out.push(Object.assign({}, entry, { status: r.complete === true ? 'stored_ready' : 'stored_not_ready', read_id: first.read_id || r.read_id || null,
        flags: first.flags || [] }));
    } catch (e) {
      out.push(Object.assign({}, entry, { status: 'failed', error: (e && e.status && e.message) || 'The warehouse order could not be read.' }));
    }
  }
  return out;
}

function orderSummary(plan, reads, apply) {
  var count = function (status) { return reads.filter(function (r) { return r.status === status; }).length; };
  return { apply: apply, linked_loads: plan.linked_loads, orders_on_linked_loads: plan.orders_on_linked_loads,
    already_ready: plan.ready.length, would_read: apply ? 0 : Math.min(plan.to_read.length, INBOUND_ORDER_READS_PER_RUN),
    waiting_for_next_run: apply ? count('not_attempted') : Math.max(0, plan.to_read.length - INBOUND_ORDER_READS_PER_RUN),
    read_ready: count('stored_ready'), read_not_ready: count('stored_not_ready'), read_failed: count('failed'),
    checked_recently: plan.recently_checked.length, not_shipped_or_not_eligible: plan.not_eligible.length,
    not_in_shipping_list: plan.not_in_shipping.length,
    orders: apply ? reads : plan.to_read.map(function (e) { return Object.assign({}, e, { status: 'would_read' }); }) };
}

// The Hub user an automatic run (timer / after validation) records: INBOUND_AUTOLINK_ACTOR_ID if set (must be a super admin),
// otherwise the one super admin. → { id, via } | { error }
export async function autoLinkSystemActor(raw, env) {
  var configured = text((env || {})[INBOUND_AUTOLINK_ACTOR_ENV]);
  var id = configured, via = 'configured';
  if (!configured) {
    var res = await raw.from('users').select('id, role').eq('role', 'super_admin').limit(5);
    if (!res || res.error || !Array.isArray(res.data)) { return { error: 'The super admin could not be read. Nothing was linked.' }; }
    var supers = res.data.filter(function (u) { return u && u.role === 'super_admin' && UUID.test(String(u.id || '')); });
    if (supers.length !== 1) { return { error: 'Set ' + INBOUND_AUTOLINK_ACTOR_ENV + ' to the Hub user the automatic links are saved under (there is not exactly one super admin). Nothing was linked.' }; }
    id = String(supers[0].id); via = 'sole_super_admin';
  }
  if (!UUID.test(id)) { return { error: INBOUND_AUTOLINK_ACTOR_ENV + ' is not a Hub user id. Nothing was linked.' }; }
  var ctx = await loadUserPermissions(raw, id);
  if (ctx.readError || ctx.isSuperAdmin !== true) { return { error: INBOUND_AUTOLINK_ACTOR_ENV + ' must name a super admin. Nothing was linked.' }; }
  return { id: id, via: via, ctx: ctx };
}

// Everything a caller needs: warehouse source, who the save records, permitted history, and a connection that leaves payroll
// out (always, even for the super admin: payroll is never linked automatically).
// opts: { apply, callerId (a verified super admin, from the route) | null (timer / validation hook), billIds, env, trigger }
export async function runInboundAutoLinkJob(raw, opts) {
  var o = opts || {};
  var env = o.env || {};
  try {
    var feed = receiptsFeedConfig(env);
    if (feed.error || !SOURCES[feed.source]) { return { ok: false, status: 503, error: 'Warehouse source could not be verified. Nothing was linked.' }; }
    var actor;
    if (o.callerId) {
      var ctx = await loadUserPermissions(raw, o.callerId);
      if (ctx.readError || ctx.isSuperAdmin !== true) { return { ok: false, status: 403, error: 'Automatic inbound links are run by the super admin only.' }; }
      actor = { id: String(o.callerId), via: 'signed_in_super_admin', ctx: ctx };
    } else {
      actor = await autoLinkSystemActor(raw, env);
    }
    if (actor.error && o.apply === true) { return { ok: false, status: 503, error: actor.error }; }
    var floor = null;
    if (actor.ctx) {
      var w = await windowFloorFor(raw, actor.ctx);
      if (w.error) { return { ok: false, status: 503, error: 'Permitted history could not be verified. Nothing was linked.' }; }
      floor = w.floor || null;
    }
    var pay = await loadPayrollBills(raw);
    if (pay.error) { return { ok: false, status: 503, error: 'The payroll list could not be read. Nothing was linked.' }; }
    var db = payrollFilteredDb(raw, { isSuper: false, pay: pay, canSeeLines: true, lines: { ids: {} } });
    var result = await runInboundAutoLink(db, { source: feed.source, floor: floor, apply: o.apply === true, actorId: actor.id, billIds: o.billIds });
    result.trigger = o.trigger || null;
    result.actor = actor.error ? { error: actor.error } : { id: actor.id, via: actor.via };
    // right after the links: store the Pallet-to-inbound links read of every order holding pallets of a linked load
    if (o.orders !== false) {
      try {
        var plan = await planInboundOrderReads(db, { source: feed.source, floor: floor });
        var applyReads = o.apply === true && !actor.error;
        var reads = applyReads ? await readInboundOrders(db, plan, { source: feed.source, actorId: actor.id, env: env, fetchImpl: o.fetchImpl }) : [];
        result.order_reads = orderSummary(plan, reads, applyReads);
      } catch (eO) {
        result.order_reads = { error: eO && eO.status ? eO.message : 'Warehouse order links could not be checked. Existing estimates are unchanged.' };
      }
    }
    return result;
  } catch (e) {
    return { ok: false, status: (e && e.status) || 503, error: e && e.autoLinkSafe ? e.message : 'Automatic inbound links could not be run. Nothing was linked.' };
  }
}

// After a bill is validated (bills route, validate_bill): link that bill's lines. Never fails the validation; counts only.
export async function inboundAutoLinkAfterValidation(raw, billId, env) {
  try {
    var r = await runInboundAutoLinkJob(raw, { apply: true, billIds: [String(billId)], env: env || {}, trigger: 'bill_validated', orders: false });
    if (!r || r.ok !== true) { return { ok: false, linked: 0 }; }
    return { ok: true, linked: r.counts.linked, failed: r.counts.failed };
  } catch (e) { return { ok: false, linked: 0 }; }
}
