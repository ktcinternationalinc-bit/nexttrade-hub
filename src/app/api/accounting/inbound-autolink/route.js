// /api/accounting/inbound-autolink — the Hub links warehouse loads to the trucking bill line that names them, by itself
// (Max, 5 Dec 2026: "This should be an automated process ... from the get-go"). Rules: src/lib/inbound-autolink-server.js.
//
// GET  — the Vercel timer (vercel.json, every 2 hours). Needs Authorization: Bearer CRON_SECRET; refused without it.
// POST — the super admin (verified sign-in token + role read from the database). Body { apply: true } or ?apply=true to save.
// Both are a DRY RUN unless apply=true: the answer lists exactly what would be linked and nothing is written.
// Saves go through the manual cost-mapping save (saveInboundCostMapping → hub_save_pnl_inbound_cost_mapping). Nothing is deleted,
// no mapping a person made is changed, payroll bills are never read. SWC-safe: var + string concatenation.
// Then, in the same run, the "Pallet-to-inbound links" read of every shipped order holding pallets of a linked load is stored by
// the panel's own refresh code (read-only to the warehouse); the dry run only counts them (answer: order_reads).
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { assertPermission } from '../../../../lib/server-permissions';
import { runInboundAutoLinkJob } from '../../../../lib/inbound-autolink-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 300; // links + up to 20 one-order warehouse reads (each up to 40 s; none starts after 150 s)

function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }); }
function reply(body, status) { return Response.json(body, { status: status || 200, headers: { 'Cache-Control': 'private, no-store' } }); }
function applyAsked(req, body) {
  var q = null;
  try { q = new URL(req.url).searchParams.get('apply'); } catch (eU) { q = null; }
  return q === 'true' || !!(body && body.apply === true);
}
function configured() { return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY); }

export async function GET(req) {
  var secret = process.env.CRON_SECRET || '';
  var header = '';
  try { header = (req && req.headers && req.headers.get && req.headers.get('authorization')) || ''; } catch (eH) { header = ''; }
  if (!secret || header !== 'Bearer ' + secret) { return reply({ ok: false, error: 'Unauthorized' }, 401); }
  if (!configured()) { return reply({ ok: false, error: 'Server key missing.' }, 503); }
  var r = await runInboundAutoLinkJob(admin(), { apply: applyAsked(req, null), env: process.env, trigger: 'timer' });
  return reply(r, r.ok ? 200 : (r.status || 503));
}

export async function POST(req) {
  var body = {};
  try { body = (await req.json()) || {}; } catch (eB) { body = {}; }
  if (!configured()) { return reply({ ok: false, error: 'Server key missing.' }, 503); }
  // who is calling: the verified sign-in token only (never a user id in the body)
  var who = await verifiedCaller(req, body, createClient);
  if (who.error) { return reply({ ok: false, error: who.error }, who.status || 401); }
  var raw = admin();
  var g = await assertPermission(raw, who.userId, 'pnl.edit_costs', req);
  if (!g || g.ok !== true) { return reply({ ok: false, error: (g && g.error) || 'Not allowed.' }, (g && g.status) || 403); }
  if (!g.ctx || g.ctx.isSuperAdmin !== true) { return reply({ ok: false, error: 'Automatic inbound links are run by the super admin only.' }, 403); }
  var r = await runInboundAutoLinkJob(raw, { apply: applyAsked(req, body), callerId: who.userId, env: process.env, trigger: 'super_admin' });
  return reply(r, r.ok ? 200 : (r.status || 503));
}
