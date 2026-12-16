'use client';
// Accounting portal — Journal entries (Max: "Journal entries need to be in the accounting area.").
// Shows the company's journal entries in the period (entries waiting for approval always show), one entry's lines in an inline panel,
// an inline form to write a new entry (it waits for a DIFFERENT person's approval), Approve / Reject for an approver and Cancel for the
// person who wrote it. Who may see, write or approve is decided by the server (/api/accounting/accountant: journal_list, journal_write,
// journal_decide, journal_cancel); the scope flags only decide what is shown. No pop-ups: every "are you sure" step is an inline button.
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePortalListRefresh } from './portal-refresh';
import { portalCall, styles, Status, statusWords, Notice, DataTable, DownloadButtons, runDownload, DetailPanel, Facts, textMatch, sumOf, docFor, money, PORTAL_SHORT } from '../AccountingPortalKit';

var FILTERS = [['all', 'All'], ['waiting', 'Waiting approval'], ['approved', 'Posted'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled']];
var STATUS_ORDER = { waiting: 0, approved: 1, rejected: 2, cancelled: 3 };
var MAX_LINES = 40;

function pad2(n) { return (n < 10 ? '0' : '') + n; }
function todayLocal() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function d10(x) { return x ? String(x).substring(0, 10) : ''; }
function when(ts) {
  if (!ts) { return ''; }
  var d = new Date(ts); if (isNaN(d.getTime())) { return String(ts); }
  return d.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
// cents of a typed amount: '' → 0, '1,250.00' → 125000, anything else → null (the server reads amounts the same way)
function centsOf(v) { var raw = String(v === null || v === undefined ? '' : v).replace(/[$,\s]/g, ''); if (raw === '') { return 0; } if (!/^\d+(\.\d{1,2})?$/.test(raw)) { return null; } return Math.round(Number(raw) * 100); }
function blankLine() { return { account_id: '', memo: '', debit: '', credit: '' }; }
// the form's submission number: made ONCE per form, sent with every Save of that form — the server never makes a second entry for it
export function newSubmissionId() {
  try { if (typeof crypto !== 'undefined' && crypto.randomUUID) { return crypto.randomUUID(); } } catch (e) { /* older browser */ }
  var b = [];
  try { if (typeof crypto !== 'undefined' && crypto.getRandomValues) { var a = new Uint8Array(16); crypto.getRandomValues(a); for (var i = 0; i < 16; i++) { b.push(a[i]); } } } catch (e2) { b = []; }
  if (b.length !== 16) { b = []; for (var j = 0; j < 16; j++) { b.push(Math.floor(Math.random() * 256)); } }
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  var h = b.map(function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
  return h.substring(0, 8) + '-' + h.substring(8, 12) + '-' + h.substring(12, 16) + '-' + h.substring(16, 20) + '-' + h.substring(20);
}
function blankForm() { return { date: todayLocal(), description: '', lines: [blankLine(), blankLine()], request_id: newSubmissionId() }; }
// no answer, an unreadable one, or a server failure after the write may have happened → the outcome is not known
function outcomeUnknown(j) { return !j || j.uncertain === true || j.http_status === 500 || j.http_status === 502 || j.http_status === 504; }
function formTotals(lines) {
  var d = 0; var c = 0; var bad = false;
  (lines || []).forEach(function (l) { var x = centsOf(l.debit); var y = centsOf(l.credit); if (x === null || y === null) { bad = true; } d += x || 0; c += y || 0; });
  return { debit: d, credit: c, diff: d - c, bad: bad, balanced: !bad && d > 0 && d === c };
}
// the first thing that keeps the form from being saved ('' when it can be sent; the server checks everything again)
function formProblem(f) {
  if (!f.date) { return 'Pick the date of the entry.'; }
  if (f.date > todayLocal()) { return 'The date cannot be in the future.'; }
  var desc = String(f.description || '').trim();
  if (desc.length < 5) { return 'Say what the entry is for (at least 5 characters).'; }
  if (desc.length > 500) { return 'Keep the description under 500 characters.'; }
  var used = 0;
  for (var i = 0; i < f.lines.length; i++) {
    var l = f.lines[i]; var d = centsOf(l.debit); var c = centsOf(l.credit);
    if (!l.account_id && !d && !c) { continue; }
    if (d === null || c === null) { return 'Line ' + (i + 1) + ': amounts are numbers like 1250.00.'; }
    if (!l.account_id) { return 'Line ' + (i + 1) + ': pick an account.'; }
    if ((d > 0) === (c > 0)) { return 'Line ' + (i + 1) + ': enter an amount in debit or in credit, not both.'; }
    used++;
  }
  if (used < 2) { return 'An entry needs at least two lines.'; }
  var t = formTotals(f.lines);
  if (!t.balanced) { return 'The entry does not balance: debits and credits differ by ' + money(Math.abs(t.diff) / 100) + '.'; }
  return '';
}
function decidedText(e) {
  if (e.decided_by) { return e.decided_by + (e.decided_at ? ' (' + d10(e.decided_at) + ')' : ''); }
  if (e.status === 'cancelled') { return 'Cancelled by the writer' + (e.decided_at ? ' (' + d10(e.decided_at) + ')' : ''); }
  return '';
}

export default function PortalJournal(props) {
  var company = props.company; var from = props.from; var to = props.to;
  var S = styles(props.theme); var T = S.T;
  var flags = (props.scope && props.scope.companies && props.scope.companies[company]) || {};
  var canView = flags.journal_view === true;
  var short = PORTAL_SHORT[company] || String(company || '');

  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  var [loading, setLoading] = useState(false);
  var [filter, setFilter] = useState('all');
  var [find, setFind] = useState('');
  var [openId, setOpenId] = useState(null);
  var [msg, setMsg] = useState('');
  var [dlErr, setDlErr] = useState('');
  var [form, setForm] = useState(null);
  var [formErr, setFormErr] = useState('');
  var [saving, setSaving] = useState(false);
  var [check, setCheck] = useState(null); // null | 'checking' | 'unknown' — while set, Save is not offered
  var [ask, setAsk] = useState(null); // { id, kind: 'approve' | 'reject' | 'cancel', note }
  var [askErr, setAskErr] = useState('');
  var [acting, setActing] = useState(false);
  var reqRef = useRef(0);
  var keyRef = useRef('');
  var panelRef = useRef(null);
  var periodKey = company + '|' + from + '|' + to;
  var refresh = usePortalListRefresh({ action: 'journal_list', company, from, to }, canView,
    loading || form || saving || check || ask || acting, reqRef, portalCall, setRes, setErr);

  function load(keepMsg) {
    reqRef.current = reqRef.current + 1;
    var my = reqRef.current;
    setLoading(true); setErr(''); if (!keepMsg) { setMsg(''); }
    portalCall({ action: 'journal_list', company: company, from: from, to: to }).then(function (j) {
      if (my !== reqRef.current) { return; } // the company or the period changed meanwhile
      setLoading(false);
      if (j && j.ok) { setRes(j); } else { setRes(null); setErr((j && j.error) || 'The journal entries could not be read.'); }
    });
  }
  useEffect(function () {
    keyRef.current = periodKey;
    setRes(null); setErr(''); setMsg(''); setDlErr(''); setOpenId(null); setForm(null); setFormErr(''); setSaving(false); setCheck(null); setAsk(null); setAskErr(''); setActing(false);
    if (!canView) { reqRef.current = reqRef.current + 1; setLoading(false); return; }
    load(false);
  }, [periodKey, canView]); // eslint-disable-line react-hooks/exhaustive-deps
  // bring the opened entry's panel into view
  useEffect(function () {
    if (openId && panelRef.current && panelRef.current.scrollIntoView) { try { panelRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* fine */ } }
  }, [openId]);

  var entries = (res && res.ok && res.installed !== false && res.entries) || [];
  var rows = useMemo(function () {
    return entries.map(function (e) {
      return Object.assign({}, e, { status_text: statusWords(e.status), written_text: (e.written_by || '') + (e.written_at ? ' (' + d10(e.written_at) + ')' : ''), decided_text: decidedText(e) });
    }).sort(function (a, b) {
      var sa = STATUS_ORDER[a.status] === 0 ? 0 : 1; var sb = STATUS_ORDER[b.status] === 0 ? 0 : 1;
      if (sa !== sb) { return sa - sb; }
      if (a.date !== b.date) { return String(b.date || '').localeCompare(String(a.date || '')); }
      return String(b.label || '').localeCompare(String(a.label || ''), 'en', { numeric: true });
    });
  }, [res]); // eslint-disable-line react-hooks/exhaustive-deps
  var counts = { all: rows.length, waiting: 0, approved: 0, rejected: 0, cancelled: 0 };
  rows.forEach(function (r) { if (counts[r.status] !== undefined) { counts[r.status]++; } });
  var shown = useMemo(function () {
    return rows.filter(function (r) { return (filter === 'all' || r.status === filter) && textMatch(r, find, ['label', 'description', 'written_by', 'decided_by']); });
  }, [rows, filter, find]);
  var open = openId ? rows.filter(function (r) { return r.id === openId; })[0] || null : null;
  var canWrite = !!(res && res.can_write === true && flags.journal === true);
  var canApprove = !!(res && res.can_approve === true);

  // ── actions
  function pick(r) { setOpenId(openId === r.id ? null : r.id); setAsk(null); setAskErr(''); }
  function decide(entry, approve) {
    var note = String((ask && ask.note) || '').trim();
    if (!approve && note.length < 5) { setAskErr('Say why it is rejected (at least 5 characters).'); return; }
    var myKey = keyRef.current;
    setActing(true); setAskErr('');
    portalCall({ action: 'journal_decide', company: company, id: entry.id, approve: approve, note: note }).then(function (j) {
      if (keyRef.current !== myKey) { return; }
      setActing(false);
      if (j && j.ok) {
        setAsk(null);
        setMsg(approve ? entry.label + ' is approved and posted — it is in the books now.' : entry.label + ' is rejected. Your reason is kept with the entry.');
        load(true);
      } else { setAskErr((j && j.error) || 'Nothing was changed.'); }
    });
  }
  function cancelEntry(entry) {
    var myKey = keyRef.current;
    setActing(true); setAskErr('');
    portalCall({ action: 'journal_cancel', company: company, id: entry.id }).then(function (j) {
      if (keyRef.current !== myKey) { return; }
      setActing(false);
      if (j && j.ok) { setAsk(null); setMsg(entry.label + ' is cancelled. Nothing was posted.'); load(true); }
      else { setAskErr((j && j.error) || 'Not cancelled.'); }
    });
  }
  function setLine(ix, k, v) {
    setForm(function (f) {
      var ls = f.lines.map(function (l, i) { if (i !== ix) { return l; } var o = Object.assign({}, l); o[k] = v; if (k === 'debit' && String(v).trim()) { o.credit = ''; } if (k === 'credit' && String(v).trim()) { o.debit = ''; } return o; });
      return Object.assign({}, f, { lines: ls });
    });
    setFormErr('');
  }
  function addLine() { setForm(function (f) { return f.lines.length >= MAX_LINES ? f : Object.assign({}, f, { lines: f.lines.concat([blankLine()]) }); }); }
  function removeLine(ix) { setForm(function (f) { return Object.assign({}, f, { lines: f.lines.filter(function (l, i) { return i !== ix; }) }); }); setFormErr(''); }
  function save() {
    var p = formProblem(form);
    if (p) { setFormErr(p); return; }
    var myKey = keyRef.current;
    var lines = form.lines.map(function (l) { return { account_id: l.account_id, memo: String(l.memo || '').trim(), debit: String(l.debit || '').trim(), credit: String(l.credit || '').trim() }; });
    var rid = form.request_id || newSubmissionId();
    if (!form.request_id) { setForm(function (f) { return Object.assign({}, f, { request_id: rid }); }); }
    setSaving(true); setFormErr(''); setMsg('');
    portalCall({ action: 'journal_write', company: company, request_id: rid, date: form.date, description: String(form.description || '').trim(), lines: lines }).then(function (j) {
      if (keyRef.current !== myKey) { return; }
      setSaving(false);
      if (j && j.ok) { saved(j.id, j.message); return; }
      if (outcomeUnknown(j)) { checkSaved(rid, myKey); return; } // never a blind second Save: ask the server first
      setFormErr((j && j.error) || 'Nothing was saved.');
    });
  }
  function saved(id, message) {
    setForm(null); setCheck(null); setFormErr('');
    setMsg(message || 'Saved. It waits for a different person’s approval before it is in the books.');
    if (id) { setOpenId(id); setAsk(null); setAskErr(''); }
    load(true);
  }
  // "was this submission saved?" — read back by the form's submission number
  function checkSaved(rid, myKey) {
    setCheck('checking'); setFormErr('');
    portalCall({ action: 'journal_check', company: company, request_id: rid }).then(function (j) {
      if (keyRef.current !== myKey) { return; }
      if (j && j.ok && j.saved === true) { saved(j.id, j.message); return; }
      if (j && j.ok && j.saved === false) { setCheck(null); setFormErr(j.message || 'This entry was not saved. You can save it now.'); return; }
      setCheck('unknown');
    });
  }

  // ── columns and downloads
  var listCols = [
    { key: 'label', label: 'Entry', render: function (r) { return <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{r.label}</span>; } },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'description', label: 'Description', style: { minWidth: 220 } },
    { key: 'total', label: 'Total', type: 'money' },
    { key: 'status', label: 'Status', exportKey: 'status_text', sortValue: function (r) { var o = STATUS_ORDER[r.status]; return o === undefined ? 9 : o; }, render: function (r) { return <Status theme={T} value={r.status} />; } },
    { key: 'written_by', label: 'Written by', exportKey: 'written_text', sortValue: function (r) { return r.written_text; },
      render: function (r) { return <span>{r.written_by}{r.written_at ? <span style={S.dim}>{' · ' + d10(r.written_at)}</span> : null}</span>; } },
    { key: 'decided_by', label: 'Approved / rejected by', exportKey: 'decided_text', sortValue: function (r) { return r.decided_text; },
      render: function (r) { return r.decided_text ? <span>{r.decided_by || (r.status === 'cancelled' ? 'Cancelled by the writer' : '')}{r.decided_at ? <span style={S.dim}>{' · ' + d10(r.decided_at)}</span> : null}</span> : <span style={S.dim}>{r.status === 'waiting' ? 'Not yet' : ''}</span>; } },
  ];
  var listTotals = filter !== 'all' && shown.length ? { label: shown.length + (shown.length === 1 ? ' entry' : ' entries'), total: sumOf(shown, 'total') } : null;
  var lineCols = [
    { key: 'account', label: 'Account' },
    { key: 'memo', label: 'Memo' },
    { key: 'debit', label: 'Debit', type: 'money', render: function (l) { return l.debit ? money(l.debit) : ''; } },
    { key: 'credit', label: 'Credit', type: 'money', render: function (l) { return l.credit ? money(l.credit) : ''; } },
  ];
  var allLineCols = [
    { key: 'entry', label: 'Entry' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'status_text', label: 'Status' },
    { key: 'account', label: 'Account' }, { key: 'memo', label: 'Memo' }, { key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' },
  ];
  function periodNotes() {
    var n = ['Entries waiting for approval show whatever their date; the others are the ones dated in the period.'];
    if (res && res.payroll_left_out > 0) { n.push(res.payroll_left_out + ' entries touch payroll accounts and are not shown.'); }
    return n;
  }
  function downloadList(kind) {
    setDlErr('');
    var heading = 'Journal entries' + (filter !== 'all' ? ' — ' + statusWords(filter) : '') + (find ? ' — search “' + find + '”' : '');
    runDownload(kind, docFor(company, 'Journal entries', res.from || from, to, [{ heading: heading, columns: listCols, rows: shown, totals: listTotals || undefined }], periodNotes()), setDlErr);
  }
  function downloadAllLines(kind) {
    setDlErr('');
    var out = [];
    shown.forEach(function (e) { (e.lines || []).forEach(function (l) { out.push({ entry: e.label, date: e.date, status_text: e.status_text, account: l.account, memo: l.memo, debit: l.debit ? l.debit : null, credit: l.credit ? l.credit : null }); }); });
    runDownload(kind, docFor(company, 'Journal entry lines', res.from || from, to, [{ heading: 'Every line of the ' + shown.length + ' entries shown', columns: allLineCols, rows: out, totals: { entry: 'Total', debit: sumOf(out, 'debit'), credit: sumOf(out, 'credit') } }], periodNotes()), setDlErr);
  }
  function entryFactsText(e) {
    var f = [['Entry', e.label], ['Date', e.date], ['Description', e.description], ['Status', e.status_text], ['Total', money(e.total)], ['Written by', e.written_by + (e.written_at ? ', ' + when(e.written_at) : '')]];
    if (e.decided_by || e.status === 'cancelled') { f.push([e.status === 'approved' ? 'Approved by' : e.status === 'rejected' ? 'Rejected by' : 'Cancelled', (e.decided_by || 'By the writer') + (e.decided_at ? ', ' + when(e.decided_at) : '')]); }
    if (e.note) { f.push(['Note', e.note]); }
    if (e.reverses) { f.push(['Reverses', e.reverses]); }
    if (e.reversed_by) { f.push(['Reversed by', e.reversed_by]); }
    f.push(['Debits = credits', e.balanced ? 'Yes' : 'No — off by ' + money(Math.abs(e.debits - e.credits))]);
    return f.map(function (x) { return { item: x[0], detail: x[1] }; });
  }
  function downloadEntry(kind, e) {
    setDlErr('');
    var lines = (e.lines || []).map(function (l) { return { account: l.account, memo: l.memo, debit: l.debit ? l.debit : null, credit: l.credit ? l.credit : null }; });
    runDownload(kind, docFor(company, 'Journal entry ' + e.label, res.from || from, to, [
      { heading: 'Entry', columns: [{ key: 'item', label: 'Item' }, { key: 'detail', label: 'Detail' }], rows: entryFactsText(e) },
      { heading: 'Lines', columns: lineCols, rows: lines, totals: { account: 'Total', debit: e.debits, credit: e.credits } },
    ]), setDlErr);
  }

  // ── what is shown
  if (!canView) {
    return <div style={S.wrap}><div style={{ color: T.dim, fontSize: 13, padding: '8px 0' }}>{'Not switched on for this company. Journal entries for ' + short + ' are not switched on for you; the super admin switches them on in Settings.'}</div></div>;
  }
  var head = <div style={{ marginBottom: 8 }}>
    <button type="button" style={S.btn} onClick={refresh.manual} disabled={refresh.disabled}>{refresh.refreshing ? 'Refreshing…' : 'Refresh'}</button>
    <div style={S.h3}>Journal entries</div>
    <div style={S.dim}>{'One person writes an entry; a different person approves it; then it is in the books. A wrong entry is never edited — a reversing entry is written and approved the same way.'}</div>
  </div>;
  if (!res) {
    return <div style={S.wrap}>{head}{err ? <Notice theme={T} kind="gap">{err}</Notice> : <div style={S.dim}>{loading ? 'Loading…' : ''}</div>}</div>;
  }
  if (res.installed === false) {
    return <div style={S.wrap}>{head}<Notice theme={T} kind="check">{res.message || 'Database step not installed yet. Journal entries open once it is.'}</Notice></div>;
  }

  var ft = form ? formTotals(form.lines) : null;
  var accounts = res.accounts || [];
  var inputBad = { borderColor: T.gap, boxShadow: 'inset 0 0 0 1px ' + T.gap };

  return <div style={S.wrap}>
    {head}
    {err && <Notice theme={T} kind="gap">{err}</Notice>}
    {msg && <Notice theme={T} kind="ok">{msg}</Notice>}
    {dlErr && <Notice theme={T} kind="gap">{dlErr}</Notice>}
    {res.from && res.from !== from && <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{'Shown from ' + res.from + ' — the start of the history you may see.'}</div>}

    {flags.journal === true && res.write_note && <Notice theme={T} kind="check">{res.write_note}</Notice>}
    {canWrite && !form && <div style={{ marginBottom: 10 }}>
      <button type="button" onClick={function () { setForm(blankForm()); setFormErr(''); setMsg(''); }} style={Object.assign({}, S.btn, S.btnBlue)}>Write a journal entry</button>
    </div>}

    {canWrite && form && <div style={Object.assign({}, S.panel, { borderLeft: '4px solid ' + T.ok })}>
      <div style={S.h3}>Write a journal entry</div>
      {res.rules && <div style={Object.assign({}, S.dim, { marginBottom: 10 })}>{res.rules}</div>}
      {!accounts.length && <Notice theme={T} kind="check">{'No accounts are open for journal entries for ' + short + ' right now.'}</Notice>}
      <div style={S.bar}>
        <label style={S.dim}>{'Date '}<input type="date" value={form.date} max={todayLocal()} onChange={function (e) { var v = e.target.value; setForm(function (f) { return Object.assign({}, f, { date: v }); }); setFormErr(''); }} style={S.ctl} /></label>
        <label style={Object.assign({}, S.dim, { flex: '1 1 360px', display: 'flex', gap: 6, alignItems: 'center' })}>{'Description '}
          <input value={form.description} maxLength={500} placeholder="What the entry is for (e.g. Accrue November rent)" onChange={function (e) { var v = e.target.value; setForm(function (f) { return Object.assign({}, f, { description: v }); }); setFormErr(''); }} style={Object.assign({}, S.ctl, { flex: '1 1 auto' })} />
          <span style={{ whiteSpace: 'nowrap' }}>{String(form.description || '').trim().length + ' / 500'}</span>
        </label>
      </div>
      <div style={{ overflowX: 'auto', border: '1px solid ' + T.line, background: T.bg }}>
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead><tr>
            <th style={Object.assign({}, S.head, { cursor: 'default', width: 30 })}>#</th>
            <th style={Object.assign({}, S.head, { cursor: 'default' })}>Account</th>
            <th style={Object.assign({}, S.head, { cursor: 'default' })}>Memo</th>
            <th style={Object.assign({}, S.head, { cursor: 'default', textAlign: 'right' })}>Debit</th>
            <th style={Object.assign({}, S.head, { cursor: 'default', textAlign: 'right' })}>Credit</th>
            <th style={Object.assign({}, S.head, { cursor: 'default' })}></th>
          </tr></thead>
          <tbody>
            {form.lines.map(function (l, ix) {
              var dBad = centsOf(l.debit) === null; var cBad = centsOf(l.credit) === null;
              return <tr key={ix}>
                <td style={Object.assign({}, S.cell, { color: T.dim })}>{ix + 1}</td>
                <td style={S.cell}><select value={l.account_id} aria-label={'Account, line ' + (ix + 1)} onChange={function (e) { setLine(ix, 'account_id', e.target.value); }} style={Object.assign({}, S.ctl, { minWidth: 240, maxWidth: 380 })}>
                  <option value="">Pick an account</option>
                  {accounts.map(function (a) { return <option key={a.id} value={a.id}>{(a.code ? a.code + ' ' : '') + a.name + (a.type ? ' (' + a.type + ')' : '')}</option>; })}
                </select></td>
                <td style={S.cell}><input value={l.memo} maxLength={200} placeholder="Optional" aria-label={'Memo, line ' + (ix + 1)} onChange={function (e) { setLine(ix, 'memo', e.target.value); }} style={Object.assign({}, S.ctl, { width: '100%', minWidth: 140, boxSizing: 'border-box' })} /></td>
                <td style={S.num}><input value={l.debit} inputMode="decimal" placeholder="0.00" aria-label={'Debit, line ' + (ix + 1)} onChange={function (e) { setLine(ix, 'debit', e.target.value); }} style={Object.assign({}, S.ctl, { width: 120, textAlign: 'right' }, dBad ? inputBad : {})} /></td>
                <td style={S.num}><input value={l.credit} inputMode="decimal" placeholder="0.00" aria-label={'Credit, line ' + (ix + 1)} onChange={function (e) { setLine(ix, 'credit', e.target.value); }} style={Object.assign({}, S.ctl, { width: 120, textAlign: 'right' }, cBad ? inputBad : {})} /></td>
                <td style={S.cell}>{form.lines.length > 2 && <button type="button" onClick={function () { removeLine(ix); }} style={S.btn} title={'Remove line ' + (ix + 1)}>Remove</button>}</td>
              </tr>;
            })}
            <tr>
              <td style={Object.assign({}, S.cell, { borderTop: '2px solid ' + T.text })}></td>
              <td style={Object.assign({}, S.cell, { borderTop: '2px solid ' + T.text, fontWeight: 800 })} colSpan={2}>Totals</td>
              <td style={Object.assign({}, S.num, { borderTop: '2px solid ' + T.text, fontWeight: 800 })}>{money(ft.debit / 100)}</td>
              <td style={Object.assign({}, S.num, { borderTop: '2px solid ' + T.text, fontWeight: 800 })}>{money(ft.credit / 100)}</td>
              <td style={Object.assign({}, S.cell, { borderTop: '2px solid ' + T.text })}></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style={Object.assign({}, S.bar, { marginTop: 10 })}>
        <button type="button" onClick={addLine} disabled={form.lines.length >= MAX_LINES} style={S.btn}>{form.lines.length >= MAX_LINES ? 'At most ' + MAX_LINES + ' lines' : 'Add line'}</button>
        <span style={{ fontSize: 13 }}>{'Debits ' + money(ft.debit / 100) + ' · Credits ' + money(ft.credit / 100) + ' · Difference ' + money(Math.abs(ft.diff) / 100)}</span>
        <span style={{ display: 'inline-block', background: ft.balanced ? T.ok : T.gap, color: '#fff', padding: '4px 10px', fontWeight: 800, fontSize: 13 }}>
          {ft.bad ? 'Amounts are numbers like 1250.00' : ft.balanced ? 'Balanced' : (ft.debit === 0 && ft.credit === 0 ? 'Enter the amounts' : 'Out of balance by ' + money(Math.abs(ft.diff) / 100))}
        </span>
        <span style={{ flex: '1 1 auto' }} />
        <button type="button" onClick={function () { setForm(null); setFormErr(''); setCheck(null); }} disabled={saving || check === 'checking'} style={S.btn}>Close without saving</button>
        {check ? <button type="button" onClick={function () { checkSaved(form.request_id, keyRef.current); }} disabled={check === 'checking'} style={Object.assign({}, S.btn, S.btnBlue)}>{check === 'checking' ? 'Checking…' : 'Check again'}</button>
          : <button type="button" onClick={save} disabled={!ft.balanced || saving} style={Object.assign({}, S.btn, ft.balanced && !saving ? S.btnGo : { opacity: 0.5, cursor: 'not-allowed' })}>{saving ? 'Saving…' : 'Save — send for approval'}</button>}
      </div>
      {check === 'checking' && <Notice theme={T} kind="check">Checking whether this entry was saved…</Notice>}
      {check === 'unknown' && <Notice theme={T} kind="check">We could not tell whether this entry was saved (no answer from the Hub). Do not write it again — press “Check again” in a moment.</Notice>}
      {formErr && <Notice theme={T} kind="gap">{formErr}</Notice>}
    </div>}

    <div style={S.bar}>
      {FILTERS.map(function (f) {
        return <button key={f[0]} type="button" aria-pressed={filter === f[0]} onClick={function () { setFilter(f[0]); }} style={Object.assign({}, S.btn, filter === f[0] ? S.btnOn : {})}>{f[1] + ' (' + (counts[f[0]] || 0) + ')'}</button>;
      })}
      <input value={find} onChange={function (e) { setFind(e.target.value); }} placeholder="Search entry, description, who" aria-label="Search journal entries" style={Object.assign({}, S.ctl, { minWidth: 240 })} />
      {loading && <span style={S.dim}>Loading…</span>}
    </div>
    <div style={Object.assign({}, S.bar, { marginTop: 0 })}>
      <DownloadButtons theme={T} disabled={!shown.length} onExcel={function () { downloadList('excel'); }} onPdf={function () { downloadList('pdf'); }} />
      <span style={S.dim}>All lines of these entries:</span>
      <DownloadButtons theme={T} disabled={!shown.length} onExcel={function () { downloadAllLines('excel'); }} onPdf={function () { downloadAllLines('pdf'); }} />
    </div>
    <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{'Entries waiting for approval show whatever their date; the others are the ones dated in the period. Click an entry to see its lines.'}</div>
    {res.list_cut && <Notice theme={T} kind="check">{res.list_cut}</Notice>}
    {res.payroll_left_out > 0 && <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{res.payroll_left_out + (res.payroll_left_out === 1 ? ' entry touches' : ' entries touch') + ' payroll accounts and ' + (res.payroll_left_out === 1 ? 'is' : 'are') + ' not shown to you.'}</div>}

    <div ref={panelRef}>{open && <DetailPanel theme={T} title={open.label + ' — ' + open.description} onClose={function () { setOpenId(null); setAsk(null); setAskErr(''); }}
      actions={<DownloadButtons theme={T} onExcel={function () { downloadEntry('excel', open); }} onPdf={function () { downloadEntry('pdf', open); }} />}>
      <Facts theme={T} rows={[
        ['Date', open.date],
        ['Status', <Status key="st" theme={T} value={open.status} />],
        ['Total', money(open.total)],
        ['Written by', open.written_by + (open.written_at ? ', ' + when(open.written_at) : '')],
        open.decided_by || open.status === 'cancelled' ? [open.status === 'approved' ? 'Approved by' : open.status === 'rejected' ? 'Rejected by' : 'Cancelled', (open.decided_by || 'By the writer') + (open.decided_at ? ', ' + when(open.decided_at) : '')] : null,
        ['Note', open.note],
        ['Reverses', open.reverses],
        ['Reversed by', open.reversed_by],
      ]} />
      <DataTable theme={T} columns={lineCols} rows={open.lines || []} rowKey={function (r, i) { return i; }} maxHeight="40vh" empty="This entry has no lines."
        totals={{ account: 'Total', debit: open.debits, credit: open.credits }} />
      <div style={{ display: 'inline-block', marginTop: 8, background: open.balanced ? T.ok : T.gap, color: '#fff', padding: '5px 10px', fontWeight: 800, fontSize: 13 }}>
        {open.balanced ? 'Debits = credits' : 'Debits do not equal credits — off by ' + money(Math.abs(open.debits - open.credits))}
      </div>

      {open.status === 'waiting' && <div style={{ marginTop: 12 }}>
        {canApprove && !open.mine && (!ask || ask.id !== open.id) && <div style={S.bar}>
          <button type="button" disabled={acting} onClick={function () { setAsk({ id: open.id, kind: 'approve', note: '' }); setAskErr(''); }} style={Object.assign({}, S.btn, S.btnGo)}>Approve</button>
          <button type="button" disabled={acting} onClick={function () { setAsk({ id: open.id, kind: 'reject', note: '' }); setAskErr(''); }} style={Object.assign({}, S.btn, S.btnRed)}>Reject</button>
        </div>}
        {canApprove && !open.mine && ask && ask.id === open.id && ask.kind === 'approve' && <div style={Object.assign({}, S.panel, { background: T.bg })}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>{'Approve ' + open.label + ' for ' + money(open.total) + '? It goes into the books dated ' + open.date + ' and cannot be edited afterwards.'}</div>
          <div style={S.bar}>
            <input value={ask.note} maxLength={500} placeholder="Note (optional)" aria-label="Approval note" onChange={function (e) { var v = e.target.value; setAsk(function (a) { return Object.assign({}, a, { note: v }); }); }} style={Object.assign({}, S.ctl, { flex: '1 1 300px' })} />
            <button type="button" disabled={acting} onClick={function () { decide(open, true); }} style={Object.assign({}, S.btn, S.btnGo)}>{acting ? 'Approving…' : 'Yes, approve'}</button>
            <button type="button" disabled={acting} onClick={function () { setAsk(null); setAskErr(''); }} style={S.btn}>Back</button>
          </div>
        </div>}
        {canApprove && !open.mine && ask && ask.id === open.id && ask.kind === 'reject' && <div style={Object.assign({}, S.panel, { background: T.bg })}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>{'Reject ' + open.label + '? Say why (at least 5 characters). Nothing is posted.'}</div>
          <div style={S.bar}>
            <input value={ask.note} maxLength={500} placeholder="Why it is rejected" aria-label="Reason for rejecting" onChange={function (e) { var v = e.target.value; setAsk(function (a) { return Object.assign({}, a, { note: v }); }); setAskErr(''); }} style={Object.assign({}, S.ctl, { flex: '1 1 300px' })} />
            <button type="button" disabled={acting || String(ask.note || '').trim().length < 5} onClick={function () { decide(open, false); }}
              style={Object.assign({}, S.btn, S.btnRed, String(ask.note || '').trim().length < 5 ? { opacity: 0.5, cursor: 'not-allowed' } : {})}>{acting ? 'Rejecting…' : 'Yes, reject'}</button>
            <button type="button" disabled={acting} onClick={function () { setAsk(null); setAskErr(''); }} style={S.btn}>Back</button>
          </div>
        </div>}
        {open.mine && <div style={S.bar}>
          <span style={{ fontSize: 13, color: T.dim, fontWeight: 600 }}>Waiting for a different person to approve it.</span>
          {flags.journal === true && !(ask && ask.id === open.id && ask.kind === 'cancel') && <button type="button" disabled={acting} onClick={function () { setAsk({ id: open.id, kind: 'cancel', note: '' }); setAskErr(''); }} style={S.btn}>Cancel this entry</button>}
          {flags.journal === true && ask && ask.id === open.id && ask.kind === 'cancel' && <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 13 }}>{'Cancel ' + open.label + '? Nothing was posted.'}</span>
            <button type="button" disabled={acting} onClick={function () { cancelEntry(open); }} style={Object.assign({}, S.btn, S.btnRed)}>{acting ? 'Cancelling…' : 'Yes, cancel it'}</button>
            <button type="button" disabled={acting} onClick={function () { setAsk(null); setAskErr(''); }} style={S.btn}>Keep it</button>
          </span>}
        </div>}
        {!open.mine && !canApprove && <div style={{ fontSize: 13, color: T.dim }}>{'Waiting for approval by the super admin or a person with “Journals: approve”.'}</div>}
        {askErr && <Notice theme={T} kind="gap">{askErr}</Notice>}
      </div>}
    </DetailPanel>}</div>

    <DataTable theme={T} columns={listCols} rows={shown} rowKey={function (r) { return r.id; }} selectedKey={openId} onRowClick={pick} totals={listTotals || undefined}
      empty={rows.length ? 'No entries match.' : 'No journal entries in this period.'} />
  </div>;
}
