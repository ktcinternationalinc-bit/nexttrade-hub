import { createClient } from '@supabase/supabase-js';
import { fetchAllPagesStrict } from '../../../../lib/paged-fetch';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { reviewsVendorPayments } from '../../../../lib/work-feed-tasks';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { audit } from '../../../../lib/audit-server';
import { billEstimateWarnings, reasonProblem, WARNINGS_SINCE } from '../../../../lib/bill-estimate-warnings';
import { createHash } from 'node:crypto';
import { loadVerifiedWires, readIn } from '../../../../lib/release-wire-server';
import { PAYER_FIELDS } from '../../../../lib/invoice-who-pays';
import { invoicePayersReady } from '../../../../lib/invoice-payer-readiness';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { indexWarehouseShippingReferences, outboundBillReleases, splitReleases } from '../../../../lib/warehouse-shipping';
import { isUsBill, laneOf, nyDate } from '../../../../lib/release-costs-feed';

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

async function currentWarnings(db, source, floor, canOpenBills) {
  const warehouse = await fetchAllPagesStrict((from, to) => db.from('pl_warehouse_shipping')
    .select('id,source,section,order_id,status,is_shipped,conflict,release_number,release_key,customer_name,ship_date,shipped_date,freight_estimate,trucking_estimate,freight_final,trucking_final,freight_forwarder,trucker_name,freight_invoice,trucking_invoice,invoice_matches,detail,bill_checks,flags')
    .eq('source',source).eq('section','main').eq('superseded',false).eq('in_latest_feed',true)
    .order('id').range(from,to));
  // Resolve references against all releases so a date filter cannot make an ambiguous reference unique.
  const index = indexWarehouseShippingReferences(warehouse);
  const start = floor && floor > WARNINGS_SINCE ? floor : WARNINGS_SINCE;
  const today = nyDate(new Date().toISOString());
  const eligible = new Map();
  for (const [key, candidates] of index.releases) {
    const row = candidates[0];
    const day = row.ship_date || row.shipped_date;
    if (candidates.length === 1 && !row.conflict && row.is_shipped && day >= start && day <= today) {
      eligible.set(key, { ...row, day, matched: { freight: [], trucking: [] } });
    }
  }
  const rows = [...eligible.values()];
  const bills = new Map();
  if (rows.length) {
    const current = await fetchAllPagesStrict((from,to) => db.from('vendor_bills')
      .select('id,bill_number,bill_date,created_at,vendor_name,total_amount,original_total_amount,currency,validation_status,record_status,deleted_at,disputed,release_number,attachment_path,wave_business_id,bill_type,shipment_direction,other_reference,warehouse_reference,shipment_releases:price_check->shipment_releases')
      .eq('record_status','active').eq('shipment_direction','outbound').in('bill_type',['shipping','trucking']).order('id').range(from,to));
    for (const b of current) {
      if (!isUsBill(b)) continue;
      const part = laneOf(b);
      const { releases } = outboundBillReleases(b,index);
      for (const release of releases) {
        const row = eligible.get(release.key);
        if (!row) continue;
        if (floor && String(b.bill_date || b.created_at || '').slice(0,10) < floor) {
          // A partial subtotal must never be displayed as the complete bill.
          row.matched[part].push({ stale:true });
          continue;
        }
        row.matched[part].push({ ...b, shared: releases.length > 1 });
        if (!b.disputed && !b.deleted_at && b.validation_status === 'validated' && releases.length === 1) bills.set(b.id,b);
      }
    }
    // An old match has disappeared, moved or been voided. Never present a silently reduced subtotal as official.
    for (const row of rows) {
      for (const check of row.bill_checks || []) {
        const group = row.matched[check.part];
        if (!Array.isArray(group)) continue;
        for (const b of check.bills || []) if (!group.some(ref => ref.id === b.id)) group.push({ id:b.id, stale:true });
      }
    }
  }
  const termsReady = await loadTerms(db,rows,floor);
  const wires = await loadVerifiedWires(db,[...bills.values()]);
  const warnings = billEstimateWarnings(rows, wires, data => createHash('sha256').update(data).digest('hex'), canOpenBills);
  return { warnings, termsReady };
}

// Only a complete review read may hide a warning. An unavailable schema,
// interrupted page or missing reviewer detail leaves the comparisons visible.
async function readReviews(db, facts, history) {
  const { warnings, termsReady } = facts;
  const unavailable = { ready:false, open:warnings, history:[] };
  if (!termsReady) return unavailable;
  const fields = 'id,warning_key,fingerprint,release_number,part,estimate_cents,typed_cents,bill_cents,paid_cents,credit_cents,differences,reason,seen_by_name,seen_at';
  let past;
  try {
    const check = await db.from('bill_estimate_reviews').select(fields + ',bill_ids,seen_by').limit(1);
    if (check.error || !Array.isArray(check.data)) return unavailable;
    past = history
      ? await fetchAllPagesStrict((from,to) => db.from('bill_estimate_reviews').select(fields).order('seen_at',{ascending:false}).order('id').range(from,to))
      : await readIn(db,'bill_estimate_reviews','id,warning_key,fingerprint,reason','warning_key',warnings.map(w => w.key));
  } catch {
    return unavailable;
  }
  const settled = new Set(past.filter(p => !reasonProblem(p.reason)).map(p => p.warning_key + '|' + p.fingerprint));
  const current = new Set(warnings.map(w => w.key + '|' + w.fingerprint));
  return { ready:true, open:warnings.filter(w => !w.reviewable || !settled.has(w.key + '|' + w.fingerprint)),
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
    if (!canReviewBillEstimates(viewer)) return respond({ ok: false, error: 'Only super admins and managers with Accounting Access and Orders: Manage see these warnings.' }, 403);
    // the same Warehouse copy bill validation uses (shipping-bill-check.js: pl_warehouse_settings → active_source)
    const setting = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
    if (setting.error) return respond({ ok: false, error: 'The Warehouse copy in use could not be read. Press Refresh to try again.' }, 503);
    const cfg = { source: (setting.data && setting.data.value) || 'nextrade-staging' };
    const window = await windowFloorFor(db, viewer);
    if (window.error) return respond({ ok: false, error: window.error }, 503);
    const action = String((body && body.action) || 'list');

    if (!['list','mark_seen'].includes(action)) return respond({ ok:false,error:'Unknown action.' },400);
    const problem = action === 'mark_seen' && reasonProblem(body.reason);
    if (problem) return respond({ ok:false,error:problem },400);
    const payroll = await payrollBillScope(db, caller.userId);
    if (!payroll || payroll.error) return respond({ ok:false, error:'Could not verify bill access. Try again.' },503);
    const canOpenBills = viewer.isSuperAdmin === true || (userHasPermission(viewer, 'accounting.clickbooks.access') &&
      (userHasPermission(viewer, 'bills.view') || userHasPermission(viewer, 'bills.manage')));
    const facts = await currentWarnings(payrollFilteredDb(db,payroll),cfg.source,window.floor,canOpenBills);
    const now = await readReviews(db,facts,action === 'list' && viewer.isSuperAdmin === true);
    if (action === 'list') return respond({ ok:true,...now });
    if (!now.ready) return respond({ ok: false, error: 'Review storage is not available. Nothing was saved.' }, 409);
    const warning = now.open.find(w => w.key === body.key && w.fingerprint === body.fingerprint);
    if (!warning || !warning.reviewable) return respond({ ok: false, error: 'This warning changed, was reviewed or lacks supporting evidence. Refresh and try again.' }, 409);
    const who = await db.from('users').select('name, email').eq('id', caller.userId).maybeSingle();
    const row = {
      warning_key: warning.key, fingerprint: warning.fingerprint, release_number: warning.release, part: warning.part,
      bill_cents: warning.billCents, estimate_cents: warning.estimateCents, typed_cents: warning.typedCents, paid_cents: warning.paidCents, credit_cents: warning.creditCents, differences: warning.differences,
      bill_ids: warning.bills.map(b => b.id), reason: String(body.reason).trim(), seen_by: caller.userId,
      seen_by_name: (who && who.data && (who.data.name || who.data.email)) || null,
    };
    const saved = await db.from('bill_estimate_reviews').insert(row).select('id').maybeSingle();
    if (saved.error && !/23505|duplicate key/i.test(String(saved.error.code + ' ' + saved.error.message))) {
      return respond({ ok: false, error: 'The reason could not be saved. Nothing was changed. Try again.' }, 503);
    }
    if (!saved.error) await audit(db, caller.userId, 'bill_estimate_seen', 'bill_estimate_reviews', warning.key,
      { release: warning.release, part: warning.part, estimate_cents: warning.estimateCents, typed_cents: warning.typedCents, bill_cents: warning.billCents, differences: warning.differences, reason: row.reason });
    return respond({ ok: true, saved: !saved.error, alreadySeen: !!saved.error });
  } catch {
    return respond({ ok: false, error: 'Bills and estimates could not be checked. Press Refresh to try again.' }, 503);
  }
}
