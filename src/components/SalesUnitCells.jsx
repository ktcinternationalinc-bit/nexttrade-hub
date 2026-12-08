// v55.83-WL — Sales Report: the quantity cell and the average-price cell of one row. Goods kept in yards are shown in YARDS,
// beside the pounds of the goods counted in pounds; the average is per pound for the pound goods and per yard for the yard
// goods, one under the other, never blended. Stateless: it shows what the server worked out (src/lib/sales-units.js).
import React from 'react';

function n0(v) { return Number(v || 0).toLocaleString('en-US'); }
function d4(v) { return '$' + Number(v).toFixed(4); }
var YD = { color: '#1d4ed8' };

// props: row ({ pounds, yards, pounds_incomplete })
export function SalesQtyCell(props) {
  var r = props.row || {}; var yd = Number(r.yards) > 0; var lb = Number(r.pounds) > 0 || !yd;
  return (
    <span>
      {lb && <span>{n0(r.pounds) + (yd ? ' lb' : '')}</span>}
      {yd && <div style={YD} title="Kept in yards: not converted to pounds">{n0(r.yards) + ' yd'}</div>}
      {r.pounds_incomplete && <div className="text-[9px]" style={{ color: '#b45309' }}>unit not set on some lines</div>}
    </span>
  );
}

// Max 7 Dec 2026 — the averages are after the CNF shipping KTC pays. When the price as invoiced differs, it is shown in grey under
// it; an amber line when some CNF lines in the row have no shipping cost yet (their shipping is still inside the average).
function differs(a, b) { return a != null && b != null && Math.abs(Number(a) - Number(b)) >= 0.00005; }
var GREY = { color: '#64748b', fontWeight: 400, fontSize: 9 }; var AMBER = { color: '#b45309', fontWeight: 700, fontSize: 9 };

// props: row ({ pounds, yards, avg_price_per_lb, avg_price_per_yd, avg_price_per_lb_gross, avg_price_per_yd_gross, cnf_unknown_lines })
export function SalesAvgCell(props) {
  var r = props.row || {}; var yd = Number(r.yards) > 0; var lb = Number(r.pounds) > 0 || !yd;
  var gLb = lb && differs(r.avg_price_per_lb_gross, r.avg_price_per_lb); var gYd = yd && differs(r.avg_price_per_yd_gross, r.avg_price_per_yd);
  var unk = Number(r.cnf_unknown_lines) || 0;
  return (
    <span>
      {lb && <span>{(r.avg_price_per_lb != null ? d4(r.avg_price_per_lb) : '—') + (yd ? ' / lb' : '')}</span>}
      {yd && <div style={YD}>{(r.avg_price_per_yd != null ? d4(r.avg_price_per_yd) : '—') + ' / yd'}</div>}
      {(gLb || gYd) && <div data-cnf-gross style={GREY} title="The price as invoiced, with the CNF shipping we pay still inside">{'invoiced ' + [gLb ? d4(r.avg_price_per_lb_gross) + ' / lb' : null, gYd ? d4(r.avg_price_per_yd_gross) + ' / yd' : null].filter(Boolean).join(' · ')}</div>}
      {unk > 0 && <div data-cnf-unknown style={AMBER} title="These CNF sales have no shipping bill and no estimate yet, so their shipping is still inside the average. Add it on Profitability → Containers.">{unk + ' CNF line(s): shipping not known yet'}</div>}
    </span>
  );
}
