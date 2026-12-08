'use client';
// ✉ Bills-paid email (Max 8 Dec 2026: "Yes, build it" — by hand, the vendor's email on file or typed in, all wires).
// Shown on a wire once its money has gone out. One button per vendor on the wire: it opens a draft listing that vendor's bills
// (bill #, release #, bill date, amount paid) and the total; the person checks it, picks or types the address and presses Send.
// Nothing is sent by itself. Every email sent is written on each bill's history and listed here (who, when, to whom).
import React, { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { groupPaidLines, buildPaidEmail, splitEmails, isEmail } from '../lib/wire-paid-email';

var INK = '#0f172a'; var SUB = '#334155'; var MUTED = '#475569';
function money(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function when(x) { var d = new Date(x); return isNaN(d.getTime()) ? String(x || '') : d.toLocaleString(); }

function post(userId, body) {
  return hubFetch('/api/accounting/wire-paid-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ user_id: userId }, body)) })
    .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }; }); })
    .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; });
}

// props: wire { kind: 'package'|'bank'|'rtm', id, label, date, amount, reference }
//        lines [{ bill_id, vendor_name, bill_number, release_number, bill_date, amount }]
//        userId
export default function WirePaidEmail(props) {
  var wire = props.wire || {}; var userId = props.userId;
  var groups = groupPaidLines(props.lines);
  var ids = []; groups.forEach(function (g) { g.lines.forEach(function (l) { ids.push(String(l.bill_id)); }); });
  var idKey = ids.join(',');
  var s1 = useState(null); var info = s1[0]; var setInfo = s1[1];
  var s2 = useState(''); var loadErr = s2[0]; var setLoadErr = s2[1];
  var s3 = useState(null); var draft = s3[0]; var setDraft = s3[1];
  var s4 = useState(false); var busy = s4[0]; var setBusy = s4[1];
  var s5 = useState(''); var done = s5[0]; var setDone = s5[1];

  function load() {
    if (!ids.length) { return; }
    setLoadErr('');
    post(userId, { action: 'suggest', wire: wire, bill_ids: ids }).then(function (j) {
      if (j && j.ok) { setInfo(j); } else { setLoadErr((j && j.error) || 'Could not read the vendor emails.'); }
    });
  }
  useEffect(load, [wire.kind, wire.id, idKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!groups.length) { return null; }

  function open(g) {
    var e = buildPaidEmail(wire, g, 'KTC International');
    var sug = (info && info.suggestions && info.suggestions[g.key]) || [];
    setDone('');
    setDraft({ key: g.key, vendor: g.vendor_name, bill_ids: g.lines.map(function (l) { return String(l.bill_id); }), total: g.total,
      to: sug.length ? sug[0].email : '', cc: '', subject: e.subject, body: e.body, err: '' });
  }
  function send() {
    var to = splitEmails(draft.to); var cc = splitEmails(draft.cc);
    if (!to.length) { setDraft(Object.assign({}, draft, { err: 'Type the email address to send it to.' })); return; }
    var bad = to.concat(cc).filter(function (x) { return !isEmail(x); });
    if (bad.length) { setDraft(Object.assign({}, draft, { err: 'This is not an email address: ' + bad[0] })); return; }
    setBusy(true);
    post(userId, { action: 'send', wire: wire, bill_ids: draft.bill_ids, to: to, cc: cc, subject: draft.subject, body: draft.body }).then(function (j) {
      if (j && j.ok) {
        setDone('✉ Sent to ' + to.join(', ') + ' — ' + draft.bill_ids.length + ' bill(s), $' + money(draft.total) + '.' + (j.warning ? ' ⚠ ' + j.warning : ' Written on each bill’s history.'));
        setDraft(null); load();
      } else { setDraft(Object.assign({}, draft, { err: (j && j.error) || 'The email was not sent.' })); }
    }).finally(function () { setBusy(false); });
  }

  var history = (info && info.history) || [];
  var btn = { background: '#1d4ed8', color: '#ffffff' };
  var inp = { color: INK, background: '#ffffff', border: '1px solid #94a3b8' };
  return <div className="hub-light rounded-xl p-3 mb-3" style={{ background: '#ffffff', border: '1px solid #93c5fd', color: INK }} data-testid="wire-paid-email">
    <div className="flex gap-2 items-center flex-wrap mb-1">
      <div className="text-[13px] font-extrabold" style={{ color: INK }}>✉ Email the vendor which bills this wire paid</div>
      <span className="text-[11px]" style={{ color: MUTED }}>Nothing is sent until you press Send.</span>
    </div>
    {loadErr && <div className="text-[11px] font-bold mb-1" style={{ color: '#991b1b' }}>{loadErr}</div>}
    {done && <div className="rounded px-2 py-1 mb-1 text-[12px] font-bold" style={{ background: '#ecfdf5', border: '1px solid #6ee7b7', color: '#065f46' }}>{done}</div>}
    <div className="flex gap-2 flex-wrap">
      {groups.map(function (g) {
        var sentFor = history.filter(function (h) { return g.lines.some(function (l) { return h.bill_ids.indexOf(String(l.bill_id)) >= 0; }); });
        return <button key={g.key} type="button" disabled={busy || (!info && !loadErr)} onClick={function () { open(g); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold"
          style={Object.assign({}, btn, { opacity: busy || (!info && !loadErr) ? 0.5 : 1 })}>
          {'✉ ' + g.vendor_name + ' · ' + g.lines.length + ' bill' + (g.lines.length === 1 ? '' : 's') + ' · $' + money(g.total) + (sentFor.length ? ' (sent ' + sentFor.length + '×)' : '')}</button>;
      })}
    </div>

    {draft && <div className="rounded-lg p-3 mt-2" style={{ background: '#f8fafc', border: '2px solid #1d4ed8', color: INK }}>
      <div className="text-[12px] font-extrabold mb-2" style={{ color: INK }}>{'Email to ' + draft.vendor + ' — check it, then press Send'}</div>
      <label className="block text-[11px] font-bold mb-1" style={{ color: SUB }}>To (several: separate with a comma)
        <input value={draft.to} onChange={function (e) { setDraft(Object.assign({}, draft, { to: e.target.value, err: '' })); }} placeholder="vendor@example.com"
          className="block w-full mt-0.5 px-2 py-1 rounded text-[12px]" style={inp} /></label>
      {(function () {
        var sug = (info && info.suggestions && info.suggestions[draft.key]) || [];
        if (!sug.length) { return <div className="text-[11px] mb-1" style={{ color: '#78350f' }}>No email on file for this vendor — type it in.</div>; }
        return <div className="flex gap-1 flex-wrap mb-1 text-[11px]" style={{ color: SUB }}><span>On file:</span>
          {sug.map(function (s) { return <button key={s.email} type="button" onClick={function () { setDraft(Object.assign({}, draft, { to: s.email, err: '' })); }} title={s.source}
            className="px-1.5 py-0.5 rounded font-bold" style={{ background: draft.to === s.email ? '#1e3a8a' : '#e0e7ff', color: draft.to === s.email ? '#ffffff' : '#1e3a8a' }}>{s.email}</button>; })}
        </div>;
      })()}
      <label className="block text-[11px] font-bold mb-1" style={{ color: SUB }}>Copy to (optional)
        <input value={draft.cc} onChange={function (e) { setDraft(Object.assign({}, draft, { cc: e.target.value, err: '' })); }}
          className="block w-full mt-0.5 px-2 py-1 rounded text-[12px]" style={inp} /></label>
      <label className="block text-[11px] font-bold mb-1" style={{ color: SUB }}>Subject
        <input value={draft.subject} onChange={function (e) { setDraft(Object.assign({}, draft, { subject: e.target.value, err: '' })); }}
          className="block w-full mt-0.5 px-2 py-1 rounded text-[12px]" style={inp} /></label>
      <label className="block text-[11px] font-bold mb-1" style={{ color: SUB }}>Email text (you can change it)
        <textarea value={draft.body} onChange={function (e) { setDraft(Object.assign({}, draft, { body: e.target.value, err: '' })); }} rows={Math.min(22, 12 + draft.bill_ids.length)}
          className="block w-full mt-0.5 px-2 py-1 rounded text-[12px]" style={Object.assign({ fontFamily: 'Consolas, Menlo, monospace' }, inp)} /></label>
      {draft.err && <div className="rounded px-2 py-1 mb-1 text-[12px] font-bold" style={{ background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b' }}>{draft.err}</div>}
      <div className="flex gap-2 mt-1">
        <button type="button" disabled={busy} onClick={send} className="px-4 py-1.5 rounded-lg text-[12px] font-extrabold" style={Object.assign({}, { background: '#047857', color: '#ffffff' }, { opacity: busy ? 0.5 : 1 })}>{busy ? 'Sending…' : '✉ Send'}</button>
        <button type="button" disabled={busy} onClick={function () { setDraft(null); }} className="px-3 py-1.5 rounded-lg text-[12px] font-bold" style={{ background: '#e2e8f0', color: SUB }}>Cancel — send nothing</button>
      </div>
    </div>}

    {history.length > 0 && <div className="mt-2 text-[11px]" style={{ color: INK }}>
      <div className="font-extrabold mb-0.5" style={{ color: INK }}>Already sent</div>
      {history.map(function (h, i) { return <div key={i} style={{ color: SUB }}>{'✉ ' + when(h.at) + ' · ' + h.by + ' → ' + (h.to || []).join(', ') + (h.cc && h.cc.length ? ' (copy ' + h.cc.join(', ') + ')' : '') + ' · ' + h.bill_ids.length + ' bill(s)'}</div>; })}
    </div>}
  </div>;
}
