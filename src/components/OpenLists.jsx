'use client';
// v55.83-AKZ — the daily lists of work that is still open, on the screen (Max 26 Dec 2026: "he still has to get it if it's still happening,
// if it's still open"; "it should list the bills and stuff like that"). One drawing, two ways in, like the ticket lists (TicketLists.jsx):
//   OpenListPop  the box that pops up over any screen while the alert waits (PhoneAlerts.jsx draws it in place of the plain box);
//   OpenListBox  the same list opened again: from a tapped phone alert, from Home, and by itself after Back on a record.
// OPEN goes to that record alone. Back brings the list again, with the ones already looked at marked.
// v55.83-ALI — the list of messages that wait for an answer (Max 27 Dec 2026: "any open message gets a reminder every morning, until it is
// acknowledged or responded to") is one of them: Acknowledge stands beside OPEN, and a line that is answered leaves the list.
// It never talks to the database itself: everything goes through /api/open-lists (the `call` the page gives it).
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { useSeen } from './chat-look';
import { WaitLine } from './WaitStrip'; // v55.83-ALN: how many wait behind it
import { createPortal } from 'react-dom';
import { C, SANS, AR, LBL } from './alerts-ui';
import { OPEN_HEAD, OPEN_AR, OPEN_NOTE, MESSAGES_LIST, openHead, openLinkOf } from '../lib/open-lists';

var CSS = '[data-ol="row"]{display:grid;grid-template-columns:104px minmax(0,1fr) 128px 116px 86px;column-gap:12px;align-items:center}' +
  '[data-ol="row"][data-money="0"]{grid-template-columns:118px minmax(0,1fr) 116px 86px}' +
  '@media (max-width:639px){[data-ol="row"],[data-ol="row"][data-money="0"]{grid-template-columns:minmax(0,1fr) auto;row-gap:5px}[data-ol="row"] [data-ol="what"]{grid-column:1;grid-row:2}[data-ol="row"] [data-ol="open"]{grid-column:2;grid-row:2;min-width:92px}[data-ol="row"][data-money="1"] [data-ol="mark"]{display:none}}' +
  '[data-ol="message"]{display:grid;grid-template-columns:minmax(0,1fr) auto 86px;column-gap:12px;align-items:center}[data-ol="message"] [data-ol="open"]{grid-column:3}' +
  '@media (max-width:639px){[data-ol="message"]{grid-template-columns:minmax(0,1fr) minmax(0,1fr);row-gap:9px;column-gap:8px}[data-ol="message"] [data-ol="words"]{grid-column:1 / -1}[data-ol="message"] [data-ol="open"]{grid-column:2}}';
var OPENS = { order: 'the order', bill: 'the bill', invoice: 'the invoice', chat: 'the message', agreement: 'the agreement' };
var PRESS = { borderRadius: 2, padding: '9px 14px', minHeight: 44, font: '700 12.5px ' + SANS, letterSpacing: '.08em', whiteSpace: 'nowrap' };

function Row({ r, money, ready, seen, onOpen }) {
  return (
    <div data-ol="row" data-id={r.id} data-kind={r.kind} data-money={money ? '1' : '0'} data-looked={seen ? '1' : '0'} style={{ borderTop: '1px solid ' + C.line, padding: '10px 0' }}>
      <div dir="auto" data-ol="no" style={{ font: '700 14px/1.3 ' + SANS, color: C.gold, overflowWrap: 'anywhere' }}>{r.no}</div>
      <div data-ol="what" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <div dir="auto" style={{ font: '600 14.5px/1.4 ' + SANS, color: C.text, textAlign: 'left' }}>{r.what}</div>
        {r.note ? <div data-ol="note" style={{ font: '400 13px/1.45 ' + SANS, color: C.body, marginTop: 2 }}>{r.note}</div> : null}
        {seen ? <div data-ol="looked" style={{ font: '600 12.5px/1.4 ' + SANS, color: C.grey, marginTop: 2 }}>You looked at it</div> : null}
      </div>
      {money ? <div data-ol="money" style={{ font: '700 14px/1.3 ' + SANS, color: C.text, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{r.amount}</div> : null}
      <span data-ol="mark" style={Object.assign({}, LBL, { background: r.kind === 'order' ? C.red : C.amber, color: '#000000', padding: '5px 8px', borderRadius: 2, textAlign: 'center', letterSpacing: '.05em', justifySelf: 'end' })}>{r.mark}</span>
      <button type="button" data-ol="open" disabled={!ready || !r.open} onClick={function () { onOpen(r); }} aria-label={'Open ' + (OPENS[r.kind] || 'it') + ' ' + r.no}
        style={{ background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '9px 14px', minHeight: 40, font: '700 12.5px ' + SANS, letterSpacing: '.08em', whiteSpace: 'nowrap', cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.55 }}>OPEN</button>
    </div>
  );
}
// one conversation, or one agreement, that waits for this person. acking = the line whose Acknowledge is on its way
function MessageRow({ r, ready, acking, onOpen, onAck }) {
  var ok = ready && !acking; var how = { cursor: ok ? 'pointer' : 'default', opacity: ok || acking === r.id ? 1 : 0.55 };
  return (
    <div data-ol="message" data-id={r.id} data-kind={r.kind} style={{ borderTop: '1px solid ' + C.line, padding: '11px 0' }}>
      <div data-ol="words" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <div dir="auto" data-ol="no" style={{ font: '700 15px/1.35 ' + SANS, color: C.text, textAlign: 'left' }}>{r.no}</div>
        <div data-ol="what" style={{ font: '400 13.5px/1.45 ' + SANS, color: C.body, marginTop: 2 }}>{r.what}</div>
        {r.note ? <div data-ol="note" style={{ font: '600 13px/1.4 ' + SANS, color: C.amber, marginTop: 2 }}>{r.note}</div> : null}
      </div>
      {r.ack && r.ack.length ? <button type="button" data-ol="ack" disabled={!ok} onClick={function () { onAck(r); }} aria-label={'Acknowledge ' + r.no}
        style={Object.assign({ background: '#000000', color: C.text, border: '1px solid ' + C.sub }, PRESS, how)}>{acking === r.id ? 'SAVING…' : 'ACKNOWLEDGE'}</button> : null}
      <button type="button" data-ol="open" disabled={!ok} onClick={function () { onOpen(r); }} aria-label={'Open ' + (OPENS[r.kind] || 'it') + ' ' + r.no}
        style={Object.assign({ background: C.gold, color: '#000000', border: '1px solid ' + C.gold }, PRESS, how)}>OPEN</button>
    </div>
  );
}
function parts(rows) { // Egypt invoices stand by year, the newest first
  var out = []; var by = {};
  rows.forEach(function (r) { var k = r.group || ''; if (!by[k]) { by[k] = { key: k, rows: [] }; out.push(by[k]); } by[k].rows.push(r); });
  return out;
}

// The drawing alone (no reading), so the tests can render it. pop = it waits for this person: "Remind me in 30 minutes" puts it off, and
// "Close for today" ends it for the day (the alert counts as opened; what is still open comes again the next morning).
// acking, wrong, onAck: the list of messages only (wrong = Acknowledge could not be saved)
export function OpenListCard({ list, data, error, pop, count, when, ready, seen, acking, wrong, onOpen, onAck, onDone, onLater, onClose, onAgain }) {
  var part = useSeen(); var d = data; var rows = d ? d.rows : []; var head = openHead(list);
  var more = Math.max(0, Number(count || 1) - 1); var s = seen || {}; var ok = ready !== false;
  var money = rows.some(function (r) { return !!r.amount; });
  var letters = list === MESSAGES_LIST; // v55.83-ALI
  var title = !d ? OPEN_HEAD[head] : rows.length ? d.title : letters ? 'Nothing waits for your answer any more' : 'Nothing is open here any more';
  var button = function (mark, label, ar, onPress, gold, basis) {
    return (
      <button type="button" data-ol={mark} disabled={!ok} onClick={onPress}
        style={{ flex: '1 1 ' + basis + 'px', background: gold ? C.gold : '#000000', color: gold ? '#000000' : C.text, border: '1px solid ' + (gold ? C.gold : C.sub), borderRadius: 2, padding: '9px 14px', minHeight: 52, cursor: ok ? 'pointer' : 'default', opacity: ok ? 1 : 0.55 }}>
        <span style={{ display: 'block', font: '700 13.5px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>{label}</span>
        <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12px ' + AR, marginTop: 2 }}>{ar}</span>
      </button>
    );
  };
  return (
    <div data-ol={pop ? 'pop-veil' : 'box-veil'} style={Object.assign({ position: 'fixed', zIndex: pop ? 990 : 985, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12, boxSizing: 'border-box', overflow: 'auto' }, part)}>
      <style>{CSS}</style>
      <div data-ol="card" data-phone-alerts="pop" data-list={list} role="dialog" aria-modal="true" aria-labelledby="open-list-title" tabIndex={-1}
        style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, width: '100%', maxWidth: 820, maxHeight: '100%', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', outline: 'none', fontFamily: SANS }}>
        <div style={{ background: C.gold, color: '#000000', padding: '9px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={Object.assign({}, LBL, { fontSize: 12, color: '#000000' })}>{OPEN_HEAD[head]}</span>
          <span data-ol="corner" style={{ font: '700 11px ' + SANS, letterSpacing: '.08em', color: '#000000', whiteSpace: 'nowrap' }}>{pop && more > 0 ? '1 OF ' + (more + 1) : when || ''}</span>
        </div>
        <div style={{ padding: '14px 16px 4px', overflowY: 'auto', minHeight: 0 }}>
          <h2 id="open-list-title" style={{ font: '700 20px/1.3 ' + SANS, color: C.text, margin: 0, overflowWrap: 'anywhere' }}>{title}</h2>
          {d && rows.length && d.under ? <div data-ol="under" style={{ font: '600 13.5px/1.45 ' + SANS, color: C.sub, marginTop: 2 }}>{d.under}</div> : null}
          {rows.length ? <div dir="rtl" lang="ar" style={{ font: '700 14px/1.6 ' + AR, color: C.gold, margin: '2px 0 10px', textAlign: 'left' }}>{OPEN_AR[head]}</div> : <div style={{ height: 10 }} />}
          {error ? <div data-ol="error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13.5px/1.45 ' + SANS, padding: '9px 12px', borderRadius: 2, marginBottom: 10 }}>{error} <button type="button" data-ol="again" onClick={onAgain} style={{ background: '#000000', color: C.text, border: 0, borderRadius: 2, padding: '6px 12px', marginLeft: 8, font: '700 12.5px ' + SANS, cursor: 'pointer' }}>TRY AGAIN</button></div> : null}
          {wrong ? <div data-ol="wrong" role="alert" style={{ background: C.red, color: '#000000', font: '600 13.5px/1.45 ' + SANS, padding: '9px 12px', borderRadius: 2, marginBottom: 10 }}>{wrong}</div> : null}
          {!d && !error ? <div data-ol="loading" style={{ font: '500 14px/1.5 ' + SANS, color: C.sub, padding: '6px 0 12px' }}>Reading the list…</div> : null}
          {parts(rows).map(function (p) {
            return (
              <div key={p.key || 'all'}>
                {p.key ? <div data-ol="heading" style={Object.assign({}, LBL, { color: C.gold, borderTop: '1px solid ' + C.line, padding: '10px 0 8px' })}>{p.key + ' · ' + p.rows.length}</div> : null}
                {p.rows.map(function (r) { return letters ? <MessageRow key={r.id} r={r} ready={ok} acking={acking} onAck={onAck} onOpen={function (x) { onOpen(x, d); }} /> : <Row key={r.id} r={r} money={money} ready={ok} seen={s[list + '|' + r.id] === true} onOpen={function (x) { onOpen(x, d); }} />; })}
              </div>
            );
          })}
        </div>
        <div style={{ padding: '12px 16px 16px', borderTop: '1px solid ' + C.line }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {rows.length === 1 && rows[0].open && !letters ? button('main', 'Open ' + (OPENS[rows[0].kind] || 'it'), 'افتحها', function () { onOpen(rows[0], d); }, true, 200) : null}
            {pop ? button('done', 'Close for today', 'اقفل لليوم', onDone, rows.length !== 1 && !letters, 130) : null}
            {pop ? button('later', 'Remind me in 30 minutes', 'ذكّرني بعد نص ساعة', onLater, false, 150) : button('close', 'Close', 'إغلاق', onClose, false, 160)}
          </div>
          <div style={{ font: '400 12.5px/1.5 ' + SANS, color: C.sub, marginTop: 10 }}>{OPEN_NOTE[head]}{pop && more > 0 ? ' ' + more + (more === 1 ? ' more alert' : ' more alerts') + ' after this one.' : ''}</div>
          {pop ? null : <WaitLine of="list" />}
        </div>
      </div>
    </div>
  );
}

var kept = { key: '', data: null }; // the last list read: Back on a record shows it at once, while it is read again. Never the list of messages: it is one person's own
export function forgetOpenLists() { kept = { key: '', data: null }; }
function useOpenList(call, list, n) {
  var [s, setS] = useState({ key: '', data: null, error: '' });
  var [turn, setTurn] = useState(0);
  var [acking, setAcking] = useState(''); var [wrong, setWrong] = useState(''); var busy = useRef(false); // v55.83-ALI
  var callRef = useRef(call); callRef.current = call;
  useEffect(function () {
    var here = true; setWrong('');
    setS(function (old) { return { key: list, data: old.key === list && old.data ? old.data : kept.key === list ? kept.data : null, error: '' }; });
    Promise.resolve().then(function () { return callRef.current({ action: 'list', list: list }); }).then(function (j) {
      if (!here) { return; }
      busy.current = false; setAcking('');
      if (j && j.ok && Array.isArray(j.rows)) { if (list !== MESSAGES_LIST) { kept = { key: list, data: j }; } setS({ key: list, data: j, error: '', fresh: true }); }
      else { setS({ key: list, data: null, error: (j && j.error) || 'The list could not be read right now.', never: !!j && (j.why === 'gone' || j.why === 'not_yours') }); }
    }, function () { if (here) { busy.current = false; setAcking(''); setS({ key: list, data: null, error: 'The list could not be read right now.' }); } });
    return function () { here = false; };
  }, [list, n, turn]); // eslint-disable-line react-hooks/exhaustive-deps
  var again = function () { setTurn(function (t) { return t + 1; }); };
  // Acknowledge on one line: saved, then the list is read again (the line is gone). One at a time.
  var ack = function (row) {
    if (busy.current) { return; }
    busy.current = true; setAcking(row.id); setWrong('');
    var not = function (j) { busy.current = false; setAcking(''); setWrong((j && j.error) || 'It could not be saved right now. Press Acknowledge again.'); };
    Promise.resolve().then(function () { return callRef.current({ action: 'ack', chat: row.chat, lines: row.ack }); }).then(function (j) { if (j && j.ok) { again(); } else { not(j); } }, function () { not(null); });
  };
  return Object.assign({}, s.key === list ? s : { data: null, error: '' }, { again: again, ack: ack, acking: acking, wrong: wrong });
}

// The box that pops up. The alert waits until one of its buttons is pressed; a list that is empty by now is done by itself.
export function OpenListPop({ list, count, when, ready, seen, call, onOpen, onDone, onLater }) {
  var l = useOpenList(call, list, 0);
  var done = useRef(onDone); done.current = onDone;
  var empty = l.never || (!!l.fresh && l.data.rows.length === 0); // everything is done by now, or it is not a list this person may read (any more)
  useEffect(function () { if (empty) { done.current(); } }, [empty]);
  if (empty) { return null; }
  return <OpenListCard pop list={list} data={l.data} error={l.error} count={count} when={when} ready={ready} seen={seen} acking={l.acking} wrong={l.wrong} onAck={l.ack} onOpen={onOpen} onDone={onDone} onLater={onLater} onAgain={l.again} />;
}
// The same list, opened by the person. box = { list, n } or null
export default function OpenListBox({ box, call, seen, onOpen, onClose }) {
  var [mounted, setMounted] = useState(false);
  var close = useRef(onClose); close.current = onClose;
  useEffect(function () { setMounted(true); }, []);
  useEffect(function () {
    if (!box) { return undefined; }
    var key = function (e) { if (e.key === 'Escape') { close.current(); } };
    document.addEventListener('keydown', key);
    return function () { document.removeEventListener('keydown', key); };
  }, [!!box]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!box || !mounted || typeof document === 'undefined' || !document.body) { return null; } // over the whole page, so it is read once
  return createPortal(<OpenOne key={openLinkOf(box.list)} box={box} call={call} seen={seen} onOpen={onOpen} onClose={onClose} />, document.body);
}
function OpenOne({ box, call, seen, onOpen, onClose }) {
  var l = useOpenList(call, box.list, box.n);
  return <OpenListCard list={box.list} data={l.data} error={l.error} seen={seen} acking={l.acking} wrong={l.wrong} onAck={l.ack} onOpen={onOpen} onClose={onClose} onAgain={l.again} />;
}
