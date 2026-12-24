'use client';
// v55.83-SN — the actual bill, on the Bills screen.
// Max, Nov 14: "If I see all the, you know, the AI stuff about it and stuff like that, where do I view the bill?"
// Shows the bill document next to what the AI read. Private link (1 hour), never a public link for 'pv/' files.
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { docBucket, docKind, docName, newDocPath, DOC_ACCEPT, DOC_MAX_BYTES } from '../lib/bill-doc';
import cardCss from './BillCard.module.css';

export default function BillDocViewer(props) {
  var bill = props.bill || {};
  var path = bill.attachment_path || '';
  var kind = docKind(path);
  var s1 = useState(''); var url = s1[0]; var setUrl = s1[1];
  var s2 = useState(''); var err = s2[0]; var setErr = s2[1];
  var s3 = useState(false); var busy = s3[0]; var setBusy = s3[1];
  var fileRef = useRef(null);
  // v55.83-AJH — one vendor statement for several bills: also = this vendor's other bills with no file (only the bill card passes it)
  var also = props.also || [];
  var s4 = useState({}); var ticked = s4[0]; var setTicked = s4[1];
  var alsoIds = also.filter(function (o) { return ticked[o.id]; }).map(function (o) { return o.id; });

  useEffect(function () {
    var live = true;
    setUrl(''); setErr('');
    if (!path) { return function () { live = false; }; }
    supabase.storage.from(docBucket(path)).createSignedUrl(path, 3600).then(function (r) {
      if (!live) { return; }
      var u = r && r.data && r.data.signedUrl;
      if (u) { setUrl(u); } else { setErr('The bill file could not be opened. It may have been removed from storage.'); }
    }).catch(function () { if (live) { setErr('The bill file could not be opened. Check your connection and try again.'); } });
    return function () { live = false; };
  }, [path]);

  function attach(e) {
    var f = e.target.files && e.target.files[0];
    if (!f) { return; }
    if (f.size > DOC_MAX_BYTES) { setErr('That file is larger than 15 MB. Attach a smaller PDF or photo.'); e.target.value = ''; return; }
    setBusy(true); setErr('');
    var p = newDocPath(f.name);
    supabase.storage.from('bills-private').upload(p, f, { upsert: false }).then(function (r) {
      if (r && r.error) { throw new Error('upload'); }
      return props.api(Object.assign({ action: 'attach_bill_file', bill_id: bill.id, attachment_path: p }, alsoIds.length ? { also_bill_ids: alsoIds } : {}));
    }).then(function (j) {
      setBusy(false);
      if (j && j.ok) { setTicked({}); if (props.toast) { props.toast.success(j.attached > 1 ? 'File attached to ' + j.attached + ' bills.' : 'Bill file attached.'); if ((j.not_attached || []).length && props.toast.error) { props.toast.error('Not attached to: ' + j.not_attached.join(', ') + '. Open those bills and try again.'); } } if (props.onChanged) { props.onChanged(); } }
      else { setErr((j && j.error) || 'The file was not attached.'); }
    }).catch(function () { setBusy(false); setErr('The file did not upload. Try again.'); });
  }

  var box = { background: '#ffffff', color: '#0f172a', border: '1px solid #cbd5e1' };
  // plain (the bill card): no second frame and no second heading
  return <div className={props.plain ? '' : 'rounded-xl p-3'} style={props.plain ? { color: '#0f172a' } : box}>
    <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
      {(!props.plain || path) && <div className="text-[12px] font-extrabold" style={{ color: '#0f172a' }}>{props.plain ? docName(path) : '📄 The bill' + (path ? ' · ' + docName(path) : '')}</div>}
      {url && <a href={url} target="_blank" rel="noopener noreferrer" className="px-3 py-1 rounded-lg text-[11px] font-extrabold"
        style={{ background: '#1e293b', color: '#ffffff' }}>Open full size ↗</a>}
    </div>
    {!path && <div>
      <div className="text-[12px] mb-2" style={{ color: '#334155' }}>No file is attached to this bill. It was typed in by hand, or its file did not save when it was imported.</div>
      {props.canManage && <div>
        {also.length > 0 && <div className={cardCss.also} data-testid="also-bills">
          <div><span>{'Is it a statement with more bills on it? Tick them (' + alsoIds.length + ' of ' + also.length + ')'}</span>
            <button type="button" className={cardCss.link} onClick={function () { var n = {}; if (alsoIds.length < also.length) { also.forEach(function (o) { n[o.id] = true; }); } setTicked(n); }}>{alsoIds.length < also.length ? 'Tick all' : 'Tick none'}</button></div>
          <ul>{also.map(function (o) { return <li key={o.id}><label><input type="checkbox" checked={!!ticked[o.id]} disabled={busy} onChange={function (e) { var n = Object.assign({}, ticked); n[o.id] = e.target.checked; setTicked(n); }} />
            <span>{'Bill ' + (o.bill_number || '(no number)')}</span><span>{o.bill_date || ''}</span><span>{'$' + (Number(o.total_amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></label></li>; })}</ul>
        </div>}
        <input ref={fileRef} type="file" accept={DOC_ACCEPT} onChange={attach} className="nt-light" style={{ display: 'none' }} />
        <button onClick={function () { if (fileRef.current) { fileRef.current.click(); } }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold"
          style={{ background: '#047857', color: '#ffffff' }}>{busy ? 'Attaching…' : alsoIds.length ? '＋ Attach the statement to ' + (alsoIds.length + 1) + ' bills' : '＋ Attach the bill (PDF or photo)'}</button>
      </div>}
    </div>}
    {path && !url && !err && <div className="text-[12px]" style={{ color: '#334155' }}>Opening the bill…</div>}
    {url && kind === 'pdf' && <iframe title="Bill document" src={url} style={{ width: '100%', height: '70vh', minHeight: 420, border: '1px solid #e2e8f0', borderRadius: 8, background: '#ffffff' }} />}
    {url && kind === 'image' && <a href={url} target="_blank" rel="noopener noreferrer"><img alt="Bill document" src={url} style={{ maxWidth: '100%', borderRadius: 8, border: '1px solid #e2e8f0' }} /></a>}
    {url && kind === 'other' && <div className="text-[12px]" style={{ color: '#334155' }}>This file type cannot be shown here. Use “Open full size”.</div>}
    {url && kind === 'pdf' && <div className="text-[10px] mt-1" style={{ color: '#475569' }}>On a phone, a PDF may show only its first page here. “Open full size” shows all of it.</div>}
    {err && <div className="mt-2 rounded-lg px-3 py-2 text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#b91c1c', border: '1px solid #fca5a5' }}>{'⛔ ' + err}</div>}
  </div>;
}

// A button that shows / hides the bill inside another panel (used in the validation checks).
export function BillDocToggle(props) {
  var s = useState(false); var open = s[0]; var setOpen = s[1];
  var has = !!(props.bill && props.bill.attachment_path);
  return <div className="mb-2">
    <button onClick={function () { setOpen(!open); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold"
      style={{ background: '#1e293b', color: '#ffffff' }}>{open ? 'Hide the bill' : (has ? '📄 View the bill' : '📄 View the bill (no file attached)')}</button>
    {open && <div className="mt-2"><BillDocViewer bill={props.bill} api={props.api} toast={props.toast} canManage={props.canManage} onChanged={props.onChanged} /></div>}
  </div>;
}
