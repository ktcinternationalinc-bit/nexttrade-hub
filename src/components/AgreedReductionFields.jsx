'use client';
// "Vendor agreed to a lower amount" — inside validation (Max, 7 Dec 2026). The person validating types the agreed amount, why, and
// who at the vendor agreed; pressing ✓ validate signs it off (one person). The Hub keeps the original invoiced amount.
import React from 'react';
import { toCents, REASON_MIN, CONTACT_MIN } from '../lib/bill-agreed-reduction';

// what is still missing in this box (empty when nothing was typed — lowering is optional)
export function agreedMissing(v, total) {
  var x = v || {}; var out = [];
  if (!String(x.amount || '').trim()) { return out; }
  var c = toCents(x.amount), t = toCents(Number(total || 0).toFixed(2));
  if (c == null || c <= 0) { out.push('type the agreed amount in dollars and cents'); }
  else if (t != null && c >= t) { out.push('the agreed amount must be lower than the bill'); }
  if (String(x.reason || '').trim().length < REASON_MIN) { out.push('say why the vendor lowered it (10+ characters)'); }
  if (String(x.contact || '').trim().length < CONTACT_MIN) { out.push('say who at the vendor agreed, and how'); }
  return out;
}

export default function AgreedReductionFields(props) {
  var v = props.value || {}; var set = props.onChange;
  var total = Number(props.total || 0);
  var c = toCents(v.amount); var cut = c != null && c > 0 && c < Math.round(total * 100) ? (Math.round(total * 100) - c) / 100 : 0;
  function upd(k, val) { var n = Object.assign({}, v); n[k] = val; set(n); }
  var input = 'w-full mt-0.5 px-1.5 py-1 rounded text-[11px] border';
  if (!v.open) {
    return <button type="button" onClick={function () { upd('open', true); }} className="mt-1 px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#f0fdfa', color: '#115e59', border: '1px solid #5eead4' }}>💲 Vendor agreed to a lower amount?</button>;
  }
  return <div className="mt-1 rounded px-2 py-1.5 text-[11px]" style={{ background: '#f0fdfa', border: '1px solid #5eead4', color: '#134e4a', maxWidth: 640 }}>
    <div className="flex items-center gap-2"><b>💲 Vendor agreed to a lower amount</b><span className="grow" />
      <button type="button" onClick={function () { set({ open: false, amount: '', reason: '', contact: '' }); }} className="underline">don’t lower it</button></div>
    <p className="mt-0.5">Only when the vendor agreed without sending a new invoice. Invoiced: <b>${total.toFixed(2)}</b>. Your ✓ validation signs it off; the Hub keeps the invoiced amount on file and uses the agreed amount everywhere (balance, wires, Profitability). It only goes down — a higher amount needs a new invoice. Attach the vendor’s email as the validation attachment if you have it.</p>
    <label className="block mt-1">Agreed amount ($)<input inputMode="decimal" value={v.amount || ''} onChange={function (e) { upd('amount', e.target.value); }} placeholder="e.g. 1200.00" className={input} style={{ maxWidth: 160 }} /></label>
    {cut > 0 && <div className="mt-0.5 font-bold">Lowered by ${cut.toFixed(2)} → the bill becomes ${(c / 100).toFixed(2)}</div>}
    <label className="block mt-1">Why did the vendor lower it?<input value={v.reason || ''} onChange={function (e) { upd('reason', e.target.value); }} placeholder="e.g. Argued the demurrage; they agreed to drop it" className={input} /></label>
    <label className="block mt-1">Who at the vendor agreed, and how?<input value={v.contact || ''} onChange={function (e) { upd('contact', e.target.value); }} placeholder="e.g. Ali at the vendor, by email 7 Dec" className={input} /></label>
  </div>;
}
