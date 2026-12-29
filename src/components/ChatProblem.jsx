'use client';
// v55.83-AKO — a conversation about a problem, on the screen (the rules: src/lib/chat-problem.js). Max 26 Dec 2026: "Issues I send dealing
// with problems to be resolved. Must be answered and resolved promptly." Two parts:
//   ProblemChoice  in New conversation: "This is about a problem" and who is responsible (a super admin; a manager when somebody of that manager is ticked)
//   ProblemStrip   on top of the conversation: what is open, who is responsible, since when, and the buttons
import React, { useState } from 'react';
import { C, SANS, AR, Block, MiniBtn, peopleWords } from './chat-look';
import { mustWords } from '../lib/problem-check'; // v55.83-AKP
import { responsible, responsibleIds, isResponsible, samePeople } from '../lib/chat-problem'; // v55.83-AME: several people can be responsible

function Ar({ children, whole }) { return <span dir="rtl" lang="ar" style={Object.assign({ font: '600 12.5px ' + AR }, whole ? { display: 'inline-block' } : {})}>{children}</span>; }
var WHO_ASK = <>Who is responsible for it? Tick one or more. <Ar whole>مين المسؤول؟ ممكن أكتر من واحد.</Ar></>;

// who is responsible: the ones that were chosen among the ticked people; one person ticked = that person. Empty = not said yet.
export function whoIsResponsible(ids, who) { var l = ids || []; return l.length === 1 ? l.slice() : l.filter(function (id) { return (who || []).indexOf(id) !== -1; }); }
// "You are responsible", "You and Sam are responsible", "Responsible: Sam and Lee"
export function responsibleWords(ids, me, nameOf) {
  var words = peopleWords(ids, me, nameOf); if (!words) { return ''; }
  return /^you\b/.test(words) && (ids || []).indexOf(String(me || '').toLowerCase()) !== -1 ? 'Y' + words.substring(1) + ' are responsible' : 'Responsible: ' + words;
}

// in the pop-up of a message about a problem. box = { problem: 'mine' | 'open', resp: [ids] }
export function BoxResponsible({ box, me, nameOf }) {
  var resp = (box && box.resp) || []; var mine = !!box && box.problem === 'mine'; var words = resp.length ? responsibleWords(resp, me, nameOf) : mine ? 'You are responsible' : '';
  if (!words) { return null; }
  return <span dir="auto" data-hub-chats="box-resp" style={{ font: '700 13.5px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{words}{mine ? <> <Ar>{resp.length > 1 ? 'إنتم المسؤولين' : 'إنت المسؤول'}</Ar></> : null}</span>;
}

// one box to tick per person. locked = stays as it is (a manager and somebody who is not that manager's)
function PeoplePick({ people, who, onPick, disabled }) {
  return (
    <div role="group" aria-label="Who is responsible for it?" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
      {people.map(function (p) {
        var on = who.indexOf(p.id) !== -1; var fixed = !!disabled || !!p.locked;
        return (
          <label key={p.id} data-hub-chats="problem-who" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44, boxSizing: 'border-box', padding: '6px 12px', border: '1px solid ' + (on ? C.gold : C.sub), background: on ? C.mine : '#000000', borderRadius: 2, cursor: fixed ? 'default' : 'pointer', opacity: p.locked ? 0.7 : 1 }}>
            <input type="checkbox" checked={on} disabled={fixed} onChange={function () { onPick(on ? who.filter(function (id) { return id !== p.id; }) : who.concat([p.id])); }} style={{ width: 18, height: 18, accentColor: C.gold }} />
            <span dir="auto" style={{ font: (on ? '700' : '500') + ' 14px ' + SANS, color: C.text }}>{p.name}</span>
          </label>
        );
      })}
    </div>
  );
}

// people = the ticked ones this person may say it about. manager = a manager writes it, not the owner. onChange({ on, who }), who = the responsible ones
// check = the message comes from a check of the Hub (problem-check.js issuesIn): the Hub confirms it
export function ProblemChoice({ on, who, people, onChange, manager, check }) {
  var list = people || []; var resp = whoIsResponsible(list.map(function (p) { return p.id; }), who); var many = resp.length > 1;
  return (
    <div data-hub-chats="problem-choice" style={{ marginTop: 10, border: '1px solid ' + (on ? C.red : C.line2), borderRadius: 2, background: '#000000', padding: '8px 12px' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 36, cursor: 'pointer' }}>
        <input type="checkbox" data-hub-chats="problem-on" checked={!!on} onChange={function () { onChange({ on: !on, who: who || [] }); }} style={{ width: 18, height: 18, accentColor: C.red, flex: '0 0 auto' }} />
        <span style={{ font: '700 14px/1.4 ' + SANS, color: C.text }}>This is about a problem <Ar>دي مشكلة</Ar></span>
      </label>
      {on ? (
        <div style={{ paddingBottom: 4 }}>
          <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub }}>{'It counts against ' + (many ? 'each person who is responsible' : 'the person responsible') + (manager ? '' : ', and a little against the manager') + ', until it is solved. Solved quickly, a part comes back.'}</div>
          <div data-hub-chats="problem-who-confirms" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 4 }}>{check ? 'The Hub checks it by itself. It is solved when ' + mustWords(check) + '.' : 'When somebody presses “It is solved”, you confirm it.'}</div>
          {list.length > 1 ? <><div style={{ font: '700 13px/1.4 ' + SANS, color: resp.length ? C.text : C.amber, marginTop: 8 }}>{WHO_ASK}</div><PeoplePick people={list} who={resp} onPick={function (ids) { onChange({ on: true, who: ids }); }} /></>
            : <div style={{ font: '700 13px/1.4 ' + SANS, color: resp.length ? C.text : C.amber, marginTop: 6 }}>{resp.length ? <>Responsible: <span dir="auto">{list[0].name}</span></> : 'Tick who it is for. That person is responsible.'}</div>}
        </div>
      ) : null}
    </div>
  );
}

// problem = problemNow (or null) · boss = this person handles it (the owner, or the manager who wrote it) · owner = the owner · people = the active
// others in the conversation this person may say it about · onMark(what, who, was): who = everybody who is responsible from now on, was = the ones
// this screen showed when the boxes were opened (the Hub refuses it when somebody changed them meanwhile). What it does to a grade is not said here: Max wants that said to the
// person responsible only when 48 hours passed without an answer (answer-late-server.js).
// v55.83-AMI (Max 29 Dec 2026, with a picture from the team: "I can't read the messages because of the automated message, it can't be closed unless I
// pressed solved"): on a window that is not high the strip starts short: what it is, who is responsible, the button. More opens the rest, Less folds it.
export var SHORT_WINDOW = 900;
export function startsShort() { return typeof window !== 'undefined' && window.innerHeight > 0 && window.innerHeight < SHORT_WINDOW; }
export function ProblemStrip({ problem, boss, owner, me, nameOf, fmtWhen, people, busy, onMark, short }) {
  var [boxes, setPick] = useState(null); // the boxes are open: { who, was }
  var [folded, setFolded] = useState(function () { return short == null ? startsShort() : !!short; });
  var list = people || []; var open = !!problem && !problem.solved; var now = open ? responsibleIds(problem) : [];
  var pick = boxes && boxes.was.length > 0 === open ? boxes : null; // it was solved, or became a problem, meanwhile: they close
  var time = function (v) { try { return fmtWhen && v ? fmtWhen(v) : ''; } catch (e) { return ''; } };
  var name = function (id) { return id === String(me || '').toLowerCase() ? 'You' : nameOf(id) || 'Someone'; };
  // who can be ticked: the one who wrote about it never stands beside the others. Who is responsible already is always in the list.
  var choices = list.filter(function (p) { return !open || p.id !== problem.by; });
  now.forEach(function (id) { if (!choices.some(function (p) { return p.id === id; })) { choices = choices.concat([{ id: id, name: nameOf(id) || 'Someone', locked: !owner }]); } });
  var send = function (who, was) { setPick(null); onMark('on', who, was); };
  var toggle = function () { setPick(pick ? null : { who: now, was: now }); };
  if (!problem && !list.length) { return null; }
  var markIt = <MiniBtn mark="problem-mark" disabled={busy} onClick={function () { if (list.length === 1) { send([list[0].id], []); } else { toggle(); } }}>! This is a problem</MiniBtn>;
  var bar = { padding: '9px 14px', borderBottom: '1px solid ' + C.line, background: '#000000' };
  var ticked = pick ? choices.map(function (p) { return p.id; }).filter(function (id) { return pick.who.indexOf(id) !== -1; }) : []; var same = open && samePeople(ticked, pick ? pick.was : []);
  var choice = pick ? (
    <div data-hub-chats="problem-pick" style={{ marginTop: 10, borderTop: '1px solid ' + C.line, paddingTop: 8 }}>
      <span style={{ font: '700 13px/1.4 ' + SANS, color: C.text }}>{WHO_ASK}</span>
      <PeoplePick people={choices} who={ticked} disabled={busy} onPick={function (ids) { setPick({ who: ids, was: pick.was }); }} />
      {open ? <div data-hub-chats="problem-pick-note" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 8 }}>For somebody you add, the time starts now. The Hub sends no alert for it, so write a line here too. Somebody you take off loses nothing.</div> : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <MiniBtn mark="problem-save" gold disabled={busy || !ticked.length || same} onClick={function () { send(ticked, pick.was); }}>{open ? 'Save' : 'Mark as a problem'}</MiniBtn>
        <MiniBtn mark="problem-pick-close" disabled={busy} onClick={function () { setPick(null); }}>Cancel</MiniBtn>
      </div>
    </div>
  ) : null;
  var row = { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 };
  if (!problem) {
    return (
      <div data-hub-chats="problem-none" style={bar}>
        {markIt}
        {choice}
      </div>
    );
  }
  var mine = isResponsible(problem, me); var done = problem.solved; var several = responsibleIds(problem).length > 1;
  var my = responsible(problem).filter(function (x) { return x.person === String(me || '').toLowerCase(); })[0]; var since = !done && my && my.from !== problem.from ? time(my.from) : ''; // added later: the own time
  var when = time(done ? done.at : problem.from);
  var waits = !!done && done.how === 'waiting'; var tone = waits ? C.amber : done ? C.green : C.red; // v55.83-AKP: pressed, not confirmed yet
  var less = folded && !pick; var quiet = less && !mine && !boss; // somebody who is not responsible: two lines, and "It is solved" stands under More
  var fold = pick ? null : <MiniBtn mark="problem-fold" onClick={function () { setFolded(!less); }}>{less ? 'More ▾' : 'Less ▴'} <Ar>{less ? 'المزيد' : 'أقل'}</Ar></MiniBtn>;
  var one = less ? { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: '1 1 100%' } : { overflowWrap: 'anywhere' };
  var said = !done ? responsibleWords(responsibleIds(problem), me, nameOf) : !done.by ? 'The Hub checked it' : name(done.by) + ' pressed "It is solved"' + (done.how === 'hub' ? ', and the Hub checked it' : '');
  return (
    <div data-hub-chats={waits ? 'problem-waits' : done ? 'problem-solved' : 'problem-open'} data-short={less ? '1' : '0'} style={Object.assign({}, bar, { borderLeft: '4px solid ' + tone }, less ? { padding: '7px 14px' } : null)}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Block color={tone}>{waits ? 'Waiting to be confirmed' : done ? 'Problem solved' : 'Problem not solved'}</Block>
        {quiet ? <span style={{ marginLeft: 'auto' }}>{fold}</span> : null}
        <span dir="auto" data-hub-chats="problem-said" style={Object.assign({ font: '600 13px/1.4 ' + SANS, color: C.text }, one)}>{said}{when ? (done ? ' · ' : ' · since ') + when : ''}{since ? ' · you since ' + since : ''}</span>
      </div>
      {less ? null : <>
      {done && several ? <div dir="auto" data-hub-chats="problem-were" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 5, overflowWrap: 'anywhere' }}>Responsible: {peopleWords(responsibleIds(problem), me, nameOf)}</div> : null}
      {!done && !boss ? <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 5 }}>{mine ? 'Answer it and solve it the same day.' + (several ? ' “It is solved” ends it for all of you.' : '') : 'When it is solved, press the button.'} <Ar>{mine ? 'رد عليها وحلها في نفس اليوم.' + (several ? ' ولما تتحل، بتخلص عندكم كلكم.' : '') : 'لما تتحل اضغط الزر.'}</Ar></div> : null}
      {!done && problem.check ? <div data-hub-chats="problem-check" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 5 }}>{'It is solved when ' + mustWords(problem.check) + '. The Hub checks it when somebody presses the button, and by itself every 3 hours.'} <Ar>السيستم بيراجعها لما تضغط الزر، ولوحده كل 3 ساعات.</Ar></div> : null}
      {waits ? <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 5 }}>{boss ? 'Is it solved?' : 'Waiting for ' + name(problem.by) + ' to confirm it.'} <Ar>{boss ? 'هل اتحلت؟' : 'في انتظار التأكيد.'}</Ar></div> : null}
      </>}
      {quiet ? null : <div style={less ? Object.assign({}, row, { marginTop: 5 }) : row}>
        {!done ? <MiniBtn mark="problem-solve" gold disabled={busy} onClick={function () { onMark('solved'); }}>{busy && problem.check && !boss ? (problem.check.bill ? 'Checking the bill…' : 'Checking the order…') : '✓ It is solved'} <Ar>{busy && problem.check && !boss ? 'جاري المراجعة' : 'اتحلت'}</Ar></MiniBtn> : null}
        {boss && waits ? <MiniBtn mark="problem-confirm" gold disabled={busy} onClick={function () { onMark('confirm'); }}>✓ Yes, it is solved</MiniBtn> : null}
        {boss && done ? <MiniBtn mark="problem-again" disabled={busy} onClick={function () { onMark('not_solved'); }}>✗ Not solved</MiniBtn> : null}
        {!less && boss && !done && choices.length > 1 ? <MiniBtn mark="problem-who-else" disabled={busy} onClick={toggle}>Add or take off people</MiniBtn> : null}
        {!less && done && !boss && list.length ? markIt : null}
        {!less && boss ? <MiniBtn mark="problem-off" disabled={busy} onClick={function () { setPick(null); onMark('off'); }}>Not a problem</MiniBtn> : null}
        {fold}
      </div>}
      {choice}
    </div>
  );
}
