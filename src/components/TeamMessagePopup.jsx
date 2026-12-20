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
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { teamMessageProgress, teamMessageLevel } from '../lib/team-messages';

var C = { bg: '#000000', line: '#303a46', line2: '#5a6573', text: '#ffffff', body: '#e8edf2', sub: '#c9d2dc', mute: '#8b97a6',
  gold: '#f5b800', red: '#ff5d5d', amber: '#ffb020', green: '#3ddc97' };
var SANS = 'Inter, "Segoe UI", system-ui, sans-serif';
var MONO = '"JetBrains Mono", Consolas, monospace';
var LBL = { font: '700 10.5px ' + SANS, letterSpacing: '.14em', textTransform: 'uppercase' };

export var ARM_MS = 900;                    // the button answers after this long on screen
export var CLOSE_FOR_NOW_MS = 5 * 60 * 1000; // "Close for now" hides the pop-up this long
export var SAVE_FAILED = 'This could not be saved. Check the internet connection and press the button again.';

// The pop-up itself (no timers, no portal): exported so the tests can render it.
export function TeamMessageCard({ message, count, acks, teamUsers, myId, fmtWhen, armed, busy, error, onAcknowledge, onCloseForNow }) {
  var a = message;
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
  return (
    <div data-team-popup="veil" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, overflow: 'auto' }}>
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
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" data-team-popup="ack" disabled={!ready} onClick={onAcknowledge}
              style={{ flex: '1 1 220px', background: C.gold, color: '#000000', border: 0, borderRadius: 2, padding: '10px 16px', minHeight: 52, cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.55 }}>
              <span style={{ display: 'block', font: '700 14px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase' }}>{busy ? 'Saving…' : own ? 'OK' : 'Acknowledge'}</span>
              <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 12px ' + SANS, marginTop: 2 }}>{own ? 'موافق' : 'تأكيد الاستلام'}</span>
            </button>
            {error ? <button type="button" data-team-popup="later" onClick={onCloseForNow}
              style={{ flex: '0 0 auto', background: 'transparent', color: C.sub, border: '1px solid ' + C.line2, borderRadius: 2, padding: '10px 14px', minHeight: 52, font: '600 12px ' + SANS, letterSpacing: '.06em', textTransform: 'uppercase', cursor: 'pointer' }}>Close for now</button> : null}
          </div>
          <div style={{ font: '400 11.5px/1.4 ' + SANS, color: C.mute, marginTop: 10 }}>
            {own ? 'Press OK to close it on your screen.' : 'It stays on every screen until you acknowledge it.'}{more > 0 ? ' ' + more + ' more after this one.' : ''}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function TeamMessagePopup({ messages, acks, teamUsers, myId, fmtWhen, onAcknowledge }) {
  var list = Array.isArray(messages) ? messages : [];
  var a = list[0] || null;
  var aId = a ? a.id : null;
  var [armed, setArmed] = useState(false);
  var [busy, setBusy] = useState(false);
  var [error, setError] = useState('');
  var [hiddenUntil, setHiddenUntil] = useState(0);
  var [mounted, setMounted] = useState(false);
  var [, setTick] = useState(0);
  var hostRef = useRef(null);
  var hidden = hiddenUntil > Date.now();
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

  // After "Close for now" it comes back by itself.
  useEffect(function () {
    if (!hiddenUntil) return undefined;
    var t = setTimeout(function () { setTick(function (x) { return x + 1; }); }, Math.max(0, hiddenUntil - Date.now()) + 50);
    return function () { clearTimeout(t); };
  }, [hiddenUntil]);

  if (!showing) return null;

  var acknowledge = async function () {
    if (busy || !armed) return;
    setBusy(true); setError('');
    try { await onAcknowledge(a); }
    catch (e) { setError(SAVE_FAILED); }
    finally { setBusy(false); }
  };
  var closeForNow = function () { setHiddenUntil(Date.now() + CLOSE_FOR_NOW_MS); };

  var card = (
    <div ref={hostRef} data-team-popup="host">
      <TeamMessageCard message={a} count={list.length} acks={acks} teamUsers={teamUsers} myId={myId} fmtWhen={fmtWhen}
        armed={armed} busy={busy} error={error} onAcknowledge={acknowledge} onCloseForNow={closeForNow} />
    </div>
  );
  // On the page itself it is drawn at the very top of the document, above every other window of the Hub.
  if (mounted && typeof document !== 'undefined' && document.body) return createPortal(card, document.body);
  return card;
}
