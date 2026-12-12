'use client';
// PLACEHOLDER (portal shell). The Data build replaces this file at merge with the real "Transactions" section, fed by
// /api/accounting/accountant. Props: { company: 'ktc'|'nextrade'|'rtm', from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', scope (the accountant route's
// { action: 'scope' } answer), theme (the portal colours) }.
import React from 'react';

export default function PortalTransactions(props) {
  var t = (props && props.theme) || { panel: '#0b0b0b', line: '#262626', text: '#f5f5f5', dim: '#a3a3a3' };
  return (
    <div data-portal-section="PortalTransactions" style={{ background: t.panel, border: '1px solid ' + t.line, color: t.text, padding: '14px 16px', fontSize: 14 }}>
      <strong>Transactions</strong>
      <div style={{ color: t.dim, marginTop: 4 }}>Loading this section… ({props && props.company ? String(props.company).toUpperCase() : ''} {props && props.from ? props.from + ' to ' + props.to : ''})</div>
    </div>
  );
}
