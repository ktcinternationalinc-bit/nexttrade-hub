'use client';
// v55.83-PI — Accounting > 🏷 Categories & Rules (Max, Nov 6): "create
// categories to mark expenses.. automatically remember previous selections..
// a verified tab.. but verified will not prevent it from being counted
// against the expense.. rules automatically saved and updated if i manually
// change something.. a rules tab to create new rules for expenses."
//
// Three panels: ① Categories (add your own), ② Rules (manual + learned, with
// hit counts; ▶ apply now), ③ Expenses with Unverified / Verified / All —
// verify is a HUMAN STAMP only, the expense counts the same either way.
import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { bankSessionHeaders } from '../lib/bank-visibility-client';
import { US_WAVE_BUSINESS_ID } from '../lib/business-of'; // v55.83-PQ — Wave link
import DuplicateCheckPanel from './DuplicateCheckPanel'; // v55.83-SO
import BankRuleMatchFields from './BankRuleMatchFields';
import { ALL_KEYWORDS_MATCH, ANY_KEYWORD_MATCH, parseRuleMatch, ruleMatchLabel } from '../lib/bank-rule-match';
import { hubFetch } from '../lib/hub-fetch'; // v55.83-WQ — every accounting call carries the signed-in person's token
import CategoryRulesPanel from './CategoryRulesPanel'; // v55.83-AHK — the one Rules page (KTC, Nextrade, RTM; the same in the Tax portal)

var KINDS = ['income', 'cogs', 'expense', 'other_income', 'other_expense', 'transfer', 'not_pnl']; // v55.83-PW — QuickBooks-style types
var KIND_LABELS = { income: 'Income', cogs: 'Cost of goods sold', expense: 'Expense', other_income: 'Other income', other_expense: 'Other expense', transfer: 'Transfer', not_pnl: 'Not P&L (loan/owner)' };
function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

export default function ExpenseRulesTab(props) {
  var userProfile = props.userProfile;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var modulePerms = props.modulePerms || {};
// v55.83-SA (Max, Nov 12 07:27: "Why are people not seeing bills when they have permission") — owner / admin = every switch
  // (the permissions box says "always (admin)" and the server already agrees); the screen gates now say the same.
  // v55.83-UG — when the rules last ran by themselves (after a bank sync or on the 15-minute timer)
  var sLr = useState(null); var lastRun = sLr[0]; var setLastRun = sLr[1];
  var canUse = isSuperAdmin || modulePerms['bank.classify'] === true; /* v55.83-UG (Max, Nov 18: "the admin should not just have access, i need to give him access") — only the super admin bypasses; admins/owners use their switches */
  var toast = props.toast || { success: function () {}, error: function () {} };

  var s1 = useState([]); var cats = s1[0]; var setCats = s1[1];
  var s2 = useState([]); var rules = s2[0]; var setRules = s2[1];
  var s3 = useState([]); var exps = s3[0]; var setExps = s3[1];
  var s4 = useState('unverified'); var filter = s4[0]; var setFilter = s4[1];
  var s5 = useState(false); var busy = s5[0]; var setBusy = s5[1];
  var s6 = useState(''); var newCat = s6[0]; var setNewCat = s6[1];
  var sK = useState('expense'); var newKind = sK[0]; var setNewKind = sK[1]; // v55.83-PW
  var s7 = useState({ match_text: '', match_mode: ALL_KEYWORDS_MATCH, classification: '', third_party_payer: '' }); var nr = s7[0]; var setNr = s7[1];
  // v55.83-SW — find a rule / a bank description, and rules that mark a line as sent to RTM / NextTrade
  var sFq = useState(''); var findQ = sFq[0]; var setFindQ = sFq[1];
  var sPt = useState([]); var parties = sPt[0]; var setParties = sPt[1];
  var sFr = useState(false); var flagReady = sFr[0]; var setFlagReady = sFr[1];
  var sSh = useState(false); var sqlHelp = sSh[0]; var setSqlHelp = sSh[1]; // v55.83-SX — the one-time setup steps, shown on the screen
  var s8 = useState(null); var needsSql = s8[0]; var setNeedsSql = s8[1];
  var s9 = useState({}); var catDraft = s9[0]; var setCatDraft = s9[1];
  // v55.83-QV (Max, Nov 8 11:16) — test / edit / remove rules
  var sQ1 = useState(null); var preview = sQ1[0]; var setPreview = sQ1[1];   // {rule|null, match_text, ...counts, sample}
  var sQ2 = useState(null); var editRule = sQ2[0]; var setEditRule = sQ2[1]; // {id, match_text, classification}
  var sQ3 = useState(false); var showRemoved = sQ3[0]; var setShowRemoved = sQ3[1];
  var sW = useState(null); var waveAccts = sW[0]; var setWaveAccts = sW[1]; // v55.83-PQ — Wave chart for the link editor
  var sW2 = useState(false); var showWave = sW2[0]; var setShowWave = sW2[1];
  var sPr = useState(null); var pairPanel = sPr[0]; var setPairPanel = sPr[1]; // v55.83-PQ — {txn, candidates} transfer pairing
  var sSg = useState(null); var suggestions = sSg[0]; var setSuggestions = sSg[1]; // v55.83-PR — scanned transfer pairs
  var sTw = useState(0); var twice = sTw[0]; var setTwice = sTw[1]; // v55.83-SO — bank lines that are in the Hub twice (left out of the pairs)
  var sTr = useState(null); var trReport = sTr[0]; var setTrReport = sTr[1];       // v55.83-PR — intra-company transfer register
  var sTf = useState('2026-01-01'); var trFrom = sTf[0]; var setTrFrom = sTf[1];
  var sTt = useState(new Date().toISOString().substring(0, 10)); var trTo = sTt[0]; var setTrTo = sTt[1];

  function api(action, payload) {
    return hubFetch('/api/accounting/expense-rules', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: action, payload: payload || {}, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); });
  }
  function loadAll() {
    api('list').then(function (j) {
      if (j && j.ok) { setCats(j.categories || []); setRules(j.rules || []); setParties(j.parties || []); setFlagReady(j.flag_ready !== false); setNeedsSql(null); setLastRun(j.last_run || null); }
      else if (j && j.needs_sql) { setNeedsSql(j.error); }
      else if (j) { toast.error(j.error || 'Could not load.'); }
    });
    loadExpenses(filter);
  }
  function loadExpenses(f) {
    api('expenses', { filter: f }).then(function (j) {
      if (j && j.ok) { setExps(j.expenses || []); }
      else if (j && j.needs_sql) { setNeedsSql(j.error); }
    });
  }
  useEffect(function () { if (canUse) { loadAll(); } }, []); // eslint-disable-line

  if (!canUse) {
    return <div className="rounded-xl p-4 text-sm" style={{ background: '#ffffff', border: '1px solid #e2e8f0', color: '#334155' }}>
      Categories &amp; Rules needs the <b>Bank: Categorize Transactions</b> permission — ask an admin in Settings → 🏦 Banking & Accounting Access.</div>;
  }

  function addCategory() {
    if (!newCat.trim()) { return; }
    setBusy(true);
    api('save_category', { label: newCat.trim(), kind: newKind }).then(function (j) {
      if (j && j.ok) { toast.success('Category "' + newCat.trim() + '" added.'); setNewCat(''); loadAll(); }
      else { toast.error((j && j.error) || 'Could not add the category.'); }
    }).finally(function () { setBusy(false); });
  }
  function changeKind(c, kind) {
    setBusy(true);
    api('save_category', { id: c.id, label: c.label, kind: kind }).then(function (j) {
      if (j && j.ok) { toast.success(c.label + ' → ' + (KIND_LABELS[kind] || kind) + '. Reports updated.'); loadAll(); }
      else { toast.error((j && j.error) || 'Could not change the type.'); }
    }).finally(function () { setBusy(false); });
  }
  function toggleCat(c) {
    setBusy(true);
    api('toggle_category', { id: c.id, active: !(c.active === true) }).then(function (j) {
      if (j && j.ok) { loadAll(); } else { toast.error((j && j.error) || 'Could not update.'); }
    }).finally(function () { setBusy(false); });
  }
  function rulePayload(rule) {
    var payload = { id: rule.id, match_text: rule.match_text, match_mode: rule.match_mode, classification: rule.classification || '', auto_apply: rule.auto_apply !== false, active: true };
    if (flagReady) { payload.third_party_payer = rule.third_party_payer || ''; }
    return payload;
  }
  function addRule() {
    setBusy(true);
    api('save_rule', rulePayload(nr)).then(function (j) {
      if (j && j.ok && j.applied_now && j.applied_now.flagged > 0) { toast.success('🏢 ' + j.applied_now.flagged + ' money-out line(s) marked as sent to ' + nr.third_party_payer + '.'); }
      if (j && j.ok) { toast.success('Rule saved and applied now to ' + ((j.applied_now && j.applied_now.applied) || 0) + ' matching line(s)' + (j.applied_now && j.applied_now.left_people ? ' · ' + j.applied_now.left_people + ' kept a person\'s pick (use 🔍 test → apply to all to replace them)' : '') + '. It keeps applying automatically.'); setNr({ match_text: '', match_mode: nr.match_mode, classification: '', third_party_payer: '' }); loadAll(); }
      else { toast.error((j && j.error) || 'Could not save the rule.'); }
    }).finally(function () { setBusy(false); });
  }
  function ruleActive(r, active) {
    setBusy(true);
    var call = active ? api('save_rule', rulePayload(r)) : api('deactivate_rule', { id: r.id });
    call.then(function (j) {
      if (j && j.ok) { loadAll(); } else { toast.error((j && j.error) || 'Could not update the rule.'); }
    }).finally(function () { setBusy(false); });
  }
  function testRule(r, text, draft) {
    setBusy(true);
    api('rule_preview', r ? { id: r.id } : Object.assign({ match_text: text }, draft && rulePayload(draft))).then(function (j) {
      if (j && j.ok) { setPreview(Object.assign({ rule: r || null }, j)); }
      else { toast.error((j && j.error) || 'Could not test the rule.'); }
    }).finally(function () { setBusy(false); });
  }
  // v55.83-RC (Max 13:59: "clicking on apply is not working") — the button was
  // DISABLED whenever every match already had a person's category, and a
  // server timeout gave no message at all. Now: always clickable, a clear
  // result every time (including "0 — all already right"), and an explicit
  // "replace people's picks" choice. Verified rows are never changed.
  function applyOne(r, overwritePeople) {
    if (overwritePeople === true && !window.confirm('Apply "' + r.match_text + '" to EVERY matching line, replacing categories people picked?\n\nVerified lines are never changed.')) { return; }
    setBusy(true);
    api('apply_rule_now', { id: r.id, overwrite_people: overwritePeople === true }).then(function (j) {
      if (j && j.ok) {
        if (j.flagged > 0) { toast.success('🏢 ' + j.flagged + ' money-out line(s) marked as sent to ' + (r.third_party_payer || 'the company') + '.'); }
        if (j.flag_error) { toast.error('The category was applied, but the company mark was not: ' + j.flag_error); }
        toast.success('Applied to ' + j.applied + ' of ' + (j.matches || 0) + ' matching line(s)' + (j.already_right ? ' · ' + j.already_right + ' already had this category' : '') + (j.skipped_human ? ' · ' + j.skipped_human + ' kept a person\'s pick' : '') + (j.skipped_verified ? ' · ' + j.skipped_verified + ' verified, untouched' : '') + '.');
        setPreview(null); loadAll();
      } else { toast.error((j && j.error) || 'Could not apply the rule.'); }
    }).catch(function () { toast.error('The apply did not answer — try again; nothing half-done is left behind (each line is only set once).'); })
      .finally(function () { setBusy(false); });
  }
  function saveEdit() {
    if (!editRule) { return; }
    setBusy(true);
    api('save_rule', rulePayload(editRule)).then(function (j) {
      if (j && j.ok && j.applied_now && j.applied_now.flagged > 0) { toast.success('🏢 ' + j.applied_now.flagged + ' money-out line(s) marked as sent to ' + editRule.third_party_payer + '.'); }
      if (j && j.ok) { toast.success('Rule updated and applied now to ' + ((j.applied_now && j.applied_now.applied) || 0) + ' line(s); it keeps applying automatically.'); setEditRule(null); loadAll(); }
      else { toast.error((j && j.error) || 'Could not save the rule.'); }
    }).finally(function () { setBusy(false); });
  }
  function removeRule(r) {
    if (!window.confirm('Remove the rule "' + r.match_text + '"?\n\nIt stops applying immediately and disappears from this list. Transactions it already categorized KEEP their category. (Kept in history — "show removed" brings it back.)')) { return; }
    ruleActive(r, false);
  }
  function applyNow() {
    setBusy(true);
    api('apply_rules').then(function (j) {
      if (j && j.ok) { toast.success('Rules applied to ' + ((j.result && j.result.applied) || 0) + ' expense(s) (scanned ' + ((j.result && j.result.scanned) || 0) + ').'); loadAll(); }
      else { toast.error((j && j.error) || 'Could not apply rules.'); }
    }).finally(function () { setBusy(false); });
  }
  function recategorize(t, cls) {
    if (!cls) { return; }
    setBusy(true);
    // Same classify action as everywhere else — the server LEARNS the pick
    // (upserts the rule), so a manual change updates the rule automatically.
    var patch = { classification: cls, category_source: 'classification' };
    bankSessionHeaders(supabase, true).then(function (h) {
      return fetch('/api/accounting/bank-write', { method: 'POST', headers: h,
        body: JSON.stringify({ action: 'classify', bank_transaction_id: t.id, patch: patch, user_id: userProfile && userProfile.id }) });
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && (j.ok || j.success)) {
        toast.success('Categorized — rule remembered.'); if (j.look_alikes && j.look_alikes.error) { toast.error('Look-alike lines NOT updated: ' + j.look_alikes.error, { duration: 9000 }); } /* v55.83-TZ */ loadExpenses(filter); loadAll();
        // v55.83-PR — picking "transfer" offers the other leg; v55.83-AHL — unless it was paired by itself (exactly one line could be it)
        if (cls === 'transfer' && !t.transfer_group_id && j.auto_paired && (j.auto_paired.paired || []).length) { toast.success('Paired with its other side by itself (same amount, the other way, within 3 days, another account).'); }
        else if (cls === 'transfer' && !t.transfer_group_id) { openPair(t); }
      }
      else { toast.error((j && j.error) || 'Could not categorize.'); }
    }).finally(function () { setBusy(false); });
  }
  function scanTransfers() {
    setBusy(true);
    api('transfer_suggestions').then(function (j) {
      if (j && j.ok) { setSuggestions(j.suggestions || []); setTwice(j.recorded_twice || 0); if ((j.suggestions || []).length === 0) { toast.success('Scanned all accounts — no unlinked transfer pairs found.'); } }
      else { toast.error((j && j.error) || 'Scan failed.'); }
    }).finally(function () { setBusy(false); });
  }
  function acceptSuggestion(sg) {
    setBusy(true);
    api('pair_transfer', { a: sg.out.id, b: sg.inn.id }).then(function (j) {
      if (j && j.ok) { toast.success('Linked as an intra-company transfer ↔'); setSuggestions((suggestions || []).filter(function (x) { return x !== sg; })); loadTransfersReport(); loadExpenses(filter); }
      else { toast.error((j && j.error) || 'Could not link.'); }
    }).finally(function () { setBusy(false); });
  }
  function loadTransfersReport() {
    api('transfers_report', { from: trFrom, to: trTo }).then(function (j) {
      if (j && j.ok) { setTrReport(j); }
    });
  }
  function trCsv() {
    if (!trReport) { return; }
    var lines = ['date,from_account,to_account,amount_usd,legs'];
    (trReport.transfers || []).forEach(function (g) { lines.push((g.date || '') + ',"' + String(g.from_account || '?').replace(/"/g, '""') + '","' + String(g.to_account || '?').replace(/"/g, '""') + '",' + g.amount.toFixed(2) + ',' + g.legs); });
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'intra-company-transfers-' + trFrom + '_to_' + trTo + '.csv'; a.click();
  }
  function openPair(t) {
    setBusy(true);
    api('transfer_candidates', { bank_transaction_id: t.id }).then(function (j) {
      if (j && j.ok) { setPairPanel({ txn: j.txn, candidates: j.candidates || [] }); }
      else { toast.error((j && j.error) || 'Could not look for the other leg.'); }
    }).finally(function () { setBusy(false); });
  }
  function doPair(a, b) {
    setBusy(true);
    api('pair_transfer', { a: a, b: b }).then(function (j) {
      if (j && j.ok) { toast.success('Paired ↔ both legs are now ONE transfer — excluded from spending.'); setPairPanel(null); loadExpenses(filter); }
      else { toast.error((j && j.error) || 'Could not pair.'); }
    }).finally(function () { setBusy(false); });
  }
  function unpair(t) {
    setBusy(true);
    api('unpair_transfer', { transfer_group_id: t.transfer_group_id }).then(function (j) {
      if (j && j.ok) { toast.success('Unpaired.'); loadExpenses(filter); }
      else { toast.error((j && j.error) || 'Could not unpair.'); }
    }).finally(function () { setBusy(false); });
  }
  function verify(t, want) {
    setBusy(true);
    api('verify', { bank_transaction_id: t.id, verified: want }).then(function (j) {
      if (j && j.ok) { toast.success(want ? 'Verified ✓' : 'Verification removed.'); loadExpenses(filter); }
      else { toast.error((j && j.error) || 'Could not verify.'); }
    }).finally(function () { setBusy(false); });
  }

  function loadWaveAccts() {
    if (waveAccts) { setShowWave(!showWave); return; }
    setBusy(true);
    hubFetch('/api/wave/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wave_business_id: US_WAVE_BUSINESS_ID, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.ok) { setWaveAccts(j.categories || []); setShowWave(true); }
        else { setWaveAccts([]); setShowWave(true); toast.error(((j && j.error) || 'Could not load the Wave account list.') + ' — category types are still editable.'); }
      }).finally(function () { setBusy(false); });
  }
  function linkWave(c, waveId) {
    var wa = null; (waveAccts || []).forEach(function (w) { if (w.wave_account_id === waveId) { wa = w; } });
    setBusy(true);
    api('save_category', { id: c.id, label: c.label, wave_account_id: waveId || null, wave_account_name: wa ? wa.wave_account_name : null })
      .then(function (j) {
        if (j && j.ok) { toast.success(waveId ? 'Linked — picking this category now also sets the Wave category.' : 'Wave link removed.'); loadAll(); }
        else { toast.error((j && j.error) || 'Could not save the Wave link.'); }
      }).finally(function () { setBusy(false); });
  }
  var activeCats = cats.filter(function (c) { return c.active !== false; });
  var labelOf = {}; cats.forEach(function (c) { labelOf[c.key] = c.label; });
  // v55.83-SW — the rules shown: removed ones only when asked, then narrowed by the find box (description, category or company)
  var match = parseRuleMatch(nr.match_text, nr.match_mode);
  var ruleReady = !match.error && (!!nr.classification || !!nr.third_party_payer);
  var ruleParts = [];
  if (nr.classification) { ruleParts.push('gets the category “' + (labelOf[nr.classification] || nr.classification) + '”'); }
  if (nr.third_party_payer) { ruleParts.push('is marked as money sent to ' + nr.third_party_payer + ' (money-out lines only)'); }
  var ruleSummary = match.error ? match.error
    : (!ruleParts.length ? 'Pick a category, a company, or both.' : 'Every bank line ' + (match.match_mode === ALL_KEYWORDS_MATCH ? 'containing all of ' + match.match_text : match.match_mode === ANY_KEYWORD_MATCH ? 'containing any of ' + match.match_text : 'containing “' + match.match_text + '”') + ' ' + ruleParts.join(' and ') + '.');
  var findKey = findQ.trim().toLowerCase();
  var shownRules = rules.filter(function (r0) { return showRemoved || r0.active !== false; }).filter(function (r0) {
    if (!findKey) { return true; }
    return (String(r0.match_text || '') + ' ' + String(labelOf[r0.classification] || r0.classification || '') + ' ' + String(r0.third_party_payer || '')).toLowerCase().indexOf(findKey) >= 0;
  });

  return <div className="flex flex-col gap-3">
    {needsSql && <div className="rounded-xl p-3 text-xs font-semibold" style={{ background: '#ffedd5', color: '#431407', border: '1px solid #fdba74' }}>
      ⚠ One SQL to run first: paste <b>sql/v55-83-PI-expense-categories-rules.sql</b> into the Supabase SQL Editor. ({needsSql})</div>}

    {/* ① Categories */}
    <div className="rounded-xl p-3" style={{ background: '#ffffff', border: '1px solid #e2e8f0' }}>
      <div className="text-sm font-extrabold mb-2" style={{ color: '#0f172a' }}>🏷 Your expense categories</div>
      <div className="flex gap-1.5 flex-wrap items-center">
        {cats.map(function (c) {
          var on = c.active !== false;
          return <button key={c.id} onClick={function () { toggleCat(c); }} disabled={busy} title={on ? 'Click to hide from dropdowns' : 'Click to re-activate'}
            className="px-2.5 py-1 rounded-full text-[11px] font-bold"
            style={on ? { background: '#d1fae5', color: '#065f46', border: '1px solid #a7f3d0' } : { background: '#f1f5f9', color: '#94a3b8', border: '1px dashed #cbd5e1', textDecoration: 'line-through' }}>
            {c.label}</button>;
        })}
        <input value={newCat} onChange={function (e) { setNewCat(e.target.value); }} placeholder="new category…"
          className="px-2 py-1 rounded-lg border border-slate-300 text-[11px] nt-light" style={{ color: '#0f172a', background: '#ffffff', width: 140 }} />
        <select value={newKind} onChange={function (e) { setNewKind(e.target.value); }} className="px-1.5 py-1 rounded-lg border border-slate-300 text-[11px] nt-light" style={{ color: '#0f172a', background: '#ffffff' }} title="QuickBooks-style type for the new category">
          {KINDS.map(function (k) { return <option key={k} value={k}>{KIND_LABELS[k]}</option>; })}
        </select>
        <button onClick={addCategory} disabled={busy || !newCat.trim()} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: (busy || !newCat.trim()) ? 0.5 : 1 }}>+ add</button>
      </div>
      <div className="text-[10px] mt-1.5" style={{ color: '#64748b' }}>Categories show in every expense dropdown (Books home, Bank Review, here). Deactivating hides a category from pickers — nothing already categorized changes.</div>
      {/* v55.83-PQ (Max): one click → hub + ClickBooks + Wave */}
      <div className="mt-2">
        <button onClick={loadWaveAccts} disabled={busy} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#0e7490', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>
          📚 {showWave ? 'Hide' : 'Edit'} category types & Wave links</button>
        {showWave && waveAccts && <div className="mt-2 rounded-lg p-2" style={{ background: '#f0f9ff', border: '1px solid #bae6fd' }}>
          <div className="text-[10px] font-bold mb-1" style={{ color: '#155e75' }}>Each category has a TYPE, QuickBooks-style — Income / COGS / Expense / Other income / Other expense / Transfer / Not P&L. Types drive TAXABLE INCOME and DEDUCTIBLE SPENDING in every report (loan money and owner money are Not P&L: never income, never deductible). The Wave account link is optional — then ONE pick books it in the hub, ClickBooks AND Wave; an existing Wave category is never overwritten.</div>
          <div className="grid sm:grid-cols-2 gap-1.5">
            {activeCats.map(function (c) {
              return <div key={c.id} className="flex gap-1.5 items-center">
                <span className="text-[11px] font-bold" style={{ color: '#0f172a', minWidth: 130 }}>{c.label}</span>
                <select value={c.kind || 'expense'} onChange={function (e) { changeKind(c, e.target.value); }} disabled={busy} title="QuickBooks-style type — drives taxable income / deductible spending in every report"
                  className="px-1 py-0.5 rounded border border-slate-300 text-[10px] nt-light" style={{ color: c.kind === 'not_pnl' ? '#6b21a8' : '#0f172a', background: '#ffffff', width: 118 }}>
                  {KINDS.map(function (k2) { return <option key={k2} value={k2}>{KIND_LABELS[k2]}</option>; })}
                </select>
                <select value={c.wave_account_id || ''} onChange={function (e) { linkWave(c, e.target.value); }} disabled={busy}
                  className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px] flex-1" style={{ color: '#0f172a', background: '#ffffff' }}>
                  <option value="">— no Wave link —</option>
                  {waveAccts.map(function (w) { return <option key={w.wave_account_id} value={w.wave_account_id}>{w.wave_account_name}{w.type ? ' · ' + w.type : ''}</option>; })}
                </select></div>;
            })}
          </div>
        </div>}
      </div>
    </div>

    {/* v55.83-AHK (Max 13 Dec 2026: "I should be able to see the rules … I should be able to edit the rules") — the one Rules page for
        KTC, Nextrade and RTM. KTC's own rule tools stay below, folded (Test a rule, the 'sent to a company' mark, Apply rules now). */}
    <CategoryRulesPanel companies={['ktc', 'nextrade', 'rtm']} company="ktc" />
    <details><summary className="text-[12px] font-extrabold cursor-pointer px-1" style={{ color: '#0f172a' }}>KTC’s rule tools — test a rule, mark “sent to a company”, apply rules now (the same KTC rules)</summary>
    {/* ② Rules */}
    <div className="rounded-xl p-3" style={{ background: '#ffffff', border: '1px solid #e2e8f0' }}>
      <div className="flex gap-2 items-center flex-wrap mb-2">
        <div className="text-sm font-extrabold" style={{ color: '#0f172a' }}>🤖 Rules — when a bank line contains certain words, the Hub fills it in for you</div>
        <div className="flex-1" />
        {(function () { if (!lastRun || !lastRun.at) { return <span className="text-[11px] font-bold mr-2" style={{ color: '#b45309' }}>Automatic run: not recorded yet (runs after each bank sync and every 15 minutes)</span>; } var mins = Math.round((Date.now() - Date.parse(lastRun.at)) / 60000); var old = mins > 45; return <span className="text-[11px] font-bold mr-2" style={{ color: lastRun.error || old ? '#b91c1c' : '#065f46' }}>{(lastRun.error ? '⚠ Last automatic run failed: ' + lastRun.error + ' · ' : 'Last automatic run: ') + (mins < 1 ? 'just now' : mins < 120 ? mins + ' min ago' : Math.round(mins / 60) + ' h ago') + ' (' + (lastRun.source || 'timer') + ') · ' + (lastRun.filled || 0) + ' line(s) filled' + (old && !lastRun.error ? ' · ⚠ not running on time' : '')}</span>; })()}
        <button onClick={applyNow} disabled={busy} className="px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>▶ Apply rules now</button>
      </div>
      {/* v55.83-SX (Max, Nov 16: "where am I seeing anything dealing with RTM and Nextrade — make it user friendly") — the new rule,
          as two numbered steps in plain words; the companies are BUTTONS you can always see, and when the one-time setup has not
          been done the screen says so and shows the steps instead of a greyed-out box. */}
      <div className="rounded-xl p-3 mb-2" style={{ background: '#f8fafc', border: '2px solid #0f766e' }}>
        <div className="text-[13px] font-extrabold mb-2" style={{ color: '#0f172a' }}>➕ Make a new rule</div>
        <div className="flex gap-2 items-center flex-wrap mb-3">
          <span className="text-[12px] font-extrabold" style={{ color: '#0f172a' }}>1 · When the bank description contains</span>
          <BankRuleMatchFields rule={nr} onChange={setNr} disabled={busy} />
          <button onClick={function () { testRule(null, nr.match_text, nr); }} disabled={busy || !!match.error} title="See which bank lines this text would catch BEFORE saving" className="px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold" style={{ background: '#e0e7ff', color: '#312e81', opacity: (busy || !!match.error) ? 0.5 : 1 }}>🔍 Show me the lines this catches</button>
        </div>
        <div className="text-[12px] font-extrabold mb-1" style={{ color: '#0f172a' }}>2 · Then do this — pick one, or both</div>
        <div className="flex gap-2 items-center flex-wrap mb-1.5 pl-3">
          <span className="text-[12px] font-bold" style={{ color: '#334155', minWidth: 215 }}>Give it the category</span>
          <select value={nr.classification} onChange={function (e) { setNr(Object.assign({}, nr, { classification: e.target.value })); }}
            className="px-2 py-1.5 rounded-lg border border-slate-300 text-[12px] nt-light" style={{ color: '#0f172a', background: '#ffffff' }}>
            <option value="">no category — or pick a category…</option>
            {activeCats.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
          </select>
        </div>
        <div className="flex gap-2 items-center flex-wrap mb-2 pl-3">
          <span className="text-[12px] font-bold" style={{ color: '#334155', minWidth: 215 }}>Mark it as money we SENT TO</span>
          {parties.map(function (x) {
            var onP = nr.third_party_payer === x.name;
            return <button key={x.name} onClick={function () { if (!flagReady) { setSqlHelp(true); return; } setNr(Object.assign({}, nr, { third_party_payer: onP ? '' : x.name })); }}
              title={'Marks matching MONEY-OUT lines as sent to ' + x.name + ' — the same as the 🏢 button on a bank line'}
              className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={onP ? { background: '#1d4ed8', color: '#ffffff', border: '2px solid #1d4ed8' } : { background: '#ffffff', color: '#1e3a8a', border: '2px solid #93c5fd', opacity: flagReady ? 1 : 0.7 }}>{(onP ? '✓ ' : '') + '🏢 ' + x.name}</button>;
          })}
          {nr.third_party_payer ? <button onClick={function () { setNr(Object.assign({}, nr, { third_party_payer: '' })); }} className="px-2 py-1 rounded-lg text-[11px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>✕ neither</button> : null}
          {!flagReady && <button onClick={function () { setSqlHelp(!sqlHelp); }} className="px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold" style={{ background: '#fef3c7', color: '#78350f', border: '1px solid #f59e0b' }}>⚠ Not switched on yet — click for the one-time setup</button>}
        </div>
        {sqlHelp && !flagReady && <div className="rounded-lg p-3 mb-2 ml-3 text-[12px]" style={{ background: '#fffbeb', color: '#78350f', border: '1px solid #f59e0b' }}>
          <div className="font-extrabold mb-1">One-time setup to turn on the RTM Capital / NextTrade Industries buttons</div>
          <div>1. Open supabase.com in your browser and sign in.</div>
          <div>2. Click the Hub’s project.</div>
          <div>3. In the left menu click “SQL Editor”, then “New query”.</div>
          <div>4. On this computer open the file <b>sql/v55-83-SW-rule-party-flag.sql</b> (inside the nexttrade-hub folder) with Notepad. Select all, copy, paste it into the query box.</div>
          <div>5. Click “Run”. It should say Success.</div>
          <div>6. Come back here and reload the page. The two company buttons then work.</div>
          <div className="mt-1">It only adds one column to the rules table. Nothing is removed, and category rules work with or without it.</div>
        </div>}
        <div className="flex gap-2 items-center flex-wrap pt-2" style={{ borderTop: '1px solid #e2e8f0' }}>
          <span className="text-[12px] font-bold" style={{ color: ruleReady ? '#065f46' : '#92400e' }}>{ruleSummary}</span>
          <div className="flex-1" />
          <button onClick={addRule} disabled={busy || !ruleReady} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: (busy || !ruleReady) ? 0.5 : 1 }}>✓ Save this rule</button>
        </div>
      </div>
      <div className="flex items-center mb-2">
        <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#64748b' }}><input type="checkbox" checked={showRemoved} onChange={function (e) { setShowRemoved(e.target.checked); }} /> show removed rules</label>
      </div>
      {preview && <div className="rounded-lg p-2 mb-2" style={{ background: '#eef2ff', border: '1px solid #c7d2fe' }}>
        <div className="flex gap-2 items-center flex-wrap mb-1">
          <span className="text-[11px] font-extrabold" style={{ color: '#312e81' }}>🔍 {ruleMatchLabel(preview)} matches {preview.matches} of {preview.scanned} bank lines (money in and out, all dates)</span>
          <div className="flex-1" />
          <button onClick={function () { setPreview(null); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#e0e7ff', color: '#312e81' }}>✕</button>
        </div>
        <div className="flex gap-1.5 flex-wrap text-[10px] font-extrabold mb-1">
          <span className="px-1.5 py-0.5 rounded" style={{ background: '#d1fae5', color: '#065f46' }}>{preview.fillable} the rule fills automatically (blank, or an older rule)</span>
          <span className="px-1.5 py-0.5 rounded" style={{ background: '#f1f5f9', color: '#334155' }}>{preview.already_right || 0} already have this category</span>
          <span className="px-1.5 py-0.5 rounded" style={{ background: '#fef3c7', color: '#92400e' }}>{preview.human_picked} picked by a person — kept unless you apply to all</span>
          <span className="px-1.5 py-0.5 rounded" style={{ background: '#ecfdf5', color: '#064e3b' }}>{preview.verified} verified — never touched</span>
        </div>
        {preview.flag_party && <div className="rounded px-2 py-1 mb-1 text-[10px] font-extrabold" style={{ background: '#dbeafe', color: '#1e3a8a' }}>
          {'🏢 ' + (preview.would_flag == null ? 'Could not count the lines for ' + preview.flag_party : preview.would_flag + ' money-out line(s) would be marked as sent to ' + preview.flag_party) + ' — only lines nobody has marked yet; never money in, never a transfer between our own accounts.'}
          {(preview.flag_sample || []).map(function (f0, fi) { return <div key={fi} className="font-semibold" style={{ color: '#0f172a' }}>{f0.date + ' · ' + f0.text + ' · −$' + Number(f0.amount || 0).toFixed(2)}</div>; })}
        </div>}
        {!preview.rule && preview.matches > 0 && <button onClick={function () { setNr(Object.assign({}, nr, { match_text: preview.match_text, match_mode: preview.match_mode })); }} className="px-2 py-0.5 rounded text-[10px] font-extrabold mb-1" style={{ background: '#047857', color: '#ffffff' }}>＋ Use “{preview.match_text}” for a new rule</button>}
        {preview.matches === 0 && <div className="text-[10px] font-bold mb-1" style={{ color: '#7f1d1d' }}>No bank line contains this text — that is why Hits stays at 0. Rules match the words AS THE BANK WRITES THEM (e.g. PSE&G shows as "Pse&g", not "Public Service"). Copy a word from the actual bank line.</div>}
        {(preview.sample || []).map(function (s0, si) {
          return <div key={si} className="flex gap-2 text-[10px] py-0.5" style={{ borderBottom: '1px solid #e0e7ff', color: '#0f172a' }}>
            <span style={{ color: '#64748b' }}>{s0.date}</span><span className="font-semibold flex-1">{s0.text}</span>
            <span className="tabular-nums">{s0.direction === 'in' ? '+' : '−'}${Number(s0.amount || 0).toFixed(2)}</span>
            <span className="font-bold" style={{ color: s0.how === 'blank' ? '#065f46' : '#64748b' }}>{s0.how === 'blank' ? '→ will fill' : (labelOf[s0.category] || s0.category) + ' (' + s0.how + ')'}</span>
          </div>;
        })}
        {preview.rule && <div className="flex gap-2 mt-1.5 flex-wrap">
          <button onClick={function () { applyOne(preview.rule, false); }} disabled={busy} className="px-2.5 py-1 rounded-lg text-[10px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>▶ Apply now ({preview.fillable} to fill)</button>
          {preview.human_picked > 0 && <button onClick={function () { applyOne(preview.rule, true); }} disabled={busy} title="Replace the categories people picked on these lines too (verified lines are never changed)" className="px-2.5 py-1 rounded-lg text-[10px] font-extrabold" style={{ background: '#b45309', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>▶ Apply to ALL {preview.fillable + preview.human_picked} matches (replace people's picks)</button>}
        </div>}
      </div>}
      <div className="flex gap-1.5 flex-wrap items-center mb-2 rounded-lg p-2" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
        <span className="text-[11px] font-extrabold" style={{ color: '#0f172a' }}>🔎 Find a rule you already have</span>
        <input value={findQ} onChange={function (e) { setFindQ(e.target.value); }} placeholder="type part of a description, category or company…"
          className="px-2 py-1 rounded-lg border border-slate-300 text-[11px] nt-light" style={{ color: '#0f172a', background: '#ffffff', width: 280 }} />
        <span className="text-[10px] font-bold" style={{ color: '#64748b' }}>{findQ.trim() ? shownRules.length + ' of ' + rules.filter(function (r0) { return showRemoved || r0.active !== false; }).length + ' rule(s)' : 'filters the rules below as you type'}</span>
        <button onClick={function () { testRule(null, findQ); }} disabled={busy || findQ.trim().length < 3} title="Show the bank lines whose description contains this text" className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#e0e7ff', color: '#312e81', opacity: (busy || findQ.trim().length < 3) ? 0.5 : 1 }}>🔍 or find this text in the bank lines</button>
        {findQ && <button onClick={function () { setFindQ(''); }} className="px-2 py-1 rounded-lg text-[11px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>clear</button>}
      </div>
      {rules.length === 0 ? <div className="text-[11px]" style={{ color: '#64748b' }}>No rules yet — they appear here automatically the first time you categorize an expense, or add one above.</div> :
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead><tr style={{ borderBottom: '1px solid #cbd5e1', color: '#475569' }}>
            <th className="py-1.5 pr-2 text-left font-semibold">When the line contains</th><th className="py-1.5 pr-2 text-left font-semibold">Category / company</th>
            <th className="py-1.5 pr-2 text-left font-semibold">From</th><th className="py-1.5 pr-2 text-right font-semibold">Hits</th><th className="py-1.5 text-left font-semibold">&nbsp;</th></tr></thead>
          <tbody style={{ color: '#0f172a' }}>
            {shownRules.length === 0 && <tr><td colSpan={5} className="py-2 text-[11px]" style={{ color: '#64748b' }}>No rule matches “{findQ}”. Use “find it in the bank lines” to see the descriptions the bank uses, then make a rule from one.</td></tr>}
            {shownRules.map(function (r) {
              var on = r.active !== false;
              var ed = editRule && editRule.id === r.id;
              return <tr key={r.id} style={{ borderBottom: '1px solid #f1f5f9', opacity: on ? 1 : 0.45 }}>
                <td className="py-1.5 pr-2 font-semibold">{ed ? <BankRuleMatchFields rule={editRule} onChange={setEditRule} disabled={busy} /> : ruleMatchLabel(r)}</td>
                <td className="py-1.5 pr-2">{ed ? <select value={editRule.classification} onChange={function (e) { setEditRule(Object.assign({}, editRule, { classification: e.target.value })); }} className="px-1.5 py-0.5 rounded border border-slate-300 text-[11px] nt-light">
                  <option value="">(no category)</option>
                  {activeCats.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}</select> : (r.classification ? (labelOf[r.classification] || r.classification) : <span style={{ color: '#64748b' }}>—</span>)}
                  {ed ? <select value={editRule.third_party_payer || ''} disabled={!flagReady} onChange={function (e) { setEditRule(Object.assign({}, editRule, { third_party_payer: e.target.value })); }} className="px-1.5 py-0.5 rounded border border-slate-300 text-[11px] nt-light ml-1">
                    <option value="">not sent to a company</option>
                    {parties.map(function (x) { return <option key={x.name} value={x.name}>{'🏢 sent to ' + x.name}</option>; })}</select>
                    : (r.third_party_payer ? <span className="ml-1 px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={{ background: '#dbeafe', color: '#1e3a8a' }}>{'🏢 sent to ' + r.third_party_payer}</span> : null)}</td>
                <td className="py-1.5 pr-2"><span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={r.source === 'learned' ? { background: '#e0e7ff', color: '#312e81' } : { background: '#f1f5f9', color: '#334155' }}>{r.source === 'learned' ? '🧠 learned' : '✍ manual'}</span></td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{r.hit_count || 0}</td>
                <td className="py-1.5 whitespace-nowrap">
                  {ed ? <span>
                    <button onClick={saveEdit} disabled={busy || !!parseRuleMatch(editRule.match_text, editRule.match_mode).error || (!editRule.classification && !editRule.third_party_payer)} className="px-2 py-0.5 rounded text-[10px] font-extrabold mr-1" style={{ background: '#047857', color: '#ffffff' }}>✓ save</button>
                    <button onClick={function () { setEditRule(null); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>cancel</button>
                  </span> : <span>
                    <button onClick={function () { testRule(r); }} disabled={busy} title="See which bank lines this rule catches, and apply it now" className="px-2 py-0.5 rounded text-[10px] font-bold mr-1" style={{ background: '#e0e7ff', color: '#312e81' }}>🔍 test</button>
                    {on && <button onClick={function () { setEditRule({ id: r.id, match_text: r.match_text, match_mode: r.match_mode, classification: r.classification || '', third_party_payer: r.third_party_payer || '', auto_apply: r.auto_apply }); }} disabled={busy} className="px-2 py-0.5 rounded text-[10px] font-bold mr-1" style={{ background: '#f1f5f9', color: '#334155' }}>✏ edit</button>}
                    {on ? <button onClick={function () { removeRule(r); }} disabled={busy} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#fee2e2', color: '#7f1d1d' }}>🗑 remove</button>
                      : <button onClick={function () { ruleActive(r, true); }} disabled={busy} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#d1fae5', color: '#065f46' }}>↺ restore</button>}
                  </span>}</td></tr>;
            })}
          </tbody>
        </table></div>}
      <div className="text-[10px] mt-1.5" style={{ color: '#64748b' }}>🧠 learned rules are written automatically every time a human categorizes an expense — changing your pick on the same merchant updates the rule. Rules only ever fill in UNCATEGORIZED expenses (they never overwrite a human) and run on their own every 15 minutes. A rule can also mark a money-out line as 🏢 sent to RTM Capital or NextTrade Industries — only lines nobody has marked yet.</div>
    </div>
    </details>

    {/* ②½ Intra-company transfers (v55.83-PR, Max: "read through accounts and
        give suggestions to transfers... link them in the proper accounting
        terminology... sorting filtering and report building") */}
    <DuplicateCheckPanel userProfile={userProfile} toast={toast} onChanged={function () { setSuggestions(null); loadExpenses(filter); }} />
    <div className="rounded-xl p-3" style={{ background: '#ffffff', border: '1px solid #e2e8f0' }}>
      <div className="flex gap-2 items-center flex-wrap mb-1">
        <div className="text-sm font-extrabold" style={{ color: '#0f172a' }}>↔ Intra-company transfers</div>
        <button onClick={scanTransfers} disabled={busy} className="px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>🔎 Scan accounts for transfer pairs</button>
        <div className="flex-1" />
        <input type="date" value={trFrom} onChange={function (e) { setTrFrom(e.target.value); }} className="px-2 py-1 rounded-lg border border-slate-300 text-[10px] nt-light" style={{ color: '#0f172a', background: '#ffffff' }} />
        <span className="text-[10px]" style={{ color: '#64748b' }}>→</span>
        <input type="date" value={trTo} onChange={function (e) { setTrTo(e.target.value); }} className="px-2 py-1 rounded-lg border border-slate-300 text-[10px] nt-light" style={{ color: '#0f172a', background: '#ffffff' }} />
        <button onClick={loadTransfersReport} disabled={busy} className="px-2 py-1 rounded-lg text-[10px] font-extrabold" style={{ background: '#1e293b', color: '#ffffff' }}>Register</button>
        {trReport && <button onClick={trCsv} className="px-2 py-1 rounded-lg text-[10px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>⬇ CSV</button>}
      </div>
      <div className="text-[10px] mb-2" style={{ color: '#64748b' }}>Money moved between the company's own accounts (checking ↔ savings ↔ credit cards) is an <b>intra-company transfer</b>: one movement of funds, not income and not an expense. Linking the two legs books them through the <b>Inter-account transfer clearing</b> account, which nets to zero — balances move, the P&L doesn't.</div>
      {suggestions && twice > 0 && <div className="mb-2 rounded-lg px-3 py-2 text-[11px] font-bold" style={{ background: '#fef3c7', color: '#78350f', border: '1px solid #fcd34d' }}>
        {twice} bank {twice === 1 ? 'line is' : 'lines are'} recorded twice (the same account connected more than once). Each is offered only once below. Use “Check for duplicates” above to remove the extra copies.
      </div>}
      {suggestions && suggestions.length > 0 && <div className="mb-2 rounded-lg p-2" style={{ background: '#eff6ff', border: '1px solid #bfdbfe' }}>
        <div className="text-[11px] font-extrabold mb-1" style={{ color: '#1e3a8a' }}>Suggested pairs ({suggestions.length}) — same amount, opposite direction, two different bank accounts, ≤7 days apart:</div>
        {suggestions.map(function (sg, i3) {
          return <div key={i3} className="flex gap-2 items-center py-1 flex-wrap" style={{ borderBottom: '1px solid #dbeafe' }}>
            <span className="text-[11px] font-extrabold tabular-nums" style={{ color: '#0f172a', minWidth: 90 }}>${fmt(sg.amount)}</span>
            <span className="text-[10px] font-semibold" style={{ color: '#7f1d1d' }}>{sg.out.date} out of {sg.out.account}</span>
            <span className="text-[10px]" style={{ color: '#64748b' }}>→</span>
            <span className="text-[10px] font-semibold" style={{ color: '#065f46' }}>{sg.inn.date} into {sg.inn.account}</span>
            {sg.days_apart > 0 && <span className="text-[9px]" style={{ color: '#64748b' }}>({sg.days_apart}d apart)</span>}
            <div className="flex-1" />
            <button onClick={function () { acceptSuggestion(sg); }} disabled={busy} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff' }}>link as transfer ↔</button>
          </div>;
        })}
      </div>}
      {trReport && <div>
        <div className="text-[11px] font-extrabold mb-1" style={{ color: '#0f172a' }}>Transfer register {trReport.from} → {trReport.to}: {trReport.count} transfer(s), ${fmt(trReport.total)} moved between own accounts{trReport.issues > 0 ? ' · ' + trReport.issues + ' need attention (not counted in the total)' : ' · both sides checked ✓'}</div>
        {trReport.transfers.length > 0 && <table className="w-full text-[10px]">
          <thead><tr style={{ borderBottom: '1px solid #cbd5e1', color: '#475569' }}>
            <th className="py-1 pr-2 text-left font-semibold">Date</th><th className="py-1 pr-2 text-left font-semibold">From account</th>
            <th className="py-1 pr-2 text-left font-semibold">To account</th><th className="py-1 text-right font-semibold">Amount</th></tr></thead>
          <tbody style={{ color: '#0f172a' }}>
            {trReport.transfers.map(function (g) {
              return <tr key={g.gid} style={{ borderBottom: '1px solid #f1f5f9' }}>
                <td className="py-0.5 pr-2 whitespace-nowrap">{g.date}</td>
                <td className="py-0.5 pr-2">{g.from_account || '?'}</td>
                <td className="py-0.5 pr-2">{g.to_account || '?'}{g.issue && <div className="font-bold" style={{ color: '#b91c1c' }}>⚠ {g.issue}</div>}</td>
                <td className="py-0.5 text-right font-extrabold tabular-nums">${fmt(g.amount)}</td></tr>;
            })}
          </tbody>
        </table>}
      </div>}
    </div>

    {/* ③ Expenses — Unverified / Verified / All */}
    <div className="rounded-xl p-3" style={{ background: '#ffffff', border: '1px solid #e2e8f0' }}>
      <div className="flex gap-2 items-center flex-wrap mb-2">
        <div className="text-sm font-extrabold" style={{ color: '#0f172a' }}>✅ Verification</div>
        {['unverified', 'verified', 'all'].map(function (f) {
          var on = filter === f;
          return <button key={f} onClick={function () { setFilter(f); loadExpenses(f); }} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold"
            style={on ? { background: '#1e293b', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155' }}>
            {f === 'unverified' ? 'To verify' : f === 'verified' ? '✓ Verified' : 'All expenses'}</button>;
        })}
        <span className="text-[10px]" style={{ color: '#64748b' }}>Verified is a human stamp on the category — it never removes the expense from any total.</span>
      </div>
      {exps.length === 0 ? <div className="text-[11px]" style={{ color: '#065f46' }}>{filter === 'unverified' ? 'Nothing waiting for verification ✓' : 'Nothing here yet.'}</div> :
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead><tr style={{ borderBottom: '1px solid #cbd5e1', color: '#475569' }}>
            <th className="py-1.5 pr-2 text-left font-semibold">Date</th><th className="py-1.5 pr-2 text-left font-semibold">Merchant / description</th>
            <th className="py-1.5 pr-2 text-right font-semibold">Amount</th><th className="py-1.5 pr-2 text-left font-semibold">Category</th>
            <th className="py-1.5 pr-2 text-left font-semibold">How</th><th className="py-1.5 pr-2 text-left font-semibold">Verified</th><th className="py-1.5 text-left font-semibold">↔</th></tr></thead>
          <tbody style={{ color: '#0f172a' }}>
            {exps.map(function (t) {
              return <tr key={t.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                <td className="py-1.5 pr-2 whitespace-nowrap">{t.posted_date || t.date}</td>
                <td className="py-1.5 pr-2 font-semibold" title={t.merchant_name || t.name}>{String(t.merchant_name || t.name || '').substring(0, 44)}</td>
                <td className="py-1.5 pr-2 text-right font-extrabold tabular-nums" style={{ color: '#7f1d1d' }}>-${fmt(t.amount_abs)}</td>
                <td className="py-1.5 pr-2">
                  <select value={catDraft[t.id] || t.classification || ''} onChange={function (e) { var d = {}; d[t.id] = e.target.value; setCatDraft(Object.assign({}, catDraft, d)); recategorize(t, e.target.value); }}
                    className="px-1 py-0.5 rounded border border-slate-300 text-[10px] nt-light" style={{ color: '#0f172a', background: '#ffffff' }}>
                    <option value="">category…</option>
                    {activeCats.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
                  </select></td>
                <td className="py-1.5 pr-2"><span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={t.category_source === 'rule' ? { background: '#e0e7ff', color: '#312e81' } : { background: '#f1f5f9', color: '#334155' }}>{t.category_source === 'rule' ? '🤖 rule' : t.classification ? '👤 human' : '—'}</span></td>
                <td className="py-1.5">
                  {t.category_verified === true
                    ? <span className="inline-flex items-center gap-1"><span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={{ background: '#d1fae5', color: '#065f46' }}>✓ verified</span>
                      <button onClick={function () { verify(t, false); }} disabled={busy} className="px-1.5 py-0.5 rounded text-[9px] font-bold" style={{ background: '#f1f5f9', color: '#64748b' }}>undo</button></span>
                    : <button onClick={function () { verify(t, true); }} disabled={busy || !t.classification} title={t.classification ? 'Confirm this category' : 'Pick a category first'}
                      className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: (busy || !t.classification) ? 0.5 : 1 }}>✓ verify</button>}
                </td>
                <td className="py-1.5">
                  {t.transfer_group_id
                    ? <span className="inline-flex items-center gap-1"><span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={{ background: '#dbeafe', color: '#1e40af' }}>↔ paired</span>
                      <button onClick={function () { unpair(t); }} disabled={busy} className="px-1 py-0.5 rounded text-[9px] font-bold" style={{ background: '#f1f5f9', color: '#64748b' }}>undo</button></span>
                    : <button onClick={function () { openPair(t); }} disabled={busy} title="This is a transfer between our own accounts (incl. credit cards) — find its other leg"
                      className="px-1.5 py-0.5 rounded text-[10px] font-bold" style={{ background: '#eff6ff', color: '#1e40af', border: '1px solid #bfdbfe' }}>↔ pair</button>}
                </td></tr>;
            })}
          </tbody>
        </table></div>}
      {pairPanel && <div className="mt-2 rounded-lg p-2" style={{ background: '#eff6ff', border: '1px solid #bfdbfe' }}>
        <div className="flex gap-2 items-center mb-1">
          <div className="text-[11px] font-extrabold" style={{ color: '#1e3a8a' }}>
            ↔ Pair the transfer: {String(pairPanel.txn.merchant_name || pairPanel.txn.name || '').substring(0, 40)} · ${fmt(pairPanel.txn.amount_abs)} on {pairPanel.txn.posted_date || pairPanel.txn.date} — pick its other leg (same amount, opposite direction, different account, ±7 days):</div>
          <div className="flex-1" />
          <button onClick={function () { setPairPanel(null); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>✕</button>
        </div>
        {pairPanel.candidates.length === 0 ? <div className="text-[10px]" style={{ color: '#1e3a8a' }}>No matching opposite leg found (same amount within ±7 days on another account). If the other account isn't connected yet, connect it in the Bank tab first.</div> :
          pairPanel.candidates.map(function (c2) {
            return <div key={c2.id} className="flex gap-2 items-center py-0.5" style={{ borderBottom: '1px solid #dbeafe' }}>
              <span className="text-[10px] font-semibold flex-1" style={{ color: '#0f172a' }}>{c2.posted_date || c2.date} · {String(c2.merchant_name || c2.name || '').substring(0, 50)} · ${fmt(c2.amount_abs)} ({c2.direction === 'in' ? 'money in' : 'money out'})</span>
              <button onClick={function () { doPair(pairPanel.txn.id, c2.id); }} disabled={busy} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff' }}>pair these ↔</button>
            </div>;
          })}
      </div>}
    </div>
  </div>;
}
