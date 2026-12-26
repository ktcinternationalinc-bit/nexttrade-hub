'use client';
// v55.83-AKO — a conversation about a problem, on the screen (the rules: src/lib/chat-problem.js). Max 26 Dec 2026: "Issues I send dealing
// with problems to be resolved. Must be answered and resolved promptly." Two parts:
//   ProblemChoice  in New conversation: "This is about a problem" and who is responsible (a super admin; a manager when somebody of that manager is ticked)
//   ProblemStrip   on top of the conversation: what is open, who is responsible, since when, and the buttons
import React, { useState } from 'react';
import { C, SANS, AR, Block, MiniBtn } from './chat-look';
import { mustWords } from '../lib/problem-check'; // v55.83-AKP

function Ar({ children }) { return <span dir="rtl" lang="ar" style={{ font: '600 12.5px ' + AR }}>{children}</span>; }

// who is responsible: the one that was chosen among the ticked people; one person ticked = that person. Null = not said yet.
export function whoIsResponsible(ids, person) { var l = ids || []; return l.length === 1 ? l[0] : l.indexOf(person) !== -1 ? person : null; }

function PeoplePick({ people, person, onPick, name, disabled }) {
  return (
    <div role="radiogroup" aria-label="Who is responsible for it?" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
      {people.map(function (p) {
        var on = p.id === person;
        return (
          <label key={p.id} data-hub-chats="problem-who" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 40, boxSizing: 'border-box', padding: '6px 12px', border: '1px solid ' + (on ? C.gold : C.sub), background: on ? C.mine : '#000000', borderRadius: 2, cursor: 'pointer' }}>
            <input type="radio" name={name} checked={on} disabled={!!disabled} onChange={function () { onPick(p.id); }} style={{ width: 17, height: 17, accentColor: C.gold }} />
            <span dir="auto" style={{ font: (on ? '700' : '500') + ' 14px ' + SANS, color: C.text }}>{p.name}</span>
          </label>
        );
      })}
    </div>
  );
}

// people = the ticked ones this person may say it about. manager = a manager writes it, not the owner. onChange({ on, person })
// check = the message comes from a check of the Hub (problem-check.js issuesIn): the Hub confirms it
export function ProblemChoice({ on, person, people, onChange, manager, check }) {
  var list = people || []; var who = whoIsResponsible(list.map(function (p) { return p.id; }), person);
  return (
    <div data-hub-chats="problem-choice" style={{ marginTop: 10, border: '1px solid ' + (on ? C.red : C.line2), borderRadius: 2, background: '#000000', padding: '8px 12px' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 36, cursor: 'pointer' }}>
        <input type="checkbox" data-hub-chats="problem-on" checked={!!on} onChange={function () { onChange({ on: !on, person: person }); }} style={{ width: 18, height: 18, accentColor: C.red, flex: '0 0 auto' }} />
        <span style={{ font: '700 14px/1.4 ' + SANS, color: C.text }}>This is about a problem <Ar>دي مشكلة</Ar></span>
      </label>
      {on ? (
        <div style={{ paddingBottom: 4 }}>
          <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub }}>{manager ? 'It counts against the person responsible until it is solved.' : 'It counts against the person responsible, and a little against the manager, until it is solved.'}</div>
          <div data-hub-chats="problem-who-confirms" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 4 }}>{check ? 'The Hub checks it by itself. It is solved when ' + mustWords(check) + '.' : 'When somebody presses “It is solved”, you confirm it.'}</div>
          {list.length > 1 ? <><div style={{ font: '700 13px/1.4 ' + SANS, color: who ? C.text : C.amber, marginTop: 8 }}>Who is responsible for it?</div><PeoplePick name="problem-new" people={list} person={who} onPick={function (id) { onChange({ on: true, person: id }); }} /></>
            : <div style={{ font: '700 13px/1.4 ' + SANS, color: who ? C.text : C.amber, marginTop: 6 }}>{who ? <>Responsible: <span dir="auto">{list[0].name}</span></> : 'Tick who it is for. That person is responsible.'}</div>}
        </div>
      ) : null}
    </div>
  );
}

// problem = problemNow (or null) · boss = this person handles it (the owner, or the manager who wrote it) · people = the active others in the
// conversation this person may say it about · onMark(what, person). What it does to a grade is not said here: Max wants that said to the
// person responsible only when 48 hours passed without an answer (answer-late-server.js).
export function ProblemStrip({ problem, boss, me, nameOf, fmtWhen, people, busy, onMark }) {
  var [choosing, setChoosing] = useState(false);
  var list = people || [];
  var time = function (v) { try { return fmtWhen && v ? fmtWhen(v) : ''; } catch (e) { return ''; } };
  var name = function (id) { return id === String(me || '').toLowerCase() ? 'You' : nameOf(id) || 'Someone'; };
  var pick = function (id) { setChoosing(false); onMark('on', id); };
  if (!problem && !list.length) { return null; }
  var markIt = <MiniBtn mark="problem-mark" disabled={busy} onClick={function () { if (list.length === 1) { pick(list[0].id); } else { setChoosing(!choosing); } }}>! This is a problem</MiniBtn>;
  var bar = { padding: '9px 14px', borderBottom: '1px solid ' + C.line, background: '#000000' };
  var choice = choosing ? <div data-hub-chats="problem-pick" style={{ marginTop: 6 }}><span style={{ font: '700 13px/1.4 ' + SANS, color: C.text }}>Who is responsible for it?</span><PeoplePick name="problem-thread" people={list} person={problem && problem.person} disabled={busy} onPick={pick} /></div> : null;
  var row = { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 };
  if (!problem) {
    return (
      <div data-hub-chats="problem-none" style={bar}>
        {markIt}
        {choice}
      </div>
    );
  }
  var mine = problem.person === String(me || '').toLowerCase(); var done = problem.solved;
  var when = time(done ? done.at : problem.from);
  var waits = !!done && done.how === 'waiting'; var tone = waits ? C.amber : done ? C.green : C.red; // v55.83-AKP: pressed, not confirmed yet
  var said = !done ? (mine ? 'You are responsible' : 'Responsible: ' + name(problem.person)) : !done.by ? 'The Hub checked it' : name(done.by) + ' pressed "It is solved"' + (done.how === 'hub' ? ', and the Hub checked it' : '');
  return (
    <div data-hub-chats={waits ? 'problem-waits' : done ? 'problem-solved' : 'problem-open'} style={Object.assign({}, bar, { borderLeft: '4px solid ' + tone })}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Block color={tone}>{waits ? 'Waiting to be confirmed' : done ? 'Problem solved' : 'Problem not solved'}</Block>
        <span dir="auto" style={{ font: '600 13px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{said}{when ? (done ? ' · ' : ' · since ') + when : ''}</span>
      </div>
      {!done && !boss ? <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 5 }}>{mine ? 'Answer it and solve it the same day.' : 'When it is solved, press the button.'} <Ar>{mine ? 'رد عليها وحلها في نفس اليوم.' : 'لما تتحل اضغط الزر.'}</Ar></div> : null}
      {!done && problem.check ? <div data-hub-chats="problem-check" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 5 }}>{'It is solved when ' + mustWords(problem.check) + '. The Hub checks it when somebody presses the button, and by itself every 3 hours.'} <Ar>السيستم بيراجعها لما تضغط الزر، ولوحده كل 3 ساعات.</Ar></div> : null}
      {waits ? <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 5 }}>{boss ? 'Is it solved?' : 'Waiting for ' + name(problem.by) + ' to confirm it.'} <Ar>{boss ? 'هل اتحلت؟' : 'في انتظار التأكيد.'}</Ar></div> : null}
      <div style={row}>
        {!done ? <MiniBtn mark="problem-solve" gold disabled={busy} onClick={function () { onMark('solved'); }}>{busy && problem.check && !boss ? (problem.check.bill ? 'Checking the bill…' : 'Checking the order…') : '✓ It is solved'} <Ar>{busy && problem.check && !boss ? 'جاري المراجعة' : 'اتحلت'}</Ar></MiniBtn> : null}
        {boss && waits ? <MiniBtn mark="problem-confirm" gold disabled={busy} onClick={function () { onMark('confirm'); }}>✓ Yes, it is solved</MiniBtn> : null}
        {boss && done ? <MiniBtn mark="problem-again" disabled={busy} onClick={function () { onMark('not_solved'); }}>✗ Not solved</MiniBtn> : null}
        {boss && !done && list.length > 1 ? <MiniBtn mark="problem-who-else" disabled={busy} onClick={function () { setChoosing(!choosing); }}>Change who</MiniBtn> : null}
        {done && !boss && list.length ? markIt : null}
        {boss ? <MiniBtn mark="problem-off" disabled={busy} onClick={function () { setChoosing(false); onMark('off'); }}>Not a problem</MiniBtn> : null}
      </div>
      {choice}
    </div>
  );
}
