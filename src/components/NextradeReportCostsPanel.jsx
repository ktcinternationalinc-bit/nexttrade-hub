'use client';

import React, { useCallback, useState } from 'react';
import { X } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import NextradeCostMappingPanel from './NextradeCostMappingPanel';
import NextradeCostMatchPanel from './NextradeCostMatchPanel';
import styles from './ProfitabilityCashFlowTab.module.css';

export default function NextradeReportCostsPanel({ userId, from, to, active, scopeKey, canManage, onSaved, onOpenCostGroup, onClose }) {
  const [view, setView] = useState('groups');
  const request = useCallback(async (endpoint, payload, signal) => {
    const response = await hubFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, user_id: userId }), signal });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) throw Object.assign(new Error(body?.error || `Cost request failed (HTTP ${response.status}).`), { status: response.status });
    return body;
  }, [userId]);
  const mappingRequest = useCallback((payload, signal) => request('/api/accounting/nextrade-cost-mapping', payload, signal), [request]);
  const matchRequest = useCallback((payload, signal) => request('/api/accounting/nextrade-cost-match', payload, signal), [request]);
  if (!active) return null;
  return <section className={styles.band} aria-label="Nextrade product costs">
    <header className={styles.header}><div><h3>Nextrade product costs</h3><p className={styles.meta}>{from} to {to}</p></div>
      <button type="button" className={styles.iconButton} aria-label="Close Nextrade product costs" title="Close Nextrade product costs" onClick={onClose}><X size={18} /></button>
    </header>
    <div className={styles.tabs} role="group" aria-label="Nextrade cost source">
      <button type="button" aria-pressed={view === 'groups'} onClick={() => setView('groups')}>Product groups and rates</button>
      <button type="button" aria-pressed={view === 'bills'} onClick={() => setView('bills')}>Exact supplier bill allocations</button>
    </div>
    <div hidden={view !== 'groups'}><NextradeCostMappingPanel request={mappingRequest} from={from} to={to} active={active && view === 'groups'}
      scopeKey={scopeKey} canManage={canManage} onSaved={onSaved} onOpenCostGroup={onOpenCostGroup} /></div>
    {view === 'bills' && <NextradeCostMatchPanel request={matchRequest} from={from} to={to} active={active} scopeKey={scopeKey} canManage={canManage} onSaved={onSaved} />}
  </section>;
}
