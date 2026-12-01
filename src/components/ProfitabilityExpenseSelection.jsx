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

export default function ProfitabilityExpenseSelection({ report, view, userId, stale, externalStale, busy, active, renderRows, onChanged, onBusyChange, focus, onRefresh, loadedAt, renderTotal }) {
  const profitability = view === 'profitability';
  const sourceRows = report[view]?.expenseSelectionRows;
  const rows = Array.isArray(sourceRows) ? sourceRows : [];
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
    setCompany(focus.company);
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
  const months = [...new Set(rows.map(row => row.month).filter(value => /^\d{4}-\d{2}$/.test(value)))].sort();
  const canManage = report.can_manage_selections === true && Array.isArray(report.selection_preferences);
  const locked = !active || busy || saving || !!error || externalStale || (stale && saved.size === 0);
  const editable = canManage && (profitability || !!month && months.includes(month)) && !locked;
  const eligibleRow = row => row.selection_eligible === true && !!row.id && !(view === 'cash' && row.credit_card);
  function selected(row) {
    const scope = { basis: view, month: row.month, currency: row.currency, ...reportSelectionKeys(row) };
    if (row.selection_eligible === true && saved.has(selectionScopeKey(scope))) return resolveReportSelection(saved, scope).included;
    return row.report_selected === true;
  }
  const linkedNextTrade = useMemo(() => {
    const byBill = new Map();
    for (const row of rows) {
      if (row.company !== 'NextTrade' || !row.bill_id || row.status === 'restricted') continue;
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
    const key = JSON.stringify([row.company, row.month, row.currency, grouping === 'category' ? category : row.account_id || label]);
    if (!groups.has(key)) groups.set(key, { key, label, category, company: row.company, selectionCategory: reportSelectionKeys(row).category, month: row.month, currency: row.currency, rows: [] });
    groups.get(key).rows.push(row);
  });
  function matchesTreatment(row) {
    return !profitability || treatment === 'all' || (treatment === 'counted') === (row.included === true);
  }
  const visibleGroups = [...groups.values()].filter(group => group.rows.some(matchesTreatment));
  if (profitability) visibleGroups.sort((a, b) =>
    Number(b.company === 'KTC') - Number(a.company === 'KTC')
    || String(a.month || '').localeCompare(String(b.month || ''))
    || Number(b.rows.some(row => row.included)) - Number(a.rows.some(row => row.included))
    || a.label.localeCompare(b.label));
  async function save(kind, key, included, scope) {
    if (!editable || pending.current || (month && scope.month !== month) || !months.includes(scope.month) || !selectionScopeKey({ ...scope, basis: view })) return;
    const scopeKey = selectionScopeKey({ ...scope, basis: view });
    const previous = saved.get(scopeKey) || preferences.get(scopeKey);
    const request = { action: 'set', user_id: userId, basis: view, month: scope.month, currency: scope.currency, kind, key, included, revision: previous?.revision ?? 0 };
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
    if (profitability && !eligible) return null;
    return <label className={styles.expenseChoice}>
      <SelectionCheckbox aria-label={`Include expense ${row.id}`} checked={selected(row)} disabled={!editable || !eligible}
        onChange={event => save('item', reportSelectionKeys(row).id, event.target.checked, row)} />
      <span>{profitability ? 'Include' : !eligible ? 'Not eligible' : selected(row) ? 'Selected' : 'Excluded'}{!profitability && <small>{row.credit_card ? 'Card activity; no cash movement effect' : row.selection_reason || (!month ? 'Full-period review' : '')}</small>}</span>
    </label>;
  }
  function expenseEvidence(row) {
    if (!row.nexttrade_bill_copy) return [];
    const sources = linkedNextTrade.get(JSON.stringify([row.bill_id, row.currency])) || [];
    if (!sources.length) return ['Linked NextTrade source is outside this report or unavailable.'];
    return sources.map(source => {
      const name = [sourceLabel(source.category), source.who, source.date].filter(Boolean).join(' · ');
      return `NextTrade · ${name} · ${source.included ? `${formatAmount(source.cents, source.currency)} counted` : source.reason || 'Excluded'}`;
    });
  }
  return <section ref={panel} tabIndex={profitability ? -1 : undefined} className={styles.band} aria-label="Expense review">
    <h3>{profitability ? 'Operating expense details and selections' : 'KTC and Nextrade expense review'}</h3>
    <p className={styles.meta}>{profitability ? 'Check or uncheck Include on an expense, then recalculate the report. These choices apply to the management report.' : 'Shared management selections / Source books unchanged'}</p>
    <div className={styles.controls}>
      <label>Company<select aria-label="Expense company" value={company} disabled={saving} onChange={event => setCompany(event.target.value)}>
        <option value="all">KTC and NextTrade</option><option value="KTC">KTC</option><option value="NextTrade">NextTrade</option>
      </select></label>
      <label>Selection month<select aria-label="Selection month" value={month} disabled={saving} onChange={event => setMonth(event.target.value)}>
        <option value="">{profitability ? 'All report months' : 'Full period (review only)'}</option>{months.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>Expense grouping<select aria-label="Expense grouping" value={grouping} disabled={saving} onChange={event => setGrouping(event.target.value)}>
        <option value="category">Category</option><option value="account">Account</option>
      </select></label>
      {profitability && <label>Show<select aria-label="Expense treatment" value={treatment} onChange={event => setTreatment(event.target.value)}>
        <option value="all">All records</option><option value="counted">Counted in report</option><option value="excluded">Excluded from report</option>
      </select></label>}
    </div>
    {profitability && <div className={styles.expenseTotals}>{company !== 'NextTrade' && <div><strong>KTC operating expenses</strong>{renderTotal('KTC', month)}</div>}{company !== 'KTC' && <div><strong>NextTrade expenses</strong>{renderTotal('NextTrade', month)}</div>}</div>}
    {!canManage && <p className={styles.meta}>Report selections are read-only.</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {(saving || message) && <p className={styles.meta} role="status">{saving ? 'Saving report selection...' : message}</p>}
    {profitability && (message || error || stale) && <button type="button" className={styles.refreshButton} onClick={onRefresh} disabled={busy || saving}>Recalculate report totals</button>}
    {!visibleGroups.length && <p className={styles.empty}>No expenses match these filters.</p>}
    {visibleGroups.map(group => {
      const visibleRows = group.rows.filter(matchesTreatment);
      const eligible = group.rows.filter(eligibleRow);
      const count = eligible.filter(selected).length;
      const counted = group.rows.filter(row => row.included);
      const amounts = counted.map(row => view === 'cash' ? row.management_expense_cents : row.cents);
      const total = amounts.every(Number.isSafeInteger) ? formatAmount(amounts.reduce((n, amount) => n + amount, 0), group.currency) : 'Not available';
      return <ExpenseGroup key={group.key}
        title={<span>{group.company} / {group.month} / {group.label}<small>{total} counted · {counted.length} counted · {group.rows.length - counted.length} excluded</small></span>}
        control={grouping === 'category' && (!profitability || treatment === 'all' && eligible.length > 0) && <label className={styles.expenseChoice} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
            <SelectionCheckbox aria-label={`Include category ${group.company === 'NextTrade' ? 'NextTrade ' : ''}${group.category} ${group.month} ${group.currency}`} checked={eligible.length > 0 && count === eligible.length}
              mixed={count > 0 && count < eligible.length} disabled={!editable || !eligible.length || !group.category}
              onChange={event => save('category', group.selectionCategory, event.target.checked, group)} />Entire category
          </label>}>
        {renderRows(visibleRows, itemControl, profitability ? expenseEvidence : undefined)}
      </ExpenseGroup>;
    })}
  </section>;
}

function formatAmount(cents, currency) {
  if (!Number.isSafeInteger(cents)) return 'Not available';
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100); }
  catch { return `${(cents / 100).toFixed(2)} ${currency || ''}`.trim(); }
}
