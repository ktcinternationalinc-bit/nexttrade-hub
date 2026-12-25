'use client';

import React, { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { todayET } from '../lib/et-time';
import { moneyCur } from '../lib/bill-payments-report';

const cards = [
  { key: 'confirmed', label: 'Confirmed paid & validated', tone: 'border-emerald-200 bg-emerald-50 text-emerald-950' },
  { key: 'due', label: 'Still owed to vendor', tone: 'border-amber-200 bg-amber-50 text-amber-950' },
  { key: 'over', label: 'Overpaid on bills', tone: 'border-violet-200 bg-violet-50 text-violet-950' },
  { key: 'paid', label: 'Total paid', tone: 'border-blue-200 bg-blue-50 text-blue-950' },
];

export default function WireVendorBalances({ rtmOnly = false, onOpenBill, initial }) {
  const today = todayET();
  const [asOf, setAsOf] = useState(initial?.asOf || today);
  const [since, setSince] = useState(initial?.since || '');
  const [request, setRequest] = useState({ asOf, since });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [vendor, setVendor] = useState(initial?.vendor || '');
  const [metric, setMetric] = useState(initial?.metric || 'confirmed');

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    (async () => {
      try {
        const response = await hubFetch('/api/accounting/bills', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'wire_vendor_balances', rtm_only: rtmOnly, as_of: request.asOf, since: request.since }),
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.error || 'Vendor totals could not be loaded.');
        if (!controller.signal.aborted) setData(result);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message || 'Vendor totals could not be loaded.');
      }
    })();
    return () => controller.abort();
  }, [request, rtmOnly]);

  const group = data?.groups.find(item => item.key === vendor) || data?.groups.find(item => item.totals.confirmed > 0) || data?.groups[0];
  const selected = cards.find(card => card.key === metric);
  const rows = group?.bills.filter(bill => bill.contributions[metric] > 0) || [];
  const money = amount => moneyCur(amount / 100, group.currency);
  const input = 'block mt-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-slate-900';

  return <section aria-label="Vendor balances and paid bills" className="nt-paper rounded-xl border border-slate-200 p-4 text-slate-900">
    <h3 className="mb-2 text-sm font-bold">Vendor balances and paid bills</h3>
    <form className="mb-2 flex flex-wrap items-end gap-3 text-xs" onSubmit={event => {
      event.preventDefault();
      setRequest({ asOf, since });
    }}>
      <label>Balances as of
        <input type="date" required min={data?.floor || undefined} max={today} value={asOf} onChange={event => setAsOf(event.target.value)} className={input} />
      </label>
      <label>Total paid since
        <input type="date" min={data?.floor || undefined} max={asOf || today} value={since} onChange={event => setSince(event.target.value)} className={input} />
      </label>
      <button type="submit" className="rounded bg-slate-800 px-3 py-2 font-bold text-white">Show</button>
    </form>
    {error ? <p role="alert" className="text-xs text-red-800">{error}</p> :
      !data ? <p role="status" className="text-xs">Loading vendor balances…</p> :
      <>
        <p className="mb-3 text-xs text-slate-600">
          {rtmOnly ? 'RTM bills and payments. ' : ''}
          Balances use current bill records and payments through {data.asOf}. Total paid {data.since ? `starts on ${data.since}.` : 'includes all available payment history through that date.'}
          {data.floor && ` Your history starts on ${data.floor}.`}
        </p>
        {group ? <>
          <label className="mb-3 block text-xs font-semibold">Vendor
            <select className={`${input} max-w-full`} value={group.key} onChange={event => setVendor(event.target.value)}>
              {data.groups.map(item => <option key={item.key} value={item.key}>{item.vendor} · {item.currency}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {cards.map(card => <button key={card.key} type="button" aria-pressed={card.key === metric}
              onClick={() => setMetric(card.key)}
              className={`rounded-lg border p-3 text-left ${card.tone} ${card.key === metric ? 'ring-2 ring-slate-500' : ''}`}>
              <span className="block text-xs font-semibold">{card.label}</span>
              <span className="block text-lg font-bold tabular-nums">{money(group.totals[card.key])}</span>
            </button>)}
          </div>
          <h4 className="mb-1 mt-4 text-xs font-bold">{selected.label} · {group.vendor} · {rows.length} {rows.length === 1 ? 'bill' : 'bills'}</h4>
          {rows.length ? <div className="max-h-96 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200"><th scope="col" className="p-2">Bill / release</th><th scope="col" className="p-2">Bill date</th><th scope="col" className="p-2">Status</th><th scope="col" className="p-2 text-right">Bill amount</th><th scope="col" className="p-2">Payments</th><th scope="col" className="p-2 text-right">{selected.label}</th></tr></thead>
              <tbody>{rows.map(bill => {
                const payments = bill.payments.filter(payment =>
                  (metric !== 'paid' || !data.since || payment.date >= data.since) && (metric !== 'confirmed' || payment.confirmed));
                const title = bill.number || 'Bill without number';
                return <tr key={bill.id} className="border-b border-slate-100 align-top">
                  <td className="p-2">{onOpenBill ? <button type="button" className="font-semibold text-blue-800 underline" onClick={() => onOpenBill(
                    { id: bill.id, bill_number: bill.number, title: bill.number || group.vendor },
                    { ...request, vendor: group.key, metric },
                  )}>{title}</button> : title}{bill.release && <div>{bill.release}</div>}</td>
                  <td className="whitespace-nowrap p-2">{bill.date || '—'}</td>
                  <td className="p-2">{bill.disputed ? 'Disputed' : bill.validated ? 'Validated' : 'Awaiting validation'}</td>
                  <td className="whitespace-nowrap p-2 text-right">{bill.total == null ? '—' : money(bill.total)}{bill.credit > 0 && <div>{money(bill.credit)} credit</div>}</td>
                  <td className="p-2">{payments.length ? payments.map((payment, index) => <div key={index}>{payment.date} · {money(payment.amount)}{payment.confirmed ? ' · Confirmed' : ' · Recorded'}</div>) : '—'}</td>
                  <td className="p-2 text-right font-semibold tabular-nums">{money(bill.contributions[metric])}</td>
                </tr>;
              })}</tbody>
            </table>
          </div> : <p className="text-xs text-slate-600">No bills contribute to this amount.</p>}
        </> : <p className="text-xs text-slate-600">No vendor balances or payments in this view.</p>}
      </>}
  </section>;
}
