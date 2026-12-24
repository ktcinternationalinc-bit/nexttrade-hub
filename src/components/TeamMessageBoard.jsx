'use client';
// v55.83-AHY — Team messages: who acknowledged (Max 19 Dec 2026: "I just like the fact that you can send notices, and that
// they're tracked and they're tracked somewhere").
// One list of the team messages the Hub has loaded (the newest 20): who each one went to, who acknowledged and when, and who
// has not. Problems first: the ones still waiting on somebody. Read only: nothing is sent, changed or archived from here.
// Opened from the new Home → Also here → "Team messages · who acknowledged", for the people who can send a team message.
// v55.83-AJA (Max 20 Dec 2026: "The sender cannot see whether a message reached the phone or was open. That's important."): under a
// message one short line for each person who has not acknowledged it yet: how far the alert on their phone got. The Hub answers only
// about messages this person sent (the owner: all); a message from before the ticks says only what is known about it.
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { teamMessageBoardRows, teamMessageLevel } from '../lib/team-messages';
import { TickLines, useAlertTicks } from './AlertTicks';

var C = { bg: '#000000', panel: '#0b0d10', line: '#303a46', line2: '#5a6573', text: '#ffffff', body: '#e8edf2', sub: '#c9d2dc', mute: '#8b97a6',
  gold: '#f5b800', amber: '#ffb020', green: '#3ddc97', idle: '#8b97a6' };
var SANS = 'Inter, "Segoe UI", system-ui, sans-serif';
var MONO = '"JetBrains Mono", Consolas, monospace';
var LBL = { font: '700 10.5px ' + SANS, letterSpacing: '.14em', textTransform: 'uppercase' };

export function boardStateBlock(row) {
  if (row.state === 'archived') return { label: 'Archived', bg: C.idle };
  if (row.state === 'waiting') return { label: 'Waiting for ' + row.waiting.length, bg: C.amber };
  return { label: 'All acknowledged', bg: C.green };
}

// The messages worth asking about: still waiting on somebody. And the lines of one message: the people it waits for, by the names of this list.
export function phoneSubjects(rows) {
  return (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.state === 'waiting'; }).map(function (r) { return 'MSG:' + r.id; });
}
export function phoneLines(row, phones) {
  var known = {};
  ((phones && row && phones['MSG:' + row.id]) || []).forEach(function (x) { known[x.id] = x.t; });
  return row && row.state === 'waiting' ? (row.waitingPeople || []).filter(function (p) { return !!known[p.id]; }).map(function (p) { return { id: p.id, name: p.name, t: known[p.id] }; }) : [];
}

// The list itself (no portal): exported so the tests can render it.
export function TeamMessageBoardPanel({ rows, fmtWhen, onClose, phones }) {
  var list = Array.isArray(rows) ? rows : [];
  var when = function (iso) { try { return iso ? (fmtWhen ? fmtWhen(iso) : String(iso).slice(0, 16).replace('T', ' ')) : ''; } catch (e) { return ''; } };
  var waitingCount = list.filter(function (r) { return r.state === 'waiting'; }).length;
  return (
    <div data-team-board="veil" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 900, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16, overflow: 'auto' }}>
      <div data-team-board="box" role="dialog" aria-modal="true" aria-labelledby="team-board-title" onClick={function (e) { e.stopPropagation(); }}
        style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, width: '100%', maxWidth: 860, margin: '24px 0', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', fontFamily: SANS }}>
        <div style={{ background: C.gold, color: '#000000', padding: '8px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span id="team-board-title" style={Object.assign({}, LBL, { color: '#000000' })}>Team messages · who acknowledged</span>
          <button type="button" data-team-board="close" onClick={onClose}
            style={{ background: '#000000', color: C.gold, border: 0, borderRadius: 2, padding: '6px 12px', font: '700 11px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase', cursor: 'pointer' }}>Close</button>
        </div>
        <div style={{ padding: '10px 16px', borderBottom: '1px solid ' + C.line, font: '400 12.5px/1.5 ' + SANS, color: C.sub }}>
          {list.length === 0 ? 'No team message has been sent yet.'
            : (waitingCount === 0 ? 'Nothing is waiting on anybody.' : waitingCount + (waitingCount === 1 ? ' message is' : ' messages are') + ' still waiting on somebody.')
              + ' The newest ' + list.length + (list.length === 1 ? ' message' : ' messages') + ', the ones still waiting first.'}
        </div>
        <div>
          {list.map(function (r) {
            var st = boardStateBlock(r);
            var level = teamMessageLevel(r.message.priority);
            return (
              <div key={r.id} data-team-board="row" data-state={r.state} style={{ padding: '12px 16px', borderBottom: '1px solid ' + C.line, opacity: r.state === 'archived' ? 0.75 : 1 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <span data-team-board="state" style={Object.assign({}, LBL, { background: st.bg, color: '#000000', padding: '4px 8px', borderRadius: 2, whiteSpace: 'nowrap' })}>{st.label}</span>
                  <span style={Object.assign({}, LBL, { background: level.bg, color: '#000000', padding: '4px 8px', borderRadius: 2 })}>{level.label}</span>
                  <span style={{ font: '600 11.5px ' + MONO, color: C.gold }}>{r.acked.length} OF {r.total} ACKNOWLEDGED</span>
                </div>
                <div dir="auto" style={{ font: '700 15px/1.35 ' + SANS, color: C.text, marginTop: 8, overflowWrap: 'anywhere' }}>{r.message.title}</div>
                <div style={{ font: '400 12px/1.5 ' + SANS, color: C.mute, marginTop: 2 }}>To {r.to} · from {r.from}{when(r.message.created_at) ? ' · ' + when(r.message.created_at) : ''}</div>
                {r.waiting.length > 0 && <div data-team-board="waiting" style={{ font: '600 13px/1.5 ' + SANS, color: C.amber, marginTop: 6 }}>Not acknowledged: {r.waiting.join(', ')}</div>}
                {phoneLines(r, phones).length > 0 && <div data-team-board="phones" style={{ margin: '8px 0', borderLeft: '2px solid ' + C.line2, paddingLeft: 10 }}><TickLines list={phoneLines(r, phones)} fmtWhen={when} /></div>}
                {r.acked.length > 0 && <div data-team-board="acked" style={{ font: '500 13px/1.5 ' + SANS, color: C.green, marginTop: 4 }}>
                  Acknowledged: {r.acked.map(function (k) { return k.name + (when(k.at) ? ' (' + when(k.at) + ')' : ''); }).join(', ')}</div>}
              </div>
            );
          })}
        </div>
        <div style={{ padding: '10px 16px', font: '400 11.5px/1.4 ' + SANS, color: C.mute }}>
          This list only shows. To send a message use Message the team. For a message you sent, the small lines show how far each phone alert got.
        </div>
      </div>
    </div>
  );
}

export default function TeamMessageBoard({ open, onClose, announcements, acks, teamUsers, fmtWhen }) {
  var [mounted, setMounted] = useState(false);
  useEffect(function () { setMounted(true); }, []);
  useEffect(function () {
    if (!open) return undefined;
    var onKey = function (e) { if (e.key === 'Escape' && onClose) onClose(); };
    window.addEventListener('keydown', onKey);
    return function () { window.removeEventListener('keydown', onKey); };
  }, [open, onClose]);
  var rows = open ? teamMessageBoardRows(announcements, acks, teamUsers) : [];
  var phones = useAlertTicks(phoneSubjects(rows)); // nothing is asked while the list is closed
  if (!open) return null;
  var panel = <TeamMessageBoardPanel rows={rows} fmtWhen={fmtWhen} onClose={onClose} phones={phones} />;
  if (mounted && typeof document !== 'undefined' && document.body) return createPortal(panel, document.body);
  return panel;
}
