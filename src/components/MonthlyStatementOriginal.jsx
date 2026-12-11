'use client';

import { useEffect, useRef, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { sealStatementOriginal, openStatementOriginal, MAX_ORIGINAL_BYTES, MIN_PASSPHRASE_LENGTH } from '../lib/sealed-statement-original';

const button = 'rounded border border-slate-500 px-3 py-1.5 text-sm disabled:opacity-50';
const input = 'rounded border border-slate-500 bg-slate-900 px-2 py-1.5 text-sm text-slate-100';
const endpoint = '/api/accounting/monthly-statement-original';

async function archiveCall(context, action, fields = {}, signal) {
  const r = await hubFetch(endpoint, { method: 'POST', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...context, action, ...fields }) });
  const answer = await r.json();
  if (!r.ok || !answer.ok) {
    const error = new Error(answer.error || 'The archive could not confirm the request.');
    error.status = r.status;
    throw error;
  }
  return answer.data;
}

export default function MonthlyStatementOriginal({ company, month, accountId, canReview, statementVersion = 0 }) {
  const version = Number.isSafeInteger(statementVersion) && statementVersion > 0 ? statementVersion : 0;
  return <OriginalVersions key={[company, month, accountId, version, canReview].join('/')}
    company={company} month={month} accountId={accountId} canReview={canReview} version={version} />;
}

function OriginalVersions({ company, month, accountId, canReview, version }) {
  const [selected, setSelected] = useState(version);
  return <section aria-label="Original statement files" className="my-4 rounded border border-slate-700 p-4">
    <h3 className="font-semibold">Original statement files</h3>
    <p className="my-2 text-sm text-slate-300">Files are encrypted on this device before upload. You need the same archive passphrase to download an original. Keep it in your organization’s password manager. The Hub cannot recover it.</p>
    {version > 0 && <label className="mb-2 block text-sm">Filed with{' '}
      <select className={input} value={selected} onChange={e => setSelected(Number(e.target.value))}>
        <option value={0}>Account and month only</option>
        {Array.from({ length: version }, (_, i) => i + 1).reverse().map(v => <option key={v} value={v}>Statement revision {v}</option>)}
      </select></label>}
    <OriginalFiles key={selected} company={company} month={month} accountId={accountId} canReview={canReview} statementVersion={selected} />
  </section>;
}

function OriginalFiles({ company, month, accountId, canReview, statementVersion }) {
  const context = { company, month, accountId, statementVersion };
  const [records, setRecords] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [fileReady, setFileReady] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const selectedFile = useRef(null), chooser = useRef(null), phrase = useRef(null), confirm = useRef(null);
  const mounted = useRef(false), pending = useRef(null), running = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    archiveCall({ company, month, accountId, statementVersion }, 'list', {}, controller.signal)
      .then(r => { if (!controller.signal.aborted) setRecords(r); })
      .catch(() => { if (!controller.signal.aborted) setNotice('Could not load the archive. Refresh the list.'); });
    return () => { mounted.current = false; controller.abort(); selectedFile.current = null; pending.current = null; };
  }, [company, month, accountId, statementVersion]);

  async function work(fn) {
    if (running.current) return;
    running.current = true;
    setBusy(true); setNotice('');
    try { await fn(); }
    catch (error) { if (mounted.current) setNotice(error.status ? error.message : 'The operation could not be confirmed. Check the passphrase or refresh the archive.'); }
    finally { running.current = false; if (mounted.current) setBusy(false); }
  }
  async function refresh() {
    const next = await archiveCall(context, 'list');
    if (mounted.current) setRecords(next);
  }
  function takePhrase() { const value = phrase.current.value; phrase.current.value = ''; return value; }
  function choose(event) {
    const f = event.target.files?.[0];
    event.target.value = '';
    if (!f) return;
    if (!f.size || f.size > MAX_ORIGINAL_BYTES) { selectedFile.current = null; setFileReady(false); setNotice('Choose a PDF up to 3 MiB.'); return; }
    selectedFile.current = f;
    setFileReady(true); setNotice('PDF selected on this device.');
  }
  async function save() {
    if (!pending.current) {
      if (!selectedFile.current || !records) return;
      const pass = takePhrase(), repeat = confirm.current.value; confirm.current.value = '';
      if (pass.length < MIN_PASSPHRASE_LENGTH || pass !== repeat) { setNotice('Enter the same archive passphrase twice. Use at least ' + MIN_PASSPHRASE_LENGTH + ' characters.'); return; }
      const file = selectedFile.current;
      let cipher;
      try { cipher = await sealStatementOriginal(file, pass, context); }
      catch (error) {
        const safe = ['Choose a PDF original up to 3 MiB.', 'Open the Hub in a secure browser to lock or unlock an original.',
          'Use a unique unlock phrase of at least 16 characters. A password manager can generate one.'];
        if (mounted.current) setNotice(safe.includes(error.message) ? error.message : 'The file could not be encrypted on this device. No file was uploaded.');
        return;
      }
      if (!mounted.current) return;
      pending.current = { requestId: crypto.randomUUID(), expectedCount: records.count, cipher_b64: cipher };
      selectedFile.current = null; setFileReady(false);
    }
    const request = pending.current;
    try { await archiveCall(context, 'save', request); }
    catch (error) {
      if (!mounted.current) return;
      if ([400, 403, 404, 409, 413, 415].includes(error.status)) { pending.current = null; setUncertain(false); }
      else { setUncertain(true); setNotice('Save unconfirmed. Retry the same upload or refresh to check the archive.'); return; }
      throw error;
    }
    if (!mounted.current) return;
    pending.current = null; setUncertain(false);
    try { await refresh(); }
    catch { if (mounted.current) { setRecords(null); setNotice('Original saved. Refresh the list to display it.'); } return; }
    if (mounted.current) setNotice('Original saved in the Hub archive.');
  }
  async function download(row) {
    const pass = takePhrase();
    if (!pass) { setNotice('Enter the archive passphrase before downloading.'); return; }
    const saved = await archiveCall(context, 'get', { id: row.id });
    if (!mounted.current) return;
    let bytes;
    try { bytes = await openStatementOriginal(saved.cipher_b64, pass, context); }
    catch { if (mounted.current) setNotice('Unable to unlock this original. Check the passphrase.'); return; }
    try {
      if (!mounted.current) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'statement-' + month + '-original-' + row.version + '.pdf';
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setNotice('Original downloaded to this device.');
    } finally { bytes.fill(0); }
  }
  return <div className="space-y-3">
    <label className="block text-sm">Archive passphrase{' '}
      <input ref={phrase} type="password" autoComplete="off" spellCheck={false} maxLength={512} className={input} /></label>
    {canReview && <div className="flex flex-wrap items-center gap-2">
      <input ref={chooser} type="file" accept="application/pdf,.pdf" hidden onChange={choose} aria-label="Original PDF" />
      <button type="button" className={button} disabled={busy || uncertain} onClick={() => chooser.current.click()}>Choose original PDF</button>
      {fileReady && <label className="text-sm">Confirm passphrase{' '}<input ref={confirm} type="password" autoComplete="off" maxLength={512} className={input} /></label>}
      <button type="button" className={button} disabled={busy || !records || (!fileReady && !uncertain)} onClick={() => work(save)}>{uncertain ? 'Retry same upload' : 'Archive original'}</button>
    </div>}
    {records && (records.originals.length ? <ul className="space-y-1">{records.originals.map(row => <li key={row.id} className="flex flex-wrap items-center gap-3">
      <span className="text-sm">Original {row.version} · {new Date(row.stored_at).toLocaleDateString()}</span>
      <button type="button" className={button} disabled={busy} aria-label={'Download original ' + row.version} onClick={() => work(() => download(row))}>Download original</button>
    </li>)}</ul> : <p className="text-sm text-slate-300">No originals filed here yet.</p>)}
    <button type="button" className={button} disabled={busy} onClick={() => work(refresh)}>Refresh originals</button>
    {notice && <p role="status" className="text-sm">{notice}</p>}
  </div>;
}
