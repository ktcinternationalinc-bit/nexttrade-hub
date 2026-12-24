import { NextResponse } from 'next/server';
import { createNoStoreClient as createClient } from '../../../../lib/no-store-db';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { isScopedUsInvoice, US_INVOICE_EDIT_PERMISSION, US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { visibleDraft } from '../../../../lib/preload-draft-27';
import { invoiceHistoryEntry } from '../../../../lib/invoice-history';

export const dynamic = 'force-dynamic';
// A GET-only route: without these two and the no-store client Next keeps the first answer (history, sign-in and permission reads).
export const revalidate = 0;
export const fetchCache = 'force-no-store';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const pageSize = 20;
const validNumber = value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
function reply(body, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } });
}
const unavailable = () => reply({ ok: false, error: 'Invoice history is unavailable. Please try again.' }, 503);
const missing = () => reply({ ok: false, error: 'Invoice or draft unavailable.' }, 404);

async function customerNames(db, events) {
  const ids = new Set();
  for (const { details } of events) {
    for (const version of [details?.before, details?.after]) {
      const id = (version?.header || version)?.accounting_customer_id;
      if (typeof id === 'string' && uuid.test(id)) ids.add(id);
    }
  }
  if (!ids.size) return new Map();
  const customers = await db.from('accounting_customers').select('id,company_name')
    .eq('wave_business_id', US_WAVE_BUSINESS_ID).in('id', [...ids]);
  return new Map((customers.data || []).map(row => [row.id, row.company_name]));
}

export async function GET(req) {
  try {
    const who = await verifiedCaller(req, {}, createClient);
    if (who.error || !who.userId) return reply({ ok: false, error: who.error || 'Sign in again.' }, who.status || 401);
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const ctx = await loadUserPermissions(db, who.userId);
    if (!ctx?.role || (ctx.readError && !ctx.isSuperAdmin)) return unavailable();
    const has = key => userHasPermission(ctx, key);
    if (['accountant', 'client', 'customer', 'vendor'].includes(ctx.role) || !has('invoices.view') ||
        !['invoices.create', 'invoices.edit', 'invoices.approve', US_INVOICE_EDIT_PERMISSION, 'audit.view'].some(has)) {
      return reply({ ok: false, error: 'Internal invoice history access is required.' }, 403);
    }
    const q = new URL(req.url).searchParams;
    const invoice = q.get('invoice_id'), order = q.get('order_id'), cursor = q.get('cursor');
    if (q.getAll('invoice_id').length + q.getAll('order_id').length !== 1 ||
        (invoice !== null && !uuid.test(invoice)) || (order !== null && !validNumber(order)) ||
        q.getAll('cursor').length > 1 || (cursor !== null && !validNumber(cursor))) {
      return reply({ ok: false, error: 'Choose one invoice or draft and a valid page.' }, 400);
    }
    const win = await windowFloorFor(db, ctx);
    if (win.error) return unavailable();
    let history = db.from('preload_invoice_history_1').select('id,at,actor_id,actor_name,action,details');
    let scopedEditor = false;
    if (invoice) {
      const result = await db.from('accounting_invoices').select('id,invoice_date,wave_business_id,currency,record_status')
        .eq('id', invoice).maybeSingle();
      if (result.error) return unavailable();
      const row = result.data;
      if (!row || row.wave_business_id !== US_WAVE_BUSINESS_ID || row.currency === 'EGP' ||
          (win.floor && !(row.invoice_date >= win.floor))) return missing();
      scopedEditor = has(US_INVOICE_EDIT_PERMISSION) && row.record_status === 'active' && isScopedUsInvoice(row);
      // Use the actual confirmed link, never a caller-provided order or a reused release number.
      const link = await db.from('preload_invoice_drafts_27').select('order_id')
        .eq('invoice_id', invoice).eq('status', 'confirmed').maybeSingle();
      if (link.error) return unavailable();
      if (link.data && !validNumber(link.data.order_id)) return unavailable();
      history = link.data ? history.or('invoice_id.eq.' + invoice + ',order_id.eq.' + link.data.order_id)
        : history.eq('invoice_id', invoice);
    } else {
      const result = await db.from('preload_invoice_drafts_27').select('order_id,header,created_at,status')
        .eq('order_id', order).maybeSingle();
      if (result.error) return unavailable();
      if (!['draft', 'review'].includes(result.data?.status) || !visibleDraft(result.data, win.floor)) return missing();
      history = history.eq('order_id', order).is('invoice_id', null);
    }
    if (win.floor) history = history.gte('at', win.floor + 'T00:00:00Z');
    if (cursor) history = history.lt('id', cursor);
    const result = await history.order('id', { ascending: false }).limit(pageSize + 1);
    if (result.error || !Array.isArray(result.data)) return unavailable();
    const rows = result.data.slice(0, pageSize);
    // An audit grant allows inspection of which fields changed, not their
    // contents. Free text and reasons can contain quoted prices as well.
    const amountsAllowed = ctx.isSuperAdmin === true || scopedEditor ||
      ['invoices.create', 'invoices.edit', 'invoices.approve'].some(has);
    const names = amountsAllowed ? await customerNames(db, rows) : new Map();
    return reply({ ok: true, events: rows.map(row => invoiceHistoryEntry(row, names, amountsAllowed)),
      nextCursor: result.data.length > pageSize ? String(rows[pageSize - 1].id) : null });
  } catch {
    return unavailable();
  }
}
