// /api/accounting/invoice-settle — Settled invoices (Max, 10 + 11 Dec 2026). The rule is in src/lib/invoice-settled.js.
//   POST { action: 'get', invoice_id }                    → may this person settle? + the note, amount, who and history
//   POST { action: 'settle', invoice_id, amount, note }   → mark settled (balance 0 as per settlement inside the Hub)
//   POST { action: 'undo', invoice_id, note }             → take the mark off again (the history keeps both rows)
//   POST { action: 'bucket' }                             → the Settle bucket card: every invoice settled now, with its amount
// Who is calling comes from the verified sign-in token (a different body.user_id is refused). Only the super admin or a person
// whose "Mark invoices settled 🔒" switch is ON gets anything back beyond { can: false }: the note, the settle amount and who
// settled are never sent to anyone else. Employees see only their history window (by invoice date); the super admin sees all.
// Writes: ONE column on the invoice (settled_at) + one history row (accounting_invoice_settlements, never changed or deleted).
// No money column, no payment, no bank line and nothing in Wave is ever written. SWC-safe: var + string concatenation only.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { audit } from '../../../../lib/audit-server';
import { businessOfInvoice } from '../../../../lib/business-of';
import { egyptAllowedCtx, EGYPT_REFUSED } from '../../../../lib/egypt-access';
import { canSettleInvoices, INVOICE_SETTLE_DENIED, SETTLE_SQL_MISSING, isSettleSqlMissing, settleRefusal, undoRefusal, settleFields,
  UNSETTLE_FIELDS, cleanSettleNote, currentSettlements, settleBucket, isInvoiceSettled } from '../../../../lib/invoice-settled';

export const dynamic = 'force-dynamic';

var API_BUILD_MARKER = 'v55.83-invoice-settled';
var HIST = 'accounting_invoice_settlements';
var INV_COLS = 'id, invoice_number, invoice_date, accounting_customer_id, total_amount, wave_imported_paid, record_status, approval_status, wave_status, currency, wave_business_id, wave_invoice_id, source, settled_at';
var PAGE = 1000; var MAX_ROWS = 60000;
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }); }
function fail(msg, st, extra) { return NextResponse.json(Object.assign({ ok: false, error: msg, api_build_marker: API_BUILD_MARKER }, extra || {}), { status: st || 400 }); }
function okJson(o) { return NextResponse.json(Object.assign({ ok: true, api_build_marker: API_BUILD_MARKER }, o)); }
function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }
function isVoidPay(p) {
  if (!p || p.voided === true) { return true; }
  var st = String(p.sync_status || '').toLowerCase();
  return st === 'void' || st === 'voided' || st === 'cancelled' || st === 'reversed' || st === 'deleted';
}
async function fetchAll(buildQ) {
  var out = []; var from = 0;
  while (out.length < MAX_ROWS) {
    var res = await buildQ().range(from, from + PAGE - 1);
    if (res.error) { throw res.error; }
    var rows = res.data || [];
    for (var i = 0; i < rows.length; i++) { out.push(rows[i]); }
    if (rows.length < PAGE) { break; }
    from += PAGE;
  }
  return out;
}
// the balance the Hub works out: total - (Wave imported paid + the non-void Hub payment rows)
async function balanceOf(db, inv) {
  var p = await db.from('accounting_invoice_payments').select('amount, voided, sync_status').eq('accounting_invoice_id', inv.id);
  if (p.error) { throw p.error; }
  var paid = Number(inv.wave_imported_paid) || 0;
  (p.data || []).forEach(function (x) { if (!isVoidPay(x)) { paid += Number(x.amount) || 0; } });
  return r2((Number(inv.total_amount) || 0) - paid);
}
// Max 11 Dec 2026 (board rule 8): the USA and Egypt businesses are two systems, never one list or one total. The business of an
// invoice is the Hub's one rule (businessOfInvoice); the customer's tag decides only an invoice with no business of its own.
async function tagsOf(db, custIds) {
  var out = {}; var ids = Object.keys(custIds || {});
  for (var c = 0; c < ids.length; c += 200) {
    var cr = await db.from('accounting_customers').select('id, company_name, contact_name, business_tag').in('id', ids.slice(c, c + 200));
    if (cr.error) { throw cr.error; }
    (cr.data || []).forEach(function (x) { out[x.id] = x; });
  }
  return out;
}
function tagMap(custs) { var t = {}; Object.keys(custs).forEach(function (k) { t[k] = custs[k].business_tag || null; }); return t; }
function outsideWindow(floor, inv) { return !!(floor && inv && String(inv.invoice_date || '') < floor); }
function shapeHist(h) { return { action: h.action, note: h.note, amount: h.amount === null || h.amount === undefined ? null : r2(h.amount), balance_at_time: h.balance_at_time === null || h.balance_at_time === undefined ? null : r2(h.balance_at_time), actor_name: h.actor_name || '', created_at: h.created_at }; }
// After a failed history write the answer must be TRUE (Codex 11 Dec 05:40): read back what is really saved before saying anything.
// null = could not read.
async function historyNow(db, id) {
  try { var r = await db.from(HIST).select('id, invoice_id, action, note, amount, balance_at_time, actor_name, created_at').eq('invoice_id', id).order('created_at', { ascending: true }); return r.error ? null : (r.data || []); } catch (e) { return null; }
}
async function markNow(db, id) {
  try { var r = await db.from('accounting_invoices').select('id, settled_at').eq('id', id).maybeSingle(); if (r.error || !r.data) { return { known: false }; } return { known: true, settled_at: r.data.settled_at || null }; } catch (e) { return { known: false }; }
}
// the history row of THIS request is there after all (the error was only in the answer): a new row, same action, same note
function rowLanded(before, after, action, note) {
  if (!after) { return false; }
  var had = {}; (before || []).forEach(function (h) { had[h.id] = true; });
  return after.some(function (h) { return !had[h.id] && h.action === action && h.note === note; });
}
var RECHECK_FAILED = ' NOT CONFIRMED: the server could not check the invoice again. Close it, open it again and look for the SETTLED line before trying again.';
async function personName(db, userId) {
  try { var u = await db.from('users').select('name, email').eq('id', userId).maybeSingle(); if (u.data) { return String(u.data.name || u.data.email || '').trim(); } } catch (e) { /* a name is only a label */ }
  return '';
}

export async function POST(req) {
  var body = null;
  try { body = await req.json(); } catch (eB) { return fail('The request could not be read.'); }
  var who = await verifiedCaller(req, body || {}, createClient);
  if (who.error) { return fail(who.error, who.status || 401); }
  var userId = who.userId;
  var db = admin();
  var action = String((body && body.action) || '');
  if (action !== 'get' && action !== 'settle' && action !== 'undo' && action !== 'bucket') { return fail('Unknown action.'); }
  try {
    var ctx = await loadUserPermissions(db, userId);
    var can = !ctx.readError && canSettleInvoices(ctx.isSuperAdmin, ctx.mp, ctx.deny);
    if (!can) {
      if (action === 'get' || action === 'bucket') { return okJson({ can: false }); } // everyone else sees only "Settled — balance 0 as per settlement"; no card
      return fail(INVOICE_SETTLE_DENIED, 403);
    }
    var vwin = await windowFloorFor(db, ctx); if (vwin.error) { return fail(vwin.error, 503); }
    var floor = vwin.floor || null;

    if (action === 'bucket') {
      // one bucket per business, never both in one list (board rule 8); Egypt only with the Egypt Treasury permission (Max 9 Dec)
      var business = body && body.business === 'EG' ? 'EG' : 'US';
      if (business === 'EG' && !egyptAllowedCtx(ctx)) { return okJson({ can: true, business: 'EG', egypt_refused: true, message: EGYPT_REFUSED, count: 0, by_currency: {}, rows: [] }); }
      var history = await fetchAll(function () { return db.from(HIST).select('id, invoice_id, action, note, amount, balance_at_time, actor_name, created_at').order('created_at', { ascending: true }); });
      var settledInv = await fetchAll(function () { return db.from('accounting_invoices').select('id, invoice_number, release_number, invoice_date, accounting_customer_id, total_amount, currency, wave_business_id, wave_invoice_id, source, settled_at').not('settled_at', 'is', null).order('id', { ascending: true }); });
      var custIds = {}; settledInv.forEach(function (i) { if (i.accounting_customer_id) { custIds[i.accounting_customer_id] = 1; } });
      var custs = await tagsOf(db, custIds); var tags = tagMap(custs);
      var names = {}; Object.keys(custs).forEach(function (k) { names[k] = custs[k].company_name || custs[k].contact_name || ''; });
      var byId = {};
      settledInv.forEach(function (i) { if (!outsideWindow(floor, i) && businessOfInvoice(i, tags) === business) { byId[i.id] = i; } });
      var b = settleBucket(history, byId);
      // inside one business, one total per currency: amounts in different currencies are never added together
      var byCur = {};
      var rows = b.rows.map(function (h) {
        var i = byId[h.invoice_id] || {};
        var cur = i.currency || 'USD';
        if (!byCur[cur]) { byCur[cur] = { count: 0, total: 0 }; }
        byCur[cur].count += 1; byCur[cur].total = r2(byCur[cur].total + (Number(h.amount) || 0));
        return { invoice_id: h.invoice_id, invoice_number: i.invoice_number || '', release_number: i.release_number || '', invoice_date: i.invoice_date || '', customer: names[i.accounting_customer_id] || '',
          currency: cur, invoice_total: r2(i.total_amount), amount: r2(h.amount), balance_at_time: r2(h.balance_at_time), note: h.note || '', actor_name: h.actor_name || '', settled_on: String(h.created_at || '').substring(0, 10) };
      });
      rows.sort(function (x, y) { return x.settled_on < y.settled_on ? 1 : x.settled_on > y.settled_on ? -1 : 0; });
      return okJson({ business: business, count: rows.length, by_currency: byCur, rows: rows, window_floor: floor });
    }

    var id = String((body && body.invoice_id) || '');
    if (!UUID.test(id)) { return fail('Which invoice?'); }
    var ir = await db.from('accounting_invoices').select(INV_COLS).eq('id', id).maybeSingle();
    if (ir.error) {
      if (isSettleSqlMissing(ir.error)) { return action === 'get' ? okJson({ can: true, sql_missing: true, message: SETTLE_SQL_MISSING }) : fail(SETTLE_SQL_MISSING, 409, { code: 'sql_missing' }); }
      throw ir.error;
    }
    var inv = ir.data;
    if (!inv) { return fail('This invoice is not there any more — refresh the list.', 404, { code: 'not_found' }); }
    // an Egypt invoice: only the super admin or the Egypt Treasury permission (Max 9 Dec) sees its settlement or changes it
    var oneCust = {}; if (inv.accounting_customer_id) { oneCust[inv.accounting_customer_id] = 1; }
    if (businessOfInvoice(inv, tagMap(await tagsOf(db, oneCust))) === 'EG' && !egyptAllowedCtx(ctx)) {
      if (action === 'get') { return okJson({ can: true, egypt_refused: true, message: EGYPT_REFUSED }); }
      return fail(EGYPT_REFUSED, 403, { code: 'egypt' });
    }
    if (outsideWindow(floor, inv)) {
      if (action === 'get') { return okJson({ can: true, outside_window: true }); }
      return fail('This invoice is outside your history window — ask the super admin.', 403, { code: 'window' });
    }
    var hr = await db.from(HIST).select('id, invoice_id, action, note, amount, balance_at_time, actor_name, created_at').eq('invoice_id', id).order('created_at', { ascending: true });
    if (hr.error) {
      if (isSettleSqlMissing(hr.error)) { return action === 'get' ? okJson({ can: true, sql_missing: true, message: SETTLE_SQL_MISSING }) : fail(SETTLE_SQL_MISSING, 409, { code: 'sql_missing' }); }
      throw hr.error;
    }
    var hist = hr.data || [];
    var standing = currentSettlements(hist)[0] || null;
    var balance = await balanceOf(db, inv);

    if (action === 'get') {
      return okJson({ can: true, balance: balance, settled: isInvoiceSettled(inv) ? { settled_at: inv.settled_at, detail: standing ? shapeHist(standing) : null } : null, history: hist.map(shapeHist) });
    }

    var note = cleanSettleNote(body.note);
    var whoName = await personName(db, userId);
    var nowIso = new Date().toISOString();

    if (action === 'settle') {
      var ref = settleRefusal(inv, balance, note, body.amount);
      if (!ref.ok) { return fail(ref.msg, 409, { code: ref.code }); }
      // only an invoice that is not settled yet: two people pressing at once → one wins, the other is told
      var up = await db.from('accounting_invoices').update(settleFields(nowIso)).eq('id', id).is('settled_at', null).select('id');
      if (up.error) { if (isSettleSqlMissing(up.error)) { return fail(SETTLE_SQL_MISSING, 409, { code: 'sql_missing' }); } throw up.error; }
      if (!up.data || up.data.length !== 1) { return fail('This invoice is already marked settled — refresh the list.', 409, { code: 'already' }); }
      var ins = await db.from(HIST).insert({ invoice_id: id, action: 'settle', note: note, amount: ref.amount, balance_at_time: balance, actor_id: userId, actor_name: whoName || null });
      if (ins.error) {
        var sqlGone = isSettleSqlMissing(ins.error);
        var why = sqlGone ? SETTLE_SQL_MISSING : 'Not saved (' + ins.error.message + ').';
        if (!sqlGone && rowLanded(hist, await historyNow(db, id), 'settle', note)) {
          await audit(db, userId, 'invoice_settled', 'accounting_invoices', id, { invoice_number: inv.invoice_number || null });
          return okJson({ action: 'settle', settled_at: nowIso, recovered: true });
        }
        // put it back: no mark without its history — then read the invoice again and say what is TRUE now
        await db.from('accounting_invoices').update(UNSETTLE_FIELDS).eq('id', id).eq('settled_at', nowIso).select('id');
        var m = await markNow(db, id);
        if (m.known && !m.settled_at) { return fail(why + ' The invoice is NOT marked settled (checked again just now). You can try again.', sqlGone ? 409 : 500, { code: sqlGone ? 'sql_missing' : 'not_saved', settled_at: null }); }
        if (m.known) { return fail(why + ' NOT CONFIRMED: the invoice still shows SETTLED, but its note and amount were not saved. Open it again, press Undo with a reason, then settle it again — or ask the super admin.', 500, { code: 'unconfirmed', settled_at: m.settled_at }); }
        return fail(why + RECHECK_FAILED, 500, { code: 'unconfirmed' });
      }
      // the audit line names the invoice only: the amount and the note stay with the super admin and the switch holders
      await audit(db, userId, 'invoice_settled', 'accounting_invoices', id, { invoice_number: inv.invoice_number || null });
      return okJson({ action: 'settle', settled_at: nowIso });
    }

    // undo
    var ur = undoRefusal(inv, note);
    if (!ur.ok) { return fail(ur.msg, 409, { code: ur.code }); }
    var was = inv.settled_at;
    var down = await db.from('accounting_invoices').update(UNSETTLE_FIELDS).eq('id', id).not('settled_at', 'is', null).select('id');
    if (down.error) { throw down.error; }
    if (!down.data || down.data.length !== 1) { return fail('This invoice is not marked settled — refresh the list.', 409, { code: 'not_settled' }); }
    var ins2 = await db.from(HIST).insert({ invoice_id: id, action: 'undo', note: note, amount: standing ? r2(standing.amount) : 0, balance_at_time: balance, actor_id: userId, actor_name: whoName || null });
    if (ins2.error) {
      var why2 = 'Not saved (' + ins2.error.message + ').';
      if (rowLanded(hist, await historyNow(db, id), 'undo', note)) {
        await audit(db, userId, 'invoice_settle_undone', 'accounting_invoices', id, { invoice_number: inv.invoice_number || null });
        return okJson({ action: 'undo', recovered: true });
      }
      // put the mark back (only if nobody settled it again meanwhile) — then read the invoice again and say what is TRUE now
      await db.from('accounting_invoices').update(settleFields(was)).eq('id', id).is('settled_at', null).select('id');
      var m2 = await markNow(db, id);
      if (m2.known && m2.settled_at) { return fail(why2 + ' The invoice is STILL marked settled (checked again just now). You can try again.', 500, { code: 'not_saved', settled_at: m2.settled_at }); }
      if (m2.known) { return fail(why2 + ' NOT CONFIRMED: the invoice is no longer marked settled, but the reason was not written in its history. Open it again and check; settle it again if it should stay settled, or ask the super admin.', 500, { code: 'unconfirmed', settled_at: null }); }
      return fail(why2 + RECHECK_FAILED, 500, { code: 'unconfirmed' });
    }
    await audit(db, userId, 'invoice_settle_undone', 'accounting_invoices', id, { invoice_number: inv.invoice_number || null });
    return okJson({ action: 'undo' });
  } catch (e) {
    if (isSettleSqlMissing(e)) { return fail(SETTLE_SQL_MISSING, 409, { code: 'sql_missing' }); }
    // a settle / undo that broke half-way may or may not have saved: never "nothing was changed" — the box reads the invoice back
    return fail('Something went wrong on the server (' + ((e && e.message) || 'error') + '). Refresh and check before trying again.', 500, (action === 'settle' || action === 'undo') ? { code: 'unconfirmed' } : {});
  }
}
