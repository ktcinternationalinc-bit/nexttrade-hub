import { createNoStoreClient as createClient } from '../../../../lib/no-store-db'; // v55.83-YY — every read fresh (no Data Cache)
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { canReadWorkFeedSource, teamFeedScope } from '../../../../lib/team-work-feed-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { ACTIVITY_TASKS } from '../../../../lib/work-feed-activity';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

const PAGE_SIZE = 25;
const respond = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const unavailable = () => respond({ error: 'Work Feed activity could not be loaded. Try again.' }, 503);

export async function GET(request) {
  const caller = await verifiedCaller(request, {}, createClient);
  if (caller.error) return respond({ error: caller.error }, caller.status);
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const params = new URL(request.url).searchParams;
  const subjectId = params.get('user') || caller.userId;
  const offset = Number(params.get('offset') || '0');
  if (!Number.isSafeInteger(offset) || offset < 0) return respond({ error: 'Invalid activity page.' }, 400);

  try {
    const scope = subjectId === caller.userId
      ? { viewer: await loadUserPermissions(db, caller.userId) }
      : await teamFeedScope(db, caller.userId, subjectId);
    if (scope.error) return respond({ error: scope.error }, scope.status);
    const { viewer } = scope;
    if (viewer.readError || !viewer.role) return unavailable();
    const tasks = Object.keys(ACTIVITY_TASKS).filter(task => canReadWorkFeedSource(viewer, ACTIVITY_TASKS[task]));
    if (!tasks.length) return respond({ rows: [], completed: 0, updated: 0, pageSize: PAGE_SIZE });

    const [payroll, window] = await Promise.all([payrollBillScope(db, caller.userId), windowFloorFor(db, viewer)]);
    if (payroll.error || window.error) return unavailable();
    const readDb = payrollFilteredDb(db, payroll);
    const filter = (columns, options) => {
      const query = readDb.from('hub_audit_log').select(columns, options).eq('actor_id', subjectId)
        .in('details->work_feed->>task', tasks);
      if (!viewer.isSuperAdmin) query.eq('details->work_feed->>restricted', 'false');
      if (window.floor) query.gte('at', window.floor);
      return query;
    };
    const [entries, completed, updated] = await Promise.all([
      filter('id,at,activity:details->work_feed').order('at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + PAGE_SIZE - 1),
      filter('id', { count: 'exact', head: true }).eq('details->work_feed->>outcome', 'completed'),
      filter('id', { count: 'exact', head: true }).eq('details->work_feed->>outcome', 'updated'),
    ]);
    if (entries.error || completed.error || updated.error) return unavailable();
    return respond({ rows: entries.data || [], completed: completed.count || 0, updated: updated.count || 0, pageSize: PAGE_SIZE });
  } catch {
    return unavailable();
  }
}
