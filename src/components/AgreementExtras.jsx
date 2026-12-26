'use client';
// v55.83-AKS — what goes with an agreement (files and photos, links, invoices of the Hub), and asking its writer for a change. Max 26 Dec 2026:
// "I want you to be able to attach an invoice or attach a document as part of the agreement, a link or whatever the case is" and "you can request
// the original person to reopen it and readjust it". Rules: ../lib/agreement-extras.js. The server decides everything.
import React, { useRef, useState } from 'react';
import { AGREE_LINKS_MAX, AGREE_INVOICES_MAX, EXTRA_WORDS, attachCount, cleanInvoiceNo, cleanLink, linkWords } from '../lib/agreement-extras';
import { AGREE_NOTE_MAX, agreementTime, nameIn } from '../lib/agreements';
import { fileSize } from '../lib/chat-files';
import { C, SANS, AR, Btn, MiniBtn, Wrong, Label, FIELD } from './chat-look';
import { AddFiles, FileTray } from './ChatFiles';

function low(v) { return String(v === undefined || v === null ? '' : v).toLowerCase(); }
var DARK = { line: C.line2, back: '#000000', text: C.text, sub: C.sub, go: C.gold }; var PAPER = { line: '#bbbbbb', back: '#ffffff', text: '#111111', sub: '#444444', go: '#111111' };

// What is attached, to read. paper = on the white paper; reading = the links that open the files are still being read; onInvoice(id) opens one.
export function Attached({ x, paper, reading, onInvoice }) {
  if (!attachCount(x)) { return null; }
  var K = paper ? PAPER : DARK; var n = 0;
  var go = { display: 'inline-flex', alignItems: 'center', color: K.go, border: '1px solid ' + K.go, borderRadius: 2, minHeight: 40, padding: '2px 12px', font: '700 13px ' + SANS, textDecoration: 'none', background: 'transparent', cursor: 'pointer', flex: '0 0 auto' };
  var row = function (mark, title, sub, buttons, over) {
    return <div key={n++} data-hub-chats={mark} style={{ borderTop: '1px solid ' + K.line, padding: '9px 0' }}>{over || null}<div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <span style={{ flex: '1 1 140px', minWidth: 0 }}><span dir="auto" style={{ display: 'block', font: '700 14.5px/1.4 ' + SANS, color: K.text, overflowWrap: 'anywhere' }}>{title}</span>{sub ? <span style={{ display: 'block', font: '400 13px/1.4 ' + SANS, color: K.sub, overflowWrap: 'anywhere' }}>{sub}</span> : null}</span>{buttons}</div></div>;
  };
  return (
    <div data-hub-chats="attached" style={{ margin: '12px 0', borderBottom: '1px solid ' + K.line, background: K.back }}>
      <div style={{ font: '700 13px/1.4 ' + SANS, color: K.sub, padding: '8px 0' }}>Attached <span dir="rtl" lang="ar" style={{ fontFamily: AR }}>المرفقات</span></div>
      {(x.files || []).map(function (f) {
        return row('attached-file', f.name, fileSize(f.size) + (reading ? ' · opening…' : !f.save ? ' · This file could not be opened right now.' : ''), <>
          {f.url ? <a data-hub-chats="attached-open" href={f.url} target="_blank" rel="noopener noreferrer" style={go}>Open</a> : null}
          {f.save ? <a data-hub-chats="attached-save" href={f.save} target="_blank" rel="noopener noreferrer" style={go}>Save</a> : null}</>,
          f.picture && f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer" aria-label={'Open ' + f.name} style={{ display: 'block', marginBottom: 6 }}><img src={f.url} alt={f.name} loading="lazy" style={{ display: 'block', width: '100%', maxHeight: 160, objectFit: 'contain' }} /></a> : null);
      })}
      {(x.links || []).map(function (l) { return row('attached-link', linkWords(l.url), 'Link', <a data-hub-chats="attached-go" href={l.url} target="_blank" rel="noopener noreferrer nofollow" style={go}>Open</a>); })}
      {(x.invoices || []).map(function (i) { return row('attached-invoice', 'Invoice ' + i.number, 'In the Hub', onInvoice ? <button type="button" data-hub-chats="attached-invoice-open" onClick={function () { onInvoice(i.id); }} style={go}>Open</button> : null); })}
    </div>
  );
}

// The part of the form where things are added. f = { kept: [{ of, n, name, size }] files that come along from the older words, links: [text],
// invoices: [number], link, invoice: what is typed and not added yet }; set(part) keeps it. files = the tray of this form (ChatFiles).
export function AttachFields({ f, set, files, onAddFiles, onRemoveFile, onAgainFile }) {
  var [wrong, setWrong] = useState('');
  var add = function (what, list, max, clean, no, many) {
    var v = clean(f[what]); if (!String(f[what] || '').trim()) { return; }
    if (!v) { setWrong(EXTRA_WORDS[no]); return; }
    if ((f[list] || []).length >= max) { setWrong(EXTRA_WORDS[many]); return; }
    setWrong(''); var part = {}; part[what] = ''; part[list] = (f[list] || []).filter(function (x) { return x !== v; }).concat([v]); set(part);
  };
  var line = function (mark, key, words, off) { return <div key={key} data-hub-chats={mark} style={{ display: 'flex', alignItems: 'center', gap: 10, borderTop: '1px solid ' + C.line, padding: '6px 0' }}><span dir="auto" style={{ flex: '1 1 auto', minWidth: 0, font: '600 14px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{words}</span><MiniBtn mark="attach-off" onClick={off}>Remove</MiniBtn></div>; };
  var typed = function (mark, what, label, hint, press, mode) {
    return <div style={{ display: 'flex', gap: 8, marginTop: 8 }}><input data-hub-chats={mark} type="text" inputMode={mode} dir="auto" aria-label={label} placeholder={hint} value={f[what] || ''} maxLength={700} onChange={function (e) { var part = {}; part[what] = e.target.value; set(part); }} onKeyDown={function (e) { if (e.key === 'Enter') { e.preventDefault(); press(); } }} style={Object.assign({}, FIELD, { flex: '1 1 auto', minWidth: 0, marginBottom: 0 })} /><MiniBtn mark={mark + '-add'} gold onClick={press}>Add</MiniBtn></div>;
  };
  var without = function (list, i) { return function () { var part = {}; part[list] = f[list].filter(function (x, k) { return k !== i; }); set(part); }; };
  return (
    <div data-hub-chats="attach" style={{ marginBottom: 14 }}>
      <Label ar="المرفقات" note="you can leave it empty">Attach</Label>
      {(f.kept || []).map(function (x, i) { return line('attach-kept', 'k' + i, '📎 ' + x.name, without('kept', i)); })}
      <FileTray files={files} onRemove={onRemoveFile} onAgain={onAgainFile} />
      {(f.links || []).map(function (u, i) { return line('attach-link-row', 'l' + i, 'Link: ' + linkWords(u), without('links', i)); })}
      {(f.invoices || []).map(function (n, i) { return line('attach-invoice-row', 'i' + i, 'Invoice ' + n, without('invoices', i)); })}
      <AddFiles onAdd={onAddFiles} />
      {typed('attach-link', 'link', 'Link', 'Paste a link', function () { add('link', 'links', AGREE_LINKS_MAX, cleanLink, 'agree_link', 'agree_links'); }, 'url')}
      {typed('attach-invoice', 'invoice', 'Invoice number', 'Invoice number', function () { add('invoice', 'invoices', AGREE_INVOICES_MAX, cleanInvoiceNo, 'agree_invoice', 'agree_invoices'); })}
      <Wrong mark="attach-wrong">{wrong}</Wrong>
      <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginTop: 6 }}>An invoice opens only for people who may see invoices. For anybody else, attach its PDF as a file.</div>
    </div>
  );
}

// Who asked for a change, for everybody in the agreement to see.
export function ChangesAsked({ row, me, nameOf }) {
  if (!(row.changes || []).length || row.state !== 'waiting') { return null; }
  return <div data-hub-chats="changes" style={{ borderLeft: '4px solid ' + C.amber, padding: '2px 0 2px 12px', margin: '12px 0 0' }}>{row.changes.map(function (c) {
    return <div key={c.person} style={{ font: '400 14px/1.5 ' + SANS, color: C.text, marginBottom: 4 }}><b dir="auto">{c.person === low(me) ? 'You asked' : nameIn(row, c.person, nameOf) + ' asks'} for a change</b><span style={{ color: C.sub }}> · {agreementTime(c.at)}</span><div dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.note}</div></div>;
  })}</div>;
}
// Ask for a change: a button, then what should be changed. call = the door; onDone(answer) once it was sent.
export function AskChange({ id, call, open, onDone, onBack }) {
  var [on, setOn] = useState(!!open); var [note, setNote] = useState(''); var [busy, setBusy] = useState(false); var [wrong, setWrong] = useState(''); var one = useRef(false);
  if (!on) { return <Btn mark="change-ask" flex="1 1 100%" onClick={function () { setOn(true); }} ar="اطلب تعديل">Ask for a change</Btn>; }
  var send = function () {
    if (one.current || !note.trim()) { return; }
    one.current = true; setBusy(true); setWrong(''); var t = null;
    var cap = new Promise(function (ok, no) { t = setTimeout(function () { no(new Error('late')); }, 20000); });
    Promise.race([Promise.resolve().then(function () { return call({ action: 'agree_change', id: id, note: note }); }), cap]).then(function (j) {
      clearTimeout(t); one.current = false; setBusy(false);
      if (j && j.ok) { onDone(j); } else { setWrong((j && j.error) || 'Your request could not be sent. Try again.'); }
    }, function () { clearTimeout(t); one.current = false; setBusy(false); setWrong('We could not see if your request was sent. Check the internet connection and press again. It is never sent twice.'); });
  };
  return (
    <div data-hub-chats="change-form" style={{ flex: '1 1 100%' }}>
      <Label ar="إيه المطلوب تعديله">What should be changed</Label>
      <textarea data-hub-chats="change-note" dir="auto" aria-label="What should be changed" value={note} maxLength={AGREE_NOTE_MAX} rows={3} onChange={function (e) { setNote(e.target.value); }} style={Object.assign({}, FIELD, { resize: 'vertical', marginBottom: 8 })} />
      <div style={{ font: '400 13px/1.5 ' + SANS, color: C.sub, marginBottom: 10 }}>It goes to whoever wrote it, in the conversation. When the words are changed, everybody is asked to agree again.</div>
      <Wrong mark="change-wrong">{wrong}</Wrong>
      <div style={{ display: 'flex', gap: 8 }}><Btn mark="change-send" gold flex="2 1 0" disabled={busy || !note.trim()} onClick={send} ar="ابعت الطلب">{busy ? 'Sending…' : 'Send'}</Btn><Btn mark="change-back" flex="1 1 0" disabled={busy} onClick={function () { setWrong(''); if (onBack) { onBack(); } else { setOn(false); } }} ar="رجوع">Back</Btn></div>
    </div>
  );
}
