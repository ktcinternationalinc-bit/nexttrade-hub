// /api/accounting/invoice-write — v55.83-JD.
// CRITICAL: invoice approval (and submit-for-review / reopen) were done DIRECTLY from the browser via
// the Supabase client (dbUpdate). That client runs as the "authenticated" role under RLS. This app
// authenticates by EMAIL (users.id != auth.uid()), so any RLS policy keyed to auth.uid() silently
// filters the UPDATE to ZERO rows — the toast says "Invoice approved" but nothing persists, so the
// invoice stays DRAFT and can never be pushed to Wave. This endpoint does the SAME writes with the
// SERVICE-ROLE key (bypasses RLS) + assertPermission + readback + 0-row = explicit error.
// SWC-safe: var + string concat, no template literals/arrows/optional-chaining.
import { verifiedCaller } from '../../../../lib/verified-caller'; // v55.83-WQ — the route acts only for the verified signed-in person
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isScopedUsInvoice, US_INVOICE_EDIT_PERMISSION } from '../../../../lib/business-of';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { invoicePayersReady } from '../../../../lib/invoice-payer-readiness';
import { checkWhoPays, whoPaysTermsProblem, payerFields, PAYER_FIELDS, actualShippingCost } from '../../../../lib/invoice-who-pays';
import { assertPermission, loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { readInvoiceFromBase64 } from '../../../../lib/invoice-extract-server'; // v55.83-PQ
import { SHIPPING_TERMS, basisOfTerms, checkShippingTerms, markupShortfall, markupOverrideNote, releaseKeysOfText, breakdownIsComplete } from '../../../../lib/shipping-terms'; // v55.83-TG (+ XV override)
import { isTransportLine } from '../../../../lib/profitability'; // v55.83-XV — the same shipping-line test the invoice screen and the profit report use
import { audit } from '../../../../lib/audit-server'; // v55.83-TG
import { lookupAmericaReference } from '../../../../lib/america-reference-25';

// v55.83-QO — AI document reads need more than Vercel's default 10s.
export const maxDuration = 60;

var API_BUILD_MARKER = 'v55.83-JD-invoice-write';

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
}

function editError(error, status) { return NextResponse.json({ ok: false, error: error }, { status: status }); }

async function payerCheck(db, terms, answers) {
  var ready = await invoicePayersReady(db);
  if (!ready) return answers ? { error: editError('The shipping cost update is unavailable. Refresh the invoice.', 503) } : {};
  var checked = checkWhoPays(answers);
  if (!checked.ok) return { error: editError(checked.error, 400) };
  var issue = whoPaysTermsProblem(terms, checked);
  if (issue && issue.block) return { error: editError(issue.block, 400) };
  return checked;
}

async function checkUsInvoiceShipping(db, invoice, release, lines, shipping, overrideNote) {
  var terms = await db.from('pl_invoice_terms').select('shipping_terms, shipping_cost_estimate, updated_at')
    .eq('invoice_id', invoice.id).maybeSingle();
  if (terms.error) return { error: editError('Could not check the invoice shipping terms.', 503) };
  var current = terms.data || {};
  if (shipping && shipping.expected_updated_at !== (current.updated_at || null)) {
    return { error: editError('The invoice shipping terms changed. Close and reopen the editor before saving.', 409) };
  }
  var choice = shipping ? shipping.terms : current.shipping_terms;
  var cost = shipping ? shipping.cost : current.shipping_cost_estimate;
  var payers = shipping ? await payerCheck(db, choice, shipping.who_pays) : {};
  if (payers.error) return payers;
  // Legacy invoices can have a shipping charge before their terms are entered.
  if (!choice && !shipping) return { expected: current.updated_at || null };

  var keys = releaseKeysOfText(release);
  var actual = false;
  if ((choice === 'CNF_SEPARATE' || (payers.value && choice === 'CNF_INCLUDED')) && keys.length) {
    var parts = await db.from('pl_release_part_estimates').select('release_key, part, amount').in('release_key', keys);
    if (parts.error || !Array.isArray(parts.data)) return { error: editError('Could not check the shipping cost breakdown.', 503) };
    actual = breakdownIsComplete(parts.data, release);
    if (payers.value && actual) cost = actualShippingCost(cost, parts.data);
  }
  var charges = lines.map(function (line) {
    return { description: line.description, amount: Number((line.quantity * line.unit_price).toFixed(2)) };
  });
  if (payers.value && !actual && choice !== 'EXW') cost = payers.ktcTotal;
  var checked = checkShippingTerms(choice, cost, charges, isTransportLine, { costIsActual: actual });
  if (shipping && !checked.ok) return { error: editError(checked.error, 400) };
  var override = null;
  if (checked.markup) {
    var short = checked.markup;
    var note = markupOverrideNote(overrideNote);
    if (!note.ok) return { error: NextResponse.json({ ok: false, code: 'markup_note_needed', error: short.warning + ' ' + note.error }, { status: 400 }) };
    override = { rule: 'shipping charged must be at least our shipping cost + 7%', overridden: true,
      reason: note.note, shipping_terms: choice, shipping_cost: short.cost, minimum_required: short.need,
      shipping_charged: short.charged, short_by: short.short };
  }
  if (shipping && payers.value) Object.assign(checked.value, payers.value);
  return { expected: current.updated_at || null, value: shipping ? checked.value : null, override: override };
}

// Max 10 Dec 2026 — an invoice may be lowered below what is already paid; the extra becomes an open customer credit
// (sql/v55-83-invoice-below-paid-credit.sql, hub_edit_us_invoice_v2). Money is rounded to cents like the SQL does.
var CREDIT_DONE_STATUSES = ['void', 'voided', 'cancelled', 'reversed', 'deleted'];
function cents(n) { var v = Number(n) || 0; return Math.round(v * 100 + (v >= 0 ? 1e-7 : -1e-7)) / 100; }
// What is paid on the invoice now: Wave-imported paid + non-void Hub payments (the same rule as the SQL). Null if it cannot be read.
async function paidOnInvoice(db, invoiceId) {
  var inv = await db.from('accounting_invoices').select('wave_imported_paid').eq('id', invoiceId).maybeSingle();
  var pays = await db.from('accounting_invoice_payments').select('amount, voided, sync_status').eq('accounting_invoice_id', invoiceId);
  if (inv.error || pays.error) return null;
  var paid = Number(inv.data && inv.data.wave_imported_paid) || 0;
  (pays.data || []).forEach(function (p) {
    if (p.voided === true || CREDIT_DONE_STATUSES.indexOf(String(p.sync_status || '').toLowerCase()) >= 0) return;
    paid += Number(p.amount) || 0;
  });
  return cents(paid);
}
function linesTotal(lines) { return cents(lines.reduce(function (sum, line) { return sum + cents(line.quantity * line.unit_price); }, 0)); }
// The "below paid" answer with the figures the editor shows in its credit box. changed = the paid amount moved while editing.
function belowPaidJson(ctx, paid, total, changed) {
  var mayCredit = userHasPermission(ctx, 'payments.match');
  var extra = cents(paid - total);
  var words = changed
    ? 'What is paid on this invoice changed while you were editing. Now: already paid $' + paid.toFixed(2) + ', new total $' + total.toFixed(2) + ', extra $' + extra.toFixed(2) + '. Check the yellow credit box and press Save again. Nothing was changed.'
    : 'The new total ($' + total.toFixed(2) + ') is below what is already paid ($' + paid.toFixed(2) + '). ' +
      (mayCredit ? 'The extra $' + extra.toFixed(2) + ' can become an open credit for this customer: type the reason in the yellow credit box above Save, then press Save again.'
        : 'Moving the extra $' + extra.toFixed(2) + ' to a customer credit needs the "Payments: Match" access. Ask an admin, or raise the total.');
  return NextResponse.json({ ok: false, code: 'below_paid', paid: paid, total: total, extra: extra, may_credit: mayCredit, error: words }, { status: 409 });
}

async function editUsInvoice(db, by, invoiceId, body) {
  var ctx = await loadUserPermissions(db, by);
  if (!userHasPermission(ctx, US_INVOICE_EDIT_PERMISSION) || !userHasPermission(ctx, 'invoices.view')) {
    return editError('You need U.S. invoice edit access and invoice viewing access.', 403);
  }
  var win = await windowFloorFor(db, ctx);
  if (win.error) return editError(win.error, 503);
  var result = await db.from('accounting_invoices')
    .select('id, wave_business_id, currency, record_status, invoice_date, release_number, approval_status, updated_at')
    .eq('id', invoiceId).maybeSingle();
  if (result.error) return editError('Could not check the invoice.', 503);
  var invoice = result.data;
  if (!isScopedUsInvoice(invoice) || (win.floor && (!invoice.invoice_date || invoice.invoice_date < win.floor))) {
    return editError('This invoice is outside your U.S. invoice edit access.', 403);
  }
  if (!body.expected_updated_at || body.expected_updated_at !== invoice.updated_at) {
    return editError('The invoice changed. Close and reopen the editor before saving.', 409);
  }
  var reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length > 500 || (invoice.approval_status === 'approved' && !reason)) {
    return editError('Enter a reason of up to 500 characters for the approved invoice change.', 400);
  }
  var creditReason = typeof body.credit_reason === 'string' ? body.credit_reason.replace(/\s+/g, ' ').trim() : '';
  var creditExpected = null;
  if (creditReason) {
    if (creditReason.length > 500) return editError('Keep the credit reason to 500 characters or less.', 400);
    creditExpected = Number(body.credit_expected);
    if (!Number.isFinite(creditExpected) || creditExpected <= 0) {
      return editError('The credit amount is missing. Close and reopen the editor before saving.', 400);
    }
    if (!userHasPermission(ctx, 'payments.match')) {
      return editError('Moving the extra to a customer credit needs the "Payments: Match" access. Ask an admin, or raise the total. Nothing was changed.', 403);
    }
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 500) {
    return editError('Enter between 1 and 500 invoice lines.', 400);
  }
  var details = {};
  for (var field of ['accounting_customer_id', 'invoice_number', 'release_number', 'invoice_date']) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
    if (body[field] !== null && (typeof body[field] !== 'string' || body[field].length > 500)) {
      return editError('Enter valid invoice details.', 400);
    }
    details[field] = (body[field] || '').trim() || null;
  }
  if (details.accounting_customer_id && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(details.accounting_customer_id)) {
    return editError('Pick a valid accounting customer.', 400);
  }
  if (details.invoice_date && (!/^\d{4}-\d{2}-\d{2}$/.test(details.invoice_date) ||
      !Number.isFinite(Date.parse(details.invoice_date)) || new Date(details.invoice_date).toISOString().slice(0, 10) !== details.invoice_date)) {
    return editError('Enter a valid invoice date.', 400);
  }
  if ('invoice_date' in details && win.floor && (!details.invoice_date || details.invoice_date < win.floor)) {
    return editError('The invoice date is outside your invoice history access.', 403);
  }
  var current = await db.from('accounting_invoice_items').select('id, description, quantity, unit_price, wave_product_id, wave_product_name, wave_product_source, sort_order')
    .eq('invoice_id', invoiceId);
  if (current.error) return editError('Could not check the existing invoice lines.', 503);
  var original = new Map(current.data.map(function (line) { return [line.id, line]; }));
  var seen = new Set();
  var lines = [];
  var shippingChanged = false;
  for (var item of body.items) {
    if (!item || typeof item.description !== 'string' || item.description.length > 4000 ||
        !['string', 'number'].includes(typeof item.quantity) || !['string', 'number'].includes(typeof item.unit_price)) {
      return editError('Enter a valid description, quantity and price on each line.', 400);
    }
    var line = { id: item.id || null, description: item.description, quantity: Number(item.quantity), unit_price: Number(item.unit_price) };
    var old = original.get(line.id);
    if ((line.id && (!old || seen.has(line.id))) || !Number.isFinite(line.quantity) || !Number.isFinite(line.unit_price)) {
      return editError('Invalid invoice line. Reload the invoice and try again.', 400);
    }
    if ('wave_product_id' in item) {
      if (item.wave_product_id !== null && (typeof item.wave_product_id !== 'string' || item.wave_product_id.length > 500)) {
        return editError('Pick a valid Wave product.', 400);
      }
      line.wave_product_id = item.wave_product_id || null;
    }
    if ((isTransportLine(line.description) || (old && isTransportLine(old.description))) &&
        (!old || line.description !== old.description || line.quantity !== Number(old.quantity) || line.unit_price !== Number(old.unit_price))) {
      shippingChanged = true;
    }
    if (line.id) seen.add(line.id);
    lines.push(line);
  }
  var release = 'release_number' in details ? details.release_number : invoice.release_number;
  if (body.shipping || release !== invoice.release_number || shippingChanged ||
      current.data.some(function (line) { return isTransportLine(line.description) && !seen.has(line.id); })) {
    var shipping = await checkUsInvoiceShipping(db, invoice, release, lines, body.shipping, body.markup_override_note);
    if (shipping.error) return shipping.error;
    details.shipping_expected = shipping.expected;
    if (shipping.value) details.shipping = shipping.value;
    if (shipping.override) details.shipping_override = shipping.override;
  }
  var args = {
    p_invoice: invoiceId, p_actor: by, p_expected: body.expected_updated_at, p_floor: win.floor || null,
    p_due: body.due_date || null, p_notes: body.notes || null, p_terms: body.terms || null,
    p_reason: reason, p_items: lines, p_original: current.data, p_details: details,
  };
  if (creditReason) {
    // The screen sends the extra it showed. If what is paid moved since the list loaded, answer with the fresh figures
    // (nothing written) so the credit box can show them; the database function checks the same again under its locks.
    var paidNow = await paidOnInvoice(db, invoiceId);
    if (paidNow === null) return editError('Could not check what is paid on this invoice. Nothing was changed.', 503);
    var totalNow = linesTotal(lines);
    if (paidNow - totalNow > 0.005 && Math.abs(cents(paidNow - totalNow) - creditExpected) > 0.005) return belowPaidJson(ctx, paidNow, totalNow, true);
    args.p_credit_reason = creditReason; args.p_credit_expected = creditExpected;
  }
  var saved = details.shipping && details.shipping.customer_does_trucking_answered
    ? await db.rpc('hub_edit_us_invoice_shipping_1', args)
    : await db.rpc(creditReason ? 'hub_edit_us_invoice_v2' : 'hub_edit_us_invoice', args);
  if (saved.error) {
    if (saved.error.code === 'P0001' && !creditReason && /below the amount already paid/i.test(saved.error.message || '')) {
      var paidV1 = await paidOnInvoice(db, invoiceId);
      if (paidV1 === null) return NextResponse.json({ ok: false, code: 'below_paid', may_credit: userHasPermission(ctx, 'payments.match'), error: saved.error.message }, { status: 409 });
      return belowPaidJson(ctx, paidV1, linesTotal(lines), false);
    }
    if (saved.error.code === 'P0001') return editError(saved.error.message, 409);
    if (saved.error.code === 'PGRST202' && creditReason) {
      return editError('Moving the extra to a customer credit needs its database update installed first (sql/v55-83-invoice-below-paid-credit.sql). Nothing was changed.', 503);
    }
    if (saved.error.code === '22023') return editError(saved.error.message, 400);
    if (['22003', '22007', '22008', '22P02'].includes(saved.error.code)) return editError('Enter valid invoice dates, quantities and prices.', 400);
    if (saved.error.code === 'PGRST202') return editError('U.S. invoice editing needs its database migration installed.', 503);
    return editError('Could not save invoice changes.', 500);
  }
  var reply = { ok: true, reopened: invoice.approval_status === 'approved' };
  if (creditReason) reply.credit = saved.data || null;
  return NextResponse.json(reply);
}

// v55.83-AHS (Max 14 Dec: "Yes, small fix first") — the shipping terms and the customer-does-trucking / freight switches are
// part of SAVING an invoice. The invoice screen lets a person with "Invoice: Create" OR "Invoice: Edit" save an invoice
// (canCreateInvoice — one permission for create + edit), but these two steps asked the server for "Invoice: Edit" only. So a
// person with Create alone got the invoice saved and its shipping terms refused, every time ("PARTLY SAVED"). Now: Edit as
// before, or Create while the invoice is NOT approved. An approved invoice still needs Edit (or the U.S. invoice edit path,
// which saves shipping inside its own database call). Nothing else about who may do what changes.
async function assertTermsWriter(db, by, req, invoiceId) {
  var ed = await assertPermission(db, by, 'invoices.edit', req);
  if (ed.ok) { return ed; }
  var cr = await assertPermission(db, by, 'invoices.create', req);
  if (!cr.ok) { return ed; }
  var st = await db.from('accounting_invoices').select('id, approval_status').eq('id', invoiceId).maybeSingle();
  if (st.error) { return { ok: false, status: 500, error: 'Could not read the invoice to check who may save its shipping terms: ' + st.error.message }; }
  if (!st.data) { return { ok: false, status: 404, error: 'Invoice not found.' }; }
  if (String(st.data.approval_status || 'draft').trim().toLowerCase() === 'approved') {
    return { ok: false, status: 403, error: 'This invoice is approved. Changing its shipping terms needs the "Invoice: Edit" switch, or reopen the invoice first.' };
  }
  return cr;
}

var ALLOWED_STATUS = { 'draft': 1, 'internal_review': 1, 'approved': 1 };

export async function POST(req) {
  var key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) { return NextResponse.json({ ok: false, error: 'Server key missing (SUPABASE_SERVICE_ROLE_KEY).', api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
  var db = admin();
  try {
    var body = await req.json();
    var whoWQ = await verifiedCaller(req, body, createClient); // v55.83-WQ (Codex 21 Nov, F3): never a user_id from the request
    if (whoWQ.error) { return NextResponse.json({ ok: false, error: whoWQ.error, api_build_marker: API_BUILD_MARKER }, { status: whoWQ.status || 401 }); }
    var by = whoWQ.userId;
    var action = body.action || 'set_approval';
    if (action === 'america_reference') {
      var refRelease = String(body.release_number || '').trim();
      if (!/^\d{3,4}-\d{2,5}$/.test(refRelease)) return editError('Enter one complete order number.',400);
      var refCtx = await loadUserPermissions(db, by);
      if (!userHasPermission(refCtx, 'invoices.view')) return editError('Invoice viewing access is required.',403);
      var refId = body.invoice_id || null;
      if (refId) {
        if (!userHasPermission(refCtx, US_INVOICE_EDIT_PERMISSION) && !userHasPermission(refCtx, 'invoice.create')) return editError('Invoice edit access is required.',403);
        var refWin = await windowFloorFor(db,refCtx);
        var refRow = await db.from('accounting_invoices').select('id,wave_business_id,currency,record_status,invoice_date').eq('id',refId).maybeSingle();
        if (refWin.error || refRow.error || !isScopedUsInvoice(refRow.data) ||
          (refWin.floor && (!refRow.data.invoice_date || refRow.data.invoice_date < refWin.floor))) return editError('Invoice outside your edit access.',403);
      } else if (!userHasPermission(refCtx,'invoice.create')) return editError('Invoice creation access is required.',403);
      try {
        var refResult = await lookupAmericaReference(db,refRelease,refId);
        if (Number(refResult.reference?.warehouse_reference)>=1884) {
          var reserved = await db.from('preload_invoice_drafts_27').select('order_id,status')
            .eq('release_number',refRelease).maybeSingle();
          if (reserved.error) throw Error('Draft check unavailable');
          if (reserved.data && reserved.data.status!=='confirmed') return editError('This release already has a draft. Open it in Invoices → Drafts.',409);
        }
        return NextResponse.json(refResult,{status:refResult.status || 200,headers:{'Cache-Control':'no-store'}});
      } catch (refError) { return editError('Warehouse reference unavailable. Please retry the check.',503); }
    }
    // v55.83-PQ (Max, 05:13): "upload invoices and from invoices it will
    // create the invoice based on data and show on both systems" — the reader
    // PROPOSES a draft (null, never a guess), the human confirms it in the
    // normal editor, and the SAVED invoice flows to Wave + ClickBooks exactly
    // like a hand-entered one. Customer is MATCHED against existing customers,
    // never auto-created.
    if (action === 'extract_invoice') {
      var gX = await assertPermission(db, by, 'invoice.create', req);
      if (!gX.ok) { return NextResponse.json({ ok: false, error: gX.error, api_build_marker: API_BUILD_MARKER }, { status: gX.status || 403 }); }
      var rdI = await readInvoiceFromBase64(String(body.file_base64 || ''), String(body.media_type || ''));
      if (rdI.error) { return NextResponse.json({ ok: false, error: rdI.error, api_build_marker: API_BUILD_MARKER }, { status: rdI.status || 500 }); }
      var candI = [];
      if (rdI.draft && rdI.draft.customer_name) {
        var toks = String(rdI.draft.customer_name).toLowerCase().split(/[^a-z0-9&]+/).filter(function (t9) { return t9.length >= 3; }).slice(0, 3);
        var custAll = await db.from('accounting_customers').select('id, company_name, contact_name, business_tag').limit(3000);
        (custAll.data || []).forEach(function (c9) {
          var nm = ((c9.company_name || '') + ' ' + (c9.contact_name || '')).toLowerCase();
          var hits = 0; toks.forEach(function (t10) { if (nm.indexOf(t10) >= 0) { hits++; } });
          if (hits > 0 && toks.length > 0) { candI.push({ id: c9.id, name: c9.company_name || c9.contact_name || '', score: hits / toks.length }); }
        });
        candI.sort(function (a9, b9) { return b9.score - a9.score; });
        candI = candI.slice(0, 6);
      }
      return NextResponse.json({ ok: true, draft: rdI.draft, problems: rdI.problems, customer_candidates: candI, api_build_marker: API_BUILD_MARKER });
    }

    if (action === 'who_pays_ready') {
      return NextResponse.json({ ok: true, ready: await invoicePayersReady(db) });
    }
    var invoiceId = body.invoice_id || null;
    if (!invoiceId) { return NextResponse.json({ ok: false, error: 'invoice_id is required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }

    if (action === 'edit_us_invoice') return await editUsInvoice(db, by, invoiceId, body);

    // ── set_approval: draft -> internal_review -> approved ──
    if (action === 'set_approval') {
      var status = String(body.status || '').trim().toLowerCase();
      if (!ALLOWED_STATUS[status]) { return NextResponse.json({ ok: false, error: 'Invalid status "' + status + '".', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      // Approving is gated on invoices.approve; submit-for-review / back-to-draft on invoices.edit.
      var permKey = (status === 'approved') ? 'invoices.approve' : 'invoices.edit';
      var gate = await assertPermission(db, by, permKey, req);
      if (!gate.ok) { return NextResponse.json({ ok: false, error: gate.error, api_build_marker: API_BUILD_MARKER }, { status: gate.status }); }

      var patch = { approval_status: status, updated_by: by };
      if (status === 'approved') { patch.approved_by = by; patch.approved_at = new Date().toISOString(); patch.ready_for_wave = true; }
      else { patch.ready_for_wave = false; }

      var res = await db.from('accounting_invoices').update(patch).eq('id', invoiceId).select();
      if (res && res.error) { return NextResponse.json({ ok: false, error: 'Approval write failed: ' + res.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(res && res.data && res.data.length)) { return NextResponse.json({ ok: false, error: 'No invoice row updated (not found, or it was filtered out). Refresh and try again.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      var row = res.data[0];
      if (row.approval_status !== status) { return NextResponse.json({ ok: false, error: 'Saved but did not read back as ' + status + ' (got ' + row.approval_status + ').', api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
      return NextResponse.json({ ok: true, row: row, api_build_marker: API_BUILD_MARKER });
    }

    // ── reopen: approved -> internal_review (Owner/Admin/Accounting Mgr), with audit reason ──
    if (action === 'reopen') {
      var rgate = await assertPermission(db, by, 'invoices.approve', req);
      if (!rgate.ok) { return NextResponse.json({ ok: false, error: rgate.error, api_build_marker: API_BUILD_MARKER }, { status: rgate.status }); }
      var rpatch = { approval_status: 'internal_review', ready_for_wave: false, updated_by: by };
      if (body.wave_touch === true) {
        // v55.83-AHX — a Preload invoice stays in the Hub and never waits for Wave, whatever the request says.
        var rsrc = await db.from('accounting_invoices').select('source').eq('id', invoiceId).maybeSingle();
        if (!(rsrc && rsrc.data && rsrc.data.source === 'hub_preload')) { rpatch.wave_sync_status = 'pending_sync'; }
      }
      var rres = await db.from('accounting_invoices').update(rpatch).eq('id', invoiceId).select();
      if (rres && rres.error) { return NextResponse.json({ ok: false, error: 'Reopen write failed: ' + rres.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(rres && rres.data && rres.data.length)) { return NextResponse.json({ ok: false, error: 'No invoice row updated (not found / filtered).', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      return NextResponse.json({ ok: true, row: rres.data[0], api_build_marker: API_BUILD_MARKER });
    }

    // ── set_line_product: map a Wave product onto ONE invoice line as sync METADATA ONLY (no financial edit).
    // v55.83-MS (Codex QA #1) — lets an approved/pending invoice get a per-line Wave product mapping without
    // reopening it; this NEVER touches description, quantity, unit price, totals, approval, or payment state.
    if (action === 'set_line_product') {
      var lgate = await assertPermission(db, by, 'invoices.edit', req);
      if (!lgate.ok) { return NextResponse.json({ ok: false, error: lgate.error, api_build_marker: API_BUILD_MARKER }, { status: lgate.status }); }
      var itemId = body.item_id || null;
      if (!itemId) { return NextResponse.json({ ok: false, error: 'item_id is required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var lpatch = { wave_product_id: body.wave_product_id || null, wave_product_name: body.wave_product_name || null };
      var lres = await db.from('accounting_invoice_items').update(lpatch).eq('id', itemId).eq('invoice_id', invoiceId).select('id, wave_product_id, wave_product_name');
      if (lres && lres.error) { return NextResponse.json({ ok: false, error: 'Product mapping write failed: ' + lres.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(lres && lres.data && lres.data.length)) { return NextResponse.json({ ok: false, error: 'No invoice line updated (not found, or it belongs to a different invoice).', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      return NextResponse.json({ ok: true, item: lres.data[0], api_build_marker: API_BUILD_MARKER });
    }

    // ── v55.83-TG (Max, Nov 16): the invoice's SHIPPING TERMS — one value per invoice, kept in pl_invoice_terms (the row the
    // profit report reads), with who/when and an audit entry. The invoice itself (amounts, lines, Wave) is not changed.
    if (action === 'get_shipping_terms') {
      var gg = await assertPermission(db, by, 'invoices.view', req);
      if (!gg.ok) { return NextResponse.json({ ok: false, error: gg.error, api_build_marker: API_BUILD_MARKER }, { status: gg.status }); }
      var gt = await db.from('pl_invoice_terms').select('*').eq('invoice_id', invoiceId).maybeSingle();
      if (gt.error) { return NextResponse.json({ ok: false, error: gt.error.message, api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
      var d0 = gt.data || {};
      var payersReady = gt.data ? Object.prototype.hasOwnProperty.call(d0, 'customer_does_trucking_answered') : await invoicePayersReady(db);
      // v55.83-XV — the last written reason for charging below cost + 7% (shown again in the form; read failure = none shown)
      var lastO = null;
      try { var qo = await db.from('hub_audit_log').select('details, at').eq('entity', 'accounting_invoice').eq('entity_id', String(invoiceId)).eq('action', 'shipping_markup_override').order('at', { ascending: false }).limit(1); if (!qo.error && qo.data && qo.data.length) { lastO = qo.data[0]; } } catch (eO) { lastO = null; }
      // v55.83-YU (Codex 24 Nov, P2) — the screen must know this when the invoice is OPENED, not only after someone opens the breakdown box
      var actG = false; var relG = '';
      try {
        var invG = await db.from('accounting_invoices').select('id, release_number').eq('id', invoiceId).maybeSingle();
        relG = invG && invG.data && invG.data.release_number ? String(invG.data.release_number) : '';
        var keysG = releaseKeysOfText(relG);
        if (keysG.length) { var peG = await db.from('pl_release_part_estimates').select('release_key, part, amount').in('release_key', keysG); if (!peG.error) { actG = breakdownIsComplete(peG.data || [], relG); } }
      } catch (eG) { actG = false; }
      return NextResponse.json({ ok: true, who_pays_ready: payersReady, who_pays: payersReady ? payerFields(d0) : null, cost_is_actual: actG, release_number: relG, shipping_terms: d0.shipping_terms || null, shipping_cost_estimate: d0.shipping_cost_estimate === undefined ? null : d0.shipping_cost_estimate, shipping_updated_at: d0.updated_at || null, ready: !gt.data || Object.prototype.hasOwnProperty.call(gt.data, 'shipping_terms'), markup_override_note: lastO && lastO.details && lastO.details.reason ? String(lastO.details.reason) : '', markup_override_at: lastO ? lastO.at : null, api_build_marker: API_BUILD_MARKER });
    }
    // v55.83-SCO (Max 8 Dec: "add something in the invoice that says customers doing their trucking or customers doing their freight ...
    // you'll know that it's automatically 0") — two switches per invoice, in pl_invoice_terms; they apply to every release on the
    // invoice. Before sql/v55-83-SCO-customer-does-shipping.sql is run the columns are missing: ready:false, the switches stay hidden.
    if (action === 'get_customer_does') {
      var gcd = await assertPermission(db, by, 'invoices.view', req);
      if (!gcd.ok) { return NextResponse.json({ ok: false, error: gcd.error, api_build_marker: API_BUILD_MARKER }, { status: gcd.status }); }
      var rcd = await db.from('pl_invoice_terms').select('invoice_id, customer_does_trucking, customer_does_freight').eq('invoice_id', invoiceId).maybeSingle();
      if (rcd.error) { return NextResponse.json({ ok: true, ready: false, api_build_marker: API_BUILD_MARKER }); }
      return NextResponse.json({ ok: true, ready: true, customer_does_trucking: !!(rcd.data && rcd.data.customer_does_trucking === true), customer_does_freight: !!(rcd.data && rcd.data.customer_does_freight === true), api_build_marker: API_BUILD_MARKER });
    }
    if (action === 'set_customer_does') {
      var scd = await assertTermsWriter(db, by, req, invoiceId); // v55.83-AHS — Edit, or Create on an invoice not yet approved
      if (!scd.ok) { return NextResponse.json({ ok: false, error: scd.error, api_build_marker: API_BUILD_MARKER }, { status: scd.status }); }
      var partCD = body.part === 'trucking' || body.part === 'freight' ? body.part : null;
      if (!partCD || typeof body.value !== 'boolean') { return NextResponse.json({ ok: false, error: 'Say which part (trucking or freight) and on or off.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var invCD = await db.from('accounting_invoices').select('id, release_number').eq('id', invoiceId).maybeSingle();
      if (invCD.error || !invCD.data) { return NextResponse.json({ ok: false, error: 'Invoice not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      if (await invoicePayersReady(db)) return editError('Reopen this invoice and save both payers and estimates together.', 409);
      var colCD = 'customer_does_' + partCD;
      var prevCD = await db.from('pl_invoice_terms').select('invoice_id, customer_does_trucking, customer_does_freight').eq('invoice_id', invoiceId).maybeSingle();
      if (prevCD.error) { return NextResponse.json({ ok: false, error: 'The switches are not in the database yet — run sql/v55-83-SCO-customer-does-shipping.sql in Supabase.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var was = !!(prevCD.data && prevCD.data[colCD] === true);
      var rowCD = { invoice_id: invoiceId, updated_by: by, updated_at: new Date().toISOString() }; rowCD[colCD] = body.value;
      var upCD = await db.from('pl_invoice_terms').upsert(rowCD, { onConflict: 'invoice_id' }).select('invoice_id, customer_does_trucking, customer_does_freight');
      if (upCD.error) { return NextResponse.json({ ok: false, error: upCD.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (!(upCD.data && upCD.data.length && upCD.data[0][colCD] === body.value)) { return NextResponse.json({ ok: false, error: 'The switch did not read back — not saved.', api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
      try { await audit(db, by, 'invoice_customer_does_' + partCD + '_' + (body.value ? 'on' : 'off'), 'accounting_invoice', invoiceId, { part: partCD, from: was, to: body.value, releases: invCD.data.release_number || null, meaning: body.value ? 'the customer does their own ' + partCD + ' — our ' + partCD + ' cost is $0 unless a bill comes in' : 'we pay the ' + partCD + ' again' }); } catch (eCD) {}
      return NextResponse.json({ ok: true, saved: upCD.data[0], api_build_marker: API_BUILD_MARKER });
    }
    if (action === 'set_shipping_terms') {
      var sg = await assertTermsWriter(db, by, req, invoiceId); // v55.83-AHS — Edit, or Create on an invoice not yet approved
      if (!sg.ok) { return NextResponse.json({ ok: false, error: sg.error, api_build_marker: API_BUILD_MARKER }, { status: sg.status }); }
      var stt = String(body.shipping_terms || '');
      var answers = await payerCheck(db, stt, body.who_pays);
      if (answers.error) return answers.error;
      if (SHIPPING_TERMS.indexOf(stt) < 0) { return NextResponse.json({ ok: false, error: 'Pick the shipping terms: EXW, CNF in the price, or CNF with a separate shipping line.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var sc = body.shipping_cost_estimate === null || body.shipping_cost_estimate === undefined || body.shipping_cost_estimate === '' ? null : Number(body.shipping_cost_estimate);
      if (sc !== null && (isNaN(sc) || sc < 0)) { return NextResponse.json({ ok: false, error: 'The shipping cost must be a number, zero or more.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      if (stt === 'EXW') { sc = null; } // v55.83-YP (Max, Nov 24): EXW never carries a shipping cost
      if (stt !== 'EXW' && !(sc > 0)) { return NextResponse.json({ ok: false, error: 'CNF needs the shipping cost we expect to pay.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
      var inv0 = await db.from('accounting_invoices').select('id, release_number').eq('id', invoiceId).maybeSingle();
      if (inv0.error || !inv0.data) { return NextResponse.json({ ok: false, error: 'Invoice not found.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }
      // v55.83-XV — cost + 7%: the server reads the SAVED lines itself. Below the minimum → refused unless a written reason came with
      // the request; the reason is written to the audit trail FIRST, and if that write fails nothing is saved.
      var liS = await db.from('accounting_invoice_items').select('description, quantity, unit_price, line_total').eq('invoice_id', invoiceId);
      if (liS.error) { return NextResponse.json({ ok: false, error: 'Could not read the invoice lines to check the shipping charge, so the shipping terms were not saved: ' + liS.error.message, api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
      var linesS = (liS.data || []).map(function (it) { var ltS = (it.line_total !== null && it.line_total !== undefined && Number(it.line_total) !== 0) ? Number(it.line_total) : (Number(it.quantity) || 0) * (Number(it.unit_price) || 0); return { description: it.description, amount: ltS }; });
      // v55.83-YP (Max, Nov 24) — the cost + 7% check applies only once the ACTUAL costs are typed: the complete breakdown (trucking and
      // freight) for every release on the invoice. The server reads that itself. Until then the cost is a guess and nothing is checked.
      var actualS = false; var keysS = releaseKeysOfText(inv0.data.release_number);
      if ((stt === 'CNF_SEPARATE' || (answers.value && stt === 'CNF_INCLUDED')) && keysS.length) {
        var peS = await db.from('pl_release_part_estimates').select('release_key, part, amount').in('release_key', keysS);
        if (answers.value && (peS.error || !Array.isArray(peS.data))) return editError('Could not verify the shipping cost breakdown.', 503);
        if (!peS.error) { actualS = breakdownIsComplete(peS.data || [], inv0.data.release_number); }
        if (answers.value && actualS) sc = actualShippingCost(sc, peS.data);
      }
      if (answers.value && stt !== 'EXW' && !actualS) sc = answers.ktcTotal;
      var prevS = await db.from('pl_invoice_terms').select('*').eq('invoice_id', invoiceId).maybeSingle();
      if (prevS.error) return editError('Could not read the current shipping terms.', 503);
      if (answers.value && (body.expected_updated_at || null) !== ((prevS.data && prevS.data.updated_at) || null)) {
        return editError('The invoice shipping terms changed. Reopen the invoice to review them.', 409);
      }
      var shortS = markupShortfall(stt, sc, linesS, isTransportLine, { costIsActual: actualS });
      var overrideS = null;
      if (shortS) {
        var noteS = markupOverrideNote(body.markup_override_note);
        if (!noteS.ok) { return NextResponse.json({ ok: false, code: 'markup_note_needed', error: 'The shipping line(s) total $' + shortS.charged.toFixed(2) + ', below our shipping cost + 7% ($' + shortS.need.toFixed(2) + '). ' + noteS.error + ' The shipping terms were not saved.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
        overrideS = { rule: 'shipping charged must be at least our shipping cost + 7%', overridden: true, reason: noteS.note, shipping_terms: stt, shipping_cost: shortS.cost, minimum_required: shortS.need, shipping_charged: shortS.charged, short_by: shortS.short };
        var auS = await db.from('hub_audit_log').insert({ actor_id: by, action: 'shipping_markup_override', entity: 'accounting_invoice', entity_id: String(invoiceId), details: overrideS });
        if (auS.error) { return NextResponse.json({ ok: false, error: 'The reason could not be written to the audit trail, so the shipping terms were not saved: ' + auS.error.message, api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
      }
      var nowS = new Date().toISOString();
      var rowS = { invoice_id: invoiceId, basis: basisOfTerms(stt), shipping_terms: stt, shipping_cost_estimate: sc, updated_by: by, updated_at: nowS };
      if (stt === 'EXW') { rowS.embedded_transport = null; } // EXW never has shipping inside the price
      var upS;
      if (answers.value) {
        Object.assign(rowS, answers.value);
        var write = prevS.data ? db.from('pl_invoice_terms').update(rowS).eq('invoice_id', invoiceId) : db.from('pl_invoice_terms').insert(rowS);
        if (prevS.data) write = prevS.data.updated_at ? write.eq('updated_at', prevS.data.updated_at) : write.is('updated_at', null);
        upS = await write.select('invoice_id,shipping_terms,shipping_cost_estimate,' + PAYER_FIELDS);
        if ((upS.error && upS.error.code === '23505') || (!upS.error && !(upS.data && upS.data.length))) {
          return editError('The invoice shipping terms changed. Reopen the invoice to review them.', 409);
        }
        if (!upS.error && JSON.stringify(payerFields(upS.data[0])) !== JSON.stringify(payerFields(answers.value))) {
          return editError('Could not verify the saved shipping payers. Reopen the invoice to check.', 500);
        }
      } else {
        upS = await db.from('pl_invoice_terms').upsert(rowS, { onConflict: 'invoice_id' }).select('invoice_id, shipping_terms, shipping_cost_estimate');
      }
      if (upS.error) {
        var msgS = /shipping_terms|shipping_cost_estimate|column/i.test(upS.error.message) ? 'The shipping-terms columns are not in the database yet — run sql/v55-83-TG2-invoice-shipping-terms.sql in Supabase.' : upS.error.message;
        return NextResponse.json({ ok: false, error: msgS, api_build_marker: API_BUILD_MARKER }, { status: 400 });
      }
      if (!(upS.data && upS.data.length && upS.data[0].shipping_terms === stt)) { return NextResponse.json({ ok: false, error: 'Shipping terms did not read back — not saved.', api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
      try { await audit(db, by, 'invoice_shipping_terms_set', 'accounting_invoice', invoiceId, { from: prevS && prevS.data ? { shipping_terms: prevS.data.shipping_terms || null, shipping_cost_estimate: prevS.data.shipping_cost_estimate === undefined ? null : prevS.data.shipping_cost_estimate, basis: prevS.data.basis || null } : null, to: { shipping_terms: stt, shipping_cost_estimate: sc, basis: rowS.basis }, who_pays: answers.value ? { from: payerFields(prevS.data), to: answers.value } : undefined }); } catch (eA) {}
      return NextResponse.json({ ok: true, saved: upS.data[0], who_pays_saved: !!answers.value, markup_override: overrideS ? { short_by: overrideS.short_by, minimum_required: overrideS.minimum_required, shipping_charged: overrideS.shipping_charged } : null, api_build_marker: API_BUILD_MARKER });
    }

    return NextResponse.json({ ok: false, error: 'Unknown action "' + action + '".', api_build_marker: API_BUILD_MARKER }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e && e.message) || String(e), api_build_marker: API_BUILD_MARKER }, { status: 500 });
  }
}

export async function GET() { return NextResponse.json({ ok: true, route: '/api/accounting/invoice-write', marker: API_BUILD_MARKER }); }
