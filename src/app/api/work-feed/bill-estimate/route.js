import { createClient } from '@supabase/supabase-js';
import { fetchAllPagesStrict } from '../../../../lib/paged-fetch';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { reviewsVendorPayments } from '../../../../lib/work-feed-tasks';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { audit } from '../../../../lib/audit-server';
import { billEstimateWarnings, reasonProblem, warningLines, WARNINGS_SINCE } from '../../../../lib/bill-estimate-warnings';
import { orderShippingCosts } from '../../../../lib/order-shipping-costs';
import { loadOrderBills } from '../../../../lib/order-shipping-costs-server';
import { readAnswers } from '../../../../lib/bill-extra-server';
import { answerLine, currentAnswer } from '../../../../lib/bill-extra';
import { createHash } from 'node:crypto';
import { loadVerifiedWires, readIn } from '../../../../lib/release-wire-server';
import { PAYER_FIELDS } from '../../../../lib/invoice-who-pays';
import { invoicePayersReady } from '../../../../lib/invoice-payer-readiness';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { splitReleases } from '../../../../lib/warehouse-shipping';
import { nyDate } from '../../../../lib/release-costs-feed';

export const dynamic = 'force-dynamic';

const respond = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

function canReviewBillEstimates(viewer) {
  if (!viewer || viewer.readError || !viewer.role) return false;
  if (viewer.isSuperAdmin === true) return true;
  return userHasPermission(viewer, 'accounting.view') && reviewsVendorPayments(viewer.role, userHasPermission(viewer, 'orders.manage'));
}

async function loadTerms(db, rows, floor) {
  const ids = [...new Set(rows.flatMap(r => r.invoice_matches?.length === 1 ? [r.invoice_matches[0].id] : []).filter(Boolean))];
  if (!ids.length) return true;
  const ready = await invoicePayersReady(db);
  const fields = ready ? PAYER_FIELDS : 'customer_does_trucking,customer_does_freight';
  const [invoices, terms] = await Promise.all([
    readIn(db, 'accounting_invoices', 'id,release_number,record_status,wave_business_id,invoice_date,created_at', 'id', ids),
    // Read the existing payer switches even before the optional per-part estimate columns are installed.
    readIn(db, 'pl_invoice_terms', 'invoice_id,' + fields, 'invoice_id', ids, 'invoice_id')
  ]);
  const releases = new Map();
  for (const invoice of invoices) {
    if (floor && String(invoice.invoice_date || invoice.created_at || '').slice(0,10) < floor) continue;
    const keys = splitReleases(invoice.release_number);
    if (keys.length === 1 && invoice.record_status === 'active' && invoice.wave_business_id === US_WAVE_BUSINESS_ID) {
      releases.set(invoice.id, keys[0].key);
    }
  }
  const byInvoice = new Map(terms.map(t => [t.invoice_id,t]));
  for (const row of rows) {
    if (row.invoice_matches?.length !== 1) continue;
    const id = row.invoice_matches[0].id;
    if (releases.get(id) === row.release_key) row.terms = byInvoice.get(id);
  }
  return ready;
}

// Every order that shares a bill with one of these orders: their figures are compared together, so their invoice terms are needed too.
function withPartners(orders, facts) {
  const found = new Map(orders.map(row => [row.id, row]));
  for (const row of found.values()) {
    const match = facts.matched.get(row.id);
    for (const bill of match ? match.freight.concat(match.trucking) : []) {
      for (const release of bill.releases) if (!found.has(release.rowId)) found.set(release.rowId, facts.rows.get(release.rowId));
    }
  }
  return [...found.values()];
}

// only = one order (the order page); without it every shipped order since June 2026 is checked (the list in My work).
async function currentWarnings(db, source, floor, only) {
  const facts = await loadOrderBills(db, source, !!only);
  const start = floor && floor > WARNINGS_SINCE ? floor : WARNINGS_SINCE;
  const today = nyDate(new Date().toISOString());
  const order = only ? [...facts.rows.values()].find(row => Number(row.order_id) === Number(only.order_id) && row.source === only.source) : null;
  if (only && !order) return { order: null };
  const checked = only ? withPartners([order], facts) : [...facts.rows.values()];
  const eligible = checked.filter(row => {
    const candidates = facts.index.releases.get(row.release_key) || [];
    row.day = row.ship_date || row.shipped_date;
    return candidates.length === 1 && candidates[0] === row && !row.conflict && row.is_shipped && row.day >= start && row.day <= today;
  });
  const bills = new Map();
  for (const row of eligible) {
    row.matched = { freight: [], trucking: [] };
    const match = facts.matched.get(row.id);
    for (const part of ['freight', 'trucking']) {
      for (const b of match ? match[part] : []) {
        if (floor && String(b.bill.bill_date || b.bill.created_at || '').slice(0,10) < floor) {
          // A partial subtotal must never be displayed as the complete bill.
          row.matched[part].push({ stale:true });
          continue;
        }
        const shared = b.releases.length + b.unknown.length > 1;
        row.matched[part].push({ ...b.bill, shared });
        if (b.checked && !shared) bills.set(b.id, b.bill);
      }
    }
    // An old match has disappeared, moved or been voided. Never present a silently reduced subtotal as official.
    for (const check of row.bill_checks || []) {
      const group = row.matched[check.part];
      if (!Array.isArray(group)) continue;
      for (const b of check.bills || []) if (!group.some(ref => ref.id === b.id)) group.push({ id:b.id, stale:true });
    }
  }
  const termsReady = await loadTerms(db, withPartners(only ? [order] : eligible, facts), floor);
  const [wires, answers] = await Promise.all([loadVerifiedWires(db,[...bills.values()]), readAnswers(db)]);
  const warnings = billEstimateWarnings(eligible, wires, data => createHash('sha256').update(data).digest('hex'));
  return { order, warnings, termsReady, answers, wires, ctx: { matched: facts.matched, rows: facts.rows, floor } };
}

// What one line needs beside the amounts: who paid the extra, the state of the payment, and whether a bill that was here is gone.
function lineOptions(facts, canOpenBills, row, part, paid) {
  const group = row.matched?.[part] || [];
  return { canOpenBills, paid, stale: group.some(b => b.stale && b.id),
    fileMissing: group.some(b => facts.wires.get(String(b.id))?.document === 'missing_file'),
    answerText: answerLine,
    answerFor: (id, billCents, estimateCents) => currentAnswer({ billCents, estimateCents }, facts.answers.byBill[id]) };
}

// On the order page: the line of the bill that is exactly the extra ("Amend fee"), when there is one.
async function nameTheExtra(db, lanes) {
  const wanted = lanes.filter(lane => lane.extraCents && lane.bills.length);
  if (!wanted.length) return;
  const lines = await readIn(db, 'vendor_bill_lines', 'id,bill_id,description,amount', 'bill_id', wanted.flatMap(lane => lane.bills.map(b => b.id)));
  for (const lane of wanted) {
    const same = lines.filter(l => lane.bills.some(b => b.id === l.bill_id) && Math.round(Number(l.amount) * 100) === lane.extraCents && String(l.description || '').trim());
    if (same.length === 1) lane.extraIs = String(same[0].description).trim().slice(0, 80);
  }
}

// On the order page: what the Hub recorded as paid on each bill (the same figure the order's bill list always showed).
async function addPayments(db, shown) {
  if (!shown.length) return;
  const paid = await readIn(db, 'vendor_bill_payments', 'id,bill_id,amount,voided', 'bill_id', [...new Set(shown.map(b => b.id))]);
  for (const b of shown) b.paidCents = paid.reduce((sum,p) => p.bill_id === b.id && !p.voided ? sum + Math.round((Number(p.amount) || 0) * 100) : sum, 0);
}

// Only a complete review read may hide a warning. An unavailable schema,
// interrupted page or missing reviewer detail leaves the comparisons visible.
async function readReviews(db, facts, history) {
  const { warnings, termsReady } = facts;
  const unavailable = { ready:false, open:warnings, left:[], history:[] };
  if (!termsReady) return unavailable;
  const fields = 'id,warning_key,fingerprint,release_number,part,estimate_cents,typed_cents,bill_cents,paid_cents,credit_cents,differences,reason,seen_by_name,seen_at';
  let past;
  try {
    const check = await db.from('bill_estimate_reviews').select(fields + ',bill_ids,seen_by').limit(1);
    if (check.error || !Array.isArray(check.data)) return unavailable;
    past = history
      ? await fetchAllPagesStrict((from,to) => db.from('bill_estimate_reviews').select(fields).order('seen_at',{ascending:false}).order('id').range(from,to))
      : await readIn(db,'bill_estimate_reviews','id,warning_key,fingerprint,reason,seen_by_name,seen_at','warning_key',warnings.map(w => w.key));
  } catch {
    return unavailable;
  }
  const settled = new Set(past.filter(p => !reasonProblem(p.reason)).map(p => p.warning_key + '|' + p.fingerprint));
  const current = new Set(warnings.map(w => w.key + '|' + w.fingerprint));
  return { ready:true, left: past.filter(p => current.has(p.warning_key + '|' + p.fingerprint) && settled.has(p.warning_key + '|' + p.fingerprint)), open:warnings.filter(w => !w.reviewable || !settled.has(w.key + '|' + w.fingerprint)),
    history:history ? past.map(r => ({ ...r, current:current.has(r.warning_key + '|' + r.fingerprint) })) : [] };
}

export async function POST(request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return respond({ ok:false,error:'Invalid request.' },400);
  const caller = await verifiedCaller(request, body, createClient);
  if (caller.error) return respond({ ok: false, error: caller.error }, caller.status);
  if (body && body.feed_for) return respond({ ok: false, error: 'Bill and estimate warnings show only on your own feed.' }, 403);
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  try {
    const viewer = await loadUserPermissions(db, caller.userId);
    const reviewer = canReviewBillEstimates(viewer);
    const canOpenBills = !!viewer && (viewer.isSuperAdmin === true || (userHasPermission(viewer, 'accounting.clickbooks.access') &&
      (userHasPermission(viewer, 'bills.view') || userHasPermission(viewer, 'bills.manage'))));
    const action = String((body && body.action) || 'list');
    // The order page shows its bills to everybody who may open the order AND the bills. Leaving a line as it is stays with the reviewers.
    const readsOrder = action === 'order_costs' && canOpenBills && !viewer.readError && userHasPermission(viewer, 'accounting.view') && userHasPermission(viewer, 'orders.monitor');
    if (!reviewer && !readsOrder) return respond({ ok: false, error: 'Only super admins and managers with Accounting Access and Orders: Manage see these warnings.' }, 403);
    // the same Warehouse copy bill validation uses (shipping-bill-check.js: pl_warehouse_settings → active_source)
    const setting = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
    if (setting.error) return respond({ ok: false, error: 'The Warehouse copy in use could not be read. Press Refresh to try again.' }, 503);
    const cfg = { source: (setting.data && setting.data.value) || 'nextrade-staging' };
    const window = await windowFloorFor(db, viewer);
    if (window.error) return respond({ ok: false, error: window.error }, 503);
    if (!['list','order_costs','mark_seen'].includes(action)) return respond({ ok:false,error:'Unknown action.' },400);
    const problem = action === 'mark_seen' && reasonProblem(body.reason);
    if (problem) return respond({ ok:false,error:problem },400);
    const payroll = await payrollBillScope(db, caller.userId);
    if (!payroll || payroll.error) return respond({ ok:false, error:'Could not verify bill access. Try again.' },503);
    const bills = payrollFilteredDb(db,payroll);
    if (action === 'order_costs') {
      const facts = await currentWarnings(bills,cfg.source,window.floor,{ order_id: body.order_id, source: String(body.source || cfg.source) });
      if (!facts.order) return respond({ ok:false,error:'That order is not in the warehouse list.' },404);
      const now = await readReviews(db,facts,false);
      const mine = part => facts.warnings.filter(w => w.rowId === facts.order.id && w.part === part)[0];
      const costs = orderShippingCosts(facts.order, facts.ctx, part => lineOptions(facts, canOpenBills, facts.order, part, mine(part)?.paidStatus));
      for (const lane of costs.lanes) {
        const has = w => lane.loads.some(l => l.release === String(w.release) && l.part === w.part);
        lane.items = reviewer ? now.open.filter(has).map(w => ({ key:w.key, fingerprint:w.fingerprint, reviewable:w.reviewable })) : [];
        const left = now.open.some(has) ? null : now.left.find(r => facts.warnings.some(w => w.key === r.warning_key && w.fingerprint === r.fingerprint && has(w)));
        lane.left = left ? { reason: left.reason, by: left.seen_by_name, at: left.seen_at } : null;
      }
      const others = canOpenBills ? costs.others : [];
      await Promise.all([nameTheExtra(bills, costs.lanes), addPayments(db, costs.lanes.flatMap(lane => lane.bills).concat(others))]);
      return respond({ ok:true, ready:now.ready, can_leave:reviewer, release:facts.order.release_number, lanes:costs.lanes, others });
    }
    const facts = await currentWarnings(bills,cfg.source,window.floor);
    const now = await readReviews(db,facts,action === 'list' && viewer.isSuperAdmin === true);
    if (action === 'list') {
      const lines = warningLines(now.open, facts.ctx, w => lineOptions(facts, canOpenBills, facts.ctx.rows.get(w.rowId), w.part, w.paidStatus));
      return respond({ ok:true, ready:now.ready, lines, history:now.history });
    }
    if (!now.ready) return respond({ ok: false, error: 'Review storage is not available. Nothing was saved.' }, 409);
    // one line can hold several warnings (two orders on one bill): all of them are answered together, or none
    const asked = Array.isArray(body.items) ? body.items : [{ key:body.key, fingerprint:body.fingerprint }];
    const warnings = asked.length <= 20 ? asked.map(a => now.open.find(w => a && w.key === a.key && w.fingerprint === a.fingerprint)) : [];
    if (!warnings.length || warnings.some(w => !w || !w.reviewable)) return respond({ ok: false, error: 'This line changed since you opened it. Refresh and look again. Nothing was saved.' }, 409);
    const who = await db.from('users').select('name, email').eq('id', caller.userId).maybeSingle();
    const rows = warnings.map(warning => ({
      warning_key: warning.key, fingerprint: warning.fingerprint, release_number: warning.release, part: warning.part,
      bill_cents: warning.billCents, estimate_cents: warning.estimateCents, typed_cents: warning.typedCents, paid_cents: warning.paidCents, credit_cents: warning.creditCents, differences: warning.differences,
      bill_ids: warning.bills.map(b => b.id), reason: String(body.reason).trim(), seen_by: caller.userId,
      seen_by_name: (who && who.data && (who.data.name || who.data.email)) || null,
    }));
    const saved = await db.from('bill_estimate_reviews').insert(rows).select('id');
    if (saved.error && !/23505|duplicate key/i.test(String(saved.error.code + ' ' + saved.error.message))) {
      return respond({ ok: false, error: 'The reason could not be saved. Nothing was changed. Try again.' }, 503);
    }
    if (!saved.error) for (const warning of warnings) await audit(db, caller.userId, 'bill_estimate_seen', 'bill_estimate_reviews', warning.key,
      { release: warning.release, part: warning.part, estimate_cents: warning.estimateCents, typed_cents: warning.typedCents, bill_cents: warning.billCents, differences: warning.differences, reason: rows[0].reason });
    return respond({ ok: true, saved: !saved.error, alreadySeen: !!saved.error });
  } catch {
    return respond({ ok: false, error: 'Bills and estimates could not be checked. Press Refresh to try again.' }, 503);
  }
}
