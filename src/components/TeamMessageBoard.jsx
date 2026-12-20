'use client';
// v55.83-AHY — Team messages: who acknowledged (Max 19 Dec 2026: "I just like the fact that you can send notices, and that
// they're tracked and they're tracked somewhere").
// One list of the team messages the Hub has loaded (the newest 20): who each one went to, who acknowledged and when, and who
// has not. Problems first: the ones still waiting on somebody. Read only: nothing is sent, changed or archived from here.
// Opened from the new Home → Also here → "Team messages · who acknowledged", for the people who can send a team message.
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { teamMessageBoardRows, teamMessageLevel } from '../lib/team-messages';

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

// The list itself (no portal): exported so the tests can render it.
export function TeamMessageBoardPanel({ rows, fmtWhen, onClose }) {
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
                {r.acked.length > 0 && <div data-team-board="acked" style={{ font: '500 13px/1.5 ' + SANS, color: C.green, marginTop: 4 }}>
                  Acknowledged: {r.acked.map(function (k) { return k.name + (when(k.at) ? ' (' + when(k.at) + ')' : ''); }).join(', ')}</div>}
              </div>
            );
          })}
        </div>
        <div style={{ padding: '10px 16px', font: '400 11.5px/1.4 ' + SANS, color: C.mute }}>
          This list only shows. To send a message use Message the team.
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
  if (!open) return null;
  var panel = <TeamMessageBoardPanel rows={teamMessageBoardRows(announcements, acks, teamUsers)} fmtWhen={fmtWhen} onClose={onClose} />;
  if (mounted && typeof document !== 'undefined' && document.body) return createPortal(panel, document.body);
  return panel;
}
