'use client';
// v55.83-AMD — answer one message of a conversation (Max 29 Dec 2026: "need to be able to reply a specific message in a message so they know what
// we areferencing ... this is just an option"). ReplyBtn: the small Reply on every message. ReplyBar: above the box to type in, which message is
// being answered, with an X that takes it off. LineQuote: on top of the message that was sent; a press goes to the message it answers. Who does
// not press Reply sees and does nothing new. Rules: ../lib/chat-reply.js.
import React, { useEffect, useRef } from 'react';
import { quoteFiles } from '../lib/chat-reply';
import { C, SANS, AR } from './chat-look';

// a finger gets a big enough place on a phone, without making every message taller and without lying over another button; on a computer the mouse shows what can be pressed
export var REPLY_CSS = '[data-hub-chats="reply"]{min-height:28px;margin:-6px -8px -4px 0}[data-hub-chats="reply"][data-note]{margin:-4px 0}'
  + '@media (hover:hover){[data-hub-chats="reply"]:hover{background:#000000 !important}button[data-hub-chats="quote"]:hover{filter:brightness(1.35)}}'
  + '[data-hub-chats="reply"]:active,button[data-hub-chats="quote"]:active{transform:none}'
  + '[data-hub-chats="reply"]:focus-visible,button[data-hub-chats="quote"]:focus-visible,[data-hub-chats="reply-off"]:focus-visible{outline:2px solid ' + C.gold + ';outline-offset:1px}'
  + '@media (pointer:coarse){[data-hub-chats="reply"]{min-height:44px;margin:-13px -10px -11px 0}[data-hub-chats="reply"][data-note]{margin:-8px 0 -4px}button[data-hub-chats="quote"]{min-height:44px;margin-top:12px !important}}';

function Arrow() { return <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" style={{ flex: '0 0 auto' }}><path d="M10 5l-6 6 6 6M5 11h9a6 6 0 0 1 6 6v2" /></svg>; }

export function ReplyBtn({ onReply, who, note }) {
  return (
    <button type="button" data-hub-chats="reply" data-note={note ? 'yes' : undefined} onClick={onReply} aria-label={'Reply to this message' + (who ? ' from ' + who : '')} title="Reply to this message"
      style={{ flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 5, background: 'transparent', color: C.gold, border: 0, borderRadius: 2, padding: '0 8px', font: '700 12.5px ' + SANS, letterSpacing: 0, textTransform: 'none', cursor: 'pointer', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>
      <Arrow />Reply <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR }}>رد</span>
    </button>
  );
}

var two = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere', textAlign: 'start' }; // Arabic words start at the right, as in the message itself
// what the quoted message says: its first words, and Photo or File. noteWords = a small note of the conversation in words
export function QuoteWords({ q, noteWords }) {
  if (q.gone) { return <span data-hub-chats="quote-gone" style={{ color: C.sub }}>This message was removed. <span dir="rtl" lang="ar" style={{ font: '500 12.5px ' + AR }}>الرسالة دي اتشالت.</span></span>; }
  if (q.failed) { return <span style={{ color: C.sub }}>An earlier message. Press to see it. <span dir="rtl" lang="ar" style={{ font: '500 12.5px ' + AR }}>رسالة قديمة. اضغط عشان تشوفها.</span></span>; }
  if (q.kind !== 'text') { return <span dir="auto" style={two}>{noteWords ? noteWords(q) : ''}</span>; }
  var f = quoteFiles(q); var rest = q.text || q.name || '';
  if (!f) { return <span dir="auto" style={two}>{rest}</span>; } // the words say themselves on which side they start
  return <span style={two}><bdi style={{ fontWeight: 700, color: C.text }}>{f.en} <span lang="ar" style={{ font: '600 12px ' + AR }}>{f.ar}</span></bdi>{rest ? ' · ' : ''}<bdi>{rest}</bdi></span>;
}
var name = { display: 'block', font: '700 12.5px/1.35 ' + SANS, color: C.gold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
var said = { display: 'block', font: '400 13px/1.4 ' + SANS, color: C.body };

// On top of a message that answers another one. A message that was removed cannot be opened, so it is no button then.
export function LineQuote({ q, who, onGo, noteWords }) {
  if (!q) { return null; }
  var look = { display: 'block', width: '100%', boxSizing: 'border-box', margin: '6px 0 4px', padding: '6px 10px', background: '#000000', border: 0, borderLeft: '4px solid ' + (q.gone ? C.mute : C.gold), borderRadius: 0, textAlign: 'left' };
  var inner = <>{q.gone || q.failed ? null : <span dir="auto" style={name}>{who}</span>}<span style={said}><QuoteWords q={q} noteWords={noteWords} /></span></>;
  if (q.gone || !onGo) { return <div data-hub-chats="quote" data-gone={q.gone ? 'yes' : undefined} style={look}>{inner}</div>; }
  return <button type="button" data-hub-chats="quote" data-of={q.id} title="Go to that message" onClick={function () { onGo(q.id); }} style={Object.assign({ cursor: 'pointer' }, look)}>{inner}</button>;
}

// Above the box to type in: the message that is being answered. mine = it is my own.
export function ReplyBar({ q, who, mine, onOff, noteWords }) {
  var host = useRef(null); var id = q ? q.id : 0;
  // the bar takes room from the messages: the one that is being answered stays in sight, everything else stays where it is
  useEffect(function () {
    if (!id) { return; }
    try {
      var area = host.current.closest('[data-hub-chats="thread"]').querySelector('[data-hub-chats="lines"]'); var el = area.querySelector('[data-line="' + id + '"]');
      if (!el) { return; }
      var a = area.getBoundingClientRect(); var b = el.getBoundingClientRect(); var up = Math.min(b.bottom + 8 - a.bottom, b.top - a.top - 8);
      if (up > 0) { area.scrollTop += up; }
    } catch (e) { /* the bar shows, only nothing moved */ }
  }, [id]);
  if (!q) { return null; }
  return (
    <div ref={host} data-hub-chats="reply-bar" style={{ display: 'flex', alignItems: 'stretch', gap: 8, marginBottom: 8, background: '#000000', borderLeft: '4px solid ' + (q.gone ? C.mute : C.gold) }}>
      <span style={{ flex: '1 1 auto', minWidth: 0, padding: '6px 0 6px 10px' }}>
        <span style={name}><bdi>{q.gone ? 'Reply to a message' : mine ? 'Reply to your own message' : 'Reply to ' + who}</bdi> <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR }}>رد على الرسالة دي</span></span>
        <span style={said}><QuoteWords q={q} noteWords={noteWords} /></span>
      </span>
      <button type="button" data-hub-chats="reply-off" onClick={onOff} aria-label="Take it off: write an ordinary message" title="Take it off" style={{ flex: '0 0 auto', width: 44, minHeight: 44, background: 'transparent', color: C.text, border: 0, borderLeft: '1px solid ' + C.line, borderRadius: 0, font: '700 16px ' + SANS, cursor: 'pointer' }}>✕</button>
    </div>
  );
}
