'use client';

// Ask Max: an optional second look at a Preload draft invoice.
// The maker may ask; only the owner's own sign-in answers; the answer is advice and never posts anything.
// Confirm invoice works with or without it. Staff only: nothing here is printed or sent to a customer.
import React, { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import AlertTicks from './AlertTicks';

const route = '/api/accounting/preload-invoices/ask';
const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', timeZoneName: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
});
function when(value) {
  const at = new Date(value);
  return value && Number.isFinite(at.getTime()) ? eastern.format(at) : '';
}

async function call(query, options) {
  const response = await hubFetch(route + query, options);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    const error = new Error(typeof data?.error === 'string' && data.error || 'Ask Max is unavailable right now.');
    error.setup = data?.setup;
    throw error;
  }
  return data;
}
function post(body) {
  return call('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

// The draft editor saves first, then asks about the revision it just saved.
export function sendAsk(orderId, revision, note) {
  return post({ action: 'ask', order_id: Number(orderId), revision: Number(revision), note: note || '' });
}

// What one question says now. Wording agreed for the advice: it is never shown as a posted or approved state.
export function askStatus(ask, revision) {
  if (ask.state === 'waiting') return { tone: 'wait', text: 'Waiting for Max. Not required: the invoice can be confirmed now.' };
  if (ask.state === 'superseded') return { tone: 'quiet', text: 'Replaced by a newer question.' };
  if (ask.state === 'closed') return { tone: 'quiet', text: 'Closed without an answer: the invoice was confirmed.' };
  const said = ask.state === 'looks_good' ? 'Max: looks good (advice, revision ' + ask.answered_revision + ')'
    : 'Max asks for changes (revision ' + ask.answered_revision + ')';
  if (ask.stale) {
    return { tone: 'stale', text: said, stale: 'Max’s answer was for revision ' + ask.answered_revision +
      '. This is revision ' + revision + '.' };
  }
  return { tone: ask.state === 'looks_good' ? 'good' : 'change', text: said };
}

// v55.83-AJA: is a phone alert worth a line now? Only about the current question (the newest; the list comes newest first): for the maker
// while it waits, for the owner once it is answered. '' = no, and then the Hub is not asked. The Hub itself answers only the person who
// asked this question, or who answered it, and only about that one alert.
export function ticksWorthShowing(asks, mayAnswer) {
  const now = (asks || [])[0];
  return now && (mayAnswer ? !!now.answered_at : now.state === 'waiting') ? now.id + (now.answered_at ? ':answered' : ':asked') : '';
}

// True when a question is still waiting on the draft's current revision.
export function waitingOnRevision(data) {
  const asks = (data && Array.isArray(data.asks) && data.asks) || [];
  return asks.some(ask => ask.state === 'waiting' && ask.revision === Number(data.revision));
}

const tones = {
  wait: { borderColor: '#fcd34d', color: '#fde68a' },
  good: { borderColor: '#6ee7b7', color: '#a7f3d0' },
  change: { borderColor: '#fdba74', color: '#fed7aa' },
  stale: { borderColor: '#94a3b8', color: '#cbd5e1' },
  quiet: { borderColor: '#475569', color: '#cbd5e1' }
};

export function AskEntry({ ask, revision, answering }) {
  const status = askStatus(ask, revision);
  return (
    <li className="py-2 first:pt-0 last:pb-0 break-words">
      <div className="text-slate-300">
        <strong className="text-slate-100">{ask.asked_by_name}</strong> asked Max · {when(ask.asked_at)} · revision {ask.revision}
      </div>
      {ask.note && <p className="mt-1 whitespace-pre-wrap text-slate-100">{ask.note}</p>}
      {/* An outlined note, never a solid block: this is advice, not a posted state. */}
      <div className="mt-1.5 rounded px-2 py-1.5" style={{ border: '1px solid', background: 'transparent', ...tones[status.tone] }}>
        <div className="font-bold">{status.text}</div>
        {ask.answer_note && <p className="mt-1 whitespace-pre-wrap text-slate-100">{ask.answer_note}</p>}
        {ask.answered_at && <div className="mt-1 text-[11px] text-slate-400">{ask.answered_by_name} · {when(ask.answered_at)}</div>}
        {status.stale && <div role="status" className="mt-1 font-bold text-amber-200">{status.stale}</div>}
      </div>
      {answering}
    </li>
  );
}

export default function PreloadAskBox({ orderId, invoiceId, revision, note, onNote, onReady, onWaiting, onChanged, disabled, viewerName, toast, version }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const query = invoiceId ? '?invoice_id=' + encodeURIComponent(invoiceId) : '?order_id=' + encodeURIComponent(orderId);

  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    call(query, { method: 'GET', cache: 'no-store', signal: controller.signal }).then(result => {
      if (!current) return;
      setData(result);
      setError('');
      if (onReady) onReady(result.canAsk === true);
      if (onWaiting) onWaiting(waitingOnRevision(result));
    }).catch(problem => {
      if (!current) return;
      if (onReady) onReady(false);
      if (onWaiting) onWaiting(false);
      // Not switched on yet (the database part is not installed): show nothing at all.
      if (problem.setup === false) setData(false);
      else setError(problem.message || 'Ask Max is unavailable right now.');
    });
    return () => { current = false; controller.abort(); if (onReady) onReady(false); if (onWaiting) onWaiting(false); };
  }, [query, reload, version]); // eslint-disable-line react-hooks/exhaustive-deps

  // An answer speaks for the revision on this screen, never for a newer one the owner has not opened.
  const shown = Number(revision) > 0 ? Number(revision) : Number(data && data.revision);
  const behind = !!data && Number(data.revision) !== shown;

  async function answer(ask, choice) {
    if (sending || disabled || behind) return;
    if (choice === 'changes' && comment.trim().length < 3) { setError('Say what to change.'); return; }
    setSending(true);
    setError('');
    try {
      await post({ action: 'answer', ask_id: ask.id, revision: shown, answer: choice, note: comment });
      setComment('');
      if (toast) toast.success('Your answer went to ' + ask.asked_by_name + '. Only Confirm invoice posts it.');
    } catch (problem) {
      setError(problem.message || 'The answer was not saved.');
    } finally {
      setSending(false);
      setReload(n => n + 1);
      // The owner's waiting list and the draft list are read again, answered or refused.
      if (onChanged) onChanged();
    }
  }

  if (data === false || (!orderId && !invoiceId)) return null;
  const asks = (data && Array.isArray(data.asks) && data.asks) || [];
  const mayAsk = !!data && data.canAsk === true && typeof onNote === 'function';
  const mayAnswer = !!data && data.canAnswer === true;
  // On a posted invoice, or for someone who can neither ask nor answer, the box appears only when there is something to read.
  if (!asks.length && !mayAsk && !error) return null;
  const askedThisRevision = waitingOnRevision(data);
  const rang = Number(orderId) > 0 ? ticksWorthShowing(asks, mayAnswer) : '';

  return (
    <section aria-label="Ask Max" className="my-3 rounded-lg border border-amber-400 bg-slate-900 p-3 text-xs text-slate-200 print:hidden">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <strong className="text-amber-200">Ask Max (optional)</strong>
        <span className="text-slate-300">Not required. The invoice can be confirmed with or without an answer, and an answer is advice only.</span>
      </div>
      {error && <p role="alert" className="mt-2 text-rose-200">{error}</p>}
      {!!asks.length && <ol className="mt-2 divide-y divide-slate-700">
        {asks.map(ask => <AskEntry key={ask.id} ask={ask} revision={data.revision}
          answering={mayAnswer && ask.state === 'waiting' && (
            <div className="mt-2 rounded border border-slate-600 p-2">
              <div className="text-sm font-extrabold text-slate-100">Answering as {viewerName || 'the signed-in person'}</div>
              <div className="text-[11px] text-slate-300">Not you? Sign out first. The answer is recorded under this sign-in.</div>
              <label className="mt-2 block">
                <span className="block text-[11px] text-slate-300">Comment (needed for Request changes)</span>
                <textarea value={comment} disabled={sending || disabled} maxLength={1000} rows={2}
                  onChange={event => setComment(event.target.value)}
                  className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-xs text-slate-100" />
              </label>
              {behind && <p role="alert" className="mt-2 font-bold text-amber-200">This draft was changed after you opened it. Close it and open it again to see the current version before you answer.</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={sending || disabled || behind} onClick={() => answer(ask, 'looks_good')}
                  className="rounded border border-emerald-300 px-3 py-1.5 text-xs font-bold text-emerald-200 hover:bg-slate-800 disabled:opacity-50">Looks good</button>
                <button type="button" disabled={sending || disabled || behind} onClick={() => answer(ask, 'changes')}
                  className="rounded border border-orange-300 px-3 py-1.5 text-xs font-bold text-orange-200 hover:bg-slate-800 disabled:opacity-50">Request changes</button>
                {sending && <span role="status" className="self-center text-slate-200">Saving…</span>}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">Neither button posts the invoice. Only Confirm invoice does.</div>
            </div>)} />)}
      </ol>}
      {/* v55.83-AJA — did the alert about the question (for the owner: about the answer) arrive, was it opened */}
      {rang && <div className="mt-2"><AlertTicks about={'ASK:' + Number(orderId)} again={rang} fmtWhen={when}
        title={mayAnswer ? 'Phone alert about your answer' : 'Phone alert about this question'} /></div>}
      {mayAsk && askedThisRevision && <p className="mt-2 text-slate-300">Max has been asked about this revision. Change the draft and press Ask Max again to ask about the new one.</p>}
      {mayAsk && (
          <label className="mt-2 block">
            <span className="block text-[11px] text-slate-300">{askedThisRevision
              ? 'Question for Max about the changed draft (optional).'
              : 'Question for Max (optional). Then press Ask Max at the bottom: it saves the draft and puts a notice on his bell.'}</span>
            <textarea value={note || ''} disabled={disabled} maxLength={500} rows={2}
              onChange={event => onNote(event.target.value)}
              className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-xs text-slate-100" />
          </label>)}
    </section>
  );
}

// For the owner's sign-in: the questions waiting for an answer, each opening its draft.
export function PreloadAsksStrip({ version, onOpen, busy }) {
  const [asks, setAsks] = useState([]);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    call('?open=1', { method: 'GET', cache: 'no-store', signal: controller.signal })
      .then(result => { if (current) setAsks(Array.isArray(result.asks) ? result.asks : []); })
      .catch(() => { if (current) setAsks([]); });
    return () => { current = false; controller.abort(); };
  }, [version]);
  if (!asks.length) return null;
  return (
    <section aria-label="Questions waiting for your answer" className="mb-3 rounded-lg border border-amber-400 bg-slate-900 p-3 text-xs text-slate-200">
      <strong className="text-amber-200">Waiting for your answer ({asks.length})</strong>
      <span className="ml-2 text-slate-300">Optional second looks at draft invoices. They can be confirmed without you.</span>
      <ul className="mt-2 divide-y divide-slate-700">
        {asks.map(ask => (
          <li key={ask.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
            <span className="font-mono font-bold text-slate-100">{ask.invoice_number}</span>
            <span className="font-mono text-slate-300">release {ask.release_number}</span>
            <span className="text-slate-300">{ask.asked_by_name} · {when(ask.asked_at)}</span>
            {ask.note && <span className="min-w-0 flex-1 truncate text-slate-100" title={ask.note}>{ask.note}</span>}
            <button type="button" disabled={busy} onClick={() => onOpen(ask.order_id)}
              className="ml-auto rounded bg-amber-300 px-3 py-1.5 text-xs font-bold text-slate-950 disabled:opacity-50">Open draft</button>
          </li>))}
      </ul>
    </section>
  );
}
