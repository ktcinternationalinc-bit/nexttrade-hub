'use client';

import React, { useEffect, useId, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';

const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', timeZoneName: 'short', year: 'numeric',
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
});

function valueText(value) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (value === '' || value == null) return 'Not set';
  return String(value);
}

function isEntry(event) {
  return typeof event?.action === 'string' && (event.actor == null || typeof event.actor === 'string') &&
    (event.reason == null || typeof event.reason === 'string') &&
    (event.changes == null || (Array.isArray(event.changes) && event.changes.every(c => typeof c?.field === 'string')));
}

function Entry({ event }) {
  const at = new Date(event.at);
  return (
    <li className="py-3 first:pt-0 last:pb-0 break-words">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <strong className="text-slate-100">{event.action}</strong>
        {event.at && Number.isFinite(at.getTime()) &&
          <time dateTime={at.toISOString()} className="text-[11px] text-slate-400">{eastern.format(at)}</time>}
      </div>
      <div className="mt-0.5 text-sky-200">{event.actor || 'Unknown user'}</div>
      {!!event.changes?.length && (
        <dl className="mt-2 space-y-1.5">
          {event.changes.map((change, i) => (
            <div key={i} className="sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] sm:gap-2">
              <dt className={'font-semibold text-slate-300' + (i === 0 ? ' sm:pt-4' : '')}>{change.field}</dt>
              {change.restricted ? <dd className="text-slate-300">Values restricted</dd> :
              <dd className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-2 whitespace-pre-wrap">
                <span className="text-slate-400"><span className={i ? 'sr-only' : 'block text-[10px] font-bold uppercase tracking-wide'}>Before </span>{valueText(change.before)}</span>
                <span aria-hidden="true" className={'text-slate-500' + (i === 0 ? ' pt-4' : '')}>→</span>
                <span className="text-slate-100"><span className={i ? 'sr-only' : 'block text-[10px] font-bold uppercase tracking-wide text-slate-400'}>After </span>{valueText(change.after)}</span>
              </dd>}
            </div>
          ))}
        </dl>
      )}
      {event.reason && <p className="mt-2 whitespace-pre-wrap text-slate-300"><strong>Reason</strong> {event.reason}</p>}
    </li>
  );
}

function HistoryPanel({ source }) {
  const panelId = useId();
  const [page, setPage] = useState(null);

  useEffect(() => {
    if (!page?.loading) return;
    const controller = new AbortController();
    const cursor = page.cursor == null ? '' : '&cursor=' + encodeURIComponent(page.cursor);
    // A close, a different document or a new request supersedes this page.
    function finish(next) {
      if (!controller.signal.aborted) setPage(current => current === page ? next : current);
    }
    async function load() {
      try {
        const response = await hubFetch(source + cursor, { method: 'GET', cache: 'no-store', signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data?.ok || !Array.isArray(data.events) || !data.events.every(isEntry)) {
          const error = typeof data?.error === 'string' && data.error || 'Could not load invoice history.';
          finish({ ...page, loading: false, error });
          return;
        }
        finish({ events: page.events.concat(data.events), cursor: data.nextCursor, loading: false });
      } catch {
        finish({ ...page, loading: false, error: 'Could not load invoice history.' });
      }
    }
    load();
    return () => controller.abort();
  }, [source, page]);

  return (
    <section className="my-3 rounded-lg border border-slate-600 bg-slate-900 text-xs text-slate-200 print:hidden">
      <button type="button" aria-expanded={!!page} aria-controls={panelId}
        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left font-bold hover:bg-slate-800"
        onClick={() => setPage(page ? null : { events: [], cursor: null, loading: true })}>
        History
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" className={page ? 'rotate-180' : ''}>
          <path d="M3 6L8 11L13 6" stroke="currentColor" strokeWidth="2" fill="none" />
        </svg>
      </button>
      <div id={panelId} hidden={!page} className="max-h-72 overflow-y-auto border-t border-slate-700 p-3">
        {page && <>
          {!!page.events.length && <ol className="divide-y divide-slate-700">
            {page.events.map((event, i) => <Entry key={i} event={event} />)}
          </ol>}
          {page.loading ? <p role="status">Loading history…</p> : <>
            {page.error ? <p role="alert" className="text-rose-200">{page.error}</p>
              : !page.events.length && <p>No changes recorded yet.</p>}
            {(page.error || page.cursor != null) &&
              <button type="button" className="mt-2 rounded bg-slate-700 px-3 py-1.5 font-semibold text-white hover:bg-slate-600"
                onClick={() => setPage({ ...page, loading: true, error: '' })}>
                {page.error ? 'Retry' : 'Load older'}
              </button>}
          </>}
        </>}
      </div>
    </section>
  );
}

export default function InvoiceHistory({ invoiceId, orderId }) {
  if (!invoiceId && !orderId) return null;
  const query = invoiceId ? 'invoice_id=' + encodeURIComponent(invoiceId) : 'order_id=' + encodeURIComponent(orderId);
  return <HistoryPanel key={query} source={'/api/accounting/invoice-history?' + query} />;
}
