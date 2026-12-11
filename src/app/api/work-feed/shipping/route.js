import { createClient } from '@supabase/supabase-js';
import { fetchAllPagesStrict } from '../../../../lib/paged-fetch';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { shippingQuoteWorkItems } from '../../../../lib/shipping-quote-work';
import { canShowWorkFeedSource, teamFeedSourceScope } from '../../../../lib/team-work-feed-server';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { warehouseFeedConfig } from '../../../../lib/warehouse-feed-config';

export const dynamic = 'force-dynamic';

const respond = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const caller = await verifiedCaller(request, body, createClient);
  if (caller.error) return respond({ error: caller.error }, caller.status);
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  try {
    if (body?.feed_for) {
      const scope = await teamFeedSourceScope(db, caller.userId, body.feed_for, 'shipping');
      if (scope.error) return respond({ error: scope.error }, scope.status);
    } else {
      const viewer = await loadUserPermissions(db, caller.userId);
      if (!canShowWorkFeedSource(viewer, 'shipping')) {
        return respond({ error: 'Orders access is required.' }, 403);
      }
    }

    const config = warehouseFeedConfig(process.env);
    const setting = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
    const source = setting.data?.value ?? 'nextrade-staging';
    if (setting.error || config.error || source !== config.source) throw new Error('Warehouse source unavailable.');

    const completedRuns = () => db.from('pl_warehouse_sync_runs').select('id, ok, finished_at, source_host')
      .eq('source', source).not('finished_at', 'is', null).order('finished_at', { ascending: false }).order('id');
    const last = await completedRuns().limit(1).maybeSingle();
    if (last.error || !last.data) throw new Error('Warehouse sync unavailable.');
    const published = last.data.ok ? last : await completedRuns().eq('ok', true).limit(1).maybeSingle();
    const run = published.data;
    if (published.error || !run || run.source_host !== config.host) throw new Error('Warehouse snapshot unavailable.');
    // The shipping sync is scheduled every three hours. Keep the last published tasks visible across missed runs.
    const stale = !last.data.ok || Date.now() - Date.parse(run.finished_at) > 6 * 60 * 60 * 1000;

    const rows = await fetchAllPagesStrict((from, to) => db.from('pl_warehouse_shipping')
      .select('order_id,release_number,status,is_open,is_closed,is_shipped,load_date,shipped_date,freight_estimate,freight_estimate_raw,freight_kind,trucking_estimate,trucking_estimate_raw,trucking_kind,flags')
      .eq('source', source).eq('last_run_id', run.id).eq('section', 'main')
      .eq('in_latest_feed', true).eq('superseded', false).eq('is_open', true)
      .or('load_date.not.is.null,shipped_date.not.is.null,is_shipped.eq.true').order('order_id').range(from, to));

    // A newer publish can replace the rows while this request is paging.
    const latest = await completedRuns().limit(1).maybeSingle();
    if (latest.error || latest.data?.id !== last.data.id) throw new Error('Warehouse sync changed.');

    // synced_at (10 Dec, ✓ Corrected): a quote said corrected after this sync is checked again at the next sync, not called "still not fixed"
    return respond({ ok: true, source, stale, synced_at: run.finished_at, tasks: shippingQuoteWorkItems(rows, source, config.url) });
  } catch {
    return respond({ error: 'The Warehouse quote list could not be verified. Try again after the next shipping sync.' }, 503);
  }
}
