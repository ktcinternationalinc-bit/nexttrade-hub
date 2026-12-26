'use client';
// v55.83-CH — shared Wave business toggle for list screens (Invoices, Customers).
// Shows a dropdown of registered businesses + a prod/test badge. Picking one sets
// the shared active business (localStorage) so every scoped screen follows it.
// If no business is registered yet, it renders nothing and the lists show all —
// the wall simply isn't turned on, so there's nothing to toggle.
import { useState, useEffect } from 'react';
import { fetchAllRows } from '../lib/fetch-all-rows';
import { getActiveWaveBusiness, setActiveWaveBusiness, canWriteToWaveBusiness, isPlaceholderWaveBusiness } from '../lib/wave-business';

export default function WaveBusinessFilter(props) {
  var [registry, setRegistry] = useState([]);
  var [val, setVal] = useState(getActiveWaveBusiness() || '');
  useEffect(function () {
    fetchAllRows('wave_business_registry', '*').then(function (r) {
      var reg = (r && r.data) || [];
      setRegistry(reg);
      if (props.onChange) { props.onChange(getActiveWaveBusiness() || '', reg); }
    }).catch(function () { if (props.onChange) { props.onChange(getActiveWaveBusiness() || '', []); } });
  }, []);
  function pick(v) {
    setVal(v);
    setActiveWaveBusiness(v);
    if (props.onChange) { props.onChange(v, registry); }
  }
  if (!registry || registry.length === 0) { return null; }
  var sel = null;
  registry.forEach(function (b) { if (b.wave_business_id === val) { sel = b; } });
  return (
    <div className="flex items-center gap-2 flex-wrap bg-slate-900/60 border border-slate-700 rounded-lg px-3 py-2">
      <span className="text-[11px] font-bold text-slate-200">Wave business:</span>
      <select value={val} onChange={function (e) { pick(e.target.value); }}
        className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-xs min-w-[220px]">
        <option value="">All businesses (no filter)</option>
        {registry.map(function (b) {
          return <option key={b.wave_business_id} value={b.wave_business_id}>{(b.label || b.wave_business_id) + (b.is_production === false ? ' (Test)' : ' (Real)')}</option>;
        })}
      </select>
      {sel
        ? (function () {
            // v55.83-KN — the badge must reflect the ACTUAL write state (matches SiloBanner). Before, it
            // hardcoded "Real — read-only" for any production business even when production writes were
            // enabled — contradicting the page banner and confusing the user.
            var isTest = sel.is_production === false;
            var canWrite = canWriteToWaveBusiness(sel);
            // v55.83-KT — a placeholder silo isn't connected to Wave at all; show THAT, not a write state
            // (showing "writes enabled" next to a fully-blocked page was the core contradiction).
            var notConnected = isPlaceholderWaveBusiness(sel.wave_business_id);
            var cls = notConnected ? 'bg-rose-200 text-rose-950' : (isTest ? 'bg-amber-100 text-amber-950' : (canWrite ? 'bg-rose-100 text-rose-950' : 'bg-emerald-100 text-emerald-950'));
            // v55.83-KO (audit) — writes_enabled is WRITE PERMISSION, not full push READINESS (push also
            // needs allow_payment_push + a deposit account). Say "writes enabled", never "push ON".
            var label = notConnected ? '⚠ Not connected to Wave' : (isTest ? '🧪 Test' : (canWrite ? '🔓 Real — writes enabled' : '🔒 Real — read-only'));
            return <span className={'px-2 py-0.5 rounded text-[10px] font-bold ' + cls}>{label}</span>;
          })()
        : <span className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#000000', color: '#ffffff', border: '1px solid #c9d2dc' }}>Showing all businesses</span>}
    </div>
  );
}
