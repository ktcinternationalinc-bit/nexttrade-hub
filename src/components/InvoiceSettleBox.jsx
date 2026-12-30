'use client';
// Settled invoices (Max, 10 + 11 Dec 2026) — the box inside the invoice pop-up (InvoicePeek), so every screen that opens an invoice
// has it: All Invoices, Customer Overview, the Accounting Dashboard, the ledger and the rest.
//   Everyone: one teal line "SETTLED <date> — Balance 0 as per settlement". That is all a regular person sees (Max: "in the system
//     it's not shown unless you're the super admin ... that it was settled, and that's it").
//   The super admin and people with the "Mark invoices settled 🔒" switch (the server decides, /api/accounting/invoice-settle):
//     not settled and money still owed → Not settled / Settled radio. Settled opens the settle amount (filled with the balance left,
//     may be changed) and the note (required) → Save. Once settled → the note, the amount, who and when, the history, and Undo
//     (a reason is required; both rows are kept).
//   Max 30 Dec 2026: whoever is not the super admin only ASKS. The box then says that it waits, and the super admin has Confirm and No in it
//     (from the alert, My open items, or the invoice itself). Until then the invoice counts as money to collect, everywhere.
// Nothing here changes a balance, a payment, the books or Wave. Look: white panel, dark text, solid teal.
import React, { useState, useEffect, useRef } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { isInvoiceSettled, SETTLED_COLOURS, SETTLED_BALANCE_TEXT, parseSettleAmount, cleanSettleNote, SETTLE_NOTE_MAX, WAITS_WORDS } from '../lib/invoice-settled';

function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
// the invoice's own currency (Codex 11 Dec 05:35), written the same way as the Settle bucket card: $ for dollars, else the code
export function settleMoney(n, cur) { var c = String(cur || 'USD').toUpperCase(); return (c === 'USD' ? '$' : c + ' ') + fmt(n); }
export function settleCurrencyLabel(cur) { var c = String(cur || 'USD').toUpperCase(); return c === 'USD' ? '$' : c; }
function callSettle(body) {
  return hubFetch('/api/accounting/invoice-settle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().catch(function () { return { ok: false, unknown: true, error: 'The server\u2019s answer could not be read (' + r.status + ').' }; }); });
}
// What to do with the server's answer to Settle / Undo (Codex 11 Dec 05:35): 'done', 'readback' (the answer was lost or the server
// says it is not certain — never "nothing was saved"), or 'message' (a plain refusal: nothing was written).
export function settleAnswerKind(j) {
  if (j && j.ok) { return 'done'; }
  if (!j || j.unknown || j.code === 'unconfirmed') { return 'readback'; }
  return 'message';
}
export var READBACK_FAILED = ' Could not check it again: close this invoice, open it again and look for the SETTLED line before trying again.';
// The read-back: j = the server's 'get' answer. Says what is saved NOW, and whether the screen behind must refresh.
export function readBackResult(intro, j, wasSettled) {
  var head = 'NOT CONFIRMED — ' + (intro || 'the server\u2019s answer was lost.');
  if (!j || !j.ok || !j.can || j.sql_missing || j.outside_window || j.egypt_refused) { return { known: false, settled_at: null, changed: false, text: head + READBACK_FAILED }; }
  var nowAt = j.settled && j.settled.settled_at ? j.settled.settled_at : null;
  var text = head + (nowAt ? ' Checked again: this invoice IS marked settled' + (j.settled.detail ? '.' : ' — but its note and amount are missing: press Undo with a reason, then settle it again.') : j.waiting ? ' Checked again: it waits for the super admin to confirm it.' : ' Checked again: this invoice is NOT marked settled. You can try again.');
  return { known: true, settled_at: nowAt, changed: !!nowAt !== !!wasSettled, text: text };
}
var KIND_WORDS = { asked: 'Asked to settle', confirmed: 'Confirmed, settled', settled: 'Settled', sent_back: 'Not confirmed', taken_back: 'Taken back', undone: 'Undone' };
var WAIT = { bar: '#b45309', text: '#0f172a', soft: '#334155' };
var BOX = { background: SETTLED_COLOURS.row, borderLeft: '4px solid ' + SETTLED_COLOURS.bar, color: SETTLED_COLOURS.text };
var INPUT = { background: '#ffffff', color: '#0f172a', border: '1px solid ' + SETTLED_COLOURS.bar };

export default function InvoiceSettleBox(props) {
  var inv = props.invoice || {};
  var open = Number(props.open) || 0;
  var settled = isInvoiceSettled(inv);
  var s1 = useState(null); var info = s1[0]; var setInfo = s1[1];
  var s2 = useState(false); var pick = s2[0]; var setPick = s2[1];
  var s3 = useState(''); var amount = s3[0]; var setAmount = s3[1];
  var s4 = useState(''); var note = s4[0]; var setNote = s4[1];
  var s5 = useState(false); var busy = s5[0]; var setBusy = s5[1];
  var s6 = useState(''); var msg = s6[0]; var setMsg = s6[1];
  var s7 = useState(false); var undoOpen = s7[0]; var setUndoOpen = s7[1];
  var s8 = useState(''); var undoNote = s8[0]; var setUndoNote = s8[1];
  var s9 = useState(false); var noOpen = s9[0]; var setNoOpen = s9[1];
  var s10 = useState(''); var noNote = s10[0]; var setNoNote = s10[1];
  var keepMsg = useRef(''); // a read-back message that must survive the refresh it causes
  var cur = inv.currency || 'USD';

  useEffect(function () {
    setInfo(null); setPick(false); setNote(''); setMsg(keepMsg.current || ''); keepMsg.current = ''; setUndoOpen(false); setUndoNote(''); setNoOpen(false); setNoNote('');
    setAmount(open > 0.005 ? open.toFixed(2) : '');
    if (!inv.id) { return undefined; }
    var alive = true;
    callSettle({ action: 'get', invoice_id: inv.id })
      .then(function (j) { if (alive) { setInfo(j || { ok: false }); } })
      .catch(function () { if (alive) { setInfo({ ok: false, error: 'Could not reach the server.' }); } });
    return function () { alive = false; };
  }, [inv.id, inv.settled_at]); // eslint-disable-line

  var can = !!(info && info.ok && info.can && !info.sql_missing && !info.outside_window && !info.egypt_refused);
  var rs = String(inv.record_status || '').toLowerCase();
  var gone = rs === 'void' || rs === 'voided' || rs === 'cancelled' || rs === 'archived' || rs === 'deleted';
  var isDraft = inv.wave_status ? inv.wave_status === 'DRAFT' : inv.approval_status !== 'approved';

  // The answer was lost or is not certain (Codex 11 Dec 05:35): never say "nothing was saved". Ask the server what is saved now,
  // show it, and let the screen behind refresh when the mark changed.
  function readBack(intro) {
    setMsg(readBackResult(intro, null, settled).text.replace(READBACK_FAILED, ' Checking the invoice again\u2026'));
    return callSettle({ action: 'get', invoice_id: inv.id }).then(function (j) {
      var rb = readBackResult(intro, j, settled);
      if (rb.known) { setInfo(j); }
      if (rb.changed && props.onChanged) { keepMsg.current = rb.text; props.onChanged({ ok: true, action: rb.settled_at ? 'settle' : 'undo', settled_at: rb.settled_at, read_back: true }); }
      setMsg(rb.text);
    }).catch(function () { setMsg(readBackResult(intro, null, settled).text); });
  }
  function answer(j) {
    var k = settleAnswerKind(j);
    if (k === 'done' && !j.settled_at && j.action !== 'undo') { // asked, sent back or taken back: the mark on the invoice did not change, so the box reads itself again
      setPick(false); setNote(''); setNoOpen(false); setNoNote('');
      return callSettle({ action: 'get', invoice_id: inv.id }).then(function (g) { if (g && g.ok) { setInfo(g); } }).catch(function () { /* it is saved; the box shows it the next time */ })
        .then(function () { if (props.onChanged) { props.onChanged(j); } });
    }
    if (k === 'done') { if (props.onChanged) { props.onChanged(j); } return; }
    if (k === 'readback') { readBack(j && j.error); return; }
    setMsg((j && j.error) || 'Not saved.');
  }
  function save() {
    var a = parseSettleAmount(amount);
    if (a === null) { setMsg('Type the settle amount — a number, 0 or more.'); return; }
    if (!cleanSettleNote(note)) { setMsg('Write a note first: why is this money no longer chased?'); return; }
    setBusy(true); setMsg('');
    callSettle({ action: 'settle', invoice_id: inv.id, amount: a, note: note }).then(answer)
      .catch(function () { return readBack('the server\u2019s answer was lost; it may or may not have saved.'); }).finally(function () { setBusy(false); });
  }
  function undo() {
    if (!cleanSettleNote(undoNote)) { setMsg('Write why the settlement is undone.'); return; }
    setBusy(true); setMsg('');
    callSettle({ action: 'undo', invoice_id: inv.id, note: undoNote }).then(answer)
      .catch(function () { return readBack('the server\u2019s answer was lost; it may or may not have saved.'); }).finally(function () { setBusy(false); });
  }

  var waiting = !settled && can && !gone && info.waiting ? info.waiting : null; var confirms = !!(info && info.confirms);
  function say(yes) {
    if (!yes && !cleanSettleNote(noNote)) { setMsg('Write a short reason first.'); return; }
    setBusy(true); setMsg('');
    callSettle(Object.assign({ action: yes ? 'confirm' : 'decline', invoice_id: inv.id, request_id: waiting.id }, yes ? {} : { note: noNote })).then(answer)
      .catch(function () { return readBack('the server\u2019s answer was lost; it may or may not have saved.'); }).finally(function () { setBusy(false); });
  }
  var detail = info && info.settled && info.settled.detail;
  var history = (info && info.history) || [];
  return <div data-settle-box="1">
    {settled && <div className="rounded-lg px-3 py-2 mt-2 text-[11px]" style={BOX}>
      <div className="font-extrabold">✔ SETTLED {String(inv.settled_at).substring(0, 10)} — {SETTLED_BALANCE_TEXT}. This money is no longer chased.</div>
      {can && detail && <div className="mt-1" data-settle-detail="1">
        <div><b>Settle amount:</b> {settleMoney(detail.amount, cur)} <span style={{ color: '#134e4a' }}>(in the Settle bucket — balance left when settled {settleMoney(detail.balance_at_time, cur)})</span></div>
        <div><b>Note:</b> {detail.note}</div>
        <div><b>{info.settled.asked_by ? 'Confirmed by:' : 'By:'}</b> {detail.actor_name || '—'} · {String(detail.created_at || '').substring(0, 16).replace('T', ' ')}{info.settled.asked_by ? ' · asked by ' + info.settled.asked_by : ''}</div>
        <div style={{ color: '#134e4a' }}>The books, Wave and the tax reports still show this invoice open — nothing was paid or written off there.</div>
      </div>}
      {can && !undoOpen && <button onClick={function () { setUndoOpen(true); setMsg(''); }} disabled={busy} className="mt-2 px-2 py-1 rounded text-[10px] font-extrabold" style={{ background: '#ffffff', color: SETTLED_COLOURS.text, border: '1px solid ' + SETTLED_COLOURS.bar }}>↩ Undo settlement</button>}
      {can && undoOpen && <div className="mt-2">
        <textarea value={undoNote} maxLength={SETTLE_NOTE_MAX} onChange={function (e) { setUndoNote(e.target.value); }} rows={2} placeholder="Why is the settlement undone? (required)" className="w-full rounded px-2 py-1 text-[11px]" style={INPUT} />
        <div className="flex gap-2 mt-1">
          <button onClick={undo} disabled={busy} className="px-2 py-1 rounded text-[10px] font-extrabold" style={{ background: SETTLED_COLOURS.bar, color: '#ffffff' }}>{busy ? 'Saving…' : 'Undo settlement'}</button>
          <button onClick={function () { setUndoOpen(false); setUndoNote(''); setMsg(''); }} disabled={busy} className="px-2 py-1 rounded text-[10px] font-bold" style={{ background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1' }}>Cancel</button>
        </div>
      </div>}
    </div>}

    {waiting && <div data-settle-waiting="1" className="px-3 py-3 mt-2 text-[12px]" style={{ background: '#ffffff', border: '1px solid ' + WAIT.bar, borderLeft: '6px solid ' + WAIT.bar, color: WAIT.text }}>
      <div className="font-extrabold text-[14px]">{confirms ? 'Is this invoice settled? It waits for your Yes.' : 'Waiting for the super admin to confirm'}</div>
      <div className="mt-1" style={{ color: WAIT.soft }}>{confirms ? 'Until you confirm it, this invoice still counts as money to collect.' : WAITS_WORDS}</div>
      <div className="mt-2" style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0,1fr)', columnGap: 14, rowGap: 3 }}>
        {[['Asked by', (waiting.actor_name || '—') + ' · ' + String(waiting.created_at || '').substring(0, 10)], ['Balance left now', settleMoney(open, cur)], ['Settle amount', settleMoney(waiting.amount, cur)], ['Why', waiting.note]].map(function (r) {
          return <React.Fragment key={r[0]}><div style={{ color: WAIT.soft }}>{r[0]}</div><div className="font-bold" style={{ overflowWrap: 'anywhere' }}>{r[1]}</div></React.Fragment>;
        })}
      </div>
      {!noOpen && (confirms || waiting.mine) && <div className="flex gap-2 flex-wrap mt-3">
        {confirms && <button type="button" data-settle-confirm="1" onClick={function () { say(true); }} disabled={busy} className="px-4 text-[13px] font-extrabold" style={{ background: SETTLED_COLOURS.bar, color: '#ffffff', minHeight: 44, border: 0 }}>{busy ? 'Saving…' : 'Confirm: it is settled'}</button>}
        <button type="button" data-settle-no="1" onClick={function () { setNoOpen(true); setMsg(''); }} disabled={busy} className="px-4 text-[13px] font-bold" style={{ background: '#ffffff', color: WAIT.text, minHeight: 44, border: '1px solid #334155' }}>{confirms ? 'No, keep looking for this money' : 'Take it back'}</button>
      </div>}
      {noOpen && <div className="mt-3">
        <textarea value={noNote} maxLength={SETTLE_NOTE_MAX - 20} onChange={function (e) { setNoNote(e.target.value); }} rows={2} placeholder="Why? (required; it stays in the history of this invoice)" className="w-full px-2 py-1 text-[12px]" style={Object.assign({}, INPUT, { border: '1px solid #334155' })} />
        <div className="flex gap-2 flex-wrap mt-1">
          <button type="button" onClick={function () { say(false); }} disabled={busy} className="px-4 text-[13px] font-extrabold" style={{ background: '#0f172a', color: '#ffffff', minHeight: 44, border: 0 }}>{busy ? 'Saving…' : confirms ? 'Not settled' : 'Take it back'}</button>
          <button type="button" onClick={function () { setNoOpen(false); setNoNote(''); setMsg(''); }} disabled={busy} className="px-4 text-[13px] font-bold" style={{ background: '#ffffff', color: WAIT.soft, minHeight: 44, border: '1px solid #cbd5e1' }}>Cancel</button>
        </div>
      </div>}
    </div>}

    {!settled && !waiting && can && !gone && !isDraft && open > 0.005 && <div className="rounded-lg px-3 py-2 mt-2 text-[11px]" style={{ background: '#ffffff', border: '1px solid ' + SETTLED_COLOURS.bar, color: '#0f172a' }} data-settle-form="1">
      <div className="font-extrabold mb-1" style={{ color: SETTLED_COLOURS.text }}>Settled?</div>
      <label className="mr-4 cursor-pointer"><input type="radio" name={'settle-' + inv.id} checked={!pick} onChange={function () { setPick(false); setMsg(''); }} /> Not settled</label>
      <label className="cursor-pointer"><input type="radio" name={'settle-' + inv.id} checked={pick} onChange={function () { setPick(true); setMsg(''); }} /> Settled — stop looking for this money</label>
      {pick && <div className="mt-2">
        {!confirms && <div className="mb-1 font-bold" data-settle-asks="1" style={{ color: '#7c2d12' }}>The super admin gets an alert and has to confirm it. {WAITS_WORDS}</div>}
        <div className="mb-1" style={{ color: '#334155' }}>{confirms ? '' : 'Once it is confirmed: '}The invoice stays open in the books, Wave and the tax reports. Inside the Hub it shows “{SETTLED_BALANCE_TEXT}” and is no longer overdue or chased. The amount goes to the Settle bucket card, which only the super admin and people with this switch see.</div>
        <label className="font-bold">Settle amount {settleCurrencyLabel(cur)} <input value={amount} onChange={function (e) { setAmount(e.target.value); }} inputMode="decimal" className="ml-1 rounded px-2 py-0.5 text-[11px] w-28 font-mono" style={INPUT} /></label>
        <span className="ml-2" style={{ color: '#475569' }}>balance left now {settleMoney(open, cur)}</span>
        <textarea value={note} maxLength={SETTLE_NOTE_MAX} onChange={function (e) { setNote(e.target.value); }} rows={2} placeholder="Note — why is this settled? (required; seen only by the super admin and people with the switch)" className="w-full rounded px-2 py-1 mt-1 text-[11px]" style={INPUT} />
        <button onClick={save} disabled={busy} className="mt-1 px-3 py-1 rounded text-[11px] font-extrabold" style={{ background: SETTLED_COLOURS.bar, color: '#ffffff' }}>{busy ? 'Saving…' : confirms ? 'Save — mark settled' : 'Ask the super admin to confirm'}</button>
      </div>}
    </div>}

    {can && history.length > 0 && <details className="mt-1 text-[10px]" style={{ color: '#334155' }}>
      <summary className="cursor-pointer font-bold">Settlement history ({history.length})</summary>
      {history.slice().reverse().map(function (h, i) {
        return <div key={i} className="py-0.5" style={{ borderBottom: '1px solid #e2e8f0' }}>{String(h.created_at || '').substring(0, 10)} · {(KIND_WORDS[h.kind] || (h.action === 'settle' ? 'Settled' : 'Undone')) + (h.action === 'settle' ? ' ' + settleMoney(h.amount, cur) : '')} · {h.actor_name || '—'} · {h.note}</div>;
      })}
    </details>}
    {info && info.ok && info.can && info.sql_missing && <div className="mt-1 text-[10px] font-bold" style={{ color: '#7f1d1d' }}>{info.message}</div>}
    {msg && <div className="mt-1 text-[11px] font-bold" style={{ color: '#7f1d1d' }}>{msg}</div>}
  </div>;
}
