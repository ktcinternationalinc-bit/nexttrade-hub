'use client';
// v55.83-XH — Change Schedule (aka Releases) — release-governance session, 22 Nov 2026.
// A plain-English release register for Max: what is live on production, what is waiting on
// fix staging, and what each change still needs before it moves (Codex pass · Max's go · data
// flag), plus how a move happens and un-happens. Reads the hand-editable register via the
// read-only /api/releases route (release-management/release-register.json). Shows nothing it
// cannot read. v55.83-YJ: the super admin can also record a go / a roll-back request for a change
// (/api/releases/signoff). Hub releases are not handled on this screen. Visual spec: dark + gold, matching the warehouse Change-Schedule
// preview, using the Hub's JetBrains Mono for mono accents.
import React, { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import ReleasePauseBar from './ReleasePauseBar'; // v55.83-YQ — the stop switch for warehouse releases
import { WindowBar, WindowStart } from './MaintenanceWindowBar'; // maintenance window buttons (Max, 4 Dec 2026)
import WarehouseBuildsPanel from './WarehouseBuildsPanel'; // 13 Dec 2026 (Max): builds read from each warehouse copy itself

var C = {
  bg: '#0a0e1a', panel: '#111827', card: '#151c2e',
  line: 'rgba(255,255,255,.09)', ink: '#eef1f6', muted: '#9aa3b2',
  gold: '#d4a72c', gold2: '#f2cf5b',
  prod: '#34d399', stage: '#f2cf5b', codex: '#38bdf8', max: '#f8a33b', data: '#c4b5fd',
  mono: '"JetBrains Mono", ui-monospace, monospace'
};

function Tag(props) {
  var color = props.color, label = props.label;
  var border = { prod: '#1f6e53', stage: '#8a6f1a', codex: '#1d5e82', max: '#8a5a1a', data: '#5b4ea8' }[color] || C.line;
  var tint = { prod: 'rgba(52,211,153,.1)', stage: 'rgba(242,207,91,.1)', codex: 'rgba(56,189,248,.1)', max: 'rgba(248,163,59,.12)', data: 'rgba(196,181,253,.1)' }[color] || 'transparent';
  var text = C[color] || C.ink;
  return (
    <span style={{ font: '700 10.5px system-ui, sans-serif', padding: '3px 9px', borderRadius: 999, border: '1px solid ' + border, color: text, background: tint }}>
      {label}
    </span>
  );
}

// v55.83-YJ — every call carries the sign-in; the server decides who may do what.
function callApi(path, method, body) {
  return supabase.auth.getSession().then(function (s) {
    var token = s && s.data && s.data.session ? s.data.session.access_token : '';
    var headers = { 'Content-Type': 'application/json' };
    if (token) { headers['Authorization'] = 'Bearer ' + token; }
    var opts = { method: method || 'GET', cache: 'no-store', headers: headers };
    if (body) { opts.body = JSON.stringify(body); }
    return fetch(path, opts);
  }).then(function (r) { return r.json(); });
}

var btn = function (color, solid) {
  return { font: '700 12px system-ui, sans-serif', padding: '6px 12px', borderRadius: 7, cursor: 'pointer', border: '1px solid ' + color, color: solid ? '#0a0e1a' : color, background: solid ? color : 'transparent' };
};
function fmtWhen(v) { if (!v) { return ''; } try { return new Date(v).toLocaleString(); } catch (e) { return String(v); } }
var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function liveCheckDay(ymd) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '')); return m ? Number(m[3]) + ' ' + MONTH_NAMES[Number(m[2]) - 1] : String(ymd || ''); }

// v55.83-YJ — the sign-off / roll-back box under one change. Typing the name of the change is the confirmation.
function SignBox(props) {
  var it = props.item; var sg = props.sign || {};
  var os = useState(''); var open = os[0]; var setOpen = os[1];
  var ts = useState(''); var typed = ts[0]; var setTyped = ts[1];
  var bs = useState(false); var busy = bs[0]; var setBusy = bs[1];
  var ms = useState(null); var msg = ms[0]; var setMsg = ms[1];

  function send() {
    setBusy(true); setMsg(null);
    callApi(open === 'check' ? '/api/releases/check' : '/api/releases/signoff', 'POST', open === 'check' ? { item_id: it.id, head: sg.head, note: typed } : { item_id: it.id, action: open, confirm: typed, heads: { [it.id]: sg.head }, builds: { [it.id]: it.manifest && it.manifest.sha } })
      .then(function (j) {
        if (j && j.ok) { setMsg({ ok: true, text: j.note || 'Recorded.' }); setOpen(''); setTyped(''); props.onDone(); }
        else { setMsg({ ok: false, text: (j && j.error) || 'It could not be recorded. Nothing was changed.' }); }
      })
      .catch(function () { setMsg({ ok: false, text: 'The Hub could not be reached. Nothing was changed.' }); })
      .then(function () { setBusy(false); });
  }

  var label = { go: 'Sign off: go to production', rollback: 'Ask to roll this back', withdraw: 'Take it back', check: 'Record production verification' };
  var ask = { go: 'This records your go for this exact build. To confirm, type the name of the change:', rollback: 'This records your request to put this change back to what it was before. To confirm, type the name of the change:', withdraw: 'This takes your go / roll-back request back. To confirm, type the name of the change:' };
  if (!open && !msg && !sg.canWithdraw && !sg.canCheck && !['go', 'rollback', 'unknown'].includes(sg.kind)) return null;
  return (
    <div style={{ gridColumn: '1 / -1', borderTop: '1px dashed ' + C.line, paddingTop: 9, marginTop: 2, fontSize: '.82rem' }}>
      {sg.kind === 'go' && <div style={{ color: C.prod }}><b>Queued for deployment</b>{sg.by ? ' by ' + sg.by : ''}{sg.at ? ' · ' + fmtWhen(sg.at) : ''}{sg.sha ? ' · build ' + String(sg.sha).substring(0, 7) : ''}.</div>}
      {sg.kind === 'rollback' && <div style={{ color: C.max }}><b>Roll back requested</b>{sg.by ? ' by ' + sg.by : ''}{sg.at ? ' · ' + fmtWhen(sg.at) : ''}{sg.sha ? ' · of build ' + String(sg.sha).substring(0, 7) : ''}. The restore itself is done from the KTC office PC.</div>}
      {sg.kind === 'unknown' && <div style={{ color: C.muted }}>Sign-off status is not available right now.</div>}
      {!open && (sg.canWithdraw || sg.canCheck) && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
          {sg.canWithdraw && <button style={btn(C.muted, false)} onClick={function () { setOpen('withdraw'); setMsg(null); }}>{label.withdraw}</button>}
          {sg.canCheck && <button style={btn(C.prod, false)} onClick={function () { setOpen('check'); setMsg(null); }}>Record production verification</button>}
        </div>
      )}
      {open && (
        <div style={{ marginTop: 6, background: C.panel, border: '1px solid ' + C.line, borderRadius: 8, padding: '10px 12px' }}>
          <div style={{ color: C.ink }}>{open === 'check' ? 'What did you test on the live warehouse, and what was the result?' : ask[open]}</div>
          {open === 'rollback' && sg.liveBuild && <div style={{ color: C.muted, marginTop: 4 }}>What will be undone: build <b style={{ fontFamily: C.mono, color: C.ink }}>{String(sg.liveBuild).substring(0, 7)}</b>, restored from <span style={{ fontFamily: C.mono }}>{sg.liveBackup}</span>.</div>}
          <div style={{ font: '700 12px ' + C.mono, color: C.gold2, margin: '4px 0 6px' }}>{it.title}</div>
          <input value={typed} onChange={function (e) { setTyped(e.target.value); }} placeholder={open === 'check' ? 'Production test notes' : 'Type the name here'} style={{ boxSizing: 'border-box', width: '100%', maxWidth: 520, padding: '7px 9px', borderRadius: 6, border: '1px solid ' + C.line, background: '#0a0e1a', color: C.ink, font: '500 13px system-ui, sans-serif' }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button disabled={busy} style={btn(open === 'go' ? C.prod : C.max, true)} onClick={send}>{busy ? 'Recording…' : label[open]}</button>
            <button disabled={busy} style={btn(C.muted, false)} onClick={function () { setOpen(''); setTyped(''); }}>Cancel</button>
          </div>
        </div>
      )}
      {msg && <div style={{ marginTop: 6, color: msg.ok ? C.prod : '#fca5a5' }}>{msg.text}</div>}
    </div>
  );
}

function whereOf(it, sign) {
  if (sign && sign.where) { return sign.where; }
  return it && it.status === 'live' ? 'live' : 'staging';
}

function activeRequest(sign) {
  return !!(sign && (sign.kind === 'go' || sign.kind === 'rollback' || sign.executing || sign.where === 'unknown'));
}

function sharesFiles(item, prerequisite) {
  var files = new Set((prerequisite?.manifest?.files || []).map(function (file) { return file.path; }));
  return (item.manifest?.files || []).some(function (file) { return files.has(file.path); });
}

function missingDependency(item, signs, selected, itemsById) {
  return (item.dependsOn || []).find(function (id) {
    return !['live', 'deployed'].includes(signs[id]?.where) && (!selected.has(id) || sharesFiles(item, itemsById.get(id)));
  });
}

function selectedDeployments(candidates, signs, picked, itemsById) {
  // A dependent is selected only while its prerequisites are selected or on production.
  var selected = new Set();
  var previousSize;
  do {
    previousSize = selected.size;
    candidates.forEach(function (item) {
      if (picked[item.id] && !missingDependency(item, signs, selected, itemsById)) selected.add(item.id);
    });
  } while (selected.size !== previousSize);
  return selected;
}

// Which list each change is in. Sign-off state and permission to take action come from the server; which list a change is in
// follows the recorded history (current), not only the register file. v55.83-YW: moved out of the component unchanged.
export function scheduleLists(data) {
  var statusReadable = !!(data && data.signoffsInstalled !== false && !data.signoffsError && data.historyComplete !== false);
  var items = statusReadable ? (data.items || []) : [];
  var signs = (data && data.signoffs) || {};
  var active = items.filter(function (it) { return it && activeRequest(signs[it.id]); });
  var queued = items.filter(function (it) { return it && !activeRequest(signs[it.id]) && whereOf(it, signs[it.id]) === 'staging'; });
  var live = items.filter(function (it) { return it && !activeRequest(signs[it.id]) && ['live', 'deployed'].includes(whereOf(it, signs[it.id])); });
  var rollbackItems = live.filter(function (it) { return signs[it.id]?.canRollback; });
  return { statusReadable: statusReadable, items: items, signs: signs, active: active, queued: queued, live: live, rollbackItems: rollbackItems };
}

function requestStatus(sign, data) {
  if (sign.execution?.phase === 'attention' || sign.where === 'unknown') return 'Blocked - recovery check required';
  if (sign.execution?.phase === 'running') return data.workerOnline ? 'Running' : 'Started - worker contact lost; completion unconfirmed';
  if (!data.executionReady) return 'Approved - execution status unavailable';
  if (data.worker?.enabled === false) return 'Approved - waiting for worker activation';
  if (!data.workerOnline) return 'Approved - waiting for worker connection';
  if (sign.requiresMaintenanceWindow) return 'Approved - waiting for the maintenance window or worker pickup';
  return sign.kind === 'rollback' ? 'Approved - queued for code rollback' : 'Approved - queued for deployment';
}

function prerequisiteStep(item, sign, canSelect) {
  if (!item) return null;
  if (sign?.canCheck) return {
    id: item.id, text: 'Check the prerequisite on the live Warehouse and record the result there.',
    link: 'Go to production verification',
  };
  if (activeRequest(sign)) return {
    id: item.id, text: 'Follow the prerequisite request through deployment and verification.',
    link: 'View prerequisite status',
  };
  if (canSelect) return {
    id: item.id, review: true,
    link: 'Review prerequisite deployment',
  };
  return { id: item.id, text: '', link: 'View ' + item.title };
}

// v55.83-YJ — the change history: every approval, request, move, check and roll back, newest first.
function History(props) {
  var rows = props.rows || [];
  var ss = useState(false); var all = ss[0]; var setAll = ss[1];
  var shown = all ? rows : rows.slice(0, 15);
  var tone = { go: C.prod, checked_live: C.prod, moved: C.max, rollback: C.max, rolled_back: C.max, failed: '#fca5a5', rollback_failed: '#fca5a5', recovery_incomplete: '#fca5a5', recovery_confirmed: C.prod, withdraw: C.muted, 'codex-pass': C.codex, 'behavioral-qa': C.codex };
  return (
    <section>
      <h2 style={{ fontSize: '1.1rem', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 9 }}>
        Change history
        <span style={{ font: '700 10px ' + C.mono, padding: '2px 8px', borderRadius: 999, letterSpacing: '.05em', textTransform: 'uppercase', background: 'rgba(56,189,248,.12)', color: C.codex }}>{rows.length} entries</span>
      </h2>
      <p style={{ color: C.muted, fontSize: '.86rem', margin: '0 0 10px', maxWidth: '80ch' }}>
        Every approval, roll-back request, move, check and roll back of a warehouse change, newest first. An entry is never changed or removed.
      </p>
      {props.note && <div style={{ color: C.max, fontSize: '.84rem', marginBottom: 8 }}>{props.note}</div>}
      {!rows.length && !props.note && <div style={{ color: C.muted, fontSize: '.86rem' }}>Nothing recorded yet.</div>}
      <div style={{ display: 'grid', gap: 6 }}>
        {shown.map(function (h) {
          return (
            <div key={h.key} style={{ background: C.card, border: '1px solid ' + C.line, borderLeft: '3px solid ' + (tone[h.action] || C.line), borderRadius: 8, padding: '8px 12px', fontSize: '.84rem' }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'baseline' }}>
                <span style={{ font: '600 11px ' + C.mono, color: C.muted, minWidth: 150 }}>{fmtWhen(h.at)}</span>
                <b style={{ color: tone[h.action] || C.ink }}>{h.what}</b>
                <span style={{ color: C.ink }}>{h.title}</span>
              </div>
              <div style={{ color: C.muted, fontSize: '.78rem', marginTop: 2 }}>
                {h.row ? '#' + h.row + ' · ' : ''}{h.by ? 'By ' + h.by : ''}{h.build ? (h.by ? ' · ' : '') + 'build ' + String(h.build).substring(0, 7) : ''}{h.backup ? ' · backup ' + h.backup : ''}{h.ref ? ' · carries out #' + h.ref : ''}{h.note ? ' · ' + h.note : ''}
              </div>
            </div>
          );
        })}
      </div>
      {rows.length > 15 && <button style={Object.assign({ marginTop: 8 }, btn(C.codex, false))} onClick={function () { setAll(!all); }}>{all ? 'Show the latest 15' : 'Show all ' + rows.length}</button>}
    </section>
  );
}

function Row(props) {
  var it = props.item;
  var active = activeRequest(props.sign);
  // v55.83-YJ — where the change IS comes from the recorded history when there is one (current at all times)
  var where = whereOf(it, props.sign);
  var leftColor = it.dataChange ? C.data : (where === 'staging' ? C.stage : C.prod);
  var tags = [];
  if (where === 'live') { tags.push({ color: 'prod', label: 'On production' }); }
  else if (where === 'deployed') { tags.push({ color: 'max', label: 'On production — not yet checked' }); }
  else if (where === 'unknown') { tags.push({ color: 'max', label: 'Needs attention — production state unconfirmed' }); }
  // 13 Dec 2026 (Max: "stale"): a read-only look at the live warehouse found this change there, although the plan never recorded the move
  var foundLive = where === 'staging' && it.liveCheck && it.liveCheck.result === 'found on live';
  if (foundLive && !active) { tags.push({ color: 'prod', label: 'Found on live (' + liveCheckDay(it.liveCheck.date) + ')' }); }
  if (where === 'staging' && !active) {
    if (!foundLive) tags.push({ color: 'stage', label: 'Not deployed' });
    if (props.sign?.canGo && !props.dependencyNote) tags.push({ color: 'prod', label: props.sign.refreshedPlan ? 'Updated plan — ready for new approval' : 'Ready for review' });
    else if (props.sign?.why || props.dependencyNote) tags.push({ color: 'stage', label: 'Blocked' });
  }
  if (props.sign && props.sign.problem && where !== 'unknown') { tags.push({ color: 'max', label: 'Needs a look' }); }
  if (it.dataChange) { tags.push({ color: 'data', label: 'Data change' }); }
  return (
    <div id={'warehouse-change-' + it.id} tabIndex={-1} className="warehouse-change-row" style={{ background: C.card, border: '1px solid ' + C.line, borderLeft: '3px solid ' + leftColor, borderRadius: 8, padding: '12px 14px', display: 'grid', gap: 10, alignItems: 'start', scrollMarginTop: 225 }}>
      <div style={{ minWidth: 0 }}>
        {props.selection && <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <input type="checkbox" aria-label={(props.selection === 'rollback' ? 'Select for rollback ' : 'Select ') + it.title} aria-describedby={props.sign?.verificationDependency ? 'deployment-blocker-' + it.id : undefined} checked={!!props.selected} disabled={props.selectLocked} onChange={function () { props.onSelect(it.id); }} />
          {props.selection === 'rollback' ? 'Select for code rollback' : 'Select for deployment'}
        </label>}
        <h3 style={{ margin: '0 0 3px', fontSize: '.98rem', color: C.ink }}>{it.title}</h3>
        {props.sign?.problem && <div style={{ color: '#fca5a5' }}>{props.sign.problem}</div>}
        {props.sign?.why && <div id={'deployment-blocker-' + it.id} style={{ color: C.max, fontSize: '.86rem' }}>{props.sign.why}</div>}
        {props.dependencyNote && <div style={{ color: C.max, fontSize: '.82rem' }}>{props.dependencyNote}</div>}
        {props.nextStep && <div style={{ margin: '6px 0', color: C.muted, fontSize: '.83rem' }}>
          {props.nextStep.text && <div>{props.nextStep.text}</div>}
          {props.nextStep.review ?
            <button type="button" disabled={props.reviewLocked} style={btn(C.codex, true)} onClick={function () { props.onReview(props.nextStep.id); }}>{props.nextStep.link}</button> :
            <a href={'#warehouse-change-' + props.nextStep.id} style={{ color: C.codex, textDecoration: 'underline' }}>{props.nextStep.link}</a>}
        </div>}
        {active && <div role="status" style={{ color: C.max, margin: '6px 0', fontWeight: 700 }}>
          {requestStatus(props.sign, props.data)}
          {(props.sign.requestId || props.sign.execution?.request_id) && <div style={{ fontWeight: 400 }}>Request #{props.sign.requestId || props.sign.execution.request_id}</div>}
          {props.sign.execution?.started_at && <div style={{ fontWeight: 400 }}>Started {fmtWhen(props.sign.execution.started_at)}</div>}
          {props.sign.requiresMaintenanceWindow && !props.sign.executing && where === 'staging' &&
            <div style={{ fontWeight: 400 }}>This database change starts when a super admin pauses the live Warehouse for it.</div>}
          {props.sign.requiresMaintenanceWindow && !props.sign.executing && where === 'staging' &&
            <WindowStart sign={props.sign} data={props.data} onDone={props.onDone} />}
          {!props.sign.requiresMaintenanceWindow && !props.sign.executing && props.sign.kind === 'go' && where === 'staging' &&
            <div style={{ fontWeight: 400 }}>This request starts when the deployment worker picks it up.</div>}
        </div>}
        <div style={{ font: '600 11px ' + C.mono, color: C.muted }}>{it.meta || it.date || ''}</div>
        {it.desc && <div style={{ color: C.muted, fontSize: '.86rem', marginTop: 4, maxWidth: '70ch' }}>{it.desc}</div>}
        {it.liveCheck && <div style={{ marginTop: 6, fontSize: '.8rem', maxWidth: '70ch', color: it.liveCheck.result === 'found on live' ? C.prod : C.max }}>
          <b>Checked {liveCheckDay(it.liveCheck.date)}: {it.liveCheck.result}.</b> {it.liveCheck.detail}
        </div>}
        {(it.backup || it.rollback) && (
          <div style={{ marginTop: 6, fontSize: '.78rem', color: C.muted, lineHeight: 1.45 }}>
            {it.backup && <div><span style={{ color: C.gold2 }}>Backup:</span> {it.backup}</div>}
            {it.rollback && <div><span style={{ color: C.gold2 }}>Rollback:</span> {it.rollback}</div>}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'flex-end', minWidth: 150 }}>
        {tags.map(function (t, i) { return <Tag key={i} color={t.color} label={t.label} />; })}
      </div>
      {props.sign && <SignBox item={it} sign={props.sign} onDone={props.onDone} />}
    </div>
  );
}

export default function ChangeScheduleTab() {
  var st = useState(null); var data = st[0]; var setData = st[1];
  var es = useState(''); var err = es[0]; var setErr = es[1];
  var ls = useState(true); var loading = ls[0]; var setLoading = ls[1];
  var ps = useState({}); var picked = ps[0]; var setPicked = ps[1];
  var rs = useState(null); var review = rs[0]; var setReview = rs[1];
  var bs = useState(false); var sending = bs[0]; var setSending = bs[1];
  var rq = useState(false); var reviewing = rq[0]; var setReviewing = rq[1];
  var ms = useState(''); var message = ms[0]; var setMessage = ms[1];
  var [headerHeight, setHeaderHeight] = useState(0);
  var [checkedAt, setCheckedAt] = useState('');
  var [selectionAction, setSelectionAction] = useState('go');
  var loadRevision = useRef(0);
  var toolbarRef = useRef(null);
  var reviewPanel = useRef(null);
  var reviewOpen = !!review;

  function load() {
    var revision = ++loadRevision.current;
    setLoading(true); setErr('');
    // The schedule is available to verified team members through the signed-in API.
    supabase.auth.getSession()
      .then(function (s) {
        var token = s && s.data && s.data.session ? s.data.session.access_token : '';
        var headers = {};
        if (token) { headers['Authorization'] = 'Bearer ' + token; }
        return fetch('/api/releases', { cache: 'no-store', headers: headers });
      })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (revision !== loadRevision.current) return;
        if (!j || !j.ok) { setErr((j && j.error) || 'Could not read the release register.'); setData(null); }
        else { setData(j); setCheckedAt(new Date().toISOString()); }
      })
      .catch(function () {
        if (revision !== loadRevision.current) return;
        setErr('Could not reach the release register.'); setData(null);
      })
      .finally(function () { if (revision === loadRevision.current) setLoading(false); });
  }
  useEffect(function () {
    function refreshVisible() { if (document.visibilityState === 'visible') load(); }
    load();
    var timer = setInterval(refreshVisible, 15000);
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('focus', refreshVisible);
    window.addEventListener('pageshow', refreshVisible);
    return function () {
      loadRevision.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('focus', refreshVisible);
      window.removeEventListener('pageshow', refreshVisible);
    };
  }, []);
  useEffect(function () {
    var header = document.querySelector('[role="banner"][aria-label="App header"]');
    if (!header) return undefined;
    function measure() { setHeaderHeight(Math.ceil(header.getBoundingClientRect().height)); }
    measure();
    var observer = new ResizeObserver(measure);
    observer.observe(header);
    return function () { observer.disconnect(); };
  }, []);
  useEffect(function () {
    if (!reviewOpen || !reviewPanel.current) return;
    var panel = reviewPanel.current;
    panel.style.scrollMarginTop = headerHeight + (toolbarRef.current?.offsetHeight || 0) + 12 + 'px';
    panel.scrollIntoView({ block: 'start' });
    panel.focus({ preventScroll: true });
  }, [reviewOpen, headerHeight]);

  var lists = scheduleLists(data);   // v55.83-YW — one function, also used by the tests
  var statusReadable = lists.statusReadable; var items = lists.items; var signs = lists.signs;
  var active = lists.active; var queued = lists.queued; var live = lists.live; var rollbackItems = lists.rollbackItems;
  var canSign = !!(data && data.canSign);
  var version = data?.warehouseVersion;
  var pendingChecks = live.filter(function (item) { return signs[item.id]?.where === 'deployed'; });
  var itemsById = new Map(items.map(function (item) { return [item.id, item]; }));
  var candidates = queued.filter(function (it) { return signs[it.id]?.canGo; });
  var selected = selectionAction === 'go' ? selectedDeployments(candidates, signs, picked, itemsById) :
    new Set(rollbackItems.filter(function (it) { return picked[it.id]; }).map(function (it) { return it.id; }));
  function canSelectDeployment(item, selection = selected) {
    return !!(item && canSign && selectionAction === 'go' && signs[item.id]?.canGo &&
      !missingDependency(item, signs, selection, itemsById));
  }
  var readyToSelect = queued.filter(function (item) {
    return signs[item.id]?.canGo && !missingDependency(item, signs, selected, itemsById);
  });
  var readyIds = new Set(readyToSelect.map(function (item) { return item.id; }));
  var blockedChanges = queued.filter(function (item) { return !readyIds.has(item.id); });
  var selectedIds = Array.from(selected);
  useEffect(function () {
    if (statusReadable && Object.keys(picked).some(function (id) { return !selected.has(id); })) {
      setPicked(Object.fromEntries(selectedIds.map(function (id) { return [id, true]; })));
    }
  }, [picked, data, selectionAction]);
  var workerLabel = data?.worker?.enabled === false ? 'Worker disabled - approved releases will not start until activation is authorized' :
    data?.workerOnline ? 'Deployment worker online' : 'Worker offline - approved releases are waiting for connection';
  function select(id) {
    setPicked(function (p) {
      var next = Object.assign({}, p);
      if (next[id]) delete next[id];
      else next[id] = true;
      return next;
    });
  }
  function switchSelection(action) {
    setPicked({});
    setSelectionAction(action);
  }
  function openReview(action, itemId) {
    if (!statusReadable || !canSign || reviewOpen || reviewing || sending || action !== selectionAction) return;
    var ids = itemId ? [itemId] : selectedIds;
    if (!ids.length) return;
    if (itemId) {
      if (action !== 'go' || !canSelectDeployment(itemsById.get(itemId), new Set())) return;
      setPicked(function (current) { return { ...current, [itemId]: true }; });
    }
    var chosen = { action: action, items: ids.map(function (key) { return items.find(function (it) { return it.id === key; }); }).filter(Boolean), heads: Object.assign({}, signs) };
    setReview(chosen);
    setMessage('');
    if (action === 'go') {
      setReviewing(true);
      callApi('/api/releases/review', 'POST', { item_ids: ids })
        .then(function (j) {
          if (!j || !j.ok) throw new Error((j && j.error) || 'Could not complete the release review.');
          setReview(function (current) { return current === chosen ? Object.assign({}, current, { result: j }) : current; });
        })
        .catch(function (e) { setMessage(e.message); })
        .finally(function () { setReviewing(false); });
    }
  }
  function openVersionReview(entry) {
    if (!statusReadable || reviewOpen) return;
    var item = canSign ? itemsById.get(entry.restore?.itemId) : null;
    setMessage('');
    setReview({ action: 'rollback', items: item ? [item] : [], heads: signs, version: entry });
  }
  function confirmReview() {
    if (reviewSelectionChanged) return;
    var payload = { item_ids: review.items.map(function (it) { return it.id; }), action: review.action };
    if (review.action === 'go') {
      if (!review.result?.passed) return;
      Object.assign(payload, { confirm: 'DEPLOY', review_receipt: review.result.receipt,
        heads: review.result.heads, builds: review.result.builds, digests: review.result.digests });
    } else {
      payload.confirm = 'ROLLBACK';
      payload.heads = Object.fromEntries(review.items.map(function (it) { return [it.id, (review.heads[it.id] || {}).head]; }));
      if (review.version) {
        payload.version_checkpoint = review.version.id;
        payload.version_move = review.version.restore.moveId;
      }
    }
    setSending(true);
    callApi('/api/releases/signoff', 'POST', payload)
      .then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.error) || 'Could not queue the release.');
        var requests = (j.requests || []).map(function (request) { return '#' + request.id; });
        setMessage(requests.length ? 'Request' + (requests.length > 1 ? 's ' : ' ') + requests.join(', ') + '. ' + j.note : j.note);
        setPicked({}); setReview(null); load();
      })
      .catch(function (e) { setMessage(e.message); }).finally(function () { setSending(false); });
  }
  var reviewedVersion = review?.version && version?.versions?.find(function (entry) { return entry.id === review.version.id; });
  var reviewSelectionChanged = review && (!statusReadable || (review.version ?
    !reviewedVersion || (review.items.length > 0 && reviewedVersion.restore?.moveId !== review.version.restore?.moveId) :
    review.items.some(function (it) { return !selectedIds.includes(it.id); })));
  var reviewBlocked = review && (reviewSelectionChanged ||
    (review.action === 'go' ? !review.result?.passed : review.items.some(function (it) { return !signs[it.id]?.canRollback; })));

  function renderUpcoming(it) {
    var sign = signs[it.id];
    var dependency = sign?.canGo ? missingDependency(it, signs, selected, itemsById) : null;
    var prerequisite = dependency && itemsById.get(dependency);
    var dependencyNote = dependency && (signs[dependency]?.canGo && !sharesFiles(it, prerequisite) ?
      'Select ' + (prerequisite?.title || dependency) + ' first.' : 'Waiting for ' + (prerequisite?.title || dependency) + ' to reach production.');
    var verificationItem = itemsById.get(sign?.verificationDependency);
    var nextStep = prerequisiteStep(verificationItem, signs[verificationItem?.id], canSelectDeployment(verificationItem, new Set()));
    return <Row key={it.id} item={it} sign={sign} onDone={load} selection={canSign && selectionAction === 'go' && (sign?.canGo || verificationItem) ? 'go' : null}
      selected={selected.has(it.id)} selectLocked={reviewOpen || !readyIds.has(it.id)} dependencyNote={dependencyNote} nextStep={nextStep}
      onSelect={select} reviewLocked={reviewOpen || reviewing || sending} onReview={function (id) { openReview('go', id); }} />;
  }

  return (
    <div className="warehouse-release-manager" style={{ background: C.bg, color: C.ink, border: '1px solid ' + C.line, padding: '24px 22px 30px', fontFamily: 'system-ui, sans-serif', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
      <style>{'.warehouse-release-manager button:disabled{opacity:.45;cursor:not-allowed!important}.warehouse-change-row{grid-template-columns:minmax(0,1fr) auto}@media(max-width:600px){.warehouse-change-row{grid-template-columns:minmax(0,1fr)}}'}</style>
      <div style={{ maxWidth: 1080, margin: '0 auto', display: 'grid', gap: 22 }}>
        <ReleasePauseBar refreshKey={checkedAt} onChange={function () { load(); }} />
        <header>
          <h1 style={{ fontSize: '1.5rem', margin: '0 0 4px', letterSpacing: 0 }}>Change Schedule</h1>
          <p style={{ margin: 0, color: C.muted, fontSize: '.92rem', maxWidth: '80ch' }}>
            {(data && data.intro) || "What's live on production, what's waiting on fix staging, and what each change still needs before it moves."}
          </p>
          <div style={{ font: '600 11px ' + C.mono, color: C.muted, marginTop: 6 }}>
            {data && 'Release plan updated ' + (data.updated || '—') + (data.updatedBy ? ' · ' + data.updatedBy : '')}
          </div>
          <div style={{ marginTop: 8, fontSize: '.78rem', color: C.muted, background: 'rgba(56,189,248,.07)', border: '1px solid ' + C.line, borderRadius: 8, padding: '7px 10px', maxWidth: '80ch' }}>
            {(data && data.statusNote) || 'This is the maintained release plan as of the date shown — not a live deployment feed. A change is only “on production” once it was deployed and verified by hand.'}
          </div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 10, fontSize: 12, color: C.muted }}>
            {((data && data.legend) || []).map(function (lg, i) {
              return (
                <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: C[lg.color] || C.muted }} />{lg.label}
                </span>
              );
            })}
          </div>
        </header>
        <WarehouseBuildsPanel />
        {statusReadable && version && <section aria-label="Last five verified code versions" style={{ background: C.panel, border: '1px solid ' + C.line, borderRadius: 8, padding: '12px 14px' }}>
          <h2 style={{ fontSize: '1.1rem', margin: '0 0 4px' }}>Last five verified code versions</h2>
          {version.reason && <div style={{ color: C.muted }}>No complete version has been verified yet.</div>}
          {version.versions?.length > 0 && version.versions.length < 5 && <div style={{ color: C.muted, fontSize: '.83rem' }}>{version.versions.length} verified {version.versions.length === 1 ? 'version' : 'versions'} recorded so far.</div>}
          {pendingChecks.length > 0 && <div style={{ color: C.muted, marginTop: 6 }}>
            {pendingChecks.length} live {pendingChecks.length === 1 ? 'change still needs' : 'changes still need'} a production check.
            <ul style={{ margin: '5px 0 0', paddingLeft: '1.2em' }}>{pendingChecks.map(function (item) {
              return <li key={item.id}><a style={{ color: C.codex }} href={'#warehouse-change-' + item.id}>{item.title}</a></li>;
            })}</ul>
          </div>}
          {version.versions?.map(function (entry) { return <div key={entry.id} style={{ borderTop: '1px solid ' + C.line, padding: '8px 0' }}>
            <b>Warehouse version #{entry.id}</b> · verified {fmtWhen(entry.at)}
            {entry.by ? ' by ' + entry.by : ''}{entry.isCurrent ? ' · current production' : ''}
            {entry.reason && <div style={{ color: C.muted }}>{entry.reason}</div>}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 7 }}>
              <button disabled={reviewOpen || sending || reviewing} style={btn(entry.restore && canSign ? C.max : C.codex, false)} onClick={function () { openVersionReview(entry); }}>
                {entry.restore && canSign ? 'Review restore to version #' : 'Review version #'}{entry.id}
              </button>
              {entry.restore && canSign && <span style={{ color: C.muted, fontSize: '.83rem' }}>{entry.restore.remaining} code {entry.restore.remaining === 1 ? 'change' : 'changes'} to restore</span>}
            </div>
          </div>; })}
        </section>}
        <div ref={toolbarRef} role="group" aria-label={canSign && statusReadable ? 'Selected Warehouse changes' : 'Change Schedule controls'} style={{ position: 'sticky', top: headerHeight, zIndex: 20, background: C.panel, border: '1px solid ' + C.line, borderRadius: 8, padding: '10px 12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div role="status" style={{ color: data?.workerOnline && statusReadable ? C.prod : C.max }}>
              {statusReadable ? active.length + ' active request' + (active.length === 1 ? '' : 's') + ' · ' + workerLabel : 'Live release status unavailable'}
              <div style={{ color: C.muted, fontSize: 11 }}>{loading ? 'Refreshing status…' : checkedAt && 'Status checked ' + fmtWhen(checkedAt)}</div>
            </div>
            <button type="button" onClick={load} style={btn(C.codex, true)}>Refresh page</button>
          </div>
          {statusReadable && <WindowBar data={data} onDone={load} />}
          {canSign && statusReadable && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
            <b>{selectedIds.length} selected</b>
            {selectionAction === 'go' ? <>
              <button disabled={!selectedIds.length || sending || reviewing || reviewOpen} style={btn(C.prod, true)} onClick={function () { openReview('go'); }}>Review selected deployments</button>
              {rollbackItems.length > 0 && <button disabled={reviewOpen} style={btn(C.max, false)} onClick={function () { switchSelection('rollback'); }}>Select code rollbacks</button>}
            </> : <>
              <button disabled={!selectedIds.length || sending || reviewing || reviewOpen} style={btn(C.max, false)} onClick={function () { openReview('rollback'); }}>Review selected code rollbacks</button>
              <button disabled={reviewOpen} style={btn(C.muted, false)} onClick={function () { switchSelection('go'); }}>Return to deployments</button>
            </>}
            <button disabled={!selectedIds.length || reviewOpen} style={btn(C.muted, false)} onClick={function () { setPicked({}); }}>Clear selection</button>
          </div>}
          {canSign && statusReadable && !selectedIds.length && <div style={{ color: C.muted, marginTop: 5, fontSize: '.82rem' }}>
            {selectionAction === 'go' ? (readyToSelect.length ? 'Select a ready change to review and approve.' : 'No changes are ready for deployment review.') : 'Select deployed changes under Already on production.'}
          </div>}
          {selectedIds.length > 0 && <div style={{ color: C.muted, fontSize: '.82rem', marginTop: 5 }}>
            {selectedIds.map(function (id) { return itemsById.get(id)?.title; }).join(' · ')}
          </div>}
          {data && !canSign && <div style={{ color: C.muted }}>View only. Managing releases requires the NT Warehouse release permission.</div>}
          {data && !data.executionReady && <div style={{ color: C.max }}>Execution database setup is unavailable. Release approvals are paused.</div>}
          {message && !review && <div role="status" style={{ color: C.prod, marginTop: 6 }}>{message}</div>}
        </div>
        {review && <section ref={reviewPanel} role="dialog" tabIndex={-1} aria-label="Review warehouse release" style={{ border: '1px solid ' + C.line, borderRadius: 8, padding: 16 }}>
          <h2>{review.version ? (review.items.length ? 'Restore Warehouse version #' : 'Review Warehouse version #') + review.version.id : review.action === 'go' ? 'Production release review' : 'Confirm selected code rollbacks'}</h2>
          {review.action === 'rollback' && review.items.length > 0 && <p>This restores Warehouse code files from backup and preserves current records.</p>}
          {review.version && <>
            <p>Verified {fmtWhen(review.version.at)}{review.version.by ? ' by ' + review.version.by : ''}.</p>
            {!review.items.length && <p>{reviewedVersion?.reason || (reviewedVersion?.isCurrent ? 'This version is already on production.' : 'A Warehouse release manager can approve a restore when one is available.')}</p>}
            {review.version.builds?.length > 0 && <details open={!review.items.length}>
              <summary>Changes in this verified version</summary>
              <ul>{review.version.builds.map(function (build) { return <li key={build.itemId}>{build.title} · {String(build.sha).slice(0, 7)}</li>; })}</ul>
            </details>}
          </>}
          {review.items.length > 0 && review.version?.restore?.remaining > 1 && <>
            <p>Approve one code change at a time in this order.</p>
            <ol>{review.version.restore.steps?.map(function (step) { return <li key={step.itemId}>{step.title}</li>; })}</ol>
          </>}
          {review.action === 'go' && <p role="status" style={{ color: review.result?.passed ? C.prod : C.max }}>
            {reviewing ? 'Checking the selected changes, staging test evidence and current release state…' :
              review.result?.passed ? 'Review passed. You can approve the selected changes for production.' :
                review.result ? 'Review blocked. See what each change still needs below.' : 'Review incomplete. Run it again to continue.'}
          </p>}
          {review.items.map(function (it) { var s = review.heads[it.id] || {}; return <div key={it.id} style={{ padding: '10px 0', borderTop: '1px solid ' + C.line }}>
            <b>{it.title}</b>
            {review.action === 'go' ? (function () {
              var result = review.result?.results?.find(function (detail) { return detail.id === it.id; });
              return result && <div>
                <div>Build: {result.sha || 'Not prepared'}</div>
                {result.files.length > 0 && <div>Files: {result.files.join(', ')}</div>}
                {result.migrations?.length > 0 && <div>Migrations: {result.migrations.join(', ')}</div>}
                {result.evidence && <div>{result.evidence}</div>}
                {result.steps.length > 0 && <ul>{result.steps.map(function (step) { return <li key={step}>{step}</li>; })}</ul>}
              </div>;
            })() : <div><div>Build: {s.liveBuild || 'No recorded target'}</div><div>Backup: {s.liveBackup || 'Not recorded'}</div>{s.why && <div style={{ color: C.max }}>{s.why}</div>}</div>}
          </div>; })}
          {review.result?.problems?.length > 0 && <ul style={{ color: C.max }}>{review.result.problems.map(function (problem) { return <li key={problem}>{problem}</li>; })}</ul>}
          {review.action === 'go' && review.result?.passed && review.result.results.some(function (r) { return r.dataChange; }) && <p style={{ color: C.data }}>
            Approval includes the listed production database work. The worker checks the prerequisites and backs up the affected data first.
          </p>}
          {review.action === 'go' && review.result?.passed && review.result.results.some(function (r) { return r.writeFreeze; }) && <p>
            After approval, this request waits for its Warehouse maintenance window. The worker keeps writes paused for the production check.
          </p>}
          {review.result?.passed && review.result.waitsForWorker && <p style={{ color: C.max }}>
            The worker that handles these database changes is offline. You can approve now, and the changes will wait in the queue.
          </p>}
          {reviewSelectionChanged && <p role="alert" style={{ color: C.max }}>The release status changed during review. Close this review and check the current status.</p>}
          {message && <div role="alert" style={{ color: C.max }}>{message}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            {review.items.length > 0 && <button disabled={sending || reviewing || reviewBlocked || !canSign} style={btn(C.prod, true)} onClick={confirmReview}>{sending ? 'Queuing...' : review.version ? 'Approve and queue code restore' : review.action === 'go' ? 'Approve and queue deployment' : 'Confirm and queue code rollback'}</button>}
            <button disabled={sending || reviewing} style={btn(C.muted, false)} onClick={function () { setReview(null); setMessage(''); }}>Close</button>
          </div>
        </section>}

        {data && !statusReadable && (
          <div role="alert" style={{ background: 'rgba(248,113,113,.1)', border: '1px solid #7f1d1d', borderRadius: 10, padding: '10px 14px', color: '#fca5a5', fontSize: '.86rem' }}>
            Live release status is unavailable. {data.signoffsError || 'Refresh to check the current deployment status.'}
          </div>
        )}

        {err && (
          <div style={{ background: 'rgba(248,113,113,.1)', border: '1px solid #7f1d1d', borderRadius: 10, padding: '12px 14px', color: '#fca5a5', fontSize: '.88rem' }}>
            {err} Refresh to check the current deployment status.
          </div>
        )}

        {statusReadable && <>
        <section aria-label="Active release requests">
          <h2 style={{ fontSize: '1.1rem', margin: '0 0 10px' }}>Queued and running requests ({active.length})</h2>
          <div style={{ display: 'grid', gap: 10 }}>
            {active.length ? active.map(function (it) { return <Row key={it.id} item={it} sign={signs[it.id]} data={data} onDone={load} />; }) :
              <div style={{ color: C.muted }}>No approved requests waiting or running.</div>}
          </div>
        </section>

        <section aria-label="Upcoming Warehouse changes">
          <h2 style={{ fontSize: '1.1rem', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 9 }}>
            Upcoming Warehouse changes
            <span style={{ font: '700 10px ' + C.mono, padding: '2px 8px', borderRadius: 999, letterSpacing: '.05em', textTransform: 'uppercase', background: 'rgba(242,207,91,.15)', color: C.gold2 }}>{queued.length} items</span>
          </h2>
          {readyToSelect.length > 0 && <section aria-label="Ready to select" style={{ display: 'grid', gap: 8 }}>
            <h3 style={{ fontSize: '.9rem', margin: '5px 0 0' }}>Ready to select</h3>
            {readyToSelect.map(renderUpcoming)}
          </section>}
          {blockedChanges.length > 0 && <section aria-label="Blocked changes" style={{ display: 'grid', gap: 8 }}>
            <h3 style={{ fontSize: '.9rem', margin: '12px 0 0' }}>Blocked changes</h3>
            {blockedChanges.map(renderUpcoming)}
          </section>}
          {!queued.length && <div style={{ color: C.muted, fontSize: '.86rem' }}>{loading ? 'Loading…' : 'No upcoming changes.'}</div>}
        </section>

        <section aria-label="Already on production">
          <h2 style={{ fontSize: '1.1rem', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 9 }}>
            Already on production
            <span style={{ font: '700 10px ' + C.mono, padding: '2px 8px', borderRadius: 999, letterSpacing: '.05em', textTransform: 'uppercase', background: 'rgba(52,211,153,.15)', color: C.prod }}>live</span>
          </h2>
          <p style={{ color: C.muted, fontSize: '.86rem', margin: '0 0 12px' }}>Warehouse changes moved to the live site.</p>
          <div style={{ display: 'grid', gap: 10 }}>
            {live.length ? live.map(function (it, i) { return <Row key={it.id || i} item={it} sign={signs[it.id]} onDone={load} selection={canSign && selectionAction === 'rollback' && signs[it.id]?.canRollback ? 'rollback' : null} selected={picked[it.id]} selectLocked={reviewOpen} onSelect={select} />; })
              : <div style={{ color: C.muted, fontSize: '.86rem' }}>{loading ? 'Loading…' : 'Nothing on production yet.'}</div>}
          </div>
        </section>
        </>}

        {data && <History rows={data.history || []} note={data.signoffsInstalled === false ? 'The history starts once the v55.83-YJ table is installed in the database.' : (data.signoffsError ? 'The history could not be read right now.' : (data.historyComplete === false ? 'Only the most recent part of the history is shown.' : ''))} />}

        <section>
          <h2 style={{ fontSize: '1.1rem', margin: '0 0 8px' }}>How a move happens (and un-happens)</h2>
          <div style={{ background: C.panel, border: '1px solid ' + C.line, borderRadius: 10, padding: '14px 16px' }}>
            <ol style={{ margin: 0, paddingLeft: '1.2rem', color: C.muted, fontSize: '.9rem' }}>
              {((data && data.protocol) || []).map(function (step, i) { return <li key={i} style={{ margin: '5px 0' }}>{step}</li>; })}
            </ol>
            {(data && data.protocolNote) && <p style={{ fontSize: '.82rem', color: C.muted, marginTop: 10 }}>{data.protocolNote}</p>}
            {(data && data.deployAutomation && data.deployAutomation.status === 'needs-ssh-authorized') && (
              <div style={{ marginTop: 12, background: 'rgba(248,163,59,.1)', border: '1px solid #8a5a1a', borderRadius: 8, padding: '10px 12px', fontSize: '.82rem', color: '#f8a33b' }}>
                <b>Deploy automation — needs SSH authorized.</b> {data.deployAutomation.detail}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
