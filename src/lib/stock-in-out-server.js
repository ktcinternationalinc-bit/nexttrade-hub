// Profitability → In & out (stock), server side (Max 9 Dec 2026: "you can get that data from the feed. Figure it out.").
// The NT warehouse already answers GET /api/hub-feed/receipts?ids=… (read-only, 100 receipts per question, whole receipts only,
// the ones it could not send named). Receipt numbers are counted up from 1, so asking every number in blocks of 100 reads the whole
// warehouse: each pallet / roll line with its scan-in date, weight / yards, and whether, when and how it left. NOTHING is written —
// not to the warehouse and not to the Hub. SWC-safe: var + string concatenation.
import { fetchReceipts, MAX_IDS } from './weight-check-feed-server';
import { loadProfitabilityInput } from './profitability-load-server';
import { assembleProfitability } from './profitability-assemble';
import { monthsFrom, logFacts, warehouseTotals, billTotals, saleTotals, buildStockReport } from './stock-in-out';
import { productTotals, buildProductBoard } from './stock-by-product';
import { monthlyGoodsBillPayments } from './stock-bill-payments';

var PARALLEL = 4;
var EMPTY_BLOCKS_TO_STOP = 4; // 400 receipt numbers in a row that do not exist = past the last receipt
var MAX_RECEIPT_ID = 200000;
var OPENING_DATE = '2026-06-01';

export function inventoryStartDate(floor) { return floor && floor > OPENING_DATE ? floor : OPENING_DATE; }

function range(a, b) { var o = []; for (var i = a; i <= b; i++) { o.push(String(i)); } return o; }

// Every receipt of the warehouse, read through the feed. knownMax: the highest receipt number the Hub has already seen (Warehouse
// check copies) — the walk never stops before it. A receipt the feed could not send whole is asked again on its own.
export async function readAllReceipts(env, knownMax, fetchImpl) {
  var all = []; var site = null; var source = null; var generated = null; var lookups = {};
  var next = 1; var empties = 0; var lastFound = 0; var asked = 0; var missingAgain = [];
  while (next <= MAX_RECEIPT_ID) {
    var batch = [];
    for (var p = 0; p < PARALLEL; p++) { batch.push(range(next, next + MAX_IDS - 1)); next += MAX_IDS; }
    var answers = await Promise.all(batch.map(function (ids) { return fetchReceipts(env, { ids: ids }, fetchImpl); }));
    for (var i = 0; i < answers.length; i++) {
      var a = answers[i];
      if (!a.ok) { return { ok: false, error: a.error || 'Warehouse unavailable / not checked', not_installed: !!a.not_installed }; }
      site = a.site || site; source = a.source || source; generated = a.generated_at || generated;
      Object.keys(a.lookups || {}).forEach(function (t) { lookups[t] = Object.assign(lookups[t] || {}, a.lookups[t]); });
      asked += batch[i].length;
      var got = {};
      a.receipts.forEach(function (r) {
        got[r.id] = true;
        if (r.read_complete === false) { missingAgain.push(String(r.id)); } else { all.push(r); }
        lastFound = Math.max(lastFound, Number(r.id));
      });
      var nf = {}; (a.not_found_ids || []).forEach(function (x) { nf[x] = true; });
      batch[i].forEach(function (id) { if (!got[id] && !nf[id]) { missingAgain.push(id); } }); // sent neither the receipt nor "not found": too big for one answer
      if (a.receipts.length === 0) { empties++; } else { empties = 0; }
    }
    if (empties >= EMPTY_BLOCKS_TO_STOP && next > (Number(knownMax) || 0) + 1) { break; }
  }
  var notRead = [];
  for (var j = 0; j < missingAgain.length; j++) {
    var one = await fetchReceipts(env, { ids: [missingAgain[j]] }, fetchImpl);
    if (one.ok && one.receipts.length) {
      one.receipts.forEach(function (r) { all.push(r); lastFound = Math.max(lastFound, Number(r.id)); });
    } else if (!(one.ok && (one.not_found_ids || []).length)) { notRead.push(missingAgain[j]); }
  }
  return { ok: true, receipts: all, site: site, source: source, generated_at: generated, asked: asked, last_receipt: lastFound, not_read: notRead,
    exhausted: empties >= EMPTY_BLOCKS_TO_STOP && next > (Number(knownMax) || 0) + 1, lookups: lookups };
}

function todayNY() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function openingRead(warehouse) {
  function unavailable(reason) { return { status: 'unavailable', reason: reason }; }
  if (!warehouse.ok) { return unavailable(warehouse.error || 'The warehouse receipt history could not be read.'); }
  if (warehouse.exhausted !== true || warehouse.not_read.length || warehouse.receipts.some(function (r) {
    return Number(r.is_draf) !== 1 && (r.read_complete === false || (!r.receipt_date && (r.logs || []).length));
  })) { return unavailable('The receipt history is incomplete. A complete warehouse read is needed to establish the opening inventory.'); }
  var hasScans = warehouse.receipts.some(function (r) { return Number(r.is_draf) !== 1 && (r.logs || []).length > 0; });
  return hasScans ? { status: 'available', reason: null } : unavailable('The warehouse returned no receipt scans to verify the opening stock.');
}

// Keep undated receipts so the existing coverage checks can still flag them.
// A future shipment (including an in-house write-off) is still on hand today.
export function receiptsThrough(receipts, asOf) {
  return receipts.filter(function (r) {
    return !r.receipt_date || String(r.receipt_date).substring(0, 10) <= asOf;
  }).map(function (receipt) {
    var logs = receipt.logs || [];
    if (!logs.some(function (log) { return String(log.out_shipped_date || '').substring(0, 10) > asOf; })) { return receipt; }
    return Object.assign({}, receipt, { logs: logs.map(function (log) {
      return String(log.out_shipped_date || '').substring(0, 10) > asOf ? Object.assign({}, log, { out_shipped_date: null }) : log;
    }) });
  });
}

// The whole report. db: the caller's (payroll-filtered) client; floor: the person's visibility window ('' / null = all-time).
export async function stockInOutReport(db, env, floor, opts) {
  var o = opts || {};
  var today = o.today || todayNY();
  var kmR = await db.from('wc_receipt_versions').select('receipt_id').order('fetched_at', { ascending: false }).limit(1000);
  var knownMax = 0; ((kmR && kmR.data) || []).forEach(function (x) { var n = Number(x.receipt_id); if (isFinite(n) && n > knownMax) { knownMax = n; } });
  var wh = await readAllReceipts(env, knownMax, o.fetchImpl);
  var start = inventoryStartDate(floor);
  var windowStart = start > OPENING_DATE ? start : null;
  var baseline = openingRead(wh);
  var months = monthsFrom(start, today);
  var ld = await loadProfitabilityInput(db);
  if (ld.setup_needed) { return { ok: false, status: 503, error: 'Profitability is not set up yet.' }; }
  var eng = assembleProfitability(Object.assign({}, ld.input, { date_from: start, date_to: today }));
  var receipts = baseline.status === 'available' ? receiptsThrough(wh.receipts, today) : [];
  if (windowStart) {
    receipts = receipts.map(function (r) {
      if (String(r.receipt_date).substring(0, 10) >= start) { return r; }
      var carried = (r.logs || []).filter(function (log) {
        var f = logFacts(r, log);
        var ended = f.purge_date || f.out_date;
        return !ended || ended >= start;
      });
      return Number(r.is_draf) !== 1 && carried.length ? Object.assign({}, r, { logs: carried }) : null;
    }).filter(Boolean);
  }
  var bills = (ld.input.bills || []).filter(function (b) {
    return b.currency === 'USD' && b.bill_date && b.bill_date <= today && (!floor || b.bill_date >= floor);
  });
  var periodBills = bills.filter(function (b) { return b.bill_date >= start; });
  var lines = ld.input.billLines || [];
  var cells = (eng.cells || []).filter(function (cell) {
    var invoiceDay = String(cell.invoice_date || '').substring(0, 10);
    return invoiceDay >= start && invoiceDay <= today;
  });
  var wt = baseline.status === 'available' ? warehouseTotals(receipts, months, start) : null;
  var report = buildStockReport({ months: months, warehouse: wt,
    bills: billTotals(periodBills, lines, months), sales: saleTotals(cells, months) });
  report.baseline = baseline;
  report.start_date = start;
  report.as_of = today;
  report.bills_available = !ld.billsNote;
  // Payments follow Bills access even when Profitability may read all stock costs.
  var payments = await monthlyGoodsBillPayments(o.paymentDb, months, bills, lines, {
    canReadPayments: o.canReadPayments === true, privateAccounts: o.privateAccounts, billsAvailable: report.bills_available,
    from: start, to: today, bankFloor: floor
  });
  report.rows.forEach(function (row) { row.vendor_payments = payments[row.month]; });
  // Max 9 Dec: the same count, product by product (Seconds / Thirds / Obsoletes with USA and Canada, every other product on its own)
  report.by_product = buildProductBoard(productTotals({ months: months, startDate: start, openingRatesApply: !windowStart,
    asOf: today, receipts: receipts, lookups: wh.lookups, bills: periodBills, billLines: lines, cells: cells }), today);
  if (!wt) {
    // Bill quantities and dollars have their own evidence. Do not publish zero
    // inventory or a zero profit just because the warehouse was unavailable.
    var board = report.by_product;
    report.by_product = { start_date: start, as_of: today, grand: {}, lines: [], bills_per_month: board.bills_per_month,
      monthly: board.monthly.map(function (m) { return { month: m.month, billed_usd: m.billed_usd,
        billed_quantity: m.billed_quantity, billed_unknown_lines: m.billed_unknown_lines }; }) };
  }
  report.by_product.warehouse_read = !!wt;
  report.warehouse = wt ? { ok: true, site: wh.site, source: wh.source, read_at: wh.generated_at, receipts: wt.receipts, lines: wt.logs, last_receipt: windowStart ? undefined : wh.last_receipt,
    skipped_drafts: wt.skipped_drafts, incomplete_receipts: wt.incomplete_receipts, not_read: wh.not_read.length, logs_without_date: wt.logs_without_date, on_order_not_shipped: wt.on_order_not_shipped } :
    { ok: false, error: baseline.reason, read_at: wh.generated_at };
  if (windowStart) { report.window_note = 'Your view starts ' + windowStart + ': the count, the starting stock, the average price and the average cost all start there.'; }
  return { ok: true, report: report };
}
