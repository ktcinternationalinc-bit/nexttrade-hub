import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { acctAccess } from '../../../../lib/accounting-access';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { canonicalEstimateSnapshot } from '../../../../lib/profitability-estimate-snapshots';
import { ESTIMATE_SNAPSHOT_LIMITS, ESTIMATE_SNAPSHOT_PERMISSIONS, estimateSnapshotError,
  estimateSnapshotFailure, readEstimateSnapshotRequest, runEstimateSnapshotAction } from '../../../../lib/profitability-estimate-snapshots-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 180;
const reply = (body, status = 200) => Response.json(body, { status,
  headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization, Origin', 'X-Content-Type-Options': 'nosniff' } });

async function scopeFor(db, actor) {
  // A null permissions result cannot silently become an empty grant set for a
  // superadmin bypass. Check the query transport before using shared helpers.
  function checked(query) {
    return new Proxy(query, { get(target, property) {
      if (property === 'then') return (resolve, reject) => Promise.resolve(target).then(result => {
        if (!result || (!result.error && !Array.isArray(result.data))) throw new Error('Invalid scope read');
        return result;
      }).then(resolve, reject);
      const value = Reflect.get(target, property);
      return typeof value === 'function' ? (...args) => checked(value.apply(target, args)) : value;
    } });
  }
  const scoped = { from: table => checked(db.from(table)) };
  const ctx = await loadUserPermissions(scoped, actor);
  if (ctx.readError || !ctx.role) throw estimateSnapshotError('scope_unavailable', 503, 'Snapshot permissions could not be verified.');
  if (!ctx.isSuperAdmin || !acctAccess(ctx.isSuperAdmin, ctx.mp, ctx.role, 'ktc').access
    || !ESTIMATE_SNAPSHOT_PERMISSIONS.every(permission => userHasPermission(ctx, permission))) {
    throw estimateSnapshotError('forbidden', 403, 'Saved profitability snapshots are available only to verified superadmins.');
  }
  const window = await windowFloorFor(scoped, ctx);
  if (window.error) throw estimateSnapshotError('scope_unavailable', 503, 'Snapshot history permissions could not be verified.');
  return { actor, role: ctx.role, floor: window.floor || null };
}

export async function POST(request) {
  let scopeVerified = false, writeAttempted = false;
  try {
    const body = await readEstimateSnapshotRequest(request);
    const caller = await verifiedCaller(request, body, createClient);
    if (caller.error) throw estimateSnapshotError('authentication', caller.status || 401, 'Your sign-in could not be verified.');
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } });
    async function activeScope() {
      const mapping = await db.rpc('bank_visibility_profile_for_identity', { p_auth_user_id: caller.authUserId });
      if (mapping.error) throw estimateSnapshotError('scope_unavailable', 503, 'Your active Hub profile could not be verified.');
      if (!Array.isArray(mapping.data) || mapping.data.length !== 1 || mapping.data[0]?.profile_id !== caller.userId) {
        throw estimateSnapshotError('scope_changed', 403, 'Your active Hub profile changed. Reload before continuing.');
      }
      return scopeFor(db, caller.userId);
    }
    const scope = await activeScope();
    async function checkScope() {
      scopeVerified = false;
      const current = await activeScope();
      if (canonicalEstimateSnapshot(scope) !== canonicalEstimateSnapshot(current)) throw estimateSnapshotError('scope_changed', 403, 'Snapshot access changed. Reload your permissions.');
      scopeVerified = true;
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    let result, failed;
    try {
      result = await runEstimateSnapshotAction(db, body, { actor: caller.userId, floor: scope.floor, today,
        buildCommit: process.env.VERCEL_GIT_COMMIT_SHA, beforeWrite: checkScope, onWriteAttempt: () => { writeAttempted = true; } });
    } catch (error) { failed = error; }
    await checkScope();
    if (failed) throw failed;
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > ESTIMATE_SNAPSHOT_LIMITS.response) {
      throw estimateSnapshotError('response_limit', 413, 'Snapshot response exceeds the supported size.');
    }
    return reply(result);
  } catch (error) {
    return reply(estimateSnapshotFailure(error, { scopeInvalidated: !scopeVerified,
      outcomeUnknown: writeAttempted && (!scopeVerified || !error?.snapshotSafe || error.code === 'response_limit') }), error?.snapshotSafe ? error.status : 503);
  }
}
