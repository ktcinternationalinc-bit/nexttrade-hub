'use client';
// Tax portal → Income & expenses (v55.83-AGW; Max 12 Dec 2026, with the Transaction history screenshot: "This is the type of functionality
// that needs to be integrated in this tax portal. We have all of the breakdowns of the income, the expenses. We can change it right in there.
// I need to see also the transactions themselves if I need to. Everything should be part of this portal.").
// The company and period on screen → every income and expense category with its lines, debits, credits and amount (the SAME books and dates
// as the Profit & Loss, so the totals are the P&L's). Click a category: its lines open in a side panel. A person with "Change categories"
// for the company can move ONE line to another category right there — KTC's and Nextrade's archived Wave lines (the move is kept in the Hub,
// Wave is never touched) and the Hub's own bank lines. Every check is on the server (/api/accounting/tax-pack reads, /api/accounting/accountant
// moves); this screen only shows what they answer. SWC-safe: var + string concatenation.
import { useEffect, useMemo, useRef, useState } from 'react';
import { portalCall } from '../AccountingPortalKit';
import { IE_BOOKS, IE_TARGET_GROUP_LABELS, IE_MOVE_UNKNOWN, IE_SET_UNKNOWN, ieTargetsFromCategories } from '../../lib/portal-income-expenses';
import { THEME, SRC_COLOR, money, cell, num, head, headNum, ctl, on } from './portal-theme';

var C = THEME; var GOLD = C.gold || '#c9a640';
var SHORT = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
var BOOK_TAG = { wave_ktc: 'Wave', wave_cash: 'Wave', hub_bank: 'Bank', clickbooks: 'Hub books' };
var SHOW = [['all', 'All'], ['in', 'Income'], ['out', 'Costs']];
var IN_GROUPS = { income: 1, other_income: 1 };
var PAGE = 300;

function count(n) { return Number(n || 0).toLocaleString('en-US'); }
function tag(source) { return <span key={source} title={IE_BOOKS[source] || source} style={{ display: 'inline-block', background: SRC_COLOR[source] || '#3f3f46', color: '#fff', fontSize: 11, fontWeight: 700, padding: '1px 6px', marginRight: 4 }}>{BOOK_TAG[source] || source}</span>; }
function Kpi(props) {
  return <div style={{ background: C.panel, border: '1px solid ' + (props.accent || C.line), borderTop: '3px solid ' + (props.accent || C.line), padding: '10px 14px', minWidth: 150, flex: '1 1 150px', cursor: props.onClick ? 'pointer' : 'default' }}
    onClick={props.onClick} role={props.onClick ? 'button' : undefined} tabIndex={props.onClick ? 0 : undefined} onKeyDown={props.onClick ? function (e) { if (e.key === 'Enter') { props.onClick(); } } : undefined}>
    <div style={{ color: C.dim, fontSize: 11, fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase' }}>{props.label}</div>
    <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4, fontVariantNumeric: 'tabular-nums', color: props.color || C.text }}>{props.value}</div>
    {props.sub && <div style={{ color: C.dim, fontSize: 12, marginTop: 2 }}>{props.sub}</div>}
  </div>;
}

export default function PortalIncomeExpenses(props) {
  var company = props.company; var period = props.period; var ask = props.ask;
  var flags = (props.acct && props.acct.companies && props.acct.companies[company]) || {};
  var mayMove = flags.categories_edit === true;
  var [res, setRes] = useState(null); var [err, setErr] = useState(''); var [busy, setBusy] = useState(false);
  var [find, setFind] = useState(''); var [show, setShow] = useState('all'); var [sortBy, setSortBy] = useState('name');
  var [open, setOpen] = useState(null); var [lines, setLines] = useState(null); var [linesErr, setLinesErr] = useState(''); var [linesBusy, setLinesBusy] = useState(false);
  var [limit, setLimit] = useState(PAGE); var [lineFind, setLineFind] = useState('');
  var [edit, setEdit] = useState(null); var [targets, setTargets] = useState({}); var [toast, setToast] = useState(''); var [warn, setWarn] = useState('');
  // viewNo: bumped whenever the company, period or basis changes, so an answer that arrives later (a read or a save) never shows old-period
  // numbers under the new label and never reopens an old edit (Codex 12 Dec 14:42 UTC)
  var readNo = useRef(0); var linesNo = useRef(0); var viewNo = useRef(0);

  function load(force) {
    if (!period) { return; }
    var n = ++readNo.current; setBusy(true); setErr('');
    ask('ie_categories', {}, period, force).then(function (j) {
      if (n !== readNo.current) { return; }
      setBusy(false); if (j && j.ok) { setRes(j); } else { setRes(null); setErr((j && j.error) || 'Could not load.'); }
    });
  }
  useEffect(function () { viewNo.current++; linesNo.current++; setRes(null); setOpen(null); setLines(null); setEdit(null); setToast(''); setWarn(''); load(false); }, [company, period ? period.from : '', period ? period.to : '', props.basis]); // eslint-disable-line react-hooks/exhaustive-deps

  function openCat(o) {
    var n = ++linesNo.current; setOpen(o); setEdit(null); setLines(null); setLinesErr(''); setLinesBusy(true); setLimit(PAGE); setLineFind('');
    ask('ie_lines', o.review ? { review: true } : { account: o.account }, period, true).then(function (j) {
      if (n !== linesNo.current) { return; }
      setLinesBusy(false); if (j && j.ok) { setLines(j); } else { setLinesErr((j && j.error) || 'Could not load the lines.'); }
    });
  }
  function close() { linesNo.current++; setOpen(null); setLines(null); setEdit(null); }
  useEffect(function () {
    if (!open) { return undefined; }
    function onKey(e) { if (e.key === 'Escape') { close(); } }
    window.addEventListener('keydown', onKey); return function () { window.removeEventListener('keydown', onKey); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  function loadTargets(book) {
    if (targets[book]) { return Promise.resolve({ ok: true, list: targets[book] }); }
    var p = book === 'hub_bank'
      ? portalCall({ action: 'categories', company: company }).then(function (j) { return j && j.ok ? { ok: true, list: ieTargetsFromCategories(j.categories || [], props.superAdmin === true) } : { ok: false, error: (j && j.error) || 'The categories could not be read.' }; })
      : ask('ie_targets', { book: book }, period).then(function (j) { return j && j.ok ? { ok: true, list: (j.data && j.data.targets) || [] } : { ok: false, error: (j && j.error) || 'The accounts could not be read.' }; });
    return p.then(function (r) { if (r.ok) { setTargets(function (t) { var x = Object.assign({}, t); x[book] = r.list; return x; }); } return r; });
  }
  function startEdit(i, l) {
    setToast(''); setWarn(''); setEdit({ idx: i, line: l, pick: '', reason: '', saving: false, msg: 'Reading the list…' });
    loadTargets(l.move.book).then(function (r) { setEdit(function (e) { return e && e.idx === i ? Object.assign({}, e, { msg: r.ok ? '' : r.error }) : e; }); });
  }
  // confirmN: how many lines of the Wave transaction the person was shown and confirmed (KTC; 1 unless the server listed a group)
  function save(confirmN) {
    var e = edit; if (!e || !e.pick || e.saving) { return; }
    var l = e.line; var m = l.move; var v = viewNo.current; var cat = open; var n = typeof confirmN === 'number' && confirmN > 1 ? confirmN : 1;
    setEdit(Object.assign({}, e, { saving: true, msg: '' }));
    function mine(cur) { return cur && cur.line === l; }
    var body = m.book === 'hub_bank'
      ? { action: 'set_category', company: company, id: m.id, category_key: e.pick, expected_category: m.category_key || null }
      : Object.assign({ action: 'archive_move', company: company, book: m.book, row: m.row, to_account_key: e.pick, expected_account: l.account, reason: e.reason || '' }, m.book === 'wave_ktc' ? { month: m.month, expected_lines: n } : { import_id: m.import_id });
    portalCall(body).then(function (j) {
      // the company, period or basis changed while saving: the screen already reads the new view; never reopen the old edit or category
      if (v !== viewNo.current) { if (j && (j.ok || j.uncertain) && props.onChanged) { props.onChanged(); } return; }
      if (j && j.ok) {
        var to = j.account || j.category || 'the new category';
        setEdit(function (cur) { return mine(cur) ? null : cur; });
        setToast(j.unchanged || j.moved === false ? 'Already in ' + to + ' — nothing changed.' : 'Moved to ' + to + '.' + (j.lines_moved > 1 ? ' ' + j.lines_moved + ' lines of the same Wave transaction moved together.' : '') + ' The totals and the tax reports follow.');
        if (props.onChanged) { props.onChanged(); }
        load(true); if (cat) { openCat(cat); }
      } else if (j && j.uncertain) {
        // the answer was lost: it may have moved. Never "Nothing was changed" — read everything again so the person sees where it is now
        setEdit(function (cur) { return mine(cur) ? null : cur; }); setWarn('Not confirmed. ' + (m.book === 'hub_bank' ? IE_SET_UNKNOWN : IE_MOVE_UNKNOWN));
        if (props.onChanged) { props.onChanged(); }
        load(true); if (cat) { openCat(cat); }
      } else if (j && j.code === 'group' && Array.isArray(j.group_lines)) {
        setEdit(function (cur) { return mine(cur) ? Object.assign({}, cur, { saving: false, group: j.group_lines, expected: j.lines_moved, msg: j.error }) : cur; });
      } else {
        setEdit(function (cur) { return mine(cur) ? Object.assign({}, cur, { saving: false, msg: (j && j.error) || 'Not saved. Nothing was changed.' }) : cur; });
      }
    });
  }

  var d = res && res.ok && res.company === company ? res.data : null;
  var sections = useMemo(function () {
    if (!d) { return []; }
    var f = find.trim().toLowerCase();
    return d.sections.filter(function (s) { return show === 'all' || (show === 'in' ? IN_GROUPS[s.group] : !IN_GROUPS[s.group]); }).map(function (s) {
      var rows = s.rows.filter(function (r) { return !f || String(r.account).toLowerCase().indexOf(f) >= 0; });
      if (sortBy === 'amount') { rows = rows.slice().sort(function (a, b) { return Math.abs(b.amount_minor) - Math.abs(a.amount_minor); }); }
      if (sortBy === 'lines') { rows = rows.slice().sort(function (a, b) { return b.lines - a.lines; }); }
      return Object.assign({}, s, { shown: rows });
    }).filter(function (s) { return s.rows.length > 0; });
  }, [d, find, show, sortBy]);

  function excelCategories() {
    if (!d) { return; }
    import('xlsx').then(function (XLSX) {
      var aoa = [[SHORT[company] + ' — Income & expenses'], ['Period: ' + period.from + ' to ' + period.to + (res.basis ? ' · ' + res.basis : '')], ['Books: ' + (res.segments || []).map(function (s) { return IE_BOOKS[s.source] + ' ' + s.from + ' to ' + s.to; }).join('; ')], [],
        ['Category', 'Books', 'Lines', 'Debits', 'Credits', 'Amount']];
      d.sections.forEach(function (s) {
        if (!s.rows.length) { return; }
        aoa.push([s.label.toUpperCase()]);
        s.rows.forEach(function (r) { aoa.push([r.account, r.sources.map(function (x) { return IE_BOOKS[x]; }).join(', '), r.lines_known ? r.lines : '', r.amounts_known ? r.debit_minor / 100 : '', r.amounts_known ? r.credit_minor / 100 : '', r.amount_minor / 100]); });
        aoa.push(['Total ' + s.label, '', s.lines, s.debit_minor / 100, s.credit_minor / 100, s.total_minor / 100]);
      });
      aoa.push([]); aoa.push(['Gross profit', '', '', '', '', d.gross_profit_minor / 100]); aoa.push(['Net profit', '', '', '', '', d.net_minor / 100]);
      if (d.review && d.review.count) { aoa.push(['Bank lines not categorised yet (not in the totals)', '', d.review.count, d.review.money_out_minor / 100, d.review.money_in_minor / 100, '']); }
      var ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = [{ wch: 50 }, { wch: 34 }, { wch: 8 }, { wch: 15 }, { wch: 15 }, { wch: 15 }];
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Income & expenses');
      XLSX.writeFile(wb, SHORT[company] + '-Income-and-expenses-' + period.from + '-to-' + period.to + '.xlsx');
    }).catch(function () { setErr('The Excel file could not be made.'); });
  }
  function excelLines() {
    if (!lines || !lines.data) { return; }
    import('xlsx').then(function (XLSX) {
      var aoa = [[SHORT[company] + ' — ' + (open.review ? 'Bank lines not categorised yet' : open.account)], ['Period: ' + period.from + ' to ' + period.to], [], ['Date', 'Description', 'Customer / vendor', 'Reference', 'Bank account', 'Book', 'Debit', 'Credit']];
      lines.data.rows.forEach(function (l) { aoa.push([l.date, l.description, l.party, l.ref, l.bank, IE_BOOKS[l.source] || l.source, l.debit_minor / 100, l.credit_minor / 100]); });
      aoa.push(['Total', '', '', '', '', '', lines.data.debit_minor / 100, lines.data.credit_minor / 100]);
      var ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = [{ wch: 11 }, { wch: 50 }, { wch: 26 }, { wch: 18 }, { wch: 16 }, { wch: 26 }, { wch: 13 }, { wch: 13 }];
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Lines');
      XLSX.writeFile(wb, SHORT[company] + '-' + String(open.review ? 'not-categorised' : open.account).replace(/[^A-Za-z0-9]+/g, '-').substring(0, 40) + '-' + period.from + '-to-' + period.to + '.xlsx');
    }).catch(function () { setLinesErr('The Excel file could not be made.'); });
  }

  var shownLines = useMemo(function () {
    if (!lines || !lines.data) { return []; }
    var f = lineFind.trim().toLowerCase();
    return lines.data.rows.map(function (l, i) { return { l: l, i: i }; }).filter(function (x) { return !f || [x.l.description, x.l.party, x.l.ref, x.l.bank, x.l.date].join(' ').toLowerCase().indexOf(f) >= 0; });
  }, [lines, lineFind]);

  var th = Object.assign({}, head, { cursor: 'pointer' });
  return <div data-portal="income-expenses">
    <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
      <div>
        <h2 style={{ fontSize: 22, fontWeight: 800, margin: 0, letterSpacing: 0.2 }}>Income &amp; expenses</h2>
        <div style={{ color: C.dim, fontSize: 13, marginTop: 3 }}>Every income and expense category of {SHORT[company]} for {period ? period.from + ' to ' + period.to : 'the period'}{res && res.basis ? ' · ' + res.basis : ''}. Click a category for its lines{mayMove ? '; change a line’s category right there' : ''}.</div>
      </div>
      <span style={{ display: 'inline-flex', gap: 6 }}>
        <button type="button" style={ctl} onClick={excelCategories} disabled={!d}>Excel</button>
        <button type="button" style={ctl} onClick={function () { load(true); }} disabled={busy}>Refresh</button>
      </span>
    </div>
    {err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', marginBottom: 12, fontWeight: 600 }}>{err}</div>}
    {toast && <div role="status" style={{ background: C.ok, color: '#000', padding: '8px 12px', marginBottom: 12, fontWeight: 700 }}>{toast}</div>}
    {warn && <div role="alert" style={{ background: C.check, color: '#000', padding: '8px 12px', marginBottom: 12, fontWeight: 700 }}>{warn}</div>}
    {busy && !d && <div style={{ color: C.dim, padding: '18px 0' }}>Reading the books…</div>}
    {d && <>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <Kpi label="Income" value={money(d.income_minor + d.other_income_minor)} sub={d.other_income_minor ? 'incl. other income ' + money(d.other_income_minor) : null} />
        <Kpi label="Cost of goods" value={money(d.cogs_minor)} sub={'Gross profit ' + money(d.gross_profit_minor)} />
        <Kpi label="Expenses" value={money(d.expense_minor + d.other_expense_minor)} sub={d.other_expense_minor ? 'incl. other expenses ' + money(d.other_expense_minor) : null} />
        <Kpi label="Net profit" value={money(d.net_minor)} accent={GOLD} color={d.net_minor < 0 ? '#f87171' : GOLD} />
        <Kpi label="Lines" value={count(d.lines)} sub={d.sections.reduce(function (s, x) { return s + x.rows.length; }, 0) + ' categories'} />
        {d.review && d.review.count > 0 && <Kpi label="Not categorised yet" value={count(d.review.count)} accent={C.gap} color="#f87171" sub={'Click to sort them · out ' + money(d.review.money_out_minor) + ' / in ' + money(d.review.money_in_minor)} onClick={function () { openCat({ review: true }); }} />}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, color: C.dim, fontSize: 12 }}>
        <span style={{ fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase' }}>Books</span>
        {(res.segments || []).map(function (s) { return <span key={s.source + s.from} style={{ border: '1px solid ' + C.line, padding: '3px 8px' }}>{tag(s.source)}{IE_BOOKS[s.source]} · {s.from} → {s.to}</span>; })}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <input type="search" value={find} onChange={function (e) { setFind(e.target.value); }} placeholder="Find a category…" aria-label="Find a category" style={Object.assign({}, ctl, { cursor: 'text', minWidth: 240 })} />
        <span role="group" aria-label="Show" style={{ display: 'inline-flex' }}>{SHOW.map(function (s) { return <button key={s[0]} type="button" aria-pressed={show === s[0]} onClick={function () { setShow(s[0]); }} style={Object.assign({}, ctl, { marginRight: -1 }, show === s[0] ? on : {})}>{s[1]}</button>; })}</span>
        <span style={{ color: C.dim, fontSize: 12 }}>Sort</span>
        <select value={sortBy} onChange={function (e) { setSortBy(e.target.value); }} style={ctl} aria-label="Sort"><option value="name">By name</option><option value="amount">By amount</option><option value="lines">By lines</option></select>
      </div>
      <div style={{ overflowX: 'auto', border: '1px solid ' + C.line }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
          <thead><tr><th style={head}>Category</th><th style={head}>Books</th><th style={headNum}>Lines</th><th style={headNum}>Debits</th><th style={headNum}>Credits</th><th style={headNum}>Amount</th></tr></thead>
          <tbody>
            {sections.map(function (s) {
              return [<tr key={'h' + s.group}><td colSpan={6} style={Object.assign({}, cell, { color: GOLD, fontWeight: 800, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', background: '#0a0a0a', paddingTop: 12 })}>{s.label}</td></tr>]
                .concat(s.shown.map(function (r) {
                  var isOpen = open && !open.review && open.account === r.account;
                  var canOpen = !r.adjustment;
                  return <tr key={s.group + '|' + r.account} className={isOpen ? 'tp-open' : undefined} onClick={canOpen ? function () { openCat({ account: r.account }); } : undefined} style={{ cursor: canOpen ? 'pointer' : 'default' }} tabIndex={canOpen ? 0 : undefined} onKeyDown={canOpen ? function (e) { if (e.key === 'Enter') { openCat({ account: r.account }); } } : undefined}>
                    <td style={Object.assign({}, cell, { borderLeft: '3px solid ' + (isOpen ? GOLD : 'transparent') })}>
                      <span style={{ fontWeight: 600 }}>{r.account}</span>
                      {r.adjustment && <span style={{ color: C.dim, fontSize: 12 }}> · cash-basis line, no lines of its own</span>}
                      {r.uncategorized && <span style={{ background: C.check, color: '#000', fontSize: 11, fontWeight: 700, padding: '1px 6px', marginLeft: 6 }}>Uncategorised in Wave</span>}
                      {r.guessed && <span title="Sorted by its name — the accountant confirms it" style={{ background: '#3f3f46', color: '#fff', fontSize: 11, fontWeight: 700, padding: '1px 6px', marginLeft: 6 }}>Sorted by name</span>}
                      {r.moved_lines > 0 && <span style={{ color: GOLD, fontSize: 12 }}> · {r.moved_lines} moved here</span>}
                      {r.payroll && <span style={{ color: C.dim, fontSize: 12 }}> · payroll</span>}
                    </td>
                    <td style={cell}>{r.sources.map(tag)}</td>
                    <td style={num}>{r.lines_known ? count(r.lines) : '—'}</td>
                    <td style={num}>{r.amounts_known ? money(r.debit_minor) : '—'}</td>
                    <td style={num}>{r.amounts_known ? money(r.credit_minor) : '—'}</td>
                    <td style={Object.assign({}, num, { fontWeight: 700 })}>{money(r.amount_minor)}</td>
                  </tr>;
                }))
                .concat([<tr key={'t' + s.group}><td colSpan={2} style={Object.assign({}, cell, { fontWeight: 800 })}>Total {s.label.toLowerCase()}</td><td style={Object.assign({}, num, { fontWeight: 800 })}>{count(s.lines)}</td><td style={Object.assign({}, num, { fontWeight: 800 })}>{money(s.debit_minor)}</td><td style={Object.assign({}, num, { fontWeight: 800 })}>{money(s.credit_minor)}</td><td style={Object.assign({}, num, { fontWeight: 800, borderTop: '1px solid ' + C.dim })}>{money(s.total_minor)}</td></tr>]);
            })}
            <tr><td colSpan={5} style={Object.assign({}, cell, { fontWeight: 800, fontSize: 15, color: GOLD, borderTop: '2px solid ' + GOLD })}>Net profit</td><td style={Object.assign({}, num, { fontWeight: 800, fontSize: 15, color: d.net_minor < 0 ? '#f87171' : GOLD, borderTop: '2px solid ' + GOLD })}>{money(d.net_minor)}</td></tr>
          </tbody>
        </table>
      </div>
      {(res.notes || []).length > 0 && <div style={{ marginTop: 10 }}>{res.notes.map(function (n) { return <div key={n} style={{ color: C.dim, fontSize: 12, marginTop: 3 }}>· {n}</div>; })}</div>}
    </>}

    {open && <div onClick={close} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 40 }} aria-hidden="true" />}
    {open && <aside role="dialog" aria-modal="true" aria-label={open.review ? 'Bank lines not categorised yet' : open.account} style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(1040px, 100%)', background: C.bg, borderLeft: '3px solid ' + GOLD, zIndex: 41, overflowY: 'auto', padding: '16px 18px 40px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
        <div>
          <div style={{ color: GOLD, fontSize: 11, fontWeight: 800, letterSpacing: 0.8, textTransform: 'uppercase' }}>{SHORT[company]} · {period.from} → {period.to}</div>
          <div style={{ fontSize: 20, fontWeight: 800, marginTop: 2 }}>{open.review ? 'Bank lines not categorised yet' : open.account}</div>
          {lines && lines.data && <div style={{ color: C.dim, fontSize: 13, marginTop: 2 }}>{count(lines.data.count)} lines · debits {money(lines.data.debit_minor)} · credits {money(lines.data.credit_minor)}{lines.data.payroll_left_out ? ' · ' + lines.data.payroll_left_out + ' payroll lines not shown to you' : ''}</div>}
        </div>
        <span style={{ display: 'inline-flex', gap: 6 }}>
          <button type="button" style={ctl} onClick={excelLines} disabled={!lines}>Excel</button>
          <button type="button" style={Object.assign({}, ctl, on)} onClick={close}>Close ✕</button>
        </span>
      </div>
      {toast && <div role="status" style={{ background: C.ok, color: '#000', padding: '7px 12px', marginBottom: 10, fontWeight: 700 }}>{toast}</div>}
      {warn && <div role="alert" style={{ background: C.check, color: '#000', padding: '7px 12px', marginBottom: 10, fontWeight: 700 }}>{warn}</div>}
      {!mayMove && <div style={{ color: C.dim, fontSize: 12, marginBottom: 8 }}>Changing a line’s category is switched on per person by the super admin (“Change categories”).</div>}
      {linesBusy && <div style={{ color: C.dim }}>Reading the lines…</div>}
      {linesErr && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', marginBottom: 10, fontWeight: 600 }}>{linesErr}</div>}
      {lines && lines.data && <>
        <input type="search" value={lineFind} onChange={function (e) { setLineFind(e.target.value); setLimit(PAGE); }} placeholder="Find a line (description, vendor, date)…" aria-label="Find a line" style={Object.assign({}, ctl, { cursor: 'text', minWidth: 300, marginBottom: 8 })} />
        {!lines.data.complete && <div style={{ color: C.check, fontSize: 12, marginBottom: 6 }}>The first {count(lines.data.rows.length)} of {count(lines.data.count)} lines are shown — choose a shorter period for the rest.</div>}
        <div style={{ overflowX: 'auto', border: '1px solid ' + C.line }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 820 }}>
            <thead><tr><th style={head}>Date</th><th style={head}>Description</th><th style={head}>Customer / vendor</th><th style={head}>Ref · bank</th><th style={head}>Book</th><th style={headNum}>Debit</th><th style={headNum}>Credit</th><th style={head}>{mayMove ? 'Category' : ''}</th></tr></thead>
            <tbody>
              {shownLines.slice(0, limit).map(function (x) {
                var l = x.l; var i = x.i; var editing = edit && edit.idx === i;
                var list = edit && editing ? (targets[l.move ? l.move.book : ''] || []) : [];
                var extra = l.moved_from_key && !list.some(function (t) { return t.key === l.moved_from_key; }) ? [{ key: l.moved_from_key, label: 'Back to ' + l.moved_from + ' (where Wave filed it)', group: 'back' }] : [];
                var groups = {}; extra.concat(list).forEach(function (t) { (groups[t.group] = groups[t.group] || []).push(t); });
                return [<tr key={'l' + i} style={editing ? { background: '#14110a' } : null}>
                  <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{l.date}</td>
                  <td style={cell}>{l.description}{l.moved_from && <div style={{ color: GOLD, fontSize: 12 }}>Moved here from {l.moved_from}</div>}</td>
                  <td style={cell}>{l.party}</td>
                  <td style={Object.assign({}, cell, { color: C.dim, fontSize: 12 })}>{[l.ref, l.bank].filter(Boolean).join(' · ')}</td>
                  <td style={cell}>{tag(l.source)}</td>
                  <td style={num}>{l.debit_minor ? money(l.debit_minor) : ''}</td>
                  <td style={num}>{l.credit_minor ? money(l.credit_minor) : ''}</td>
                  <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>
                    {mayMove && l.move && !editing && <button type="button" style={Object.assign({}, ctl, { padding: '3px 10px', fontSize: 12, borderColor: GOLD, color: GOLD })} onClick={function () { startEdit(i, l); }}>Change</button>}
                    {mayMove && !l.move && <span title={l.no_move || ''} style={{ color: C.dim, fontSize: 12, cursor: 'help' }}>Fixed here ⓘ</span>}
                  </td>
                </tr>].concat(editing ? [<tr key={'e' + i} style={{ background: '#14110a' }}><td colSpan={8} style={Object.assign({}, cell, { borderLeft: '3px solid ' + GOLD })}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span style={{ fontWeight: 700 }}>Move this line from <span style={{ color: GOLD }}>{l.account}</span> to</span>
                    <select value={edit.pick} onChange={function (e) { setEdit(Object.assign({}, edit, { pick: e.target.value, msg: '' })); }} style={Object.assign({}, ctl, { minWidth: 280 })} aria-label="New category" disabled={edit.saving}>
                      <option value="">Pick the category…</option>
                      {Object.keys(groups).map(function (g) { return <optgroup key={g} label={g === 'back' ? 'Undo' : (IE_TARGET_GROUP_LABELS[g] || g)}>{groups[g].filter(function (t) { return t.label !== l.account; }).map(function (t) { return <option key={t.key} value={t.key}>{t.label}</option>; })}</optgroup>; })}
                    </select>
                    {l.move.book !== 'hub_bank' && <input type="text" value={edit.reason} maxLength={300} onChange={function (e) { setEdit(Object.assign({}, edit, { reason: e.target.value })); }} placeholder="Why (optional)" aria-label="Why" style={Object.assign({}, ctl, { cursor: 'text', minWidth: 220 })} disabled={edit.saving} />}
                    <button type="button" onClick={function () { save(edit.expected || 1); }} disabled={!edit.pick || edit.saving} style={Object.assign({}, ctl, { background: GOLD, color: '#000', borderColor: GOLD, fontWeight: 800 })}>{edit.saving ? 'Saving…' : (edit.expected > 1 ? 'Move all ' + edit.expected + ' lines' : 'Save')}</button>
                    <button type="button" onClick={function () { setEdit(null); }} disabled={edit.saving} style={ctl}>Cancel</button>
                  </div>
                  <div style={{ color: C.dim, fontSize: 12, marginTop: 6 }}>
                    {l.move.book === 'wave_ktc' ? 'KTC’s Wave books: the move is kept in the Hub (Wave is not touched). Every line of this Wave transaction that sits in ' + l.account + ' moves with it; when there is more than one, you see them all and confirm first.' :
                      l.move.book === 'wave_cash' ? 'Nextrade’s Wave history: the move is kept in the Hub (Wave is not touched). Only this line moves.' :
                      'This Hub bank line only: no rule is learned and no other line changes.' + (company === 'nextrade' ? ' A Nextrade expense line makes or updates its KTC bill as it does in the Bank screen.' : '')}
                    {' '}Who, when and why is kept in the history.
                  </div>
                  {edit.msg && <div role="alert" style={{ color: edit.msg === 'Reading the list…' ? C.dim : (edit.group ? GOLD : '#f87171'), fontWeight: 600, marginTop: 6 }}>{edit.msg}</div>}
                  {edit.group && edit.group.length > 0 && <div style={{ marginTop: 6, border: '1px solid ' + GOLD, padding: '6px 8px' }} aria-label="The lines that move together">
                    <div style={{ fontWeight: 800, color: GOLD, marginBottom: 4 }}>{edit.group.length} lines move together:</div>
                    <table style={{ borderCollapse: 'collapse', width: '100%' }}><tbody>{edit.group.map(function (g, gi) {
                      return <tr key={gi}><td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{g.date}</td><td style={cell}>{g.description || '—'}</td><td style={cell}>{g.party || ''}</td>
                        <td style={num}>{g.debit_minor ? money(g.debit_minor) : ''}</td><td style={num}>{g.credit_minor ? money(g.credit_minor) : ''}</td></tr>;
                    })}</tbody></table>
                  </div>}
                </td></tr>] : []);
              })}
            </tbody>
          </table>
        </div>
        {shownLines.length > limit && <button type="button" style={Object.assign({}, ctl, { marginTop: 8 })} onClick={function () { setLimit(limit + PAGE); }}>Show {Math.min(PAGE, shownLines.length - limit)} more ({count(shownLines.length - limit)} left)</button>}
        {shownLines.length === 0 && <div style={{ color: C.dim, padding: 10 }}>No lines here.</div>}
      </>}
    </aside>}
  </div>;
}
