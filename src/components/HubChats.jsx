'use client';
// v55.83-AIH — Messages: conversations between people in the Hub (Max 21 Dec 2026: "If I send them a message, they can respond to
// it, and it returns to them ... like an instant messenger where you can talk to each other ... message back and forth until the
// conversation closes.").
//   - a MESSAGES tab on the right edge of every screen, with the number of conversations that have something new;
//   - one list: Open on top, Closed below (nothing is deleted; writing in a closed conversation opens it again);
//   - a conversation: the lines, a box to write in, Send, Close conversation; ticks under my own lines (sent, on the phone, opened);
//   - New conversation: tick the people, write the first line.
// While a conversation is on the screen the Hub looks for new lines every few seconds; a person who is away gets the phone alert
// and the pop-up box (they say who wrote and the subject, never what). It never talks to the database itself: everything goes through /api/chats
// with the sign-in (the `call` the page gives it). Until the Hub says conversations are switched on, nothing is drawn.
// v55.83-AJF (Max 24 Dec 2026) — a box for every message that waits, stacked over any screen: who wrote and the first words; Open and
// reply (the conversation itself, nothing changed there), Acknowledge (it stays new in Messages) or Remind me in 30 minutes. And under
// my own message, by name, what everybody did with it: No answer, Acknowledged, Opened, Replied.
// Once somebody acknowledged, opened or wrote, the conversation is going back and forth: no box for every message, the side opens by
// itself and the conversation blinks NEW until it is opened (or its messages are acknowledged).
// v55.83-AKF (Max 25 Dec 2026) — a search box on top of the list (ChatFind.jsx) and a subject for every conversation: typed when it is
// started, added or changed later by anyone in it, shown in the list, on top of the conversation and in the message box. Both show only
// once the Hub says their database script was run (list: more). Agreements (HubAgreements.jsx) are the second tab, + Agreement in a
// conversation, and a box of their own that comes before the message boxes.
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CHAT_LINE_MAX, CHAT_LIST_MS, CHAT_HERE_MS, CHAT_RELOAD_AFTER_MS, isChatId, cleanLine, chatTitle, isGroup, mergeLines,
  newestLine, chatsWithNew, lookEvery, isHere, touchedSince, putAway, wordsBack, CHAT_OPEN_WAIT_MS, CHAT_KEPT_KEY_MS, CHAT_IDLE_MS, CHAT_OFF_RECHECK_MS, keyForSend,
  newsTop, CHAT_LIVE_MS, CHAT_LIVE_LIST_MS, CHAT_SIDE_MIN_PX, boxesToShow, nextBoxAt, rowFateWords, CHAT_BOXES_DRAWN, CHAT_BOX_ARM_MS, CHAT_BOX_LATER_MS, CHAT_BOX_HOLD_MS, CHAT_BOX_TYPING_MS, CHAT_SUBJECT_MAX, cleanSubject, openHomes, shownLines, linkParts, withTail, toAck } from '../lib/chats';
import { C, SANS, AR, LBL, TONE, Veil, Block, Btn, MiniBtn, Label, FIELD } from './chat-look';
import { useFind, FindBar, FindTabs, FindResults, FoundView, SubjectBox } from './ChatFind';
import { bodyWithFiles, wordsOfLine, keepLinks, linksEnding, linksCame, sameFiles } from '../lib/chat-files'; // v55.83-AKK — a file or a photo with a message (Max 26 Dec 2026)
import { useChatFiles, AddFiles, FileTray, LineFiles, pastedFiles } from './ChatFiles';
import { useAgreements, AgreementList, AgreementPaper, AgreementForm, AgreementPick, AgreementBox, AgreementEnded, AgreementSigned, AgreementLine } from './HubAgreements';
import { noSubjectWords } from '../lib/chats'; // v55.83-ALH — a box about a conversation without a subject says who is in it
import { removedLine, lineName, waitsForMe } from '../lib/agreements';
import { ProblemChoice, ProblemStrip, whoIsResponsible, responsibleWords, BoxResponsible } from './ChatProblem'; // v55.83-AKO
import { managesPerson } from '../lib/chat-problem';
import { issuesIn } from '../lib/problem-check'; // v55.83-AKP
import { CHANGE_QUIET_MS } from '../lib/agreement-extras'; // v55.83-AKS
import { MESSAGES_TAB_CSS, tabState, stillWaits } from '../lib/side-tabs'; // v55.83-ALD
import { nowOpen, somethingOpen, forgetOpen, isQuiet, onTheList, popUp } from '../lib/now-open'; // v55.83-ALP: what the person opened stays alone; the other boxes wait and are counted
import WaitStrip, { useHeld, useWaits, useQuiet } from './WaitStrip';
import WaitingMessages from './WaitingMessages'; // v55.83-ALW: what still waits for me, on top of the list and on Home
import { TicketForm, TicketCard } from './ChatTicket'; // a ticket made from a message (Max 27 Dec 2026)
import { LineActs, EventForm, EventCard } from './ChatEvent'; // and a reminder or a meeting in the calendar
import { eventsOf, eventWords, mayMakeEvent, firstPeople, FIRST_TIME } from '../lib/chat-events';
import { hereClock } from '../lib/meeting-clock';
import { firstFor, firstTitle, ticketOf, mayMake, ticketWords } from '../lib/chat-tickets';
import { LineFates, RECEIPTS_CSS } from './ChatReceipts'; // v55.83-ALK: under my own message, one line that opens
import ChatPeople from './ChatPeople'; // v55.83-ANB: who a new conversation is for: one big button, and the names come forward (Max 31 Dec 2026)
import { ReplyBtn, ReplyBar, LineQuote, QuoteWords, REPLY_CSS } from './ChatReply'; // v55.83-AMD: answer one message of the conversation (Max 29 Dec 2026)
import { UrgentTick, UrgentBadge, UrgentStates, UrgentHost, takeUrgent, forgetUrgent, showUrgent, foldUrgent, urgentOver, urgentLinesOf, urgentIsOver } from './ChatUrgent'; // v55.83-AMG: a message that must be answered (Max 29 Dec 2026)
import { urgentLine, stillToAnswer, isAnswer, URGENT_BY } from '../lib/chat-urgent';
import { mayAnswer, quoteOf, quoteNow, QUOTE_MARK_MS, QUOTE_PAGES } from '../lib/chat-reply';
import ChatWalk, { WALK_CSS } from './ChatWalk'; // v55.83-AMO: Previous and Next on top of a conversation (Max 30 Dec 2026)
import { keepWalk, walkAt } from '../lib/message-walk';
import { RemovedNote, DeleteBtn, RemoveAsk, RemovedList, DELETE_CSS } from './ChatDelete'; // v55.83-AMF: a super admin deletes a message or a conversation (Max 29 Dec 2026)
import { REMOVED, REMOVED_WORDS, CHAT_GONE_WORDS, mayRemove, withRemoved, cameBack } from '../lib/chat-removed';
export { LineFates };

function low(v) { return String(v || '').toLowerCase(); }

// ── One small store for the whole page: the list is read once, not per screen, and any part of the Hub can open a conversation.
var box = { who: null, call: null, ready: null, more: false, boss: false, list: null, at: 0, busy: null, again: false, seq: 0, listeners: [], panel: false, want: null, wantN: 0, fill: null, // fill (v55.83-AKM): a new conversation another screen asked for, see openNewMessage
  boxes: [], waiting: 0, showing: null, later: {}, done: {}, held: {}, off: null, front: null, typeIn: null, sideUp: 0, sideWas: 0, bySelf: false, typedAt: 0, liveAt: 0,
  waits: null, waitsMark: '', waitsAt: 0, waitBusy: '', waitWrong: '', // v55.83-ALW: the list of what waits for me (null = not known), its mark, and the line whose Acknowledge is on its way
  asks: [], askLater: {}, askDone: {}, askFront: null, askUp: null, agreeN: 0 }; // v55.83-AKF: the agreements that wait for my answer, and mine that ended (ended) until I saw it; askUp = the one on the screen; agreeN goes up when one was made or answered here
// // front (v55.83-AKC): the conversation whose alert was tapped // v55.83-AJF: the message boxes; showing = the conversation on the screen now, typeIn = the one opened from a box: its text box gets the keyboard; sideUp = the newest message the side was opened for; typedAt, liveAt = the last key anywhere, the last thing done in a conversation
function tell() { box.listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { /* a screen that is gone */ } }); }
// Read my conversations. force = read now; otherwise an answer younger than four seconds is used again. Never throws.
export function loadMyChats(force) {
  var c = box.call;
  if (!c) { return Promise.resolve(null); }
  // one read at a time. A forced read that finds one on its way is not dropped: it runs right after it (what it wants to see may
  // have been saved after that one started).
  if (box.busy) { if (force) { box.again = true; } return box.busy; }
  if (!force && box.list && Date.now() - box.at < 4000) { return Promise.resolve(box.list); }
  var mine = ++box.seq;
  // waits (v55.83-ALW) = the mark of the list I have: the Hub looks it up again only when something changed. After anything I did (force; until it has answered), and every 5 minutes, it does so anyway
  if (force) { box.waitsMark = ''; }
  var ask = { action: 'list', asks: true, urgent: true, waits: box.waits && Date.now() - box.waitsAt < WAITS_KEEP_MS ? box.waitsMark : '' }; if (box.panel) { ask.fates = true; }
  box.busy = Promise.resolve().then(function () { return c(ask); }).then(function (j) {
    if (box.call !== c || box.seq !== mine) { return null; } // somebody else is signed in now: this answer is not theirs
    if (j && j.ok && j.ready === false) { box.ready = false; box.list = []; box.at = Date.now(); tell(); return box.list; }
    if (j && j.ok && Array.isArray(j.list) && j.waits && Array.isArray(j.waits.rows)) { box.waits = j.waits.rows; box.waitsMark = String(j.waits.mark || ''); box.waitsAt = Date.now(); }
    if (j && j.ok && Array.isArray(j.list)) { takeUrgent(j.urgent); box.ready = true; box.more = j.more === true; box.boss = j.boss === true; box.list = j.list; if (Array.isArray(j.boxes)) { box.boxes = j.boxes; box.waiting = Number(j.waiting) || 0; if (box.off && box.off.upTo === null) { box.off.upTo = topBox(j.boxes); } } if (Array.isArray(j.asks)) { box.asks = keepShown(j.asks); } box.at = Date.now(); tell(); }
    return box.list;
  }).catch(function () { return box.call === c && box.seq === mine ? box.list : null; }).then(function (v) {
    if (box.seq !== mine) { return v; }
    box.busy = null;
    if (box.again) { box.again = false; return loadMyChats(true); }
    return v;
  });
  return box.busy;
}
// v55.83-ALW — what still waits for me: the list, or null when it is not known (yet). The same one in Messages, on Home and on the tab.
var WAITS_KEEP_MS = 5 * 60 * 1000;
export function waitingRows() { return box.ready ? stillWaits(box.waits, box.askDone) : null; }
export function openWaiting(r) { box.waitWrong = ''; if (r.kind === 'agreement') { openAskHere(r.id, r.chat); } else { openChatHere(r.chat); } }
// Acknowledge on a line: every message it stands for. The line leaves when the Hub has read the list again. One at a time.
export function ackWaiting(r) {
  var c = box.call; if (!c || box.waitBusy) { return; }
  box.waitBusy = r.id; box.waitWrong = ''; box.liveAt = Date.now(); tell();
  var end = function (wrong) { if (box.call === c) { box.waitBusy = ''; box.waitWrong = wrong; tell(); } };
  Promise.resolve().then(function () { return c({ action: 'ack', id: r.chat, lines: r.ack }); }).then(function (j) {
    if (!j || !j.ok) { end((j && j.error) || 'This could not be saved. Press Acknowledge again.'); return null; }
    r.ack.forEach(function (n) { box.done[n] = true; }); // their boxes close too
    return loadMyChats(true).then(function () { end(''); });
  }).catch(function () { end('This could not be saved. Check the internet connection and press Acknowledge again.'); });
}
// Are conversations switched on? Only when the Hub itself said so.
export function chatsAreReady() { return box.ready === true; }
// Open the Messages panel on its list.
export function openChatsPanel() { box.bySelf = false; box.panel = true; box.want = null; box.wantN++; tell(); }
// v55.83-AKM (Max 26 Dec 2026: "I should have option to open a message, with title of this shipment as subject that I can update") — open
// Messages on a NEW conversation that already has its subject and its words. slot = what it is about ('order:1724'): it is kept apart
// from the new conversation the person may already be writing, and from the one about another order.
export function openNewMessage(f) {
  var text = cleanLine(f && f.text); var tail = cleanLine(f && f.tail); if (!text && !tail) { return false; } // tail, first, word (v55.83-ALY): about an entry of the calendar, see meeting-message.js
  box.fill = { slot: String(f.slot || 'other'), subject: cleanSubject(f.subject), text: text, tail: tail, first: f.first || [], word: f.word || '' };
  box.bySelf = false; box.panel = true; box.want = null; box.wantN++; tell(); return true;
}
// Open the Messages panel on one conversation (an alert about it was opened, or its line in the list was pressed).
export function openChatHere(id, line) { // line = the message it opens at (from a ticket that was made of it); without one, at the newest
  var v = String(id || '').toLowerCase();
  if (!isChatId(v)) { return; }
  box.atLine = Number(line) > 0 ? { id: v, line: Number(line), looks: 0 } : null;
  box.bySelf = false; box.panel = true; box.want = v; box.wantN++; nowOpen('messages', v); tell();
}
// v55.83-AKC — a phone alert about a message was tapped (Max 25 Dec 2026: "I should first be able to see the box alert ... and then I should
// go on to see it"): the box with that message comes in front of all others, also when it was put off. Answers false when there is no such
// box (the message was read or answered already, or that conversation is on the screen): then the conversation itself is opened, as before.
export function showMessageBox(id) {
  var v = String(id || '').toLowerCase(); var until = Date.now() + 6000;
  if (!isChatId(v)) { return Promise.resolve(false); }
  var pause = function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); };
  var ready = function () { return box.call || Date.now() >= until ? Promise.resolve() : pause(200).then(ready); }; // the page may still be starting
  return ready().then(function () { return Promise.race([loadMyChats(true), pause(Math.max(0, until - Date.now()))]); }).then(function () {
    if (showUrgent(v)) { return true; } // v55.83-AMG
    var asked = box.asks.filter(function (a) { return a && a.chat === v && box.askDone[a.id] !== true; }).sort(function (a, b) { return (a.ended ? 1 : 0) - (b.ended ? 1 : 0); })[0]; // v55.83-AKF: it asks for an agreement
    if (asked) { askNow(asked); return true; }
    var mine = box.boxes.filter(function (b) { return b && b.chat === v && box.done[b.id] !== true; });
    if (!mine.length || box.showing === v) { return false; }
    mine.forEach(function (b) { delete box.later[b.id]; }); delete box.held[v]; box.off = null; box.front = v; tell();
    return true;
  }).catch(function () { return false; });
}
// is the box of the message that was tapped still waiting for an answer? Then no other alert lies over it (PhoneAlertsPopup)
export function tappedMessageWaits() {
  var t = Date.now(); // v55.83-AKF: the agreement that was tapped, from the facts (its box may not be drawn yet)
  if (box.ready && box.askFront && !(box.off && t < Number(box.off.until)) && box.asks.some(function (a) { return a && a.id === box.askFront && box.askDone[a.id] !== true && !(Number(box.askLater[a.id]) > t); })) { return true; }
  if (!box.front || !box.ready) { return false; }
  return boxesToShow(box.boxes, { nowMs: Date.now(), later: box.later, done: box.done, held: box.held, off: box.off, showing: box.showing }).some(function (b) { return b.chat === box.front; });
}
export function closeChatsPanel() { box.panel = false; box.want = null; tell(); }
// The Hub sends at most the 20 oldest that wait: the one that shows stays, also when it is not among them (the person may be typing in it).
function keepShown(list) {
  var up = box.asks.filter(function (a) { return a && a.id === box.askUp; })[0];
  return up && list.filter(function (a) { return a && !a.ended; }).length >= 20 && !list.some(function (a) { return a && a.id === up.id; }) ? list.concat([up]) : list;
}
// v55.83-AKF — the agreement whose box shows now, or null: the one that shows stays until it is answered; the oldest first. None while the
// person types, while it is put off, or when an alert just took them to a record.
export function askInFront(nowMs) {
  if (!box.ready || !box.asks.length || (box.off && nowMs < Number(box.off.until))) { box.askUp = null; return null; }
  // v55.83-ALP: while the person is in something they opened, only the one they ask for is there. One that came by itself, and lay under the
  // box they opened something from, waits like all others.
  var held = somethingOpen(nowMs, 'agreement') || isQuiet(); // v55.83-AMQ: while the one list is there, and when it stands on it already, it does not come by itself
  var due = asksDue(nowMs).filter(function (a) { return a.id === box.askFront || !(held || onTheList(a.ended ? a.endedAt : a.at)); });
  var a = due.filter(function (x) { return x.id === box.askUp; })[0] || due.filter(function (x) { return x.id === box.askFront; })[0] || due[0] || null;
  if (a && !box.askUp && box.askFront !== a.id && nowMs - box.typedAt < CHAT_BOX_TYPING_MS) { return null; }
  box.askUp = a ? a.id : null;
  return a;
}
function asksDue(nowMs) { return box.asks.filter(function (a) { return a && box.askDone[a.id] !== true && !(Number(box.askLater[a.id]) > nowMs); }); }
// when a box that waits may come (it was put off, or the person was typing), or 0
function askNextAt(nowMs) {
  var at = box.asks.filter(function (a) { return a && box.askDone[a.id] !== true; }).map(function (a) { return Math.max(Number(box.askLater[a.id]) || 0, box.typedAt + CHAT_BOX_TYPING_MS, box.off ? Number(box.off.until) || 0 : 0); }).filter(function (t) { return t > nowMs; });
  return at.length ? Math.min.apply(null, at) : 0;
}
// the person wants to answer this one now: its box comes to the front, also when it was put off
function askNow(a) {
  if (!box.asks.some(function (x) { return x.id === a.id; })) { box.asks = [a].concat(box.asks); }
  delete box.askLater[a.id]; delete box.askDone[a.id]; box.off = null; box.askUp = null; box.askFront = a.id; nowOpen('agreement', a.id); tell();
}
// v55.83-ALI — OPEN beside an agreement on the morning list: its box comes to the front, with the answer buttons; when it does not wait for me
// any more, its conversation opens.
export function openAskHere(id, chat) {
  var v = String(id || '').toLowerCase();
  nowOpen('agreement', v); // v55.83-ALP: it is on its way: no other box in between
  return loadMyChats(true).catch(function () { return null; }).then(function () {
    var a = box.asks.filter(function (x) { return x && (!x.ended || isQuiet()) && String(x.id).toLowerCase() === v; })[0];
    if (a && a.ended && box.call) { Promise.resolve(box.call({ action: 'agree_seen', id: a.id })).catch(function () { /* its OK says it again */ }); } // v55.83-ALX: how mine ended stands in the one list until I opened it: its own box says it
    if (a) { askNow(a); } else { openChatHere(chat); nowOpen('agreement', null); }
  });
}
// Reply to a team message from its pop-up: the Hub starts (or finds) the conversation with its sender. Answers { ok, error, id }.
export function replyToTeamMessage(messageId, text, key) {
  var c = box.call;
  if (!c) { return Promise.resolve({ ok: false, error: 'You are not signed in.' }); }
  return Promise.resolve().then(function () { return c({ action: 'reply', message: messageId, text: text, key: key }); }).then(function (j) {
    if (j && j.ok) { loadMyChats(true); return { ok: true, id: j.id }; }
    return { ok: false, error: (j && j.error) || 'Your reply could not be sent. Try again.', refused: !!(j && j.why) };
  }).catch(function () { return { ok: false, error: 'Your reply could not be sent. Check the internet connection and try again.' }; });
}
// for the tests, and when the person signs out: start again with nothing known
export function forgetChats() { forgetOpen(); forgetUrgent(); box.waits = null; box.waitsMark = ''; box.waitsAt = 0; box.waitBusy = ''; box.waitWrong = ''; box.bySelf = false; box.sideWas = 0; box.asks = []; box.askLater = {}; box.askDone = {}; box.askFront = null; box.askUp = null; box.call = null; box.ready = null; box.more = false; box.list = null; box.at = 0; box.busy = null; box.again = false; box.seq++; box.panel = false; box.want = null; box.wantN = 0; box.fill = null; box.boxes = []; box.waiting = 0; box.showing = null; box.later = {}; box.done = {}; box.held = {}; box.off = null; box.front = null; box.typeIn = null; box.sideUp = 0; box.liveAt = 0; tell(); }
// v55.83-AJF — put every message box off for 30 minutes. (Until v55.83-ALP this was done when an alert opened a record. Now they wait until the
// person is finished there: lib/now-open.js. No screen calls it any more, only the tests.)
// (The Hub has just opened and the messages are not here yet: the ones of its first answer count, see loadMyChats.)
export function putMessageBoxesOff() { box.off = { upTo: box.list === null ? null : topBox(box.boxes), until: Date.now() + CHAT_BOX_LATER_MS }; tell(); }
function topBox(list) { return Math.max.apply(null, [0].concat((list || []).map(function (b) { return Number(b && b.id) || 0; }))); }
// Is it time to ask the Hub for my conversations? While the Hub says conversations are switched off it is asked only every ten
// minutes (a build that is live before its tables must cost next to nothing).
export function chatsListDue(nowMs) { return !(box.ready === false && Number(nowMs) - box.at < CHAT_OFF_RECHECK_MS); }
// A screen that shows something from the store draws again when the store changes.
export function useChats() {
  var [, setTick] = useState(0);
  useEffect(function () {
    var fn = function () { setTick(function (k) { return k + 1; }); };
    box.listeners.push(fn);
    return function () { box.listeners = box.listeners.filter(function (x) { return x !== fn; }); };
  }, []);
  return { ready: box.ready === true, more: box.ready === true && box.more, boss: box.ready === true && box.boss, list: box.list || [], panel: box.panel, want: box.want, wantN: box.wantN, waiting: box.waiting, at: box.at, waits: waitingRows(), waitBusy: box.waitBusy, waitWrong: box.waitWrong };
}

// an iPhone or iPad (an iPad says it is a Mac, but it is touched)
export function isApple(nav) { try { return !!nav && (/iPhone|iPad|iPod/.test(String(nav.userAgent || '')) || (/Macintosh/.test(String(nav.userAgent || '')) && Number(nav.maxTouchPoints) > 1)); } catch (e) { return false; } }

// The Hub on an iPhone Home Screen is drawn under the clock. Room at the top of the panel, so that CLOSE can be pressed there: only
// when the Hub runs as that app and fills the whole screen. Everywhere else what the phone itself asks for (usually nothing).
export function topRoom(nav, win) {
  var full = false;
  try { full = !!nav && nav.standalone === true && !!win && !!win.screen && win.innerHeight >= win.screen.height - 1; } catch (e) { full = false; }
  return full ? 'max(env(safe-area-inset-top, 0px), 54px)' : 'env(safe-area-inset-top, 0px)';
}

// what is new blinks, about once a second; a person whose device asks for less movement sees it steady
// v55.83-AKL: an iPhone enlarges the whole page, and pushes it to the side, when the letters of a box that is tapped are smaller than 16px
// (globals.css makes every box of the Hub smaller than that). So on a phone the boxes of Messages have letters of 16px.
var PHONE_BOXES = '@media (max-width:640px),(pointer:coarse){[data-hub-chats="host"] input,[data-hub-chats="host"] textarea,[data-hub-chats="host"] select{font-size:16px !important}}';
var BLINK = '@keyframes hub-chats-blink{0%,55%{background:#ff7a70}56%,100%{background:#f5b800}}@keyframes hub-chats-row{0%,55%{background:#7a1414}56%,100%{background:#0b0f14}}@keyframes hub-chats-tab{0%,55%{background:#ff5d5d}56%,100%{background:#f5b800}}'
  + '[data-hub-blink="block"]{animation:hub-chats-blink 1.1s step-end infinite}[data-hub-blink="row"]{animation:hub-chats-row 1.1s step-end infinite}[data-hub-blink="tab"]{animation:hub-chats-tab 1.1s step-end infinite}'
  + '@media (prefers-reduced-motion: reduce){[data-hub-blink]{animation:none}}';

// The tab on the right edge of every screen. count = conversations with something new; notSent = a message of mine did not go out.
// v55.83-ALD (Max 27 Dec 2026: "much bigger on the side ... it should be blinking"): solid gold, big on a computer (sizes: lib/side-tabs.js).
// waits = conversations where something waits for me: the WHOLE tab blinks red and gold until I open, acknowledge or answer it.
export function ChatsTab({ count, notSent, onClick, waits }) {
  var w = Number(waits) || 0; var n = w || Number(count) || 0;
  return (
    <button type="button" data-hub-chats="tab" data-hub-blink={w ? 'tab' : undefined} onClick={onClick} aria-label={'Messages' + (w ? ', ' + w + ' waiting for you' : n ? ', ' + n + ' new' : '') + (notSent ? ', a message was not sent' : '')} title={notSent ? 'A message was not sent: press here' : w ? w + ' waiting for you: press here' : 'Messages'}
      style={{ position: 'fixed', right: 0, zIndex: 45, boxSizing: 'border-box', background: w ? C.red : C.gold, color: '#000000', border: 0, borderRadius: 0, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', fontFamily: SANS }}>
      <svg data-hub-chats="tab-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#000000" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round"><path d="M3 4h18v13H10l-5 4v-4H3z" /><path d="M7.5 9h9M7.5 12.5h6" /></svg>
      {notSent ? <span data-hub-chats="tab-not-sent" style={{ background: C.amber, color: '#000000', fontWeight: 800, lineHeight: 1, textAlign: 'center', boxSizing: 'border-box', border: '2px solid #000000' }}>!</span> : null}
      {n > 0 ? <span data-hub-chats="tab-new" style={{ background: '#000000', color: C.text, fontWeight: 800, lineHeight: 1, textAlign: 'center', boxSizing: 'border-box' }}>{n > 99 ? '99+' : n}<small data-hub-chats="tab-what" style={{ fontWeight: 700, letterSpacing: '.06em', color: w ? '#ff8d8d' : C.gold }}>{w ? 'WAITING' : 'NEW'}</small></span> : null}
      <span data-hub-chats="tab-word" style={{ writingMode: 'vertical-rl', fontWeight: 800, lineHeight: 1 }}>MESSAGES</span>
    </button>
  );
}

// a small line in a conversation: who did what (never counted as new)
export function systemWords(l) {
  if (l.kind === 'closed') { return 'closed the conversation'; }
  if (l.kind === 'reopened') { return 'opened the conversation again'; }
  if (l.kind === 'subject') { return 'set the subject: ' + String(l.body || ''); }
  if (l.kind === 'agreed') { return 'agreed. ' + lineName(l.body); }
  if (l.kind === 'not_agreed') { return 'did not agree. ' + lineName(l.body); }
  return ticketWords(l.kind, l.body) || eventWords(l.kind) || 'changed something here';
}
// the whole small line: who and what. v55.83-AKL: an agreement that was removed leaves only this note
export function systemLine(l, who) { return l.kind === REMOVED ? REMOVED_WORDS.en : l.kind === 'withdrawn' ? removedLine(l.body, who) : who + ' ' + systemWords(l); }
// v55.83-AMD: the same words in a quote, where the name stands above them already
function noteIn(who) { return function (q) { return q.kind === 'withdrawn' ? removedLine(q.text, who) : systemWords({ kind: q.kind, body: q.text }); }; }

// One line of the list. v55.83-AKF (Max 25 Dec 2026: "subject line should always show in the messages main portal so we can quickly see
// what each conversation represents"): the subject is always the first line, the people under it. Without one it says so, with + Add
// subject beside it. onName is only there once subjects are switched on; before that the people are the first line, as they were.
function ListRow({ row, me, nameOf, fmtWhen, onOpen, onName }) {
  var who = chatTitle(row, me, nameOf);
  var last = row.last;
  var by = last && last.person_id ? (last.person_id === me ? 'You' : (nameOf(last.person_id) || 'Someone')) : '';
  var preview = !last ? 'No message in it' : last.kind === 'closed' ? by + ' closed it' : last.kind === 'reopened' ? by + ' opened it again' : (row.people.length > 2 || last.person_id === me ? by + ': ' : '') + last.text;
  var when = '';
  var fate = rowFateWords(row.fate); // v55.83-AJF: No answer, Acknowledged, Opened, Replied
  try { when = fmtWhen && (row.open ? row.last_line_at : row.closed_at) ? fmtWhen(row.open ? row.last_line_at : row.closed_at) : ''; } catch (e) { when = ''; }
  var top = onName || row.subject; // subjects are on
  var people = who + (row.people.length > 2 ? ' (group)' : '') + (row.about ? ' · reply to a message' : '');
  var cutLine = { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
  return (
    <div data-hub-chats="row-line" style={{ display: 'flex', alignItems: 'stretch', background: C.panel, borderTop: '1px solid ' + C.line }}>
      <button type="button" data-hub-chats="row" data-chat-id={row.id} data-hub-blink={row.news ? 'row' : undefined} onClick={function () { onOpen(row.id); }}
        style={{ display: 'flex', flex: '1 1 auto', minWidth: 0, textAlign: 'left', gap: 10, alignItems: 'center', justifyContent: 'space-between', background: row.news ? C.news : 'transparent', color: C.text, border: 0, borderRadius: 0, padding: '10px 14px', cursor: 'pointer', fontFamily: SANS }}>
        <span style={{ minWidth: 0, flex: '1 1 auto' }}>
          <span dir="auto" data-hub-chats={top ? 'row-subject' : 'row-who'} style={Object.assign({}, cutLine, { font: (top ? '700 15px/1.3 ' : '700 14px/1.3 ') + SANS, color: top && !row.subject ? C.sub : C.text })}>{top ? row.subject || 'No subject' : people}</span>
          {top ? <span dir="auto" data-hub-chats="row-people" style={Object.assign({}, cutLine, { font: '600 13px/1.4 ' + SANS, color: C.sub, marginTop: 1 })}>{people}</span> : null}
          <span dir="auto" style={Object.assign({}, cutLine, { font: '400 12.5px/1.4 ' + SANS, color: C.sub, marginTop: 2 })}>{preview}{when ? ' · ' + when : ''}</span>
          {row.problem && row.resp && row.resp.length ? <span dir="auto" data-hub-chats="row-resp" style={{ display: 'block', font: '600 12.5px/1.4 ' + SANS, color: C.body, marginTop: 2, overflowWrap: 'anywhere' }}>{responsibleWords(row.resp, me, nameOf)}</span> : null}
        </span>
        {row.problem ? <Block color={C.red} mark="row-problem">Problem</Block> : row.solved ? <Block color={row.solved === 'confirm' ? C.amber : C.green} mark="row-solved">{row.solved === 'confirm' ? 'Confirm' : 'Solved'}</Block> : null}
        {row.fresh > 0 ? <Block color={C.red} mark="row-new" blink={!!row.news}>{row.fresh > 99 ? '99+' : row.fresh} new</Block> : row.open && fate ? <Block color={TONE[fate.tone]} mark="row-fate">{fate.label}</Block> : row.open ? <Block color={C.green} mark="row-open">Open</Block> : <Block color={top ? C.mute : C.line2} mark="row-closed">Closed</Block>}
      </button>
      {onName && !row.subject ? <span style={{ flex: '0 0 auto', paddingRight: 14, display: 'flex', alignItems: 'center' }}><MiniBtn mark="row-add-subject" gold onClick={function () { onName(row.id); }}>+ Add subject</MiniBtn></span> : null}
    </div>
  );
}

// The list: Open on top, Closed below.
// v55.83-AKF: onName(id) = give that conversation a subject; naming = the one whose subject is being typed, nameBox = the box for it.
// v55.83-ALW: waits = what still waits for me, on top (null = not known yet: the list as it was); a conversation that stands there does not stand below as well.
// v55.83-AMF: onRemoved = what was deleted, only for a super admin
export function ChatListView({ rows, me, nameOf, fmtWhen, known, onOpen, onNew, onName, naming, nameBox, onAll, onRemoved, waits, waitBusy, waitWrong, onWaitOpen, onWaitAck }) {
  var line = function (r) { return <React.Fragment key={r.id}><ListRow row={r} me={me} nameOf={nameOf} fmtWhen={fmtWhen} onOpen={onOpen} onName={onName} />{naming === r.id ? nameBox : null}</React.Fragment>; };
  var top = {}; (waits || []).forEach(function (w) { if (w.kind === 'chat') { top[low(w.chat)] = true; } });
  var by = {}; (rows || []).forEach(function (r) { by[low(r.id)] = r; });
  var says = function (id) { var l = by[id] && by[id].last; return !l || l.kind !== 'text' || !l.person_id || l.person_id === me ? '' : (by[id].people.length > 2 ? (nameOf(l.person_id) || 'Someone') + ': ' : '') + l.text; };
  var open = (rows || []).filter(function (r) { return r.open && !top[low(r.id)]; });
  var closed = (rows || []).filter(function (r) { return !r.open && !top[low(r.id)]; });
  var head = function (label, n) { return <div style={Object.assign({}, LBL, { background: '#000000', color: C.gold, padding: '7px 14px', borderTop: '1px solid ' + C.line })}>{label} · {n}</div>; };
  return (
    <div data-hub-chats="list" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      <div style={{ padding: '12px 14px', display: onAll ? 'flex' : undefined, gap: 8, flexWrap: 'wrap' }}>
        <Btn mark="new" gold onClick={onNew} ar="محادثة جديدة" flex="1 1 auto">+ New conversation</Btn>
        {onAll ? <Btn mark="all-people" onClick={onAll} ar="رسائل الفريق" flex="1 1 auto">Team conversations</Btn> : null}
      </div>
      <div style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto' }}>
        {waits ? <WaitingMessages blink rows={waits} busy={waitBusy} wrong={waitWrong} onOpen={onWaitOpen} onAck={onWaitAck} sayOf={says} markOf={function (id) { var b = by[id]; return !b ? '' : b.problem ? 'Problem' : b.solved ? (b.solved === 'confirm' ? 'Confirm' : 'Solved') : ''; }} quiet={known} /> : null}
        {head(waits && waits.length ? 'Other open conversations' : 'Open', open.length)}
        {open.length ? open.map(line)
          : <div data-hub-chats="none-open" style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, padding: '12px 14px', borderTop: '1px solid ' + C.line }}>{!known ? 'Reading your conversations…' : waits && waits.length ? 'No other open conversation.' : 'No open conversation. Press + New conversation to write to somebody.'}</div>}
        {head('Closed', closed.length)}
        {closed.length ? closed.map(line)
          : <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, padding: '12px 14px', borderTop: '1px solid ' + C.line }}>Nothing closed yet.</div>}
        <div style={{ font: '400 11.5px/1.5 ' + SANS, color: C.mute, padding: '12px 14px', borderTop: '1px solid ' + C.line }}>A closed conversation can be read at any time, and writing in it opens it again.</div>
        {onRemoved ? <div style={{ padding: '0 14px 16px' }}><MiniBtn mark="removed-list" onClick={onRemoved}>Removed <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR }}>المحذوفات</span></MiniBtn></div> : null}
      </div>
    </div>
  );
}

// v55.83-AKM — the words of a line; a link to an order of the Hub is a button that opens it (onOrder), never the long address.
export function LineWords({ text, onOrder, onBill, onAgreement, onMeeting, onInvoice }) {
  return linkParts(text).map(function (x, i) {
    var what = x.agreement ? 'agreement' : x.bill ? 'bill' : x.order ? 'order' : x.invoice ? 'invoice' : x.meeting ? 'meeting' : ''; var id = x[what]; var go = { agreement: onAgreement, bill: onBill, order: onOrder, invoice: onInvoice, meeting: onMeeting }[what]; // ALY: an entry of the calendar
    // v55.83-AKR: a bill too; AKS: an agreement
    if (!what) { return <React.Fragment key={i}>{x.text}</React.Fragment>; }
    // Max 30 Dec 2026: an invoice. Whoever may not open invoices reads that in words, and no door that does nothing
    if (what === 'invoice' && !go) { return <span key={i} data-hub-chats="no-invoice" style={{ display: 'inline-block', color: C.sub, border: '1px solid ' + C.line, padding: '6px 10px', margin: '4px 0', font: '600 12.5px ' + SANS }}>An invoice is linked here. You do not have access to invoices.</span>; }
    return <a key={i} data-hub-chats={'open-' + what} href={what === 'agreement' && !go ? undefined : '/?' + (what === 'meeting' ? 'meet' : what === 'invoice' ? 'inv' : what) + '=' + id} onClick={go ? function (e) { e.preventDefault(); go(id); } : undefined}
      style={{ display: 'inline-block', background: '#000000', color: C.gold, border: '1px solid ' + C.gold, borderRadius: 2, padding: '8px 12px', margin: '4px 0', font: '700 13px ' + SANS, textDecoration: 'none' }}>{'Open the ' + (x.word || what) + ' ↗'}</a>;
  });
}

// New conversation: tick the people, write the first line.
// v55.83-AKF: onSubject = the subject is typed too, and no conversation starts without one.
// v55.83-AKK: files = what goes with the first message; canFiles = false while one is still on its way or did not go up.
export function ChatNewView({ people, picked, text, subject, busy, error, onToggle, onText, onSubject, onStart, onBack, files, canFiles, onAddFiles, onRemoveFile, onAgainFile, problem, onProblem, mayMark, owner, with_, urgentTick }) {
  // v55.83-ALY: with_ = { tail, first, word }: the message is about an entry of the calendar. Its people stand on top; what it is about goes along by itself
  var tail = (with_ && with_.tail) || ''; var word = (with_ && with_.word) || 'meeting'; var onIt = (with_ && with_.first) || []; var isOn = function (p) { return onIt.indexOf(String(p.id).toLowerCase()) !== -1; };
  var list = onIt.length ? (people || []).filter(isOn).concat((people || []).filter(function (p) { return !isOn(p); })) : people; var theirs = (list || []).filter(isOn); var left = theirs.filter(function (p) { return !(picked || {})[p.id]; });
  var ticked = Object.keys(picked || {}).filter(function (k) { return picked[k]; }); var n = ticked.length;
  // v55.83-AKO: "This is about a problem" is for the owner, and for a manager once somebody of that manager is ticked (mayMark). It is not shown to others
  var about = onProblem ? ticked.filter(function (id) { return !mayMark || mayMark(id); }) : []; var asksProblem = !!onProblem && (!!owner || about.length > 0);
  // v55.83-ANB: what is still missing before Start works, said beside Start: the place itself may be out of sight
  var miss = busy ? '' : n === 0 ? 'who' : onSubject && !cleanSubject(subject) ? 'subject' : !cleanLine(text) && !tail && !(files || []).length ? 'text' : asksProblem && problem.on && !whoIsResponsible(about, problem.who).length ? 'problem' : '';
  var can = n > 0 && (!!cleanLine(text) || !!tail || (files || []).length > 0) && canFiles !== false && (!onSubject || !!cleanSubject(subject)) && !busy && (!asksProblem || !problem.on || whoIsResponsible(about, problem.who).length > 0); // a problem has somebody who is responsible
  return (
    <div data-hub-chats="new-view" style={{ position: 'relative', overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      <ChatPeople names={(list || []).filter(function (p) { return (picked || {})[p.id]; }).map(function (p) { return p.name; })}
        extra={theirs.length > 1 && left.length ? <MiniBtn mark="tick-all" onClick={function () { left.forEach(function (p) { onToggle(p.id); }); }}>Tick everybody on the {word} ({theirs.length})</MiniBtn> : null}>
        {(list || []).length ? list.map(function (p) {
          var on = !!(picked || {})[p.id];
          return (
            <label key={p.id} data-hub-chats="pick" style={{ display: 'flex', alignItems: 'center', gap: 14, minHeight: 52, boxSizing: 'border-box', padding: '8px 14px', borderBottom: '1px solid ' + C.line, cursor: 'pointer', background: on ? C.mine : C.panel }}>
              <input type="checkbox" checked={on} onChange={function () { onToggle(p.id); }} style={{ width: 22, height: 22, flex: '0 0 auto', accentColor: C.gold }} />
              <span dir="auto" style={{ font: (on ? '700' : '500') + ' 16px ' + SANS, color: C.text }}>{p.name}</span>
              {isOn(p) ? <span data-hub-chats="on-it" style={{ font: '600 12.5px ' + SANS, color: C.gold, marginLeft: 'auto', whiteSpace: 'nowrap' }}>on the {word}</span> : null}
            </label>
          );
        }) : <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, padding: '12px 14px' }}>No other active person was found.</div>}
      </ChatPeople>
      {/* v55.83-ANB: the form scrolls as a whole; who it is for stays on top and Start stays at the bottom, however long the message is */}
      <div data-hub-chats="new-form" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '12px 14px 14px' }}>
        {onSubject ? (
          <div style={{ marginBottom: 10 }}>
            <Label ar="الموضوع" note="shows in the phone alert">Subject</Label>
            <input data-hub-chats="new-subject" type="text" dir="auto" aria-label="Subject" value={subject || ''} maxLength={CHAT_SUBJECT_MAX} placeholder="What is it about?" onChange={function (e) { onSubject(e.target.value); }} style={Object.assign({}, FIELD, { fontWeight: 700 })} />
          </div>
        ) : null}
        {onSubject ? <Label ar="الرسالة">Message</Label> : null}
        <textarea data-hub-chats="new-text" dir="auto" value={text} maxLength={CHAT_LINE_MAX - (tail ? tail.length + 2 : 0)} rows={Math.max(3, Math.min(9, String(text || '').split('\n').length))} placeholder={tail ? 'Type your message about this ' + word + '…' : 'Type the first message…'} onChange={function (e) { onText(e.target.value); }}
          onPaste={onAddFiles ? function (e) { var got = pastedFiles(e); if (got) { onAddFiles(got); } } : undefined}
          style={{ width: '100%', boxSizing: 'border-box', background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '8px 10px', font: '400 14px/1.45 ' + SANS, resize: 'vertical' }} />
        {tail ? <div data-hub-chats="goes-along" style={{ marginTop: 6, borderLeft: '3px solid ' + C.gold, background: '#000000', padding: '7px 10px' }}>
          <div style={{ font: '700 12.5px/1.4 ' + SANS, color: C.gold }}>This goes with your message <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>بيتبعت مع رسالتك</span></div>
          {linkParts(tail).map(function (x, i) { return x.text ? <div key={i} dir="auto" style={{ font: '400 13.5px/1.45 ' + SANS, color: C.text, whiteSpace: 'pre-line', overflowWrap: 'anywhere', maxHeight: 84, overflowY: 'auto' }}>{x.text.trim()}</div> : <div key={i} style={{ font: '400 13px/1.45 ' + SANS, color: C.sub }}>and a button that opens the {x.word}</div>; })}</div> : null}
        {onAddFiles ? <div style={{ marginTop: 8 }}><FileTray files={files} onRemove={onRemoveFile} onAgain={onAgainFile} /><AddFiles onAdd={onAddFiles} disabled={busy} /></div> : null}
        {asksProblem ? <ProblemChoice check={issuesIn(text)} on={problem.on} who={problem.who} manager={!owner} people={(people || []).filter(function (x) { return about.indexOf(x.id) !== -1; })} onChange={onProblem} /> : null}
        {urgentTick || null}
      </div>
      <div style={{ flex: '0 0 auto', padding: '10px 14px 14px', borderTop: '1px solid ' + C.line }}>
        {error ? <div data-hub-chats="error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13px/1.4 ' + SANS, padding: '8px 10px', borderRadius: 2, marginBottom: 8 }}>{error}</div> : null}
        {miss === 'problem' ? <button type="button" data-hub-chats="still-problem" onClick={function (e) { var v = e.currentTarget.closest('[data-hub-chats="new-view"]'); var b = v && v.querySelector('[data-hub-chats="problem-choice"]'); if (b) { b.scrollIntoView({ block: 'end' }); } }}
          style={{ display: 'block', width: '100%', textAlign: 'left', background: 'transparent', color: C.amber, border: 0, padding: 0, minHeight: 36, font: '700 13.5px/1.4 ' + SANS, textDecoration: 'underline', cursor: 'pointer', marginBottom: 4 }}>Tick who is responsible for the problem: show me ↓ <span dir="rtl" lang="ar" style={{ fontFamily: AR, display: 'inline-block' }}>حدد مين المسؤول.</span></button>
          : miss ? <div data-hub-chats={'still-' + miss} style={{ font: '600 13px/1.4 ' + SANS, color: C.amber, marginBottom: 8 }}>{miss === 'who' ? 'First press “Choose people”.' : miss === 'subject' ? 'Type a subject.' : 'Type a message.'} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>{miss === 'who' ? 'اختار الأشخاص الأول.' : miss === 'subject' ? 'اكتب الموضوع.' : 'اكتب الرسالة.'}</span></div> : null}
        <div style={{ display: 'flex', gap: 8 }}>
          <Btn mark="start" gold disabled={!can} onClick={onStart} ar="ابدأ" flex="1 1 auto">{busy ? 'Sending…' : n > 1 ? 'Start with ' + n + ' people' : 'Start'}</Btn>
          <Btn mark="back" onClick={onBack} ar="رجوع">Back</Btn>
        </div>
      </div>
    </div>
  );
}

// v55.83-AJF — the stack of boxes, one per message that waits. front = the one in front; behind = the ones that show behind it, the
// next one first; waiting = how many wait altogether. The drawing alone, so the tests can render it.
export function MessageBoxesView({ front, behind, waiting, me, nameOf, fmtWhen, armed, busy, error, onOpen, onAck, onLater, onFront }) {
  if (!front) { return null; }
  var back = (behind || []).slice(0, CHAT_BOXES_DRAWN - 1).reverse(); // the farthest first
  var n = back.length;
  var DX = 'min(30px, 2.2vw)';
  var ready = !!armed && !busy;
  var whenOf = function (b) { try { return fmtWhen && b.at ? fmtWhen(b.at) : ''; } catch (e) { return ''; } };
  var whoOf = function (b) { return nameOf(b.from) || 'Someone'; };
  var head = function (b, back) { return (<>
    <span dir="auto" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{back && b.subject ? 'From ' : 'Message from '}{whoOf(b)}{b.group ? ' (group)' : ''}{back && b.subject ? <> · <bdi>{b.subject}</bdi></> : null}</span>
    <span style={{ flex: '0 0 auto', letterSpacing: '.04em' }}>{whenOf(b)}</span>
  </>); };
  var bar = Object.assign({}, LBL, { fontSize: 12, letterSpacing: '.08em', padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, minHeight: 40, width: '100%', boxSizing: 'border-box' });
  var backBar = { height: 40, padding: '0 14px', lineHeight: '40px', flexWrap: 'wrap', overflow: 'hidden' }; // v55.83-ALH: on a phone the time makes room for the subject
  var btn = { flex: '1 1 170px', borderRadius: 2, padding: '10px 14px', minHeight: 52, cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.55 };
  var lbl = { display: 'block', font: '700 13.5px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' };
  var ar = { display: 'block', font: '500 12px ' + AR, marginTop: 2 };
  return (
    <Veil mark="boxes-veil">
      <div data-hub-chats="boxes" role="dialog" aria-modal="true" aria-labelledby="chat-box-title" tabIndex={-1}
        style={{ position: 'relative', margin: 'auto', width: '100%', maxWidth: 600, boxSizing: 'border-box', paddingTop: n * 44, paddingLeft: 'calc(' + n + ' * ' + DX + ')', outline: 'none', fontFamily: SANS }}>
        {back.map(function (b, i) {
          return (
            <div key={b.id} data-hub-chats="box-behind" data-line={b.id} style={{ position: 'absolute', top: i * 44, left: 'calc(' + i + ' * ' + DX + ')', right: 'calc(' + (n - i) + ' * ' + DX + ')', bottom: (n - i) * 30, background: C.bg, border: '1px solid ' + C.gold, borderRadius: 2, overflow: 'hidden' }}>
              <button type="button" data-hub-chats="box-to-front" onClick={function () { onFront(b.id); }} aria-label={'Bring the message from ' + whoOf(b) + ' to the front'}
                style={Object.assign({}, bar, backBar, { background: '#2b2203', color: C.gold, border: 0, borderBottom: '1px solid ' + C.gold, cursor: 'pointer', textAlign: 'left' })}>{head(b, true)}</button>
            </div>
          );
        })}
        <div data-hub-chats="box-front" data-line={front.id} style={{ position: 'relative', background: C.bg, border: '1px solid ' + C.gold, borderRadius: 2, boxShadow: '0 24px 80px rgba(0,0,0,0.9)', color: C.text }}>
          <div style={Object.assign({}, bar, { background: C.gold, color: '#000000' })}>{head(front)}</div>
          <div style={{ padding: '16px 16px 14px' }}>
            {front.problem ? <div data-hub-chats="box-problem" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}><Block color={C.red}>Problem</Block><BoxResponsible box={front} me={me} nameOf={nameOf} /></div> : null}
            {front.subject || front.people ? <div data-hub-chats="box-subject" style={{ font: '700 15px/1.4 ' + SANS, color: C.gold, marginBottom: 6, overflowWrap: 'anywhere' }}>{front.subject ? <>SUBJECT: <bdi>{front.subject}</bdi></> : noSubjectWords(whoOf(front), front.people.map(nameOf), front.people.length)}</div> : null}
            {front.quote && !front.quote.failed ? <div data-hub-chats="box-quote" style={{ borderLeft: '4px solid ' + C.gold, padding: '2px 0 2px 10px', marginBottom: 8, font: '400 13px/1.4 ' + SANS, color: C.body }}><span style={{ fontWeight: 700, color: C.sub }}>Reply to{front.quote.gone ? ': ' : ' ' + (low(front.quote.from) === low(me) ? 'your message' : low(front.quote.from) === low(front.from) ? 'their own message' : nameOf(front.quote.from) || 'someone') + ': '}</span><QuoteWords q={front.quote} noteWords={noteIn(nameOf(front.quote.from) || 'Someone')} /></div> : null}
            <div id="chat-box-title" data-hub-chats="box-start" dir="auto" style={{ font: '700 19px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{front.start}</div>
            <div data-hub-chats="box-waiting" style={{ font: '600 12.5px/1.4 ' + SANS, color: C.gold, margin: '8px 0 14px' }}>{waiting > 1 ? waiting + ' messages waiting for you' : '1 message waiting for you'}</div>
            {error ? <div data-hub-chats="box-error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13px/1.4 ' + SANS, padding: '8px 10px', borderRadius: 2, marginBottom: 10 }}>{error}</div> : null}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" data-hub-chats="box-open" disabled={!ready} onClick={onOpen} style={Object.assign({}, btn, { background: C.gold, color: '#000000', border: 0 })}><span style={lbl}>Open and reply</span><span dir="rtl" lang="ar" style={ar}>افتح ورد</span></button>
              <button type="button" data-hub-chats="box-ack" disabled={!ready} onClick={onAck} style={Object.assign({}, btn, { background: '#000000', color: C.text, border: '1px solid ' + C.sub })}><span style={lbl}>{busy ? 'Saving…' : 'Acknowledge'}</span><span dir="rtl" lang="ar" style={ar}>تأكيد الاستلام</span></button>
            </div>
            <button type="button" data-hub-chats="box-later" disabled={!ready} onClick={onLater} style={{ background: 'transparent', color: C.sub, border: 0, padding: '10px 0 4px', minHeight: 40, font: '600 13px ' + SANS, textDecoration: 'underline', cursor: ready ? 'pointer' : 'default' }}>Remind me in 30 minutes <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>ذكّرني لاحقاً</span></button>
            <div style={{ font: '400 12px/1.45 ' + SANS, color: C.mute, marginTop: 2 }}>Acknowledge tells {whoOf(front)} you got it. The message stays new in your Messages until you open it.</div>
          </div>
        </div>
      </div>
    </Veil>
  );
}
// The stack itself, fed from the store. The one in front stays in front until it is answered (or another is picked): a message that
// comes in meanwhile goes behind it, so a press never lands on another message. Boxes wait while the person is typing.
export function MessageBoxes({ me, nameOf, fmtWhen }) {
  var s = useChats();
  var [, setTick] = useState(0);
  var [frontId, setFrontId] = useState(null);
  var [armed, setArmed] = useState(false);
  var [busy, setBusy] = useState(false);
  var [error, setError] = useState('');
  var host = useRef(null);
  var elsewhere = useRef(0);   // the last press outside the boxes: on another pop-up that lay over them, or on the page
  var up = useRef(false);      // boxes are on the screen
  var working = useRef(false); // one save at a time, also for two presses in the same instant
  var now = Date.now();
  var facts = { nowMs: now, later: box.later, done: box.done, held: box.held, off: box.off, showing: box.showing };
  var due = s.ready ? boxesToShow(box.boxes, facts) : [];
  // v55.83-ALP: the person is in something they opened: only the conversation they ask for comes (its alert was tapped, or NEXT)
  var held = useHeld('message-box'); var asked = box.front && due.some(function (b) { return b.chat === box.front; }) ? box.front : null;
  useEffect(function () { if (s.ready && box.front && !asked) { box.front = null; } });
  var quiet = useQuiet(); // v55.83-AMQ: not while the one list is there, and what stands on it already does not come once more
  due = due.filter(function (b) { return b.chat === asked || !(held || quiet || onTheList(b.at)); });
  var wait = !up.current && due.length ? CHAT_BOX_TYPING_MS - (now - box.typedAt) : 0;
  if (wait > 0) { due = []; }
  var front = (box.front && due.filter(function (b) { return b.chat === box.front; })[0]) || due.filter(function (b) { return b.id === frontId; })[0] || due[0] || null;
  var id = front ? front.id : null;
  up.current = !!front;
  var tapped = front && front.chat === asked ? asked : null; // it was asked for: nothing covers it either
  useEffect(function () { nowOpen('message-box', tapped); return function () { nowOpen('message-box', null); }; }, [tapped]);
  useEffect(function () { popUp('message', id); return function () { popUp('message', ''); }; }, [id]); // v55.83-ALX
  var next = nextBoxAt(box.boxes, facts);
  useEffect(function () {
    if (typeof window === 'undefined') { return undefined; }
    var typing = function (e) { var t = e && e.target; if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(String(t.tagName || '')) || t.isContentEditable)) { box.typedAt = Date.now(); } };
    var pressed = function (e) { if (!(host.current && e && e.target && host.current.contains(e.target))) { elsewhere.current = Date.now(); } };
    window.addEventListener('keydown', typing, true); window.addEventListener('click', pressed, true);
    return function () { window.removeEventListener('keydown', typing, true); window.removeEventListener('click', pressed, true); };
  }, []);
  // another one comes in front: take the keyboard off the screen below, and let the buttons answer after a moment
  useEffect(function () {
    setArmed(false); setError('');
    if (!id) { setFrontId(null); return undefined; }
    setFrontId(id);
    try {
      // another pop-up (a second signature, a ticket, a team message) lies over the boxes and keeps the keyboard
      if (typeof document !== 'undefined' && document.querySelector && document.querySelector('[data-phone-alerts="pop-host"], [data-team-message="popup"]')) { throw 0; }
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
      var el = host.current && host.current.querySelector('[data-hub-chats="boxes"]');
      if (el && el.focus) { el.focus(); }
    } catch (e) { /* it works without the focus move */ }
    var t = setTimeout(function () { setArmed(true); }, CHAT_BOX_ARM_MS);
    return function () { clearTimeout(t); };
  }, [id]);
  // what was put off, held or waits for the typing to stop comes back by itself
  useEffect(function () {
    var at = wait > 0 ? Date.now() + wait : next;
    if (!at) { return undefined; }
    var t = setTimeout(function () { setTick(function (k) { return k + 1; }); tell(); }, Math.max(0, at - Date.now()) + 50);
    return function () { clearTimeout(t); };
  }, [next, wait > 0]);
  if (!front) { return null; }
  var others = due.filter(function (b) { return b.id !== id; });
  var waiting = Math.max(due.length, s.waiting - (box.boxes.length - due.length));
  // the second half of a double press on a pop-up that just closed over the boxes presses nothing here
  var may = function () { return armed && !busy && Date.now() - elsewhere.current >= CHAT_BOX_ARM_MS; };
  var open = function () { if (!may()) { return; } box.held[front.chat] = Date.now() + CHAT_BOX_HOLD_MS; box.front = null; box.typeIn = front.chat; openChatHere(front.chat); };
  // v55.83-ALP: answered or put off = the person is back in what they opened; the next message of that conversation needs NEXT again
  var asOne = function (b) { if (box.front === b.chat) { box.front = null; } };
  var later = function () { if (!may()) { return; } box.later[id] = Date.now() + CHAT_BOX_LATER_MS; asOne(front); tell(); };
  var ack = function () {
    if (!may() || working.current || !box.call) { return; }
    working.current = true; setBusy(true); setError(''); box.liveAt = Date.now();
    var c = box.call; var mine = front;
    var failed = 'This could not be saved. Check the internet connection and press Acknowledge again.';
    Promise.resolve().then(function () { return c({ action: 'ack', id: mine.chat, line: mine.id }); }).then(function (j) {
      working.current = false; setBusy(false);
      if (box.call !== c) { return; } // somebody else signed in meanwhile
      if (j && j.ok) { box.done[mine.id] = true; asOne(mine); tell(); loadMyChats(true); } else { setError((j && j.error) || failed); }
    }).catch(function () { working.current = false; setBusy(false); setError(failed); });
  };
  return (
    <div ref={host} data-hub-chats="boxes-host">
      <MessageBoxesView front={front} behind={others} waiting={waiting} me={me} nameOf={nameOf} fmtWhen={fmtWhen} armed={armed} busy={busy} error={error}
        onOpen={open} onAck={ack} onLater={later} onFront={function (v) { if (!busy) { box.front = null; setFrontId(v); setTick(function (k) { return k + 1; }); } }} />
    </div>
  );
}

// v55.83-AMI: on a window that is not high the help lines under the box go, and the messages always keep a part of the height (THREAD_LINES).
export var THREAD_LINES = 150;
// v55.83-AMU: there the box to write in and the line "Urgent" are lower too, so the messages and all buttons fit without scrolling. Only on a computer: a phone keeps its size for the finger.
export var THREAD_CSS = '@media (max-height:820px) and (min-width:768px){[data-hub-chats="thread"] textarea[data-hub-chats="text"]{height:46px;padding:4px 10px !important}[data-hub-chats="thread"] [data-hub-chats="urgent-choice"]{margin-top:5px !important;padding:0 10px !important}[data-hub-chats="thread"] [data-hub-chats="urgent-choice"] label{min-height:32px !important}}@media (max-height:680px) and (min-width:768px){[data-hub-chats="thread"]>div:first-child{padding:4px 14px !important}[data-hub-chats="thread"]>div:last-child{padding:6px 14px 8px !important}[data-hub-chats="thread-tools"] button{min-height:28px !important;padding-top:3px !important;padding-bottom:3px !important}[data-hub-chats="thread"]>div:last-child button{min-height:32px !important;padding-top:3px !important;padding-bottom:3px !important}}@media (max-height:820px){[data-hub-chats="close-words"]{display:none !important}[data-hub-chats="alert-words"]{flex:1 1 100% !important;height:0;overflow:hidden}[data-hub-chats="thread-tools"]{padding-top:5px !important;padding-bottom:5px !important}}';
// One conversation.
export function ChatThreadView({ problemBox, chat, me, nameOf, fmtWhen, lines, members, marks, about, open, more, text, busy, pending, error, note, canEnter, onText, onSend, onClose, onWindow, onBack, onEarlier, endRef, onName, nameBox, onAgree, agreeRow, onAgreeOpen, onAgreeAnswer, agreeCall, onAgreeChanged, onAgreeDone, onAgreeMove, onAgreeEdit, files, canFiles, onAddFiles, onRemoveFile, onAgainFile, onAck, acking, tickets, onTicket, onTicketOpen, problemOpen, atLine, onOrder, onBill, onInvoice, events, onEvent, onEventOpen, onReply, replyTo, onReplyOff, pendingTo, onQuote, flash, onRemove, removing, removeBox, urgent, urgentTick, onUrgent, urging, askIds }) {
  // onRemove(line, or null for the whole conversation), v55.83-AMF: only for a super admin. removing = the number of the message that is asked about, 0 = the conversation; removeBox = the question
  // what I can make of a message now: a ticket, a reminder, a meeting (one meeting at a time, one reminder of mine at a time)
  var canDo = function (id) { var t = Date.now(); return (onTicket && mayMake(tickets, id) ? ['ticket'] : []).concat(onEvent ? ['reminder', 'meeting'].filter(function (w) { return mayMakeEvent(events, id, w, me, t); }) : []); };
  lines = shownLines(lines); // v55.83-AKL: an agreement that was removed is only a note
  var group = isGroup(chat);
  var subject = String(chat.subject || '') || (onName ? 'No subject' : ''); // v55.83-AKF: the subject always on top, the people under it; onName = it can be added or changed
  var typed = (!!cleanLine(text) || (files || []).length > 0) && canFiles !== false; // v55.83-AKK: there is something to send
  var meIn = (members || []).filter(function (m) { return m && m.person_id === me; })[0]; // v55.83-AJF: how far I have read: what is newer blinks
  // v55.83-AMD: Reply on one message: whose it is as this person reads it, and the quote on top of a message that answers another one
  var whoSaid = function (id) { return low(id) === low(me) ? 'You' : nameOf(id) || 'Someone'; };
  var quoteFor = function (raw, press) { var q = quoteNow(raw, lines); return q ? <LineQuote q={q} who={whoSaid(q.from)} onGo={press ? onQuote : null} noteWords={noteIn(whoSaid(q.from))} /> : null; };
  var answering = quoteNow(replyTo, lines);
  // v55.83-AKM: Acknowledge inside the conversation too, under the newest message I did not answer. An agreement that waits for my answer has its own buttons.
  var ackNow = open && onAck ? toAck(lines, marks, me) : null;
  // v55.83-AMG: an urgent message that waits for my answer is answered, not acknowledged
  var mustI = function (id) { var u = urgentLine(urgent, id); return !!u && u.people.indexOf(low(me)) !== -1 && !(low(me) in (u.done || {})) && !urgentIsOver(u.line); };
  if (ackNow && mustI(ackNow.line.id)) { ackNow = null; }
  if (ackNow && ackNow.line.agreement_id && agreeRow) { var ackAgree = agreeRow(ackNow.line.agreement_id); if (!ackAgree || waitsForMe(ackAgree, me)) { ackNow = null; } }
  return (
    <div data-hub-chats="thread" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto', overflowY: 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', borderBottom: '1px solid ' + C.line }}>
        <button type="button" data-hub-chats="to-list" onClick={onBack} style={{ background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '6px 10px', font: '700 11px ' + SANS, letterSpacing: '.08em', cursor: 'pointer' }}>‹ ALL</button>
        <span style={{ flex: '1 1 auto', minWidth: 0 }}>
          <span dir="auto" data-hub-chats="thread-title" style={{ display: 'block', font: '700 15px/1.3 ' + SANS, color: subject && !chat.subject ? C.sub : C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: subject ? 'normal' : 'nowrap', overflowWrap: 'anywhere' }}>{subject || chatTitle(chat, me, nameOf) + (group ? ' (group)' : '')}</span>
          {subject ? <span dir="auto" style={{ display: 'block', font: '400 13px/1.35 ' + SANS, color: C.sub, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{chatTitle(chat, me, nameOf)}{group ? ' (group)' : ''}</span> : null}
        </span>
        {open ? <Block color={C.green} mark="state-open">Open</Block> : <Block color={C.mute} mark="state-closed">Closed</Block>}
      </div>
      {removing === 0 ? <div data-hub-chats="remove-chat-box" style={{ padding: '4px 14px', borderBottom: '1px solid ' + C.line }}>{removeBox}</div> : nameBox || (onName || onRemove ? (
        <div data-hub-chats="thread-tools" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '8px 14px', borderBottom: '1px solid ' + C.line }}>
          {onName ? <MiniBtn mark="name-chat" gold={!chat.subject} onClick={onName}>{chat.subject ? 'Change subject' : '+ Add subject'}</MiniBtn> : null}
          {onAgree ? <MiniBtn mark="agree-new" gold onClick={function () { onAgree(null); }}>+ Agreement</MiniBtn> : null}
          {onRemove ? <MiniBtn mark="chat-delete" red onClick={function () { onRemove(null); }}>Delete conversation</MiniBtn> : null}
        </div>
      ) : null)}
      {problemBox || null}
      <div data-hub-chats="lines" style={{ overflowY: 'auto', minHeight: THREAD_LINES, flex: '1 1 0', padding: '12px 14px' }}>
        {more ? <div style={{ textAlign: 'center', marginBottom: 10 }}><button type="button" data-hub-chats="earlier" onClick={onEarlier} style={{ background: '#000000', color: C.gold, border: '1px solid ' + C.gold, borderRadius: 2, padding: '6px 12px', font: '700 11px ' + SANS, letterSpacing: '.08em', cursor: 'pointer' }}>EARLIER LINES</button></div> : null}
        {about ? (
          <div data-hub-chats="about" style={{ border: '1px solid ' + C.gold, borderRadius: 2, padding: '8px 10px', marginBottom: 12, background: '#000000' }}>
            <div style={Object.assign({}, LBL, { color: C.gold })}>Reply to the message from {String(nameOf(about.posted_by) || 'the sender')}</div>
            <div dir="auto" style={{ font: '700 14px/1.4 ' + SANS, color: C.text, marginTop: 4, overflowWrap: 'anywhere' }}>{about.title}</div>
            {about.body ? <div dir="auto" style={{ font: '400 13px/1.5 ' + SANS, color: C.body, marginTop: 4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{about.body}</div> : null}
          </div>
        ) : null}
        {(lines || []).map(function (l) {
          var mineLine = l.person_id === me;
          var who = mineLine ? 'You' : (nameOf(l.person_id) || 'Someone');
          var when = '';
          try { when = fmtWhen && l.at ? fmtWhen(l.at) : ''; } catch (e) { when = ''; }
          var made = <>{ticketOf(tickets, l.id) ? <TicketCard t={ticketOf(tickets, l.id)} me={me} nameOf={nameOf} fmtWhen={fmtWhen} onOpen={onTicketOpen} problem={!!problemOpen} /> : null}
            {eventsOf(events, l.id).map(function (e) { return <EventCard key={e.id} e={e} me={me} nameOf={nameOf} onOpen={onEventOpen} />; })}</>;
          if (l.kind === REMOVED) { return <div key={l.id} style={{ marginBottom: 8 }}><RemovedNote line={l.id} at={l.at} fmtWhen={fmtWhen} />{made}</div>; } // v55.83-AMF: what was made of it stays
          if (l.kind !== 'text') {
            return <div key={l.id} data-line={l.id} data-hub-chats="system-line" dir="auto" style={{ textAlign: 'center', font: '600 11.5px/1.4 ' + SANS, color: C.amber, margin: '10px 0', letterSpacing: '.04em', overflowWrap: 'anywhere', outline: Number(l.id) === flash ? '3px solid ' + C.gold : 0, outlineOffset: 3 }}>{systemLine(l, who)}{when ? ' · ' + when : ''}{onReply && mayAnswer(l) ? <>{' '}<ReplyBtn note onReply={function () { onReply(l); }} who={mineLine ? 'you' : who} /></> : null}</div>;
          }
          var mayDel = !!onRemove && mayRemove(l) && removing !== Number(l.id);
          var hot = urgentLine(urgent, l.id); var myHot = hot && mineLine && hot.by === low(me) ? hot : null; // v55.83-AMG
          var canUrge = !!onUrgent && open && mineLine && !hot && !l.agreement_id && stillToAnswer(l.id, askIds, lines).length > 0;
          var fateOf = myHot ? (members || []).filter(function (m) { return m && myHot.people.indexOf(low(m.person_id)) === -1; }) : members;
          return (
            <div key={l.id} data-line={l.id} data-hub-chats={mineLine ? 'line-mine' : 'line-theirs'} style={{ outline: Number(l.id) === atLine || Number(l.id) === flash ? '3px solid ' + C.gold : 0, maxWidth: '84%', marginLeft: mineLine ? 'auto' : 0, marginBottom: 8, background: Number(l.id) === flash ? C.goldDark : mineLine ? C.mine : C.theirs, border: '1px solid ' + (mineLine ? C.gold : C.line2), borderRadius: 2, padding: '7px 10px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ font: '700 10.5px ' + SANS, letterSpacing: '.1em', color: mineLine ? C.gold : C.sub, textTransform: 'uppercase', flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>{who}{when ? ' · ' + when : ''}{!mineLine && meIn && Number(l.id) > Number(meIn.read_line_id) ? <span style={{ marginLeft: 8 }}><Block color={C.red} mark="line-new" blink>New</Block></span> : null}{hot ? <div style={{ margin: '5px 0 4px' }}><UrgentBadge /></div> : null}</div>
                {onReply ? <ReplyBtn onReply={function () { onReply(l); }} who={mineLine ? 'you' : who} /> : null}
              </div>
              {l.quote ? quoteFor(l.quote, true) : null}
              {l.agreement_id && agreeRow ? <AgreementLine line={l} row={agreeRow(l.agreement_id)} me={me} boss={box.boss} nameOf={nameOf} onOpen={onAgreeOpen} onAnswer={onAgreeAnswer} call={agreeCall} onChanged={onAgreeChanged} onDone={onAgreeDone} onMove={onAgreeMove} onEdit={onAgreeEdit} />
                : <>{wordsOfLine(l) ? <div dir="auto" style={{ font: '400 14.5px/1.5 ' + SANS, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginTop: 2 }}><LineWords text={wordsOfLine(l)} onOrder={onOrder} onBill={onBill} onAgreement={onAgreeOpen} onMeeting={onEventOpen} onInvoice={onInvoice} /></div> : null}<LineFiles line={l} /></>}
              {made}
              {ackNow && ackNow.line.id === l.id ? (ackNow.acked
                ? <div data-hub-chats="ack-said" style={{ font: '600 12px/1.4 ' + SANS, color: C.sub, marginTop: 8 }}>✓ You acknowledged this{ackNow.at && fmtWhen ? ' · ' + fmtWhen(ackNow.at) : ''}</div>
                : <div style={{ marginTop: 8 }}><MiniBtn mark="ack-here" disabled={!!acking} onClick={function () { onAck(l); }}>{acking ? 'Saving…' : '✓ Acknowledge'} <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR }}>تأكيد الاستلام</span></MiniBtn></div>) : null}
              {open && mustI(l.id) ? <div data-hub-chats="urgent-here" style={{ font: '700 13px/1.45 ' + SANS, color: C.red, marginTop: 8 }}>Write your answer below. It stays urgent until you do. <span dir="rtl" lang="ar" style={{ font: '600 12.5px ' + AR, display: 'inline-block' }}>اكتب ردك تحت.</span></div> : null}
              {!l.agreement_id ? <LineActs can={canDo(l.id)} on={function (what) { if (what === 'ticket') { onTicket(l); } else { onEvent(l, what); } }}>
                {onAgree || canUrge || mayDel ? <span style={{ display: 'flex', flexWrap: 'wrap', columnGap: 18 }}>{canUrge ? <button type="button" data-hub-chats="urgent-make" disabled={!!urging} title="They must answer this message" onClick={function () { onUrgent(l, 'on'); }} style={{ background: 'transparent', color: C.red, border: 0, padding: '6px 0', minHeight: 32, font: '700 12.5px ' + SANS, cursor: 'pointer' }}>{urging === Number(l.id) ? 'Saving…' : 'Make urgent'}</button> : null}{onAgree ? <button type="button" data-hub-chats="agree-on-this" aria-label="Ask the others to agree to this message" title="Ask the others to agree to this message" onClick={function () { onAgree(l); }} style={{ background: 'transparent', color: C.gold, border: 0, padding: '6px 0', minHeight: 32, font: '600 12.5px ' + SANS, cursor: 'pointer' }}>Ask others to agree</button> : null}{mayDel ? <DeleteBtn who={mineLine ? 'you' : who} onDelete={function () { onRemove(l); }} /> : null}</span> : null}
              </LineActs> : null}
              {removing === Number(l.id) ? removeBox : null}
              {myHot ? <UrgentStates u={myHot} lines={lines} members={members} marks={marks} nameOf={nameOf} fmtWhen={fmtWhen} busy={!!urging} onOff={onUrgent ? function () { onUrgent(l, 'off'); } : null} /> : null}
              {mineLine && !(l.agreement_id && agreeRow && agreeRow(l.agreement_id)) && (!myHot || fateOf.some(function (m) { return m && low(m.person_id) !== low(me); })) ? <LineFates line={l} members={fateOf} marks={marks} lines={lines} me={me} nameOf={nameOf} fmtWhen={fmtWhen} /> : null}
            </div>
          );
        })}
        {pending ? (
          <div data-hub-chats="line-pending" style={{ maxWidth: '84%', marginLeft: 'auto', marginBottom: 8, background: C.mine, border: '1px dashed ' + C.gold, borderRadius: 2, padding: '7px 10px', opacity: 0.8 }}>
            <div style={{ font: '700 10.5px ' + SANS, letterSpacing: '.1em', color: C.gold, textTransform: 'uppercase' }}>You · sending…</div>
            {pendingTo ? quoteFor(pendingTo, false) : null}
            <div dir="auto" style={{ font: '400 14.5px/1.5 ' + SANS, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginTop: 2 }}>{pending}</div>
          </div>
        ) : null}
        {!(lines || []).length && !pending && !about ? <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub }}>No line yet.</div> : null}
        <div ref={endRef} />
      </div>
      <div style={{ padding: '10px 14px 14px', borderTop: '1px solid ' + C.line }}>
        {error ? <div data-hub-chats="error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13px/1.4 ' + SANS, padding: '8px 10px', borderRadius: 2, marginBottom: 8 }}>{error}</div> : null}
        {note ? <div data-hub-chats="note" style={{ font: '600 12px/1.4 ' + SANS, color: C.amber, marginBottom: 8 }}>{note}</div> : null}
        {answering ? <ReplyBar q={answering} who={whoSaid(answering.from)} mine={low(answering.from) === low(me)} onOff={onReplyOff} noteWords={noteIn(whoSaid(answering.from))} /> : null}
        {pending ? null : <FileTray files={files} onRemove={onRemoveFile} onAgain={onAgainFile} />}
        <div style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
          <textarea data-hub-chats="text" dir="auto" value={text} maxLength={CHAT_LINE_MAX} rows={2} placeholder={open ? 'Type a message…' : 'Type a message to open it again…'}
            onPaste={onAddFiles ? function (e) { var got = pastedFiles(e); if (got) { onAddFiles(got); } } : undefined}
            onChange={function (e) { onText(e.target.value); }}
            onKeyDown={function (e) { if (canEnter && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (typed && !busy) { onSend(); } } }}
            style={{ flex: '1 1 auto', minWidth: 0, boxSizing: 'border-box', background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '8px 10px', font: '400 14px/1.45 ' + SANS, resize: 'none' }} />
          <Btn mark="send" gold disabled={!typed || busy} onClick={onSend} ar="إرسال">{busy ? '…' : 'Send'}</Btn>
        </div>
        {urgentTick || null}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginTop: 8, flexWrap: 'wrap' }}>
          {onAddFiles ? <AddFiles onAdd={onAddFiles} disabled={busy} /> : null}
          <span data-hub-chats="alert-words" style={{ font: '400 11.5px/1.4 ' + SANS, color: C.mute, flex: '1 1 180px' }}>{open ? 'The others get a phone alert that says who wrote and the subject, not what.' : 'Closed. A message opens it again.'}</span>
          {/* v55.83-AMC.2: Close window only leaves it. It stands last, where the thumb goes; people ended a conversation when they only wanted to leave. */}
          {open ? <Btn mark="close-chat" redLine onClick={onClose} ar="إنهاء المحادثة للكل">Close conversation</Btn> : null}
          {onWindow ? <Btn mark="close-window" gold onClick={onWindow} ar="إغلاق النافذة فقط">Close window</Btn> : null}
        </div>
        {open && onWindow ? <div data-hub-chats="close-words" style={{ font: '400 12px/1.4 ' + SANS, color: C.sub, marginTop: 6 }}>Close window only leaves. Close conversation ends it for everybody.</div> : null}
      </div>
    </div>
  );
}

// The whole thing, fed from the page's one store. The page draws it once, beside the pop-ups.
//   call(body) → the answer of /api/chats · signedIn · myId · teamUsers = [{ id, name, active }] · fmtWhen(iso) → words
//   onShown(id) = that conversation is on the screen now (the page marks the alert about it as opened)
//   onOrder(id) = open that order (v55.83-AKM); onBill(id) = open that bill (v55.83-AKR); onInvoice(id) = open that invoice over everything (v55.83-AKS)
//   onTicket(id) = open that ticket alone, in Tickets; onEvent(id) = open that calendar entry alone, over the screen
// from, onLeft (v55.83-ALI): a message was opened from the morning list (from = a new number each time): when it is closed again, the list comes back;
// onLeft(true) = the person went on to an order or a bill from there: then nothing may stand over that record
export default function HubChats({ call, signedIn, myId, teamUsers, fmtWhen, onShown, onOrder, onBill, onInvoice, onTicket, onEvent, onAll, from, onLeft }) {
  var s = useChats();
  var [mounted, setMounted] = useState(false);
  var [view, setView] = useState('list'); // 'list' | 'new' | 'thread'
  var [thread, setThread] = useState(null); // { id, chat, members, lines, about, more, gone }
  var [text, setText] = useState('');
  var [busy, setBusy] = useState(false);
  var [pending, setPending] = useState('');
  var [error, setError] = useState('');
  var [note, setNote] = useState('');
  var [picked, setPicked] = useState({});
  var [newText, setNewText] = useState('');
  var [newSubject, setNewSubject] = useState(''); // v55.83-AKF
  // v55.83-AKM — more than one new conversation can be written at a time: 'new' (the + button) and one per order ('order:1724'). The fields
  // above are the one on the screen (slot); the others wait here as they were. auto = the words the Hub wrote, so its newer words
  // take their place only when the person changed nothing.
  var [slot, setSlot] = useState('new');
  var slotRef = useRef('new'); var otherNew = useRef({}); var auto = useRef({});
  var [acking, setAcking] = useState(false);
  var [prob, setProb] = useState({ on: false, who: [] }); var [marking, setMarking] = useState(false); // v55.83-AKO: is the new conversation about a problem, and who is responsible
  function goSlot(next, fill) {
    var here = { picked: picked, text: newText, subject: newSubject, prob: prob };
    var kept = next === slotRef.current ? here : otherNew.current[next] || { picked: {}, text: '', subject: '', prob: { on: box.boss && /^(order|bill):/.test(next), who: [] } }; // the owner about an order or a bill: a problem, until it is unticked
    if (next !== slotRef.current) { otherNew.current[slotRef.current] = here; delete otherNew.current[next]; }
    if (fill) {
      var was = auto.current[next] || { text: '', subject: '' };
      kept = { picked: kept.picked, prob: kept.prob, text: kept.text && kept.text !== was.text ? kept.text : fill.text, subject: kept.subject && kept.subject !== was.subject ? kept.subject : fill.subject };
      auto.current[next] = { text: fill.text, subject: fill.subject, tail: fill.tail, first: fill.first, word: fill.word };
    }
    slotRef.current = next; setSlot(next); setPicked(kept.picked); setNewText(kept.text); setNewSubject(kept.subject); setProb(kept.prob || { on: false, person: null });
  }
  function slotSent(which) { // it was sent: its fields are empty again, and the + button's own conversation comes back
    delete auto.current[which];
    if (slotRef.current !== which) { delete otherNew.current[which]; return; }
    var back = which === 'new' ? null : otherNew.current.new; delete otherNew.current.new;
    slotRef.current = 'new'; setSlot('new'); setPicked((back && back.picked) || {}); setNewText((back && back.text) || ''); setNewSubject((back && back.subject) || ''); setProb((back && back.prob) || { on: false, person: null });
  }
  function isNew(id) { return id === 'new' || /^(order|bill|meeting):|^other$/.test(String(id || '')); }
  var [naming, setNaming] = useState(null);       // the conversation whose subject is being typed
  var [tab, setTab] = useState('chats');          // 'chats' | 'agreements'
  var [agreeSet, setAgreeSet] = useState('all');  // which of my agreements show: 'all' | 'me' | 'others'
  var [writing, setWriting] = useState(null);     // the agreement that is being written (view 'agree')
  var [atLine, setAtLine] = useState(0);          // the message a conversation was opened at
  var [ticketing, setTicketing] = useState(null); // the ticket that is being made of a message (view 'ticket')
  var [ticketBusy, setTicketBusy] = useState(false); var [ticketWrong, setTicketWrong] = useState('');
  var ticketKept = useRef({});                    // what was typed in that form and not saved, per message, on this page only
  var ticketTry = useRef(null);                   // the key of a save whose answer did not come: the same ticket is never made twice
  var [copying, setCopying] = useState(null);     // v55.83-AKL: an agreement of mine that goes to another conversation (view 'agree-pick')
  var agreeKept = useRef({});                     // what was typed in the form of a conversation and not sent, on this page only
  var [agreeLost, setAgreeLost] = useState(null); // an agreement that was not sent, when its form was no longer on the screen: { writing, wrong }
  var live = useRef({ id: null, token: 0, timer: null, lastOk: 0, lastNew: 0, lastHere: 0, looking: 0, input: 0, cameAt: 0, opened: false, opening: 0, slow: 0, hub: { told: {}, out: {}, owed: {} } }); // slow = answers waited for in vain, one after the other; hub = what the Hub was told about "on my screen" (see tellLeft); looking = the round of the look on its way (0 = none); cameAt = when the newest line of somebody else came in; opened = it was read in full; opening = since when its first reading is on its way (0 = not)
  var sendTry = useRef(null);  // { what, key, at } of the last Send whose answer did not come: the same words again carry the same key (keyForSend)
  var startTry = useRef(null);
  var endRef = useRef(null);
  var working = useRef(false); // one send / start / close at a time, also for two presses in the same instant
  var carry = useRef(null); // a line typed in a closed conversation that belongs in the same people's open one: it is carried over
  // what could not be sent while another screen was showing: { conversation id (or 'new'): { text, error, note, tried } }. It never goes into
  // the box of another conversation; Messages says so on top, and opening that conversation puts the words back in its own box.
  var unsent = useRef({});
  var [, setUnsentN] = useState(0);
  function keepUnsent(id, u) { var o = unsent.current[id]; unsent.current[id] = o ? Object.assign({}, u, { text: wordsBack(u.text, o.text), tried: o.tried || u.tried }) : u; setUnsentN(function (k) { return k + 1; }); }
  // what is typed in a conversation and not sent stays with it when another one is opened (on this page only, never saved)
  var drafts = useRef({});
  // v55.83-AMD — the message that is being answered, per conversation: it stays with what is typed there until Send or the X; what did not go out gets it back
  var [answers, setAnswers] = useState({});       // { conversation id: its quote }
  var [pendingTo, setPendingTo] = useState(null); // the one of the message that is on its way
  function answerTo(id, q) { setAnswers(function (old) { var n = Object.assign({}, old); if (q) { n[id] = q; } else { delete n[id]; } return n; }); }
  // that message went out after all: its quote leaves the box, unless another one was chosen meanwhile
  function answerSent(id, line) { if (line) { setAnswers(function (old) { if (!old[id] || old[id].id !== line) { return old; } var n = Object.assign({}, old); delete n[id]; return n; }); } }
  var [jump, setJump] = useState(null);           // a quote was pressed: { chat, line }, go there
  var [flash, setFlash] = useState(0);            // the message that is marked for a moment
  // v55.83-AMG — "Urgent: they must answer" is ticked: per conversation, or per new one (its slot), until that message went out
  var [hurry, setHurry] = useState({}); var [urging, setUrging] = useState(0); // urging = the message whose "Make urgent" is on its way
  function hurryOn(id, on) { setHurry(function (old) { var n = Object.assign({}, old); if (on) { n[id] = true; } else { delete n[id]; } return n; }); }
  var seeking = useRef(false);                    // older messages are being read to find it
  var [removing, setRemoving] = useState(null);   // v55.83-AMF: { chat, line }: a super admin is asked if it is to be deleted (line 0 = the conversation)
  var nowRef = useRef({}); // what the screen shows right now, for an answer that comes later
  nowRef.current = { text: text, error: error, thread: thread };
  // a line that did not go out stays with its conversation, together with the key of that send, when the person goes to the list, closes
  // Messages or opens another conversation: Messages says so on top, and the same line is never saved twice
  function keepFailed(from) {
    var left = nowRef.current;
    if (!from || !left.error || (!cleanLine(left.text) && !tray.of(from).length) || !sendTry.current || sendTry.current.what.indexOf(from + '|') !== 0) { return; }
    keepUnsent(from, { text: left.text, error: left.error, tried: sendTry.current });
    setText(''); setError(''); nowRef.current = Object.assign({}, left, { text: '', error: '' });
  }
  function takeUnsent(id) { var u = unsent.current[id] || null; if (u) { delete unsent.current[id]; setUnsentN(function (k) { return k + 1; }); } return u; }
  var walk = useRef(null); // v55.83-AMO: the order of Previous and Next, as the list stood when the first conversation was opened
  var viewRef = useRef(view);
  viewRef.current = view;
  var callRef = useRef(call);
  callRef.current = function (b) { return Promise.resolve(call(b)).then(function (j) { return linksCame(j, Date.now()); }); }; // v55.83-AKK: the links of files, by the clock of this computer
  var tray = useChatFiles(callRef); // v55.83-AKK — what goes with the next message, per conversation ('new' = the one being started)
  var find = useFind(callRef, signedIn && myId ? myId : null); // v55.83-AKF — the search; what was typed stays while Messages is closed
  var agreeLines = thread && view === 'thread' ? (thread.lines || []).filter(function (l) { return l && (l.agreement_id || l.kind === 'agreed' || l.kind === 'not_agreed' || l.kind === 'withdrawn'); }).length : 0;
  var ag = useAgreements(callRef, signedIn && myId ? myId : null, s.more && s.panel && ((tab === 'agreements' && view === 'list') || agreeLines > 0), box.agreeN + '|' + agreeLines + '|' + box.asks.length + '|' + s.list.reduce(function (t, r) { return String(r.last_line_at || '') > t ? String(r.last_line_at) : t; }, '')); // read again when one was made or answered
  var paperOf = useRef(null); paperOf.current = tab === 'agreements' && ag.show ? ag.show.id : null; // the agreement on the paper now
  var onForm = useRef(null); onForm.current = view === 'agree' && writing ? writing.slot : null;    // the form on the screen now
  var [planning, setPlanning] = useState(null);   // the reminder or the meeting that is being made of a message (view 'event')
  var onEventForm = useRef(null); onEventForm.current = view === 'event' && planning ? planning.chat + '|' + planning.line + '|' + planning.what : null;
  var onTicketForm = useRef(null); onTicketForm.current = view === 'ticket' && ticketing ? ticketing.chat + '|' + ticketing.line : null;
  var person = useRef(null); // who the store was last filled for

  var room = useRef('env(safe-area-inset-top, 0px)');
  useEffect(function () { room.current = topRoom(typeof navigator === 'undefined' ? null : navigator, typeof window === 'undefined' ? null : window); setMounted(true); }, []);

  // who is signed in: the store gets the page's door; signing out forgets everything
  useEffect(function () {
    // signing out, and ANOTHER person signing in without the page being loaded again: nothing of the person before stays.
    // (The first sign-in keeps what was asked for meanwhile: a phone alert that opened the Hub at a conversation.)
    var before = person.current || box.who; // box.who (v55.83-ALW): also when Messages was taken off the page between the two
    person.current = signedIn && myId ? myId : null; box.who = person.current;
    if (!signedIn || !myId || (before && before !== myId)) {
      stopLooking(); live.current.hub = { told: {}, out: {}, owed: {} }; forgetChats();
      setThread(null); setView('list'); setText(''); setNewText(''); setNewSubject(''); setSlot('new'); slotRef.current = 'new'; otherNew.current = {}; auto.current = {}; setAcking(false); setProb({ on: false, person: null }); setMarking(false); setNaming(null); setTab('chats'); setAgreeSet('all'); setWriting(null); agreeKept.current = {}; setAgreeLost(null); setPicked({}); setPending(''); setError(''); setNote(''); setBusy(false); setCopying(null); setAnswers({}); setPendingTo(null); setJump(null); setFlash(0); setRemoving(null); seeking.current = false; setHurry({}); setUrging(0);
      carry.current = null; working.current = false; sendTry.current = null; startTry.current = null; live.current.last = null; unsent.current = {}; drafts.current = {}; tray.forget();
    }
    if (!signedIn || !myId) { return undefined; }
    box.call = function (b) { return callRef.current(b); };
    loadMyChats(true);
    var t = setInterval(function () { if ((typeof document === 'undefined' || document.visibilityState === 'visible') && chatsListDue(Date.now())) { loadMyChats(false); } }, CHAT_LIST_MS);
    var back = function () { if (document.visibilityState === 'visible' && chatsListDue(Date.now())) { loadMyChats(true); } };
    if (typeof document !== 'undefined') { document.addEventListener('visibilitychange', back); }
    var quick = setInterval(function () { if (Date.now() - box.liveAt < CHAT_LIVE_MS && document.visibilityState === 'visible' && chatsListDue(Date.now())) { loadMyChats(false); } }, CHAT_LIVE_LIST_MS); // a conversation is going back and forth
    return function () { clearInterval(t); clearInterval(quick); if (typeof document !== 'undefined') { document.removeEventListener('visibilitychange', back); } };
  }, [signedIn, myId]); // eslint-disable-line react-hooks/exhaustive-deps

  var names = {};
  (Array.isArray(teamUsers) ? teamUsers : []).forEach(function (u) { if (u && u.id) { names[String(u.id).toLowerCase()] = String(u.name || '').trim(); } });
  var nameOf = function (id) { return names[String(id || '').toLowerCase()] || ''; };
  // v55.83-AKO: may I say that this person is responsible for a problem? The owner: of everybody. A manager: of that manager's own people. The Hub looks it up again.
  var mayMark = function (id) {
    if (String(id).toLowerCase() === String(myId || '').toLowerCase()) { return false; }
    var row = function (v) { return (Array.isArray(teamUsers) ? teamUsers : []).filter(function (u) { return u && String(u.id).toLowerCase() === String(v || '').toLowerCase(); })[0]; };
    return s.boss || managesPerson(row(myId), row(id));
  };
  // v55.83-AMG: may I say that this person must answer? The same rule, see URGENT_BY; the Hub looks it up again
  var mayAsk = function (id) { return low(id) !== low(myId) && (URGENT_BY === 'everybody' || mayMark(id)); };
  var people = (Array.isArray(teamUsers) ? teamUsers : []).filter(function (u) { return u && u.id && u.id !== myId && u.active !== false && u.active !== null && String(u.name || '').trim(); })
    .map(function (u) { return { id: String(u.id).toLowerCase(), name: String(u.name).trim() }; }).sort(function (a, b) { return a.name.localeCompare(b.name); });

  // the newest line that really is on the screen, with everything before it. My own line just sent does not count until a look brought
  // it: somebody's line may sit before it that does not show yet.
  function seenUpTo() { var L = live.current; return Math.min(L.shown || 0, L.got || 0); }
  function sayLeft(bye) { try { Promise.resolve(callRef.current(bye)).catch(function () { /* the 30 seconds run out by themselves */ }); } catch (e) { /* same */ } }
  // a look that said "on my screen" got its answer (or failed). When the person had left meanwhile, the Hub may have heard "I left" first
  // and "on my screen" after it: then it is told again, unless the conversation shows again. Answers true when they had left.
  function hereSettled(id, H) {
    var L = live.current;
    H.out[id] = (H.out[id] || 1) - 1;
    if (H.out[id] > 0) { return !!H.owed[id]; }
    delete H.out[id];
    var bye = H.owed[id];
    if (!bye) { return false; }
    delete H.owed[id];
    if (L.hub !== H) { return true; } // somebody else signed in
    if (L.id === id && visible() && isHere(true, L.input, Date.now())) { H.told[id] = true; } else { sayLeft(bye); }
    return true;
  }
  // "it is no longer on my screen": the Hub is told, so that the next line rings my phone again (never waits for an answer)
  function tellLeft(id, hiding) {
    var L = live.current; var H = L.hub;
    if (!id || !H.told[id]) { return; }
    delete H.told[id]; L.lastHere = 0;
    var bye = { action: 'leave', id: id };
    var seen = seenUpTo();
    if (seen > 0 && isHere(true, L.input, Date.now()) && (touchedSince(L.input, L.cameAt) || (hiding && putAway(L.input, L.cameAt, Date.now(), isApple(typeof navigator === 'undefined' ? null : navigator))))) { bye.read = seen; } // what I saw is read; what came after I walked off is not, and rings my phone
    if (H.out[id]) { H.owed[id] = bye; } // "on my screen" is still on its way: said again once that is through
    sayLeft(bye);
  }
  function showingNow(id) { if (box.showing !== id) { box.showing = id; tell(); } } // v55.83-AJF: no box for a message that is on the screen
  function stopLooking() {
    var L = live.current;
    showingNow(null);
    if (L.timer) { clearTimeout(L.timer); L.timer = null; }
    tellLeft(L.id);
    if (L.id) { L.last = L.id; }
    L.id = null; L.token++; L.looking = 0;
  }
  function visible() { return typeof document === 'undefined' || document.visibilityState === 'visible'; }
  function takeAnswer(id, j, full) {
    var now = Date.now();
    live.current.lastOk = now;
    setThread(function (old) {
      var base = old && old.id === id ? old : { id: id, chat: null, members: [], lines: [], about: null, more: false };
      var lines = full ? keepLinks(base.lines, j.lines, now) : mergeLines(base.lines, keepLinks(base.lines, j.lines, now));
      if (Array.isArray(j.removed)) { lines = withRemoved(lines, j.removed); } // v55.83-AMF: also the ones that were on the screen already
      if (newestLine(lines) > newestLine(base.lines)) { live.current.lastNew = now; }
      return { id: id, chat: j.chat || base.chat, members: j.members || base.members, marks: j.marks || base.marks || [], tickets: j.tickets || base.tickets || [], canTicket: j.can_ticket !== undefined ? j.can_ticket === true : base.canTicket === true, events: j.events || base.events || [], canEvent: j.can_event !== undefined ? j.can_event === true : base.canEvent === true, problem: j.problem !== undefined ? j.problem : base.problem, urgent: j.urgent !== undefined ? j.urgent : base.urgent, lines: lines, about: full ? (j.about || null) : base.about, more: full ? !!j.more : base.more };
    });
  }
  // v55.83-AMF: a super admin deleted this conversation: it says so, and nothing that was typed for it waits any more
  function chatIsGone(id) {
    delete drafts.current[id]; takeUnsent(id); setText(''); setError(''); setNote(''); nowRef.current = Object.assign({}, nowRef.current, { text: '', error: '' });
    setThread({ id: id, gone: true, removed: true, chat: null, members: [], lines: [], about: null, more: false });
  }
  function theirNewest(lines) { return newestLine((lines || []).filter(function (l) { return l && l.kind === 'text' && String(l.person_id || '').toLowerCase() !== String(myId || '').toLowerCase(); })); }
  // my own line with these words (and these very files), newer than the one that showed when it was sent (its id says so), or nothing
  function myLine(lines, body, after, sizes) { return (lines || []).filter(function (l) { return l && l.kind === 'text' && String(l.person_id || '').toLowerCase() === String(myId || '').toLowerCase() && String(l.body || '') === body && Number(l.id) > (Number(after) || 0) && sameFiles(l, sizes); })[0] || null; }
  // a Send whose answer was lost, and the Hub shows that very line after all: it WAS sent. The words leave the box, so it is not
  // sent twice, and the same words typed later are a new line.
  function sentAfterAll(id, lines) {
    var lost = sendTry.current;
    if (working.current || !lost) { return; } // nothing is waiting, or it is still on its way
    var came = lost.what.indexOf(id + '|') === 0 ? myLine(lines, lost.body, lost.after, lost.sizes) : null;
    if (!came) { return; }
    sendTry.current = null;
    tray.sent(id, lost.paths || []); answerSent(id, lost.quote); if (lost.urgent) { hurryOn(id, false); }
    setText(function (now) { var b = lost.words; if (!b) { return now; } return cleanLine(now) === b ? '' : now.indexOf(b + '\n') === 0 ? now.substring(b.length + 1) : now; });
    setError('');
  }
  function schedule(id, token, soon) {
    var L = live.current;
    if (L.timer) { clearTimeout(L.timer); }
    L.timer = setTimeout(function () { look(id, token); }, soon ? 800 : lookEvery(L.lastNew, Date.now(), L.input));
  }
  // one look at the open conversation: new lines, how far everybody read; tells the Hub what I have read and that it is on my screen
  function look(id, token, readUpTo) {
    var L = live.current;
    if (L.token !== token || L.id !== id) { return; }
    if (!visible()) { schedule(id, token); return; } // a hidden tab does not ask
    // it was never read in full (the first try failed, or never got an answer): try that again, not only its newest lines
    if (!L.opened) { if (!L.opening || Date.now() - L.opening >= answerWait()) { openThread(id, true); } else { waitForAnswer(id, token); } return; }
    if (L.looking === token) { openThread(id, true); return; } // that look never got an answer (waitForAnswer): read it afresh
    var now = Date.now();
    if (L.lastOk && now - L.lastOk > CHAT_RELOAD_AFTER_MS) { openThread(id, true); return; } // it was away: read it afresh
    if (!readUpTo && now - (L.linksAt || 0) >= 60000 && nowRef.current.thread && nowRef.current.thread.id === id && linksEnding(nowRef.current.thread.lines, now)) { L.linksAt = now; openThread(id, true); return; } // the links of its files soon stop working. Never right after a reading (readUpTo: the screen still holds the lines from before it), and at most once a minute
    // at the screen = the Hub shows and it was touched in the last two minutes. Only then is what shows marked read and the phone
    // kept quiet; a conversation left open on a desk nobody sits at still gets its new lines, and that is all.
    var atScreen = isHere(true, L.input, now);
    if (!atScreen) { tellLeft(id); }
    var here = atScreen && now - L.lastHere >= CHAT_HERE_MS;
    L.looking = token;
    waitForAnswer(id, token);
    var H = L.hub;
    if (here) { H.told[id] = true; H.out[id] = (H.out[id] || 0) + 1; }
    var body = { action: 'look', id: id, here: here };
    if (L.got > 0) { body.after = L.got; } // only the lines after the newest one a look or the opening brought (my own line just sent does not count: somebody's line may sit before it)
    var upTo = Number(readUpTo) || seenUpTo();
    if (upTo > 0 && atScreen && touchedSince(L.input, L.cameAt)) { body.read = upTo; } // a line that came after the last touch waits for the next one
    Promise.resolve().then(function () { return callRef.current(body); }).then(function (j) {
      var hadLeft = here && hereSettled(id, H);
      if (L.looking === token) { L.looking = 0; L.slow = 0; }
      if (L.token !== token || L.id !== id) { return; }
      if (j && j.ok && j.more) { openThread(id, true); return; } // more new lines than one look brings: read it afresh
      if (j && j.ok && !readUpTo && Array.isArray(j.removed) && nowRef.current.thread && nowRef.current.thread.id === id && cameBack(nowRef.current.thread.lines, j.removed)) { openThread(id, true); return; } // v55.83-AMF: a deleted message was brought back
      // lines that came in with this look are on the screen now: they are marked read about a second later, not a whole round later
      var cameIn = !!(j && j.ok && atScreen && theirNewest(j.lines) > (body.read || 0) && theirNewest(j.lines) > upTo);
      if (j && j.ok) {
        if (here && !hadLeft) { L.lastHere = now; }
        if (theirNewest(j.lines) > (L.got || 0)) { L.cameAt = Date.now(); }
        if (newestLine(j.lines || []) > (L.got || 0)) { L.got = newestLine(j.lines || []); }
        sentAfterAll(id, j.lines);
        takeAnswer(id, j, false);
        // what was new in the list is read now: the number on the Messages tab follows at once, not half a minute later
        if (body.read && (box.list || []).some(function (r) { return r && r.id === id && r.fresh > 0; })) { loadMyChats(true); }
      }
      else if (j && j.why === 'chat_gone') { chatIsGone(id); stopLooking(); loadMyChats(true); return; }
      else if (j && (j.why === 'not_yours')) { setThread({ id: id, gone: true, chat: null, members: [], lines: [], about: null, more: false }); stopLooking(); return; }
      else if (j && j.why === 'not_ready') { stopLooking(); closeChatsPanel(); loadMyChats(true); return; }
      schedule(id, token, cameIn);
    }).catch(function () { if (here) { hereSettled(id, H); } if (L.looking === token) { L.looking = 0; } if (L.token === token && L.id === id) { schedule(id, token); } });
  }
  // A question that never gets an answer is asked again: after 20 seconds, then 40, then every minute (a slow line gets the time it needs).
  function answerWait() { return CHAT_OPEN_WAIT_MS * Math.min(3, 1 + live.current.slow); }
  function waitForAnswer(id, token) { var L = live.current; if (L.timer) { clearTimeout(L.timer); } L.timer = setTimeout(function () { look(id, token); }, answerWait()); }
  // open one conversation on the screen (quiet = it is already showing: no "reading" state)
  function openThread(id, quiet) {
    var L = live.current;
    if (L.timer) { clearTimeout(L.timer); L.timer = null; }
    if (L.id && L.id !== id) { tellLeft(L.id); } // another conversation was showing
    var sameAsBefore = (L.id || L.last) === id; // the conversation that showed last: what is typed in its box stays
    if (quiet && (L.opening || L.looking)) { L.slow++; } // the question before this one got no answer
    if (!quiet) { L.slow = 0; }
    var hadUpTo = quiet ? seenUpTo() : 0;
    if (!quiet && L.last !== id) { keepFailed(L.last); } // words that could not be sent: kept, and Messages says so
    var from = L.last; var left = nowRef.current;
    if (!quiet && from && from !== id && cleanLine(left.text)) { // what was typed in the one before stays with it
      drafts.current[from] = { text: left.text, tried: sendTry.current && sendTry.current.what.indexOf(from + '|') === 0 ? sendTry.current : null };
    }
    showingNow(id); if (!quiet) { setNaming(null); setAtLine(0); setRemoving(null); }
    L.token++; L.id = id; L.last = id; L.looking = 0; L.lastHere = 0; L.shown = 0; L.got = 0; L.opened = false; L.opening = Date.now();
    if (!quiet) { L.input = Date.now(); L.cameAt = 0; box.liveAt = L.input; } // the person just opened it: they are at the screen
    var token = L.token;
    waitForAnswer(id, token);
    if (!quiet) {
      var typed = drafts.current[id] || null; delete drafts.current[id];
      var draft = typed ? typed.text : '';
      if (typed && typed.tried) { sendTry.current = typed.tried; }
      var c = carry.current; carry.current = null;
      var u = takeUnsent(id); // words that could not be sent while another conversation was showing: back in their own box
      if (u && u.tried) { sendTry.current = u.tried; }
      setThread({ id: id, chat: null, members: [], lines: [], about: null, more: false, loading: true }); setText(function (old) { var kept = sameAsBefore ? old : draft; var all = u ? wordsBack(kept, u.text) : kept; return c ? wordsBack(all, c.text) : all; }); setError(u ? u.error || '' : ''); setNote(c ? c.note : u ? u.note || '' : ''); setPending('');
    }
    setView('thread');
    Promise.resolve().then(function () { return callRef.current({ action: 'open', id: id }); }).then(function (j) {
      if (L.token !== token || L.id !== id) { return; }
      L.opening = 0; L.slow = 0;
      if (!j || !j.ok) {
        if (j && j.why === 'not_ready') { stopLooking(); closeChatsPanel(); loadMyChats(true); return; } // conversations are switched off: nothing to show, nothing to keep asking
        if (j && j.why === 'chat_gone') { chatIsGone(id); stopLooking(); loadMyChats(true); return; }
        if (j && j.why === 'not_yours') { if (L.timer) { clearTimeout(L.timer); L.timer = null; } setThread({ id: id, gone: true, chat: null, members: [], lines: [], about: null, more: false }); return; }
        setThread(function (old) { return old && old.id === id && !old.loading ? old : { id: id, failed: true, chat: null, members: [], lines: [], about: null, more: false }; });
        schedule(id, token);
        return;
      }
      L.lastNew = Date.now(); L.opened = true;
      if (quiet && theirNewest(j.lines) > hadUpTo) { L.cameAt = Date.now(); }
      takeAnswer(id, j, true);
      sentAfterAll(id, j.lines);
      if (onShown) { try { onShown(id); } catch (e) { /* the page's own business */ } }
      L.shown = newestLine(j.lines || []);
      L.got = L.shown;
      look(id, token, L.shown);
    }).catch(function () { if (L.token === token && L.id === id) { L.opening = 0; setThread(function (old) { return old && old.id === id && !old.loading ? old : { id: id, failed: true, chat: null, members: [], lines: [], about: null, more: false }; }); schedule(id, token); } });
  }

  // the store asks for a conversation (an alert, the list) or for the list
  useEffect(function () {
    if (!s.panel) { keepFailed(live.current.id); stopLooking(); return; }
    if (box.fill) { var f = box.fill; box.fill = null; keepFailed(live.current.id); openNew(f.slot, f); return; } // v55.83-AKM
    if (s.want && live.current.id === s.want && !carry.current && !unsent.current[s.want]) { setView('thread'); return; } // it already shows: what is typed stays
    if (s.want) { openThread(s.want, false); } else { keepFailed(live.current.id); stopLooking(); setView('list'); loadMyChats(true); }
  }, [s.wantN, s.panel]); // eslint-disable-line react-hooks/exhaustive-deps

  // v55.83-ALP: the side that opened by itself, and that nobody touched, goes when the person opens something; it comes again when they are finished
  var quietHere = useQuiet(); var heldHere = useHeld('messages') || quietHere; // v55.83-AMQ: nothing opens by itself over the one list
  useEffect(function () { if (heldHere && s.panel && box.bySelf) { closeChatsPanel(); box.sideUp = box.sideWas || 0; } }, [heldHere, s.panel]);
  // v55.83-AJF: something new came: the side opens by itself, on the list, where it blinks (never inside the conversation: that would count
  // as opened). Not while the person types, and not on a phone, where the side would cover everything: there the Messages tab blinks.
  var [sideN, setSideN] = useState(0);
  useEffect(function () {
    var top = newsTop((s.list || []).filter(function (r) { return !onTheList(r.last_line_at); }), { nowMs: Date.now(), off: box.off, showing: box.showing }); // v55.83-AMQ: what the one list had already does not open the side
    if (!signedIn || !s.ready || !(top > box.sideUp)) { return undefined; }
    if (s.panel) { box.sideUp = top; return undefined; }
    if (heldHere) { return undefined; } // v55.83-ALP: never over what the person opened; it comes when they are finished there
    if (typeof window !== 'undefined' && window.innerWidth < CHAT_SIDE_MIN_PX) { return undefined; }
    var wait = CHAT_BOX_TYPING_MS - (Date.now() - box.typedAt);
    if (wait > 0) { var t = setTimeout(function () { setSideN(function (k) { return k + 1; }); }, wait + 50); return function () { clearTimeout(t); }; }
    box.sideWas = box.sideUp; box.sideUp = top; openChatsPanel(); box.bySelf = true;
    return undefined;
  }, [s.at, s.panel, s.ready, sideN, heldHere]); // eslint-disable-line react-hooks/exhaustive-deps

  // what is on the screen counts as read, and the newest line is kept in view
  var shownTop = thread && view === 'thread' ? newestLine(thread.lines) : 0;
  useEffect(function () {
    if (!shownTop) { return; }
    live.current.shown = shownTop;
    try { if (endRef.current && endRef.current.scrollIntoView) { endRef.current.scrollIntoView({ block: 'end' }); } } catch (e) { /* no scroll */ }
  }, [shownTop, pending]);
  // opened at one message: it stands in the middle with a gold frame. Older than what was read: the lines before it are read first.
  var oldest = shownTop ? Number((thread.lines[0] || {}).id) || 0 : 0;
  useEffect(function () {
    var a = box.atLine; if (!a || !shownTop || a.id !== thread.id) { return; }
    if (thread.lines.some(function (l) { return l && Number(l.id) === a.line; })) {
      box.atLine = null; setAtLine(a.line);
      try { var el = document.querySelector('[data-hub-chats="lines"] [data-line="' + a.line + '"]'); if (el && el.scrollIntoView) { el.scrollIntoView({ block: 'center' }); } } catch (e) { /* no scroll */ }
    } else if (thread.more && a.looks++ < 40) { earlier(); } else { box.atLine = null; }
  }, [shownTop, oldest, s.wantN, thread && thread.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // v55.83-AMD: a quote was pressed: its message comes to the middle and is marked for a moment
  useEffect(function () {
    if (!jump) { return undefined; }
    try { var el = document.querySelector('[data-hub-chats="lines"] [data-line="' + jump.line + '"]'); if (el && el.scrollIntoView) { el.scrollIntoView({ block: 'center' }); } } catch (e) { /* no scroll */ }
    setFlash(jump.line);
    var t = setTimeout(function () { setFlash(0); }, QUOTE_MARK_MS);
    return function () { clearTimeout(t); };
  }, [jump]);
  // v55.83-AJF: "Open and reply" on a message box: the conversation is there, so the person can type at once
  var readyId = view === 'thread' && thread && thread.chat ? thread.id : null;
  useEffect(function () {
    if (!readyId || !box.typeIn) { return; }
    var mine = box.typeIn === readyId; box.typeIn = null;
    try { var el = mine && document.querySelector('[data-hub-chats="panel"] [data-hub-chats="text"]'); if (el && el.focus) { el.focus(); } } catch (e) { /* they press the text box */ }
  }, [readyId]);
  useEffect(function () { return function () { stopLooking(); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Escape closes the panel (nothing typed is lost: the conversation keeps its box until another one is opened)
  useEffect(function () {
    if (!s.panel || typeof window === 'undefined') { return undefined; }
    var esc = function (e) { if (e && e.key === 'Escape') { closeChatsPanel(); } };
    window.addEventListener('keydown', esc);
    return function () { window.removeEventListener('keydown', esc); };
  }, [s.panel]);

  // Is the person at the screen? Every key, tap or mouse move on the Hub is noted (only the time). Coming back after being away
  // looks at the open conversation at once; the Hub going out of sight says "it is no longer on my screen".
  useEffect(function () {
    if (!signedIn || !myId || typeof window === 'undefined') { return undefined; }
    var touched = function () {
      var L = live.current; var now = Date.now();
      var wasAway = now - L.input >= CHAT_IDLE_MS;
      L.input = now;
      if (wasAway && L.id && L.looking !== L.token && visible()) { if (L.timer) { clearTimeout(L.timer); L.timer = null; } look(L.id, L.token); }
    };
    var hidden = function () {
      var L = live.current;
      if (!visible()) { tellLeft(L.id, true); return; }
      L.input = Date.now(); // the person brought the Hub back in front of them
      if (L.id && L.looking !== L.token) { if (L.timer) { clearTimeout(L.timer); L.timer = null; } look(L.id, L.token); } // back in sight: look at once
    };
    var kinds = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
    kinds.forEach(function (k) { window.addEventListener(k, touched, { passive: true }); });
    document.addEventListener('visibilitychange', hidden);
    return function () { kinds.forEach(function (k) { window.removeEventListener(k, touched); }); document.removeEventListener('visibilitychange', hidden); };
  }, [signedIn, myId]); // eslint-disable-line react-hooks/exhaustive-deps

  // v55.83-AKF: the box of an agreement that waits for me; one that was put off comes back by itself
  var ask = signedIn && myId && s.more ? askInFront(Date.now()) : null;
  var askAt = signedIn && myId && s.more && !ask ? askNextAt(Date.now()) : 0;
  var [, setAskTick] = useState(0); var [signed, setSigned] = useState(null); // v55.83-AKQ: the agreement I just answered, until I press OK
  useEffect(function () {
    if (!askAt) { return undefined; }
    var t = setTimeout(function () { setAskTick(function (k) { return k + 1; }); }, Math.max(0, askAt - Date.now()) + 50);
    return function () { clearTimeout(t); };
  }, [askAt]);
  var cameFor = useRef(0); // v55.83-ALI
  useEffect(function () {
    if (!from) { cameFor.current = 0; } else if (s.panel || ask || signed) { cameFor.current = from; } else if (cameFor.current === from) { cameFor.current = 0; onLeft(); }
  });

  var goRecord = function (open, v) { if (from) { cameFor.current = 0; onLeft(true); } if (typeof window !== 'undefined' && window.innerWidth < CHAT_SIDE_MIN_PX) { closeChatsPanel(); } open(v); };

  // (these stand before the line below: a screen that is not there yet must run the same hooks)
  // v55.83-ALP — what the person is in here: a conversation, something they write, one agreement or one answer of the search. Not the list alone.
  var on = !!signedIn && !!myId && !!s.ready; var plain = view === 'list' && s.more;
  var inHere = !on || !s.panel ? null : view === 'thread' && thread ? thread.id : view !== 'list' ? view : s.want ? s.want : plain && tab === 'agreements' && ag.show ? 'agreement ' + ag.show.id : plain && find.active && find.view ? 'found' : null;
  useEffect(function () { nowOpen('messages', inHere); }, [inHere]);
  // and the agreement they asked for, until it is answered, put off or closed
  var askedFor = !on ? null : signed && signed.who === myId ? 'signed' : ask && box.askFront === ask.id ? ask.id : null;
  useEffect(function () { nowOpen('agreement', askedFor); }, [askedFor]);
  // what waits here, for the strip: one for a conversation, however many messages it has
  var boxesDue = on ? boxesToShow(box.boxes, { nowMs: Date.now(), later: box.later, done: box.done, held: box.held, off: box.off, showing: box.showing }) : [];
  var chatsDue = []; boxesDue.filter(function (b) { return b.problem; }).concat(boxesDue).forEach(function (b) { if (b.chat !== box.front && b.chat !== s.want && !chatsDue.some(function (x) { return x.chat === b.chat; })) { chatsDue.push(b); } });
  var chat1 = chatsDue[0]; var ask1 = (on ? asksDue(Date.now()) : []).filter(function (a) { return !ask || a.id !== ask.id; });
  useWaits('messages', chatsDue.length, chat1 ? (chat1.problem ? 'Problem' : 'Message') + ' from ' + (nameOf(chat1.from) || 'someone') + (chat1.subject ? ': ' + chat1.subject : '') : '', !!chat1 && !!chat1.problem, function () { box.front = chat1.chat; tell(); });
  useWaits('agreements', ask1.length, ask1[0] ? ask1[0].ended ? 'Agreement: ' + (ask1[0].subject || '') : (nameOf(ask1[0].by) || 'Somebody') + ' asks you to agree: ' + (ask1[0].subject || '') : '', false, function () { askNow(ask1[0]); });
  if (!signedIn || !myId || !s.ready) { return null; }

  // words that did not go out: in the box when their conversation shows, else kept for it
  var putBack = function (id, u) {
    if (live.current.id !== id) { keepUnsent(id, u); return; }
    setText(function (now) { return wordsBack(now, u.text); }); setError(u.error || ''); setNote(u.note || '');
  };
  // v55.83-AMG: the urgent messages of this conversation that wait for my answer and are on the screen. null = not known: then the Hub goes by what I saw
  var urgentHere = function (t) {
    if (!t || !Array.isArray(t.urgent)) { return null; }
    var all = t.urgent.filter(function (u) { return u && u.on && u.people.indexOf(low(myId)) !== -1 && !(low(myId) in (u.done || {})) && !urgentIsOver(u.line); }).map(function (u) { return Number(u.line); }).concat(urgentLinesOf(t.id));
    return all.filter(function (n, i) { return all.indexOf(n) === i && t.lines.some(function (l) { return l && Number(l.id) === n; }); });
  };
  // who in this conversation must answer when I mark a message urgent
  var askIn = function (chat) { return people.filter(function (u) { return ((chat && chat.people) || []).some(function (x) { return low(x) === u.id; }) && mayAsk(u.id); }).map(function (u) { return u.id; }); };
  var restOf = function (chat, ids) { return people.filter(function (u) { return ((chat && chat.people) || []).some(function (x) { return low(x) === u.id; }) && ids.indexOf(u.id) === -1; }).length; };
  var markUrgent = function (line, what) {
    var at = live.current.id; if (!at || urging) { return; }
    setUrging(Number(line.id)); setError('');
    var failed = function (why) { setUrging(0); if (live.current.id === at) { setError(why || 'This could not be saved. Check the internet connection and press it again.'); } };
    Promise.resolve().then(function () { return callRef.current({ action: 'urgent', id: at, line: line.id, what: what }); }).then(function (j) {
      if (!j || !j.ok) { failed(j && j.error); return; }
      setUrging(0);
      if (j.urgent) { setThread(function (old) { return old && old.id === at ? Object.assign({}, old, { urgent: j.urgent }) : old; }); }
      if (live.current.id === at && live.current.looking !== live.current.token) { live.current.lastHere = 0; look(at, live.current.token); }
    }).catch(function () { failed(''); });
  };
  var send = function () {
    var words = cleanLine(text); var with_ = thread && thread.id ? tray.ready(thread.id) : null; // null: a file is still on its way, or did not go up
    if (!with_ || (!words && !with_.length) || busy || working.current) { return; }
    var id = thread.id;
    var body = bodyWithFiles(words, with_); var paths = with_.map(function (x) { return x.path; });
    working.current = true;
    // the same words sent again in the same conversation (the answer was lost) carry the same key: the Hub saves them once
    var before = sendTry.current;
    var to = answers[id] || null; // v55.83-AMD: the message it answers; the same words to another message are another send
    var tried = keyForSend(before, id + '|' + body + (to ? '|re ' + to.id : '') + (paths.length ? '|' + paths.join('|') : ''), Date.now());
    tried.quote = to ? to.id : 0; tried.body = body; tried.words = words; tried.paths = paths; tried.sizes = with_.map(function (x) { return x.size; });
    tried.after = before && before.key === tried.key ? before.after : newestLine(thread.lines); // the line, if it was saved after all, is newer than this one
    var urge = !!hurry[id] && askIn(thread.chat).length > 0; var must = urgentHere(thread); tried.urgent = urge; // v55.83-AMG
    sendTry.current = tried;
    var key = tried.key;
    // it did not go through: the words go back in the box of THIS conversation, never of another one that was opened meanwhile
    var notSent = function (why) {
      var shows = nowRef.current.thread;
      if (shows && shows.id === id && myLine(shows.lines, body, tried.after, tried.sizes)) { sendTry.current = null; tray.sent(id, paths); return; } // it was sent after all: it already shows in the conversation
      if (to) { setAnswers(function (old) { if (old[id]) { return old; } var n = Object.assign({}, old); n[id] = to; return n; }); } // unless another one was chosen meanwhile
      putBack(id, { text: words, error: why, tried: tried });
    };
    box.liveAt = Date.now();
    setBusy(true); setError(''); setNote(''); setPendingTo(to); if (to) { answerTo(id, null); } setPending(body); setText('');
    Promise.resolve().then(function () { return callRef.current(Object.assign({ action: 'say', id: id, text: words, key: key, seen: live.current.id === id ? seenUpTo() : 0 }, to ? { quote: to.id } : {}, with_.length ? { files: with_ } : {}, urge ? { urgent: true } : {}, must && must.length ? { box: must } : {})); }).then(function (j) {
      working.current = false; setBusy(false); setPending(''); setPendingTo(null);
      if (j && j.ok && j.line) {
        sendTry.current = null; tray.sent(id, paths);
        urgentOver(j.answered); if (urge) { hurryOn(id, false); }
        if (live.current.id === id && (j.urgent_failed || (must && must.length && (j.answer_failed || !isAnswer(j.line))))) { setNote(must && must.length && j.answer_failed ? 'Your message was sent, but the Hub could not note it as your answer to the urgent one. Please answer that one again.' : j.urgent_failed ? 'Your message was sent, but it is not marked urgent yet. Press "Make urgent" under it.' : 'Your message was sent. The urgent one still needs an answer in words, or a file.'); }
        live.current.lastNew = Date.now();
        setThread(function (old) { return old && old.id === id ? Object.assign({}, old, { lines: mergeLines(old.lines, [j.line]), chat: old.chat ? Object.assign({}, old.chat, j.reopened ? { closed_at: null, closed_by: null } : {}) : old.chat }) : old; });
        if (live.current.id === id && live.current.looking !== live.current.token) { look(id, live.current.token); }
        loadMyChats(true);
        return;
      }
      if (j && j.why === 'other_open' && j.other) {
        var there = 'You already have an open conversation with the same people. It is opened here: press Send to put your line in it.' + (to ? ' The message you replied to stays in the closed one, so say what it is about.' : '');
        tray.move(id, String(j.other).toLowerCase()); if (urge) { hurryOn(id, false); hurryOn(String(j.other).toLowerCase(), true); }
        if (live.current.id === id) { carry.current = { text: words, note: there }; openChatHere(j.other); } else { putBack(String(j.other).toLowerCase(), { text: words, error: '', note: there }); }
        return;
      }
      notSent((j && j.error) || 'Your line could not be sent. Try again.');
    }).catch(function () { working.current = false; setBusy(false); setPending(''); setPendingTo(null); notSent('Your line could not be sent. Check the internet connection and try again.'); });
  };
  var closeIt = function () {
    if (!thread || !thread.id || busy || working.current) { return; }
    var id = thread.id;
    working.current = true;
    setBusy(true); setError('');
    Promise.resolve().then(function () { return callRef.current({ action: 'close', id: id }); }).then(function (j) {
      working.current = false; setBusy(false);
      if (j && j.ok) {
        setThread(function (old) { return old && old.id === id && old.problem && !old.problem.solved && (box.boss || old.problem.by === String(myId).toLowerCase()) ? Object.assign({}, old, { problem: Object.assign({}, old.problem, { solved: { at: new Date().toISOString(), by: String(myId).toLowerCase(), how: 'writer' } }) }) : old; }); // v55.83-AKO: the one who wrote about it closing it = solved
        if (live.current.id === id && live.current.looking !== live.current.token) { look(id, live.current.token); } loadMyChats(true); return;
      }
      if (live.current.id === id) { setError((j && j.error) || 'The conversation could not be closed. Try again.'); }
    }).catch(function () { working.current = false; setBusy(false); if (live.current.id === id) { setError('The conversation could not be closed. Check the internet connection and try again.'); } });
  };
  var earlier = function () {
    if (!thread || !thread.id || !thread.lines.length) { return; }
    var id = thread.id; var first = Number(thread.lines[0].id) || 0;
    Promise.resolve().then(function () { return callRef.current({ action: 'open', id: id, before: first }); }).then(function (j) {
      if (j && j.ok) { setThread(function (old) { return old && old.id === id ? Object.assign({}, old, { lines: mergeLines(j.lines || [], old.lines), more: !!j.more }) : old; }); }
    }).catch(function () { /* the button stays: press again */ });
  };
  // v55.83-AMD — Reply on one message: it stands above the box, and the person can type at once
  var replyHere = function (line) {
    answerTo(thread.id, quoteOf(line));
    try { var el = document.querySelector('[data-hub-chats="panel"] [data-hub-chats="text"]'); if (el && el.focus) { el.focus(); } } catch (e) { /* they press the text box */ }
  };
  // A quote was pressed. Is its message further back than what is on the screen, the messages in between are read first; what does not work is said.
  var goToLine = function (line) {
    if (!thread || !thread.id || seeking.current) { return; }
    var at = thread.id; var token = live.current.token; var has = function (list) { return list.some(function (l) { return !!l && Number(l.id) === Number(line); }); };
    if (has(shownLines(thread.lines))) { setJump({ chat: at, line: Number(line) }); return; }
    var got = []; var first = Number((thread.lines[0] || {}).id) || 0; var more = !!thread.more; var looks = 0;
    var step = function () {
      if (!more || first <= Number(line) || looks++ >= QUOTE_PAGES) { return Promise.resolve(true); }
      return callRef.current({ action: 'open', id: at, before: first }).then(function (j) {
        if (!j || !j.ok) { return false; }
        got = mergeLines(j.lines || [], got); var top = Number(((j.lines || [])[0] || {}).id) || 0; more = !!j.more && top > 0; first = top || first;
        return step();
      });
    };
    var end = function (ok) {
      seeking.current = false;
      if (live.current.id !== at || live.current.token !== token) { return; } // the person went on to something else
      if (got.length) { setThread(function (old) { return old && old.id === at ? Object.assign({}, old, { lines: mergeLines(got, old.lines), more: old.lines.length && Number(old.lines[0].id) < first ? old.more : more }) : old; }); }
      var there = has(shownLines(got));
      setNote(there ? '' : !ok ? 'That message could not be opened right now. Press it again.' : more && first > Number(line) ? 'That message is too far back to open from here. Find it with the search on top of Messages.' : 'That message is not in this conversation any more.');
      if (there) { setJump({ chat: at, line: Number(line) }); }
    };
    seeking.current = true; setNote('Looking for that message…');
    Promise.resolve().then(step).then(end).catch(function () { end(false); });
  };
  var start = function () {
    var ids = Object.keys(picked).filter(function (k) { return picked[k]; });
    var mySlot = slotRef.current; var typed = cleanLine(newText); var body = withTail(typed, (auto.current[mySlot] || {}).tail); var with_ = tray.ready(mySlot);
    var subject = s.more ? cleanSubject(newSubject) : '';
    if (!ids.length || !with_ || (!body && !with_.length) || busy || (s.more && !subject) || working.current) { return; }
    var mark = ids.filter(mayMark); var isProblem = prob.on && (s.boss || mark.length > 0); // v55.83-AKO
    var resp = isProblem ? whoIsResponsible(mark, prob.who) : null; if (isProblem && !resp.length) { return; }
    working.current = true; var urge = !!hurry[mySlot] && ids.some(mayAsk); // v55.83-AMG
    startTry.current = keyForSend(startTry.current, ids.slice().sort().join(',') + '|' + (subject ? subject + '|' : '') + body + with_.map(function (x) { return '|' + x.path; }).join(''), Date.now(), CHAT_KEPT_KEY_MS);
    var startKey = startTry.current.key;
    var onNewView = function () { return box.panel && viewRef.current === 'new' && slotRef.current === mySlot; };
    var notStarted = function (why) { if (onNewView()) { setError(why); } else { keepUnsent(mySlot, { text: typed, error: why }); } }; // the people and the words are still in New conversation
    setBusy(true); setError('');
    Promise.resolve().then(function () { return callRef.current(Object.assign({ action: 'start', people: ids, text: body, key: startKey }, subject ? { subject: subject } : {}, resp ? { problem: resp } : {}, with_.length ? { files: with_ } : {}, urge ? { urgent: true } : {})); }).then(function (j) {
      working.current = false; setBusy(false);
      if (j && j.ok && j.id) { if (j.problem_failed && onNewView()) { carry.current = { text: '', note: 'Your message was sent, but it is not marked as a problem yet. Press "This is a problem" on top.' }; } else if (j.urgent_failed && onNewView()) { carry.current = { text: '', note: 'Your message was sent, but it is not marked urgent yet. Press "Make urgent" under it.' }; } hurryOn(mySlot, false); startTry.current = null; tray.sent(mySlot, with_.map(function (x) { return x.path; })); tray.move(mySlot, String(j.id).toLowerCase()); /* pasted while it was starting: it belongs to this conversation, not to the next new one */ var shows = onNewView(); slotSent(mySlot); loadMyChats(true); if (shows) { openChatHere(j.id); } return; } // never away from another conversation that was opened meanwhile
      notStarted((j && j.error) || 'The conversation could not be started. Try again.');
    }).catch(function () { working.current = false; setBusy(false); notStarted('The conversation could not be started. Check the internet connection and try again.'); });
  };
  function openNew(which, fill) { var at = isNew(which) ? which : 'new'; var u = takeUnsent(at); goSlot(at, fill); setError(u ? u.error : ''); setView('new'); stopLooking(); }
  // v55.83-AKM — Acknowledge inside the conversation: the sender sees it, and for the work grade it is an answer
  var ackHere = function (line) {
    var at = live.current.id; if (!at || acking) { return; }
    setAcking(true); setError('');
    var failed = function (why) { setAcking(false); if (live.current.id === at) { setError(why || 'This could not be saved. Check the internet connection and press Acknowledge again.'); } };
    Promise.resolve().then(function () { return callRef.current({ action: 'ack', id: at, line: line.id }); }).then(function (j) {
      if (!j || !j.ok) { failed(j && j.error); return; }
      setAcking(false);
      setThread(function (old) { return old && old.id === at ? Object.assign({}, old, { marks: (old.marks || []).concat([{ chat_id: at, person_id: String(myId).toLowerCase(), kind: 'acked', line: Number(line.id), from: 0, at: new Date().toISOString() }]) }) : old; });
      loadMyChats(true);
    }).catch(function () { failed(''); });
  };
  // A ticket made of a message (Max 27 Dec 2026). The Hub makes the ticket and ties it to the message in one go.
  var writeTicket = function (line) {
    var chat = thread.chat; var there = (chat.people || []).map(low); var by = low(line.person_id);
    var named = function (id) { return { id: id, name: nameOf(id) || 'Someone' }; };
    var inIt = there.filter(function (p) { return p !== low(myId) && people.some(function (u) { return u.id === p; }); }); // only who still works in the Hub
    setTicketing(Object.assign({ chat: thread.id, line: Number(line.id), from: by === low(myId) ? '' : nameOf(by) || 'Someone', title: firstTitle(chat.subject, wordsOfLine(line)), text: wordsOfLine(line), who: firstFor(inIt, myId),
      people: inIt.map(named).concat([named(low(myId))]), team: people.filter(function (u) { return there.indexOf(u.id) === -1; }), files: (line.files || []).length }, ticketKept.current[thread.id + '|' + line.id] || {}));
    setTicketWrong(''); setView('ticket'); keepFailed(live.current.id); stopLooking();
  };
  // A reminder or a meeting in the calendar, made of a message: the same way. The words, the people and my own clock stand there already.
  var writeEvent = function (line, what) {
    var chat = thread.chat; var there = (chat.people || []).map(low); var by = low(line.person_id); var id = thread.id + '|' + line.id + '|' + what;
    var inIt = there.filter(function (p) { return p !== low(myId) && people.some(function (u) { return u.id === p; }); });
    setPlanning(Object.assign({ chat: thread.id, line: Number(line.id), what: what, from: by === low(myId) ? '' : nameOf(by) || 'Someone', title: firstTitle(chat.subject, wordsOfLine(line)), text: wordsOfLine(line), date: '', time: what === 'reminder' ? FIRST_TIME : '', clock: hereClock(), place: '',
      who: firstPeople(what, inIt, myId), people: [{ id: low(myId), name: nameOf(low(myId)) || 'Me' }].concat(inIt.map(function (p) { return { id: p, name: nameOf(p) || 'Someone' }; })), team: people.filter(function (u) { return there.indexOf(u.id) === -1 && u.id !== low(myId); }) }, ticketKept.current[id] || {}));
    setTicketWrong(''); setView('event'); keepFailed(live.current.id); stopLooking();
  };
  var makeEvent = function (f) {
    if (!planning || working.current) { return; }
    var w = planning; var id = w.chat + '|' + w.line + '|' + w.what;
    var body = { action: 'event_make', id: w.chat, line: w.line, what: w.what, title: cleanLine(f.title), text: f.text, date: f.date, time: f.time, clock: f.clock, people: f.people, place: f.place };
    ticketTry.current = keyForSend(ticketTry.current, JSON.stringify(body), Date.now(), CHAT_KEPT_KEY_MS);
    var here = function () { return box.panel && viewRef.current === 'event' && onEventForm.current === id; };
    var failed = function (why) { working.current = false; setTicketBusy(false); if (here()) { setTicketWrong(why); } };
    working.current = true; setTicketBusy(true); setTicketWrong('');
    Promise.resolve().then(function () { return callRef.current(Object.assign({ key: ticketTry.current.key }, body)); }).then(function (j) {
      if (!j || !j.ok) { failed((j && j.error) || 'It could not be saved. Try again.'); return; }
      working.current = false; setTicketBusy(false); ticketTry.current = null; delete ticketKept.current[id];
      if (here()) { setPlanning(null); if (j.already) { carry.current = { text: '', note: 'Somebody made a meeting of this message already. No second one was made.' }; } openChatHere(w.chat, w.line); }
    }).catch(function () { failed('It could not be saved. Check the internet connection and press the button again.'); });
  };
  var makeTicket = function (f) {
    if (!ticketing || working.current) { return; }
    var w = ticketing; var body = { action: 'ticket_make', id: w.chat, line: w.line, title: cleanLine(f.title), text: f.text, who: f.who[0], more: f.who.slice(1), due: f.due || null, level: f.level, only: f.only === true, files: f.files === true };
    ticketTry.current = keyForSend(ticketTry.current, JSON.stringify(body), Date.now(), CHAT_KEPT_KEY_MS);
    var here = function () { return box.panel && viewRef.current === 'ticket' && onTicketForm.current === w.chat + '|' + w.line; };
    var failed = function (why) { working.current = false; setTicketBusy(false); if (here()) { setTicketWrong(why); } };
    working.current = true; setTicketBusy(true); setTicketWrong('');
    Promise.resolve().then(function () { return callRef.current(Object.assign({ key: ticketTry.current.key }, body)); }).then(function (j) {
      if (!j || !j.ok) { failed((j && j.error) || 'The ticket could not be saved. Try again.'); return; }
      working.current = false; setTicketBusy(false); ticketTry.current = null; delete ticketKept.current[w.chat + '|' + w.line];
      if (here()) { setTicketing(null); if (j.already) { carry.current = { text: '', note: 'Somebody made a ticket of this message already: ' + j.number + '. No second one was made.' }; } else if (j.alone) { carry.current = { text: '', note: 'Ticket ' + j.number + ' is made, but only for the first person. The others could not be added: press Open ticket and add them there.' }; } openChatHere(w.chat, w.line); }
    }).catch(function () { failed('The ticket could not be saved. Check the internet connection and press Create ticket again.'); });
  };
  // v55.83-AKO — it is a problem, it is solved, it is not: the Hub writes it down and the strip on top follows
  var markProblem = function (what, who, was) { // v55.83-AME: who = everybody who is responsible, was = the ones the screen showed
    var at = live.current.id; if (!at || marking) { return; }
    setMarking(true); setError('');
    var failed = function (why) { setMarking(false); if (live.current.id === at) { setError(why || 'This could not be saved. Check the internet connection and press it again.'); } };
    Promise.resolve().then(function () { return callRef.current(Object.assign({ action: 'problem', id: at, what: what, seen: seenUpTo() }, who ? { people: who, person: who[0], was: was || [] } : {})); }).then(function (j) {
      if (!j || !j.ok) { failed(j && j.error); return; }
      setMarking(false);
      setThread(function (old) { return old && old.id === at ? Object.assign({}, old, { problem: j.problem }, j.line ? { lines: mergeLines(old.lines, [j.line]), chat: old.chat ? Object.assign({}, old.chat, { closed_at: null, closed_by: null }) : old.chat } : {}) : old; });
      if (live.current.id === at && live.current.looking !== live.current.token) { look(at, live.current.token); }
      loadMyChats(true);
    }).catch(function () { failed(''); });
  };
  var toList = function () { keepFailed(live.current.id); openChatsPanel(); setError(''); setNote(''); };
  // v55.83-AMF — it was deleted: the message becomes the small note at once, a whole conversation leaves the screen
  var wasRemoved = function (t, j) {
    setRemoving(null);
    if (t.line) { setThread(function (old) { return old && old.id === t.chat ? Object.assign({}, old, { lines: withRemoved(old.lines, [t.line]) }, j && j.problem ? { problem: null } : {}) : old; }); }
    else if (live.current.id === t.chat) { chatIsGone(t.chat); toList(); }
    loadMyChats(true);
  };

  // v55.83-AKF — a subject was saved (or not: null): the list and the conversation on the screen follow at once
  var named = function (id) { return function (words) {
    setNaming(function (n) { return n === id ? null : n; }); // the box of another conversation stays
    if (words === null) { return; }
    setThread(function (old) { return old && old.id === id && old.chat ? Object.assign({}, old, { chat: Object.assign({}, old.chat, { subject: words }) }) : old; });
    if (live.current.id === id && live.current.looking !== live.current.token) { look(id, live.current.token); }
    loadMyChats(true);
  }; };
  var nameBox = function (id, start) { return <SubjectBox key={id} id={id} start={start} call={function (b) { return callRef.current(b); }} onDone={named(id)} onOther={function (v) { setNaming(null); openChatHere(v); }} />; };
  var everybody = people.concat((Array.isArray(teamUsers) ? teamUsers : []).filter(function (u) { return u && u.id && u.id !== myId && (u.active === false || u.active === null) && String(u.name || '').trim(); }).map(function (u) { return { id: String(u.id).toLowerCase(), name: String(u.name).trim(), left: true }; }));
  var finding = s.more && view === 'list' && find.active;
  var agreeing = s.more && view === 'list' && tab === 'agreements';
  var side = (finding || agreeing) && find.wide; // the list on the left, what was pressed on the right
  var askWaits = box.asks.filter(function (a) { return a && !a.ended && box.askDone[a.id] !== true; }).length;
  var askOff = function (id) { if (box.askUp === id) { box.askUp = null; } if (box.askFront === id) { box.askFront = null; } }; // never another one that came meanwhile
  var askOver = function (id) { box.askDone[id] = true; askOff(id); agreeChanged(); };
  var answered = function (id, done) { askOver(id); setSigned(done ? Object.assign({ who: myId }, done) : null); }; // v55.83-AKQ: then the box says who agreed and when
  // an answer that comes back when somebody else is signed in on this page is not theirs: nothing is done with it
  var doCall = function (b) { var c = box.call; return callRef.current(b).then(function (j) { return box.call === c ? j : new Promise(function () {}); }); };
  var agreeChanged = function () { box.agreeN++; tell(); loadMyChats(true); };
  var openAgreement = function (id) { setTab('agreements'); find.clear(); ag.open(id); if (view !== 'list') { toList(); } };
  // write one: from a conversation (line = the message its words come from), or a new version of an older one. from = 'list': it was started
  // in the Agreements tab, and Back goes there. v55.83-AKL: in a closed conversation it can go in the open ones of the same people
  // copy = one of mine that is in the wrong conversation: its words are filled in here, and it is removed there once this one is sent
  // edit = one of mine that nobody agreed to yet (v55.83-AKQ): what is typed here takes its place
  var alongFiles = function (a) { return ((a && a.attached && a.attached.files) || []).map(function (f, i) { return { of: a.id, n: i, name: f.name, size: f.size }; }); };
  var alongOf = function (a, what, part) { return ((a && a.attached && a.attached[what]) || []).map(function (x) { return x[part]; }); };
  var writeAgreement = function (chat, line, old, from, copy, edit) {
    if (edit) { copy = edit; }
    var homes = !chat.closed_at || old || edit ? [] : openHomes(s.list, chat).map(function (r) {
      var when = ''; try { when = !r.closed && fmtWhen && r.last_line_at ? fmtWhen(r.last_line_at) : ''; } catch (e) { when = ''; }
      return { id: r.id, title: r.subject || 'No subject', note: r.closed ? 'Closed. It opens again.' : 'Open' + (when ? ' · last message ' + when : '') };
    });
    var there = (chat.people || []).filter(function (p) { return String(p).toLowerCase() !== String(myId).toLowerCase(); }).map(function (p) { return people.filter(function (u) { return u.id === String(p).toLowerCase(); })[0]; }).filter(Boolean);
    var slot = String(chat.id) + '|' + (old ? old.id : edit ? 'edit' + edit.id : copy ? 'copy' + copy.id : line ? line.id : ''); var kept = agreeKept.current[slot] || {};
    var named = old || edit; var asks = named ? there.filter(function (u) { return (named.people || []).some(function (p) { return String(p).toLowerCase() === u.id; }); }).map(function (u) { return u.id; }) : []; var must = old || (edit && edit.replacesId) ? asks : [];
    setWriting({ slot: slot, chat: String(chat.id), homes: homes, home: kept.home || null, from: from || null, copied: copy && !edit ? { id: copy.id, subject: copy.subject } : null, edits: edit ? { id: edit.id, again: edit.approved > 0 } : null, title: chatTitle(chat, myId, nameOf), people: there, must: must, picked: kept.picked || (named ? asks : there.map(function (u) { return u.id; })), line: line ? line.id : null, replaces: old ? { id: old.id, number: old.number, subject: old.subject } : edit && edit.replacesId ? { id: edit.replacesId, number: edit.replaces, subject: edit.subject } : null,
      subject: kept.subject !== undefined ? kept.subject : old ? old.subject : copy ? copy.subject : String(chat.subject || ''), key: kept.key || null, words: kept.words !== undefined ? kept.words : old ? old.words : copy ? copy.words : line ? wordsOfLine(line) : '', belongs: kept.belongs !== undefined ? kept.belongs : old ? old.belongs : copy ? copy.belongs : '',
      kept: kept.kept || alongFiles(old || copy), links: kept.links || alongOf(old || copy, 'links', 'url'), invoices: kept.invoices || alongOf(old || copy, 'invoices', 'number'), link: kept.link || '', invoice: kept.invoice || '' }); // v55.83-AKS: what was attached to the older words comes along
    setView('agree'); keepFailed(live.current.id); stopLooking();
  };
  // v55.83-AKL — one of mine goes to another conversation: a = the agreement with its words. The conversation is chosen next; nothing is removed
  // before it is sent there, so its words are never lost on the way. here = the person is still where they pressed it.
  var moveAgreement = function (a, here) {
    if (!box.panel || !here) { return; }
    setCopying({ id: a.id, number: a.number, chat: String(a.chat), subject: a.subject, words: a.words, belongs: a.belongs || '', attached: a.attached });
    keepFailed(live.current.id); stopLooking(); setView('agree-pick');
  };
  // v55.83-AKQ — Edit: the form with its own words, in its own conversation. here() = the person is still where they pressed it.
  var editAgreement = function (a, here) {
    var stay = 'This agreement could not be opened to edit right now. Try again.';
    Promise.resolve().then(function () { return doCall({ action: 'open', id: a.chat }); }).then(function (j) {
      if (!box.panel || !here()) { return; }
      if (!j || !j.ok || !j.chat) { setError(stay); return; }
      writeAgreement(j.chat, null, null, viewRef.current === 'list' ? 'list' : null, null, a);
    }).catch(function () { if (box.panel && here()) { setError(stay); } });
  };
  // is this form still on the screen? Another one, another view or a closed panel is not disturbed by an answer that comes late
  var formShows = function (w) { return box.panel && viewRef.current === 'agree' && onForm.current === w.slot; };
  // a new version is written in the conversation of the older one: who is in it is asked from the Hub
  var newVersion = function (row) {
    return Promise.resolve().then(function () { return doCall({ action: 'open', id: row.chat }); }).then(function (j) {
      if (!box.panel || viewRef.current !== 'list' || paperOf.current !== row.id) { return true; } // the person went on to something else
      if (!j || !j.ok || !j.chat) { return false; }
      writeAgreement(j.chat, null, row); return true;
    }).catch(function () { return false; });
  };

  var count = chatsWithNew(s.list);
  var lostId = Object.keys(unsent.current)[0] || null;
  var lostNew = isNew(lostId);
  var lostRow = lostId ? (s.list || []).filter(function (r) { return r && r.id === lostId; })[0] : null;
  var others = (s.list || []).filter(function (r) { return r && r.news && !(thread && view === 'thread' && r.id === thread.id); }); // new, and not on the screen
  others = others.filter(function (r) { return !inHere || !chatsDue.some(function (b) { return b.chat === String(r.id).toLowerCase(); }); }); // those are on the strip
  // v55.83-ALD — the tab: it blinks while something waits for me, and pressing it opens what waits: my conversations, where the new ones
  // blink, or the agreement itself when nothing but an agreement waits
  var edge = tabState(s.list, box.asks, box.askDone, s.waits); // v55.83-ALW: its number = the lines of the list of what waits
  var pressTab = function () {
    if ((edge.news || (edge.waits && !edge.ask)) && tab === 'agreements') { setTab('chats'); ag.close(); }
    openChatsPanel(); if (edge.ask) { openAgreement(edge.ask.id); }
  };
  var touch = typeof window !== 'undefined' && ('ontouchstart' in window);
  // v55.83-AMO: a form over a conversation (a ticket, a meeting, an agreement) keeps the order; the list, and closing Messages, forget it
  if (!s.panel || view === 'list' || view === 'new') { walk.current = null; }
  else if (view === 'thread' && thread && box.list) { walk.current = keepWalk(walk.current, s.list, s.waits, thread.id); }
  var steps = view === 'thread' && thread ? walkAt(walk.current, thread.id) : null;
  var inner = null;
  if (s.panel) {
    var bodyView;
    if (view === 'new') {
      bodyView = <ChatNewView key={slot} people={people} picked={picked} text={newText} subject={newSubject} onSubject={s.more ? setNewSubject : null} busy={busy} error={error} problem={prob} onProblem={setProb} mayMark={mayMark} owner={s.boss} with_={auto.current[slot]}
        urgentTick={<UrgentTick on={!!hurry[slot]} onChange={function (v) { hurryOn(slot, v); }} who={people.filter(function (u) { return picked[u.id] && mayAsk(u.id); }).map(function (u) { return u.id; })} others={people.filter(function (u) { return picked[u.id] && !mayAsk(u.id); }).length} nameOf={nameOf} />}
        onToggle={function (id) { setPicked(function (p) { var n = Object.assign({}, p); n[id] = !n[id]; return n; }); }} onText={setNewText} onStart={start} onBack={toList}
        files={tray.of(slot)} canFiles={!!tray.ready(slot)} onAddFiles={function (l) { tray.add(slot, l); }} onRemoveFile={function (f) { tray.remove(slot, f); }} onAgainFile={function (f) { tray.again(slot, f); }} />;
    } else if (view === 'agree' && writing) {
      bodyView = <AgreementForm key={writing.slot} start={Object.assign({}, writing, agreeKept.current[writing.slot] || {})} call={doCall} onKeep={function (f) { agreeKept.current[writing.slot] = f; }} onBack={function () { if (writing.from === 'list') { toList(); } else { openChatHere(writing.chat); } }} onOther={openChatHere}
        files={tray.of('agree|' + writing.slot)} ready={tray.ready('agree|' + writing.slot)} onAddFiles={function (l) { tray.add('agree|' + writing.slot, l); }} onRemoveFile={function (f) { tray.remove('agree|' + writing.slot, f); }} onAgainFile={function (f) { tray.again('agree|' + writing.slot, f); }}
        onDone={function (j, asked, paths) { var here = formShows(writing); delete agreeKept.current[writing.slot]; tray.sent('agree|' + writing.slot, paths || []); agreeChanged();
          var stays = !j.stays ? '' : writing.copied ? 'Sent. But it could not be removed from the other conversation. Open it there and look: if it still waits, ' + (s.boss ? 'press Delete agreement.' : 'ask a super admin to delete it.') : 'Sent. But the older words could not be removed. Look at them in this conversation: if they still wait, ' + (s.boss ? 'press Delete agreement.' : 'ask a super admin to delete them.');
          var list = function (names) { return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]; }; // v55.83-AKQ: sent, or the same one was sent before
          var said = j.same && j.same.unchanged ? 'Nothing was changed, so nothing was sent.' : j.same ? (String(j.same.by).toLowerCase() === String(myId).toLowerCase() ? 'You' : nameOf(j.same.by) || 'Somebody') + ' asked this already' + (fmtWhen && j.same.at ? ', ' + fmtWhen(j.same.at) : '') + '. It was not sent again. ' + (!(j.same.waiting || []).length ? 'Everybody agreed to it.' : 'It waits for ' + list(j.same.waiting.map(function (p) { return String(p).toLowerCase() === String(myId).toLowerCase() ? 'you' : nameOf(p) || 'someone'; })) + '.') : (writing.edits ? 'Changed. ' : 'Sent. ') + list(asked || []) + (asked && asked.length === 1 ? ' is' : ' are') + ' asked to agree. / تم الإرسال';
          if (here) { setWriting(null); carry.current = { text: '', note: stays || said }; openChatHere(j.chat); } }}
        onFailed={function (why) { if (!formShows(writing)) { setAgreeLost({ writing: writing, wrong: why }); } }} />;
    } else if (view === 'event' && planning) {
      bodyView = <EventForm key={planning.chat + '|' + planning.line + '|' + planning.what} start={planning} me={myId} busy={ticketBusy} wrong={ticketWrong} onMake={makeEvent}
        onKeep={function (f) { ticketKept.current[planning.chat + '|' + planning.line + '|' + planning.what] = { title: f.title, text: f.text, date: f.date, time: f.time, clock: f.clock, place: f.place, who: f.people }; }}
        onBack={function () { openChatHere(planning.chat, planning.line); }} />;
    } else if (view === 'ticket' && ticketing) {
      bodyView = <TicketForm key={ticketing.chat + '|' + ticketing.line} start={ticketing} me={myId} busy={ticketBusy} wrong={ticketWrong} onMake={makeTicket} onKeep={function (f) { ticketKept.current[ticketing.chat + '|' + ticketing.line] = { title: f.title, text: f.text, who: f.who, due: f.due, level: f.level, only: f.only, withFiles: f.files }; }}
        onBack={function () { openChatHere(ticketing.chat, ticketing.line); }} />;
    } else if (view === 'removed' && s.boss) {
      bodyView = <RemovedList call={doCall} me={myId} nameOf={nameOf} fmtWhen={fmtWhen} onOpen={openChatHere} onChanged={function () { loadMyChats(true); }} onBack={toList} />;
    } else if (view === 'agree-pick') {
      bodyView = <AgreementPick rows={(s.list || []).filter(function (r) { return r && r.open && !(copying && String(r.id) === copying.chat); })} copy={copying} me={myId} nameOf={nameOf} onBack={toList} onNew={openNew}
        onPick={function (r) { writeAgreement({ id: r.id, people: r.people, subject: r.subject, closed_at: null }, null, null, 'list', copying); }} />;
    } else if (view === 'thread' && thread) {
      if (thread.gone || thread.failed || thread.loading || !thread.chat) {
        bodyView = (
          <div data-hub-chats="thread-wait" style={{ padding: 16 }}>
            <div style={{ font: '500 14px/1.5 ' + SANS, color: thread.gone ? C.amber : C.sub, marginBottom: 12 }}>{thread.removed ? <>{CHAT_GONE_WORDS.en} <span dir="rtl" lang="ar" style={{ font: '500 14px ' + AR }}>{CHAT_GONE_WORDS.ar}</span></> : thread.gone ? 'That conversation is not one of yours.' : thread.failed ? 'The conversation could not be read right now. It is tried again by itself.' : 'Reading the conversation…'}</div>
            <Btn mark="back" onClick={toList} ar="رجوع">Back to the list</Btn>
          </div>
        );
      } else {
        var inIt = people.filter(function (u) { return (thread.chat.people || []).some(function (x) { return String(x).toLowerCase() === u.id; }) && mayMark(u.id); });
        var askIds = askIn(thread.chat);
        bodyView = <ChatThreadView urgent={thread.urgent} askIds={askIds} onUrgent={askIds.length || (thread.urgent || []).some(function (u) { return u.by === low(myId); }) ? markUrgent : null} urging={urging}
          urgentTick={<UrgentTick on={!!hurry[thread.id]} onChange={function (v) { hurryOn(thread.id, v); }} who={askIds} others={restOf(thread.chat, askIds)} nameOf={nameOf} />} problemBox={thread.problem || (inIt.length && thread.problem === null) ? <ProblemStrip key={thread.id} problem={thread.problem} boss={s.boss || (!!thread.problem && thread.problem.by === String(myId || '').toLowerCase())} owner={s.boss} me={myId} nameOf={nameOf} fmtWhen={fmtWhen} people={inIt} busy={marking} onMark={markProblem} /> : null} chat={thread.chat} me={myId} nameOf={nameOf} fmtWhen={fmtWhen} lines={thread.lines} members={thread.members} marks={thread.marks} about={thread.about}
          open={!thread.chat.closed_at} more={thread.more} text={text} busy={busy} pending={pending} error={error} note={note} canEnter={!touch}
          onReply={replyHere} replyTo={answers[thread.id] || null} onReplyOff={function () { answerTo(thread.id, null); }} pendingTo={pendingTo} onQuote={goToLine} flash={flash}
          onRemove={s.boss ? function (l) { setNaming(null); setRemoving({ chat: thread.id, line: l ? Number(l.id) : 0 }); } : null} removing={s.boss && removing && removing.chat === thread.id ? removing.line : null}
          removeBox={s.boss && removing && removing.chat === thread.id ? <RemoveAsk key={removing.chat + '|' + removing.line} target={removing} call={doCall} stays={(thread.tickets || []).length + (thread.events || []).length > 0} onDone={wasRemoved} onNo={function () { setRemoving(null); }} /> : null}
          onText={setText} onSend={send} onClose={closeIt} onWindow={closeChatsPanel} onBack={toList} onEarlier={earlier} endRef={endRef} onAck={ackHere} acking={acking}
          tickets={thread.tickets} onTicket={thread.canTicket ? writeTicket : null} onTicketOpen={onTicket ? function (v) { goRecord(onTicket, v); } : null} problemOpen={!!thread.problem && !thread.problem.solved} atLine={atLine}
          events={thread.events} onEvent={thread.canEvent ? writeEvent : null} onEventOpen={onEvent || null}
          onOrder={onOrder ? function (v) { goRecord(onOrder, v); } : null}
          onBill={onBill ? function (v) { goRecord(onBill, v); } : null} onInvoice={onInvoice || null}
          files={tray.of(thread.id)} canFiles={!!tray.ready(thread.id)} onAddFiles={function (l) { tray.add(thread.id, l); }} onRemoveFile={function (f) { tray.remove(thread.id, f); }} onAgainFile={function (f) { tray.again(thread.id, f); }}
          onAgree={s.more ? function (l) { writeAgreement(thread.chat, l, null); } : null} agreeRow={s.more ? function (id) { return ag.by[String(id).toLowerCase()] || null; } : null} onAgreeOpen={openAgreement} onAgreeAnswer={function (row) { ag.read(row.id).then(function (j) { if (j && j.ok) { askNow(j.agreement); } else { openAgreement(row.id); } }).catch(function () { openAgreement(row.id); }); }}
          agreeCall={doCall} onAgreeChanged={agreeChanged} onAgreeMove={function (a) { moveAgreement(a, viewRef.current === 'thread' && live.current.id === thread.id); }} onAgreeEdit={function (a) { var at = thread.id; editAgreement(a, function () { return viewRef.current === 'thread' && live.current.id === at; }); }}
          onAgreeDone={function (id, line) { var at = thread.id; if (line) { setThread(function (old) { return old && old.id === at ? Object.assign({}, old, { lines: mergeLines(old.lines, [line]) }) : old; }); } if (live.current.id === at && live.current.looking !== live.current.token) { look(at, live.current.token); } agreeChanged(); }}
          onName={s.more ? function () { setNaming(thread.id); } : null} nameBox={s.more && naming === thread.id ? nameBox(thread.id, thread.chat.subject || '') : null} />;
      }
    } else {
      var listView = <ChatListView onRemoved={s.boss ? function () { setView('removed'); } : null} onAll={onAll ? function () { closeChatsPanel(); onAll(); } : null} rows={s.list} me={myId} nameOf={nameOf} fmtWhen={fmtWhen} known={box.list !== null} onOpen={openChatHere}
        onNew={openNew} onName={s.more ? setNaming : null} naming={naming} nameBox={naming ? nameBox(naming, '') : null} waits={s.waits} waitBusy={s.waitBusy} waitWrong={s.waitWrong} onWaitOpen={openWaiting} onWaitAck={ackWaiting} />;
      var found = finding && (side || find.view) ? <FoundView find={find} me={myId} nameOf={nameOf} fmtWhen={fmtWhen} onChat={function (v) { if (!side) { find.back(); } openChatHere(v); }} systemLine={systemLine} /> : null;
      var paper = agreeing && (side || ag.show) ? <AgreementPaper key={ag.show ? ag.show.id : 'none'} ag={ag} me={myId} boss={s.boss} nameOf={nameOf} call={doCall} wide={side} onInvoice={onInvoice} onBack={ag.close} onChat={openChatHere} onAnswer={askNow} onNew={newVersion} onChanged={agreeChanged} onMove={function (a) { moveAgreement(a, viewRef.current === 'list' && paperOf.current === a.id); }} onEdit={function (a) { editAgreement(a, function () { return viewRef.current === 'list' && paperOf.current === a.id; }); }} /> : null;
      if (agreeing) { found = null; }
      var res = find.res; var gotN = finding && res;
      // v55.83-AMB: what the list knows about a conversation now: open, closed, or nothing when it is not in the list
      var openNow = {}; s.list.forEach(function (r) { if (r && r.id) { openNow[String(r.id).toLowerCase()] = r.open === true; } });
      var openOf = function (id) { return openNow[String(id || '').toLowerCase()]; };
      var tabs = finding ? [['chats', 'Messages', gotN ? res.total : null], ['agreements', 'Agreements', gotN ? (res.agreements || []).length : null]] : [['chats', 'Conversations', null], ['agreements', 'Agreements', null, askWaits ? askWaits + (askWaits === 1 ? ' waits' : ' wait') : '']];
      var list = agreeing
        ? (finding && !res ? <FindResults find={find} me={myId} nameOf={nameOf} fmtWhen={fmtWhen} onChat={openChatHere} openOf={openOf} /> : <AgreementList ag={ag} rows={finding ? res.agreements || [] : null} words={finding ? res.words : null} near={finding && res.near} me={myId} nameOf={nameOf} compact={!side} nowMs={Date.now()} filter={agreeSet} onFilter={setAgreeSet} onOpen={ag.open} onNew={function () { setCopying(null); setView('agree-pick'); }} />)
        : <FindResults find={find} me={myId} nameOf={nameOf} fmtWhen={fmtWhen} onChat={openChatHere} openOf={openOf} />;
      bodyView = !s.more ? listView : (found || paper) && !side ? found || paper : (
        <div style={{ display: 'flex', flex: '1 1 auto', minHeight: 0 }}>
          <div data-hub-chats="find-side" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, flex: side ? (agreeing ? '0 0 min(640px, 56%)' : '0 0 460px') : '1 1 auto', borderRight: side ? '1px solid ' + C.line : 0 }}>
            <FindBar find={find} people={everybody} />
            <FindTabs tabs={tabs} tab={tab} onTab={function (t) { setTab(t); ag.close(); setNaming(null); }} />
            {finding || agreeing ? <div style={{ overflowY: 'auto', minHeight: 0, flex: '1 1 auto' }}>{list}</div> : listView}
          </div>
          {side ? <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, flex: '1 1 auto' }}>{found || paper}</div> : null}
        </div>
      );
    }
    inner = (
      <div data-hub-chats="panel" role="dialog" aria-modal="false" aria-label="Messages" onPointerDownCapture={function () { box.bySelf = false; }} onKeyDownCapture={function () { box.bySelf = false; }}
        style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: side ? 'min(1200px, 100vw)' : 'min(440px, 100vw)', zIndex: 950, background: C.panel, color: C.text, borderLeft: '1px solid ' + C.gold, display: 'flex', flexDirection: 'column', boxShadow: '-18px 0 60px rgba(0,0,0,0.6)', paddingTop: room.current, paddingBottom: 'env(safe-area-inset-bottom, 0px)', fontFamily: SANS }}>
        <div style={{ background: C.gold, color: '#000000', padding: '9px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={Object.assign({}, LBL, { color: '#000000', fontSize: 12 })}>Messages{count ? <> · <span data-hub-chats="head-new" data-hub-blink={view === 'list' && !finding && !agreeing && others.length ? 'block' : undefined} style={{ padding: '3px 6px' }}>{count} new</span></> : ''} <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR, letterSpacing: 0, marginLeft: 6 }}>الرسائل</span></span>
          <button type="button" data-hub-chats="close-panel" onClick={closeChatsPanel} aria-label="Close Messages" style={{ background: '#000000', color: C.text, border: 0, borderRadius: 2, padding: '5px 10px', font: '700 12px ' + SANS, letterSpacing: '.08em', cursor: 'pointer' }}>CLOSE ✕</button>
        </div>
        <WaitStrip place="panel" />
        {lostId ? (
          <div data-hub-chats="not-sent" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 14px', background: C.amber, color: '#000000', font: '600 13px/1.4 ' + SANS }}>
            <span dir="auto">{lostNew ? 'Your new conversation was not started.' : 'Your message to ' + (lostRow ? chatTitle(lostRow, myId, nameOf) : 'another conversation') + ' was not sent.'} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>رسالتك ما اتبعتتش.</span></span>
            <button type="button" data-hub-chats="not-sent-open" onClick={function () { if (lostNew) { openNew(lostId); } else { openChatHere(lostId); } }}
              style={{ flex: '0 0 auto', background: '#000000', color: C.text, border: 0, borderRadius: 2, padding: '8px 12px', minHeight: 40, font: '700 12px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase', cursor: 'pointer' }}>Open it</button>
          </div>
        ) : null}
        {agreeLost ? (
          <div data-hub-chats="agree-lost" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 14px', background: C.amber, color: '#000000', font: '600 13px/1.4 ' + SANS }}>
            <span>Your agreement was not finished. <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>الاتفاق ما اكتملش.</span></span>
            <button type="button" data-hub-chats="agree-lost-open" onClick={function () { setWriting(Object.assign({}, agreeLost.writing, { wrong: agreeLost.wrong })); setAgreeLost(null); setView('agree'); keepFailed(live.current.id); stopLooking(); }}
              style={{ flex: '0 0 auto', background: '#000000', color: C.text, border: 0, borderRadius: 2, padding: '8px 12px', minHeight: 40, font: '700 12px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase', cursor: 'pointer' }}>Open it</button>
          </div>
        ) : null}
        {(view !== 'list' || finding || agreeing) && others.length ? (
          <button type="button" data-hub-chats="new-elsewhere" data-hub-blink="block" onClick={function () { openChatHere(others[0].id); }}
            style={{ display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '9px 14px', minHeight: 44, background: C.red, color: '#000000', border: 0, borderRadius: 0, font: '700 13px/1.35 ' + SANS, textAlign: 'left', cursor: 'pointer' }}>
            <span dir="auto">New message: {others[0].subject ? others[0].subject + ' · ' : ''}{chatTitle(others[0], myId, nameOf)}{others.length > 1 ? ' and ' + (others.length - 1) + ' more' : ''} <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>رسالة جديدة</span></span>
            <span style={{ flex: '0 0 auto', letterSpacing: '.08em' }}>OPEN</span>
          </button>
        ) : null}
        <ChatWalk at={steps} onGo={openChatHere} />
        {bodyView}
      </div>
    );
  }
  // v55.83-ALH: the subject of the conversation an agreement belongs to, from the list this page already has
  var aboutOf = function (a) { var r = s.list.filter(function (x) { return String(x.id).toLowerCase() === String(a.chat).toLowerCase(); })[0]; return r ? r.subject || '' : ''; };
  // v55.83-AMG: the words of an urgent message in its box. A link in it opens that record: then the box folds into its strip
  var whoIs = function (id) { return low(id) === low(myId) ? 'You' : nameOf(id) || 'Someone'; };
  var lookUp = function (fn) { return fn ? function (v) { foldUrgent(); fn(v); } : null; };
  var urgentWords = function (u) {
    return <>{u.quote && !u.quote.failed ? <LineQuote q={u.quote} who={whoIs(u.quote.from)} onGo={null} noteWords={noteIn(whoIs(u.quote.from))} /> : null}
      {wordsOfLine(u) ? <div dir="auto" style={{ font: '400 17px/1.5 ' + SANS, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><LineWords text={wordsOfLine(u)} onOrder={lookUp(onOrder ? function (v) { goRecord(onOrder, v); } : null)} onBill={lookUp(onBill ? function (v) { goRecord(onBill, v); } : null)}
        onAgreement={lookUp(function (v) { openChatsPanel(); openAgreement(v); })} onMeeting={lookUp(onEvent || null)} onInvoice={lookUp(onInvoice || null)} /></div> : null}</>;
  };
  var all = (
    <div data-hub-chats="host">
      <style>{BLINK + PHONE_BOXES + MESSAGES_TAB_CSS}</style>
      <style>{THREAD_CSS}</style><style>{RECEIPTS_CSS}</style>
      <style>{REPLY_CSS}</style><style>{DELETE_CSS}</style><style>{WALK_CSS}</style>
      <UrgentHost key={'urgent' + myId} me={low(myId)} call={doCall} nameOf={nameOf} fmtWhen={fmtWhen} tray={tray} showing={box.showing} boss={s.boss} room={room.current} words={urgentWords} canEnter={!touch}
        onSent={function (chat, line) { box.liveAt = Date.now(); if (live.current.id === chat) { setThread(function (old) { return old && old.id === chat ? Object.assign({}, old, { lines: mergeLines(old.lines, [line]) }) : old; }); if (live.current.looking !== live.current.token) { live.current.lastHere = 0; look(chat, live.current.token); } } loadMyChats(true); }}
        onLost={function (chat, typed, tried) { // tried = Send was pressed and nothing came back: when the conversation shows that very line, the words leave its box by themselves (sentAfterAll)
          if (tried && live.current.id === chat && !working.current) { sendTry.current = tried; }
          putBack(chat, { text: typed, error: '', tried: tried, note: tried ? 'You sent this from the red box, and the Hub did not say if it arrived. If it stands in the conversation, it did.' : 'You typed this in the red box. It is not needed any more, so it was not sent.' });
          if (tried && live.current.id === chat && live.current.looking !== live.current.token) { live.current.lastHere = 0; look(chat, live.current.token); } }} />
      {!s.panel ? <ChatsTab count={edge.fresh} waits={quietHere ? 0 : edge.waits} notSent={!!lostId || !!agreeLost} onClick={pressTab} /> : null}
      {inner}
      {signed && signed.who === myId ? <AgreementSigned key={'signed' + signed.ask.id} done={signed} me={myId} nameOf={nameOf} onOk={function () { setSigned(null); }} onRead={function (id) { setSigned(null); openChatsPanel(); openAgreement(id); }} />
        : ask && ask.ended ? <AgreementEnded key={myId + ask.id} ask={ask} about={aboutOf(ask)} nameOf={nameOf} fmtWhen={fmtWhen} call={doCall} onDone={askOver} onRead={function (id) { askOver(id); openChatsPanel(); openAgreement(id); }} />
        : ask ? <AgreementBox key={myId + ask.id} ask={ask} about={aboutOf(ask)} waiting={askWaits} me={myId} nameOf={nameOf} fmtWhen={fmtWhen} call={doCall}
        onDone={answered} onInvoice={onInvoice}
        onAsked={function (a, j) { box.askDone[a.id] = false; box.askLater[a.id] = Date.now() + CHANGE_QUIET_MS; askOff(a.id); agreeChanged(); if (j && j.chat) { openChatHere(j.chat); } }}
        onLater={function (id) { box.askLater[id] = Date.now() + CHAT_BOX_LATER_MS; askOff(id); tell(); }}
        onAskFirst={function (a) { box.askLater[a.id] = Date.now() + CHAT_BOX_LATER_MS; askOff(a.id); box.typeIn = a.chat; openChatHere(a.chat); }} /> : <MessageBoxes me={myId} nameOf={nameOf} fmtWhen={fmtWhen} />}
    </div>
  );
  if (mounted && typeof document !== 'undefined' && document.body) { return createPortal(all, document.body); }
  return all;
}
