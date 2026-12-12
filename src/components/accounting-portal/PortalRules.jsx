'use client';
// Tax portal → Income & expenses: category rules made from the Tax portal (v55.83-AGZ; Max 12 Dec 2026: "how we can create the rules in the
// tax portal"). RuleForm = "Make a rule" from a Hub bank line, or a new / changed rule; RulesBox = the company's rules with the same change
// and switch off / on (KTC: remove / restore) the Hub's own rules screens have. Every save goes to the SAME route the Hub uses
// (portal-line-rules.js), which checks the person again; this screen only shows what it answers. Rules apply to Hub bank lines only —
// never to the Wave history. SWC-safe: var + string concatenation.
import { useEffect, useMemo, useState } from 'react';
import { hubFetch } from '../../lib/hub-fetch';
import { IE_RULES_SENTENCE, IE_RULE_WHEN, IE_DIRECTION_WORDS, ieRuleModes, ieModeHint, ieRuleProblem, ieRulesListRequest, ieRuleCatsRequest, ieRuleSaveRequest, ieRuleOnOffRequest,
  ieRuleCats, ieRulesOf, ieRuleCatChoices, ieRuleWords, ieRuleSavedWords, ieRuleEdit, ieRuleNew, ieRuleLostReadback, IE_RULE_LOST } from '../../lib/portal-line-rules';
import { THEME, cell, num, head, headNum, ctl, on } from './portal-theme';

var C = THEME; var GOLD = C.gold || '#c9a640';
var NAME = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
var LOST = 'Not confirmed: the answer did not come back. The rules are read again — check the list before saving again.';

// one call to a Hub rules route (the person's own sign-in goes with it)
export function rulesCall(req) {
  return hubFetch(req.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req.body) })
    .then(function (r) {
      function unreadable() { return { ok: false, lost: true, error: 'The answer was not readable (' + r.status + ').' }; }
      return r.json().then(function (j) { if (!j || typeof j !== 'object' || Array.isArray(j)) { return unreadable(); } j.http_status = r.status; return j; }, unreadable);
    })
    .catch(function (e) { return { ok: false, lost: true, error: 'Could not reach the Hub: ' + ((e && e.message) || 'network') }; });
}

var small = Object.assign({}, ctl, { padding: '3px 10px', fontSize: 12 });
var gold = Object.assign({}, ctl, { background: GOLD, color: '#000', borderColor: GOLD, fontWeight: 800 });

// props: company, form (draft), cats (optional: the company's categories, else read here), onSaved(words, answer), onCancel, title
export function RuleForm(props) {
  var company = props.company;
  var [f, setF] = useState(props.form); var [cats, setCats] = useState(props.cats || null); var [msg, setMsg] = useState(''); var [saving, setSaving] = useState(false);
  var [unsure, setUnsure] = useState(false); // a save whose answer was lost: locked until the rules are read again (never saved twice by itself)
  useEffect(function () {
    if (props.cats) { setCats(props.cats); return undefined; }
    var live = true;
    rulesCall(ieRuleCatsRequest(company)).then(function (j) { if (!live) { return; } if (j && j.ok) { setCats(ieRuleCats(company, j)); } else { setCats([]); setMsg((j && j.error) || 'The categories could not be read.'); } });
    return function () { live = false; };
  }, [company, props.cats]); // eslint-disable-line react-hooks/exhaustive-deps
  var modes = ieRuleModes(company);
  var choices = ieRuleCatChoices(cats || [], company === 'ktc' ? 'any' : f.direction);
  var problem = ieRuleProblem(company, f);
  // a direction the chosen category cannot take clears the category (as the Hub's rule form does)
  function set(k, v) {
    var x = Object.assign({}, f); x[k] = v;
    if (k === 'direction' && x.category_key && !ieRuleCatChoices(cats || [], v).some(function (c) { return c.key === x.category_key; })) { x.category_key = ''; }
    setF(x); setMsg('');
  }
  function save() {
    if (problem || saving || unsure) { return; }
    setSaving(true); setMsg('');
    rulesCall(ieRuleSaveRequest(company, f)).then(function (j) {
      setSaving(false);
      if (j && j.ok) { if (props.onSaved) { props.onSaved(ieRuleSavedWords(company, j, !!f.from_line), j); } return; }
      if (j && j.lost) {
        setUnsure(true); setMsg(IE_RULE_LOST.checking); if (props.onLost) { props.onLost(); }
        ieRuleLostReadback(company, f, rulesCall).then(function (rb) {
          if (rb.state === 'saved') { setUnsure(false); if (props.onSaved) { props.onSaved(IE_RULE_LOST.saved, rb.answer); } return; }
          if (rb.state === 'not_saved') { setUnsure(false); setMsg(IE_RULE_LOST.notSaved); return; }
          setMsg(IE_RULE_LOST.unknown); // stays locked: only Cancel
        });
        return;
      }
      setMsg((j && j.error) || 'Not saved. Nothing was changed.');
    });
  }
  var keyword = f.match_mode && f.match_mode !== 'phrase';
  return <div style={{ border: '1px solid ' + GOLD, background: '#14110a', padding: '8px 10px' }} aria-label={props.title || 'Make a rule'}>
    <div style={{ fontWeight: 800, color: GOLD, marginBottom: 6 }}>{props.title || 'Make a rule'} · {NAME[company]}</div>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      {modes.length > 1 && <select value={f.match_mode} onChange={function (e) { set('match_mode', e.target.value); }} style={ctl} aria-label="How the rule matches" disabled={saving}>
        {modes.map(function (m) { return <option key={m[0]} value={m[0]}>{m[1]}</option>; })}</select>}
      {modes.length === 1 && <span style={{ color: C.dim, fontSize: 13 }}>{modes[0][1]}</span>}
      <input type="text" value={f.match_text} maxLength={120} onChange={function (e) { set('match_text', e.target.value); }} aria-label={keyword ? 'The words' : 'The description contains'}
        placeholder={keyword ? 'e.g. acme, freight' : 'e.g. acme freight'} style={Object.assign({}, ctl, { cursor: 'text', minWidth: 220 })} disabled={saving} />
      {company !== 'ktc' && <select value={f.direction} onChange={function (e) { set('direction', e.target.value); }} style={ctl} aria-label="Money direction" disabled={saving}>
        {['any', 'out', 'in'].map(function (d) { return <option key={d} value={d}>{IE_DIRECTION_WORDS[d]}</option>; })}</select>}
      <select value={f.category_key} onChange={function (e) { set('category_key', e.target.value); }} style={Object.assign({}, ctl, { minWidth: 220 })} aria-label="Category" disabled={saving || cats === null}>
        <option value="">{cats === null ? 'Reading the categories…' : 'Pick the category…'}</option>
        {choices.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
        {f.category_key && !choices.some(function (c) { return c.key === f.category_key; }) && <option value={f.category_key}>{f.category_key} (switched off or another direction)</option>}
      </select>
      <button type="button" onClick={save} disabled={!!problem || saving || unsure} style={gold} title={problem || ''}>{saving ? 'Saving…' : unsure ? 'Not confirmed' : 'Save rule'}</button>
      <button type="button" onClick={props.onCancel} disabled={saving} style={ctl}>Cancel</button>
    </div>
    <div style={{ color: C.dim, fontSize: 12, marginTop: 6 }}>{ieModeHint(f.match_mode)}{problem ? ' · ' + problem : ''}</div>
    <div style={{ color: C.text, fontSize: 12, marginTop: 4 }}>{IE_RULES_SENTENCE} {IE_RULE_WHEN[company]}</div>
    {f.third_party_payer ? <div style={{ color: C.dim, fontSize: 12, marginTop: 4 }}>This rule also marks money-out lines as sent to {f.third_party_payer}; that part is kept as it is (it is changed in the Hub’s Expense rules).</div> : null}
    {msg && <div role="alert" style={{ color: msg === LOST ? GOLD : '#f87171', fontWeight: 700, marginTop: 6 }}>{msg}</div>}
  </div>;
}

// props: company, mayEdit, onClose, onChanged (a KTC save filled lines: the reports read again)
export default function RulesBox(props) {
  var company = props.company;
  var [rules, setRules] = useState(null); var [cats, setCats] = useState(null); var [err, setErr] = useState(''); var [note, setNote] = useState('');
  var [find, setFind] = useState(''); var [form, setForm] = useState(null); var [busy, setBusy] = useState(''); var [ask, setAsk] = useState(null); var [showOff, setShowOff] = useState(false);
  function load() {
    setErr('');
    var reqs = company === 'ktc' ? [rulesCall(ieRulesListRequest('ktc'))] : [rulesCall(ieRulesListRequest(company)), rulesCall(ieRuleCatsRequest(company))];
    return Promise.all(reqs).then(function (rs) {
      var a = rs[0]; var c = company === 'ktc' ? rs[0] : rs[1];
      if (!a || !a.ok) { setRules([]); setErr((a && a.error) || 'The rules could not be read.'); return; }
      setRules(ieRulesOf(company, a)); setCats(c && c.ok ? ieRuleCats(company, c) : []);
      if (a.sql_missing) { setNote(a.sql_missing); }
    });
  }
  useEffect(function () { setRules(null); setForm(null); setNote(''); load(); }, [company]); // eslint-disable-line react-hooks/exhaustive-deps
  var labelOf = useMemo(function () { var m = {}; (cats || []).forEach(function (c) { m[c.key] = c.label; }); return m; }, [cats]);
  var shown = useMemo(function () {
    var q = find.trim().toLowerCase();
    return (rules || []).filter(function (r) { return (showOff || r.active) && (!q || (r.match_text + ' ' + (labelOf[r.category_key] || r.category_key) + ' ' + (r.third_party_payer || '')).toLowerCase().indexOf(q) >= 0); });
  }, [rules, find, showOff, labelOf]);
  function onOff(r, turnOn) {
    if (busy) { return; }
    setBusy(r.id); setAsk(null); setNote('');
    rulesCall(ieRuleOnOffRequest(company, r, turnOn)).then(function (j) {
      setBusy('');
      if (j && j.ok) { setNote(turnOn ? 'Switched on: ' + ieRuleWords(r, labelOf[r.category_key]) : 'Switched off (kept in the history; lines it already filled keep their category): ' + ieRuleWords(r, labelOf[r.category_key])); if (company === 'ktc' && turnOn && props.onChanged) { props.onChanged(); } load(); return; }
      if (j && j.lost) { setNote(LOST); load(); return; }
      setErr((j && j.error) || 'Not saved. Nothing was changed.');
    });
  }
  var offWord = company === 'ktc' ? 'Remove' : 'Switch off'; var onWord = company === 'ktc' ? 'Restore' : 'Switch on';
  var offCount = (rules || []).filter(function (r) { return !r.active; }).length;
  return <section aria-label={'Category rules — ' + NAME[company]} style={{ background: C.panel, border: '1px solid ' + C.line, borderTop: '3px solid ' + GOLD, padding: '12px 14px', marginBottom: 12 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
      <div>
        <div style={{ fontSize: 17, fontWeight: 800 }}>Category rules — {NAME[company]}</div>
        <div style={{ color: C.text, fontSize: 13, marginTop: 3 }}>{IE_RULES_SENTENCE}</div>
        <div style={{ color: C.dim, fontSize: 12, marginTop: 2 }}>{IE_RULE_WHEN[company]} The same rules as in the Hub.</div>
      </div>
      <span style={{ display: 'inline-flex', gap: 6 }}>
        {props.mayEdit && !form && <button type="button" style={gold} onClick={function () { setForm(ieRuleNew(company)); setNote(''); }}>+ New rule</button>}
        <button type="button" style={ctl} onClick={props.onClose}>Close rules</button>
      </span>
    </div>
    {!props.mayEdit && <div style={{ color: C.dim, fontSize: 12, marginTop: 6 }}>You can see the rules; changing them is for the people the super admin allows ({company === 'ktc' ? '“Bank: Categorize Transactions”' : '“' + NAME[company] + ' books: Manage”'}).</div>}
    {err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '7px 12px', marginTop: 8, fontWeight: 600 }}>{err}</div>}
    {note && <div role="status" style={{ background: note === LOST ? C.check : C.ok, color: '#000', padding: '7px 12px', marginTop: 8, fontWeight: 700 }}>{note}</div>}
    {form && <div style={{ marginTop: 10 }}><RuleForm company={company} form={form} cats={cats || undefined} title={form.id ? 'Change this rule' : 'New rule'}
      onCancel={function () { setForm(null); }} onLost={load}
      onSaved={function (words, j) { setForm(null); setNote(words); if (company === 'ktc' && j && ((j.applied_now && j.applied_now.applied > 0) || j.possibly_applied) && props.onChanged) { props.onChanged(); } load(); }} /></div>}
    {rules === null && !err && <div style={{ color: C.dim, marginTop: 10 }}>Reading the rules…</div>}
    {rules && <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '10px 0 8px' }}>
        <input type="search" value={find} onChange={function (e) { setFind(e.target.value); }} placeholder="Find a rule (words or category)…" aria-label="Find a rule" style={Object.assign({}, ctl, { cursor: 'text', minWidth: 260 })} />
        {offCount > 0 && <button type="button" aria-pressed={showOff} onClick={function () { setShowOff(!showOff); }} style={Object.assign({}, ctl, showOff ? on : {})}>{showOff ? 'Hide' : 'Show'} switched-off rules ({offCount})</button>}
        <span style={{ color: C.dim, fontSize: 12 }}>{shown.length} of {rules.length} rule{rules.length === 1 ? '' : 's'}</span>
      </div>
      <div style={{ overflowX: 'auto', border: '1px solid ' + C.line, maxHeight: 420, overflowY: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
          <thead><tr><th style={head}>When a bank line…</th><th style={head}>Gets the category</th><th style={headNum}>Used</th><th style={head}></th></tr></thead>
          <tbody>
            {shown.map(function (r) {
              var asking = ask === r.id;
              return <tr key={r.id} style={r.active ? null : { color: C.dim }}>
                <td style={cell}>{ieRuleWords(r, labelOf[r.category_key]).split(' → ')[0]}{!r.active && <span style={{ background: '#3f3f46', color: '#fff', fontSize: 11, fontWeight: 700, padding: '1px 6px', marginLeft: 6 }}>switched off</span>}</td>
                <td style={cell}>{r.category_key ? (labelOf[r.category_key] || r.category_key) : (r.third_party_payer ? 'Marked as sent to ' + r.third_party_payer : '—')}</td>
                <td style={num}>{r.hits}×</td>
                <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>
                  {props.mayEdit && r.active && !asking && <button type="button" style={Object.assign({}, small, { borderColor: GOLD, color: GOLD, marginRight: 6 })} disabled={!!busy} onClick={function () { setForm(ieRuleEdit(r)); setNote(''); }}>Change</button>}
                  {props.mayEdit && r.active && !asking && <button type="button" style={small} disabled={!!busy} onClick={function () { if (company === 'ktc') { setAsk(r.id); } else { onOff(r, false); } }}>{busy === r.id ? 'Saving…' : offWord}</button>}
                  {props.mayEdit && asking && <span style={{ fontSize: 12 }}>Remove this rule? It stops at once; lines it already filled keep their category (kept in the history). <button type="button" style={Object.assign({}, small, { background: C.gap, borderColor: C.gap, color: '#fff' })} onClick={function () { onOff(r, false); }}>Yes, remove</button> <button type="button" style={small} onClick={function () { setAsk(null); }}>No</button></span>}
                  {props.mayEdit && !r.active && <button type="button" style={small} disabled={!!busy} onClick={function () { onOff(r, true); }}>{busy === r.id ? 'Saving…' : onWord}</button>}
                </td>
              </tr>;
            })}
            {shown.length === 0 && <tr><td colSpan={4} style={Object.assign({}, cell, { color: C.dim })}>{rules.length ? 'No rule matches “' + find + '”.' : 'No rules yet.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </>}
  </section>;
}
