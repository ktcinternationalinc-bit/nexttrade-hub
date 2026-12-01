'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { indexReportSelections, resolveReportSelection, selectionScopeKey, reportSelectionKeys } from '../lib/profitability-report-selections';
import { sourceLabel } from '../lib/profitability-cash-drilldown';
import styles from './ProfitabilityCashFlowTab.module.css';

function ExpenseGroup({ title, control, children }) {
  const [open, setOpen] = useState(false);
  return <details className={styles.expenseGroup} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className={styles.expenseGroupHeader}>{title}{control}</summary>
    {open && children}
  </details>;
}

export default function ProfitabilityExpenseSelection({ report, view, userId, stale, externalStale, busy, active, renderRows, onChanged, onBusyChange, onSavedDocument, focus, kind = 'expense' }) {
  const income = kind === 'income';
  const noun = income ? 'income' : 'expense';
  const label = income ? 'Income' : 'Expense';
  const monthLabel = income ? 'Income month' : 'Selection month';
  const selectionRows = report[view]?.[income ? 'incomeSelectionRows' : 'expenseSelectionRows'];
  const rows = Array.isArray(selectionRows) ? selectionRows : [];
  const [month, setMonth] = useState('');
  const [grouping, setGrouping] = useState('category');
  const [company, setCompany] = useState('all');
  const [saved, setSaved] = useState(new Map());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const review = useRef(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; onBusyChange(false); }; }, [onBusyChange]);
  const preferences = useMemo(() => indexReportSelections(report.selection_preferences), [report.selection_preferences]);
  const currentPreferences = indexReportSelections([...preferences.values(), ...saved.values()]);
  const months = [...new Set(rows.map(row => row.month).filter(value => /^\d{4}-\d{2}$/.test(value)))].sort();
  const canManage = report.can_manage_selections === true && Array.isArray(report.selection_preferences);
  const locked = !active || busy || saving || !!error || externalStale || (stale && saved.size === 0);
  const editable = canManage && !locked;
  useEffect(() => {
    if (!focus) return;
    setMonth(focus.month || '');
    setCompany(focus.company || 'all');
    review.current?.scrollIntoView({ block: 'start' });
    review.current?.focus({ preventScroll: true });
  }, [focus]);
  const eligibleRow = row => row.selection_eligible === true && !!row.id && !(view === 'cash' && row.credit_card);
  function selected(row) {
    const scope = { basis: view, month: row.month, currency: row.currency, ...reportSelectionKeys(row) };
    if (row.selection_eligible === true && currentPreferences.has(selectionScopeKey(scope))) return resolveReportSelection(currentPreferences, scope).included;
    return row.report_selected === true;
  }
  const groups = new Map();
  rows.filter(row => (!month || row.month === month) && (company === 'all' || row.company === company)).forEach(row => {
    const category = row.category || '';
    const label = grouping === 'category' ? sourceLabel(category || 'Uncategorized') : row.account_label || row.account_id || 'Account not supplied';
    const key = JSON.stringify([noun, row.company, row.month, row.currency, grouping === 'category' ? category : row.account_id || label]);
    if (!groups.has(key)) groups.set(key, { key, label, category, company: row.company, selectionCategory: reportSelectionKeys(row).category, month: row.month, currency: row.currency, rows: [] });
    groups.get(key).rows.push(row);
  });
  async function save(decisionKind, key, included, scope) {
    if (!editable || pending.current || (month && scope.month !== month) || !months.includes(scope.month) || !selectionScopeKey({ ...scope, basis: view })) return;
    const scopeKey = selectionScopeKey({ ...scope, basis: view });
    const previous = currentPreferences.get(scopeKey);
    const request = { action: 'set', user_id: userId, basis: view, month: scope.month, currency: scope.currency, kind: decisionKind, key, included, revision: previous?.revision ?? 0 };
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
      const choice = document?.decisions?.[decisionKind === 'category' ? 'categories' : 'items']?.[key];
      if (selectionScopeKey(document) !== scopeKey || document?.company_id !== 'KTC' || document?.revision !== request.revision + 1
        || choice?.included !== included || choice?.revision !== document.revision || !indexReportSelections([document]).has(scopeKey)) {
        throw new Error('The server did not confirm this selection.');
      }
      if (mounted.current) {
        setSaved(previousSaved => new Map(previousSaved).set(scopeKey, document));
        onSavedDocument?.(document);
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
      <select aria-label={`Include ${noun} ${row.id}`} value={selected(row) ? 'include' : 'exclude'} disabled={!editable || !eligible}
        onChange={event => save('item', reportSelectionKeys(row).id, event.target.value === 'include', row)}>
        <option value="include">Include</option><option value="exclude">Exclude</option>
      </select>
      <span>{!eligible ? 'Not eligible' : selected(row) ? 'Included' : 'Excluded'}<small>{view === 'cash' && row.credit_card ? 'Card activity; no cash movement effect' : row.selection_reason || row.month}</small></span>
    </label>;
  }
  return <section ref={review} tabIndex={-1} className={styles.band} aria-label={`${label} review`}>
    <h3>KTC and Nextrade {noun} review</h3>
    <p className={styles.meta}>Shared management selections / Source books unchanged</p>
    <div className={styles.controls}>
      <label>Company<select aria-label={`${label} company`} value={company} disabled={saving} onChange={event => setCompany(event.target.value)}>
        <option value="all">KTC and Nextrade</option><option value="KTC">KTC</option><option value="NextTrade">Nextrade</option>
      </select></label>
      <label>{monthLabel}<select aria-label={monthLabel} value={month} disabled={saving} onChange={event => setMonth(event.target.value)}>
        <option value="">All months</option>{months.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>{label} grouping<select aria-label={`${label} grouping`} value={grouping} disabled={saving} onChange={event => setGrouping(event.target.value)}>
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
      const amounts = counted.map(row => income ? row.management_income_cents : view === 'cash' ? row.management_expense_cents : row.cents);
      const total = amounts.every(Number.isSafeInteger) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: group.currency }).format(amounts.reduce((n, amount) => n + amount, 0) / 100) : 'Not available';
      return <ExpenseGroup key={group.key}
        title={<span>{group.company} / {group.month} / {group.label}<small>In loaded report: {total} / {group.rows.length} records / {count} of {eligible.length} eligible selected</small></span>}
        control={grouping === 'category' && <label className={styles.expenseChoice} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
            <select aria-label={`Include ${income ? 'income ' : ''}category ${group.company === 'NextTrade' ? 'NextTrade ' : ''}${group.category} ${group.month} ${group.currency}`} value={count === eligible.length && count > 0 ? 'include' : count > 0 ? 'mixed' : 'exclude'} disabled={!editable || !eligible.length || !group.category}
              onChange={event => save('category', group.selectionCategory, event.target.value === 'include', group)}>
              <option value="include">Include category</option><option value="exclude">Exclude category</option><option value="mixed" disabled>Mixed</option>
            </select>
          </label>}>
        {renderRows(group.rows, itemControl)}
      </ExpenseGroup>;
    })}
    {!groups.size && <p className={styles.empty}>No {noun} review records returned for this scope.</p>}
  </section>;
}
