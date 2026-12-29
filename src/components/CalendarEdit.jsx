'use client';
// v55.83-ALQ — the box of one calendar entry, where it is changed (Max 28 Dec 2026, step 1). One box for everything that was spread over a form
// and four boxes on top of it: change it, put it off, call it off, put it back, say you cannot come, and see who changed what.
// Who may change it: the person who made it, the person it is given to, a manager and the owner. The others see it and answer. It is the
// server that decides and that tells the people (calendar-change-server.js); this is only the form. Nothing here can delete.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { C, SANS, TONE, Block, Btn, MiniBtn, Wrong, Label, FIELD, useSeen } from './chat-look';
import { ClockPick, ClockAsk } from './MeetingClock';
import MeetingAnswer, { NotHeld, ResultAsk, WhichDays, WhoSaid } from './MeetingAnswer';
import { needsResult } from '../lib/calendar-results'; // v55.83-ALU: who said what, and did it take place
import { WaitLine } from './WaitStrip'; // how many alerts wait behind it
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left
import { AreTheyFree, LengthPick } from './CalendarBits'; // v55.83-ALT: how long it takes, and who has something at that time
import { ASKED_KINDS, hasAnswers, wasAsked, canBeOn, ringWords, KINDS, KIND_WORD, KIND_AR, REPEATS, peopleOf, saidNo, mayChange, isCalledOff, isPostponed, repeats, repeatWords, reasonWords, historyLine } from '../lib/calendar-rules';
import { meetingWord } from '../lib/meeting-message';
import { changeCalendar, calendarHistory, savedWords } from '../lib/calendar-change';
import { nowOpen } from '../lib/now-open';
import { bothTimes, clockSaid, cleanClock, dayWords, hasTime, hereClock, maySayClock, momentOf, onClock, whenWords } from '../lib/meeting-clock';
import { MIN, busyMinutes, hasLength, lengthOf, lengthWords, timeWords } from '../lib/calendar-time';

var REPEAT_WORD = { none: 'No', daily: 'Every day', weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month' };
var UNIT = { daily: 'days', weekly: 'weeks', biweekly: 'times 2 weeks', monthly: 'months' };
function formOf(ev) {
  return Object.assign(hasLength(ev) ? { length_min: ev.length_min || 0 } : {}, { title: ev.title || '', event_date: ev.event_date, event_time: String(ev.event_time || '').substring(0, 5), time_zone: hasTime(ev) ? cleanClock(ev.time_zone) : hereClock(), all_day: !!ev.all_day, event_type: ev.event_type || 'task', customer_id: ev.customer_id || '',
    location: ev.location || '', join_link: ev.join_link || '', description: ev.description || '', people: peopleOf(ev), recurring: REPEATS.indexOf(ev.recurring) === -1 ? 'none' : ev.recurring, recurrence_interval: ev.recurrence_interval || 1, recurring_end: ev.recurring_end || '' });
}
// only what was changed on this screen goes to the server: what somebody else changed in the meantime stays
export function changedOnly(was, is) { var out = {}; Object.keys(is).forEach(function (k) { if (JSON.stringify(is[k]) !== JSON.stringify(was[k])) { out[k] = is[k]; } }); if (out.event_time !== undefined || out.event_date !== undefined || out.all_day !== undefined) { out.time_zone = is.time_zone; } return out; }

// around = who is busy when (calendar-time.js busyList, the working hours and the days off); take = { date, time, clock }: a free time somebody pressed
// start = '' | 'postpone' | 'cancel'. onDone(words, result) = it was saved. extra = something to show under the title (the way back to a message)
// onAnswered(words, result) = an answer was saved: the box stays open with the new state
// onWrite(entry) = a message about it (v55.83-ALY): the box makes room for Messages, so a change that was not saved is asked about first
export default function CalendarEdit({ event, start, me, role, users, customers, today, fmtWhen, onClose, onDone, onAnswered, onSaid, extra, around, take, onWrite }) {
  var say = useSay(); var [asked, setAsked] = useState(false);
  var ev = event; var was = useMemo(function () { return formOf(ev); }, [ev]); var given = function () { return take ? Object.assign({}, was, { event_date: take.date, event_time: take.time, time_zone: take.clock, all_day: false }) : was; };
  var [f, setF] = useState(given); var [scope, setScope] = useState('one'); var [stage, setStage] = useState(start || ''); var [why, setWhy] = useState(''); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState('');
  var [list, setList] = useState(undefined); var [mounted, setMounted] = useState(false); var box = useRef(null); var seen = useSeen(); var id = useRef(ev.id); id.current = ev.id;
  useEffect(function () { setF(given()); setScope('one'); setStage(start || ''); setWhy(''); setBusy(false); setWrong(''); setList(undefined); }, [ev.id, start]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () {
    setMounted(true); var esc = function (e) { if (e.key === 'Escape') { onClose(); } }; window.addEventListener('keydown', esc);
    try { if (box.current) { box.current.focus(); } } catch (e) { /* it opens anyway */ }
    return function () { window.removeEventListener('keydown', esc); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { nowOpen('calendar-entry', ev.id); return function () { nowOpen('calendar-entry', null); }; }, [ev.id]); // v55.83-ALT: while a person is in it no other box covers it (lib/now-open.js), as in MeetingBox
  var set = function (k, v) { setWrong(''); setF(function (o) { var n = Object.assign({}, o); n[k] = v; return n; }); };
  var nameOf = function (p) { var u = (users || []).filter(function (x) { return x && x.id === p; })[0]; return u ? u.name : 'Somebody'; };
  var may = mayChange(ev, me, role); var off = isCalledOff(ev); var late = isPostponed(ev); var many = repeats(ev); var over = ev.event_date < today; var team = many && !over;
  var rhythm = many && (f.recurring !== was.recurring || Number(f.recurrence_interval) !== Number(was.recurrence_interval) || f.recurring_end !== was.recurring_end);
  var days = rhythm ? 'following' : scope; var change = changedOnly(was, f); var any = Object.keys(change).length > 0;
  var here = (users || []).filter(function (u) { return u && (canBeOn(u) || f.people.indexOf(u.id) !== -1); });
  var others = peopleOf(ev).concat([ev.created_by]).filter(function (p, i, a) { return p && p !== me && a.indexOf(p) === i && !saidNo(ev, p); });
  var willTell = others.length && !over ? (others.length < 4 ? others.map(nameOf).join(', ').replace(/, ([^,]*)$/, ' and $1') : others.length + ' people') + ' will be told at once.' : '';
  var send = function (b, said) {
    if (busy) { return; } setBusy(true); setWrong('');
    changeCalendar(Object.assign({ id: ev.id }, b)).then(function (r) {
      if (id.current !== ev.id) { return; } setBusy(false);
      if (r.same) { onClose(); return; } if (!r.ok) { setWrong(r.error || 'It could not be saved. Please try again.'); try { box.current.scrollIntoView({ block: 'start' }); } catch (e) { /* the words stand at the top */ } return; }
      onDone(savedWords(said, r), r);
    });
  };
  var text = { font: '400 15px/1.5 ' + SANS, color: C.body, overflowWrap: 'anywhere' }; var small = { font: '400 13px/1.45 ' + SANS, color: C.sub }; var gap = { marginTop: 14 };
  var field = function (k, more) { return Object.assign({ value: f[k], onChange: function (e) { set(k, e.target.value); }, 'data-calendar': 'f-' + k, disabled: busy, style: FIELD }, more || {}); };
  // who is on it and has something else then: said, never a block. In the form only those who are not free, where a new day is chosen everybody.
  var from = f.event_time && !f.all_day ? momentOf(f.event_date, f.event_time, f.time_zone || 'Africa/Cairo') : NaN; var takes = busyMinutes({ event_type: f.event_type, event_date: f.event_date, event_time: f.event_time, length_min: f.length_min, customer_id: f.customer_id });
  var free = around && isFinite(from) && takes && from + takes * MIN > Date.now() ? <AreTheyFree around={around} people={f.people.filter(function (p) { return !saidNo(ev, p) || (stage === 'postpone' && p !== ev.created_by); })} from={from} minutes={takes} sure={!!f.length_min} me={me} nameOf={nameOf} not={ev} now={Date.now()} clock={f.time_zone || 'Africa/Cairo'} brief={stage !== 'postpone'}
    onTake={function (ms) { var z = f.time_zone || hereClock(); var w = onClock(ms, z); setWrong(''); setF(function (o) { return Object.assign({}, o, { event_date: w.date, event_time: w.time, time_zone: z, all_day: false }); }); }} /> : null;
  var when = (
    <div style={gap}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ flex: '1 1 150px' }}><Label ar="اليوم">Day</Label><input type="date" {...field('event_date')} /></label>
        <label style={{ flex: '1 1 130px' }}><Label ar="الساعة">Time</Label><input type="time" {...field('event_time', { disabled: busy || f.all_day })} /></label>
      </div>
      {f.event_time && !f.all_day ? <ClockPick dark value={f.time_zone} date={f.event_date} time={f.event_time} onChange={function (z) { set('time_zone', z); }} /> : null}
      {f.event_time && !f.all_day && ringWords(f.event_type, f.event_time) ? <div data-calendar="rings" style={Object.assign({}, small, { marginTop: 6 })}>{ringWords(f.event_type, f.event_time)}</div> : null}
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, marginTop: 6, font: '600 14px/1.3 ' + SANS, color: C.body }}><input type="checkbox" checked={f.all_day} disabled={busy} data-calendar="f-all_day" onChange={function (e) { var on = e.target.checked; setF(function (o) { return Object.assign({}, o, { all_day: on, event_time: on ? '' : o.event_time }); }); }} style={{ width: 20, height: 20 }} />All day</label>
      {hasLength(ev) && !f.all_day ? <LengthPick value={f.length_min || 0} date={f.event_date} time={f.event_time} zone={f.time_zone} type={f.event_type} customer={f.customer_id} disabled={busy} onChange={function (n) { set('length_min', n); }} /> : null}
      {free}
    </div>
  );
  var which = team ? <div style={gap}><Label ar="أنهي أيام">Which days</Label><WhichDays value={days} onChange={setScope} disabled={busy} only={rhythm ? 'following' : ''} /></div> : null;
  var body;
  if (off) {
    body = (
      <div>
        <div style={text}>{ev.cancelled_by ? 'By ' + (ev.cancelled_by === me ? 'you' : nameOf(ev.cancelled_by)) : ''}{ev.cancelled_at && fmtWhen ? ', ' + fmtWhen(ev.cancelled_at) : ''}{reasonWords(ev) ? <div dir="auto" style={{ marginTop: 4 }}>{say.text('Why: ')}{reasonWords(ev)}</div> : null}</div>
        {may ? <React.Fragment>{which}<div style={gap}><Btn mark="edit-restore" gold disabled={busy} onClick={function () { send({ action: 'restore', scope: days }, 'It is on again'); }} ar="رجّعه">{busy ? 'Saving…' : 'Put it back'}</Btn></div>{willTell ? <div style={Object.assign({}, small, { marginTop: 8 })}>{willTell}</div> : null}</React.Fragment> : null}
      </div>
    );
  } else if (may && stage === 'cancel') {
    body = (
      <div data-calendar="stage-cancel">
        <Label ar="تلغيه؟">Call it off?</Label>
        <input dir="auto" value={why} maxLength={500} aria-label="Why" placeholder="Why (you can leave it empty) · السبب" disabled={busy} onChange={function (e) { setWhy(e.target.value); }} style={FIELD} />
        {which}
        <div style={Object.assign({}, small, { marginTop: 10 })}>{willTell ? willTell + ' ' : ''}It stays in the calendar, crossed out, and you can put it back.{ev.is_follow_up ? ' The follow-up stays open on the customer.' : ''}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <Btn mark="edit-cancel-go" red flex="1 1 170px" disabled={busy} onClick={function () { send({ action: 'cancel', reason: why, scope: days }, 'It is called off'); }} ar="الغيه">{busy ? 'Saving…' : 'Yes, call it off'}</Btn>
          <Btn mark="edit-back" flex="0 1 110px" disabled={busy} onClick={function () { setStage(''); setWrong(''); }}>Back</Btn></div>
      </div>
    );
  } else if (may && stage === 'postpone') {
    var sameDay = f.event_date === was.event_date && f.event_time === was.event_time && !f.all_day === !was.all_day;
    body = (
      <div data-calendar="stage-postpone">
        <div style={{ font: '700 16px/1.4 ' + SANS, color: C.text }}>Move it to which day?</div>
        {when}{which}
        <div style={gap}><input dir="auto" value={why} maxLength={500} aria-label="Why" placeholder="Why (you can leave it empty) · السبب" disabled={busy} onChange={function (e) { setWhy(e.target.value); }} style={FIELD} /></div>
        {willTell ? <div style={Object.assign({}, small, { marginTop: 10 })}>{willTell}</div> : null}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <Btn mark="edit-move-go" gold flex="1 1 170px" disabled={busy || sameDay} onClick={function () { send({ action: 'postpone', date: f.event_date, reason: why, scope: days, change: changedOnly(was, f) }, 'It is moved'); }} ar="انقله">{busy ? 'Saving…' : 'Move it'}</Btn>
          {late ? null : <Btn mark="edit-later-go" flex="1 1 170px" disabled={busy} onClick={function () { send({ action: 'postpone', reason: why }, 'It is postponed'); }} ar="لسه مفيش ميعاد">No new day yet</Btn>}
          <Btn mark="edit-back" flex="0 1 110px" disabled={busy} onClick={function () { setStage(''); setF(was); setWrong(''); }}>Back</Btn></div>
      </div>
    );
  } else if (may) {
    body = (
      <div data-calendar="stage-form">
        <label><Label ar="العنوان">Title</Label><input dir="auto" maxLength={200} {...field('title')} /></label>
        {!hasTime(ev) || clockSaid(ev) ? when : maySayClock(ev, me, role) ? <div style={gap}><ClockAsk event={ev} me={me} role={role} dark onSaid={onSaid} /></div>
          : <React.Fragment>{when}<div style={small}>Until now it was read as Cairo time: the person who made it has not said on which clock it is.</div></React.Fragment>}
        <div style={gap}><Label ar="مين معاك" note="press a name">Who is on it</Label>
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>{here.map(function (u) {
            var on = f.people.indexOf(u.id) !== -1;
            return <button key={u.id} type="button" data-calendar="person" aria-pressed={on} disabled={busy} onClick={function () { set('people', on ? f.people.filter(function (p) { return p !== u.id; }) : f.people.concat([u.id])); }}
              style={{ minHeight: 40, padding: '6px 11px', borderRadius: 2, cursor: 'pointer', font: '700 14px/1.2 ' + SANS, background: on ? C.gold : '#000000', color: on ? '#000000' : C.body, border: '1px solid ' + (on ? C.gold : C.line2) }}>{on ? '✓ ' : ''}{u.id === me ? 'You' : u.name}{on && saidNo(ev, u.id) ? ' (cannot come)' : ''}</button>;
          })}</div></div>
        <div style={Object.assign({ display: 'flex', gap: 8, flexWrap: 'wrap' }, gap)}>
          <label style={{ flex: '1 1 200px' }}><Label ar="المكان">Where</Label><input dir="auto" maxLength={500} {...field('location')} /></label>
          <label style={{ flex: '1 1 200px' }}><Label ar="رابط">Link to join</Label><input inputMode="url" maxLength={500} placeholder="https://" {...field('join_link')} /></label></div>
        <label style={{ display: 'block', marginTop: 14 }}><Label ar="الموضوع">What it is about</Label><textarea dir="auto" rows={3} maxLength={4000} {...field('description')} /></label>
        <div style={Object.assign({ display: 'flex', gap: 8, flexWrap: 'wrap' }, gap)}>
          <label style={{ flex: '1 1 150px' }}><Label ar="النوع">Kind</Label><select {...field('event_type')}>{KINDS.map(function (k) { return <option key={k} value={k}>{KIND_WORD[k] + ' · ' + KIND_AR[k]}</option>; })}</select></label>
          <label style={{ flex: '1 1 200px' }}><Label ar="العميل">Customer</Label><select {...field('customer_id')}><option value="">None</option>{(customers || []).map(function (c) { return <option key={c.id} value={c.id}>{c.name}</option>; })}</select></label></div>
        {!over || !many ? <div style={Object.assign({ display: 'flex', gap: 8, flexWrap: 'wrap' }, gap)}>
          <label style={{ flex: '1 1 150px' }}><Label ar="بيتكرر">Repeats</Label><select {...field('recurring')}>{['none'].concat(REPEATS).map(function (k) { return <option key={k} value={k}>{k === 'none' && many ? 'No more after this day' : REPEAT_WORD[k]}</option>; })}</select></label>
          {f.recurring !== 'none' ? <label style={{ flex: '0 1 130px' }}><Label>Every … {UNIT[f.recurring]}</Label><input type="number" inputMode="numeric" min="1" max="99" {...field('recurrence_interval')} /></label> : null}
          {f.recurring !== 'none' ? <label style={{ flex: '1 1 150px' }}><Label ar="آخر يوم">Last day</Label><input type="date" min={f.event_date} {...field('recurring_end')} /></label> : null}</div> : null}
        {which}
        {rhythm ? <div style={Object.assign({}, small, { marginTop: 8 })}>How it repeats can only change for this one and all that come after it.</div> : null}
        {many && over ? <div style={Object.assign({}, small, gap)}>This day is over. To change all that come, open the next one.</div> : null}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '16px -14px 0', padding: '10px 14px', position: 'sticky', bottom: -12, background: C.panel, borderTop: '1px solid ' + C.line }}>
          <Btn mark="edit-save" gold flex="1 1 170px" disabled={busy || !any} onClick={function () { send({ action: 'save', scope: days, change: change }, 'Saved'); }} ar="احفظ">{busy ? 'Saving…' : 'Save'}</Btn>
          {!ev.completed ? <Btn mark="edit-postpone" flex="1 1 150px" disabled={busy} onClick={function () { setStage('postpone'); setF(was); setWrong(''); }} ar="أجّله">{late ? 'Give it a new day' : 'Postpone'}</Btn> : null}
          <Btn mark="edit-cancel" flex="1 1 150px" disabled={busy} onClick={function () { setStage('cancel'); setWrong(''); }} ar="الغيه">Call it off</Btn></div>
      </div>
    );
  } else {
    body = (
      <div data-calendar="stage-read">
        {wasAsked(ev) && ASKED_KINDS.indexOf(ev.event_type) !== -1 ? null : <div style={text}>{peopleOf(ev).map(function (p) { return p === me ? 'You' : nameOf(p); }).join(', ')}</div>}
        {ev.location ? <div style={gap}><Label ar="المكان">Where</Label><div dir="auto" style={text}>{ev.location}</div></div> : null}
        {/^https?:\/\//i.test(ev.join_link || '') ? <div style={gap}><a href={ev.join_link} target="_blank" rel="noreferrer" style={{ color: C.gold, font: '700 15px/1.5 ' + SANS }}>Join</a></div> : null}
        {ev.description ? <div style={gap}><Label ar="الموضوع">What it is about</Label><div dir="auto" style={Object.assign({}, text, { whiteSpace: 'pre-wrap' })}>{ev.description}</div></div> : null}
        <div style={Object.assign({}, small, gap)}>{ev.created_by ? nameOf(ev.created_by) + ' made it and can change it.' : 'A manager can change it.'}</div>
      </div>
    );
  }
  var declined = (ev.declined_by || []).filter(function (p) { return p !== me; });
  var card = (
    <div data-calendar="veil" onClick={function (e) { if (e.target === e.currentTarget && !any) { onClose(); } }} style={Object.assign({ position: 'fixed', zIndex: 975, background: 'rgba(0,0,0,0.78)', display: 'flex', padding: 12, boxSizing: 'border-box', overflow: 'auto' }, seen)}>
      <div ref={box} data-calendar="edit" role="dialog" aria-modal="true" aria-label="Calendar entry" tabIndex={-1} style={{ margin: 'auto', width: '100%', maxWidth: 620, background: C.panel, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, outline: 'none', fontFamily: SANS }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}>
          <span style={{ font: '700 15px/1.3 ' + SANS }}>{KIND_WORD[ev.event_type] || 'Entry'}{many ? <span style={{ color: C.sub, fontWeight: 400 }}> · {repeatWords(ev).toLowerCase()}</span> : null}</span>
          <MiniBtn mark="edit-close" onClick={onClose}>Close ✕</MiniBtn></div>
        <div style={{ padding: 14 }}>
          <Wrong mark="edit-wrong">{wrong}</Wrong>
          <h2 dir="auto" style={{ font: '700 20px/1.3 ' + SANS, color: C.text, margin: 0, overflowWrap: 'anywhere', textDecoration: off ? 'line-through' : 'none' }}>{ev.title}</h2>
          <div data-calendar="when" style={{ font: '700 15px/1.5 ' + SANS, color: C.gold, margin: '6px 0 10px' }}>{lengthOf(ev) ? dayWords(ev.event_date) + ' · ' + timeWords(ev) + ' · ' + lengthWords(lengthOf(ev)) : whenWords(ev) + (bothTimes(ev) ? '' : ' · All day')}</div>
          {off || late || ev.completed ? <div style={{ marginBottom: 12 }}><Block color={off ? TONE.red : late ? TONE.amber : TONE.green} mark="edit-state">{off ? 'Called off' : late ? 'Postponed, no new day yet' : 'Done'}</Block></div> : null}
          {ev.original_event_date && ev.original_event_date !== ev.event_date ? <div style={Object.assign({}, small, { marginBottom: 10 })}>Moved from {dayWords(ev.original_event_date)}.</div> : null}
          <NotHeld ev={ev} />
          {!stage && may && hasAnswers(ev) && needsResult(ev, Date.now()) ? <div style={{ margin: '0 0 14px' }}><ResultAsk ev={ev} onMove={function () { setStage('postpone'); setF(was); setWrong(''); }} onDone={function (r, words) { onDone(words, r); }} /></div> : null}
          <WaitLine of="calendar-entry" />
          {onWrite ? <div style={{ margin: '0 0 12px' }}><Btn mark="edit-message" flex="0 1 auto" gold={asked} disabled={busy} onClick={function () { if (any && !asked) { setAsked(true); return; } onWrite(ev); }} ar="ابعت رسالة عن ده">{asked ? 'Write it without saving' : '✉ Send a message about this ' + meetingWord(ev)}</Btn>
            {asked ? <div data-calendar="message-asks" style={Object.assign({}, text, { color: C.amber, marginTop: 6 })}>You changed something here and did not save it. Save it first, or press again to write without saving.</div> : null}</div> : null}
          {extra || null}
          {body}
          <MeetingAnswer ev={ev} me={me} today={today} onDone={function (r, words) { (hasAnswers(ev) && onAnswered ? onAnswered : onDone)(words, r); }} />
          <WhoSaid ev={ev} me={me} role={role} nameOf={nameOf} onDone={function (r, words) { (onAnswered || onDone)(words, r); }} />
          {declined.length && !(hasAnswers(ev) && ASKED_KINDS.indexOf(ev.event_type) !== -1) ? <div data-calendar="declined" style={gap}><Label ar="مش جايين">Cannot come</Label>{declined.map(function (p) { var r = ev.decline_reasons && ev.decline_reasons[p]; return <div key={p} dir="auto" style={text}>{nameOf(p)}{r ? ': ' + r : ''}</div>; })}</div> : null}
          <div style={{ marginTop: 18, borderTop: '1px solid ' + C.line, paddingTop: 12 }}>
            {list === undefined ? <MiniBtn mark="edit-history" onClick={function () { var e = ev.id; setList(null); calendarHistory(e).then(function (l) { if (id.current === e) { setList(l || false); } }); }}>Who changed what · مين غيّر إيه</MiniBtn>
              : <div data-calendar="history"><Label ar="مين غيّر إيه">Who changed what</Label>
                {list === null ? <div style={small}>Loading…</div> : list === false ? <div style={small}>This could not be read. Please try again later.</div> : !list.length ? <div style={small}>Nothing was changed since it was made{ev.created_by ? ' by ' + (ev.created_by === me ? 'you' : nameOf(ev.created_by)) : ''}.</div>
                  : list.map(function (h) { return <div key={h.id} dir="auto" style={Object.assign({}, text, { fontSize: 14, padding: '6px 0', borderBottom: '1px solid ' + C.line })}><b style={{ color: C.text }}>{h.changed_by === me ? say.text('You') : nameOf(h.changed_by)}</b><span style={{ color: C.sub }}>{fmtWhen ? say.text(' · ' + fmtWhen(h.created_at)) : ''}</span><br />{say.text(historyLine(h, nameOf))}</div>; })}</div>}
          </div>
        </div>
      </div>
    </div>
  );
  return mounted && typeof document !== 'undefined' && document.body ? createPortal(say(card), document.body) : null;
}
