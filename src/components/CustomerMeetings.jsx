'use client';
// v55.83-ALU — the meetings, visits and calls with one customer, on that customer's own page (Max 28 Dec 2026, step 3): what comes, what was, how it
// ended, and what was written down there. Read from the calendar itself each time; nothing is copied. A repeating one that is to come stands once.
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, AR, TONE, Block, MiniBtn } from './chat-look';
import { supabase } from '../lib/supabase';
import { customerEntries, resultOf } from '../lib/calendar-results';
import { KIND_WORD, NOTE_OUT, peopleOf, reasonWords, repeatWords, saidNo } from '../lib/calendar-rules';
import { dayWords, whenWords } from '../lib/meeting-clock';

var SMALL = { font: '400 13.5px/1.45 ' + SANS, color: C.sub, overflowWrap: 'anywhere' }; var FIRST = 5;
var NOTE_WORD = { decision: ['Decision', C.gold], action_item: ['Action', TONE.blue] };

// n = goes up when something may have changed in the calendar: read again. onOpen(id) = that entry alone.
export default function CustomerMeetings({ customerId, users, n, onOpen }) {
  var [rows, setRows] = useState(null); var [notes, setNotes] = useState({}); var [wrong, setWrong] = useState(false); var [many, setMany] = useState(FIRST); var [full, setFull] = useState({}); var who = useRef(customerId); who.current = customerId;
  var read = function () {
    var id = customerId; if (!id) { return; } var all = [];
    var page = function (from) {
      return supabase.from('calendar_events').select('*').eq('customer_id', id).in('event_type', ['meeting', 'visit', 'call']).order('event_date', { ascending: false }).order('id').range(from, from + 999).then(function (r) {
        if (!r || r.error) { throw new Error('read'); } all = all.concat(r.data || []); return (r.data || []).length === 1000 && from < 9000 ? page(from + 1000) : all;
      });
    };
    page(0).then(function (list) {
      if (who.current !== id) { return null; } setWrong(false); setRows(list);
      var with1 = customerEntries(list, Date.now()); var ids = with1.past.concat(with1.next).filter(function (e) { return e.notes_count > 0; }).map(function (e) { return e.id; }).slice(0, 150); if (!ids.length) { setNotes({}); return null; }
      return supabase.from('meeting_notes').select('id, event_id, author_id, note_text, note_kind, is_completed, created_at').in('event_id', ids).order('created_at', { ascending: true }).limit(1000).then(function (r) {
        if (who.current !== id || !r || r.error) { return; } var by = {}; (r.data || []).forEach(function (x) { if (x.note_text !== NOTE_OUT) { (by[x.event_id] = by[x.event_id] || []).push(x); } }); setNotes(by);
      });
    }).catch(function () { if (who.current === id) { setWrong(true); setRows(function (o) { return o || []; }); } });
  };
  useEffect(function () { setRows(null); setNotes({}); setMany(FIRST); setFull({}); }, [customerId]);
  useEffect(read, [customerId, n]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows) { return null; } var now = Date.now(); var l = customerEntries(rows, now); if (!wrong && !l.next.length && !l.past.length) { return null; }
  var nameOf = function (id) { var u = (users || []).filter(function (x) { return x && x.id === id; })[0]; return u ? u.name : 'Somebody'; };
  var held = l.past.filter(function (e) { return e.completed; }); var last = held[0];
  var line = function (e) {
    var r = resultOf(e, now); var its = notes[e.id] || []; var show = full[e.id] ? its : its.slice(-3); var there = peopleOf(e).filter(function (p) { return !saidNo(e, p); }).map(nameOf).join(', '); var why = r.key === 'not' ? e.not_held_reason : r.key === 'off' ? reasonWords(e) : '';
    return (
      <div key={e.id} data-customer-meetings="entry" data-result={r.key} style={{ borderTop: '1px solid ' + C.line, padding: '11px 0' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ minWidth: 0, flex: '1 1 0' }}>
            <div dir="auto" style={{ font: '700 15px/1.35 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{e.title}</div>
            <div style={{ font: '400 13.5px/1.45 ' + SANS, color: C.body }}>{(KIND_WORD[e.event_type] || 'Entry') + ' · ' + whenWords(e)}{r.key === 'plan' && e.series_id ? ' · ' + repeatWords(e).toLowerCase() : ''}</div>
            <div dir="auto" style={SMALL}>{[there, e.location].filter(Boolean).join(' · ')}</div>
            <div style={{ marginTop: 6 }}><Block color={TONE[r.tone]} mark="customer-result">{r.label}</Block></div>
            {why ? <div dir="auto" style={Object.assign({}, SMALL, { color: C.body, marginTop: 4 })}>Why: {why}</div> : null}
          </div>
          {onOpen ? <MiniBtn mark="customer-open" gold onClick={function () { onOpen(e.id); }}>Open</MiniBtn> : null}
        </div>
        {show.map(function (x) { var k = NOTE_WORD[x.note_kind]; return <div key={x.id} data-customer-meetings="note" style={{ borderLeft: '3px solid ' + (k ? k[1] : C.line2), paddingLeft: 10, marginTop: 8 }}><span style={{ font: '700 12.5px/1.4 ' + SANS, color: k ? k[1] : C.sub }}>{(k ? k[0] + ' · ' : '') + nameOf(x.author_id)}</span><div dir="auto" style={{ font: '400 14px/1.45 ' + SANS, color: C.body, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{!full[e.id] && x.note_text.length > 280 ? x.note_text.substring(0, 280) + '…' : x.note_text}</div></div>; })}
        {!full[e.id] && (its.length > show.length || its.some(function (x) { return x.note_text.length > 280; })) ? <div style={{ marginTop: 8 }}><MiniBtn mark="customer-notes" onClick={function () { setFull(Object.assign({}, full, { [e.id]: true })); }}>All {its.length === 1 ? 'of it' : its.length + ' notes'}</MiniBtn></div> : null}
      </div>
    );
  };
  return (
    <section data-customer-meetings="on" aria-label="Meetings and visits" style={{ background: C.panel, color: C.text, border: '1px solid ' + C.line2, borderRadius: 2, padding: 14, marginBottom: 12, fontFamily: SANS }}>
      <h3 style={{ margin: '0 0 4px', font: '700 17px/1.3 ' + SANS, color: C.text }}>Meetings, visits and calls <span dir="rtl" lang="ar" style={{ font: '600 14px ' + AR, color: C.sub }}>اجتماعات وزيارات ومكالمات</span></h3>
      {wrong ? <div role="alert" style={{ font: '700 14px/1.45 ' + SANS, color: C.amber, margin: '6px 0' }}>They could not be read. Open this page again in a minute.</div> : <div data-customer-meetings="last" style={Object.assign({}, SMALL, { marginBottom: 8 })}>{last ? 'The last one that took place: ' + dayWords(last.event_date) + '.' : 'None took place yet.'}{held.length > 1 ? ' ' + held.length + ' in all.' : ''}</div>}
      {l.next.length ? <div data-customer-meetings="next"><div style={{ font: '700 13px/1.4 ' + SANS, color: C.gold, margin: '8px 0 4px' }}>To come</div>{l.next.slice(0, 5).map(line)}{l.next.length > 5 ? <div style={SMALL}>and {l.next.length - 5} more in the calendar</div> : null}</div> : null}
      {l.past.length ? <div data-customer-meetings="past"><div style={{ font: '700 13px/1.4 ' + SANS, color: C.gold, margin: '10px 0 4px' }}>Before</div>{l.past.slice(0, many).map(line)}
        {l.past.length > many ? <div style={{ marginTop: 6 }}><MiniBtn mark="customer-more" onClick={function () { setMany(many + 20); }}>{l.past.length - many} older</MiniBtn></div> : null}</div> : null}
    </section>
  );
}
