'use client';
// v55.83-AIJ — "Alerts & messages", left menu → Set-up. Only the owner's own sign-in sees it (Max 23 Dec 2026: "where I can select who
// that message goes to originally ... an admin portal where I see all the messages that are sent ... Like only me").
//   1 · Your own alerts (OwnAlerts.jsx, v55.83-AIP): the owner makes alerts himself.
//   2 · Who gets which alert: one row per automatic alert, the names it goes to, who gets it when nobody opened it in 2 hours, ON / OFF.
//       Every tap is saved at once as a new line; the old line stays (Show the changes).
//   3 · Every message sent in the Hub: conversations, team messages, Ask Max and automatic alerts in one list. Read only: nothing here
//       marks a message as read, and nobody is told.
// It never talks to the database itself: everything goes through /api/alerts-messages (the `call` the page gives it), and the server
// checks on every call that the caller is the owner. It reads when it is opened, on a filter and on Refresh; it never polls.
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ALERT_ROWS, alertRow } from '../lib/alert-rules';
import { MSG_KIND_WORDS, waitWords } from '../lib/all-messages';
import { removedLine, paperState, answerRows, agreementTime, bossDeletes, AGREE_NOTE_MAX } from '../lib/agreements';
import { wordsOfLine } from '../lib/chat-files';
import { ticketWords } from '../lib/chat-tickets'; // a ticket made of a message
import { eventWords } from '../lib/chat-events'; // a meeting made of a message
import { Attached } from './AgreementExtras'; // v55.83-AKS
import { LineFiles } from './ChatFiles'; // v55.83-AKQ: photos and files, and agreements in full (Max 26 Dec 2026)
import { C, SANS, LBL, Block, Btn, Err, BOX, H2, SUB, ARL, Chip, Add } from './alerts-ui';
import { RemoveAsk, BringBack } from './ChatDelete'; // v55.83-AMF
import { REMOVED } from '../lib/chat-removed';
import OwnAlerts from './OwnAlerts'; // v55.83-AIP
import { OneListTeam } from './OneList'; // v55.83-ALX

// v55.83-AKQ — from Messages straight to box 3, on the conversations (Max 26 Dec 2026: "I'll go into someone's drop down and see their
// conversations"). want = it was pressed and is not shown yet.
var toAll = { want: false, tell: null };
export function showEveryMessage() { toAll.want = true; if (toAll.tell) { toAll.tell(); } }
var TONE_ANSWER = { green: C.green, red: C.red, amber: C.amber, grey: C.grey };
// v55.83-AMF — delete one message (line) or the whole conversation (line 0), with one question (Max 29 Dec 2026: "i should as super admin have ability
// to delete a message or thread")
export function DeleteHere({ chat, line, go, onDone }) {
  var [ask, setAsk] = useState(false);
  return ask ? <RemoveAsk target={{ chat: chat, line: line }} call={go} onDone={function () { setAsk(false); onDone(); }} onNo={function () { setAsk(false); }} />
    : <Btn small mark={line ? 'line-delete' : 'chat-delete'} onClick={function () { setAsk(true); }}>{line ? 'Delete' : 'Delete conversation'}</Btn>;
}
// an agreement as it stands: its exact words, and each person with the answer and the time
export function AgreementShown({ row, nameOf, go, onDone }) {
  var st = paperState(row); var [ask, setAsk] = useState(''); var [bad, setBad] = useState(''); var [reason, setReason] = useState('');
  var end = function () { if (ask === 'busy') { return; } setAsk('busy'); setBad(''); go({ action: 'agree_back', id: row.id, reason: reason.trim() }).then(function (j) { setAsk(''); if (j && j.ok) { onDone(); } else { setBad((j && j.error) || LOST); } }); };
  return (
    <div data-am="one-agreement" style={{ borderTop: '1px solid ' + C.line, marginTop: 6, paddingTop: 6 }}>
      <div dir="auto" style={{ font: '400 14px/1.5 ' + SANS, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.words}</div>
      <Attached x={row.attached} />
      {row.belongs ? <div dir="auto" style={{ font: '400 12.5px/1.5 ' + SANS, color: C.sub }}>Belongs to: {row.belongs}</div> : null}
      <div data-am="agreement-state" style={Object.assign({}, LBL, { color: row.state === 'agreed' ? C.green : row.state === 'not_agreed' ? C.red : row.state === 'waiting' ? C.amber : C.grey, margin: '8px 0 4px' })}>{st.label}</div>
      {answerRows(row, null, nameOf).map(function (r) { return <div key={r.id} data-am="agreement-person" style={{ display: 'flex', flexWrap: 'wrap', columnGap: 10, font: '400 13px/1.6 ' + SANS, color: C.body }}><b dir="auto" style={{ color: C.text }}>{r.name}</b><span style={{ color: TONE_ANSWER[r.tone] || C.sub }}>{r.what}</span>{r.at ? <span style={{ color: C.sub }}>{agreementTime(r.at)}</span> : null}{r.note ? <span dir="auto" style={{ flex: '1 1 100%', color: C.sub, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.note}</span> : null}</div>; })}
      {go && bossDeletes(row) ? <div data-am="agreement-delete" style={{ marginTop: 8 }}><Err text={bad} />
        {ask ? <><div style={{ font: '600 13px/1.5 ' + SANS, color: C.text, marginBottom: 8 }}>{row.state === 'agreed' ? 'Delete this agreement? Everybody agreed to it. After this it does not count any more and nobody sees it.' : 'Delete this agreement? Nobody is asked to agree to it any more, and nobody sees it.'} The chat keeps a small note that you removed it, with the reason.</div><textarea data-am="agreement-delete-reason" dir="auto" aria-label="Reason" placeholder="Why is it deleted?" value={reason} maxLength={AGREE_NOTE_MAX} rows={2} onChange={function (e) { setReason(e.target.value); }} style={{ width: '100%', boxSizing: 'border-box', background: C.bg, color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '8px 10px', font: '400 16px/1.4 ' + SANS, marginBottom: 8, resize: 'vertical' }} /><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Btn small mark="agreement-delete-yes" disabled={ask === 'busy' || !reason.trim()} onClick={end}>{ask === 'busy' ? 'Deleting…' : 'Yes, delete it'}</Btn><Btn small mark="agreement-delete-no" disabled={ask === 'busy'} onClick={function () { setAsk(''); }}>No, keep it</Btn></div></>
          : <Btn small mark="agreement-delete-ask" onClick={function () { setAsk('sure'); }}>Delete agreement</Btn>}</div> : null}
    </div>
  );
}

var TONE = { green: C.green, amber: C.amber, red: C.red, grey: C.grey };
// columns that stay in line on a desk; on a phone the same cells stand under each other
var CSS = '[data-am="grid"]{display:grid;grid-template-columns:minmax(200px,1.15fr) minmax(280px,2fr) minmax(190px,1.1fr) 84px;column-gap:16px}' +
  '[data-am="two"]{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:14px;align-items:start}' +
  '[data-am="small"]{display:none}' +
  '[data-am="one-table"]{width:100%;border-collapse:collapse}' +
  '@media (max-width:899px){[data-am="grid"]{grid-template-columns:minmax(0,1fr);row-gap:8px}[data-am="grid"][data-head="1"]{display:none}[data-am="small"]{display:block}' +
  '[data-am="one-table"],[data-am="one-table"] tbody,[data-am="one-table"] tr{display:block}[data-am="one-table"] thead{display:none}[data-am="one-table"] tr{border-bottom:1px solid #303a46;padding:8px 0}' +
  '[data-am="one-table"] td{display:grid;grid-template-columns:130px minmax(0,1fr);gap:10px;border-bottom:0!important;padding:4px 0!important}[data-am="one-table"] td [data-am="small"]{padding-top:3px}' +
  '[data-am="two"]{grid-template-columns:minmax(0,1fr)}[data-am="two"][data-one="1"] [data-am="left"]{display:none}[data-am="two"][data-one="0"] [data-am="right"]{display:none}}' +
  '@media (min-width:900px){[data-am="back"]{display:none!important}}';

var WARN = {
  nobody_today: 'Nobody on this list can get it any more, so it goes to the people the Hub picks, as before.',
  nobody_owner: 'Nobody on this list can check bills any more, so the alert comes to you.',
  no_job: 'Nobody gets it: the person who has this job in Work assignments (Home, the work feed) cannot open it, or nobody has the job. Add a name here.',
  job_unread: 'The Hub could not read right now who has this job. Press Refresh.',
  one_signer: 'If this person signs first, the alert goes to everyone else who may sign.',
};

// One alert.
export function RuleRow({ r, view, busy, error, undo, nameOf, fmtWhen, onChange, onUndo }) {
  var row = alertRow(r.kind);
  var plus = row.mode === 'plus';
  var shown = r.people !== null ? r.people : plus ? [] : r.today;
  var can = function (id) { return r.may.indexOf(id) !== -1; };
  var pick = function (has) { return view.people.filter(function (p) { return can(p.id) && has.indexOf(p.id) === -1; }).map(function (p) { return { id: p.id, name: nameOf(p.id) }; }); };
  var send = function (c) { onChange(r, Object.assign({ kind: r.kind, on: r.on, people: r.people, next: r.next, was: r.id }, c)); };
  var without = function (list, id) { return list.filter(function (x) { return x !== id; }); };
  var chipsFor = function (list, take, mark) {
    return list.map(function (id) { return <Chip key={id} mark={mark} name={nameOf(id)} bad={!can(id)} busy={busy} onOff={function () { take(id); }} />; });
  };
  var skipped = r.cannot.map(nameOf);
  return (
    <div data-am="rule" data-kind={r.kind} data-on={r.on ? '1' : '0'} style={{ borderTop: '1px solid ' + C.line, padding: '13px 0' }}>
      <div data-am="grid">
        <div>
          <div style={{ font: '700 14.5px/1.4 ' + SANS, color: C.text }}>{row.name} {row.isNew ? <Block color={C.gold} mark="new">New</Block> : null}</div>
          <div dir="rtl" lang="ar" style={Object.assign({}, ARL, { textAlign: 'left' })}>{row.ar}</div>
          {row.note ? <div style={{ font: '400 12.5px/1.45 ' + SANS, color: C.sub, marginTop: 2 }}>{row.note}</div> : null}
        </div>
        <div>
          <div data-am="small" style={Object.assign({}, LBL, { color: C.gold, marginBottom: 4 })}>It goes to</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {plus ? <Chip fixed mark="fixed" name={row.fixed} /> : null}
            {chipsFor(shown, function (id) { send({ people: without(shown, id) }); }, 'who')}
            {row.alone ? null : <Add mark="add-who" busy={busy} people={pick(shown)} onPick={function (id) { send({ people: shown.concat([id]) }); }} />}
          </div>
          {!plus && r.people === null && r.kind !== 'bill_check' ? <div data-am="picked" style={{ font: '400 12.5px/1.45 ' + SANS, color: C.sub, marginTop: 4 }}>{row.job ? 'The person who has this job in Work assignments.' : 'Everyone the Hub picks by itself, as until now.'}</div> : null}
          {!plus && r.people !== null && r.kind !== 'bill_check' ? <button type="button" data-am="as-before" disabled={!!busy} onClick={function () { send({ people: null }); }} style={{ background: 'transparent', color: C.gold, border: 0, padding: '6px 0 0', font: '600 12.5px ' + SANS, textDecoration: 'underline', cursor: 'pointer' }}>{row.job ? 'Back to the person who has this job' : 'Back to everyone the Hub picks'}</button> : null}
        </div>
        <div>
          <div data-am="small" style={Object.assign({}, LBL, { color: C.gold, marginBottom: 4 })}>If nobody opens it in 2 hours</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {r.next.length ? chipsFor(r.next, function (id) { send({ next: without(r.next, id) }); }, 'next') : <Chip mark="nobody" name="nobody" />}
            {row.alone ? null : <Add mark="add-next" busy={busy} people={pick(shown.concat(r.next))} onPick={function (id) { send({ next: r.next.concat([id]) }); }} />}
          </div>
        </div>
        <div>
          <button type="button" data-am="switch" role="switch" aria-checked={r.on} aria-label={row.name} disabled={!!busy} onClick={function () { send({ on: !r.on }); }}
            style={Object.assign({}, LBL, { background: r.on ? C.green : C.grey, color: '#000000', border: 0, borderRadius: 2, minHeight: 34, minWidth: 58, padding: '0 12px', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 })}>{r.on ? 'On' : 'Off'}</button>
        </div>
      </div>
      {r.on && r.warn ? <div data-am="warn" style={{ font: '600 13px/1.45 ' + SANS, color: C.amber, marginTop: 8 }}>{WARN[r.warn] || ''}</div> : null}
      {skipped.length ? <div data-am="skipped" style={{ font: '600 13px/1.45 ' + SANS, color: C.red, marginTop: 8 }}>Skipped, because they cannot open this in the Hub any more: {skipped.join(', ')}.</div> : null}
      {!r.on ? <div data-am="is-off" style={{ font: '400 12.5px/1.45 ' + SANS, color: C.sub, marginTop: 8 }}>{row.isNew ? 'Off: this alert is not sent.' : 'Off: nobody is alerted. The work itself still waits in the Hub.'}</div> : null}
      <Err text={error} />
      {undo ? <div data-am="saved" style={{ font: '600 13px/1.45 ' + SANS, color: C.green, marginTop: 8 }}>Saved. It works from the next alert on. <button type="button" data-am="undo" disabled={!!busy} onClick={onUndo} style={{ background: 'transparent', color: C.gold, border: 0, padding: '4px 8px', font: '700 13px ' + SANS, textDecoration: 'underline', cursor: 'pointer' }}>Undo</button></div>
        : r.changed_at ? <div data-am="last" style={{ font: '400 12px/1.45 ' + SANS, color: C.grey, marginTop: 6 }}>Last changed {fmtWhen(r.changed_at)}</div> : null}
    </div>
  );
}

function toWords(item, nameOf) {
  if (item.to === 'everyone') { return 'everyone'; }
  var rung = (item.detail || {}).rung; // Ask Max: nobody is named when the history names nobody
  if (rung === 'off') { return 'nobody (this alert was OFF)'; }
  if (rung === 'unknown') { return 'not known who was alerted'; }
  var n = (item.to || []).map(nameOf);
  return n.length > 3 ? n.slice(0, 3).join(', ') + ' +' + (n.length - 3) : n.join(', ') || 'nobody';
}
// the two lines of a message in the list: { top, under }
export function messageWords(item, nameOf) {
  var d = item.detail || {};
  if (item.kind === 'chat') { return { top: nameOf(item.from) + ' → ' + toWords(item, nameOf), under: 'Conversation · ' + (item.title ? '“' + item.title + '” · ' : '') + d.lines + (d.more ? '+' : '') + (d.lines === 1 ? ' line' : ' lines') + (d.about ? ' · about a team message' : '') }; }
  if (item.kind === 'team') { return { top: nameOf(item.from) + ' → ' + toWords(item, nameOf), under: 'Team message · “' + item.title + '”' + (d.off ? ' · taken down' : '') }; }
  if (item.kind === 'ask') { return { top: nameOf(item.from) + ' → ' + toWords(item, nameOf), under: 'Ask Max · draft invoice ' + (d.invoice || '(number not known)') }; }
  var to = toWords(item, nameOf);
  var how = d.via === 'passed' ? 'passed on to ' + to + ' after ' + (d.hours === 1 ? '1 hour' : (d.hours || 2) + ' hours') : d.via === 'copy' ? d.what + (d.what === 'given to' ? ' someone' : '') + ' · copy to ' + to : d.what === 'given to' ? 'given to ' + to : (d.what ? d.what + ' · ' : '') + 'to ' + to;
  return { top: item.title, under: 'Automatic · ' + how };
}
function statusWord(s, fmtWhen, nowMs) {
  var wait = s.since ? waitWords(s.since, nowMs) : '';
  return s.word + (s.at ? ' ' + fmtWhen(s.at) : '') + (wait ? ' · ' + wait : '');
}

function Cell({ at, why, words, fmtWhen }) {
  if (at) { return <span style={{ color: C.green }}>{String(fmtWhen(at)).replace(/ (?=[AP]M\b)/, '\u00a0')}{words ? <span style={{ display: 'block', font: '400 12px/1.4 ' + SANS, color: C.sub }}>{words}</span> : null}</span>; }
  return <span style={{ color: why ? C.amber : C.grey }}>{why || 'not yet'}</span>;
}
// One message in full. Read only.
export function MessageCard({ one, nameOf, fmtWhen, onEarlier, onOpenKey, busy, go }) {
  var byName = function (id) { var n = nameOf(id); return n === 'You' ? 'you' : n; }; // in the middle of a line
  var d = one.detail || {}; var chat = one.kind === 'chat' ? String(one.key || '').replace(/^chat:/, '') : ''; var again = function () { onOpenKey(one.key); }; // v55.83-AMF
  var item = { kind: one.kind, from: one.from, to: one.to, title: one.title, detail: Object.assign({ lines: 0 }, d) };
  var top = one.kind === 'auto' ? one.title : nameOf(one.from) + ' → ' + toWords(item, nameOf);
  var under = one.kind === 'chat' ? 'Conversation · started ' + fmtWhen(one.at) + (one.closed_at ? ' · closed ' + fmtWhen(one.closed_at) + ' by ' + nameOf(one.closed_by) : ' · open')
    : one.kind === 'team' ? 'Team message · ' + fmtWhen(one.at) + (one.level === 'urgent' ? ' · urgent' : '') + (one.off ? ' · taken down' : '')
    : one.kind === 'ask' ? 'Ask Max · draft invoice ' + (d.invoice || '(number not known)') + (d.release ? ' · release ' + d.release : '') + ' · ' + fmtWhen(one.at)
    : messageWords(item, nameOf).under + ' · ' + fmtWhen(one.at);
  var th = Object.assign({}, LBL, { color: C.gold, textAlign: 'left', padding: '8px 10px 8px 0', borderBottom: '1px solid ' + C.line2, verticalAlign: 'bottom', whiteSpace: 'nowrap', background: 'transparent' });
  var td = { font: '500 13px/1.45 ' + SANS, color: C.text, padding: '9px 10px 9px 0', borderBottom: '1px solid ' + C.line, verticalAlign: 'top' };
  var cols = ['First sent to', 'Sent', 'On the phone', 'Opened', one.kind === 'team' ? 'Acknowledged' : one.kind === 'auto' ? 'Acted' : 'Answered'];
  var small = function (i) { return <span data-am="small" style={Object.assign({}, LBL, { color: C.gold })}>{cols[i]}</span>; }; // the heading beside the value, on a phone only
  return (
    <div data-am="one" data-key={one.key}>
      <div dir="auto" style={{ font: '700 16px/1.35 ' + SANS, color: C.text }}>{top}</div>
      <div dir="auto" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginBottom: 10 }}>{under}</div>
      {one.title && (one.kind === 'team' || one.kind === 'chat') ? <div dir="auto" data-am="one-title" style={{ font: '700 15px/1.4 ' + SANS, color: C.text, marginBottom: 6, overflowWrap: 'anywhere' }}>{one.title}</div> : null}
      {one.about ? <div data-am="one-about" style={{ border: '1px solid ' + C.gold, borderRadius: 2, padding: '8px 10px', marginBottom: 10 }}><div style={Object.assign({}, LBL, { color: C.gold })}>It answers this message from {nameOf(one.about.by)}</div><div dir="auto" style={{ font: '700 14px/1.4 ' + SANS, color: C.text, marginTop: 4, overflowWrap: 'anywhere' }}>{one.about.title}</div><div dir="auto" style={{ font: '400 13.5px/1.5 ' + SANS, color: C.body, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{one.about.text}</div></div> : null}
      {one.removed ? <div data-am="one-removed" style={{ border: '1px solid ' + C.red, borderRadius: 2, padding: '10px 12px', marginBottom: 10, font: '600 13.5px/1.5 ' + SANS, color: C.text }}>This conversation was removed by {byName(one.removed.by)} · {fmtWhen(one.removed.at)}{one.removed.reason ? <span dir="auto" style={{ display: 'block', fontWeight: 400, color: C.body, overflowWrap: 'anywhere' }}>Reason: {one.removed.reason}</span> : null}{go ? <div style={{ marginTop: 8 }}><BringBack target={{ chat: chat, line: 0 }} call={go} onDone={again} /></div> : null}</div>
        : chat && go ? <div style={{ marginBottom: 10 }}><DeleteHere key={chat} chat={chat} line={0} go={go} onDone={again} /></div> : null}
      {one.more ? <div style={{ marginBottom: 8 }}><Btn small mark="earlier" disabled={busy} onClick={onEarlier}>Show earlier lines</Btn></div> : null}
      <div data-am="one-lines" style={{ maxHeight: 420, overflowY: 'auto' }}>
        {(one.lines || []).map(function (l) {
          if (l.kind === REMOVED) { return <div key={l.id} data-am="one-gone" style={{ font: '600 12.5px/1.6 ' + SANS, color: C.sub, padding: '4px 2px 8px' }}>Message removed by {byName(l.removed && l.removed.by)} · {fmtWhen(l.removed && l.removed.at)} {go ? <BringBack target={{ chat: chat, line: l.id }} call={go} onDone={again} /> : null}</div>; }
          if (l.kind !== 'text') { return <div key={l.id} data-am="one-mark" style={{ font: '400 12.5px/1.5 ' + SANS, color: C.sub, padding: '4px 2px 8px' }}>{l.kind === 'withdrawn' ? removedLine(l.text, nameOf(l.by)) : nameOf(l.by)} {l.kind === 'closed' ? 'closed the conversation' : l.kind === 'reopened' ? 'opened it again' : l.kind === 'subject' ? 'set the subject' + (l.text ? ': ' + l.text : '') : l.kind === 'agreed' ? 'agreed. ' + (l.text || '') : l.kind === 'not_agreed' ? 'did not agree. ' + (l.text || '') : l.kind === 'withdrawn' ? '' : ticketWords(l.kind, l.text) || eventWords(l.kind) || 'changed something here'} · {fmtWhen(l.at)}</div>; }
          return (
            <div key={l.id} data-am="one-line" style={{ background: C.panel2, border: '1px solid ' + C.line, borderRadius: 2, padding: '8px 11px', marginBottom: 8 }}>
              <div style={{ font: '700 13px/1.4 ' + SANS, color: C.text }}>{l.by ? nameOf(l.by) : 'The Hub'} <span style={{ fontWeight: 400, color: C.sub }}>{fmtWhen(l.at)}</span></div>
              <div dir="auto" style={{ font: '400 14px/1.5 ' + SANS, color: C.body, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{l.files || l.files_failed ? wordsOfLine({ body: l.text, files: l.files, files_failed: l.files_failed }) : l.text}</div>
              <LineFiles line={l} />
              {l.agreement ? <AgreementShown row={l.agreement} nameOf={nameOf} go={go} onDone={function () { onOpenKey(one.key); }} /> : chat && go ? <div style={{ marginTop: 6 }}><DeleteHere chat={chat} line={l.id} go={go} onDone={again} /></div> : null}
            </div>
          );
        })}
      </div>
      <div style={{ overflowX: 'auto', marginTop: 6 }}>
        <table data-am="one-table">
          <thead><tr>{cols.map(function (h) { return <th key={h} style={th}>{h}</th>; })}</tr></thead>
          <tbody>
            {(one.table || []).map(function (t) {
              return (
                <tr key={t.id} data-am="one-person">
                  <td style={td}>{small(0)}<span><b dir="auto">{nameOf(t.id)}</b>{t.reply ? <button type="button" data-am="to-reply" onClick={function () { onOpenKey(t.reply); }} style={{ display: 'block', background: 'transparent', color: C.gold, border: 0, padding: '4px 0', font: '600 12.5px ' + SANS, textDecoration: 'underline', cursor: 'pointer' }}>See the reply</button> : null}</span></td>
                  <td style={td}>{small(1)}<Cell at={t.sent} why={t.sent ? '' : 'not sent'} fmtWhen={fmtWhen} /></td>
                  <td style={td}>{small(2)}<Cell at={t.phone} why={t.phone_why} fmtWhen={fmtWhen} /></td>
                  <td style={td}>{small(3)}<Cell at={t.opened} words={one.kind === 'chat' ? t.words : ''} fmtWhen={fmtWhen} /></td>
                  <td style={td}>{small(4)}<Cell at={t.answered} words={one.kind === 'chat' || one.kind === 'team' ? '' : t.words} fmtWhen={fmtWhen} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

var LOST = 'The Hub could not be reached. Check the internet connection and try again.';
export default function AlertsMessages({ call, fmtWhen, listCall }) {
  var when = useCallback(function (v) { try { return v && fmtWhen ? fmtWhen(v) : ''; } catch (e) { return ''; } }, [fmtWhen]);
  var [view, setView] = useState(null);         // box 1 as the server says it is: { me, rows, people, gone, names }
  var [viewError, setViewError] = useState('');
  var [busy, setBusy] = useState('');           // the alert being saved
  var [errs, setErrs] = useState({});           // what went wrong, per alert
  var [undo, setUndo] = useState(null);         // { kind, back: the row as it was }
  var [changes, setChanges] = useState(null);   // null = folded | 'busy' | { error } | { list }
  var [q, setQ] = useState({ kind: '', person: '', waiting: false });
  var [list, setList] = useState(null);         // null = not read yet
  var [next, setNext] = useState(null);
  var [names, setNames] = useState({});
  var [me, setMe] = useState('');
  var [listBusy, setListBusy] = useState(false);
  var [listError, setListError] = useState('');
  var [now, setNow] = useState(0); var [turn, setTurn] = useState(0); // turn: Refresh was pressed
  var [one, setOne] = useState(null); var [oneKey, setOneKey] = useState(''); var [oneBusy, setOneBusy] = useState(false); var [oneError, setOneError] = useState('');
  var callRef = useRef(call); callRef.current = call;
  var partRef = useRef(null); // box 3
  useEffect(function () {
    var take3 = function () { if (toAll.want) { setQ(function (o) { return o.kind === 'chat' ? o : Object.assign({}, o, { kind: 'chat' }); }); setOneKey(''); setOne(null); } if (toAll.want && partRef.current && partRef.current.scrollIntoView) { partRef.current.scrollIntoView({ block: 'start' }); } };
    toAll.tell = take3; take3();
    return function () { if (toAll.tell === take3) { toAll.tell = null; } };
  }, []);
  useEffect(function () { // the boxes above it grow when they were read: then it is brought into view for good
    if (!toAll.want || !view || !list) { return; }
    toAll.want = false; if (partRef.current && partRef.current.scrollIntoView) { partRef.current.scrollIntoView({ block: 'start' }); }
  }, [view, list]);
  var saving = useRef(false); var alive = useRef(true); var asked = useRef(0); var opened = useRef(0);
  useEffect(function () { alive.current = true; return function () { alive.current = false; }; }, []);
  var go = useCallback(function (b) { return Promise.resolve().then(function () { return callRef.current(b); }).then(function (j) { return j && typeof j === 'object' ? j : { ok: false, error: LOST }; }, function () { return { ok: false, error: LOST }; }); }, []);
  var nameOf = function (id) { return !id ? 'Somebody' : id === me ? 'You' : names[id] || (view && view.gone && view.gone[id]) || 'Somebody who left'; };
  var take = function (j) { if (j.names) { setNames(function (o) { return Object.assign({}, o, j.names); }); } if (j.me) { setMe(j.me); } if (j.now) { setNow(j.now); } };

  var loadRules = useCallback(function () {
    return go({ action: 'rules' }).then(function (j) { if (!alive.current) { return; } if (j.ok) { take(j); setView(j); setViewError(''); } else { setViewError(j.error || LOST); } });
  }, [go]); // eslint-disable-line react-hooks/exhaustive-deps
  var loadList = useCallback(function (query, from) {
    var mine = ++asked.current;
    setListBusy(true); setListError('');
    return go(Object.assign({ action: 'list' }, query, from ? { before: from } : {})).then(function (j) {
      if (!alive.current || mine !== asked.current) { return; } // another filter was pressed meanwhile: this answer is not for it
      setListBusy(false);
      if (!j.ok) { setListError(j.error || LOST); return; }
      take(j); setNext(j.next || null);
      setList(function (o) { return from && o ? o.concat(j.list.filter(function (x) { return !o.some(function (y) { return y.key === x.key; }); })) : j.list; });
    });
  }, [go]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { loadRules(); }, [loadRules]);
  useEffect(function () { loadList(q, null); }, [q, loadList]);

  // save one change; back = the row as it was, for Undo
  function save(r, change, isUndo) {
    if (saving.current) { return; } // a second press before the first one is saved
    saving.current = true; setBusy(r.kind); setErrs(function (e) { var n = Object.assign({}, e); delete n[r.kind]; return n; }); setUndo(null);
    go(Object.assign({ action: 'save' }, change)).then(function (j) {
      saving.current = false; if (!alive.current) { return; }
      setBusy('');
      if (j.ok) { take(j); setView(j); setChanges(null); if (!isUndo) { setUndo({ kind: r.kind, back: { on: r.on, people: r.people, next: r.next } }); } return; }
      setErrs(function (e) { var n = Object.assign({}, e); n[r.kind] = j.error || LOST; return n; });
      if (j.stale || j.saved) { loadRules(); }
    });
  }
  function undoIt(r) { if (undo && undo.kind === r.kind) { save(r, { kind: r.kind, on: undo.back.on, people: undo.back.people, next: undo.back.next, was: r.id }, true); } }
  function showChanges() {
    if (changes) { setChanges(null); return; }
    setChanges('busy');
    go({ action: 'changes' }).then(function (j) { if (alive.current) { setChanges(j.ok ? { list: j.list } : { error: j.error || LOST }); } });
  }
  function openOne(key, earlier) {
    var mine = ++opened.current;
    setOneKey(key); setOneBusy(true); setOneError(''); if (!earlier) { setOne(null); }
    go(earlier ? { action: 'one', key: key, earlier: earlier } : { action: 'one', key: key }).then(function (j) {
      if (!alive.current || mine !== opened.current) { return; }
      setOneBusy(false);
      if (!j.ok) { setOneError(j.error || LOST); return; }
      take(j);
      setOne(function (o) { return earlier && o && o.key === j.one.key ? Object.assign({}, o, { lines: j.one.lines.concat(o.lines), more: j.one.more }) : j.one; });
    });
  }
  function refresh() { setErrs({}); setUndo(null); setChanges(null); setTurn(function (n) { return n + 1; }); loadRules(); loadList(q, null); if (oneKey) { openOne(oneKey); } }
  var people = view ? view.people.map(function (p) { return { id: p.id, name: nameOf(p.id) }; }) : [];

  return (
    <div data-am="root" style={{ background: C.bg, color: C.text, minHeight: '70vh', padding: 12, fontFamily: SANS }}>
      <style>{CSS}</style>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 14 }}>
        <div>
          <h1 style={{ font: '800 23px/1.25 ' + SANS, color: C.text, margin: 0, textTransform: 'uppercase' }}>Alerts &amp; messages</h1>
          <p style={SUB}>Only your own sign-in sees this screen.</p>
          <p dir="rtl" lang="ar" style={Object.assign({}, ARL, { textAlign: 'left' })}>التنبيهات والرسائل: الشاشة دي بتظهر لك إنت بس.</p>
        </div>
        <Btn mark="refresh" onClick={refresh} disabled={listBusy && !list}>Refresh</Btn>
      </div>

      {listCall ? <OneListTeam call={listCall} /> : null}{/* v55.83-ALX: who has the one list (a trial) */}

      <OwnAlerts go={go} nameOf={nameOf} take={take} when={when} turn={turn} />

      <section data-am="rules" style={BOX}>
        <h2 style={H2}>2 · Alerts the Hub already sends</h2>
        <p style={SUB}>Press × to take a name off, or + add to put one on. Every tap is saved, and it works from the next alert on.</p>
        <p data-am="hours" style={SUB}>Passing on after 2 hours, bills to check and late tickets only ring from 8 AM to 8 PM Eastern. What waits at night goes out at 8 AM.</p>
        <p dir="rtl" lang="ar" style={Object.assign({}, ARL, { textAlign: 'left' })}>مين يوصله كل تنبيه: × تشيل اسم، و + تزود اسم.</p>
        <Err text={viewError} />
        {!view && !viewError ? <p style={SUB}>Loading…</p> : null}
        {view ? (
          <div style={{ marginTop: 12 }}>
            <div data-am="grid" data-head="1" style={{ paddingBottom: 8 }}>
              {['When this happens', 'It goes to', 'If nobody opens it in 2 hours', 'Alert'].map(function (h) { return <div key={h} style={Object.assign({}, LBL, { color: C.gold })}>{h}</div>; })}
            </div>
            {ALERT_ROWS.map(function (row) {
              var r = view.rows.filter(function (x) { return x.kind === row.kind; })[0];
              return r ? <RuleRow key={r.kind} r={r} view={view} busy={!!busy} error={errs[r.kind]} undo={!!undo && undo.kind === r.kind} nameOf={nameOf} fmtWhen={when} onChange={function (rr, c) { save(rr, c, false); }} onUndo={function () { undoIt(r); }} /> : null;
            })}
            <div style={{ borderTop: '1px solid ' + C.line, paddingTop: 12 }}>
              <Btn small mark="changes" onClick={showChanges}>{changes ? 'Hide the changes' : 'Show the changes'}</Btn>
              {changes === 'busy' ? <p style={SUB}>Loading…</p> : null}
              {changes && changes.error ? <Err text={changes.error} /> : null}
              {changes && changes.list ? (
                <div data-am="changes-list" style={{ marginTop: 8 }}>
                  {changes.list.length ? changes.list.map(function (c) {
                    var row = alertRow(c.kind);
                    return <div key={c.id} data-am="change" style={{ borderTop: '1px solid ' + C.line, padding: '8px 0', font: '400 13px/1.5 ' + SANS, color: C.body }}><b style={{ color: C.text }}>{row ? row.name : c.kind}</b>: {c.words}<span style={{ color: C.sub }}> · {c.by} · {when(c.at)}</span></div>;
                  }) : <p style={SUB}>Nothing was changed yet: every alert goes where the Hub always sent it.</p>}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      <section ref={partRef} data-am="messages" style={BOX}>
        <h2 style={H2}>3 · Every message sent in the Hub</h2>
        <p style={SUB}>Team messages, conversations, Ask Max and automatic alerts, in one list. Nobody is told that you read them here. “Delete” takes a message or a conversation away for everybody.</p>
        <p dir="rtl" lang="ar" style={Object.assign({}, ARL, { textAlign: 'left' })}>كل الرسائل اللي اتبعتت في الهَب: محدش بيعرف إنك قريتها. “Delete” بتشيل الرسالة أو المحادثة من عند الكل.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '12px 0' }}>
          {[['', 'All'], ['chat', 'Conversations'], ['team', 'Team messages'], ['ask', 'Ask Max'], ['auto', 'Automatic alerts']].map(function (k) {
            return <Btn key={k[0] || 'all'} mark={'filter-' + (k[0] || 'all')} on={q.kind === k[0]} onClick={function () { setQ(Object.assign({}, q, { kind: k[0] })); }}>{k[1]}</Btn>;
          })}
          <select data-am="filter-person" aria-label="Person" value={q.person} onChange={function (e) { setQ(Object.assign({}, q, { person: e.target.value })); }}
            style={{ background: q.person ? C.gold : '#000000', color: q.person ? '#000000' : C.text, border: '1px solid ' + (q.person ? C.gold : C.line2), borderRadius: 2, minHeight: 40, padding: '0 10px', font: '600 13px ' + SANS, maxWidth: 220 }}>
            <option value="" style={{ background: '#000000', color: '#ffffff' }}>Person: everyone</option>
            {people.map(function (p) { return <option key={p.id} value={p.id} style={{ background: '#000000', color: '#ffffff' }}>{p.name}</option>; })}
          </select>
          <Btn mark="filter-waiting" on={q.waiting} onClick={function () { setQ(Object.assign({}, q, { waiting: !q.waiting })); }}>Not answered yet</Btn>
        </div>
        <Err text={listError} />
        <div data-am="two" data-one={oneKey ? '1' : '0'}>
          <div data-am="left" style={{ border: '1px solid ' + C.line, borderRadius: 2, opacity: listBusy && list ? 0.6 : 1 }}>
            {!list && !listError ? <p style={Object.assign({}, SUB, { padding: '0 14px 12px' })}>Loading…</p> : null}
            {list && !list.length && !next ? <p data-am="none" style={Object.assign({}, SUB, { padding: '4px 14px 14px' })}>{q.kind || q.person || q.waiting ? 'No message like that.' : 'No message was sent yet.'}</p> : null}
            {(list || []).map(function (it) {
              var w = messageWords(it, nameOf);
              return (
                <button key={it.key} type="button" data-am="row" data-key={it.key} data-kind={it.kind} aria-pressed={oneKey === it.key} onClick={function () { openOne(it.key); }}
                  style={{ display: 'flex', width: '100%', textAlign: 'left', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, background: oneKey === it.key ? C.panel2 : 'transparent', color: C.text, border: 0, borderBottom: '1px solid ' + C.line, borderLeft: '4px solid ' + (oneKey === it.key ? C.gold : 'transparent'), borderRadius: 0, padding: '11px 14px 11px 10px', cursor: 'pointer' }}>
                  <span style={{ minWidth: 0, flex: '1 1 auto' }}>
                    <span dir="auto" style={{ display: 'block', font: '700 14px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{w.top}</span>
                    <span dir="auto" style={{ display: 'block', font: '400 12.5px/1.5 ' + SANS, color: C.sub, overflowWrap: 'anywhere' }}>{w.under} · {when(it.at)}</span>
                  </span>
                  <span style={{ flex: '0 0 auto', maxWidth: '46%', textAlign: 'right' }}><Block mark="status" color={TONE[it.status.tone] || C.grey}>{statusWord(it.status, when, now)}</Block></span>
                </button>
              );
            })}
            {next ? <div style={{ padding: 12 }}><Btn mark="older" disabled={listBusy} onClick={function () { loadList(q, next); }}>{listBusy ? 'Loading…' : list && list.length ? 'Show older messages' : 'Nothing in the newest ones. Look further back'}</Btn></div> : null}
          </div>
          <div data-am="right" style={{ border: '1px solid ' + C.line, borderRadius: 2, padding: '12px 14px', minHeight: 120 }}>
            {oneKey ? <div data-am="back" style={{ marginBottom: 10 }}><Btn small mark="to-list" onClick={function () { opened.current++; setOneKey(''); setOne(null); setOneError(''); setOneBusy(false); }}>← Back to the list</Btn></div> : null}
            {!oneKey ? <p style={Object.assign({}, SUB, { margin: 0 })}>Press a message to read it here, and to see how far it got with each person.</p> : null}
            {oneBusy && !one ? <p style={Object.assign({}, SUB, { margin: 0 })}>Loading…</p> : null}
            <Err text={oneError} />
            {one ? <MessageCard one={one} go={go} nameOf={nameOf} fmtWhen={when} busy={oneBusy} onEarlier={function () { openOne(one.key, one.lines[0] && one.lines[0].id); }} onOpenKey={function (k) { openOne(k); }} /> : null}
          </div>
        </div>
      </section>
    </div>
  );
}
