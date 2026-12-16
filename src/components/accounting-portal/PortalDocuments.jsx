'use client';
// Accounting portal — Documents: open and download only. Three sub-tabs: the bill and vendor-credit attachments dated in the period,
// the saved files of the company's archived books (tax forms, payroll reports, exports) and the files in vault folders shared with this
// person. Who may see which file is decided by the server (/api/accounting/accountant: documents, document_open), which checks each
// file again when it is opened and writes a history line; the scope flag only decides whether this section asks at all. No pop-ups.
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePortalListRefresh } from './portal-refresh';
import { portalCall, styles, Notice, Tabs, DataTable, DownloadButtons, runDownload, textMatch, docFor, PORTAL_SHORT } from '../AccountingPortalKit';

var TAB_KEYS = ['bills', 'archive', 'vault'];
var TAB_NAMES = { bills: 'Bill attachments', archive: 'Archived books’ files', vault: 'Shared vault folders' };

function sizeWords(n) {
  var b = Number(n);
  if (n === null || n === undefined || n === '' || !isFinite(b) || b < 0) { return ''; }
  if (b < 1024) { return b + ' B'; }
  if (b < 1048576) { return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB'; }
  return (b / 1048576).toFixed(1) + ' MB';
}
function typeWords(t) { var s = String(t || '').trim(); return s && s !== 'none' ? s.toUpperCase() : ''; }
function rowKeyOf(r) { return r.kind + ':' + r.id + ':' + (r.which || '') + ':' + (r.business || ''); }
// a link clicked from the page: the browser saves the file (the server's link already says "download")
function clickLink(url, name) {
  var a = document.createElement('a');
  a.href = url; a.download = name || 'file'; a.rel = 'noopener'; a.style.display = 'none';
  document.body.appendChild(a); a.click();
  setTimeout(function () { try { a.parentNode.removeChild(a); } catch (e) { /* already gone */ } }, 0);
}
// a file that came back inside the answer (base64): made into a file in the browser and saved; the object URL is released afterwards
function saveBase64(b64, name, type) {
  var bin = atob(String(b64 || ''));
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) { bytes[i] = bin.charCodeAt(i); }
  var url = URL.createObjectURL(new Blob([bytes], { type: type || 'application/octet-stream' }));
  clickLink(url, name);
  setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { /* fine */ } }, 10000);
}

export default function PortalDocuments(props) {
  var company = props.company; var from = props.from; var to = props.to;
  var S = styles(props.theme); var T = S.T;
  var flags = (props.scope && props.scope.companies && props.scope.companies[company]) || {};
  var canView = flags.documents === true;
  var short = PORTAL_SHORT[company] || String(company || '');

  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  var [loading, setLoading] = useState(false);
  var [tab, setTab] = useState('bills');
  var [finds, setFinds] = useState({ bills: '', archive: '', vault: '' });
  var [busy, setBusy] = useState(''); // rowKey + '|open' or '|download'
  var [rowErr, setRowErr] = useState(null); // { name, text }
  var [okMsg, setOkMsg] = useState('');
  var [link, setLink] = useState(null); // { url, name } — the 60-second link of the last file opened in a tab
  var [dlErr, setDlErr] = useState('');
  var reqRef = useRef(0);
  var keyRef = useRef('');
  var periodKey = company + '|' + from + '|' + to;
  var refresh = usePortalListRefresh({ action: 'documents', company, from, to }, canView,
    loading || busy, reqRef, portalCall, setRes, setErr);

  useEffect(function () {
    keyRef.current = periodKey;
    setRes(null); setErr(''); setBusy(''); setRowErr(null); setOkMsg(''); setLink(null); setDlErr('');
    reqRef.current = reqRef.current + 1;
    if (!canView) { setLoading(false); return; }
    var my = reqRef.current;
    setLoading(true);
    portalCall({ action: 'documents', company: company, from: from, to: to }).then(function (j) {
      if (my !== reqRef.current) { return; } // the company or the period changed meanwhile
      setLoading(false);
      if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'The documents could not be read.'); }
    });
  }, [periodKey, canView]); // eslint-disable-line react-hooks/exhaustive-deps

  var lists = useMemo(function () {
    var out = {};
    TAB_KEYS.forEach(function (k) {
      out[k] = ((res && res[k]) || []).map(function (r) { return Object.assign({}, r, { size_text: sizeWords(r.size), type_text: typeWords(r.type) }); });
    });
    return out;
  }, [res]);
  var find = finds[tab] || '';
  var shown = useMemo(function () {
    return (lists[tab] || []).filter(function (r) { return textMatch(r, find, ['name', 'label', 'book', 'type_text', 'date']); });
  }, [lists, tab, find]);

  function openDoc(row, download) {
    if (busy) { return; }
    var k = rowKeyOf(row); var myKey = keyRef.current;
    setBusy(k + (download ? '|download' : '|open')); setRowErr(null); setOkMsg(''); setLink(null);
    portalCall({ action: 'document_open', company: company, kind: row.kind, id: row.id, which: row.which, business: row.business, download: download === true }).then(function (j) {
      if (keyRef.current !== myKey) { return; }
      setBusy('');
      if (!j || !j.ok) { setRowErr({ name: row.name, text: (j && j.error) || 'The file could not be opened.' }); return; }
      var name = j.name || row.name || 'file';
      try {
        if (j.base64) { saveBase64(j.base64, name, j.content_type); setOkMsg('Downloading “' + name + '”.'); return; }
        if (!j.url) { setRowErr({ name: row.name, text: 'The answer had no file in it. Try again.' }); return; }
        if (download || j.download) {
          clickLink(j.url, name);
          setOkMsg(download ? 'Downloading “' + name + '”.' : 'This kind of file does not open in the browser, so it was downloaded: “' + name + '”.');
          return;
        }
        window.open(j.url, '_blank', 'noopener');
        setLink({ url: j.url, name: name });
      } catch (e) { setRowErr({ name: row.name, text: 'The browser could not open the file (' + ((e && e.message) || 'error') + ').' }); }
    });
  }

  function actionsCell(r) {
    var k = rowKeyOf(r);
    return <span style={{ display: 'inline-flex', gap: 6, whiteSpace: 'nowrap' }}>
      <button type="button" disabled={!!busy} onClick={function (e) { e.stopPropagation(); openDoc(r, false); }} style={Object.assign({}, S.btn, S.btnBlue, { padding: '3px 10px' }, busy && busy !== k + '|open' ? { opacity: 0.5 } : {})}
        title={r.kind === 'archive' ? 'Saved files of the archived books download to your computer' : 'Opens in a new tab'}>{busy === k + '|open' ? 'Opening…' : 'Open'}</button>
      <button type="button" disabled={!!busy} onClick={function (e) { e.stopPropagation(); openDoc(r, true); }} style={Object.assign({}, S.btn, { padding: '3px 10px' }, busy && busy !== k + '|download' ? { opacity: 0.5 } : {})}>{busy === k + '|download' ? 'Downloading…' : 'Download'}</button>
    </span>;
  }
  var sizeCol = { key: 'size', label: 'Size', exportKey: 'size_text', sortValue: function (r) { return Number(r.size) || 0; }, render: function (r) { return r.size_text; }, style: { textAlign: 'right', whiteSpace: 'nowrap' } };
  var typeCol = { key: 'type', label: 'Type', exportKey: 'type_text', render: function (r) { return r.type_text; } };
  var actCol = { key: 'actions', label: '', export: false, sortable: false, title: 'Open or download the file', render: actionsCell };
  var nameCol = { key: 'name', label: 'Name', style: { fontWeight: 600, wordBreak: 'break-word' } };
  var COLS = {
    bills: [nameCol, { key: 'label', label: 'About' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'amount', label: 'Bill amount', type: 'money' }, typeCol, actCol],
    archive: [nameCol, { key: 'label', label: 'About' }, { key: 'book', label: 'Book' }, { key: 'date', label: 'Date', type: 'date' }, sizeCol, typeCol, actCol],
    vault: [nameCol, { key: 'label', label: 'Folder' }, { key: 'date', label: 'Date', type: 'date' }, sizeCol, typeCol, actCol],
  };
  var ABOUT = {
    bills: 'Files attached to ' + short + '’s bills and vendor credits dated in the period.',
    archive: 'Saved files of ' + short + '’s archived books (Wave / QuickBooks): tax forms, payroll reports, exports. They are not tied to the period — every saved file shows. Open downloads the file.',
    vault: 'Files in the vault folders shared with you. They are not tied to the period.',
  };
  function emptyWords(k) {
    if ((lists[k] || []).length) { return 'No files match the search.'; }
    if (k === 'bills') { return company === 'ktc' ? 'No bill attachments in this period.' : 'Bill attachments are shown for KTC only.'; }
    if (k === 'archive') { return 'No saved files of ' + short + '’s archived books.'; }
    return 'No files in vault folders shared with you.';
  }
  function downloadIndex(kind) {
    setDlErr('');
    var heading = TAB_NAMES[tab] + (find ? ' — search “' + find + '”' : '');
    var notes = [ABOUT[tab]].concat((res && res.notes) || []);
    runDownload(kind, docFor(company, 'Documents — ' + TAB_NAMES[tab], (res && res.from) || from, to, [{ heading: heading, columns: COLS[tab], rows: shown }], notes), setDlErr);
  }

  if (!canView) {
    return <div style={S.wrap}><div style={{ color: T.dim, fontSize: 13, padding: '8px 0' }}>{'Not switched on for this company. Documents for ' + short + ' are not switched on for you; the super admin switches them on in Settings.'}</div></div>;
  }
  var head = <div style={{ marginBottom: 8 }}>
    <button type="button" style={S.btn} onClick={refresh.manual} disabled={refresh.disabled}>{refresh.refreshing ? 'Refreshing…' : 'Refresh'}</button>
    <div style={S.h3}>Documents</div>
    <div style={S.dim}>{'Open or download the files kept with ' + short + '’s books. Every file opened is written in the history.'}</div>
  </div>;
  if (!res) {
    return <div style={S.wrap}>{head}{err ? <Notice theme={T} kind="gap">{err}</Notice> : <div style={S.dim}>{loading ? 'Loading…' : ''}</div>}</div>;
  }
  var busyRow = busy ? busy.substring(0, busy.lastIndexOf('|')) : null;

  return <div style={S.wrap}>
    {head}
    {res.from && res.from !== from && <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{'Shown from ' + res.from + ' — the start of the history you may see.'}</div>}
    {(res.notes || []).length > 0 && <div style={{ marginBottom: 8 }}>{res.notes.map(function (n, i) { return <div key={i} style={S.dim}>{n}</div>; })}</div>}
    <Tabs theme={T} value={tab} onChange={function (k) { setTab(k); setRowErr(null); setDlErr(''); }}
      tabs={TAB_KEYS.map(function (k) { return [k, TAB_NAMES[k] + ' (' + (lists[k] || []).length + ')']; })} />
    <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{ABOUT[tab]}</div>
    <div style={S.bar}>
      <input value={find} onChange={function (e) { var v = e.target.value; setFinds(function (f) { var o = Object.assign({}, f); o[tab] = v; return o; }); }}
        placeholder={tab === 'vault' ? 'Search name, folder, type' : tab === 'archive' ? 'Search name, kind, book, type' : 'Search name, bill, vendor, type'} aria-label={'Search ' + TAB_NAMES[tab]} style={Object.assign({}, S.ctl, { minWidth: 260 })} />
      <span style={S.dim}>{shown.length + ' of ' + (lists[tab] || []).length + ' files'}</span>
      <span style={{ flex: '1 1 auto' }} />
      <DownloadButtons theme={T} disabled={!shown.length} onExcel={function () { downloadIndex('excel'); }} onPdf={function () { downloadIndex('pdf'); }} />
    </div>
    {dlErr && <Notice theme={T} kind="gap">{dlErr}</Notice>}
    {rowErr && <Notice theme={T} kind="gap">{'“' + rowErr.name + '”: ' + rowErr.text}</Notice>}
    {okMsg && <Notice theme={T} kind="ok">{okMsg}</Notice>}
    {link && <Notice theme={T}>
      {'Opened “' + link.name + '” in a new tab. If no tab opened, use this link (it works for 60 seconds): '}
      <a href={link.url} target="_blank" rel="noopener noreferrer" style={{ color: T.text, fontWeight: 700, textDecoration: 'underline' }}>{'Open ' + link.name}</a>
    </Notice>}
    <DataTable key={tab} theme={T} columns={COLS[tab]} rows={shown} rowKey={rowKeyOf} selectedKey={busyRow} empty={emptyWords(tab)} />
  </div>;
}
