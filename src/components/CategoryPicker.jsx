'use client';
// v55.83-AHI — ONE category picker for every screen (Max 13 Dec 2026: "There's just crazy inconsistencies on how we are categorizing,
// in different areas … They should be consistent … Or I could just select multiple items and give the same category"; "They should
// refresh any time there's a change").
// Used by: KTC transactions, Bank review, Transactions (Nextrade / RTM), Tax portal → Transactions, Tax portal → Income & expenses.
//   CategorySelect     — the dropdown on a line: the company's one list, grouped, "➕ new category…", the line's current category always shown
//   CategoryBulkBar    — tick lines → one category → "Apply to N selected" (+ optional "Remove category")
//   CategoryChangeBar  — what the last change did, with Undo (the whole change; only the lines nobody changed since)
//   CategoryHistory    — the line's history: who, when, before → after, which screen
//   useCategoryPulse   — asks "anything changed?" every 30 seconds while the page is visible; a change anywhere → the screen reloads quietly
//   hubCategoryApi / portalCategoryApi — the calls the picker needs (the Hub's routes, or the Tax portal's)
import React, { useState, useEffect, useRef } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { CATEGORY_PULSE_MS, CATEGORY_MAX_LINES, screenWords } from '../lib/category-hub';

var KIND_GROUPS = [['income', 'Income'], ['other_income', 'Other income'], ['cogs', 'Cost of goods sold'], ['expense', 'Expenses'], ['other_expense', 'Other expenses'],
  ['transfer', 'Transfers & money moves'], ['not_pnl', 'Not income or expense']];
var KIND_LABEL = {}; KIND_GROUPS.forEach(function (g) { KIND_LABEL[g[0]] = g[1]; });

// the list in groups (by kind); inactive categories are left out, except the one a line has now (it is always shown)
export function groupCategories(cats, current, filter) {
  var groups = {}; var order = [];
  (cats || []).forEach(function (c) {
    if (!c || !c.key) { return; }
    if (c.active === false && c.key !== current) { return; }
    if (typeof filter === 'function' && c.key !== current && !filter(c)) { return; }
    var k = KIND_LABEL[c.kind] ? c.kind : (c.kind ? 'other' : 'none');
    if (!groups[k]) { groups[k] = []; order.push(k); }
    groups[k].push(c);
  });
  var known = KIND_GROUPS.map(function (g) { return g[0]; }).filter(function (k) { return groups[k]; });
  var rest = order.filter(function (k) { return known.indexOf(k) < 0; });
  return known.concat(rest).map(function (k) { return { key: k, label: KIND_LABEL[k] || (k === 'none' ? 'Categories' : 'Other'), items: groups[k] }; });
}

export function CategorySelect(props) {
  var value = props.value || '';
  var groups = groupCategories(props.cats, value, props.filter);
  var flat = groups.length <= 1 || props.flat === true;
  var known = (props.cats || []).some(function (c) { return c && c.key === value; });
  var style = Object.assign({ color: value ? '#0f172a' : '#9a3412', background: '#ffffff', maxWidth: props.maxWidth || 170 }, props.style || {});
  return <select value={value} disabled={!!props.disabled} title={props.title || 'Pick the category — the same list everywhere'} aria-label={props.ariaLabel || 'Category'}
    onChange={function (e) { var v = e.target.value; if (v === '__new__') { if (props.onNew) { props.onNew(); } return; } if (props.onPick) { props.onPick(v || null); } }}
    className={'px-1 py-0.5 rounded border border-slate-300 font-bold nt-light ' + (props.big ? 'text-[11px]' : 'text-[10px]')} style={style}>
    <option value="">{props.placeholder || '— pick…'}</option>
    {value && !known && <option value={value}>{props.currentLabel || value}</option>}
    {flat ? groups.reduce(function (a, g) { return a.concat(g.items); }, []).map(function (c) { return <option key={c.key} value={c.key}>{c.label}{c.active === false ? ' (switched off)' : ''}</option>; })
      : groups.map(function (g) { return <optgroup key={g.key} label={g.label}>{g.items.map(function (c) { return <option key={c.key} value={c.key}>{c.label}{c.active === false ? ' (switched off)' : ''}</option>; })}</optgroup>; })}
    {props.allowNew && <option value="__new__">➕ new category…</option>}
  </select>;
}

// asks the person for a new category's name (and, for an income line, makes it an income category) → { label, kind } | null
export function askNewCategory(direction) {
  if (typeof window === 'undefined') { return null; }
  var nm = window.prompt('New category name' + (direction === 'in' ? ' (money in — it is made an INCOME category)' : ' (it is made an EXPENSE category — change the type later in Categories & rules)') + ':');
  if (!nm || !nm.trim()) { return null; }
  return { label: nm.trim().substring(0, 80), kind: direction === 'in' ? 'income' : 'expense' };
}

export function CategoryBulkBar(props) {
  var s = useState(''); var pick = s[0]; var setPick = s[1];
  var n = props.count || 0; var busy = !!props.busy;
  var tooMany = n > CATEGORY_MAX_LINES;
  return <div className="flex gap-1.5 items-center flex-wrap mb-2 rounded-lg p-2" role="group" aria-label="Apply a category to the selected lines" style={{ background: n ? '#eef2ff' : '#f8fafc', border: '1px solid #cbd5e1' }}>
    <span className="text-[11px] font-extrabold" style={{ color: '#312e81' }}>{n} selected{props.sum ? ' · ' + props.sum : ''}</span>
    <CategorySelect cats={props.cats} value={pick} onPick={function (k) { setPick(k || ''); }} placeholder="apply category…" big={true} maxWidth={220} filter={props.filter}
      allowNew={!!props.onNew} onNew={props.onNew} disabled={busy} />
    <button type="button" onClick={function () { if (pick && n && !tooMany && props.onApply) { props.onApply(pick); } }} disabled={busy || !pick || !n || tooMany}
      className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: (busy || !pick || !n || tooMany) ? 0.5 : 1 }}>
      Apply to {n || '…'} selected</button>
    {props.onRemove && <button type="button" onClick={props.onRemove} disabled={busy || !n} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold"
      style={{ background: '#fef3c7', color: '#78350f', border: '1px solid #f59e0b', opacity: (busy || !n) ? 0.5 : 1 }}>✕ Remove category</button>}
    {n > 0 && props.onClear && <button type="button" onClick={props.onClear} className="px-2 py-1 rounded-lg text-[10px] font-bold" style={{ background: '#ffffff', color: '#334155', border: '1px solid #94a3b8' }}>Clear selection</button>}
    {tooMany && <span className="text-[10px] font-bold" style={{ color: '#7f1d1d' }}>At most {CATEGORY_MAX_LINES} lines at a time.</span>}
    {props.note && <span className="text-[9px]" style={{ color: '#475569' }}>{props.note}</span>}
  </div>;
}

// change: { change_id, message } · onUndo(change_id) → Promise · onClose()
export function CategoryChangeBar(props) {
  var c = props.change; var s = useState(false); var busy = s[0]; var setBusy = s[1];
  if (!c || !c.message) { return null; }
  return <div className="flex gap-2 items-center flex-wrap mb-2 rounded-lg p-2" role="status" style={{ background: '#ecfdf5', border: '1px solid #6ee7b7' }}>
    <span className="text-[11px] font-extrabold" style={{ color: '#065f46' }}>✓ {c.message}</span>
    {c.change_id && props.onUndo && <button type="button" disabled={busy} onClick={function () { setBusy(true); Promise.resolve(props.onUndo(c.change_id)).finally(function () { setBusy(false); }); }}
      className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#ffffff', color: '#7f1d1d', border: '1px solid #f87171', opacity: busy ? 0.5 : 1 }}>{busy ? 'Undoing…' : '↶ Undo'}</button>}
    {props.onClose && <button type="button" onClick={props.onClose} aria-label="Close" className="ml-auto px-1.5 text-[11px] font-extrabold" style={{ color: '#334155' }}>×</button>}
  </div>;
}

// load() → Promise<{ ok, history: [{ at, who, what, category, before, screen }] }> · labelOf(key) → name
export function CategoryHistory(props) {
  var s = useState(null); var rows = s[0]; var setRows = s[1];
  var o = useState(false); var open = o[0]; var setOpen = o[1];
  var e = useState(''); var err = e[0]; var setErr = e[1];
  function lbl(k) { return k ? ((props.labelOf && props.labelOf(k)) || k) : 'no category'; }
  function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true); setErr(''); setRows(null);
    Promise.resolve(props.load()).then(function (j) { if (j && j.ok) { setRows(j.history || []); } else { setErr((j && j.error) || 'The history could not be read.'); } });
  }
  return <span className="relative inline-block">
    <button type="button" onClick={toggle} title="Who changed this line's category, when, and from which screen" className="ml-1 px-1 py-0.5 rounded text-[9px] font-bold" style={{ background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1' }}>🕘</button>
    {open && <div className="absolute z-30 right-0 mt-1 p-2 rounded-lg shadow-lg text-[10px]" style={{ background: '#ffffff', border: '1px solid #94a3b8', width: 340, color: '#0f172a' }}>
      <div className="flex items-center mb-1"><span className="font-extrabold">Category history</span><button type="button" onClick={function () { setOpen(false); }} className="ml-auto font-extrabold" aria-label="Close" style={{ color: '#334155' }}>×</button></div>
      {err && <div style={{ color: '#7f1d1d' }}>{err}</div>}
      {!err && rows === null && <div style={{ color: '#475569' }}>Reading…</div>}
      {rows && !rows.length && <div style={{ color: '#475569' }}>No category change recorded for this line yet.</div>}
      {rows && rows.map(function (h, i) {
        return <div key={i} className="py-1" style={{ borderTop: i ? '1px solid #e2e8f0' : 'none' }}>
          <div className="font-bold">{String(h.at || '').replace('T', ' ').substring(0, 16)} · {h.who}</div>
          <div>{h.before || h.category ? <span>{lbl(h.before)} → <b>{lbl(h.category)}</b></span> : <span>{h.what}</span>}{h.screen ? <span style={{ color: '#475569' }}> · {screenWords(h.screen) === 'another screen' ? String(h.screen).replace(/_/g, ' ') : screenWords(h.screen)}</span> : null}{h.undo_of ? <span style={{ color: '#475569' }}> · undo</span> : null}</div>
        </div>;
      })}
    </div>}
  </span>;
}

// every 30 seconds while the page is visible: ask() → { ok, at }; the first answer is the starting point, a newer one → onChange()
// hearFirst: the screen knows itself up to which change it has read, so it is told the first answer too
export function useCategoryPulse(ask, onChange, enabled, hearFirst) {
  var last = useRef(null); var cb = useRef(onChange); cb.current = onChange;
  var askRef = useRef(ask); askRef.current = ask;
  useEffect(function () {
    if (enabled === false) { return undefined; }
    var stop = false, reading = false;
    function tick() {
      if (reading || stop || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) { return; }
      reading = true;
      Promise.resolve().then(function () { return askRef.current(); }).then(function (j) {
        if (stop || !j || !j.ok) { return; }
        var at = j.at || '';
        if (last.current === null && !hearFirst) { last.current = at; return; }
        if (at && at !== last.current) { last.current = at; if (cb.current) { cb.current(at); } }
      }).catch(function () { /* the next tick asks again */ }).finally(function () { reading = false; });
    }
    tick();
    var t = setInterval(tick, CATEGORY_PULSE_MS);
    function vis() { if (typeof document !== 'undefined' && document.visibilityState === 'visible') { tick(); } }
    if (typeof document !== 'undefined') { document.addEventListener('visibilitychange', vis); }
    if (typeof window !== 'undefined') { window.addEventListener('focus', tick); window.addEventListener('nt-acct-returned', tick); }
    return function () {
      stop = true; clearInterval(t);
      if (typeof document !== 'undefined') { document.removeEventListener('visibilitychange', vis); }
      if (typeof window !== 'undefined') { window.removeEventListener('focus', tick); window.removeEventListener('nt-acct-returned', tick); }
    };
  }, [enabled]);
  // a change made on THIS screen moves the starting point (the screen already reloaded)
  return function seen(at) { if (at) { last.current = at; } };
}

function postJson(url, body) {
  return hubFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }; }); })
    .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; });
}
// The Hub endpoint returns just the latest timestamp. Keep the tax portal on
// its own authenticated endpoint and never cache rows across screens.
var checkingHub = null;
function hubPulse() {
  if (!checkingHub) {
    checkingHub = postJson('/api/accounting/categories', { action: 'pulse' })
      .finally(function () { checkingHub = null; });
  }
  return checkingHub;
}
function ordersPulse() { return postJson('/api/accounting/categories', { action: 'pulse', about: 'orders' }); }
// about 'orders' = only what changes an order; without it, every category and accounting change
export function useAccountingRefresh(refresh, enabled, about) {
  useCategoryPulse(about === 'orders' ? ordersPulse : hubPulse, refresh, !!enabled, about === 'orders');
}
// the Hub's side: categories route (list, pulse, history, undo, ties, decisions)
export function hubCategoryApi(company) {
  function call(action, extra) { return postJson('/api/accounting/categories', Object.assign({ action: action, company: company }, extra || {})); }
  return {
    call: call,
    list: function () { return call('list'); },
    pulse: hubPulse,
    changed: function (since) { return call('changed', { since: since }); },
    history: function (id) { return call('history', { id: id }); },
    undo: function (changeId) { return call('undo', { change_id: changeId }); }
  };
}
// the Tax portal's side: the same answers through the accountant route (portalCall(body) from AccountingPortalKit)
export function portalCategoryApi(portalCall, company) {
  function call(action, extra) { return Promise.resolve(portalCall(Object.assign({ action: action, company: company }, extra || {}))).catch(function (e) { return { ok: false, error: (e && e.message) || 'Could not reach the server.' }; }); }
  return {
    call: call,
    list: function () { return call('categories'); },
    pulse: function () { return call('category_pulse'); },
    history: function (id) { return call('line_detail', { id: id }).then(function (j) { return j && j.ok ? { ok: true, history: j.history || [] } : j; }); },
    undo: function (changeId) { return call('category_undo', { change_id: changeId }); }
  };
}
