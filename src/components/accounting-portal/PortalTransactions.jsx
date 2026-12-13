'use client';
// Accounting portal → Transactions: every bank line of the company in the period, with the category the team picked, the money in /
// out, the account and whether an invoice or bill payment is matched to it. Click a line for its facts, its matched invoices and bills
// and its history. A person with "Change categories" for this company can fix ONE line's category here: no rule is learned and no other
// line changes. Who may see what (the company, private accounts, payroll, the visibility window) is decided by the server route
// /api/accounting/accountant — this screen only shows what it answered. Props: company, from, to, scope, theme.
import { useEffect, useMemo, useRef, useState } from 'react';
import { portalCall, styles, Status, Notice, DataTable, DownloadButtons, runDownload, DetailPanel, Facts, textMatch, sumOf, docFor, money, PORTAL_SHORT } from '../AccountingPortalKit';
import { IE_SET_UNKNOWN } from '../../lib/portal-income-expenses'; // v55.83-AGX

var NOT_CAT = 'Not categorised';
var NONE_KEY = '__none__';
var SOURCE_WORDS = { manual: 'By hand', classification: 'Picked in the Hub', rule: 'A saved rule', wave: 'Brought in from Wave', wave_csv: 'Brought in from Wave (file)', cleared: 'Cleared' };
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
  var listReq = useRef(0); var catReq = useRef(0); var detReq = useRef(0);

  function loadLines() {
    listReq.current += 1; detReq.current += 1;
    var n = listReq.current;
    setLoading(true); setErr(''); setRes(null); setSelId(null); setDetail(null); setDetailErr(''); setDetailBusy(false);
    setSaved(''); setSaveErr(''); setSaving(false); setFileErr('');
    portalCall({ action: 'bank_lines', company: company, from: from, to: to }).then(function (j) {
      if (n !== listReq.current) { return; } // the company or the period changed meanwhile
      setLoading(false);
      if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'The bank lines could not be read.'); }
    });
  }
  useEffect(function () {
    setDFrom(''); setDTo(''); setAcct(''); setCat('');
    if (!on) { listReq.current += 1; detReq.current += 1; setRes(null); setLoading(false); return; }
    loadLines();
  }, [company, from, to, on]); // eslint-disable-line react-hooks/exhaustive-deps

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
      return Object.assign({}, l, { money_in: isIn ? l.amount : null, money_out: isIn ? null : l.amount, category_text: l.category || NOT_CAT,
        matched_text: l.matched ? 'Yes' : 'No', pending_text: l.pending ? 'Yes' : 'No' });
    });
  }, [res]);

  var accounts = useMemo(function () {
    var seen = {}; rows.forEach(function (r) { if (r.account) { seen[r.account] = true; } });
    return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, 'en'); });
  }, [rows]);
  var catOptions = useMemo(function () {
    var seen = {}; var none = false;
    rows.forEach(function (r) { if (r.category_key) { seen[r.category_key] = r.category || r.category_key; } else { none = true; } });
    var list = Object.keys(seen).map(function (k) { return [k, seen[k]]; }).sort(function (a, b) { return String(a[1]).localeCompare(String(b[1]), 'en'); });
    if (none) { list.unshift([NONE_KEY, NOT_CAT]); }
    return list;
  }, [rows]);
  var catLabel = useMemo(function () { var m = {}; (cats || []).forEach(function (c) { m[c.key] = c.label; }); return m; }, [cats]);

  var shown = useMemo(function () {
    return rows.filter(function (r) {
      if (acct && r.account !== acct) { return false; }
      if (cat && (r.category_key || NONE_KEY) !== cat) { return false; }
      if (uncat && r.category_key) { return false; }
      if (dir === 'in' && r.money_in === null) { return false; }
      if (dir === 'out' && r.money_out === null) { return false; }
      if (state === 'pending' && !r.pending) { return false; }
      if (state === 'posted' && r.pending) { return false; }
      if (state === 'matched' && !r.matched) { return false; }
      if (state === 'unmatched' && r.matched) { return false; }
      if (dFrom && String(r.date) < dFrom) { return false; }
      if (dTo && String(r.date) > dTo) { return false; }
      return textMatch(r, find, ['description', 'merchant', 'category_text', 'account']);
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
    if (cat) { f.push('category ' + (cat === NONE_KEY ? NOT_CAT : ((catOptions.filter(function (c) { return c[0] === cat; })[0] || [cat, cat])[1]))); }
    if (uncat) { f.push('not categorised only'); }
    if (dir !== 'all') { f.push(dir === 'in' ? 'money in only' : 'money out only'); }
    if (state !== 'all') { f.push({ pending: 'pending only', posted: 'posted only', matched: 'matched only', unmatched: 'not matched only' }[state]); }
    if (dFrom || dTo) { f.push('dates ' + (dFrom || periodFrom) + ' to ' + (dTo || periodTo)); }
    return f.length ? ['Filtered: ' + f.join('; ') + '.'] : [];
  }
  function clearFilters() { setFind(''); setAcct(''); setCat(''); setUncat(false); setDir('all'); setState('all'); setDFrom(''); setDTo(''); }

  var fileCols = [
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'description', label: 'Description' },
    { key: 'merchant', label: 'Merchant' },
    { key: 'account', label: 'Account' },
    { key: 'money_in', label: 'Money in', type: 'money' },
    { key: 'money_out', label: 'Money out', type: 'money' },
    { key: 'category_text', label: 'Category' },
    { key: 'matched_text', label: 'Matched' },
    { key: 'pending_text', label: 'Pending' },
  ];
  function download(kind) {
    setFileErr('');
    var notes = ['Net (money in less money out): ' + money(net) + '.'].concat(filterWords(), leftOutWords(res));
    runDownload(kind, docFor(company, 'Bank transactions', periodFrom, periodTo, [{ heading: 'Bank transactions', columns: fileCols, rows: shown, totals: { money_in: inSum, money_out: outSum }, notes: notes }]), setFileErr);
  }

  var columns = [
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
      return <span>{r.category ? r.category : <Status theme={T} value="not_reconciled" label={NOT_CAT} />}{r.transfer ? <span style={{ marginLeft: 6 }}><Status theme={T} value="credit" label="Transfer" /></span> : null}</span>;
    } },
    { key: 'matched', label: 'Matched', render: function (r) { return r.matched ? <Status theme={T} value="reconciled" label="Matched" /> : <span style={S.dim}>No</span>; } },
  ];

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
  function openLine(r) {
    if (selId === r.id) { closeLine(); return; }
    setSelId(r.id); setPick(r.category_key || ''); setSaving(false);
    loadDetail(r.id, false);
  }
  function closeLine() { detReq.current += 1; setSelId(null); setDetail(null); setDetailErr(''); setDetailBusy(false); setSaved(''); setSaveErr(''); }

  function save(row) {
    if (!pick || pick === (row.category_key || '')) { return; }
    var lr = listReq.current; var dr = detReq.current;
    setSaving(true); setSaveErr(''); setSaved('');
    portalCall({ action: 'set_category', company: company, id: row.id, category_key: pick, expected_category: row.category_key || null }).then(function (j) {
      if (j && (j.ok || j.uncertain) && props.onChanged) { props.onChanged(); }
      if (lr !== listReq.current) { return; } // the company or the period changed meanwhile
      setSaving(false);
      if (j && j.ok) {
        var by = j.unchanged ? row.category_by : (company === 'ktc' ? 'classification' : 'manual');
        var upd = function (l) { return Object.assign({}, l, { category_key: j.category_key, category: j.category, category_by: by }); };
        setRes(function (cur) { return cur ? Object.assign({}, cur, { lines: (cur.lines || []).map(function (l) { return l.id === row.id ? upd(l) : l; }) }) : cur; });
        setDetail(function (cur) { return cur && cur.line && cur.line.id === row.id ? Object.assign({}, cur, { line: upd(cur.line) }) : cur; });
        setSaved(j.unchanged ? 'This line already had ' + j.category + '. Nothing was changed.'
          : 'Saved: ' + row.date + ' ' + money(row.amount) + ' → ' + j.category + '. Only this line changed; no rule was learned.' + billNote(j.ktc_bill));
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
    if (row.pending) { why = 'This line is still pending at the bank. Its category can be changed once it is posted.'; }
    else if (row.transfer) { why = 'This line is paired as a transfer between own accounts. Only the super admin changes it.'; }
    else if (row.category_key && payrollKey[row.category_key] && scope.super_admin !== true) { why = 'Payroll lines are changed by the super admin only.'; }
    var head = <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 6 })}>Change the category</div>;
    if (why) { return <div style={{ marginBottom: 10 }}>{head}<div style={{ fontSize: 13 }}>{why}</div></div>; }
    if (catsErr) { return <div style={{ marginBottom: 10 }}>{head}<Notice theme={T} kind="gap">{catsErr}</Notice></div>; }
    if (!cats) { return <div style={{ marginBottom: 10 }}>{head}<div style={S.dim}>Loading the categories…</div></div>; }
    var inList = pickList.some(function (c) { return c.key === row.category_key; });
    var stale = detail && detail.line && detail.line.id === row.id && (detail.line.category_key || null) !== (row.category_key || null);
    return <div style={{ marginBottom: 10 }}>
      {head}
      {stale && <Notice theme={T} kind="check">This line’s category changed since the list was loaded (now: {detail.line.category || NOT_CAT}). Press Refresh before changing it.</Notice>}
      <div style={S.bar}>
        <select style={S.ctl} value={pick} disabled={saving} onChange={function (e) { setPick(e.target.value); setSaveErr(''); }} aria-label="New category for this line">
          {!row.category_key && <option value="">Pick a category…</option>}
          {row.category_key && !inList && <option value={row.category_key}>{row.category || row.category_key} (now)</option>}
          {pickList.map(function (c) { return <option key={c.key} value={c.key}>{c.label}{c.key === row.category_key ? ' (now)' : ''}</option>; })}
        </select>
        <button type="button" disabled={saving || !pick || pick === (row.category_key || '')} onClick={function () { save(row); }}
          style={Object.assign({}, S.btn, (saving || !pick || pick === (row.category_key || '')) ? { opacity: 0.5, cursor: 'default' } : S.btnGo)}>{saving ? 'Saving…' : 'Save category'}</button>
        <span style={S.dim}>Changes this one line only. No rule is learned.</span>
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
      ['Category', row.category || NOT_CAT],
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
      { heading: 'History', columns: histCols, rows: histRows(d) }];
    runDownload(kind, docFor(company, 'Bank line ' + row.date, periodFrom, periodTo, sections), setFileErr);
  }

  function detailView(row) {
    var d = detail && detail.line && detail.line.id === row.id ? detail : null;
    var title = row.date + ' · ' + money(row.amount) + (row.direction === 'in' ? ' in' : ' out') + ' · ' + (row.description || row.merchant || 'Bank line');
    var invs = (d && d.invoices) || []; var bills = (d && d.bills) || []; var hist = histRows(d);
    return <DetailPanel theme={T} title={title} onClose={closeLine}
      actions={d ? <DownloadButtons theme={T} onExcel={function () { downloadLine('excel', row); }} onPdf={function () { downloadLine('pdf', row); }} /> : null}>
      {saved && <Notice theme={T} kind="ok">{saved}</Notice>}
      {detailErr && <Notice theme={T} kind="gap">{detailErr}</Notice>}
      <Facts theme={T} rows={lineFacts(row, d && d.line).map(function (f) {
        return f[0] === 'Category' && !row.category ? [f[0], <Status theme={T} value="not_reconciled" label={NOT_CAT} />] : f;
      })} />
      {changeBox(row)}
      {detailBusy && !d && <div style={S.dim}>Loading…</div>}
      {d && <div>
        {!invs.length && !bills.length && <div style={{ fontSize: 13, marginBottom: 10 }}>No invoice or bill is matched to this line.</div>}
        {invs.length > 0 && <div style={{ marginBottom: 10 }}>
          <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 4 })}>Matched invoices</div>
          <DataTable theme={T} columns={invCols} rows={invs} maxHeight="30vh" totals={{ applied: sumOf(invs, 'applied') }} />
        </div>}
        {bills.length > 0 && <div style={{ marginBottom: 10 }}>
          <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 4 })}>Matched bills</div>
          <DataTable theme={T} columns={billCols} rows={bills} maxHeight="30vh" totals={{ paid: sumOf(bills, 'paid') }} />
        </div>}
        <div style={Object.assign({}, S.dim, { fontWeight: 700, marginBottom: 4 })}>History</div>
        <DataTable theme={T} columns={histCols} rows={hist} maxHeight="30vh" rowKey={function (r) { return r.key; }} empty="No history for this line." />
      </div>}
    </DetailPanel>;
  }

  var selRow = selId ? rows.filter(function (r) { return r.id === selId; })[0] || null : null;
  var left = leftOutWords(res);

  return <div style={S.wrap}>
    {props.onCategorize && <div style={S.bar}><button type="button" style={S.ctl} onClick={props.onCategorize}>Review Hub income & expense categories</button></div>}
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
      <input type="date" style={S.ctl} value={dFrom} min={periodFrom} max={dTo || periodTo} onChange={function (e) { setDFrom(e.target.value); }} aria-label="From date inside the period" />
      <span style={S.dim}>to</span>
      <input type="date" style={S.ctl} value={dTo} min={dFrom || periodFrom} max={periodTo} onChange={function (e) { setDTo(e.target.value); }} aria-label="To date inside the period" />
      {filtered && <button type="button" style={S.btn} onClick={clearFilters}>Clear filters</button>}
      <button type="button" style={S.btn} disabled={loading} onClick={loadLines}>Refresh</button>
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
      {canChange && <div style={Object.assign({}, S.dim, { margin: '4px 0 6px' })}>Click a line to see it in full and to change its category. A change touches that one line only.</div>}
      {!canChange && <div style={Object.assign({}, S.dim, { margin: '4px 0 6px' })}>Click a line to see it in full.</div>}
      {selRow && detailView(selRow)}
      <DataTable theme={T} columns={columns} rows={shown} rowKey={function (r) { return r.id; }} selectedKey={selId} onRowClick={openLine}
        totals={{ money_in: inSum, money_out: outSum }} empty={rows.length ? 'No line matches the search and filters.' : 'No bank lines in this period.'} />
    </div>}
  </div>;
}
