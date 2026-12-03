import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { teamFeedSourceScope } from '../../../../lib/team-work-feed-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { receiptsFeedConfig } from '../../../../lib/weight-check-feed-server';
import { readInboundMappingRequest } from '../../../../lib/profitability-inbound-mappings-server';
import { canonical } from '../../../../lib/weight-check';
import { INBOUND_WORK_FEED_LIMITS, inboundPayrollScopeKey, inboundWorkFeedError, inboundWorkFeedScope, inboundWorkFeedTier,
  inboundWorkFeedUnavailable, loadInboundBillWorkFeed } from '../../../../lib/inbound-bill-work-feed-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 120;
const reply = (body, status = 200) => Response.json(body, { status,
  headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization, Origin', 'X-Content-Type-Options': 'nosniff' } });

const PERSON = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

// feedFor undefined = the caller's own feed. Otherwise a manager's read-only look at
// one person's feed, through the existing team rule (super admin, or reports_to the
// caller): the lower tier of the two, the later history floor of the two, and the
// payroll scope the Bills team feed already uses.
async function scopeFor(db, userId, feedFor) {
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
  let tier = inboundWorkFeedTier(ctx), scopeId = userId, subject = null;
  if (!tier) throw inboundWorkFeedError('Inbound bill work needs KTC accounting with Bills: Manage and Warehouse check: View.', 403);
  if (feedFor !== undefined) {
    const team = await teamFeedSourceScope(raw, userId, feedFor, 'bills');
    if (team.error) throw inboundWorkFeedError(team.status === 503 ? 'Team access could not be verified.' : 'That work feed is unavailable.', team.status || 503);
    const theirs = inboundWorkFeedTier(team.subject);
    if (!theirs) throw inboundWorkFeedError('That work feed is unavailable.', 403);
    if (theirs === 'intake') tier = 'intake';
    scopeId = team.scopeId; subject = team.subject;
  }
  const payroll = await payrollBillScope(db, scopeId);
  if (payroll.error) throw inboundWorkFeedError('Payroll scope could not be verified.');
  const window = await windowFloorFor(db, ctx);
  if (window.error) throw inboundWorkFeedError('Permitted history could not be verified.');
  let floor = window.floor || null;
  if (subject) {
    const theirs = await windowFloorFor(db, subject);
    if (theirs.error) throw inboundWorkFeedError('Permitted history could not be verified.');
    if (theirs.floor && (!floor || theirs.floor > floor)) floor = theirs.floor;
  }
  // payroll_scope_key: which payroll rows are left out, as one opaque value that goes into the scope key.
  return { payroll, payroll_scope_key: inboundPayrollScopeKey(payroll), floor, tier, subject_id: subject ? feedFor : null };
}

function sourceFor(body) {
  const config = receiptsFeedConfig(process.env);
  if (config.error || !['nextrade-live', 'nextrade-staging'].includes(config.source)) throw inboundWorkFeedError('Warehouse source could not be verified.');
  if (body.source !== undefined && body.source !== config.source) throw inboundWorkFeedError('Warehouse source changed. Refresh this feed.', 409);
  return config.source;
}

export async function POST(request) {
  // verified = the scope this caller holds now, checked before and after the read.
  // A failed read still returns it, so a browser holding a list from an earlier,
  // wider scope (a switch taken away since) drops that list instead of keeping it.
  let verified = null;
  try {
    let body;
    try { body = await readInboundMappingRequest(request, ['list']); }
    catch (error) { throw inboundWorkFeedError('Provide a bounded inbound bill list request.', error.status === 413 ? 413 : 400); }
    const feedFor = Object.hasOwn(body, 'feed_for') ? body.feed_for : undefined;
    if (feedFor !== undefined && (typeof feedFor !== 'string' || !PERSON.test(feedFor))) throw inboundWorkFeedError('Name one person for a team work feed.', 400);
    if (Object.keys(body).some(field => !['action', 'user_id', 'source', 'feed_for'].includes(field))) throw inboundWorkFeedError('Unsupported inbound bill request fields.', 400);
    const caller = await verifiedCaller(request, body, createClient);
    if (caller.error) throw inboundWorkFeedError(caller.error, caller.status || 401);
    const raw = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const scope = await scopeFor(raw, caller.userId, feedFor);
    const source = sourceFor(body);
    let result, evidenceError;
    try {
      result = await loadInboundBillWorkFeed(payrollFilteredDb(raw, scope.payroll), {
        source, userId: caller.userId, floor: scope.floor, payrollExcluded: !scope.payroll.isSuper, payrollScopeKey: scope.payroll_scope_key,
        tier: scope.tier, subjectId: scope.subject_id });
    } catch (error) { evidenceError = error; }
    // An evidence outage must not hide a concurrent access restriction. Stale
    // retention is allowed only after the final scope check also succeeds.
    const current = await scopeFor(raw, caller.userId, feedFor);
    if (canonical(scope) !== canonical(current) || source !== sourceFor(body)) throw inboundWorkFeedError('Inbound bill permissions, source or history scope changed. Refresh this feed.');
    verified = { source, scope: inboundWorkFeedScope({ source, userId: caller.userId, floor: current.floor,
      payrollExcluded: !current.payroll.isSuper, payrollScopeKey: current.payroll_scope_key, tier: current.tier, subjectId: current.subject_id }) };
    if (evidenceError) throw evidenceError;
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > INBOUND_WORK_FEED_LIMITS.bytes) throw inboundWorkFeedError('Inbound bill evidence is too large. No partial feed was returned.', 413);
    return reply(result);
  } catch (error) {
    return reply(inboundWorkFeedUnavailable(error, verified ? { scopeInvalidated: false, ...verified } : { scopeInvalidated: true }), error?.inboundWorkFeedSafe ? error.status : 503);
  }
}
