// /api/accounting/bank-write — v55.83-IP.
// CORE WORKFLOW FIX. The Bank Review write operations (categorize a bank transaction, link a
// transaction to an invoice, set review status, unmatch) were done DIRECTLY from the browser via the
// Supabase client. That client runs as the "authenticated" role and is subject to row-level-security.
// This app authenticates by EMAIL (users.id != auth.uid()), so any RLS policy keyed to auth.uid()
// silently filters those writes to ZERO rows — the save "succeeds" but nothing persists, and nothing
// can then transfer to Wave. THIS endpoint performs the same writes with the SERVICE-ROLE key, which
// bypasses RLS entirely, so categorize + link ALWAYS persist regardless of the live DB's RLS state.
// Permission is enforced in code (assertPermission). SWC-safe: var + string concat.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { learnRule, waveAccountForCategory, applyRuleToAll, applyLookAlikes } from '../../../../lib/expense-rules-server'; // v55.83-PI/PZ — remember picks + Wave ride-along
import { audit } from '../../../../lib/audit-server'; // v55.83-QI — who did what, when (append-only, fail-soft)
import { assertPermission } from '../../../../lib/server-permissions';
import { refusePending } from '../../../../lib/pending-guard'; // v55.83-XT
import { authorizeBankIdentity, bankSuperAdminIds, readBankJson, BankVisibilityError, bankVisibilityErrorResponse } from '../../../../lib/bank-visibility';
import { classifyApplication, roundMoney, isPaymentVoid, bankAllocationStatus, summarizeBankAllocation } from '../../../../lib/payment-matching';
import { exclusiveUseOf, withExclusiveUse } from '../../../../lib/bank-line-exclusive'; // v55.83-YD / YF — one bank line, one use
import { payrollBillScope, payrollFilteredDb, requestNamesPayroll, payrollLinesNote } from '../../../../lib/payroll-bills'; // v55.83-ZD rev3 — payroll bank lines

var API_BUILD_MARKER = 'v55.83-IP-bank-write';
var API_ROUTE = '/api/accounting/bank-write';

// v55.83-JF — server-side money-conservation check for a bank transaction. This is the AUTHORITATIVE
// gate: the route uses the service-role key (bypasses RLS), so the client-side allocation gating in
// JC is not enough — a direct POST could otherwise approve a partially-allocated deposit. Sums every
// piecewise disposition (non-void invoice payments + saved split lines + OPEN unapplied deposits) and
// compares to the transaction amount. Returns the bankAllocationStatus verdict.
async function allocationForTxn(db, txnId) {
  var tR = await db.from('bank_transactions').select('amount, amount_abs').eq('id', txnId).limit(1);
  if (tR && tR.error) { throw tR.error; }
  var t = (tR && tR.data && tR.data.length) ? tR.data[0] : null;
  if (!t) { return { missing: true }; }
  var total = Number(t.amount_abs != null ? t.amount_abs : Math.abs(Number(t.amount) || 0));
  var pR = await db.from('accounting_invoice_payments').select('amount, voided, sync_status').eq('bank_transaction_id', txnId);
  if (pR && pR.error) { throw pR.error; }
  // v55.83-JK — select linked_type so summarizeBankAllocation can EXCLUDE invoice-linked splits (their
  // dollars are already counted as the payment row — counting both double-counts, the bug Codex caught).
  var sR = await db.from('bank_transaction_splits').select('split_amount, linked_type').eq('bank_transaction_id', txnId);
  if (sR && sR.error) { throw sR.error; }
  var uR = await db.from('unapplied_deposits').select('amount, status').eq('bank_transaction_id', txnId);
  if (uR && uR.error) { throw uR.error; }
  // v55.83-JI schema-safe — status only (customer_credits has no guaranteed `voided` column; unmatch
  // sets reversed credits to status='void', excluded by the open-status check in summarizeBankAllocation).
  var cR = await db.from('customer_credits').select('amount, status').eq('source_transaction_id', txnId);
  if (cR && cR.error) { throw cR.error; }
  var exT = await exclusiveUseOf(db, txnId); if (exT.error) { throw new Error(exT.error); }
  if (exT.use) { return withExclusiveUse(summarizeBankAllocation({ total: total, payments: (pR && pR.data) || [], splits: (sR && sR.data) || [], unapplied: (uR && uR.data) || [], credits: (cR && cR.data) || [] }), exT); } // v55.83-YD / YF — taken whole: nothing left
  return summarizeBankAllocation({ total: total, payments: (pR && pR.data) || [], splits: (sR && sR.data) || [], unapplied: (uR && uR.data) || [], credits: (cR && cR.data) || [] });
}

// Server-side invoice recompute — mirrors BankReviewTab.recomputeInvoice + push-payment.
// paid = wave_imported_paid + SUM(non-void Hub payment rows). Never writes a negative balance.
async function recompute(db, invId) {
  if (!invId) { return; }
  var invR = await db.from('accounting_invoices').select('total_amount, wave_imported_paid').eq('id', invId);
  if (invR && invR.error) { throw invR.error; }
  var inv = (invR && invR.data && invR.data.length) ? invR.data[0] : null;
  if (!inv) { return; }
  var payR = await db.from('accounting_invoice_payments').select('amount, voided, sync_status').eq('accounting_invoice_id', invId);
  if (payR && payR.error) { throw payR.error; }
  var total = Number(inv.total_amount) || 0;
  var paid = Number(inv.wave_imported_paid) || 0;
  var rows = (payR && payR.data) || [];
  var i;
  for (i = 0; i < rows.length; i++) { if (!isPaymentVoid(rows[i])) { paid += Number(rows[i].amount) || 0; } }
  paid = roundMoney(paid);
  var bal = roundMoney(Math.max(0, total - paid));
  var st = paid <= 0.0001 ? 'unpaid' : (bal <= 0.0001 ? 'paid' : 'partial');
  var upd = await db.from('accounting_invoices').update({ amount_paid: paid, balance_due: bal, payment_status: st }).eq('id', invId);
  if (upd && upd.error) { throw upd.error; }
  return { amount_paid: paid, balance_due: bal, payment_status: st };
}

function normDuplicateText(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 80); }
function txnAmountCents(t) { return Math.round(Number(t && t.amount_abs != null ? t.amount_abs : Math.abs(Number(t && t.amount) || 0)) * 100); }
function duplicateKeyForRow(t, acctMap, activeBiz) {
  if (!t) { return null; }
  var d = String(t.posted_date || t.date || '').substring(0, 10);
  if (!d || t.pending === true || !t.account_id) { return null; }
  var pa = acctMap && acctMap[t.account_id] ? acctMap[t.account_id] : null;
  var accountKey = pa && pa.mask ? ('mask:' + pa.mask) : ('acct:' + t.account_id);
  var bankKey = normDuplicateText(t.bank_source || '');
  var desc = t.check_number ? ('check' + normDuplicateText(t.check_number)) : normDuplicateText(t.name || t.merchant_name || '');
  if (!desc || txnAmountCents(t) <= 0) { return null; }
  return String(t.wave_business_id || activeBiz || 'no-silo') + '|' + bankKey + '|' + accountKey + '|' + d + '|' + String(t.direction || '') + '|' + String(t.iso_currency || '') + '|' + txnAmountCents(t) + '|' + String(t.channel || '') + '|' + desc;
}

async function protectedBankTxnIds(db, rowsOrIds) {
  var ids = [];
  (rowsOrIds || []).forEach(function (x) { var id = typeof x === 'string' ? x : (x && x.id); if (id && ids.indexOf(id) < 0) { ids.push(id); } });
  var protectedIds = {};
  function mark(id) { if (id) { protectedIds[id] = true; } }
  (rowsOrIds || []).forEach(function (x) {
    if (!x || typeof x === 'string') { return; }
    if (x.review_status === 'approved' || x.review_status === 'reviewed' || x.review_status === 'ignored' || x.review_status === 'needs_clarification') { mark(x.id); }
    if (x.matched_invoice_id || x.linked_id || x.linked_type) { mark(x.id); }
  });
  if (!ids.length) { return protectedIds; }
  var mR = await db.from('payment_matches').select('bank_transaction_id, voided').in('bank_transaction_id', ids);
  if (mR && mR.error) { throw mR.error; }
  ((mR && mR.data) || []).forEach(function (m) { if (m && m.voided !== true) { mark(m.bank_transaction_id); } });
  var pR = await db.from('accounting_invoice_payments').select('bank_transaction_id, voided, sync_status').in('bank_transaction_id', ids);
  if (pR && pR.error) { throw pR.error; }
  ((pR && pR.data) || []).forEach(function (p) { if (p && !isPaymentVoid(p)) { mark(p.bank_transaction_id); } });
  var sR = await db.from('bank_transaction_splits').select('bank_transaction_id').in('bank_transaction_id', ids);
  if (sR && sR.error) { throw sR.error; }
  ((sR && sR.data) || []).forEach(function (s) { mark(s && s.bank_transaction_id); });
  var uR = await db.from('unapplied_deposits').select('bank_transaction_id, status').in('bank_transaction_id', ids);
  if (uR && uR.error) { throw uR.error; }
  ((uR && uR.data) || []).forEach(function (u) { if (!u.status || u.status === 'open') { mark(u.bank_transaction_id); } });
  var cR = await db.from('customer_credits').select('source_transaction_id, status').in('source_transaction_id', ids);
  if (cR && cR.error) { throw cR.error; }
  ((cR && cR.data) || []).forEach(function (c) { if (!c.status || c.status === 'open') { mark(c.source_transaction_id); } });
  return protectedIds;
}

async function bankLinkHasAccountingActivity(db, connectionId, accountIds, companyId) {
  const pageSize = 200;
  const ids = accountIds.map(accountId => '"' + accountId.replace(/["\\]/g, '\\$&') + '"').join(',');
  let afterId;
  while (true) {
    // Older deployments can lack optional markers such as wave_transaction_id.
    let query = db.from('bank_transactions')
      .select('*')
      .order('id').limit(pageSize);
    if (companyId) {
      query = query.eq('account_id', accountIds[0])
        .or('connection_id.eq.' + connectionId + ',connection_id.is.null')
        .or('wave_business_id.eq.' + companyId + ',wave_business_id.is.null');
    } else if (ids) {
      // Include legacy account rows without a connection ID. A different link's rows stay separate.
      query = query.or('connection_id.eq.' + connectionId + ',and(connection_id.is.null,account_id.in.(' + ids + '))');
    } else {
      query = query.eq('connection_id', connectionId);
    }
    if (afterId) query = query.gt('id', afterId);
    const { data: rows, error } = await query;
    if (error) throw error;
    if (!rows.length) return false;
    if (rows.some(row => row.classification || row.company_category || row.wave_account_id || row.wave_transaction_id ||
      row.category_verified || row.transfer_group_id || row.matched_at)) return true;
    if (Object.keys(await protectedBankTxnIds(db, rows)).length) return true;
    const transactionIds = rows.map(row => row.id);
    const references = await Promise.all([
      db.from('vendor_bill_payments').select('bank_transaction_id').in('bank_transaction_id', transactionIds)
        .or('voided.is.null,voided.eq.false').limit(1),
      db.from('wire_packages').select('bank_transaction_id').in('bank_transaction_id', transactionIds)
        .eq('status', 'attached').limit(1),
      ...(companyId === 'RTM_BOOKS' ? [
        db.from('rtm_bank_reconciliations').select('bank_transaction_id').in('bank_transaction_id', transactionIds)
          .is('reversed_at', null).limit(1)
      ] : [])
    ]);
    if (references.some(result => result.data?.length)) return true;
    for (const result of references) {
      // These tables only exist in installations with vendor bills or wire packages.
      if (result.error && !['42P01', 'PGRST205'].includes(result.error.code)) throw result.error;
    }
    if (rows.length < pageSize) return false;
    afterId = rows[rows.length - 1].id;
  }
}

export async function POST(req) {
  try {
    var access = await authorizeBankIdentity(req, createClient, process.env);
    var db = access.db;
    var body = await readBankJson(req);
    // Retain the legacy field for old callers, but never use it as authority or
    // the audit actor. A mismatched actor is rejected before any mutation.
    if (body.user_id && body.user_id !== access.profileId && body.user_id !== access.authUserId)
      throw new BankVisibilityError('The requested user does not match your verified sign-in. Refresh and retry.', 403);
    var by = access.profileId;
    var action = body.action || '';

    // Permission per action. v55.83-JJ — split-save and park-unapplied allocate money, so they need
    // payments.match (same as match/unmatch/status), per Codex's launch-safe rule.
    var permKey = (action === 'match_invoice' || action === 'unmatch' || action === 'force_unmatch_wave' || action === 'save_splits' || action === 'create_unapplied' || action === 'update_match' || action === 'remainder_to_credit' || action === 'apply_credit' || action === 'unapply_credit' || action === 'mark_review_duplicates') ? 'payments.match'
      : (action === 'set_status' ? 'payments.match' : 'bank.classify');
    if (action === 'archive_connection' || action === 'unlink_account_company' || action === 'unlinked_history_visibility') permKey = 'bank.connections';
    var verifiedSuper = false;
    try { verifiedSuper = bankSuperAdminIds(process.env).includes(access.authUserId); } catch (_) { /* keep ordinary operational grants independent */ }
    var gate = verifiedSuper ? { ok: true } : await assertPermission(db, by, permKey, req);
    if (!gate.ok) { return NextResponse.json({ ok: false, error: gate.error, api_build_marker: API_BUILD_MARKER }, { status: gate.status }); }
    var payZD = await payrollBillScope(db, by); if (payZD.error) { return NextResponse.json({ ok: false, error: payZD.error }, { status: payZD.status }); } // v55.83-ZD rev3 — payroll bank lines: super admin + P&L only
    if (requestNamesPayroll(payZD, body)) { return NextResponse.json({ ok: false, error: 'Not found.' }, { status: 404 }); }
    db = payrollFilteredDb(db, payZD);
    // ZD rev3 (Codex 26 Nov HOLD) — moving a whole bank account / connection to another company restamps EVERY line on it, payroll lines
    // included. Someone who cannot see payroll lines can neither move them nor leave them behind: refused, the same words for everyone.
    if ((action === 'assign_account_silo' || action === 'assign_connection_silo') && payZD.canSeeLines !== true) {
      return NextResponse.json({ ok: false, error: 'Moving a bank account or connection to another company needs P&L access or the super admin (some of its lines may be restricted). Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 403 });
    }

    // v55.83-XT — a pending bank line is never categorized, matched, split, parked, reviewed or pushed (Max 22 Nov).
    // Unmatch / duplicate marking / silo moves stay open so a person can always undo.
    var PENDING_GUARDED = { create_unapplied: 1, save_splits: 1, classify: 1, set_wave_category: 1, match_invoice: 1, update_match: 1, remainder_to_credit: 1 };
    if (PENDING_GUARDED[action] || (action === 'set_status' && (body.status === 'reviewed' || body.status === 'approved'))) {
      var pg = await refusePending(db, [body.bank_transaction_id, body.txn && body.txn.id]);
      if (!pg.ok) { return NextResponse.json({ ok: false, error: pg.error, pending: true, api_build_marker: API_BUILD_MARKER }, { status: pg.status }); }
    }

    // ── set_status: review status on a bank transaction ──
    if (action === 'set_status') {
      // v55.83-JF — AUTHORITATIVE money-conservation gate. Block reviewed/approved server-side when
      // the transaction is partially (or over-) allocated. This closes the direct-route bypass Codex
      // flagged: the client gate alone could be skipped by POSTing straight to this service-role route.
      if (body.status === 'reviewed' || body.status === 'approved') {
        var alloc = await allocationForTxn(db, body.bank_transaction_id);
        if (alloc && alloc.missing) { return NextResponse.json({ ok: false, error: 'Transaction not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
        if (alloc && alloc.overAllocated) { return NextResponse.json({ ok: false, error: 'Over-allocated by ' + Math.abs(alloc.remaining) + ' — fix the lines before marking ' + body.status + '.', allocation: alloc, api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
        if (alloc && !alloc.complete) { return NextResponse.json({ ok: false, error: alloc.remaining + ' of this ' + alloc.total + ' transaction is unallocated. Every dollar must be allocated (invoice payment / split / unapplied / explicit Uncategorized) before it can be ' + body.status + '.', allocation: alloc, api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      }
      if (body.status === 'duplicate') {
        var dRows = await db.from('bank_transactions').select('id, review_status, matched_invoice_id, linked_id, linked_type').eq('id', body.bank_transaction_id).limit(1);
        if (dRows && dRows.error) { return NextResponse.json({ ok: false, error: dRows.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
        var dRow = (dRows && dRows.data && dRows.data.length) ? dRows.data[0] : null;
        if (!dRow) { return NextResponse.json({ ok: false, error: 'Transaction not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
        var dProt = await protectedBankTxnIds(db, [dRow]);
        if (dProt[dRow.id]) { return NextResponse.json({ ok: false, error: 'This transaction has accounting activity or protected status, so it cannot be marked duplicate from Bank Review. Reverse/unmatch or review it manually first.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      }
      var sPatch = { review_status: body.status, updated_by: by };
      if (body.status === 'reviewed' || body.status === 'approved') { sPatch.reviewed_by = by; sPatch.reviewed_at = new Date().toISOString(); }
      if (body.notes != null) { sPatch.notes = body.notes; }
      var sRes = await db.from('bank_transactions').update(sPatch).eq('id', body.bank_transaction_id).select();
      if (sRes && sRes.error) { return NextResponse.json({ ok: false, error: sRes.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(sRes && sRes.data && sRes.data.length)) { return NextResponse.json({ ok: false, error: 'No row updated (transaction not found).', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      return NextResponse.json({ ok: true, row: sRes.data[0], api_build_marker: API_BUILD_MARKER });
    }

    // ── mark_review_duplicates: Accounting Bank Review scoped duplicate cleanup ──
    // Marks only high-confidence relink extras duplicate. No deletes, no voids, no payment/match/split edits.
    if (action === 'mark_review_duplicates') {
      var rawIds = body.duplicate_transaction_ids || [];
      var ids = [];
      rawIds.forEach(function (id) { if (id && ids.indexOf(id) < 0) { ids.push(id); } });
      if (!ids.length) { return NextResponse.json({ ok: true, marked: 0, skipped: 0, api_build_marker: API_BUILD_MARKER }); }
      var candR = await db.from('bank_transactions').select('id, wave_business_id, bank_source, account_id, posted_date, date, direction, amount, amount_abs, iso_currency, name, merchant_name, check_number, channel, pending, review_status, matched_invoice_id, linked_id, linked_type, updated_at, created_at').in('id', ids);
      if (candR && candR.error) { return NextResponse.json({ ok: false, error: candR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var candidates = (candR && candR.data) || [];
      if (!candidates.length) { return NextResponse.json({ ok: true, marked: 0, skipped: ids.length, api_build_marker: API_BUILD_MARKER }); }
      var dates = []; var bizs = [];
      candidates.forEach(function (t) {
        var d = String(t.posted_date || t.date || '').substring(0, 10);
        if (d && dates.indexOf(d) < 0) { dates.push(d); }
        if (t.wave_business_id && bizs.indexOf(t.wave_business_id) < 0) { bizs.push(t.wave_business_id); }
      });
      var allQ = db.from('bank_transactions').select('id, wave_business_id, bank_source, account_id, posted_date, date, direction, amount, amount_abs, iso_currency, name, merchant_name, check_number, channel, pending, review_status, matched_invoice_id, linked_id, linked_type, updated_at, created_at');
      if (dates.length) { allQ = allQ.in('date', dates); }
      if (bizs.length) { allQ = allQ.in('wave_business_id', bizs); }
      var allR = await allQ.limit(2000);
      if (allR && allR.error) { return NextResponse.json({ ok: false, error: allR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var allRows = (allR && allR.data) || [];
      var acctIds = [];
      allRows.forEach(function (t) { if (t.account_id && acctIds.indexOf(t.account_id) < 0) { acctIds.push(t.account_id); } });
      var acctMap = {};
      if (acctIds.length) {
        var paR = await db.from('plaid_accounts').select('plaid_account_id, mask').in('plaid_account_id', acctIds);
        if (paR && paR.error) { return NextResponse.json({ ok: false, error: paR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
        ((paR && paR.data) || []).forEach(function (a) { if (a && a.plaid_account_id) { acctMap[a.plaid_account_id] = a; } });
      }
      var prot = await protectedBankTxnIds(db, allRows);
      function score(t) {
        var s = 0;
        if (prot[t.id]) { s += 1000; }
        if (t.review_status === 'approved') { s += 500; }
        if (t.review_status === 'reviewed') { s += 350; }
        if (t.review_status === 'duplicate') { s -= 800; }
        if (t.matched_invoice_id || t.linked_id || t.linked_type) { s += 250; }
        if (t.updated_at) { s += Math.min(20, String(t.updated_at).length); }
        return s;
      }
      var groups = {};
      allRows.forEach(function (t) {
        var k = duplicateKeyForRow(t, acctMap, t.wave_business_id || null);
        if (!k) { return; }
        if (!groups[k]) { groups[k] = []; }
        groups[k].push(t);
      });
      var markMap = {}; var candidateMap = {};
      candidates.forEach(function (t) { candidateMap[t.id] = t; });
      Object.keys(groups).forEach(function (k) {
        var g = groups[k];
        if (!g || g.length < 2) { return; }
        var seenAcct = {};
        g.forEach(function (t) { if (t.account_id) { seenAcct[t.account_id] = true; } });
        if (Object.keys(seenAcct).length < 2) { return; }
        var sorted = g.slice().sort(function (a, b) {
          var ds = score(b) - score(a);
          if (ds !== 0) { return ds; }
          return String(a.created_at || a.updated_at || '').localeCompare(String(b.created_at || b.updated_at || ''));
        });
        var keeper = sorted[0];
        sorted.slice(1).forEach(function (t) {
          if (!candidateMap[t.id]) { return; }
          if (prot[t.id]) { return; }
          if ((t.review_status || 'unreviewed') === 'duplicate') { return; }
          if (keeper && keeper.id !== t.id) { markMap[t.id] = true; }
        });
      });
      var markIds = Object.keys(markMap);
      if (!markIds.length) { return NextResponse.json({ ok: true, marked: 0, skipped: candidates.length, api_build_marker: API_BUILD_MARKER }); }
      var md = await db.from('bank_transactions').update({ review_status: 'duplicate', updated_by: by }).in('id', markIds).select('id');
      if (md && md.error) { return NextResponse.json({ ok: false, error: md.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      return NextResponse.json({ ok: true, marked: (md && md.data ? md.data.length : markIds.length), skipped: candidates.length - markIds.length, api_build_marker: API_BUILD_MARKER });
    }

    // ── create_unapplied: park part/all of a deposit as an open unapplied deposit (service-role) ──
    // v55.83-JJ — was a browser dbInsert (RLS-exposed). Only marks reviewed when the park completes
    // the deposit's allocation; never auto-reviews a still-partial deposit.
    // v55.83-YD / YF (Codex 24 Nov) — a line taken WHOLE as a vendor credit refund or as cash taken to the bank cannot be parked, split, matched
    // or re-matched: said before anything is written (the database refuses it too). A failed check stops here (never guessed free).
    if (action === 'create_unapplied' || action === 'save_splits' || action === 'match_invoice' || action === 'update_match' || action === 'remainder_to_credit') {
      var exLine = (body.txn && body.txn.id) || body.bank_transaction_id || null;
      var exU = await exclusiveUseOf(db, exLine);
      if (exU.error) { return NextResponse.json({ ok: false, error: exU.error + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 503 }); }
      if (exU.use) { return NextResponse.json({ ok: false, error: 'This deposit is already used whole: ' + exU.label + ' Nothing was changed.', exclusive: exU.use, available: 0, api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
    }
    if (action === 'create_unapplied') {
      var ut = body.txn || {};
      var uAmt = roundMoney(Number(body.amount));
      if (!ut.id) { return NextResponse.json({ ok: false, error: 'txn.id is required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(uAmt > 0)) { return NextResponse.json({ ok: false, error: 'Amount must be greater than zero.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var uCur = await db.from('bank_transactions').select('review_status, business_id, wave_business_id').eq('id', ut.id).limit(1);
      if (uCur && uCur.error) { return NextResponse.json({ ok: false, error: uCur.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var uRow0 = (uCur && uCur.data && uCur.data.length) ? uCur.data[0] : null;
      if (!uRow0) { return NextResponse.json({ ok: false, error: 'Transaction not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (uRow0.review_status === 'approved') { return NextResponse.json({ ok: false, error: 'Transaction is approved — reopen it first.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      // v55.83-JK (Codex) — reject OVER-PARK before writing anything: the new park plus what's already
      // allocated must not exceed the deposit. Previously we inserted first, then checked.
      var uPre = await allocationForTxn(db, ut.id);
      if (uPre && !uPre.missing && uPre.total > 0 && roundMoney(uPre.allocated + uAmt) > uPre.total + 0.01) {
        return NextResponse.json({ ok: false, error: 'Parking ' + uAmt + ' would over-allocate this ' + uPre.total + ' deposit (' + uPre.allocated + ' already allocated; ' + roundMoney(uPre.total - uPre.allocated) + ' remaining).', allocation: uPre, api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var uSilo = body.wave_business_id || uRow0.wave_business_id || ut.wave_business_id || null;
      var uIns = await db.from('unapplied_deposits').insert({ business_id: uRow0.business_id || ut.business_id || null, wave_business_id: uSilo, bank_transaction_id: ut.id, accounting_customer_id: body.customer_id || null, amount: uAmt, status: 'open', notes: body.notes || null, created_by: by }).select();
      if (uIns && uIns.error) { return NextResponse.json({ ok: false, error: 'Could not save the unapplied deposit: ' + uIns.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(uIns && uIns.data && uIns.data.length)) { return NextResponse.json({ ok: false, error: 'Saved nothing (0 rows).', api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
      var uAlloc = await allocationForTxn(db, ut.id);
      var uPatch = { classification: body.classification || ut.classification || 'customer_payment', updated_by: by };
      if (body.customer_id) { uPatch.accounting_customer_id = body.customer_id; }
      if (uRow0.review_status === 'unreviewed' && uAlloc && uAlloc.complete) { uPatch.review_status = 'reviewed'; uPatch.reviewed_by = by; uPatch.reviewed_at = new Date().toISOString(); }
      await db.from('bank_transactions').update(uPatch).eq('id', ut.id);
      return NextResponse.json({ ok: true, allocation: uAlloc, marked_reviewed: uPatch.review_status === 'reviewed', api_build_marker: API_BUILD_MARKER });
    }

    // ── save_splits: split a deposit across categories/invoices (service-role, atomic-ish) ──
    // v55.83-JJ — was a browser dbInsert chain (RLS-exposed). A split must FULLY allocate the deposit
    // (sum === amount_abs within a cent); invoice-linked lines also create the match + payment + recompute
    // (mirrors match_invoice, incl. per-line overpayment → credit/unapplied). Marks reviewed only when
    // allocationForTxn is complete after all writes.
    if (action === 'save_splits') {
      var t = body.txn || {};
      var rows = body.rows || [];
      if (!t.id) { return NextResponse.json({ ok: false, error: 'txn.id is required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!rows.length) { return NextResponse.json({ ok: false, error: 'No split lines provided.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var tCur = await db.from('bank_transactions').select('review_status, direction, business_id, wave_business_id, amount, amount_abs, classification').eq('id', t.id).limit(1);
      if (tCur && tCur.error) { return NextResponse.json({ ok: false, error: tCur.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var tRow = (tCur && tCur.data && tCur.data.length) ? tCur.data[0] : null;
      if (!tRow) { return NextResponse.json({ ok: false, error: 'Transaction not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (tRow.review_status === 'approved') { return NextResponse.json({ ok: false, error: 'Transaction is approved — reopen it first.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var depAmt = roundMoney(Number(tRow.amount_abs != null ? tRow.amount_abs : Math.abs(Number(tRow.amount) || 0)));
      var biz = tRow.business_id || t.business_id || null;
      var silo = body.wave_business_id || tRow.wave_business_id || t.wave_business_id || null;
      var isOut = tRow.direction === 'out';
      // v55.83-JK (Codex) — VALIDATE EVERYTHING BEFORE ANY WRITE. Per-line amounts/money-out, the
      // exact-allocation contract, AND every invoice reference (exists + same business) are checked up
      // front, so a bad invoice ref can't leave half-written split rows behind.
      var sum = 0; var ri2; var invIds = [];
      for (ri2 = 0; ri2 < rows.length; ri2++) {
        var amt2 = roundMoney(Number(rows[ri2].amount));
        if (!(amt2 > 0)) { return NextResponse.json({ ok: false, error: 'Every split line must be greater than zero.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
        if (isOut && rows[ri2].invoice_id) { return NextResponse.json({ ok: false, error: 'This is an OUTGOING transaction — split lines cannot link to a customer invoice.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
        if (rows[ri2].invoice_id) { invIds.push(rows[ri2].invoice_id); }
        sum = roundMoney(sum + amt2);
      }
      if (Math.abs(sum - depAmt) > 0.01) { return NextResponse.json({ ok: false, error: 'Split lines total ' + sum + ' but the transaction is ' + depAmt + '. A split must allocate the full amount.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      // Pre-fetch + validate ALL referenced invoices before writing.
      var invMap = {};
      if (invIds.length) {
        var preInv = await db.from('accounting_invoices').select('id, business_id, wave_business_id, total_amount, wave_imported_paid, accounting_customer_id, invoice_number, wave_invoice_id').in('id', invIds);
        if (preInv && preInv.error) { return NextResponse.json({ ok: false, error: preInv.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
        var pinv = (preInv && preInv.data) || []; var pq;
        for (pq = 0; pq < pinv.length; pq++) { invMap[pinv[pq].id] = pinv[pq]; }
        for (ri2 = 0; ri2 < invIds.length; ri2++) {
          var ivchk = invMap[invIds[ri2]];
          if (!ivchk) { return NextResponse.json({ ok: false, error: 'Split references an invoice that was not found (' + invIds[ri2] + ').', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
          if (biz && ivchk.business_id && biz !== ivchk.business_id) { return NextResponse.json({ ok: false, error: 'A split line links an invoice from another business.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
        }
      }
      // v55.83-NJ (deposit 271758 follow-up) — two guards before the write phase:
      // (1) LIVE payments on this txn block a new split outright. Without this, a
      //     re-split on an already-allocated deposit would create a SECOND set of
      //     payment rows — double-counted money. Unmatch first, then split.
      // (2) Any EXISTING split rows are stale by definition here (their payments
      //     are voided, or they were saved without payments) — a re-save REPLACES
      //     them. They are deleted now, and the txn drops to 'unreviewed' first so
      //     a mid-write failure can never leave a reviewed deposit with no
      //     allocation behind it (the exact lie NI removed).
      var livePayChk = await db.from('accounting_invoice_payments').select('id, voided, sync_status').eq('bank_transaction_id', t.id);
      if (livePayChk && livePayChk.error) { return NextResponse.json({ ok: false, error: livePayChk.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var lpRows = (livePayChk && livePayChk.data) || []; var lp;
      for (lp = 0; lp < lpRows.length; lp++) {
        if (!isPaymentVoid(lpRows[lp])) {
          return NextResponse.json({ ok: false, error: 'This deposit already has live payment(s) applied. Unmatch it first, then split — saving a split on top would count the money twice.', blocked: true, api_build_marker: API_BUILD_MARKER }, { status: 409 });
        }
      }
      var staleDel = await db.from('bank_transaction_splits').delete().eq('bank_transaction_id', t.id).select('id');
      var staleRemoved = ((staleDel && staleDel.data) || []).length;
      if (staleRemoved > 0 && tRow.review_status === 'reviewed') {
        await db.from('bank_transactions').update({ review_status: 'unreviewed', reviewed_by: null, reviewed_at: null }).eq('id', t.id);
        tRow.review_status = 'unreviewed'; // so the completion stamp below can re-review it
      }
      // Write phase. Track everything created so a mid-way DB failure can be rolled back.
      var createdSplitIds = []; var createdMatchIds = []; var createdPaymentIds = [];
      async function rollbackSplits() {
        try { if (createdPaymentIds.length) { await db.from('accounting_invoice_payments').delete().in('id', createdPaymentIds); } } catch (e1) {}
        try { if (createdMatchIds.length) { await db.from('payment_matches').delete().in('id', createdMatchIds); } } catch (e2) {}
        try { if (createdSplitIds.length) { await db.from('bank_transaction_splits').delete().in('id', createdSplitIds); } } catch (e3) {}
      }
      var results = []; var k2;
      for (k2 = 0; k2 < rows.length; k2++) {
        var r = rows[k2];
        var amt3 = roundMoney(Number(r.amount));
        var splitRow = { business_id: biz, bank_transaction_id: t.id, split_amount: amt3, category: r.category || null, linked_type: r.invoice_id ? 'invoice' : (r.customer_id ? 'customer' : null), linked_id: r.invoice_id || r.customer_id || null, notes: r.notes || null, created_by: by };
        if (r.wave_account_id) { splitRow.category = r.wave_account_name || r.category || null; splitRow.wave_business_id = silo; splitRow.wave_account_id = r.wave_account_id; splitRow.wave_account_name = r.wave_account_name || null; splitRow.category_source = 'wave'; splitRow.category_status = 'pending_wave_sync'; }
        var sIns = await db.from('bank_transaction_splits').insert(splitRow).select();
        if (sIns && sIns.error) {
          // schema fallback: retry with base columns only (HE Wave-split columns may be absent)
          if (splitRow.wave_account_id) {
            var baseRow = { business_id: biz, bank_transaction_id: t.id, split_amount: amt3, category: splitRow.category, linked_type: splitRow.linked_type, linked_id: splitRow.linked_id, notes: splitRow.notes, created_by: by };
            var sIns2 = await db.from('bank_transaction_splits').insert(baseRow).select();
            if (sIns2 && sIns2.error) { await rollbackSplits(); return NextResponse.json({ ok: false, error: 'Split line save failed (rolled back): ' + sIns2.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
            if (sIns2 && sIns2.data && sIns2.data.length) { createdSplitIds.push(sIns2.data[0].id); }
          } else { await rollbackSplits(); return NextResponse.json({ ok: false, error: 'Split line save failed (rolled back): ' + sIns.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
        } else if (sIns && sIns.data && sIns.data.length) { createdSplitIds.push(sIns.data[0].id); }
        if (r.invoice_id) {
          var inv2 = invMap[r.invoice_id];
          // anti-double-count: paid so far on the invoice
          var ipR = await db.from('accounting_invoice_payments').select('amount, voided, sync_status').eq('accounting_invoice_id', inv2.id);
          var paidNow2 = Number(inv2.wave_imported_paid) || 0; var ipr2 = (ipR && ipR.data) || []; var yy;
          for (yy = 0; yy < ipr2.length; yy++) { if (!isPaymentVoid(ipr2[yy])) { paidNow2 += Number(ipr2[yy].amount) || 0; } }
          var cc = classifyApplication(Number(inv2.total_amount) || 0, roundMoney(paidNow2), amt3);
          var mI = await db.from('payment_matches').insert({ business_id: biz, wave_business_id: silo, bank_transaction_id: t.id, invoice_id: inv2.id, matched_amount: cc.applied_to_invoice, match_type: cc.type, is_manual_override: true, notes: r.notes || 'split', matched_by: by, created_by: by }).select();
          if (mI && mI.error) { await rollbackSplits(); return NextResponse.json({ ok: false, error: 'Split match save failed (rolled back): ' + mI.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
          var mId = (mI && mI.data && mI.data.length) ? mI.data[0].id : null;
          if (mId) { createdMatchIds.push(mId); }
          var pI = await db.from('accounting_invoice_payments').insert({ business_id: biz, wave_business_id: silo, accounting_invoice_id: inv2.id, accounting_customer_id: inv2.accounting_customer_id || null, amount: cc.applied_to_invoice, payment_date: t.posted_date || t.date || null, source: 'plaid_match', bank_transaction_id: t.id, payment_match_id: mId, wave_payment_id: null, sync_status: 'pending_wave_sync', wave_invoice_id: inv2.wave_invoice_id || null, wave_customer_id: body.wave_customer_id || null, memo: r.notes || 'split', created_by: by }).select();
          if (pI && pI.error) { await rollbackSplits(); return NextResponse.json({ ok: false, error: 'Split payment save failed (rolled back): ' + pI.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
          if (pI && pI.data && pI.data.length) { createdPaymentIds.push(pI.data[0].id); }
          if (cc.overpayment > 0) {
            var credCust = inv2.accounting_customer_id || null;
            if (credCust) { await db.from('customer_credits').insert({ business_id: biz, wave_business_id: silo, accounting_customer_id: credCust, source_transaction_id: t.id, amount: cc.overpayment, status: 'open', notes: 'Overpayment on invoice ' + (inv2.invoice_number || inv2.id) + ' (split)', created_by: by }); }
            else { await db.from('unapplied_deposits').insert({ business_id: biz, wave_business_id: silo, bank_transaction_id: t.id, accounting_customer_id: null, amount: cc.overpayment, status: 'open', notes: 'Overpayment on invoice ' + (inv2.invoice_number || inv2.id) + ' (split, no customer)', created_by: by }); }
          }
          await recompute(db, inv2.id);
          results.push({ invoice_id: inv2.id, applied: cc.applied_to_invoice, overpayment: cc.overpayment });
        }
      }
      // Stamp the transaction; mark reviewed only if fully allocated now.
      var spAlloc = await allocationForTxn(db, t.id);
      var spPatch = { classification: tRow.classification || 'customer_payment', updated_by: by };
      if (body.accounting_customer_id) { spPatch.accounting_customer_id = body.accounting_customer_id; }
      if (tRow.review_status === 'unreviewed' && spAlloc && spAlloc.complete) { spPatch.review_status = 'reviewed'; spPatch.reviewed_by = by; spPatch.reviewed_at = new Date().toISOString(); }
      await db.from('bank_transactions').update(spPatch).eq('id', t.id);
      await audit(db, by, 'deposit_split_saved', 'bank_transaction', (body.txn && body.txn.id) || body.bank_transaction_id || null, { lines: rows.length }); // v55.83-QI
      return NextResponse.json({ ok: true, lines: rows.length, results: results, allocation: spAlloc, marked_reviewed: spPatch.review_status === 'reviewed', stale_splits_replaced: staleRemoved, api_build_marker: API_BUILD_MARKER });
    }

    // ── classify / set_wave_category: categorization on a bank transaction ──
    if (action === 'classify' || action === 'set_wave_category') {
      // v55.83-MN — Max directive: Hub category changes are allowed even after a prior Wave push. Wave's
      // public API still cannot update/delete the old money transaction, so the next Hub->Wave sync creates
      // a fresh categorized money transaction; duplicate cleanup is an operator concern, not a Hub blocker.
      var preRes = await db.from('bank_transactions').select('category_status, wave_transaction_id, wave_account_id').eq('id', body.bank_transaction_id);
      var preRow = (preRes && preRes.data && preRes.data.length) ? preRes.data[0] : null;
      var changingCat = !!(body.patch && Object.prototype.hasOwnProperty.call(body.patch, 'wave_account_id') && body.patch.wave_account_id !== (preRow ? preRow.wave_account_id : null));
      // v55.83-JH (Codex P0) — NEVER trust the raw client patch. Whitelist only categorization fields,
      // so a direct POST can't set arbitrary columns (e.g. approved_by) on bank_transactions. And the
      // categorize actions (bank.classify permission) may ONLY ever auto-advance to 'reviewed', never
      // 'approved' — approval is a separate, higher-permission action via set_status.
      var CLASSIFY_FIELDS = { classification: 1, category_status: 1, category_source: 1, wave_account_id: 1, wave_account_name: 1, wave_account_type: 1, wave_account_subtype: 1, review_status: 1, accounting_customer_id: 1 };
      var rawPatch = body.patch || {};
      var cPatch = {};
      var fk;
      for (fk in rawPatch) { if (Object.prototype.hasOwnProperty.call(rawPatch, fk) && CLASSIFY_FIELDS[fk]) { cPatch[fk] = rawPatch[fk]; } }
      if (cPatch.review_status === 'approved') { delete cPatch.review_status; } // approval never comes through categorize
      // v55.83-PQ (Max approved): "one click categorizes the expense in all
      // three places at once." A category can carry its Wave account: when the
      // pick names a classification, the patch carries NO Wave account, and
      // the transaction has none yet, the category's linked Wave account rides
      // along (pending_wave_sync). An existing Wave account is NEVER
      // overwritten by this. Fail-soft: lookup errors change nothing.
      var waveAuto = null;
      if (cPatch.classification && !cPatch.wave_account_id && preRow && !preRow.wave_account_id) {
        try {
          var catW = await waveAccountForCategory(db, cPatch.classification); // PZ: explicit link OR exact-name match (saved) — else Wave stays empty
          if (catW && catW.wave_account_id) {
            cPatch.wave_account_id = catW.wave_account_id;
            cPatch.wave_account_name = catW.wave_account_name || null;
            changingCat = true; // it IS a category change for Wave — sync it
            waveAuto = catW.wave_account_id;
          }
        } catch (eW) { waveAuto = null; }
      }
      if (changingCat) { cPatch.category_status = 'pending_wave_sync'; }
      cPatch.updated_by = by;
      // v55.83-JG (Codex P0) — classify/set_wave_category patches carry review_status:'reviewed' to
      // auto-advance an unreviewed txn. That bypassed the set_status money-conservation gate: a partly
      // matched deposit could become reviewed just by picking a category. So if this patch would
      // promote to reviewed/approved, verify full allocation first; if not fully allocated, STRIP the
      // promotion (the categorization still saves, but the txn stays unreviewed until every dollar is
      // allocated). Categorizing itself is always allowed — only the silent auto-review is gated.
      var autoReviewStripped = false;
      if (cPatch.review_status === 'reviewed' || cPatch.review_status === 'approved') {
        var cAlloc = await allocationForTxn(db, body.bank_transaction_id);
        if (cAlloc && cAlloc.missing) { return NextResponse.json({ ok: false, error: 'Transaction not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
        if (cAlloc && (!cAlloc.complete || cAlloc.overAllocated)) { delete cPatch.review_status; delete cPatch.reviewed_by; delete cPatch.reviewed_at; autoReviewStripped = true; }
        else { cPatch.reviewed_by = by; cPatch.reviewed_at = new Date().toISOString(); } // v55.83-JP (audit) — a reviewed txn must record who/when, like set_status
      }
      // v55.83-YC — what the line was BEFORE, for the audit trail ("category: Utilities → Phone"); a failed read never blocks the save
      var cBefore = null; try { var cbR = await db.from('bank_transactions').select('classification, wave_account_id').eq('id', body.bank_transaction_id).maybeSingle(); cBefore = (cbR && !cbR.error) ? cbR.data : null; } catch (eCB) { cBefore = null; }
      var cRes = await db.from('bank_transactions').update(cPatch).eq('id', body.bank_transaction_id).select();
      if (cRes && cRes.error) { return NextResponse.json({ ok: false, error: cRes.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(cRes && cRes.data && cRes.data.length)) { return NextResponse.json({ ok: false, error: 'No row updated (transaction not found).', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      // v55.83-PI (Max): "automatically remember previous selections for the
      // future... rules automatically saved and updated if i manually change
      // something." Every human categorization of an EXPENSE upserts a learned
      // rule keyed on the merchant. Fail-soft: learning never blocks the save.
      // v55.83-TR (Max, Nov 17: "anytime we update a category, for the same description or key words of the description, it
      // automatically ... creates a rule and updates the category") — money IN learns too, and the rule is APPLIED RIGHT AWAY to every
      // look-alike that has no category or got its category from a rule. A category a person picked by hand, or one marked verified,
      // is never changed (that stays the person's call, from Categories & Rules → "apply to all").
      var learn = null; var lookAlikes = null;
      if (cPatch.classification && cRes.data[0] && (cRes.data[0].direction === 'out' || cRes.data[0].direction === 'in')) {
        learn = await learnRule(db, (cRes.data[0].merchant_name || '') + ' ' + (cRes.data[0].name || ''), cPatch.classification, by);
        var ruleId = learn && (learn.learned || learn.updated || learn.kept);
        if (ruleId && ruleId !== true && cPatch.classification !== 'transfer') { // a transfer needs its other side paired by a person
          try {
            var rr = await db.from('us_expense_rules').select('id, match_text, classification, hit_count, active').eq('id', ruleId).maybeSingle();
            if (!rr.error && rr.data && rr.data.active !== false && rr.data.classification === cPatch.classification) {
              lookAlikes = await applyLookAlikes(db, ruleId, cPatch.classification, by); // Codex QA 17 Nov: auto_apply, protected lines, Wave mapping (applyRuleToAll, overwrite_people: false, inside)
              if (lookAlikes && !lookAlikes.error && lookAlikes.applied > 0) { await audit(db, by, 'rule_applied_on_categorize', 'expense_rule', String(rr.data.id), { match_text: rr.data.match_text, classification: rr.data.classification, updated: lookAlikes.applied, left_people: lookAlikes.left_people || 0 }); }
            }
          } catch (eLA) { lookAlikes = { error: (eLA && eLA.message) || 'not applied' }; } // the save itself already succeeded
        }
      }
      await audit(db, by, 'bank_classify', 'bank_transaction', body.bank_transaction_id, Object.assign({ classification: cPatch.classification, wave_account_id: cPatch.wave_account_id || null }, cBefore ? { before_classification: cBefore.classification === undefined ? null : cBefore.classification, before_wave_account_id: cBefore.wave_account_id || null } : {})); // v55.83-QI (YC: + before)
      return NextResponse.json({ ok: true, row: cRes.data[0], auto_review_stripped: autoReviewStripped, rule_learned: learn, look_alikes: lookAlikes ? { updated: lookAlikes.applied || 0, left_people: lookAlikes.left_people || 0, matches: lookAlikes.matches || 0, error: lookAlikes.error || null } : null, wave_auto_category: waveAuto, api_build_marker: API_BUILD_MARKER });
    }

    // ── match_invoice: link a deposit to an invoice (the core workflow) ──
    if (action === 'match_invoice') {
      var t = body.txn; var inv = body.invoice;
      if (!t || !inv) { return NextResponse.json({ ok: false, error: 'txn and invoice are required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var apply = roundMoney(Number(body.amount));
      if (!(apply > 0)) { return NextResponse.json({ ok: false, error: 'Amount must be greater than zero.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var biz = t.business_id || inv.business_id || null;
      var siloId = body.wave_business_id || inv.wave_business_id || t.wave_business_id || null;
      // v55.83-JP (audit) — SERVER-SIDE silo guard. The client checks same-silo, but this service-role
      // route bypasses RLS, so a direct call could cross-match a 6338 deposit to a 6353 invoice. Refuse
      // when the deposit and the invoice declare different Wave businesses. Re-read both from the DB so
      // we don't trust client-supplied silo tags.
      var tSiloRes = await db.from('bank_transactions').select('wave_business_id, iso_currency, review_status').eq('id', t.id);
      var iSiloRes = await db.from('accounting_invoices').select('wave_business_id, invoice_number, currency, balance_due, payment_status').eq('id', inv.id);
      if (tSiloRes.error || iSiloRes.error) {
        return NextResponse.json({ ok: false, error: 'Could not verify the deposit and invoice businesses. Try again.', api_build_marker: API_BUILD_MARKER }, { status: 503 });
      }
      var depositBefore = ((tSiloRes && tSiloRes.data) || [])[0] || {};
      var invoiceBefore = ((iSiloRes && iSiloRes.data) || [])[0] || {};
      var tSilo = depositBefore.wave_business_id || null;
      var iSilo = invoiceBefore.wave_business_id || null;
      if (tSilo && iSilo && tSilo !== iSilo) {
        return NextResponse.json({ ok: false, error: 'Cross-silo match blocked: this deposit belongs to a different Wave business than the invoice. Match within the same silo.', txn_silo: tSilo, invoice_silo: iSilo, api_build_marker: API_BUILD_MARKER }, { status: 409 });
      }

      // Over-apply guard across this deposit (server-authoritative).
      var depositAmt = roundMoney(Number(t.amount_abs != null ? t.amount_abs : (t.amount || 0)));
      var existR = await db.from('accounting_invoice_payments').select('amount, voided, sync_status, bank_transaction_id').eq('bank_transaction_id', t.id);
      if (existR && existR.error) { return NextResponse.json({ ok: false, error: existR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var already = 0; var er = (existR && existR.data) || []; var z;
      for (z = 0; z < er.length; z++) { if (!isPaymentVoid(er[z])) { already += Number(er[z].amount) || 0; } }
      if (depositAmt > 0 && roundMoney(already + apply) > depositAmt + 0.01) {
        return NextResponse.json({ ok: false, error: 'Cannot apply ' + apply + ' — deposit is ' + depositAmt + ' and ' + already + ' is already applied. Remaining: ' + roundMoney(depositAmt - already) + '.', api_build_marker: API_BUILD_MARKER }, { status: 400 });
      }

      // Current paid on the invoice (anti-double-count).
      var invPayR = await db.from('accounting_invoice_payments').select('amount, voided, sync_status').eq('accounting_invoice_id', inv.id);
      if (invPayR && invPayR.error) { return NextResponse.json({ ok: false, error: invPayR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var paidNow = Number(inv.wave_imported_paid) || 0;
      var ipr = (invPayR && invPayR.data) || []; var y;
      for (y = 0; y < ipr.length; y++) { if (!isPaymentVoid(ipr[y])) { paidNow += Number(ipr[y].amount) || 0; } }
      paidNow = roundMoney(paidNow);
      var invTotal = Number(inv.total_amount) || 0;
      var c = classifyApplication(invTotal, paidNow, apply);

      // 1) match row
      var mIns = await db.from('payment_matches').insert({ business_id: biz, wave_business_id: siloId, bank_transaction_id: t.id, invoice_id: inv.id, matched_amount: c.applied_to_invoice, match_type: c.type, is_manual_override: false, notes: body.notes || null, matched_by: by, created_by: by }).select();
      if (mIns && mIns.error) { return NextResponse.json({ ok: false, error: 'Could not save the match: ' + mIns.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var matchId = (mIns && mIns.data && mIns.data.length) ? mIns.data[0].id : null;

      // 2) payment row (the Wave-bound item)
      // v55.83-QP (Max 16:01, the red banner): unmatch VOIDS the old payment
      // (never deletes), but uq_invpay_bank_txn_per_invoice counts the voided
      // corpse — so re-matching the same deposit to the same invoice was
      // refused forever after one unmatch. Fix: a LIVE pair refuses with a
      // plain answer; a VOIDED pair is REVIVED (same row, fresh amount/date/
      // links) instead of inserting a twin. History stays intact.
      var pairQ = await db.from('accounting_invoice_payments').select('id, voided, sync_status, wave_payment_id').eq('bank_transaction_id', t.id).eq('accounting_invoice_id', inv.id);
      if (pairQ && pairQ.error) { try { await db.from('payment_matches').update({ voided: true }).eq('id', matchId); } catch (ePq) {} return NextResponse.json({ ok: false, error: pairQ.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var pairLive = null; var pairVoid = null;
      ((pairQ && pairQ.data) || []).forEach(function (pp9) { if (isPaymentVoid(pp9)) { if (!pairVoid) { pairVoid = pp9; } } else { pairLive = pp9; } });
      if (pairLive) {
        try { await db.from('payment_matches').update({ voided: true }).eq('id', matchId); } catch (ePl) {}
        return NextResponse.json({ ok: false, error: 'This deposit is ALREADY matched to this invoice. To change the amount: ⊘ unmatch first, then match again — or pick a different invoice.', api_build_marker: API_BUILD_MARKER }, { status: 409 });
      }
      var pIns;
      if (pairVoid) {
        pIns = await db.from('accounting_invoice_payments').update({ voided: false, business_id: biz, wave_business_id: siloId, accounting_customer_id: inv.accounting_customer_id || null, amount: c.applied_to_invoice, payment_date: t.posted_date || t.date || null, source: 'plaid_match', payment_match_id: matchId, wave_payment_id: null, sync_status: 'pending_wave_sync', wave_invoice_id: inv.wave_invoice_id || null, wave_customer_id: body.wave_customer_id || null, memo: body.notes || null }).eq('id', pairVoid.id).select('id');
      } else {
        pIns = await db.from('accounting_invoice_payments').insert({ business_id: biz, wave_business_id: siloId, accounting_invoice_id: inv.id, accounting_customer_id: inv.accounting_customer_id || null, amount: c.applied_to_invoice, payment_date: t.posted_date || t.date || null, source: 'plaid_match', bank_transaction_id: t.id, payment_match_id: matchId, wave_payment_id: null, sync_status: 'pending_wave_sync', wave_invoice_id: inv.wave_invoice_id || null, wave_customer_id: body.wave_customer_id || null, memo: body.notes || null, created_by: by });
      }
      if (pIns && pIns.error) {
        // atomic rollback: void the orphan match
        try { await db.from('payment_matches').update({ voided: true }).eq('id', matchId); } catch (eR) {}
        return NextResponse.json({ ok: false, error: 'Linked match created but the payment could not be saved (rolled back): ' + pIns.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 });
      }

      // 3) overpayment → credit / unapplied deposit
      if (c.overpayment > 0) {
        var creditCustId = body.credit_customer_id || inv.accounting_customer_id || null;
        if (creditCustId) {
          await db.from('customer_credits').insert({ business_id: biz, wave_business_id: siloId, accounting_customer_id: creditCustId, source_transaction_id: t.id, amount: c.overpayment, status: 'open', notes: 'Overpayment on invoice ' + (inv.invoice_number || inv.id), created_by: by });
        } else {
          await db.from('unapplied_deposits').insert({ business_id: biz, wave_business_id: siloId, bank_transaction_id: t.id, accounting_customer_id: null, amount: c.overpayment, status: 'open', notes: 'Overpayment on invoice ' + (inv.invoice_number || inv.id) + ' (no customer)', created_by: by });
        }
      }

      // 4) stamp the bank transaction so the Hub shows the relationship.
      // v55.83-JC — ACCOUNTING INTEGRITY (money conservation): only auto-flip an unreviewed deposit
      // to 'reviewed' when this match (plus prior payments + the overpayment routed to credit/
      // unapplied) FULLY allocates the deposit. A partial match must leave it unreviewed so the
      // remaining amount is still surfaced for allocation — never silently "done".
      var allocatedAfter = roundMoney(already + c.applied_to_invoice + (c.overpayment || 0));
      var depositRemaining = depositAmt > 0 ? roundMoney(depositAmt - allocatedAfter) : 0;
      var fullyAllocated = !(depositAmt > 0) || depositRemaining <= 0.01;
      var nextStatus = (t.review_status === 'unreviewed' && fullyAllocated) ? 'reviewed' : t.review_status;
      var txnPatch = { classification: t.classification || 'customer_payment', accounting_customer_id: body.match_customer_id || t.accounting_customer_id || inv.accounting_customer_id || null, linked_type: 'invoice', linked_id: inv.id, matched_invoice_id: inv.id, review_status: nextStatus, updated_by: by };
      var txnRes = await db.from('bank_transactions').update(txnPatch).eq('id', t.id);
      if (txnRes && txnRes.error) { /* non-fatal: the money rows are the source of truth */ }

      // 5) recompute the invoice balance
      // v55.83-JP (audit) — recompute is best-effort: the match + payment rows are the source of truth.
      // If recompute throws (a transient read error), do NOT 500 after the money rows are already
      // written — return ok with a flag so the client refreshes balances instead of showing a stale one.
      var recomputed = null; var recomputeFailed = false;
      try { recomputed = await recompute(db, inv.id); } catch (eRc) { recomputeFailed = true; }

      await audit(db, by, 'deposit_matched_to_invoice', 'bank_transaction', t.id, {
        invoice_id: inv.id, invoice_number: invoiceBefore.invoice_number || null,
        applied: c.applied_to_invoice, deposit_remaining: depositRemaining, deposit_currency: depositBefore.iso_currency || invoiceBefore.currency || null,
        invoice_currency: invoiceBefore.currency || null, payment_record: pairVoid ? 'restored' : 'created',
        invoice_balance_before: invoiceBefore.balance_due, invoice_balance_after: recomputed && recomputed.balance_due,
        payment_status_before: invoiceBefore.payment_status, payment_status_after: recomputed && recomputed.payment_status,
        review_status_before: depositBefore.review_status, review_status_after: txnRes && !txnRes.error ? nextStatus : null,
        balance_refresh_failed: recomputeFailed,
      });
      return NextResponse.json({ ok: true, match_id: matchId, applied: c.applied_to_invoice, overpayment: c.overpayment, type: c.type, invoice: recomputed, recompute_failed: recomputeFailed, deposit_remaining: depositRemaining, fully_allocated: fullyAllocated, review_status: nextStatus, api_build_marker: API_BUILD_MARKER });
    }

    // ── unmatch: reverse a match (re-categorize / delete) ──
    if (action === 'force_unmatch_wave') {
      // v55.83-OL (accountant's dead end) — a Wave-pushed deposit was fully
      // locked in the Hub: unmatch 409'd, re-split 409'd on live payments, and
      // set_status touched no money. This is the exit: reverse EVERYTHING
      // locally (payments, matches, splits, credits, invoice recompute, back
      // to unreviewed) and hand back the exact Wave payments to delete by
      // hand, stamped needs_wave_reversal so nothing desyncs silently.
      var fbid = body.bank_transaction_id;
      if (!fbid) { return NextResponse.json({ ok: false, error: 'bank_transaction_id required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var fPayR = await db.from('accounting_invoice_payments').select('id, accounting_invoice_id, amount, wave_payment_id, sync_status, voided').eq('bank_transaction_id', fbid);
      if (fPayR && fPayR.error) { return NextResponse.json({ ok: false, error: fPayR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var fRows = (fPayR && fPayR.data) || []; var fk;
      var waveTodo = []; var fInvIds = {};
      var invNumMap = {};
      try {
        var fInvList = [];
        for (fk = 0; fk < fRows.length; fk++) { if (fRows[fk].accounting_invoice_id) { fInvList.push(fRows[fk].accounting_invoice_id); } }
        if (fInvList.length) {
          var fInvR = await db.from('accounting_invoices').select('id, invoice_number').in('id', fInvList);
          ((fInvR && fInvR.data) || []).forEach(function (x) { invNumMap[x.id] = x.invoice_number; });
        }
      } catch (eN3) {}
      for (fk = 0; fk < fRows.length; fk++) {
        var fp = fRows[fk];
        if (isPaymentVoid(fp)) { continue; }
        if (fp.accounting_invoice_id) { fInvIds[fp.accounting_invoice_id] = true; }
        if (fp.wave_payment_id || fp.sync_status === 'synced' || fp.sync_status === 'manual_done') {
          waveTodo.push({ invoice: invNumMap[fp.accounting_invoice_id] || fp.accounting_invoice_id, amount: fp.amount, wave_payment_id: fp.wave_payment_id || '(pushed manually)' });
        }
      }
      await db.from('accounting_invoice_payments').update({ voided: true, sync_status: 'needs_wave_reversal' }).eq('bank_transaction_id', fbid);
      await db.from('payment_matches').update({ voided: true }).eq('bank_transaction_id', fbid);
      try { await db.from('customer_credits').update({ status: 'void' }).eq('source_transaction_id', fbid).eq('status', 'open'); } catch (eC4) {}
      try { await db.from('customer_credits').update({ status: 'void' }).eq('source_transaction_id', fbid).eq('status', 'applied_by_payment'); } catch (eC4b) {} // 4 Dec — a credit put on another invoice from this deposit: its payment was just voided above, so the applied row goes too
      try { await db.from('bank_transaction_splits').delete().eq('bank_transaction_id', fbid); } catch (eS4) {}
      try { await db.from('unapplied_deposits').update({ status: 'void' }).eq('bank_transaction_id', fbid).eq('status', 'open'); } catch (eU4) {}
      var fik = Object.keys(fInvIds); var fw;
      for (fw = 0; fw < fik.length; fw++) { await recompute(db, fik[fw]); }
      await db.from('bank_transactions').update({ linked_type: null, linked_id: null, matched_invoice_id: null, review_status: 'unreviewed', reviewed_by: null, reviewed_at: null, updated_by: by }).eq('id', fbid);
      return NextResponse.json({ ok: true, unmatched_invoices: fik.length, wave_reversal_needed: waveTodo, note: waveTodo.length ? 'Now delete these payment(s) inside Wave — the Hub has already reversed them here.' : 'Nothing was pushed to Wave — fully reversed here.', api_build_marker: API_BUILD_MARKER });
    }

    if (action === 'unmatch') {
      var bid = body.bank_transaction_id;
      if (!bid) { return NextResponse.json({ ok: false, error: 'bank_transaction_id required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      // v55.83-JP (audit) — silo guard: when the caller declares which silo it's acting in, refuse to
      // void another silo's payments by a guessed txn id. The txn is re-read from the DB.
      if (body.wave_business_id) {
        var umSiloRes = await db.from('bank_transactions').select('wave_business_id').eq('id', bid);
        var umSilo = (umSiloRes && umSiloRes.data && umSiloRes.data.length) ? umSiloRes.data[0].wave_business_id : null;
        if (umSilo && umSilo !== body.wave_business_id) {
          return NextResponse.json({ ok: false, error: 'Cross-silo unmatch blocked: this transaction belongs to a different Wave business.', txn_silo: umSilo, api_build_marker: API_BUILD_MARKER }, { status: 409 });
        }
      }
      // Block reversing a Wave-synced payment (would desync Hub from Wave).
      var payRows = await db.from('accounting_invoice_payments').select('id, accounting_invoice_id, wave_payment_id, sync_status, voided').eq('bank_transaction_id', bid);
      if (payRows && payRows.error) { return NextResponse.json({ ok: false, error: payRows.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var pr = (payRows && payRows.data) || []; var k;
      for (k = 0; k < pr.length; k++) { if (pr[k] && !isPaymentVoid(pr[k]) && (pr[k].wave_payment_id || pr[k].sync_status === 'synced' || pr[k].sync_status === 'manual_done')) { return NextResponse.json({ ok: false, error: 'This payment was already pushed to Wave. Use "Unmatch anyway" to reverse it here — you will get the exact list of payments to delete in Wave.', wave_pushed: true, api_build_marker: API_BUILD_MARKER }, { status: 409 }); } }
      var invIds = {};
      for (k = 0; k < pr.length; k++) { if (pr[k] && pr[k].accounting_invoice_id) { invIds[pr[k].accounting_invoice_id] = true; } }
      await db.from('accounting_invoice_payments').update({ voided: true, sync_status: 'void' }).eq('bank_transaction_id', bid);
      await db.from('payment_matches').update({ voided: true }).eq('bank_transaction_id', bid);
      try { await db.from('customer_credits').update({ status: 'void' }).eq('source_transaction_id', bid).eq('status', 'open'); } catch (eC) {}
      try { await db.from('customer_credits').update({ status: 'void' }).eq('source_transaction_id', bid).eq('status', 'applied_by_payment'); } catch (eCb) {} // 4 Dec — same for a credit this deposit put on another invoice
      // v55.83-NI (Max's $10,000 deposit 271758, Aug 25) — unmatch must also tear
      // down SPLIT allocations, or it leaves a lie on screen. It voided the split's
      // payments and matches (above) but left bank_transaction_splits rows and the
      // 'reviewed' status intact, so the deposit kept displaying as fully allocated
      // to its invoices while every payment behind it was dead. Delete the split
      // lines (their money rows are already voided — a split row without its
      // payment is pure display), void any unapplied parks, and drop the
      // transaction back to 'unreviewed' so it visibly needs re-allocation.
      var unSplits = 0;
      try {
        var delSp = await db.from('bank_transaction_splits').delete().eq('bank_transaction_id', bid).select('id');
        unSplits = ((delSp && delSp.data) || []).length;
      } catch (eS) {}
      try { await db.from('unapplied_deposits').update({ status: 'void' }).eq('bank_transaction_id', bid).eq('status', 'open'); } catch (eU) {}
      var ik = Object.keys(invIds); var w;
      for (w = 0; w < ik.length; w++) { await recompute(db, ik[w]); }
      await db.from('bank_transactions').update({ linked_type: null, linked_id: null, matched_invoice_id: null, review_status: 'unreviewed', reviewed_by: null, reviewed_at: null, updated_by: by }).eq('id', bid);
      await audit(db, by, 'match_reversed', 'bank_transaction', body.bank_transaction_id || null, { invoices: ik.length, splits_removed: unSplits }); // v55.83-QI
      return NextResponse.json({ ok: true, unmatched_invoices: ik.length, splits_removed: unSplits, api_build_marker: API_BUILD_MARKER });
    }

    // ── update_match: change an existing match's invoice and/or amount safely (Codex P0 money-safety).
    // Ordering is APPLY-NEW-FIRST, THEN REVERSE-OLD, with restore on any failure: the original match
    // stays intact until the new match+payment are written; if reversing the old rows then fails, the
    // old rows are restored and the new rows voided so the deposit is NEVER left half-changed. BLOCKS if
    // the existing payment was already pushed to Wave (returns needs_wave_reversal) — never silently
    // overwrites a synced row. Recomputes the OLD invoice(s) + the NEW invoice. No orphans/duplicates.
    // ── remainder_to_credit: give a deposit's unallocated / parked no-name money to a customer as an open credit ──
    // Bank Review credit button (Max 3 Dec 2026: "apply an overpayment as a credit to the customer directly from the payment without having to
    // uncategorize it"). The invoice match stays exactly as it is. Money used = the deposit's unallocated remainder plus its OPEN
    // parked (unapplied) rows that have no customer or the same customer. Order: new credit first → leftover re-parked → used parked
    // rows marked moved_to_credit (never deleted). Any failure: new rows voided, old statuses restored, nothing changed.
    if (action === 'remainder_to_credit') {
      var rcTid = body.bank_transaction_id; var rcCust = body.customer_id || null;
      if (!rcTid || !rcCust) { return NextResponse.json({ ok: false, error: 'bank_transaction_id and customer_id are required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var rcTxR = await db.from('bank_transactions').select('id, business_id, wave_business_id, direction, review_status, accounting_customer_id, classification').eq('id', rcTid).limit(1);
      if (rcTxR && rcTxR.error) { return NextResponse.json({ ok: false, error: rcTxR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var rcTx = (rcTxR && rcTxR.data && rcTxR.data.length) ? rcTxR.data[0] : null;
      if (!rcTx) { return NextResponse.json({ ok: false, error: 'Transaction not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (rcTx.review_status === 'approved') { return NextResponse.json({ ok: false, error: 'Transaction is approved — reopen it first. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      if (rcTx.review_status === 'duplicate') { return NextResponse.json({ ok: false, error: 'This row is a duplicate. Work from the original transaction. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      if (rcTx.direction === 'out') { return NextResponse.json({ ok: false, error: 'This is money OUT — a customer credit can only come from a deposit. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var rcCuR = await db.from('accounting_customers').select('*').eq('id', rcCust).limit(1);
      if (rcCuR && rcCuR.error) { return NextResponse.json({ ok: false, error: 'Could not read the customer: ' + rcCuR.error.message + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 503 }); }
      var rcCu = (rcCuR && rcCuR.data && rcCuR.data.length) ? rcCuR.data[0] : null;
      if (!rcCu) { return NextResponse.json({ ok: false, error: 'Customer not found. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (rcTx.wave_business_id && rcCu.wave_business_id && rcTx.wave_business_id !== rcCu.wave_business_id) { return NextResponse.json({ ok: false, error: 'That customer belongs to a different company (Wave business) than this deposit. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var rcPre;
      try { rcPre = await allocationForTxn(db, rcTid); } catch (eRc0) { return NextResponse.json({ ok: false, error: 'Could not check how this deposit is allocated: ' + ((eRc0 && eRc0.message) || eRc0) + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 503 }); }
      if (!rcPre || rcPre.missing) { return NextResponse.json({ ok: false, error: 'Transaction not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      // A deposit categorized as ONE whole (no invoice payment, split or parked row) is already fully used by its category;
      // giving part of it as a credit would count the same dollars twice. Match it to an invoice or park it first.
      if (!rcPre.hasPiecewise) { return NextResponse.json({ ok: false, error: 'This deposit has no invoice match, split or parked money yet, so nothing is left over to give as a credit. Match it to an invoice (an overpayment then becomes a credit) or park it for the customer. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var rcUnR = await db.from('unapplied_deposits').select('id, amount, status, accounting_customer_id, created_at').eq('bank_transaction_id', rcTid).eq('status', 'open').order('created_at', { ascending: true });
      if (rcUnR && rcUnR.error) { return NextResponse.json({ ok: false, error: 'Could not read the parked money: ' + rcUnR.error.message + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 503 }); }
      var rcParked = ((rcUnR && rcUnR.data) || []).filter(function (u) { return !u.accounting_customer_id || u.accounting_customer_id === rcCust; });
      var rcParkedSum = 0; var rci;
      for (rci = 0; rci < rcParked.length; rci++) { rcParkedSum += Number(rcParked[rci].amount) || 0; }
      rcParkedSum = roundMoney(rcParkedSum);
      var rcFree = roundMoney(Math.max(0, Number(rcPre.remaining) || 0));
      var rcAvail = roundMoney(rcFree + rcParkedSum);
      var rcAmt = (body.amount === undefined || body.amount === null || body.amount === '') ? rcAvail : roundMoney(Number(body.amount));
      if (!(rcAmt > 0)) { return NextResponse.json({ ok: false, error: rcAvail > 0 ? 'Amount must be greater than zero. Nothing was changed.' : 'Nothing on this deposit is left to give as a credit — it is fully allocated to invoices or other lines. Nothing was changed.', available: rcAvail, api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      if (rcAmt > rcAvail + 0.01) { return NextResponse.json({ ok: false, error: 'Only ' + rcAvail.toFixed(2) + ' of this deposit is free or parked without a customer; ' + rcAmt.toFixed(2) + ' would over-allocate it. Nothing was changed.', available: rcAvail, allocation: rcPre, api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      // Which parked rows the credit uses (oldest first); anything not needed from the last one is re-parked as a new open row.
      var rcUse = []; var rcUsed = 0; var rcNeedFromParked = roundMoney(Math.min(Math.max(0, rcAmt - rcFree), rcParkedSum)); // review R6 — the free remainder first, parked no-name money only for the rest
      for (rci = 0; rci < rcParked.length && rcUsed < rcNeedFromParked - 0.005; rci++) { rcUse.push(rcParked[rci]); rcUsed = roundMoney(rcUsed + (Number(rcParked[rci].amount) || 0)); }
      var rcLeftover = roundMoney(rcUsed - rcNeedFromParked);
      var rcSilo = rcTx.wave_business_id || rcCu.wave_business_id || body.wave_business_id || null;
      var rcBiz = rcTx.business_id || null;
      var rcNote = 'Moved to customer credit from bank deposit (' + (body.note_ref || 'Bank Review') + ')' + (rcUse.length ? ' — includes ' + rcUsed.toFixed(2) + ' that was parked without a customer' : '');
      // 1) the credit
      var rcCrIns = await db.from('customer_credits').insert({ business_id: rcBiz, wave_business_id: rcSilo, accounting_customer_id: rcCust, source_transaction_id: rcTid, amount: rcAmt, status: 'open', notes: rcNote, created_by: by }).select();
      if (rcCrIns && rcCrIns.error) { return NextResponse.json({ ok: false, error: 'Could not record the customer credit: ' + rcCrIns.error.message + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var rcCreditId = (rcCrIns && rcCrIns.data && rcCrIns.data.length) ? rcCrIns.data[0].id : null;
      if (!rcCreditId) { return NextResponse.json({ ok: false, error: 'The credit was not saved (0 rows). Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
      // 2) leftover of a partly-used parked row stays parked (new open row, same customer-less state)
      var rcFail = null; var rcLeftId = null;
      if (rcLeftover > 0.005) {
        var rcLast = rcUse[rcUse.length - 1];
        var rcLIns = await db.from('unapplied_deposits').insert({ business_id: rcBiz, wave_business_id: rcSilo, bank_transaction_id: rcTid, accounting_customer_id: (rcLast && rcLast.accounting_customer_id) || null, amount: rcLeftover, status: 'open', notes: 'Still parked after ' + rcAmt.toFixed(2) + ' moved to customer credit', created_by: by }).select();
        if (rcLIns && rcLIns.error) { rcFail = 'leftover park: ' + rcLIns.error.message; }
        else if (rcLIns && rcLIns.data && rcLIns.data.length) { rcLeftId = rcLIns.data[0].id; }
        else { rcFail = 'leftover park saved 0 rows'; }
      }
      // 3) retire the used parked rows (kept for history, status moved_to_credit)
      var rcDone = [];
      for (rci = 0; !rcFail && rci < rcUse.length; rci++) {
        var rcUp = await db.from('unapplied_deposits').update({ status: 'moved_to_credit', updated_by: by }).eq('id', rcUse[rci].id).eq('status', 'open').select('id');
        if (rcUp && rcUp.error) { rcFail = 'parked row: ' + rcUp.error.message; }
        else if (!(rcUp && rcUp.data && rcUp.data.length)) { rcFail = 'a parked row changed while saving — refresh and retry'; }
        else { rcDone.push(rcUse[rci].id); }
      }
      // 4) the result must not over-allocate (a second person may have allocated at the same moment)
      var rcAfter = null;
      if (!rcFail) {
        try { rcAfter = await allocationForTxn(db, rcTid); } catch (eRc1) { rcFail = 'allocation check: ' + ((eRc1 && eRc1.message) || eRc1); }
        if (rcAfter && rcAfter.overAllocated) { rcFail = 'the deposit would be over-allocated (someone else changed it at the same time)'; }
      }
      if (rcFail) {
        for (rci = 0; rci < rcDone.length; rci++) { try { await db.from('unapplied_deposits').update({ status: 'open', updated_by: by }).eq('id', rcDone[rci]); } catch (eRb1) {} }
        if (rcLeftId) { try { await db.from('unapplied_deposits').update({ status: 'void', updated_by: by }).eq('id', rcLeftId); } catch (eRb2) {} }
        try { await db.from('customer_credits').update({ status: 'void', updated_by: by }).eq('id', rcCreditId); } catch (eRb3) {}
        return NextResponse.json({ ok: false, error: 'Could not move the money to a customer credit cleanly (' + rcFail + '). Put everything back — nothing was changed.', restored: true, api_build_marker: API_BUILD_MARKER }, { status: 500 });
      }
      // 5) finish the row the same way create_unapplied does: only an unreviewed row that is now complete becomes reviewed.
      var rcPatch = { updated_by: by };
      if (!rcTx.accounting_customer_id) { rcPatch.accounting_customer_id = rcCust; }
      if (!rcTx.classification) { rcPatch.classification = 'customer_payment'; }
      if (rcTx.review_status === 'unreviewed' && rcAfter && rcAfter.complete) { rcPatch.review_status = 'reviewed'; rcPatch.reviewed_by = by; rcPatch.reviewed_at = new Date().toISOString(); }
      var rcWarn = null;
      var rcSt = await db.from('bank_transactions').update(rcPatch).eq('id', rcTid);
      if (rcSt && rcSt.error) { rcWarn = 'credit saved, but the transaction row was not updated: ' + rcSt.error.message; }
      await audit(db, by, 'deposit_remainder_to_credit', 'bank_transaction', rcTid, { customer_id: rcCust, amount: rcAmt, credit_id: rcCreditId, parked_rows_used: rcDone, leftover_parked: rcLeftover > 0.005 ? rcLeftover : 0 });
      return NextResponse.json({ ok: true, credit_id: rcCreditId, amount: rcAmt, from_parked: rcUsed, leftover_parked: rcLeftover > 0.005 ? rcLeftover : 0, allocation: rcAfter, marked_reviewed: rcPatch.review_status === 'reviewed', warning: rcWarn, api_build_marker: API_BUILD_MARKER });
    }

    // ── apply_credit / unapply_credit: put a customer's open credit (an overpayment) on another of their invoices ──
    // Max 4 Dec 2026: "we need to place overpayments on invoices and keep track of the over or under payments by customers".
    // A credit is money from ONE bank deposit that was more than the invoice it paid. Applying it = a NEW invoice payment on that
    // SAME deposit (source 'customer_credit'), so Wave sees one deposit split across two invoices (pushed like any payment: no hand
    // entry, no double cash — the extra was never pushed). ADD-ONLY (Max's data-integrity rule): no existing payment or match row is
    // changed; the original credit row keeps its amount and only gets status 'superseded'; new rows carry the applied part
    // ('applied_by_payment', applied_to_invoice_id) and any rest ('open'). Undo voids only the rows the apply made and adds a new
    // open credit for the amount. One payment per deposit + invoice is a database rule (uq_invpay_bank_txn_per_invoice, voided rows
    // included), so a deposit's credit can never go on an invoice that deposit already touched — refused in plain words.
    if (action === 'apply_credit') {
      var acCid = body.credit_id; var acInvId = body.invoice_id;
      if (!acCid || !acInvId) { return NextResponse.json({ ok: false, error: 'credit_id and invoice_id are required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var acCrR = await db.from('customer_credits').select('id, business_id, wave_business_id, accounting_customer_id, source_transaction_id, amount, status').eq('id', acCid).limit(1);
      if (acCrR && acCrR.error) { return NextResponse.json({ ok: false, error: 'Could not read the credit: ' + acCrR.error.message + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 503 }); }
      var acCr = (acCrR && acCrR.data && acCrR.data.length) ? acCrR.data[0] : null;
      if (!acCr) { return NextResponse.json({ ok: false, error: 'Credit not found. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (String(acCr.status || 'open') !== 'open') { return NextResponse.json({ ok: false, error: 'This credit is no longer open (it was used, split or reversed) — refresh. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      if (!acCr.accounting_customer_id) { return NextResponse.json({ ok: false, error: 'This credit has no customer. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      if (!acCr.source_transaction_id) { return NextResponse.json({ ok: false, error: 'This credit is not tied to a bank deposit, so it cannot be put on an invoice from here. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var acTid = acCr.source_transaction_id;
      var acPg = await refusePending(db, [acTid]); if (!acPg.ok) { return NextResponse.json({ ok: false, error: acPg.error, pending: true, api_build_marker: API_BUILD_MARKER }, { status: acPg.status }); }
      var acEx = await exclusiveUseOf(db, acTid);
      if (acEx.error) { return NextResponse.json({ ok: false, error: acEx.error + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 503 }); }
      if (acEx.use) { return NextResponse.json({ ok: false, error: 'The deposit behind this credit is already used whole: ' + acEx.label + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var acTxR = await db.from('bank_transactions').select('id, business_id, wave_business_id, direction, review_status, posted_date, date').eq('id', acTid).limit(1);
      if (acTxR && acTxR.error) { return NextResponse.json({ ok: false, error: acTxR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var acTx = (acTxR && acTxR.data && acTxR.data.length) ? acTxR.data[0] : null;
      if (!acTx) { return NextResponse.json({ ok: false, error: 'The bank deposit behind this credit was not found. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (acTx.review_status === 'approved') { return NextResponse.json({ ok: false, error: 'The bank deposit behind this credit is approved — reopen it in Bank Review first. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      if (acTx.review_status === 'duplicate') { return NextResponse.json({ ok: false, error: 'The bank line behind this credit is marked duplicate. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var acIvR = await db.from('accounting_invoices').select('id, business_id, wave_business_id, total_amount, wave_imported_paid, accounting_customer_id, invoice_number, wave_invoice_id, currency, record_status').eq('id', acInvId).limit(1);
      if (acIvR && acIvR.error) { return NextResponse.json({ ok: false, error: acIvR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var acIv = (acIvR && acIvR.data && acIvR.data.length) ? acIvR.data[0] : null;
      if (!acIv) { return NextResponse.json({ ok: false, error: 'Invoice not found. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      var acRs = String(acIv.record_status || '');
      if (acRs === 'void' || acRs === 'cancelled' || acRs === 'archived' || acRs === 'deleted') { return NextResponse.json({ ok: false, error: 'Invoice ' + (acIv.invoice_number || '') + ' is ' + acRs + '. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      if (acIv.accounting_customer_id !== acCr.accounting_customer_id) { return NextResponse.json({ ok: false, error: 'Invoice ' + (acIv.invoice_number || '') + ' belongs to a different customer than the credit. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var acSilo = acTx.wave_business_id || acCr.wave_business_id || null;
      if (acSilo && acIv.wave_business_id && acIv.wave_business_id !== acSilo) { return NextResponse.json({ ok: false, error: 'Invoice ' + (acIv.invoice_number || '') + ' is in a different company (Wave business) than the deposit. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      if (acIv.currency && String(acIv.currency).toUpperCase() !== 'USD') { return NextResponse.json({ ok: false, error: 'Invoice ' + (acIv.invoice_number || '') + ' is in ' + acIv.currency + '; credits are dollars. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var acPayR = await db.from('accounting_invoice_payments').select('id, amount, voided, sync_status, bank_transaction_id').eq('accounting_invoice_id', acIv.id);
      if (acPayR && acPayR.error) { return NextResponse.json({ ok: false, error: 'Could not read the invoice payments: ' + acPayR.error.message + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 503 }); }
      var acPaid = Number(acIv.wave_imported_paid) || 0; var acSame = false; var acq;
      var acPays = (acPayR && acPayR.data) || [];
      for (acq = 0; acq < acPays.length; acq++) { if (acPays[acq].bank_transaction_id === acTid) { acSame = true; } if (!isPaymentVoid(acPays[acq])) { acPaid += Number(acPays[acq].amount) || 0; } }
      if (acSame) { return NextResponse.json({ ok: false, error: 'The bank deposit behind this credit already has a payment on invoice ' + (acIv.invoice_number || '') + ' (now or earlier, undone). One deposit can pay an invoice only once — change that match with "Update amount" in Bank Review instead. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var acBal = roundMoney((Number(acIv.total_amount) || 0) - roundMoney(acPaid));
      var acCrAmt = roundMoney(Number(acCr.amount) || 0);
      if (!(acBal > 0.005)) { return NextResponse.json({ ok: false, error: 'Invoice ' + (acIv.invoice_number || '') + ' has nothing left to pay. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var acAmt = (body.amount === undefined || body.amount === null || body.amount === '') ? roundMoney(Math.min(acCrAmt, acBal)) : roundMoney(Number(body.amount));
      if (!(acAmt > 0)) { return NextResponse.json({ ok: false, error: 'Amount must be greater than zero. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (acAmt > acCrAmt + 0.005) { return NextResponse.json({ ok: false, error: 'The credit is only ' + acCrAmt.toFixed(2) + '. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      if (acAmt > acBal + 0.005) { return NextResponse.json({ ok: false, error: 'Invoice ' + (acIv.invoice_number || '') + ' only has ' + acBal.toFixed(2) + ' left to pay; a credit never overpays an invoice. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var acPre;
      try { acPre = await allocationForTxn(db, acTid); } catch (eAc0) { return NextResponse.json({ ok: false, error: 'Could not check the deposit: ' + ((eAc0 && eAc0.message) || eAc0) + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 503 }); }
      // a deposit that already adds up to MORE than it is (e.g. two overpayment credits made from one deposit) has a credit with no money
      // behind it: spreading it onto another invoice would make that worse. Fix the deposit first.
      if (acPre && !acPre.missing && acPre.overAllocated) { return NextResponse.json({ ok: false, error: 'The bank deposit behind this credit is already over-allocated by ' + Math.abs(roundMoney(acPre.remaining)).toFixed(2) + ' (more payments and credits than the deposit). Fix that deposit in Bank Review first. Nothing was changed.', allocation: acPre, api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var acCuR = await db.from('accounting_customers').select('id, wave_customer_id').eq('id', acCr.accounting_customer_id).limit(1);
      var acWaveCust = (acCuR && acCuR.data && acCuR.data.length) ? (acCuR.data[0].wave_customer_id || null) : null;
      var acBiz = acTx.business_id || acIv.business_id || acCr.business_id || null;
      var acRest = roundMoney(acCrAmt - acAmt);
      var acNew = { match: null, pay: null, applied: null, rest: null }; var acFail = null; var acSup = false;
      // 1) match row (so Bank Review shows the invoice on the deposit) + 2) payment row on the SAME deposit
      var acMi = await db.from('payment_matches').insert({ business_id: acBiz, wave_business_id: acSilo, bank_transaction_id: acTid, invoice_id: acIv.id, accounting_customer_id: acCr.accounting_customer_id, matched_amount: acAmt, match_type: 'credit_applied', is_manual_override: true, notes: 'Customer credit applied (credit ' + acCr.id + ')', matched_by: by, created_by: by }).select('id');
      if (acMi && acMi.error) { acFail = 'match: ' + acMi.error.message; } else if (acMi && acMi.data && acMi.data.length) { acNew.match = acMi.data[0].id; } else { acFail = 'match saved 0 rows'; }
      if (!acFail) {
        var acPi = await db.from('accounting_invoice_payments').insert({ business_id: acBiz, wave_business_id: acSilo, accounting_invoice_id: acIv.id, accounting_customer_id: acCr.accounting_customer_id, amount: acAmt, payment_date: acTx.posted_date || acTx.date || null, source: 'customer_credit', bank_transaction_id: acTid, payment_match_id: acNew.match, wave_payment_id: null, sync_status: 'pending_wave_sync', wave_invoice_id: acIv.wave_invoice_id || null, wave_customer_id: acWaveCust, memo: 'Customer credit applied (credit ' + acCr.id + ')', created_by: by }).select('id');
        if (acPi && acPi.error) { acFail = 'payment: ' + acPi.error.message; } else if (acPi && acPi.data && acPi.data.length) { acNew.pay = acPi.data[0].id; } else { acFail = 'payment saved 0 rows'; }
      }
      // 3) the credit: new row for the applied part, new open row for any rest, then the original is marked superseded
      if (!acFail) {
        var acAp = await db.from('customer_credits').insert({ business_id: acCr.business_id || acBiz, wave_business_id: acCr.wave_business_id || acSilo, accounting_customer_id: acCr.accounting_customer_id, source_transaction_id: acTid, amount: acAmt, status: 'applied_by_payment', applied_to_invoice_id: acIv.id, notes: 'Applied to invoice ' + (acIv.invoice_number || acIv.id) + ' from customer credit ' + acCr.id, created_by: by }).select('id');
        if (acAp && acAp.error) { acFail = 'applied credit row: ' + acAp.error.message; } else if (acAp && acAp.data && acAp.data.length) { acNew.applied = acAp.data[0].id; } else { acFail = 'applied credit row saved 0 rows'; }
      }
      if (!acFail && acRest > 0.005) {
        var acRe = await db.from('customer_credits').insert({ business_id: acCr.business_id || acBiz, wave_business_id: acCr.wave_business_id || acSilo, accounting_customer_id: acCr.accounting_customer_id, source_transaction_id: acTid, amount: acRest, status: 'open', notes: 'Rest of customer credit ' + acCr.id + ' after ' + acAmt.toFixed(2) + ' went on invoice ' + (acIv.invoice_number || acIv.id), created_by: by }).select('id');
        if (acRe && acRe.error) { acFail = 'rest of credit: ' + acRe.error.message; } else if (acRe && acRe.data && acRe.data.length) { acNew.rest = acRe.data[0].id; } else { acFail = 'rest of credit saved 0 rows'; }
      }
      if (!acFail) {
        var acSu = await db.from('customer_credits').update({ status: 'superseded', updated_by: by }).eq('id', acCr.id).or('status.is.null,status.eq.open').select('id'); // review R7 — an old row with no status counts as open
        if (acSu && acSu.error) { acFail = 'original credit: ' + acSu.error.message; } else if (!(acSu && acSu.data && acSu.data.length)) { acFail = 'the credit changed while saving (someone else used it) — refresh'; } else { acSup = true; }
      }
      // 4a) review R5 — the invoice must not be paid past its total now that our payment is in (two people at once)
      if (!acFail) {
        var acPost = await db.from('accounting_invoice_payments').select('amount, voided, sync_status').eq('accounting_invoice_id', acIv.id);
        if (acPost && acPost.error) { acFail = 'invoice re-check: ' + acPost.error.message; }
        else { var acPaid2 = Number(acIv.wave_imported_paid) || 0; ((acPost && acPost.data) || []).forEach(function (x) { if (!isPaymentVoid(x)) { acPaid2 += Number(x.amount) || 0; } }); if (roundMoney(acPaid2) > roundMoney(Number(acIv.total_amount) || 0) + 0.01) { acFail = 'invoice ' + (acIv.invoice_number || '') + ' would be paid past its total (someone paid it at the same time)'; } }
      }
      // 4b) the deposit must add up exactly as before (a payment replaced the same dollars of open credit)
      var acAfter = null;
      if (!acFail) {
        try { acAfter = await allocationForTxn(db, acTid); } catch (eAc1) { acFail = 'deposit check: ' + ((eAc1 && eAc1.message) || eAc1); }
        if (acAfter && acPre && !acPre.missing && Math.abs(roundMoney(acAfter.allocated) - roundMoney(acPre.allocated)) > 0.01) { acFail = 'the deposit no longer adds up (' + acPre.allocated + ' before, ' + acAfter.allocated + ' after) — someone else changed it at the same time'; }
      }
      if (acFail) {
        if (acSup) { try { await db.from('customer_credits').update({ status: 'open', updated_by: by }).eq('id', acCr.id).eq('status', 'superseded'); } catch (eRa1) {} } // review R4 — only if still as this request left it
        if (acNew.rest) { try { await db.from('customer_credits').update({ status: 'void', updated_by: by }).eq('id', acNew.rest).eq('status', 'open'); } catch (eRa2) {} }
        if (acNew.applied) { try { await db.from('customer_credits').update({ status: 'void', updated_by: by }).eq('id', acNew.applied).eq('status', 'applied_by_payment'); } catch (eRa3) {} }
        if (acNew.pay) { try { await db.from('accounting_invoice_payments').update({ voided: true, sync_status: 'void', voided_at: new Date().toISOString(), voided_by: by }).eq('id', acNew.pay); } catch (eRa4) {} }
        if (acNew.match) { try { await db.from('payment_matches').update({ voided: true, voided_at: new Date().toISOString(), voided_by: by }).eq('id', acNew.match); } catch (eRa5) {} }
        try { await recompute(db, acIv.id); } catch (eRa6) {}
        return NextResponse.json({ ok: false, error: 'Could not put the credit on the invoice cleanly (' + acFail + '). Everything was put back — nothing was changed.', restored: true, api_build_marker: API_BUILD_MARKER }, { status: 500 });
      }
      var acWarn = null; var acRec = null;
      try { acRec = await recompute(db, acIv.id); } catch (eAc2) { acWarn = 'saved, but the invoice balance did not refresh: ' + ((eAc2 && eAc2.message) || eAc2); }
      await audit(db, by, 'customer_credit_applied', 'customer_credit', acCr.id, { invoice_id: acIv.id, invoice_number: acIv.invoice_number || null, amount: acAmt, rest_left_open: acRest > 0.005 ? acRest : 0, payment_id: acNew.pay, match_id: acNew.match, applied_credit_id: acNew.applied, rest_credit_id: acNew.rest, bank_transaction_id: acTid });
      return NextResponse.json({ ok: true, applied: acAmt, credit_left: acRest > 0.005 ? acRest : 0, payment_id: acNew.pay, invoice: acRec, invoice_number: acIv.invoice_number || null, warning: acWarn, api_build_marker: API_BUILD_MARKER });
    }

    if (action === 'unapply_credit') {
      var ucPid = body.payment_id;
      if (!ucPid) { return NextResponse.json({ ok: false, error: 'payment_id is required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var ucPR = await db.from('accounting_invoice_payments').select('id, accounting_invoice_id, accounting_customer_id, amount, source, bank_transaction_id, payment_match_id, wave_payment_id, sync_status, sync_error, voided').eq('id', ucPid).limit(1);
      if (ucPR && ucPR.error) { return NextResponse.json({ ok: false, error: ucPR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var ucP = (ucPR && ucPR.data && ucPR.data.length) ? ucPR.data[0] : null;
      if (!ucP || ucP.source !== 'customer_credit') { return NextResponse.json({ ok: false, error: 'That is not a customer-credit payment. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      var ucVoidAlready = isPaymentVoid(ucP); // review R1 — voided elsewhere (e.g. Wave Reconciliation): the credit is restored below, nothing else changes
      if (!ucVoidAlready && (ucP.wave_payment_id || ucP.sync_status === 'synced' || ucP.sync_status === 'manual_done' || ucP.sync_status === 'syncing' || (ucP.sync_error && String(ucP.sync_error).trim()))) { return NextResponse.json({ ok: false, error: 'This credit payment is already in Wave — delete it in Wave first, then re-import. Nothing was changed here.', needs_wave_reversal: true, api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var ucTxR = await db.from('bank_transactions').select('id, review_status').eq('id', ucP.bank_transaction_id).limit(1);
      if (ucTxR && ucTxR.error) { return NextResponse.json({ ok: false, error: 'Could not read the bank deposit: ' + ucTxR.error.message + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 503 }); } // review R8
      var ucTx = (ucTxR && ucTxR.data && ucTxR.data.length) ? ucTxR.data[0] : null;
      if (!ucTx) { return NextResponse.json({ ok: false, error: 'The bank deposit behind this payment was not found. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (ucTx && ucTx.review_status === 'approved') { return NextResponse.json({ ok: false, error: 'The bank deposit is approved — reopen it in Bank Review first. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      // the applied credit row this payment made: same deposit + same invoice + applied_by_payment (one per pair, by the database rule above)
      var ucCrR = await db.from('customer_credits').select('id, business_id, wave_business_id, accounting_customer_id, source_transaction_id, amount, status').eq('source_transaction_id', ucP.bank_transaction_id).eq('applied_to_invoice_id', ucP.accounting_invoice_id).eq('status', 'applied_by_payment');
      if (ucCrR && ucCrR.error) { return NextResponse.json({ ok: false, error: ucCrR.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var ucCrs = (ucCrR && ucCrR.data) || [];
      if (ucCrs.length !== 1) { return NextResponse.json({ ok: false, error: ucVoidAlready && ucCrs.length === 0 ? 'Already undone — refresh. Nothing was changed.' : ('Could not find exactly one credit behind this payment (' + ucCrs.length + ' found) — nothing was changed; screenshot for Claude.'), api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var ucCr = ucCrs[0];
      if (ucVoidAlready) {
        // the payment was voided by another screen, so the deposit is short by this credit: give it back as an open credit (add-only)
        var ucRb = await db.from('customer_credits').insert({ business_id: ucCr.business_id, wave_business_id: ucCr.wave_business_id, accounting_customer_id: ucCr.accounting_customer_id, source_transaction_id: ucCr.source_transaction_id, amount: ucCr.amount, status: 'open', notes: 'Credit restored: its payment ' + ucP.id + ' was voided elsewhere', created_by: by }).select('id');
        if (ucRb && ucRb.error) { return NextResponse.json({ ok: false, error: 'Could not restore the credit: ' + ucRb.error.message + ' Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
        var ucRbId = (ucRb && ucRb.data && ucRb.data.length) ? ucRb.data[0].id : null;
        var ucRv = await db.from('customer_credits').update({ status: 'reversed', updated_by: by }).eq('id', ucCr.id).eq('status', 'applied_by_payment').select('id');
        if (!ucRbId || (ucRv && ucRv.error) || !(ucRv && ucRv.data && ucRv.data.length)) { if (ucRbId) { try { await db.from('customer_credits').update({ status: 'void', updated_by: by }).eq('id', ucRbId).eq('status', 'open'); } catch (eRb0) {} } return NextResponse.json({ ok: false, error: 'Could not restore the credit cleanly — refresh and retry. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
        if (ucP.payment_match_id) { try { await db.from('payment_matches').update({ voided: true, voided_at: new Date().toISOString(), voided_by: by }).eq('id', ucP.payment_match_id).eq('match_type', 'credit_applied').neq('voided', true); } catch (eRb1) {} } // its own match row, so Bank Review stops showing it
        await audit(db, by, 'customer_credit_restored_after_void', 'customer_credit', ucCr.id, { payment_id: ucP.id, amount: ucCr.amount, credit_back_id: ucRbId, bank_transaction_id: ucP.bank_transaction_id });
        return NextResponse.json({ ok: true, undone: Number(ucCr.amount) || 0, credit_back_id: ucRbId, repaired: true, api_build_marker: API_BUILD_MARKER });
      }
      var ucPre; try { ucPre = await allocationForTxn(db, ucP.bank_transaction_id); } catch (eUc0) { ucPre = null; }
      var ucFail = null; var ucBack = null; var ucDone = { pay: false, match: false, cr: false };
      var ucNb = await db.from('customer_credits').insert({ business_id: ucCr.business_id, wave_business_id: ucCr.wave_business_id, accounting_customer_id: ucCr.accounting_customer_id, source_transaction_id: ucCr.source_transaction_id, amount: ucCr.amount, status: 'open', notes: 'Back from invoice (credit application undone, payment ' + ucP.id + ')', created_by: by }).select('id');
      if (ucNb && ucNb.error) { ucFail = 'credit back: ' + ucNb.error.message; } else if (ucNb && ucNb.data && ucNb.data.length) { ucBack = ucNb.data[0].id; } else { ucFail = 'credit back saved 0 rows'; }
      if (!ucFail) { var ucV1 = await db.from('accounting_invoice_payments').update({ voided: true, sync_status: 'void', voided_at: new Date().toISOString(), voided_by: by }).eq('id', ucP.id).eq('voided', false).select('id'); if (ucV1 && ucV1.error) { ucFail = 'payment: ' + ucV1.error.message; } else if (!(ucV1 && ucV1.data && ucV1.data.length)) { ucFail = 'the payment changed while saving — refresh'; } else { ucDone.pay = true; } }
      if (!ucFail && ucP.payment_match_id) { var ucV2 = await db.from('payment_matches').update({ voided: true, voided_at: new Date().toISOString(), voided_by: by }).eq('id', ucP.payment_match_id); if (ucV2 && ucV2.error) { ucFail = 'match: ' + ucV2.error.message; } else { ucDone.match = true; } }
      if (!ucFail) { var ucV3 = await db.from('customer_credits').update({ status: 'reversed', updated_by: by }).eq('id', ucCr.id).eq('status', 'applied_by_payment').select('id'); if (ucV3 && ucV3.error) { ucFail = 'applied credit: ' + ucV3.error.message; } else if (!(ucV3 && ucV3.data && ucV3.data.length)) { ucFail = 'the credit changed while saving — refresh'; } else { ucDone.cr = true; } }
      if (!ucFail && ucPre && !ucPre.missing) { try { var ucAfter = await allocationForTxn(db, ucP.bank_transaction_id); if (Math.abs(roundMoney(ucAfter.allocated) - roundMoney(ucPre.allocated)) > 0.01) { ucFail = 'the deposit no longer adds up — someone else changed it at the same time'; } } catch (eUc1) { ucFail = 'deposit check: ' + ((eUc1 && eUc1.message) || eUc1); } }
      if (ucFail) {
        // review R4 — each restore only if the row is still exactly as this request left it (a concurrent unmatch wins)
        if (ucDone.cr) { try { await db.from('customer_credits').update({ status: 'applied_by_payment', updated_by: by }).eq('id', ucCr.id).eq('status', 'reversed'); } catch (eRu1) {} }
        if (ucDone.match) { try { await db.from('payment_matches').update({ voided: false, voided_at: null, voided_by: null }).eq('id', ucP.payment_match_id).eq('voided', true).eq('voided_by', by); } catch (eRu2) {} }
        if (ucDone.pay) { try { await db.from('accounting_invoice_payments').update({ voided: false, sync_status: ucP.sync_status || 'pending_wave_sync', voided_at: null, voided_by: null }).eq('id', ucP.id).eq('sync_status', 'void').eq('voided_by', by); } catch (eRu3) {} }
        if (ucBack) { try { await db.from('customer_credits').update({ status: 'void', updated_by: by }).eq('id', ucBack).eq('status', 'open'); } catch (eRu4) {} }
        try { await recompute(db, ucP.accounting_invoice_id); } catch (eRu5) {}
        return NextResponse.json({ ok: false, error: 'Could not undo cleanly (' + ucFail + '). Everything was put back — nothing was changed.', restored: true, api_build_marker: API_BUILD_MARKER }, { status: 500 });
      }
      var ucWarn = null; try { await recompute(db, ucP.accounting_invoice_id); } catch (eUc2) { ucWarn = 'undone, but the invoice balance did not refresh: ' + ((eUc2 && eUc2.message) || eUc2); }
      await audit(db, by, 'customer_credit_unapplied', 'customer_credit', ucCr.id, { payment_id: ucP.id, invoice_id: ucP.accounting_invoice_id, amount: ucCr.amount, credit_back_id: ucBack, bank_transaction_id: ucP.bank_transaction_id });
      return NextResponse.json({ ok: true, undone: Number(ucCr.amount) || 0, credit_back_id: ucBack, warning: ucWarn, api_build_marker: API_BUILD_MARKER });
    }

    if (action === 'update_match') {
      var uTid = body.bank_transaction_id; var uNewInv = body.new_invoice_id; var uNewAmt = roundMoney(Number(body.amount));
      if (!uTid || !uNewInv) { return NextResponse.json({ ok: false, error: 'bank_transaction_id and new_invoice_id are required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(uNewAmt > 0)) { return NextResponse.json({ ok: false, error: 'Amount must be greater than zero.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var uTxR = await db.from('bank_transactions').select('id, business_id, wave_business_id, amount, amount_abs, posted_date, date, classification, accounting_customer_id, review_status').eq('id', uTid).limit(1);
      var uTx = (uTxR && uTxR.data && uTxR.data.length) ? uTxR.data[0] : null;
      if (!uTx) { return NextResponse.json({ ok: false, error: 'Transaction not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (uTx.review_status === 'approved') { return NextResponse.json({ ok: false, error: 'Transaction is approved — reopen it first.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      var uDep = roundMoney(Number(uTx.amount_abs != null ? uTx.amount_abs : Math.abs(Number(uTx.amount) || 0)));
      if (uDep > 0 && uNewAmt > uDep + 0.01) { return NextResponse.json({ ok: false, error: 'Amount ' + uNewAmt + ' exceeds the deposit ' + uDep + '.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
      // existing payments — block if ANY active one is already in Wave (no silent local overwrite).
      var uExP = await db.from('accounting_invoice_payments').select('id, accounting_invoice_id, wave_payment_id, sync_status, voided, source').eq('bank_transaction_id', uTid);
      if (uExP && uExP.error) { return NextResponse.json({ ok: false, error: uExP.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var uEx = (uExP && uExP.data) || []; var uq; var oldInvIds = {};
      for (uq = 0; uq < uEx.length; uq++) {
        var pp = uEx[uq];
        if (!isPaymentVoid(pp) && (pp.wave_payment_id || pp.sync_status === 'synced' || pp.sync_status === 'manual_done')) {
          return NextResponse.json({ ok: false, error: 'This payment was already pushed to Wave — reverse/remove it in Wave, then re-import, before changing the match here. (No silent local overwrite.)', needs_wave_reversal: true, api_build_marker: API_BUILD_MARKER }, { status: 409 });
        }
        // 4 Dec — this deposit's credit was put on another invoice: update_match voids EVERY payment on the deposit, which would
        // silently undo that. Refused; undo the credit application first.
        if (!isPaymentVoid(pp) && pp.source === 'customer_credit') { return NextResponse.json({ ok: false, error: 'Part of this deposit was put on another invoice as a customer credit. Undo that credit application first (Customer balances or Bank Review), then change the match. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 409 }); }
        if (pp.accounting_invoice_id) { oldInvIds[pp.accounting_invoice_id] = true; }
      }
      // fetch the NEW invoice (server-authoritative).
      var uNiR = await db.from('accounting_invoices').select('id, business_id, wave_business_id, total_amount, wave_imported_paid, accounting_customer_id, invoice_number, wave_invoice_id').eq('id', uNewInv).limit(1);
      var uNi = (uNiR && uNiR.data && uNiR.data.length) ? uNiR.data[0] : null;
      if (!uNi) { return NextResponse.json({ ok: false, error: 'New invoice not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (uTx.wave_business_id && uNi.wave_business_id && uTx.wave_business_id !== uNi.wave_business_id) {
        return NextResponse.json({ ok: false, error: 'Cross-silo: the new invoice belongs to a different Wave business than this deposit.', api_build_marker: API_BUILD_MARKER }, { status: 409 });
      }
      var uBiz = uTx.business_id || uNi.business_id || null;
      var uSilo = body.wave_business_id || uNi.wave_business_id || uTx.wave_business_id || null;
      var ZERO_UUID = '00000000-0000-0000-0000-000000000000';
      // v55.83-KG (Codex money-safety): APPLY-NEW-FIRST, THEN REVERSE-OLD, with full restore on any
      // failure. The old version voided the old rows BEFORE the new insert, so a failed new insert left
      // the deposit unmatched. Now the original match stays intact until the new one is safely written;
      // if reversing the old rows fails, we restore them to their prior state and void the new rows so
      // the deposit is never left half-changed (Supabase UPDATE is per-statement atomic; we snapshot +
      // restore across statements).
      // Snapshot old matches + old open credits/unapplied (old payments are already in uEx) so we can
      // restore EVERY money row on failure (v55.83-KJ — Codex: don't leave overpayment artifacts orphaned).
      var uOldMatchR = await db.from('payment_matches').select('id, voided').eq('bank_transaction_id', uTid);
      var uOldMatches = (uOldMatchR && uOldMatchR.data) || [];
      var uOldCredR = await db.from('customer_credits').select('id').eq('source_transaction_id', uTid).eq('status', 'open');
      var uOldCredits = (uOldCredR && uOldCredR.data) || [];
      var uOldUnapR = await db.from('unapplied_deposits').select('id').eq('bank_transaction_id', uTid).eq('status', 'open');
      var uOldUnapplied = (uOldUnapR && uOldUnapR.data) || [];
      // anti-double-count on the NEW invoice — EXCLUDE this deposit's (to-be-voided) payments so the
      // calc is correct regardless of the void timing.
      var uIpR = await db.from('accounting_invoice_payments').select('amount, voided, sync_status, bank_transaction_id').eq('accounting_invoice_id', uNi.id);
      var uPaid = Number(uNi.wave_imported_paid) || 0; var uipr = (uIpR && uIpR.data) || []; var uy;
      for (uy = 0; uy < uipr.length; uy++) { if (!isPaymentVoid(uipr[uy]) && uipr[uy].bank_transaction_id !== uTid) { uPaid += Number(uipr[uy].amount) || 0; } }
      var uCc = classifyApplication(Number(uNi.total_amount) || 0, roundMoney(uPaid), uNewAmt);
      // 1) APPLY NEW FIRST (old still intact). Match.
      var uMi = await db.from('payment_matches').insert({ business_id: uBiz, wave_business_id: uSilo, bank_transaction_id: uTid, invoice_id: uNi.id, matched_amount: uCc.applied_to_invoice, match_type: uCc.type, is_manual_override: true, notes: 'match edit', matched_by: by, created_by: by }).select();
      if (uMi && uMi.error) { return NextResponse.json({ ok: false, error: 'Could not save the updated match (no change made): ' + uMi.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var uMid = (uMi && uMi.data && uMi.data.length) ? uMi.data[0].id : null;
      // Payment. If this fails, void the new match → original match is untouched.
      var uPi = await db.from('accounting_invoice_payments').insert({ business_id: uBiz, wave_business_id: uSilo, accounting_invoice_id: uNi.id, accounting_customer_id: uNi.accounting_customer_id || null, amount: uCc.applied_to_invoice, payment_date: uTx.posted_date || uTx.date || null, source: 'plaid_match', bank_transaction_id: uTid, payment_match_id: uMid, wave_payment_id: null, sync_status: 'pending_wave_sync', wave_invoice_id: uNi.wave_invoice_id || null, wave_customer_id: body.wave_customer_id || null, memo: 'match edit', created_by: by }).select();
      if (uPi && uPi.error) { try { await db.from('payment_matches').update({ voided: true }).eq('id', uMid); } catch (eR) {} return NextResponse.json({ ok: false, error: 'Could not save the payment — NO change was made, your original match is intact: ' + uPi.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var uPid = (uPi && uPi.data && uPi.data.length) ? uPi.data[0].id : null;
      // overpayment → credit/unapplied (track ids so we can exclude/roll them back).
      var uCreditId = null; var uUnapId = null;
      if (uCc.overpayment > 0) {
        var uCredCust = body.credit_customer_id || uNi.accounting_customer_id || null;
        var uOvErr = null;
        if (uCredCust) { var uCrIns = await db.from('customer_credits').insert({ business_id: uBiz, wave_business_id: uSilo, accounting_customer_id: uCredCust, source_transaction_id: uTid, amount: uCc.overpayment, status: 'open', notes: 'Overpayment on invoice ' + (uNi.invoice_number || uNi.id) + ' (match edit)', created_by: by }).select(); if (uCrIns && uCrIns.error) { uOvErr = uCrIns.error.message; } else if (uCrIns && uCrIns.data && uCrIns.data.length) { uCreditId = uCrIns.data[0].id; } }
        else { var uUnIns = await db.from('unapplied_deposits').insert({ business_id: uBiz, wave_business_id: uSilo, bank_transaction_id: uTid, accounting_customer_id: null, amount: uCc.overpayment, status: 'open', notes: 'Overpayment (match edit, no customer)', created_by: by }).select(); if (uUnIns && uUnIns.error) { uOvErr = uUnIns.error.message; } else if (uUnIns && uUnIns.data && uUnIns.data.length) { uUnapId = uUnIns.data[0].id; } }
        // v55.83-KJ — if the overpayment artifact can't be recorded, DON'T proceed to void the old rows
        // (that would lose money). Roll back the new match+payment → original match intact.
        if (uOvErr) { try { await db.from('accounting_invoice_payments').update({ voided: true, sync_status: 'void' }).eq('id', uPid); } catch (eOv1) {} try { await db.from('payment_matches').update({ voided: true }).eq('id', uMid); } catch (eOv2) {} return NextResponse.json({ ok: false, error: 'Could not record the overpayment — NO change was made, your original match is intact: ' + uOvErr, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      }
      // 2) REVERSE OLD (exclude the rows we just created). Void matches first, then payments, so a
      // failure restore is straightforward. Each UPDATE is per-statement atomic.
      var uVoidErr = null;
      var uVm = await db.from('payment_matches').update({ voided: true }).eq('bank_transaction_id', uTid).neq('id', uMid || ZERO_UUID);
      if (uVm && uVm.error) { uVoidErr = 'matches: ' + uVm.error.message; }
      if (!uVoidErr) { var uVp = await db.from('accounting_invoice_payments').update({ voided: true, sync_status: 'void' }).eq('bank_transaction_id', uTid).neq('id', uPid || ZERO_UUID); if (uVp && uVp.error) { uVoidErr = 'payments: ' + uVp.error.message; } }
      // v55.83-KJ (Codex) — these voids are NO LONGER swallowed: a failure triggers the restore path so we
      // can't leave a duplicate open credit/deposit while returning success.
      if (!uVoidErr) { var uVc = await db.from('customer_credits').update({ status: 'void' }).eq('source_transaction_id', uTid).eq('status', 'open').neq('id', uCreditId || ZERO_UUID); if (uVc && uVc.error) { uVoidErr = 'old credits: ' + uVc.error.message; } }
      if (!uVoidErr) { var uVu = await db.from('unapplied_deposits').update({ status: 'void' }).eq('bank_transaction_id', uTid).eq('status', 'open').neq('id', uUnapId || ZERO_UUID); if (uVu && uVu.error) { uVoidErr = 'old unapplied: ' + uVu.error.message; } }
      if (uVoidErr) {
        // RESTORE every old money row to prior state + void the new rows → original match intact, no change.
        var uri;
        for (uri = 0; uri < uOldMatches.length; uri++) { if (uOldMatches[uri].id !== uMid) { try { await db.from('payment_matches').update({ voided: uOldMatches[uri].voided === true }).eq('id', uOldMatches[uri].id); } catch (eRM) {} } }
        for (uri = 0; uri < uEx.length; uri++) { if (uEx[uri].id !== uPid) { try { await db.from('accounting_invoice_payments').update({ voided: uEx[uri].voided === true, sync_status: uEx[uri].sync_status || null }).eq('id', uEx[uri].id); } catch (eRP) {} } }
        for (uri = 0; uri < uOldCredits.length; uri++) { try { await db.from('customer_credits').update({ status: 'open' }).eq('id', uOldCredits[uri].id); } catch (eRC) {} }
        for (uri = 0; uri < uOldUnapplied.length; uri++) { try { await db.from('unapplied_deposits').update({ status: 'open' }).eq('id', uOldUnapplied[uri].id); } catch (eRU) {} }
        try { await db.from('accounting_invoice_payments').update({ voided: true, sync_status: 'void' }).eq('id', uPid); } catch (eVN) {}
        try { await db.from('payment_matches').update({ voided: true }).eq('id', uMid); } catch (eVM) {}
        if (uCreditId) { try { await db.from('customer_credits').update({ status: 'void' }).eq('id', uCreditId); } catch (eVC) {} }
        if (uUnapId) { try { await db.from('unapplied_deposits').update({ status: 'void' }).eq('id', uUnapId); } catch (eVU) {} }
        try { await recompute(db, uNi.id); } catch (eRR) {}
        var uok0; for (uok0 in oldInvIds) { try { await recompute(db, uok0); } catch (eRR2) {} }
        return NextResponse.json({ ok: false, error: 'Could not complete the change cleanly (' + uVoidErr + '). Restored your original match — nothing was changed. Please retry; if it persists, screenshot for Claude.', restored: true, api_build_marker: API_BUILD_MARKER }, { status: 500 });
      }
      // 3) recompute OLD invoice(s) + the NEW invoice — surface (not swallow) any recompute/restamp issue
      // so the caller knows balances/linkage may be momentarily stale (v55.83-KJ, Codex).
      var uWarn = null;
      var uOldKeys = Object.keys(oldInvIds); var uok;
      for (uok = 0; uok < uOldKeys.length; uok++) { if (uOldKeys[uok] !== uNi.id) { try { await recompute(db, uOldKeys[uok]); } catch (eR1) { uWarn = 'recompute (old invoice) failed: ' + ((eR1 && eR1.message) || eR1); } } }
      var uRecomputed = null; try { uRecomputed = await recompute(db, uNi.id); } catch (eR2) { uWarn = 'recompute (new invoice) failed: ' + ((eR2 && eR2.message) || eR2); }
      // 4) re-stamp the deposit to the new invoice.
      var uStamp = await db.from('bank_transactions').update({ classification: uTx.classification || 'customer_payment', linked_type: 'invoice', linked_id: uNi.id, matched_invoice_id: uNi.id, accounting_customer_id: body.match_customer_id || uNi.accounting_customer_id || uTx.accounting_customer_id || null, updated_by: by }).eq('id', uTid);
      if (uStamp && uStamp.error) { uWarn = 'transaction re-link failed: ' + uStamp.error.message; }
      return NextResponse.json({ ok: true, applied: uCc.applied_to_invoice, overpayment: uCc.overpayment, type: uCc.type, new_invoice_id: uNi.id, invoice: uRecomputed, reversed_invoices: uOldKeys.length, warning: uWarn, api_build_marker: API_BUILD_MARKER });
    }

    // ── assign_account_silo: account-level bank→silo mapping + repair existing rows (v55.83-IV) ──
    if (action === 'assign_account_silo') {
      var pacct = body.plaid_account_id;
      var newBiz = body.wave_business_id || null;
      if (!pacct) { return NextResponse.json({ ok: false, error: 'plaid_account_id is required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var nowIso = new Date().toISOString();
      // 1) set the per-account assignment. v55.83-JX (Max live: "Could not find the 'assigned_at' column
      // of plaid_accounts") — the audit columns (assigned_by/assigned_at/assignment_source) don't exist
      // on the live table, which failed the WHOLE assignment. Try the full payload, then fall back to
      // just wave_business_id so the silo assignment ALWAYS lands. Surface the real DB reason on failure.
      var aRes = await db.from('plaid_accounts').update({ wave_business_id: newBiz, assigned_by: by, assigned_at: nowIso, assignment_source: 'manual' }).eq('plaid_account_id', pacct).select('plaid_account_id');
      if (aRes && aRes.error && /column|assigned_at|assigned_by|assignment_source|schema cache/i.test(aRes.error.message || '')) {
        aRes = await db.from('plaid_accounts').update({ wave_business_id: newBiz }).eq('plaid_account_id', pacct).select('plaid_account_id');
      }
      if (aRes && aRes.error) { return NextResponse.json({ ok: false, error: 'Could not set account assignment: ' + aRes.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(aRes && aRes.data && aRes.data.length)) { return NextResponse.json({ ok: false, error: 'Account ' + pacct + ' not found in plaid_accounts (0 rows updated) — re-sync the connection first.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      // 2) REPAIR: restamp existing bank_transactions for this account to the new silo
      var rRes = await db.from('bank_transactions').update({ wave_business_id: newBiz, updated_by: by }).eq('account_id', pacct).select('id');
      if (rRes && rRes.error) { return NextResponse.json({ ok: false, error: 'Assignment saved but restamping existing transactions failed: ' + rRes.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var restamped = (rRes && rRes.data) ? rRes.data.length : 0;
      // 3) audit
      try { await db.from('bank_data_assignment_audit').insert({ record_type: 'plaid_account', transaction_count: restamped, new_wave_business_id: newBiz, assigned_by: by, notes: 'account-level assignment for plaid_account ' + pacct }); } catch (eAud) {}
      return NextResponse.json({ ok: true, restamped: restamped, plaid_account_id: pacct, wave_business_id: newBiz, api_build_marker: API_BUILD_MARKER });
    }

    // ── assign_connection_silo: connection-level silo assignment + restamp (service-role, schema-safe) ──
    // v55.83-JX — was a browser write that also tried assigned_at/assigned_by (missing columns) and was
    // RLS-exposed. Stamps bank_connections.wave_business_id + restamps its transactions + stamps its
    // still-unassigned accounts to the same silo. Writes ONLY wave_business_id (no audit columns).
    if (action === 'assign_connection_silo') {
      var cid = body.connection_id; var cBiz = body.wave_business_id || null;
      if (!cid) { return NextResponse.json({ ok: false, error: 'connection_id is required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var ccRes = await db.from('bank_connections').update({ wave_business_id: cBiz }).eq('id', cid).select('id');
      if (ccRes && ccRes.error) { return NextResponse.json({ ok: false, error: 'Could not assign the connection: ' + ccRes.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(ccRes && ccRes.data && ccRes.data.length)) { return NextResponse.json({ ok: false, error: 'Connection not found (0 rows).', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      var ctRes = await db.from('bank_transactions').update({ wave_business_id: cBiz, updated_by: by }).eq('connection_id', cid).select('id');
      if (ctRes && ctRes.error) { return NextResponse.json({ ok: false, error: 'Connection assigned but restamping transactions failed: ' + ctRes.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      // stamp this connection's UNASSIGNED accounts to the same silo (preserve deliberate per-account picks)
      try { await db.from('plaid_accounts').update({ wave_business_id: cBiz }).eq('connection_id', cid).is('wave_business_id', null); } catch (ePa) {}
      return NextResponse.json({ ok: true, restamped: (ctRes && ctRes.data) ? ctRes.data.length : 0, connection_id: cid, wave_business_id: cBiz, api_build_marker: API_BUILD_MARKER });
    }

    if (action === 'unlink_account_company' || action === 'unlinked_history_visibility') {
      const { connection_id: id, plaid_account_id: accountId, wave_business_id: companyId } = body;
      const changeHistory = action === 'unlinked_history_visibility';
      const rtmHistory = companyId === 'RTM_BOOKS';
      const hideHistory = body.hide_transactions === true;
      if (!id || !accountId || !companyId || (changeHistory && (!rtmHistory || typeof body.hide_transactions !== 'boolean')) ||
          (hideHistory && !rtmHistory)) {
        return NextResponse.json({ ok: false, error: 'Choose a bank account and company.' }, { status: 400 });
      }
      const accountFields = 'plaid_account_id, wave_business_id, excluded_wave_business_id, mask' +
        (rtmHistory ? ', hide_unlinked_transactions' : '');
      const [{ data: account, error: accountError }, { data: connection, error: connectionError }] = await Promise.all([
        db.from('plaid_accounts').select(accountFields)
          .eq('connection_id', id).eq('plaid_account_id', accountId).maybeSingle(),
        db.from('bank_connections').select('id, institution_name, status, wave_business_id').eq('id', id).maybeSingle()
      ]);
      if (accountError || connectionError) throw accountError || connectionError;
      const unlinked = account?.excluded_wave_business_id === companyId;
      if (!account || !connection || (changeHistory ? !unlinked : connection.status === 'archived' ||
          (account.wave_business_id || connection.wave_business_id) !== companyId)) {
        return NextResponse.json({ ok: false, error: 'This account’s association with the selected company changed. Refresh and try again.' }, { status: 409 });
      }
      if (unlinked && (!changeHistory || account.hide_unlinked_transactions === hideHistory)) return NextResponse.json({ ok: true });

      const hasActivity = (!changeHistory || hideHistory) && await bankLinkHasAccountingActivity(db, connection.id, [account.plaid_account_id], companyId);
      const confirmation = JSON.stringify([action, connection.id, accountId, companyId, hideHistory, hasActivity]);
      if (body.confirmation !== confirmation) {
        return NextResponse.json({
          ok: false, confirmation, companies: [companyId], has_activity: hasActivity, activity_check_limited: payZD.canSeeLines !== true,
          institution_name: connection.institution_name, mask: account.mask
        }, { status: 409 });
      }

      const patch = changeHistory ? { hide_unlinked_transactions: hideHistory } : { excluded_wave_business_id: companyId };
      if (rtmHistory) patch.hide_unlinked_transactions = hideHistory;
      let update = db.from('plaid_accounts').update(patch)
        .eq('connection_id', id).eq('plaid_account_id', accountId);
      update = account.wave_business_id == null ? update.is('wave_business_id', null) : update.eq('wave_business_id', account.wave_business_id);
      if (changeHistory) update = update.eq('excluded_wave_business_id', companyId).eq('hide_unlinked_transactions', account.hide_unlinked_transactions);
      const { data: removed, error: removeError } = await update.select('plaid_account_id');
      if (removeError) throw removeError;
      if (!removed.length) return NextResponse.json({ ok: false, error: 'The account assignment changed. Refresh and try again.' }, { status: 409 });
      await audit(db, by, changeHistory ? 'bank_account_history_visibility' : 'bank_account_unlinked', 'plaid_account', accountId, {
        connection_id: id, wave_business_id: companyId, had_accounting_activity: hasActivity, transactions_hidden: hideHistory
      });
      return NextResponse.json({ ok: true });
    }

    // Remove the live feed while preserving the transaction foreign keys.
    if (action === 'archive_connection') {
      const id = body.connection_id;
      if (!id) return NextResponse.json({ ok: false, error: 'connection_id is required.' }, { status: 400 });
      const { data: connection, error: connectionError } = await db.from('bank_connections')
        .select('id, institution_name, status, wave_business_id').eq('id', id).maybeSingle();
      if (connectionError) throw connectionError;
      if (!connection) return NextResponse.json({ ok: false, error: 'Bank link not found.' }, { status: 404 });
      if (connection.status === 'archived') return NextResponse.json({ ok: true, connection_id: id });

      const { data: accounts, error: accountError } = await db.from('plaid_accounts')
        .select('plaid_account_id, wave_business_id').eq('connection_id', id).order('plaid_account_id');
      if (accountError) throw accountError;
      const accountScopes = accounts.map(a => [a.plaid_account_id, a.wave_business_id || connection.wave_business_id || null]);
      const companies = [...new Set(accountScopes.length ? accountScopes.map(([, company]) => company) : [connection.wave_business_id || null])];
      if (companies.length > 1) {
        return NextResponse.json({ ok: false, error: 'This link serves multiple companies. Remove individual accounts from the company you want to clean up.' }, { status: 409 });
      }
      const hasActivity = await bankLinkHasAccountingActivity(db, connection.id, accountScopes.map(([accountId]) => accountId));
      const confirmation = JSON.stringify([id, connection.status, connection.wave_business_id, accountScopes, hasActivity]);
      if (body.confirmation !== confirmation) {
        return NextResponse.json({
          ok: false, confirmation, companies, has_activity: hasActivity, activity_check_limited: payZD.canSeeLines !== true,
          institution_name: connection.institution_name
        }, { status: 409 });
      }

      let update = db.from('bank_connections').update({ status: 'archived' }).eq('id', id);
      update = connection.status == null ? update.is('status', null) : update.eq('status', connection.status);
      update = connection.wave_business_id == null ? update.is('wave_business_id', null) : update.eq('wave_business_id', connection.wave_business_id);
      const { data: removed, error: removeError } = await update.select('id');
      if (removeError) throw removeError;
      if (!removed.length) return NextResponse.json({ ok: false, error: 'The bank link changed. Review it again before deleting.' }, { status: 409 });
      await audit(db, by, 'bank_link_deleted', 'bank_connection', id, { companies, had_accounting_activity: hasActivity });
      return NextResponse.json({ ok: true, connection_id: id });
    }

    return NextResponse.json({ ok: false, error: 'Unknown action: ' + action, api_build_marker: API_BUILD_MARKER }, { status: 400 });
  } catch (e) {
    if (e instanceof BankVisibilityError) return bankVisibilityErrorResponse(e);
    return NextResponse.json({ ok: false, error: (e && e.message) || String(e), api_build_marker: API_BUILD_MARKER }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, api_build_marker: API_BUILD_MARKER, route: API_ROUTE, account_company_unlink: true, unlinked_history_visibility: true });
}
