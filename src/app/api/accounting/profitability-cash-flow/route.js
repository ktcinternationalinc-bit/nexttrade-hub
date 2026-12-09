import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { POST as periodReport } from '../bills/route';
import { loadCashProfitability, attachNexttradeProductCosts } from '../../../../lib/profitability-cash-source';
import { loadNextradeInvoicesForCosts } from '../../../../lib/nextrade-invoice-evidence';
import { loadNextradeCostMappings, safeOwnGroups } from '../../../../lib/nextrade-cost-mapping-server';
import { loadActiveNextradeMatches } from '../../../../lib/nextrade-exact-cost-server';
import { loadNtLineCosts } from '../../../../lib/nextrade-line-costs-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { loadNextradeExpenses } from '../../../../lib/nextrade-expenses-server';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { acctAccess } from '../../../../lib/accounting-access';
import { privateScope, dropPrivate } from '../../../../lib/private-accounts-server';
import { windowFloorFor, clampFrom } from '../../../../lib/visibility-window-server';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { fetchAllPagesStrict } from '../../../../lib/paged-fetch';
import { buildProfitabilityCashFlow, summarizeVendorBills } from '../../../../lib/profitability-cash-flow';
import { summarizeProfitabilityCoverage } from '../../../../lib/profitability-cash-coverage';
import { loadReportSelections } from '../../../../lib/profitability-report-selections-server';
import { cashReportRequest, reportReadRequest, readReportResponse } from '../../../../lib/profitability-cash-request';
import { inboundBillDateIndex, redactInboundReportEvidence } from '../../../../lib/profitability-window';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';
export const maxDuration = 180;
const MARKER = 'profitability-cash-flow-v1';
const json = (value, status = 200) => NextResponse.json({ ...value, marker: MARKER }, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function timedRead(stage, read) {
  const started = Date.now();
  console.info('[profitability-read]', stage, 'start');
  try {
    const result = await read();
    console.info('[profitability-read]', stage, 'ok', Date.now() - started);
    return result;
  } catch (error) {
    console.info('[profitability-read]', stage, 'error', Date.now() - started);
    throw error;
  }
}

export async function POST(request) {
  try {
    let body;
    try { body = await request.json(); } catch (_) { return json({ ok: false, error: 'Invalid request.' }, 400); }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    let options;
    try { options = cashReportRequest(body, today); } catch (error) { return json({ ok: false, error: error.message }, 400); }
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return json({ ok: false, error: 'The reporting connection is not configured.' }, 503);
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const who = await verifiedCaller(request, body, createClient);
    if (who.error) return json({ ok: false, error: who.error }, who.status || 401);
    const ctx = await loadUserPermissions(db, who.userId);
    if (ctx.readError) return json({ ok: false, error: 'Report permissions could not be verified.' }, 503);
    if (!acctAccess(ctx.isSuperAdmin, ctx.mp, ctx.role, 'ktc').access ||
      !['pnl.view', 'pnl.view_margin', 'pnl.view_revenue', 'accounting.view_totals', 'accounting.view_invoicing', 'accounting.managerial_insight'].every(key => userHasPermission(ctx, key))) { // Max 9 Dec — + Managerial accounting insight
      return json({ ok: false, error: 'This report requires KTC accounting access, profitability, revenue, margin, financial totals, invoicing access and Managerial accounting insight.' }, 403);
    }
    const canNexttrade = userHasPermission(ctx, 'company.nextrade.view');
    if ((options.includeNexttrade || options.includeNexttradeSales) && !canNexttrade) return json({ ok: false, error: 'NextTrade reporting access is required for this option.' }, 403);
    const window = await windowFloorFor(db, ctx);
    if (window.error) return json({ ok: false, error: window.error }, 503);
    const requestedFrom = options.from;
    options.from = clampFrom(options.from, window.floor);
    if (!userHasPermission(ctx, 'accounting.change_dates')) {
      options.from = options.from < '2026-06-01' ? '2026-06-01' : options.from;
      options.to = options.to > today ? today : options.to;
    }
    if (options.from > options.to) return json({ ok: false, error: 'This period is outside your permitted history window.' }, 403);
    const privateAccounts = await privateScope(db, who.userId);
    if (privateAccounts.error) return json({ ok: false, error: privateAccounts.error }, 503);

    const payroll = await payrollBillScope(db, who.userId);
    if (payroll.error) return json({ ok: false, error: payroll.error }, payroll.status || 503);
    options.reportSelections = await loadReportSelections(db, { from: options.from, to: options.to, floor: window.floor });
    // Independent read-only sources start only after every caller gate has passed.
    const [profitability, stats] = await Promise.all([
      timedRead('order-costs', () => loadCashProfitability(payrollFilteredDb(db, payroll), { ...options, floor: window.floor })),
      timedRead('period-stats', () => readReportResponse(periodReport, reportReadRequest(request, '/api/accounting/bills', {
        action: 'period_stats', user_id: who.userId, from: options.from, to: options.to, paid_comparison: true,
      }), 'Bills and cash sources')),
    ]);
    if (stats.totals_masked || stats.revenue_restricted || stats.spending_restricted || !stats.vis?.fin || !stats.vis?.inv || stats.rows_visible === false) {
      return json({ ok: false, error: 'The underlying financial records are restricted for this account.' }, 403);
    }
    if (stats.from !== options.from || stats.to !== options.to) return json({ ok: false, error: 'The source reports returned different date boundaries. No combined result was produced.' }, 503);

    stats.nexttrade_invoice_sources = [];
    stats.nexttrade_invoices_available = false;
    let nexttradeCostInvoices = [];
    let nexttradeMappings = [];
    let nexttradeExactMatches = null;
    let nexttradeNtGroups;
    let nexttradeLineCosts = null;
    if (canNexttrade && options.includeNexttradeSales) {
      // Cost reservations span authorized invoice months; displayed sales do not.
      const costFloor = window.floor && window.floor > '2026-06-01' ? window.floor : '2026-06-01';
      const costThrough = options.to > today ? options.to : today;
      nexttradeCostInvoices = await timedRead('nexttrade-invoices', () => fetchAllPagesStrict((start, end) => db.from('nextrade_sales_invoices')
        .select('id,company_id,source_business_id,source_key,source_hash,invoice_number,invoice_date,customer,currency,status,subtotal,tax,total,line_items,included,revision')
        .eq('company_id', 'NEXTRADE_BOOKS').eq('source_business_id', 'ab963999-2347-4d70-9c92-1795c39c6f21')
        .gte('invoice_date', costFloor).lte('invoice_date', costThrough)
        .order('id').range(start, end)));
      const evidence = await timedRead('nexttrade-original-lines', () => loadNextradeInvoicesForCosts(db, nexttradeCostInvoices, { floor: window.floor }));
      nexttradeCostInvoices = evidence.invoices;
      nexttradeMappings = await loadNextradeCostMappings(db, { productCodes: [...new Set(nexttradeCostInvoices.flatMap(invoice => invoice.line_items || []).map(line => line.product_code).filter(Boolean))] });
      // NT exact match (Claude) — exact matches to supplier bill lines (null until its SQL is installed = none)
      nexttradeExactMatches = await timedRead('nexttrade-exact-matches', () => loadActiveNextradeMatches(db));
      // NT own groups (Claude, Max 4 Dec) — NextTrade-only groups (none until their SQL is run = costing unchanged)
      nexttradeNtGroups = await timedRead('nexttrade-own-groups', () => safeOwnGroups(db));
      // NT typed line costs (Claude, Max 4 Dec) — costs typed on NextTrade lines (null until its SQL is run = costing unchanged)
      nexttradeLineCosts = await timedRead('nexttrade-line-costs', () => loadNtLineCosts(db));
      stats.nexttrade_invoice_sources = nexttradeCostInvoices.filter(invoice => invoice.invoice_date >= options.from && invoice.invoice_date <= options.to);
      stats.nexttrade_invoices_available = true;
    }

    const transactions = await fetchAllPagesStrict((start, end) => db.from('bank_transactions')
      .select('id,date,posted_date,amount_abs,direction,account_id,account_type,account_subtype,iso_currency,pending,classification,transfer_group_id,third_party_payer,matched_invoice_id,review_status,name,merchant_name,plaid_transaction_id,bank_source,wave_category_name,wave_account_name,wave_account_id,wave_category_is_uncategorized,hub_category,company_category,category_verified,linked_type,linked_id')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID)
      .or('and(posted_date.gte.' + options.from + ',posted_date.lte.' + options.to + '),and(posted_date.is.null,date.gte.' + options.from + ',date.lte.' + options.to + ')')
      .order('id').range(start, end));
    const accountRows = await fetchAllPagesStrict((start, end) => db.from('plaid_accounts')
      .select('plaid_account_id,name,official_name,mask,type,subtype,wave_business_id,iso_currency,updated_at')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).order('plaid_account_id').range(start, end));
    const accounts = dropPrivate(accountRows, privateAccounts, 'plaid_account_id');
    const byAccount = new Map(accounts.map(row => [row.plaid_account_id, row]));
    const visibleTransactions = dropPrivate(transactions, privateAccounts).filter(row => byAccount.has(row.account_id)).map(row => {
      const account = byAccount.get(row.account_id);
      return { ...row, account_label: account ? [account.name || account.official_name, account.mask].filter(Boolean).join(' - ') : 'Unmapped account',
        is_credit_card: account?.type === 'credit' || account?.subtype === 'credit card' || row.account_subtype === 'credit card' };
    });
    stats.raw_bank_transactions = visibleTransactions;
    stats.accounts = accounts;
    stats.bank_splits = [];
    stats.bill_payment_links = [];
    for (let index = 0; index < visibleTransactions.length; index += 200) {
      const ids = visibleTransactions.slice(index, index + 200).map(row => row.id);
      const splits = await fetchAllPagesStrict((start, end) => db.from('bank_transaction_splits')
        .select('id,bank_transaction_id,split_amount,category,wave_account_name,linked_type,linked_id')
        .in('bank_transaction_id', ids).order('id').range(start, end));
      stats.bank_splits.push(...splits);
      const payments = await fetchAllPagesStrict((start, end) => payrollFilteredDb(db, payroll).from('vendor_bill_payments')
        .select('id,bill_id,bank_transaction_id,amount,voided').in('bank_transaction_id', ids).order('id').range(start, end));
      stats.bill_payment_links.push(...payments);
    }
    stats.expense_categories = await fetchAllPagesStrict((start, end) => db.from('expense_categories')
      .select('key,label,kind').order('key').range(start, end));
    stats.raw_bills = await fetchAllPagesStrict((start, end) => payrollFilteredDb(db, payroll).from('vendor_bills')
      .select('id,bill_number,vendor_name,bill_date,currency,total_amount,category,record_status,validation_status,disputed,release_number,shipment_direction,bill_type,paid_via,attachment_path')
      .or('wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID)
      .gte('bill_date', options.from).lte('bill_date', options.to).order('id').range(start, end));
    const reportBillIds = new Set(stats.raw_bills.map(bill => bill.id));
    const periodBankIds = new Set(transactions.map(transaction => transaction.id));
    // Reserve a bill's cost across all authorized funding, not just transfers
    // whose bills happen to be dated in this displayed period.
    const linkedWireIds = [...new Set((stats.spending?.party_funds || []).filter(funds => /^rtm(?: capital)?$/i.test(funds.party))
      .flatMap(funds => (funds.transfers || []).filter(transfer => transfer.id && !periodBankIds.has(transfer.id)
        && [...(transfer.lifetime_rows || transfer.as_of_rows || []), ...(transfer.approved_bill_rows || [])].some(allocation => allocation.bill_id))
        .map(transfer => transfer.id)))];
    stats.rtm_funding_bank = [];
    for (let index = 0; index < linkedWireIds.length; index += 200) {
      const { data, error } = await db.from('bank_transactions').select('id,date,posted_date,account_id,amount_abs,iso_currency,direction,pending,review_status')
        .eq('wave_business_id', US_WAVE_BUSINESS_ID).in('id', linkedWireIds.slice(index, index + 200));
      if (error) throw new Error('Bank evidence for linked RTM funding could not be read.');
      stats.rtm_funding_bank.push(...dropPrivate(data || [], privateAccounts).filter(bank => {
        const account = byAccount.get(bank.account_id);
        const date = bank.posted_date || bank.date;
        return account && account.type !== 'credit' && account.subtype !== 'credit card' && date && (!window.floor || date >= window.floor);
      }));
    }
    // Late bill allocations explain the original funding month. Read only the
    // linked bills behind authorized bank rows, never another company's books.
    const fundingIds = new Set([...visibleTransactions, ...stats.rtm_funding_bank].map(bank => bank.id));
    const externalBillIds = [...new Set((stats.spending?.party_funds || []).filter(funds => /^rtm(?: capital)?$/i.test(funds.party))
      .flatMap(funds => (funds.transfers || []).filter(transfer => fundingIds.has(transfer.id))
        .flatMap(transfer => [...(transfer.lifetime_rows || transfer.as_of_rows || []), ...(transfer.approved_bill_rows || [])]
          .map(row => row.bill_id).filter(id => id && !reportBillIds.has(id)))))];
    stats.rtm_linked_bills = [];
    for (let index = 0; index < externalBillIds.length; index += 200) {
      const linked = await fetchAllPagesStrict((start, end) => {
        let query = payrollFilteredDb(db, payroll).from('vendor_bills')
          .select('id,bill_number,vendor_name,bill_date,currency,total_amount,category,record_status,validation_status,disputed,release_number,shipment_direction,bill_type,paid_via,attachment_path')
          .or('wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID)
          .in('id', externalBillIds.slice(index, index + 200));
        if (window.floor) query = query.gte('bill_date', window.floor);
        return query.order('id').range(start, end);
      });
      stats.rtm_linked_bills.push(...linked);
    }
    const nexttradeLinks = await fetchAllPagesStrict((start, end) => db.from('company_bill_links').select('id,bill_id')
      .eq('company_id', 'NEXTRADE_BOOKS').eq('status', 'active').order('id').range(start, end));
    stats.nexttrade_bill_ids = nexttradeLinks.map(row => row.bill_id);
    const nexttradeOverlay = options.includeNexttrade || options.includeNexttradeSales;
    const paidBillIds = new Set(stats.bill_payment_links.filter(link => !link.voided).map(link => link.bill_id));
    const linkedKtcExpense = options.includeKtc && nexttradeLinks.some(link => reportBillIds.has(link.bill_id)
      || paidBillIds.has(link.bill_id) || externalBillIds.includes(link.bill_id));
    const expenses = canNexttrade && (nexttradeOverlay || linkedKtcExpense)
      ? await loadNextradeExpenses(payrollFilteredDb(db, payroll), build => fetchAllPagesStrict((start, end) => build().range(start, end)), privateAccounts, payroll.isSuper ? null : payroll.pay.splitSourceIds)
      : [];
    stats.ktc_nextrade_expense_splits = expenses.filter(row => row.split_category && (!row.payroll || payroll.isSuper));
    if (canNexttrade && nexttradeOverlay) {
      const sourceIds = [...new Set(expenses.map(row => row.source_transaction_id))];
      const sourceRows = [];
      for (let index = 0; index < sourceIds.length; index += 200) {
        const result = await db.from('bank_transactions').select('id,posted_date,iso_currency,account_id,review_status,pending,direction')
          .eq('wave_business_id', 'NEXTRADE_BOOKS').in('id', sourceIds.slice(index, index + 200));
        if (result.error) throw new Error('NextTrade posting evidence could not be read.');
        sourceRows.push(...result.data);
      }
      const sourceById = new Map(sourceRows.map(row => [row.id, row]));
      stats.nexttrade_expense_sources = expenses.map(row => {
        const source = { ...sourceById.get(row.source_transaction_id), ...row };
        return row.payroll && !payroll.isSuper ? { ...source, cents: null, who: 'Warehouse staff', bill_id: null, payroll_restricted: true } : source;
      });
    }
    if (!canNexttrade && stats.paid_comparison) {
      for (const key of ['nextrade_charges', 'nextrade_reimbursements', 'managed_sales_receipts', 'managed_sales_remittances']) stats.paid_comparison[key] = { rows: [] };
    }
    // This tab uses the scoped canonical expense rows above, not the legacy
    // comparison's aggregate payroll rows or a second copy of those expenses.
    if (stats.paid_comparison) stats.paid_comparison.nextrade_charges = { rows: [] };
    const coverage = summarizeProfitabilityCoverage({ accounts, transactions: visibleTransactions, from: options.from, to: options.to });
    coverage.unmappedAccountRows = dropPrivate(transactions, privateAccounts).filter(row => !byAccount.has(row.account_id)).length;
    // A mapped feed inventory is not an independent Wave ledger reconciliation.
    coverage.complete = false;
    coverage.sourceScope = {
      ktcActivity: 'bank_transactions', accountInventory: 'plaid_accounts',
      waveLedger: 'NOT_LOADED_OR_RECONCILED',
      cashOnHand: { movementSource: 'bank_transactions', auditSource: 'cash_entries', auditRowsAdded: false },
    };
    const generatedAt = new Date().toISOString();
    const costedProfitability = options.includeNexttradeSales
      ? attachNexttradeProductCosts(profitability, nexttradeCostInvoices, { floor: window.floor, nexttradeMappings, exactMatches: nexttradeExactMatches || undefined, ntGroups: nexttradeNtGroups, lineCosts: nexttradeLineCosts || undefined }) : profitability;
    const report = buildProfitabilityCashFlow({ profitability: costedProfitability, periods: [{ from: options.from, to: options.to, stats }], coverage, generatedAt }, options);
    report.vendorBills = summarizeVendorBills(stats.raw_bills, stats.nexttrade_bill_ids, report.monthly.map(row => row.month));
    report.warnings.push({ code: 'ktc_wave_coverage_unverified',
      message: 'KTC bank, card and cash activity covers only authorized Hub bank transactions and the supplied account inventory. Wave-only or archived ledger activity has not been independently loaded or reconciled. Mapped accounts and periods with no supplied activity do not establish complete coverage or zero balances.',
      sourceId: null, month: null });
    const revision = createHash('sha256').update(JSON.stringify({ profitability: costedProfitability, stats, options })).digest('hex').slice(0, 16);
    const visibleReport = redactInboundReportEvidence(report, window.floor, { billDates: inboundBillDateIndex(costedProfitability) });
    return json({ ok: true, report: { ...visibleReport, revision, generated_at: generatedAt, coverage,
      selection_preferences: ctx.isSuperAdmin ? options.reportSelections : [], can_manage_selections: ctx.isSuperAdmin === true,
      can_manage_nexttrade_invoices: canNexttrade && userHasPermission(ctx, 'company.nextrade.manage'),
      scope: { company: 'KTC', currency: options.currency, from: options.from, to: options.to, requested_from: requestedFrom,
        history_limited: requestedFrom !== options.from, private_accounts_filtered: !privateAccounts.all },
      refresh: { interval_seconds: null, mode: 'manual_button_only', stored_report_cache: false } } });
  } catch (error) {
    return json({ ok: false, error: error.message || 'The report could not be refreshed.' }, error.status || 503);
  }
}
