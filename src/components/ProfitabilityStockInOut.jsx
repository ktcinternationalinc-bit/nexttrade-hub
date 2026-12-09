'use client';
// Profitability → In & out (stock) — Max 9 Dec 2026: what came in (supplier bills + NT warehouse scan-ins), what went out (invoices +
// warehouse shipments), what is left from June 1, what it is worth at today's average selling price (after CNF shipping) and the
// possible future profit on it. Read-only. The data is read on demand (the warehouse is asked for every receipt, about a minute).
import React, { useState } from 'react';
import { supabase } from '../lib/supabase';
import StockByProductBoard from './StockByProductBoard';

var INK = '#0f172a'; var SUB = '#475569'; var LINE = '#e2e8f0';
function n0(v) { return v === null || v === undefined ? '—' : Math.round(Number(v)).toLocaleString('en-US'); }
function usd(v) { return v === undefined ? '🔒' : v === null ? '—' : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 }); }
function p4(v, u) { return v === undefined ? '🔒' : v === null ? '—' : '$' + Number(v).toFixed(4) + ' / ' + u; }
function monthName(m) { var d = new Date(Number(m.substring(0, 4)), Number(m.substring(5, 7)) - 1, 1); return d.toLocaleString('en-US', { month: 'short', year: 'numeric' }); }
function qty(x) { if (!x) { return <span style={{ color: SUB }}>—</span>; } return <span>{n0(x.lb) + ' lb'}{x.yd > 0 ? <div>{n0(x.yd) + ' yd'}</div> : null}</span>; }

export default function ProfitabilityStockInOut(props) {
  var userProfile = props.userProfile;
  var [state, setState] = useState({ loading: false, error: null, report: null });
  var [showAll, setShowAll] = useState(false);
  function load() {
    setState({ loading: true, error: null, report: state.report });
    supabase.auth.getSession().then(function (sres) {
      var token = sres && sres.data && sres.data.session ? sres.data.session.access_token : '';
      return fetch('/api/accounting/stock-in-out', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token }, body: JSON.stringify({ user_id: userProfile && userProfile.id }) });
    }).then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }; }); })
      .then(function (j) { if (j && j.ok) { setState({ loading: false, error: null, report: j.report }); } else { setState({ loading: false, error: (j && j.error) || 'Could not build the report.', report: null }); } })
      .catch(function (e) { setState({ loading: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').', report: null }); });
  }
  var rep = state.report; var w = rep && rep.warehouse;
  var th = { background: '#0f172a', color: '#ffffff' };
  return <div data-stock-in-out="1" style={{ color: INK }}>
    <div className="rounded p-2 mb-2 hub-light" style={{ background: '#ffffff', border: '1px solid ' + LINE }}>
      <div className="text-[13px] font-extrabold">In &amp; out — what came in, what went out, what is left, and what it could still earn</div>
      <div className="text-[11px]" style={{ color: SUB, whiteSpace: 'normal' }}>Counted from June 1 2026. <b>In</b>: goods on supplier bills (fees, commission and freight are services and are left out; a goods line with no unit counts as pounds) and what the NT warehouse scanned in. <b>Out</b>: what was sold on invoices (the same lines as the rest of Profitability) and what left the NT warehouse (shipped; in-house purges shown on their own). <b>Left</b>: what the NT warehouse still holds at the end of the month — scanned in and not shipped or purged. <b>Worth</b>: that leftover × the average selling price of the last 3 months, after the CNF shipping we pay. <b>Paid</b>: that leftover × the average we paid per lb / yd on supplier bills since June 1. <b>Possible future profit</b> = Worth − Paid.</div>
      <button onClick={load} disabled={state.loading} className="mt-1 px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: state.loading ? '#94a3b8' : '#075985', color: '#ffffff' }}>{state.loading ? 'Reading the warehouse… (about a minute)' : rep ? '↻ Read again' : 'Read the warehouse and build the report'}</button>
    </div>
    {state.error && <div role="alert" className="rounded p-2 mb-2 text-[12px] font-bold" style={{ background: '#fef2f2', color: '#7f1d1d', border: '1px solid #fecaca' }}>{state.error}</div>}
    {rep && <div>
      {rep.window_note && <div className="text-[11px] mb-1 font-bold" style={{ color: '#92400e' }}>{rep.window_note}</div>}
      {w && !w.ok && <div className="rounded p-2 mb-2 text-[12px] font-bold" style={{ background: '#fffbeb', color: '#92400e', border: '1px solid #fcd34d' }}>{'NT warehouse not read: ' + w.error + ' — the warehouse columns stay empty; bills and invoices are still shown.'}</div>}
      {rep.opening && <div className="rounded p-2 mb-2 hub-light" style={{ background: '#ffffff', border: '1px solid ' + LINE }}>
        <div className="text-[12px] font-extrabold">{'Starting stock on ' + rep.start_date + ' (NT warehouse: scanned in before that day and not shipped or purged yet): ' + n0(rep.opening.lb) + ' lb' + (rep.opening.yd > 0 ? ' + ' + n0(rep.opening.yd) + ' yd' : '')}</div>
        <div className="text-[11px]" style={{ color: SUB }}>{(rep.opening.by_warehouse || []).map(function (x) { return x.warehouse + ': ' + n0(x.lb) + ' lb' + (x.yd > 0 ? ' + ' + n0(x.yd) + ' yd' : ''); }).join(' · ')}</div>
      </div>}
      {rep.by_product && <StockByProductBoard board={rep.by_product} />}
      <button onClick={function () { setShowAll(!showAll); }} className="mt-2 mb-1 px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#e2e8f0', color: INK }} data-all-products-months="1">{showAll ? '▾ Hide all products together, month by month' : '▸ All products together, month by month'}</button>
      {showAll && <div className="overflow-auto rounded nt-solid-head" style={{ border: '1px solid ' + LINE }}>
        <table className="w-full text-[11px]" style={{ minWidth: 1250 }}>
          <thead><tr>{['Month', 'Bought (supplier bills)', 'Scanned in (warehouse)', 'Sold (invoices)', 'Left the warehouse (shipped)', 'Purged (IH)', 'Left at month end (warehouse)', 'Avg selling price (last 3 months, after CNF)', 'Avg we paid (bills since June 1)', 'Worth at that price', 'Paid for it', 'Possible future profit'].map(function (h) { return <th key={h} className="px-2 py-1.5 text-left font-bold" style={th}>{h}</th>; })}</tr></thead>
          <tbody>{rep.rows.map(function (r, i) {
            return <tr key={r.month} style={{ background: i % 2 ? '#f8fafc' : '#ffffff', borderTop: '1px solid ' + LINE, verticalAlign: 'top' }}>
              <td className="px-2 py-1.5 font-extrabold">{monthName(r.month)}</td>
              <td className="px-2 py-1.5 tabular-nums">{qty(r.bought)}<div style={{ color: SUB }}>{usd(r.bought.usd) + ' · ' + r.bought.bills + ' bill(s)'}</div>{r.bought.bills === 0 && <div style={{ color: '#b45309', fontWeight: 700 }}>no supplier bill entered for this month yet</div>}{r.bought.assumed_lb_lines > 0 && <div style={{ color: SUB }}>{r.bought.assumed_lb_lines + ' goods line(s) with no unit counted as lb'}</div>}</td>
              <td className="px-2 py-1.5 tabular-nums">{qty(r.scanned_in)}</td>
              <td className="px-2 py-1.5 tabular-nums">{qty(r.sold)}</td>
              <td className="px-2 py-1.5 tabular-nums">{qty(r.scanned_out)}</td>
              <td className="px-2 py-1.5 tabular-nums">{qty(r.purged)}</td>
              <td className="px-2 py-1.5 tabular-nums font-extrabold">{qty(r.leftover)}</td>
              <td className="px-2 py-1.5 tabular-nums">{p4(r.price_lb, 'lb')}{r.price_yd !== null && r.price_yd !== undefined && <div>{p4(r.price_yd, 'yd')}</div>}</td>
              <td className="px-2 py-1.5 tabular-nums">{p4(r.cost_lb, 'lb')}{r.cost_yd !== null && r.cost_yd !== undefined && <div>{p4(r.cost_yd, 'yd')}</div>}</td>
              <td className="px-2 py-1.5 tabular-nums">{usd(r.worth)}</td>
              <td className="px-2 py-1.5 tabular-nums">{usd(r.paid)}</td>
              <td className="px-2 py-1.5 tabular-nums font-extrabold" style={{ color: r.future_profit === null || r.future_profit === undefined ? SUB : r.future_profit >= 0 ? '#065f46' : '#7f1d1d' }}>{usd(r.future_profit)}{(r.why_no_value || []).length > 0 && <div style={{ color: '#b45309', fontWeight: 700 }}>{r.why_no_value.join('; ')}</div>}</td>
            </tr>; })}</tbody>
        </table>
      </div>}
      <div className="text-[10px] mt-1" style={{ color: SUB, whiteSpace: 'normal' }}>
        {'Warehouse pounds are SCANNED weight: they include the pallet (about 55 lb) and the roll cores (1.5–3 lb a roll), so they run higher than billed or invoiced pounds. '}
        {'Supplier bills reach the Hub when they are entered: a month with no bill shows nothing bought even when goods came in. '}
        {rep.money_hidden ? 'Some money columns are hidden by your permissions (🔒). ' : ''}
        {w && w.ok ? ('Read from ' + (w.site || 'the NT warehouse') + ' at ' + (w.read_at || '?') + ': ' + n0(w.receipts) + ' receipts, ' + n0(w.lines) + ' scanned lines, last receipt #' + w.last_receipt + '. ' + (w.skipped_drafts ? w.skipped_drafts + ' draft receipt(s) left out. ' : '') + (w.incomplete_receipts ? w.incomplete_receipts + ' receipt(s) not sent whole. ' : '') + (w.not_read ? w.not_read + ' receipt(s) could not be read. ' : '') + ((w.on_order_not_shipped && (w.on_order_not_shipped.lb || w.on_order_not_shipped.yd)) ? 'On an order but not shipped yet (still counted as here): ' + n0(w.on_order_not_shipped.lb) + ' lb' + (w.on_order_not_shipped.yd ? ' + ' + n0(w.on_order_not_shipped.yd) + ' yd' : '') + '. ' : '') + 'Receipts deleted at the warehouse are gone and cannot be counted.') : ''}
      </div>
    </div>}
  </div>;
}
