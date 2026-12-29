'use client';
// v55.83-AMF — a super admin deletes a message or a whole conversation, and brings it back (Max 29 Dec 2026: "i should as super admin have
// ability to delete a message or thread."). The rules: lib/chat-removed.js; the Hub looks up on every call that this is a super admin.
// Four things, for Messages and for "Every message sent in the Hub": the small grey note where a deleted message was (everybody sees that one),
// the question before something is deleted, the button that brings it back, and the list of what was deleted.
// call(body) → the answer of /api/chats or of /api/alerts-messages: both know remove_ask, remove and bring_back.
import React, { useEffect, useRef, useState } from 'react';
import { REMOVED_WORDS, REMOVE_REASON_MAX } from '../lib/chat-removed';
import { C, SANS, AR, Block, Btn, MiniBtn, Wrong, FIELD } from './chat-look';

var NO_NET = 'Check the internet connection and press it again: nothing is ever done twice.';
function low(v) { return String(v || '').toLowerCase(); }
function whenOf(fmtWhen, iso) { try { return iso && fmtWhen ? fmtWhen(iso) : ''; } catch (e) { return ''; } }
function body(action, t, more) { return Object.assign({ action: action, chat: t.chat }, t.line ? { line: t.line } : { whole: true }, more || {}); }
var small = { font: '400 13.5px/1.5 ' + SANS, color: C.sub };

// Where a deleted message was. Nobody's name and not a word of it.
export function RemovedNote({ at, fmtWhen, line, children }) {
  var when = whenOf(fmtWhen, at);
  return <div data-line={line} data-hub-chats="removed-line" style={{ textAlign: 'center', font: '600 12px/1.5 ' + SANS, color: C.mute, margin: '10px 0' }}>{REMOVED_WORDS.en} <span dir="rtl" lang="ar" style={{ font: '500 12px ' + AR }}>{REMOVED_WORDS.ar}</span>{when ? ' · ' + when : ''}{children || null}</div>;
}

// the small button under a message, beside the others. With a finger it is as big as Reply (44).
export var DELETE_CSS = '@media (pointer:coarse){[data-hub-chats="line-delete"]{min-height:44px !important;min-width:44px;padding:6px 10px !important;margin:0 -10px}}';
export function DeleteBtn({ who, onDelete }) {
  return <button type="button" data-hub-chats="line-delete" aria-label={'Delete this message' + (who ? ' from ' + who : '')} title="Delete this message for everybody" onClick={onDelete} style={{ background: 'transparent', color: C.red, border: 0, padding: '6px 0', minHeight: 32, font: '600 12.5px ' + SANS, cursor: 'pointer' }}>Delete</button>;
}

// The question. target = { chat, line } (line 0: the whole conversation). stays = a ticket or a meeting was made of it. onDone(target, the answer), onNo().
export function RemoveAsk({ target, call, stays, onDone, onNo }) {
  var [info, setInfo] = useState(null); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var [reason, setReason] = useState(''); var [turn, setTurn] = useState(0);
  var host = useRef(null); var one = useRef(false); var on = useRef(true);
  useEffect(function () { on.current = true; return function () { on.current = false; }; }, []);
  // what goes with it: the Hub says, so that the question can name it
  useEffect(function () {
    var mine = true; setInfo(null); setWrong('');
    Promise.resolve().then(function () { return call(body('remove_ask', target)); }).then(function (j) {
      if (!mine) { return; }
      if (j && j.ok && j.done) { onDone(target, j); return; } // somebody deleted it a moment ago
      if (j && j.ok) { setInfo(j); } else { setInfo(false); setWrong((j && j.error) || 'This could not be read right now.'); }
    }).catch(function () { if (mine) { setInfo(false); setWrong('This could not be read. ' + NO_NET); } });
    return function () { mine = false; };
  }, [target.chat, target.line, turn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { try { if (host.current && host.current.scrollIntoView) { host.current.scrollIntoView({ block: 'nearest' }); } } catch (e) { /* no scroll */ } }, [info]);
  var agrees = (info && info.agreements) || []; var why = agrees.length > 0;
  var yes = function () {
    if (one.current || !info || (why && !reason.trim())) { return; }
    one.current = true; setBusy(true); setWrong('');
    var failed = function (text) { one.current = false; if (on.current) { setBusy(false); setWrong(text); } };
    Promise.resolve().then(function () { return call(body('remove', target, why ? { reason: reason.trim() } : {})); }).then(function (j) {
      if (!j || !j.ok) { failed((j && j.error) || 'It could not be deleted. Try again.'); if (j && j.why === 'agree_reason' && on.current) { setTurn(turn + 1); } return; } // an agreement came in meanwhile
      one.current = false; onDone(target, j);
    }).catch(function () { failed('We could not see if it was deleted. ' + NO_NET); });
  };
  var names = agrees.map(function (a) { return '“' + (a || 'No subject') + '”'; });
  var list = names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  return (
    <div ref={host} data-hub-chats="remove-ask" data-what={target.line ? 'message' : 'chat'} style={{ border: '1px solid ' + C.red, borderRadius: 2, padding: 12, margin: '8px 0', scrollMargin: 12, background: C.bg, color: C.text, fontFamily: SANS }}>
      <div style={{ font: '700 15px/1.45 ' + SANS }}>{target.line ? 'Delete this message for everybody?' : 'Delete this whole conversation for everybody?'}</div>
      <div dir="rtl" lang="ar" style={{ font: '600 14px/1.5 ' + AR, color: C.body, textAlign: 'left' }}>{target.line ? 'تحذف الرسالة دي عند الكل؟' : 'تحذف المحادثة دي كلها عند الكل؟'}</div>
      <div style={Object.assign({}, small, { margin: '6px 0 10px' })}>{target.line ? '“Message removed” stands in its place.' : 'It leaves everybody’s Messages.' + (stays ? ' A ticket or a meeting made from it stays.' : '')} You can bring it back: Messages, then Removed.</div>
      {info && info.problem && target.line ? <div data-hub-chats="remove-problem" style={{ font: '600 13.5px/1.5 ' + SANS, color: C.amber, marginBottom: 10 }}>This conversation is marked as a problem because of this message. The problem goes with it, and does not come back.</div> : null}
      {why ? <div data-hub-chats="remove-agreements" style={{ font: '600 13.5px/1.5 ' + SANS, color: C.amber, marginBottom: 8, overflowWrap: 'anywhere' }}>{agrees.length === 1 ? <>There is an agreement in it: <bdi>{list}</bdi>. It is deleted too, and does not come back.</> : <>There are {agrees.length} agreements in it: <bdi>{list}</bdi>. They are deleted too, and do not come back.</>}</div> : null}
      {why ? <textarea data-hub-chats="remove-reason" dir="auto" aria-label="Reason" placeholder="Why is it deleted? / السبب" value={reason} maxLength={REMOVE_REASON_MAX} rows={2} onChange={function (e) { setReason(e.target.value); }} style={Object.assign({}, FIELD, { resize: 'vertical', marginBottom: 10 })} /> : null}
      <Wrong mark="remove-wrong">{wrong}</Wrong>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {info === false ? <Btn mark="remove-again" flex="1 1 140px" onClick={function () { setTurn(turn + 1); }} ar="حاول تاني">Try again</Btn>
          : <Btn mark="remove-yes" red flex="1 1 140px" disabled={!info || busy || (why && !reason.trim())} onClick={yes} ar="احذف">{busy ? 'Deleting…' : !info ? 'One moment…' : 'Yes, delete it'}</Btn>}
        <Btn mark="remove-no" flex="1 1 110px" disabled={busy} onClick={onNo} ar="لا">No, keep it</Btn>
      </div>
    </div>
  );
}

// Bring back: one press. onDone(the answer)
export function BringBack({ target, call, onDone }) {
  var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var one = useRef(false); var on = useRef(true);
  useEffect(function () { on.current = true; return function () { on.current = false; }; }, []);
  var press = function () {
    if (one.current) { return; }
    one.current = true; setBusy(true); setWrong('');
    var end = function (text) { one.current = false; if (on.current) { setBusy(false); setWrong(text); } };
    Promise.resolve().then(function () { return call(body('bring_back', target)); }).then(function (j) { if (j && j.ok) { end(''); onDone(j); } else { end((j && j.error) || 'It could not be brought back. Try again.'); } })
      .catch(function () { end('We could not see if it came back. ' + NO_NET); });
  };
  return <span style={{ display: 'inline-block' }}><Wrong mark="back-wrong">{wrong}</Wrong><MiniBtn mark="bring-back" gold disabled={busy} onClick={press}>{busy ? 'One moment…' : 'Bring back'} <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR }}>رجّعها</span></MiniBtn></span>;
}

// What was deleted, the newest first. onOpen(chat, line) = open it again; onChanged() = something came back; onBack() = to the list.
export function RemovedList({ call, me, nameOf, fmtWhen, onOpen, onChanged, onBack }) {
  var [got, setGot] = useState(null); var [wrong, setWrong] = useState(''); var [back, setBack] = useState({}); var [turn, setTurn] = useState(0);
  useEffect(function () {
    var on = true; setWrong('');
    Promise.resolve().then(function () { return call({ action: 'removed' }); }).then(function (j) { if (!on) { return; } if (j && j.ok && Array.isArray(j.list)) { setGot(j); } else { setWrong((j && j.error) || 'This could not be read right now.'); } })
      .catch(function () { if (on) { setWrong('This could not be read. Check the internet connection.'); } });
    return function () { on = false; };
  }, [turn]); // eslint-disable-line react-hooks/exhaustive-deps
  var name = function (id) { return low(id) === low(me) ? 'you' : nameOf(id) || 'Someone'; };
  var row = function (r) {
    var key = r.chat + '|' + r.line; var came = back[key]; var others = (r.people || []).filter(function (p) { return low(p) !== low(me); }).map(function (p) { return nameOf(p) || 'Someone'; }).join(', ');
    var mine = (r.people || []).map(low).indexOf(low(me)) !== -1;
    return (
      <div key={key} data-hub-chats="removed-row" style={{ padding: '12px 14px', borderTop: '1px solid ' + C.line, background: C.panel }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}><Block color={C.mute}>{r.line ? 'Message' : 'Whole conversation'}</Block><span style={{ font: '400 12.5px/1.4 ' + SANS, color: C.sub, textAlign: 'right' }}>Removed by {name(r.by)} · {whenOf(fmtWhen, r.at)}</span></div>
        <div dir="auto" style={{ font: '700 15px/1.35 ' + SANS, color: r.subject ? C.text : C.sub, marginTop: 8, overflowWrap: 'anywhere' }}>{r.subject || 'No subject'}</div>
        <div dir="auto" style={Object.assign({}, small, { overflowWrap: 'anywhere' })}>{others}</div>
        {r.text ? <div style={{ borderLeft: '3px solid ' + C.line2, padding: '2px 0 2px 10px', marginTop: 8 }}>
          <div style={{ font: '600 12.5px/1.45 ' + SANS, color: C.sub }}>{r.line ? 'Written' : r.n > 1 ? r.n + ' messages. The last one' : 'Written'} by {name(r.from)} · {whenOf(fmtWhen, r.wrote)}</div>
          <div dir="auto" style={{ font: '400 14px/1.5 ' + SANS, color: C.body, overflowWrap: 'anywhere' }}>{r.text}</div></div> : null}
        {r.reason ? <div dir="auto" style={Object.assign({}, small, { marginTop: 6, overflowWrap: 'anywhere' })}>Reason: {r.reason}</div> : null}
        <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          {came ? <><Block color={C.green} mark="came-back">Back for everybody</Block>{came.closed ? <span style={small}>It is closed: the same people have another open one with this subject.</span> : null}{mine ? <MiniBtn mark="back-open" gold onClick={function () { onOpen(r.chat, r.line); }}>Open</MiniBtn> : null}</>
            : <BringBack target={{ chat: r.chat, line: r.line }} call={call} onDone={function (j) { setBack(function (o) { var n = Object.assign({}, o); n[key] = { closed: j.closed === true }; return n; }); onChanged(); }} />}
        </div>
      </div>
    );
  };
  return (
    <div data-hub-chats="removed" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}>
        <MiniBtn mark="removed-back" onClick={onBack}>‹ Messages</MiniBtn>
        <span style={{ font: '700 16px/1.3 ' + SANS, color: C.text }}>Removed <span dir="rtl" lang="ar" style={{ font: '600 14px ' + AR, color: C.gold }}>المحذوفات</span></span>
      </div>
      <div style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto' }}>
        {wrong ? <div style={{ padding: 14 }}><Wrong mark="removed-wrong">{wrong}</Wrong><Btn mark="removed-again" onClick={function () { setTurn(turn + 1); }} ar="حاول تاني">Try again</Btn></div> : null}
        {!got && !wrong ? <div style={{ padding: 14, font: '500 14px/1.5 ' + SANS, color: C.sub }}>Reading…</div> : null}
        {got && !got.list.length ? <div data-hub-chats="removed-none" style={{ padding: 14, font: '400 14px/1.5 ' + SANS, color: C.sub }}>Nothing was deleted.</div> : null}
        {got ? got.list.map(row) : null}
        {got && got.more ? <div style={{ padding: 14, font: '400 13px/1.5 ' + SANS, color: C.sub, borderTop: '1px solid ' + C.line }}>These are the newest {got.list.length}. Older ones stay deleted.</div> : null}
      </div>
    </div>
  );
}
