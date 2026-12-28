'use client';
// A ticket made from a message (Max, 27 Dec 2026). Three things: the form that makes it (TicketForm), what the message shows afterwards
// (TicketCard: its number, whether it is open or closed, by whom and when), and the strip on the ticket that leads back to the message
// (TicketFrom). Everything goes through the Hub's server, which looks up again who may do and see what.
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, AR, TONE, Block, Btn, MiniBtn, Wrong, Label, FIELD } from './chat-look';
import { LineFiles } from './ChatFiles';
import { TICKET_LEVELS, TICKET_TITLE_MAX, TICKET_TEXT_MAX, cleanTitle, dayFrom, dayWords, isDone, ticketBlock } from '../lib/chat-tickets';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

function low(v) { return String(v || '').toLowerCase(); }
var small = { font: '400 13px/1.5 ' + SANS, color: C.sub };
export function Pick({ mark, on, onClick, children, disabled }) {
  return <button type="button" data-hub-chats={mark} aria-pressed={on} disabled={!!disabled} onClick={onClick} style={{ background: on ? C.gold : '#000000', color: on ? '#000000' : C.text, border: '1px solid ' + (on ? C.gold : C.sub), borderRadius: 2, padding: '8px 12px', minHeight: 44, font: '700 13.5px ' + SANS, cursor: 'pointer' }}>{children}</button>;
}
var row = { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 };

// The form. start = { chat, line, from (who wrote it), title, text, who, people: [{ id, name }] in the conversation, team: everybody else, files: how many }
export function TicketForm({ start, me, busy, wrong, onKeep, onBack, onMake }) {
  var [f, setF] = useState({ title: start.title || '', text: start.text || '', who: start.who || '', due: start.due || '', level: start.level || 'medium', files: start.files > 0 && start.withFiles !== false, only: !!start.only });
  var [other, setOther] = useState(!!start.who && !start.people.some(function (p) { return p.id === start.who; }));
  var [day, setDay] = useState(false);
  var set = function (p) { setF(function (o) { var n = Object.assign({}, o, p); if (onKeep) { onKeep(n); } return n; }); };
  var now = new Date(); var quick = [['Today', dayFrom(now, 0)], ['Tomorrow', dayFrom(now, 1)], ['In a week', dayFrom(now, 7)]];
  var isQuick = !f.due || quick.some(function (q) { return q[1] === f.due; });
  var can = !busy && !!cleanTitle(f.title) && !!f.who;
  return (
    <div data-hub-chats="ticket-form" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}>
        <MiniBtn mark="ticket-back" disabled={busy} onClick={onBack}>‹ Back</MiniBtn>
        <span style={{ minWidth: 0 }}><span style={{ display: 'block', font: '700 15px/1.3 ' + SANS, color: C.text }}>New ticket <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>تذكرة جديدة</span></span><span dir="auto" style={{ display: 'block', font: '400 13px/1.35 ' + SANS, color: C.sub }}>From the message {start.from ? 'of ' + start.from : 'you wrote'}</span></span>
      </div>
      <div style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto', padding: 14 }}>
        <Label ar="العنوان">Title</Label>
        <input data-hub-chats="ticket-title" type="text" dir="auto" aria-label="Title of the ticket" value={f.title} maxLength={TICKET_TITLE_MAX} onChange={function (e) { set({ title: e.target.value }); }} style={Object.assign({}, FIELD, { fontWeight: 700, marginBottom: 14 })} />
        <Label ar="المطلوب">What has to be done</Label>
        <textarea data-hub-chats="ticket-text" dir="auto" aria-label="What has to be done" value={f.text} maxLength={TICKET_TEXT_MAX} rows={4} onChange={function (e) { set({ text: e.target.value }); }} style={Object.assign({}, FIELD, { resize: 'vertical', marginBottom: start.files > 0 ? 6 : 14 })} />
        {start.files > 0 ? <label data-hub-chats="ticket-files" style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, marginBottom: 14, cursor: 'pointer', color: C.text, font: '600 14px ' + SANS }}><input type="checkbox" checked={f.files} onChange={function () { set({ files: !f.files }); }} style={{ width: 20, height: 20, accentColor: C.gold }} />{start.files === 1 ? 'The file of the message goes with it' : 'The ' + start.files + ' files of the message go with it'}</label> : null}
        <Label ar="مين يعملها">Who does it</Label>
        <div role="group" aria-label="Who does it" style={Object.assign({}, row, other ? { marginBottom: 8 } : null)}>
          {start.people.map(function (p) { return <Pick key={p.id} mark="ticket-who" on={!other && f.who === p.id} onClick={function () { setOther(false); set({ who: p.id }); }}><span dir="auto">{p.id === low(me) ? 'Me' : p.name}</span></Pick>; })}
          {start.team.length ? <Pick mark="ticket-other" on={other} onClick={function () { setOther(true); if (start.people.some(function (p) { return p.id === f.who; })) { set({ who: '' }); } }}>Somebody else</Pick> : null}
        </div>
        {other ? (
          <div style={{ marginBottom: 14 }}>
            <select data-hub-chats="ticket-team" aria-label="Somebody else" value={f.who} onChange={function (e) { set({ who: e.target.value }); }} style={Object.assign({}, FIELD, { minHeight: 46 })}>
              <option value="">Choose the person</option>
              {start.team.map(function (p) { return <option key={p.id} value={p.id}>{p.name}</option>; })}
            </select>
            <div style={Object.assign({}, small, { marginTop: 6 })}>That person gets the ticket, not this conversation.</div>
          </div>
        ) : null}
        <Label ar="آخر ميعاد">Due</Label>
        <div role="group" aria-label="Due" style={row}>
          {quick.map(function (q) { return <Pick key={q[0]} mark="ticket-due" on={f.due === q[1]} onClick={function () { setDay(false); set({ due: q[1] }); }}>{q[0]}</Pick>; })}
          <Pick mark="ticket-day" on={day || !isQuick} onClick={function () { setDay(true); }}>{!isQuick ? dayWords(f.due) : 'Other day'}</Pick>
          <Pick mark="ticket-no-day" on={!f.due && !day} onClick={function () { setDay(false); set({ due: '' }); }}>No date</Pick>
          {day || !isQuick ? <input data-hub-chats="ticket-date" type="date" aria-label="Due day" value={f.due} min={quick[0][1]} onChange={function (e) { set({ due: e.target.value }); }} style={Object.assign({}, FIELD, { minHeight: 46, colorScheme: 'dark' })} /> : null}
        </div>
        <Label ar="الأهمية">Priority</Label>
        <div role="group" aria-label="Priority" style={row}>{TICKET_LEVELS.map(function (l) { return <Pick key={l[0]} mark="ticket-level" on={f.level === l[0]} onClick={function () { set({ level: l[0] }); }}>{l[1]}</Pick>; })}</div>
        <Label ar="مين يقدر يشوفها">Who can read the ticket</Label>
        <div role="group" aria-label="Who can read the ticket" style={Object.assign({}, row, { marginBottom: 6 })}>
          <Pick mark="ticket-all" on={!f.only} onClick={function () { set({ only: false }); }}>Everybody in Tickets</Pick>
          <Pick mark="ticket-only" on={f.only} onClick={function () { set({ only: true }); }}>Confidential</Pick>
        </div>
        <div data-hub-chats="ticket-read-by" style={small}>{f.only ? 'For you and who does it, not in the list of everybody. It does not count in the work grades.' : 'The words above can be read by everybody who uses Tickets. The conversation itself cannot.'}</div>
      </div>
      <div style={{ padding: '10px 14px 14px', borderTop: '1px solid ' + C.line }}>
        <Wrong mark="ticket-wrong">{wrong}</Wrong>
        <div style={{ display: 'flex' }}><Btn mark="ticket-make" gold flex="1 1 auto" disabled={!can} onClick={function () { onMake(f); }} ar="افتح التذكرة">{busy ? 'Saving…' : 'Create ticket'}</Btn></div>
        <div style={Object.assign({}, small, { textAlign: 'center', marginTop: 8 })}>{!f.who ? 'Choose who does it.' : 'The message shows the ticket, and says when it is closed.'}</div>
      </div>
    </div>
  );
}

// Under the message. t = { number, state, status, who: [ids], due, by, at }; problem = the conversation is still marked as a problem
export function TicketCard({ t, me, nameOf, fmtWhen, onOpen, problem }) {
  var say = useSay(); var b = ticketBlock(t); var done = isDone(t); var when = '';
  try { when = t.at && fmtWhen ? fmtWhen(t.at) : ''; } catch (e) { when = ''; }
  var name = function (id) { return low(id) === low(me) ? 'you' : nameOf(id) || 'Someone'; };
  var who = (t.who || []).map(name).join(', ');
  var says = done ? (t.state === 'resolved' ? 'Resolved' : 'Closed') + (t.by ? ' by ' + name(t.by) : '') + (when ? ' · ' + when : '') : t.state === 'gone' ? 'The ticket was deleted.' : t.hidden ? 'It does not show to everybody.' : (who ? 'For ' + who : 'For nobody yet') + (t.due ? ' · due ' + dayWords(t.due) : '');
  return say(
    <div data-hub-chats="ticket-card" data-state={t.state} style={{ marginTop: 9, background: '#000000', border: '1px solid ' + TONE[b.tone], borderRadius: 2, padding: '8px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 8px' }}><span style={{ font: '700 14px/1.35 ' + SANS, color: C.text, whiteSpace: 'nowrap' }}>{t.number}</span><Block color={TONE[b.tone]} mark="ticket-state">{b.label}</Block></span>
          <span dir="auto" data-hub-chats="ticket-says" style={{ display: 'block', font: (done ? '600' : '400') + ' 13px/1.45 ' + SANS, color: done ? C.green : C.sub, marginTop: 5, overflowWrap: 'anywhere' }}>{say.text(says)}</span>
        </span>
        {t.id && onOpen ? <MiniBtn mark="ticket-open" gold onClick={function () { onOpen(t.id); }}>Open ticket</MiniBtn> : null}
      </div>
      {done && problem ? <div data-hub-chats="ticket-problem" style={{ font: '600 13px/1.45 ' + SANS, color: C.amber, marginTop: 4 }}>The problem is still open. It ends with “It is solved” on top.</div> : null}
    </div>
  );
}

// On the ticket: it was made of a message. call(body) → the answer of /api/chats. The Hub's server says whether I am in that conversation:
// only then there is a button (onMessage(chat, line)); its files show to whoever may open the ticket.
export function TicketFrom({ ticketId, call, me, nameOf, fmtWhen, onMessage }) {
  var [t, setT] = useState(null); var now = useRef(null); now.current = ticketId;
  useEffect(function () {
    var id = ticketId; var on = true; setT(null);
    if (!id || !call) { return undefined; }
    Promise.resolve().then(function () { return call({ action: 'ticket_from', ticket: id }); }).then(function (j) { if (on && now.current === id && j && j.ok && j.from) { setT(j.from); } }).catch(function () { /* the ticket shows without it */ });
    return function () { on = false; };
  }, [ticketId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!t) { return null; }
  var when = ''; try { when = t.at && fmtWhen ? fmtWhen(t.at) : ''; } catch (e) { when = ''; }
  var name = function (id) { return low(id) === low(me) ? 'you' : nameOf(id) || 'Someone'; };
  return (
    <div data-hub-chats="ticket-from" style={{ background: C.panel, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, padding: '10px 12px', marginBottom: 14, fontFamily: SANS }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'block', font: '700 14px/1.4 ' + SANS, color: C.gold }}>Made from a message <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>من رسالة</span></span>
          <span dir="auto" style={{ display: 'block', font: '400 13.5px/1.45 ' + SANS, color: C.body }}>Written by {name(t.by)}{when ? ' · ' + when : ''}</span>
        </span>
        {t.chat && onMessage ? <Btn mark="ticket-message" gold onClick={function () { onMessage(t.chat, t.line); }} ar="افتح الرسالة">Open the message</Btn> : <span style={{ font: '400 13px/1.45 ' + SANS, color: C.sub }}>It opens for the people in that conversation.</span>}
      </div>
      <LineFiles line={t} />
    </div>
  );
}
