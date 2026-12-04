'use client';

// NextTrade-only product groups (Max 4 Dec 2026). Shown only inside NextTrade cost mapping; never in KTC screens.
// Every change goes through the mapping API (route checks NextTrade Manage); nothing is saved until the person presses a Save button.
import React, { useEffect, useState } from 'react';
import { AlertTriangle, Plus, Save, X } from 'lucide-react';
import styles from './NextradeOwnGroupsPanel.module.css';

const UNITS = [['lb', 'pound (lb)'], ['yd', 'yard (yd)'], ['lm', 'linear metre (lm)'], ['kg', 'kilogram (kg)'], ['t', 'tonne (t)']];
const SOURCES = { supplier_bills: 'NextTrade supplier bills', estimate: 'Typed ESTIMATE' };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const money = v => Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 });
const qty = v => Number.isFinite(Number(v)) ? Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 }) : '—';

// The payloads the API expects (exported for tests).
export function groupSavePayload(form, group = null) {
  const name = String(form.display_name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) throw new Error('A group name needs 2 to 120 characters.');
  if (!SOURCES[form.cost_source]) throw new Error('Choose where the cost comes from.');
  return { action: 'group_save', id: group?.id || null, revision: group ? group.revision : 0, display_name: name,
    cost_source: form.cost_source, active: form.active !== false };
}
export function estimatePayload(group, form, floor = null) {
  const rate = String(form.cost_per_unit || '').trim();
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(rate) || !(Number(rate) > 0)) throw new Error('Type a cost above zero, e.g. 0.12 (up to 6 decimals).');
  if (!UNITS.some(([u]) => u === form.unit)) throw new Error('Choose the unit the cost is per.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.effective_from || '') || form.effective_from < '2026-06-01') throw new Error('The start date must be on or after 1 June 2026.');
  if (floor && form.effective_from < floor) throw new Error('Choose a start date inside your permitted dates.');
  return { action: 'group_estimate', group_id: group.id, unit: form.unit, cost_per_unit: rate, effective_from: form.effective_from,
    note: String(form.note || '').trim() || null };
}
export function freeBillNames(billNames) {
  return (Array.isArray(billNames) ? billNames : []).filter(b => !b.ktc_group && !b.nt_group_id);
}

export default function NextradeOwnGroupsPanel({ groups = [], billNames = null, editable = false, installed = true, floor = null,
  busy = '', send, onChanged, onCreated, prefill = null, onPrefillUsed }) {
  const [creating, setCreating] = useState(null), [openId, setOpenId] = useState(''), [error, setError] = useState('');
  const [nameDraft, setNameDraft] = useState({}), [estimateDraft, setEstimateDraft] = useState({}), [removing, setRemoving] = useState(null);
  const free = freeBillNames(billNames);

  useEffect(() => {
    if (!prefill) return;
    setCreating({ display_name: prefill.name || '', cost_source: 'supplier_bills', first_bill_name: prefill.bill_name || '',
      for_code: prefill.product_code || '', for_unit: prefill.unit || '', for_key: prefill.for_key || '', box: prefill.box || 'main' });
    onPrefillUsed?.();
  }, [prefill]); // eslint-disable-line react-hooks/exhaustive-deps

  // send(payload) does one guarded request and throws on failure; onChanged() reloads once the whole change is done.
  async function run(payloads) {
    setError('');
    let sent = false;
    try {
      for (const make of payloads) { const payload = typeof make === 'function' ? make() : make; await send(payload); sent = true; }
      return true;
    } catch (failure) { setError(failure?.message || 'The change could not be saved.'); return false; }
    finally { if (sent) onChanged?.(); }
  }
  async function create() {
    setError('');
    let created = null;
    try {
      created = (await send(groupSavePayload(creating)))?.group;
      if (created) onCreated?.(created, { for_key: creating.for_key, box: creating.box });
      if (creating.cost_source === 'supplier_bills' && creating.first_bill_name && created?.id) {
        await send({ action: 'group_bill_name', group_id: created.id, bill_action: 'add', raw_name: creating.first_bill_name });
      }
      setCreating(null);
    } catch (failure) {
      setError((created ? 'The group was created, but the supplier bill name was not added: ' : '') + (failure?.message || 'The group could not be created.'));
      if (created) setCreating(null);
    } finally { if (created) onChanged?.(); }
  }

  if (!installed) return <section className={styles.root} aria-label="NextTrade-only product groups">
    <h4>NextTrade-only product groups</h4>
    <p className={styles.warning}><AlertTriangle size={15} />Not switched on yet: the database step sql/nextrade-own-product-groups.sql has to be run once. Until then nothing here can be saved and every number stays as it is.</p>
  </section>;

  return <section className={styles.root} aria-label="NextTrade-only product groups">
    <div className={styles.head}>
      <h4>NextTrade-only product groups <small>for products KTC never sold — used only for NextTrade costs, never in KTC reports</small></h4>
      {editable && !creating && <button type="button" className={styles.button} disabled={!!busy}
        onClick={() => setCreating({ display_name: '', cost_source: 'supplier_bills', first_bill_name: '' })}><Plus size={15} />New NextTrade-only group</button>}
    </div>
    {error && <p role="alert" className={styles.error}><AlertTriangle size={15} />{error}</p>}

    {creating && <div className={styles.form} role="group" aria-label="New NextTrade-only group">
      {creating.for_code && <p className={styles.note}>Suggested for {creating.for_code} ({creating.for_unit}). After Save group, it is pre-selected for that code in the mapping table — press that row's Save to map it.</p>}
      <label>Name <input value={creating.display_name} maxLength={120} placeholder="e.g. Roofing (Canada)"
        onChange={e => setCreating({ ...creating, display_name: e.target.value })} /></label>
      <fieldset><legend>Where its cost comes from</legend>
        {Object.entries(SOURCES).map(([key, label]) => <label key={key} className={styles.radio}>
          <input type="radio" name="nt-cost-source" checked={creating.cost_source === key} onChange={() => setCreating({ ...creating, cost_source: key })} />{label}
          <small>{key === 'supplier_bills' ? 'Average / same-release cost of the supplier bill lines you pick (names no KTC group uses)' : 'A cost per unit you type, always shown as ESTIMATE'}</small>
        </label>)}
      </fieldset>
      {creating.cost_source === 'supplier_bills' && <label>First supplier bill name
        <select value={creating.first_bill_name} onChange={e => setCreating({ ...creating, first_bill_name: e.target.value })}>
          <option value="">Choose later</option>
          {free.map(b => <option key={b.name_key} value={b.raw_name}>{b.raw_name} — {b.line_count} lines, {qty(b.quantity)} {b.units.join('/')}{b.origin ? ' · ' + (b.origin === 'CANADA' ? 'Canada' : 'Texas') : ''}</option>)}
        </select></label>}
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={!!busy || !editable} onClick={create}><Save size={15} />Save group</button>
        <button type="button" className={styles.button} disabled={!!busy} onClick={() => setCreating(null)}><X size={15} />Cancel</button>
      </div>
    </div>}

    {!groups.length && !creating && <p className={styles.empty}>No NextTrade-only groups yet.</p>}
    {groups.map(group => {
      const open = openId === group.id, est = estimateDraft[group.id] || { unit: 'lb', cost_per_unit: '', effective_from: floor && floor > '2026-06-01' ? floor : '2026-06-01', note: '' };
      const current = (group.estimates || [])[0];
      return <article key={group.id} className={styles.group}>
        <header>
          <button type="button" className={styles.link} aria-expanded={open} onClick={() => setOpenId(open ? '' : group.id)}>
            <strong>{group.display_name}</strong></button>
          <span className={group.cost_source === 'estimate' ? styles.estimate : styles.bills}>{group.cost_source === 'estimate' ? 'ESTIMATE' : 'Supplier bills'}</span>
          {!group.active && <span className={styles.off}>switched off</span>}
          <span className={styles.meta}>{group.cost_source === 'estimate'
            ? current ? 'In force: ' + money(current.cost_per_unit) + ' / ' + current.unit + ' from ' + current.effective_from : 'No estimate yet — cost unknown'
            : (group.bill_names || []).length + ' supplier bill name' + ((group.bill_names || []).length === 1 ? '' : 's')}</span>
        </header>
        {open && <div className={styles.body}>
          {editable && <div className={styles.actions}>
            <button type="button" className={styles.button} disabled={!!busy}
              onClick={() => run([() => groupSavePayload({ ...group, active: !group.active }, group)])}>{group.active ? 'Switch off' : 'Switch on'}</button>
            <button type="button" className={styles.button} disabled={!!busy}
              onClick={() => run([() => groupSavePayload({ ...group, cost_source: group.cost_source === 'estimate' ? 'supplier_bills' : 'estimate' }, group)])}>
              Use {group.cost_source === 'estimate' ? 'supplier bills' : 'a typed ESTIMATE'} instead</button>
          </div>}
          <h5>Supplier bill names</h5>
          {!(group.bill_names || []).length && <p className={styles.empty}>None.</p>}
          <ul className={styles.list}>{(group.bill_names || []).map(n => <li key={n.raw_name}>{n.raw_name}
            {editable && removing?.group === group.id && removing.name === n.raw_name ? <span className={styles.inline}>
              <input aria-label="Why remove" placeholder="Why? (kept in history)" value={removing.reason} onChange={e => setRemoving({ ...removing, reason: e.target.value })} />
              <button type="button" className={styles.button} disabled={!!busy || removing.reason.trim().length < 3}
                onClick={async () => { if (await run([{ action: 'group_bill_name', group_id: group.id, bill_action: 'remove', raw_name: n.raw_name, reason: removing.reason.trim() }])) setRemoving(null); }}>Remove</button>
              <button type="button" className={styles.link} onClick={() => setRemoving(null)}>Cancel</button></span>
              : editable && <button type="button" className={styles.link} disabled={!!busy} onClick={() => setRemoving({ group: group.id, name: n.raw_name, reason: '' })}>Remove</button>}
          </li>)}</ul>
          {editable && group.active && <label className={styles.inline}>Add a supplier bill name
            <select value={nameDraft[group.id] || ''} onChange={e => setNameDraft({ ...nameDraft, [group.id]: e.target.value })}>
              <option value="">Choose…</option>
              {free.map(b => <option key={b.name_key} value={b.raw_name}>{b.raw_name} — {b.line_count} lines, {qty(b.quantity)} {b.units.join('/')}, {b.first_bill} to {b.last_bill}</option>)}
            </select>
            <button type="button" className={styles.button} disabled={!!busy || !nameDraft[group.id]}
              onClick={async () => { if (await run([{ action: 'group_bill_name', group_id: group.id, bill_action: 'add', raw_name: nameDraft[group.id] }])) setNameDraft({ ...nameDraft, [group.id]: '' }); }}><Plus size={14} />Add</button>
          </label>}
          {billNames === null && <p className={styles.note}>Supplier bill names are not loaded (they load after the list, for people who can manage NextTrade).</p>}
          {billNames && !free.length && <p className={styles.note}>Every visible supplier bill name already belongs to a KTC group or another NextTrade-only group.</p>}

          <h5>Typed ESTIMATES <small>(newest first; a later one replaces an earlier one from its start date — the old ones stay as history)</small></h5>
          {!(group.estimates || []).length && <p className={styles.empty}>None.</p>}
          {!!(group.estimates || []).length && <table className={styles.table}><thead><tr><th>From</th><th>Cost</th><th>Note</th><th>Entered</th></tr></thead>
            <tbody>{group.estimates.map(e => <tr key={e.id}><td>{e.effective_from}</td><td>ESTIMATE {money(e.cost_per_unit)} / {e.unit}</td><td>{e.note || ''}</td><td>{String(e.created_at || '').slice(0, 10)}</td></tr>)}</tbody></table>}
          {group.estimates_hidden && <p className={styles.note}>Older estimates are outside your permitted dates.</p>}
          {editable && group.active && <div className={styles.inline} role="group" aria-label={'Add an estimate for ' + group.display_name}>
            <label>Cost per <select value={est.unit} onChange={e => setEstimateDraft({ ...estimateDraft, [group.id]: { ...est, unit: e.target.value } })}>
              {UNITS.map(([u, label]) => <option key={u} value={u}>{label}</option>)}</select></label>
            <label>USD <input inputMode="decimal" value={est.cost_per_unit} placeholder="0.00" onChange={e => setEstimateDraft({ ...estimateDraft, [group.id]: { ...est, cost_per_unit: e.target.value } })} /></label>
            <label>From <input type="date" min="2026-06-01" max={today()} value={est.effective_from} onChange={e => setEstimateDraft({ ...estimateDraft, [group.id]: { ...est, effective_from: e.target.value } })} /></label>
            <label>Note <input value={est.note} maxLength={500} placeholder="where the figure comes from" onChange={e => setEstimateDraft({ ...estimateDraft, [group.id]: { ...est, note: e.target.value } })} /></label>
            <button type="button" className={styles.button} disabled={!!busy}
              onClick={async () => { if (await run([() => estimatePayload(group, est, floor)])) setEstimateDraft({ ...estimateDraft, [group.id]: undefined }); }}><Plus size={14} />Add ESTIMATE</button>
          </div>}
        </div>}
      </article>;
    })}
  </section>;
}
