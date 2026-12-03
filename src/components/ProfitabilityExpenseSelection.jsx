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
  if (row.inactive_bill) return 'Inactive bill';
  if (row.status === 'disputed_bill') return 'Disputed bill';
  if (row.status === 'rtm_funded_bill') return 'Covered within the linked RTM bill';
  if (row.sourceType === 'rtm_payment_explanation') {
    if (row.bill_id && row.reduces_professional_fees !== true) return 'Linked bill leaves Professional Fees in place';
    if (row.status === 'approved_payment_pending') return 'Linked bill / payment pending';
    return row.bill_id ? 'Linked bill payment' : 'Wire reconciliation';
  }
  if (row.included === true && row.selection_can_override && row.selection_choice === 'item') return row.unvalidated_bill ? 'Included by override / unvalidated bill' : 'Included by transaction override';
  if (row.included === true) return row.unvalidated_bill ? 'Included provisionally / unvalidated bill' : row.source_treatment === 'ktc_preferred' ? 'Counted / KTC preferred source' : row.source_treatment === 'incremental_nexttrade' ? 'Counted / incremental Nextrade' : 'Counted';
  if (row.report_excluded === true || row.linked_report_excluded === true) return 'User excluded';
  if (row.source_treatment === 'already_ktc') return 'Duplicate source / KTC covered';
  if (row.source_treatment === 'already_order_cost' || row.order_cost_references?.length) return 'Order-cost overlap';
  if (row.source_treatment === 'review') return 'Requires review';
  const reason = [row.source_reason, row.reason, row.selection_reason].filter(Boolean).join(' ');
  if (row.status === 'duplicate' || /duplicate|already counted in KTC|covered by KTC/i.test(reason)) return 'Duplicate source';
  if (/possible order cost overlap|shipment overlap/i.test(reason)) return 'Possible order-cost overlap';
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

function isCoveredFeeRecord(row) {
  return row.status === 'rtm_funded_bill' || row.sourceType === 'rtm_payment_explanation'
    && row.reduces_professional_fees === true;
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

export default function ProfitabilityExpenseSelection({ report, view, userId, stale, externalStale, busy, active, renderRows, onChanged, onBusyChange, onSavedDocument, focus, kind = 'expense', onRefresh, loadedAt, renderTotal }) {
  const income = kind === 'income';
  const profitability = view === 'profitability' && !income;
  const noun = income ? 'income' : 'expense';
  const label = income ? 'Income' : 'Expense';
  const monthLabel = income ? 'Income month' : 'Selection month';
  const selectionRows = report[view]?.[income ? 'incomeSelectionRows' : 'expenseSelectionRows'];
  const rows = useMemo(() => Array.isArray(selectionRows) ? selectionRows.filter(row => !row.inactive_bill) : [], [selectionRows]);
  const [month, setMonth] = useState('');
  const [grouping, setGrouping] = useState('category');
  const [company, setCompany] = useState('all');
  const [treatment, setTreatment] = useState('all');
  const [saved, setSaved] = useState(new Map());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const mounted = useRef(true);
  const panel = useRef(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; onBusyChange(false); }; }, [onBusyChange]);
  useEffect(() => {
    if (!focus) return;
    setCompany(focus.company || 'all');
    setMonth(focus.month || '');
    setTreatment('all');
    panel.current?.scrollIntoView({ block: 'start' });
    panel.current?.focus({ preventScroll: true });
  }, [focus]);
  useEffect(() => {
    setSaved(new Map());
    setError('');
    setMessage('');
  }, [loadedAt]);
  const preferences = useMemo(() => indexReportSelections(report.selection_preferences), [report.selection_preferences]);
  const currentPreferences = indexReportSelections([...preferences.values(), ...saved.values()]);
  const months = [...new Set(rows.map(row => row.month).filter(value => /^\d{4}-\d{2}$/.test(value)))].sort();
  const canManage = report.can_manage_selections === true && Array.isArray(report.selection_preferences);
  const locked = !active || busy || saving || !!error || externalStale || (stale && saved.size === 0);
  const editable = canManage && !locked;
  const eligibleRow = row => row.selection_eligible === true && !!row.id && !(view === 'cash' && row.credit_card);
  function itemSelection(row) {
    const scope = {
      basis: view, month: row.month, currency: row.currency, ...reportSelectionKeys(row, !income),
      itemOverride: !income, defaultIncluded: row.selection_default_included,
    };
    if (!currentPreferences.has(selectionScopeKey(scope)) && row.selection_choice) {
      return { choice: row.selection_choice, included: row.report_selected === true };
    }
    return resolveReportSelection(currentPreferences, scope);
  }
  function selected(row) {
    const scope = { basis: view, month: row.month, currency: row.currency, ...reportSelectionKeys(row) };
    if (row.selection_eligible === true && currentPreferences.has(selectionScopeKey(scope))) return itemSelection(row).included;
    return row.report_selected === true || (row.report_selected !== false && row.report_excluded !== true && eligibleRow(row));
  }
  const linkedSources = useMemo(() => {
    const byBill = new Map();
    for (const row of rows) {
      if (!['KTC', 'NextTrade'].includes(row.company) || !row.bill_id || row.status === 'restricted') continue;
      const key = JSON.stringify([row.bill_id, row.currency]);
      if (!byBill.has(key)) byBill.set(key, []);
      byBill.get(key).push(row);
    }
    return byBill;
  }, [rows]);
  const groups = new Map();
  rows.filter(row => (!month || row.month === month) && (company === 'all' || row.company === company)).forEach(row => {
    const category = row.category || '';
    const label = grouping === 'category' ? sourceLabel(category || 'Uncategorized') : row.account_label || row.account_id || 'Account not supplied';
    const key = JSON.stringify([noun, row.company, row.month, row.currency, grouping === 'category' ? category : row.account_id || label]);
    if (!groups.has(key)) groups.set(key, { key, label, category, company: row.company, selectionCategory: reportSelectionKeys(row).category, month: row.month, currency: row.currency, rows: [] });
    groups.get(key).rows.push(row);
  });
  function matchesTreatment(row) {
    if (profitability && treatment === 'fee_review') return row.status === 'fee_review';
    if (profitability && treatment === 'vendor_cost') return row.vendor_cost === true;
    if (profitability && treatment === 'covered') return isCoveredFeeRecord(row);
    if (profitability && treatment === 'excluded' && isCoveredFeeRecord(row)) return false;
    return !profitability || treatment === 'all' || (treatment === 'counted') === (row.included === true);
  }
  const visibleGroups = [...groups.values()].filter(group => group.rows.some(matchesTreatment));
  visibleGroups.sort((a, b) =>
    (profitability ? Number(b.company === 'KTC') - Number(a.company === 'KTC') : 0)
    || String(a.month || '').localeCompare(String(b.month || ''))
    || Number(b.rows.some(row => row.included)) - Number(a.rows.some(row => row.included))
    || a.label.localeCompare(b.label) || String(a.currency).localeCompare(String(b.currency)));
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
    const choice = itemSelection(row);
    const keys = reportSelectionKeys(row, !income);
    const current = !income && choice.choice !== 'item' ? 'default' : selected(row) ? 'include' : 'exclude';
    return <label className={styles.expenseChoice}>
      <select aria-label={`Include ${noun} ${row.id}`} value={current} disabled={!editable || !eligible}
        onChange={event => {
          const value = event.target.value;
          return save('item', value === 'default' ? keys.defaultId : keys.id, value !== 'exclude', row);
        }}>
        {!income && <option value="default">Use default</option>}
        <option value="include">Include</option><option value="exclude">Exclude</option>
      </select>
      <span>{!eligible ? 'Not eligible' : row.included ? 'Counted' : 'Not counted'}<small>{view === 'cash' && row.credit_card ? 'Card activity; no cash movement effect' : row.selection_reason || row.month}</small></span>
    </label>;
  }
  function expenseEvidence(row) {
    return linkedExpenseEvidence(row, linkedSources.get(JSON.stringify([row.bill_id, row.currency])) || []);
  }
  return <section ref={panel} tabIndex={-1} className={styles.band} aria-label={`${label} review`}>
    <h3>{profitability ? 'Operating expense details and selections' : `KTC and Nextrade ${noun} review`}</h3>
    <p className={styles.meta}>Shared management selections / Source books unchanged</p>
    {!income && canManage && <p className={styles.meta}>Use Include or Exclude on an individual transaction to override its category or report default.</p>}
    <div className={styles.controls}>
      <label>Company<select aria-label={`${label} company`} value={company} disabled={saving} onChange={event => setCompany(event.target.value)}>
        <option value="all">KTC and NextTrade</option><option value="KTC">KTC</option><option value="NextTrade">NextTrade</option>
      </select></label>
      <label>{monthLabel}<select aria-label={monthLabel} value={month} disabled={saving} onChange={event => setMonth(event.target.value)}>
        <option value="">All months</option>{months.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>{label} grouping<select aria-label={`${label} grouping`} value={grouping} disabled={saving} onChange={event => setGrouping(event.target.value)}>
        <option value="category">Category</option><option value="account">Account</option>
      </select></label>
      {profitability && <label>Show<select aria-label="Expense treatment" value={treatment} onChange={event => setTreatment(event.target.value)}>
        <option value="all">All records</option><option value="counted">Counted in report</option><option value="vendor_cost">Vendor and shipment costs</option><option value="covered">Covered by linked RTM bills</option><option value="excluded">Excluded from report</option><option value="fee_review">Professional Fees awaiting bill review</option>
      </select></label>}
    </div>
    {profitability && typeof renderTotal === 'function' && <div className={styles.expenseTotals}>{company !== 'NextTrade' && <div><strong>KTC operating expenses</strong>{renderTotal('KTC', month)}</div>}{company !== 'KTC' && <div><strong>NextTrade expenses</strong>{renderTotal('NextTrade', month)}</div>}</div>}
    {!canManage && <p className={styles.meta}>Report selections are read-only.</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {(saving || message) && <p className={styles.meta} role="status">{saving ? 'Saving report selection...' : message}</p>}
    {profitability && typeof onRefresh === 'function' && (message || error || stale) && <button type="button" className={styles.refreshButton} onClick={onRefresh} disabled={!active || busy || saving}>Recalculate report totals</button>}
    {!visibleGroups.length && <p className={styles.empty}>No {noun} review records returned for this scope.</p>}
    {visibleGroups.map(group => {
      const visibleRows = group.rows.filter(matchesTreatment);
      const professionalFees = profitability && grouping === 'category' && group.category === 'professional_fees';
      const countedFees = professionalFees ? group.rows.filter(row => row.included === true) : [];
      const feeTotal = professionalFees ? reviewAmountTotal(countedFees.map(row => reviewSourceAmounts(row, view).counted), group.currency) : null;
      const eligible = group.rows.filter(eligibleRow);
      const count = eligible.filter(selected).length;
      return <ExpenseGroup key={group.key}
        title={<span>{group.company} / {group.month} / {group.label}
          {professionalFees ? <small>Added to Professional Fees: {feeTotal}</small>
            : <ReviewGroupSummary rows={group.rows} view={view} kind={noun} company={group.company} currency={group.currency} />}
          <small>{group.rows.length} records / {count} of {eligible.length} eligible selected</small></span>}
        control={grouping === 'category' && (!profitability || treatment === 'all') && <label className={styles.expenseChoice} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
            <select aria-label={`Include ${income ? 'income ' : ''}category ${group.company === 'NextTrade' ? 'NextTrade ' : ''}${group.category} ${group.month} ${group.currency}`} value={count === eligible.length && count > 0 ? 'include' : count > 0 ? 'mixed' : 'exclude'} disabled={!editable || !eligible.length || !group.category}
              onChange={event => save('category', group.selectionCategory, event.target.value === 'include', group)}>
              <option value="include">Include category</option><option value="exclude">Exclude category</option><option value="mixed" disabled>Mixed</option>
            </select>
          </label>}>
        {professionalFees ? [
          { title: 'Counted Professional Fees', rows: visibleRows.filter(row => row.included === true) },
          { title: 'Covered by linked RTM bills', rows: visibleRows.filter(isCoveredFeeRecord), coverageOnly: true },
          { title: 'Not counted as Professional Fees', rows: visibleRows.filter(row => row.included !== true && !isCoveredFeeRecord(row)) },
        ].map(({ title, rows: feeRows, coverageOnly }) => {
          return <ExpenseGroup key={title} title={<span>{title}<small>{feeRows.length} records</small></span>}>
            {feeRows.length ? renderRows(feeRows, coverageOnly ? undefined : itemControl, expenseEvidence)
              : <p className={styles.empty}>No records in this group.</p>}
          </ExpenseGroup>;
        }) : renderRows(visibleRows, itemControl, profitability ? expenseEvidence : undefined)}
      </ExpenseGroup>;
    })}
  </section>;
}

export function linkedExpenseEvidence(row, candidates) {
  if (!row.bill_id || row.status === 'restricted') return [];
  const sources = candidates.filter(source => source !== row && source.company !== row.company
    && source.bill_id === row.bill_id && source.currency === row.currency && source.status !== 'restricted');
  if (!sources.length) return row.nexttrade_bill_copy && row.included === false
    ? ['Linked NextTrade source is outside this report or unavailable.'] : [];
  return sources.map(source => {
    const name = [source.company, sourceLabel(source.category), source.who, source.date].filter(Boolean).join(' / ');
    const counted = reviewSourceAmounts(source, 'profitability').counted;
    return `${name} / ${formatAmount(counted, source.currency)} counted / ${reviewTreatment(source)}`;
  });
}

function formatAmount(cents, currency) {
  if (!Number.isSafeInteger(cents)) return 'Not available';
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100); }
  catch { return `${(cents / 100).toFixed(2)} ${currency || ''}`.trim(); }
}
