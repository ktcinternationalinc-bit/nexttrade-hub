'use client';
// v55.83-ALU — what waits for my word in the calendar (Max 28 Dec 2026, step 3), in one short list on Home and on the calendar itself:
//   "Can you come?"            Yes · No · Other time        for everybody who is invited and did not answer
//   "Asks for another time"    Move it to this time · Keep it      for the person who made it, or the first person on it
//   "Did it take place?"       Held · Not held · Moved      for the same two, once it is over; one answer is enough
// Three of each, the rest behind one button. Nothing here is an alert, and nothing is counted twice: it is read from the entries themselves.
import React, { useState } from 'react';
import { C, SANS, Btn, Label } from './chat-look';
import { Answer, ResultAsk, TimeAsked } from './MeetingAnswer';
import { asksFor, resultsFor, timesFor } from '../lib/calendar-results';
import { repeatWords } from '../lib/calendar-rules';
import { whenWords } from '../lib/meeting-clock';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

export function calendarAsks(events, me, now) { return { come: asksFor(events, me, now), times: timesFor(events, me, now), over: resultsFor(events, me, now) }; }
export function asksCount(a) { return a.come.length + a.times.length + a.over.length; }

// asks = calendarAsks(...). onDone(result, words) = something was answered: read again. onMove(ev) = the box where a new day is chosen.
export default function CalendarAsks({ asks, me, nameOf, onOpen, onMove, onDone }) {
  var say = useSay(); var [all, setAll] = useState({});
  var title = function (ev, words) { return <button type="button" data-calendar="ask-open" onClick={function () { onOpen(ev); }} style={{ display: 'block', width: '100%', background: 'transparent', border: 0, padding: 0, marginBottom: 9, textAlign: 'left', cursor: 'pointer', color: C.text }}>
    <span dir="auto" style={{ display: 'block', font: '700 16px/1.35 ' + SANS, overflowWrap: 'anywhere' }}>{ev.title}</span><span style={{ display: 'block', font: '400 13.5px/1.45 ' + SANS, color: C.body, marginTop: 2 }}>{words}</span></button>; };
  var by = function (ev) { return ev.created_by && ev.created_by !== me ? ' · from ' + nameOf(ev.created_by) : ''; };
  var part = function (key, words, ar, list, each) {
    if (!list.length) { return null; } var show = all[key] ? list : list.slice(0, 3);
    return (
      <div key={key} data-calendar={'asks-' + key} style={{ padding: 12, borderBottom: '1px solid ' + C.line }}>
        <Label ar={ar}>{words}{list.length > 1 ? ' (' + list.length + ')' : ''}</Label>
        {show.map(function (x, i) { return <div key={key + (x.id || x.ev.id + x.person)} style={i ? { borderTop: '1px solid ' + C.line, marginTop: 14, paddingTop: 12 } : null}>{each(x)}</div>; })}
        {list.length > show.length ? <div style={{ marginTop: 12 }}><Btn mark="asks-more" onClick={function () { setAll(Object.assign({}, all, { [key]: true })); }}>{list.length - show.length} more</Btn></div> : null}
      </div>
    );
  };
  return say(
    <React.Fragment>
      {part('come', 'Can you come?', 'هتيجي؟', asks.come, function (e) { return <React.Fragment>{title(e, whenWords(e) + (e.series_id ? ' · ' + repeatWords(e).toLowerCase() : '') + by(e))}<Answer ev={e} me={me} small bare onDone={onDone} /></React.Fragment>; })}
      {part('times', 'Asks for another time', 'طالب ميعاد تاني', asks.times, function (x) { return <React.Fragment>{title(x.ev, 'It is on ' + whenWords(x.ev))}<TimeAsked ev={x.ev} person={x.person} me={me} nameOf={nameOf} onDone={onDone} /></React.Fragment>; })}
      {part('over', 'Did it take place?', 'حصل؟', asks.over, function (e) { return <React.Fragment>{title(e, whenWords(e) + by(e))}<ResultAsk ev={e} bare onMove={onMove} onDone={onDone} /></React.Fragment>; })}
    </React.Fragment>
  );
}
