'use client';
// v55.83-AKF — agreements in Messages (Max 25 Dec 2026: "This is what we use for agreements, all that stuff"; to the plan and its pictures:
// "3: all of it"). Somebody writes the exact words, the others answer once: I agree, or I do not agree. Nothing can be changed afterwards;
// a change is a new version. The screens: the form, the box that asks, the list, the paper to read and print, the line in a conversation.
// Everything is decided by the Hub server (/api/chats, src/lib/agreements-server.js); here it is only shown.
import React, { useEffect, useRef, useState } from 'react';
import { keyForSend, chatTitle, CHAT_KEPT_KEY_MS, CHAT_BOX_ARM_MS } from '../lib/chats';
import { AGREE_SUBJECT_MAX, AGREE_WORDS_MAX, AGREE_BELONGS_MAX, AGREE_NOTE_MAX, cleanWords, stateWords, waitsForMe, waitsForOthers, agreementDone, canUndo, canMove, needsReason, canEdit, peopleIn, answerRows, nameIn, agreementTime, agreementDay, agreementPage, paperState, agreementLine, lineName } from '../lib/agreements';
import { mayAskChange } from '../lib/agreement-extras'; // v55.83-AKS
import { Attached, AttachFields, ChangesAsked, AskChange } from './AgreementExtras';
import { markParts } from '../lib/chat-find';
import { WaitLine } from './WaitStrip'; // v55.83-ALP: how many wait behind it
import { C, SANS, AR, LBL, TONE, Veil, Block, Btn, MiniBtn, Wrong, Label, FIELD } from './chat-look';

function low(v) { return String(v === undefined || v === null ? '' : v).toLowerCase(); }
var NO_NET = ' Check the internet connection and try again.';
var ANSWER_WAIT_MS = 20000; // an answer that does not come back in this time counts as not saved: pressing again is safe, nothing is saved twice
function soon(call, body) {
  var t = null; var cap = new Promise(function (ok, no) { t = setTimeout(function () { no(new Error('late')); }, ANSWER_WAIT_MS); });
  return Promise.race([Promise.resolve().then(function () { return call(body); }), cap]).then(function (j) { clearTimeout(t); return j; }, function (e) { clearTimeout(t); throw e; });
}
// A box on top of the Hub: the keyboard goes to it, its buttons answer after a moment (again with every step), and may() refuses a press that
// comes right after a press somewhere else: the second press of a double press on another pop-up that lay over it never answers for anybody.
function useBox(step) {
  var host = useRef(null); var elsewhere = useRef(0); var [armed, setArmed] = useState(false);
  useEffect(function () {
    try { // unless another pop-up lies over it
      if (typeof document !== 'undefined' && document.querySelector && !document.querySelector('[data-phone-alerts="pop-host"], [data-team-message="popup"]')) {
        if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
        if (host.current && host.current.focus) { host.current.focus(); }
      }
    } catch (e) { /* it works without the focus move */ }
    if (typeof window === 'undefined') { return undefined; }
    var pressed = function (e) { if (!(host.current && e && e.target && host.current.contains(e.target))) { elsewhere.current = Date.now(); } };
    window.addEventListener('click', pressed, true);
    return function () { window.removeEventListener('click', pressed, true); };
  }, []);
  useEffect(function () { setArmed(false); var t = setTimeout(function () { setArmed(true); }, CHAT_BOX_ARM_MS); return function () { clearTimeout(t); }; }, [step]);
  return { host: host, armed: armed, may: function () { return armed && Date.now() - elsewhere.current >= CHAT_BOX_ARM_MS; } };
}

// My agreements, read when they are needed and again when something changed. seen = changes whenever one is made or answered.
export function useAgreements(callRef, myId, on, seen) {
  var [list, setList] = useState(null); var [more, setMore] = useState(false); var [state, setState] = useState(''); // '' | 'busy' | 'failed' | 'more'
  var [show, setShow] = useState(null); // the one that is open: { id, busy | failed | gone | row }
  var turn = useRef(0); var look = useRef(0);
  function forget() { turn.current++; look.current++; setList(null); setMore(false); setState(''); setShow(null); }
  useEffect(function () { forget(); }, [myId]); // eslint-disable-line react-hooks/exhaustive-deps
  function load() {
    var mine = ++turn.current; setState('busy');
    return Promise.resolve().then(function () { return callRef.current({ action: 'agreements' }); }).then(function (j) {
      if (turn.current !== mine) { return; }
      if (j && j.ok) { setList(j.list || []); setMore(!!j.more); setState(''); } else { setState('failed'); }
    }).catch(function () { if (turn.current === mine) { setState('failed'); } });
  }
  function older() {
    if (!list || !list.length || !more || state === 'busy' || state === 'more') { return; }
    var mine = turn.current; setState('more');
    Promise.resolve().then(function () { return callRef.current({ action: 'agreements', before: list[list.length - 1].number }); }).then(function (j) {
      if (turn.current !== mine) { return; }
      setState('');
      if (j && j.ok) { setList(function (l) { var have = {}; (l || []).forEach(function (a) { have[a.id] = true; }); return (l || []).concat((j.list || []).filter(function (a) { return !have[a.id]; })); }); setMore(!!j.more); }
    }).catch(function () { if (turn.current === mine) { setState(''); } });
  }
  function read(id) { return Promise.resolve().then(function () { return callRef.current({ action: 'agreement', id: id }); }); }
  function open(id, quiet) {
    var mine = ++look.current;
    if (!quiet) { setShow({ id: id, busy: true }); }
    read(id).then(function (j) {
      if (look.current !== mine) { return; }
      if (j && j.ok) { setShow({ id: id, row: j.agreement }); } else if (j && j.why === 'agree_undone') { setShow({ id: id, failed: true, gone: true, undone: true }); } else if (!quiet) { setShow({ id: id, failed: true, gone: !!j && j.why === 'agree_not_yours' }); }
    }).catch(function () { if (look.current === mine && !quiet) { setShow({ id: id, failed: true }); } });
  }
  useEffect(function () { if (on) { load(); if (show && show.row) { open(show.id, true); } } }, [on, seen, myId]); // eslint-disable-line react-hooks/exhaustive-deps
  var by = {}; (list || []).forEach(function (a) { by[low(a.id)] = a; });
  return { list: list, by: by, more: more, state: state, show: show, load: load, older: older, open: open, read: read, close: function () { look.current++; setShow(null); } };
}

function Lead({ children }) { return <div style={{ font: '400 14px/1.5 ' + SANS, color: C.sub, padding: '16px 14px' }}>{children}</div>; }

// The list. rows = what the search found (then without the buttons on top), or nothing: all of mine. compact = one narrow column.
export function AgreementList({ ag, rows, me, nameOf, compact, nowMs, filter, onFilter, onOpen, words, near, onNew }) {
  var all = rows || ag.list;
  if (!all) { return ag.state === 'failed' ? <div style={{ padding: 14 }}><Wrong mark="agree-failed">Your agreements could not be read right now.</Wrong><Btn mark="agree-again" onClick={ag.load} ar="حاول تاني">Try again</Btn></div> : <Lead>Reading your agreements…</Lead>; }
  var sets = { all: all, me: all.filter(function (a) { return waitsForMe(a, me); }), others: all.filter(function (a) { return waitsForOthers(a, me); }) };
  var on = rows ? 'all' : filter; var shown = sets[on] || all;
  var pick = function (id, label) {
    var is = on === id;
    return <button key={id} type="button" data-hub-chats={'agree-' + id} aria-pressed={is} onClick={function () { onFilter(id); }} style={{ background: is ? C.gold : '#000000', color: is ? '#000000' : C.text, border: '1px solid ' + (is ? C.gold : C.sub), borderRadius: 2, padding: '8px 11px', minHeight: 40, font: '700 13px ' + SANS, cursor: 'pointer' }}>{label} {sets[id].length}{ag.more ? '+' : ''}</button>;
  };
  var mark = function (t) { return words && words.length ? markParts(t, words, near).map(function (p, i) { return p.on ? <mark key={i} style={{ background: C.gold, color: '#000000', padding: '0 2px' }}>{p.t}</mark> : <React.Fragment key={i}>{p.t}</React.Fragment>; }) : t; };
  return (
    <div data-hub-chats="agree-list">
      {!rows && onNew ? <div style={{ padding: '12px 14px 0', display: 'flex' }}><Btn mark="agree-start" gold flex="1 1 auto" onClick={onNew} ar="اتفاق جديد">+ New agreement</Btn></div> : null}
      {!rows ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '12px 14px' }}>{pick('all', 'All')}{pick('me', 'Waiting for me')}{pick('others', 'Waiting for others')}</div> : null}
      {!shown.length ? <Lead>{rows ? 'No agreement has this.' : on === 'me' ? 'No agreement waits for you.' : on === 'others' ? 'No agreement waits for others.' : onNew ? 'No agreement yet. Press + New agreement.' : 'No agreement yet. Open a conversation and press + Agreement.'}</Lead> : null}
      {shown.map(function (found) {
        // v55.83-AMB (Max 28 Dec 2026: "should be greyed out if ... agreements all signed"): one that everybody agreed to is grey. What the search
        // found may be older than what was read since (somebody signed meanwhile): the newer one counts.
        var a = (rows && ag.by[low(found.id)]) || found; var done = agreementDone(a);
        var st = stateWords(a, me, nameOf); var is = ag.show && low(ag.show.id) === low(a.id);
        var block = <Block color={done ? C.mute : TONE[st.tone]} mark="agree-state" wrap>{st.label}</Block>; var day = <span style={{ font: '500 13px ' + SANS, color: done ? C.mute : C.sub, whiteSpace: 'nowrap' }}>{agreementDay(a.at, nowMs)}</span>;
        return (
          <button key={a.id} type="button" data-hub-chats="agree-row" data-id={a.id} data-done={done ? 'Agreed' : undefined} aria-current={is ? 'true' : undefined} onClick={function () { onOpen(a.id); }}
            style={{ display: 'grid', gridTemplateColumns: compact ? '34px minmax(0,1fr) fit-content(44%)' : '44px minmax(0,1fr) 190px 62px', columnGap: 10, alignItems: 'center', width: '100%', textAlign: 'left', background: is ? '#1e1803' : done ? C.bg : 'transparent', color: done ? C.mute : C.text, border: 0, borderTop: '1px solid ' + C.line, borderLeft: '4px solid ' + (is ? C.gold : 'transparent'), borderRadius: 0, padding: '11px 14px 11px 10px', cursor: 'pointer', fontFamily: SANS }}>
            <span style={{ font: '700 14px ' + SANS, color: done ? C.mute : C.gold }}>{a.number}</span>
            <span style={{ minWidth: 0 }}>
              <span dir="auto" style={{ display: 'block', font: (done ? '600' : '700') + ' 15px/1.35 ' + SANS, overflowWrap: 'anywhere' }}>{mark(a.subject)}</span>
              <span dir="auto" style={{ display: 'block', font: '400 13px/1.45 ' + SANS, color: done ? C.mute : C.sub, overflowWrap: 'anywhere' }}>{peopleIn(a, me, nameOf)}{a.belongs ? <> · {mark(a.belongs)}</> : null}</span>
            </span>
            {compact ? <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>{block}{day}</span> : <><span style={{ minWidth: 0 }}>{block}</span><span style={{ textAlign: 'right' }}>{day}</span></>}
          </button>
        );
      })}
      {!rows && ag.more ? <div style={{ padding: 14, borderTop: '1px solid ' + C.line, display: 'flex' }}><Btn mark="agree-more" flex="1 1 auto" disabled={ag.state === 'more'} onClick={ag.older} ar="المزيد">{ag.state === 'more' ? 'Reading…' : 'Show more'}</Btn></div> : null}
    </div>
  );
}

// v55.83-AKX — under an agreement. Delete agreement: only for a super admin, on every agreement (Max 26 Dec 2026: "Only the super admins can
// delete it"). It asks once more, with the reason when everybody agreed or somebody else wrote it. Then it is gone from every screen, for
// everybody, and the conversation keeps a note that it was removed: onDone(id, that line). Its writer has Edit until somebody agreed, or once a
// change was asked for: onEdit(agreement with its words); and Move: onMove(agreement with its words) has the other conversation chosen ("I put in
// wrong chat"), and it is removed here once it is sent there.
export function UndoAgreement({ row, me, boss, call, onDone, onChanged, onMove, onEdit }) {
  var [sure, setSure] = useState(false); var [busy, setBusy] = useState(''); var [wrong, setWrong] = useState(''); var [reason, setReason] = useState(''); var one = useRef(false); var asks = useRef(null);
  var mine = low(row.by) === low(me); var why = needsReason(row, me); // everybody agreed, or somebody else wrote it: only with a reason
  var del = canUndo(row, me, boss); var edit = canEdit(row, me) && !!onEdit; var move = canMove(row, me) && !!onMove; // for a super admin it stands beside Yes, delete it
  useEffect(function () { if (sure && asks.current && asks.current.scrollIntoView) { asks.current.scrollIntoView({ block: 'nearest' }); } }, [sure]); // on a phone it opens under the edge
  var end = function (why) { one.current = false; setBusy(''); setSure(false); setWrong(why || ''); };
  var press = function (what) {
    if (one.current) { return; }
    one.current = true; setBusy(what); setWrong('');
    soon(call, what === 'undo' ? Object.assign({ action: 'agree_back', id: row.id }, why ? { reason: reason.trim() } : {}) : { action: 'agreement', id: row.id }).then(function (j) {
      if (what === 'edit' && j && j.ok && j.agreement) { if (canEdit(j.agreement, me)) { end(''); onEdit(j.agreement); } else { end('Somebody agreed to it in the meantime, so its words are locked. ' + (del ? 'Delete it and write a new one.' : 'They can be changed once somebody asks for a change.')); onChanged(); } return; }
      if (j && j.ok && (what !== 'move' || j.agreement)) { end(''); if (what === 'move') { onMove(j.agreement); } else { onDone(row.id, j.line || null); } return; }
      end((j && j.error) || (what !== 'undo' ? 'Its words could not be read right now. Try again.' : 'It could not be deleted. Try again.')); if (j && (j.why === 'agree_done' || j.why === 'agree_reason')) { onChanged(); }
    }).catch(function () { end((what !== 'undo' ? 'Its words could not be read right now.' : 'We could not see if it was deleted.') + NO_NET); });
  };
  var small = { font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 6 };
  if (!del && !edit && !move && !mine) { return wrong ? <div style={{ marginTop: 8 }}><Wrong mark="agree-undo-wrong">{wrong}</Wrong></div> : null; }
  if (row.state === 'replaced') { return null; }
  var moveBtn = <Btn mark="agree-back-move" gold={sure} flex={sure ? '1 1 220px' : '1 1 190px'} disabled={!!busy} onClick={function () { press('move'); }} ar="انقله لمحادثة تانية">{busy === 'move' ? 'Reading…' : 'Move it to another chat'}</Btn>;
  return (
    <div data-hub-chats="agree-undo-part" style={{ marginTop: 8 }}>
      <Wrong mark="agree-undo-wrong">{wrong}</Wrong>
      {sure && del ? (
        <div ref={asks} data-hub-chats="agree-back-sure" style={{ border: '1px solid ' + C.gold, borderRadius: 2, padding: 12, background: C.bg }}>
          <div style={{ font: '600 14px/1.5 ' + SANS, color: C.text, marginBottom: 10 }}>Delete this agreement? It is removed for everybody. The chat keeps a small note that it was removed{why ? ', with your name and the reason. ' + (row.state === 'agreed' ? 'Everybody agreed to it: after this it does not count any more' : 'Nobody is asked to agree to it any more') : ''}.</div>
          {why ? <textarea data-hub-chats="agree-back-reason" dir="auto" aria-label="Reason" placeholder="Why is it deleted? / السبب" value={reason} maxLength={AGREE_NOTE_MAX} rows={2} onChange={function (e) { setReason(e.target.value); }} style={Object.assign({}, FIELD, { resize: 'vertical', marginBottom: 10 })} /> : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Btn mark="agree-back-yes" red flex="1 1 150px" disabled={!!busy || (why && !reason.trim())} onClick={function () { press('undo'); }} ar="احذف الاتفاق">{busy === 'undo' ? 'Deleting…' : 'Yes, delete it'}</Btn>
            {move ? moveBtn : null}
            <Btn mark="agree-back-no" flex="1 1 110px" disabled={!!busy} onClick={function () { setSure(false); }} ar="لا">No, keep it</Btn>
          </div>
        </div>
      ) : <>
        {edit || move || del ? <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {edit ? <Btn mark="agree-edit" flex="1 1 110px" disabled={!!busy} onClick={function () { press('edit'); }} ar="عدل الاتفاق">{busy === 'edit' ? 'Reading…' : row.approved > 0 ? 'Open again and change' : 'Edit'}</Btn> : null}
          {move && !del ? moveBtn : null}
          {del ? <Btn mark="agree-back" flex="1 1 150px" disabled={!!busy} onClick={function () { setWrong(''); setSure(true); }} ar="احذف الاتفاق">Delete agreement</Btn> : null}
        </div> : null}
        {mine && row.approved > 0 && row.state !== 'agreed' ? <div data-hub-chats="agree-locked" style={small}>{edit ? 'A change was asked for, so you can open it again. The older answers are removed, and everybody is asked to agree again.' : 'Somebody agreed already, so the words are locked. They can be changed once somebody asks for a change.'}</div> : null}
        {mine && !del ? <div data-hub-chats="agree-boss-only" style={small}>{row.state === 'agreed' ? 'Everybody agreed, so it is locked. ' : ''}Only a super admin can delete it. <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{row.state === 'agreed' ? 'الكل وافق، فالاتفاق اتقفل. ' : ''}السوبر أدمن بس يقدر يحذفه.</span></div> : null}
      </>}
    </div>
  );
}

// One agreement on white paper, exactly as it prints. onAnswer = it waits for me; onNew(row) = write a new version, answers false when that
// could not be opened. The caller gives it a key of its own for each agreement: nothing of one ever shows under another.
export function AgreementPaper({ ag, me, boss, nameOf, call, wide, onBack, onChat, onAnswer, onNew, onChanged, onMove, onEdit, onInvoice }) {
  var v = ag.show; var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var one = useRef(false);
  var id = v ? v.id : null;
  useEffect(function () { setWrong(''); }, [id]);
  if (!v) { return <Lead>Press an agreement to read it.</Lead>; }
  var row = v.row; var top = !wide ? <div style={{ padding: '10px 14px', borderBottom: '1px solid ' + C.line }}><MiniBtn mark="agree-to-list" onClick={onBack}>‹ Agreements</MiniBtn></div> : null;
  if (!row) { return <div>{top}{v.busy ? <Lead>Reading the agreement…</Lead> : <div style={{ padding: 14 }}><Wrong mark="agree-read-failed">{v.undone ? 'This agreement was removed.' : v.gone ? 'That agreement is not one of yours.' : 'The agreement could not be read right now.'}</Wrong>{v.gone ? null : <Btn mark="agree-read-again" onClick={function () { ag.open(v.id); }} ar="حاول تاني">Try again</Btn>}</div>}</div>; }
  var st = paperState(row); var back = (row.answers || []).filter(function (a) { return a.answer === 'withdrawn'; })[0];
  var print = function () {
    setWrong('');
    var w = null; try { w = window.open('', '_blank'); } catch (e) { w = null; }
    if (!w || !w.document) { setWrong('The page to print could not open. Allow pop-ups for the Hub and press again.'); return; }
    w.document.open(); w.document.write(agreementPage(row, nameOf)); w.document.close();
  };
  var again = function () {
    if (one.current) { return; }
    one.current = true; setBusy(true); setWrong('');
    Promise.resolve(onNew(row)).then(function (ok) { one.current = false; setBusy(false); if (ok === false) { setWrong('The conversation of this agreement could not be read right now. Try again.'); } });
  };
  var cell = { borderTop: '1px solid #bbbbbb', padding: '9px 0', font: '400 14.5px/1.45 ' + SANS };
  return (
    <div data-hub-chats="agree-paper-side" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      {top}
      <div style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto', padding: 14 }}>
        <div data-hub-chats="agree-paper" style={{ background: '#ffffff', color: '#111111', padding: '20px 20px 18px', borderRadius: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderBottom: '3px solid #111111', paddingBottom: 8, font: '700 18px/1.3 ' + SANS, color: '#111111' }}><span dir="auto" data-hub-chats="agree-paper-name" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{agreementLine(row.subject)}</span><span data-hub-chats="agree-paper-state" style={{ color: st.color, textAlign: 'right', flex: '0 0 auto', maxWidth: '45%' }}>{st.label}</span></div>
          <div dir="auto" data-hub-chats="agree-paper-words" style={{ font: '400 15px/1.55 ' + SANS, color: '#111111', marginTop: 14, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.words}</div>
          {row.belongs || row.replaces ? <div style={{ font: '400 14px/1.5 ' + SANS, color: '#333333', marginTop: 12 }}>{row.belongs ? <div dir="auto">Belongs to: {row.belongs}</div> : null}{row.replaces ? <div>New version of: Agreement {row.replaces}</div> : null}</div> : null}
          <Attached x={row.attached} paper onInvoice={onInvoice} />
          <div style={{ marginTop: 16 }}>
            {answerRows(row, me, nameOf).map(function (r) {
              return (
                <div key={r.id} data-hub-chats="agree-paper-person" style={Object.assign({}, cell, { display: 'flex', flexWrap: 'wrap', columnGap: 14, color: '#111111' })}>
                  <span dir="auto" style={{ flex: '0 0 84px', fontWeight: 700, color: '#111111', overflowWrap: 'anywhere' }}>{r.name}</span><span style={{ flex: '1 1 130px', color: '#111111' }}>{r.what}{r.note ? <span dir="auto" style={{ display: 'block', color: '#333333', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{r.note}</span> : null}{!wide && r.at ? <span style={{ display: 'block', color: '#444444' }}>{agreementTime(r.at)}</span> : null}</span>{wide ? <span style={{ color: '#111111', whiteSpace: 'nowrap' }}>{agreementTime(r.at)}</span> : null}
                </div>
              );
            })}
          </div>
          <div style={{ borderTop: '1px solid #bbbbbb', paddingTop: 12, font: '400 13px/1.5 ' + SANS, color: '#444444' }}>Agreement number {row.number}. Times are Eastern. The words were locked on {agreementTime(row.at)}.{back ? ' Undone by ' + nameIn(row, row.by, nameOf) + ' on ' + agreementTime(back.at) + '.' : ''}</div>
        </div>
        <ChangesAsked row={row} me={me} nameOf={nameOf} />
        <div style={{ marginTop: 12 }}><Wrong mark="agree-paper-wrong">{wrong}</Wrong></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {waitsForMe(row, me) ? <Btn mark="agree-answer" green flex="1 1 100%" onClick={function () { onAnswer(row); }} ar="جاوب">Answer it</Btn> : null}
          <Btn mark="agree-print" gold flex="1 1 150px" onClick={print} ar="طباعة">Print or PDF</Btn>
          <Btn mark="agree-chat" flex="1 1 150px" onClick={function () { onChat(row.chat); }} ar="افتح المحادثة">Open conversation</Btn>
          {mayAskChange(row, me) ? <AskChange key={'change' + row.id} id={row.id} call={call} onDone={onChanged} /> : null}
          {row.coming ? <div data-hub-chats="agree-coming" style={{ flex: '1 1 100%', font: '600 14px/1.5 ' + SANS, color: C.amber }}>A new version waits for answers: Agreement {row.coming}. This one counts until everybody agrees to it.</div> : null}
          {row.state === 'replaced' ? <Btn mark="agree-newer" flex="1 1 100%" onClick={function () { ag.open(row.newerId); }}>Open Agreement {row.newer}</Btn>
            : row.state === 'not_agreed' ? row.coming ? null : <Btn mark="agree-new-version" flex="1 1 100%" disabled={busy} onClick={again} ar="نسخة جديدة">{busy ? 'Reading…' : 'Write a new version'}</Btn> : null}
        </div>
        <UndoAgreement key={row.id} row={row} me={me} boss={boss} call={call} onChanged={onChanged} onDone={function () { ag.close(); onChanged(); }} onMove={onMove} onEdit={onEdit} />
      </div>
    </div>
  );
}

// Write one down. start = { chat, title: who it is with, people: [{ id, name }] who can be asked, picked: [ids], must: [ids] that cannot be
// unticked, line, subject, words, belongs, replaces: { id, number }, key }. onKeep(what is typed, and the key of the last send) keeps it while
// another screen shows: sending the same words again after a lost answer is the same send, never a second agreement.
// onFailed(why, other) = it was not sent: when the form is not on the screen any more, the caller says so somewhere else.
// v55.83-AKL: homes = where it can go when it is written from a closed conversation ({ id, title, note }, the first one is taken): the open
// conversations of the same people, and the closed one itself when it can open again. None = it goes where it is written.
// v55.83-AKS: files, canFiles, onAddFiles, onRemoveFile, onAgainFile = the tray of this form; start.kept, links, invoices = what comes along from the
// older words. onDone also gets the paths of the files that went out.
export function AgreementForm({ start, call, onKeep, onDone, onBack, onOther, onFailed, files, ready, onAddFiles, onRemoveFile, onAgainFile }) {
  var homes = start.homes || [];
  var [f, setF] = useState({ subject: start.subject || '', words: start.words || '', belongs: start.belongs || '', picked: start.picked || [], home: start.home || null, kept: start.kept || [], links: start.links || [], invoices: start.invoices || [], link: start.link || '', invoice: start.invoice || '' });
  var home = (homes.filter(function (h) { return h.id === f.home; })[0] || homes[0] || { id: start.chat }).id;
  var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(start.wrong || ''); var [other, setOther] = useState(null); var one = useRef(false); var key = useRef(start.key || null);
  var set = function (part) { var n = Object.assign({}, f, part); setF(n); if (onKeep) { onKeep(Object.assign({ key: key.current }, n)); } };
  var isMust = function (id) { return (start.must || []).some(function (x) { return low(x) === low(id); }); };
  var is = function (id) { return isMust(id) || f.picked.some(function (x) { return low(x) === low(id); }); };
  var who = start.people.filter(function (p) { return is(p.id); }).map(function (p) { return p.id; });
  var going = ready === undefined ? [] : ready; // null: a file is still on its way, or did not go up
  var can = !!f.subject.trim() && !!cleanWords(f.words) && who.length > 0 && !busy && !!going;
  var send = function () {
    if (!can || one.current) { return; }
    var body = { chat: home, line: home === start.chat ? start.line || null : null, subject: f.subject, words: f.words, people: who, belongs: f.belongs, replaces: start.replaces ? start.replaces.id : null, moves: start.copied ? start.copied.id : null, edits: start.edits ? start.edits.id : null };
    var links = f.links.concat(f.link.trim() ? [f.link.trim()] : []); var nos = f.invoices.concat(f.invoice.trim() ? [f.invoice.trim()] : []); // typed and not added yet goes along too
    if (f.kept.length + going.length) { body.files = f.kept.map(function (x) { return { of: x.of, n: x.n }; }).concat(going.map(function (x) { return { path: x.path, name: x.name }; })); }
    if (links.length) { body.links = links; }
    if (nos.length) { body.invoices = nos; }
    key.current = keyForSend(key.current, JSON.stringify(body), Date.now(), CHAT_KEPT_KEY_MS); // the same words after a lost answer are the same send
    if (onKeep) { onKeep(Object.assign({ key: key.current }, f)); }
    var failed = function (why, elsewhere) { one.current = false; setBusy(false); setWrong(why); setOther(elsewhere || null); if (onFailed) { onFailed(why); } };
    one.current = true; setBusy(true); setWrong(''); setOther(null);
    soon(call, Object.assign({ action: 'agree_make', key: key.current.key }, body)).then(function (j) {
      if (j && j.ok) { one.current = false; setBusy(false); onDone(j, start.people.filter(function (p) { return is(p.id); }).map(function (p) { return p.name; }), going.map(function (x) { return x.path; })); return; }
      failed((j && j.error) || 'The agreement could not be sent. Try again.', j && j.other);
    }).catch(function () { failed('We could not see if the agreement was sent. Check the internet connection and press the button again. It is never saved twice.'); });
  };
  var field = Object.assign({}, FIELD, { marginBottom: 14 });
  return (
    <div data-hub-chats="agree-form" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}>
        <MiniBtn mark="agree-form-back" disabled={busy} onClick={onBack}>‹ Back</MiniBtn>
        <span style={{ minWidth: 0 }}><span style={{ display: 'block', font: '700 15px/1.3 ' + SANS, color: C.text }}>{start.edits ? 'Edit agreement' : start.replaces ? 'New version' : 'New agreement'} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{start.edits ? 'تعديل الاتفاق' : 'اتفاق جديد'}</span></span><span dir="auto" style={{ display: 'block', font: '400 13px/1.35 ' + SANS, color: C.sub }}>{start.title}</span></span>
      </div>
      <div style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto', padding: 14 }}>
        {homes.length ? (
          <div data-hub-chats="agree-homes" role="radiogroup" aria-label="Goes in" style={{ marginBottom: 14 }}>
            <Label ar="يتحط في أنهي محادثة">Goes in</Label>
            <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, margin: '0 0 8px' }}>{homes.length > 1 ? 'The conversation you came from is closed. Choose where the agreement goes.' : 'The conversation you came from is closed. The agreement goes in the open one with the same people.'}</div>
            <div style={{ borderBottom: '1px solid ' + C.line }}>
              {homes.map(function (h) {
                return (
                  <label key={h.id} data-hub-chats="agree-home" data-id={h.id} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 52, padding: '6px 0', boxSizing: 'border-box', borderTop: '1px solid ' + C.line, cursor: 'pointer', color: C.text }}>
                    <input type="radio" name="agree-home" checked={h.id === home} onChange={function () { set({ home: h.id }); }} style={{ flex: '0 0 auto', width: 20, height: 20, minHeight: 20, accentColor: C.gold }} />
                    <span style={{ minWidth: 0 }}><span dir="auto" style={{ display: 'block', font: '600 15px/1.35 ' + SANS, overflowWrap: 'anywhere' }}>{h.title}</span><span style={{ display: 'block', font: '400 13px/1.4 ' + SANS, color: C.sub }}>{h.note}</span></span>
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}
        {start.edits ? <div data-hub-chats="agree-editing" style={{ font: '400 14px/1.5 ' + SANS, color: C.text, borderLeft: '4px solid ' + C.gold, padding: '2px 0 2px 12px', marginBottom: 14 }}>{start.edits.again ? 'A change was asked for. The old words are removed with every answer to them, and everybody is asked to agree again. ' : 'Nobody agreed yet, so you can still change it. The old words are removed, and everybody is asked to agree to the new ones. '}<span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{start.edits.again ? 'فيه طلب تعديل. الموافقات القديمة بتتشال، والكل هيتسأل تاني.' : 'لسه محدش وافق، فتقدر تعدل. الكل هيتسأل على الكلام الجديد.'}</span></div> : null}
        {start.line ? <div data-hub-chats="agree-not-answer" style={{ font: '400 14px/1.5 ' + SANS, color: C.text, borderLeft: '4px solid ' + C.gold, padding: '2px 0 2px 12px', marginBottom: 14 }}>This asks the others to agree to that message. To answer the message yourself, go back and write, or press Acknowledge. <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>ده بيطلب من الباقيين يوافقوا. لو عايز ترد بس، ارجع واكتب ردك.</span></div> : null}
        <Label ar="عنوان الاتفاق">Title</Label>
        <input data-hub-chats="agree-subject" type="text" dir="auto" aria-label="Title of the agreement" value={f.subject} maxLength={AGREE_SUBJECT_MAX} onChange={function (e) { set({ subject: e.target.value }); }} style={Object.assign({}, field, { fontWeight: 700 })} />
        <Label ar="نص الاتفاق">What we agree, exact words</Label>
        <textarea data-hub-chats="agree-words" dir="auto" aria-label="What we agree, exact words" value={f.words} maxLength={AGREE_WORDS_MAX} rows={6} onChange={function (e) { set({ words: e.target.value }); }} style={Object.assign({}, field, { resize: 'vertical', marginBottom: start.line || start.replaces || start.copied ? 6 : 14 })} />
        {start.copied ? <div data-hub-chats="agree-copied" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginBottom: 14 }}>These are the words of the agreement in the other chat. When you press “Ask them to agree”, it is sent here and removed from there.</div> : null}
        {(start.line || start.replaces) && !start.edits ? <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginBottom: 14 }}>{start.replaces ? 'Filled in from Agreement ' + start.replaces.number + '. Change the words before you send.' : 'Filled in from the message. Fix the words before you send.'}</div> : null}
        {onAddFiles ? <AttachFields f={f} set={set} files={files} onAddFiles={onAddFiles} onRemoveFile={onRemoveFile} onAgainFile={onAgainFile} /> : null}
        <Label ar="مين لازم يوافق">Who must agree</Label>
        <div style={{ borderBottom: '1px solid ' + C.line, marginBottom: 14 }}>
          {start.people.map(function (p) {
            return (
              <label key={p.id} data-hub-chats="agree-who" style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, borderTop: '1px solid ' + C.line, cursor: isMust(p.id) ? 'default' : 'pointer', color: C.text, font: '600 15px ' + SANS }}>
                <input type="checkbox" checked={is(p.id)} disabled={isMust(p.id)} onChange={function () { set({ picked: is(p.id) ? f.picked.filter(function (x) { return low(x) !== low(p.id); }) : f.picked.concat([p.id]) }); }} style={{ width: 20, height: 20, accentColor: C.gold }} />
                <span dir="auto">{p.name}</span>{isMust(p.id) ? <span style={{ font: '400 12.5px ' + SANS, color: C.sub }}>was in the older one</span> : null}
              </label>
            );
          })}
        </div>
        {who.length && who.length < start.people.length ? <div data-hub-chats="agree-seen-by" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, margin: '-6px 0 14px' }}>Everybody in this conversation can see the title.</div> : null}
        <Label ar="تابع لإيه" note="you can leave it empty">Belongs to</Label>
        <input data-hub-chats="agree-belongs" type="text" dir="auto" aria-label="Belongs to" value={f.belongs} maxLength={AGREE_BELONGS_MAX} placeholder="Release, invoice or customer" onChange={function (e) { set({ belongs: e.target.value }); }} style={field} />
      </div>
      <div style={{ padding: '10px 14px 14px', borderTop: '1px solid ' + C.line }}>
        <Wrong mark="agree-form-wrong">{wrong}</Wrong>
        {other ? <div style={{ marginBottom: 8 }}><MiniBtn mark="agree-form-other" gold onClick={function () { onOther(other); }}>Open that conversation</MiniBtn></div> : null}
        <div style={{ display: 'flex' }}><Btn mark="agree-send" gold flex="1 1 auto" disabled={!can} onClick={send} ar={start.edits ? 'احفظ واطلب الموافقة' : 'اطلب الموافقة'}>{busy ? 'Sending…' : start.edits ? 'Save and ask them' : 'Ask them to agree'}</Btn></div>
        <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, textAlign: 'center', marginTop: 8 }}>You can change it until somebody agrees. Sending it means that you agree.</div>
      </div>
    </div>
  );
}

// v55.83-AKL — + Agreement in the Agreements tab: which of my open conversations does it go in?
export function AgreementPick({ rows, copy, me, nameOf, onPick, onBack, onNew }) {
  return (
    <div data-hub-chats="agree-pick" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid ' + C.line }}>
        <MiniBtn mark="agree-pick-back" onClick={onBack}>‹ Back</MiniBtn>
        <span style={{ minWidth: 0 }}><span style={{ display: 'block', font: '700 15px/1.3 ' + SANS, color: C.text }}>{copy ? 'Move the agreement' : 'New agreement'} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{copy ? 'محادثة تانية' : 'اتفاق جديد'}</span></span><span style={{ display: 'block', font: '400 13px/1.35 ' + SANS, color: C.sub }}>Press the conversation it goes in. <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>اختار المحادثة</span></span></span>
      </div>
      <div style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto' }}>
        {rows.map(function (r) {
          return (
            <button key={r.id} type="button" data-hub-chats="agree-pick-row" data-id={r.id} onClick={function () { onPick(r); }} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'transparent', color: C.text, border: 0, borderBottom: '1px solid ' + C.line, borderRadius: 0, padding: '11px 14px', minHeight: 52, cursor: 'pointer', fontFamily: SANS }}>
              <span dir="auto" style={{ display: 'block', font: '700 15px/1.35 ' + SANS, color: r.subject ? C.text : C.sub, overflowWrap: 'anywhere' }}>{r.subject || 'No subject'}</span>
              <span dir="auto" style={{ display: 'block', font: '400 13px/1.45 ' + SANS, color: C.sub, overflowWrap: 'anywhere' }}>{chatTitle(r, me, nameOf)}</span>
            </button>
          );
        })}
        <Lead>{rows.length ? 'Not with these people yet? Start a conversation with them first.' : 'You have no open conversation. Start one first, then ask for the agreement in it.'}</Lead>
        <div style={{ padding: '0 14px 16px', display: 'flex' }}><Btn mark="agree-pick-new" onClick={onNew} ar="محادثة جديدة">+ New conversation</Btn></div>
      </div>
    </div>
  );
}

// The box that asks me. One agreement at a time; it comes back until it is answered. The buttons answer after a moment, so a press meant for the
// page never agrees to anything. One press is the answer (v55.83-AKQ, Max 26 Dec 2026, who had to agree twice); the Hub then shows who answered and when. The caller gives it a key of its own for each
// agreement and person: an answer never belongs to other words than the ones on the screen.
// v55.83-ALH: about (here and in AgreementEnded) = the subject of the conversation it belongs to, the one the phone alert shows. '' = nothing is said.
function About({ about }) { return about ? <div data-hub-chats="agree-about" style={{ font: '700 15px/1.4 ' + SANS, color: C.gold, marginBottom: 6, overflowWrap: 'anywhere' }}>SUBJECT: <bdi>{about}</bdi></div> : null; }
var typedWhy = {}; // v55.83-ALP: the reason somebody was typing, while the box waits (kept on this page only, per person)
export function AgreementBox({ ask, about, waiting, me, nameOf, fmtWhen, call, onDone, onLater, onAskFirst, onInvoice, onAsked }) {
  // v55.83-AKS: the links that open its files are read once, when the box opens
  var hasFiles = !!(ask.attached && ask.attached.files && ask.attached.files.length); var [full, setFull] = useState(null); var [reading, setReading] = useState(hasFiles);
  useEffect(function () {
    if (!hasFiles) { return undefined; }
    var on = true; soon(call, { action: 'agreement', id: ask.id }).then(function (j) { if (on) { setReading(false); if (j && j.ok && j.agreement) { setFull(j.agreement.attached); } } }, function () { if (on) { setReading(false); } });
    return function () { on = false; };
  }, [ask.id]); // eslint-disable-line react-hooks/exhaustive-deps
  var mine = low(me) + '|' + ask.id;
  var [step, setStep] = useState('ask'); var [note, setNote] = useState(typedWhy[mine] || ''); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var [over, setOver] = useState(false);
  var one = useRef(false); var id = ask.id; var bx = useBox(step + (over ? '|over' : '')); var host = bx.host;
  var from = nameIn(ask, ask.by, nameOf); var ready = bx.armed && !busy; var may = function () { return ready && bx.may(); }; var when = '';
  try { when = fmtWhen && ask.at ? fmtWhen(ask.at) : ''; } catch (e) { when = ''; }
  var others = (ask.people || []).filter(function (p) { return low(p) !== low(me) && low(p) !== low(ask.by); }).map(function (p) { return nameIn(ask, p, nameOf); });
  var go = function (what) { if (may()) { setWrong(''); setStep(what); } };
  var answer = function (what) {
    if (!may() || one.current) { return; }
    one.current = true; setBusy(true); setWrong('');
    soon(call, { action: 'agree_answer', id: id, answer: what, note: what === 'not_agreed' ? note : '' }).then(function (j) {
      one.current = false; setBusy(false);
      if (j && j.ok) { delete typedWhy[mine]; onDone(id, { ask: ask, answer: what, row: j.agreement || null }); return; }
      setWrong((j && j.error) || 'Your answer could not be saved. Try again.');
      if (j && /^agree_(gone|refused|already|not_yours)$/.test(String(j.why || ''))) { setOver(true); }
    }).catch(function () { one.current = false; setBusy(false); setWrong('Your answer could not be saved.' + NO_NET); });
  };
  var big = function (mark, label, ar, color, onClick, flex, off) {
    return (
      <button type="button" data-hub-chats={mark} disabled={!ready || !!off} onClick={onClick} style={{ flex: flex, background: color || '#000000', color: color ? '#000000' : C.text, border: color ? 0 : '1px solid ' + C.sub, borderRadius: 2, padding: '10px 12px', minHeight: 56, cursor: ready && !off ? 'pointer' : 'default', opacity: ready && !off ? 1 : 0.55 }}>
        <span style={{ display: 'block', font: '700 14px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>{label}</span><span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12.5px ' + AR, marginTop: 2 }}>{ar}</span>
      </button>
    );
  };
  return (
    <Veil mark="agree-veil">
      <div ref={host} data-hub-chats="agree-box" role="dialog" aria-modal="true" aria-labelledby="agree-box-title" tabIndex={-1} style={{ margin: 'auto', width: '100%', maxWidth: 600, boxSizing: 'border-box', outline: 'none', background: C.bg, border: '1px solid ' + C.gold, borderRadius: 2, boxShadow: '0 24px 80px rgba(0,0,0,0.9)', color: C.text, fontFamily: SANS }}>
        <div style={Object.assign({}, LBL, { fontSize: 12, letterSpacing: '.08em', padding: '10px 14px', minHeight: 40, boxSizing: 'border-box', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, background: C.gold, color: '#000000' })}><span dir="auto">{from} asks you to agree</span><span style={{ flex: '0 0 auto', letterSpacing: '.04em' }}>{when}</span></div>
        <div style={{ padding: '16px 16px 14px' }}>
          {waiting > 1 ? <div style={Object.assign({}, LBL, { color: C.gold, fontSize: 12, letterSpacing: '.08em' })}>{waiting} agreements wait for you</div> : null}
          <About about={about} />
          <div id="agree-box-title" dir="auto" style={{ font: '700 19px/1.35 ' + SANS, color: C.text, marginTop: waiting > 1 ? 4 : 0, overflowWrap: 'anywhere' }}>{agreementLine(ask.subject)}</div>
          <div dir="auto" data-hub-chats="agree-box-words" style={{ borderInlineStart: '4px solid ' + C.gold, padding: '2px 0 2px 12px', paddingInlineStart: 12, margin: '12px 0', font: '400 16px/1.55 ' + SANS, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ask.words}</div>
          <Attached x={full || ask.attached} reading={reading} onInvoice={onInvoice} />
          {ask.attach_failed && !over ? <Wrong mark="agree-attach-failed">The Hub could not read right now if a file, a link or an invoice goes with it. Wait a moment: it tries again by itself.</Wrong> : null}
          {ask.edited && !over ? <div data-hub-chats="agree-edited" style={{ font: '600 14px/1.45 ' + SANS, color: C.gold, margin: '0 0 12px' }}>{from} changed it, so it asks again. {(ask.edited.agreed || []).indexOf(low(me)) !== -1 ? 'You agreed to the older words; that does not count any more. ' : ''}<span dir="rtl" lang="ar" style={{ fontFamily: AR }}>الاتفاق اتعدل، فلازم توافق تاني.</span></div> : null}
          {ask.belongs ? <div dir="auto" style={{ font: '400 14px/1.45 ' + SANS, color: C.sub }}>{ask.belongs}</div> : null}
          {others.length ? <div dir="auto" style={{ font: '400 14px/1.45 ' + SANS, color: C.sub }}>Also asked: {others.join(', ')}</div> : null}
          <div style={{ marginTop: 14 }}><Wrong mark="agree-box-wrong">{wrong}</Wrong></div>
          {ask.copies > 1 && !over ? <div data-hub-chats="agree-copies" style={{ font: '600 14px/1.45 ' + SANS, color: C.gold, marginBottom: 12 }}>It was sent {ask.copies} times. Your one answer counts for all of them. <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>اتبعت أكتر من مرة، ورد واحد يكفي.</span></div> : null}
          {over ? <div style={{ display: 'flex' }}>{big('agree-box-over', 'OK', 'تمام', C.gold, function () { if (may()) { onDone(id); } }, '1 1 auto')}</div> : null}
          {!over && step === 'ask' ? <>
            <div style={{ display: 'flex' }}>{big('agree-yes', busy ? 'Saving…' : 'I agree', 'أوافق', C.green, function () { answer('agreed'); }, '1 1 auto', ask.attach_failed)}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>{big('agree-no', 'I do not agree', 'لا أوافق', null, function () { go('no'); }, '1 1 150px')}{onAsked ? big('agree-change', 'Ask for a change', 'اطلب تعديل', null, function () { go('change'); }, '1 1 150px') : null}{big('agree-first', 'Ask first', 'عندي سؤال', null, function () { if (may()) { onAskFirst(ask); } }, '1 1 150px')}</div>
            <button type="button" data-hub-chats="agree-later" disabled={!ready} onClick={function () { if (may()) { onLater(id); } }} style={{ background: 'transparent', color: C.sub, border: 0, padding: '10px 0 4px', minHeight: 40, font: '600 13px ' + SANS, textDecoration: 'underline', cursor: ready ? 'pointer' : 'default' }}>Remind me in 30 minutes <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>ذكّرني لاحقاً</span></button>
            <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub }}>Your answer is saved with your name and the time. It cannot be changed afterwards.</div>
          </> : null}
          {!over && step === 'change' ? <AskChange id={id} open call={call} onBack={function () { setStep('ask'); }} onDone={function (j) { onAsked(ask, j); }} /> : null}
          {!over && step === 'no' ? <>
            <Label ar="السبب" note="you can leave it empty">Why not</Label>
            <textarea data-hub-chats="agree-note" dir="auto" aria-label="Why not" value={note} maxLength={AGREE_NOTE_MAX} rows={3} onChange={function (e) { typedWhy[mine] = e.target.value; setNote(e.target.value); }} style={Object.assign({}, FIELD, { resize: 'vertical', marginBottom: 10 })} />
            <div style={{ display: 'flex', gap: 8 }}>{big('agree-no-sure', busy ? 'Saving…' : 'I do not agree', 'لا أوافق', C.red, function () { answer('not_agreed'); }, '2 1 0')}{big('agree-step-back', 'Back', 'رجوع', null, function () { go('ask'); }, '1 1 0')}</div>
          </> : null}
          <WaitLine of="agreement" />
        </div>
      </div>
    </Veil>
  );
}

// v55.83-AKQ — right after my answer: the same box says that it is saved, who answered and when (Max 26 Dec 2026: "a notice that was very nice,
// like the agreement and who signed it and when they signed it"). done = { ask, answer, row: where it stands now, or null }.
export function AgreementSigned({ done, me, nameOf, onOk, onRead }) {
  var bx = useBox('signed'); var row = done.row; var yes = done.answer === 'agreed'; var color = yes ? C.green : C.red; var all = !!row && row.state === 'agreed';
  var press = function (then) { if (bx.may()) { then(done.ask.id); } };
  return (
    <Veil mark="agree-veil">
      <div ref={bx.host} data-hub-chats="agree-signed" role="dialog" aria-modal="true" aria-labelledby="agree-signed-title" tabIndex={-1} style={{ outline: 'none', margin: 'auto', width: '100%', maxWidth: 600, boxSizing: 'border-box', background: C.bg, border: '1px solid ' + color, borderRadius: 2, boxShadow: '0 24px 80px rgba(0,0,0,0.9)', color: C.text, fontFamily: SANS }}>
        <div style={Object.assign({}, LBL, { fontSize: 12, letterSpacing: '.08em', padding: '10px 14px', minHeight: 40, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 8, background: color, color: '#000000' })}><span>{all ? 'Everybody agreed' : yes ? '✓ You agreed' : 'You did not agree'}</span><span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR, letterSpacing: 0 }}>{all ? 'الكل وافق' : yes ? 'تم، انت وافقت' : 'انت ما وافقتش'}</span></div>
        <div style={{ padding: '16px 16px 14px' }}>
          <div id="agree-signed-title" dir="auto" style={{ font: '700 19px/1.35 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{agreementLine(done.ask.subject)}</div>
          <div dir="auto" style={{ font: '400 15px/1.5 ' + SANS, color: C.sub, margin: '6px 0 14px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{done.ask.words}</div>
          {row ? <div data-hub-chats="agree-signed-rows" style={{ borderBottom: '1px solid ' + C.line, marginBottom: 14 }}>{answerRows(row, me, nameOf).map(function (r) {
            return <div key={r.id} data-hub-chats="agree-signed-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, borderTop: '1px solid ' + C.line, padding: '9px 0', font: '400 15px/1.4 ' + SANS }}><span dir="auto" style={{ fontWeight: 700, minWidth: 0, overflowWrap: 'anywhere' }}>{r.me ? 'You' : r.name}</span><span style={{ textAlign: 'right', color: TONE[r.tone] || C.sub, flex: '0 0 auto', maxWidth: '62%' }}>{r.what}{r.at ? <span style={{ display: 'block', font: '400 13px/1.4 ' + SANS, color: C.sub }}>{agreementTime(r.at)}</span> : null}</span></div>;
          })}</div> : <div style={{ font: '400 14px/1.5 ' + SANS, color: C.sub, marginBottom: 14 }}>Your answer is saved. Press Read it to see who else answered.</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Btn mark="agree-signed-ok" gold flex="1 1 150px" disabled={!bx.armed} onClick={function () { press(onOk); }} ar="تمام">OK</Btn><Btn mark="agree-signed-read" flex="1 1 150px" disabled={!bx.armed} onClick={function () { press(onRead); }} ar="اقرأ أو اطبع">Read or print</Btn></div>
        </div>
      </div>
    </Veil>
  );
}

// The box for the writer: how an agreement ended, everybody agreed or somebody did not. Shown once.
export function AgreementEnded({ ask, about, nameOf, fmtWhen, call, onDone, onRead }) {
  var bx = useBox('ended'); var armed = bx.armed; var id = ask.id; var good = ask.ended === 'agreed'; var color = good ? C.green : C.red; var when = '';
  try { when = fmtWhen && ask.endedAt ? fmtWhen(ask.endedAt) : ''; } catch (e) { when = ''; }
  var seen = function (then) { if (!bx.may()) { return; } Promise.resolve().then(function () { return call({ action: 'agree_seen', id: id }); }).catch(function () { /* it comes once more, on the next page */ }); then(id); };
  return (
    <Veil mark="agree-veil">
      <div ref={bx.host} data-hub-chats="agree-ended" role="dialog" aria-modal="true" aria-labelledby="agree-ended-title" tabIndex={-1} style={{ outline: 'none', margin: 'auto', width: '100%', maxWidth: 600, boxSizing: 'border-box', background: C.bg, border: '1px solid ' + color, borderRadius: 2, boxShadow: '0 24px 80px rgba(0,0,0,0.9)', color: C.text, fontFamily: SANS }}>
        <div style={Object.assign({}, LBL, { fontSize: 12, letterSpacing: '.08em', padding: '10px 14px', minHeight: 40, boxSizing: 'border-box', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, background: color, color: '#000000' })}><span dir="auto">{good ? 'Everybody agreed' : nameIn(ask, ask.endedBy, nameOf) + ' did not agree'} <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR, letterSpacing: 0 }}>{good ? 'الكل وافق' : 'فيه حد ما وافقش'}</span></span><span style={{ flex: '0 0 auto', letterSpacing: '.04em' }}>{when}</span></div>
        <div style={{ padding: '16px 16px 14px' }}>
          <About about={about} />
          <div id="agree-ended-title" dir="auto" style={{ font: '700 19px/1.35 ' + SANS, color: C.text, margin: '0 0 14px', overflowWrap: 'anywhere' }}>{agreementLine(ask.subject)}</div>
          {ask.note ? <div dir="auto" data-hub-chats="agree-ended-note" style={{ borderInlineStart: '4px solid ' + color, paddingInlineStart: 12, margin: '0 0 14px', font: '400 16px/1.55 ' + SANS, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ask.note}</div> : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Btn mark="agree-ended-ok" gold flex="1 1 150px" disabled={!armed} onClick={function () { seen(onDone); }} ar="تمام">OK</Btn><Btn mark="agree-ended-read" flex="1 1 150px" disabled={!armed} onClick={function () { seen(onRead); }} ar="افتح الاتفاق">Read it</Btn></div>
        </div>
      </div>
    </Veil>
  );
}

// The line in a conversation that asks for an agreement. row = where it stands; nothing = not named in it, or not read yet: its line only.
export function AgreementLine({ line, row, me, boss, nameOf, onOpen, onAnswer, call, onChanged, onDone, onMove, onEdit }) {
  if (!row) { return <div dir="auto" data-hub-chats="agree-line-plain" style={{ font: '700 14.5px/1.5 ' + SANS, color: C.text, overflowWrap: 'anywhere', marginTop: 2 }}>{lineName(line.body)}</div>; }
  var st = stateWords(row, me, nameOf);
  return (
    <div data-hub-chats="agree-line" style={{ marginTop: 4 }}>
      <div dir="auto" data-hub-chats="agree-line-name" style={{ font: '700 15px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{agreementLine(row.subject)}</div>
      <div style={{ display: 'flex', margin: '6px 0 10px' }}><Block color={TONE[st.tone]} mark="agree-line-state" wrap>{st.label}</Block></div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{waitsForMe(row, me) ? <Btn mark="agree-line-answer" gold onClick={function () { onAnswer(row); }} ar="جاوب">Answer it</Btn> : null}<Btn mark="agree-line-open" onClick={function () { onOpen(row.id); }} ar="افتح الاتفاق">Read it</Btn></div>
      {call ? <UndoAgreement key={row.id} row={row} me={me} boss={boss} call={call} onChanged={onChanged} onDone={onDone} onMove={onMove} onEdit={onEdit} /> : null}
    </div>
  );
}
