'use client';
// v55.83-AHK — ONE Rules page for KTC, Nextrade and RTM, the same in the Hub and in the Tax portal (Max 13 Dec 2026, plan B: "The rules
// should be in place where I'm creating rules, and they're creating rules for it by themselves … I should be able to see the rules …
// It should create the rules automatically, looking for keywords. I should be able to edit the rules").
// For each rule: the words, money in / out, an optional bank account and amount range, the category, learned from a pick or written by a
// person, who, how many lines it filled, an on / off switch. Every rule can be changed. "Delete" switches it off; the history keeps it.
// "Apply to past lines" shows the list first; only the lines the person ticks change (one undoable change).
// Everything goes to /api/accounting/categories (rules / rule_save / rule_switch / rule_past / rule_apply_past / rules_run), which checks
// the person again. Props: companies (the ones this person may open), company (start), dark (Tax portal), title.
// SWC-safe: var + string concatenation.
import React, { useEffect, useState } from 'react';
import { CategorySelect, hubCategoryApi } from './CategoryPicker';
import { RULE_COMPANIES, RULE_DIRECTION_WORDS, RULE_SOURCE_WORDS, RULES_WHEN, PAST_KIND_WORDS, ruleProblem, isTransferCategory, pastTicked, linesWords } from '../lib/category-rules';

function money(n) { return '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function day(at) { return at ? String(at).substring(0, 10) : '—'; }
function amountWords(r) {
  var lo = r.amount_min; var hi = r.amount_max;
  if ((lo === null || lo === undefined) && (hi === null || hi === undefined)) { return 'Any amount'; }
  if (lo !== null && lo !== undefined && hi !== null && hi !== undefined) { return money(lo) + ' – ' + money(hi); }
  return lo !== null && lo !== undefined ? 'From ' + money(lo) : 'Up to ' + money(hi);
}
function lastRunWords(lr) {
  if (!lr || !lr.at) { return 'Automatic run: not recorded yet (it runs after each bank sync and every 15 minutes).'; }
  var mins = Math.max(0, Math.round((Date.now() - new Date(lr.at).getTime()) / 60000));
  return 'Last automatic run: ' + (mins < 1 ? 'just now' : mins + ' min ago') + ' — ' + linesWords(lr.filled) + ' filled' + (lr.error ? ' (problem: ' + lr.error + ')' : '') + '.';
}
function blankForm() { return { id: null, keyword: '', match_mode: 'phrase', direction: 'any', account_id: '', amount_min: '', amount_max: '', category_key: '' }; }

export default function CategoryRulesPanel(props) {
  var companies = (props.companies || []).filter(function (c) { return RULE_COMPANIES[c]; });
  if (!companies.length) { companies = ['ktc']; }
  var [company, setCompany] = useState(props.company && companies.indexOf(props.company) >= 0 ? props.company : companies[0]);
  var [data, setData] = useState(null); var [err, setErr] = useState(''); var [msg, setMsg] = useState(''); var [busy, setBusy] = useState(false);
  var [q, setQ] = useState(''); var [show, setShow] = useState('on');
  var [form, setForm] = useState(null);
  var [past, setPast] = useState(null);
  var dark = props.dark === true; var canChange = props.canChange !== false;
  var C = dark ? { bg: '#0f0f0f', box: '#161616', text: '#f5f5f5', soft: '#c8c8c8', line: '#3a3a3a', accent: '#c9a640', accentText: '#000000', warn: '#fbbf24', bad: '#fca5a5', good: '#86efac' }
    : { bg: '#ffffff', box: '#f8fafc', text: '#0f172a', soft: '#475569', line: '#e2e8f0', accent: '#1d4ed8', accentText: '#ffffff', warn: '#b45309', bad: '#b91c1c', good: '#047857' };
  var api = hubCategoryApi(company);

  function load() {
    setErr(''); setData(null);
    api.call('rules').then(function (j) { if (j && j.ok) { setData(j); } else { setErr((j && j.error) || 'The rules could not be read.'); } });
  }
  useEffect(function () { setForm(null); setPast(null); setMsg(''); load(); }, [company]); // eslint-disable-line react-hooks/exhaustive-deps

  var cats = (data && data.categories) || [];
  var catLabel = {}; cats.forEach(function (c) { catLabel[c.key] = c.label; });
  var accLabel = {}; ((data && data.accounts) || []).forEach(function (a) { accLabel[a.id] = a.label; });
  var rules = ((data && data.rules) || []).filter(function (r) {
    if (show === 'on' && !r.active) { return false; }
    if (show === 'off' && r.active) { return false; }
    if (show === 'learned' && r.source !== 'learned') { return false; }
    if (show === 'manual' && r.source !== 'manual') { return false; }
    var t = q.trim().toLowerCase();
    return !t || (r.keyword + ' ' + (catLabel[r.category_key] || r.category_key || '')).toLowerCase().indexOf(t) >= 0;
  });
  var problem = form ? ruleProblem(company, form, cats) : null;
  var ready = !!(data && data.sql_ready);

  function save() {
    if (!form || problem || busy) { return; }
    setBusy(true); setMsg('');
    api.call('rule_save', { rule: form }).then(function (j) {
      setBusy(false);
      if (!j || !j.ok) { setMsg((j && j.error) || 'Not saved.'); return; }
      setForm(null);
      setMsg((j.created ? 'Rule saved.' : 'Rule changed.') + (j.filled == null ? (j.future_only ? '' : ' Could not confirm the update to existing lines. Review the matching transactions before retrying.') : ' It filled ' + linesWords(j.filled) + ' with no category.') +
        (j.problems ? ' ' + j.problems + ' update or history check' + (j.problems === 1 ? '' : 's') + ' failed. Review the affected lines.' : '') +
        (j.waiting_bill ? ' ' + linesWords(j.waiting_bill) + ' would make a KTC bill: those wait for “Apply rules” in Nextrade’s Transactions (a person’s step).' : ''));
      load();
    });
  }
  function onOff(r, on, deleted) {
    if (busy) { return; }
    if (deleted && typeof window !== 'undefined' && !window.confirm('Delete the rule “' + r.keyword + '”? It is switched off and kept in the history — no line changes.')) { return; }
    setBusy(true); setMsg('');
    api.call('rule_switch', { id: r.id, on: on, deleted: deleted === true }).then(function (j) {
      setBusy(false);
      setMsg(j && j.ok ? (on ? 'Rule switched on.' : deleted ? 'Rule deleted (switched off, kept in the history).' : 'Rule switched off.') : ((j && j.error) || 'Not saved.'));
      if (j && j.ok) { load(); }
    });
  }
  function openPast(r) {
    setBusy(true); setMsg(''); setPast(null);
    api.call('rule_past', { id: r.id }).then(function (j) {
      setBusy(false);
      if (!j || !j.ok) { setMsg((j && j.error) || 'The lines could not be read.'); return; }
      var ticks = {}; (j.lines || []).forEach(function (l) { if (pastTicked(l.kind)) { ticks[l.id] = true; } });
      setPast({ rule: r, label: j.rule_label, lines: j.lines || [], total: j.total || 0, more: j.more === true, ticks: ticks });
    });
  }
  function applyPast() {
    if (!past || busy) { return; }
    var picks = past.lines.filter(function (l) { return past.ticks[l.id]; }).map(function (l) { return { id: l.id, expected: l.now }; });
    if (!picks.length) { setMsg('Tick the lines to change.'); return; }
    setBusy(true);
    api.call('rule_apply_past', { id: past.rule.id, picks: picks }).then(function (j) {
      setBusy(false);
      if (!j || !j.ok) { setMsg((j && j.error) || 'Nothing was changed.'); return; }
      var skipped = (j.skipped || []).length;
      setMsg(linesWords(j.changed) + ' changed to “' + past.label + '”.' + (skipped ? ' ' + linesWords(skipped) + ' left as they were (changed by someone a moment ago, or no longer listed).' : '') +
        (j.change_id ? ' Undo it from the line’s history or the Undo bar on the transactions screen.' : ''));
      setPast(null); load();
    });
  }
  function runNow() {
    if (busy) { return; }
    setBusy(true); setMsg('');
    api.call('rules_run').then(function (j) {
      setBusy(false);
      setMsg(j && j.ok ? 'The rules filled ' + linesWords(j.filled) + ' with no category.' + (j.waiting_bill ? ' ' + linesWords(j.waiting_bill) + ' would make a KTC bill: those wait for “Apply rules” in Nextrade’s Transactions.' : '') + (j.more ? ' More on the next run.' : '')
        : ((j && j.error) || 'The rules could not run.'));
      if (j && j.ok) { load(); }
    });
  }

  var box = { background: C.bg, border: '1px solid ' + C.line, color: C.text };
  var btn = function (strong) { return { background: strong ? C.accent : C.box, color: strong ? C.accentText : C.text, border: '1px solid ' + (strong ? C.accent : C.line), borderRadius: 6, padding: '3px 10px', fontSize: 11, fontWeight: 800, cursor: 'pointer' }; };
  var input = { background: '#ffffff', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: 4, padding: '2px 6px', fontSize: 12 };
  var th = { textAlign: 'left', padding: '4px 6px', fontSize: 10, fontWeight: 800, color: C.soft, borderBottom: '1px solid ' + C.line, whiteSpace: 'nowrap' };
  var td = { padding: '4px 6px', fontSize: 11, color: C.text, borderBottom: '1px solid ' + C.line, verticalAlign: 'top' };
  var ruleCats = cats.filter(function (c) {
    if (!c.active || isTransferCategory(company, c)) { return false; }
    if (company === 'ktc' || !form || form.direction === 'any') { return true; }
    return !c.direction || c.direction === 'any' || c.direction === form.direction;
  });

  return <div className="rounded-xl p-3" style={box}>
    <div className="flex gap-2 items-center flex-wrap mb-1">
      <div style={{ fontSize: 14, fontWeight: 900, color: C.text }}>{props.title || '📋 Rules — one place for KTC, Nextrade and RTM'}</div>
      <div className="flex-1" />
      {companies.length > 1 && companies.map(function (c) { return <button key={c} onClick={function () { setCompany(c); }} style={btn(c === company)}>{RULE_COMPANIES[c]}</button>; })}
    </div>
    <div style={{ fontSize: 11, color: C.soft, marginBottom: 6 }}>{RULES_WHEN} A pick on any screen teaches a rule from the line’s words (digits, dates and month names left out).</div>
    {err && <div style={{ fontSize: 12, fontWeight: 800, color: C.bad }}>{err}</div>}
    {!data && !err && <div style={{ fontSize: 12, color: C.soft }}>Reading the rules…</div>}
    {data && <div>
      <div className="flex gap-2 items-center flex-wrap mb-2">
        <span style={{ fontSize: 11, color: C.soft }}>{lastRunWords(data.last_run)}</span>
        <div className="flex-1" />
        <input value={q} onChange={function (e) { setQ(e.target.value); }} placeholder="Find a rule…" style={Object.assign({}, input, { width: 160 })} />
        <select value={show} onChange={function (e) { setShow(e.target.value); }} style={input} aria-label="Which rules">
          <option value="on">Switched on</option><option value="off">Switched off / deleted</option><option value="learned">Learned from a pick</option><option value="manual">Written by a person</option><option value="all">All rules</option>
        </select>
        {canChange && <button onClick={function () { setForm(blankForm()); setMsg(''); }} disabled={busy} style={btn(true)}>➕ New rule</button>}
        {canChange && <button onClick={runNow} disabled={busy} style={btn(false)} title="Fill the lines with no category now — what the 15-minute run does">▶ Run the rules now</button>}
      </div>
      {!ready && <div style={{ fontSize: 11, fontWeight: 700, color: C.warn, marginBottom: 6 }}>Money in / out (KTC), a bank account and an amount range need one database update first (sql/v55-83-AHK-one-rules-system.sql). Until then a rule is its words and its category, as before.</div>}
      {msg && <div style={{ fontSize: 12, fontWeight: 800, color: /not|could|refus|never|error|problem|need/i.test(msg) ? C.warn : C.good, marginBottom: 6 }}>{msg}</div>}

      {form && <div className="rounded-lg p-2 mb-2" style={{ background: C.box, border: '2px solid ' + C.accent }}>
        <div style={{ fontSize: 12, fontWeight: 900, marginBottom: 6, color: C.text }}>{form.id ? 'Change the rule' : 'New rule for ' + RULE_COMPANIES[company]}</div>
        <div className="flex gap-2 items-center flex-wrap">
          <span style={{ fontSize: 11, fontWeight: 800 }}>When the bank line contains</span>
          <input value={form.keyword} onChange={function (e) { setForm(Object.assign({}, form, { keyword: e.target.value })); }} placeholder="words, e.g. centerpoint energy" style={Object.assign({}, input, { width: 220 })} />
          <select value={form.direction} disabled={!ready && company === 'ktc'} onChange={function (e) { setForm(Object.assign({}, form, { direction: e.target.value })); }} style={input} aria-label="Money in or out">
            {['any', 'out', 'in'].map(function (d) { return <option key={d} value={d}>{RULE_DIRECTION_WORDS[d]}</option>; })}
          </select>
          <select value={form.account_id || ''} disabled={!ready} onChange={function (e) { setForm(Object.assign({}, form, { account_id: e.target.value })); }} style={input} aria-label="Bank account">
            <option value="">Any bank account</option>
            {(data.accounts || []).map(function (a) { return <option key={a.id} value={a.id}>{a.label}</option>; })}
          </select>
          <span style={{ fontSize: 11 }}>amount</span>
          <input value={form.amount_min} disabled={!ready} onChange={function (e) { setForm(Object.assign({}, form, { amount_min: e.target.value })); }} placeholder="from" style={Object.assign({}, input, { width: 80 })} />
          <input value={form.amount_max} disabled={!ready} onChange={function (e) { setForm(Object.assign({}, form, { amount_max: e.target.value })); }} placeholder="to" style={Object.assign({}, input, { width: 80 })} />
          <span style={{ fontSize: 11, fontWeight: 800 }}>→ category</span>
          <CategorySelect cats={ruleCats} value={form.category_key} big={true} maxWidth={220} onPick={function (k) { setForm(Object.assign({}, form, { category_key: k || '' })); }} />
          <button onClick={save} disabled={busy || !!problem} style={btn(true)}>{busy ? 'Saving…' : 'Save rule'}</button>
          <button onClick={function () { setForm(null); }} style={btn(false)}>Cancel</button>
        </div>
        {problem && <div style={{ fontSize: 11, fontWeight: 700, color: C.warn, marginTop: 4 }}>{problem}</div>}
        <div style={{ fontSize: 10, color: C.soft, marginTop: 4 }}>Saving fills the lines with no category right away. A changed learned rule becomes “written by a person”: picks never change it again. A rule never marks a line as a transfer.</div>
      </div>}

      {past && <div className="rounded-lg p-2 mb-2" style={{ background: C.box, border: '2px solid ' + C.accent }}>
        <div className="flex gap-2 items-center flex-wrap mb-1">
          <div style={{ fontSize: 12, fontWeight: 900 }}>{'Apply to past lines — “' + past.rule.keyword + '” → ' + past.label}</div>
          <div className="flex-1" />
          <span style={{ fontSize: 11 }}>{Object.keys(past.ticks).filter(function (k) { return past.ticks[k]; }).length + ' ticked of ' + past.lines.length + (past.more ? ' (first ' + past.lines.length + ' of ' + past.total + ')' : '')}</span>
          <button onClick={applyPast} disabled={busy} style={btn(true)}>Change the ticked lines</button>
          <button onClick={function () { setPast(null); }} style={btn(false)}>Close</button>
        </div>
        <div style={{ fontSize: 10, color: C.soft, marginBottom: 4 }}>Lines with no category, or filled by another rule, are ticked. A line a person picked is NOT ticked: it changes only if you tick it. Nothing changes until you press the button.</div>
        {!past.lines.length ? <div style={{ fontSize: 12 }}>Every line this rule fits already has its category.</div>
          : <div style={{ maxHeight: 360, overflow: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}><input type="checkbox" aria-label="Tick all" checked={past.lines.every(function (l) { return past.ticks[l.id]; })} onChange={function (e) { var t = {}; if (e.target.checked) { past.lines.forEach(function (l) { t[l.id] = true; }); } setPast(Object.assign({}, past, { ticks: t })); }} /></th>
              <th style={th}>Date</th><th style={th}>Description</th><th style={Object.assign({}, th, { textAlign: 'right' })}>Amount</th><th style={th}>Category now</th><th style={th}>Why</th></tr></thead>
            <tbody>{past.lines.map(function (l) {
              return <tr key={l.id}>
                <td style={td}><input type="checkbox" aria-label="Tick this line" checked={!!past.ticks[l.id]} onChange={function (e) { var t = Object.assign({}, past.ticks); t[l.id] = e.target.checked; setPast(Object.assign({}, past, { ticks: t })); }} /></td>
                <td style={td}>{l.date}</td><td style={td}>{l.text}</td>
                <td style={Object.assign({}, td, { textAlign: 'right', whiteSpace: 'nowrap' })}>{(l.direction === 'in' ? '+' : '−') + money(l.amount)}</td>
                <td style={td}>{l.now_label || '—'}</td>
                <td style={Object.assign({}, td, { color: l.kind === 'person' ? C.warn : C.soft, fontWeight: l.kind === 'person' ? 800 : 400 })}>{PAST_KIND_WORDS[l.kind]}</td></tr>;
            })}</tbody></table></div>}
      </div>}

      {!rules.length ? <div style={{ fontSize: 12, color: C.soft }}>No rules here.</div>
        : <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>Words on the line</th><th style={th}>In / out</th><th style={th}>Bank account</th><th style={th}>Amount</th><th style={th}>Category</th>
            <th style={th}>Made</th><th style={th}>Who</th><th style={Object.assign({}, th, { textAlign: 'right' })}>Lines filled</th><th style={th}>On / off</th><th style={th}></th></tr></thead>
          <tbody>{rules.map(function (r) {
            return <tr key={r.id} style={{ opacity: r.active ? 1 : 0.6 }}>
              <td style={Object.assign({}, td, { fontWeight: 800 })}>{r.keyword}{r.match_mode !== 'phrase' ? <span style={{ fontSize: 9, color: C.soft }}>{' (' + (r.match_mode === 'all_keywords' ? 'all these words' : 'any of these words') + ')'}</span> : null}
                {r.third_party_payer ? <div style={{ fontSize: 9, color: C.soft }}>{'🏢 also marks: sent to ' + r.third_party_payer}</div> : null}</td>
              <td style={td}>{RULE_DIRECTION_WORDS[r.direction]}</td>
              <td style={td}>{r.account_id ? (accLabel[r.account_id] || 'One account') : (r.account_hidden ? 'An account you cannot see' : 'Any')}</td>
              <td style={Object.assign({}, td, { whiteSpace: 'nowrap' })}>{amountWords(r)}</td>
              <td style={td}>{r.category_key ? (catLabel[r.category_key] || r.category_key) : '—'}{r.gives_transfer ? <div style={{ fontSize: 10, fontWeight: 800, color: C.warn }}>Never fills a line: a transfer has two sides, so a person pairs it. Change the category or delete this rule.</div> : null}</td>
              <td style={td}>{RULE_SOURCE_WORDS[r.source]}</td>
              <td style={td}>{r.who}<div style={{ fontSize: 9, color: C.soft }}>{day(r.updated_at)}</div></td>
              <td style={Object.assign({}, td, { textAlign: 'right' })}>{r.filled}</td>
              <td style={td}><button onClick={function () { onOff(r, !r.active, false); }} disabled={busy || r.account_hidden || !canChange} style={btn(r.active)} aria-label={r.active ? 'Switch the rule off' : 'Switch the rule on'}>{r.active ? 'On' : 'Off'}</button></td>
              <td style={Object.assign({}, td, { whiteSpace: 'nowrap' })}>{canChange && <span>
                <button onClick={function () { setForm({ id: r.id, keyword: r.keyword, match_mode: r.match_mode, direction: r.direction, account_id: r.account_id || '', amount_min: r.amount_min === null ? '' : String(r.amount_min), amount_max: r.amount_max === null ? '' : String(r.amount_max), category_key: r.category_key || '' }); setMsg(''); }} disabled={busy || r.account_hidden} style={btn(false)}>✎ Change</button>{' '}
                {r.active && <button onClick={function () { openPast(r); }} disabled={busy} style={btn(false)} title="See every line this rule fits that has another category — nothing changes until you tick and press">Apply to past lines</button>}{' '}
                {r.active && <button onClick={function () { onOff(r, false, true); }} disabled={busy || r.account_hidden} style={Object.assign(btn(false), { color: C.bad })}>Delete</button>}</span>}</td>
            </tr>;
          })}</tbody></table></div>}
    </div>}
  </div>;
}
