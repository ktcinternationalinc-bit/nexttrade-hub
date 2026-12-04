'use client';
// Maintenance window controls on the Change Schedule (Max, 4 Dec 2026: "i need to have the power to move these items").
// WindowBar  — always-visible line: is the live Warehouse paused, since when, for which request; the Reopen button.
// WindowStart — on an approved database release: "Pause Warehouse and start this release".
// Typing PAUSE / REOPEN is the confirmation. The server (/api/releases/window) decides who may do it (super admin only).
import React, { useState } from 'react';
import { supabase } from '../lib/supabase';

var C = { line: 'rgba(255,255,255,.09)', ink: '#eef1f6', muted: '#9aa3b2', prod: '#34d399', max: '#f8a33b', bad: '#fca5a5', codex: '#38bdf8' };
function btn(color, solid) {
  return { font: '700 12px system-ui, sans-serif', padding: '6px 12px', borderRadius: 7, cursor: 'pointer', border: '1px solid ' + color, color: solid ? '#0a0e1a' : color, background: solid ? color : 'transparent' };
}
function fmtWhen(v) { if (!v) { return ''; } try { return new Date(v).toLocaleString(); } catch (e) { return String(v); } }
function ago(v) {
  var t = Date.parse(v || ''); if (!t) { return ''; }
  var s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 90 ? s + ' seconds ago' : s < 5400 ? Math.round(s / 60) + ' minutes ago' : Math.round(s / 3600) + ' hours ago';
}

function send(body) {
  return supabase.auth.getSession().then(function (s) {
    var token = s && s.data && s.data.session ? s.data.session.access_token : '';
    var headers = { 'Content-Type': 'application/json' };
    if (token) { headers['Authorization'] = 'Bearer ' + token; }
    return fetch('/api/releases/window', { method: 'POST', cache: 'no-store', headers: headers, body: JSON.stringify(body) });
  }).then(function (r) { return r.json(); });
}

function Confirm(props) {
  var ts = useState(''); var typed = ts[0]; var setTyped = ts[1];
  var bs = useState(false); var busy = bs[0]; var setBusy = bs[1];
  var ms = useState(null); var msg = ms[0]; var setMsg = ms[1];
  function go() {
    setBusy(true); setMsg(null);
    send({ action: props.action, request_id: props.requestId, head: props.head, confirm: typed.trim() })
      .then(function (j) { setMsg(j && j.ok ? { ok: true, text: j.note } : { ok: false, text: (j && j.error) || 'Nothing was recorded.' }); if (j && j.ok && props.onDone) { props.onDone(); } })
      .catch(function () { setMsg({ ok: false, text: 'The Hub could not be reached. Nothing was recorded.' }); })
      .then(function () { setBusy(false); });
  }
  var word = props.action === 'open' ? 'PAUSE' : 'REOPEN';
  return (
    <div style={{ marginTop: 8, padding: 10, border: '1px solid ' + C.line, borderRadius: 8 }}>
      <div style={{ color: C.ink, fontSize: '.86rem', marginBottom: 6 }}>{props.explain}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input value={typed} onChange={function (e) { setTyped(e.target.value); }} placeholder={'Type ' + word} aria-label={'Type ' + word + ' to confirm'}
          style={{ width: 160, padding: '6px 8px', borderRadius: 6, border: '1px solid ' + C.line, background: '#0a0e1a', color: C.ink }} />
        <button disabled={busy || typed.trim() !== word} style={btn(props.action === 'open' ? C.max : C.prod, true)} onClick={go}>{busy ? 'Sending…' : props.label}</button>
        <button disabled={busy} style={btn(C.muted, false)} onClick={props.onCancel}>Cancel</button>
      </div>
      {msg && <div role="status" style={{ marginTop: 6, color: msg.ok ? C.prod : C.bad }}>{msg.text}</div>}
    </div>
  );
}

export function WindowBar(props) {
  var mw = props.data && props.data.maintenanceWindow;
  var os = useState(false); var open = os[0]; var setOpen = os[1];
  var worker = props.data && props.data.worker;
  var checkIn = worker && worker.last_seen ? 'Office worker last checked in ' + ago(worker.last_seen) + ' (' + fmtWhen(worker.last_seen) + ').' : '';
  if (!mw || !mw.installed) { return checkIn ? <div style={{ color: C.muted, fontSize: 11 }}>{checkIn}</div> : null; }
  var st = mw.state || { phase: 'idle' };
  var paused = st.phase === 'open' || st.phase === 'closing';
  var color = paused ? C.bad : st.phase === 'opening' ? C.max : C.prod;
  var line = st.phase === 'opening' ? 'Pause asked for request #' + st.requestId + ' by ' + (st.requestedBy || 'a super admin') + ' at ' + fmtWhen(st.requestedAt) + '. The office worker pauses the Warehouse on its next check (about a minute).'
    : st.phase === 'open' ? 'LIVE WAREHOUSE PAUSED for request #' + st.requestId + ' since ' + fmtWhen(st.openedAt) + '. Scanning and saving are blocked until you reopen it.' + (st.expiresAt ? ' Release permit valid until ' + fmtWhen(st.expiresAt) + '.' : '')
    : st.phase === 'closing' ? 'Reopen asked for request #' + st.requestId + '. The office worker reopens the Warehouse on its next check.'
    : 'Live Warehouse open (no maintenance window).';
  var last = st.phase === 'idle' && st.lastClosed ? (st.lastClosed.failed ? 'Last pause for request #' + st.lastClosed.requestId + ' did not happen: ' + st.lastClosed.note : 'Last window (request #' + st.lastClosed.requestId + ') closed ' + fmtWhen(st.lastClosed.at) + '. ' + st.lastClosed.note) : '';
  return (
    <div role="status" style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, border: '1px solid ' + (paused ? 'rgba(252,165,165,.45)' : C.line), background: paused ? 'rgba(252,165,165,.08)' : 'transparent' }}>
      <div style={{ color: color, fontWeight: paused ? 800 : 600 }}>{line}</div>
      {st.problem && <div style={{ color: C.bad, fontSize: '.84rem' }}>{st.problem}</div>}
      {last && <div style={{ color: C.muted, fontSize: '.8rem' }}>{last}</div>}
      {checkIn && <div style={{ color: C.muted, fontSize: 11 }}>{checkIn}</div>}
      {st.phase === 'open' && mw.canManage && !open && <button style={Object.assign({ marginTop: 6 }, btn(C.prod, true))} onClick={function () { setOpen(true); }}>Reopen warehouse</button>}
      {st.phase === 'open' && open && <Confirm action="close" requestId={st.requestId} head={st.head} label="Reopen warehouse now"
        explain="Check the change on the live Warehouse first (and record it with Record production verification). Reopening lets the floor scan and save again; the worker then checks every program file and that the site answers."
        onCancel={function () { setOpen(false); }} onDone={function () { setOpen(false); if (props.onDone) { props.onDone(); } }} />}
      {st.phase === 'open' && !mw.canManage && <div style={{ color: C.muted, fontSize: '.8rem' }}>Only a super admin can reopen the Warehouse.</div>}
    </div>
  );
}

export function WindowStart(props) {
  var sign = props.sign || {}; var mw = props.data && props.data.maintenanceWindow;
  var os = useState(false); var open = os[0]; var setOpen = os[1];
  if (!sign.requiresMaintenanceWindow || sign.kind !== 'go' || sign.executing) { return null; }
  if (!mw || !mw.installed) { return <div style={{ fontWeight: 400, color: C.muted }}>The Pause Warehouse button appears once the maintenance window table is installed.</div>; }
  var st = mw.state || { phase: 'idle' };
  if (st.phase !== 'idle' && Number(st.requestId) === Number(sign.requestId)) {
    return <div style={{ fontWeight: 400 }}>{st.phase === 'opening' ? 'Pause asked — the release starts right after the Warehouse is paused.' : 'Warehouse paused for this release — it starts on the worker’s next check.'}</div>;
  }
  if (!sign.canOpenWindow) {
    var why = !mw.canManage ? 'A super admin starts this release by pausing the Warehouse.' : mw.paused ? 'Warehouse releases are stopped (stop switch).'
      : st.phase !== 'idle' ? 'Another maintenance window is open (request #' + st.requestId + ').' : !props.data.workerOnline ? 'The office worker is not checking in right now; the Pause button comes back when it does.' : 'Not available right now.';
    return <div style={{ fontWeight: 400, color: C.muted }}>{why}</div>;
  }
  return (
    <div style={{ fontWeight: 400 }}>
      {!open && <button style={btn(C.max, true)} onClick={function () { setOpen(true); }}>Pause Warehouse and start this release</button>}
      {open && <Confirm action="open" requestId={sign.requestId} head={st.head} label="Pause Warehouse now"
        explain={'Pick a quiet time: nobody can scan or save on the live Warehouse until you press Reopen warehouse. The office worker pauses it, backs up the tables and files, makes the change (request #' + sign.requestId + ') and leaves the Warehouse paused for you to check.'}
        onCancel={function () { setOpen(false); }} onDone={function () { setOpen(false); if (props.onDone) { props.onDone(); } }} />}
    </div>
  );
}
