'use client';
// Document Vault (Max, 6 Dec 2026: "create a vault to hold special documentation ... one could be for employee documents, one could be
// for tax documents ... separate files within the vault, and I can give specific people access to those different files in the vault").
// The screen only DRAWS what the server sends; every decision (who sees what, who may upload) is made by /api/vault from the verified
// sign-in. The super admin creates vaults and folders, uploads, gives / takes access per vault or folder, removes (archives) and
// brings back, and reads the history. Creators share their own vaults and see other documents only by grant.
// Files go straight to the private bucket through a one-time signed upload place; opening / downloading uses a 60-second signed link.
// Screen rules: white panels with dark text, inputs carry nt-light, no browser pop-ups (confirmations are inline).
import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { hubFetch } from '../lib/hub-fetch';
import { MAX_FILE_BYTES, sizeLabel, actionWords } from '../lib/vault-access';

var INK = '#0f172a', SUB = '#334155', MUTED = '#64748b', LINE = '#cbd5e1';
var inp = 'nt-light rounded-lg px-2 py-1.5 text-[13px]';
var inpS = { background: '#ffffff', color: INK, border: '1px solid #94a3b8' };
var panel = { background: '#ffffff', border: '1px solid ' + LINE };
function Btn(p) {
  var st = p.light ? { background: '#ffffff', color: INK, border: '1px solid #94a3b8' } : { background: p.color || '#1d4ed8', color: '#ffffff', border: '1px solid ' + (p.color || '#1d4ed8') };
  return <button type="button" onClick={p.onClick} disabled={!!p.disabled} title={p.title || undefined} className={'rounded-lg font-extrabold ' + (p.big ? 'px-4 py-2 text-[13px]' : 'px-3 py-1.5 text-[12px]')} style={Object.assign({ opacity: p.disabled ? 0.6 : 1 }, st)}>{p.children}</button>;
}
function when(t) { return String(t || '').substring(0, 16).replace('T', ' '); }

async function api(body) {
  var r = await hubFetch('/api/vault', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  var j = null; try { j = await r.json(); } catch (e) { j = null; }
  if (!r.ok || !j || j.ok !== true) { throw new Error((j && j.error) || ('The Vault answered ' + r.status + '.')); }
  return j;
}

export default function VaultTab(props) {
  var toast = props.toast || { success: function () {}, error: function () {} };
  var s1 = useState(null); var tree = s1[0]; var setTree = s1[1];
  var s2 = useState(false); var superAdmin = s2[0]; var setSuperAdmin = s2[1];
  var creation = useState(false); var canCreate = creation[0]; var setCanCreate = creation[1];
  var s3 = useState(null); var sel = s3[0]; var setSel = s3[1];
  var s4 = useState(null); var files = s4[0]; var setFiles = s4[1];
  var s5 = useState(false); var canUpload = s5[0]; var setCanUpload = s5[1];
  var s6 = useState(''); var err = s6[0]; var setErr = s6[1];
  var s7 = useState(false); var busy = s7[0]; var setBusy = s7[1];
  var s8 = useState(false); var showArchived = s8[0]; var setShowArchived = s8[1];
  var s9 = useState(null); var ask = s9[0]; var setAsk = s9[1]; // { kind: 'new_vault'|'new_folder'|'rename'|'remove_node'|'remove_file', ... }
  var s10 = useState(''); var typed = s10[0]; var setTyped = s10[1];
  var s11 = useState(null); var side = s11[0]; var setSide = s11[1]; // 'access' | 'history' | null
  var s12 = useState(null); var grants = s12[0]; var setGrants = s12[1];
  var s13 = useState(null); var people = s13[0]; var setPeople = s13[1];
  var s14 = useState({ user_id: '', can_upload: false }); var pick = s14[0]; var setPick = s14[1];
  var s15 = useState(null); var events = s15[0]; var setEvents = s15[1];
  var s16 = useState(''); var upNote = s16[0]; var setUpNote = s16[1];
  var s17 = useState({}); var openNodes = s17[0]; var setOpenNodes = s17[1];
  // Training videos (Max 30 Dec 2026): the Vault holds files up to 50 MB; a bigger video belongs in the Training library
  var s18 = useState(false); var bigVideo = s18[0]; var setBigVideo = s18[1];

  function loadTree(keepSel) {
    setErr('');
    return api({ action: 'tree', include_archived: showArchived }).then(function (j) {
      setTree(j.nodes || []); setSuperAdmin(j.super_admin === true);
      setCanCreate(j.can_create === true);
      var still = keepSel && (j.nodes || []).some(function (n) { return n.id === keepSel; });
      if (!still) { setSel(null); setFiles(null); setSide(null); }
      return j;
    }, function (e) { setErr(e.message); setTree([]); });
  }
  function loadFiles(id) {
    setFiles(null);
    return api({ action: 'files', node_id: id, include_archived: showArchived }).then(function (j) { setFiles(j.files || []); setCanUpload(j.upload === true); },
      function (e) { setFiles([]); setErr(e.message); });
  }
  function loadGrants(id) { setGrants(null); return api({ action: 'grants', node_id: id }).then(function (j) { setGrants(j.grants || []); }, function (e) { setGrants([]); toast.error(e.message); }); }
  function loadHistory(id) { setEvents(null); return api({ action: 'history', node_id: id }).then(function (j) { setEvents(j.events || []); }, function (e) { setEvents([]); toast.error(e.message); }); }

  useEffect(function () { loadTree(sel); }, [showArchived]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { if (sel) { loadFiles(sel); if (side === 'access') { loadGrants(sel); } if (side === 'history') { loadHistory(sel); } } }, [sel, showArchived]); // eslint-disable-line react-hooks/exhaustive-deps

  function choose(id) {
    if (id !== sel) {
      setSide(null); setGrants(null); setPeople(null); setPick({ user_id: '', can_upload: false });
      setFiles(null); setCanUpload(false);
    }
    setSel(id); setAsk(null); setTyped(''); setUpNote(''); var o = Object.assign({}, openNodes); o[id] = true; setOpenNodes(o);
  }
  function run(body, okMsg, after) {
    setBusy(true);
    return api(body).then(function (j) { if (okMsg) { toast.success(okMsg); } setAsk(null); setTyped(''); return after ? after(j) : j; },
      function (e) { toast.error(e.message); setErr(e.message); }).then(function (x) { setBusy(false); return x; });
  }

  function upload(fileList) {
    var list = Array.prototype.slice.call(fileList || []);
    if (!list.length || !sel) { return; }
    var node = sel; var n = 0; var bad = [];
    setBusy(true); setErr(''); setBigVideo(false);
    var chain = Promise.resolve();
    list.forEach(function (f) {
      chain = chain.then(function () {
        setUpNote('Uploading ' + f.name + ' (' + (n + 1) + ' of ' + list.length + ')…');
        if (f.size > MAX_FILE_BYTES) {
          var isVideo = /^video\//i.test(f.type || '') || /\.(mp4|mov|m4v|webm|avi|mkv|wmv)$/i.test(f.name || '');
          if (isVideo) { setBigVideo(true); }
          bad.push(f.name + ': bigger than 50 MB' + (isVideo ? ' — training videos go in the Training library, which takes big videos' : ''));
          return null;
        }
        return api({ action: 'upload_start', node_id: node, file_name: f.name, size: f.size, content_type: f.type || '' }).then(function (st) {
          return supabase.storage.from(st.bucket).uploadToSignedUrl(st.path, st.token, f, { contentType: f.type || 'application/octet-stream' }).then(function (u) {
            if (u && u.error) { throw new Error(u.error.message || 'the upload did not go through'); }
            return api({ action: 'upload_done', file_id: st.file_id });
          });
        }).then(function () { n++; }, function (e) { bad.push(f.name + ': ' + e.message); });
      });
    });
    chain.then(function () {
      setBusy(false); setUpNote('');
      if (n) { toast.success(n + (n === 1 ? ' file uploaded.' : ' files uploaded.')); }
      if (bad.length) { setErr('Not uploaded — ' + bad.join(' · ')); }
      loadFiles(node);
    });
  }
  function openFile(f, download) {
    // the tab is opened BEFORE waiting for the server, so the browser does not block it as a pop-up
    var win = download ? null : window.open('', '_blank');
    api({ action: 'open', file_id: f.id, download: download === true }).then(function (j) {
      if (j.download) { if (win) { win.close(); } var a = document.createElement('a'); a.href = j.url; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); }
      else if (win) { win.opener = null; win.location.href = j.url; }
      else { window.location.href = j.url; }
    }, function (e) { if (win) { win.close(); } toast.error(e.message); });
  }

  if (tree === null) { return <div className="p-4 text-[13px]" style={{ color: MUTED }}>Opening the Vault…</div>; }

  var byId = {}; tree.forEach(function (n) { byId[n.id] = n; });
  var kids = {}; var roots = [];
  tree.forEach(function (n) { if (n.parent_id && byId[n.parent_id]) { (kids[n.parent_id] = kids[n.parent_id] || []).push(n); } else { roots.push(n); } });
  Object.keys(kids).forEach(function (k) { kids[k].sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }); });
  roots.sort(function (a, b) { return String(a.path).localeCompare(String(b.path)); });
  var cur = sel ? byId[sel] : null;
  var canShare = cur && (superAdmin || cur.can_share === true);

  function renderRow(n, depth) {
    var ch = kids[n.id] || []; var isOpen = !!openNodes[n.id]; var on = sel === n.id;
    return <div key={n.id}>
      <div className="flex items-center gap-1 rounded px-1 py-0.5" style={{ marginLeft: depth * 14, background: on ? '#dbeafe' : 'transparent' }}>
        <button type="button" onClick={function () { var o = Object.assign({}, openNodes); o[n.id] = !isOpen; setOpenNodes(o); }} className="text-[11px] w-4" style={{ color: MUTED, visibility: ch.length ? 'visible' : 'hidden' }}>{isOpen ? '▾' : '▸'}</button>
        <button type="button" onClick={function () { choose(n.id); }} className="text-left text-[13px] font-bold flex-1" style={{ color: n.archived || n.hidden_by_archive ? MUTED : INK, textDecoration: n.archived ? 'line-through' : 'none' }}>
          {(n.kind === 'vault' ? '🔐 ' : '📁 ') + (depth === 0 && !superAdmin ? n.path : n.name)}
          {n.creator_name && <span className="block text-[11px] font-normal" style={{ color: SUB }}>{'Created by ' + n.creator_name}</span>}
        </button>
        {superAdmin && n.people > 0 && <span className="text-[10px] font-bold px-1 rounded" style={{ background: '#e0e7ff', color: '#3730a3' }} title="people with access here">{'👤' + n.people}</span>}
      </div>
      {isOpen && ch.map(function (c) { return renderRow(c, depth + 1); })}
    </div>;
  }

  return <div className="p-3" style={{ color: INK }}>
    <div className="rounded-lg p-3 mb-3 flex flex-wrap items-center gap-2" style={panel}>
      <div className="text-[18px] font-extrabold">🔐 Vault</div>
      <div className="text-[12px]" style={{ color: SUB }}>{superAdmin ? 'You can open every vault. Each creator can share their own vaults.' : 'Your vaults and documents shared with you.'}</div>
      <div className="flex-1" />
      {superAdmin && <label className="text-[12px] font-bold flex items-center gap-1" style={{ color: SUB }}><input type="checkbox" checked={showArchived} onChange={function (e) { setShowArchived(e.target.checked); }} /> Show removed (archived)</label>}
      {canCreate && <Btn onClick={function () { setAsk({ kind: 'new_vault' }); setTyped(''); }} disabled={busy}>+ New vault</Btn>}
    </div>

    {err && <div className="rounded-lg px-3 py-2 mb-3 text-[13px] font-bold" style={{ background: '#fef2f2', color: '#7f1d1d', border: '1px solid #fca5a5' }}>{err}
      {bigVideo && typeof props.onOpenTraining === 'function' && <div className="mt-2"><button type="button" onClick={props.onOpenTraining} className="px-3 py-1.5 text-[13px] font-bold" style={{ background: '#000', color: '#fff', border: '1px solid #000' }}>📚 Open the Training library to upload the video</button></div>}</div>}

    {canCreate && ask && ask.kind === 'new_vault' && <div className="rounded-lg p-3 mb-3 flex gap-2 flex-wrap items-center" style={panel}>
      <div className="w-full text-[13px]" style={{ color: SUB }}>{superAdmin ? 'Only you can open this vault until you share it.' : 'You and the super admin can open this vault. Use Access to share it with others.'}</div>
      <span className="text-[13px] font-bold">New vault name:</span>
      <input autoFocus value={typed} onChange={function (e) { setTyped(e.target.value); }} placeholder="e.g. Employee documents" className={inp} style={Object.assign({ flex: '1 1 260px' }, inpS)} maxLength={120} />
      <Btn onClick={function () { run({ action: 'create_node', name: typed, parent_id: null }, 'Vault created.', function (j) { return loadTree(j.id).then(function () { choose(j.id); }); }); }} disabled={busy || !typed.trim()}>Create</Btn>
      <Btn light onClick={function () { setAsk(null); }}>Cancel</Btn>
    </div>}

    <div className="flex gap-3 flex-wrap items-start">
      <div className="rounded-lg p-2" style={Object.assign({ flex: '0 0 300px', minHeight: 200 }, panel)}>
        {roots.length === 0 && <div className="text-[13px] p-2" style={{ color: MUTED }}>{canCreate ? 'Choose “+ New vault” to create your first vault.' : 'Nothing has been shared with you in the Vault.'}</div>}
        {roots.map(function (n) { return renderRow(n, 0); })}
      </div>

      <div className="rounded-lg p-3" style={Object.assign({ flex: '1 1 480px', minHeight: 200 }, panel)}>
        {!cur && <div className="text-[13px]" style={{ color: MUTED }}>Pick a vault or folder on the left.</div>}
        {cur && <div>
          <div className="text-[12px] font-bold" style={{ color: MUTED }}>{cur.path}</div>
          <div className="flex items-center gap-2 flex-wrap mt-1">
            <div className="text-[17px] font-extrabold">{(cur.kind === 'vault' ? '🔐 ' : '📁 ') + cur.name}</div>
            {cur.archived && <span className="text-[11px] font-extrabold px-2 rounded" style={{ background: '#e2e8f0', color: '#475569' }}>REMOVED (ARCHIVED)</span>}
            {!superAdmin && <span className="text-[11px] font-extrabold px-2 rounded" style={{ background: canUpload ? '#d1fae5' : '#e2e8f0', color: canUpload ? '#065f46' : '#475569' }}>{canUpload ? 'You can view, download, upload and add folders' : 'You can view and download'}</span>}
            <div className="flex-1" />
            {canUpload && !cur.archived && !cur.hidden_by_archive && <label className="rounded-lg font-extrabold px-3 py-1.5 text-[12px] cursor-pointer" style={{ background: '#047857', color: '#ffffff', opacity: busy ? 0.6 : 1 }}>
              ⬆ Upload files<input type="file" multiple style={{ display: 'none' }} disabled={busy} onChange={function (e) { upload(e.target.files); e.target.value = ''; }} /></label>}
            {(superAdmin || canUpload) && !cur.archived && !cur.hidden_by_archive && <Btn light onClick={function () { setAsk({ kind: 'new_folder' }); setTyped(''); }} disabled={busy}>+ New folder</Btn>}
            {superAdmin && <Btn light onClick={function () { setAsk({ kind: 'rename' }); setTyped(cur.name); }} disabled={busy}>Rename</Btn>}
            {canShare && <Btn light onClick={function () { var v = side === 'access' ? null : 'access'; setSide(v); if (v) { loadGrants(cur.id); if (!people) { api({ action: 'people', node_id: cur.id }).then(function (j) { setPeople(j.people || []); }, function (e) { toast.error(e.message); }); } } }}>👤 Access</Btn>}
            {superAdmin && <Btn light onClick={function () { var v = side === 'history' ? null : 'history'; setSide(v); if (v) { loadHistory(cur.id); } }}>🕘 History</Btn>}
            {superAdmin && !cur.archived && <Btn color="#7f1d1d" onClick={function () { setAsk({ kind: 'remove_node' }); }} disabled={busy}>Remove</Btn>}
            {superAdmin && cur.archived && <Btn color="#065f46" onClick={function () { run({ action: 'restore_node', node_id: cur.id }, 'Brought back.', function () { return loadTree(cur.id); }); }} disabled={busy}>Bring back</Btn>}
          </div>

          {ask && (ask.kind === 'new_folder' || ask.kind === 'rename') && <div className="mt-2 flex gap-2 flex-wrap items-center">
            <span className="text-[13px] font-bold">{ask.kind === 'new_folder' ? 'New folder inside "' + cur.name + '":' : 'New name:'}</span>
            <input autoFocus value={typed} onChange={function (e) { setTyped(e.target.value); }} placeholder={ask.kind === 'new_folder' ? 'e.g. the employee\'s name' : ''} className={inp} style={Object.assign({ flex: '1 1 220px' }, inpS)} maxLength={120} />
            {ask.kind === 'new_folder' && <Btn onClick={function () { run({ action: 'create_node', name: typed, parent_id: cur.id }, 'Folder created.', function () { return loadTree(cur.id); }); }} disabled={busy || !typed.trim()}>Create</Btn>}
            {ask.kind === 'rename' && <Btn onClick={function () { run({ action: 'rename_node', node_id: cur.id, name: typed }, 'Renamed.', function () { return loadTree(cur.id); }); }} disabled={busy || !typed.trim()}>Save</Btn>}
            <Btn light onClick={function () { setAsk(null); }}>Cancel</Btn>
          </div>}
          {ask && ask.kind === 'remove_node' && <div className="mt-2 rounded-lg p-2 flex gap-2 flex-wrap items-center" style={{ background: '#fef2f2', border: '1px solid #fca5a5' }}>
            <span className="text-[13px] font-bold" style={{ color: '#7f1d1d' }}>{'Remove "' + cur.name + '" and everything inside it? Nothing is deleted: it is archived, hidden from everyone but you, and you can bring it back.'}</span>
            <Btn color="#7f1d1d" onClick={function () { run({ action: 'archive_node', node_id: cur.id }, 'Removed (archived).', function () { return loadTree(showArchived ? cur.id : null); }); }} disabled={busy}>Yes, remove</Btn>
            <Btn light onClick={function () { setAsk(null); }}>Cancel</Btn>
          </div>}
          {upNote && <div className="mt-2 text-[12px] font-bold" style={{ color: '#065f46' }}>{upNote}</div>}

          {side === 'access' && canShare && <div className="mt-3 rounded-lg p-2" style={{ background: '#f8fafc', border: '1px solid ' + LINE }}>
            <div className="text-[13px] font-extrabold">{'👤 Who can see "' + cur.name + '"'}</div>
            <div className="text-[12px]" style={{ color: SUB }}>Sharing covers this {cur.kind} and all its folders. The vault creator and Vault super admin have automatic access.</div>
            {grants === null && <div className="text-[12px] mt-1" style={{ color: MUTED }}>Loading…</div>}
            {grants && grants.length === 0 && <div className="text-[12px] mt-1" style={{ color: MUTED }}>No additional people have access here.</div>}
            {grants && grants.map(function (g) {
              return <div key={g.id} className="flex items-center gap-2 flex-wrap mt-1 text-[13px]">
                <span className="font-bold">{g.name}</span>
                <span className="text-[11px] font-extrabold px-2 rounded" style={{ background: g.can_upload ? '#d1fae5' : '#e2e8f0', color: g.can_upload ? '#065f46' : '#475569' }}>{g.can_upload ? 'View, download & upload' : 'View & download'}</span>
                {!g.here && <span className="text-[11px]" style={{ color: MUTED }}>{'given on "' + g.from_name + '" (above) — change it there'}</span>}
                {g.here && <span className="text-[11px]" style={{ color: MUTED }}>{'since ' + when(g.granted_at)}</span>}
                {g.here && <Btn light onClick={function () { run({ action: 'grant', node_id: cur.id, user_id: g.user_id, can_upload: !g.can_upload }, 'Access changed.', function () { loadTree(cur.id); return loadGrants(cur.id); }); }} disabled={busy}>{g.can_upload ? 'Make view only' : 'Also allow upload'}</Btn>}
                {g.here && <Btn color="#7f1d1d" onClick={function () { run({ action: 'revoke', grant_id: g.id }, 'Access taken away.', function () { loadTree(cur.id); return loadGrants(cur.id); }); }} disabled={busy}>Take away</Btn>}
              </div>;
            })}
            <div className="flex gap-2 flex-wrap items-center mt-2">
              <select value={pick.user_id} onChange={function (e) { setPick(Object.assign({}, pick, { user_id: e.target.value })); }} className={inp} style={inpS}>
                <option value="">{people === null ? 'Loading people…' : 'Pick a person…'}</option>
                {(people || []).map(function (p) { return <option key={p.id} value={p.id}>{p.name + (p.email ? ' · ' + p.email : '')}</option>; })}
              </select>
              <select value={pick.can_upload ? 'up' : 'view'} onChange={function (e) { setPick(Object.assign({}, pick, { can_upload: e.target.value === 'up' })); }} className={inp} style={inpS}>
                <option value="view">View & download only</option>
                <option value="up">View, download & upload</option>
              </select>
              <Btn onClick={function () { run({ action: 'grant', node_id: cur.id, user_id: pick.user_id, can_upload: pick.can_upload }, 'Access given.', function () { setPick({ user_id: '', can_upload: false }); loadTree(cur.id); return loadGrants(cur.id); }); }} disabled={busy || !pick.user_id}>Give access</Btn>
            </div>
          </div>}

          {side === 'history' && superAdmin && <div className="mt-3 rounded-lg p-2" style={{ background: '#f8fafc', border: '1px solid ' + LINE, maxHeight: 320, overflowY: 'auto' }}>
            <div className="text-[13px] font-extrabold">{'🕘 History of "' + cur.name + '" and everything inside it'}</div>
            {events === null && <div className="text-[12px] mt-1" style={{ color: MUTED }}>Loading…</div>}
            {events && events.length === 0 && <div className="text-[12px] mt-1" style={{ color: MUTED }}>Nothing yet.</div>}
            {events && events.map(function (e) {
              var what = e.detail && (e.detail.file_name || e.detail.name) ? '"' + (e.detail.file_name || e.detail.name) + '"' : '';
              if (e.action === 'rename') { what = '"' + (e.detail.from || '') + '" to "' + (e.detail.to || '') + '"'; }
              var extra = (e.action === 'grant' || e.action === 'change_access') ? ' (' + (e.detail && e.detail.can_upload ? 'view, download & upload' : 'view & download') + ')' : '';
              return <div key={e.id} className="text-[12px] mt-1" style={{ color: INK }}>
                <span style={{ color: MUTED }}>{when(e.at) + '  '}</span><b>{e.who}</b>{' ' + actionWords(e.action) + ' ' + (e.target ? e.target + ' ' : '') + what + extra + (e.where ? ' — in ' + e.where : '')}
              </div>;
            })}
          </div>}

          <div className="mt-3">
            {files === null && <div className="text-[13px]" style={{ color: MUTED }}>Loading files…</div>}
            {files && files.length === 0 && <div className="text-[13px]" style={{ color: MUTED }}>{'No files here yet.' + (canUpload && !cur.archived ? ' Press "⬆ Upload files".' : '')}</div>}
            {files && files.length > 0 && <table className="w-full text-[13px]" style={{ borderCollapse: 'collapse' }}>
              <thead><tr style={{ color: SUB, textAlign: 'left', borderBottom: '1px solid ' + LINE }}><th className="py-1">File</th><th>Size</th><th>Uploaded</th><th>By</th><th></th></tr></thead>
              <tbody>{files.map(function (f) {
                var askingRemove = ask && ask.kind === 'remove_file' && ask.id === f.id;
                return <tr key={f.id} style={{ borderBottom: '1px solid #e2e8f0', color: f.archived ? MUTED : INK }}>
                  <td className="py-1 font-bold" style={{ textDecoration: f.archived ? 'line-through' : 'none', wordBreak: 'break-word' }}>{f.file_name}{f.archived ? ' (removed)' : ''}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{sizeLabel(f.size_bytes)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{when(f.uploaded_at)}</td>
                  <td>{f.uploaded_by_name}</td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    {askingRemove ? <span className="inline-flex gap-1 items-center"><span className="text-[12px] font-bold" style={{ color: '#7f1d1d' }}>Remove (archive)?</span>
                      <Btn color="#7f1d1d" onClick={function () { run({ action: 'archive_file', file_id: f.id }, 'File removed (archived).', function () { return loadFiles(cur.id); }); }} disabled={busy}>Yes</Btn>
                      <Btn light onClick={function () { setAsk(null); }}>No</Btn></span>
                    : <span className="inline-flex gap-1">
                      {f.opens_inline && <Btn light onClick={function () { openFile(f, false); }}>Open</Btn>}
                      <Btn light onClick={function () { openFile(f, true); }}>Download</Btn>
                      {superAdmin && !f.archived && <Btn light onClick={function () { setAsk({ kind: 'remove_file', id: f.id }); }} disabled={busy}>Remove</Btn>}
                      {superAdmin && f.archived && <Btn color="#065f46" onClick={function () { run({ action: 'restore_file', file_id: f.id }, 'File brought back.', function () { return loadFiles(cur.id); }); }} disabled={busy}>Bring back</Btn>}
                    </span>}
                  </td>
                </tr>;
              })}</tbody>
            </table>}
          </div>
        </div>}
      </div>
    </div>
  </div>;
}
