'use client';
// v55.83-ALK — one meeting alone, over whatever screen is open: what an alert "Meeting in 15 minutes" opens. The time on both clocks, who is
// coming, what it is about, the link to join, and Check in where the Hub allows it (the same check-in as in the Calendar: /api/meeting-checkin).
// v55.83-ALQ — whoever is invited says here that they cannot come (MeetingAnswer.jsx). Changing it and calling it off stay in one place, the
// Calendar: the button at the bottom goes there, to this entry.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { C, SANS, AR, TONE, Block, Btn, MiniBtn, Wrong, Label, FIELD, useSeen } from './chat-look';
import { ClockAsk } from './MeetingClock';
import { bothTimes, dayWords, startOf } from '../lib/meeting-clock';
import { lengthOf, lengthWords, timeWords } from '../lib/calendar-time';
import { invited, isOff } from '../lib/meeting-soon';
import { KIND_WORD, KIND_AR, ASKED_KINDS, checksIn, hasAnswers, isNotHeld, isPostponed, mayChange, reasonWords, wasAsked } from '../lib/calendar-rules';
import { needsResult, saysResult } from '../lib/calendar-results'; // v55.83-ALU: did it take place
import { changeCalendar } from '../lib/calendar-change';
import MeetingAnswer, { NotHeld, ResultAsk, WhoSaid } from './MeetingAnswer';
import { todayET } from '../lib/et-time';
import { WaitLine } from './WaitStrip'; // v55.83-ALP: how many wait behind it
import { hubFetch } from '../lib/hub-fetch';
import { checkInMinutes } from '../lib/calendar-rules';
import { meetingWord } from '../lib/meeting-message';
import { supabase } from '../lib/supabase';

function safeLink(u) { return /^https?:\/\//i.test(String(u || '')) ? u : ''; }

// onWrite(ev) = a message about it (v55.83-ALY). extra = something more to show under the meeting (the way back to a message). onCalendar(ev, 'postpone') = in the calendar, where a new day is chosen.
export default function MeetingBox({ id, me, role, users, onClose, onCalendar, onSaid, extra, onWrite }) {
  var [ev, setEv] = useState(null); var [wrong, setWrong] = useState(''); var [busy, setBusy] = useState(false);
  var [came, setCame] = useState(null); var [minutes, setMinutes] = useState(''); var [mounted, setMounted] = useState(false); var [, tick] = useState(0);
  var seen = useSeen(); var box = useRef(null); var now = useRef(id); now.current = id;
  var nameOf = function (p) { var u = (users || []).filter(function (x) { return x && x.id === p; })[0]; return u ? u.name : 'Someone'; };
  var read = function () {
    return supabase.from('calendar_events').select('*').eq('id', id).maybeSingle().then(function (r) {
      if (now.current !== id) { return; }
      if (r.error) { setWrong('This meeting could not be opened. Please try again.'); return; }
      if (!r.data) { setWrong('This meeting is no longer in the calendar.'); return; }
      setWrong(''); setEv(r.data); setMinutes(function (m) { return m || String(checkInMinutes(r.data)); }); // v55.83-AMM: the length of the entry; what somebody typed stays
    }, function () { setWrong('This meeting could not be opened. Please try again.'); });
  };
  var ask = function (action) {
    var body = { eventId: id, action: action, minutes: 60 };
    if (action === 'checkin') { body.minutes = Number(minutes); if (!Number.isInteger(body.minutes) || body.minutes < 1 || body.minutes > 480) { setWrong('Choose 1 to 480 minutes.'); return Promise.resolve(); } }
    return hubFetch('/api/meeting-checkin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); }).then(function (x) {
        if (now.current !== id) { return; }
        if (x.ok && Array.isArray(x.j.participants)) { setCame(x.j.participants); if (action === 'checkin') { setWrong(''); read(); } }
        else if (action === 'checkin') { setWrong((x.j && x.j.error) || 'The check-in could not be saved. Please try again.'); }
      }).catch(function () { if (action === 'checkin') { setWrong('The check-in could not be saved. Please try again.'); } });
  };
  // a call, a visit, a task or a reminder that is done: the same as in the Calendar, with the follow-up of the customer (calendar-change-server.js)
  var finish = function () {
    setBusy(true); setWrong('');
    changeCalendar({ id: id, action: 'done' }).then(function (r) { if (now.current !== id) { return; } setBusy(false); if (!r.ok && !r.same) { setWrong(r.error); return; } read(); });
  };
  useEffect(function () {
    setMounted(true); setEv(null); setCame(null); setWrong(''); setMinutes(''); read(); ask('status');
    var t = setInterval(function () { tick(function (n) { return n + 1; }); }, 20000);
    var esc = function (e) { if (e.key === 'Escape') { onClose(); } };
    window.addEventListener('keydown', esc);
    try { if (box.current) { box.current.focus(); } } catch (e) { /* it opens anyway */ }
    return function () { clearInterval(t); window.removeEventListener('keydown', esc); };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  var off = ev ? isOff(ev) : false; var at = ev ? startOf(ev) : NaN; var left = Math.round((at - Date.now()) / 60000);
  var note = !!ev && ev.event_type === 'reminder'; var single = !!ev && ev.event_type !== 'meeting'; var done = single && !!ev.completed; var late = isPostponed(ev);
  var says = !ev ? '' : off ? 'Called off' : done ? 'Done' : isNotHeld(ev) ? '' : late ? 'Postponed, no new day yet' : note && isFinite(at) && left < 1 ? 'It is time' : !isFinite(at) ? '' : left > 60 ? '' : left >= 1 ? 'Starts in ' + left + (left === 1 ? ' minute' : ' minutes') : left > -60 ? 'It has started' : '';
  var coming = ev ? invited(ev) : []; var no = (ev && ev.declined_by) || [];
  var mine = ev && (coming.indexOf(me) !== -1 || ev.created_by === me) && no.indexOf(me) === -1;
  var here = (came || []).indexOf(me) !== -1 || (ev && ev.checked_in_by === me && !!ev.checked_in_at);
  var there = checksIn(ev); var asked = !!ev && wasAsked(ev) && ASKED_KINDS.indexOf(ev.event_type) !== -1; var ask4 = !!ev && hasAnswers(ev) && needsResult(ev, Date.now()) && (saysResult(ev, me) || mayChange(ev, me, role)); // over, and nobody said if it took place
  var canCheck = ev && there && mine && !off && !late && !here && !ask4 && !(ev.event_type === 'visit' && ev.completed); var today = todayET(); var early = canCheck && ev.event_date > today;
  var link = ev ? safeLink(ev.join_link) : '';
  var line = { font: '400 15px/1.5 ' + SANS, color: C.body, overflowWrap: 'anywhere' };
  var card = (
    <div data-meeting="veil" onClick={function (e) { if (e.target === e.currentTarget) { onClose(); } }} style={Object.assign({ position: 'fixed', zIndex: 985, background: 'rgba(0,0,0,0.78)', display: 'flex', padding: 12, boxSizing: 'border-box', overflow: 'auto' }, seen)}>
      <div ref={box} data-meeting="box" role="dialog" aria-modal="true" aria-label="Meeting" tabIndex={-1} style={{ margin: 'auto', width: '100%', maxWidth: 540, background: C.panel, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, outline: 'none', fontFamily: SANS, boxShadow: '0 24px 80px rgba(0,0,0,0.9)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}>
          <span style={{ font: '700 15px/1.3 ' + SANS }}>{ev ? KIND_WORD[ev.event_type] || 'Entry' : 'Calendar'} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{ev ? KIND_AR[ev.event_type] || '' : ''}</span></span>
          <MiniBtn mark="meeting-close" onClick={onClose}>Close ✕</MiniBtn>
        </div>
        <div style={{ padding: 14 }}>
          <Wrong mark="meeting-wrong">{wrong}</Wrong>
          {!ev && !wrong ? <div style={line}>Loading…</div> : null}
          {ev ? (
            <React.Fragment>
              <h2 dir="auto" style={{ font: '700 21px/1.3 ' + SANS, color: C.text, margin: 0, overflowWrap: 'anywhere', textDecoration: off ? 'line-through' : 'none' }}>{ev.title}</h2>
              <div data-meeting="when" style={{ font: '700 16px/1.5 ' + SANS, color: C.gold, marginTop: 8 }}>{dayWords(ev.event_date)}<br />{lengthOf(ev) ? timeWords(ev) + ' · ' + lengthWords(lengthOf(ev)) : bothTimes(ev) || 'All day'}</div>
              {says ? <div style={{ marginTop: 8 }}><Block color={off ? TONE.red : done ? TONE.green : TONE.amber} mark="meeting-state">{says}</Block></div> : null}
              {off && reasonWords(ev) ? <div dir="auto" style={Object.assign({}, line, { marginTop: 6 })}>{reasonWords(ev)}</div> : null}
              <div style={{ marginTop: 12 }}><ClockAsk event={ev} me={me} role={role} dark onSaid={read} /></div>
              <NotHeld ev={ev} />
              {ask4 ? <ResultAsk ev={ev} onMove={onCalendar ? function () { onCalendar(ev, 'postpone'); } : null} onDone={function (r, w) { read(); if (onSaid) { onSaid(w); } }} /> : null}
              {asked ? null : <div style={{ marginTop: 14 }}><Label ar={note || ev.event_type === 'task' ? 'لمين' : 'مين جاي'}>{note || ev.event_type === 'task' ? 'For whom' : 'Who is invited'}</Label>
                <div style={line}>{coming.map(function (p) { return <span key={p} data-meeting="person" style={{ display: 'inline-block', marginRight: 12 }}><bdi>{p === me ? 'You' : nameOf(p)}</bdi>{(came || []).indexOf(p) !== -1 ? <b style={{ color: C.green }}> ✓ checked in</b> : null}</span>; })}
                  {no.length ? <span data-meeting="not-coming" style={{ display: 'block', color: C.sub }}>Not coming: {no.map(function (p) { return p === me ? 'you' : nameOf(p); }).join(', ')}</span> : null}</div></div>}
              {ev.location ? <div style={{ marginTop: 14 }}><Label ar="المكان">Where</Label><div dir="auto" style={line}>{ev.location}</div></div> : null}
              {ev.description ? <div style={{ marginTop: 14 }}><Label ar="الموضوع">What it is about</Label><div dir="auto" data-meeting="about" style={Object.assign({}, line, { whiteSpace: 'pre-wrap', maxHeight: 220, overflowY: 'auto' })}>{ev.description}</div></div> : null}
              <MeetingAnswer ev={ev} me={me} today={todayET()} onDone={read} />
              {asked ? <WhoSaid ev={ev} me={me} role={role} nameOf={nameOf} came={came} onDone={function (r, w) { read(); if (onSaid) { onSaid(w); } }} /> : null}
              {extra || null}
            </React.Fragment>
          ) : null}
        </div>
        {ev ? (
          <div style={{ padding: '10px 14px 14px', borderTop: '1px solid ' + C.line }}>
            {here ? <div data-meeting="here" style={{ font: '700 14px/1.45 ' + SANS, color: C.green, marginBottom: 10 }}>✓ You are checked in.</div> : null}
            {early ? <div data-meeting="early" style={{ font: '400 13px/1.45 ' + SANS, color: C.sub, marginBottom: 10 }}>{ev.event_type === 'visit' ? 'I am here' : 'Check in'} opens on {dayWords(ev.event_date)}, New York time.</div> : null}
            {canCheck && !early && ev.event_date === today ? <label style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', font: '400 14px/1.45 ' + SANS, color: C.body, marginBottom: 10 }}>How long is it, in minutes?
              <input data-meeting="minutes" type="number" inputMode="numeric" min="1" max="480" value={minutes} onChange={function (e) { setMinutes(e.target.value); }} style={Object.assign({}, FIELD, { width: 96 })} /></label> : null}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {canCheck && !early ? <Btn mark="meeting-checkin" gold flex="1 1 160px" disabled={busy} onClick={function () { setBusy(true); ask('checkin').then(function () { setBusy(false); }); }} ar="تسجيل الحضور">{busy ? 'Saving…' : ev.event_type === 'visit' ? '✓ I am here' : '✓ Check in'}</Btn> : null}
              {single && mine && !off && !done && !ask4 && !isNotHeld(ev) && !(canCheck && !early) ? <Btn mark="meeting-done" gold flex="1 1 160px" disabled={busy} onClick={finish} ar="خلصته">{busy ? 'Saving…' : '✓ It is done'}</Btn> : null}
              {link && !off ? <a data-meeting="join" href={link} target="_blank" rel="noreferrer" style={{ flex: '1 1 160px', boxSizing: 'border-box', minHeight: 44, padding: '8px 12px', borderRadius: 2, border: '1px solid ' + C.gold, color: C.gold, textAlign: 'center', textDecoration: 'none', font: '700 12.5px/1.4 ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>Join the meeting<span dir="rtl" lang="ar" style={{ display: 'block', font: '500 11.5px ' + AR, letterSpacing: 0 }}>ادخل الاجتماع</span></a> : null}
              {onWrite ? <Btn mark="meeting-message" flex="1 1 160px" onClick={function () { onWrite(ev); }} ar="ابعت رسالة عن ده">{'✉ Message about this ' + meetingWord(ev)}</Btn> : null}
              {onCalendar ? <Btn mark="meeting-calendar" flex="1 1 160px" onClick={function () { onCalendar(ev); }} ar="افتحه في التقويم">Open in the calendar</Btn> : null}
            </div>
            {onCalendar && mayChange(ev, me, role) ? <div style={{ font: '400 13px/1.45 ' + SANS, color: C.sub, marginTop: 8 }}>To move it, change it or call it off: open it in the calendar.</div> : null}
            <WaitLine of="meeting" />
          </div>
        ) : null}
      </div>
    </div>
  );
  return mounted && typeof document !== 'undefined' && document.body ? createPortal(card, document.body) : null;
}
