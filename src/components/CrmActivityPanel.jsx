'use client';
// v55.83-RJ — CRM: who was ADDED and what was UPDATED, by period (Max, Nov 9 11:16):
// "a way for me to see in periods who was added during the last 7 days 30 days.
// 3 months. 6 months. 1 year. and who created it in the crm. Also any updates...
// same time periods with dates of each updates should be in the crm by default"
// Shown OPEN by default at the top of the CRM list. CrmClientHistory = the same
// record for one client, on the client's page.
import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { fmtET } from '../lib/et-time';
import { CRM_PERIODS, CRM_DEFAULT_PERIOD, periodStart, addedIn, describeChange, visibleUpdates, fieldLabel, activityByCustomer } from '../lib/crm-history';
import { hubFetch } from '../lib/hub-fetch';
import { hubPersonId, crmAuthorName } from '../lib/crm-people-ids';
import { filterActiveUsers } from '../lib/active-users';

var INK = '#0f172a'; var SUB = '#334155'; var MUTED = '#64748b';
var SQL_MSG = 'Run sql/v55-83-RJ-crm-added-updated.sql in Supabase to record every update (dates added already show).';

export async function pageRows(mk) {
  var acc = [];
  for (var pg = 0; pg < 20; pg++) {
    var r;
    try { r = await mk().range(pg * 1000, pg * 1000 + 999); }
    catch (error) { return { data: acc, error: error }; }
    if (r.error) { return { data: acc, error: r.error }; }
    acc = acc.concat(r.data || []);
    if (!r.data || r.data.length < 1000) { break; }
  }
  return { data: acc, error: null, capped: acc.length === 20000 };
}

// Scope the note bodies to the customers the viewer can open. Keep each
// PostgREST URL short even when the CRM list contains thousands of UUIDs.
async function readNotes(ids, makeQuery, active) {
  var rows = [];
  var incomplete = false;
  for (var i = 0; i < ids.length && active(); i += 100) {
    const batch = ids.slice(i, i + 100);
    const result = await pageRows(() => makeQuery().in('customer_id', batch).order('id', { ascending: false }));
    rows = rows.concat(result.data);
    if (result.error || result.capped) incomplete = true;
    if (result.error && !result.data.length) break;
  }
  return { rows: rows, incomplete: incomplete };
}

function ActivityList({ entries, byId, users, lang, onOpen, query, setQuery, loading, warning, summary, order }) {
  const term = (query || '').trim().toLowerCase();
  const matches = !summary && term ? entries.filter(entry => {
    const c = byId[entry.cid];
    return [c.name, c.name_en, c.name_ar, entry.note, entry.type].some(value => String(value || '').toLowerCase().includes(term));
  }) : entries;
  return <section aria-label={summary ? 'Customers updated' : 'Latest notes'}>
    <div className="flex flex-wrap items-center gap-2 mb-2">
      {!summary && <input type="search" aria-label="Search customers or notes" placeholder="Search customers or notes"
        value={query || ''} onChange={e => setQuery(e.target.value)}
        className="nt-light rounded-lg border px-3 py-2 text-xs w-full sm:w-64" style={{ color: INK, background: '#fff' }} />}
      <span role="status" className="text-xs" style={{ color: SUB }}>
        {loading ? 'Loading activity…' : summary
          ? 'One row per customer, sorted by their latest matching update. Select a name to open the full CRM.'
          : matches.length + (matches.length === 1 ? ' note' : ' notes') + ' · Select a customer to open the full CRM.'}
      </span>
    </div>
    {!loading && !matches.length && !warning && <p className="p-3 text-sm" style={{ color: SUB }}>No {summary ? 'updates' : 'notes'} match these filters. Try a longer period or a different author.</p>}
    {matches.length > 0 && <ol key={String(summary) + order + query} className="rounded-lg overflow-auto divide-y divide-slate-100" style={{ maxHeight: 440, border: '1px solid #e2e8f0' }}>
      {matches.map(item => {
        const entry = summary ? item.latest : item;
        const customer = byId[entry.cid];
        return <li key={summary ? entry.cid : entry.key} className="p-3 text-sm" style={{ color: INK, overflowWrap: 'anywhere' }}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <button type="button" onClick={() => onOpen(customer)} title="Open full CRM record"
              className="text-left font-extrabold underline underline-offset-2" style={{ color: '#1d4ed8' }}>
              {clientLabel(customer, lang)}
            </button>
            <span className="rounded px-2 py-0.5 text-[11px] font-bold" style={{ color: '#115e59', background: '#ccfbf1' }}>{entry.type || 'Profile edit'}</span>
            <span className="text-xs" style={{ color: SUB }}>by <strong>{crmAuthorName(users, null, entry.by)}</strong></span>
            <time dateTime={entry.at} className="text-xs sm:ml-auto" style={{ color: SUB }}>{fmtET(entry.at, 'datetime')}</time>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 items-start">
            {summary && <span className="text-xs pt-0.5" style={{ color: SUB }}>
              {item.edits + (item.edits === 1 ? ' edit' : ' edits') + ' · ' + item.notes + (item.notes === 1 ? ' note' : ' notes')}
            </span>}
            <p dir="auto" className={'min-w-0 whitespace-pre-wrap leading-relaxed ' + (summary ? 'flex-1 text-xs line-clamp-2' : 'w-full')}>
              {entry.kind === 'note' ? entry.note : (Object.keys(entry.row.changes || {}).map(fieldLabel).join(', ') || 'Customer details updated')}
            </p>
          </div>
        </li>;
      })}
    </ol>}
  </section>;
}
// Keep one lookup for the open CRM tab. Never reuse it across signed-in profiles.
export var CrmPeopleContext = React.createContext({});
export function usePeopleMap(viewerId) {
  var state = useState(null); var result = state[0]; var setResult = state[1];
  useEffect(function () {
    var alive = true;
    setResult(null);
    if (!viewerId) { return; }
    hubFetch('/api/crm/people-ids', { cache: 'no-store' }).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (j) {
      if (alive) { setResult({ viewerId: viewerId, map: (j && j.ok && j.map) || null }); }
    }, function () {
      if (alive) { setResult({ viewerId: viewerId, map: null }); }
    });
    return function () { alive = false; };
  }, [viewerId]);
  return result && result.viewerId === viewerId ? result : { pending: true };
}
function nameOf(users, id) { var u = (users || []).find(function (x) { return x.id === id; }); return u ? u.name : null; }
function PeopleStatus(props) {
  if (props.people.map) { return null; }
  return <div role="status" className="mb-2 text-[12px]" style={{ color: SUB }}>{props.people.pending ? 'Checking authors…' : 'Some authors could not be verified. Person filters may be incomplete. Reopen CRM to retry.'}</div>;
}
function clientLabel(c, lang) { return c ? ((lang === 'en' && c.name_en) ? c.name_en : (c.name || c.name_en || '—')) : '—'; }

export default function CrmActivityPanel(props) {
  var customers = props.customers || []; var users = props.users || []; var lang = props.lang;
  var people = React.useContext(CrmPeopleContext);
  function personId(id) { return hubPersonId(people.map, id); }
  var saved = props.initialFilters || {};
  var s1 = useState(saved.period || CRM_DEFAULT_PERIOD); var period = s1[0]; var setPeriod = s1[1];
  var s2 = useState(saved.view || 'customers'); var view = s2[0]; var setView = s2[1];
  var s3 = useState(saved.who || 'all'); var who = s3[0]; var setWho = s3[1];
  var s4 = useState(true); var open = s4[0]; var setOpen = s4[1];
  var s5 = useState(null); var hist = s5[0]; var setHist = s5[1];
  var s6 = useState(null); var notes = s6[0]; var setNotes = s6[1];
  var s7 = useState(true); var withNotes = s7[0]; var setWithNotes = s7[1];
  var s8 = useState(''); var err = s8[0]; var setErr = s8[1];
  const [query, setQuery] = useState(saved.query || '');
  const [contacts, setContacts] = useState(null);
  const [noteError, setNoteError] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [order, setOrder] = useState(saved.order || 'desc');
  const showNotes = view === 'notes';
  const summary = view === 'customers';
  const openClient = customer => props.onOpen(customer, { view, period, who, query, order });
  const customerIds = JSON.stringify(customers.map(c => c.id).sort());
  const start = React.useMemo(() => periodStart(period), [period, refreshKey, props.reloadKey]);

  useEffect(function () {
    var alive = true; setHist(null); setErr('');
    (async function () {
      var h = await pageRows(function () { return supabase.from('customer_history').select('*').gte('changed_at', start).order('changed_at', { ascending: false }).order('id', { ascending: false }); });
      if (!alive) { return; }
      if (h.error || h.capped) { setErr('Some customer edits could not be loaded. Refresh or select a shorter period.'); }
      setHist(h.data || []);
    })();
    return function () { alive = false; };
  }, [start]);

  // Load independently of change history. A missing history table must not hide notes.
  useEffect(() => {
    let alive = true;
    setNotes(null); setNoteError(false);
    readNotes(JSON.parse(customerIds), () => supabase.from('client_notes')
      .select('id, customer_id, note_text, created_at, created_by')
      .gte('created_at', start).order('created_at', { ascending: false })
    , () => alive).then(result => {
      if (alive) { setNotes(result.rows); setNoteError(result.incomplete); }
    });
    return () => { alive = false; };
  }, [start, customerIds]);

  useEffect(() => {
    let alive = true;
    setContacts(null);
    // The Email and Visit actions take free text. Phone and WhatsApp only log button presses.
    readNotes(JSON.parse(customerIds), () => supabase.from('contact_log')
      .select('id, customer_id, notes, contact_type, contacted_at, contacted_by')
      .in('contact_type', ['email', 'visit']).gte('contacted_at', start).order('contacted_at', { ascending: false })
    , () => alive).then(result => { if (alive) setContacts(result); });
    return () => { alive = false; };
  }, [start, customerIds]);

  var byId = Object.create(null); customers.forEach(function (c) { byId[String(c.id)] = c; });
  var ctxFor = function (c) { return { userName: function (id) { return nameOf(users, id); }, canSeeContact: props.canSeeContact ? props.canSeeContact(c) : true }; };
  var added = addedIn(customers, start).filter(function (c) { return who === 'all' || c.created_by === who || personId(c.created_by) === who; });
  var unknownDates = customers.filter(function (c) { return !c.created_at; }).length;
  var upd = visibleUpdates(hist || [], Object.keys(byId), props.isAdmin === true).map(function (r) { return { kind: r.action, at: r.changed_at, by: personId(r.changed_by), cid: r.customer_id, name: r.customer_name, row: r }; });
  const entries = [];
  (notes || []).forEach(n => {
    const text = String(n.note_text || '').trim();
    if (!byId[n.customer_id] || !text || /^📊 Pipeline stage changed/.test(text)) return;
    const entry = { kind: 'note', type: 'CRM note', key: 'note-' + n.id, at: n.created_at, by: personId(n.created_by), cid: n.customer_id, note: n.note_text };
    if (who === 'all' || who === entry.by) entries.push(entry);
  });
  if (contacts) {
    contacts.rows.forEach(c => {
      const by = personId(c.contacted_by);
      if (!byId[c.customer_id] || !String(c.notes || '').trim() || (who !== 'all' && who !== by)) return;
      if (c.contact_type !== 'visit' && c.contact_type !== 'email') return;
      entries.push({ kind: 'note', type: c.contact_type === 'visit' ? 'Visit' : 'Email', key: 'contact-' + c.id, at: c.contacted_at, by, cid: c.customer_id, note: c.notes });
    });
  }
  // Older records may have an update stamp without a history line.
  const recorded = new Set(upd.map(u => String(u.cid)));
  customers.forEach(c => {
    if (!recorded.has(String(c.id)) && Date.parse(c.updated_at) >= Date.parse(start) && c.updated_at !== c.created_at) {
      upd.push({ kind: 'updated', at: c.updated_at, by: personId(c.updated_by), cid: c.id, row: {} });
    }
  });
  const edits = upd.filter(u => who === 'all' || u.by === who);
  const all = edits.concat(entries);
  const groups = activityByCustomer(all, order);
  const byTime = (a, b) => (order === 'asc' ? 1 : -1) * (Date.parse(a.at) - Date.parse(b.at));
  entries.sort(byTime);
  upd = (withNotes ? all : edits).sort(byTime);
  if (order === 'asc') added.reverse();
  const notesReady = notes && contacts;
  const updatesReady = hist && (!withNotes || notesReady);
  const warning = [noteError && 'CRM notes', contacts?.incomplete && 'email and visit notes'].filter(Boolean).join(' and ');
  var options = filterActiveUsers(users).filter(function (u) { return u.id && u.name; });
  var pLabel = (CRM_PERIODS.filter(function (p) { return p.key === period; })[0] || {}).label;

  return <div className="nt-paper rounded-2xl p-4 mb-4" style={{ border: '1px solid #cbd5e1' }}>
    <div className="flex gap-2 items-center flex-wrap">
      <button onClick={function () { setOpen(!open); }} className="text-[15px] font-extrabold" style={{ color: INK }}>{(open ? '▾' : '▸') + ' Team activity'}</button>
      <div className="flex-1" />
      {CRM_PERIODS.map(function (p) {
        return <button key={p.key} aria-pressed={period === p.key} onClick={function () { setPeriod(p.key); setOpen(true); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold"
          style={period === p.key ? { background: '#1e293b', color: '#ffffff' } : { background: '#f1f5f9', color: SUB }}>{p.label.replace('Last ', '')}</button>;
      })}
    </div>
    {open && <div className="mt-3">
      <div className="flex gap-2 flex-wrap items-center mb-2">
        {[
          ['customers', 'Customers updated', hist && notesReady ? groups.length : '…'],
          ['notes', 'Latest notes', notesReady ? entries.length : '…'],
          ['added', 'Clients added', added.length],
          ['updated', 'All changes', updatesReady ? upd.length + ' updates' : '…']
        ].map(([id, label, count]) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}
            className="px-3 py-2 text-[13px] font-bold rounded-lg border"
            style={view === id ? { background: '#1d4ed8', color: '#fff', borderColor: '#1d4ed8' } : { background: '#f8fafc', color: SUB, borderColor: '#cbd5e1' }}>
            {label} <span className="ml-1 tabular-nums">{count}</span>
          </button>
        ))}
      </div>
      <div className="flex gap-2 flex-wrap items-center mb-2">
        <label className="text-[12px] font-bold" style={{ color: SUB }}>{showNotes ? 'Written by ' : <>{view === 'added' ? 'Added by ' : 'Updated by '}</>}
          <select value={who} onChange={function (e) { setWho(e.target.value); }} className="px-2 py-1 rounded-lg border text-[12px] nt-light" style={{ color: INK, background: '#ffffff' }}>
            <option value="all">anyone</option>{options.map(function (u) { return <option key={u.id} value={u.id}>{u.name}</option>; })}</select></label>
        <select aria-label="Sort order" value={order} onChange={e => setOrder(e.target.value)}
          className="nt-light rounded-lg border px-2 py-1 text-xs font-semibold" style={{ color: INK, background: '#fff' }}>
          <option value="desc">Newest first</option>
          <option value="asc">Oldest first</option>
        </select>
        <button type="button" onClick={() => { props.onRefresh?.(); setRefreshKey(k => k + 1); }} className="px-3 py-1 text-xs font-bold rounded-lg border" style={{ color: '#1d4ed8' }}>Refresh</button>
        {view === 'updated' && <label className="flex items-center gap-1 text-[12px] font-bold" style={{ color: SUB }}><input type="checkbox" checked={withNotes} onChange={function (e) { setWithNotes(e.target.checked); }} /> include notes</label>}
      </div>
      <PeopleStatus people={people} />
      {(summary || view === 'updated') && err && <div className="rounded-lg p-2 mb-2 text-[12px] font-bold" style={{ background: '#fef3c7', border: '1px solid #fcd34d', color: '#78350f' }}>{err}</div>}
      {warning && (summary || showNotes || (view === 'updated' && withNotes)) &&
        <p role="alert" className="rounded-lg p-2 mb-2 text-xs" style={{ background: '#fef3c7', color: '#78350f' }}>
          Could not load all {warning}. Refresh to retry or choose a shorter period.
        </p>}

      {showNotes || summary ? <ActivityList entries={summary ? groups : entries} byId={byId} users={users} lang={lang}
        onOpen={openClient} summary={summary} query={query} setQuery={setQuery} order={order}
        warning={warning || (summary && err)} loading={!notesReady || (summary && !hist)} />
      : view === 'added' ? <div className="overflow-auto rounded-lg" style={{ maxHeight: 360, border: '1px solid #e2e8f0' }}><table className="w-full text-[12px]">
        <thead><tr style={{ background: '#f1f5f9', color: SUB }}><th className="px-2 py-1.5 text-left">Date added</th><th className="px-2 py-1.5 text-left">Client</th><th className="px-2 py-1.5 text-left">Added by</th><th className="px-2 py-1.5 text-left">Rep</th><th className="px-2 py-1.5 text-left">Stage</th></tr></thead>
        <tbody style={{ color: INK }}>
          {added.map(function (c) {
            return <tr key={c.id} onClick={function () { if (props.onOpen) { openClient(c); } }} style={{ borderTop: '1px solid #f1f5f9', cursor: 'pointer' }}>
              <td className="px-2 py-1.5 whitespace-nowrap font-bold">{fmtET(c.created_at, 'datetime')}</td>
              <td className="px-2 py-1.5 font-extrabold" style={{ color: '#1d4ed8' }}>{clientLabel(c, lang)}</td>
              <td className="px-2 py-1.5">{crmAuthorName(users, people.map, c.created_by)}</td>
              <td className="px-2 py-1.5">{nameOf(users, c.assigned_rep) || <span style={{ color: MUTED }}>—</span>}</td>
              <td className="px-2 py-1.5">{c.pipeline_stage || 'lead'}</td>
            </tr>;
          })}
          {added.length === 0 && <tr><td colSpan={5} className="px-3 py-3 text-[12px]" style={{ color: MUTED }}>{'No clients added in the ' + String(pLabel || '').toLowerCase() + (who !== 'all' ? ' by ' + nameOf(users, who) : '') + '.'}</td></tr>}
        </tbody></table>
        {unknownDates > 0 && <div className="px-2 py-1.5 text-[11px]" style={{ color: MUTED, borderTop: '1px solid #e2e8f0' }}>{unknownDates + ' older client(s) have no recorded creation date, so they are not in any period.'}</div>}
      </div>
      : <div className="overflow-auto rounded-lg" style={{ maxHeight: 420, border: '1px solid #e2e8f0' }}><table className="w-full text-[12px]">
        <thead><tr style={{ background: '#f1f5f9', color: SUB }}><th className="px-2 py-1.5 text-left">Date & time</th><th className="px-2 py-1.5 text-left">Client</th><th className="px-2 py-1.5 text-left">By</th><th className="px-2 py-1.5 text-left">What changed</th></tr></thead>
        <tbody style={{ color: INK }}>
          {!updatesReady ? <tr><td colSpan={4} className="px-3 py-3" style={{ color: MUTED }}>Loading…</td></tr> : upd.map(function (u, i) {
            var c = byId[String(u.cid)];
            var what;
            if (u.kind === 'note') { what = <span>{u.type + ' · '}{String(u.note || '').substring(0, 160)}</span>; }
            else if (u.kind === 'deleted') { what = <span style={{ color: '#b91c1c', fontWeight: 700 }}>🗑 Client deleted</span>; }
            else { var ch = u.row.changes || {}; what = <div>{!u.row.changes && 'Customer details updated'}{Object.keys(ch).map(function (k) { return <div key={k}>{describeChange(k, ch[k] && ch[k].from, ch[k] && ch[k].to, ctxFor(c))}</div>; })}</div>; }
            return <tr key={i} onClick={function () { if (c && props.onOpen) { openClient(c); } }} style={{ borderTop: '1px solid #f1f5f9', cursor: c ? 'pointer' : 'default', verticalAlign: 'top' }}>
              <td className="px-2 py-1.5 whitespace-nowrap font-bold">{fmtET(u.at, 'datetime')}</td>
              <td className="px-2 py-1.5 font-extrabold" style={{ color: c ? '#1d4ed8' : SUB }}>{c ? clientLabel(c, lang) : (u.name || '—')}</td>
              <td className="px-2 py-1.5">{crmAuthorName(users, null, u.by)}</td>
              <td className="px-2 py-1.5">{what}</td>
            </tr>;
          })}
          {updatesReady && (!withNotes || !warning) && !err && upd.length === 0 && <tr><td colSpan={4} className="px-3 py-3 text-[12px]" style={{ color: MUTED }}>{'No updates in the ' + String(pLabel || '').toLowerCase() + (who !== 'all' ? ' by ' + nameOf(users, who) : '') + '.'}</td></tr>}
        </tbody></table></div>}
    </div>}
  </div>;
}

// One client's full record: when it was added and by whom, and every update with its date.
export function CrmClientHistory(props) {
  var c = props.client; var users = props.users || [];
  var people = React.useContext(CrmPeopleContext);
  function author(id) { return crmAuthorName(users, people.map, id); }
  var s1 = useState(null); var rows = s1[0]; var setRows = s1[1];
  var s2 = useState(true); var open = s2[0]; var setOpen = s2[1];
  var s3 = useState(''); var err = s3[0]; var setErr = s3[1];
  useEffect(function () {
    var alive = true; setRows(null); setErr('');
    if (!c) { return undefined; }
    supabase.from('customer_history').select('*').eq('customer_id', String(c.id)).order('changed_at', { ascending: false }).limit(500).then(function (r) {
      if (!alive) { return; }
      if (r.error) { setErr(/customer_history/.test(r.error.message || '') ? SQL_MSG : r.error.message); setRows([]); } else { setRows(r.data || []); }
    });
    return function () { alive = false; };
  }, [c && c.id, props.reloadKey]);
  if (!c) { return null; }
  var ctx = { userName: function (id) { return nameOf(users, id); }, canSeeContact: props.canSeeContact ? props.canSeeContact(c) : true };
  var updates = (rows || []).filter(function (r) { return r.action === 'updated'; });
  var latest = updates[0];
  var useLatest = latest && (!c.updated_at || Date.parse(latest.changed_at) >= Date.parse(c.updated_at));
  var updatedAt = useLatest ? latest.changed_at : c.updated_at;
  var updatedBy = useLatest ? latest.changed_by : c.updated_by;
  return <div className="nt-paper rounded-xl p-3 mb-3" style={{ border: '1px solid #cbd5e1' }}>
    <PeopleStatus people={people} />
    <div className="flex gap-3 flex-wrap items-center text-[12px]" style={{ color: INK }}>
      <span><b>📅 Added:</b> {c.created_at ? fmtET(c.created_at, 'datetime') : <span style={{ color: MUTED }}>date not recorded</span>}{' · by '}<b>{author(c.created_by)}</b></span>
      <span><b>✏ Last updated:</b> {updatedAt ? fmtET(updatedAt, 'datetime') + ' · by ' + author(updatedBy) : 'never'}</span>
      <div className="flex-1" />
      <button onClick={function () { setOpen(!open); }} className="text-[12px] font-extrabold" style={{ color: '#1d4ed8' }}>{(open ? '▾ ' : '▸ ') + 'History (' + updates.length + ' update' + (updates.length === 1 ? '' : 's') + ')'}</button>
    </div>
    {err && <div className="rounded p-2 mt-2 text-[11px] font-bold" style={{ background: '#fef3c7', color: '#78350f' }}>{err}</div>}
    {open && <div className="mt-2 overflow-auto rounded-lg" style={{ maxHeight: 300, border: '1px solid #e2e8f0' }}>
      {!rows ? <div className="p-2 text-[12px]" style={{ color: MUTED }}>Loading…</div> : rows.length === 0 ? <div className="p-2 text-[12px]" style={{ color: MUTED }}>No changes recorded yet.</div> :
        <table className="w-full text-[12px]"><tbody style={{ color: INK }}>
          {rows.map(function (r) {
            var ch = r.changes || {};
            return <tr key={r.id} style={{ borderTop: '1px solid #f1f5f9', verticalAlign: 'top' }}>
              <td className="px-2 py-1.5 whitespace-nowrap font-bold">{fmtET(r.changed_at, 'datetime')}</td>
              <td className="px-2 py-1.5 whitespace-nowrap">{author(r.changed_by)}</td>
              <td className="px-2 py-1.5">{r.action === 'created' ? <b style={{ color: '#065f46' }}>➕ Client added</b> : Object.keys(ch).map(function (k) { return <div key={k}>{describeChange(k, ch[k] && ch[k].from, ch[k] && ch[k].to, ctx)}</div>; })}</td>
            </tr>;
          })}
        </tbody></table>}
    </div>}
  </div>;
}
