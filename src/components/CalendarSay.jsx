'use client';
// v55.83-ALV — the calendar in Arabic, from right to left (Max 28 Dec 2026, calendar step 4). Every part of the calendar is written once, in English,
// and gives what it draws through say(...). In English say gives it back untouched, so nothing there can change. In Arabic it goes through the
// finished piece: the words become Arabic (calendar-ar.js), left and right change places, the small Arabic words beside the English ones go away
// (they are the main words now), and a box gets its direction. What a person typed (dir="auto", bdi) is never translated.
// Used outside of the calendar (Messages, Home, an alert) the same parts stay as they were: there nobody chose a language.
import React, { createContext, useContext } from 'react';
import { arabic, hasLatin, knownAr } from '../lib/calendar-ar';

export var CalendarLang = createContext('en');
var WORDS = ['title', 'aria-label', 'placeholder', 'label', 'note', 'none'];
var OTHER = { left: 'right', right: 'left', marginLeft: 'marginRight', marginRight: 'marginLeft', paddingLeft: 'paddingRight', paddingRight: 'paddingLeft', borderLeft: 'borderRight', borderRight: 'borderLeft' };
var CSS = '[data-calendar-ar] *{letter-spacing:normal!important}[data-calendar-ar] [style*="10.5px"]{font-size:12.5px!important}';

export function mirror(style) {
  if (!style || typeof style !== 'object' || style.position === 'fixed') { return style; } // the veil lies on the part of the screen that shows (useSeen)
  var out = {};
  Object.keys(style).forEach(function (k) {
    var v = style[k]; if (k === 'textAlign') { v = v === 'left' ? 'right' : v === 'right' ? 'left' : v; }
    if ((k === 'padding' || k === 'margin') && typeof v === 'string') { var p = v.split(' '); if (p.length === 4) { v = [p[0], p[3], p[2], p[1]].join(' '); } }
    out[OTHER[k] || k] = v;
  });
  return out;
}
function isText(x) { return typeof x === 'string' || typeof x === 'number'; }
var done = typeof WeakSet === 'function' ? new WeakSet() : null; // a piece that was handed on to another part is not turned twice

function turnList(list, typed) { // words that stand beside each other are one sentence: "Day off: " + the names
  var out = list.map(function (x) { return isText(x) ? x : turn(x, typed); }); if (typed) { return out; }
  for (var i = 0; i < out.length; i++) {
    if (!isText(out[i])) { continue; } var k = i; while (k + 1 < out.length && (isText(out[k + 1]) || out[k + 1] === null || out[k + 1] === false || out[k + 1] === undefined)) { k++; }
    out[i] = arabic(out.slice(i, k + 1).filter(isText).join('')); for (var n = i + 1; n <= k; n++) { out[n] = null; } i = k; // every piece keeps its place, so nothing on the screen is made anew
  }
  return out;
}
export function turn(node, typed) {
  if (isText(node)) { return typed ? node : arabic(String(node)); }
  if (Array.isArray(node)) { return turnList(node, typed); }
  if (!React.isValidElement(node) || (done && done.has(node))) { return node; }
  var p = node.props; var own = typeof node.type === 'string'; if (own && node.type === 'span' && p.lang === 'ar') { return null; }
  if (own && node.type === 'style') { return node; }
  var raw = typed || p.dir === 'auto' || node.type === 'bdi'; var next = {};
  WORDS.forEach(function (k) { if (typeof p[k] === 'string') { next[k] = arabic(p[k]); } });
  if (own && p.style) { next.style = mirror(p.style); }
  if (node.type === 'input' && (/^(date|time|number)$/.test(p.type || '') || p.inputMode === 'url')) { next.dir = 'ltr'; }
  var root = own && (p.role === 'dialog' || p['data-calendar'] === 'screen'); if (root) { next.dir = 'rtl'; next.lang = 'ar'; next['data-calendar-ar'] = '1'; next.style = Object.assign({ textAlign: 'right' }, next.style); }
  var kids = p.children; var many = Array.isArray(kids); var now = kids === undefined ? [] : many ? turnList(kids, raw) : [turn(kids, raw)];
  if (!own && typeof p.ar === 'string') { // <Btn ar="احفظ">Save</Btn>: one language is enough. A word that calendar-ar.js does not know still has its small Arabic one
    next.ar = undefined; if (p.ar) { if (typeof p.title === 'string' && hasLatin(next.title)) { next.title = p.ar; } else if (now.length === 1 && isText(now[0]) && hasLatin(now[0])) { now = [p.ar]; } }
  }
  if (root) { now = now.concat([<style key="calendar-ar" dangerouslySetInnerHTML={{ __html: CSS }} />]); }
  var out = React.cloneElement.apply(null, [node, next].concat(now)); if (done) { done.add(out); } return out;
}

var EN = function (x) { return x; }; EN.on = false; EN.rtl = null; EN.text = EN.typed = EN.reason = function (x) { return x; };
var AR = function (x) { return turn(x, false); }; AR.on = true; AR.rtl = '\u200f'; AR.text = function (x) { return arabic(x == null ? '' : String(x)); };
AR.typed = function (x) { return <bdi>{x}</bdi>; }; AR.reason = function (x) { return knownAr(x); };
export function sayIn(lang) { return lang === 'ar' ? AR : EN; }
// say(piece) = the piece in the language of the calendar; say.text(words) = only words; say.typed(words) = typed by a person: they stay;
// say.reason(words) = typed, or one of the reasons to press; say.on = it is Arabic; say.rtl = in front of a line that mixes names and Arabic: it runs from right to left, also when a name comes first
export function useSay() { return sayIn(useContext(CalendarLang)); }
