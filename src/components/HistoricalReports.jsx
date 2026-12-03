'use client';

import { useState } from 'react';
import { todayET } from '../lib/et-time';
import { HISTORICAL_TEMPLATES } from '../lib/historical-report';
import { hubFetch } from '../lib/hub-fetch';

const inputClass = 'rounded-md border border-white/15 bg-transparent px-2 py-1 text-sm';
const buttonClass = 'rounded-md border border-white/20 px-2 py-1 text-xs font-semibold disabled:opacity-40';
const cellClass = 'px-2 py-1.5 text-left';
const summaryPageSize = 50;
const detailPageSize = 50;

export function HistoricalReportTemplates({ onReport }) {
  const today = todayET();
  const [template, setTemplate] = useState('customers_weight');
  const [from, setFrom] = useState('2021-01-01');
  const [to, setTo] = useState(today);
  const [period, setPeriod] = useState(HISTORICAL_TEMPLATES[template].period);
  const [warehouse, setWarehouse] = useState('all');
  const [groupFilter, setGroupFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const hasWarehouse = template !== 'customers_paid' && template !== 'nextrade_expenses';

  async function run(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const response = await hubFetch('/api/ai/reports', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ historical_report: { template, date_from: from, date_to: to, period, warehouse: hasWarehouse ? warehouse : 'all', group_filter: groupFilter } }),
      });
      const data = await response.json();
      if (!response.ok || data.ok !== true || !data.historical_reports?.length) throw new Error(data.error || 'The report could not be loaded.');
      onReport(data.historical_reports);
    } catch (failure) {
      setError(failure.message || 'The report could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <details className="mx-2 mb-2 rounded-lg border border-white/15 p-2">
      <summary className="cursor-pointer text-sm font-semibold">Historical report templates</summary>
      <form onSubmit={run} className="mt-2 flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs">Report<select value={template} className={inputClass} onChange={event => {
          setTemplate(event.target.value);
          setPeriod(HISTORICAL_TEMPLATES[event.target.value].period);
          setGroupFilter('');
        }}>
          {Object.entries(HISTORICAL_TEMPLATES).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
        </select></label>
        <label className="grid gap-1 text-xs">From<input required type="date" min="2021-01-01" max={to} value={from} className={inputClass} onChange={event => setFrom(event.target.value)} /></label>
        <label className="grid gap-1 text-xs">Through<input required type="date" min={from} max={today} value={to} className={inputClass} onChange={event => setTo(event.target.value)} /></label>
        <label className="grid gap-1 text-xs">Group by<select value={period} className={inputClass} onChange={event => setPeriod(event.target.value)}>
          <option value="overall">Entire period</option><option value="year">Year</option><option value="month">Month</option>
        </select></label>
        {hasWarehouse && <label className="grid gap-1 text-xs">Warehouse<select value={warehouse} className={inputClass} onChange={event => setWarehouse(event.target.value)}>
          <option value="all">Canada and Texas</option><option value="Canada">Canada</option><option value="Texas">Texas</option>
        </select></label>}
        <label className="grid gap-1 text-xs">{template === 'inbound_products' ? 'Product' : template === 'nextrade_expenses' ? 'Category' : 'Customer'}
          <input className={inputClass} placeholder="All" maxLength={100} value={groupFilter} onChange={event => setGroupFilter(event.target.value)} />
        </label>
        <button disabled={loading} className={buttonClass} type="submit">{loading ? 'Loading report…' : 'Run report'}</button>
      </form>
      {error && <p className="mt-2 text-sm" role="alert">{error}</p>}
    </details>
  );
}

function csvCell(value) {
  const text = String(value ?? '');
  const safe = typeof value === 'string' && /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadCsv(name, rows) {
  const url = URL.createObjectURL(new Blob(['\ufeff', rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function Pages({ page, count, onChange }) {
  if (count < 2) return null;
  return <div className="my-2 flex items-center gap-2 text-xs">
    <button type="button" className={buttonClass} disabled={page === 0} onClick={() => onChange(page - 1)}>Previous</button>
    <span>Page {page + 1} of {count}</span>
    <button type="button" className={buttonClass} disabled={page + 1 >= count} onClick={() => onChange(page + 1)}>Next</button>
  </div>;
}

export function HistoricalReportResult({ report }) {
  const { filters, rows, notes, familyRows } = report;
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(null);
  const [detailPage, setDetailPage] = useState(0);
  const ranked = filters.template.startsWith('customers_');
  const annualInbound = filters.template === 'inbound_products' && filters.period === 'year';
  const format = value => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  const detailValue = amount => filters.unit === 'shipments' ? amount : amount / 100;
  const summaryName = `${filters.template}-${filters.from}-${filters.to}.csv`;

  return <section className="mt-3 rounded-lg border border-white/15 p-2 text-sm" aria-label={filters.label}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-semibold">{filters.label}</h3><p className="text-xs">{filters.from} to {filters.to}{filters.warehouse === 'all' ? '' : ` · ${filters.warehouse}`}{filters.groupFilter ? ` · ${filters.groupFilter}` : ''}</p></div>
      {!!rows.length && <button type="button" className={buttonClass} onClick={() => downloadCsv(summaryName, [
        ['Period', ...(ranked ? ['Rank'] : []), 'Group', 'Warehouse', filters.unit, ...(annualInbound ? ['Observed change from prior year (%)'] : [])],
        ...rows.map(row => [row.period, ...(ranked ? [row.rank] : []), row.label, row.warehouse, row.amount, ...(annualInbound ? [row.yearChange] : [])]),
        [], ['Coverage'], ...notes.map(note => [note]),
      ])}>Download CSV</button>}
    </div>
    <ul className="my-2 list-disc space-y-1 pl-4 text-xs">{notes.map(note => <li key={note}>{note}</li>)}</ul>
    {!!familyRows.length && <details className="my-2 text-xs"><summary className="cursor-pointer font-semibold">Seconds + thirds vs. other products</summary>
      <div className="overflow-x-auto"><table className="w-full">
        <thead><tr>{['Period', 'Warehouse', 'Seconds + thirds (lb)', 'Other products (lb)'].map(heading => <th scope="col" key={heading} className={cellClass}>{heading}</th>)}</tr></thead>
        <tbody>{familyRows.map(row => <tr key={`${row.period}-${row.warehouse}`} className="border-t border-white/10">
          <td className={cellClass}>{row.period}</td><td className={cellClass}>{row.warehouse}</td><td className={cellClass}>{format(row.combined)}</td><td className={cellClass}>{format(row.other)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
    {!rows.length ? <p className="text-xs">No qualifying records in this date range.</p> : <>
      <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead><tr>{['Period', ...(ranked ? ['Rank'] : []), 'Group', ...(filters.template === 'inbound_products' ? ['Warehouse'] : []), filters.unit, ...(annualInbound ? ['Observed change vs. prior year'] : [])].map(heading => <th scope="col" key={heading} className={cellClass}>{heading}</th>)}</tr></thead>
        <tbody>{rows.slice(page * summaryPageSize, (page + 1) * summaryPageSize).map(row => <tr key={`${row.period}-${row.warehouse}-${row.label}`} className="border-t border-white/10">
          <td className={cellClass}>{row.period}</td>{ranked && <td className={cellClass}>{row.rank}</td>}
          <td className={cellClass}><button className="text-left underline" type="button" aria-expanded={selected === row} onClick={() => { setSelected(selected === row ? null : row); setDetailPage(0); }}>{row.label}</button></td>
          {filters.template === 'inbound_products' && <td className={cellClass}>{row.warehouse}</td>}<td className={cellClass}>{format(row.amount)}</td>
          {annualInbound && <td className={cellClass}>{row.yearChange == null ? '—' : `${format(row.yearChange)}%`}</td>}
        </tr>)}</tbody>
      </table></div>
      <Pages page={page} count={Math.ceil(rows.length / summaryPageSize)} onChange={next => { setPage(next); setSelected(null); }} />
    </>}
    {selected && <section className="mt-2 rounded border border-white/15 p-2" aria-label={`Source records for ${selected.label}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold">{selected.label} · {selected.period} · {selected.items.length} source records</h4>
        <button type="button" className={buttonClass} onClick={() => downloadCsv(`detail-${summaryName}`, [
          ['Date or month', 'Reference', 'Warehouse', 'Source', filters.unit],
          ...selected.items.map(item => [item.date, item.reference, item.warehouse, item.source, detailValue(item.amount)]),
        ])}>Download detail CSV</button>
      </div>
      <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead><tr>{['Date or month', 'Reference', 'Warehouse', 'Source', filters.unit].map(heading => <th scope="col" key={heading} className={cellClass}>{heading}</th>)}</tr></thead>
        <tbody>{selected.items.slice(detailPage * detailPageSize, (detailPage + 1) * detailPageSize).map((item, index) => <tr key={index} className="border-t border-white/10">
          <td className={cellClass}>{item.source === 'NT Warehouse monthly grade totals' ? item.date.slice(0, 7) : item.date}</td>
          <td className={cellClass}>{item.reference}</td><td className={cellClass}>{item.warehouse}</td><td className={cellClass}>{item.source}</td><td className={cellClass}>{format(detailValue(item.amount))}</td>
        </tr>)}</tbody>
      </table></div>
      <Pages page={detailPage} count={Math.ceil(selected.items.length / detailPageSize)} onChange={setDetailPage} />
    </section>}
  </section>;
}
