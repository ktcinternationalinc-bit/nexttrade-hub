'use client';
// New Invoices (Max 30 Dec 2026: "one professional, precise place for the invoices where any other professional, precise
// advanced portal will have ... put it on for me only"). SUPER ADMIN TRY-OUT, behind the old / new switch (NewScreenSwitch).
//
// One screen for everything about invoices: the totals on top, one row of views, one search, one clean table.
// It is LAYOUT ONLY, like the 5 Dec try-out it grows from (InvoicesMergedTab), and it keeps that screen's rules:
//   • the list, editor, approvals, payments, print, import, duplicate, delete, release #, proforma links and
//     convert are the existing AccountingInvoicesTab, drawn as one table when it is told merged.pro (InvoicesProList);
//   • Totals & matching is the existing All Invoices screen (BusinessBooksTab), unchanged;
//   • two portals, USA and Egypt, chosen on top: one business at a time, never both, no mixed totals;
//   • the Hub is the only source: nothing about Wave is shown (no Source column, no Wave words or buttons);
//   • the four figures on top are the By customer lines of the list added up: no number is worked out differently.
import React, { useState } from 'react';
import AccountingInvoicesTab from './AccountingInvoicesTab';
import BusinessBooksTab from './BusinessBooksTab';

var GOLD = '#f5b800'; var INK2 = '#c9d2dc'; var INK3 = '#8b97a6'; var LINE = '#303a46'; var PANEL = '#0b0d10'; var PANEL2 = '#14181d'; var RED = '#ff7b7b';
var HEAD_FONT = '"Space Grotesk", Inter, system-ui, sans-serif';

// [key, words, what it holds] — the views of the screen. The first five are the invoice list; the others are their own tables.
export var PRO_VIEWS = [
  ['all', 'All invoices', 'Every invoice of this business'],
  ['open', 'Open', 'Invoices with an unpaid or partially paid balance'],
  ['late', 'Overdue', 'Money still owed and the due date has passed (not voided / archived)'],
  ['paid', 'Paid', 'Fully paid invoices'],
  ['draft', 'Drafts', 'Preload orders waiting to be confirmed as invoices (US only)'],
  ['customers', 'Customers', 'One line per customer: invoices, invoiced, paid, owed, late owed. Click a customer to open their invoices'],
  ['proformas', 'Proformas', 'Proformas — print, link to invoices, convert to an invoice'],
  ['totals', 'Totals & matching', 'Invoiced / paid / still open for a period, and match an invoice to the deposit that paid it']
];
var LIST_VIEWS = { all: 1, open: 1, late: 1, paid: 1, draft: 1, customers: 1 };

function money(n, cur) { return (cur === 'EGP' ? 'EGP ' : '$') + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function Figure(p) {
  return <button type="button" data-pro-figure={p.name} onClick={p.onClick} title={p.title}
    style={{ flex: '1 1 190px', textAlign: 'left', padding: '12px 16px', background: p.on ? PANEL2 : PANEL, border: 0, borderLeft: p.first ? 0 : '1px solid ' + LINE, borderBottom: '2px solid ' + (p.on ? GOLD : 'transparent'), borderRadius: 0, cursor: 'pointer', minHeight: 0 }}>
    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: INK3 }}>{p.label}</div>
    <div style={{ fontFamily: HEAD_FONT, fontSize: 24, fontWeight: 700, lineHeight: 1.25, color: p.red ? RED : '#ffffff', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{p.value}</div>
    <div style={{ fontSize: 12, color: INK2 }}>{p.sub}</div>
  </button>;
}

export default function InvoicesProTab(props) {
  var [biz, setBiz] = useState('US');          // two separate businesses: one at a time
  var [view, setView] = useState('all');
  var [search, setSearch] = useState('');
  var [showArchived, setShowArchived] = useState(false);
  var [counts, setCounts] = useState(null);
  var [totals, setTotals] = useState(null);
  var [sort, setSort] = useState(null);        // null = newest first; { key, dir } after a click on a column
  var [custSort, setCustSort] = useState(null);
  var [cust, setCust] = useState(null);        // the customer picked in Customers ({ id, name }) or null
  var [actionsEl, setActionsEl] = useState(null); // the place in the header where the list puts its buttons
  var cur = biz === 'EG' ? 'EGP' : 'USD';
  var listView = !!LIST_VIEWS[view];

  function pickCustomer(id, name) { if (!id) { setCust(null); return; } setCust({ id: id, name: name || '' }); setView('all'); }
  function chooseBiz(b) {
    if (b !== biz) { setCust(null); setTotals(null); setCounts(null); if (view === 'draft') { setView('all'); } }
    setBiz(b);
  }
  function choose(v) { if (v === 'draft') { setCust(null); } setView(v); }
  // "Edit" in an invoice peek (Totals view) hands the invoice to the editor of the list (window.__ntOpenInvoiceEdit); it stays here.
  function onGoInside(target) {
    if (view === 'draft' && target === 'invoices') { setSearch(''); setCust(null); }
    if (target === 'invoices') { setView('all'); return; }
    if (props.onGo) { props.onGo(target); }
  }
  function countOf(k) { return counts && counts[k] != null ? counts[k] : null; }
  var merged = { pro: true, actionsEl: actionsEl, biz: biz, search: search, showArchived: showArchived, onTotals: setTotals };

  return (
    <div data-hub-look="black" data-invoices-pro="1" style={{ background: '#000000', color: '#ffffff', minHeight: '100%', padding: '16px 16px 24px', fontFamily: 'Inter, system-ui, sans-serif' }}>
      {/* Max 30 Dec 2026: "keeping the Egyptian accounting separate from the U.S. accounting. Totally two different portals inside this
          portal." The portal is chosen first, on top, and everything under it belongs to that one business only. */}
      <div role="group" aria-label="Portal" data-pro-portal={biz} style={{ display: 'flex', alignItems: 'stretch', gap: 0, borderBottom: '1px solid ' + LINE, marginBottom: 16 }}>
        {[['US', '🇺🇸', 'USA portal', 'US dollars', 'The USA business: its own customers, invoices and books, in US dollars'], ['EG', '🇪🇬', 'Egypt portal', 'Egyptian pounds', 'The Egypt business: its own customers, invoices and books, in Egyptian pounds — never mixed with the USA']].map(function (b) {
          var on = biz === b[0];
          return <button key={b[0]} type="button" data-pro-biz={b[0]} aria-pressed={on ? 'true' : 'false'} title={b[4]} onClick={function () { chooseBiz(b[0]); }}
            style={{ minHeight: 46, padding: '8px 18px 8px 14px', display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', background: on ? PANEL2 : 'transparent', border: 0, borderBottom: '3px solid ' + (on ? GOLD : 'transparent'), marginBottom: -1, borderRadius: 0, cursor: 'pointer' }}>
            <span style={{ fontSize: 20, lineHeight: 1 }}>{b[1]}</span>
            <span><span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: on ? '#ffffff' : INK2 }}>{b[2]}</span><span style={{ display: 'block', fontSize: 11.5, color: INK3 }}>{b[3]}</span></span>
          </button>;
        })}
        <span style={{ flex: 1 }} />
        <span style={{ alignSelf: 'center', fontSize: 12, color: INK3, padding: '0 4px' }}>Two separate businesses. Nothing on this page mixes them.</span>
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h1 style={{ fontFamily: HEAD_FONT, fontSize: 26, fontWeight: 700, lineHeight: 1.1, margin: 0 }}>{biz === 'EG' ? 'Invoices · Egypt' : 'Invoices · USA'}</h1>
          <div style={{ fontSize: 13, color: INK2, marginTop: 4 }}>{biz === 'EG' ? 'Egypt business only · Egyptian pounds' : 'USA business only · US dollars'}{cust && listView ? ' · ' + (cust.name || 'one customer') : ''}</div>
        </div>
        <div ref={setActionsEl} data-pro-actions-place="1" />
      </div>

      {listView && <div data-pro-figures="1" style={{ display: 'flex', flexWrap: 'wrap', border: '1px solid ' + LINE, background: PANEL, marginBottom: 14 }}>
        <Figure first name="owed" label="Outstanding" on={view === 'open'} onClick={function () { choose('open'); }}
          value={totals ? money(totals.owed, cur) : '—'} sub={countOf('open') == null ? ' ' : countOf('open') + ' open · ' + (totals ? totals.customers_owing : 0) + ' customers'}
          title="What customers still owe on the invoices listed: the Owed column of Customers, added up. A settled invoice counts as 0. Click to list the open invoices." />
        <Figure name="late" label="Overdue" on={view === 'late'} red={!!(totals && totals.late_owed > 0)} onClick={function () { choose('late'); }}
          value={totals ? money(totals.late_owed, cur) : '—'} sub={totals ? totals.late_count + ' past the due date' : ' '}
          title="The part of Outstanding whose due date has passed: the Late owed column of Customers, added up. Click to list them." />
        <Figure name="paid" label="Collected" on={view === 'paid'} onClick={function () { choose('paid'); }}
          value={totals ? money(totals.paid, cur) : '—'} sub={countOf('paid') == null ? ' ' : countOf('paid') + ' fully paid'}
          title="Everything received so far on the invoices listed: the Paid column of Customers, added up. Click to list the fully paid invoices." />
        <Figure name="invoiced" label="Invoiced" on={view === 'all'} onClick={function () { choose('all'); }}
          value={totals ? money(totals.invoiced, cur) : '—'} sub={totals ? totals.count + ' invoices' : ' '}
          title="The totals of the invoices listed: the Invoiced column of Customers, added up. Click to list every invoice." />
      </div>}

      <div role="tablist" aria-label="Invoice views" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 2, borderBottom: '1px solid ' + LINE, marginBottom: 12 }}>
        {PRO_VIEWS.map(function (v, i) {
          if (v[0] === 'draft' && biz !== 'US') { return null; }
          var on = view === v[0]; var n = LIST_VIEWS[v[0]] ? countOf(v[0]) : null;
          return <React.Fragment key={v[0]}>
            {v[0] === 'customers' && <span aria-hidden="true" style={{ width: 1, background: LINE, margin: '6px 10px' }} />}
            <button type="button" role="tab" aria-selected={on ? 'true' : 'false'} data-pro-view={v[0]} title={v[2]} onClick={function () { choose(v[0]); }}
              style={{ minHeight: 40, padding: '8px 12px', fontSize: 13.5, fontWeight: on ? 700 : 600, color: on ? '#ffffff' : INK2, background: 'transparent', border: 0, borderBottom: '2px solid ' + (on ? GOLD : 'transparent'), marginBottom: -1, borderRadius: 0, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              {v[1]}{n != null && <span style={{ marginLeft: 6, padding: '0 6px', fontSize: 11.5, fontWeight: 700, borderRadius: 2, background: v[0] === 'late' && n > 0 ? '#3a1114' : PANEL2, color: v[0] === 'late' && n > 0 ? RED : INK2, border: '1px solid ' + (v[0] === 'late' && n > 0 ? '#8a2a2f' : LINE) }}>{n}</span>}
            </button>
          </React.Fragment>;
        })}
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        <input value={search} onChange={function (e) { setSearch(e.target.value); }} aria-label="Search invoices"
          placeholder="Search number, release, customer, status or amount"
          style={{ flex: '1 1 320px', minWidth: 220, maxWidth: 520, minHeight: 34, background: '#000000', color: '#ffffff', border: '1px solid ' + LINE, borderRadius: 2, padding: '6px 10px', fontSize: 13 }} />
        {search && <button type="button" onClick={function () { setSearch(''); }} title="Clear the search"
          style={{ minHeight: 34, padding: '6px 10px', fontSize: 13, fontWeight: 700, background: PANEL2, color: '#ffffff', border: '1px solid ' + LINE, borderRadius: 2, cursor: 'pointer' }}>Clear</button>}
        {cust && listView && <button type="button" data-pro-cust="1" onClick={function () { setCust(null); }} title="Only this customer's invoices are shown — click to show every customer again"
          style={{ minHeight: 34, padding: '6px 10px', fontSize: 13, fontWeight: 700, background: GOLD, color: '#1a1203', border: '1px solid ' + GOLD, borderRadius: 2, cursor: 'pointer', whiteSpace: 'nowrap' }}>{(cust.name || 'One customer') + '  ✕'}</button>}
        {view !== 'draft' && view !== 'totals' && <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: INK2, cursor: 'pointer', whiteSpace: 'nowrap' }}>
          <input type="checkbox" checked={showArchived} onChange={function (e) { setShowArchived(e.target.checked); }} /> Show archived / voided
        </label>}
      </div>

      {listView && <AccountingInvoicesTab key="ip-invoices" {...props} onGo={onGoInside} defaultMode="invoices"
        merged={Object.assign({}, merged, { payFilter: view, onCounts: setCounts, sort: sort, onSort: setSort,
          customerId: cust ? cust.id : null, onPickCustomer: pickCustomer, custSort: custSort, onCustSort: setCustSort })} />}
      {view === 'proformas' && <AccountingInvoicesTab key="ip-proformas" {...props} onGo={onGoInside} defaultMode="proformas"
        merged={Object.assign({}, merged, { payFilter: 'all', sort: sort, onSort: setSort, onTotals: null, onModeChange: function (m) { if (m === 'invoices') { setView('all'); } } })} />}
      {view === 'totals' && <BusinessBooksTab {...props} onGo={onGoInside} merged={{ biz: biz, search: search, noWave: true }} />}
    </div>
  );
}
