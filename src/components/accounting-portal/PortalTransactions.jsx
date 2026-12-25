'use client';
// Accounting portal → Transactions: every bank line of the company in the period, with the category the team picked, the money in /
// out, the account and whether an invoice or bill payment is matched to it. Click a line for its facts, its matched invoices and bills
// and its history. A person with "Change categories" for this company can fix ONE line's category here: no rule is learned and no other
// line changes. Who may see what (the company, private accounts, payroll, the visibility window) is decided by the server route
// /api/accounting/accountant — this screen only shows what it answered. Props: company, from, to, scope, theme.
// v55.83-AHI (one category, everywhere — Max 13 Dec 2026): the same picker as the Hub (CategoryPicker.jsx): tick lines → "Apply to N
// selected" (one history row per line, Undo for the whole change), the list reloads by itself when a category changes anywhere (30 s).
// KTC up to 31 Oct 2026: the month as KTC's book holds it — the tax record's (Wave record's) bank and card lines, each with its Hub line;
// every line says where it comes from ("KTC Wave record" / "Hub bank feed"). Changing such a line changes the Hub line and the tax record together.
// v55.83-AHM (Max 13 Dec 2026): a tax-record line that is one half of a Wave transfer (its other side Transfer Clearing / Transfers between
// KTC accounts, or another own bank / card account) says "Transfer", never "Not categorised". A date typed outside the loaded period
// switches the period at the top to Custom dates and reloads (props.onPeriod), so the dates work across years.
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePortalRefresh } from './portal-refresh';
import { portalCall, styles, Status, Notice, DataTable, DownloadButtons, runDownload, DetailPanel, Facts, textMatch, sumOf, docFor, money, PORTAL_SHORT } from '../AccountingPortalKit';
import { IE_SET_UNKNOWN } from '../../lib/portal-income-expenses'; // v55.83-AGX
import { CategorySelect, CategoryBulkBar, CategoryChangeBar, useCategoryPulse, portalCategoryApi } from '../CategoryPicker'; // v55.83-AHI — the one picker
import { CATEGORY_SYNC_LAST_DAY } from '../../lib/category-hub';
import CategoryDecisions, { portalDecisionsApi } from '../CategoryDecisions';
import TransferCheckPanel, { TransferSidePicker } from '../TransferCheckPanel'; // v55.83-AHL — transfers the Wave / QuickBooks way

var NOT_CAT = 'Not categorised';
var NONE_KEY = '__none__';
var TAX_TRANSFER_KEY = '__tax_transfer__'; // v55.83-AHM — a transfer in the tax record (no Hub category)
var TRANSFER_TEXT = 'Transfer';
var SOURCE_WORDS = { manual: 'By hand', classification: 'Picked in the Hub', rule: 'A saved rule', wave: 'Brought in from Wave', wave_csv: 'Brought in from Wave (file)', cleared: 'Cleared' };
var SOURCE_LABEL = { wave: 'KTC Wave record', feed: 'Hub bank feed' }; // v55.83-AHI — every line says where it comes from
var BILL_WORDS = { created: 'A KTC bill was made for this line', attached: 'The line was attached to its KTC bill', updated: 'Its KTC bill was updated', voided: 'Its KTC bill was voided', detached: 'Its KTC bill was set apart from this line' };

function pad2(n) { return (n < 10 ? '0' : '') + n; }
// 'YYYY-MM-DD HH:MM' in the browser's own time
function whenText(at) {
  if (!at) { return ''; }
  var d = new Date(at);
  if (isNaN(d.getTime())) { return String(at).replace('T', ' ').substring(0, 16); }
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function plural(n, one, many) { return Number(n).toLocaleString('en-US') + ' ' + (n === 1 ? one : many); }
function sourceWords(s) { return s ? (SOURCE_WORDS[s] || String(s).replace(/_/g, ' ')) : null; }
function billNote(kb) {
  if (!kb || !kb.action || kb.action === 'none') { return ''; }
  return ' ' + (BILL_WORDS[kb.action] || ('KTC bill: ' + String(kb.action).replace(/_/g, ' '))) + (kb.bill_number ? ' (bill ' + kb.bill_number + ')' : '') + '.';
}
function taxText(l) { return l.tax_follow || l.tax_account || (l.tax_accounts && l.tax_accounts.length ? l.tax_accounts.join(' + ') : '') || (l.tax_transfer ? 'Transfer — ' + (l.tax_transfer_account || 'own accounts') : ''); }
function transferWords(l) { return 'KTC’s tax record books this as a transfer between KTC’s own accounts (' + (l.tax_transfer_account || 'own accounts') + '): never income, never spending.'; }
// v55.83-AHM — a whole date the boxes may switch the period to (each typed digit changes a date box: 0002-…, 0020-… are not dates yet)
export function fullDate(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || '') && v.substring(0, 4) >= '2000' && v.substring(0, 4) <= '2100'; }
// The period a date typed outside the period at the top asks for. which: 'from' | 'to'; v: the date typed; other: the other box (may be
// empty); from / to: the period at the top. The other end stays (the other box, else the period's end); a From after the end runs to that
// year's 31 Dec, a To before the start begins on that year's 1 Jan. → { from, to }, or null when nothing changes.
export function widenedPeriod(which, v, other, from, to) {
  var f = which === 'from' ? v : (fullDate(other) ? other : from);
  var t = which === 'to' ? v : (fullDate(other) ? other : to);
  if (f > t) { if (which === 'from') { t = f.substring(0, 4) + '-12-31'; } else { f = t.substring(0, 4) + '-01-01'; } }
  return f === from && t === to ? null : { from: f, to: t };
}
function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

export default function PortalTransactions(props) {
  var company = props.company; var from = props.from; var to = props.to;
  var S = styles(props.theme); var T = S.T;
  var scope = props.scope || {};
  var flags = (scope.companies && scope.companies[company]) || {};
  var on = flags.bank === true;
  var mayEdit = flags.categories_edit === true;
  var mayReadCats = flags.categories === true || mayEdit;

  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  var [loading, setLoading] = useState(false);
  var [cats, setCats] = useState(null); // every category of the company (labels, payroll test); the picker keeps active, non-payroll ones
  var [catsErr, setCatsErr] = useState('');
  var [find, setFind] = useState('');
  var [acct, setAcct] = useState('');
  var [cat, setCat] = useState('');
  var [dir, setDir] = useState('all');
  var [uncat, setUncat] = useState(false);
  var [state, setState] = useState('all');
  var [dFrom, setDFrom] = useState('');
  var [dTo, setDTo] = useState('');
  var [selId, setSelId] = useState(null);
  var [detail, setDetail] = useState(null);
  var [detailErr, setDetailErr] = useState('');
  var [detailBusy, setDetailBusy] = useState(false);
  var [pick, setPick] = useState('');
  var [saving, setSaving] = useState(false);
  var [saveErr, setSaveErr] = useState('');
  var [saved, setSaved] = useState('');
  var [fileErr, setFileErr] = useState('');
  // v55.83-AHI — tick lines → Apply to selected; the last change (Undo); KTC up to 31 Oct 2026: the book (tax record) or the bank feed only
  var [checked, setChecked] = useState({});
  var [bulkBusy, setBulkBusy] = useState(false);
  var [lastChange, setLastChange] = useState(null);
  var [bookView, setBookView] = useState(true);
  var [decideOpen, setDecideOpen] = useState(false);
  // v55.83-AHL — the Transfers check and "which account?" for people who may change this company's rules (the Hub's own permission; an
  // outside accountant sees the transfers as lines only)
  var mayTransfers = !!(scope.rules && scope.rules[company] && scope.rules[company].edit === true);
  var [transfersOpen, setTransfersOpen] = useState(false); var [sidePick, setSidePick] = useState(null);
  var catApi = portalCategoryApi(portalCall, company);
  var bookAsk = company === 'ktc' && String(from || '') <= CATEGORY_SYNC_LAST_DAY;
  var listReq = useRef(0); var catReq = useRef(0); var detReq = useRef(0);
  // v55.83-AHM — a date outside the period switches the period at the top (the boxes keep what was typed)
  var canWiden = typeof props.onPeriod === 'function';
  var keepDates = useRef(null); var widenTimer = useRef(null); var widenAsk = useRef(null);
  var [widened, setWidened] = useState('');
  useEffect(function () { return function () { if (widenTimer.current) { clearTimeout(widenTimer.current); } }; }, []);

  function viewAsk() { return bookAsk && bookView ? 'book' : 'feed'; }
  var quietRead = useRef(0);
  // Keep the selected rows and the expected category stable until the edit ends.
  var editing = !!(selId || Object.keys(checked).length || sidePick || transfersOpen || decideOpen);
  var refresh = usePortalRefresh([company, from, to, viewAsk()].join('|'), !!(on && from && to),
    loading || saving || bulkBusy || editing, quietReload);
  useCategoryPulse(catApi.pulse, refresh.changed, on && !!res);
  function quietReload(accept) {
    if (loading || saving || bulkBusy || !on) return;
    var n = listReq.current, request = ++quietRead.current, catsRead = catReq.current;
    return Promise.all([
      portalCall({ action: 'bank_lines', company: company, from: from, to: to, view: viewAsk() }),
      accept && mayReadCats ? portalCall({ action: 'categories', company: company }) : null
    ]).then(function (answers) {
      if (n !== listReq.current || request !== quietRead.current || (accept && !accept())) return;
      var j = answers[0], c = answers[1];
      if (!j || !j.ok) { setErr((j && j.error) || 'Could not refresh the transactions.'); setRes(null); return; }
      setRes(j); setErr('');
      if (c && catsRead === catReq.current) {
        catReq.current++;
        setCats(c.ok ? c.categories || [] : null);
        setCatsErr(c.ok ? '' : c.error || 'Could not refresh categories.');
      }
      if (props.onChanged) props.onChanged();
    });
  }
  function loadLines() {
    listReq.current += 1; detReq.current += 1;
    var n = listReq.current;
    setLoading(true); setErr(''); setRes(null); setSelId(null); setDetail(null); setDetailErr(''); setDetailBusy(false);
    setSaved(''); setSaveErr(''); setSaving(false); setFileErr(''); setChecked({});
    portalCall({ action: 'bank_lines', company: company, from: from, to: to, view: viewAsk() }).then(function (j) {
      if (n !== listReq.current) { return; } // the company or the period changed meanwhile
      setLoading(false);
      if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'The bank lines could not be read.'); }
    });
  }
  useEffect(function () {
    widenAsk.current = null; if (widenTimer.current) { clearTimeout(widenTimer.current); widenTimer.current = null; } // a new period: no switch waits
    var kd = keepDates.current; keepDates.current = null;
    if (kd && kd.from === from && kd.to === to) { setDFrom(kd.dFrom || ''); setDTo(kd.dTo || ''); } else { setDFrom(''); setDTo(''); setWidened(''); }
    setAcct(''); setCat('');
    if (!on) { listReq.current += 1; detReq.current += 1; setRes(null); setLoading(false); return; }
    loadLines();
  }, [company, from, to, on, bookView]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(function () {
    catReq.current += 1;
    var n = catReq.current;
    setCats(null); setCatsErr('');
    if (!on || !mayReadCats) { return; }
    portalCall({ action: 'categories', company: company }).then(function (j) {
      if (n !== catReq.current) { return; }
      if (j && j.ok) { setCats(j.categories || []); } else { setCatsErr((j && j.error) || 'The category list could not be read.'); }
    });
  }, [company, on, mayReadCats]);

  var rows = useMemo(function () {
    return ((res && res.lines) || []).map(function (l) {
      var isIn = l.direction === 'in';
      return Object.assign({}, l, { money_in: isIn ? l.amount : null, money_out: isIn ? null : l.amount, category_text: l.category || (l.tax_transfer ? TRANSFER_TEXT : NOT_CAT),
        matched_text: l.matched ? 'Yes' : 'No', pending_text: l.pending ? 'Yes' : 'No',
        source_text: (SOURCE_LABEL[l.source] || '') + (l.not_in_wave ? ' (not in the tax record)' : ''), tax_text: taxText(l) });
    });
  }, [res]);

  var accounts = useMemo(function () {
    var seen = {}; rows.forEach(function (r) { if (r.account) { seen[r.account] = true; } });
    return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, 'en'); });
  }, [rows]);
  var catOptions = useMemo(function () {
    var seen = {}; var none = false; var taxTr = false;
    rows.forEach(function (r) { if (r.category_key) { seen[r.category_key] = r.category || r.category_key; } else if (r.tax_transfer) { taxTr = true; } else { none = true; } });
    var list = Object.keys(seen).map(function (k) { return [k, seen[k]]; }).sort(function (a, b) { return String(a[1]).localeCompare(String(b[1]), 'en'); });
    if (taxTr) { list.unshift([TAX_TRANSFER_KEY, TRANSFER_TEXT + ' (tax record)']); }
    if (none) { list.unshift([NONE_KEY, NOT_CAT]); }
    return list;
  }, [rows]);
  var catLabel = useMemo(function () { var m = {}; (cats || []).forEach(function (c) { m[c.key] = c.label; }); return m; }, [cats]);

  var shown = useMemo(function () {
    return rows.filter(function (r) {
      if (acct && r.account !== acct) { return false; }
      if (cat && (r.category_key || (r.tax_transfer ? TAX_TRANSFER_KEY : NONE_KEY)) !== cat) { return false; }
      if (uncat && (r.category_key || r.tax_transfer)) { return false; }
      if (dir === 'in' && r.money_in === null) { return false; }
      if (dir === 'out' && r.money_out === null) { return false; }
      if (state === 'pending' && !r.pending) { return false; }
      if (state === 'posted' && r.pending) { return false; }
      if (state === 'matched' && !r.matched) { return false; }
      if (state === 'unmatched' && r.matched) { return false; }
      if (dFrom && String(r.date) < dFrom) { return false; }
      if (dTo && String(r.date) > dTo) { return false; }
      return textMatch(r, find, ['description', 'merchant', 'category_text', 'account', 'tax_text']);
    });
  }, [rows, acct, cat, uncat, dir, state, dFrom, dTo, find]);

  if (!on) {
    return <div style={Object.assign({}, S.wrap, { color: T.dim, fontSize: 13 })}>{'Not switched on for this company. Bank transactions for ' + (PORTAL_SHORT[company] || company) + ' are not switched on for you; the super admin switches them on in Settings.'}</div>;
  }

  var inSum = sumOf(shown, 'money_in'); var outSum = sumOf(shown, 'money_out'); var net = r2(inSum - outSum);
  var canChange = mayEdit && !(res && res.can_change === false);
  var pickList = (cats || []).filter(function (c) { return c.active && !c.is_payroll; });
  var payrollKey = {}; (cats || []).forEach(function (c) { if (c.is_payroll) { payrollKey[c.key] = true; } });
  var periodFrom = (res && res.from) || from; var periodTo = (res && res.to) || to;
  function outside(v) { return fullDate(v) && (v < from || v > to); } // the period chosen at the top (the server may start it later: the visibility window)
  function widenNow() {
    if (widenTimer.current) { clearTimeout(widenTimer.current); widenTimer.current = null; }
    var w = widenAsk.current; widenAsk.current = null; if (!w || !canWiden) { return; }
    var np = widenedPeriod(w.which, w.v, w.other, from, to); if (!np) { return; }
    var f = np.from; var t = np.to;
    keepDates.current = { from: f, to: t, dFrom: w.which === 'from' ? w.v : w.other, dTo: w.which === 'to' ? w.v : w.other };
    setWidened(f + ' to ' + t);
    props.onPeriod({ from: f, to: t });
  }
  function typeDate(which, v) {
    if (which === 'from') { setDFrom(v); } else { setDTo(v); }
    if (widenTimer.current) { clearTimeout(widenTimer.current); widenTimer.current = null; }
    widenAsk.current = null;
    if (!canWiden || !outside(v)) { return; }
    widenAsk.current = { which: which, v: v, other: which === 'from' ? dTo : dFrom };
    widenTimer.current = setTimeout(widenNow, 900); // once the date is typed in full (each typed digit changes the box)
  }
  var filtered = !!(find.trim() || acct || cat || uncat || dir !== 'all' || state !== 'all' || dFrom || dTo);

  function leftOutWords(r) {
    var out = [];
    if (!r) { return out; }
    if (r.duplicates_left_out > 0) { out.push(plural(r.duplicates_left_out, 'line marked as a duplicate is', 'lines marked as duplicates are') + ' not shown.'); }
    if (r.private_left_out > 0) { out.push(plural(r.private_left_out, 'line on a private account is', 'lines on private accounts are') + ' not shown.'); }
    if (r.payroll_left_out > 0) { out.push(plural(r.payroll_left_out, 'payroll line is', 'payroll lines are') + ' not shown.'); }
    if (r.note) { out.push(r.note); }
    if (r.window_from) { out.push('You can see bank lines from ' + r.window_from + ' on.'); }
    return out;
  }
  function filterWords() {
    var f = [];
    if (find.trim()) { f.push('search "' + find.trim() + '"'); }
    if (acct) { f.push('account ' + acct); }
    if (cat) { f.push('category ' + (cat === NONE_KEY ? NOT_CAT : cat === TAX_TRANSFER_KEY ? TRANSFER_TEXT + ' (tax record)' : ((catOptions.filter(function (c) { return c[0] === cat; })[0] || [cat, cat])[1]))); }
    if (uncat) { f.push('not categorised only'); }
    if (dir !== 'all') { f.push(dir === 'in' ? 'money in only' : 'money out only'); }
    if (state !== 'all') { f.push({ pending: 'pending only', posted: 'posted only', matched: 'matched only', unmatched: 'not matched only' }[state]); }
    if (dFrom || dTo) { f.push('dates ' + (dFrom || periodFrom) + ' to ' + (dTo || periodTo)); }
    return f.length ? ['Filtered: ' + f.join('; ') + '.'] : [];
  }
  function clearFilters() { widenAsk.current = null; if (widenTimer.current) { clearTimeout(widenTimer.current); widenTimer.current = null; } setFind(''); setAcct(''); setCat(''); setUncat(false); setDir('all'); setState('all'); setDFrom(''); setDTo(''); }

  var fileCols = [
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'description', label: 'Description' },
    { key: 'merchant', label: 'Merchant' },
    { key: 'account', label: 'Account' },
    { key: 'money_in', label: 'Money in', type: 'money' },
    { key: 'money_out', label: 'Money out', type: 'money' },
    { key: 'category_text', label: 'Category' },
    { key: 'source_text', label: 'From' },
    { key: 'tax_text', label: 'Tax record account' },
    { key: 'matched_text', label: 'Matched' },
    { key: 'pending_text', label: 'Pending' },
  ];
  function download(kind) {
    setFileErr('');
    var notes = ['Net (money in less money out): ' + money(net) + '.'].concat(filterWords(), leftOutWords(res));
    runDownload(kind, docFor(company, 'Bank transactions', periodFrom, periodTo, [{ heading: 'Bank transactions', columns: fileCols, rows: shown, totals: { money_in: inSum, money_out: outSum }, notes: notes }]), setFileErr);
  }

  var columns = [
    { key: 'tick', label: '', sortValue: function () { return 0; }, render: function (r) {
      if (!canChange) { return null; }
      var why = tickWhy(r);
      return <span onClick={function (e) { e.stopPropagation(); }}><input type="checkbox" aria-label="Select this line" disabled={!!why} title={why || 'Select this line'} checked={!why && !!checked[r.id]}
        onChange={function (e) { var n = Object.assign({}, checked); if (e.target.checked) { n[r.id] = true; } else { delete n[r.id]; } setChecked(n); }} /></span>;
    } },
    { key: 'date', label: 'Date', type: 'date', render: function (r) {
      return <span>{r.date}{r.pending ? <span style={{ marginLeft: 6 }}><Status theme={T} value="pending" label="Pending" /></span> : null}</span>;
    } },
    { key: 'description', label: 'Description', render: function (r) {
      return <div>{r.description || r.merchant}{r.merchant && r.description && r.merchant !== r.description ? <div style={S.dim}>{r.merchant}</div> : null}</div>;
    } },
    { key: 'account', label: 'Account', style: { color: T.dim } },
    { key: 'money_in', label: 'Money in', type: 'money', sortValue: function (r) { return r.money_in === null ? -1 : r.money_in; } },
    { key: 'money_out', label: 'Money out', type: 'money', sortValue: function (r) { return r.money_out === null ? -1 : r.money_out; } },
    { key: 'category_text', label: 'Category', render: function (r) {
      if (!r.category && r.tax_transfer) { return <span title={transferWords(r)}><Status theme={T} value="credit" label={TRANSFER_TEXT} /></span>; } // v55.83-AHM
      return <span>{r.category ? r.category : <Status theme={T} value="not_reconciled" label={NOT_CAT} />}{r.transfer ? <span style={{ marginLeft: 6 }}><Status theme={T} value="credit" label="Transfer" /></span> : null}</span>;
    } },
    { key: 'matched', label: 'Matched', render: function (r) { return r.matched ? <Status theme={T} value="reconciled" label="Matched" /> : <span style={S.dim}>No</span>; } },
  ];
  if (company === 'ktc') {
    columns.splice(columns.length - 1, 0, { key: 'source_text', label: 'From', render: function (r) {
      return <span>{SOURCE_LABEL[r.source] || ''}{r.not_in_wave ? <div><Status theme={T} value="not_reconciled" label="Not in the tax record" /></div> : null}</span>;
    } });
    if (res && res.wave) { columns.splice(columns.length - 1, 0, { key: 'tax_text', label: 'Tax record account', style: { color: T.dim } }); }
  }

  // ── one line in full
  function loadDetail(id, keepSaved) {
    detReq.current += 1;
    var n = detReq.current;
    setDetailErr(''); setDetailBusy(true);
    if (!keepSaved) { setDetail(null); setSaved(''); setSaveErr(''); }
    portalCall({ action: 'line_detail', company: company, id: id }).then(function (j) {
      if (n !== detReq.current) { return; }
      setDetailBusy(false);
      if (j && j.ok) { setDetail(j); } else { setDetailErr((j && j.error) || 'This bank line could not be read.'); }
    });
  }
  function hubIdOf(r) { return r.source === 'wave' ? (r.hub_id || null) : r.id; }
  function openLine(r) {
    if (selId === r.id) { closeLine(); return; }
    setSelId(r.id); setPick(r.category_key || ''); setSaving(false);
    if (hubIdOf(r)) { loadDetail(hubIdOf(r), false); } else { detReq.current += 1; setDetail(null); setDetailErr(''); setDetailBusy(false); setSaved(''); setSaveErr(''); }
  }
  function closeLine() { detReq.current += 1; setSelId(null); setDetail(null); setDetailErr(''); setDetailBusy(false); setSaved(''); setSaveErr(''); }

  function save(row) {
    if (!pick || pick === (row.category_key || '')) { return; }
    quietRead.current++;
    var lr = listReq.current; var dr = detReq.current;
    setSaving(true); setSaveErr(''); setSaved('');
    var isWave = row.source === 'wave';
    var ask = isWave ? { action: 'set_wave_category', company: company, wave_ref: row.id, category_key: pick, expected_account: row.tax_kind === 'one' ? row.tax_account : undefined, expected_category: row.hub_category_key || null }
      : { action: 'set_category', company: company, id: row.id, category_key: pick, expected_category: row.category_key || null, screen: 'portal_transactions' };
    portalCall(ask).then(function (j) {
      if (j && (j.ok || j.uncertain) && props.onChanged) { props.onChanged(); }
      if (lr !== listReq.current) { return; } // the company or the period changed meanwhile
      setSaving(false);
      if (j && j.ok && j.change_id) { setLastChange({ change_id: j.change_id, message: row.date + ' ' + money(row.amount) + ' → ' + (catLabel[pick] || pick) + '.' }); } // v55.83-AHI — Undo
      if (j && j.ok && isWave) {
        setSaved('Saved: ' + row.date + ' ' + money(row.amount) + ' → ' + (catLabel[pick] || pick) + (j.moved ? ' · KTC’s tax record moved to ' + (j.account || 'its account') : '') + '.' + (j.wave_error ? ' ' + j.wave_error : '') + ' No rule was learned.');
        quietReload(); if (j.hub_id && dr === detReq.current) { loadDetail(j.hub_id, true); }
        return;
      }
      if (j && j.ok) {
        var by = j.unchanged ? row.category_by : (company === 'ktc' ? 'classification' : 'manual');
        var upd = function (l) { return Object.assign({}, l, { category_key: j.category_key, category: j.category, category_by: by }); };
        setRes(function (cur) { return cur ? Object.assign({}, cur, { lines: (cur.lines || []).map(function (l) { return l.id === row.id ? upd(l) : l; }) }) : cur; });
        setDetail(function (cur) { return cur && cur.line && cur.line.id === row.id ? Object.assign({}, cur, { line: upd(cur.line) }) : cur; });
        setSaved(j.unchanged ? 'This line already had ' + j.category + '. Nothing was changed.'
          : 'Saved: ' + row.date + ' ' + money(row.amount) + ' → ' + j.category + '. Only this line changed' + ((j.learned || []).some(function (x) { return x.state === 'created' || x.state === 'updated'; }) ? '; the pick taught a rule (see Rules).' : '; no rule was learned.') + billNote(j.ktc_bill) + (j.wave && j.wave.moved ? ' KTC’s tax record moved with it.' : ''));
        if (!j.unchanged && row.tax_account && !(j.wave && j.wave.moved)) {
          setSaved(function (msg) { return msg + ' KTC’s saved tax record still shows ' + row.tax_account + '. Check Income & expenses before relying on this change.'; });
        }
        if (row.tax_kind && j.wave && j.wave.moved) { quietReload(); }
        // v55.83-AHL — a transfer between own accounts asks which account the money went to or came from
        if (!j.unchanged && mayTransfers && (company === 'ktc' ? j.category_key === 'transfer' : (j.category_key === 'own_transfer' || j.category_key === 'card_payment'))) { setSidePick(row); }
        if (dr === detReq.current) { loadDetail(row.id, true); } // the same line is still open: read its fresh history
      } else if (j && j.uncertain) {
        // v55.83-AGX (Codex 12 Dec 15:32) — the answer was lost: it may have changed. Never "Nothing was changed"; read the line again
        setSaveErr('Not confirmed. ' + IE_SET_UNKNOWN);
        if (dr === detReq.current) { loadDetail(row.id, true); }
      } else { setSaveErr((j && j.error) || 'Not saved. Nothing was changed.'); }
    });
  }

  function changeBox(row) {
    if (!canChange) { return null; }
    var why = null;
    if (row.source === 'wave' && !(res && res.can_change_tax)) { why = 'Changing a line of KTC’s tax record needs “Tax reports” and “Change categories” for KTC.'; }
    else if (row.source === 'wave' && row.tax_kind === 'split') { why = 'The tax record splits this line over several accounts. Change it in Income & expenses.'; }
    else if (row.pending) { why = 'This line is still pending at the bank. Its category can be changed once it is posted.'; }
    else if (row.transfer) { why = 'This line is paired as a transfer between own accounts. Only the super admin changes it.'; }
    else if (row.category_key && payrollKey[row.category_key] && scope.super_admin !== true) { why = 'Payroll lines are changed by the super admin only.'; }
    var head = <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 6 })}>Change the category</div>;
    if (why) { return <div style={{ marginBottom: 10 }}>{head}<div style={{ fontSize: 13 }}>{why}</div></div>; }
    if (catsErr) { return <div style={{ marginBottom: 10 }}>{head}<Notice theme={T} kind="gap">{catsErr}</Notice></div>; }
    if (!cats) { return <div style={{ marginBottom: 10 }}>{head}<div style={S.dim}>Loading the categories…</div></div>; }
    var stale = detail && detail.line && detail.line.id === hubIdOf(row) && (detail.line.category_key || null) !== (row.category_key || null);
    return <div style={{ marginBottom: 10 }}>
      {head}
      {row.tax_transfer && !row.category_key && <div style={{ fontSize: 13, marginBottom: 6 }}>{transferWords(row)} It needs no category. A category picked here changes the Hub line only, not the tax record.</div>}
      {stale && <Notice theme={T} kind="check">This line’s category changed since the list was loaded (now: {detail.line.category || NOT_CAT}). Press Refresh before changing it.</Notice>}
      <div style={S.bar}>
        <CategorySelect cats={pickList} value={pick} currentLabel={(row.category || row.category_key || '') + ' (now)'} disabled={saving} placeholder="Pick a category…" big={true} maxWidth={280}
          ariaLabel="New category for this line" style={{ fontSize: 13, padding: '5px 6px' }} onPick={function (k) { setPick(k || ''); setSaveErr(''); }} />
        <button type="button" disabled={saving || !pick || pick === (row.category_key || '')} onClick={function () { save(row); }}
          style={Object.assign({}, S.btn, (saving || !pick || pick === (row.category_key || '')) ? { opacity: 0.5, cursor: 'default' } : S.btnGo)}>{saving ? 'Saving…' : 'Save category'}</button>
        <span style={S.dim}>{row.source === 'wave' ? 'Changes this line in the Hub and in KTC’s tax record together. No rule is learned.' : 'Changes this one line only. No rule is learned.'}</span>
      </div>
      {saveErr && <Notice theme={T} kind="gap">{saveErr}</Notice>}
    </div>;
  }

  function lineFacts(row, ln) {
    var src = ln || row;
    return [
      ['Date', src.date],
      ['Posted date', src.posted_date],
      [src.direction === 'in' ? 'Money in' : 'Money out', money(src.amount)],
      ['Account', src.account],
      ['Description', src.description],
      ['Merchant', src.merchant],
      ['Check number', ln ? ln.check_number : null],
      ['Notes', ln ? ln.notes : null],
      ['From', company === 'ktc' ? (SOURCE_LABEL[row.source] || null) : null],
      ['Tax record account', taxText(row) || null],
      ['Category', row.category || (row.tax_transfer ? TRANSFER_TEXT + ' (tax record)' : NOT_CAT)],
      ['Picked by', sourceWords(row.category_by)],
      ['At the bank', row.pending ? 'Pending' : 'Posted'],
      ['Transfer', row.transfer ? 'Paired as a transfer between own accounts' : null],
      ['Matched', row.matched ? 'Yes' : 'No'],
    ];
  }
  var invCols = [
    { key: 'number', label: 'Invoice' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'customer', label: 'Customer' },
    { key: 'total', label: 'Total', type: 'money', render: function (r) { return money(r.total) + (r.currency && r.currency !== 'USD' ? ' ' + r.currency : ''); } },
    { key: 'applied', label: 'Applied from this line', type: 'money' },
  ];
  var billCols = [
    { key: 'number', label: 'Bill' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'vendor', label: 'Vendor' },
    { key: 'total', label: 'Total', type: 'money' },
    { key: 'paid', label: 'Paid from this line', type: 'money' },
  ];
  // v55.83-AHR — the rest of where the money went: the credit held for the customer, the money parked as uncategorized
  var credCols = [
    { key: 'customer', label: 'Customer' },
    { key: 'note', label: 'Why' },
    { key: 'amount', label: 'Credit held', type: 'money' },
  ];
  var parkCols = [
    { key: 'date', label: 'Parked on', type: 'date' },
    { key: 'note', label: 'Note' },
    { key: 'amount', label: 'Parked', type: 'money' },
  ];
  function placedLine(p) {
    if (!p) { return null; }
    var bits = [];
    if (p.invoices > 0) { bits.push(money(p.invoices) + ' on invoices'); }
    if (p.bills > 0) { bits.push(money(p.bills) + ' on bills'); }
    if (p.credits > 0) { bits.push(money(p.credits) + ' credit held for the customer'); }
    if (p.parked > 0) { bits.push(money(p.parked) + ' parked as uncategorized'); }
    if (p.left > 0) { bits.push(money(p.left) + ' not placed'); }
    if (!bits.length) { return null; }
    return 'Where the money went: ' + money(p.amount) + ' = ' + bits.join(' + ') + (p.over > 0 ? ' — over by ' + money(p.over) + ': more payments and credits than the money; fix it in KTC transactions' : '') + '.';
  }
  function catName(k) { return k ? (catLabel[k] || String(k).replace(/_/g, ' ')) : ''; }
  var histCols = [
    { key: 'when_text', label: 'When', type: 'date', sortValue: function (r) { return String(r.at || ''); } },
    { key: 'who', label: 'Who' },
    { key: 'what', label: 'What' },
    { key: 'change_text', label: 'Category before → after' },
  ];
  function histRows(d) {
    return ((d && d.history) || []).map(function (h, i) {
      return Object.assign({}, h, { key: i, when_text: whenText(h.at), change_text: (h.before || h.category) ? (catName(h.before) || NOT_CAT) + ' → ' + (catName(h.category) || NOT_CAT) : '' });
    });
  }
  function downloadLine(kind, row) {
    setFileErr('');
    var d = detail || {};
    var facts = lineFacts(row, d.line).filter(function (f) { return f[1] !== null && f[1] !== undefined && f[1] !== ''; }).map(function (f) { return { field: f[0], value: f[1] }; });
    var sections = [{ heading: 'Bank line', columns: [{ key: 'field', label: 'Field' }, { key: 'value', label: 'Value' }], rows: facts },
      { heading: 'Matched invoices', columns: invCols.map(function (c) { return { key: c.key, label: c.label, type: c.type }; }), rows: d.invoices || [] },
      { heading: 'Matched bills', columns: billCols, rows: d.bills || [] },
      { heading: 'Credit held from this line (the extra the customer paid)', columns: credCols, rows: d.credits || [] },
      { heading: 'Parked as uncategorized', columns: parkCols, rows: d.parked || [] },
      { heading: 'History', columns: histCols, rows: histRows(d) }];
    runDownload(kind, docFor(company, 'Bank line ' + row.date, periodFrom, periodTo, sections), setFileErr);
  }

  function detailView(row) {
    var d = detail && detail.line && detail.line.id === hubIdOf(row) ? detail : null;
    var title = row.date + ' · ' + money(row.amount) + (row.direction === 'in' ? ' in' : ' out') + ' · ' + (row.description || row.merchant || 'Bank line');
    var invs = (d && d.invoices) || []; var bills = (d && d.bills) || []; var hist = histRows(d);
    var creds = (d && d.credits) || []; var parks = (d && d.parked) || []; var pl = d ? placedLine(d.placed) : null;
    return <DetailPanel theme={T} title={title} onClose={closeLine}
      actions={d ? <DownloadButtons theme={T} onExcel={function () { downloadLine('excel', row); }} onPdf={function () { downloadLine('pdf', row); }} /> : null}>
      {saved && <Notice theme={T} kind="ok">{saved}</Notice>}
      {detailErr && <Notice theme={T} kind="gap">{detailErr}</Notice>}
      <Facts theme={T} rows={lineFacts(row, d && d.line).map(function (f) {
        return f[0] === 'Category' && !row.category && !row.tax_transfer ? [f[0], <Status theme={T} value="not_reconciled" label={NOT_CAT} />] : f;
      })} />
      {changeBox(row)}
      {row.source === 'wave' && !row.hub_id && <div style={{ fontSize: 13, marginBottom: 10 }}>This tax-record line has no Hub bank line (none with the same account, amount and a date within 3 days).</div>}
      {detailBusy && !d && <div style={S.dim}>Loading…</div>}
      {d && <div>
        {pl && <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>{pl}</div>}
        {!invs.length && !bills.length && !creds.length && !parks.length && <div style={{ fontSize: 13, marginBottom: 10 }}>No invoice or bill is matched to this line.</div>}
        {invs.length > 0 && <div style={{ marginBottom: 10 }}>
          <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 4 })}>Matched invoices</div>
          <DataTable theme={T} columns={invCols} rows={invs} maxHeight="30vh" totals={{ applied: sumOf(invs, 'applied') }} />
        </div>}
        {bills.length > 0 && <div style={{ marginBottom: 10 }}>
          <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 4 })}>Matched bills</div>
          <DataTable theme={T} columns={billCols} rows={bills} maxHeight="30vh" totals={{ paid: sumOf(bills, 'paid') }} />
        </div>}
        {creds.length > 0 && <div style={{ marginBottom: 10 }}>
          <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 4 })}>Credit held from this line (the extra the customer paid — use it on an open invoice from Customers & balances)</div>
          <DataTable theme={T} columns={credCols} rows={creds} maxHeight="20vh" totals={{ amount: sumOf(creds, 'amount') }} />
        </div>}
        {parks.length > 0 && <div style={{ marginBottom: 10 }}>
          <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 4 })}>Parked as uncategorized (still needs a home — it shows under KTC transactions → Uncategorized)</div>
          <DataTable theme={T} columns={parkCols} rows={parks} maxHeight="20vh" totals={{ amount: sumOf(parks, 'amount') }} />
        </div>}
        <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 4 })}>History</div>
        <DataTable theme={T} columns={histCols} rows={hist} maxHeight="30vh" rowKey={function (r) { return r.key; }} empty="No history for this line." />
      </div>}
    </DetailPanel>;
  }

  // v55.83-AHI — Apply to selected: each ticked line with the category the screen showed for it (a tax-record line: its Hub line)
  function tickWhy(r) {
    if (r.pending) { return 'Pending at the bank'; }
    if (r.transfer) { return 'Paired as a transfer'; }
    if (r.source === 'wave' && !r.hub_id) { return 'No Hub bank line — change it on its own'; }
    if (r.category_key && payrollKey[r.category_key] && scope.super_admin !== true) { return 'Payroll — the super admin changes it'; }
    return null;
  }
  var rowById = {}; rows.forEach(function (r) { rowById[r.id] = r; });
  var selIds = Object.keys(checked).filter(function (k) { return checked[k] && rowById[k] && !tickWhy(rowById[k]); });
  function applyBulk(key) {
    var ids = []; var expected = {};
    selIds.forEach(function (k) { var r = rowById[k]; var hid = hubIdOf(r); if (hid && ids.indexOf(hid) < 0) { ids.push(hid); expected[hid] = (r.source === 'wave' ? r.hub_category_key : r.category_key) || null; } });
    if (!ids.length) { return; }
    var lr = listReq.current;
    quietRead.current++; setBulkBusy(true); setFileErr('');
    portalCall({ action: 'set_category', company: company, ids: ids, expected: expected, category_key: key, screen: 'portal_transactions' }).then(function (j) {
      setBulkBusy(false);
      if (j && j.ok && props.onChanged) { props.onChanged(); }
      if (lr !== listReq.current) { return; }
      if (j && j.ok) { setChecked({}); setLastChange({ change_id: j.updated ? j.change_id : null, message: j.message || 'Saved.' }); quietReload(); }
      else { setLastChange({ change_id: null, message: (j && j.error) || 'Not saved. Nothing was changed.' }); }
    });
  }
  function undoChange(changeId) {
    return catApi.undo(changeId).then(function (j) {
      setLastChange({ change_id: null, message: (j && (j.message || j.error)) || 'Not undone.' });
      if (j && j.ok) { if (props.onChanged) { props.onChanged(); } quietReload(); }
    });
  }
  var selRow = selId ? rows.filter(function (r) { return r.id === selId; })[0] || null : null;
  var left = leftOutWords(res);

  return <div style={S.wrap}>
    {(props.onCategorize || (company === 'ktc' && mayReadCats)) && <div style={S.bar}>
      {props.onCategorize && <button type="button" style={S.ctl} onClick={props.onCategorize}>Review Hub income & expense categories</button>}
      {company === 'ktc' && mayReadCats && <button type="button" style={S.ctl} onClick={function () { setDecideOpen(!decideOpen); }}>{decideOpen ? 'Close category comparison' : 'Compare Hub and Wave categories'}</button>}
    </div>}
    {mayTransfers && <div style={S.bar}><button type="button" style={S.ctl} onClick={function () { setTransfersOpen(!transfersOpen); }}>{transfersOpen ? 'Close: Transfers check' : '↔ Transfers check — every transfer, both sides'}</button></div>}
    {mayTransfers && transfersOpen && <TransferCheckPanel key={'tc-' + company} dark={true} companies={[company]} company={company} onClose={function () { setTransfersOpen(false); }} />}
    {sidePick && <TransferSidePicker company={company} dark={true} line={{ id: sidePick.id, date: sidePick.date, amount: sidePick.amount, direction: sidePick.direction, account: sidePick.account || null, text: sidePick.description || sidePick.merchant || '' }}
      onClose={function () { setSidePick(null); }} onDone={function (r) { setSidePick(null); setSaved(r.message || 'Saved.'); quietReload(); }} />}
    {company === 'ktc' && mayReadCats && decideOpen && <CategoryDecisions dark={true} onChanged={refresh.changed} api={portalDecisionsApi(portalCall)} canChange={mayEdit && flags.reports === true} onClose={function () { setDecideOpen(false); }} />}
    <div style={S.bar}>
      <input style={Object.assign({}, S.ctl, { minWidth: 220 })} value={find} onChange={function (e) { setFind(e.target.value); }} placeholder="Search description, merchant, category, account" aria-label="Search the bank lines" />
      <select style={S.ctl} value={acct} onChange={function (e) { setAcct(e.target.value); }} aria-label="Account">
        <option value="">All accounts</option>
        {accounts.map(function (a) { return <option key={a} value={a}>{a}</option>; })}
      </select>
      <select style={S.ctl} value={cat} onChange={function (e) { setCat(e.target.value); }} aria-label="Category">
        <option value="">All categories</option>
        {catOptions.map(function (c) { return <option key={c[0]} value={c[0]}>{c[1]}</option>; })}
      </select>
      <select style={S.ctl} value={dir} onChange={function (e) { setDir(e.target.value); }} aria-label="Money in or out">
        <option value="all">Money in and out</option>
        <option value="in">Money in only</option>
        <option value="out">Money out only</option>
      </select>
      <select style={S.ctl} value={state} onChange={function (e) { setState(e.target.value); }} aria-label="Pending or matched">
        <option value="all">Pending and posted</option>
        <option value="pending">Pending only</option>
        <option value="posted">Posted only</option>
        <option value="matched">Matched only</option>
        <option value="unmatched">Not matched only</option>
      </select>
      <label style={Object.assign({}, S.dim, { display: 'inline-flex', gap: 4, alignItems: 'center', fontSize: 13 })}>
        <input type="checkbox" checked={uncat} onChange={function (e) { setUncat(e.target.checked); }} /> Not categorised only
      </label>
    </div>
    <div style={S.bar}>
      <span style={S.dim}>Dates</span>
      <input type="date" style={S.ctl} value={dFrom} min={canWiden ? undefined : periodFrom} max={canWiden ? undefined : (dTo || periodTo)} onChange={function (e) { typeDate('from', e.target.value); }}
        onBlur={widenNow} onKeyDown={function (e) { if (e.key === 'Enter') { widenNow(); } }} aria-label={canWiden ? 'From date' : 'From date inside the period'} />
      <span style={S.dim}>to</span>
      <input type="date" style={S.ctl} value={dTo} min={canWiden ? undefined : (dFrom || periodFrom)} max={canWiden ? undefined : periodTo} onChange={function (e) { typeDate('to', e.target.value); }}
        onBlur={widenNow} onKeyDown={function (e) { if (e.key === 'Enter') { widenNow(); } }} aria-label={canWiden ? 'To date' : 'To date inside the period'} />
      {canWiden && (outside(dFrom) || outside(dTo)) && <span style={S.dim}>Outside the period: the period at the top changes to Custom dates…</span>}
      {canWiden && widened && !(outside(dFrom) || outside(dTo)) && <span style={S.dim}>{'Period at the top: Custom dates ' + widened + '.'}</span>}
      {bookAsk && <select style={S.ctl} value={bookView ? 'book' : 'feed'} onChange={function (e) { setBookView(e.target.value === 'book'); }} aria-label="Which lines">
        <option value="book">KTC’s book · all selected dates</option>
        <option value="feed">Hub bank feed only</option>
      </select>}
      {filtered && <button type="button" style={S.btn} onClick={clearFilters}>Clear filters</button>}
      <button type="button" style={S.btn} disabled={loading || saving || bulkBusy || refresh.refreshing || editing || !from || !to} onClick={refresh.manual}>{refresh.refreshing ? 'Refreshing…' : 'Refresh'}</button>
      {editing && <span style={S.dim}>Updates resume when you close the detail or finish your selection.</span>}
      <DownloadButtons theme={T} disabled={!res || loading} onExcel={function () { download('excel'); }} onPdf={function () { download('pdf'); }} />
    </div>
    {fileErr && <Notice theme={T} kind="gap">{fileErr}</Notice>}
    {err && <Notice theme={T} kind="gap">{err}</Notice>}
    {loading && <div style={S.dim}>Loading…</div>}
    {res && <div>
      <div style={{ fontSize: 13, marginBottom: 6 }}>
        <strong>{plural(shown.length, 'line', 'lines')}</strong>{shown.length !== rows.length ? ' of ' + rows.length.toLocaleString('en-US') : ''} shown · {periodFrom} to {periodTo}
        {' · '}Money in <strong>{money(inSum)}</strong> · Money out <strong>{money(outSum)}</strong> · Net <strong style={{ color: net < 0 ? '#fca5a5' : T.text }}>{money(net)}</strong>
      </div>
      {left.map(function (w, i) { return <div key={i} style={Object.assign({}, S.dim, { marginBottom: 2 })}>{w}</div>; })}
      {res.wave && <div style={Object.assign({}, S.dim, { marginBottom: 2 })}>{'The list includes all selected dates you can access. Earlier entries come from the Wave ledger and later entries from the Hub. ' + plural(res.wave.wave_lines, 'Wave line', 'Wave lines') + ', ' + plural(res.wave.tied, 'matched to a Hub bank line', 'matched to Hub bank lines') + '. “Not in the tax record” means the Hub line has no matching Wave entry.'}</div>}
      <CategoryChangeBar change={lastChange} onUndo={canChange ? undoChange : null} onClose={function () { setLastChange(null); }} />
      {canChange && selIds.length > 0 && <CategoryBulkBar count={selIds.length} cats={pickList} busy={bulkBusy} onApply={applyBulk} onClear={function () { setChecked({}); }}
        note={res.wave && !res.wave.sync_on && selIds.some(function (k) { var r = rowById[k]; return r && (r.source === 'wave' || r.tax_kind); }) ? 'Bulk edits change the Hub category. The saved tax record stays unchanged while its link is off. Check Income & expenses after editing.' : null} />}
      {canChange && <div style={Object.assign({}, S.dim, { margin: '4px 0 6px' })}>Click a line to see it in full and to change its category. Or tick lines and apply one category to all of them. No rule is learned here.</div>}
      {!canChange && <div style={Object.assign({}, S.dim, { margin: '4px 0 6px' })}>Click a line to see it in full.</div>}
      {selRow && detailView(selRow)}
      <DataTable theme={T} columns={columns} rows={shown} rowKey={function (r) { return r.id; }} selectedKey={selId} onRowClick={openLine}
        totals={{ money_in: inSum, money_out: outSum }} empty={rows.length ? 'No line matches the search and filters.' : 'No bank lines in this period.'} />
    </div>}
  </div>;
}
