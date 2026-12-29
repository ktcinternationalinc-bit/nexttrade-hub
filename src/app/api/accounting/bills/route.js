// v55.83-PB — VENDOR BILLS (AP) + CASH FLOW (Max, Nov 5): "add a vendors bill
// side and create a dashboard... to see how money will move in and out for a
// period of time... compare what funds coming in to pay bills".
//
// RULES:
// • Bills are US-business records (the verified Wave business), USD.
// • A bill is paid by recording a payment, ideally linked to the REAL bank
//   transaction (direction out, settled). Overpaying a bill is rejected.
// • Cash flow = settled bank reality (money that actually moved) alongside
//   open AR due (expected in) vs open bills (due out). Never guessed.
// • Permissions: bills.view to read, bills.manage to write (super admin both).
import { payrollBillScope, payrollFilteredDb, requestNamesPayroll, pnlAccess, payrollBillsNote, payrollLinesNote, payrollReasons, SPENDING_WITHHELD } from '../../../../lib/payroll-bills'; // v55.83-ZD
import { buildPaidThroughBlocks, uniquePaidThroughBankRows } from '../../../../lib/paid-through-blocks';
import { rtmProviderPayInputs } from '../../../../lib/tax-pack-server'; // v55.83-AHP — RTM's own payments before 1 June 2026
import { RTM_PROVIDER_PAYS_UNTIL } from '../../../../lib/rtm-provider-pays';
import { buildPaidComparison } from '../../../../lib/period-paid-comparison';
import { loadNextradeExpenses, NEXTRADE_KTC_PNL_FROM } from '../../../../lib/nextrade-expenses-server';
import { readManagedSalesPeriod, MANAGED_SALES_OPENING_ID } from '../../../../lib/nextrade-managed-sales';
import { NEXPAC_FEE_CENTS } from '../../../../lib/partner-fee-months';
import { applyVendorWirePaymentDates } from '../../../../lib/vendor-wire-payment-dates';
import { fundingIdentity, STARTING_BALANCE_TAX_FROM, hiddenStartingBalances, partyFundsForViewer, HIDDEN_STARTING_BALANCE_REASON } from '../../../../lib/party-funds'; // v55.83-VY — the ONE identity rule · v55.83-XO — the starting-balance tax date
import { loadPartyFunds, isMissingOpeningsTable, openingsUnavailable } from '../../../../lib/party-funds-server'; // v55.83-VY — reads the records and runs the ONE funds calculation // v55.83-SR
// v55.83-WF step C — periodAdjustments (the TX tax adjustments) is no longer used here: a transfer to RTM / NextTrade counts once, in full
import { NextResponse } from 'next/server';
import { assertPermission, userHasPermission } from '../../../../lib/server-permissions';
import { MARGIN_PERMISSION } from '../../../../lib/margin-visibility';
import { createClient } from '@supabase/supabase-js';
import { businessOfInvoice, US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { isArEligible } from '../../../../lib/ar-eligibility';
import { isInvoiceSettled, isSettleSqlMissing } from '../../../../lib/invoice-settled'; // Max 10 + 11 Dec 2026 — Settled invoices
import { isPaymentVoid } from '../../../../lib/payment-matching';
import { billOpenBalance, billStatus, cashflowSummary } from '../../../../lib/cashflow';
import { loadBillCredits } from '../../../../lib/vendor-credits-server'; // v55.83-YD
import { forecastBuckets, tagRows, BUCKETS } from '../../../../lib/aging';
import { readBillFromBase64, insertImportedBill, vendorBillType, findExactSameBill, exactDupMessage } from '../../../../lib/bill-extract-server';
import { exactSameWords } from '../../../../lib/bill-dup-scan'; // v55.83-UQ
import { importSort, autoDirection, BILL_TYPE_LABEL, BILL_DIRECTIONS } from '../../../../lib/bill-extract';
import { usualDirection } from '../../../../lib/inbound-load-entry'; // Max 24 Dec
import { autoValidatePayroll } from '../../../../lib/payroll-auto-validate-server'; // v55.83-AAD
import { inboundAutoLinkAfterValidation } from '../../../../lib/inbound-autolink-server'; // Max 5 Dec — link loads to freight lines by itself
import { saveBillLines, runPriceCheck, loadLines, loadPriceRules, loadCommissionRules, recheckOpenBills } from '../../../../lib/bill-lines-server'; // v55.83-RQ
import { isInboundTruckingBill, isInboundRateRule, findInboundReceipts, lookUpInboundLoads, inboundCheckScope, suggestInbound, readLoadFromWarehouse } from '../../../../lib/inbound-bill-check'; // inbound trucking: the warehouse check (Max 20 Dec)
import { commissionRuleFor, productInventory, spendReport, periodRange, normText, shapeLine, priceCheck as priceCheckPure, defaultDirectionFor } from '../../../../lib/bill-lines';
import { billDupVerdict } from '../../../../lib/bill-dup-server'; // v55.83-QH
import { tooLong, tooLongIn, noteRule, missingIssueNotes, composeResolution, cleanIssueNotes, missingIssueDecisions, decisionNotes, composeHowVerified, decisionRows, stampDecisions } from '../../../../lib/price-issue-notes'; // v55.83-AEF — a note for every issue · AEL — Validated / Disputed under each issue
import { scanBills, checkOne, pairKey } from '../../../../lib/bill-dup-scan'; // v55.83-SV — every bill compared with every other bill
import { audit } from '../../../../lib/audit-server'; // v55.83-QI
import { bankLineRemaining, checkBankPayment } from '../../../../lib/bill-bank-pay'; // v55.83-TH
import { addAuditSubjects, billName, bankName } from '../../../../lib/audit-subjects-server'; // v55.83-TH
import { bankPayReady, notValidatedMessage } from '../../../../lib/bill-payable'; // v55.83-AFX — Max 10 Dec: "Yes, block it" (validated bills only, from a bank line too)
import { billWireStates, wireStateWords } from '../../../../lib/bill-wire-state'; // v55.83-RZ
import { buildPaymentsReport, hideTotals } from '../../../../lib/bill-payments-report'; // v55.83-ZZ
import { loadWireVendorBalances } from '../../../../lib/wire-vendor-balances-server';
import { isRealDate } from '../../../../lib/wire-confirmation';
import { todayET } from '../../../../lib/et-time';
import { windowFloorFor } from '../../../../lib/visibility-window-server'; // v55.83-ZZ — employees see only the permitted window, in every number
import { nextradeBillIds, markNextradeBills, NEXTRADE_PAY_POINTER } from '../../../../lib/nextrade-bill-links-server'; // v55.83-XX — Nextrade bills are paid only through NextTrade
import { verifiedCaller } from '../../../../lib/verified-caller';
import { teamFeedSourceScope } from '../../../../lib/team-work-feed-server';
import { feedActivity } from '../../../../lib/work-feed-activity';
import { privateScope, dropPrivate, isPrivateRow } from '../../../../lib/private-accounts-server'; // v55.83-TP — private bank accounts // v55.83-TO (Codex P1: verified identity for money actions)
import { bankMoneyForReader } from '../../../../lib/bank-total-server'; // v55.83-AJR — the bank money behind Projected balance, each dollar once
import { autoReviewIfComplete } from '../../../../lib/bank-allocation-server'; // v55.83-QZ2 — review fix
import { maskCashflow, maskPeriodStats, maskForecast, booksOpenInvoices, maskBooksInsight, maskStatsInsight, maskCashflowInsight, maskForecastInsight, MANAGERIAL_INSIGHT } from '../../../../lib/accounting-access'; // v55.83-RE — unified accounting permissions
import { revenueScope } from '../../../../lib/revenue-visibility'; // v55.83-XK
import { pairReturnedDeposits } from '../../../../lib/returned-deposit-pairing'; // v55.83-ZO
import { createPeriodStatsReadSafety } from '../../../../lib/period-stats-read-safety';
import { billShipmentDirection, outboundRelease } from '../../../../lib/bill-shipment-details';
import { addBillShipmentDetails, loadOutboundBillReferences } from '../../../../lib/bill-shipment-details-server';
import { notesWithServiceDate, shipmentDate } from '../../../../lib/bill-shipment-evidence';
import { docBucket, docKind } from '../../../../lib/bill-doc';
import { splitReleases } from '../../../../lib/warehouse-shipping';
import { billExtra, canHaveExtra, extrasSummary, centsText, answerLine, needsFile, vendorKey } from '../../../../lib/bill-extra'; // v55.83-AJH — who paid the extra on a bill above its estimate
import { readAnswers, markExtras, addInvoiceEstimates, addOrderEstimates, releasesOf, releaseInvoices, checkAnswer, saveAnswer } from '../../../../lib/bill-extra-server';
import { checkShippingBill } from '../../../../lib/shipping-bill-check';
import { releasesOn, releaseText } from '../../../../lib/bill-releases'; // Max 27 Dec 2026 — one bill for several releases
import { loadBillOrders, addReleasesToBill, saveBillShares } from '../../../../lib/bill-releases-server';
import { loadValidationSummary, wholeValidations } from '../../../../lib/validation-summary';

// v55.83-QO (Max 15:53: "attempted to add bill from document and nothing
// happened") — the AI read of a multi-page PDF outlives Vercel's DEFAULT
// 10s function limit, which killed the request mid-read. 60s fixes it.
export const maxDuration = 60;
import { learnRule } from '../../../../lib/expense-rules-server'; // v55.83-PJ — bills remember vendor categories
import { PENDING_REFUSAL } from '../../../../lib/pending-guard'; // v55.83-XT
import { categoryForNewBill, loadBillRules, loadLinkedNameKeys, provenanceFields } from '../../../../lib/bill-rules-server'; // v55.83-WX — bill category rules first, then the vendor memory
import { countedInProfit, isDeducted } from '../../../../lib/bill-rules';
import { nameKey } from '../../../../lib/profitability';
import { wantsReduction, checkAgreedReduction, reductionLine, toCents, SQL_MISSING_AR } from '../../../../lib/bill-agreed-reduction'; // Max 7 Dec — vendor agreed to a lower amount
// v55.83-ZY — "Other services" / "Operational" need the widened checks; a refusal by the OLD check is said plainly (never saved without them)
var ZY_SQL_WORDS = 'The new choices Other services / Operational need sql/v55-83-ZY-other-services-operational.sql — run it in Supabase, then save again. Nothing was saved.';
function zyNeedsSql(err) { return !!err && /vendor_bills_bill_type_check|vendor_bills_shipment_direction_check|bill_commission_rules_default_direction_check/.test(String(err.message || '')); }

var API_BUILD_MARKER = 'v55.83-PB-bills';
var PAGE = 1000; var MAX_ROWS = 20000;

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
}
async function fetchAll(buildQ) {
  var out = []; var from = 0;
  while (out.length < MAX_ROWS) {
    var res = await buildQ().range(from, from + PAGE - 1);
    if (res.error) { throw new Error(res.error.message); }
    var rows = res.data || [];
    for (var i = 0; i < rows.length; i++) { out.push(rows[i]); }
    if (rows.length < PAGE) { break; }
    from += PAGE;
  }
  return out;
}
function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }
function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }

// v55.83-SV — pairs a person marked "not a duplicate" (kept as bill events; nothing is ever removed).
async function loadDupDismissed(db) {
  var out = {};
  try {
    var evs = await fetchAll(function () { return db.from('vendor_bill_events').select('bill_id, details').eq('kind', 'dup_dismissed'); });
    evs.forEach(function (e) { var o = e && e.details && e.details.other_id; if (o) { out[pairKey(e.bill_id, o)] = true; } });
  } catch (eDD) { /* events table missing — nothing dismissed */ }
  return out;
}

async function loadBills(db) {
  var bills;
  try {
    // v55.83-QB — paid_via: which third party (RTM Capital) pays this bill.
    // v55.83-RL — + the other reference and inbound / outbound (falls back to the RK set until the RL SQL is run)
    try {
      try { // v55.83-RP — + bill type and where the type / direction came from
        try { // v55.83-WX — + where the category came from (a person, a bill rule, the vendor memory)
          bills = await fetchAll(function () {
            return db.from('vendor_bills')
              .select('id, vendor_name, bill_number, bill_date, due_date, currency, total_amount, category, notes, record_status, created_at, attachment_path, validation_status, validated_by, validated_at, validation_notes, disputed, dispute_ticket_id, dispute_reason, paid_via, release_number, other_reference, shipment_direction, bill_type, bill_type_source, direction_source, category_source, category_rule_id, category_rule_version, wave_business_id')
              .order('due_date', { ascending: true, nullsFirst: false });
          });
        } catch (eWX) {
          bills = await fetchAll(function () {
            return db.from('vendor_bills')
              .select('id, vendor_name, bill_number, bill_date, due_date, currency, total_amount, category, notes, record_status, created_at, attachment_path, validation_status, validated_by, validated_at, validation_notes, disputed, dispute_ticket_id, dispute_reason, paid_via, release_number, other_reference, shipment_direction, bill_type, bill_type_source, direction_source')
              .order('due_date', { ascending: true, nullsFirst: false });
          });
        }
      } catch (eRP) {
        bills = await fetchAll(function () {
          return db.from('vendor_bills')
            .select('id, vendor_name, bill_number, bill_date, due_date, currency, total_amount, category, notes, record_status, created_at, attachment_path, validation_status, validated_by, validated_at, validation_notes, disputed, dispute_ticket_id, dispute_reason, paid_via, release_number, other_reference, shipment_direction')
            .order('due_date', { ascending: true, nullsFirst: false });
        });
      }
    } catch (eRL) {
      bills = await fetchAll(function () {
        return db.from('vendor_bills')
          .select('id, vendor_name, bill_number, bill_date, due_date, currency, total_amount, category, notes, record_status, created_at, attachment_path, validation_status, validated_by, validated_at, validation_notes, disputed, dispute_ticket_id, dispute_reason, paid_via, release_number')
          .order('due_date', { ascending: true, nullsFirst: false });
      });
    }
  } catch (eQB) {
    try {
      // QB column not migrated yet — everything else still works.
      bills = await fetchAll(function () {
        return db.from('vendor_bills')
          .select('id, vendor_name, bill_number, bill_date, due_date, currency, total_amount, category, notes, record_status, created_at, attachment_path, validation_status, validated_by, validated_at, validation_notes, disputed, dispute_ticket_id, dispute_reason')
          .order('due_date', { ascending: true, nullsFirst: false });
      });
    } catch (ePC2) { bills = null; }
  }
  if (!bills) {
    // v55.83-PC column not migrated yet — the list still works, just without 📎 links.
    bills = await fetchAll(function () {
      return db.from('vendor_bills')
        .select('id, vendor_name, bill_number, bill_date, due_date, currency, total_amount, category, notes, record_status, created_at')
        .order('due_date', { ascending: true, nullsFirst: false });
    });
  }
  var pays = await fetchAll(function () {
    return db.from('vendor_bill_payments')
      .select('id, bill_id, amount, paid_date, bank_transaction_id, method, voided, created_at')
      .order('paid_date', { ascending: false });
  });
  // v55.83-RY — a DELETED bill is gone from the Hub (its row + audit trail stay in the database)
  var delIds = {}; bills = (bills || []).filter(function (b) { if (b.record_status === 'deleted') { delIds[b.id] = true; return false; } return true; });
  pays = (pays || []).filter(function (p) { return !delIds[p.bill_id]; });
  // v55.83-YD — vendor credits applied to bills lower what each still owes (not a payment). Read in full; a failed read stops the
  // caller (never shown as fully owed or paid). Before the database step: no credits.
  var credits = await loadBillCredits(db, bills.map(function (b) { return b.id; }));
  if (credits.error) { throw new Error(credits.error); }
  return { bills: bills, pays: pays, credits: credits.byBill };
}
function decorate(bills, pays, credits) {
  return bills.map(function (b) {
    var cr = (credits && credits[b.id]) || 0; // v55.83-YD
    var bal = billOpenBalance(b, pays, cr);
    var st = billStatus(b, pays, cr);
    if (b.disputed === true && st !== 'VOID') { st = 'DISPUTED'; }
    return Object.assign({}, b, { paid: bal.paid, credited: bal.credited, open: bal.open, status: st });
  });
}
// v55.83-QZ2 (review fix) — see record_payment. Returns { category, reviewed } or null.
async function carryBillCategory(db, bankId, userId) {
  var tq = await db.from('bank_transactions').select('id, classification, third_party_payer, transfer_group_id, review_status, amount_abs').eq('id', bankId).maybeSingle();
  var t0 = tq && tq.data;
  if (!t0 || t0.classification || t0.third_party_payer || t0.transfer_group_id || t0.review_status === 'duplicate') { return null; }
  var pq = await db.from('vendor_bill_payments').select('bill_id, amount, voided, method').eq('bank_transaction_id', bankId);
  var live = ((pq && pq.data) || []).filter(function (p) { return p.voided !== true; });
  if (!live.length || live.some(function (p) { return p.method === 'rtm'; })) { return null; }
  var bq = await db.from('vendor_bills').select('id, category').in('id', live.map(function (p) { return p.bill_id; }));
  var cats = {}; var missing = false;
  ((bq && bq.data) || []).forEach(function (b) { if (b.category) { cats[b.category] = true; } else { missing = true; } });
  var keys = Object.keys(cats);
  if (missing || keys.length !== 1) { return null; } // mixed or blank → the person picks (or splits)
  var ck = await db.from('expense_categories').select('key').eq('key', keys[0]).limit(1);
  if (ck.error || !ck.data || !ck.data.length) { return null; }
  var up = await db.from('bank_transactions').update({ classification: keys[0], category_source: 'classification', updated_by: userId || null })
    .eq('id', bankId).is('classification', null).select('id');
  if (up.error || !up.data || !up.data.length) { return null; }
  var paid = 0; live.forEach(function (p) { paid += Number(p.amount) || 0; });
  var reviewed = false;
  if (Math.abs(r2(paid) - r2(t0.amount_abs)) <= 0.01) { reviewed = (await autoReviewIfComplete(db, [bankId], userId)).length > 0; }
  return { category: keys[0], reviewed: reviewed };
}

// v55.83-QY — paid-through companies (RTM Capital, NextTrade Industries).
// Read from paid_through_parties; if the QY SQL is not run yet, the two
// known parties are used so nothing breaks.
var PARTY_DEFAULTS = [
  { name: 'RTM Capital', kind: 'service_provider', remainder_label: 'RTM service fee (payments − covered bills)', active: true, sort: 10 },
  { name: 'NextTrade Industries', kind: 'affiliate', remainder_label: 'Advance with NextTrade — awaiting its costs (not an expense yet)', active: true, sort: 20 },
];
async function loadParties(db) {
  try {
    // v55.83-SR — provider_from: from that date the company is one line by category, broken down underneath
    var pr = await db.from('paid_through_parties').select('name, kind, remainder_label, active, sort, provider_from').eq('active', true).order('sort');
    if (pr.error) { pr = await db.from('paid_through_parties').select('name, kind, remainder_label, active, sort').eq('active', true).order('sort'); } // SR SQL not run yet → exactly as before
    if (!pr.error && pr.data && pr.data.length) { return pr.data; }
  } catch (eP) {}
  return PARTY_DEFAULTS;
}
function partyKey(x) { return String(x || '').trim().toLowerCase(); }
// Payable = active, open, and NOT disputed (Max: disputed bills are excluded
// from what-we-owe totals until the dispute resolves).
// v55.83-QB: via-RTM bills are paid by the third party, never from our bank —
// they stay OUT of what-we-owe totals, cash forecasts and shortage math.
// v55.83-RJ (wire review gaps 1–3) — the prepared wire a bill sits on (open line), or null. Fail-soft before the RH SQL.
async function openWireOf(db, billId) {
  try {
    var ol = await db.from('wire_package_lines').select('package_id').eq('bill_id', billId).eq('is_open', true).limit(1);
    if (ol.error || !ol.data || !ol.data.length) { return null; }
    var wp = await db.from('wire_packages').select('seq, status').eq('id', ol.data[0].package_id).maybeSingle();
    if (!wp || !wp.data || wp.data.status === 'cancelled') { return null; }
    return { label: 'WP-' + String(wp.data.seq || 0).padStart(4, '0'), status: wp.data.status };
  } catch (eW) { return null; }
}
function isPayable(b) { return b.record_status === 'active' && b.disputed !== true && !b.paid_via && b.open > 0.005; }

// Canonical open AR per invoice (same formula as the dashboard/Open Balances),
// US business only, live + AR-eligible.
// Each row carries settled: true for an invoice marked Settled (Max 10 + 11 Dec 2026). The cash flow and the forecast leave those
// out (no money is expected); deposit matching keeps them (a real bank line may still arrive). Before sql/v55-83-invoice-settled.sql
// is run the column is missing and the rows read exactly as before (nothing settled).
var OPEN_INV_COLS = 'id, invoice_number, release_number, invoice_date, due_date, currency, total_amount, wave_imported_paid, record_status, approval_status, wave_status, wave_invoice_id, wave_business_id, source, accounting_customer_id';
async function loadOpenUsInvoices(db) {
  var invs;
  try { invs = await fetchAll(function () { return db.from('accounting_invoices').select(OPEN_INV_COLS + ', settled_at').order('created_at', { ascending: false }); }); }
  catch (eSet) {
    if (!isSettleSqlMissing(eSet)) { throw eSet; }
    invs = await fetchAll(function () { return db.from('accounting_invoices').select(OPEN_INV_COLS).order('created_at', { ascending: false }); });
  }
  var pays = await fetchAll(function () {
    return db.from('accounting_invoice_payments')
      .select('id, accounting_invoice_id, amount, voided, sync_status');
  });
  var custs = await fetchAll(function () {
    return db.from('accounting_customers').select('id, company_name, contact_name, business_tag');
  });
  var tagById = {}; custs.forEach(function (c) { tagById[c.id] = c.business_tag || null; });
  var nameById = {}; custs.forEach(function (c) { nameById[c.id] = c.company_name || c.contact_name || ''; });
  var paidBy = {};
  pays.forEach(function (p) {
    if (isPaymentVoid(p)) { return; }
    paidBy[p.accounting_invoice_id] = (paidBy[p.accounting_invoice_id] || 0) + (Number(p.amount) || 0);
  });
  var out = [];
  invs.forEach(function (inv) {
    if (!isArEligible(inv)) { return; }
    if (businessOfInvoice(inv, tagById) !== 'US') { return; }
    if ((inv.currency || 'USD') !== 'USD') { return; }
    var open = r2((Number(inv.total_amount) || 0) - (Number(inv.wave_imported_paid) || 0) - (paidBy[inv.id] || 0));
    if (open <= 0.005) { return; }
    var totA = r2(Number(inv.total_amount) || 0);
    out.push({
      id: inv.id, invoice_number: inv.invoice_number, release_number: inv.release_number || null, customer: nameById[inv.accounting_customer_id] || '',
      invoice_date: inv.invoice_date, due_date: inv.due_date, open_balance: open,
      total: totA, paid: r2(totA - open), // PO: original + paid visible in every drill
      settled: isInvoiceSettled(inv),
    });
  });
  return out;
}

export async function POST(req) {
  var db = admin();
  var periodStatsSafety = null;
  try {
    var body = await req.json();
    var action = body.action;
    // v55.83-WQ (Codex 21 Nov, F3) — EVERY action acts only for the verified signed-in person (bearer token), never for a user_id in the request.
    var whoWQ = await verifiedCaller(req, body, createClient);
    if (whoWQ.error) { return NextResponse.json({ error: whoWQ.error }, { status: whoWQ.status || 401 }); }
    var userId = whoWQ.userId;
    const team = action === 'list' && body.feed_for ? await teamFeedSourceScope(db, userId, body.feed_for, 'bills') : null;
    if (team?.error) return NextResponse.json({ ok: false, error: team.error }, { status: team.status });
    // v55.83-ZD — payroll bills: SUPER ADMIN ONLY. Who is calling + the payroll list, read once (fails closed); for anyone else a request
    // naming a payroll bill / wire package is "not found", and every read below leaves payroll out (so every total excludes it).
    var payZD = await payrollBillScope(db, team?.scopeId || userId); if (payZD.error) { return Response.json({ ok: false, error: payZD.error }, { status: payZD.status }); }
    if (requestNamesPayroll(payZD, body)) { return Response.json({ ok: false, error: 'Not found.' }, { status: 404 }); }
    var dbFullZD = db; // the unfiltered connection — used ONLY by period_stats for the super admin and P&L users (Max 25 Nov)
    db = payrollFilteredDb(db, payZD);
    function billWork(bill, change, completed = false) {
      const task = body.work_feed?.task;
      if (task !== 'bill_flags' && task !== 'bill_validate') return undefined;
      const restricted = !!payZD.pay.ids[bill.id] || payrollReasons(bill, { catLabels: payZD.pay.catLabels }).length > 0;
      return feedActivity(body.work_feed, task, bill.id, 'Bill ' + (bill.bill_number || bill.id) + ' · ' + bill.vendor_name,
        change, completed, restricted);
    }
    // v55.83-TO (Codex QA 16 Nov, P1) — the actions that MOVE MONEY act only for the verified signed-in person (bearer token);
    // a user_id in the request that is not that person is refused.
    var MONEY_ACTIONS = { record_payment: 1, void_payment: 1, pay_bills_from_bank: 1, bank_lines_for_bills: 1 };
    // the database guards (sql/v55-83-TO-payment-guards.sql) lock the bank line and the bill and refuse any over-payment, for every
    // writer at once. Until they are installed, no bill payment is written here.
    // v55.83-WF (Max: "follow the same protocol as other wires"; Codex 21 Nov 09:05: keep ordinary Pay on company funding routed to
    // Wires → New, and give reconciliation its OWN action). Once Funds-with-company is in the database, money sent to RTM / NextTrade
    // (stamped, or recognised only from its bank text — the ONE identity rule) is never paid from here, confirmed or not:
    //   • new bills → a request to the company (two signatures);
    //   • bills the company ALREADY paid out of it → Bills → Funds with the company → Record bills already paid (before confirming).
    // The database refuses it too (hub_party_payment_route). Direct payments from our bank to a vendor are unchanged; before the step, unchanged.
    async function companyFundsBlock(line) {
      if (!line || line.direction !== 'out' || line.transfer_group_id) { return null; }
      var who = fundingIdentity({ direction: 'out', third_party_payer: line.third_party_payer, name: line.name, merchant_name: line.merchant_name });
      if (!who) { return null; }
      var on = false; try { var wfI = await db.rpc('hub_party_funds_installed'); on = !wfI.error && wfI.data === true; } catch (eWf) { on = false; }
      if (!on) { return null; }
      return NextResponse.json({ error: 'This bank line is money sent to ' + who.payer + (who.basis === 'bank_text' ? ' (recognised from its bank text)' : '') + '. It is not paid from here. New bills: Wires → New → ' + who.payer + ', pick this transfer (the same two signatures as every wire). Bills ' + who.payer + ' ALREADY paid out of it: Bills → 💰 Funds with ' + who.payer + ' → 📎 Record bills already paid' + (who.basis === 'bank_text' ? ' (mark the line as sent to ' + who.payer + ' first, in All Transactions)' : '') + '. Nothing was recorded.', blocked_by: 'company funds' }, { status: 409 });
    }
    async function guardsReady() { try { var gR0 = await db.rpc('hub_payment_guards_installed'); return !gR0.error && gR0.data === true; } catch (eG0) { return false; } }
    var GUARD_OFF = 'Paying bills is switched off until the payment safety update is installed: run sql/v55-83-TO-payment-guards.sql in Supabase (SQL Editor). It makes sure a bank line or a bill can never be paid twice, even when two people click at the same moment.';
    function guardErr(e) {
      var m0 = String((e && e.message) || '');
      if (/HUB_GUARD:/.test(m0)) { return NextResponse.json({ error: 'Not saved — ' + m0.replace(/^[\s\S]*HUB_GUARD:\s*/, '') + ' Nothing was paid. Refresh: someone may have just paid from it.' }, { status: 409 }); }
      if ((e && e.code === '23505') || /_request/.test(m0)) { return null; } // the same click arrived twice — the first one stands
      return NextResponse.json({ error: 'Not saved (' + (m0 || 'database error') + '). Nothing was paid.' }, { status: 500 });
    }
    function readFail(what, e) { return NextResponse.json({ error: 'Could not read ' + what + ' (' + ((e && e.message) || 'error') + ') — nothing was paid. Try again in a moment.' }, { status: 503 }); }
    function missingRel(e) { return /does not exist|schema cache|Could not find the table/i.test(String((e && e.message) || '')); }
    function reqIdOf(b0) { var v0 = b0 && typeof b0.request_id === 'string' ? b0.request_id.trim() : ''; return v0.length >= 8 ? v0.substring(0, 80) : null; }

    var WRITE_ACTIONS = { pay_bills_from_bank: 1, bank_lines_for_bills: 1, save_bill: 1, set_bill_category: 1, void_bill: 1, record_payment: 1, void_payment: 1, extract_bill: 1, check_bill_release: 1, add_bill_releases: 1, save_bill_shares: 1, validate_bill: 1, reopen_validation: 1, dispute_bill: 1, resolve_dispute: 1, rtm_flag: 1, advance_flag: 1, ingest_bill_file: 1, delete_bill: 1, save_lines: 1, price_check: 1, save_validation_progress: 1, price_rule_save: 1, price_rule_off: 1, commission_rule_save: 1, attach_bill_file: 1, dismiss_bill_dup: 1, inbound_check: 1, save_extra_answer: 1 }; // RQ: lines + price rules — v55.83-QB/QF/QG
    // v55.83-PW (Max, 10:56): three clear LEVELS. Writes still need
    // Bills: Manage. READS accept ANY totals-level permission — the explicit
    // "Accounting: See Money Totals" (ACCT-008), or the older Bills/AR views
    // (backward compatible: nobody loses access they had yesterday).
    // v55.83-RE (Max, Nov 8 15:12 — Unified Accounting Permissions): P1
    // "Accounting Access" is REQUIRED before any other accounting permission
    // takes effect. Reads need P1; writes need P1 + Bills: Manage; the Bills
    // list itself also needs Bills: View/Manage.
    var gate = await assertPermission(db, userId, 'accounting.view', req);
    if (!gate || gate.ok !== true) {
      return NextResponse.json({ error: 'This needs "Accounting Access" (P1) — grant it in Settings → 🏦 Banking & Accounting Access.' }, { status: gate && gate.status ? gate.status : 403 });
    }
    var READ_LIKE_LIST = { list: 1, bill_lines: 1, price_rules_list: 1, bill_reports: 1, bill_history: 1, payments_report: 1, wire_vendor_balances: 1, bill_card: 1, extras_summary: 1, missing_files: 1, bill_orders: 1 }; // v55.83-ZZ payments_report // v55.83-RQ · TH bill_history
    if (WRITE_ACTIONS[action] || READ_LIKE_LIST[action]) {
      var gate2 = await assertPermission(db, userId, 'bills.manage', req);
      if ((!gate2 || gate2.ok !== true) && !WRITE_ACTIONS[action]) { gate2 = await assertPermission(db, userId, 'bills.view', req); }
      if (!gate2 || gate2.ok !== true) {
        return NextResponse.json({ error: 'This needs the "' + (WRITE_ACTIONS[action] ? 'Bills: Manage' : 'Bills: View') + '" permission — grant it in Settings → 🏦 Banking & Accounting Access.' }, { status: gate2 && gate2.status ? gate2.status : 403 });
      }
    }
    // v55.83-RQ — a saved bill's lines (if the form sent them) + the Hub's price check
    async function linesAfterSave(billId, blIn) {
      try {
        var bb = await db.from('vendor_bills').select('*').eq('id', billId).maybeSingle();
        if (!bb.data) { return {}; }
        if (Array.isArray(blIn.lines)) {
          var sl = await saveBillLines(db, bb.data, blIn.lines, blIn._imported ? 'read_from_bill' : 'manual', userId);
          if (!sl.ok) { return { warning: 'The bill was saved, but its lines were not: ' + sl.error + (sl.sql_missing ? ' — run sql/v55-83-RQ-bill-lines-price-rules.sql.' : '') }; }
          await audit(db, userId, 'bill_lines_saved', 'vendor_bill', billId, { lines: sl.lines.length, commission_vendor: sl.commission_rule ? sl.commission_rule.vendor_match : null });
        }
        var pc = await runPriceCheck(db, billId, null, { actorId: userId, askWarehouse: true }); // Max 24 Dec: an inbound load is found on saving
        return { check: pc && pc.check ? pc.check : null, checkSaved: !!(pc?.ok && !pc.unsaved) };
      } catch (eLS) { return { warning: 'The bill was saved; the lines / price check could not run (' + ((eLS && eLS.message) || 'error') + ').' }; }
    }
    async function rulesGate() {
      var gR = await assertPermission(db, userId, 'bills.price_rules', req);
      return !!(gR && gR.ok === true);
    }

    // v55.83-QI (Max 12:33/12:35) — three visibility levels, resolved ONCE:
    //   canTotals — sees the numbers on cards (accounting.view_totals);
    //   canRows   — totals masked ••• but can open cards and see rows
    //               (accounting.view_underlying);
    //   canDates  — may move date filters beyond the defaults
    //               (accounting.change_dates). Super admin passes all.
    var visT = await assertPermission(db, userId, 'accounting.view_totals', req);
    var canTotals = !!visT.ok;
    var canRows = true; // v55.83-RE — card navigation is decided per card group, never blanket-blocked
    var visI = await assertPermission(db, userId, 'accounting.view_invoicing', req);
    var vis = { access: true, fin: canTotals, inv: !!visI.ok, ops: true }; // P1 already passed above
    // Max 9 Dec — Managerial accounting insight: invoice TOTALS (invoiced, collected, still open / expected in) on Books, Stats and the Forecast
    var visIns = await assertPermission(db, userId, MANAGERIAL_INSIGHT, req);
    vis.insight = !!(visIns && visIns.ok === true);
    var visD = await assertPermission(db, userId, 'accounting.change_dates', req);
    var canDates = !!visD.ok;
    var ROW_KEYS = { drills: 1, rows: 1, in_rows: 1, bills_due: 1, expected_in: 1 };
    function maskVis(node, inRows) {
      if (node == null) { return node; }
      if (typeof node === 'number') { return inRows ? node : null; }
      if (Array.isArray(node)) {
        if (!inRows && !canRows) { return []; } // no totals AND no underlying → no rows either
        return node.map(function (x) { return maskVis(x, inRows); });
      }
      if (typeof node === 'object') {
        var o = {}; var k;
        for (k in node) {
          if (!Object.prototype.hasOwnProperty.call(node, k)) { continue; }
          o[k] = maskVis(node[k], inRows || ROW_KEYS[k] === 1);
        }
        return o;
      }
      return node;
    }

    // v55.83-AJH — everything the "Who paid the extra?" question needs for one bill: the answers so far and the invoices of its release(s)
    // The customer's name and the invoice lines were never on the Bills screen: only for people who answer the question (Bills: Manage)
    // or may see invoices anyway. Bills: View alone gets neither.
    async function mayNameCustomer() {
      for (const key of ['bills.manage', 'accounting.view_invoicing', 'ar.view_invoice_balances']) {
        const allowed = await assertPermission(db, userId, key, req); if (allowed && allowed.ok === true) return true;
      }
      return false;
    }
    async function extraContext(bill) {
      var out = { ready: false, answers: [], customers: [], invoices: [], hidden: 0 };
      var read = await readAnswers(db, bill.id);
      out.ready = read.ready; out.answers = read.byBill[bill.id] || []; if (read.error) { out.error = read.error; }
      try {
        var floor = await windowFloorFor(db, gate.ctx);
        if (floor.error) { throw new Error(floor.error); }
        var amounts = await assertPermission(db, userId, 'ar.view_invoice_balances', req);
        if (!await mayNameCustomer()) { out.restricted = true; return out; }
        // v55.83-AMH — no release number typed on the bill: its order was found by its container, as on the order page. Not read = said, never "no invoice".
        if (!splitReleases(bill.release_number).length && await addOrderEstimates(db, [bill]) && !releasesOf(bill).length) { throw new Error('orders'); }
        Object.assign(out, await releaseInvoices(db, releasesOf(bill), { floor: floor.floor, amounts: !!(amounts && amounts.ok === true) }));
      } catch (eRI) { out.invoices_error = 'The invoices of this release could not be read.'; }
      return out;
    }
    async function personName(id) {
      if (!id) { return ''; }
      try { var pn = await db.from('users').select('name, email').eq('id', id).maybeSingle(); return (pn && pn.data && (pn.data.name || pn.data.email)) || ''; } catch (ePn) { return ''; }
    }
    // the audit line of one answer
    function auditExtra(billId, saved, withValidation) {
      if (saved.same) { return Promise.resolve(); }
      return audit(db, userId, 'bill_extra_answered', 'vendor_bill', billId, { extra: saved.row.extra_cents / 100, estimate: saved.row.estimate_cents / 100, estimate_from: saved.row.estimate_source,
        answer: answerLine(saved.row), note: saved.row.note, before: saved.before ? answerLine(saved.before) : undefined, with_validation: withValidation || undefined });
    }

    // ── one bill on one readable card (Max 24 Dec: "how can I open it up and see how it was validated? What's the message that was on it?")
    if (action === 'bill_card') {
      var bcB = await db.from('vendor_bills').select('*').eq('id', body.id).maybeSingle();
      if (bcB.error) { return NextResponse.json({ error: 'The bill could not be read. Try again.' }, { status: 503 }); }
      if (!bcB.data || bcB.data.record_status === 'deleted') { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      var bcParts = await Promise.all([extraContext(bcB.data), body.question_only === true ? null : loadValidationSummary(db, bcB.data.id), body.question_only === true ? null : loadLines(db, bcB.data.id), body.question_only === true ? '' : personName(bcB.data.created_by)]);
      return NextResponse.json({ ok: true, extra: bcParts[0], validation: bcParts[1], lines: bcParts[2] && !bcParts[2].error ? bcParts[2].lines : null, entered_by: bcParts[3], entered_at: bcB.data.created_at || null });
    }
    if (action === 'save_extra_answer') {
      var seB = await db.from('vendor_bills').select('*').eq('id', body.id).maybeSingle();
      if (seB.error) { return NextResponse.json({ error: 'The bill could not be read. Nothing was saved.' }, { status: 503 }); }
      if (!seB.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (seB.data.record_status !== 'active') { return NextResponse.json({ error: 'This bill is void.' }, { status: 409 }); }
      if (await addInvoiceEstimates(db, [seB.data])) { return NextResponse.json({ error: 'The price on the invoice could not be read. Nothing was saved. Try again.' }, { status: 503 }); }
      var seX = billExtra(seB.data);
      if (!seX) { return NextResponse.json({ error: 'This bill is not above its estimate any more. Reload the page.' }, { status: 409 }); }
      if (Number(body.extra_cents) !== seX.extraCents) { return NextResponse.json({ error: 'The bill or its estimate changed: the extra is now ' + centsText(seX.extraCents) + '. Reload the page, then answer.' }, { status: 409 }); }
      var seS = await saveAnswer(db, seB.data, body.extra_answer, { id: userId, name: await personName(userId) });
      if (seS.error) { return NextResponse.json({ error: seS.error }, { status: seS.status || 400 }); }
      await auditExtra(seB.data.id, seS);
      return NextResponse.json({ ok: true, answer: seS.row, same: seS.same === true });
    }
    // the work feed's small question: the trucking / shipping bills one person entered that still have no file (a few columns, never the whole list)
    if (action === 'missing_files') {
      var mfR = await db.from('vendor_bills').select('id, vendor_name, bill_number, bill_date, created_at, created_by, total_amount, bill_type, record_status, attachment_path')
        .eq('record_status', 'active').in('bill_type', ['shipping', 'trucking']).eq('created_by', String(body.for_user || userId)).is('attachment_path', null).order('created_at').limit(500);
      if (mfR.error) { return NextResponse.json({ error: 'The bills with no file could not be read.' }, { status: 503 }); }
      return NextResponse.json({ ok: true, bills: (mfR.data || []).filter(needsFile) });
    }
    // information only: what the extras of the bills dated in a period came to, and who paid them. No profit figure uses it.
    if (action === 'extras_summary') {
      if (!canTotals) { return NextResponse.json({ error: 'Totals need See Money Totals.' }, { status: 403 }); }
      var xsF = await windowFloorFor(db, gate.ctx);
      if (xsF.error) { return NextResponse.json({ error: xsF.error }, { status: 503 }); }
      var xsFrom = isDate(body.from) ? body.from : null; var xsTo = isDate(body.to) ? body.to : null;
      if (xsF.floor && (!xsFrom || xsFrom < xsF.floor)) { xsFrom = xsF.floor; }
      var xsR = await readAnswers(db);
      if (!xsR.ready) { return NextResponse.json({ ok: true, ready: false, error: xsR.error || undefined }); }
      var xsBills = await fetchAll(function () {
        return db.from('vendor_bills').select('id, record_status, validation_status, bill_type, shipment_direction, currency, total_amount, bill_date, created_at, release_number, price_check')
          .eq('record_status', 'active').eq('validation_status', 'validated').eq('shipment_direction', 'outbound').in('bill_type', ['shipping', 'trucking']);
      });
      var xsWarn = await addInvoiceEstimates(db, xsBills);
      if (xsWarn) { return NextResponse.json({ ok: true, ready: false, error: xsWarn }); }
      return NextResponse.json({ ok: true, ready: true, from: xsFrom, to: xsTo, summary: extrasSummary(markExtras(xsBills, xsR), xsFrom, xsTo) });
    }

    // ── list: bills with status + payments
    if (action === 'list') {
      var L = await loadBills(db); var enrichWarn = []; // v55.83-WT
      var rows = decorate(L.bills, L.pays, L.credits);
      var nextradeLinks = await markNextradeBills(db, rows);
      rows.forEach(function (b) { var okNtB = nextradeLinks.ok && !b.nextrade_bill; b.bank_payment_eligible = okNtB && bankPayReady(b); b.bank_payment_needs_validation = okNtB && !bankPayReady(b); }); // AFX — Max 10 Dec: validated bills only
      if (!nextradeLinks.ok) { enrichWarn.push('Bank payment selection is unavailable while Nextrade bill links cannot be checked.'); }
      // v55.83-ZD — the super admin sees WHY each payroll bill is payroll; the screen puts them all in one "Payroll" group
      if (payZD.isSuper === true) { rows.forEach(function (b) { var why = payZD.pay.ids[b.id]; if (why && why.length) { b.payroll_reasons = why; } }); }
      var totals = { open: 0, overdue: 0, open_count: 0, payroll_note: payrollBillsNote(payZD) }; // ZD — fixed words for every non-super-admin
      var today = new Date().toISOString().substring(0, 10);
      rows.forEach(function (b) {
        if (!isPayable(b)) { return; }
        totals.open = r2(totals.open + b.open); totals.open_count++;
        if (b.due_date && b.due_date < today) { totals.overdue = r2(totals.overdue + b.open); }
      });
      // v55.83-RQ — the price check on each bill (nothing breaks before the RQ SQL is run)
      try {
        var pcR = await fetchAll(function () { return db.from('vendor_bills').select('id, price_check_status, price_check, price_resolved_note, price_resolved_by, price_resolved_at'); });
        try { var drR = await fetchAll(function () { return db.from('vendor_bills').select('id, validation_draft').not('validation_draft', 'is', null); }); var drBy = {}; drR.forEach(function (x) { drBy[x.id] = x.validation_draft; }); rows.forEach(function (b) { if (drBy[b.id]) { b.validation_draft = drBy[b.id]; } }); } catch (eDR) { /* RU SQL not run */ }
        var pcBy = {}; pcR.forEach(function (x) { pcBy[x.id] = x; });
        rows.forEach(function (b) { var x = pcBy[b.id]; if (x) { b.price_check_status = x.price_check_status; b.price_check = x.price_check; b.price_resolved_note = x.price_resolved_note; b.price_resolved_by = x.price_resolved_by; b.price_resolved_at = x.price_resolved_at; } });
      } catch (ePC) { /* RQ SQL not run yet */ }
      // v55.83-AJH — the extra above the estimate and who paid it; and who entered a bill that still has no file (the work feed asks them for it)
      var xEst = await addInvoiceEstimates(db, rows); if (xEst) { enrichWarn.push(xEst); }
      var xAns = await readAnswers(db); markExtras(rows, xAns);
      if (xAns.error) { enrichWarn.push(xAns.error); }
      if (rows.some(needsFile)) {
        try {
          var cbR = await fetchAll(function () { return db.from('vendor_bills').select('id, created_by').in('bill_type', ['shipping', 'trucking']); });
          var cbBy = {}; cbR.forEach(function (x) { cbBy[x.id] = x.created_by; });
          rows.forEach(function (b) { if (needsFile(b)) { b.created_by = cbBy[b.id] || null; } });
        } catch (eCB) { enrichWarn.push('who entered the bills with no file could not be loaded'); }
      }
      try { var ddCR = await loadCommissionRules(db); rows.forEach(function (b) { var dd = usualDirection(defaultDirectionFor(ddCR, b.vendor_name), b.release_number); if (dd) { b.default_direction = dd; } }); } catch (eDD) { /* RW */ }
      try { var sgPR = await loadPriceRules(db); rows.forEach(function (b) { var sg = !b.default_direction && suggestInbound(sgPR, b); if (sg) { b.suggested_direction = sg; } }); } catch (eSG) { /* a suggestion only */ } // Max 24 Dec: an inbound trucker's bill
      // v55.83-RZ — each bill's wire step: OPEN (on a wire being signed) → READY (both signatures) → SENT → PAID once the bank line is matched
      try {
        var wlRows = await fetchAll(function () { return db.from('wire_package_lines').select('*').eq('is_open', true); }); // v55.83-SB (bug review 7) — paged
        var wpIds = []; wlRows.forEach(function (l) { if (wpIds.indexOf(l.package_id) < 0) { wpIds.push(l.package_id); } });
        if (wpIds.length) {
          var wpR = await db.from('wire_packages').select('*').in('id', wpIds);
          var allWL = await db.from('wire_package_lines').select('*').in('package_id', wpIds);
          var billById = {}; rows.forEach(function (b) { billById[b.id] = b; });
          var wsBy = billWireStates((wpR && wpR.data) || [], (allWL && allWL.data) || [], billById);
          rows.forEach(function (b) { var ws = wsBy[b.id]; if (ws) { b.wire_state = ws; b.wire_state_words = wireStateWords(ws, b.open); } });
        }
      } catch (eWS) { enrichWarn.push('which bills are on a wire being prepared / sent could not be loaded (' + ((eWS && eWS.message) || 'error') + ')'); } // v55.83-WT (Codex 21 Nov) — said, never silent
      // v55.83-SU — link from a bill to the wire / request that paid it (a bill paid in parts can have several)
      try {
        var paidWL = await fetchAll(function () { return db.from('wire_package_lines').select('bill_id, package_id, amount, payment_id, is_open').eq('is_open', false); });
        paidWL = paidWL.filter(function (l) { return !!l.payment_id; });
        var pwIds = []; paidWL.forEach(function (l) { if (pwIds.indexOf(l.package_id) < 0) { pwIds.push(l.package_id); } });
        var pwBy = {};
        for (var pwi = 0; pwi < pwIds.length; pwi += 200) {
          var pwq = await db.from('wire_packages').select('id, seq, status, payee_name, funding_txn_id').in('id', pwIds.slice(pwi, pwi + 200));
          if (pwq.error) { break; }
          (pwq.data || []).forEach(function (w) { pwBy[w.id] = w; });
        }
        var byBillW = {};
        paidWL.forEach(function (l) { var w = pwBy[l.package_id]; if (!w || w.status !== 'attached') { return; }
          (byBillW[l.bill_id] = byBillW[l.bill_id] || []).push({ kind: 'package', id: w.id, label: 'WP-' + String(w.seq || 0).padStart(4, '0'), status: w.status, payee: w.payee_name, request: !!w.funding_txn_id, amount: r2(l.amount), payment_id: l.payment_id }); }); // v55.83-WT — payment_id: which payment this wire carried (the statement check names the wire of each payment)
        rows.forEach(function (b) { if (byBillW[b.id]) { b.paid_by_wires = byBillW[b.id]; } });
      } catch (ePW) { enrichWarn.push('which wire paid each bill could not be loaded (' + ((ePW && ePW.message) || 'error') + ')'); } // v55.83-WT
      // v55.83-SV — compare every live bill with every other one, on every load (never only at entry).
      var dupCount = 0;
      if (!body.feed_for) {
        try { await addBillShipmentDetails(db, fetchAll, rows); }
        catch (error) { console.warn('Bills shipment lookup failed:', error.message); }
      }
      try {
        var dupScan = scanBills(rows, await loadDupDismissed(db));
        rows.forEach(function (b) { var df = dupScan.byId[b.id]; if (df) { b.dup_flag = df; dupCount++; } });
      } catch (eDS) { /* a scan problem never blocks the list */ }
      return NextResponse.json({ ok: true, marker: API_BUILD_MARKER, bills: rows, payments: L.pays, totals: totals, extras_ready: xAns.ready, dup_flagged: dupCount, enrich_warnings: enrichWarn }); // v55.83-WT — the statement check says when the wire details are incomplete
    }

    // ── one bill for several releases (Max, 27 Dec 2026). bill_orders reads: the orders on the bill, the ones on the same booking or
    // container, the estimates, the lines and the typed shares. body.bill = the bill as it stands on the screen, saved or not.
    if (action === 'bill_orders') {
      const typed = body.bill && typeof body.bill === 'object' ? body.bill : null;
      const id = body.id || typed?.id || null;
      const found = id ? await db.from('vendor_bills').select('*').eq('id', id).maybeSingle() : { data: {} };
      if (found.error) return NextResponse.json({ error: 'The bill could not be read. Try again.' }, { status: 503 });
      if (!found.data || found.data.record_status === 'deleted') return NextResponse.json({ error: 'Bill not found.' }, { status: 404 });
      const bill = { ...found.data };
      for (const key of ['vendor_name', 'bill_number', 'bill_date', 'total_amount', 'bill_type', 'shipment_direction', 'release_number', 'other_reference', 'notes']) {
        if (typed && Object.prototype.hasOwnProperty.call(typed, key)) bill[key] = typeof typed[key] === 'string' ? typed[key].slice(0, 2000) : typed[key];
      }
      try {
        const lines = id ? await loadLines(db, id) : { lines: null };
        const orders = await loadBillOrders(db, bill);
        if (!await mayNameCustomer()) for (const order of [...orders.orders, ...orders.proposals]) order.customer = null;
        return NextResponse.json({ ok: true, ...orders, lines: lines.error ? null : lines.lines });
      } catch (error) {
        console.error('Orders of a bill failed:', error);
        return NextResponse.json({ error: 'The Warehouse orders could not be read. Try again in a moment.' }, { status: 503 });
      }
    }
    if (action === 'add_bill_releases' || action === 'save_bill_shares') {
      const found = await db.from('vendor_bills').select('*').eq('id', body.id).maybeSingle();
      if (found.error) return NextResponse.json({ error: 'The bill could not be read. Nothing was saved.' }, { status: 503 });
      if (!found.data || found.data.record_status === 'deleted') return NextResponse.json({ error: 'Bill not found.' }, { status: 404 });
      const bill = found.data;
      if (action === 'save_bill_shares') {
        const saved = await saveBillShares(db, bill, { shares: body.shares, reset: body.reset === true }, userId);
        if (saved.error) return NextResponse.json({ error: saved.error }, { status: saved.status });
        await audit(db, userId, 'bill_release_shares', 'vendor_bill', bill.id, saved.details, billWork(bill, 'Shared a bill between its releases'));
        return NextResponse.json({ ok: true, saved: saved.details.shares ? saved.details : null });
      }
      const wire = await openWireOf(db, bill.id);
      if (wire && wire.status === 'sent') return NextResponse.json({ error: 'This bill is on wire ' + wire.label + ', which was already sent. It cannot change.' }, { status: 409 });
      const added = await addReleasesToBill(db, bill, { releases: body.releases, expected: body.expected });
      if (added.error) return NextResponse.json({ error: added.error }, { status: added.status });
      await audit(db, userId, 'bill_release_set', 'vendor_bill', bill.id, { from: added.from, to: added.to }, billWork({ ...bill, release_number: added.to }, 'Added a release to a bill'));
      // the bill is compared again at once, with all its orders: the old question ("more than the estimate") must not stay on it
      const check = await runPriceCheck(db, bill.id, null, { actorId: userId, askWarehouse: true });
      return NextResponse.json({ ok: true, release_number: added.to, price_check: check.ok ? check.check : null, resolution_cleared: check.resolution_cleared === true });
    }

    if (action === 'check_bill_release') {
      const result = await db.from('vendor_bills').select('id, bill_number, release_number, shipment_direction, other_reference, attachment_path')
        .eq('id', body.bill_id).eq('record_status', 'active').maybeSingle();
      if (result.error) return NextResponse.json({ error: 'Could not load the bill.' }, { status: 503 });
      const bill = result.data;
      if (!bill || billShipmentDirection(bill) !== 'outbound' || !bill.attachment_path) {
        return NextResponse.json({ error: 'No attached invoice was found for this outbound bill.' }, { status: 404 });
      }
      const existing = outboundRelease(bill);
      if (existing) return NextResponse.json({ ok: true, release: existing });

      const kind = docKind(bill.attachment_path);
      if (kind !== 'pdf' && kind !== 'image') return NextResponse.json({ error: 'Use a PDF or an image of the invoice.' }, { status: 415 });
      // Read storage with the caller's access, just like the invoice viewer.
      const storage = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
        global: { headers: { Authorization: req.headers.get('authorization') } }, auth: { persistSession: false },
      }).storage;
      const file = await storage.from(docBucket(bill.attachment_path)).download(bill.attachment_path);
      if (file.error || !file.data) return NextResponse.json({ error: 'The invoice could not be opened.' }, { status: 404 });
      if (file.data.size > 10 * 1024 * 1024) return NextResponse.json({ error: 'The invoice is over the reader’s 10 MB limit.' }, { status: 413 });

      const imageTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
      const extension = bill.attachment_path.split('?')[0].split('.').pop().toLowerCase();
      const mediaType = kind === 'pdf' ? 'application/pdf' : imageTypes[extension];
      const read = await readBillFromBase64(Buffer.from(await file.data.arrayBuffer()).toString('base64'), mediaType, { billPagesOnly: true });
      if (read.error) return NextResponse.json({ error: read.error }, { status: read.status || 502 });
      const billKey = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (read.needs_review || (billKey(bill.bill_number) && billKey(read.draft.bill_number) !== billKey(bill.bill_number))) {
        return NextResponse.json({ error: 'The reader could not verify the invoice pages or bill number. Open the invoice to check the release.' }, { status: 422 });
      }
      const extracted = { ...bill, release_number: read.draft.release_number, other_reference: read.draft.other_reference || bill.other_reference };
      let release = outboundRelease(extracted);
      if (read.pages?.release_from_attached && release) release.source = 'Attached document';
      if (!release && extracted.other_reference) release = outboundRelease(extracted, await loadOutboundBillReferences(db, fetchAll));
      if (release) return NextResponse.json({ ok: true, release });
      // the booking or container of this invoice stands on more than one order: they are proposed together, a person picks
      const several = (await loadBillOrders(db, { ...extracted, bill_type: read.draft.bill_type })).proposals.filter(order => order.printed);
      return NextResponse.json({ ok: true, release: null, several: several.map(order => order.raw), reference: extracted.other_reference || null });
    }

    if (action === 'wire_vendor_balances') {
      if (!canTotals) return NextResponse.json({ error: 'Vendor totals require See Money Totals.' }, { status: 403 });
      const rtmOnly = body.rtm_only === true;
      const allowed = async key => (await assertPermission(db, userId, key, req)).ok === true;
      const canSeeRtm = await allowed('company.rtm.view') || await allowed('company.rtm.manage');
      const canSeeWires = rtmOnly ? canSeeRtm : await allowed('accounting.clickbooks.access') &&
        (await allowed('wires.view') || await allowed('wires.prepare') || await allowed('wires.signoff') || await allowed('wires.send'));
      if (!canSeeWires) return NextResponse.json({ error: 'Access to this Wires section is required.' }, { status: 403 });
      const today = todayET();
      const asOf = body.as_of || today;
      const since = body.since || null;
      if (!isRealDate(asOf) || asOf > today || (since && (!isRealDate(since) || since > asOf))) {
        return NextResponse.json({ error: 'Choose a valid date range ending today or earlier.' }, { status: 400 });
      }
      const { floor, error } = await windowFloorFor(db, gate.ctx);
      if (error) return NextResponse.json({ error }, { status: 503 });
      if (floor && asOf < floor) return NextResponse.json({ error: 'The end date is outside your accounting history window.' }, { status: 400 });
      const effectiveSince = floor && (!since || since < floor) ? floor : since;
      const groups = await loadWireVendorBalances(db, userId, { asOf, since: effectiveSince, floor, rtmOnly, canSeeRtm });
      return NextResponse.json({ ok: true, groups, asOf, since: effectiveSince, floor });
    }
    // ── payments_report (v55.83-ZZ, Max 27 Nov): live bill payments with their bank line, the wire that paid them and its bank
    // confirmation (SWIFT proof); by vendor / month / custom dates. READ-ONLY. The same payroll-scoped bills as the list; the history
    // window floor (never a payment before it); a voided payment only when asked, never counted; totals masked without view_totals.
    if (action === 'payments_report') {
      var winP = await windowFloorFor(db, (gate && gate.ctx) || null);
      if (winP.error) { return NextResponse.json({ error: winP.error }, { status: 503 }); }
      var LP = await loadBills(db);
      function idsOf(list, k) { var o = []; list.forEach(function (x) { var v = x[k]; if (v && o.indexOf(v) < 0) { o.push(v); } }); return o; }
      async function byIds(table, cols, ids, col) { var out = []; for (var q = 0; q < ids.length; q += 200) { var rq = await db.from(table).select(cols).in(col || 'id', ids.slice(q, q + 200)); if (rq.error) { throw new Error(table + ': ' + rq.error.message); } out = out.concat(rq.data || []); } return out; }
      var bankP = await byIds('bank_transactions', 'id, date, posted_date, amount, amount_abs, name, merchant_name, wave_account_name, account_subtype', idsOf(LP.pays, 'bank_transaction_id'));
      var wlP = await fetchAll(function () { return db.from('wire_package_lines').select('package_id, payment_id, is_open, bill_id').not('payment_id', 'is', null); });
      var wIdsP = idsOf(wlP, 'package_id');
      var wiresP = await byIds('wire_packages', 'id, seq, status, sent_date, bank_reference, payee_name', wIdsP);
      var filesP = await byIds('wire_package_files', 'id, package_id, kind, file_name, path, uploaded_at', wIdsP, 'package_id');
      var repP = buildPaymentsReport({ pays: LP.pays, bills: LP.bills, wireLines: wlP, wires: wiresP, wireFiles: filesP, bankLines: bankP, floor: winP.floor || null,
        from: body.date_from || null, to: body.date_to || null, vendor: body.vendor || null, showVoided: body.show_voided === true, isVoid: isPaymentVoid });
      if (!canTotals) { hideTotals(repP); } // Codex 13:52 ZZ-02: no totals anywhere (screen, CSV, vendor page) without See Money Totals
      return NextResponse.json({ ok: true, marker: API_BUILD_MARKER, report: repP, can_totals: canTotals, vendors: idsOf(LP.bills.filter(function (b) { return b.record_status === 'active'; }), 'vendor_name').sort() });
    }

    if (action === 'set_bill_category') {
      const { id, category, expected_category: before } = body;
      const error = (message, status) => NextResponse.json({ ok: false, error: message }, { status });
      if (!id || ![category, before].every(key => key === null || typeof key === 'string' && /^[a-z0-9_-]{1,80}$/i.test(key))) {
        return error('Pick a bill and a valid category.', 400);
      }
      const window = await windowFloorFor(db, gate.ctx);
      if (window.error) return error(window.error, 503);
      const bill = await db.from('vendor_bills').select('id,bill_date,category,record_status,currency,wave_business_id,bill_type,release_number,updated_at').eq('id', id).maybeSingle();
      if (bill.error) return error('Could not read the bill. Try again.', 503);
      const current = bill.data;
      if (!current || current.wave_business_id !== US_WAVE_BUSINESS_ID || current.currency !== 'USD' || window.floor && current.bill_date < window.floor) return error('Bill not found.', 404);
      if (current.record_status !== 'active') return error('This bill is no longer active.', 409);
      if ((current.category || null) !== before) return error('The bill’s category changed. Refresh the report and try again.', 409);
      if (before === category) return NextResponse.json({ ok: true, category });
      const linked = await nextradeBillIds(db, [id]);
      if (!linked.ok) return error('Could not verify the bill’s NextTrade link. Try again.', 503);
      if (linked.ids[id]) return error('Change the category on the linked NextTrade expense row.', 409);
      const wire = await openWireOf(db, id);
      if (wire?.status === 'sent') return error('This bill is on a sent wire. Attach the wire to its bank line before editing the bill.', 409);
      if (category) {
        const picked = await db.from('expense_categories').select('key,label,kind,active').eq('key', category).maybeSingle();
        if (picked.error) return error('Could not verify the category. Try again.', 503);
        if (!picked.data || picked.data.active === false || category === 'needs_clarification' || !['expense', 'cogs', 'other_expense'].includes(picked.data.kind || 'expense')) {
          return error('Pick an active expense category.', 400);
        }
        if (isDeducted(picked.data)) {
          const [lines, names] = await Promise.all([loadLines(db, id), loadLinkedNameKeys(db)]);
          if (lines.error) return error('Could not verify the bill’s shipment costs. Try again.', 503);
          const reason = countedInProfit(current, lines.lines, names, nameKey);
          if (reason) return error('This category would deduct the cost twice because ' + reason + '.', 409);
        }
      }
      const ruleStorage = await loadBillRules(db);
      if (ruleStorage.error) return error('Could not read the bill category rules. Try again.', 503);
      const provenance = provenanceFields({ source: category ? 'manual' : null }, ruleStorage.ready);
      let update = db.from('vendor_bills').update({ category, updated_at: new Date().toISOString(), ...provenance }).eq('id', id).eq('record_status', 'active');
      update = current.updated_at ? update.eq('updated_at', current.updated_at) : update.is('updated_at', null);
      const saved = await update.select('id').maybeSingle();
      if (saved.error) return error('Could not save the bill category. Try again.', 503);
      if (!saved.data) return error('This bill changed. Refresh the report and try again.', 409);
      await audit(db, userId, 'bill_updated', 'vendor_bill', id, { category, previous_category: before, source: 'Profitability drill-down' });
      return NextResponse.json({ ok: true, category });
    }

    // ── save_bill: create or update (active bills only)
    if (action === 'save_bill') {
      var bl = body.bill || {};
      var vendor = String(bl.vendor_name || '').trim();
      var amt = r2(bl.total_amount);
      if (!vendor) { return NextResponse.json({ error: 'Vendor name is required.' }, { status: 400 }); }
      if (!(amt > 0)) { return NextResponse.json({ error: 'Amount must be above zero.' }, { status: 400 }); }
      if (!isDate(bl.bill_date)) { return NextResponse.json({ error: 'Bill date is required (YYYY-MM-DD).' }, { status: 400 }); }
      // v55.83-RL (Max, Nov 9 12:20: "Billing is always necessary and date is always necessary")
      if (!String(bl.bill_number || '').trim()) { return NextResponse.json({ error: 'The bill # is required.' }, { status: 400 }); }
      if (bl.due_date && !isDate(bl.due_date)) { return NextResponse.json({ error: 'Due date must be YYYY-MM-DD.' }, { status: 400 }); }
      var fields = {
        vendor_name: vendor, bill_number: String(bl.bill_number || '').trim() || null,
        bill_date: bl.bill_date, due_date: bl.due_date || null,
        total_amount: amt, category: String(bl.category || '').trim() || null,
        notes: String(bl.notes || '').trim() || null,
        wave_business_id: US_WAVE_BUSINESS_ID, currency: 'USD', updated_at: new Date().toISOString(),
      };
      // v55.83-RG (Max, Nov 8 15:32: "they all belong to a release number") — the
      // bill's release number, its own field (the wire audit checks it).
      if (Object.prototype.hasOwnProperty.call(bl, 'release_number')) {
        var relIn = releaseText(bl.release_number); // several releases may stand on one bill; a list is never cut
        if (relIn.error) { return NextResponse.json({ error: relIn.error }, { status: 400 }); }
        fields.release_number = relIn.value;
      }
      // v55.83-RL (Max 12:18–12:20) — another reference (BOL / PO / container…) and the INBOUND / OUTBOUND tick:
      // outbound needs the release #, inbound needs the reference (the wire check enforces it)
      if (Object.prototype.hasOwnProperty.call(bl, 'other_reference')) { fields.other_reference = String(bl.other_reference || '').trim().toUpperCase().substring(0, 60) || null; }
      // v55.83-RP (Max, Nov 9 21:04) — the TYPE of bill; a release # with no direction picked = OUTBOUND
      if (Object.prototype.hasOwnProperty.call(bl, 'bill_type')) {
        var btB = String(bl.bill_type || '').toLowerCase();
        if (btB && !BILL_TYPE_LABEL[btB]) { return NextResponse.json({ error: 'Pick the bill type: trucking, shipping, bonded / brokerage, supplier or other services.' }, { status: 400 }); }
        fields.bill_type = btB || null;
        if (Object.prototype.hasOwnProperty.call(bl, 'bill_type_source')) { fields.bill_type_source = btB ? (bl.bill_type_source === 'read_from_bill' || bl.bill_type_source === 'vendor_history' ? bl.bill_type_source : 'manual') : null; }
      }
      // Max 24 Dec 2026: a warehouse load number in "Release #" is not a sale release, so it never makes the bill Outbound by itself. A
      // browser tab opened before this version still sends that guess: it is dropped (a bill on file keeps the direction it has).
      if (String(bl.shipment_direction || '').toLowerCase() === 'outbound' && bl.direction_source === 'release_number' && fields.release_number && !autoDirection(fields.release_number)) {
        bl = Object.assign({}, bl); delete bl.direction_source;
        if (bl.id) { delete bl.shipment_direction; } else { bl.shipment_direction = ''; }
      }
      if (autoDirection(fields.release_number) && !String(bl.shipment_direction || '').trim() && !bl.id) { bl.shipment_direction = 'outbound'; fields.direction_source = 'release_number'; }
      else if (!String(bl.shipment_direction || '').trim() && !bl.id) { var ddN = usualDirection(defaultDirectionFor(await loadCommissionRules(db), vendor), fields.release_number); if (ddN) { bl.shipment_direction = ddN; bl.direction_source = 'vendor_default'; } } // RW — e.g. NexPac → inbound
      if (Object.prototype.hasOwnProperty.call(bl, 'shipment_direction')) {
        var dirB = String(bl.shipment_direction || '').toLowerCase();
        if (dirB && BILL_DIRECTIONS.indexOf(dirB) < 0) { return NextResponse.json({ error: 'Pick what the bill is for: inbound, outbound or operational.' }, { status: 400 }); }
        fields.shipment_direction = dirB || null;
        if (dirB === 'outbound' && bl.direction_source === 'release_number' && fields.release_number) { fields.direction_source = 'release_number'; } // RP — imported: release # on the bill
        else if (bl.direction_source === 'manual') { fields.direction_source = dirB ? 'manual' : null; }
        else if (bl.direction_source === 'vendor_default' && dirB) { fields.direction_source = 'vendor_default'; } // RW
        // v55.83-ZY — OPERATIONAL = not for a shipment: no release # and no reference needed, and it never carries a release #
        if (dirB === 'operational' && (fields.release_number || String(bl.release_number || '').trim())) { return NextResponse.json({ error: 'An OPERATIONAL bill is not for a shipment — remove the release # or pick Outbound.' }, { status: 400 }); }
        if (dirB === 'outbound' && !fields.release_number && !String(bl.release_number || '').trim()) { return NextResponse.json({ error: 'An OUTBOUND bill needs its release #.' }, { status: 400 }); }
        if (dirB === 'inbound' && !fields.other_reference && bl.direction_source !== 'vendor_default') { return NextResponse.json({ error: 'An INBOUND bill needs its reference (BOL / PO / container…).' }, { status: 400 }); } // RW — a pre-picked default never blocks saving (the wire check still asks for the reference)
      }
      // v55.83-PC — the scanned/imported file's storage path travels with the bill.
      if (String(bl.attachment_path || '').trim()) { fields.attachment_path = String(bl.attachment_path).trim().substring(0, 300); }
      // v55.83-QB — "Paid via RTM Capital": a third party pays this bill, so it
      // stays OUT of what-we-owe and cash forecasts; it is covered from the RTM
      // payment (All Transactions → 🏢 RTM), never paid from our bank directly.
      if (Object.prototype.hasOwnProperty.call(bl, 'paid_via')) {
        fields.paid_via = String(bl.paid_via || '').trim().substring(0, 60) || null;
        if (fields.paid_via) { // v55.83-QY — only a registered paid-through company
          var partiesS = await loadParties(db); var hitS = null;
          partiesS.forEach(function (ps) { if (partyKey(ps.name) === partyKey(fields.paid_via)) { hitS = ps.name; } });
          if (!hitS) { return NextResponse.json({ error: 'Unknown "paid via" company "' + fields.paid_via + '".' }, { status: 400 }); }
          fields.paid_via = hitS;
        }
      }
      // v55.83-SV — a bill typed in by hand, edited or copied is checked against every bill on file BEFORE it is saved.
      // A new bill that looks like a certain duplicate (or a second trucking bill for one release) is not saved until
      // the person confirms. An edit is never blocked — it carries the warning back instead.
      var dupSave = { level: null, reasons: [], others: [] };
      if (Object.prototype.hasOwnProperty.call(bl, 'service_date')) {
        var serviceDate = shipmentDate(bl.service_date);
        if (bl.service_date && !serviceDate) return NextResponse.json({ error: 'Enter a valid date of service.' }, { status: 400 });
        fields.notes = notesWithServiceDate(fields.notes, serviceDate) || null;
      }
      try {
        var dupAll = await loadBills(db);
        var candidate = { id: bl.id || null, vendor_name: vendor, bill_number: fields.bill_number, bill_date: fields.bill_date, total_amount: amt, notes: fields.notes,
          release_number: Object.prototype.hasOwnProperty.call(fields, 'release_number') ? fields.release_number : bl.release_number,
          other_reference: Object.prototype.hasOwnProperty.call(fields, 'other_reference') ? fields.other_reference : bl.other_reference,
          shipment_direction: fields.shipment_direction || bl.shipment_direction,
          bill_type: Object.prototype.hasOwnProperty.call(fields, 'bill_type') ? fields.bill_type : bl.bill_type };
        if (candidate.release_number || candidate.other_reference || candidate.shipment_direction) {
          try { await addBillShipmentDetails(db, fetchAll, [...dupAll.bills.filter(b => b.id !== candidate.id), candidate], process.env, { includeReceipts: false }); }
          catch (error) { console.warn('Bill shipment lookup failed:', error.message); }
        }
        dupSave = checkOne(candidate, dupAll.bills, await loadDupDismissed(db));
      } catch (eDC) { /* a check problem never blocks a save */ }
      // v55.83-UQ (Max: "not accepting them if they are the exact same bill") — the exact same bill is refused outright, "save anyway" or not;
      // an edit that would turn a bill into an exact copy of another one is refused too
      try {
        var exactS = await findExactSameBill(db, { id: bl.id || null, vendor_name: vendor, bill_number: fields.bill_number, bill_date: fields.bill_date, total_amount: amt });
        if (exactS && exactS.id !== bl.id) { return NextResponse.json({ error: exactSameWords(exactS).replace('It was NOT added again.', 'It was NOT saved.'), duplicate: true, duplicate_level: 'exact', duplicate_of: exactS.id }, { status: 409 }); }
      } catch (eEx) { return NextResponse.json({ error: (eEx && eEx.message) || 'Could not check for the same bill — nothing was saved.' }, { status: 500 }); }
      if (!bl.id && dupSave.level === 'strong' && body.confirm_duplicate !== true) {
        return NextResponse.json({ error: 'This looks like a duplicate — it was NOT saved. ' + dupSave.reasons.join(' · '), duplicate: true, duplicate_level: dupSave.level, duplicate_reasons: dupSave.reasons }, { status: 409 });
      }
      var dupWarn = dupSave.level ? ((dupSave.level === 'unlikely' ? 'UNLIKELY DUPLICATE' : 'POSSIBLE DUPLICATE') +
        ' — ' + dupSave.reasons.join(' · ')).substring(0, 600) : null;
      if (!bl.id && dupSave.level === 'strong') { await audit(db, userId, 'bill_duplicate_override', 'vendor_bill', null, { vendor: vendor, bill_number: fields.bill_number, amount: amt, reasons: dupSave.reasons, others: dupSave.others }); }
      if (bl.id) {
        var cur = await db.from('vendor_bills').select('*').eq('id', bl.id).maybeSingle();
        if (cur.error || !cur.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
        if (cur.data.record_status !== 'active') { return NextResponse.json({ error: 'This bill is ' + (cur.data.record_status === 'deleted' ? 'deleted' : 'void') + ' — it cannot be edited.' }, { status: 409 }); }
        // review #1 (v55.83-RV) — what was VALIDATED cannot change under the validation: vendor, bill #, dates, amount, type,
        // direction. A missing release # / reference may still be filled in (blank → value); changing one needs a reopen.
        if (cur.data.validation_status === 'validated') {
          var vChanged = [];
          var vDiff = function (label, a, b) { if (String(a == null ? '' : a).trim().toUpperCase() !== String(b == null ? '' : b).trim().toUpperCase()) { vChanged.push(label); } };
          vDiff('vendor', cur.data.vendor_name, fields.vendor_name); vDiff('bill #', cur.data.bill_number, fields.bill_number); vDiff('bill date', cur.data.bill_date, fields.bill_date);
          if (r2(cur.data.total_amount) !== r2(fields.total_amount)) { vChanged.push('amount'); }
          if (Object.prototype.hasOwnProperty.call(fields, 'bill_type')) { vDiff('type', cur.data.bill_type, fields.bill_type); }
          if (Object.prototype.hasOwnProperty.call(fields, 'shipment_direction')) { vDiff('inbound / outbound', cur.data.shipment_direction, fields.shipment_direction); }
          if (Object.prototype.hasOwnProperty.call(fields, 'release_number') && String(cur.data.release_number || '').trim()) { vDiff('release #', cur.data.release_number, fields.release_number); }
          if (Object.prototype.hasOwnProperty.call(fields, 'other_reference') && String(cur.data.other_reference || '').trim()) { vDiff('reference', cur.data.other_reference, fields.other_reference); }
          if (vChanged.length) { return NextResponse.json({ error: 'This bill is VALIDATED — its ' + vChanged.join(', ') + ' cannot change. Reopen the validation first (View → Reopen validation), then edit and validate it again.' }, { status: 409 }); }
          delete fields.direction_source; delete fields.bill_type_source;
        }
        // v55.83-XX (Max, 23 Nov: Nextrade bills "will be available for only Nextrade payments") — a Nextrade bill (an ACTIVE NextTrade
        // company_bill_links row, looked up here) keeps "paid via NextTrade": it cannot be changed or cleared. A bill with no paid-via yet may
        // only be set to NextTrade. A failed lookup refuses the change (fails closed); saving without touching paid-via is never blocked.
        if (Object.prototype.hasOwnProperty.call(fields, 'paid_via') && partyKey(fields.paid_via) !== partyKey(cur.data.paid_via)) {
          var nbSv = await nextradeBillIds(db, [bl.id]);
          if (!nbSv.ok) { return NextResponse.json({ error: 'Could not check whether this is a Nextrade bill (' + (nbSv.error || 'read failed') + ') — “paid via” was not changed and nothing was saved. Try again in a moment.' }, { status: 503 }); }
          if (nbSv.ids[String(bl.id)]) {
            var ntParty = null; (await loadParties(db)).forEach(function (ps) { if (ps.kind === 'affiliate' && !ntParty) { ntParty = ps.name; } });
            var toNt = !cur.data.paid_via && !!fields.paid_via && partyKey(fields.paid_via) === partyKey(ntParty || 'NextTrade Industries');
            if (!toNt) { return NextResponse.json({ error: 'This is a Nextrade bill (made from a Nextrade expense line) — it is paid only through ' + (cur.data.paid_via || ntParty || 'NextTrade Industries') + ', so “paid via” cannot be ' + (fields.paid_via ? 'changed to ' + fields.paid_via : 'cleared') + '. ' + NEXTRADE_PAY_POINTER + ' Nothing was saved.', nextrade_bill: true }, { status: 409 }); }
          }
        }
        var wOn = await openWireOf(db, bl.id);
        if (wOn && wOn.status === 'sent') { return NextResponse.json({ error: 'This bill is on wire ' + wOn.label + ', which was already SENT — it cannot change until that wire is attached to its bank line (🏦 Wires).' }, { status: 409 }); }
        var payR = await db.from('vendor_bill_payments').select('id, bill_id, amount, voided').eq('bill_id', bl.id);
        var paidSoFar = 0; (payR.data || []).forEach(function (p) { if (p.voided !== true) { paidSoFar += Number(p.amount) || 0; } });
        if (amt + 0.005 < paidSoFar) { return NextResponse.json({ error: 'Amount cannot be below what is already paid (' + r2(paidSoFar).toFixed(2) + '). Void the payments first.' }, { status: 409 }); }
        // v55.83-WX — a person who changes the category on the bill makes it THEIRS: no rule ever overwrites it afterwards
        var wxReadyU = (await loadBillRules(db)).ready;
        if (wxReadyU && String(cur.data.category || '') !== String(fields.category || '')) { fields.category_source = fields.category ? 'manual' : null; fields.category_rule_id = null; fields.category_rule_version = null; }
        var up = await db.from('vendor_bills').update(fields).eq('id', bl.id).select('id').maybeSingle();
        var qbWarnU = null;
        if (zyNeedsSql(up.error)) { return NextResponse.json({ error: ZY_SQL_WORDS }, { status: 409 }); } // v55.83-ZY — never saved without the new choice
        if (up.error && /bill_type|direction_source/.test(up.error.message || '')) { delete fields.bill_type; delete fields.bill_type_source; delete fields.direction_source; up = await db.from('vendor_bills').update(fields).eq('id', bl.id).select('id').maybeSingle(); if (!up.error) { qbWarnU = 'Saved WITHOUT the bill type — run sql/v55-83-RP-bill-type.sql to store it.'; } } // RP SQL not run yet
        if (up.error && /other_reference|shipment_direction/.test(up.error.message || '')) { delete fields.other_reference; delete fields.shipment_direction; up = await db.from('vendor_bills').update(fields).eq('id', bl.id).select('id').maybeSingle(); if (!up.error) { qbWarnU = 'Saved WITHOUT the reference / inbound-outbound — run sql/v55-83-RL-wire-override-delete-reference.sql to store them.'; } } // RL SQL not run yet
        if (up.error && /release_number/.test(up.error.message || '')) { delete fields.release_number; up = await db.from('vendor_bills').update(fields).eq('id', bl.id).select('id').maybeSingle(); if (!up.error) { qbWarnU = 'Saved WITHOUT the release number — run sql/v55-83-RG-wires-recon.sql to store it.'; } } // RG SQL not run yet
        if (up.error && /paid_via/.test(up.error.message || '')) { // QB SQL not run yet — save the rest and SAY so
          delete fields.paid_via;
          up = await db.from('vendor_bills').update(fields).eq('id', bl.id).select('id').maybeSingle();
          if (!up.error) { qbWarnU = 'Saved WITHOUT the via-RTM flag — run sql/v55-83-QB-rtm-third-party.sql to store it.'; }
        }
        if (up.error) { throw new Error(up.error.message); }
        if (!up.data) return NextResponse.json({ error: 'This bill is no longer available.' }, { status: 409 });
        var learnedU = null;
        if (fields.category) { learnedU = await learnRule(db, vendor, fields.category, userId); } // v55.83-PJ — a changed pick updates the rule
        var lnU = await linesAfterSave(bl.id, bl);
        const changed = Object.entries(fields).some(([key, value]) => key !== 'updated_at' && String(value ?? '') !== String(cur.data[key] ?? ''));
        const clearedFlag = body.work_feed?.task === 'bill_flags' && cur.data.price_check_status === 'flagged' &&
          !cur.data.price_resolved_at && lnU.checkSaved && lnU.check?.status === 'ok';
        await audit(db, userId, 'bill_updated', 'vendor_bill', bl.id, { vendor: vendor, amount: amt, category: fields.category || null, paid_via: fields.paid_via || null },
          changed || clearedFlag ? billWork({ ...cur.data, ...fields, id: bl.id },
            clearedFlag ? 'Cleared price flag' : 'Updated bill details', clearedFlag) : undefined);
        return NextResponse.json({ ok: true, id: bl.id, updated: true, rule_learned: learnedU, warning: qbWarnU || lnU.warning || undefined, duplicate_warning: dupWarn || undefined, price_check: lnU.check || undefined });
      }
      // v55.83-PJ (Max): "remember and categorize later on with new bills
      // automatically when imported" — no category given? use the vendor's
      // remembered one. Category given? remember it for next time. Fail-soft.
      // v55.83-WX — bill category rules first (exact amount, range, words; company + currency), then the vendor memory. A tie between
      // rules, or a rule that would deduct a bill already counted in goods / transport profit, leaves the category EMPTY for a person.
      // A category the screen pre-filled from a rule stays "set by rule" only if the same rule still gives it; anything else typed or
      // kept by the person is theirs (manual).
      var autoCat = null; var wxPick = null;
      var wxBill = { vendor_name: vendor, total_amount: amt, currency: fields.currency, wave_business_id: fields.wave_business_id, bill_number: fields.bill_number, notes: fields.notes,
        bill_type: fields.bill_type || bl.bill_type || null, release_number: Object.prototype.hasOwnProperty.call(fields, 'release_number') ? fields.release_number : (bl.release_number || null), other_reference: fields.other_reference || null };
      // (Codex 22 Nov 08:53 P2) the bill's own lines, as they will be saved, go into the rule check: a supplier line that is a
      // product cost blocks a deducted category, and words that appear only on a line count
      var wxLines = Array.isArray(bl.lines) ? bl.lines.slice(0, 60).map(function (l, i) { var lx = l || {}; var tB = fields.bill_type || bl.bill_type || ''; var dk = (tB === 'trucking' || tB === 'shipping' || tB === 'bonded_brokerage' || tB === 'other_services') ? 'charge' : 'item'; return shapeLine(Object.assign({}, lx, { line_kind: lx.line_kind || (/commission/i.test(String(lx.description || '')) ? 'commission' : dk) }), i); }) : []; // the same shaping saveBillLines uses
      if (!fields.category || bl.category_rule_id) { wxPick = await categoryForNewBill(db, wxBill, wxLines); }
      // (Codex 22 Nov 09:18 P2) category_rule_id travels ONLY with a category the import screen pre-filled from a rule and the person
      // did not touch (the screen drops it as soon as the category is changed). Such a pre-fill is the rule's, not the person's: when
      // the same rule no longer gives it (e.g. a line was corrected to a product cost), it is NOT kept — the bill gets what the rules
      // give now (or no category, flagged), it is never called manual and it never teaches the vendor memory.
      var wxPrefillDropped = null;
      if (fields.category && bl.category_rule_id) {
        var wxSame = wxPick && wxPick.source === 'rule' && wxPick.category === fields.category && String(wxPick.rule_id) === String(bl.category_rule_id);
        if (!wxSame) { wxPrefillDropped = fields.category; fields.category = null; }
      }
      if (!fields.category) {
        if (wxPick && wxPick.category) { autoCat = wxPick.category; fields.category = autoCat; }
        Object.assign(fields, provenanceFields(wxPick, wxPick && wxPick.ready));
      } else if (bl.category_rule_id) {
        Object.assign(fields, provenanceFields(wxPick, true)); autoCat = fields.category; // the untouched pre-fill still holds: set by rule
      } else {
        Object.assign(fields, provenanceFields({ source: 'manual' }, wxPick ? wxPick.ready : (await loadBillRules(db)).ready)); // picked or typed by the person
      }
      fields.created_by = userId;
      var ins = await db.from('vendor_bills').insert(fields).select('id').maybeSingle();
      if (zyNeedsSql(ins.error)) { return NextResponse.json({ error: ZY_SQL_WORDS }, { status: 409 }); } // v55.83-ZY
      if (ins.error && /bill_type|direction_source/.test(ins.error.message || '')) { delete fields.bill_type; delete fields.bill_type_source; delete fields.direction_source; ins = await db.from('vendor_bills').insert(fields).select('id').maybeSingle(); } // RP SQL not run yet
      if (ins.error && /other_reference|shipment_direction/.test(ins.error.message || '')) { delete fields.other_reference; delete fields.shipment_direction; ins = await db.from('vendor_bills').insert(fields).select('id').maybeSingle(); } // RL SQL not run yet
      if (ins.error && /release_number/.test(ins.error.message || '')) { delete fields.release_number; ins = await db.from('vendor_bills').insert(fields).select('id').maybeSingle(); } // RG SQL not run yet — save the rest
      if (ins.error && fields.paid_via && /paid_via/.test(ins.error.message || '')) { // QB SQL not run yet
        delete fields.paid_via;
        ins = await db.from('vendor_bills').insert(fields).select('id').maybeSingle();
        if (ins.error) { throw new Error(ins.error.message); }
        return NextResponse.json({ ok: true, id: ins.data && ins.data.id, created: true, warning: 'Saved WITHOUT the via-RTM flag — run sql/v55-83-QB-rtm-third-party.sql to store it.' });
      }
      if (ins.error && fields.attachment_path && /attachment_path/.test(ins.error.message || '')) {
        // PC SQL not run yet — save the bill anyway, just without the file link, and SAY so.
        delete fields.attachment_path;
        ins = await db.from('vendor_bills').insert(fields).select('id').maybeSingle();
        if (ins.error) { throw new Error(ins.error.message); }
        return NextResponse.json({ ok: true, id: ins.data && ins.data.id, created: true, warning: 'Saved WITHOUT the file link — run sql/v55-83-PC-bill-attachments.sql to store attachments.' });
      }
      if (ins.error) { throw new Error(ins.error.message); }
      var learnedB = null;
      if (fields.category && !autoCat) { learnedB = await learnRule(db, vendor, fields.category, userId); }
      await audit(db, userId, 'bill_created', 'vendor_bill', ins.data && ins.data.id, { vendor: vendor, amount: amt, category: fields.category || null, paid_via: fields.paid_via || null }); // v55.83-QI
      var lnC = ins.data && ins.data.id ? await linesAfterSave(ins.data.id, bl) : {};
      // v55.83-AAD (Max 27 Nov: "payroll is automatically validated") — after the lines are saved (a line can make it payroll). Only the
      // super admin can make a payroll bill (ZD), so a payroll bill entered here is the super admin's own entry; a duplicate warning stops it.
      var aadPay = ins.data && ins.data.id && payZD && payZD.isSuper === true ? await autoValidatePayroll(db, ins.data.id, { source: 'super_admin_entry', duplicateWarning: !!dupWarn }) : null;
      return NextResponse.json({ ok: true, id: ins.data && ins.data.id, created: true, auto_validated_payroll: aadPay && aadPay.validated ? true : undefined, payroll_warning: aadPay && aadPay.warning ? aadPay.warning : undefined, auto_category: autoCat, category_source: fields.category_source || null, category_prefill_removed: wxPrefillDropped ? ('The category pre-filled by a rule was not kept: ' + ((wxPick && wxPick.blocked) || 'that rule no longer gives it for this bill') + '. Pick the category on the bill if it is right.') : undefined, category_conflict: wxPick && wxPick.source === 'rule_conflict' ? (wxPick.blocked || ('rules disagree: ' + (wxPick.conflict || []).map(function (r) { return r.name; }).join(' / '))) : undefined, rule_learned: learnedB, warning: lnC.warning || undefined, duplicate_warning: dupWarn || undefined, price_check: lnC.check || undefined });
    }

    // ── void_bill (reversible record_status; nothing is deleted)
    // v55.83-RY (Max, Nov 10 00:11: "add delete bill") — for a bill that should never have been in the Hub (an imported
    // duplicate, a wrong upload). Refused when money was recorded on it or it is on a wire; the row and its audit trail
    // stay (append-only) — it just disappears from every list, report, wire and duplicate check. Void = a real bill cancelled.
    if (action === 'delete_bill') {
      var dReasonB = String(body.reason || '').trim();
      if (dReasonB.length < 5) { return NextResponse.json({ error: 'Say why the bill is deleted (e.g. imported twice) — it goes on the audit trail.' }, { status: 400 }); }
      var dB = await db.from('vendor_bills').select('*').eq('id', body.id).maybeSingle();
      if (dB.error || !dB.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (dB.data.record_status === 'deleted') { return NextResponse.json({ error: 'Already deleted.' }, { status: 409 }); }
      var dPays = await db.from('vendor_bill_payments').select('id, amount, voided').eq('bill_id', body.id);
      var livePays = ((dPays && dPays.data) || []).filter(function (p) { return p.voided !== true; });
      if (livePays.length) { return NextResponse.json({ error: 'Money is recorded on this bill (' + livePays.length + ' payment' + (livePays.length === 1 ? '' : 's') + ') — it cannot be deleted. Void the payments first, or Void the bill instead.' }, { status: 409 }); }
      var dWire = await openWireOf(db, body.id);
      if (dWire) { return NextResponse.json({ error: 'This bill is on wire ' + dWire.label + ' — take it off that wire (or delete the wire) first.' }, { status: 409 }); }
      var dLines = []; try { var dl0 = await db.from('vendor_bill_lines').select('line_no, line_kind, description, qty, unit, unit_price, amount').eq('bill_id', body.id); dLines = (dl0 && dl0.data) || []; } catch (eDL) { dLines = []; }
      var dUp = await db.from('vendor_bills').update({ record_status: 'deleted', deleted_by: userId, deleted_at: new Date().toISOString(), delete_reason: dReasonB.substring(0, 500), updated_at: new Date().toISOString() }).eq('id', body.id).neq('record_status', 'deleted').select('id').maybeSingle();
      if (dUp.error && /record_status|deleted_|delete_reason/.test(dUp.error.message || '')) { return NextResponse.json({ error: 'Deleting bills needs sql/v55-83-RY-delete-bill.sql — run it in Supabase first. Nothing was changed.' }, { status: 400 }); }
      if (dUp.error) { throw new Error(dUp.error.message); }
      try { await db.from('vendor_bill_events').insert({ bill_id: body.id, kind: 'deleted', actor_id: userId, details: { reason: dReasonB.substring(0, 500) } }); } catch (eDE) { /* the audit log below is the record */ }
      var dSnap = {}; ['vendor_name', 'bill_number', 'bill_date', 'due_date', 'total_amount', 'category', 'bill_type', 'shipment_direction', 'release_number', 'other_reference', 'validation_status', 'validated_by', 'paid_via', 'attachment_path', 'record_status'].forEach(function (k) { dSnap[k] = dB.data[k] == null ? null : dB.data[k]; });
      await audit(db, userId, 'bill_deleted', 'vendor_bill', body.id, { reason: dReasonB.substring(0, 500), bill: dSnap, lines: dLines, voided_payments: ((dPays && dPays.data) || []).length });
      return NextResponse.json({ ok: true, deleted: true });
    }

    if (action === 'void_bill') {
      if (!body.id) { return NextResponse.json({ error: 'id required.' }, { status: 400 }); }
      var wOnV = await openWireOf(db, body.id);
      if (wOnV) { return NextResponse.json({ error: 'This bill is on wire ' + wOnV.label + ' (' + wOnV.status + ') — ' + (wOnV.status === 'sent' ? 'it was already sent, so it cannot be voided.' : 'untick it on that wire (or cancel the wire) first.') }, { status: 409 }); }
      // v55.83-US (NexPac #14277: a VOIDED copy still held a live $27,885.79 payment) — a bill with a payment that is not undone cannot be
      // voided: the money would hang on a bill nobody sees. Undo the payment first (↩ Undo payment — it stays on record as UNDONE).
      var livePV = await db.from('vendor_bill_payments').select('id, amount, voided').eq('bill_id', body.id);
      if (livePV.error) { return readFail('its payments', livePV.error); }
      var liveP = (livePV.data || []).filter(function (p) { return p.voided !== true; }); // a blank voided flag is a live payment
      if (liveP.length) {
        var lpSum = 0; liveP.forEach(function (p) { lpSum += Number(p.amount) || 0; });
        return NextResponse.json({ error: 'This bill has ' + liveP.length + ' payment(s) totalling $' + r2(lpSum).toFixed(2) + ' that are not undone — undo them first (↩ Undo payment), then void the bill. Nothing was changed.' }, { status: 409 });
      }
      var vb = await db.from('vendor_bills').update({ record_status: 'void', updated_at: new Date().toISOString() }).eq('id', body.id).select('id').maybeSingle();
      if (vb.error) { throw new Error(vb.error.message); }
      if (!vb.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      await audit(db, userId, 'bill_voided', 'vendor_bill', body.id, { reason: String(body.reason || '').substring(0, 500) || null }); // v55.83-RL
      return NextResponse.json({ ok: true, voided: true });
    }

    // ── record_payment: pay a bill, optionally linked to a real OUT bank txn
    if (action === 'record_payment') {
      var billId = body.bill_id; var pAmt = r2(body.amount);
      if (!billId || !(pAmt > 0) || !isDate(body.paid_date)) {
        return NextResponse.json({ error: 'bill_id, positive amount and paid_date (YYYY-MM-DD) are required.' }, { status: 400 });
      }
      if (!(await guardsReady())) { return NextResponse.json({ error: GUARD_OFF }, { status: 503 }); }
      var reqIdR = reqIdOf(body);
      if (reqIdR) { var dupR = await db.from('vendor_bill_payments').select('id').eq('request_id', reqIdR).eq('bill_id', billId).limit(1); if (dupR.error) { return readFail('earlier payments', dupR.error); } if (dupR.data && dupR.data.length) { return NextResponse.json({ ok: true, payment_id: dupR.data[0].id, already_recorded: true }); } }
      var bRow = await db.from('vendor_bills').select('id, record_status, total_amount, vendor_name, bill_number, validation_status').eq('id', billId).maybeSingle();
      if (bRow.error) { return readFail('the bill', bRow.error); }
      if (!bRow.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (bRow.data.record_status !== 'active') { return NextResponse.json({ error: 'This bill is void.' }, { status: 409 }); }
      // v55.83-XX (Max, 23 Nov: Nextrade bills "will be available for only Nextrade payments wires / ... use available balance for nextrade")
      // — a Nextrade bill is never paid from a KTC bank line here. A failed lookup refuses (fails closed).
      var nbR = await nextradeBillIds(db, [billId]);
      if (!nbR.ok) { return readFail('whether this is a Nextrade bill', { message: nbR.error }); }
      if (nbR.ids[String(billId)]) { return NextResponse.json({ error: 'This is a Nextrade bill — it is paid only through NextTrade, not recorded from a bank line here. ' + NEXTRADE_PAY_POINTER + ' Nothing was recorded.', nextrade_bill: true }, { status: 409 }); }
      // v55.83-AFX — Max 10 Dec 2026 ("Yes, block it"): only a VALIDATED bill is paid from a bank line, the same rule as wires.
      // Read fresh on every call, so a bill whose validation was reopened after the screen loaded is refused too. (After the
      // Nextrade check, so a Nextrade bill still gets its own pointer to the NextTrade wire / starting balance.)
      if (!bankPayReady(bRow.data)) { return NextResponse.json({ error: notValidatedMessage([bRow.data], false), not_validated: [bRow.data.id] }, { status: 409 }); }
      // v55.83-RH (Max 16:04) — a bill on a prepared wire is paid BY THAT WIRE (when its bank line is attached), never twice by hand
      try {
        var onWire = await db.from('wire_package_lines').select('package_id').eq('bill_id', billId).eq('is_open', true).limit(1);
        if (onWire.error && !missingRel(onWire.error)) { return readFail('the wires this bill is on', onWire.error); } // TO — fail closed
        if (!onWire.error && onWire.data && onWire.data.length) {
          var wpk = await db.from('wire_packages').select('seq, status').eq('id', onWire.data[0].package_id).maybeSingle();
          if (wpk && wpk.data && wpk.data.status !== 'cancelled') {
            return NextResponse.json({ error: 'This bill is on wire WP-' + String(wpk.data.seq || 0).padStart(4, '0') + ' (' + wpk.data.status + ') — it is recorded paid when that wire is attached to its bank line (🏦 Wires). Remove it from that wire first to pay it another way.' }, { status: 409 });
          }
        }
      } catch (eWp) { /* RH SQL not run yet — nothing to guard */ }
      var exPays = await db.from('vendor_bill_payments').select('id, bill_id, amount, voided').eq('bill_id', billId);
      if (exPays.error) { return readFail('what is already paid on this bill', exPays.error); } // TO — fail closed
      var credB = await loadBillCredits(db, [billId]); if (credB.error) { return NextResponse.json({ error: credB.error + ' Nothing was recorded.' }, { status: 503 }); } // v55.83-YD — fail closed
      var bal = billOpenBalance(bRow.data, exPays.data || [], credB.byBill[billId] || 0);
      if (pAmt > bal.open + 0.005) {
        return NextResponse.json({ error: 'That overpays the bill — open balance is ' + bal.open.toFixed(2) + (bal.credited ? ' (after vendor credits of ' + bal.credited.toFixed(2) + ')' : '') + '.' }, { status: 409 });
      }
      var bankId = body.bank_transaction_id || null;
      // v55.83-TH (Max, Nov 16: "cannot pay something in past without it being matched to a bank transaction") — every bill payment
      // recorded here must name the real money-out bank line. (Wire payments are written by the wire itself, not here.)
      if (!bankId) { return NextResponse.json({ error: 'Pick the bank transaction that paid this bill. A payment cannot be recorded without its bank line.' }, { status: 400 }); }
      if (bankId) {
        var tx = await db.from('bank_transactions').select('id, direction, pending, amount_abs, iso_currency, wave_business_id, third_party_payer, name, merchant_name, transfer_group_id').eq('id', bankId).maybeSingle();
        if (tx.error) { return readFail('the bank transaction', tx.error); }
        if (!tx.data) { return NextResponse.json({ error: 'Bank transaction not found.' }, { status: 404 }); }
        var cfR = await companyFundsBlock(tx.data); if (cfR) { return cfR; } // v55.83-WF B2
        if (tx.data.direction !== 'out') { return NextResponse.json({ error: 'A bill is paid by MONEY OUT — that bank transaction is money in.' }, { status: 409 }); }
        if (tx.data.pending === true) { return NextResponse.json({ error: 'That bank transaction is still pending — link it once it settles.' }, { status: 409 }); }
        if (pAmt > (Number(tx.data.amount_abs) || 0) + 0.005) { return NextResponse.json({ error: 'Payment is larger than the bank transaction (' + r2(tx.data.amount_abs).toFixed(2) + ').' }, { status: 409 }); }
        try {
          var sw = await db.from('wire_packages').select('seq, approved_total, payee_name').eq('status', 'sent');
          if (sw.error && !missingRel(sw.error)) { return readFail('the prepared wires', sw.error); } // TO — fail closed
          var hitW = ((sw && sw.data) || []).filter(function (w) { return Math.abs(r2(w.approved_total) - r2(tx.data.amount_abs)) <= 0.005; })[0];
          if (hitW) { return NextResponse.json({ error: 'This bank line (' + r2(tx.data.amount_abs).toFixed(2) + ') looks like prepared wire WP-' + String(hitW.seq || 0).padStart(4, '0') + ' to ' + hitW.payee_name + ', which is waiting for it — attach it in 🏦 Wires instead.' }, { status: 409 }); }
        } catch (eSw) { /* RH SQL not run yet */ }
        var already = await db.from('vendor_bill_payments').select('id, amount, voided').eq('bank_transaction_id', bankId);
        if (already.error) { return readFail('what is already paid from that bank line', already.error); } // TO — fail closed
        var used = 0; (already.data || []).forEach(function (p) { if (p.voided !== true) { used += Number(p.amount) || 0; } });
        if (used + pAmt > (Number(tx.data.amount_abs) || 0) + 0.005) {
          return NextResponse.json({ error: 'That bank transaction is already allocated to bills for ' + r2(used).toFixed(2) + ' — only ' + r2(tx.data.amount_abs - used).toFixed(2) + ' remains.' }, { status: 409 });
        }
      }
      var pIns = await db.from('vendor_bill_payments').insert({
        bill_id: billId, amount: pAmt, paid_date: body.paid_date,
        bank_transaction_id: bankId, method: String(body.method || '').trim() || null, created_by: userId, request_id: reqIdR,
      }).select('id').maybeSingle();
      if (pIns.error) {
        var gE = guardErr(pIns.error); if (gE) { return gE; }
        var dupR2 = await db.from('vendor_bill_payments').select('id').eq('request_id', reqIdR).eq('bill_id', billId).limit(1);
        return NextResponse.json({ ok: true, payment_id: dupR2.data && dupR2.data[0] ? dupR2.data[0].id : null, already_recorded: true });
      }
      // v55.83-QZ2 (review fix) — a bank payment matched to bills used to stay
      // UNCATEGORIZED: the P&L showed it as uncategorized and it never reached
      // the ClickBooks ledger. When the bank row has NO category yet and every
      // bill it pays carries the SAME category, that category rides onto the
      // row (never overwrites a person's pick); when the bills cover the whole
      // payment, the row is finished (reviewed) and reaches the ledger. Never
      // for RTM/NextTrade (paid-through) payments — those stay ONE line in the
      // tax view by design — nor transfers or duplicate copies. Fail-soft.
      var carried = null;
      if (bankId && String(body.method || '').trim() !== 'rtm') {
        try { carried = await carryBillCategory(db, bankId, userId); } catch (eCB) { carried = null; }
      }
      await audit(db, userId, 'bill_payment_recorded', 'vendor_bill', billId, { payment_id: pIns.data && pIns.data.id, amount: pAmt, paid_date: body.paid_date, bank_transaction_id: bankId, method: String(body.method || '').trim() || null, category_carried: carried, partial: pAmt < bal.open - 0.005, open_after: r2(bal.open - pAmt) }); // v55.83-QI · TH
      return NextResponse.json({ ok: true, payment_id: pIns.data && pIns.data.id, category_carried: carried });
    }

    // ── void_payment
    if (action === 'void_payment') {
      if (!body.id) { return NextResponse.json({ error: 'id required.' }, { status: 400 }); }
      // v55.83-TH (Max, Nov 16: "Need to undo a payment from this screen") — undo = the payment is VOIDED (kept on record, never deleted),
      // with a reason; the bill is open again by that amount and the bank line is free again for that amount.
      var vReason = String(body.reason || '').trim();
      var vp0 = await db.from('vendor_bill_payments').select('id, bill_id, amount, paid_date, bank_transaction_id, voided').eq('id', body.id).maybeSingle();
      if (vp0.error) { throw new Error(vp0.error.message); }
      if (!vp0.data) { return NextResponse.json({ error: 'Payment not found.' }, { status: 404 }); }
      if (vp0.data.voided === true) { return NextResponse.json({ error: 'This payment was already undone.' }, { status: 409 }); }
      try {
        var wl = await db.from('wire_package_lines').select('package_id').eq('payment_id', body.id).limit(1);
        if (!wl.error && wl.data && wl.data.length) {
          var wlp = await db.from('wire_packages').select('seq').eq('id', wl.data[0].package_id).maybeSingle();
          var wlab = 'WP-' + String((wlp && wlp.data && wlp.data.seq) || 0).padStart(4, '0');
          return NextResponse.json({ error: 'This payment was recorded by an approved wire (' + wlab + ') — it cannot be undone here. Undo it in 🏦 Wires → open ' + wlab + ' → ↩ Undo (that undoes the whole wire and all its bill payments together).' }, { status: 409 });
        }
      } catch (eWl) { /* RH SQL not run yet */ }
      if (vReason.length < 5) { return NextResponse.json({ error: 'Write why this payment is undone (a short sentence) — it goes on the audit trail.' }, { status: 400 }); }
      var vp = await db.from('vendor_bill_payments').update({ voided: true }).eq('id', body.id).eq('voided', false).select('id').maybeSingle();
      if (vp.error) { throw new Error(vp.error.message); }
      if (!vp.data) { return NextResponse.json({ error: 'The payment did not change — refresh and try again.' }, { status: 409 }); }
      var vBill = await db.from('vendor_bills').select('id, total_amount').eq('id', vp0.data.bill_id).maybeSingle();
      var vPays = await db.from('vendor_bill_payments').select('id, amount, voided').eq('bill_id', vp0.data.bill_id);
      var vOpen = vBill && vBill.data ? billOpenBalance(vBill.data, (vPays && vPays.data) || []).open : null;
      await audit(db, userId, 'bill_payment_voided', 'vendor_bill_payment', body.id, { bill_id: vp0.data.bill_id, amount: r2(vp0.data.amount), paid_date: vp0.data.paid_date, bank_transaction_id: vp0.data.bank_transaction_id || null, reason: vReason.substring(0, 500), open_after: vOpen }); // v55.83-RL · TH
      return NextResponse.json({ ok: true, voided: true, open_after: vOpen });
    }

    // ── v55.83-TH — money-out bank lines a bill can be paid from, with what is still free on each (search by text / amount / dates)
    if (action === 'bank_lines_for_bills') {
      var qB = db.from('bank_transactions').select('id, date, posted_date, amount_abs, name, merchant_name, pending, direction, wave_business_id, account_id')
        .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'out').neq('pending', true);
      if (isDate(body.from)) { qB = qB.gte('date', body.from); }
      if (isDate(body.to)) { qB = qB.lte('date', body.to); }
      var amtB = Number(String(body.amount || '').replace(/[$,\s]/g, ''));
      if (amtB > 0) { qB = qB.gte('amount_abs', r2(amtB - 0.5)).lte('amount_abs', r2(amtB + 0.5)); }
      var txtB = String(body.q || '').trim();
      if (txtB) { var safeB = txtB.replace(/[%,()]/g, ' ').trim(); if (safeB) { qB = qB.or('name.ilike.%' + safeB + '%,merchant_name.ilike.%' + safeB + '%'); } }
      var lb = await qB.order('date', { ascending: false }).limit(150);
      if (lb.error) { throw new Error(lb.error.message); }
      var scopeB = await privateScope(db, userId); if (scopeB.error) { return NextResponse.json({ error: scopeB.error + ' — no bank lines shown.' }, { status: 503 }); } // TP
      lb.data = dropPrivate(lb.data, scopeB);
      var lIds = (lb.data || []).map(function (t) { return t.id; });
      var lPays = lIds.length ? await db.from('vendor_bill_payments').select('bank_transaction_id, amount, voided').in('bank_transaction_id', lIds) : { data: [] };
      if (lPays.error) { return NextResponse.json({ error: 'Could not read what is already paid from these bank lines (' + lPays.error.message + ') — no free amounts are shown rather than wrong ones.' }, { status: 503 }); } // TO — fail closed
      var byTx = {}; ((lPays && lPays.data) || []).forEach(function (p) { (byTx[p.bank_transaction_id] = byTx[p.bank_transaction_id] || []).push(p); });
      var linesB = (lb.data || []).map(function (t) { var rm = bankLineRemaining(t.amount_abs, byTx[t.id] || []); return { id: t.id, date: t.posted_date || t.date, amount: rm.amount, used: rm.used, remaining: rm.remaining, name: String(t.merchant_name || t.name || '').substring(0, 60), label: bankName(t) }; });
      if (body.only_free !== false) { linesB = linesB.filter(function (x) { return x.remaining > 0.005; }); }
      return NextResponse.json({ ok: true, lines: linesB });
    }

    // ── v55.83-TH — pay SEVERAL bills from ONE bank line (Max: keep linking bills until the bank amount is reached; the last one partly).
    // Everything is checked first; then all payments are written in ONE insert (all or nothing).
    if (action === 'pay_bills_from_bank') {
      var bkId = body.bank_transaction_id || null; var picksP = Array.isArray(body.bills) ? body.bills : [];
      if (!bkId) { return NextResponse.json({ error: 'Pick the bank transaction that paid these bills.' }, { status: 400 }); }
      if (!(await guardsReady())) { return NextResponse.json({ error: GUARD_OFF }, { status: 503 }); }
      var reqIdP = reqIdOf(body);
      if (reqIdP) { var dupP = await db.from('vendor_bill_payments').select('id, bill_id, amount').eq('request_id', reqIdP); if (dupP.error) { return readFail('earlier payments', dupP.error); } if (dupP.data && dupP.data.length) { return NextResponse.json({ ok: true, paid: dupP.data.length, already_recorded: true }); } }
      var bk = await db.from('bank_transactions').select('id, date, posted_date, direction, pending, amount_abs, name, merchant_name, wave_business_id, third_party_payer, transfer_group_id').eq('id', bkId).maybeSingle();
      if (bk.error) { return readFail('the bank transaction', bk.error); }
      if (!bk.data) { return NextResponse.json({ error: 'Bank transaction not found.' }, { status: 404 }); }
      var cfP = await companyFundsBlock(bk.data); if (cfP) { return cfP; } // v55.83-WF B2
      var bkPays = await db.from('vendor_bill_payments').select('id, amount, voided').eq('bank_transaction_id', bkId);
      if (bkPays.error) { return readFail('what is already paid from that bank line', bkPays.error); } // TO — fail closed (Codex P1)
      var bkRem = bankLineRemaining(bk.data.amount_abs, (bkPays && bkPays.data) || []);
      var pIdsP = picksP.map(function (x) { return x && x.bill_id; }).filter(Boolean);
      var bRowsP = pIdsP.length ? await db.from('vendor_bills').select('id, vendor_name, bill_number, total_amount, record_status, validation_status').in('id', pIdsP) : { data: [] };
      var bPaysP = pIdsP.length ? await db.from('vendor_bill_payments').select('id, bill_id, amount, voided').in('bill_id', pIdsP) : { data: [] };
      if (bRowsP.error) { return readFail('the bills', bRowsP.error); }
      // v55.83-XX — Nextrade bills are paid only through NextTrade (a NextTrade wire or the NextTrade starting balance). Fails closed.
      var nbP = await nextradeBillIds(db, pIdsP);
      if (!nbP.ok) { return readFail('whether these are Nextrade bills', { message: nbP.error }); }
      var ntHitP = ((bRowsP && bRowsP.data) || []).filter(function (b) { return nbP.ids[String(b.id)]; });
      if (ntHitP.length) { return NextResponse.json({ error: ntHitP.map(function (b) { return billName(b); }).join(', ') + (ntHitP.length === 1 ? ' is a Nextrade bill' : ' are Nextrade bills') + ' — paid only through NextTrade, not from a KTC bank line. ' + NEXTRADE_PAY_POINTER + ' Untick ' + (ntHitP.length === 1 ? 'it' : 'them') + '. Nothing was recorded.', nextrade_bill: true }, { status: 409 }); }
      // v55.83-AFX — Max 10 Dec 2026 ("Yes, block it"): every ticked bill must be VALIDATED. One unvalidated bill refuses the
      // whole batch, so nothing at all is recorded (no half-used bank line).
      var nvP = ((bRowsP && bRowsP.data) || []).filter(function (b) { return !bankPayReady(b); });
      if (nvP.length) { return NextResponse.json({ error: notValidatedMessage(nvP, pIdsP.length > 1), not_validated: nvP.map(function (b) { return b.id; }) }, { status: 409 }); }
      if (bPaysP.error) { return readFail('what is already paid on these bills', bPaysP.error); } // TO — fail closed (Codex P1)
      var onWireP = {};
      try { var wlP = pIdsP.length ? await db.from('wire_package_lines').select('bill_id, package_id').in('bill_id', pIdsP).eq('is_open', true) : { data: [] }; if (wlP.error && !missingRel(wlP.error)) { return readFail('the wires these bills are on', wlP.error); } var wpIds = ((wlP && wlP.data) || []).map(function (x) { return x.package_id; }); var wpR = wpIds.length ? await db.from('wire_packages').select('id, seq, status').in('id', wpIds) : { data: [] }; if (wpR.error && !missingRel(wpR.error)) { return readFail('the wires these bills are on', wpR.error); } var wpBy = {}; ((wpR && wpR.data) || []).forEach(function (w) { wpBy[w.id] = w; }); ((wlP && wlP.data) || []).forEach(function (x) { var w = wpBy[x.package_id]; if (w && w.status !== 'cancelled') { onWireP[x.bill_id] = 'WP-' + String(w.seq || 0).padStart(4, '0'); } }); } catch (eWP) { /* RH SQL not run */ }
      var billByP = {}; ((bRowsP && bRowsP.data) || []).forEach(function (b) { billByP[b.id] = b; });
      var paysByP = {}; ((bPaysP && bPaysP.data) || []).forEach(function (x) { (paysByP[x.bill_id] = paysByP[x.bill_id] || []).push(x); });
      var credP = await loadBillCredits(db, pIdsP); if (credP.error) { return NextResponse.json({ error: credP.error + ' Nothing was recorded.' }, { status: 503 }); } // v55.83-YD — fail closed
      var rowsP = picksP.map(function (x) { var b = billByP[x.bill_id]; var open = b ? billOpenBalance(b, paysByP[x.bill_id] || [], credP.byBill[x.bill_id] || 0).open : 0; return { bill_id: x.bill_id, amount: r2(x.amount), open: open, active: !!b && b.record_status === 'active', on_wire: onWireP[x.bill_id] || null, label: b ? billName(b) : 'A bill that was not found' }; });
      var chkP = checkBankPayment({ amount_abs: bk.data.amount_abs, direction: bk.data.direction, pending: bk.data.pending }, bkRem.used, rowsP);
      if (!chkP.ok) { return NextResponse.json({ error: chkP.errors.join(' '), errors: chkP.errors }, { status: 409 }); }
      var paidOnP = isDate(body.paid_date) ? body.paid_date : String(bk.data.posted_date || bk.data.date || '').substring(0, 10);
      var insP = await db.from('vendor_bill_payments').insert(rowsP.map(function (x) { return { bill_id: x.bill_id, amount: x.amount, paid_date: paidOnP, bank_transaction_id: bkId, method: 'bank', created_by: userId, request_id: reqIdP }; })).select('id, bill_id, amount');
      if (insP.error) { var gEP = guardErr(insP.error); if (gEP) { return gEP; } return NextResponse.json({ ok: true, already_recorded: true }); } // the database guard re-checks everything under a lock (TO)
      var carriedP = null; try { carriedP = await carryBillCategory(db, bkId, userId); } catch (eCP) { carriedP = null; }
      for (var ip = 0; ip < rowsP.length; ip++) {
        var pidP = ((insP.data || []).filter(function (x) { return x.bill_id === rowsP[ip].bill_id; })[0] || {}).id || null;
        await audit(db, userId, 'bill_payment_recorded', 'vendor_bill', rowsP[ip].bill_id, { payment_id: pidP, amount: rowsP[ip].amount, paid_date: paidOnP, bank_transaction_id: bkId, method: 'bank', partial: rowsP[ip].amount < rowsP[ip].open - 0.005, open_after: r2(rowsP[ip].open - rowsP[ip].amount) });
      }
      await audit(db, userId, 'bill_payments_from_bank', 'bank_transaction', bkId, { bills: rowsP.length, total: chkP.total, left: chkP.left_after, bank_transaction_id: bkId, category_carried: carriedP });
      return NextResponse.json({ ok: true, paid: (insP.data || []).length, total: chkP.total, left_on_bank_line: chkP.left_after, category_carried: carriedP });
    }

    // ── v55.83-TH — one bill's history in plain words (its own changes, its payments, its validation)
    if (action === 'bill_history') {
      if (!body.id) { return NextResponse.json({ error: 'id required.' }, { status: 400 }); }
      var hRows = [];
      var hPays = await db.from('vendor_bill_payments').select('id').eq('bill_id', body.id);
      var hPayIds = ((hPays && hPays.data) || []).map(function (x) { return x.id; });
      try {
        var hA = await db.from('hub_audit_log').select('at, actor_id, action, entity, entity_id, details').eq('entity', 'vendor_bill').eq('entity_id', String(body.id)).order('at', { ascending: false }).limit(200);
        ((hA && hA.data) || []).forEach(function (r) { r._src = 'hub'; hRows.push(r); });
        if (hPayIds.length) { var hB = await db.from('hub_audit_log').select('at, actor_id, action, entity, entity_id, details').eq('entity', 'vendor_bill_payment').in('entity_id', hPayIds.map(String)).limit(200); ((hB && hB.data) || []).forEach(function (r) { r._src = 'hub'; hRows.push(r); }); }
      } catch (eHA) { /* QI SQL not run */ }
      try { var hE = await db.from('vendor_bill_events').select('created_at, actor_id, kind, details').eq('bill_id', body.id).limit(200); ((hE && hE.data) || []).forEach(function (e) { hRows.push({ at: e.created_at, actor_id: e.actor_id, action: 'bill_' + e.kind, entity: 'vendor_bill', entity_id: body.id, details: e.details, _src: 'events' }); }); } catch (eHE) { /* none */ }
      // the same action recorded twice (hub log + bill events) within a minute shows once
      // v55.83-TO (Codex P2) — only the SAME event written to both logs collapses: a bill-events row is dropped when the hub log has the
      // same action, actor, minute and amount. Two real events (two payments, two undos in one minute) are never merged.
      var hubKeys = {}; hRows.forEach(function (r) { if (r._src === 'hub') { var a0 = r.details && r.details.amount !== undefined ? String(r.details.amount) : ''; hubKeys[r.action + '|' + String(r.at || '').substring(0, 16) + '|' + (r.actor_id || '') + '|' + a0] = true; } });
      hRows.forEach(function (r) {
        var full = r._src === 'events' && r.details && r.details.notes; if (!full) { return; }
        var twin = hRows.filter(function (h) { return h._src === 'hub' && h.action === r.action && h.actor_id === r.actor_id && String(h.at || '').substring(0, 16) === String(r.at || '').substring(0, 16); })[0];
        if (twin && twin.details && twin.details.notes && full.length > twin.details.notes.length && full.indexOf(twin.details.notes) === 0) { twin.details = Object.assign({}, twin.details, { notes: full }); } // v55.83-AJH
      });
      hRows = wholeValidations(hRows); // v55.83-AMH: one validation = one line, every answer whole and once
      hRows = hRows.filter(function (r) { if (r._src !== 'events') { return true; } var a1 = r.details && r.details.amount !== undefined ? String(r.details.amount) : ''; return !hubKeys[r.action + '|' + String(r.at || '').substring(0, 16) + '|' + (r.actor_id || '') + '|' + a1]; });
      hRows.forEach(function (r) { delete r._src; });
      hRows.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
      var hIds = {}; hRows.forEach(function (r) { if (r.actor_id) { hIds[r.actor_id] = true; } });
      var hNames = {}; var hIdl = Object.keys(hIds);
      if (hIdl.length) { try { var hU = await db.from('users').select('id, name, email').in('id', hIdl); ((hU && hU.data) || []).forEach(function (u) { hNames[u.id] = u.name || u.email || u.id; }); } catch (eHU) { /* none */ } }
      hRows.forEach(function (r) { r.who = r.actor_id ? (hNames[r.actor_id] || 'someone') : 'The Hub (automatic)'; });
      try { await addAuditSubjects(db, hRows); } catch (eHS) { /* names are a nicety */ }
      return NextResponse.json({ ok: true, rows: hRows });
    }

    // ── cashflow: money in/out for a period + expected vs due
    if (action === 'cashflow') {
      var fromD = isDate(body.from) ? body.from : '2026-11-01';
      var toD = isDate(body.to) ? body.to : new Date().toISOString().substring(0, 10);
      // v55.83-QI — date filters beyond the default need accounting.change_dates
      var cfLocked = false;
      if (!canDates) {
        var cfTod = new Date().toISOString().substring(0, 10);
        if (fromD < '2026-06-01') { fromD = '2026-06-01'; cfLocked = true; }
        if (toD > cfTod) { toD = cfTod; cfLocked = true; }
      }
      var today2 = new Date().toISOString().substring(0, 10);
      var bank = await fetchAll(function () {
        return db.from('bank_transactions')
          .select('id, direction, amount_abs, pending, date, posted_date, iso_currency, wave_business_id, name, merchant_name, classification, matched_invoice_id, transfer_group_id')
          .eq('wave_business_id', US_WAVE_BUSINESS_ID)
          .neq('review_status', 'duplicate') // v55.83-QM — duplicates never count
          .gte('date', fromD).lte('date', toD);
      });
      // v55.83-SO (Max, Nov 15: "Internal transfers must not incorrectly inflate income, expenses, or
      // totals"). Money moved between the company's OWN accounts and LINKED as a transfer is one
      // movement, so it is no longer counted in CAME IN or WENT OUT; it is reported on its own line.
      // v55.83-SQ (Max, Nov 15: "mark transfer but flag it that it is missing second leg") — a line only MARKED
      // transfer, with no linked other side, is treated as a transfer too: NOT counted in or out, and flagged
      // (count + total) so a person links its other side or re-categorizes it.
      var trfBetween = { count: 0, total: 0 }; var trfUnlinked = { count: 0, total: 0 };
      bank.forEach(function (tB) {
        if (tB.pending === true) { return; }
        var dB = tB.posted_date || tB.date;
        if (!(dB >= fromD && dB <= toD)) { return; }
        if (tB.transfer_group_id) { if (tB.direction === 'out') { trfBetween.count++; trfBetween.total = r2(trfBetween.total + (Number(tB.amount_abs) || 0)); } }
        else if (tB.classification === 'transfer') { trfUnlinked.count++; trfUnlinked.total = r2(trfUnlinked.total + (Number(tB.amount_abs) || 0)); }
      });
      bank = bank.filter(function (tB2) { return !tB2.transfer_group_id && tB2.classification !== 'transfer'; });
      var bankTx = bank.map(function (t) {
        return { direction: t.direction, amount_abs: t.amount_abs, pending: t.pending, date: t.posted_date || t.date };
      });
      var openInvs = (await loadOpenUsInvoices(db)).filter(function (v) { return !v.settled; }); // a settled invoice brings no cash in
      var L2 = await loadBills(db);
      var openBills = decorate(L2.bills, L2.pays, L2.credits).filter(isPayable);
      var summary = cashflowSummary({ from: fromD, to: toD, today: today2, bankTx: bankTx, invoices: openInvs, openBills: openBills });
      var dueBills = openBills
        .filter(function (b) { var d = b.due_date || b.bill_date; return d >= fromD && d <= toD; })
        .map(function (b) { return { id: b.id, vendor_name: b.vendor_name, bill_number: b.bill_number, due_date: b.due_date, open: b.open, category: b.category }; });
      var expIn = openInvs
        .filter(function (v) { var d = v.due_date || v.invoice_date; return d && d >= fromD && d <= toD; })
        .sort(function (a, b2) { return b2.open_balance - a.open_balance; }).slice(0, 50);
      // v55.83-PL (Max, Nov 7 04:02): "these cards should be clickable and the
      // underlying data that supports these numbers should be displayed below."
      // Every card gets its rows; sums are computed over ALL rows server-side
      // so the Σ equals the card to the cent even when the list is capped.
      var CAPL = 300;
      var inRowsL = []; var outRowsL = []; var sumInL = 0; var sumOutL = 0;
      bank.forEach(function (t) {
        if (t.pending === true) { return; }
        var dL = t.posted_date || t.date;
        if (!(dL >= fromD && dL <= toD)) { return; }
        var amtL = Number(t.amount_abs) || 0;
        var rowL = { ref: dL, who: t.merchant_name || t.name || '(no description)', date: dL, amount: r2(amtL), source: 'Bank feed (settled)' };
        if (t.direction === 'in') { inRowsL.push(rowL); sumInL += amtL; }
        else if (t.direction === 'out') { outRowsL.push(rowL); sumOutL += amtL; }
      });
      // v55.83-PM (Max, Nov 7 04:12): "we should then also have all sales -
      // which are related to sales... as a card" — SALES RECEIVED = settled
      // deposits in the period that are MATCHED TO AN INVOICE or categorized
      // customer_payment. Same period/settled filters as CAME IN, so sales
      // are always a subset of it.
      var salesRowsL = []; var sumSalesL = 0;
      bank.forEach(function (t) {
        if (t.pending === true || t.direction !== 'in') { return; }
        var dS = t.posted_date || t.date;
        if (!(dS >= fromD && dS <= toD)) { return; }
        var isSales = !!t.matched_invoice_id || t.classification === 'customer_payment';
        if (!isSales) { return; }
        var amtS = Number(t.amount_abs) || 0;
        sumSalesL += amtS;
        salesRowsL.push({ ref: dS, who: t.merchant_name || t.name || '(no description)', date: dS, amount: r2(amtS),
          source: t.matched_invoice_id ? 'Deposit matched to an invoice' : 'Deposit categorized customer_payment' });
      });
      var byAmtL = function (a2, b3) { return b3.amount - a2.amount; };
      inRowsL.sort(byAmtL); outRowsL.sort(byAmtL); salesRowsL.sort(byAmtL);
      // v55.83-PS (Max, 05:33: "expected in... for what period?") — WHAT'S
      // AHEAD is now truly AHEAD: open invoices/bills falling due in the NEXT
      // 30 DAYS FROM TODAY, whatever period the cards above are set to. Money
      // already overdue lives in the Late strip, aged — never double-sold as
      // "expected". Same Apr-1 creation cutoff as the forecast.
      var aheadToF = new Date(Date.now() + 30 * 86400000).toISOString().substring(0, 10);
      var expAllL = openInvs
        .filter(function (v) { if ((v.invoice_date || '') < '2026-04-01') { return false; } var d2 = v.due_date || v.invoice_date; return d2 && d2 >= today2 && d2 <= aheadToF; })
        .map(function (v) { return { invoice_id: v.id || null, ref: v.invoice_number || v.id, rel: v.release_number || null, who: v.customer || '', date: v.invoice_date, due: v.due_date || null, total: v.total, paid: v.paid, open: r2(v.open_balance), amount: r2(v.open_balance), source: 'Open invoice · due ' + (v.due_date || '(invoice date ' + v.invoice_date + ')') }; })
        .sort(byAmtL);
      var sumExpL = 0; expAllL.forEach(function (r3) { sumExpL += r3.amount; });
      var billsAheadL = openBills.filter(function (b5) { var d5 = b5.due_date || b5.bill_date; return d5 && d5 >= today2 && d5 <= aheadToF; });
      var billRowsL = billsAheadL
        .map(function (b4) { return { ref: b4.bill_number || b4.id, who: b4.vendor_name || '', date: b4.bill_date, due: b4.due_date || null, total: r2(b4.total_amount), paid: r2(b4.paid), open: r2(b4.open), amount: r2(b4.open), source: 'Open bill' + (b4.category ? ' · ' + b4.category : '') }; })
        .sort(byAmtL);
      var sumBillL = 0; billRowsL.forEach(function (r4) { sumBillL += r4.amount; });
      var drillsL = {
        sales_in: { count: salesRowsL.length, sum: r2(sumSalesL), rows: salesRowsL.slice(0, CAPL) },
        came_in: { count: inRowsL.length, sum: r2(sumInL), rows: inRowsL.slice(0, CAPL) },
        went_out: { count: outRowsL.length, sum: r2(sumOutL), rows: outRowsL.slice(0, CAPL) },
        expected_in: { count: expAllL.length, sum: r2(sumExpL), rows: expAllL.slice(0, CAPL) },
        bills_due: { count: billRowsL.length, sum: r2(sumBillL), rows: billRowsL.slice(0, CAPL) },
      };
      var aheadL = { from: today2, to: aheadToF,
        expected_in: r2(sumExpL), expected_in_count: expAllL.length,
        due_out: r2(sumBillL), due_out_count: billRowsL.length,
        projected_net: r2(sumExpL - sumBillL) };
      var cfPayload = { transfers_between: trfBetween, transfers_unlinked: trfUnlinked, summary: summary, ahead: aheadL, sales_in: r2(sumSalesL), sales_in_count: salesRowsL.length, bills_due: dueBills, expected_in: expIn, drills: drillsL };
      cfPayload.payroll_note = payrollBillsNote(payZD); cfPayload.payroll_lines_note = payrollLinesNote(payZD); // ZD — bills due here leave payroll bills out for a non-super-admin
      cfPayload = maskCashflow(cfPayload, vis); // v55.83-RE — P2 values masked, P1 cards (expected / bills due) stay
      cfPayload = maskCashflowInsight(cfPayload, vis.insight === true); // Max 9 Dec — sales collected + expected in are invoice totals
      if (!canTotals) { cfPayload.transfers_between = { count: trfBetween.count, total: null }; cfPayload.transfers_unlinked = { count: trfUnlinked.count, total: null }; } // v55.83-SO — money totals stay behind "See Money Totals"
      cfPayload.ok = true; cfPayload.marker = API_BUILD_MARKER; cfPayload.from = fromD; cfPayload.to = toD;
      cfPayload.totals_masked = !canTotals; cfPayload.rows_visible = canRows; cfPayload.vis = vis; cfPayload.date_filters_locked = cfLocked;
      return NextResponse.json(cfPayload);
    }

    // ── validate_bill: validation is NOT a formality (Max). All three checks
    // must be explicitly confirmed; who/when/how land on the bill AND in the
    // append-only audit trail. Unsupported validations are an accountability
    // issue — the trail is built to be audited.
    if (action === 'validate_bill') {
      var ck = body.checks || {};
      if (ck.matches_records !== true || ck.goods_received !== true || ck.charges_accurate !== true) {
        return NextResponse.json({ error: 'All three checks must be confirmed: matches our records, goods/services received, charges accurate. Validation is not a formality.' }, { status: 400 });
      }
      var vNotes = String(body.notes || '').trim();
      // v55.83-AEL (Max 7 Dec) — a bill with issues is answered issue by issue (✓ Validated / ✗ Disputed + why); those answers ARE the
      // how-verified record, so the separate box may be empty THEN only. A bill with no issue still needs the HOW note (checked below).
      var vDecIn = body.issue_decisions && typeof body.issue_decisions === 'object' && !Array.isArray(body.issue_decisions) ? body.issue_decisions : null;
      var vDecMode = !!(vDecIn && Object.keys(vDecIn).length);
      var HOW_WORDS = 'Describe HOW you verified it (at least a sentence) — this record will be audited.';
      if (vNotes.length < 10 && !vDecMode) { return NextResponse.json({ error: HOW_WORDS }, { status: 400 }); }
      var vLong = tooLongIn(body); if (vLong) { return NextResponse.json({ error: vLong }, { status: 400 }); } // v55.83-AMH: refused in words, never cut
      var vb2 = await db.from('vendor_bills').select('*').eq('id', body.id).maybeSingle();
      if (vb2.error || !vb2.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (vb2.data.record_status !== 'active') { return NextResponse.json({ error: 'This bill is void.' }, { status: 409 }); }
      // Max 7 Dec 2026 ("13 — 1 person") — the vendor agreed to a lower amount: the person validating lowers it here and signs it off
      // with this validation. The original invoiced amount is kept; one "Agreed reduction" line keeps the lines adding up; the price
      // check below then runs on the agreed amount. Nothing is deleted.
      var vAgreed = null;
      if (wantsReduction(body.agreed_reduction)) {
        var arPaid = await db.from('vendor_bill_payments').select('amount, voided').eq('bill_id', body.id);
        var arWire = await db.from('wire_package_lines').select('amount').eq('bill_id', body.id).eq('is_open', true);
        if (arPaid.error || arWire.error) { return NextResponse.json({ error: 'Payments on this bill could not be checked. Nothing was changed.' }, { status: 503 }); }
        var arHeld = 0;
        (arPaid.data || []).forEach(function (p) { if (p.voided !== true) { arHeld += toCents(Number(p.amount).toFixed(2)) || 0; } });
        (arWire.data || []).forEach(function (l) { arHeld += toCents(Number(l.amount).toFixed(2)) || 0; });
        var arC = checkAgreedReduction(vb2.data, body.agreed_reduction, arHeld);
        if (arC.error) { return NextResponse.json({ error: arC.error }, { status: 400 }); }
        if (!arC.same) {
          // v55.83-AJH — the answer on the extra is checked with the lower amount BEFORE the bill is lowered (a mistyped invoice number may
          // not leave a bill lowered and not validated). It is checked again below, on the check that is kept with the bill.
          var arBill = Object.assign({}, vb2.data, { total_amount: arC.newCents / 100, bill_type: String(body.bill_type || vb2.data.bill_type || '').toLowerCase(),
            shipment_direction: String(body.shipment_direction || vb2.data.shipment_direction || '').toLowerCase(), warehouse_reference: String(body.warehouse_reference || vb2.data.warehouse_reference || '').trim().slice(0, 120) });
          if (canHaveExtra(arBill)) {
            var arShip = null;
            try { arShip = await checkShippingBill(db, arBill, []); } catch (eAS) { return NextResponse.json({ error: 'Shipping costs and the Warehouse order could not be checked. Nothing was changed. Try again.' }, { status: 503 }); }
            arBill.price_check = Object.assign({}, vb2.data.price_check, { shipment_estimate: arShip.estimate || undefined, shipment_comparisons: arShip.comparisons || [] });
            var arAns = await checkAnswer(db, arBill, body.extra_answer, body.extra_cents);
            if (arAns.stop) { return NextResponse.json({ error: arAns.stop.error, extra_needed: true, price_check: vb2.data.price_check ? arBill.price_check : undefined }, { status: arAns.stop.status }); }
          }
          var arNow = new Date().toISOString();
          var arUp = await db.from('vendor_bills').update({ total_amount: arC.newCents / 100, original_total_amount: arC.originalCents / 100, agreed_reduction_reason: arC.reason,
            agreed_reduction_contact: arC.contact, agreed_reduction_by: userId, agreed_reduction_at: arNow, updated_at: arNow })
            .eq('id', body.id).eq('total_amount', vb2.data.total_amount).neq('validation_status', 'validated').select('id').maybeSingle();
          if (arUp.error && /original_total_amount|agreed_reduction/.test(arUp.error.message || '')) { return NextResponse.json({ error: SQL_MISSING_AR }, { status: 409 }); }
          if (arUp.error && /HUB_GUARD/.test(arUp.error.message || '')) { return NextResponse.json({ error: String(arUp.error.message).replace(/^.*HUB_GUARD:s*/, '') }, { status: 409 }); }
          if (arUp.error) { throw new Error(arUp.error.message); }
          if (!arUp.data) { return NextResponse.json({ error: 'This bill changed while it was being validated. Reload it before trying again.' }, { status: 409 }); }
          var arLines = await db.from('vendor_bill_lines').select('line_no').eq('bill_id', body.id).order('line_no', { ascending: false }).limit(1);
          var arLineSaved = false;
          if (!arLines.error && (arLines.data || []).length) { // only a bill that HAS lines gets the reduction line
            var arIns = await db.from('vendor_bill_lines').insert(reductionLine(body.id, Number(arLines.data[0].line_no) + 1, arC, userId));
            arLineSaved = !arIns.error;
          }
          await db.from('vendor_bill_events').insert({ bill_id: body.id, kind: 'agreed_reduction', actor_id: userId, details: { from: arC.originalCents / 100, was: toCents(vb2.data.total_amount) / 100,
            to: arC.newCents / 100, cut: arC.cutCents / 100, reason: arC.reason, contact: arC.contact, line_added: arLineSaved, attachment_path: String(body.attachment_path || '').trim().substring(0, 300) || null } });
          await audit(db, userId, 'bill_amount_lowered_vendor_agreed', 'vendor_bill', body.id, { from: toCents(vb2.data.total_amount) / 100, to: arC.newCents / 100, original: arC.originalCents / 100, reason: arC.reason.substring(0, 300), contact: arC.contact });
          vb2.data.total_amount = arC.newCents / 100; vb2.data.original_total_amount = arC.originalCents / 100;
          vAgreed = { from: arC.originalCents / 100, to: arC.newCents / 100 };
        }
      }
      // v55.83-RO (Max, Nov 9 20:54: "we need to know whether a bill is for inbound or outbound and it should be marked during validation")
      var vDir = String(body.shipment_direction || vb2.data.shipment_direction || '').toLowerCase();
      // v55.83-RP (Max 21:04: "Prior to validation there MUST be a selection of the TYPE of bill and the direction of the bill")
      var vType = String(body.bill_type || vb2.data.bill_type || '').toLowerCase();
      if (!BILL_TYPE_LABEL[vType]) { return NextResponse.json({ error: 'Pick the bill TYPE (trucking, shipping, bonded / brokerage, supplier or other services) — it is part of validating it.' }, { status: 400 }); }
      if (BILL_DIRECTIONS.indexOf(vDir) < 0) { return NextResponse.json({ error: 'Mark what the bill is for — Inbound, Outbound or Operational — it is part of validating it.' }, { status: 400 }); }
      if (vDir === 'operational' && String(vb2.data.release_number || '').trim()) { return NextResponse.json({ error: 'An OPERATIONAL bill is not for a shipment — this bill has release # ' + vb2.data.release_number + '. Remove it or mark the bill Outbound.' }, { status: 400 }); } // v55.83-ZY
      // v55.83-RQ (Max 21:18: "if there is an issue that the HUB sees, then it should flag it for manual intervention") —
      // the price check runs NOW (with the type picked here); a flagged bill is validated only with a written resolution
      var vResolution = String(body.price_resolution || '').trim();
      if (vType !== vb2.data.bill_type) {
        // v55.83-WZ (Codex 10:52) — the type change is checked by the database (a credit turned into a payable bill can be a second
        // copy of a bill): a refusal stops here with the duplicate message (catch below) and nothing is audited as saved
        var vTU = await db.from('vendor_bills').update({ bill_type: vType, bill_type_source: 'manual' }).eq('id', body.id).select('id').maybeSingle();
        if (vTU.error && /HUB_EXACT_DUPLICATE|HUB_GUARD/.test(vTU.error.message || '')) { throw new Error(vTU.error.message); }
        if (zyNeedsSql(vTU.error)) { return NextResponse.json({ error: ZY_SQL_WORDS }, { status: 409 }); } // v55.83-ZY
        await audit(db, userId, 'bill_validation_progress_saved', 'vendor_bill', body.id, { bill_type: { from: vb2.data.bill_type || null, to: vType } }); // review #15
      }
      const shipmentValidation = vDir === 'outbound' && (vType === 'shipping' || vType === 'trucking');
      // Max 24 Dec 2026: an inbound truck validated from the wire window (which sends no load number) keeps the number typed in Bills: it is
      // checked with it and it is stored on the bill, so a second bill for the same load is seen as billed twice. Outbound: as before.
      var vRefTyped = Object.prototype.hasOwnProperty.call(body, 'warehouse_reference') ? body.warehouse_reference : (isInboundTruckingBill({ ...vb2.data, bill_type: vType, shipment_direction: vDir }) && vb2.data.validation_draft && vb2.data.validation_draft.warehouse_reference);
      vRefTyped = String(vRefTyped || '').trim().substring(0, 120);
      const shippingFields = { bill_type: vType, shipment_direction: vDir, warehouse_reference: String(vRefTyped || vb2.data.warehouse_reference || '').trim().slice(0, 120) };
      // inbound trucking (Max 20 Dec): the warehouse check must run before validating, the same as the outbound check
      const inboundValidation = isInboundTruckingBill({ ...vb2.data, ...shippingFields });
      var vPC = await runPriceCheck(db, body.id, null, { actorId: userId, shippingFields, requireShipping: shipmentValidation || inboundValidation });
      if ((shipmentValidation || inboundValidation) && !vPC?.ok) return NextResponse.json({ error: vPC?.error || 'The shipping check could not be saved. Try again.' }, { status: 503 });
      var vFlagged = !!(vPC && vPC.ok && vPC.check && vPC.check.status === 'flagged');
      // v55.83-AEF (Max 7 Dec: "give validation for every reason given to check") — price_notes = one note per issue. A stopping
      // 'no Warehouse order for the named release' issue may be cleared by its note; a duplicate / conflicting release never is.
      var vIssueNotes = body.price_notes && typeof body.price_notes === 'object' && !Array.isArray(body.price_notes) ? body.price_notes : null;
      var vFlags = (vPC && vPC.check && vPC.check.flags) || [];
      var vDecRows = null;
      if (vDecMode && !vFlags.length && vNotes.length < 10) { return NextResponse.json({ error: HOW_WORDS }, { status: 400 }); } // AEL: no issue → the HOW box rule stays
      if (vDecMode && vFlags.length) { vIssueNotes = decisionNotes(vFlags, vDecIn); } // AEL: the validated answers feed the AEF per-issue rules below, unchanged
      const stopped = vFlags.find(flag => flag.blocking && !(vIssueNotes && noteRule(flag) === 'override'));
      if (stopped) return NextResponse.json({ error: stopped.text, price_flags: vFlags }, { status: 409 });
      var vOverride = vFlags.filter(function (f) { return f.blocking; });
      var vNeedNew = vFlagged && (vPC.resolution_cleared || String(vPC.bill && vPC.bill.price_resolved_note || '').trim().length < 10);
      var vKeptNotes = null;
      if (vDecMode && vFlags.length) {
        // AEL — EVERY issue answered ✓ Validated with a real reason; a disputed issue (or one that must be corrected) stops it
        var vDecMiss = missingIssueDecisions(vFlags, vDecIn);
        if (vDecMiss.length) { return NextResponse.json({ error: 'Answer every issue with ✓ Validated and exactly why. Still needed: ' + vDecMiss.map(function (m) { return '“' + String(m.title).substring(0, 120) + '” — ' + m.why; }).join('; '), price_flags: vFlags, missing_decisions: vDecMiss }, { status: 409 }); }
        var vNowD = new Date().toISOString();
        var vMeD = null;
        try { var vMeQ = await db.from('users').select('name, email').eq('id', userId).maybeSingle(); vMeD = (vMeQ && vMeQ.data && (vMeQ.data.name || vMeQ.data.email)) || null; } catch (eMe) { vMeD = null; }
        vDecRows = decisionRows(vFlags, vDecIn, { by: userId, by_name: vMeD, at: vNowD });
        if (vNotes.length < 10) { vNotes = composeHowVerified(vFlags, vDecIn); }
      }
      if (vIssueNotes && (vNeedNew || vOverride.length || vDecRows)) {
        var vMiss = missingIssueNotes(vFlags, vIssueNotes);
        if (vMiss.length) { return NextResponse.json({ error: 'Write a note for each issue the check raised. Still needed: ' + vMiss.map(function (m) { return '“' + String(m.title).substring(0, 120) + '” — ' + m.why; }).join('; '), price_flags: vFlags, missing_notes: vMiss }, { status: 409 }); }
        vResolution = composeResolution(vFlags, vIssueNotes); vKeptNotes = cleanIssueNotes(vFlags, vIssueNotes);
      }
      if (vOverride.length && !vKeptNotes) { return NextResponse.json({ error: vOverride[0].text, price_flags: vFlags }, { status: 409 }); }
      if (vFlagged && vResolution.length < 10 && (vPC.resolution_cleared || String(vPC.bill && vPC.bill.price_resolved_note || '').trim().length < 10)) {
        return NextResponse.json({ error: 'The Hub\'s price check flagged this bill — write how you resolved it (at least a sentence) before validating.', price_flags: vPC.check.flags }, { status: 409 });
      }
      var vPatch = { validation_status: 'validated', validated_by: userId, validated_at: new Date().toISOString(),
        validation_notes: vNotes, updated_at: new Date().toISOString() };
      if (shipmentValidation) {
        const ready = await db.rpc('hub_shipping_bill_guard_installed');
        if (ready.error || ready.data !== true) return NextResponse.json({ error: 'The one-bill-per-release check is unavailable. Install the shipping bill validation update before validating.' }, { status: 503 });
        vPatch.price_check = vPC.check;
      }
      if (vFlagged && vResolution.length >= 10) { vPatch.price_resolved_note = vResolution; vPatch.price_resolved_by = userId; vPatch.price_resolved_at = new Date().toISOString(); }
      if (vDir !== vb2.data.shipment_direction) { vPatch.shipment_direction = vDir; vPatch.direction_source = 'validator'; }
      if (vType !== vb2.data.bill_type) { vPatch.bill_type = vType; vPatch.bill_type_source = 'validator'; }
      if (vRefTyped) { vPatch.warehouse_reference = vRefTyped; }
      if (String(body.attachment_path || '').trim()) { vPatch.validation_attachment_path = String(body.attachment_path).trim().substring(0, 300); }
      // v55.83-AJH (Max 24 Dec: "was this overcharge given to the customer, or did we eat this charge?") — a bill above its estimate is
      // validated only with that answer, given on the extra the person had on the screen (extra_cents). The answer is saved first: a bill is
      // never left validated with the question lost.
      var vXBill = Object.assign({}, vb2.data, { bill_type: vType, shipment_direction: vDir, price_check: vPC && vPC.check ? vPC.check : vb2.data.price_check });
      var vXAns = await checkAnswer(db, vXBill, body.extra_answer, body.extra_cents);
      if (vXAns.stop) { return NextResponse.json({ error: vXAns.stop.error, extra_needed: true, price_check: vXBill.price_check }, { status: vXAns.stop.status }); }
      if (vXAns.given) {
        var vXSaved = await saveAnswer(db, vXBill, vXAns.given, { id: userId, name: await personName(userId) });
        if (vXSaved.error) { return NextResponse.json({ error: vXSaved.error, extra_needed: true, price_check: vXBill.price_check }, { status: vXSaved.status || 400 }); }
        await auditExtra(body.id, vXSaved, true);
      }
      const hadFlag = vb2.data.price_check_status === 'flagged' && !vb2.data.price_resolved_at;
      const work = vb2.data.validation_status !== 'validated'
        ? billWork(vb2.data, hadFlag ? 'Resolved price flag and validated bill' : 'Validated bill', body.work_feed?.task !== 'bill_flags' || hadFlag)
        : undefined;
      const update = db.from('vendor_bills').update(vPatch).eq('id', body.id);
      if (work) {
        if (vb2.data.validation_status == null) update.is('validation_status', null);
        else update.eq('validation_status', vb2.data.validation_status);
      }
      var vUp = await update.select('id').maybeSingle();
      if (vUp.error && /HUB_SHIPPING_BILL:/.test(vUp.error.message)) return NextResponse.json({ error: vUp.error.message.replace(/^.*HUB_SHIPPING_BILL:\s*/, '') }, { status: 409 });
      if (zyNeedsSql(vUp.error)) { return NextResponse.json({ error: ZY_SQL_WORDS }, { status: 409 }); } // v55.83-ZY
      if (vUp.error && /bill_type|direction_source/.test(vUp.error.message || '')) { return NextResponse.json({ error: 'The bill type cannot be stored yet — run sql/v55-83-RP-bill-type.sql in Supabase, then validate again.' }, { status: 400 }); }
      if (vUp.error) { throw new Error(vUp.error.message); }
      if (!vUp.data) return NextResponse.json({ error: 'This bill changed while it was being validated. Reload it before trying again.' }, { status: 409 });
      await db.from('vendor_bill_events').insert({ bill_id: body.id, kind: 'validated', actor_id: userId,
        details: { checks: { matches_records: true, goods_received: true, charges_accurate: true }, notes: vNotes, attachment_path: vPatch.validation_attachment_path || null,
          warehouse_reference: vPatch.warehouse_reference || null, system_match: body.system_match || null, issue_notes: vKeptNotes || undefined, order_override: vOverride.length ? vOverride.map(function (f) { return f.text; }) : undefined,
          // AEL — each issue's answer (who, when, issue, decision, why) and what this validation changed, for the Warehouse check and the wire
          issue_decisions: vDecRows || undefined,
          changed: { shipment_direction: vDir !== vb2.data.shipment_direction ? { from: vb2.data.shipment_direction || null, to: vDir } : undefined, bill_type: vType !== vb2.data.bill_type ? { from: vb2.data.bill_type || null, to: vType } : undefined } } });
      try { await db.from('vendor_bills').update({ validation_draft: null }).eq('id', body.id); } catch (eVD) { /* RU SQL not run */ } // RU — the draft is done
      await audit(db, userId, 'bill_validated', 'vendor_bill', body.id, { notes: vNotes, shipment_direction: vDir, direction_was: vb2.data.shipment_direction || null, bill_type: vType, bill_type_was: vb2.data.bill_type || null, bill_type_source_was: vb2.data.bill_type_source || null, price_check: vPC && vPC.check ? vPC.check.status : null, price_flags: vFlagged ? vPC.check.flags.map(function (f) { return f.text; }) : undefined, price_resolution: vFlagged ? (vResolution || vPC.bill.price_resolved_note) : undefined, issue_notes: vKeptNotes || undefined, order_override: vOverride.length ? vOverride.map(function (f) { return f.text; }) : undefined, issue_decisions: vDecRows ? vDecRows.length : undefined }, work); // v55.83-QI / RO · AEF
      // AEL — the audit trail: one line per issue (who, when, issue, decision, note)
      if (vDecRows) {
        for (var vDi = 0; vDi < vDecRows.length; vDi++) {
          var vDr = vDecRows[vDi];
          await audit(db, userId, 'bill_issue_decision', 'vendor_bill', body.id, { issue: vDr.issue, issue_text: vDr.text, code: vDr.code, decision: vDr.decision, note: vDr.note, decided_by: vDr.by, decided_by_name: vDr.by_name, decided_at: vDr.at, figures: vDr.figures || undefined, with_validation: true });
        }
      }
      // Max 5 Dec — a validated freight bill whose line names exactly one warehouse load is linked to that load by the Hub itself
      // (inbound-autolink-server.js: the manual cost-mapping save, payroll never, nothing overwritten). Never blocks the validation.
      var autoLinkVB = await inboundAutoLinkAfterValidation(dbFullZD, body.id, process.env);
      return NextResponse.json({ ok: true, validated: true, agreed: vAgreed, inbound_autolink: { linked: autoLinkVB.linked || 0 } });
    }
    if (action === 'reopen_validation') {
      var rNote = String(body.reason || '').trim();
      if (rNote.length < 5) { return NextResponse.json({ error: 'Say why the validation is being reopened — it goes on the audit trail.' }, { status: 400 }); }
      // v55.83-RO — a bill on a wire that was already SENT keeps the validation it was paid on
      var wOnR = await openWireOf(db, body.id);
      if (wOnR && wOnR.status === 'sent') { return NextResponse.json({ error: 'This bill is on wire ' + wOnR.label + ', which was already SENT — its validation cannot be reopened now.' }, { status: 409 }); }
      var rUp = await db.from('vendor_bills').update({ validation_status: 'pending', updated_at: new Date().toISOString() }).eq('id', body.id).select('id').maybeSingle();
      if (rUp.error) { throw new Error(rUp.error.message); }
      if (!rUp.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      await db.from('vendor_bill_events').insert({ bill_id: body.id, kind: 'validation_reopened', actor_id: userId, details: { reason: rNote.substring(0, 500) } });
      await audit(db, userId, 'bill_validation_reopened', 'vendor_bill', body.id, { reason: rNote.substring(0, 300), on_wire: wOnR ? wOnR.label : null }); // v55.83-RO
      return NextResponse.json({ ok: true });
    }

    // ── dispute_bill: a dispute without a ticket does not exist (Max). Creates
    // a hub ticket with owner + follow-up date; the bill leaves payable totals.
    if (action === 'dispute_bill') {
      var dReason = String(body.reason || '').trim();
      if (dReason.length < 10) { return NextResponse.json({ error: 'A dispute needs a real reason (at least a sentence).' }, { status: 400 }); }
      var dLong = tooLong(dReason, 'The reason'); if (dLong) { return NextResponse.json({ error: dLong }, { status: 400 }); } // v55.83-AMH
      var dBill = await db.from('vendor_bills').select('id, vendor_name, bill_number, total_amount, due_date, record_status, disputed').eq('id', body.id).maybeSingle();
      if (dBill.error || !dBill.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (dBill.data.disputed === true) { return NextResponse.json({ error: 'Already disputed — work the existing ticket.' }, { status: 409 }); }
      var fup = /^\d{4}-\d{2}-\d{2}$/.test(String(body.follow_up_date || '')) ? body.follow_up_date : new Date(Date.now() + 7 * 864e5).toISOString().substring(0, 10);
      var tnum = 'BILL-' + new Date().toISOString().substring(0, 10).replace(/-/g, '') + '-' + Math.floor(Math.random() * 900 + 100);
      var tIns = await db.from('tickets').insert({
        ticket_number: tnum,
        title: '⚠ DISPUTED BILL: ' + dBill.data.vendor_name + (dBill.data.bill_number ? ' · ' + dBill.data.bill_number : '') + ' — $' + (Number(dBill.data.total_amount) || 0).toFixed(2),
        description: 'DISPUTED VENDOR BILL\nVendor: ' + dBill.data.vendor_name + '\nBill #: ' + (dBill.data.bill_number || '—') + '\nAmount: $' + (Number(dBill.data.total_amount) || 0).toFixed(2) + '\nDue: ' + (dBill.data.due_date || '—')
          + '\n\nREASON FOR DISPUTE:\n' + dReason
          + '\n\nRULES (per Max): this dispute must have active follow-up. Record every action taken on this ticket. Follow-up due: ' + fup + '. No dispute sits unresolved without progress.',
        priority: 'high', status: 'New', assigned_to: body.assigned_to || userId, created_by: userId, due_date: fup,
      }).select('id').single();
      if (tIns.error) { return NextResponse.json({ error: 'Could not create the dispute ticket: ' + tIns.error.message }, { status: 500 }); }
      var dUp = await db.from('vendor_bills').update({ disputed: true, dispute_ticket_id: tIns.data.id, dispute_reason: dReason, updated_at: new Date().toISOString() }).eq('id', body.id);
      if (dUp.error) { throw new Error(dUp.error.message); }
      // v55.83-AEL — disputed from under one issue of the validation box: the same dispute (ticket, rules), plus which issue it was
      var dIssue = body.issue && typeof body.issue === 'object' ? { key: String(body.issue.key || '').substring(0, 300), code: String(body.issue.code || '').substring(0, 60), issue: String(body.issue.title || '').substring(0, 200), text: String(body.issue.text || '').substring(0, 300) } : null;
      await db.from('vendor_bill_events').insert({ bill_id: body.id, kind: 'disputed', actor_id: userId, details: { reason: dReason, ticket: tnum, follow_up: fup, assigned_to: body.assigned_to || userId, issue: dIssue || undefined } });
      if (dIssue) { await audit(db, userId, 'bill_issue_decision', 'vendor_bill', body.id, { issue: dIssue.issue, issue_text: dIssue.text, code: dIssue.code, decision: 'disputed', note: dReason, decided_by: userId, decided_at: new Date().toISOString(), ticket: tnum }); }
      return NextResponse.json({ ok: true, ticket_number: tnum });
    }
    if (action === 'resolve_dispute') {
      var resNote = String(body.resolution || '').trim();
      if (resNote.length < 10) { return NextResponse.json({ error: 'Record HOW the dispute was resolved — it goes on the audit trail.' }, { status: 400 }); }
      var rb = await db.from('vendor_bills').select('id, disputed, dispute_ticket_id').eq('id', body.id).maybeSingle();
      if (rb.error || !rb.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (rb.data.disputed !== true) { return NextResponse.json({ error: 'This bill is not disputed.' }, { status: 409 }); }
      var ru = await db.from('vendor_bills').update({ disputed: false, updated_at: new Date().toISOString() }).eq('id', body.id);
      if (ru.error) { throw new Error(ru.error.message); }
      if (rb.data.dispute_ticket_id) {
        try { await db.from('tickets').update({ status: 'Resolved' }).eq('id', rb.data.dispute_ticket_id); } catch (eT) {}
      }
      await db.from('vendor_bill_events').insert({ bill_id: body.id, kind: 'dispute_resolved', actor_id: userId, details: { resolution: resNote.substring(0, 800) } });
      return NextResponse.json({ ok: true });
    }

    // ── due_through: "how much do we owe through <date>" — instant, complete,
    // by vendor, disputed excluded, validated/pending split, no double-counting.
    if (action === 'due_through') {
      var thru = /^\d{4}-\d{2}-\d{2}$/.test(String(body.through || '')) ? body.through : new Date().toISOString().substring(0, 10);
      var LT = await loadBills(db);
      var all = decorate(LT.bills, LT.pays, LT.credits);
      // v55.83-QR (Max, Nov 8 00:41: "able to request amount of bills due for a
      // specific vendor up to a certain period of time") — optional vendor
      // filter, exact name (case/space-insensitive) so a pick never fuzzes
      // into a different vendor. Same isPayable gate — money math unchanged.
      var vendQ = String(body.vendor || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (vendQ) { all = all.filter(function (b) { return String(b.vendor_name || '').trim().toLowerCase().replace(/\s+/g, ' ') === vendQ; }); }
      var due = all.filter(function (b) { return isPayable(b) && (b.due_date || b.bill_date) <= thru; })
        .sort(function (a, b2) { return String(a.due_date || a.bill_date).localeCompare(String(b2.due_date || b2.bill_date)); });
      var disputedExcluded = all.filter(function (b) { return b.record_status === 'active' && b.disputed === true && b.open > 0.005 && (b.due_date || b.bill_date) <= thru; });
      var byVendor = {};
      var total = 0; var validatedOpen = 0; var pendingOpen = 0;
      due.forEach(function (b) {
        total = Math.round((total + b.open) * 100) / 100;
        if (b.validation_status === 'validated') { validatedOpen = Math.round((validatedOpen + b.open) * 100) / 100; } else { pendingOpen = Math.round((pendingOpen + b.open) * 100) / 100; }
        var k = b.vendor_name || '?';
        if (!byVendor[k]) { byVendor[k] = { vendor: k, open: 0, count: 0 }; }
        byVendor[k].open = Math.round((byVendor[k].open + b.open) * 100) / 100; byVendor[k].count++;
      });
      var todayDT = new Date().toISOString().substring(0, 10);
      var overdueNow = 0; due.forEach(function (b) { if ((b.due_date || b.bill_date) < todayDT) { overdueNow = Math.round((overdueNow + b.open) * 100) / 100; } });
      return NextResponse.json({ ok: true, marker: API_BUILD_MARKER, through: thru, vendor: vendQ ? (due[0] ? due[0].vendor_name : body.vendor) : null,
        overdue_now: overdueNow, not_yet_due: Math.round((total - overdueNow) * 100) / 100,
        total_owed: total, bill_count: due.length,
        validated_open: validatedOpen, pending_validation_open: pendingOpen,
        by_vendor: Object.values(byVendor).sort(function (a, b2) { return b2.open - a.open; }),
        bills: due.map(function (b) { return { id: b.id, vendor: b.vendor_name, bill_number: b.bill_number, bill_date: b.bill_date, due_date: b.due_date || b.bill_date, total: Math.round((Number(b.total_amount) || 0) * 100) / 100, paid: b.paid, open: b.open, validation: b.validation_status, status: b.status, category: b.category || null }; }),
        disputed_excluded: disputedExcluded.map(function (b) { return { vendor: b.vendor_name, bill_number: b.bill_number, open: b.open, reason: b.dispute_reason }; }) });
    }

    // ── bill_events: the audit trail for one bill
    if (action === 'bill_events') {
      var ev = await db.from('vendor_bill_events').select('kind, actor_id, details, created_at').eq('bill_id', body.id).order('created_at', { ascending: true });
      if (ev.error) { throw new Error(ev.error.message); }
      return NextResponse.json({ ok: true, events: ev.data || [] });
    }

    // ── extract_bill: read a photographed/PDF bill with the same AI the hub
    // already uses (Anthropic). The model PROPOSES; parseBillExtraction
    // disciplines (invalid dates/amounts become null, never guessed); the
    // HUMAN confirms in the form before anything is saved.
    // ── v55.83-QG (Max 12:19: "can we import multiple documents at the same
    //    time... check for duplicates or previously paid.. still have a human
    //    validation column") — ONE file in, ONE pending-validation bill out,
    //    called once per file by the multi-import queue. Same discipline as
    //    the email-in path: extraction never guesses, exact vendor+number
    //    duplicates are SKIPPED (reported), same-vendor same-amount near-date
    //    look-alikes are CREATED with a loud ⚠ note naming the suspect (and
    //    whether that one is already PAID) — a human decides, always.
    if (action === 'ingest_bill_file') {
      var gB64 = String(body.file_base64 || '');
      var gType = String(body.media_type || '');
      var gName = String(body.filename || 'bill').replace(/[^a-zA-Z0-9._-]/g, '_').substring(0, 60);
      if (!gB64 || !gType) { return NextResponse.json({ error: 'file_base64 and media_type required.' }, { status: 400 }); }
      // v55.83-VV — a PDF's bill is taken from its bill pages only; the WHOLE file is still stored below, unchanged
      var gRead = await readBillFromBase64(gB64, gType, { billPagesOnly: true, pageCount: typeof body.page_count === 'number' ? body.page_count : null });
      if (gRead.error) { return NextResponse.json({ ok: true, skipped: true, file: gName, reason: gRead.error }); }
      // v55.83-VV (Codex 21:08) — when the pages could not be confirmed (unclear, a second bill in the file, a release that
      // disagrees) NO bill is made here: several-files import has nobody looking at the pages. The file goes through the
      // one-file Import instead, where the pages are shown and the person must confirm before saving. Nothing is stored.
      if (gRead.needs_review === true) { return NextResponse.json({ ok: true, skipped: true, pages_need_review: true, pages: gRead.pages || null, file: gName, reason: 'NOT imported — ' + ((gRead.pages && gRead.pages.words) || 'the pages of this file could not be confirmed') + ' Import this file ON ITS OWN (Import, pick only this file): the pages are shown there and you confirm them before saving.' }); }
      var gD = gRead.draft;
      // v55.83-QH (Max 12:26) — ONE shared duplicate radar (lib): hard
      // vendor+number duplicates SKIP; shared reference/release/container
      // tokens, same amount near-date, and same vendor+date all WARN loudly
      // (incl. already-PAID), and the bill is still created for a human.
      var gVerdict = await billDupVerdict(db, gD);
      if (gVerdict.skip) { return NextResponse.json({ ok: true, skipped: true, file: gName, reason: gVerdict.skip }); }
      var gWarn = gVerdict.warn;
      var gCat = gD.category || null; var gProv = {};
      if (!gCat) { // v55.83-WX — the bill rules first (with the lines read from the file), then the vendor memory
        try {
          var gPick = await categoryForNewBill(db, { vendor_name: gD.vendor_name || '', total_amount: gD.total_amount, currency: 'USD', wave_business_id: US_WAVE_BUSINESS_ID, bill_number: gD.bill_number, notes: gD.notes || '',
            bill_type: gD.bill_type || null, release_number: gD.release_number || null }, gD.lines || []);
          gCat = gPick.category || null; gProv = provenanceFields(gPick, gPick.ready);
        } catch (eGC) { gCat = null; gProv = {}; }
      }
      var gPath = 'pv/upload-' + Date.now() + '-' + Math.floor(Math.random() * 1e6) + '-' + gName;
      var gUpErr = null;
      try {
        var gUp = await db.storage.from('bills-private').upload(gPath, Buffer.from(gB64, 'base64'), { contentType: gType, upsert: false });
        if (gUp.error) { gUpErr = gUp.error.message; }
      } catch (eGU) { gUpErr = (eGU && eGU.message) || 'upload failed'; }
      var gIns = await insertImportedBill(db, Object.assign({
        vendor_name: gD.vendor_name || ('UNREAD VENDOR (file ' + gName + ')'),
        bill_number: gD.bill_number, bill_date: gD.bill_date || new Date().toISOString().substring(0, 10),
        due_date: gD.due_date, total_amount: gD.total_amount || 0.01,
        category: gCat, currency: 'USD', wave_business_id: US_WAVE_BUSINESS_ID,
        notes: ((gWarn ? gWarn + ' · ' : '') + 'Imported from file ' + gName +
                ((gRead.pages && gRead.pages.words && gRead.problems.indexOf(gRead.pages.words) < 0) ? ' · ' + gRead.pages.words : '') + // v55.83-VV — which pages the bill was taken from
                (gRead.problems.length ? ' · READER FLAGS: ' + gRead.problems.join(' ') : '')).substring(0, 900),
        validation_status: 'pending',
        attachment_path: gUpErr ? null : gPath,
        created_by: userId,
      }, gProv), gD, { askWarehouse: true, actorId: userId }); // v55.83-RP — type / release / direction sorted on import; WX — where the category came from
      if (gIns.error) { return NextResponse.json({ ok: true, skipped: true, file: gName, reason: gIns.error.message }); }
      try { await db.from('vendor_bill_events').insert({ bill_id: gIns.data.id, kind: 'file_ingested', actor_id: userId, details: { file: gName, reader_flags: gRead.problems, duplicate_warning: gWarn, attachment_stored: !gUpErr, pages: gRead.pages || null, pages_need_review: gRead.needs_review === true, sorted: gIns.sorted || null, price_check: gIns.price_check || null, price_flags: gIns.price_flags || [] } }); } catch (eGE) {}
      await audit(db, userId, 'bill_imported_from_file', 'vendor_bill', gIns.data.id, { file: gName, duplicate_warning: gWarn }); // v55.83-QI
      return NextResponse.json({ ok: true, created: true, id: gIns.data.id, file: gName,
        vendor: gD.vendor_name || null, amount: gD.total_amount || null,
        duplicate_warning: gWarn, reader_flags: gRead.problems, pages: gRead.pages || null, pages_need_review: gRead.needs_review === true, lines_read: gIns.lines_saved || 0, price_check: gIns.price_check || null, price_flags: gIns.price_flags || [] });
    }

    // ── v55.83-RQ — bill lines, price rules, reports ───────────────────────
    if (action === 'bill_lines') {
      // RV — refresh the check first (an older check has no organized columns; rules may have changed since)
      var blMgr = await assertPermission(db, userId, 'bills.manage', req);
      var blFresh = null;
      try { blFresh = await runPriceCheck(db, body.id, null, { actorId: userId, readOnly: !(blMgr && blMgr.ok === true), askWarehouse: !!(blMgr && blMgr.ok === true) }); } catch (eBP) { blFresh = null; } // review #14 — a viewer only reads
      var blB = await db.from('vendor_bills').select('*').eq('id', body.id).maybeSingle();
      if (blB.error || !blB.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      var blL = await loadLines(db, body.id);
      if (blL.error) { return NextResponse.json({ ok: true, sql_missing: true, lines: [], note: 'Bill lines need sql/v55-83-RQ-bill-lines-price-rules.sql.' }); }
      var blCR = commissionRuleFor(await loadCommissionRules(db), blB.data.vendor_name);
      var blCheck = blFresh && blFresh.ok && blFresh.unsaved && (blB.data.validation_status !== 'validated' || !blB.data.price_check) ? blFresh.check : (blB.data.price_check || null); // RY — a bill validated before price checks existed shows today's check (not saved)
      return NextResponse.json({ ok: true, can_manage: !!(blMgr && blMgr.ok === true), lines: blL.lines,
        bill: { vendor_name: blB.data.vendor_name, bill_number: blB.data.bill_number, bill_date: blB.data.bill_date, release_number: blB.data.release_number, other_reference: blB.data.other_reference, notes: blB.data.notes, validation_status: blB.data.validation_status, record_status: blB.data.record_status }, commission_rule: blCR, price_check: blCheck, price_check_status: blCheck ? blCheck.status : (blB.data.price_check_status || null),
        price_resolved_note: blB.data.price_resolved_note || null, locked: blB.data.validation_status === 'validated', attachment_path: blB.data.attachment_path || null, validation_draft: blB.data.validation_draft || null, default_direction: usualDirection(defaultDirectionFor(await loadCommissionRules(db), blB.data.vendor_name), blB.data.release_number), suggested_direction: suggestInbound(await loadPriceRules(db), blB.data) });
    }
    // v55.83-RU (Max, Nov 9 21:48: "please save entries when we validate even if we have not yet fully validated. such as just
    // entering the type or the direction") — the type and direction are saved on the bill at once (audited); the ticks and
    // notes are kept as a DRAFT (validation_draft) until "Mark validated" — a draft never counts as validated.
    if (action === 'save_validation_progress') {
      var vpB = await db.from('vendor_bills').select('*').eq('id', body.id).maybeSingle();
      if (vpB.error || !vpB.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (vpB.data.record_status !== 'active') { return NextResponse.json({ error: 'This bill is void.' }, { status: 409 }); }
      if (vpB.data.validation_status === 'validated') { return NextResponse.json({ error: 'This bill is already validated — reopen its validation to change it.' }, { status: 409 }); }
      var vpPatch = {}; var vpChanged = {};
      var vpT = String(body.bill_type || '').toLowerCase();
      if (vpT && !BILL_TYPE_LABEL[vpT]) { return NextResponse.json({ error: 'Unknown bill type.' }, { status: 400 }); }
      if (vpT && vpT !== vpB.data.bill_type) { vpPatch.bill_type = vpT; vpPatch.bill_type_source = 'manual'; vpChanged.bill_type = { from: vpB.data.bill_type || null, to: vpT }; }
      var vpD = String(body.shipment_direction || '').toLowerCase();
      if (vpD && BILL_DIRECTIONS.indexOf(vpD) < 0) { return NextResponse.json({ error: 'Pick what the bill is for: inbound, outbound or operational.' }, { status: 400 }); }
      if (vpD && vpD !== vpB.data.shipment_direction) { vpPatch.shipment_direction = vpD; vpPatch.direction_source = 'manual'; vpChanged.shipment_direction = { from: vpB.data.shipment_direction || null, to: vpD }; }
      var vpDr = body.draft && typeof body.draft === 'object' ? body.draft : null;
      var vpWarn = null;
      var vpLong = vpDr ? tooLongIn(vpDr) : ''; if (vpLong) { return NextResponse.json({ error: vpLong }, { status: 400 }); } // v55.83-AMH
      if (vpDr) {
        var ckD = vpDr.checks || {};
        vpPatch.validation_draft = { checks: { matches_records: ckD.matches_records === true, goods_received: ckD.goods_received === true, charges_accurate: ckD.charges_accurate === true },
          notes: String(vpDr.notes || ''), price_resolution: String(vpDr.price_resolution || ''),
          price_notes: (function (pn) { var o = {}; if (pn && typeof pn === 'object' && !Array.isArray(pn)) { Object.keys(pn).slice(0, 60).forEach(function (k) { o[String(k).substring(0, 300)] = String(pn[k] == null ? '' : pn[k]); }); } return o; })(vpDr.price_notes), // v55.83-AEF
          // Max 24 Dec 2026: the wire's “Validate now” window has no box for this number and sends none: the one typed in Bills is kept
          warehouse_reference: String((Object.prototype.hasOwnProperty.call(vpDr, 'warehouse_reference') ? vpDr : vpB.data.validation_draft || {}).warehouse_reference || '').substring(0, 120),
          extra_answer: vpDr.extra_answer && typeof vpDr.extra_answer === 'object' ? { answer: String(vpDr.extra_answer.answer || '').substring(0, 10), amount: String(vpDr.extra_answer.amount || '').substring(0, 20), invoice_number: String(vpDr.extra_answer.invoice_number || '').substring(0, 40), note: String(vpDr.extra_answer.note || '').substring(0, 500) } : null, // v55.83-AJH
          by: userId, by_name: null, at: new Date().toISOString() };
        try { var vpU = await db.from('users').select('name').eq('id', userId).maybeSingle(); vpPatch.validation_draft.by_name = (vpU && vpU.data && vpU.data.name) || null; } catch (eVU) { /* name is a nicety */ }
        // v55.83-AEL — each issue's ✓ Validated / ✗ Disputed answer, stamped with who gave it and when (an unchanged answer keeps its first stamp)
        var vpPrevDec = vpB.data.validation_draft && typeof vpB.data.validation_draft === 'object' ? vpB.data.validation_draft.issue_decisions : null;
        vpPatch.validation_draft.issue_decisions = stampDecisions(vpPrevDec, vpDr.issue_decisions, { by: userId, by_name: vpPatch.validation_draft.by_name, at: vpPatch.validation_draft.at });
      }
      if (!Object.keys(vpPatch).length) { return NextResponse.json({ ok: true, saved: [] }); }
      var vpUp = await db.from('vendor_bills').update(vpPatch).eq('id', body.id).select('id').maybeSingle();
      if (vpUp.error && /validation_draft/.test(vpUp.error.message || '')) {
        delete vpPatch.validation_draft; vpWarn = 'type and direction saved; the ticks and notes are kept only after sql/v55-83-RU-validation-progress.sql is run';
        vpUp = Object.keys(vpPatch).length ? await db.from('vendor_bills').update(vpPatch).eq('id', body.id).select('id').maybeSingle() : { data: { id: body.id } };
      }
      if (vpUp.error && /HUB_EXACT_DUPLICATE/.test(vpUp.error.message || '')) { throw new Error(vpUp.error.message); }
      if (zyNeedsSql(vpUp.error)) { return NextResponse.json({ error: ZY_SQL_WORDS }, { status: 409 }); } // v55.83-ZY // v55.83-WZ — plain 409 (catch below), nothing saved
      if (vpUp.error) { return NextResponse.json({ error: vpUp.error.message }, { status: 500 }); }
      let progressPriceCheck;
      if (Object.keys(vpChanged).length) {
        await audit(db, userId, 'bill_validation_progress_saved', 'vendor_bill', body.id, vpChanged);
        if (vpChanged.bill_type || vpChanged.shipment_direction) progressPriceCheck = await runPriceCheck(db, body.id, null, { actorId: userId, askWarehouse: true });
      }
      return NextResponse.json({ ok: true, saved: Object.keys(vpChanged).concat(vpPatch.validation_draft ? ['draft'] : []), warning: vpWarn || undefined, price_check: progressPriceCheck?.check, resolution_cleared: progressPriceCheck?.resolution_cleared });
    }
    if (action === 'save_lines') {
      var slB = await db.from('vendor_bills').select('*').eq('id', body.id).maybeSingle();
      if (slB.error || !slB.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (slB.data.record_status !== 'active') { return NextResponse.json({ error: 'This bill is void.' }, { status: 409 }); }
      var slW = await openWireOf(db, body.id);
      if (slW && slW.status === 'sent') { return NextResponse.json({ error: 'This bill is on wire ' + slW.label + ', which was already SENT — its lines cannot change now.' }, { status: 409 }); }
      var slR = await saveBillLines(db, slB.data, Array.isArray(body.lines) ? body.lines : [], 'manual', userId);
      if (!slR.ok) { return NextResponse.json({ error: slR.error + (slR.sql_missing ? ' — run sql/v55-83-RQ-bill-lines-price-rules.sql.' : '') }, { status: slR.status || 500 }); }
      var slPC = await runPriceCheck(db, body.id, null, { actorId: userId, askWarehouse: true });
      const priceCleared = body.work_feed?.task === 'bill_flags' && slB.data.price_check_status === 'flagged' &&
        !slB.data.price_resolved_at && slPC?.ok && !slPC.unsaved && slPC.check?.status === 'ok';
      await audit(db, userId, 'bill_lines_saved', 'vendor_bill', body.id, { lines: slR.lines.length, commission_vendor: slR.commission_rule ? slR.commission_rule.vendor_match : null },
        billWork(slB.data, priceCleared ? 'Cleared price flag' : 'Saved bill lines', priceCleared));
      return NextResponse.json({ ok: true, lines: slR.lines, price_check: slPC && slPC.check ? slPC.check : null });
    }
    if (action === 'price_check') {
      const shippingIssue = String(body.shipping_issue || '').trim().slice(0, 500);
      if (body.shipping_issue != null && shippingIssue.length < 10) return NextResponse.json({ error: 'Describe the shipping issue in at least 10 characters.' }, { status: 400 });
      const opts = { actorId: userId, shippingIssue, askWarehouse: true };
      if (body.warehouse_reference != null) opts.shippingFields = { warehouse_reference: String(body.warehouse_reference).trim().slice(0, 120) };
      var pcX = await runPriceCheck(db, body.id, null, opts);
      if (!pcX.ok) { return NextResponse.json({ error: pcX.error + (pcX.sql_missing ? ' — run sql/v55-83-RQ-bill-lines-price-rules.sql.' : '') }, { status: 400 }); }
      if (shippingIssue && !pcX.unsaved) await audit(db, userId, 'bill_shipping_flagged', 'vendor_bill', body.id, { reason: shippingIssue });
      return NextResponse.json({ ok: true, price_check: pcX.check, resolution_cleared: pcX.resolution_cleared === true });
    }
    // Inbound trucking bills (Max 20 Dec): the warehouse check from the validation panel — load found and received, bonded, usual
    // amount, billed twice. look_up = the person asked the warehouse for the bill's load numbers first (the Warehouse check's own
    // look-up: it reads the warehouse and stores what comes back in the Hub's copy). The check is saved on the bill only when the bill
    // itself is already marked trucking + inbound; otherwise it is shown, not saved (the type / direction are saved when validating).
    if (action === 'inbound_check') {
      var icB = await db.from('vendor_bills').select('*').eq('id', body.id).maybeSingle();
      if (icB.error || !icB.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (icB.data.record_status !== 'active') { return NextResponse.json({ error: 'Only an active bill can be checked.' }, { status: 409 }); }
      var icFields = { bill_type: 'trucking', shipment_direction: 'inbound' };
      if (body.warehouse_reference != null) { icFields.warehouse_reference = String(body.warehouse_reference).trim().slice(0, 120); }
      var icBill = Object.assign({}, icB.data, icFields);
      if (!isInboundTruckingBill(icBill)) { return NextResponse.json({ error: 'This vendor’s bills are not part of the inbound trucking check.' }, { status: 409 }); }
      var icLook = null;
      if (body.look_up === true) {
        // code review 20 Dec: asking the warehouse writes the Hub's copy of the receipts and calls the warehouse host — the same right as the
        // Warehouse check's own Recheck (Warehouse check: Validate), and once a minute per bill at most. Without it the check still runs on the Hub's copy.
        var icGate = await assertPermission(db, userId, 'bills.weight_check.validate', req);
        var icRecent = null;
        if (icGate && icGate.ok === true) { icRecent = await db.from('hub_audit_log').select('id').eq('action', 'bill_inbound_load_lookup').eq('entity_id', String(body.id)).gte('at', new Date(Date.now() - 60000).toISOString()).limit(1); }
        if (!icGate || icGate.ok !== true) { icLook = { ok: false, asked: [], error: 'asking the warehouse needs "Warehouse check: Validate"' }; }
        else if (icRecent && !icRecent.error && (icRecent.data || []).length) { icLook = { ok: false, asked: [], error: 'the warehouse was asked for this bill less than a minute ago — wait a minute' }; }
        else {
          try { icLook = await lookUpInboundLoads(db, process.env, userId, icBill); } catch (eIL) { icLook = { ok: false, asked: [], error: (eIL && eIL.message) || 'The warehouse could not be read.' }; }
          await audit(db, userId, 'bill_inbound_load_lookup', 'vendor_bill', body.id, { asked: icLook.asked || [], ok: icLook.ok === true, run_id: icLook.run_id || null, counts: icLook.counts || null, error: icLook.error || null });
        }
      }
      // saved when the bill itself is in the check: marked trucking + inbound, or not marked yet and its vendor has the usual inbound-load
      // amounts under Price rules (then checked as it stands, plus the load number typed here)
      var icStored = inboundCheckScope(icB.data, await loadPriceRules(db));
      var icSaved = (icStored === 'inbound' || icStored === 'assumed') && icB.data.validation_status !== 'validated';
      var icShip = icStored === 'assumed' ? (icFields.warehouse_reference != null ? { warehouse_reference: icFields.warehouse_reference } : {}) : icFields;
      var icPC = await runPriceCheck(db, body.id, null, { actorId: userId, shippingFields: icShip, readOnly: !icSaved, askWarehouse: true }); // never a second question: what the button just asked counts for the rest rule (readLoadFromWarehouse), also when nobody answered
      if (!icPC.ok) { return NextResponse.json({ error: icPC.error || 'The check could not run.', look_up: icLook }, { status: 400 }); }
      return NextResponse.json({ ok: true, price_check: icPC.check, inbound: (icPC.check && icPC.check.inbound) || null, look_up: icLook, saved: !icPC.unsaved, resolution_cleared: icPC.resolution_cleared === true });
    }
    if (action === 'price_rules_list') {
      var prL = await db.from('bill_price_rules').select('*').order('created_at', { ascending: false });
      if (prL.error) { return NextResponse.json({ ok: true, sql_missing: true, rules: [], commission_rules: [], note: 'Price rules need sql/v55-83-RQ-bill-lines-price-rules.sql.' }); }
      var crL = await db.from('bill_commission_rules').select('*').order('created_at', { ascending: true });
      return NextResponse.json({ ok: true, rules: prL.data || [], commission_rules: (crL && crL.data) || [], can_edit: await rulesGate() });
    }
    if (action === 'price_rule_save') {
      if (!(await rulesGate())) { return NextResponse.json({ error: 'Changing price rules needs “Bills: Price rules” — Settings → 🏦 Banking & Accounting Access.' }, { status: 403 }); }
      var ru = body.rule || {};
      var ruF = {
        vendor_match: String(ru.vendor_match || '').trim().substring(0, 120) || null,
        bill_type: BILL_TYPE_LABEL[String(ru.bill_type || '')] ? ru.bill_type : null,
        item_match: String(ru.item_match || '').trim().substring(0, 160) || null,
        unit: String(ru.unit || '').trim().toUpperCase().substring(0, 20) || null,
        expected_unit_price: ru.expected_unit_price === '' || ru.expected_unit_price == null ? null : Number(String(ru.expected_unit_price).replace(/[$,]/g, '')),
        expected_amount: ru.expected_amount === '' || ru.expected_amount == null ? null : Number(String(ru.expected_amount).replace(/[$,]/g, '')),
        tolerance_pct: ru.tolerance_pct === '' || ru.tolerance_pct == null ? 0 : Number(ru.tolerance_pct), // v55.83-VR (Max, Nov 20: "allowed diff in price rule is 0%") — a rule saved without a figure allows no difference
        applies_to: ru.applies_to === 'billed' ? 'billed' : 'cost',
        note: String(ru.note || '').trim().substring(0, 300) || null, updated_by: userId, updated_at: new Date().toISOString(),
      };
      if (!ruF.vendor_match && !ruF.bill_type && !ruF.item_match) { return NextResponse.json({ error: 'Say what the rule is for: a vendor, a bill type, or the product / service words.' }, { status: 400 }); }
      if (ruF.expected_unit_price == null && ruF.expected_amount == null) { return NextResponse.json({ error: 'Give the expected price — per unit, or a fixed amount.' }, { status: 400 }); }
      if ((ruF.expected_unit_price != null && !(ruF.expected_unit_price >= 0)) || (ruF.expected_amount != null && !(ruF.expected_amount >= 0))) { return NextResponse.json({ error: 'The expected price is not a number.' }, { status: 400 }); }
      if (!(ruF.tolerance_pct >= 0 && ruF.tolerance_pct <= 100)) { return NextResponse.json({ error: 'The allowed difference must be between 0 and 100 %.' }, { status: 400 }); }
      if (ruF.expected_unit_price != null && !ruF.item_match) { return NextResponse.json({ error: 'A per-unit price needs the product / service words (e.g. “Cambridge Seconds”).' }, { status: 400 }); }
      var ruR;
      if (ru.id) {
        var ruOld = await db.from('bill_price_rules').select('*').eq('id', ru.id).maybeSingle();
        ruR = await db.from('bill_price_rules').update(ruF).eq('id', ru.id).select('*').maybeSingle();
        if (!ruR.error) { await audit(db, userId, 'price_rule_changed', 'bill_price_rule', ru.id, { before: ruOld.data || null, after: ruF }); }
      } else {
        ruR = await db.from('bill_price_rules').insert(Object.assign({ created_by: userId }, ruF)).select('*').maybeSingle();
        if (!ruR.error) { await audit(db, userId, 'price_rule_created', 'bill_price_rule', ruR.data && ruR.data.id, ruF); }
      }
      if (ruR.error) { return NextResponse.json({ error: ruR.error.message + (/does not exist/.test(ruR.error.message) ? ' — run sql/v55-83-RQ-bill-lines-price-rules.sql.' : '') }, { status: 400 }); }
      var reN = await recheckOpenBills(db, { actorId: userId });
      return NextResponse.json({ ok: true, rule: ruR.data, rechecked: reN.checked, remaining: reN.remaining });
    }
    if (action === 'price_rule_off') {
      if (!(await rulesGate())) { return NextResponse.json({ error: 'Changing price rules needs “Bills: Price rules”.' }, { status: 403 }); }
      var offR = await db.from('bill_price_rules').update({ active: body.active === true, updated_by: userId, updated_at: new Date().toISOString() }).eq('id', body.id).select('id').maybeSingle();
      if (offR.error || !offR.data) { return NextResponse.json({ error: (offR.error && offR.error.message) || 'Rule not found.' }, { status: 400 }); }
      await audit(db, userId, body.active === true ? 'price_rule_turned_on' : 'price_rule_turned_off', 'bill_price_rule', body.id, {});
      var reN2 = await recheckOpenBills(db, { actorId: userId });
      return NextResponse.json({ ok: true, rechecked: reN2.checked, remaining: reN2.remaining });
    }
    if (action === 'commission_rule_save') {
      if (!(await rulesGate())) { return NextResponse.json({ error: 'Changing commission rules needs “Bills: Price rules”.' }, { status: 403 }); }
      var cru = body.rule || {};
      var crRate = Number(String(cru.rate_pct == null ? '' : cru.rate_pct).replace('%', '')) / 100;
      var crF = { vendor_match: String(cru.vendor_match || '').trim().substring(0, 120), rate: crRate, active: cru.active !== false, note: String(cru.note || '').trim().substring(0, 300) || null, updated_by: userId, updated_at: new Date().toISOString() };
      if (Object.prototype.hasOwnProperty.call(cru, 'default_direction')) { crF.default_direction = BILL_DIRECTIONS.indexOf(cru.default_direction) >= 0 ? cru.default_direction : null; } // RW
      if (!crF.vendor_match) { return NextResponse.json({ error: 'Which vendor bills cost + a commission?' }, { status: 400 }); }
      if (!(crF.rate > 0 && crF.rate < 1)) { return NextResponse.json({ error: 'The commission % must be between 0 and 100 (e.g. 12.5).' }, { status: 400 }); }
      var crR;
      if (cru.id) { crR = await db.from('bill_commission_rules').update(crF).eq('id', cru.id).select('*').maybeSingle(); }
      else { crR = await db.from('bill_commission_rules').insert(Object.assign({ created_by: userId }, crF)).select('*').maybeSingle(); }
      if (zyNeedsSql(crR.error)) { return NextResponse.json({ error: ZY_SQL_WORDS }, { status: 409 }); } // v55.83-ZY
      if (crR.error && /default_direction/.test(crR.error.message || '')) { return NextResponse.json({ error: 'The bills-direction setting needs sql/v55-83-RW-vendor-default-direction.sql — run it in Supabase, then save again.' }, { status: 400 }); }
      if (crR.error) { return NextResponse.json({ error: crR.error.message }, { status: 400 }); }
      await audit(db, userId, cru.id ? 'commission_rule_changed' : 'commission_rule_created', 'bill_commission_rule', crR.data && crR.data.id, crF);
      var reN3 = await recheckOpenBills(db, { actorId: userId });
      return NextResponse.json({ ok: true, rule: crR.data, rechecked: reN3.checked, remaining: reN3.remaining });
    }
    if (action === 'bill_reports') {
      var rpRange = periodRange(String(body.period || 'since_jun1'), body.today || null, { from: body.from, to: body.to });
      var rpL = await loadBills(db);
      var rpLines = [];
      try { rpLines = await fetchAll(function () { return db.from('vendor_bill_lines').select('bill_id, line_no, line_kind, description, item_key, qty, unit, unit_price, amount, cost_amount, commission_amount'); }); } catch (eRL2) { rpLines = []; }
      var linesBy = {}; rpLines.forEach(function (l) { (linesBy[l.bill_id] = linesBy[l.bill_id] || []).push(l); });
      var payBy = {}; var paidBy2 = {};
      (rpL.pays || []).forEach(function (p) { (payBy[p.bill_id] = payBy[p.bill_id] || []).push(p); if (p.voided !== true) { paidBy2[p.bill_id] = (paidBy2[p.bill_id] || 0) + (Number(p.amount) || 0); } });
      var rpCR = await loadCommissionRules(db);
      // bill types live on the bill rows (RP); loadBills may predate them — fetch them apart
      try { var tR = await fetchAll(function () { return db.from('vendor_bills').select('id, bill_type, shipment_direction'); }); var tBy = {}; tR.forEach(function (x) { tBy[x.id] = x; }); rpL.bills.forEach(function (b) { if (tBy[b.id]) { b.bill_type = tBy[b.id].bill_type; b.shipment_direction = tBy[b.id].shipment_direction; } }); } catch (eT) { /* RP not run */ }
      var commBills = rpL.bills.filter(function (b) { return !!commissionRuleFor(rpCR, b.vendor_name); });
      var inv = productInventory(commBills, linesBy, paidBy2, rpRange);
      var spend = spendReport(rpL.bills, linesBy, payBy, rpRange, { skip: function (b) { return !!commissionRuleFor(rpCR, b.vendor_name); } });
      var invTot = inv.reduce(function (a, r) { a.cost += r.cost; a.commission += r.commission; a.billed += r.billed; a.paid += r.paid; return a; }, { cost: 0, commission: 0, billed: 0, paid: 0 });
      ['cost', 'commission', 'billed', 'paid'].forEach(function (k) { invTot[k] = r2(invTot[k]); });
      var noLines = commBills.filter(function (b) { return b.record_status === 'active' && !(linesBy[b.id] || []).length && String(b.bill_date || '') >= rpRange.from && String(b.bill_date || '') <= rpRange.to; }).length;
      return NextResponse.json({ ok: true, range: rpRange, inventory: inv, inventory_totals: invTot, commission_bills_without_lines: noLines, spend: spend,
        commission_vendors: rpCR.map(function (c) { return { vendor: c.vendor_match, rate: Number(c.rate) }; }) });
    }

    if (action === 'extract_bill') {
      // v55.83-VV — body.pages = the pages a person picked ("use these pages instead"); body.page_count = pages counted in the browser
      var rd = await readBillFromBase64(String(body.file_base64 || ''), String(body.media_type || ''), { billPagesOnly: true, pages: body.pages != null ? body.pages : null, pageCount: typeof body.page_count === 'number' ? body.page_count : null });
      if (rd.error) { return NextResponse.json({ error: rd.error }, { status: rd.status || 500 }); }
      // v55.83-PJ — the document rarely names a category; the vendor's
      // REMEMBERED one is suggested (clearly marked, human still confirms).
      var sugg = null; var suggRule = null; var suggWhy = null;
      if (rd.draft && rd.draft.vendor_name && !rd.draft.category) { // v55.83-WX — a bill rule first, then the vendor memory
        var sPick = await categoryForNewBill(db, { vendor_name: rd.draft.vendor_name, total_amount: rd.draft.total_amount, currency: 'USD', wave_business_id: US_WAVE_BUSINESS_ID, bill_number: rd.draft.bill_number, notes: rd.draft.notes || '',
          bill_type: rd.draft.bill_type || null, release_number: rd.draft.release_number || null }, rd.draft.lines || []);
        sugg = sPick.category || null;
        if (sPick.source === 'rule') { suggRule = { id: sPick.rule_id, version: sPick.rule_version }; }
        if (sPick.source === 'rule_conflict') { suggWhy = sPick.blocked || ('bill rules disagree: ' + (sPick.conflict || []).map(function (r) { return r.name; }).join(' / ')); }
      }
      // v55.83-RP — the bill TYPE (read from the bill, else this vendor's validated history) and direction (release # → outbound)
      var sortX = importSort(rd.draft, rd.draft && !rd.draft.bill_type ? await vendorBillType(db, rd.draft.vendor_name) : null, defaultDirectionFor(await loadCommissionRules(db), rd.draft && rd.draft.vendor_name)); // RW
      var pv = null;
      try {
        var pvRules = (await loadPriceRules(db)).filter(function (r) { return !isInboundRateRule(r); }); var pvCR = commissionRuleFor(await loadCommissionRules(db), rd.draft && rd.draft.vendor_name);
        var pvLines = ((rd.draft && rd.draft.lines) || []).map(function (l, i) { return shapeLine(Object.assign({}, l, { line_kind: l.line_kind || (sortX.bill_type && sortX.bill_type !== 'supplier' ? 'charge' : 'item') }), i); });
        var pvC = priceCheckPure({ vendor_name: rd.draft && rd.draft.vendor_name, total_amount: rd.draft && rd.draft.total_amount, bill_type: sortX.bill_type }, pvLines, pvRules, pvCR);
        pv = { status: pvC.status, flags: pvC.flags, notes: pvC.notes, checked: pvC.checked, commission_rule: pvCR ? { vendor: pvCR.vendor_match, rate: Number(pvCR.rate) } : null };
      } catch (ePV) { pv = null; }
      return NextResponse.json({ ok: true, marker: API_BUILD_MARKER, draft: rd.draft, problems: rd.problems, pages: rd.pages || null, pages_need_review: rd.needs_review === true, suggested_category: sugg, suggested_category_rule: suggRule, suggested_category_conflict: suggWhy, sorted: sortX, price_preview: pv });
    }

    // ── match_reference (PF): the underlying hook for the future warehouse
    // link — look a reference up in the NextTrade warehouse records so the
    // validator can confirm goods were actually received against the system.
    if (action === 'match_reference') {
      var refQ = String(body.reference || '').trim();
      if (refQ.length < 2) { return NextResponse.json({ error: 'Give a reference to look up.' }, { status: 400 }); }
      // "1002-9001, 1002-9002" names two orders: each one is looked up
      var mParts = releasesOn(refQ); if (!mParts.length) { mParts = [{ raw: refQ }]; }
      var mFound = await Promise.all(mParts.map(function (one) {
        return db.from('nexttrade_orders').select('release_number, customer_name, order_date, warehouse, container').ilike('release_number', '%' + one.raw + '%').limit(10);
      }));
      var mOrders = { data: mFound.reduce(function (all, r) { return all.concat(r.data || []); }, []).slice(0, 40), error: (mFound.filter(function (r) { return r.error; })[0] || {}).error || null };
      // inv_shipments is the warehouse receiving ledger: shipment_ref + supplier
      // + received date — exactly the evidence "goods were actually received".
      var mShip = await db.from('inv_shipments')
        .select('shipment_ref, status, supplier_name, eta_date, received_date')
        .or('shipment_ref.ilike.%' + refQ + '%,supplier_name.ilike.%' + refQ + '%').limit(10);
      // Max 20 Dec — an INBOUND load: the warehouse receipts in the Hub's copy (supplier, date received, bonded, lines scanned in).
      // Read only; a failure here leaves the answer as before.
      var mRec = null;
      // code review 20 Dec: receipt details only for people who validate bills (Bills: Manage) or see the Warehouse check
      var mRecOk = await assertPermission(db, userId, 'bills.manage', req);
      var mCanAsk = !!(mRecOk && mRecOk.ok === true); var mAsked = null;
      if (!mRecOk || mRecOk.ok !== true) { mRecOk = await assertPermission(db, userId, 'bills.weight_check.view', req); }
      if (mRecOk && mRecOk.ok === true) {
        try {
          mRec = await findInboundReceipts(db, process.env, refQ);
          // Max 24 Dec 2026: the Hub holds only the receipts somebody asked for, so "not in the Hub" is not "not in the warehouse". For a
          // bill that is not outbound, the warehouse is asked for this one number right then (once a minute per number at most).
          var mDir = String(body.direction || '').toLowerCase();
          if (mCanAsk && mDir !== 'outbound' && mDir !== 'operational' && !mRec.error && !mRec.receipts.some(function (r) { return r.ready; })) {
            mAsked = await readLoadFromWarehouse(db, process.env, { other_reference: refQ }, { actorId: userId, againMs: 60000 });
            if (mAsked.read) { mRec = await findInboundReceipts(db, process.env, refQ); }
          }
        } catch (eMR) { mRec = { receipts: [], error: (eMR && eMR.message) || 'error' }; }
      }
      return NextResponse.json({ ok: true,
        warehouse_orders: (mOrders.data || []), orders_error: (mOrders.error && (mOrders.error.message || 'error')) || null,
        shipments: (mShip.error ? [] : (mShip.data || [])),
        receipts: (mRec && mRec.receipts) || [], receipts_searched: (mRec && mRec.searched) || null, receipts_copy_updated: (mRec && mRec.copy_updated) || null, receipts_error: (mRec && mRec.error) || null, receipts_asked: mAsked,
        found: ((mOrders.data || []).length + (mShip.error ? 0 : (mShip.data || []).length) + ((mRec && mRec.receipts) || []).length) > 0 });
    }

    // ── drift_status (PF, QA critical #1): classifications changed AFTER the
    // bridge posted them — hub vs ledger divergence, surfaced, never silent.
    if (action === 'drift_status') {
      var dj = await db.rpc('clickbooks_us_classification_drift_job', {});
      if (dj.error) { return NextResponse.json({ ok: true, available: false, note: 'Drift check needs sql/v55-83-PF-tier1.sql.' }); }
      return NextResponse.json({ ok: true, available: true, drift: dj.data });
    }

    // ── deposit_match_candidates (v55.83-PW, Max 10:54: "why can't we do
    //    matching from here as well. can be done in multiple places") — rank
    //    open invoices against one deposit so ANY screen can offer matching.
    //    ALL open invoices qualify (no Apr-1 cutoff: a deposit may well pay
    //    an old invoice). Candidates only — the WRITE goes through bank-write
    //    match_invoice with its silo + over-apply guards.
    // ── v55.83-QB — RTM Capital, the third-party payer (Max, Nov 7 11:38:
    //    "when we select RTM for a transfer... it asks for what bills it's
    //    paid. Then we can select those bills and match those bills to that
    //    payment"). rtm_open_bills lists the via-RTM bills still open to
    //    cover; rtm_flag stamps a money-out transaction as the RTM payment.
    //    The per-bill MONEY writes go through record_payment with
    //    method='rtm' — the same overpay + over-allocation guards as every
    //    bill payment; money math is never duplicated here. ──
    if (action === 'paid_through_parties') { // v55.83-QY
      return NextResponse.json({ ok: true, parties: await loadParties(db) });
    }
    if (action === 'rtm_open_bills') {
      var LR = await loadBills(db);
      var payerQ = partyKey(body.payer); // v55.83-QY — only THAT company's bills
      var rowsR = decorate(LR.bills, LR.pays, LR.credits).filter(function (b) {
        return b.record_status === 'active' && b.paid_via && b.open > 0.005 && (!payerQ || partyKey(b.paid_via) === payerQ);
      }).map(function (b) {
        return { id: b.id, vendor_name: b.vendor_name, bill_number: b.bill_number, bill_date: b.bill_date,
          due_date: b.due_date, category: b.category, total_amount: r2(b.total_amount), paid: b.paid, open: b.open, paid_via: b.paid_via, validated: bankPayReady(b) }; // AFX
      });
      // This picker submits record_payment. Nextrade bills use the wire and company-funds workflows.
      var legacyLinks = await nextradeBillIds(db, rowsR.map(function (b) { return b.id; }));
      if (!legacyLinks.ok) { return NextResponse.json({ error: 'Could not check which bills are Nextrade bills.' }, { status: 503 }); }
      rowsR = rowsR.filter(function (b) { return !legacyLinks.ids[String(b.id)]; });
      return NextResponse.json({ ok: true, bills: rowsR });
    }
    // ── v55.83-QF (Max 12:14): ⏳ ADVANCE — money sent before the bills
    //    exist. Flag now; later the SAME 🔗 match flow attaches the real
    //    bills (record_payment guards unchanged). The flag only makes the
    //    transaction findable until then.
    // v55.83-SN (Max, Nov 14: "where do I view the bill?") — attach the document to a bill that has none.
    // Private path only; a bill that already has its file keeps it (never silently replaced).
    // v55.83-SV — "these two are NOT the same bill": written down with who and why; the flag for that pair goes away.
    // Nothing is deleted. It is a new event on the bill, so it can always be seen later.
    if (action === 'dismiss_bill_dup') {
      var ddReason = String(body.reason || '').trim();
      var ddOthers = Array.isArray(body.other_ids) ? body.other_ids.slice(0, 20) : [];
      if (!body.bill_id || !ddOthers.length) { return NextResponse.json({ error: 'A bill and the bill(s) it was compared with are required.' }, { status: 400 }); }
      if (ddReason.length < 10) { return NextResponse.json({ error: 'Write why these are not the same bill (at least a short sentence).' }, { status: 400 }); }
      var ddCur = await db.from('vendor_bills').select('id').eq('id', body.bill_id).maybeSingle();
      if (ddCur.error || !ddCur.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      for (var ddi = 0; ddi < ddOthers.length; ddi++) {
        var ddIns = await db.from('vendor_bill_events').insert({ bill_id: body.bill_id, kind: 'dup_dismissed', actor_id: userId, details: { other_id: String(ddOthers[ddi]), reason: ddReason.substring(0, 500) } });
        if (ddIns.error) { return NextResponse.json({ error: ddIns.error.message }, { status: 400 }); }
      }
      await audit(db, userId, 'bill_duplicate_dismissed', 'vendor_bill', body.bill_id, { others: ddOthers, reason: ddReason.substring(0, 500) });
      return NextResponse.json({ ok: true });
    }
    if (action === 'attach_bill_file') {
      var afPath = String(body.attachment_path || '').trim();
      if (!body.bill_id || !/^pv\/\d{10,}-[a-zA-Z0-9._-]{1,60}$/.test(afPath)) { return NextResponse.json({ error: 'A bill and a private file path are required.' }, { status: 400 }); }
      var afCur = await db.from('vendor_bills').select('id, record_status, attachment_path').eq('id', body.bill_id).maybeSingle();
      if (afCur.error || !afCur.data) { return NextResponse.json({ error: 'Bill not found.' }, { status: 404 }); }
      if (afCur.data.record_status === 'deleted') { return NextResponse.json({ error: 'This bill was deleted — a file cannot be attached to it.' }, { status: 409 }); }
      if (String(afCur.data.attachment_path || '').trim()) { return NextResponse.json({ error: 'This bill already has its file. It was not replaced.' }, { status: 409 }); }
      // v55.83-AJH — one vendor statement can be the file of several of that vendor's bills. All are checked first; one that does not fit stops it all.
      var afMore = Array.isArray(body.also_bill_ids) ? body.also_bill_ids.map(String).filter(function (x, k, l) { return x && x !== String(body.bill_id) && l.indexOf(x) === k; }) : [];
      var afRows = [];
      if (afMore.length) {
        if (afMore.length > 40) { return NextResponse.json({ error: 'Pick 40 bills or fewer at a time.' }, { status: 400 }); }
        var afQ = await db.from('vendor_bills').select('id, vendor_name, bill_number, bill_type, record_status, attachment_path').in('id', afMore.concat([body.bill_id]));
        if (afQ.error) { return NextResponse.json({ error: 'The bills could not be read. Nothing was attached.' }, { status: 503 }); }
        var afMain = (afQ.data || []).filter(function (x) { return x.id === body.bill_id; })[0];
        afRows = (afQ.data || []).filter(function (x) { return x.id !== body.bill_id; });
        var afBad = afRows.filter(function (x) { return !needsFile(x) || vendorKey(x.vendor_name) !== vendorKey(afMain && afMain.vendor_name); });
        if (!afMain || afRows.length !== afMore.length || afBad.length) { return NextResponse.json({ error: (afBad.length ? 'Bill ' + (afBad[0].bill_number || '(no number)') + ' is from another vendor or already has its file.' : 'One of the bills was not found.') + ' Nothing was attached. Reload the page and pick again.' }, { status: 409 }); }
      }
      var afUp = await db.from('vendor_bills').update({ attachment_path: afPath }).eq('id', body.bill_id).select('id').maybeSingle();
      if (afUp.error) { return NextResponse.json({ error: afUp.error.message }, { status: 400 }); }
      await audit(db, userId, 'bill_file_attached', 'vendor_bill', body.bill_id, { attachment_path: afPath, shared_with: afRows.length || undefined });
      var afDone = 1; var afFailed = [];
      for (var afI = 0; afI < afRows.length; afI++) {
        var afR = afRows[afI];
        var afU = db.from('vendor_bills').update({ attachment_path: afPath }).eq('id', afR.id); // only a bill that still has no file
        afU = afR.attachment_path === null || afR.attachment_path === undefined ? afU.is('attachment_path', null) : afU.eq('attachment_path', afR.attachment_path);
        var afUR = await afU.select('id').maybeSingle();
        if (afUR.error || !afUR.data) { afFailed.push(afR.bill_number || '(no number)'); continue; }
        afDone++;
        await audit(db, userId, 'bill_file_attached', 'vendor_bill', afR.id, { attachment_path: afPath, shared_with: afRows.length });
      }
      return NextResponse.json({ ok: true, attached: afDone, not_attached: afFailed });
    }
    if (action === 'advance_flag') {
      var txAv = await db.from('bank_transactions').select('id, direction, pending').eq('id', body.bank_transaction_id).maybeSingle();
      if (txAv.error || !txAv.data) { return NextResponse.json({ error: 'Bank transaction not found.' }, { status: 404 }); }
      if (txAv.data.direction !== 'out') { return NextResponse.json({ error: 'An advance is MONEY OUT — that transaction is money in.' }, { status: 409 }); }
      if (txAv.data.pending === true && body.clear !== true) { return NextResponse.json({ error: PENDING_REFUSAL, pending: true }, { status: 409 }); } // v55.83-XT
      var upAv = await db.from('bank_transactions').update({ advance_flag: body.clear !== true }).eq('id', body.bank_transaction_id).select('id');
      if (upAv.error) { return NextResponse.json({ error: upAv.error.message + (/advance_flag/.test(upAv.error.message || '') ? ' — run sql/v55-83-QF-advance-flag.sql first.' : '') }, { status: 400 }); }
      await audit(db, userId, body.clear === true ? 'advance_flag_cleared' : 'advance_flagged', 'bank_transaction', body.bank_transaction_id, null); // v55.83-QI
      return NextResponse.json({ ok: true, advance: body.clear !== true });
    }
    if (action === 'rtm_flag') {
      var txR = await db.from('bank_transactions').select('id, direction, pending, wave_business_id, account_id').eq('id', body.bank_transaction_id).maybeSingle();
      if (txR.error || !txR.data) { return NextResponse.json({ error: 'Bank transaction not found.' }, { status: 404 }); }
      // v55.83-UD (Codex 11:40) — checked here, not only by what the screen lists: a private line the caller may not see is "not found";
      // only a settled KTC line in one of KTC's own accounts can be marked as a payment to NextTrade / RTM (clearing a mark is always allowed)
      var scopeRF = await privateScope(db, userId); if (scopeRF.error) { return NextResponse.json({ error: scopeRF.error + ' — nothing changed.' }, { status: 503 }); }
      if (isPrivateRow(txR.data, scopeRF)) { return NextResponse.json({ error: 'Bank transaction not found.' }, { status: 404 }); }
      if (body.clear !== true) {
        if (txR.data.wave_business_id !== US_WAVE_BUSINESS_ID) { return NextResponse.json({ error: 'Only a KTC bank line can be a payment to a paid-through company.' }, { status: 409 }); }
        if (txR.data.pending === true) { return NextResponse.json({ error: 'That line is still pending — wait until it settles.' }, { status: 409 }); }
        var acR = await db.from('plaid_accounts').select('plaid_account_id, wave_business_id').eq('plaid_account_id', txR.data.account_id || '').maybeSingle();
        if (acR.error) { return NextResponse.json({ error: 'Could not read the bank account (' + acR.error.message + ') — nothing changed.' }, { status: 503 }); }
        if (!acR.data || acR.data.wave_business_id !== US_WAVE_BUSINESS_ID) { return NextResponse.json({ error: 'That line is not in one of KTC\u2019s own bank accounts.' }, { status: 409 }); }
      }
      if (txR.data.direction !== 'out') { return NextResponse.json({ error: 'A payment to a paid-through company is MONEY OUT — that transaction is money in.' }, { status: 409 }); }
      // v55.83-QY — the payer must be a registered paid-through company
      var partiesF = await loadParties(db);
      var payerF = null;
      partiesF.forEach(function (pf) { if (partyKey(pf.name) === partyKey(body.payer || 'RTM Capital')) { payerF = pf.name; } });
      if (!payerF && body.clear !== true) { return NextResponse.json({ error: 'Unknown paid-through company "' + (body.payer || '') + '".' }, { status: 400 }); }
      var upR = await db.from('bank_transactions')
        .update({ third_party_payer: body.clear === true ? null : payerF })
        .eq('id', body.bank_transaction_id).select('id');
      if (upR.error) { return NextResponse.json({ error: upR.error.message + (/third_party_payer/.test(upR.error.message || '') ? ' — run sql/v55-83-QB-rtm-third-party.sql first.' : '') }, { status: 400 }); }
      // v55.83-RB (gap review) — money sent to a RELATED company (NextTrade) is
      // an advance: marking it is the person's decision, so the row is finished
      // (reviewed, when fully accounted for) and the ClickBooks books record it
      // as "Due from NextTrade Industries" — never as an expense by itself.
      var reviewedF = false;
      var kindF = null; partiesF.forEach(function (pk) { if (pk.name === payerF) { kindF = pk.kind; } });
      if (body.clear !== true && kindF === 'affiliate') { reviewedF = (await autoReviewIfComplete(db, [body.bank_transaction_id], userId)).length > 0; }
      await audit(db, userId, body.clear === true ? 'rtm_flag_cleared' : 'rtm_payment_flagged', 'bank_transaction', body.bank_transaction_id, { payer: payerF, reviewed: reviewedF }); // v55.83-QI
      return NextResponse.json({ ok: true, flagged: body.clear !== true, reviewed: reviewedF });
    }

    // ── v55.83-QM (Max 15:33: "add the matching and category features on
    //    this location as well" — the All Invoices screen): candidates the
    //    OTHER way round — pick an invoice, see the deposits that could pay
    //    it (money in, not pending, not transfer, not duplicate, with money
    //    still unapplied), scored by fit. The write stays bank-write
    //    match_invoice — same guards, money math in one place. ──
    if (action === 'invoice_match_candidates') {
      var invQ = await db.from('accounting_invoices').select('*').eq('id', body.invoice_id).maybeSingle();
      if (invQ.error || !invQ.data) { return NextResponse.json({ ok: false, error: 'Invoice not found.' }, { status: 404 }); }
      var openListQ = await loadOpenUsInvoices(db);
      var invMeta = null;
      openListQ.forEach(function (v9) { if (v9.id === body.invoice_id) { invMeta = v9; } });
      var invOpen = invMeta ? invMeta.open_balance : null;
      var sinceQ = new Date(Date.now() - 240 * 86400000).toISOString().substring(0, 10);
      var txQ = await db.from('bank_transactions')
        .select('id, date, posted_date, amount_abs, name, merchant_name, wave_business_id, matched_invoice_id, transfer_group_id, pending, classification, business_id')
        .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'in')
        .neq('pending', true).neq('review_status', 'duplicate')
        .is('transfer_group_id', null)
        .gte('date', sinceQ).order('date', { ascending: false }).limit(3000);
      if (txQ.error) { return NextResponse.json({ ok: false, error: txQ.error.message }, { status: 400 }); }
      var appQ = {}; // applied per deposit
      try {
        var payQ = await db.from('accounting_invoice_payments').select('bank_transaction_id, amount, voided, sync_status').not('bank_transaction_id', 'is', null).gte('payment_date', sinceQ).limit(20000);
        ((payQ && payQ.data) || []).forEach(function (p9b) {
          var st9 = String(p9b.sync_status || '').toLowerCase();
          if (p9b.voided === true || st9 === 'void' || st9 === 'voided' || st9 === 'cancelled' || st9 === 'reversed' || st9 === 'deleted') { return; }
          appQ[p9b.bank_transaction_id] = r2((appQ[p9b.bank_transaction_id] || 0) + (Number(p9b.amount) || 0));
        });
      } catch (eQp) {}
      var custNmQ = '';
      try {
        if (invQ.data.accounting_customer_id) {
          var cQ = await db.from('accounting_customers').select('company_name, contact_name').eq('id', invQ.data.accounting_customer_id).maybeSingle();
          custNmQ = String((cQ.data && (cQ.data.company_name || cQ.data.contact_name)) || '').toLowerCase();
        }
      } catch (eQc) {}
      var toksQ = custNmQ.split(/[^a-z0-9&]+/).filter(function (t9b) { return t9b.length >= 3; });
      var candsQ = (txQ.data || []).map(function (t9c) {
        var rem9 = r2(t9c.amount_abs - (appQ[t9c.id] || 0));
        if (rem9 <= 0.005) { return null; }
        var sc9 = 0;
        if (invOpen != null && Math.abs(rem9 - invOpen) <= 0.01) { sc9 += 100; }
        else if (invOpen != null && rem9 <= invOpen + 0.01) { sc9 += 10; }
        var hay9 = String((t9c.merchant_name || '') + ' ' + (t9c.name || '')).toLowerCase();
        toksQ.forEach(function (t9d) { if (hay9.indexOf(t9d) >= 0) { sc9 += 25; } });
        return { txn: t9c, remaining: rem9, score: sc9, exact: invOpen != null && Math.abs(rem9 - invOpen) <= 0.01 };
      }).filter(Boolean).sort(function (a9, b9) { return b9.score - a9.score || String(b9.txn.date).localeCompare(String(a9.txn.date)); }).slice(0, 20);
      return NextResponse.json({ ok: true, invoice: invQ.data, invoice_open: invOpen, candidates: candsQ, api_build_marker: API_BUILD_MARKER });
    }

    if (action === 'deposit_match_candidates') {
      var txDm = await db.from('bank_transactions').select('id, date, posted_date, amount_abs, name, merchant_name, wave_business_id, matched_invoice_id, pending').eq('id', body.bank_transaction_id).maybeSingle();
      if (txDm.error || !txDm.data) { return NextResponse.json({ ok: false, error: 'Deposit not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (txDm.data.pending === true) { return NextResponse.json({ ok: false, error: PENDING_REFUSAL, pending: true, api_build_marker: API_BUILD_MARKER }, { status: 409 }); } // v55.83-XT
      var openDm = await loadOpenUsInvoices(db);
      var amtDm = r2(txDm.data.amount_abs);
      // v55.83-QF (Max 12:08): "have a search to search for something or
      // keyword or phrase or number" — q filters ALL open invoices (ref,
      // release, customer, amount digits) BEFORE scoring, so anything is
      // findable, not just the top-20 best guesses.
      var qDm = String(body.q || '').trim().toLowerCase();
      if (qDm.length >= 1) {
        var qDigits = qDm.replace(/[^0-9.]/g, '');
        openDm = openDm.filter(function (v0) {
          var hay = (String(v0.invoice_number || '') + ' ' + String(v0.release_number || '') + ' ' + String(v0.customer || '')).toLowerCase();
          if (hay.indexOf(qDm) >= 0) { return true; }
          if (qDigits.length >= 3 && (String(v0.open_balance.toFixed(2)).indexOf(qDigits) >= 0 || String((Number(v0.total) || 0).toFixed(2)).indexOf(qDigits) >= 0)) { return true; }
          return false;
        });
      }
      // v55.83-QF — how much of this deposit is ALREADY applied (multi-invoice
      // splits), so the popup can show "remaining" and the amounts prefill it.
      var apDm = 0; var apDetail = [];
      try {
        // v55.83-QQ (Max 16:08: "it should show it somewhere... where they
        // went... so it is clear where I put the money as I split it")
        var apQ = await db.from('accounting_invoice_payments').select('accounting_invoice_id, amount, payment_date, voided, sync_status').eq('bank_transaction_id', txDm.data.id);
        var apInvIds = [];
        ((apQ && apQ.data) || []).forEach(function (p0) {
          var st0 = String(p0.sync_status || '').toLowerCase();
          if (p0.voided !== true && st0 !== 'void' && st0 !== 'voided' && st0 !== 'cancelled' && st0 !== 'reversed' && st0 !== 'deleted') {
            apDm = r2(apDm + (Number(p0.amount) || 0));
            apDetail.push({ kind: 'invoice', invoice_id: p0.accounting_invoice_id, amount: r2(p0.amount), date: p0.payment_date });
            if (apInvIds.indexOf(p0.accounting_invoice_id) < 0) { apInvIds.push(p0.accounting_invoice_id); }
          }
        });
        if (apInvIds.length) {
          var apRefs = await db.from('accounting_invoices').select('id, invoice_number, release_number, accounting_customer_id').in('id', apInvIds.slice(0, 50));
          var apRefBy = {}; ((apRefs && apRefs.data) || []).forEach(function (r0) { apRefBy[r0.id] = r0; });
          apDetail.forEach(function (d0) { var r1 = apRefBy[d0.invoice_id]; if (r1) { d0.ref = r1.invoice_number; d0.rel = r1.release_number || null; } });
          // v55.83-RD (Max, Nov 8 14:24: "description should also be displayed
          // in this area when seeing where it was matched") — who the invoice is
          // for and what it was for (its line descriptions). Fail-soft.
          try {
            var custIdsD = []; ((apRefs && apRefs.data) || []).forEach(function (r4) { if (r4.accounting_customer_id && custIdsD.indexOf(r4.accounting_customer_id) < 0) { custIdsD.push(r4.accounting_customer_id); } });
            var custByD = {};
            if (custIdsD.length) {
              var cuD = await db.from('accounting_customers').select('id, company_name, contact_name').in('id', custIdsD);
              ((cuD && cuD.data) || []).forEach(function (c4) { custByD[c4.id] = c4.company_name || c4.contact_name || ''; });
            }
            var itD = await db.from('accounting_invoice_items').select('invoice_id, description, wave_product_name').in('invoice_id', apInvIds.slice(0, 50));
            var itByD = {};
            ((itD && itD.data) || []).forEach(function (i4) {
              var tx4 = String(i4.description || i4.wave_product_name || '').trim();
              if (!tx4) { return; }
              var arr4 = itByD[i4.invoice_id] = itByD[i4.invoice_id] || [];
              if (arr4.indexOf(tx4) < 0) { arr4.push(tx4); }
            });
            apDetail.forEach(function (d4) {
              var r5 = apRefBy[d4.invoice_id];
              if (r5) { d4.party = custByD[r5.accounting_customer_id] || null; }
              var lines4 = itByD[d4.invoice_id] || [];
              d4.desc = lines4.length ? lines4.slice(0, 3).join(' · ').substring(0, 240) + (lines4.length > 3 ? ' · +' + (lines4.length - 3) + ' more' : '') : null;
            });
          } catch (eDsc) { /* descriptions are a nicety — the amounts above already stand */ }
        }
        // parked (UNCATEGORIZED/unapplied) money counts as placed too
        var apUn = await db.from('unapplied_deposits').select('amount, status').eq('bank_transaction_id', txDm.data.id).eq('status', 'open');
        ((apUn && apUn.data) || []).forEach(function (u0) { apDm = r2(apDm + (Number(u0.amount) || 0)); apDetail.push({ kind: 'unapplied', amount: r2(u0.amount) }); });
        // v55.83-AHR (Max 13 Dec) — the extra a customer paid, kept as an OPEN customer credit from this deposit, is placed money
        // (held for that customer). Before this it was missed, so the popup showed it as "remaining" and offered to park it as
        // UNCATEGORIZED — which would have counted the same dollars twice.
        var apCr = await db.from('customer_credits').select('amount, status, notes, accounting_customer_id').eq('source_transaction_id', txDm.data.id).eq('status', 'open');
        var apCrRows = (apCr && apCr.data) || [];
        if (apCrRows.length) {
          var apCrIds = []; apCrRows.forEach(function (c0) { if (c0.accounting_customer_id && apCrIds.indexOf(c0.accounting_customer_id) < 0) { apCrIds.push(c0.accounting_customer_id); } });
          var apCrBy = {};
          if (apCrIds.length) { var apCrN = await db.from('accounting_customers').select('id, company_name, contact_name').in('id', apCrIds); ((apCrN && apCrN.data) || []).forEach(function (n0) { apCrBy[n0.id] = n0.company_name || n0.contact_name || null; }); }
          apCrRows.forEach(function (c1) { apDm = r2(apDm + (Number(c1.amount) || 0)); apDetail.push({ kind: 'credit', amount: r2(c1.amount), party: apCrBy[c1.accounting_customer_id] || null, note: c1.notes || null }); });
        }
      } catch (eAp) { apDm = 0; }
      var toksDm = String((txDm.data.merchant_name || '') + ' ' + (txDm.data.name || '')).toLowerCase().split(/[^a-z0-9&]+/).filter(function (t0) { return t0.length >= 3; });
      var scored = openDm.map(function (v) {
        var sc = 0;
        if (Math.abs(v.open_balance - amtDm) <= 0.01) { sc += 100; } // exact open balance
        else if (v.open_balance >= amtDm - 0.01) { sc += 10; }       // deposit fits inside
        var nm = String(v.customer || '').toLowerCase();
        toksDm.forEach(function (t1) { if (nm && nm.indexOf(t1) >= 0) { sc += 25; } });
        return { v: v, sc: sc };
      }).sort(function (a, b) { return b.sc - a.sc || b.v.open_balance - a.v.open_balance; }).slice(0, 20);
      var idsDm = scored.map(function (x) { return x.v.id; });
      var fullDm = idsDm.length ? await db.from('accounting_invoices').select('*').in('id', idsDm) : { data: [] };
      var fullBy = {}; (fullDm.data || []).forEach(function (r8) { fullBy[r8.id] = r8; });
      var candsDm = scored.map(function (x) {
        return { invoice: fullBy[x.v.id] || null, id: x.v.id, ref: x.v.invoice_number, rel: x.v.release_number || null,
          customer: x.v.customer, open: x.v.open_balance, total: x.v.total, due: x.v.due_date, score: x.sc, exact: Math.abs(x.v.open_balance - amtDm) <= 0.01 };
      }).filter(function (c9) { return c9.invoice; });
      var txOutDm = Object.assign({}, txDm.data, { applied: apDm, remaining: Math.max(0, r2(amtDm - apDm)), applied_detail: apDetail, over_by: Math.max(0, r2(apDm - amtDm)) }); // AHR: over_by
      return NextResponse.json({ ok: true, txn: txOutDm, candidates: candsDm, api_build_marker: API_BUILD_MARKER });
    }

    // ── bill_match_candidates (v55.83-PW, Max 11:02: "must be able to match
    //    bills to payments") — rank OPEN bills against one money-out
    //    transaction, so spending can be matched to bills from All
    //    Transactions too. The WRITE stays record_payment with its overpay +
    //    over-allocation + settled-out guards.
    if (action === 'bill_match_candidates') {
      var txBm = await db.from('bank_transactions').select('id, date, posted_date, amount_abs, name, merchant_name, direction').eq('id', body.bank_transaction_id).maybeSingle();
      if (txBm.error || !txBm.data) { return NextResponse.json({ ok: false, error: 'Transaction not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (txBm.data.direction !== 'out') { return NextResponse.json({ ok: false, error: 'Bills are paid by money OUT — this is a deposit.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var LBm = await loadBills(db);
      var openBm = decorate(LBm.bills, LBm.pays, LBm.credits).filter(function (b0) { return isPayable(b0); });
      var amtBm = r2(txBm.data.amount_abs);
      // v55.83-QF — same search for bills: vendor, bill number, amount digits.
      var qBm = String(body.q || '').trim().toLowerCase();
      if (qBm.length >= 1) {
        var qDigB = qBm.replace(/[^0-9.]/g, '');
        openBm = openBm.filter(function (b00) {
          var hayB = (String(b00.bill_number || '') + ' ' + String(b00.vendor_name || '') + ' ' + String(b00.category || '')).toLowerCase();
          if (hayB.indexOf(qBm) >= 0) { return true; }
          if (qDigB.length >= 3 && (String(b00.open.toFixed(2)).indexOf(qDigB) >= 0 || String((Number(b00.total_amount) || 0).toFixed(2)).indexOf(qDigB) >= 0)) { return true; }
          return false;
        });
      }
      var apBm = 0; var apDetailB = [];
      try {
        var apQ2 = await db.from('vendor_bill_payments').select('bill_id, amount, paid_date, method, voided').eq('bank_transaction_id', txBm.data.id);
        var apBillIds = [];
        ((apQ2 && apQ2.data) || []).forEach(function (p1) {
          if (p1.voided !== true) {
            apBm = r2(apBm + (Number(p1.amount) || 0));
            apDetailB.push({ kind: p1.method === 'rtm' ? 'rtm_bill' : 'bill', bill_id: p1.bill_id, amount: r2(p1.amount), date: p1.paid_date });
            if (apBillIds.indexOf(p1.bill_id) < 0) { apBillIds.push(p1.bill_id); }
          }
        });
        if (apBillIds.length) {
          var apBr = await db.from('vendor_bills').select('id, vendor_name, bill_number, category, notes').in('id', apBillIds.slice(0, 50));
          var apBrBy = {}; ((apBr && apBr.data) || []).forEach(function (r2b) { apBrBy[r2b.id] = r2b; });
          apDetailB.forEach(function (d1) {
            var r3 = apBrBy[d1.bill_id];
            if (r3) {
              d1.ref = (r3.vendor_name || '') + (r3.bill_number ? ' · ' + r3.bill_number : '');
              d1.party = r3.vendor_name || null;
              // v55.83-RD — what the bill was for
              d1.desc = [r3.category ? String(r3.category).replace(/_/g, ' ') : '', String(r3.notes || '').trim()].filter(Boolean).join(' · ').substring(0, 240) || null;
            }
          });
        }
      } catch (eAp2) { apBm = 0; }
      var toksBm = String((txBm.data.merchant_name || '') + ' ' + (txBm.data.name || '')).toLowerCase().split(/[^a-z0-9&]+/).filter(function (t0) { return t0.length >= 3; });
      var matchLinks = await nextradeBillIds(db, openBm.map(function (b) { return b.id; }));
      if (!matchLinks.ok) { return NextResponse.json({ error: 'Could not check which bills are Nextrade bills.' }, { status: 503 }); }
      openBm = openBm.filter(function (b) { return !matchLinks.ids[String(b.id)]; });
      var scoredBm = openBm.map(function (b1) {
        var sc = 0;
        if (Math.abs(b1.open - amtBm) <= 0.01) { sc += 100; }
        else if (b1.open >= amtBm - 0.01) { sc += 10; }
        var nm = String(b1.vendor_name || '').toLowerCase();
        toksBm.forEach(function (t1) { if (nm && nm.indexOf(t1) >= 0) { sc += 25; } });
        return { b: b1, sc: sc };
      }).sort(function (a, b2) { return b2.sc - a.sc || b2.b.open - a.b.open; }).slice(0, 20);
      var candsBm = scoredBm.map(function (x) {
        return { bill_id: x.b.id, ref: x.b.bill_number || '—', vendor: x.b.vendor_name || '', open: r2(x.b.open), total: r2(x.b.total_amount), due: x.b.due_date || null, score: x.sc, exact: Math.abs(x.b.open - amtBm) <= 0.01, validated: bankPayReady(x.b) }; // AFX — shown, but only a validated bill can be applied
      });
      var txOutBm = Object.assign({}, txBm.data, { applied: apBm, remaining: Math.max(0, r2(amtBm - apBm)), applied_detail: apDetailB });
      return NextResponse.json({ ok: true, txn: txOutBm, candidates: candsBm, api_build_marker: API_BUILD_MARKER });
    }

    // ── forecast: aging buckets in/out + drill rows + unflagged counts
    // (Max: "what's coming in the next 30 days, 30-60, 60-90, 90 plus...
    //  bills we owe same thing... shortages... click the cards to see the
    //  underlying numbers and where they're coming from")
    if (action === 'forecast') {
      var todayF = todayET(); // the Hub's day: with the UTC day every invoice and bill moved one day ahead from 7 PM Eastern
      // v55.83-PQ (Max, Nov 7 04:54): "it pulls in invoices that are not
      // matched in the new system and thus showing as old... maybe we should
      // just look at only invoices April 1st on created... and we need to see
      // what will be due." Invoices CREATED before Apr 1, 2026 are mostly
      // pre-hub history whose payments were never matched — they'd all pile
      // into 90+ LATE and drown the real picture. They are EXCLUDED here but
      // COUNTED AND REPORTED (never silently dropped), and they still exist
      // everywhere else (All Invoices, Open Balances, ClickBooks AR).
      var FORECAST_CREATED_FROM = '2026-04-01';
      var allOpenF = (await loadOpenUsInvoices(db)).filter(function (v) { return !v.settled; }); // Settled: no money expected (Max 11 Dec 2026)
      var exCount = 0; var exSum = 0;
      var openInvsF = allOpenF.filter(function (v) {
        if ((v.invoice_date || '') >= FORECAST_CREATED_FROM) { return true; }
        exCount++; exSum = Math.round((exSum + v.open_balance) * 100) / 100; return false;
      });
      var LF = await loadBills(db);
      var openBillsF = decorate(LF.bills, LF.pays, LF.credits).filter(isPayable);
      var buckets = forecastBuckets(openInvsF, openBillsF, todayF);
      var rows = tagRows(openInvsF, openBillsF, todayF);
      var unrevOut = await db.from('bank_transactions').select('id', { count: 'exact', head: true })
        .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'out').eq('review_status', 'unreviewed').neq('pending', true);
      var unmatchedIn = await db.from('bank_transactions').select('id', { count: 'exact', head: true })
        .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'in').eq('review_status', 'unreviewed').is('matched_invoice_id', null).neq('pending', true);
      // v55.83-PQ (Max, 04:55): "see how our balances will be" — the projected
      // balance row starts from the REAL bank balance, so it is only included
      // for people with the protected bank-balance permission (same grant as
      // the dashboard). Fail-soft: no permission (or stale map) → no balance
      // row, forecast still works.
      var balF = null;
      // v55.83-RE/RF (Max, Nov 8 15:12 + 15:25 "yes in settings bank balances"):
      // Bank Balance is a P2 value AND needs the Bank Balances switch in
      // Settings → 🏦 Banking & Accounting Access (granted only by a super admin; the verified
      // super admin always passes). Both, or no balance.
      try {
        var okBal = false;
        if (vis.fin === true) {
          var profF = await db.from('profiles').select('email').eq('id', userId).maybeSingle();
          var emailF = profF.data && profF.data.email ? String(profF.data.email).toLowerCase() : null;
          if (emailF) {
            var idsF = await db.rpc('bank_visibility_identity_map');
            var authF = null;
            (idsF.data || []).forEach(function (r7) { if (String(r7.email || '').toLowerCase() === emailF) { authF = r7.auth_user_id; } });
            if (authF) {
              var superIdsF = String(process.env.HUB_SUPER_ADMIN_AUTH_USER_IDS || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
              okBal = superIdsF.indexOf(authF) >= 0;
              if (!okBal) {
                var gF = await db.from('financial_visibility_permissions').select('can_view_bank_balances').eq('auth_user_id', authF).maybeSingle();
                okBal = !!(gF.data && gF.data.can_view_bank_balances === true);
              }
            }
          }
        }
        if (okBal) {
          // v55.83-AJR (Max, 24 Dec) — the bank money is added by ONE rule (lib/bank-total.js): bank accounts, less what is owed on cards.
          // Investment accounts, the cash side of a brokerage account, an additional card and an account removed from the company stand
          // apart, and one real account counts once however many bank links hold it. Before, every saved balance was added, so card
          // debt and investments counted as cash. Private accounts (and, for a reader who may not see payroll lines, an account named
          // payroll) are taken out inside that one call; if the private check fails it throws, and no balance row is shown.
          balF = await bankMoneyForReader(db, US_WAVE_BUSINESS_ID, userId, { today: todayET(), privateScope: privateScope, dropPrivate: dropPrivate, hidePayrollNames: !(payZD && payZD.canSeeLines === true) });
        }
      } catch (eBal) { balF = null; }
      var fcPayload = { buckets: buckets, rows: rows,
        excluded_old: { count: exCount, sum: exSum, before: FORECAST_CREATED_FROM },
        unflagged: { expenses: unrevOut.count || 0, deposits: unmatchedIn.count || 0 } };
      fcPayload.payroll_note = payrollBillsNote(payZD); fcPayload.payroll_lines_note = payrollLinesNote(payZD); // ZD
      fcPayload = maskForecast(fcPayload, vis); // v55.83-RE — expected / late / bills due stay (P1); net + balance need P2
      fcPayload = maskForecastInsight(fcPayload, vis.insight === true); // Max 9 Dec — coming in per window is open A/R
      fcPayload.ok = true; fcPayload.marker = API_BUILD_MARKER; fcPayload.today = todayF; fcPayload.bucket_order = BUCKETS;
      fcPayload.bank_balance = vis.fin ? balF : null; // v55.83-RE/RF — P2 + the Bank Balances switch (decided above)
      fcPayload.totals_masked = !canTotals; fcPayload.rows_visible = canRows; fcPayload.vis = vis;
      return NextResponse.json(fcPayload);
    }

    // ── period_stats (PH): "a tab from june 1st on for both invoices and
    // bills to see stats" — one period, both sides, monthly breakdown.
    if (action === 'period_stats') {
      // v55.83-ZD (Max 25 Nov) — P&L / tax figures COUNT payroll: the super admin and P&L users work from the full connection
      var pnlPS = payZD.isSuper === true || await pnlAccess(dbFullZD, userId, req);
      if (pnlPS) { db = dbFullZD; }
      var ptRawDb = db; // v55.83-AHP — RTM's own payments are read with their own checks (rtmProviderPayInputs), not the page-count guard
      periodStatsSafety = createPeriodStatsReadSafety(db);
      db = periodStatsSafety.db;
      var pFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(body.from || '')) ? body.from : '2026-06-01';
      var pTo = /^\d{4}-\d{2}-\d{2}$/.test(String(body.to || '')) ? body.to : new Date().toISOString().substring(0, 10);
      // v55.83-QI (Max 12:35): date filters beyond the default are their own permission.
      var pLocked = false;
      if (!canDates) {
        var pTod = new Date().toISOString().substring(0, 10);
        if (pFrom < '2026-06-01') { pFrom = '2026-06-01'; pLocked = true; }
        if (pTo > pTod) { pTo = pTod; pLocked = true; }
        if (String(body.from || '') && body.from !== pFrom) { pLocked = true; }
      }
      function monthOf(d) { return String(d || '').substring(0, 7); }
      function addM(map, m, key, amt) {
        if (!m || m.length !== 7) { return; }
        if (!map[m]) { map[m] = { month: m, invoiced: 0, invoiced_count: 0, collected: 0, collected_count: 0, billed: 0, billed_count: 0, bills_paid: 0, bills_paid_count: 0 }; }
        map[m][key] = r2(map[m][key] + amt); map[m][key + '_count']++;
      }
      // Invoices side (US, canonical eligibility; all invoices in period, not just open)
      var invsP = await fetchAll(function () {
        return db.from('accounting_invoices')
          .select('id, invoice_number, release_number, invoice_date, due_date, currency, total_amount, wave_imported_paid, record_status, approval_status, wave_status, wave_invoice_id, wave_business_id, source, accounting_customer_id')
          .order('created_at', { ascending: false });
      });
      var paysP = await fetchAll(function () {
        return db.from('accounting_invoice_payments').select('id, accounting_invoice_id, amount, payment_date, voided, sync_status' + (body.paid_comparison === true ? ', bank_transaction_id' : ''));
      });
      var custsP = await fetchAll(function () {
        return db.from('accounting_customers').select('id, company_name, contact_name, business_tag');
      });
      var tagByIdP = {}; custsP.forEach(function (c) { tagByIdP[c.id] = c.business_tag || null; });
      var nameByIdP = {}; custsP.forEach(function (c) { nameByIdP[c.id] = c.company_name || c.contact_name || ''; });
      var usInv = {}; var paidByP = {};
      invsP.forEach(function (inv) {
        if (!isArEligible(inv)) { return; }
        if (businessOfInvoice(inv, tagByIdP) !== 'US') { return; }
        if ((inv.currency || 'USD') !== 'USD') { return; }
        usInv[inv.id] = inv;
      });
      paysP.forEach(function (pp) {
        if (isPaymentVoid(pp)) { return; }
        if (!usInv[pp.accounting_invoice_id]) { return; }
        paidByP[pp.accounting_invoice_id] = (paidByP[pp.accounting_invoice_id] || 0) + (Number(pp.amount) || 0);
      });
      var months = {};
      var invoiced = 0, invCount = 0, stillOpen = 0;
      var rowsInvoiced = []; var rowsOpenInv = []; var rowsCollected = [];
      Object.keys(usInv).forEach(function (k) {
        var inv = usInv[k];
        if (!inv.invoice_date || inv.invoice_date < pFrom || inv.invoice_date > pTo) { return; }
        var amt = r2(inv.total_amount);
        invoiced = r2(invoiced + amt); invCount++;
        addM(months, monthOf(inv.invoice_date), 'invoiced', amt);
        var open = r2(amt - (Number(inv.wave_imported_paid) || 0) - (paidByP[inv.id] || 0));
        rowsInvoiced.push({ invoice_id: inv.id, ref: inv.invoice_number, rel: inv.release_number || null, who: nameByIdP[inv.accounting_customer_id] || '', date: inv.invoice_date, due: inv.due_date || null, total: amt, paid: r2(amt - open), open: open, amount: amt, source: 'Invoice dated in period' }); // PO: dates+balances visible
        if (open > 0.005) {
          stillOpen = r2(stillOpen + open);
          rowsOpenInv.push({ invoice_id: inv.id, ref: inv.invoice_number, rel: inv.release_number || null, who: nameByIdP[inv.accounting_customer_id] || '', date: inv.invoice_date, due: inv.due_date || null, total: amt, paid: r2(amt - open), open: open, amount: open, source: 'Unpaid balance of a period invoice' });
        }
      });
      // v55.83-PP (Max, 04:35): two DIFFERENT questions, kept apart:
      //   collected            = ALL payments received in the period (the
      //                          invoice may be older than the period)
      //   collected_on_period  = payments received in the period ON INVOICES
      //                          CREATED IN THE PERIOD (the cohort)
      var collected = 0, colCount = 0;
      var collectedCohort = 0, colCohortCount = 0; var rowsCollectedCohort = [];
      paysP.forEach(function (pp) {
        if (isPaymentVoid(pp)) { return; }
        var srcInv = usInv[pp.accounting_invoice_id];
        if (!srcInv) { return; }
        if (!pp.payment_date || pp.payment_date < pFrom || pp.payment_date > pTo) { return; }
        var amt2 = r2(pp.amount);
        collected = r2(collected + amt2); colCount++;
        addM(months, monthOf(pp.payment_date), 'collected', amt2);
        var invInPeriod = srcInv.invoice_date && srcInv.invoice_date >= pFrom && srcInv.invoice_date <= pTo;
        var rowC = { invoice_id: srcInv.id, ref: srcInv.invoice_number, rel: srcInv.release_number || null, who: nameByIdP[srcInv.accounting_customer_id] || '', date: pp.payment_date, due: srcInv.due_date || null, total: r2(srcInv.total_amount), amount: amt2,
          source: invInPeriod ? 'Payment on an invoice created in this period' : 'Payment on an OLDER invoice (dated ' + (srcInv.invoice_date || '?') + ')' };
        rowsCollected.push(rowC);
        if (invInPeriod) { collectedCohort = r2(collectedCohort + amt2); colCohortCount++; rowsCollectedCohort.push(rowC); }
      });
      // Bills side
      var LS = await loadBills(db);
      var liveRtmPayments = (LS.pays || []).filter(function (p) { return p.method === 'rtm' && p.voided !== true; });
      var vendorProofUnavailable = false;
      if (liveRtmPayments.length) {
        try {
          var proofLines = await fetchAll(function () { return db.from('wire_package_lines').select('id,package_id,bill_id,payment_id,is_open,rtm_paid_date,rtm_file_id,rtm_confirmed_at').not('rtm_file_id', 'is', null).order('id'); });
          var activeProofPackages = await fetchAll(function () { return db.from('wire_packages').select('id').eq('status', 'attached').order('id'); });
          var activeProofIds = new Set(activeProofPackages.map(function (pkg) { return pkg.id; }));
          LS.pays = applyVendorWirePaymentDates(LS.pays || [], proofLines.filter(function (line) { return activeProofIds.has(line.package_id); }));
        } catch (eVendorProof) { vendorProofUnavailable = true; }
      }
      periodStatsSafety.assertBillCurrencies(LS.bills || [], LS.pays || [], pFrom, pTo);
      var allB = decorate(LS.bills, LS.pays, LS.credits);
      var billed = 0, billCount = 0, billsOpen = 0, billsDisputed = 0;
      var rowsBilled = []; var rowsOpenBills = []; var rowsBillsPaid = [];
      var billNameById = {}; allB.forEach(function (b) { billNameById[b.id] = b; });
      allB.forEach(function (b) {
        if (b.record_status !== 'active') { return; }
        if (b.bill_date && b.bill_date >= pFrom && b.bill_date <= pTo) {
          billed = r2(billed + (Number(b.total_amount) || 0)); billCount++;
          addM(months, monthOf(b.bill_date), 'billed', r2(b.total_amount));
          rowsBilled.push({ bill_id: b.id, ref: b.bill_number || '—', who: b.vendor_name, date: b.bill_date, due: b.due_date || null, total: r2(b.total_amount), paid: r2(b.paid), open: r2(b.open), amount: r2(b.total_amount), source: b.disputed === true ? 'Bill (DISPUTED)' : 'Bill entered in period' });
          if (b.disputed === true) { billsDisputed = r2(billsDisputed + b.open); }
          else if (b.open > 0.005) {
            billsOpen = r2(billsOpen + b.open);
            rowsOpenBills.push({ bill_id: b.id, ref: b.bill_number || '—', who: b.vendor_name, date: b.bill_date, due: b.due_date || null, total: r2(b.total_amount), paid: r2(b.paid), open: r2(b.open), amount: b.open, source: 'Unpaid balance of a period bill' });
          }
        }
      });
      var billsPaid = 0, billsPaidCount = 0;
      (LS.pays || []).forEach(function (bp) {
        if (bp.voided === true) { return; }
        if (!bp.paid_date || bp.paid_date < pFrom || bp.paid_date > pTo) { return; }
        billsPaid = r2(billsPaid + (Number(bp.amount) || 0)); billsPaidCount++;
        addM(months, monthOf(bp.paid_date), 'bills_paid', r2(bp.amount));
        var pb = billNameById[bp.bill_id] || {};
        rowsBillsPaid.push({ bill_id: pb.id, ref: pb.bill_number || '—', who: pb.vendor_name || '?', date: bp.paid_date, due: pb.due_date || null, total: r2(pb.total_amount), amount: r2(bp.amount), source: bp.bank_transaction_id ? 'Bill payment (bank-linked)' : 'Bill payment' });
      });
      var monthRows = Object.values(months).sort(function (a, b2) { return a.month.localeCompare(b2.month); });
      monthRows.forEach(function (m) { m.net = r2(m.collected - m.bills_paid); });
      // v55.83-PQ (Max, 05:05): "categorizing etc should affect the underlying
      // reports" — SPENDING BY CATEGORY: settled money-out in the period,
      // grouped by the category humans/rules picked. Transfers between own
      // accounts are their own line and NEVER counted as spending. Fail-soft
      // on the transfer column until the PQ SQL runs.
      var spend = null;
      var comparePaid = body.paid_comparison === true && pnlPS;
      var paidComparison = null;
      var nextradeExpenseError = null;
      var nextradeExpenses = [];
      // v55.83-XO (Codex 22 Nov 14:52) — set inside the spending block, answered after it (never swallowed by its catch):
      //   xoStop     — the starting balances could not be read (not "not installed"): 503, nothing shown, no pack
      //   xoRestrict — a starting balance this caller may not see counts in these dates: spending withheld, said so
      var xoStop = null; var xoRestrict = null; var callerIsSuper = !!(visT && visT.ctx && visT.ctx.isSuperAdmin);
      try {
        // v55.83-PV (Max, Nov 7 10:34: "tax reports need data for all of 2026
        // to start") — Wave's API exposes no dated payment records, so the
        // bank feed IS the dated 2026 money record (both directions, cash
        // basis). Fetch in AND out; the income side mirrors the spending side.
        var spTx = await fetchAll(function () {
          var bankQuery = db.from('bank_transactions')
            .select('id, date, posted_date, amount_abs, name, merchant_name, classification, transfer_group_id, matched_invoice_id, direction, third_party_payer, account_id, account_subtype, iso_currency, pending')
            .eq('wave_business_id', US_WAVE_BUSINESS_ID).in('direction', ['in', 'out'])
            .or('review_status.is.null,review_status.neq.duplicate');
          var postedWindow = 'and(posted_date.gte.' + pFrom + ',posted_date.lte.' + pTo + ')';
          var transactionWindow = 'date.gte.' + pFrom + ',date.lte.' + pTo;
          if (comparePaid) {
            bankQuery = bankQuery.or(postedWindow + ',and(' + transactionWindow + ')');
          } else {
            bankQuery = bankQuery.not('pending', 'is', true).or(postedWindow + ',and(posted_date.is.null,' + transactionWindow + ')');
          }
          return bankQuery.order('date', { ascending: false }).order('id');
        });
        var sourceKtcTransactions = comparePaid ? spTx.filter(function (t) { return t.date >= pFrom && t.date <= pTo; }) : [];
        var catLabels = {}; var catKinds = {}; var comparisonCategoriesOK = false;
        try {
          var catsSp = await db.from('expense_categories').select('key, label, kind');
          (catsSp.data || []).forEach(function (c6) { catLabels[c6.key] = c6.label; catKinds[c6.key] = c6.kind || 'expense'; });
          comparisonCategoriesOK = !catsSp.error && Object.keys(catKinds).length > 0;
        } catch (eC) {}
        // v55.83-PW (Max): QuickBooks-style types. P&L kinds count toward
        // taxable income / deductible spending; not_pnl money (loan principal,
        // owner contributions) NEVER does — that is proper accounting.
        var kindOf = function (k0) { return catKinds[k0] || 'expense'; };
        // v55.83-WF step C (Max, 20 Nov 2026, twice through Codex; "it still does not guarantee the full RTM next trade transfer") —
        // THE TAX PRESENTATION: every transfer KTC sent RTM Capital or NextTrade Industries counts ONCE, IN FULL, under
        // "Professional fees", on its own bank date — whatever category the bank line happens to carry (none, "transfer", anything).
        // Nothing is taken out when part of it is still held, and nothing is added when held money later pays a bill or is
        // marked / unmarked as services rendered: those are internal moves, not new payments. Which line is such a transfer is
        // decided by the ONE shared rule (fundingIdentity: stamped for the company, or the bank text names its account). A line
        // paired as a transfer between KTC's own accounts is never one. The INTERNAL view re-buckets from this same key.
        var profKeyP = null;
        Object.keys(catLabels || {}).forEach(function (kP) { if (!profKeyP && /professional/i.test(String(catLabels[kP] || kP))) { profKeyP = kP; } });
        var taxKeyP = profKeyP || '__professional_fees_pt';
        var fundingTax = { count: 0, total: 0, recategorized: 0, recategorized_total: 0, by_party: {} };
        var isFundingLine = function (tF) { if (tF.direction !== 'out' || tF.transfer_group_id) { return null; } return fundingIdentity({ direction: 'out', third_party_payer: tF.third_party_payer, name: tF.name, merchant_name: tF.merchant_name }); };
        spTx = uniquePaidThroughBankRows(spTx.filter(function (t) { var date = t.posted_date || t.date; return t.pending !== true && date >= pFrom && date <= pTo; }), isFundingLine);
        // v55.83-WO (Max screenshots via Codex, 21 Nov 00:05, P1) — RETURNED CHECKS are counted NET. A deposit that the bank later
        // returned is two bank lines in this one category: money IN (the deposit) and money OUT (the return). The category's
        // expense is the returns MINUS the deposits categorized into it — a matched pair is 0, not a cost and not income. Both bank
        // lines stay exactly as they are and stay in the gross money-in / money-out totals. Nothing is paired by amount: only a
        // line a person put in this category counts. A separate bank fee for the return has its own category and stays a cost.
        var isContraCat = function (kC) { return !!kC && (kC === 'returned_checks' || /returned\s+checks?/i.test(String(catLabels[kC] || ''))); };
        var contra = { credit_count: 0, credits: 0, debit_count: 0, debits: 0, matched_invoice_credits: 0 };
        var byCat = {}; var trf = { count: 0, total: 0 }; var unc = { count: 0, total: 0 }; var totOut = 0;
        var spRows = [];
        var byCatIn = {}; var trfIn = { count: 0, total: 0 }; var uncIn = { count: 0, total: 0 }; var totIn = 0;
        var inRows = [];
        var comparisonOut = [], comparisonIn = [];
        var categoryDetailLimit = body.inline_category_details === true ? 3000 : 500;
        var categoryRowsLimited = { out: false, in: false };
        function addCategoryDetail(rows, row, limit) {
          if (comparePaid) { (rows === inRows ? comparisonIn : comparisonOut).push(row); }
          if (rows.length < limit) { rows.push(row); }
          else { categoryRowsLimited[rows === inRows ? 'in' : 'out'] = true; }
        }
        // v55.83-XR (Max, 22 Nov 2026: "AS PER YOUR RECOMMENDATION" = Option 1) — MONEY BACK FROM RTM / NEXTTRADE. A money-in bank line
        // recorded as a refund of a company transfer (party_money_entries kind 'refund', bank_transaction_id = that line) is the
        // company returning unused money. In the tax view it REDUCES Professional fees (the key every transfer to the company was
        // counted in) on the line's own bank date — "in the month it comes back" — whatever category the line carries. It is never
        // revenue, other income or an uncategorized deposit. The company is the one named on the refund entry, never guessed from
        // bank text. (Codex 09:01 / 09:54 P2) If the refunds cannot be read, the affected figures are NOT shown as complete: the report
        // says so (spend.incomplete), taxable income / deductible spending / the net are withheld, and the Accountant pack refuses
        // to export. The old behaviour (no refunds at all) is kept ONLY when the WF database step is positively not installed and
        // the table / column is missing — never because a read failed on an installed system.
        var moneyBack = {}; var mbNote = null; var mbLines = []; var mbUnavailable = false;
        var moneyBackTax = { count: 0, total: 0, by_party: {} };
        try {
          for (var mbPg = 0; mbPg <= 100; mbPg++) {
            if (mbPg === 100) { mbUnavailable = true; mbNote = 'Money back from RTM / NextTrade could not be read completely (more than 100,000 entries).'; moneyBack = {}; break; }
            var mbR = await db.from('party_money_entries').select('id, party, amount, bank_transaction_id, source_bank_transaction_id').eq('kind', 'refund').order('id', { ascending: true }).range(mbPg * 1000, mbPg * 1000 + 999);
            if (mbR.error) {
              moneyBack = {};
              var mbMissing = /does not exist|schema cache|Could not find/i.test(String(mbR.error.message || '')) || mbR.error.code === '42P01' || mbR.error.code === '42703';
              var mbInst = null; try { var mbI = await db.rpc('hub_party_funds_installed'); mbInst = mbI.error ? null : mbI.data === true; } catch (eI) { mbInst = null; }
              if (!(mbMissing && mbInst === false)) { mbUnavailable = true; mbNote = 'Money back from RTM / NextTrade could not be read (' + (mbR.error.message || 'unknown error') + ').'; }
              break;
            }
            (mbR.data || []).forEach(function (eM) { if (eM.bank_transaction_id) { moneyBack[eM.bank_transaction_id] = { party: eM.party, transfer_id: eM.source_bank_transaction_id || null, entry_id: eM.id }; } });
            if (!mbR.data || mbR.data.length < 1000) { break; }
          }
        } catch (eMb) { moneyBack = {}; mbUnavailable = true; mbNote = 'Money back from RTM / NextTrade could not be read.'; }
        // v55.83-ZO (Max, 26 Nov) — a return a person categorized as a returned check, whose bank text names its deposit (date + amount),
        // nets that deposit automatically when exactly one money-in line fits. Nothing is saved; only how this report counts the line.
        var autoPair = pairReturnedDeposits(spTx.filter(function (tA) { var dA = tA.posted_date || tA.date; return dA >= pFrom && dA <= pTo; }), isContraCat, function (tS) { return !!moneyBack[tS.id]; }, { disabled: mbUnavailable ? 'Money back from RTM / NextTrade could not be read, so no deposit is matched automatically.' : null });
        contra.not_paired = autoPair.not_paired; contra.auto_pair_skipped = autoPair.skipped;
        spTx.forEach(function (t6) {
          var d6 = t6.posted_date || t6.date;
          if (!(d6 >= pFrom && d6 <= pTo)) { return; }
          var amt6 = r2(t6.amount_abs);
          var isTrf = !!t6.transfer_group_id || t6.classification === 'transfer';
          if (t6.direction === 'in') {
            // income side: an invoice-matched deposit counts as sales even
            // when nobody also set a classification on it.
            totIn = r2(totIn + amt6);
            var mb6 = moneyBack[t6.id] || null;
            if (mb6) {
              // XR — money back: shown on the income side as NOT income, and taken off Professional fees on the spending side
              addCategoryDetail(inRows, { id: t6.id, date: d6, who: t6.merchant_name || t6.name || '', amount: amt6, category: '__party_money_back', paired: !!t6.transfer_group_id, money_back_from: mb6.party, bank_category: t6.classification || '' }, 3000);
              if (!byCatIn.__party_money_back) { byCatIn.__party_money_back = { key: '__party_money_back', label: 'Money back from RTM / NextTrade (taken off Professional fees; not income)', kind: 'not_pnl', count: 0, total: 0 }; }
              byCatIn.__party_money_back.count++; byCatIn.__party_money_back.total = r2(byCatIn.__party_money_back.total + amt6);
              if (!byCat[taxKeyP]) { byCat[taxKeyP] = { key: taxKeyP, label: catLabels[taxKeyP] || 'Professional fees', kind: taxKeyP === '__professional_fees_pt' ? 'expense' : kindOf(taxKeyP), count: 0, total: 0 }; }
              byCat[taxKeyP].count++; byCat[taxKeyP].total = r2(byCat[taxKeyP].total - amt6);
              byCat[taxKeyP].money_back = r2((byCat[taxKeyP].money_back || 0) + amt6);
              moneyBackTax.count++; moneyBackTax.total = r2(moneyBackTax.total + amt6);
              moneyBackTax.by_party[mb6.party] = r2((moneyBackTax.by_party[mb6.party] || 0) + amt6);
              mbLines.push({ id: t6.id, date: d6, amount: amt6, payer: mb6.party, transfer_id: mb6.transfer_id, who: t6.merchant_name || t6.name || '' });
              addCategoryDetail(spRows, { id: t6.id, date: d6, who: t6.merchant_name || t6.name || '', amount: r2(0 - amt6), category: taxKeyP, paired: false, money_in: true, money_back_from: mb6.party, bank_category: t6.classification || '' }, 3000);
              return;
            }
            // WO — a deposit a person categorized as a returned check is that, also when it is matched to an invoice: the match is
            // left alone (nothing is un-matched or marked paid here), but the deposit is not counted as a customer payment.
            var ap6 = (!isTrf && !isContraCat(t6.classification)) ? (autoPair.byDeposit[t6.id] || null) : null;
            if (ap6) {
              // ZO — the part of this deposit the bank returned: not income, taken off the Returned checks category. Any rest of the
              // deposit (a deposit of several checks, one returned) carries on below under the line's own category.
              var kA = ap6.category; var amtA = Math.min(amt6, r2(ap6.amount)); var whoA = (t6.merchant_name || t6.name || '') + ' — matched automatically to the bank return of ' + ap6.return_date;
              addCategoryDetail(inRows, { id: t6.id, date: d6, who: whoA, amount: amtA, category: kA, paired: false, returned_deposit: true, auto_paired: true, bank_category: t6.classification || '', matched_invoice: t6.matched_invoice_id ? true : undefined }, 3000);
              if (!byCatIn[kA]) { byCatIn[kA] = { key: kA, label: (catLabels[kA] || kA) + ' — deposits later returned (netted against the return; not income)', kind: 'not_pnl', count: 0, total: 0 }; }
              byCatIn[kA].count++; byCatIn[kA].total = r2(byCatIn[kA].total + amtA);
              if (!byCat[kA]) { byCat[kA] = { key: kA, label: catLabels[kA] || kA, kind: kindOf(kA), count: 0, total: 0 }; }
              byCat[kA].count++; byCat[kA].total = r2(byCat[kA].total - amtA); byCat[kA].net = true;
              byCat[kA].credits = r2((byCat[kA].credits || 0) + amtA); byCat[kA].credit_count = (byCat[kA].credit_count || 0) + 1;
              contra.credit_count++; contra.credits = r2(contra.credits + amtA); if (t6.matched_invoice_id) { contra.matched_invoice_credits++; }
              contra.auto_paired_count = (contra.auto_paired_count || 0) + 1; contra.auto_paired_total = r2((contra.auto_paired_total || 0) + amtA);
              addCategoryDetail(spRows, { id: t6.id, date: d6, who: whoA, amount: r2(0 - amtA), category: kA, paired: false, money_in: true, auto_paired: true, bank_category: t6.classification || '', matched_invoice: t6.matched_invoice_id ? true : undefined }, 3000);
              amt6 = r2(amt6 - amtA); if (!(amt6 > 0)) { return; }
            }
            var contraIn = !isTrf && isContraCat(t6.classification);
            var keyI = isTrf ? 'transfer' : (contraIn ? t6.classification : (t6.matched_invoice_id ? 'customer_payment' : (t6.classification || null)));
            addCategoryDetail(inRows, { id: t6.id, date: d6, who: t6.merchant_name || t6.name || '', amount: amt6, category: keyI || '', paired: !!t6.transfer_group_id, bank_category: body.inline_category_details === true ? (t6.classification || '') : undefined, returned_deposit: contraIn ? true : undefined, matched_invoice: contraIn && t6.matched_invoice_id ? true : undefined }, (!keyI || contraIn) ? 3000 : categoryDetailLimit);
            if (isTrf) { trfIn.count++; trfIn.total = r2(trfIn.total + amt6); return; }
            if (!keyI) { uncIn.count++; uncIn.total = r2(uncIn.total + amt6); return; }
            if (contraIn) {
              // money in, shown on the income side as NOT income; and taken off the same category on the spending side
              if (!byCatIn[keyI]) { byCatIn[keyI] = { key: keyI, label: (catLabels[keyI] || keyI) + ' — deposits later returned (netted against the return; not income)', kind: 'not_pnl', count: 0, total: 0 }; }
              byCatIn[keyI].count++; byCatIn[keyI].total = r2(byCatIn[keyI].total + amt6);
              if (!byCat[keyI]) { byCat[keyI] = { key: keyI, label: catLabels[keyI] || keyI, kind: kindOf(keyI), count: 0, total: 0 }; }
              byCat[keyI].count++; byCat[keyI].total = r2(byCat[keyI].total - amt6); byCat[keyI].net = true;
              byCat[keyI].credits = r2((byCat[keyI].credits || 0) + amt6); byCat[keyI].credit_count = (byCat[keyI].credit_count || 0) + 1;
              contra.credit_count++; contra.credits = r2(contra.credits + amt6); if (t6.matched_invoice_id) { contra.matched_invoice_credits++; }
              addCategoryDetail(spRows, { id: t6.id, date: d6, who: t6.merchant_name || t6.name || '', amount: r2(0 - amt6), category: keyI, paired: false, money_in: true, matched_invoice: t6.matched_invoice_id ? true : undefined }, 3000);
              return;
            }
            if (!byCatIn[keyI]) { byCatIn[keyI] = { key: keyI, label: catLabels[keyI] || keyI, kind: kindOf(keyI), count: 0, total: 0 }; }
            byCatIn[keyI].count++; byCatIn[keyI].total = r2(byCatIn[keyI].total + amt6);
            return;
          }
          totOut = r2(totOut + amt6);
          var key6 = isTrf ? 'transfer' : (t6.classification || null);
          var fund6 = isFundingLine(t6); // v55.83-WF step C — money sent to RTM / NextTrade: professional fees, once, in full
          if (fund6) {
            var was6 = key6 || 'uncategorized';
            fundingTax.count++; fundingTax.total = r2(fundingTax.total + amt6);
            fundingTax.by_party[fund6.payer] = r2((fundingTax.by_party[fund6.payer] || 0) + amt6);
            if (was6 !== taxKeyP) { fundingTax.recategorized++; fundingTax.recategorized_total = r2(fundingTax.recategorized_total + amt6); }
            key6 = taxKeyP; isTrf = false;
          }
          var contraOut = !isTrf && !fund6 && isContraCat(key6); // WO — the return itself: listed whatever the cap, so the pair is always inspectable
          addCategoryDetail(spRows, { id: t6.id, date: d6, who: t6.merchant_name || t6.name || '', amount: amt6, category: key6 || '', paired: !!t6.transfer_group_id, funds_sent_to: fund6 ? fund6.payer : undefined, bank_category: fund6 ? (t6.classification || '') : undefined }, (!key6 || contraOut) ? 3000 : categoryDetailLimit);
          if (isTrf) { trf.count++; trf.total = r2(trf.total + amt6); return; }
          if (!key6) { unc.count++; unc.total = r2(unc.total + amt6); return; }
          if (!byCat[key6]) { byCat[key6] = { key: key6, label: catLabels[key6] || (key6 === '__professional_fees_pt' ? 'Professional fees' : key6), kind: key6 === '__professional_fees_pt' ? 'expense' : kindOf(key6), count: 0, total: 0 }; }
          byCat[key6].count++; byCat[key6].total = r2(byCat[key6].total + amt6);
          if (contraOut) { byCat[key6].net = true; byCat[key6].debits = r2((byCat[key6].debits || 0) + amt6); byCat[key6].debit_count = (byCat[key6].debit_count || 0) + 1; contra.debit_count++; contra.debits = r2(contra.debits + amt6); }
          if (fund6) { byCat[key6].funds_sent = r2((byCat[key6].funds_sent || 0) + amt6); } // how much of this line is transfers to RTM / NextTrade
        });
        // v55.83-TX (Max, Nov 17) — NextTrade / RTM payments split into bills · extra fee · ADVANCE. An advance is NOT spending:
        // it leaves the payment's category for a not-P&L 'advance held' row. Later, part of it used to pay bills or turned into
        // a fee becomes a professional fee in the period it happened; a fee turned back into advance leaves professional fees.
        var ptSplits = {}; var advNote = null;
        try {
          // the COMPLETE ledger, page by page in a stable order (Supabase returns at most 1,000 rows a request) — never a capped list
          var pmE = { data: [], error: null };
          for (var pmPg = 0; pmPg < 500; pmPg++) {
            var pmR = await db.from('party_money_entries').select('id, party, bucket, amount, kind, bank_transaction_id, source_bank_transaction_id, bill_id, entry_date, created_at, action_id, reason').order('id', { ascending: true }).range(pmPg * 1000, pmPg * 1000 + 999);
            if (pmR.error) { pmE = { data: null, error: pmR.error }; break; }
            pmE.data = pmE.data.concat(pmR.data || []);
            if (!pmR.data || pmR.data.length < 1000) { break; }
            if (pmPg === 499) { pmE = { data: null, error: { message: 'more than 500,000 advance entries' } }; }
          }
          if (pmE.error) { if (!/does not exist|schema cache|Could not find/i.test(pmE.error.message || '')) { advNote = 'Advances could not be read (' + pmE.error.message + ') — this report counts NextTrade / RTM payments in full.'; } }
          else {
            var lcP = {}; var ldP = {};
            spTx.forEach(function (tP) { lcP[tP.id] = tP.transfer_group_id || tP.classification === 'transfer' ? 'transfer' : (tP.classification || null); ldP[tP.id] = tP.posted_date || tP.date; });
            (pmE.data || []).forEach(function (eP) { if (eP.kind === 'payment_split' && eP.bank_transaction_id && Object.prototype.hasOwnProperty.call(ldP, eP.bank_transaction_id)) { var sp0 = ptSplits[eP.bank_transaction_id] || (ptSplits[eP.bank_transaction_id] = { fee: 0, advance: 0 }); sp0[eP.bucket] = r2(sp0[eP.bucket] + Number(eP.amount)); } });
            // v55.83-WF step C — the TX tax adjustments are RETIRED here: an "advance" no longer leaves the payment's category and
            // using or reclassifying held money no longer adds a professional fee. The transfer already counts once, in full
            // (above). An advance split never reduces what the blocks see either (the whole transfer was sent).
            Object.keys(ptSplits).forEach(function (kS) { ptSplits[kS].advance = 0; });
          }
        } catch (eAdv) { advNote = 'Advances could not be read — this report counts NextTrade / RTM payments in full.'; }
        var catRows = Object.values(byCat).sort(function (a6, b6) { return b6.total - a6.total; });
        var catRowsIn = Object.values(byCatIn).sort(function (a7, b7) { return b7.total - a7.total; });
        var notPnlOut = { count: 0, total: 0 }; var deductible = 0;
        catRows.forEach(function (c7) { if (c7.kind === 'not_pnl') { notPnlOut.count += c7.count; notPnlOut.total = r2(notPnlOut.total + c7.total); } else { deductible = r2(deductible + c7.total); } });
        var notPnlIn = { count: 0, total: 0 }; var taxable = 0;
        catRowsIn.forEach(function (c8) { if (c8.kind === 'not_pnl') { notPnlIn.count += c8.count; notPnlIn.total = r2(notPnlIn.total + c8.total); } else { taxable = r2(taxable + c8.total); } });
        // v55.83-QB — RTM third-party block. Payments = out-txns stamped
        // third_party_payer in the period; covered bills include wire payments
        // and historical reconciliations in their bill's category. The DEFAULT reports keep
        // the payment under its own category (ONE professional-fee line for
        // tax); the Stats radio re-buckets into the bills' REAL categories
        // client-side — both views total identically by construction.
        // v55.83-QY — the same block, PER paid-through company (RTM Capital,
        // NextTrade Industries, …). Payments are attributed by the company
        // stamped on the bank transaction; historical payments use the payer
        // recorded in the reconciliation even if the bill's "paid via" is blank or edited. The unlinked remainder is labeled by the
        // company's kind: service_provider → its FEE; affiliate → an ADVANCE
        // awaiting its costs (NextTrade: never a fee by default).
        // v55.83-XO — which bill payments were paid FROM A STARTING BALANCE (sql/v55-83-XO-starting-balance.sql). Read once: the
        // internal-view blocks and the shared funds calculation below use these SAME rows. Before XO is installed: none.
        // Only a payment whose starting balance is really on file carries it (the shared calculation counts only those too).
        // (Codex 22 Nov 14:52 P2) ONLY a table that is not there yet means "none"; any other read failure stops the report with a 503
        // (xoStop is answered AFTER this block, so no catch here can turn it into figures without the balances).
        var xoPays = LS.pays || []; var xoOf = {}; var xoKnown = {};
        var xoOb = await db.from('party_opening_balances').select('id, party, amount, as_of, visible_to_staff, corrects_id').limit(5000);
        if (xoOb.error && !isMissingOpeningsTable(xoOb.error)) { xoStop = openingsUnavailable(xoOb.error).message; throw new Error('XO_UNAVAILABLE'); }
        if (!xoOb.error) {
          (xoOb.data || []).forEach(function (o0) { xoKnown[o0.id] = true; });
          try { var xoRows = await fetchAll(function () { return db.from('vendor_bill_payments').select('id, party_opening_id').not('party_opening_id', 'is', null).order('id', { ascending: true }); }); (xoRows || []).forEach(function (x0) { xoOf[x0.id] = x0.party_opening_id; }); }
          catch (eXo) { xoStop = openingsUnavailable(eXo).message; throw new Error('XO_UNAVAILABLE'); }
        }
        xoPays = xoPays.map(function (p0) { var oid = xoOf[p0.id] || p0.party_opening_id || null; if (oid && xoKnown[oid]) { return oid === p0.party_opening_id ? p0 : Object.assign({}, p0, { party_opening_id: oid }); } return p0.party_opening_id ? Object.assign({}, p0, { party_opening_id: null }) : p0; });
        // (Codex 14:52 P1) a balance this caller may not see that counts in these dates: the spending block is withheld (an
        // explicit restricted state), never shown recalculated without it. The super admin sees everything.
        // (Codex 18:29 P1) "counts in these dates" = as of on / before the end date, OR a bill paid from it on / before that date.
        if (!xoOb.error) {
          var xoHidden = hiddenStartingBalances(xoOb.data || [], callerIsSuper, pTo, xoPays);
          if (xoHidden.length) { xoRestrict = { reason: HIDDEN_STARTING_BALANCE_REASON, hidden_starting_balances: xoHidden.length }; }
        }
        var historicalPayments = xoPays.filter(function (p) {
          return p.method === 'historical_reconciliation' && p.voided !== true && p.bank_transaction_id && p.paid_date >= pFrom && p.paid_date <= pTo;
        });
        var historicalPayerByPayment = Object.create(null);
        if (historicalPayments.length) {
          var historicalFundingIds = [...new Set(historicalPayments.map(function (p) { return p.bank_transaction_id; }))];
          var historicalFundingByPayment = new Map(historicalPayments.map(function (p) { return [p.id, p.bank_transaction_id]; }));
          for (var hi = 0; hi < historicalFundingIds.length; hi += 200) {
            var history = await db.from('party_reconciliations').select('party, bank_transaction_id, payment_ids').in('bank_transaction_id', historicalFundingIds.slice(hi, hi + 200));
            if (history.error) { return readFail('historical RTM / NextTrade bill payments', history.error); }
            (history.data || []).forEach(function (row) {
              (row.payment_ids || []).forEach(function (id) {
                if (historicalFundingByPayment.get(id) === row.bank_transaction_id) { historicalPayerByPayment[id] = row.party; }
              });
            });
          }
        }
        var managedSalesPeriod = null;
        if (comparePaid) {
          try {
            var privateNexttrade = await privateScope(db, userId);
            if (privateNexttrade.error) { throw new Error(privateNexttrade.error); }
            var nexttradeSources = await Promise.all([
              pTo >= NEXTRADE_KTC_PNL_FROM ? loadNextradeExpenses(db, fetchAll, privateNexttrade) : [],
              readManagedSalesPeriod(db, fetchAll, pFrom, pTo, callerIsSuper)
            ]);
            nextradeExpenses = nexttradeSources[0];
            managedSalesPeriod = nexttradeSources[1];
            managedSalesPeriod.lines = dropPrivate(managedSalesPeriod.lines, privateNexttrade);
          } catch (expenseError) { nextradeExpenseError = 'NextTrade expenses could not be verified for these dates. Retry the report.'; }
        }
        var nextradeChargeBillIds = new Set(nextradeExpenses.map(function (row) { return row.bill_id; }).filter(Boolean));
        var rtmBlk = null; var ptBlocks = []; var ptRtmPaidNote = null;
        try {
          var partiesP = await loadParties(db);
            // v55.83-SR — the blocks are built by src/lib/paid-through-blocks.js (same sums as before; a company with a
            // provider_from date is split at that date, and lines from it on are broken into bills / service fee / waiting)
            // v55.83-WF step C — every company line sits under the ONE tax key in spend.categories (above), so the blocks name the
            // same key: the internal view takes each payment out of exactly the line it was counted in. bank_category keeps what the bank line itself says.
            var ptLines = [];
            // The tax line, real-cost reallocation and details must see the same bank rows.
            spTx.forEach(function (txn) {
              var date = txn.posted_date || txn.date;
              var funding = txn.direction === 'out' && date >= pFrom && date <= pTo && isFundingLine(txn);
              if (funding) { ptLines.push({ id: txn.id, date: date, amount: txn.amount_abs, classification: taxKeyP, bank_category: txn.classification, payer: funding.payer, marked: funding.basis === 'marked', who: txn.merchant_name || txn.name || '' }); }
            });
            // v55.83-XR — money back in this window goes to its company's block as a money-back line: the tax line carries transfers −
            // money back, so the internal view takes out exactly that net; the block shows it as a not-P&L "money returned" row (never a
            // fee), and money back of a transfer in this same window lowers that transfer's waiting money instead (refunds)
            var ptRefunds = {};
            mbLines.forEach(function (m) { ptLines.push({ id: m.id, date: m.date, amount: r2(0 - m.amount), classification: taxKeyP, payer: m.payer, marked: true, money_back: true, transfer_id: m.transfer_id, who: m.who }); if (m.transfer_id) { ptRefunds[m.transfer_id] = r2((ptRefunds[m.transfer_id] || 0) + m.amount); } });
            var ptReqs = [];
            try {
              var ptIds = ptLines.map(function (x) { return x.id; });
              for (var qi = 0; qi < ptIds.length; qi += 200) {
                var wq = await db.from('wire_packages').select('bank_transaction_id, fee_amount, status, funding_txn_id').in('bank_transaction_id', ptIds.slice(qi, qi + 200));
                if (!wq.error) { ptReqs = ptReqs.concat(wq.data || []); }
              }
            } catch (eWq) { ptReqs = []; }
            // v55.83-AHP (Max 13 Dec 2026) — before 1 June 2026 RTM's own payments count as KTC's costs, by the category on RTM's line;
            // KTC bills paid via RTM win. The same rule and the same lines as the Tax portal Internal view.
            var ptProv = { pays: [] };
            if (pFrom < RTM_PROVIDER_PAYS_UNTIL) {
              try { ptProv = await rtmProviderPayInputs(ptRawDb, 'hub', catLabels, pFrom, pTo); } catch (eProv) { ptProv = { error: eProv }; }
              if (ptProv.error) { ptRtmPaidNote = 'RTM’s own payments could not be read, so before 1 Jun 2026 only bills paid via RTM are broken down. Retry the report.'; ptProv = { pays: [] }; }
            }
            ptBlocks = buildPaidThroughBlocks({ parties: partiesP, lines: ptLines, pays: xoPays, billById: billNameById, historicalPayerByPayment: historicalPayerByPayment, requests: ptReqs, catLabels: catLabels, kindOf: kindOf, from: pFrom, to: pTo, splits: ptSplits, refunds: ptRefunds, profKey: taxKeyP, nextradeBillIds: nextradeChargeBillIds, providerPays: ptProv.pays }); // TX: + extra fees · WF step C: the one tax key
            ptBlocks.forEach(function (blk) { if (partyKey(blk.payer) === 'rtm capital') { rtmBlk = blk; } });
        } catch (eR9) {
          rtmBlk = null; ptBlocks = [];
          if (nextradeChargeBillIds.size) { nextradeExpenseError = 'NextTrade reimbursements could not be verified for these dates. Retry the report.'; }
        }
        // v55.83-VY (Codex 13:07: "integrate helper into the actual route -> report -> FundsSent -> totals/export path") — the shared
        // funds calculation, fed with the WHOLE history of each company (a fee or a bill payment dated in this period can belong
        // to a transfer of an earlier one). Read-only. null when it cannot be worked out — the screen then says so.
        var partyFunds = null;
        try {
          // the reading lives in src/lib/party-funds-server.js (run for real in the test): company lines by mark or destination text,
          // wire packages by funding id OR attached bank line (Codex 13:37), each taken once
          var pfLoaded = await loadPartyFunds(db, { fetchAll: fetchAll, businessId: US_WAVE_BUSINESS_ID, parties: await loadParties(db), pays: xoPays, bills: billNameById, entries: (typeof pmE !== 'undefined' && pmE && pmE.data) || [], from: pFrom, to: pTo, approvalDb: payrollFilteredDb(db, payZD), startDb: admin() });
          partyFunds = pfLoaded.funds;
          // the bill's own file, so the screen can open it (the storage rules decide who may)
          partyFunds.forEach(function (company) {
            function attachBillFile(row) { var bill = billNameById[row.bill_id]; row.attachment_path = (bill && bill.attachment_path) || null; }
            company.transfers.forEach(function (transfer) {
              (transfer.lifetime_rows || []).forEach(attachBillFile);
              (transfer.as_of_rows || []).forEach(attachBillFile);
            });
            (company.period.applied_rows || []).forEach(attachBillFile);
            (company.period.from_starting_balance_rows || []).forEach(attachBillFile);
            ((company.paid_without_a_transfer && company.paid_without_a_transfer.period_rows) || []).forEach(attachBillFile);
          });
          // v55.83-XO (Codex 22 Nov 18:29 P1) — the WHOLE funds answer as this caller may see it, whatever dates were asked for: for
          // anyone but the super admin a hidden starting balance is left out entirely and its company's current block (whole history,
          // includes it) is withheld; a hidden balance that counts in these dates withholds the report (the explicit restricted state).
          var pfView = partyFundsForViewer(partyFunds, callerIsSuper, pTo); partyFunds = pfView.funds;
          if (pfView.restricted && !xoRestrict) { xoRestrict = { reason: HIDDEN_STARTING_BALANCE_REASON, hidden_starting_balances: pfView.restricted }; }
        } catch (ePf) { partyFunds = null; if (ePf && ePf.code === 'XO_UNAVAILABLE') { xoStop = ePf.message; throw new Error('XO_UNAVAILABLE'); } }
        // v55.83-XO (Max's (b): "NEW EXPENSE WHEN USED AFTER 6/1/2026") — bills paid from a starting balance on or after 1 June
        // 2026 are a new professional-fee expense in the TAX view, on their paid date. The amount is the shared calculation's own
        // period.tax_from_starting_balance (the same figure inside party-funds tax_professional_fees), so the two tax figures can
        // never disagree; only when that calculation could not be made do the blocks (same rows, same date rule) give it. It is
        // not bank money out (total_out / real_spending do not move). The internal view takes it back out of this line (the
        // blocks' from_starting_balance payments_by_cat) and shows the bills in their own categories.
        var sbTaxBy = {}; var sbTaxTotal = 0; var sbTaxCount = 0;
        if (partyFunds) {
          partyFunds.forEach(function (c9) { var a9 = r2((c9.period && c9.period.tax_from_starting_balance) || 0); if (!a9) { return; } sbTaxBy[c9.party] = a9; sbTaxTotal = r2(sbTaxTotal + a9); sbTaxCount += ((c9.period && c9.period.from_starting_balance_rows) || []).filter(function (r9) { return r9.paid_date >= STARTING_BALANCE_TAX_FROM; }).length; });
        } else {
          ptBlocks.forEach(function (b9) { (b9.payments_by_cat || []).forEach(function (p9) { if (p9.from_starting_balance) { sbTaxBy[b9.payer] = r2((sbTaxBy[b9.payer] || 0) + p9.total); sbTaxTotal = r2(sbTaxTotal + p9.total); sbTaxCount += p9.count || 0; } }); });
        }
        if (Array.isArray(partyFunds)) {
          var salesPayments = xoPays.filter(function (p) { return p.party_opening_id === MANAGED_SALES_OPENING_ID && p.voided !== true && p.paid_date >= pFrom && p.paid_date <= pTo; });
          var salesPaymentsTotal = salesPayments.reduce(function (total, p) { return r2(total + Number(p.amount || 0)); }, 0);
          if (salesPaymentsTotal) { sbTaxBy['NextTrade Industries'] = r2((sbTaxBy['NextTrade Industries'] || 0) + salesPaymentsTotal); sbTaxTotal = r2(sbTaxTotal + salesPaymentsTotal); sbTaxCount += salesPayments.length; }
        }
        fundingTax.transfers_count = fundingTax.count; fundingTax.transfers_total = fundingTax.total;
        fundingTax.from_starting_balance = sbTaxTotal; fundingTax.from_starting_balance_count = sbTaxCount; fundingTax.from_starting_balance_by_party = sbTaxBy;
        if (sbTaxTotal) {
          var sbCat = catRows.filter(function (c9) { return c9.key === taxKeyP; })[0];
          if (!sbCat) { sbCat = { key: taxKeyP, label: catLabels[taxKeyP] || 'Professional fees', kind: taxKeyP === '__professional_fees_pt' ? 'expense' : kindOf(taxKeyP), count: 0, total: 0 }; catRows.push(sbCat); }
          sbCat.total = r2(sbCat.total + sbTaxTotal); sbCat.count += sbTaxCount; sbCat.from_starting_balance = sbTaxTotal;
          if (sbCat.kind !== 'not_pnl') { deductible = r2(deductible + sbTaxTotal); } else { notPnlOut.total = r2(notPnlOut.total + sbTaxTotal); }
          catRows.sort(function (a6, b6) { return b6.total - a6.total; });
          fundingTax.count += sbTaxCount; fundingTax.total = r2(fundingTax.total + sbTaxTotal);
          Object.keys(sbTaxBy).forEach(function (k9) { fundingTax.by_party[k9] = r2((fundingTax.by_party[k9] || 0) + sbTaxBy[k9]); });
        }
        spend = { rtm: rtmBlk, paid_through: ptBlocks, party_funds: partyFunds, categories: catRows, transfers: trf, uncategorized: unc, total_out: totOut, rtm_paid_note: ptRtmPaidNote,
          real_spending: r2(totOut - trf.total), rows: spRows,
          returned_checks: contra, // ZO: also carries not_paired (returns naming a deposit that could not be matched) and the auto_paired figures. WO — returns (money out) and the deposits netted against them (money in); categories carry the NET
          deductible_spending: mbUnavailable ? null : deductible, not_pnl_out: notPnlOut,
          in_categories: catRowsIn, in_transfers: trfIn, in_uncategorized: uncIn, total_in: totIn,
          real_income: r2(totIn - trfIn.total), in_rows: inRows,
          category_rows_limited: body.inline_category_details === true ? categoryRowsLimited : undefined,
          taxable_income: mbUnavailable ? null : taxable, not_pnl_in: notPnlIn, advance_note: advNote, money_back_note: mbNote,
          // v55.83-XR — the money back could not be read: Professional fees and income are NOT complete; the screen says so and the pack refuses
          incomplete: mbUnavailable ? { reason: mbNote, affects: ['Professional fees', 'income by category', 'taxable income', 'deductible spending', 'Accountant pack'] } : null,
          // v55.83-WF step C — the tax presentation of money sent to RTM / NextTrade: one line, each transfer once, in full
          funds_sent_tax: { key: taxKeyP, label: catLabels[taxKeyP] || 'Professional fees', count: fundingTax.count, total: fundingTax.total, by_party: fundingTax.by_party, recategorized: fundingTax.recategorized, recategorized_total: fundingTax.recategorized_total,
            transfers_count: fundingTax.transfers_count, transfers_total: fundingTax.transfers_total, // v55.83-XO: count / total = transfers + starting-balance uses (1 June 2026 on)
            from_starting_balance: fundingTax.from_starting_balance, from_starting_balance_count: fundingTax.from_starting_balance_count, from_starting_balance_by_party: fundingTax.from_starting_balance_by_party,
            // v55.83-XR — money back in this window, already taken off that same line; net = what the line carries for the companies
            money_back: { count: moneyBackTax.count, total: moneyBackTax.total, by_party: moneyBackTax.by_party }, net: mbUnavailable ? null : r2(fundingTax.total - moneyBackTax.total) } };
        if (comparePaid && !xoRestrict) {
          try {
            if (nextradeExpenseError) { paidComparison = { unavailable: nextradeExpenseError }; }
            else if (!comparisonCategoriesOK) { paidComparison = { unavailable: 'Payment categories could not be loaded.' }; }
            else if (mbUnavailable || advNote) { paidComparison = { unavailable: 'The funding ledger could not be read completely.' }; }
            else { var partnerFeeLines = await fetchAll(function () { return db.from('vendor_bill_lines').select('id,bill_id,description,amount').eq('amount', NEXPAC_FEE_CENTS / 100).order('id'); });
              var visibleKtcTransactions = dropPrivate(sourceKtcTransactions, privateNexttrade);
              var accountIds = Array.from(new Set(spTx.concat(visibleKtcTransactions).map(function (line) { return line.account_id; }).filter(Boolean)));
              var comparisonAccounts = new Map();
              for (var ca = 0; ca < accountIds.length; ca += 200) {
                var accountRead = await db.from('plaid_accounts').select('plaid_account_id,name,mask,type').in('plaid_account_id', accountIds.slice(ca, ca + 200));
                if (accountRead.error) { throw new Error('Could not read KTC transaction accounts.'); }
                (accountRead.data || []).forEach(function (account) { comparisonAccounts.set(account.plaid_account_id, account); });
              }
              function withBankAccount(line) {
                var account = comparisonAccounts.get(line.account_id);
                return account && !isPrivateRow(line, privateNexttrade) ? { ...line, is_credit_card: account.type === 'credit',
                  account_label: (account.name || 'Account') + (account.mask ? ' •' + account.mask : '') } : line;
              }
              paidComparison = buildPaidComparison({
              bills: billNameById, payments: xoPays, customerPayments: paysP.filter(function (payment) { return !isPaymentVoid(payment) && usInv[payment.accounting_invoice_id]; }),
              spendingRows: comparisonOut, incomeRows: comparisonIn, bankLines: spTx.map(withBankAccount),
              sourceKtcTransactions: visibleKtcTransactions.map(withBankAccount), partnerFeeLines: partnerFeeLines,
              funds: partyFunds, labels: catLabels, kinds: catKinds, from: pFrom, to: pTo, billBusinessId: US_WAVE_BUSINESS_ID,
              nextradeExpenses, managedSalesLines: managedSalesPeriod?.lines, managedSalesBalance: managedSalesPeriod?.balance,
              privateBills: callerIsSuper ? {} : payZD.pay.ids, showRows: canRows, showPayrollDetails: callerIsSuper
            }); }
          } catch (compareError) { paidComparison = { unavailable: 'The payment breakdown could not be reconciled.' }; }
          if (vendorProofUnavailable && paidComparison && !paidComparison.unavailable) {
            paidComparison.notice = 'Vendor confirmation dates could not be read. These payments use their recorded Hub dates.';
          }
        }
      } catch (eSp) { spend = null; }
      periodStatsSafety.assertComplete();
      if (xoStop) { return NextResponse.json({ ok: false, unavailable: 'starting_balances', error: 'Could not read ' + xoStop + '. Nothing is shown, so no tax total, P&L or accountant pack is built without them. Try again in a moment.' }, { status: 503 }); }
      if (xoRestrict) { spend = null; } // explicit: spending_restricted below says why — never figures recalculated without the balance
      var psPayload = {
        invoices: { invoiced: invoiced, count: invCount, collected: collected, collected_count: colCount, collected_on_period: collectedCohort, collected_on_period_count: colCohortCount, still_open_from_period: stillOpen },
        bills: { billed: billed, count: billCount, paid: billsPaid, paid_count: billsPaidCount, still_open_from_period: billsOpen, disputed_open: billsDisputed },
        months: monthRows,
        spending: spend,
        // drill rows: every card's exact underlying records ("show where these numbers came from")
        drills: { invoiced: rowsInvoiced, collected: rowsCollected, collected_on_period: rowsCollectedCohort, open_invoices: rowsOpenInv,
                  billed: rowsBilled, bills_paid: rowsBillsPaid, open_bills: rowsOpenBills } };
      // v55.83-XK — a researcher ("P&L: See sales & revenue" off) never gets invoice, collected or income figures, whatever the
      // view switches say (they are refused for that person anyway); a failed permission read refuses the whole answer
      var rsPs = await revenueScope(db, userId); if (rsPs.error) { return NextResponse.json({ ok: false, error: rsPs.error }, { status: rsPs.status }); }
      if (!rsPs.canSee) { vis = Object.assign({}, vis, { inv: false, fin: false }); }
      // v55.83-ZD — who sees what of payroll in these figures (see the top of this action)
      if (payZD.isSuper !== true) {
        if (pnlPS) {
          var payIdsPS = payZD.pay.ids; var dr = psPayload.drills || {};
          ['billed', 'bills_paid', 'open_bills'].forEach(function (k) { if (Array.isArray(dr[k])) { dr[k] = dr[k].filter(function (x) { return !(x && payIdsPS[x.bill_id]); }); } });
          psPayload.bill_detail_note = 'The totals include payroll bills; their detail rows are shown to the super admin only.';
        } else {
          psPayload.bills = Object.assign({}, psPayload.bills, { payroll_note: payrollBillsNote(payZD) });
          psPayload.spending = null; psPayload.spending_restricted = { reason: 'payroll', words: SPENDING_WITHHELD, needs: 'pnl.view' };
          psPayload.months = (psPayload.months || []).map(function (m) { var c = Object.assign({}, m); ['net', 'net_cash'].forEach(function (k) { if (k in c) { c[k] = null; } }); c.net_restricted = true; return c; });
        }
      }
      psPayload = maskPeriodStats(psPayload, vis); // v55.83-RE — invoice figures P3, bank/financial P2, bills owed P1
      if (comparePaid && rsPs.canSee && canTotals && vis.fin && psPayload.spending) { psPayload.paid_comparison = paidComparison || { unavailable: 'The payment comparison could not be loaded.' }; }
      if (comparePaid && pTo >= '2026-06-01' && rsPs.canSee && canTotals && vis.fin && psPayload.spending && !paidComparison?.nextrade_operating) {
        psPayload.internal_expenses_error = nextradeExpenseError || paidComparison?.unavailable || 'The expense sources could not be reconciled. Retry the report.';
      }
      if (body.view === 'books' && !userHasPermission(rsPs.ctx, MARGIN_PERMISSION)) { psPayload = booksOpenInvoices(psPayload); }
      // Max 9 Dec — Books "Still open" needs Managerial accounting insight: without it the total and its rows are not sent
      // Max 9 Dec — Managerial accounting insight: Stats AND Books get no invoice totals / income side without the switch (the same mask for both)
      psPayload = maskStatsInsight(psPayload, userHasPermission(rsPs.ctx, MANAGERIAL_INSIGHT) === true);
      if (psPayload.insight_restricted === true) { delete psPayload.paid_comparison; delete psPayload.internal_expenses_error; psPayload.revenue_restricted = true; } // Max 9 Dec — the paid comparison (Profitability) is collected invoice money
      if (!rsPs.canSee) { psPayload.revenue_restricted = true; }
      if (xoRestrict) { psPayload.spending = null; psPayload.spending_restricted = { reason: xoRestrict.reason, hidden_starting_balances: xoRestrict.hidden_starting_balances, words: 'Spending, tax and P&L figures for these dates are withheld: they ' + xoRestrict.reason + '. Ask the super admin.' }; } // v55.83-XO
      psPayload.totals_masked = !canTotals; psPayload.rows_visible = canRows; psPayload.vis = vis; psPayload.date_filters_locked = pLocked;
      psPayload.from = pFrom; psPayload.to = pTo; psPayload.ok = true; psPayload.marker = API_BUILD_MARKER;
      periodStatsSafety.assertComplete();
      psPayload.currency = 'USD';
      psPayload.history_coverage = { status: 'unverified', complete: false, scope: 'hub_records_only',
        reason: 'Complete Hub reads do not establish complete historical books. Independent bank and Wave account-period reconciliation has not been supplied.' };
      if (psPayload.spending) { psPayload.spending.currency = 'USD'; }
      return NextResponse.json(psPayload);
    }

    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (e) {
    if (periodStatsSafety && periodStatsSafety.failure) {
      var readFailure = periodStatsSafety.failure;
      return NextResponse.json({ ok: false, unavailable: 'period_stats', code: readFailure.code, error: readFailure.message }, { status: readFailure.status });
    }
    // v55.83-UQ — the database refused the exact same bill (two people saving it at the same moment): a plain 409, not a server error
    if (/HUB_EXACT_DUPLICATE/.test(String((e && e.message) || ''))) { return NextResponse.json({ error: exactDupMessage(e.message).replace('It was NOT added again', 'It was NOT saved'), duplicate: true, duplicate_level: 'exact' }, { status: 409 }); }
    // v55.83-US — a database guard refused it (payment over what is left / void while paid): a plain 409 with its own words
    if (/HUB_GUARD/.test(String((e && e.message) || ''))) { return NextResponse.json({ error: String(e.message).replace(/^[sS]*HUB_GUARD:s*/, '') + ' Nothing was changed.' }, { status: 409 }); }
    return NextResponse.json({ error: (e && e.message) || 'Bills request failed.' }, { status: 500 });
  }
}

