'use client';
// My day — "Out of the ordinary" (super admin try-out, 5 Dec 2026). Max: "My Day ... super admin like things to show me things that
// are weird". One screen, plain words, each card opens to its lines, each line opens the real record.
// Built ON the existing super-admin watch (ADH): it asks /api/super-admin/watch exactly as /watch does (the server refuses anyone but
// the super admin) and only re-groups the answer (src/lib/myday-super.js). Nothing on a bill or invoice is changed here.
// Max 8 Dec 2026: each line has ✓ Confirm and ✕ Remove. Confirmed lines leave their card and stay listed under ✓ Confirmed; removed
// lines are hidden under Removed (never deleted). Undo puts a line back. Each choice is saved by the watch route (hub_audit_log).
// Opening a record uses the work feed's own hand-over (props.onOpen = page.jsx openFromFeed) and the existing InvoicePeek.
// v55.83-AKM (Max 26 Dec 2026: "Out of ordinary should include when shipments are in wrong status and take me to the page that shows order
// stage and what is missing" · "Make sure I continue to see the other matters in out of ordinary exactly like before") — shipments have a
// section of their own on top: the rows of the Orders screen (order-monitor 'report', read only), judged by order-status-watch.js. Bills and
// invoices, their counts, their order and their look are not touched by it, whether the shipments could be read or not.
// US and Egypt are two businesses: two separate sections, never one list or one total.
import React, { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { MYDAY_PERIODS, mydayCards } from '../lib/myday-super';
import { wrongStatus } from '../lib/order-status-watch';
import { hereBecause } from './PhoneAlerts';
import InvoicePeek from './InvoicePeek';

var GOLD = '#f5b800';
var INK = '#1a1203';
var LINE = '#303a46';
var PANEL = '#0b0d10';
var DIM = '#b0b8c4';
var SEV = { high: { bg: '#dc2626', word: 'HIGH' }, medium: { bg: '#ea580c', word: 'MEDIUM' }, low: { bg: '#ca8a04', word: 'LOW' } };
var SHOW_FIRST = 50;

function money(x) { var n = Math.round((Number(x) || 0) * 100) / 100; return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function plainNum(x) { return (Math.round((Number(x) || 0) * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }); }
function todayStr() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

function Btn(p) {
  return <button type="button" onClick={p.onClick} title={p.title} disabled={p.disabled}
    style={{ border: '1px solid ' + (p.on ? GOLD : LINE), background: p.on ? GOLD : 'transparent', color: p.on ? INK : '#ffffff', padding: '4px 10px', fontSize: 12, fontWeight: 700, borderRadius: 2, cursor: p.disabled ? 'default' : 'pointer', opacity: p.disabled ? 0.5 : 1 }}>{p.children}</button>;
}
function SevBlock(p) { var s = SEV[p.sev] || SEV.low; return <span style={{ display: 'inline-block', background: s.bg, color: '#ffffff', padding: '1px 6px', fontSize: 10, fontWeight: 800, letterSpacing: 0.4, minWidth: 54, textAlign: 'center' }}>{s.word}</span>; }

export default function MyDaySuperTab(props) {
  var [data, setData] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState(false);
  var [period, setPeriod] = useState('30');
  var [open, setOpen] = useState({});
  var [showAll, setShowAll] = useState({});
  var [peekId, setPeekId] = useState(null);
  var [saving, setSaving] = useState('');
  var [showDone, setShowDone] = useState({});
  var [ships, setShips] = useState(null); // v55.83-AKM: { rows, source, at } of the Orders screen, or { error }

  // Confirm / Remove / Undo one line — saved first, then the line moves (nothing moves when the save fails)
  function decide(f, decision) {
    var key = f._key; if (!key) { return; }
    setSaving(key); setErr('');
    hubFetch('/api/super-admin/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'decide', key: key, decision: decision, title: f.title || '', ref: f.ref || '', area: f.area || '', kind: f.kind || '' }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!(j && j.ok)) { setErr((j && j.error) || 'Not saved. Try again.'); return; }
        setData(function (d0) { var d = Object.assign({}, d0); var m = Object.assign({}, d0.decisions || {}); if (decision === 'undo') { delete m[key]; } else { m[key] = { decision: decision, at: j.at, by_name: 'you', note: '' }; } d.decisions = m; return d; });
      })
      .catch(function () { setErr('Not saved — the Hub could not be reached. Try again.'); })
      .finally(function () { setSaving(''); });
  }
  function DecideBtn(p) {
    var c = p.kind === 'confirm' ? '#16a34a' : p.kind === 'remove' ? '#dc2626' : LINE;
    return <button type="button" data-decide={p.kind} disabled={!!saving} onClick={p.onClick} title={p.title}
      style={{ border: '1px solid ' + c, background: p.kind === 'confirm' ? '#16a34a' : 'transparent', color: '#ffffff', padding: '4px 8px', fontSize: 12, fontWeight: 800, borderRadius: 2, cursor: saving ? 'default' : 'pointer', opacity: saving === p.k ? 0.5 : 1 }}>{p.children}</button>;
  }

  function load() {
    setBusy(true); setErr('');
    hubFetch('/api/super-admin/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'load' }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.ok) { setData(j); } else { setErr((j && j.error) || 'The list could not be read. Nothing was changed.'); } })
      .catch(function () { setErr('The list could not be read right now. Nothing was changed. Try ↻ Refresh.'); })
      .finally(function () { setBusy(false); });
    hubFetch('/api/accounting/order-monitor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'report', user_id: props.userProfile && props.userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { setShips(j && j.ok ? { rows: j.rows || [], source: j.source, at: Date.now() } : { error: (j && j.error) || 'no answer' }); })
      .catch(function () { setShips({ error: 'the Hub could not be reached' }); });
  }
  useEffect(function () { load(); }, []); // eslint-disable-line

  var cards = data ? mydayCards(data, period, todayStr()) : null;
  // a wrong status is about now, so the period above does not hide one
  var shipCards = data && ships && ships.rows ? mydayCards({ findings: wrongStatus(ships.rows, ships.at, ships.source), decisions: data.decisions }, 'all', todayStr()) : null;

  // open the real record, the same way the work feed does
  function openItem(card, f) {
    var info = { title: f.title, todo: f.detail };
    if (card.area === 'order') { // that order alone, with the problem, its stage, what is missing and how to finish it on top; Back comes back here
      hereBecause('/?order=' + f.id, { title: f.title, body: f.when || '', point: f.point, from: 'Out of the ordinary' });
      if (props.onOpen) { props.onOpen({ kind: 'order', id: f.id, source: f.source, release: f.ref }, { title: f.title, todo: '', back: { tab: 'mydaysuper', label: 'Out of the ordinary' } }); }
      return;
    }
    if (card.area === 'bill') { if (props.onOpen) { props.onOpen({ kind: 'bill', id: f.id, bill_number: f.ref, title: f.title }, info); } return; }
    if (card.area === 'invoice') { setPeekId(f.id); return; }
    if (card.area === 'egypt_invoice') { if (props.onOpen) { props.onOpen({ kind: 'invoice', id: f.id }, info); } }
  }
  function openWord(area) { return area === 'bill' ? 'Open bill →' : area === 'invoice' ? 'Look' : 'Open in Sales →'; }

  function Section(p) {
    var list = (cards && cards[p.biz]) || [];
    var usd = p.biz === 'US';
    return (
      <div style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, borderBottom: '1px solid ' + LINE, paddingBottom: 4, marginBottom: 6 }}>
          <div style={{ fontFamily: '"Space Grotesk", Inter, sans-serif', fontSize: 15, fontWeight: 700 }}>{usd ? '🇺🇸 US business' : '🇪🇬 Egypt business'}</div>
          <span style={{ fontSize: 11, color: DIM }}>{usd ? 'bills and invoices · USD' : 'Egypt invoices · amounts as entered (EGP)'}</span>
        </div>
        {list.length === 0 && <div style={{ fontSize: 12, color: DIM, padding: '6px 0' }}>Nothing open out of the ordinary in this period.</div>}
        {list.map(function (c) {
          var isOpen = open[c.key] === true;
          var rows = showAll[c.key] ? c.items : c.items.slice(0, SHOW_FIRST);
          return (
            <div key={c.key} data-myday-card={c.key} style={{ border: '1px solid ' + LINE, borderLeft: '4px solid ' + (SEV[c.severity] || SEV.low).bg, background: PANEL, marginBottom: 6 }}>
              <button type="button" onClick={function () { setOpen(function (o0) { var o = Object.assign({}, o0); o[c.key] = !o0[c.key]; return o; }); }}
                style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '8px 10px', background: 'transparent', color: '#ffffff', border: 'none', textAlign: 'left', cursor: 'pointer' }}>
                <SevBlock sev={c.severity} />
                <span style={{ flex: 1, fontSize: 13, fontWeight: 700 }}>{c.title}</span>
                <span style={{ fontSize: 12, color: DIM, fontFamily: '"JetBrains Mono", monospace' }}>{usd ? money(c.total) : plainNum(c.total)}</span>
                <span style={{ fontSize: 12, color: GOLD, fontWeight: 800, minWidth: 70, textAlign: 'right' }}>{isOpen ? 'Hide ▴' : 'Show ' + c.count + ' ▾'}</span>
              </button>
              {isOpen && (
                <div style={{ borderTop: '1px solid ' + LINE, overflowX: 'auto' }}>
                  <div style={{ minWidth: 860 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '64px 92px minmax(150px,1fr) 110px 110px minmax(240px,2fr) 250px', columnGap: 14, fontSize: 11, color: DIM, fontWeight: 700, padding: '4px 10px', borderBottom: '1px solid ' + LINE }}>
                      <div>Level</div><div>Date</div><div>{c.area === 'bill' ? 'Vendor' : 'Customer'}</div><div>Ref</div><div style={{ textAlign: 'right' }}>Amount</div><div>What is unusual</div><div></div>
                    </div>
                    {rows.map(function (f, i) {
                      return (
                        <div key={c.key + ':' + i} style={{ display: 'grid', gridTemplateColumns: '64px 92px minmax(150px,1fr) 110px 110px minmax(240px,2fr) 250px', columnGap: 14, fontSize: 12, padding: '5px 10px', borderBottom: '1px solid #1c232b', background: i % 2 ? '#0b0d10' : '#000000', alignItems: 'start' }}>
                          <div><SevBlock sev={f.severity} /></div>
                          <div style={{ fontFamily: '"JetBrains Mono", monospace' }}>{String(f.date || '').slice(0, 10) || '—'}</div>
                          <div style={{ fontWeight: 600 }}>{f.who || '—'}</div>
                          <div style={{ fontFamily: '"JetBrains Mono", monospace' }}>{f.ref || '—'}</div>
                          <div style={{ textAlign: 'right', fontFamily: '"JetBrains Mono", monospace' }}>{f.amount == null ? '—' : (usd ? money(f.amount) : plainNum(f.amount))}</div>
                          <div style={{ color: '#e5e7eb' }}>{c.kind === 'flagged_paid' ? '' : <b style={{ color: '#ffffff' }}>{f.title}. </b>}{f.detail}</div>
                          <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap' }}>{f.id != null && <Btn onClick={function () { openItem(c, f); }} title="Open the record itself (Back returns to the work feed)">{openWord(c.area)}</Btn>}
                            <DecideBtn kind="confirm" k={f._key} onClick={function () { decide(f, 'confirmed'); }} title="Looked at it — it is fine or known. Moves to ✓ Confirmed (with your name and the time).">✓ Confirm</DecideBtn>
                            <DecideBtn kind="remove" k={f._key} onClick={function () { decide(f, 'removed'); }} title="Not a real problem — hide it. Kept under Removed; Undo brings it back.">✕ Remove</DecideBtn></div>
                        </div>
                      );
                    })}
                    {c.items.length > SHOW_FIRST && !showAll[c.key] && <div style={{ padding: '6px 10px' }}><Btn onClick={function () { setShowAll(function (s0) { var s = Object.assign({}, s0); s[c.key] = true; return s; }); }}>Show all {c.count}</Btn></div>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {DoneGroup({ biz: p.biz, which: 'confirmed', usd: usd })}
        {DoneGroup({ biz: p.biz, which: 'removed', usd: usd })}
      </div>
    );
  }

  // v55.83-AKM — shipments in a wrong status. Each line is a small block, so nothing has to be dragged sideways on a phone.
  function ShipLine(f, last) {
    return <div key={f._key} data-myday-ship={f.id} style={{ borderTop: '1px solid ' + LINE, padding: '10px 12px 12px', background: '#000000' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '2px 10px', flexWrap: 'wrap', fontSize: 14 }}>
        <b style={{ fontFamily: '"JetBrains Mono", monospace' }}>{f.ref || '—'}</b>
        <span dir="auto" style={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{f.who || '—'}</span>
      </div>
      <div style={{ color: '#e5e7eb', fontSize: 13, lineHeight: 1.5, marginTop: 3, overflowWrap: 'anywhere' }}>{f.detail}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>{last}</div>
    </div>;
  }
  function Ships() {
    var list = (shipCards && shipCards.US) || []; var card = { area: 'order' };
    var done = shipCards ? shipCards.confirmed.US.concat(shipCards.removed.US) : [];
    var count = list.reduce(function (n, c) { return n + c.count; }, 0);
    return (
      <div data-myday-ships={shipCards ? count : ''} style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '2px 8px', flexWrap: 'wrap', borderBottom: '1px solid ' + LINE, paddingBottom: 4, marginBottom: 6 }}>
          <div style={{ fontFamily: '"Space Grotesk", Inter, sans-serif', fontSize: 15, fontWeight: 700 }}>🚚 Shipments in a wrong status{shipCards ? ' (' + count + ')' : ''}</div>
          <span style={{ fontSize: 11, color: DIM }}>as they are now, any period</span>
        </div>
        {ships && ships.error && <div style={{ border: '1px solid #dc2626', background: '#1f0a0a', color: '#fecaca', padding: '8px 10px', fontSize: 13 }}>{'The shipments could not be read: ' + ships.error + ' Press ↻ Refresh to try again.'}</div>}
        {!shipCards && !(ships && ships.error) && !err && <div style={{ fontSize: 13, color: DIM, padding: '6px 0' }}>Reading the shipments…</div>}
        {shipCards && list.length === 0 && <div style={{ fontSize: 12, color: DIM, padding: '6px 0' }}>Every shipment is in the right status.</div>}
        {list.map(function (c) {
          var isOpen = open[c.key] === undefined ? c.severity === 'high' : open[c.key]; // only what is late opens by itself, so the other matters stay near
          return (
            <div key={c.key} data-myday-card={c.key} style={{ border: '1px solid ' + LINE, borderLeft: '4px solid ' + (SEV[c.severity] || SEV.low).bg, background: PANEL, marginBottom: 6 }}>
              <button type="button" onClick={function () { setOpen(function (o0) { var o = Object.assign({}, o0); o[c.key] = !isOpen; return o; }); }}
                style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '8px 10px', background: 'transparent', color: '#ffffff', border: 'none', textAlign: 'left', cursor: 'pointer' }}>
                <SevBlock sev={c.severity} />
                <span style={{ flex: 1, fontSize: 13, fontWeight: 700 }}>{c.title}</span>
                <span style={{ fontSize: 12, color: GOLD, fontWeight: 800, minWidth: 70, textAlign: 'right' }}>{isOpen ? 'Hide ▴' : 'Show ' + c.count + ' ▾'}</span>
              </button>
              {isOpen && c.items.map(function (f) {
                return ShipLine(f, <><Btn on onClick={function () { openItem(card, f); }} title="Its stage, what is missing and how to finish it">Open the order →</Btn>
                  <DecideBtn kind="confirm" k={f._key} onClick={function () { decide(f, 'confirmed'); }} title="Looked at it — it is fine or known. Moves to ✓ Confirmed (with your name and the time).">✓ Confirm</DecideBtn>
                  <DecideBtn kind="remove" k={f._key} onClick={function () { decide(f, 'removed'); }} title="Not a real problem — hide it. Kept under Removed; Undo brings it back.">✕ Remove</DecideBtn></>);
              })}
            </div>
          );
        })}
        {done.length > 0 && (
          <div style={{ border: '1px solid ' + LINE, borderLeft: '4px solid #6b7280', background: PANEL, marginTop: 8 }}>
            <button type="button" onClick={function () { setShowDone(function (s0) { var s1 = Object.assign({}, s0); s1.ships = !s0.ships; return s1; }); }}
              style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '8px 10px', background: 'transparent', color: '#ffffff', border: 'none', textAlign: 'left', cursor: 'pointer' }}>
              <span style={{ flex: 1, fontSize: 13, fontWeight: 700 }}>{'Shipments you confirmed or removed (' + done.length + ')'}</span>
              <span style={{ fontSize: 12, color: GOLD, fontWeight: 800 }}>{showDone.ships ? 'Hide ▴' : 'Show ▾'}</span>
            </button>
            {showDone.ships && done.map(function (f) {
              var d = f._dec || {};
              return ShipLine(f, <><span style={{ fontSize: 12, color: DIM }}>{(d.decision === 'confirmed' ? 'Confirmed' : 'Removed') + ' by ' + (d.by_name || 'someone') + (d.at ? ' · ' + new Date(d.at).toLocaleString() : '')}</span>
                <Btn onClick={function () { openItem(card, f); }}>Open the order →</Btn>
                <DecideBtn kind="undo" k={f._key} onClick={function () { decide(f, 'undo'); }} title="Put this line back">↩ Undo</DecideBtn></>);
            })}
          </div>
        )}
      </div>
    );
  }

  // ✓ Confirmed (open by default) and Removed (closed) — each line keeps who / when, Open and Undo
  function DoneGroup(p) {
    var rows = (cards && cards[p.which] && cards[p.which][p.biz]) || [];
    if (!rows.length) { return null; }
    var gk = p.which + ':' + p.biz; var isOpen = showDone[gk] != null ? showDone[gk] : p.which === 'confirmed';
    var color = p.which === 'confirmed' ? '#16a34a' : '#6b7280';
    return (
      <div data-done-group={p.which} style={{ border: '1px solid ' + LINE, borderLeft: '4px solid ' + color, background: PANEL, marginTop: 8 }}>
        <button type="button" onClick={function () { setShowDone(function (s0) { var s1 = Object.assign({}, s0); s1[gk] = !isOpen; return s1; }); }}
          style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '8px 10px', background: 'transparent', color: '#ffffff', border: 'none', textAlign: 'left', cursor: 'pointer' }}>
          <span style={{ background: color, color: '#ffffff', padding: '1px 6px', fontSize: 10, fontWeight: 800, minWidth: 54, textAlign: 'center' }}>{p.which === 'confirmed' ? '✓ OK' : 'HIDDEN'}</span>
          <span style={{ flex: 1, fontSize: 13, fontWeight: 700 }}>{(p.which === 'confirmed' ? '✓ Confirmed' : 'Removed') + ' (' + rows.length + ')'}</span>
          <span style={{ fontSize: 12, color: GOLD, fontWeight: 800 }}>{isOpen ? 'Hide ▴' : 'Show ▾'}</span>
        </button>
        {isOpen && <div style={{ borderTop: '1px solid ' + LINE, overflowX: 'auto' }}><div style={{ minWidth: 860 }}>
          {rows.map(function (f) {
            var d = f._dec || {};
            return <div key={f._key} style={{ display: 'grid', gridTemplateColumns: '92px minmax(150px,1fr) 110px 110px minmax(240px,2fr) 210px 170px', columnGap: 14, fontSize: 12, padding: '5px 10px', borderBottom: '1px solid #1c232b' }}>
              <div style={{ fontFamily: '"JetBrains Mono", monospace' }}>{String(f.date || '').slice(0, 10) || '—'}</div>
              <div style={{ fontWeight: 600 }}>{f.who || '—'}</div>
              <div style={{ fontFamily: '"JetBrains Mono", monospace' }}>{f.ref || '—'}</div>
              <div style={{ textAlign: 'right', fontFamily: '"JetBrains Mono", monospace' }}>{f.amount == null ? '—' : (p.usd ? money(f.amount) : plainNum(f.amount))}</div>
              <div style={{ color: '#e5e7eb' }}><b style={{ color: '#ffffff' }}>{f.title}. </b>{f.detail}</div>
              <div style={{ color: DIM }}>{(p.which === 'confirmed' ? 'Confirmed' : 'Removed') + ' by ' + (d.by_name || 'someone') + (d.at ? ' · ' + new Date(d.at).toLocaleString() : '')}</div>
              <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>{f.id != null && <Btn onClick={function () { openItem({ area: f.area }, f); }}>{openWord(f.area)}</Btn>}
                <DecideBtn kind="undo" k={f._key} onClick={function () { decide(f, 'undo'); }} title="Put this line back in its card">↩ Undo</DecideBtn></div>
            </div>;
          })}
        </div></div>}
      </div>
    );
  }

  return (
    <div data-hub-look="black" style={{ background: '#000000', color: '#ffffff', minHeight: '100%', padding: 12, fontFamily: 'Inter, system-ui, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', borderBottom: '2px solid #ffffff', paddingBottom: 8, marginBottom: 10 }}>
        <div style={{ fontFamily: '"Space Grotesk", Inter, sans-serif', fontSize: 20, fontWeight: 700 }}>My day · out of the ordinary</div>
        <span style={{ fontSize: 10, fontWeight: 800, background: GOLD, color: INK, padding: '2px 6px', borderRadius: 2 }}>TRY-OUT · SUPER ADMIN</span>
        <span style={{ fontSize: 11, color: DIM }}>What looks unusual in bills and invoices, in plain words. Open a line, then ✓ Confirm it (it stays under ✓ Confirmed) or ✕ Remove it (hidden; Undo brings it back). Bills and invoices are never changed here.</span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, color: DIM, fontWeight: 700 }}>Period</span>
        {MYDAY_PERIODS.map(function (p) { return <Btn key={p[0]} on={period === p[0]} onClick={function () { setPeriod(p[0]); }}>{p[1]}</Btn>; })}
        <span style={{ width: 10 }} />
        <Btn onClick={load} disabled={busy} title="Read the list again">{busy ? 'Reading…' : '↻ Refresh'}</Btn>
        {data && data.generated_at && <span style={{ fontSize: 11, color: DIM }}>Read at {new Date(data.generated_at).toLocaleTimeString()}</span>}
        <span style={{ flex: 1 }} />
        {props.onHome && <Btn onClick={props.onHome} title="Your work feed on the home screen">My work feed →</Btn>}
        <a href="/watch" style={{ fontSize: 12, color: GOLD, fontWeight: 700, textDecoration: 'none', border: '1px solid ' + LINE, padding: '4px 10px', borderRadius: 2 }} title="The full watch page with every filter and CSV">Full watch page ↗</a>
      </div>

      {err && <div style={{ marginTop: 10, border: '1px solid #dc2626', background: '#1f0a0a', color: '#fecaca', padding: '8px 10px', fontSize: 13 }}>{err}</div>}
      {!data && !err && <div style={{ marginTop: 14, fontSize: 13, color: DIM }}>Reading bills and invoices…</div>}

      {cards && (
        <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
          {['high', 'medium', 'low'].map(function (s) {
            return <div key={s} style={{ background: SEV[s].bg, color: '#ffffff', padding: '6px 12px', minWidth: 120 }}>
              <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.6 }}>{SEV[s].word}</div>
              <div style={{ fontSize: 22, fontWeight: 800, fontFamily: '"JetBrains Mono", monospace' }}>{cards.sev[s] || 0}</div>
            </div>;
          })}
          <div style={{ alignSelf: 'center', fontSize: 11, color: DIM, marginLeft: 6 }}>lines to look at{cards.start ? ' since ' + cards.start : ', all time'} · US and Egypt counted together here only as a number of lines, never money</div>
        </div>
      )}

      {(data || ships) && Ships()}
      {cards && Section({ biz: 'US' })}
      {cards && Section({ biz: 'EG' })}

      {peekId && <InvoicePeek invoiceId={peekId} onClose={function () { setPeekId(null); }}
        onEdit={function (id2) { try { window.__ntOpenInvoiceEdit = id2; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: id2 })); } catch (e1) {} setPeekId(null); if (props.onOpen) { props.onOpen({ sub: 'invoices' }, { title: 'Invoice', todo: '' }); } }} />}
    </div>
  );
}
