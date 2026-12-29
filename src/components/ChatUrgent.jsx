'use client';
// v55.83-AMG — an urgent message on the screen (Max 29 Dec 2026: "able to mark something urgent. meaning they must answer it if alert on their
// desktop and not say remind me later"). The rules: ../lib/chat-urgent.js. Four parts:
//   UrgentTick    beside Send and Start: "Urgent: they must answer", only for somebody who may ask that
//   UrgentHost    for the one who must answer: a red box over every screen, with the whole message and a place to write the answer. It has no
//                 "Remind me", no Acknowledge and nothing to close it. "Look it up first" folds it into a red strip on top of the screen: the
//                 strip stays, and the box comes back after five minutes. Only a super admin, who is never locked, has "Remind me" in it
//   UrgentStates  for the one who wrote it, under the message: who did not see it, who saw it, who answered and when; and "Take urgent off"
//   UrgentBadge   the red block on the message itself
// What waits is kept here, for the whole page (HubChats.jsx brings it with the list of conversations). Nothing typed is ever thrown away.
// Look: the approved sharp black — true black, square corners, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, AR, LBL, FIELD, Block, MiniBtn, Btn, useSeen, peopleWords } from './chat-look';
import { AddFiles, FileTray, LineFiles, pastedFiles } from './ChatFiles';
import { BoxResponsible } from './ChatProblem';
import { noSubjectWords, cleanLine, keyForSend, CHAT_LINE_MAX, CHAT_KEPT_KEY_MS, CHAT_BOX_LATER_MS } from '../lib/chats';
import { keepLinks, bodyWithFiles } from '../lib/chat-files';
import { nowOpen, popUp } from '../lib/now-open';
import { urgentNow, urgentStates, realWords, namesShort, URGENT_LOOK_MS, URGENT_PAUSE_MS, URGENT_ARM_MS, URGENT_SEND_MS } from '../lib/chat-urgent';

export var STRIP_H = 52;
var Z = 9990; // over every box and every record; below the message that a session ends and the first loading screen

// ── what waits for the person who is signed in
function fresh() { return { list: [], done: {}, later: {}, fold: 0, up: null, front: null, first: {}, text: {}, typedAt: 0, here: null, seen: {}, sending: null, tried: {} }; } // tried = per conversation the last Send whose answer did not come
var hot = fresh(); var listeners = [];
function tell() { listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { /* a screen that is gone */ } }); }
export function onUrgent(fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (x) { return x !== fn; }); }; }
// what the Hub said with the list of conversations. Not an array = it could not be read this time: what is known stays.
export function takeUrgent(list) {
  if (!Array.isArray(list)) { return; }
  var now = Date.now(); var first = {}; list = list.filter(function (u) { return u && u.line && u.chat; });
  var had = hot.list.map(function (u) { return { id: u.line, files: u.files }; });
  hot.list = keepLinks(had, list.map(function (u) { return Object.assign({ id: u.line }, u, { files: (u.files || []).map(function (f) { return Object.assign({ until: now + (Number(f.lasts) || 0) * 1000 }, f); }) }); }), now);
  hot.list.forEach(function (u) { first[u.line] = hot.first[u.line] || now; }); hot.first = first;
  tell();
}
// these were answered (from the box or in the conversation itself)
export function urgentOver(lines) { (lines || []).forEach(function (n) { hot.done[n] = true; }); if ((lines || []).length) { tell(); } }
function waiting() { return hot.list.filter(function (u) { return !hot.done[u.line]; }); }
export function urgentWaits() { return waiting().length > 0; }
export function urgentLinesOf(chat) { return waiting().filter(function (u) { return u.chat === String(chat || '').toLowerCase(); }).map(function (u) { return u.line; }); }
// was this urgent message answered on this page a moment ago?
export function urgentIsOver(line) { return hot.done[line] === true; }
// its alert was tapped on the phone, or ANSWER was pressed: the box comes to the front now. Answers false when nothing urgent waits there.
export function showUrgent(chat) {
  var v = String(chat || '').toLowerCase(); if (!waiting().some(function (u) { return u.chat === v; })) { return false; }
  hot.fold = 0; hot.here = null; hot.up = v; hot.front = v; delete hot.later[v]; tell(); return true;
}
// "Look it up first", and also when a record is opened from the message
export function foldUrgent() { hot.fold = Date.now() + URGENT_LOOK_MS; hot.up = null; hot.front = null; tell(); }
export function forgetUrgent() { hot = fresh(); tell(); }

function Ar({ children, size }) { return <span dir="rtl" lang="ar" style={{ font: '600 ' + (size || 12.5) + 'px ' + AR, letterSpacing: 0, textTransform: 'none', display: 'inline-block' }}>{children}</span>; }

// ── for the one who writes it. who = the ids that must answer, others = how many more get it as an ordinary message
export function UrgentTick({ on, onChange, who, others, nameOf }) {
  if (!(who || []).length) { return null; }
  var names = namesShort(who, nameOf); var one = who.length === 1;
  return (
    <div data-hub-chats="urgent-choice" style={{ marginTop: 8, border: '1px solid ' + (on ? C.red : C.line2), borderRadius: 2, background: '#000000', padding: '4px 12px' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, cursor: 'pointer' }}>
        <input type="checkbox" data-hub-chats="urgent-on" checked={!!on} onChange={function () { onChange(!on); }} style={{ width: 18, height: 18, accentColor: C.red, flex: '0 0 auto' }} />
        <span style={{ font: '700 14px/1.4 ' + SANS, color: on ? C.red : C.text }}>Urgent: they must answer <Ar>عاجل · لازم يردوا</Ar></span>
      </label>
      {on ? <div data-hub-chats="urgent-says" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, paddingBottom: 6 }}><bdi>{names}</bdi> {one ? 'gets' : 'get'} a red box that stays until {one ? 'there is an answer' : 'each one has answered'}. It has no “Remind me”.{others > 0 ? ' The others get an ordinary message.' : ''}</div> : null}
    </div>
  );
}
export function UrgentBadge() { return <Block color={C.red} mark="line-urgent">Urgent <Ar size={11.5}>عاجل</Ar></Block>; }

// ── under my own urgent message: person by person
var STATE = { none: ['Not seen', 'لسه ما شافهاش', C.red], seen: ['Seen, not answered yet', 'شافها ولسه ما ردش', C.amber], answered: ['Answered', 'رد', C.green] };
export function UrgentStates({ u, lines, members, marks, nameOf, fmtWhen, onOff, busy }) {
  var list = urgentStates(u, lines, members, marks); var n = list.filter(function (x) { return x.state === 'answered'; }).length;
  var when = function (at) { try { return fmtWhen && at ? ' · ' + fmtWhen(at) : ''; } catch (e) { return ''; } };
  return (
    <div data-hub-chats="urgent-states" style={{ marginTop: 8, border: '1px solid ' + (n === list.length ? C.green : C.red), borderRadius: 2, background: '#000000' }}>
      <div style={Object.assign({}, LBL, { fontSize: 11.5, letterSpacing: '.08em', background: n === list.length ? C.green : C.red, color: '#000000', padding: '6px 10px' })}>Urgent · {n} of {list.length} answered</div>
      {list.map(function (x) {
        var s = STATE[x.state];
        return (
          <div key={x.person} data-hub-chats="urgent-state" data-state={x.state} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px', padding: '7px 10px', borderTop: '1px solid ' + C.line }}>
            <span dir="auto" style={{ font: '700 13.5px/1.4 ' + SANS, color: C.text, flex: '1 1 90px', minWidth: 0, overflowWrap: 'anywhere' }}>{nameOf(x.person) || 'Someone'}</span>
            <span style={{ font: '700 13px/1.4 ' + SANS, color: s[2] }}>{s[0]}{when(x.at)} <Ar size={12}>{s[1]}</Ar></span>
          </div>
        );
      })}
      {onOff && n < list.length ? <div style={{ padding: '6px 10px 8px', borderTop: '1px solid ' + C.line }}><MiniBtn mark="urgent-off" disabled={busy} onClick={onOff}>{busy ? 'Saving…' : 'Take urgent off'} <Ar size={12}>شيل عاجل</Ar></MiniBtn></div> : null}
    </div>
  );
}

// ── the box. items = the urgent messages of one conversation, the oldest first. The drawing alone, so the tests can render it.
export function UrgentBoxView({ items, others, me, nameOf, fmtWhen, words, armed, busy, error, text, files, ready, onText, onSend, onFold, onLater, onAddFiles, onRemoveFile, onAgainFile, canEnter }) {
  var u = items[0]; var last = items[items.length - 1]; var who = nameOf(u.from) || 'Someone'; var many = items.length > 1;
  var whenOf = function (x) { try { return fmtWhen && x.at ? fmtWhen(x.at) : ''; } catch (e) { return ''; } };
  var can = !!armed && !busy && ready && (realWords(text) || (files || []).length > 0);
  return (
    <div data-urgent="box" role="alertdialog" aria-modal="true" aria-labelledby="urgent-title" aria-describedby="urgent-words" tabIndex={-1} style={{ margin: 'auto', width: '100%', maxWidth: 640, boxSizing: 'border-box', background: C.bg, border: '2px solid ' + C.red, borderRadius: 2, boxShadow: '0 24px 80px rgba(0,0,0,0.9)', color: C.text, outline: 'none', fontFamily: SANS }}>
      <div id="urgent-title" data-urgent="bar" style={{ background: C.red, color: '#000000', padding: '10px 14px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: '2px 12px' }}>
        <span dir="auto" style={{ font: '800 15px/1.35 ' + SANS, minWidth: 0, overflowWrap: 'anywhere' }}>URGENT · {many ? items.length + ' messages' : 'Message'} from <bdi>{who}</bdi>{u.group ? ' (group)' : ''} <Ar size={14}>رسالة عاجلة</Ar></span>
        {many ? null : <span style={{ font: '700 12.5px ' + SANS }}>{whenOf(u)}</span>}
      </div>
      <div style={{ padding: '14px 16px' }}>
        {u.problem ? <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}><Block color={C.red}>Problem</Block><BoxResponsible box={u} me={me} nameOf={nameOf} /></div> : null}
        <div data-urgent="subject" style={{ font: '700 15px/1.4 ' + SANS, color: C.gold, marginBottom: 8, overflowWrap: 'anywhere' }}>{u.subject ? <>SUBJECT: <bdi>{u.subject}</bdi></> : noSubjectWords(who, (u.people || []).filter(function (p) { return p !== me; }).map(nameOf), (u.people || []).length)}</div>
        <div id="urgent-words" data-urgent="words" tabIndex={0} style={{ maxHeight: 'min(42vh, 420px)', overflowY: 'auto', borderTop: '1px solid ' + C.line2, borderBottom: '1px solid ' + C.line2, padding: '10px 0', outlineOffset: 2 }}>
          {items.map(function (x, i) {
            return (
              <div key={x.line} data-urgent="message" data-line={x.line} style={{ marginTop: i ? 12 : 0, paddingTop: i ? 12 : 0, borderTop: i ? '1px solid ' + C.line : 0 }}>
                {many ? <div style={{ font: '700 12px/1.4 ' + SANS, color: C.sub }}><bdi>{nameOf(x.from) || 'Someone'}</bdi>{whenOf(x) ? ' · ' + whenOf(x) : ''}</div> : null}
                {words(x)}
                <LineFiles line={x} />
              </div>
            );
          })}
        </div>
        <label htmlFor="urgent-text" style={{ display: 'block', font: '700 14px/1.4 ' + SANS, color: C.text, margin: '12px 0 6px' }}>Your answer <Ar size={13}>ردك</Ar></label>
        {error ? <div data-urgent="error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13.5px/1.4 ' + SANS, padding: '8px 10px', borderRadius: 2, marginBottom: 8 }}>{error}</div> : null}
        <FileTray files={files} onRemove={onRemoveFile} onAgain={onAgainFile} />
        <textarea id="urgent-text" data-urgent="text" dir="auto" rows={3} value={text} maxLength={CHAT_LINE_MAX} readOnly={!!busy} placeholder="Write your answer here…"
          onChange={function (e) { onText(e.target.value); }} onPaste={function (e) { var got = pastedFiles(e); if (got) { onAddFiles(got); } }}
          onKeyDown={function (e) { if (canEnter && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (can) { onSend(); } } }}
          style={Object.assign({}, FIELD, { resize: 'vertical', display: 'block' })} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10, alignItems: 'stretch' }}>
          <Btn mark="urgent-send" red disabled={!can} onClick={onSend} ar="ابعت الرد" flex="999 1 180px">{busy ? 'Sending…' : 'Send answer'}</Btn>
          <AddFiles onAdd={onAddFiles} disabled={busy} />
        </div>
        <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 10 }}>{u.group ? <>Your answer goes to everybody in it: <bdi>{peopleWords((last.people || []).filter(function (p) { return p !== me; }), me, nameOf)}</bdi>. </> : null}{onLater ? '' : 'This stays until you answer.'}{others > 0 ? ' ' + others + ' more urgent after this one.' : ''}{onLater ? null : <> <Ar>لازم ترد عشان تقفل.</Ar></>}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px', marginTop: 4 }}>
          <button type="button" data-urgent="fold" disabled={!armed || busy} onClick={onFold} style={{ background: 'transparent', color: C.gold, border: 0, padding: '8px 0', minHeight: 44, font: '600 13.5px ' + SANS, textDecoration: 'underline', cursor: 'pointer', textAlign: 'left' }}>Look it up first&nbsp; <Ar size={13}>أدوّر عليها الأول</Ar></button>
          {onLater ? <button type="button" data-urgent="later" disabled={!armed || busy} onClick={onLater} style={{ background: 'transparent', color: C.sub, border: 0, padding: '8px 0', minHeight: 44, font: '600 13.5px ' + SANS, textDecoration: 'underline', cursor: 'pointer', textAlign: 'left' }}>Remind me in 30 minutes</button> : null}
        </div>
      </div>
    </div>
  );
}
// the strip: it lies on top of everything and pushes the screen down, so it covers no button of any screen
export function stripCss(room) {
  var h = 'calc(' + STRIP_H + 'px + ' + room + ')';
  return '@media screen{body{padding-top:' + h + ' !important}:root{--urgent-h:' + h + '}'
    + '.sticky.top-0:not(th):not(thead):not(tr):not(.fixed *){top:' + h + ' !important}'
    + '.fixed.inset-0,.fixed.top-0,.fixed.inset-y-0,[style*="position: fixed"][style*="inset: 0px"],[style*="position: fixed"][style*=" top: 0px"]{top:' + h + ' !important}}'
    + '@media print{[data-urgent="strip"]{display:none !important}}';
}
export function UrgentStrip({ item, n, nameOf, room, onAnswer }) {
  return (
    <div data-urgent="strip" role="alert" style={{ position: 'fixed', left: 0, right: 0, top: 'auto', insetBlockStart: 0, zIndex: Z, boxSizing: 'border-box', height: 'calc(' + STRIP_H + 'px + ' + room + ')', paddingTop: room, background: C.red, color: '#000000', fontFamily: SANS }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, height: STRIP_H, boxSizing: 'border-box', padding: '4px 6px 4px 14px' }}>
        <span style={{ flex: '1 1 auto', minWidth: 0 }}>
          <span dir="auto" style={{ display: 'block', font: '800 14px/1.3 ' + SANS, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>URGENT from <bdi>{nameOf(item.from) || 'someone'}</bdi>{n > 1 ? ' · +' + (n - 1) + ' more' : ''}</span>
          <span dir="auto" style={{ display: 'block', font: '600 13px/1.3 ' + SANS, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.subject || 'It must be answered'}</span>
        </span>
        <button type="button" data-urgent="answer" onClick={onAnswer} style={{ flex: '0 0 auto', minHeight: 44, background: '#000000', color: '#ffffff', border: 0, borderRadius: 2, padding: '4px 16px', cursor: 'pointer' }}>
          <span style={{ display: 'block', font: '700 13px ' + SANS, letterSpacing: '.08em' }}>ANSWER</span>
          <span dir="rtl" lang="ar" style={{ display: 'block', font: '600 11.5px ' + AR }}>رد</span>
        </button>
      </div>
    </div>
  );
}

// The whole thing, fed from what waits. call(body) = the door /api/chats; tray = the files that wait to go (useChatFiles); showing = the
// conversation that is open in Messages; boss = a super admin: never locked; room = the space for the clock of an iPhone; words(item) = the
// drawing of its words. onSent(chat, line) = my answer is in the conversation; onLost(chat, text, tried) = typed, but it is not
// needed here any more; tried = Send was pressed for it and the Hub did not say whether it arrived
export function UrgentHost({ me, call, nameOf, fmtWhen, tray, showing, boss, room, words, canEnter, onSent, onLost }) {
  var [, setTick] = useState(0); var draw = function () { setTick(function (k) { return k + 1; }); };
  var [armed, setArmed] = useState(null); var [busy, setBusy] = useState(false); var [error, setError] = useState('');
  var host = useRef(null); var seen = useSeen();
  useEffect(function () { return onUrgent(draw); }, []);
  var now = Date.now();
  var is = urgentNow(hot.list, { nowMs: now, done: hot.done, later: boss ? hot.later : {}, fold: hot.fold, typedAt: hot.typedAt, typedHere: hot.here && hot.here.chat === showing ? hot.here.at : 0, first: hot.first, showing: showing, up: hot.up, front: hot.front });
  var on = is.state === 'box' ? is.chat : null; var slot = is.chat ? 'urgent|' + is.chat : ''; var lines = is.items.map(function (u) { return u.line; }); var mark = lines.join(',');
  hot.up = on; if (!on && hot.front && !is.items.length) { hot.front = null; }
  // every key on the Hub: a box waits until the person stops typing. Escape closes nothing while the box shows.
  useEffect(function () {
    if (typeof window === 'undefined' || !window.addEventListener) { return undefined; }
    var key = function (e) {
      var t = e && e.target; var inside = !!(host.current && t && t.nodeType && host.current.contains(t));
      if (hot.up && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (hot.up && e.key === 'Tab') { stay(e, host.current); return; }
      if (inside || !t || !(/^(INPUT|TEXTAREA|SELECT)$/.test(String(t.tagName || '')) || t.isContentEditable)) { return; }
      hot.typedAt = Date.now(); if (t.closest && t.closest('[data-hub-chats="thread"]')) { hot.here = { chat: shows.current, at: hot.typedAt }; }
    };
    window.addEventListener('keydown', key, true); return function () { window.removeEventListener('keydown', key, true); };
  }, []);
  var shows = useRef(null); shows.current = showing;
  // the box, the strip and a box that waits change by themselves when their time is up
  useEffect(function () { if (!is.at) { return undefined; } var t = setTimeout(draw, Math.max(0, is.at - Date.now()) + 50); return function () { clearTimeout(t); }; }, [is.at, is.state]);
  // it comes on the screen: the other boxes wait; the keyboard goes to the answer, unless the person is still typing below: then after a pause. In the
  // Warehouse window the Hub cannot see the keys: there the keyboard stays where it is, so nothing typed or scanned lands in the answer; they press the box
  useEffect(function () {
    setError(''); if (!on) { return undefined; }
    nowOpen('urgent-box', on); popUp('urgent', on); var f = null;
    var focus = function () {
      var wait = hot.typedAt + URGENT_PAUSE_MS - Date.now(); if (wait > 0) { f = setTimeout(focus, wait + 20); return; }
      try { if (host.current.contains(document.activeElement)) { return; } if (document.activeElement && document.activeElement.tagName === 'IFRAME') { return; } if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); } var el = host.current.querySelector(canEnter ? '[data-urgent="text"]' : '[data-urgent="box"]'); el.focus({ preventScroll: true }); } catch (e) { /* they press the box */ }
    };
    focus();
    return function () { clearTimeout(f); nowOpen('urgent-box', null); popUp('urgent', ''); };
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  // the buttons answer after a moment, also when one more message came into the box: nobody answers what they did not see
  useEffect(function () { setArmed(null); if (!on) { return undefined; } var t = setTimeout(function () { setArmed(on); }, URGENT_ARM_MS); return function () { clearTimeout(t); }; }, [on, mark]);
  // its box stood on my screen: the one who wrote it sees that
  useEffect(function () {
    if (!on || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) { return; }
    var mine = hot; is.items.forEach(function (u) {
      if (mine.seen[u.line]) { return; } mine.seen[u.line] = true;
      Promise.resolve().then(function () { return call({ action: 'urgent_seen', id: u.chat, line: u.line }); }).then(function (j) { if (!j || !j.ok) { mine.seen[u.line] = false; } }).catch(function () { mine.seen[u.line] = false; });
    });
  });
  // it was answered somewhere else, or it is not urgent any more: what was typed here goes to its conversation, never away
  useEffect(function () {
    var left = {}; waiting().forEach(function (u) { left[u.chat] = true; });
    Object.keys(hot.text).forEach(function (k) {
      if (left[k] || hot.sending === k) { return; }
      var t = hot.text[k]; var sent = hot.tried[k] && hot.tried[k].words === cleanLine(t) ? hot.tried[k] : null; delete hot.text[k]; delete hot.tried[k]; tray.move('urgent|' + k, k); if (cleanLine(t) || sent) { onLost(k, t || '', sent); }
    });
  });
  if (!is.items.length || (is.state !== 'box' && is.state !== 'strip')) { return null; }
  if (is.state === 'strip') {
    return <div data-urgent="host"><style>{stripCss(room)}</style><UrgentStrip item={is.items[0]} n={is.n} nameOf={nameOf} room={room} onAnswer={function () { showUrgent(is.chat); }} /></div>;
  }
  var text = hot.text[on] || ''; var ready = armed === on;
  var type = function (v) { hot.text[on] = v; draw(); };
  var send = function () {
    var with_ = tray.ready(slot); var said = cleanLine(text); var chat = on; var mine = hot;
    if (!ready || busy || hot.sending || !with_ || (!realWords(said) && !with_.length)) { return; }
    var paths = with_.map(function (x) { return x.path; }); var full = bodyWithFiles(said, with_); var quote = is.items[0].group ? lines[lines.length - 1] : 0;
    // the same words again (the answer did not come) carry the same key: the Hub saves them once. It is kept as Messages keeps its own (sendTry in HubChats.jsx)
    var was = hot.tried[chat]; var t = keyForSend(was, chat + '|' + full + (quote ? '|re ' + quote : '') + (paths.length ? '|' + paths.join('|') : ''), Date.now(), CHAT_KEPT_KEY_MS);
    Object.assign(t, { quote: quote, body: full, words: said, paths: paths, sizes: with_.map(function (x) { return x.size; }), after: was && was.key === t.key ? was.after : lines[lines.length - 1] });
    hot.tried[chat] = t;
    var body = { action: 'say', id: chat, text: said, key: t.key, box: lines }; if (with_.length) { body.files = with_; } if (quote) { body.quote = quote; }
    hot.sending = chat; setBusy(true); setError('');
    var clock = null; var end = function (wrong) { clearTimeout(clock); if (hot !== mine) { return; } hot.sending = null; setBusy(false); setError(wrong); };
    // the internet went away in the middle: nobody sits before a box that says "Sending" for ever
    clock = setTimeout(function () { end('The Hub did not answer. Check the internet connection and press Send answer again. It is saved only once.'); }, URGENT_SEND_MS);
    Promise.resolve().then(function () { return call(body); }).then(function (j) {
      if (!j || !j.ok || !j.line) { end((j && j.error) || 'Your answer could not be sent. Try again.'); return; }
      if (j.answer_failed) { onSent(chat, j.line); end('Your answer is in the conversation, but the Hub could not note it here. Press Send answer again. It is saved only once.'); return; }
      tray.sent(slot, paths); if (hot !== mine) { clearTimeout(clock); return; }
      if (hot.tried[chat] && hot.tried[chat].key === t.key) { delete hot.tried[chat]; } if (cleanLine(hot.text[chat]) === said) { delete hot.text[chat]; }
      // an answer that was saved the first time does not answer an urgent one that came after it: that one stays in the box
      end(''); urgentOver(body.box.filter(function (n) { return n < Number(j.line.id); })); onSent(chat, j.line); tell();
    }).catch(function () { end('Your answer could not be sent. Check the internet connection and press Send answer again.'); });
  };
  return (
    <div ref={host} data-urgent="host">
      <div data-urgent="veil" style={Object.assign({ position: 'fixed', zIndex: Z, background: 'rgba(0,0,0,0.86)', display: 'flex', padding: 'calc(12px + ' + room + ') 12px 12px', boxSizing: 'border-box', overflow: 'auto' }, seen)}>
        <UrgentBoxView key={on} items={is.items} others={is.n - 1} me={me} nameOf={nameOf} fmtWhen={fmtWhen} words={words} armed={ready} busy={busy} error={error} text={text} files={tray.of(slot)} ready={!!tray.ready(slot)} canEnter={canEnter}
          onText={type} onSend={send} onFold={foldUrgent} onLater={boss ? function () { hot.later[on] = { until: Date.now() + CHAT_BOX_LATER_MS, top: lines[lines.length - 1] }; hot.up = null; hot.front = null; tell(); } : null}
          onAddFiles={function (l) { hot.text[on] = hot.text[on] || ''; tray.add(slot, l); }} onRemoveFile={function (f) { tray.remove(slot, f); }} onAgainFile={function (f) { tray.again(slot, f); }} />
      </div>
    </div>
  );
}
// Tab stays inside the box
function stay(e, root) {
  try {
    var all = [].slice.call(root.querySelectorAll('button:not([disabled]),textarea,a[href],[data-urgent="words"]')); if (!all.length) { return; }
    var at = all.indexOf(document.activeElement); var next = e.shiftKey ? at - 1 : at + 1;
    if (at === -1 || next < 0 || next >= all.length) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus(); }
  } catch (x) { /* the browser goes on by itself */ }
}
