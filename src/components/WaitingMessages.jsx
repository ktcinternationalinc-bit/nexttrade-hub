'use client';
// v55.83-ALW — the messages that still wait for the person who is signed in, as a list that is always there (Max 28 Dec 2026: "For all users.
// Is there a place for them that keeps open messages that have not been conceded and opened ... Should that be built."). One drawing, two
// places: on top of Messages (HubChats.jsx) and in the Phone alerts box on Home (PhoneAlerts.jsx). The rows come from the Hub (waitingNow in
// message-morning-server.js, the same rule as the list of 8 AM) and are only this person's own; they wait in the store of HubChats.
//   Not opened             a message this person has not opened and not acknowledged, or an agreement that is not opened;
//   Opened, no answer yet  opened, and still without a reply, an Acknowledge, or a yes or a no.
// v55.83-AMV (Max 30 Dec 2026: "when there is a response...and i open the messagepanel.. the actuall conversation that has a new response should
// also be blinking"): in Messages (blink) every line of the first part blinks until it is opened or acknowledged. Home keeps its lines still.
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React from 'react';
import { C, SANS, AR, LBL, Block } from './chat-look';
import { waitParts } from '../lib/side-tabs';

var PRESS = { borderRadius: 2, padding: '9px 14px', minHeight: 44, font: '700 12.5px ' + SANS, letterSpacing: '.08em', whiteSpace: 'nowrap', flex: '1 1 auto', cursor: 'pointer' };

var MARKS = { Problem: C.red, Confirm: C.amber, Solved: C.green };
// one line. say = the newest words of the conversation, mark = what the conversation says about a problem (both only in Messages)
function WaitRow({ r, say, mark, busy, onOpen, onAck, blink }) {
  var news = !!blink && !r.opened;
  var off = busy ? { cursor: 'default', opacity: busy === r.id ? 1 : 0.55 } : null;
  return (
    <div data-wait="row" data-id={r.id} data-kind={r.kind} data-opened={r.opened ? '1' : '0'} data-hub-blink={news ? 'row' : undefined} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '9px 12px', padding: '11px 14px', borderTop: '1px solid ' + C.line, background: news ? C.news : C.panel, boxShadow: 'inset ' + (news ? 7 : 4) + 'px 0 0 ' + (r.opened ? C.amber : C.red) }}>
      <div style={{ flex: '999 1 230px', minWidth: 0, overflowWrap: 'anywhere' }}>
        <div dir="auto" data-wait="subject" style={{ font: '700 15px/1.35 ' + SANS, color: C.text, textAlign: 'left' }}>{r.no}</div>
        <div data-wait="who" style={{ font: '500 13px/1.45 ' + SANS, color: C.body, marginTop: 2 }}>{r.what}</div>
        {say ? <div dir="auto" data-wait="say" style={{ font: '400 13px/1.45 ' + SANS, color: C.sub, marginTop: 2, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{say}</div> : null}
        {mark || r.urgent ? <div style={{ marginTop: 5, display: 'flex', flexWrap: 'wrap', gap: 6 }}>{r.urgent ? <Block color={C.red} mark="wait-urgent">Urgent: write an answer</Block> : null}{mark ? <Block color={MARKS[mark]} mark="wait-problem">{mark}</Block> : null}</div> : null}
      </div>
      <div style={{ display: 'flex', gap: 8, flex: '1 1 auto' }}>
        {r.ack && r.ack.length ? <button type="button" data-wait="ack" disabled={!!busy} onClick={function () { onAck(r); }} aria-label={'Acknowledge ' + r.no}
          style={Object.assign({ background: '#000000', color: C.text, border: '1px solid ' + C.sub }, PRESS, off)}>{busy === r.id ? 'SAVING…' : 'ACKNOWLEDGE'}</button> : null}
        <button type="button" data-wait="open" disabled={!!busy} onClick={function () { onOpen(r); }} aria-label={'Open ' + (r.kind === 'agreement' ? 'the agreement ' : 'the message ') + r.no}
          style={Object.assign({ background: C.gold, color: '#000000', border: '1px solid ' + C.gold }, PRESS, off)}>OPEN</button>
      </div>
    </div>
  );
}

// rows = what waits; busy = the line whose Acknowledge is on its way, wrong = it could not be saved. sayOf(conversation) = its newest words,
// markOf(conversation) = 'Problem', 'Confirm', 'Solved' or ''. blink = what is not opened blinks. Nothing waits: Messages says so (quiet), Home shows nothing here.
export default function WaitingMessages({ rows, busy, wrong, onOpen, onAck, sayOf, markOf, quiet, blink }) {
  var p = waitParts(rows); var n = (rows || []).length;
  var part = function (list, words, ar, color, mark) {
    return !list.length ? null : (
      <div data-wait={mark}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '7px 14px', borderTop: '1px solid ' + C.line, background: '#000000' }}>
          <Block color={color} mark="wait-part">{words} · {list.length}</Block>
          <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR, color: C.sub }}>{ar}</span>
        </div>
        {list.map(function (r) { return <WaitRow key={r.id} r={r} say={sayOf && r.kind === 'chat' ? sayOf(r.chat) : ''} mark={markOf && r.kind === 'chat' ? markOf(r.chat) : ''} busy={busy} onOpen={onOpen} onAck={onAck} blink={blink} />; })}
      </div>
    );
  };
  if (!n) {
    return !quiet ? null : (
      <div data-wait="none" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderTop: '1px solid ' + C.line, font: '600 13.5px/1.4 ' + SANS, color: C.green }}>
        <span>No message waits for you.</span><span dir="rtl" lang="ar" style={{ font: '600 12.5px ' + AR }}>ما فيش رسايل مستنياك</span>
      </div>
    );
  }
  return (
    <div data-wait="list" role="region" aria-label="Messages waiting for you">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 14px', borderTop: '1px solid ' + C.line, background: '#000000' }}>
        <span data-wait="head" style={Object.assign({}, LBL, { fontSize: 12, letterSpacing: '.1em', color: C.gold })}>Messages waiting for you · {n}</span>
        <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR, color: C.gold }}>رسايل مستنياك</span>
      </div>
      {wrong ? <div data-wait="wrong" role="alert" style={{ background: C.red, color: '#000000', font: '600 13.5px/1.45 ' + SANS, padding: '9px 14px' }}>{wrong}</div> : null}
      {part(p.fresh, 'Not opened', 'لسه ما اتفتحتش', C.red, 'not-opened')}
      {part(p.opened, 'Opened, no answer yet', 'اتفتحت ومستنية ردك', C.amber, 'no-answer')}
      <div data-wait="note" style={{ font: '400 12.5px/1.5 ' + SANS, color: C.sub, padding: '9px 14px', borderTop: '1px solid ' + C.line }}>A message stays here until you write back or press Acknowledge. One that needs no answer leaves when you open it.</div>
    </div>
  );
}
