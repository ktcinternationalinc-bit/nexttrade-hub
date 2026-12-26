'use client';
// v55.83-AKK — files and photos in Messages: the buttons, the tray of what goes with the next message, and the files under a line that was
// sent. Max 26 Dec 2026: "I need the ability to attach a file or a photo on these messages as well." Rules: ../lib/chat-files.js.
// A file goes up as soon as it is picked, so Send itself is quick. The tray belongs to one conversation: it stays there when another one is
// opened, and leaves only when the message was sent or the person removes the file.
import React, { useRef, useState } from 'react';
import { CHAT_FILES_MAX, CHAT_FILE_SHRINK_FROM, CHAT_FILE_SHRINK_TO, FILE_WORDS, chatFileName, chatFileRefused, fileSize } from '../lib/chat-files';
import { C, SANS, AR, MiniBtn } from './chat-look';

// A big photo is made smaller first, so it goes out fast from a phone too. Whatever does not work: the photo goes as it is.
async function smaller(file) {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type || '') || (file.size <= CHAT_FILE_SHRINK_FROM && !/hei[cf]$/i.test(file.type))) { return file; }
  try {
    var pic = await createImageBitmap(file);
    var k = Math.min(1, CHAT_FILE_SHRINK_TO / Math.max(pic.width, pic.height));
    var box = document.createElement('canvas'); box.width = Math.max(1, Math.round(pic.width * k)); box.height = Math.max(1, Math.round(pic.height * k));
    var g = box.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, box.width, box.height); g.drawImage(pic, 0, 0, box.width, box.height);
    if (pic.close) { pic.close(); }
    var blob = await new Promise(function (resolve) { box.toBlob(resolve, 'image/jpeg', 0.86); });
    if (!blob || (blob.size >= file.size && !/hei[cf]$/i.test(file.type))) { return file; }
    return new File([blob], String(file.name || 'photo').replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch (e) { return file; }
}
// the bytes go straight to the store, to the one place the Hub just gave
async function putThere(place, file) {
  var m = await import('../lib/supabase');
  var r = await m.supabase.storage.from(place.bucket).uploadToSignedUrl(place.path, place.token, file, { contentType: file.type || 'application/octet-stream' });
  return !r.error;
}

var put = putThere;
export function setPutForTests(fn) { put = fn || putThere; }
// The trays, one per conversation ('new' = the conversation that is being started).
export function useChatFiles(callRef) {
  var kept = useRef({}); var next = useRef(0); var line = useRef(Promise.resolve()); // big photos are made smaller one after the other: ten at once are too much for a phone
  var [, setTick] = useState(0);
  var draw = function () { setTick(function (k) { return k + 1; }); };
  var of = function (slot) { return kept.current[slot] || []; };
  var here = function (slot, id) { return of(slot).filter(function (f) { return f.id === id; })[0] || null; };
  var gone = function (f) { try { if (f.look) { URL.revokeObjectURL(f.look); } } catch (e) { /* nothing to free */ } };
  function slotOf(id) { return Object.keys(kept.current).filter(function (s) { return here(s, id); })[0]; } // it may have been moved meanwhile
  async function up(id, raw) {
    var fail = function (why) { var s = slotOf(id); if (!s) { return; } Object.assign(here(s, id), { state: 'failed', why: why || FILE_WORDS.file_failed }); draw(); };
    try {
      line.current = line.current.then(function () { return slotOf(id) ? smaller(raw) : raw; }); var file = await line.current; var s1 = slotOf(id); if (!s1) { return; }
      var name = chatFileName(file.name);
      Object.assign(here(s1, id), { name: name || String(raw.name || 'File'), size: file.size }); draw();
      var no = chatFileRefused(file.name, file.size); if (no) { var f0 = here(slotOf(id), id); if (f0) { f0.final = true; } fail(FILE_WORDS[no]); return; }
      var place = await callRef.current({ action: 'file', name: name, size: file.size });
      if (!place || !place.ok) { fail(place && place.error); return; }
      if (!(await put(place, file))) { fail(); return; }
      var s2 = slotOf(id); if (!s2) { return; }
      Object.assign(here(s2, id), { state: 'ready', path: place.path }); draw();
    } catch (e) { fail(FILE_WORDS.file_failed + ' Check the internet connection.'); }
  }
  return {
    of: of,
    add: function (slot, list) {
      var all = Array.prototype.slice.call(list || []); if (!all.length || !slot) { return; }
      var room = CHAT_FILES_MAX - of(slot).length; var over = all.length > room;
      kept.current[slot] = of(slot).concat(all.slice(0, Math.max(0, room)).map(function (raw) {
        var look = ''; try { look = /^image\//.test(raw.type || '') ? URL.createObjectURL(raw) : ''; } catch (e) { look = ''; }
        return { id: ++next.current, name: chatFileName(raw.name) || 'File', size: raw.size, state: 'up', raw: raw, look: look };
      }));
      kept.current[slot].over = over; draw();
      of(slot).forEach(function (f) { if (f.state === 'up' && !f.going) { f.going = true; up(f.id, f.raw); } });
    },
    again: function (slot, id) { var f = here(slot, id); if (f && f.state === 'failed' && !f.final) { f.state = 'up'; f.why = ''; draw(); up(id, f.raw); } },
    remove: function (slot, id) { var f = here(slot, id); if (f) { gone(f); } kept.current[slot] = of(slot).filter(function (x) { return x.id !== id; }); draw(); },
    // a message went out with these: they leave the tray
    sent: function (slot, paths) { of(slot).forEach(function (f) { if (paths.indexOf(f.path) !== -1) { gone(f); } }); kept.current[slot] = of(slot).filter(function (f) { return paths.indexOf(f.path) === -1; }); draw(); },
    move: function (from, to) { if (from !== to && of(from).length) { kept.current[to] = of(to).concat(of(from)); kept.current[from] = []; draw(); } },
    // what goes with the message; null = one is still on its way, or did not go up: nothing is sent without it silently
    ready: function (slot) { return of(slot).every(function (f) { return f.state === 'ready'; }) ? of(slot).map(function (f) { return { path: f.path, name: f.name, size: f.size }; }) : null; },
    forget: function () { Object.keys(kept.current).forEach(function (s) { of(s).forEach(gone); }); kept.current = {}; draw(); },
  };
}

// + Photo, + File. A phone offers the camera, its photos or its files by itself.
export function AddFiles({ onAdd, disabled }) {
  var photo = useRef(null); var file = useRef(null);
  var picked = function (e) { var list = Array.prototype.slice.call(e.target.files || []); e.target.value = ''; if (list.length) { onAdd(list); } };
  var ask = function (r) { if (r.current && !disabled) { r.current.click(); } };
  return (
    <span data-hub-chats="add-files" style={{ display: 'inline-flex', gap: 8 }}>
      <input ref={photo} type="file" accept="image/*" multiple onChange={picked} tabIndex={-1} aria-hidden="true" style={{ display: 'none' }} />
      <input ref={file} type="file" multiple onChange={picked} tabIndex={-1} aria-hidden="true" style={{ display: 'none' }} />
      <MiniBtn mark="add-photo" gold disabled={disabled} onClick={function () { ask(photo); }}>+ Photo <span lang="ar" style={{ font: '600 12px ' + AR }}>صورة</span></MiniBtn>
      <MiniBtn mark="add-file" gold disabled={disabled} onClick={function () { ask(file); }}>+ File <span lang="ar" style={{ font: '600 12px ' + AR }}>ملف</span></MiniBtn>
    </span>
  );
}
// a picture that was copied (a screenshot) is pasted into the text box like words. Copied cells carry words too: then the words count.
export function pastedFiles(e) {
  try { var d = e.clipboardData; if (!d || !d.files || !d.files.length || d.getData('text/plain')) { return null; } var list = Array.prototype.slice.call(d.files); e.preventDefault(); return list; } catch (x) { return null; }
}

var small = { background: 'transparent', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, minHeight: 36, padding: '4px 10px', font: '700 12px ' + SANS, cursor: 'pointer', flex: '0 0 auto' };
var oneName = { display: 'block', font: '600 13px/1.35 ' + SANS, color: C.text, overflowWrap: 'anywhere' };

// what goes with the next message
export function FileTray({ files, onRemove, onAgain }) {
  if (!files || (!files.length && !files.over)) { return null; }
  return (
    <div data-hub-chats="tray" style={{ marginBottom: 8, maxHeight: 190, overflowY: 'auto', border: files.length ? '1px solid ' + C.line2 : 0, borderRadius: 2 }}>
      {files.map(function (f) {
        var bad = f.state === 'failed';
        return (
          <div key={f.id} data-hub-chats="tray-file" data-state={f.state} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', borderTop: '1px solid ' + C.line, background: '#000000' }}>
            {f.look ? <img src={f.look} alt="" style={{ width: 40, height: 40, objectFit: 'cover', flex: '0 0 auto' }} /> : <span aria-hidden="true" style={{ width: 40, textAlign: 'center', font: '400 20px ' + SANS, flex: '0 0 auto' }}>📎</span>}
            <span style={{ flex: '1 1 auto', minWidth: 0 }}>
              <span dir="auto" style={oneName}>{f.name}</span>
              <span role={bad ? 'alert' : undefined} style={{ display: 'block', font: '600 12px/1.4 ' + SANS, color: bad ? C.red : f.state === 'ready' ? C.green : C.amber }}>{bad ? f.why : f.state === 'ready' ? 'Ready · ' + fileSize(f.size) : 'Uploading…'}</span>
            </span>
            {bad && !f.final ? <button type="button" data-hub-chats="tray-again" onClick={function () { onAgain(f.id); }} style={Object.assign({}, small, { borderColor: C.gold, color: C.gold })}>Try again</button> : null}
            <button type="button" data-hub-chats="tray-remove" aria-label={'Remove ' + f.name} onClick={function () { onRemove(f.id); }} style={small}>Remove</button>
          </div>
        );
      })}
      {files.over ? <div role="alert" style={{ font: '600 12px/1.4 ' + SANS, color: C.amber, padding: '6px 8px' }}>{FILE_WORDS.file_many} The rest was not added.</div> : null}
    </div>
  );
}

// the files of a line that was sent: a photo shows, anything else is one row with Open and Save
export function LineFiles({ line }) {
  var files = (line && line.files) || [];
  if (line && line.files_failed) { return <div data-hub-chats="files-failed" style={{ font: '600 12.5px/1.4 ' + SANS, color: C.amber, marginTop: 6 }}>The file could not be opened right now. Close Messages and open this conversation again.</div>; }
  if (!files.length) { return null; }
  var link = { display: 'inline-flex', alignItems: 'center', color: C.gold, border: '1px solid ' + C.gold, borderRadius: 2, minHeight: 34, padding: '2px 10px', font: '700 12px ' + SANS, textDecoration: 'none' };
  return (
    <div data-hub-chats="line-files" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
      {files.map(function (f, i) {
        return (
          <div key={i} data-hub-chats="line-file" style={{ border: '1px solid ' + C.line2, borderRadius: 2, background: '#000000', padding: 8 }}>
            {f.picture && f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer" aria-label={'Open ' + f.name} style={{ display: 'block', marginBottom: 6 }}><img src={f.url} alt={f.name} loading="lazy" style={{ display: 'block', width: '100%', height: 200, objectFit: 'contain' }} /></a> : null}
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span style={{ flex: '1 1 120px', minWidth: 0 }}><span dir="auto" style={oneName}>{f.picture ? '' : '📎 '}{f.name}</span><span style={{ font: '400 12px/1.4 ' + SANS, color: C.sub }}>{fileSize(f.size)}{!f.save ? ' · This file could not be opened right now.' : ''}</span></span>
              {f.url ? <a data-hub-chats="file-open" href={f.url} target="_blank" rel="noopener noreferrer" style={link}>Open</a> : null}
              {f.save ? <a data-hub-chats="file-save" href={f.save} target="_blank" rel="noopener noreferrer" style={link}>Save</a> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
