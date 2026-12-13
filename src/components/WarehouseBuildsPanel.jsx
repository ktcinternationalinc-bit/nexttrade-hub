'use client';
// 13 Dec 2026 (Max: "the change management on the hub for the NT warehouse system ... is just stale ... What's the outstanding
// builds that we have to do, and what's been moved" — "Yes, build it"). The warehouse builds as each copy itself records them:
// On live now · Waiting on staging · Moved to live (+ changes made on live only). Read from /api/releases/builds (read only).
import React, { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';

var C = {
  panel: '#111827', card: '#151c2e', line: 'rgba(255,255,255,.09)', ink: '#eef1f6', muted: '#9aa3b2',
  gold2: '#f2cf5b', prod: '#34d399', stage: '#f2cf5b', codex: '#38bdf8', max: '#f8a33b',
  mono: '"JetBrains Mono", ui-monospace, monospace'
};
var btn = { font: '700 12px system-ui, sans-serif', padding: '6px 12px', borderRadius: 7, cursor: 'pointer', border: '1px solid ' + C.codex, color: C.codex, background: 'transparent' };
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function dayLabel(ymd) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : '—';
}
// "2026.12.13-cbp-as-of-b" -> "cbp-as-of-b"; a bare letter keeps its date ("2026.12.03-c")
export function shortName(build) { var b = String(build || ''); var m = /^\d{4}\.\d{2}\.\d{2}-(.+)$/.exec(b); return m && !/^[a-z]\d{0,2}$/i.test(m[1]) ? m[1] : b; }
function whenLabel(iso) { if (!iso) { return ''; } try { return new Date(iso).toLocaleString(); } catch (e) { return String(iso); } }

// where one copy's list came from: the copy itself, or the snapshot (and why)
export function sourceLine(name, c) {
  if (!c) { return name + ': not read.'; }
  if (c.from === 'feed') { return name + ': read from the copy itself just now — ' + c.count + ' builds recorded.'; }
  return name + ': snapshot of ' + whenLabel(c.takenAt) + ' (' + c.count + ' builds), not read live — ' + String(c.why || 'the copy could not be read').replace(/[.\s]+$/, '') + '.';
}

var row = { display: 'grid', gridTemplateColumns: '92px minmax(150px, 230px) minmax(0, 1fr)', gap: 10, alignItems: 'baseline', padding: '6px 0', borderTop: '1px solid ' + C.line, fontSize: '.84rem' };
var dateCell = { font: '600 11px ' + C.mono, color: C.muted };
var buildCell = { font: '700 12px ' + C.mono, color: C.ink, overflowWrap: 'anywhere' };

function Heading(props) {
  return (
    <h3 style={{ fontSize: '1rem', margin: '14px 0 4px', display: 'flex', alignItems: 'center', gap: 9 }}>
      {props.children}
      <span style={{ font: '700 10px ' + C.mono, padding: '2px 8px', borderRadius: 999, letterSpacing: '.05em', textTransform: 'uppercase', background: props.tint, color: props.color }}>{props.count}</span>
    </h3>
  );
}

function WaitingGroup(props) {
  var g = props.group;
  return (
    <div style={{ borderTop: '1px solid ' + C.line, padding: '7px 0', fontSize: '.84rem' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '92px minmax(150px, 230px) minmax(0, 1fr)', gap: 10, alignItems: 'baseline' }}>
        <span style={dateCell}>{dayLabel(g.newest.date)}</span>
        <span style={buildCell}>{g.name} <span style={{ color: C.stage }}>×{g.count}</span></span>
        <span>
          <span style={{ color: C.ink }}>{g.oldest.title}</span>
          {g.count > 1 && <div style={{ color: C.muted, fontSize: '.8rem' }}>{g.count} builds, first {shortName(g.oldest.build)} on {dayLabel(g.oldest.date)} · latest {shortName(g.newest.build)}: {g.newest.title}</div>}
        </span>
      </div>
      {g.count > 1 && <details style={{ marginLeft: 102, marginTop: 3 }}>
        <summary style={{ cursor: 'pointer', color: C.codex, fontSize: '.8rem' }}>Show all {g.count} builds</summary>
        {g.builds.map(function (b) {
          return <div key={b.build} style={row}><span style={dateCell}>{dayLabel(b.date)}</span><span style={buildCell}>{shortName(b.build)}</span><span style={{ color: C.muted }}>{b.title}</span></div>;
        })}
      </details>}
    </div>
  );
}

export default function WarehouseBuildsPanel() {
  var ds = useState(null); var data = ds[0]; var setData = ds[1];
  var es = useState(''); var err = es[0]; var setErr = es[1];
  var ls = useState(true); var loading = ls[0]; var setLoading = ls[1];
  var rev = useRef(0);

  function load() {
    var mine = ++rev.current;
    setLoading(true); setErr('');
    supabase.auth.getSession()
      .then(function (s) {
        var token = s && s.data && s.data.session ? s.data.session.access_token : '';
        var headers = {}; if (token) { headers['Authorization'] = 'Bearer ' + token; }
        return fetch('/api/releases/builds', { cache: 'no-store', headers: headers });
      })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (mine !== rev.current) { return; }
        if (!j || !j.ok) { setErr((j && j.error) || 'The warehouse build lists could not be read.'); setData(null); } else { setData(j); }
      })
      .catch(function () { if (mine === rev.current) { setErr('The warehouse build lists could not be reached.'); setData(null); } })
      .finally(function () { if (mine === rev.current) { setLoading(false); } });
  }
  useEffect(function () { load(); return function () { rev.current++; }; }, []);
  return <BuildsView data={data} err={err} loading={loading} onReload={load} />;
}

// the box itself, from the answer of /api/releases/builds (pure: also rendered by the test)
export function BuildsView(props) {
  var data = props.data; var err = props.err; var loading = props.loading; var load = props.onReload;
  var ms = useState(false); var allMoved = ms[0]; var setAllMoved = ms[1];
  var moved = (data && data.moved) || [];
  var shownMoved = allMoved ? moved : moved.slice(0, 12);
  var waiting = (data && data.waiting) || [];
  var liveOnly = (data && data.liveOnly) || [];
  var history = (data && data.liveHistory) || [];

  return (
    <section aria-label="Warehouse builds on each copy" style={{ background: C.panel, border: '1px solid ' + C.line, borderRadius: 8, padding: '12px 14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: '1.1rem', margin: 0 }}>Warehouse builds — what each copy has installed</h2>
        <button type="button" style={btn} disabled={loading} onClick={load}>{loading ? 'Checking…' : 'Check again'}</button>
      </div>
      <p style={{ color: C.muted, fontSize: '.84rem', margin: '4px 0 0', maxWidth: '86ch' }}>
        Each warehouse copy keeps its own version history (the list at the bottom of every warehouse page). This box reads it from the copy, so nothing here is typed by hand.
      </p>
      {err && <div role="alert" style={{ color: '#fca5a5', marginTop: 8, fontSize: '.86rem' }}>{err}</div>}
      {data && <div style={{ marginTop: 8, display: 'grid', gap: 3, fontSize: '.8rem' }}>
        {[['Live warehouse', data.live], ['Fix staging', data.staging]].map(function (p) {
          var feed = p[1] && p[1].from === 'feed';
          return <div key={p[0]} style={{ color: feed ? C.prod : C.max }}>{sourceLine(p[0], p[1])}</div>;
        })}
      </div>}

      {data && <>
        <Heading count={'live'} tint="rgba(52,211,153,.15)" color={C.prod}>On live now</Heading>
        <div style={{ fontSize: '.9rem' }}>
          <b style={{ fontFamily: C.mono, color: C.prod }}>{data.live.current || '—'}</b>
          <span style={{ color: C.muted }}> · installed {dayLabel(data.live.installed)}</span>
          {data.live.title && <div style={{ color: C.ink }}>{data.live.title}</div>}
        </div>
        {history.length > 0 && <details style={{ marginTop: 4 }}>
          <summary style={{ cursor: 'pointer', color: C.codex, fontSize: '.82rem' }}>Live version history ({history.length} builds, newest first — each one contains everything below it)</summary>
          {history.map(function (v, i) {
            return <div key={v.build + i} style={row}><span style={dateCell}>{dayLabel(v.date)}</span><span style={buildCell}>{shortName(v.build)}</span><span style={{ color: C.muted }}>{v.title}</span></div>;
          })}
        </details>}

        <Heading count={(data.waitingCount || 0) + ' builds'} tint="rgba(242,207,91,.15)" color={C.gold2}>Waiting on staging — not on live</Heading>
        {!waiting.length && <div style={{ color: C.muted, fontSize: '.86rem' }}>Nothing on fix staging is missing from live.</div>}
        {waiting.map(function (g) { return <WaitingGroup key={g.name + g.newest.build} group={g} />; })}

        <Heading count={moved.length + ' builds'} tint="rgba(52,211,153,.15)" color={C.prod}>Moved to live</Heading>
        <div style={{ color: C.muted, fontSize: '.8rem' }}>Fix-staging builds that reached live, newest move first. The date is the day live installed it.</div>
        {shownMoved.map(function (m) {
          return (
            <div key={m.build} style={row}>
              <span style={dateCell}>{dayLabel(m.liveDate)}</span>
              <span style={buildCell}>{shortName(m.build)}</span>
              <span>
                <span style={{ color: C.ink }}>{m.title}</span>
                <span style={{ color: C.muted, fontSize: '.78rem' }}>{' · ' + m.how}</span>
                {m.note && <div style={{ color: C.max, fontSize: '.78rem' }}>{m.build === m.liveBuild ? m.note : 'moved in part — see the live note on ' + shortName(m.liveBuild)}</div>}
              </span>
            </div>
          );
        })}
        {moved.length > 12 && <button type="button" style={Object.assign({ marginTop: 6 }, btn)} onClick={function () { setAllMoved(!allMoved); }}>{allMoved ? 'Show the latest 12' : 'Show all ' + moved.length}</button>}

        {liveOnly.length > 0 && <>
          <Heading count={liveOnly.length + ' builds'} tint="rgba(248,163,59,.14)" color={C.max}>Changed on live only — not recorded on fix staging</Heading>
          {liveOnly.map(function (x) {
            return <div key={x.build} style={row}><span style={dateCell}>{dayLabel(x.date)}</span><span style={buildCell}>{shortName(x.build)}</span><span style={{ color: C.muted }}>{x.title}</span></div>;
          })}
        </>}

        <div style={{ color: C.muted, fontSize: '.76rem', marginTop: 10 }}>
          Compared from {dayLabel(data.compareFrom)}{data.skipped ? ' · ' + data.skipped + ' older fix-staging builds are not compared (live kept no version history before 30 Nov 2026)' : ''}
          {data.checkedAt ? ' · checked ' + whenLabel(data.checkedAt) : ''}
        </div>
      </>}
      {!data && !err && <div style={{ color: C.muted, marginTop: 8 }}>{loading ? 'Reading the warehouse copies…' : ''}</div>}
    </section>
  );
}
