'use client';
// Ask the Hub — an answer from the records (Max 30 Dec 2026): the short answer first, then neat tables, and every release, invoice or
// bill number opens its record. Sharp black like the rest of Home. On a phone each row stands as its own small block.
import React, { useState } from 'react';
import InvoicePeek from './InvoicePeek';
import { answerBlocks, cellText, FIRST_ROWS, isFigure, tagTone } from '../lib/ask-answer-view';

var C = { panel: '#0b0d10', head: '#14181d', line: '#303a46', line2: '#5a6573', text: '#ffffff', sub: '#c9d2dc', mute: '#8b97a6', gold: '#f5b800', red: '#ff5d5d', amber: '#ffb020', green: '#3ddc97', blue: '#6fb1ff' };
var MONO = '"JetBrains Mono", Consolas, monospace';
var TONE = { good: C.green, bad: C.red, wait: C.amber, plain: C.sub };
var CSS = '.ask-t{width:100%;border-collapse:collapse;font:500 13px/1.4 Inter,"Segoe UI",sans-serif}'
  + '.ask-t th{font:700 10.5px Inter,"Segoe UI",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#8b97a6;text-align:left;padding:8px 12px;border-bottom:1px solid #5a6573;white-space:nowrap}'
  + '.ask-t td{padding:8px 12px;border-bottom:1px solid #1d242c;color:#fff;vertical-align:top}'
  + '.ask-t tr:last-child td{border-bottom:0}'
  + '.ask-t .fig{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}'
  + '.ask-t .nob{white-space:nowrap}'
  + 'button.ask-open{display:inline;min-height:0;min-width:0;line-height:inherit;letter-spacing:inherit;vertical-align:baseline;background:transparent;border:0;border-bottom:1px solid #f5b800;border-radius:0;padding:0;margin:0;position:relative;color:#f5b800;font:inherit;font-weight:700;cursor:pointer;text-align:left}'
  + 'button.ask-open.one{white-space:nowrap}'
  + 'button.ask-open:hover,button.ask-open:focus-visible{background:#f5b800;color:#000}'
  + '@media (max-width:640px){.ask-wide thead{display:none}.ask-wide,.ask-wide tbody,.ask-wide tr{display:block}'
  + '.ask-wide tr{padding:10px 12px;border-bottom:1px solid #303a46}.ask-wide tr:last-child{border-bottom:0}'
  + '.ask-wide td{display:flex;justify-content:space-between;gap:14px;padding:3px 0;border:0;text-align:right;white-space:normal}'
  + '.ask-wide td:before{content:attr(data-l);color:#8b97a6;font-size:12px;text-align:left;flex:0 0 auto;max-width:45%}'
  + '.ask-wide td:first-child{font-size:15px;font-weight:700;justify-content:flex-start;text-align:left}.ask-wide td:first-child:before{content:none}'
  + '.ask-wide td.none{display:none}button.ask-open:after{content:"";position:absolute;top:-9px;bottom:-7px;left:-6px;right:-6px}}' // on a phone the number is easier to hit than it is tall;

function Tone(props) {
  var c = TONE[tagTone(props.v)];
  return <span style={{ color: c, fontWeight: 700, whiteSpace: 'nowrap' }}>{props.children}</span>;
}
function Parts(props) {
  return props.parts.map(function (p, i) {
    if (p.open) { return <button key={i} type="button" className="ask-open one" data-ask-open={p.open.kind} title={'Open ' + p.t} onClick={function () { props.onOpen(p.open, p.t); }}>{p.t}</button>; }
    return p.b ? <strong key={i} style={{ fontWeight: 700 }}>{p.t}</strong> : <React.Fragment key={i}>{p.t}</React.Fragment>;
  });
}
export function RecordTable(props) {
  var t = props.table; var [all, setAll] = useState(false);
  var facts = t.cols.length === 2; // one record as a list of facts
  var rows = all ? t.rows : t.rows.slice(0, facts ? 30 : FIRST_ROWS); var hidden = t.rows.length - rows.length; var more = t.total_rows - t.rows.length;
  return (
    <div data-ask-table={t.id} style={{ border: '1px solid ' + C.line, borderTop: '2px solid ' + C.gold, background: C.panel, minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', padding: '9px 12px', background: C.head, borderBottom: '1px solid ' + C.line }}>
        <span style={{ font: '700 13px Inter, "Segoe UI", sans-serif', color: C.text }}>{t.title}</span>
        <span style={{ font: '600 11px ' + MONO, color: C.sub }}>{[t.business, t.currency, facts ? '' : t.total_rows + (t.total_rows === 1 ? ' row' : ' rows')].filter(Boolean).join(' · ')}</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className={'ask-t' + (facts ? '' : ' ask-wide')}>
          {!facts && <thead><tr>{t.cols.map(function (c) { return <th key={c.k} className={isFigure(c) ? 'fig' : ''}>{c.label}</th>; })}</tr></thead>}
          <tbody>
            {rows.map(function (r, i) {
              return (
                <tr key={i}>
                  {t.cols.map(function (c, j) {
                    var text = cellText(c, r[c.k]); var open = r._open && r._open[c.k];
                    var fact = facts && j === 0;
                    return (
                      <td key={c.k} data-l={c.label} className={(isFigure(c) ? 'fig' : c.t === 'date' || (j === 0 && !facts) ? 'nob' : '') + (text ? '' : ' none')} style={fact ? { color: C.mute, width: '34%' } : undefined}>
                        {open && text ? <button type="button" className={'ask-open' + (text.length <= 20 ? ' one' : '')} data-ask-open={open.kind} title={'Open ' + text} onClick={function () { props.onOpen(open, text); }}>{text}</button> : c.t === 'tag' && text ? <Tone v={text}>{text}</Tone> : text}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(hidden > 0 || (all && more > 0)) && (
        <div style={{ borderTop: '1px solid ' + C.line, padding: '8px 12px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          {hidden > 0 && <button type="button" data-ask-all={t.id} onClick={function () { setAll(true); }} style={{ background: 'transparent', color: C.gold, border: '1px solid ' + C.line2, borderRadius: 2, padding: '7px 12px', minHeight: 36, font: '700 12px Inter, "Segoe UI", sans-serif', cursor: 'pointer' }}>Show all {t.rows.length}</button>}
          {all && more > 0 && <span style={{ color: C.sub, fontSize: 12.5 }}>{more} more rows are not listed here. Ask for a shorter period or one customer to see them.</span>}
        </div>
      )}
      {t.source && <div style={{ padding: '6px 12px 8px', fontSize: 11.5, color: C.mute, borderTop: '1px solid #1d242c' }}>From: {t.source}</div>}
    </div>
  );
}

// props: answer (with [[T1]] marks), tables, links, lookedIn, onOpenRecord(target, label)
export default function AskAnswer(props) {
  var [peek, setPeek] = useState(null);
  var tables = {}; (props.tables || []).forEach(function (t) { tables[t.id] = t; });
  // a USA invoice opens over Home, the answer stays where it is; every other record opens in its own screen with a Back button
  function onOpen(target, label) { if (target.kind === 'usa_invoice') { setPeek(target.id); return; } if (props.onOpenRecord) { props.onOpenRecord(target, label); } }
  return (
    <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
      <style>{CSS}</style>
      {answerBlocks(props.answer, props.links).map(function (b, i) {
        if (b.table) { return tables[b.table] ? <RecordTable key={i} table={tables[b.table]} onOpen={onOpen} /> : null; }
        return <div key={i} dir="auto" style={{ font: '500 15.5px/1.55 Inter, "Segoe UI", sans-serif', color: C.text, minWidth: 0, overflowWrap: 'anywhere' }}>{b.lines.map(function (parts, j) { return <div key={j} style={{ marginTop: j ? 6 : 0 }}><Parts parts={parts} onOpen={onOpen} /></div>; })}</div>;
      })}
      {props.lookedIn && props.lookedIn.length > 0 && <div data-ask-hub="looked-in" style={{ fontSize: 12, color: C.mute, lineHeight: 1.5 }}>Looked in: {props.lookedIn.join('; ')}.</div>}
      {peek && <InvoicePeek invoiceId={peek} onClose={function () { setPeek(null); }} onEdit={props.onOpenRecord ? function (id) { setPeek(null); props.onOpenRecord({ kind: 'usa_invoice', id: id }, ''); } : undefined} />}
    </div>
  );
}
