'use client';
// Tax pack → Bank statements & reconciliation (Accounting portal Build 1, Dec 2026): the real statements, reconciled the way
// QuickBooks does it.
//   · the GRID: every account (bank and credit card) × every month of 2025–2026 by statement END date. Green = reconciled,
//     amber = Recheck / archive difference, red = uploaded but not reconciled, grey = no statement. Click a cell to open it.
//   · ADD A STATEMENT: the real PDF (any bank, credit cards too). It is read HERE, in the browser, for the period, the closing balance
//     and the lines (only the last 4 digits of the account are kept); then it goes straight into the private store through a
//     short-lived upload place the server makes. Nothing about the PDF is changed or masked.
//   · RECONCILE: the Hub's bank lines of the period ±3 days; ticks (auto from the PDF: same amount, date within 3 days, one to one;
//     or by hand); opening + cleared in − cleared out against the closing; at 0.00 → Reconcile (locked, who / when).
//   · REPORT: Excel and a paper (print) view.
// Every check is on the server (/api/accounting/statements). This screen only shows what the server allows.
import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { hubFetch } from '../lib/hub-fetch';
import { readStatement, accountForLastFour, lineWordsOff } from '../lib/statement-reader';
import { compareStatement, compareHeadline, compareSheets, lineKind, diagnose, GROUP_TITLES, TYPE_WORDS, SOURCE_WORDS } from '../lib/statement-compare'; // v55.83-AHG (+ AHH diagnose)
import { autoMatch, reconcileSum, centsText, parseCents, lastFourLabel, monthCellStatus, autoReconcilePlan, archiveNote, archiveAgreeText } from '../lib/statement-reconcile';
import { reportSummaryRows, reportLineRows, reportLines, printHtml, accountTitle, statusText, shownStatus } from '../lib/statement-report';
import { MULTI_MAX_FILES, MULTI_MAX_TOTAL_BYTES, MULTI_WORDS, multiFromRead, multiStates, multiSort, multiCounts, multiSkipped } from '../lib/statement-multi'; // v55.83-AGY

var ENDPOINT = '/api/accounting/statements';
var MAX_BYTES = 52428800;
var MULTI_NOT_CONFIRMED = 'Not confirmed: the answer was lost on the way. Press Refresh — if it was saved, its month shows it (the same PDF again is refused).'; // v55.83-AGY
var C = { bg: '#000', panel: '#0b0b0b', line: '#262626', text: '#f5f5f5', dim: '#a3a3a3', red: '#dc2626', amber: '#ca8a04', green: '#16a34a', grey: '#3f3f46', blue: '#2563eb' };
var ctl = { background: '#111', color: C.text, border: '1px solid ' + C.line, padding: '6px 8px', fontSize: 13, borderRadius: 0 };
var btn = Object.assign({}, ctl, { cursor: 'pointer' });
var on = { background: C.text, color: '#000', fontWeight: 700 };
var cell = { padding: '5px 8px', borderBottom: '1px solid ' + C.line, verticalAlign: 'top', fontSize: 13 };
var num = Object.assign({}, cell, { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' });
var head = Object.assign({}, cell, { color: C.dim, fontWeight: 700, textAlign: 'left', background: C.panel, fontSize: 12 });
var panel = { background: C.panel, border: '1px solid ' + C.line, padding: 14, marginTop: 12 };
var STATUS_COLOR = { reconciled: C.green, recheck: C.amber, open: C.red, none: C.grey, archive: C.green, archive_review: C.amber };
var STATUS_MARK = { reconciled: '✓', recheck: 'R', open: '!', none: '', archive: 'A', archive_review: 'A!' };
function block(color) { return { display: 'inline-block', background: color, color: '#fff', padding: '1px 6px', fontSize: 11, fontWeight: 700, marginRight: 6 }; }
function months() { var out = []; [2025, 2026].forEach(function (y) { for (var m = 1; m <= 12; m++) { out.push(y + '-' + (m < 10 ? '0' : '') + m); } }); return out; }
var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthLabel(ym) { return MONTH_NAMES[Number(ym.substring(5, 7)) - 1] + ' ' + ym.substring(2, 4); }
function monthEnd(ym) { var y = Number(ym.substring(0, 4)); var m = Number(ym.substring(5, 7)); var d = new Date(Date.UTC(y, m, 0)); return d.toISOString().substring(0, 10); }
function money(m) { return m === null || m === undefined ? '—' : centsText(m); }

function api(body) {
  return hubFetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
    return r.json().catch(function () { return { ok: false, lost: true, error: 'The server answered in a way this screen cannot read (' + r.status + ').' }; });
  }, function () { return { ok: false, lost: true, error: 'The Hub could not be reached. Check the connection and try again.' }; });
}
function apiBytes(body) {
  return hubFetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
    if (r.ok && /octet-stream/.test(r.headers.get('content-type') || '')) { return r.arrayBuffer(); }
    return r.json().catch(function () { return {}; }).then(function (j) { throw new Error((j && j.error) || 'The file could not be read (' + r.status + ').'); });
  });
}
function sha256Hex(buf) {
  return crypto.subtle.digest('SHA-256', buf).then(function (d) { return Array.prototype.map.call(new Uint8Array(d), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); });
}
function readPages(buf) {
  return import('../lib/pdf-statement-browser').then(function (m) { return m.readPdfPagesInBrowser(buf.slice(0), false); });
}
// the whole PDF, through the server in parts (each part checked there; the open is written down first). Also used by the Tax portal's
// Income & expenses to open the statement that covers a line (v55.83-AGZ).
export function fetchPdf(fileId) {
  return api({ action: 'open_start', file_id: fileId }).then(function (st) {
    if (!st || !st.ok) { throw new Error((st && st.error) || 'The PDF could not be opened.'); }
    var parts = []; var i = 0;
    function next() {
      if (i >= st.parts) { return null; }
      var n = i++;
      return apiBytes({ action: 'open_part', file_id: fileId, part: n, ticket: st.ticket, expires_at: st.expires_at }).then(function (b) { parts[n] = new Uint8Array(b); return next(); });
    }
    return next().then(function () {
      var all = new Uint8Array(st.bytes); var at = 0;
      parts.forEach(function (p) { all.set(p, at); at += p.length; });
      if (at !== st.bytes) { throw new Error('The PDF arrived incomplete. Try again.'); }
      return sha256Hex(all.buffer).then(function (h) { if (h !== st.sha256) { throw new Error('The PDF that arrived does not match its fingerprint. It was not shown.'); } return all.buffer; });
    });
  });
}

// v55.83-AHD — what happens right after a statement PDF is saved (the server has already recorded it; nothing here can undo that).
// Max 12 Dec 2026: "If something was previously reconciled and I upload the statements, just leave them as previously reconciled. There's
// no need to re-reconcile them again." Reconcile uploaded statements by themselves; anything that does not agree is "Recheck" with the
// concrete difference — never a made-up match, a plug entry, a category change, or "reconciled" only because the upload worked.
//   · a month the 2025 KTC archive shows as reconciled for this account: when the closing and the dates agree, it is accepted from the
//     archive (the database checks everything again, the chain included); when they do not, "Recheck" with the difference and the
//     archive status stays. Before the SQL step is installed the month simply stays "Reconciled (2025 archive)";
//   · any other open statement: reconciled by itself ONLY when the PDF adds up, its opening is the previous closing, every PDF line pairs
//     with exactly one Hub bank line and the difference is 0.00 (autoReconcilePlan). Otherwise nothing is ticked and the reasons show;
//   · a PDF added to a statement already reconciled: it stays reconciled; another closing on the new PDF is shown as a note.
// d: the upload_done answer; read: the reader's answer for this account; rights: the company's rights; call: the route (tests pass one).
// → Promise of { kind: 'archive' | 'reconciled' | 'recheck' | 'kept' | 'none', text }
export function afterUploadSteps(d, read, rights, call) {
  var ask = call || api;
  var tail = d && d.closing_note ? ' ' + d.closing_note.text : '';
  function done(kind, text) { return { kind: tail && kind === 'kept' && d.closing_note.difference_minor ? 'recheck' : kind, text: (String(text || '') + tail).trim() }; }
  if (!d || !d.ok) { return Promise.resolve({ kind: 'none', text: '' }); }
  if (d.status && d.status !== 'open') {
    return Promise.resolve(done('kept', d.status === 'reconciled' ? 'The statement stays ' + (d.reconciled_basis === 'archive' ? 'Reconciled (2025 archive)' : d.reconciled_basis === 'wave' ? 'Reconciled (Wave record)' : d.reconciled_basis === 'note' ? 'Reconciled with a note' : 'Reconciled') + ': adding a PDF never changes that.' : ''));
  }
  var a = d.archive;
  if (a && a.reconciled === true) {
    var c = a.check || {};
    if (c.state === 'agrees' && rights && rights.reconcile && Number.isSafeInteger(d.revision)) {
      return ask({ action: 'archive_accept', statement_id: d.statement_id, revision: d.revision }).then(function (j) {
        if (j && j.ok) { return done('archive', 'Accepted as reconciled from the 2025 archive. ' + archiveAgreeText(c) + ' No need to reconcile it again.'); }
        if (j && j.code === 'archive_not_installed') { return done('archive', 'Kept as Reconciled (2025 archive). ' + archiveAgreeText(c) + ' (The step that also records it in the new reconciliation is not installed yet — nothing breaks.)'); }
        return done('recheck', 'Shown as Reconciled (2025 archive), but not accepted into the new reconciliation: ' + ((j && j.error) || 'no answer from the Hub'));
      });
    }
    if (c.state === 'agrees' || c.state === 'unavailable') { return Promise.resolve(done('archive', 'Kept as Reconciled (2025 archive). ' + archiveAgreeText(c))); }
    return Promise.resolve(done('recheck', 'Kept as Reconciled (2025 archive). ' + (archiveNote(c) || '')));
  }
  if (!rights || !rights.reconcile) { return Promise.resolve(done('none', '')); }
  return autoReconcileSteps(d.statement_id, read, ask).then(function (r) { return done(r.kind, r.text); });
}
export function autoReconcileSteps(sid, read, call) {
  var ask = call || api;
  return ask({ action: 'detail', statement_id: sid }).then(function (det) {
    if (!det || !det.ok) { return { kind: 'recheck', text: 'Not reconciled automatically: the statement could not be read back (' + ((det && det.error) || 'no answer') + '). Open it and reconcile it by hand.' }; }
    var plan = autoReconcilePlan(read, det);
    if (!plan.ok) { return { kind: 'recheck', text: 'Not reconciled automatically — nothing was ticked. Recheck: ' + plan.reasons.join('; ') + '.' }; }
    return ask({ action: 'auto_reconcile', statement_id: sid, revision: det.statement.revision, read: lineWordsOff(read) }).then(function (r) {
      if (r && r.ok) { return { kind: 'reconciled', text: 'Reconciled automatically: ' + plan.count + ' PDF lines matched, difference 0.00. Locked, with who and when.' }; }
      // An unknown response is not a rejection. Never untick a potentially committed reconciliation.
      return ask({ action: 'detail', statement_id: sid }).then(function (latest) {
        if (latest && latest.ok && latest.statement.effective === 'reconciled') {
          return { kind: 'reconciled', text: 'Verified from the saved statement: reconciled and locked.' };
        }
        return { kind: 'recheck', text: r && r.lost ? 'Not confirmed. Refresh the statement to check the saved result before retrying.' : 'Recheck: ' + ((r && r.error) || 'The reconciliation result could not be confirmed.') };
      });
    });
  });
}
// the open KTC statements the server compared with a reconciled 2025 archive month of the same account and found equal (closing to the
// cent, dates lined up), oldest first — the chain is built month by month
export function acceptableArchive(grid) {
  return ((grid && grid.statements) || []).filter(function (s) {
    return s && s.company === 'ktc' && s.effective === 'open' && s.reopened !== true && s.archive_check && s.archive_check.state === 'agrees' && Number.isSafeInteger(s.revision);
  }).sort(function (a, b) { return a.period_to < b.period_to ? -1 : a.period_to > b.period_to ? 1 : 0; });
}
var KIND_COLOR = { archive: '#16a34a', reconciled: '#16a34a', recheck: '#ca8a04', kept: '#a3a3a3', none: '#a3a3a3' };
function Notice(props) {
  var n = props.notice; if (!n || !n.text) { return null; }
  return <div role="status" style={{ borderLeft: '4px solid ' + (KIND_COLOR[n.kind] || C.dim), background: '#111', padding: '6px 10px', marginTop: 8, fontSize: 13 }}>
    <b style={{ color: KIND_COLOR[n.kind] || C.dim }}>{n.kind === 'recheck' ? 'RECHECK' : n.kind === 'reconciled' ? 'RECONCILED' : n.kind === 'archive' ? 'RECONCILED (2025 ARCHIVE)' : 'SAVED'}</b> {n.text}
  </div>;
}

export default function BankStatementsPortal() {
  var [grid, setGrid] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState('');
  var [openId, setOpenId] = useState(null);
  var [notice, setNotice] = useState(null);      // v55.83-AHD — what happened right after the last save { id, kind, text }
  var [accepting, setAccepting] = useState('');
  var [upload, setUpload] = useState(null);     // { company, account_key, from, to, statement_id } when the add form is open
  var [multi, setMulti] = useState(false);       // v55.83-AGY — "+ Add many PDFs" open
  var [addAcct, setAddAcct] = useState(false);
  var readCache = useRef({});                    // statement id → what the PDF reader found (kept in this browser only)

  function loadGrid() {
    setErr(''); setBusy('Reading the statements…');
    return api({ action: 'grid' }).then(function (j) { setBusy(''); if (j && j.ok) { setGrid(j); } else { setGrid(null); setErr((j && j.error) || 'Could not load.'); } });
  }
  useEffect(function () { loadGrid(); }, []);

  var canUpload = !!(grid && grid.companies.some(function (c) { return c.rights.upload; }));
  // v55.83-AHD — statements already uploaded for 2025 archive months whose closing and dates agree: accept them all, oldest first
  // (each one is checked again by the database, the chain included; one that is refused stops nothing else and says why)
  var ktcRights = grid ? ((grid.companies.filter(function (c) { return c.key === 'ktc'; })[0] || {}).rights || {}) : {};
  var acceptable = grid && ktcRights.reconcile ? acceptableArchive(grid) : [];
  function acceptAll() {
    if (accepting || !acceptable.length) { return; }
    var queue = acceptable.slice(); var ok = 0; var refused = [];
    setAccepting('Accepting ' + queue.length + ' month' + (queue.length === 1 ? '' : 's') + ' from the 2025 archive…');
    function next() {
      if (!queue.length) {
        setAccepting('');
        setNotice({ id: null, kind: refused.length ? 'recheck' : 'archive', text: ok + ' month' + (ok === 1 ? '' : 's') + ' accepted as reconciled from the 2025 archive.' + (refused.length ? ' Not accepted: ' + refused.join(' · ') : '') });
        loadGrid(); return;
      }
      var s = queue.shift();
      api({ action: 'archive_accept', statement_id: s.id, revision: s.revision }).then(function (j) {
        if (j && j.ok) { ok++; next(); return; }
        if (j && j.code === 'archive_not_installed') { setAccepting(''); setNotice({ id: null, kind: 'archive', text: j.error }); return; }
        refused.push(s.period_from + ' to ' + s.period_to + ': ' + ((j && j.error) || 'no answer')); next();
      });
    }
    next();
  }
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 18, fontWeight: 800, margin: 0 }}>Bank statements &amp; reconciliation</h2>
        <span style={{ color: C.dim, fontSize: 13 }}>The real statement PDFs from the banks and card companies, and each statement reconciled against the Hub&apos;s bank lines.</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          {canUpload && <button type="button" style={btn} onClick={function () { setUpload({}); setMulti(false); setOpenId(null); }}>+ Add a statement PDF</button>}
          {canUpload && <button type="button" style={btn} onClick={function () { setMulti(true); setUpload(null); setOpenId(null); }}>+ Add many PDFs</button>}
          {grid && grid.super_admin && <button type="button" style={btn} onClick={function () { setAddAcct(!addAcct); }}>+ Account not in the bank feed</button>}
          <button type="button" style={btn} onClick={loadGrid}>Refresh</button>
        </span>
      </div>
      <Legend />
      {acceptable.length > 0 && <div style={{ marginTop: 6, fontSize: 13, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={Object.assign({}, btn, { background: C.green, color: '#fff', fontWeight: 700 })} disabled={!!accepting} onClick={acceptAll}>Accept the 2025 archive months that agree ({acceptable.length})</button>
        <span style={{ color: C.dim }}>Their PDF closing equals the archive closing to the cent and the dates line up. Each is checked again by the database, oldest first.</span>
        {accepting && <span style={{ color: C.dim }}>{accepting}</span>}
      </div>}
      {notice && !notice.id && <Notice notice={notice} />}
      {err && <div style={{ color: '#fca5a5', marginTop: 8 }}>{err}</div>}
      {busy && <div style={{ color: C.dim, marginTop: 8 }}>{busy}</div>}
      {addAcct && grid && <AddAccount grid={grid} onDone={function () { setAddAcct(false); loadGrid(); }} />}
      {multi && grid && <MultiUpload grid={grid} onClose={function () { setMulti(false); }} onDone={loadGrid}
        onSaved={function (sid, read) { if (read) { readCache.current[sid] = read; } }} onOpen={function (sid) { setUpload(null); setOpenId(sid); }} />}
      {upload && grid && <UploadForm grid={grid} preset={upload} onCancel={function () { setUpload(null); }}
        onSaved={function (sid, read, result) { if (read) { readCache.current[sid] = read; } setNotice(result && result.text ? { id: sid, kind: result.kind, text: result.text } : null); setUpload(null); loadGrid(); setOpenId(sid); }} />}
      {grid && <Grid grid={grid} openId={openId} onOpen={function (id) { setUpload(null); setOpenId(id); }}
        onEmpty={function (company, key, ym) { setOpenId(null); setUpload({ company: company, account_key: key, from: ym + '-01', to: monthEnd(ym) }); }} />}
      {openId && <StatementPanel key={openId} id={openId} acceptable={acceptable} readCache={readCache} notice={notice && notice.id === openId ? notice : null} onClose={function () { setOpenId(null); }} onOpen={function (sid) { setNotice(null); setOpenId(sid); }} onChanged={loadGrid}
        onAddFile={function (d) { setUpload({ company: d.company, account_key: d.statement.account_key, from: d.statement.period_from, to: d.statement.period_to, statement_id: d.statement.id }); }} />}
    </div>
  );
}

function Legend() {
  var items = [['reconciled', 'Reconciled'], ['recheck', 'Recheck / difference'], ['open', 'Uploaded, not reconciled'], ['none', 'No statement'], ['archive', '2025 KTC archive reconciliation']];
  return <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', margin: '10px 0 4px', fontSize: 12, color: C.dim }}>
    {items.map(function (i) { return <span key={i[0]}><span style={Object.assign(block(STATUS_COLOR[i[0]]), { minWidth: 14, textAlign: 'center' })}>{STATUS_MARK[i[0]] || ' '}</span>{i[1]}</span>; })}
    <span><span style={Object.assign(block(C.amber), { color: '#000', fontSize: 9 })}>RECHECK</span>under a month: the new PDF does not agree with the 2025 archive (the archive stays reconciled; hover for the difference)</span>
    <span>Months are by the statement&apos;s END date.</span>
  </div>;
}

function Grid(props) {
  var g = props.grid; var ms = months();
  var rows = useMemo(function () {
    var list = g.accounts.map(function (a) { return { company: a.company, key: a.account_key, kind: a.kind, last_four: a.last_four, bank_name: a.bank_name, source: a.source }; });
    // 2025 KTC archive months of accounts that are no longer in the feed still get a row
    g.archive.forEach(function (x) {
      if (!list.some(function (r) { return r.company === 'ktc' && r.last_four === x.last_four && r.kind === 'bank'; })) {
        list.push({ company: 'ktc', key: 'archive:' + x.last_four, kind: 'bank', last_four: x.last_four, bank_name: 'Archive only', source: 'archive' });
      }
    });
    var order = { ktc: 0, nextrade: 1, rtm: 2 };
    return list.sort(function (a, b) { return (order[a.company] - order[b.company]) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || String(a.last_four).localeCompare(String(b.last_four)); });
  }, [g]);
  var byCell = useMemo(function () {
    var m = {};
    g.statements.forEach(function (s) { var k = s.company + '|' + s.account_key + '|' + s.period_to.substring(0, 7); (m[k] = m[k] || []).push(s); });
    return m;
  }, [g]);
  var arch = useMemo(function () { var m = {}; g.archive.forEach(function (x) { m[x.last_four + '|' + x.month] = x; }); return m; }, [g]);
  var names = {}; g.companies.forEach(function (c) { names[c.key] = c; });
  if (!rows.length) { return <div style={Object.assign({}, panel, { color: C.dim })}>No bank or card accounts are open to you yet.</div>; }
  // v55.83-AHD: one shared rule (monthCellStatus, also used by the Home board and the report): a month the 2025 archive shows as
  // reconciled stays "Reconciled (2025 archive)" after its PDF is uploaded; when the PDF does not agree, a separate amber Recheck note
  function cellFor(r, ym) {
    var list = byCell[r.company + '|' + r.key + '|' + ym] || [];
    var archRow = r.company === 'ktc' && r.kind === 'bank' ? arch[r.last_four + '|' + ym] || null : null;
    var c = monthCellStatus(list, archRow);
    if (c.status === 'none') { c.title = 'No statement ending in ' + monthLabel(ym); }
    return c;
  }
  return (
    <div style={{ overflowX: 'auto', border: '1px solid ' + C.line, marginTop: 8 }}>
      <table style={{ borderCollapse: 'collapse', minWidth: '100%' }}>
        <thead><tr>
          <th style={Object.assign({}, head, { position: 'sticky', left: 0, zIndex: 2, minWidth: 230 })}>Account</th>
          {ms.map(function (ym) { return <th key={ym} style={Object.assign({}, head, { textAlign: 'center', padding: '5px 3px', minWidth: 42 })}>{monthLabel(ym)}</th>; })}
        </tr></thead>
        <tbody>
          {rows.map(function (r) {
            var rights = names[r.company] ? names[r.company].rights : {};
            return <tr key={r.company + r.key}>
              <td style={Object.assign({}, cell, { position: 'sticky', left: 0, background: C.panel, zIndex: 1, whiteSpace: 'nowrap' })}>
                <b>{names[r.company] ? names[r.company].name : r.company}</b> · {r.bank_name || (r.kind === 'card' ? 'Card' : 'Bank')} {lastFourLabel(r.last_four)}
                <span style={{ color: C.dim, fontSize: 11 }}>{r.kind === 'card' ? ' card' : ''}{r.source === 'manual' ? ' (added by hand)' : ''}</span>
              </td>
              {ms.map(function (ym) {
                var c = cellFor(r, ym);
                var click = c.id ? function () { props.onOpen(c.id); } : (c.status === 'none' && rights.upload && r.source !== 'archive' ? function () { props.onEmpty(r.company, r.key, ym); } : null);
                var sel = c.id && c.id === props.openId;
                return <td key={ym} title={c.title} onClick={click || undefined} style={{ padding: 2, borderBottom: '1px solid ' + C.line, cursor: click ? 'pointer' : 'default' }}>
                  <div style={{ background: c.status === 'reconciled' && c.basis === 'note' ? C.amber : STATUS_COLOR[c.status], color: c.status === 'reconciled' && c.basis === 'note' ? '#000' : '#fff', fontWeight: 700, fontSize: 11, textAlign: 'center', height: 20, lineHeight: '20px', outline: sel ? '2px solid #fff' : 'none' }}>
                    {c.status === 'reconciled' && c.basis === 'archive' ? 'A✓' : c.status === 'reconciled' && c.basis === 'wave' ? 'W✓' : c.status === 'reconciled' && c.basis === 'note' ? 'N✓' : STATUS_MARK[c.status]}{c.count > 1 ? '×' + c.count : ''}
                  </div>
                  {c.note && <div data-recheck="1" style={{ background: C.amber, color: '#000', fontWeight: 800, fontSize: 9, textAlign: 'center', height: 11, lineHeight: '11px' }}>RECHECK</div>}
                </td>;
              })}
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}

function AddAccount(props) {
  var [f, setF] = useState({ company: props.grid.companies[0] ? props.grid.companies[0].key : 'ktc', kind: 'bank', last_four: '', bank_name: '', is_private: false });
  var [msg, setMsg] = useState('');
  function set(k, v) { var n = Object.assign({}, f); n[k] = v; setF(n); }
  function save() {
    setMsg('Saving…');
    api(Object.assign({ action: 'add_account' }, f)).then(function (j) { if (j && j.ok) { props.onDone(); } else { setMsg((j && j.error) || 'Not saved.'); } });
  }
  return <div style={panel}>
    <b>Add an account that is not in the bank feed</b> <span style={{ color: C.dim, fontSize: 12 }}>(an old or closed account whose statements you have). Last 4 digits only.</span>
    <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <select style={ctl} value={f.company} onChange={function (e) { set('company', e.target.value); }}>{props.grid.companies.map(function (c) { return <option key={c.key} value={c.key}>{c.name}</option>; })}</select>
      <select style={ctl} value={f.kind} onChange={function (e) { set('kind', e.target.value); }}><option value="bank">Bank account</option><option value="card">Credit card</option></select>
      <input style={Object.assign({}, ctl, { width: 70 })} placeholder="1234" maxLength={4} value={f.last_four} onChange={function (e) { set('last_four', e.target.value.replace(/\D/g, '').substring(0, 4)); }} />
      <input style={Object.assign({}, ctl, { width: 200 })} placeholder="Bank name" maxLength={60} value={f.bank_name} onChange={function (e) { set('bank_name', e.target.value); }} />
      <label style={{ fontSize: 12, color: C.dim }}><input type="checkbox" checked={f.is_private} onChange={function (e) { set('is_private', e.target.checked); }} /> private</label>
      <button type="button" style={btn} onClick={save}>Add</button>
      {msg && <span style={{ color: C.dim, fontSize: 12 }}>{msg}</span>}
    </div>
  </div>;
}

function UploadForm(props) {
  var g = props.grid; var p = props.preset || {};
  var uploadable = g.companies.filter(function (c) { return c.rights.upload; });
  var [company, setCompany] = useState(p.company || (uploadable[0] ? uploadable[0].key : ''));
  var [key, setKey] = useState(p.account_key || '');
  var [from, setFrom] = useState(p.from || '');
  var [to, setTo] = useState(p.to || '');
  var [closing, setClosing] = useState('');
  var [closingSource, setClosingSource] = useState('typed');
  var [file, setFile] = useState(null);       // { name, size, buf, sha }
  var [read, setRead] = useState(null);       // the reader's answer for the chosen account
  var [found, setFound] = useState(null);     // the whole reader answer
  var [msg, setMsg] = useState('');
  var [saving, setSaving] = useState(false);
  var fixed = !!p.statement_id;
  var accounts = g.accounts.filter(function (a) { return a.company === company; });
  var account = accounts.filter(function (a) { return a.account_key === key; })[0] || null;

  function applyRead(r, acc) {
    var seg = acc ? accountForLastFour(r, acc.last_four) : (r.accounts.length === 1 ? r.accounts[0] : null);
    setRead(seg || null);
    if (seg && !fixed) {
      if (seg.periodFrom) { setFrom(seg.periodFrom); }
      if (seg.periodTo) { setTo(seg.periodTo); }
    }
    if (seg && seg.closing !== null && seg.closing !== undefined) { setClosing(centsText(seg.closing).replace('−', '-')); setClosingSource('read'); }
  }
  function pick(e) {
    var f = e.target.files && e.target.files[0]; if (!f) { return; }
    setRead(null); setFound(null); setMsg('');
    if (f.size > MAX_BYTES) { setMsg('This file is bigger than 50 MB.'); return; }
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { setMsg('Choose the statement PDF.'); return; }
    setMsg('Reading the PDF here in your browser…');
    f.arrayBuffer().then(function (buf) {
      return sha256Hex(buf).then(function (sha) {
        setFile({ name: f.name, size: f.size, buf: buf, sha: sha });
        return readPages(buf).then(function (pages) { return readStatement(pages); }, function () { return { accounts: [], warnings: ['This PDF could not be read automatically (it may be protected or a scanned picture). Type the dates and the closing balance; tick the lines by hand.'] }; });
      });
    }).then(function (r) {
      setFound(r);
      // pick the Hub account by the last 4 the PDF shows (when the person has not picked one yet)
      var acc = account;
      if (!acc && !fixed) {
        var fours = r.accounts.map(function (a) { return a.lastFour; }).filter(Boolean);
        acc = accounts.filter(function (a) { return fours.indexOf(a.last_four) >= 0; })[0] || null;
        if (!acc) { acc = g.accounts.filter(function (a) { return fours.indexOf(a.last_four) >= 0 && uploadable.some(function (c) { return c.key === a.company; }); })[0] || null; if (acc) { setCompany(acc.company); } }
        if (acc) { setKey(acc.account_key); }
      }
      applyRead(r, acc);
      setMsg('');
    }).catch(function () { setMsg('The file could not be read in this browser.'); });
  }
  function chooseAccount(k) { setKey(k); var acc = g.accounts.filter(function (a) { return a.account_key === k && a.company === company; })[0]; if (found) { applyRead(found, acc); } }
  var closingMinor = closing.trim() === '' ? null : parseCents(closing);
  var mismatch = read && account && read.lastFour && read.lastFour !== account.last_four;
  var ready = company && key && file && from && to && from <= to && (closing.trim() === '' || closingMinor !== null) && !saving;

  function save() {
    if (!ready) { return; }
    setSaving(true); setMsg('Making a private upload place…');
    var common = { company: company, account_key: key, sha256: file.sha, bytes: file.size, statement_id: p.statement_id || null };
    api(Object.assign({ action: 'upload_start', period_from: from, period_to: to }, common)).then(function (st) {
      if (!st || !st.ok) { throw new Error((st && st.error) || 'The upload could not start.'); }
      setMsg('Sending the PDF to the private store…');
      var blob = new Blob([file.buf], { type: 'application/pdf' });
      return supabase.storage.from(st.bucket).uploadToSignedUrl(st.path, st.token, blob, { contentType: 'application/pdf' }).then(function (u) {
        if (u && u.error) { throw new Error('The upload did not go through: ' + (u.error.message || 'try again') + '.'); }
        setMsg('Checking the file on the server…');
        return api(Object.assign({ action: 'upload_done', file_id: st.file_id, ticket: st.ticket, expires_at: st.expires_at, period_from: st.period_from, period_to: st.period_to,
          closing_minor: closingMinor, closing_source: closingSource }, common));
      });
    }).then(function (d) {
      if (!d || !d.ok) { throw new Error((d && d.error) || 'Not saved.'); }
      // v55.83-AHD — saved. Now: the 2025 archive (accept when it agrees), or reconcile by itself only when nothing is left to judge
      setMsg('Saved. Checking it against the 2025 archive / the Hub bank lines…');
      var rights = (uploadable.filter(function (c) { return c.key === company; })[0] || {}).rights || {};
      return afterUploadSteps(d, read, rights).then(function (res) { props.onSaved(d.statement_id, read, res); }, function () { props.onSaved(d.statement_id, read, { kind: 'none', text: 'Saved. The automatic check did not finish: open the statement to reconcile it.' }); });
    }).catch(function (e) { setSaving(false); setMsg((e && e.message) || 'Not saved.'); });
  }
  return <div style={panel}>
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
      <b>{fixed ? 'Add another PDF to this statement' : 'Add a statement PDF'}</b>
      <span style={{ color: C.dim, fontSize: 12 }}>Any bank or credit-card statement, exactly as the bank sent it (up to 50 MB). It is read in your browser; only the last 4 digits of the account are used.</span>
      <button type="button" style={Object.assign({}, btn, { marginLeft: 'auto' })} onClick={props.onCancel}>Close</button>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '8px 12px', marginTop: 10, alignItems: 'center', maxWidth: 760 }}>
      <span style={{ color: C.dim }}>PDF</span>
      <span><input type="file" accept="application/pdf,.pdf" onChange={pick} disabled={saving} style={{ color: C.text }} />{file && <span style={{ color: C.dim, fontSize: 12 }}> {file.name} · {(file.size / 1048576).toFixed(2)} MB</span>}</span>
      <span style={{ color: C.dim }}>Company</span>
      <select style={ctl} value={company} disabled={fixed || saving} onChange={function (e) { setCompany(e.target.value); setKey(''); setRead(null); }}>{uploadable.map(function (c) { return <option key={c.key} value={c.key}>{c.name}</option>; })}</select>
      <span style={{ color: C.dim }}>Account</span>
      <select style={ctl} value={key} disabled={fixed || saving} onChange={function (e) { chooseAccount(e.target.value); }}>
        <option value="">— choose —</option>
        {accounts.map(function (a) { return <option key={a.account_key} value={a.account_key}>{(a.bank_name || (a.kind === 'card' ? 'Card' : 'Bank')) + ' ' + lastFourLabel(a.last_four) + (a.kind === 'card' ? ' (card)' : '')}</option>; })}
      </select>
      <span style={{ color: C.dim }}>Statement period</span>
      <span><input type="date" style={ctl} value={from} disabled={fixed || saving} onChange={function (e) { setFrom(e.target.value); }} /> to <input type="date" style={ctl} value={to} disabled={fixed || saving} onChange={function (e) { setTo(e.target.value); }} /></span>
      {!fixed && <span style={{ color: C.dim }}>{account && account.kind === 'card' ? 'New balance (owed)' : 'Closing balance'}</span>}
      {!fixed && <span><input style={Object.assign({}, ctl, { width: 160, textAlign: 'right' })} value={closing} placeholder="as printed" disabled={saving} onChange={function (e) { setClosing(e.target.value); setClosingSource('typed'); }} />
        <span style={{ color: C.dim, fontSize: 12 }}> {closing.trim() === '' ? 'can be typed later' : closingMinor === null ? 'not a valid amount' : closingSource === 'read' ? 'read from the PDF' : 'typed'}</span></span>}
    </div>
    {found && <ReaderNote found={found} read={read} mismatch={mismatch} account={account} />}
    <div style={{ marginTop: 10, display: 'flex', gap: 10, alignItems: 'center' }}>
      <button type="button" style={Object.assign({}, btn, ready ? on : { opacity: 0.5 })} disabled={!ready} onClick={save}>Save the statement</button>
      {msg && <span style={{ color: /could not|not |bigger|Choose|did not/.test(msg) && !/Reading|Making|Sending|Checking/.test(msg) ? '#fca5a5' : C.dim, fontSize: 13 }}>{msg}</span>}
    </div>
  </div>;
}

// "+ Add many PDFs" (v55.83-AGY; Max 12 Dec 2026: "I just put them all in one. You verify that they're all the same account. Again, you
// only look at the last 4 digits ... and then it puts it in the correct order"). One account; every PDF read HERE in the browser with the
// same reader as the single upload; only a PDF whose last 4 digits are this account's is offered (one with no number readable needs a
// person's tick); sorted by statement end date; only statements ending in 2025–2026 ("let's focus on 25 and 26"). Saved one at a time
// through the same upload_start / upload_done steps as one PDF — the server keeps every check of its own (same PDF twice, overlapping
// dates, who may upload). Each PDF becomes its own statement in its month.
function MultiUpload(props) {
  var g = props.grid;
  var uploadable = g.companies.filter(function (c) { return c.rights.upload; });
  var [company, setCompany] = useState(uploadable[0] ? uploadable[0].key : '');
  var [key, setKey] = useState('');
  var [items, setItems] = useState([]);
  var [msg, setMsg] = useState('');
  var [running, setRunning] = useState(false);
  var itemsRef = useRef([]); var seq = useRef(0);
  var accounts = g.accounts.filter(function (a) { return a.company === company; });
  var account = accounts.filter(function (a) { return a.account_key === key; })[0] || null;
  function put(list) { itemsRef.current = multiSort(list); setItems(itemsRef.current); }
  function patch(id, fields) { put(itemsRef.current.map(function (it) { return it.id === id ? Object.assign({}, it, fields) : it; })); }

  function pick(e) {
    var files = Array.prototype.slice.call((e.target && e.target.files) || []); e.target.value = '';
    if (!files.length || !account) { return; }
    if (itemsRef.current.length + files.length > MULTI_MAX_FILES) { setMsg('At most ' + MULTI_MAX_FILES + ' PDFs at a time. Save these first, or choose fewer.'); return; }
    var total = 0; itemsRef.current.concat(files).forEach(function (f) { total += f.size || 0; });
    if (total > MULTI_MAX_TOTAL_BYTES) { setMsg('Together these are bigger than ' + Math.round(MULTI_MAX_TOTAL_BYTES / 1048576) + ' MB. Choose fewer PDFs at a time.'); return; }
    setMsg('');
    var fresh = files.map(function (f) {
      seq.current += 1;
      var notPdf = !/\.pdf$/i.test(f.name) && f.type !== 'application/pdf'; var big = f.size > MAX_BYTES;
      return { id: 'm' + seq.current, name: f.name, size: f.size, file: f, state: notPdf || big ? '' : 'reading', not_pdf: notPdf, too_big: !notPdf && big };
    });
    put(itemsRef.current.concat(fresh));
    var four = account.last_four;
    var queue = fresh.filter(function (it) { return it.state === 'reading'; });
    function next() {
      if (!queue.length) { return null; }
      var it = queue.shift();
      return it.file.arrayBuffer().then(function (buf) {
        return sha256Hex(buf).then(function (sha) {
          return readPages(buf).then(function (pages) { return readStatement(pages); }, function () { return null; }).then(function (read) {
            var r = multiFromRead(read, four);
            patch(it.id, Object.assign({}, r, { state: '', sha: sha, buf: r.match || r.needs_confirm ? buf : null, file: null }));
          });
        });
      }).catch(function () { patch(it.id, { state: 'failed', error: 'This file could not be read in this browser.', file: null }); }).then(next);
    }
    next();
  }
  function saveOne(it) {
    var closingMinor = it.closing === null || it.closing === undefined ? null : it.closing;
    var common = { company: company, account_key: key, sha256: it.sha, bytes: it.size, statement_id: null };
    var stage = 'start';
    return api(Object.assign({ action: 'upload_start', period_from: it.from, period_to: it.to }, common)).then(function (st) {
      if (!st || !st.ok) { throw new Error((st && st.error) || 'The upload could not start.'); }
      stage = 'send';
      var blob = new Blob([it.buf], { type: 'application/pdf' });
      return supabase.storage.from(st.bucket).uploadToSignedUrl(st.path, st.token, blob, { contentType: 'application/pdf' }).then(function (u) {
        if (u && u.error) { throw new Error('The upload did not go through: ' + (u.error.message || 'try again') + '.'); }
        stage = 'done';
        return api(Object.assign({ action: 'upload_done', file_id: st.file_id, ticket: st.ticket, expires_at: st.expires_at, period_from: st.period_from, period_to: st.period_to,
          closing_minor: closingMinor, closing_source: closingMinor === null ? 'typed' : 'read' }, common));
      });
    }).then(function (d) {
      // the last answer was lost: it may have been saved. Never "Not saved" — Refresh shows it; the same PDF again is refused by the server
      if (d && d.lost) { var e = new Error(MULTI_NOT_CONFIRMED); e.unconfirmed = true; throw e; }
      if (!d || !d.ok) { throw new Error((d && d.error) || 'Not saved.'); }
      return d;
    });
  }
  var companyRights = (uploadable.filter(function (c) { return c.key === company; })[0] || {}).rights || {};
  function saveAll() {
    if (running) { return; }
    var st0 = multiStates(itemsRef.current);
    var queue = itemsRef.current.filter(function (it, i) { return st0[i] === 'ready'; }).map(function (it) { return it.id; });
    if (!queue.length) { return; }
    setRunning(true);
    var n = 0; var total = queue.length; var saved = 0;
    function next() {
      if (!queue.length) {
        setRunning(false);
        var c = multiCounts(itemsRef.current);
        setMsg(saved + ' of ' + total + ' saved, each in its own month.' + (c.failed ? ' ' + c.failed + ' not saved — the reason is on its line.' : '') + (c.unconfirmed ? ' ' + c.unconfirmed + ' not confirmed — the answer was lost; press Refresh to see if they were saved (do not add them again until you have looked).' : ''));
        props.onDone(); return;
      }
      var id = queue.shift(); n += 1;
      var idx = -1; itemsRef.current.forEach(function (x, i) { if (x.id === id) { idx = i; } });
      if (idx < 0 || multiStates(itemsRef.current)[idx] !== 'ready') { next(); return; }
      var it = itemsRef.current[idx];
      patch(id, { state: 'saving' }); setMsg('Saving ' + n + ' of ' + total + '…');
      saveOne(it).then(function (d) {
        var sid = d.statement_id;
        saved += 1; patch(id, { state: 'saved', statement_id: sid, buf: null });
        if (it.seg && props.onSaved) { props.onSaved(sid, it.seg); }
        // v55.83-AHD — in date order, one at a time, so each month can build on the one before (archive accept / reconcile by itself)
        return afterUploadSteps(d, it.seg || null, companyRights).then(function (res) { patch(id, { after: res }); }, function () { patch(id, { after: { kind: 'none', text: 'The automatic check did not finish: open the statement.' } }); });
      }, function (e) { patch(id, { state: 'failed', error: (e && e.message) || 'Not saved.', unconfirmed: !!(e && e.unconfirmed) }); }).then(next);
    }
    next();
  }
  var counts = multiCounts(items); var states = multiStates(items);
  var stColor = { ready: C.green, saved: C.green, failed: C.red, reading: C.grey, saving: C.blue };
  return <div style={panel}>
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
      <b>Add many statement PDFs</b>
      <span style={{ color: C.dim, fontSize: 12 }}>One account, all its statements at once (up to {MULTI_MAX_FILES} PDFs, 50 MB each). Each PDF is read here in your browser: only the last 4 digits of the account, the statement dates and the closing balance are used. A PDF for another account is never added. They go in date order; only statements ending in 2025 or 2026.</span>
      <button type="button" style={Object.assign({}, btn, { marginLeft: 'auto' })} disabled={running} onClick={props.onClose}>Close</button>
    </div>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
      <select style={ctl} value={company} disabled={running || items.length > 0} onChange={function (e) { setCompany(e.target.value); setKey(''); }} aria-label="Company">{uploadable.map(function (c) { return <option key={c.key} value={c.key}>{c.name}</option>; })}</select>
      <select style={ctl} value={key} disabled={running || items.length > 0} onChange={function (e) { setKey(e.target.value); }} aria-label="Account">
        <option value="">— choose the account —</option>
        {accounts.map(function (a) { return <option key={a.account_key} value={a.account_key}>{(a.bank_name || (a.kind === 'card' ? 'Card' : 'Bank')) + ' ' + lastFourLabel(a.last_four) + (a.kind === 'card' ? ' (card)' : '')}</option>; })}
      </select>
      <input type="file" multiple accept="application/pdf,.pdf" onChange={pick} disabled={!account || running} aria-label="Statement PDFs" style={{ color: C.text }} />
      {items.length > 0 && !running && <button type="button" style={btn} onClick={function () { put([]); setMsg(''); }}>Clear the list</button>}
    </div>
    {!account && <div style={{ color: C.dim, fontSize: 12, marginTop: 6 }}>Choose the account first; then choose its PDFs (several at once: hold Ctrl or Shift, or select them all).</div>}
    {items.length > 0 && <div style={{ marginTop: 10, overflowX: 'auto' }}>
      <div style={{ fontSize: 13, marginBottom: 6 }}>{counts.total} PDF{counts.total === 1 ? '' : 's'}: {counts.ready} ready{counts.waiting ? ' · ' + counts.waiting + ' need you' : ''}{counts.skipped ? ' · ' + counts.skipped + ' not added' : ''}{counts.reading ? ' · ' + counts.reading + ' reading' : ''}{counts.saved ? ' · ' + counts.saved + ' saved' : ''}{counts.failed ? ' · ' + counts.failed + ' not saved' : ''}{counts.unconfirmed ? ' · ' + counts.unconfirmed + ' not confirmed' : ''}</div>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>
        {['#', 'PDF', 'Account (last 4)', 'Statement dates', 'Closing', 'Status'].map(function (h) { return <th key={h} style={head}>{h}</th>; })}
      </tr></thead><tbody>
        {items.map(function (it, i) {
          var s = states[i]; var skipped = multiSkipped(s);
          var typeDates = !running && (s === 'no_dates' || s === 'bad_dates' || (s === 'confirm' && (!it.from || !it.to)));
          return <tr key={it.id} style={skipped ? { opacity: 0.55 } : null}>
            <td style={cell}>{i + 1}</td>
            <td style={Object.assign({}, cell, { wordBreak: 'break-all' })}>{it.name}<div style={{ color: C.dim, fontSize: 11 }}>{(it.size / 1048576).toFixed(2)} MB</div></td>
            <td style={cell}>{it.match ? <span style={{ color: C.green, fontWeight: 700 }}>{lastFourLabel(account.last_four)} ✓</span>
              : it.other ? <span style={{ color: '#fca5a5' }}>ends in {it.fours.join(', ')}</span>
              : it.needs_confirm && it.state !== 'reading' && !it.not_pdf && !it.too_big ? <label style={{ fontSize: 12 }}><input type="checkbox" disabled={running || s === 'saved' || s === 'saving'} checked={!!it.confirmed} onChange={function (e) { patch(it.id, { confirmed: e.target.checked }); }} /> This PDF is for {lastFourLabel(account.last_four)}</label>
              : <span style={{ color: C.dim }}>—</span>}</td>
            <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{typeDates ? <span>
              <input type="date" style={ctl} value={it.from || ''} onChange={function (e) { patch(it.id, { from: e.target.value }); }} aria-label="Statement start" /> to <input type="date" style={ctl} value={it.to || ''} onChange={function (e) { patch(it.id, { to: e.target.value }); }} aria-label="Statement end" />
            </span> : (it.from || it.to ? (it.from || '?') + ' to ' + (it.to || '?') : <span style={{ color: C.dim }}>—</span>)}</td>
            <td style={num}>{it.closing === null || it.closing === undefined ? <span style={{ color: C.dim }}>{s === 'ready' ? 'type later' : '—'}</span> : money(it.closing)}</td>
            <td style={cell}>
              <span style={block(stColor[s] || (skipped ? C.grey : C.amber))}>{MULTI_WORDS[s] && s !== 'confirm' && s !== 'no_dates' && s !== 'bad_dates' ? (s === 'saved' ? 'SAVED' : s === 'ready' ? 'READY' : s === 'failed' ? (it.unconfirmed ? 'NOT CONFIRMED' : 'NOT SAVED') : s === 'saving' ? 'SAVING' : s === 'reading' ? 'READING' : 'NOT ADDED') : 'NEEDS YOU'}</span>
              <span style={{ fontSize: 12, color: C.dim }}>{s === 'failed' ? it.error : s === 'ready' && !it.checked && it.closing !== null && it.closing !== undefined ? 'Read; check the totals when you reconcile.' : s === 'ready' || s === 'saved' || s === 'saving' || s === 'reading' ? '' : MULTI_WORDS[s]}</span>
              {s === 'saved' && it.statement_id && <button type="button" style={Object.assign({}, btn, { padding: '1px 8px', marginLeft: 6 })} onClick={function () { props.onOpen(it.statement_id); }}>Open</button>}
              {s === 'saved' && it.after && it.after.text && <div style={{ fontSize: 12, marginTop: 3, color: KIND_COLOR[it.after.kind] || C.dim }}>{it.after.text}</div>}
            </td>
          </tr>;
        })}
      </tbody></table>
    </div>}
    <div style={{ marginTop: 10, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <button type="button" style={Object.assign({}, btn, counts.ready && !running && !counts.reading ? on : { opacity: 0.5 })} disabled={!counts.ready || running || counts.reading > 0} onClick={saveAll}>Save all ready ({counts.ready})</button>
      {msg && <span style={{ color: /not saved|not confirmed|At most|bigger|could not/i.test(msg) ? '#fca5a5' : C.dim, fontSize: 13 }}>{msg}</span>}
    </div>
  </div>;
}

function ReaderNote(props) {
  var r = props.read; var f = props.found;
  return <div style={{ marginTop: 10, borderLeft: '3px solid ' + (r && r.checked ? C.green : C.amber), paddingLeft: 10, fontSize: 13 }}>
    {r ? <div>
      Read from the PDF{f.bankName ? ' (' + f.bankName + ')' : ''}: {r.lastFour ? lastFourLabel(r.lastFour) + ' · ' : ''}{r.periodFrom || '?'} to {r.periodTo || '?'} · opening {money(r.opening)} · closing {money(r.closing)} · {r.lines.length} line{r.lines.length === 1 ? '' : 's'}
      {r.checked ? <span style={Object.assign(block(C.green), { marginLeft: 8 })}>ADDS UP</span> : <span style={Object.assign(block(C.amber), { marginLeft: 8 })}>CHECK BY HAND</span>}
    </div> : <div>The PDF was read, but no account in it matches {props.account ? lastFourLabel(props.account.last_four) : 'the account chosen'} by its last 4 digits. Type the dates and the closing balance yourself.</div>}
    {props.mismatch && <div style={{ color: '#fcd34d' }}>This PDF&apos;s account ends in {r.lastFour}, the account chosen ends in {props.account.last_four}. Check you picked the right one.</div>}
    {(f.warnings || []).map(function (w, i) { return <div key={i} style={{ color: C.dim }}>{w}</div>; })}
  </div>;
}

function StatementPanel(props) {
  var [d, setD] = useState(null);
  var [err, setErr] = useState('');
  var [msg, setMsg] = useState('');
  var [add, setAdd] = useState({});        // id → true (ticked here, not saved yet)
  var [rem, setRem] = useState({});        // id → true (unticked here, not saved yet)
  var [opening, setOpening] = useState('');
  var [closing, setClosing] = useState('');
  var [showHistory, setShowHistory] = useState(false);
  var [working, setWorking] = useState(false);
  var [cmp, setCmp] = useState(null);        // v55.83-AHG — { c: the comparison, j: the Hub's side, at }
  var [cmpMsg, setCmpMsg] = useState('');
  var [cmpBusy, setCmpBusy] = useState(false);
  var comparedFor = useRef(null);
  var [neighbourReads, setNeighbourReads] = useState({}); // v55.83-AHH — the statements before / after, read here (their words stay in this browser)
  var [fixBusy, setFixBusy] = useState(false);
  var [fixMsg, setFixMsg] = useState('');
  var [fixOpen, setFixOpen] = useState(null); // v55.83-AHN — the statement to open when Reconcile was refused because of it
  var [msgBad, setMsgBad] = useState(false);  // v55.83-AHN — a refusal shows in red, never grey

  function load() {
    setErr('');
    return api({ action: 'detail', statement_id: props.id }).then(function (j) {
      if (j && j.ok) { setD(j); setAdd({}); setRem({}); setOpening(''); setClosing(''); } else { setErr((j && j.error) || 'Could not load.'); }
    });
  }
  useEffect(function () { load(); setCmp(null); setCmpMsg(''); setFixMsg(''); setNeighbourReads({}); }, [props.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // v55.83-AHG — the comparison runs by itself once for each statement opened (when this person may open the PDF and one is saved)
  useEffect(function () {
    if (!d || !d.statement || d.statement.id !== props.id || comparedFor.current === props.id) { return; }
    comparedFor.current = props.id;
    if (d.can_open_pdf && d.files && d.files.length) { runCompare(false); }
  }, [d, props.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function act(body, after) {
    setWorking(true); setMsg('');
    return api(Object.assign({ statement_id: props.id, revision: d.statement.revision }, body)).then(function (j) {
      setWorking(false);
      if (j && j.ok) { setMsgBad(false); if (after) { setMsg(after); } props.onChanged(); return load(); }
      setMsgBad(true); setMsg((j && j.error) || 'Not done.');
      if (j && j.code === 'revision') { load(); }
      return null;
    });
  }
  if (err) { return <div style={panel}><span style={{ color: '#fca5a5' }}>{err}</span> <button type="button" style={btn} onClick={props.onClose}>Close</button></div>; }
  if (!d) { return <div style={Object.assign({}, panel, { color: C.dim })}>Opening the statement…</div>; }

  var st = d.statement; var rights = d.rights; var card = d.account.kind === 'card';
  var locked = st.status !== 'open';
  var canTick = rights.reconcile && !locked && !d.too_many_lines;
  var pendingCount = Object.keys(add).length + Object.keys(rem).length;
  // the live figure while ticking (the server's own sum when nothing changed here, or when payroll lines are hidden from this person)
  var live = d.sum;
  if (pendingCount && !d.payroll_hidden_count) {
    var cl = [];
    d.lines.forEach(function (l) { var was = !!l.cleared; var now = (was && !rem[l.id]) || (!was && add[l.id]); if (now) { cl.push({ amount: was ? l.cleared_amount : l.amount }); } });
    d.missing_lines.forEach(function (m) { if (!rem[m.id]) { cl.push({ amount: m.amount }); } });
    live = reconcileSum(card ? 'card' : 'bank', d.sum.opening, d.sum.closing, cl);
  }
  function toggle(l) {
    if (!canTick) { return; }
    var a = Object.assign({}, add); var r = Object.assign({}, rem);
    if (l.cleared) { if (r[l.id]) { delete r[l.id]; } else { r[l.id] = true; } } else { if (a[l.id]) { delete a[l.id]; } else { a[l.id] = true; } }
    setAdd(a); setRem(r);
  }
  function tickable(l) { return !l.pending && !l.duplicate && !l.later_statement_to && l.amount !== null; }
  function autoTick() {
    var cached = props.readCache.current[props.id];
    var go = function (read) {
      if (!read || !read.lines || !read.lines.length) { setMsg('No lines could be read from the PDF. Tick the lines by hand.'); return; }
      var free = d.lines.filter(function (l) { return !l.cleared && !add[l.id] && tickable(l); }).map(function (l) { return { id: l.id, date: l.date, amount: l.amount }; });
      var taken = d.lines.filter(function (l) { return l.cleared && !rem[l.id]; }).map(function (l) { return { date: l.date, amount: l.cleared_amount }; });
      // lines already ticked use up their PDF line first
      var readLeft = read.lines.slice(); autoMatch(readLeft, taken.map(function (t, i) { return { id: 't' + i, date: t.date, amount: t.amount }; })).map(function (m) { return m.read; }).sort(function (x, y) { return y - x; }).forEach(function (i) { readLeft.splice(i, 1); });
      var pairs = autoMatch(readLeft, free);
      var a = Object.assign({}, add); pairs.forEach(function (p) { a[p.id] = true; });
      setAdd(a);
      setMsg(pairs.length + ' line' + (pairs.length === 1 ? '' : 's') + ' ticked from the PDF (same amount, date within 3 days). ' + (readLeft.length - pairs.length) + ' PDF line' + (readLeft.length - pairs.length === 1 ? '' : 's') + ' found no Hub line. Check, then Save ticks.');
    };
    if (cached) { go(cached); return; }
    if (!d.files.length) { setMsg('No PDF on this statement yet.'); return; }
    setMsg('Reading the PDF…');
    fetchPdf(d.files[d.files.length - 1].id).then(function (buf) { return readPages(buf); }).then(function (pages) {
      var r = readStatement(pages); var seg = accountForLastFour(r, d.account.last_four) || (r.accounts.length === 1 ? r.accounts[0] : null);
      if (seg) { props.readCache.current[props.id] = seg; }
      go(seg);
    }).catch(function (e) { setMsg((e && e.message) || 'The PDF could not be read. Tick the lines by hand.'); });
  }
  function saveTicks() {
    var a = Object.keys(add); var r = Object.keys(rem);
    if (!a.length && !r.length) { return; }
    act({ action: 'tick', add: a, remove: r, source: props.readCache.current[props.id] ? 'auto' : 'manual' }, 'Ticks saved.');
  }
  function reconcileAutomatically() {
    if (working || pendingCount) { return; }
    setWorking(true); setMsg('Reading and matching the saved PDF...');
    var files = d.files.slice().sort(function (a, b) { return String(b.uploaded_at).localeCompare(String(a.uploaded_at)); });
    if (!files.length) { setWorking(false); setMsg('Recheck: add a statement PDF first.'); return; }
    fetchPdf(files[0].id).then(readPages).then(function (pages) {
      var read = readStatement(pages);
      var seg = accountForLastFour(read, d.account.last_four);
      return afterUploadSteps({ ok: true, statement_id: props.id, status: st.status, revision: st.revision, archive: d.archive }, seg, rights);
    }).then(function (result) { setMsg(result.text); props.onChanged(); return load(); })
      .catch(function (e) { setMsg('Recheck: ' + ((e && e.message) || 'The saved PDF could not be read.')); })
      .finally(function () { setWorking(false); });
  }
  function openPdf(fileId) {
    var w = window.open('', '_blank');
    if (w) { w.document.write('<p style="font-family:Arial">Opening the statement…</p>'); }
    setMsg('Opening the PDF…');
    fetchPdf(fileId).then(function (buf) {
      var url = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
      if (w) { w.location.href = url; } else { window.location.assign(url); }
      setMsg(''); setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
    }).catch(function (e) { if (w) { w.close(); } setMsg((e && e.message) || 'The PDF could not be opened.'); });
  }
  function excel() {
    var parts = reportLines(d);
    import('xlsx').then(function (XLSX) {
      var wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reportSummaryRows(d)), 'Reconciliation');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reportLineRows(parts.cleared)), 'Cleared');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reportLineRows(parts.outstanding)), 'Outstanding');
      XLSX.writeFile(wb, (d.company_name + '-' + (d.account.last_four || 'acct') + '-reconciliation-' + st.period_to + '.xlsx').replace(/[^A-Za-z0-9._-]/g, '-'));
    }).catch(function () { setMsg('The Excel file could not be made.'); });
  }
  // v55.83-AHG — the statement compared with the Hub: the PDF read here (its words stay in this browser), the Hub's lines from the server
  function runCompare(fresh) {
    if (!d) { return; }
    var dd = d; var s0 = dd.statement;
    if (!dd.can_open_pdf) { setCmpMsg('The comparison reads the statement PDF, which shows payroll: it runs only for the people who may open the PDF.'); return; }
    if (!dd.files.length) { setCmpMsg('Add the statement PDF to compare it with the Hub.'); return; }
    setCmpBusy(true); setCmpMsg(fresh ? 'Reading the PDF and the Hub again…' : 'Comparing the statement with the Hub…');
    var cached = fresh ? null : props.readCache.current[props.id];
    var newest = dd.files.slice().sort(function (a, b) { return String(b.uploaded_at).localeCompare(String(a.uploaded_at)); })[0];
    var readP = cached ? Promise.resolve(cached) : fetchPdf(newest.id).then(readPages).then(function (pages) {
      var r = readStatement(pages); var seg = accountForLastFour(r, dd.account.last_four) || (r.accounts.length === 1 ? r.accounts[0] : null);
      if (seg) { props.readCache.current[props.id] = seg; }
      return seg;
    });
    Promise.all([readP, api({ action: 'compare_lines', statement_id: props.id })]).then(function (both) {
      var seg = both[0]; var j = both[1];
      if (!j || !j.ok) { setCmp(null); setCmpMsg('The comparison could not be made: ' + ((j && j.error) || 'no answer from the Hub') + '.'); return; }
      var c = compareStatement({ kind: dd.account.kind === 'card' ? 'card' : 'bank', period: { from: s0.period_from, to: s0.period_to },
        pdf: seg || { lines: [] }, hub: j.hub, cross: j.cross, cross_from: j.cross_from,
        saved: { opening: s0.opening_minor, closing: s0.closing_minor, prior_closing: dd.prior ? dd.prior.closing_minor : null, prior_to: dd.prior ? dd.prior.period_to : null,
          hub_opening: j.hub_opening, hub_opening_words: j.hub_opening_words } });
      setCmp({ c: c, j: j, at: new Date().toISOString() }); setCmpMsg('');
      if (c.groups.extra.length && (j.neighbours || []).length) { readNeighbours(j.neighbours, dd.account.last_four); }
    }).catch(function (e) { setCmp(null); setCmpMsg('The comparison could not be made: ' + ((e && e.message) || 'the PDF could not be read') + '.'); })
      .finally(function () { setCmpBusy(false); });
  }
  function compareExcel() {
    if (!cmp) { return; }
    var sheets = compareSheets(cmp.c, accountTitle(d) + ' · ' + d.statement.period_from + ' to ' + d.statement.period_to);
    import('xlsx').then(function (XLSX) {
      var wb = XLSX.utils.book_new();
      Object.keys(sheets).forEach(function (k) { XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets[k]), k); });
      XLSX.writeFile(wb, (d.company_name + '-' + (d.account.last_four || 'acct') + '-compared-with-hub-' + d.statement.period_to + '.xlsx').replace(/[^A-Za-z0-9._-]/g, '-'));
    }).catch(function () { setCmpMsg('The Excel file could not be made.'); });
  }
  // v55.83-AHH — the statements just before and after this one (only when a Hub line is not on this statement): read in this browser,
  // kept in the same cache as the uploads; a PDF that cannot be read is simply not used
  function readNeighbours(list, lastFour) {
    list.forEach(function (nb) {
      if (!nb || !nb.id || !nb.file_id) { return; }
      function keep(v) { setNeighbourReads(function (m) { var o = Object.assign({}, m); o[nb.id] = v; return o; }); }
      var cached = props.readCache.current[nb.id];
      if (cached) { keep(cached); return; }
      fetchPdf(nb.file_id).then(readPages).then(function (pages) {
        var r = readStatement(pages); var seg = accountForLastFour(r, lastFour) || (r.accounts.length === 1 ? r.accounts[0] : null);
        if (seg) { props.readCache.current[nb.id] = seg; }
        keep(seg || null);
      }).catch(function () { keep(null); });
    });
  }
  // v55.83-AHH — one fix through the server (which checks everything again), then the comparison runs again
  function fixRun(body, done) {
    setFixBusy(true); setFixMsg('');
    return api(Object.assign({ statement_id: props.id }, body)).then(function (j) {
      setFixBusy(false);
      if (j && j.ok) { setFixMsg(done); props.onChanged(); load(); runCompare(false); return j; }
      setFixMsg((j && j.error) || 'Not done.');
      if (j && j.lost) { runCompare(false); }
      return null;
    }, function () { setFixBusy(false); setFixMsg('The answer was lost. Press Check again to see whether the fix was saved.'); });
  }
  function lineSays(l) { return l ? l.date + ' · ' + lineKind(l.amount, card) + ' ' + centsText(Math.abs(l.amount)) + (l.text ? ' · ' + l.text : '') + (l.category ? ' · ' + l.category : '') : ''; }
  function askReason(words, start) {
    var r = window.prompt(words + ' (at least 10 characters; it is kept with the fix)', start || '');
    if (r === null) { return null; }
    if (r.trim().length < 10) { setFixMsg('Give a reason of at least 10 characters. Nothing was changed.'); return null; }
    return r.trim().substring(0, 500);
  }
  function doFix(s) {
    if (!s || fixBusy) { return; }
    if (s.action === 'open_prior') { if (props.onOpen && s.statement_id) { props.onOpen(s.statement_id); } return; }
    if (s.action === 'note') { noteReconcile(); return; }
    var head = 'Statement ' + st.period_from + ' to ' + st.period_to;
    if (s.action === 'exclude') {
      var why = s.reason || askReason('Why take this line out of the Hub?', head + ': ');
      if (!why) { return; }
      if (!window.confirm('Take this line out of the Hub’s record?\n\n' + lineSays(s.line) + '\n\n' + (s.effect ? s.effect + '\n\n' : '') + 'Wave itself is not changed. The fix is kept in this statement’s history and can be undone.')) { return; }
      fixRun({ action: 'fix_exclude', wave_transaction_id: s.wave_transaction_id, keep_transaction_id: s.keep_transaction_id || null, reason: why }, 'Done: the line was taken out of the Hub’s record. Compared again below.');
      return;
    }
    if (s.action === 'date') {
      var day = s.counts_on;
      if (!day) {
        day = window.prompt('The new Hub date for this line (YYYY-MM-DD), usually the date on the bank statement:\n\n' + lineSays(s.line), s.line ? s.line.date : '');
        if (day === null) { return; }
        day = day.trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { setFixMsg('Type the date as YYYY-MM-DD. Nothing was changed.'); return; }
      }
      var why2 = s.reason && s.counts_on ? s.reason : askReason('Why change the date to ' + day + '?', head + ': the bank has it on ' + day);
      if (!why2) { return; }
      if (!window.confirm('Change the Hub date of this line from ' + (s.line ? s.line.date : '?') + ' to ' + day + '?\n\n' + lineSays(s.line) + '\n\n' + (s.effect ? s.effect + '\n\n' : '') + 'Wave itself is not changed. The fix is kept in this statement’s history and can be undone.')) { return; }
      fixRun({ action: 'fix_date', wave_transaction_id: s.wave_transaction_id, counts_on: day, reason: why2 }, 'Done: the Hub date is now ' + day + '. Compared again below.');
    }
  }
  function undoFix(f) {
    if (!f || fixBusy) { return; }
    var why = askReason('Why undo this fix?', '');
    if (!why) { return; }
    fixRun({ action: 'fix_undo', fix_id: f.id, reason: why }, 'Done: the fix was undone. Compared again below.');
  }
  // v55.83-AHN — Max 13 Dec: "I click on the button and nothing happens". Reconcile is refused while the month before is still open; for
  // KTC the months before 2026 are the 2025 archive months whose closing agrees to the cent (the page lists them). Reconcile now accepts
  // those first, oldest first (the database checks each again, as the "Accept the 2025 archive months" button does), then reconciles
  // this month. Every answer shows right where the button was pressed (and at the bottom), a refusal in red with the statement to open.
  function archiveFirst() {
    var s0 = d && d.statement; if (!s0) { return []; }
    return (props.acceptable || []).filter(function (s) { return s.company === d.company && s.account_key === s0.account_key && s.period_to < s0.period_from; });
  }
  function monthOf(day) { return MONTH_NAMES[Number(String(day).substring(5, 7)) - 1] + ' ' + String(day).substring(0, 4); }
  function monthsText(list) { return list.map(function (s) { return monthOf(s.period_to); }).join(', '); }
  function chainWords(list) {
    return list.length ? 'First it accepts ' + (list.length === 1 ? 'the earlier month ' : list.length + ' earlier months ') + monthsText(list) + ' from the 2025 archive (each statement closing equals the archive to the cent; the database checks each again, oldest first).\n\n' : '';
  }
  function say(text) { setFixMsg(text); setMsg(text); setMsgBad(!/^(Done|Working)/.test(text)); }
  function reconcileChain(body, okText) {
    var list = archiveFirst(); var i = 0;
    setWorking(true); setFixOpen(null);
    function acceptNext() {
      if (i >= list.length) { return finish(); }
      var s = list[i++];
      say('Working: accepting ' + monthOf(s.period_to) + ' from the 2025 archive (' + i + ' of ' + list.length + ')…');
      return api({ action: 'archive_accept', statement_id: s.id, revision: s.revision }).then(function (j) {
        if (j && j.ok) { return acceptNext(); }
        setWorking(false); setFixOpen(s.id); props.onChanged();
        say('Not done: ' + monthOf(s.period_to) + ' could not be accepted from the 2025 archive — ' + ((j && j.error) || 'no answer from the Hub') + (i > 1 ? ' (' + monthsText(list.slice(0, i - 1)) + ' were accepted).' : '.') + ' This month is not reconciled yet. Open ' + monthOf(s.period_to) + ' to see why.');
        return null;
      });
    }
    function finish() {
      if (list.length) { say('Working: reconciling this month…'); }
      return api({ action: 'detail', statement_id: props.id }).then(function (det) {
        var rev = det && det.ok && det.statement ? det.statement.revision : d.statement.revision;
        return api(Object.assign({ statement_id: props.id, revision: rev }, body));
      }).then(function (j) {
        setWorking(false);
        if (j && j.ok) { say('Done: ' + okText + (list.length ? ' ' + monthsText(list) + ' accepted from the 2025 archive first.' : '')); props.onChanged(); return load(); }
        say('Not done: ' + ((j && j.error) || 'no answer from the Hub') + (list.length ? ' (' + monthsText(list) + ' were accepted from the 2025 archive.)' : ''));
        if (j && (j.code === 'prior_open' || j.code === 'prior_recheck') && d.prior && d.prior.id) { setFixOpen(d.prior.id); }
        if (list.length) { props.onChanged(); }
        if (list.length || (j && j.code === 'revision')) { load(); }
        return null;
      });
    }
    return acceptNext();
  }
  function waveReconcile() {
    if (working || fixBusy) { return; }
    if (!window.confirm(chainWords(archiveFirst()) + 'Reconcile and lock this statement on KTC’s Wave record?\n\nThe database checks again that the Wave record’s opening and closing for this account equal the statement’s. It can be reopened later with a reason.')) { return; }
    reconcileChain({ action: 'reconcile_wave' }, 'Reconciled on KTC’s Wave record and locked.');
  }
  function noteReconcile() {
    if (working || fixBusy || !cmp) { return; }
    var c0 = cmp.c;
    var n = window.prompt('Reconcile with a note: the difference (' + centsText(c0.difference || 0) + ') stays, and your note says why. At least 20 characters. The month then shows in amber with your note.', '');
    if (n === null) { return; }
    if (n.trim().length < 20) { setFixMsg('Write a note of at least 20 characters. Nothing was changed.'); return; }
    if (!window.confirm(chainWords(archiveFirst()) + 'Reconcile and lock this statement with ' + centsText(c0.difference || 0) + ' left?\n\nNote: ' + n.trim())) { return; }
    reconcileChain({ action: 'reconcile_note', note: n.trim().substring(0, 1000), hub_closing: typeof c0.hub.closing === 'number' ? c0.hub.closing : null, source: cmp.j.source }, 'Reconciled with a note and locked.');
  }
  function printView() { var w = window.open('', '_blank'); if (!w) { setMsg('Allow pop-ups for the Hub to print.'); return; } w.document.open(); w.document.write(printHtml(d)); w.document.close(); }
  function reason(words) { var r = window.prompt(words); return r && r.trim().length >= 5 ? r.trim() : (r === null ? null : ''); }

  var groups = [
    ['On this statement’s dates', d.lines.filter(function (l) { return l.in_period && !l.pending && !l.duplicate; })],
    ['Before the period (still outstanding, or ticked here)', d.lines.filter(function (l) { return !l.in_period && l.date < st.period_from && !l.pending && !l.duplicate; })],
    ['After the period (up to 3 days)', d.lines.filter(function (l) { return !l.in_period && l.date > st.period_to && !l.pending && !l.duplicate; })],
    ['Pending at the bank (not counted)', d.lines.filter(function (l) { return l.pending; })],
    ['Marked duplicate (shown beside, never counted)', d.lines.filter(function (l) { return l.duplicate && !l.pending; })],
  ];
  var diag = cmp ? diagnose(cmp.c, { own_accounts: cmp.j.own_accounts || [], source: cmp.j.source, can_fix: !!cmp.j.can_fix, fix_range: cmp.j.fix_range || null,
    neighbours: (cmp.j.neighbours || []).map(function (nb) { var r = neighbourReads[nb.id]; return { position: nb.position, period_from: nb.period_from, period_to: nb.period_to, lines: r && r.lines ? r.lines : null }; }),
    prior: d.prior ? { id: d.prior.id, period_to: d.prior.period_to, status: d.prior.effective === 'reconciled' ? 'reconciled' : 'open' } : null }) : [];
  var diff = live.difference;
  var mayReconcile = rights.reconcile && !locked && pendingCount === 0 && diff === 0 && !d.chain_break && st.changed_lines === 0;
  return (
    <div style={panel}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 16 }}>{accountTitle(d)}</b>
        <span>{st.period_from} to {st.period_to}</span>
        <span style={block(st.status === 'void' ? C.grey : STATUS_COLOR[shownStatus(d).key] || C.grey)}>{statusText(d).toUpperCase()}</span>
        {st.reconciled_at && <span style={{ color: C.dim, fontSize: 12 }}>by {st.reconciled_by_name || '?'} · {String(st.reconciled_at).replace('T', ' ').substring(0, 16)} UTC{st.reconciled_basis === 'archive' ? ' · accepted from the 2025 archive' : st.reconciled_basis === 'wave' ? ' · on KTC’s Wave record' : st.reconciled_basis === 'note' ? ' · with a note' : ''}</span>}
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" style={btn} onClick={excel}>Excel</button>
          <button type="button" style={btn} onClick={printView}>Print</button>
          {d.can_reopen && <button type="button" style={btn} disabled={working} onClick={function () { var r = reason('Why reopen this statement? (at least 5 characters)'); if (r) { act({ action: 'reopen', reason: r }, 'Reopened.'); } else if (r === '') { setMsg('Give a reason (at least 5 characters).'); } }}>Reopen</button>}
          {rights.manage && st.status !== 'void' && <button type="button" style={btn} disabled={working} onClick={function () { var r = reason('Why void this statement? Its PDF and history are kept. (at least 5 characters)'); if (r) { act({ action: 'void', reason: r }, 'Voided.'); } else if (r === '') { setMsg('Give a reason (at least 5 characters).'); } }}>Void</button>}
          <button type="button" style={btn} onClick={props.onClose}>Close</button>
        </span>
      </div>
      <Notice notice={props.notice} />
      {st.status === 'reconciled' && st.reconciled_basis === 'note' && <div data-note-reconciled="1" style={{ background: C.amber, color: '#000', padding: '4px 8px', marginTop: 8, fontWeight: 700 }}>Reconciled with a note (a difference was left on purpose){st.reconciled_note ? ': ' + st.reconciled_note : ''}</div>}
      <ArchiveBanner d={d} working={working} onAccept={function () { act({ action: 'archive_accept' }, 'Accepted as reconciled from the 2025 archive.'); }} />
      {d.chain_break && <div style={{ background: C.red, color: '#fff', padding: '4px 8px', marginTop: 8, fontWeight: 700 }}>The opening balance ({money(st.opening_minor)}) does not match the previous statement&apos;s closing balance ({money(d.prior && d.prior.closing_minor)}). The chain is broken.</div>}
      {d.gap && <div style={{ color: '#fcd34d', marginTop: 6 }}>A statement seems to be missing between {d.prior.period_to} and {st.period_from}.</div>}
      {st.changed_lines > 0 && <div style={{ color: '#fcd34d', marginTop: 6 }}>{st.changed_lines} ticked line{st.changed_lines === 1 ? '' : 's'} changed in the bank feed after the reconcile (amount, date, deleted or marked duplicate). {d.can_reopen ? 'Reopen, untick and tick again.' : ''}</div>}
      {d.prior && d.prior.effective !== 'reconciled' && (d.prior_archive && d.prior_archive.reconciled === true
        ? <div style={{ color: C.dim, marginTop: 6 }}>The previous statement (ending {d.prior.period_to}) is kept as Reconciled (2025 archive){archiveNote(d.prior_archive.check) ? <span style={{ color: '#fcd34d' }}> — {archiveNote(d.prior_archive.check)}</span> : null}. {archiveFirst().length ? <span data-chain-note="1"> Reconcile does that for you: it first accepts {monthsText(archiveFirst())} from the archive (checked again by the database), then reconciles this month.</span> : ' To reconcile this one on top of it, that month is accepted from the archive first (open it: “Accept from the 2025 archive”).'}</div>
        : <div style={{ color: '#fcd34d', marginTop: 6 }}>The previous statement (ending {d.prior.period_to}) is not reconciled yet: it must be reconciled first.</div>)}
      {st.void_reason && <div style={{ color: C.dim, marginTop: 6 }}>Voided: {st.void_reason}</div>}
      <CompareView cmp={cmp} busy={cmpBusy} msg={cmpMsg} card={card} open={st.status === 'open'} canReconcile={!!rights.reconcile} canPdf={d.can_open_pdf} hasPdf={d.files.length > 0} onAgain={function () { runCompare(true); }} onExcel={compareExcel}
        diag={diag} fixBusy={fixBusy || working} fixMsg={fixMsg} onFix={doFix} onUndo={undoFix} onReconcileWave={waveReconcile} onNote={noteReconcile} fixOpen={fixOpen} onOpenStatement={props.onOpen} />

      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginTop: 12 }}>
        <table style={{ borderCollapse: 'collapse', minWidth: 'min(420px, 100%)', maxWidth: '100%' }}><tbody>
          <tr><td style={cell}>{card ? 'Previous balance (opening)' : 'Opening balance'}</td><td style={num}>{money(live.opening)}</td>
            <td style={Object.assign({}, cell, { color: C.dim, fontSize: 12 })}>{st.opening_source === 'archive' ? 'the 2025 archive’s opening for this month' : d.first_statement ? (st.opening_minor === null ? 'first statement: type it once' : 'typed by ' + (st.opening_by_name || '?') + (st.opening_approved_by_name ? ', approved by ' + st.opening_approved_by_name : ', waiting for a second person')) : 'the previous statement’s closing (ending ' + d.prior.period_to + ')'}</td></tr>
          <tr><td style={cell}>{card ? '+ cleared charges' : '+ cleared money in'}</td><td style={num}>{money(card ? live.cleared_out : live.cleared_in)}</td><td style={cell}></td></tr>
          <tr><td style={cell}>{card ? '− cleared payments and credits' : '− cleared money out'}</td><td style={num}>{money(card ? live.cleared_in : live.cleared_out)}</td><td style={cell}></td></tr>
          <tr><td style={Object.assign({}, cell, { fontWeight: 700 })}>= cleared balance</td><td style={Object.assign({}, num, { fontWeight: 700 })}>{money(live.book)}</td><td style={cell}></td></tr>
          <tr><td style={cell}>{card ? 'Statement new balance' : 'Statement closing balance'}</td><td style={num}>{money(live.closing)}</td><td style={Object.assign({}, cell, { color: C.dim, fontSize: 12 })}>{st.closing_source ? (st.closing_source === 'read' ? 'read from the PDF' : 'typed') + (st.closing_by_name ? ' by ' + st.closing_by_name : '') : ''}</td></tr>
          <tr><td style={Object.assign({}, cell, { fontWeight: 800 })}>Difference</td><td style={Object.assign({}, num, { fontWeight: 800 })}><span style={block(diff === 0 ? C.green : diff === null ? C.grey : C.red)}>{money(diff)}</span></td><td style={Object.assign({}, cell, { color: C.dim, fontSize: 12 })}>{pendingCount ? pendingCount + ' tick change' + (pendingCount === 1 ? '' : 's') + ' not saved yet' : ''}</td></tr>
        </tbody></table>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 'min(280px, 100%)', maxWidth: '100%' }}>
          {rights.reconcile && !locked && d.first_statement && <span>
            <input style={Object.assign({}, ctl, { width: 130, textAlign: 'right' })} placeholder="opening" value={opening} onChange={function (e) { setOpening(e.target.value); }} />
            <button type="button" style={btn} disabled={working || parseCents(opening) === null} onClick={function () { act({ action: 'set_opening', minor: parseCents(opening) }, 'Opening saved. A second person must approve it.'); }}>Type the opening</button>
          </span>}
          {rights.approve && !locked && d.first_statement && st.opening_minor !== null && !st.opening_approved_by_name && (!st.opening_typed_by_me || (d.rights.manage)) &&
            <button type="button" style={btn} disabled={working} onClick={function () { act({ action: 'approve_opening' }, 'Opening approved.'); }}>Approve the opening {money(st.opening_minor)}</button>}
          {rights.reconcile && !locked && <span>
            <input style={Object.assign({}, ctl, { width: 130, textAlign: 'right' })} placeholder={card ? 'new balance' : 'closing'} value={closing} onChange={function (e) { setClosing(e.target.value); }} />
            <button type="button" style={btn} disabled={working || parseCents(closing) === null} onClick={function () { act({ action: 'set_closing', minor: parseCents(closing), source: 'typed' }, 'Closing saved.'); }}>{st.closing_minor === null ? 'Type the closing' : 'Change the closing'}</button>
          </span>}
          {canTick && <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" style={btn} disabled={working} onClick={autoTick}>Auto-tick from the PDF</button>
            {d.can_open_pdf && <button type="button" style={btn} disabled={working || pendingCount > 0 || !d.files.length} onClick={reconcileAutomatically}>Reconcile automatically</button>}
            <button type="button" style={Object.assign({}, btn, pendingCount ? on : {})} disabled={working || !pendingCount} onClick={saveTicks}>Save ticks{pendingCount ? ' (' + pendingCount + ')' : ''}</button>
            {pendingCount > 0 && <button type="button" style={btn} onClick={function () { setAdd({}); setRem({}); }}>Undo</button>}
          </span>}
          {rights.reconcile && !locked && <button type="button" style={Object.assign({}, btn, mayReconcile ? { background: C.green, color: '#fff', fontWeight: 700 } : { opacity: 0.5 })} disabled={!mayReconcile || working}
            onClick={function () { if (archiveFirst().length) { if (window.confirm(chainWords(archiveFirst()) + 'Then reconcile and lock this statement?')) { reconcileChain({ action: 'reconcile' }, 'Reconciled and locked.'); } } else { act({ action: 'reconcile' }, 'Reconciled and locked.'); } }}>Reconcile</button>}
          {msg && <span data-panel-msg="1" style={{ color: msgBad ? '#fca5a5' : /^Done/.test(msg) ? '#86efac' : C.dim, fontSize: 13, fontWeight: msgBad ? 700 : 400 }}>{msg}</span>}
        </div>
      </div>

      <div style={{ marginTop: 10, fontSize: 13 }}>
        <b>Statement PDF{d.files.length === 1 ? '' : 's'}:</b>{' '}
        {d.files.length ? d.files.map(function (f, i) {
          return <span key={f.id} style={{ marginRight: 12 }}>
            {d.can_open_pdf ? <button type="button" style={Object.assign({}, btn, { padding: '2px 8px' })} onClick={function () { openPdf(f.id); }}>Open PDF {d.files.length > 1 ? i + 1 : ''}</button> : <span style={{ color: C.dim }}>PDF {i + 1}</span>}
            <span style={{ color: C.dim, fontSize: 12 }}> {(f.bytes / 1048576).toFixed(2)} MB · {f.uploaded_by_name || '?'} · {String(f.uploaded_at || '').substring(0, 10)}</span>
          </span>;
        }) : <span style={{ color: C.dim }}>none</span>}
        {rights.upload && st.status !== 'void' && <button type="button" style={Object.assign({}, btn, { padding: '2px 8px' })} onClick={function () { props.onAddFile(d); }}>+ Add a PDF</button>}
        {!d.can_open_pdf && <div style={{ color: C.dim, fontSize: 12, marginTop: 4 }}>The PDF shows payroll, so it opens only for the super admin, the accountants switched on for this company&apos;s statements and people with Tax pack payroll.</div>}
      </div>
      {d.payroll_hidden_count > 0 && <div style={{ color: C.dim, fontSize: 12, marginTop: 6 }}>{d.payroll_hidden_count} payroll line{d.payroll_hidden_count === 1 ? ' is' : 's are'} shown as &quot;Payroll (hidden)&quot;. Their amounts are counted in every total.</div>}
      {d.too_many_lines && <div style={{ color: '#fcd34d', marginTop: 6 }}>This account has more than 6,000 bank lines in the period. The list is not shown.</div>}

      {d.missing_lines.length > 0 && <LineGroup title="Ticked, but no longer in the bank feed" lines={d.missing_lines.map(function (m) { return { id: m.id, date: m.date, amount: m.amount, cleared: 'manual', cleared_amount: m.amount, text: 'Deleted from the bank feed', missing: true }; })}
        add={add} rem={rem} toggle={canTick ? toggle : null} tickable={function () { return true; }} card={card} />}
      {groups.map(function (g) { return g[1].length ? <LineGroup key={g[0]} title={g[0]} lines={g[1]} add={add} rem={rem} toggle={canTick ? toggle : null} tickable={tickable} card={card} /> : null; })}

      <div style={{ marginTop: 12 }}>
        <button type="button" style={Object.assign({}, btn, { padding: '2px 8px' })} onClick={function () { setShowHistory(!showHistory); }}>{showHistory ? 'Hide' : 'Show'} history ({d.events.length})</button>
        {showHistory && <table style={{ borderCollapse: 'collapse', marginTop: 6, width: '100%' }}><tbody>
          {d.events.map(function (e) { return <tr key={e.id}><td style={Object.assign({}, cell, { whiteSpace: 'nowrap', color: C.dim })}>{String(e.at || '').replace('T', ' ').substring(0, 16)}</td><td style={cell}>{e.actor_name || '?'}</td><td style={cell}>{eventText(e)}</td></tr>; })}
        </tbody></table>}
      </div>
    </div>
  );
}

// v55.83-AHG — the statement compared with the Hub (Max 13 Dec 2026: "compare the hub with the statement and show possible concerns and
// differences to look at and to show what is right"). Read only: nothing is ticked, saved or changed by looking. The PDF's line words
// stay in this browser. On a phone every line is a stacked card (statement above, Hub below); on a wide screen side by side.
var TYPE_COLOR = { match: '#86efac', missing: '#fca5a5', extra: '#fca5a5', date_off: '#fcd34d', outside: '#fcd34d', split: '#a3a3a3', split_pdf: '#a3a3a3', amount_off: '#fca5a5' };
var LEVEL_STYLE = { gap: { bg: C.red, text: 'DIFFERENCE' }, check: { bg: C.amber, text: 'CHECK' }, info: { bg: C.grey, text: 'INFO' } };
function CompareView(props) {
  var [showMatch, setShowMatch] = useState(false);
  var cm = props.cmp; var c = cm && cm.c; var j = cm && cm.j; var card = props.card;
  var again = props.canPdf && props.hasPdf ? <button type="button" style={btn} disabled={props.busy} onClick={props.onAgain}>{props.busy ? 'Checking…' : 'Check again'}</button> : null;
  var top = <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
    <b style={{ fontSize: 14 }}>Statement compared with the Hub</b>{again}
    {c ? <button type="button" style={btn} onClick={props.onExcel}>Excel (comparison)</button> : null}
    {cm && cm.at ? <span style={{ color: C.dim, fontSize: 12 }}>checked {String(cm.at).replace('T', ' ').substring(0, 16)} UTC</span> : null}
  </div>;
  if (!c) {
    return <div data-compare="1" style={{ border: '1px solid ' + C.line, padding: 10, marginTop: 10 }}>{top}
      <div style={{ color: C.dim, fontSize: 13, marginTop: 4 }}>{props.msg || (!props.canPdf ? 'The comparison reads the statement PDF, which shows payroll: it runs only for the people who may open the PDF.' : !props.hasPdf ? 'Add the statement PDF to compare it with the Hub.' : 'Comparing the statement with the Hub…')}</div>
    </div>;
  }
  var color = c.status === 'agrees' ? C.green : c.status === 'unreadable' ? C.grey : C.red;
  var src = j.source === 'wave' ? 'KTC’s Wave record kept in the Hub' + (j.wave_accounts.length ? ' (' + j.wave_accounts.join(' / ') + ')' : '')
    : j.source === 'wave+feed' ? 'KTC’s Wave record kept in the Hub up to ' + j.wave_last_day + ', then the Hub bank feed' : 'the Hub bank feed';
  var srcNote = j.company === 'ktc' && j.source === 'feed' && j.wave_last_day && c.period.from <= j.wave_last_day
    ? (j.wave_why === 'ambiguous' ? ' KTC’s Wave record has more than one account that could be this one, so the bank feed is used.' : ' No KTC Wave account ends in these digits, so the bank feed is used.') : '';
  var crossNote = j.source !== 'feed' ? (j.cross_from ? ' The bank feed of this account starts ' + j.cross_from + '; from then each line also says whether it is in the bank feed.' : ' This account has no bank feed lines.') : '';
  function rowMoney(v) { return v === null || v === undefined ? '—' : centsText(v); }
  function diffCell(a, b) {
    if (a === null || a === undefined || b === null || b === undefined) { return <td style={num}>—</td>; }
    var dlt = a - b;
    return <td style={num}><span style={dlt === 0 ? { color: '#86efac' } : block(C.red)}>{centsText(dlt)}</span></td>;
  }
  var sumRows = [
    ['Opening', c.statement.opening, c.hub.opening],
    [card ? 'Payments and credits' : 'Money in', c.statement.money_in, c.hub.money_in],
    [card ? 'Charges' : 'Money out', c.statement.money_out, c.hub.money_out],
    ['Net change', c.statement.net, c.hub.net],
    ['Closing', c.statement.closing, c.hub.closing]
  ];
  var order = ['missing', 'extra', 'close', 'match'];
  return <div data-compare="1" style={{ border: '1px solid ' + C.line, padding: 10, marginTop: 10 }}>
    {top}
    <div style={{ background: color, color: '#fff', fontWeight: 700, padding: '5px 8px', marginTop: 8 }}>{compareHeadline(c)}</div>
    {c.status === 'agrees' && props.open && props.canReconcile && j.source === 'feed' ? <div style={{ color: '#86efac', fontSize: 13, marginTop: 4 }}>Everything matches. To lock the month, press “Reconcile automatically” below: it ticks the matching bank lines and reconciles.</div> : null}
    {props.fixMsg ? <div data-fix-msg="1" style={{ fontSize: 13, marginTop: 6, fontWeight: 700, color: /^Done/.test(props.fixMsg) ? '#86efac' : /^Working/.test(props.fixMsg) ? C.dim : '#fca5a5' }}>{props.fixMsg}{props.fixOpen && props.onOpenStatement && !/^(Done|Working)/.test(props.fixMsg) ? <button type="button" data-open-blocker="1" style={Object.assign({}, btn, { marginLeft: 8 })} onClick={function () { props.onOpenStatement(props.fixOpen); }}>Open that statement</button> : null}</div> : null}
    {c.status === 'agrees' && props.open && j.source !== 'feed' && j.can_reconcile_wave ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, marginTop: 6 }}>
      <span style={{ color: '#86efac' }}>Everything matches KTC’s Wave record for this month.</span>
      <button type="button" style={GREEN_BTN} disabled={props.fixBusy} onClick={props.onReconcileWave}>Reconcile (Wave record)</button>
      <span style={{ color: C.dim }}>locks the month; the database checks the Wave opening and closing again</span></div> : null}
    {c.status === 'agrees' && props.open && j.source !== 'feed' && !j.can_reconcile_wave ? <div style={{ color: '#86efac', fontSize: 13, marginTop: 4 }}>Everything matches KTC’s Wave record for this month.{j.fix_sql === false ? ' Locking it on the Wave record needs one database step that is not installed yet.' : !props.canReconcile ? ' Reconciling is for the people switched on to reconcile.' : ''}</div> : null}
    {c.status === 'differs' && props.open && j.can_note ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, marginTop: 6 }}>
      <span>Fix the items below one by one (each says why and what to do). If a difference is understood and should stay:</span>
      <button type="button" style={AMBER_BTN} disabled={props.fixBusy} onClick={props.onNote}>Reconcile with a note</button></div> : null}
    {j.company === 'ktc' && j.source !== 'feed' && j.fix_sql === false ? <div style={{ color: C.dim, fontSize: 12, marginTop: 4 }}>The fix buttons need one database step that is not installed yet; the reasons and suggestions below still show.</div> : null}
    <div style={{ color: C.dim, fontSize: 12, marginTop: 4 }}>Hub side: {src} for {c.period.from} to {c.period.to} (lines up to 10 days either side are used to find dates that differ).{srcNote}{crossNote}{j.hub.length ? '' : ' The Hub has no lines for this account on these days.'}</div>
    <div style={{ overflowX: 'auto', marginTop: 8 }}>
      <table style={{ borderCollapse: 'collapse', minWidth: 'min(520px, 100%)' }}><thead><tr>
        <th style={head}></th><th style={Object.assign({}, head, { textAlign: 'right' })}>Statement</th><th style={Object.assign({}, head, { textAlign: 'right' })}>Hub</th><th style={Object.assign({}, head, { textAlign: 'right' })}>Difference</th>
      </tr></thead><tbody>
        {sumRows.map(function (r) { return <tr key={r[0]}><td style={cell}>{r[0]}</td><td style={num}>{rowMoney(r[1])}</td><td style={num}>{rowMoney(r[2])}</td>{diffCell(r[1], r[2])}</tr>; })}
      </tbody></table>
      {c.hub.opening === null || c.hub.opening === undefined ? <div style={{ color: C.dim, fontSize: 12 }}>The Hub has no balance of its own for this account here, so its closing is the statement’s opening plus the Hub’s lines.</div> : null}
    </div>
    {(props.diag || []).length > 0 && <div style={{ marginTop: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>To look at ({props.diag.length}) — biggest first, each with why and the suggested fix</div>
      {props.diag.map(function (x, i) { return <DiagItem key={i} x={x} canFix={!!j.can_fix} canNote={!!j.can_note} open={props.open} busy={props.fixBusy} onFix={props.onFix} />; })}
    </div>}
    {(j.fixes || []).length > 0 && <div data-fixes="1" style={{ marginTop: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>Fixes made from this statement ({j.fixes.length}) — kept for good; Wave itself is not changed</div>
      {j.fixes.map(function (f) {
        return <div key={f.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap', fontSize: 13, padding: '3px 0', borderBottom: '1px solid ' + C.line }}>
          <span style={{ color: C.dim, whiteSpace: 'nowrap' }}>{String(f.fixed_at || '').replace('T', ' ').substring(0, 16)} UTC · {f.fixed_by_name || '?'}</span>
          <span style={{ minWidth: 0, flex: '1 1 300px', textDecoration: f.undone ? 'line-through' : 'none' }}>{fixWords(f, props.card)}{f.reason ? <span style={{ color: C.dim }}>{' — ' + f.reason}</span> : null}</span>
          {f.undone ? <span style={{ color: C.dim }}>undone</span> : null}
          {f.can_undo && j.can_fix && props.open ? <button type="button" style={Object.assign({}, btn, { padding: '2px 8px' })} disabled={props.fixBusy} onClick={function () { props.onUndo(f); }}>Undo</button> : null}
        </div>;
      })}
    </div>}
    {order.map(function (g) {
      var rows = c.groups[g]; if (!rows.length) { return null; }
      var eff = rows.reduce(function (s, r) { return s + r.effect; }, 0);
      var open = g !== 'match' || showMatch;
      return <div key={g} style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontWeight: 700, fontSize: 13 }}>
          <span style={{ color: g === 'match' ? '#86efac' : g === 'close' ? '#fcd34d' : '#fca5a5' }}>{GROUP_TITLES[g]} ({rows.length})</span>
          {eff !== 0 ? <span style={{ color: C.dim, fontWeight: 400 }}>effect on the difference {centsText(eff)}</span> : null}
          {g === 'match' ? <button type="button" style={Object.assign({}, btn, { padding: '2px 8px' })} onClick={function () { setShowMatch(!showMatch); }}>{showMatch ? 'Hide' : 'Show'}</button> : null}
        </div>
        {open && rows.map(function (r, i) { return <CompareRow key={g + i} r={r} card={card} />; })}
      </div>;
    })}
  </div>;
}
// v55.83-AHH — one item of "To look at": what differs, why, the suggested fix (a button when it can be done from here), and the other ways
var GREEN_BTN = Object.assign({}, btn, { background: C.green, color: '#fff', border: '1px solid ' + C.green, fontWeight: 700 });
var AMBER_BTN = Object.assign({}, btn, { background: C.amber, color: '#000', border: '1px solid ' + C.amber, fontWeight: 700 });
function DiagItem(props) {
  var x = props.x; var ls = LEVEL_STYLE[x.level] || LEVEL_STYLE.info; var s = x.suggest;
  var canDo = !!(s && (s.action === 'exclude' || s.action === 'date') && props.canFix && props.open);
  var alts = (x.alts || []).filter(function (a) { return a.action === 'note' ? (props.canNote && props.open) : (props.canFix && props.open); });
  return <div data-diag="1" style={{ fontSize: 13, padding: '5px 0', borderBottom: '1px solid ' + C.line }}>
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
      <span style={Object.assign({}, block(ls.bg), { flex: '0 0 auto', color: ls.bg === C.amber ? '#000' : '#fff' })}>{ls.text}</span><span style={{ minWidth: 0 }}>{x.what}</span>
    </div>
    {x.why ? <div style={{ marginTop: 3, paddingLeft: 10, borderLeft: '3px solid ' + C.line }}><b>Why: </b>{x.why}</div> : null}
    {s ? <div style={{ marginTop: 3, paddingLeft: 10, borderLeft: '3px solid ' + C.green }}><b style={{ color: '#86efac' }}>Suggested fix: </b>{s.label}{s.effect ? <span style={{ color: C.dim }}>{' — ' + s.effect}</span> : null}</div> : null}
    {(canDo || (s && s.action === 'open_prior') || alts.length > 0) && <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 5, paddingLeft: 10 }}>
      {canDo ? <button type="button" style={GREEN_BTN} disabled={props.busy} onClick={function () { props.onFix(s); }}>Do the suggested fix</button> : null}
      {s && s.action === 'open_prior' ? <button type="button" style={btn} onClick={function () { props.onFix(s); }}>Open the previous statement</button> : null}
      {alts.length ? <select style={Object.assign({}, ctl, { maxWidth: '100%', minWidth: 0 })} value="" disabled={props.busy} onChange={function (e) { var a = alts[Number(e.target.value)]; if (a) { props.onFix(a); } }}>
        <option value="">Fix it another way…</option>
        {alts.map(function (a, k) { return <option key={k} value={k}>{a.label}</option>; })}
      </select> : null}
    </div>}
  </div>;
}
function fixWords(f, card) {
  var acct = (f.lines || []).filter(function (l) { return l.type === 'Cash and Bank' || l.type === 'Credit Card'; })[0] || (f.lines || [])[0];
  var amt = acct ? ' ' + centsText(Math.abs((acct.debit_minor || 0) - (acct.credit_minor || 0))) : '';
  var what = (f.lines || [])[0] ? ' (' + (f.lines[0].description || 'Wave line') + amt + ')' : '';
  if (f.kind === 'date') { return 'Hub date changed ' + (f.from || '?') + ' → ' + (f.to || '?') + what; }
  if (f.kind === 'exclude') { return 'Taken out of the Hub’s record' + what; }
  if (f.kind === 'undo') { return 'Undo of the fix made earlier' + what; }
  return f.kind;
}
function CompareRow(props) {
  var r = props.r; var card = props.card;
  function side(list, label, isHub) {
    return <div style={{ flex: '1 1 260px', minWidth: 0 }}>
      <div style={{ color: C.dim, fontSize: 11, fontWeight: 700 }}>{label}{isHub && list[0] ? ' · ' + (SOURCE_WORDS[list[0].source] || list[0].source) : ''}</div>
      {list.length ? list.map(function (l, i) {
        return <div key={i} style={{ fontSize: 13 }}>
          <span style={{ whiteSpace: 'nowrap' }}>{l.date}</span>{' · '}
          <b style={{ whiteSpace: 'nowrap' }}>{lineKind(l.amount, card)} {centsText(Math.abs(l.amount))}</b>
          {l.text ? <span style={{ color: C.dim }}>{' · ' + l.text}</span> : null}
          {isHub && l.category ? <span style={{ color: C.dim }}>{' · ' + l.category}</span> : null}
          {isHub && l.ref && l.ref.wave_date && l.ref.wave_date !== l.date ? <span style={{ color: '#fcd34d' }}>{' · its date was changed in the Hub (Wave: ' + l.ref.wave_date + ')'}</span> : null}
        </div>;
      }) : <div style={{ color: C.dim, fontSize: 13 }}>—</div>}
    </div>;
  }
  return <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '6px 0', borderBottom: '1px solid ' + C.line }}>
    {side(r.pdf, 'STATEMENT', false)}
    {side(r.hub, 'HUB', true)}
    <div style={{ flex: '0 1 170px', fontSize: 12 }}>
      <div style={{ color: TYPE_COLOR[r.type] || C.dim, fontWeight: 700 }}>{TYPE_WORDS[r.type]}</div>
      {r.effect ? <div>effect {centsText(r.effect)}</div> : null}
      {r.cross ? <div style={{ color: r.cross === 'not in the bank feed' ? '#fcd34d' : C.dim }}>{r.cross}</div> : null}
    </div>
  </div>;
}

// v55.83-AHD — the 2025 KTC archive month this statement ends in (same account only; the server decides). The archive keeps the month
// reconciled; a PDF that does not agree gets a separate amber Recheck line with the difference; nothing is changed by looking.
function ArchiveBanner(props) {
  var d = props.d; var a = d && d.archive; if (!a) { return null; }
  var st = d.statement || {};
  if (a.unavailable) { return <div style={{ color: C.dim, marginTop: 8, fontSize: 13 }}>The 2025 KTC archive could not be read right now, so this statement was not compared with it.</div>; }
  if (a.reconciled !== true) {
    return <div style={{ color: '#fcd34d', marginTop: 8, fontSize: 13 }}>The 2025 KTC archive month {a.month} needs review{a.difference_minor ? ' (difference ' + money(a.difference_minor) + ')' : ''}. This statement is reconciled on its own lines.</div>;
  }
  var note = archiveNote(a.check);
  return <div data-archive-banner="1" style={{ borderLeft: '4px solid ' + C.green, background: '#0f1f14', padding: '6px 10px', marginTop: 8, fontSize: 13 }}>
    <div><b style={{ color: C.green }}>Reconciled in the 2025 KTC archive</b> ({Number(a.matched_count) || 0} lines matched, difference 0.00{a.closing_minor === null || a.closing_minor === undefined ? '' : '; archive closing ' + money(a.closing_minor)}). {st.reconciled_basis === 'archive' ? 'Accepted here from the archive: no need to reconcile it again.' : 'This PDF is kept as the bank’s evidence: no need to reconcile it again.'}</div>
    {note ? <div style={{ background: C.amber, color: '#000', padding: '3px 8px', marginTop: 5, fontWeight: 700 }}>{note}</div> : <div style={{ color: C.dim, marginTop: 3 }}>{archiveAgreeText(a.check)}</div>}
    {a.can_accept && <button type="button" style={Object.assign({}, btn, { marginTop: 6, background: C.green, color: '#fff', fontWeight: 700 })} disabled={props.working} onClick={props.onAccept}>Accept from the 2025 archive</button>}
  </div>;
}

function eventText(e) {
  var a = e.after || {}; var b = e.before || {};
  if (e.action === 'create') { return 'Statement made for ' + a.period_from + ' to ' + a.period_to; }
  if (e.action === 'file') { return 'PDF added (' + (a.bytes ? (a.bytes / 1048576).toFixed(2) + ' MB' : '') + ')'; }
  if (e.action === 'open_file') { return 'PDF opened'; }
  if (e.action === 'closing') { return 'Closing ' + money(b.closing_minor) + ' → ' + money(a.closing_minor) + (a.closing_source ? ' (' + a.closing_source + ')' : ''); }
  if (e.action === 'opening') { return 'Opening typed: ' + money(a.opening_minor); }
  if (e.action === 'approve_opening') { return 'Opening approved'; }
  if (e.action === 'tick') { return (a.added ? a.added + ' ticked' : '') + (a.added && a.removed ? ', ' : '') + (a.removed ? a.removed + ' unticked' : '') + (a.source === 'auto' ? ' (from the PDF)' : ''); }
  if (e.action === 'reconcile') { return 'Reconciled and locked'; }
  if (e.action === 'archive_accept') { return 'Accepted as reconciled from the 2025 archive' + (a.month ? ' (' + String(a.month).substring(0, 7) + ')' : '') + ': closing ' + money(a.closing_minor) + ' equals the archive closing to the cent; locked'; }
  if (e.action === 'reopen') { return 'Reopened' + (b.basis === 'archive' ? ' (it was accepted from the 2025 archive)' : b.basis === 'wave' ? ' (it was reconciled on KTC’s Wave record)' : b.basis === 'note' ? ' (it was reconciled with a note)' : '') + (a.reason ? ': ' + a.reason : ''); }
  if (e.action === 'line_fix') {
    if (a.kind === 'date') { return 'Fix: the Hub date of a Wave line changed' + (b.counts_on ? ' from ' + b.counts_on : '') + ' to ' + a.counts_on + (a.reason ? ': ' + a.reason : ''); }
    if (a.kind === 'exclude') { return 'Fix: a Wave line taken out of the Hub’s record' + (a.reason ? ': ' + a.reason : ''); }
    if (a.kind === 'undo') { return 'Fix undone' + (a.reason ? ': ' + a.reason : ''); }
    return 'Fix';
  }
  if (e.action === 'wave_reconcile') { return 'Reconciled on KTC’s Wave record and locked (closing ' + money(a.closing_minor) + ')'; }
  if (e.action === 'note_reconcile') { return 'Reconciled with a note and locked' + (a.difference_minor ? ' (difference ' + money(a.difference_minor) + ' left)' : '') + (a.note ? ': ' + a.note : ''); }
  if (e.action === 'void') { return 'Voided' + (a.reason ? ': ' + a.reason : ''); }
  return e.action;
}

function LineGroup(props) {
  var card = props.card;
  return <div style={{ marginTop: 12 }}>
    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>{props.title} ({props.lines.length})</div>
    <table style={{ borderCollapse: 'collapse', width: '100%' }}>
      <thead><tr>
        <th style={Object.assign({}, head, { width: 34 })}>✓</th><th style={Object.assign({}, head, { width: 96 })}>Date</th><th style={head}>Description</th>
        <th style={Object.assign({}, head, { textAlign: 'right', width: 120 })}>{card ? 'Payment / credit' : 'Money in'}</th><th style={Object.assign({}, head, { textAlign: 'right', width: 120 })}>{card ? 'Charge' : 'Money out'}</th><th style={Object.assign({}, head, { width: 210 })}>Note</th>
      </tr></thead>
      <tbody>
        {props.lines.map(function (l) {
          var was = !!l.cleared; var now = (was && !props.rem[l.id]) || (!was && !!props.add[l.id]);
          var can = props.toggle && (was || props.tickable(l));
          var amt = was ? l.cleared_amount : l.amount;
          var note = l.later_statement_to ? 'cleared on the statement ending ' + l.later_statement_to : l.changed ? 'changed in the bank feed since it was ticked' : l.pending ? 'pending' : l.duplicate ? 'duplicate' : (was ? (l.cleared === 'auto' ? 'ticked from the PDF' : 'ticked') : '');
          var changedHere = was !== now;
          return <tr key={l.id} onClick={can ? function () { props.toggle(l); } : undefined} style={{ cursor: can ? 'pointer' : 'default', background: changedHere ? '#1e293b' : 'transparent', opacity: l.duplicate || l.pending ? 0.6 : 1 }}>
            <td style={cell}>{l.pending || l.duplicate || l.later_statement_to ? '' : <span style={{ display: 'inline-block', width: 14, height: 14, border: '1px solid ' + C.text, background: now ? C.green : 'transparent' }} />}</td>
            <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{l.date}</td>
            <td style={Object.assign({}, cell, { color: l.payroll_hidden ? C.dim : C.text })}>{l.text}</td>
            <td style={num}>{l.payroll_hidden ? '—' : amt !== null && amt > 0 ? centsText(amt) : ''}</td>
            <td style={num}>{l.payroll_hidden ? '—' : amt !== null && amt < 0 ? centsText(-amt) : ''}</td>
            <td style={Object.assign({}, cell, { color: l.changed ? '#fcd34d' : C.dim, fontSize: 12 })}>{note}</td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}

// for the screen test (rendered with made-up data)
export { Grid, LineGroup, ReaderNote, Legend, ArchiveBanner, Notice, eventText };
