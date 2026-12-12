'use client';
// Accounting portal — History: the archived books kept in the Hub (KTC Wave, Nextrade QuickBooks and Wave, RTM Wave), one book at a
// time, never added together. The existing panel (KtcWaveArchivePanel: by category → the lines, P&L, Balance Sheet, Trial Balance,
// General Ledger, saved files) is mounted as it is — its server checks every request per company and payroll — and restyled here to
// the portal's sharp black look (the panel itself keeps its light look where the super admin uses it elsewhere in the Hub).
import React from 'react';
import KtcWaveArchivePanel from '../KtcWaveArchivePanel';
import { THEME } from './portal-theme';

var C = THEME;
var CSS = [
  '.tp-history{color:' + C.text + ';font-size:14px}',
  '.tp-history .bg-white{background:' + C.panel + ' !important}',
  '.tp-history .rounded-xl,.tp-history .rounded{border-radius:0 !important}',
  '.tp-history .border,.tp-history .border-b,.tp-history .border-slate-200,.tp-history .border-slate-300,.tp-history .border-slate-100,.tp-history .border-sky-200,.tp-history .border-sky-600{border-color:' + C.line + ' !important}',
  '.tp-history .text-slate-500{color:' + C.dim + ' !important}',
  '.tp-history .text-sky-700,.tp-history .text-sky-800{color:#93c5fd !important}',
  '.tp-history .bg-sky-700{background:' + C.text + ' !important;color:#000 !important;border-color:' + C.text + ' !important}',
  '.tp-history .bg-sky-50,.tp-history .hover\\:bg-sky-50:hover{background:#101827 !important}',
  '.tp-history .bg-rose-50{background:' + C.gap + ' !important;color:#fff !important;border-color:' + C.gap + ' !important}',
  '.tp-history .text-rose-800{color:#fff !important}',
  '.tp-history .text-amber-800{color:#fcd34d !important}',
  '.tp-history .text-emerald-700{color:#4ade80 !important}',
  '.tp-history .text-rose-700{color:#f87171 !important}',
  '.tp-history select,.tp-history input,.tp-history button{background:#111;color:' + C.text + ';border-color:' + C.line + ';color-scheme:dark;font-family:inherit}',
  '.tp-history button.bg-sky-700{background:' + C.text + ' !important;color:#000 !important}',
  '.tp-history table{font-size:13px}',
  '.tp-history td.text-right,.tp-history th.text-right{font-variant-numeric:tabular-nums}',
  '.tp-history p:has(> a[href="/tax-pack"]){display:none}',
].join('\n');

// props: books (the archived books the server opens for this person)
export default function PortalHistory(props) {
  var histBooks = props.books;
  return <div>
    <h2 style={{ fontSize: 20, margin: '0 0 4px' }}>Archived books</h2>
    <div style={{ color: C.dim, fontSize: 14, marginBottom: 12 }}>The old books, kept in the Hub. Each book is the record up to its last day; the Hub is the book after it, so no day is counted twice. Pick a book, then a category to see its lines.</div>
    <style>{CSS}</style>
    <div className="tp-history"><KtcWaveArchivePanel picker books={histBooks} /></div>
  </div>;
}
