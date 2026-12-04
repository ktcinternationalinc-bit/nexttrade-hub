'use client';
// Profitability merge, step 1 (4 Dec 2026). Max: "create this as a separate link so we can try it, then we can turn the others off,
// and create it in this new skin". ONE screen with the tabs of both old screens:
//   By product · By customer · By invoice · P&L by period · Containers & trucking · Company result · Cash · Set-up
// Each tab shows the SAME parts the two old screens show today (nothing is recalculated here; the two reports load as before):
//   Profitability (product · customer · invoice)  -> By product, By customer, By invoice, P&L by period, Containers & trucking, Set-up
//   Profitability & Cash Flow                     -> Company result (its Profitability view), Cash (its Cash Movement view)
// New here: Month by month (average price and cost per unit, per month) under By product and By customer, and plain names for the
// row grouping ("Show rows by"). The old two menu entries stay as they are until Max turns them off.
// The look: the frame, the tabs and Month by month are drawn in the approved black look here. The panels inside each tab keep
// today's look for now (the hub-look.css mark is NOT set: its rules lighten coloured text, which on today's white panels would be
// hard to read); they are restyled tab by tab in the next steps.
import React, { useState } from 'react';
import ProfitabilityTab from './ProfitabilityTab';
import ProfitabilityCashFlowTab from './ProfitabilityCashFlowTab';

export var MERGED_TABS = [
  { id: 'product', label: 'By product', subs: [['product', 'P&L by product'], ['months', 'Month by month']] },
  { id: 'customer', label: 'By customer', subs: [['customer', 'P&L by customer'], ['customer_months', 'Month by month']] },
  { id: 'invoice', label: 'By invoice', subs: [['invoice', 'By invoice']] },
  { id: 'period', label: 'P&L by period', subs: [['period', 'P&L by period']] },
  { id: 'ship', label: 'Containers & trucking', subs: [['containers', 'Containers (actual bills)'], ['estfinal', 'Estimate vs Final'], ['inbound', 'Inbound trucking (Kronos)']] },
  { id: 'result', label: 'Company result', cash: 'profitability' },
  { id: 'cash', label: 'Cash', cash: 'cash' },
  { id: 'setup', label: 'Set-up: names, units, supplier links', subs: [['setup', 'Set-up']] },
];

// Which tab a Profitability view belongs to (a fix button inside the report can jump to Set-up or Containers: the tab follows).
export function tabOfView(view) {
  var hit = MERGED_TABS.find(function (t) { return (t.subs || []).some(function (s) { return s[0] === view; }); });
  return hit ? hit.id : null;
}

var K = { ink: '#ffffff', sub: '#a3a3a3', line: '#303a46', line2: '#4a5868', gold: '#f5b800', goldInk: '#1a1203' };
function tabStyle(on) { return { background: on ? K.gold : '#000', color: on ? K.goldInk : '#d4d4d4', border: '1px solid ' + (on ? K.gold : K.line2), borderRadius: 2, padding: '9px 13px', font: '700 13px Inter, system-ui, sans-serif', cursor: 'pointer', minHeight: 44 }; }
function subStyle(on) { return { background: 'none', color: on ? K.ink : K.sub, border: 0, borderBottom: '2px solid ' + (on ? K.gold : 'transparent'), padding: '8px 4px', font: '700 13px Inter, system-ui, sans-serif', cursor: 'pointer', minHeight: 40 }; }

export default function ProfitabilityMergedTab(props) {
  var [tab, setTab] = useState(props.costGroupTarget ? 'setup' : 'product');
  var [subs, setSubs] = useState({ product: 'product', customer: 'customer', invoice: 'invoice', period: 'period', ship: 'containers', setup: 'setup' });
  var [cashSeen, setCashSeen] = useState(false);
  var [lastReport, setLastReport] = useState(props.costGroupTarget ? 'setup' : 'product'); // the report tab shown before Company result / Cash
  var cur = MERGED_TABS.find(function (t) { return t.id === tab; }) || MERGED_TABS[0];
  var isCashTab = !!cur.cash;
  var profView = subs[isCashTab ? lastReport : cur.id];
  function go(id) { setTab(id); var t = MERGED_TABS.find(function (x) { return x.id === id; }); if (t && t.cash) { setCashSeen(true); } else { setLastReport(id); } }
  function setSub(view) { setSubs(Object.assign({}, subs, { [cur.id]: view })); }
  function heard(view) { var t = tabOfView(view); if (!t) { return; } setTab(t); setLastReport(t); setSubs(function (prev) { return Object.assign({}, prev, { [t]: view }); }); }
  return <div data-testid="profitability-merged" style={{ background: '#000', color: K.ink, fontFamily: 'Inter, system-ui, sans-serif', padding: '18px 16px 28px', display: 'flex', flexDirection: 'column', gap: 14, borderRadius: 2 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'flex-end', borderBottom: '1px solid ' + K.line2, paddingBottom: 12 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 11, letterSpacing: '.12em', textTransform: 'uppercase', color: K.sub, fontWeight: 700 }}>Reports · new · try-out (super admin)</div>
        <h1 style={{ margin: 0, fontSize: 36, lineHeight: 1.05, letterSpacing: '-.02em', fontWeight: 800, color: K.ink }}>Profitability</h1>
        <div style={{ fontSize: 14, color: K.sub }}>Both profitability screens in one place. The old two stay in the menu until you turn them off.</div>
      </div>
    </div>
    <div role="tablist" aria-label="Profitability views" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {MERGED_TABS.map(function (t) { return <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={function () { go(t.id); }} style={tabStyle(t.id === tab)}>{t.label}</button>; })}
    </div>
    {!isCashTab && cur.subs.length > 1 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, borderBottom: '1px solid ' + K.line }}>
      {cur.subs.map(function (s) { return <button key={s[0]} type="button" aria-pressed={subs[cur.id] === s[0]} onClick={function () { setSub(s[0]); }} style={subStyle(subs[cur.id] === s[0])}>{s[1]}</button>; })}
    </div>}
    {cur.id === 'ship' && <div style={{ fontSize: 13, color: K.sub }}>Trucking and freight use the actual bill for each release first (one trucking bill per release), then an estimate. Houston adds the $200 bond unless all paper/foil. Inbound stays at $0.02/lb. Order cost cards with every bill are under Company result.</div>}
    <div style={{ display: isCashTab ? 'none' : 'block' }}>
      <ProfitabilityTab {...props} view={profView} onViewChange={heard} hideViewSwitcher={true} />
    </div>
    {cashSeen && <div style={{ display: isCashTab ? 'block' : 'none' }}>
      <ProfitabilityCashFlowTab {...props} active={props.active !== false && isCashTab} view={isCashTab ? cur.cash : undefined} hideViewTabs={true} plainGroupNames={true} />
    </div>}
  </div>;
}
