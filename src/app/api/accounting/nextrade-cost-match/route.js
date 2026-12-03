import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { acctAccess } from '../../../../lib/accounting-access';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { readExactCostRequest, listExactCostMatches, saveExactCostMatch, removeExactCostMatch } from '../../../../lib/nextrade-exact-cost-server';

// NT exact cost matching — NexTrade orders: exact cost matching to supplier bill lines.
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 120;
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const VIEW = ['company.nextrade.view', 'pnl.view', 'pnl.view_margin', 'pnl.view_revenue', 'accounting.view_totals', 'accounting.view_invoicing'];

export async function POST(request) {
  try {
    const body = await readExactCostRequest(request);
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return reply({ ok: false, error: 'The reporting connection is not configured.' }, 503);
    const caller = await verifiedCaller(request, body, createClient);
    if (caller.error) return reply({ ok: false, error: caller.error }, caller.status || 401);
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const ctx = await loadUserPermissions(db, caller.userId);
    if (ctx.readError) return reply({ ok: false, error: 'Permissions could not be verified. Nothing was shown or changed.' }, 503);
    if (!acctAccess(ctx.isSuperAdmin, ctx.mp, ctx.role, 'ktc').access || !VIEW.every(k => userHasPermission(ctx, k))) {
      return reply({ ok: false, error: 'NextTrade View and profitability, revenue, margin, accounting totals and invoicing access are required.' }, 403);
    }
    const canManage = userHasPermission(ctx, 'company.nextrade.manage');
    if (body.action !== 'list' && !canManage) return reply({ ok: false, error: 'NextTrade Manage permission is required to match or remove costs.' }, 403);
    const window = await windowFloorFor(db, ctx);
    if (window.error) return reply({ ok: false, error: 'The permitted history window could not be verified. Nothing was shown or changed.' }, 503);
    const payroll = await payrollBillScope(db, caller.userId);
    if (payroll.error) return reply({ ok: false, error: 'Payroll scope could not be verified. Nothing was shown or changed.' }, 503);
    const billDb = payrollFilteredDb(db, payroll);
    if (body.action === 'match') return reply({ ok: true, ...(await saveExactCostMatch(billDb, body, caller.userId, window.floor)) });
    if (body.action === 'remove') return reply({ ok: true, ...(await removeExactCostMatch(billDb, body, caller.userId, window.floor)) });
    const result = await listExactCostMatches(db, body, window.floor, { billDb });
    return reply({ ok: true, ...result, can_manage: canManage, visibility_floor: window.floor });
  } catch (error) {
    return reply({ ok: false, error: error.status ? error.message : 'Cost matching could not be processed. Reload before retrying.' }, error.status || 503);
  }
}
