'use client';
import { useState, useEffect, useCallback } from 'react';
import { supabase, dbInsert, dbUpdate, auditWrite } from '../lib/supabase'; // auditWrite: audit coverage (Max 9 Dec) for the direct writes below
import { fetchUserAdmin } from '../lib/user-admin-client';
import { EXPENSE_CATS } from '../lib/utils';
import TranslationPanel from './TranslationPanel';
import AIMemorySettingsPanel from './AIMemorySettingsPanel';
import CustomsRateLibrary from './CustomsRateLibrary';
import BusinessEntitiesPanel from './BusinessEntitiesPanel';
import AccountingVisibilityPanel from './AccountingVisibilityPanel';
import BankBalancePermissions from './BankBalancePermissions'; // eslint-disable-line no-unused-vars -- v55.83-RI: its two grants now live in BankingAccessPanel
import BankingAccessPanel, { BANKING_KEYS } from './BankingAccessPanel'; // v55.83-RI
import { permFamily } from '../lib/permission-aliases'; // v55.83-UG
import { hubFetch } from '../lib/hub-fetch'; // v55.83-WW — switches are saved by the server
import { ACCOUNTANT_PERMS, accountantPerm } from '../lib/accountant-access'; // accountant access per company (Max 5 Dec)
import { openGmailConnect } from '../lib/gmail-connect-client'; // 5 Dec 2026 — Connect Gmail uses a signed link for the signed-in person
import ClickBooksOperatorPermissions from './ClickBooksOperatorPermissions';
import { PERSONALITIES } from './AIGreeter';
// v55.83-A.6.27.NEXT (Issue 7) — kill deactivated users leaking into Settings grids.
// Existing helper rejects both active===false AND active===null (legacy bug).
import { isActiveUser, filterActiveUsers } from '../lib/active-users';

// ============================================================
// VoiceSettingsPanel — per-user "Hey Bob" toggle + diagnostics.
// Writes users.voice_enabled. Also surfaces current browser support.
// ============================================================
function VoiceSettingsPanel({ userProfile, toast }) {
  var [enabled, setEnabled] = useState(userProfile?.voice_enabled !== false);
  var [saving, setSaving] = useState(false);
  var myId = userProfile?.id;
  // Detect browser support client-side only
  var [support, setSupport] = useState({ kind: 'checking' });
  useEffect(function() {
    if (typeof window === 'undefined') return;
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var ua = (navigator.userAgent || '').toLowerCase();
    var isFirefox = /firefox|fxios/.test(ua);
    var isSafari = /safari/.test(ua) && !/chrome|chromium|crios|edg/.test(ua);
    if (!SR && isFirefox) setSupport({ kind: 'firefox' });
    else if (!SR) setSupport({ kind: 'unsupported' });
    else if (isSafari) setSupport({ kind: 'safari' });
    else setSupport({ kind: 'ok' });
  }, []);
  var toggle = async function(v) {
    if (!myId) return;
    setSaving(true);
    try {
      await supabase.from('users').update({ voice_enabled: v }).eq('id', myId);
      setEnabled(v);
      if (toast) toast.success(v ? 'Voice ON — say "Hey Nadia"' : 'Voice OFF');
    } catch (e) { if (toast) toast.error(e.message); }
    setSaving(false);
  };

  // v51.2 — per-user voice customization. Reads users.voice_settings JSONB.
  // When the column doesn't exist yet (new install), save is a no-op with
  // a friendly message. Defaults match /api/tts defaults.
  var initialVoice = {};
  try {
    var raw = userProfile && userProfile.voice_settings;
    if (typeof raw === 'string') raw = JSON.parse(raw);
    if (raw && typeof raw === 'object') initialVoice = raw;
  } catch (e) {}
  var [voiceId, setVoiceId] = useState(initialVoice.voice_id || '');
  var [stability, setStability] = useState(initialVoice.stability != null ? initialVoice.stability : 0.5);
  var [similarity, setSimilarity] = useState(initialVoice.similarity != null ? initialVoice.similarity : 0.75);
  var [style, setStyle] = useState(initialVoice.style != null ? initialVoice.style : 0.0);
  var [speakerBoost, setSpeakerBoost] = useState(initialVoice.speaker_boost !== false);
  var [previewing, setPreviewing] = useState(false);
  var [savingVoice, setSavingVoice] = useState(false);

  // Curated list of well-known ElevenLabs voices. Users can also paste a
  // custom voice_id from their ElevenLabs account (e.g. a cloned voice).
  var PRESET_VOICES = [
    { id: '', label: 'Default (Rachel — professional female)' },
    { id: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel — calm, professional' },
    { id: 'AZnzlk1XvdvUeBnXmlld', label: 'Domi — younger, energetic' },
    { id: 'EXAVITQu4vr4xnSDxMaL', label: 'Bella — soft, friendly' },
    { id: 'ErXwobaYiN019PkySvjV', label: 'Antoni — warm male' },
    { id: 'VR6AewLTigWG4xSOukaG', label: 'Arnold — strong male' },
    { id: 'pNInz6obpgDQGcFmaJgB', label: 'Adam — deep male' },
    { id: 'yoZ06aMxZJJ28mfd3POQ', label: 'Sam — young, clear male' },
  ];

  var saveVoice = async function() {
    if (!myId) return;
    setSavingVoice(true);
    try {
      var prefs = {
        voice_id: voiceId || null,
        stability: Number(stability),
        similarity: Number(similarity),
        style: Number(style),
        speaker_boost: !!speakerBoost
      };
      var res = await supabase.from('users').update({ voice_settings: prefs }).eq('id', myId);
      if (res && res.error) {
        // Likely the column doesn't exist yet.
        if (/column|schema|voice_settings/i.test(res.error.message || '')) {
          if (toast) toast.warning('Voice settings column missing. Run: ALTER TABLE users ADD COLUMN IF NOT EXISTS voice_settings JSONB;');
        } else {
          throw res.error;
        }
      } else if (toast) {
        toast.success('Voice saved — next thing Nadia says will use it.');
      }
    } catch (e) {
      if (toast) toast.error(e.message || 'Failed to save voice');
    }
    setSavingVoice(false);
  };

  var previewVoice = async function() {
    setPreviewing(true);
    try {
      var res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: 'Hello, this is how I will sound when I speak to you.',
          voiceId: voiceId || undefined,
          stability: Number(stability),
          similarity: Number(similarity),
          style: Number(style),
          speakerBoost: !!speakerBoost
        })
      });
      if (!res.ok) throw new Error('Preview failed');
      var blob = await res.blob();
      var audio = new Audio(URL.createObjectURL(blob));
      audio.onended = function() { setPreviewing(false); };
      audio.onerror = function() { setPreviewing(false); };
      audio.play();
    } catch (e) {
      setPreviewing(false);
      if (toast) toast.error(e.message || 'Preview failed');
    }
  };

  return (
    <div className="bg-white rounded-xl p-5 max-w-2xl">
      <h3 className="text-lg font-bold mb-2">🎙️ Voice Assistant ("Hey Nadia")</h3>
      <p className="text-xs text-slate-500 mb-4">Continuous listening — say "Hey Nadia" on any page and she'll respond. Cross-tab aware.</p>

      {/* Main toggle */}
      <div className="flex items-center justify-between p-4 rounded-lg bg-slate-50 mb-3">
        <div>
          <div className="text-sm font-bold">Enable voice</div>
          <div className="text-[11px] text-slate-500">Your personal preference. Stays on across logouts.</div>
        </div>
        <label className="relative inline-flex items-center cursor-pointer">
          <input type="checkbox" checked={enabled} disabled={saving} onChange={function(e) { toggle(e.target.checked); }} className="sr-only peer" />
          <div className="w-12 h-6 bg-slate-300 peer-checked:bg-emerald-500 rounded-full transition peer-disabled:opacity-50">
            <div className={'w-5 h-5 bg-white rounded-full shadow transition transform ' + (enabled ? 'translate-x-6' : 'translate-x-0.5') + ' translate-y-0.5'} />
          </div>
        </label>
      </div>

      {/* v51.2 — Voice customization. Pick a voice + tune delivery. */}
      <div className="p-4 rounded-lg border border-slate-200 mb-3">
        <div className="flex items-center justify-between mb-3">
          <div className="text-sm font-bold">How Nadia sounds</div>
          <button
            type="button"
            onClick={previewVoice}
            disabled={previewing}
            className="px-3 py-1 rounded text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:bg-slate-300">
            {previewing ? 'Playing…' : '🔊 Preview'}
          </button>
        </div>

        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Voice</label>
        <select
          value={voiceId}
          onChange={function(e) { setVoiceId(e.target.value); }}
          className="w-full mb-3 text-xs border border-slate-300 rounded px-2 py-1.5">
          {PRESET_VOICES.map(function(v) {
            return <option key={v.id || 'default'} value={v.id}>{v.label}</option>;
          })}
        </select>

        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Or paste a custom ElevenLabs voice ID (for cloned voices)</label>
        <input
          type="text"
          value={voiceId}
          onChange={function(e) { setVoiceId(e.target.value); }}
          placeholder="e.g. 21m00Tcm4TlvDq8ikWAM"
          className="w-full mb-3 text-xs border border-slate-300 rounded px-2 py-1.5 font-mono" />

        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
          Stability: {Number(stability).toFixed(2)} <span className="text-slate-400">(0 = expressive, 1 = monotone)</span>
        </label>
        <input type="range" min="0" max="1" step="0.05" value={stability}
          onChange={function(e) { setStability(e.target.value); }}
          className="w-full mb-3" />

        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
          Similarity: {Number(similarity).toFixed(2)} <span className="text-slate-400">(how closely to match the reference voice)</span>
        </label>
        <input type="range" min="0" max="1" step="0.05" value={similarity}
          onChange={function(e) { setSimilarity(e.target.value); }}
          className="w-full mb-3" />

        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
          Style: {Number(style).toFixed(2)} <span className="text-slate-400">(0 = neutral, higher = more exaggerated delivery)</span>
        </label>
        <input type="range" min="0" max="1" step="0.05" value={style}
          onChange={function(e) { setStyle(e.target.value); }}
          className="w-full mb-3" />

        <label className="flex items-center gap-2 text-[11px] text-slate-700 mb-3">
          <input type="checkbox" checked={speakerBoost} onChange={function(e) { setSpeakerBoost(e.target.checked); }} />
          Speaker boost (enhanced clarity)
        </label>

        <button
          type="button"
          onClick={saveVoice}
          disabled={savingVoice}
          className="px-4 py-1.5 rounded text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:bg-slate-300">
          {savingVoice ? 'Saving…' : 'Save voice'}
        </button>
        <p className="text-[10px] text-slate-500 mt-2">
          New settings apply to the next thing Nadia says. If you don't have the ElevenLabs paid plan, some voices may be blocked.
        </p>
      </div>

      {/* Browser support */}
      <div className="p-4 rounded-lg border border-slate-200 mb-3">
        <div className="text-xs font-bold mb-2">Browser support</div>
        {support.kind === 'ok' && <div className="text-[11px] text-emerald-600">✅ This browser supports continuous voice — "Hey Nadia" will listen automatically.</div>}
        {support.kind === 'safari' && <div className="text-[11px] text-amber-900 font-semibold">⚠️ Safari supports voice but re-starts after each utterance. Works — just slightly less seamless than Chrome.</div>}
        {support.kind === 'firefox' && <div className="text-[11px] text-rose-600">❌ Firefox does NOT support speech recognition. Use Chrome/Safari/Edge for voice. Push-to-talk via Space bar still works.</div>}
        {support.kind === 'unsupported' && <div className="text-[11px] text-rose-600">❌ No speech recognition in this browser. Update browser or switch to Chrome.</div>}
        {support.kind === 'checking' && <div className="text-[11px] text-slate-400">Checking...</div>}
      </div>

      {/* How to */}
      <div className="p-4 rounded-lg bg-indigo-50 border border-indigo-100">
        <div className="text-xs font-bold text-indigo-700 mb-1.5">How to use</div>
        <ul className="text-[11px] text-indigo-900 space-y-1 list-disc ml-4">
          <li>Say "Hey Nadia, what's on my calendar" — the indicator pill bottom-left flashes, Nadia responds.</li>
          <li>To interrupt Nadia while she's speaking, click the ⏹ Stop button or the Mute button.</li>
          <li>Hold Spacebar anywhere (except text boxes) for push-to-talk.</li>
          <li>Click the pill's <strong>OFF</strong> button to pause voice for the rest of this session.</li>
        </ul>
      </div>
    </div>
  );
}

// ============================================================
// AdminToolsPanel — one-click maintenance actions for super admins.
// Currently hosts: Sales auto-categorization (learn / predict / backfill).
// ============================================================
function AdminToolsPanel({ toast }) {
  var [stats, setStats] = useState(null);
  var [running, setRunning] = useState(null);
  var [result, setResult] = useState(null);
  var loadStats = async function() {
    try {
      var res = await hubFetch('/api/categorize-sales');
      var data = await res.json();
      setStats(data);
    } catch (e) { setStats({ error: e.message }); }
  };
  useEffect(function() { loadStats(); }, []);

  var call = async function(action, opts) {
    setRunning(action); setResult(null);
    try {
      var body = Object.assign({ action: action }, opts || {});
      var res = await hubFetch('/api/categorize-sales', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      var data = await res.json();
      setResult(data);
      if (data.ok && toast) toast.success('Done: ' + action);
      else if (toast) toast.error(data.error || 'Unknown error');
      await loadStats();
    } catch (e) { if (toast) toast.error(e.message); setResult({ ok: false, error: e.message }); }
    setRunning(null);
  };

  return (
    <div className="bg-white rounded-xl p-5 max-w-3xl">
      <h3 className="text-lg font-bold mb-2">🛠️ Admin Tools</h3>
      <p className="text-xs text-slate-500 mb-4">Super-admin maintenance — long-running operations, category backfill, data hygiene.</p>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 mb-4">
        <div className="rounded-lg p-3 bg-emerald-50">
          <div className="text-[10px] text-emerald-700 uppercase tracking-wide">Category Memories</div>
          <div className="text-2xl font-extrabold text-emerald-600">{stats?.memory_count ?? '—'}</div>
        </div>
        <div className="rounded-lg p-3 bg-amber-50">
          <div className="text-[10px] text-amber-900 uppercase tracking-wide">Uncategorized Invoices</div>
          <div className="text-2xl font-extrabold text-amber-600">{stats?.uncategorized_invoice_count ?? '—'}</div>
        </div>
      </div>

      {/* Actions */}
      <div className="space-y-3">
        <div className="p-4 rounded-lg border border-slate-200">
          <div className="flex justify-between items-start mb-2">
            <div className="flex-1 mr-3">
              <div className="text-sm font-bold">1. Learn from past invoices</div>
              <div className="text-[11px] text-slate-500">Scan every already-categorized invoice and build a memory of which customers + keywords map to which categories. Safe — doesn't change any invoices.</div>
            </div>
            <button disabled={!!running} onClick={function() { call('learn'); }}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-blue-500 text-white disabled:opacity-50 whitespace-nowrap">
              {running === 'learn' ? '...' : 'Learn'}
            </button>
          </div>
        </div>

        <div className="p-4 rounded-lg border border-slate-200">
          <div className="flex justify-between items-start mb-2">
            <div className="flex-1 mr-3">
              <div className="text-sm font-bold">2. Backfill — dry run (preview only)</div>
              <div className="text-[11px] text-slate-500">Shows how many uncategorized invoices WOULD get filled in and which category. Doesn't change anything.</div>
            </div>
            <button disabled={!!running} onClick={function() { call('backfill', { dry_run: true, min_confidence: 0.6 }); }}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-amber-500 text-white disabled:opacity-50 whitespace-nowrap">
              {running === 'backfill' ? '...' : 'Preview'}
            </button>
          </div>
        </div>

        <div className="p-4 rounded-lg border border-rose-200 bg-rose-50">
          <div className="flex justify-between items-start mb-2">
            <div className="flex-1 mr-3">
              <div className="text-sm font-bold text-rose-700">3. Backfill — apply (writes to invoices)</div>
              <div className="text-[11px] text-rose-600">Fills in categories on all empty invoices where confidence ≥ 60%. ONLY run after reviewing the preview numbers. Run "Learn" first.</div>
            </div>
            <button disabled={!!running} onClick={function() {
                if (!confirm('Apply backfill — this UPDATES invoices in the database. Continue?')) return;
                call('backfill', { dry_run: false, min_confidence: 0.6 });
              }}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-rose-500 text-white disabled:opacity-50 whitespace-nowrap">
              {running === 'backfill' ? '...' : 'Apply'}
            </button>
          </div>
        </div>
      </div>

      {/* Result */}
      {result && (
        <div className="mt-4 p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[10px] font-bold mb-1 text-slate-600">Last result</div>
          <pre className="text-[10px] text-slate-700 whitespace-pre-wrap overflow-x-auto">{JSON.stringify(result, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

const ROLES = [
  { v: 'super_admin', l: '🔴 Super Admin', c: 'text-red-500' },
  { v: 'admin', l: '🟣 Admin/Manager', c: 'text-purple-500' },
  { v: 'team', l: '🔵 Team Member', c: 'text-blue-500' },
  { v: 'viewer', l: '⚪ Viewer', c: 'text-slate-500' },
  { v: 'accountant', l: '🧾 Accountant (Tax pack only)', c: 'text-emerald-500' }, // Tax pack 5 Dec 2026 — grants nothing by itself; switch on "Tax pack: View"
];

const MODULES = [
  'Dashboard', 'Personal Dashboard', 'Sales', 'Customers', 'Treasury', 'Checks', 'Debts',
  'Warehouse', 'Inventory', 'CRM', 'CRM View All', 'Tickets', 'Calendar', 'Customs',
  'Shipping Rates', 'Quotes', 'Bank', 'Egypt Bank', 'Open Accounts', 'Reports',
  'Daily Log', 'Admin', 'AI Assistant', 'Communications', 'Settings', 'Import',
  // Granular permissions
  'Edit Treasury', 'Edit Invoices', 'Delete Invoices', 'Edit Inventory', 'Adjust Inventory Quantities', 'Edit Warehouse',
  'Edit CRM', 'View Costs', 'See Inventory Costs', 'Delete Tickets', 'Assign Tickets', 'Merge Customers',
  'Manage Categories', 'Manage Inventory Master', 'Edit Product List', 'Edit Open Accounts',
  'Export Data', 'Post Reminders', 'Welcome Briefing', 'HR Report',
];

// ============================================================
// v55.83-A.6.27.NEXT (Issues 4, 5, 6) — Structured permission lists with
// plain-language definitions. Used by the Permissions table in Settings.
//
// TAB_PERMS  → top section ("Tab Access"). Default = ON for new users.
//              Controls whether the user can SEE that tab at all.
// ACTION_PERMS → bottom section ("Action Permissions"). Default = OFF.
//                Controls what the user can DO once they're in a tab.
//                Pattern: Tab ON + Edit OFF = read-only view.
//
// Each entry is { key, label, desc }. The key is what gets stored in
// the permissions JSON. The desc is shown when "Show descriptions" is
// toggled on — plain English so non-technical admins know what each
// permission actually does.
//
// Issue 4 change: Open Accounts was previously ONE key controlling both
//   view + edit. It's now split:
//     - 'Open Accounts'      → TAB (default ON) — can view ledgers
//     - 'Edit Open Accounts' → ACTION (default OFF) — can add/edit/delete
//   Back-compat: legacy users with `Open Accounts: true` get treated as
//   having both new permissions ON until super_admin changes anything.
//   See OpenAccountsTab.jsx for the read-side back-compat logic.
// ============================================================
const TAB_PERMS = [
  { key: 'Dashboard',          label: 'Dashboard',           desc: 'Main landing screen with company-wide stats, totals, and quick links.' },
  { key: 'Personal Dashboard', label: 'Personal Dashboard',  desc: 'Per-user home screen with their own assigned work, tickets, and recent activity.' },
  { key: 'Sales',              label: 'Sales',               desc: 'Customer invoicing, sales records, payment status, collections.' },
  { key: 'Customers',          label: 'Customers',           desc: 'Customer master list (the official roster, separate from CRM leads).' },
  { key: 'Treasury',           label: 'Treasury',            desc: 'Cash register: money-in and money-out entries, daily balance, expense categorization.' },
  { key: 'Checks',             label: 'Checks',              desc: 'Tracking outgoing and incoming checks (issued, deposited, cleared).' },
  { key: 'Debts',              label: 'Debts',               desc: 'Rollup of how much each customer owes us across invoices.' },
  { key: 'Warehouse',          label: 'Warehouse',           desc: 'Warehouse-related expense entries (rent, utilities, labor, etc.).' },
  { key: 'Inventory',          label: 'Inventory',           desc: 'Stock levels, products, receiving, classifications, P&L reports, FX rates, advances.' },
  { key: 'CRM',                label: 'CRM',                 desc: 'Customer relationship management: leads, contacts, deal pipeline, follow-ups.' },
  { key: 'Tickets',            label: 'Tickets',             desc: 'Regular customer/internal support tickets (the working queue).' },
  { key: 'Calendar',           label: 'Calendar',            desc: 'Team calendar, scheduled events, meeting notes, attendee tracking.' },
  { key: 'Customs',            label: 'Customs',             desc: 'Customs broker filings, declarations, and rate lookups.' },
  { key: 'Shipping Rates',     label: 'Shipping Rates',      desc: 'Carrier rate sheets, freight quotes, booked shipments.' },
  { key: 'Quotes',             label: 'Quotes',              desc: 'Customer-facing quote builder with line items, VAT, expiry dates.' },
  { key: 'Bank',               label: 'Bank',                desc: 'US bank accounts connected via Plaid — transactions and matching.' },
  { key: 'Egypt Bank',         label: 'Egypt Bank',          desc: 'Egypt bank account transactions and reconciliation.' },
  { key: 'Open Accounts',      label: 'Open Accounts',       desc: 'Customer/vendor ledgers with multi-currency entries and internal mini-invoices. View-only when this is ON but "Edit Open Accounts" is OFF.' },
  { key: 'Reports',            label: 'Reports',             desc: 'Financial reports, P&L summaries, write-offs audit.' },
  { key: 'Daily Log',          label: 'Daily Log',           desc: 'Per-employee daily activity log (what each team member did each day).' },
  { key: 'Admin',              label: 'Admin',               desc: 'Admin panel: audit trail, system tickets, late-edit flags, focus mode.' },
  { key: 'AI Assistant',       label: 'AI Assistant',        desc: 'Chat with Nadia (executive assistant), Jenna (HR), and Sara (work coach).' },
  { key: 'Communications',     label: 'Communications',      desc: 'Email inbox (Gmail), WhatsApp inbox, outgoing email composer.' },
  { key: 'Settings',           label: 'Settings',            desc: 'Personal settings: profile, voice, notification preferences, AI greeter style.' },
  { key: 'Import',             label: 'Import',              desc: 'Bulk data import tools for treasury, invoices, inventory, etc.' },
  { key: 'Welcome Briefing',   label: 'Welcome Briefing',    desc: 'AI-generated morning briefing shown when the user logs in for the day.' },
];

const ACTION_PERMS = [
  { key: 'Edit Treasury',                label: 'Edit Treasury',                desc: 'Add, modify, or delete cash register entries. Without this, Treasury is read-only.' },
  { key: 'Edit Invoices',                label: 'Edit Invoices',                desc: 'Create or modify sales invoices. Without this, Sales is read-only.' },
  { key: 'Delete Invoices',              label: 'Delete Invoices',              desc: 'Permanently remove invoices. Separate from Edit because deletion is irreversible.' },
  { key: 'Edit Inventory',               label: 'Edit Inventory',               desc: 'Modify product details, classifications, and stock receipts.' },
  { key: 'Adjust Inventory Quantities',  label: 'Adjust Inventory Quantities',  desc: 'Manually correct stock counts (e.g., after a physical count). Every adjustment is audit-logged.' },
  { key: 'Edit Warehouse',               label: 'Edit Warehouse',               desc: 'Add or edit warehouse expense entries.' },
  { key: 'Edit CRM',                     label: 'Edit CRM',                     desc: 'Modify lead/contact details, deal stages, follow-up notes.' },
  { key: 'View Costs',                   label: 'View Costs',                   desc: 'See cost prices on invoices (the difference between cost and sale = margin). Sensitive — only give to trusted finance/management.' },
  { key: 'See Inventory Costs',          label: 'See Inventory Costs',          desc: 'Show cost columns in inventory listings and P&L reports.' },
  { key: 'View Financial Reports',       label: 'View Financial Reports',       desc: 'Access P&L, profit margins, write-offs audit. Sensitive — finance/management only.' },
  { key: 'CRM View All',                 label: 'CRM View All',                 desc: 'See every CRM contact in the company. Without this, the user only sees contacts assigned to them.' },
  { key: 'CRM View Contacts',            label: 'CRM View Contacts',            desc: 'See phone numbers and email addresses on CRM contacts. Without this, contact info is masked and Call/Email/WhatsApp buttons are hidden.' },
  { key: 'Delete Tickets',               label: 'Delete Tickets',               desc: 'Permanently remove tickets (not just close them). Use sparingly — closed tickets are the audit trail.' },
  { key: 'Assign Tickets',               label: 'Assign Tickets',               desc: 'Reassign tickets to other team members. Without this, the user can only work on tickets already assigned to them.' },
  { key: 'Merge Customers',              label: 'Merge Customers',              desc: 'Combine duplicate customer records into one. Audit-logged because it touches invoice/payment history.' },
  { key: 'Manage Categories',            label: 'Manage Categories',            desc: 'Add, rename, or deactivate expense categories used in Treasury and Warehouse.' },
  { key: 'Manage Inventory Master',      label: 'Manage Inventory Master',      desc: 'Edit the master classification lists (factories, categories, brands, colors, etc.) used across inventory.' },
  { key: 'Edit Product List',            label: 'Edit Product List',            desc: 'Add, edit, or delete products and template blueprints in the product catalog.' },
  { key: 'Edit Open Accounts',           label: 'Edit Open Accounts',           desc: 'Add or edit ledger entries, invoices, and attachments on Open Account ledgers. Without this (but with "Open Accounts" tab access), the user can VIEW ledgers but not change anything.' },
  { key: 'Export Data',                  label: 'Export Data',                  desc: 'Download Excel or CSV exports from any tab.' },
  { key: 'Post Reminders',               label: 'Post Reminders',               desc: 'Pin announcements and reminders to the team dashboard so everyone sees them.' },
  { key: 'HR Report',                    label: 'HR Report',                    desc: 'Access HR-sensitive reports (Jenna\u2019s territory): time off, complaints, performance summaries.' },
  // v55.83-A.6.27.69 (Phase 2) — Warehouse Buckets permissions.
  { key: 'Manage Warehouse Buckets',     label: 'Manage Warehouse Buckets',     desc: 'Create warehouse advance buckets, add spend entries against them, edit, cancel. Without this, the user cannot use the bucket workflow at all.' },
  { key: 'Approve Warehouse Buckets',    label: 'Approve Warehouse Buckets',    desc: 'Approve a bucket for close-out once it\u2019s fully reconciled. The user cannot approve a bucket they themselves created (super-admin can override). Reconciliation updates the Expense Report categorization view ONLY — the original cash-out in Treasury never changes.' },
  { key: 'Reopen Closed Buckets',        label: 'Reopen Closed Buckets',        desc: 'Reopen a closed bucket to revert reconciliation. Use sparingly — every reopen is audit-logged.' },
  // v55.83-A.6.27.69 (Phase 2 bonus) — Shipping bulk-delete permission.
  { key: 'Delete Shipping Bubbles',      label: 'Delete Shipping Bubbles',      desc: 'Use bulk-delete inside a shipping route bubble (Detail view) to remove multiple historical rates at once. Without this, the bulk-select toolbar and per-row checkboxes are hidden. Super-admin always has this.' },
  // v55.83-I (Max Jun 3 2026) — single-rate delete permission (matches the bubble one).
  { key: 'Delete Shipping Rates',        label: 'Delete Shipping Rates',        desc: 'Delete an individual shipping rate (the red Del button on each rate row). Previously admin-only; this lets a non-admin user delete single rates. Admins and super-admin always have this.' },
  // v55.83-GA — Wave Sync & Accounting permissions, assignable to staff. Default OFF.
  // The key strings match what BOTH the server route guard (server-permissions PERMISSION_ALIASES)
  // and the client helpers (bank-permissions) recognize, so granting one here is honored everywhere.
  { key: 'wave.sync.view',              label: 'Wave: View Sync Center',         desc: 'See the Wave Sync Center screen (pending sync queue, status). Required before any other Wave action is usable from the UI.' },
  { key: 'wave.sync.dry_run',           label: 'Wave: Dry Run',                  desc: 'Run a dry run (preview what would be sent to Wave) without actually pushing.' },
  { key: 'wave.sync.log.view',          label: 'Wave: View Sync Log',            desc: 'View the Wave sync log (history of pushes/imports, successes and failures).' },
  { key: 'wave.customers.push',         label: 'Wave: Push Customers',           desc: 'Push Hub customers up to Wave.' },
  { key: 'wave.invoices.push',          label: 'Wave: Push Invoices',            desc: 'Push approved Hub invoices up to Wave.' },
  { key: 'wave.payments.push',          label: 'Wave: Push Payments',            desc: 'Push matched invoice payments to Wave (records the payment in Wave).' },
  { key: 'wave.import.run',             label: 'Wave: Run Import',               desc: 'Pull customers/invoices from Wave into the Hub (import / reconcile).' },
  { key: 'wave.categories.pull',        label: 'Wave: Pull Categories',          desc: 'Pull the Wave chart of accounts (categories) into the Hub.' },
  { key: 'wave.settings.manage',        label: 'Wave: Manage Settings',          desc: 'Change Wave Sync settings: default product, payment deposit account, default bank account, run the database check.' },
  { key: 'ar.view_summary',             label: 'AR: View Company Summary',       desc: 'See company-wide Accounts Receivable totals on the dashboard (total owed). Separate from seeing individual invoice balances.' },
  { key: 'ar.view_customer_balances',   label: 'AR: View Customer Balances',     desc: 'See how much each customer owes across all their invoices (top customer balances).' },
  { key: 'ar.view_invoice_balances',    label: 'AR: View Invoice Balances',      desc: 'See the balance due on individual invoices (needed by payment matchers). Does NOT reveal company-wide totals.' },
  { key: 'ar.send_reminders', label: 'AR: Send reminders', desc: 'Send late-invoice payment reminders to customers by email/WhatsApp.' },
  { key: 'bills.view',    label: 'Bills: View',    desc: 'See vendor bills (what the company owes) and the cash-flow view.' },
  { key: 'bills.manage',  label: 'Bills: Manage',  desc: 'Add/edit/void bills and record bill payments. Implies view.' },
  { key: 'bills.price_rules', label: 'Bills: Price rules', desc: 'Enter expected prices of products / services and commission rules; the Hub checks every bill against them and flags differences for a person.' },
  { key: 'bills.weight_check.view', label: 'Warehouse check: View', desc: 'See billed vs scanned-in weights on bills, the exception report and report history (v55.83-XB).' },
  { key: 'bills.weight_check.validate', label: 'Warehouse check: Validate', desc: 'Recheck the warehouse, confirm bill ↔ receipt links, run reports, validate a match, report an issue.' },
  { key: 'bills.weight_check.accept', label: 'Warehouse check: Accept a discrepancy', desc: 'Accept a weight / quantity difference with a reason.' },
  { key: 'bills.weight_check.resolve', label: 'Warehouse check: Resolve issues', desc: 'Close a reported weight issue with evidence.' },
  { key: 'bills.weight_check.settings', label: 'Warehouse check: Settings', desc: 'Approve product mappings (tolerance and lb-per-yard factors: super admin only).' },
  // v55.83-TW / TX — Nextrade and RTM own books, and NextTrade / RTM advances
  { key: 'company.nextrade.view', label: 'Nextrade books: View', desc: 'Accounting → 🟦 Nextrade: see Nextrade’s own bank and credit-card lines, categories and rules. Balances and totals still need their own permissions.' },
  { key: 'company.nextrade.manage', label: 'Nextrade books: Manage', desc: 'Categorize Nextrade lines (an expense makes a KTC bill at once), edit Nextrade’s categories, rules and the category mapping to KTC. Implies view.' },
  { key: 'company.rtm.view', label: 'RTM books: View', desc: 'Accounting → 🟪 RTM: see RTM’s own lines, categories and rules.' },
  { key: 'company.rtm.manage', label: 'RTM books: Manage', desc: 'Categorize RTM lines and edit RTM’s categories and rules. Implies view.' },
  { key: 'advances.manage', label: 'Advances & fees: Manage 💰', desc: 'Split a payment to NextTrade / RTM into extra fee and advance, pay their bills from the advance, turn advance into fee and back. An advance holding money from a private account also needs “Bank: See private accounts”. Only the super admin can switch this on.' },
  { key: 'journals.prepare', label: 'Journals: Write', desc: 'Write a journal entry (accrual, correction, re-class) and send it for approval.' },
  { key: 'journals.approve', label: 'Journals: Approve', desc: 'Approve or reject a journal entry someone else wrote; approving posts it to the ledger.' },
  { key: 'wires.view',    label: 'Wires: View',    desc: 'Open the 🏦 Wires portal: every wire sent to vendors, its audit, and all the bills it paid. Needs ClickBooks access.' },
  { key: 'wires.prepare', label: 'Wires: Prepare', desc: 'Prepare a wire BEFORE it is sent: pick who it goes to (RTM Capital, NextTrade Industries — bills only — or a vendor), the bills it pays and the optional RTM fee; run the audit; cancel a wire not yet sent.' },
  { key: 'wires.signoff', label: 'Wires: Sign Off', desc: 'Be one of the TWO people who verify a prepared wire after the audit, before it is sent. The same person can never sign both.' },
  { key: 'wires.send', label: 'Wires: Send', desc: 'Add the payer’s proof, change a service fee and work the bank-confirmation inbox. Since v55.83-ABK the send step itself (mark sent, confirm the bank line) is open to everyone with Wires: Prepare or Wires: Sign Off once BOTH signatures are on the wire; before that it needs this switch.' },
  { key: 'commercial.access', label: 'Commercial: Sourcing desk', desc: 'Open the 🧭 Sourcing desk: create sourcing requests, see suppliers and what is known about them, keep or drop suppliers, prepare outreach drafts. Nothing is sent from the desk.' },
  // v55.83-YH — Canada History tab (read-only archive). Default OFF; super admin always has it; a role never grants it.
  { key: 'canada_history.access', label: 'Archive: Canada History', desc: 'Open the 🍁 Canada History tab: a read-only archive of the old Cambridge workbook — goods received and shipped in pounds, by type of goods and month (2021–2024), with the customer each release went to. View only: loading the archive and deciding the goods names stay with the super admin.' },
  // Training library (6 Dec 2026, Max: "a training library ... organize it through AI"). Open to everyone signed in; these three switches.
  { key: 'training.upload', label: 'Training: Upload', desc: 'Add training material to the 📚 Training library (files or links). The AI files it; the person checks and saves it. They can edit, move and archive what they added themselves.' },
  { key: 'training.manage', label: 'Training: Manage', desc: 'Create, rename, move and archive Training library categories; edit, move, archive and restore ANY item; see everyone’s training record (who opened what). Includes Upload.' },
  { key: 'training.hidden', label: 'Training: Hide the library from this person', desc: 'The 📚 Training library is open to everyone signed in. Tick this to hide it from this one person (the server refuses them too). Training: Manage overrides it.' },
  // Change Schedule is viewable by signed-in staff. This switch grants release actions.
  // Tax pack (5 Dec 2026) — for the outside accountants. Only the super admin can switch these on.
  { key: 'tax_pack.view', label: 'Tax pack: View (accountant)', desc: 'Open the Tax pack at /tax-pack: P&L, balance sheet, trial balance, general ledger, AR / AP aging, 1099 list and the readiness check for KTC, Nextrade and RTM, with Excel and PDF downloads. Read only — nothing can be changed there. Give a person the accountant role so the Hub shows them the Tax pack only. Only the super admin can grant this permission.' },
  { key: 'tax_pack.company.ktc', label: 'Tax pack: KTC', desc: 'In the Tax pack, open the KTC books (reports and downloads). Anyone but the super admin sees only the companies switched on here. Only the super admin can grant this permission.' },
  { key: 'tax_pack.company.nextrade', label: 'Tax pack: Nextrade', desc: 'In the Tax pack, open the Nextrade books (reports and downloads). Anyone but the super admin sees only the companies switched on here. Only the super admin can grant this permission.' },
  { key: 'tax_pack.company.rtm', label: 'Tax pack: RTM', desc: 'In the Tax pack, open the RTM books (reports and downloads). Anyone but the super admin sees only the companies switched on here. Only the super admin can grant this permission.' },
  { key: 'tax_pack.payroll', label: 'Tax pack: Payroll amounts', desc: 'Lets a person with Tax pack: View see reports that hold payroll amounts (salaries, payroll taxes). Without it those reports are refused. Only the super admin can grant this permission.' },
  // KTC Internal view (Max 12 Dec 2026: "the internal P&L, which shows me the breakdown ... from RTM") — never for an accountant
  { key: 'tax_pack.internal_view', label: 'Tax pack: KTC Internal view (RTM breakdown) 🔒', desc: 'In the Tax portal, KTC’s Profit & Loss and Income & expenses get a Tax view / Internal view switch. The Internal view shows the money KTC sent to RTM as what RTM spent it on (RTM’s own categories, the same dates) instead of one Professional fees line — internal only, not for the tax return. Needs Tax pack: View, Tax pack: KTC and Tax pack: RTM too. Never for an accountant. Only the super admin can grant this permission.' },
  { key: 'vault.create', label: 'Vault · Create new vaults 🔒', desc: 'Create separate vaults and share them or their folders. This gives no access to other vaults. Turning it off stops new vaults and keeps existing ownership.' },
  { key: 'releases.manage', label: 'System: Manage NT Warehouse releases', desc: 'Approve selected code fixes, request code-only rollback and withdraw pending requests. Viewing Change Schedule is available to every signed-in team member. Only the super admin can grant this permission.' },
  { key: 'commercial.research', label: 'Commercial: Start web research', desc: 'Start the agent’s paid web research on a request (counted against the monthly web-search cap). Needs the Sourcing desk permission too.' },
  { key: 'commercial.approve', label: 'Commercial: Approve outgoing messages', desc: 'Approve the exact text of a message to a supplier or customer; it is then sent from info@ktcus.com signed by Roma, Executive Assistant to the CEO. Also: try a failed send again, and test the mailbox. Needs the Sourcing desk permission too.' },
  { key: 'recon.signoff', label: 'Order Recon: Reconcile & Approve', desc: 'Resolve saved order-reconciliation lines, mark a run reconciled, or approve one (approver must be a different person).' },
  { key: 'orders.monitor',              label: 'Orders: Monitor',                desc: 'See every warehouse order’s stage, missing requirements, invoice and deposit status, the 30-hour deadline and the per-order report.' }, // v55.83-TI
  { key: 'orders.manage',               label: 'Orders: Manage',                 desc: 'Match a deposit straight to an order, mark a deposit not required, set an override (keep open / close / not applicable) and close an order — each with a reason, recorded with your name.' }, // v55.83-TI
  { key: 'pnl.view',                    label: 'P&L: View',                      desc: 'See profit & loss — revenue, cost of goods, margins per product and per invoice. Sensitive: reveals costs.' },
  { key: 'pnl.view_margin',             label: 'P&L: See profit & margin',       desc: 'See the PROFIT and MARGIN figures (columns, totals, rankings) in Profitability, Sales P&L and Inventory P&L. Without it those figures show 🔒. Super admin always sees them.' }, // v55.83-TG
  { key: 'pnl.edit_costs',              label: 'P&L: Edit Product Costs',        desc: 'Enter and change product costs (with effective-from dates). The most sensitive accounting grant.' },
  { key: 'accounting.cost_entry',      label: 'Cost Entry',                    desc: 'Enter missing supplier costs, trucking, freight, and units in My Work Feed.' },
  { key: 'ar.view_upcoming_due',        label: 'AR: View Upcoming Due',          desc: 'See the upcoming-due buckets (due now / 1-30 / 31-60 / 61-90 days) on the dashboard. Separate from the overall AR summary.' },
  { key: 'ar.view_overdue',             label: 'AR: View Overdue',               desc: 'See overdue receivables and aging.' },
  { key: 'ar.manage_overdue_dashboard', label: 'AR: Manage Overdue',            desc: 'Ignore / un-ignore invoices on the overdue dashboard (writes to the invoice). Separate from just viewing overdue.' },
  { key: 'ar.export',                   label: 'AR: Export',                     desc: 'Export AR reports to Excel/CSV.' },
  { key: 'payments.match',              label: 'Payments: Match to Invoice',     desc: 'Match a bank deposit to a customer invoice (records a payment in the Hub).' },
  { key: 'payments.unmatch',            label: 'Payments: Unmatch',              desc: 'Reverse a payment match. Audit-logged.' },
  { key: 'payments.mark_manual_done',   label: 'Payments: Mark Manual Done',     desc: 'Mark a queued payment as already entered in Wave by hand (clears it from the queue without faking a Wave id).' },
  { key: 'bank.view',                   label: 'Bank: View Transactions',        desc: 'See bank transactions in Bank Review & Matching (names/dates). Account balances are a SEPARATE permission below.' },
  { key: 'bank.see_amounts',            label: 'Bank: See Amounts',              desc: 'See bank transaction amounts. Without this, transaction amounts are masked.' },
  { key: 'bank.view_all_accounts',      label: 'Bank: View All Accounts',        desc: 'See/switch to any bank account in the silo (and the "All accounts" view) and see all bank connections. Without this, the user is locked to the silo default account.' },
  { key: 'bank.view_private',            label: 'Bank: See private accounts 🔒',  desc: 'See the transactions of bank accounts the super admin marked PRIVATE (Bank → account → Make private). Only the super admin can switch this on.' }, // v55.83-TP
  { key: 'cash.manage',                  label: 'Cash on Hand: record 💵', desc: 'Record cash received for an invoice, a bill paid in cash, cash taken to the bank, and undo them (Accounting → Cash on Hand). Seeing the cash box also needs “Bank: See private accounts”. Only the super admin can switch this on.' }, // v55.83-YF
  { key: 'bank.add_transactions',        label: 'Bank: Add transactions by hand 🔒', desc: 'Add a single bank transaction by hand (All Transactions → ➕ Add transaction) when the bank or a statement does not have it. Only the super admin can switch this on.' }, // v55.83-TQ
  { key: 'bank.connections',            label: 'Bank: Manage Connections',       desc: 'Connect/reconnect banks via Plaid, Deep re-pull history, archive duplicate links, move accounts between silos. Super admins always can. (v55.83-QB)' },
  { key: 'accounting.view_underlying',  label: 'Accounting: Open Cards (rows only) — RETIRED', desc: 'No longer used (v55.83-RE). Card navigation now follows the card\'s own group: P1 cards (Expected, Bills Due, Late, Overdue) and P3 cards (Invoiced, Paid, Still Open, Collected) open their records; P2 cards need P2.' },
  { key: 'audit.view',                  label: 'Audit: View Trail',              desc: 'See the 🧾 Audit Trail — who categorized, matched, created, paid, validated what and when. Append-only; nobody can edit or delete audit rows. Super admins always can. (v55.83-QI)' },
  { key: 'accounting.change_dates',     label: 'Accounting: Change Date Filters', desc: 'Move the time filters beyond the defaults (Stats/Books: June 1 2026 → today; All Transactions: Jan 1 2026 → today). Without it the server clamps the range and says so. (v55.83-QI)' },
  { key: 'bank.classify',               label: 'Bank: Categorize Transactions',  desc: 'Apply a category (classification / Wave category) to a bank transaction.' },
  // v55.83-GW — Inventory Report Center permissions (keys match inventory-permissions.js).
  // view falls back to general Inventory access; export/valuation are explicit grants.
  { key: 'inventory.reports.view',      label: 'Inventory: View Reports',        desc: 'Open the Inventory Report Center (Snapshot, Virtual Mix Composition, Movement). Falls back to general Inventory tab access if not set.' },
  { key: 'inventory.reports.export',    label: 'Inventory: Export Reports',      desc: 'Download Excel/CSV from the Inventory Report Center. Admins and super-admin always have this.' },
  { key: 'inventory.valuation.view',    label: 'Inventory: See Valuation in Reports', desc: 'Show cost/valuation columns (avg cost, total value) in inventory reports. Without this, quantities show but costs are Restricted. Falls back to "See Inventory Costs".' },
  // v55.83-HR (Codex P0) — Accounting DOCUMENT permissions. These let staff work invoices,
  // customers, company profile, and purchase orders WITHOUT needing Bank: View. Bank: View now
  // only controls Bank Review & Matching. Stable codes (ACCT-001..007) are shown for admins.
  // v55.83-PW (Max, Nov 7 10:56/10:59) — the three permission LEVELS:
  // general accounting access, money TOTALS on cards, bank balances (the
  // protected SQL grant). Super admin always sees all.
  // v55.83-RE (Max, Nov 8 15:12) — UNIFIED ACCOUNTING PERMISSIONS, identical in KTC Hub (ClickBooks) and Wave Hub:
  // v55.83-RF (Max, Nov 8 15:25: "2 switches with same permissioning for both") — P1 is one switch PER HUB:
  { key: 'accounting.clickbooks.access', label: 'P1a · ClickBooks (KTC Hub) Access', desc: 'Opens the ClickBooks screens: Books, All Transactions, Categories & Rules, Bills, Stats, Forecast, Financial Reports. Required before P2/P3 take effect there. On its own shows Expected (30 / 30–60 / 61–90 / 90+), Bills Due, Late and Total Overdue — clickable to their records.' },
  { key: 'accounting.wavehub.access',    label: 'P1b · Wave Hub Access', desc: 'Opens the Wave Hub screens: Dashboard, Bank Review & Matching, Invoices, Proformas, All Invoices, Customers, AR History, Customer Ledger, Open Balances, Order Reconciliation, Sales Report, P&L, Purchase Orders, Wave. Required before P2/P3 take effect there. Same card rules as ClickBooks.' },
  { key: 'accounting.view',             label: 'Accounting Access (both hubs) — RETIRED', desc: 'Replaced by P1a + P1b. Still counts as both until the v55.83-RF SQL moves everyone onto the two switches; then untick it.' },
  { key: 'accounting.view_totals',      label: 'P2 · Bank & Financial Summary', desc: 'Shows Came In, Went Out, Sales, Net Moved and Projected Net (and opens those cards) in BOTH hubs; Bank Balance also needs the Bank Balances switch at the top of this page. Needs P1a or P1b. Without it these show "Restricted" — the invoicing and operational cards keep working.' },
  { key: 'accounting.view_invoicing',   label: 'P3 · Invoicing & Collections', desc: 'Shows Invoiced, Paid, Still Open and Collected and opens their invoices, payments and collections in BOTH hubs. Needs P1a or P1b. Does NOT need P2.' },
  { key: 'accounting.managerial_insight', label: 'Managerial accounting insight (U.S.) 🔒', desc: 'Shows the U.S. invoice totals: Invoiced, Paid in period and Still open on All Invoices, and Still open in Books. Without it those show “Restricted” (the invoice rows stay). Super admin grants only.' },
  { key: 'accounting.company_profile.view', label: 'ACCT-001 - Company Profile: View', desc: 'View the company profile used on printed invoices/proformas. Does NOT require Bank: View.' },
  { key: 'accounting.company_profile.edit', label: 'ACCT-001E - Company Profile: Edit', desc: 'Edit the company profile (name, logo, branding on printed invoices/proformas). Admins/super-admin always have this.' },
  { key: 'accounting.customers.view',       label: 'ACCT-002 - Accounting Customers: View', desc: 'View Hub accounting customers (separate from CRM and from bank transactions). Does NOT require Bank: View.' },
  { key: 'accounting.customers.edit',       label: 'ACCT-003 - Accounting Customers: Edit', desc: 'Create / edit / archive Hub accounting customers.' },
  { key: 'invoice.view',                    label: 'ACCT-004 - Invoices: View',       desc: 'View Hub invoices and proformas (read-only). Does NOT require Bank: View.' },
  { key: 'invoice.create',                  label: 'ACCT-005 - Invoices: Create/Edit', desc: 'Create and edit Hub invoices and proformas. (Legacy "Edit Invoices" also grants this.)' },
  { key: 'purchase_orders.view',            label: 'ACCT-006 - Purchase Orders: View', desc: 'View internal purchase orders. Does NOT require Bank: View. NOTE: for launch back-compat, "Invoices: View" also currently opens POs until roles are assigned.' },
  { key: 'purchase_orders.edit',            label: 'ACCT-007 - Purchase Orders: Edit', desc: 'Create / edit / delete internal purchase orders. NOTE: for launch back-compat, "Invoices: Create/Edit" also currently grants this until roles are assigned.' },
];

// v55.83-TP (Max, Nov 17) — SENSITIVE switches: only the super admin can switch them ON (the database refuses anyone else too)
// Tax pack access (Max 5 Dec: the accountant sees the accounting only, and only the companies picked) — the boxes on an Accountant's row
const TAX_PACK_ACCESS_BOXES = [
  { key: 'tax_pack.view', label: 'Can open the reports', hint: 'The Tax pack reports and downloads at /tax-pack. Read only.' },
  { key: 'tax_pack.company.ktc', label: 'Reports: KTC', hint: 'May see the KTC reports (P&L, balance sheet, Tax pack).' },
  { key: 'tax_pack.company.nextrade', label: 'Reports: Nextrade', hint: 'May see the Nextrade reports (P&L, balance sheet, Tax pack).' },
  { key: 'tax_pack.company.rtm', label: 'Reports: RTM', hint: 'May see the RTM reports (P&L, balance sheet, Tax pack).' },
  { key: 'tax_pack.payroll', label: 'Payroll amounts', hint: 'May see reports and bank lines that hold salaries and payroll taxes.' },
];
// Accountant access (Max 5 Dec: "look at the bank transactions as well as reports ... And categorizations ... settings for each user
// who's an accountant") — one row per area, one box per company. The server (/api/accounting/accountant) checks every box itself.
const ACCOUNTANT_GRID_ROWS = [
  { area: 'statements', label: 'Bank statements & reconciliation', hint: 'May upload this company’s real bank and credit-card statement PDFs, open them, tick the bank lines and reconcile each statement (Tax pack → Bank statements & reconciliation). Payroll lines and the PDF are always shown to them. No payment or posting permission.' },
  { area: 'bank', label: 'Bank transactions', hint: 'May see the company’s bank lines (read only). Private accounts and payroll lines stay hidden.' },
  { area: 'categories', label: 'Categories', hint: 'May see the company’s category list (read only).' },
  { area: 'categories_edit', label: 'Change categories', hint: 'May change the category of one bank line at a time (needs Bank transactions for the same company). No rule is learned; no other line changes. Payroll lines stay with the super admin.' },
  // the Accounting portal (Max 11-12 Dec 2026: "put it into one big portal"; "Journal entries need to be in the accounting area")
  { area: 'sales', label: 'Sales', hint: 'May see the company’s invoices, customers and their balances, customer statements, open balances and write-offs (read only). Egypt is never shown.' },
  { area: 'purchases', label: 'Purchases', hint: 'May see the company’s bills, vendors and their balances, vendor statements, vendor credits and what was paid from which account (read only).' },
  { area: 'journal', label: 'Write journal entries', hint: 'May write a journal entry for this company. It waits until a DIFFERENT person (the super admin or someone with “Journals: approve”) approves it. The list of journal entries also opens with Reports.' },
  { area: 'close', label: 'Month-end and audit trail', hint: 'May see which months are closed (by whom and when) and the company’s audit trail (read only).' },
  { area: 'documents', label: 'Documents', hint: 'May open and download the company’s bill attachments and the saved files of its archived books, and the vault folders shared with this person. Payroll files follow the payroll rule.' },
];
const ACCOUNTANT_GRID_COMPANIES = [['ktc', 'KTC'], ['nextrade', 'Nextrade'], ['rtm', 'RTM']];
const TAX_PACK_COMPANY_KEYS = ['tax_pack.company.ktc', 'tax_pack.company.nextrade', 'tax_pack.company.rtm'];
const SENSITIVE_PERMS_UI = { 'tax_pack.view': true, 'tax_pack.payroll': true, 'tax_pack.company.ktc': true, 'tax_pack.company.nextrade': true, 'tax_pack.company.rtm': true, 'advances.manage': true, 'pnl.view_margin': true, 'accounting.view_totals': true, 'bank.view_private': true, 'permissions.grant_sensitive': true, 'bank.add_transactions': true, 'invoice.delete': true, 'invoice.settle': true, 'payroll.view': true, 'cash.manage': true, 'company.rtm.wires': true }; // v55.83-UM · XE · AEH
ACCOUNTANT_PERMS.forEach(p => { SENSITIVE_PERMS_UI[p] = true; }); // accountant access switches: super admin only
SENSITIVE_PERMS_UI['vault.create'] = true;
SENSITIVE_PERMS_UI['tax_pack.internal_view'] = true; // KTC Internal view (Max 12 Dec 2026): super admin only
// v55.83-TP — one click sets a person up as ACCOUNTING STAFF: enter + validate invoices and bills, see what is owed, see bank lines
// (amounts included) to match and prepare wires. Never: profit / margin, money totals, bank balances, private accounts, undo matches.
const ACCOUNTING_STAFF_PRESET = ['accounting.clickbooks.access', 'accounting.wavehub.access', 'accounting.view_invoicing', 'invoice.view', 'invoice.create',
  'accounting.customers.view', 'accounting.customers.edit', 'bills.view', 'bills.manage', 'bank.view', 'bank.see_amounts', 'bank.view_all_accounts', 'bank.classify',
  'payments.match', 'wires.view', 'wires.prepare', 'orders.monitor', 'ar.view_invoice_balances', 'ar.view_overdue', 'ar.view_upcoming_due'];
const NOTIF_TYPES = [
  { v: 'ticket_assigned', l: 'Ticket Assigned / تعيين تذكرة' },
  { v: 'ticket_status', l: 'Ticket Status Changed / تغيير حالة التذكرة' },
  { v: 'ticket_comment', l: 'Ticket Comment / تعليق على تذكرة' },
  { v: 'ticket_reassigned', l: 'Ticket Reassigned / إعادة تعيين تذكرة' },
  { v: 'event_scheduled', l: 'Event Scheduled / حدث مجدول' },
  { v: 'followup_created', l: 'Follow-up Created / متابعة جديدة' },
  { v: 'overdue_digest', l: 'Overdue Digest / تنبيه متأخر' },
  { v: 'daily_reminder', l: 'Daily Log Reminder / تذكير يومي' },
  { v: 'shipping_rate_added', l: 'Shipping Rate Added / سعر شحن جديد' },
  { v: 'shipping_rate_booked', l: 'Shipping Rate Booked / حجز شحنة' },
  { v: 'shipping_quote', l: 'Shipping Quote Created / عرض سعر شحن' },
  { v: 'crm_status_change', l: 'CRM Status Changed / تغيير حالة العميل' },
  { v: 'client_assigned', l: 'Client Assigned to Rep / تعيين عميل لمندوب' },
  { v: 'translation_complete', l: 'Translation Complete / اكتمال الترجمة' },
  { v: 'reminder', l: 'Team Reminders / تذكيرات الفريق' },
];

// ============================================================
// PhoneSettingsPanel — Phase B (Apr 26 2026)
// ============================================================
// Admin-only panel for managing the phone system:
//   • All KTC Twilio numbers (top section)
//   • Per-number settings: assignee, recording, voicemail
//   • Per-user routing settings: forwarding number, mode, vacation
//
// Reads/writes:
//   /api/phone/numbers       — phone_numbers table CRUD
//   supabase users table     — forwarding_number, phone_routing,
//                              phone_vacation_mode columns (Phase B)
//
// Non-admins see a read-only view of their OWN routing settings.
// ============================================================
function PhoneSettingsPanel({ users, userProfile, toast, isAdmin, isSuperAdmin }) {
  const [numbers, setNumbers] = useState([]);
  const [usersWithRouting, setUsersWithRouting] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(null); // tracks which row is currently saving
  // v55.28 — diagnostics state. When the user clicks "Run Diagnostics" we
  // hit /api/phone/diagnose and show the per-check results inline. Lets
  // admins verify the phone system is wired up end-to-end (env vars set,
  // Twilio API reachable, phone numbers registered properly) without
  // having to actually place a real call.
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResult, setDiagResult] = useState(null);
  const myId = userProfile?.id;
  const canEdit = isAdmin || isSuperAdmin;

  const safeT = {
    success: function(m) { try { toast && toast.success && toast.success(m); } catch(e) {} },
    error:   function(m) { try { toast && toast.error   && toast.error(m);   } catch(e) {} },
    warning: function(m) { try { toast && toast.warning && toast.warning(m); } catch(e) {} },
  };

  const reload = useCallback(async function() {
    setLoading(true);
    try {
      // v55.25 — Send Supabase session bearer token so /api/phone/numbers
      // can authenticate the request. Without this, requireUser() returns
      // null → 401 → empty numbers list → "No phone numbers registered"
      // even though the SQL seed already populated 4 rows. Max ran the SQL
      // multiple times trying to fix what was actually an auth bug.
      const sessionRes = await supabase.auth.getSession();
      const accessToken = sessionRes?.data?.session?.access_token || '';
      const authHeader = accessToken ? { 'Authorization': 'Bearer ' + accessToken } : {};

      // Fetch phone numbers
      const numsRes = await fetch('/api/phone/numbers', { headers: authHeader });
      const numsData = await numsRes.json();
      if (numsData.error) {
        // Surface the real error so we don't silently fall back to "no numbers"
        safeT.error('Could not load phone numbers: ' + numsData.error);
        setNumbers([]);
      } else {
        setNumbers(numsData.numbers || []);
      }

      // Fetch users with routing data. The users table column is `name` (not full_name).
      // v55.83-A.6.27.NEXT (Issue 7) — also select `active` so we can filter out
      // deactivated team members from phone-routing assignment dropdowns.
      const usersRes = await supabase
        .from('users')
        .select('id, name, email, role, active, forwarding_number, phone_routing, phone_vacation_mode')
        .order('name');
      setUsersWithRouting(filterActiveUsers(usersRes.data || []));
    } catch (e) {
      safeT.error('Failed to load phone settings: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(function() { reload(); }, [reload]);

  // Update a phone number's assignment / recording / voicemail
  const updateNumber = async function(id, field, value) {
    setSaving('num-' + id);
    try {
      // v55.25 — Send bearer token, same reason as the GET fetch above.
      const sessionRes = await supabase.auth.getSession();
      const accessToken = sessionRes?.data?.session?.access_token || '';
      const body = { id: id };
      body[field] = value;
      const res = await fetch('/api/phone/numbers', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': accessToken ? 'Bearer ' + accessToken : '',
        },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Update failed');
      // Optimistic local update
      setNumbers(function(prev) {
        return prev.map(function(n) {
          return n.id === id ? Object.assign({}, n, body) : n;
        });
      });
      safeT.success('Saved ✓');
    } catch (e) {
      safeT.error('Save failed: ' + e.message);
    } finally {
      setSaving(null);
    }
  };

  // Update a user's routing prefs
  const updateUserRouting = async function(userId, field, value) {
    setSaving('user-' + userId);
    try {
      const updates = {};
      updates[field] = value;
      const res = await supabase.from('users').update(updates).eq('id', userId);
      if (res.error) throw res.error;
      auditWrite('users', userId, 'update', myId, null, updates);
      setUsersWithRouting(function(prev) {
        return prev.map(function(u) {
          return u.id === userId ? Object.assign({}, u, updates) : u;
        });
      });
      safeT.success('Saved ✓');
    } catch (e) {
      safeT.error('Save failed: ' + (e.message || 'unknown'));
    } finally {
      setSaving(null);
    }
  };

  // v55.28 — runDiagnostics
  // Calls /api/phone/diagnose and displays the per-check results inline.
  // Designed so the admin can verify everything is hooked up end-to-end
  // BEFORE placing a real test call, since real calls cost money and
  // troubleshooting "why didn't this work" after the fact is harder.
  const runDiagnostics = async function() {
    setDiagRunning(true);
    setDiagResult(null);
    try {
      var sessionRes = await supabase.auth.getSession();
      var accessToken = sessionRes && sessionRes.data && sessionRes.data.session
        ? sessionRes.data.session.access_token : '';
      var res = await fetch('/api/phone/diagnose', {
        headers: accessToken ? { 'Authorization': 'Bearer ' + accessToken } : {},
      });
      var data = await res.json();
      if (!res.ok) {
        safeT.error('Diagnostics failed: ' + (data.error || ('HTTP ' + res.status)));
        setDiagResult(null);
      } else {
        setDiagResult(data);
        if (data.overall === 'ok') {
          safeT.success('All checks passed ✓');
        } else if (data.overall === 'warn') {
          safeT.warning(data.summary.warn + ' warning(s) found — see report below');
        } else {
          safeT.error(data.summary.fail + ' problem(s) found — see report below');
        }
      }
    } catch (e) {
      safeT.error('Diagnostics request crashed: ' + e.message);
    } finally {
      setDiagRunning(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-xl p-6 text-center text-slate-500">
        Loading phone settings...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white rounded-xl p-4">
        <h3 className="text-sm font-bold mb-1">📞 Phone System</h3>
        <p className="text-xs text-slate-600">
          Configure your KTC Twilio numbers and team member call routing.
          {canEdit ? '' : ' Only admins can change number assignments.'}
        </p>
      </div>

      {/* === SYSTEM HEALTH (v55.28) === */}
      {/* Lets admins verify the entire phone system is wired up end-to-end
          before placing a real test call. Each row tells you what's right,
          what's wrong, and what to do about it. */}
      {canEdit && (
        <div className="bg-white rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="text-sm font-bold">🔍 System Health</h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Verifies every piece of the phone system without making a real call.
              </p>
            </div>
            <button
              onClick={runDiagnostics}
              disabled={diagRunning}
              className="px-4 py-2 bg-blue-500 text-white rounded-lg text-xs font-bold hover:bg-blue-600 disabled:opacity-50"
            >
              {diagRunning ? '⏳ Checking...' : '▶ Run Diagnostics'}
            </button>
          </div>

          {diagResult && (
            <div className="mt-3">
              {/* Overall summary banner */}
              <div className={'rounded-lg px-3 py-2 mb-3 text-xs font-bold ' + (
                diagResult.overall === 'ok'
                  ? 'bg-green-100 text-green-800 border border-green-300'
                  : diagResult.overall === 'warn'
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : 'bg-red-100 text-red-800 border border-red-300'
              )}>
                {diagResult.overall === 'ok'
                  ? '✅ Everything is working — phone system ready'
                  : diagResult.overall === 'warn'
                    ? '⚠️ Phone system mostly works, but some things need attention'
                    : '❌ Phone system is not functional — fix the items below'}
                <span className="font-normal ml-2">
                  ({diagResult.summary.ok} ok, {diagResult.summary.warn} warning, {diagResult.summary.fail} failed)
                </span>
              </div>

              {/* Per-check results */}
              <div className="space-y-1.5">
                {(diagResult.results || []).map(function(r, idx) {
                  var bg = r.status === 'ok' ? 'bg-green-50 border-green-200'
                    : r.status === 'warn' ? 'bg-amber-50 border-amber-200'
                    : 'bg-red-50 border-red-200';
                  var icon = r.status === 'ok' ? '✓' : r.status === 'warn' ? '⚠' : '✗';
                  var iconColor = r.status === 'ok' ? 'text-green-600'
                    : r.status === 'warn' ? 'text-amber-900' : 'text-red-700';
                  return (
                    <div key={idx} className={'rounded border p-2.5 ' + bg}>
                      <div className="flex items-start gap-2">
                        <span className={'text-base font-bold ' + iconColor}>{icon}</span>
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-slate-900 text-xs">{r.label}</div>
                          <div className="text-[11px] text-slate-700 mt-0.5">{r.message}</div>
                          {r.fix && (
                            <div className="text-[11px] text-slate-600 mt-1 italic">
                              <strong>Fix:</strong> {r.fix}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {!diagResult && !diagRunning && (
            <div className="text-[11px] text-slate-500 mt-1">
              Click <strong>Run Diagnostics</strong> to verify your Twilio credentials, phone numbers, and database tables are all configured correctly.
            </div>
          )}
        </div>
      )}

      {/* === SECTION 1: PHONE NUMBERS === */}
      <div className="bg-white rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold">Your KTC Numbers</h3>
          <span className="text-[10px] text-slate-500 font-medium">
            {numbers.length} number{numbers.length === 1 ? '' : 's'}
          </span>
        </div>

        {numbers.length === 0 ? (
          <div className="text-xs text-slate-500 text-center py-6">
            No phone numbers registered. Run the s30 SQL seed to add them.
          </div>
        ) : (
          <div className="space-y-2">
            {numbers.map(function(n) {
              const assignee = usersWithRouting.find(function(u) { return u.id === n.assigned_to; });
              const isSaving = saving === 'num-' + n.id;
              return (
                <div key={n.id} className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                  {/* Number + label */}
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <div className="font-bold text-slate-900 text-base">
                        {n.phone_number}
                        {n.number_type === 'main' && (
                          <span className="ml-2 text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">MAIN</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600">{n.label || '(no label)'}</div>
                    </div>
                    {isSaving && <span className="text-[10px] text-slate-500">Saving...</span>}
                  </div>

                  {/* Settings grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                    {/* Assignee */}
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Assigned to</label>
                      <select
                        disabled={!canEdit || isSaving}
                        value={n.assigned_to || ''}
                        onChange={function(e) { updateNumber(n.id, 'assigned_to', e.target.value || null); }}
                        className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                      >
                        <option value="">— Unassigned (voicemail only) —</option>
                        {usersWithRouting.map(function(u) {
                          return <option key={u.id} value={u.id}>{u.name || u.email}</option>;
                        })}
                      </select>
                    </div>

                    {/* Recording */}
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Recording</label>
                      <select
                        disabled={!canEdit || isSaving}
                        value={n.recording_enabled ? 'on' : 'off'}
                        onChange={function(e) { updateNumber(n.id, 'recording_enabled', e.target.value === 'on'); }}
                        className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                      >
                        <option value="on">🔴 On (with disclaimer)</option>
                        <option value="off">⚫ Off</option>
                      </select>
                    </div>

                    {/* Voicemail */}
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Voicemail</label>
                      <select
                        disabled={!canEdit || isSaving}
                        value={n.voicemail_enabled ? 'on' : 'off'}
                        onChange={function(e) { updateNumber(n.id, 'voicemail_enabled', e.target.value === 'on'); }}
                        className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                      >
                        <option value="on">📬 On</option>
                        <option value="off">⚫ Off</option>
                      </select>
                    </div>
                  </div>

                  {assignee && (
                    <div className="mt-2 text-[11px] text-slate-600">
                      Calls reach <span className="font-bold">{assignee.name || assignee.email}</span> via {' '}
                      <span className="font-bold">
                        {assignee.phone_vacation_mode ? '(vacation mode — voicemail only)' :
                         assignee.phone_routing === 'browser' ? 'browser only' :
                         assignee.phone_routing === 'cell' ? 'cell only' :
                         'browser, then cell'}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* === SECTION 2: PER-USER ROUTING === */}
      <div className="bg-white rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold">Team Routing Preferences</h3>
          <span className="text-[10px] text-slate-500 font-medium">
            {usersWithRouting.length} team member{usersWithRouting.length === 1 ? '' : 's'}
          </span>
        </div>
        <p className="text-[11px] text-slate-600 mb-3">
          For each team member: set their cell forwarding number, choose how they receive calls,
          and toggle vacation mode (sends all their calls to voicemail).
        </p>

        <div className="space-y-2">
          {usersWithRouting.map(function(u) {
            const isSaving = saving === 'user-' + u.id;
            const isSelf = u.id === myId;
            const editable = canEdit || isSelf;
            return (
              <div key={u.id} className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <span className="font-bold text-slate-900 text-sm">{u.name || u.email}</span>
                    {u.role && <span className="ml-2 text-[10px] font-semibold text-slate-500 uppercase">{u.role}</span>}
                    {isSelf && <span className="ml-2 text-[10px] font-bold text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded">YOU</span>}
                  </div>
                  {isSaving && <span className="text-[10px] text-slate-500">Saving...</span>}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                  {/* Forwarding number */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Cell phone (for forwarding)</label>
                    <input
                      type="tel"
                      disabled={!editable || isSaving}
                      defaultValue={u.forwarding_number || ''}
                      onBlur={function(e) {
                        const val = e.target.value.trim();
                        if (val !== (u.forwarding_number || '')) {
                          updateUserRouting(u.id, 'forwarding_number', val || null);
                        }
                      }}
                      placeholder="+201001234567"
                      className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                    />
                    <div className="text-[10px] text-slate-500 mt-0.5">E.164 format: + then country code + number</div>
                  </div>

                  {/* Routing mode */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">How calls reach me</label>
                    <select
                      disabled={!editable || isSaving}
                      value={u.phone_routing || 'browser_cell'}
                      onChange={function(e) { updateUserRouting(u.id, 'phone_routing', e.target.value); }}
                      className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                    >
                      <option value="browser_cell">Browser, then cell (recommended)</option>
                      <option value="browser">Browser only (cheap)</option>
                      <option value="cell">Cell only</option>
                    </select>
                  </div>

                  {/* Vacation mode */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Vacation mode</label>
                    <select
                      disabled={!editable || isSaving}
                      value={u.phone_vacation_mode ? 'on' : 'off'}
                      onChange={function(e) { updateUserRouting(u.id, 'phone_vacation_mode', e.target.value === 'on'); }}
                      className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                    >
                      <option value="off">Off — receive calls normally</option>
                      <option value="on">🌴 On — all calls to voicemail</option>
                    </select>
                  </div>
                </div>

                {u.phone_routing === 'cell' && !u.forwarding_number && (
                  <div className="mt-2 p-2 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                    ⚠ Cell-only routing but no forwarding number set — calls will go straight to voicemail.
                  </div>
                )}
                {u.phone_routing === 'browser_cell' && !u.forwarding_number && (
                  <div className="mt-2 p-2 rounded bg-blue-50 border border-blue-200 text-[11px] text-blue-900">
                    ℹ Browser-only effectively — no cell number set for fallback.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Cost note */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-[11px] text-slate-700">
        <div className="font-bold mb-1">💵 Cost notes</div>
        <ul className="space-y-1 list-disc list-inside">
          <li><strong>Browser ringing</strong> — essentially free (uses the inbound minute already paid for)</li>
          <li><strong>Cell forwarding to Egypt</strong> — about $0.16-0.22 per minute on top of the inbound rate</li>
          <li><strong>"Browser, then cell"</strong> — only pays the cell rate IF nobody answered in browser first</li>
          <li><strong>Vacation mode</strong> — fully free (calls go straight to voicemail)</li>
        </ul>
      </div>
    </div>
  );
}


export default function SettingsTab({ toast, user, users, onReload, isAdmin, userProfile, categoriesList, onCategoriesReload }) {
  const isSuperAdmin = userProfile?.role === 'super_admin';
  const [section, setSection] = useState('roles');
  const [showAddMember, setShowAddMember] = useState(false);
  const [f, setF] = useState({});
  const [permissions, setPermissions] = useState({});
  const [staleUsers, setStaleUsers] = useState({}); // v55.83-UG (Codex QA 18:24) — a save failed half-way and could not be re-read: don't trust or change these switches until reload
  const [notifPrefs, setNotifPrefs] = useState({});
  const [rules, setRules] = useState([]);
  const [expDescs, setExpDescs] = useState([]);
  const [expSearch, setExpSearch] = useState('');
  const [expCatFilter, setExpCatFilter] = useState('all');
  const [mergeMode, setMergeMode] = useState(null);
  const [mergeTargets, setMergeTargets] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [editingProfile, setEditingProfile] = useState(null);
  const [profileForm, setProfileForm] = useState({});
  const [loaded, setLoaded] = useState(false);
  // v55.83-A.6.27.NEXT (Issue 6) — toggle plain-language descriptions
  // under each permission row in the Module Access table.
  const [showPermDescs, setShowPermDescs] = useState(false);
  // v55.83-A.6.27.NEXT (Issue 6) — quick text filter for the permissions
  // table (search by permission name when there are 50+ rows).
  const [permFilter, setPermFilter] = useState('');

  useEffect(() => {
    loadPrefs();
  }, []);

  const loadPrefs = async () => {
    const [perms, notifs, rls] = await Promise.all([
      supabase.from('module_permissions').select('*'),
      supabase.from('notification_prefs').select('*'),
      supabase.from('expense_rules').select('*').order('created_at', { ascending: false }),
    ]);
    // Load unique expense descriptions from treasury
    try {
      let allTreasury = []; let from = 0;
      while (true) {
        const { data } = await supabase.from('treasury').select('description, category, subcategory, cash_in, cash_out').order('description').range(from, from + 999);
        if (!data || data.length === 0) break;
        allTreasury = allTreasury.concat(data);
        if (data.length < 1000) break;
        from += 1000;
      }
      const descMap = {};
      allTreasury.forEach(t => {
        const desc = (t.description || '').trim();
        if (!desc) return;
        const isExpense = Number(t.cash_out || 0) > 0;
        if (!isExpense) return; // only expenses
        if (!descMap[desc]) descMap[desc] = { description: desc, category: '', subcategory: '', count: 0, total: 0 };
        descMap[desc].count++;
        descMap[desc].total += Number(t.cash_out || 0);
        if (t.category && !descMap[desc].category) descMap[desc].category = t.category;
        if (t.subcategory && !descMap[desc].subcategory) descMap[desc].subcategory = t.subcategory;
      });
      setExpDescs(Object.values(descMap).sort((a, b) => b.total - a.total));
    } catch(e) { console.warn('Expense desc load error:', e); }
    const pMap = {};
    (perms.data || []).forEach(p => {
      if (!pMap[p.user_id]) pMap[p.user_id] = {};
      pMap[p.user_id][p.module_name] = p.has_access;
    });
    setPermissions(pMap);
    const nMap = {};
    (notifs.data || []).forEach(n => {
      if (!nMap[n.user_id]) nMap[n.user_id] = {};
      nMap[n.user_id][n.notif_type] = n.enabled;
    });
    setNotifPrefs(nMap);
    setRules(rls.data || []);
    // Load team profiles
    try {
      const { data: profs } = await supabase.from('team_profiles').select('*');
      const pMap2 = {};
      (profs || []).forEach(p => { pMap2[p.user_id] = p; });
      setProfiles(pMap2);
    } catch(e) { console.log('Profiles not loaded:', e); }
    setLoaded(true);
  };

  const togglePermission = async (userId, module, displayedHasAccess) => {
    if (staleUsers[userId]) { if (toast) toast.error('This person’s switches may be only partly saved. Reload the page before changing more.'); return; } // v55.83-UG
    if (!isSuperAdmin) { if (toast) toast.error('Only the super admin can change permission switches.'); return; } // v55.83-WW — the server refuses it too
    if ((SENSITIVE_PERMS_UI[module] || module === 'releases.manage') && !isSuperAdmin && !displayedHasAccess) { if (toast) toast.error('Only the super admin can switch on “' + module + '”.'); return; } // v55.83-TP
    // These grants use the verified-super-admin API, never the legacy map.
    if (['bank.view_account_balances', 'Bank: View Account Balances', 'bank_balances.view', 'dashboard.full', 'Full dashboard access', 'Banking information access'].includes(module)) {
      if (toast) toast.error('Use Settings → 🏦 Banking & Accounting Access to change these permissions.');
      return;
    }
    // v55.83-IG (Codex) — flip EXACTLY the state the user sees. The caller passes the displayed
    // hasAccess (which already accounts for legacy fallbacks like Open Accounts via readPerm), so a
    // first click always inverts the visible ON/OFF — no default-vs-display mismatch. Falls back to
    // the per-list default only if not provided.
    // (IE/IF history: default had to match display, and the write is optimistic + loud — see below.)
    const isTabPerm = TAB_PERMS.some(p => p.key === module);
    const current = (typeof displayedHasAccess === 'boolean')
      ? displayedHasAccess
      : (permissions[userId]?.[module] ?? (isTabPerm ? true : false));
    const newVal = !current;
    setPermissions(prev => ({ ...prev, [userId]: { ...prev[userId], [module]: newVal } })); // optimistic
    try {
      // v55.83-WW (Max's rule 1 · Codex 21 Nov) — switches are changed ONLY by the server, for the verified signed-in super admin;
      // nobody changes their own, and every change is audited. The server writes the switch under every name it is stored under.
      const resp = await hubFetch('/api/admin/permissions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set', user_id: userProfile && userProfile.id, target_user_id: userId, module_name: module, has_access: newVal }) });
      let j = null; try { j = await resp.json(); } catch (eJ) { j = null; }
      if (!j || !j.ok) throw new Error((j && j.error) || ('the server did not answer (HTTP ' + resp.status + ')'));
      // v55.83-UG (Codex QA 18:06) — the same switch stored under its other names follows, so OFF really is OFF on the server
      const others = permFamily(module).filter(function (k) { return k !== module; });
      if (others.length) { setPermissions(prev => { const nx = { ...(prev[userId] || {}) }; others.forEach(function (k) { if (nx[k] !== undefined) { nx[k] = newVal; } }); return { ...prev, [userId]: nx }; }); }
      if (toast) toast.success((newVal ? 'Granted' : 'Removed') + ': ' + module);
    } catch (err) {
      console.error('[togglePermission]', err);
      setPermissions(prev => ({ ...prev, [userId]: { ...prev[userId], [module]: current } })); // revert
      // v55.83-UG (Codex QA 18:19) — a later write may have failed after an earlier one saved: re-read this person's saved switches so the page shows what is really stored
      let reread = false;
      try { const rr = await supabase.from('module_permissions').select('module_name, has_access').eq('user_id', userId); if (!rr.error && rr.data) { const fresh = {}; rr.data.forEach(function (x) { fresh[x.module_name] = x.has_access; }); setPermissions(prev => ({ ...prev, [userId]: fresh })); reread = true; } } catch (eR) { reread = false; }
      if (!reread) { setStaleUsers(prev => ({ ...prev, [userId]: true })); if (toast) toast.error('Part of this change may have saved, and the page could not check. Reload the page before changing this person’s switches.'); }
      if (toast) toast.error('Could not save permission "' + module + '": ' + ((err && err.message) || 'unknown error') + '. (Only the super admin can change switches, and nobody can change their own.)');
    }
  };

  const toggleNotif = async (userId, notifType) => {
    const current = notifPrefs[userId]?.[notifType] ?? true;
    const newVal = !current;
    try {
      const { data: existing } = await supabase.from('notification_prefs')
        .select('id').eq('user_id', userId).eq('notif_type', notifType).single();
      if (existing) {
        await supabase.from('notification_prefs').update({ enabled: newVal }).eq('id', existing.id);
      } else {
        await supabase.from('notification_prefs').insert({ user_id: userId, notif_type: notifType, enabled: newVal });
      }
      setNotifPrefs(prev => ({ ...prev, [userId]: { ...prev[userId], [notifType]: newVal } }));
    } catch (err) { console.error(err); }
  };

  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError] = useState('');
  const [addSuccess, setAddSuccess] = useState('');
  const [editingUser, setEditingUser] = useState(null);
  const [selectedModules, setSelectedModules] = useState([]);

  const handleAddMember = async () => {
    if (!f.name || !f.email || !f.password) { setAddError('Name, email, and password are required'); return; }
    if (f.password.length < 6) { setAddError('Password must be at least 6 characters'); return; }

    // v55.83-A.6.27.60 — Duplicate-user guard. Was an issue with Amad Abbas
    // (yahoo + outlook both existed for same person → broken stats, broken
    // attribution). Catch case-insensitive email matches AND name matches
    // BEFORE the API call so the operator gets a clear chance to abort.
    var newEmail = (f.email || '').toLowerCase().trim();
    var newName  = (f.name  || '').toLowerCase().trim();
    var dupByEmail = (users || []).find(function (u) {
      return ((u.email || '').toLowerCase().trim()) === newEmail;
    });
    var dupByName = (users || []).find(function (u) {
      return ((u.name || '').toLowerCase().trim()) === newName;
    });
    if (dupByEmail) {
      setAddError('A team member with email ' + dupByEmail.email + ' already exists (name: ' + dupByEmail.name + ', status: ' + (dupByEmail.active === false ? 'Deactivated' : 'Active') + '). Use a different email or reactivate the existing one.');
      return;
    }
    if (dupByName) {
      var proceed = window.confirm(
        'WARNING: A team member named "' + dupByName.name + '" already exists with email ' + dupByName.email + '.\n\n' +
        'Adding another row will likely create duplicate-stats problems (logins split across rows, work attribution split).\n\n' +
        'Click OK to add anyway (you confirm this is a different person), or Cancel to go back and review.'
      );
      if (!proceed) return;
    }

    setAddLoading(true); setAddError(''); setAddSuccess('');
    try {
      var res = await fetchUserAdmin(supabase, '/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: f.name, name_ar: f.nameAr || '', email: f.email,
          password: f.password, role: f.role || 'team',
          reports_to: f.reportsTo || null, phone: f.phone || '',
          modules: isSuperAdmin ? selectedModules : [] // v55.83-WW — only the super admin picks starting switches (the server refuses others)
        })
      });
      var data = await res.json();
      if (data.error) { setAddError(data.error); }
      else if (data.warning) { setAddError(data.warning); }
      else { setAddSuccess(f.name + ' added successfully! They can now log in with ' + f.email); setShowAddMember(false); setF({}); setSelectedModules([]); onReload(); loadPrefs(); }
    } catch (err) { setAddError('Error: ' + err.message); }
    setAddLoading(false);
  };

  const handleUpdateUser = async (userId, updates) => {
    try {
      var res = await fetchUserAdmin(supabase, '/api/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: userId, ...updates })
      });
      var data = await res.json();
      if (data.error) alert('Error: ' + data.error);
      else { onReload(); loadPrefs(); }
    } catch (err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
  };

  const handleDeactivateUser = async (userId, userName) => {
    if (!confirm('Deactivate ' + userName + '? They will no longer be able to log in.')) return;
    try {
      var res = await fetchUserAdmin(supabase, '/api/users?id=' + encodeURIComponent(userId), { method: 'DELETE' });
      var data = await res.json();
      if (data.error) alert('Error: ' + data.error);
      else { onReload(); loadPrefs(); }
    } catch (err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
  };

  const handlePermanentDelete = async (userId, userName) => {
    var confirmation = prompt('Type "DELETE ' + userName + '" to permanently remove this person and all their data. This CANNOT be undone.');
    if (confirmation !== 'DELETE ' + userName) { if (confirmation !== null) alert('Text did not match. Deletion cancelled.'); return; }
    try {
      var res = await fetchUserAdmin(supabase, '/api/users?id=' + encodeURIComponent(userId) + '&permanent=true', { method: 'DELETE' });
      var data = await res.json();
      if (data.error) alert('Error: ' + data.error);
      else { alert(userName + ' has been permanently deleted.'); onReload(); loadPrefs(); }
    } catch (err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
  };

  const toggleModule = (mod) => {
    if (selectedModules.includes(mod)) setSelectedModules(selectedModules.filter(function(m) { return m !== mod; }));
    else setSelectedModules([...selectedModules, mod]);
  };

  // v55.83-A.6.27.NEXT (Issue 7) — was: filter(u => u.role !== 'super_admin').
  // That left deactivated users in the permissions grid as ghost columns
  // (Emad appeared twice — active + deactivated record). isActiveUser()
  // correctly excludes both active===false AND active===null rows.
  const nonSuperUsers = (users || []).filter(u => u.role !== 'super_admin' && isActiveUser(u));
  const activeUsers = filterActiveUsers(users || []);

  return (
    <div>
      <h2 className="text-xl font-extrabold mb-3">Settings / إعدادات</h2>

      {/* Section Tabs */}
      <div className="flex gap-1 mb-3 flex-wrap">
        {[['roles', 'Team & Roles'], ['banking', '🏦 Banking & Accounting Access'], ['profiles', '👤 Team Profiles'], ['permissions', 'Module Access'], ['notifications', 'Notifications'], ['voice', '🎙️ Voice'], ['comms', '📬 Communications'], ['phone', '📞 Phone'], ['greeter', '🤖 AI Greeter'], ...(isSuperAdmin ? [['aimemory', '🧠 AI Memory'], ['admintools', '🛠️ Admin Tools'], ['entities', '🏢 Business Entities'], ['accountingvis', '📅 Accounting Visibility']] : []), ['categories', '🏷️ Categories'], ['rules', 'Category Rules / قواعد'], ['expenses', '📋 Expense Descriptions'], ['customs', '🛃 Customs Rates'], ['translation', '🌐 Translation / ترجمة']].map(([v, l]) => (
          <button key={v} onClick={() => setSection(v)}
            className={'px-3 py-1.5 rounded-lg text-xs font-semibold transition ' + (section === v ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500')}>
            {l}
          </button>
        ))}
      </div>

      {/* ===== AI MEMORY (SUPER ADMIN ONLY) ===== */}
      {section === 'aimemory' && isSuperAdmin && (
        <AIMemorySettingsPanel userProfile={userProfile} toast={toast} />
      )}

      {/* ===== BUSINESS ENTITIES (SUPER ADMIN ONLY) v55.83-A.6.27.53 ===== */}
      {section === 'entities' && isSuperAdmin && (
        <BusinessEntitiesPanel userProfile={userProfile} isSuperAdmin={isSuperAdmin} toast={toast} />
      )}

      {/* ===== ACCOUNTING HISTORY VISIBILITY (SUPER ADMIN ONLY) v55.83-JE ===== */}
      {section === 'accountingvis' && isSuperAdmin && (
        <AccountingVisibilityPanel userProfile={userProfile} toast={toast} />
      )}

      {/* ===== CUSTOMS RATES (v55.51) ===== */}
      {section === 'customs' && (
        <CustomsRateLibrary user={user} isAdmin={isAdmin} />
      )}

      {/* ===== VOICE SETTINGS (ALL USERS) ===== */}
      {section === 'voice' && (
        <VoiceSettingsPanel userProfile={userProfile} toast={toast} />
      )}

      {/* ===== PHONE SETTINGS (Phase B) ===== */}
      {section === 'phone' && (
        <PhoneSettingsPanel
          users={users}
          userProfile={userProfile}
          toast={toast}
          isAdmin={isAdmin}
          isSuperAdmin={isSuperAdmin}
        />
      )}

      {/* ===== ADMIN TOOLS (SUPER ADMIN ONLY) ===== */}
      {section === 'admintools' && isSuperAdmin && (
        <AdminToolsPanel toast={toast} />
      )}

      {/* ===== TEAM & ROLES ===== */}
      {section === 'roles' && (
        <div>
          {/* Role Legend */}
          <div className="bg-white rounded-xl p-4 mb-3">
            <h3 className="text-sm font-bold mb-2">Role Hierarchy</h3>
            <div className="space-y-1 text-xs">
              <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-red-500"></span> Super Admin — sees everything, manages all</div>
              <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-purple-500"></span> Admin/Manager — sees their team</div>
              <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-blue-500"></span> Team Member — sees own data only</div>
            </div>
          </div>

          {/* Add Member */}
          <button onClick={() => { setShowAddMember(true); setF({}); setSelectedModules(['Dashboard','Tickets','Calendar','CRM','Daily Log']); setAddError(''); setAddSuccess(''); }}
            className="px-4 py-2 bg-blue-500 text-white rounded-lg text-xs font-semibold mb-3">+ Add Team Member / إضافة عضو</button>

          {addSuccess && <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 mb-3 text-xs text-emerald-700 font-semibold">✅ {addSuccess}</div>}

          {showAddMember && (
            <div className="bg-blue-50 rounded-xl p-4 mb-3 border border-blue-200">
              <h3 className="text-sm font-bold text-blue-800 mb-3">New Team Member / عضو جديد</h3>
              {addError && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3 text-xs text-red-700">{addError}</div>}
              <div className="grid grid-cols-2 gap-3">
                <div><label className="text-[10px] font-semibold">Name *</label>
                  <input value={f.name || ''} onChange={e => setF({ ...f, name: e.target.value })} className="w-full px-3 py-2 rounded border text-sm" placeholder="Full name" /></div>
                <div><label className="text-[10px] font-semibold">Name (Arabic)</label>
                  <input value={f.nameAr || ''} onChange={e => setF({ ...f, nameAr: e.target.value })} className="w-full px-3 py-2 rounded border text-sm" style={{ direction: 'rtl' }} placeholder="الاسم بالعربي" /></div>
                <div><label className="text-[10px] font-semibold">Email *</label>
                  <input type="email" value={f.email || ''} onChange={e => setF({ ...f, email: e.target.value })} className="w-full px-3 py-2 rounded border text-sm" placeholder="name@company.com" /></div>
                <div><label className="text-[10px] font-semibold">Password * <span className="text-slate-400">(min 6 chars)</span></label>
                  <input type="text" value={f.password || ''} onChange={e => setF({ ...f, password: e.target.value })} className="w-full px-3 py-2 rounded border text-sm" placeholder="Temp password" /></div>
                <div><label className="text-[10px] font-semibold">Phone</label>
                  <input value={f.phone || ''} onChange={e => setF({ ...f, phone: e.target.value })} className="w-full px-3 py-2 rounded border text-sm" placeholder="+20..." /></div>
                <div><label className="text-[10px] font-semibold">Role</label>
                  <select value={f.role || 'team'} onChange={e => setF({ ...f, role: e.target.value })} className="w-full px-3 py-2 rounded border text-sm">
                    {ROLES.map(r => <option key={r.v} value={r.v}>{r.l}</option>)}
                  </select></div>
                <div><label className="text-[10px] font-semibold">Reports To / المدير</label>
                  <select value={f.reportsTo || ''} onChange={e => setF({ ...f, reportsTo: e.target.value })} className="w-full px-3 py-2 rounded border text-sm">
                    <option value="">None (Top Level)</option>
                    {(users || []).filter(u => (u.role === 'super_admin' || u.role === 'admin') && isActiveUser(u)).map(u => (
                      <option key={u.id} value={u.id}>{u.name}</option>
                    ))}
                  </select></div>
              </div>
              <div className="mt-3">
                <label className="text-[10px] font-semibold mb-1 block">Module Access / الصلاحيات</label>
                {!isSuperAdmin && <div className="text-[10px] text-slate-500 mb-1">Only the super admin picks starting switches. The person is added with everything off; the super admin switches on what they need.</div>}
                <div className="flex gap-2 flex-wrap">
                  {MODULES.map(mod => (
                    <label key={mod} className={'flex items-center gap-1 px-2 py-1 rounded border text-[10px] cursor-pointer ' + (selectedModules.includes(mod) ? 'bg-blue-100 border-blue-300 text-blue-700 font-bold' : 'bg-white border-slate-200 text-slate-500')}>
                      <input type="checkbox" checked={selectedModules.includes(mod)} disabled={!isSuperAdmin} onChange={() => toggleModule(mod)} className="w-3 h-3" />
                      {mod}
                    </label>
                  ))}
                </div>
                <div className="flex gap-1 mt-1">
                  <button onClick={() => setSelectedModules([...MODULES])} className="text-[9px] text-blue-500 hover:underline">Select All</button>
                  <button onClick={() => setSelectedModules([])} className="text-[9px] text-slate-500 hover:underline">Clear</button>
                </div>
              </div>
              <div className="flex gap-2 mt-3">
                <button onClick={handleAddMember} disabled={addLoading}
                  className="px-4 py-2 bg-emerald-500 text-white rounded-lg text-sm font-semibold disabled:opacity-50">
                  {addLoading ? 'Creating...' : '✅ Create Account & Add / إنشاء حساب'}
                </button>
                <button onClick={() => { setShowAddMember(false); setAddError(''); }} className="px-4 py-2 border border-slate-200 rounded-lg text-sm">Cancel</button>
              </div>
              <div className="text-[9px] text-slate-500 mt-2">This creates a login account + sets their role and permissions. They can sign in immediately.</div>
            </div>
          )}

          {/* Team Members List */}
          <div className="space-y-2">
            {(users || []).map(u => {
              const roleInfo = ROLES.find(r => r.v === u.role) || ROLES[2];
              const reportsToUser = users?.find(m => m.id === u.reports_to);
              const isEditing = editingUser === u.id;
              return (
                <div key={u.id} className={'bg-white rounded-xl p-4 border ' + (u.active === false ? 'opacity-50 border-red-200' : isEditing ? 'border-blue-400 shadow-md' : 'border-slate-200')}>
                  {isEditing ? (
                    <div>
                      <h4 className="text-xs font-bold text-blue-700 mb-2">✏️ Editing {u.name}</h4>
                      <div className="grid grid-cols-2 gap-3">
                        <div><label className="text-[10px] font-semibold">Name</label>
                          <input defaultValue={u.name} id={'edit-name-'+u.id} className="w-full px-3 py-2 rounded border text-sm" /></div>
                        <div><label className="text-[10px] font-semibold">Name (Arabic)</label>
                          <input defaultValue={u.name_ar||''} id={'edit-namear-'+u.id} className="w-full px-3 py-2 rounded border text-sm" style={{direction:'rtl'}} /></div>
                        <div><label className="text-[10px] font-semibold">Email</label>
                          <input defaultValue={u.email} className="w-full px-3 py-2 rounded border text-sm bg-slate-50" disabled />
                          <div className="text-[9px] text-slate-500">Email cannot be changed</div></div>
                        <div><label className="text-[10px] font-semibold">Phone</label>
                          <input defaultValue={u.phone||''} id={'edit-phone-'+u.id} className="w-full px-3 py-2 rounded border text-sm" placeholder="+20..." /></div>
                        <div><label className="text-[10px] font-semibold">Role</label>
                          <select defaultValue={u.role} id={'edit-role-'+u.id} className="w-full px-3 py-2 rounded border text-sm">
                            {ROLES.map(r => <option key={r.v} value={r.v}>{r.l}</option>)}
                          </select></div>
                        <div><label className="text-[10px] font-semibold">Reports To</label>
                          <select defaultValue={u.reports_to||''} id={'edit-reports-'+u.id} className="w-full px-3 py-2 rounded border text-sm">
                            <option value="">None (Top Level)</option>
                            {(users || []).filter(m => m.id !== u.id && isActiveUser(m)).map(m => (
                              <option key={m.id} value={m.id}>{m.name}</option>
                            ))}
                          </select></div>
                        <div><label className="text-[10px] font-semibold">New Password <span className="text-slate-400">(leave blank to keep)</span></label>
                          <input type="text" id={'edit-pw-'+u.id} className="w-full px-3 py-2 rounded border text-sm" placeholder="Min 6 chars" /></div>
                      </div>
                      <div className="flex gap-2 mt-3">
                        <button onClick={async () => {
                          var updates = {
                            name: document.getElementById('edit-name-'+u.id).value,
                            name_ar: document.getElementById('edit-namear-'+u.id).value,
                            phone: document.getElementById('edit-phone-'+u.id).value,
                            role: document.getElementById('edit-role-'+u.id).value,
                            reports_to: document.getElementById('edit-reports-'+u.id).value || null
                          };
                          var pw = document.getElementById('edit-pw-'+u.id).value;
                          if (pw) { if (pw.length < 6) { alert('Password must be at least 6 characters'); return; } updates.new_password = pw; }
                          await handleUpdateUser(u.id, updates);
                          setEditingUser(null);
                        }} className="px-4 py-2 bg-emerald-500 text-white rounded-lg text-xs font-semibold">💾 Save Changes</button>
                        <button onClick={() => setEditingUser(null)} className="px-4 py-2 border border-slate-200 rounded-lg text-xs">Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="flex justify-between items-start">
                        <div>
                          <div className="text-sm font-bold">{u.name} {u.active === false && <span className="text-red-500 text-[10px]">(Deactivated)</span>}</div>
                          {u.name_ar && <div className="text-xs text-slate-500" style={{ direction: 'rtl' }}>{u.name_ar}</div>}
                          <div className="text-xs text-slate-400">{u.email}</div>
                          {u.phone && <div className="text-[10px] text-slate-500">📱 {u.phone}</div>}
                          {reportsToUser && <div className="text-[10px] text-slate-500">Reports to: {reportsToUser.name}</div>}
                        </div>
                        <span className={'text-xs font-bold ' + roleInfo.c}>{roleInfo.l}</span>
                      </div>
                      <div className="flex gap-2 mt-2 flex-wrap items-center">
                        <button onClick={() => setEditingUser(u.id)}
                          className="px-2 py-1 rounded border border-blue-300 text-blue-600 text-[10px] font-semibold">✏️ Edit</button>
                        <button onClick={() => {
                          var pw = prompt('New password for ' + u.name + ' (min 6 chars):');
                          if (pw && pw.length >= 6) handleUpdateUser(u.id, { new_password: pw });
                          else if (pw) alert('Password must be at least 6 characters');
                        }} className="px-2 py-1 rounded border border-amber-400 text-amber-900 text-[10px] font-bold">🔑 Reset Password</button>
                        {/* v55.83-A.6.27.66 (bug sweep) — was u.active !== false
                            (only blocks active===false, not null). Now uses
                            the shared isActiveUser helper so a NULL-active
                            user shows the "Reactivate" button (correct), not
                            "Deactivate" (would be a no-op). */}
                        {isActiveUser(u) && <button onClick={() => handleDeactivateUser(u.id, u.name)}
                          className="px-2 py-1 rounded border border-red-300 text-red-500 text-[10px] font-semibold">Deactivate</button>}
                        {!isActiveUser(u) && <button onClick={() => handleUpdateUser(u.id, { active: true })}
                          className="px-2 py-1 rounded border border-emerald-300 text-emerald-600 text-[10px] font-semibold">✅ Reactivate</button>}
                        {isSuperAdmin && <button onClick={() => handlePermanentDelete(u.id, u.name)}
                          className="px-2 py-1 rounded border border-red-600 bg-red-50 text-red-700 text-[10px] font-bold">🗑 Delete Permanently</button>}
                      </div>
                      {u.role === 'accountant' && (() => {
                        const mine = permissions[u.id] || {};
                        return (
                          <div className="mt-2 p-2 rounded border border-emerald-300 bg-emerald-50" data-testid={'tax-pack-access-' + u.id}>
                            <div className="text-[11px] font-bold text-emerald-900">🧾 Tax pack access — accountant</div>
                            <div className="text-[10px] text-slate-600 mb-1">This person signs in to the accountant pages only (/tax-pack: reports, bank transactions, categories) — nothing else in the Hub opens for them. Tick what they may see, company by company. Only the super admin can change these boxes.</div>
                            <div className="flex flex-wrap gap-3">
                              {TAX_PACK_ACCESS_BOXES.map(b => {
                                const has = mine[b.key] === true;
                                return (
                                  <label key={b.key} title={b.hint} className="flex items-center gap-1 text-[11px] text-slate-800">
                                    <input type="checkbox" checked={has} disabled={!isSuperAdmin} onChange={() => togglePermission(u.id, b.key, has)} /> {b.label}
                                  </label>
                                );
                              })}
                            </div>
                            {mine['tax_pack.view'] !== true && <div className="text-[10px] text-amber-800 mt-1">The Tax pack stays closed until “Can open the Tax pack” is ticked.</div>}
                            {mine['tax_pack.view'] === true && !TAX_PACK_COMPANY_KEYS.some(k => mine[k] === true) && <div className="text-[10px] text-amber-800 mt-1">Tick at least one company — with none ticked the Tax pack shows nothing.</div>}
                            <table className="mt-2 text-[11px] text-slate-800" data-testid={'accountant-access-' + u.id}>
                              <thead><tr><th className="text-left pr-3 font-semibold">Accountant pages</th>{ACCOUNTANT_GRID_COMPANIES.map(c => <th key={c[0]} className="px-2 font-semibold">{c[1]}</th>)}</tr></thead>
                              <tbody>{ACCOUNTANT_GRID_ROWS.map(row => (
                                <tr key={row.area} title={row.hint}><td className="pr-3">{row.label}</td>{ACCOUNTANT_GRID_COMPANIES.map(c => {
                                  const key = accountantPerm(row.area, c[0]); const has = mine[key] === true;
                                  return <td key={c[0]} className="px-2 text-center"><input type="checkbox" aria-label={row.label + ': ' + c[1]} checked={has} disabled={!isSuperAdmin} onChange={() => togglePermission(u.id, key, has)} /></td>;
                                })}</tr>
                              ))}</tbody>
                            </table>
                            {ACCOUNTANT_GRID_COMPANIES.some(c => mine[accountantPerm('categories_edit', c[0])] === true && mine[accountantPerm('bank', c[0])] !== true) && <div className="text-[10px] text-amber-800 mt-1">“Change categories” works only together with “Bank transactions” for the same company.</div>}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===== TEAM PROFILES ===== */}
      {section === 'profiles' && (
        <div className="bg-white rounded-xl p-4">
          <h3 className="text-sm font-bold mb-1">Team Profiles / \u0645\u0644\u0641\u0627\u062a \u0627\u0644\u0641\u0631\u064a\u0642</h3>
          <p className="text-[10px] text-slate-500 mb-3">Add personal info about team members. AI Secretary uses this for personalized conversations.</p>

          {editingProfile ? (() => {
            const u = users.find(x => x.id === editingProfile);
            const pf = profileForm;
            const set = (k, v) => setProfileForm(prev => ({ ...prev, [k]: v }));
            return (
              <div className="border-2 border-blue-300 rounded-xl p-4 mb-3 bg-blue-50/30">
                <div className="flex justify-between items-center mb-3">
                  <h4 className="font-bold text-sm">{u?.name || 'Unknown'}</h4>
                  <button onClick={() => setEditingProfile(null)} className="text-slate-400 text-lg">\u2715</button>
                </div>
                <div className="grid grid-cols-2 gap-2 mb-3">
                  <div><label className="text-[10px] font-bold text-slate-500">Nickname</label>
                    <input value={pf.nickname || ''} onChange={e => set('nickname', e.target.value)} placeholder="How they like to be called" className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                  <div><label className="text-[10px] font-bold text-slate-500">Birthday</label>
                    <input type="date" value={pf.birthday || ''} onChange={e => set('birthday', e.target.value)} className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                  <div><label className="text-[10px] font-bold text-slate-500">Location</label>
                    <input value={pf.location || ''} onChange={e => set('location', e.target.value)} placeholder="City, area..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                  <div><label className="text-[10px] font-bold text-slate-500">Phone</label>
                    <input value={pf.phone || ''} onChange={e => set('phone', e.target.value)} placeholder="Personal phone" className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                  <div><label className="text-[10px] font-bold text-slate-500">Role / Title</label>
                    <input value={pf.job_title || ''} onChange={e => set('job_title', e.target.value)} placeholder="Warehouse manager, Accountant..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                  <div><label className="text-[10px] font-bold text-slate-500">Years with company</label>
                    <input type="number" value={pf.years_with_company || ''} onChange={e => set('years_with_company', e.target.value)} className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                </div>
                <div className="mb-2"><label className="text-[10px] font-bold text-slate-500">Family</label>
                  <input value={pf.family_info || ''} onChange={e => set('family_info', e.target.value)} placeholder="Married, 3 kids, wife Fatma..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                <div className="mb-2"><label className="text-[10px] font-bold text-slate-500">Interests & Hobbies</label>
                  <input value={pf.interests || ''} onChange={e => set('interests', e.target.value)} placeholder="Football, fishing, cooking..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                <div className="mb-2"><label className="text-[10px] font-bold text-slate-500">Favorite food</label>
                  <input value={pf.favorite_food || ''} onChange={e => set('favorite_food', e.target.value)} placeholder="Koshary, grilled chicken..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                <div className="mb-2"><label className="text-[10px] font-bold text-slate-500">Personality</label>
                  <textarea value={pf.personality || ''} onChange={e => set('personality', e.target.value)} rows={2} placeholder="Quiet, hardworking, likes jokes..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                <div className="mb-2"><label className="text-[10px] font-bold text-slate-500">Strengths</label>
                  <input value={pf.strengths || ''} onChange={e => set('strengths', e.target.value)} placeholder="Great with numbers, reliable..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                <div className="mb-2"><label className="text-[10px] font-bold text-slate-500">Areas to improve</label>
                  <input value={pf.weaknesses || ''} onChange={e => set('weaknesses', e.target.value)} placeholder="Needs reminders, sometimes late..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                <div className="mb-2"><label className="text-[10px] font-bold text-slate-500">Conversation starters</label>
                  <textarea value={pf.conversation_starters || ''} onChange={e => set('conversation_starters', e.target.value)} rows={2} placeholder="Ask about his son, how the car is, Al Ahly..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                <div className="mb-2"><label className="text-[10px] font-bold text-slate-500">Important notes</label>
                  <textarea value={pf.notes || ''} onChange={e => set('notes', e.target.value)} rows={2} placeholder="Health issues, preferences, sensitivities..." className="w-full border rounded-lg px-3 py-2 text-xs" /></div>
                <div className="mb-3"><label className="text-[10px] font-bold text-slate-500">Preferred language</label>
                  <select value={pf.preferred_language || 'ar'} onChange={e => set('preferred_language', e.target.value)} className="border rounded-lg px-3 py-2 text-xs">
                    <option value="ar">Arabic</option><option value="en">English</option><option value="both">Both</option>
                  </select></div>
                <button onClick={async () => {
                  try {
                    const record = { ...pf, user_id: editingProfile };
                    delete record.id; delete record.created_at;
                    if (profiles[editingProfile]?.id) {
                      await supabase.from('team_profiles').update(record).eq('id', profiles[editingProfile].id);
                    } else {
                      await supabase.from('team_profiles').insert(record);
                    }
                    setEditingProfile(null); loadPrefs();
                  } catch (err) { alert('Error: ' + err.message); }
                }} className="px-4 py-2 bg-blue-500 text-white rounded-lg text-xs font-semibold">Save Profile</button>
              </div>
            );
          })() : null}

          <div className="space-y-2">
            {/* v55.83-A.6.27.NEXT (Issue 7) — hide deactivated from profiles list */}
            {activeUsers.map(u => {
              const p = profiles[u.id] || {};
              const hasProfile = Object.keys(p).length > 2;
              return (
                <div key={u.id} className="bg-slate-50 rounded-xl p-3 border flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center text-lg font-bold text-blue-600">{(u.name || '?')[0]}</div>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-sm">{u.name} {p.nickname ? `(${p.nickname})` : ''}</div>
                    <div className="text-[10px] text-slate-500">{u.email} \u2022 {u.role}</div>
                    {hasProfile ? (
                      <div className="mt-1 space-y-0.5">
                        {p.job_title && <div className="text-[10px]">\ud83d\udcbc {p.job_title}</div>}
                        {p.location && <div className="text-[10px]">\ud83d\udccd {p.location}</div>}
                        {p.family_info && <div className="text-[10px]">\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc66 {p.family_info}</div>}
                        {p.interests && <div className="text-[10px]">\u2b50 {p.interests}</div>}
                        {p.conversation_starters && <div className="text-[10px] text-blue-500">\ud83d\udcac {p.conversation_starters}</div>}
                      </div>
                    ) : (
                      <div className="text-[10px] text-slate-500 mt-1">No profile yet</div>
                    )}
                  </div>
                  <button onClick={() => { setEditingProfile(u.id); setProfileForm(profiles[u.id] || {}); }}
                    className="px-3 py-1.5 bg-blue-50 text-blue-600 rounded-lg text-[10px] font-semibold">
                    {hasProfile ? 'Edit' : '+ Add'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

            {/* ===== MODULE ACCESS ===== */}
      {/* v55.83-RI (Max, Nov 9 10:38: "i need all of the banking permissions in one box and easy to understand and use") */}
      {section === 'banking' && (
        <div>
          <BankingAccessPanel users={nonSuperUsers} permissions={permissions} togglePermission={togglePermission} staleUsers={staleUsers} />
          <div className="text-[12px] font-extrabold mb-2" style={{ color: '#334155' }}>Advanced — ClickBooks admin tools (super admin)</div>
          <ClickBooksOperatorPermissions />
        </div>
      )}
      {section === 'permissions' && (
        <div className="bg-white rounded-xl p-4">
          <div className="rounded-lg p-3 mb-4 text-[12px] font-bold" style={{ background: '#e0f2fe', border: '1px solid #7dd3fc', color: '#0c4a6e' }}>
            🏦 Every banking & accounting switch (ClickBooks, Wave Hub, money totals, bank balances, bank work, bills, wires, order reconciliation) is now in ONE place: <button onClick={() => setSection('banking')} className="underline font-extrabold" style={{ color: '#075985' }}>Settings → 🏦 Banking & Accounting Access</button>. This table holds everything else.
          </div>
          {/* v55.83-A.6.27.NEXT (Issues 4, 5, 6) — Permissions table rebuild:
              - Heading + controls live ABOVE the scroll container so they stay
                visible while scrolling.
              - Table is in its own scroll container with max-height, so the
                user-name header row stays pinned at top and the
                permission-name column stays pinned at left.
              - "Show descriptions" toggle reveals a plain-language explanation
                under each permission name.
              - Filter input lets you search 50+ permissions by name.
              - "Open Accounts" is now in TAB ACCESS (default ON); the action
                permission is renamed "Edit Open Accounts" (default OFF). */}
          <div className="flex items-start justify-between gap-4 mb-3 flex-wrap">
            <div>
              <h3 className="text-sm font-bold">Module Access / صلاحيات الوحدات</h3>
              <p className="text-[10px] text-slate-500 mt-0.5">Toggle modules and actions for team members. The two special financial permissions use the separate control above.</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <input
                type="text"
                value={permFilter}
                onChange={e => setPermFilter(e.target.value)}
                placeholder="🔎 Filter by name…"
                className="px-3 py-1.5 rounded border border-slate-300 text-[11px] w-44 focus:outline-none focus:border-slate-500 bg-white"
              />
              <button
                onClick={() => setShowPermDescs(!showPermDescs)}
                className={'px-3 py-1.5 rounded text-[11px] font-bold border transition-colors ' + (showPermDescs ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500')}
                title="Show plain-language description under each permission name"
              >
                {showPermDescs ? 'ⓘ Descriptions: ON' : 'ⓘ Show descriptions'}
              </button>
            </div>
          </div>

          {/* Helper: match against filter (case-insensitive) */}
          {(() => {
            const fLow = permFilter.trim().toLowerCase();
            const matches = (label, desc) => {
              if (!fLow) return true;
              return label.toLowerCase().includes(fLow) || (desc || '').toLowerCase().includes(fLow);
            };
            const visibleTabs = TAB_PERMS.filter(p => matches(p.label, p.desc));
            const visibleActions = ACTION_PERMS.filter(p => BANKING_KEYS.indexOf(p.key) < 0 && matches(p.label, p.desc)); // v55.83-RI — banking switches live in their own box
            const colCount = nonSuperUsers.length + 1;

            // v55.83-A.6.27.NEXT (Issue 4 back-compat) — for "Edit Open Accounts"
            // specifically, fall back to the legacy "Open Accounts" key if the
            // new key isn't set yet. That way users who had Open Accounts
            // turned on before the split keep their edit access by default.
            const readPerm = (userId, key, fallbackKey, defaultVal) => {
              const userPerms = permissions[userId] || {};
              if (key in userPerms) return userPerms[key] === true;
              if (fallbackKey && fallbackKey in userPerms) return userPerms[fallbackKey] === true;
              return defaultVal;
            };

            return (
              <div className="border border-slate-200 rounded-lg overflow-auto" style={{ maxHeight: 'calc(100vh - 260px)' }}>
                <table className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-30">
                    <tr className="bg-slate-100 shadow-[0_1px_0_0_rgb(203,213,225)]">
                      <th className="sticky left-0 z-40 bg-slate-100 px-3 py-2 text-left text-[10px] font-bold border-r border-slate-200 min-w-[200px]">
                        Module / Permission
                      </th>
                      {nonSuperUsers.map(u => (
                        <th key={u.id} className="px-2 py-2 text-center text-[10px] font-bold min-w-[80px]">{u.name}
                          <div><button type="button" title="Switch on everything an accounting staff member needs (invoices, bills, bank lines for matching, wires prep). Never profit, money totals, balances or private accounts." onClick={async () => { if (!window.confirm('Set ' + u.name + ' up as Accounting Staff? This switches ON: ' + ACCOUNTING_STAFF_PRESET.join(', ') + '. Nothing is switched off.')) { return; } for (const k of ACCOUNTING_STAFF_PRESET) { const cur = !!(permissions[u.id] && permissions[u.id][k]); if (!cur) { await togglePermission(u.id, k, false); } } }} className="mt-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-100 text-indigo-800 hover:bg-indigo-200">＋ Accounting Staff</button></div></th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {/* Tab Access banner */}
                    {visibleTabs.length > 0 && (
                      <tr>
                        <td colSpan={colCount} className="sticky left-0 px-3 py-2 bg-blue-50 text-[10px] font-bold text-blue-800 border-b border-blue-200">
                          📑 TAB ACCESS — which tabs the user can see (default: ON)
                        </td>
                      </tr>
                    )}
                    {visibleTabs.map(p => (
                      <tr key={p.key} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="sticky left-0 z-10 bg-white hover:bg-slate-50 px-3 py-1.5 border-r border-slate-100 align-top">
                          <div className="text-[11px] font-semibold text-slate-900">{p.label}</div>
                          {showPermDescs && (
                            <div className="text-[10px] text-slate-500 mt-0.5 leading-tight max-w-[300px]">{p.desc}</div>
                          )}
                        </td>
                        {nonSuperUsers.map(u => {
                          // v55.83-A.6.27.NEXT (Issue 4) — for Open Accounts TAB,
                          // legacy users who had `Open Accounts: true` keep view access.
                          const hasAccess = p.key === 'Open Accounts'
                            ? readPerm(u.id, 'Open Accounts', null, true)
                            : (permissions[u.id]?.[p.key] ?? true);
                          return (
                            <td key={u.id} className="px-2 py-1.5 text-center align-top">
                              <button onClick={() => togglePermission(u.id, p.key, hasAccess)}
                                className={'px-2 py-0.5 rounded text-[9px] font-bold transition-colors ' + (hasAccess ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-red-100 text-red-900 border border-red-300 hover:bg-red-200')}>
                                {hasAccess ? 'ON' : 'OFF'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}

                    {/* Action Permissions banner */}
                    {visibleActions.length > 0 && (
                      <tr>
                        <td colSpan={colCount} className="sticky left-0 px-3 py-2 bg-amber-50 text-[10px] font-bold text-amber-900 border-b border-amber-200">
                          🔐 ACTION PERMISSIONS — what the user can DO (default: OFF) · Tab ON + Edit OFF = Read Only 👁️
                        </td>
                      </tr>
                    )}
                    {visibleActions.map(p => (
                      <tr key={p.key} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="sticky left-0 z-10 bg-white hover:bg-slate-50 px-3 py-1.5 border-r border-slate-100 align-top">
                          <div className="text-[11px] font-semibold text-amber-900">{p.label}</div>
                          {showPermDescs && (
                            <div className="text-[10px] text-slate-500 mt-0.5 leading-tight max-w-[300px]">{p.desc}</div>
                          )}
                        </td>
                        {nonSuperUsers.map(u => {
                          // v55.83-A.6.27.NEXT (Issue 4) — for "Edit Open Accounts",
                          // legacy users who had `Open Accounts: true` automatically
                          // get edit access until super_admin explicitly changes it.
                          const hasAccess = p.key === 'Edit Open Accounts'
                            ? readPerm(u.id, 'Edit Open Accounts', 'Open Accounts', false)
                            : (permissions[u.id]?.[p.key] ?? false);
                          return (
                            <td key={u.id} className="px-2 py-1.5 text-center align-top">
                              <button onClick={() => togglePermission(u.id, p.key, hasAccess)}
                                className={'px-2 py-0.5 rounded text-[9px] font-bold transition-colors ' + (hasAccess ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-red-100 text-red-900 border border-red-300 hover:bg-red-200')}>
                                {hasAccess ? 'ON' : 'OFF'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}

                    {/* Empty state when filter matches nothing */}
                    {visibleTabs.length === 0 && visibleActions.length === 0 && (
                      <tr>
                        <td colSpan={colCount} className="px-3 py-6 text-center text-[11px] text-slate-500 italic">
                          No permissions match "{permFilter}"
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>
      )}

      {/* ===== NOTIFICATIONS ===== */}
      {section === 'notifications' && (
        <div className="bg-white rounded-xl p-4 overflow-auto">
          <h3 className="text-sm font-bold mb-3">Email Notification Controls / إشعارات البريد</h3>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50">
                <th className="px-2 py-1.5 text-left text-[10px] font-bold">Notification Type</th>
                {/* v55.83-A.6.27.NEXT (Issue 7) — hide deactivated from notifications grid */}
                {activeUsers.map(u => (
                  <th key={u.id} className="px-2 py-1.5 text-center text-[10px] font-bold">{u.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {NOTIF_TYPES.map(nt => (
                <tr key={nt.v} className="border-b border-slate-50">
                  <td className="px-2 py-1.5 text-[10px] font-semibold">{nt.l}</td>
                  {activeUsers.map(u => {
                    const enabled = notifPrefs[u.id]?.[nt.v] ?? true;
                    return (
                      <td key={u.id} className="px-2 py-1 text-center">
                        <button onClick={() => toggleNotif(u.id, nt.v)}
                          className={'px-2 py-0.5 rounded text-[9px] font-bold ' + (enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-900 border border-red-300')}>
                          {enabled ? 'ON' : 'OFF'}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ===== COMMUNICATIONS ===== */}
      {section === 'comms' && (
        <div className="space-y-3">
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-bold mb-3">📧 Gmail Integration</h3>
            <p className="text-xs text-slate-500 mb-3">Connect your Gmail account to read and send emails from the app and AI Secretary.</p>
            <button onClick={() => { openGmailConnect(); }}
              className="px-4 py-2 rounded-lg text-sm font-bold text-white" style={{background:'linear-gradient(135deg, #0ea5e9, #3b82f6)'}}>
              Connect Gmail Account
            </button>
            <div className="mt-2 text-[10px] text-slate-500">Requires: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI in Vercel env vars</div>
          </div>
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-bold mb-3">💬 WhatsApp Business (Twilio)</h3>
            <p className="text-xs text-slate-500 mb-3">Send and receive WhatsApp messages via Twilio. Set up your Twilio account first.</p>
            <div className="text-xs text-slate-500 space-y-1">
              <div>1. Create account at <strong>twilio.com</strong></div>
              <div>2. Get Account SID + Auth Token from console</div>
              <div>3. Enable WhatsApp sandbox or request a business number</div>
              <div>4. Add to Vercel: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM</div>
              <div>5. Set webhook URL: <code className="bg-slate-100 px-1 rounded">https://nexttrade-hub.vercel.app/api/whatsapp/webhook</code></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-bold mb-3">🤖 AI Secretary Communications</h3>
            <p className="text-xs text-slate-500 mb-2">Once Gmail and/or WhatsApp are connected, the AI Secretary can:</p>
            <div className="text-xs text-slate-600 space-y-1">
              <div>• Check email: <em>&quot;Check my email for anything urgent&quot;</em></div>
              <div>• Search email: <em>&quot;Find emails from Ahmed about shipping&quot;</em></div>
              <div>• Reply to email: <em>&quot;Reply to Ahmed and tell him Thursday&quot;</em></div>
              <div>• Send WhatsApp: <em>&quot;Send WhatsApp to Omar confirming the shipment&quot;</em></div>
              <div>• Create tickets from messages: <em>&quot;Create a ticket from that email&quot;</em></div>
            </div>
            <p className="text-[10px] text-slate-500 mt-2">All sends require your approval first. Full audit log in Communications tab.</p>
          </div>
        </div>
      )}

      {/* ===== CATEGORIES MANAGER ===== */}
      {/* ===== AI GREETER SETTINGS ===== */}
      {section === 'greeter' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-base font-bold mb-1">🤖 AI Greeter Settings</h3>
          <p className="text-xs text-slate-500 mb-4">Configure the AI personality that greets each team member when they log in. Super admin can set per-user preferences.</p>
          
          <div className="space-y-3">
            {/* v55.83-A.6.27.NEXT (Issue 7) — hide deactivated from AI Greeter settings */}
            {activeUsers.filter(u => u.role !== 'super_admin' || isSuperAdmin).map(u => (
              <div key={u.id} className="border border-slate-200 rounded-lg p-4">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <div className="text-sm font-bold">{u.name}</div>
                    <div className="text-[10px] text-slate-500">{u.email}</div>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <span className="text-[10px] text-slate-500">Greeter</span>
                    <input type="checkbox" checked={u.greeter_enabled !== false}
                      onChange={async (e) => {
                        try {
                          const { error } = await supabase.from('users').update({ greeter_enabled: e.target.checked }).eq('id', u.id);
                          if (error) { if (toast) toast.error('Save failed: ' + error.message); return; }
                          auditWrite('users', u.id, 'update', user?.id, { greeter_enabled: u.greeter_enabled !== false }, { greeter_enabled: e.target.checked });
                          if (toast) toast.success(e.target.checked ? 'Greeter enabled ✓' : 'Greeter disabled');
                          onReload();
                        } catch(err) { if (toast) toast.error(err.message); }
                      }}
                      className="w-4 h-4 rounded" />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-semibold text-slate-500 block mb-1">Personality</label>
                    <select value={u.greeter_personality || 'friendly'}
                      onChange={async (e) => {
                        const val = e.target.value;
                        try {
                          const { error } = await supabase.from('users').update({ greeter_personality: val }).eq('id', u.id);
                          if (error) { if (toast) toast.error('Save failed: ' + error.message); return; }
                          auditWrite('users', u.id, 'update', user?.id, { greeter_personality: u.greeter_personality || null }, { greeter_personality: val });
                          if (toast) toast.success('Personality updated ✓');
                          onReload();
                        } catch(err) { if (toast) toast.error(err.message); }
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs">
                      {(PERSONALITIES || []).map(p => (
                        <option key={p.id} value={p.id}>{p.label} — {p.desc}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-slate-500 block mb-1">Language</label>
                    <select value={u.greeter_language || 'en'}
                      onChange={async (e) => {
                        const val = e.target.value;
                        try {
                          const { error } = await supabase.from('users').update({ greeter_language: val }).eq('id', u.id);
                          if (error) { if (toast) toast.error('Save failed: ' + error.message); return; }
                          auditWrite('users', u.id, 'update', user?.id, { greeter_language: u.greeter_language || null }, { greeter_language: val });
                          if (toast) toast.success('Language updated ✓');
                          onReload();
                        } catch(err) { if (toast) toast.error(err.message); }
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs">
                      <option value="en">🇺🇸 English</option>
                      <option value="ar">🇪🇬 Arabic / عربي</option>
                    </select>
                  </div>
                </div>
                <div className="mt-2 text-[10px] text-slate-500">
                  Current: {(PERSONALITIES || []).find(p => p.id === (u.greeter_personality || 'friendly'))?.label || 'Friendly'} · {u.greeter_language === 'ar' ? 'Arabic' : 'English'}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 p-4 bg-indigo-50 rounded-lg border border-indigo-200">
            <div className="text-xs font-bold text-indigo-700 mb-2">Personality Types</div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              {(PERSONALITIES || []).map(p => (
                <div key={p.id} className="bg-white rounded-lg p-3 border border-indigo-100">
                  <div className="text-sm font-bold">{p.label}</div>
                  <div className="text-[10px] text-slate-500">{p.desc}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {section === 'categories' && (
        <div className="bg-white rounded-xl p-4">
          <div className="flex justify-between items-center mb-4">
            <div>
              <h3 className="text-sm font-bold">🏷️ Manage Categories & Subcategories</h3>
              <p className="text-[10px] text-slate-500">Categories are stored bilingually in the <code className="bg-slate-100 px-1 rounded">categories</code> table. Arabic is the stable internal key; English is the display label. New categories appear in all dropdowns immediately.</p>
            </div>
          </div>
          {/* Add New Category — bilingual with auto-translate */}
          <div className="bg-blue-50 rounded-lg p-3 mb-4 border border-blue-200">
            <div className="text-xs font-bold text-blue-700 mb-2">+ Add New Category</div>
            <div className="flex gap-2 items-end flex-wrap">
              <div>
                <label className="text-[9px] text-slate-500">Arabic Name / الاسم بالعربية</label>
                <input value={f.newCatAr || ''} onChange={e => setF({...f, newCatAr: e.target.value})}
                  placeholder="مثال: مصروفات جديدة" className="px-2 py-1.5 border rounded text-xs w-44" style={{direction:'rtl'}} />
              </div>
              <button
                type="button"
                title="Auto-translate between Arabic and English"
                disabled={f.catTranslating || (!((f.newCatAr||'').trim()) && !((f.newCatEn||'').trim()))}
                onClick={async () => {
                  const ar = (f.newCatAr || '').trim();
                  const en = (f.newCatEn || '').trim();
                  if (!ar && !en) { alert('Enter Arabic or English first'); return; }
                  // Determine direction. If both are filled, ask before overwriting.
                  var direction;
                  var source;
                  var willOverwrite = false;
                  if (ar && !en) { direction = 'ar_to_en'; source = ar; }
                  else if (en && !ar) { direction = 'en_to_ar'; source = en; }
                  else {
                    // Both filled — prompt user which to overwrite
                    willOverwrite = true;
                    var choice = confirm('Both fields have values.\n\nOK = translate Arabic → English (overwrites "' + en + '")\nCancel = translate English → Arabic (overwrites "' + ar + '")');
                    if (choice) { direction = 'ar_to_en'; source = ar; }
                    else         { direction = 'en_to_ar'; source = en; }
                  }
                  setF(prev => ({...prev, catTranslating: true}));
                  try {
                    const resp = await hubFetch('/api/translate', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'batch_translate', direction: direction, texts: [{ text: source }] })
                    });
                    const data = await resp.json();
                    const translated = data && data.translations ? data.translations[source] : null;
                    if (translated) {
                      if (direction === 'ar_to_en') setF(prev => ({...prev, newCatEn: translated, catTranslating: false}));
                      else setF(prev => ({...prev, newCatAr: translated, catTranslating: false}));
                    } else {
                      setF(prev => ({...prev, catTranslating: false}));
                      alert('Translation failed — enter manually');
                    }
                  } catch (err) {
                    setF(prev => ({...prev, catTranslating: false}));
                    alert('Translation error: ' + (err.message || err));
                  }
                }}
                className="px-2 py-1.5 bg-white border border-blue-300 rounded text-xs font-bold text-blue-600 hover:bg-blue-100 disabled:opacity-40">
                {f.catTranslating ? '…' : '🌐'}
              </button>
              <div>
                <label className="text-[9px] text-slate-500">English Name</label>
                <input value={f.newCatEn || ''} onChange={e => setF({...f, newCatEn: e.target.value})}
                  placeholder="e.g. New Expenses" className="px-2 py-1.5 border rounded text-xs w-44" />
              </div>
              <div>
                <label className="text-[9px] text-slate-500">Type</label>
                <select value={f.newCatType || 'expense'} onChange={e => setF({...f, newCatType: e.target.value})}
                  className="px-2 py-1.5 border rounded text-xs">
                  <option value="expense">Expense / منصرفات</option>
                  <option value="income">Income / إيرادات</option>
                </select>
              </div>
              <button onClick={async () => {
                const ar = (f.newCatAr || '').trim();
                const en = (f.newCatEn || '').trim();
                if (!ar && !en) { alert('Enter a category name (Arabic or English)'); return; }
                try {
                  // Prefer categories table; fall back to expense_rules if table missing.
                  const row = {
                    name_ar: ar || null,
                    name_en: en || null,
                    type: f.newCatType || 'expense',
                    active: true,
                    sort_order: 100,
                  };
                  const ins = await supabase.from('categories').insert(row).select().single();
                  if (ins.error) {
                    // Likely unique_violation on name_ar — treat as "already exists" friendly msg
                    if (String(ins.error.message || '').toLowerCase().indexOf('duplicate') >= 0 || ins.error.code === '23505') {
                      alert('Category "' + (ar || en) + '" already exists.');
                    } else if (String(ins.error.message || '').toLowerCase().indexOf('does not exist') >= 0 || ins.error.code === '42P01') {
                      alert('The categories table is not yet created. Please run supabase/categories.sql in Supabase first.');
                    } else {
                      alert('Error: ' + ins.error.message);
                    }
                    return;
                  }
                  setF({...f, newCatAr: '', newCatEn: ''});
                  if (typeof onCategoriesReload === 'function') await onCategoriesReload();
                  if (toast && toast.success) toast.success('Category added: ' + (ar || en));
                  else alert('Category "' + (ar || en) + '" added!');
                } catch(err) { alert('Error: ' + (err.message || err)); }
              }} className="px-3 py-1.5 bg-blue-500 text-white rounded text-xs font-bold">+ Add</button>
            </div>
            <div className="text-[9px] text-slate-500 mt-2">💡 Fill one side and tap 🌐 to auto-translate. Internal storage key is always the Arabic name for stability across language switches.</div>
          </div>
          {/* Add New Subcategory (unchanged storage — still uses expense_rules subcat convention) */}
          <div className="bg-orange-50 rounded-lg p-3 mb-4 border border-orange-200">
            <div className="text-xs font-bold text-orange-700 mb-2">+ Add New Subcategory</div>
            <div className="flex gap-2 items-end flex-wrap">
              <div>
                <label className="text-[9px] text-slate-500">Parent Category</label>
                <select value={f.subParent || ''} onChange={e => setF({...f, subParent: e.target.value})}
                  className="px-2 py-1.5 border rounded text-xs w-44">
                  <option value="">Select...</option>
                  {/* Live DB categories first (stable key = name_ar) */}
                  {(Array.isArray(categoriesList) ? categoriesList : []).filter(c => c && c.active !== false).map(c => {
                    var key = c.name_ar || c.name_en;
                    var label = (c.name_en && c.name_ar && c.name_en !== c.name_ar) ? (c.name_en + ' / ' + c.name_ar) : (c.name_ar || c.name_en);
                    return <option key={key} value={key}>{label}</option>;
                  })}
                  {/* Any lingering custom categories from expense_rules that are not in the DB list */}
                  {[...new Set(rules.map(r => r.category).filter(c => c && !c.startsWith('__')))]
                    .filter(c => !(Array.isArray(categoriesList) ? categoriesList : []).some(x => x && (x.name_ar === c || x.name_en === c)))
                    .filter(c => !EXPENSE_CATS[c])
                    .map(c => <option key={c} value={c}>{c}</option>)}
                  {/* EXPENSE_CATS fallback only if DB is empty */}
                  {(!Array.isArray(categoriesList) || categoriesList.length === 0) &&
                    Object.entries(EXPENSE_CATS).map(([ar, en]) => <option key={ar} value={ar}>{en} / {ar}</option>)
                  }
                </select>
              </div>
              <div>
                <label className="text-[9px] text-slate-500">Subcategory Name</label>
                <input value={f.newSubName || ''} onChange={e => setF({...f, newSubName: e.target.value})}
                  placeholder="e.g. Fuel, Office..." className="px-2 py-1.5 border rounded text-xs w-40" />
              </div>
              <button onClick={async () => {
                if (!f.subParent || !f.newSubName?.trim()) { alert('Select parent category and enter subcategory name'); return; }
                try {
                  await dbInsert('expense_rules', {
                    description_match: '__SUBCAT__' + f.newSubName.trim(),
                    category: f.subParent,
                    subcategory: f.newSubName.trim(),
                    rule_type: 'expense',
                  }, user?.id);
                  setF({...f, newSubName: ''});
                  loadPrefs();
                  if (toast && toast.success) toast.success('Subcategory added: ' + f.newSubName.trim());
                  else alert('Subcategory "' + f.newSubName.trim() + '" added under ' + f.subParent);
                } catch(err) { alert('Error: ' + (err.message || err)); }
              }} className="px-3 py-1.5 bg-orange-500 text-white rounded text-xs font-bold">+ Add</button>
            </div>
          </div>
          {/* Current Categories — live from DB */}
          <div>
            <h4 className="text-xs font-bold mb-2">Current Categories</h4>
            {(() => {
              const dbList = Array.isArray(categoriesList) ? categoriesList : [];
              if (dbList.length === 0) {
                return (
                  <div className="bg-amber-50 border border-amber-200 rounded p-3 text-[11px] text-amber-900">
                    No categories in the database yet. Run <code className="bg-white px-1 rounded">supabase/categories.sql</code> in Supabase to seed the bilingual categories table, then reload this page.
                    <div className="mt-2 text-slate-500 text-[10px]">Legacy EXPENSE_CATS fallback is still active in dropdowns until the migration is run.</div>
                  </div>
                );
              }
              // Map subcats from expense_rules onto each category (by ar or en match)
              const subMap = {};
              rules.forEach(r => {
                if (r.category && r.subcategory) {
                  if (!subMap[r.category]) subMap[r.category] = new Set();
                  subMap[r.category].add(r.subcategory);
                }
              });
              expDescs.forEach(d => {
                if (d.category && d.subcategory) {
                  if (!subMap[d.category]) subMap[d.category] = new Set();
                  subMap[d.category].add(d.subcategory);
                }
              });
              const getSubs = (c) => {
                const s = new Set();
                if (c.name_ar && subMap[c.name_ar]) subMap[c.name_ar].forEach(x => s.add(x));
                if (c.name_en && subMap[c.name_en]) subMap[c.name_en].forEach(x => s.add(x));
                return [...s].sort();
              };
              return dbList.slice().sort((a,b) => (a.sort_order||100) - (b.sort_order||100) || String(a.name_ar||a.name_en||'').localeCompare(String(b.name_ar||b.name_en||''))).map(c => {
                const subs = getSubs(c);
                const canEdit = !!(c.id);
                return (
                  <div key={c.id || (c.name_ar || c.name_en)} className="border-b border-slate-100 py-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold">{c.name_en || c.name_ar}</span>
                        {c.name_en && c.name_ar && c.name_en !== c.name_ar && (
                          <span className="text-xs text-slate-500" style={{direction:'rtl'}}>/ {c.name_ar}</span>
                        )}
                        <span className={'text-[9px] px-1.5 py-0.5 rounded-full ' + (c.type === 'income' ? 'bg-emerald-100 text-emerald-600' : 'bg-red-100 text-red-900 border border-red-300')}>
                          {c.type || 'expense'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-slate-500">{subs.length} subcategories</span>
                        {canEdit && (
                          <button onClick={async () => {
                            if (!confirm('Deactivate "' + (c.name_en || c.name_ar) + '"? It will be hidden from dropdowns but existing rows keep their tag.')) return;
                            try {
                              const up = await supabase.from('categories').update({ active: false }).eq('id', c.id);
                              if (up.error) { alert('Error: ' + up.error.message); return; }
                              if (typeof onCategoriesReload === 'function') await onCategoriesReload();
                            } catch(err) { alert('Error: ' + (err.message || err)); }
                          }} className="text-[10px] text-red-500 hover:underline">Deactivate</button>
                        )}
                      </div>
                    </div>
                    {subs.length > 0 && (
                      <div className="flex gap-1 mt-1 flex-wrap pl-4">
                        {subs.map(sub => (
                          <span key={sub} className="text-[9px] px-2 py-0.5 bg-orange-50 text-orange-600 rounded border border-orange-200">{sub}</span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              });
            })()}
          </div>
        </div>
      )}

      {/* ===== CATEGORY RULES ===== */}
      {section === 'rules' && (
        <div>
          {['expense', 'income'].map(ruleType => {
            const typeRules = rules.filter(r => ruleType === 'expense' ? (!r.rule_type || r.rule_type === 'expense') : r.rule_type === 'income');
            const isIncome = ruleType === 'income';
            return (
              <div key={ruleType} className="bg-white rounded-xl p-4 mb-3">
                <h3 className="text-sm font-bold mb-2">{isIncome ? '💰 Income Rules / قواعد الإيرادات' : '📤 Expense Rules / قواعد المصروفات'} ({typeRules.length})</h3>
                <p className="text-xs text-slate-500 mb-3">{isIncome ? 'Auto-categorize cash-in transactions' : 'Auto-categorize cash-out transactions'}. Rules apply on import and manual entry. Created automatically when you categorize transactions.</p>
                {typeRules.length > 0 ? (
                  <div className="overflow-auto max-h-[400px]">
                    <table className="w-full border-collapse text-xs">
                      <thead><tr className={isIncome ? 'bg-emerald-50' : 'bg-slate-50'}>
                        <th className="px-3 py-2 text-left">Description Match / الوصف</th>
                        <th className="px-3 py-2 text-left">Category / التصنيف</th>
                        <th className="px-3 py-2 text-left">Subcategory / فرعي</th>
                        <th className="px-3 py-2"></th>
                      </tr></thead>
                      <tbody>
                        {typeRules.map(r => (
                          <tr key={r.id} className="border-b border-slate-50">
                            <td className="px-3 py-2 font-semibold" style={{direction:'rtl', maxWidth:'200px', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>{r.description_match}</td>
                            <td className="px-3 py-2">
                              <select defaultValue={r.category || ''} onChange={async (e) => {
                                try {
                                  await dbUpdate('expense_rules', r.id, { category: e.target.value }, user?.id);
                                  loadPrefs();
                                } catch(err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
                              }} className={'text-xs border rounded px-1 py-0.5 w-full ' + (isIncome ? 'bg-emerald-50' : 'bg-amber-50')}>
                                <option value="">None</option>
                                {Object.entries(EXPENSE_CATS).map(([ar, en]) => <option key={ar} value={ar}>{en}</option>)}
                              </select>
                            </td>
                            <td className="px-3 py-2">
                              <input defaultValue={r.subcategory || ''} onBlur={async (e) => {
                                if (e.target.value !== (r.subcategory || '')) {
                                  try {
                                    await dbUpdate('expense_rules', r.id, { subcategory: e.target.value }, user?.id);
                                    loadPrefs();
                                  } catch(err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
                                }
                              }} className="text-xs border rounded px-1 py-0.5 bg-orange-50 w-full" />
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex gap-1">
                                <button onClick={async () => {
                                  if (!confirm('Reverse this rule? All matching transactions will be reset to Uncategorized.\n\nعكس هذه القاعدة؟')) return;
                                  try {
                                    const { data: matching } = await supabase.from('treasury').select('id').eq('category', r.category).ilike('description', r.description_match);
                                    for (const t of (matching || [])) {
                                      await dbUpdate('treasury', t.id, { category: '', subcategory: '' }, user?.id);
                                    }
                                    alert('Reversed ' + (matching || []).length + ' transactions');
                                    onReload();
                                  } catch(err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
                                }} className="px-2 py-0.5 rounded border border-amber-400 text-amber-900 text-[10px] font-bold hover:bg-amber-50">Reverse</button>
                                <button onClick={async () => {
                                  if (!confirm('Delete this rule?\nحذف هذه القاعدة؟')) return;
                                  try {
                                    await supabase.from('expense_rules').delete().eq('id', r.id);
                                    loadPrefs();
                                  } catch(err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
                                }} className="px-2 py-0.5 rounded border border-red-300 text-red-600 text-[10px] hover:bg-red-50">Delete</button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="text-center text-slate-400 py-4 text-xs">No {ruleType} rules yet. Rules are created when you categorize {isIncome ? 'income' : 'expense'} transactions.</div>
                )}
              </div>
            );
          })}

          {/* Auto-Categorize Button */}
          <div className="bg-blue-50 rounded-xl p-4 border border-blue-200">
            <h3 className="text-sm font-bold text-blue-800 mb-1">🔄 Retroactive Auto-Categorization</h3>
            <p className="text-[10px] text-blue-600 mb-3">Apply all rules to uncategorized treasury entries. Runs automatically every 24 hours via Vercel Cron, or click below to run now.</p>
            <button onClick={async () => {
              try {
                const res = await hubFetch('/api/categorize', { method: 'POST' });
                const data = await res.json();
                alert('Auto-categorization complete!\n\nApplied: ' + (data.applied || 0) + ' entries\nTotal uncategorized: ' + (data.total_uncategorized || 0) + '\nRules used: ' + (data.total_rules || 0));
                onReload();
              } catch (err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
            }} className="px-4 py-2 bg-blue-500 text-white rounded-lg text-xs font-bold hover:bg-blue-600 transition">
              ▶ Run Now / تشغيل الآن
            </button>
          </div>
        </div>
      )}

      {/* ===== EXPENSE DESCRIPTIONS ===== */}
      {section === 'expenses' && (
        <div>
          <div className="bg-white rounded-xl p-4 mb-3">
            <div className="flex justify-between items-center flex-wrap gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold">📋 Expense Descriptions ({expDescs.length} unique)</h3>
                <p className="text-[10px] text-slate-500">Every unique expense description. Update category/subcategory here — changes apply to ALL matching treasury entries and create rules for future entries.</p>
              </div>
              <div className="flex gap-2 items-center">
                <input value={expSearch} onChange={e => setExpSearch(e.target.value)} placeholder="Search..."
                  className="px-3 py-1.5 rounded-lg border text-xs w-32" />
                <select value={expCatFilter} onChange={e => setExpCatFilter(e.target.value)} className="px-2 py-1.5 rounded border text-xs">
                  <option value="all">All Categories</option>
                  <option value="uncategorized">⚠️ Uncategorized</option>
                  {Object.entries(EXPENSE_CATS).map(([ar, en]) => <option key={ar} value={ar}>{en}</option>)}
                </select>
                {!mergeMode ? (
                  <button onClick={() => { setMergeMode(true); setMergeTargets([]); }}
                    className="px-3 py-1.5 bg-purple-500 text-white rounded-lg text-xs font-bold">🔀 Merge</button>
                ) : (
                  <div className="flex gap-1">
                    <span className="text-xs text-purple-600 font-bold self-center">Select items to merge ({mergeTargets.length})</span>
                    <button onClick={() => { setMergeMode(null); setMergeTargets([]); }}
                      className="px-2 py-1 border border-slate-200 rounded text-xs">Cancel</button>
                  </div>
                )}
              </div>
            </div>

            {/* Merge bar */}
            {mergeMode && mergeTargets.length >= 2 && (
              <div className="bg-purple-50 rounded-lg p-3 mb-3 border border-purple-200">
                <div className="text-xs font-bold text-purple-800 mb-2">Merge {mergeTargets.length} descriptions into one:</div>
                <div className="text-[10px] text-purple-600 mb-2 space-y-0.5">
                  {mergeTargets.map((d, i) => <div key={i}>• {d} <button onClick={() => setMergeTargets(mergeTargets.filter(t => t !== d))} className="text-red-500 ml-1">✕</button></div>)}
                </div>
                <div className="flex gap-2 items-center">
                  <input id="merge-name" defaultValue={mergeTargets[0]} placeholder="Final description name..."
                    className="flex-1 px-3 py-2 rounded border text-sm" style={{ direction: 'rtl' }} />
                  <button onClick={async () => {
                    const newName = document.getElementById('merge-name')?.value?.trim();
                    if (!newName) return;
                    if (!confirm('Merge ' + mergeTargets.length + ' descriptions into:\n\n"' + newName + '"\n\nThis will rename ALL treasury entries matching these descriptions. Continue?')) return;
                    try {
                      for (const desc of mergeTargets) {
                        if (desc === newName) continue;
                        // Batch update — single query per description
                        const mergedT = await supabase.from('treasury').update({ description: newName }).eq('description', desc).select('id');
                        const goneR = await supabase.from('expense_rules').delete().eq('description_match', desc).select('id, description_match, category, subcategory, rule_type');
                        if (mergedT && !mergedT.error && (mergedT.data || []).length) { await auditWrite('treasury', mergedT.data.map(function (r) { return r.id; }), 'update', user?.id, { description: desc }, { description: newName, via: 'merge descriptions' }); }
                        if (goneR && !goneR.error && (goneR.data || []).length) { await auditWrite('expense_rules', goneR.data.map(function (r) { return r.id; }), 'delete', user?.id, goneR.data[0], { via: 'merge descriptions into ' + newName }); }
                      }
                      alert('Merged ' + mergeTargets.length + ' descriptions into "' + newName + '"');
                      setMergeMode(null); setMergeTargets([]); setTimeout(() => { loadPrefs(); onReload(); }, 800);
                    } catch (err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
                  }} className="px-4 py-2 bg-purple-600 text-white rounded-lg text-xs font-bold">
                    ✅ Merge All
                  </button>
                </div>
              </div>
            )}

            {/* Description list */}
            <div className="overflow-auto max-h-[600px]">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10"><tr className="bg-slate-50">
                  {mergeMode && <th className="px-2 py-2 w-8"></th>}
                  <th className="px-3 py-2 text-left">Description / الوصف</th>
                  <th className="px-3 py-2 text-center w-16">Count</th>
                  <th className="px-3 py-2 text-right w-24">Total</th>
                  <th className="px-3 py-2 text-left w-36">Category</th>
                  <th className="px-3 py-2 text-left w-36">Subcategory</th>
                </tr></thead>
                <tbody>
                  {expDescs
                    .filter(d => {
                      if (expSearch && !(d.description || '').includes(expSearch) && !(d.description || '').toLowerCase().includes(expSearch.toLowerCase())) return false;
                      if (expCatFilter === 'uncategorized' && d.category) return false;
                      if (expCatFilter !== 'all' && expCatFilter !== 'uncategorized' && d.category !== expCatFilter) return false;
                      return true;
                    })
                    .map(d => (
                      <tr key={d.description} className={'border-b border-slate-50 hover:bg-slate-50 ' + (mergeTargets.includes(d.description) ? 'bg-purple-50' : '')}>
                        {mergeMode && (
                          <td className="px-2 py-2 text-center">
                            <input type="checkbox" checked={mergeTargets.includes(d.description)}
                              onChange={() => {
                                if (mergeTargets.includes(d.description)) setMergeTargets(mergeTargets.filter(t => t !== d.description));
                                else setMergeTargets([...mergeTargets, d.description]);
                              }} className="w-4 h-4" />
                          </td>
                        )}
                        <td className="px-3 py-2 font-semibold" style={{ direction: 'rtl', maxWidth: 250, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {d.description}
                        </td>
                        <td className="px-3 py-2 text-center text-slate-500">{d.count}</td>
                        <td className="px-3 py-2 text-right font-bold text-purple-600">{Number(d.total).toLocaleString()}</td>
                        <td className="px-3 py-2">
                          <select defaultValue={d.category || ''} key={d.description + '-cat-' + d.category}
                            onChange={async (e) => {
                              const newCat = e.target.value;
                              try {
                                // Single batch update
                                const catT = await supabase.from('treasury').update({ category: newCat }).eq('description', d.description).select('id');
                                if (catT && !catT.error && (catT.data || []).length) { await auditWrite('treasury', catT.data.map(function (r) { return r.id; }), 'update', user?.id, { category: d.category || null, description: d.description }, { category: newCat }); }
                                const existing = rules.find(r => r.description_match === d.description);
                                if (existing) await dbUpdate('expense_rules', existing.id, { category: newCat }, user?.id);
                                else await dbInsert('expense_rules', { description_match: d.description, category: newCat, subcategory: d.subcategory || '', rule_type: 'expense' }, user?.id);
                                setTimeout(() => { loadPrefs(); onReload(); }, 800);
                              } catch (err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
                            }}
                            className="w-full text-[10px] border rounded px-1 py-1 bg-amber-50">
                            <option value="">Uncategorized</option>
                            {Object.entries(EXPENSE_CATS).map(([ar, en]) => <option key={ar} value={ar}>{en}</option>)}
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          <input defaultValue={d.subcategory || ''} key={d.description + '-sub-' + d.subcategory} placeholder="Subcategory..."
                            onBlur={async (e) => {
                              const newSub = e.target.value.trim();
                              if (newSub === (d.subcategory || '')) return;
                              try {
                                // Single batch update
                                const subT = await supabase.from('treasury').update({ subcategory: newSub }).eq('description', d.description).select('id');
                                if (subT && !subT.error && (subT.data || []).length) { await auditWrite('treasury', subT.data.map(function (r) { return r.id; }), 'update', user?.id, { subcategory: d.subcategory || null, description: d.description }, { subcategory: newSub }); }
                                const existing = rules.find(r => r.description_match === d.description);
                                if (existing) await dbUpdate('expense_rules', existing.id, { subcategory: newSub }, user?.id);
                                else await dbInsert('expense_rules', { description_match: d.description, category: d.category || '', subcategory: newSub, rule_type: 'expense' }, user?.id);
                                setTimeout(() => { loadPrefs(); onReload(); }, 800);
                              } catch (err) { toast ? toast.error(err.message) : toast ? toast.error(err.message) : alert(err.message); }
                            }}
                            className="w-full text-[10px] border rounded px-1 py-1 bg-orange-50" />
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 text-[10px] text-slate-500">
              Showing {expDescs.filter(d => {
                if (expSearch && !(d.description || '').includes(expSearch) && !(d.description || '').toLowerCase().includes(expSearch.toLowerCase())) return false;
                if (expCatFilter === 'uncategorized' && d.category) return false;
                if (expCatFilter !== 'all' && expCatFilter !== 'uncategorized' && d.category !== expCatFilter) return false;
                return true;
              }).length} of {expDescs.length} descriptions
            </div>
          </div>
        </div>
      )}

      {/* ===== TRANSLATION ===== */}
      {section === 'translation' && (
        <TranslationPanel user={user} users={users} isAdmin={isAdmin} />
      )}
    </div>
  );
}
