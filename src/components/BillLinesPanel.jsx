'use client';
// v55.83-RQ — a bill's lines and the Hub's price check (Max, Nov 9 21:10 / 21:18):
//  NexPac: "broken down for each product billed line with 2 lines. actual cost and commission line"
//  "if there is an issue that the HUB sees, then it should flag it for manual intervention"
import React, { useState, useEffect } from 'react';
import { PRICE_STATUS_LABEL, LINE_KIND_LABEL } from '../lib/bill-lines';
import { issuePlainTitle, issueFigures } from '../lib/price-issue-notes'; // v55.83-AET — plain words, never a code

var INK = '#0f172a'; var SUB = '#334155'; var MUTED = '#64748b';
function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function qtyF(n) { return n == null ? '' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 }); }
function rateF(n) { return n == null ? '' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 5 }); }

// v55.83-RV (Max, Nov 9 22:47: "make the error message more organized and looking professionally organized") —
// one header line, then a table: issue · where · billed · expected · difference · effect · rule.
export function PriceCheckBox(p) {
  var c = p.check || {}; var st = p.status || c.status || 'not_checked';
  var flags = c.flags || []; var notes = c.notes || [];
  var done = st === 'flagged' && !!p.resolved;
  var tone = done ? { bg: '#fffbeb', bd: '#fcd34d', fg: '#78350f', chipBg: '#fef3c7' } : st === 'flagged' ? { bg: '#fff1f2', bd: '#fda4af', fg: '#881337', chipBg: '#ffe4e6' }
    : st === 'ok' ? { bg: '#f0fdf4', bd: '#86efac', fg: '#14532d', chipBg: '#dcfce7' } : { bg: '#f8fafc', bd: '#cbd5e1', fg: '#334155', chipBg: '#e2e8f0' };
  var title = done ? 'Price check — flagged, resolved by a person' : st === 'flagged' ? 'Price check — ' + flags.length + ' issue' + (flags.length === 1 ? '' : 's') + ' need a person'
    : st === 'ok' ? 'Price check — all prices match the rules' : st === 'no_rules' ? 'Price check — no price rule applies to this bill yet' : 'Price check — not run yet';
  var th = 'px-2 py-1.5 text-left text-[10px] font-extrabold uppercase tracking-wide';
  return <div className="rounded-xl my-2 overflow-hidden" style={{ background: tone.bg, border: '1px solid ' + tone.bd }}>
    <div className="flex gap-2 items-center flex-wrap px-3 py-2" style={{ borderBottom: flags.length || notes.length ? '1px solid ' + tone.bd : 'none' }}>
      <span className="text-[13px] font-extrabold" style={{ color: tone.fg }}>{(st === 'flagged' ? '⚠ ' : st === 'ok' ? '✓ ' : '') + title}</span>
      {c.commission_rule && <span className="px-2 py-0.5 rounded-full text-[10px] font-bold" style={{ background: tone.chipBg, color: tone.fg }}>{c.commission_rule.vendor + ': cost + ' + (c.commission_rule.rate * 100) + '% commission'}</span>}
      {c.checked > 0 && <span className="text-[10px]" style={{ color: '#64748b' }}>{c.checked + ' price rule' + (c.checked === 1 ? '' : 's') + ' applied'}</span>}
    </div>
    {flags.length > 0 && <div className="overflow-x-auto"><table className="w-full text-[12px]" style={{ background: '#ffffff' }}>
      <thead><tr style={{ background: '#f8fafc', color: '#475569' }}>
        <th className={th}>Issue</th><th className={th}>Where</th><th className={th + ' text-right'}>Billed</th><th className={th + ' text-right'}>Expected</th>
        <th className={th + ' text-right'}>Difference</th><th className={th}>Effect</th><th className={th}>Checked against</th></tr></thead>
      <tbody style={{ color: '#0f172a' }}>
        {flags.map(function (f, i) {
          var k = f.cols || { issue: issuePlainTitle(f), where: '', billed: f.actual != null ? '$' + fmt(f.actual) : '', expected: f.expected != null ? '$' + fmt(f.expected) : '', diff: f.actual != null && f.expected != null ? (Number(f.actual) >= Number(f.expected) ? '+' : '−') + '$' + fmt(Math.abs(Number(f.actual) - Number(f.expected))) : '', effect: '', rule: f.text }; // AET — no raw code
          var high = /HIGH|RATE|TOTAL|QTY/.test(f.code || '') && String(k.diff || '').charAt(0) !== '−';
          return <tr key={i} style={{ borderTop: '1px solid #f1f5f9', verticalAlign: 'top' }}>
            <td className="px-2 py-1.5 font-extrabold whitespace-nowrap" style={{ color: tone.fg }}>{k.issue}</td>
            <td className="px-2 py-1.5">{k.where}</td>
            <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">{k.billed}</td>
            <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">{k.expected}</td>
            <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap font-extrabold" style={{ color: high ? '#b91c1c' : '#1d4ed8' }}>{k.diff}</td>
            <td className="px-2 py-1.5">{k.effect}</td>
            <td className="px-2 py-1.5 text-[11px]" style={{ color: '#475569' }}>{k.rule}</td>
          </tr>;
        })}
      </tbody></table></div>}
    {notes.length > 0 && <div className="px-3 py-1.5 text-[11px]" style={{ color: '#475569', borderTop: flags.length ? '1px solid ' + tone.bd : 'none' }}>
      <b>No price rule yet:</b> {notes.map(function (n) { return n.item || ('Line ' + n.line_no); }).join(' · ')}
      {p.onRules && <button onClick={p.onRules} className="ml-2 underline font-bold" style={{ color: '#1d4ed8' }}>add price rules</button>}</div>}
    {st === 'flagged' && <div className="px-3 py-1.5 text-[11px] font-bold" style={{ color: done ? '#065f46' : tone.fg, borderTop: '1px solid ' + tone.bd }}>
      {done ? '✓ Resolved: “' + p.resolved + '”' : 'A person must check this. The bill can be validated only with a written explanation of how it was resolved.'}</div>}
  </div>;
}

// v55.83-AET — one calm line instead of the issue table: what the Hub found, in plain words, and where to answer it
export function IssueSummaryLine(p) {
  var c = p.check || {}; var st = p.status || c.status; var flags = c.flags || [];
  if (st !== 'flagged' || !flags.length) { return null; }
  var done = !!p.resolved;
  return <div data-testid="issue-summary-line" className="rounded-lg my-2 px-3 py-2 text-[12px]" style={{ background: '#ffffff', border: '1px solid ' + (done ? '#86efac' : '#fdba74'), color: INK }}>
    <b style={{ color: done ? '#065f46' : '#9a3412' }}>{done ? '✓ The issues the Hub found were answered' : '⚠ The Hub found ' + flags.length + ' issue' + (flags.length === 1 ? '' : 's') + ' — answer each one in ✓ Validate'}</b>
    <ul style={{ margin: '4px 0 0 18px', listStyle: 'disc', color: SUB }}>{flags.map(function (f, i) { var fig = issueFigures(f); return <li key={i}>{issuePlainTitle(f)}{fig ? ' — ' + fig : ''}</li>; })}</ul>
  </div>;
}

export default function BillLinesPanel(p) {
  var b = p.bill; var api = p.api; var toast = p.toast;
  var s1 = useState(null); var d = s1[0]; var setD = s1[1];
  var s2 = useState(null); var ed = s2[0]; var setEd = s2[1];
  var s3 = useState(false); var busy = s3[0]; var setBusy = s3[1];
  function load() { api({ action: 'bill_lines', id: b.id }).then(function (j) { setD(j && j.ok ? j : { ok: false, error: (j && j.error) || 'Could not load the lines.' }); if (p.onLoaded) { p.onLoaded(j); } }); } // AJH onLoaded: the bill card shows the check this just ran
  useEffect(function () { load(); }, [b.id, b.total_amount, b.release_number]); // eslint-disable-line -- an edited total or release changes the price check shown here
  if (!d) { return <div className="text-[11px]" style={{ color: MUTED }}>Loading lines…</div>; }
  if (!d.ok) { return <div className="text-[11px] font-bold" style={{ color: '#7f1d1d' }}>{d.error}</div>; }
  if (d.sql_missing) { return <div className="text-[11px]" style={{ color: MUTED }}>{d.note}</div>; }
  var cr = d.commission_rule; var lines = d.lines || [];
  var canEdit = p.canManage && !d.locked && b.record_status === 'active';
  function save() {
    setBusy(true);
    api({ action: 'save_lines', id: b.id, lines: ed }).then(function (j) {
      if (j && j.ok) { toast.success('Lines saved — the price check ran again.'); setEd(null); load(); if (p.onChanged) { p.onChanged(); } }
      else { toast.error((j && j.error) || 'The lines were not saved.'); }
    }).finally(function () { setBusy(false); });
  }
  function recheck() { setBusy(true); api({ action: 'price_check', id: b.id }).then(function (j) { if (j && j.ok) { load(); if (p.onChanged) { p.onChanged(); } } else { toast.error((j && j.error) || 'Check failed.'); } }).finally(function () { setBusy(false); }); }

  if (ed) {
    var inp = 'px-1.5 py-1 rounded border text-[11px] nt-light';
    var st = { color: INK, background: '#ffffff', borderColor: '#cbd5e1' };
    function setF(i, k, v) { var n = ed.slice(); n[i] = Object.assign({}, n[i]); n[i][k] = v; setEd(n); }
    var sum = ed.reduce(function (a, l) { var am = l.amount !== '' && l.amount != null ? Number(String(l.amount).replace(/[$,]/g, '')) : (Number(l.qty) || 0) * (Number(l.unit_price) || 0); return a + (isFinite(am) ? am : 0); }, 0);
    return <div className="rounded-lg p-2" style={{ background: '#ffffff', border: '1px solid #bfdbfe' }}>
      <div className="text-[12px] font-extrabold mb-1" style={{ color: INK }}>Edit the lines exactly as printed on the bill</div>
      {ed.map(function (l, i) {
        return <div key={i} className="flex gap-1 items-center mb-1 flex-wrap">
          <span className="text-[10px] w-5 text-right" style={{ color: MUTED }}>{i + 1}</span>
          <select className={inp} style={st} value={l.line_kind || 'item'} onChange={function (e) { setF(i, 'line_kind', e.target.value); }}>
            {['item', 'charge', 'commission'].map(function (k) { return <option key={k} value={k}>{LINE_KIND_LABEL[k]}</option>; })}
          </select>
          <input className={inp} style={Object.assign({ width: 230 }, st)} placeholder="description" value={l.description || ''} onChange={function (e) { setF(i, 'description', e.target.value); }} />
          <input className={inp} style={Object.assign({ width: 80 }, st)} placeholder="qty" value={l.qty == null ? '' : l.qty} onChange={function (e) { setF(i, 'qty', e.target.value); }} />
          <input className={inp} style={Object.assign({ width: 60 }, st)} placeholder="unit" value={l.unit || ''} onChange={function (e) { setF(i, 'unit', e.target.value); }} />
          <input className={inp} style={Object.assign({ width: 80 }, st)} placeholder="rate" value={l.unit_price == null ? '' : l.unit_price} onChange={function (e) { setF(i, 'unit_price', e.target.value); }} />
          <input className={inp} style={Object.assign({ width: 90 }, st)} placeholder="amount" value={l.amount == null ? '' : l.amount} onChange={function (e) { setF(i, 'amount', e.target.value); }} />
          <button onClick={function () { setEd(ed.filter(function (x, k) { return k !== i; })); }} className="px-1.5 py-0.5 rounded text-[11px] font-bold" style={{ background: '#fee2e2', color: '#b91c1c' }}>✕</button>
        </div>;
      })}
      <div className="flex gap-2 items-center mt-1 flex-wrap">
        <button onClick={function () { setEd(ed.concat([{ line_kind: b.bill_type && b.bill_type !== 'supplier' ? 'charge' : 'item', description: '', qty: '', unit: '', unit_price: '', amount: '' }])); }} className="px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#e0e7ff', color: '#312e81' }}>＋ line</button>
        <span className="text-[11px] font-bold" style={{ color: Math.abs(sum - Number(b.total_amount)) > 0.01 ? '#b91c1c' : '#065f46' }}>{'Lines: $' + fmt(sum) + ' · bill total: $' + fmt(b.total_amount)}</span>
        <div className="flex-1" />
        <button disabled={busy} onClick={save} className="px-3 py-1 rounded text-[11px] font-extrabold" style={{ background: '#047857', color: '#ffffff' }}>{busy ? 'Saving…' : '💾 Save lines'}</button>
        <button onClick={function () { setEd(null); }} className="px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#e2e8f0', color: SUB }}>cancel</button>
      </div>
    </div>;
  }

  var items = lines.filter(function (l) { return l.line_kind !== 'commission'; });
  var comms = lines.filter(function (l) { return l.line_kind === 'commission'; });
  var tCost = 0; var tCom = 0; var tAll = 0;
  return <div>
    {/* v55.83-AET (Max 8 Dec: the pink "Price check — 3 issues need a person" box is "just not necessary") — the issues are answered in
        ✓ Validate; here only one plain line says so. Inside the validate panel (hideCheck) nothing is repeated. */}
    {!p.hideCheck && <IssueSummaryLine check={d.price_check} status={d.price_check_status} resolved={d.price_resolved_note} />}
    {lines.length === 0 ? <div className="text-[11px] my-1" style={{ color: MUTED }}>No lines on this bill yet{canEdit ? ' — add them so the Hub can check the prices and count the products.' : '.'}</div> :
    <div className="overflow-x-auto rounded-lg my-1" style={{ border: '1px solid #e2e8f0' }}><table className="w-full text-[11px]">
      <thead><tr style={{ background: '#f1f5f9', color: SUB }}>
        <th className="px-2 py-1 text-left">#</th><th className="px-2 py-1 text-left">{cr ? 'Product / line' : 'Line'}</th><th className="px-2 py-1 text-right">Qty</th><th className="px-2 py-1 text-left">Unit</th>
        <th className="px-2 py-1 text-right">Rate</th><th className="px-2 py-1 text-right">{cr ? 'Actual cost' : 'Amount'}</th>{cr && <th className="px-2 py-1 text-right">Total with commission</th>}</tr></thead>
      <tbody style={{ color: INK }}>
        {items.map(function (l) {
          var cost = Number(l.cost_amount != null ? l.cost_amount : l.amount) || 0; var com = Number(l.commission_amount) || 0;
          tCost += cost; tCom += com; tAll += cost + com;
          var rows = [<tr key={l.line_no} style={{ borderTop: '1px solid #f1f5f9' }}>
            <td className="px-2 py-1" style={{ color: MUTED }}>{l.line_no}</td>
            <td className="px-2 py-1 font-bold">{l.description}{l.line_kind === 'charge' && !cr ? <span className="ml-1 text-[10px]" style={{ color: MUTED }}>(charge)</span> : null}</td>
            <td className="px-2 py-1 text-right tabular-nums">{qtyF(l.qty)}</td><td className="px-2 py-1">{l.unit || ''}</td>
            <td className="px-2 py-1 text-right tabular-nums">{rateF(l.unit_price)}</td><td className="px-2 py-1 text-right tabular-nums">${fmt(cost)}</td>
            {cr && <td className="px-2 py-1 text-right tabular-nums font-extrabold" rowSpan={l.commission_amount != null ? 2 : 1}>${fmt(cost + com)}</td>}
          </tr>];
          if (cr && l.commission_amount != null) {
            rows.push(<tr key={l.line_no + 'c'} style={{ background: '#fffbeb' }}>
              <td className="px-2 py-0.5" /><td className="px-2 py-0.5 pl-6" style={{ color: '#92400e' }}>{'↳ commission ' + (Number(l.commission_rate) * 100) + '%'}</td>
              <td colSpan={3} /><td className="px-2 py-0.5 text-right tabular-nums" style={{ color: '#92400e' }}>${fmt(com)}</td>
            </tr>);
          }
          return rows;
        })}
        {comms.map(function (l) { return <tr key={'cm' + l.line_no} style={{ borderTop: '1px solid #f1f5f9', color: MUTED }}>
          <td className="px-2 py-1">{l.line_no}</td><td className="px-2 py-1" colSpan={4}>{'“' + l.description + '” on the bill — $' + fmt(l.amount) + (cr ? ' (spread over the products above)' : '')}</td><td className="px-2 py-1 text-right tabular-nums">{cr ? '' : '$' + fmt(l.amount)}</td>{cr && <td />}
        </tr>; })}
        {cr && items.length > 0 && <tr style={{ borderTop: '2px solid #cbd5e1', background: '#f8fafc' }}>
          <td /><td className="px-2 py-1 font-extrabold">Totals</td><td colSpan={3} className="px-2 py-1 text-right" style={{ color: '#92400e' }}>{'commission $' + fmt(tCom)}</td>
          <td className="px-2 py-1 text-right font-extrabold tabular-nums">${fmt(tCost)}</td><td className="px-2 py-1 text-right font-extrabold tabular-nums">${fmt(tAll)}</td></tr>}
      </tbody></table></div>}
    {cr && items.length > 0 && <div className="text-[10px] mb-1" style={{ color: MUTED }}>ClickBooks books the commission in “Commission on purchases” and the cost in the bill’s category (paid from our bank, or by NextTrade). Paid through RTM Capital it stays one line.</div>}
    <div className="flex gap-2 items-center">
      {canEdit && <button onClick={function () { setEd(lines.map(function (l) { return { line_kind: l.line_kind, description: l.description, qty: l.qty, unit: l.unit, unit_price: l.unit_price, amount: l.amount }; })); }} className="px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#e0e7ff', color: '#312e81' }}>{lines.length ? '✏ Edit lines' : '＋ Add lines'}</button>}
      {p.canManage && !d.locked && <button disabled={busy} onClick={recheck} className="px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#f1f5f9', color: SUB }}>↻ Check prices again</button>}
      {d.locked && <span className="text-[10px]" style={{ color: MUTED }}>Validated — the lines are locked. To change them: View → Reopen validation (then validate again).</span>}
    </div>
  </div>;
}
