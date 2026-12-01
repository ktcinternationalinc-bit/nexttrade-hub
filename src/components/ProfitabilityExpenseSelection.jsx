'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { indexReportSelections, resolveReportSelection, selectionScopeKey, reportSelectionKeys } from '../lib/profitability-report-selections';
import { sourceLabel } from '../lib/profitability-cash-drilldown';
import styles from './ProfitabilityCashFlowTab.module.css';

function SelectionCheckbox({ mixed = false, ...props }) {
  const input = useRef(null);
  useEffect(() => { if (input.current) input.current.indeterminate = mixed; }, [mixed]);
  return <input {...props} ref={input} type="checkbox" aria-checked={mixed ? 'mixed' : props.checked} />;
}

function ExpenseGroup({ title, control, children }) {
  const [open, setOpen] = useState(false);
  return <details className={styles.expenseGroup} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className={styles.expenseGroupHeader}>{title}{control}</summary>
    {open && children}
  </details>;
}

export default function ProfitabilityExpenseSelection({ report, view, userId, stale, externalStale, busy, active, renderRows, onChanged, onBusyChange }) {
  const rows = Array.isArray(report[view]?.expenseSelectionRows) ? report[view].expenseSelectionRows : [];
  const [month, setMonth] = useState('');
  const [grouping, setGrouping] = useState('category');
  const [company, setCompany] = useState('all');
  const [saved, setSaved] = useState(new Map());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; onBusyChange(false); }; }, [onBusyChange]);
  const preferences = useMemo(() => indexReportSelections(report.selection_preferences), [report.selection_preferences]);
  const months = [...new Set(rows.map(row => row.month).filter(value => /^\d{4}-\d{2}$/.test(value)))].sort();
  const canManage = report.can_manage_selections === true && Array.isArray(report.selection_preferences);
  const locked = !active || busy || saving || !!error || externalStale || (stale && saved.size === 0);
  const editable = canManage && !!month && months.includes(month) && !locked;
  const eligibleRow = row => row.selection_eligible === true && !!row.id && !(view === 'cash' && row.credit_card);
  function selected(row) {
    const scope = { basis: view, month: row.month, currency: row.currency, ...reportSelectionKeys(row) };
    if (row.selection_eligible === true && saved.has(selectionScopeKey(scope))) return resolveReportSelection(saved, scope).included;
    return row.report_selected === true;
  }
  const groups = new Map();
  rows.filter(row => (!month || row.month === month) && (company === 'all' || row.company === company)).forEach(row => {
    const category = row.category || '';
    const label = grouping === 'category' ? sourceLabel(category || 'Uncategorized') : row.account_label || row.account_id || 'Account not supplied';
    const key = JSON.stringify([row.company, row.month, row.currency, grouping === 'category' ? category : row.account_id || label]);
    if (!groups.has(key)) groups.set(key, { key, label, category, company: row.company, selectionCategory: reportSelectionKeys(row).category, month: row.month, currency: row.currency, rows: [] });
    groups.get(key).rows.push(row);
  });
  async function save(kind, key, included, scope) {
    if (!editable || pending.current || scope.month !== month || !selectionScopeKey({ ...scope, basis: view })) return;
    const scopeKey = selectionScopeKey({ ...scope, basis: view });
    const previous = saved.get(scopeKey) || preferences.get(scopeKey);
    const request = { action: 'set', user_id: userId, basis: view, month, currency: scope.currency, kind, key, included, revision: previous?.revision ?? 0 };
    pending.current = true;
    setSaving(true);
    setMessage('');
    onBusyChange(true);
    try {
      const response = await hubFetch('/api/accounting/profitability-report-selections', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) throw new Error(typeof body?.error === 'string' ? body.error : `Selection could not be confirmed (HTTP ${response.status}).`);
      const document = body.row;
      const choice = document?.decisions?.[kind === 'category' ? 'categories' : 'items']?.[key];
      if (selectionScopeKey(document) !== scopeKey || document?.company_id !== 'KTC' || document?.revision !== request.revision + 1
        || choice?.included !== included || choice?.revision !== document.revision || !indexReportSelections([document]).has(scopeKey)) {
        throw new Error('The server did not confirm this selection.');
      }
      if (mounted.current) {
        setSaved(previousSaved => new Map(previousSaved).set(scopeKey, document));
        setMessage('Selection saved. Report totals await refresh.');
      }
      onChanged(scope.month + '-01');
    } catch (failure) {
      if (mounted.current) setError(`${failure.message || 'Selection could not be saved.'} Refresh report before retrying.`);
      onChanged(scope.month + '-01');
    } finally {
      pending.current = false;
      if (mounted.current) setSaving(false);
      onBusyChange(false);
    }
  }
  function itemControl(row) {
    const eligible = eligibleRow(row);
    return <label className={styles.expenseChoice}>
      <SelectionCheckbox aria-label={`Include expense ${row.id}`} checked={selected(row)} disabled={!editable || !eligible}
        onChange={event => save('item', reportSelectionKeys(row).id, event.target.checked, row)} />
      <span>{!eligible ? 'Not eligible' : selected(row) ? 'Selected' : 'Excluded'}<small>{view === 'cash' && row.credit_card ? 'Card activity; no cash movement effect' : row.selection_reason || (!month ? 'Full-period review' : '')}</small></span>
    </label>;
  }
  return <section className={styles.band} aria-label="Expense review">
    <h3>KTC and Nextrade expense review</h3>
    <p className={styles.meta}>Shared management selections / Source books unchanged</p>
    <div className={styles.controls}>
      <label>Company<select aria-label="Expense company" value={company} disabled={saving} onChange={event => setCompany(event.target.value)}>
        <option value="all">KTC and Nextrade</option><option value="KTC">KTC</option><option value="NextTrade">Nextrade</option>
      </select></label>
      <label>Selection month<select aria-label="Selection month" value={month} disabled={saving} onChange={event => setMonth(event.target.value)}>
        <option value="">Full period (review only)</option>{months.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>Expense grouping<select aria-label="Expense grouping" value={grouping} disabled={saving} onChange={event => setGrouping(event.target.value)}>
        <option value="category">Category</option><option value="account">Account</option>
      </select></label>
    </div>
    {!canManage && <p className={styles.meta}>Report selections are read-only.</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {(saving || message) && <p className={styles.meta} role="status">{saving ? 'Saving report selection...' : message}</p>}
    {[...groups.values()].map(group => {
      const eligible = group.rows.filter(eligibleRow);
      const count = eligible.filter(selected).length;
      const counted = group.rows.filter(row => row.included);
      const amounts = counted.map(row => view === 'cash' ? row.management_expense_cents : row.cents);
      const total = amounts.every(Number.isSafeInteger) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: group.currency }).format(amounts.reduce((n, amount) => n + amount, 0) / 100) : 'Not available';
      return <ExpenseGroup key={group.key}
        title={<span>{group.company} / {group.month} / {group.label}<small>In loaded report: {total} / {group.rows.length} records / {count} of {eligible.length} eligible selected</small></span>}
        control={grouping === 'category' && <label className={styles.expenseChoice} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
            <SelectionCheckbox aria-label={`Include category ${group.company === 'NextTrade' ? 'NextTrade ' : ''}${group.category} ${group.month} ${group.currency}`} checked={eligible.length > 0 && count === eligible.length}
              mixed={count > 0 && count < eligible.length} disabled={!editable || !eligible.length || !group.category}
              onChange={event => save('category', group.selectionCategory, event.target.checked, group)} />Entire category
          </label>}>
        {renderRows(group.rows, itemControl)}
      </ExpenseGroup>;
    })}
    {!groups.size && <p className={styles.empty}>No expense review records returned for this scope.</p>}
  </section>;
}
