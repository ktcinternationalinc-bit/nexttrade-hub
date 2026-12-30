'use client';
// v55.83-AHY — a team message that must be acknowledged pops up over EVERY screen.
// Max 19 Dec 2026: "you send a notification to the hub ... and they have to acknowledge it"; "It comes as a pop-up on the dashboard".
// Why it was needed: the red "ACTION REQUIRED" block for "Message the team" lives on the old Home. Since the new menu is on for
// everyone that part is folded away, so a message sounded its alarm with nothing to press.
// What it does: shows the messages this person still has to acknowledge, one at a time, urgent first. Acknowledge saves the same
// acknowledgement the old block saves. Nothing else changes: same messages, same alarm, the old block stays where it was.
//   • It never locks anyone out: if the acknowledgement cannot be saved, a "Close for now" button appears (it comes back in 5 minutes).
//   • The button answers only after a short moment, and the keyboard is taken off the screen below, so a click or a key that was
//     already on its way cannot acknowledge a message nobody read.
//   • The sender sees their own message once, with who has acknowledged so far.
// v55.83-AIH (Max 21 Dec 2026: "If I send them a message, they can respond to it, and it returns to them") — a Reply box on the
// message: the reply goes back to the sender as a conversation (Messages), and replying also acknowledges the message. And
// "Remind me later" (the drawing Max approved): the box closes and comes back in 30 minutes; never on an URGENT message.
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { useSeen } from './chat-look'; // v55.83-AKQ
import { createPortal } from 'react-dom';
import { teamMessageProgress, teamMessageLevel } from '../lib/team-messages';
import { cleanLine, CHAT_LINE_MAX, keyForSend, CHAT_KEPT_KEY_MS } from '../lib/chats';
import { useChats, replyToTeamMessage } from './HubChats';
import { onTheList, openTurn, popUp } from '../lib/now-open';
import { useHeld, useWaits, useQuiet } from './WaitStrip'; // v55.83-ALP: it waits while the person is in something they opened

// v55.83-ALX — OPEN beside a message to the team in the one list: that message comes now
var wanted = { show: null, id: '', after: null }; // after = called once when it is acknowledged or put away
export function showTeamMessage(id, after) { if (wanted.show) { wanted.id = id; wanted.after = after || null; wanted.show(id); } }

var C = { bg: '#000000', line: '#303a46', line2: '#5a6573', text: '#ffffff', body: '#e8edf2', sub: '#c9d2dc', mute: '#8b97a6',
  gold: '#f5b800', red: '#ff5d5d', amber: '#ffb020', green: '#3ddc97' };
var SANS = 'Inter, "Segoe UI", system-ui, sans-serif';
var MONO = '"JetBrains Mono", Consolas, monospace';
var LBL = { font: '700 10.5px ' + SANS, letterSpacing: '.14em', textTransform: 'uppercase' };

export var ARM_MS = 900;                    // the button answers after this long on screen
export var CLOSE_FOR_NOW_MS = 5 * 60 * 1000; // "Close for now" hides the pop-up this long
export var SAVE_FAILED = 'This could not be saved. Check the internet connection and press the button again.';
export var REMIND_LATER_MS = 30 * 60 * 1000; // v55.83-AIH — "Remind me later" hides one message this long
export var REPLY_FAILED = 'Your reply could not be sent. Check the internet connection and press Reply again.';
export var REPLY_SENT_NOT_ACKED = 'Your reply was sent. The acknowledgement could not be saved: press Acknowledge.';

// The pop-up itself (no timers, no portal): exported so the tests can render it.
export function TeamMessageCard({ message, count, acks, teamUsers, myId, fmtWhen, armed, busy, error, onAcknowledge, onCloseForNow, canReply, replyText, onReplyText, onReply, onRemindLater }) {
  var part = useSeen(); var a = message;
  if (!a) return null;
  var level = teamMessageLevel(a.priority);
  // A message somebody sends to themself shows the way everybody else sees one (a safe way to try it out).
  var own = !!myId && a.posted_by === myId && a.target_user !== myId;
  var direct = !!a.target_user && a.target_user === myId;
  var poster = (Array.isArray(teamUsers) ? teamUsers : []).filter(function (u) { return u && u.id === a.posted_by; })[0];
  var progress = own ? teamMessageProgress(a, acks, teamUsers) : null;
  var when = '';
  try { when = fmtWhen ? fmtWhen(a.created_at) : String(a.created_at || '').slice(0, 16).replace('T', ' '); } catch (e) { when = ''; }
  var more = Math.max(0, Number(count || 1) - 1);
  var ready = !!armed && !busy;
  // v55.83-AIH — who may reply: a person the message was sent to (never its sender), when conversations are switched on.
  // Remind me later: never the sender's own copy, never an URGENT message.
  var replies = !own && !!canReply && !!onReply;
  var later = !own && a.priority !== 'urgent' && !!onRemindLater;
  var typed = !!cleanLine(replyText);
  return (
    <div data-team-popup="veil" style={Object.assign({ position: 'fixed', zIndex: 1000, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, boxSizing: 'border-box', overflow: 'auto' }, part)}>
      <div data-team-popup="box" role="dialog" aria-modal="true" aria-labelledby="team-popup-title" tabIndex={-1}
        style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, width: '100%', maxWidth: 560, maxHeight: '100%', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', outline: 'none', fontFamily: SANS }}>
        <div style={{ background: C.gold, color: '#000000', padding: '8px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={Object.assign({}, LBL, { color: '#000000' })}>{own ? 'Your message was sent' : 'Message to acknowledge'}</span>
          <span style={{ font: '700 11px ' + MONO, color: '#000000', whiteSpace: 'nowrap' }}>{more > 0 ? '1 OF ' + (more + 1) : 'KTC HUB'}</span>
        </div>
        <div style={{ padding: '16px 16px 4px', overflowY: 'auto', minHeight: 0 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 12 }}>
            <span data-team-popup="level" style={Object.assign({}, LBL, { background: level.bg, color: '#000000', padding: '4px 8px', borderRadius: 2 })}>{level.label} · <span dir="rtl" lang="ar">{level.ar}</span></span>
            {direct && <span style={Object.assign({}, LBL, { color: C.gold, border: '1px solid ' + C.gold, padding: '3px 8px', borderRadius: 2 })}>Sent to you directly</span>}
          </div>
          <h2 id="team-popup-title" dir="auto" style={{ font: '700 20px/1.3 ' + SANS, color: C.text, margin: 0, overflowWrap: 'anywhere' }}>{a.title}</h2>
          {a.body ? <div data-team-popup="body" dir="auto" style={{ font: '400 15px/1.6 ' + SANS, color: C.body, whiteSpace: 'pre-wrap', marginTop: 10, overflowWrap: 'anywhere' }}>{a.body}</div> : null}
          <div style={{ font: '600 12px ' + MONO, color: C.gold, marginTop: 14 }}>FROM {String((poster && poster.name) || 'Admin').toUpperCase()}{when ? ' · ' + when : ''}</div>
          {progress && (
            <div data-team-popup="progress" style={{ marginTop: 14, borderTop: '1px solid ' + C.line, paddingTop: 10 }}>
              <div style={Object.assign({}, LBL, { color: C.sub })}>Acknowledged {progress.acked.length} of {progress.total}</div>
              {progress.acked.length > 0 && <div style={{ font: '500 13px ' + SANS, color: C.green, marginTop: 4 }}>{progress.acked.join(', ')}</div>}
              {progress.waiting.length > 0 && <div style={{ font: '500 13px ' + SANS, color: C.amber, marginTop: 4 }}>Waiting for: {progress.waiting.join(', ')}</div>}
            </div>
          )}
        </div>
        <div style={{ padding: '12px 16px 16px' }}>
          {error ? <div data-team-popup="error" role="alert" style={{ background: C.red, color: '#000000', font: '600 13px/1.4 ' + SANS, padding: '8px 10px', borderRadius: 2, marginBottom: 10 }}>{error}</div> : null}
          {replies ? (
            <div data-team-popup="reply-row" style={{ display: 'flex', gap: 8, alignItems: 'stretch', marginBottom: 10 }}>
              <textarea data-team-popup="reply-text" dir="auto" rows={2} maxLength={CHAT_LINE_MAX} value={replyText || ''} placeholder="Type your reply…"
                onChange={function (e) { if (onReplyText) { onReplyText(e.target.value); } }}
                style={{ flex: '1 1 auto', minWidth: 0, boxSizing: 'border-box', background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '8px 10px', font: '400 14px/1.45 ' + SANS, resize: 'none' }} />
              <button type="button" data-team-popup="reply" disabled={!ready || !typed} onClick={onReply}
                style={{ flex: '0 0 auto', background: '#000000', color: C.gold, border: '1px solid ' + C.gold, borderRadius: 2, padding: '8px 14px', minHeight: 52, cursor: ready && typed ? 'pointer' : 'default', opacity: ready && typed ? 1 : 0.55 }}>
                <span style={{ display: 'block', font: '700 13px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>{busy ? 'Sending…' : 'Reply'}</span>
                <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12px ' + SANS, marginTop: 2 }}>رد</span>
              </button>
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" data-team-popup="ack" disabled={!ready} onClick={onAcknowledge}
              style={{ flex: '1 1 220px', background: C.gold, color: '#000000', border: 0, borderRadius: 2, padding: '10px 16px', minHeight: 52, cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.55 }}>
              <span style={{ display: 'block', font: '700 14px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>{busy ? 'Saving…' : own ? 'OK' : 'Acknowledge'}</span>
              <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12px ' + SANS, marginTop: 2 }}>{own ? 'موافق' : 'تأكيد الاستلام'}</span>
            </button>
            {later ? <button type="button" data-team-popup="remind" disabled={!ready} onClick={onRemindLater}
              style={{ flex: '1 1 150px', background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, padding: '10px 14px', minHeight: 52, cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.55 }}>
              <span style={{ display: 'block', font: '700 13px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>Remind me later</span>
              <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12px ' + SANS, marginTop: 2 }}>ذكّرني لاحقاً</span>
            </button> : null}
            {error ? <button type="button" data-team-popup="later" onClick={onCloseForNow}
              style={{ flex: '0 0 auto', background: 'transparent', color: C.sub, border: '1px solid ' + C.line2, borderRadius: 2, padding: '10px 14px', minHeight: 52, font: '600 12px ' + SANS, letterSpacing: '.06em', textTransform: 'uppercase', cursor: 'pointer' }}>Close for now</button> : null}
          </div>
          <div style={{ font: '400 11.5px/1.4 ' + SANS, color: C.mute, marginTop: 10 }}>
            {own ? 'Press OK to close it on your screen.' : 'It stays on every screen until you acknowledge it.'}{replies ? ' Reply sends your answer to the sender and acknowledges the message.' : ''}{later ? ' Remind me later closes this box: it comes back in 30 minutes.' : ''}{more > 0 ? ' ' + more + ' more after this one.' : ''}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function TeamMessagePopup({ messages, acks, teamUsers, myId, fmtWhen, onAcknowledge, canReply, onReply, onPutOff }) {
  var all = Array.isArray(messages) ? messages : [];
  var [later, setLater] = useState({}); // v55.83-AIH — "Remind me later", per message, until when
  var nowMs = Date.now();
  var list = all.filter(function (m) { return !!m && !(Number(later[m.id]) > nowMs); }); // a message put off waits; the others still show
  var nextLater = 0;
  all.forEach(function (m) { var until = m ? Number(later[m.id]) : 0; if (until > nowMs && (!nextLater || until < nextLater)) { nextLater = until; } });
  var [hiddenUntil, setHiddenUntil] = useState(0); var hidden = hiddenUntil > nowMs;
  // v55.83-ALP: the person opened something: it does not cover that. It is counted there, and NEXT brings it (asked) once: put off or closed, or
  // something else opened, it waits again and needs NEXT again. The one that was closed for now is not the next one until its time is up.
  var held = useHeld(); var [asked, setAsked] = useState(null); var [closed, setClosed] = useState(null);
  // v55.83-AMQ: while the one list is there it waits, and what stands on it already does not come once more; an urgent one comes by itself, and the one they open there
  var quiet = useQuiet(); var isAsked = function (m) { return !!asked && m.id === asked.id && asked.turn === openTurn(); }; var urgent = function (m) { return m.priority === 'urgent'; };
  var rests = function (m) { return quiet || onTheList(m.created_at); };
  var a = (held ? list.filter(isAsked)[0] : list.filter(isAsked)[0] || list.filter(function (m) { return urgent(m) || !rests(m); })[0]) || null;
  var waits = list.filter(function (m) { return m !== a && !(closed && m.id === closed.id && closed.until > nowMs) && (!rests(m) || urgent(m)); }); var first = waits[0] || null;
  useEffect(function () {
    var show = function (id) { setHiddenUntil(0); setClosed(null); setLater(function (prev) { var n = Object.assign({}, prev); delete n[id]; return n; }); setAsked({ id: id, turn: openTurn() }); };
    wanted.show = show; return function () { if (wanted.show === show) { wanted.show = null; } };
  }, []);
  var aId = a ? a.id : null;
  useWaits('team', waits.length, first ? (first.priority === 'urgent' ? 'URGENT message to the team: ' : 'Message to the team: ') + (first.title || '') : '', !!first && first.priority === 'urgent', function () { setHiddenUntil(0); setAsked({ id: first.id, turn: openTurn() }); });
  var [replyText, setReplyText] = useState('');
  var working = useRef(false); // v55.83-AIH — one save at a time, also for two presses in the same instant (a reply must never go out twice)
  // the Reply box shows only when the Hub says conversations are switched on (a test may say so itself with canReply)
  var chatStore = useChats();
  var mayReply = canReply === undefined ? chatStore.ready : !!canReply;
  // the reply goes to the sender as a conversation; then the message is acknowledged the usual way
  var replyTry = useRef(null); // { what, key, at }: the same reply sent again after a lost answer carries the same key, so the Hub saves it once
  var sendReply = onReply || async function (m, words) {
    replyTry.current = keyForSend(replyTry.current, String(m.id) + '|' + words, Date.now(), CHAT_KEPT_KEY_MS);
    var r = await replyToTeamMessage(m.id, words, replyTry.current.key);
    if (!r || !r.ok) { throw new Error((r && r.error) || REPLY_FAILED); }
    replyTry.current = null;
    try { await onAcknowledge(m); } catch (e) { var half = new Error(REPLY_SENT_NOT_ACKED); half.sent = true; throw half; }
  };
  var [armed, setArmed] = useState(false);
  var [busy, setBusy] = useState(false);
  var [error, setError] = useState('');
  var [mounted, setMounted] = useState(false);
  var [, setTick] = useState(0);
  var hostRef = useRef(null);
  var showing = !!a && !hidden;

  useEffect(function () { setMounted(true); }, []);

  // A message comes on top: start clean, take the keyboard off the screen below, let the button answer after a moment.
  useEffect(function () {
    if (!showing) return undefined;
    setError(''); setArmed(false);
    try {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      var box = hostRef.current && hostRef.current.querySelector('[data-team-popup="box"]');
      if (box && box.focus) box.focus();
    } catch (e) { /* the pop-up still works without the focus move */ }
    var t = setTimeout(function () { setArmed(true); }, ARM_MS);
    return function () { clearTimeout(t); };
  }, [aId, showing, mounted]);

  // a new message on top starts with an empty reply box; one that had to wait (v55.83-ALP) has the words that were typed in it
  var typed = useRef({}); var write = function (words) { typed.current[aId] = words; setReplyText(words); };
  useEffect(function () { setReplyText(typed.current[aId] || ''); }, [aId]);
  if (closed && closed.until > nowMs && (!nextLater || closed.until < nextLater)) { nextLater = closed.until; }
  // v55.83-AIH — a message put off with "Remind me later" comes back by itself when its time is up
  useEffect(function () {
    if (!nextLater) return undefined;
    var t = setTimeout(function () { setTick(function (x) { return x + 1; }); }, Math.max(0, nextLater - Date.now()) + 50);
    return function () { clearTimeout(t); };
  }, [nextLater]);

  var fromList = showing && !!wanted.id && aId === wanted.id;
  useEffect(function () { popUp('team', showing ? aId : ''); return function () { popUp('team', ''); }; }, [showing, aId]);
  useEffect(function () { if (!fromList) { return undefined; } return function () { var after = wanted.after; wanted.id = ''; wanted.after = null; if (after) { after(); } }; }, [fromList]);

  // After "Close for now" it comes back by itself.
  useEffect(function () {
    if (!hiddenUntil) return undefined;
    var t = setTimeout(function () { setTick(function (x) { return x + 1; }); }, Math.max(0, hiddenUntil - Date.now()) + 50);
    return function () { clearTimeout(t); };
  }, [hiddenUntil]);

  if (!showing) return null;

  var acknowledge = async function () {
    if (busy || !armed || working.current) return;
    working.current = true;
    setBusy(true); setError('');
    try { await onAcknowledge(a); }
    catch (e) { setError(SAVE_FAILED); }
    finally { working.current = false; setBusy(false); }
  };
  var closeForNow = function () { var until = Date.now() + CLOSE_FOR_NOW_MS; setAsked(null); setClosed({ id: aId, until: until }); setHiddenUntil(until); };
  // v55.83-AIH — Reply: the page sends it to the sender (a conversation) and saves the acknowledgement; a fault is shown here
  var reply = async function () {
    if (busy || !armed || working.current || !mayReply || !cleanLine(replyText)) return;
    working.current = true;
    setBusy(true); setError('');
    try { await sendReply(a, cleanLine(replyText)); write(''); }
    catch (e) { if (e && e.sent) { write(''); } setError((e && e.message) || REPLY_FAILED); } // a reply that was sent is not offered again
    finally { working.current = false; setBusy(false); }
  };
  var remindLater = function () {
    if (busy || !armed || !a) return;
    var id = a.id; var until = Date.now() + REMIND_LATER_MS; setAsked(null);
    setLater(function (prev) { var n = Object.assign({}, prev); n[id] = until; return n; });
    if (onPutOff) { try { onPutOff(id, until); } catch (e) { /* the page's own business */ } } // the page keeps its alarm quiet as long
  };

  var card = (
    <div ref={hostRef} data-team-popup="host">
      <TeamMessageCard message={a} count={quiet ? 1 : list.length} acks={acks} teamUsers={teamUsers} myId={myId} fmtWhen={fmtWhen}
        armed={armed} busy={busy} error={error} onAcknowledge={acknowledge} onCloseForNow={closeForNow}
        canReply={mayReply} replyText={replyText} onReplyText={write} onReply={reply} onRemindLater={remindLater} />
    </div>
  );
  // On the page itself it is drawn at the very top of the document, above every other window of the Hub.
  if (mounted && typeof document !== 'undefined' && document.body) return createPortal(card, document.body);
  return card;
}
