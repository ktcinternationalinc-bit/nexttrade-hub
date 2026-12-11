'use client';
// The Settle bucket card (Max, 11 Dec 2026: "paid in separate settle bucket that only super admin sees with amounts we placed when
// settling ... will be its own card"; "only the super admin or those with permission can see it"). Accounting Dashboard, section A.
// Every invoice settled now, with the settle amount typed when it was settled, added up — one total per currency (US dollars and
// Egyptian pounds are never added together). Click the card: the list (date, invoice, release, customer, invoice total, balance
// left when settled, settle amount, note, who). Click an invoice number: the invoice opens.
// The amounts come only from /api/accounting/invoice-settle (action 'bucket'), which answers the super admin and people with the
// "Mark invoices settled 🔒" switch, and nobody else. Outside the tax reports and the books: nothing here is a payment.
import React, { useState, useEffect } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { SETTLED_COLOURS } from '../lib/invoice-settled';
import InvoicePeek from './InvoicePeek';

function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function sym(cur) { return cur === 'USD' ? '$' : (cur + ' '); }

export default function SettleBucketCard(props) {
  var s1 = useState(null); var data = s1[0]; var setData = s1[1];
  var s2 = useState(false); var open = s2[0]; var setOpen = s2[1];
  var s3 = useState(null); var peek = s3[0]; var setPeek = s3[1];
  var s4 = useState(0); var n = s4[0]; var setN = s4[1];
  // Max 11 Dec 2026 (board rule 8): one bucket per business — USA or Egypt, never both in one list or one total
  var business = props.business === 'EG' ? 'EG' : 'US';
  var bizWord = business === 'EG' ? 'Egypt' : 'USA';

  useEffect(function () {
    var alive = true;
    hubFetch('/api/accounting/invoice-settle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'bucket', business: business }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer (' + r.status + ').' }; }); })
      .then(function (j) { if (alive) { setData(j || { ok: false }); } })
      .catch(function () { if (alive) { setData({ ok: false, error: 'Could not reach the server.' }); } });
    return function () { alive = false; };
  }, [n, props.refreshKey, business]);

  if (data && data.ok && data.can === false) { return null; } // not the super admin and no switch: no card at all
  var cur = props.currency || (business === 'EG' ? 'EGP' : 'USD');
  var byCur = (data && data.by_currency) || {};
  var mine = byCur[cur] || { count: 0, total: 0 };
  var others = Object.keys(byCur).filter(function (c) { return c !== cur; });
  var rows = (data && data.rows) || [];
  return <div data-testid="settle-bucket-card">
    <div onClick={function () { if (data && data.ok && !data.egypt_refused) { setOpen(true); } }} title="Click: every settled invoice and its settle amount" className="rounded-lg p-2 cursor-pointer"
      style={{ background: SETTLED_COLOURS.bar, color: '#ffffff', minWidth: 170 }}>
      <div className="text-[10px] font-bold">Settle bucket · {bizWord} ({cur}) · super admin + switch only</div>
      <div className="text-lg font-extrabold tabular-nums">{!data ? '…' : (data.ok && !data.egypt_refused ? sym(cur) + fmt(mine.total) : 'Not available')}</div>
      <div className="text-[10px] font-bold">{!data ? 'Loading…' : data.egypt_refused ? (data.message || '') : (data.ok ? (mine.count + ' settled invoice(s) · all time · outside the tax reports' + (others.length ? ' · also ' + others.map(function (c) { return sym(c) + fmt(byCur[c].total); }).join(', ') : '')) : (data.error || ''))}</div>
    </div>
    {open && <div onClick={function () { setOpen(false); }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 94, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={function (e) { e.stopPropagation(); }} className="hub-light rounded-xl p-3" style={{ background: '#ffffff', color: '#0f172a', border: '1px solid #cbd5e1', maxWidth: 1100, width: '100%', maxHeight: '85vh', overflowY: 'auto' }}>
        <div className="flex items-center gap-2 mb-2">
          <div className="text-sm font-extrabold" style={{ color: SETTLED_COLOURS.text }}>Settle bucket — {bizWord}: every invoice settled now ({rows.length})</div>
          <div className="flex-1" />
          <button onClick={function () { setN(n + 1); }} className="px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>↻ Refresh</button>
          <button onClick={function () { setOpen(false); }} className="px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>✕ close</button>
        </div>
        <div className="text-[11px] mb-2" style={{ color: '#334155' }}>These invoices stay open in the books, Wave and the tax reports — no payment was recorded. Inside the Hub they show “balance 0 as per settlement”. Totals per currency: {Object.keys(byCur).length ? Object.keys(byCur).map(function (c) { return sym(c) + fmt(byCur[c].total) + ' (' + byCur[c].count + ')'; }).join(' · ') : 'none yet'}.{data && data.window_floor ? ' You see invoices dated from ' + data.window_floor + ' on.' : ''}</div>
        <table className="w-full text-[11px]">
          <thead><tr style={{ background: '#0f172a', color: '#ffffff' }}>{['Settled on', 'Invoice', 'Release', 'Customer', 'Invoice total', 'Balance left when settled', 'Settle amount', 'Note', 'By'].map(function (h, i) { return <th key={h} className={'px-2 py-1 font-bold ' + (i >= 4 && i <= 6 ? 'text-right' : 'text-left')}>{h}</th>; })}</tr></thead>
          <tbody>{rows.map(function (r) {
            return <tr key={r.invoice_id} style={{ borderTop: '1px solid #cbd5e1', background: SETTLED_COLOURS.row, color: SETTLED_COLOURS.text }}>
              <td className="px-2 py-1 whitespace-nowrap">{r.settled_on}</td>
              <td className="px-2 py-1 font-bold"><button onClick={function () { setPeek(r.invoice_id); }} className="underline" style={{ color: '#1d4ed8' }}>{r.invoice_number || '(no number)'}</button></td>
              <td className="px-2 py-1">{r.release_number || '—'}</td>
              <td className="px-2 py-1">{r.customer || '—'}</td>
              <td className="px-2 py-1 text-right tabular-nums">{sym(r.currency) + fmt(r.invoice_total)}</td>
              <td className="px-2 py-1 text-right tabular-nums">{sym(r.currency) + fmt(r.balance_at_time)}</td>
              <td className="px-2 py-1 text-right tabular-nums font-extrabold">{sym(r.currency) + fmt(r.amount)}</td>
              <td className="px-2 py-1" style={{ maxWidth: 320 }}>{r.note}</td>
              <td className="px-2 py-1 whitespace-nowrap">{r.actor_name || '—'}</td>
            </tr>;
          })}
          {!rows.length && <tr><td colSpan={9} className="px-2 py-3 text-center" style={{ color: '#334155' }}>No invoice is settled yet.</td></tr>}</tbody>
        </table>
      </div>
    </div>}
    {peek && <InvoicePeek invoiceId={peek} onClose={function () { setPeek(null); }} onChanged={function () { setN(n + 1); }} />}
  </div>;
}
