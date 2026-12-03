import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { acctAccess } from '../../../../lib/accounting-access';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { receiptsFeedConfig } from '../../../../lib/weight-check-feed-server';
import { readInboundMappingRequest } from '../../../../lib/profitability-inbound-mappings-server';
import { inboundOrderIds } from '../../../../lib/profitability-inbound-order-feed';
import { listInboundOrderEvidence, refreshInboundOrderEvidence } from '../../../../lib/profitability-inbound-order-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 120;
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const VIEW = ['pnl.view', 'pnl.view_margin', 'pnl.view_revenue', 'accounting.view_totals', 'bills.weight_check.view'];

export async function POST(request) {
  try {
    const body = await readInboundMappingRequest(request, ['list', 'refresh']);
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return reply({ ok: false, error: 'Reporting connection is not configured.' }, 503);
    const caller = await verifiedCaller(request, body, createClient);
    if (caller.error) return reply({ ok: false, error: caller.error }, caller.status || 401);
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const ctx = await loadUserPermissions(db, caller.userId);
    if (ctx.readError) return reply({ ok: false, error: 'Permissions could not be verified.' }, 503);
    if (!acctAccess(ctx.isSuperAdmin, ctx.mp, ctx.role, 'ktc').access || !VIEW.every(permission => userHasPermission(ctx, permission))
      || !['bills.view', 'bills.manage'].some(permission => userHasPermission(ctx, permission))) return reply({ ok: false, error: 'Profitability and warehouse-check access are required.' }, 403);
    const canRefresh = ['pnl.edit_costs', 'bills.manage', 'bills.weight_check.validate'].every(permission => userHasPermission(ctx, permission));
    if (body.action === 'refresh' && !canRefresh) return reply({ ok: false, error: 'Cost and warehouse-check management are required.' }, 403);
    const window = await windowFloorFor(db, ctx);
    if (window.error) return reply({ ok: false, error: 'Permitted history could not be verified.' }, 503);
    const feed = receiptsFeedConfig(process.env);
    if (feed.error) return reply({ ok: false, error: 'Warehouse source could not be verified.' }, 503);
    if (body.source !== undefined && body.source !== feed.source) return reply({ ok: false, error: 'Warehouse source changed. Reload before continuing.' }, 409);
    const scope = { source: feed.source, floor: window.floor || null, userId: caller.userId };
    // Resolve IDs through the permitted shipping period before any network read.
    // No caller-supplied receipt/order number can bypass history or source scope.
    const listed = await listInboundOrderEvidence(db, body, scope);
    let result = listed;
    if (body.action === 'refresh') {
      let ids;
      try { ids = inboundOrderIds(body.order_ids); } catch (error) { return reply({ ok: false, error: error.message }, 400); }
      const allowed = new Map(listed.orders.filter(row => row.eligible).map(row => [String(row.order_id), row]));
      if (ids.some(id => !allowed.has(id))) return reply({ ok: false, error: 'An order is unavailable or outside the permitted period.' }, 404);
      result = await refreshInboundOrderEvidence(db, process.env, { ...scope, orderIds: ids });
    }
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 8000000) return reply({ ok: false, error: 'Evidence exceeds the safe response size. Narrow the period.' }, 413);
    return reply({ ok: true, ...result, can_refresh: canRefresh, history_floor: scope.floor });
  } catch (error) {
    return reply({ ok: false, error: error.status ? error.message : 'Order evidence could not be verified.' }, error.status || 503);
  }
}
