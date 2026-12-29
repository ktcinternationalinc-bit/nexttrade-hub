'use client';
// v55.83-ALT — a new entry from one line (Max 28 Dec 2026, step 2): "call Dana tomorrow 3pm", in English or Arabic. The box shows what it
// understood (calendar-line.js) and asks what it did not: nothing is guessed, and nothing is saved before somebody presses Save. Whoever does
// not want to write a line fills in the fields below it. It is saved on the server (calendar-change-server.js), which tells the people on it.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { C, SANS, TONE, LBL, Block, Btn, MiniBtn, Wrong, Label, FIELD, useSeen } from './chat-look';
import { ClockPick } from './MeetingClock';
import { AreTheyFree, HeadBtn, LengthPick, PeoplePick, SMALL, TEXT, KIND_COLOR, standWords } from './CalendarBits';
import { KINDS, KIND_WORD, KIND_AR, REPEATS, TITLE_MAX, peopleOf, ringWords } from '../lib/calendar-rules';
import { readLine, withAnswers } from '../lib/calendar-line';
import { bothRanges, busyMinutes, fromWords, lengthWords, standing, MIN } from '../lib/calendar-time';
import { dayWords, momentOf, onClock, whenWords } from '../lib/meeting-clock';
import { changeCalendar, savedWords } from '../lib/calendar-change';
import { newUUID } from '../lib/recurrence';
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

export var REPEAT_WORD = { none: 'Does not repeat', daily: 'Every day', weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month' };
var UNIT = { daily: 'days', weekly: 'weeks', biweekly: 'times 2 weeks', monthly: 'months' };
var EMPTY = { type: '', title: '', date: '', time: '', allDay: false, length: 0, repeat: '', customer: '', link: '', asks: [{ k: 'type', words: 'What is it?', ar: 'ده إيه؟', options: KINDS.map(function (k) { return { label: KIND_WORD[k], set: { type: k } }; }) }, { k: 'title', words: 'What is it about?', ar: 'عن إيه؟', options: [] }, { k: 'date', words: 'Which day?', ar: 'أنهي يوم؟', options: [] }, { k: 'time', words: 'What time?', ar: 'الساعة كام؟', options: [] }], notes: [] };

// what goes to the server
export function entryOf(id, x, zone) {
  return { action: 'add', id: id, title: String(x.title).trim(), date: x.date, time: x.allDay ? '' : x.time, clock: x.clock || zone, length: x.allDay ? 0 : x.length || 0, type: x.type, about: x.about || '', place: x.place || '', link: x.link || '',
    customer: x.customer || null, people: x.people, repeat: x.repeat || 'none', every: x.every || 1, until: x.until || null };
}

// preset = { date, time, clock, people, length }: an hour that was pressed in the week, or a free time. inline = the line on top of the week.
export default function CalendarNew({ me, users, customers, around, ready, zone, today, preset, first, inline, onClose, onSaved }) {
  var say = useSay();
  var [line, setLine] = useState(''); var [over, setOver] = useState(preset || {}); var [open, setOpen] = useState({}); var [form, setForm] = useState(!!first); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var [now, setNow] = useState(function () { return Date.now(); }); var [mounted, setMounted] = useState(false);
  var id = useRef(''); var box = useRef(null); var field = useRef(null); var seen = useSeen();
  useEffect(function () {
    setMounted(true); var t = setInterval(function () { setNow(Date.now()); }, 30000); var esc = function (e) { if (e.key === 'Escape') { onClose(); } }; if (!inline) { window.addEventListener('keydown', esc); }
    return function () { clearInterval(t); window.removeEventListener('keydown', esc); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { if (mounted && !inline && field.current) { try { field.current.focus(); } catch (e) { /* it can be pressed */ } } }, [mounted]); // eslint-disable-line react-hooks/exhaustive-deps
  var nameOf = function (p) { var u = (users || []).filter(function (x) { return x.id === p; })[0]; return u ? u.name : 'Somebody'; }; var customerOf = function (c) { var x = (customers || []).filter(function (y) { return y.id === c; })[0]; return x ? x.name : ''; };
  var read = useMemo(function () { return line.trim() ? readLine(line, { now: now, zone: zone, me: me, users: users, customers: customers, long: ready }) : Object.assign({}, EMPTY, { clock: zone, people: [me] }); }, [line, Math.floor(now / 300000), users, customers, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  var x = withAnswers(read, over, now); var any = !!line.trim() || form;
  var set = function (o) { setWrong(''); setOver(function (was) { return Object.assign({}, was, o); }); };
  var answer = function (a, o) { if (o.set.add) { var w = Object.assign({}, over.who || {}); w[a.k] = o.set.add; set({ who: w }); } else { set(o.set); } };
  var from = x.date && x.time && !x.allDay ? momentOf(x.date, x.time, x.clock) : NaN; var takes = busyMinutes({ event_type: x.type || 'meeting', event_time: x.time, event_date: x.date, length_min: x.length, customer_id: x.customer }) || (x.length || 0); var others = x.people.filter(function (p) { return p !== me; });
  var checks = isFinite(from) && takes > 0; var free = checks && inline ? x.people.map(function (p) { return { p: p, s: standing(around, p, from, takes, !!x.length) }; }) : []; var notFree = free.filter(function (y) { return y.s.state !== 'free'; });
  var take = function (ms) { var z = x.clock || zone; var w = onClock(ms, z); set({ date: w.date, time: w.time, clock: z, allDay: false }); };
  var clear = function () { id.current = ''; setLine(''); setOver({}); setOpen({}); setForm(false); setWrong(''); };
  var save = function () {
    if (busy || x.asks.length) { return; } setBusy(true); setWrong(''); if (!id.current) { id.current = newUUID(); }
    changeCalendar(entryOf(id.current, x, zone)).then(function (r) { setBusy(false); if (!r.ok) { setWrong(r.error || 'It could not be saved. Please try again.'); return; }
      // the first press had arrived after all, and something was changed before the second one
      var sent = entryOf(id.current, x, zone); var other = r.again && r.event && (r.event.title !== sent.title || r.event.event_date !== sent.date || String(r.event.event_time || '').substring(0, 5) !== sent.time || peopleOf(r.event).slice().sort().join() !== sent.people.slice().sort().join()); clear();
      if (other) { onSaved('It was saved the first time already: ' + r.event.title + ', ' + whenWords(r.event) + '. Open it to change it.', r); return; }
      onSaved(savedWords('Saved: ' + (r.event ? r.event.title : ''), r), r); });
  };
  var saveWords = busy ? 'Saving…' : x.asks.length ? (x.asks.length === 1 ? 'One question left' : x.asks.length + ' questions left') : others.length ? 'Save and invite ' + (others.length === 1 ? nameOf(others[0]) : others.length + ' people') : 'Save';
  var shown = function (k) { return form || !!open[k]; }; var toggle = function (k) { setOpen(function (o) { var n = Object.assign({}, o); n[k] = !o[k]; return n; }); };
  var input = { ref: field, dir: 'auto', value: line, disabled: busy, 'aria-label': 'New entry in one line', 'data-calendar': 'one-line', onChange: function (e) { setWrong(''); setLine(e.target.value); } };
  var gap = { marginTop: 14 };

  var questions = x.asks.map(function (a) {
    return (
      <div key={a.k} data-calendar="ask" data-ask={a.k} style={{ border: '1px solid ' + C.amber, background: '#1a1200', borderRadius: 2, padding: 12, marginTop: 10 }}>
        <div dir="auto" style={{ font: '700 15px/1.45 ' + SANS, color: C.text }}>{say.on && a.ar ? a.ar : <React.Fragment>{a.words} <span dir="rtl" lang="ar" style={{ fontWeight: 600 }}>{a.ar}</span></React.Fragment>}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: a.options.length || /^(date|past|time|title|stranger)$/.test(a.k) ? 9 : 0 }}>
          {a.options.map(function (o) { return <HeadBtn key={o.label} mark="answer" onClick={function () { answer(a, o); }}>{o.label}</HeadBtn>; })}
          {a.k === 'date' || a.k === 'past' ? <input type="date" aria-label="Another day" min={today} value={x.date || ''} onChange={function (e) { set({ date: e.target.value }); }} style={Object.assign({}, FIELD, { flex: '1 1 150px', width: 'auto' })} /> : null}
          {a.k === 'time' || a.k === 'past' ? <input type="time" aria-label="The time" value={x.time || ''} onChange={function (e) { set({ time: e.target.value }); }} style={Object.assign({}, FIELD, { flex: '1 1 120px', width: 'auto' })} /> : null}
          {a.k === 'time' ? <HeadBtn mark="answer" onClick={function () { set({ allDay: true }); }}>Whole day</HeadBtn> : null}
          {a.k === 'title' ? <input dir="auto" aria-label="Title" maxLength={TITLE_MAX} defaultValue="" onBlur={function (e) { if (e.target.value.trim()) { set({ title: e.target.value.trim() }); } }} onKeyDown={function (e) { if (e.key === 'Enter' && e.target.value.trim()) { set({ title: e.target.value.trim() }); } }} style={Object.assign({}, FIELD, { flex: '1 1 200px', width: 'auto' })} /> : null}
          {a.k === 'stranger' ? <HeadBtn mark="answer" onClick={function () { setOpen(Object.assign({}, open, { people: true })); set({ stranger: true }); }}>Choose somebody</HeadBtn> : null}
        </div>
      </div>
    );
  });
  var card = (
    <div data-calendar="understood" style={{ border: '1px solid ' + C.line, background: C.panel, borderRadius: 2, padding: 14, marginTop: inline ? 0 : 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>{x.type ? <Block color={KIND_COLOR[x.type]}>{KIND_WORD[x.type]}</Block> : null}{x.allDay ? <Block color={C.sub}>Whole day</Block> : null}</div>
      <div dir="auto" data-calendar="read-title" style={{ font: '700 20px/1.35 ' + SANS, color: x.title ? C.text : C.sub, marginTop: 8, overflowWrap: 'anywhere' }}>{x.title || say.text('No title yet')}</div>
      <div data-calendar="read-when" style={{ font: '700 16px/1.5 ' + SANS, color: C.gold, marginTop: 3 }}>{x.date ? dayWords(x.date) : 'No day yet'}{isFinite(from) ? ' · ' + (x.length ? bothRanges(from, from + x.length * MIN, x.clock, x.date) : fromWords(from, x.clock, x.date)) : x.allDay ? '' : ' · no time yet'}</div>
      <div style={Object.assign({}, TEXT, { marginTop: 3 })}>{[x.length ? lengthWords(x.length) : '', REPEAT_WORD[x.repeat || 'none'].replace(/^./, function (c) { return c.toLowerCase(); }) + (x.until ? ' until ' + dayWords(x.until) : '')].filter(Boolean).join(' · ')}</div>
      <div dir="auto" data-calendar="read-who" style={Object.assign({}, TEXT, { color: C.text, fontWeight: 700 })}>{x.people.map(function (p) { return p === me ? say.text('You') : nameOf(p); }).join(say.on ? '، ' : ', ')}</div>
      {x.customer ? <div dir="auto" data-calendar="read-customer" style={TEXT}>{say.text('Customer: ')}{customerOf(x.customer)}</div> : null}{x.place ? <div dir="auto" style={TEXT}>{say.text('Where: ')}{x.place}</div> : null}{x.link ? <div style={Object.assign({}, SMALL, { color: C.gold })}>{x.link}</div> : null}
      {read.notes.map(function (n) { return <div key={n} style={{ marginTop: 8 }}><Block color={TONE.amber} wrap>{n}</Block></div>; })}
    </div>
  );
  var edit = {
    title: ['Title', <label key="title" style={{ display: 'block', marginTop: 14 }}><Label ar="العنوان">Title</Label><input dir="auto" data-calendar="n-title" maxLength={TITLE_MAX} value={over.title !== undefined ? over.title : x.title} onChange={function (e) { set({ title: e.target.value }); }} style={FIELD} /></label>],
    time: ['Day and time', <div key="time" style={gap}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><label style={{ flex: '1 1 150px' }}><Label ar="اليوم">Day</Label><input type="date" data-calendar="n-date" value={x.date || ''} onChange={function (e) { set({ date: e.target.value }); }} style={FIELD} /></label><label style={{ flex: '1 1 130px' }}><Label ar="الساعة">Time</Label><input type="time" data-calendar="n-time" value={x.time || ''} disabled={x.allDay} onChange={function (e) { set({ time: e.target.value }); }} style={FIELD} /></label></div>
      {x.time && !x.allDay ? <ClockPick dark value={x.clock} date={x.date} time={x.time} onChange={function (z) { set({ clock: z }); }} /> : null}
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, marginTop: 6, font: '600 14px/1.3 ' + SANS, color: C.body }}><input type="checkbox" data-calendar="n-all_day" checked={!!x.allDay} onChange={function (e) { set({ allDay: e.target.checked }); }} style={{ width: 20, height: 20 }} />Whole day</label>
      {ready && !x.allDay ? <LengthPick value={x.length || 0} date={x.date} time={x.time} zone={x.clock} type={x.type || 'meeting'} customer={x.customer} onChange={function (n) { set({ length: n }); }} /> : null}</div>],
    people: ['People', <div key="people" style={gap}><Label ar="مين معاك" note="press a name">Who is on it</Label><PeoplePick users={users} value={x.people} me={me} all onChange={function (l) { set({ people: l }); }} />{!x.people.length ? <div style={Object.assign({}, SMALL, { marginTop: 6 })}>Nobody chosen: it is for you.</div> : null}</div>],
    place: ['Place', <label key="place" style={{ display: 'block', marginTop: 14 }}><Label ar="المكان">Where</Label><input dir="auto" data-calendar="n-place" maxLength={500} value={x.place || ''} onChange={function (e) { set({ place: e.target.value }); }} style={FIELD} /></label>],
    link: ['Link', <label key="link" style={{ display: 'block', marginTop: 14 }}><Label ar="رابط">Link to join</Label><input inputMode="url" data-calendar="n-link" maxLength={500} placeholder="https://" value={x.link || ''} onChange={function (e) { set({ link: e.target.value }); }} style={FIELD} /></label>],
    repeat: ['Repeat', <div key="repeat" style={Object.assign({ display: 'flex', gap: 8, flexWrap: 'wrap' }, gap)}><label style={{ flex: '1 1 160px' }}><Label ar="بيتكرر">Repeats</Label><select data-calendar="n-repeat" value={x.repeat || 'none'} onChange={function (e) { set({ repeat: e.target.value }); }} style={FIELD}>{['none'].concat(REPEATS).map(function (k) { return <option key={k} value={k}>{REPEAT_WORD[k]}</option>; })}</select></label>
      {x.repeat && x.repeat !== 'none' ? <label style={{ flex: '0 1 130px' }}><Label>Every … {UNIT[x.repeat]}</Label><input type="number" inputMode="numeric" min="1" max="99" value={x.every || 1} onChange={function (e) { set({ every: Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1)) }); }} style={FIELD} /></label> : null}
      {x.repeat && x.repeat !== 'none' ? <label style={{ flex: '1 1 150px' }}><Label ar="آخر يوم">Last day</Label><input type="date" min={x.date || today} value={x.until || ''} onChange={function (e) { set({ until: e.target.value }); }} style={FIELD} /><div style={Object.assign({}, SMALL, { marginTop: 4 })}>Empty: it goes on until somebody stops it.</div></label> : null}</div>],
    customer: ['Customer', <label key="customer" style={{ display: 'block', marginTop: 14 }}><Label ar="العميل">Customer</Label><select data-calendar="n-customer" value={x.customer || ''} onChange={function (e) { set({ customer: e.target.value }); }} style={FIELD}><option value="">None</option>{(customers || []).map(function (c) { return <option key={c.id} value={c.id}>{c.name}</option>; })}</select></label>],
    about: ['Text', <label key="about" style={{ display: 'block', marginTop: 14 }}><Label ar="الموضوع">What it is about</Label><textarea dir="auto" data-calendar="n-about" rows={3} maxLength={4000} value={x.about || ''} onChange={function (e) { set({ about: e.target.value }); }} style={FIELD} /></label>]
  };
  var kind = form ? <div style={gap}><Label ar="النوع">Kind</Label><div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>{KINDS.map(function (k) { var on = x.type === k; return <button key={k} type="button" data-calendar="n-type" aria-pressed={on} onClick={function () { set({ type: k }); }} style={{ minHeight: 40, padding: '6px 11px', borderRadius: 2, cursor: 'pointer', font: '700 14px/1.2 ' + SANS, background: on ? KIND_COLOR[k] : '#000000', color: on ? '#000000' : C.body, border: '1px solid ' + (on ? KIND_COLOR[k] : C.line2) }}>{KIND_WORD[k]} <span dir="rtl" lang="ar">{KIND_AR[k]}</span></button>; })}</div></div> : null;
  var fields = <div>{kind}{Object.keys(edit).filter(shown).map(function (k) { return edit[k][1]; })}</div>;
  var buttons = form ? null : <div data-calendar="more" style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginTop: 14 }}>{Object.keys(edit).map(function (k) { return <MiniBtn key={k} mark={'more-' + k} gold={!!open[k]} onClick={function () { toggle(k); }}>{edit[k][0]}</MiniBtn>; })}</div>;
  var rings = ringWords(x.type, x.allDay ? '' : x.time); var clashBox = checks ? <AreTheyFree around={around} people={x.people.length ? x.people : [me]} from={from} minutes={takes} sure={!!x.length} me={me} nameOf={nameOf} now={now} clock={x.clock} onTake={take} /> : null;
  var foot = <div>{x.type && rings && !x.asks.length ? <div data-calendar="rings" style={Object.assign({}, SMALL, { marginTop: 12 })}>{rings}</div> : null}<Wrong mark="new-wrong">{wrong}</Wrong></div>;
  var hint = <div style={Object.assign({}, SMALL, { marginTop: 8 })}>Write it in English or Arabic, for example “call Dana tomorrow 3pm” or <span dir="rtl" lang="ar">«مكالمة بكرة الساعة 3 العصر»</span>.</div>;

  if (inline) {
    return say(
      <div data-calendar="new-line" style={{ border: '2px solid ' + C.gold, borderRadius: 2, background: '#000000', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', flexWrap: 'wrap' }}>
          <span style={Object.assign({}, LBL, { color: C.gold, fontSize: 12 })}>New</span>
          <input {...input} placeholder="call Dana tomorrow 3pm · اجتماع بكرة الساعة 3 العصر" onKeyDown={function (e) { if (e.key === 'Enter' && !x.asks.length && any) { save(); } if (e.key === 'Escape') { clear(); } }} style={{ flex: '1 1 ' + Math.min(900, Math.max(260, line.length * 9 + 20)) + 'px', minWidth: 0, background: '#000000', color: C.text, border: 0, outline: 'none', padding: '6px 0', font: '400 18px/1.4 ' + SANS }} />
          {any && x.type ? <Block color={KIND_COLOR[x.type]}>{KIND_WORD[x.type]}</Block> : null}
          {any && x.date ? <span data-calendar="line-when" style={{ font: '700 15px/1.4 ' + SANS, color: C.text }}>{dayWords(x.date)}{isFinite(from) ? ' · ' + fromWords(from, zone, x.date) : x.allDay ? ' · whole day' : ''}</span> : null}
          {free.length ? (notFree.length ? <Block color={notFree.some(function (y) { return y.s.state === 'busy'; }) ? TONE.red : TONE.amber}>{notFree.length === 1 ? (notFree[0].p === me ? 'You: ' : nameOf(notFree[0].p) + ': ') + standWords(notFree[0].s, zone) : notFree.length + ' are not free'}</Block> : <Block color={TONE.green}>{free.length === 1 ? 'You are free' : free.length === 2 ? nameOf(others[0]) + ' is free' : 'All are free'}</Block>) : null}
          {any ? <Btn mark="new-save" gold disabled={busy || x.asks.length > 0} onClick={save}>{saveWords}</Btn> : <MiniBtn mark="new-form" onClick={function () { setForm(true); }}>Fill in a form</MiniBtn>}
          {any ? <MiniBtn mark="new-clear" onClick={clear}>✕</MiniBtn> : null}
        </div>
        {any ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, padding: '4px 14px 14px', borderTop: '1px solid ' + C.line, paddingTop: 14 }}>
            <div style={{ flex: '1 1 360px', minWidth: 0 }}>{card}{questions}{buttons}{fields}{foot}</div>
            {clashBox ? <div style={{ flex: '1 1 320px', minWidth: 0, maxWidth: 520 }}>{clashBox}</div> : null}
          </div>
        ) : null}
      </div>
    );
  }
  var sheet = (
    <div data-calendar="new-veil" onClick={function (e) { if (e.target === e.currentTarget && !any) { onClose(); } }} style={Object.assign({ position: 'fixed', zIndex: 970, background: 'rgba(0,0,0,0.78)', display: 'flex', padding: 12, boxSizing: 'border-box', overflow: 'auto' }, seen)}>
      <div ref={box} data-calendar="new" role="dialog" aria-modal="true" aria-label="New calendar entry" style={{ margin: 'auto', width: '100%', maxWidth: 620, background: '#000000', color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, fontFamily: SANS }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '12px 14px 4px' }}><span style={{ font: '700 24px/1.2 ' + SANS }}>New <span dir="rtl" lang="ar" style={{ fontSize: 17 }}>جديد</span></span><MiniBtn mark="new-close" onClick={onClose}>Close ✕</MiniBtn></div>
        <div style={{ padding: 14, paddingTop: 8 }}>
          <textarea {...input} rows={2} style={{ width: '100%', boxSizing: 'border-box', background: '#000000', color: C.text, border: '2px solid ' + C.gold, borderRadius: 2, padding: '10px 12px', font: '400 18px/1.45 ' + SANS, resize: 'vertical' }} />
          {hint}
          {any || Object.keys(over).length ? card : null}{any || Object.keys(over).length ? questions : <div style={gap}><MiniBtn mark="new-form" onClick={function () { setForm(true); }}>Fill in a form instead</MiniBtn></div>}
          {clashBox}{any || Object.keys(over).length ? buttons : null}{fields}{foot}
          {any || Object.keys(over).length ? <div style={{ position: 'sticky', bottom: -12, margin: '16px -14px -14px', padding: '10px 14px', background: '#000000', borderTop: '1px solid ' + C.line, display: 'flex' }}><Btn mark="new-save" gold flex="1 1 100%" disabled={busy || x.asks.length > 0} onClick={save} ar="احفظ">{saveWords}</Btn></div> : null}
        </div>
      </div>
    </div>
  );
  return mounted && typeof document !== 'undefined' && document.body ? createPortal(say(sheet), document.body) : null;
}
