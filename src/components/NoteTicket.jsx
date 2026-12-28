'use client';
// v55.83-ALU — a decision or a job in the notes of a calendar entry becomes a ticket (Max 28 Dec 2026, step 3). Three small things: who does it and
// until when (WhoAndWhen), reading and making them through the Hub's server (useNoteTickets), and the strip on the ticket that leads back to the
// entry it came from (TicketFromNote). What the note shows afterwards is the same card as under a message (ChatTicket.jsx TicketCard).
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, AR, Btn, Label, FIELD } from './chat-look';
import { Pick } from './ChatTicket';
import { dayFrom, dayWords } from '../lib/chat-tickets';
import { newSendKey } from '../lib/chats';
import { hubFetch } from '../lib/hub-fetch';
import { whenWords } from '../lib/meeting-clock';
import { KIND_WORD } from '../lib/calendar-rules';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

var DOOR = '/api/calendar/note-tickets'; var LOST = 'It could not be saved. Please check your connection and try again.';
// t = { ready, can, list }; make({ note, who, due }) → { ok, error, number }. Pressed again after a lost answer it is still one ticket (the same key).
export function useNoteTickets(eventId) {
  var [t, setT] = useState({ ready: false, can: false, list: [] }); var now = useRef(eventId); now.current = eventId; var keys = useRef({});
  useEffect(function () {
    var on = true; setT({ ready: false, can: false, list: [] }); if (!eventId) { return undefined; }
    hubFetch(DOOR + '?event=' + encodeURIComponent(eventId)).then(function (r) { return r.json(); }).then(function (j) { if (on && j && j.ok) { setT({ ready: !!j.ready, can: !!j.can, list: j.list || [] }); } }).catch(function () { /* the notes show without them */ });
    return function () { on = false; };
  }, [eventId]);
  var make = function (b) {
    var key = keys.current[b.note] || (keys.current[b.note] = newSendKey());
    return hubFetch(DOOR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: eventId, note: b.note, who: b.who, due: b.due, key: key }) }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || typeof j !== 'object') { return { ok: false, error: LOST }; } if (j.ok) { delete keys.current[b.note]; if (now.current === eventId && j.list) { setT(function (o) { return Object.assign({}, o, { list: j.list }); }); } } return j;
    }).catch(function () { return { ok: false, error: LOST }; });
  };
  return { t: t, make: make, of: function (note) { return t.list.filter(function (x) { return x.note === note; }).pop() || null; } };
}

// value = { who, due }. people = who is on the entry, team = everybody else. none = words for "nobody" (then no ticket is made)
export function WhoAndWhen({ value, onChange, people, team, me, disabled, none }) {
  var say = useSay(); var [day, setDay] = useState(false); var now = new Date(); var quick = [['Tomorrow', dayFrom(now, 1)], ['In a week', dayFrom(now, 7)]]; var isQuick = !value.due || quick.some(function (q) { return q[1] === value.due; });
  var set = function (p) { onChange(Object.assign({}, value, p)); }; var name = function (p) { return p.id === me ? 'Me' : p.name; };
  return say(
    <div data-calendar="note-who">
      <Label ar="مين يعملها">Who does it</Label>
      <select data-calendar="note-person" aria-label="Who does it" value={value.who} disabled={disabled} onChange={function (e) { set({ who: e.target.value }); }} style={Object.assign({}, FIELD, { minHeight: 46 })}>
        <option value="">{none || 'Choose the person'}</option>
        {people.map(function (p) { return <option key={p.id} value={p.id}>{name(p)}</option>; })}
        {team.length ? <optgroup label="Not on this entry">{team.map(function (p) { return <option key={p.id} value={p.id}>{name(p)}</option>; })}</optgroup> : null}
      </select>
      {value.who || !none ? <div role="group" aria-label="Until when" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        {quick.map(function (q) { return <Pick key={q[0]} mark="note-due" disabled={disabled} on={value.due === q[1]} onClick={function () { setDay(false); set({ due: q[1] }); }}>{q[0]}</Pick>; })}
        <Pick mark="note-day" disabled={disabled} on={day || !isQuick} onClick={function () { setDay(true); }}>{!isQuick ? dayWords(value.due) : 'Other day'}</Pick>
        {day || !isQuick ? <input data-calendar="note-date" type="date" aria-label="Until when" value={value.due} min={dayFrom(now, 0)} disabled={disabled} onChange={function (e) { set({ due: e.target.value }); }} style={Object.assign({}, FIELD, { minHeight: 46, colorScheme: 'dark' })} /> : null}
      </div> : null}
    </div>
  );
}

// On the ticket: it was made in a meeting. The server says whether this person may open that entry: only then there is its title and a button.
export function TicketFromNote({ ticketId, me, nameOf, onOpen }) {
  var [f, setF] = useState(null); var now = useRef(null); now.current = ticketId;
  useEffect(function () {
    var id = ticketId; var on = true; setF(null); if (!id) { return undefined; }
    hubFetch(DOOR + '?ticket=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).then(function (j) { if (on && now.current === id && j && j.ok && j.from) { setF(j.from); } }).catch(function () { /* the ticket shows without it */ });
    return function () { on = false; };
  }, [ticketId]);
  if (!f) { return null; } var kind = (KIND_WORD[f.type] || 'Entry').toLowerCase(); var by = f.by === me ? 'you' : nameOf(f.by) || 'somebody';
  return (
    <div data-calendar="ticket-from-note" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', background: C.panel, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, padding: '10px 12px', marginBottom: 14, fontFamily: SANS }}>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', font: '700 14px/1.4 ' + SANS, color: C.gold }}>Made from the notes of a {kind} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>من ملاحظات</span></span>
        <span dir="auto" style={{ display: 'block', font: '400 13.5px/1.45 ' + SANS, color: C.body, overflowWrap: 'anywhere' }}>{f.title ? f.title + ' · ' + whenWords(f) + ' · by ' + by : 'By ' + by}</span>
      </span>
      {f.event && onOpen ? <Btn mark="ticket-meeting" gold onClick={function () { onOpen(f.event); }} ar="افتحه">Open the {kind}</Btn> : null}
    </div>
  );
}
