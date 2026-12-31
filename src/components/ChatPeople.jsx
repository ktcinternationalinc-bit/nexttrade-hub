'use client';
// v55.83-ANB (Max 31 Dec 2026, on his phone: "I can't see to select the people to add to message. Should be a click to bring out forward
// list of names"). On a new conversation the names used to stand above the form and were the only part that could get smaller: a long message
// left no room for them. Now one big button says who it is for, always in the same place; a press brings the whole list of names forward, over
// the form, until Done is pressed. The ticks are the same ones as before and count at once.
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, AR, LBL, Btn } from './chat-look';

// "Sam" · "Sam and Lee" · "Sam, Lee, Kim and 2 more"
export function forWhom(names) {
  var n = (names || []).filter(Boolean);
  if (n.length > 4) { return n.slice(0, 3).join(', ') + ' and ' + (n.length - 3) + ' more'; }
  return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
}

// names = the ticked ones; children = the lines to tick; extra = a quick button beside the title; startOpen = only for the tests
export default function ChatPeople({ names, children, extra, startOpen }) {
  var [open, setOpen] = useState(!!startOpen); var press = useRef(null); var box = useRef(null); var was = useRef(false);
  useEffect(function () {
    if (open && box.current) { box.current.focus({ preventScroll: true }); }
    if (!open && was.current && press.current) { press.current.focus({ preventScroll: true }); }
    was.current = open;
  }, [open]);
  var got = (names || []).filter(Boolean); var some = got.length > 0; var close = function () { setOpen(false); };
  return (
    <div data-hub-chats="who-for" style={{ flex: '0 0 auto', padding: '10px 14px 12px', borderBottom: '1px solid ' + C.line }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}><span style={Object.assign({}, LBL, { color: C.gold })}>Who is it for? <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR, letterSpacing: 0 }}>لمين؟</span></span>{extra || null}</div>
      <button ref={press} type="button" data-hub-chats="choose-people" aria-haspopup="dialog" aria-expanded={open} onClick={function () { setOpen(true); }}
        style={{ display: 'flex', width: '100%', boxSizing: 'border-box', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 52, padding: '8px 14px', textAlign: 'left', cursor: 'pointer', borderRadius: 2, background: some ? '#000000' : C.gold, color: some ? C.text : '#000000', border: '1px solid ' + C.gold }}>
        {some ? <span dir="auto" data-hub-chats="chosen" style={{ minWidth: 0, font: '700 16px/1.35 ' + SANS, overflowWrap: 'anywhere' }}>{forWhom(got)}</span>
          : <span style={{ font: '700 16px/1.35 ' + SANS }}>+ Choose people <span dir="rtl" lang="ar" style={{ font: '600 14px ' + AR }}>اختار الأشخاص</span></span>}
        {some ? <span style={Object.assign({}, LBL, { flex: '0 0 auto', fontSize: 12, letterSpacing: '.08em', color: C.gold })}>Change <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR, letterSpacing: 0 }}>تغيير</span></span> : null}
      </button>
      {open ? (
        <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Who is it for?" data-hub-chats="people-list" onKeyDown={function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 5, display: 'flex', flexDirection: 'column', background: C.panel, outline: 'none' }}>
          <div style={{ flex: '0 0 auto', padding: '12px 14px 10px', borderBottom: '1px solid ' + C.gold }}>
            <div style={{ font: '700 17px/1.3 ' + SANS, color: C.text }}>Who is it for? <span dir="rtl" lang="ar" style={{ font: '600 15px ' + AR }}>لمين؟</span></div>
            <div style={{ font: '400 13px/1.45 ' + SANS, color: C.sub }}>Tick one person or several. <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>علّم على شخص أو أكتر.</span></div>
          </div>
          <div data-hub-chats="people-rows" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain' }}>{children}</div>
          <div style={{ flex: '0 0 auto', display: 'flex', padding: '10px 14px 14px', borderTop: '1px solid ' + C.line }}>
            <Btn mark="people-done" gold flex="1 1 auto" onClick={close} ar="تمام">{some ? 'Done · ' + got.length + (got.length === 1 ? ' person' : ' people') : 'Done'}</Btn>
          </div>
        </div>
      ) : null}
    </div>
  );
}
