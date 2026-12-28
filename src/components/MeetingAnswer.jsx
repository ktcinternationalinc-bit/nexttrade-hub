'use client';
// v55.83-ALQ — "I can come" / "I cannot come", for somebody who is invited: in the box of a meeting and in the Calendar, the same everywhere.
// The person who made the meeting is told. A repeating one: only this day, or this day and all that come after it.
// v55.83-ALU (Max 28 Dec 2026, step 3: meetings with a result) — Yes, No or another time, one press each; who said what, with "Move it to this
// time" and "Keep it"; and after it is over: did it take place? Until sql/calendar-results.sql was run the first version below goes on as it was.
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, TONE, Block, Btn, Wrong, Label, FIELD } from './chat-look';
import { ClockPick } from './MeetingClock';
import { ASKED_KINDS, answerOf, answersOf, canAnswerNow, hasAnswers, isNotHeld, mayAnswer, mayChange, otherTimeOf, peopleOf, saidNo, isCalledOff, isPostponed, repeats, timeAsked, waitsForMe, wasAsked } from '../lib/calendar-rules';
import { isOver } from '../lib/calendar-results';
import { changeCalendar, savedWords, wantTime, wantsTime } from '../lib/calendar-change';
import { hereClock, whenWords } from '../lib/meeting-clock';
import { supabase } from '../lib/supabase';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

// Only this day · This one and all that come after it
export function WhichDays({ value, onChange, disabled, only }) {
  var say = useSay();
  var one = function (v, words, ar) {
    var on = value === v;
    return (
      <button key={v} type="button" data-calendar="scope" data-scope={v} aria-pressed={on} disabled={!!disabled || (only && only !== v)} onClick={function () { onChange(v); }}
        style={{ flex: '1 1 180px', minHeight: 48, padding: '8px 12px', textAlign: 'left', borderRadius: 2, cursor: 'pointer', background: on ? C.gold : '#000000', color: on ? '#000000' : C.text, border: '1px solid ' + (on ? C.gold : C.sub), opacity: only && only !== v ? 0.45 : 1, font: '700 14px/1.3 ' + SANS }}>
        {words}<span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12.5px/1.4 Tahoma, Arial, sans-serif', textAlign: 'left' }}>{ar}</span></button>
    );
  };
  return say(<div role="group" aria-label="Which days" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{one('one', 'Only this day', 'اليوم ده بس')}{one('following', 'This one and all that come after it', 'ده وكل اللي بعده')}</div>);
}

export default function MeetingAnswer(p) { return hasAnswers(p.ev) && ASKED_KINDS.indexOf(p.ev.event_type) !== -1 ? <Answer {...p} /> : <OldAnswer {...p} />; }
function OldAnswer({ ev, me, today, onDone }) {
  var say = useSay(); var [no, setNo] = useState(false); var [why, setWhy] = useState(''); var [scope, setScope] = useState('one'); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState('');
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
    return say(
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
  return say(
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

var TEXT = { font: '400 15px/1.5 ' + SANS, color: C.body, overflowWrap: 'anywhere' }; var SMALL = { font: '400 13.5px/1.45 ' + SANS, color: C.sub, overflowWrap: 'anywhere' }; var ROW = { display: 'flex', gap: 8, flexWrap: 'wrap' };
var SAID = { yes: 'You are coming', no: 'You are not coming', time: 'You asked for another time' };
function useAlive() { var on = useRef(true); useEffect(function () { on.current = true; return function () { on.current = false; }; }, []); return on; }

// Yes · No · Other time. onDone(result, words) after it was saved.
// small = in a list (Home) or in an alert: no question about the days in advance, only one sentence. wait = the buttons do not answer yet.
// onTime = "Other time" opens somewhere else (an alert is no place to type in). bare = without the headline.
export function Answer({ ev, me, small, wait, bare, onDone, onTime }) {
  var [part, setPart] = useState(function () { return !small && wantsTime(ev.id) ? 'time' : ''; }); var [scope, setScope] = useState(''); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var [why, setWhy] = useState(''); var [justNo, setJustNo] = useState(false);
  var say = useSay(); var [t, setT] = useState(null); var alive = useAlive(); var id = useRef(ev.id); id.current = ev.id;
  useEffect(function () { setScope(''); setWrong(''); setWhy(''); setJustNo(false); setT(null); setPart(!small && wantsTime(ev.id) ? 'time' : ''); wantTime(''); }, [ev.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!canAnswerNow(ev, me, Date.now())) { return null; }
  var said = answerOf(ev, me); var many = repeats(ev); var days = !many ? 'one' : scope || (said ? 'one' : 'following'); var off = busy || !!wait; var mine = otherTimeOf(ev, me);
  var send = function (what, more) {
    if (off) { return; } setBusy(true); setWrong(''); var b = Object.assign({ id: ev.id, action: 'answer', answer: what, scope: days }, more || {});
    changeCalendar(b).then(function (r) {
      if (!alive.current || id.current !== ev.id) { return; } setBusy(false); if (!r.ok && !r.same) { setWrong(r.error || 'It could not be saved. Please try again.'); return; }
      setPart(''); setScope(''); setWhy(''); setJustNo(what === 'no' && !b.reason); onDone(r, savedWords(SAID[what], r));
    });
  };
  var no = function () { if (many && !scope) { setPart('days'); setWrong(''); } else { send('no'); } };
  var other = function () { if (onTime) { onTime(); return; } setT(function (o) { return o || { date: ev.event_date, time: String(ev.event_time || '').substring(0, 5), clock: hereClock(), words: '' }; }); setWrong(''); setPart('time'); };
  var form = t || { date: ev.event_date, time: String(ev.event_time || '').substring(0, 5), clock: hereClock(), words: '' }; var put = function (k, v) { setWrong(''); setT(Object.assign({}, form, { [k]: v })); };
  var buttons = (
    <div style={ROW}>
      {said !== 'yes' ? <Btn mark="answer-yes" green flex="1 1 90px" disabled={off} onClick={function () { send('yes'); }} ar="هاجي">Yes</Btn> : null}
      {said !== 'no' ? <Btn mark="answer-no" flex="1 1 90px" disabled={off} onClick={no} ar="مش هقدر">No</Btn> : null}
      <Btn mark="answer-time" flex="1 1 120px" disabled={off} onClick={other} ar="ميعاد تاني">Other time</Btn>
    </div>
  );
  return say(
    <div data-calendar="answer" data-said={said || 'open'} style={{ marginTop: bare ? 0 : 14 }}>
      {bare ? null : <Label ar={said ? 'ردك' : 'هتيجي؟'}>{said ? 'Your answer' : 'Can you come?'}</Label>}<Wrong mark="answer-wrong">{wrong}</Wrong>
      {said ? <div data-calendar="my-answer" style={{ font: '700 15px/1.45 ' + SANS, color: said === 'yes' ? C.green : C.amber, marginBottom: 8 }}>{said === 'yes' ? '✓ You said yes.' : said === 'no' ? 'You said no.' : 'You asked for ' + whenWords(timeAsked(mine)) + '.'}</div> : null}
      {part === 'days' ? (
        <div data-calendar="answer-days">
          <div style={Object.assign({}, TEXT, { marginBottom: 8 })}>No for which days?</div>
          <div style={ROW}><Btn mark="answer-no-one" flex="1 1 150px" disabled={off} onClick={function () { send('no', { scope: 'one' }); }} ar="اليوم ده بس">Only this day</Btn>
            <Btn mark="answer-no-all" flex="1 1 150px" disabled={off} onClick={function () { send('no', { scope: 'following' }); }} ar="ده وكل اللي بعده">This one and all after it</Btn>
            <Btn mark="answer-back" flex="0 1 100px" disabled={busy} onClick={function () { setPart(''); }}>Back</Btn></div>
        </div>
      ) : part === 'time' ? (
        <div data-calendar="answer-time-box" style={{ border: '1px solid ' + C.line2, padding: 12 }}>
          <Label ar="إمتى يناسبك؟">Which time is good for you?</Label>
          <div style={ROW}><label style={{ flex: '1 1 150px' }}><Label ar="اليوم">Day</Label><input type="date" data-calendar="other-date" value={form.date} disabled={off} onChange={function (e) { put('date', e.target.value); }} style={FIELD} /></label>
            <label style={{ flex: '1 1 130px' }}><Label ar="الساعة">Time</Label><input type="time" data-calendar="other-time" value={form.time} disabled={off} onChange={function (e) { put('time', e.target.value); }} style={FIELD} /></label></div>
          {form.time ? <ClockPick dark value={form.clock} date={form.date} time={form.time} onChange={function (z) { put('clock', z); }} /> : null}
          <input dir="auto" data-calendar="other-words" value={form.words} maxLength={200} aria-label="A few words" placeholder="A few words (you can leave it empty) · كلمتين" disabled={off} onChange={function (e) { put('words', e.target.value); }} style={Object.assign({}, FIELD, { marginTop: 10 })} />
          {many ? <div style={{ marginTop: 10 }}><WhichDays value={days} onChange={setScope} disabled={off} /></div> : null}
          <div style={Object.assign({}, ROW, { marginTop: 10 })}><Btn mark="answer-time-send" gold flex="1 1 150px" disabled={off || !form.date || !form.time} onClick={function () { send('time', { date: form.date, time: form.time, clock: form.clock, words: form.words }); }} ar="ابعت">{busy ? 'Saving…' : 'Ask for this time'}</Btn>
            <Btn mark="answer-back" flex="0 1 100px" disabled={busy} onClick={function () { setPart(''); setWrong(''); }}>Back</Btn></div>
        </div>
      ) : (
        <React.Fragment>
          {many && !small ? <div style={{ marginBottom: 10 }}><WhichDays value={days} onChange={setScope} disabled={off} /></div> : null}
          {buttons}
          {many && small && !said ? <div style={Object.assign({}, SMALL, { marginTop: 6 })}>It repeats. Yes is for this one and all that come after it.</div> : null}
          {said === 'no' && justNo && !small ? <div style={Object.assign({}, ROW, { marginTop: 10 })}><input dir="auto" value={why} maxLength={300} aria-label="Why" placeholder="Why (only if you want) · السبب" onChange={function (e) { setWhy(e.target.value); }} style={Object.assign({}, FIELD, { flex: '1 1 180px', width: 'auto' })} />
            <Btn mark="answer-why" disabled={off || !why.trim()} onClick={function () { send('no', { reason: why }); }}>Send why</Btn></div> : null}
        </React.Fragment>
      )}
    </div>
  );
}

// "Move it to this time" and "Keep it", for whoever may change the entry. Moving it is the same as moving it in the calendar: everybody is told.
export function TimeAsked({ ev, person, me, nameOf, wait, onDone, titled, short }) {
  var say = useSay(); var [busy, setBusy] = useState(''); var [wrong, setWrong] = useState(''); var alive = useAlive(); var t = otherTimeOf(ev, person); if (!t) { return null; }
  var many = t.scope === 'following' && repeats(ev);
  var go = function (what) {
    if (busy || wait) { return; } setBusy(what); setWrong('');
    changeCalendar({ id: ev.id, action: what, person: person }).then(function (r) { if (!alive.current) { return; } setBusy(''); if (!r.ok) { setWrong(r.error || 'It could not be saved. Please try again.'); return; } onDone(r, savedWords(what === 'take' ? 'It is moved' : 'It stays at its time', r)); });
  };
  return say(
    <div data-calendar="time-asked" style={{ padding: short ? 0 : '8px 0' }}>
      <Wrong mark="time-wrong">{wrong}</Wrong>
      {titled || short ? null : <div style={{ font: '700 15px/1.45 ' + SANS, color: C.text }}>{person === me ? 'You' : nameOf(person)}</div>}
      <div style={Object.assign({}, TEXT, { color: C.amber, fontWeight: 700 })}>{short ? nameOf(person) + ': ' : ''}{whenWords(timeAsked(t))}{many ? ', and all that come after it' : ''}</div>
      {t.words && !short ? <div dir="auto" style={TEXT}>{t.words}</div> : null}
      <div style={Object.assign({}, ROW, { marginTop: 8 })}><Btn mark="time-take" gold flex="1 1 170px" disabled={!!busy || !!wait} onClick={function () { go('take'); }} ar="انقله للميعاد ده">{busy === 'take' ? 'Saving…' : 'Move it to this time'}</Btn>
        <Btn mark="time-keep" flex="1 1 110px" disabled={!!busy || !!wait} onClick={function () { go('keep'); }} ar="سيبه زي ما هو">{busy === 'keep' ? 'Saving…' : 'Keep it'}</Btn></div>
    </div>
  );
}

// Who said yes, who no, who asks for another time, who did not answer. An entry from before nobody was asked about: only who cannot come.
export function WhoSaid({ ev, me, role, nameOf, came, onDone }) {
  var say = useSay();
  if (!hasAnswers(ev) || ASKED_KINDS.indexOf(ev.event_type) === -1) { return null; }
  var a = answersOf(ev); var over = isOver(ev, Date.now()); var may = mayChange(ev, me, role) && !isCalledOff(ev) && !over && !ev.completed; var name = function (p) { return p === me ? say.text('You') : nameOf(p); }; var here = came || [];
  var line = function (key, words, ar, color, people, each) { return people.length ? <div data-calendar={'said-' + key} style={{ marginTop: 10 }}><Label ar={ar}><span style={{ color: color }}>{words}</span></Label>{each ? people.map(each) : <div style={TEXT}>{people.map(function (p) { return <span key={p} style={{ display: 'inline-block', marginRight: 12 }}><bdi>{name(p)}</bdi>{here.indexOf(p) !== -1 ? <b style={{ color: C.green }}> ✓ was here</b> : null}</span>; })}</div>}</div> : null; };
  var asked = wasAsked(ev); if (!asked && !a.no.length && !a.time.length && !a.yes.length) { return null; }
  return say(
    <div data-calendar="who-said" style={{ marginTop: 14 }}>
      {asked || a.yes.some(function (p) { return p !== ev.created_by; }) ? line('yes', over ? 'Said yes' : 'Coming', 'جايين', C.green, a.yes) : null}
      {line('time', 'Asks for another time', 'طالب ميعاد تاني', C.amber, a.time, function (p) { return may && p !== me ? <TimeAsked key={p} ev={ev} person={p} me={me} nameOf={nameOf} onDone={onDone} /> : <div key={p} dir="auto" style={TEXT}>{name(p)}: {say.text(whenWords(timeAsked(otherTimeOf(ev, p))))}{otherTimeOf(ev, p).words ? '. ' + otherTimeOf(ev, p).words : ''}</div>; })}
      {line('no', 'Cannot come', 'مش جايين', C.red, a.no, function (p) { var r = ev.decline_reasons && ev.decline_reasons[p]; return <div key={p} dir="auto" style={TEXT}>{name(p)}{r ? ': ' + r : ''}</div>; })}
      {asked ? line('open', over ? 'Did not answer' : 'No answer yet', 'لسه مردوش', C.sub, a.open) : null}
    </div>
  );
}

// Did it take place? Held · Not held · Moved. Held is the same as "done". Asked once, of the person who made it or the first person on it.
export var NOT_REASONS = [['They did not come', 'ماجوش'], ['We could not go', 'ماقدرناش نروح'], ['No time for it', 'مكانش فيه وقت'], ['Not needed any more', 'مبقاش له لزوم']];
export function ResultAsk({ ev, bare, onDone, onMove }) {
  var say = useSay(); var [part, setPart] = useState(''); var [why, setWhy] = useState(''); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var alive = useAlive();
  var go = function (b, words) {
    if (busy) { return; } setBusy(true); setWrong('');
    changeCalendar(Object.assign({ id: ev.id }, b)).then(function (r) { if (!alive.current) { return; } setBusy(false); if (!r.ok && !r.same) { setWrong(r.error || 'It could not be saved. Please try again.'); return; } onDone(r, words); });
  };
  var not = function (r) { go({ action: 'not_held', reason: r }, 'Saved: it did not take place.'); };
  return say(
    <div data-calendar="result" style={{ marginTop: bare ? 0 : 14 }}>
      {bare ? null : <Label ar="حصل؟">Did it take place?</Label>}<Wrong mark="result-wrong">{wrong}</Wrong>
      {part === 'not' ? (
        <div data-calendar="result-why">
          <div style={Object.assign({}, TEXT, { marginBottom: 8 })}>Why not?</div>
          <div style={ROW}>{NOT_REASONS.map(function (r) { return <Btn key={r[0]} mark="result-reason" flex="1 1 150px" disabled={busy} onClick={function () { not(r[0]); }} ar={r[1]}>{r[0]}</Btn>; })}</div>
          <div style={Object.assign({}, ROW, { marginTop: 8 })}><input dir="auto" value={why} maxLength={300} aria-label="Another reason" placeholder="Another reason · سبب تاني" disabled={busy} onChange={function (e) { setWhy(e.target.value); }} style={Object.assign({}, FIELD, { flex: '1 1 180px', width: 'auto' })} />
            <Btn mark="result-send" gold disabled={busy || !why.trim()} onClick={function () { not(why); }}>Send</Btn><Btn mark="result-back" disabled={busy} onClick={function () { setPart(''); }}>Back</Btn></div>
        </div>
      ) : (
        <div style={ROW}>
          <Btn mark="result-held" green flex="1 1 90px" disabled={busy} onClick={function () { go({ action: 'held' }, 'Saved: it took place.'); }} ar="حصل">{busy ? 'Saving…' : 'Held'}</Btn>
          <Btn mark="result-not" flex="1 1 110px" disabled={busy} onClick={function () { setPart('not'); setWrong(''); }} ar="محصلش">Not held</Btn>
          {onMove ? <Btn mark="result-moved" flex="1 1 100px" disabled={busy} onClick={function () { onMove(ev); }} ar="اتأجل">Moved</Btn> : null}
        </div>
      )}
    </div>
  );
}
// the red block and the reason, wherever such an entry is shown
export function NotHeld({ ev }) { var say = useSay(); return isNotHeld(ev) ? say(<div data-calendar="not-held" style={{ marginTop: 8 }}><Block color={TONE.red}>Did not take place</Block>{ev.not_held_reason ? <div dir="auto" style={Object.assign({}, TEXT, { marginTop: 5 })}>{say.on ? say.reason(ev.not_held_reason) : ev.not_held_reason}</div> : null}</div>) : null; }

// Inside an alert about an entry: Yes · No · Other time for whoever was invited; Move it · Keep it for whoever made it. Nothing when there is nothing to
// answer. ready = the buttons of the box answer now. onOpen = open the entry (for "Other time"). onDone(words) = it is answered, the alert can go.
export function AlertAnswer({ id, me, role, nameOf, ready, onOpen, onDone, onShown }) {
  var [ev, setEv] = useState(null);
  useEffect(function () {
    var on = true; setEv(null); supabase.from('calendar_events').select('*').eq('id', id).maybeSingle().then(function (r) { if (on && r && !r.error) { setEv(r.data || null); } }, function () { /* Open it still works */ });
    return function () { on = false; };
  }, [id]);
  var times = ev && hasAnswers(ev) && mayChange(ev, me, role) && !isCalledOff(ev) && !isPostponed(ev) && !ev.completed && !isOver(ev, Date.now()) ? peopleOf(ev).filter(function (p) { return p !== me && !!otherTimeOf(ev, p); }) : [];
  var show = !!ev && hasAnswers(ev) && (times.length > 0 || waitsForMe(ev, me, Date.now()));
  useEffect(function () { if (onShown) { onShown(show); } }, [show]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!show) { return null; }
  return (
    <div data-phone-alerts="pop-answer" style={{ borderTop: '1px solid ' + C.line, padding: '10px 0 8px' }}>
      {times.slice(0, 1).map(function (p) { return <TimeAsked key={p} ev={ev} person={p} me={me} nameOf={nameOf} wait={!ready} short onDone={function (r, w) { onDone(w); }} />; })}
      {times.length > 1 ? <div style={TEXT}>{times.length - 1} more {times.length === 2 ? 'person asks' : 'people ask'} for another time: press Open it.</div> : null}
      {times.length ? null : <Answer ev={ev} me={me} small wait={!ready} onTime={function () { wantTime(ev.id); onOpen(); }} onDone={function (r, w) { onDone(w); }} />}
    </div>
  );
}
