'use client';
// v55.83-TI — 🚚 ORDERS: stage, what is missing, invoice, deposit, the 30-hour deadline, and a report per order (Max, Nov 16 2026).
// Stage (where the order is in the warehouse) is shown APART from readiness (what blocks it). Everything is worked out on the
// server from the Nextrade warehouse + the Hub's own records (lib/order-lifecycle.js); this screen only shows it and records a
// person's decisions (deposit not required, a deposit matched to an order, overrides, a manual close) — each with a reason.
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { useAccountingRefresh } from './CategoryPicker';
import { alertWhenWords } from '../lib/alert-point';
import { pointNow } from '../lib/order-point';
import { orderMessage } from '../lib/order-message'; // v55.83-AKM — a message about this order, its issues already written
import { loadWords, notShippedInTime } from '../lib/order-status-watch';
import { openNewMessage } from './HubChats';
import { whyHere } from './PhoneAlerts'; // v55.83-AKC — the words of the alert that brought the person to an order
import OrderBillsAndCosts from './OrderBillsAndCosts'; // Max 24 Dec — the bills and costs of an order, on the order
import { queueLink, sectionLink, sectionLabel, NOT_SENT_WORDS } from '../lib/order-sections'; // Max 10 Dec — where each item is entered in Nextrade

var INK = '#14202e'; var SUB = '#5b6676'; var LINE = '#dfe3ea'; var BG = '#f6f7f9';
var S = { done: ['#157347', '#e3f4ea'], prog: ['#1f5fbf', '#e6eefb'], wait: ['#a35a00', '#fdf1df'], blocked: ['#b42318', '#fde8e6'], na: ['#6b7380', '#eef0f3'] };
var STAGES = [['pending', 'Order created'], ['preload', 'Pre-load Ready'], ['shipping_in_process', 'Shipping In Process'], ['shipped', 'Shipped'], ['post_loading_documentation', 'Post-loading docs'], ['end_stage', 'End stage'], ['closed', 'Closed']];
var STATUS_WORDS = { done: 'Completed', missing: 'Missing', waiting: 'Waiting', na: 'Not applicable', untracked: 'Not tracked yet' }; // UU
var INV_KEY = { current: 'done', in_approval: 'wait', draft_only: 'wait', awaiting: 'na', po_so_only: 'blocked', cancelled_only: 'blocked', missing_overdue: 'blocked' };
var INV_WORDS = { current: 'Current', in_approval: 'In approval', draft_only: 'Draft only', awaiting: 'Awaiting invoice', po_so_only: 'In P.O./S.O. only', cancelled_only: 'Cancelled only', missing_overdue: 'Missing — overdue' };
var DEP_KEY = { received: 'done', partial: 'blocked', not_received: 'blocked', not_required: 'na', unknown: 'wait', cancelled: 'na' };
var DEP_WORDS = { received: 'Received', partial: 'Partly received', not_received: 'Not received', not_required: 'Not required', unknown: 'Amount not set', cancelled: 'Cancelled' };
var DL_WORDS = { on_track: 'on track', due_soon: 'deadline soon', missed: '30-h deadline missed', overdue_unshipped: 'scheduled time passed', short_notice: 'short notice', reached: 'reached in time', reached_late: 'reached late', shipped: 'shipped', no_schedule: 'no load date/time', not_applicable: '' };
function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function nd(d) { var m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/); if (!m) { return d || '—'; } var h = m[4] ? ' ' + ((+m[4] % 12) || 12) + ':' + m[5] + (+m[4] < 12 ? ' AM' : ' PM') : ''; return MON[+m[2] - 1] + ' ' + (+m[3]) + h; }
function when(iso) { if (!iso) { return 'never'; } try { return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)); } catch (e) { return String(iso); } }
function Pill(p) { var c = S[p.k] || S.na; return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap" style={{ color: c[0], background: c[1] }}><span style={{ width: 6, height: 6, borderRadius: 9, background: c[0] }} />{p.children}</span>; }
function Btn(p) { return <button type="button" onClick={p.onClick} disabled={p.disabled} className="px-2.5 py-1 rounded-lg text-[11px] font-bold" style={Object.assign({ background: p.dark ? INK : '#ffffff', color: p.dark ? '#ffffff' : INK, border: '1px solid ' + (p.dark ? INK : LINE), opacity: p.disabled ? 0.5 : 1 }, p.style || {})}>{p.children}</button>; }

// Max 10 Dec 2026 — "what stage it's in, what items are missing, or it's looking for ... where it is and where it should be". The row
// and the order report say: Now → Next, and the FULL list that next move needs (green ✓ done, yellow ✗ missing, grey ? not sent to the
// Hub), each with the Nextrade section it is entered in — a link that opens the order in Nextrade at that section. Gaps in an earlier
// section that will stop a later stage, and what the Hub's own checklist still counts as open, are listed apart. Worked out on the
// server (lib/order-next-move.js, the warehouse's own stage rule); this only shows it.
var MARK = { done: ['✓', '#157347', '#ffffff', 'done'], na: ['N/A', '#4b5563', '#ffffff', 'not applicable'], missing: ['✗', '#facc15', '#111111', 'missing'],
  answered: ['✗', '#facc15', '#111111', 'not done'], untracked: ['✗', '#facc15', '#111111', 'not tracked on this warehouse copy'], not_sent: ['?', '#d1d5db', '#111111', 'not sent to the Hub'] };
function Mark(p) { var m = MARK[p.s] || MARK.missing; return <span title={m[3]} aria-label={m[3]} style={{ display: 'inline-block', flex: '0 0 auto', minWidth: 20, padding: '0 3px', marginRight: 6, textAlign: 'center', fontSize: 10, fontWeight: 900, lineHeight: '16px', background: m[1], color: m[2] }}>{m[0]}</span>; }
function SecLink(p) {
  var href = sectionLink(p.link, p.section); var words = sectionLabel(p.section);
  return href ? <a href={href} target="_blank" rel="noreferrer" data-section-link={p.section} style={{ color: '#0f5c8c', fontWeight: 700, textDecoration: 'underline' }} title={'Opens the order in Nextrade at ' + words}>{words + ' ↗'}</a> : <b>{words}</b>;
}
// Use the server's timing decision, including uncertainty. Dates without times
// are local calendar days. Only instants should be converted to New York time.
var TIMING = {
  pending: ['wait', 'Pending'], overdue: ['blocked', 'Overdue'], on_time: ['done', 'On time'],
  late: ['blocked', 'Late'], review: ['wait', 'Check timing'], na: ['na', 'N/A'],
  unverified: ['na', 'Shipment unverified']
};
var DOC_QUEUE = ['overdue', 'pending', 'late'];
var stampET = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
var shortET = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function recordedAt(iso, compact) {
  var ms = iso && Date.parse(iso);
  return Number.isFinite(ms) ? (compact ? shortET.format(ms) + ' ET' : stampET.format(ms)) : 'Unavailable';
}
function docsDue(r) { return !!r.client_docs && DOC_QUEUE.indexOf(r.client_docs.state) >= 0; }
function AmericaMatch({match}) {
  if (!match) return null;
  var label = {matched:'Invoice matched',missing:'No matching invoice',duplicate:'Duplicate reference · check',review:'Check invoice link'}[match.state];
  return <div style={{fontSize:11,fontWeight:700,color:match.state==='matched'?'#126445':'#92400e',marginTop:4}}>
    {match.invoice}<br/>{label}
  </div>;
}
function TimingPill(p) {
  var info = TIMING[p.state] || TIMING.review;
  return <Pill k={info[0]}>{(p.label ? p.label + ' · ' : '') + info[1]}</Pill>;
}
function DocsSummary(p) {
  var d = p.docs;
  if (!d) return null;
  return <div className="grid gap-0.5 justify-items-start mt-1" data-client-docs={d.state}>
    <TimingPill label="Client docs" state={d.state} />
    {d.due_at && d.state !== 'na' && <span style={{ color: SUB }}>{'Due ' + recordedAt(d.due_at, true)}</span>}
  </div>;
}
function ShipmentFollowUp(p) {
  var d = p.row.client_docs, s = p.row.ship_day, link = p.row.links && p.row.links.nextrade;
  if (!d && !s) return null;
  var answer = d && ({ yes: 'Yes · marked sent', no: 'No', na: 'N/A' }[d.value] || (d.state === 'review' ? 'Checklist answer unavailable' : 'No answer recorded'));
  return <div className="grid gap-2 text-[12px]" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 330px), 1fr))' }}>
    {d && <section className="rounded-lg p-3 grid gap-1.5 content-start" {...partOf(p.parts, 'docs', { border: '1px solid ' + LINE })}><PartWord parts={p.parts} name="docs" />
      <div className="flex flex-wrap gap-2 items-center"><b>Client documents</b><TimingPill state={d.state} /><span style={{ color: SUB }}>{'Owner · ' + (d.owner || 'Unassigned')}</span></div>
      <div><SecLink link={link} section="post_loading_documentation" /> → Customer Email and all paperwork completed</div>
      <div><b>{answer}</b>{d.value === 'yes' && ' · The checklist does not verify delivery to the client’s inbox.'}</div>
      <div>{'Recorded as Shipped · ' + recordedAt(d.shipped_at)}</div>
      {d.state !== 'na' && <div style={{ fontWeight: 700 }}>{'Due 48 hours after the Shipped update · ' + recordedAt(d.due_at)}</div>}
      {(d.proven_by || d.marked_at) && <div>{'Confirmed by · ' + recordedAt(d.proven_by || d.marked_at)}</div>}
      {d.state === 'review' && <div style={{ color: S.wait[0] }}>The timing is uncertain. Review the order history before grading.</div>}
      {d.state === 'unverified' && <div style={{ color: SUB }}>The Hub cannot verify the shipment time. The 48-hour check is unscored.</div>}
    </section>}
    {s && <section className="rounded-lg p-3 grid gap-1.5 content-start" {...partOf(p.parts, 'ship', { border: '1px solid ' + LINE })}><PartWord parts={p.parts} name="ship" />
      <div className="flex flex-wrap gap-2 items-center"><b>Shipped update</b><TimingPill state={s.state} /><span style={{ color: SUB }}>{'Owner · ' + (s.owner || 'Unassigned')}</span></div>
      <div>Update <SecLink link={link} section="shipped" /> on the day the order is loaded.</div>
      <div>{s.date ? (s.state === 'pending' ? 'Scheduled load day · ' : 'Recorded load day · ') + nd(s.date) + ', ' + s.date.slice(0, 4) : 'Actual load day unavailable'}</div>
      <div>{'Recorded as Shipped · ' + recordedAt(s.marked_at)}</div>
      {s.state === 'review' && <div style={{ color: S.wait[0] }}>Review only. The Hub cannot verify same-day timing.</div>}
    </section>}
  </div>;
}
function itemTail(it) {
  if (it.state === 'answered') { return ' — answered “' + it.answer + '”' + (it.why ? ' — ' + it.why : ''); }
  return it.why && it.state !== 'done' ? ' — ' + it.why : '';
}
export function NextMove(p) {
  var m = p.m; var link = p.link;
  if (!m) { return null; }
  if (!m.next) { return <div data-next-move="none"><b>{'Now: ' + m.now.label}</b>{m.note && <div style={{ color: SUB }}>{m.note}</div>}</div>; }
  var own = m.next.section;
  var listed = m.needs.filter(function (it) { return it.state !== 'not_sent'; });
  var notSent = m.needs.filter(function (it) { return it.state === 'not_sent'; });
  function line(it, here) {
    return <li key={it.key} data-next-item={it.key} data-state={it.state} style={{ listStyle: 'none', display: 'flex', alignItems: 'flex-start', margin: '2px 0' }}><Mark s={it.state} />
      <span>{it.label}<span style={{ color: SUB }}>{itemTail(it)}</span>{it.section !== here && (it.section === 'hub' ? <span style={{ color: SUB }}>{' — in the Hub'}</span> : <span style={{ color: SUB }}>{' — enter in '}<SecLink link={link} section={it.section} /></span>)}</span></li>;
  }
  var head = { fontWeight: 800, color: '#8a5a00', marginTop: 4 };
  return <div data-next-move={m.next.stage} style={{ color: INK }}>
    <div style={{ fontWeight: 800, fontSize: 12 }}>{'Now: ' + m.now.label}<span style={{ color: SUB }}>{' → '}</span>{'Next: ' + m.next.label}</div>
    <div style={{ color: SUB }}>{m.counts.done + ' of ' + (m.counts.done + m.counts.open) + ' done'}{!m.canada_domestic && <> · entered in Nextrade → <SecLink link={link} section={own} /></>}</div>
    {m.next.stage === 'closed' && !m.canada_domestic && <div style={{ color: SUB }}>Checkmarks show completed Warehouse entries. This checklist does not verify bank payments.</div>}
    {m.canada_domestic && <div data-next-canada="1" style={{ fontWeight: 800, color: INK }}>Canada domestic inland order · Ship directly to the customer and issue the KTC invoice in the Hub. No deposit or export paperwork required.</div>}
    <ul style={{ margin: '2px 0 0', padding: 0 }}>{listed.map(function (it) { return line(it, own); })}</ul>
    {notSent.length > 0 && <div data-next-not-sent={notSent.length} style={{ display: 'flex', alignItems: 'flex-start', margin: '2px 0' }}><Mark s="not_sent" /><span>{notSent.length + ' order-detail field' + (notSent.length === 1 ? '' : 's') + ' — ' + NOT_SENT_WORDS + ' ('}<SecLink link={link} section="order_details" />{'): ' + notSent.map(function (it) { return it.label; }).join(' · ')}</span></div>}
    {m.blocks_later.map(function (b) { return <div key={b.stage} data-next-blocks={b.stage}><div style={head}>{'Will block ' + b.label + ':'}</div><ul style={{ margin: 0, padding: 0 }}>{b.items.map(function (it) { return line(it, null); })}</ul></div>; })}
    {m.earlier_open.length > 0 && <div data-next-earlier={m.earlier_open.length}><div style={head}>Left open in stages already reached — the Hub will not close the order until done:</div><ul style={{ margin: 0, padding: 0 }}>{m.earlier_open.map(function (it) { return line(it, null); })}</ul></div>}
    {m.hub_close.length > 0 && <div data-next-hub-close={m.hub_close.length}><div style={head}>Hub automatic close checks · Vendor bills can follow Warehouse close</div><ul style={{ margin: 0, padding: 0 }}>{m.hub_close.map(function (h, i) { return <li key={i} style={{ listStyle: 'none', display: 'flex', alignItems: 'flex-start', margin: '2px 0' }}><Mark s="missing" /><span>{h}</span></li>; })}</ul></div>}
  </div>;
}

var REVIEW_WORDS = { open: 'Open', corrected: 'Corrected', invoice_created: 'Invoice created', non_issue: 'No issue', linked: 'Invoice linked' };
function reviewWords(review) {
  if (!review) { return 'Open'; }
  return (review.completed && review.choice !== 'linked' ? 'Confirmed · ' : '') + REVIEW_WORDS[review.choice];
}
function InvoiceReview(p) {
  var [editing, setEditing] = useState(false);
  var [note, setNote] = useState('');
  var [saving, setSaving] = useState(false);
  useEffect(function () {
    if (!p.onEditing) { return undefined; }
    p.onEditing(editing);
    return function () { p.onEditing(false); };
  }, [editing, p.shownIn]); // eslint-disable-line
  var r = p.review;
  if (!r) { return null; }
  var fromArchive = r.origin === 'orders_archive';
  function save(choice) {
    setSaving(true);
    p.onSave(choice, note).then(function (ok) {
      if (ok) { setEditing(false); setNote(''); }
    }).finally(function () { setSaving(false); });
  }
  return <div className="mt-1 grid gap-1 justify-items-start">
    <Pill k={r.completed ? 'done' : 'wait'}>{reviewWords(r)}</Pill>
    {r.invoice_unlinked && <div style={{ color: S.wait[0] }}>The invoice is no longer linked. Review it again.</div>}
    {(r.by || r.at) && <div style={{ color: SUB }}>{[r.by, r.at && when(r.at)].filter(Boolean).join(' · ')}</div>}
    {r.note && <div className="break-words" style={{ color: SUB, maxWidth: 230 }}>{r.note}</div>}
    {p.canManage && !editing && <Btn disabled={p.busy} onClick={function () { setNote(''); setEditing(true); }}>{r.completed ? 'Change invoice review' : 'Review invoice issue'}</Btn>}
    {p.canManage && editing && <div className="grid gap-1 p-1.5 rounded-lg" style={{ border: '1px solid ' + LINE, background: '#fbfcfd' }}>
      {fromArchive && <span style={{ color: SUB }}>Putting this back also restores the order from the Orders archive.</span>}
      <input aria-label="Invoice review note" value={note} maxLength={1000} onChange={function (e) { setNote(e.target.value); }} placeholder="Note (optional)" className="px-1.5 py-1 rounded text-[11px] nt-light" style={{ border: '1px solid ' + LINE, background: '#ffffff', color: INK }} />
      <div className="flex gap-1 flex-wrap">
        {(!fromArchive ? ['corrected', 'invoice_created', 'non_issue'] : []).map(function (choice) {
          return <Btn key={choice} disabled={saving || p.busy || (choice === 'invoice_created' && !r.linked)} onClick={function () { save(choice); }}>{REVIEW_WORDS[choice]}</Btn>;
        })}
        {r.completed && <Btn disabled={saving || p.busy} onClick={function () { save('open'); }}>{fromArchive ? 'Put order back' : 'Reopen invoice review'}</Btn>}
        <Btn disabled={saving} onClick={function () { setEditing(false); }}>Cancel</Btn>
      </div>
      {!fromArchive && !r.linked && <span style={{ color: SUB }}>Save the invoice with this Release Number to enable Invoice created.</span>}
    </div>}
  </div>;
}

// v55.83-AJN (Max: the screens update by themselves) — at most one background read a minute: each one asks the live warehouse again
var QUIET_GAP_MS = 60000;
var LOOK_AGAIN_MS = 2000; // behind another screen: look every 2 seconds whether it is back in view (asks nobody anything)
var READ_ACTIONS = { report: true, order: true, reconcile: true, deposit_candidates: true };
export default function OrderMonitorTab(props) {
  var userProfile = props.userProfile; var toast = props.toast || { success: function () {}, error: function () {} };
  var s1 = useState(null); var data = s1[0]; var setData = s1[1];
  var s2 = useState(false); var busy = s2[0]; var setBusy = s2[1];
  var s3 = useState(''); var err = s3[0]; var setErr = s3[1];
  var s4 = useState('all'); var filter = s4[0]; var setFilter = s4[1];
  var s5 = useState(''); var q = s5[0]; var setQ = s5[1];
  var s6 = useState(null); var openId = s6[0]; var setOpenId = s6[1];
  var s7 = useState(null); var rep = s7[0]; var setRep = s7[1];
  var s8 = useState({}); var form = s8[0]; var setForm = s8[1];
  var s9 = useState(false); var showSet = s9[0]; var setShowSet = s9[1];
  var s10 = useState('orders'); var view = s10[0]; var setView = s10[1]; // v55.83-TM — 'orders' | 'recon'
  var [reconRefresh, setReconRefresh] = useState(0);
  var s11 = useState(null); var archF = s11[0]; var setArchF = s11[1]; // v55.83-UC — { id, choice, note }: the row being marked Non issue / Corrected
  var s12 = useState(null); var backF = s12[0]; var setBackF = s12[1]; // v55.83-UC — { id, note }: the archived row being put back
  var [sortBy, setSortBy] = useState({ column: -1, direction: 1 });
  const orderRead = useRef(0);
  const listRead = useRef({ asked: 0, shown: 0 }); // the newest request wins, whichever answer comes last
  const repRead = useRef({ asked: 0, shown: 0 });  // the same for the open order
  const writes = useRef(0);                        // moves with every save made here: a background answer from before it is read again
  // newest = the last order change this screen has heard of; list, report = up to which change each of the two has been read
  const sync = useRef({ newest: '', list: '', report: '', source: null, failed: '', running: false, at: 0, timer: null, stop: false });
  const openForms = useRef({});                     // rows with an invoice review being written → the filter they are open in
  const screen = useRef(null);
  const openRep = useRef(null); openRep.current = openId && rep;
  const orderFocus = props.deepLink?.order;
  // v55.83-AKC — Max 25 Dec 2026, on an order opened from a phone alert: "it's just confusing because the top part shows all these other
  // orders ... it should focus on the bottom part only that's specific to that alert". An order opened from an alert, a link or the work
  // feed is shown alone, with why the person is here; "See all orders" brings the list.
  const [solo, setSolo] = useState(null);
  const alone = !!solo && Number(openId) === solo;
  const soloSeen = useRef(null);
  const why = alone ? whyHere('/?order=' + solo) : null;
  const point = why && rep?.report ? pointNow(why.point, rep.report) : null; // what the alert asks, as the order is now
  const [checking, setChecking] = useState(false);

  // v55.83-AKM — Messages opens beside this page on a new conversation: the shipment as its subject, "Please advise on this matter." and the
  // issues in the words. Both can be changed; nothing is sent before the person ticks who it is for and presses Start.
  function sendMessage() {
    var r = rep && rep.report; if (!r) { return; }
    openNewMessage(orderMessage({ report: r, point: point, when: why && !why.from ? alertWhenWords(why.body) : '', load: loadWords(r.scheduled), late: notShippedInTime(r, Date.now()) }));
  }

  function call(payload) {
    return supabase.auth.getSession().then(function (sres) {
      var token = sres && sres.data && sres.data.session ? sres.data.session.access_token : '';
      // v55.83-TO — one request id per click for the actions that write money / close an order (a retry never does it twice)
      var rid = (payload && (payload.action === 'link_deposit' || payload.action === 'close_order' || payload.action === 'archive_row') && !payload.request_id) ? { request_id: 'om-' + Date.now().toString(36) + Math.random().toString(36).substring(2, 10) } : {};
      if (!READ_ACTIONS[payload.action]) { writes.current++; }
      return fetch('/api/accounting/order-monitor', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(Object.assign({ user_id: userProfile && userProfile.id }, rid, payload)) });
    }).then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }; }); })
      .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; })
      .then(function (j) { if (!READ_ACTIONS[payload.action]) { writes.current++; } return j; });
  }
  function heard(at) { if (at && at > sync.current.newest) { sync.current.newest = at; } }
  function showList(n, j) {
    if (n < listRead.current.shown) { return; }
    listRead.current.shown = n;
    sync.current.list = j.as_of || '';
    sync.current.source = j.source;
    heard(j.as_of);
    setData(j);
  }
  function showReport(result) {
    sync.current.report = result.as_of || '';
    heard(result.as_of);
    setRep(result);
  }
  // UC (Codex QA 12:05) — load() returns the fresh report (or null when it could not be read), so callers can wait for it
  function load() { var n = ++listRead.current.asked; setBusy(true); setErr(''); return call({ action: 'report' }).then(function (j) { if (j && j.ok) { showList(n, j); return j; } setErr((j && j.error) || 'Could not load the orders.'); return null; }).finally(function () { setBusy(false); }); }
  function openOrder(id, expected) {
    const request = ++orderRead.current;
    setOpenId(id);
    setRep(null);
    openRep.current = null;
    setForm({});
    call({ action: 'order', order_id: id }).then(result => {
      if (request !== orderRead.current) return;
      const changed = expected && (result?.source !== expected.source || Number(result?.report?.id) !== id ||
        String(result?.report?.release_number || '').trim() !== expected.release);
      if (result?.ok && !changed) {
        showReport(result);
      } else {
        setErr(result?.error || (changed ? 'The Warehouse order or source changed. Return to the Work Feed and refresh.' : 'Could not load the order.'));
        setOpenId(null);
      }
    });
  }
  // The open order is read again without closing it: what somebody is typing in it stays. The answer is used only while the same order is
  // still open, from the same warehouse copy, and never over a newer answer.
  function rereadReport() {
    const open = openRep.current;
    if (!open) { return Promise.resolve(); }
    const request = orderRead.current;
    const saves = writes.current;
    const n = ++repRead.current.asked;
    return call({ action: 'order', order_id: open.report.id }).then(result => {
      if (sync.current.stop || request !== orderRead.current || n < repRead.current.shown) { return; }
      if (saves !== writes.current) { return rereadReport(); }
      if (result?.ok && result.source === open.source && Number(result.report?.id) === Number(open.report.id)) {
        repRead.current.shown = n;
        showReport(result);
      } else {
        setErr(result?.error || 'the open order could not be read again');
      }
    });
  }
  function rereadList() {
    const n = ++listRead.current.asked;
    const saves = writes.current;
    const source = sync.current.source;
    return call({ action: 'report' }).then(j => {
      if (sync.current.stop || n < listRead.current.shown) { return; }
      if (saves !== writes.current) { return rereadList(); }
      if (!j?.ok || j.source !== source) {
        setErr(j?.ok ? 'the Hub now reads another warehouse copy' : (j?.error || 'Could not load the orders.'));
        return;
      }
      showList(n, j);
      setErr('');
    });
  }
  // A match, an undo or another change made on a different screen (or by a colleague): whichever of the two is behind it, the list or the
  // open order, is read again in the background. Nothing is greyed out and no form is closed. Behind another screen it waits until it is
  // in view again. A read that fails is not repeated for the same change: the screen says so, and ↻ Refresh or the next change reads again.
  function catchUp() {
    const st = sync.current;
    const listBehind = () => st.list < st.newest;
    const reportBehind = () => !!openRep.current && st.report < st.newest;
    // v55.83-AKM — the first list is still on its way: there is no copy yet to compare with. An open order that came before it made this read
    // the list a second time, and that answer was then called "another warehouse copy" (Max 26 Dec 2026, on his phone).
    if (st.stop || st.running || st.source === null) { return; }
    clearTimeout(st.timer);
    if (st.failed === st.newest || !(listBehind() || reportBehind())) { return; }
    const away = document.visibilityState === 'hidden' || (screen.current && !screen.current.getClientRects().length);
    const wait = away ? LOOK_AGAIN_MS : st.at + QUIET_GAP_MS - Date.now();
    if (wait > 0) { st.timer = setTimeout(catchUp, wait); return; }
    const change = st.newest;
    st.running = true;
    st.at = Date.now();
    (listBehind() ? rereadList() : Promise.resolve()).then(() => {
      if (st.list < change) { st.failed = change; return; }
      if (!reportBehind()) { return; }
      const request = orderRead.current;
      return rereadReport().then(() => { if (request === orderRead.current && st.report < change) { st.failed = change; } });
    }).finally(() => {
      st.running = false;
      catchUp();
    });
  }
  useAccountingRefresh(at => { heard(at); catchUp(); }, !!data && !busy, 'orders');
  useEffect(catchUp, [data, rep]); // eslint-disable-line react-hooks/exhaustive-deps -- an answer that was already old when it came
  useEffect(() => {
    const st = sync.current;
    st.stop = false;
    return () => { st.stop = true; clearTimeout(st.timer); };
  }, []);
  useEffect(function () {
    load();
    if (orderFocus?.id) {
      setSolo(Number(orderFocus.id));
      openOrder(Number(orderFocus.id), orderFocus);
    } else {
      try { var m = String(window.location.search || '').match(/[?&]order=(\d+)/); if (m) { setSolo(Number(m[1])); openOrder(Number(m[1])); } } catch (e) { /* no deep link */ }
    }
    return () => { orderRead.current++; };
  }, []); // eslint-disable-line
  useEffect(() => {
    if (orderFocus?.id && data && rep && Number(rep.report?.id) === Number(orderFocus.id)) {
      const costs = orderFocus.section === 'bills' && document.getElementById('nt-order-costs');
      if (costs || !alone) { (costs || document.getElementById('nt-order-report'))?.scrollIntoView({ block: 'start' }); }
    }
  }, [orderFocus, data, rep]); // eslint-disable-line react-hooks/exhaustive-deps
  // the order alone starts at the top of the page, once
  useEffect(() => {
    if (!alone || !data || soloSeen.current === solo) { return; }
    soloSeen.current = solo;
    if (orderFocus?.section !== 'bills') { try { window.scrollTo(0, 0); } catch (e) { /* it stays where it is */ } }
  }, [alone, data, solo]); // eslint-disable-line react-hooks/exhaustive-deps
  // v55.83-TM (Max, Nov 17: "links should lead to something to fix it") — open an invoice in the editor / start a new one
  function openInvoice(id) { try { window.__ntOpenInvoiceEdit = id; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: id })); } catch (e) {} if (props.onGo) { props.onGo('invoices'); } }
  function newInvoice() { if (props.onGo) { props.onGo('invoices'); } else { toast.error('Open Accounting → Invoices → + New invoice.'); } }
  function copyRelease(ids) { setBusy(true); return call({ action: 'copy_release_from_po', invoice_ids: ids }).then(function (j) { if (j && j.ok) { toast.success((j.copied.length ? 'Release Number filled on ' + j.copied.join(', ') + '.' : 'Nothing copied.') + (j.skipped.length ? ' Skipped: ' + j.skipped.map(function (x) { return x.number + ' (' + x.why + ')'; }).join('; ') : '')); load(); return true; } toast.error((j && j.error) || 'Not saved.'); return false; }).finally(function () { setBusy(false); }); }
  // v55.83-UC (Max, Nov 18) — "Non issue" / "Corrected": the row leaves the report (and the counts at the top) at once and goes to
  // the archive; nothing is deleted. "Put back" returns it. The screen updates straight away; ↻ Refresh re-reads everything.
  var ARCH_WORDS = { non_issue: 'Non issue', corrected: 'Corrected' };
  // UC (Codex QA) — one click id per Archive form: a retry after a lost answer sends the SAME id (the server answers the saved entry);
  // changing the note or the choice makes a new id
  function newRid() { return 'om-arch-' + Date.now().toString(36) + Math.random().toString(36).substring(2, 10); }
  function archiveRow(r, choice, note, rid) {
    var snap = { customer: r.customer, country: r.country, stage_label: r.stage_label, readiness: r.readiness && r.readiness.words, invoice: INV_WORDS[r.invoice.state] || r.invoice.state, deposit: DEP_WORDS[r.deposit.status] || r.deposit.status, shipped_date: r.shipped_date, scheduled: r.scheduled, next_action: r.next_action, outstanding: r.outstanding };
    setBusy(true);
    return call({ action: 'archive_row', source: data.source, order_id: r.id, release_number: r.release_number, choice: choice, note: note || '', snapshot: snap, request_id: rid }).then(function (j) {
      if (!(j && j.ok)) { toast.error((j && j.error) || 'Not archived.'); return false; }
      setArchF(null);
      if (j.audit_warning) { toast.error(j.audit_warning); }
      if (j.already_recorded) {
        // UC (Codex QA 16:25, P2) — a retried click: say what the SAVED earlier click did (and whether it was put back since), then
        // say where the order is NOW only from the re-read report; never claim it is archived when someone has put it back
        var lblR = j.release_number || r.release_number || ('Order ' + r.id);
        var saidR = j.restored_at ? lblR + ': your earlier click had been saved, but the row was put back since — this retry did NOT archive it again.' : lblR + ': your earlier click had already been saved — nothing new was archived.';
        return load().then(function (fresh) {
          if (!fresh) { toast.error(saidR + ' The report could not be read again — press ↻ Refresh; the list and the counts may be out of date.'); return true; }
          var inArch = (fresh.archived || []).some(function (x) { return Number(x.archive.order_id) === Number(r.id); });
          var onRep = (fresh.rows || []).some(function (x) { return Number(x.id) === Number(r.id); });
          toast.success(saidR + (inArch ? ' It is in the archive now.' : (onRep ? ' It is on the report now.' : ' It is not on the open list now.')));
          return true;
        });
      }
      setData(function (d) { if (!d) { return d; } var entry = { archive: { id: j.id, order_id: r.id, release_number: j.release_number || r.release_number, choice: choice, choice_words: ARCH_WORDS[choice], note: note || null, archived_at: j.archived_at || new Date().toISOString(), by_name: j.by_name || (userProfile && (userProfile.name || userProfile.email)) || 'you', snapshot: snap }, row: r, warehouse_status: null };
        entry.row = Object.assign({}, r, { invoice_review: { choice: choice, completed: true, origin: 'orders_archive', archive_id: j.id, note: j.note, by: j.by_name, at: j.archived_at } });
        return Object.assign({}, d, { rows: (d.rows || []).filter(function (x) { return x.id !== r.id; }), archived: [entry].concat((d.archived || []).filter(function (a) { return a.archive.order_id !== r.id; })) }); });
      if (openId === r.id) { setOpenId(null); setRep(null); }
      toast.success((r.release_number || 'Order ' + r.id) + ' · ' + ARCH_WORDS[choice] + ' · saved to the ' + (data.source === 'nextrade-live' ? 'live' : 'staging') + ' warehouse archive.');
      return true;
    }).finally(function () { setBusy(false); });
  }
  function putBack(a, note, source) {
    setBusy(true);
    return call({ action: 'unarchive_row', id: a.archive.id, source: source || data.source, note: note || '' }).then(function (j) {
      if (!(j && j.ok)) { toast.error((j && j.error) || 'Not put back.'); return false; }
      setBackF(null);
      // UC (Codex QA 12:05) — the entry left the archive (the server said so); whether the order is back on the OPEN report, and the
      // counts, are only stated after the report is read again — never from the copy cached when the archive list was loaded
      setData(function (d) { if (!d) { return d; } return Object.assign({}, d, { archived: (d.archived || []).filter(function (x) { return x.archive.id !== a.archive.id; }) }); });
      if (openId && Number(openId) === Number(a.archive.order_id)) { openOrder(openId); } else { rereadReport(); }
      if (j.audit_warning) { toast.error(j.audit_warning); }
      var label = a.archive.release_number || ('Order ' + a.archive.order_id);
      return load().then(function (fresh) {
        if (!fresh) { toast.error(label + ' was put back, but the report could not be read again — press ↻ Refresh; the list and the counts may be out of date.'); return true; }
        var onReport = (fresh.rows || []).some(function (x) { return Number(x.id) === Number(a.archive.order_id); });
        toast.success(label + (onReport ? ' is back on the report.' : ' left the archive. It is not on the open list: the warehouse shows it closed, cancelled or no longer listed.'));
        return true;
      });
    }).finally(function () { setBusy(false); });
  }
  function saveInvoiceReview(r, section, source, choice, note) {
    var review = r.invoice_review;
    var id = section === 'main' && r.id != null ? r.id : r.order_id;
    if (review.origin === 'orders_archive') {
      return putBack({ archive: { id: review.archive_id, order_id: id, release_number: r.release_number } }, note, source).then(function (ok) {
        return ok ? { reload: true } : null;
      });
    }
    setBusy(true);
    return call({ action: 'set_invoice_review', source: source, section: section, order_id: id, release_number: r.release_number,
      choice: choice, note: note, revision: review.revision || null }).then(function (j) {
      if (!(j && j.ok)) { toast.error((j && j.error) || 'The invoice review could not be saved.'); return null; }
      function update(row) {
        return row && Number(row.id) === Number(id) && row.release_number === r.release_number
          ? Object.assign({}, row, { invoice_review: j.invoice_review }) : row;
      }
      if (section === 'main') {
        setData(function (d) { return d && d.source === source ? Object.assign({}, d, { rows: (d.rows || []).map(update) }) : d; });
        setRep(function (j) { return j && j.source === source ? Object.assign({}, j, { report: update(j.report) }) : j; });
      }
      toast.success((r.release_number || 'Order ' + id) + ' · ' + (choice === 'open' ? 'Invoice review reopened' : reviewWords(j.invoice_review)));
      return j;
    }).finally(function () { setBusy(false); });
  }
  function act(payload, okMsg) { setBusy(true); return call(payload).then(function (j) { if (j && j.ok) { toast.success(okMsg); setForm({}); if (openId) { openOrder(openId); } load(); return true; } toast.error((j && j.error) || 'It did not go through.'); return false; }).finally(function () { setBusy(false); }); }

  if (!data) { return <div className="rounded-xl p-4" style={{ background: '#ffffff', border: '1px solid ' + LINE, color: INK }}>{err ? <div className="text-[12px] font-bold" style={{ color: '#b42318' }}>{'⛔ ' + err}</div> : <div className="text-[12px]" style={{ color: SUB }}>Reading the warehouse and the Hub…</div>}</div>; }

  var rows = data.rows || [];
  var archivedAll = data.archived || []; // v55.83-UC — rows marked Non issue / Corrected (not in `rows`, so not in any count above)
  var invoiceCompleted = rows.concat(archivedAll.map(function (a) { return a.row; }).filter(Boolean)).filter(function (r) { return r.invoice_review && r.invoice_review.completed; });
  var canArchive = !!(data.can_manage && data.archive_ready);
  var FILTERS = [['all', 'All open'], ['deadline', 'Deadline'], ['client_docs', 'Client documents due/late · ' + rows.filter(docsDue).length], ['invoice', 'Invoice problems'], ['invoice_completed', 'Invoice completed · ' + invoiceCompleted.length], ['deposit', 'Deposit'], ['shipped', 'Shipped — outstanding'], ['close', 'Ready to close'], ['archived', '🗄 Archived · ' + archivedAll.length]];
  var tq = q.trim().toLowerCase();
  var archShown = archivedAll.filter(function (a) { var x = a.archive; var sn = x.snapshot || {}; return !tq || (String(x.release_number || '') + ' ' + x.order_id + ' ' + (sn.customer || '') + ' ' + (sn.country || '') + ' ' + (x.note || '') + ' ' + x.by_name + ' ' + x.choice_words).toLowerCase().indexOf(tq) >= 0; });
  // a row whose note is being written stays in this list, also when a background read says it no longer belongs here
  function writing(r) { return openForms.current[r.id] === filter || (archF && archF.id === r.id && archF.shownIn === filter); }
  // A summary button and its results must use the same rule. Keep the broader investigation filters below.
  var cards = [
    ['due_now', '30-hour deadline missed or due', 'blocked', function (r) { return ['missed','overdue_unshipped','due_soon','short_notice'].includes(r.deadline.state); }],
    ['missing_invoice', 'Shipped — missing invoice', 'blocked', function (r) { return r.invoice.state === 'missing_overdue' && !(r.invoice_review?.completed && !r.invoice_review.linked); }],
    ['blocked_deposit', 'Waiting for deposit — blocked', 'wait', function (r) { return r.deposit.blocked && !r.shipped_date && !['shipped', 'post_loading_documentation', 'end_stage', 'closed'].includes(r.stage); }],
    ['shipped', 'Shipped — outstanding requirements', 'wait', function (r) { return r.shipped_outstanding; }],
    ['close', 'Ready to close', 'done', function (r) { return r.closable; }]
  ];
  var selectedCard = cards.find(function (c) { return c[0] === filter; });
  function fits(r) {
    if (selectedCard) return selectedCard[3](r);
    if (filter === 'client_docs' && !docsDue(r)) { return false; }
    if (filter === 'deadline' && ['missed', 'overdue_unshipped', 'due_soon', 'short_notice', 'no_schedule'].indexOf(r.deadline.state) < 0) { return false; }
    if (filter === 'invoice' && ((r.invoice_review && r.invoice_review.completed && !r.invoice_review.linked) ||
        !(r.invoice.severe || ['po_so_only', 'cancelled_only', 'missing_overdue', 'draft_only'].indexOf(r.invoice.state) >= 0))) { return false; }
    if (filter === 'deposit' && !(r.deposit.blocked || r.deposit.bank_open || r.deposit.status === 'unknown')) { return false; }
    return true;
  }
  function inF(r) {
    if (!fits(r) && !writing(r)) { return false; }
    var t = q.trim().toLowerCase(); if (t && (String(r.release_number) + ' ' + r.id + ' ' + (r.customer || '') + ' ' + (r.country || '') + ' ' + (r.america_match && r.america_match.invoice || '')).toLowerCase().indexOf(t) < 0) { return false; }
    return true;
  }
  function sortValue(r, i) {
    return [r.release_number || r.id, r.customer, r.scheduled || r.shipped_date, r.stage_label, r.readiness.words, INV_WORDS[r.invoice.state] || r.invoice.state, DEP_WORDS[r.deposit.status] || r.deposit.status, r.next_action][i];
  }
  var shown = (filter === 'invoice_completed' ? invoiceCompleted : rows).filter(inF).sort(function (a, b) {
    if (sortBy.column >= 0) {
      var left = sortValue(a, sortBy.column), right = sortValue(b, sortBy.column);
      if (!left !== !right) return left ? -1 : 1;
      return sortBy.direction * String(left || '').localeCompare(String(right || ''), 'en', { numeric: true, sensitivity: 'base' }) || a.id - b.id;
    }
    if (filter === 'client_docs') {
      return DOC_QUEUE.indexOf(a.client_docs.state) - DOC_QUEUE.indexOf(b.client_docs.state) ||
        String(a.client_docs.due_at || '9').localeCompare(String(b.client_docs.due_at || '9'));
    }
    var w = function (r) { return r.readiness.key === 'blocked' ? 0 : (r.invoice.severe ? 1 : (r.readiness.key === 'wait' ? 2 : 3)); };
    return w(a) - w(b) || String(a.scheduled || '9').localeCompare(String(b.scheduled || '9'));
  });
  var runs = data.runs || {}; var set = data.settings || {};
  // the invoice cell: each invoice opens in the editor; a missing one has + New invoice; a P.O./S.O.-only one has a one-click copy
  function invFix(inv, rel) {
    var items = inv.items || [];
    return <div className="grid gap-0.5 mt-0.5">
      {items.map(function (i) { return <div key={i.id} className="flex items-center gap-1 flex-wrap"><button type="button" onClick={function () { openInvoice(i.id); }} className="underline font-bold" style={{ color: '#0f5c8c', background: 'none', border: 0, padding: 0 }} title="Open this invoice in the editor">{'✏ ' + i.number}</button>{i.po_so_only && <span style={{ color: S.wait[0] }}>{'in P.O./S.O. only'}</span>}{i.po_so_only && i.record_status === 'active' && <button type="button" disabled={busy} onClick={function () { copyRelease([i.id]); }} className="px-1.5 rounded text-[10px] font-bold" style={{ background: S.wait[0], color: '#ffffff', border: 0 }} title={'Copy ' + rel + ' from its P.O./S.O. into its empty Release Number'}>copy to Release #</button>}</div>; })}
      {(inv.state === 'missing_overdue' || inv.state === 'awaiting' || inv.state === 'cancelled_only') && <button type="button" onClick={newInvoice} className="px-1.5 py-0.5 rounded text-[10px] font-bold justify-self-start" style={{ background: inv.state === 'awaiting' ? '#ffffff' : S.blocked[0], color: inv.state === 'awaiting' ? INK : '#ffffff', border: '1px solid ' + (inv.state === 'awaiting' ? LINE : S.blocked[0]) }}>{'＋ New invoice for ' + (rel || 'this order')}</button>}
    </div>;
  }

  return <div ref={screen} className="grid grid-cols-1 gap-3" style={{ color: INK }}>
    {alone && <OrderAlone why={why} rep={rep} point={point} checking={checking} openInvoice={openInvoice} newInvoice={newInvoice}
      onCheck={function () { setChecking(true); setErr(''); rereadReport().finally(function () { setChecking(false); }); }}
      onMessage={sendMessage}
      onShow={function () { var el = document.querySelector('[data-alert-part]'); if (el) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }}
      err={err} count={rows.length} onAll={function () { orderRead.current++; setSolo(null); setOpenId(null); setRep(null); }} />}
    {!alone && <div className="rounded-xl" style={{ background: '#ffffff', border: '1px solid ' + LINE }}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2" style={{ borderBottom: '1px solid ' + LINE, background: BG }}>
        <b className="text-[14px]">🚚 Orders — stage and what is missing</b>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded" style={{ background: data.source === 'nextrade-staging' ? '#fdf1df' : '#e3f4ea', color: data.source === 'nextrade-staging' ? '#a35a00' : '#157347' }}>{data.source === 'nextrade-staging' ? 'WAREHOUSE STAGING COPY' : 'LIVE WAREHOUSE'}</span>
        <div className="flex-1" />
        <span className="text-[11px]" style={{ color: SUB }}>{'Overnight review: ' + (runs.last_ok_nightly ? when(runs.last_ok_nightly) + ' ✓' : 'not run yet') + ' · 30-hour check: ' + (runs.last_ok_deadline ? when(runs.last_ok_deadline) : 'not run yet') + ' · alerts ' + (set.alerts_enabled === true ? 'ON' : 'OFF')}</span>
        {runs.nightly && runs.nightly.ok === false && <span className="text-[11px] font-bold" style={{ color: '#b42318' }}>{'⛔ last review failed: ' + (runs.nightly.error || '')}</span>}
        <Btn dark={view === 'recon'} disabled={busy} onClick={function () { setView(view === 'recon' ? 'orders' : 'recon'); }}>{view === 'recon' ? '← Back to orders' : '🔎 Releases with no KTC invoice'}</Btn>
        <Btn onClick={function () { if (view === 'recon') { setReconRefresh(function (n) { return n + 1; }); } else { load(); rereadReport(); } }} disabled={busy}>{busy ? 'Reading…' : '↻ Refresh'}</Btn>
        {data.is_super_admin && <Btn onClick={function () { setShowSet(!showSet); }}>⚙ Alerts & closing</Btn>}
      </div>
      {err && <div className="px-3 py-2 text-[12px] font-bold" style={{ background: '#fde8e6', color: '#b42318' }}>{'⚠ The last refresh failed (' + err + ') — the list and the counts below may be out of date. Press ↻ Refresh.'}</div>}
      {!data.tables_ready && <div className="px-3 py-2 text-[12px] font-bold" style={{ background: '#fdf1df', color: '#a35a00' }}>{'Deposit decisions, overrides, alerts and the overnight review need one SQL first: ' + data.sql_hint}</div>}
      {/* UU — reading the LIVE warehouse: what it does not track yet, and decisions kept from the other copy */}
      {(data.untracked_fields || []).length > 0 && <div className="px-3 py-1.5 text-[11px]" style={{ background: '#eef0f3', color: '#3b4552' }}>{'This warehouse copy does not track ' + data.untracked_fields.map(function (f) { return ({ shipping_doc_type: 'the shipping document type', order_payment_type: 'the order / payment type', load_time_known: 'whether a load time is real' })[f] || f; }).join(', ') + ' yet. Those items show “Not tracked yet”: never counted as done, and such an order is never ready to close.'}</div>}
      {data.other_copy && (data.other_copy.unavailable || []).length > 0 && <div className="px-3 py-1.5 text-[11px] font-bold" style={{ background: '#fde8e6', color: '#b42318' }}>{'What was kept from the other warehouse copy could not be checked (' + data.other_copy.unavailable.join(', ') + ') — press ↻ Refresh; do not assume there is none.'}</div>}
      {data.other_copy && ((data.other_copy.deposit_status || 0) + (data.other_copy.deposit_links || 0) + (data.other_copy.overrides || 0) + (data.other_copy.archived || 0)) > 0 && <div className="px-3 py-1.5 text-[11px] font-bold" style={{ background: '#fdf1df', color: '#a35a00' }}>{'Still saved on the ' + (data.source === 'nextrade-live' ? 'staging' : 'live') + ' warehouse copy: ' + [data.other_copy.archived ? data.other_copy.archived + ' Orders confirmations (Non issue / Corrected)' : null, data.other_copy.deposit_status ? data.other_copy.deposit_status + ' deposit decision(s)' : null, data.other_copy.deposit_links ? data.other_copy.deposit_links + ' deposit link(s) for $' + fmt(data.other_copy.deposit_links_amount) + ' — these still use that bank money until undone' : null, data.other_copy.overrides ? data.other_copy.overrides + ' override(s)' : null].filter(Boolean).join(' · ') + '. Each warehouse copy has its own report and confirmations.'}</div>}
      {data.closing_allowed === false && data.source === 'nextrade-live' && <div className="px-3 py-1.5 text-[11px]" style={{ background: '#eef0f3', color: '#3b4552' }}>Read-only: the Hub does not close orders in the LIVE warehouse — close them in Nextrade. Keep open / Close anyway are still recorded in the Hub.</div>}
      {data.history_in_feed === false && <div className="px-3 py-1.5 text-[11px]" style={{ background: '#fdf1df', color: '#a35a00' }}>The warehouse is not sending its stage history yet (the Nextrade update is not on this copy), so “reached in time / late” cannot be told yet.</div>}
      {showSet && <SettingsBox set={set} busy={busy} act={act} />}
      {view === 'recon' && <ReconView call={call} openInvoice={openInvoice} newInvoice={newInvoice} copyRelease={copyRelease} busy={busy} saveReview={saveInvoiceReview} refresh={reconRefresh} />}
      {view === 'orders' && <div>
      <div className="grid gap-2 p-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        {cards.map(function (card) {
          var active = filter === card[0], count = rows.filter(card[3]).length;
          return <button key={card[0]} type="button" aria-pressed={active} onClick={function () { setQ(''); setFilter(card[0]); }}
            className="rounded-lg px-3 py-2 text-left" style={{ border: '1px solid ' + (active ? INK : count && card[2] === 'blocked' ? S.blocked[0] : LINE), background: active ? '#edf5ff' : BG }}>
            <div className="text-[22px] font-extrabold tabular-nums" style={{ color: count ? S[card[2]][0] : INK }}>{count}</div><div className="text-[11px]" style={{ color: SUB }}>{card[1]}</div>
          </button>;
        })}
      </div>
      <div className="flex flex-wrap gap-1.5 px-3 pb-2 items-center">
        {FILTERS.map(function (f) { return <button key={f[0]} type="button" onClick={function () { setFilter(f[0]); }} className="px-3 py-1 rounded-full text-[11px] font-bold" style={filter === f[0] ? { background: INK, color: '#ffffff' } : { background: '#ffffff', color: INK, border: '1px solid ' + LINE }}>{f[1]}</button>; })}
        <input value={q} onChange={function (e) { setQ(e.target.value); }} placeholder="release, order, customer, country…" className="px-2 py-1 rounded-lg text-[11px] nt-light" style={{ border: '1px solid ' + LINE, width: 220, color: INK, background: '#ffffff' }} />
        <span className="text-[11px]" style={{ color: SUB }}>{filter === 'archived' ? archShown.length + ' of ' + archivedAll.length + ' archived (not counted above)' : shown.length + ' of ' + rows.length + ' open orders' + (archivedAll.length ? ' · ' + archivedAll.length + ' archived, not counted' : '')}</span>
      </div>
      {data.can_manage && data.archive_ready === false && <div className="px-3 pb-2 text-[11px] font-bold" style={{ color: '#a35a00' }}>{'Non issue / Corrected needs one SQL first: ' + (data.archive_sql_hint || 'sql/v55-83-UC-order-report-archive.sql')}</div>}
      {filter === 'archived' && <ArchiveView list={archShown} canManage={!!data.can_manage} busy={busy} backF={backF} setBackF={setBackF} putBack={putBack} openOrder={openOrder} />}
      {filter !== 'archived' && <div>
      <div className="overflow-auto nt-solid-head" style={{ borderTop: '1px solid ' + LINE, maxHeight: '62vh' }}>
        <table className="w-full text-[11px]" style={{ minWidth: 1180 }}>
          <thead><tr>{['Release · order', 'Customer · destination', 'Scheduled / shipped', 'Stage', 'Readiness', 'Invoice', 'Deposit', 'Now → Next · what it needs', ''].map(function (h, i) {
            var selected = sortBy.column === i;
            return <th key={h} aria-sort={!h ? undefined : selected ? (sortBy.direction === 1 ? 'ascending' : 'descending') : 'none'} className="px-2 py-1.5 text-left font-semibold sticky top-0" style={{ background: BG, color: SUB, borderBottom: '1px solid ' + LINE }}>
              {h && <button type="button" onClick={function () { setSortBy({ column: i, direction: selected ? -sortBy.direction : 1 }); }}>{h}<span aria-hidden="true">{selected ? sortBy.direction === 1 ? ' ↑' : ' ↓' : ' ↕'}</span></button>}
            </th>;
          })}</tr></thead>
          <tbody>{shown.map(function (r) {
            var sev = r.readiness.key === 'blocked' || r.invoice.severe;
            return <tr key={r.id} style={{ borderBottom: '1px solid ' + LINE, background: openId === r.id ? '#eef4fb' : '#ffffff', boxShadow: sev ? 'inset 3px 0 0 ' + S.blocked[0] : (r.readiness.key === 'wait' ? 'inset 3px 0 0 ' + S.wait[0] : 'none') }}>
              <td className="px-2 py-1.5"><b style={{ fontFamily: 'ui-monospace, Consolas, monospace' }}>{r.release_number || '—'}</b><div style={{ color: SUB }}>{'order ' + r.id}</div><AmericaMatch match={r.america_match}/></td>
              <td className="px-2 py-1.5">{r.customer || '—'}<div style={{ color: SUB }}>{r.country || 'destination missing'}</div></td>
              <td className="px-2 py-1.5 whitespace-nowrap">{r.scheduled ? nd(r.scheduled) : '—'}<div style={{ color: ['missed', 'overdue_unshipped'].indexOf(r.deadline.state) >= 0 ? S.blocked[0] : (r.deadline.state === 'due_soon' || r.deadline.state === 'short_notice' ? S.wait[0] : SUB), fontWeight: 600 }}>{r.shipped_date ? 'shipped ' + nd(r.shipped_date) : (DL_WORDS[r.deadline.state] || '') + (r.deadline.state === 'due_soon' && r.deadline.hours_left != null ? ' (' + Math.max(0, Math.round(r.deadline.hours_left)) + ' h)' : '')}</div>
                {r.ship_day && <div className="mt-1"><TimingPill label="Shipped update" state={r.ship_day.state} /></div>}
              </td>
              <td className="px-2 py-1.5"><Pill k={r.stage === 'closed' ? 'done' : 'prog'}>{r.stage_label}</Pill><DocsSummary docs={r.client_docs} /></td>
              <td className="px-2 py-1.5"><Pill k={r.readiness.key}>{r.readiness.words}</Pill></td>
              <td className="px-2 py-1.5"><Pill k={INV_KEY[r.invoice.state] || 'na'}>{INV_WORDS[r.invoice.state] || r.invoice.state}</Pill>{invFix(r.invoice, r.release_number)}
                <InvoiceReview review={r.invoice_review} canManage={data.can_manage} busy={busy} shownIn={filter} onEditing={function (on) { if (on) { openForms.current[r.id] = filter; } else { delete openForms.current[r.id]; } }} onSave={function (choice, note) { return saveInvoiceReview(r, 'main', data.source, choice, note); }} />
              </td>
              <td className="px-2 py-1.5"><Pill k={DEP_KEY[r.deposit.status] || 'na'}>{DEP_WORDS[r.deposit.status] || r.deposit.status}</Pill>{r.deposit.bank_open && <div className="mt-1 text-[11px]" style={{ color: S.wait[0] }}>bank payment not matched yet</div>}</td>
              <td className="px-2 py-1.5" style={{ minWidth: 320, maxWidth: 440, verticalAlign: 'top' }}>{r.next_move ? <NextMove m={r.next_move} link={r.links && r.links.nextrade} /> : (r.outstanding.length > 0 && <div style={{ color: S.blocked[0] }}>{r.outstanding.join(' · ')}</div>)}<div className="mt-1" style={{ color: SUB }}>{r.next_action ? 'Next step: ' + r.next_action : ''}</div></td>
              <td className="px-2 py-1.5" style={{ minWidth: 120 }}><div className="grid gap-1 justify-items-stretch">
                <Btn onClick={function () { openOrder(r.id); setTimeout(function () { try { document.getElementById('nt-order-report').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }, 80); }}>Open report</Btn>
                {canArchive && (!r.invoice_review || r.invoice_review.origin !== 'orders_archive') && (!archF || archF.id !== r.id) && <>
                  <Btn disabled={busy} onClick={function () { setArchF({ id: r.id, choice: 'non_issue', note: '', rid: newRid(), shownIn: filter }); }} style={{ color: '#6b7380' }}>Non issue</Btn>
                  <Btn disabled={busy} onClick={function () { setArchF({ id: r.id, choice: 'corrected', note: '', rid: newRid(), shownIn: filter }); }} style={{ color: S.done[0], border: '1px solid ' + S.done[0] }}>✓ Corrected</Btn></>}
                {canArchive && archF && archF.id === r.id && <div className="grid gap-1 p-1.5 rounded-lg" style={{ border: '1px solid ' + LINE, background: '#fbfcfd', width: 190 }}>
                  <b className="text-[11px]">{(archF.choice === 'corrected' ? '✓ Corrected' : 'Non issue') + ' — move to the archive'}</b>
                  <input id={'nt-om-arch-note-' + r.id} autoFocus value={archF.note} onChange={function (e) { var v = e.target.value; setArchF(function (c) { return Object.assign({}, c, { note: v, rid: newRid(), shownIn: filter }); }); }} onKeyDown={function (e) { if (e.key === 'Enter' && !busy) { archiveRow(r, archF.choice, archF.note, archF.rid); } if (e.key === 'Escape') { setArchF(null); } }} placeholder="note (optional)" className="px-1.5 py-1 rounded text-[11px] nt-light" style={{ border: '1px solid ' + LINE, color: INK, background: '#ffffff' }} />
                  <div className="flex gap-1"><Btn dark disabled={busy} onClick={function () { archiveRow(r, archF.choice, archF.note, archF.rid); }}>Archive</Btn><Btn onClick={function () { setArchF(null); }}>Cancel</Btn></div>
                  <span className="text-[10px]" style={{ color: SUB }}>Kept with your name and the time; 🗄 Archived → Put back returns it.</span></div>}
              </div></td></tr>; })}
            {shown.length === 0 && <tr><td colSpan={9} className="px-3 py-4 text-center" style={{ color: SUB }}>No order matches this filter.</td></tr>}</tbody>
        </table>
      </div>
      </div>}
      </div>}
    </div>}
    <div id="nt-order-report">{openId && <OrderReport parts={point ? point.parts : null} rep={rep} userId={userProfile && userProfile.id} costFocus={orderFocus} onOpenBill={props.onOpenBill} openInvoice={openInvoice} canManage={data.can_manage} busy={busy} act={act} call={call} form={form} setForm={setForm} saveReview={saveInvoiceReview} onClose={function () { if (alone && props.onReturn) { props.onReturn(); return; } orderRead.current++; setSolo(null); setOpenId(null); setRep(null); }} />}</div>
  </div>;
}

// v55.83-AKC — over an order that is shown alone. Max 25 Dec 2026: "exactly what is the point of the alert, it should be written on the
// top" and "something to show them what they need to do to resolve it". From the alert: the problem, since when, what is still missing on
// the order right now, and the steps, each with the button that opens the right place. The approved sharp black.
var GOLD = '#f5b800';
var AB = { minHeight: 44, borderRadius: 2, fontSize: 13, fontWeight: 700, padding: '0 14px', display: 'inline-flex', alignItems: 'center', cursor: 'pointer', textDecoration: 'none' };
var AB_GOLD = Object.assign({}, AB, { background: GOLD, color: '#000000', border: 0 });
var AB_LINE = Object.assign({}, AB, { background: '#000000', color: '#ffffff', border: '1px solid #c9d2dc' });
function StepGo(p) {
  var g = p.go; var link = p.link;
  if (!g) { return null; }
  if (g.kind === 'section') { var h = sectionLink(link, g.section); return h ? <a href={h} target="_blank" rel="noreferrer" style={AB_GOLD}>{'Open ' + (g.section === 'order_details' ? 'the order' : sectionLabel(g.section)) + ' ↗'}</a> : null; }
  if (g.kind === 'queue') { var q = queueLink(link); return q ? <a href={q} target="_blank" rel="noreferrer" style={AB_GOLD}>Open the order queue ↗</a> : null; }
  if (g.kind === 'invoice') { return <button type="button" onClick={function () { p.openInvoice(g.id); }} style={AB_GOLD}>{'Open invoice ' + g.number}</button>; }
  return <button type="button" onClick={p.newInvoice} style={AB_GOLD}>Open Invoices</button>;
}
function OrderAlone(p) {
  var w = p.why; var r = p.rep && p.rep.report; var pt = p.point; var when = w ? alertWhenWords(w.body) : ''; var done = !!pt && pt.state === 'done'; // finished: the headline says so, and what the alert said is told as the past
  var many = pt && pt.still.length > 8; var still = pt ? (many ? pt.still.slice(0, 7) : pt.still) : [];
  var small = { color: GOLD, letterSpacing: '.12em' };
  return <div data-order-alone="bar" data-point={pt ? pt.key + ':' + pt.state : ''} className="grid gap-3 px-4 py-4" style={{ background: '#000000', color: '#ffffff', border: '1px solid ' + GOLD, borderRadius: 2 }}>
    <div style={{ minWidth: 0 }}>
      {w ? <div className="text-[11px] font-bold uppercase" style={small}>{(w.from || 'Your alert') + (pt && r && r.release_number ? ' · Order ' + r.release_number : '')}</div> : null}
      <h2 dir="auto" data-order-alone="point" className="text-[20px] font-bold mt-1" style={{ lineHeight: 1.3, overflowWrap: 'anywhere', color: '#ffffff', margin: 0 }}>{done ? 'This alert is finished.' : pt ? pt.say : w ? w.title : 'Order ' + ((r && r.release_number) || '')}</h2>
      {(when || done) && <div dir="auto" className="text-[14px] mt-1" style={{ color: /^It was due|\. It was due/.test(when) && !done ? '#ff8a80' : '#e8edf2', fontWeight: 600, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{(done ? 'It was: “' + (w && w.from ? w.title + '.' : pt.say) + '” ' : /^It was due/.test(when) ? 'Late. ' : '') + when}</div>}
      {!w && r && r.next_action && <div className="text-[14px] mt-1" style={{ color: '#e8edf2' }}>{'Next: ' + r.next_action}</div>}
      {w && !r && !p.err && <div className="text-[13px] mt-2" style={{ color: '#e8edf2' }}>Looking at the order now…</div>}
      {p.err && <div className="text-[13px] font-bold mt-1" style={{ color: '#ff5d5d' }}>{'The last refresh failed: ' + p.err}</div>}
    </div>
    {done && <div data-order-alone="done" className="px-3 py-3 text-[15px] font-bold" style={{ background: '#157347', color: '#ffffff', borderRadius: 2 }}>{'✓ This is done. ' + pt.note}</div>}
    {pt && pt.state === 'unknown' && <div className="text-[14px]" style={{ color: '#e8edf2' }}>{(pt.note ? pt.note + ' ' : '') + 'The Hub cannot see here whether this is finished.'}</div>}
    {still.length > 0 && <div data-order-alone="still"><div className="text-[11px] font-bold uppercase" style={small}>{'Still missing now' + (pt.still.length > 1 ? ' · ' + pt.still.length : '')}</div>
      <ul className="text-[14px]" style={{ listStyle: 'none', margin: '4px 0 0', padding: 0 }}>{still.map(function (i, n) { return <li key={n} style={{ display: 'flex', alignItems: 'flex-start', padding: '3px 0', lineHeight: 1.4 }}><Mark s="missing" /><span dir="auto" style={{ overflowWrap: 'anywhere' }}>{i.label}</span></li>; })}
        {many && <li style={{ padding: '3px 0 0 26px', color: '#e8edf2' }}>{'and ' + (pt.still.length - 7) + ' more, in the list below'}</li>}</ul></div>}
    {pt && pt.steps.length > 0 && <div data-order-alone="steps"><div className="text-[11px] font-bold uppercase" style={small}>{pt.state === 'open' ? 'How to finish it' : 'What to do'}</div>
      <ol style={{ listStyle: 'none', margin: '4px 0 0', padding: 0 }}>{pt.steps.map(function (x, n) { return <li key={n} className="flex flex-wrap items-center gap-2" style={{ padding: '8px 0', borderTop: n ? '1px solid #2b2b2b' : 0 }}>
        <span aria-hidden="true" style={{ flex: '0 0 auto', width: 24, height: 24, borderRadius: 99, background: '#ffffff', color: '#000000', fontWeight: 800, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' }}>{n + 1}</span>
        <span className="text-[14px]" style={{ flex: '1 1 210px', minWidth: 0, lineHeight: 1.45, fontWeight: 600 }}>{x.text}</span><StepGo go={x.go} link={r && r.links && r.links.nextrade} openInvoice={p.openInvoice} newInvoice={p.newInvoice} /></li>; })}</ol></div>}
    <div className="flex flex-wrap gap-2">
      {pt && pt.state !== 'done' && <button type="button" data-order-alone="again" disabled={p.checking} onClick={p.onCheck} style={Object.assign({}, AB_LINE, { opacity: p.checking ? 0.6 : 1 })}>{p.checking ? 'Checking…' : 'I did it: check again'}</button>}
      {r && <button type="button" data-order-alone="message" onClick={p.onMessage} style={Object.assign({}, AB_LINE, { color: GOLD, border: '1px solid ' + GOLD })}>✉ Send a message about this</button>}
      {pt && pt.parts.length > 0 && <button type="button" data-order-alone="show" onClick={p.onShow} style={AB_LINE}>Show me in the order ↓</button>}
      <button type="button" data-order-alone="all" onClick={p.onAll} style={AB_LINE}>{'See all orders' + (p.count ? ' (' + p.count + ')' : '')}</button>
    </div>
  </div>;
}
// The part of the order the alert is about: a gold frame with a word on it.
function partOf(parts, name, style) {
  return parts && parts.indexOf(name) >= 0 ? { 'data-alert-part': name, style: Object.assign({}, style, { outline: '4px solid ' + GOLD, outlineOffset: 2, borderRadius: 2, scrollMarginTop: 90 }) } : { style: style };
}
function PartWord(p) { return p.parts && p.parts.indexOf(p.name) >= 0 ? <div className="text-[11px] font-bold uppercase" style={{ background: GOLD, color: '#000000', padding: '3px 8px', letterSpacing: '.08em', justifySelf: 'start' }}>This is what the alert is about</div> : null; }

function SettingsBox(p) {
  var set = p.set; var s1 = useState((set.alert_recipients || []).join('\n')); var list = s1[0]; var setList = s1[1];
  return <div className="px-3 py-3 grid gap-2" style={{ borderBottom: '1px solid ' + LINE, background: '#fbfcfd' }}>
    <div className="text-[12px] font-bold">30-hour alert recipients (one per line)</div>
    <textarea id="nt-om-recipients" value={list} onChange={function (e) { setList(e.target.value); }} rows={3} className="px-2 py-1 rounded text-[12px] nt-light" style={{ border: '1px solid ' + LINE, maxWidth: 420, color: INK, background: '#ffffff' }} />
    <div className="flex flex-wrap gap-2 items-center">
      <Btn onClick={function () { p.act({ action: 'settings', alert_recipients: list.split(/\n|,/) }, 'Recipients saved.'); }} disabled={p.busy}>Save recipients</Btn>
      <Btn dark={set.alerts_enabled !== true} onClick={function () { p.act({ action: 'settings', alerts_enabled: set.alerts_enabled !== true }, set.alerts_enabled === true ? 'Alerts switched OFF.' : 'Alerts switched ON — emails go out from the next check.'); }} disabled={p.busy}>{set.alerts_enabled === true ? 'Switch alerts OFF' : 'Switch alerts ON'}</Btn>
      <Btn dark={set.auto_close_enabled !== true} onClick={function () { p.act({ action: 'settings', auto_close_enabled: set.auto_close_enabled !== true }, set.auto_close_enabled === true ? 'Automatic closing switched OFF.' : 'Automatic closing switched ON — from the next overnight review.'); }} disabled={p.busy}>{set.auto_close_enabled === true ? 'Switch automatic closing OFF' : 'Switch automatic closing ON'}</Btn>
      <Btn onClick={function () { p.act({ action: 'run_now', job: 'deadline' }, '30-hour check done.'); }} disabled={p.busy}>Run the 30-hour check now</Btn>
      <Btn onClick={function () { p.act({ action: 'run_now', job: 'nightly' }, 'Review done.'); }} disabled={p.busy}>Run the overnight review now</Btn>
    </div>
    <div className="text-[11px]" style={{ color: SUB }}>While the Hub reads the warehouse STAGING copy, alerts and automatic closing stay OFF unless you switch them on; switching on sends real emails about staging orders.</div>
  </div>;
}

// v55.83-UC — 🗄 Archived: rows someone marked Non issue / Corrected. Who, when, the choice, the note, what the row showed then, and
// how the order looks NOW (so a row that went bad again is visible). "Put back" returns it to the report; the entry stays as history.
function ArchiveView(p) {
  var list = p.list || []; var f = p.backF;
  return <div className="overflow-auto nt-solid-head" style={{ borderTop: '1px solid ' + LINE, maxHeight: '62vh' }}>
    <table className="w-full text-[11px]" style={{ minWidth: 1080 }}>
      <thead><tr>{['Release · order', 'Customer · destination', 'Marked', 'By · when', 'Note', 'What it showed then', 'Now', ''].map(function (h) { return <th key={h} className="px-2 py-1.5 text-left font-semibold sticky top-0" style={{ background: BG, color: SUB, borderBottom: '1px solid ' + LINE }}>{h}</th>; })}</tr></thead>
      <tbody>{list.map(function (a) {
        var x = a.archive; var sn = x.snapshot || {}; var vf = sn.verified || {}; var now = a.row;
        var nowWords = !now ? 'not in the warehouse list any more' : (a.warehouse_status === 'closed' || a.warehouse_status === 'cancelled' ? a.warehouse_status + ' in the warehouse' : now.stage_label + ' · ' + (INV_WORDS[now.invoice.state] || now.invoice.state) + ' · ' + (DEP_WORDS[now.deposit.status] || now.deposit.status));
        var stillOpen = now && now.outstanding && now.outstanding.length;
        return <tr key={x.id} style={{ borderBottom: '1px solid ' + LINE, background: '#ffffff' }}>
          <td className="px-2 py-1.5"><b style={{ fontFamily: 'ui-monospace, Consolas, monospace' }}>{x.release_number || '—'}</b><div style={{ color: SUB }}>{'order ' + x.order_id}</div></td>
          <td className="px-2 py-1.5">{vf.customer || sn.customer || (now && now.customer) || '—'}<div style={{ color: SUB }}>{vf.country || sn.country || (now && now.country) || ''}</div></td>
          <td className="px-2 py-1.5"><Pill k={x.choice === 'corrected' ? 'done' : 'na'}>{x.choice_words}</Pill></td>
          <td className="px-2 py-1.5 whitespace-nowrap">{x.by_name}<div style={{ color: SUB }}>{when(x.archived_at)}</div></td>
          <td className="px-2 py-1.5" style={{ maxWidth: 220 }}>{x.note || <span style={{ color: SUB }}>—</span>}</td>
          <td className="px-2 py-1.5" style={{ maxWidth: 280, color: SUB }}>{[sn.stage, sn.invoice, sn.deposit].filter(Boolean).join(' · ')}{(sn.outstanding || []).length > 0 && <div style={{ color: S.blocked[0] }}>{sn.outstanding.slice(0, 3).join(' · ') + (sn.outstanding.length > 3 ? ' · +' + (sn.outstanding.length - 3) + ' more' : '')}</div>}</td>
          <td className="px-2 py-1.5" style={{ maxWidth: 240 }}>{nowWords}{stillOpen ? <div style={{ color: S.wait[0] }}>{now.outstanding.length + ' requirement' + (now.outstanding.length === 1 ? '' : 's') + ' still open'}</div> : null}</td>
          <td className="px-2 py-1.5" style={{ minWidth: 130 }}><div className="grid gap-1">
            {now && <Btn onClick={function () { p.openOrder(x.order_id); setTimeout(function () { try { document.getElementById('nt-order-report').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }, 80); }}>Open report</Btn>}
            {p.canManage && (!f || f.id !== x.id) && <Btn disabled={p.busy} onClick={function () { p.setBackF({ id: x.id, note: '' }); }}>↩ Put back</Btn>}
            {p.canManage && f && f.id === x.id && <div className="grid gap-1 p-1.5 rounded-lg" style={{ border: '1px solid ' + LINE, background: '#fbfcfd', width: 190 }}>
              <b className="text-[11px]">Put back on the report</b>
              <input id={'nt-om-back-note-' + x.id} autoFocus value={f.note} onChange={function (e) { var v = e.target.value; p.setBackF(function (c) { return Object.assign({}, c, { note: v }); }); }} onKeyDown={function (e) { if (e.key === 'Enter' && !p.busy) { p.putBack(a, f.note); } if (e.key === 'Escape') { p.setBackF(null); } }} placeholder="why (optional)" className="px-1.5 py-1 rounded text-[11px] nt-light" style={{ border: '1px solid ' + LINE, color: INK, background: '#ffffff' }} />
              <div className="flex gap-1"><Btn dark disabled={p.busy} onClick={function () { p.putBack(a, f.note); }}>Put back</Btn><Btn onClick={function () { p.setBackF(null); }}>Cancel</Btn></div></div>}
          </div></td></tr>; })}
        {list.length === 0 && <tr><td colSpan={8} className="px-3 py-4 text-center" style={{ color: SUB }}>Nothing archived{' '}— rows marked Non issue or Corrected show here.</td></tr>}</tbody>
    </table>
  </div>;
}

function OrderReport(p) {
  var j = p.rep; var costs = useState(null); // the order whose "Bills and costs" is on the screen
  if (!j) { return <div className="rounded-xl p-4 text-[12px]" style={{ background: '#ffffff', border: '1px solid ' + LINE, color: SUB }}>Loading the order…</div>; }
  var r = j.report; var f = p.form; var setF = function (o) { p.setForm(Object.assign({}, f, o)); };
  var canada = r.canada_domestic === true;
  var rank = STAGES.map(function (x) { return x[0]; }).indexOf(r.stage);
  var groups = {}; (r.items || []).forEach(function (it) { if (canada && !it.applies) { return; } (groups[it.stage] = groups[it.stage] || []).push(it); });
  var missing = (r.items || []).filter(function (it) { return it.applies && it.status === 'missing'; });
  var inp = { border: '1px solid ' + LINE, color: INK, background: '#ffffff' };
  function bar(done, total, key) { var pct = total ? Math.round(done * 100 / total) : 0; return <div style={{ height: 7, background: S.na[1], borderRadius: 9, overflow: 'hidden' }}><div style={{ width: pct + '%', height: '100%', background: S[key][0] }} /></div>; }
  var dl = r.deadline || {};
  return <div className="rounded-xl" style={{ background: '#ffffff', border: '1px solid ' + LINE }}>
    <div className="flex flex-wrap items-center gap-2 px-3 py-2" style={{ borderBottom: '1px solid ' + LINE, background: BG }}><b className="text-[13px]">Order report</b><div className="flex-1" /><Btn onClick={p.onClose}>✕ Close</Btn></div>
    <div className="p-4 grid gap-4">
      <div className="flex flex-wrap gap-4 items-start justify-between">
        <div className="grid gap-1"><span className="text-[11px]" style={{ color: SUB }}>Release</span><span className="text-[22px] font-extrabold" style={{ fontFamily: 'ui-monospace, Consolas, monospace' }}>{r.release_number || '—'}</span><AmericaMatch match={r.america_match}/><Pill k={r.readiness.key}>{r.readiness.words}</Pill></div>
        <div className="grid gap-x-5 gap-y-1.5 text-[12px]" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', flex: '1 1 420px' }}>
          {[['Customer', r.customer || '—'], ['Destination', r.country || 'missing'], ['Scheduled shipping', r.scheduled ? nd(r.scheduled) + ' (New York)' : 'no load date/time'], ['Order · warehouse', r.id + (r.warehouse ? ' · ' + r.warehouse : '')], ['Stage', r.stage_label], ['Shipped', r.shipped_date ? nd(r.shipped_date) : 'not yet'], ['Invoice', r.invoice.words], ['Deposit', r.deposit.words]].filter(function (x) { return !canada || (x[0] !== 'Deposit' && x[0] !== 'Scheduled shipping'); }).map(function (x) { return <div key={x[0]}><div className="text-[10px] uppercase tracking-wide" style={{ color: SUB }}>{x[0]}</div>{x[1]}</div>; })}
        </div>
      </div>
      <OrderBillsAndCosts order={r} source={j.source} stamp={j.as_of} userId={p.userId} focus={p.costFocus} onOpenBill={p.onOpenBill} onShown={costs[1]} />
      {(dl.state === 'missed' || dl.state === 'overdue_unshipped' || dl.state === 'short_notice') && <div className="rounded-lg px-3 py-2 text-[12px] font-bold" style={{ background: S.blocked[1], color: S.blocked[0], border: '1px solid ' + S.blocked[0] }}>{'⚠ ' + (dl.state === 'missed' ? '30-hour deadline missed — Shipping In Process was due ' : dl.state === 'short_notice' ? 'Booked with less than 30 hours’ notice — ships ' : 'Scheduled time passed and not shipped — was due ') + nd(dl.state === 'missed' ? new Date(dl.deadline_ms).toLocaleString('sv-SE', { timeZone: 'America/New_York' }) : dl.scheduled)}</div>}
      {!canada && <div className="overflow-x-auto"><div className="grid" style={{ gridTemplateColumns: 'repeat(7, minmax(100px, 1fr))', minWidth: 700 }}>
        {STAGES.map(function (st, i) { var done = i < rank || r.stage === 'closed'; var cur = i === rank && r.stage !== 'closed';
          return <div key={st[0]} className="grid justify-items-center gap-1 text-center relative px-1">
            {i > 0 && <div style={{ position: 'absolute', top: 15, left: '-50%', width: '100%', height: 3, background: done || cur ? S.done[0] : LINE }} />}
            <div style={{ position: 'relative', zIndex: 1, width: 32, height: 32, borderRadius: 99, display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 13, border: '3px solid ' + (done ? S.done[0] : cur ? S.prog[0] : LINE), background: done ? S.done[0] : '#ffffff', color: done ? '#ffffff' : cur ? S.prog[0] : SUB, boxShadow: cur ? '0 0 0 4px ' + S.prog[1] : 'none' }}>{done ? '✓' : i + 1}</div>
            <div className="text-[11px] font-semibold">{st[1]}</div></div>; })}
      </div></div>}
      {!canada && <ShipmentFollowUp row={r} parts={p.parts} />}
      <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        {!canada && <div className="rounded-lg p-3 grid gap-1.5" {...partOf(p.parts, 'deposit', { border: '1px solid ' + LINE })}><PartWord parts={p.parts} name="deposit" /><span className="text-[10px] uppercase tracking-wide font-semibold" style={{ color: SUB }}>Deposit</span><Pill k={DEP_KEY[r.deposit.status] || 'na'}>{DEP_WORDS[r.deposit.status]}</Pill>{bar(r.deposit.status === 'received' ? r.deposit.required || 1 : r.deposit.required ? Math.min(r.deposit.matched, r.deposit.required) : (r.deposit.status === 'not_required' ? 1 : 0), r.deposit.required || 1, DEP_KEY[r.deposit.status] || 'na')}<span className="text-[11px]">{r.deposit.words}</span></div>}
        <div className="rounded-lg p-3 grid gap-1.5" {...partOf(p.parts, 'invoice', { border: '1px solid ' + LINE })}><PartWord parts={p.parts} name="invoice" /><span className="text-[10px] uppercase tracking-wide font-semibold" style={{ color: SUB }}>Invoice</span><Pill k={INV_KEY[r.invoice.state] || 'na'}>{INV_WORDS[r.invoice.state]}</Pill><span className="text-[11px]">{r.invoice.words}</span>{(r.invoice.items || []).map(function (i) { return <button key={i.id} type="button" onClick={function () { p.openInvoice(i.id); }} className="text-[11px] underline font-bold justify-self-start" style={{ color: '#0f5c8c', background: 'none', border: 0, padding: 0 }}>{'✏ Open invoice ' + i.number}</button>; })}{(j.report.invoice_flags || []).map(function (x) { return <span key={x} className="text-[11px]" style={{ color: S.wait[0] }}>{'⚠ ' + x}</span>; })}
          <InvoiceReview review={r.invoice_review} canManage={p.canManage} busy={p.busy} onSave={function (choice, note) { return p.saveReview(r, 'main', j.source, choice, note); }} />
        </div>
        {!canada && <div className="rounded-lg p-3 grid gap-1.5" style={{ border: '1px solid ' + LINE }}><span className="text-[10px] uppercase tracking-wide font-semibold" style={{ color: SUB }}>Shipping readiness</span><Pill k="prog">{r.groups.shipping.done + ' of ' + r.groups.shipping.total + ' applicable'}</Pill>{bar(r.groups.shipping.done, r.groups.shipping.total, 'prog')}<span className="text-[11px]" style={{ color: SUB }}>{r.groups.shipping.na + ' not applicable, not counted'}</span></div>}
        {!canada && <div className="rounded-lg p-3 grid gap-1.5" style={{ border: '1px solid ' + LINE }}><span className="text-[10px] uppercase tracking-wide font-semibold" style={{ color: SUB }}>Documents</span><Pill k="wait">{r.groups.documents.done + ' of ' + r.groups.documents.total + ' applicable'}</Pill>{bar(r.groups.documents.done, r.groups.documents.total, 'wait')}<span className="text-[11px]" style={{ color: SUB }}>{r.groups.documents.na + ' not applicable, not counted'}</span></div>}
      </div>
      <div className="grid gap-4 grid-cols-1 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">{/* AKC: one column on a phone, what comes next first */}
        <div className="rounded-lg overflow-hidden" style={{ border: '1px solid ' + LINE }}>
          {STAGES.filter(function (st) { return groups[st[0]]; }).map(function (st) { var g = groups[st[0]]; var ap = g.filter(function (it) { return it.applies; });
            return <div key={st[0]}><div className="flex justify-between px-3 py-1.5 text-[11px] font-bold" style={{ background: BG, borderTop: '1px solid ' + LINE }}><span>{canada && st[0] === 'shipped' ? 'Shipment and invoice' : st[1]}</span><span style={{ color: SUB }}>{ap.filter(function (it) { return it.status === 'done'; }).length + ' / ' + ap.length}</span></div>
              {g.map(function (it) { var key = it.status === 'done' ? 'done' : (it.status === 'na' || it.status === 'untracked') ? 'na' : it.status === 'missing' ? 'blocked' : 'wait';
                return <div key={it.key} title={it.status === 'untracked' ? 'This warehouse copy does not have this field yet' : undefined} className="flex justify-between gap-2 px-3 py-1.5 text-[12px]" style={{ borderTop: '1px solid ' + LINE }}><span>{it.label}{it.why && <span className="block text-[10px]" style={{ color: SUB }}>{it.why}</span>}</span>
                  <span className="flex items-center gap-1">{!canada && p.canManage && it.status === 'missing' && <button type="button" title="Mark this requirement not applicable for this order (needs a reason)" onClick={function () { setF({ na: it.key, na_label: it.label, reason: '' }); }} className="text-[10px] underline" style={{ color: SUB, background: 'none', border: 0 }}>N/A?</button>}<Pill k={key}>{STATUS_WORDS[it.status] || it.status}</Pill></span></div>; })}</div>; })}
        </div>
        <div className="grid gap-3 content-start order-first md:order-none">
          {r.next_move && <div className="rounded-lg p-3 grid gap-1 text-[12px]" {...partOf(p.parts, 'next', { border: '2px solid ' + INK })} data-testid="order-next-move"><PartWord parts={p.parts} name="next" /><b className="text-[13px]">Where it is and where it goes next</b><NextMove m={r.next_move} link={r.links && r.links.nextrade} /></div>}
          <div className="rounded-lg p-3 grid gap-1.5" {...partOf(p.parts, 'missing', { border: '2px solid ' + (missing.length ? S.blocked[0] : S.done[0]) })}><PartWord parts={p.parts} name="missing" /><b className="text-[13px]" style={{ color: missing.length ? S.blocked[0] : S.done[0] }}>{missing.length ? 'Missing — ' + missing.length + ' item' + (missing.length === 1 ? '' : 's') : 'Nothing missing for the stages reached'}</b>
            <ol className="text-[12px] grid gap-1" style={{ margin: 0, paddingLeft: 18 }}>{missing.map(function (it) { return <li key={it.key}>{it.label}</li>; })}</ol></div>
          {r.next_action && <div className="rounded-lg p-3" style={{ background: INK, color: '#ffffff' }}><div className="text-[10px] uppercase opacity-75">Next action</div><b className="text-[13px]">{r.next_action}</b></div>}
          <div className="flex flex-wrap gap-2 text-[11px]">{j.closing_allowed === false && <span style={{ color: SUB }}>{'Closing from the Hub: off (' + (j.closing_blocked_why || '') + ')'}</span>}{r.links.nextrade && <a href={r.links.nextrade} target="_blank" rel="noreferrer" style={{ color: '#0f5c8c', border: '1px solid ' + LINE, borderRadius: 5, padding: '3px 9px' }}>Order in Nextrade ↗</a>}<a href={r.links.hub} style={{ color: '#0f5c8c', border: '1px solid ' + LINE, borderRadius: 5, padding: '3px 9px' }}>Link to this report</a></div>
          <div className="rounded-lg p-3 grid gap-1 text-[12px]" style={{ border: '1px solid ' + LINE }}><b>Closing</b>
            {j.extra.closures.length > 0 && j.extra.closures.map(function (c, i) { return <div key={i} style={{ color: SUB }}>{'Closed (' + c.mode + ') ' + when(c.closed_at) + (c.written_to_nextrade ? ' — also closed in Nextrade' : ' — NOT closed in Nextrade') + (c.reason ? ': ' + c.reason : '')}</div>; })}
            <div>{r.closure.eligible ? <span style={{ color: S.done[0], fontWeight: 700 }}>{r.closure.forced ? 'Will be closed: ' + r.closure.words : 'Ready — closes automatically in the overnight review (when automatic closing is on).'}</span> : r.closure.held ? <span style={{ color: S.wait[0], fontWeight: 700 }}>{r.closure.words}</span> : <span style={{ color: SUB }}>{'Not ready to close: ' + (r.closure.missing || []).slice(0, 4).join('; ')}</span>}</div>
            {r.closure.forced && (r.closure.missing || []).length > 0 && <div style={{ color: S.wait[0] }}>{'Still open underneath: ' + r.closure.missing.join('; ')}</div>}
          </div>
          {p.onOpenBill && costs[0] !== r.id && Array.isArray(r.bills) && <div className="rounded-lg p-3 grid gap-1 text-[12px]" style={{ border: '1px solid ' + LINE }}><b>Bills on this release</b>
            {!r.bills.length ? <span style={{ color: SUB }}>No bill linked by release number. Check the container and booking in Bills.</span> : r.bills.map(function (b) {
              return <div key={b.id}><button type="button" className="underline font-semibold" onClick={function () { p.onOpenBill({ id: b.id, bill_number: b.number, title: b.vendor, from: 'order ' + (r.release_number || r.id) }); }}>
                {(b.bill_type === 'shipping' ? 'Forwarder' : b.bill_type === 'trucking' ? 'Trucker' : 'Other') + ' · ' + (b.vendor || '') + ' ' + (b.number || '')}
              </button>{' · $' + fmt(b.total) + ' · Recorded payments $' + fmt(b.paid)}</div>;
            })}{r.bills.length > 0 && <span style={{ color: SUB }}>To confirm payment, match each bill to its share of the wire and the posted bank transaction.</span>}</div>}
          {(j.extra.archive || []).length > 0 && <div className="rounded-lg p-3 grid gap-1 text-[12px]" style={{ border: '1px solid ' + LINE }}><b>Archive history (Non issue / Corrected)</b>{j.extra.archive.map(function (a, i) { return <div key={i} style={{ color: SUB }}>{({ non_issue: 'Non issue', corrected: 'Corrected' })[a.choice] + ' — ' + (a.archived_by_name || 'someone') + ', ' + when(a.archived_at) + (a.note ? ': ' + a.note : '') + (a.restored_at ? ' · put back by ' + (a.restored_by_name || 'someone') + ', ' + when(a.restored_at) + (a.restore_note ? ': ' + a.restore_note : '') : ' · in the archive now')}</div>; })}</div>}
          {!canada && (j.extra.alerts || []).length > 0 && <div className="rounded-lg p-3 grid gap-1 text-[12px]" style={{ border: '1px solid ' + LINE }}><b>30-hour alerts</b>{j.extra.alerts.map(function (a, i) { return <div key={i} style={{ color: SUB }}>{(DL_WORDS[a.kind] || a.kind) + ' · ' + (a.sent_at ? 'emailed ' + when(a.sent_at) : (a.send_error ? 'NOT sent: ' + a.send_error : 'recorded (alerts off)')) + (a.resolved_at ? ' · resolved ' + when(a.resolved_at) + (a.resolved_why ? ' (' + a.resolved_why + ')' : '') : ' · open')}</div>; })}</div>}
        </div>
      </div>
      {p.canManage && <div className="rounded-lg p-3 grid gap-2" style={{ border: '1px solid ' + LINE, background: '#fbfcfd' }}>
        <b className="text-[12px]">Decisions on this order (each one is kept with your name and reason)</b>
        <div className="flex flex-wrap gap-2">
          {!canada && <>
            <Btn onClick={function () { setF({ mode: 'dep_not_required', reason: '' }); }}>Deposit not required…</Btn>
            {r.deposit.status === 'not_required' && <Btn onClick={function () { p.act({ action: 'set_deposit_status', order_id: r.id, status: 'required', release_number: r.release_number }, 'Deposit marked required again.'); }}>Deposit IS required</Btn>}
            <Btn onClick={function () { setF({ mode: 'link', lines: null, reason: '' }); p.call({ action: 'deposit_candidates', q: (r.customer || '').split(' ')[0] }).then(function (x) { p.setForm(function (cur) { return Object.assign({}, cur, { mode: 'link', lines: (x && x.ok) ? x.lines : [] }); }); }); }}>Match a deposit to this order…</Btn>
          </>}
          <Btn onClick={function () { setF({ mode: 'keep_open', reason: '' }); }}>Keep open…</Btn>
          <Btn onClick={function () { setF({ mode: 'force_close', reason: '' }); }}>Close anyway…</Btn>
          {r.stage !== 'closed' && j.closing_allowed !== false && <Btn onClick={function () { setF({ mode: 'close_now', reason: '' }); }}>Close now…</Btn>}
        </div>
        {(r.deposit_links || []).map(function (l) { return <div key={l.id} className="text-[11px] flex gap-2 items-center">{'Deposit matched to this order: $' + fmt(l.amount) + (l.note ? ' — ' + l.note : '')}<button type="button" onClick={function () { setF({ mode: 'unlink', link: l, reason: '' }); }} className="underline" style={{ color: S.blocked[0], background: 'none', border: 0 }}>undo</button></div>; })}
        {(r.overrides || []).map(function (o) { return <div key={o.id} className="text-[11px] flex gap-2 items-center">{({ keep_open: 'Kept open', force_close: 'Close anyway', item_na: 'N/A: ' + o.item_key })[o.kind] + ' — ' + o.by_name + ': ' + o.reason}<button type="button" onClick={function () { p.act({ action: 'end_override', id: o.id }, 'Override ended.'); }} className="underline" style={{ color: S.blocked[0], background: 'none', border: 0 }}>end</button></div>; })}
        {!canada && f.mode === 'link' && <div className="grid gap-1.5"><div className="text-[11px]" style={{ color: SUB }}>Money IN with something still free (not matched to an invoice). Pick it and the amount that is this order’s deposit. This only records which order the money is for; it does not post a payment.</div>
          <div className="flex gap-2 flex-wrap"><input id="nt-om-dq" placeholder="name" value={f.q || ''} onChange={function (e) { setF({ q: e.target.value }); }} className="px-2 py-1 rounded text-[11px] nt-light" style={inp} /><input id="nt-om-da" placeholder="amount" value={f.amt || ''} onChange={function (e) { setF({ amt: e.target.value }); }} className="px-2 py-1 rounded text-[11px] nt-light" style={Object.assign({ width: 100 }, inp)} /><Btn onClick={function () { p.call({ action: 'deposit_candidates', q: f.q || '', amount: f.amt || '' }).then(function (x) { p.setForm(function (cur) { return Object.assign({}, cur, { lines: (x && x.ok) ? x.lines : [] }); }); }); }}>Find</Btn></div>
          {f.lines === null ? <span className="text-[11px]" style={{ color: SUB }}>Loading…</span> : (f.lines || []).length === 0 ? <span className="text-[11px]" style={{ color: S.wait[0] }}>No money-in bank line with money still free matches.</span> :
            <div className="overflow-auto" style={{ maxHeight: 180, border: '1px solid ' + LINE, borderRadius: 6 }}>{f.lines.map(function (t) { return <label key={t.id} className="flex gap-2 items-center px-2 py-1 text-[11px]" style={{ borderTop: '1px solid ' + LINE, background: f.tx === t.id ? '#e6eefb' : '#ffffff' }}><input type="radio" checked={f.tx === t.id} onChange={function () { setF({ tx: t.id, linkAmt: Math.min(t.free, Number(r.deposit.required || t.free) - Number(r.deposit.matched || 0) > 0 ? Number(r.deposit.required) - Number(r.deposit.matched || 0) : t.free).toFixed(2) }); }} />{nd(t.date) + ' · ' + t.name + ' · $' + fmt(t.amount) + ' · $' + fmt(t.free) + ' free'}</label>; })}</div>}
          {f.tx && <div className="flex gap-2 items-center flex-wrap"><span className="text-[11px]">Amount for this order $</span><input id="nt-om-la" value={f.linkAmt || ''} onChange={function (e) { setF({ linkAmt: e.target.value }); }} className="px-2 py-1 rounded text-[11px] nt-light" style={Object.assign({ width: 110 }, inp)} /><input id="nt-om-ln" placeholder="note (e.g. proforma PF-112)" value={f.reason || ''} onChange={function (e) { setF({ reason: e.target.value }); }} className="px-2 py-1 rounded text-[11px] nt-light" style={Object.assign({ width: 240 }, inp)} /><Btn dark disabled={p.busy} onClick={function () { p.act({ action: 'link_deposit', order_id: r.id, release_number: r.release_number, bank_transaction_id: f.tx, amount: f.linkAmt, note: f.reason }, 'Deposit matched to this order.'); }}>Match it</Btn></div>}
        </div>}
        {((!canada && f.mode === 'dep_not_required') || f.mode === 'keep_open' || f.mode === 'force_close' || f.mode === 'close_now' || f.mode === 'unlink' || (!canada && f.na)) && <div className="flex gap-2 items-center flex-wrap">
          <span className="text-[12px] font-bold">{f.na ? 'Mark “' + f.na_label + '” not applicable — why?' : ({ dep_not_required: 'Why is no deposit needed?', keep_open: 'Why keep it open (the overnight review will not close it)?', force_close: 'Why close it although something is open?', close_now: 'Close it now in the Hub and in Nextrade — why?', unlink: 'Why undo this deposit match?' })[f.mode]}</span>
          <input id="nt-om-reason" autoFocus value={f.reason || ''} onChange={function (e) { setF({ reason: e.target.value }); }} placeholder="reason (required)" className="px-2 py-1 rounded text-[12px] nt-light" style={Object.assign({ flex: '1 1 300px' }, inp)} />
          <Btn dark disabled={p.busy || String(f.reason || '').trim().length < 5} onClick={function () {
            var rs = String(f.reason || '').trim();
            if (f.na) { p.act({ action: 'override', kind: 'item_na', item_key: f.na, order_id: r.id, reason: rs, release_number: r.release_number }, 'Marked not applicable.'); return; }
            if (f.mode === 'dep_not_required') { p.act({ action: 'set_deposit_status', order_id: r.id, status: 'not_required', note: rs, release_number: r.release_number }, 'Deposit marked not required.'); }
            if (f.mode === 'keep_open' || f.mode === 'force_close') { p.act({ action: 'override', kind: f.mode, order_id: r.id, reason: rs, release_number: r.release_number }, f.mode === 'keep_open' ? 'Kept open.' : 'It will be closed in the next overnight review.'); }
            if (f.mode === 'close_now') { p.act({ action: 'close_order', order_id: r.id, reason: rs }, 'Closed in the Hub and in Nextrade.'); }
            if (f.mode === 'unlink') { p.act({ action: 'unlink_deposit', id: f.link.id, reason: rs }, 'Deposit match undone.'); }
          }}>Confirm</Btn>
          <Btn onClick={function () { p.setForm({}); }}>Cancel</Btn></div>}
      </div>}
    </div>
  </div>;
}

// v55.83-TM (Max, Nov 17: "Need a reconciliation of orders release numbers from NT warehouse that do not have a linked KTC invoice
// from June 2026 on ... links should lead to something to fix it") — every warehouse order (main + obsolete) since the date whose
// release is on no active KTC invoice, grouped by what is wrong, each with the button that fixes it.
var REC_GROUPS = [['none', 'No invoice at all', 'blocked'], ['in_notes', 'Only in an invoice’s notes', 'wait'], ['cancelled_only', 'Only on cancelled / void invoices', 'blocked'], ['no_release', 'No release number in Nextrade', 'wait'], ['po_so_only', 'Linked the Wave way (P.O./S.O.) — Release # empty', 'prog'], ['linked', 'Invoice linked', 'done']];
function ReconView(p) {
  var s1 = useState(null); var d = s1[0]; var setD = s1[1];
  var s2 = useState('2026-06-01'); var since = s2[0]; var setSince = s2[1];
  var s3 = useState('problems'); var g = s3[0]; var setG = s3[1];
  var s4 = useState(''); var err = s4[0]; var setErr = s4[1];
  var s5 = useState(''); var q = s5[0]; var setQ = s5[1];
  var s6 = useState('shipped'); var ph = s6[0]; var setPh = s6[1]; // v55.83-VH — warehouse phase: shipped first (the real alarm)
  var [completed, setCompleted] = useState(false);
  var read = useRef(0);
  function load(sv) {
    var current = ++read.current;
    setD(null); setErr('');
    return p.call({ action: 'reconcile', since: sv || since }).then(function (j) {
      if (current !== read.current) { return; }
      if (j && j.ok) { setD(j); } else { setErr((j && j.error) || 'Could not build the reconciliation.'); }
    });
  }
  useEffect(function () { load(); }, [p.refresh]); // eslint-disable-line
  if (err) { return <div className="px-3 py-3 text-[12px] font-bold" style={{ color: S.blocked[0] }}>{'⛔ ' + err}</div>; }
  if (!d) { return <div className="px-3 py-3 text-[12px]" style={{ color: SUB }}>Comparing every warehouse release with the KTC invoices…</div>; }
  var allRows = d.rows || [];
  function inPhase(r) { return ph === 'all' || (r.phase || 'other') === ph; }
  function isCompleted(r) { return !!(r.invoice_review && r.invoice_review.completed); }
  var scoped = allRows.filter(inPhase);
  var completedCount = scoped.filter(isCompleted).length;
  var tabRows = allRows.filter(function (r) { return isCompleted(r) === completed; });
  // VH (Max 19 Nov) — shipped orders with no invoice are kept apart from orders not shipped yet and from other statuses
  var phCnt = { shipped: 0, not_shipped: 0, other: 0 }; tabRows.forEach(function (r) { var k = r.phase || 'other'; phCnt[k] = (phCnt[k] || 0) + 1; });
  var rows = tabRows.filter(inPhase);
  function group(r) { return completed ? r.invoice_review.choice : r.state; }
  var cnt = {}; rows.forEach(function (r) { var key = group(r); cnt[key] = (cnt[key] || 0) + 1; });
  var t = q.trim().toLowerCase();
  var shown = rows.filter(function (r) { if (g === 'problems' ? r.state === 'po_so_only' : (g !== 'all' && group(r) !== g)) { return false; } return !t || (r.release_number + ' ' + r.order_id + ' ' + r.customer).toLowerCase().indexOf(t) >= 0; });
  var poIds = completed ? [] : rows.filter(function (r) { return r.state === 'po_so_only'; }).reduce(function (a, r) { return a.concat(r.po_so.map(function (i) { return i.id; })); }, []);
  var groups = completed
    ? [['all', 'Everything', 'na']].concat(['corrected', 'invoice_created', 'non_issue', 'linked'].map(function (key) { return [key, REVIEW_WORDS[key], 'done']; }))
    : [['problems', 'Needs an invoice or a fix', 'blocked']].concat(REC_GROUPS.filter(function (x) { return x[0] !== 'linked' || cnt.linked; })).concat([['all', 'Everything', 'na']]);
  function save(r, choice, note) {
    return p.saveReview(r, r.source, d.source, choice, note).then(function (saved) {
      if (!saved) { return false; }
      if (saved.reload) { return load().then(function () { return true; }); }
      setD(function (current) {
        if (!current || current.source !== d.source) { return current; }
        return Object.assign({}, current, { rows: current.rows.map(function (x) {
          return x.source === r.source && x.order_id === r.order_id && x.release_number === r.release_number
            ? Object.assign({}, x, { invoice_review: saved.invoice_review }) : x;
        }) });
      });
      return true;
    });
  }
  function csv() {
    var head = ['Release', 'Order', 'Source', 'Customer', 'Date', 'Date kind', 'Warehouse status', 'Shipped?', 'Invoice review', 'Invoice finding', 'Linked invoices', 'Invoices (P.O./S.O.)', 'Cancelled invoices', 'Invoices whose notes mention it', 'Possible invoices (same customer, no release)'];
    var lines = [head].concat(shown.map(function (r) { return [r.release_number, r.order_id, r.source, r.customer, r.date, r.date_kind, r.status, ({ shipped: 'Shipped', not_shipped: 'Not shipped yet', other: 'Other status' })[r.phase] || 'Other status', reviewWords(r.invoice_review), r.words, (r.linked || []).map(function (i) { return i.number; }).join(' '), r.po_so.map(function (i) { return i.number; }).join(' '), r.cancelled.map(function (i) { return i.number; }).join(' '), (r.in_notes || []).map(function (i) { return i.number; }).join(' '), r.suggestions.map(function (i) { return i.number + ' ' + i.date; }).join(' | ')]; }));
    var text = lines.map(function (l) { return l.map(function (c) { var v = String(c === null || c === undefined ? '' : c); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = 'ktc-invoice-review-' + (completed ? 'completed' : 'open') + '-since-' + d.since + '.csv'; a.click();
  }
  function invBtn(i, label) { return <button key={i.id} type="button" onClick={function () { p.openInvoice(i.id); }} className="underline font-bold" style={{ color: '#0f5c8c', background: 'none', border: 0, padding: 0 }} title="Open this invoice in the editor">{(label || '✏ ') + i.number}</button>; }
  return <div style={{ borderTop: '1px solid ' + LINE }}>
    <div className="flex flex-wrap items-center gap-2 px-3 py-2" style={{ background: '#fbfcfd' }}>
      <b className="text-[13px]">🔎 Warehouse releases with no KTC invoice</b>
      <span className="text-[11px]" style={{ color: SUB }}>since</span>
      <input type="date" value={since} onChange={function (e) { setSince(e.target.value); }} className="px-2 py-0.5 rounded text-[11px] nt-light" style={{ border: '1px solid ' + LINE, color: INK, background: '#ffffff' }} />
      <Btn disabled={p.busy} onClick={function () { load(since); }}>Check again</Btn>
      <span className="text-[11px]" style={{ color: SUB }}>{d.orders_checked + ' warehouse orders read (main + obsolete). Date = shipped, else load date, else created. Cancelled and test orders are left out.'}</span>
      <div className="flex-1" />
      <Btn onClick={csv}>⬇ CSV</Btn>
    </div>
    <div className="flex flex-wrap gap-2 px-3 pt-2" role="group" aria-label="Invoice review status">
      {[[false, 'Open', scoped.length - completedCount], [true, 'Completed', completedCount]].map(function (x) {
        return <button key={x[1]} type="button" aria-pressed={completed === x[0]} onClick={function () { setCompleted(x[0]); setG('all'); }} className="px-3 py-1.5 rounded-lg text-[12px] font-bold" style={{ border: '1px solid ' + LINE, background: completed === x[0] ? INK : '#ffffff', color: completed === x[0] ? '#ffffff' : INK }}>{x[1] + ' · ' + x[2]}</button>;
      })}
    </div>
    <div className="flex flex-wrap gap-1.5 px-3 pt-2 items-center">
      <span className="text-[11px] font-bold" style={{ color: SUB }}>Warehouse status:</span>
      {[['shipped', 'Shipped', 'blocked'], ['not_shipped', 'Not shipped yet', 'wait'], ['other', 'Other statuses', 'na'], ['all', 'All statuses', 'na']].map(function (x) {
        var n = x[0] === 'all' ? tabRows.length : (phCnt[x[0]] || 0);
        return <button key={x[0]} type="button" onClick={function () { setPh(x[0]); }} className="px-3 py-1 rounded-full text-[11px] font-bold" style={ph === x[0] ? { background: INK, color: '#ffffff' } : { background: '#ffffff', color: n && x[2] === 'blocked' ? S.blocked[0] : INK, border: '1px solid ' + LINE }}>{x[1] + ' · ' + n}</button>; })}
      {!completed && ph === 'not_shipped' && <span className="text-[11px]" style={{ color: SUB }}>An invoice may still be due before shipping.</span>}
    </div>
    <div className="flex flex-wrap gap-1.5 px-3 py-2 items-center">
      {groups.map(function (x) {
        var n = x[0] === 'problems' ? rows.filter(function (r) { return r.state !== 'po_so_only'; }).length : x[0] === 'all' ? rows.length : (cnt[x[0]] || 0);
        return <button key={x[0]} type="button" onClick={function () { setG(x[0]); }} className="px-3 py-1 rounded-full text-[11px] font-bold" style={g === x[0] ? { background: INK, color: '#ffffff' } : { background: '#ffffff', color: n && x[2] === 'blocked' ? S.blocked[0] : INK, border: '1px solid ' + LINE }}>{x[1] + ' · ' + n}</button>; })}
      <input value={q} onChange={function (e) { setQ(e.target.value); }} placeholder="release, order, customer…" className="px-2 py-1 rounded-lg text-[11px] nt-light" style={{ border: '1px solid ' + LINE, width: 200, color: INK, background: '#ffffff' }} />
      {(g === 'po_so_only' || g === 'all') && poIds.length > 0 && d.can_edit_invoices && <Btn dark disabled={p.busy} onClick={function () { p.copyRelease(poIds).then(function (ok) { if (ok) { load(); } }); }}>{'Copy P.O./S.O. → Release # on all ' + poIds.length}</Btn>}
    </div>
    {!completed && <div className="px-3 pb-2 text-[11px]" style={{ color: SUB }}>Some Wave invoices carry the release in P.O./S.O. Copying it into an empty Release Number links it for the profit report and records the change in the audit trail.</div>}
    <div className="overflow-auto nt-solid-head" style={{ borderTop: '1px solid ' + LINE, maxHeight: '62vh' }}>
      <table className="w-full text-[11px]" style={{ minWidth: 1000 }}>
        <thead><tr>{['Release · order', 'Customer', 'Date', 'Warehouse status', 'Invoice finding', 'Invoice review'].map(function (h) { return <th key={h} className="px-2 py-1.5 text-left font-semibold sticky top-0" style={{ background: BG, color: SUB, borderBottom: '1px solid ' + LINE }}>{h}</th>; })}</tr></thead>
        <tbody>{shown.map(function (r) {
          var grp = REC_GROUPS.filter(function (x) { return x[0] === r.state; })[0] || ['', r.state, 'na'];
          return <tr key={r.source + ':' + r.order_id} style={{ borderBottom: '1px solid ' + LINE, boxShadow: !completed && grp[2] === 'blocked' ? 'inset 3px 0 0 ' + S.blocked[0] : 'none' }}>
            <td className="px-2 py-1.5"><b style={{ fontFamily: 'ui-monospace, Consolas, monospace' }}>{r.release_number || '—'}</b><div style={{ color: SUB }}>{(r.source === 'obsolete' ? 'obsolete order ' : 'order ') + r.order_id}{r.link && <a href={r.link} target="_blank" rel="noreferrer" style={{ color: '#0f5c8c', marginLeft: 6 }}>Nextrade ↗</a>}</div></td>
            <td className="px-2 py-1.5">{r.customer || '—'}</td>
            <td className="px-2 py-1.5 whitespace-nowrap">{nd(r.date)}<div style={{ color: SUB }}>{r.date_kind}</div></td>
            <td className="px-2 py-1.5">{r.status || '—'}</td>
            <td className="px-2 py-1.5" style={{ maxWidth: 320 }}><Pill k={completed && r.state !== 'linked' ? 'na' : grp[2]}>{grp[1]}</Pill><div className="mt-0.5">{r.words}</div>
              {(r.linked || []).map(function (i) { return <div key={i.id}>{invBtn(i)}<span style={{ color: SUB }}>{i.approval ? ' · ' + i.approval.replaceAll('_', ' ') : ''}</span></div>; })}
            </td>
            <td className="px-2 py-1.5"><div className="grid gap-1 justify-items-start">
              <InvoiceReview review={r.invoice_review} canManage={d.can_manage} busy={p.busy} onSave={function (choice, note) { return save(r, choice, note); }} />
              {!completed && <>
              {r.state === 'po_so_only' && r.po_so.map(function (i) { return <div key={i.id} className="flex gap-1 items-center flex-wrap">{invBtn(i)}{d.can_edit_invoices && <button type="button" disabled={p.busy} onClick={function () { p.copyRelease([i.id]).then(function (ok) { if (ok) { load(); } }); }} className="px-1.5 rounded text-[10px] font-bold" style={{ background: S.prog[0], color: '#ffffff', border: 0 }}>copy to Release #</button>}</div>; })}
              {r.state === 'in_notes' && (r.in_notes || []).map(function (i) { return <div key={i.id}>{invBtn(i, '✏ Open ')}<span style={{ color: SUB }}>{' — type ' + r.release_number + ' in Release Number'}</span></div>; })}
              {r.state === 'cancelled_only' && r.cancelled.map(function (i) { return <div key={i.id}>{invBtn(i, 'See cancelled ')}</div>; })}
              {(r.state === 'none' || r.state === 'cancelled_only' || r.state === 'in_notes') && r.suggestions.length > 0 && <div className="grid gap-0.5"><span style={{ color: SUB }}>Maybe one of these (same customer, no release number) — open it and type the release:</span>{r.suggestions.map(function (i) { return <div key={i.id}>{invBtn(i)}<span style={{ color: SUB }}>{' · ' + nd(i.date) + ' · $' + fmt(i.total)}</span></div>; })}</div>}
              {(r.state === 'none' || r.state === 'cancelled_only') && <button type="button" onClick={p.newInvoice} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: S.blocked[0], color: '#ffffff', border: 0 }}>{'＋ New invoice for ' + (r.release_number || 'this order')}</button>}
              {r.state === 'no_release' && (r.link ? <a href={r.link} target="_blank" rel="noreferrer" className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: S.wait[0], color: '#ffffff' }}>Open the order in Nextrade — fill the release ↗</a> : <span style={{ color: SUB }}>Fill the release number on this order in Nextrade.</span>)}
              </>}
            </div></td></tr>; })}
          {shown.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-center" style={{ color: SUB }}>Nothing in this group.</td></tr>}</tbody>
      </table>
    </div>
  </div>;
}
