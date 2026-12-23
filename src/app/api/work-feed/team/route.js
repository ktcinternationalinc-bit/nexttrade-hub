import { createNoStoreClient as createClient } from '../../../../lib/no-store-db'; // v55.83-YY — every read fresh (no Data Cache)
import { fetchAllPagesStrict } from '../../../../lib/paged-fetch';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { canReadWorkFeedSource, canShowWorkFeedSource, managedOrderFeedKeys, teamFeedScope } from '../../../../lib/team-work-feed-server';
import { verifiedCaller } from '../../../../lib/verified-caller';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

const respond = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request) {
  const caller = await verifiedCaller(request, {}, createClient);
  if (caller.error) return respond({ error: caller.error }, caller.status);

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const subjectId = new URL(request.url).searchParams.get('user');
  try {
    if (subjectId) {
      const scope = await teamFeedScope(db, caller.userId, subjectId);
      if (scope.error) return respond({ error: scope.error }, scope.status);
      const { viewer, subject } = scope;
      const both = source => canReadWorkFeedSource(viewer, source) && canShowWorkFeedSource(subject, source);
      const canBills = both('bills');
      const canWires = both('wires');
      const canInvoices = both('invoices');
      const canCosts = both('costs');
      const canShipping = both('shipping');
      const canWhoPays = both('invoice_who_pays'); // v55.83-AHT
      const orderKeys = managedOrderFeedKeys(viewer, subject);
      const subjectHas = permission => userHasPermission(subject, permission);
      return respond({ access: {
        canBills, canWires, canInvoices, canCosts, canShipping, canWhoPays, orderKeys,
        any: canBills || canWires || canInvoices || canCosts || canShipping || canWhoPays || orderKeys.length > 0,
        perms: {
          bills: canBills && subjectHas('bills.manage'),
          prepare: canWires && subjectHas('wires.prepare'),
          signoff: canWires && subjectHas('wires.signoff'),
          send: canWires && subjectHas('wires.send'),
        },
      } });
    }

    const viewer = await loadUserPermissions(db, caller.userId);
    if (!viewer.role || viewer.readError) return respond({ error: 'Team access could not be verified.' }, 503);
    const people = await fetchAllPagesStrict((from, to) => {
      const query = db.from('users').select('id, name, email').eq('active', true).neq('id', caller.userId);
      if (!viewer.isSuperAdmin) query.eq('reports_to', caller.userId);
      return query.order('name').order('id').range(from, to);
    });
    return respond({ people: people.map(person => ({ id: person.id, name: person.name || person.email || person.id })) });
  } catch {
    return respond({ error: 'Team work feeds are temporarily unavailable.' }, 503);
  }
}
