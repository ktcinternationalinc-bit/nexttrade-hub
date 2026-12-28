'use client';
// v55.83-ALU — for managers: how many meetings and visits with customers took place in a week, and when each was put into the calendar (Max 28 Dec
// 2026, step 3). To read only. It is not part of any grade; the numbers come from the calendar itself (calendar-results.js customerWork).
import React, { useMemo, useState } from 'react';
import { C, SANS, TONE, Block, MiniBtn } from './chat-look';
import { Sheet } from './CalendarPeople';
import { SMALL } from './CalendarBits';
import { customerWork, enteredWhen } from '../lib/calendar-results';
import { mondayOf } from '../lib/calendar-time';
import { addDays } from '../lib/recurrence';
import { KIND_WORD } from '../lib/calendar-rules';
import { dayWords, whenWords } from '../lib/meeting-clock';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

export var MANAGERS = ['admin', 'owner', 'super_admin'];
var WHEN = { before: ['Planned before', TONE.green], same: ['Same day', TONE.amber], later: ['Entered later', TONE.red] };
export default function CalendarWork({ events, today, nameOf, customerOf, onOpen, onClose }) {
  var say = useSay(); var [day, setDay] = useState(mondayOf(today)); var [who, setWho] = useState(''); var list = useMemo(function () { return customerWork(events, day); }, [events, day]); var last = mondayOf(today);
  var head = { font: '700 12.5px/1.3 ' + SANS, color: C.sub, textAlign: 'right', padding: '6px 4px', verticalAlign: 'bottom' }; var cell = { font: '700 16px/1.3 ' + SANS, color: C.text, textAlign: 'right', padding: '10px 4px', borderTop: '1px solid ' + C.line };
  return say(
    <Sheet mark="work" title="Customer meetings and visits" ar="اجتماعات وزيارات العملاء" onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
        <MiniBtn mark="work-before" onClick={function () { setDay(addDays(day, -7)); setWho(''); }}>← Before</MiniBtn>
        <b data-calendar="work-week" style={{ font: '700 15px/1.35 ' + SANS, color: C.text, textAlign: 'center' }}>{dayWords(day)} to {dayWords(addDays(day, 6))}</b>
        <MiniBtn mark="work-after" disabled={day >= last} onClick={function () { setDay(addDays(day, 7)); setWho(''); }}>After →</MiniBtn></div>
      {!list.length ? <div data-calendar="work-none" style={SMALL}>No meeting or visit with a customer took place in this week, or nobody marked it.</div> : (
        <table data-calendar="work-table" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
          <thead><tr><th style={Object.assign({}, head, { textAlign: 'left', width: '30%' })}>Person</th><th style={head}>Meet&shy;ings</th><th style={head}>Visits</th><th style={head}>Before</th><th style={head}>Same day</th><th style={head}>Later</th></tr></thead>
          <tbody>{list.map(function (r) {
            return (
              <React.Fragment key={r.person}>
                <tr data-calendar="work-person"><td style={Object.assign({}, cell, { textAlign: 'left', padding: 0 })}><button type="button" aria-expanded={who === r.person} onClick={function () { setWho(who === r.person ? '' : r.person); }} style={{ width: '100%', minHeight: 44, background: 'transparent', border: 0, padding: '10px 0', textAlign: 'left', cursor: 'pointer', color: C.gold, font: '700 15px/1.3 ' + SANS, textDecoration: 'underline', overflowWrap: 'anywhere' }}>{nameOf(r.person) || 'Somebody'}</button></td>
                  <td style={cell}>{r.meetings}</td><td style={cell}>{r.visits}</td><td style={Object.assign({}, cell, { color: C.green })}>{r.before}</td><td style={Object.assign({}, cell, { color: C.amber })}>{r.same}</td><td style={Object.assign({}, cell, { color: r.later ? C.red : C.sub })}>{r.later}</td></tr>
                {who === r.person ? <tr><td colSpan={6} style={{ padding: '0 0 10px' }}>{r.list.map(function (e) { var w = WHEN[enteredWhen(e)]; return <button key={e.id} type="button" data-calendar="work-entry" onClick={function () { onOpen(e); }} style={{ display: 'block', width: '100%', background: '#000000', border: '1px solid ' + C.line, borderRadius: 2, padding: '9px 11px', marginTop: 6, textAlign: 'left', cursor: 'pointer', color: C.text }}><span dir="auto" style={{ display: 'block', font: '700 14.5px/1.35 ' + SANS, overflowWrap: 'anywhere' }}>{e.title}</span><span style={Object.assign({ display: 'block', margin: '2px 0 5px' }, SMALL)}>{(KIND_WORD[e.event_type] || '') + ' · ' + whenWords(e) + (customerOf(e.customer_id) ? ' · ' + customerOf(e.customer_id) : '')}</span>{w ? <Block color={w[1]}>{w[0]}</Block> : null}</button>; })}</td></tr> : null}
              </React.Fragment>
            );
          })}</tbody>
        </table>)}
      <div style={Object.assign({}, SMALL, { marginTop: 12 })}>Only what took place, with a customer named on it. Everybody who was on it counts. Before, same day, later: when it was put into the calendar. This is only to look at: no work grade uses it.</div>
    </Sheet>
  );
}
