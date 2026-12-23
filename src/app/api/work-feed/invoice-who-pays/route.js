// v55.83-AHT — Work Feed: KTC invoices from 16 Nov 2026 on that do not say who pays the trucking and the shipping, or the price KTC
// pays (Max, 14 Dec 2026: "put it on [the invoice maker's] feed to update those invoices from Nov 16"). Read only. The same rule as the invoice form
// and bill validation (src/lib/invoice-who-pays.js). A failed read is an error, never an empty list (an empty list would "resolve" work).
// Before sql/v55-83-AHT-invoice-who-pays.sql is run there is nowhere to save the answer: ready:false and no items.
import { createNoStoreClient as createClient } from '../../../../lib/no-store-db';
import { invoicePayersReady } from '../../../../lib/invoice-payer-readiness';
import { fetchAllPagesStrict } from '../../../../lib/paged-fetch';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { canShowWorkFeedSource, teamFeedSourceScope } from '../../../../lib/team-work-feed-server';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { WHO_PAYS_SINCE, PAYER_FIELDS, invoiceWhoPaysItems } from '../../../../lib/invoice-who-pays';

export const dynamic = 'force-dynamic';

const respond = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readIn(db, table, columns, key, ids) {
  let out = [];
  for (let i = 0; i < ids.length; i += 200) {
    const res = await db.from(table).select(columns).in(key, ids.slice(i, i + 200));
    if (res.error || !Array.isArray(res.data)) throw new Error(table + ' could not be read');
    out = out.concat(res.data);
  }
  return out;
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const caller = await verifiedCaller(request, body, createClient);
  if (caller.error) return respond({ error: caller.error }, caller.status);
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  try {
    let windowOf;
    if (body?.feed_for) {
      const scope = await teamFeedSourceScope(db, caller.userId, body.feed_for, 'invoice_who_pays');
      if (scope.error) return respond({ error: scope.error }, scope.status);
      windowOf = scope.viewer.isSuperAdmin ? scope.subject : scope.viewer;
    } else {
      const viewer = await loadUserPermissions(db, caller.userId);
      if (!canShowWorkFeedSource(viewer, 'invoice_who_pays')) {
        return respond({ error: 'Accounting Access and Invoices: Create or Edit are required.' }, 403);
      }
      windowOf = viewer;
    }
    const window = await windowFloorFor(db, windowOf);
    if (window.error) return respond({ error: window.error }, 503);

    if (!await invoicePayersReady(db)) return respond({ ok: true, ready: false, since: WHO_PAYS_SINCE, tasks: [] });

    const invoices = (await fetchAllPagesStrict((from, to) => db.from('accounting_invoices')
      .select('id, invoice_number, release_number, invoice_date, created_at, approval_status, record_status, accounting_customer_id')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).gte('created_at', WHO_PAYS_SINCE)
      .order('created_at').order('id').range(from, to)))
      .filter(invoice => (invoice.record_status || 'active') === 'active' &&
        (!window.floor || String(invoice.invoice_date || invoice.created_at || '').slice(0, 10) >= window.floor));
    const ids = invoices.map(invoice => invoice.id);
    const terms = ids.length ? await readIn(db, 'pl_invoice_terms', 'invoice_id,shipping_terms,' + PAYER_FIELDS, 'invoice_id', ids) : [];
    const termsById = Object.fromEntries(terms.map(row => [row.invoice_id, row]));
    const customerIds = [...new Set(invoices.map(invoice => invoice.accounting_customer_id).filter(Boolean))];
    const customers = customerIds.length ? await readIn(db, 'accounting_customers', 'id, company_name, contact_name', 'id', customerIds) : [];
    const names = Object.fromEntries(customers.map(c => [c.id, c.company_name || c.contact_name || '']));
    return respond({ ok: true, ready: true, since: WHO_PAYS_SINCE, checked: invoices.length, tasks: invoiceWhoPaysItems(invoices, termsById, names, window.floor || null) });
  } catch {
    return respond({ error: 'The invoice list could not be read. Press Refresh to try again.' }, 503);
  }
}
