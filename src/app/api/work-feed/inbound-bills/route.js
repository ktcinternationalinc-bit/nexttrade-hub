import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { acctAccess } from '../../../../lib/accounting-access';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { receiptsFeedConfig } from '../../../../lib/weight-check-feed-server';
import { readInboundMappingRequest } from '../../../../lib/profitability-inbound-mappings-server';
import { canonical } from '../../../../lib/weight-check';
import { INBOUND_WORK_FEED_PERMISSIONS, INBOUND_WORK_FEED_LIMITS, inboundWorkFeedError,
  inboundWorkFeedUnavailable, loadInboundBillWorkFeed } from '../../../../lib/inbound-bill-work-feed-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 120;
const reply = (body, status = 200) => Response.json(body, { status,
  headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization, Origin', 'X-Content-Type-Options': 'nosniff' } });

async function scopeFor(db, userId) {
  // Shared scope helpers tolerate null data as empty; that cannot authorize
  // retention of an older feed. Only successful array reads establish scope.
  function checked(query) {
    return new Proxy(query, { get(target, property) {
      if (property === 'then') return (resolve, reject) => Promise.resolve(target).then(result => {
        if (!result || (!result.error && !Array.isArray(result.data))) throw inboundWorkFeedError('Inbound bill scope could not be verified.');
        return result;
      }).then(resolve, reject);
      const value = Reflect.get(target, property);
      return typeof value === 'function' ? (...args) => checked(value.apply(target, args)) : value;
    } });
  }
  const raw = db;
  db = { from: table => checked(raw.from(table)) };
  const ctx = await loadUserPermissions(db, userId);
  if (!ctx.role || ctx.readError) throw inboundWorkFeedError('Permissions could not be verified.');
  if (!acctAccess(ctx.isSuperAdmin, ctx.mp, ctx.role, 'ktc').access
    || !INBOUND_WORK_FEED_PERMISSIONS.every(permission => userHasPermission(ctx, permission))) {
    throw inboundWorkFeedError('Inbound bill work requires the receipt cost mapping read and management permissions.', 403);
  }
  const payroll = await payrollBillScope(db, userId);
  if (payroll.error) throw inboundWorkFeedError('Payroll scope could not be verified.');
  const window = await windowFloorFor(db, ctx);
  if (window.error) throw inboundWorkFeedError('Permitted history could not be verified.');
  return { payroll, floor: window.floor || null };
}

function sourceFor(body) {
  const config = receiptsFeedConfig(process.env);
  if (config.error || !['nextrade-live', 'nextrade-staging'].includes(config.source)) throw inboundWorkFeedError('Warehouse source could not be verified.');
  if (body.source !== undefined && body.source !== config.source) throw inboundWorkFeedError('Warehouse source changed. Refresh this feed.', 409);
  return config.source;
}

export async function POST(request) {
  let scopeVerified = false;
  try {
    let body;
    try { body = await readInboundMappingRequest(request, ['list']); }
    catch (error) { throw inboundWorkFeedError('Provide a bounded inbound bill list request.', error.status === 413 ? 413 : 400); }
    if (Object.hasOwn(body, 'feed_for')) throw inboundWorkFeedError('Inbound bill work is available only for your own feed.', 400);
    if (Object.keys(body).some(field => !['action', 'user_id', 'source'].includes(field))) throw inboundWorkFeedError('Unsupported inbound bill request fields.', 400);
    const caller = await verifiedCaller(request, body, createClient);
    if (caller.error) throw inboundWorkFeedError(caller.error, caller.status || 401);
    const raw = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const scope = await scopeFor(raw, caller.userId);
    const source = sourceFor(body);
    let result, evidenceError;
    try {
      result = await loadInboundBillWorkFeed(payrollFilteredDb(raw, scope.payroll), {
        source, userId: caller.userId, floor: scope.floor, payrollExcluded: !scope.payroll.isSuper });
    } catch (error) { evidenceError = error; }
    // An evidence outage must not hide a concurrent access restriction. Stale
    // retention is allowed only after the final scope check also succeeds.
    const current = await scopeFor(raw, caller.userId);
    if (canonical(scope) !== canonical(current) || source !== sourceFor(body)) throw inboundWorkFeedError('Inbound bill permissions, source or history scope changed. Refresh this feed.');
    scopeVerified = true;
    if (evidenceError) throw evidenceError;
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > INBOUND_WORK_FEED_LIMITS.bytes) throw inboundWorkFeedError('Inbound bill evidence is too large. No partial feed was returned.', 413);
    return reply(result);
  } catch (error) {
    return reply(inboundWorkFeedUnavailable(error, { scopeInvalidated: !scopeVerified }), error?.inboundWorkFeedSafe ? error.status : 503);
  }
}
