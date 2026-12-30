'use client';
// USA overview (plan merge #5; Max 30 Dec 2026: "put it on for me only ... the dashboard"). SUPER ADMIN TRY-OUT, behind the
// old / new switch (NewScreenSwitch). The Accounting dashboard and Books on ONE page, in six sections, USA only.
//
// LAYOUT ONLY. Both old screens are shown here exactly once each, with their own code: every figure, every list behind a
// figure and every button (View, Ignore, reminders, categorize, apply a rule, open matching, forecast ...) is theirs.
// This file only (1) puts their blocks in a new order under six headings, (2) hides their two period bars and gives ONE
// period to both (props.period), (3) labels the pairs that sound alike but count differently (plan decision D1:
// "label both"), and (4) opens the list behind a figure in a side drawer instead of far down the page.
// Nothing here works out a number. Egypt is not on this page: USA and Egypt are two separate portals (Max 30 Dec 2026),
// and this one is the USA's. Nothing about Wave is on this page either: the Hub is the only source now.
import React, { useState } from 'react';
import AccountingDashboard from './AccountingDashboard';
import BooksHomeTab from './BooksHomeTab';

var GOLD = '#f5b800'; var INK2 = '#c9d2dc'; var INK3 = '#8b97a6'; var LINE = '#303a46'; var PANEL2 = '#14181d';
var HEAD_FONT = '"Space Grotesk", Inter, system-ui, sans-serif';

function iso(d) { return d.toISOString().substring(0, 10); }
function agoDays(n) { var d = new Date(); d.setDate(d.getDate() - n); return iso(d); }

// [words, from, to] — the periods of both old screens, in one row
export function overviewPresets(today) {
  var t = today || iso(new Date());
  return [
    ['Jun 1 →', '2026-06-01', ''],
    ['This month', t.substring(0, 8) + '01', ''],
    ['Last 7 days', agoDays(7), ''],
    ['Last 30 days', agoDays(30), ''],
    ['Nov 1 →', '2026-11-01', ''],
    ['This year', t.substring(0, 4) + '-01-01', ''],
    ['2025', '2025-01-01', '2025-12-31'],
    ['2024', '2024-01-01', '2024-12-31'],
    ['All history', '', '']
  ];
}

// The six sections. order = where the heading sits in the page; the blocks of the two old screens are slotted between
// the headings by the style sheet below (OVERVIEW_CSS), by the data-ov / data-ov-sec marks those screens carry.
export var OVERVIEW_SECTIONS = [
  { n: 1, order: 100, title: 'Bank', sub: 'what really moved' },
  { n: 2, order: 200, title: 'Customers owe us', sub: 'invoices and what was collected' },
  { n: 3, order: 300, title: 'Overdue', sub: 'past the due date' },
  { n: 4, order: 400, title: 'Coming up', sub: 'money due in and bills due out' },
  { n: 5, order: 500, title: 'To do', sub: 'matching, categories, approvals' },
  { n: 6, order: 600, title: 'Checks', sub: 'what the figures mean, and the alarm when the books disagree' }
];

// One line above a block of an old screen: what it counts. `needs` = the mark of the block it stands over (the line only
// shows while that block is on the page). The pairs that sound alike say what makes them differ (D1 — label both).
export var OVERVIEW_LABELS = [
  { order: 110, needs: 'g1', from: 'Books', text: 'Bank feed — money that moved in the period. Transfers between your own accounts are not counted.' },
  { order: 210, needs: 'sec-A', from: 'Dashboard', text: 'Invoices dated in the period, as they stand today. Click a card for its invoices.' },
  { order: 230, needs: 'g2', from: 'Books', text: 'Invoices created in the period, and what happened to those same invoices.' },
  { order: 240, needs: 'g3', from: 'Books', text: 'All invoice money received in the period, whatever the invoice’s date (older invoices included).' },
  { order: 250, needs: 'sec-Top', from: 'Dashboard', text: 'Top customer balances.' },
  { order: 310, needs: 'sec-C', from: 'Dashboard', text: 'Overdue list — invoices dated in the period, $200 and over. Tick the box to add the small and the ignored ones. View and Ignore are here.' },
  { order: 330, needs: 'g5', from: 'Books', text: 'Overdue by age — every invoice created since 1 Apr 2026, whatever period is picked. That is why it can differ from the list above.' },
  { order: 410, needs: 'sec-B', from: 'Dashboard', text: 'Due dates — invoices dated in the period that are not late yet.' },
  { order: 430, needs: 'g4', from: 'Books', text: 'From today — every open invoice and bill by when it falls due, whatever period is picked. That is why it can differ from the cards above.' },
  { order: 530, needs: 'sec-D', from: 'Dashboard', text: 'Bank review.' }
];

// Scoped to this page only ([data-usa-overview]). It moves and re-skins; it never hides a figure or a button of the
// six sections. What it hides: the two old titles, the two old period bars (one period bar is on top of this page),
// the Egypt switch (USA only), the old section letters / numbers (this page has its own six headings) and what is about Wave.
export var OVERVIEW_CSS = [
  '[data-usa-overview] [data-ov-flow]{display:flex;flex-direction:column;gap:10px}',
  '[data-usa-overview] [data-ov-src],[data-usa-overview] [data-ov="dash"],[data-usa-overview] [data-ov="books"],[data-usa-overview] [data-ov="books-main"],[data-usa-overview] [data-ov="books-groups"]{display:contents!important}',
  '[data-usa-overview] [data-ov="dash-head"],[data-usa-overview] [data-ov="dash-period"],[data-usa-overview] [data-ov="books-head"]{display:none!important}',
  // Max 30 Dec 2026 ("I'm getting rid of anything dealing with the Wave ... we're using the Hub exclusively"): not on this page —
  // the Wave sync block, the Wave / Hub data audit, and the Wave / Hub column of the overdue list (its place is kept empty so the columns stay in line).
  '[data-usa-overview] [data-ov-sec="E ·"],[data-usa-overview] [data-ov="dash-audit"]{display:none!important}',
  '[data-usa-overview] [data-ov-sec="C ·"] .grid[style*="90px 1fr 84px 70px 84px 64px 150px"]>div:nth-child(6){visibility:hidden}',
  '[data-usa-overview] [data-ov-sec]{margin-top:0!important}',
  '[data-usa-overview] [data-ov-sec]>div:first-child,[data-usa-overview] :is([data-ov="g1"],[data-ov="g2"],[data-ov="g3"],[data-ov="g4"],[data-ov="g5"])>div:first-child{display:none!important}',
  // the order of the blocks under the six headings
  '[data-usa-overview] [data-ov="g1"]{order:120}',
  '[data-usa-overview] [data-testid="dash-insight-note"]{order:205;margin:0!important}',
  '[data-usa-overview] [data-ov-sec="A ·"]{order:220}',
  '[data-usa-overview] [data-ov="g2"]{order:235}',
  '[data-usa-overview] [data-ov="g3"]{order:245}',
  '[data-usa-overview] [data-ov-sec="Top"]{order:255}',
  '[data-usa-overview] [data-ov-sec="C ·"]{order:320}',
  '[data-usa-overview] [data-ov="g5"]{order:335}',
  '[data-usa-overview] [data-ov="late"]{order:340}',
  '[data-usa-overview] [data-ov-sec="B ·"]{order:420}',
  '[data-usa-overview] [data-ov="g4"]{order:435}',
  '[data-usa-overview] [data-ov="bills-due"]{order:440;margin-top:0!important}',
  '[data-usa-overview] [data-ov="strip"]{order:450}',
  '[data-usa-overview] [data-ov="queues"]{order:510}',
  '[data-usa-overview] [data-ov="proposals"]{order:520}',
  '[data-usa-overview] [data-ov-sec="D ·"]{order:540}',
  '[data-usa-overview] [data-ov="drift"]{order:630}',
  '[data-usa-overview] [data-ov="dash-legend"]{order:650;align-self:flex-start;margin-top:0!important}',
  '[data-usa-overview] [data-ov="dash-legend-text"]{order:651;margin-top:0!important}',
  // a label only shows while its block is on the page
  OVERVIEW_LABELS.map(function (l) {
    var sel = l.needs.indexOf('sec-') === 0 ? '[data-ov-sec^="' + l.needs.substring(4) + '"]' : '[data-ov="' + l.needs + '"]';
    return '[data-usa-overview] [data-ov-flow]:not(:has(' + sel + ')) [data-ov-label="' + l.needs + '"]{display:none}';
  }).join('\n'),
  // figures: flat black cards, one hard line, the colour of the old card kept as the left rule
  '[data-usa-overview] [data-ov-card][data-ov-card]{background:#0b0d10!important;border-radius:0!important;border-width:1px 1px 1px 3px!important;border-top-color:#303a46!important;border-right-color:#303a46!important;border-bottom-color:#303a46!important;min-width:172px!important;padding:12px 14px!important;flex:1 1 172px;max-width:320px}',
  '[data-usa-overview] button[data-ov-card]:hover{background:#14181d!important}',
  '[data-usa-overview] [data-ov-card][data-ov-card]>div:nth-child(1){color:#8b97a6!important;opacity:1!important;font-size:11px!important;letter-spacing:.06em}',
  '[data-usa-overview] [data-ov-card][data-ov-card]>div:nth-child(2){color:#ffffff!important;font-family:"Space Grotesk",Inter,system-ui,sans-serif;font-size:21px!important;line-height:1.3}',
  '[data-usa-overview] [data-ov-card][data-ov-card]>div:nth-child(3){color:#c9d2dc!important;opacity:1!important;font-size:11.5px!important}',
  '[data-usa-overview] [data-ov-stat][data-ov-stat]{background:#0b0d10!important;box-shadow:none!important;border:1px solid #303a46!important;border-left-width:3px!important;border-radius:0!important;padding:12px 14px!important}',
  '[data-usa-overview] [data-ov-stat].cursor-pointer:hover{background:#14181d!important}',
  '[data-usa-overview] [data-ov-stat]:is(.bg-rose-900,.bg-rose-950){border-left-color:#ff5d5d!important}',
  '[data-usa-overview] [data-ov-stat].bg-emerald-900{border-left-color:#3ddc97!important}',
  '[data-usa-overview] [data-ov-stat].bg-amber-900{border-left-color:#ffb020!important}',
  '[data-usa-overview] [data-ov-stat].bg-violet-900{border-left-color:#b79bff!important}',
  '[data-usa-overview] [data-ov-stat].bg-blue-900{border-left-color:#6fb1ff!important}',
  '[data-usa-overview] [data-ov-stat][data-ov-stat]>div:nth-child(1){color:#8b97a6!important;font-size:11px!important;letter-spacing:.06em}',
  '[data-usa-overview] [data-ov-stat][data-ov-stat]>div:nth-child(2){color:#ffffff!important;font-family:"Space Grotesk",Inter,system-ui,sans-serif;font-size:21px!important;line-height:1.3;margin-top:0!important}',
  '[data-usa-overview] [data-ov-stat][data-ov-stat]>div:nth-child(3){color:#c9d2dc!important;font-size:11.5px!important}',
  // Books writes its colours in the tag (made for a white page): light paper becomes a dark panel, dark ink becomes light ink
  '[data-usa-overview] [data-ov-src] :is([style*="background: rgb(20"],[style*="background: rgb(21"],[style*="background: rgb(22"],[style*="background: rgb(23"],[style*="background: rgb(24"],[style*="background: rgb(25"]):not([data-ov-card]){background:#14181d!important;border-color:#303a46!important}',
  '[data-usa-overview] [data-ov-src] :is([data-ov="strip"],[data-ov="bills-due"],[data-ov="queues"]>div,[data-ov="proposals"],[data-ov="late"],[data-ov="drift"]){background:#0b0d10!important;border:1px solid #303a46!important;border-radius:0!important}',
  '[data-usa-overview] [data-ov-src] [data-ov="drift"]{border-left:3px solid #ff5d5d!important}',
  '[data-usa-overview] [data-ov-src] :is([style*="color: rgb(15, 23, 42)"],[style*="color: rgb(30, 41, 59)"],.text-slate-900,.text-slate-800){color:#ffffff!important}',
  '[data-usa-overview] [data-ov-src] :is([style*="color: rgb(51, 65, 85)"],[style*="color: rgb(71, 85, 105)"],[style*="color: rgb(100, 116, 139)"],.text-slate-500,.text-slate-600,.text-slate-700){color:#c9d2dc!important}',
  '[data-usa-overview] [data-ov-src] :is([style*="color: rgb(127, 29, 29)"],[style*="color: rgb(153, 27, 27)"],.text-rose-700){color:#ff7b7b!important}',
  '[data-usa-overview] [data-ov-src] :is([style*="color: rgb(6, 95, 70)"],[style*="color: rgb(6, 78, 59)"],[style*="color: rgb(4, 120, 87)"]){color:#3ddc97!important}',
  '[data-usa-overview] [data-ov-src] :is([style*="color: rgb(120, 53, 15)"],[style*="color: rgb(146, 64, 14)"],[style*="color: rgb(180, 83, 9)"],[style*="color: rgb(67, 20, 7)"]){color:#ffb020!important}',
  '[data-usa-overview] [data-ov-src] :is([style*="color: rgb(29, 78, 216)"],[style*="color: rgb(49, 46, 129)"],[style*="color: rgb(21, 94, 117)"],[style*="color: rgb(3, 105, 161)"],[style*="color: rgb(30, 58, 138)"]){color:#6fb1ff!important}',
  '[data-usa-overview] [data-ov-src] :is(.text-\\[8px\\],.text-\\[9px\\],.text-\\[10px\\]){font-size:11.5px!important}',
  '[data-usa-overview] [data-ov-src] .text-\\[11px\\]{font-size:12px!important}',
  // the bigger letters need a little more room in two old tables
  '[data-usa-overview] [data-ov-sec="C ·"] .grid[style*="90px 1fr 84px 70px 84px 64px 150px"]{grid-template-columns:90px 1fr 104px 64px 118px 76px 150px!important;column-gap:8px}',
  '[data-usa-overview] [data-ov="strip"] table{min-width:0!important;font-size:12px!important}',
  '[data-usa-overview] [data-ov="strip"] :is(th,td){padding-left:2px!important;padding-right:2px!important}',
  '[data-usa-overview] [data-ov="strip"] td .text-\\[9px\\],[data-usa-overview] [data-ov="strip"] td .text-\\[8px\\]{font-size:11px!important}',
  '[data-usa-overview] [data-ov="queues"]{align-items:start}',
  '[data-usa-overview] [data-ov-src] .text-xs{font-size:13px!important}',
  '[data-usa-overview] [data-ov-src] th{letter-spacing:.02em!important;border-bottom-width:1px!important;background:#14181d!important}',
  // the list behind a figure: a drawer on the right, so the page does not jump
  '[data-usa-overview] [data-ov-drill][data-ov-drill]{position:fixed!important;top:0;right:0;bottom:0;width:min(820px,96vw);z-index:70;margin:0!important;overflow:auto;background:#0b0d10!important;border:0!important;border-left:2px solid #f5b800!important;border-radius:0!important;padding:18px!important;box-shadow:-24px 0 48px rgba(0,0,0,.7)!important}',
  '[data-usa-overview] [data-ov-drill] [style*="max-height"]{max-height:none!important}',
  '[data-usa-overview] [data-ov-drill] .text-sm,[data-usa-overview] [data-ov-drill]>div:first-child .font-extrabold{font-size:15px!important}',
  '@media (max-width:640px){[data-usa-overview] [data-ov-card][data-ov-card]{max-width:none}}'
].join('\n');

export default function UsaOverviewTab(props) {
  var today = iso(new Date());
  var presets = overviewPresets(today);
  var [period, setPeriod] = useState({ from: '2026-06-01', to: '', label: 'Jun 1 →', n: 0 }); // the first showing = what both old screens open on
  var [from, setFrom] = useState('2026-06-01');
  var [to, setTo] = useState('');
  var [at, setAt] = useState(null);
  function apply(f, t, label) { setFrom(f); setTo(t); setPeriod({ from: f, to: t, label: label, n: period.n + 1 }); setAt(new Date()); }
  function jump(n) { try { var el = document.querySelector('[data-usa-overview] [data-ov-h="' + n + '"]'); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } catch (e) { /* stays where it is */ } }
  var onGo = props.onGo || function () {};
  var btn = { minHeight: 32, padding: '5px 11px', fontSize: 13, fontWeight: 700, borderRadius: 2, cursor: 'pointer', whiteSpace: 'nowrap' };

  return (
    <div data-hub-look="black" data-usa-overview="1" style={{ background: '#000000', color: '#ffffff', minHeight: '100%', padding: '16px 16px 28px', fontFamily: 'Inter, system-ui, sans-serif' }}>
      <style dangerouslySetInnerHTML={{ __html: OVERVIEW_CSS }} />
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <div>
          <h1 style={{ fontFamily: HEAD_FONT, fontSize: 26, fontWeight: 700, lineHeight: 1.1, margin: 0 }}>USA overview</h1>
          <div style={{ fontSize: 13, color: INK2, marginTop: 4 }}>🇺🇸 USA portal · USA business only · US dollars</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {at && <span style={{ fontSize: 12, color: INK3 }}>{'Read again at ' + at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>}
          <button type="button" data-ov-refresh="1" onClick={function () { apply(period.from, period.to, period.label); }} title="Read every figure on this page again"
            style={Object.assign({}, btn, { background: PANEL2, color: '#ffffff', border: '1px solid ' + LINE })}>↻ Refresh</button>
        </div>
      </div>

      <div data-ov-period="1" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', border: '1px solid ' + LINE, background: '#0b0d10', padding: '8px 10px', marginBottom: 6 }}>
        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: INK3, marginRight: 4 }}>Period</span>
        {presets.map(function (p) {
          var on = period.label === p[0];
          return <button key={p[0]} type="button" data-ov-preset={p[0]} aria-pressed={on ? 'true' : 'false'} onClick={function () { apply(p[1], p[2], p[0]); }}
            style={Object.assign({}, btn, { background: on ? '#ffffff' : PANEL2, color: on ? '#000000' : '#ffffff', border: '1px solid ' + (on ? '#ffffff' : LINE) })}>{p[0]}</button>;
        })}
        <span aria-hidden="true" style={{ width: 1, alignSelf: 'stretch', background: LINE, margin: '0 6px' }} />
        <input type="date" aria-label="From" value={from} onChange={function (e) { setFrom(e.target.value); }} style={{ minHeight: 32, padding: '4px 8px', fontSize: 13, borderRadius: 2, border: '1px solid ' + LINE }} />
        <span style={{ color: INK3 }}>→</span>
        <input type="date" aria-label="To" value={to} onChange={function (e) { setTo(e.target.value); }} style={{ minHeight: 32, padding: '4px 8px', fontSize: 13, borderRadius: 2, border: '1px solid ' + LINE }} />
        <button type="button" data-ov-apply="1" onClick={function () { apply(from, to, 'custom'); }} style={Object.assign({}, btn, { background: GOLD, color: '#1a1203', border: '1px solid ' + GOLD })}>Apply</button>
      </div>
      <div style={{ fontSize: 12.5, color: INK2, marginBottom: 12 }}>
        {'Showing ' + (period.from || 'the beginning') + ' → ' + (period.to || 'today') + '. One period for the whole page. Overdue by age and From today are always counted from today.'}
      </div>

      <div role="navigation" aria-label="Sections" style={{ display: 'flex', gap: 2, flexWrap: 'wrap', borderBottom: '1px solid ' + LINE, marginBottom: 4, position: 'sticky', top: 0, background: '#000000', zIndex: 5 }}>
        {OVERVIEW_SECTIONS.map(function (s) {
          return <button key={s.n} type="button" data-ov-jump={s.n} onClick={function () { jump(s.n); }} title={s.title + ' — ' + s.sub}
            style={{ minHeight: 38, padding: '8px 12px', fontSize: 13.5, fontWeight: 600, color: INK2, background: 'transparent', border: 0, borderRadius: 0, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            <span style={{ color: GOLD, fontWeight: 800, marginRight: 6 }}>{s.n}</span>{s.title}</button>;
        })}
      </div>

      <div data-ov-flow="1">
        {OVERVIEW_SECTIONS.map(function (s) {
          return <h2 key={'h' + s.n} data-ov-h={s.n} style={{ order: s.order, margin: '18px 0 0', paddingBottom: 6, borderBottom: '1px solid ' + LINE, fontFamily: HEAD_FONT, fontSize: 18, fontWeight: 700, scrollMarginTop: 48, display: 'flex', alignItems: 'baseline', gap: 10 }}>
            <span style={{ color: GOLD }}>{s.n}</span><span>{s.title}</span><span style={{ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 13, fontWeight: 500, color: INK3 }}>{s.sub}</span>
          </h2>;
        })}
        {OVERVIEW_LABELS.map(function (l) {
          return <div key={'l' + l.order} data-ov-label={l.needs} style={{ order: l.order, fontSize: 12.5, color: INK2, marginTop: 4, display: 'flex', gap: 8, alignItems: 'baseline' }}>
            <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: INK3, border: '1px solid ' + LINE, padding: '0 5px', whiteSpace: 'nowrap' }}>{l.from}</span>
            <span>{l.text}</span>
          </div>;
        })}
        <div data-ov-src="dash"><AccountingDashboard {...props} period={period} /></div>
        <div data-ov-src="books"><BooksHomeTab {...props} onGo={onGo} period={period} /></div>
      </div>
    </div>
  );
}
