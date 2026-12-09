// Profitability → In & out (stock), server side (Max 9 Dec 2026: "you can get that data from the feed. Figure it out.").
// The NT warehouse already answers GET /api/hub-feed/receipts?ids=… (read-only, 100 receipts per question, whole receipts only,
// the ones it could not send named). Receipt numbers are counted up from 1, so asking every number in blocks of 100 reads the whole
// warehouse: each pallet / roll line with its scan-in date, weight / yards, and whether, when and how it left. NOTHING is written —
// not to the warehouse and not to the Hub. SWC-safe: var + string concatenation.
import { fetchReceipts, MAX_IDS } from './weight-check-feed-server';
import { loadProfitabilityInput } from './profitability-load-server';
import { assembleProfitability } from './profitability-assemble';
import { START_DATE, monthsFrom, warehouseTotals, billTotals, saleTotals, buildStockReport } from './stock-in-out';
import { productTotals, buildProductBoard } from './stock-by-product';

var PARALLEL = 4;
var EMPTY_BLOCKS_TO_STOP = 4; // 400 receipt numbers in a row that do not exist = past the last receipt
var MAX_RECEIPT_ID = 200000;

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
      var got = {}; a.receipts.forEach(function (r) { got[r.id] = true; all.push(r); var n = Number(r.id); if (n > lastFound) { lastFound = n; } });
      var nf = {}; (a.not_found_ids || []).forEach(function (x) { nf[x] = true; });
      batch[i].forEach(function (id) { if (!got[id] && !nf[id]) { missingAgain.push(id); } }); // sent neither the receipt nor "not found": too big for one answer
      if (a.receipts.length === 0) { empties++; } else { empties = 0; }
    }
    if (empties >= EMPTY_BLOCKS_TO_STOP && next > (Number(knownMax) || 0) + 1) { break; }
  }
  var notRead = [];
  for (var j = 0; j < missingAgain.length; j++) {
    var one = await fetchReceipts(env, { ids: [missingAgain[j]] }, fetchImpl);
    if (one.ok && one.receipts.length) { one.receipts.forEach(function (r) { all.push(r); }); } else if (!(one.ok && (one.not_found_ids || []).length)) { notRead.push(missingAgain[j]); }
  }
  return { ok: true, receipts: all, site: site, source: source, generated_at: generated, asked: asked, last_receipt: lastFound, not_read: notRead, lookups: lookups };
}

function todayNY() { return new Date(Date.now() - 5 * 3600 * 1000).toISOString().substring(0, 10); }

// The whole report. db: the caller's (payroll-filtered) client; floor: the person's visibility window ('' / null = all-time).
export async function stockInOutReport(db, env, floor, opts) {
  var o = opts || {};
  // the visibility window (employees): the whole count starts at the window (its first month), never earlier — no month, starting
  // stock, average price or average cost from before it
  var start = START_DATE; var windowStart = null;
  if (floor && String(floor).substring(0, 10) > START_DATE) { windowStart = String(floor).substring(0, 7) + '-01'; start = windowStart; }
  var months = monthsFrom(start, o.today || todayNY());
  var kmR = await db.from('wc_receipt_versions').select('receipt_id').order('fetched_at', { ascending: false }).limit(1000);
  var knownMax = 0; ((kmR && kmR.data) || []).forEach(function (x) { var n = Number(x.receipt_id); if (isFinite(n) && n > knownMax) { knownMax = n; } });
  var wh = await readAllReceipts(env, knownMax, o.fetchImpl);
  var ld = await loadProfitabilityInput(db);
  if (ld.setup_needed) { return { ok: false, status: 503, error: 'Profitability is not set up yet.' }; }
  var eng = assembleProfitability(Object.assign({}, ld.input, { date_from: start, date_to: null }));
  var wt = wh.ok ? warehouseTotals(wh.receipts, months) : null;
  var report = buildStockReport({ months: months, warehouse: wt,
    bills: billTotals(ld.input.bills || [], ld.input.billLines || [], months), sales: saleTotals(eng.cells || [], months) });
  // Max 9 Dec: the same count, product by product (Seconds / Thirds / Obsoletes with USA and Canada, every other product on its own)
  var today = o.today || todayNY();
  report.by_product = buildProductBoard(productTotals({ months: months, receipts: wh.ok ? wh.receipts : [], lookups: wh.ok ? wh.lookups : {},
    bills: ld.input.bills || [], billLines: ld.input.billLines || [], cells: eng.cells || [] }), today);
  report.by_product.warehouse_read = !!wh.ok;
  if (wh.ok) {
    report.warehouse = { ok: true, site: wh.site, source: wh.source, read_at: wh.generated_at, receipts: wt.receipts, lines: wt.logs, last_receipt: wh.last_receipt,
      skipped_drafts: wt.skipped_drafts, incomplete_receipts: wt.incomplete_receipts, not_read: wh.not_read.length, logs_without_date: wt.logs_without_date, on_order_not_shipped: wt.on_order_not_shipped };
  } else {
    report.warehouse = { ok: false, error: wh.error, not_installed: wh.not_installed };
  }
  if (windowStart) { report.window_note = 'Your view starts ' + windowStart + ': the count, the starting stock, the average price and the average cost all start there.'; }
  return { ok: true, report: report };
}
