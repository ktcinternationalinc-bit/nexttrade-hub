'use client';
// Accounting portal — Home (Max 11-12 Dec 2026: "he looks at it and says, wow ... It's all there and it's just clean and clear").
// One company and one year at a glance: income, expenses and net profit for the period chosen, what is not categorised yet, what
// customers owe and what is owed to vendors, how many statement months are reconciled, and the readiness check — each one opens the
// spot that holds its detail. Everything comes from the Tax pack route (home + readiness), checked there for the company.
import React, { useEffect, useState } from 'react';
import { TP_COMPANIES, SOURCES } from '../../lib/tax-pack-reports';
import { THEME, ctl, panel, block, money } from './portal-theme';
import { Readiness } from './PortalReports';
import PortalReconBoard from './PortalReconBoard'; // v55.83-AGW: the bank reconciliation board, first thing under the numbers

var C = THEME;

function Tile(props) {
  var clickable = !!props.onClick;
  var style = Object.assign({}, panel, { textAlign: 'left', color: C.text, minHeight: 92, display: 'flex', flexDirection: 'column', gap: 4, cursor: clickable ? 'pointer' : 'default', fontFamily: 'inherit', width: '100%' }, props.tone ? { borderLeft: '4px solid ' + props.tone } : {});
  var body = [<div key="l" style={{ fontSize: 12, color: C.dim, textTransform: 'uppercase', letterSpacing: 0.4, fontWeight: 700 }}>{props.label}</div>,
    <div key="v" style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{props.value}</div>,
    props.sub ? <div key="s" style={{ fontSize: 13, color: C.dim }}>{props.sub}</div> : null];
  return clickable ? <button type="button" onClick={props.onClick} style={style} title={props.title || 'Open'}>{body}</button> : <div style={style}>{body}</div>;
}

export default function PortalHome(props) {
  var company = props.company; var period = props.period; var yp = props.yearPeriod; var ask = props.ask;
  var [home, setHome] = useState(null);
  var [ready, setReady] = useState(null);
  var [err, setErr] = useState('');
  var [readyErr, setReadyErr] = useState('');
  var key = company + '|' + (period ? period.from + '|' + period.to : '') + '|' + props.basis + '|' + (yp ? yp.from : '');
  useEffect(function () {
    var live = true; setHome(null); setReady(null); setErr(''); setReadyErr('');
    if (!period || !props.mayOpen) { return function () { live = false; }; }
    ask('home', null, period).then(function (j) {
      if (!live) { return null; }
      if (j && j.ok) { setHome(j); } else { setErr((j && j.error) || 'The summary could not be read.'); }
      return ask('readiness', null, yp);
    }).then(function (r) { if (!live || !r) { return; } if (r.ok) { setReady(r); } else { setReadyErr(r.error || 'The readiness check could not be read.'); } });
    return function () { live = false; };
  }, [key, props.mayOpen, props.refreshVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  var co = TP_COMPANIES[company]; var d = home && home.data; var p = d && d.pnl;
  var open = props.onOpen; var can = props.canOpen;
  function go(section) { return can(section) ? function () { open(section); } : null; }
  var rd = ready && ready.data;
  var rec = rd && rd.archive_reconciliations ? rd.archive_reconciliations : null;
  var recDone = rec ? rec.filter(function (r) { return r.status === 'reconciled'; }).length : 0;
  var recItems = rd ? rd.items.filter(function (it) { return /reconciliation|Statement coverage/i.test(it.area); }) : [];
  var recGap = recItems.some(function (it) { return it.level === 'gap'; });
  var unc = d && d.uncategorised;
  var uncCount = unc ? unc.accounts + unc.bank_lines : 0;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 22, margin: 0 }}>{co.label}</h2>
        <span style={{ color: C.dim, fontSize: 14 }}>{period ? period.from + ' to ' + period.to : ''} · {home ? home.basis : co.basis}</span>
      </div>
      {home && (home.segments || []).length > 0 && <div style={{ fontSize: 13, color: C.dim, margin: '6px 0 12px' }}>From {(home.segments || []).map(function (s, i) { return <span key={i} style={{ marginRight: 10 }}><span style={block(C.blue)}>{s.from} → {s.to}</span>{SOURCES[s.source]}</span>; })}</div>}
      {err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', margin: '10px 0', fontWeight: 600 }}>{err}</div>}
      {!home && !err && <div style={{ color: C.dim, margin: '12px 0' }}>Reading the summary…</div>}
      {d && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10, margin: '12px 0 18px' }}>
        {p ? <>
          <Tile label="Income" value={money(p.income_minor + p.other_income_minor)} sub={p.other_income_minor ? 'incl. other income ' + money(p.other_income_minor) : 'by category →'} onClick={go('income_expenses') || go('profit_loss')} />
          <Tile label="Expenses" value={money(p.cogs_minor + p.expense_minor + p.other_expense_minor)} sub={'cost of goods ' + money(p.cogs_minor) + ' · by category →'} onClick={go('income_expenses') || go('profit_loss')} />
          <Tile label="Net profit" value={money(p.net_minor)} tone={p.net_minor < 0 ? C.gap : C.ok} sub="Profit & Loss" onClick={go('profit_loss')} />
        </> : <Tile label="Profit & Loss" value="Restricted" sub={d.pnl_restricted} />}
        <Tile label="Not categorised" value={uncCount ? String(uncCount) : 'None'} tone={uncCount ? C.gap : C.ok}
          sub={unc ? (unc.accounts ? unc.accounts + ' uncategorised account' + (unc.accounts === 1 ? '' : 's') + ' (' + money(unc.amount_minor) + ')' : '') + (unc.accounts && unc.bank_lines ? ' · ' : '') + (unc.bank_lines ? unc.bank_lines + ' bank lines (' + money(unc.bank_amount_minor) + ')' : '') : ''}
          onClick={go('transactions') || go('bank')} />
        {d.balances ? <>
          <Tile label={'Customers owe (AR) at ' + d.as_of} value={d.ar_minor === null ? 'Restricted' : money(d.ar_minor)} sub={d.ar_minor === null ? 'needs Managerial accounting insight' : (d.prepay_minor ? 'customer prepayments ' + money(d.prepay_minor) : SOURCES[d.balance_source] || '')} onClick={go('aging')} />
          <Tile label={'Owed to vendors (AP) at ' + d.as_of} value={money(d.ap_minor)} sub={SOURCES[d.balance_source === 'hub_invoices' ? 'hub_bills' : d.balance_source] || ''} onClick={go('aging')} />
        </> : <Tile label="AR / AP" value="Cash books" sub={co.short + ' is kept on the cash basis: no customer or vendor balances.'} />}
        <Tile label="Statements reconciled" value={rec ? recDone + ' of ' + rec.length : (rd ? (recGap ? 'Gaps' : 'See list') : '…')} tone={rd ? (recGap ? C.gap : C.check) : null}
          sub={rec ? 'account-months recorded (Wave archive)' : (recItems[0] ? recItems[0].text.substring(0, 90) + (recItems[0].text.length > 90 ? '…' : '') : 'Bank statements & reconciliation')} onClick={go('statements')} />
        <Tile label={'Readiness ' + (rd ? rd.year : '')} value={rd ? (rd.gaps ? rd.gaps + ' gaps' : 'No gaps') : '…'} tone={rd ? (rd.gaps ? C.gap : C.ok) : null} sub={rd ? rd.items.filter(function (i) { return i.level === 'check'; }).length + ' checks to confirm' : 'reading…'} onClick={go('readiness')} />
      </div>}
      {can('statements') && <PortalReconBoard key={company} company={company} yearPeriod={yp} onOpen={open} />}
      <div style={Object.assign({}, panel, { padding: '12px 14px' })}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>Readiness for {yp ? yp.from + ' to ' + yp.to : ''}</h3>
          {can('readiness') && <button type="button" style={Object.assign({}, ctl, { marginLeft: 'auto', padding: '4px 10px', fontSize: 13 })} onClick={function () { open('readiness'); }}>Full check, Excel and PDF →</button>}
        </div>
        {readyErr && <div role="alert" style={{ color: '#fca5a5' }}>{readyErr}</div>}
        {!rd && !readyErr && <div style={{ color: C.dim }}>Reading the readiness check… (it reads the whole year, so it can take a little while)</div>}
        {rd && <Readiness d={rd} compact onOpen={open} canOpen={can} />}
      </div>
    </div>
  );
}
