'use client';
// v55.83-SCO — Max, 8 Dec 2026: "We should probably add something in the invoice that says customers doing their trucking or customers
// doing their freight. So if we click on their two options, you'll know that it's automatically 0. If it's just doing the freight, then
// we know that only the trucking is going to be involved."
// Two tick boxes under the shipping terms on the invoice edit window. Each click is saved at once (for every release on the invoice),
// with the person's name and time on the audit trail. The printed invoice is not changed. Hidden until the SQL is run (ready: false).
import { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';

export default function CustomerDoesBox({ invoiceId, userId, toast, disabled }) {
  var [state, setState] = useState(null); // null = loading / hidden; { ready, trucking, freight }
  var [busy, setBusy] = useState(false);
  useEffect(function () {
    var live = true; setState(null);
    if (!invoiceId) { return undefined; }
    hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'get_customer_does', invoice_id: invoiceId, user_id: userId }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (live && j && j.ok) { setState({ ready: j.ready === true, trucking: j.customer_does_trucking === true, freight: j.customer_does_freight === true }); } })
      .catch(function () {});
    return function () { live = false; };
  }, [invoiceId, userId]);
  if (!invoiceId || !state || !state.ready) { return null; }
  function say(msg, kind) { if (!toast) { return; } if (typeof toast === 'function') { toast(msg, kind); } else if (typeof toast[kind] === 'function') { toast[kind](msg); } }
  function flip(part, value) {
    setBusy(true);
    hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set_customer_does', invoice_id: invoiceId, part: part, value: value, user_id: userId }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok) { setState(function (s) { var n = Object.assign({}, s); n[part] = value; return n; }); say(value ? 'Saved: the customer does their own ' + part + ' — our ' + part + ' cost is $0.' : 'Saved: we pay the ' + part + '.', 'success'); }
        else { say((j && j.error) || 'Not saved.', 'error'); }
      })
      .catch(function () { say('Not saved — check the connection.', 'error'); })
      .then(function () { setBusy(false); });
  }
  return <CustomerShippingOptions trucking={state.trucking} freight={state.freight} onChange={flip} disabled={disabled || busy} />;
}

// Saved invoices persist a click immediately. Preload drafts store these choices with the draft.
export function CustomerShippingOptions({ trucking = false, freight = false, onChange, disabled }) {
  var both = trucking && freight;
  return (
    <div className="mt-2 rounded p-2" style={{ border: '1px solid #334155' }}>
      <div className="text-[11px] font-bold text-slate-200 mb-1">Who arranges the shipping? <span className="font-normal text-slate-400">(for the profit report — the invoice the customer sees is not changed)</span></div>
      <div className="flex flex-wrap gap-4">
        {[['trucking', trucking], ['freight', freight]].map(function ([part, checked]) { return (
          <label key={part} className="flex items-center gap-1.5 text-xs text-slate-100 cursor-pointer">
            <input type="checkbox" checked={checked} disabled={disabled} onChange={function (e) { onChange(part, e.target.checked); }} />
            <span>Customer does their own {part}</span>
          </label>); })}
      </div>
      <div className="text-[11px] mt-1 text-slate-400">{both ? 'Both ticked: our trucking and freight are $0 (like EXW). Only a bill changes that.'
        : trucking ? 'Our trucking is $0. Only the freight is costed (bill, then the shipping box, then typed, then the NexTrade warehouse).'
        : freight ? 'Our freight is $0. Only the trucking is costed (bill, then the shipping box, then typed, then the NexTrade warehouse).'
        : 'Leave both empty when we pay the trucking and the freight. Applies to every release on this invoice. A bill still wins and is flagged if it disagrees.'}</div>
    </div>);
}
