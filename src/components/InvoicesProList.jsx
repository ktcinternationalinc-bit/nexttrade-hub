'use client';
// New Invoices (Max 30 Dec 2026: "one professional, precise place for the invoices") — the table of the new screen.
// LAYOUT ONLY. Every value and every action on a row is handed in by AccountingInvoicesTab, which worked it out exactly as
// it does for the old list (same amounts, same permissions, same handlers). This file draws: one line per invoice, one
// status word, one next step, and the other actions behind the ⋯ button. It reads no data and saves nothing.
import React, { useEffect, useState } from 'react';

var INK = '#ffffff'; var INK2 = '#c9d2dc'; var INK3 = '#8b97a6'; var LINE = '#262e38'; var LINE2 = '#303a46';
var PANEL = '#0b0d10'; var PANEL2 = '#14181d'; var GOLD = '#f5b800'; var GOLD_INK = '#1a1203';
var TONES = {
  good: { bg: '#0c2f22', fg: '#3ddc97', bd: '#1d6b4d' },
  warn: { bg: '#3a2806', fg: '#ffb020', bd: '#7a5510' },
  bad: { bg: '#3a1114', fg: '#ff7b7b', bd: '#8a2a2f' },
  info: { bg: '#0e2740', fg: '#6fb1ff', bd: '#27507d' },
  settled: { bg: '#1f1a36', fg: '#b79bff', bd: '#4a3d85' },
  plain: { bg: PANEL2, fg: INK, bd: LINE2 },
  mute: { bg: PANEL, fg: INK3, bd: LINE2 }
};
var NUM = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

export function ProPill(p) {
  var t = TONES[p.tone] || TONES.plain;
  return <span data-pro-pill={p.tone || 'plain'} title={p.title || undefined}
    style={{ display: 'inline-block', padding: '2px 8px', fontSize: 11.5, fontWeight: 700, lineHeight: '16px', borderRadius: 2, whiteSpace: 'nowrap', background: t.bg, color: t.fg, border: '1px solid ' + t.bd }}>{p.children}</span>;
}

// A plain button of the new screen. kind: 'primary' (gold) | 'line' (outlined) | 'ghost'
export function ProButton(p) {
  var kind = p.kind || 'line';
  var st = { minHeight: p.small ? 28 : 34, padding: p.small ? '3px 10px' : '6px 14px', fontSize: p.small ? 12 : 13, fontWeight: 700, borderRadius: 2, cursor: p.disabled ? 'default' : 'pointer', whiteSpace: 'nowrap', opacity: p.disabled ? 0.5 : 1,
    background: kind === 'primary' ? GOLD : kind === 'ghost' ? 'transparent' : PANEL2, color: kind === 'primary' ? GOLD_INK : INK, border: '1px solid ' + (kind === 'primary' ? GOLD : kind === 'ghost' ? 'transparent' : LINE2) };
  return <button type="button" onClick={p.onClick} disabled={p.disabled} title={p.title || undefined} data-pro-btn={p.name || undefined} style={Object.assign(st, p.style || {})}>{p.children}</button>;
}

// rows: [{ id, late, number, marks, release, customer, date, due, total, paid, balance, balanceTitle, status: { label, tone, notes }, primary, actions, onOpen }]
// head: [{ key, label, right, sortable }]; sort: { key, dir } | null; onSort(key)
export default function InvoicesProList(props) {
  var rows = props.rows || []; var head = props.head || [];
  // The Hub is the only source now (Max 30 Dec 2026: no Wave on the new screens): no Source column.
  var cols = props.cols || '96px minmax(170px,1.3fr) 112px 92px 96px 108px 100px 108px 178px 150px';
  var [menu, setMenu] = useState(null); // { id, x, y } | null — the open ⋯ menu
  useEffect(function () {
    if (!menu) { return undefined; }
    function close() { setMenu(null); }
    function key(e) { if (e.key === 'Escape') { setMenu(null); } }
    window.addEventListener('click', close); window.addEventListener('resize', close); window.addEventListener('keydown', key);
    return function () { window.removeEventListener('click', close); window.removeEventListener('resize', close); window.removeEventListener('keydown', key); };
  }, [menu]);
  var openRow = null; rows.forEach(function (r) { if (menu && r.id === menu.id) { openRow = r; } });
  function openMenu(e, r) {
    e.stopPropagation();
    if (menu && menu.id === r.id) { setMenu(null); return; }
    var b = e.currentTarget.getBoundingClientRect();
    var h = 36 * ((r.actions || []).length) + 12;
    var y = b.bottom + 4; if (y + h > window.innerHeight - 8) { y = Math.max(8, b.top - h - 4); }
    setMenu({ id: r.id, x: Math.max(8, b.right - 220), y: y });
  }
  return (
    <div data-pro-list="1" style={{ border: '1px solid ' + LINE2, background: PANEL, overflowX: 'auto' }}>
      <div style={{ minWidth: props.minWidth || 1120 }}>
        <div role="row" style={{ display: 'grid', gridTemplateColumns: cols, position: 'sticky', top: 0, zIndex: 2, background: PANEL2, borderBottom: '1px solid ' + LINE2 }}>
          {head.map(function (h) {
            var act = !!(props.sort && props.sort.key === h.key);
            var st = { padding: '9px 10px', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: act ? GOLD : INK3, textAlign: h.right ? 'right' : 'left', whiteSpace: 'nowrap', background: 'transparent', border: 0, minHeight: 0 };
            if (!h.sortable) { return <div key={h.key} role="columnheader" style={st}>{h.label}</div>; }
            return <button key={h.key} type="button" role="columnheader" data-sort-col={h.key} onClick={function () { props.onSort(h.key); }}
              title={'Sort by ' + h.label + ' — click again to reverse'} style={Object.assign({ cursor: 'pointer' }, st)}>
              {h.label}{act ? (props.sort.dir === 'desc' ? ' ▼' : ' ▲') : ''}
            </button>;
          })}
          <div role="columnheader" style={{ padding: '9px 10px' }} />
        </div>
        <div style={{ maxHeight: props.maxHeight || '62vh', overflowY: 'auto' }}>
          {rows.length === 0 ? <div style={{ padding: '28px 16px', color: INK3, fontSize: 13 }}>{props.empty || 'Nothing to show.'}</div> :
            rows.map(function (r) {
              var st = r.status || { label: '', tone: 'plain', notes: [] };
              return <div key={r.id} role="row" data-pro-row={r.id} data-late={r.late > 0 ? r.late : undefined} onClick={r.onOpen} title="Open"
                className="hover:bg-zinc-900"
                style={{ display: 'grid', gridTemplateColumns: cols, alignItems: 'center', minHeight: 44, borderBottom: '1px solid ' + LINE, cursor: 'pointer', fontSize: 13, color: INK2,
                  background: r.late > 0 ? '#170a0c' : undefined, boxShadow: r.late > 0 ? 'inset 3px 0 0 #ef4444' : 'none' }}>
                <div style={{ padding: '6px 10px', color: INK, fontWeight: 700 }}><span style={NUM}>{r.number || <span style={{ color: INK3, fontWeight: 400, fontStyle: 'italic' }}>(none)</span>}</span>{r.marks || null}</div>
                <div style={{ padding: '6px 10px', color: INK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.customer}>{r.customer}</div>
                <div style={{ padding: '4px 6px' }} onClick={function (e) { e.stopPropagation(); }}>{r.release}</div>
                <div style={Object.assign({ padding: '6px 10px' }, NUM)}>{r.date || '—'}</div>
                <div style={Object.assign({ padding: '6px 10px', color: r.late > 0 ? '#ff7b7b' : INK2, fontWeight: r.late > 0 ? 700 : 400 }, NUM)}>{r.due || '—'}</div>
                <div style={Object.assign({ padding: '6px 10px', textAlign: 'right', color: INK, fontWeight: 700 }, NUM)}>{r.total}</div>
                <div style={Object.assign({ padding: '6px 10px', textAlign: 'right' }, NUM)}>{r.paid}</div>
                <div style={Object.assign({ padding: '6px 10px', textAlign: 'right', color: INK, fontWeight: 700 }, NUM)} title={r.balanceTitle || undefined}>{r.balance}</div>
                <div style={{ padding: '6px 10px' }}>
                  <ProPill tone={st.tone} title={st.title}>{st.label}</ProPill>
                  {st.notes && st.notes.length ? <div style={{ fontSize: 11, color: INK3, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={st.notes.join(' · ')}>{st.notes.join(' · ')}</div> : null}
                </div>
                <div style={{ padding: '4px 8px', display: 'flex', gap: 4, justifyContent: 'flex-end', alignItems: 'center' }} onClick={function (e) { e.stopPropagation(); }}>
                  {r.primary ? <ProButton small kind="line" name={'row-' + r.primary.name} onClick={r.primary.onClick} disabled={r.primary.disabled} title={r.primary.title} style={{ borderColor: GOLD, color: GOLD }}>{r.primary.label}</ProButton> : null}
                  <button type="button" data-pro-more={r.id} aria-haspopup="menu" aria-expanded={menu && menu.id === r.id ? 'true' : 'false'} aria-label={'More actions for ' + (r.number || 'this row')} title="More actions" onClick={function (e) { openMenu(e, r); }}
                    style={{ minHeight: 28, width: 32, fontSize: 16, lineHeight: '14px', fontWeight: 700, borderRadius: 2, cursor: 'pointer', background: menu && menu.id === r.id ? PANEL2 : 'transparent', color: INK, border: '1px solid ' + LINE2 }}>⋯</button>
                </div>
              </div>;
            })}
        </div>
      </div>
      {menu && openRow && <div role="menu" data-pro-menu={openRow.id} onClick={function (e) { e.stopPropagation(); }}
        style={{ position: 'fixed', left: menu.x, top: menu.y, width: 220, zIndex: 80, background: '#0b0d10', border: '1px solid ' + GOLD, boxShadow: '0 12px 32px rgba(0,0,0,.7)', padding: 6 }}>
        {(openRow.actions || []).map(function (a) {
          return <button key={a.name} type="button" role="menuitem" data-pro-act={a.name} disabled={a.disabled} title={a.title || undefined}
            onClick={function () { setMenu(null); a.onClick(); }} className="hover:bg-zinc-800"
            style={{ display: 'block', width: '100%', textAlign: 'left', minHeight: 36, padding: '6px 10px', fontSize: 13, fontWeight: 600, color: a.disabled ? INK3 : INK, background: 'transparent', border: 0, borderRadius: 2, cursor: a.disabled ? 'default' : 'pointer' }}>{a.label}</button>;
        })}
      </div>}
    </div>
  );
}
