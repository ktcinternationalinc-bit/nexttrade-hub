'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Save, X } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import { pickableCategories } from '../lib/cat-picker-state';
import styles from './ProfitabilityCashFlowTab.module.css';

export default function ProfitabilityCategoryEditor({ row, target, userId, stale = false, onClose, onSaved }) {
  const dialog = useRef(null);
  const saving = useRef(false);
  const [categories, setCategories] = useState(null);
  const [value, setValue] = useState(target.current || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const mapping = target.kind === 'nexttrade_mapping';
  async function api(path, body, signal) {
    const response = await hubFetch('/api/accounting/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, user_id: userId }), signal });
    const result = await response.json();
    if (!response.ok || !result.ok || result.sql_missing) throw new Error(result.error || result.sql_missing || 'The category request could not be confirmed.');
    return result;
  }
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current.showModal();
    return () => previous?.focus?.();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    const nexttrade = mapping || target.kind === 'nexttrade';
    api(nexttrade ? 'company-books' : 'expense-rules', nexttrade ? { action: mapping ? 'mapping' : 'categories', company: 'nextrade' } : { action: 'list' }, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        if (mapping) {
          const source = result.rows?.find(item => item.key === target.id);
          if (!source || source.ktc_category !== target.current) {
            setNeedsRefresh(true);
            setError('This category mapping changed. Refresh the report before editing it.');
            return;
          }
        }
        setCategories(pickableCategories(mapping ? result.ktc_categories : result.categories)
          .filter(category => ['bank', 'bank_split'].includes(target.kind) || ['expense', 'other_expense', 'cogs'].includes(category.kind || 'expense')));
      })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [target.kind, userId, retry]); // eslint-disable-line react-hooks/exhaustive-deps
  async function save(event) {
    event.preventDefault();
    if (saving.current || stale || needsRefresh || !categories?.some(category => category.key === value) || !value || value === target.current) return;
    saving.current = true; setBusy(true); setError('');
    try {
      let result;
      if (mapping) {
        result = await api('company-books', { action: 'save_mapping', company: 'nextrade', category_key: target.id, ktc_category: value });
      } else if (target.kind === 'nexttrade') {
        result = await api('company-books', { action: 'set_category', company: 'nextrade', ids: [target.id], category_key: value, expected_category: target.current, learn: false });
      } else if (target.kind === 'bill') {
        result = await api('bills', { action: 'set_bill_category', id: target.id, category: value, expected_category: target.current });
      } else if (target.kind === 'bank_split') {
        result = await api('expense-rules', { action: 'set_split_category', payload: { split_id: target.id, bank_id: target.bankId, category: value, expected_category: target.current } });
      } else {
        result = await api('expense-rules', { action: 'bulk_classify', payload: { ids: [target.id], classification: value, expected_category: target.current, single_pick: true, report_pick: true } });
      }
      if (target.kind === 'bank' && result.updated !== 1
        || target.kind === 'nexttrade' && (result.saved !== 1 || !result.results?.some(item => item.id === target.id && item.ok === true && !item.skipped))
        || ['bill', 'bank_split'].includes(target.kind) && result.category !== value) throw new Error('No category change was confirmed. Refresh before trying again.');
      onSaved(row);
    } catch (error) {
      setError(error.message || 'Could not confirm the save. Refresh to check before retrying.');
      setNeedsRefresh(true);
    } finally { saving.current = false; setBusy(false); }
  }
  return createPortal(<dialog ref={dialog} className={styles.editDialog} aria-label={mapping ? 'Set KTC category mapping' : 'Edit source category'} onCancel={event => { if (saving.current) event.preventDefault(); else onClose(); }}>
    <form onSubmit={save}>
      <header className={styles.header}><h3>{mapping ? 'Set KTC category mapping' : 'Edit source category'}</h3><button type="button" className={styles.iconButton} aria-label="Close category editor" disabled={busy} onClick={onClose}><X size={16} /></button></header>
      <p>{row.ref || row.label || row.who}<small>{row.who} / {row.date} / {row.company}</small></p>
      {mapping ? <p className={styles.notice}>Choose the KTC category for NextTrade’s {target.label} category. This mapping also updates existing KTC bills that inherit it.</p>
        : <p className={styles.notice}>This saves a category on the {target.kind === 'bill' ? 'original bill' : target.kind === 'nexttrade' ? 'NextTrade transaction and its linked KTC bill' : target.kind === 'bank_split' ? 'selected bank split' : 'original bank transaction'}.</p>}
      <label className={styles.editorField}>Category<select aria-label="Source category" value={value} disabled={busy || !categories} onChange={event => setValue(event.target.value)}>
        {!categories?.some(category => category.key === value) && <option value={value} disabled>{value || (categories ? 'Choose a category' : 'Loading categories...')}</option>}
        {categories?.map(category => <option key={category.key} value={category.key}>{category.label || category.key}</option>)}
      </select></label>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {(stale || needsRefresh) && <p className={styles.notice}>Close this editor and refresh the report before making another category change.</p>}
      {!categories && error && <button type="button" className={styles.sourceButton} onClick={() => setRetry(value => value + 1)}>Retry categories</button>}
      <button type="submit" className={styles.commandButton} disabled={busy || stale || needsRefresh || !categories?.some(category => category.key === value) || !value || value === target.current}><Save size={16} />{busy ? 'Saving...' : mapping ? 'Save KTC mapping' : 'Save category'}</button>
    </form>
  </dialog>, document.body);
}
