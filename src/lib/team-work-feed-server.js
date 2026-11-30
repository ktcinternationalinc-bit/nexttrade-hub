import { isActiveUser } from './active-users';
import { loadUserPermissions, userHasPermission } from './server-permissions';
import { COST_ENTRY_PERMISSION, SHIPPING_QUOTE_READ_PERMISSIONS } from './work-feed-tasks';

const WORK_FEED_SOURCES = {
  bills: [['accounting.clickbooks.access'], ['bills.manage', 'bills.view']],
  wires: [['accounting.clickbooks.access'], ['wires.view', 'wires.prepare', 'wires.signoff', 'wires.send']],
  costs: [[COST_ENTRY_PERMISSION]],
  shipping: SHIPPING_QUOTE_READ_PERMISSIONS,
};

export function canReadWorkFeedSource(ctx, source) {
  if (!ctx?.role || ctx.readError) return false;
  if (source === 'invoices') {
    return ctx.isSuperAdmin || ctx.mp.Treasury === true || ctx.mp['View Financial Reports'] === true;
  }
  return WORK_FEED_SOURCES[source].every(group => group.some(permission => userHasPermission(ctx, permission)));
}

export function canShowWorkFeedSource(ctx, source) {
  return canReadWorkFeedSource(ctx, source) && (source !== 'shipping' || userHasPermission(ctx, 'orders.manage'));
}

export async function teamFeedScope(db, viewerId, subjectId) {
  if (typeof subjectId !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(subjectId)) {
    return { error: 'That work feed is unavailable.', status: 404 };
  }
  const [viewer, person] = await Promise.all([
    loadUserPermissions(db, viewerId),
    db.from('users').select('id, active, reports_to').eq('id', subjectId).maybeSingle(),
  ]);
  if (viewer.readError || person.error) return { error: 'Team access could not be verified.', status: 503 };
  if (!viewer.role || !isActiveUser(person.data) ||
      (!viewer.isSuperAdmin && person.data.reports_to !== viewerId)) {
    return { error: 'That work feed is unavailable.', status: 404 };
  }

  const subject = await loadUserPermissions(db, person.data.id);
  if (subject.readError || !subject.role) return { error: 'Team access could not be verified.', status: 503 };
  // The existing payroll scope hides bill records from staff and bank lines from staff without P&L.
  const useSubjectScope = viewer.isSuperAdmin || (!subject.isSuperAdmin &&
    userHasPermission(viewer, 'pnl.view') && !userHasPermission(subject, 'pnl.view'));
  return { viewer, subject, scopeId: useSubjectScope ? person.data.id : viewerId };
}

export async function teamFeedSourceScope(db, viewerId, subjectId, source) {
  const scope = await teamFeedScope(db, viewerId, subjectId);
  if (scope.error) return scope;
  if (!canReadWorkFeedSource(scope.viewer, source) || !canShowWorkFeedSource(scope.subject, source)) {
    return { error: 'This work feed source is unavailable.', status: 403 };
  }
  return scope;
}
