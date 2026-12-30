'use client';
// 📚 Training library (Max, 6 Dec 2026: "a training library ... organized very well ... organize it through AI ... create it ...
// accessible from this system ... upload what they are and have it organized in the library").
// Browse by category, search (title, summary, tags, who-for, the file's content), filter by who it is for and level, open / preview.
// Add a file (PDF, Word, PowerPoint, video, picture …) or a link: the file goes straight into a PRIVATE store, then the AI reads it and
// suggests title, summary, category › subcategory, tags, who it is for and level — the person accepts or changes it and saves.
// Categories: create / rename / move / archive (Training: Manage). Nothing is ever deleted — items and categories are archived.
// Every open is recorded: "My training record" (everyone), everyone's record (Training: Manage). The server checks every request.
import React, { useEffect, useRef, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { supabase } from '../lib/supabase';
import { uploadTrainingFile } from '../lib/training-upload';
import { AUDIENCES, LEVELS, LEVEL_LABEL, KIND_ICON, fileKindOf, topCategories, childCategories, categoryCounts, formatBytes, cleanList,
  KIND_FILTERS, SORTS, kindCounts, byKind, sortItems, sameFolder, videoWarning, minutesLabel, storageLine } from '../lib/training-library';
import { checkVideoInBrowser } from '../lib/training-video-check';

var API = '/api/training';
function getJson(url) { return hubFetch(url).then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server answered ' + r.status + '.' }; }); }); }
function postJson(body) {
  return hubFetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server answered ' + r.status + '.' }; }); });
}
function day(d) { return d ? new Date(d).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
function when(d) { return d ? new Date(d).toLocaleString('en-US', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; }
function kindOf(it) { return it.kind === 'link' ? 'link' : fileKindOf(it.mime_type, it.file_name); }

var BTN = 'rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-50';
var BTN_MAIN = 'rounded border border-sky-700 bg-sky-700 px-3 py-1.5 text-sm text-white hover:bg-sky-800 disabled:opacity-50';
var INPUT = 'rounded border border-slate-300 px-2 py-1 text-sm';

// ---------- filing editor (after the AI, or "Edit / move") ----------
function FilingEditor(props) {
  var it = props.item; var cats = props.categories || []; var s = props.suggestion || null;
  var start = s || null; // a fresh AI suggestion fills the form; otherwise the item as it is filed now
  var [title, setTitle] = useState((start && start.title) || it.title || '');
  var [summary, setSummary] = useState((start && start.summary) || it.summary || '');
  var [catId, setCatId] = useState((start ? start.category_id : it.category_id) || (start && start.new_category_name ? '__new' : ''));
  var [newCat, setNewCat] = useState((start && start.new_category_name) || '');
  var [subId, setSubId] = useState((start ? start.subcategory_id : it.subcategory_id) || (start && start.new_subcategory_name ? '__new' : ''));
  var [newSub, setNewSub] = useState((start && start.new_subcategory_name) || '');
  var [tags, setTags] = useState(((start && start.tags) || it.tags || []).join(', '));
  var [aud, setAud] = useState((start && start.audience) || it.audience || []);
  var [audOther, setAudOther] = useState('');
  var [level, setLevel] = useState((start && start.level) || it.level || '');
  var [busy, setBusy] = useState(false);
  var [err, setErr] = useState('');
  var tops = topCategories(cats);
  var kids = catId && catId !== '__new' ? childCategories(cats, catId) : [];
  var audChoices = AUDIENCES.concat((props.audiences || []).filter(function (a) { return AUDIENCES.indexOf(a) < 0; }))
    .concat(aud.filter(function (a) { return AUDIENCES.indexOf(a) < 0 && (props.audiences || []).indexOf(a) < 0; }));

  function toggleAud(a) { setAud(aud.indexOf(a) >= 0 ? aud.filter(function (x) { return x !== a; }) : aud.concat([a])); }
  function save() {
    setBusy(true); setErr('');
    var extra = cleanList(audOther, 4, 60);
    postJson({ action: 'save', id: it.id, title: title, summary: summary,
      category_id: catId && catId !== '__new' ? catId : null, new_category_name: catId === '__new' ? newCat : null,
      subcategory_id: subId && subId !== '__new' ? subId : null, new_subcategory_name: subId === '__new' ? newSub : null,
      tags: cleanList(tags, 12, 40), audience: aud.concat(extra), level: level || null })
      .then(function (r) { setBusy(false); if (!r.ok) { setErr(r.error || 'Not saved.'); return; } props.onSaved(r.item); }, function () { setBusy(false); setErr('The server could not be reached — nothing was saved.'); });
  }
  return (
    <div className="rounded-xl border-2 border-sky-600 bg-white p-4 mt-3" role="dialog" aria-label="File this training item">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-bold">{it.reviewed_at ? 'Edit / move' : 'Check the filing and save'} — {KIND_ICON[kindOf(it)]} {it.file_name || it.link_url}</h4>
        <button className={BTN} onClick={props.onClose}>Close</button>
      </div>
      {props.aiBusy && <p className="mt-2 text-sm text-sky-800">🤖 The AI is reading it and suggesting where it goes… (a long PDF can take a minute)</p>}
      {s && <p className="mt-2 text-sm text-slate-600">🤖 {s.could_read_content ? 'The AI read the material and suggested this.' : 'The AI could not read the material itself (video, link or unreadable file) — it suggested this from the name and the note. Please check it.'} Change anything, then press Save.</p>}
      {props.aiError && <p className="mt-2 text-sm text-amber-800">The AI could not file it: {props.aiError} You can fill it in yourself.</p>}
      <div className="grid gap-3 mt-3 md:grid-cols-2">
        <label className="flex flex-col text-xs font-semibold md:col-span-2">Title<input className={INPUT} value={title} onChange={function (e) { setTitle(e.target.value); }} maxLength={300} /></label>
        <label className="flex flex-col text-xs font-semibold md:col-span-2">Short summary<textarea className={INPUT} rows={3} value={summary} onChange={function (e) { setSummary(e.target.value); }} /></label>
        <label className="flex flex-col text-xs font-semibold">Category
          <select className={INPUT} value={catId} onChange={function (e) { setCatId(e.target.value); setSubId(''); }}>
            <option value="">— pick —</option>
            {tops.map(function (c) { return <option key={c.id} value={c.id}>{c.name}</option>; })}
            <option value="__new">+ New category…</option>
          </select>
          {catId === '__new' && <input className={INPUT + ' mt-1'} placeholder="New category name" value={newCat} onChange={function (e) { setNewCat(e.target.value); }} />}
          {s && s.new_category_name && catId === '__new' && newCat === s.new_category_name && <span className="font-normal text-amber-800 mt-1">The AI suggests a NEW category — or pick an existing one above.</span>}
        </label>
        <label className="flex flex-col text-xs font-semibold">Subcategory (optional)
          <select className={INPUT} value={subId} onChange={function (e) { setSubId(e.target.value); }} disabled={!catId}>
            <option value="">— none —</option>
            {kids.map(function (c) { return <option key={c.id} value={c.id}>{c.name}</option>; })}
            <option value="__new">+ New subcategory…</option>
          </select>
          {subId === '__new' && <input className={INPUT + ' mt-1'} placeholder="New subcategory name" value={newSub} onChange={function (e) { setNewSub(e.target.value); }} />}
        </label>
        <label className="flex flex-col text-xs font-semibold md:col-span-2">Tags (comma between them)<input className={INPUT} value={tags} onChange={function (e) { setTags(e.target.value); }} /></label>
        <div className="text-xs font-semibold md:col-span-2">Who it is for
          <div className="flex flex-wrap gap-1 mt-1 font-normal">{audChoices.map(function (a) {
            var on = aud.indexOf(a) >= 0;
            return <button key={a} type="button" aria-pressed={on} onClick={function () { toggleAud(a); }} className={'rounded-full border px-2 py-0.5 text-xs ' + (on ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300')}>{a}</button>;
          })}</div>
          <input className={INPUT + ' mt-1 w-full font-normal'} placeholder="Other (comma between them)" value={audOther} onChange={function (e) { setAudOther(e.target.value); }} />
        </div>
        <label className="flex flex-col text-xs font-semibold">Level
          <select className={INPUT} value={level} onChange={function (e) { setLevel(e.target.value); }}>
            <option value="">— not set —</option>
            {LEVELS.map(function (l) { return <option key={l} value={l}>{LEVEL_LABEL[l]}</option>; })}
          </select>
        </label>
      </div>
      {err && <div role="alert" className="mt-3 rounded border border-rose-400 bg-rose-50 p-2 text-sm text-rose-800">{err}</div>}
      <div className="flex flex-wrap gap-2 mt-3">
        <button className={BTN_MAIN} onClick={save} disabled={busy || props.aiBusy}>{busy ? 'Saving…' : 'Save'}</button>
        {props.onAskAI && <button className={BTN} onClick={props.onAskAI} disabled={busy || props.aiBusy}>🤖 Ask the AI again</button>}
      </div>
    </div>
  );
}

// ---------- add training ----------
// props.folder (Training videos, Max 30 Dec: "Add a video here"): { category_id, subcategory_id, label } — new items go straight into it.
// props.checkVideo: the browser check before upload (tests pass their own).
function AddPanel(props) {
  var folder = props.folder || null;
  var checkVideo = props.checkVideo || checkVideoInBrowser;
  var [mode, setMode] = useState('file');
  var [files, setFiles] = useState([]);
  var [checks, setChecks] = useState({}); // file name → { busy, warning, seconds }
  var boxRef = useRef(null);
  useEffect(function () { if (folder && boxRef.current && boxRef.current.scrollIntoView) { boxRef.current.scrollIntoView({ block: 'nearest' }); } }, [folder && (folder.subcategory_id || folder.category_id)]); // eslint-disable-line react-hooks/exhaustive-deps
  var extra = folder ? { folder_category_id: folder.category_id, folder_subcategory_id: folder.subcategory_id || null } : null;
  function pick(list) {
    setFiles(list); setErr(''); setProgress([]);
    var start = {};
    list.forEach(function (f) {
      if (fileKindOf(f.type, f.name) !== 'video') { return; }
      var direct = videoWarning(f.name, f.type, null);
      start[f.name] = { busy: !direct, warning: direct, seconds: null };
      if (direct) { return; }
      checkVideo(f).then(function (probe) {
        setChecks(function (c) { var o = Object.assign({}, c); o[f.name] = { busy: false, warning: videoWarning(f.name, f.type, probe), seconds: probe && probe.seconds }; return o; });
      }, function () { setChecks(function (c) { var o = Object.assign({}, c); o[f.name] = { busy: false, warning: null, seconds: null }; return o; }); });
    });
    setChecks(start);
  }
  var warnings = files.map(function (f) { return checks[f.name] && checks[f.name].warning; }).filter(Boolean);
  var [url, setUrl] = useState('');
  var [linkTitle, setLinkTitle] = useState('');
  var [note, setNote] = useState('');
  var [busy, setBusy] = useState(false);
  var [progress, setProgress] = useState([]);
  var [err, setErr] = useState('');
  var inputRef = useRef(null);
  var transfers = useRef(new WeakMap());

  function put(target, bytes) {
    return supabase.storage.from(target.bucket).uploadToSignedUrl(target.path, target.token, bytes, { contentType: bytes.type || 'application/octet-stream' });
  }
  function go() {
    setErr('');
    if (mode === 'link') {
      setBusy(true);
      postJson(Object.assign({}, extra || {}, { action: 'add_link', url: url, title: linkTitle, note: note })).then(function (r) {
        setBusy(false);
        if (!r.ok) { setErr(r.error || 'Not added.'); return; }
        setUrl(''); setLinkTitle(''); setNote(''); props.onAdded([r.item]);
      }, function () { setBusy(false); setErr('The server could not be reached — nothing was added.'); });
      return;
    }
    if (!files.length) { setErr('Pick one or more files.'); return; }
    setBusy(true);
    var done = []; var retry = []; var list = files.slice();
    setProgress(list.map(function (f) { return { name: f.name, state: 'waiting' }; }));
    function step(i) {
      if (i >= list.length) {
        setBusy(false); setFiles(retry);
        if (!retry.length) { setNote(''); if (inputRef.current) { inputRef.current.value = ''; } }
        if (done.length) { props.onAdded(done, retry.length > 0); }
        return;
      }
      var file = list[i];
      var transfer = transfers.current.get(file) || { next: 0 };
      transfers.current.set(file, transfer);
      function report(percent) {
        setProgress(function (p) { return p.map(function (x, k) { return k === i ? Object.assign({}, x, { state: 'uploading', percent: percent }) : x; }); });
      }
      report(0);
      uploadTrainingFile(file, note, transfer, postJson, put, report, extra).then(function (item) {
        done.push(item);
        setProgress(function (p) { return p.map(function (x, k) { return k === i ? Object.assign({}, x, { state: 'done' }) : x; }); });
        step(i + 1);
      }, function (e) {
        retry.push(file);
        setProgress(function (p) { return p.map(function (x, k) { return k === i ? Object.assign({}, x, { state: 'failed', error: (e && e.message) || 'failed' }) : x; }); });
        step(i + 1);
      });
    }
    step(0);
  }
  return (
    <div ref={boxRef} className="rounded-xl border border-slate-300 bg-white p-4 mt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-bold">➕ Add training material{folder ? ' here' : ''}</h4>
        <button className={BTN} onClick={props.onClose} disabled={busy}>Close</button>
      </div>
      <div className="flex gap-1 mt-2" role="tablist">
        {[['file', '📄 Files (PDF, Word, PowerPoint, video, picture)'], ['link', '🔗 A link (YouTube, website …)']].map(function (m) {
          return <button key={m[0]} role="tab" disabled={busy} aria-selected={mode === m[0]} onClick={function () { setMode(m[0]); setErr(''); }} className={'rounded border px-3 py-1 text-sm ' + (mode === m[0] ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300')}>{m[1]}</button>;
        })}
      </div>
      {folder && <p className="mt-2 text-sm">📂 Goes into: <strong>{folder.label}</strong> (the AI fills in the title, summary and tags; the folder stays).</p>}
      {mode === 'file' && <input ref={inputRef} type="file" multiple disabled={busy} className="mt-3 block text-sm" onChange={function (e) { pick(Array.prototype.slice.call(e.target.files || [])); }} />}
      {mode === 'file' && files.length > 0 && progress.length === 0 && <ul className="mt-2 text-sm">{files.map(function (f, i) {
        var c = checks[f.name];
        return <li key={i}>{KIND_ICON[fileKindOf(f.type, f.name)]} {f.name} · {formatBytes(f.size)}{c && c.seconds ? ' · ' + minutesLabel(c.seconds) : ''}{c && c.busy ? ' · checking that it plays…' : ''}{c && !c.busy && c.warning ? ' · ⚠ will not play in the Hub' : ''}</li>;
      })}</ul>}
      {mode === 'file' && warnings.length > 0 && <div role="alert" className="mt-2 rounded border border-amber-500 bg-amber-50 p-2 text-sm text-amber-900">{warnings.map(function (w, i) { return <p key={i} className={i ? 'mt-1' : ''}>⚠ {w}</p>; })}</div>}
      {mode === 'link' && <div className="grid gap-2 mt-3 md:grid-cols-2">
        <input className={INPUT} placeholder="https://…" value={url} onChange={function (e) { setUrl(e.target.value); }} />
        <input className={INPUT} placeholder="Title (optional — the AI suggests one)" value={linkTitle} onChange={function (e) { setLinkTitle(e.target.value); }} />
      </div>}
      <textarea className={INPUT + ' mt-2 w-full'} rows={2} placeholder="A note about it (optional) — helps the AI, and is a must for videos and links: what it teaches, who it is for" value={note} onChange={function (e) { setNote(e.target.value); }} />
      {err && <div role="alert" className="mt-2 rounded border border-rose-400 bg-rose-50 p-2 text-sm text-rose-800">{err}</div>}
      {mode === 'file' && progress.length > 0 && <ul className="mt-2 text-sm" aria-live="polite">{progress.map(function (p, i) {
        return <li key={i}>{p.state === 'done' ? '✓' : p.state === 'failed' ? '✗' : p.state === 'uploading' ? '⏳' : '·'} {p.name}{p.state === 'uploading' ? (p.percent === 100 ? ' — Verifying…' : ' — ' + p.percent + '%') : ''}{p.error ? ' — ' + p.error : ''}</li>;
      })}</ul>}
      <div className="mt-3 flex gap-2 items-center">
        <button className={BTN_MAIN} onClick={go} disabled={busy}>{busy ? 'Uploading…' : mode === 'link' ? 'Add the link' : progress.some(function (p) { return p.state === 'failed'; }) ? 'Retry failed uploads' : 'Upload'}</button>
        <span className="text-xs text-slate-500">{mode === 'file' && (busy || progress.some(p => p.state === 'failed')) ? 'Keep this panel open so you can resume an interrupted upload.' : 'After upload, review the suggested filing and save it.'}</span>
      </div>
    </div>
  );
}

// ---------- video / sound player that carries on (Training videos, Max 30 Dec: "play to the end") ----------
// If the player stops on an error (the link ran out, the connection dropped), it asks the server for a fresh link — the server checks
// again that this person may still see it — and carries on from the same second, playing if it was playing. At most 3 tries in a row.
function MediaPlayer(props) {
  var ref = useRef(null);
  var [src, setSrc] = useState(props.url);
  var [msg, setMsg] = useState('');
  var tries = useRef(0); var playing = useRef(false); var resume = useRef(null);
  function onError() {
    var el = ref.current;
    if (!el || typeof props.onRefresh !== 'function' || tries.current >= 3) { setMsg('The video stopped and could not carry on. Close it and press Open again.'); return; }
    tries.current++;
    resume.current = { at: el.currentTime || 0, play: playing.current };
    setMsg('Reconnecting…');
    props.onRefresh().then(function (url) {
      if (!url) { setMsg('You can no longer open this training item. Close it and open the library again.'); return; }
      setSrc(url);
    }, function () { setMsg('The server could not be reached. Close it and press Open again.'); });
  }
  function onLoaded() {
    var el = ref.current; var r = resume.current;
    if (!el || !r) { return; }
    resume.current = null;
    try { el.currentTime = r.at; } catch (e) { /* the player will start from the beginning */ }
    if (r.play && el.play) { var pr = el.play(); if (pr && pr.catch) { pr.catch(function () {}); } }
    setMsg('');
  }
  var common = { ref: ref, src: src, controls: true, preload: 'metadata', onError: onError, onLoadedMetadata: onLoaded,
    onPlay: function () { playing.current = true; }, onPause: function () { playing.current = false; }, onPlaying: function () { tries.current = 0; setMsg(''); } };
  return (
    <div>
      {props.kind === 'audio' ? <audio {...common} className="w-full mt-6" /> : <video {...common} playsInline className="mx-auto max-h-[75vh] w-full" />}
      {msg && <p className="mt-2 text-sm" role="status">{msg}</p>}
    </div>
  );
}

// ---------- preview ----------
function Preview(props) {
  var p = props.open; var k = fileKindOf(p.mime_type, p.file_name);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-label="Preview" onClick={props.onClose}>
      <div className="flex h-full w-full max-w-5xl flex-col rounded-xl bg-white p-3" onClick={function (e) { e.stopPropagation(); }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold truncate">{p.title}</div>
          <div className="flex gap-2">
            <a className={BTN} href={p.url} target="_blank" rel="noopener noreferrer">Open in a new tab</a>
            {props.onDownload && <button className={BTN} onClick={props.onDownload}>Download</button>}
            <button className={BTN} onClick={props.onClose}>Close</button>
          </div>
        </div>
        <div className="mt-2 flex-1 overflow-auto">
          {k === 'pdf' && <iframe title={p.title} src={p.url} className="h-full w-full border-0" />}
          {k === 'image' && <img src={p.url} alt={p.title} className="mx-auto max-h-full" />}
          {(k === 'video' || k === 'audio') && <MediaPlayer kind={k} url={p.url} onRefresh={props.onRefresh} />}
          {(k === 'text') && <iframe title={p.title} src={p.url} className="h-full w-full border-0" />}
          {['pdf', 'image', 'video', 'audio', 'text'].indexOf(k) < 0 && <p className="mt-6 text-sm">This kind of file ({p.file_name}) cannot be shown inside the Hub — use <strong>Download</strong> or <strong>Open in a new tab</strong>. The link works for 10 minutes.</p>}
        </div>
      </div>
    </div>
  );
}

// ---------- categories ----------
function CategoriesPanel(props) {
  var cats = props.categories || [];
  var [name, setName] = useState('');
  var [parent, setParent] = useState('');
  var [msg, setMsg] = useState('');
  var [busy, setBusy] = useState(false);
  function act(body, okMsg) {
    setBusy(true); setMsg('');
    return postJson(body).then(function (r) { setBusy(false); setMsg(r.ok ? okMsg : (r.error || 'Not done.')); if (r.ok) { props.onChanged(); } return r; },
      function () { setBusy(false); setMsg('The server could not be reached — nothing was changed.'); });
  }
  function rename(c) { var n = window.prompt('New name for "' + c.name + '"', c.name); if (n && n.trim() && n.trim() !== c.name) { act({ action: 'category_rename', id: c.id, name: n.trim() }, '✓ Renamed.'); } }
  var tops = topCategories(cats);
  var archived = cats.filter(function (c) { return c.archived_at; });
  function row(c, isTop) {
    var kids = isTop ? childCategories(cats, c.id) : [];
    return (
      <li key={c.id} className="py-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={isTop ? 'font-semibold' : 'pl-5'}>{isTop ? '📁' : '↳'} {c.name}</span>
          <span className="text-xs text-slate-500">({props.counts[c.id] || 0})</span>
          <button className="text-xs underline" onClick={function () { rename(c); }} disabled={busy}>Rename</button>
          <select aria-label={'Move ' + c.name} className="text-xs rounded border border-slate-300" value="" disabled={busy}
            onChange={function (e) { var v = e.target.value; if (!v) { return; } act({ action: 'category_move', id: c.id, parent_id: v === '__top' ? null : v }, '✓ Moved (its items moved with it).'); }}>
            <option value="">Move…</option>
            {!isTop && <option value="__top">To the top level</option>}
            {tops.filter(function (t) { return t.id !== c.id && t.id !== c.parent_id; }).map(function (t) { return <option key={t.id} value={t.id}>Under {t.name}</option>; })}
          </select>
          <button className="text-xs underline text-rose-700" onClick={function () { if (window.confirm('Archive "' + c.name + '"? Nothing is deleted; you can restore it.')) { act({ action: 'category_archive', id: c.id }, '✓ Archived.'); } }} disabled={busy}>Archive</button>
        </div>
        {kids.length > 0 && <ul>{kids.map(function (k) { return row(k, false); })}</ul>}
      </li>
    );
  }
  return (
    <div className="rounded-xl border border-slate-300 bg-white p-4 mt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-bold">🗂️ Categories</h4>
        <button className={BTN} onClick={props.onClose}>Close</button>
      </div>
      <div className="flex flex-wrap items-end gap-2 mt-2">
        <input className={INPUT} placeholder="New category name" value={name} onChange={function (e) { setName(e.target.value); }} />
        <select className={INPUT} value={parent} onChange={function (e) { setParent(e.target.value); }} aria-label="Where">
          <option value="">At the top level</option>
          {tops.map(function (t) { return <option key={t.id} value={t.id}>As a subcategory of {t.name}</option>; })}
        </select>
        <button className={BTN_MAIN} disabled={busy || !name.trim()} onClick={function () { act({ action: 'category_create', name: name, parent_id: parent || null }, '✓ Added.').then(function (r) { if (r && r.ok) { setName(''); } }); }}>Add</button>
      </div>
      {msg && <p className="mt-2 text-sm" role="status">{msg}</p>}
      <ul className="mt-3 text-sm">{tops.map(function (c) { return row(c, true); })}</ul>
      {archived.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer">Archived categories ({archived.length})</summary>
        <ul>{archived.map(function (c) { return <li key={c.id} className="py-0.5">{c.name} <button className="text-xs underline" disabled={busy} onClick={function () { act({ action: 'category_restore', id: c.id }, '✓ Restored.'); }}>Restore</button></li>; })}</ul>
      </details>}
    </div>
  );
}

// ---------- training record ----------
function RecordPanel(props) {
  var [user, setUser] = useState('');
  var [data, setData] = useState(null);
  var [err, setErr] = useState('');
  useEffect(function () {
    setErr('');
    getJson(API + '?view=record' + (user ? '&user=' + encodeURIComponent(user) : '')).then(function (r) { if (!r.ok) { setErr(r.error || 'Could not be read.'); setData(null); return; } setData(r); }, function () { setErr('The server could not be reached.'); });
  }, [user]);
  var everyone = user === 'all';
  return (
    <div className="rounded-xl border border-slate-300 bg-white p-4 mt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-bold">🎓 {props.manage ? 'Training record' : 'My training record'}</h4>
        <div className="flex gap-2">
          {props.manage && data && <select className={INPUT} value={user} onChange={function (e) { setUser(e.target.value); }} aria-label="Person">
            <option value="">Me</option>
            <option value="all">Everyone</option>
            {(data.people || []).map(function (p) { return <option key={p.id} value={p.id}>{p.name}</option>; })}
          </select>}
          <button className={BTN} onClick={props.onClose}>Close</button>
        </div>
      </div>
      <p className="text-xs text-slate-500 mt-1">Every time someone opens a training item it is written here (opening is recorded; reading to the end is not checked).</p>
      {err && <div role="alert" className="mt-2 rounded border border-rose-400 bg-rose-50 p-2 text-sm text-rose-800">{err}</div>}
      {data && !data.rows.length && <p className="mt-3 text-sm">Nothing opened yet.</p>}
      {data && data.rows.length > 0 && <table className="w-full text-sm mt-3"><thead><tr className="text-left text-xs text-slate-500">{everyone && <th>Person</th>}<th>Training item</th><th>Category</th><th>Opened</th></tr></thead>
        <tbody>{data.rows.map(function (r, i) { return <tr key={i} className="border-b border-slate-100">{everyone && <td className="py-1 pr-2">{r.user_name || '—'}</td>}<td className="py-1 pr-2">{r.title}{r.archived ? ' (archived)' : ''}</td><td className="py-1 pr-2 text-slate-600">{r.path}</td><td className="py-1 whitespace-nowrap">{when(r.at)}</td></tr>; })}</tbody></table>}
    </div>
  );
}

// ---------- the screen ----------
export default function TrainingLibraryTab() {
  var [data, setData] = useState(null);
  var [err, setErr] = useState('');
  var [loading, setLoading] = useState(false);
  var [q, setQ] = useState('');
  var [qLive, setQLive] = useState('');
  var [cat, setCat] = useState('');
  var [audience, setAudience] = useState('');
  var [level, setLevel] = useState('');
  var [archived, setArchived] = useState(false);
  var [panel, setPanel] = useState(''); // add | categories | record
  var [editing, setEditing] = useState(null); // { item, suggestion, aiBusy, aiError }
  var [open, setOpen] = useState(null);
  var [counts, setCounts] = useState({ all: 0, none: 0 });
  var [note, setNote] = useState('');
  var [kindF, setKindF] = useState('all'); // Training videos (Max 30 Dec): All / Videos / Documents / Links
  var [sortBy, setSortBy] = useState('newest');
  var [addFolder, setAddFolder] = useState(null); // "Add a video here": the folder new items go into

  useEffect(function () { var t = setTimeout(function () { setQLive(q.trim()); }, 350); return function () { clearTimeout(t); }; }, [q]);
  function load() {
    setLoading(true); setErr('');
    var p = ['view=library'];
    if (qLive) { p.push('q=' + encodeURIComponent(qLive)); }
    if (cat) { p.push('category=' + encodeURIComponent(cat)); }
    if (audience) { p.push('audience=' + encodeURIComponent(audience)); }
    if (level) { p.push('level=' + level); }
    if (archived) { p.push('archived=1'); }
    return getJson(API + '?' + p.join('&')).then(function (r) {
      setLoading(false);
      if (!r.ok) { setErr(r.error || 'The library could not be read.'); return; }
      setData(r);
      if (r.counts) { setCounts(r.counts); } else if (!qLive && !cat && !audience && !level && !archived) { setCounts(categoryCounts(r.items)); }
    }, function () { setLoading(false); setErr('The server could not be reached.'); });
  }
  useEffect(function () { load(); }, [qLive, cat, audience, level, archived]); // eslint-disable-line react-hooks/exhaustive-deps

  var access = (data && data.access) || {};
  var cats = (data && data.categories) || [];
  var items = (data && data.items) || [];
  var toReview = items.filter(function (it) { return !it.reviewed_at && it.can_edit && !it.archived_at; });
  var kc = kindCounts(items);
  var shown = sortItems(byKind(items, kindF), sortBy);
  var folderItems = (data && data.folder_items) || [];
  var roomLine = storageLine(data && data.storage);
  function refreshLink(it) { return postJson({ action: 'open', id: it.id, resume: true }).then(function (r) { return r && r.ok ? r.url : null; }); }
  function addHere(it) { setAddFolder({ category_id: it.category_id, subcategory_id: it.subcategory_id || null, label: it.category_path || 'this folder' }); setPanel('add'); }

  function askAI(item) {
    setEditing({ item: item, suggestion: null, aiBusy: true, aiError: '' });
    postJson({ action: 'analyze', id: item.id }).then(function (r) {
      if (!r.ok) { setEditing({ item: item, suggestion: null, aiBusy: false, aiError: r.error || 'failed.' }); return; }
      setEditing({ item: r.item || item, suggestion: r.suggestion, aiBusy: false, aiError: '' });
      load();
    }, function () { setEditing({ item: item, suggestion: null, aiBusy: false, aiError: 'The server could not be reached.' }); });
  }
  function onAdded(list, keepOpen) {
    if (!keepOpen) { setPanel(''); }
    load();
    if (list.length === 1) { askAI(list[0]); return; }
    // several files: the AI files them one after the other; each then waits under "Needs your check"
    setNote('🤖 The AI is filing ' + list.length + ' items one after the other — they appear under "Needs your check" as they finish.');
    var i = 0;
    function next() { if (i >= list.length) { setNote(''); load(); return; } var it = list[i++]; postJson({ action: 'analyze', id: it.id }).then(function () { load(); next(); }, next); }
    next();
  }
  function openItem(it, download) {
    var w = null;
    if (it.kind === 'link' || download) { try { w = window.open('', '_blank'); } catch (e) { w = null; } }
    postJson({ action: 'open', id: it.id, download: !!download }).then(function (r) {
      if (!r.ok) { if (w) { w.close(); } setErr(r.error || 'It could not be opened.'); return; }
      if (it.kind === 'link' || download || !r.inline) { if (w) { w.location.href = r.url; } else { window.location.assign(r.url); } return; }
      setOpen({ id: it.id, url: r.url, title: it.title, mime_type: r.mime_type, file_name: r.file_name, item: it });
    }, function () { if (w) { w.close(); } setErr('The server could not be reached.'); });
  }
  function archiveItem(it) {
    var reason = window.prompt('Archive "' + it.title + '"? Nothing is deleted — it can be restored. Why (optional)?', '');
    if (reason === null) { return; }
    postJson({ action: 'archive', id: it.id, reason: reason }).then(function (r) { if (!r.ok) { setErr(r.error || 'Not archived.'); return; } load(); });
  }
  function restoreItem(it) { postJson({ action: 'restore', id: it.id }).then(function (r) { if (!r.ok) { setErr(r.error || 'Not restored.'); return; } load(); }); }

  var tops = topCategories(cats);
  function catButton(id, label, n, indent) {
    var on = cat === id;
    return <button key={id || 'all'} onClick={function () { setCat(id); setArchived(false); }} className={'flex w-full items-center justify-between rounded px-2 py-1 text-left text-sm ' + (indent ? 'pl-6 ' : '') + (on ? 'bg-sky-700 text-white' : 'hover:bg-slate-100')}>
      <span className="truncate">{label}</span><span className={'ml-2 text-xs ' + (on ? 'text-white' : 'text-slate-500')}>{n || 0}</span></button>;
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold">📚 Training library</h3>
            <p className="text-xs text-slate-500">Company training in one place. Add a file or a link — the AI reads it and files it; you check it. Nothing is ever deleted (archived only).</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {access.upload && <button className={BTN_MAIN} onClick={function () { setAddFolder(null); setPanel(panel === 'add' && !addFolder ? '' : 'add'); }}>➕ Add training</button>}
            {access.manage && <button className={BTN} onClick={function () { setPanel(panel === 'categories' ? '' : 'categories'); }}>🗂️ Categories</button>}
            <button className={BTN} onClick={function () { setPanel(panel === 'record' ? '' : 'record'); }}>🎓 {access.manage ? 'Training record' : 'My training record'}</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <input type="search" className={INPUT + ' min-w-[240px] flex-1'} placeholder="Search title, summary, tags, and what is inside the files…" value={q} onChange={function (e) { setQ(e.target.value); }} aria-label="Search the training library" />
          <select className={INPUT} value={audience} onChange={function (e) { setAudience(e.target.value); }} aria-label="Who it is for">
            <option value="">Everyone / any team</option>
            {((data && data.audiences) || []).map(function (a) { return <option key={a} value={a}>{a}</option>; })}
          </select>
          <select className={INPUT} value={level} onChange={function (e) { setLevel(e.target.value); }} aria-label="Level">
            <option value="">Any level</option>
            {LEVELS.map(function (l) { return <option key={l} value={l}>{LEVEL_LABEL[l]}</option>; })}
          </select>
          {access.manage && <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={archived} onChange={function (e) { setArchived(e.target.checked); }} /> Archived</label>}
        </div>
        <div className="flex flex-wrap items-center gap-2 mt-2">
          {KIND_FILTERS.map(function (f) {
            var on = kindF === f[0];
            return <button key={f[0]} aria-pressed={on} onClick={function () { setKindF(f[0]); }} className={'rounded border px-3 py-1 text-sm ' + (on ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300 hover:bg-slate-50')}>{f[0] === 'video' ? '🎬 ' : f[0] === 'doc' ? '📄 ' : f[0] === 'link' ? '🔗 ' : ''}{f[1]} <span className={on ? 'text-white' : 'text-slate-500'}>{kc[f[0]]}</span></button>;
          })}
          <span className="flex-1" />
          <label className="flex items-center gap-1 text-sm">Sort
            <select className={INPUT} value={sortBy} onChange={function (e) { setSortBy(e.target.value); }} aria-label="Sort">
              {SORTS.map(function (o) { return <option key={o[0]} value={o[0]}>{o[1]}</option>; })}
            </select>
          </label>
        </div>
        {roomLine && <p className="mt-2 text-xs text-slate-600">💾 {roomLine}</p>}
      </div>

      {err && <div role="alert" className="rounded border border-rose-400 bg-rose-50 p-3 text-sm text-rose-800">{err}</div>}
      {note && <div role="status" className="rounded border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900">{note}</div>}
      {panel === 'add' && <AddPanel key={addFolder ? (addFolder.subcategory_id || addFolder.category_id) : 'any'} folder={addFolder} onClose={function () { setPanel(''); setAddFolder(null); }} onAdded={onAdded} />}
      {panel === 'categories' && <CategoriesPanel categories={cats} counts={counts} onClose={function () { setPanel(''); }} onChanged={load} />}
      {panel === 'record' && <RecordPanel manage={access.manage} onClose={function () { setPanel(''); }} />}
      {editing && <FilingEditor key={editing.item.id + (editing.suggestion ? '-s' : '') + (editing.aiBusy ? '-b' : '')} item={editing.item} suggestion={editing.suggestion} aiBusy={editing.aiBusy} aiError={editing.aiError}
        categories={cats} audiences={(data && data.audiences) || []} onClose={function () { setEditing(null); }}
        onSaved={function () { setEditing(null); load(); }} onAskAI={function () { askAI(editing.item); }} />}

      {toReview.length > 0 && !editing && <div className="rounded-xl border border-amber-400 bg-amber-50 p-3">
        <div className="text-sm font-semibold">✋ Needs your check ({toReview.length}) — the AI filed these; look them over and press Save</div>
        <ul className="mt-1 text-sm">{toReview.map(function (it) {
          return <li key={it.id} className="flex flex-wrap items-center gap-2 py-0.5">{KIND_ICON[kindOf(it)]} {it.title}
            <span className="text-xs text-slate-600">{it.ai_status === 'pending' ? '(AI not run yet)' : it.ai_status === 'failed' ? '(AI could not file it)' : it.category_path || '(new category suggested)'}</span>
            <button className="text-xs underline" onClick={function () { if (it.ai_status === 'done' && it.ai_suggestion) { setEditing({ item: it, suggestion: it.ai_suggestion, aiBusy: false, aiError: '' }); } else { askAI(it); } }}>Check & save</button></li>;
        })}</ul>
      </div>}

      <div className="grid gap-3 md:grid-cols-[240px_1fr]">
        <nav className="rounded-xl border border-slate-200 bg-white p-2 self-start" aria-label="Categories">
          {catButton('', 'All training', counts.all)}
          {tops.map(function (c) {
            var kids = childCategories(cats, c.id);
            return <div key={c.id}>{catButton(c.id, '📁 ' + c.name, counts[c.id])}{(cat === c.id || kids.some(function (k) { return k.id === cat; })) && kids.map(function (k) { return catButton(k.id, k.name, counts[k.id], true); })}</div>;
          })}
          {counts.none > 0 && catButton('none', 'Not filed yet', counts.none)}
        </nav>

        <div className="space-y-2">
          {loading && !data && <p className="text-sm">Loading…</p>}
          {data && items.length > 0 && !shown.length && <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">No {kindF === 'video' ? 'videos' : kindF === 'doc' ? 'documents' : 'links'} here — press <strong>All</strong> to see everything.</div>}
          {data && !items.length && <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">{qLive ? 'Nothing found for "' + qLive + '".' : archived ? 'No archived items.' : 'No training here yet.'}{access.upload && !qLive && !archived ? ' Press ➕ Add training to upload the first one.' : ''}</div>}
          {data && data.searched && data.searched.length > 0 && items.length > 0 && <p className="text-xs text-slate-500">{items.length} found for "{qLive}"</p>}
          {shown.map(function (it) {
            var k = kindOf(it);
            var near = it.archived_at ? [] : sameFolder(it, folderItems);
            return (
              <div key={it.id} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <button className="text-left font-semibold hover:underline" onClick={function () { openItem(it); }}>{KIND_ICON[k]} {it.title}</button>
                    <div className="text-xs text-slate-500 mt-0.5">{it.category_path || 'Not filed yet'}{it.level ? ' · ' + LEVEL_LABEL[it.level] : ''}{it.size_bytes ? ' · ' + formatBytes(it.size_bytes) : ''} · added {day(it.created_at)}{it.created_by_name ? ' by ' + it.created_by_name : ''}{!it.reviewed_at ? ' · not checked yet' : ''}{it.archived_at ? ' · ARCHIVED ' + day(it.archived_at) + (it.archive_reason ? ' (' + it.archive_reason + ')' : '') : ''}</div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <button className={BTN} onClick={function () { openItem(it); }}>{it.kind === 'link' ? 'Open link' : 'Open'}</button>
                    {it.kind === 'file' && <button className={BTN} onClick={function () { openItem(it, true); }}>Download</button>}
                    {it.can_edit && !it.archived_at && <button className={BTN} onClick={function () { setEditing({ item: it, suggestion: null, aiBusy: false, aiError: '' }); }}>Edit / move</button>}
                    {it.can_edit && !it.archived_at && <button className={BTN} onClick={function () { archiveItem(it); }}>Archive</button>}
                    {access.manage && it.archived_at && <button className={BTN} onClick={function () { restoreItem(it); }}>Restore</button>}
                  </div>
                </div>
                {it.summary && <p className="text-sm mt-1">{it.summary}</p>}
                {it.snippet && <p className="text-xs mt-1 text-slate-600 italic">“{it.snippet}”</p>}
                {(it.tags && it.tags.length > 0 || it.audience && it.audience.length > 0) && <div className="flex flex-wrap gap-1 mt-2">
                  {(it.audience || []).map(function (a) { return <button key={'a' + a} onClick={function () { setAudience(a); }} className="rounded-full border border-emerald-600 px-2 py-0.5 text-xs text-emerald-800">👥 {a}</button>; })}
                  {(it.tags || []).map(function (t) { return <button key={'t' + t} onClick={function () { setQ(t); }} className="rounded-full border border-slate-300 px-2 py-0.5 text-xs">#{t}</button>; })}
                </div>}
                {it.category_id && !it.archived_at && (near.length > 0 || access.upload) && <div className="mt-2 border-t border-slate-100 pt-2 text-sm">
                  {near.length > 0 && <details>
                    <summary className="cursor-pointer text-slate-700">📂 In the same folder: {near.length} more{near.some(function (x) { return fileKindOf(x.mime_type, x.file_name) === 'video'; }) ? ' (with videos)' : ''}</summary>
                    <ul className="mt-1">{near.slice(0, 25).map(function (x) {
                      return <li key={x.id} className="py-0.5"><button className="text-left hover:underline" onClick={function () { openItem(x); }}>{KIND_ICON[kindOf(x)]} {x.title}</button>{x.size_bytes ? <span className="text-xs text-slate-500"> · {formatBytes(x.size_bytes)}</span> : null}</li>;
                    })}{near.length > 25 ? <li className="text-xs text-slate-500">… and {near.length - 25} more — press the folder on the left to see them all.</li> : null}</ul>
                  </details>}
                  {access.upload && <button className="mt-1 text-xs underline" onClick={function () { addHere(it); }}>➕ Add a video here</button>}
                </div>}
              </div>
            );
          })}
        </div>
      </div>
      {open && <Preview open={open} onClose={function () { setOpen(null); }} onRefresh={open.item ? function () { return refreshLink(open.item); } : null} onDownload={open.item && open.item.kind === 'file' ? function () { openItem(open.item, true); } : null} />}
    </div>
  );
}

// tests only: the panels, so each can be drawn with sample data
export var TRAINING_PANELS_FOR_TESTS = { FilingEditor: FilingEditor, AddPanel: AddPanel, Preview: Preview, CategoriesPanel: CategoriesPanel, RecordPanel: RecordPanel, MediaPlayer: MediaPlayer };
