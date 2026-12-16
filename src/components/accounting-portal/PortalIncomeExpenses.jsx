'use client';
// Tax portal → Income & expenses (v55.83-AGW; Max 12 Dec 2026, with the Transaction history screenshot: "This is the type of functionality
// that needs to be integrated in this tax portal. We have all of the breakdowns of the income, the expenses. We can change it right in there.
// I need to see also the transactions themselves if I need to. Everything should be part of this portal.").
// The company and period on screen → every income and expense category with its lines, debits, credits and amount (the SAME books and dates
// as the Profit & Loss, so the totals are the P&L's). Click a category: its lines open in a side panel. A person with "Change categories"
// for the company can move ONE line to another category right there — KTC's and Nextrade's archived Wave lines (the move is kept in the Hub,
// Wave is never touched) and the Hub's own bank lines. Every check is on the server (/api/accounting/tax-pack reads, /api/accounting/accountant
// moves); this screen only shows what they answer. SWC-safe: var + string concatenation.
// v55.83-AGZ (Max 12 Dec 2026: "it should be facilitated where they integrated with the documents"; "how we can create the rules in the tax
// portal"): every line shows the documents the Hub already holds for it (a Hub bank line: its KTC bill / invoice, a file attached to it, the
// bank statement PDF that covers it; a KTC Wave line: the Hub bill / invoice with the same number) — each opened through the route that
// already checks who may see it (/api/accounting/accountant document_open / sales_invoice / line_file_open, /api/accounting/statements).
// "Make a rule" on a Hub bank line and "Rules" (the company's rules) save through the Hub's own rules routes with their own checks
// (PortalRules.jsx). Rules apply to Hub bank lines only, never to the Wave history.
import { useEffect, useMemo, useRef, useState } from 'react';
import { portalCall } from '../AccountingPortalKit';
import { IE_BOOKS, IE_TARGET_GROUP_LABELS, IE_MOVE_UNKNOWN, IE_SET_UNKNOWN, ieTargetsFromCategories, IE_NO_DOC, ieDocKey, ieDocRefs, ieDocsMerge } from '../../lib/portal-income-expenses';
import { THEME, SRC_COLOR, money, cell, num, head, headNum, ctl, on } from './portal-theme';
import { hubFetch } from '../../lib/hub-fetch';
import { usePortalRefresh } from './portal-refresh';
import { CategorySelect, useCategoryPulse, portalCategoryApi } from '../CategoryPicker'; // v55.83-AHI — the one picker
import { fetchPdf } from '../BankStatementsPortal';
import { RuleForm } from './PortalRules';
import CategoryRulesPanel from '../CategoryRulesPanel'; // v55.83-AHK — the one Rules page, the same as in the Hub
import { IE_RULES_SENTENCE, ieRuleDraft } from '../../lib/portal-line-rules';
// KTC Internal view (Max 12 Dec 2026): the same Tax view / Internal view switch as the Profit & Loss
import { ViewSwitch, InternalSummary } from './PortalReports';
import { SOURCES, INTERNAL_SOURCE, INTERNAL_NOTE, INTERNAL_OPENS, INTERNAL_NO_MOVES } from '../../lib/tax-pack-reports';

var C = THEME; var GOLD = C.gold || '#c9a640';
var SHORT = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
var BOOK_TAG = { wave_ktc: 'Hub imported history', wave_cash: 'Hub imported history', hub_bank: 'Bank', clickbooks: 'Hub books', via_rtm: 'Paid via RTM' };
var SHOW = [['all', 'All'], ['in', 'Income'], ['out', 'Costs']];
var IN_GROUPS = { income: 1, other_income: 1 };
var PAGE = 300;

function count(n) { return Number(n || 0).toLocaleString('en-US'); }
// v55.83-AGZ — the documents of a line, in plain words
var DOC_KIND = { bill: 'Bill file', bill_nofile: 'Bill', invoice: 'Invoice', line_file: 'Attached file', statement: 'Statement PDF' };
var small = Object.assign({}, ctl, { padding: '3px 10px', fontSize: 12 });
// the bank statements route (its own rights: the statements a person may see; the PDF itself only with the payroll right)
function statementsCall(body) {
  return hubFetch('/api/accounting/statements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().then(function (j) { if (!j || typeof j !== 'object') { return { ok: false, http_status: r.status }; } j.http_status = r.status; return j; }, function () { return { ok: false, http_status: r.status, error: 'The answer was not readable (' + r.status + ').' }; }); })
    .catch(function (e) { return { ok: false, error: 'Could not reach the Hub: ' + ((e && e.message) || 'network') }; });
}
// a KTC invoice as the Hub shows it (an invoice has no stored file)
function InvoiceView(props) {
  var j = props.data || {}; var inv = j.invoice || {}; var items = j.items || [];
  var cur = inv.currency && inv.currency !== 'USD' ? inv.currency + ' ' : '$';
  function amt(v) { return cur + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  return <div style={{ border: '1px solid ' + C.line, background: C.panel, padding: '8px 10px', marginTop: 6 }} aria-label={'Invoice ' + (inv.number || '')}>
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <div style={{ fontWeight: 800 }}>Invoice {inv.number || ''} · {inv.date || ''} · {(j.customer && j.customer.name) || inv.customer || ''}</div>
      <button type="button" style={small} onClick={props.onClose}>Close</button>
    </div>
    <div style={{ color: C.dim, fontSize: 13, marginTop: 2 }}>Total {amt(inv.total)} · paid {amt(inv.paid)} · balance {amt(inv.balance)}{inv.status ? ' · ' + inv.status : ''}{inv.due ? ' · due ' + inv.due : ''}</div>
    {items.length > 0 && <table style={{ borderCollapse: 'collapse', width: '100%', marginTop: 6 }}><thead><tr><th style={head}>Item</th><th style={headNum}>Qty</th><th style={headNum}>Amount</th></tr></thead>
      <tbody>{items.map(function (x, xi) { return <tr key={xi}><td style={cell}>{x.description}</td><td style={num}>{x.quantity}</td><td style={num}>{amt(x.amount)}</td></tr>; })}</tbody></table>}
  </div>;
}
function tag(source) { return <span key={source} title={IE_BOOKS[source] || SOURCES[source] || source} style={{ display: 'inline-block', background: SRC_COLOR[source] || '#3f3f46', color: '#fff', fontSize: 11, fontWeight: 700, padding: '1px 6px', marginRight: 4 }}>{BOOK_TAG[source] || source}</span>; }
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
  useEffect(function () { setFind(props.initialFocus || ''); }, [props.initialFocus, company]);
  var [open, setOpen] = useState(null); var [lines, setLines] = useState(null); var [linesErr, setLinesErr] = useState(''); var [linesBusy, setLinesBusy] = useState(false);
  var [limit, setLimit] = useState(PAGE); var [lineFind, setLineFind] = useState('');
  var [edit, setEdit] = useState(null); var [targets, setTargets] = useState({}); var [toast, setToast] = useState(''); var [warn, setWarn] = useState('');
  // viewNo: bumped whenever the company, period or basis changes, so an answer that arrives later (a read or a save) never shows old-period
  // numbers under the new label and never reopens an old edit (Codex 12 Dec 14:42 UTC)
  var readNo = useRef(0); var linesNo = useRef(0); var viewNo = useRef(0);
  // v55.83-AGZ — each line's documents (asked once per line on screen) and the rules (the accountant route's scope says who may: rules)
  var rf = (props.acct && props.acct.rules && props.acct.rules[company]) || {};
  var mayRules = rf.view === true; var mayRuleEdit = rf.edit === true;
  var [docs, setDocs] = useState({}); var [docsErr, setDocsErr] = useState(''); var [docNotes, setDocNotes] = useState([]); var [docRow, setDocRow] = useState(null); var [docMsg, setDocMsg] = useState(null); var [docsTry, setDocsTry] = useState(0);
  var [ruleRow, setRuleRow] = useState(null); var [rulesOpen, setRulesOpen] = useState(false);
  var docsAsked = useRef({});
  // KTC Internal view (Max 12 Dec 2026): offered only when the server says so (internal_allowed); its table is read from the server when chosen
  var [view, setView] = useState('tax'); var [inner, setInner] = useState(null); var [innerErr, setInnerErr] = useState(''); var [innerBusy, setInnerBusy] = useState(false);
  var innerNo = useRef(0);
  function resetDocs() { docsAsked.current = {}; setDocs({}); setDocsErr(''); setDocNotes([]); setDocRow(null); setDocMsg(null); setRuleRow(null); }

  function load(force) {
    if (!period) { return; }
    if (force) { innerNo.current++; setInner(null); setInnerBusy(false); setInnerErr(''); } // the Internal view is read again too
    var n = ++readNo.current; setBusy(true); setErr('');
    ask('ie_categories', {}, period, force).then(function (j) {
      if (n !== readNo.current) { return; }
      setBusy(false); if (j && j.ok) { setRes(j); } else { setRes(null); setErr((j && j.error) || 'Could not load.'); }
    });
  }
  useEffect(function () { viewNo.current++; linesNo.current++; setRes(null); setOpen(null);
    readNo.current++; setBusy(false); setLinesBusy(false); setLines(null); setEdit(null); setToast(''); setWarn(''); resetDocs(); setRulesOpen(false);
    innerNo.current++; setView('tax'); setInner(null); setInnerErr(''); setInnerBusy(false); load(true);
  }, [company, period ? period.from : '', period ? period.to : '', props.basis]); // eslint-disable-line react-hooks/exhaustive-deps

  // v55.83-AHI (Max 13 Dec: "They should refresh any time there's a change") — a category changed anywhere: the totals (and the open
  // category's lines) are read again within 30 seconds; never while a person is changing a line or writing a rule here
  var catApiIE = portalCategoryApi(portalCall, company);
  var refreshPaused = !!(busy || innerBusy || linesBusy || edit || rulesOpen || ruleRow !== null || docRow !== null);
  var refresh = usePortalRefresh([company, period?.from, period?.to, props.basis, view].join('|'),
    !!period, refreshPaused, function (accept) {
      var n = readNo.current, lineRead = linesNo.current;
      var includeInternal = view === 'internal' && res && res.internal_allowed === true;
      return Promise.all([
        ask('ie_categories', includeInternal ? { internal: true } : {}, period, true),
        open ? ask('ie_lines', lineQuery(open), period, true) : null
      ]).then(function (answers) {
        if (!accept() || n !== readNo.current) return;
        var j = answers[0], detail = answers[1];
        if (!j || !j.ok || j.company !== company) {
          setRes(null); setLines(null); setInner(null);
          setErr((j && j.error) || 'Could not refresh income and expenses.'); return;
        }
        setRes(j); setErr(''); setTargets({});
        setInner(includeInternal && j.internal && j.internal.data ? j : null); setInnerErr('');
        if (open && lineRead === linesNo.current) {
          setLines(detail && detail.ok ? detail : null);
          setLinesErr(detail && detail.ok ? '' : (detail && detail.error) || 'Could not refresh the open category.');
        }
        if (props.onChanged) props.onChanged();
      });
    });
  useCategoryPulse(catApiIE.pulse, refresh.changed, !!res);
  function lineQuery(o) { return o.review ? { review: true } : o.internal ? { account: o.account, internal: true } : { account: o.account }; }
  function openCat(o) {
    var n = ++linesNo.current; setOpen(o); setEdit(null); setLines(null); setLinesErr(''); setLinesBusy(true); setLimit(PAGE); setLineFind(''); resetDocs();
    // o.internal: a row of the Internal view — its lines are read with internal: true (Codex QA 12 Dec 2026: every row opens its records)
    ask('ie_lines', lineQuery(o), period, true).then(function (j) {
      if (n !== linesNo.current) { return; }
      setLinesBusy(false); if (j && j.ok) { setLines(j); } else { setLinesErr((j && j.error) || 'Could not load the lines.'); }
    });
  }
  function close() { linesNo.current++; setOpen(null); setLines(null); setEdit(null); resetDocs(); }
  function loadInternal() {
    if (!period) { return; }
    var n = ++innerNo.current; setInnerBusy(true); setInnerErr('');
    ask('ie_categories', { internal: true }, period, true).then(function (j) {
      if (n !== innerNo.current) { return; }
      setInnerBusy(false);
      if (j && j.ok && j.company === company && j.internal && j.internal.data) { setInner(j); } else { setInnerErr((j && j.error) || 'The Internal view could not be read.'); }
    });
  }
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
      ? { action: 'set_category', company: company, id: m.id, category_key: e.pick, expected_category: m.category_key || null, screen: 'portal_income_expenses' }
      : Object.assign({ action: 'archive_move', company: company, book: m.book, row: m.row, to_account_key: e.pick, expected_account: l.account, reason: e.reason || '' }, m.book === 'wave_ktc' ? { month: m.month, expected_lines: n } : { import_id: m.import_id });
    portalCall(body).then(function (j) {
      // the company, period or basis changed while saving: the screen already reads the new view; never reopen the old edit or category
      if (v !== viewNo.current) { if (j && (j.ok || j.uncertain) && props.onChanged) { props.onChanged(); } return; }
      if (j && j.ok) {
        var to = j.account || j.category || 'the new category';
        setEdit(function (cur) { return mine(cur) ? null : cur; });
        setToast(j.unchanged || j.moved === false ? 'Already in ' + to + ' — nothing changed.' : 'Moved to ' + to + '.' + (j.lines_moved > 1 ? ' ' + j.lines_moved + ' lines of the same Wave transaction moved together.' : '') + ' The totals and the tax reports follow.' + (j.hub_follow && j.hub_follow.followed ? ' Its Hub bank line now has the same category.' : ''));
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

  var mayInternal = !!(res && res.ok && res.company === company && company === 'ktc' && res.internal_allowed === true);
  var internalOn = mayInternal && view === 'internal';
  var d = internalOn ? (inner && inner.company === company ? inner.internal.data : null) : (res && res.ok && res.company === company ? res.data : null);
  // the Internal view chosen and not read yet (first click, after Refresh or a rule): read it
  useEffect(function () { if (internalOn && !inner && !innerBusy && !innerErr) { loadInternal(); } }, [internalOn, inner, innerBusy, innerErr]); // eslint-disable-line react-hooks/exhaustive-deps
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
      var aoa = [[SHORT[company] + ' — Income & expenses' + (internalOn ? ' — INTERNAL VIEW (not for the tax return)' : '')], ['Period: ' + period.from + ' to ' + period.to + (res.basis ? ' · ' + res.basis : '')], ['Books: ' + (res.segments || []).map(function (s) { return IE_BOOKS[s.source] + ' ' + s.from + ' to ' + s.to; }).join('; ')], [],
        ['Category', 'Books', 'Lines', 'Debits', 'Credits', 'Amount']];
      d.sections.forEach(function (s) {
        if (!s.rows.length) { return; }
        aoa.push([s.label.toUpperCase()]);
        s.rows.forEach(function (r) { aoa.push([r.account, r.sources.map(function (x) { return IE_BOOKS[x] || SOURCES[x]; }).join(', '), r.lines_known ? r.lines : '', r.amounts_known ? r.debit_minor / 100 : '', r.amounts_known ? r.credit_minor / 100 : '', r.amount_minor / 100]); });
        aoa.push(['Total ' + s.label, '', s.lines, s.debit_minor / 100, s.credit_minor / 100, s.total_minor / 100]);
      });
      aoa.push([]); aoa.push(['Gross profit', '', '', '', '', d.gross_profit_minor / 100]); aoa.push(['Net profit', '', '', '', '', d.net_minor / 100]);
      if (d.review && d.review.count) { aoa.push(['Bank lines not categorised yet (not in the totals)', '', d.review.count, d.review.money_out_minor / 100, d.review.money_in_minor / 100, '']); }
      if (internalOn && inner) { aoa.push([]); [INTERNAL_NOTE].concat(inner.internal.notes || []).forEach(function (t) { aoa.push([t]); }); }
      var ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = [{ wch: 50 }, { wch: 34 }, { wch: 8 }, { wch: 15 }, { wch: 15 }, { wch: 15 }];
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Income & expenses');
      XLSX.writeFile(wb, SHORT[company] + '-Income-and-expenses-' + (internalOn ? 'INTERNAL-' : '') + period.from + '-to-' + period.to + '.xlsx');
    }).catch(function () { setErr('The Excel file could not be made.'); });
  }
  function excelLines() {
    if (!lines || !lines.data) { return; }
    import('xlsx').then(function (XLSX) {
      var aoa = [[SHORT[company] + ' — ' + (open.review ? 'Bank lines not categorised yet' : open.account)], ['Period: ' + period.from + ' to ' + period.to], [], ['Date', 'Description', 'Customer / vendor', 'Reference', 'Bank / card account', 'Book', 'Debit', 'Credit']];
      lines.data.rows.forEach(function (l) { aoa.push([l.date, l.description, l.party, l.ref, l.bank || (l.other_side ? 'no bank · other side: ' + l.other_side : ''), IE_BOOKS[l.source] || l.source, l.debit_minor / 100, l.credit_minor / 100]); });
      aoa.push(['Total', '', '', '', '', '', lines.data.debit_minor / 100, lines.data.credit_minor / 100]);
      var ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = [{ wch: 11 }, { wch: 50 }, { wch: 26 }, { wch: 18 }, { wch: 34 }, { wch: 26 }, { wch: 13 }, { wch: 13 }];
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Lines');
      XLSX.writeFile(wb, SHORT[company] + '-' + String(open.review ? 'not-categorised' : open.account).replace(/[^A-Za-z0-9]+/g, '-').substring(0, 40) + '-' + period.from + '-to-' + period.to + '.xlsx');
    }).catch(function () { setLinesErr('The Excel file could not be made.'); });
  }

  var shownLines = useMemo(function () {
    if (!lines || !lines.data) { return []; }
    var f = lineFind.trim().toLowerCase();
    return lines.data.rows.map(function (l, i) { return { l: l, i: i }; }).filter(function (x) { return !f || [x.l.description, x.l.party, x.l.ref, x.l.bank, x.l.other_side, x.l.date].join(' ').toLowerCase().indexOf(f) >= 0; });
  }, [lines, lineFind]);

  // ── v55.83-AGZ — documents: ask the server what the Hub holds for the lines on screen (each line once; at most a page per question) ──
  useEffect(function () {
    if (!lines || !lines.data) { return; }
    // KTC's Internal view: a bill paid via RTM is a KTC bill — its documents are asked by number and vendor under KTC, as a Wave line's are
    var qs = ieDocRefs(shownLines.slice(0, limit).map(function (x) { return x.l; }), docsAsked.current);
    if (!qs.length) { return; }
    var n = linesNo.current;
    qs.forEach(function (q) { q.keys.forEach(function (k) { docsAsked.current[k] = true; }); });
    qs.reduce(function (p, q) { return p.then(function () { return askDocs(q, n); }); }, Promise.resolve());
  }, [shownLines, limit, docsTry]); // eslint-disable-line react-hooks/exhaustive-deps
  function askDocs(q, n) {
    var asks = [portalCall({ action: 'line_documents', company: company, bank: q.bank, wave: q.wave }), q.bank.length ? statementsCall({ action: 'line_statements', company: company, line_ids: q.bank }) : Promise.resolve(null)];
    return Promise.all(asks).then(function (rs) {
      if (n !== linesNo.current) { return; } // another category (or period) is on screen now
      var a = rs[0]; var st = rs[1];
      if (!a || !a.ok) { q.keys.forEach(function (k) { delete docsAsked.current[k]; }); setDocsErr((a && a.error) || 'The documents could not be read.'); return; }
      setDocs(function (cur) { return Object.assign({}, cur, ieDocsMerge(q, a, st && st.ok ? st.statements : null)); });
      // statements: a person the statements route does not open (403) simply gets none; anything else is said
      var more = [].concat(a.notes || []).concat(st && !st.ok && st.http_status !== 403 ? ['Bank statements could not be checked right now' + (st.error ? ' (' + st.error + ')' : '') + '.'] : []);
      if (more.length) { setDocNotes(function (cur) { var x = cur.slice(); more.forEach(function (m) { if (x.indexOf(m) < 0) { x.push(m); } }); return x; }); }
    });
  }
  // open one document of line i: a bill's file or a file attached to the bank line (a 60-second link), a statement PDF (through the statements
  // route in parts), an invoice (the Hub's own view of it, right here)
  function openDoc(d, i, di) {
    var n = linesNo.current;
    function still() { return n === linesNo.current; }
    setDocMsg({ row: i, busy: di });
    if (d.kind === 'statement') {
      var win = null;
      try { win = window.open('', '_blank'); if (win) { win.document.write('<p style="font-family:Arial">Opening the statement…</p>'); } } catch (eW) { win = null; }
      fetchPdf(d.file_id).then(function (buf) {
        var url = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
        if (win) { win.location.href = url; }
        setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
        if (still()) { setDocMsg(win ? { row: i, text: 'The statement opened in a new tab.' } : { row: i, text: 'The browser blocked the new tab.', link: url, linkWords: 'open the statement here (for 2 minutes)' }); }
      }).catch(function (e) { if (win) { win.close(); } if (still()) { setDocMsg({ row: i, bad: true, text: (e && e.message) || 'The PDF could not be opened.' }); } });
      return;
    }
    if (d.kind === 'invoice') {
      portalCall({ action: 'sales_invoice', company: 'ktc', id: d.id }).then(function (j) {
        if (!still()) { return; }
        if (j && j.ok) { setDocMsg({ row: i, invoice: j }); } else { setDocMsg({ row: i, bad: true, text: (j && j.error) || 'The invoice could not be read.' }); }
      });
      return;
    }
    var body = d.kind === 'line_file' ? { action: 'line_file_open', company: company, id: d.id } : { action: 'document_open', company: 'ktc', kind: 'bill', id: d.id, which: d.which };
    portalCall(body).then(function (j) {
      if (!still()) { return; }
      if (!j || !j.ok || !j.url) { setDocMsg({ row: i, bad: true, text: (j && j.error) || 'The file could not be opened.' }); return; }
      try { window.open(j.url, '_blank', 'noopener'); } catch (eO) { /* the link below still works */ }
      setDocMsg({ row: i, text: 'Opened “' + (j.name || d.name || 'the file') + '” in a new tab.', link: j.url, linkWords: 'open it here (the link works for 60 seconds)' });
    });
  }
  function docCell(l, i) {
    var k = ieDocKey(l); var list = k ? docs[k] : [];
    if (k && !list) { return docsErr ? <span title={docsErr} style={{ color: '#f87171', fontSize: 12 }}>?</span> : <span title="Looking for this line’s documents" style={{ color: C.dim, fontSize: 12 }}>…</span>; }
    var isOpen = docRow === i; var nDocs = list.length;
    return <button type="button" aria-expanded={isOpen} onClick={function () { setDocRow(isOpen ? null : i); setDocMsg(null); }} title={nDocs ? 'Show this line’s documents' : (l.no_doc || IE_NO_DOC)}
      style={Object.assign({}, small, nDocs ? { borderColor: GOLD, color: GOLD } : { color: C.dim }, isOpen ? { background: '#1a1405' } : {})}>{nDocs ? 'Documents (' + nDocs + ')' : 'None'}</button>;
  }
  function docRowEl(l, i) {
    var k = ieDocKey(l); var list = (k && docs[k]) || [];
    var m = docMsg && docMsg.row === i ? docMsg : null;
    return <tr key={'d' + i} style={{ background: '#0d0d0d' }}><td colSpan={10} style={Object.assign({}, cell, { borderLeft: '3px solid ' + GOLD })} aria-label="This line’s documents">
      {list.length === 0 && <div><span style={{ fontWeight: 800 }}>{IE_NO_DOC}</span> for this line. <span style={{ color: C.dim, fontSize: 13 }}>{l.no_doc || 'Nothing in the Hub is tied to it: no bill, invoice, bank statement or attached file.'}</span></div>}
      {list.map(function (d, di) {
        var busyHere = !!(m && m.busy === di);
        return <div key={di} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '3px 0' }}>
          <span style={{ background: '#3f3f46', color: '#fff', fontSize: 11, fontWeight: 700, padding: '1px 6px' }}>{DOC_KIND[d.kind] || 'Document'}</span>
          <span style={{ fontWeight: 600 }}>{d.label}</span>
          {d.name && <span style={{ color: C.dim, fontSize: 13 }}>{d.name}</span>}
          {d.date && <span style={{ color: C.dim, fontSize: 13 }}>{d.date}</span>}
          {d.open && <button type="button" disabled={busyHere} onClick={function () { openDoc(d, i, di); }} style={Object.assign({}, small, { borderColor: GOLD, color: GOLD })}>{busyHere ? 'Opening…' : (d.kind === 'invoice' ? 'View' : 'Open')}</button>}
          {d.why && <span style={{ color: C.dim, fontSize: 12 }}>{d.why}</span>}
        </div>;
      })}
      {m && m.text && <div role={m.bad ? 'alert' : 'status'} style={{ color: m.bad ? '#f87171' : C.text, fontSize: 13, marginTop: 4 }}>{m.text}{m.link && <> If nothing opened, <a href={m.link} target="_blank" rel="noopener noreferrer" style={{ color: GOLD }}>{m.linkWords || 'open it here'}</a>.</>}</div>}
      {m && m.invoice && <InvoiceView data={m.invoice} onClose={function () { setDocMsg(null); }} />}
    </td></tr>;
  }
  // a KTC rule fills KTC's lines at once: every report reads the books again
  function rulesChanged() { if (props.onChanged) { props.onChanged(); } load(true); }
  function ruleSaved(words, j) { setRuleRow(null); setWarn(''); setToast(words); if (company === 'ktc' && j && ((j.applied_now && j.applied_now.applied > 0) || j.possibly_applied)) { rulesChanged(); } }

  var th = Object.assign({}, head, { cursor: 'pointer' });
  return <div data-portal="income-expenses">
    <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
      <div>
        <h2 style={{ fontSize: 22, fontWeight: 800, margin: 0, letterSpacing: 0.2 }}>Income &amp; expenses</h2>
        <div style={{ color: C.dim, fontSize: 13, marginTop: 3 }}>Every income and expense category of {SHORT[company]} for {period ? period.from + ' to ' + period.to : 'the period'}{res && res.basis ? ' · ' + res.basis : ''}. Click a category for its lines and the documents the Hub holds for each{mayMove ? '; change a line’s category right there' : ''}.</div>
      </div>
      <span style={{ display: 'inline-flex', gap: 6 }}>
        {mayRules && <button type="button" style={Object.assign({}, ctl, rulesOpen ? on : {})} aria-pressed={rulesOpen} onClick={function () { setRulesOpen(!rulesOpen); }} title={IE_RULES_SENTENCE}>Rules</button>}
        <button type="button" style={ctl} onClick={excelCategories} disabled={!d}>Excel</button>
        <button type="button" style={ctl} onClick={refresh.manual} disabled={!period || refreshPaused || refresh.refreshing}>{refresh.refreshing ? 'Refreshing…' : 'Refresh'}</button>
      </span>
    </div>
    {mayInternal && <ViewSwitch view={view} onPick={function (v) { if (v !== view) { close(); } setView(v); }} busy={innerBusy} />}
    {internalOn && innerBusy && !inner && <div role="status" style={{ color: C.dim, padding: '10px 0' }}>Reading the Internal view…</div>}
    {internalOn && innerErr && !inner && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', marginBottom: 12, fontWeight: 600 }}>{innerErr} <button type="button" style={Object.assign({}, small, { marginLeft: 8 })} onClick={function () { setInnerErr(''); }}>Try again</button></div>}
    {internalOn && inner && <InternalSummary s={inner.internal.summary} />}
    {internalOn && inner && <div style={{ color: C.dim, fontSize: 13, marginBottom: 10 }}>{INTERNAL_OPENS} {INTERNAL_NO_MOVES}</div>}
    {internalOn && inner && (inner.internal.notes || []).length > 0 && <div data-testid="tp-internal-notes" style={{ marginBottom: 12 }}>{inner.internal.notes.map(function (t) { return <div key={t} style={{ color: '#fcd34d', fontSize: 13, marginTop: 3 }}>• {t}</div>; })}</div>}
    {rulesOpen && !open && <CategoryRulesPanel key={company} dark={true} companies={[company]} company={company} canChange={mayRuleEdit} title={'📋 Rules — ' + ({ ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' }[company] || '') + ' (the same page as in the Hub)'} />}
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
        {d.review && d.review.count > 0 && <Kpi label="Not categorised yet" value={count(d.review.count)} accent={C.gap} color="#f87171" sub={'Click to sort them · out ' + money(d.review.money_out_minor) + ' / in ' + money(d.review.money_in_minor)} onClick={internalOn ? undefined : function () { openCat({ review: true }); }} />}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, color: C.dim, fontSize: 12 }}>
        <span style={{ fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase' }}>Books</span>
        {(res.segments || []).concat(internalOn && inner && inner.internal.segment ? [inner.internal.segment] : []).map(function (s) { return <span key={s.source + s.from} style={{ border: '1px solid ' + C.line, padding: '3px 8px' }}>{tag(s.source)}{IE_BOOKS[s.source] || SOURCES[s.source]} · {s.from} → {s.to}</span>; })}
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
                  return <tr key={s.group + '|' + r.account} className={isOpen ? 'tp-open' : undefined} onClick={canOpen ? function () { openCat({ account: r.account, internal: internalOn }); } : undefined} style={{ cursor: canOpen ? 'pointer' : 'default' }} tabIndex={canOpen ? 0 : undefined} onKeyDown={canOpen ? function (e) { if (e.key === 'Enter') { openCat({ account: r.account, internal: internalOn }); } } : undefined}>
                    <td style={Object.assign({}, cell, { borderLeft: '3px solid ' + (isOpen ? GOLD : 'transparent') })}>
                      <span style={{ fontWeight: 600 }}>{r.account}</span>
                      {r.adjustment && <span style={{ color: C.dim, fontSize: 12 }}> · cash-basis line, no lines of its own</span>}
                      {r.uncategorized && <span style={{ background: C.check, color: '#000', fontSize: 11, fontWeight: 700, padding: '1px 6px', marginLeft: 6 }}>Uncategorised in Wave</span>}
                      {r.guessed && <span title="Sorted by its name — the accountant confirms it" style={{ background: '#3f3f46', color: '#fff', fontSize: 11, fontWeight: 700, padding: '1px 6px', marginLeft: 6 }}>Sorted by name</span>}
                      {r.moved_lines > 0 && <span style={{ color: GOLD, fontSize: 12 }}> · {r.moved_lines} moved here</span>}
                      {r.payroll && <span style={{ color: C.dim, fontSize: 12 }}> · payroll</span>}
                      {r.sources.indexOf(INTERNAL_SOURCE) >= 0 && <span style={{ background: GOLD, color: '#000', fontSize: 11, fontWeight: 800, padding: '1px 6px', marginLeft: 6 }}>{(d.remainder_accounts || []).indexOf(r.account) >= 0 ? 'sent − bills' : 'paid via RTM'}</span>}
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
          {mayRules && <button type="button" style={Object.assign({}, ctl, rulesOpen ? on : {})} aria-pressed={rulesOpen} onClick={function () { setRulesOpen(!rulesOpen); }} title={IE_RULES_SENTENCE}>Rules</button>}
          <button type="button" style={ctl} onClick={excelLines} disabled={!lines}>Excel</button>
          <button type="button" style={Object.assign({}, ctl, on)} onClick={close}>Close ✕</button>
        </span>
      </div>
      {toast && <div role="status" style={{ background: C.ok, color: '#000', padding: '7px 12px', marginBottom: 10, fontWeight: 700 }}>{toast}</div>}
      {warn && <div role="alert" style={{ background: C.check, color: '#000', padding: '7px 12px', marginBottom: 10, fontWeight: 700 }}>{warn}</div>}
      {open.internal && <div style={{ background: C.gold, color: '#000', fontWeight: 700, fontSize: 13, padding: '5px 10px', marginBottom: 8 }}>{INTERNAL_NO_MOVES}</div>}
      {!mayMove && !open.internal && <div style={{ color: C.dim, fontSize: 12, marginBottom: 8 }}>Changing a line’s category is switched on per person by the super admin (“Change categories”).</div>}
      {rulesOpen && open && <CategoryRulesPanel key={company} dark={true} companies={[company]} company={company} canChange={mayRuleEdit} title={'📋 Rules — ' + ({ ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' }[company] || '') + ' (the same page as in the Hub)'} />}
      {mayRuleEdit && <div style={{ color: C.dim, fontSize: 12, marginBottom: 8 }}>{IE_RULES_SENTENCE} “Make a rule” on a Hub bank line starts a rule from its words; “Rules” lists them all.</div>}
      {docsErr && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '7px 12px', marginBottom: 10, fontWeight: 600 }}>{docsErr} <button type="button" style={Object.assign({}, small, { marginLeft: 8 })} onClick={function () { setDocsErr(''); setDocsTry(docsTry + 1); }}>Try again</button></div>}
      {docNotes.map(function (t) { return <div key={t} style={{ color: C.dim, fontSize: 12, marginBottom: 4 }}>· {t}</div>; })}
      {linesBusy && <div style={{ color: C.dim }}>Reading the lines…</div>}
      {linesErr && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', marginBottom: 10, fontWeight: 600 }}>{linesErr}</div>}
      {lines && lines.data && <>
        <input type="search" value={lineFind} onChange={function (e) { setLineFind(e.target.value); setLimit(PAGE); }} placeholder="Find a line (description, vendor, bank or card, date)…" aria-label="Find a line" style={Object.assign({}, ctl, { cursor: 'text', minWidth: 300, marginBottom: 8 })} />
        {!lines.data.complete && <div style={{ color: C.check, fontSize: 12, marginBottom: 6 }}>The first {count(lines.data.rows.length)} of {count(lines.data.count)} lines are shown — choose a shorter period for the rest.</div>}
        <div style={{ overflowX: 'auto', border: '1px solid ' + C.line }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 960 }}>
            <thead><tr><th style={head}>Date</th><th style={head}>Description</th><th style={head}>Customer / vendor</th><th style={head}>Bank / card account</th><th style={head}>Ref</th><th style={head}>Book</th><th style={headNum}>Debit</th><th style={headNum}>Credit</th><th style={head}>Documents</th><th style={head}>{mayMove ? 'Category' : (mayRuleEdit ? 'Rule' : '')}</th></tr></thead>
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
                  <td data-bank-cell="1" style={cell}>{l.bank ? l.bank : l.other_side ? <span style={{ color: C.dim, fontSize: 12 }} title="This Wave line has no bank or card in its transaction; this is what Wave put on the other side.">no bank · other side: {l.other_side}</span> : ''}</td>
                  <td style={Object.assign({}, cell, { color: C.dim, fontSize: 12 })}>{l.ref}</td>
                  <td style={cell}>{tag(l.source)}</td>
                  <td style={num}>{l.debit_minor ? money(l.debit_minor) : ''}</td>
                  <td style={num}>{l.credit_minor ? money(l.credit_minor) : ''}</td>
                  <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{docCell(l, i)}</td>
                  <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>
                    {mayMove && l.move && !editing && <button type="button" style={Object.assign({}, ctl, { padding: '3px 10px', fontSize: 12, borderColor: GOLD, color: GOLD })} onClick={function () { startEdit(i, l); }}>Change</button>}
                    {mayMove && !l.move && !open.internal && <span title={l.no_move || ''} style={{ color: C.dim, fontSize: 12, cursor: 'help' }}>Fixed here ⓘ</span>}
                    {mayRuleEdit && l.rule && ruleRow !== i && <button type="button" style={Object.assign({}, small, { marginLeft: 6 })} onClick={function () { setRuleRow(i); setToast(''); }} title={IE_RULES_SENTENCE}>Make a rule</button>}
                  </td>
                </tr>].concat(editing ? [<tr key={'e' + i} style={{ background: '#14110a' }}><td colSpan={10} style={Object.assign({}, cell, { borderLeft: '3px solid ' + GOLD })}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span style={{ fontWeight: 700 }}>Move this line from <span style={{ color: GOLD }}>{l.account}</span> to</span>
                    {l.move.book === 'hub_bank' ? <CategorySelect cats={list.filter(function (t) { return t.label !== l.account; }).map(function (t) { return { key: t.key, label: t.label, kind: t.group }; })} value={edit.pick} placeholder="Pick the category…" big={true} maxWidth={320}
                      ariaLabel="New category" disabled={edit.saving} style={{ fontSize: 13, padding: '5px 6px', minWidth: 280 }} onPick={function (k) { setEdit(Object.assign({}, edit, { pick: k || '', msg: '' })); }} /> /* v55.83-AHI — the one picker for a Hub line */
                    : <select value={edit.pick} onChange={function (e) { setEdit(Object.assign({}, edit, { pick: e.target.value, msg: '' })); }} style={Object.assign({}, ctl, { minWidth: 280 })} aria-label="New category" disabled={edit.saving}>
                      <option value="">Pick the category…</option>
                      {Object.keys(groups).map(function (g) { return <optgroup key={g} label={g === 'back' ? 'Undo' : (IE_TARGET_GROUP_LABELS[g] || g)}>{groups[g].filter(function (t) { return t.label !== l.account; }).map(function (t) { return <option key={t.key} value={t.key}>{t.label}</option>; })}</optgroup>; })}
                    </select>}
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
                </td></tr>] : []).concat(docRow === i ? [docRowEl(l, i)] : [])
                  .concat(ruleRow === i && l.rule ? [<tr key={'r' + i}><td colSpan={10} style={Object.assign({}, cell, { borderLeft: '3px solid ' + GOLD })}>
                    <RuleForm company={company} form={ieRuleDraft(l.rule, company)} title="Make a rule from this line" onCancel={function () { setRuleRow(null); }} onSaved={ruleSaved} />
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
