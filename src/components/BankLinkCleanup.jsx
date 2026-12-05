'use client';
// v55.83-ABM — Max, 3 Dec: "if I want to delete duplicate bank [links] it should tell me which links do not have any matching -- and
//  if they do to remove all the links except for the ones that have transactions that are matching" + "Yes, move them".
// For every bank that has more than one link to the same accounts this box says, per link, what it holds — and offers ONE button
// on each duplicate: remove it (nothing kept only there), or move its kept lines to the link the Hub keeps and then remove it.
// Nothing is ever deleted: a removed link is archived with its history, and a moved line keeps every match and category.
import { useState, useEffect, useCallback } from 'react';
import { fmtET } from '../lib/et-time';
import { bankSessionHeaders } from '../lib/bank-visibility-client';
import { cleanupGroupSummary } from '../lib/bank-one-link';

function n(x, one, many) { return x + ' ' + (x === 1 ? one : many); }

// 5 Dec (Max: bank clean) — `embedded`: drawn inside the Bank screen's Housekeeping drill-down (no frame or title of its own); `onCount`
// gives the Bank screen the real numbers (banks with more than one link, how many still need a person). Display only.
export default function BankLinkCleanup({ canManage, companyId, onDone, reloadKey, embedded, onCount }) {
  const [pic, setPic] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);       // { ok, text }
  const [showRemoved, setShowRemoved] = useState({});
  const [openBank, setOpenBank] = useState({}); // 5 Dec — one line per bank, collapsed until opened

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
  useEffect(function () {
    if (!onCount) { return; }
    if (!canManage || !pic) { onCount(null); return; }
    var gs = pic.groups || [];
    onCount({ banks: gs.length, needs: gs.filter(function (g) { return g.live_duplicates > 0 || g.pending_moves > 0; }).length, error: pic.error || null });
  }, [pic, canManage]); // eslint-disable-line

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
        var finishing = !k.live;
        var text = (finishing ? 'Finish moving the lines of the removed ' : 'Remove the duplicate ') + (l.institution_name || 'bank') + ' link connected ' + made(l) + '?\n\n'
          + (k.movable > 0 ? '• ' + n(k.movable, 'line', 'lines') + ' kept on it will be MOVED to the link the Hub keeps (' + (k.movable_matched || 0) + ' matched, ' + (k.movable_categorised || 0) + ' with a category). Every match and category stays exactly as it is.\n' : '• Nothing is kept only on this link.\n')
          + (k.twins > 0 ? '• ' + n(k.twins, 'line is', 'lines are') + ' already on the kept link (same account, day and amount) — ' + (k.twins === 1 ? 'it stays' : 'they stay') + ' where ' + (k.twins === 1 ? 'it is' : 'they are') + ' so the money is not counted twice' + (k.twins_matched > 0 ? ' (' + k.twins_matched + ' of them matched — check them on the Bank screen, tag OLD LINK)' : '') + '.\n' : '')
          + (k.copies > 0 ? '• Its ' + n(k.copies, 'copy', 'copies') + ' of lines kept elsewhere stay with the removed link.\n' : '')
          + (g.keeper_syncing ? '' : '• Note: the link the Hub keeps is NOT updating at the moment (last pull ' + (g.keeper_last_synced ? fmtET(g.keeper_last_synced, 'date') : 'never') + '). Reconnect it after this.\n')
          + (finishing ? '• The link is already removed. Nothing is deleted.' : '• The link is removed from the Bank screen and no longer syncs. Nothing is deleted.');
        if (!window.confirm(text)) { setBusy(''); return; }
        var second = await call({ action: 'clean', connection_id: l.id, confirmation: first.confirmation });
        if (second && second.ok) {
          setMsg({ ok: true, text: '✅ ' + (second.finishing ? 'Lines moved.' : 'Duplicate link removed.') + (second.moved > 0 ? ' ' + n(second.moved, 'line', 'lines') + ' moved to the kept link — every match and category is unchanged.' : '') + (second.twins > 0 ? ' ' + n(second.twins, 'line was', 'lines were') + ' already on the kept link and stayed where ' + (second.twins === 1 ? 'it was' : 'they were') + '.' : '') });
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
  // a bank whose removed link still holds lines to move is work to do, so it is shown open with the live duplicates (never folded away)
  var liveGroups = groups.filter(function (g) { return g.live_duplicates > 0 || g.pending_moves > 0; });
  var previousGroups = groups.filter(function (g) { return g.live_duplicates === 0 && !(g.pending_moves > 0); });
  if (!groups.length && !pic.error && !msg) { return null; }

  var linkRow = function (g, l) {
    // 5 Dec — the black look (square edges, solid status words) like the rest of the Bank screen
    var tone = l.keeper ? { bg: '#0c2f22', bd: '#3ddc97', tag: '✅ KEEP', tc: '#3ddc97' } : l.live ? { bg: '#3a2806', bd: '#ffb020', tag: '⚠ DUPLICATE', tc: '#ffb020' } : { bg: '#14181d', bd: '#303a46', tag: 'REMOVED', tc: '#8b97a6' };
    return (
      <div key={l.id} className="px-3 py-2 mb-1" style={{ background: tone.bg, border: '1px solid ' + tone.bd, borderRadius: 2, color: '#ffffff' }}>
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="font-extrabold" style={{ color: tone.tc }}>{tone.tag}</span>
          <span className="font-bold">{'Connected ' + made(l)}</span>
          {l.masks && l.masks.length > 0 && <span style={{ color: '#8b97a6' }}>{'accounts ··' + l.masks.join(' ··')}</span>}
          <span style={{ color: '#c9d2dc' }}>{holds(l)}</span>
        </div>
        <div className="text-xs mt-0.5" style={{ color: '#ffffff' }}>
          {l.keeper ? (g.keeper_syncing ? 'This link is the one that is updating (the bank sends it the newest lines), so the Hub keeps it. ' : 'No link of this bank is updating right now; this one has the newest lines (or the most lines), so the Hub keeps it. ') + keptWords(l)
            : !l.live ? 'Already removed — its history is kept. ' + keptWords(l)
            : keptWords(l)}
          {l.syncing && !l.keeper ? ' This link is updating.' : ''}
          {l.newest ? ' Newest line: ' + l.newest + '.' : ''}
        </div>
        {l.keeper && !g.keeper_syncing && (
          <div className="text-[11px] font-bold mt-1" style={{ color: '#ffb020' }}>⚠ The kept link is not updating (last pull {g.keeper_last_synced ? fmtET(g.keeper_last_synced, 'date') : 'never'}{g.keeper_last_sync_status && g.keeper_last_sync_status !== 'ok' ? ', ' + g.keeper_last_sync_status : ''}). Sync it or reconnect the bank — new lines will not arrive until then.</div>
        )}
        {l.twins > 0 && (
          <div className="text-[11px] mt-0.5" style={{ color: '#c9d2dc' }}>{n(l.twins, 'line here is', 'lines here are') + ' already on the kept link (same account, day and amount). ' + (l.twins === 1 ? 'It is' : 'They are') + ' never moved, so the money is not counted twice' + (l.twins_matched > 0 ? ' — ' + l.twins_matched + ' of them matched: check them on the Bank screen (tag OLD LINK).' : '.')}</div>
        )}
        {l.verdict === 'shared' && <div className="text-[11px] font-bold mt-1" style={{ color: '#ffb020' }}>This link also holds another company’s accounts, so it is not removed from here (that would stop the other company’s feed too).</div>}
        {l.verdict === 'blocked_stuck' && <div className="text-[11px] font-bold mt-1" style={{ color: '#ffb020' }}>{n(l.stuck, 'line', 'lines') + (l.stuck_matched > 0 ? ' (' + l.stuck_matched + ' matched)' : '') + ' on this link belong to an account the kept link does not have, so this link stays — removing it would leave them with nowhere to go.'}</div>}
        {l.verdict === 'removed_no_keeper' && <div className="text-[11px] font-bold mt-1" style={{ color: '#ffb020' }}>{n(l.kept, 'line is', 'lines are') + ' still on this removed link and there is no live link of this bank to move ' + (l.kept === 1 ? 'it' : 'them') + ' to. ' + (l.kept === 1 ? 'It is' : 'They are') + ' shown on the Bank screen with the tag OLD LINK and counted in the reports.'}</div>}
        {g.keeper_id && (l.verdict === 'remove' || l.verdict === 'move_then_remove' || l.verdict === 'finish_move') && (
          <div className="flex items-center gap-2 flex-wrap mt-1">
            <button onClick={function () { clean(g, l); }} disabled={!!busy || pic.limited === true || pic.can_clean === false}
              className={'px-3 py-1.5 text-xs font-bold disabled:opacity-50'} style={l.verdict === 'remove' ? { background: '#ff5d5d', color: '#1a0000', border: 0, borderRadius: 2 } : { background: '#f5b800', color: '#1a1203', border: 0, borderRadius: 2 }}>
              {busy === l.id ? 'Working…' : l.verdict === 'remove' ? '🗑 Remove this duplicate link' : l.verdict === 'finish_move' ? '➡ Finish moving: ' + n(l.movable, 'line', 'lines') + ' to the kept link' : '➡ Move ' + n(l.movable, 'line', 'lines') + ' to the kept link, then remove this one'}
            </button>
            <span className="text-[11px]" style={{ color: '#c9d2dc' }}>{l.verdict === 'remove' ? 'Safe: nothing is kept only here.' : l.verdict === 'finish_move' ? 'These lines still sit on this removed link (the Bank screen shows them tagged OLD LINK). They keep every match and category. Nothing is deleted.' : 'The lines keep every match and category. Nothing is deleted.'}</span>
            {pic.can_clean === false && <span className="text-[11px] font-bold" style={{ color: '#ffb020' }}>{pic.can_clean_note || 'You cannot do this one.'}</span>}
          </div>
        )}
      </div>
    );
  };
  var groupBox = function (g) {
    var live = g.links.filter(function (l) { return l.live; });
    var removed = g.links.filter(function (l) { return !l.live; });
    var open = showRemoved[g.key] === true || g.pending_moves > 0; // lines still to move are never folded away
    var removedMatched = removed.reduce(function (s, l) { return s + l.matched; }, 0);
    return (
      <div key={g.key} className="mb-2">
        <div className="text-xs font-bold mb-1" style={{ color: '#ffffff' }}>{g.institution_name + ' · ' + n(live.length, 'live link', 'live links')}</div>
        {live.map(function (l) { return linkRow(g, l); })}
        {removed.length > 0 && (
          <div>
            <button onClick={function () { var m = Object.assign({}, showRemoved); m[g.key] = !open; setShowRemoved(m); }} className="text-[11px] font-bold" style={{ background: 'none', border: 0, color: '#c9d2dc', cursor: 'pointer', padding: 0 }}>
              {(open ? '▾ ' : '▸ ') + n(removed.length, 'link', 'links') + ' already removed — ' + (removedMatched > 0 ? removedMatched + ' matched lines kept in the books' : 'no matched lines on them')}
            </button>
            {open && <div className="mt-1">{removed.map(function (l) { return linkRow(g, l); })}</div>}
          </div>
        )}
      </div>
    );
  };

  // 5 Dec (Max: "This is such a spaghetti mess ... clean and sharp") — ONE line per bank, collapsed: the live link's date, how many older
  // links, how many lines are still to move, and a ▸ to open. Opening it shows the same detail cards and buttons as before.
  var bankLine = function (g) {
    var s = cleanupGroupSummary(g);
    var isOpen = openBank[g.key] === true;
    var tag = s.lines_to_move > 0 ? { t: n(s.lines_to_move, 'line', 'lines') + ' still to move', bg: '#ffb020', c: '#1a1203' }
      : s.live_duplicates > 0 ? { t: n(s.live_duplicates, 'older link', 'older links') + ' still live', bg: '#ffb020', c: '#1a1203' }
      : { t: 'Nothing to do', bg: '#3ddc97', c: '#00170d' };
    return (
      <div key={g.key} style={{ borderTop: '1px solid #303a46' }}>
        <button type="button" onClick={function () { var m = Object.assign({}, openBank); m[g.key] = !isOpen; setOpenBank(m); }} aria-expanded={isOpen}
          style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, color: '#ffffff', padding: '8px 2px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
          <span style={{ fontWeight: 800, width: 12 }}>{isOpen ? '▾' : '▸'}</span>
          <span style={{ fontWeight: 800, fontSize: 13 }}>{g.institution_name}</span>
          <span style={{ color: '#c9d2dc' }}>{s.live_created_at ? 'Live link: connected ' + fmtET(s.live_created_at, 'date') + (s.live_newest ? ' · newest line ' + s.live_newest : '') : 'No live link'}</span>
          <span style={{ color: '#c9d2dc' }}>{n(s.older_links, 'older link', 'older links')}</span>
          <span style={{ background: tag.bg, color: tag.c, borderRadius: 2, padding: '2px 7px', fontWeight: 800, fontSize: 11 }}>{tag.t}</span>
        </button>
        {isOpen && <div style={{ padding: '4px 0 10px 22px' }}>
          <div className="text-[11px] mb-1" style={{ color: '#c9d2dc' }}>Two live links to the same accounts bring every line in twice. The Hub keeps the link the bank sends the newest lines to. A duplicate link is removed only after the lines kept on it are moved to the kept link. Nothing is deleted.</div>
          {groupBox(g)}
        </div>}
      </div>
    );
  };
  var ordered = liveGroups.concat(previousGroups);

  return (
    <div data-testid="bank-link-cleanup" style={embedded ? { color: '#ffffff' } : { background: '#0b0d10', border: '1px solid #303a46', borderRadius: 2, padding: '8px 12px', color: '#ffffff' }}>
      <div className="flex items-center justify-between gap-2 flex-wrap mb-1">
        <div style={{ fontSize: 13, fontWeight: 800 }}>{embedded ? '' : '🧹 Duplicate bank links'}</div>
        <button onClick={load} disabled={!!busy} className="disabled:opacity-50" style={{ background: 'none', border: 0, color: '#f5b800', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}>↻ Look again</button>
      </div>
      {pic.error && <div className="text-xs font-bold mb-1" style={{ color: '#ff5d5d' }}>{'⛔ ' + pic.error}</div>}
      {pic.limited === true && <div className="text-xs font-bold mb-1" style={{ color: '#ffb020' }}>⚠ The Hub could not read everything that points at these bank lines, so the buttons are off. Press “Look again”.</div>}
      {msg && <div className="text-xs font-bold mb-1" style={{ color: msg.ok ? '#3ddc97' : '#ff5d5d' }}>{msg.text}</div>}
      {ordered.map(bankLine)}
    </div>
  );
}
