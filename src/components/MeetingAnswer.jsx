'use client';
// v55.83-ALQ — "I can come" / "I cannot come", for somebody who is invited: in the box of a meeting and in the Calendar, the same everywhere.
// The person who made the meeting is told. A repeating one: only this day, or this day and all that come after it.
import React, { useState } from 'react';
import { C, SANS, Btn, Wrong, Label, FIELD } from './chat-look';
import { mayAnswer, saidNo, isCalledOff, repeats } from '../lib/calendar-rules';
import { changeCalendar, savedWords } from '../lib/calendar-change';

// Only this day · This one and all that come after it
export function WhichDays({ value, onChange, disabled, only }) {
  var one = function (v, words, ar) {
    var on = value === v;
    return (
      <button key={v} type="button" data-calendar="scope" data-scope={v} aria-pressed={on} disabled={!!disabled || (only && only !== v)} onClick={function () { onChange(v); }}
        style={{ flex: '1 1 180px', minHeight: 48, padding: '8px 12px', textAlign: 'left', borderRadius: 2, cursor: 'pointer', background: on ? C.gold : '#000000', color: on ? '#000000' : C.text, border: '1px solid ' + (on ? C.gold : C.sub), opacity: only && only !== v ? 0.45 : 1, font: '700 14px/1.3 ' + SANS }}>
        {words}<span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12.5px/1.4 Tahoma, Arial, sans-serif', textAlign: 'left' }}>{ar}</span></button>
    );
  };
  return <div role="group" aria-label="Which days" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{one('one', 'Only this day', 'اليوم ده بس')}{one('following', 'This one and all that come after it', 'ده وكل اللي بعده')}</div>;
}

export default function MeetingAnswer({ ev, me, today, onDone }) {
  var [no, setNo] = useState(false); var [why, setWhy] = useState(''); var [scope, setScope] = useState('one'); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState('');
  if (!mayAnswer(ev, me) || isCalledOff(ev) || ev.event_date < today) { return null; }
  var declined = saidNo(ev, me); var many = repeats(ev);
  var send = function (yes) {
    if (busy) { return; } setBusy(true); setWrong('');
    changeCalendar({ id: ev.id, action: 'answer', yes: yes, reason: why, scope: scope }).then(function (r) {
      setBusy(false); if (!r.ok && !r.same) { setWrong(r.error); return; }
      setNo(false); setWhy(''); setScope('one'); onDone(r, savedWords(yes ? 'You are coming' : 'You are not coming', r));
    });
  };
  if (!no) {
    return (
      <div data-calendar="answer" style={{ marginTop: 14 }}>
        <Label ar="هتيجي؟">Can you come?</Label><Wrong>{wrong}</Wrong>
        {declined ? <div style={{ font: '700 14px/1.45 ' + SANS, color: C.amber, marginBottom: 8 }}>You said you cannot come.</div> : null}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {declined ? <Btn mark="answer-yes" gold flex="1 1 150px" disabled={busy} onClick={function () { send(true); }} ar="هاجي">{busy ? 'Saving…' : 'I can come after all'}</Btn>
            : <Btn mark="answer-no" flex="1 1 150px" onClick={function () { setNo(true); setWrong(''); }} ar="مش هقدر آجي">I cannot come</Btn>}
        </div>
      </div>
    );
  }
  return (
    <div data-calendar="answer-no-box" style={{ marginTop: 14, border: '1px solid ' + C.line2, padding: 12 }}>
      <Label ar="مش هتقدر تيجي">You cannot come</Label><Wrong>{wrong}</Wrong>
      <input dir="auto" value={why} maxLength={300} aria-label="Why" placeholder="Why (you can leave it empty) · السبب" onChange={function (e) { setWhy(e.target.value); }} style={FIELD} />
      {many ? <div style={{ marginTop: 10 }}><WhichDays value={scope} onChange={setScope} disabled={busy} /></div> : null}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        <Btn mark="answer-send" gold flex="1 1 150px" disabled={busy} onClick={function () { send(false); }} ar="ابعت">{busy ? 'Saving…' : 'Say I cannot come'}</Btn>
        <Btn mark="answer-back" flex="0 1 110px" disabled={busy} onClick={function () { setNo(false); }}>Back</Btn>
      </div>
    </div>
  );
}
