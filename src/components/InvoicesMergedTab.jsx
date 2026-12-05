'use client';
// Invoices merge (5 Dec 2026, Max: "Yes, start Invoices") — ONE Invoices screen for the three that exist today
// (Invoices, All Invoices, Proformas), in the new black look. Super admin try-out: the three old screens stay
// exactly as they are for everyone until Max says to turn them off.
//
// Max's rules for this work (5 Dec): "the underneath logic must remain the same" and "they're two different
// businesses ... keep those separated". So this file is LAYOUT ONLY:
//   • the invoice list, editor, approvals, Wave sync, payments, print, import, duplicate, delete, release #,
//     proforma links and convert are the existing AccountingInvoicesTab, unchanged;
//   • totals, period, column sort, 🔗 match-to-deposit and its CSV are the existing All Invoices screen
//     (BusinessBooksTab), unchanged;
//   • this header only chooses what they show (props.merged): one business at a time (US or Egypt — never
//     both, no mixed totals), one search box shared by every view, Open / Paid / Drafts / All, archived rows.
import React, { useState } from 'react';
import AccountingInvoicesTab from './AccountingInvoicesTab';
import BusinessBooksTab from './BusinessBooksTab';

var GOLD = '#f5b800';
var INK = '#1a1203';
var LINE = '#303a46';
var PANEL2 = '#14181d';

function Btn(p) {
  var on = p.on === true;
  return <button type="button" onClick={p.onClick} title={p.title || ''}
    style={{ padding: '6px 12px', fontSize: 12, fontWeight: 800, borderRadius: 2, cursor: 'pointer', whiteSpace: 'nowrap',
      background: on ? (p.gold ? GOLD : '#ffffff') : PANEL2, color: on ? (p.gold ? INK : '#000000') : '#ffffff', border: '1px solid ' + (on ? (p.gold ? GOLD : '#ffffff') : LINE) }}>{p.children}</button>;
}

export var MERGED_VIEWS = [
  ['open', 'Open', 'Approved invoices with money still owed (unpaid or part-paid) — the same rule as All Invoices'],
  ['paid', 'Paid', 'Fully paid invoices'],
  ['draft', 'Drafts', 'Entered but not approved yet, nothing paid'],
  ['all', 'All', 'Every invoice of this business (an overpaid one shows here)'],
  ['proformas', 'Proformas', 'Proformas — print, link to invoices, convert to an invoice'],
  ['totals', 'Totals & matching', 'Invoiced / paid / still open for a period, sort by any column, match an invoice to the deposit that paid it']
];

export default function InvoicesMergedTab(props) {
  var [biz, setBiz] = useState('US');          // two separate businesses: one at a time
  var [view, setView] = useState('open');
  var [search, setSearch] = useState('');
  var [showArchived, setShowArchived] = useState(false);
  var [counts, setCounts] = useState(null);

  var listView = view === 'open' || view === 'paid' || view === 'draft' || view === 'all';
  // "Edit" in an invoice peek (Totals view) hands the invoice to the editor of the invoice list, the same
  // hand-over every other screen uses (window.__ntOpenInvoiceEdit); here it stays inside this screen.
  function onGoInside(target) {
    if (target === 'invoices') { setView('all'); return; }
    if (props.onGo) { props.onGo(target); }
  }
  function countOf(k) { return listView && counts && counts[k] != null ? ' (' + counts[k] + ')' : ''; }

  return (
    <div data-hub-look="black" style={{ background: '#000000', color: '#ffffff', minHeight: '100%', padding: 12, fontFamily: 'Inter, system-ui, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', borderBottom: '2px solid #ffffff', paddingBottom: 8, marginBottom: 10 }}>
        <div style={{ fontFamily: '"Space Grotesk", Inter, sans-serif', fontSize: 20, fontWeight: 700, letterSpacing: 0.2 }}>Invoices</div>
        <span style={{ fontSize: 10, fontWeight: 800, background: GOLD, color: INK, padding: '2px 6px', borderRadius: 2 }}>TRY-OUT · SUPER ADMIN</span>
        <span style={{ fontSize: 11, color: '#b0b8c4' }}>Invoices, All invoices and Proformas in one place. Same records, same buttons, same rules — the old screens are unchanged.</span>
      </div>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <span style={{ fontSize: 10, fontWeight: 800, color: '#b0b8c4', textTransform: 'uppercase', letterSpacing: 1 }}>Business</span>
        <Btn on={biz === 'US'} gold onClick={function () { setBiz('US'); }} title="US business (USD): invoices in Wave or headed there">🇺🇸 US · USD</Btn>
        <Btn on={biz === 'EG'} gold onClick={function () { setBiz('EG'); }} title="Egypt business (EGP): its own customers and books, never mixed with US">🇪🇬 Egypt · EGP</Btn>
        <span style={{ width: 1, alignSelf: 'stretch', background: LINE, margin: '0 4px' }} />
        <input value={search} onChange={function (e) { setSearch(e.target.value); }}
          placeholder="Search every view — invoice / proforma #, release #, customer, status, amount…"
          style={{ flex: '1 1 320px', minWidth: 240, maxWidth: 520, background: '#000000', color: '#ffffff', border: '1px solid ' + LINE, borderRadius: 2, padding: '6px 10px', fontSize: 12 }} />
        {search && <Btn onClick={function () { setSearch(''); }} title="Clear the search">✕ clear</Btn>}
      </div>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        {MERGED_VIEWS.map(function (v) {
          var label = v[1] + (v[0] === 'open' || v[0] === 'paid' || v[0] === 'draft' || v[0] === 'all' ? countOf(v[0]) : '');
          return <Btn key={v[0]} on={view === v[0]} title={v[2]} onClick={function () { setView(v[0]); }}>{label}</Btn>;
        })}
        {(listView || view === 'proformas') && <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, marginLeft: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={showArchived} onChange={function (e) { setShowArchived(e.target.checked); }} /> Show archived / voided
        </label>}
        {view === 'proformas' && <span style={{ fontSize: 11, color: '#b0b8c4' }}>Proformas split by the same rule as invoices: Wave business, then currency, then the customer's US / Egypt mark.</span>}
      </div>

      {listView && <AccountingInvoicesTab key="im-invoices" {...props} onGo={onGoInside} defaultMode="invoices"
        merged={{ biz: biz, search: search, showArchived: showArchived, payFilter: view, onCounts: setCounts }} />}
      {view === 'proformas' && <AccountingInvoicesTab key="im-proformas" {...props} onGo={onGoInside} defaultMode="proformas"
        merged={{ biz: biz, search: search, showArchived: showArchived, payFilter: 'all', onModeChange: function (m) { if (m === 'invoices') { setView('all'); } } }} />}
      {view === 'totals' && <BusinessBooksTab {...props} onGo={onGoInside} merged={{ biz: biz, search: search }} />}
    </div>
  );
}
