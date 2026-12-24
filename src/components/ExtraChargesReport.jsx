'use client';
// v55.83-AJH — (1) the list of validated bills above their estimate that nobody answered yet, in Bills; (2) the one line in the profit
// report: what the extras came to and who paid them. Information only: every bill is already in the shipping cost, so profit never changes.
import React, { useState, useEffect } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { centsText } from '../lib/bill-extra';
import { niceDate } from '../lib/audit-words';
import css from './BillCard.module.css';

export function waitingForAnswer(bills) {
  return (bills || []).filter(function (b) { return b.record_status === 'active' && b.validation_status === 'validated' && b.extra && !b.extra.answer; })
    .sort(function (a, b) { return b.extra.extraCents - a.extra.extraCents || String(a.bill_date || '').localeCompare(String(b.bill_date || '')); });
}

// props: bills (the Bills list), ready, onOpen(bill), canManage
export function ExtraAnswersList(p) {
  var rows = p.ready ? waitingForAnswer(p.bills) : [];
  if (!rows.length) { return null; }
  var sum = rows.reduce(function (a, b) { return a + b.extra.extraCents; }, 0);
  return <details open={rows.length <= 5} className={css.list} data-testid="extra-list">
    <summary>{'Who paid the extra? ' + rows.length + (rows.length === 1 ? ' bill' : ' bills') + ' to answer'}<span>{centsText(sum) + ' above the estimates'}</span></summary>
    <ul className={css.rows}>
      <li data-head="true"><span>Vendor and bill</span><span>Release</span><span>Bill date</span><span className={css.num}>Estimate</span><span className={css.num}>Bill</span><span className={css.num}>Extra</span><span /></li>
      {rows.map(function (b) {
        return <li key={b.id}><span><b>{b.vendor_name}</b>{' ' + (b.bill_number || '(no number)')}</span><span className={css.hideSmall}>{b.shipment_release || b.release_number || '—'}</span><span className={css.hideSmall}>{b.bill_date ? niceDate(b.bill_date) : '—'}</span>
          <span className={css.num + ' ' + css.hideSmall}>{centsText(b.extra.estimateCents)}</span><span className={css.num + ' ' + css.hideSmall}>{centsText(b.extra.billCents)}</span><span className={css.num + ' ' + css.extra}>{centsText(b.extra.extraCents)}</span>
          <button type="button" className={css.button} onClick={function () { p.onOpen(b); setTimeout(function () { var el = document.querySelector('[data-testid="bill-card"]'); if (el && el.scrollIntoView) { el.scrollIntoView({ block: 'start' }); } }, 500); }}>{p.canManage ? 'Answer' : 'Open'}</button></li>;
      })}
    </ul>
  </details>;
}

// props: from, to (the dates of the report on screen, '' = no limit); loaded = the report's own data: each time the report is read again
// (also by itself, when somebody answers or changes an answer) this line is read again. The figures stay on screen until the new ones are here.
export default function ExtraReportLine(p) {
  var s = useState(null); var d = s[0]; var setD = s[1];
  useEffect(function () { setD(null); }, [p.from, p.to, p.userId]); // other dates: never the old figures under them
  useEffect(function () {
    var live = true;
    hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'extras_summary', user_id: p.userId, from: p.from || null, to: p.to || null }) })
      .then(function (r) { return r.json().then(function (j) { return r.status === 403 ? { hidden: true } : j; }); })
      .catch(function () { return { ok: false }; })
      .then(function (j) { if (live) { setD(j); } });
    return function () { live = false; };
  }, [p.from, p.to, p.userId, p.loaded]);
  if (!d || d.hidden || (d.ok && !d.ready && !d.error)) { return null; } // still loading, no right to see bill totals, or not switched on
  if (!d.ok || d.error) { return <div className={css.report} data-testid="extra-report"><div><b>Extra shipping charges</b>Could not be read. The report itself is not affected.</div></div>; }
  var t = d.summary;
  if (!t.bills) { return null; }
  return <div className={css.report} data-testid="extra-report">
    <div><b>Extra shipping charges</b>{t.bills + (t.bills === 1 ? ' bill' : ' bills') + ' above the estimate, ' + centsText(t.total) + ' in all, by bill date. Already in the shipping cost, so this does not change the profit.'}</div>
    <div>Charged to customers<strong>{centsText(t.customer)}</strong></div>
    <div>KTC paid<strong>{centsText(t.ktc)}</strong></div>
    <div>Not answered yet<strong>{centsText(t.open)}</strong>{t.open_bills ? t.open_bills + (t.open_bills === 1 ? ' bill' : ' bills') + ', in Bills' : 'All answered'}</div>
  </div>;
}
