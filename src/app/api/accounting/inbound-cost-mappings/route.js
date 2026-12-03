import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { acctAccess } from '../../../../lib/accounting-access';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { receiptsFeedConfig } from '../../../../lib/weight-check-feed-server';
import { readInboundMappingRequest, listInboundCostMappings, saveInboundCostMapping } from '../../../../lib/profitability-inbound-mappings-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 120;
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const VIEW = ['pnl.view', 'pnl.view_margin', 'pnl.view_revenue', 'accounting.view_totals', 'bills.weight_check.view'];

export async function POST(request) {
  try {
    const body = await readInboundMappingRequest(request);
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return reply({ ok: false, error: 'Reporting connection is not configured.' }, 503);
    const caller = await verifiedCaller(request, body, createClient);
    if (caller.error) return reply({ ok: false, error: caller.error }, caller.status || 401);
    const raw = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const ctx = await loadUserPermissions(raw, caller.userId);
    if (ctx.readError) return reply({ ok: false, error: 'Permissions could not be verified.' }, 503);
    if (!acctAccess(ctx.isSuperAdmin, ctx.mp, ctx.role, 'ktc').access || !VIEW.every(key => userHasPermission(ctx, key))
      || !['bills.view', 'bills.manage'].some(key => userHasPermission(ctx, key))) return reply({ ok: false, error: 'Profitability, bill and warehouse-check access are required.' }, 403);
    const canManage = ['pnl.edit_costs', 'bills.manage', 'bills.weight_check.validate'].every(key => userHasPermission(ctx, key));
    if (body.action === 'save' && !canManage) return reply({ ok: false, error: 'Cost editing and bill/warehouse-check management are required.' }, 403);
    const payroll = await payrollBillScope(raw, caller.userId);
    if (payroll.error) return reply({ ok: false, error: 'Payroll scope could not be verified.' }, 503);
    const db = payrollFilteredDb(raw, payroll);
    const window = await windowFloorFor(raw, ctx);
    if (window.error) return reply({ ok: false, error: 'Permitted history could not be verified.' }, 503);
    const feed = receiptsFeedConfig(process.env);
    if (feed.error || !['nextrade-live', 'nextrade-staging'].includes(feed.source)) return reply({ ok: false, error: 'Warehouse source could not be verified.' }, 503);
    if (body.source !== undefined && body.source !== feed.source) return reply({ ok: false, error: 'Warehouse source changed. Refresh before continuing.' }, 409);
    const scope = { source: feed.source, floor: window.floor || null, userId: caller.userId };
    const result = body.action === 'save' ? await saveInboundCostMapping(db, body, scope) : await listInboundCostMappings(db, body, scope);
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 8000000) return reply({ ok: false, error: 'Evidence is too large for this view. No truncated result was returned.' }, 413);
    return reply({ ok: true, ...result, can_manage: canManage, history_floor: scope.floor, payroll_excluded: !payroll.isSuper,
      report_cost_replacement_active: process.env.PNL_INBOUND_RECEIPT_COSTS === 'yes' });
  } catch (error) {
    return reply({ ok: false, error: error.status ? error.message : 'Receipt cost mapping could not be processed.' }, error.status || 503);
  }
}
