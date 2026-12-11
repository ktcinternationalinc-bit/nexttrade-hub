'use client';
// Profitability → In & out (stock) → BY PRODUCT (Max 9 Dec 2026). One row per product line (Seconds / Thirds / Obsoletes with their
// USA and Canada rows, Box Seconds, Folds, Paper, Roofing, Boat decking, Chemicals / Plastisol, Fabrics, every other product on its
// own), and a total in dollars with pounds and yards side by side. Click a row to open its month-by-month table, which starts with
// the opening stock as its own line. Read-only.
import React, { useState } from 'react';

var INK = '#0f172a'; var SUB = '#475569'; var LINE = '#e2e8f0'; var WARN = '#b45309';
function n0(v) { return v === null || v === undefined ? '—' : Math.round(Number(v)).toLocaleString('en-US'); }
function usd(v) { return v === undefined ? '🔒' : v === null ? '—' : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 }); }
function p4(v, u) { return v === undefined ? '🔒' : v === null ? null : '$' + Number(v).toFixed(4) + '/' + u; }
function monthName(m) { var d = new Date(Number(m.substring(0, 4)), Number(m.substring(5, 7)) - 1, 1); return d.toLocaleString('en-US', { month: 'short', year: 'numeric' }); }
function Q(props) {
  var x = props.q; if (!x || (!(x.lb > 0) && !(x.yd > 0) && !(x.lb < 0) && !(x.yd < 0))) { return <span style={{ color: SUB }}>—</span>; }
  return <span>{x.lb ? <div>{n0(x.lb) + ' lb'}</div> : null}{x.yd ? <div>{n0(x.yd) + ' yd'}</div> : null}</span>;
}
function Money(props) { var v = props.v || {}; return <span>{props.paid !== false && <div>{'est. cost ' + usd(v.paid)}</div>}<div style={{ fontWeight: 800 }}>{'worth ' + usd(v.worth)}</div></span>; }
function profitColor(v) { return v === null || v === undefined ? SUB : v >= 0 ? '#065f46' : '#7f1d1d'; }
function diff(a, b) { return { lb: (a.lb || 0) - (b.lb || 0), yd: (a.yd || 0) - (b.yd || 0) }; }

var HEAD = [
  ['Product', ''],
  ['Opening stock', 'in the NT warehouse'],
  ['Start value', 'paid / worth'],
  ['IN: bought', 'supplier bills'],
  ['IN: scanned in', 'NT warehouse'],
  ['Bought − scanned', ''],
  ['OUT: sold', 'invoices'],
  ['OUT: left the warehouse', 'shipped · lost (purged) apart'],
  ['LEFT NOW: from opening stock', 'qty / worth'],
  ['LEFT NOW: received after opening', 'qty / worth'],
  ['LEFT NOW: total', 'qty'],
  ['Left value', 'paid / worth'],
  ['Avg selling price', 'last 3 months, after CNF'],
  ['Avg billed cost', 'bills since opening'],
  ['Possible future profit', 'worth − paid']
];

function Row(props) {
  var r = props.r; var top = props.top; var bg = props.bg;
  var lv = r.left_value || {}; var sv = r.start_value || {};
  var cell = 'px-2 py-1.5 tabular-nums align-top';
  return <tr onClick={props.onClick} style={{ background: bg, borderTop: '1px solid ' + LINE, cursor: props.onClick ? 'pointer' : 'default' }} data-stock-row={props.id}>
    <td className={'px-2 py-1.5 align-top ' + (top ? 'font-extrabold' : '')} style={{ paddingLeft: top ? 8 : 22, whiteSpace: 'nowrap' }}>{props.label}{props.onClick && <span style={{ color: SUB, fontWeight: 400 }}>{props.open ? '  ▾' : '  ▸'}</span>}</td>
    <td className={cell}><Q q={r.opening} /></td>
    <td className={cell}><Money v={sv} /></td>
    <td className={cell}><Q q={r.bought} /><div style={{ color: SUB }}>{usd(r.bought_usd)}</div>{(r.bought_unknown || []).length > 0 && <div style={{ color: WARN, fontWeight: 700 }}>{r.bought_unknown.length + ' line(s): unit not understood'}</div>}</td>
    <td className={cell}><Q q={r.scanned_in} /></td>
    <td className={cell} style={{ color: SUB }}><Q q={diff(r.bought || {}, r.scanned_in || {})} /></td>
    <td className={cell}><Q q={r.sold} /></td>
    <td className={cell}><Q q={r.left_wh} />{r.purged && (r.purged.lb || r.purged.yd) ? <div style={{ color: '#991b1b', fontWeight: 700 }} title="Purged (in-house order): lost product, not a sale. It leaves the stock it came from.">{'lost (purged): ' + (r.purged.lb ? n0(r.purged.lb) + ' lb ' : '') + (r.purged.yd ? n0(r.purged.yd) + ' yd' : '') + (r.lost_paid === undefined ? '' : ' · paid ' + usd(r.lost_paid))}</div> : null}</td>
    <td className={cell}><Q q={r.left_old} /><div style={{ color: SUB }}>{'worth ' + usd((r.old_value || {}).worth)}</div>{r.left_old_by_pallet && (r.left_old_by_pallet.lb || r.left_old_by_pallet.yd) ? <div style={{ color: '#94a3b8', fontSize: 10 }} title="Note only: the opening pallets themselves that are still in the warehouse. The main figure follows Max's rule: what leaves comes off the new stock first.">{'by pallet: ' + (r.left_old_by_pallet.lb ? n0(r.left_old_by_pallet.lb) + ' lb ' : '') + (r.left_old_by_pallet.yd ? n0(r.left_old_by_pallet.yd) + ' yd' : '')}</div> : null}</td>
    <td className={cell}><Q q={r.left_new} /><div style={{ color: SUB }}>{'worth ' + usd((r.new_value || {}).worth)}</div></td>
    <td className={cell + ' font-extrabold'}><Q q={r.left_total} /></td>
    <td className={cell}><Money v={lv} /></td>
    <td className={cell}>{top ? <span style={{ color: SUB }}>per place ▸</span> : <span>{p4(r.price_lb, 'lb') && <div>{p4(r.price_lb, 'lb')}</div>}{p4(r.price_yd, 'yd') && <div>{p4(r.price_yd, 'yd')}</div>}{r.price_lb === null && r.price_yd === null && <span style={{ color: SUB }}>—</span>}</span>}</td>
    <td className={cell}>{top ? <span style={{ color: SUB }}>per place ▸</span> : <span>{p4(r.cost_lb, 'lb') && <div>{p4(r.cost_lb, 'lb')}</div>}{p4(r.cost_yd, 'yd') && <div>{p4(r.cost_yd, 'yd')}</div>}{r.cost_lb === null && r.cost_yd === null && <span style={{ color: SUB }}>—</span>}</span>}</td>
    <td className={cell + ' font-extrabold'} style={{ color: profitColor(lv.profit) }}>{usd(lv.profit)}{!top && lv.missing && lv.missing.length > 0 && <div style={{ color: WARN, fontWeight: 700 }}>{'not valued: ' + lv.missing.join('; ')}</div>}</td>
  </tr>;
}

function MonthTable(props) {
  var p = props.place; var th = { background: '#0f172a', color: '#ffffff' };
  var cell = 'px-2 py-1.5 tabular-nums align-top';
  return <div className="overflow-auto rounded nt-solid-head mb-2" style={{ border: '1px solid ' + LINE }} data-stock-months={props.id}>
    <table className="w-full text-[11px]" style={{ minWidth: 1250 }}>
      <thead><tr>{['Month', 'Bought (bills)', 'Scanned in', 'Sold (invoices)', 'Left the warehouse (shipped)', 'Lost — purged (not a sale)', 'Left: from opening stock', 'Left: received after opening', 'Left: total', 'Avg selling price (3 months, after CNF)', 'Avg billed cost (bills to date, for new goods)', 'Estimated cost of stock left', 'Worth', 'Possible future profit'].map(function (h) { return <th key={h} className="px-2 py-1.5 text-left font-bold" style={th}>{h}</th>; })}</tr></thead>
      <tbody>
        <tr style={{ background: '#eef2ff', borderTop: '1px solid ' + LINE }} data-start-line="1">
          <td className="px-2 py-1.5 font-extrabold">Opening stock</td>
          <td className={cell} colSpan={5} style={{ color: SUB }}>in the warehouse at the start of this reporting period</td>
          <td className={cell + ' font-extrabold'}><Q q={p.opening} /></td><td className={cell}>—</td><td className={cell + ' font-extrabold'}><Q q={p.opening} /></td>
          <td className={cell}>{p4(p.price_lb, 'lb')}{p.price_yd !== null && p.price_yd !== undefined && <div>{p4(p.price_yd, 'yd')}</div>}</td>
          <td className={cell}>{p.start_cost_lb === null || p.start_cost_lb === undefined ? <span style={{ color: WARN, fontWeight: 700 }}>no start-up cost set</span> : <span>{'start-up ' + p4(p.start_cost_lb, 'lb')}{p.start_cost_yd !== null && p.start_cost_yd !== undefined && <div>{p4(p.start_cost_yd, 'yd')}</div>}</span>}</td>
          <td className={cell}>{usd((p.start_value || {}).paid)}</td><td className={cell}>{usd((p.start_value || {}).worth)}</td>
          <td className={cell + ' font-extrabold'} style={{ color: profitColor((p.start_value || {}).profit) }}>{usd((p.start_value || {}).profit)}</td>
        </tr>
        {p.months.map(function (r, i) {
          return <tr key={r.month} style={{ background: i % 2 ? '#f8fafc' : '#ffffff', borderTop: '1px solid ' + LINE }}>
            <td className="px-2 py-1.5 font-extrabold">{monthName(r.month)}</td>
            <td className={cell}><Q q={r.bought} /><div style={{ color: SUB }}>{usd(r.bought_usd)}</div>{(r.bought_unknown || []).map(function (x, k) { return <div key={k} style={{ color: WARN, fontWeight: 700 }}>{'unit not understood: ' + n0(x.qty) + ' ' + x.unit + ' (' + usd(x.usd) + ')'}</div>; })}</td>
            <td className={cell}><Q q={r.scanned_in} /></td>
            <td className={cell}><Q q={r.sold} /></td>
            <td className={cell}><Q q={r.left_wh} /></td>
            <td className={cell}><Q q={r.purged} /></td>
            <td className={cell}><Q q={r.left_old} /></td>
            <td className={cell}><Q q={r.left_new} /></td>
            <td className={cell + ' font-extrabold'}><Q q={r.left_total} />{r.more_out_than_known && (r.more_out_than_known.lb || r.more_out_than_known.yd) ? <div style={{ color: WARN, fontWeight: 700 }}>more went out than was known to be here</div> : null}</td>
            <td className={cell}>{p4(r.price_lb, 'lb') || (r.price_yd === null ? '—' : null)}{r.price_yd !== null && r.price_yd !== undefined && <div>{p4(r.price_yd, 'yd')}</div>}</td>
            <td className={cell}>{p4(r.cost_lb, 'lb') || (r.cost_yd === null ? '—' : null)}{r.cost_yd !== null && r.cost_yd !== undefined && <div>{p4(r.cost_yd, 'yd')}</div>}</td>
            <td className={cell}>{usd(r.paid)}</td><td className={cell}>{usd(r.worth)}</td>
            <td className={cell + ' font-extrabold'} style={{ color: profitColor(r.future_profit) }}>{usd(r.future_profit)}{(r.why_no_value || []).length > 0 && <div style={{ color: WARN, fontWeight: 700 }}>{r.why_no_value.join('; ')}</div>}</td>
          </tr>; })}
      </tbody>
    </table>
  </div>;
}

export default function StockByProductBoard(props) {
  var b = props.board; var [open, setOpen] = useState({}); var [all, setAll] = useState(false);
  if (!b) { return null; }
  var th = { background: '#0f172a', color: '#ffffff' };
  var lines = b.lines || []; var SHORT = 14; var shown = all ? lines : lines.slice(0, SHORT);
  var g = b.grand || {}; var gq = g.qty || {};
  function toggle(id) { var o = Object.assign({}, open); o[id] = !o[id]; setOpen(o); }
  var causesAll = []; lines.forEach(function (L) { L.places.forEach(function (p) { p.causes.forEach(function (c) { causesAll.push({ line: L.label, place: p.place, text: c.text, code: c.code }); }); }); });
  var rows = [];
  shown.forEach(function (L, i) {
    var id = 'L:' + L.key; var bg = i % 2 ? '#f8fafc' : '#ffffff';
    // USA / Canada always shown under the product; a product with one place opens its month table straight from its own row
    var single = L.places.length === 1; var sid = single ? id + ':' + L.places[0].place : null;
    rows.push(<Row key={id} id={id} r={L.total} label={L.label + (single ? ' — ' + L.places[0].place : '')} top={true} bg={bg} open={single ? !!open[sid] : undefined} onClick={single ? function () { toggle(sid); } : null} />);
    if (single && open[sid]) { rows.push(<tr key={sid + ':m'}><td colSpan={HEAD.length} className="p-2" style={{ background: '#f1f5f9' }}><div className="text-[11px] font-extrabold mb-1">{L.label + ' — ' + L.places[0].place + ', month by month'}</div><MonthTable place={L.places[0]} id={sid} /></td></tr>); }
    if (!single) {
      L.places.forEach(function (p) {
        var pid = id + ':' + p.place;
        rows.push(<Row key={pid} id={pid} r={p} label={p.place} top={false} bg="#ffffff" open={!!open[pid]} onClick={function () { toggle(pid); }} />);
        if (open[pid]) { rows.push(<tr key={pid + ':m'}><td colSpan={HEAD.length} className="p-2" style={{ background: '#f1f5f9' }}><div className="text-[11px] font-extrabold mb-1">{L.label + ' — ' + p.place + ', month by month'}</div><MonthTable place={p} id={pid} /></td></tr>); }
      });
    }
  });
  return <div data-stock-by-product="1" style={{ color: INK }}>
    <div className="rounded p-2 mb-2 hub-light" style={{ background: '#ffffff', border: '1px solid ' + LINE }}>
      <div className="text-[13px] font-extrabold">By product — start, in, out, what is left, and what it could still earn</div>
      <div className="text-[11px]" style={{ color: SUB, whiteSpace: 'normal' }}>
        Each product shows its USA and Canada rows under it. Click a row with ▸ to open its month-by-month table, which starts with the opening stock on its own line.
        <b>{' Left now'}</b>{' is split in two: what is still left of the stock we held at the opening date, and what is left of the goods received after opening. What goes out comes from the goods received after opening first; only when more goes out than came in does it come out of the opening stock. '}
        <b>Estimated cost</b>{' — the opening stock at Max\'s start-up cost (Seconds $0.30 / lb, Thirds $0.15 / lb, USA and Canada alike; yards through the scanned weight of those rolls; other products: no start-up cost set yet, so no value); the goods received after opening at the average we paid on supplier bills since opening for that product and place. '}<b>Worth</b>{' = quantity × the average selling price of the last 3 months for that product and place, after the CNF shipping we pay. '}
        Pounds and yards are never added together; totals across products are in dollars, with pounds and yards side by side.
      </div>
    </div>
    <div className="overflow-auto rounded nt-solid-head" style={{ border: '1px solid ' + LINE }}>
      <table className="w-full text-[11px]" style={{ minWidth: 1500 }}>
        <thead><tr>{HEAD.map(function (h) { return <th key={h[0]} className="px-2 py-1.5 text-left font-bold align-bottom" style={th}>{h[0]}{h[1] && <div style={{ fontWeight: 400, color: '#cbd5e1' }}>{h[1]}</div>}</th>; })}</tr></thead>
        <tbody>
          {rows}
          <tr style={{ background: '#e2e8f0', borderTop: '2px solid #0f172a' }} data-stock-row="grand">
            <td className="px-2 py-1.5 font-extrabold">ALL PRODUCTS</td>
            <td className="px-2 py-1.5 tabular-nums align-top"><Q q={gq.opening} /></td>
            <td className="px-2 py-1.5 tabular-nums align-top"><Money v={g.start_value} /></td>
            <td className="px-2 py-1.5 tabular-nums align-top"><Q q={gq.bought} /><div style={{ color: SUB }}>{usd(g.bought_usd)}</div></td>
            <td className="px-2 py-1.5 tabular-nums align-top"><Q q={gq.scanned_in} /></td>
            <td className="px-2 py-1.5 tabular-nums align-top" style={{ color: SUB }}><Q q={diff(gq.bought || {}, gq.scanned_in || {})} /></td>
            <td className="px-2 py-1.5 tabular-nums align-top"><Q q={gq.sold} /></td>
            <td className="px-2 py-1.5 tabular-nums align-top"><Q q={gq.left_wh} />{gq.purged && (gq.purged.lb || gq.purged.yd) ? <div style={{ color: '#991b1b', fontWeight: 700 }}>{'lost (purged): ' + (gq.purged.lb ? n0(gq.purged.lb) + ' lb ' : '') + (gq.purged.yd ? n0(gq.purged.yd) + ' yd' : '') + ' · paid ' + usd(g.lost_paid) + (g.lost_paid_incomplete ? ' (part not valued)' : '')}</div> : null}</td>
            <td className="px-2 py-1.5 tabular-nums align-top"><Q q={gq.left_old} /><div style={{ color: SUB }}>{'worth ' + usd((g.old_value || {}).worth)}</div></td>
            <td className="px-2 py-1.5 tabular-nums align-top"><Q q={gq.left_new} /><div style={{ color: SUB }}>{'worth ' + usd((g.new_value || {}).worth)}</div></td>
            <td className="px-2 py-1.5 tabular-nums align-top font-extrabold"><Q q={gq.left_total} /></td>
            <td className="px-2 py-1.5 tabular-nums align-top"><Money v={g.left_value} /></td>
            <td className="px-2 py-1.5" colSpan={2} style={{ color: SUB }}>each product has its own averages</td>
            <td className="px-2 py-1.5 tabular-nums align-top font-extrabold" style={{ color: profitColor((g.left_value || {}).profit) }}>{usd((g.left_value || {}).profit)}</td>
          </tr>
        </tbody>
      </table>
    </div>
    {lines.length > SHORT && <button onClick={function () { setAll(!all); }} className="mt-1 px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#e2e8f0', color: INK }}>{all ? 'Show the short list' : 'Show full list (' + lines.length + ' products)'}</button>}
    {!b.warehouse_read && <div className="text-[11px] mt-1 font-bold" style={{ color: WARN }}>The NT warehouse was not read: start, scanned-in, left-the-warehouse and left-now columns are empty.</div>}

    <div className="rounded p-2 mt-2 hub-light" style={{ background: '#ffffff', border: '1px solid ' + LINE }} data-bought-vs-scanned="1">
      <div className="text-[12px] font-extrabold">Why "bought" and "scanned in" are not the same</div>
      <ul className="text-[11px] list-disc pl-4" style={{ color: INK, whiteSpace: 'normal' }}>
        <li><b>Billed in yards, scanned in pounds.</b> Thirds, Seconds and Obsoletes are often billed in yards, but some warehouse scan lines carry only the weight (no yards). Those pounds show under pounds, the billed yards under yards — they cannot be set against each other. Each product below says how many pounds that is.</li>
        <li><b>Bills not entered yet.</b> A bill reaches the Hub when somebody enters it. {(b.thin_bill_months || []).length > 0 ? ('Months with far fewer bills than the busiest month (' + b.busiest_bill_month + '): ' + b.thin_bill_months.map(function (x) { return monthName(x.month) + ' ' + x.bills; }).join(', ') + ' — goods scanned in those months may have no bill yet.') : 'Every month has a normal number of bills.'}</li>
        <li><b>Bill date is not the scan date.</b> A bill dated in one month can cover goods scanned in the month before or after. Look at the months side by side.</li>
        <li><b>Scanned weight includes the pallet and the cores.</b> About 55 lb per pallet and 1.5–3 lb per roll, so scanned pounds run higher than billed pounds.</li>
        <li><b>Purged is lost, not sold.</b> Goods on an in-house order (purge) left the warehouse but were never sold: they are shown as lost, with what we had paid for them, and they come off the stock they came from (opening or later receipts).</li>
        <li><b>Unit not understood.</b> {(b.unknown_units || []).length ? ((b.unknown_units || []).length + ' bill line(s) have a unit the Hub does not know; they are shown on their product and not counted: ' + b.unknown_units.map(function (x) { return x.line + ' ' + n0(x.qty) + ' ' + x.unit + ' (' + usd(x.usd) + ', ' + monthName(x.month) + ')'; }).join('; ') + '.') : 'None — every goods line has a unit the Hub understands.'}{b.cam_lines ? (' ' + b.cam_lines + ' line(s) in CAM are counted as pounds (Max 9 Dec).') : ''}{b.assumed_lb_lines ? (' ' + b.assumed_lb_lines + ' goods line(s) with no unit are counted as pounds.') : ''}</li>
      </ul>
      {causesAll.length > 0 && <div className="mt-1 overflow-auto rounded" style={{ border: '1px solid ' + LINE }}>
        <table className="w-full text-[11px]"><thead><tr>{['Product', 'Place', 'What we found'].map(function (h) { return <th key={h} className="px-2 py-1 text-left font-bold" style={th}>{h}</th>; })}</tr></thead>
          <tbody>{causesAll.map(function (c, i) { return <tr key={i} style={{ background: i % 2 ? '#f8fafc' : '#ffffff', borderTop: '1px solid ' + LINE }}><td className="px-2 py-1 font-bold" style={{ whiteSpace: 'nowrap' }}>{c.line}</td><td className="px-2 py-1" style={{ whiteSpace: 'nowrap' }}>{c.place}</td><td className="px-2 py-1" style={{ whiteSpace: 'normal' }}>{c.text}</td></tr>; })}</tbody></table>
      </div>}
    </div>
    {b.money_hidden && <div className="text-[10px] mt-1" style={{ color: SUB }}>Some money is hidden by your permissions (🔒).</div>}
  </div>;
}
