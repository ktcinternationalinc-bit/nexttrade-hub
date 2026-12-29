'use client';
// v55.83-AKF — search in Messages (Max 25 Dec 2026: "a search engine that we can search for certain keywords or search for certain
// people that we sent it to ... a really intuitive search engine that we can find certain topics, agreements, whatever the case is").
// One box on top of Messages, a Person button and a Date button. The found word is marked; pressing a result opens the conversation AT that
// message. It only reads: nothing counts as opened there. The Hub server decides what a person may find (/api/chats, action find).
import React, { useEffect, useRef, useState } from 'react';
import { FIND_WAIT_MS, FIND_DATES, canFind, findDates, markParts, findDone } from '../lib/chat-find';
import { newestLine, mergeLines } from '../lib/chats';
import { wordsOfLine, linksEnding } from '../lib/chat-files'; // v55.83-AKK
import { LineFiles } from './ChatFiles';
import { C, SANS, AR, LBL, Block, Btn, MiniBtn, Wrong, FIELD, peopleWords } from './chat-look';
import { RemovedNote } from './ChatDelete'; // v55.83-AMF
import { REMOVED, CHAT_GONE_WORDS } from '../lib/chat-removed';

export var FIND_WIDE_PX = 1000; // from this width on, results and the message stand side by side
function isWide() { return typeof window !== 'undefined' && Number(window.innerWidth) >= FIND_WIDE_PX; }

// Everything the search knows, kept while Messages is open or closed (never saved). call = the page's door to /api/chats.
// open(chatId) = show that conversation as it is now.
export function useFind(callRef, myId) {
  var EMPTY = { text: '', person: '', pick: '', first: '', last: '' };
  var [q, setQ] = useState(EMPTY);
  var [res, setRes] = useState(null);       // the answer: { words, near, chats, agreements, messages, total, more }
  var [state, setState] = useState('');     // '' | 'busy' | 'failed' | 'more'
  var [view, setView] = useState(null);     // the message that is open and what it shows: { m: the message, key, chat, lines, older, newer } or { key, team } or { key, busy | failed | gone }
  var [wide, setWide] = useState(false);
  var turn = useRef(0); var look = useRef(0); var asked = useRef('');
  var dates = findDates(q.pick, q.first, q.last, Date.now());
  var active = canFind(q.text) || !!q.person || !!dates.from || !!dates.to;
  var body = active ? { action: 'find', text: canFind(q.text) ? q.text : '', person: q.person || null, from: dates.from, to: dates.to } : null;
  var key = body ? JSON.stringify(body) : '';
  // its place in the results that show now, or null: the results can change under an open message
  var sel = null; if (view && res) { res.messages.forEach(function (m, i) { if (m.kind + ':' + m.id === view.key) { sel = i; } }); }
  function forget() { turn.current++; look.current++; asked.current = ''; setQ(EMPTY); setRes(null); setState(''); setView(null); }
  useEffect(function () { forget(); }, [myId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () {
    var fit = function () { setWide(isWide()); }; fit();
    if (typeof window === 'undefined') { return undefined; }
    window.addEventListener('resize', fit); return function () { window.removeEventListener('resize', fit); };
  }, []);
  function run() {
    var mine = ++turn.current; asked.current = key;
    Promise.resolve().then(function () { return callRef.current(body); }).then(function (j) {
      if (turn.current !== mine) { return; } // something else was typed since
      if (j && j.ok) { setRes(j); setState(''); } else { setState('failed'); }
    }).catch(function () { if (turn.current === mine) { setState('failed'); } });
  }
  // the Hub is asked once the typing stopped for a moment
  useEffect(function () {
    turn.current++; look.current++; setView(null);
    if (!key) { setRes(null); setState(''); return undefined; }
    setState('busy');
    var t = setTimeout(run, FIND_WAIT_MS);
    return function () { clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  function more() {
    if (!res || !res.more || state === 'more' || state === 'busy') { return Promise.resolve(null); } // busy: these are still the results of the words before
    var mine = turn.current; setState('more');
    return Promise.resolve().then(function () { return callRef.current(Object.assign({}, body, { skip: res.messages.length })); }).then(function (j) {
      if (turn.current !== mine) { return null; }
      setState('');
      if (!j || !j.ok) { return null; }
      var have = {}; res.messages.forEach(function (m) { have[m.kind + m.id] = true; });
      var next = Object.assign({}, res, { messages: res.messages.concat((j.messages || []).filter(function (m) { return !have[m.kind + m.id]; })), more: !!j.more && (j.messages || []).length > 0 });
      setRes(next); return next;
    }).catch(function () { if (turn.current === mine) { setState(''); } return null; });
  }
  // open a message of the results, where it was written
  function show(m) {
    if (!m) { return; }
    var mine = ++look.current; var k = m.kind + ':' + m.id;
    setView({ m: m, key: k, busy: true });
    var ask = m.kind === 'team' ? { action: 'team', id: m.id } : { action: 'around', id: m.chat, line: m.id };
    Promise.resolve().then(function () { return callRef.current(ask); }).then(function (j) {
      if (look.current !== mine) { return; }
      if (j && j.ok) { setView(m.kind === 'team' ? { m: m, key: k, team: j.message } : { m: m, key: k, chat: j.chat, lines: j.lines || [], older: !!j.older, newer: !!j.newer }); }
      else { setView({ m: m, key: k, failed: true, gone: !!j && /^(not_yours|chat_gone)/.test(String(j.why || '')), removed: !!j && j.why === 'chat_gone' }); }
    }).catch(function () { if (look.current === mine) { setView({ m: m, key: k, failed: true }); } });
  }
  // the links of its files stop working after two hours: then it is read again (looked at once a minute, only while it has files)
  var withLinks = !!(view && view.lines && view.lines.some(function (l) { return l.files && l.files.length; }));
  useEffect(function () {
    if (!withLinks) { return undefined; }
    var t = setInterval(function () { if (linksEnding(view.lines, Date.now())) { show(view.m); } }, 60000);
    return function () { clearInterval(t); };
  }, [view, withLinks]); // eslint-disable-line react-hooks/exhaustive-deps
  function step(by) {
    if (sel === null || !res) { return; }
    var i = sel + by;
    if (i >= 0 && i < res.messages.length) { show(res.messages[i]); return; }
    if (by > 0 && res.more) { more().then(function (next) { if (next && next.messages[i]) { show(next.messages[i]); } }); }
  }
  // the messages before or after the ones that show
  function further(older) {
    if (!view || !view.lines || !view.lines.length || view.reading) { return; }
    var mine = look.current; var id = view.chat.id;
    var ask = { action: 'around', id: id }; ask[older ? 'before' : 'after'] = older ? view.lines[0].id : newestLine(view.lines);
    setView(Object.assign({}, view, { reading: true, keep: true }));
    Promise.resolve().then(function () { return callRef.current(ask); }).then(function (j) {
      if (look.current !== mine) { return; }
      setView(function (v) { return !v || !v.lines ? v : j && j.ok ? Object.assign({}, v, { reading: false, lines: mergeLines(v.lines, j.lines), older: older ? !!j.older : v.older, newer: older ? v.newer : !!j.newer }) : Object.assign({}, v, { reading: false }); });
    }).catch(function () { if (look.current === mine) { setView(function (v) { return v ? Object.assign({}, v, { reading: false }) : v; }); } });
  }
  return { q: q, set: function (part) { setQ(function (o) { return Object.assign({}, o, part); }); }, clear: forget, active: active, res: res, state: state, again: function () { setState('busy'); run(); },
    sel: sel, view: view, wide: wide, show: show, back: function () { look.current++; setView(null); }, step: step, more: more, further: further };
}

function Marked({ text, words, near }) {
  return <>{markParts(text, words, near).map(function (p, i) { return p.on ? <mark key={i} data-hub-chats="marked" style={{ background: C.gold, color: '#000000', fontWeight: 700, padding: '0 3px', borderRadius: 1 }}>{p.t}</mark> : <React.Fragment key={i}>{p.t}</React.Fragment>; })}</>;
}
function whenOf(fmtWhen, at) { try { return fmtWhen && at ? fmtWhen(at) : ''; } catch (e) { return ''; } }

// The search box, and under it Person and Date.
export function FindBar({ find, people }) {
  var q = find.q; var on = find.active;
  var pick = Object.assign({}, FIELD, { width: 'auto', flex: '1 1 140px', minWidth: 0, minHeight: 44, padding: '8px 10px', font: '600 14px ' + SANS, colorScheme: 'dark' });
  var lit = { border: '1px solid ' + C.gold, color: C.gold };
  return (
    <div data-hub-chats="find-bar" style={{ padding: '12px 14px', borderBottom: '1px solid ' + C.line }}>
      <div style={{ display: 'flex', alignItems: 'center', background: '#000000', border: (on ? '2px solid ' + C.gold : '1px solid ' + C.sub), borderRadius: 2 }}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" style={{ flex: '0 0 auto', margin: '0 2px 0 12px' }}><circle cx="10" cy="10" r="6.5" fill="none" stroke={C.gold} strokeWidth="3" /><line x1="15" y1="15" x2="21.5" y2="21.5" stroke={C.gold} strokeWidth="3" /></svg>
        <input data-hub-chats="find-text" type="text" dir="auto" enterKeyHint="search" autoComplete="off" aria-label="Search in Messages" value={q.text} maxLength={200} placeholder="Search words, people, numbers"
          onChange={function (e) { find.set({ text: e.target.value }); }}
          onKeyDown={function (e) { if (e.key === 'Escape' && on) { e.stopPropagation(); find.clear(); } }}
          style={{ flex: '1 1 auto', minWidth: 0, background: 'transparent', color: C.text, border: 0, outline: 'none', padding: '12px 8px', font: '500 16px ' + SANS }} />
        {on ? <button type="button" data-hub-chats="find-clear" aria-label="Clear the search" onClick={find.clear} style={{ flex: '0 0 auto', width: 44, height: 44, background: 'transparent', color: C.text, border: 0, font: '700 16px ' + SANS, cursor: 'pointer' }}>✕</button> : null}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <select data-hub-chats="find-person" aria-label="Person" value={q.person} onChange={function (e) { find.set({ person: e.target.value }); }} style={Object.assign({}, pick, q.person ? lit : {})}>
          <option value="">Any person</option>
          {(people || []).map(function (p) { return <option key={p.id} value={p.id}>{p.name}{p.left ? ' (left)' : ''}</option>; })}
        </select>
        <select data-hub-chats="find-date" aria-label="Date" value={q.pick} onChange={function (e) { find.set({ pick: e.target.value }); }} style={Object.assign({}, pick, q.pick ? lit : {})}>
          {FIND_DATES.map(function (d) { return <option key={d[0]} value={d[0]}>{d[1]}</option>; })}
        </select>
      </div>
      {q.pick === 'days' ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8, alignItems: 'center', font: '600 13px ' + SANS, color: C.sub }}>
          <label style={{ flex: '1 1 140px' }}>From<input data-hub-chats="find-first" type="date" value={q.first} onChange={function (e) { find.set({ first: e.target.value }); }} style={Object.assign({}, pick, { width: '100%', marginTop: 4 })} /></label>
          <label style={{ flex: '1 1 140px' }}>To<input data-hub-chats="find-last" type="date" value={q.last} onChange={function (e) { find.set({ last: e.target.value }); }} style={Object.assign({}, pick, { width: '100%', marginTop: 4 })} /></label>
        </div>
      ) : null}
    </div>
  );
}

// Two tabs side by side. tabs = [[id, words, how many or null, waits for me]]
export function FindTabs({ tabs, tab, onTab }) {
  return (
    <div role="tablist" style={{ display: 'flex', borderBottom: '2px solid ' + C.line }}>
      {tabs.map(function (t, i) {
        var on = t[0] === tab;
        return (
          <button key={t[0]} type="button" role="tab" aria-selected={on} data-hub-chats={'tab-' + t[0]} onClick={function () { onTab(t[0]); }}
            style={{ flex: '1 1 0', minHeight: 46, background: on ? C.goldDark : C.panel, color: on ? C.gold : C.sub, border: 0, borderLeft: i ? '1px solid ' + C.line : 0, borderBottom: '3px solid ' + (on ? C.gold : 'transparent'), borderRadius: 0, font: '700 12.5px ' + SANS, letterSpacing: '.1em', textTransform: 'uppercase', cursor: 'pointer' }}>
            {t[1]}{t[2] === null || t[2] === undefined ? '' : ' ' + t[2]}{t[3] ? <span style={{ marginLeft: 8 }}><Block color={C.red} mark="tab-waits">{t[3]}</Block></span> : null}
          </button>
        );
      })}
    </div>
  );
}

// done (v55.83-AMB) = 'Closed' or 'Archived': nothing more to do there. The whole row is grey, on a darker ground, and says so; it still opens.
function Row({ mark, on, onClick, title, noTitle, under, block, children, data, done }) {
  return (
    <button type="button" data-hub-chats={mark} data-id={data} data-done={done || undefined} aria-current={on ? 'true' : undefined} onClick={onClick}
      style={{ display: 'block', width: '100%', textAlign: 'left', background: on ? '#1e1803' : done ? C.bg : C.panel, color: done ? C.mute : C.text, border: 0, borderTop: '1px solid ' + C.line, borderLeft: '4px solid ' + (on ? C.gold : 'transparent'), borderRadius: 0, padding: '11px 14px 11px 10px', cursor: 'pointer', fontFamily: SANS }}>
      <span style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
        <span dir="auto" style={{ font: (done ? '600' : '700') + ' 15px/1.35 ' + SANS, color: done ? C.mute : noTitle ? C.sub : C.text, overflowWrap: 'anywhere', minWidth: 0 }}>{title}</span>
        {block || done ? <span style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>{block}{done ? <Block color={C.mute} mark="find-done">{done}</Block> : null}</span> : null}
      </span>
      <span dir="auto" style={{ display: 'block', font: '400 13px/1.45 ' + SANS, color: done ? C.mute : C.sub, marginTop: 2, overflowWrap: 'anywhere' }}>{under}</span>
      {children ? <span dir="auto" style={{ display: 'block', font: '400 14.5px/1.5 ' + SANS, color: done ? C.mute : C.body, marginTop: 4, overflowWrap: 'anywhere' }}>{children}</span> : null}
    </button>
  );
}
function Strip({ children, note, mark }) {
  return <div data-hub-chats={mark || 'find-strip'} aria-live="polite" style={{ background: '#000000', padding: '9px 14px', borderTop: '1px solid ' + C.line }}><div style={Object.assign({}, LBL, { color: C.gold, fontSize: 11 })}>{children}</div>{note ? <div style={{ font: '400 13px/1.45 ' + SANS, color: C.sub, marginTop: 3 }}>{note}</div> : null}</div>;
}
// who wrote a message, and to whom
export function fromTo(m, me, nameOf) {
  var from = String(m.from || '').toLowerCase() === String(me || '').toLowerCase() ? 'You' : nameOf(m.from) || 'Someone';
  if (m.kind === 'team') { return from + ' to ' + (m.to ? peopleWords([m.to], me, nameOf) : 'everyone'); }
  return from + ' to ' + peopleWords((m.people || []).filter(function (p) { return String(p).toLowerCase() !== String(m.from || '').toLowerCase(); }), me, nameOf);
}

// What was found: conversations by subject or name first, then the messages, the newest first.
// openOf(conversation id) (v55.83-AMB) = true or false when the list on the screen knows that conversation now, otherwise nothing: a result
// whose conversation is closed is grey, also when it was closed after the search, and bright again when somebody wrote in it since.
export function FindResults({ find, me, nameOf, fmtWhen, onChat, openOf }) {
  var done = function (m) { return findDone(m, m && m.chat && openOf ? openOf(m.chat) : undefined); };
  var res = find.res; var typed = find.q.text.trim();
  if (!res) {
    return find.state === 'failed'
      ? <div style={{ padding: 14 }}><Wrong mark="find-failed">The search did not work this time. Check the internet connection.</Wrong><Btn mark="find-again" onClick={find.again} ar="حاول تاني">Try again</Btn></div>
      : <Strip mark="find-busy">Searching…</Strip>;
  }
  var list = res.messages || []; var chats = res.chats || [];
  var none = !list.length && !chats.length;
  return (
    <div data-hub-chats="find-results" style={{ opacity: find.state === 'busy' ? 0.55 : 1 }}>
      {find.state === 'failed' ? <div style={{ padding: '10px 14px 0' }}><Wrong mark="find-failed">The search did not work this time. These are the results of before.</Wrong><MiniBtn mark="find-again" onClick={find.again}>Try again</MiniBtn></div> : null}
      {none ? (
        <div data-hub-chats="find-none" style={{ padding: '16px 14px', font: '400 14px/1.5 ' + SANS, color: C.sub }}>
          <div dir="auto" style={{ font: '700 15px/1.4 ' + SANS, color: C.text, marginBottom: 6 }}>{typed ? 'Nothing found for “' + typed + '”.' : 'Nothing found.'}{(res.agreements || []).length ? ' There is something under Agreements.' : ''}</div>
          Try fewer words, a part of a number, or another date.
          {find.q.person || find.q.pick ? <div style={{ marginTop: 10 }}><MiniBtn mark="find-any" gold onClick={function () { find.set({ person: '', pick: '', first: '', last: '' }); }}>Any person, any date</MiniBtn></div> : null}
        </div>
      ) : null}
      {!none && res.near ? <Strip mark="find-near" note={'Nothing has exactly “' + typed + '”. These come closest.'}>{list.length + chats.length} close</Strip> : null}
      {chats.length ? <>
        {!res.near ? <Strip mark="find-chats">{chats.length === 1 ? '1 conversation' : chats.length + ' conversations'} with this subject or name</Strip> : null}
        {chats.map(function (c) {
          var who = peopleWords(c.people.filter(function (p) { return String(p).toLowerCase() !== String(me).toLowerCase(); }), me, nameOf);
          return <Row key={c.chat} mark="find-chat" data={c.chat} onClick={function () { onChat(c.chat); }} title={c.subject ? <Marked text={c.subject} words={res.words} near={res.near} /> : <Marked text={who} words={res.words} near={res.near} />} under={(c.subject ? who + ' · ' : '') + whenOf(fmtWhen, c.at)} done={done(c)} block={<Block color={done(c) ? C.mute : C.green}>Conversation</Block>} />;
        })}
      </> : null}
      {list.length && !res.near ? <Strip mark="find-count">{res.total} {res.total === 1 ? 'message' : 'messages'} found · newest first</Strip> : null}
      {list.map(function (m, i) {
        return (
          <Row key={m.kind + m.id} mark="find-row" data={m.id} on={find.sel === i} onClick={function () { find.show(m); }} noTitle={!m.subject} done={done(m)}
            title={m.subject ? <Marked text={m.subject} words={res.words} near={res.near} /> : 'No subject'} under={fromTo(m, me, nameOf) + ' · ' + whenOf(fmtWhen, m.at)}
            block={m.kind === 'team' ? <Block color={done(m) ? C.mute : C.blue} mark="find-team">Team message</Block> : null}>
            <Marked text={m.text} words={res.words} near={res.near} />
          </Row>
        );
      })}
      {res.more ? <div style={{ padding: 14, borderTop: '1px solid ' + C.line, display: 'flex' }}><Btn mark="find-more" flex="1 1 auto" disabled={find.state === 'more'} onClick={find.more} ar="المزيد">{find.state === 'more' ? 'Reading…' : 'Show more'}</Btn></div> : null}
    </div>
  );
}

// The message that was pressed, in its conversation: what was said before and after it. Read only.
export function FoundView({ find, me, nameOf, fmtWhen, onChat, systemLine }) {
  var v = find.view; var res = find.res; var hit = useRef(null);
  var ready = v && v.lines && !v.keep ? v.key : v && v.team ? v.key : null;
  useEffect(function () { try { if (ready && hit.current && hit.current.scrollIntoView) { hit.current.scrollIntoView({ block: 'center' }); } } catch (e) { /* no scroll */ } }, [ready]);
  if (!v || !res) { return <div data-hub-chats="found-hint" style={{ padding: 24, font: '400 15px/1.5 ' + SANS, color: C.sub }}>Press a result to read it where it was written.</div>; }
  var m = v.m; var chat = v.chat;
  var names = chat ? peopleWords(chat.people.filter(function (p) { return String(p).toLowerCase() !== String(me).toLowerCase(); }), me, nameOf) : '';
  var body;
  if (v.busy) { body = <div style={{ padding: 16, font: '500 14px/1.5 ' + SANS, color: C.sub }}>Reading…</div>; }
  else if (v.failed) { body = <div style={{ padding: 16 }}><Wrong mark="found-failed">{v.removed ? CHAT_GONE_WORDS.en + ' ' + CHAT_GONE_WORDS.ar : v.gone ? 'This message cannot be opened.' : 'This could not be read right now.'}</Wrong>{v.gone ? null : <Btn mark="found-again" onClick={function () { find.show(m); }} ar="حاول تاني">Try again</Btn>}</div>; }
  else if (v.team) {
    body = (
      <div ref={hit} data-hub-chats="found-team" style={{ margin: 16, border: '1px solid ' + C.gold, borderRadius: 2, padding: '12px 14px' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><Block color={C.blue}>Team message</Block>{v.team.off ? <Block color={C.mute}>Archived</Block> : null}</div>
        <div dir="auto" style={{ font: '700 17px/1.4 ' + SANS, color: C.text, marginTop: 8, overflowWrap: 'anywhere' }}><Marked text={v.team.title || 'No subject'} words={res.words} near={res.near} /></div>
        <div style={{ font: '400 13px/1.45 ' + SANS, color: C.sub, marginTop: 2 }}>{fromTo({ kind: 'team', from: v.team.from, to: v.team.to }, me, nameOf)} · {whenOf(fmtWhen, v.team.at)}</div>
        <div dir="auto" style={{ font: '400 15px/1.55 ' + SANS, color: C.body, marginTop: 10, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><Marked text={v.team.text} words={res.words} near={res.near} /></div>
      </div>
    );
  } else {
    body = (
      <div style={{ padding: '12px 14px' }}>
        {v.older ? <div style={{ textAlign: 'center', marginBottom: 10 }}><MiniBtn mark="found-earlier" gold disabled={v.reading} onClick={function () { find.further(true); }}>Earlier messages</MiniBtn></div> : null}
        {v.lines.map(function (l) {
          var mine = String(l.person_id).toLowerCase() === String(me).toLowerCase(); var who = mine ? 'You' : nameOf(l.person_id) || 'Someone'; var here = m && String(l.id) === String(m.id);
          if (l.kind === REMOVED) { return <RemovedNote key={l.id} at={l.at} fmtWhen={fmtWhen} />; } // v55.83-AMF
          if (l.kind !== 'text') { return <div key={l.id} data-hub-chats="system-line" dir="auto" style={{ textAlign: 'center', font: '600 11.5px/1.4 ' + SANS, color: C.amber, margin: '10px 0' }}>{systemLine(l, who)} · {whenOf(fmtWhen, l.at)}</div>; }
          return (
            <div key={l.id} ref={here ? hit : undefined} data-hub-chats={here ? 'found-here' : 'found-line'} style={{ maxWidth: '86%', marginLeft: mine ? 'auto' : 0, marginBottom: 10, background: mine ? C.mine : C.theirs, border: here ? '3px solid ' + C.gold : '1px solid ' + (mine ? C.gold : C.line2), borderRadius: 2, padding: '8px 11px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}><span style={{ font: '700 10.5px ' + SANS, letterSpacing: '.1em', color: mine ? C.gold : C.sub, textTransform: 'uppercase' }}>{who} · {whenOf(fmtWhen, l.at)}</span>{here ? <Block color={C.gold} mark="found-block">Found here</Block> : null}</div>
              <div dir="auto" style={{ font: '400 15px/1.5 ' + SANS, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginTop: 3 }}>{here ? <Marked text={wordsOfLine(l)} words={res.words} near={res.near} /> : wordsOfLine(l)}</div>
              <LineFiles line={l} />
            </div>
          );
        })}
        {v.newer ? <div style={{ textAlign: 'center' }}><MiniBtn mark="found-later" gold disabled={v.reading} onClick={function () { find.further(false); }}>Later messages</MiniBtn></div> : null}
      </div>
    );
  }
  var last = find.sel === null || (find.sel >= res.messages.length - 1 && !res.more);
  return (
    <div data-hub-chats="found" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}>
        {!find.wide ? <MiniBtn mark="found-back" onClick={find.back}>‹ Results</MiniBtn> : null}
        <span style={{ flex: '1 1 auto', minWidth: 0 }}>
          <span dir="auto" style={{ display: 'block', font: '700 16px/1.3 ' + SANS, color: m && !m.subject ? C.sub : C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{(chat && chat.subject) || (m && m.subject) || 'No subject'}</span>
          <span dir="auto" style={{ display: 'block', font: '400 13px/1.4 ' + SANS, color: C.sub, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{chat ? names : m ? fromTo(m, me, nameOf) : ''}</span>
        </span>
        {chat ? (chat.closed_at ? <Block color={C.mute}>Closed</Block> : <Block color={C.green}>Open</Block>) : null}
      </div>
      <div data-hub-chats="found-lines" style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto' }}>{body}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '10px 14px 14px', borderTop: '1px solid ' + C.line }}>
        <Btn mark="found-newer" flex="1 1 120px" disabled={!(find.sel > 0)} onClick={function () { find.step(-1); }}>‹ Newer result</Btn>
        <Btn mark="found-older" flex="1 1 120px" disabled={last || find.state === 'more'} onClick={function () { find.step(1); }}>Older result ›</Btn>
        {m && m.chat ? <Btn mark="found-newest" gold flex="1 1 160px" onClick={function () { onChat(m.chat); }}>{chat && chat.closed_at ? 'Open conversation' : 'Open and reply'}</Btn> : null}
      </div>
    </div>
  );
}

// The subject of a conversation, typed where it stands (in the list or on top of the conversation).
export function SubjectBox({ id, start, call, onDone, onOther }) {
  var [text, setText] = useState(start || ''); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var [other, setOther] = useState(null);
  var one = useRef(false); // one save at a time, also for two presses in the same instant
  var save = function () {
    if (!text.trim() || one.current) { return; }
    one.current = true; setBusy(true); setWrong(''); setOther(null);
    Promise.resolve().then(function () { return call({ action: 'subject', id: id, subject: text }); }).then(function (j) {
      one.current = false; setBusy(false);
      if (j && j.ok) { onDone(j.subject); } else { setWrong((j && j.error) || 'The subject could not be saved. Try again.'); setOther((j && j.other) || null); }
    }).catch(function () { one.current = false; setBusy(false); setWrong('The subject could not be saved. Check the internet connection and try again.'); });
  };
  return (
    <div data-hub-chats="subject-box" style={{ padding: '10px 14px 12px', background: '#000000', borderTop: '1px solid ' + C.gold, borderBottom: '1px solid ' + C.gold }}>
      <Wrong mark="subject-wrong">{wrong}</Wrong>
      {other ? <div style={{ marginBottom: 8 }}><MiniBtn mark="subject-other" gold onClick={function () { onOther(other); }}>Open that conversation</MiniBtn></div> : null}
      <input data-hub-chats="subject-text" type="text" dir="auto" autoFocus aria-label="Subject" value={text} maxLength={80} placeholder="What is it about?"
        onChange={function (e) { setText(e.target.value); }}
        onKeyDown={function (e) { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } if (e.key === 'Escape') { e.stopPropagation(); onDone(null); } }} style={Object.assign({}, FIELD, { fontWeight: 700 })} />
      <div style={{ font: '400 11.5px/1.4 ' + SANS, color: C.mute, marginTop: 5 }}>The subject also shows in the phone alert.</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <Btn mark="subject-save" gold flex="1 1 auto" disabled={!text.trim() || busy} onClick={save} ar="حفظ">{busy ? 'Saving…' : 'Save subject'}</Btn>
        <Btn mark="subject-cancel" disabled={busy} onClick={function () { onDone(null); }} ar="رجوع">Cancel</Btn>
      </div>
    </div>
  );
}
