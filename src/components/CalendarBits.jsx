'use client';
// v55.83-ALT — the pieces the new calendar screen is built of (Max 28 Dec 2026, step 2): the colours of the kinds, one line of a list, how long
// something takes, and who is free. The look of Messages (chat-look.jsx): true black, square corners, solid blocks with black letters.
import React, { useMemo, useState } from 'react';
import { C, SANS, AR, LBL, TONE, Block, Btn, MiniBtn, Label, FIELD } from './chat-look';
import { KIND_WORD, answerOf, otherTimeOf, wasAsked, isNotHeld, isCalledOff, isPostponed, peopleOf, saidNo, reasonWords, repeatWords } from '../lib/calendar-rules';
import { LENGTHS, MIN, bothRanges, busyMinutes, dayHere, daysWords, endOf, firstFree, freeOnDay, fromWords, hoursWords, lengthBetween, lengthOf, lengthWords, rangeWords, standing, startsIn } from '../lib/calendar-time';
import { cleanClock, clockName, clockSaid, clockTime, dayWords, hasTime, momentOf, onClock, otherClock, startOf } from '../lib/meeting-clock';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left
import { SIDE, markWords } from '../lib/calendar-mine';

export var KIND_COLOR = { meeting: C.blue, visit: C.green, call: C.gold, task: C.sub, reminder: '#c9a6ff', deadline: '#ff9d5c' };
export function colorOf(ev) { return KIND_COLOR[ev.event_type] || C.sub; }
// a ticket and a day of an order only look like entries: an outline, never a full block
export function outlineOf(ev) { return ev._ticket ? 'dashed ' + ev._ticket_color : ev._order ? 'solid ' + ev._color : ''; }
export var SHORT = { 'America/New_York': 'NY', 'Africa/Cairo': 'Cairo' };

// wide = one of a row on a phone: the row shares the width, and nothing is pushed out of the screen
export function HeadBtn({ mark, on, onClick, children, label, wide }) {
  return <button type="button" data-calendar={mark} aria-pressed={on === undefined ? undefined : !!on} aria-label={label} onClick={onClick}
    style={{ flex: wide ? '1 1 auto' : '0 0 auto', minWidth: 0, minHeight: 42, padding: wide ? '8px 5px' : '8px 13px', borderRadius: 2, cursor: 'pointer', background: on ? C.gold : '#000000', color: on ? '#000000' : C.text, border: '1px solid ' + (on ? C.gold : C.sub), font: '700 12.5px ' + SANS, letterSpacing: wide ? '.04em' : '.08em', textTransform: 'uppercase', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{children}</button>;
}
// a dark box on the page
export function Card({ title, ar, tone, children, mark }) {
  return <section data-calendar={mark} style={{ background: C.panel, border: '1px solid ' + (tone || C.line), borderRadius: 2, padding: 14, marginBottom: 14 }}>{title ? <Label ar={ar}>{title}</Label> : null}{children}</section>;
}
export var SMALL = { font: '400 13.5px/1.45 ' + SANS, color: C.sub, overflowWrap: 'anywhere' };
export var TEXT = { font: '400 15px/1.5 ' + SANS, color: C.body, overflowWrap: 'anywhere' };

// "You, Dana and Lee", "5 people"
export function whoWords(ev, me, nameOf, most) {
  var on = peopleOf(ev).filter(function (p) { return !saidNo(ev, p); }).sort(function (a, b) { return a === me ? -1 : b === me ? 1 : 0; });
  return on.length > (most || 3) ? on.length + ' people' : on.map(function (p) { return p === me ? 'You' : nameOf(p); }).join(', ');
}
export function inWords(ev, now) {
  var at = startOf(ev); if (!isFinite(at) || ev.completed) { return ''; } var n = Math.round((at - now) / 60000); var end = endOf(ev) || at + (busyMinutes(ev) || 15) * MIN;
  return n > 0 && n <= 60 ? 'In ' + n + (n === 1 ? ' minute' : ' minutes') : n <= 0 && now < end ? 'Now' : '';
}

// one entry in a list. buttons = what can be pressed under it, only in the day; there its text stands too, up to three lines
export function EventLine({ ev, me, nameOf, customerOf, zone, now, clash, onOpen, showDay, buttons }) {
  var say = useSay(); var T = say.text; var order = !!ev._order;
  var at = startOf(ev); var timed = hasTime(ev) && isFinite(at); var other = otherClock(zone); var a = timed ? onClock(at, zone) : null; var b = timed ? onClock(at, other) : null; var off = isCalledOff(ev);
  var customer = ev.customer_id ? customerOf(ev.customer_id) : ''; var not = isNotHeld(ev); var soon = off || not || isPostponed(ev) ? '' : inWords(ev, now); var ticket = !!ev._ticket;
  var sub = order ? [T(SIDE[ev._side].long), T(markWords(ev))] : ticket ? [T('from the ticket'), ev.assigned_to === me ? T('You') : nameOf(ev.assigned_to)] : [lengthOf(ev) ? T(lengthWords(lengthOf(ev))) : '', T(whoWords(ev, me, nameOf)), customer && String(ev.title || '').indexOf(customer) === -1 ? customer : '', ev.location || '', T(repeatWords(ev).toLowerCase())];
  return say(
    <div data-calendar="line" data-order={order ? ev._side : undefined} style={{ borderBottom: '1px solid ' + C.line }}>
      <button type="button" title={order ? (ev._side === 'us' ? 'Open the order' : 'Open the shipment') : ticket ? 'Open the ticket' : 'Open it'} onClick={function () { onOpen(ev); }} style={{ display: 'flex', width: '100%', gap: 12, alignItems: 'flex-start', padding: '12px 0', background: 'transparent', border: 0, textAlign: 'left', cursor: 'pointer', color: C.text }}>
        <span style={{ flex: '0 0 88px' }}>
          {showDay ? <span style={{ display: 'block', font: '700 13px/1.4 ' + SANS, color: C.gold }}>{dayWords(dayHere(ev, zone))}</span> : null}
          <span style={{ display: 'block', font: '700 ' + (timed ? 17 : 15) + 'px/1.3 ' + SANS, color: C.text }}>{timed ? clockTime(a.time) : 'whole day'}</span>
          {timed ? <span style={{ display: 'block', font: '400 13px/1.4 ' + SANS, color: C.sub }}>{clockTime(b.time) + ' ' + SHORT[other] + (b.date !== a.date ? ' (' + b.day + ')' : '')}</span> : null}
        </span>
        <span style={{ flex: '1 1 0', minWidth: 0 }}>
          <span dir="auto" style={{ display: 'block', font: '700 16px/1.35 ' + SANS, color: off ? C.sub : C.text, textDecoration: off ? 'line-through' : 'none', overflowWrap: 'anywhere' }}>{ev.title}</span>
          <span dir="auto" style={Object.assign({ display: 'block' }, SMALL)}>{say.rtl}{sub.filter(Boolean).join(' · ')}</span>
          {buttons !== undefined && ev.description ? <span dir="auto" data-calendar="line-about" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'pre-wrap', font: '400 14px/1.45 ' + SANS, color: C.body, marginTop: 3, overflowWrap: 'anywhere' }}>{ev.description}</span> : null}
          {ev.original_event_date && ev.original_event_date !== ev.event_date && !isPostponed(ev) ? <span style={Object.assign({ display: 'block' }, SMALL)}>Moved from {dayWords(ev.original_event_date)}</span> : null}
          {off && reasonWords(ev) ? <span dir="auto" style={Object.assign({ display: 'block' }, SMALL)}>{T('Why: ')}{reasonWords(ev)}</span> : null}
          {timed && !clockSaid(ev) ? <span style={Object.assign({ display: 'block' }, SMALL)}>Read as Cairo time: nobody said the clock.</span> : null}
          <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 5 }}>
            {soon ? <Block color={TONE.amber}>{soon}</Block> : null}{clash && !off ? <Block color={TONE.red}>Clash</Block> : null}{off ? <Block color={TONE.red}>Called off</Block> : null}{isPostponed(ev) ? <Block color={TONE.amber}>Postponed</Block> : null}{ev.completed ? <Block color={TONE.green}>Done</Block> : null}{not ? <Block color={TONE.red}>Did not take place</Block> : null}
            {wasAsked(ev) && !off && !not && !ev.completed && at > now && !answerOf(ev, me) && peopleOf(ev).indexOf(me) !== -1 ? <Block color={TONE.amber} mark="line-waits">Say yes or no</Block> : null}{wasAsked(ev) && ev.created_by === me && !off && !ev.completed && at > now && peopleOf(ev).some(function (p) { return !!otherTimeOf(ev, p); }) ? <Block color={TONE.amber} mark="line-other">Another time is asked for</Block> : null}
          </span>
        </span>
        {ticket ? <span style={Object.assign({}, LBL, { flex: '0 0 auto', border: '1px dashed ' + ev._ticket_color, color: C.text, padding: '3px 7px', borderRadius: 2 })}>Ticket</span> : order ? <span data-calendar="order-side" style={Object.assign({}, LBL, { flex: '0 0 auto', border: '1px solid ' + ev._color, color: ev._color, padding: '3px 7px', borderRadius: 2 })}>{SIDE[ev._side].word}</span> : <span style={{ flex: '0 0 auto' }}><Block color={colorOf(ev)}>{KIND_WORD[ev.event_type] || 'Entry'}</Block></span>}
      </button>
      {buttons ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '0 0 12px 100px' }}>{buttons}</div> : null}
    </div>
  );
}

// ---- how long ----
// The length is what is saved; the end is shown and can be typed too, on the clock of the entry. value = minutes, 0 = nobody said it.
export function LengthPick({ value, date, time, zone: said, type, customer, disabled, onChange }) {
  var zone = cleanClock(said) || 'Africa/Cairo'; // an old entry says no clock until somebody chooses one
  var from = momentOf(date, time, zone); var to = value && isFinite(from) ? from + value * MIN : NaN; var list = LENGTHS.indexOf(value) === -1 && value ? LENGTHS.concat([value]).sort(function (a, b) { return a - b; }) : LENGTHS;
  var counts = busyMinutes({ event_type: type, event_time: time || '09:00', event_date: date, customer_id: customer }); var say = useSay();
  return say(
    <div data-calendar="length" style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ flex: '1 1 150px' }}><Label ar="المدة">How long</Label><select data-calendar="f-length_min" value={value || ''} disabled={disabled || !time} onChange={function (e) { onChange(Number(e.target.value) || 0); }} style={FIELD}>
          <option value="">Not said</option>{list.map(function (n) { return <option key={n} value={n}>{lengthWords(n)}</option>; })}</select></label>
        <label style={{ flex: '1 1 130px' }}><Label ar="لحد">Until</Label><input type="time" data-calendar="f-until" value={isFinite(to) ? onClock(to, zone || 'Africa/Cairo').time : ''} disabled={disabled || !time} onChange={function (e) { onChange(lengthBetween(time, e.target.value)); }} style={FIELD} /></label>
      </div>
      <div data-calendar="length-words" style={Object.assign({}, SMALL, { marginTop: 6 }, isFinite(to) ? { color: C.body, fontWeight: 700 } : null)}>{!time ? 'Choose the time first.' : isFinite(to) ? bothRanges(from, to, zone, date) : counts ? 'With no end it counts as ' + lengthWords(counts) + ' when the Hub looks who is free.' : ''}</div>
    </div>
  );
}

// ---- who is free ----
export function standWords(s, zone) {
  return s.state === 'free' ? 'Free' : s.state === 'busy' ? 'Busy until ' + clockTime(onClock(s.until, zone).time) : s.state === 'maybe' ? 'May be busy' : s.state === 'off' ? 'Day off' : 'Not at work';
}
var STAND_TONE = { free: TONE.green, busy: TONE.red, maybe: TONE.amber, off: C.mute, out: C.mute };
// The people of an entry at its time: who is free, who has something already, and the first time all of them are free. A warning, never a block.
// brief = only those who are not free (in the box of an entry). clock = the clock the time was typed on. onTake(ms) = somebody pressed another time.
export function AreTheyFree({ around, people, from, minutes, sure, me, nameOf, not, now, clock, onTake, brief }) {
  var say = useSay(); var [more, setMore] = useState(false); var zone = around.zone; var key = people.join() + '|' + from + '|' + minutes + '|' + sure + '|' + (not ? not.id : '') + '|' + clock;
  var got = useMemo(function () {
    if (!isFinite(from) || !minutes || !people.length) { return null; }
    var all = people.map(function (p) { return { p: p, s: standing(around, p, from, minutes, sure, not) }; }); var no = all.filter(function (x) { return x.s.state !== 'free'; });
    return { all: all, no: no, first: no.length ? firstFree(around, people, from, minutes, now, not, clock) : null };
  }, [key, around]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!got || (brief && !got.no.length && !more)) { return got && onTake ? say(<div style={{ marginTop: 12 }}><MiniBtn mark="free-more" onClick={function () { setMore(true); }}>See free hours · الأوقات الفاضية</MiniBtn></div>) : null; }
  var show = brief ? got.no : got.all; var day = onClock(from, zone).date;
  return say(
    <div data-calendar="free" style={{ marginTop: 14 }}>
      {show.length ? <Label ar="فاضيين؟">Are they free?</Label> : null}
      {show.map(function (x) {
        return (
          <div key={x.p} data-calendar="stands" data-state={x.s.state} style={{ borderTop: '1px solid ' + C.line, padding: '9px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}><span style={{ font: '700 15px/1.35 ' + SANS, color: C.text }}>{x.p === me ? 'You' : nameOf(x.p)}</span><Block color={STAND_TONE[x.s.state]}>{standWords(x.s, zone)}</Block></div>
            {x.s.with.map(function (w) { return <div key={w.ev.id} dir="auto" style={SMALL}>{say.text(w.sure ? rangeWords(w.from, w.to, zone) + ' ' + clockName(zone) : 'from ' + clockTime(onClock(w.from, zone).time) + ' ' + clockName(zone) + ', no end was given')}: {w.ev.title}</div>; })}
            {x.s.state === 'off' ? <div style={SMALL}>{(x.s.day.weekly ? 'The free day of that week: ' : '') + daysWords(x.s.day.first_day, x.s.day.last_day)}</div> : null}
            {x.s.state === 'out' ? <div style={SMALL}>{x.s.free ? 'Sunday is the free day.' : 'Working hours: ' + hoursWords(x.s.hours)}</div> : null}
          </div>
        );
      })}
      {got.no.length && onTake ? (got.first ? (
        <div data-calendar="first-free" style={{ border: '1px solid ' + C.green, background: C.panel, borderRadius: 2, padding: 12, marginTop: 8 }}>
          <div style={SMALL}>First time {people.length === 1 ? (people[0] === me ? 'you are' : nameOf(people[0]) + ' is') : 'everybody is'} free</div>
          <div style={{ font: '700 16px/1.45 ' + SANS, color: C.text, margin: '2px 0 10px' }}>{onClock(got.first, zone).date !== day ? dayWords(onClock(got.first, zone).date) + ' · ' : ''}{fromWords(got.first, zone)}</div>
          <div style={{ display: 'flex' }}><Btn mark="take-first" green flex="1 1 100%" onClick={function () { onTake(got.first); }} ar="خد الميعاد ده">Take this time</Btn></div>
        </div>) : <div style={SMALL}>There is no time in the next three weeks when all of them are free.</div>) : null}
      {onTake ? <div style={{ marginTop: 10 }}><MiniBtn mark="free-more" onClick={function () { setMore(!more); }}>{more ? 'Close the free hours' : 'All free hours of ' + dayWords(day)}</MiniBtn></div> : null}
      {more && onTake ? <FreeHours around={around} people={people} date={day} minutes={minutes} now={now} not={not} onTake={onTake} /> : null}
    </div>
  );
}
// the free hours of one day, on both clocks, with the times to press
export function FreeHours({ around, people, date, minutes, now, not, onTake }) {
  var list = useMemo(function () { return freeOnDay(around, people, date, minutes, now, not); }, [around, people.join(), date, minutes, Math.floor(now / 900000), not && not.id]); // eslint-disable-line react-hooks/exhaustive-deps
  var zone = around.zone; var say = useSay();
  return say(
    <div data-calendar="free-hours" style={{ marginTop: 10 }}>
      {!list.length ? <div style={TEXT}>Nobody is free together for {lengthWords(minutes) || minutes + ' minutes'} on {dayWords(date)}.</div> : list.map(function (r) {
        return (
          <div key={r[0]} data-calendar="free-piece" style={{ borderTop: '1px solid ' + C.line, padding: '10px 0' }}>
            <div style={{ font: '700 14.5px/1.45 ' + SANS, color: C.text }}>{bothRanges(r[0], r[1], zone)}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginTop: 8 }}>{startsIn(r, minutes).map(function (t) { return <button key={t} type="button" data-calendar="free-start" aria-label={'Take ' + fromWords(t, zone)} onClick={function () { onTake(t); }} style={{ minHeight: 40, padding: '6px 11px', borderRadius: 2, border: '1px solid ' + C.green, background: '#000000', color: C.green, font: '700 14px ' + SANS, cursor: 'pointer' }}>{clockTime(onClock(t, zone).time)}</button>; })}</div>
          </div>
        );
      })}
    </div>
  );
}

// the names to press, for the people of an entry, the free hours and the days off
export function PeoplePick({ users, value, me, onChange, all, disabled, mark }) {
  var say = useSay(); var ids = (users || []).map(function (u) { return u.id; }); var full = ids.length > 0 && ids.every(function (p) { return value.indexOf(p) !== -1; });
  var one = function (key, on, label, press) { return <button key={key} type="button" data-calendar={mark || 'person'} aria-pressed={on} disabled={!!disabled} onClick={press} style={{ minHeight: 40, padding: '6px 11px', borderRadius: 2, cursor: 'pointer', font: '700 14px/1.2 ' + SANS, background: on ? C.gold : '#000000', color: on ? '#000000' : C.body, border: '1px solid ' + (on ? C.gold : C.line2) }}>{label}</button>; };
  return say(
    <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
      {all ? one('all', full, 'Everybody', function () { onChange(full ? [me] : ids); }) : null}
      {(users || []).map(function (u) { var on = value.indexOf(u.id) !== -1; return one(u.id, on, (on ? '✓ ' : '') + (u.id === me ? 'You' : u.name), function () { onChange(on ? value.filter(function (p) { return p !== u.id; }) : value.concat([u.id])); }); })}
    </div>
  );
}
export function Ar({ children }) { return <span dir="rtl" lang="ar" style={{ font: '600 13px ' + AR }}>{children}</span>; }
