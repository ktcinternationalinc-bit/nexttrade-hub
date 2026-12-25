'use client';
// v55.83-AET — Max, 8 Dec 2026 (bill 31546): "Still not clear how I'm supposed to validate this ... There's nowhere to validate it.
// It's got to be very clean, sharp, professional looking ... clear on what I need to do to complete this" and "This [the Warehouse
// order + the issues] is what I should look at initially when I open it to validate the bill".
// The validate panel now reads top to bottom as four numbered steps, with a bar at the top that ticks each one off:
//   1 What the Hub found (Warehouse order, estimates, each issue answered)  2 Bill type & direction  3 Your three checks  4 Mark validated
// CONTRAST RULE (AEK): inline colours only, dark text on white — no Tailwind bg-white / text-slate-* classes.
import React from 'react';

var INK = '#0f172a'; var SUB = '#475569'; var LINE = '#cbd5e1'; var GREEN = '#047857'; var AMBER = '#b45309';

function money(n) { var v = Number(n); return isFinite(v) ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''; }

// steps: [{ n, label, done, detail }]
export function ValidateStepBar(p) {
  var steps = p.steps || [];
  return <div data-testid="validate-step-bar" style={{ display: 'grid', gridTemplateColumns: 'repeat(' + steps.length + ', minmax(0, 1fr))', gap: 6, margin: '8px 0 12px' }}>
    {steps.map(function (s) {
      var on = s.done === true;
      return <div key={s.n} style={{ padding: '8px 10px', borderRadius: 8, background: on ? '#f0fdf4' : '#ffffff', border: '1px solid ' + (on ? '#86efac' : LINE), borderTop: '4px solid ' + (on ? GREEN : AMBER), color: INK }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: on ? GREEN : AMBER, letterSpacing: 0.3 }}>{on ? '✓ DONE' : 'STEP ' + s.n}</div>
        <div style={{ fontSize: 13, fontWeight: 800, color: INK, marginTop: 1 }}>{s.label}</div>
        {s.detail ? <div style={{ fontSize: 11, color: SUB, marginTop: 1 }}>{s.detail}</div> : null}
      </div>;
    })}
  </div>;
}

export function VStepHead(p) {
  return <div data-testid={'validate-step-' + p.n} style={{ display: 'flex', alignItems: 'baseline', gap: 8, margin: '14px 0 6px', paddingTop: 10, borderTop: '1px solid #e2e8f0' }}>
    <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 12, background: p.done ? GREEN : INK, color: '#ffffff', fontSize: 12, fontWeight: 800 }}>{p.done ? '✓' : p.n}</span>
    <span style={{ fontSize: 14, fontWeight: 800, color: INK }}>{p.title}</span>
    {p.hint ? <span style={{ fontSize: 12, color: SUB }}>{p.hint}</span> : null}
  </div>;
}

// What the Hub compared: the Warehouse order it found and each estimate against the billed amount, as one small table.
export function ShipmentCompareTable(p) {
  // Max 24 Dec 2026: an inbound load has no Warehouse order, so it is not told that none was found
  if (p.check && p.check.inbound && (p.check.inbound.load_only || p.check.inbound.marked_outbound)) { return null; }
  var pc = p.check || {};
  var orders = pc.shipment_orders || []; var rows = pc.shipment_comparisons || [];
  var m = pc.shipment_match || {};
  var th = { padding: '6px 10px', textAlign: 'left', fontSize: 11, fontWeight: 800, color: SUB, textTransform: 'uppercase', letterSpacing: 0.3 };
  var td = { padding: '6px 10px', fontSize: 13, color: INK, borderTop: '1px solid #f1f5f9' };
  return <div data-testid="shipment-compare" style={{ borderRadius: 8, border: '1px solid ' + LINE, background: '#ffffff', overflow: 'hidden' }}>
    <div style={{ padding: '8px 10px', fontSize: 13, color: INK, background: '#f8fafc', borderBottom: '1px solid ' + LINE }}>
      {orders.length ? orders.map(function (o, i) { return <span key={o.release + ':' + i} style={{ marginRight: 14 }}><b>{'Warehouse order ' + o.order_id}</b>{' · release ' + o.release}</span>; })
        : <span style={{ color: AMBER, fontWeight: 700 }}>No Warehouse order found for this bill yet</span>}
      {(m.containers || []).length ? <span style={{ color: SUB }}>{' · matched by container ' + m.containers.join(', ')}</span> : null}
      {m.invoice ? <span style={{ color: SUB }}>{' · matched by invoice ' + m.invoice}</span> : null}
    </div>
    {rows.length > 0 && <table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead><tr><th style={th}>Compared with</th><th style={Object.assign({}, th, { textAlign: 'right' })}>Estimate</th><th style={Object.assign({}, th, { textAlign: 'right' })}>Billed</th><th style={Object.assign({}, th, { textAlign: 'right' })}>Difference</th></tr></thead>
      <tbody>{rows.map(function (r, i) {
        var d = (Number(r.actual) || 0) - (Number(r.expected) || 0); var same = Math.abs(d) < 0.005;
        return <tr key={r.source + ':' + i}>
          <td style={td}>{r.source + (r.both ? ', shipping and trucking' : '')}</td>
          <td style={Object.assign({}, td, { textAlign: 'right', fontVariantNumeric: 'tabular-nums' })}>{money(r.expected)}</td>
          <td style={Object.assign({}, td, { textAlign: 'right', fontVariantNumeric: 'tabular-nums' })}>{money(r.actual)}</td>
          <td style={Object.assign({}, td, { textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 800, color: same ? GREEN : d > 0 ? '#b91c1c' : '#1d4ed8' })}>{same ? 'same' : (d > 0 ? '+' : '−') + money(Math.abs(d))}</td>
        </tr>;
      })}</tbody>
    </table>}
  </div>;
}
