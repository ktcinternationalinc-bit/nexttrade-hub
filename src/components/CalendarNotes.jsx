'use client';
// v55.83-ALU — the notes of one calendar entry (Max 28 Dec 2026, step 3): the box that stood in CalendarTab.jsx, in the look of the calendar. What
// it does is as before: many notes by many people, "I am here" with or without a note, changing one's own, taking one out, ticking a job, and
// the copy for an e-mail. New: a decision or an action gets a person and a day and becomes a ticket with one press (NoteTicket.jsx); after that
// the note shows the ticket, and whether it is done is read from the ticket alone.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { C, SANS, TONE, Block, Btn, MiniBtn, Wrong, Label, FIELD, useSeen } from './chat-look';
import { TicketCard } from './ChatTicket';
import { WhoAndWhen, useNoteTickets } from './NoteTicket';
import { dayFrom, firstFor } from '../lib/chat-tickets';
import { KIND_WORD, NOTE_OUT, canBeOn, peopleOf } from '../lib/calendar-rules';
import { whenWords } from '../lib/meeting-clock';
import { nowOpen } from '../lib/now-open';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

export var NOTE_KINDS = [['note', 'Note', 'ملاحظة'], ['action_item', 'Action', 'مطلوب'], ['decision', 'Decision', 'قرار']];
var SMALL = { font: '400 13.5px/1.45 ' + SANS, color: C.sub, overflowWrap: 'anywhere' }; var TEXT = { font: '400 15px/1.5 ' + SANS, color: C.body, overflowWrap: 'anywhere' }; var ROW = { display: 'flex', gap: 8, flexWrap: 'wrap' };

// check = { can, visit, minutes, setMinutes (today only), until, onLeave, came: [names], first } · draft = { text, setText, kind, setKind }
// onPost() → { note } when it is saved. canChange(n) = my own note, or a manager.
export default function CalendarNotes({ ev, me, users, notes, loading, busy, check, draft, canChange, fmtWhen, onPost, onCheckIn, onEdit, onOut, onTick, onExport, onOpenTicket, onSaid, onClose }) {
  var say = useSay();
  var seen = useSeen(); var [mounted, setMounted] = useState(false); var box = useRef(null); var [edit, setEdit] = useState(null); var [wrong, setWrong] = useState(''); var [making, setMaking] = useState(''); var tk = useNoteTickets(ev.id);
  var on = peopleOf(ev); var fresh = function () { return { who: firstFor(on.concat(on.indexOf(me) === -1 ? [me] : []), me), due: dayFrom(new Date(), 7) }; };
  var [job, setJob] = useState(function () { return Object.assign(fresh(), { who: '' }); }); var [each, setEach] = useState({}); var close = useRef(onClose); close.current = onClose;
  useEffect(function () {
    setMounted(true); nowOpen('calendar-entry', ev.id); var esc = function (e) { if (e.key === 'Escape') { close.current(); } }; window.addEventListener('keydown', esc);
    try { if (box.current) { box.current.focus(); } } catch (e) { /* it opens anyway */ }
    return function () { nowOpen('calendar-entry', null); window.removeEventListener('keydown', esc); };
  }, [ev.id]);
  var nameOf = function (p) { var u = (users || []).filter(function (x) { return x && x.id === p; })[0]; return u ? u.name : 'Somebody'; }; var team = (users || []).filter(function (u) { return u && canBeOn(u); });
  var people = team.filter(function (u) { return on.indexOf(u.id) !== -1; }); var rest = team.filter(function (u) { return on.indexOf(u.id) === -1; }); var may = tk.t.ready && tk.t.can; var asks = may && draft.kind !== 'note'; var off = busy || !!making;
  var make = function (note, v) {
    setMaking(note); setWrong('');
    return tk.make({ note: note, who: v.who, due: v.due }).then(function (r) { setMaking(''); if (!r.ok) { setWrong(r.error || 'The ticket could not be made. Please try again.'); return; } onSaid((r.already ? 'There was a ticket already: ' : 'Ticket ') + r.number + (r.already ? '.' : ' is made.')); });
  };
  var post = function () {
    if (off || !draft.text.trim()) { return; } var v = asks && job.who && job.due ? job : null; setWrong('');
    Promise.resolve(onPost()).then(function (r) { if (r && r.note) { setJob(Object.assign(fresh(), { who: '' })); if (v) { return make(String(r.note).toLowerCase(), v); } } return null; });
  };
  var here = check.visit ? '✓ I am here' : '✓ Check in';
  var card = (
    <div data-calendar="notes-veil" onClick={function (e) { if (e.target === e.currentTarget && !draft.text.trim() && !edit) { onClose(); } }} style={Object.assign({ position: 'fixed', zIndex: 975, background: 'rgba(0,0,0,0.78)', display: 'flex', padding: 12, boxSizing: 'border-box', overflow: 'auto' }, seen)}>
      <div ref={box} data-calendar="notes" role="dialog" aria-modal="true" aria-label="Notes" tabIndex={-1} style={{ margin: 'auto', width: '100%', maxWidth: 620, background: C.panel, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, outline: 'none', fontFamily: SANS }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}>
          <span style={{ font: '700 15px/1.3 ' + SANS }}>{KIND_WORD[ev.event_type] || 'Entry'}, notes <span dir="rtl" lang="ar" style={{ color: C.sub }}>ملاحظات</span></span>
          <span style={{ display: 'flex', gap: 8 }}>{notes.length ? <MiniBtn mark="notes-copy" onClick={onExport}>Copy all</MiniBtn> : null}<MiniBtn mark="notes-close" onClick={onClose}>Close ✕</MiniBtn></span></div>
        <div style={{ padding: 14 }}>
          <Wrong mark="notes-wrong">{wrong}</Wrong>
          <h2 dir="auto" style={{ font: '700 20px/1.3 ' + SANS, color: C.text, margin: 0, overflowWrap: 'anywhere' }}>{ev.title}</h2>
          <div style={{ font: '700 15px/1.5 ' + SANS, color: C.gold, margin: '6px 0 0' }}>{whenWords(ev)}</div>
          {ev.description ? <div dir="auto" style={Object.assign({}, TEXT, { whiteSpace: 'pre-wrap', maxHeight: 180, overflowY: 'auto', marginTop: 8 })}>{ev.description}</div> : null}
          {check.came.length ? <div data-calendar="notes-came" style={{ font: '700 14px/1.45 ' + SANS, color: C.green, marginTop: 10 }}>✓ {check.visit ? 'Was there' : 'Checked in'}: {check.came.join(', ')}{check.first ? <span style={{ color: C.sub, fontWeight: 400 }}> · {check.first}</span> : null}</div> : null}
          {check.until ? <div data-calendar="notes-until" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 10 }}><span style={SMALL}>It counts as active time until {check.until}, New York time.</span><MiniBtn mark="notes-leave" disabled={off} onClick={check.onLeave}>I left</MiniBtn></div> : null}

          <div style={{ marginTop: 16 }}><Label ar="الملاحظات">Notes</Label>
            {loading && !notes.length ? <div style={SMALL}>Loading…</div> : !notes.length ? <div style={SMALL}>Nothing is written down yet.</div> : null}
            {notes.map(function (n) {
              var mine = canChange(n) && !n._legacy && n.note_text !== NOTE_OUT; var id = String(n.id).toLowerCase(); var t = tk.of(id); var job1 = (n.note_kind === 'decision' || n.note_kind === 'action_item') && n.note_text !== NOTE_OUT && !n._legacy; var gone = !!t && t.state === 'gone'; var v = each[id] || fresh();
              return (
                <div key={n.id} data-calendar="note" data-kind={n.note_kind} style={{ borderTop: '1px solid ' + C.line, padding: '11px 0' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px', marginBottom: 4 }}>
                    <b style={{ font: '700 14px/1.4 ' + SANS, color: C.text }}>{n.author_id === me ? 'You' : nameOf(n.author_id)}</b><span style={{ font: '400 13px/1.4 ' + SANS, color: C.sub }}>{fmtWhen(n.created_at)}{n.updated_at && n.updated_at !== n.created_at && n.note_text !== NOTE_OUT ? ' · changed' : ''}</span>
                    {n.note_kind === 'decision' ? <Block color={C.gold}>Decision</Block> : n.note_kind === 'action_item' ? <Block color={n.is_completed && !t ? TONE.green : TONE.blue}>{n.is_completed && !t ? 'Done' : 'Action'}</Block> : null}</div>
                  {edit && edit.id === n.id ? <div><textarea dir="auto" rows={3} maxLength={8000} aria-label="Change the note" value={edit.text} onChange={function (e) { setEdit({ id: n.id, text: e.target.value }); }} style={FIELD} />
                    <div style={Object.assign({}, ROW, { marginTop: 8 })}><Btn mark="note-save" gold disabled={!edit.text.trim()} onClick={function () { Promise.resolve(onEdit(n, edit.text)).then(function (r) { if (r !== false) { setEdit(null); } }); }}>Save</Btn><Btn mark="note-back" onClick={function () { setEdit(null); }}>Back</Btn></div></div>
                    : <div dir="auto" style={Object.assign({}, TEXT, { whiteSpace: 'pre-wrap' }, n.note_text === NOTE_OUT ? { fontStyle: 'italic', color: C.sub } : null)}>{n.note_text}</div>}
                  {t ? <TicketCard t={t} me={me} nameOf={nameOf} fmtWhen={fmtWhen} onOpen={onOpenTicket} /> : null}
                  {job1 && may && (!t || gone) && making !== id && each[id] ? <div data-calendar="note-ticket" style={{ border: '1px solid ' + C.line2, padding: 12, marginTop: 10 }}><WhoAndWhen value={v} me={me} people={people} team={rest} disabled={off} onChange={function (x) { setEach(Object.assign({}, each, { [id]: x })); }} />
                    <div style={Object.assign({}, ROW, { marginTop: 10 })}><Btn mark="note-ticket-make" gold flex="1 1 160px" disabled={off || !v.who || !v.due} onClick={function () { make(id, v).then(function () { setEach(function (o) { var x = Object.assign({}, o); delete x[id]; return x; }); }); }} ar="اعمل تذكرة">Make the ticket</Btn><Btn mark="note-ticket-back" onClick={function () { var x = Object.assign({}, each); delete x[id]; setEach(x); }}>Back</Btn></div></div> : null}
                  {making === id ? <div style={Object.assign({}, SMALL, { marginTop: 8 })}>The ticket is being made…</div> : null}
                  {!edit && !each[id] && (mine || (job1 && may && (!t || gone)) || (n.note_kind === 'action_item' && !t)) ? <div style={Object.assign({}, ROW, { marginTop: 8 })}>
                    {job1 && may && (!t || gone) ? <MiniBtn mark="note-ticket-open" gold disabled={off} onClick={function () { setEach(Object.assign({}, each, { [id]: fresh() })); }}>Make a ticket</MiniBtn> : null}
                    {mine && n.note_kind === 'action_item' && !t ? <MiniBtn mark="note-tick" onClick={function () { onTick(n); }}>{n.is_completed ? 'Open again' : '✓ Done'}</MiniBtn> : null}
                    {mine ? <MiniBtn mark="note-edit" onClick={function () { setEdit({ id: n.id, text: n.note_text }); }}>Change</MiniBtn> : null}{mine ? <MiniBtn mark="note-out" onClick={function () { onOut(n.id); }}>Take out</MiniBtn> : null}</div> : null}
                </div>
              );
            })}
          </div>

          <div style={{ borderTop: '1px solid ' + C.gold, marginTop: 8, paddingTop: 12 }}>
            <div role="group" aria-label="What kind of note" style={Object.assign({}, ROW, { marginBottom: 8 })}>{NOTE_KINDS.map(function (k) { var is = draft.kind === k[0]; return <button key={k[0]} type="button" data-calendar={'note-kind-' + k[0]} aria-pressed={is} onClick={function () { draft.setKind(k[0]); }} style={{ flex: '1 1 90px', minHeight: 44, padding: '6px 10px', borderRadius: 2, cursor: 'pointer', background: is ? C.gold : '#000000', color: is ? '#000000' : C.text, border: '1px solid ' + (is ? C.gold : C.sub), font: '700 14px/1.2 ' + SANS }}>{k[1]} <span dir="rtl" lang="ar" style={{ font: '500 12.5px Tahoma, Arial, sans-serif' }}>{k[2]}</span></button>; })}</div>
            <textarea dir="auto" data-calendar="note-text" aria-label="New note" value={draft.text} rows={3} maxLength={8000} disabled={off} onChange={function (e) { draft.setText(e.target.value); }} placeholder={draft.kind === 'action_item' ? 'What has to be done' : draft.kind === 'decision' ? 'What was decided' : 'Write a note'} style={FIELD} />
            {asks ? <div style={{ marginTop: 10 }}><WhoAndWhen value={job} me={me} people={people} team={rest} disabled={off} onChange={setJob} none="Nobody: only write it down" /></div> : null}
            {check.can && check.setMinutes ? <label style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', font: '400 14px/1.45 ' + SANS, color: C.body, marginTop: 10 }}>How long is it, in minutes?<input data-calendar="notes-minutes" type="number" inputMode="numeric" min="1" max="480" value={check.minutes} disabled={off} onChange={function (e) { check.setMinutes(e.target.value); }} style={Object.assign({}, FIELD, { width: 96 })} /></label> : null}
            <div style={Object.assign({}, ROW, { marginTop: 10 })}>
              <Btn mark="note-post" gold flex="1 1 180px" disabled={off || !draft.text.trim() || (asks && !!job.who && !job.due)} onClick={post} ar="احفظ">{off ? 'Saving…' : asks && job.who ? 'Save and make the ticket' : check.can ? here + ' and save the note' : 'Save the note'}</Btn>
              {check.can ? <Btn mark="notes-checkin" green flex="1 1 130px" disabled={off} onClick={onCheckIn} ar={check.visit ? 'أنا هنا' : 'تسجيل الحضور'}>{here}</Btn> : null}</div>
            <div style={Object.assign({}, SMALL, { marginTop: 8 })}>Everybody in the calendar can read the notes. Whoever is on it is told.</div>
          </div>
        </div>
      </div>
    </div>
  );
  return mounted && typeof document !== 'undefined' && document.body ? createPortal(say(card), document.body) : null;
}
