import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { acctAccess } from '../../../../lib/accounting-access';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { saveNtLineCost } from '../../../../lib/nextrade-line-costs-server';
import { readNextradeCostMappingRequest, listNextradeCostMappings, setNextradeCostMapping, nextradeMappingPeriod, nextradeGroupChange } from '../../../../lib/nextrade-cost-mapping-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 180;
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function POST(request) {
  try {
    const body = await readNextradeCostMappingRequest(request);
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return reply({ ok: false, error: 'The reporting connection is not configured.' }, 503);
    const caller = await verifiedCaller(request, body, createClient);
    if (caller.error) return reply({ ok: false, error: caller.error }, caller.status || 401);
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const ctx = await loadUserPermissions(db, caller.userId);
    if (ctx.readError) return reply({ ok: false, error: 'Mapping permissions could not be verified.' }, 503);
    if (!acctAccess(ctx.isSuperAdmin, ctx.mp, ctx.role, 'ktc').access || !['company.nextrade.view', 'pnl.view', 'pnl.view_margin',
      'pnl.view_revenue', 'accounting.view_totals', 'accounting.view_invoicing'].every(k => userHasPermission(ctx, k))) {
      return reply({ ok: false, error: 'NextTrade View and profitability, revenue, margin, accounting totals and invoicing access are required.' }, 403);
    }
    const canManage = userHasPermission(ctx, 'company.nextrade.manage');
    if (body.action !== 'list' && !canManage) return reply({ ok: false, error: 'NextTrade Manage permission is required.' }, 403);
    const window = await windowFloorFor(db, ctx);
    if (window.error) return reply({ ok: false, error: 'The permitted history window could not be verified. Nothing was shown or changed.' }, 503);
    nextradeMappingPeriod(body, window.floor);
    if (!userHasPermission(ctx, 'accounting.change_dates')) {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      body.from = body.from < '2026-06-01' ? '2026-06-01' : body.from;
      body.to = body.to > today ? today : body.to;
    }
    // NT typed line costs (Claude, Max 4 Dec): a cost typed on one NextTrade invoice line (freight, brokerage, unmapped product).
    if (body.action === 'line_cost') return reply({ ok: true, ...(await saveNtLineCost(db, body, caller.userId, window.floor)), can_manage: canManage, visibility_floor: window.floor });
    // NT own groups (Claude, Max 4 Dec): create / change a NextTrade-only group, its supplier bill names or its estimates.
    if (body.action.startsWith('group_')) return reply({ ok: true, ...(await nextradeGroupChange(db, body, caller.userId, window.floor, caller.userId)), can_manage: canManage, visibility_floor: window.floor });
    const result = body.action === 'set' ? await setNextradeCostMapping(db, body, caller.userId, window.floor)
      : await listNextradeCostMappings(db, body, window.floor, { userId: caller.userId });
    return reply({ ok: true, ...result, can_manage: canManage, visibility_floor: window.floor });
  } catch (error) {
    return reply({ ok: false, error: error.status ? error.message : 'Cost mapping could not be processed. Reload before retrying.' }, error.status || 503);
  }
}
