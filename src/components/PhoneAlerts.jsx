'use client';
// v55.83-AHZ — Phone alerts (Max 19 Dec 2026: "these notifications come on your phone if you're out"; 20 Dec: "It should work
// on Google phones as well"). One box, opened from the new Home → Also here → "Phone alerts · this device":
//   - turn alerts on or off for THIS device (a phone, a tablet or a computer), and send yourself a test alert;
//   - on an iPhone it first shows how to add the Hub to the Home Screen (Apple only allows alerts from there);
//   - on an Android phone it offers "Install the Hub app" when Chrome allows it.
// It also, quietly, on every Hub page load: tells the Hub that this device still rings for the person who is signed in now.
// It never talks to the database itself: everything goes through /api/phone-alerts with the sign-in (the `call` the page gives it).
// v55.83-AIC — everyone reachable, always (Max 20 Dec 2026: "It shouldn't be a turn off"): no Turn off for the team (the owner keeps
// it), a bar that stays on a phone until alerts are on there, the owner's list of who can be reached with Remove for a lost phone,
// a device that keeps itself ringing after signing out and in again, and Sign out stops the device it is pressed on.
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { useSeen } from './chat-look'; // v55.83-AKQ
import { createPortal } from 'react-dom';
import { alertState, gateState, ENDED_WORDS, TAP_STORE, TAP_KEY, TAP_LOCAL_KEY, makeTapTaker, newerTap, alertToOpen, alertOpens, alertRangWords, awaySince, ALERT_BEAT_MS,
  alertCloses, alertParts, alertsToPop, nextReminder, ALERT_REMIND_MS, ALERT_LOOK_MS, ALERT_DONE, alertWaitWords, alertsAtLogin, loginReminderDue,
  alertSleeps, ALERT_SLEEP_WORDS, deskGateState, DESK_SLOW_MS } from '../lib/phone-alerts';
import { isPhoneInDesktopMode } from '../lib/desktop-mode'; // v55.83-AMA: an Android phone with "Desktop site" on is a phone
import { deviceReport, reportKey, whyOf } from '../lib/device-reason'; // v55.83-AMJ: why this device is not on, for the owner's list
import { TicketListPop } from './TicketLists'; // v55.83-AJG: the four daily ticket lists pop up as the list itself
import { listLink } from '../lib/ticket-reminders';
import { OpenListPop } from './OpenLists'; // v55.83-AKZ: the daily lists of work that is still open pop up as the list itself
import { openLink } from '../lib/open-lists';
import { isCalendarAlert, isEarlyReminder, startOfAlert, soonTitle } from '../lib/meeting-soon'; // v55.83-ALK: the minutes to a meeting go on in the box
import { alertPoint, boxWords } from '../lib/alert-point'; // v55.83-AKC: what an order alert asks for, and how to finish it
import { askForPhone, openByItself, feedLink, placesLeft } from '../lib/get-app'; // v55.83-AKG: the Hub on the phone, asked for on a computer until it is there
import { GetPhoneTab, GetPhoneBox, PlacesBox, ComputerBox, PhoneCode, lastAsked, noteAsked, sayPlaces, onOpenGetPhone, onOpenSetup } from './GetPhoneApp';
import { useChats, showMessageBox, tappedMessageWaits, openWaiting, ackWaiting } from './HubChats'; // v55.83-AJF: the messages of a conversation have their own boxes there
import { useHeld, useWaits, useQuiet } from './WaitStrip'; // v55.83-ALP: what the person opened stays alone; the other boxes wait and are counted
import { nowOpen, isQuiet, onTheList, popUp } from '../lib/now-open';
import WaitingMessages from './WaitingMessages'; // v55.83-ALW: the messages that still wait stand in this box until they are answered
import { alertsBeside, waitParts } from '../lib/side-tabs';

// ── v55.83-AIC.2 — my alerts, as the Hub itself wrote them down (Max 20 Dec 2026, after the retest on his iPhone: "Didn't work.").
// After that tap the iPhone started the Hub again at its front page and the alert's link was gone, so the page can no longer count
// on anything the phone passes along. It asks the Hub: "which alerts were sent to me?" — when it opens, when it comes back to the
// front, and once a minute while it shows. On a phone or tablet the newest alert that is not opened yet opens by itself; everywhere
// the alerts are listed on Home (PhoneAlertsFeed below). One small store for the whole page, so the list is read once, not per screen.
var alertsBox = { list: null, skew: 0, at: 0, busy: null, call: null, listeners: [], openedUrls: [], done: {}, later: {}, again: {}, maySleep: false, slept: {}, asking: false, front: null, frontAt: 0, why: null, chosen: null }; // front, why (v55.83-AKC): the tapped alert, its box comes first; the alert that brought the person to a record // maySleep, slept (v55.83-AJK): the owner may put an alert to sleep; the ones put to sleep on this page, until the Hub's own answer says so too // later (v55.83-AIC.3): "Remind me later", per alert, until when; again (v55.83-AIG): pops up once more at sign-in
function tellAlerts() { alertsBox.listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { /* a screen that is gone */ } }); }
function settleOpened() {
  if (!alertsBox.list) { return; }
  var now = Date.now();
  alertsBox.openedUrls = alertsBox.openedUrls.filter(function (x) { return now - x.at < 120000; });
  alertsBox.list.forEach(function (a) {
    if (!a || a.opened_at || !a.url || alertsBox.done[a.id]) { return; }
    // the alert was sent before the record was opened here (its time is on the Hub server's clock: skew brings it to this device's)
    var hit = alertsBox.openedUrls.some(function (x) { return x.url === a.url && new Date(a.at).getTime() - alertsBox.skew <= x.at + 5000 && (!x.only || x.only.id === a.id || x.only.subject === a.subject); });
    if (hit) { alertsBox.done[a.id] = true; markMyAlertOpened(a.id); }
  });
}
// Read my alerts. force = read now; otherwise an answer younger than four seconds is used again. Never throws; answers the list or null.
export function loadMyAlerts(force) {
  var c = alertsBox.call;
  if (!c) { return Promise.resolve(null); }
  if (alertsBox.busy) { return alertsBox.busy; }
  if (!force && alertsBox.list && Date.now() - alertsBox.at < 4000) { return Promise.resolve(alertsBox.list); }
  alertsBox.busy = Promise.resolve().then(function () { return c({ action: 'my_alerts' }); }).then(function (j) {
    if (alertsBox.call === c && j && j.ok && Array.isArray(j.list)) {
      // v55.83-AJK: an answer that was already on its way when Sleep was pressed does not bring the box back
      alertsBox.list = j.list.map(function (a) { return a && alertsBox.slept[a.id] && !a.slept_at ? Object.assign({}, a, { slept_at: alertsBox.slept[a.id] }) : a; }); alertsBox.at = Date.now();
      if (typeof j.now === 'number') { alertsBox.skew = j.now - Date.now(); }
      settleOpened();
      tellAlerts();
    }
    return alertsBox.call === c ? alertsBox.list : null;
  }).catch(function () { return alertsBox.call === c ? alertsBox.list : null; }).then(function (v) { alertsBox.busy = null; return v; });
  return alertsBox.busy;
}
// I opened this alert in the Hub: it shows as opened at once, and the Hub adds one history line. Never throws.
export function markMyAlertOpened(id) {
  var c = alertsBox.call;
  if (!c || !id) { return Promise.resolve(false); }
  if (alertsBox.list) {
    var when = new Date(Date.now() + alertsBox.skew).toISOString();
    alertsBox.list = alertsBox.list.map(function (a) {
      if (!a || a.id !== id || a.opened_at) { return a; }
      // v55.83-AIC.3: an alert that only has to be opened is completed by that (it moves to Completed at once)
      // v55.83-AJK: put to sleep, it stays open until its work is finished (the Hub closes it), so opening it here does not complete it
      if (a.slept_at) { return Object.assign({}, a, { opened_at: when }); }
      return Object.assign({}, a, { opened_at: when }, !a.done_at && alertCloses(a.what) === 'open' ? { done_at: when, done_how: ALERT_DONE.opened } : {});
    });
    tellAlerts();
  }
  return Promise.resolve().then(function () { return c({ action: 'alert_opened', id: id }); }).then(function (j) { return !!(j && j.ok); }).catch(function () { return false; });
}
// A record link was opened on this page, by whatever road (the address, the note on the device, the alerts program, the list):
// the alert about that record counts as opened. The page calls this from the one place that opens such a link.
// v55.83-ALP: when it was opened from its own box or its line on Home, only that alert counts (and the same thing that rang again). Another
// alert about the same order says something else: it keeps waiting. By any other road the Hub cannot know which one was meant: as before.
var CHOSEN_MS = 15000;
function chose(a) { alertsBox.chosen = a.url ? { url: alertOpens(a.url), id: a.id, subject: a.subject, at: Date.now() } : null; }
export function alertOpenedHere(url) {
  var u = alertOpens(url);
  if (!u) { return; }
  var c = alertsBox.chosen; // v55.83-ALP
  alertsBox.openedUrls.push({ url: u, at: Date.now(), only: c && c.url === u && Date.now() - c.at < CHOSEN_MS ? c : null });
  if (alertsBox.openedUrls.length > 10) { alertsBox.openedUrls.shift(); }
  settleOpened();
}
// ── v55.83-AKC — the box first, then the record. Max 25 Dec 2026: "when I get an alert, I should first be able to see the box alert ...
// It takes me right to the document. It should take me to the pop-up, and then I should go on to see it."
// Every road an alert can come by (a tap, the address the iPhone opens, the note kept on the device) ends here. The Hub looks up the
// alert the link belongs to and puts its box in front of all others; "Open it" in the box goes to the record. Nothing is marked as
// opened before that. Answers true when a box was put up. false = no such alert is known here (a link in an email, or the list could
// not be read): the caller opens the record at once, as before, so a tap never leads nowhere.
// tapped = this was certainly a tap on an alert: its box shows even when the alert was opened before. An address alone can also come
// from an email: then only an alert not opened yet, or one of the last 24 hours, counts.
export var BOX_WAIT_MS = 6000;           // never longer than this before the record opens without a box
export var BOX_LOOK_AGAIN_MS = 1500;     // the alert can be tapped before the Hub has written it down: one more look
export var BOX_ADDRESS_MS = 24 * 60 * 60 * 1000;
function pause(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
function listWhenReady(until) { // the page may still be starting: wait until it can ask the Hub
  if (alertsBox.call) { return Promise.race([loadMyAlerts(true), pause(Math.max(0, until - Date.now())).then(function () { return null; })]); }
  return Date.now() >= until ? Promise.resolve(null) : pause(200).then(function () { return listWhenReady(until); });
}
export function alertForLink(list, url, f) {
  var u = alertOpens(url); var x = f || {}; var pick = null;
  if (!u) { return null; }
  (list || []).forEach(function (a) {
    if (!a || alertOpens(a.url) !== u) { return; }
    if (!x.tapped && (a.opened_at || a.done_at) && !(Number(x.nowMs) - new Date(a.at).getTime() < BOX_ADDRESS_MS)) { return; }
    // of two alerts about the same record the one that was not opened yet, then the newest
    if (!pick || (!a.opened_at && pick.opened_at) || (!!a.opened_at === !!pick.opened_at && Number(a.id) > Number(pick.id))) { pick = a; }
  });
  return pick;
}
export function showAlertBox(url, tapped) {
  var u = alertOpens(url);
  if (!u || openLink(u) === 'mine') { return Promise.resolve(false); } // v55.83-AMQ: the one alert of the morning has no box of its own: it opens the list
  var chat = u.match(/^\/\?chat=([0-9a-f-]{36})$/);
  if (chat) { return showMessageBox(chat[1]).then(function (shown) { if (shown) { alertsBox.front = null; tellAlerts(); } return shown; }); } // a message has its own box, with the words in it
  if (alertsBox.openedUrls.some(function (x) { return x.url === u && Date.now() - x.at < 15000; })) { return Promise.resolve(true); } // the same link by a second road: that record was just opened
  var until = Date.now() + BOX_WAIT_MS;
  var look = function (again) {
    return listWhenReady(until).then(function (list) {
      var a = alertForLink(list, u, { tapped: tapped === true, nowMs: Date.now() + alertsBox.skew });
      if (a) { putInFront(a.id); return true; }
      return again && list && tapped === true ? pause(BOX_LOOK_AGAIN_MS).then(function () { return look(false); }) : false;
    });
  };
  return look(true).catch(function () { return false; });
}
function putInFront(id) { delete alertsBox.later[id]; alertsBox.front = id; alertsBox.frontAt = Date.now(); tellAlerts(); }
function frontGone(id) { if (alertsBox.front === id) { alertsBox.front = null; } }
// Why am I looking at this record? The words of the alert that brought the person here (kept on this page only, for half a day), or null.
function cameFrom(a) { chose(a); if (a.url) { alertsBox.why = { url: a.url, title: String(a.title || '').replace(/^KTC Hub · /, ''), body: a.body || '', point: alertPoint(a), at: Date.now() }; } }
// v55.83-AKM — the same for a person who came from another list of the Hub ("Out of the ordinary"): from = the name of that list.
export function hereBecause(url, f) { var u = alertOpens(url); if (u) { alertsBox.why = { url: u, title: f.title || '', body: f.body || '', point: f.point || '', from: f.from || '', at: Date.now() }; } }
export function whyHere(url) {
  var w = alertsBox.why; var u = alertOpens(url);
  return w && u && w.url === u && Date.now() - w.at < 12 * 60 * 60 * 1000 ? { title: w.title, body: w.body, point: w.point || '', from: w.from || '' } : null;
}

// v55.83-AIC.3 — "Remind me later" on the pop-up: the box closes, the alert keeps waiting on Home, and the box comes back later.
// at (v55.83-ALK) = when, on the Hub's clock: a meeting that starts soon comes back when it starts, not half an hour later.
export function remindMyAlertLater(id, at) {
  if (!id) { return; }
  alertsBox.later[id] = at ? at - alertsBox.skew : Date.now() + ALERT_REMIND_MS;
  tellAlerts();
}
// v55.83-AJK — "Sleep" on the pop-up, for the owner only (Max 24 Dec 2026: "I can sleep, like a sleep button, so it doesn't come up
// again ... it remains on the open until the other person closes it"). The box goes at once and never comes back for that alert; the
// alert keeps waiting on Home and the Hub completes it when the task is finished. If the Hub could not save it, the box comes back.
export function sleepMyAlert(id) {
  var c = alertsBox.call;
  if (!c || !id) { return Promise.resolve(false); }
  var when = new Date(Date.now() + alertsBox.skew).toISOString();
  alertsBox.slept[id] = when;
  if (alertsBox.list) { alertsBox.list = alertsBox.list.map(function (a) { return a && a.id === id && !a.slept_at ? Object.assign({}, a, { slept_at: when }) : a; }); }
  tellAlerts();
  var undo = function () {
    delete alertsBox.slept[id];
    if (alertsBox.list) { alertsBox.list = alertsBox.list.map(function (a) { if (!a || a.id !== id || a.slept_at !== when) { return a; } var b = Object.assign({}, a); delete b.slept_at; return b; }); }
    tellAlerts();
    return false;
  };
  return Promise.resolve().then(function () { return c({ action: 'alert_sleep', id: id }); }).then(function (j) { return j && j.ok ? true : undo(); }).catch(undo);
}
// v55.83-AMQ — the one alert of the morning rang and its list was not looked at yet: its number, else 0 (OneList.jsx asks, so the list comes within a minute)
export function morningRang() { var a = (alertsBox.list || []).filter(function (x) { return x && x.what === 'my_items' && !x.opened_at; })[0]; return a ? Number(a.id) || 0 : 0; }
// for the tests: start again with nothing known
export function forgetMyAlerts() { alertsBox.list = null; alertsBox.skew = 0; alertsBox.at = 0; alertsBox.busy = null; alertsBox.call = null; alertsBox.openedUrls = []; alertsBox.done = {}; alertsBox.maySleep = false; alertsBox.slept = {}; alertsBox.later = {}; alertsBox.again = {}; alertsBox.front = null; alertsBox.frontAt = 0; alertsBox.why = null; alertsBox.chosen = null; tellAlerts(); }

// v55.83-AIG (Max 20 Dec 2026: "when they log back on. It should pop up at login") — the reminder at sign-in. When the person signs
// in or opens the Hub, and when they come back to it after a working day, what they opened earlier and did not finish pops up once
// more (what they never opened pops up anyway). So that a page refresh does not repeat it, this browser window keeps one note: the
// time it was last shown, nothing else. Sign out, or a sign-in that was lost, clears the note.
var LOGIN_NOTE = 'hub.alerts.login';
var wasSignedIn = false; // this page had somebody signed in (a page that only just loaded has not)
function forgetLoginNote() { try { window.sessionStorage.removeItem(LOGIN_NOTE); } catch (e) { /* no storage: it shows at every page load */ } }
// v55.83-AKN — the steps were on the screen and were put away: the daily reminder about the same thing does not pop up right behind them.
// It counts as opened, so it waits on Home and pops up again at the next sign-in, until both places are on.
function setupSeen() {
  (alertsBox.list || []).forEach(function (a) {
    if (!a || a.what !== 'setup_both' || a.done_at) { return; }
    delete alertsBox.again[a.id];
    if (!a.opened_at && !alertsBox.done[a.id]) { alertsBox.done[a.id] = true; markMyAlertOpened(a.id); }
  });
  tellAlerts();
}
function remindAtLogin(list) {
  var last = 0;
  try { last = Number(window.sessionStorage.getItem(LOGIN_NOTE)) || 0; } catch (e) { last = 0; }
  if (!loginReminderDue(last, Date.now())) { return; }
  alertsAtLogin(list).forEach(function (id) { alertsBox.again[id] = true; });
  try { window.sessionStorage.setItem(LOGIN_NOTE, String(Date.now())); } catch (e2) { /* no storage: it shows at every page load */ }
  tellAlerts();
}

// v55.83-AIC.1 — the link of the alert that was tapped, written down on this device by the alerts program (public/sw.js keepTap).
// There are two notes: the alerts program's (written when it is told about the tap) and the page's own (written when the phone
// opened the Hub at a record link, see keepAddressTap). The newer good one is acted on.
function readProgramTap() {
  if (typeof caches === 'undefined' || !caches || !caches.open) { return Promise.resolve(null); }
  return Promise.resolve().then(function () { return caches.open(TAP_STORE); }).then(function (c) { return c.match(TAP_KEY); }).then(function (r) { return r ? r.json() : null; }).then(function (t) { return t && typeof t === 'object' ? Object.assign({}, t, { tap: true }) : null; }).catch(function () { return null; });
}
function readPageTap() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) { return null; }
    var t = window.localStorage.getItem(TAP_LOCAL_KEY);
    return t ? JSON.parse(t) : null;
  } catch (e) { return null; }
}
export function readSavedTap() {
  return readProgramTap().then(function (fromProgram) { return newerTap(fromProgram, readPageTap(), Date.now()); });
}
// The phone opened the Hub at a record link (<hub>/?ask=<number>): write it down at once, before anything else happens. If the Hub
// first asks for a sign-in, the address is lost on the way to the sign-in page; the note is not. Answers the link it kept, or ''.
export function keepAddressTap() {
  try {
    if (typeof window === 'undefined' || !window.localStorage || !window.location) { return ''; }
    if (window.location.pathname !== '/') { return ''; }
    var m = String(window.location.search || '').match(/[?&]ask=([1-9][0-9]{0,14})(?:&|$)/);
    // v55.83-AIG — a ticket (<hub>/?tkt=<id>) and a wire (<hub>/?wire=<id>) are record links too
    var m2 = m ? null : String(window.location.search || '').match(/[?&](tkt|wire|chat|meet|inv)=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:&|$)/i); // v55.83-AIH: + a conversation
    if (!m && !m2 && /[?&]bills=check(?:&|$)/i.test(String(window.location.search || ''))) { m2 = ['', 'bills', 'check']; } // v55.83-AIJ: the bills that wait to be checked
    if (!m && !m2) { m2 = String(window.location.search || '').match(/[?&](order)=([1-9][0-9]{0,9})(?:&|$)/i) || String(window.location.search || '').match(/[?&](work)=(today)(?:&|$)/i); } // an order, or My tasks (task alerts)
    if (!m && !m2) { var tl = listLink('/' + String(window.location.search || '')); if (tl) { m2 = ['', 'tickets', tl.list + (tl.of ? '&of=' + tl.of : '')]; } } // v55.83-AJG: a ticket list
    if (!m && !m2) { m2 = String(window.location.search || '').match(/[?&](setup)=(both)(?:&|$)/i); } // v55.83-AKN
    if (!m && !m2) { var ol = openLink('/' + String(window.location.search || '')); if (ol) { m2 = ['', 'list', ol]; } } // v55.83-AKZ: a daily list of open work
    if (!m && !m2) { m2 = String(window.location.search || '').match(/[?&](cal)=(hours|(?:off-)?\d{4}-\d{2}-\d{2})(?:&|$)/i); } // v55.83-ALT: the calendar, on its hours or on a day
    if (!m && !m2) { return ''; }
    var url = m ? '/?ask=' + m[1] : '/?' + m2[1].toLowerCase() + '=' + m2[2].toLowerCase();
    window.localStorage.setItem(TAP_LOCAL_KEY, JSON.stringify({ url: url, at: Date.now() }));
    return url;
  } catch (e) { return ''; }
}
// v55.83-AIC.1 — ask the browser to fetch the newest alerts program now (a phone otherwise checks when it likes, up to a day late),
// so a fix to how alerts and taps behave reaches a phone the first time the Hub is opened after a release. Quiet: never throws.
export function freshenAlertsProgram() {
  try {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker || !navigator.serviceWorker.getRegistration) { return Promise.resolve(false); }
    return Promise.resolve(navigator.serviceWorker.getRegistration('/')).then(function (reg) {
      if (!reg || !reg.update) { return false; }
      return Promise.resolve(reg.update()).then(function () { return true; });
    }).catch(function () { return false; });
  } catch (e) { return Promise.resolve(false); }
}
export function clearSavedTap() {
  try { if (typeof window !== 'undefined' && window.localStorage) { window.localStorage.removeItem(TAP_LOCAL_KEY); } } catch (e) { /* nothing kept there */ }
  if (typeof caches === 'undefined' || !caches || !caches.open) { return Promise.resolve(null); }
  return Promise.resolve().then(function () { return caches.open(TAP_STORE); }).then(function (c) { return c.delete(TAP_KEY); }).catch(function () { return null; });
}

var C = { bg: '#000000', line: '#303a46', text: '#ffffff', body: '#e8edf2', sub: '#c9d2dc', mute: '#8b97a6',
  gold: '#f5b800', amber: '#ffb020', green: '#3ddc97', red: '#ff5d5d', idle: '#8b97a6' };
var SANS = 'Inter, "Segoe UI", system-ui, sans-serif';
var LBL = { font: '700 10.5px ' + SANS, letterSpacing: '.14em', textTransform: 'uppercase' };

export var ALERT_STATES = {
  on: { label: 'On for this device', bg: C.green },
  off: { label: 'Off on this device', bg: C.idle },
  blocked: { label: 'Blocked on this device', bg: C.red },
  ios_install: { label: 'Add to Home Screen first', bg: C.amber },
  on_phone: { label: 'On for your phone', bg: C.green }, // v55.83-AIC.2: this browser cannot ring, and it does not have to: a phone of this person already does
  unsupported: { label: 'Not possible in this browser', bg: C.idle },
  not_ready: { label: 'Not switched on in the Hub yet', bg: C.amber },
  checking: { label: 'Checking', bg: C.idle },
};

export function readDevice() {
  var none = { hasSW: false, hasPush: false, hasNotification: false, isIos: false, isAndroid: false, standalone: false, permission: 'default' };
  if (typeof window === 'undefined' || typeof navigator === 'undefined') { return none; }
  var ua = navigator.userAgent || '';
  var isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  var standalone = false;
  try { standalone = navigator.standalone === true || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); } catch (e) { standalone = false; }
  var permission = 'default';
  try { permission = typeof Notification !== 'undefined' ? Notification.permission : 'default'; } catch (e2) { permission = 'default'; }
  return { hasSW: 'serviceWorker' in navigator, hasPush: 'PushManager' in window, hasNotification: typeof Notification !== 'undefined',
    isIos: isIos, isAndroid: /Android/i.test(ua) || isPhoneInDesktopMode(window), standalone: standalone, permission: permission };
}

export function keyBytes(b64u) {
  var s = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) { s += '='; }
  var raw = atob(s); var out = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) { out[i] = raw.charCodeAt(i); }
  return out;
}
function sameKey(buf, b64u) {
  try {
    var a = new Uint8Array(buf); var b = keyBytes(b64u);
    if (a.length !== b.length) { return false; }
    for (var i = 0; i < a.length; i++) { if (a[i] !== b[i]) { return false; } }
    return true;
  } catch (e) { return false; }
}
function currentSub() {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) { return Promise.resolve(null); }
    return Promise.resolve(navigator.serviceWorker.getRegistration('/')).then(function (reg) {
      return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
    }).catch(function () { return null; });
  } catch (e) { return Promise.resolve(null); } // a browser with this switched off: there is simply no alert address
}

function Step({ n, children }) {
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 8 }}>
      <span style={{ background: C.gold, color: '#000000', font: '700 12px ' + SANS, minWidth: 22, height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 2 }}>{n}</span>
      <span style={{ font: '500 14px/1.45 ' + SANS, color: C.body }}>{children}</span>
    </div>
  );
}
function Btn({ mark, onClick, disabled, gold, children, sub }) {
  return (
    <button type="button" data-phone-alerts={mark} onClick={onClick} disabled={!!disabled}
      style={{ background: gold ? C.gold : '#000000', color: gold ? '#000000' : C.text, border: '1px solid ' + (gold ? C.gold : C.sub), borderRadius: 2, padding: '12px 16px',
        font: '700 14px ' + SANS, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1, minHeight: 46, textAlign: 'center' }}>
      {children}{sub ? <span dir="rtl" style={{ display: 'block', font: '600 12px ' + SANS, marginTop: 2 }}>{sub}</span> : null}
    </button>
  );
}

// v55.83-AIC — the owner's list inside the box: who can be reached, on which device, with Remove for a lost phone.
// Columns line up: name, a solid status block, then that person's devices underneath. The whole list, problems first.
var REACH = {
  none: { label: 'Not reachable', bg: C.red },
  computer_only: { label: 'Computer only', bg: C.amber },
  phone: { label: 'On a phone', bg: C.green },
};
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dayWords(iso) {
  var d = iso ? new Date(iso) : null;
  if (!d || isNaN(d.getTime())) { return ''; }
  return d.getDate() + ' ' + MONTHS[d.getMonth()];
}
// v55.83-AMJ: the day and the time in New York
export function momentWords(iso) {
  var d = iso ? new Date(iso) : null; if (!d || isNaN(d.getTime())) { return ''; }
  return d.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
export function ReachList({ reach, armed, onRemoveDevice }) {
  var r = reach || {};
  var list = r.list || [];
  var c = r.counts;
  return (
    <div data-phone-alerts="people" style={{ marginTop: 18, borderTop: '1px solid ' + C.line, paddingTop: 14 }}>
      <div style={Object.assign({}, LBL, { color: C.gold })}>Who can be reached</div>
      <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 6 }}>
        Only you see this. A person is reached when a phone they carry has alerts on. For a device that is missing it says why.
      </div>
      {c ? (
        <div data-phone-alerts="people-counts" style={{ font: '700 13.5px/1.5 ' + SANS, color: C.text, marginTop: 8 }}>
          {c.phone} of {c.people} on a phone · {c.computer_only} computer only · {c.none} not reachable
        </div>
      ) : null}
      {r.loading && !list.length ? <div style={{ font: '500 13.5px ' + SANS, color: C.sub, marginTop: 8 }}>Reading the list…</div> : null}
      {r.error ? <div data-phone-alerts="people-error" role="alert" style={{ font: '600 13.5px/1.45 ' + SANS, color: C.red, marginTop: 8 }}>{r.error}</div> : null}
      <div style={{ marginTop: 8 }}>
        {list.map(function (p) {
          var st = REACH[p.reach] || REACH.none;
          return (
            <div key={p.id} data-phone-alerts="person" data-reach={p.reach} style={{ borderTop: '1px solid ' + C.line, padding: '9px 0' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 128px', gap: 10, alignItems: 'center' }}>
                <span style={{ font: '700 14px/1.3 ' + SANS, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                <span style={Object.assign({}, LBL, { background: st.bg, color: '#000000', padding: '5px 6px', borderRadius: 2, textAlign: 'center' })}>{st.label}</span>
              </div>
              {(p.devices || []).map(function (dv) {
                var isArmed = armed === dv.id;
                return (
                  <div key={dv.id} data-phone-alerts="device" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 128px', gap: 10, alignItems: 'center', marginTop: 6 }}>
                    <span style={{ font: '500 13px/1.4 ' + SANS, color: C.body }}>
                      {dv.label}{dv.last_seen_at ? ' · Hub opened ' + dayWords(dv.last_seen_at) : ''}{dv.last_ok_at ? ' · last alert ' + dayWords(dv.last_ok_at) : ' · no alert sent yet'}
                    </span>
                    <button type="button" data-phone-alerts="remove-device" data-armed={isArmed ? 'yes' : 'no'} onClick={function () { onRemoveDevice(dv.id); }} disabled={!!r.loading}
                      style={{ background: isArmed ? C.red : '#000000', color: isArmed ? '#000000' : C.text, border: '1px solid ' + (isArmed ? C.red : C.sub), borderRadius: 2, padding: '7px 6px', minHeight: 34,
                        font: '700 11.5px ' + SANS, cursor: r.loading ? 'default' : 'pointer', opacity: r.loading ? 0.55 : 1 }}>
                      {isArmed ? 'Press again' : 'Remove'}
                    </button>
                  </div>
                );
              })}
              {(p.missing || []).length ? <div data-phone-alerts="person-missing" style={{ font: '600 13px/1.4 ' + SANS, color: C.amber, marginTop: 6 }}>Not set up yet: {p.missing.join(' and ')}. The Hub reminds this person every day.</div> : null}
              {(p.missing || []).filter(function (w) { return p.reasons && p.reasons[w]; }).map(function (w) {
                var why = p.reasons[w];
                return (
                  <div key={w} data-phone-alerts="person-why" data-place={w} style={{ marginTop: 6, borderLeft: '3px solid ' + C.amber, paddingLeft: 9, font: '500 13px/1.45 ' + SANS, color: C.text }}>
                    <b>{w === 'phone' ? 'Phone' : 'Computer'}:</b> {why.says}{why.at ? <span style={{ color: C.sub }}> {why.label ? why.label + ', ' : ''}{momentWords(why.at)}.</span> : null}
                    {why.todo ? <div style={{ color: C.sub }}>{why.known ? 'What to do: ' : ''}{why.todo}</div> : null}
                  </div>
                );
              })}
              {!(p.devices || []).length && !p.reasons ? (
                <div data-phone-alerts="no-device" style={{ font: '500 13px/1.4 ' + SANS, color: C.sub, marginTop: 6 }}>
                  No device rings for this person.{p.lastEnded ? ' Last one: ' + p.lastEnded.label + ', ' + (ENDED_WORDS[p.lastEnded.reason] || 'switched off') + ' ' + dayWords(p.lastEnded.at) + '.' : ' Alerts were never turned on.'}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div style={{ font: '400 12px/1.45 ' + SANS, color: C.mute, marginTop: 8 }}>
        Remove is for a lost phone: it stops ringing at once and stays off until someone presses Turn on on that phone again. Nothing is deleted.
      </div>
    </div>
  );
}

// The box itself (no portal, no browser calls): exported so the tests can render every state.
export function PhoneAlertsPanel({ state, device, mine, busy, error, note, canInstall, canTurnOff, reach, armed, onRemoveDevice, onTurnOn, onTurnOff, onTest, onInstall, onClose }) {
  var st = ALERT_STATES[state] || ALERT_STATES.checking;
  var d = device || {};
  return (
    <div data-phone-alerts="veil" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 900, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16, overflow: 'auto' }}>
      <div data-phone-alerts="box" role="dialog" aria-modal="true" aria-labelledby="phone-alerts-title" onClick={function (e) { e.stopPropagation(); }}
        style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, width: '100%', maxWidth: 520, margin: '24px 0', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', fontFamily: SANS }}>
        <div style={{ background: C.gold, color: '#000000', padding: '8px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span id="phone-alerts-title" style={Object.assign({}, LBL, { color: '#000000' })}>Phone alerts · this device</span>
          <button type="button" data-phone-alerts="close" onClick={onClose}
            style={{ background: '#000000', color: C.gold, border: 0, borderRadius: 2, padding: '6px 12px', font: '700 11px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase', cursor: 'pointer' }}>Close</button>
        </div>
        <div style={{ padding: '14px 16px' }}>
          <span data-phone-alerts="state" data-state={state} style={Object.assign({}, LBL, { background: st.bg, color: '#000000', padding: '5px 9px', borderRadius: 2, display: 'inline-block' })}>{st.label}</span>
          <div style={{ font: '400 14px/1.5 ' + SANS, color: C.sub, marginTop: 10 }}>
            When someone sends you a team message, this device rings and shows who sent it, even when the Hub is closed. You read the message and acknowledge it in the Hub.
          </div>

          {state === 'on' && (
            <div data-phone-alerts="on-text" style={{ font: '600 14px/1.5 ' + SANS, color: C.green, marginTop: 12 }}>
              Alerts are on here.{typeof mine === 'number' && mine > 0 ? ' They are on for ' + mine + (mine === 1 ? ' device' : ' devices') + ' of yours.' : ''}
            </div>
          )}
          {state === 'off' && (
            <div style={{ font: '500 14px/1.5 ' + SANS, color: C.body, marginTop: 12 }}>
              Press the button, then choose Allow when the device asks.
            </div>
          )}
          {state === 'ios_install' && (
            <div data-phone-alerts="ios-steps" style={{ marginTop: 12 }}>
              <div style={{ font: '600 14px/1.5 ' + SANS, color: C.amber }}>On an iPhone or iPad, alerts only work from the Hub on your Home Screen. Do this once:</div>
              <Step n="1">Open the Hub in Safari.</Step>
              <Step n="2">Tap the Share button (the square with the arrow pointing up).</Step>
              <Step n="3">Tap Add to Home Screen, then Add.</Step>
              <Step n="4">Open KTC Hub from your Home Screen and sign in.</Step>
              <Step n="5">Press Turn on in the bar at the bottom of the screen (or Home → Also here → Phone alerts).</Step>
              <div style={{ font: '400 12.5px/1.5 ' + SANS, color: C.mute, marginTop: 10 }}>Needs iOS 16.4 or newer (Settings → General → About → iOS Version).</div>
            </div>
          )}
          {state === 'on_phone' && (
            <div data-phone-alerts="on-phone-text" style={{ marginTop: 12 }}>
              <div style={{ font: '600 14px/1.5 ' + SANS, color: C.green }}>
                Alerts are already on for your phone{typeof mine === 'number' && mine > 0 ? ' (' + mine + (mine === 1 ? ' device' : ' devices') + ' of yours ' + (mine === 1 ? 'rings' : 'ring') + ')' : ''}. There is nothing to set up here.
              </div>
              {d.isIos && !d.standalone ? (
                <div style={{ font: '500 14px/1.5 ' + SANS, color: C.body, marginTop: 8 }}>
                  This is Safari. The alerts come from the KTC Hub icon on your Home Screen: open the Hub from that icon, and a tapped alert takes you straight to what it is about.
                </div>
              ) : null}
            </div>
          )}
          {state === 'blocked' && (
            <div data-phone-alerts="blocked-text" style={{ marginTop: 12 }}>
              <div style={{ font: '600 14px/1.5 ' + SANS, color: C.red }}>Alerts from the Hub are blocked on this device, so the Hub cannot ask again. Allow them in the settings:</div>
              {d.isAndroid ? ( // v55.83-AMJ: the switch can be on already, see ANDROID_WAY_OUT in device-reason.js
                <>
                  <Step n="A">Phone settings → Apps → KTC Hub → Notifications → on. The same for Chrome.</Step>
                  <Step n="B">Is it on already? Then Chrome kept an old “no”. Close the KTC Hub completely (swipe it away) and open it from its icon.</Step>
                  <Step n="C">Still blocked? Hold the KTC Hub icon → Uninstall. Open hub.ktcus.com/phone in Chrome, install it again, sign in, press Turn on, then Allow.</Step>
                  <div dir="rtl" lang="ar" data-phone-alerts="blocked-ar" style={{ font: '400 14px/1.7 ' + SANS, color: C.body, marginTop: 10 }}>لو الإشعارات مفتوحة ولسه مكتوب محظور: اقفل KTC Hub خالص وافتحه من الأيقونة. لو لسه، امسح التطبيق، ونزّله تاني من hub.ktcus.com/phone، وسجّل دخول، واضغط Turn on وبعدين Allow.</div>
                </>
              ) : d.isIos ? <Step n="A">iPhone: Settings → Notifications → KTC Hub → Allow Notifications.</Step>
                : <Step n="A">Computer: click the lock at the left of the address bar → Notifications → Allow.</Step>}
              <div style={{ font: '400 12.5px/1.5 ' + SANS, color: C.mute, marginTop: 10 }}>Then close this box and open it again.</div>
            </div>
          )}
          {state === 'unsupported' && (
            <div data-phone-alerts="unsupported-text" style={{ font: '500 14px/1.5 ' + SANS, color: C.body, marginTop: 12 }}>
              This browser cannot show alerts. On an Android phone use Chrome. On an iPhone use Safari, add the Hub to the Home Screen and open it from there.
            </div>
          )}
          {state === 'not_ready' && (
            <div data-phone-alerts="not-ready-text" style={{ font: '500 14px/1.5 ' + SANS, color: C.body, marginTop: 12 }}>
              Phone alerts are not switched on in the Hub yet. Nothing is wrong with your device.
            </div>
          )}

          {error ? <div data-phone-alerts="error" role="alert" style={{ font: '600 13.5px/1.45 ' + SANS, color: C.red, marginTop: 12 }}>{error}</div> : null}
          {note ? <div data-phone-alerts="note" style={{ font: '600 13.5px/1.45 ' + SANS, color: C.green, marginTop: 12 }}>{note}</div> : null}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
            {state === 'off' && <Btn mark="turn-on" gold onClick={onTurnOn} disabled={!!busy} sub="تشغيل التنبيهات">{busy === 'on' ? 'Turning on…' : 'Turn on alerts on this device'}</Btn>}
            {(state === 'on' || state === 'on_phone') && <Btn mark="test" gold onClick={onTest} disabled={!!busy} sub="تجربة">{busy === 'test' ? 'Sending…' : 'Send me a test alert'}</Btn>}
            {state === 'on' && canTurnOff && <Btn mark="turn-off" onClick={onTurnOff} disabled={!!busy} sub="إيقاف التنبيهات">{busy === 'off' ? 'Turning off…' : 'Turn off on this device'}</Btn>}
            {canInstall && !d.standalone && <Btn mark="install" onClick={onInstall} disabled={!!busy}>Install the Hub app on this device</Btn>}
          </div>
          {state === 'on' && !canTurnOff && (
            <div data-phone-alerts="stays-on" style={{ font: '500 13px/1.5 ' + SANS, color: C.sub, marginTop: 10 }}>
              Alerts stay on for everyone: this is how the Hub reaches you. Signing out of the Hub on this device stops them here; signing in again brings them back.
            </div>
          )}
          {reach ? <ReachList reach={reach} armed={armed} onRemoveDevice={onRemoveDevice} /> : null}

          {d.isAndroid && !d.standalone && !canInstall && state !== 'not_ready' && (
            <div data-phone-alerts="android-tip" style={{ font: '400 12.5px/1.5 ' + SANS, color: C.mute, marginTop: 12 }}>
              To have the Hub as an app on this phone: in Chrome tap the three dots at the top right → Add to Home screen → Install.
            </div>
          )}
        </div>
        <div style={{ padding: '10px 16px', borderTop: '1px solid ' + C.line, font: '400 11.5px/1.4 ' + SANS, color: C.mute }}>
          This is for this device only. Turn it on once on every phone you carry, and on your computer if you like. The alert never shows the message itself.
        </div>
      </div>
    </div>
  );
}

// ---- v55.83-AIC.2 — "Phone alerts" on Home (Max 20 Dec 2026: "all of these alerts should come under my work feed, a separate place
// that talks about phone alerts. Okay, so I can find my phone alerts also on my dashboard.") ----
// Every alert the Hub sent this person in the last two weeks, newest first, with where it rang and an Open button that goes to the
// record the alert is about. v55.83-AIC.3 (Max 20 Dec: "The ones that are still not completed stay up in the feed, and the one
// that's completed, it'll go up into a filter that's completed"): two views. Waiting for you = not completed yet (NEW until this
// person opened it). Completed = answered, closed or acknowledged, with how. The drawing alone (no store, no browser calls), so
// the tests can render it.
// v55.83-ALW: waits = the messages that still wait for this person (null = not known), with waitBusy, waitWrong, onWaitOpen, onWaitAck. They stand
// on top until they are answered or acknowledged, not only until they are read, and an alert about one of them is not shown beside it.
export function PhoneAlertsList({ list, view, onView, all, onToggleAll, onOpen, onGotIt, fmtWhen, waits, waitBusy, waitWrong, onWaitOpen, onWaitAck }) {
  var letters = waits || [];
  var parts = alertParts(alertsBeside(list, letters));
  var fresh = parts.waiting.filter(function (a) { return !a.opened_at && !a.slept_at; }); // v55.83-AJK: a sleeping alert is not new
  var news = fresh.length + waitParts(letters).fresh.length;
  var v = view === 'done' ? 'done' : 'waiting';
  var pool = v === 'done' ? parts.done : parts.waiting;
  // everything that waits is shown; of the completed ones the newest five, "Show all" brings the rest
  var short = v === 'done' ? parts.done.slice(0, 5) : parts.waiting;
  var shown = all ? pool : short;
  var canToggle = pool.length > short.length;
  var when = function (iso) { try { return fmtWhen ? fmtWhen(iso) : new Date(iso).toLocaleString(); } catch (e) { return ''; } };
  var plain = function (t) { return String(t || '').replace(/^KTC Hub · /, ''); };
  var tab = function (key, label, n) {
    var on = v === key;
    return (
      <button type="button" data-phone-alerts="feed-view" data-view={key} aria-pressed={on ? 'true' : 'false'} onClick={function () { if (onView) { onView(key); } }}
        style={{ flex: '1 1 0', background: on ? '#ffffff' : '#000000', color: on ? '#000000' : C.text, border: 0, borderRight: key === 'waiting' ? '1px solid ' + C.line : 0, padding: '9px 10px', minHeight: 40, font: '700 12px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase', cursor: 'pointer' }}>
        {label} ({n})
      </button>
    );
  };
  return (
    <div data-phone-alerts="feed" role="region" aria-label="Phone alerts" style={{ background: C.bg, border: '1px solid ' + (news ? C.gold : C.line), borderRadius: 2, marginBottom: 12, fontFamily: SANS }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 12px', background: news ? C.gold : '#0b0d10', borderBottom: '1px solid ' + (news ? C.gold : C.line) }}>
        <span style={Object.assign({}, LBL, { color: news ? '#000000' : C.text })}>{waits ? 'Messages and alerts' : 'Phone alerts'}{news ? ' · ' + news + ' new' : ''}</span>
        <span dir="rtl" lang="ar" style={{ font: '600 12px Tahoma, "Segoe UI", Arial, sans-serif', color: news ? '#000000' : C.sub }}>{waits ? 'الرسايل والتنبيهات' : 'تنبيهات الهاتف'}</span>
      </div>
      <div style={{ display: 'flex', borderBottom: '1px solid ' + C.line }}>
        {tab('waiting', 'Waiting for you', parts.waiting.length + letters.length)}
        {tab('done', 'Completed', parts.done.length)}
      </div>
      {v === 'waiting' && letters.length ? <WaitingMessages rows={letters} busy={waitBusy} wrong={waitWrong} onOpen={onWaitOpen} onAck={onWaitAck} /> : null}
      {v === 'waiting' && letters.length && pool.length ? <div data-phone-alerts="feed-others" style={Object.assign({}, LBL, { fontSize: 12, color: C.gold, background: '#000000', padding: '8px 14px', borderTop: '1px solid ' + C.line })}>Other alerts · {pool.length}</div> : null}
      {!pool.length ? v === 'waiting' && letters.length ? null : (
        <div data-phone-alerts="feed-empty" style={{ padding: '10px 12px', font: '500 13.5px/1.45 ' + SANS, color: C.sub }}>
          {v === 'done' ? 'Nothing completed in the last two weeks.' : 'Nothing is waiting for you. Every alert the Hub sends to your phone is also listed here.'}
        </div>
      ) : shown.map(function (a) {
        var isDone = !!a.done_at;
        var isAsleep = !isDone && !!a.slept_at; // v55.83-AJK: put to sleep by the owner; it waits until its work is no longer open
        var isNew = !isDone && !a.opened_at && !isAsleep;
        var state = isDone ? 'done' : isAsleep ? 'asleep' : isNew ? 'new' : 'opened';
        var chip = isDone ? { t: 'Done', bg: C.green, fg: '#000000' } : isAsleep ? { t: 'Sleeping', bg: '#ffffff', fg: '#000000' } : isNew ? { t: 'New', bg: C.gold, fg: '#000000' } : { t: 'Opened', bg: C.line, fg: C.text };
        return (
          <div key={a.id} data-phone-alerts="feed-row" data-new={isNew ? '1' : '0'} data-state={state} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 12px', borderTop: '1px solid ' + C.line, boxShadow: isNew ? 'inset 4px 0 0 ' + C.gold : 'none' }}>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <span style={Object.assign({}, LBL, { display: 'inline-block', background: chip.bg, color: chip.fg, padding: '3px 8px', borderRadius: 2, marginBottom: 5 })}>{chip.t}</span>
              <div style={{ font: '700 14px/1.35 ' + SANS, color: C.text }}>{plain(a.title)}</div>
              {a.topic ? <div data-phone-alerts="feed-topic" style={{ font: '700 13px/1.4 ' + SANS, color: C.gold, marginTop: 2, overflowWrap: 'anywhere' }}>SUBJECT: <bdi>{a.topic}</bdi></div> : null}
              {a.body ? <div style={{ whiteSpace: 'pre-line', unicodeBidi: 'plaintext', font: '500 13px/1.4 ' + SANS, color: C.body, marginTop: 2 }}>{a.body}</div> : null}
              <div style={{ font: '500 12px/1.4 ' + SANS, color: C.sub, marginTop: 3 }}>
                {when(a.at)} · {alertRangWords(a)}{a.opened_at ? ' · opened in the Hub ' + when(a.opened_at) : ''}
              </div>
              {isDone ? <div data-phone-alerts="feed-done" style={{ font: '600 12.5px/1.4 ' + SANS, color: C.green, marginTop: 3 }}>{a.done_how || 'Completed'} · {when(a.done_at)}</div> : null}
              {!isDone && !isNew && !isAsleep && alertWaitWords(a.what) ? <div data-phone-alerts="feed-open-note" style={{ font: '600 12.5px/1.4 ' + SANS, color: C.amber, marginTop: 3 }}>{alertWaitWords(a.what)}</div> : null}
              {isAsleep ? <div data-phone-alerts="feed-asleep-note" style={{ font: '600 12.5px/1.4 ' + SANS, color: C.text, marginTop: 3 }}>{ALERT_SLEEP_WORDS}</div> : null}
            </div>
            {a.url ? (
              <button type="button" data-phone-alerts="feed-open" onClick={function () { if (onOpen) { onOpen(a); } }}
                style={{ flex: '0 0 auto', background: isNew ? C.gold : '#000000', color: isNew ? '#000000' : C.text, border: '1px solid ' + (isNew ? C.gold : C.sub), borderRadius: 2, padding: '10px 16px', minHeight: 44, font: '700 13.5px ' + SANS, letterSpacing: '.04em', cursor: 'pointer' }}>
                OPEN
              </button>
            ) : a.what === 'team_message' ? (
              isDone ? null : <span style={{ flex: '0 0 auto', font: '500 12px/1.3 ' + SANS, color: C.sub, maxWidth: 110 }}>Acknowledge it in the message box</span>
            ) : !isDone ? (
              <button type="button" data-phone-alerts="feed-gotit" onClick={function () { if (onGotIt) { onGotIt(a); } }}
                style={{ flex: '0 0 auto', background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '10px 16px', minHeight: 44, font: '700 13.5px ' + SANS, letterSpacing: '.04em', cursor: 'pointer' }}>
                GOT IT
              </button>
            ) : null}
          </div>
        );
      })}
      {canToggle ? (
        <button type="button" data-phone-alerts="feed-all" onClick={onToggleAll}
          style={{ display: 'block', width: '100%', textAlign: 'left', background: '#0b0d10', color: C.text, border: 0, borderTop: '1px solid ' + C.line, padding: '9px 12px', font: '700 12px ' + SANS, letterSpacing: '.06em', textTransform: 'uppercase', cursor: 'pointer' }}>
          {all ? 'Show fewer' : 'Show all ' + pool.length + ' completed'}
        </button>
      ) : null}
    </div>
  );
}
// The same list, fed from the page's one store. It shows nothing until the Hub has answered (and nothing when signed out).
export function PhoneAlertsFeed({ onOpenLink, fmtWhen }) {
  var chats = useChats(); // v55.83-ALW: what still waits for me, from the store of Messages (nothing more is read for it)
  var [, setTick] = useState(0);
  var [all, setAll] = useState(false);
  var [view, setView] = useState('waiting');
  useEffect(function () {
    var fn = function () { setTick(function (k) { return k + 1; }); };
    alertsBox.listeners.push(fn);
    loadMyAlerts(false);
    return function () { alertsBox.listeners = alertsBox.listeners.filter(function (x) { return x !== fn; }); };
  }, []);
  if (!alertsBox.list && !(chats.waits && chats.waits.length)) { return null; }
  return <PhoneAlertsList list={alertsBox.list || []} waits={chats.waits} waitBusy={chats.waitBusy} waitWrong={chats.waitWrong} onWaitOpen={openWaiting} onWaitAck={ackWaiting} view={view} onView={function (k) { setView(k); setAll(false); }} all={all} fmtWhen={fmtWhen}
    onToggleAll={function () { setAll(function (x) { return !x; }); }}
    onGotIt={function (a) { alertsBox.done[a.id] = true; markMyAlertOpened(a.id); }}
    onOpen={function (a) { alertsBox.done[a.id] = true; cameFrom(a); markMyAlertOpened(a.id); if (onOpenLink && a.url) { onOpenLink(a.url); } }} />;
}

// ---- v55.83-AIC.3 — an alert pops up on every screen (Max 20 Dec 2026: "when I respond, that it also opens on their portal with a
// pop-up box ... wherever they are in the portal ... So they have to acknowledge, okay, that there's a message and go right there,
// or ... remind me later ... And remind me later will just close the pop-up box.") ----
// One box at a time, the newest alert first: an alert that waits for this person and that they have not opened yet. "Open it" goes
// to the record the alert is about (the same door as the alert itself) and counts as opened. "Remind me later" only closes the box:
// the alert keeps waiting on Home → Phone alerts and the box comes back in 30 minutes, or the next time the Hub is opened.
// A team message is not shown here: it has its own box with Acknowledge (TeamMessagePopup), which stays in front of this one.
// The buttons answer only after a short moment and the keyboard is taken off the screen below, so a click or a key that was
// already on its way cannot press them. Look: the approved sharp black, every colour set inline.
export var ALERT_POP_ARM_MS = 900;
// onSleep (v55.83-AJK) = the owner's third button, only on an alert about work somebody else has to finish; null = no such button.
// seen (v55.83-AKC) = the alert was tapped again after it was opened: the box says so, and its second button only closes it.
// v55.83-ALK — an alert about a meeting: 'soon' until a minute before it starts, then 'on'; '' for every other alert
function meetingWaits(a) { var at = a && (a.what === 'meeting_soon' || isEarlyReminder(a)) ? startOfAlert(a) : 0; return !at ? '' : Date.now() + alertsBox.skew < at - 60000 ? 'soon' : 'on'; }
// answer (v55.83-ALU) = the buttons that answer it at once, for an alert about a calendar entry (MeetingAnswer.jsx AlertAnswer)
export function AlertPopupCard({ alert, count, fmtWhen, armed, onOpen, onLater, onSleep, answer }) {
  var part = useSeen();
  var [asks, setAsks] = useState(false); // v55.83-ALU: buttons to answer stand under the words, always in sight; then Open it is not the first thing to press
  var a = alert;
  if (!a) { return null; }
  var seen = !!(a.done_at || a.slept_at);
  var words = boxWords(a); var how = words.how; // v55.83-AKC — Max 25 Dec 2026: "something to show them what they need to do to resolve it"
  var more = Math.max(0, Number(count || 1) - 1);
  var when = '';
  try { when = fmtWhen ? fmtWhen(a.at) : ''; } catch (e) { when = ''; }
  var goes = !!a.url;
  var ready = !!armed;
  var meets = meetingWaits(a); // v55.83-ALK: 'soon' | 'on' | ''
  var second = seen || meets === 'on' ? ['Close', 'إغلاق'] : meets ? ['Remind me when it starts', 'فكّرني لما يبدأ'] : ['Remind me later', 'ذكّرني لاحقاً'];
  return (
    <div data-phone-alerts="pop-veil" style={Object.assign({ position: 'fixed', zIndex: 990, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, boxSizing: 'border-box', overflow: 'auto' }, part)}>
      <div data-phone-alerts="pop" role="dialog" aria-modal="true" aria-labelledby="alert-pop-title" tabIndex={-1}
        style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, width: '100%', maxWidth: 540, maxHeight: '100%', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', outline: 'none', fontFamily: SANS }}>
        <div style={{ background: C.gold, color: '#000000', padding: '8px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={Object.assign({}, LBL, { color: '#000000' })}>Alert for you</span>
          <span style={{ font: '700 11px ' + SANS, letterSpacing: '.08em', color: '#000000', whiteSpace: 'nowrap' }}>{more > 0 ? '1 OF ' + (more + 1) : 'KTC HUB'}</span>
        </div>
        <div style={{ padding: '16px 16px 4px', overflowY: 'auto', minHeight: 0 }}>
          <h2 id="alert-pop-title" dir="auto" style={{ font: '700 20px/1.3 ' + SANS, color: C.text, margin: 0, overflowWrap: 'anywhere' }}>{soonTitle(a, Date.now() + alertsBox.skew)}</h2>
          {a.topic ? <div data-phone-alerts="pop-topic" style={{ font: '700 16px/1.4 ' + SANS, color: C.gold, marginTop: 8, overflowWrap: 'anywhere' }}>SUBJECT: <bdi>{a.topic}</bdi></div> : null}
          {words.body ? <div data-phone-alerts="pop-body" dir="auto" style={{ whiteSpace: 'pre-line', unicodeBidi: 'plaintext', font: '400 15px/1.6 ' + SANS, color: C.body, marginTop: 10, overflowWrap: 'anywhere' }}>{words.body}</div> : null}
          {how && !asks ? <div data-phone-alerts="pop-how" style={{ marginTop: 12, padding: '10px 12px', borderLeft: '3px solid ' + C.gold, background: '#111111' }}><div style={Object.assign({}, LBL, { color: C.gold })}>What to do</div><div style={{ font: '600 15px/1.5 ' + SANS, color: C.text, marginTop: 4, whiteSpace: 'pre-line', unicodeBidi: 'plaintext' }}>{how}</div></div> : null}
          <div style={{ font: '600 12px/1.4 ' + SANS, color: C.gold, marginTop: 14 }}>{when ? when + ' · ' : ''}{alertRangWords(a)}</div>
          {seen ? <div data-phone-alerts="pop-seen" style={{ font: '600 13px/1.45 ' + SANS, color: C.green, marginTop: 6 }}>{a.slept_at && !a.done_at ? 'You put this alert to sleep. It stays open until the task is finished.' : alertCloses(a.what) === 'open' && a.done_how !== ALERT_DONE.task_done ? 'You opened this alert before.' : a.done_how}</div> : null}
          {!seen && a.opened_at && alertWaitWords(a.what) ? <div data-phone-alerts="pop-again" style={{ font: '600 13px/1.45 ' + SANS, color: C.amber, marginTop: 6 }}>{alertWaitWords(a.what)}</div> : null}
        </div>
        <div style={{ padding: '12px 16px 16px' }}>
          {typeof answer === 'function' ? answer(setAsks) : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" data-phone-alerts="pop-open" disabled={!ready} onClick={onOpen}
              style={{ flex: asks ? '1 1 110px' : '1 1 200px', background: asks ? '#000000' : C.gold, color: asks ? C.text : '#000000', border: asks ? '1px solid ' + C.sub : 0, borderRadius: 2, padding: '10px 16px', minHeight: 52, cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.55 }}>
              <span style={{ display: 'block', font: '700 14px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>{goes ? 'Open it' : 'Got it'}</span>
              <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12px Tahoma, "Segoe UI", Arial, sans-serif', marginTop: 2 }}>{goes ? 'افتحها' : 'تم'}</span>
            </button>
            <button type="button" data-phone-alerts="pop-later" disabled={!ready} onClick={onLater}
              style={{ flex: asks ? '1 1 130px' : '1 1 160px', background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '10px 14px', minHeight: 52, cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.55 }}>
              <span style={{ display: 'block', font: '700 13px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>{second[0]}</span>
              <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12px Tahoma, "Segoe UI", Arial, sans-serif', marginTop: 2 }}>{second[1]}</span>
            </button>
            {onSleep ? (
              <button type="button" data-phone-alerts="pop-sleep" disabled={!ready} onClick={onSleep}
                style={{ flex: '1 1 120px', background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '10px 14px', minHeight: 52, cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.55 }}>
                <span style={{ display: 'block', font: '700 13px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>Sleep</span>
                <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12px Tahoma, "Segoe UI", Arial, sans-serif', marginTop: 2 }}>نوم</span>
              </button>
            ) : null}
          </div>
          <div style={{ font: '400 12px/1.45 ' + SANS, color: C.sub, marginTop: 10 }}>
            {goes ? 'Open it takes you there and leaves the screen you are on: save what you are typing first, or press ' + second[0] + '. ' : ''}
            {seen ? 'Close only closes this box.' : meets === 'on' ? 'Close puts this alert away. The meeting stays in the calendar.' : meets ? 'Remind me when it starts closes this box until the meeting starts.' : 'Remind me later closes this box. The alert stays on Home under Phone alerts, and this box comes back in 30 minutes.'}{more > 0 ? ' ' + more + ' more after this one.' : ''}
          </div>
          {onSleep ? (
            <div data-phone-alerts="pop-sleep-note" style={{ font: '400 12px/1.45 ' + SANS, color: C.sub, marginTop: 6 }}>
              Sleep puts this box away for good. Only you have this button. The alert stays open on Home under Phone alerts and closes by itself when the task is finished.
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
// The box itself, fed from the page's one store. The page draws it once, beside the team message box.
// ticketLists (v55.83-AJG) = { call, seen, busy, onOpen(where, row), onAll(where) }: how a daily ticket list is read and opened on this
// page; busy = the person is in one of the lists, or on a ticket opened from it.
// openLists (v55.83-AKZ) = { call, seen, busy, onOpen(list, row, data) }: the same for the daily lists of open work.
// answerOf (v55.83-ALU) = (id of a calendar entry, { ready, open, seen, shown }) → the buttons to answer it in the box itself; shown(yes) = they stand there
export function PhoneAlertsPopup({ onOpenLink, fmtWhen, ticketLists, openLists, answerOf }) {
  var [, setTick] = useState(0);
  var [armed, setArmed] = useState(false);
  var [mounted, setMounted] = useState(false);
  var hostRef = useRef(null);
  useEffect(function () {
    setMounted(true);
    var fn = function () { setTick(function (k) { return k + 1; }); };
    alertsBox.listeners.push(fn);
    return function () { alertsBox.listeners = alertsBox.listeners.filter(function (x) { return x !== fn; }); };
  }, []);
  var now = Date.now();
  var chats = useChats().ready;
  var due = alertsBox.list ? alertsToPop(alertsBox.list, { nowMs: now, later: alertsBox.later, again: alertsBox.again, chats: chats }) : [];
  // v55.83-AKC: the alert that was tapped comes first, also when it was opened before
  var front = alertsBox.front && alertsBox.list ? alertsBox.list.filter(function (x) { return x && x.id === alertsBox.front; })[0] || null : null;
  // v55.83-ALP: a meeting that starts soon is the next one, then the newest. While the person is in something they opened (held), only the alert
  // they ask for comes: the one that was tapped, or NEXT. The others are counted there and nothing about them changes.
  var held = useHeld('alert-box'); var waiting = due.filter(function (x) { return x !== front && !(alertsBox.asking && x.what === 'setup_both'); });
  var byTheClock = function (x) { return !!meetingWaits(x) || isCalendarAlert(x.what); }; // a meeting in 15 minutes, a reminder at its time
  // v55.83-AMQ: while the one list is on the screen, or the person goes through it, nothing else comes; and what was on it already does not come once more
  // as a box. A meeting at its time always comes, and a tapped alert (front) shows its box as before.
  var quiet = useQuiet(); var comes = function (x) { return byTheClock(x) || !(quiet || onTheList(x.at)); };
  due = due.filter(comes); waiting = waiting.filter(comes);
  var nextUp = waiting.filter(function (x) { return meetingWaits(x); })[0] || waiting[0] || null;
  useWaits('alerts', waiting.length, nextUp ? (meetingWaits(nextUp) ? soonTitle(nextUp, now + alertsBox.skew) : nextUp.title || '').replace(/^KTC Hub · /, '') : '', !!nextUp && !!meetingWaits(nextUp), function () { putInFront(nextUp.id); });
  if (front) { due = [front].concat(due.filter(function (x) { return x.id !== front.id; })); }
  if (ticketLists && ticketLists.busy) { due = due.filter(function (x) { return x === front || !listLink(x.url); }); } // v55.83-AJG: one ticket list at a time; the next one comes when this one is put away
  if (openLists && openLists.busy) { due = due.filter(function (x) { return x === front || !openLink(x.url); }); } // v55.83-AKZ
  if (alertsBox.asking) { due = due.filter(function (x) { return x.what !== 'setup_both'; }); } // v55.83-AKN
  var a = !front && (held || tappedMessageWaits()) ? null : due[0] || null; // the message that was tapped is read first
  var aId = a ? a.id : null;
  var tapped = front && a === front ? a.id : null; // it was asked for: nothing covers it either
  useEffect(function () { nowOpen('alert-box', tapped); return function () { nowOpen('alert-box', null); }; }, [tapped]);
  useEffect(function () { popUp('alert', aId); return function () { popUp('alert', ''); }; }, [aId]); // v55.83-ALX
  var next = alertsBox.list ? nextReminder(alertsBox.list, { nowMs: now, later: alertsBox.later, again: alertsBox.again }) : 0;
  // an alert comes on top: take the keyboard off the screen below, and let the buttons answer after a moment
  useEffect(function () {
    if (!aId) { return undefined; }
    setArmed(false);
    try {
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
      var box = hostRef.current && hostRef.current.querySelector('[data-phone-alerts="pop"]');
      if (box && box.focus) { box.focus(); }
    } catch (e) { /* the box still works without the focus move */ }
    var t = setTimeout(function () { setArmed(true); }, ALERT_POP_ARM_MS);
    return function () { clearTimeout(t); };
  }, [aId, mounted]);
  // a box that was put off comes back by itself when its time is up
  useEffect(function () {
    if (!next) { return undefined; }
    var t = setTimeout(function () { setTick(function (k) { return k + 1; }); }, Math.max(0, next - Date.now()) + 50);
    return function () { clearTimeout(t); };
  }, [next]);
  if (!a) { return null; }
  var open = function () {
    if (!armed) { return; }
    alertsBox.done[a.id] = true; frontGone(a.id);
    if (a.url) { cameFrom(a); } // v55.83-AKC. ALP: the page says what is open now (nowOpen), so the other boxes wait
    // v55.83-AIG: a reminder at sign-in was opened before; the box goes, and the alert keeps waiting on Home until it is finished
    if (a.opened_at) { delete alertsBox.again[a.id]; tellAlerts(); } else { markMyAlertOpened(a.id); }
    if (a.url && onOpenLink) { onOpenLink(a.url); }
  };
  var later = function () { if (armed) { frontGone(a.id); var m = meetingWaits(a); if (a.done_at || a.slept_at) { tellAlerts(); } else if (m === 'on') { seen(); } else { remindMyAlertLater(a.id, m ? startOfAlert(a) : 0); } } };
  var sleep = alertsBox.maySleep && alertSleeps(a.what) && !a.done_at && !a.slept_at ? function () { if (armed) { frontGone(a.id); sleepMyAlert(a.id); } } : null; // v55.83-AJK: the owner only, a task alert only
  var where = ticketLists ? listLink(a.url) : null; // v55.83-AJG: the list itself, with OPEN beside every ticket
  var list = openLists ? openLink(a.url) : ''; // v55.83-AKZ: with OPEN beside every record
  var seen = function () { alertsBox.done[a.id] = true; frontGone(a.id); chose(a); if (a.opened_at) { delete alertsBox.again[a.id]; tellAlerts(); } else { markMyAlertOpened(a.id); } };
  var entry = answerOf && a.what === 'meeting_change' ? String(a.url || '').match(/\?meet=([0-9a-f-]{36})$/i) : null;
  var card = (
    <div ref={hostRef} data-phone-alerts="pop-host">
      {where ? <TicketListPop key={a.id} where={where} count={due.length} when={fmtWhen ? fmtWhen(a.at) : ''} ready={armed} seen={ticketLists.seen} call={ticketLists.call} fmtWhen={fmtWhen}
        onOpen={function (row) { if (armed) { seen(); ticketLists.onOpen(where, row); } }} onAll={function () { if (armed) { seen(); ticketLists.onAll(where); } }} onDone={seen} onLater={later} />
        : list ? <OpenListPop key={a.id} list={list} count={due.length} when={fmtWhen ? fmtWhen(a.at) : ''} ready={armed} seen={openLists.seen} call={openLists.call}
          onOpen={function (row, data) { if (armed) { seen(); openLists.onOpen(list, row, data); } }} onDone={seen} onLater={later} />
        : <AlertPopupCard alert={a} count={due.length} fmtWhen={fmtWhen} armed={armed} onOpen={open} onLater={later} onSleep={sleep} answer={entry ? function (shown) { return answerOf(entry[1].toLowerCase(), { ready: armed, open: open, seen: seen, shown: shown }); } : null} />}
    </div>
  );
  if (mounted && typeof document !== 'undefined' && document.body) { return createPortal(card, document.body); }
  return card;
}

// ---- v55.83-AIC — everyone reachable, always (Max 20 Dec 2026: "It shouldn't be a turn off") ----
// The Hub's own record of a device decides whether it rings, never something remembered on the device. So Sign out, the owner's
// Turn off and Remove only mark the device's line in the Hub; the device keeps its alert address. That is why a removed phone stays
// off after a sign-out, in a new tab or with cleared storage, and why signing in again needs no new question to the phone.

// Give this device an alert address for this Hub key. It asks the person nothing, so it is only called when alerts are already allowed.
function ensureSub(publicKey) {
  return navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
    return reg.pushManager.getSubscription().then(function (old) {
      var make = function () { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }); };
      if (!old) { return make(); }
      if (old.options && old.options.applicationServerKey && !sameKey(old.options.applicationServerKey, publicKey)) { return old.unsubscribe().then(make); }
      return old;
    });
  });
}

// The person pressed Sign out: this device stops ringing for them. Called by the page BEFORE the sign-in is dropped (the Hub needs
// the sign-in to mark the device). It never holds the sign-out up for more than 2.5 seconds and never fails it.
export function stopAlertsHere(call) {
  var work;
  forgetLoginNote(); // v55.83-AIG: the next sign-in in this window reminds of what still waits
  try {
    work = currentSub().then(function (sub) {
      if (!sub || !call) { return null; }
      return call({ action: 'sign_out_device', endpoint: sub.endpoint });
    }).catch(function () { return null; });
  } catch (e) { work = Promise.resolve(null); }
  return Promise.race([work, new Promise(function (resolve) { setTimeout(resolve, 2500); })]);
}

// The bar that stays at the bottom of a phone or tablet until alerts are on there. 'turn_on' is one tap; the other three need steps,
// so the button opens the Phone alerts box, and only those three can be put away until the Hub is opened again.
export var GATE_TEXT = {
  turn_on: { line: 'Phone alerts are required. Turn them on for this phone.', button: 'Turn on', ar: 'تشغيل التنبيهات' },
  ios_install: { line: 'Phone alerts are required. On an iPhone, add the Hub to your Home Screen first.', button: 'Show me how', ar: 'التنبيهات مطلوبة' },
  blocked: { line: 'Phone alerts are required, and they are blocked on this phone.', button: 'Show me how', ar: 'التنبيهات مطلوبة' },
  unsupported: { line: 'Phone alerts are required, and this browser cannot show them.', button: 'Show me how', ar: 'التنبيهات مطلوبة' },
};
export function PhoneAlertsGate({ gate, busy, error, onPress, onHide }) {
  var g = GATE_TEXT[gate];
  if (!g) { return null; }
  return (
    <div data-phone-alerts="gate" data-gate={gate} role="region" aria-label="Phone alerts"
      style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 45, background: '#000000', borderTop: '2px solid ' + C.gold, boxShadow: '0 -12px 40px rgba(0,0,0,0.85)',
        padding: '10px 12px calc(10px + env(safe-area-inset-bottom, 0px)) 12px', display: 'flex', alignItems: 'center', gap: 10, fontFamily: SANS }}>
      <div style={{ flex: '1 1 auto', minWidth: 0 }}>
        <div style={{ font: '700 13.5px/1.35 ' + SANS, color: C.text }}>{g.line}</div>
        <div dir="rtl" style={{ font: '600 12px/1.3 ' + SANS, color: C.gold, marginTop: 2 }}>{g.ar}</div>
        {error ? <div data-phone-alerts="gate-error" role="alert" style={{ font: '600 12.5px/1.35 ' + SANS, color: C.red, marginTop: 4 }}>{error}</div> : null}
      </div>
      <button type="button" data-phone-alerts="gate-press" onClick={onPress} disabled={!!busy}
        style={{ flex: '0 0 auto', background: C.gold, color: '#000000', border: '1px solid ' + C.gold, borderRadius: 2, padding: '10px 14px', minHeight: 44, font: '700 13.5px ' + SANS, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
        {busy ? 'Turning on…' : g.button}
      </button>
      {onHide ? (
        <button type="button" data-phone-alerts="gate-hide" onClick={onHide} aria-label="Put this away until the Hub is opened again"
          style={{ flex: '0 0 auto', background: '#000000', color: C.sub, border: '1px solid ' + C.line, borderRadius: 2, padding: '10px 10px', minHeight: 44, font: '600 12.5px ' + SANS, cursor: 'pointer' }}>Later</button>
      ) : null}
    </div>
  );
}

// ---- v55.83-AJK — the same demand on a computer (Max 24 Dec 2026: "Are those instructions on their hub as soon as they open it so
// that they have to turn on alerts on their system?" ... "specifically on the hub first, and then on the phone. But they have to do
// it on the hub. Requirement."). A box in the middle of the screen with the steps and one button. Like the bar on a phone, the
// one-press state cannot be put away unless that press just failed; blocked and unsupported can be put away until the Hub is opened
// again. gate 'done' = it was just switched on here: the box then gives the steps for the phone. Alerts for you open in front of it.
export var DESK_GATE_TEXT = {
  turn_on: { title: 'Turn on Hub alerts on this computer', ar: 'تشغيل تنبيهات الهب على هذا الكمبيوتر', button: 'Turn on alerts' },
  blocked: { title: 'Hub alerts are blocked on this computer', ar: 'التنبيهات محظورة على هذا الكمبيوتر', button: '' },
  unsupported: { title: 'This browser cannot show Hub alerts', ar: 'هذا المتصفح لا يعرض التنبيهات', button: '' },
  done: { title: 'Alerts are on for this computer', ar: 'التنبيهات تعمل على هذا الكمبيوتر', button: 'Send me a test alert' },
};
export function PhoneAlertsDeskGate({ gate, busy, error, note, phoneOn, slow, onPress, onHide, onTest, onClose }) {
  var g = DESK_GATE_TEXT[gate];
  if (!g) { return null; }
  var done = gate === 'done';
  return (
    <div data-phone-alerts="desk-veil" style={{ position: 'fixed', inset: 0, zIndex: 880, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16, overflow: 'auto' }}>
      <div data-phone-alerts="desk-gate" data-gate={gate} role="dialog" aria-modal="true" aria-labelledby="desk-gate-title"
        style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, width: '100%', maxWidth: 560, margin: '48px 0', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', fontFamily: SANS }}>
        <div style={{ background: done ? C.green : C.gold, color: '#000000', padding: '8px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={Object.assign({}, LBL, { color: '#000000' })}>{done ? 'Hub alerts · step 2 of 2: your phone' : 'Hub alerts · required · step 1 of 2: this computer'}</span>
          <span dir="rtl" lang="ar" style={{ font: '600 12px Tahoma, "Segoe UI", Arial, sans-serif', color: '#000000' }}>{done ? 'الخطوة ٢ من ٢' : 'مطلوب'}</span>
        </div>
        <div style={{ padding: '16px 18px 18px' }}>
          <h2 id="desk-gate-title" style={{ font: '700 20px/1.3 ' + SANS, color: C.text, margin: 0 }}>{g.title}</h2>
          <div dir="rtl" lang="ar" style={{ font: '600 13px/1.4 Tahoma, "Segoe UI", Arial, sans-serif', color: C.gold, marginTop: 4 }}>{g.ar}</div>
          {gate === 'turn_on' ? (
            <div data-phone-alerts="desk-steps">
              <div style={{ font: '400 14px/1.55 ' + SANS, color: C.sub, marginTop: 10 }}>
                Everyone has to do this once on each computer they use. After it, this computer rings when you get a message, a ticket or a signature to give, also when the Hub is behind another window.
              </div>
              <Step n="1">Press the gold button below.</Step>
              <Step n="2">The browser asks near the address bar at the top. Press Allow.</Step>
              <Step n="3">No question? Click the small bell or lock at the address bar, choose Allow for notifications, then press the gold button again.</Step>
            </div>
          ) : null}
          {gate === 'blocked' ? (
            <div data-phone-alerts="desk-steps">
              <div style={{ font: '600 14px/1.55 ' + SANS, color: C.red, marginTop: 10 }}>The browser was told to block alerts from the Hub, so the Hub cannot ask again. Allow them once:</div>
              <Step n="1">Click the lock (or the small sliders) just left of the Hub address at the top.</Step>
              <Step n="2">Find Notifications and set it to Allow.</Step>
              <Step n="3">Reload the page (F5). This box then gives you the Turn on button.</Step>
            </div>
          ) : null}
          {gate === 'unsupported' ? (
            <div data-phone-alerts="desk-steps" style={{ font: '500 14px/1.55 ' + SANS, color: C.body, marginTop: 10 }}>
              Open the Hub in Google Chrome or Microsoft Edge on this computer. Those can ring. A private (incognito) window cannot.
            </div>
          ) : null}
          {done ? (
            <div data-phone-alerts="desk-phone">
              <div style={{ font: '600 14px/1.55 ' + SANS, color: C.green, marginTop: 10 }}>This computer now rings. Send yourself a test alert to see it.</div>
              {phoneOn ? (
                <div data-phone-alerts="desk-phone-on" style={{ font: '500 14px/1.55 ' + SANS, color: C.body, marginTop: 10 }}>Your phone already gets the alerts. You are all set.</div>
              ) : (
                <div data-phone-alerts="desk-phone-steps">
                  {/* v55.83-AKG: the code opens hub.ktcus.com/phone on the phone, with the button and the steps for that phone */}
                  <div data-phone-alerts="desk-phone-code" style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', marginTop: 14 }}>
                    <PhoneCode size={150} />
                    <div style={{ flex: '1 1 220px', minWidth: 0, font: '600 15px/1.5 ' + SANS, color: C.text }}>Quickest way: point the camera of your phone at this code and tap the link. The phone then shows what to press.</div>
                  </div>
                  <div style={Object.assign({}, LBL, { color: C.gold, marginTop: 16 })}>Now your phone · Android</div>
                  <Step n="1">Open Chrome on the phone, go to hub.ktcus.com and sign in.</Step>
                  <Step n="2">Press Turn on in the black bar at the bottom, then Allow.</Step>
                  <div style={Object.assign({}, LBL, { color: C.gold, marginTop: 16 })}>Now your phone · iPhone</div>
                  <Step n="1">Open hub.ktcus.com in Safari. Tap Share (the square with the arrow), then Add to Home Screen, then Add.</Step>
                  <Step n="2">Open KTC Hub from that new icon and sign in.</Step>
                  <Step n="3">Press Turn on in the black bar at the bottom, then Allow.</Step>
                </div>
              )}
            </div>
          ) : null}
          {slow && gate === 'turn_on' && !error ? (
            <div data-phone-alerts="desk-slow" style={{ font: '600 13.5px/1.5 ' + SANS, color: C.amber, marginTop: 12 }}>
              No question from the browser? Look at the right end of the address bar for a small bell. Click it and choose Allow. If this box does not change after that, press F5.
            </div>
          ) : null}
          {error ? <div data-phone-alerts="desk-error" role="alert" style={{ font: '600 13.5px/1.45 ' + SANS, color: C.red, marginTop: 12 }}>{error}</div> : null}
          {note && done ? <div data-phone-alerts="desk-note" style={{ font: '600 13.5px/1.45 ' + SANS, color: C.green, marginTop: 12 }}>{note}</div> : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            {gate === 'turn_on' ? <Btn mark="desk-press" gold onClick={onPress} disabled={!!busy} sub="تشغيل التنبيهات">{busy ? 'Turning on…' : g.button}</Btn> : null}
            {done ? <Btn mark="desk-test" gold onClick={onTest} disabled={!!busy} sub="تجربة">{busy ? 'Sending…' : g.button}</Btn> : null}
            {done ? <Btn mark="desk-close" onClick={onClose} sub="إغلاق">Close</Btn> : null}
            {!done && onHide ? <Btn mark="desk-hide" onClick={onHide} sub="لاحقاً">Later</Btn> : null}
          </div>
          {!done ? (
            <div style={{ font: '400 12px/1.45 ' + SANS, color: C.mute, marginTop: 10 }}>
              {gate === 'turn_on' && !onHide ? 'This box stays until alerts are on for this computer.' : 'Later puts this box away until the Hub is opened again.'}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function PhoneAlerts({ open, onClose, onOpen, signedIn, isOwner, call, onOpenLink }) {
  var [mounted, setMounted] = useState(false);
  var [device, setDevice] = useState(null);
  var [serverReady, setServerReady] = useState(null); // null = not asked yet
  var [publicKey, setPublicKey] = useState('');
  var [subscribed, setSubscribed] = useState(false);
  var [mine, setMine] = useState(null);
  var [computerOn, setComputerOn] = useState(null); // v55.83-AKN: the same for a computer; null = the Hub did not say yet
  var [phoneOn, setPhoneOn] = useState(false); // v55.83-AIC.2: the Hub's record says a phone or tablet of this person already rings
  var [busy, setBusy] = useState('');
  var [error, setError] = useState('');
  var [note, setNote] = useState('');
  var [canInstall, setCanInstall] = useState(false);
  var [hidden, setHidden] = useState(false); // the bar was put away until the Hub is opened again (never for the one-tap state)
  var [deskDone, setDeskDone] = useState(false); // v55.83-AJK: alerts were just switched on in the computer box: it now gives the steps for the phone
  var deskAsk = useRef(false); // the press came from the computer box
  var [deskSlow, setDeskSlow] = useState(false); // the browser's question did not come, or stayed unanswered: nobody is left stuck behind the box
  var [unsure, setUnsure] = useState(false); // the Hub could not say whether this computer is on (its check failed): the box does not ask on a guess
  var [settled, setSettled] = useState(false); // the first check of this device has finished (the bar waits for it, so it never flashes while a phone reconnects)
  var [getBox, setGetBox] = useState(''); // v55.83-AKG: the message "Get the KTC Hub on your phone": '' | 'ask' | 'done' (the phone rings since then)
  var [reach, setReach] = useState({ loading: false, list: null, counts: null, error: '' });
  var [armed, setArmed] = useState(''); // the device whose Remove was pressed once (a second press removes it)
  var [trouble, setTrouble] = useState(null); // v55.83-AMJ: { why } of the last try on this device that failed, or null
  var [offReason, setOffReason] = useState(''); // why the Hub keeps this device off: '' | 'turned_off' | 'removed_by_owner'
  var installEvent = useRef(null);
  var refreshed = useRef(false);
  // the page hands over new functions on every redraw: keep the newest in a ref so the effects below run once, not on every redraw
  var callRef = useRef(call); callRef.current = call;
  var closeRef = useRef(onClose); closeRef.current = onClose;
  var openLinkRef = useRef(onOpenLink); openLinkRef.current = onOpenLink;
  // v55.83-AKC: the alert's box first; the record at once only when no such alert is known here
  var boxFirst = function (url, tapped) { showAlertBox(url, tapped).then(function (shown) { if (!shown && signedInRef.current && openLinkRef.current) { openLinkRef.current(url); } }); };
  // v55.83-AIC.1 — Max 20 Dec 2026, after tapping a real alert on his iPhone: "it took me just to the hub ... it should take me exactly
  // to the information that I need". An iPhone often restarts the Hub when an alert is tapped, so the link cannot ride on the page.
  // The alerts program writes it down on the device; here the Hub looks for it after sign-in and every time it comes back to the front.
  var signedInRef = useRef(!!signedIn); signedInRef.current = !!signedIn;
  var takeTapRef = useRef(null);
  if (!takeTapRef.current) {
    takeTapRef.current = makeTapTaker({
      read: readSavedTap,
      clear: clearSavedTap,
      open: function (url, tapped) { boxFirst(url, tapped); },
      now: function () { return Date.now(); },
    });
  }
  useEffect(function () {
    if (!signedIn || typeof window === 'undefined' || typeof document === 'undefined') { return undefined; }
    var timers = [];
    // four looks: at once, and three more in case the alerts program is still writing the note when the Hub comes forward
    var look = function () {
      if (timers.length > 40) { timers = timers.slice(-12); }
      [0, 700, 2000, 5000].forEach(function (ms) { timers.push(setTimeout(function () { if (signedInRef.current && takeTapRef.current) { takeTapRef.current(); } }, ms)); });
    };
    var onShow = function () { if (document.visibilityState !== 'hidden') { look(); } };
    look();
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
    window.addEventListener('focus', onShow);
    return function () {
      timers.forEach(function (t) { clearTimeout(t); });
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('focus', onShow);
    };
  }, [signedIn]);

  // v55.83-AIC.2 — the page asks the Hub for this person's own alerts: when it opens (start), when it comes back to the front
  // (back), and once a minute while it shows (peek: the list only). On a phone or tablet the newest alert about a record that is
  // not opened yet opens by itself (alertToOpen decides); at a desk nothing moves by itself, the alert waits in the list on Home.
  useEffect(function () {
    if (!signedIn || typeof window === 'undefined' || typeof document === 'undefined') {
      if (wasSignedIn) { wasSignedIn = false; forgetLoginNote(); } // signed out, or the sign-in was lost: the next sign-in reminds again
      forgetMyAlerts(); return undefined;
    }
    wasSignedIn = true;
    var mineCall = function (b) { return callRef.current ? callRef.current(b) : Promise.resolve(null); };
    alertsBox.call = mineCall;
    var awayAt = document.visibilityState === 'hidden' ? Date.now() : 0; // when the Hub went to the background (0 = it is showing)
    var aliveAt = Date.now(); // the last moment this page was certainly running (a phone can freeze it without saying so)
    var look = function (when, away) {
      loadMyAlerts(when !== 'peek').then(function (list) {
        if (!list || !signedInRef.current || alertsBox.call !== mineCall || when === 'peek') { return; }
        remindAtLogin(list); // v55.83-AIG: the Hub was opened, or the person came back: what still waits pops up (see remindAtLogin)
        var d = readDevice();
        var pick = alertToOpen(list, { carried: !!(d.isIos || d.isAndroid), when: when, nowMs: Date.now() + alertsBox.skew, awayFrom: away ? away + alertsBox.skew : 0, done: alertsBox.done });
        if (!pick) { return; }
        // v55.83-AKC: its box comes in front (it used to go straight to the record). A tap that said which alert it was goes before this guess.
        if (alertsBox.front && Date.now() - alertsBox.frontAt < 15000) { return; }
        if (alertsBox.later[pick.id] > Date.now() || isQuiet() || onTheList(pick.at)) { return; } // v55.83-AMQ: it stands in the one list
        putInFront(pick.id);
      });
    };
    look('start', 0);
    var onShow = function () {
      var now = Date.now();
      if (document.visibilityState === 'hidden') { if (!awayAt) { awayAt = now; } aliveAt = now; return; }
      var away = awaySince(awayAt, aliveAt, now); awayAt = 0; aliveAt = now;
      look(away ? 'back' : 'peek', away);
    };
    var onHide = function () { if (!awayAt) { awayAt = Date.now(); } };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
    window.addEventListener('focus', onShow);
    window.addEventListener('pagehide', onHide);
    var minute = setInterval(function () { if (document.visibilityState !== 'hidden') { look('peek', 0); } }, ALERT_LOOK_MS);
    // the phone froze the Hub and woke it without a word: the page finds itself showing after a long gap, or showing while the
    // last thing it heard was "hidden". Either way it came back, and whoever notices first (this or onShow) settles it once.
    var beat = setInterval(function () {
      var now = Date.now();
      if (document.visibilityState === 'hidden') { if (!awayAt) { awayAt = now; } aliveAt = now; return; }
      var away = awaySince(awayAt, aliveAt, now); awayAt = 0; aliveAt = now;
      if (away) { look('back', away); }
    }, ALERT_BEAT_MS);
    return function () {
      clearInterval(minute);
      clearInterval(beat);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('focus', onShow);
      window.removeEventListener('pagehide', onHide);
      if (alertsBox.call === mineCall) { forgetMyAlerts(); }
    };
  }, [signedIn]);

  // v55.83-AJK — Sleep is the owner's button only (the Hub side refuses everybody else, whatever the page says)
  useEffect(function () { alertsBox.maySleep = !!signedIn && !!isOwner; tellAlerts(); }, [signedIn, isOwner]);

  // Read this device, ask the Hub side, and where alerts are already allowed keep the device ringing for the person signed in now
  // (v55.83-AIC: it also gives the device a fresh address when it has none, e.g. after signing out and in again; it asks nothing).
  var checkRef = useRef(null);
  checkRef.current = function () {
    var d = readDevice();
    setDevice(d);
    var c = callRef.current;
    if (!c) { setServerReady(false); setSettled(true); return Promise.resolve(); }
    return Promise.resolve(c({ action: 'config' })).then(function (j) {
      var ready = !!(j && j.ok && j.ready);
      var key = j && j.publicKey ? j.publicKey : '';
      setServerReady(ready); setPublicKey(key); setMine(j && typeof j.mine === 'number' ? j.mine : null);
      setPhoneOn(!!(j && typeof j.minePhones === 'number' && j.minePhones > 0));
      setComputerOn(j && typeof j.mineComputers === 'number' ? j.mineComputers > 0 : null);
      if (!ready || !key || !d.hasSW || !d.hasPush || d.permission !== 'granted') { return currentSub().then(function (sub) { setSubscribed(!!sub); }); }
      return ensureSub(key).then(function (sub) {
        if (!sub) { setSubscribed(false); setTrouble({ why: 'no_address' }); return null; }
        return Promise.resolve(c({ action: 'subscribe', subscription: sub.toJSON(), quiet: true, touch: !!(d.isIos || d.isAndroid) })).then(function (r) {
          if (r && typeof r.mine === 'number') { setMine(r.mine); }
          // the Hub's record decides. Not saved (no room, the Hub cannot be reached) = not on. Switched off or removed by the
          // owner = it stays off until a person presses Turn on here.
          var on = !!(r && r.ok && !r.off);
          setSubscribed(on);
          setUnsure(!(r && r.ok)); // v55.83-AJK: the Hub did not answer: the computer box waits for the next check
          setTrouble(on || !r ? null : r.ok ? null : { why: 'not_saved' }); // v55.83-AMJ
          setOffReason(r && r.ok && r.off ? String(r.reason || '') : '');
          return null;
        });
      }, function (e) { setSubscribed(false); setTrouble({ why: whyOf(e) }); return null; }); // v55.83-AMJ: this reason used to be lost here
    }, function () { setServerReady(false); }).catch(function () { /* quiet: the box shows the real state when opened */ }).then(function () { setSettled(true); });
  };

  // v55.83-AIA — an alert was tapped while the Hub is already open: the small alerts program (sw.js) passes the link of the record
  // the alert is about, and the page opens it. Only a link that starts with "/" on this same site is ever passed on.
  // v55.83-AIC — the same program says when the phone changed this device's alert address: the Hub saves the new one at once.
  useEffect(function () {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !navigator.serviceWorker.addEventListener) { return undefined; }
    function onAlertTap(event) {
      var d = event && event.data;
      if (d && d.type === 'hub-resubscribe') { if (checkRef.current) { checkRef.current(); } return; }
      if (!d || d.type !== 'hub-open' || typeof d.url !== 'string' || d.url.charAt(0) !== '/' || d.url.charAt(1) === '/') { return; }
      // v55.83-AIC.1: signed in, the link goes through the one taker (it also clears the saved note, so the same tap never opens twice)
      if (signedInRef.current && takeTapRef.current) { takeTapRef.current(d.url); return; }
      if (openLinkRef.current) { openLinkRef.current(d.url); }
    }
    navigator.serviceWorker.addEventListener('message', onAlertTap);
    return function () { navigator.serviceWorker.removeEventListener('message', onAlertTap); };
  }, []);

  useEffect(function () { setMounted(true); }, []);

  // v55.83-AMJ — the answer of the phone changed (alerts allowed or taken back in its settings): this device is read again at once, not only at the
  // next opening. Allowed again, it gets its address without another press.
  useEffect(function () {
    if (!signedIn || typeof navigator === 'undefined' || !navigator.permissions || !navigator.permissions.query) { return undefined; }
    var st = null; var gone = false; var changed = function () { if (signedInRef.current && checkRef.current) { checkRef.current(); } };
    try { navigator.permissions.query({ name: 'notifications' }).then(function (s) { if (gone || !s || !s.addEventListener) { return; } st = s; s.addEventListener('change', changed); }).catch(function () { /* an older browser: the next opening reads it */ }); } catch (e) { /* the same */ }
    return function () { gone = true; if (st) { st.removeEventListener('change', changed); } };
  }, [signedIn]);

  // Android / computer: Chrome says when the Hub can be installed as an app
  useEffect(function () {
    if (typeof window === 'undefined') { return undefined; }
    var onPrompt = function (e) { try { e.preventDefault(); } catch (eP) { /* older browser */ } installEvent.current = e; setCanInstall(true); };
    var onInstalled = function () { installEvent.current = null; setCanInstall(false); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return function () { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled); };
  }, []);

  // quietly, once per page load: this device still rings for the person signed in now (also moves a shared phone to its new person)
  useEffect(function () {
    if (!signedIn || refreshed.current) { return undefined; }
    var timer = setTimeout(function () {
      if (refreshed.current) { return; }
      refreshed.current = true;
      checkRef.current();
      freshenAlertsProgram(); // v55.83-AIC.1: this device runs the newest alerts program
    }, 3000);
    return function () { clearTimeout(timer); };
  }, [signedIn]);

  // answers true when the list was read. keepError: read again after a refusal without wiping the reason shown.
  var loadPeople = function (body, keepError) {
    setReach(function (r) { return Object.assign({}, r, { loading: true, error: keepError ? r.error : '' }); });
    return Promise.resolve(callRef.current(body || { action: 'people' })).then(function (j) {
      if (!j || !j.ok) { throw new Error((j && j.error) || 'The list could not be read.'); }
      setReach(function (r) { return { loading: false, list: j.list || [], counts: j.counts || null, error: keepError ? r.error : '' }; });
      return true;
    }).catch(function (e) {
      var m = e && e.message ? String(e.message) : '';
      setReach(function (r) { return Object.assign({}, r, { loading: false, error: keepError && r.error ? r.error : (m && m.length < 200 ? m : 'The list could not be read.') }); });
      return false;
    });
  };
  var peopleRef = useRef(loadPeople); peopleRef.current = loadPeople;

  // when the box opens: read this device and ask the Hub side whether alerts are switched on; the owner also gets the list of people
  useEffect(function () {
    if (!open) { return undefined; }
    setError(''); setNote(''); setArmed('');
    refreshed.current = true;
    checkRef.current();
    if (isOwner && callRef.current) { peopleRef.current(); }
    var onKey = function (e) { if (e.key === 'Escape' && closeRef.current) { closeRef.current(); } };
    window.addEventListener('keydown', onKey);
    return function () { window.removeEventListener('keydown', onKey); };
  }, [open, isOwner]);

  var fail = function (e) {
    var m = e && e.message ? String(e.message) : '';
    setError(m && m.length < 200 ? m : 'That did not work. Nothing was changed. Try again.');
  };
  var finish = function () { setDevice(readDevice()); setBusy(''); };

  var turnOn = function () {
    if (busy) { return; }
    setBusy('on'); setError(''); setNote('');
    var ask;
    try { ask = Notification.requestPermission(); } catch (e) { ask = Promise.reject(e); } // first thing inside the tap: Apple requires it
    var step = 'closed'; // v55.83-AMJ: how far it came, for the owner's list
    Promise.resolve(ask).then(function (perm) {
      var p = perm || Notification.permission;
      if (p !== 'granted') { throw new Error(p === 'denied' ? 'Alerts were not allowed on this device.' : 'The question was closed without allowing alerts.'); }
      step = 'address'; return ensureSub(publicKey);
    }).then(function (sub) {
      step = 'not_saved';
      return callRef.current({ action: 'subscribe', subscription: sub.toJSON(), touch: !!(device && (device.isIos || device.isAndroid)) });
    }).then(function (j) {
      if (!j || !j.ok) { throw new Error((j && j.error) || 'This device could not be saved.'); }
      setOffReason(''); setUnsure(false); setTrouble(null);
      setSubscribed(true); setMine(typeof j.mine === 'number' ? j.mine : null); setNote(deskAsk.current ? '' : 'Alerts are on for this device. Send yourself a test alert to see it.');
      if (deskAsk.current) { setDeskDone(true); } // v55.83-AJK: the computer box goes on to the phone steps
      if (isOwner && open) { peopleRef.current(); }
    }).catch(function (e) { setTrouble({ why: step === 'address' ? whyOf(e) : step }); fail(e); }).then(function () { deskAsk.current = false; finish(); });
  };

  // the owner only (the Hub side refuses everyone else): switch THIS device off. Only the Hub's line is marked.
  var turnOff = function () {
    if (busy || !isOwner) { return; }
    setBusy('off'); setError(''); setNote('');
    currentSub().then(function (sub) {
      if (!sub) { return null; }
      return Promise.resolve(callRef.current({ action: 'unsubscribe', endpoint: sub.endpoint })).then(function (j) {
        if (!j || !j.ok) { throw new Error((j && j.error) || 'This could not be saved.'); }
        return null;
      });
    }).then(function () { setOffReason('turned_off'); setSubscribed(false); setNote('Alerts are off for this device.'); peopleRef.current(); }).catch(fail).then(finish);
  };

  var test = function () {
    if (busy) { return; }
    setBusy('test'); setError(''); setNote('');
    callRef.current({ action: 'test' }).then(function (j) {
      if (!j || !j.ok) { throw new Error((j && j.error) || 'The test alert could not be sent.'); }
      if (!j.delivered) { throw new Error('The test alert was not accepted for any of your devices. Close this box, open it again and try once more.'); }
      setNote('Test alert sent to ' + j.delivered + ' of ' + j.devices + (j.devices === 1 ? ' device' : ' devices') + '. It should ring within a few seconds.');
    }).catch(fail).then(finish);
  };

  var install = function () {
    var ev = installEvent.current;
    if (!ev || !ev.prompt) { return; }
    try { ev.prompt(); } catch (e) { /* the browser decides */ }
    installEvent.current = null; setCanInstall(false);
  };

  // the owner removes one device from a person (a lost phone). The first press arms the button, the second one removes.
  var removeDevice = function (id) {
    if (!isOwner || !id || reach.loading) { return; }
    if (armed !== id) { setArmed(id); return; }
    setArmed('');
    // when it could not be removed (already off, say) the list is read again so the screen shows what is true, and the reason stays
    peopleRef.current({ action: 'remove_device', id: id }).then(function (ok) { if (!ok) { peopleRef.current(null, true); } });
  };

  var known = device !== null && serverReady !== null;
  var facts = Object.assign({}, device || {}, { subscribed: subscribed, serverReady: serverReady, signedIn: !!signedIn, ownerOff: !!isOwner && offReason === 'turned_off', phoneOn: phoneOn, computerOn: computerOn });
  var state = known ? alertState(facts) : 'checking';
  // v55.83-AMJ — not on: the Hub writes down why, once for each reason, so the owner's list can say it. Nobody waits for it and nothing shows.
  var told = useRef('');
  var report = signedIn && known && settled && !busy && serverReady ? deviceReport(facts, state, trouble, offReason) : null; var reportIs = reportKey(report);
  useEffect(function () {
    if (!reportIs || told.current === reportIs || !callRef.current) { return; }
    told.current = reportIs; var p = reportIs.split('|');
    try { Promise.resolve(callRef.current({ action: 'device_state', place: p[0], state: p[1], why: p[2] })).catch(function () { /* the next opening says it again */ }); } catch (e) { /* quiet */ }
  }, [reportIs]);
  var gate = !open && known && settled && !hidden ? gateState(facts) : 'none';
  var showBar = gate !== 'none' && mounted;
  // v55.83-AJK — the same demand on a computer; once switched on there, the box stays for the phone steps until it is closed
  var desk = !open && mounted ? (deskDone ? 'done' : (known && settled && !hidden && !unsure ? deskGateState(facts) : 'none')) : 'none';
  // a press that is still waiting for the browser's answer, wherever it was made (this box, or the Phone alerts panel that was then
  // closed): after DESK_SLOW_MS the box says where to click and offers Later, so nobody is left behind a button that cannot be pressed
  var deskWaiting = desk === 'turn_on' && busy === 'on';
  useEffect(function () {
    if (!deskWaiting) { return undefined; }
    var t = setTimeout(function () { setDeskSlow(true); }, DESK_SLOW_MS);
    return function () { clearTimeout(t); };
  }, [deskWaiting]);

  // v55.83-AKG — Max 25 Dec 2026: "send a message to those who have not download the phone app. A button so they can download it".
  // On a computer, after this computer itself is settled: the message once a day, and the tab all the time, until a phone rings.
  var wantsPhone = !open && mounted && known && settled && desk === 'none' && askForPhone(facts);
  useEffect(function () {
    if (!wantsPhone) { return undefined; }
    if (openByItself(lastAsked(), Date.now())) { noteAsked(); setGetBox('ask'); }
    return undefined;
  }, [wantsPhone]);
  useEffect(function () { if (deskDone) { noteAsked(); } }, [deskDone]); // the box of the computer shows the phone steps now: the message waits a day, the tab is there
  // is the phone there now? Asked while it is still wanted: every 10 seconds with the message open, else every 5 minutes, and only in front
  useEffect(function () {
    if (!wantsPhone) { return undefined; }
    var look = function () {
      if (document.visibilityState === 'hidden' || !callRef.current) { return; }
      Promise.resolve(callRef.current({ action: 'config' })).then(function (j) {
        if (j && j.ok && typeof j.minePhones === 'number' && j.minePhones > 0) { setPhoneOn(true); setGetBox(function (b) { return b === 'ask' ? 'done' : b; }); }
      }, function () { /* the next look asks again */ });
    };
    var t = setInterval(look, getBox === 'ask' ? 10000 : 300000);
    return function () { clearInterval(t); };
  }, [wantsPhone, getBox]);
  useEffect(function () { if (!signedIn) { setGetBox(''); } }, [signedIn]);
  // v55.83-AKH — the same on Home: the line on top of the work feed, and "Get the phone app" under Also here (for everybody, always).
  // v55.83-AKN — the line asks for BOTH places, a phone and a computer, and stays until both get alerts: placesLeft in get-app.js.
  var places = mounted && known && settled ? placesLeft(facts) : null;
  var bothOn = mounted && known && settled && !places && !facts.ownerOff && phoneOn && (computerOn === true || (!(device.isIos || device.isAndroid) && subscribed === true)); // only then "All set"
  var placesKey = places ? [places.phone, places.computer, places.here].join() : '';
  useEffect(function () { sayPlaces(places); return function () { sayPlaces(null); }; }, [placesKey]); // eslint-disable-line react-hooks/exhaustive-deps
  var steps = useRef(null);
  steps.current = function (place) {
    if (!place) { setGetBox('both'); return; }
    if (place === 'phone') {
      if (!onAPhone) { noteAsked(); setGetBox('ask'); return; }
      setGetBox('');
      if (feedLink(facts) === 'page') { window.location.assign('/phone'); } else if (onOpen) { onOpen(); } // the app itself: its own box has Turn on
      return;
    }
    if (onAPhone) { setGetBox('pc'); return; }
    setGetBox(''); setHidden(false); setError('');
    if (deskGateState(facts) === 'none' && onOpen) { onOpen(); }
  };
  // v55.83-ALP: the steps the person asked for: no other box over them until they are closed
  var [askedSteps, setAskedSteps] = useState(0);
  useEffect(function () { return onOpenSetup(function (place) { nowOpen('setup', 'steps'); setAskedSteps(function (k) { return k + 1; }); steps.current(place); }); }, []);
  useEffect(function () { if (!getBox && !open && desk === 'none') { nowOpen('setup', null); } }, [askedSteps, getBox, open, desk]);
  // read on the phone: is the computer there now? Every 10 seconds with its steps open, else every 5 minutes, and only in front
  var wantsComputer = !!places && !places.computer && places.here === 'phone';
  useEffect(function () {
    if (!wantsComputer) { return undefined; }
    var t = setInterval(function () {
      if (document.visibilityState === 'hidden' || !callRef.current) { return; }
      Promise.resolve(callRef.current({ action: 'config' })).then(function (j) {
        if (j && j.ok && j.mineComputers > 0) { setComputerOn(true); setGetBox(function (b) { return b === 'pc' ? 'pcdone' : b; }); }
      }, function () { /* the next look asks again */ });
    }, getBox === 'pc' ? 10000 : 300000);
    return function () { clearInterval(t); };
  }, [wantsComputer, getBox]);
  // the Hub's own box for this device is on the screen: the daily reminder about the same thing waits behind it
  var asking = desk !== 'none' || !!getBox;
  useEffect(function () { alertsBox.asking = asking; tellAlerts(); return function () { alertsBox.asking = false; }; }, [asking]);
  var onAPhone = !!(device && (device.isIos || device.isAndroid));
  useEffect(function () {
    return onOpenGetPhone(function () { if (onAPhone) { window.location.assign('/phone'); return; } noteAsked(); setGetBox('ask'); });
  }, [onAPhone]);

  // while the bar shows, the page gets room underneath so the bar never sits on top of the last line of a screen
  useEffect(function () {
    if (!showBar || typeof document === 'undefined' || !document.body) { return undefined; }
    var before = document.body.style.paddingBottom;
    document.body.style.paddingBottom = '84px';
    return function () { document.body.style.paddingBottom = before; };
  }, [showBar]);

  if (!open) {
    if (desk !== 'none' && typeof document !== 'undefined' && document.body) {
      var box = <PhoneAlertsDeskGate gate={desk} busy={desk === 'done' ? busy === 'test' : busy === 'on'} error={error} note={note} phoneOn={phoneOn} slow={deskSlow}
        onPress={function () {
          if (busy) { return; }
          deskAsk.current = true; setDeskSlow(false);
          turnOn();
        }}
        onHide={desk === 'turn_on' && !error && !deskSlow ? null : function () { setHidden(true); setError(''); setDeskSlow(false); setupSeen(); }}
        onTest={test} onClose={function () { setDeskDone(false); setNote(''); setError(''); }} />;
      return createPortal(box, document.body);
    }
    if (typeof document !== 'undefined' && document.body && (wantsPhone || getBox)) { // v55.83-AKG
      var shut = function () { setGetBox(''); setupSeen(); };
      if (getBox === 'both' && !places && !bothOn) { return null; } // the Hub did not say yet
      return createPortal(getBox === 'both' ? <PlacesBox places={places} onSteps={function (k) { steps.current(k); }} onClose={shut} />
        : getBox === 'pc' || getBox === 'pcdone' ? <ComputerBox done={getBox === 'pcdone'} onClose={shut} />
        : getBox ? <GetPhoneBox done={getBox === 'done'} more={phoneOn} onClose={shut} /> : <GetPhoneTab onClick={function () { setGetBox('ask'); }} />, document.body);
    }
    if (!showBar || typeof document === 'undefined' || !document.body) { return null; }
    // one tap is all 'turn_on' needs, so it cannot be put away, unless that tap just failed (a browser that cannot make an alert
    // address, the question closed without an answer): then "Later" is offered so nobody is stuck behind the bar
    var bar = <PhoneAlertsGate gate={gate} busy={busy === 'on'} error={error}
      onPress={gate === 'turn_on' ? turnOn : function () { if (onOpen) { onOpen(); } }}
      onHide={gate === 'turn_on' && !error ? null : function () { setHidden(true); }} />;
    return createPortal(bar, document.body);
  }

  var panel = <PhoneAlertsPanel state={state} device={device} mine={mine} busy={busy} error={error} note={note} canInstall={canInstall}
    canTurnOff={!!isOwner} reach={isOwner ? reach : null} armed={armed} onRemoveDevice={removeDevice}
    onTurnOn={turnOn} onTurnOff={turnOff} onTest={test} onInstall={install} onClose={onClose} />;
  if (mounted && typeof document !== 'undefined' && document.body) { return createPortal(panel, document.body); }
  return panel;
}
