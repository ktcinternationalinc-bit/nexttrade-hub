// /api/reconcile/nexttrade — v55.83-NM (Max Sep 23 2026): reconcile the orders
// scanned out of the USA/Canada warehouses (NextTradeIndustries.com/admin) with
// the Hub's invoices, and report what doesn't match.
//
// "I want to compare it to the invoices and release numbers that we have to
//  make sure that we have invoices for each order that was created. and if not
//  to have a report to show issues that don't match."
//
// TWO ACTIONS:
//   import — upsert pasted order rows keyed on release_number (re-pasting the
//            same page updates, never duplicates). Owner/Admin only.
//   report — read-only reconciliation. For every order, the matcher tries the
//            release number against BOTH invoice systems and SAYS which field
//            matched: sales invoices.order_number, invoices.invoice_number,
//            and accounting invoices.invoice_number (exact normalized, then
//            contains). Field attribution is the point — the first run TELLS
//            us which field the team actually uses, instead of me guessing
//            and silently matching nothing.
//
// HONESTY RULES: a release that matches nothing is listed as an ISSUE, never
// dropped; an invoice that looks like a release (dddd-ddd pattern) with no
// order is listed the other way. NOTE (Max, Sep 23): the Seconds/Thirds/Paper
// columns track only three product categories — zero across them does NOT
// mean nothing shipped, so zero-quantity is deliberately NOT flagged.
//
// FLAGGING (action 'flag'): the missing-invoice list must reach a PERSON,
// not sit in a report — one High-priority ticket per run, assigned to the
// chosen team member, listing every order without an invoice.
//
// SWC-safe: var + string concatenation only.
import { verifiedCaller } from '../../../../lib/verified-caller'; // v55.83-WQ — the route acts only for the verified signed-in person
import { NextResponse } from 'next/server';
import { assertPermission } from '../../../../lib/server-permissions';
import { businessOfInvoice } from '../../../../lib/business-of';
import { isInvoiceSettled, isSettleSqlMissing } from '../../../../lib/invoice-settled'; // Max 10 + 11 Dec 2026 — Settled invoices
import { createClient } from '@supabase/supabase-js';
import { audit } from '../../../../lib/audit-server';
import { revenueScope, REVENUE_REFUSAL } from '../../../../lib/revenue-visibility'; // v55.83-XK
import { reconLines, reconProgress, reconNext } from '../../../../lib/order-recon'; // v55.83-RG

var API_BUILD_MARKER = 'v55.83-NM-nexttrade-reconcile';
var PAGE = 1000; var MAX_ROWS = 20000;

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
}
// Settled invoices (Max 10 + 11 Dec 2026): buildQ(extra) adds ', settled_at' to its column list; before sql/v55-83-invoice-settled.sql
// is run that column is missing and the rows are read exactly as before (nothing settled).
async function fetchAllSettled(buildQ) {
  try { return await fetchAll(function () { return buildQ(', settled_at'); }); }
  catch (eSet) { if (!isSettleSqlMissing(eSet)) { throw eSet; } return fetchAll(function () { return buildQ(''); }); }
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
function norm(x) { return String(x == null ? '' : x).toUpperCase().replace(/\s+/g, '').trim(); }
function r2OB(x) { return Math.round((Number(x) || 0) * 100) / 100; }
function toIso(d) {
  // site format MM-DD-YYYY -> YYYY-MM-DD; tolerate already-ISO and '-'
  var s = String(d || '').trim();
  if (!s || s === '-') { return null; }
  var m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (m) { return m[3] + '-' + m[1] + '-' + m[2]; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { return s; }
  return null;
}

// v55.83-NS — was reading a 'profiles' table; the Hub's identity lives in
// 'users' (see server-permissions.loadUserPermissions). That mismatch rejected
// EVERYONE, super admin included ("Report failed: Owner/Admin only" on Max's
// own account). Same proven lookup as every working route now.
async function requireAdmin(db, userId) {
  if (!userId) { return false; }
  var r = await db.from('users').select('id, role').eq('id', userId).limit(1);
  var p = r && r.data && r.data[0];
  return !!(p && (p.role === 'super_admin' || p.role === 'admin'));
}

// v55.83-NQ — the 6-hour automated check (Vercel cron, CRON_SECRET-guarded).
// Runs the same reconciliation and flags ONLY releases never flagged before
// (flagged_at null): each gap becomes exactly one ticket, ever. Assignee:
// profile matching RECON_ASSIGNEE_EMAIL, else the first super_admin.
export async function GET(req) {
  var db = admin();
  try {
    var authHeader = req.headers.get('authorization') || '';
    if (!process.env.CRON_SECRET || authHeader !== 'Bearer ' + process.env.CRON_SECRET) {
      return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
    var orders = await fetchAll(function () { return db.from('nexttrade_orders').select('release_number, customer_name, warehouse, order_date, container, status, country, qty_seconds, qty_thirds, qty_paper, flagged_at'); });
    if (!orders.length) { return NextResponse.json({ ok: true, checked: 0, note: 'no orders imported yet' }); }
    var sInv = await fetchAll(function () { return db.from('invoices').select('order_number, release_number'); });
    var aInv = await fetchAll(function () { return db.from('accounting_invoices').select('invoice_number, release_number, po_so_number'); });
    var keys = {};
    function nrm2(x) { return String(x == null ? '' : x).toUpperCase().replace(/\s+/g, ''); }
    sInv.forEach(function (v) { if (v.release_number) { keys[nrm2(v.release_number)] = true; } }); // OH: release fields only
    aInv.forEach(function (v) { if (v.release_number) { keys[nrm2(v.release_number)] = true; } if (v.po_so_number) { keys[nrm2(v.po_so_number)] = true; } });
    var allK = Object.keys(keys);
    var newMiss = []; var totalMiss = 0; var oi;
    for (oi = 0; oi < orders.length; oi++) {
      var od = orders[oi];
      var rel2 = nrm2(od.release_number);
      var hit2 = keys[rel2] === true;
      if (!hit2) { totalMiss += 1; if (!od.flagged_at) { newMiss.push(od); } }
    }
    if (!newMiss.length) { return NextResponse.json({ ok: true, checked: orders.length, still_missing_total: totalMiss, newly_flagged: 0 }); }
    // assignee
    var assignee2 = null;
    var wantEmail = process.env.RECON_ASSIGNEE_EMAIL || '';
    if (wantEmail) {
      var pr = await db.from('users').select('id').ilike('email', wantEmail).limit(1);
      if (pr && pr.data && pr.data[0]) { assignee2 = pr.data[0].id; }
    }
    if (!assignee2) {
      var sa = await db.from('users').select('id').eq('role', 'super_admin').limit(1);
      if (sa && sa.data && sa.data[0]) { assignee2 = sa.data[0].id; }
    }
    if (!assignee2) { return NextResponse.json({ ok: false, error: 'no assignee resolvable' }, { status: 500 }); }
    var tnum2 = 'REC-' + new Date().toISOString().substring(0, 10).replace(/-/g, '') + '-A' + Math.floor(Math.random() * 900 + 100);
    var lines2 = []; var lj;
    for (lj = 0; lj < newMiss.length && lj < 120; lj++) {
      var mo2 = newMiss[lj];
      lines2.push('• ' + mo2.release_number + ' — ' + (mo2.customer_name || '?') + ' — ' + (mo2.warehouse || '?') + ' — ordered ' + (mo2.order_date || '?') + (mo2.container && mo2.container !== '0' ? ' — container ' + mo2.container : ''));
    }
    var due2 = new Date(); due2.setDate(due2.getDate() + 3);
    var desc2 = 'AUTOMATED RECONCILIATION (6-hour check, ' + new Date().toISOString().substring(0, 16).replace('T', ' ') + ' UTC)\n'
      + newMiss.length + ' NEW warehouse order(s) have no matching invoice in the Hub (' + totalMiss + ' missing in total including previously flagged).\n\nEach needs an invoice created, or an explanation recorded on this ticket:\n\n'
      + lines2.join('\n') + (newMiss.length > 120 ? '\n…and ' + (newMiss.length - 120) + ' more — Admin > Order Reconciliation.' : '');
    var tk2 = await db.from('tickets').insert({ ticket_number: tnum2, title: '🚨 AUTO: ' + newMiss.length + ' new orders missing invoices', description: desc2, priority: 'high', status: 'New', assigned_to: assignee2, created_by: assignee2, due_date: due2.toISOString().substring(0, 10) }).select('id').single();
    if (!tk2.error) {
      try { await db.from('notifications').insert({ user_id: assignee2, type: 'ticket_assigned', title: 'Auto-reconciliation: ' + newMiss.length + ' new orders missing invoices', body: 'Ticket ' + tnum2 + ' — automated 6-hour check.' }); } catch (eN2) {}
      try {
        var rels2 = newMiss.map(function (x) { return x.release_number; });
        await db.from('nexttrade_orders').update({ flagged_at: new Date().toISOString() }).in('release_number', rels2.slice(0, 500));
      } catch (eF2) {}
    }
    return NextResponse.json({ ok: true, checked: orders.length, still_missing_total: totalMiss, newly_flagged: newMiss.length, ticket_number: tnum2 });
  } catch (e) {
    return NextResponse.json({ error: (e && e.message) || 'cron failed' }, { status: 500 });
  }
}

export async function POST(req) {
  var db = admin();
  try {
    var body = await req.json();
    var action = body.action;
    var whoWQ = await verifiedCaller(req, body, createClient); // v55.83-WQ (Codex 21 Nov, F3): never a user_id from the request
    if (whoWQ.error) { return NextResponse.json({ error: whoWQ.error }, { status: whoWQ.status || 401 }); }
    var userId = whoWQ.userId;
    if (!userId) { return NextResponse.json({ error: 'user_id required' }, { status: 400 }); }
    // v55.83-XK — order reconciliation lists invoice totals, open balances and Egypt sales: never for a researcher; fails closed
    var rsN = await revenueScope(db, userId); if (rsN.error) { return NextResponse.json({ error: rsN.error }, { status: rsN.status }); }
    if (!rsN.canSee) { return NextResponse.json({ error: REVENUE_REFUSAL }, { status: 403 }); }
    // v55.83-OI (Max): entering a release number is quick data entry — ANY team
    // member does it. Only the heavier actions stay Owner/Admin.
    var OPEN_ACTIONS = { set_release: true, list_missing: true };
    // v55.83-RG (Max 15:32): "for order reconciliation needs to keep record of
    // each one completed.. save it and it needs to be manually reconciled and
    // approved."
    var RUN_ACTIONS = { save_run: true, list_runs: true, get_run: true, resolve_line: true, mark_reconciled: true, approve_run: true, send_back: true };
    // v55.83-OK — Open Balances is money data: gated by the SAME grant that
    // governs invoice balances everywhere (AI Reports, checks): Settings →
    // Permissions → "AR: View Invoice Balances". Super admin passes always.
    var obInsight = true; // Max 9 Dec — the Open Balances totals need Managerial accounting insight (the rows stay)
    if (action === 'open_balances') {
      var pr2 = await assertPermission(db, userId, 'ar.view_invoice_balances', req);
      var prIns = await assertPermission(db, userId, 'accounting.managerial_insight', req);
      obInsight = !!(prIns && prIns.ok === true);
      if (!pr2 || pr2.ok !== true) { return NextResponse.json({ error: 'This needs the "AR: View Invoice Balances" permission — grant it in Settings → Module Access.' }, { status: 403 }); }
    } else if (RUN_ACTIONS[action] === true) {
      // v55.83-RG — saved reconciliations: Owner/Admin, or anyone granted
      // "Order Recon: Reconcile & Approve" (recon.signoff).
      var prRun = await assertPermission(db, userId, 'recon.signoff', req);
      if (!prRun || prRun.ok !== true) { return NextResponse.json({ error: 'This needs the "Order Recon: Reconcile & Approve" permission — grant it in Settings → 🏦 Banking & Accounting Access.' }, { status: 403 }); }
    } else if (OPEN_ACTIONS[action] === true) {
      var uRes = await db.from('users').select('id').eq('id', userId || '').limit(1);
      var isUser = !!(uRes && uRes.data && uRes.data[0]);
      if (!isUser) { return NextResponse.json({ error: 'Sign in to the Hub first.' }, { status: 403 }); }
    } else {
      var isAdm = await requireAdmin(db, userId);
      if (!isAdm) { return NextResponse.json({ error: 'Owner/Admin only.' }, { status: 403 }); }
    }

    if (action === 'import') {
      var rows = Array.isArray(body.rows) ? body.rows : [];
      if (!rows.length) { return NextResponse.json({ error: 'No rows to import.' }, { status: 400 }); }
      var clean = []; var seen = {}; var skipped = 0; var i;
      for (i = 0; i < rows.length; i++) {
        var r = rows[i] || {};
        var rel = String(r.release_number || '').trim();
        if (!/^\d{3,4}-\d{2,5}$/.test(rel)) { skipped += 1; continue; }
        if (seen[rel]) { continue; } // duplicate lines in one paste (it happens) — first wins
        seen[rel] = true;
        clean.push({
          release_number: rel,
          customer_name: String(r.customer_name || '').trim() || null,
          warehouse: String(r.warehouse || '').trim() || null,
          container: String(r.container || '').trim() || null,
          order_date: toIso(r.order_date),
          shipped_date: toIso(r.shipped_date),
          arrival_date: toIso(r.arrival_date),
          status: String(r.status || '').trim() || null,
          country: String(r.country || '').trim() || null,
          qty_seconds: Number(r.qty_seconds) || 0,
          qty_thirds: Number(r.qty_thirds) || 0,
          qty_paper: Number(r.qty_paper) || 0,
          imported_by: userId,
          updated_at: new Date().toISOString()
        });
      }
      if (!clean.length) { return NextResponse.json({ error: 'Nothing importable — no valid RELEASE # values found.' }, { status: 400 }); }
      var up = await db.from('nexttrade_orders').upsert(clean, { onConflict: 'release_number' }).select('id');
      if (up.error) { return NextResponse.json({ error: up.error.message }, { status: 400 }); }
      return NextResponse.json({ ok: true, imported: clean.length, duplicates_in_paste: rows.length - clean.length - skipped, skipped_invalid: skipped, api_build_marker: API_BUILD_MARKER });
    }

    async function buildReport(df, dt) {
      var orders = await fetchAll(function () {
        var q = db.from('nexttrade_orders').select('*').order('order_date', { ascending: false });
        if (df) { q = q.gte('order_date', df); }
        if (dt) { q = q.lte('order_date', dt); }
        return q;
      });
      var salesInv = await fetchAll(function () {
        // v55.83-NW — sales invoices have NO invoice_number column (order_number only); selecting it 42703'd the whole report
        return db.from('invoices').select('order_number, release_number, customer_name, customer_name_en, invoice_date, total_amount, outstanding');
      });
      var acctInv = await fetchAllSettled(function (xs) {
        // v55.83-NX — accounting_invoices has payment_status + approval_status, NO 'status' (the NW guess 42703'd the report)
        return db.from('accounting_invoices').select('id, invoice_number, release_number, po_so_number, accounting_customer_id, invoice_date, due_date, total_amount, wave_imported_paid, record_status, wave_status, currency, source, wave_invoice_id, wave_business_id' + xs);
      });
      var custMapR = {}; var custLookupNote = ''; var custTagR = {};
      try {
        // v55.83-OF — accounting_customers has company_name + contact_name, NO 'name'
        // (custName in AccountingInvoicesTab is the proof). The old select 42703'd
        // silently and blanked every customer on the report.
        var custR = await fetchAll(function () { return db.from('accounting_customers').select('id, company_name, contact_name, business_tag'); });
        custR.forEach(function (c) { custMapR[c.id] = c.company_name || c.contact_name || ''; if (c.business_tag) { custTagR[c.id] = c.business_tag; } });
        custLookupNote = custR.length ? ('customer names: ' + custR.length + ' loaded') : 'customer names: accounting_customers came back EMPTY';
      } catch (eCM) { custLookupNote = 'customer names FAILED: ' + ((eCM && eCM.message) || 'unknown'); }
      // v55.83-OV — canonical paid map (non-void Hub payments) so the standing
      // open-balance list can never disagree with the dashboard.
      var payByR = {};
      try {
        var prR = await fetchAll(function () { return db.from('accounting_invoice_payments').select('accounting_invoice_id, amount, voided, sync_status'); });
        prR.forEach(function (pp) { if (pp.voided === true || pp.sync_status === 'void') { return; } payByR[pp.accounting_invoice_id] = (payByR[pp.accounting_invoice_id] || 0) + (Number(pp.amount) || 0); });
      } catch (ePR) {}
      // v55.83-NW/NY (Max): invoices with no payment / open balance stay flagged
      // until paid — a STANDING list, recomputed live every run, SCOPED to the
      // reconciliation period.
      var todayISO = new Date().toISOString().substring(0, 10);
      var unpaid = [];
      acctInv.forEach(function (v) {
        // v55.83-OV — same canon as the dashboard: live only, no Wave drafts,
        // US business only (NextTrade deals are the US side), balance computed
        // from payments — never the stale balance_due column.
        var rsv = v.record_status;
        if (rsv === 'void' || rsv === 'cancelled' || rsv === 'archived' || rsv === 'deleted') { return; }
        if (v.wave_status === 'DRAFT') { return; }
        if (businessOfInvoice(v, custTagR) !== 'US') { return; }
        var paidC = r2OB((Number(v.wave_imported_paid) || 0) + (payByR[v.id] || 0));
        var bal = r2OB((Number(v.total_amount) || 0) - paidC);
        if (bal <= 0.009) { return; }
        if (isInvoiceSettled(v)) { return; } // Settled: balance 0 as per settlement — not an open balance, never overdue
        if (df && v.invoice_date && v.invoice_date < df) { return; }
        if (dt && v.invoice_date && v.invoice_date > dt) { return; }
        var od = 0;
        if (v.due_date && v.due_date < todayISO) { od = Math.round((new Date(todayISO) - new Date(v.due_date)) / 86400000); }
        var custShow = custMapR[v.accounting_customer_id] || '';
        var relShow = v.release_number || v.po_so_number || '';
        unpaid.push({ invoice: v.invoice_number, customer: custShow, release: relShow, invoice_date: v.invoice_date, due_date: v.due_date, total: v.total_amount != null ? Number(v.total_amount) : null, paid: paidC, balance_due: bal, days_overdue: od, overdue: od > 0 });
      });
      unpaid.sort(function (a, b) { return b.balance_due - a.balance_due; });

      // Index Hub invoices by normalized keys, remembering WHICH field.
      var idx = {}; // norm -> [{system, field, ref, row}]
      function put(key, system, field, ref, row) {
        var k = norm(key); if (!k) { return; }
        if (!idx[k]) { idx[k] = []; }
        idx[k].push({ system: system, field: field, ref: ref, customer: row.customer_name || row.customer_name_en || custMapR[row.accounting_customer_id] || '', invoice_date: row.invoice_date || null, total_amount: row.total_amount != null ? Number(row.total_amount) : null });
      }
      // v55.83-NO — release_number first: it is the DEDICATED join key now.
      // v55.83-OH (Max): invoice numbers and release numbers are TWO DIFFERENT
      // THINGS. The report compares NextTrade release_number against the Hub
      // invoices' RELEASE fields ONLY (release_number, and Wave's P.O./S.O.).
      // No matching on invoice/order numbers, no serial heuristics.
      salesInv.forEach(function (v) {
        put(v.release_number, 'sales', 'release_number', v.order_number, v);
      });
      acctInv.forEach(function (v) {
        put(v.release_number, 'accounting', 'release_number', v.invoice_number, v);
        put(v.po_so_number, 'accounting', 'po_so', v.invoice_number, v);
      });

      var normKeys = Object.keys(idx);
      var matched = []; var noInvoice = []; var byField = {};
      orders.forEach(function (o) {
        var rel = norm(o.release_number);
        var hits = idx[rel] || [];
        var totQ = (Number(o.qty_seconds) || 0) + (Number(o.qty_thirds) || 0) + (Number(o.qty_paper) || 0);
        if (hits.length) {
          var f = hits[0].system + '.' + hits[0].field;
          byField[f] = (byField[f] || 0) + 1;
          matched.push({ release_number: o.release_number, customer: o.customer_name, order_date: o.order_date, matched_via: f, invoice_ref: hits[0].ref, invoice_amount: hits[0].total_amount, extra_matches: hits.length - 1 });
        } else {
          noInvoice.push({ release_number: o.release_number, customer: o.customer_name, warehouse: o.warehouse, order_date: o.order_date, status: o.status, country: o.country, qty_total: totQ });
        }
      });

      // Reverse direction: Hub refs that LOOK like release numbers but have no order.
      var orderSet = {}; orders.forEach(function (o) { orderSet[norm(o.release_number)] = true; });
      var invNoOrder = [];
      function looksRelease(x) { return /^\d{3,4}-\d{2,5}$/.test(String(x || '').trim()); }
      salesInv.forEach(function (v) {
        var cand = v.release_number || null;
        var inWin = (!df || !v.invoice_date || v.invoice_date >= df) && (!dt || !v.invoice_date || v.invoice_date <= dt);
        if (inWin && cand && !orderSet[norm(cand)]) { invNoOrder.push({ system: 'sales', ref: cand, customer: v.customer_name || v.customer_name_en, invoice_date: v.invoice_date, total_amount: v.total_amount }); }
      });
      acctInv.forEach(function (v) {
        var cand2 = v.release_number || (looksRelease(v.po_so_number) ? v.po_so_number : null);
        var inWin2 = (!df || !v.invoice_date || v.invoice_date >= df) && (!dt || !v.invoice_date || v.invoice_date <= dt);
        if (inWin2 && cand2 && !orderSet[norm(cand2)]) { invNoOrder.push({ system: 'accounting', ref: cand2, invoice_date: v.invoice_date, total_amount: v.total_amount }); }
      });

      return {
        ok: true,
        summary: {
          orders_in_scope: orders.length,
          matched: matched.length,
          orders_without_invoice: noInvoice.length,
          invoices_without_order: invNoOrder.length,
          invoices_with_open_balance: unpaid.length,
          overdue_open_balance: unpaid.filter(function (u) { return u.overdue; }).length,
          matched_by_field: byField,
          period: { from: df || 'all', to: dt || 'all' }
        },
        orders_without_invoice: noInvoice,
        invoices_without_order: invNoOrder.slice(0, 300),
        invoices_with_open_balance: unpaid.slice(0, 300),
        matched: matched.slice(0, 500),
        source: 'nexttrade_orders ' + orders.length + ' rows vs invoices ' + salesInv.length + ' + accounting ' + acctInv.length + ' rows, matched server-side - ' + custLookupNote,
        api_build_marker: API_BUILD_MARKER
      };
    }

    if (action === 'open_balances') {
      // v55.83-OJ (Max): dedicated Accounting view — who owes what, period-
      // scoped, overdue called out. Same trusted fields as the report.
      // v55.83-OV — ONE CANON with the dashboard: live invoices only (no
      // void/cancelled/archived/deleted, no true Wave drafts), balance computed
      // from total − wave_imported_paid − non-void Hub payments (never the
      // stale balance_due column), split by business (US default, EG option).
      var df2 = body.date_from || null; var dt2 = body.date_to || null;
      var biz2 = body.business === 'EG' ? 'EG' : 'US';
      var inv2 = await fetchAllSettled(function (xs) {
        var q = db.from('accounting_invoices').select('invoice_number, release_number, po_so_number, accounting_customer_id, invoice_date, due_date, total_amount, wave_imported_paid, record_status, wave_status, currency, source, wave_invoice_id, wave_business_id, id' + xs).order('invoice_date', { ascending: false });
        if (df2) { q = q.gte('invoice_date', df2); }
        if (dt2) { q = q.lte('invoice_date', dt2); }
        return q;
      });
      var cm2 = {}; var tag2 = {};
      try {
        var cr2 = await fetchAll(function () { return db.from('accounting_customers').select('id, company_name, contact_name, business_tag'); });
        cr2.forEach(function (c) { cm2[c.id] = c.company_name || c.contact_name || ''; if (c.business_tag) { tag2[c.id] = c.business_tag; } });
      } catch (eC3) {}
      var payBy2 = {};
      try {
        var pr3 = await fetchAll(function () { return db.from('accounting_invoice_payments').select('accounting_invoice_id, amount, voided, sync_status'); });
        pr3.forEach(function (pp) {
          if (pp.voided === true || pp.sync_status === 'void') { return; }
          payBy2[pp.accounting_invoice_id] = (payBy2[pp.accounting_invoice_id] || 0) + (Number(pp.amount) || 0);
        });
      } catch (eP3) {}
      var tISO = new Date().toISOString().substring(0, 10);
      var rows2 = [];
      inv2.forEach(function (v) {
        var rsv = v.record_status;
        if (rsv === 'void' || rsv === 'cancelled' || rsv === 'archived' || rsv === 'deleted') { return; }
        if (v.wave_status === 'DRAFT') { return; }
        if (businessOfInvoice(v, tag2) !== biz2) { return; }
        var paid2 = r2OB((Number(v.wave_imported_paid) || 0) + (payBy2[v.id] || 0));
        var bal2 = r2OB((Number(v.total_amount) || 0) - paid2);
        if (bal2 <= 0.009) { return; }
        if (isInvoiceSettled(v)) { return; } // Settled: balance 0 as per settlement — not an open balance, never overdue
        var od2 = 0;
        if (v.due_date && v.due_date < tISO) { od2 = Math.round((new Date(tISO) - new Date(v.due_date)) / 86400000); }
        rows2.push({ invoice: v.invoice_number, customer: cm2[v.accounting_customer_id] || '', release: v.release_number || v.po_so_number || '', invoice_date: v.invoice_date, due_date: v.due_date, total: v.total_amount != null ? Number(v.total_amount) : null, paid: paid2, balance_due: bal2, days_overdue: od2, overdue: od2 > 0 });
      });
      rows2.sort(function (a, b) { return b.balance_due - a.balance_due; });
      var totOpen = 0; var totOd = 0; var cOd = 0;
      rows2.forEach(function (r) { totOpen += r.balance_due; if (r.overdue) { cOd += 1; totOd += r.balance_due; } });
      return NextResponse.json({ ok: true, rows: rows2.slice(0, 500), totals: { count: rows2.length, total_open: obInsight ? Math.round(totOpen * 100) / 100 : null, overdue_count: cOd, overdue_open: obInsight ? Math.round(totOd * 100) / 100 : null }, insight_restricted: !obInsight, api_build_marker: API_BUILD_MARKER });
    }

    if (action === 'report') {
      var rep = await buildReport(body.date_from || null, body.date_to || null);
      return NextResponse.json(rep);
    }

    // ── v55.83-RG — saved reconciliations: save → resolve every line → reconciled (person 1) → approved (person 2)
    if (RUN_ACTIONS[action] === true) {
      var RSQL = 'Run sql/v55-83-RG-wires-recon.sql in Supabase first (saved reconciliations table).';
      function rErr(e) { var m = (e && e.message) || 'failed'; return NextResponse.json({ error: m.indexOf('order_reconciliations') > -1 ? RSQL : m }, { status: 400 }); }
      async function nameMap(ids) {
        var u = ids.filter(function (x, i) { return x && ids.indexOf(x) === i; }); var m = {};
        if (!u.length) { return m; }
        var ur = await db.from('users').select('id, name, email').in('id', u);
        ((ur && ur.data) || []).forEach(function (x) { m[x.id] = x.name || x.email || 'someone'; });
        return m;
      }
      if (action === 'save_run') {
        var repS = await buildReport(body.date_from || null, body.date_to || null);
        if (!repS || repS.ok !== true) { return NextResponse.json({ error: 'The report could not be built.' }, { status: 500 }); }
        delete repS.api_build_marker;
        var insS = await db.from('order_reconciliations').insert({ period_from: body.date_from || null, period_to: body.date_to || null, created_by: userId, snapshot: repS, lines: {}, status: 'open' }).select('id').single();
        if (insS.error) { return rErr(insS.error); }
        var pS = reconProgress(repS, {});
        await audit(db, userId, 'recon_run_saved', 'order_reconciliation', insS.data.id, { from: body.date_from || null, to: body.date_to || null, lines: pS.total, summary: repS.summary });
        return NextResponse.json({ ok: true, id: insS.data.id, lines: pS.total });
      }
      if (action === 'list_runs') {
        var lr = await db.from('order_reconciliations').select('*').order('created_at', { ascending: false }).limit(60);
        if (lr.error) { return rErr(lr.error); }
        var rowsL = lr.data || []; var idsL = [];
        rowsL.forEach(function (r) { idsL.push(r.created_by, r.reconciled_by, r.approved_by); });
        var nmL = await nameMap(idsL);
        return NextResponse.json({ ok: true, runs: rowsL.map(function (r) {
          var pg = reconProgress(r.snapshot, r.lines);
          return { id: r.id, period_from: r.period_from, period_to: r.period_to, created_at: r.created_at, created_by: nmL[r.created_by] || null, status: r.status,
            reconciled_by: nmL[r.reconciled_by] || null, reconciled_at: r.reconciled_at, approved_by: nmL[r.approved_by] || null, approved_at: r.approved_at,
            summary: (r.snapshot && r.snapshot.summary) || null, progress: pg };
        }) });
      }
      var runId = body.run_id;
      if (!runId) { return NextResponse.json({ error: 'run_id required' }, { status: 400 }); }
      var gr = await db.from('order_reconciliations').select('*').eq('id', runId).maybeSingle();
      if (gr.error) { return rErr(gr.error); }
      var run = gr.data;
      if (!run) { return NextResponse.json({ error: 'Saved reconciliation not found.' }, { status: 404 }); }
      if (action === 'get_run') {
        var resG = run.lines || {}; var idsG = [run.created_by, run.reconciled_by, run.approved_by];
        Object.keys(resG).forEach(function (k) { idsG.push(resG[k] && resG[k].by); });
        var nmG = await nameMap(idsG);
        var linesG = reconLines(run.snapshot).map(function (l) {
          var r0 = resG[l.key] || null;
          return Object.assign({}, l, { resolved: !!(r0 && r0.resolved), note: (r0 && r0.note) || '', by: r0 && r0.by ? (nmG[r0.by] || 'someone') : null, at: (r0 && r0.at) || null });
        });
        return NextResponse.json({ ok: true, run: { id: run.id, period_from: run.period_from, period_to: run.period_to, created_at: run.created_at, created_by: nmG[run.created_by] || null, status: run.status,
          reconciled_by: nmG[run.reconciled_by] || null, reconciled_at: run.reconciled_at, reconciled_note: run.reconciled_note,
          approved_by: nmG[run.approved_by] || null, approved_at: run.approved_at, approved_note: run.approved_note,
          snapshot: run.snapshot, lines: linesG, progress: reconProgress(run.snapshot, run.lines), next: reconNext(run, userId) } });
      }
      var nx = reconNext(run, userId);
      var noteIn = String(body.note || '').trim().substring(0, 1000);
      if (action === 'resolve_line') {
        if (!nx.can_edit) { return NextResponse.json({ error: 'This reconciliation is ' + run.status + ' — its lines are locked.' }, { status: 409 }); }
        var key = String(body.key || '');
        var okKey = reconLines(run.snapshot).some(function (l) { return l.key === key; });
        if (!okKey) { return NextResponse.json({ error: 'That line is not part of this saved reconciliation.' }, { status: 400 }); }
        var want = body.resolved === true;
        if (want && noteIn.length < 3) { return NextResponse.json({ error: 'Write what was done / found (a short note) to resolve the line.' }, { status: 400 }); }
        var newLines = Object.assign({}, run.lines || {});
        newLines[key] = { resolved: want, note: noteIn, by: userId, at: new Date().toISOString() };
        var upR = await db.from('order_reconciliations').update({ lines: newLines, updated_at: new Date().toISOString() }).eq('id', run.id).eq('status', 'open').select('id');
        if (upR.error) { return rErr(upR.error); }
        if (!upR.data || !upR.data.length) { return NextResponse.json({ error: 'Someone changed this reconciliation meanwhile — reload it.' }, { status: 409 }); }
        await audit(db, userId, 'recon_line_resolved', 'order_reconciliation', run.id, { key: key, resolved: want, note: noteIn });
        return NextResponse.json({ ok: true, progress: reconProgress(run.snapshot, newLines) });
      }
      if (action === 'mark_reconciled') {
        if (run.status !== 'open') { return NextResponse.json({ error: 'Already ' + run.status + '.' }, { status: 409 }); }
        if (!nx.can_reconcile) { return NextResponse.json({ error: nx.why || 'Not every line is resolved yet.' }, { status: 409 }); }
        var upM = await db.from('order_reconciliations').update({ status: 'reconciled', reconciled_by: userId, reconciled_at: new Date().toISOString(), reconciled_note: noteIn || null, updated_at: new Date().toISOString() }).eq('id', run.id).eq('status', 'open').select('id');
        if (upM.error) { return rErr(upM.error); }
        if (!upM.data || !upM.data.length) { return NextResponse.json({ error: 'Someone changed this reconciliation meanwhile — reload it.' }, { status: 409 }); }
        await audit(db, userId, 'recon_reconciled', 'order_reconciliation', run.id, { note: noteIn || null });
        return NextResponse.json({ ok: true, status: 'reconciled' });
      }
      if (action === 'approve_run') {
        if (run.status !== 'reconciled') { return NextResponse.json({ error: run.status === 'approved' ? 'Already approved.' : 'Reconcile it first (every line resolved), then a different person approves.' }, { status: 409 }); }
        if (!nx.can_approve) { return NextResponse.json({ error: nx.why || 'A different person must approve.' }, { status: 403 }); }
        var upA = await db.from('order_reconciliations').update({ status: 'approved', approved_by: userId, approved_at: new Date().toISOString(), approved_note: noteIn || null, updated_at: new Date().toISOString() }).eq('id', run.id).eq('status', 'reconciled').select('id');
        if (upA.error) { return rErr(upA.error); }
        if (!upA.data || !upA.data.length) { return NextResponse.json({ error: 'Someone changed this reconciliation meanwhile — reload it.' }, { status: 409 }); }
        await audit(db, userId, 'recon_approved', 'order_reconciliation', run.id, { note: noteIn || null });
        return NextResponse.json({ ok: true, status: 'approved' });
      }
      if (action === 'send_back') {
        // the approver disagrees: back to open, with the reason, for the reconciler to fix
        if (run.status !== 'reconciled') { return NextResponse.json({ error: 'Only a reconciled (not yet approved) run can be sent back.' }, { status: 409 }); }
        if (!nx.can_approve) { return NextResponse.json({ error: nx.why || 'A different person must review it.' }, { status: 403 }); }
        if (noteIn.length < 5) { return NextResponse.json({ error: 'Say why it is sent back.' }, { status: 400 }); }
        var upB = await db.from('order_reconciliations').update({ status: 'open', reconciled_by: null, reconciled_at: null, reconciled_note: null, updated_at: new Date().toISOString() }).eq('id', run.id).eq('status', 'reconciled').select('id');
        if (upB.error) { return rErr(upB.error); }
        await audit(db, userId, 'recon_sent_back', 'order_reconciliation', run.id, { note: noteIn });
        return NextResponse.json({ ok: true, status: 'open' });
      }
    }

    if (action === 'flag') {
      // v55.83-NN — flag the missing-invoice orders TO SOMEONE: one High ticket
      // per run, assigned to the chosen team member. No spam: one run = one
      // ticket carrying the whole list.
      var assignee = body.assignee_id;
      if (!assignee) { return NextResponse.json({ error: 'assignee_id required — pick who this gets flagged to.' }, { status: 400 }); }
      var rep2 = await buildReport(body.date_from || null, body.date_to || null);
      var missing = rep2.orders_without_invoice || [];
      if (!missing.length) { return NextResponse.json({ ok: true, flagged: 0, note: 'Nothing to flag — every order in scope has an invoice.', api_build_marker: API_BUILD_MARKER }); }
      var tnum = 'REC-' + new Date().toISOString().substring(0, 10).replace(/-/g, '') + '-' + Math.floor(Math.random() * 900 + 100);
      var lines = []; var li;
      for (li = 0; li < missing.length && li < 120; li++) {
        var mo = missing[li];
        lines.push('• ' + mo.release_number + ' — ' + (mo.customer || '?') + ' — ' + (mo.warehouse || '?') + ' — ordered ' + (mo.order_date || '?') + (mo.container && mo.container !== '0' ? ' — container ' + mo.container : ''));
      }
      var desc = 'RECONCILIATION FLAG (' + new Date().toISOString().substring(0, 10) + ')\n'
        + missing.length + ' warehouse order(s) from NextTradeIndustries have NO matching invoice in the Hub (checked sales order/invoice numbers and accounting invoice numbers, period ' + (body.date_from || 'all') + ' to ' + (body.date_to || 'all') + ').\n\nEach needs an invoice created, or an explanation recorded on this ticket:\n\n'
        + lines.join('\n')
        + (missing.length > 120 ? '\n…and ' + (missing.length - 120) + ' more — full list in Admin > Order Reconciliation (CSV).' : '');
      var due = new Date(); due.setDate(due.getDate() + 3);
      var tIns = await db.from('tickets').insert({
        ticket_number: tnum,
        title: '🚨 ' + missing.length + ' orders missing invoices — reconciliation ' + new Date().toISOString().substring(0, 10),
        description: desc,
        priority: 'high',
        status: 'New',
        assigned_to: assignee,
        created_by: userId,
        due_date: due.toISOString().substring(0, 10)
      }).select('id, ticket_number').single();
      if (tIns.error) { return NextResponse.json({ error: 'Could not create the ticket: ' + tIns.error.message }, { status: 400 }); }
      try {
        await db.from('notifications').insert({ user_id: assignee, type: 'ticket_assigned', title: 'Reconciliation: ' + missing.length + ' orders missing invoices', body: 'Ticket ' + tnum + ' assigned to you — ' + missing.length + ' warehouse orders have no invoice in the Hub.' });
      } catch (eN) {}
      try {
        var relList = []; var rl;
        for (rl = 0; rl < missing.length; rl++) { relList.push(missing[rl].release_number); }
        await db.from('nexttrade_orders').update({ flagged_at: new Date().toISOString() }).in('release_number', relList.slice(0, 500));
      } catch (eF) {}
      return NextResponse.json({ ok: true, flagged: missing.length, ticket_number: tnum, ticket_id: tIns.data && tIns.data.id, api_build_marker: API_BUILD_MARKER });
    }


    if (action === 'list_missing') {
      // v55.83-NP — the backfill list: invoices with NO release number yet, both
      // systems, newest first, searchable. Feeds the fast-entry screen.
      var srch = String(body.search || '').trim();
      var accRows = await fetchAll(function () {
        var q = db.from('accounting_invoices').select('id, invoice_number, invoice_date, total_amount').is('release_number', null).order('invoice_date', { ascending: false });
        if (srch) { q = q.ilike('invoice_number', '%' + srch + '%'); }
        return q;
      });
      var custMap = {};
      try {
        var cs = await fetchAll(function () { return db.from('accounting_customers').select('id, company_name, contact_name'); });
        cs.forEach(function (c) { custMap[c.id] = c.company_name || c.contact_name || ''; });
      } catch (eC2) {}
      var acc2 = await fetchAll(function () {
        var q = db.from('accounting_invoices').select('id, accounting_customer_id').is('release_number', null);
        return q;
      });
      var custById = {}; acc2.forEach(function (r) { custById[r.id] = custMap[r.accounting_customer_id] || ''; });
      var salRows = await fetchAll(function () {
        var q = db.from('invoices').select('id, order_number, customer_name, invoice_date, total_amount').is('release_number', null).order('invoice_date', { ascending: false });
        if (srch) { q = q.or('order_number.ilike.%' + srch + '%,customer_name.ilike.%' + srch + '%'); }
        return q;
      });
      var out = [];
      accRows.forEach(function (r) { out.push({ system: 'accounting', id: r.id, ref: r.invoice_number || '(no number)', customer: custById[r.id] || '', invoice_date: r.invoice_date, total_amount: r.total_amount }); });
      salRows.forEach(function (r) { out.push({ system: 'sales', id: r.id, ref: r.order_number || '(no number)', customer: r.customer_name || '', invoice_date: r.invoice_date, total_amount: r.total_amount }); });
      out.sort(function (a, b) { return String(b.invoice_date || '').localeCompare(String(a.invoice_date || '')); });
      return NextResponse.json({ ok: true, missing: out.slice(0, 300), total_missing: out.length, api_build_marker: API_BUILD_MARKER });
    }

    if (action === 'set_release') {
      // v55.83-NP — inline save from the fast-entry screen. Empty clears.
      var sys = body.system; var rid = body.id;
      var rn = String(body.release_number || '').trim().replace(/\s+/g, '');
      if (!rid || (sys !== 'accounting' && sys !== 'sales')) { return NextResponse.json({ error: 'system (accounting|sales) and id required.' }, { status: 400 }); }
      // v55.83-OG — Max types the bare serial (his invoice numbers ARE the
      // serials); expand it against the imported orders instead of rejecting.
      if (rn && /^\d{3,5}$/.test(rn)) {
        var serRes = await db.from('nexttrade_orders').select('release_number').ilike('release_number', '%-' + rn);
        var serRows = (serRes && serRes.data) || [];
        var exact = serRows.filter(function (r) { return String(r.release_number || '').split('-')[1] === rn; });
        if (exact.length === 1) { rn = exact[0].release_number; }
        else if (exact.length === 0) { return NextResponse.json({ error: 'No imported order ends with -' + rn + '. Type the full release (like 1002-' + rn + '), or import the orders first.' }, { status: 400 }); }
        else { return NextResponse.json({ error: 'Serial ' + rn + ' is ambiguous: ' + exact.map(function (r) { return r.release_number; }).join(' and ') + '. Type the full one.' }, { status: 400 }); }
      }
      else if (rn && !/^\d{3,4}-\d{2,5}$/.test(rn)) { return NextResponse.json({ error: 'Release format looks wrong — expected like 1002-1193 (or just the serial, like 1193). Not saved.' }, { status: 400 }); }
      var tbl2 = sys === 'accounting' ? 'accounting_invoices' : 'invoices';
      var upd = await db.from(tbl2).update({ release_number: rn || null }).eq('id', rid).select('id');
      if (upd.error) { return NextResponse.json({ error: upd.error.message }, { status: 400 }); }
      if (!upd.data || !upd.data.length) { return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 }); }
      return NextResponse.json({ ok: true, saved: rn || null, api_build_marker: API_BUILD_MARKER });
    }

    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: (e && e.message) || 'reconcile failed', api_build_marker: API_BUILD_MARKER }, { status: 500 });
  }
}
