'use client';
// "Do something with this message" (Max, 27 Dec 2026: "add reminder to calendar, or create meeting in calendar ... right from that message").
// LineActs: under every message ONE button that opens the choices (a ticket, a reminder, a meeting). EventForm: the form of the last two, filled
// in from the message. EventCard: what the message shows afterwards, always how the entry stands in the calendar now. EventFrom: on the calendar
// entry, the way back to the message, only for the people in that conversation. Everything goes through the Hub's server, which looks again.
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, AR, TONE, Block, Btn, MiniBtn, Wrong, Label, FIELD } from './chat-look';
import { Pick } from './ChatTicket';
import { dayFrom } from '../lib/chat-tickets';
import { EVENT_TITLE_MAX, EVENT_TEXT_MAX, EVENT_PLACE_MAX, eventBlock, eventMissing, eventState, eventWhen, kindWord } from '../lib/chat-events';
import { CLOCKS, dayWords, otherTime } from '../lib/meeting-clock';
import { REMOVED_WORDS } from '../lib/chat-removed'; // v55.83-AMF
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

function low(v) { return String(v || '').toLowerCase(); }
var small = { font: '400 13px/1.5 ' + SANS, color: C.sub };
var row = { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 };
var ACTS = {
  ticket: ['ticket-on-this', 'Create ticket', 'افتح تذكرة'],
  reminder: ['remind-on-this', 'Add reminder to calendar', 'تذكير في التقويم'],
  meeting: ['meet-on-this', 'Create meeting in calendar', 'اجتماع في التقويم'],
};
var quiet = { background: 'transparent', color: C.gold, border: 0, padding: '6px 0', minHeight: 32, font: '600 12.5px ' + SANS, cursor: 'pointer', textAlign: 'left' };

// can = which of the three this person can do with this message now; on(what). children = the other small button of that row. One choice only: it
// stands there by itself. More: one button, and the choices under it.
export function LineActs({ can, on, children, startOpen }) {
  var [open, setOpen] = useState(!!startOpen); var box = useRef(null);
  // under the newest message the choices would open behind the typing box: they are brought into sight
  useEffect(function () { if (open && box.current && box.current.scrollIntoView) { box.current.scrollIntoView({ block: 'nearest' }); } }, [open]);
  var list = ['ticket', 'reminder', 'meeting'].filter(function (k) { return can.indexOf(k) !== -1; });
  if (!list.length && !children) { return null; }
  return (
    <React.Fragment>
      <div data-hub-chats="line-tools" style={{ display: 'flex', flexWrap: 'wrap', columnGap: 18, marginTop: 2 }}>
        {list.length === 1 ? <button type="button" data-hub-chats={ACTS[list[0]][0]} title={ACTS[list[0]][1]} onClick={function () { on(list[0]); }} style={quiet}>{ACTS[list[0]][1]}</button> : null}
        {list.length > 1 ? <button type="button" data-hub-chats="act-on-this" aria-expanded={open} title="Make a ticket, a reminder or a meeting of this message" onClick={function () { setOpen(!open); }} style={quiet}>{list.indexOf('ticket') === -1 ? 'Reminder or meeting' : 'Ticket, reminder, meeting'} <span aria-hidden="true">{open ? '▴' : '▾'}</span></button> : null}
        {open && list.length > 1 ? null : children || null}
      </div>
      {open && list.length > 1 ? (
        <div ref={box} data-hub-chats="acts" role="group" aria-label="Do something with this message" style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '4px 0 4px' }}>
          {list.map(function (k) {
            return <button key={k} type="button" data-hub-chats={ACTS[k][0]} onClick={function () { setOpen(false); on(k); }} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44, padding: '8px 12px', background: '#000000', color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, font: '700 13.5px ' + SANS, cursor: 'pointer', textAlign: 'left' }}>
              <span>{ACTS[k][1]}</span><span dir="rtl" lang="ar" style={{ font: '500 13px ' + AR, color: C.sub }}>{ACTS[k][2]}</span></button>;
          })}
          {children ? <div>{children}</div> : null}
        </div>
      ) : null}
    </React.Fragment>
  );
}

// The form. start = { what, from (who wrote the message), title, text, date, time, clock, who: [ids], place, people: [{ id, name }] in the
// conversation, team: everybody else }
export function EventForm({ start, me, busy, wrong, onKeep, onBack, onMake }) {
  var meeting = start.what === 'meeting';
  var [f, setF] = useState({ title: start.title || '', text: start.text || '', date: start.date || '', time: start.time || '', clock: start.clock, people: start.who || [], place: start.place || '' });
  var [day, setDay] = useState(false);
  var set = function (p) { setF(function (o) { var n = Object.assign({}, o, p); if (onKeep) { onKeep(n); } return n; }); };
  var flip = function (id) { set({ people: f.people.indexOf(id) === -1 ? f.people.concat([id]) : f.people.filter(function (p) { return p !== id; }) }); };
  var now = new Date(); var quick = [['Today', dayFrom(now, 0)], ['Tomorrow', dayFrom(now, 1)], ['In a week', dayFrom(now, 7)]];
  var isQuick = !f.date || quick.some(function (q) { return q[1] === f.date; });
  var added = f.people.filter(function (p) { return !start.people.some(function (x) { return x.id === p; }); });
  var miss = eventMissing(f, Date.now()); var other = f.time ? otherTime(f.date || quick[0][1], f.time, f.clock) : '';
  return (
    <div data-hub-chats="event-form" data-what={start.what} style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}>
        <MiniBtn mark="event-back" disabled={busy} onClick={onBack}>‹ Back</MiniBtn>
        <span style={{ minWidth: 0 }}><span style={{ display: 'block', font: '700 15px/1.3 ' + SANS, color: C.text }}>{meeting ? 'New meeting' : 'New reminder'} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{meeting ? 'اجتماع جديد' : 'تذكير جديد'}</span></span>
          <span dir="auto" style={{ display: 'block', font: '400 13px/1.35 ' + SANS, color: C.sub }}>From the message {start.from ? 'of ' + start.from : 'you wrote'}</span></span>
      </div>
      <div style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto', padding: 14 }}>
        <Label ar="العنوان">Title</Label>
        <input data-hub-chats="event-title" type="text" dir="auto" aria-label="Title" value={f.title} maxLength={EVENT_TITLE_MAX} onChange={function (e) { set({ title: e.target.value }); }} style={Object.assign({}, FIELD, { fontWeight: 700, marginBottom: 14 })} />
        <Label ar="اليوم">Day</Label>
        <div role="group" aria-label="Day" style={row}>
          {quick.map(function (q) { return <Pick key={q[0]} mark="event-day" on={f.date === q[1]} onClick={function () { setDay(false); set({ date: q[1] }); }}>{q[0]}</Pick>; })}
          <Pick mark="event-other-day" on={day || !isQuick} onClick={function () { setDay(true); }}>{!isQuick ? dayWords(f.date) : 'Other day'}</Pick>
          {day || !isQuick ? <input data-hub-chats="event-date" type="date" aria-label="Day" value={f.date} min={quick[0][1]} onChange={function (e) { set({ date: e.target.value }); }} style={Object.assign({}, FIELD, { minHeight: 46, colorScheme: 'dark' })} /> : null}
        </div>
        <Label ar="الساعة">Time</Label>
        <div role="group" aria-label="Time" style={Object.assign({}, row, { marginBottom: other ? 6 : 14, alignItems: 'center' })}>
          <input data-hub-chats="event-time" type="time" aria-label="Time" value={f.time} onChange={function (e) { set({ time: e.target.value }); }} style={Object.assign({}, FIELD, { width: 140, minHeight: 46, colorScheme: 'dark' })} />
          {CLOCKS.map(function (c) { return <Pick key={c.zone} mark="event-clock" on={f.clock === c.zone} onClick={function () { set({ clock: c.zone }); }}>{c.name}</Pick>; })}
        </div>
        {other ? <div data-hub-chats="event-other" style={{ font: '700 14px/1.5 ' + SANS, color: C.gold, marginBottom: 14 }}>= {other}</div> : null}
        <Label ar={meeting ? 'مين جاي' : 'لمين'}>{meeting ? 'Who comes' : 'Remind whom'}</Label>
        <div role="group" aria-label={meeting ? 'Who comes' : 'Remind whom'} style={Object.assign({}, row, { marginBottom: 8 })}>
          {start.people.concat(added.map(function (id) { return (start.team || []).filter(function (t) { return t.id === id; })[0]; }).filter(Boolean)).map(function (p) {
            return <Pick key={p.id} mark="event-who" on={f.people.indexOf(p.id) !== -1} onClick={function () { flip(p.id); }}><span dir="auto">{f.people.indexOf(p.id) !== -1 ? '✓ ' : ''}{p.id === low(me) ? 'Me' : p.name}</span></Pick>;
          })}
        </div>
        {start.team.length ? (
          <select data-hub-chats="event-team" aria-label="Add somebody else" value="" onChange={function (e) { if (e.target.value) { flip(e.target.value); } }} style={Object.assign({}, FIELD, { minHeight: 46, marginBottom: 14 })}>
            <option value="">+ Somebody else</option>
            {start.team.filter(function (t) { return added.indexOf(t.id) === -1; }).map(function (t) { return <option key={t.id} value={t.id}>{t.name}</option>; })}
          </select>
        ) : null}
        {meeting ? <React.Fragment><Label ar="المكان أو الرابط">Place, or the link to join</Label>
          <input data-hub-chats="event-place" type="text" dir="auto" aria-label="Place, or the link to join" placeholder="Office, or https://…" value={f.place} maxLength={EVENT_PLACE_MAX} onChange={function (e) { set({ place: e.target.value }); }} style={Object.assign({}, FIELD, { marginBottom: 14 })} /></React.Fragment> : null}
        <Label ar="الموضوع">What it is about</Label>
        <textarea data-hub-chats="event-text" dir="auto" aria-label="What it is about" value={f.text} maxLength={EVENT_TEXT_MAX} rows={3} onChange={function (e) { set({ text: e.target.value }); }} style={Object.assign({}, FIELD, { resize: 'vertical', marginBottom: 6 })} />
        <div data-hub-chats="event-read-by" style={small}>Everybody who uses the Calendar can read the title and these words.{f.text ? <React.Fragment> <button type="button" data-hub-chats="event-no-text" onClick={function () { set({ text: '' }); }} style={{ background: 'transparent', border: 0, padding: '4px 0', minHeight: 32, color: C.gold, font: '700 13px ' + SANS, textDecoration: 'underline', cursor: 'pointer' }}>Leave the words out</button></React.Fragment> : null}</div>
      </div>
      <div style={{ padding: '10px 14px 14px', borderTop: '1px solid ' + C.line }}>
        <Wrong mark="event-wrong">{wrong}</Wrong>
        <div style={{ display: 'flex' }}><Btn mark="event-make" gold flex="1 1 auto" disabled={busy || !!miss} onClick={function () { onMake(f); }} ar={meeting ? 'احفظ الاجتماع' : 'احفظ التذكير'}>{busy ? 'Saving…' : meeting ? 'Create meeting' : 'Add reminder'}</Btn></div>
        <div data-hub-chats="event-says" style={Object.assign({}, small, { textAlign: 'center', marginTop: 8 })}>{miss || (meeting ? 'Everybody on it gets an alert 15 minutes before.' : (f.people.length === 1 && f.people[0] === low(me) ? 'You get' : 'They get') + ' an alert 15 minutes before, and again at that time.')}</div>
      </div>
    </div>
  );
}

// Under the message. e = shownEvent (chat-events.js)
export function EventCard({ e, me, nameOf, onOpen }) {
  var now = Date.now(); var b = eventBlock(e, now); var s = eventState(e, now); var when = eventWhen(e);
  var name = function (id) { return id === low(me) ? 'you' : nameOf(id) || 'Someone'; }; var meets = e.what === 'meeting';
  var no = e.no || []; var who = (e.people || []).filter(function (p) { return no.indexOf(p) === -1; }).map(name).join(', ');
  return (
    <div data-hub-chats="event-card" data-what={e.what} data-state={s} style={{ marginTop: 9, background: '#000000', border: '1px solid ' + TONE[b.tone], borderRadius: 2, padding: '8px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span style={{ minWidth: 0 }}>
          <Block color={TONE[b.tone]} mark="event-state">{b.label}</Block>
          {when ? <span data-hub-chats="event-when" style={{ display: 'block', font: '700 13.5px/1.45 ' + SANS, color: C.text, marginTop: 6, textDecoration: s === 'off' ? 'line-through' : 'none' }}>{when}</span> : null}
          <span dir="auto" data-hub-chats="event-who-says" style={{ display: 'block', font: '400 13px/1.45 ' + SANS, color: C.sub, marginTop: 2, overflowWrap: 'anywhere' }}>{s === 'gone' ? 'It was taken out of the calendar.' : (!who ? 'For nobody any more' : meets ? who.replace(/^you\b/, 'You') : 'For ' + who) + (no.length ? ' · not coming: ' + no.map(name).join(', ') : '')}</span>
        </span>
        {s !== 'gone' && onOpen ? <MiniBtn mark="event-open" gold onClick={function () { onOpen(e.id); }}>Open</MiniBtn> : null}
      </div>
    </div>
  );
}

// On the calendar entry: it was made of a message, and (v55.83-ALY) the conversations about it. It shows only to the people in that conversation; to everybody else nothing at all.
// word = what it is: meeting, visit, call ...
export function EventFrom({ eventId, call, me, nameOf, fmtWhen, onMessage, word }) {
  var say = useSay(); var [t, setT] = useState(null); var [about, setAbout] = useState([]); var now = useRef(null); now.current = eventId;
  useEffect(function () {
    var id = eventId; var on = true; setT(null); setAbout([]);
    if (!id || !call) { return undefined; }
    Promise.resolve().then(function () { return call({ action: 'event_from', event: id }); }).then(function (j) { if (on && now.current === id && j && j.ok) { if (j.from) { setT(j.from); } setAbout((Array.isArray(j.about) ? j.about : []).filter(function (a) { return a && a.chat; })); } }).catch(function () { /* the entry shows without it */ });
    return function () { on = false; };
  }, [eventId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!t && !about.length) { return null; }
  var whenOf = function (iso) { try { return iso && fmtWhen ? fmtWhen(iso) : ''; } catch (e) { return ''; } }; var when = t ? whenOf(t.at) : '';
  return say(<div>
    {t ? <div data-hub-chats="event-from" style={{ background: C.panel, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, padding: '10px 12px', margin: '14px 0 0', fontFamily: SANS, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', font: '700 14px/1.4 ' + SANS, color: C.gold }}>Made from a message <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>من رسالة</span></span>
        <span dir="auto" style={{ display: 'block', font: '400 13.5px/1.45 ' + SANS, color: C.body }}>{say.text('Written by ' + (t.by === low(me) ? 'you' : nameOf(t.by) || 'Someone') + (when ? ' · ' + when : ''))}</span>
      </span>
      {t.removed ? <span data-hub-chats="event-message-gone" style={{ font: '600 13px/1.45 ' + SANS, color: C.sub }}>{REMOVED_WORDS.en} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{REMOVED_WORDS.ar}</span></span> : onMessage ? <Btn mark="event-message" gold onClick={function () { onMessage(t.chat, t.line); }} ar="افتح الرسالة">Open the message</Btn> : null}
    </div> : null}
    {about.length ? <div data-hub-chats="event-about" style={{ background: C.panel, border: '1px solid ' + C.line, borderRadius: 2, padding: '10px 12px', margin: '14px 0 0', fontFamily: SANS }}>
      <div style={{ font: '700 14px/1.4 ' + SANS, color: C.gold }}>{'Messages about this ' + (word || 'meeting')} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>رسايل عن ده</span></div>
      {about.map(function (a) {
        return <div key={a.chat} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 8 }}>
          <span style={{ minWidth: 0 }}><span dir="auto" style={{ display: 'block', font: '700 14px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{(a.people || []).map(function (p) { return nameOf(p) || say.text('Someone'); }).join(', ')}</span>
            <span style={{ display: 'block', font: '400 13px/1.45 ' + SANS, color: C.sub }}>{say.text('Written by ' + (a.by === low(me) ? 'you' : nameOf(a.by) || 'Someone') + (whenOf(a.at) ? ' · ' + whenOf(a.at) : ''))}</span></span>
          {onMessage ? <MiniBtn mark="about-open" gold onClick={function () { onMessage(a.chat, a.line); }}>Open it</MiniBtn> : null}</div>;
      })}</div> : null}
  </div>);
}
