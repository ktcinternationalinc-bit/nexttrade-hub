'use client';
// v55.83-ALK — the two clocks on screen (meeting-clock.js). ClockPick: in the form of a calendar entry, on which clock the time is typed, with
// the same time on the other clock beside it at once. ClockAsk: on an entry from before, "This is New York time" / "This is Cairo time".
import React, { useState } from 'react';
import { CLOCKS, cleanClock, clockName, clockSaid, hasTime, maySayClock, otherTime } from '../lib/meeting-clock';
import { hubFetch } from '../lib/hub-fetch';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

// value = '' while nobody said it (an old entry): then nothing is chosen, and the other time is worked out as Cairo time
// dark = in one of the black boxes (CalendarEdit.jsx)
export function ClockPick({ value, onChange, date, time, disabled, dark }) {
  var tr = useSay(); var z = cleanClock(value); var other = time && !disabled ? otherTime(date, time, z || 'Africa/Cairo') : '';
  return tr(
    <div data-meeting="clock-pick" className="mt-1.5">
      <div role="group" aria-label="On which clock" className="flex flex-wrap gap-1.5">
        {CLOCKS.map(function (c) {
          var on = z === c.zone;
          return <button key={c.zone} type="button" data-meeting="clock" data-clock={c.zone} aria-pressed={on} disabled={!!disabled} onClick={function () { onChange(c.zone); }}
            style={dark ? { flex: '1 1 150px', minHeight: 42, borderRadius: 2, padding: '8px 10px', fontSize: 14, background: on ? '#f5b800' : '#000000', color: on ? '#000000' : '#ffffff', border: '1px solid ' + (on ? '#f5b800' : '#c9d2dc') } : undefined}
            className={'px-3 py-2 rounded border-2 text-xs font-bold ' + (disabled ? 'border-slate-200 bg-slate-100 text-slate-400' : on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-800')}>
            {c.name} time <span lang="ar" dir="rtl">{c.ar}</span></button>;
        })}
      </div>
      {other ? <div data-meeting="other-time" className="mt-1 text-xs font-bold text-slate-800" style={dark ? { color: '#e8edf2', fontSize: 14, marginTop: 7 } : undefined}>= {other}{z ? '' : ', if this is Cairo time'}</div> : null}
    </div>
  );
}

// The question on an old entry, only for who may answer it. days = how many days to come a repeating entry has (0 = it does not repeat).
export function ClockAsk({ event, me, role, dark, onSaid }) {
  var tr = useSay(); var [busy, setBusy] = useState(''); var [wrong, setWrong] = useState('');
  if (!hasTime(event) || clockSaid(event) || !maySayClock(event, me, role)) { return null; }
  var say = function (zone) {
    if (busy) { return; }
    setBusy(zone); setWrong('');
    hubFetch('/api/meetings/clock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: event.id, clock: zone }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        setBusy(''); if (!j || !j.ok) { setWrong((j && j.error) || 'It could not be saved. Please try again.'); return; }
        if (onSaid) { onSaid(zone, j.entries); }
      }).catch(function () { setBusy(''); setWrong('It could not be saved. Please try again.'); });
  };
  var repeats = !!event.series_id;
  return tr(
    <div data-meeting="clock-ask" style={{ background: dark ? '#1a1400' : '#fff7d6', border: '1px solid ' + (dark ? '#f5b800' : '#8a6100'), borderRadius: 2, padding: '10px 12px', color: dark ? '#ffffff' : '#111111' }}>
      <div style={{ fontWeight: 700, fontSize: 14, lineHeight: 1.4 }}>Which clock is this time on? <span lang="ar" dir="rtl">الميعاد ده بتوقيت إيه؟</span></div>
      <div style={{ fontSize: 13, lineHeight: 1.45, marginTop: 3 }}>Nobody said it. Until you do, the Hub reads it as Cairo time.{repeats ? ' One answer counts for all days to come.' : ''}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 9 }}>
        {CLOCKS.map(function (c) {
          return <button key={c.zone} type="button" data-meeting="say-clock" data-clock={c.zone} disabled={!!busy} onClick={function () { say(c.zone); }}
            style={{ flex: '1 1 180px', minHeight: 44, padding: '8px 12px', borderRadius: 2, border: 0, cursor: 'pointer', fontWeight: 700, fontSize: 14, background: dark ? '#f5b800' : '#111111', color: dark ? '#000000' : '#ffffff' }}>
            {busy === c.zone ? 'Saving…' : 'This is ' + clockName(c.zone) + ' time'}</button>;
        })}
      </div>
      {wrong ? <div role="alert" style={{ marginTop: 8, fontSize: 13, fontWeight: 700, color: dark ? '#ff8f8f' : '#a40000' }}>{wrong}</div> : null}
    </div>
  );
}
