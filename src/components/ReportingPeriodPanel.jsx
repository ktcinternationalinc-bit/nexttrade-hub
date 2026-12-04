'use client';
import React, { useEffect, useRef, useState } from 'react';
import { LockKeyhole, LockKeyholeOpen, RefreshCw, Download, Eye } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { bankSessionHeaders } from '../lib/bank-visibility-client';

function previousMonth() { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); }
const amount = value => value == null ? 'Unknown' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value / 100);
export function FrozenReportSummary({ document }) {
  if (!document) return null;
  const totals = document.report.profitability.totals;
  return <div className="space-y-3">
    <dl className="grid grid-cols-2 md:grid-cols-4 gap-3">
      {Object.entries(totals).filter(([key, value]) => key.endsWith('_cents') && (value === null || typeof value === 'number')).map(([key, value]) =>
        <div key={key}><dt className="text-xs text-slate-600">{key.replace(/_cents$/, '').replaceAll('_', ' ')}</dt><dd className="font-semibold tabular-nums">{amount(value)}</dd></div>)}
    </dl>
    <div role="note" className="border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      Management reporting only. Historical coverage and source completeness are unverified. This is not reconciled books or a tax-ready close.
    </div>
    <details><summary className="cursor-pointer text-sm font-semibold">Saved qualifications ({document.assurance.gaps.length})</summary>
      <ul className="list-disc pl-5 text-xs">{document.assurance.gaps.map(gap => <li key={gap}>{gap.replaceAll('_', ' ')}</li>)}</ul>
    </details>
    <details><summary className="cursor-pointer text-sm font-semibold">Saved source evidence and selections</summary>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all border p-2 text-xs">{JSON.stringify(document.report, null, 2)}</pre>
    </details>
  </div>;
}
export default function ReportingPeriodPanel() {
  const [month, setMonth] = useState(previousMonth), [status, setStatus] = useState(null), [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState(null), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const sequence = useRef(0), inFlight = useRef(false);
  async function post(body) {
    const response = await fetch('/api/accounting/reporting-periods', { method: 'POST', headers: await bankSessionHeaders(supabase, true), body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || 'The reporting action was not confirmed. Refresh history.');
    return data;
  }
  async function load(m = month) {
    const id = ++sequence.current; setBusy(true); setError(''); setPreview(null); setSelected(null);
    try { const data = await post({ action: 'status', month: m }); if (id === sequence.current) setStatus(data); }
    catch (e) { if (id === sequence.current) { setStatus(null); setError(e.message); } }
    finally { if (id === sequence.current) setBusy(false); }
  }
  useEffect(() => { setReason(''); setStatus(null); load(month); return () => { sequence.current++; }; }, [month]); // eslint-disable-line react-hooks/exhaustive-deps
  async function read(action, extra = {}) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(''); const id = ++sequence.current;
    try {
      const data = await post({ action, month, ...extra });
      if (id !== sequence.current) return;
      if (action === 'preview') { setPreview(data); setSelected(null); }
      else if (action === 'detail') { setSelected(data.event); setPreview(null); }
      else setStatus(old => ({ ...old, events: [...old.events, ...data.events], next_before_revision: data.next_before_revision }));
    } catch (e) { if (id === sequence.current) { setPreview(null); setError(e.message); } }
    finally { inFlight.current = false; if (id === sequence.current) setBusy(false); }
  }
  async function change(action) {
    if (inFlight.current || reason.trim().length < 10) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      await post({ action, month, expected_revision: status.revision, request_id: crypto.randomUUID(), reason: reason.trim(),
        ...(action === 'freeze' ? { preview_hash: preview.preview_hash } : {}) });
      setReason(''); await load(month);
    } catch (e) { setPreview(null); setStatus(null); setError(e.message + ' Refresh history before another action.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const document = selected?.document || preview?.document || (status?.state === 'frozen' ? status.current?.document : null);
  function download() {
    const saved = selected || status?.current;
    const data = saved?.document ? saved : preview;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = window.document.createElement('a'); a.href = url; a.download = 'KTC-management-' + month + '-evidence.json'; a.click(); URL.revokeObjectURL(url);
  }
  const button = 'inline-flex items-center gap-2 border border-slate-400 rounded px-3 py-2 text-sm disabled:opacity-50';
  return <section aria-label="Management reporting freeze" className="bg-white text-slate-950 border-b border-slate-300 p-4 space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="text-lg font-semibold">Management reporting freeze</h2>
      <span className="text-sm">KTC / USD</span>
      <label className="text-sm">Month <input aria-label="Reporting month" type="month" value={month} disabled={busy} onChange={e => { if (e.target.value) setMonth(e.target.value); }} className="border rounded p-2" /></label>
      <button className={button} disabled={busy} onClick={() => load()} title="Refresh reporting history"><RefreshCw size={16} />Refresh</button>
      <span role="status" className="text-sm font-semibold">{busy ? 'Loading' : status ? (status.state === 'frozen' ? 'Frozen management report' : 'Open reporting period') : 'Unavailable'}</span>
    </div>
    <p className="text-sm text-slate-600">Source books remain editable. Reopening preserves every earlier report and its audit evidence. Super-admin only.</p>
    {error && <div role="alert" className="text-sm text-red-800">{error}</div>}
    {status && <div className="flex flex-wrap gap-3 items-end">
      {status.state === 'open' && <button className={button} disabled={busy} onClick={() => read('preview')}><Eye size={16} />Preview current report</button>}
      {(preview || status.state === 'frozen') && <><label className="flex-1 min-w-48 text-sm">Audit reason<textarea aria-label="Audit reason" value={reason} maxLength={1000} disabled={busy} onChange={e => setReason(e.target.value)} className="block border rounded p-2 w-full" /></label>
        <button className={button} disabled={busy || reason.trim().length < 10} onClick={() => change(status.state === 'frozen' ? 'reopen' : 'freeze')}>
          {status.state === 'frozen' ? <LockKeyholeOpen size={16} /> : <LockKeyhole size={16} />}{status.state === 'frozen' ? 'Reopen reporting period' : 'Freeze unverified management report'}
        </button></>}
    </div>}
    {document && <><h3 className="text-sm font-semibold">{preview ? 'Current as-of preview (not saved)' : 'Immutable saved revision ' + (selected?.revision || status.current.revision)}</h3><FrozenReportSummary document={document} /><button className={button} onClick={download} title="Download saved report evidence"><Download size={16} />Evidence JSON</button></>}
    {!!status?.events?.length && <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr><th>Revision</th><th>Action</th><th>Recorded at</th><th>Actor</th><th>Reason</th><th /></tr></thead><tbody>
      {status.events.map(event => <tr key={event.revision} className="border-t"><td className="p-2">{event.revision}</td><td>{event.action}</td><td>{event.recorded_at}</td><td className="max-w-40 break-all">{event.actor_auth_id}</td><td className="max-w-72 break-words">{event.reason}</td><td>{event.action === 'freeze' && <button title="View immutable saved report" aria-label={'View revision ' + event.revision} disabled={busy} onClick={() => read('detail', { revision: event.revision })}><Eye size={18} /></button>}</td></tr>)}
    </tbody></table>{status.next_before_revision && <button className={button} disabled={busy} onClick={() => read('status', { before_revision: status.next_before_revision })}>Earlier history</button>}</div>}
  </section>;
}
