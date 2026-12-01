'use client';

import React, { useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { COST_ENTRY_UNITS } from '../lib/profitability-work-feed';

export default function CostEntryForm({ task, userId, onSaved, onCancel }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const { kind, per, part, lines, releases } = task.entry;
  const [line, setLine] = useState(lines?.length === 1 ? lines[0].id : '');
  const [weights, setWeights] = useState({});
  const isUnit = kind === 'unit';
  const isSplit = kind === 'release_split';
  const selectedLine = isSplit ? lines.find(source => source.id === line) : null;
  const canSave = isSplit ? selectedLine?.pounds > 0 && releases.length > 1 && releases.every(release => selectedLine.saved[release.key] !== undefined || weights[release.key]?.trim()) : value.trim() && (kind !== 'supplier' || line);
  const label = isUnit ? 'Unit' : kind === 'supplier' ? 'Supplier cost per ' + per + ' (USD)' : (part === 'freight' ? 'Shipping cost' : 'Trucking cost') + ' (USD)';

  async function save(event) {
    event.preventDefault();
    if (busy || !canSave) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await hubFetch('/api/accounting/profitability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cost_work_save', user_id: userId, task: task.key, ...(isSplit ? { line, pounds: weights } : isUnit ? { unit: value } : { amount: value, line }) }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'The entry could not be saved.');
      onSaved();
    } catch (error) {
      setMessage(error.message || 'The entry could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={save} className="nt-paper w-full space-y-3 p-4" aria-label={task.title}>
    {(kind === 'supplier' || isSplit) && <label className="block font-semibold">
      Product line
      <select className="nt-light ml-3 max-w-full rounded border p-2" required value={line} onChange={event => { setLine(event.target.value); setWeights({}); }}>
        <option value="">Choose a product line</option>
        {(lines || []).map(source => <option key={source.id} value={source.id}>{[source.date, source.invoice && 'Invoice ' + source.invoice, source.release, source.product].filter(Boolean).join(' · ')}</option>)}
        {kind === 'supplier' && lines?.length > 1 && <option value="all">All listed lines at the same cost</option>}
      </select>
    </label>}
    {isSplit ? selectedLine && (selectedLine.pounds > 0 ? <fieldset className="space-y-2">
      <legend className="font-semibold">{selectedLine.pounds.toLocaleString()} lb to allocate</legend>
      {releases.map(({ key, raw }) => <label className="block" key={key}>
        {raw} (lb)
        <input className="nt-light ml-3 rounded border p-2" type="number" inputMode="decimal" min="0" step="any" required
          value={selectedLine.saved[key] ?? weights[key] ?? ''} readOnly={selectedLine.saved[key] !== undefined}
          onChange={event => setWeights({ ...weights, [key]: event.target.value })} />
      </label>)}
    </fieldset> : <p>Set the product line’s unit before splitting its weight.</p>) : <label className="block font-semibold">
      {label}
      {isUnit
        ? <select className="nt-light ml-3 rounded border p-2" required value={value} onChange={event => setValue(event.target.value)}>
            <option value="">Choose a unit</option>
            {COST_ENTRY_UNITS.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        : <input className="nt-light ml-3 rounded border p-2" required type="number" inputMode="decimal" min={kind === 'supplier' ? 0.000001 : 0} step="any"
            value={value} onChange={event => setValue(event.target.value)} />}
    </label>}
    {message && <p role="alert" style={{ color: '#991b1b' }}>{message}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="submit" className="rounded px-3 py-2 font-semibold" style={{ background: '#0f172a', color: '#fff' }} disabled={busy || !canSave}>{busy ? 'Saving…' : 'Save entry'}</button>
      <button type="button" className="rounded border px-3 py-2 font-semibold" style={{ color: '#0f172a' }} disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
