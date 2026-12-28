'use client';
// v55.83-ALQ — my calendar on Home (Max 28 Dec 2026, step 1): what is mine today, by the real time, on both clocks. One press opens that entry
// alone (MeetingBox.jsx). Before, Home showed everybody's entries that were given to nobody, called-off ones too, in the order of the typed
// hour, and a press opened the whole calendar.
// The question "Which clock is this time on?" stands here too, for the entries this person made. When the person who made it does not work
// here any more, or nobody answered until 4 January 2027, the owner is asked.
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, AR, TONE, Block, Btn } from './chat-look';
import { ClockAsk } from './MeetingClock';
import { supabase, dbUpdate } from '../lib/supabase';
import { isActiveUser } from '../lib/active-users';
import { addDays } from '../lib/recurrence';
import { isNotHeld, isOn, isPostponed, KIND_WORD, notThere } from '../lib/calendar-rules';
import CalendarAsks, { asksCount, calendarAsks } from './CalendarAsks'; // v55.83-ALU: Yes or No, another time, and did it take place
import { RESULTS_BACK } from '../lib/calendar-results';
import { bothTimes, clocksToSay, dayWords, hereClock, onClock, startOf, whenWords } from '../lib/meeting-clock';

export var OWNER_FROM = '2027-01-04'; // the people who made the entries had a week to answer
var COLS = 'id, title, event_date, event_time, time_zone, all_day, event_type, series_id, recurring, assigned_to, created_by, attendees, declined_by, status, event_status, cancelled_at, completed';
// v55.83-ALU: the answers too, and how long it takes; without the script of either the reading goes on with what is there
var MORE = ', accepted_by, other_times, not_held_reason, decline_reasons, customer_id, recurrence_interval'; var READS = [COLS + MORE + ', length_min', COLS + MORE, COLS];

// The day an entry falls on for the person who looks: 11 PM in New York is already tomorrow in Cairo.
export function dayHere(ev, zone) { var at = startOf(ev); return isFinite(at) && bothTimes(ev) ? onClock(at, zone).date : ev.event_date; }
// → { today: [...], next: the first one after today or null, asks: [entries whose clock nobody said] }
export function homeCalendar(rows, me, role, users, nowMs, zone) {
  var today = onClock(nowMs, zone).date; var at = function (e) { var x = startOf(e); return isFinite(x) ? x : 0; };
  var mine = (rows || []).filter(function (e) { return isOn(e, me); }).sort(function (a, b) { return dayHere(a, zone) < dayHere(b, zone) ? -1 : dayHere(a, zone) > dayHere(b, zone) ? 1 : (bothTimes(a) ? 1 : 0) - (bothTimes(b) ? 1 : 0) || at(a) - at(b); });
  var asks = clocksToSay(rows, me, today);
  if (role === 'super_admin') {
    var here = function (id) { return (users || []).some(function (u) { return u && u.id === id && isActiveUser(u); }); }; var seen = {}; asks.forEach(function (e) { seen[e.id] = true; });
    // clocksToSay with the maker's own id: the same rules, asked of the owner in place of somebody who is not here, or after the week
    var makers = []; (rows || []).forEach(function (e) { var p = e.created_by || e.assigned_to; if (p && p !== me && makers.indexOf(p) === -1 && (!here(p) || today >= OWNER_FROM)) { makers.push(p); } });
    makers.forEach(function (p) { clocksToSay(rows, p, today).forEach(function (e) { if (!seen[e.id]) { seen[e.id] = true; asks.push(e); } }); });
  }
  return { today: mine.filter(function (e) { return dayHere(e, zone) === today; }), next: mine.filter(function (e) { return dayHere(e, zone) > today && !e.completed; })[0] || null, asks: asks };
}
function stateOf(ev, nowMs) {
  if (ev.completed) { return ['Done', TONE.green]; } if (isNotHeld(ev)) { return ['Did not take place', TONE.red]; } if (isPostponed(ev)) { return ['Postponed', TONE.amber]; } var at = startOf(ev); if (!isFinite(at) || !bothTimes(ev)) { return null; }
  var left = Math.round((at - nowMs) / 60000);
  return left > 60 ? null : left >= 1 ? ['In ' + left + (left === 1 ? ' minute' : ' minutes'), TONE.amber] : left > -60 ? ['Now', TONE.amber] : null;
}

// n = changes when an entry may have been changed somewhere else: read again
// posts = the team reminders (Post Reminder) as the Hub page holds them; the person's own list (My reminders) is read here
export function notesOfToday(posts, own, me, today) {
  var out = (posts || []).filter(function (r) { return r && !r.completed && (!r.target_users || r.target_users === 'all' || String(r.target_users).indexOf(me) !== -1) && (r.reminder_date || String(r.created_at || '').substring(0, 10)) === today; })
    .map(function (r) { return { id: r.id, text: r.message || r.title || '', by: r.created_by, own: false, urgent: r.priority === 'urgent' }; });
  (own || []).forEach(function (r) { if (r && !r.completed && r.due_date && String(r.due_date).substring(0, 10) <= today) { out.push({ id: r.id, text: r.text || '', own: true, late: String(r.due_date).substring(0, 10) < today }); } });
  return out.filter(function (x) { return x.text; });
}
export default function HomeCalendar({ me, role, users, posts, onOpen, onMove, onCalendar, onSaid, n }) {
  var level = useRef(0); // which of the readings the database knows
  var [own, setOwn] = useState([]); var [wrong, setWrong] = useState('');
  var [rows, setRows] = useState(null); var [now, setNow] = useState(function () { return Date.now(); }); var [all, setAll] = useState(false); var who = useRef(me); who.current = me;
  var read = function () {
    if (!me) { return; } var d = onClock(Date.now(), 'America/New_York').date;
    var get = function () {
      return supabase.from('calendar_events').select(READS[level.current]).gte('event_date', addDays(d, READS[level.current] === COLS ? -1 : -RESULTS_BACK - 1)).lte('event_date', addDays(d, 31)).is('cancelled_at', null).order('event_date').order('id').limit(1000)
        .then(function (r) { if (r && r.error && notThere(r.error) && level.current < READS.length - 1) { level.current++; return get(); } if (who.current === me && r && !r.error) { setRows(r.data || []); setNow(Date.now()); } }, function () { /* Home stays as it is; the next reading comes in five minutes */ });
    };
    get();
    supabase.from('reminders').select('id, text, due_date, completed').eq('user_id', me).eq('completed', false).order('due_date').limit(50)
      .then(function (r) { if (who.current === me && r && !r.error) { setOwn(r.data || []); } }, function () { /* the same */ });
  };
  useEffect(read, [me, n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () {
    var a = setInterval(function () { setNow(Date.now()); }, 30000); var b = setInterval(function () { if (typeof document === 'undefined' || !document.hidden) { read(); } }, 300000);
    return function () { clearInterval(a); clearInterval(b); };
  }, [me]); // eslint-disable-line react-hooks/exhaustive-deps
  var ownDone = function (id) { // done, never deleted
    setWrong(''); Promise.resolve(dbUpdate('reminders', id, { completed: true }, me)).then(function () { setOwn(function (o) { return o.filter(function (r) { return r.id !== id; }); }); }, function () { setWrong('It was not saved. Press it again.'); });
  };
  if (!rows) { return null; }
  var near = addDays(onClock(now, 'America/New_York').date, -1); var h = homeCalendar(rows.filter(function (e) { return e.event_date >= near; }), me, role, users, now, hereClock()); var mine = calendarAsks(rows, me, now); var notes = notesOfToday(posts, own, me, onClock(now, hereClock()).date); if (!h.today.length && !h.next && !h.asks.length && !notes.length && !asksCount(mine)) { return null; }
  var nameOf = function (id) { var u = (users || []).filter(function (x) { return x && x.id === id; })[0]; return u ? u.name : 'somebody who is not here any more'; };
  var list = h.today.length ? h.today : h.next ? [h.next] : []; var asks = all ? h.asks : h.asks.slice(0, 2);
  return (
    <section data-home-calendar="on" aria-label="My calendar" style={{ background: C.panel, border: '1px solid ' + C.line, fontFamily: SANS, color: C.text }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 12px', borderBottom: '1px solid ' + C.line }}>
        <h2 style={{ margin: 0, font: '700 14px/1.3 ' + SANS, letterSpacing: '.12em', textTransform: 'uppercase', color: C.text }}>My calendar <span dir="rtl" lang="ar" style={{ font: '600 14px ' + AR, letterSpacing: 0, color: C.sub }}>مواعيدي</span></h2>
        {onCalendar ? <button type="button" data-home-calendar="all" onClick={onCalendar} style={{ background: 'transparent', border: 0, color: C.gold, font: '700 14px/1.3 ' + SANS, minHeight: 40, padding: '6px 4px', cursor: 'pointer' }}>Whole calendar</button> : null}
      </div>
      <CalendarAsks asks={mine} me={me} nameOf={nameOf} onOpen={function (e) { onOpen(e.id); }} onMove={onMove} onDone={function (r, words) { if (onSaid) { onSaid(words, r); } read(); }} />
      {asks.map(function (e) {
        return <div key={e.id} data-home-calendar="clock" style={{ padding: 12, borderBottom: '1px solid ' + C.line }}>
          <div dir="auto" style={{ font: '700 15px/1.4 ' + SANS, color: C.text, marginBottom: 6, overflowWrap: 'anywhere' }}>{e.title}<span style={{ display: 'block', font: '400 13.5px/1.45 ' + SANS, color: C.sub }}>{whenWords(e) + (e.series_id ? ', it repeats' : '') + ((e.created_by || e.assigned_to) !== me ? '. Made by ' + nameOf(e.created_by || e.assigned_to) : '')}</span></div>
          <ClockAsk event={e} me={me} role={role} dark onSaid={read} /></div>;
      })}
      {h.asks.length > asks.length ? <div style={{ padding: '8px 12px', borderBottom: '1px solid ' + C.line }}><Btn mark="home-clocks" onClick={function () { setAll(true); }}>{h.asks.length - asks.length} more to answer</Btn></div> : null}
      {notes.map(function (r) {
        return (
          <div key={r.id} data-home-calendar="note" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 12px', borderBottom: '1px solid ' + C.line }}>
            <span style={{ flex: '1 1 auto', minWidth: 0 }}>
              <span dir="auto" style={{ display: 'block', font: '700 15px/1.4 ' + SANS, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.text}</span>
              <span style={{ display: 'block', font: '400 13.5px/1.45 ' + SANS, color: C.body, marginTop: 2 }}>{r.own ? 'Reminder from your own list' + (r.late ? ', from an earlier day' : '') : 'Reminder to the team, from ' + nameOf(r.by)}</span>
              {r.urgent ? <span style={{ display: 'block', marginTop: 6 }}><Block color={TONE.amber}>Urgent</Block></span> : null}</span>
            {r.own ? <Btn mark="home-note-done" onClick={function () { ownDone(r.id); }}>Done</Btn> : null}
          </div>
        );
      })}
      {wrong ? <div role="alert" style={{ padding: '10px 12px', borderBottom: '1px solid ' + C.line, font: '700 14px/1.4 ' + SANS, color: C.amber }}>{wrong}</div> : null}
      {!h.today.length && h.next ? <div style={{ padding: '10px 12px 0', font: '400 14px/1.45 ' + SANS, color: C.sub }}>Nothing today. The next one:</div> : null}
      {list.map(function (e) {
        var s = stateOf(e, now);
        return (
          <button key={e.id} type="button" data-home-calendar="entry" onClick={function () { onOpen(e.id); }} style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', boxSizing: 'border-box', textAlign: 'left', padding: '11px 12px', background: 'transparent', border: 0, borderBottom: '1px solid ' + C.line, color: C.text, cursor: 'pointer' }}>
            <span style={{ flex: '1 1 auto', minWidth: 0 }}>
              <span dir="auto" style={{ display: 'block', font: '700 15px/1.35 ' + SANS, color: e.completed ? C.sub : C.text, overflowWrap: 'anywhere' }}>{e.title}</span>
              <span style={{ display: 'block', font: '400 13.5px/1.45 ' + SANS, color: C.body, marginTop: 2 }}>{(h.today.length ? '' : dayWords(dayHere(e, hereClock())) + ' · ') + (bothTimes(e) || 'All day') + ' · ' + (KIND_WORD[e.event_type] || 'Entry')}</span>
              {s ? <span style={{ display: 'block', marginTop: 6 }}><Block color={s[1]}>{s[0]}</Block></span> : null}</span>
            <span aria-hidden="true" style={{ font: '700 14px/1 ' + SANS, color: C.gold }}>Open</span>
          </button>
        );
      })}
    </section>
  );
}
