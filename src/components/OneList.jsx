'use client';
// v55.83-ALX — ONE LIST of what waits for the person, instead of the boxes over each other (a trial, off for everybody until the owner turns it
// on for somebody). Max 28 Dec 2026: "when user opens hub and receive several alerts ... we need to examine the best workflow"; "make sure it is
// practical and will help organize peoples time and work".
//   OneList      the box that comes when the Hub is opened, the tab on the right edge with the number, and the strip over what was opened
//   OneListHome  the same list on Home, in the place of the box "Phone alerts"
//   OneListTeam  the owner's switch, person by person (Alerts & messages)
// Open shows that thing alone. A line goes away by itself when the work is done; nothing jumps, NEXT opens the next one. The rules are in
// lib/one-list.js, the facts come from /api/one-list. While the switch is off this file asks the Hub once and draws nothing.
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { C, SANS, AR, LBL, useSeen } from './chat-look';
import { nowOpen, somethingOpen, isOpenNow, onNowOpen, setQuiet, setBar, endedHow, somePopUp } from '../lib/now-open';
import { markMyAlertOpened, sleepMyAlert } from './PhoneAlerts';
import { KINDS, PART_WORDS, arrange, teamThings, nextThing, placeOf, countWords, countArabic, startsIn, lostWords, keepLost, agoOf, goesWhenSeen, UNSURE_MS } from '../lib/one-list';

export var READ_MS = 60 * 1000;        // while the person is in the list, or in something they opened from it
export var READ_SLOW_MS = 3 * 60 * 1000;
export var CLOSED_MS = 30 * 60 * 1000; // the page read again soon after the list was put away: it does not come by itself
export var AWAY_MS = 60 * 60 * 1000;   // the Hub comes back in front after this long: that is opening the Hub
export var BLIND_MS = 10 * 60 * 1000;  // not read for this long, twice in a row: the boxes come as before, so nothing is missed
export var TYPED_MS = 10 * 1000;
export var CLOSE_BY_MS = 5 * 60 * 1000; // the list was looked at and closed this short before "in 30 minutes" is over: it does not come again
export var WAIT_MS = 40 * 1000;       // no answer for this long = not read
export var ARM_MS = 500;
var KEEP = 'hub-one-list'; var CLOSED = 'hub-one-list-closed';
var CHIP = { red: C.red, amber: C.amber, gold: C.gold, blue: C.blue, grey: '#c9d2dc' };

// ── one store for the whole page
var L = {}; var listeners = [];
function clean() { return { call: null, open: null, me: '', state: '', later: 0, skew: 0, things: null, lost: [], asleep: 0, at: 0, busy: null, box: '', came: false, cur: null, seen: {}, gone: {}, known: null, news: false, error: '', team: [], maySleep: false, homes: 0, fails: 0, laterRaw: 0, laterGone: 0, way: 0, had: {}, blind: 0, typedAt: 0, openedAt: 0 }; }
L = clean();
function tell() { listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { /* a screen that is gone */ } }); }
function useList() {
  var [, setN] = useState(0);
  useEffect(function () { var fn = function () { setN(function (k) { return k + 1; }); }; listeners.push(fn); return function () { listeners = listeners.filter(function (x) { return x !== fn; }); }; }, []);
  return L;
}
export function forgetList() { var homes = L.homes; L = clean(); L.homes = homes; nowOpen('onelist', null); setBar(null); setQuiet(false); tell(); }
function store(kind) { try { return window[kind]; } catch (e) { return null; } }
function remembered(me) { try { return store('localStorage').getItem(KEEP) === me; } catch (e) { return false; } }
function remember(me, on) { try { if (on) { store('localStorage').setItem(KEEP, me); } else { store('localStorage').removeItem(KEEP); } } catch (e) { /* the Hub says it again */ } }
function closedLately() { try { return Date.now() - Number(store('sessionStorage').getItem(CLOSED) || 0) < CLOSED_MS; } catch (e) { return false; } }
function noteClosed() { try { store('sessionStorage').setItem(CLOSED, String(Date.now())); } catch (e) { /* it comes once more */ } }

// what stands in the list now: what the Hub answered and the messages to the team of this page, without what was finished here a moment ago
function current() {
  var all = (L.things || []).concat(teamThings(L.team, L.me)).filter(function (x) { return !L.gone[x.key]; });
  return arrange(all);
}
function setState(state, later) {
  if (L.state !== state) { L.state = state; remember(L.me, state === 'on'); setQuiet(state === 'on'); if (state !== 'on') { L.box = ''; L.things = null; L.cur = null; nowOpen('onelist', null); setBar(null); } }
  if (later) { waitUntil(later); }
}
// "in 30 minutes", as the Hub wrote it down. Only a time that is still to come, and each one brings the box back once.
function waitUntil(raw) { if (raw !== L.laterGone && raw - L.skew > Date.now()) { L.laterRaw = raw; L.later = raw - L.skew; } }
// It could not be read. The lines stay, and from the second time on the list says how old they are; when there are none, or they are old, and it fails again, the boxes of before come back until it answers.
function failed(words) {
  L.fails += 1; L.error = !L.things ? words : L.fails < 2 ? '' : words + ' What stands here is from ' + agoOf(L.at, Date.now()) + '.';
  if (L.fails >= 2 && (!L.things || Date.now() - L.at > BLIND_MS)) { setQuiet(false); }
}
// Read it. Never throws. A thing that could not be read this time keeps its line.
export function readList() {
  var c = L.call; var mine = L;
  if (!c) { return Promise.resolve(null); }
  if (L.busy) { L.again = true; return L.busy; }
  var asked = Date.now(); var way = L.way; var clock = null;
  L.busy = Promise.race([Promise.resolve().then(function () { return c({ action: L.state === 'on' ? 'list' : 'mine' }); }), new Promise(function (ok) { clock = setTimeout(function () { ok(null); }, WAIT_MS); })]).then(function (j) {
    if (L !== mine) { return; }
    if (L.way !== way) { L.again = true; return; } // they pressed "the old way" or "the list" meanwhile: this answer is older than that
    if (!j || !j.ok) { failed((j && j.error) || 'The list could not be read right now.'); return; }
    L.error = ''; if (typeof j.now === 'number') { L.skew = j.now - Date.now(); }
    setState(j.state, j.later);
    if (Array.isArray(j.things)) {
      L.lost = j.lost || []; L.things = keepLost(L.things, j.things, L.lost, (L.things ? L.at - 120000 : Date.now() - UNSURE_MS) + L.skew); L.asleep = j.asleep || 0; L.at = Date.now();
      // The boxes stay away only while their place in the list is known: messages or problems not read twice in a row, and not lately either: they come as before.
      L.fails = 0; ['messages', 'problems'].forEach(function (k) { if (L.lost.indexOf(k) === -1) { L.had[k] = Date.now(); } });
      L.blind = Date.now() - (L.had.messages || 0) > BLIND_MS || Date.now() - (L.had.problems || 0) > BLIND_MS ? L.blind + 1 : 0; setQuiet(L.blind < 2);
      Object.keys(L.gone).forEach(function (k) { if (L.gone[k] < asked) { delete L.gone[k]; } });
    } else if (j.state === 'on') { L.again = true; } // it was just switched on: now the list itself
  }).catch(function () { if (L === mine) { failed('The list could not be read right now. Check the internet connection.'); } }).then(function () {
    clearTimeout(clock); if (L !== mine) { return null; }
    L.busy = null; tell();
    if (L.again) { L.again = false; return readList(); }
    return null;
  });
  return L.busy;
}

// Something was answered on another part of the page (an invitation, on Home or in its alert): the list looks again at once.
export function listAgain() { if (L.state === 'on') { readList(); } }

// ── what the person presses
function openThing(x) {
  if (!x || !x.open) { return; }
  L.cur = { key: x.key, kind: x.kind, title: x.title, chip: x.chip || KINDS[x.kind].chip, at: Date.now(), box: !!L.box || !!(L.cur && L.cur.box) };
  L.box = ''; L.seen[x.key] = true; nowOpen('onelist', null); tell();
  (x.ids || []).forEach(function (id) { markMyAlertOpened(id); });
  if (L.open) { L.open(x.open, x, leftIt); }
}
var OVER = ['record', 'messages', 'meeting', 'agreement', 'list', 'setup'];
// What was opened from the box is closed again: the box comes back with what still waits. Not on Home: there the list stands on the page. Not when they
// went on to another screen by the menu, or were away (its time was up), and not while they type.
// The person opened something by another road (an alert, a link): the strip no longer speaks of what they had opened from the list.
export function openedElsewhere() { if (L.cur) { L.cur = null; tell(); } }
function leftIt() {
  var mine = L; if (L.state !== 'on') { return; } readList(); if (endedHow() !== 'closed' && L.cur) { L.cur.box = false; }
  setTimeout(function () {
    if (L !== mine || L.state !== 'on' || L.box || OVER.some(isOpenNow)) { return; } // they went on to something else
    var was = L.cur; L.cur = null; if (was && was.box && !L.homes && !somePopUp() && current().n && Date.now() - L.typedAt >= TYPED_MS) { L.box = 'asked'; nowOpen('onelist', 'box'); } tell();
  }, 400);
}
function next() {
  var a = current(); var x = nextThing(a.things, L.cur ? L.cur.key : '', L.seen);
  if (x) { openThing(x); } else { showList(); }
}
export function showList() { if (L.state !== 'on') { return; } L.box = 'asked'; L.seen = {}; nowOpen('onelist', 'box'); tell(); readList(); }
function putAway() {
  if (L.later && L.later - Date.now() < CLOSE_BY_MS) { L.laterGone = L.laterRaw; L.later = 0; L.came = true; } // they have just looked at it: "in 30 minutes" is done
  if (L.cur) { L.cur.box = false; } L.box = ''; L.news = false; L.known = null; noteClosed(); nowOpen('onelist', null); tell(); }
function finish(x) { L.gone[x.key] = Date.now() + 5000; tell(); } // it is gone at once here; the Hub's next answer says whether it is
function start() { var a = current(); var x = a.things.filter(function (y) { return y.kind !== 'old' && y.open; })[0]; if (x) { L.seen = {}; openThing(x); } }
function laterAll() {
  var c = L.call; var mine = L; L.later = Date.now() + CLOSED_MS; putAway();
  if (c) { Promise.resolve().then(function () { return c({ action: 'later' }); }).then(function (j) { if (L === mine && j && j.ok && j.later) { waitUntil(j.later); tell(); } }).catch(function () { /* on this device it holds anyway */ }); }
}
// the old way and back again. Answers '' or the words of a fault.
export function goWay(what) {
  var c = L.call; var mine = L; if (!c) { return Promise.resolve('You are not signed in.'); } L.way++;
  return Promise.resolve().then(function () { return c({ action: what }); }).then(function (j) {
    if (L !== mine) { return ''; } if (!j || !j.ok) { return (j && j.error) || 'This could not be saved right now. Press again.'; }
    L.way++; setState(j.state); if (L.homes) { L.came = true; } tell(); // on Home it stands on the page already if (j.state === 'on') { return readList().then(function () { return ''; }); } return '';
  }).catch(function () { return 'This could not be saved. Check the internet connection and press again.'; });
}

// ── the drawing
// the tab stands 8px under the one of Messages with a number on it (half of it: 145 and 231, lib/side-tabs.js)
var CSS = '[data-one-list="line"]{display:grid;grid-template-columns:118px minmax(0,1fr) auto;column-gap:12px;align-items:center}'
  + '@media (max-width:639px){[data-one-list="line"]{grid-template-columns:minmax(0,1fr) auto;row-gap:4px}[data-one-list="line"]>[data-one-list="chip"]{grid-column:1;grid-row:1}[data-one-list="line"]>[data-one-list="words"]{grid-column:1;grid-row:2}[data-one-list="line"]>[data-one-list="press"]{grid-column:2;grid-row:1 / 3;align-self:center}[data-one-list="press"][data-two="1"]{flex-direction:column}[data-one-list="home-in"],[data-one-list="home-head"]{padding-right:26px !important}}'
  + '@keyframes hub-one-list{0%,55%{background:#ff5d5d}56%,100%{background:#f5b800}}[data-one-list="tab"][data-new="1"]{animation:hub-one-list 1.1s step-end infinite}@media (prefers-reduced-motion:reduce){[data-one-list="tab"]{animation:none}}'
  + '[data-one-list="tab"]{top:calc(42% + 128px);width:33px;padding:8px 0;gap:6px}[data-one-list="tab-n"]{min-width:20px;padding:2px 4px;font-size:12px}[data-one-list="tab-word"]{font-size:11px;letter-spacing:.14em}'
  + '@media (min-width:1024px){[data-one-list="tab"]{top:calc(50% + 153px);width:72px;padding:12px 0;gap:9px}[data-one-list="tab-n"]{width:58px;min-width:0;padding:5px 0 6px;font-size:26px}[data-one-list="tab-word"]{font-size:15px;letter-spacing:.12em}}'
  + '@media (min-width:2200px) and (min-height:900px){[data-one-list="tab"]{top:calc(50% + 239px);width:120px}[data-one-list="tab-n"]{width:106px;font-size:44px}[data-one-list="tab-word"]{font-size:24px}}';

function Press({ mark, onClick, disabled, gold, children, ar, wide, label }) {
  return (
    <button type="button" data-one-list={mark} disabled={!!disabled} onClick={onClick} aria-label={label}
      style={{ flex: wide ? '1 1 ' + wide + 'px' : '0 0 auto', background: gold ? C.gold : '#000000', color: gold ? '#000000' : C.text, border: '1px solid ' + (gold ? C.gold : C.sub), borderRadius: 2, padding: wide ? '6px 12px' : '5px 12px', minHeight: wide ? 48 : 44, minWidth: 64, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1 }}>
      <span style={{ display: 'block', font: '700 ' + (wide ? 13.5 : 12.5) + 'px ' + SANS, letterSpacing: '.06em', textTransform: 'uppercase', whiteSpace: wide ? 'normal' : 'nowrap' }}>{children}</span>
      <span dir="rtl" lang="ar" style={{ display: 'block', font: '600 11.5px ' + AR, marginTop: 1 }}>{ar}</span>
    </button>
  );
}
function Line({ kind, chip, title, sub, todo, inner, children, two }) {
  var k = KINDS[kind];
  return (
    <div data-one-list="line" data-kind={kind} data-inner={inner ? '1' : '0'} style={{ borderTop: '1px solid ' + C.line, padding: '9px 0 9px ' + (inner ? 14 : 0) + 'px' }}>
      <span data-one-list="chip" style={Object.assign({}, LBL, { justifySelf: 'start', background: inner ? '#000000' : CHIP[k.color], color: inner ? CHIP[k.color] : '#000000', border: '1px solid ' + CHIP[k.color], padding: '3px 7px', borderRadius: 2, letterSpacing: '.06em', whiteSpace: 'nowrap' })}>{chip || k.chip}</span>
      <span data-one-list="words" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <span dir="auto" data-one-list="title" style={{ display: 'block', font: '700 15px/1.35 ' + SANS, color: C.text, textAlign: 'left' }}>{title}</span>
        <span style={{ display: 'block', font: '400 13px/1.45 ' + SANS, color: C.body }}>
          {sub ? <span data-one-list="sub">{sub}</span> : null}{sub && todo ? ' · ' : ''}{todo ? <span data-one-list="todo" style={{ fontWeight: 600, color: C.gold }}>{todo}</span> : null}
        </span>
      </span>
      <span data-one-list="press" data-two={two ? '1' : '0'} style={{ display: 'flex', gap: 6 }}>{children}</span>
    </div>
  );
}
// The list alone. f = arrange(); wide = which folded lines are open; busy = the thing whose Acknowledge is on its way.
export function OneListView({ f, wide, busy, ready, maySleep, now, onOpen, onAck, onGotIt, onSleep, onWide }) {
  var part = '';
  var one = function (x, inner) {
    var ok = ready && !busy; var got = !x.open && goesWhenSeen(x.kind); // work without a page of its own has no press: it goes when it is done
    var sub = x.kind === 'meeting' && x.start ? startsIn(x.start, now) : x.sub;
    return (
      <Line key={x.key} kind={x.kind} chip={x.chip} title={x.title} sub={sub} todo={x.todo} inner={inner} two={!!x.ack || (maySleep && !!x.sleep)}>
        {x.ack ? <Press mark="ack" disabled={!ok} onClick={function () { onAck(x); }} ar="تأكيد" label={'Acknowledge ' + x.title}>{busy === x.key ? 'Saving…' : 'Ackn.'}</Press> : null}
        {maySleep && x.sleep ? <Press mark="sleep" disabled={!ok} onClick={function () { onSleep(x); }} ar="نام" label={'Put to sleep: ' + x.title}>Sleep</Press> : null}
        {got ? <Press mark="got" gold disabled={!ok} onClick={function () { onGotIt(x); }} ar="تمام">Got it</Press> : !x.open ? null : <Press mark="open" gold={!inner} disabled={!ok} onClick={function () { onOpen(x); }} ar="افتح" label={'Open ' + x.title}>Open</Press>}
      </Line>
    );
  };
  return (
    <div data-one-list="lines">
      {f.lines.map(function (l) {
        var head = l.part !== part ? PART_WORDS[l.part] : null; part = l.part; var open = l.fold && wide[l.kind] === true;
        return (
          <div key={l.key}>
            {head ? <div data-one-list="part" style={Object.assign({}, LBL, { fontSize: 12.5, letterSpacing: '.08em', color: l.part === 'now' ? C.red : C.blue, display: 'flex', justifyContent: 'space-between', padding: '12px 0 7px' })}><span>{head.en}</span><span dir="rtl" lang="ar" style={{ font: '700 13px ' + AR, letterSpacing: 0 }}>{head.ar}</span></div> : null}
            {l.fold ? <Line kind={l.kind} title={l.title} sub={[l.sub, l.days ? 'the oldest ' + l.days + ' days' : l.at ? 'the oldest ' + agoOf(l.at, now) : ''].filter(Boolean).join(' · ')} todo={l.todo}>
              <Press mark="show" gold={!open} disabled={!ready} onClick={function () { onWide(l.kind); }} ar={open ? 'اقفل' : 'وريني'} label={(open ? 'Close ' : 'Show ') + l.title}>{open ? 'Close' : 'Show'}</Press>
            </Line> : one(l.item, false)}
            {open ? l.items.map(function (x) { return one(x, true); }) : null}
          </div>
        );
      })}
    </div>
  );
}
// what is the same in the box and on Home: the presses
function useListPresses() {
  var [wide, setWide] = useState({}); var [busy, setBusy] = useState(''); var [wrong, setWrong] = useState('');
  var ack = function (x, call) {
    if (busy || !call) { return; } setBusy(x.key); setWrong('');
    Promise.resolve().then(function () { return call({ action: 'ack', chat: x.ack.chat, lines: x.ack.lines }); }).then(function (j) {
      setBusy(''); if (j && j.ok) { finish(x); readList(); } else { setWrong((j && j.error) || 'It could not be saved right now. Press Acknowledge again.'); }
    }).catch(function () { setBusy(''); setWrong('It could not be saved. Check the internet connection and press Acknowledge again.'); });
  };
  return { wide: wide, busy: busy, wrong: wrong, setWrong: setWrong, ack: ack,
    fold: function (k) { setWide(function (o) { var n = Object.assign({}, o); n[k] = !n[k]; return n; }); },
    got: function (x) { x.ids.forEach(function (id) { markMyAlertOpened(id); }); finish(x); },
    sleep: function (x) { finish(x); Promise.all(x.sleeps.map(sleepMyAlert)).then(function (oks) { if (oks.every(Boolean)) { L.asleep++; } else { delete L.gone[x.key]; setWrong('It could not be put to sleep right now. Press again.'); } tell(); }); } };
}
function Notes({ s, p, f }) {
  return (<>
    {p.wrong || s.error ? <div data-one-list="error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13px/1.45 ' + SANS, padding: '8px 10px', borderRadius: 2, margin: '8px 0' }}>{p.wrong || s.error}</div> : null}
    {s.lost.length ? <div data-one-list="lost" style={{ font: '600 13px/1.45 ' + SANS, color: C.amber, margin: '8px 0' }}>{lostWords(s.lost)}</div> : null}
    {s.asleep && f ? <div data-one-list="asleep" style={{ font: '400 12.5px/1.45 ' + SANS, color: C.sub, margin: '8px 0' }}>{s.asleep + (s.asleep === 1 ? ' is asleep: it closes' : ' are asleep: they close') + ' when the work is done.'}</div> : null}
  </>);
}
function Head({ f, lost }) {
  return (<>
    <h2 id="one-list-title" data-one-list="count" style={{ font: '700 20px/1.3 ' + SANS, color: C.text, margin: 0 }}>{countWords(f.n, f.old, lost)}</h2>
    <div style={{ font: '400 13px/1.45 ' + SANS, color: C.sub, marginTop: 2 }}>{f.n + f.old ? 'A line goes away by itself when the work is done.' : lost ? '' : 'When something comes for you, it stands here.'}</div>
    <div dir="rtl" lang="ar" style={{ font: '600 13px/1.5 ' + AR, color: C.gold, textAlign: 'left' }}>{countArabic(f.n, lost)}</div>
  </>);
}

// The box over the screen. self = it came by itself: it can be put off for 30 minutes. Otherwise the person opened it and closes it.
export function OneListCard({ s, f, p, ready, self, now, ackCall }) {
  var part = useSeen(); var [asking, setAsking] = useState(false);
  var old = function () { setAsking(true); goWay('old').then(function (w) { setAsking(false); if (w) { p.setWrong(w); } }); };
  return (
    <div data-one-list="veil" style={Object.assign({ position: 'fixed', zIndex: 984, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12, boxSizing: 'border-box', overflow: 'auto' }, part)}>
      <div data-one-list="box" role="dialog" aria-modal="true" aria-labelledby="one-list-title" tabIndex={-1}
        style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, width: '100%', maxWidth: 780, maxHeight: '100%', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', outline: 'none', fontFamily: SANS }}>
        <div style={{ background: C.gold, color: '#000000', padding: '9px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={Object.assign({}, LBL, { fontSize: 12.5, color: '#000000' })}>Waiting for you</span><span dir="rtl" lang="ar" style={{ font: '700 13px ' + AR }}>مستنيك</span>
        </div>
        <div style={{ padding: '14px 16px 6px', overflowY: 'auto', minHeight: 0 }}>
          <Head f={f} lost={s.lost.length > 0 || !!s.error} /><Notes s={s} p={p} f={f} />
          <OneListView f={f} wide={p.wide} busy={p.busy} ready={ready} maySleep={s.maySleep} now={now} onOpen={openThing} onAck={function (x) { p.ack(x, ackCall); }} onGotIt={p.got} onSleep={p.sleep} onWide={p.fold} />
        </div>
        <div style={{ padding: '12px 16px 14px', borderTop: '1px solid ' + C.line }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {f.things.some(function (x) { return x.kind !== 'old' && x.open; }) ? <Press mark="start" gold wide={210} disabled={!ready} onClick={start} ar="ابدأ بالأول">Start with the first</Press> : null}
            {self ? <Press mark="later" wide={130} disabled={!ready} onClick={laterAll} ar="ذكّرني بعد نص ساعة" label="Remind me in 30 minutes">In 30 minutes</Press> : <Press mark="close" wide={130} disabled={!ready} onClick={putAway} ar="اقفل">Close</Press>}
            <Press mark="old" wide={110} disabled={!ready || asking} onClick={old} ar="الطريقة القديمة">{asking ? 'Saving…' : 'The old way'}</Press>
          </div>
        </div>
      </div>
    </div>
  );
}

// The page mounts this once. call = /api/one-list, ackCall = /api/open-lists, onOpen(open, thing) = the page's own doors, team = the messages to
// the team that still wait for this person, panel = Messages is open on the side (the tab makes room).
export default function OneList({ me, call, ackCall, onOpen, team, maySleep, panel }) {
  var s = useList(); var p = useListPresses(); var [mounted, setMounted] = useState(false); var [ready, setReady] = useState(false); var host = useRef(null);
  var callRef = useRef(call); callRef.current = call; var openRef = useRef(onOpen); openRef.current = onOpen; var ackRef = useRef(ackCall); ackRef.current = ackCall;
  L.team = team || []; L.maySleep = !!maySleep; L.open = function (o, x, left) { if (openRef.current) { openRef.current(o, x, left); } };
  useEffect(function () { setMounted(true); }, []);
  useEffect(function () {
    if (!me) { forgetList(); return undefined; }
    forgetList(); L.me = String(me).toLowerCase(); L.team = team || []; L.maySleep = !!maySleep; L.open = function (o, x, left) { if (openRef.current) { openRef.current(o, x, left); } };
    L.call = function (b) { return callRef.current(b); };
    if (remembered(L.me)) { L.state = 'on'; setQuiet(true); } // it was on when this device was last used: the boxes keep quiet until the Hub has answered
    var link = false; try { link = /[?&](ask|tkt|wire|chat|meet|cal|order|work|bills|list|tickets|setup)=/.test(String(window.location.search || '')); } catch (e) { link = false; }
    L.came = link || closedLately(); // the person came for one thing (a tapped alert): that comes, and the tab says how many wait
    readList();
    var awayAt = 0; var last = Date.now();
    var seen = function () {
      if (document.visibilityState === 'hidden') { awayAt = awayAt || Date.now(); return; }
      var long = awayAt && Date.now() - awayAt > AWAY_MS; if (long) { L.came = false; L.openedAt = Date.now(); } if (long || (awayAt && L.state === 'on')) { readList(); } awayAt = 0;
    };
    var t = setInterval(function () {
      if (document.visibilityState === 'hidden' || L.state === 'off' || L.state === 'may') { return; } // switched off: the Hub is not asked again
      if (Date.now() - last >= (L.fails || L.blind || (L.state && (L.box || L.cur)) ? READ_MS : READ_SLOW_MS)) { last = Date.now(); readList(); } else if (L.state) { tell(); }
    }, 15000);
    document.addEventListener('visibilitychange', seen);
    return function () { clearInterval(t); document.removeEventListener('visibilitychange', seen); forgetList(); };
  }, [me]); // eslint-disable-line react-hooks/exhaustive-deps

  var on = s.state === 'on' && s.things !== null; var f = on ? current() : null; var now = Date.now() + s.skew; var keys = f ? f.things.map(function (x) { return x.key; }) : [];
  // what is open: when the person leaves it, the list is read again; the box goes when something was opened over it
  useEffect(function () {
    var was = '';
    var look = function () {
      var is = OVER.filter(isOpenNow).join(' ');
      if (L.state === 'on' && !is && !L.box && !L.came) { tell(); } // a box that was in front is gone: now the list may come
      if (is === was) { return; } var left = was && !is; was = is;
      if (is && L.box) { L.box = ''; nowOpen('onelist', null); tell(); }
      if (left) { leftIt(); }
    };
    look(); return onNowOpen(look);
  }, []);
  // it comes by itself once, when the Hub is opened, and again when "in 30 minutes" is over: never over something that is open, and not while they type
  useEffect(function () {
    if (typeof window === 'undefined' || !window.addEventListener) { return undefined; }
    var key = function (e) { var t = e && e.target; if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(String(t.tagName || '')) || t.isContentEditable)) { L.typedAt = Date.now(); } };
    window.addEventListener('keydown', key, true); return function () { window.removeEventListener('keydown', key, true); };
  }, []);
  useEffect(function () {
    if (!on || L.box) { return undefined; }
    if (L.later && Date.now() >= L.later) { L.laterGone = L.laterRaw; L.later = 0; L.came = false; }
    if (!f.n && L.at >= L.openedAt) { L.came = true; } // nothing waited when the Hub was opened: what comes later blinks at the edge, it does not cover the work
    if (L.came || L.later) { return undefined; }
    var t = setTimeout(function () {
      if (L.state !== 'on' || L.box || L.came || L.later) { return; }
      if (somethingOpen(Date.now()) || somePopUp() || Date.now() - L.typedAt < TYPED_MS || document.visibilityState === 'hidden') { return; } // it is asked again with the next look
      L.came = true; L.box = 'self'; nowOpen('onelist', 'box'); tell();
      var a = current(); Promise.resolve().then(function () { return callRef.current({ action: 'shown', n: a.n, lines: a.lines.length }); }).catch(function () { /* only counted */ });
    }, 1200);
    return function () { clearTimeout(t); };
  });
  // something new came since the list was last looked at: the tab blinks
  var top = keys.join(' ');
  useEffect(function () {
    if (!on) { return; }
    if (L.box || L.known === null) { L.known = {}; keys.forEach(function (k) { L.known[k] = true; }); if (L.news) { L.news = false; tell(); } return; }
    if (!L.news && keys.some(function (k) { return !L.known[k]; })) { L.news = true; tell(); }
  }, [on, top, s.box]); // eslint-disable-line react-hooks/exhaustive-deps
  // the strip over what was opened from the list
  var cur = s.cur; var done = !!cur && on && keys.indexOf(cur.key) === -1 && Date.now() - cur.at > 1500;
  var unknown = s.lost.length > 0 || !!s.error;
  var seen = done && goesWhenSeen(cur.kind); // looked at, not finished: a new ticket comes again on its day
  var rest = f ? f.n : 0; var place = f && cur ? placeOf(f.things, cur.key) : 0;
  var words = !f ? '' : done ? (seen ? 'Seen, off your list. ' : 'Done, off your list. ') + (rest ? rest + (rest === 1 ? ' waits' : ' wait') : unknown ? '' : 'Nothing else waits') : place ? place + ' of ' + f.n + ' · ' + cur.chip + ': ' + cur.title : countWords(f.n, f.old, unknown);
  var arabic = !f ? '' : done ? (seen ? 'شفتها · ' : 'تم · ') + (rest ? 'لسه ' + rest : unknown ? '' : 'مفيش حاجة تانية') : place ? place + ' من ' + f.n : countArabic(f.n, unknown);
  useEffect(function () { setBar(on ? { n: rest, more: rest - (place ? 1 : 0), words: words, ar: arabic, done: done && !seen, list: showList, next: next } : null); }, [on, rest, place, words, arabic, done, seen]);

  var up = on && s.box ? s.box : '';
  useEffect(function () {
    setReady(false); if (!up) { return undefined; }
    try { if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); } var el = host.current && host.current.querySelector('[data-one-list="box"]'); if (el && el.focus) { el.focus(); } } catch (e) { /* it works without the focus move */ }
    var t = setTimeout(function () { setReady(true); }, ARM_MS); return function () { clearTimeout(t); };
  }, [up, mounted]);
  if (!on) { return null; }
  var card = up ? <div ref={host}><style>{CSS}</style><OneListCard s={s} f={f} p={p} ready={ready} self={up === 'self'} now={now} ackCall={function (b) { return ackRef.current(b); }} /></div> : null;
  return (<>
    {!up && !panel && f.n && !s.homes && (s.news || !OVER.some(isOpenNow)) ? <OneListTab n={f.n} fresh={s.news} hot={f.things.some(function (x) { return x.kind === 'problem' || x.kind === 'urgent'; })} onClick={showList} /> : null}
    {card && mounted && typeof document !== 'undefined' && document.body ? createPortal(card, document.body) : card}
  </>);
}
// The tab on the right edge, under Messages: how many wait. It blinks when something new came, and is red while a problem waits. Not on Home, where
// the list stands on the page, and not beside the strip, which says the same (only when something new came).
export function OneListTab({ n, fresh, hot, onClick }) {
  return (<>
    <style>{CSS}</style>
    <button type="button" data-one-list="tab" data-new={fresh ? '1' : '0'} onClick={onClick} aria-label={n + ' waiting for you' + (fresh ? ', something new' : '')} title={n + ' waiting for you: press here'}
      style={{ position: 'fixed', right: 0, zIndex: 45, boxSizing: 'border-box', backgroundColor: hot ? C.red : C.gold, color: '#000000', border: 0, borderTop: '2px solid #000000', borderRadius: 0, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', fontFamily: SANS }}>
      <span data-one-list="tab-n" style={{ background: '#000000', color: C.text, fontWeight: 800, lineHeight: 1, textAlign: 'center', boxSizing: 'border-box' }}>{n > 99 ? '99+' : n}</span>
      <span data-one-list="tab-word" style={{ writingMode: 'vertical-rl', fontWeight: 800, lineHeight: 1 }}>WAITING</span>
    </button>
  </>);
}

// On Home, in the place of the box "Phone alerts". children = that box: it stays for everybody without the list.
export function OneListHome({ children, ackCall }) {
  useEffect(function () { L.homes += 1; tell(); return function () { L.homes = Math.max(0, L.homes - 1); tell(); }; }, []);
  var s = useList(); var p = useListPresses(); var [wrong, setWrong] = useState(''); var [busy, setBusy] = useState(false);
  var way = function (what) { if (busy) { return; } setBusy(true); setWrong(''); goWay(what).then(function (w) { setBusy(false); setWrong(w); }); };
  if (s.state === 'may') { return (<>
    <div data-one-list="try" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', background: C.bg, border: '1px solid ' + C.gold, padding: '9px 12px', marginBottom: 10, fontFamily: SANS }}>
      <span style={{ flex: '1 1 200px', font: '600 13.5px/1.45 ' + SANS, color: C.text }}>One list of everything that waits for you, instead of the boxes.{wrong ? <span role="alert" style={{ display: 'block', color: C.red }}>{wrong}</span> : null}</span>
      <Press mark="new" gold disabled={busy} onClick={function () { way('new'); }} ar="جرّب القائمة">{busy ? 'Saving…' : 'Use the list'}</Press>
    </div>{children}</>); }
  if (s.state !== 'on') { return children || null; }
  var f = s.things ? current() : null;
  return (
    <section data-one-list="home" aria-label="Waiting for you" style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, marginBottom: 14, maxWidth: 940, fontFamily: SANS }}>{/* so wide that the tabs on the right edge never lie over OPEN */}
      <style>{CSS}</style>
      <div data-one-list="home-head" style={{ background: C.gold, color: '#000000', padding: '9px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <span style={Object.assign({}, LBL, { fontSize: 12.5, color: '#000000' })}>Waiting for you</span><span dir="rtl" lang="ar" style={{ font: '700 13px ' + AR }}>مستنيك</span>
      </div>
      <div data-one-list="home-in" style={{ padding: '12px 14px 14px' }}>{/* on a phone the tab of Messages lies over the last 33px of the screen */}
        {f ? <Head f={f} lost={s.lost.length > 0 || !!s.error} /> : <div style={{ font: '500 14px/1.5 ' + SANS, color: C.sub }}>{s.error ? '' : 'Reading your list…'}</div>}
        <Notes s={s} p={{ wrong: wrong || p.wrong }} f={f} />
        {f ? <OneListView f={f} wide={p.wide} busy={p.busy} ready maySleep={s.maySleep} now={Date.now() + s.skew} onOpen={openThing} onAck={function (x) { p.ack(x, ackCall); }} onGotIt={p.got} onSleep={p.sleep} onWide={p.fold} /> : null}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
          <button type="button" data-one-list="home-old" disabled={busy} onClick={function () { way('old'); }} style={{ background: 'transparent', color: C.sub, border: 0, padding: '8px 0', minHeight: 40, font: '600 13px ' + SANS, textDecoration: 'underline', cursor: 'pointer' }}>{busy ? 'Saving…' : 'Back to the old way'} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>الطريقة القديمة</span></button>
        </div>
      </div>
    </section>
  );
}

// The owner's switch: who has the list. Everybody is off until it is pressed.
export function OneListTeam({ call }) {
  var [people, setPeople] = useState(null); var [wrong, setWrong] = useState(''); var [busy, setBusy] = useState(''); var callRef = useRef(call); callRef.current = call;
  var go = function (b) { setWrong(''); return Promise.resolve().then(function () { return callRef.current(b); }).then(function (j) { if (j && j.ok) { setPeople(j.people); return true; } setWrong((j && j.error) || 'This could not be read right now.'); return false; }).catch(function () { setWrong('This could not be read. Check the internet connection.'); return false; }); };
  useEffect(function () { go({ action: 'people' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  var give = function (p) { if (busy) { return; } setBusy(p.id); go({ action: 'give', person: p.id, on: p.state === 'off' }).then(function (ok) { setBusy(''); if (ok && String(p.id).toLowerCase() === L.me) { readList(); } }); };
  return (
    <section data-one-list="team" style={{ background: C.bg, border: '1px solid ' + C.line, borderRadius: 2, padding: 16, marginBottom: 14, fontFamily: SANS }}>
      <h2 style={{ font: '700 18px/1.3 ' + SANS, color: C.text, margin: 0 }}>One list instead of the boxes · trial</h2>
      <div style={{ font: '400 13.5px/1.5 ' + SANS, color: C.sub, margin: '4px 0 12px' }}>ON: this person gets one list when they open the Hub, sorted into Do now and Can wait today. A line stays until the work is done. The phones ring as before. Everybody can go back to the old way with one press.</div>
      {wrong ? <div data-one-list="team-error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13px/1.45 ' + SANS, padding: '8px 10px', borderRadius: 2, marginBottom: 10 }}>{wrong}</div> : null}
      {!people && !wrong ? <div style={{ font: '500 13.5px ' + SANS, color: C.sub }}>Reading…</div> : null}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(250px,1fr))', gap: 8 }}>
        {(people || []).map(function (p) { var is = p.state !== 'off'; return (
          <div key={p.id} data-one-list="person" data-state={p.state} style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px solid ' + C.line, padding: '6px 6px 6px 12px' }}>
            <span dir="auto" style={{ flex: '1 1 auto', minWidth: 0, font: '600 14px/1.35 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{p.name}{p.state === 'may' ? <span style={{ display: 'block', font: '400 12px ' + SANS, color: C.amber }}>went back to the old way</span> : null}</span>
            <button type="button" data-one-list="give" aria-pressed={is} disabled={!!busy} onClick={function () { give(p); }} style={{ flex: '0 0 auto', minWidth: 62, minHeight: 40, background: is ? C.green : '#000000', color: is ? '#000000' : C.text, border: '1px solid ' + (is ? C.green : C.sub), borderRadius: 2, font: '700 12.5px ' + SANS, letterSpacing: '.08em', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>{busy === p.id ? '…' : is ? 'ON' : 'OFF'}</button>
          </div>); })}
      </div>
    </section>
  );
}
