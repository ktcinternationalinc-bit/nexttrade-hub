'use client';
// Profitability merge — REDO (5 Dec 2026). Max rejected ADJ (a frame around the two old screens: P&CF hidden behind a tab, old white
// panels, opening on By product). This is the screen the mock-up showed (artifact VUgJA8KsjJaQqfbmfzUo4a), for real:
//   · one header: From / To, Refresh, CSV, Full screen — shared by every tab
//   · headline cards: Goods sales, Order profit, Final P&L (Profitability & Cash Flow report), Avg sell / lb, All-in cost / lb,
//     Lines to fix (Profitability report)
//   · tabs: Company result (FIRST, open on load: the full Profitability & Cash Flow profitability view) · Cash · By product ·
//     By customer · By invoice · P&L by period · Containers & trucking · Set-up
//   · the black look on EVERY panel (.pm-black + src/app/profitability-black.css + the scoped module rules), status colours kept strong
// Numbers: unchanged. Both reports load exactly as on the two old screens (same routes, same rules); this screen only lays them out.
// The two old menu entries stay as they are.
import React, { useEffect, useRef, useState } from 'react';
import ProfitabilityTab from './ProfitabilityTab';
import ProfitabilityCashFlowTab from './ProfitabilityCashFlowTab';

export var MERGED_TABS = [
  { id: 'result', label: 'Company result', cash: 'profitability', more: [['Profit ladder', 'Company result, step by step'], ['Monthly comparison', 'Monthly comparison'], ['KTC vendor bills', 'Vendor bills'], ['Source drilldown', 'Every line behind the numbers'], ['Wire allocations', 'Funds sent to RTM / NextTrade'], ['Warnings', 'Unresolved items and warnings']] },
  { id: 'cash', label: 'Cash', cash: 'cash', more: [['Monthly comparison', 'Monthly comparison'], ['Source drilldown', 'Every bank line'], ['Wire allocations', 'RTM and wire reconciliation'], ['Bank split allocations', 'Bank split allocations'], ['Warnings', 'Unresolved items and warnings']] },
  { id: 'product', label: 'By product', subs: [['product', 'P&L by product (totals)'], ['months', 'Month by month (new)'], ['stock', 'In & out (stock)']] },
  { id: 'customer', label: 'By customer', subs: [['customer', 'P&L by customer'], ['customer_months', 'Month by month (new)']] },
  { id: 'invoice', label: 'By invoice', subs: [['invoice', 'By invoice']] },
  { id: 'period', label: 'P&L by period', subs: [['period', 'P&L by period']] },
  { id: 'ship', label: 'Containers & trucking', subs: [['containers', 'Containers'], ['estfinal', 'Estimate vs Final'], ['inbound', 'Inbound trucking (Kronos)']] },
  { id: 'setup', label: 'Set-up: names, units, supplier links', subs: [['setup', 'Set-up']] },
];

// Which tab a Profitability view belongs to (a fix button inside the report can jump to Set-up or Containers: the tab follows).
export function tabOfView(view) {
  var hit = MERGED_TABS.find(function (t) { return (t.subs || []).some(function (s) { return s[0] === view; }); });
  return hit ? hit.id : null;
}

function pad(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
// The default range: 1 Jun 2026 (the starting month the Profitability screen uses today) to today.
export function defaultRange(now) { var t = ymd(now || new Date()); return { from: '2026-06-01', to: t < '2026-06-01' ? '2026-06-30' : t }; }
// The quick ranges (the old Profitability & Cash Flow "Period" select: Month / Quarter / Year; Custom = the two dates).
export var PRESETS = [['month', 'This month'], ['quarter', 'This quarter'], ['year', 'This year'], ['since', 'Since 1 Jun 2026']];
export function presetRange(kind, now) {
  var d = now || new Date(); var y = d.getFullYear(); var m = d.getMonth(); var t = ymd(d);
  if (kind === 'month') { return { from: y + '-' + pad(m + 1) + '-01', to: t }; }
  if (kind === 'quarter') { return { from: y + '-' + pad(Math.floor(m / 3) * 3 + 1) + '-01', to: t }; }
  if (kind === 'year') { return { from: y + '-01-01', to: t }; }
  return defaultRange(d);
}
// Max 5 Dec: "June 1st is fine, as long as you have the ability to do historically, the way we do it: quarterly, monthly, custom dates."
// Any past month, quarter or year can be picked (back to 2018, where the KTC books start); custom = the From / To dates.
var MONTH_WORDS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function lastDay(y, m) { return new Date(y, m + 1, 0).getDate(); } // m is 0-based
export function pastPeriods(now, firstYear) {
  var d = now || new Date(); var y0 = firstYear || 2018; var y = d.getFullYear(); var m = d.getMonth();
  var months = [], quarters = [], years = [];
  for (var yy = y; yy >= y0; yy--) {
    years.push({ v: yy + '-01-01|' + (yy === y ? ymd(d) : yy + '-12-31'), l: String(yy) });
    for (var q = (yy === y ? Math.floor(m / 3) : 3); q >= 0; q--) { var em = q * 3 + 2; quarters.push({ v: yy + '-' + pad(q * 3 + 1) + '-01|' + (yy === y && q === Math.floor(m / 3) ? ymd(d) : yy + '-' + pad(em + 1) + '-' + pad(lastDay(yy, em))), l: 'Q' + (q + 1) + ' ' + yy }); }
    for (var mm = (yy === y ? m : 11); mm >= 0; mm--) { months.push({ v: yy + '-' + pad(mm + 1) + '-01|' + (yy === y && mm === m ? ymd(d) : yy + '-' + pad(mm + 1) + '-' + pad(lastDay(yy, mm))), l: MONTH_WORDS[mm] + ' ' + yy }); }
  }
  return { months: months, quarters: quarters, years: years };
}

function dollars(cents) { if (cents === null || cents === undefined || cents === '' || !isFinite(Number(cents))) { return null; } var v = Number(cents) / 100; return (v < 0 ? '−$' : '$') + Math.abs(Math.round(v)).toLocaleString('en-US'); }
function perLb(v) { return v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : '$' + Number(v).toFixed(2); }

// The six headline cards (mock-up). A value that cannot be stated honestly (hidden for this user, or not every cost known) shows "—"
// with the reason; nothing is estimated here.
export function headlineCards(cash, prof) {
  var t = cash && cash.report && cash.report.profitability && cash.report.profitability.totals;
  var d = prof && prof.data;
  var tt = d && d.totals;
  var canSee = !!(d && d.can_see_margin === true && d.revenue_hidden !== true);
  var cells = (d && d.cells) || [];
  var open = cells.filter(function (c) { return !c.complete; }).length;
  function money(key, sub) {
    if (!t) { return { v: '…', s: cash && cash.error ? 'not loaded: ' + cash.error : 'loading' }; }
    var v = dollars(t[key]);
    if (v !== null) { return { v: v, s: sub }; }
    var known = dollars(t['known_' + key]);
    return { v: '—', s: known !== null ? 'not every cost known · known part ' + known : 'hidden or not available' };
  }
  return [
    Object.assign({ l: 'Goods sales', key: 'goods_revenue_cents' }, money('goods_revenue_cents', 'KTC, in the range')),
    Object.assign({ l: 'Order profit', key: 'shipment_profit_cents' }, money('shipment_profit_cents', 'after product + shipment costs')),
    Object.assign({ l: 'Final P&L', key: 'operating_result_cents' }, money('operating_result_cents', 'after operating expenses')),
    { l: 'Avg sell / lb', v: !d ? '…' : (canSee && perLb(tt && tt.avg_goods_price_per_lb)) || '—', s: !d ? 'loading' : canSee ? 'after the CNF shipping we pay · all products in pounds' : 'hidden for you' },
    { l: 'All-in cost / lb', v: !d ? '…' : perLb(tt && tt.avg_all_cost_per_lb) || '—', s: !d ? 'loading' : 'goods + commission + inbound' },
    { l: 'Lines to fix', v: !d ? '…' : String(open), s: !d ? 'loading' : 'of ' + cells.length.toLocaleString('en-US') + ' sale lines', fix: true },
  ];
}

var K = { ink: '#ffffff', sub: '#a3a3a3', line: '#404040', line2: '#525252', gold: '#e8b931' };
function tabStyle(on) { return { background: on ? K.gold : '#000', color: on ? '#000' : '#d4d4d4', border: '1px solid ' + (on ? K.gold : K.line), borderRadius: 2, padding: '9px 13px', font: '700 13px Inter, system-ui, sans-serif', cursor: 'pointer', minHeight: 44 }; }
function subStyle(on) { return { background: '#000', color: on ? K.ink : K.sub, border: 0, borderBottom: '2px solid ' + (on ? K.gold : 'transparent'), padding: '8px 4px', font: '700 13px Inter, system-ui, sans-serif', cursor: 'pointer', minHeight: 40 }; }
var btn = { background: '#000', color: '#fff', border: '1px solid ' + K.line2, borderRadius: 2, padding: '8px 12px', font: '700 13px Inter, system-ui, sans-serif', minHeight: 40, cursor: 'pointer' };
var lab = { fontSize: 11, letterSpacing: '.08em', textTransform: 'uppercase', color: K.sub, fontWeight: 700 };
var dateInp = { background: '#000', color: '#fff', border: '1px solid ' + K.line2, borderRadius: 2, padding: '7px 9px', font: '600 13px Inter, system-ui, sans-serif', minHeight: 40, colorScheme: 'dark' };

export default function ProfitabilityMergedTab(props) {
  var [tab, setTab] = useState(props.costGroupTarget ? 'setup' : 'result');
  var [subs, setSubs] = useState({ product: 'product', customer: 'customer', invoice: 'invoice', period: 'period', ship: 'containers', setup: 'setup' });
  var [lastReport, setLastReport] = useState(props.costGroupTarget ? 'setup' : 'product'); // the Profitability view kept mounted under Company result / Cash
  var [range, setRange] = useState(function () { var r = defaultRange(); return props.costGroupTarget && props.costGroupTarget.from ? { from: props.costGroupTarget.from, to: props.costGroupTarget.to || r.to } : r; });
  var [shared, setShared] = useState(function () { return { from: range.from, to: range.to, seq: 1 }; }); // seq 1: load these dates on open
  var [refreshSignal, setRefreshSignal] = useState(1); // 1 = load Company result on open (the old screen waited for a click)
  var [exportSignal, setExportSignal] = useState(0);
  var [cashState, setCashState] = useState(null);
  var [profState, setProfState] = useState(null);
  var [full, setFull] = useState(false);
  var [leave1003, setLeave1003] = useState(false);
  var past = pastPeriods();
  var profBox = useRef(null); var cashBox = useRef(null);
  var cur = MERGED_TABS.find(function (t) { return t.id === tab; }) || MERGED_TABS[0];
  var isCashTab = !!cur.cash;
  var profView = subs[isCashTab ? lastReport : cur.id];
  var rangeOk = /^\d{4}-\d{2}-\d{2}$/.test(range.from) && /^\d{4}-\d{2}-\d{2}$/.test(range.to) && range.from <= range.to;
  useEffect(function () { if (!full) { return undefined; } function esc(e) { if (e.key === 'Escape') { setFull(false); } } window.addEventListener('keydown', esc); return function () { window.removeEventListener('keydown', esc); }; }, [full]);
  function go(id) { setTab(id); var t = MERGED_TABS.find(function (x) { return x.id === id; }); if (t && !t.cash) { setLastReport(id); } }
  function setSub(view) { setSubs(Object.assign({}, subs, { [cur.id]: view })); }
  function heard(view) { var t = tabOfView(view); if (!t) { return; } setTab(t); setLastReport(t); setSubs(function (prev) { return Object.assign({}, prev, { [t]: view }); }); }
  // ONE Refresh: both reports reload for the dates in the header.
  function refreshAll(r) { var x = r || range; var good = /^\d{4}-\d{2}-\d{2}$/.test(x.from) && /^\d{4}-\d{2}-\d{2}$/.test(x.to) && x.from <= x.to; if (!good) { return; } setShared({ from: x.from, to: x.to, seq: shared.seq + 1 }); setRefreshSignal(function (n) { return n + 1; }); }
  function preset(kind) { var r = presetRange(kind); setRange(r); refreshAll(r); } // a quick range loads at once
  function pickPast(v) { if (!v) { return; } var p = v.split('|'); var r = { from: p[0], to: p[1] }; setRange(r); refreshAll(r); }
  // "Leave out 1003 orders" (mock-up header switch): the Profitability & Cash Flow report option exclude_1003 — Company result, Cash
  // stays the bank's money, and the headline cards that come from Company result. A change reloads at once.
  function toggle1003(on) { setLeave1003(on); setRefreshSignal(function (n) { return n + 1; }); }
  // ONE CSV: Company result / Cash export the Profitability & Cash Flow CSV (that screen's own export); the other tabs press the CSV
  // button of the table on show (each table already has its own, with its own columns).
  function csv() {
    if (isCashTab) { setExportSignal(function (n) { return n + 1; }); return; }
    var b = profBox.current && Array.prototype.find.call(profBox.current.querySelectorAll('button'), function (x) { return /CSV/.test(x.textContent || '') && x.offsetParent !== null; });
    if (b) { b.click(); }
  }
  function jump(label) { var box = cashBox.current; var el = box && box.querySelector('[aria-label="' + label + '"]'); if (el) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }
  var cards = headlineCards(cashState, profState);
  var csvAvailable = isCashTab ? !!(cashState && cashState.report) : true;
  var root = { background: '#000', color: K.ink, fontFamily: 'Inter, system-ui, sans-serif', padding: '22px 20px 32px', display: 'flex', flexDirection: 'column', gap: 16, borderRadius: 2 };
  if (full) { Object.assign(root, { position: 'fixed', inset: 0, zIndex: 250, overflow: 'auto' }); }
  return <div data-testid="profitability-merged" className="pm-black" style={root}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, justifyContent: 'space-between', alignItems: 'flex-end', borderBottom: '1px solid ' + K.line2, paddingBottom: 14 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 260 }}>
        <div style={lab}>Reports › One screen replaces two · try-out (super admin)</div>
        <h1 style={{ margin: 0, fontSize: 40, lineHeight: 1.05, letterSpacing: '-.02em', fontWeight: 800, color: K.ink }}>Profitability</h1>
        <div style={{ fontSize: 14, color: K.sub, maxWidth: 640 }}>Every view from both old screens, one set of numbers. Click any underlined number to see exactly where it comes from.</div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span style={lab}>From</span><input type="date" aria-label="From" value={range.from} onChange={function (e) { setRange(Object.assign({}, range, { from: e.target.value })); }} style={dateInp} /></label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span style={lab}>To</span><input type="date" aria-label="To" value={range.to} onChange={function (e) { setRange(Object.assign({}, range, { to: e.target.value })); }} style={dateInp} /></label>
        <button type="button" onClick={function () { refreshAll(); }} disabled={!rangeOk} style={Object.assign({}, btn, { background: K.gold, color: '#000', borderColor: K.gold, opacity: rangeOk ? 1 : 0.5 })}>Refresh</button>
        <button type="button" onClick={csv} disabled={!csvAvailable} title="Download this tab as a CSV file" style={Object.assign({}, btn, { opacity: csvAvailable ? 1 : 0.5 })}>⬇ CSV</button>
        <button type="button" onClick={function () { setFull(!full); }} aria-pressed={full} style={btn}>{full ? '✕ Exit full screen' : '⤢ Full screen'}</button>
      </div>
    </div>
    <div data-testid="pm-presets" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: -6 }}>
      <span style={lab}>Dates</span>
      {PRESETS.map(function (p) { var r = presetRange(p[0]); var on = r.from === shared.from && r.to === shared.to; return <button key={p[0]} type="button" aria-pressed={on} onClick={function () { preset(p[0]); }} style={Object.assign({}, btn, { minHeight: 34, padding: '5px 10px', fontSize: 12, borderColor: on ? K.gold : K.line2, color: on ? K.gold : '#fff' })}>{p[1]}</button>; })}
      {[['Month…', past.months, 'Pick a past month'], ['Quarter…', past.quarters, 'Pick a past quarter'], ['Year…', past.years, 'Pick a past year']].map(function (g) {
        var cur = shared.from + '|' + shared.to;
        return <select key={g[0]} aria-label={g[2]} value={g[1].some(function (o) { return o.v === cur; }) ? cur : ''} onChange={function (e) { pickPast(e.target.value); }} style={Object.assign({}, dateInp, { minHeight: 34, padding: '5px 8px', fontSize: 12 })}>
          <option value="">{g[0]}</option>
          {g[1].map(function (o) { return <option key={o.v} value={o.v}>{o.l}</option>; })}
        </select>;
      })}
      <span style={{ fontSize: 12, color: K.sub }}>or set From / To (custom) and press Refresh · showing {shared.from} → {shared.to}</span>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, marginLeft: 'auto', fontSize: 13, fontWeight: 700, color: leave1003 ? K.gold : '#fff', cursor: 'pointer' }} title="Leaves out sales, costs and expenses tied to releases that start with 1003 (Company result and the headline cards from it). Cash stays the bank's money. Shared or unlinked amounts stay in.">
        <input type="checkbox" checked={leave1003} onChange={function (e) { toggle1003(e.target.checked); }} />Leave out 1003 orders
      </label>
    </div>
    {leave1003 && <div role="status" style={{ fontSize: 12, color: '#fde68a', marginTop: -8 }}>1003 orders left out of Company result and the Goods sales / Order profit / Final P&amp;L cards. By product, customer, invoice and period still show every release (use Releases in P&amp;L by period).</div>}
    {!rangeOk && <div role="alert" style={{ color: '#fca5a5', fontSize: 13 }}>Enter a From date on or before the To date, then press Refresh.</div>}
    {rangeOk && (range.from !== shared.from || range.to !== shared.to) && <div role="status" style={{ color: '#fde68a', fontSize: 13 }}>New dates chosen: press Refresh to load them.</div>}
    <div data-testid="pm-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', border: '1px solid ' + K.line }}>
      {cards.map(function (k, i) {
        var warn = k.fix && k.v !== '0' && k.v !== '…';
        return <div key={k.l} style={{ padding: '14px 16px', borderLeft: i ? '1px solid ' + K.line : 0, minWidth: 0, background: warn ? '#2a1d00' : '#000' }}>
          <div style={lab}>{k.l}</div>
          {k.fix && k.v !== '…' ? <button type="button" onClick={function () { go('period'); }} title="Open P&L by period: click a period, then Lines to fix (each line has its fix button)" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', font: '800 28px Inter, system-ui, sans-serif', color: k.v === '0' ? '#4ade80' : '#fbbf24', textDecoration: 'underline dotted #737373', textUnderlineOffset: 4 }}>{k.v}</button>
            : <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-.01em', fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>{k.v}</div>}
          <div style={{ fontSize: 12, color: K.sub, marginTop: 2 }}>{k.s}</div>
        </div>;
      })}
    </div>
    <div role="tablist" aria-label="Profitability views" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {MERGED_TABS.map(function (t) { return <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={function () { go(t.id); }} style={tabStyle(t.id === tab)}>{t.label}</button>; })}
    </div>
    {!isCashTab && cur.subs.length > 1 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, borderBottom: '1px solid ' + K.line }}>
      {cur.subs.map(function (s) { return <button key={s[0]} type="button" aria-pressed={subs[cur.id] === s[0]} onClick={function () { setSub(s[0]); }} style={subStyle(subs[cur.id] === s[0])}>{s[1]}</button>; })}
    </div>}
    {isCashTab && <div data-testid="pm-on-this-tab" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', alignItems: 'center', fontSize: 13, color: K.sub, borderBottom: '1px solid ' + K.line, paddingBottom: 10 }}>
      <span style={lab}>On this tab</span>
      {cur.more.map(function (m) { return <button key={m[0]} type="button" onClick={function () { jump(m[0]); }} style={{ background: 'none', border: 0, padding: 0, color: '#fff', font: 'inherit', cursor: 'pointer', textDecoration: 'underline dotted #737373', textUnderlineOffset: 3 }}>{m[1]}</button>; })}
      {tab === 'cash' && <span>· Show rows by: Type of cost (was Category) · Release / container (was Shipment) · Customer or vendor (was Counterparty)</span>}
    </div>}
    {cur.id === 'ship' && <div style={{ fontSize: 13, color: K.sub }}>One trucking bill per release: trucking and freight use the actual bill for each release first, then an estimate. Houston (1002-) adds the $200 bond unless all paper/foil. Inbound stays at $0.02/lb. Order cost cards, with every bill against its estimate, open from Company result → Shipment costs.</div>}
    <div ref={cashBox} data-testid="pm-cash-box" style={{ display: isCashTab ? 'block' : 'none' }}>
      <ProfitabilityCashFlowTab {...props} active={props.active !== false && isCashTab} view={isCashTab ? cur.cash : 'profitability'} hideViewTabs={true} plainGroupNames={true}
        sharedDates={shared} refreshSignal={refreshSignal} exportSignal={exportSignal} hideTitle={true} hideDateControls={true} onReport={setCashState} exclude1003={leave1003} />
    </div>
    <div ref={profBox} data-testid="pm-prof-box" style={{ display: isCashTab ? 'none' : 'block' }}>
      <ProfitabilityTab {...props} view={profView} onViewChange={heard} hideViewSwitcher={true} hideOwnBar={true} sharedDates={shared} onData={setProfState} portalClass="pm-black" />
    </div>
    <div style={{ fontSize: 12, color: K.sub, borderTop: '1px solid ' + K.line, paddingTop: 10 }}>Numbers are the same as on the two old screens (same reports, same rules). The old Profitability and Profitability &amp; Cash Flow entries stay in the menu until you turn them off.</div>
  </div>;
}
