import { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';

const route = '/api/accounting/preload-invoices';
const commonButton = 'px-3 py-1.5 rounded text-xs font-bold text-white disabled:opacity-50';

export function PreloadOrder({ id }) {
  return <a href={'/?order=' + encodeURIComponent(id)} target="_blank" rel="noopener noreferrer"
    className="font-bold text-sky-200 underline">Open order ↗</a>;
}

// Keep IDs, financial fields and the two references outside the editable payload.
// An approver without edit rights confirms only the stored revision.
export async function updatePreload(draft, action, header, items) {
  const body = { order_id: Number(draft.order_id), revision: Number(draft.revision), action };
  if (![body.order_id, body.revision].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new Error('Invalid draft number or revision. Refresh Drafts before continuing.');
  }
  if (header) {
    const { accounting_customer_id, invoice_date, due_date, notes, terms, shipping_terms, shipping_cost_estimate,
      markup_override_note, customer_does_trucking, customer_does_freight, customer_does_trucking_answered,
      customer_does_freight_answered, trucking_cost_estimate, freight_cost_estimate } = header;
    body.header = { accounting_customer_id, invoice_date, due_date, notes, terms, shipping_terms, shipping_cost_estimate,
      markup_override_note, customer_does_trucking, customer_does_freight, customer_does_trucking_answered,
      customer_does_freight_answered, trucking_cost_estimate, freight_cost_estimate };
    body.items = items.map(({ description, quantity, unit_price, sku, product_ref }) =>
      ({ description, quantity, unit_price, sku, product_ref }));
  }
  const response = await hubFetch(route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => null);
  const expected = { save: 'draft', confirm: 'confirmed' }[action];
  const row = result?.draft;
  if (!response.ok || !result?.ok || !row || Number(row.order_id) !== body.order_id || row.status !== expected ||
      (action === 'confirm' && !row.invoice_id)) {
    throw new Error(result?.error || 'Could not verify this change. Refresh Preload drafts and check the invoice before retrying.');
  }
  return row;
}

export function matchingDrafts(drafts, search, customerName) {
  const words = String(search || '').trim().toLowerCase().split(/\s+/);
  return drafts.filter(row => {
    const text = [row.invoice_number, row.release_number, row.order_id, row.stage, 'draft', row.warehouse_customer,
      customerName(row.header?.accounting_customer_id)].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export default function PreloadInvoicePanel({ version, viewer, data, onData, search, customerName, onOpen, busy, visible }) {
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    async function load() {
      try {
        const response = await hubFetch(route, { cache: 'no-store', signal: controller.signal });
        const result = await response.json();
        if (!response.ok || !result?.ok || !Array.isArray(result.drafts)) {
          throw new Error(result?.error || 'Could not load Preload drafts.');
        }
        if (current) onData({
          drafts: result.drafts.filter(row => row.status === 'draft' || row.status === 'review'),
          viewer, canWrite: result.canWrite === true, canConfirm: result.canConfirm === true, payersReady: result.who_pays_ready === true
        });
      } catch (err) {
        if (current) {
          onData(null);
          setError(err.message || 'Could not load Preload drafts.');
        }
      } finally {
        if (current) setLoading(false);
      }
    }
    load();
    return () => { current = false; controller.abort(); };
  }, [version, retry, viewer, onData]);

  if (!visible) return null;

  const drafts = data?.drafts || [];
  const shown = matchingDrafts(drafts, search, customerName);
  return (
    <section aria-label="Preload drafts" className="rounded-lg mb-3 border border-amber-700 bg-slate-900 text-slate-100 text-xs">
      <div className="px-3 py-2 flex items-center gap-3 flex-wrap">
        <h3 className="font-extrabold text-amber-200 text-sm">Drafts from Preload {data && '(' + (shown.length === drafts.length ? drafts.length : shown.length + ' of ' + drafts.length) + ')'}</h3>
        <span>Search by invoice, release or customer above. Only confirmed invoices count toward sales and balances.</span>
        <button type="button" className={commonButton + ' ml-auto bg-slate-700 hover:bg-slate-600'} disabled={loading || busy}
          onClick={() => setRetry(value => value + 1)}>{loading ? 'Loading…' : 'Refresh drafts'}</button>
      </div>
      {error && <div role="alert" className="pb-2 px-3 text-rose-200">{error} Use Refresh drafts to retry.</div>}
      {!loading && !error && !shown.length && <div className="pb-2 px-3">{drafts.length ? 'No drafts match your search.' : 'No open drafts from Preload.'}</div>}
      {!!shown.length && <div className="overflow-auto" style={{ maxHeight: '60vh' }}>
        <table className="w-full text-left">
          <thead className="sticky top-0 bg-slate-800 text-slate-200">
            <tr>{['Invoice #', 'Release #', 'Warehouse customer', 'Bill to', 'Status', 'Order', 'Action'].map(col =>
              <th key={col} className="px-3 py-2">{col}</th>)}</tr>
          </thead>
          <tbody>{shown.map(row => {
            const label = row.blocked_reason ? 'View' : data.canWrite ? 'Edit draft' : data.canConfirm ? 'Open draft' : 'View';
            return <tr key={row.order_id} className="border-t border-slate-700">
              <td className="px-3 py-2 font-bold">{row.invoice_number}</td>
              <td className="px-3 py-2">{row.release_number}</td>
              <td className="px-3 py-2">{row.warehouse_customer || '—'}</td>
              <td className="px-3 py-2">{row.header?.accounting_customer_id ? customerName(row.header.accounting_customer_id) : 'Unassigned'}</td>
              <td className="px-3 py-2 font-bold text-amber-200">Draft
                {row.blocked_reason && <div className="text-rose-200">{row.blocked_reason}</div>}</td>
              <td className="px-3 py-2"><PreloadOrder id={row.order_id} /></td>
              <td className="px-3 py-2"><button type="button" className={commonButton + ' bg-indigo-600 hover:bg-indigo-500'}
                disabled={loading || busy} onClick={() => onOpen(row)}>{label}</button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    </section>
  );
}
