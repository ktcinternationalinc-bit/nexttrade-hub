'use client';
// v55.83-AIP — the small pieces both boxes of "Alerts & messages" are made of (moved out of AlertsMessages.jsx, not changed): the
// approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React from 'react';

export var C = { bg: '#000000', panel: '#0b0f14', panel2: '#151c24', line: '#303a46', line2: '#5a6573', text: '#ffffff', body: '#e8edf2', sub: '#c9d2dc',
  gold: '#f5b800', red: '#ff5d5d', amber: '#ffb020', green: '#3ddc97', grey: '#9aa6b4' };
export var SANS = 'Inter, "Segoe UI", system-ui, sans-serif';
export var AR = 'Tahoma, "Segoe UI", Arial, sans-serif';
export var LBL = { font: '700 11px ' + SANS, letterSpacing: '.1em', textTransform: 'uppercase' };

export function Block({ color, children, mark }) {
  return <span data-am={mark || 'block'} style={Object.assign({}, LBL, { display: 'inline-block', background: color, color: '#000000', padding: '4px 8px', borderRadius: 2 })}>{children}</span>;
}
export function Btn({ mark, onClick, disabled, on, children, small }) {
  return (
    <button type="button" data-am={mark} aria-pressed={on === undefined ? undefined : !!on} disabled={!!disabled} onClick={onClick}
      style={{ background: on ? C.gold : '#000000', color: on ? '#000000' : C.text, border: '1px solid ' + (on ? C.gold : C.line2), borderRadius: 2, padding: small ? '6px 10px' : '9px 13px', minHeight: small ? 34 : 40, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1, font: '600 13px ' + SANS }}>{children}</button>
  );
}
export function Err({ text }) { return text ? <div data-am="error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13.5px/1.45 ' + SANS, padding: '9px 12px', borderRadius: 2, margin: '10px 0' }}>{text}</div> : null; }
export var BOX = { background: C.panel, border: '1px solid ' + C.line, borderRadius: 2, padding: '16px 18px', marginBottom: 16 };
export var H2 = { font: '700 18px/1.3 ' + SANS, color: C.text, margin: 0 };
export var SUB = { font: '400 13.5px/1.5 ' + SANS, color: C.sub, margin: '3px 0 0' };
export var ARL = { font: '400 13px/1.6 ' + AR, color: C.sub, margin: '2px 0 0' };
export var CHIP = { display: 'inline-flex', alignItems: 'center', gap: 2, background: C.panel2, border: '1px solid ' + C.line2, borderRadius: 2, minHeight: 34, font: '600 13.5px ' + SANS, color: C.text };

// one name, with × when it can be taken off
export function Chip({ name, onOff, busy, bad, fixed, mark }) {
  return (
    <span data-am={mark || 'chip'} style={Object.assign({}, CHIP, { borderColor: fixed ? C.green : bad ? C.red : C.line2, padding: onOff ? '0 0 0 10px' : '0 10px' })}>
      <span dir="auto">{name}</span>
      {onOff ? <button type="button" data-am="off" aria-label={'Take off ' + name} disabled={!!busy} onClick={onOff} style={{ background: 'transparent', color: C.sub, border: 0, padding: '0 10px', minHeight: 34, minWidth: 34, cursor: busy ? 'default' : 'pointer', font: '700 15px ' + SANS }}>×</button> : null}
    </span>
  );
}
// "+ add": the phone's own list of names
export function Add({ people, onPick, busy, mark }) {
  if (!people.length) { return null; }
  return (
    <select data-am={mark || 'add'} aria-label="Add a person" value="" disabled={!!busy} onChange={function (e) { if (e.target.value) { onPick(e.target.value); } }}
      style={{ background: '#000000', color: C.gold, border: '1px dashed ' + C.gold, borderRadius: 2, minHeight: 34, padding: '0 6px', font: '700 13.5px ' + SANS, cursor: 'pointer', maxWidth: 130 }}>
      <option value="" style={{ background: '#000000', color: C.gold }}>+ add</option>
      {people.map(function (p) { return <option key={p.id} value={p.id} style={{ background: '#000000', color: '#ffffff' }}>{p.name}</option>; })}
    </select>
  );
}
