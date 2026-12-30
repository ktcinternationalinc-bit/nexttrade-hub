'use client';
// The look of Messages in one place (moved out of HubChats.jsx in v55.83-AKF, unchanged): true black, square corners, one gold accent,
// solid status blocks with black letters. Every colour is set inline, so no other style of the Hub changes it.
import React, { useEffect, useState } from 'react';

export var C = { bg: '#000000', panel: '#0b0f14', line: '#303a46', line2: '#5a6573', text: '#ffffff', body: '#e8edf2', sub: '#c9d2dc', mute: '#9aa6b4',
  gold: '#f5b800', red: '#ff5d5d', amber: '#ffb020', green: '#3ddc97', blue: '#6fb1ff', mine: '#1c2530', theirs: '#11161d', goldDark: '#2b2203',
  news: '#7a1414' }; // news (v55.83-AMV): the dark red a conversation with a new message blinks in, and stays in for a person who asks for less movement; white words stand on it
export var SANS = 'Inter, "Segoe UI", system-ui, sans-serif';
export var AR = 'Tahoma, "Segoe UI", Arial, sans-serif';
export var LBL = { font: '700 10.5px ' + SANS, letterSpacing: '.14em', textTransform: 'uppercase' };
// v55.83-AKQ — an iPhone that enlarged the page shows only a part of it, and a box on the whole page is cut off on the right (Max's screen of
// 26 Dec 2026). The veil lies on exactly the part that shows. Enlarged further than that = with two fingers, on purpose: nothing moves.
export function useSeen() {
  var [part, setPart] = useState(null);
  useEffect(function () {
    var v = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!v || !v.addEventListener) { return undefined; }
    var read = function () {
      var n = Number(v.scale) > 1.01 && Number(v.scale) < 1.6 ? { left: v.offsetLeft, top: v.offsetTop, width: v.width, height: v.height } : null;
      setPart(function (old) { return JSON.stringify(old) === JSON.stringify(n) ? old : n; });
    };
    read(); v.addEventListener('resize', read); v.addEventListener('scroll', read);
    return function () { v.removeEventListener('resize', read); v.removeEventListener('scroll', read); };
  }, []);
  return part ? { left: part.left, top: part.top, width: part.width, height: part.height, right: 'auto', bottom: 'auto' } : { left: 0, top: 0, right: 0, bottom: 0, width: 'auto', height: 'auto' };
}
export function Veil({ mark, children }) {
  return <div data-hub-chats={mark} style={Object.assign({ position: 'fixed', zIndex: 980, background: 'rgba(0,0,0,0.72)', display: 'flex', padding: 16, boxSizing: 'border-box', overflow: 'auto' }, useSeen())}>{children}</div>;
}
export var TONE = { red: C.red, blue: C.blue, amber: C.amber, green: C.green, grey: C.mute };

// wrap = long words (a full name) go on a second line instead of pushing what stands beside it away
export function Block({ color, children, mark, blink, wrap }) {
  return <span data-hub-chats={mark || 'block'} data-hub-blink={blink ? 'block' : undefined} style={Object.assign({}, LBL, { background: color, color: '#000000', padding: '3px 7px', borderRadius: 2, whiteSpace: 'nowrap' }, wrap ? { display: 'inline-block', maxWidth: '100%', boxSizing: 'border-box', whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.35 } : null)}>{children}</span>;
}
export function Btn({ mark, onClick, disabled, gold, red, green, redLine, children, ar, flex }) { // redLine = black with a red edge: it ends something, and must not be the button the eye goes to first
  var bg = gold ? C.gold : red ? C.red : green ? C.green : '#000000';
  var solid = gold || red || green;
  return (
    <button type="button" data-hub-chats={mark} disabled={!!disabled} onClick={onClick}
      style={{ flex: flex || '0 0 auto', background: bg, color: solid ? '#000000' : redLine ? C.red : C.text, border: solid ? 0 : '1px solid ' + (redLine ? C.red : C.sub), borderRadius: 2, padding: '8px 12px', minHeight: 44, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1 }}>
      <span style={{ display: 'block', font: '700 12.5px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>{children}</span>
      {ar ? <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 11.5px ' + AR, marginTop: 1 }}>{ar}</span> : null}
    </button>
  );
}
// a small button beside a title
export function MiniBtn({ mark, onClick, disabled, gold, red, children }) {
  return (
    <button type="button" data-hub-chats={mark} disabled={!!disabled} onClick={onClick}
      style={{ flex: '0 0 auto', background: '#000000', color: gold ? C.gold : red ? C.red : C.text, border: '1px solid ' + (gold ? C.gold : red ? C.red : C.sub), borderRadius: 2, padding: '6px 10px', minHeight: 36, font: '700 12.5px ' + SANS, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1, whiteSpace: 'nowrap' }}>{children}</button>
  );
}
// red words when something did not work
export function Wrong({ children, mark }) { return children ? <div data-hub-chats={mark || 'error'} role="alert" style={{ background: C.red, color: '#000000', font: '600 13px/1.4 ' + SANS, padding: '8px 10px', borderRadius: 2, marginBottom: 8 }}>{children}</div> : null; }
export function Label({ children, ar, note }) { return <div style={Object.assign({}, LBL, { color: C.gold, margin: '0 0 6px' })}>{children}{ar ? <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR, letterSpacing: 0, margin: '0 6px', display: 'inline-block' }}>{ar}</span> : null}{note ? <span style={{ color: C.sub }}> · {note}</span> : null}</div>; }
export var FIELD = { width: '100%', boxSizing: 'border-box', background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '10px 12px', font: '400 16px/1.45 ' + SANS };

// names as a person says them: "you", "you and Lee", "Dana, Lee and Kim". me comes first, as "you".
export function peopleWords(ids, me, nameOf) {
  var mine = String(me || '').toLowerCase(); var out = [];
  (ids || []).forEach(function (id) { var v = String(id || '').toLowerCase(); if (v && v !== mine) { out.push(nameOf(v) || 'Someone'); } });
  if ((ids || []).some(function (id) { return String(id || '').toLowerCase() === mine; })) { out.unshift('you'); }
  return out.length > 1 ? out.slice(0, -1).join(', ') + ' and ' + out[out.length - 1] : out[0] || '';
}
