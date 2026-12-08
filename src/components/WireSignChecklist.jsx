// v55.83 wire one-list (Max 8 Dec 2026, wire #19): "It should be 1 button that I open and it just lists the stuff, whether it's pass
// or fail. If everything is passing, then I just sign off. If there's a failure, I have to go into it, look at it, approve it, and then
// at the end I have the ability to sign off. It needs to be very, very organized, very logical." + "see what the first validator did"
// + "know the difference between the ones that originally passed and the ones that were reviewed and passed".
// One button → one list (every bill on the wire, goods AND service), one result block + one action per line, the first validator's
// record and every approved difference under the line, a counter, and the second signature at the bottom of the same list.
// The safety rules are unchanged and stay on the server (route actions warehouse_review_status / confirm_warehouse_bill / signoff):
// a different person signs second, each confirmation is tied to the comparisons shown (a changed figure is refused), audit rows as before.
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import BillDocViewer from './BillDocViewer';
import WeightCheckInvoices from './WeightCheckInvoices';
import { wireChecklistCounter } from '../lib/wire-warehouse-review';
import { RESULT_LOOK, resultOf, lineAction, lineDetail, approvalWords, serviceNoteWords, validatorLines, checklistSteps, whenET } from '../lib/wire-sign-checklist';

var BLACK = '#000000'; var WHITE = '#fafafa'; var GREY = '#a3a3a3'; var DIM = '#737373'; var LINE = '#3f3f46'; var ROW = '#27272a';
var GREEN = '#22c55e'; var AMBER = '#facc15';
var TONE = { ok: GREEN, bad: '#f87171', change: AMBER, none: DIM };
var COLS = '140px minmax(0, 1fr) 130px 170px';
var HEAD = { padding: '8px 10px', fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', color: GREY, borderBottom: '1px solid #52525b' };
var SIDE = { padding: '3px 10px', fontSize: 10, fontWeight: 800, letterSpacing: '0.08em', color: DIM, textAlign: 'right' };

function money(n) { return n == null ? '—' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function sq(bg, fg, border) { return { background: bg, color: fg, border: '1px solid ' + (border || bg), borderRadius: 0, padding: '9px 14px', fontSize: 13, fontWeight: 800, cursor: 'pointer' }; }

export default function WireSignChecklist(p) {
  var pkg = p.pkg || {};
  var [bills, setBills] = useState((p.wc && p.wc.bills) || []);
  var [open, setOpen] = useState(!!p.defaultOpen);
  var [modal, setModal] = useState(null); // { kind: 'look' | 'view', bill }
  var [viewed, setViewed] = useState({}); // service bills opened in this sitting
  var [working, setWorking] = useState('');
  var [errors, setErrors] = useState({});
  var [lookN, setLookN] = useState(0);
  useEffect(function () { setBills((p.wc && p.wc.bills) || []); }, [p.wc]);

  var byBill = {}; (p.lines || []).forEach(function (l) { byBill[l.bill_id] = l; });
  var counter = wireChecklistCounter(bills.map(function (b) { return Object.assign({}, b, { bill_number: b.bill_number || (byBill[b.bill_id] && byBill[b.bill_id].bill && byBill[b.bill_id].bill.bill_number) }); }));
  var steps = checklistSteps(bills, false);
  var passLeft = bills.filter(function (b) { var a = lineAction(b); return a && a.key === 'confirm'; });
  var locked = !!p.signBlocked || !counter.all || !!working;

  function refresh() {
    return p.api({ action: 'warehouse_review_status', id: pkg.id }).then(function (j) {
      if (j && j.ok) { setBills(j.bills || []); } else if (j && j.error) { p.toast && p.toast.error(j.error); }
      return j;
    });
  }
  function confirmOne(bill) {
    setWorking(bill.bill_id);
    setErrors(function (e) { var n = Object.assign({}, e); delete n[bill.bill_id]; return n; });
    return p.api({ action: 'confirm_warehouse_bill', id: pkg.id, bill_id: bill.bill_id, comparisons: bill.service ? [] : (bill.version || []) }).then(function (j) {
      if (j && j.ok) { setBills(j.bills || []); return true; }
      setErrors(function (e) { return Object.assign({}, e, { [bill.bill_id]: (j && j.error) || 'Not confirmed. Try again.' }); });
      if (j && /changed/i.test(j.error || '')) refresh(); // the figures moved: show the new ones before asking again
      return false;
    }).finally(function () { setWorking(''); });
  }
  async function confirmAllPassing() {
    for (var i = 0; i < passLeft.length; i++) { if (!(await confirmOne(passLeft[i]))) break; }
  }
  function act(bill) {
    var a = lineAction(bill); if (!a) return;
    if (a.key === 'confirm' || (a.key === 'view' && viewed[bill.bill_id])) confirmOne(bill); // a service bill: View bill first, then Confirm
    else if (a.key === 'look') { setLookN(Date.now()); setModal({ kind: 'look', bill: bill }); }
    else setModal({ kind: 'view', bill: bill });
  }
  function closeModal() {
    var m = modal; setModal(null);
    if (m && m.kind === 'view') { setViewed(function (v) { return Object.assign({}, v, { [m.bill.bill_id]: true }); }); }
    if (m && m.kind === 'look') { refresh(); } // a decision taken in the pop-up changes the line
  }

  var s1 = p.signoff1 || null;
  var nBills = bills.length;

  return <div data-testid="wire-sign-checklist" style={{ color: WHITE }}>
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <button type="button" data-testid="check-the-bills" onClick={function () { setOpen(!open); }} style={Object.assign(sq('#ffffff', BLACK), { padding: '12px 24px', fontSize: 15 })}>
        {'Check the bills (' + nBills + ')  ' + (open ? '▲' : '▼')}</button>
      <span style={{ fontSize: 13, color: '#d4d4d4' }}>{counter.done + ' of ' + nBills + ' confirmed by you'}</span>
    </div>
    {p.wc && p.wc.error ? <div role="alert" style={{ marginTop: 8, fontWeight: 700, color: '#fca5a5' }}>{p.wc.error}</div> : null}

    {open && <div style={{ marginTop: 12, border: '1px solid ' + LINE, background: BLACK }}>
      {/* the numbered path: 1 Check bills → 2 Approve any failures → 3 Sign */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', borderBottom: '1px solid ' + LINE }}>
        {steps.map(function (st) {
          var bg = st.state === 'done' ? GREEN : st.state === 'current' ? '#ffffff' : BLACK; var fg = st.state === 'waiting' ? GREY : BLACK;
          return <div key={st.n} data-testid={'step-' + st.n} style={{ padding: '12px 14px', background: bg, color: fg, borderRight: '1px solid ' + LINE, display: 'flex', gap: 12, alignItems: 'center' }}>
            <span style={{ display: 'inline-flex', width: 28, height: 28, alignItems: 'center', justifyContent: 'center', border: '2px solid ' + fg, fontWeight: 900, flex: 'none' }}>{st.state === 'done' ? '✓' : st.n}</span>
            <div><div style={{ fontWeight: 800, fontSize: 14 }}>{st.title}</div><div style={{ fontSize: 12, opacity: 0.85 }}>{st.sub}</div></div>
          </div>;
        })}
      </div>

      {/* who signed first, and their note */}
      {s1 ? <div style={{ display: 'grid', gridTemplateColumns: '140px minmax(0, 1fr)', borderBottom: '1px solid ' + LINE, padding: '10px 0' }}>
        <div style={SIDE}>1ST SIGNATURE</div>
        <div style={{ padding: '0 14px 0 10px', borderLeft: '2px solid ' + LINE, fontSize: 13, color: '#d4d4d4' }}>
          <b style={{ color: '#ffffff' }}>{s1.name}</b>{s1.at ? <span style={{ color: GREY }}>{' · ' + whenET(s1.at)}</span> : null}
          <div style={{ marginTop: 2 }}>{s1.note ? 'Note: “' + s1.note + '”' : 'No note.'}</div>
        </div>
      </div> : null}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '12px 14px 8px' }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.1em', color: GREY }}>{'THE ' + nBills + ' BILLS ON THIS WIRE'}</div>
          <div style={{ fontSize: 11, color: DIM, marginTop: 3 }}>Under each bill: what the first validator did, and any difference a person already approved.</div>
        </div>
        <button type="button" data-testid="confirm-all-passing" disabled={!passLeft.length || !!working} onClick={confirmAllPassing}
          style={passLeft.length ? sq(GREEN, BLACK) : Object.assign(sq(BLACK, '#52525b', LINE), { cursor: 'not-allowed' })}>{'Confirm all passing (' + passLeft.length + ')'}</button>
      </div>

      <div style={{ padding: '0 14px 14px', overflowX: 'auto' }}>
        <div style={{ display: 'grid', gridTemplateColumns: COLS, minWidth: 720, fontSize: 14 }}>
          <div style={HEAD}>RESULT</div><div style={HEAD}>BILL</div><div style={Object.assign({}, HEAD, { textAlign: 'right' })}>ON THIS WIRE</div><div style={HEAD}>ACTION</div>
          {bills.map(function (b) {
            var r = resultOf(b); var look = RESULT_LOOK[r] || RESULT_LOOK.blocked; var a = lineAction(b);
            var line = byBill[b.bill_id] || {}; var billRow = line.bill || {};
            var v = validatorLines(line.settled);
            var amount = b.wire_amount != null ? b.wire_amount : line.amount;
            var needsView = a && a.key === 'view' && !viewed[b.bill_id];
            return <React.Fragment key={b.bill_id}>
              <div style={{ padding: '10px 10px 4px', display: 'flex', alignItems: 'center' }}>
                <span data-testid="result-block" style={{ display: 'block', width: '100%', textAlign: 'center', padding: '7px 4px', fontWeight: 900, fontSize: 12, letterSpacing: '0.06em', background: look.bg, color: look.fg, border: '2px solid ' + look.border }}>{look.label}</span>
              </div>
              <div style={{ padding: '10px 10px 4px' }}>
                <div style={{ fontWeight: 800 }}>
                  {r === 'blocked' ? 'A bill outside your access' : <button type="button" onClick={function () { setLookN(Date.now()); setModal({ kind: b.service ? 'view' : 'look', bill: b }); }} title="Open this bill" style={{ background: 'none', border: 'none', padding: 0, color: '#ffffff', fontWeight: 800, textDecoration: 'underline', cursor: 'pointer', fontSize: 14 }}>{'Bill ' + (b.bill_number || billRow.bill_number || '')}</button>}
                  <span style={{ fontWeight: 500, color: GREY, fontSize: 12, letterSpacing: '0.06em' }}>{' ' + (b.service ? 'SERVICE CHARGE' : r === 'blocked' ? '' : 'GOODS') + (b.vendor ? ' · ' + b.vendor : '')}</span>
                </div>
                <div style={{ fontSize: 13, color: '#d4d4d4', marginTop: 2 }}>{lineDetail(b)}</div>
              </div>
              <div style={{ padding: '10px 10px 4px', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{money(amount)}</div>
              <div style={{ padding: '10px 10px 4px' }}>
                {b.confirmed ? <span style={{ fontWeight: 800, color: GREEN, fontSize: 13, letterSpacing: '0.04em' }}>✓ CONFIRMED</span>
                  : a ? <button type="button" data-testid={'line-' + a.key} disabled={!!working} onClick={function () { act(b); }}
                    style={Object.assign(a.key === 'confirm' || (a.key === 'view' && !needsView) ? sq(GREEN, BLACK) : a.key === 'look' ? sq('#ef4444', BLACK) : sq(BLACK, '#ffffff', '#ffffff'), { width: '100%', opacity: working ? 0.6 : 1 })}>
                    {working === b.bill_id ? 'Saving…' : a.key === 'view' && !needsView ? 'Confirm' : a.label}</button>
                  : <span style={{ fontSize: 12, color: GREY }}>Nothing you can do here</span>}
              </div>
              <div style={{ gridColumn: '1 / span 4', display: 'grid', gridTemplateColumns: '140px minmax(0, 1fr)', rowGap: 4, borderBottom: '1px solid ' + ROW, padding: '2px 0 12px' }}>
                {(b.approvals || []).map(function (ap, i) {
                  return <React.Fragment key={'ap' + i}><div style={Object.assign({}, SIDE, { color: AMBER })}>REVIEWED</div>
                    <div data-testid="approval-line" style={{ padding: '3px 10px', borderLeft: '2px solid ' + AMBER, fontSize: 12, fontWeight: 700, color: '#fde68a' }}>{approvalWords(ap)}</div></React.Fragment>;
                })}
                {b.service_note ? <><div style={Object.assign({}, SIDE, { color: AMBER })}>REVIEWED</div>
                  <div style={{ padding: '3px 10px', borderLeft: '2px solid ' + AMBER, fontSize: 12, fontWeight: 700, color: '#fde68a' }}>{serviceNoteWords(b.service_note)}</div></> : null}
                {r !== 'blocked' ? <><div style={SIDE}>1ST VALIDATOR</div>
                  <div data-testid="validator" style={{ padding: '3px 10px', borderLeft: '2px solid ' + LINE, fontSize: 12, color: '#d4d4d4', display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {v.who ? <div><b style={{ color: '#ffffff' }}>{v.who.split(' · ')[0]}</b><span style={{ color: GREY }}>{v.who.indexOf(' · ') > 0 ? ' · ' + v.who.split(' · ').slice(1).join(' · ') : ''}</span></div> : null}
                    {v.items.map(function (it, i) { return <div key={i}><b style={{ color: TONE[it.tone] || DIM }}>{it.mark}</b>{' '}<span style={{ color: WHITE }}>{it.text}</span>{it.note ? <span style={{ color: GREY }}>{' ' + it.note}</span> : null}</div>; })}
                  </div></> : null}
                {errors[b.bill_id] ? <><div /><div role="alert" style={{ padding: '3px 10px', color: '#fca5a5', fontWeight: 700, fontSize: 12 }}>{errors[b.bill_id]}</div></> : null}
              </div>
            </React.Fragment>;
          })}
        </div>
        <div data-testid="checklist-counter" style={{ marginTop: 14, padding: '11px 14px', fontSize: 14, fontWeight: 800, background: counter.all ? GREEN : '#f59e0b', color: BLACK }}>{counter.text}</div>
      </div>

      {/* step 3 — the signature, right here */}
      <div style={{ borderTop: '1px solid ' + LINE, padding: 14, opacity: counter.all ? 1 : 0.5 }}>
        <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.1em', color: GREY }}>SIGN</div>
        <div style={{ fontSize: 13, color: '#d4d4d4', margin: '6px 0 10px' }}>{counter.all ? (p.signHelp || 'Every bill is confirmed. Add a note if you like, then sign.') : 'Locked until every bill above is confirmed.'}</div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ flex: '1 1 300px', fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', color: GREY }}>{p.noteRequired ? 'WHAT YOU CHECKED (REQUIRED)' : 'WHAT YOU CHECKED (OPTIONAL)'}
            <input value={p.note || ''} disabled={!counter.all} onChange={function (e) { p.setNote(e.target.value); }} placeholder="e.g. checked every bill against the warehouse"
              style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 6, padding: 11, border: '1px solid #52525b', borderRadius: 0, fontSize: 14, color: '#ffffff', background: '#0a0a0a', letterSpacing: 0 }} /></label>
          <button type="button" data-testid="sign-second" disabled={locked} onClick={p.onSign}
            style={Object.assign(locked ? sq('#3f3f46', GREY) : sq(GREEN, BLACK), { padding: '12px 26px', fontSize: 15, cursor: locked ? 'not-allowed' : 'pointer' })}>✍ Sign as 2nd</button>
        </div>
      </div>
    </div>}

    {modal && typeof document !== 'undefined' ? createPortal(<div onClick={closeModal} style={{ position: 'fixed', inset: 0, zIndex: 450, background: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '32px 12px', overflowY: 'auto' }}>
      <div role="dialog" aria-modal="true" aria-label={'Bill ' + (modal.bill.bill_number || '')} onClick={function (e) { e.stopPropagation(); }} style={{ background: BLACK, color: WHITE, width: 980, maxWidth: '96vw', border: '1px solid ' + GREY }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid ' + LINE, gap: 10 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <span style={{ padding: '5px 10px', fontWeight: 900, fontSize: 12, letterSpacing: '0.06em', background: (RESULT_LOOK[resultOf(modal.bill)] || RESULT_LOOK.blocked).bg, color: (RESULT_LOOK[resultOf(modal.bill)] || RESULT_LOOK.blocked).fg, border: '2px solid ' + (RESULT_LOOK[resultOf(modal.bill)] || RESULT_LOOK.blocked).border }}>{(RESULT_LOOK[resultOf(modal.bill)] || RESULT_LOOK.blocked).label}</span>
            <span style={{ fontWeight: 800, fontSize: 16 }}>{'Bill ' + (modal.bill.bill_number || '') + (modal.kind === 'view' ? ' — service charge' : ' — billed vs warehouse')}</span>
          </div>
          <button type="button" data-testid="modal-close" onClick={closeModal} style={sq('#ffffff', BLACK)}>✕ Close</button>
        </div>
        <div style={{ padding: 16 }}>
          {modal.kind === 'look' ? <>
            <div style={{ fontSize: 13, color: '#d4d4d4', marginBottom: 10 }}>{resultOf(modal.bill) === 'fail' ? 'Decide each line that does not match (Approved with a note, or Disputed). Then press ✕ Close — the list shows the new result and you confirm the bill there.' : 'The comparison for this bill, line by line.'}</div>
            <div className="hub-light" style={{ background: '#ffffff', color: '#0f172a', padding: 12 }}>
              <WeightCheckInvoices toast={p.toast} wirePreset={{ wire_id: pkg.id, seq: pkg.seq, n: lookN, focusBillId: modal.bill.bill_id }} />
            </div>
          </> : <>
            <div style={{ fontSize: 13, color: '#d4d4d4', marginBottom: 10 }}>Service charge — no warehouse quantities. Read the bill, then confirm.</div>
            {modal.bill.document ? <div className="hub-light" style={{ background: '#ffffff', color: '#0f172a' }}><BillDocViewer bill={{ id: modal.bill.bill_id, attachment_path: modal.bill.document }} /></div>
              : <div style={{ padding: 16, border: '1px solid ' + LINE, color: GREY }}>{modal.bill.reason || 'This bill has no file attached.'}</div>}
            {!modal.bill.confirmed && !modal.bill.reason ? <button type="button" data-testid="modal-confirm" disabled={!!working} onClick={function () { var b = modal.bill; confirmOne(b).then(function (ok) { if (ok) { setViewed(function (v) { return Object.assign({}, v, { [b.bill_id]: true }); }); setModal(null); } }); }}
              style={Object.assign(sq(GREEN, BLACK), { marginTop: 14 })}>{working ? 'Saving…' : 'Confirm'}</button> : null}
            {errors[modal.bill.bill_id] ? <div role="alert" style={{ marginTop: 8, color: '#fca5a5', fontWeight: 700 }}>{errors[modal.bill.bill_id]}</div> : null}
          </>}
        </div>
      </div>
    </div>, document.body) : null}
  </div>;
}
