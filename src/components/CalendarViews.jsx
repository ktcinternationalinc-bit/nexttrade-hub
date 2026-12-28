'use client';
// v55.83-ALT — the calendar as a week, a day, a month and a list of what comes (Max 28 Dec 2026, step 2). Every time stands on both clocks,
// and every entry stands on the day it falls on for the person who looks (11 PM in New York is already tomorrow in Cairo).
import React, { useEffect, useMemo, useRef } from 'react';
import { C, SANS, LBL, Label, MiniBtn } from './chat-look';
import { Card, EventLine, SMALL, TEXT, colorOf, inWords, outlineOf, whoWords, KIND_COLOR } from './CalendarBits';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left
import { SIDE } from '../lib/calendar-mine';
import { Block, TONE } from './chat-look';
import { KIND_WORD, isCalledOff, isPostponed } from '../lib/calendar-rules';
import { MIN, bothOffices, busyMinutes, dayHere, fromWords, lengthOf, sideBySide } from '../lib/calendar-time';
import { CAIRO, NEW_YORK, bothTimes, clockTime, dayWords, hasTime, momentOf, onClock, startOf, whenWords } from '../lib/meeting-clock';
import { addDays } from '../lib/recurrence';

export var DAY3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; var MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
function utc(date) { return new Date(date + 'T12:00:00Z'); }
function words(date, o) { return new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: 'UTC' }, o)).format(utc(date)); }
export function weekOf(date) { var s = addDays(date, -utc(date).getUTCDay()); return [0, 1, 2, 3, 4, 5, 6].map(function (k) { return addDays(s, k); }); }
export function weekTitle(date) { var w = weekOf(date); return words(w[0], { month: 'long', day: 'numeric' }) + ' to ' + (w[0].slice(0, 7) === w[6].slice(0, 7) ? Number(w[6].slice(8)) : words(w[6], { month: 'long', day: 'numeric' })); }
export function monthTitle(date) { return words(date, { month: 'long', year: 'numeric' }); }
export function monthAr(date) { return MONTHS_AR[Number(date.slice(5, 7)) - 1]; }
export function longDay(date) { return words(date, { weekday: 'short', month: 'long', day: 'numeric' }); }
export function byStart(a, b) { var x = startOf(a); var y = startOf(b); return (isFinite(x) ? x : 0) - (isFinite(y) ? y : 0) || String(a._sort_key || '').localeCompare(String(b._sort_key || '')); }
// the entries of each day, for the person who looks: { 'YYYY-MM-DD': [in order] }
export function byDay(events, zone) { var out = {}; events.forEach(function (e) { var d = dayHere(e, zone); (out[d] = out[d] || []).push(e); }); Object.keys(out).forEach(function (d) { out[d].sort(byStart); }); return out; }

function offWords(off, date, nameOf, me) { var seen = {}; return (off || []).filter(function (o) { return o.first_day <= date && o.last_day >= date && !seen[o.person_id] && (seen[o.person_id] = true); }).map(function (o) { return { id: o.id, name: o.person_id === me ? 'you' : nameOf(o.person_id) }; }); }
export function OffLine({ off, date, nameOf, me }) {
  var say = useSay(); var l = offWords(off, date, nameOf, me); if (!l.length) { return null; }
  return say(<div data-calendar="day-off" style={{ background: C.mute, color: '#000000', font: '700 13px/1.4 ' + SANS, padding: '6px 9px', borderRadius: 2, marginBottom: 10 }}>Day off: {l.map(function (x) { return x.name; }).join(', ')}</div>);
}

// ---- the week ----
var HOUR = 52; var MOST = 3; // side by side; what is more stands behind "+2" at the top of the day
export function WeekView({ days, date, zone, today, now, me, nameOf, clash, around, onOpen, onDay, onHour }) {
  var week = weekOf(date); var other = zone === CAIRO ? NEW_YORK : CAIRO; var say = useSay();
  var got = useMemo(function () {
    var from = zone === CAIRO ? 9 : 7; var to = zone === CAIRO ? 22 : 18; // longer when something is earlier or later that week
    var cols = week.map(function (d) {
      var a = momentOf(d, '00:00', zone); var all = days[d] || []; var whole = all.filter(function (e) { return !hasTime(e) || !isFinite(startOf(e)); });
      var timed = sideBySide(all.filter(function (e) { return hasTime(e) && isFinite(startOf(e)) && !isCalledOff(e); }).map(function (e) { var s = startOf(e); return { ev: e, from: s, to: s + Math.max(busyMinutes(e) || lengthOf(e) || 30, 25) * MIN }; }));
      timed.forEach(function (x) { var w = onClock(x.from, zone); x.top = Number(w.time.slice(0, 2)) * 60 + Number(w.time.slice(3)); x.high = Math.min(1440 - x.top, (x.to - x.from) / MIN); from = Math.min(from, Math.floor(x.top / 60)); to = Math.max(to, Math.ceil((x.top + x.high) / 60)); });
      return { d: d, a: a, whole: whole, timed: timed, more: timed.filter(function (x) { return x.col >= MOST; }).length, both: bothOffices(around, d, zone) };
    });
    return { cols: cols, from: from, to: to };
  }, [days, date, zone, around.hours, around.off, around.free]); // eslint-disable-line react-hooks/exhaustive-deps
  var hours = []; for (var h = got.from; h < got.to; h++) { hours.push(h); } var high = hours.length * HOUR; var grid = { display: 'grid', gridTemplateColumns: '104px repeat(7, minmax(0, 1fr))' }; var line = '1px solid ' + C.line;
  var top = function (ms) { var w = onClock(ms, zone); return ((Number(w.time.slice(0, 2)) * 60 + Number(w.time.slice(3))) / 60 - got.from) * HOUR; };
  var clock = function (z, h) { return clockTime(onClock(momentOf(week[3], ('0' + h).slice(-2) + ':00', zone), z).time).replace(':00', ''); }; var one = { font: '400 13px/1 ' + SANS, flex: '1 1 0', textAlign: 'center' };
  return say(
    <div data-calendar="week" style={{ border: line, borderRadius: 2, background: '#000000', overflowX: 'auto' }}><div style={{ minWidth: 760 }}>
      <div style={Object.assign({}, grid, { borderBottom: line })}>
        <div style={{ display: 'flex', alignItems: 'center', font: '700 12px ' + SANS, color: C.text }}><span style={{ flex: '1 1 0', textAlign: 'center' }}>{zone === CAIRO ? 'CAIRO' : 'NY'}</span><span style={{ flex: '1 1 0', textAlign: 'center' }}>{zone === CAIRO ? 'NY' : 'CAIRO'}</span></div>
        {got.cols.map(function (c) {
          var on = c.d === today;
          return <button key={c.d} type="button" data-calendar="week-day" aria-label={'Open ' + dayWords(c.d)} onClick={function () { onDay(c.d); }} style={{ display: 'flex', alignItems: 'baseline', gap: 7, padding: '12px 8px', background: on ? C.gold : '#000000', color: on ? '#000000' : C.text, border: 0, borderLeft: line, cursor: 'pointer', textAlign: 'left', overflow: 'hidden' }}>
            <span style={Object.assign({}, LBL, { fontSize: 12 })}>{DAY3[utc(c.d).getUTCDay()]}</span><span style={{ font: '700 19px/1 ' + SANS }}>{Number(c.d.slice(8))}</span>{c.more ? <span style={{ marginLeft: 'auto', font: '700 12px ' + SANS, color: on ? '#000000' : C.gold }}>+{c.more}</span> : null}</button>;
        })}
      </div>
      <div style={Object.assign({}, grid, { borderBottom: '1px solid ' + C.line2 })}>
        <div style={Object.assign({}, SMALL, { padding: '10px 6px', textAlign: 'center' })}>whole day</div>
        {got.cols.map(function (c) {
          return <div key={c.d} style={{ borderLeft: line, padding: 5, minWidth: 0, minHeight: 40 }}>
            {offWords(around.off, c.d, nameOf, me).map(function (x) { return <div key={x.id} data-calendar="day-off" style={{ background: C.mute, color: '#000000', font: '700 12.5px/1.35 ' + SANS, padding: '4px 6px', borderRadius: 2, marginBottom: 4, overflowWrap: 'anywhere' }}>Day off: {x.name}</div>; })}
            {c.whole.map(function (e) { return <button key={e.id} type="button" dir="auto" title={e._order ? 'Open the order' : 'Open it'} data-calendar="whole" data-order={e._order ? e._side : undefined} onClick={function () { onOpen(e); }} style={{ display: 'block', width: '100%', textAlign: 'left', background: '#000000', color: C.text, border: '1px ' + (outlineOf(e) || 'solid ' + (isCalledOff(e) ? C.line2 : C.sub)), font: '700 12.5px/1.35 ' + SANS, padding: '4px 6px', borderRadius: 2, marginBottom: 4, cursor: 'pointer', overflowWrap: 'anywhere', textDecoration: isCalledOff(e) ? 'line-through' : 'none' }}>{e._ticket ? say.text('Ticket: ') : ''}{e.title}</button>; })}
          </div>;
        })}
      </div>
      <div style={Object.assign({}, grid, { position: 'relative', height: high })}>
        <div style={{ position: 'relative' }}>{hours.map(function (h, k) { return k ? <div key={h} style={{ position: 'absolute', left: 0, right: 0, top: k * HOUR - 6, display: 'flex' }}><span style={Object.assign({ color: C.text }, one)}>{clock(zone, h)}</span><span style={Object.assign({ color: C.sub }, one)}>{clock(other, h)}</span></div> : null; })}</div>
        {got.cols.map(function (c) {
          return (
            <div key={c.d} data-calendar="week-column" style={{ position: 'relative', borderLeft: line, minWidth: 0, overflow: 'hidden' }}>
              {c.both.map(function (r) { var t = Math.max(0, top(r[0])); var b = r[1] >= c.a + 1440 * MIN ? high : top(r[1]); return <div key={r[0]} data-calendar="both-offices" style={{ position: 'absolute', left: 0, right: 0, top: t, height: Math.max(0, b - t), background: '#1d1602', borderTop: '1px solid ' + C.gold, borderBottom: '1px solid ' + C.gold }} />; })}
              {hours.map(function (h, k) { return <button key={h} type="button" data-calendar="hour" tabIndex={-1} aria-label={'New at ' + clockTime(('0' + h).slice(-2) + ':00') + ' on ' + dayWords(c.d)} onClick={function () { onHour(c.d, ('0' + h).slice(-2) + ':00'); }} style={{ position: 'absolute', left: 0, right: 0, top: k * HOUR, height: HOUR, background: 'transparent', border: 0, borderTop: k ? line : 0, cursor: 'pointer', padding: 0 }} />; })}
              {c.d === today && now >= c.a + got.from * 60 * MIN && now < c.a + got.to * 60 * MIN ? <div data-calendar="now" style={{ position: 'absolute', left: 0, right: 0, top: top(now), borderTop: '2px solid ' + C.red, zIndex: 3, pointerEvents: 'none' }} /> : null}
              {c.timed.filter(function (x) { return x.col < MOST; }).map(function (x) {
                var e = x.ev; var n = Math.min(x.cols, MOST); var bad = !!clash[e.id]; var late = isPostponed(e); var tall = x.high / 60 * HOUR - 3; var sub = tall >= 34 ? (bad ? 'CLASH' : late ? 'postponed' : whoWords(e, me, nameOf, 2)) : ''; var lines = Math.max(1, Math.floor((tall - 6 - (sub ? 15 : 0)) / 15.6)); var bg = late ? '#000000' : bad ? C.red : colorOf(e);
                return <button key={e.id} type="button" title={e.title + ' · ' + bothTimes(e)} data-calendar="week-entry" data-clash={bad ? '1' : undefined} onClick={function () { onOpen(e); }}
                  style={{ position: 'absolute', zIndex: 2, left: 'calc(' + (x.col * 100 / n) + '% + 3px)', width: 'calc(' + (100 / n) + '% - 6px)', top: (x.top / 60 - got.from) * HOUR + 1, height: Math.max(20, tall), overflow: 'hidden', background: bg, color: late ? C.text : '#000000', border: late ? '1px dashed ' + C.amber : 0, borderRadius: 2, padding: tall < 30 ? '2px 5px' : n > 1 ? '3px 4px' : '4px 7px', textAlign: 'left', cursor: 'pointer', opacity: e.completed ? 0.72 : 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-start' }}>
                  <span dir="auto" style={Object.assign({ overflow: 'hidden', font: '700 12px/1.3 ' + SANS }, lines === 1 ? { display: 'block', whiteSpace: 'nowrap', textOverflow: 'ellipsis' } : { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' })}>{e.completed ? '✓ ' : ''}{e.title}</span>
                  {sub ? <span style={{ display: 'block', font: (bad ? '700 10.5px' : '400 11.5px') + '/1.35 ' + SANS, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{sub}</span> : null}</button>;
              })}
            </div>
          );
        })}
      </div>
    </div></div>
  );
}

// ---- the day (what the phone opens on) ----
export function DayStrip({ date, today, days, onDay }) {
  var say = useSay();
  return say(
    <div data-calendar="strip" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 5, marginBottom: 14 }}>
      {weekOf(date).map(function (d) {
        var on = d === date; var n = (days[d] || []).filter(function (e) { return !isCalledOff(e); }).length;
        return <button key={d} type="button" data-calendar="strip-day" aria-pressed={on} aria-label={dayWords(d) + ', ' + n + (n === 1 ? ' entry' : ' entries')} onClick={function () { onDay(d); }} style={{ minHeight: 58, padding: '6px 0', borderRadius: 2, cursor: 'pointer', background: on ? C.gold : '#000000', color: on ? '#000000' : C.text, border: '1px solid ' + (on || d === today ? C.gold : C.line) }}>
          <span style={{ display: 'block', font: '400 13px/1.2 ' + SANS }}>{DAY3[utc(d).getUTCDay()].slice(0, 2)}</span><span style={{ display: 'block', font: '700 18px/1.3 ' + SANS }}>{Number(d.slice(8))}</span>
          <span style={{ display: 'block', height: 4, width: n ? 14 : 0, margin: '2px auto 0', background: on ? '#000000' : C.gold }} /></button>;
      })}
    </div>
  );
}
// the next one of today, big; then the rest
export function DayView({ list, date, today, now, zone, me, nameOf, customerOf, clash, around, onOpen, buttonsOf, cardButtons }) {
  var say = useSay(); var next = date !== today ? null : list.filter(function (e) { return !e._ticket && !e._order && hasTime(e) && !isCalledOff(e) && !isPostponed(e) && !e.completed && (startOf(e) > now || inWords(e, now) === 'Now'); })[0] || null;
  var rest = list.filter(function (e) { return e !== next; }); var soon = next ? inWords(next, now) : ''; var customer = next && next.customer_id ? customerOf(next.customer_id) : '';
  return say(
    <div data-calendar="day">
      <OffLine off={around.off} date={date} nameOf={nameOf} me={me} />
      {next ? (
        <div data-calendar="next" style={{ border: '2px solid ' + C.gold, background: C.panel, borderRadius: 2, padding: 14, marginBottom: 16 }}>
          <button type="button" title="Open it" onClick={function () { onOpen(next); }} style={{ display: 'block', width: '100%', background: 'transparent', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', color: C.text }}>
            <span style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}><Block color={colorOf(next)}>{KIND_WORD[next.event_type] || 'Entry'}</Block>{soon ? <Block color={TONE.amber}>{soon}</Block> : <Block color={C.sub}>Next</Block>}{clash[next.id] ? <Block color={TONE.red}>Clash</Block> : null}</span>
            <span dir="auto" style={{ display: 'block', font: '700 21px/1.3 ' + SANS, marginTop: 10, overflowWrap: 'anywhere' }}>{next.title}</span>
            <span style={{ display: 'block', font: '700 16px/1.45 ' + SANS, color: C.gold, marginTop: 2 }}>{fromWords(startOf(next), zone)}</span>
            <span dir="auto" style={Object.assign({ display: 'block', marginTop: 3 }, SMALL)}>{say.rtl}{[say.text(whoWords(next, me, nameOf)), customer && String(next.title).indexOf(customer) === -1 ? customer : '', next.location || ''].filter(Boolean).join(' · ')}</span></button>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>{cardButtons(next)}</div>
        </div>
      ) : null}
      {rest.length ? <Label ar={next ? 'باقي اليوم' : ''}>{next ? 'The rest of the day' : longDay(date)}</Label> : null}
      {rest.length ? <div style={{ borderTop: '1px solid ' + C.line }}>{rest.map(function (e) { return <EventLine key={e.id} ev={e} me={me} nameOf={nameOf} customerOf={customerOf} zone={zone} now={now} clash={!!clash[e.id]} onOpen={onOpen} buttons={buttonsOf(e)} />; })}</div>
        : next ? null : <div data-calendar="empty" style={Object.assign({}, TEXT, { padding: '26px 0', textAlign: 'center', borderTop: '1px solid ' + C.line, borderBottom: '1px solid ' + C.line })}>Nothing on {longDay(date)}. <span dir="rtl" lang="ar">مفيش حاجة</span></div>}
    </div>
  );
}

// ---- the month ----
export function MonthView({ days, date, today, zone, narrow, clash, onDay, onOpen }) {
  var say = useSay();
  var first = date.slice(0, 7) + '-01'; var cells = []; var d = weekOf(first)[0]; do { cells.push(d); d = addDays(d, 1); } while (d.slice(0, 7) <= date.slice(0, 7) && d.slice(0, 7) >= first.slice(0, 7) || cells.length % 7);
  var line = '1px solid ' + C.line;
  return say(
    <div data-calendar="month" style={{ border: line, borderRadius: 2, background: '#000000' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', borderBottom: line }}>{DAY3.map(function (x) { return <div key={x} style={Object.assign({}, LBL, { color: C.sub, textAlign: 'center', padding: '9px 0', letterSpacing: narrow ? '.04em' : '.14em' })}>{x}</div>; })}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}>
        {cells.map(function (c, i) {
          var here = c.slice(0, 7) === date.slice(0, 7); var list = days[c] || []; var show = list.filter(function (e) { return !isCalledOff(e); }); var on = c === today; var red = show.some(function (e) { return clash[e.id]; });
          var number = <span style={{ display: 'inline-block', minWidth: 24, padding: '2px 5px', textAlign: 'center', font: '700 14px/1.3 ' + SANS, background: on ? C.gold : 'transparent', color: on ? '#000000' : here ? C.text : C.mute, borderRadius: 2 }}>{Number(c.slice(8))}</span>;
          return (
            <div key={c} data-calendar="month-day" style={{ borderTop: i > 6 ? line : 0, borderLeft: i % 7 ? line : 0, minWidth: 0, minHeight: narrow ? 62 : 104, position: 'relative' }}>
              <button type="button" aria-label={'Open ' + dayWords(c) + ', ' + show.length + (show.length === 1 ? ' entry' : ' entries')} onClick={function () { onDay(c); }} style={{ display: 'block', width: '100%', minHeight: narrow ? 62 : 30, background: 'transparent', border: 0, padding: 5, textAlign: narrow ? 'center' : 'left', cursor: 'pointer' }}>
                {number}
                {narrow && show.length ? <span style={{ display: 'block', marginTop: 4 }}><span style={{ display: 'flex', justifyContent: 'center', gap: 2 }}>{show.slice(0, 4).map(function (e) { return <span key={e.id} style={{ width: 7, height: 7, background: outlineOf(e) ? 'transparent' : red && clash[e.id] ? C.red : colorOf(e), border: e._order ? '1px solid ' + e._color : e._ticket ? '1px solid ' + C.sub : 0, boxSizing: 'border-box' }} />; })}</span><span style={{ display: 'block', font: '700 12px/1.5 ' + SANS, color: C.sub }}>{show.length}</span></span> : null}</button>
              {narrow ? null : <div style={{ padding: '0 5px 5px' }}>
                {list.slice(0, 3).map(function (e) {
                  var off = isCalledOff(e); var t = hasTime(e) && isFinite(startOf(e)) ? clockTime(onClock(startOf(e), zone).time).replace(':00', '').replace(' ', '') + ' ' : '';
                  return <button key={e.id} type="button" title={e.title + ' · ' + whenWords(e)} data-calendar="month-entry" onClick={function () { onOpen(e); }} style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 3, padding: '3px 5px', borderRadius: 2, cursor: 'pointer', font: '700 12px/1.3 ' + SANS, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', background: off || outlineOf(e) || isPostponed(e) ? '#000000' : clash[e.id] ? C.red : colorOf(e), color: off ? C.sub : outlineOf(e) || isPostponed(e) ? C.text : '#000000', border: off ? '1px solid ' + C.line2 : outlineOf(e) ? '1px ' + outlineOf(e) : isPostponed(e) ? '1px dashed ' + C.amber : '1px solid transparent', textDecoration: off ? 'line-through' : 'none' }}>{e.completed ? '✓ ' : ''}{t}{say.typed(e.title)}</button>;
                })}
                {list.length > 3 ? <button type="button" onClick={function () { onDay(c); }} style={{ background: 'transparent', border: 0, padding: '2px 0', color: C.gold, font: '700 12px ' + SANS, cursor: 'pointer' }}>+{list.length - 3} more</button> : null}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---- what comes ----
export function ListView({ days, date, many, today, now, zone, me, nameOf, customerOf, clash, around, onOpen, onMore }) {
  var show = Object.keys(days).filter(function (d) { return d >= date && d < addDays(date, many); }).sort(); var last = Object.keys(days).sort().pop() || ''; var say = useSay();
  return say(
    <div data-calendar="list">
      {!show.length ? <div data-calendar="empty" style={Object.assign({}, TEXT, { padding: '20px 0' })}>Nothing from {dayWords(date)} to {dayWords(addDays(date, many - 1))}.</div> : null}
      {show.map(function (d) {
        return <div key={d} style={{ marginBottom: 20 }}><div style={{ font: '700 16px/1.4 ' + SANS, color: d === today ? '#000000' : C.text, background: d === today ? C.gold : C.panel, padding: '7px 10px', borderRadius: 2, border: '1px solid ' + (d === today ? C.gold : C.line) }}>{d === today ? 'Today · ' : d === addDays(today, 1) ? 'Tomorrow · ' : ''}{longDay(d)}</div>
          <div style={{ paddingTop: 8 }}><OffLine off={around.off} date={d} nameOf={nameOf} me={me} /></div>
          {days[d].map(function (e) { return <EventLine key={e.id} ev={e} me={me} nameOf={nameOf} customerOf={customerOf} zone={zone} now={now} clash={!!clash[e.id]} onOpen={onOpen} />; })}</div>;
      })}
      {last >= addDays(date, many) ? <MiniBtn mark="list-more" onClick={onMore}>Show the next 30 days</MiniBtn> : null}
    </div>
  );
}

// ---- search ----
export function SearchBox({ value, onChange, onClose }) {
  var say = useSay(); var box = useRef(null); useEffect(function () { try { box.current.focus(); } catch (e) { /* it can be pressed */ } }, []);
  return say(<div style={{ display: 'flex', gap: 8, marginBottom: 14 }}><input ref={box} dir="auto" type="search" data-calendar="search" value={value} aria-label="Search the calendar" placeholder="Title, text, place, customer or person · دوّر" onChange={function (e) { onChange(e.target.value); }} style={{ flex: '1 1 0', minWidth: 0, boxSizing: 'border-box', background: '#000000', color: C.text, border: '2px solid ' + C.gold, borderRadius: 2, padding: '10px 12px', font: '400 16px/1.45 ' + SANS }} /><MiniBtn mark="search-close" onClick={onClose}>Close ✕</MiniBtn></div>);
}
export function Legend({ both, clash, orders }) {
  var say = useSay();
  return say(<div data-calendar="legend" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', font: '400 13px/1.3 ' + SANS, color: C.sub }}>
    {Object.keys(KIND_COLOR).map(function (k) { return <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 14, height: 12, background: KIND_COLOR[k] }} />{KIND_WORD[k]}</span>; })}
    {clash ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 14, height: 12, background: C.red }} />clash</span> : null}
    {both ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 20, height: 12, background: '#1d1602', border: '1px solid ' + C.gold }} />both offices at work</span> : null}
    {(orders || []).map(function (s) { return <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 14, height: 12, boxSizing: 'border-box', border: '2px solid ' + SIDE[s].color }} />{SIDE[s].long}</span>; })}</div>);
}
export { Card };
