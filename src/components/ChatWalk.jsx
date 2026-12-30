'use client';
// v55.83-AMO — the row with Previous and Next on top of a conversation (Max 30 Dec 2026), so nobody has to go back to the list for the
// next one. The rules are in lib/message-walk.js. It also stands there while a conversation is still being read, so two presses in a row work.
import React from 'react';
import { C, SANS, AR } from './chat-look';
import { listBar } from '../lib/now-open';

export var WALK_CSS = '[data-hub-chats="walk"] button:focus-visible{outline:3px solid #ffffff;outline-offset:-4px}@media (max-height:820px){[data-hub-chats="walk"] button{min-height:38px !important}}';

function Step({ mark, to, onGo, say, children }) {
  return (
    <button type="button" data-hub-chats={mark} disabled={!to} onClick={function () { if (to) { onGo(to); } }} aria-label={say} title={to ? say : undefined}
      style={{ flex: '1 1 0', minWidth: 0, minHeight: 44, background: '#000000', color: to ? C.gold : C.mute, border: 0, borderRadius: 0, padding: '6px 12px', font: '700 13px/1.2 ' + SANS, letterSpacing: '.06em', textTransform: 'uppercase', cursor: to ? 'pointer' : 'default', opacity: to ? 1 : 0.6, whiteSpace: 'nowrap' }}>{children}</button>
  );
}
// at = walkAt(…); onGo(id) opens that conversation
export default function ChatWalk({ at, onGo }) {
  if (!at || at.of < 2 || listBar()) { return null; } // v55.83-AMQ: while they go through the one list, its own strip has the NEXT
  var ar = { display: 'block', font: '500 11.5px ' + AR, letterSpacing: 0, marginTop: 1 };
  return (
    <div data-hub-chats="walk" role="navigation" aria-label="Previous and next conversation" style={{ flex: '0 0 auto', display: 'flex', alignItems: 'stretch', borderBottom: '1px solid ' + C.gold, background: '#000000' }}>
      <Step mark="walk-prev" to={at.prev} onGo={onGo} say="Previous conversation">‹ Previous<span dir="rtl" lang="ar" style={ar}>السابقة</span></Step>
      <span data-hub-chats="walk-at" aria-live="polite" style={{ flex: '0 0 auto', alignSelf: 'center', padding: '0 10px', borderLeft: '1px solid ' + C.line2, borderRight: '1px solid ' + C.line2, font: '600 12.5px/1.3 ' + SANS, color: C.body, textAlign: 'center', whiteSpace: 'nowrap' }}>{at.n} of {at.of}{at.open ? '' : ' closed'}</span>
      <Step mark="walk-next" to={at.next} onGo={onGo} say="Next conversation">Next ›<span dir="rtl" lang="ar" style={ar}>التالية</span></Step>
    </div>
  );
}
