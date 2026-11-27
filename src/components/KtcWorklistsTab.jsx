'use client';
// v55.83-AAI (Max, 27 Nov: "we want to have one place categorized … let's start moving this stuff over") — 🧹 Wave clean-up: three KTC
// worklists from the Wave comparison. Every fix uses the EXISTING actions: Bank Review (link a payment), expense-rules "verify" (confirm the
// Hub category), bank-write "classify" (change / pick a category). Nothing new is decided here; the Hub is the one place of truth.
import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { hubFetch } from '../lib/hub-fetch';

var LISTS = [
  ['unlinked_payment', '💵 Payments not linked to an invoice'],
  ['category_diff', '🔀 Hub vs Wave category'],
  ['uncategorized_in', '❓ Money in, no category'],
];
var usd = function (n) { return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n || 0)); };

export default function KtcWorklistsTab(props) {
  var initial = (props.deepLink && props.deepLink.list && LISTS.some(function (l) { return l[0] === props.deepLink.list; })) ? props.deepLink.list : 'unlinked_payment';
  var [list, setList] = useState(initial);
  var [data, setData] = useState(null);
  var [error, setError] = useState('');
  var [busy, setBusy] = useState(false);
  var [cats, setCats] = useState([]);
  var [showDone, setShowDone] = useState(false);
  var userProfile = props.userProfile;

  var load = useCallback(function () {
    setBusy(true); setError('');
    return hubFetch('/api/accounting/ktc-worklists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ list: list, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The worklist could not be read.' }; }); })
      .then(function (j) { if (j && j.ok) { setData(j); } else { setData(null); setError((j && j.error) || 'The worklist could not be read.'); } })
      .catch(function () { setData(null); setError('The worklist could not be read — check your connection and press Refresh.'); })
      .finally(function () { setBusy(false); });
  }, [list, userProfile]);
  useEffect(function () { load(); }, [load]);
  useEffect(function () {
    supabase.from('expense_categories').select('key, label, active, sort').eq('active', true).order('sort').then(function (r) { setCats((r && r.data) || []); });
  }, []);

  function verify(t) {
    setBusy(true);
    hubFetch('/api/accounting/expense-rules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'verify', payload: { bank_transaction_id: t.bank_transaction_id, verified: true }, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); }).then(function (j) { if (!(j && j.ok)) { setError((j && j.error) || 'Could not confirm.'); } return load(); })
      .catch(function () { setError('Not confirmed — the answer did not arrive. Press Refresh to see the current state.'); setBusy(false); });
  }
  function classify(t, key) {
    if (!key) { return; }
    setBusy(true);
    hubFetch('/api/accounting/bank-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'classify', bank_transaction_id: t.bank_transaction_id, patch: { classification: key, category_source: 'classification' }, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (!(j && (j.ok || j.success))) { setError((j && j.error) || 'Could not categorize.'); return load(); }
        // a category difference is settled when the Hub category is confirmed: a changed category is confirmed with the same click
        if (t.type === 'category_diff') { return verify(t); }
        return load();
      })
      .catch(function () { setError('Not saved — the answer did not arrive. Press Refresh to see the current state.'); setBusy(false); });
  }
  function openReview(t) { if (props.onOpenBankReview && t.bank_transaction_id) { props.onOpenBankReview(t.bank_transaction_id, list); } }
  function catLabel(k) { var c = cats.find(function (x) { return x.key === k; }); return c ? c.label : (k || '—'); }

  var items = (data && data.items) || [];
  var shown = showDone ? items : items.filter(function (i) { return i.status === 'open'; });
  var box = 'rounded-xl border border-slate-200 bg-white p-4';
  return (
    <div className="space-y-3">
      <div className={box}>
        <h2 className="text-lg font-bold">🧹 Wave clean-up — make the Hub the one place of truth</h2>
        <p className="text-sm text-slate-600 mt-1">Three lists from the comparison of the Hub with Wave (27 Nov 2026). Fix each line with the usual buttons; the line leaves the list when it is done. Nothing is sent to Wave.</p>
        <div className="flex flex-wrap gap-2 mt-3">
          {LISTS.map(function (l) { return <button key={l[0]} onClick={function () { setList(l[0]); }} className={'rounded border px-3 py-1.5 text-sm ' + (list === l[0] ? 'border-sky-500 bg-sky-50 font-bold' : 'border-slate-300')}>{l[1]}</button>; })}
          <button onClick={load} disabled={busy} className="rounded border border-slate-300 px-3 py-1.5 text-sm">↻ Refresh</button>
          <label className="text-xs flex items-center gap-1 ml-2"><input type="checkbox" checked={showDone} onChange={function (e) { setShowDone(e.target.checked); }} /> show done lines too</label>
        </div>
        {data && <p className="text-sm mt-2"><strong>{data.counts.open}</strong> open ({usd(data.counts.open_amount)}) · {data.counts.done} done{data.floor ? ' · from ' + data.floor + ' (your history window)' : ''}</p>}
      </div>
      {error && <div role="alert" className="rounded border border-rose-400 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
      {busy && !data && <p className="text-sm text-slate-500">Loading…</p>}
      {data && !shown.length && <div className={box + ' text-sm text-emerald-700'}>{items.length ? 'Every line in this list is done. ✓' : 'No lines in this list for you.'}</div>}
      {shown.map(function (t) {
        return (
          <div key={t.key} className={box + (t.status === 'done' ? ' opacity-60' : '')}>
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <p className="font-semibold">{t.date} · {usd(t.amount)}{t.direction ? (t.direction === 'in' ? ' in' : ' out') : ''} {t.status === 'done' && <span className="ml-2 text-emerald-700">✓ done</span>}</p>
                <p className="text-sm text-slate-600">{t.name || '(no bank line in the Hub)'}{t.customer ? ' · customer ' + t.customer : ''}</p>
                <p className="text-xs text-slate-500 mt-1">{t.todo}</p>
                {t.note && <p className="text-xs text-amber-700 mt-1">{t.note}</p>}
              </div>
              <div className="flex flex-col items-end gap-2 text-sm">
                {t.type === 'unlinked_payment' && <>
                  {t.suggested && t.suggested.length > 0 && <p className="text-xs">Suggested: {t.suggested.map(function (v) { return v.invoice_number + ' (open ' + usd(v.balance_due) + ')'; }).join(', ')}</p>}
                  {t.bank_transaction_id && <button onClick={function () { openReview(t); }} className="rounded border border-sky-500 px-3 py-1">Link in Bank Review ▸</button>}
                </>}
                {t.type === 'category_diff' && <>
                  <p className="text-xs">Hub: <strong>{catLabel(t.hub_category)}</strong> · Wave: {t.wave_account || '—'}{t.wave_category ? ' (' + catLabel(t.wave_category) + ')' : ''}</p>
                  <div className="flex gap-2">
                    {t.status !== 'done' && t.hub_category && <button disabled={busy} onClick={function () { verify(t); }} className="rounded border border-emerald-600 px-3 py-1">✓ Keep the Hub's category</button>}
                    <select disabled={busy} value="" onChange={function (e) { classify(t, e.target.value); }} className="rounded border border-slate-300 px-2 py-1"><option value="">Change to…</option>{cats.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}</select>
                  </div>
                </>}
                {t.type === 'uncategorized_in' && <div className="flex gap-2">
                  <select disabled={busy} value="" onChange={function (e) { classify(t, e.target.value); }} className="rounded border border-slate-300 px-2 py-1"><option value="">Pick a category…</option>{cats.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}</select>
                  <button onClick={function () { openReview(t); }} className="rounded border border-sky-500 px-3 py-1">Open in Bank Review ▸</button>
                </div>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
