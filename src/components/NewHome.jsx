'use client';
// New Home (Max 8 Dec 2026: "go for the redesign of the dashboard so I can see it"; preview approved the same day:
// https://claude.ai/artifact/8HuASuUmoUq4GGZnbYd8RJ). Shown ONLY when the super admin's "New menu" switch is ON — everyone else
// keeps today's Home, unchanged. Nothing on the old Home is removed: it stays one click away under "Show the rest of the old Home".
//   • ONE "Ask the Hub" box in place of the three photo cards: type, or press TALK (the mic is off until pressed, STOP ends it).
//     Answers and changes go through /api/ask with the person's own sign-in, so the AEX lock-down decides what they may see and do;
//     every change comes back as a "Check before I change anything" card and happens only on Yes.
//   • My work (the existing work feed, unchanged) first; on the side: Money today (only with the full
//     dashboard), my open tickets, and "Also here" shortcuts.
// Step 2 (v55.83-AFE, Max 8 Dec picked "Clickable answers + KPI strip"): tickets / invoices named in an answer become cards that open
// the record, and a number strip at the top (the work feed's own counts + late tickets).
// Look: the approved sharp black (25 Nov) — true black, square corners, one gold accent. Every colour is set inline (no light
// bg-*-50 classes the dark skin would wash out).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { TILE_HINTS } from '../lib/work-feed-plain';
import AskAnswer from './AskAnswer';
import { dropAnswer, keepAnswer, keptAnswer, readAnswer } from '../lib/ask-answer-view';

var C = { bg: '#000000', panel: '#0b0d10', panel2: '#14181d', line: '#303a46', line2: '#5a6573', text: '#ffffff', sub: '#c9d2dc', mute: '#8b97a6',
  gold: '#f5b800', red: '#ff5d5d', amber: '#ffb020', green: '#3ddc97', blue: '#6fb1ff' };
var LBL = { font: '700 10.5px Inter, "Segoe UI", sans-serif', letterSpacing: '.14em', textTransform: 'uppercase', color: C.mute };
var H2 = { font: '700 12px Inter, "Segoe UI", sans-serif', letterSpacing: '.14em', textTransform: 'uppercase', color: C.text, margin: 0,
  paddingBottom: 6, borderBottom: '2px solid ' + C.text, display: 'flex', justifyContent: 'space-between', alignItems: 'center' };
var GOLD_BTN = { background: C.gold, color: '#000', border: 0, borderRadius: 2, padding: '10px 16px', minHeight: 44, font: '700 12px Inter, sans-serif', letterSpacing: '.06em', textTransform: 'uppercase', cursor: 'pointer' };
var GHOST_BTN = { background: 'transparent', color: C.sub, border: '1px solid ' + C.line2, borderRadius: 2, padding: '8px 12px', minHeight: 36, font: '600 11.5px Inter, sans-serif', letterSpacing: '.04em', textTransform: 'uppercase', cursor: 'pointer' };
var MONO = '"JetBrains Mono", Consolas, monospace';
var MAX_RECORD_MS = 120000; // a recording stops by itself after 2 minutes

// ---------- pure helpers (exported for the tests) ----------
export function greetingFor(nowIso, name) {
  var h = 9;
  try { h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(new Date(nowIso || Date.now()))) % 24; } catch (e) { /* keep morning */ }
  var part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  var first = String(name || '').trim().split(/\s+/)[0];
  return first ? part + ', ' + first : part;
}
export function dateLine(nowIso) {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(nowIso || Date.now())); }
  catch (e) { return ''; }
}
// The "Try saying" chips. send:true asks at once (a question); send:false only fills the box (a change still needs the person's words).
// canUsa: the person has the USA books open (Max 30 Dec 2026: Ask the Hub answers from the USA records and the NT warehouse too)
export function tryChips(isSuper, canUsa) {
  if (isSuper) {
    return [
      { q: 'What is on my list today?', send: true },
      { q: 'What shipped from the NT warehouse last week?', send: true },
      { q: 'Which USA invoices are late?', send: true },
      { q: 'Show me the last order for ', label: 'Show me the last order for …', send: false },
      { q: 'Who signed in today?', send: true },
      { q: 'Which tickets are late?', send: true },
      { q: 'Open a ticket for ', label: 'Open a ticket for …', send: false },
    ];
  }
  return [
    { q: 'What is on my list today?', send: true },
    { q: 'Which of my tickets are late?', send: true },
  ].concat(canUsa ? [{ q: 'Show me the last order for ', label: 'Show me the last order for …', send: false }] : []).concat([
    { q: 'Remind me tomorrow at 9 to ', label: 'Remind me tomorrow at 9 to …', send: false },
    { q: 'Open a ticket for ', label: 'Open a ticket for …', send: false },
  ]);
}
// what the box says under the input, per state
export var STATUS = {
  idle: ['Off. It only listens after you press TALK.', C.mute],
  listening: ['Listening… press STOP when you finish.', C.red],
  transcribing: ['Writing down what you said…', C.amber],
  thinking: ['Looking it up…', C.amber],
  answer: ['Answer below. Nothing was changed.', C.green],
  confirm: ['Waiting for your Yes. Nothing has changed yet.', C.amber],
  done: ['Done and recorded in the audit log.', C.green],
  refused: ['Stopped: outside your access. Nothing was changed.', C.red],
  error: ['Something went wrong — nothing was changed.', C.red],
};
// the answer text without the markdown stars the AI sometimes adds
export function plainAnswer(t) { return String(t || '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/^#+\s*/gm, '').trim(); }
export function resultState(status, data) {
  if (status === 403 || (data && data.action_result === 'refused')) { return 'refused'; }
  if (status >= 400 || (data && (data.action_result === 'failed' || data.action_result === 'not_done'))) { return 'failed'; }
  return 'done';
}

// Clickable answers (v55.83 step 2, Max 8 Dec): the tickets and invoices an answer names become cards that open the record.
// Cards are matched ONLY against the lists this person's own screens already loaded (their visible tickets; invoices only when
// they can open Sales), so a card never shows anything the screens would not. The answer text itself is unchanged.
function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function firstAt(text, re) { var m = re.exec(text); return m ? m.index : -1; }
export var MAX_CARDS = 8;
export function answerCards(text, tickets, invoices) {
  var src = String(text || '');
  if (!src) { return []; }
  var low = src.toLowerCase();
  var found = []; var seen = {};
  (Array.isArray(tickets) ? tickets : []).forEach(function (t) {
    var n = t && t.ticket_number ? String(t.ticket_number).trim() : '';
    if (n.length < 3 || seen['t:' + n.toLowerCase()] || low.indexOf(n.toLowerCase()) < 0) { return; }
    var at = firstAt(src, new RegExp('(^|[^A-Za-z0-9-])' + escRe(n) + '(?![A-Za-z0-9-])', 'i'));
    if (at < 0) { return; }
    seen['t:' + n.toLowerCase()] = 1; found.push({ kind: 'ticket', at: at, key: 't:' + n, ticket: t });
  });
  (Array.isArray(invoices) ? invoices : []).forEach(function (v) {
    var n = v && v.order_number != null ? String(v.order_number).trim() : '';
    if (n.length < 3 || seen['i:' + n.toLowerCase()] || low.indexOf(n.toLowerCase()) < 0) { return; }
    // A number on its own could be an amount or a weight, so a plain-digit order number counts only after "order", "invoice",
    // "inv" or "#". An order number with letters (e.g. ORD-77) counts on its own.
    var re = /^\d+$/.test(n)
      ? new RegExp('(order|invoice|inv\\.?|#)\\s*(no\\.?|number|#)?\\s*:?\\s*#?' + escRe(n) + '(?![0-9])', 'i')
      : new RegExp('(^|[^A-Za-z0-9-])' + escRe(n) + '(?![A-Za-z0-9-])', 'i');
    var at = firstAt(src, re);
    if (at < 0) { return; }
    seen['i:' + n.toLowerCase()] = 1; found.push({ kind: 'invoice', at: at, key: 'i:' + n, invoice: v });
  });
  return found.sort(function (a, b) { return a.at - b.at; }).slice(0, MAX_CARDS);
}
export function ticketLate(t, todayIso) {
  if (!t || !t.due_date) { return false; }
  var st = String(t.status || '');
  return st !== 'Closed' && st !== 'Resolved' && String(t.due_date).substring(0, 10) < String(todayIso || new Date().toISOString()).substring(0, 10);
}
function money(n, fmt) {
  var x = Number(n || 0);
  if (typeof fmt === 'function') { try { return fmt(x); } catch (e) { /* fall back */ } }
  return x.toLocaleString('en-US', { maximumFractionDigits: 0 });
}
export function AnswerCards(props) {
  var cards = Array.isArray(props.cards) ? props.cards : [];
  if (!cards.length) { return null; }
  var today = new Date().toISOString();
  return (
    <div data-ask-hub="cards" style={{ display: 'grid', gap: 6 }}>
      <div style={LBL}>{cards.length === 1 ? 'Open it' : 'Open any of these'}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 6 }}>
        {cards.map(function (c) {
          var isT = c.kind === 'ticket';
          var t = c.ticket || {}; var v = c.invoice || {};
          var late = isT && (t.late === true || ticketLate(t, today));
          var owed = !isT && Number(v.outstanding || 0) > 0.005;
          var edge = isT ? (late ? C.red : C.gold) : (owed ? C.amber : C.green);
          var onClick = isT ? function () { if (props.onOpenTicket) { props.onOpenTicket(t); } } : function () { if (props.onOpenInvoice) { props.onOpenInvoice(v); } };
          return (
            <button key={c.key} type="button" data-card={c.kind} onClick={onClick}
              style={{ textAlign: 'left', background: C.panel, border: '1px solid ' + C.line, borderLeft: '4px solid ' + edge, borderRadius: 0, padding: '10px 12px', color: C.text, cursor: 'pointer', display: 'grid', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                <span style={{ fontFamily: MONO, fontWeight: 700, color: C.gold, fontSize: 12.5 }}>{isT ? (t.ticket_number || 'TICKET') : 'INVOICE ' + (v.order_number || '')}</span>
                {isT && late && <Tag c={C.red}>LATE</Tag>}
                {!isT && <Tag c={owed ? C.amber : C.green}>{owed ? 'OPEN' : 'PAID'}</Tag>}
              </div>
              <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isT ? (t.title || '') : (v.customer_name || '')}</div>
              <div style={{ fontSize: 12, color: C.sub }}>
                {isT
                  ? [t.status || '', t.due_date ? 'due ' + String(t.due_date).substring(0, 10) : '', t.assignee || ''].filter(Boolean).join(' · ')
                  : [v.invoice_date ? String(v.invoice_date).substring(0, 10) : '', owed ? 'open ' + money(v.outstanding, props.fmtMoney) : 'total ' + money(v.total_amount, props.fmtMoney)].filter(Boolean).join(' · ')}
              </div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: C.gold, letterSpacing: '.06em', textTransform: 'uppercase' }}>Open →</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// The number strip at the top (v55.83 step 2): the work feed's own counts (the feed reports them; nothing is counted twice) plus
// late tickets. While the feed reads, its tiles show …; with no feed for this person they are left out, never shown as 0.
// lateTickets: a number, null = no tile, 'loading' = still being read (…)
export function stripTiles(counts, lateTickets) {
  var tiles = [];
  if (counts && counts.loading) {
    [['todo', 'To do'], ['stuck', 'Stuck'], ['pay', 'Bills not paid']].forEach(function (x) { tiles.push({ key: x[0], label: x[1], n: '…', color: C.mute, hint: TILE_HINTS[x[0]], go: 'feed' }); });
  } else if (counts) {
    tiles.push({ key: 'todo', label: 'To do', n: Number(counts.todo || 0), color: Number(counts.todo || 0) ? C.text : C.green, hint: TILE_HINTS.todo, go: 'feed' });
    tiles.push({ key: 'stuck', label: 'Stuck', n: Number(counts.stuck || 0), color: Number(counts.stuck || 0) ? C.red : C.green, hint: TILE_HINTS.stuck, go: 'feed' });
    tiles.push({ key: 'pay', label: 'Bills not paid', n: Number(counts.pay || 0), color: Number(counts.pay || 0) ? C.amber : C.green, hint: TILE_HINTS.pay, go: 'feed' });
  }
  if (lateTickets === 'loading') {
    tiles.push({ key: 'late', label: 'Late tickets', n: '…', color: C.mute, hint: 'Your open tickets past their due date', go: 'tickets' });
  } else if (lateTickets != null) {
    tiles.push({ key: 'late', label: 'Late tickets', n: Number(lateTickets || 0), color: Number(lateTickets || 0) ? C.red : C.green, hint: 'Your open tickets past their due date', go: 'tickets' });
  }
  return tiles;
}
function NumberStrip(props) {
  var tiles = stripTiles(props.counts, props.lateTickets);
  if (!tiles.length) { return null; }
  return (
    <div data-new-home="strip" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 2, border: '1px solid ' + C.line, background: C.line }}>
      {tiles.map(function (t) {
        return (
          <button key={t.key} type="button" data-tile={t.key} title={t.hint} aria-label={t.label + ': ' + t.n + ' — ' + t.hint} onClick={function () { if (props.onGo) { props.onGo(t.go); } }}
            style={{ textAlign: 'left', background: C.panel, border: 0, borderTop: '3px solid ' + t.color, borderRadius: 0, padding: '12px 14px', color: C.text, cursor: 'pointer' }}>
            <div style={LBL}>{t.label}</div>
            <div style={{ font: '700 34px/1.05 "Space Grotesk", Inter, sans-serif', color: t.color, marginTop: 4 }}>{t.n}</div>
          </button>
        );
      })}
    </div>
  );
}

function Tag(props) {
  return <span style={{ fontFamily: MONO, fontSize: 10.5, fontWeight: 700, letterSpacing: '.06em', padding: '2px 8px', background: props.c, color: '#000', whiteSpace: 'nowrap' }}>{props.children}</span>;
}

// ---------- Ask the Hub ----------
export function AskHubBox(props) {
  var isSuper = props.isSuperAdmin === true;
  var myId = props.userId || null;
  // coming back from a record that an answer opened: the answer still stands here
  var [was] = useState(function () { return keptAnswer(myId); });
  var [text, setText] = useState('');
  var [mode, setMode] = useState(was ? 'answer' : 'idle');
  var [asked, setAsked] = useState(was ? was.asked : '');
  var [answer, setAnswer] = useState(was ? was.answer : '');
  var [facts, setFacts] = useState(was ? was.facts : null); // { tables, links, lookedIn } when the answer came from look-ups
  var [steps, setSteps] = useState([]); // what is being read right now, in plain words
  var [pending, setPending] = useState([]); // [{ pid, action, summary, state, result }]
  var [history, setHistory] = useState(was ? was.history : []); // [{ role: 'user'|'ai', text }] — the last few turns, sent for context
  var [micNote, setMicNote] = useState('');
  var recRef = useRef(null); var chunksRef = useRef([]); var streamRef = useRef(null); var timerRef = useRef(null);
  var inputRef = useRef(null);
  var cards = useMemo(function () { return answer && mode !== 'refused' && mode !== 'error' ? answerCards(answer, props.cardTickets, facts ? [] : props.cardInvoices) : []; }, [answer, mode, facts, props.cardTickets, props.cardInvoices]); // an answer from look-ups opens its own records: a USA number never opens an Egypt invoice

  useEffect(function () { return function () { stopTracks(); if (timerRef.current) { clearTimeout(timerRef.current); } }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function stopTracks() {
    try { if (streamRef.current) { streamRef.current.getTracks().forEach(function (t) { t.stop(); }); } } catch (e) { /* already stopped */ }
    streamRef.current = null;
  }
  function toPending(list) {
    return (Array.isArray(list) ? list : []).filter(function (p) { return p && p.action; }).map(function (p, i) {
      return { pid: Date.now() + '-' + i, action: p.action, summary: p.summary || p.label || 'Change', state: 'waiting', result: '' };
    });
  }

  async function ask(q) {
    var question = String(q || '').trim();
    if (!question || mode === 'thinking') { return; }
    setAsked(question); setAnswer(''); setFacts(null); setSteps([]); setPending([]); setMode('thinking'); setText(''); dropAnswer(myId);
    try {
      var res = await hubFetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: question, history: history.slice(-8), userId: myId, progress: true, tables: true }) });
      var got = await readAnswer(res, function (t) { setSteps(function (l) { return l[l.length - 1] === t ? l : l.concat([t]).slice(-5); }); });
      res = got; var data = got.data;
      var a = plainAnswer(data.answer || (res.ok ? '' : 'The Hub could not answer right now.'));
      var p = toPending(data.pending_actions);
      var f = Array.isArray(data.tables) ? { tables: data.tables, links: data.links || {}, lookedIn: data.looked_in || [] } : null;
      var h2 = history.concat([{ role: 'user', text: question }, { role: 'ai', text: data.answer_text ? plainAnswer(data.answer_text) : a }]).slice(-10);
      setAnswer(f ? String(data.answer || '') : a); setFacts(f); setPending(p); setHistory(h2);
      if (res.ok && f && !p.length) { keepAnswer(myId, { asked: question, answer: String(data.answer || ''), facts: f, history: h2 }); }
      setMode(!res.ok ? 'error' : data.action_result === 'refused' ? 'refused' : p.length ? 'confirm' : 'answer');
    } catch (e) { setAnswer('The Hub could not be reached. Check the connection and try again.'); setMode('error'); }
  }

  function setP(pid, patch) { setPending(function (list) { return list.map(function (p) { return p.pid === pid ? Object.assign({}, p, patch) : p; }); }); }
  async function answerPending(p, yes) {
    if (p.state !== 'waiting') { return; }
    if (!yes) { setP(p.pid, { state: 'cancelled', result: 'Cancelled — nothing was changed.' }); setMode('answer'); return; }
    setP(p.pid, { state: 'busy' });
    try {
      var res = await hubFetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: p.action, userId: myId }) });
      var data = {}; try { data = await res.json(); } catch (eJ) { data = {}; }
      var st = resultState(res.status, data);
      setP(p.pid, { state: st, result: plainAnswer(data.answer || (st === 'done' ? 'Done.' : 'Not done.')) });
      var more = toPending(data.pending_actions);
      if (more.length) { setPending(function (list) { return list.concat(more); }); setMode('confirm'); }
      else { setMode(st === 'done' ? 'done' : st === 'refused' ? 'refused' : 'error'); }
    } catch (e) { setP(p.pid, { state: 'failed', result: 'The Hub could not be reached — nothing was changed.' }); setMode('error'); }
  }

  async function startTalk() {
    setMicNote('');
    if (typeof window === 'undefined' || !navigator.mediaDevices || typeof window.MediaRecorder === 'undefined') {
      setMicNote('This browser cannot record. Type your question instead.'); return;
    }
    try {
      var stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream; chunksRef.current = [];
      var rec = new window.MediaRecorder(stream);
      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) { chunksRef.current.push(ev.data); } };
      rec.onstop = function () { finishTalk(rec.mimeType || 'audio/webm'); };
      recRef.current = rec; rec.start();
      setMode('listening');
      timerRef.current = setTimeout(function () { stopTalk(); }, MAX_RECORD_MS);
    } catch (e) {
      stopTracks();
      setMicNote('The microphone is blocked. Allow it in the browser (the lock icon next to the address), or type instead.');
    }
  }
  function stopTalk() {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    try { if (recRef.current && recRef.current.state !== 'inactive') { recRef.current.stop(); } } catch (e) { /* already stopped */ }
  }
  async function finishTalk(type) {
    stopTracks();
    var blob = new Blob(chunksRef.current, { type: type });
    chunksRef.current = []; recRef.current = null;
    if (!blob.size) { setMode('idle'); setMicNote('Nothing was heard. Press TALK and speak, then STOP.'); return; }
    setMode('transcribing');
    try {
      var form = new FormData();
      var ext = type.indexOf('mp4') >= 0 ? 'mp4' : type.indexOf('ogg') >= 0 ? 'ogg' : 'webm';
      form.append('audio', blob, 'recording.' + ext);
      form.append('language', props.lang === 'ar' ? 'ar' : 'en');
      var res = await hubFetch('/api/transcribe', { method: 'POST', body: form });
      var data = {}; try { data = await res.json(); } catch (eJ) { data = {}; }
      var heard = String((data && data.text) || '').trim();
      if (!res.ok || !heard) {
        setMode('idle');
        setMicNote(res.status === 401 ? 'Your sign-in expired. Refresh the page and sign in again.' : 'I could not make out the words. Try again, or type it.');
        return;
      }
      ask(heard);
    } catch (e) { setMode('idle'); setMicNote('The recording could not be sent. Type your question instead.'); }
  }

  var st = STATUS[mode] || STATUS.idle;
  var busy = mode === 'thinking' || mode === 'transcribing';
  var listening = mode === 'listening';
  return (
    <section aria-label="Ask the Hub" data-ask-hub="box" style={{ border: '2px solid ' + C.gold, background: '#050607' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 16px', borderBottom: '1px solid ' + C.line }}>
        <div style={{ font: '700 13px Inter, sans-serif', letterSpacing: '.16em', textTransform: 'uppercase', color: C.text }}>Ask the Hub</div>
        <div style={{ fontSize: 12.5, color: C.sub }}>{isSuper ? 'Super admin: sees everything — always asks before a change' : 'Answers only from screens you can open — always asks before a change'}</div>
      </div>

      <div style={{ display: 'flex', gap: 12, alignItems: 'stretch', padding: 16, flexWrap: 'wrap' }}>
        {listening ? (
          <button type="button" onClick={stopTalk} aria-label="Stop listening" style={{ width: 76, minHeight: 76, border: 0, borderRadius: 2, background: C.red, color: '#000', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, font: '700 10.5px Inter, sans-serif', letterSpacing: '.1em', cursor: 'pointer' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" fill="#000" /></svg>STOP
          </button>
        ) : (
          <button type="button" onClick={startTalk} disabled={busy} aria-label="Start talking" style={{ width: 76, minHeight: 76, border: 0, borderRadius: 2, background: busy ? C.line2 : C.gold, color: '#000', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, font: '700 10.5px Inter, sans-serif', letterSpacing: '.1em', cursor: busy ? 'default' : 'pointer' }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2.2" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>TALK
          </button>
        )}
        <div style={{ flex: '1 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <form onSubmit={function (e) { e.preventDefault(); ask(text); }} style={{ display: 'flex' }}>
            <label htmlFor="ask-hub-input" style={{ position: 'absolute', left: -9999 }}>Ask or tell the Hub</label>
            <input id="ask-hub-input" ref={inputRef} type="text" value={text} onChange={function (e) { setText(e.target.value); }} disabled={listening}
              placeholder={listening ? 'Listening…' : 'Type a question or a job… or press TALK'}
              style={{ flex: 1, minWidth: 0, background: C.panel, border: '1px solid ' + C.line2, borderRight: 0, borderRadius: '2px 0 0 2px', padding: '12px 14px', color: C.text, font: '15px Inter, sans-serif', outline: 'none' }} />
            <button type="submit" disabled={busy || listening || !text.trim()} style={Object.assign({}, GOLD_BTN, { borderRadius: '0 2px 2px 0', opacity: busy || listening || !text.trim() ? 0.55 : 1 })}>Ask</button>
          </form>
          <div data-ask-hub="status" style={{ fontSize: 12.5, color: st[1], fontWeight: 600 }}>{st[0]}</div>
          {micNote && <div style={{ fontSize: 12.5, color: C.amber }}>{micNote}</div>}
        </div>
      </div>

      {listening && (
        <div style={{ margin: '0 16px 16px', padding: '14px 16px', background: '#3a1114', borderLeft: '4px solid ' + C.red }}>
          <div style={Object.assign({}, LBL, { color: '#ffb3b3' })}>Hearing you — press STOP when you are done</div>
          <div style={{ fontSize: 12.5, color: '#ffcfcf', marginTop: 6 }}>Nothing is kept until you stop. It never turns on by itself, and stops after 2 minutes.</div>
        </div>
      )}

      {mode === 'idle' && !asked && (
        <div style={{ padding: '0 16px 16px' }}>
          <div style={Object.assign({}, LBL, { marginBottom: 8 })}>Try saying</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {tryChips(isSuper, props.canUsa === true).map(function (t) {
              return (
                <button key={t.q} type="button" onClick={function () { if (t.send) { ask(t.q); } else { setText(t.q); try { inputRef.current && inputRef.current.focus(); } catch (e) { /* no focus */ } } }}
                  style={{ background: C.panel, color: '#e6ecf2', border: '1px solid ' + C.line, borderRadius: 2, padding: '8px 12px', minHeight: 36, font: '500 13px Inter, sans-serif', textAlign: 'left', cursor: 'pointer' }}>{t.label || t.q}</button>
              );
            })}
          </div>
        </div>
      )}

      {asked && (
        <div style={{ padding: '0 16px 16px', display: 'grid', gap: 10 }}>
          <div style={{ fontSize: 13, color: C.mute }}>You asked: <span style={{ color: C.text }}>“{asked}”</span></div>
          {mode === 'thinking' && (
            <div data-ask-hub="steps" aria-live="polite" style={{ fontSize: 15, color: C.sub, display: 'grid', gap: 4 }}>
              {steps.length === 0 && <div>Looking it up…</div>}
              {steps.map(function (t, i) { var now = i === steps.length - 1; return <div key={i + t} style={{ color: now ? C.text : C.mute, borderLeft: '3px solid ' + (now ? C.gold : C.line), paddingLeft: 10 }}>{t}{now ? '…' : ''}</div>; })}
            </div>
          )}
          {answer && facts && <div data-ask-hub="answer"><AskAnswer answer={answer} tables={facts.tables} links={facts.links} lookedIn={facts.lookedIn} onOpenRecord={props.onOpenRecord} /></div>}
          {answer && !facts && (
            <div data-ask-hub="answer" style={{ font: '500 15.5px/1.5 Inter, sans-serif', color: mode === 'refused' ? '#ffb3b3' : C.text, whiteSpace: 'pre-wrap', background: mode === 'refused' ? '#3a1114' : 'transparent', border: mode === 'refused' ? '2px solid ' + C.red : 0, padding: mode === 'refused' ? '12px 16px' : 0 }}>{answer}</div>
          )}
          {cards.length > 0 && <AnswerCards cards={cards} onOpenTicket={props.onOpenTicket} onOpenInvoice={props.onOpenInvoice} fmtMoney={props.fmtMoney} />}
          {pending.length > 0 && (
            <div data-ask-hub="confirm" style={{ border: '2px solid ' + C.amber, background: C.panel }}>
              <div style={{ background: C.amber, color: '#000', padding: '8px 14px', font: '700 12px Inter, sans-serif', letterSpacing: '.12em', textTransform: 'uppercase' }}>Check before I change anything</div>
              {pending.map(function (p) {
                var stText = p.state === 'done' ? 'DONE' : p.state === 'refused' ? 'NOT ALLOWED' : p.state === 'failed' ? 'NOT DONE' : p.state === 'cancelled' ? 'CANCELLED' : p.state === 'busy' ? 'WORKING…' : '';
                var stCol = p.state === 'done' ? C.green : p.state === 'refused' || p.state === 'failed' ? C.red : C.line2;
                return (
                  <div key={p.pid} style={{ padding: '10px 14px', borderTop: '1px solid ' + C.line }}>
                    <div style={{ color: C.text, fontSize: 14, fontWeight: 600, lineHeight: 1.45 }}>{p.summary}</div>
                    {p.state === 'waiting' ? (
                      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                        <button type="button" onClick={function () { answerPending(p, true); }} style={GOLD_BTN}>Yes, do it</button>
                        <button type="button" onClick={function () { answerPending(p, false); }} style={Object.assign({}, GHOST_BTN, { minHeight: 44 })}>No, cancel</button>
                      </div>
                    ) : (
                      <div style={{ marginTop: 6, display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                        {stText && <Tag c={stCol}>{stText}</Tag>}
                        {p.result && <span style={{ color: C.sub, fontSize: 13, whiteSpace: 'pre-wrap' }}>{p.result}</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {!busy && (
            <div>
              <button type="button" onClick={function () { setAsked(''); setAnswer(''); setFacts(null); dropAnswer(myId); setPending([]); setMode('idle'); }} style={GHOST_BTN}>Ask something else</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---------- the page ----------
export default function NewHome(props) {
  var up = props.userProfile || {};
  var isSuper = props.isSuperAdmin === true;
  var nowIso = new Date().toISOString();
  var tickets = Array.isArray(props.myTickets) ? props.myTickets : [];
  return (
    <div data-new-home="on" style={{ background: C.bg, color: C.text, font: '14px/1.5 Inter, "Segoe UI", system-ui, sans-serif', padding: '18px 4px 24px', marginBottom: 16, display: 'grid', gap: 22 }}>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&family=Space+Grotesk:wght@600;700&display=swap" />
      <div>
        <h1 style={{ font: '700 30px/1.1 "Space Grotesk", Inter, sans-serif', letterSpacing: '-.02em', margin: 0, color: C.text }}>{greetingFor(nowIso, up.name)}</h1>
        <p style={{ color: C.sub, margin: '6px 0 0' }}>{dateLine(nowIso)}. Your list first, then ask the Hub anything.</p>
      </div>

      <NumberStrip counts={props.feedCounts || null} lateTickets={props.ticketsLoading === true ? 'loading' : props.myTickets ? tickets.filter(function (t) { return t && t.late; }).length : null} onGo={function (go) {
        if (go === 'tickets') { if (props.onOpenTickets) { props.onOpenTickets(); } return; }
        try { var el = document.getElementById('new-home-feed'); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } catch (e) { /* no scroll */ }
      }} />

      <AskHubBox userId={up.id} isSuperAdmin={isSuper} lang={props.lang} cardTickets={props.cardTickets} cardInvoices={props.cardInvoices}
        onOpenTicket={props.onOpenTicket} onOpenInvoice={props.onOpenInvoice} fmtMoney={props.fmtMoney} onOpenRecord={props.onOpenRecord} canUsa={props.canUsa} />

      {props.calendar || null}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 22, alignItems: 'flex-start' }}>
        <div id="new-home-feed" style={{ flex: '999 1 520px', minWidth: 0, scrollMarginTop: 12 }}>{props.workFeed}</div>

        <aside style={{ flex: '1 1 280px', minWidth: 0, display: 'grid', gap: 22 }}>

          {Array.isArray(props.money) && props.money.length > 0 && (
            <section>
              <h2 style={H2}>Money today</h2>
              <div style={{ display: 'grid', gap: 2, marginTop: 2 }}>
                {props.money.map(function (m) {
                  return (
                    <button key={m.label} type="button" onClick={m.onClick} style={{ textAlign: 'left', background: C.panel, border: '1px solid ' + C.line, borderRadius: 0, padding: '10px 12px', cursor: m.onClick ? 'pointer' : 'default', color: C.text }}>
                      <div style={LBL}>{m.label}</div>
                      <div style={{ font: '700 24px "Space Grotesk", Inter, sans-serif', color: m.color || C.text }}>{m.value}</div>
                      {m.sub && <div style={{ fontSize: 12, color: C.mute }}>{m.sub}</div>}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section>
            <h2 style={H2}>My tickets <span style={{ fontWeight: 600, letterSpacing: '.06em', color: C.sub }}>{tickets.length ? tickets.length + ' open' : ''}</span></h2>
            <div style={{ border: '1px solid ' + C.line, borderTop: 0 }}>
              {tickets.length === 0 && <div style={{ padding: '8px 12px', background: C.panel, color: C.mute, fontSize: 13 }}>{props.ticketsLoading === true ? 'Reading your tickets…' : 'No open tickets on you.'}</div>}
              {tickets.slice(0, 6).map(function (t) {
                return (
                  <button key={t.id} type="button" onClick={function () { if (props.onOpenTicket) { props.onOpenTicket(t); } }}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', background: C.panel, border: 0, borderBottom: '1px solid ' + C.line, color: C.text, fontSize: 13.5, cursor: 'pointer' }}>
                    <span style={{ fontFamily: MONO, color: C.gold, fontWeight: 700 }}>{t.ticket_number || 'TICKET'}</span>{' '}{t.title}
                    {t.late && <span style={{ marginLeft: 8 }}><Tag c={C.red}>LATE</Tag></span>}
                  </button>
                );
              })}
              {tickets.length > 6 && props.onOpenTickets && (
                <button type="button" onClick={props.onOpenTickets} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', background: C.panel2, border: 0, color: C.gold, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>All {tickets.length} tickets →</button>
              )}
            </div>
          </section>

          <section>
            <h2 style={H2}>Also here</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {(props.also || []).map(function (a) {
                return <button key={a.label} type="button" onClick={a.onClick} style={GHOST_BTN}>{a.label}</button>;
              })}
            </div>
          </section>
        </aside>
      </div>

      <div style={{ borderTop: '1px solid ' + C.line, paddingTop: 12 }}>
        <button type="button" data-new-home="old-toggle" onClick={props.onToggleOldHome} style={GHOST_BTN}>
          {props.oldHomeOpen ? 'Hide the rest of the old Home ▴' : 'Show the rest of the old Home ▾'}
        </button>
        <span style={{ marginLeft: 10, fontSize: 12, color: C.mute }}>Everything that was on Home is still there: announcements, reminders, calendar, voicemails, charts, Nadia / Jenna / Sara.</span>
      </div>
    </div>
  );
}
