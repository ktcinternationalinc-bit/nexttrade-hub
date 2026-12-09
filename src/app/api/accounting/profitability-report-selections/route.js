import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { acctAccess } from '../../../../lib/accounting-access';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { readReportSelectionRequest, loadReportSelections, setReportSelection, selectionPeriod } from '../../../../lib/profitability-report-selections-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;
const reply = (data, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function POST(request) {
  try {
    const body = await readReportSelectionRequest(request);
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return reply({ ok: false, error: 'The reporting connection is not configured.' }, 503);
    const who = await verifiedCaller(request, body, createClient);
    if (who.error) return reply({ ok: false, error: who.error }, who.status || 401);
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const ctx = await loadUserPermissions(db, who.userId);
    if (ctx.readError) return reply({ ok: false, error: 'Report permissions could not be verified.' }, 503);
    if (!acctAccess(ctx.isSuperAdmin, ctx.mp, ctx.role, 'ktc').access ||
      !['pnl.view', 'pnl.view_margin', 'pnl.view_revenue', 'accounting.view_totals', 'accounting.view_invoicing', 'accounting.managerial_insight'].every(key => userHasPermission(ctx, key))) { // Max 9 Dec — + Managerial accounting insight
      return reply({ ok: false, error: 'This report requires KTC accounting access, profitability, revenue, margin, financial totals, invoicing access and Managerial accounting insight.' }, 403);
    }
    const canManage = ctx.isSuperAdmin === true;
    if (body.action === 'set' && !canManage) return reply({ ok: false, error: 'Only the super admin can change report-only selections.' }, 403);
    const window = await windowFloorFor(db, ctx);
    if (window.error) return reply({ ok: false, error: 'The permitted history window could not be verified. Nothing was shown or changed.' }, 503);
    if (body.action === 'set') return reply({ ok: true, ...await setReportSelection(db, body, who.userId, window.floor) });
    let { from, to } = selectionPeriod(body);
    if (!userHasPermission(ctx, 'accounting.change_dates')) {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      from = from < '2026-06-01' ? '2026-06-01' : from;
      to = to > today ? today : to;
    }
    const documents = from > to ? [] : await loadReportSelections(db, { from, to, floor: window.floor });
    // This endpoint does not load private/payroll source rows. Staff receive safe
    // document metadata; the report endpoint supplies its visible-key projection.
    const rows = canManage ? documents : documents.map(row => ({ ...row, decisions: { categories: {}, items: {} } }));
    return reply({ ok: true, rows, decisions_redacted: !canManage, can_manage: canManage, visibility_floor: window.floor, from, to });
  } catch (error) {
    return reply({ ok: false, error: error.status ? error.message : 'Report selections could not be processed. Reload before retrying.' }, error.status || 503);
  }
}
