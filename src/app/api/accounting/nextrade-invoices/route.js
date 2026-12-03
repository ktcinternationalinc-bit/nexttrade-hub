import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { readNextradeInvoiceRequest, parseNextradeInvoiceRequest, listNextradeInvoices, importNextradeInvoices,
  selectNextradeInvoice, detailNextradeInvoice, reviewNextradeCostUnits, amendNextradeCostUnits, nextradeInvoicePolicy, nextradeInvoicePolicyInfo } from '../../../../lib/nextrade-invoices-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(request) {
  try {
    const body = await readNextradeInvoiceRequest(request);
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return reply({ ok: false, error: 'The reporting connection is not configured.' }, 503);
    const caller = await verifiedCaller(request, body, createClient);
    if (caller.error) return reply({ ok: false, error: caller.error }, caller.status || 401);
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const ctx = await loadUserPermissions(db, caller.userId);
    if (ctx.readError) return reply({ ok: false, error: 'NextTrade permissions could not be verified.' }, 503);
    const canManage = userHasPermission(ctx, 'company.nextrade.manage');
    const unitAction = body.action === 'amend_units' || body.action === 'review_units';
    const manageAction = body.action === 'import' || body.action === 'selection' || unitAction;
    if (unitAction && !ctx.isSuperAdmin) return reply({ ok: false, error: 'A super administrator must review or record the unit confirmation.' }, 403);
    if (!userHasPermission(ctx, 'company.nextrade.view') || manageAction && !canManage) return reply({ ok: false, error: manageAction
      ? 'NextTrade View and Manage permissions are required.' : 'NextTrade View permission is required.' }, 403);
    const window = await windowFloorFor(db, ctx);
    if (window.error) return reply({ ok: false, error: 'The permitted history window could not be verified. Nothing was shown or changed.' }, 503);
    const floor = window.floor;
    if (body.action === 'review_units') return reply({ ok: true, ...await reviewNextradeCostUnits(db, body.amendments, floor) });
    if (body.action === 'amend_units') return reply({ ok: true, ...await amendNextradeCostUnits(db, body.amendments, caller.userId, floor) });
    const policy = { ...nextradeInvoicePolicyInfo(), visibility_floor: floor };
    if (body.action === 'list') return reply({ ok: true, ...await listNextradeInvoices(db, body, floor),
      can_manage: canManage, can_amend_units: ctx.isSuperAdmin === true && canManage, policy });
    if (body.action === 'detail') return reply({ ok: true, ...await detailNextradeInvoice(db, body, floor), can_manage: canManage, policy });
    if (body.action === 'preview') {
      const parsed = parseNextradeInvoiceRequest(body, floor);
      return reply({ ok: true, ...parsed, invoices: parsed.invoices.map(nextradeInvoicePolicy),
        can_import: canManage && parsed.errors.length === 0 && parsed.invoices.length > 0, can_manage: canManage, policy });
    }
    if (body.action === 'import') return reply({ ok: true, ...await importNextradeInvoices(db, body, caller.userId, floor), policy });
    return reply({ ok: true, ...await selectNextradeInvoice(db, body, caller.userId, floor), policy });
  } catch (error) {
    return reply({ ok: false, error: error.status ? error.message : 'NextTrade invoices could not be processed. Reload before retrying.',
      ...(error.errors ? { errors: error.errors, warnings: error.warnings || [] } : {}) }, error.status || 503);
  }
}
