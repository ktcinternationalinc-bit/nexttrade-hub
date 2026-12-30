'use client';
// The old / new switch for Invoices and the Accounting dashboard (Max 30 Dec 2026: "put it on for me only ... so I can go
// from the old to the new like we did for the other one"). SUPER ADMIN ONLY.
//
// AccountingTab mounts these two in the place of the two old screens. For everybody who is not the super admin each one IS
// the old screen: the same component with the same props, and no switch is drawn. The super admin gets a bar on top with one
// button; the choice is kept in that browser (src/lib/new-screens.js) and changes both screens together.
import React from 'react';
import AccountingDashboard from './AccountingDashboard';
import AccountingInvoicesTab from './AccountingInvoicesTab';
import InvoicesProTab from './InvoicesProTab';
import UsaOverviewTab from './UsaOverviewTab';
import { writeNewScreens } from '../lib/new-screens';
import { useNewScreens } from '../lib/use-new-screens';

function superOf(props) { return props.isSuperAdmin === true || !!(props.userProfile && props.userProfile.role === 'super_admin'); }

export function NewScreenBar(p) {
  return <div data-new-screens-bar={p.on ? 'new' : 'old'} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', margin: '12px 12px 0', padding: '8px 12px', background: '#000000', border: '1px solid #f5b800', borderRadius: 2, color: '#ffffff' }}>
    <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.06em', background: '#f5b800', color: '#1a1203', padding: '2px 6px', borderRadius: 2, whiteSpace: 'nowrap' }}>TRY-OUT · ONLY YOU</span>
    <span style={{ fontSize: 13, color: '#c9d2dc', flex: '1 1 260px' }}>{p.on ? 'This is the new ' + p.what + '.' : 'This is the old ' + p.what + '.'} One switch for Invoices and the Accounting dashboard. Nobody else sees it.</span>
    <button type="button" data-new-screens-switch="1" onClick={function () { writeNewScreens(!p.on); }}
      title={p.on ? 'Go back to the old Invoices and the old Accounting dashboard. Remembered on this computer.' : 'Use the new Invoices and the new USA overview. Remembered on this computer.'}
      style={{ minHeight: 34, padding: '6px 14px', fontSize: 13, fontWeight: 800, borderRadius: 2, cursor: 'pointer', whiteSpace: 'nowrap', background: p.on ? '#000000' : '#f5b800', color: p.on ? '#f5b800' : '#1a1203', border: '1px solid #f5b800' }}>
      {p.on ? '↺ Back to the old ' + p.what : '★ Use the new ' + p.what}</button>
  </div>;
}

// Accounting → Dashboard. onGoNew = AccountingTab's jump to another screen (Books' buttons on the new page use it)
export function DashboardScreen(props) {
  var isSuper = superOf(props); var on = useNewScreens(isSuper);
  var old = Object.assign({}, props); delete old.onGoNew;
  if (!isSuper) { return <AccountingDashboard {...old} />; }
  return <div>
    <NewScreenBar on={on} what="dashboard" />
    {on ? <UsaOverviewTab {...old} onGo={props.onGoNew} /> : <AccountingDashboard {...old} />}
  </div>;
}

// Accounting → Invoices. onGoNew = AccountingTab's jump to another screen (the new screen needs it; the old one never had it)
export function InvoicesScreen(props) {
  var isSuper = superOf(props); var on = useNewScreens(isSuper);
  var old = Object.assign({}, props); delete old.onGoNew;
  if (!isSuper) { return <AccountingInvoicesTab {...old} />; }
  return <div>
    <NewScreenBar on={on} what="Invoices" />
    {on ? <InvoicesProTab {...old} onGo={props.onGoNew} /> : <AccountingInvoicesTab {...old} />}
  </div>;
}
