'use client';
// Accounting portal → Month-end: two read-only sub-tabs.
//   Month-end close — one row per month of the period: closed / open / not over, how many bank accounts are reconciled, who closed it
//                     and when, the "books closed through" date, and the close / reopen history. Bank account names and differences
//                     come only to people who may see bank balances (the server decides).
//   Audit trail     — the company's history lines (who did what, when, to which bill / payment / bank line / invoice).
// Who may see what (the company, the area, private accounts, payroll, the visibility window) is decided by the server route
// /api/accounting/accountant — this screen only shows what it answered. Props: company, from, to, scope, theme.
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePortalListRefresh } from './portal-refresh';
import { portalCall, styles, Status, statusWords, Notice, Tabs, DataTable, DownloadButtons, runDownload, DetailPanel, textMatch, docFor, PORTAL_SHORT } from '../AccountingPortalKit';

var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var ABOUT_WORDS = { bank_transaction: 'Bank lines', vendor_bill: 'Bills', vendor_bill_payment: 'Bill payments', accounting_invoice: 'Invoices', accounting_invoice_item: 'Invoice lines', customer_credit: 'Customer credits' };

function pad2(n) { return (n < 10 ? '0' : '') + n; }
// 'YYYY-MM-DD HH:MM' in the browser's own time
function whenText(at) {
  if (!at) { return ''; }
  var d = new Date(at);
  if (isNaN(d.getTime())) { return String(at).replace('T', ' ').substring(0, 16); }
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function whenSort(at) { var t = Date.parse(at || ''); return isNaN(t) ? 0 : t; }
function monthName(ym) { var m = String(ym || '').match(/^(\d{4})-(\d{2})/); return m ? MONTHS[Number(m[2]) - 1] + ' ' + m[1] : String(ym || ''); }
function plural(n, one, many) { return Number(n).toLocaleString('en-US') + ' ' + (n === 1 ? one : many); }
function aboutWords(e) { return ABOUT_WORDS[e] || (e ? String(e).replace(/_/g, ' ') : 'Other'); }
function hasCounts(m) { return typeof m.accounts_to_reconcile === 'number'; }
function reconText(m) { if (!hasCounts(m)) { return ''; } return m.accounts_to_reconcile ? (m.accounts_reconciled || 0) + ' of ' + m.accounts_to_reconcile + ' reconciled' : 'No bank activity'; }
function windowWords(res, from) { return res && res.from && from && res.from > from ? 'You can see history from ' + res.from + ' on — the period starts there for you.' : null; }

// load an answer when the sub-tab is shown, again when the company / period (or the key) changes; late answers are ignored
function useTabLoad(active, key, body) {
  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  var [loading, setLoading] = useState(false);
  var req = useRef(0); var loadedFor = useRef(null);
  function load() {
    req.current += 1; loadedFor.current = key;
    var n = req.current;
    setLoading(true); setErr(''); setRes(null);
    portalCall(body).then(function (j) {
      if (n !== req.current) { return; }
      setLoading(false);
      if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'This could not be read.'); }
    });
  }
  useEffect(function () {
    if (loadedFor.current === key) { return; }
    if (!active) { req.current += 1; setRes(null); setErr(''); setLoading(false); return; }
    load();
  }, [key, active]); // eslint-disable-line react-hooks/exhaustive-deps
  var refresh = usePortalListRefresh(body, active, loading, req, portalCall, setRes, setErr);
  return { res: res, err: err, loading: loading, reload: refresh.manual, refreshing: refresh.refreshing };
}

// ═════════════════════════════════════════ Month-end close
function CloseMonths(props) {
  var company = props.company; var from = props.from; var to = props.to;
  var S = styles(props.theme); var T = S.T;
  var t = useTabLoad(props.active, company + '|' + from + '|' + to, { action: 'close_status', company: company, from: from, to: to });
  var res = t.res;
  var [find, setFind] = useState('');
  var [stat, setStat] = useState('');
  var [sel, setSel] = useState(null);
  var [fileErr, setFileErr] = useState('');
  useEffect(function () { setSel(null); setStat(''); }, [company, from, to]);

  var rows = useMemo(function () {
    return ((res && res.months) || []).map(function (m) {
      return Object.assign({}, m, { month_text: monthName(m.month), status_text: statusWords(m.status), recon_text: reconText(m), closed_on: m.closed_at ? whenText(m.closed_at) : '' });
    });
  }, [res]);
  var statuses = useMemo(function () { var seen = {}; rows.forEach(function (r) { seen[r.status] = true; }); return Object.keys(seen); }, [rows]);
  var shown = rows.filter(function (r) {
    if (stat && r.status !== stat) { return false; }
    return textMatch(r, find, ['month', 'month_text', 'end', 'status_text', 'recon_text', 'closed_by', 'closed_on']);
  });
  var anyAccounts = rows.some(function (r) { return Array.isArray(r.accounts); });
  var events = (res && Array.isArray(res.events)) ? res.events.map(function (e, i) { return Object.assign({}, e, { key: i, when_text: whenText(e.at) }); }) : null;

  function reconBlock(m) {
    if (!hasCounts(m)) { return <span style={S.dim}>—</span>; }
    var all = m.accounts_to_reconcile; var done = m.accounts_reconciled || 0;
    if (!all) { return <Status theme={T} value="draft" label="No bank activity" />; }
    return <Status theme={T} value={done >= all ? 'reconciled' : done === 0 ? 'not_reconciled' : 'partial'} label={done + ' of ' + all + ' reconciled'} />;
  }
  var columns = [
    { key: 'month', label: 'Month', render: function (r) { return r.month_text; }, exportKey: 'month_text' },
    { key: 'end', label: 'Month-end date', type: 'date' },
    { key: 'status', label: 'Status', render: function (r) { return <Status theme={T} value={r.status} />; }, exportKey: 'status_text', sortValue: function (r) { return r.status_text; } },
    { key: 'recon', label: 'Bank accounts reconciled', render: reconBlock, exportKey: 'recon_text',
      sortValue: function (r) { return hasCounts(r) && r.accounts_to_reconcile ? (r.accounts_reconciled || 0) / r.accounts_to_reconcile : -1; } },
    { key: 'closed_by', label: 'Closed by' },
    { key: 'closed_on', label: 'Closed on', sortValue: function (r) { return whenSort(r.closed_at); } },
  ];
  var eventCols = [
    { key: 'when_text', label: 'When', type: 'date', sortValue: function (r) { return whenSort(r.at); } },
    { key: 'who', label: 'Who' },
    { key: 'what', label: 'What' },
    { key: 'reason', label: 'Reason' },
  ];
  var accCols = [
    { key: 'name', label: 'Bank account' },
    { key: 'reconciled', label: 'Reconciled', render: function (r) { return <Status theme={T} value={r.reconciled ? 'reconciled' : 'not_reconciled'} label={r.reconciled ? 'Yes' : 'No'} />; }, exportKey: 'reconciled_text' },
    { key: 'difference', label: 'Difference', type: 'money' },
    { key: 'saved_text', label: 'Saved at', sortValue: function (r) { return whenSort(r.saved_at); } },
  ];

  var lockWords = res && res.kept ? (res.locked_through ? 'Books closed through ' + res.locked_through + '.' : 'No month is closed yet.') : null;
  var openWords = res && res.kept && res.opening_cutoff ? 'The Hub books start after ' + res.opening_cutoff + '.' : null;
  var winWords = windowWords(res, from);
  function notesOf() { return [lockWords, openWords, res && res.note, winWords].filter(Boolean); }

  function download(kind) {
    setFileErr('');
    var f = [];
    if (find.trim()) { f.push('search "' + find.trim() + '"'); }
    if (stat) { f.push('status ' + statusWords(stat)); }
    var sections = [{ heading: 'Month-end close', columns: res && res.kept ? columns : columns.slice(0, 3), rows: shown, notes: notesOf().concat(f.length ? ['Filtered: ' + f.join('; ') + '.'] : []) }];
    if (events) { sections.push({ heading: 'Close and reopen history', columns: eventCols, rows: events }); }
    runDownload(kind, docFor(company, 'Month-end close', (res && res.from) || from, (res && res.to) || to, sections), setFileErr);
  }
  var selRow = sel ? rows.filter(function (r) { return r.month === sel; })[0] || null : null;
  function accRows(m) { return (m.accounts || []).map(function (a, i) { return Object.assign({}, a, { key: i, reconciled_text: a.reconciled ? 'Yes' : 'No', saved_text: a.saved_at ? whenText(a.saved_at) : '' }); }); }
  function downloadAccounts(kind, m) {
    setFileErr('');
    runDownload(kind, docFor(company, 'Bank accounts at month-end ' + m.end, (res && res.from) || from, (res && res.to) || to, [{ heading: monthName(m.month) + ' — bank accounts', columns: accCols, rows: accRows(m), notes: [reconText(m)] }]), setFileErr);
  }

  return <div>
    <div style={S.bar}>
      <input style={Object.assign({}, S.ctl, { minWidth: 200 })} value={find} onChange={function (e) { setFind(e.target.value); }} placeholder="Search month, status, who closed" aria-label="Search the months" />
      <select style={S.ctl} value={stat} onChange={function (e) { setStat(e.target.value); }} aria-label="Status">
        <option value="">All statuses</option>
        {statuses.map(function (s) { return <option key={s} value={s}>{statusWords(s)}</option>; })}
      </select>
      <button type="button" style={S.btn} disabled={t.loading || t.refreshing} onClick={t.reload}>{t.refreshing ? 'Refreshing…' : 'Refresh'}</button>
      <DownloadButtons theme={T} disabled={!res || t.loading} onExcel={function () { download('excel'); }} onPdf={function () { download('pdf'); }} />
    </div>
    {fileErr && <Notice theme={T} kind="gap">{fileErr}</Notice>}
    {t.err && <Notice theme={T} kind="gap">{t.err}</Notice>}
    {t.loading && <div style={S.dim}>Loading…</div>}
    {res && !res.kept && <div>
      {res.note && <Notice theme={T}>{res.note}</Notice>}
      {winWords && <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{winWords}</div>}
      {rows.length > 0 && <DataTable theme={T} columns={columns.slice(0, 3)} rows={shown} rowKey={function (r) { return r.month; }} empty="No month matches the search." />}
    </div>}
    {res && res.kept && <div>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13, marginBottom: 6 }}>
        <strong>{lockWords}</strong>
        {openWords && <span>{openWords}</span>}
        <span style={S.dim}>{plural(shown.length, 'month', 'months')}{shown.length !== rows.length ? ' of ' + rows.length : ''} shown</span>
      </div>
      {res.note && <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{res.note}</div>}
      {winWords && <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{winWords}</div>}
      {anyAccounts && <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>Click a month to see each bank account.</div>}
      {selRow && <DetailPanel theme={T} title={monthName(selRow.month) + ' · bank accounts at ' + selRow.end} onClose={function () { setSel(null); }}
        actions={Array.isArray(selRow.accounts) && selRow.accounts.length ? <DownloadButtons theme={T} onExcel={function () { downloadAccounts('excel', selRow); }} onPdf={function () { downloadAccounts('pdf', selRow); }} /> : null}>
        {!Array.isArray(selRow.accounts) && <div style={{ fontSize: 13 }}>{selRow.status === 'not_over' ? 'This month is not over yet.' : 'No bank account details for this month.'}</div>}
        {Array.isArray(selRow.accounts) && !selRow.accounts.length && <div style={{ fontSize: 13 }}>No bank account had activity in this month.</div>}
        {Array.isArray(selRow.accounts) && selRow.accounts.length > 0 && <DataTable theme={T} columns={accCols} rows={accRows(selRow)} maxHeight="40vh" rowKey={function (r) { return r.key; }} />}
      </DetailPanel>}
      <DataTable theme={T} columns={columns} rows={shown} rowKey={function (r) { return r.month; }} selectedKey={sel}
        onRowClick={anyAccounts ? function (r) { setSel(sel === r.month ? null : r.month); } : undefined} empty={rows.length ? 'No month matches the search.' : 'No month in this period.'} />
      {events && <div style={{ marginTop: 14 }}>
        <div style={S.h3}>Close and reopen history</div>
        <DataTable theme={T} columns={eventCols} rows={events} rowKey={function (r) { return r.key; }} maxHeight="40vh" empty="No month has been closed or reopened yet." />
      </div>}
    </div>}
  </div>;
}

// ═════════════════════════════════════════ Audit trail
function AuditTrail(props) {
  var company = props.company; var from = props.from; var to = props.to;
  var S = styles(props.theme); var T = S.T;
  var [q, setQ] = useState('');
  var [sentQ, setSentQ] = useState('');
  var t = useTabLoad(props.active, company + '|' + from + '|' + to + '|' + sentQ, { action: 'audit_trail', company: company, from: from, to: to, q: sentQ });
  var res = t.res;
  var [who, setWho] = useState('');
  var [about, setAbout] = useState('');
  var [fileErr, setFileErr] = useState('');
  useEffect(function () { setWho(''); setAbout(''); }, [company, from, to]);

  var rows = useMemo(function () {
    return ((res && res.rows) || []).map(function (r, i) {
      return Object.assign({}, r, { key: i, when_text: whenText(r.at), details_text: (r.facts || []).join(' · '), about_kind: aboutWords(r.entity) });
    });
  }, [res]);
  var people = useMemo(function () { var seen = {}; rows.forEach(function (r) { if (r.who) { seen[r.who] = true; } }); return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, 'en'); }); }, [rows]);
  var kinds = useMemo(function () { var seen = {}; rows.forEach(function (r) { seen[r.about_kind] = true; }); return Object.keys(seen).sort(); }, [rows]);
  var shown = rows.filter(function (r) {
    if (who && r.who !== who) { return false; }
    if (about && r.about_kind !== about) { return false; }
    return textMatch(r, q, ['when_text', 'who', 'what', 'subject', 'details_text', 'action']);
  });

  var columns = [
    { key: 'when_text', label: 'When', type: 'date', sortValue: function (r) { return whenSort(r.at); } },
    { key: 'who', label: 'Who' },
    { key: 'what', label: 'What' },
    { key: 'subject', label: 'About' },
    { key: 'details_text', label: 'Details', style: { color: T.dim } },
  ];
  var winWords = windowWords(res, from);
  function leftWords() {
    var out = [];
    if (!res) { return out; }
    if (res.not_tied_left_out > 0) { out.push(plural(res.not_tied_left_out, 'history line is', 'history lines are') + ' not tied to one company and ' + (res.not_tied_left_out === 1 ? 'is' : 'are') + ' not shown here.'); }
    if (res.private_left_out > 0) { out.push(plural(res.private_left_out, 'history line about a private bank account is', 'history lines about private bank accounts are') + ' not shown.'); }
    if (res.note) { out.push(res.note); }
    if (winWords) { out.push(winWords); }
    return out;
  }
  function search() { var s = q.trim(); if (s !== sentQ) { setSentQ(s); } else { t.reload(); } }
  function clearSearch() { setQ(''); setSentQ(''); }
  function download(kind) {
    setFileErr('');
    var f = [];
    if (q.trim()) { f.push('search "' + q.trim() + '"'); }
    if (who) { f.push('who: ' + who); }
    if (about) { f.push('about: ' + about); }
    var notes = (f.length ? ['Filtered: ' + f.join('; ') + '.'] : []).concat(leftWords());
    runDownload(kind, docFor(company, 'Audit trail', (res && res.from) || from, (res && res.to) || to, [{ heading: 'Audit trail', columns: columns, rows: shown, notes: notes }]), setFileErr);
  }
  var left = leftWords();

  return <div>
    <div style={S.bar}>
      <input style={Object.assign({}, S.ctl, { minWidth: 240 })} value={q} onChange={function (e) { setQ(e.target.value); }}
        onKeyDown={function (e) { if (e.key === 'Enter') { search(); } }} placeholder="Search who, what, about, details" aria-label="Search the history" />
      <button type="button" style={S.btn} disabled={t.loading} onClick={search}>Search</button>
      {(q || sentQ) && <button type="button" style={S.btn} onClick={clearSearch}>Clear</button>}
      <select style={S.ctl} value={who} onChange={function (e) { setWho(e.target.value); }} aria-label="Who">
        <option value="">Everyone</option>
        {people.map(function (p) { return <option key={p} value={p}>{p}</option>; })}
      </select>
      <select style={S.ctl} value={about} onChange={function (e) { setAbout(e.target.value); }} aria-label="About">
        <option value="">All records</option>
        {kinds.map(function (k) { return <option key={k} value={k}>{k}</option>; })}
      </select>
      <DownloadButtons theme={T} disabled={!res || t.loading} onExcel={function () { download('excel'); }} onPdf={function () { download('pdf'); }} />
    </div>
    {fileErr && <Notice theme={T} kind="gap">{fileErr}</Notice>}
    {t.err && <Notice theme={T} kind="gap">{t.err}</Notice>}
    {t.loading && <div style={S.dim}>Loading…</div>}
    {res && <div>
      <div style={{ fontSize: 13, marginBottom: 6 }}>
        <strong>{plural(shown.length, 'history line', 'history lines')}</strong>{shown.length !== rows.length ? ' of ' + rows.length.toLocaleString('en-US') : ''} shown
        {sentQ ? <span style={S.dim}>{' · the Hub was searched for “' + sentQ + '”'}</span> : null}
      </div>
      {left.map(function (w, i) { return <div key={i} style={Object.assign({}, S.dim, { marginBottom: 2 })}>{w}</div>; })}
      <div style={{ height: 6 }} />
      <DataTable theme={T} columns={columns} rows={shown} rowKey={function (r) { return r.key; }} empty={rows.length ? 'No history line matches the search.' : 'No history lines in this period.'} />
    </div>}
  </div>;
}

export default function PortalClose(props) {
  var company = props.company;
  var S = styles(props.theme);
  var scope = props.scope || {};
  var flags = (scope.companies && scope.companies[company]) || {};
  var [tab, setTab] = useState('close');
  if (flags.close !== true) {
    return <div style={Object.assign({}, S.wrap, { color: S.T.dim, fontSize: 13 })}>{'Not switched on for this company. Month-end and audit trail for ' + (PORTAL_SHORT[company] || company) + ' is not switched on for you; the super admin switches it on in Settings.'}</div>;
  }
  return <div style={S.wrap}>
    <Tabs theme={props.theme} tabs={[['close', 'Month-end close'], ['audit', 'Audit trail']]} value={tab} onChange={setTab} />
    <div style={{ display: tab === 'close' ? 'block' : 'none' }}>
      <CloseMonths company={company} from={props.from} to={props.to} theme={props.theme} active={tab === 'close'} />
    </div>
    <div style={{ display: tab === 'audit' ? 'block' : 'none' }}>
      <AuditTrail company={company} from={props.from} to={props.to} theme={props.theme} active={tab === 'audit'} />
    </div>
  </div>;
}
