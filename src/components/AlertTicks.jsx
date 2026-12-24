'use client';
// v55.83-AJA — ticks for the sender (Max 20 Dec 2026: "The sender cannot see whether a message reached the phone or was open. That's
// important."). One short line per person: how far MY alert about this ticket, draft or team message got, and when.
// The rules and the words are in lib/alert-ticks.js; the Hub only answers about alerts the signed-in person sent (the owner: all).
// It only shows. A person who sent nothing sees nothing, and for them the Hub is asked once and not again.
// Look: true black, square corners, solid status blocks. Every colour is set inline, so it reads the same on a light and a dark screen.
import React, { useEffect, useRef, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { tickBlock, tickLine, tickFinal } from '../lib/alert-ticks';

var C = { bg: '#000000', line: '#303a46', body: '#e8edf2', gold: '#f5b800' };
var TONE = { green: '#3ddc97', blue: '#6fb1ff', grey: '#aab4c0', amber: '#ffb020' };
var SANS = 'Inter, "Segoe UI", system-ui, sans-serif';
var LBL = { font: '700 10.5px ' + SANS, letterSpacing: '.1em', textTransform: 'uppercase' };
var SOON_MS = 10000; var LATER_MS = 60000; var MOST = 120; // a phone reports within seconds; after that once a minute, for two hours at most

export var RANG_EVENT = 'hub-alert-rang'; // a screen that just rang somebody says so, and the ticks are read again at once

// Asks the Hub. Answers { about: [{ id, name, t }] }, or null when it could not be read. A draft (ASK:<order>) is asked about alone, at the
// Ask Max route, which checks first that this person may see that draft.
export function readTicks(about) {
  var draft = about && about.length === 1 ? String(about[0]).match(/^ASK:([1-9][0-9]*)$/) : null;
  var asked = draft ? hubFetch('/api/accounting/preload-invoices/ask?ticks=1&order_id=' + draft[1], { method: 'GET', cache: 'no-store' })
    : hubFetch('/api/phone-alerts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ticks', about: about }) });
  return asked
    .then(function (r) { return r.json(); })
    .then(function (j) { return j && j.ok ? (j.ticks || {}) : null; })
    .catch(function () { return null; });
}
// Is there anything left to wait for?
export function stillMoving(ticks) {
  return Object.keys(ticks || {}).some(function (k) { return (ticks[k] || []).some(function (x) { return !tickFinal(x.t); }); });
}

// about = a list of things ('TKT:<id>'); again = anything that changes when they should be read again.
export function useAlertTicks(about, again) {
  var [ticks, setTicks] = useState({});
  var last = useRef({});
  var key = (about || []).filter(Boolean).join('|');
  useEffect(function () {
    if (!key) { last.current = {}; setTicks({}); return undefined; }
    var on = true; var timer = null; var rounds = 0; var turn = 0;
    var look = function () {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { plan(); return; } // nobody is looking: wait, do not ask
      var mine = ++turn;
      readTicks(key.split('|')).then(function (t) {
        if (!on || mine !== turn) { return; }
        if (t) { last.current = t; setTicks(t); }
        if (stillMoving(last.current)) { plan(); }
      });
    };
    var plan = function () {
      if (!on || rounds >= MOST) { return; }
      rounds++;
      clearTimeout(timer);
      timer = setTimeout(look, rounds === 1 ? SOON_MS : LATER_MS);
    };
    var rang = function () { rounds = 0; look(); };
    look();
    if (typeof window !== 'undefined') { window.addEventListener(RANG_EVENT, rang); }
    return function () { on = false; clearTimeout(timer); if (typeof window !== 'undefined') { window.removeEventListener(RANG_EVENT, rang); } };
  }, [key, again]);
  return ticks;
}

// The lines themselves: the solid blocks in one column, the person and the time beside them. ar = with the Arabic word, on the screens that have both
// (beside the English one, or under it on a phone).
export function TickLines({ list, fmtWhen, ar }) {
  var rows = Array.isArray(list) ? list : [];
  if (!rows.length) { return null; }
  return (
    <div data-ticks="lines" style={{ display: 'grid', gridTemplateColumns: 'fit-content(42%) minmax(0, 1fr)', columnGap: 10, rowGap: 5, alignItems: 'start' }}>
      {rows.map(function (x) {
        var b = tickBlock(x.t);
        return (
          <React.Fragment key={x.id}>
            <span data-ticks="block" data-state={(x.t && x.t.state) || ''} title={b.ar}
              style={Object.assign({}, LBL, { background: TONE[b.tone], color: '#000000', padding: '4px 8px', borderRadius: 2, textAlign: 'center' })}>
              <span style={{ whiteSpace: 'nowrap' }}>{b.label}</span>{ar ? <React.Fragment> <span dir="rtl" style={{ whiteSpace: 'nowrap', letterSpacing: 0 }}>{b.ar}</span></React.Fragment> : null}</span>
            <span data-ticks="words" style={{ font: '500 12.5px/1.6 ' + SANS, color: C.body, overflowWrap: 'anywhere' }}>{tickLine(x.t, x.name, fmtWhen)}</span>
          </React.Fragment>
        );
      })}
    </div>
  );
}

// The small black strip for a ticket and for a draft.
export function TickStrip({ list, fmtWhen, ar, title }) {
  if (!Array.isArray(list) || !list.length) { return null; }
  return (
    <div data-ticks="strip" style={{ background: C.bg, border: '1px solid ' + C.line, borderRadius: 2, padding: '10px 12px', margin: '0 0 16px' }}>
      <div style={Object.assign({}, LBL, { color: C.gold, marginBottom: 7 })}>{(title || 'Phone alerts') + (ar ? ' / تنبيهات الموبايل' : '')}</div>
      <TickLines list={list} fmtWhen={fmtWhen} ar={ar} />
    </div>
  );
}

export default function AlertTicks({ about, again, fmtWhen, ar, title }) {
  var ticks = useAlertTicks([about], again);
  return <TickStrip list={ticks[about]} fmtWhen={fmtWhen} ar={ar} title={title} />;
}
