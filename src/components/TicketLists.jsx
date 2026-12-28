'use client';
// v55.83-AJG — the four daily ticket lists on the screen (Max 24 Dec 2026: "a daily one with all of their overdue tickets ... Those
// should be pop-ups as well"; "if I close it, I should be able to go back and open that so I can look at all the tickets that were
// closed"). One drawing, two ways in:
//   TicketListPop  the box that pops up over any screen while the alert waits (PhoneAlerts.jsx draws it in place of the plain box);
//   TicketListBox  the same list opened again: from a tapped phone alert, from Home, and by itself after Back on a ticket.
// OPEN goes to the ticket. Back on the ticket brings the list again, with the ones already looked at marked.
// It never talks to the database itself: everything goes through /api/ticket-lists (the `call` the page gives it).
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { useSeen } from './chat-look'; // v55.83-AKQ
import { WaitLine } from './WaitStrip'; // v55.83-ALN: how many wait behind it
import { createPortal } from 'react-dom';
import { C, SANS, AR, LBL } from './alerts-ui';
import { LIST_HEAD, MY_HEAD, listTitle, listArabic, lateWords, dueWords, addDays, linkOf } from '../lib/ticket-reminders';

var CSS = '[data-tl="row"]{display:grid;grid-template-columns:86px minmax(0,1fr) auto auto;column-gap:12px;align-items:center}' +
  '@media (max-width:599px){[data-tl="row"]{grid-template-columns:minmax(0,1fr) auto;row-gap:8px}[data-tl="row"] [data-tl="what"]{grid-column:1 / -1;grid-row:2}[data-tl="row"] [data-tl="open"]{grid-column:1 / -1}}';
var TITLE = { overflowWrap: 'anywhere', minWidth: 0 };

function Mark({ color, children, mark }) {
  return <span data-tl={mark || 'mark'} style={Object.assign({}, LBL, { background: color, color: '#000000', padding: '5px 9px', borderRadius: 2, whiteSpace: 'nowrap', justifySelf: 'end' })}>{children}</span>;
}
function Row({ r, list, today, ready, seen, onOpen, timeOf }) {
  var looked = list === 'closed' ? r.looked || seen : seen;
  var mark = list === 'closed' ? (looked ? <Mark color={C.grey} mark="looked">Looked at</Mark> : <Mark color={C.gold} mark="new">New</Mark>)
    : list === 'late' ? <Mark color={C.red}>{lateWords(r.days)}</Mark> : list === 'today' ? <Mark color={C.amber}>Due today</Mark> : <Mark color="#ffd166">{'Due ' + dueWords(r.due || addDays(today, 1))}</Mark>;
  return (
    <div data-tl="row" data-id={r.id} data-looked={looked ? '1' : '0'} style={{ borderTop: '1px solid ' + C.line, padding: '10px 0' }}>
      <div style={{ font: '700 13.5px/1.3 ' + SANS, color: C.gold, whiteSpace: 'nowrap' }}>{r.number || 'Ticket'}</div>
      <div data-tl="what" style={TITLE}>
        <div dir="auto" style={{ font: '600 14.5px/1.4 ' + SANS, color: C.text }}>{r.title || 'No title'}</div>
        {list === 'closed' ? <div data-tl="closed-by" style={{ font: '600 13px/1.45 ' + SANS, color: C.sub, marginTop: 2 }}>Closed by {r.closed_by}{timeOf(r.closed_at) ? ' · ' + timeOf(r.closed_at) : ''}</div> : null}
        {list === 'closed' && r.words ? <div data-tl="words" dir="auto" style={{ font: '400 13.5px/1.45 ' + SANS, color: C.body, marginTop: 2 }}>{r.words}</div> : null}
        {list !== 'closed' && seen ? <div data-tl="looked" style={{ font: '600 12.5px/1.4 ' + SANS, color: C.grey, marginTop: 2 }}>You looked at it</div> : null}
      </div>
      {mark}
      <button type="button" data-tl="open" disabled={!ready} onClick={function () { onOpen(r); }} aria-label={'Open ' + (r.number || 'the ticket')}
        style={{ background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '9px 14px', minHeight: 40, font: '700 12.5px ' + SANS, letterSpacing: '.08em', whiteSpace: 'nowrap', cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.55 }}>OPEN TICKET</button>
    </div>
  );
}
function Heading({ children }) { return <div data-tl="heading" style={Object.assign({}, LBL, { color: C.gold, borderTop: '1px solid ' + C.line, padding: '10px 0 8px' })}>{children}</div>; }
// the rows in parts: the closed ones by day, somebody else's or the team's by the person who has them
function parts(data) {
  var out = []; var by = {};
  (data.rows || []).forEach(function (r) {
    var k = data.list === 'closed' ? r.day : data.who === 'team' ? r.has || 'Nobody' : '';
    if (!by[k]) { by[k] = { key: k, rows: [] }; out.push(by[k]); }
    by[k].rows.push(r);
  });
  return out;
}
var NOTE = {
  soon: 'OPEN TICKET opens the whole ticket: answer it, close it or give it a new date.', today: 'OPEN TICKET opens the whole ticket: answer it, close it or give it a new date.',
  late: 'The oldest first. OPEN TICKET opens the whole ticket: answer it, close it or give it a new date. The list comes back every morning with whatever is still late.',
  // Max 24 Dec 2026: "I should be able to open up the entire ticket to see it, to see how they closed it, all the messages ... Not just the title"
  closed: 'OPEN TICKET shows the whole ticket: every message and how it was closed. Back on the ticket brings you to this list again. You find it again on Home, under Also here.',
};
// The drawing alone (no reading), so the tests can render it. pop = it waits for this person: "Remind me in 30 minutes" puts it off, and
// "Close for today" ends it for the day (the alert counts as opened; the next one comes the next morning).
export function TicketListCard({ list, of, data, error, pop, count, when, ready, seen, fmtWhen, onOpen, onAll, onDone, onLater, onClose, onAgain }) {
  var part = useSeen(); var d = data; var rows = d ? d.rows : []; var closed = list === 'closed';
  var today = d ? d.today : '';
  var n = closed ? rows.filter(function (r) { return r.day === addDays(today, -1); }).length : rows.length;
  var more = Math.max(0, Number(count || 1) - 1); var s = seen || {}; var ok = ready !== false;
  var timeOf = function (iso) { try { return fmtWhen ? fmtWhen(iso) : ''; } catch (e) { return ''; } };
  var title = !d ? LIST_HEAD[list] : rows.length && n ? listTitle(list, n, d.who) : closed && rows.length ? 'Nothing was closed yesterday. The days before:' : list === 'late' ? 'Nothing is overdue any more' : closed ? 'Nothing was closed in the last week' : 'Nothing is waiting here any more';
  var only = rows.length === 1 && !closed; // one ticket: the big button opens it
  var button = function (mark, label, ar, onPress, gold, basis) {
    return (
      <button type="button" data-tl={mark} disabled={!ok} onClick={onPress}
        style={{ flex: '1 1 ' + basis + 'px', background: gold ? C.gold : '#000000', color: gold ? '#000000' : C.text, border: '1px solid ' + (gold ? C.gold : C.sub), borderRadius: 2, padding: '9px 14px', minHeight: 52, cursor: ok ? 'pointer' : 'default', opacity: ok ? 1 : 0.55 }}>
        <span style={{ display: 'block', font: '700 13.5px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>{label}</span>
        <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12px ' + AR, marginTop: 2 }}>{ar}</span>
      </button>
    );
  };
  return (
    <div data-tl={pop ? 'pop-veil' : 'box-veil'} style={Object.assign({ position: 'fixed', zIndex: pop ? 990 : 985, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12, boxSizing: 'border-box', overflow: 'auto' }, part)}>
      <style>{CSS}</style>
      <div data-tl="card" data-phone-alerts="pop" data-list={list} role="dialog" aria-modal="true" aria-labelledby="ticket-list-title" tabIndex={-1}
        style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, width: '100%', maxWidth: 780, maxHeight: '100%', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', outline: 'none', fontFamily: SANS }}>
        <div style={{ background: C.gold, color: '#000000', padding: '9px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={Object.assign({}, LBL, { fontSize: 12, color: '#000000' })}>{(of ? LIST_HEAD : MY_HEAD)[list]}</span>
          <span data-tl="corner" style={{ font: '700 11px ' + SANS, letterSpacing: '.08em', color: '#000000', whiteSpace: 'nowrap' }}>{pop && more > 0 ? '1 OF ' + (more + 1) : when || ''}</span>
        </div>
        <div style={{ padding: '14px 16px 4px', overflowY: 'auto', minHeight: 0 }}>
          <h2 id="ticket-list-title" style={{ font: '700 20px/1.3 ' + SANS, color: C.text, margin: 0, overflowWrap: 'anywhere' }}>{title}</h2>
          {d && rows.length && n && !d.who ? <div dir="rtl" lang="ar" style={{ font: '700 14px/1.6 ' + AR, color: C.gold, margin: '2px 0 10px', textAlign: 'left' }}>{listArabic(list, n)}</div> : <div style={{ height: 10 }} />}
          {error ? <div data-tl="error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13.5px/1.45 ' + SANS, padding: '9px 12px', borderRadius: 2, marginBottom: 10 }}>{error} <button type="button" data-tl="again" onClick={onAgain} style={{ background: '#000000', color: C.text, border: 0, borderRadius: 2, padding: '6px 12px', marginLeft: 8, font: '700 12.5px ' + SANS, cursor: 'pointer' }}>TRY AGAIN</button></div> : null}
          {!d && !error ? <div data-tl="loading" style={{ font: '500 14px/1.5 ' + SANS, color: C.sub, padding: '6px 0 12px' }}>Reading the list…</div> : null}
          {d ? parts(d).map(function (p) {
            return (
              <div key={p.key || 'all'}>
                {closed ? <Heading>{(p.key === addDays(today, -1) ? 'Yesterday · ' : '') + dueWords(p.key) + ' · ' + p.rows.length}</Heading> : p.key ? <Heading>{p.key + ' · ' + p.rows.length}</Heading> : null}
                {p.rows.map(function (r) { return <Row key={r.id} r={r} list={list} today={today} ready={ok} seen={s[r.id] === true} onOpen={onOpen} timeOf={timeOf} />; })}
              </div>
            );
          }) : null}
        </div>
        <div style={{ padding: '12px 16px 16px', borderTop: '1px solid ' + C.line }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {closed ? null
              : only ? button('main', 'Open the ticket', 'افتح التذكرة', function () { onOpen(rows[0]); }, true, 200)
                : !d || rows.length ? button('main', of ? 'Open the tickets' : 'Open my tickets', of ? 'افتح التذاكر' : 'افتح تذاكري', onAll, true, 200) : null}
            {/* Max 24 Dec 2026: "there should also be just a close button ... So it'll be closed for that day. So it doesn't have to come up every 30 minutes" */}
            {pop && closed ? button('done', 'Close for today', 'اقفل لليوم', onDone, true, 200) : null}
            {pop ? button('later', 'Remind me in 30 minutes', 'ذكّرني بعد نص ساعة', onLater, false, 200) : button('close', 'Close', 'إغلاق', onClose, false, 160)}
            {pop && !closed ? button('done', 'Close for today', 'اقفل لليوم', onDone, false, 150) : null}
          </div>
          <div style={{ font: '400 12.5px/1.5 ' + SANS, color: C.sub, marginTop: 10 }}>{NOTE[list]}{pop ? ' Close for today puts this box away until tomorrow morning.' : ''}{pop && more > 0 ? ' ' + more + (more === 1 ? ' more alert' : ' more alerts') + ' after this one.' : ''}</div>
          {pop ? null : <WaitLine of="list" />}
        </div>
      </div>
    </div>
  );
}

var kept = { key: '', data: null }; // the last list read: Back on a ticket shows it at once, while it is read again
export function forgetTicketLists() { kept = { key: '', data: null }; }
function useTicketList(call, list, of, n) {
  var key = list + '|' + of;
  var [s, setS] = useState({ key: '', data: null, error: '' });
  var [turn, setTurn] = useState(0);
  var callRef = useRef(call); callRef.current = call;
  useEffect(function () {
    var here = true;
    setS({ key: key, data: kept.key === key ? kept.data : null, error: '' });
    Promise.resolve().then(function () { return callRef.current({ action: 'list', list: list, of: of }); }).then(function (j) {
      if (!here) { return; }
      if (j && j.ok && Array.isArray(j.rows)) { kept = { key: key, data: j }; setS({ key: key, data: j, error: '', fresh: true }); }
      else { setS({ key: key, data: null, error: (j && j.error) || 'The list could not be read right now.', never: !!j && (j.why === 'no_tickets' || j.why === 'not_yours') }); }
    }, function () { if (here) { setS({ key: key, data: null, error: 'The list could not be read right now.' }); } });
    return function () { here = false; };
  }, [key, n, turn]); // eslint-disable-line react-hooks/exhaustive-deps
  return Object.assign({}, s.key === key ? s : { data: null, error: '' }, { again: function () { setTurn(function (t) { return t + 1; }); } });
}

// The box that pops up. The alert waits until one of its buttons is pressed; a list that is empty by now is done by itself.
export function TicketListPop({ where, count, when, ready, seen, call, fmtWhen, onOpen, onAll, onDone, onLater }) {
  var l = useTicketList(call, where.list, where.of, 0);
  var done = useRef(onDone); done.current = onDone;
  var empty = l.never || (!!l.fresh && l.data.rows.length === 0); // nothing in it any more, or not a list this person may read (any more)
  useEffect(function () { if (empty) { done.current(); } }, [empty]);
  if (empty) { return null; }
  return <TicketListCard pop list={where.list} of={where.of} data={l.data} error={l.error} count={count} when={when} ready={ready} seen={seen} fmtWhen={fmtWhen} onOpen={onOpen} onAll={onAll} onDone={onDone} onLater={onLater} onAgain={l.again} />;
}
// The same list, opened by the person.
export default function TicketListBox({ box, call, seen, fmtWhen, onOpen, onAll, onClose }) {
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
  return createPortal(<OpenList key={linkOf(box.list, box.of)} box={box} call={call} seen={seen} fmtWhen={fmtWhen} onOpen={onOpen} onAll={onAll} onClose={onClose} />, document.body);
}
function OpenList({ box, call, seen, fmtWhen, onOpen, onAll, onClose }) {
  var l = useTicketList(call, box.list, box.of, box.n);
  return <TicketListCard list={box.list} of={box.of} data={l.data} error={l.error} seen={seen} fmtWhen={fmtWhen} onOpen={onOpen} onAll={onAll} onClose={onClose} onAgain={l.again} />;
}
// Above the ticket, while it was opened from a list.
export function TicketListStrip({ back, onBack }) {
  if (!back) { return null; }
  return (
    <button type="button" data-tl="strip" onClick={onBack}
      style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center', gap: 10, background: C.gold, color: '#000000', border: 0, borderRadius: 2, padding: '10px 14px', minHeight: 44, marginBottom: 12, cursor: 'pointer', textAlign: 'left' }}>
      <span style={{ font: '700 13.5px ' + SANS, letterSpacing: '.06em', textTransform: 'uppercase' }}>‹ Back to the list: {LIST_HEAD[back.list].toLowerCase()}</span>
      <span dir="rtl" lang="ar" style={{ font: '700 13px ' + AR }}>ارجع للقائمة</span>
    </button>
  );
}
