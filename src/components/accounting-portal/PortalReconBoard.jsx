'use client';
// Tax portal → Home: the bank reconciliation board (v55.83-AGW; Max 12 Dec 2026: "There is no bank reconciliation ... the bank
// reconciliation, to see the bank statements, to do all that stuff. Okay, it's got to be full."). Every bank and card account of the
// company on screen × every month of its tax year: reconciled / waiting / no statement yet, with how far the year is. Click anything to
// open Banking → Bank reconciliation & statements (drop in the real statement PDF there, tick, reconcile). The grid comes from
// /api/accounting/statements, which decides per company what this person sees. SWC-safe: var + string concatenation.
import { useEffect, useState } from 'react';
import { hubFetch } from '../../lib/hub-fetch';
import { reconBoard, reconMonthLabel, RECON_WORDS } from '../../lib/portal-recon-board';
import { THEME, ctl, panel } from './portal-theme';

var C = THEME; var GOLD = C.gold || '#c9a640';
var CELL = { reconciled: [C.ok, '#000', '✓'], archive: [C.ok, '#000', 'A'], recheck: [C.check, '#000', 'R'], open: [C.check, '#000', '!'], missing: ['#2a0f0f', '#fca5a5', '·'], not_over: ['#1c1c1c', '#525252', ''] };
function todayIso() { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e) { return new Date().toISOString().substring(0, 10); } }

export default function PortalReconBoard(props) {
  var company = props.company; var yp = props.yearPeriod;
  var [grid, setGrid] = useState(null); var [err, setErr] = useState('');
  useEffect(function () {
    var live = true; setErr('');
    hubFetch('/api/accounting/statements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'grid' }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The answer was not readable (' + r.status + ').' }; }); })
      .then(function (j) { if (!live) { return; } if (j && j.ok) { setGrid(j); } else { setGrid(null); setErr((j && j.error) || 'The reconciliation could not be read.'); } })
      .catch(function () { if (live) { setErr('Could not reach the Hub.'); } });
    return function () { live = false; };
  }, []);
  var b = grid && yp ? reconBoard(grid, company, yp.from, yp.to, todayIso()) : null;
  var t = b ? b.totals : null; var pctDone = t && t.due ? Math.round(100 * t.reconciled / t.due) : 0;
  function open() { if (props.onOpen) { props.onOpen('statements'); } }
  var canOpen = !!props.onOpen;
  function bar(n, color) { return t && t.due && n ? <div style={{ width: (100 * n / t.due) + '%', background: color }} title={n + ''} /> : null; }

  return <section aria-label="Bank reconciliation" style={Object.assign({}, panel, { borderTop: '3px solid ' + GOLD, margin: '0 0 16px', padding: '14px 16px' })}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <div>
        <div style={{ color: GOLD, fontSize: 11, fontWeight: 800, letterSpacing: 0.8, textTransform: 'uppercase' }}>Bank reconciliation</div>
        <div style={{ fontSize: 20, fontWeight: 800, marginTop: 2 }}>{t ? (t.due ? pctDone + '% of the year reconciled' : 'No month to reconcile yet') : (err ? 'Not available' : 'Reading…')}</div>
        {t && <div style={{ color: C.dim, fontSize: 13, marginTop: 2 }}>{t.reconciled} of {t.due} account-months reconciled · {t.waiting} waiting · {t.notes ? <span style={{ color: C.check, fontWeight: 700 }}>{t.notes} archive month{t.notes === 1 ? '' : 's'} to recheck · </span> : null}<span style={{ color: t.missing ? '#fca5a5' : C.dim, fontWeight: t.missing ? 700 : 400 }}>{t.missing} statements missing</span> · {b.rows.length} accounts</div>}
      </div>
      {canOpen && <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8 }}>
        <button type="button" onClick={open} style={Object.assign({}, ctl, { background: GOLD, color: '#000', borderColor: GOLD, fontWeight: 800 })}>Open Bank reconciliation →</button>
        <button type="button" onClick={open} style={ctl}>+ Add a statement PDF</button>
      </span>}
    </div>
    {err && <div role="alert" style={{ color: '#fca5a5', marginTop: 8 }}>{err}</div>}
    {t && t.due > 0 && <div style={{ display: 'flex', height: 8, background: '#1c1c1c', margin: '12px 0 10px' }} aria-hidden="true">{bar(t.reconciled, C.ok)}{bar(t.waiting, C.check)}{bar(t.missing, C.gap)}</div>}
    {b && b.loaded === 0 && <div style={{ background: '#1a1405', border: '1px solid ' + GOLD, color: C.text, padding: '9px 12px', margin: '8px 0 10px', fontSize: 14 }}>
      <b style={{ color: GOLD }}>No bank statement is loaded for this company yet.</b> Reconciliation starts when each month’s real statement PDF is dropped in: open Bank reconciliation and click any month marked “·”. The Hub reads the PDF and offers matches with the bank feed; you review them, and the month is reconciled only when the difference is zero and someone allowed to reconcile clicks Reconcile (as in Bank reconciliation today).
      {company === 'ktc' ? ' The KTC months marked “A” were reconciled in the Wave books before the Hub.' : ''}
    </div>}
    {b && b.rows.length > 0 && <div style={{ overflowX: 'auto' }}>
      <table style={{ borderCollapse: 'collapse', minWidth: '100%' }}>
        <thead><tr>
          <th style={{ textAlign: 'left', color: C.dim, fontSize: 11, fontWeight: 800, padding: '3px 8px 3px 0', whiteSpace: 'nowrap' }}>Account</th>
          {b.months.map(function (ym) { return <th key={ym} style={{ color: C.dim, fontSize: 10, fontWeight: 700, padding: '3px 1px', minWidth: 34, textAlign: 'center' }}>{reconMonthLabel(ym)}</th>; })}
        </tr></thead>
        <tbody>{b.rows.map(function (r) {
          return <tr key={r.key}>
            <td style={{ fontSize: 13, padding: '2px 10px 2px 0', whiteSpace: 'nowrap' }}>{r.label}<span style={{ color: C.dim, fontSize: 11 }}>{r.kind === 'card' ? ' card' : ''}{r.source === 'archive' ? ' (Wave archive)' : ''}</span></td>
            {r.cells.map(function (c) {
              var s = CELL[c.status] || CELL.missing;
              // v55.83-AHD: a kept archive month whose new PDF does not agree keeps its green "A" and gets a separate amber Recheck bar
              return <td key={c.ym} style={{ padding: 1 }}><div title={reconMonthLabel(c.ym) + ': ' + (c.basis === 'archive' ? RECON_WORDS.archive : RECON_WORDS[c.status]) + (c.note ? '\n' + c.note : '')} onClick={canOpen && c.status !== 'not_over' ? open : undefined}
                style={{ background: s[0], color: s[1], height: 20, lineHeight: '20px', textAlign: 'center', fontSize: 11, fontWeight: 800, cursor: canOpen && c.status !== 'not_over' ? 'pointer' : 'default', border: c.status === 'missing' ? '1px solid #7f1d1d' : '1px solid transparent', borderBottom: c.note ? '4px solid ' + C.check : undefined }}>{s[2]}</div></td>;
            })}
          </tr>;
        })}</tbody>
      </table>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 8, fontSize: 12, color: C.dim }}>
        {['reconciled', 'archive', 'open', 'recheck', 'missing', 'not_over'].map(function (k) { var s = CELL[k]; return <span key={k}><span style={{ display: 'inline-block', minWidth: 16, textAlign: 'center', background: s[0], color: s[1], fontWeight: 800, marginRight: 5, border: k === 'missing' ? '1px solid #7f1d1d' : 0 }}>{s[2] || ' '}</span>{RECON_WORDS[k]}</span>; })}
        <span><span style={{ display: 'inline-block', minWidth: 16, textAlign: 'center', background: C.ok, color: '#000', fontWeight: 800, marginRight: 5, borderBottom: '4px solid ' + C.check }}>A</span>Archive kept; the new PDF differs (Recheck)</span>
      </div>
    </div>}
    {b && b.rows.length === 0 && <div style={{ color: C.dim, marginTop: 8 }}>No bank or card account of this company is open to you here.</div>}
  </section>;
}
