// Tax pack — server-side readers (5 Dec 2026). Every read is READ-ONLY: nothing is written anywhere. Used only by
// /api/accounting/tax-pack with the service-role client after the caller was verified. SWC-safe: var + string concatenation.
import { US_WAVE_BUSINESS_ID } from './business-of';
import { NEXTRADE_COMPANY_ID, RTM_COMPANY_ID } from './companies';
import { activeSplit, expandNextradeSplit, NEXTRADE_BILL_SPLITS } from './nextrade-bill-splits';
import { livePaidCents, withLivePaid } from './invoice-paid-live';
import { PAYROLL_RE, RTM_KNOWN_MASKS, KTC_OWN_MASKS } from './tax-pack-reports';
import { rtmProviderPays, endingsOfAccountNames, RTM_PROVIDER_PAYS_UNTIL } from './rtm-provider-pays'; // v55.83-AHP
import { applyVendorWirePaymentDates } from './vendor-wire-payment-dates'; // KTC Internal view: RTM's proof-of-payment dates, as Period Stats applies them

var PAGE = 1000;
var MAX_PAGES = 60;
export var BANK_COMPANY_IDS = { nextrade: NEXTRADE_COMPANY_ID, rtm: RTM_COMPANY_ID, ktc: US_WAVE_BUSINESS_ID };
export function isMissing(e) { return !!(e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42P01' || e.code === 'PGRST205')); }
function reportBankLabel(mask) { return typeof mask === 'string' && /^\d{4}$/.test(mask) ? 'Account ••' + mask : 'Account (mask unavailable)'; }
function rowsResponse(r) {
  if (r.error) { return { error: r.error }; }
  return Array.isArray(r.data) ? { rows: r.data } : { error: { message: 'Unexpected report data' } };
}

// KTC Wave archive
export async function waveTotals(db, from, to) {
  var r = await db.rpc('wave_history_ledger_totals', { p_business: 'ktc', p_from: from, p_to: to });
  return rowsResponse(r);
}
export async function waveLines(db, from, to) {
  var all = []; var after = null;
  for (var p = 0; p < MAX_PAGES; p++) {
    var r = await db.rpc('wave_history_ledger_lines', { p_business: 'ktc', p_from: from, p_to: to, p_after_month: after ? after.month_start : null, p_after_row: after ? after.source_row : null, p_limit: PAGE });
    var result = rowsResponse(r); if (result.error) { return result; }
    var got = result.rows; all = all.concat(got);
    if (got.length < PAGE) { return { rows: all, complete: true }; }
    after = got[got.length - 1];
  }
  return { rows: all, complete: false };
}
// KTC Hub books (ClickBooks): profit_loss | balance_sheet | trial_balance | general_ledger | readiness. Bank detail included (the
// tax pack is for the super admin or the accountant the super admin named).
export async function clickbooks(db, report, from, to) {
  var r = await db.rpc('clickbooks_us_report_read', { p_report: report, p_from: from, p_to: to, p_with_bank: true });
  if (r.error) { return { error: r.error }; }
  if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data) || (['profit_loss', 'profit_loss_cash', 'general_ledger'].indexOf(report) >= 0 && !Array.isArray(r.data.rows))) { return { error: { message: 'Unexpected ClickBooks report data' } }; }
  return { data: r.data };
}
// Nextrade Wave cash history (needs sql/tax-pack-read.sql)
export async function cashTotals(db, from, to) {
  var r = await db.rpc('tax_pack_cash_totals', { p_from: from, p_to: to });
  return rowsResponse(r);
}
export async function cashLines(db, from, to) {
  var all = []; var after = null;
  for (var p = 0; p < MAX_PAGES; p++) {
    var r = await db.rpc('tax_pack_cash_lines', { p_from: from, p_to: to, p_after_import: after ? after.import_id : null, p_after_row: after ? after.source_row : null, p_limit: PAGE });
    var result = rowsResponse(r); if (result.error) { return result; }
    var got = result.rows; all = all.concat(got);
    if (got.length < PAGE) { return { rows: all, complete: true }; }
    after = got[got.length - 1];
  }
  return { rows: all, complete: false };
}
export async function reconciledMonths(db, from, to) {
  var r = await db.rpc('tax_pack_reconciled_months', { p_from: from, p_to: to });
  var result = rowsResponse(r); return result.error ? result : { months: result.rows };
}
// The RPC is KTC-only and exposes only registered, non-private account masks.
export async function archiveReconciliations(db, from, to) {
  var r = await db.rpc('tax_pack_archive_reconciliations', { p_from: from, p_to: to });
  if (r.error) { return { error: r.error }; }
  if (!Array.isArray(r.data)) { return { error: { message: 'Invalid archive reconciliation data' } }; }
  var rows = []; var seen = {};
  for (var i = 0; i < r.data.length; i++) {
    var a = r.data[i];
    if (!a || typeof a.account_mask !== 'string' || !/^\d{4}$/.test(a.account_mask) ||
      typeof a.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(a.month) ||
      (a.status !== 'reconciled' && a.status !== 'needs_review') ||
      (a.matched_count !== null && (!Number.isSafeInteger(a.matched_count) || a.matched_count < 0)) ||
      (a.difference_cents !== null && !Number.isSafeInteger(a.difference_cents)) ||
      (a.status === 'reconciled' && (a.matched_count === null || a.difference_cents !== 0))) {
      return { error: { message: 'Invalid archive reconciliation row' } };
    }
    var end = new Date(Date.UTC(Number(a.month.substring(0, 4)), Number(a.month.substring(5, 7)), 0)).toISOString().substring(0, 10);
    if (a.month < from || end > to) { continue; }
    var month = a.month.substring(0, 7); var key = a.account_mask + '-' + month;
    if (seen[key]) { return { error: { message: 'Duplicate archive reconciliation row' } }; }
    seen[key] = true;
    rows.push({ account_mask: a.account_mask, month: month, status: a.status, matched_count: a.matched_count, difference_cents: a.difference_cents });
  }
  return { rows: rows.sort(function (a, b) { return a.account_mask.localeCompare(b.account_mask) || a.month.localeCompare(b.month); }) };
}

// Hub bank lines of one company (Nextrade / RTM books, or KTC's own Hub lines), posted in the period. Same rules as the company books'
// tax report: no pending line, no duplicate, RTM accounts hidden from RTM stay hidden; Nextrade bill category splits are applied.
var LINE_COLS = 'id, date, posted_date, amount_abs, direction, account_id, name, merchant_name, pending, review_status, company_category, transfer_group_id, hub_category';
export async function bankLines(db, company, from, to) {
  var cid = BANK_COMPANY_IDS[company]; if (!cid) { return { error: { message: 'unknown company' } }; }
  var hidden = [];
  if (cid === RTM_COMPANY_ID) {
    var hp = await db.from('plaid_accounts').select('plaid_account_id').eq('excluded_wave_business_id', cid).eq('hide_unlinked_transactions', true);
    var hiddenResult = rowsResponse(hp); if (hiddenResult.error) { return hiddenResult; }
    hidden = hiddenResult.rows.map(function (a) { return a.plaid_account_id; }).filter(Boolean);
  }
  var hiddenFilter = hidden.map(function (id) { return '"' + String(id).replace(/["\\]/g, '\\$&') + '"'; }).join(',');
  var out = [];
  for (var pg = 0; pg < 40; pg++) {
    var cols = company === 'ktc' ? LINE_COLS + ', bank_source, classification, category_source, category_verified, authorized_date, iso_currency, matched_invoice_id, linked_type, linked_id, card_owner:raw->>account_owner' : LINE_COLS;
    var q = db.from('bank_transactions').select(cols).eq('wave_business_id', cid).or('review_status.is.null,review_status.neq.duplicate').not('pending', 'is', true)
      .or('and(posted_date.gte.' + from + ',posted_date.lte.' + to + '),and(posted_date.is.null,date.gte.' + from + ',date.lte.' + to + ')');
    if (hiddenFilter) { q = q.or('account_id.is.null,account_id.not.in.(' + hiddenFilter + ')'); }
    var r = await q.order('date', { ascending: true }).order('id', { ascending: true }).range(pg * PAGE, pg * PAGE + PAGE - 1);
    var result = rowsResponse(r); if (result.error) { return result; }
    out = out.concat(result.rows);
    if (result.rows.length < PAGE) { break; }
    if (pg === 39) { return { error: { message: 'too many lines' }, capped: true }; }
  }
  if (cid === NEXTRADE_COMPANY_ID && out.length) {
    var links = {}; var ids = out.filter(function (l) { return l.direction === 'out'; }).map(function (l) { return l.id; });
    for (var i = 0; i < ids.length; i += 200) {
      var lr = await db.from('company_bill_links').select('source_bank_transaction_id,bill_id').eq('company_id', cid).eq('status', 'active').in('source_bank_transaction_id', ids.slice(i, i + 200));
      if (lr.error) { return { error: lr.error }; }
      (lr.data || []).forEach(function (x) { links[x.source_bank_transaction_id] = x.bill_id; });
    }
    var linked = ids.filter(function (id) { return !!links[id]; }); var splits = {};
    for (var j = 0; j < linked.length; j += 200) {
      var sr = await db.from(NEXTRADE_BILL_SPLITS).select('transaction_id,bill_id,allocations,revision').in('transaction_id', linked.slice(j, j + 200));
      if (sr.error && !isMissing(sr.error)) { return { error: sr.error }; }
      ((sr && sr.data) || []).forEach(function (x) { splits[x.transaction_id] = x; });
    }
    out = out.map(function (l) { var s = splits[l.id]; if (!s) { return l; } var parts = activeSplit(l, s, links[l.id]); return parts.length ? Object.assign({}, l, { category_split: parts }) : l; }).flatMap(expandNextradeSplit);
  }
  return { rows: out };
}
// RTM: the first Hub bank line of each RTM account (by last four digits) and each account's last four — so KTC's Wave sends to RTM fill
// only what the Hub does not have (tax-pack-reports rtmLinesFromKtcWave). Read-only.
export async function rtmHubCoverage(db) {
  var r = await db.from('plaid_accounts').select('plaid_account_id, mask').eq('wave_business_id', RTM_COMPANY_ID);
  if (r.error) { return { error: r.error }; }
  var firstByMask = {}; var maskById = {};
  for (var i = 0; i < (r.data || []).length; i++) {
    var a = r.data[i]; if (!a.mask) { continue; } maskById[a.plaid_account_id] = a.mask;
    var t = await db.from('bank_transactions').select('date').eq('account_id', a.plaid_account_id).order('date', { ascending: true }).limit(1);
    if (t.error) { return { error: t.error }; }
    var d = t.data && t.data[0] && t.data[0].date; if (d && (!firstByMask[a.mask] || d < firstByMask[a.mask])) { firstByMask[a.mask] = d; }
  }
  return { firstByMask: firstByMask, maskById: maskById };
}

// Report bank connection health separately from the latest posted transaction.
// Match relinked accounts within a bank, company, account type and currency.
export async function feedStatus(db, company, privateAll, canSeePayroll) {
  var cid = BANK_COMPANY_IDS[company]; if (!cid) { return { rows: [] }; }
  var ar = rowsResponse(await db.from('plaid_accounts')
    .select('plaid_account_id, name, mask, connection_id, is_private, type, subtype, iso_currency, excluded_wave_business_id')
    .eq('wave_business_id', cid));
  if (ar.error) { return ar; }
  var accts = ar.rows.filter(function (a) {
    return a.plaid_account_id && a.connection_id && a.excluded_wave_business_id !== cid &&
      (a.type === 'depository' || a.type === 'credit') &&
      (privateAll === true || a.is_private !== true) && (canSeePayroll || !PAYROLL_RE.test(a.name || ''));
  });
  if (!accts.length) { return { rows: [] }; }
  var conIds = Array.from(new Set(accts.map(function (a) { return a.connection_id; })));
  var cr = rowsResponse(await db.from('bank_connections')
    .select('id, institution_name, status, last_sync_status, last_sync_error, last_successful_plaid_sync_at')
    .in('id', conIds).in('status', ['active', 'manual']));
  if (cr.error) { return cr; }
  var cons = new Map(cr.rows.map(function (c) { return [c.id, c]; }));
  var groups = new Map(); var now = Date.now();
  var rank = { manual: 0, error: 1, unconfirmed: 2, stale: 3, partial: 4, ok: 5 };
  accts.forEach(function (a) {
    var con = cons.get(a.connection_id); if (!con) { return; }
    var bank = String(con.institution_name || '').trim().toLowerCase();
    var key = bank && a.mask ? JSON.stringify([bank, a.mask, a.type, a.subtype, a.iso_currency]) : a.plaid_account_id;
    var g = groups.get(key);
    if (!g) { g = { label: reportBankLabel(a.mask), ids: [], status: 'manual', last_sync: null }; groups.set(key, g); }
    g.ids.push(a.plaid_account_id);
    if (con.status !== 'active') { return; }
    // A relinked account may have a working link and an older broken one.
    var stamp = Date.parse(con.last_successful_plaid_sync_at);
    var valid = Number.isFinite(stamp) && stamp <= now;
    var state = con.last_sync_status === 'error' ? 'error' :
      !valid || !['ok', 'partial'].includes(con.last_sync_status) ? 'unconfirmed' :
      now - stamp > 86400000 ? 'stale' :
      con.last_sync_status === 'partial' || con.last_sync_error ? 'partial' : 'ok';
    if (rank[state] > rank[g.status] || (state === g.status && valid && (!g.last_sync || stamp > Date.parse(g.last_sync)))) {
      g.status = state; g.last_sync = valid ? con.last_successful_plaid_sync_at : null;
    }
  });
  var rows = [];
  for (var g of groups.values()) {
    // Select the most recent effective date, including older imports without a posted_date.
    var latest = function () {
      return db.from('bank_transactions').select('posted_date, date').eq('wave_business_id', cid)
        .in('account_id', g.ids).not('pending', 'is', true).or('review_status.is.null,review_status.neq.duplicate');
    };
    var found = await Promise.all([
      latest().not('posted_date', 'is', null).order('posted_date', { ascending: false }).limit(1),
      latest().is('posted_date', null).not('date', 'is', null).order('date', { ascending: false }).limit(1)
    ]);
    var newer = rowsResponse(found[0]); var older = rowsResponse(found[1]);
    if (newer.error || older.error) { return newer.error ? newer : older; }
    var newest = newer.rows.concat(older.rows).map(function (t) { return t.posted_date || t.date; }).sort().pop() || null;
    rows.push({ label: g.label, newest: newest, daily: g.status !== 'manual', status: g.status, last_sync: g.last_sync });
  }
  return { rows: rows };
}

export async function bankCategories(db, company) {
  var cid = BANK_COMPANY_IDS[company];
  var r = await db.from('company_categories').select('key, label, kind, is_payroll').eq('company_id', cid);
  return r.error ? { error: r.error } : { rows: r.data || [] };
}
// Internal IDs carry permissions; only a validated last-four mask is used in report labels.
export async function bankAccounts(db, company) {
  var cid = BANK_COMPANY_IDS[company];
  var r = await db.from('plaid_accounts').select('plaid_account_id, name, mask, type, is_private').eq('wave_business_id', cid);
  var result = rowsResponse(r); if (result.error) { return result; }
  var labels = {}; var cards = {}; var priv = {}; var payroll = {};
  result.rows.forEach(function (a) { labels[a.plaid_account_id] = reportBankLabel(a.mask); if (a.type === 'credit') { cards[a.plaid_account_id] = true; } if (a.is_private === true) { priv[a.plaid_account_id] = true; } if (PAYROLL_RE.test(a.name || '')) { payroll[a.plaid_account_id] = true; } });
  return { labels: labels, cards: cards, private: priv, payroll: payroll };
}

// KTC Hub invoices (US) open at a date, with their payments
export async function hubInvoices(db, asOf) {
  var docs = []; var pays = [];
  for (var pg = 0; pg < 20; pg++) {
    var r = await db.from('accounting_invoices').select('id, invoice_number, invoice_date, due_date, total_amount, wave_imported_paid, approval_status, record_status, accounting_customer_id')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('record_status', 'active').lte('invoice_date', asOf).order('invoice_date').order('id').range(pg * PAGE, pg * PAGE + PAGE - 1);
    if (r.error) { return { error: r.error }; }
    docs = docs.concat(r.data || []); if (!r.data || r.data.length < PAGE) { break; }
  }
  docs = docs.filter(function (d) { return d.approval_status === 'approved'; });
  var custIds = {}; docs.forEach(function (d) { if (d.accounting_customer_id) { custIds[d.accounting_customer_id] = true; } });
  var names = {}; var ids = Object.keys(custIds);
  for (var i = 0; i < ids.length; i += 200) {
    var cr = await db.from('accounting_customers').select('id, company_name').in('id', ids.slice(i, i + 200));
    if (!cr.error) { (cr.data || []).forEach(function (c) { names[c.id] = c.company_name; }); }
  }
  // Paid before the Hub kept dated payments (wave_imported_paid: Wave's paid figure, and invoices closed as paid by Max 5 Dec 2026)
  // is part of the invoice itself with no date: it counts as paid on the invoice date, exactly as every invoice screen counts it.
  // Only the aging reads it; it is never money received in a period.
  docs.forEach(function (d) { var w = Number(d.wave_imported_paid) || 0; if (w > 0.005) { pays.push({ doc_id: d.id, date: d.invoice_date, amount: w }); } });
  var docIds = docs.map(function (d) { return d.id; });
  for (var k = 0; k < docIds.length; k += 200) {
    var pr = await db.from('accounting_invoice_payments').select('accounting_invoice_id, amount, payment_date, voided').in('accounting_invoice_id', docIds.slice(k, k + 200));
    if (pr.error) { return { error: pr.error }; }
    (pr.data || []).forEach(function (p) { if (p.voided !== true) { pays.push({ doc_id: p.accounting_invoice_id, date: p.payment_date, amount: p.amount }); } });
  }
  return { docs: docs.map(function (d) { return { id: d.id, number: d.invoice_number, party: names[d.accounting_customer_id] || '', date: d.invoice_date, due: d.due_date, total: d.total_amount }; }), pays: pays };
}
// KTC Hub bills (US) open at a date, with their payments
export async function hubBills(db, asOf) {
  var docs = []; var pays = [];
  for (var pg = 0; pg < 20; pg++) {
    var r = await db.from('vendor_bills').select('id, vendor_name, bill_number, bill_date, due_date, total_amount, record_status, deleted_at')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).lte('bill_date', asOf).is('deleted_at', null).order('bill_date').order('id').range(pg * PAGE, pg * PAGE + PAGE - 1);
    if (r.error) { return { error: r.error }; }
    docs = docs.concat(r.data || []); if (!r.data || r.data.length < PAGE) { break; }
  }
  docs = docs.filter(function (d) { return !d.record_status || d.record_status === 'active'; });
  var ids = docs.map(function (d) { return d.id; });
  for (var k = 0; k < ids.length; k += 200) {
    var pr = await db.from('vendor_bill_payments').select('bill_id, amount, paid_date, voided').in('bill_id', ids.slice(k, k + 200));
    if (pr.error) { return { error: pr.error }; }
    (pr.data || []).forEach(function (p) { if (p.voided !== true) { pays.push({ doc_id: p.bill_id, date: p.paid_date, amount: p.amount }); } });
  }
  return { docs: docs.map(function (d) { return { id: d.id, number: d.bill_number, party: d.vendor_name, date: d.bill_date, due: d.due_date, total: d.total_amount }; }), pays: pays };
}
// KTC invoice numbers the Hub has as fully paid (for "paid in the Hub, open in Wave")
export async function hubPaidInvoiceNumbers(db) {
  var out = {};
  // the stored status of an invoice can be behind (a payment matched only in the Hub): the live payments decide
  var pays = [];
  for (var pp = 0; pp < 20; pp++) {
    var pq = await db.from('accounting_invoice_payments').select('id, accounting_invoice_id, amount, voided, sync_status').order('id').range(pp * PAGE, pp * PAGE + PAGE - 1);
    if (pq.error) { return { error: pq.error }; }
    pays = pays.concat(pq.data || []);
    if (!pq.data || pq.data.length < PAGE) { break; }
  }
  var paidBy = livePaidCents(pays);
  for (var pg = 0; pg < 20; pg++) {
    var r = await db.from('accounting_invoices').select('id, invoice_number, payment_status, total_amount, wave_imported_paid').eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('record_status', 'active')
      .order('invoice_number').order('id').range(pg * PAGE, pg * PAGE + PAGE - 1);
    if (r.error) { return { error: r.error }; }
    withLivePaid(r.data, paidBy).forEach(function (x) { if (x.invoice_number && (x.payment_status === 'paid' || (x.amount_paid > 0 && x.balance_due === 0))) { out[String(x.invoice_number).trim()] = true; } });
    if (!r.data || r.data.length < PAGE) { break; }
  }
  return { numbers: out };
}
export async function unlinkedWavePayments(db, from, to) {
  var r = await db.from('ktc_wave_crosswalk').select('amount').eq('list', 'unlinked_payment').gte('wave_date', from).lte('wave_date', to);
  if (r.error) { return { error: r.error }; }
  var s = 0; (r.data || []).forEach(function (x) { s += Math.round(Number(x.amount || 0) * 100); });
  return { count: (r.data || []).length, amount_minor: s };
}

// KTC Internal view (Max 12 Dec 2026: "keep the same logic that we had before") — KTC's bills paid via RTM, read the way Period Stats reads
// them (src/app/api/accounting/bills/route.js, period_stats): RTM Capital's paid-through company record, the bill payments RTM made ("Paid via
// RTM": method 'rtm'; older ones matched to an RTM transfer: 'historical_reconciliation'), the date on RTM's attached proof of payment when
// there is one, the bills (KTC US, not deleted) and KTC's category names. Read-only. RTM's own bank lines are never read here.
async function viaRtmPays(db, cols) {
  var out = [];
  for (var pg = 0; pg < MAX_PAGES; pg++) {
    var r = await db.from('vendor_bill_payments').select(cols).in('method', ['rtm', 'historical_reconciliation']).order('id').range(pg * PAGE, pg * PAGE + PAGE - 1);
    if (r.error) { return { error: r.error }; }
    out = out.concat(r.data || []); if (!r.data || r.data.length < PAGE) { return { rows: out }; }
  }
  return { error: { message: 'Too many bill payments via RTM' } };
}
function chunks(list) { var out = []; for (var i = 0; i < list.length; i += 200) { out.push(list.slice(i, i + 200)); } return out; }
function uniqIds(list) { var seen = {}; var out = []; list.forEach(function (x) { if (x && !seen[x]) { seen[x] = true; out.push(x); } }); return out; }
export async function ktcBillsViaRtm(db, from, to) {
  var pr = await db.from('paid_through_parties').select('name, kind, remainder_label, active').eq('active', true);
  var parties = pr.error ? [] : (pr.data || []); // before that table exists: the built-in RTM Capital (tax-pack-reports internalParty)
  var pa = await viaRtmPays(db, 'id, bill_id, amount, paid_date, bank_transaction_id, method, voided, party_opening_id');
  if (pa.error) { pa = await viaRtmPays(db, 'id, bill_id, amount, paid_date, bank_transaction_id, method, voided'); } // before the starting-balance column
  if (pa.error) { return { error: pa.error, what: 'KTC’s bill payments via RTM' }; }
  var pays = pa.rows.filter(function (p) { return p && p.voided !== true; }); var note = null; var i, r;
  // RTM's proof of payment: a confirmed proof on an attached vendor-wire package gives the day RTM really paid (as Period Stats counts it)
  var rtmIds = pays.filter(function (p) { return p.method === 'rtm'; }).map(function (p) { return p.id; });
  if (rtmIds.length) {
    var proof = []; var proofFail = false; var parts = chunks(rtmIds);
    for (i = 0; i < parts.length && !proofFail; i++) {
      r = await db.from('wire_package_lines').select('id, package_id, bill_id, payment_id, is_open, rtm_paid_date, rtm_file_id, rtm_confirmed_at').in('payment_id', parts[i]).not('rtm_file_id', 'is', null);
      if (r.error) { proofFail = true; } else { proof = proof.concat(r.data || []); }
    }
    var pkgIds = uniqIds(proof.map(function (l) { return l.package_id; })); var attached = {}; var pkgParts = chunks(pkgIds);
    for (i = 0; i < pkgParts.length && !proofFail; i++) {
      r = await db.from('wire_packages').select('id, status').in('id', pkgParts[i]);
      if (r.error) { proofFail = true; } else { (r.data || []).forEach(function (w) { if (w.status === 'attached') { attached[w.id] = true; } }); }
    }
    if (proofFail) { note = 'RTM’s proofs of payment could not be read, so each bill paid via RTM counts on its recorded payment date.'; }
    else { pays = applyVendorWirePaymentDates(pays, proof.filter(function (l) { return attached[l.package_id]; })); }
  }
  var billById = {}; var billParts = chunks(uniqIds(pays.map(function (p) { return p.bill_id; })));
  for (i = 0; i < billParts.length; i++) {
    r = await db.from('vendor_bills').select('id, vendor_name, bill_number, bill_date, category, paid_via, release_number, total_amount, record_status, wave_business_id, deleted_at').in('id', billParts[i]);
    if (r.error) { return { error: r.error, what: 'KTC’s bills paid via RTM' }; }
    (r.data || []).forEach(function (b) { if (b && b.wave_business_id === US_WAVE_BUSINESS_ID && b.record_status !== 'deleted' && !b.deleted_at) { billById[b.id] = b; } });
  }
  // older payments matched to an RTM transfer: which company that transfer went to (party_reconciliations), as Period Stats reads it
  var payerByPayment = {}; var fundOf = {};
  var hist = pays.filter(function (p) { return p.method === 'historical_reconciliation' && p.bank_transaction_id && p.paid_date >= from && p.paid_date <= to; });
  hist.forEach(function (p) { fundOf[p.id] = p.bank_transaction_id; });
  var histParts = chunks(uniqIds(hist.map(function (p) { return p.bank_transaction_id; })));
  for (i = 0; i < histParts.length; i++) {
    r = await db.from('party_reconciliations').select('party, bank_transaction_id, payment_ids').in('bank_transaction_id', histParts[i]);
    if (r.error) { return { error: r.error, what: 'The older bill payments matched to RTM transfers' }; }
    (r.data || []).forEach(function (row) { (row.payment_ids || []).forEach(function (id) { if (fundOf[id] === row.bank_transaction_id) { payerByPayment[id] = row.party; } }); });
  }
  var cr = await db.from('expense_categories').select('key, label, kind');
  if (cr.error) { return { error: cr.error, what: 'KTC’s bill categories' }; }
  return { parties: parties, pays: pays, billById: billById, historicalPayerByPayment: payerByPayment, cats: cr.data || [], note: note };
}

// Accounting portal (12 Dec 2026) — the saved history files of one archived book (Taxes → Payroll lists the payroll reports and tax
// forms among them) and the bytes of one file. Read-only; the route checks the company, the book and the payroll switch first.
export async function historyFiles(db, book) {
  var r = await db.rpc('wave_history_files', { p_business: book });
  return rowsResponse(r);
}
export async function historyFileBytes(db, book, sha256) {
  var r = await db.rpc('wave_history_file_bytes', { p_business: book, p_sha256: sha256 });
  if (r.error) { return { error: r.error }; }
  var row = Array.isArray(r.data) ? r.data[0] : r.data;
  return { row: row || null };
}

// v55.83-AHP — RTM's own payments before 1 June 2026, as KTC's costs (Internal view + Profitability: the same lines, the same rule).
// Read-only. RTM's bank lines are read exactly as the Tax pack reads RTM (bankLines: no duplicates, no pending, hidden accounts left
// out). The endings of KTC's and RTM's own accounts come from the Hub's bank accounts, the RTM accounts known from KTC's Wave sends
// (RTM_KNOWN_MASKS) and KTC's Wave bank / card account names — never typed into the code. names: 'ktc' (KTC's Wave account names,
// the Internal view) or 'hub' (the Hub's categories, Profitability). → { pays, left } (rtm-provider-pays) | { error, what }
export async function rtmProviderPayInputs(db, names, catLabels, from, to) {
  var own = []; function addOwn(m) { m = String(m || ''); if (/^\d{3,4}$/.test(m) && own.indexOf(m) < 0) { own.push(m); } }
  var pa = await db.from('plaid_accounts').select('mask, wave_business_id').in('wave_business_id', [US_WAVE_BUSINESS_ID, RTM_COMPANY_ID]);
  if (pa.error) { return { error: pa.error, what: 'KTC’s and RTM’s bank accounts' }; }
  (pa.data || []).forEach(function (a) { if (/^\d{4}$/.test(String(a.mask || ''))) { addOwn(a.mask); } });
  Object.keys(RTM_KNOWN_MASKS).forEach(addOwn); Object.keys(KTC_OWN_MASKS).forEach(addOwn);
  var wt = await waveTotals(db, '2000-01-01', RTM_PROVIDER_PAYS_UNTIL); if (wt.error) { return { error: wt.error, what: 'KTC’s Wave accounts' }; }
  endingsOfAccountNames(wt.rows).forEach(addOwn);
  var x = await bankLines(db, 'rtm', '2000-01-01', '2026-05-31'); if (x.error) { return { error: x.error, what: 'RTM’s bank lines' }; }
  return rtmProviderPays(x.rows, { own: own, names: names, catLabels: catLabels || {}, from: from || null, to: to || null });
}
