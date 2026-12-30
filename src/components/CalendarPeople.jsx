'use client';
// v55.83-ALT — two boxes of the calendar about people (Max 28 Dec 2026, step 2): who is free on a day, and the hours and days off.
// v55.83-AMN — the working hours stand on the calendar for everybody to read (HoursCard) and in the box; only a super admin changes them (Max 29 Dec 2026).
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { C, SANS, Btn, MiniBtn, Wrong, Label, FIELD, useSeen } from './chat-look';
import { ClockPick } from './MeetingClock';
import { Card, FreeHours, PeoplePick, SMALL, TEXT } from './CalendarBits';
import { LENGTHS, busyWith, daysWords, entriesOnDays, hoursFor, hoursList, hoursWords, lengthWords, markedFree, offOn, rangeWords, shownHours } from '../lib/calendar-time';
import { clockName, clockTime, dayWords, momentOf, onClock } from '../lib/meeting-clock';
import { saveHours } from '../lib/calendar-change';
import { askForDays, whoDecides, whoWords } from '../lib/days-off-ask';
import { addDays } from '../lib/recurrence';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

export function Sheet({ mark, title, ar, onClose, children }) {
  var seen = useSeen(); var say = useSay(); var [mounted, setMounted] = useState(false);
  useEffect(function () { setMounted(true); var esc = function (e) { if (e.key === 'Escape') { onClose(); } }; window.addEventListener('keydown', esc); return function () { window.removeEventListener('keydown', esc); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  var box = (
    <div onClick={function (e) { if (e.target === e.currentTarget) { onClose(); } }} style={Object.assign({ position: 'fixed', zIndex: 970, background: 'rgba(0,0,0,0.78)', display: 'flex', padding: 12, boxSizing: 'border-box', overflow: 'auto' }, seen)}>
      <div data-calendar={mark} role="dialog" aria-modal="true" aria-label={title} style={{ margin: 'auto', width: '100%', maxWidth: 620, background: C.panel, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, fontFamily: SANS }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}><span style={{ font: '700 18px/1.3 ' + SANS }}>{title} <span dir="rtl" lang="ar" style={{ fontSize: 14 }}>{ar}</span></span><MiniBtn mark={mark + '-close'} onClick={onClose}>Close ✕</MiniBtn></div>
        <div style={{ padding: 14 }}>{children}</div>
      </div>
    </div>
  );
  return mounted && typeof document !== 'undefined' && document.body ? createPortal(say(box), document.body) : null;
}

// onTake({ date, time, clock, people, length }) = somebody pressed a free time: it becomes a new entry
export function WhoIsFree({ around, users, me, today, start, now, ready, onTake, onClose }) {
  var [who, setWho] = useState((start && start.people) || [me]); var [date, setDate] = useState((start && start.date) || today); var [long, setLong] = useState(60); var zone = around.zone; var say = useSay();
  var nameOf = function (p) { var u = (users || []).filter(function (x) { return x.id === p; })[0]; return p === me ? 'You' : u ? u.name : 'Somebody'; };
  var a = momentOf(date, '00:00', zone); var b = momentOf(addDays(date, 1), '00:00', zone);
  return say(
    <Sheet mark="who-is-free" title="Who is free" ar="مين فاضي" onClose={onClose}>
      <Label ar="مين" note="press the names">People</Label><PeoplePick users={users} value={who} me={me} all onChange={setWho} mark="free-person" />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 14 }}>
        <MiniBtn mark="free-before" disabled={date <= today} onClick={function () { setDate(addDays(date, -1)); }}>←</MiniBtn>
        <label style={{ flex: '1 1 150px' }}><Label ar="اليوم">Day</Label><input type="date" min={today} data-calendar="free-date" value={date} onChange={function (e) { if (e.target.value) { setDate(e.target.value); } }} style={FIELD} /></label>
        <MiniBtn mark="free-after" onClick={function () { setDate(addDays(date, 1)); }}>→</MiniBtn>
        <label style={{ flex: '1 1 130px' }}><Label ar="المدة">For how long</Label><select data-calendar="free-long" value={long} onChange={function (e) { setLong(Number(e.target.value)); }} style={FIELD}>{LENGTHS.map(function (n) { return <option key={n} value={n}>{lengthWords(n)}</option>; })}</select></label></div>
      {!who.length ? <div style={Object.assign({}, TEXT, { marginTop: 14 })}>Choose who should be free.</div> : (
        <div style={{ marginTop: 18 }}>
          <Label ar="الأوقات الفاضية">When {who.length === 1 ? (who[0] === me ? 'you are' : nameOf(who[0]) + ' is') : 'all ' + who.length + ' are'} free on {dayWords(date)}</Label>
          <FreeHours around={around} people={who} date={date} minutes={long} now={now} onTake={function (ms) { var w = onClock(ms, zone); onTake(Object.assign({ date: w.date, time: w.time, clock: zone, people: who }, ready ? { length: long } : {})); }} />
          <div style={{ marginTop: 18 }}><Label ar="مشغولين">What each one has that day</Label>
            {who.map(function (p) {
              var list = busyWith(around.list, p, a, b, null); var h = hoursFor(around.hours, p); var off = offOn(around.off, p, date) ? 'Day off' : markedFree(around.free, p, date) === date ? 'The free day of that week' : '';
              return <div key={p} data-calendar="has" style={{ borderTop: '1px solid ' + C.line, padding: '9px 0' }}><div style={{ font: '700 15px/1.4 ' + SANS, color: C.text }}>{nameOf(p)}{h ? <span style={{ font: '400 13.5px ' + SANS, color: C.sub }}> · works {hoursWords(h)}</span> : null}</div>
                {off ? <div style={SMALL}>{off}</div> : null}{list.map(function (x) { return <div key={x.ev.id} dir="auto" style={SMALL}>{say.rtl}{say.text((x.sure ? rangeWords(x.from, x.to, zone) : clockTime(onClock(x.from, zone).time)) + ' ' + clockName(zone) + (x.sure ? '' : ', no end was given'))}: {x.ev.title}</div>; })}{!off && !list.length ? <div style={SMALL}>Nothing in the calendar</div> : null}</div>;
            })}</div>
        </div>
      )}
    </Sheet>
  );
}

// Everybody's working hours, one line each, on both clocks. onPick(id) = a super admin pressed a line to change it; without it the lines are only read.
export function HoursList({ around, users, me, today, chosen, onPick }) {
  var say = useSay(); var cols = { display: 'grid', gridTemplateColumns: 'minmax(0, 1.05fr) minmax(0, 1fr) minmax(0, 1fr)', gap: 8, width: '100%', boxSizing: 'border-box', alignItems: 'center' };
  var list = hoursList(around.hours, users, me, today); var time = { font: '400 13.5px/1.4 ' + SANS, color: C.text };
  return say(
    <div data-calendar="hours-list">
      <div style={Object.assign({}, cols, { font: '700 12.5px/1.4 ' + SANS, color: C.sub, padding: '0 6px 6px' })}><span>Name</span><span>Cairo</span><span>New York</span></div>
      {list.map(function (x) {
        var kids = [<span key="n" dir="auto" style={{ font: '700 14px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere', textDecoration: onPick ? 'underline' : 'none' }}>{x.id === me ? say.text('You') : x.name}</span>, <span key="c" style={time}>{x.cairo}</span>, <span key="y" style={time}>{x.newYork}</span>];
        var look = Object.assign({}, cols, { padding: '9px 6px', minHeight: 44, borderTop: '1px solid ' + C.line, background: chosen === x.id ? C.goldDark : 'transparent', textAlign: 'left' });
        return onPick ? <button key={x.id} type="button" data-calendar="hours-line" aria-pressed={chosen === undefined ? undefined : chosen === x.id} onClick={function () { onPick(x.id); }} style={Object.assign({}, look, { borderLeft: 0, borderRight: 0, borderBottom: 0, borderRadius: 0, margin: 0, cursor: 'pointer' })}>{kids}</button>
          : <div key={x.id} data-calendar="hours-line" style={look}>{kids}</div>;
      })}
      {!list.length ? <div style={SMALL}>Nobody is in the list yet.</div> : null}
    </div>
  );
}
// on the calendar itself, in every view
export function HoursCard({ around, users, me, role, today, onPick }) {
  var say = useSay(); var top = role === 'super_admin';
  return say(<Card title="Working hours" ar="مواعيد الشغل" mark="hours-card"><HoursList around={around} users={users} me={me} today={today} onPick={top ? onPick : null} /><div style={Object.assign({}, SMALL, { marginTop: 8 })}>{top ? 'Press a name to change the hours. Only a super admin can.' : 'Only a super admin can change them.'}</div></Card>);
}

// around.hours / off / free = what was read; events = all of the calendar; start = whose hours to open; onSaved(words) = something changed: read it again.
// Days off are the marks of Attendance: a super admin sets them, everybody else asks for them (days-off-ask.js), and everybody sees them.
export function HoursBox({ around, users, me, role, start, today, zone, now, events, onSaved, onClose }) {
  var say = useSay(); var top = role === 'super_admin'; var [person, setPerson] = useState(function () { var l = hoursList(around.hours, users, me, today); return start || (l[0] && l[0].id) || me; }); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var [asked, setAsked] = useState('');
  // the form starts with the hours that count now: the saved ones, else those of the team
  var userOf = function (p) { return (users || []).filter(function (x) { return x.id === p; })[0]; }; var old = hoursFor(around.hours, person); var formOf = function (p) { var h = shownHours(around.hours, userOf(p)); return h ? { from: String(h.from_time).substring(0, 5), to: String(h.to_time).substring(0, 5), clock: h.time_zone } : { from: '', to: '', clock: zone }; };
  var kept = formOf(person); var [f, setF] = useState(kept); useEffect(function () { setF(formOf(person)); setWrong(''); }, [person, kept.from, kept.to, kept.clock]); // eslint-disable-line react-hooks/exhaustive-deps
  var asItIs = f.from === kept.from && f.to === kept.to && f.clock === kept.clock; var isTop = (userOf(person) || {}).role === 'super_admin';
  var none = { from: '', to: '', people: [me] }; var [off, setOff] = useState(none); var ask = !top && whoDecides(users, me); var last = off.to || off.from;
  var nameOf = function (p) { var u = userOf(p); return u ? u.name : 'Somebody'; };
  var send = function (b, said, after) { if (busy) { return; } setBusy(true); setWrong(''); setAsked(''); saveHours(b).then(function (r) { setBusy(false); if (!r.ok) { setWrong(r.error || 'It could not be saved. Please try again.'); return; } if (after) { after(); } onSaved(r.same ? 'Nothing to change: it is so already.' : said + (r.told ? ' ' + (r.told === 1 ? '1 person is' : r.told + ' people are') + ' told.' : '')); }); };
  var request = function () {
    if (busy) { return; } setBusy(true); setWrong(''); setAsked('');
    askForDays(users, me, off.from, last).then(function (r) {
      setBusy(false); if (!r.ok) { setWrong(r.error); return; } setOff(none); var name = 'Your request' + (r.number ? ' ' + r.number : '');
      setAsked((r.same ? 'You asked for these days already: ' + (r.number || 'your request') + ' is waiting.' : r.told ? name + ' went to ' + whoWords(ask) + '.' : name + ' is saved, but the message to ' + whoWords(ask) + ' did not go out. Please tell them.') + ' It is a day off when it stands in the list above.');
    });
  };
  var set = function (k, v) { setWrong(''); setF(function (o) { var n = Object.assign({}, o); n[k] = v; return n; }); }; var days = function (n) { setAsked(''); setOff(Object.assign({}, off, n)); };
  var list = useMemo(function () { return (around.off || []).filter(function (o) { return o.last_day >= today; }); }, [around.off, today]);
  // what they are on in these days: a day off takes nobody off a meeting by itself
  var on = useMemo(function () { return off.from ? entriesOnDays(events, top ? off.people : [me], off.from, last, around, now) : []; }, [events, off, around, top, me, Math.floor(now / 60000)]); // eslint-disable-line react-hooks/exhaustive-deps
  var self = !top || (off.people.length === 1 && off.people[0] === me); var gap = { marginTop: 14 };
  return say(
    <Sheet mark="hours" title="Hours and days off" ar="مواعيد الشغل والأجازات" onClose={onClose}>
      <Wrong mark="hours-wrong">{wrong}</Wrong>
      <Label ar="مواعيد الشغل">Working hours</Label><HoursList around={around} users={users} me={me} today={today} chosen={top ? person : undefined} onPick={top ? setPerson : null} />
      <div data-calendar="hours-free" style={Object.assign({}, SMALL, { marginTop: 10 })}>The free day of the week comes from Attendance. If none is marked there, it is Sunday.</div>
      {!top ? <div data-calendar="hours-who" style={Object.assign({}, SMALL, { marginTop: 4 })}>Only a super admin can change them.</div> : <div data-calendar="hours-form" style={{ marginTop: 20, borderTop: '1px solid ' + C.line, paddingTop: 16 }}>
      <label style={{ display: 'block' }}><Label ar="مين">Change the hours of</Label><select data-calendar="hours-person" value={person} disabled={busy} onChange={function (e) { setPerson(e.target.value); }} style={FIELD}>{(users || []).map(function (u) { return <option key={u.id} value={u.id}>{u.id === me ? 'You' : u.name}</option>; })}</select></label>
      <div style={Object.assign({ display: 'flex', gap: 8, flexWrap: 'wrap' }, gap)}>
        <label style={{ flex: '1 1 130px' }}><Label ar="من">From</Label><input type="time" data-calendar="hours-from" value={f.from} disabled={busy} onChange={function (e) { set('from', e.target.value); }} style={FIELD} /></label>
        <label style={{ flex: '1 1 130px' }}><Label ar="لحد">To</Label><input type="time" data-calendar="hours-to" value={f.to} disabled={busy} onChange={function (e) { set('to', e.target.value); }} style={FIELD} /></label></div>
      <ClockPick dark value={f.clock} date={today} time={f.from} onChange={function (z) { set('clock', z); }} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}><Btn mark="hours-save" gold flex="1 1 170px" disabled={busy || asItIs || !f.from || !f.to} onClick={function () { send({ action: 'hours', person: person, from: f.from, to: f.to, clock: f.clock }, 'The working hours are saved.'); }} ar="احفظ">{busy ? 'Saving…' : 'Save the hours'}</Btn>
        {old ? <Btn mark="hours-clear" flex="1 1 150px" disabled={busy} onClick={function () { send({ action: 'hours', person: person, clear: true }, isTop ? 'The working hours are taken out.' : 'The hours of the team count again.'); }} ar={isTop ? 'شيلها' : 'رجّع مواعيد الفريق'}>{isTop ? 'Take them out' : 'Back to the hours of the team'}</Btn> : null}</div>
      <div style={Object.assign({}, SMALL, { marginTop: 8 })}>Whoever it is about is told. Hours you save here also count in “Who is free”.</div></div>}

      <div style={{ marginTop: 24, borderTop: '1px solid ' + C.line, paddingTop: 16 }}><Label ar="الأجازات">Days off</Label>
        {!list.length ? <div style={SMALL}>No days off to come.</div> : list.map(function (o) { return <div key={o.id} data-calendar="off-line" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderBottom: '1px solid ' + C.line, padding: '8px 0' }}><span dir="auto" style={Object.assign({}, TEXT, { flex: '1 1 0', minWidth: 0 })}><b style={{ color: C.text }}>{o.person_id === me ? say.text('You') : nameOf(o.person_id)}</b><br />{say.text(daysWords(o.first_day, o.last_day))}</span>{top ? <MiniBtn mark="off-back" disabled={busy} onClick={function () { send({ action: 'back', person: o.person_id, from: o.first_day < today ? today : o.first_day, to: o.last_day }, o.first_day < today ? 'These are workdays again, from today on.' : 'These are workdays again.'); }}>Take back</MiniBtn> : null}</div>; })}
        <div style={Object.assign({ display: 'flex', gap: 8, flexWrap: 'wrap' }, gap)}>
          <label style={{ flex: '1 1 150px' }}><Label ar="من">First day</Label><input type="date" data-calendar="off-from" min={top ? undefined : today} value={off.from} disabled={busy} onChange={function (e) { days({ from: e.target.value, to: off.to && off.to < e.target.value ? '' : off.to }); }} style={FIELD} /></label>
          <label style={{ flex: '1 1 150px' }}><Label ar="لحد" note="empty: one day">Last day</Label><input type="date" min={off.from} data-calendar="off-to" value={off.to} disabled={busy} onChange={function (e) { days({ to: e.target.value }); }} style={FIELD} /></label></div>
        {top ? <div style={gap}><Label ar="لمين">For whom</Label><PeoplePick users={users} value={off.people} me={me} all disabled={busy} mark="off-person" onChange={function (l) { days({ people: l }); }} /></div> : null}
        {on.length ? <div data-calendar="off-has" style={{ border: '1px solid ' + C.amber, background: '#1a1200', borderRadius: 2, padding: 10, marginTop: 12, font: '600 14px/1.5 ' + SANS, color: C.text }}>
          <div>{self ? 'You are on ' : 'They are on '}{on.length === 1 ? 'one entry' : on.length + ' entries'} in these days:</div>
          {on.slice(0, 6).map(function (x) { return <div key={x.ev.id} style={{ font: '400 14px/1.5 ' + SANS, color: C.body, overflowWrap: 'anywhere' }}>{self ? '' : x.people.map(function (p) { return p === me ? 'You' : nameOf(p); }).join(', ') + ': '}<bdi>{x.ev.title}</bdi> ({dayWords(x.day)})</div>; })}{on.length > 6 ? <div style={{ font: '400 14px/1.5 ' + SANS, color: C.body }}>and {on.length - 6} more</div> : null}
          <div style={{ marginTop: 4 }}>{top ? 'Nothing is moved by itself. Whoever made ' + (on.length === 1 ? 'it' : 'one of them') + ' is told.' : 'Nothing is moved by itself.'}</div></div> : null}
        <div style={Object.assign({ display: 'flex' }, gap)}>{top ? <Btn mark="off-save" gold flex="1 1 100%" disabled={busy || !off.from || !off.people.length} onClick={function () { send({ action: 'off', people: off.people, from: off.from, to: last }, 'The days off are saved.', function () { setOff(none); }); }} ar="احفظ الأجازة">{busy ? 'Saving…' : 'Save the days off'}</Btn>
          : <Btn mark="off-ask" gold flex="1 1 100%" disabled={busy || !off.from || !ask.length} onClick={request} ar="اطلب الأجازة">{busy ? 'Sending…' : 'Ask for these days off'}</Btn>}</div>
        {top ? <div style={Object.assign({}, SMALL, { marginTop: 8 })}>Everybody sees them here. They are the vacation of Attendance, so nobody loses points for these days.</div>
          : <div data-calendar="off-who" style={asked ? { border: '1px solid ' + C.green, background: C.panel, borderRadius: 2, padding: 10, marginTop: 10, font: '600 14px/1.5 ' + SANS, color: C.text } : Object.assign({}, SMALL, { marginTop: 8 })}>{asked || (ask.length ? 'Your request goes to ' + whoWords(ask) + '.' : 'The Hub does not know who decides about it. Please tell your manager.')}</div>}</div>
    </Sheet>
  );
}
