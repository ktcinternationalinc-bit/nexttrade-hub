'use client';
// v55.83-ABM — Max, 3 Dec: "if I want to delete duplicate bank [links] it should tell me which links do not have any matching -- and
//  if they do to remove all the links except for the ones that have transactions that are matching" + "Yes, move them".
// For every bank that has more than one link to the same accounts this box says, per link, what it holds — and offers ONE button
// on each duplicate: remove it (nothing kept only there), or move its kept lines to the link the Hub keeps and then remove it.
// Nothing is ever deleted: a removed link is archived with its history, and a moved line keeps every match and category.
import { useState, useEffect, useCallback } from 'react';
import { fmtET } from '../lib/et-time';
import { bankSessionHeaders } from '../lib/bank-visibility-client';

function n(x, one, many) { return x + ' ' + (x === 1 ? one : many); }

export default function BankLinkCleanup({ canManage, companyId, onDone, reloadKey }) {
  const [pic, setPic] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);       // { ok, text }
  const [showRemoved, setShowRemoved] = useState({});

  const call = useCallback(async function (payload) {
    const { supabase } = await import('../lib/supabase');
    const headers = await bankSessionHeaders(supabase, true);
    const r = await fetch('/api/accounting/bank-link-cleanup', { method: 'POST', headers: headers, body: JSON.stringify({ ...payload, wave_business_id: companyId }) });
    return r.json().catch(function () { return { ok: false, error: 'HTTP ' + r.status }; });
  }, [companyId]);
  const load = useCallback(async function () {
    if (!canManage || !companyId) { return; }
    try { var j = await call({ action: 'picture' }); if (j && j.ok) { setPic(j); } else { setPic({ groups: [], error: (j && j.error) || 'Could not read the bank links.' }); } }
    catch (e) { setPic({ groups: [], error: (e && e.message) || 'Could not read the bank links.' }); }
  }, [canManage, companyId, call]);
  useEffect(function () { load(); }, [load, reloadKey]);

  const made = function (l) { return l.created_at ? fmtET(l.created_at, 'date') : 'date unknown'; };
  const holds = function (l) {
    if (l.lines === 0) { return 'no lines'; }
    var parts = [n(l.lines, 'line', 'lines')];
    if (l.copies > 0) { parts.push(l.copies + ' of them are copies of lines kept on another link'); }
    return parts.join(' · ');
  };
  const keptWords = function (l) {
    if (l.kept === 0) { return 'Nothing is kept only on this link.'; }
    var w = [];
    if (l.matched > 0) { w.push(l.matched + ' matched to invoices, bills, wires or transfers'); }
    if (l.categorised > 0) { w.push(l.categorised + ' with a category'); }
    if (l.plain > 0) { w.push(l.plain + ' with no work on them yet'); }
    return n(l.kept, 'line is', 'lines are') + ' kept on this link: ' + w.join(', ') + '.';
  };

  const clean = async function (g, l) {
    setMsg(null); setBusy(l.id);
    try {
      var first = await call({ action: 'clean', connection_id: l.id });
      if (first && first.needs_confirmation) {
        var k = first.link || l;
        var text = 'Remove the duplicate ' + (l.institution_name || 'bank') + ' link connected ' + made(l) + '?\n\n'
          + (k.movable > 0 ? '• ' + n(k.movable, 'line', 'lines') + ' kept on it will be MOVED to the link the Hub keeps (' + k.matched + ' matched, ' + k.categorised + ' with a category). Every match and category stays exactly as it is.\n' : '• Nothing is kept only on this link.\n')
          + (k.stuck > 0 ? '• ' + n(k.stuck, 'line belongs', 'lines belong') + ' to an account the kept link does not have. They stay in the books under the removed link.\n' : '')
          + (k.copies > 0 ? '• Its ' + n(k.copies, 'copy', 'copies') + ' of lines kept elsewhere stay with the removed link.\n' : '')
          + '• The link is removed from the Bank screen and no longer syncs. Nothing is deleted.';
        if (!window.confirm(text)) { setBusy(''); return; }
        var second = await call({ action: 'clean', connection_id: l.id, confirmation: first.confirmation });
        if (second && second.ok) {
          setMsg({ ok: true, text: '✅ Duplicate link removed.' + (second.moved > 0 ? ' ' + n(second.moved, 'line', 'lines') + ' moved to the kept link — every match and category is unchanged.' : '') + (second.moved !== second.asked ? ' ' + (second.asked - second.moved) + ' could not be moved and stay in the books under the removed link.' : '') + (second.stayed > 0 ? ' ' + n(second.stayed, 'line stays', 'lines stay') + ' under the removed link (the kept link does not have that account).' : '') });
        } else { setMsg({ ok: false, text: '⛔ ' + ((second && second.error) || 'Nothing was changed.') + (second && second.needs_confirmation ? ' The link changed while you were deciding — look again.' : '') }); }
      } else if (first && first.ok) { setMsg({ ok: true, text: '✅ Duplicate link removed.' }); }
      else { setMsg({ ok: false, text: '⛔ ' + ((first && first.error) || 'Nothing was changed.') }); }
      await load();
      if (onDone) { await onDone(); }
    } catch (e) { setMsg({ ok: false, text: '⛔ ' + ((e && e.message) || 'Nothing was changed.') }); }
    setBusy('');
  };

  if (!canManage || !pic) { return null; }
  var groups = (pic.groups || []);
  var liveGroups = groups.filter(function (g) { return g.live_duplicates > 0; });
  var previousGroups = groups.filter(function (g) { return g.live_duplicates === 0; });
  if (!groups.length && !pic.error && !msg) { return null; }

  var linkRow = function (g, l) {
    var tone = l.keeper ? { bg: '#ecfdf5', bd: '#6ee7b7', tag: '✅ KEEP', tc: '#065f46' } : l.live ? { bg: '#fffbeb', bd: '#fcd34d', tag: '⚠ DUPLICATE', tc: '#92400e' } : { bg: '#f8fafc', bd: '#e2e8f0', tag: 'REMOVED', tc: '#64748b' };
    return (
      <div key={l.id} className="rounded-lg px-3 py-2 mb-1" style={{ background: tone.bg, border: '1px solid ' + tone.bd }}>
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="font-extrabold" style={{ color: tone.tc }}>{tone.tag}</span>
          <span className="font-bold">{'Connected ' + made(l)}</span>
          {l.masks && l.masks.length > 0 && <span className="text-slate-500">{'accounts ··' + l.masks.join(' ··')}</span>}
          <span className="text-slate-600">{holds(l)}</span>
        </div>
        <div className="text-xs mt-0.5" style={{ color: '#0f172a' }}>
          {l.keeper ? 'This link holds the most lines, so the Hub keeps it. ' + keptWords(l)
            : !l.live ? 'Already removed — its history is kept. ' + keptWords(l)
            : keptWords(l)}
        </div>
        {l.live && !l.keeper && g.keeper_id && (
          <div className="flex items-center gap-2 flex-wrap mt-1">
            <button onClick={function () { clean(g, l); }} disabled={!!busy || pic.limited === true}
              className={'px-3 py-1.5 rounded text-xs font-bold text-white disabled:opacity-50 ' + (l.kept === 0 ? 'bg-rose-700 hover:bg-rose-800' : 'bg-blue-700 hover:bg-blue-800')}>
              {busy === l.id ? 'Working…' : l.kept === 0 ? '🗑 Remove this duplicate link' : '➡ Move ' + n(l.movable, 'line', 'lines') + ' to the kept link, then remove this one'}
            </button>
            <span className="text-[11px] text-slate-600">{l.kept === 0 ? 'Safe: nothing is kept only here.' : 'The lines keep every match and category. Nothing is deleted.'}{l.stuck > 0 ? ' ' + n(l.stuck, 'line stays', 'lines stay') + ' under the removed link (the kept link does not have that account).' : ''}</span>
          </div>
        )}
      </div>
    );
  };
  var groupBox = function (g) {
    var live = g.links.filter(function (l) { return l.live; });
    var removed = g.links.filter(function (l) { return !l.live; });
    var open = showRemoved[g.key] === true;
    var removedMatched = removed.reduce(function (s, l) { return s + l.matched; }, 0);
    return (
      <div key={g.key} className="mb-2">
        <div className="text-xs font-bold text-slate-800 mb-1">{g.institution_name + ' · ' + n(live.length, 'live link', 'live links')}</div>
        {live.map(function (l) { return linkRow(g, l); })}
        {removed.length > 0 && (
          <div>
            <button onClick={function () { var m = Object.assign({}, showRemoved); m[g.key] = !open; setShowRemoved(m); }} className="text-[11px] font-bold text-slate-500 hover:text-slate-700">
              {(open ? '▾ ' : '▸ ') + n(removed.length, 'link', 'links') + ' already removed — ' + (removedMatched > 0 ? removedMatched + ' matched lines kept in the books' : 'no matched lines on them')}
            </button>
            {open && <div className="mt-1">{removed.map(function (l) { return linkRow(g, l); })}</div>}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="bg-white border border-slate-300 rounded-lg px-3 py-2">
      <div className="flex items-center justify-between gap-2 flex-wrap mb-1">
        <div className="text-sm font-extrabold text-slate-900">🧹 Duplicate bank links</div>
        <button onClick={load} disabled={!!busy} className="text-[11px] font-bold text-blue-700 hover:underline disabled:opacity-50">↻ Look again</button>
      </div>
      {pic.error && <div className="text-xs font-bold text-rose-700 mb-1">{'⛔ ' + pic.error}</div>}
      {pic.limited === true && <div className="text-xs font-bold text-amber-800 mb-1">⚠ The Hub could not read everything that points at these bank lines, so the buttons are off. Press “Look again”.</div>}
      {msg && <div className={'text-xs font-bold mb-1 ' + (msg.ok ? 'text-emerald-700' : 'text-rose-700')}>{msg.text}</div>}
      {liveGroups.length > 0 && <div className="text-[11px] text-slate-600 mb-1">Two live links to the same accounts bring every line in twice. The Hub keeps the link that holds the most lines. A duplicate link is removed only after the lines kept on it are moved to the kept link.</div>}
      {liveGroups.map(groupBox)}
      {previousGroups.length > 0 && <details className="text-xs text-slate-600">
        <summary className="cursor-pointer font-semibold">Past duplicate links</summary>
        <div className="mt-2">{previousGroups.map(groupBox)}</div>
      </details>}
    </div>
  );
}
