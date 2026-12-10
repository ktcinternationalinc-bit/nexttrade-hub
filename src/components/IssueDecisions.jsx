'use client';
// v55.83-AEL — Max, 7 Dec 2026: "I really need this easier on the eyes, more user friendly. So right below the issue that's there, you
// should have a validation, validated or disputed. And with the validation, you need to put exactly why you validated it ... every
// place that needs to be validated has to have a place where you validate or dispute."
// One readable card per issue the Hub found (price, shipping, old release / no order, duplicate, flagged for review …): the issue in
// plain words, what the Hub saw, then RIGHT UNDER IT a "Why?" box with ✓ Validated / ✗ Disputed. Once answered it shows who, when and
// the note, with a small "change" link until the bill is validated. Used in 💸 Bills and in a wire's "Validate now" pop-up.
// CONTRAST RULE (AEK): the root carries hub-light and every colour is an inline style with dark text — no Tailwind bg-white /
// text-slate-* classes here (the dark skin turns those light-on-dark / light-on-light).
import React, { useState } from 'react';
import { issueKey, noteRule, issueTitle, issuePlainTitle, issueFigures, cleanDecision, ISSUE_NOTE_MIN, WAREHOUSE_FEED_WINDOW } from '../lib/price-issue-notes';

var INK = '#0f172a'; var SUB = '#475569'; var MUTED = '#64748b'; var LINE = '#e2e8f0';
var GREEN = '#047857'; var RED = '#b91c1c'; var AMBER = '#b45309';

var RULE_HINT = {
  override: 'The Hub checks its own copy of the Warehouse orders, and the Warehouse sends it only ' + WAREHOUSE_FEED_WINDOW + '. An older order can be real in the Warehouse and still missing here. Look it up on the Warehouse Orders screen; validate only if it is right, and say so in your reason. This normally stops validation; your reason is kept and the bill shows on Watch.',
  fix: 'This must be corrected on the bill (release #, duplicate or conflicting order) — it cannot be validated with a note. You can dispute it.',
};

export function whenWords(s) {
  if (!s) { return ''; }
  try { return new Date(s).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'; } catch (e) { return String(s); }
}

// the answer, shown under the issue once it is given
export function DecisionLine(p) {
  var d = p.d || {}; var ok = d.decision === 'validated';
  return <div style={{ marginTop: 6, padding: '6px 10px', borderRadius: 8, background: ok ? '#f0fdf4' : '#fef2f2', border: '1px solid ' + (ok ? '#86efac' : '#fca5a5'), color: INK, fontSize: 12 }}>
    <span style={{ fontWeight: 800, color: ok ? GREEN : RED }}>{ok ? '✓ Validated' : '✗ Disputed'}</span>
    <span style={{ color: SUB }}>{(d.by_name ? ' by ' + d.by_name : '') + (d.at ? ' · ' + whenWords(d.at) : '') + (d.ticket ? ' · ticket ' + d.ticket : '')}</span>
    {p.onChange ? <button type="button" onClick={p.onChange} style={{ marginLeft: 8, background: 'none', border: 'none', padding: 0, color: '#1d4ed8', fontSize: 11, fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}>change</button> : null}
    {d.note ? <div style={{ marginTop: 2, color: INK }}>{'Why: “' + d.note + '”'}</div> : null}
    {!ok ? <div style={{ marginTop: 2, color: SUB, fontSize: 11 }}>The bill stays disputed (off the payable totals) until the dispute is resolved in Bills. It cannot be validated while this issue is disputed.</div> : null}
  </div>;
}

export default function IssueDecisions(p) {
  var flags = p.flags || []; var decisions = p.decisions || {}; var legacy = p.legacyNotes || {};
  var s1 = useState({}); var drafts = s1[0]; var setDrafts = s1[1];
  var s2 = useState(''); var busyKey = s2[0]; var setBusyKey = s2[1];
  var s3 = useState({}); var errs = s3[0]; var setErrs = s3[1];
  if (!flags.length) { return null; }
  var answered = flags.filter(function (f, i) { return !!cleanDecision(decisions[issueKey(f, i)]); }).length;
  function draftOf(k) { if (drafts[k] != null) { return drafts[k]; } var d = cleanDecision(decisions[k]); return d ? d.note : String(legacy[k] == null ? '' : legacy[k]); }
  function setDraft(k, v) { var n = Object.assign({}, drafts); n[k] = v; setDrafts(n); var e = Object.assign({}, errs); delete e[k]; setErrs(e); }
  function stamp(decision, note, extra) { return Object.assign({ decision: decision, note: note, by_name: p.meName || null, at: new Date().toISOString() }, extra || {}); }
  function validate(k) { var note = String(draftOf(k)).trim(); p.onDecide(k, stamp('validated', note)); }
  function dispute(f, k) {
    var note = String(draftOf(k)).trim();
    if (!p.onDispute) { p.onDecide(k, stamp('disputed', note)); return; }
    setBusyKey(k);
    Promise.resolve(p.onDispute(f, k, note)).then(function (j) {
      setBusyKey('');
      if (j && j.ok) { p.onDecide(k, stamp('disputed', note, { ticket: j.ticket_number || null })); return; }
      var e = Object.assign({}, errs); e[k] = (j && j.error) || 'The dispute was not saved.'; setErrs(e);
    });
  }
  return <div className="hub-light" style={{ marginTop: 10, background: '#ffffff', color: INK, border: '1px solid ' + LINE, borderRadius: 12, padding: 12 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
      <span style={{ fontSize: 14, fontWeight: 800, color: INK }}>{'Issues the Hub found (' + flags.length + ')'}</span>
      <span style={{ fontSize: 12, color: answered === flags.length ? GREEN : AMBER, fontWeight: 700 }}>{answered + ' of ' + flags.length + ' answered'}</span>
      <span style={{ fontSize: 12, color: MUTED }}>Answer each one right under it: ✓ Validated or ✗ Disputed, and say exactly why.</span>
    </div>
    {flags.map(function (f, i) {
      var k = issueKey(f, i); var rule = noteRule(f); var d = cleanDecision(decisions[k]);
      var v = String(draftOf(k)); var long = v.trim().length >= ISSUE_NOTE_MIN; var busy = busyKey === k || !!p.disabled;
      var accent = d ? (d.decision === 'validated' ? GREEN : RED) : (rule === 'fix' ? RED : AMBER);
      var figs = issueFigures(f);
      return <div key={k} data-issue-key={k} style={{ marginTop: i ? 10 : 0, padding: '10px 12px', borderRadius: 10, background: '#ffffff', border: '1px solid ' + LINE, borderLeft: '4px solid ' + accent }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: INK }}>{(i + 1) + '. ' + issuePlainTitle(f)}</div>
        <div style={{ fontSize: 12, color: SUB, marginTop: 2 }}>{issueTitle(f)}</div>
        {figs ? <div style={{ fontSize: 12, color: INK, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{figs}</div> : null}
        {RULE_HINT[rule] ? <div style={{ fontSize: 12, color: rule === 'fix' ? RED : AMBER, marginTop: 4 }}>{RULE_HINT[rule]}</div> : null}
        {d ? <DecisionLine d={d} onChange={p.disabled ? null : function () { setDraft(k, d.note); p.onDecide(k, null); }} />
          : <div style={{ marginTop: 6 }}>
            <textarea rows={2} value={v} disabled={busy} aria-label={'Why — ' + issuePlainTitle(f)}
              onChange={function (e) { setDraft(k, e.target.value); if (p.onDraft) { p.onDraft(k, e.target.value); } }} onBlur={p.onBlur}
              placeholder={'Why? Say exactly why (required, ' + ISSUE_NOTE_MIN + '+ characters) — e.g. called the vendor, the rate was agreed by email on 3 Dec'}
              className="nt-light" style={{ width: '100%', padding: '6px 8px', borderRadius: 8, color: INK, background: '#ffffff', border: '1px solid ' + (long ? '#cbd5e1' : '#f87171') }} />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 6 }}>
              <button type="button" disabled={busy || !long || rule === 'fix'} onClick={function () { validate(k); }}
                title={rule === 'fix' ? 'This must be corrected on the bill — it cannot be validated with a note' : !long ? 'Say why first (' + ISSUE_NOTE_MIN + '+ characters)' : 'Record this issue as checked and fine, with your reason'}
                style={{ padding: '5px 14px', borderRadius: 8, fontSize: 12, fontWeight: 800, cursor: 'pointer', background: busy || !long || rule === 'fix' ? '#e2e8f0' : GREEN, color: busy || !long || rule === 'fix' ? MUTED : '#ffffff', border: '1px solid ' + (busy || !long || rule === 'fix' ? '#cbd5e1' : GREEN) }}>✓ Validated</button>
              <button type="button" disabled={busy || !long} onClick={function () { dispute(f, k); }}
                title={!long ? 'Say why first (' + ISSUE_NOTE_MIN + '+ characters)' : 'Dispute the bill with this reason (opens a dispute ticket, the same as Dispute in Bills)'}
                style={{ padding: '5px 14px', borderRadius: 8, fontSize: 12, fontWeight: 800, cursor: 'pointer', background: '#ffffff', color: busy || !long ? MUTED : RED, border: '1px solid ' + (busy || !long ? '#cbd5e1' : RED) }}>{busyKey === k ? 'Disputing…' : '✗ Disputed'}</button>
              {!long ? <span style={{ fontSize: 11, color: MUTED }}>{'Write why first (' + v.trim().length + ' / ' + ISSUE_NOTE_MIN + ')'}</span> : null}
            </div>
            <div style={{ fontSize: 11, color: MUTED, marginTop: 4 }}>✗ Disputed marks the whole bill disputed with your reason: a dispute ticket is opened (follow-up in 7 days) and the bill leaves the payable totals — the same as Dispute in Bills.</div>
            {errs[k] ? <div style={{ fontSize: 12, fontWeight: 800, color: RED, marginTop: 4 }}>{'⛔ ' + errs[k]}</div> : null}
          </div>}
      </div>;
    })}
    {(p.ruleNotes || []).length ? <div style={{ fontSize: 11, color: MUTED, marginTop: 8 }}>{'No price rule yet (nothing to compare): ' + p.ruleNotes.map(function (n) { return n.item || ('Line ' + n.line_no); }).join(' · ')}</div> : null}
  </div>;
}

// v55.83-AEL — what the first person did at validation, for the person who checks next (Warehouse check, wire signatures):
// each issue with ✓ Validated / ✗ Disputed, the note, who and when; then every field changed or updated while validating.
// v = a summary from lib/validation-summary.js (or the wire line's `settled`). Read only.
export function hasSettled(v) {
  var s = v || {};
  return !!((s.issue_decisions || []).length || (s.changes || []).length || s.price_resolution || s.agreed || (s.order_override || []).length);
}
export function SettledList(p) {
  var v = p.v || {};
  return <div style={{ color: INK, fontSize: 12 }}>
    {(v.issue_decisions || []).length ? <div style={{ marginTop: 4 }}>
      <div style={{ fontWeight: 800, color: INK }}>{'Each issue, as answered (' + v.issue_decisions.length + '):'}</div>
      {v.issue_decisions.map(function (r, i) {
        var ok = r.decision === 'validated';
        return <div key={i} style={{ marginTop: 3, paddingLeft: 8, borderLeft: '3px solid ' + (ok ? GREEN : RED) }}>
          <span style={{ fontWeight: 800, color: ok ? GREEN : RED }}>{ok ? '✓ Validated' : '✗ Disputed'}</span>
          <span style={{ fontWeight: 700, color: INK }}>{' — ' + (r.issue || 'Issue')}</span>
          {r.figures ? <span style={{ color: SUB }}>{' (' + r.figures + ')'}</span> : null}
          <div style={{ color: INK }}>{'Why: “' + (r.note || '') + '”'}</div>
          <div style={{ color: MUTED, fontSize: 11 }}>{(r.by_name || 'someone') + (r.at ? ' · ' + whenWords(r.at) : '') + (r.ticket ? ' · ticket ' + r.ticket : '')}</div>
        </div>;
      })}
    </div> : null}
    {(v.changes || []).length ? <div style={{ marginTop: 6 }}>
      <div style={{ fontWeight: 800, color: INK }}>{'Changed or updated while validating (' + v.changes.length + '):'}</div>
      {v.changes.map(function (c, i) { return <div key={i} style={{ color: INK }}>{'• ' + c.text}<span style={{ color: MUTED, fontSize: 11 }}>{' — ' + (c.by_name || 'someone') + (c.at ? ', ' + whenWords(c.at) : '')}</span></div>; })}
    </div> : null}
    {v.agreed ? <div style={{ marginTop: 4, color: INK }}><b>{'💲 ' + v.agreed}</b></div> : null}
    {(v.order_override || []).length ? <div style={{ marginTop: 4, color: INK }}><b>Validated without the Warehouse order:</b> {v.order_override.join(' · ')}</div> : null}
    {v.price_resolution && !(v.issue_decisions || []).length ? <div style={{ marginTop: 4, color: INK }}><b>Price check resolution:</b> <span style={{ whiteSpace: 'pre-wrap' }}>{v.price_resolution}</span></div> : null}
  </div>;
}

// the wire's sign-off: one block per bill, under "Settled at validation — read before signing"
export function SettledAtValidation(p) {
  var lines = (p.lines || []).filter(function (l) { return l && hasSettled(l.settled); });
  if (!lines.length) { return null; }
  return <div className="hub-light" style={{ marginBottom: 8, padding: '8px 10px', borderRadius: 8, background: '#ffffff', border: '1px solid #cbd5e1', color: INK }}>
    <div style={{ fontSize: 13, fontWeight: 800, color: INK }}>Settled at validation — read before signing</div>
    <div style={{ fontSize: 11, color: MUTED, marginBottom: 4 }}>What the person who validated each bill decided on every issue, and what they changed, before it came to this wire.</div>
    {lines.map(function (l) {
      var b = l.bill || {}; var s = l.settled || {};
      return <div key={l.bill_id} style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid ' + LINE }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: INK }}>{(b.vendor_name || 'Bill') + ' · bill ' + (b.bill_number || '—') + (s.by_name ? ' — validated by ' + s.by_name : '') + (s.at ? ' · ' + whenWords(s.at) : '')}</div>
        <SettledList v={s} />
      </div>;
    })}
  </div>;
}
