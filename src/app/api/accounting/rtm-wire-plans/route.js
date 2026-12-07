// RTM Wires — a wire set up BEFORE the bank line (Max, 6 Dec 2026). Actions:
//   list    — the RTM wires (waiting first); waiting wires whose bank line has arrived are linked first, by themselves
//   setup   — the bills and KTC funding transfers a new wire can use
//   create  — save a new wire: exact bills, the amount for each, funding, RTM's fee, wire date, note
//   link    — a person picks the bank line for a waiting wire (one click)
//   cancel  — a wire nobody wants (kept on file, never deleted)
// Same permissions as the bank-line way: view = Accounting + totals + RTM view + Bills view; change = RTM Manage + Advances
// Manage + Bills Manage.
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { privateScope, isPrivateRow } from '../../../../lib/private-accounts-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { audit } from '../../../../lib/audit-server';
import { loadWaitingPlans, loadRtmSetup, checkNewPlan, linkPlanToLine, autoLinkRtmWirePlans, listRtmWirePlans, isMissingTable, PLAN_COLS } from '../../../../lib/rtm-wire-plan-server';

export const maxDuration = 60;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fail = (error, status = 400, extra) => Response.json({ ok: false, error, ...(extra || {}) }, { status });
const SQL_MISSING = 'The RTM wire table is not installed yet (sql/rtm-wire-plans.sql). Nothing was changed.';

export async function POST(req) {
  try {
    const body = await req.json();
    if (!['list', 'setup', 'create', 'link', 'cancel'].includes(body.action)) return fail('Unknown action.');
    const who = await verifiedCaller(req, body, createClient);
    if (who.error) return fail(who.error, who.status || 401);
    const raw = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const permissions = await loadUserPermissions(raw, who.userId);
    if (permissions.readError) return fail('Permissions could not be read. Nothing was shown or changed.', 503);
    const allowed = key => userHasPermission(permissions, key);
    // v55.83-AEH (Max 7 Dec: "Build an RTM-only switch") — “RTM Wires” opens THIS screen without the general financial-totals and
    // Advances switches; RTM books + Bills are still required, as before
    const rtmWiresOnly = await allowed('company.rtm.wires');
    for (const key of ['accounting.view', 'accounting.view_totals']) if (!rtmWiresOnly && !await allowed(key)) return fail('Accounting access and financial totals permission are required (or the “RTM Wires” switch).', 403);
    if (!await allowed('company.rtm.view') && !await allowed('company.rtm.manage')) return fail('RTM access is required.', 403);
    if (!await allowed('bills.view') && !await allowed('bills.manage')) return fail('Bills access is required.', 403);
    const canManage = await allowed('company.rtm.manage') && (rtmWiresOnly || await allowed('advances.manage')) && await allowed('bills.manage');
    if (body.action !== 'list' && !canManage) return fail('Setting up or changing an RTM wire needs RTM Manage, Bills Manage and Advances Manage (or the “RTM Wires” switch).', 403);
    const scope = await privateScope(raw, who.userId);
    if (scope.error) return fail(scope.error, 503);
    const payroll = await payrollBillScope(raw, who.userId);
    if (payroll.error) return fail(payroll.error, payroll.status || 403);
    const db = payrollFilteredDb(raw, payroll);

    if (body.action === 'list') {
      let auto = null;
      try { auto = await autoLinkRtmWirePlans(raw, { budgetMs: 8000 }); } catch (e) { auto = { linked: [], needs_person: 0, error: e.message }; }
      if (auto && auto.missing) return Response.json({ ok: true, sql_missing: true, canManage, plans: [] });
      const l = await listRtmWirePlans(raw, db, scope);
      if (l.error) return l.missing ? Response.json({ ok: true, sql_missing: true, canManage, plans: [] }) : fail('Could not load the RTM wires: ' + (l.error.message || l.error), 503);
      return Response.json({ ok: true, canManage, plans: l.plans, auto_linked: (auto && auto.linked) || [] });
    }

    const w = await loadWaitingPlans(raw);
    if (w.error) return w.missing ? fail(SQL_MISSING, 503, { sql_missing: true }) : fail('Could not read the RTM wires: ' + (w.error.message || w.error), 503);

    if (body.action === 'setup') {
      const s = await loadRtmSetup(raw, db, scope, body.currency || 'USD', w.plans);
      return Response.json({ ok: true, canManage, bills: s.bills, funding: s.funding });
    }

    if (body.action === 'create') {
      const s = await loadRtmSetup(raw, db, scope, 'USD', w.plans);
      const c = checkNewPlan(body, s);
      if (c.error) return fail(c.error, 409);
      const ins = await raw.from('rtm_wire_plans').insert({ created_by: who.userId, wire_date: c.wire_date, currency: 'USD', allocations: c.allocations,
        bills_total: c.bills_total, bank_fee: c.bank_fee, note: c.note, status: 'waiting' }).select(PLAN_COLS).single();
      if (ins.error) return isMissingTable(ins.error) ? fail(SQL_MISSING, 503, { sql_missing: true }) : fail('The wire was not saved: ' + ins.error.message, 500);
      await audit(raw, who.userId, 'rtm_wire_plan_created', 'rtm_wire_plan', ins.data.id, { wire_date: c.wire_date, bills_total: c.bills_total, bank_fee: c.bank_fee, bills: c.allocations.length });
      // the bank line may already be there (money that left before the wire was written up counts)
      let auto = null;
      try { auto = await autoLinkRtmWirePlans(raw, { budgetMs: 6000 }); } catch (e) { auto = null; }
      const now = auto && (auto.linked || []).find(x => x.plan_id === ins.data.id);
      return Response.json({ ok: true, id: ins.data.id, linked_now: !!now, extra: now ? now.extra : 0 });
    }

    if (!UUID.test(body.plan_id || '')) return fail('Pick an RTM wire.');
    const pr = await raw.from('rtm_wire_plans').select(PLAN_COLS).eq('id', body.plan_id).maybeSingle();
    if (pr.error) return fail('Could not read the RTM wire: ' + pr.error.message, 503);
    const plan = pr.data;
    if (!plan) return fail('RTM wire not found.', 404);
    if (plan.status !== 'waiting') return fail(plan.status === 'linked' ? 'This wire is already linked to its bank line.' : 'This wire was cancelled.', 409);

    if (body.action === 'cancel') {
      const why = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (why.length < 3 || why.length > 300) return fail('Say why the wire is cancelled (3 to 300 characters).');
      const now = new Date().toISOString();
      const up = await raw.from('rtm_wire_plans').update({ status: 'cancelled', cancelled_at: now, cancelled_by: who.userId, cancel_reason: why, updated_at: now })
        .eq('id', plan.id).eq('status', 'waiting').is('bank_transaction_id', null).select('id');
      if (up.error || !(up.data || []).length) return fail('The wire changed while you were looking (it may be linking right now). Reload.', 409);
      await audit(raw, who.userId, 'rtm_wire_plan_cancelled', 'rtm_wire_plan', plan.id, { reason: why });
      return Response.json({ ok: true });
    }

    // link — a person picks the line
    if (!UUID.test(body.bank_transaction_id || '')) return fail('Pick the RTM bank line.');
    const lr = await raw.from('bank_transactions').select('id, date, posted_date, amount_abs, iso_currency, name, merchant_name, account_id, wave_business_id, direction, pending, review_status, transfer_group_id, matched_invoice_id')
      .eq('id', body.bank_transaction_id).maybeSingle();
    if (lr.error) return fail('Could not read the bank line: ' + lr.error.message, 503);
    const line = lr.data;
    if (!line || line.wave_business_id !== 'RTM_BOOKS' || isPrivateRow(line, scope)) return fail('RTM bank line not found.', 404);
    if (line.direction !== 'out' || line.pending || line.review_status === 'duplicate' || line.transfer_group_id || line.matched_invoice_id) return fail('That is not a posted RTM money-out line.', 409);
    const r = await linkPlanToLine(raw, plan, line, { actor: who.userId, auto: false });
    if (!r.ok) return fail(r.error, 409);
    return Response.json({ ok: true, extra: r.extra });
  } catch (error) { return fail('Could not load or save the RTM wire: ' + error.message, 503); }
}
