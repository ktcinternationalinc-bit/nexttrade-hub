'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { indexReportSelections, resolveReportSelection, selectionScopeKey, reportSelectionKeys } from '../lib/profitability-report-selections';
import { sourceLabel } from '../lib/profitability-cash-drilldown';
import styles from './ProfitabilityCashFlowTab.module.css';

export function reviewSourceAmounts(row, view, kind = 'expense') {
  const original = Object.hasOwn(row, 'source_amount_cents') ? row.source_amount_cents : Object.hasOwn(row, 'original_expense_cents') ? row.original_expense_cents : row.cents;
  const amount = kind === 'income' ? row.management_income_cents : view === 'cash' ? row.management_expense_cents : row.cents;
  return { original, counted: Object.hasOwn(row, 'report_contribution_cents') ? row.report_contribution_cents : row.included === false ? 0 : row.included === true ? amount : null };
}

export function reviewTreatment(row) {
  if (row.included === true) return row.unvalidated_bill ? 'Included provisionally / unvalidated bill' : row.source_treatment === 'ktc_preferred' ? 'Counted / KTC preferred source' : row.source_treatment === 'incremental_nexttrade' ? 'Counted / incremental Nextrade' : 'Counted';
  if (row.report_excluded === true || row.linked_report_excluded === true) return 'User excluded';
  if (row.source_treatment === 'already_ktc') return 'Duplicate source / KTC covered';
  if (row.source_treatment === 'already_order_cost' || row.order_cost_references?.length) return 'Order-cost overlap';
  if (row.source_treatment === 'review') return 'Requires review';
  const reason = [row.source_reason, row.reason, row.selection_reason].filter(Boolean).join(' ');
  if (row.status === 'duplicate' || /duplicate|already counted in KTC|covered by KTC/i.test(reason)) return 'Duplicate source';
  if (/review|pending|missing|unverified|unresolved|disputed|not verified/i.test(reason)) return 'Requires review';
  if (/option off|report settings/i.test(reason)) return 'Report option off';
  return row.included === false ? 'Other source exclusion' : 'Treatment not supplied';
}

function reviewAmountTotal(values, currency) {
  const known = values.filter(Number.isSafeInteger);
  const unknown = values.length - known.length;
  const format = amount => {
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount / 100); }
    catch { return `${(amount / 100).toFixed(2)} ${currency || 'Currency not supplied'}`; }
  };
  const subtotal = known.reduce((sum, amount) => sum + amount, 0);
  if (!Number.isSafeInteger(subtotal)) return 'Not available';
  return unknown ? `Not available (${known.length ? `known subtotal ${format(subtotal)}; ` : ''}${unknown} unknown)` : format(subtotal);
}

export function ReviewGroupSummary({ rows, view, kind = 'expense', company, currency }) {
  const amounts = rows.map(row => reviewSourceAmounts(row, view, kind));
  const unvalidated = view === 'profitability' ? rows.filter(row => row.included === true && row.unvalidated_bill) : [];
  const excluded = new Map();
  rows.filter(row => row.included !== true).forEach(row => {
    const reason = reviewTreatment(row);
    excluded.set(reason, (excluded.get(reason) || 0) + 1);
  });
  const countedLabel = company === 'NextTrade' && view === 'profitability' && kind === 'expense' ? 'Incremental Nextrade counted' : `${company === 'NextTrade' ? 'Nextrade' : company || 'Source'} counted`;
  return <>
    <small>Original source amounts (before overlap adjustments): {reviewAmountTotal(amounts.map(amount => amount.original), currency)}</small>
    <small>{countedLabel} in loaded report: {reviewAmountTotal(amounts.map(amount => amount.counted), currency)}</small>
    {rows.some(row => Object.hasOwn(row, 'ktc_covered_cents') && row.ktc_covered_cents !== 0) && <small>KTC-covered source portion: {reviewAmountTotal(rows.filter(row => Object.hasOwn(row, 'ktc_covered_cents')).map(row => row.ktc_covered_cents), currency)}</small>}
    {rows.some(row => Object.hasOwn(row, 'nexttrade_product_cost_consumed_cents') && row.nexttrade_product_cost_consumed_cents !== 0) && <small>Allocated to Nextrade product costs: {reviewAmountTotal(rows.filter(row => Object.hasOwn(row, 'nexttrade_product_cost_consumed_cents')).map(row => row.nexttrade_product_cost_consumed_cents), currency)}</small>}
    {unvalidated.length > 0 && <small>Includes {unvalidated.length} unvalidated bills / Counted provisionally: {reviewAmountTotal(unvalidated.map(row => reviewSourceAmounts(row, view, kind).counted), currency)}</small>}
    {excluded.size > 0 && <small>Not counted: {[...excluded].map(([reason, count]) => `${reason}: ${count}`).join(' / ')}</small>}
  </>;
}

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
    return row.report_selected === true || (row.report_selected !== false && row.report_excluded !== true && eligibleRow(row));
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
    {[...groups.values()].sort((a, b) => String(a.month || '').localeCompare(String(b.month || '')) || a.label.localeCompare(b.label) || String(a.currency).localeCompare(String(b.currency)) || Number(b.company === 'KTC') - Number(a.company === 'KTC') || String(a.company).localeCompare(String(b.company))).map(group => {
      const eligible = group.rows.filter(eligibleRow);
      const count = eligible.filter(selected).length;
      return <ExpenseGroup key={group.key}
        title={<span>{group.company} / {group.month} / {group.label}<ReviewGroupSummary rows={group.rows} view={view} kind={noun} company={group.company} currency={group.currency} /><small>{group.rows.length} records / {count} of {eligible.length} eligible selected</small></span>}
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
