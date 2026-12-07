'use client';
// Profitability merge (4 Dec 2026) — Max: "look at the prices per, the average prices per each month". Month-by-month average sell
// price and cost per unit for each product (or customer), from the sale lines the Profitability report already loaded. Click a row
// for its months; click a month for every sale line behind it (the report's own line table, with its invoice and fix buttons).
// Display only. An average is blank when anything behind it is unknown (same rule as By product); yard goods show per yard.
import React, { useMemo, useState } from 'react';
import { monthlyRows, monthLabel } from '../lib/profitability-monthly';

var C = { ink: '#ffffff', sub: '#a3a3a3', line: '#303a46', line2: '#4a5868', gold: '#f5b800', panel: '#0b0d10', sel: '#1b2027', green: '#3ddc97', red: '#ff5d5d' };
function p4(v) { return v === null || v === undefined ? '—' : Number(v).toFixed(4); }
function p2(v) { return v === null || v === undefined ? '—' : Number(v).toFixed(2); }
function qty(v) { return (Number(v) || 0).toLocaleString('en-US', { maximumFractionDigits: 0 }); }
var th = { textAlign: 'right', fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase', color: C.sub, fontWeight: 700, padding: '8px 9px', borderBottom: '1px solid ' + C.line2, whiteSpace: 'nowrap' };
var thL = Object.assign({}, th, { textAlign: 'left' });
var td = { textAlign: 'right', padding: '8px 9px', borderBottom: '1px solid ' + C.line, color: C.ink, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
var tdL = Object.assign({}, td, { textAlign: 'left' });
var linkBtn = { background: 'none', border: 0, padding: 0, color: C.ink, font: 'inherit', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline dotted ' + C.sub, textUnderlineOffset: 3, minHeight: 28 };

export default function ProfitabilityMonthly(props) {
  var by = props.by === 'customer' ? 'customer' : 'product';
  var data = useMemo(function () { return monthlyRows(props.cells || [], by); }, [props.cells, by]);
  var [pick, setPick] = useState(null);
  var [month, setMonth] = useState(null);
  var sel = data.rows.find(function (r) { return r.key === pick; }) || data.rows[0] || null;
  var showMargin = props.showProfit === true;
  var who = by === 'customer' ? 'Customer' : 'Product';
  if (!data.rows.length) { return <div style={{ color: C.sub, padding: 12 }}>No sale lines in these dates.</div>; }
  var lines = sel && month && sel.months[month] ? sel.months[month].lines : null;
  return <div data-testid="profitability-monthly" style={{ background: '#000', color: C.ink, border: '1px solid ' + C.line, borderRadius: 2, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'baseline' }}>
      <b style={{ fontSize: 18 }}>{'Average price and cost per unit, month by month (' + (by === 'customer' ? 'by customer' : 'by product') + ')'}</b>
      <span style={{ fontSize: 13, color: C.sub }}>Each cell: sell (after the CNF shipping we pay) / <span style={{ color: C.gold }}>all-in cost</span> per lb (per yd for goods kept in yards). All-in = goods + commission + inbound. Blank = something behind it is not known yet.</span>
    </div>
    {data.undated > 0 && <div style={{ fontSize: 13, color: C.sub }}>{data.undated + ' line(s) have no invoice date: they count in the range average, not in a month.'}</div>}
    <div style={{ overflowX: 'auto', border: '1px solid ' + C.line }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead><tr><th style={thL}>{who}</th><th style={thL}>Unit</th>{data.months.map(function (m) { return <th key={m} style={th}>{monthLabel(m)}</th>; })}<th style={th}>Range avg</th>{showMargin && <th style={th}>Margin / unit</th>}</tr></thead>
        <tbody>{data.rows.map(function (r) {
          var on = sel && r.key === sel.key;
          return <tr key={r.key} style={{ background: on ? C.sel : 'transparent' }}>
            <td style={tdL}><button type="button" style={linkBtn} onClick={function () { setPick(r.key); setMonth(null); }} aria-pressed={on}>{r.label || '(no name)'}</button></td>
            <td style={Object.assign({}, tdL, { color: C.sub })}>{r.fig.unit || 'mixed'}</td>
            {data.months.map(function (m) { var x = r.months[m]; var f = x && x.fig; return <td key={m} style={td}>{f ? <span>{p2(f.sell)} <span style={{ color: '#737373' }}>/</span> <span style={{ color: C.gold }}>{p2(f.all_in)}</span></span> : <span style={{ color: '#525252' }}>·</span>}</td>; })}
            <td style={Object.assign({}, td, { fontWeight: 700 })}>{p2(r.fig.sell) + ' / '}<span style={{ color: C.gold }}>{p2(r.fig.all_in)}</span></td>
            {showMargin && <td style={Object.assign({}, td, { fontWeight: 700, color: r.fig.margin === null ? C.sub : (r.fig.margin >= 0 ? C.green : C.red) })}>{p4(r.fig.margin)}</td>}
          </tr>;
        })}</tbody>
      </table>
    </div>
    {sel && <div style={{ border: '1px solid ' + C.gold, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <b style={{ fontSize: 16 }}>{(sel.label || '(no name)') + ': by month'}</b>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr><th style={thL}>Month</th><th style={th}>{'Sold (' + (sel.fig.unit || 'lb') + ')'}</th><th style={th}>Avg sell</th><th style={th}>Goods cost</th><th style={th}>Commission</th><th style={th}>Inbound</th><th style={th}>All-in cost</th>{showMargin && <th style={th}>Margin</th>}<th style={th}>Invoices</th><th style={th}>Lines</th></tr></thead>
          <tbody>{data.months.filter(function (m) { return sel.months[m]; }).map(function (m) {
            var x = sel.months[m]; var f = x.fig;
            return <tr key={m} style={{ background: month === m ? C.sel : 'transparent' }}>
              <td style={tdL}><button type="button" style={linkBtn} onClick={function () { setMonth(month === m ? null : m); }} aria-expanded={month === m}>{monthLabel(m)}</button></td>
              <td style={td}>{qty(f.qty)}</td><td style={td}>{p4(f.sell)}</td><td style={td}>{p4(f.goods)}</td><td style={td}>{p4(f.commission)}</td><td style={td}>{p4(f.inbound)}</td>
              <td style={Object.assign({}, td, { color: C.gold })}>{p4(f.all_in)}</td>
              {showMargin && <td style={td}>{p4(f.margin)}</td>}
              <td style={td}>{x.row.invoice_count}</td><td style={td}>{x.lines.length}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {lines && <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ fontSize: 13, color: C.sub }}>{'Every sale line in ' + monthLabel(month) + ', with where each cost came from:'}</span>
        {props.renderLines ? props.renderLines(lines) : null}
      </div>}
    </div>}
  </div>;
}
