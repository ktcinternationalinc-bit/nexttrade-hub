'use client';
// The Accounting portal's shared pieces for its data sections (Transactions, Sales, Purchases, Journal entries, Month-end, Documents):
// the server call, the sharp black look (square edges, solid status blocks, no near-white on white, no pop-ups), a sortable table,
// sub-tabs, an inline detail panel and the two download buttons (Excel, PDF). Every number shown comes from the server route
// /api/accounting/accountant, which checks the person, the company and the area for each call.
// theme: { bg, panel, line, text, dim, gap, check, ok, blue }
import { useMemo, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { money, downloadExcel, printPdf } from '../lib/accounting-portal-export';

export var PORTAL_SHORT = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
export var PORTAL_NAMES = { ktc: 'KTC International Enterprises LLC', nextrade: 'Nextrade Industries LLC', rtm: 'RTM Capital Group Inc' };
var DEFAULT_THEME = { bg: '#000', panel: '#0b0b0b', line: '#262626', text: '#f5f5f5', dim: '#a3a3a3', gap: '#dc2626', check: '#ca8a04', ok: '#16a34a', blue: '#2563eb' };
export function themeOf(t) { return Object.assign({}, DEFAULT_THEME, t || {}); }
export { money };

// The answer carries http_status. uncertain: true = the call may or may not have reached the server (no answer, or an unreadable one):
// a screen that saves something must then CHECK before it offers Save again (PortalJournal does).
export function portalCall(body) {
  return hubFetch('/api/accounting/accountant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) {
      function unreadable() { return { ok: false, uncertain: true, http_status: r.status, error: 'The answer was not readable (' + r.status + ').' }; }
      return r.json().then(function (j) { if (!j || typeof j !== 'object' || Array.isArray(j)) { return unreadable(); } j.http_status = r.status; return j; }, unreadable);
    })
    .catch(function (e) { return { ok: false, uncertain: true, error: 'Could not reach the Hub: ' + ((e && e.message) || 'network') }; });
}

export function styles(theme) {
  var T = themeOf(theme);
  var cell = { padding: '6px 8px', borderBottom: '1px solid ' + T.line, verticalAlign: 'top', fontSize: 13, color: T.text };
  return {
    T: T,
    wrap: { color: T.text, background: T.bg },
    bar: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '6px 0 10px' },
    ctl: { background: '#111', color: T.text, border: '1px solid ' + T.line, padding: '6px 8px', fontSize: 13, borderRadius: 0 },
    btn: { background: '#111', color: T.text, border: '1px solid ' + T.line, padding: '6px 12px', fontSize: 13, borderRadius: 0, cursor: 'pointer', fontWeight: 600 },
    btnOn: { background: T.text, color: '#000', border: '1px solid ' + T.text },
    btnGo: { background: T.ok, color: '#fff', border: '1px solid ' + T.ok },
    btnBlue: { background: T.blue, color: '#fff', border: '1px solid ' + T.blue },
    btnRed: { background: T.gap, color: '#fff', border: '1px solid ' + T.gap },
    cell: cell,
    num: Object.assign({}, cell, { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }),
    head: Object.assign({}, cell, { color: T.dim, fontWeight: 700, textAlign: 'left', position: 'sticky', top: 0, background: T.panel, fontSize: 12, cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }),
    panel: { background: T.panel, border: '1px solid ' + T.line, padding: 12, marginBottom: 10 },
    dim: { color: T.dim, fontSize: 12 },
    h3: { fontSize: 15, fontWeight: 800, margin: '0 0 8px', color: T.text },
  };
}

// a solid status block: black-on-amber for "needs a look", white on red / green / blue, light text on dark grey for "not counted"
var STATUS = {
  paid: ['ok', 'Paid'], posted: ['ok', 'Posted'], approved: ['ok', 'Posted'], closed: ['ok', 'Closed'], reconciled: ['ok', 'Reconciled'], active: ['ok', 'Active'],
  open: ['check', 'Open'], partial: ['check', 'Part paid'], waiting: ['check', 'Waiting approval'], pending: ['check', 'Waiting approval'], not_over: ['grey', 'Month not over'],
  overdue: ['gap', 'Overdue'], void: ['gap', 'Void'], rejected: ['gap', 'Rejected'], not_reconciled: ['gap', 'Not reconciled'],
  settled: ['blue', 'Settled'], marked_paid: ['blue', 'Marked paid'], written_off: ['blue', 'Written off'], credit: ['blue', 'Credit'],
  draft: ['grey', 'Draft'], archived: ['grey', 'Archived'], cancelled: ['grey', 'Cancelled'], not_kept: ['grey', 'Not kept here'], before_books: ['grey', 'Before the Hub books'],
};
export function statusWords(v) { var s = STATUS[String(v || '')]; return s ? s[1] : String(v || '').replace(/_/g, ' '); }
export function Status(props) {
  var T = themeOf(props.theme);
  var s = STATUS[String(props.value || '')] || ['grey', String(props.value || '').replace(/_/g, ' ')];
  var bg = s[0] === 'ok' ? T.ok : s[0] === 'check' ? T.check : s[0] === 'gap' ? T.gap : s[0] === 'blue' ? T.blue : T.line;
  var fg = s[0] === 'check' ? '#000' : s[0] === 'grey' ? T.text : '#fff';
  return <span style={{ display: 'inline-block', background: bg, color: fg, padding: '2px 7px', fontSize: 11, fontWeight: 800, letterSpacing: 0.2, whiteSpace: 'nowrap', borderRadius: 0 }}>{props.label || s[1]}</span>;
}

// a full-width solid message: kind 'gap' (red, something is wrong), 'check' (amber, worth a look), 'ok' (green, done), 'info' (plain)
export function Notice(props) {
  var T = themeOf(props.theme);
  var k = props.kind || 'info';
  var st = k === 'gap' ? { background: T.gap, color: '#fff' } : k === 'check' ? { background: T.check, color: '#000' } : k === 'ok' ? { background: T.ok, color: '#fff' } : { background: T.panel, color: T.text, border: '1px solid ' + T.line };
  return <div role={k === 'gap' ? 'alert' : 'status'} style={Object.assign({ padding: '8px 12px', marginBottom: 10, fontWeight: k === 'info' ? 400 : 600, fontSize: 13, borderRadius: 0 }, st)}>{props.children}</div>;
}

// sub-tabs: tabs = [[key, label], ...]
export function Tabs(props) {
  var S = styles(props.theme);
  return <div role="tablist" style={{ display: 'flex', gap: 0, flexWrap: 'wrap', borderBottom: '1px solid ' + S.T.line, marginBottom: 10 }}>
    {(props.tabs || []).map(function (t) {
      var on = props.value === t[0];
      return <button key={t[0]} type="button" role="tab" aria-selected={on} onClick={function () { props.onChange(t[0]); }}
        style={Object.assign({}, S.btn, { borderBottom: on ? '3px solid ' + S.T.blue : '3px solid transparent', background: on ? S.T.panel : 'transparent', color: on ? S.T.text : S.T.dim, borderTop: 'none', borderLeft: 'none', borderRight: 'none' })}>{t[1]}</button>;
    })}
  </div>;
}

export function DownloadButtons(props) {
  var S = styles(props.theme);
  return <span style={{ display: 'inline-flex', gap: 6 }}>
    <button type="button" disabled={!!props.disabled} onClick={props.onExcel} style={S.btn} title="Download this table as an Excel file">Download Excel</button>
    <button type="button" disabled={!!props.disabled} onClick={props.onPdf} style={S.btn} title="Opens your browser's print window — choose “Save as PDF”">Download PDF</button>
  </span>;
}
// run a download for a document built by the section (see accounting-portal-export.js); onError(message)
export function runDownload(kind, doc, onError) {
  if (kind === 'excel') { return downloadExcel(doc).then(function (r) { if (r && !r.ok && onError) { onError(r.error); } }); }
  var r = printPdf(doc); if (r && !r.ok && onError) { onError(r.error); }
  return Promise.resolve(r);
}

// an inline detail panel (never a pop-up)
export function DetailPanel(props) {
  var S = styles(props.theme);
  return <div style={Object.assign({}, S.panel, { borderLeft: '4px solid ' + S.T.blue })} aria-label={props.title}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
      <div style={S.h3}>{props.title}</div>
      <span style={{ display: 'inline-flex', gap: 6 }}>{props.actions}{props.onClose && <button type="button" onClick={props.onClose} style={S.btn}>Close</button>}</span>
    </div>
    {props.children}
  </div>;
}
// label / value pairs
export function Facts(props) {
  var S = styles(props.theme);
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '6px 16px', marginBottom: 10 }}>
    {(props.rows || []).filter(function (r) { return r && r[1] !== null && r[1] !== undefined && r[1] !== ''; }).map(function (r) {
      return <div key={r[0]}><div style={S.dim}>{r[0]}</div><div style={{ fontSize: 13, fontWeight: 600 }}>{r[1]}</div></div>;
    })}
  </div>;
}

function sortVal(col, row) { if (col.sortValue) { return col.sortValue(row); } var v = row[col.key]; return v === null || v === undefined ? '' : v; }
function cmp(a, b) { if (typeof a === 'number' && typeof b === 'number') { return a - b; } if (typeof a === 'boolean' || typeof b === 'boolean') { return (a ? 1 : 0) - (b ? 1 : 0); } return String(a).localeCompare(String(b), 'en', { numeric: true }); }
// columns: [{ key, label, type: 'text'|'date'|'money'|'number', render(row), sortValue(row), title }]; rows: [{...}]
export function DataTable(props) {
  var S = styles(props.theme);
  var cols = props.columns || [];
  var [sort, setSort] = useState(props.initialSort || null); // { key, dir: 1 | -1 }
  var rows = useMemo(function () {
    var list = (props.rows || []).slice();
    if (sort) { var col = cols.filter(function (c) { return c.key === sort.key; })[0]; if (col) { list.sort(function (a, b) { return cmp(sortVal(col, a), sortVal(col, b)) * sort.dir; }); } }
    return list;
  }, [props.rows, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  function click(c) { if (c.sortable === false) { return; } setSort(function (s) { return s && s.key === c.key ? { key: c.key, dir: -s.dir } : { key: c.key, dir: (c.type === 'money' || c.type === 'number' || c.type === 'date') ? -1 : 1 }; }); }
  var rk = props.rowKey || function (r, i) { return r.id || i; };
  var limit = props.limit || 2000;
  return <div style={{ maxHeight: props.maxHeight || '60vh', overflow: 'auto', border: '1px solid ' + S.T.line, background: S.T.bg }}>
    <table style={{ borderCollapse: 'collapse', width: '100%' }}>
      <thead><tr>{cols.map(function (c) {
        var n = c.type === 'money' || c.type === 'number'; var on = sort && sort.key === c.key;
        return <th key={c.key} scope="col" title={c.title || 'Sort by ' + c.label} onClick={function () { click(c); }} style={Object.assign({}, S.head, n ? { textAlign: 'right' } : {}, on ? { color: S.T.text } : {})}>{c.label}{on ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>;
      })}</tr></thead>
      <tbody>
        {rows.slice(0, limit).map(function (r, i) {
          var key = rk(r, i); var sel = props.selectedKey !== undefined && props.selectedKey !== null && props.selectedKey === key;
          return <tr key={key} onClick={props.onRowClick ? function () { props.onRowClick(r); } : undefined} tabIndex={props.onRowClick ? 0 : undefined}
            onKeyDown={props.onRowClick ? function (e) { if (e.key === 'Enter') { props.onRowClick(r); } } : undefined}
            style={{ cursor: props.onRowClick ? 'pointer' : 'default', background: sel ? '#1c1c1c' : 'transparent', boxShadow: sel ? 'inset 4px 0 0 ' + S.T.blue : 'none' }}>
            {cols.map(function (c) {
              var n = c.type === 'money' || c.type === 'number';
              var v = c.render ? c.render(r) : (c.type === 'money' ? money(r[c.key]) : c.type === 'number' ? (r[c.key] === null || r[c.key] === undefined ? '' : Number(r[c.key]).toLocaleString('en-US')) : (r[c.key] === null || r[c.key] === undefined ? '' : String(r[c.key])));
              return <td key={c.key} style={Object.assign({}, n ? S.num : S.cell, c.type === 'date' ? { whiteSpace: 'nowrap' } : {}, c.style || {})}>{v}</td>;
            })}
          </tr>;
        })}
        {!rows.length && <tr><td colSpan={Math.max(cols.length, 1)} style={Object.assign({}, S.cell, { color: S.T.dim })}>{props.empty || 'Nothing in this period.'}</td></tr>}
        {rows.length > limit && <tr><td colSpan={cols.length} style={Object.assign({}, S.cell, { color: S.T.dim })}>Showing the first {limit} of {rows.length}. Narrow the search or download Excel for all of them.</td></tr>}
        {props.totals && rows.length > 0 && <tr>{cols.map(function (c, i) {
          var v = props.totals[c.key]; var n = c.type === 'money' || c.type === 'number';
          return <td key={c.key} style={Object.assign({}, n ? S.num : S.cell, { fontWeight: 800, borderTop: '2px solid ' + S.T.text, position: 'sticky', bottom: 0, background: S.T.panel })}>{v === undefined ? (i === 0 ? 'Total' : '') : (c.type === 'money' ? money(v) : String(v))}</td>;
        })}</tr>}
      </tbody>
    </table>
  </div>;
}

// helpers for the sections
export function textMatch(row, find, keys) {
  var f = String(find || '').trim().toLowerCase(); if (!f) { return true; }
  return (keys || Object.keys(row)).map(function (k) { var v = row[k]; return v === null || v === undefined ? '' : String(v); }).join(' ').toLowerCase().indexOf(f) >= 0;
}
export function sumOf(rows, key) { var s = 0; (rows || []).forEach(function (r) { s += Number(r[key]) || 0; }); return Math.round(s * 100) / 100; }
export function periodWords(from, to) { return from && to ? from + ' to ' + to : ''; }
// the document a download is made from: the visible columns (no render functions) and rows
export function docFor(company, title, from, to, sections, notes) {
  return { title: title, company: PORTAL_NAMES[company] || PORTAL_SHORT[company] || '', period: periodWords(from, to), notes: notes || [],
    sections: (sections || []).map(function (s) { return { heading: s.heading, columns: (s.columns || []).filter(function (c) { return c.export !== false; }).map(function (c) { return { key: c.exportKey || c.key, label: c.label, type: c.type }; }), rows: s.rows || [], totals: s.totals, notes: s.notes }; }) };
}
