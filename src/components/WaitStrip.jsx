'use client';
// v55.83-ALP — while the person is in something they opened, the other boxes wait (lib/now-open.js). Here they are counted, so nobody forgets
// them: a strip with NEXT under the top bar of the Hub and in Messages, and one line inside a box that lies over the screen.
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, AR, LBL } from './chat-look';
import { onNowOpen, somethingOpen, isOpenNow, touched, lookAgain, waitsHere, allWaiting, showNext, moreWords, moreArabic, isQuiet, listBar } from '../lib/now-open';
import { RESPONSIBLE } from '../lib/one-list';
import { startsShort } from './ChatProblem'; // v55.83-AMU
import { useSay } from './CalendarSay'; // v55.83-ALV: English, or Arabic from right to left

function useStore() {
  var [, setN] = useState(0);
  useEffect(function () { return onNowOpen(function () { setN(function (k) { return k + 1; }); }); }, []);
}
// For a box that comes by itself: is the person in something now? Then it does not come.
export function useHeld(except) { useStore(); return somethingOpen(Date.now(), except); }
// v55.83-AMQ: the one list is on the screen, or the person goes through it: a box does not come by itself, except what cannot wait
export function useQuiet() { useStore(); return isQuiet(); }
// The same box says how many of its kind wait, and how the next one is put in front.
export function useWaits(kind, n, first, hot, show) {
  var fn = useRef(show); fn.current = show;
  useEffect(function () { waitsHere(kind, n > 0 ? { n: n, first: first || '', hot: !!hot, show: function () { fn.current(); } } : null); }, [kind, n, first, hot]);
  useEffect(function () { return function () { waitsHere(kind, null); }; }, [kind]);
}

// place = 'page': under the top bar, while a record is open. 'panel': in Messages. Never both: what lies over the page has its own.
export default function WaitStrip({ place }) {
  useStore();
  var page = place === 'page';
  useEffect(function () { // the page's one looks at presses and at the clock for everybody
    if (!page || typeof window === 'undefined' || !window.addEventListener) { return undefined; }
    var hit = function () { touched(Date.now()); }; var kinds = ['keydown', 'pointerdown', 'wheel', 'touchmove'];
    kinds.forEach(function (k) { window.addEventListener(k, hit, { capture: true, passive: true }); });
    var t = setInterval(function () { lookAgain(Date.now()); }, 20000);
    return function () { clearInterval(t); kinds.forEach(function (k) { window.removeEventListener(k, hit, { capture: true }); }); };
  }, [page]);
  var w = allWaiting();
  var here = page ? isOpenNow('record') && !['messages', 'meeting', 'list', 'agreement', 'setup'].some(isOpenNow) : isOpenNow('messages');
  var bar = listBar(); var on = here && (w.n > 0 || !!(bar && bar.done)) && somethingOpen(Date.now());
  useEffect(function () { // the menu on the left stands lower by as much
    if (!page || typeof document === 'undefined' || !document.documentElement || !document.documentElement.style) { return undefined; }
    var st = document.documentElement.style; if (on) { st.setProperty('--wait-h', '52px'); } else { st.removeProperty('--wait-h'); }
    return function () { st.removeProperty('--wait-h'); };
  }, [page, on]);
  if (!on) { return null; }
  // in Messages it stands right under the gold heading: dark there, so the two are not taken for one
  if (bar) { return <ListBar place={place} bar={bar} w={w} />; } // v55.83-ALX
  var dark = !page && !w.hot; var ground = w.hot ? C.red : dark ? '#2b2203' : C.gold; var ink = dark ? C.gold : '#000000';
  return (
    <div data-wait-strip={place} role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, boxSizing: 'border-box', padding: '4px 6px 4px 14px', background: ground, color: ink, borderBottom: dark ? '1px solid ' + C.gold : 0, fontFamily: SANS, flex: '0 0 auto' }}>
      <span style={{ flex: '1 1 auto', minWidth: 0 }}>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: '0 10px', alignItems: 'baseline' }}>
          <span data-wait-strip="count" style={Object.assign({}, LBL, { fontSize: 12, letterSpacing: '.08em' })}>{moreWords(w.n)}</span>
          <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR }}>{moreArabic(w.n)}</span>
        </span>
        {w.first ? <span data-wait-strip="first" dir="auto" style={{ display: 'block', font: '600 13px/1.3 ' + SANS, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{w.first}</span> : null}
      </span>
      <button type="button" data-wait-strip="next" onClick={showNext} style={{ flex: '0 0 auto', minHeight: 44, background: dark ? C.gold : '#000000', color: dark ? '#000000' : '#ffffff', border: 0, borderRadius: 2, padding: '4px 16px', cursor: 'pointer' }}>
        <span style={{ display: 'block', font: '700 13px ' + SANS, letterSpacing: '.08em' }}>NEXT</span>
        <span dir="rtl" lang="ar" style={{ display: 'block', font: '600 11.5px ' + AR }}>التالي</span>
      </button>
    </div>
  );
}
// v55.83-AMQ — the same strip while a person goes through the one list: BACK TO MY LIST, where they are in it, and NEXT. When the thing is finished it
// says so and stays: nothing jumps, the person presses NEXT. Under it, on a message the person is responsible for: what ends that. Red = something that cannot wait (a problem, a meeting) is the next one.
function ListBar({ place, bar, w }) {
  var dark = place === 'panel' && !w.hot && !bar.done; // in Messages it stands right under the gold heading
  var ground = w.hot ? C.red : bar.done ? C.green : dark ? '#2b2203' : C.gold;
  var press = function (mark, label, ar, fn) {
    return (
      <button type="button" data-wait-strip={mark} onClick={fn} style={{ flex: '0 0 auto', minHeight: 44, minWidth: 64, background: dark ? C.gold : '#000000', color: dark ? '#000000' : '#ffffff', border: 0, borderRadius: 2, padding: '4px 12px', cursor: 'pointer' }}>
        <span style={{ display: 'block', font: '700 13px ' + SANS, letterSpacing: '.08em' }}>{label}</span>
        <span dir="rtl" lang="ar" style={{ display: 'block', font: '600 11.5px ' + AR }}>{ar}</span>
      </button>
    );
  };
  return (<>
    <div data-wait-strip={place} data-one-list="bar" data-done={bar.done ? '1' : '0'} role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, boxSizing: 'border-box', padding: '4px 6px', background: ground, color: dark ? C.gold : '#000000', fontFamily: SANS, flex: '0 0 auto' }}>
      {press('list', '‹ BACK TO MY LIST', 'ارجع لقايمتي', bar.list)}
      <span style={{ flex: '1 1 auto', minWidth: 0, textAlign: 'center' }}>
        <span data-wait-strip="count" dir="auto" style={{ display: 'block', font: '700 13.5px/1.3 ' + SANS, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{w.hot && w.first ? w.first : bar.words}</span>
        <span data-wait-strip="title" dir="auto" style={{ display: 'block', font: '600 12px/1.35 ' + SANS, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{bar.title || <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{bar.ar}</span>}</span>
      </span>
      {w.n > 0 || w.hot ? press('next', 'NEXT ›', 'التالي', showNext) : null}
    </div>
    {place === 'panel' && bar.resp && !bar.done ? <YouAreResponsible /> : null}
  </>);
}
// v55.83-AMU (Max 30 Dec 2026: "the display of the messages, that it could barely be seen depending on the computer"): on a window that is not high these words
// are one line, so the messages under them keep their place. The line opens and folds with one press, like the box of a problem (ChatProblem.jsx).
export function YouAreResponsible({ short }) {
  var [folded, setFolded] = useState(function () { return short == null ? startsShort() : !!short; });
  var head = Object.assign({}, LBL, { color: C.red, letterSpacing: '.06em' });
  var box = { display: 'block', width: '100%', boxSizing: 'border-box', textAlign: 'left', flex: '0 0 auto', border: '2px solid ' + C.red, borderRadius: 0, background: '#000000', color: C.body, cursor: 'pointer' };
  var turn = function () { setFolded(!folded); };
  if (folded) {
    return (
      <button type="button" data-one-list="responsible" data-folded="1" aria-expanded="false" title={RESPONSIBLE.words} onClick={turn} style={Object.assign({}, box, { padding: '3px 12px', font: '600 12.5px/1.6 ' + SANS })}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><span style={head}>{RESPONSIBLE.en}</span> {RESPONSIBLE.short}</span>
          <span dir="rtl" lang="ar" style={{ flex: '0 0 auto', font: '600 12px/1.6 ' + AR, color: C.sub }}>{RESPONSIBLE.shortAr}</span>
          <span aria-hidden="true" style={{ flex: '0 0 auto', color: C.gold }}>▾</span>
        </span>
      </button>
    );
  }
  return (
    <button type="button" data-one-list="responsible" data-folded="0" aria-expanded="true" onClick={turn} style={Object.assign({}, box, { padding: '7px 12px', font: '400 13px/1.4 ' + SANS })}>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span style={head}>{RESPONSIBLE.en}</span><span aria-hidden="true" style={{ color: C.gold }}>▴</span></span>
      {RESPONSIBLE.words}
      <span dir="rtl" lang="ar" style={{ display: 'block', font: '600 12px/1.5 ' + AR, color: C.sub }}>{RESPONSIBLE.ar}</span>
    </button>
  );
}
// Inside a box that lies over the screen (a list, a meeting, an agreement): how many wait behind it. asked = only when the person opened it.
export function WaitLine({ of }) {
  var say = useSay();
  useStore();
  var w = allWaiting(); var bar = listBar(); if (!isOpenNow(of)) { return null; }
  // v55.83-AMQ: it was opened from the one list: closing it brings the list back
  if (bar && !w.hot) { return say(<div data-wait-strip="line" style={{ font: '600 13px/1.45 ' + SANS, color: bar.done ? C.green : C.gold, marginTop: 10 }}>{bar.words}{/^\d+ of/.test(bar.words) ? ' on your list' : ''}. Close this and your list comes back. <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>اقفل ده وقايمتك هترجع.</span></div>); }
  if (!w.n) { return null; }
  return say(
    <div data-wait-strip="line" style={{ font: '600 13px/1.45 ' + SANS, color: w.hot ? C.red : C.gold, marginTop: 10 }}>
      {moreWords(w.n)}{w.hot && w.first ? ': ' + w.first : ''}. {w.n === 1 ? 'It comes' : 'They come'} when you close this. <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{moreArabic(w.n)}</span>
    </div>
  );
}
