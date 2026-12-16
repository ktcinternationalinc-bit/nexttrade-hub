import React, { useState } from 'react';

export default function BankCompanyForm({ submit, onCreated }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const button = { color: '#121212', background: '#fbbf24', padding: '7px 12px', fontWeight: 700, borderRadius: 3, fontSize: 13 };
  async function save() {
    if (saving) return;
    setSaving(true);
    setMessage('');
    try {
      const result = await submit({ action: 'add_company', name });
      if (!result?.ok || !result.company) { setMessage(result?.error || 'Check the company list before retrying.'); return; }
      setMessage(result.company.name + ' added. Select the company when you connect its bank or add its statement account.');
      setOpen(false);
      setName('');
      onCreated(result.company);
    } catch (_) { setMessage('Company creation could not be confirmed. Refresh the company list before retrying.'); }
    finally { setSaving(false); }
  }
  return <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 13 }}>
    {!open ? <button type="button" style={button} onClick={() => { setOpen(true); setMessage(''); }}>+ Add company</button> :
      <>
        <label>Company name <input autoFocus maxLength={100} value={name} disabled={saving}
          onChange={e => setName(e.target.value)} placeholder="Legal company name"
          style={{ border: '1px solid #777', color: '#f5f5f5', background: '#111', padding: '6px 8px' }} /></label>
        <button type="button" style={button} disabled={saving || name.trim().length < 2} onClick={save}>{saving ? 'Saving…' : 'Create company'}</button>
        <button type="button" disabled={saving} onClick={() => { setOpen(false); setMessage(''); }}>Cancel</button>
        <span>Super admin only. Bank connections and statements stay separate from Wave.</span>
      </>}
    {message && <span role="status">{message}</span>}
  </div>;
}
