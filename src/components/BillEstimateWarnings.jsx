'use client';
import React, { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { centsText, differenceText, PART_LABEL, reasonProblem } from '../lib/bill-estimate-warnings';

const BILL_WORDS = {
  waiting: 'waiting for validation', shared: 'covers several loads', other_currency: 'not in US dollars',
  review: 'check the matched bills for this release',
  vendor_unknown: 'no vendor in Shipping in Process — not counted', vendor_differs: 'from another vendor — not counted',
  no_document: 'original bill file could not be verified',
};

const PAID_WORDS = {
  not_checked: () => 'not checked yet', no_wire: w => 'no verified wire yet' + (w.creditCents ? ' · credit ' + centsText(w.creditCents) : ''), credited: w => 'settled by vendor credit ' + centsText(w.creditCents), partly: w => centsText(w.paidCents) + ' verified cash (partial)' + (w.creditCents ? ' + credit ' + centsText(w.creditCents) : ''),
  verified: w => centsText(w.paidCents) + ' verified cash' + (w.creditCents ? ' + credit ' + centsText(w.creditCents) : ''), unmatched: () => 'wire does not match — check',
  missing_file: () => 'original bill file missing', unavailable: () => 'could not be checked',
};
const YELLOW = '#facc15'; const BLACK = '#000000'; const INK = '#fafafa'; const SUB = '#a3a3a3';

function post(userId, payload) {
  return hubFetch('/api/work-feed/bill-estimate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ user_id: userId }, payload)) })
    .then(async r => ({ ...(await r.json().catch(() => ({ ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }))), status: r.status }))
    .catch(() => ({ ok: false, error: 'Could not reach the server.' }));
}

function Amounts({ w, dark }) {
  const color = dark ? INK : BLACK;
  return (
    <div className="mt-1 text-sm tabular-nums" style={{ color }}>
      {w.estimateSource} estimate <strong>{centsText(w.estimateCents)}</strong>
      {' · '}Warehouse entry <strong>{centsText(w.typedCents)}</strong>{w.typedCents !== null ? ' (tentative)' : ''}{w.typedShared ? ' (the same amount and date is typed on another order too — may be one payment for several loads)' : ''}
      {' · '}Official bill <strong>{w.billCents === null ? (BILL_WORDS[w.billStatus] || 'not in yet') : centsText(w.billCents)}</strong>
      {w.bills.length ? ' (bill ' + w.bills.map(b => (b.number || '—') + (b.originalCents !== null && b.originalCents !== undefined ? ', originally ' + centsText(b.originalCents) + ' — agreed reduction' : '')).join('; ') + ')' : ''}
      {w.billCents !== null && <>{' · '}Settlement <strong>{PAID_WORDS[w.paidStatus] ? PAID_WORDS[w.paidStatus](w) : '—'}</strong></>}
    </div>
  );
}

export default function BillEstimateWarnings({ userId, isSuper, refresh }) {
  const [state, setState] = useState({ loading: true });
  const [turn, setTurn] = useState(0);
  const [marking, setMarking] = useState(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [showSeen, setShowSeen] = useState(false);

  // Keep a draft reason across refreshes only for the same viewer and facts.
  // The editor below is keyed by both the warning and its fingerprint.
  useEffect(() => {
    setMarking(null);
    setReason('');
    setNote('');
    setShowSeen(false);
  }, [userId]);

  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    setState(prev => prev.viewer === userId ? { ...prev, loading: true } : { loading: true });
    post(userId, { action: 'list' }).then(answer => { if (live) setState({ loading: false, ...answer, viewer: userId }); });
    return () => { live = false; };
  }, [userId, turn, refresh]);

  if (state.viewer !== userId || state.status === 403) return null;
  if (state.loading && !state.open) return null;
  if (!state.ok) {
    return <p role="status" className="mb-3 text-sm" style={{ color: '#fecaca' }} data-testid="bill-estimate-error">Estimate, typed and official bill amounts could not be checked: {state.error || 'no answer'} <button type="button" onClick={() => setTurn(t => t + 1)} className="underline">Refresh</button></p>;
  }
  const open = state.open || [];
  const history = state.history || [];

  async function save(w) {
    setSaving(true); setNote('');
    const answer = await post(userId, { action: 'mark_seen', key: w.key, fingerprint: w.fingerprint, reason });
    setSaving(false);
    if (!answer.ok) { setNote(answer.error || 'Nothing was saved.'); return; }
    setMarking(null); setReason(''); setTurn(t => t + 1);
  }

  return (
    <div data-testid="bill-estimate-warnings">
      {open.length > 0 && <section role="status" aria-label="Estimate, typed and official bill differ" className="mb-3 p-3" style={{ background: YELLOW, color: BLACK, border: '3px solid ' + BLACK }}>
        <div className="text-base font-extrabold">⚠ SHIPPING COST DIFFERENCES · {open.length} <button type="button" className="underline text-xs" disabled={saving} onClick={() => setTurn(t => t + 1)}>Refresh</button></div>
        <div className="text-xs font-bold mb-1">Compare the estimate, tentative Warehouse entry and validated bill. Mark seen with a reason. These warnings do not stop closing.</div>
        {!state.ready && <div className="text-xs font-bold mb-1">Review history is not available yet. You can still check the amounts.</div>}
        {open.map(w => <div key={w.key + w.fingerprint} className="py-2" style={{ borderTop: '1px solid ' + BLACK }} data-testid="bill-estimate-warning">
          <div className="text-sm font-extrabold" style={{ overflowWrap: 'anywhere' }}>Release {w.release} · {w.shipDate} · {w.partLabel}{w.vendor ? ' · ' + w.vendor : ''}{w.customer ? ' · ' + w.customer : ''}</div>
          <Amounts w={w} />
          {w.differences.map(d => <div key={d.kind} className="text-sm font-bold">→ {differenceText(d)}</div>)}
          <div className="mt-2 flex flex-wrap gap-2 items-center">
            {!w.reviewable ? <span>Supporting records could not be checked. Refresh before marking seen.</span> : marking === w.key + w.fingerprint
              ? <>
                <input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="Why do they differ? e.g. detention, charged to the customer"
                  className="px-2 py-1 text-sm" style={{ minWidth: 'min(100%, 320px)', flex: 1, background: '#ffffff', color: BLACK, border: '2px solid ' + BLACK }} aria-label="Reason" />
                <button type="button" disabled={saving || state.loading || !state.ready || !!reasonProblem(reason)} onClick={() => save(w)} className="px-3 py-1 text-xs font-extrabold" style={{ background: BLACK, color: YELLOW }}>{saving ? 'Saving…' : 'Save — mark seen'}</button>
                <button type="button" disabled={saving} onClick={() => { setMarking(null); setReason(''); setNote(''); }} className="px-3 py-1 text-xs font-bold" style={{ background: YELLOW, color: BLACK, border: '2px solid ' + BLACK }}>Cancel</button>
              </>
              : <button type="button" disabled={saving || state.loading || !state.ready} onClick={() => { setMarking(w.key + w.fingerprint); setReason(''); setNote(''); }} className="px-3 py-1 text-xs font-extrabold" style={{ background: BLACK, color: YELLOW, opacity: state.ready ? 1 : 0.5 }}>Mark seen…</button>}

          </div>
          {marking === w.key + w.fingerprint && note && <div role="alert" className="mt-1 text-xs font-bold">{note}</div>}
        </div>)}
      </section>}
      {isSuper && history.length > 0 && <section className="mb-3 px-3 py-2" style={{ background: BLACK, border: '2px solid ' + YELLOW, color: INK }} data-testid="bill-estimate-seen">
        <button type="button" onClick={() => setShowSeen(v => !v)} className="text-sm font-extrabold" style={{ color: YELLOW }} aria-expanded={showSeen}>
          {showSeen ? '▾' : '▸'} Marked seen — {history.length} (super admin: every reason, also after the amounts changed)
        </button>
        {showSeen && history.map(r => <div key={'h' + r.id} className="py-2" style={{ borderTop: '1px solid #2a2a2a' }}>
          <div className="text-sm font-bold">Release {r.release_number || '—'} · {PART_LABEL[r.part] || r.part}{r.current ? '' : ' · earlier version'}</div>
          <div className="text-xs" style={{ color: SUB }}>When marked: estimate {centsText(r.estimate_cents)} · typed {centsText(r.typed_cents)} · bill {centsText(r.bill_cents)}{r.paid_cents !== null && r.paid_cents !== undefined ? ' · verified cash ' + centsText(r.paid_cents) : ''}{r.credit_cents ? ' + credit ' + centsText(r.credit_cents) : ''}</div>
          {(Array.isArray(r.differences) ? r.differences : []).map(d => <div key={d.kind} className="text-xs" style={{ color: SUB }}>→ {differenceText(d)}</div>)}
          <div className="text-sm mt-1">Reason: <strong>{r.reason}</strong> — {r.seen_by_name || 'someone'}{r.seen_at ? ', ' + String(r.seen_at).slice(0, 10) : ''}</div>
        </div>)}
      </section>}
    </div>
  );
}
