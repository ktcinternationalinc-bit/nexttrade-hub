'use client';
// Accounting portal — Sales (read-only). The customer invoices of ONE company for the period picked in the portal's top bar:
//   Invoices (click one: its lines, payments, customer credits and settlement, with its own Excel / PDF), Customers (balances),
//   Statement (one customer, opening to closing balance), Open balances (aging as of the period's end), Not paid and Credits.
// Not paid (13 Dec 2026, Max: "it should actually show the 'not paid balance' of each of those that are assumed written off"): a closed
// invoice was MARKED PAID, never written off — the Invoices list and the Not paid tab show what was never received and why.
// Who may see it: the server decides (/api/accounting/accountant, area "sales" for this company). scope.companies[company].sales is
// only used to show the "not switched on" line instead of calling. Every figure is the server's answer; nothing is written from here.
// SWC-safe: var + string concatenation, no arrow functions, no template strings.
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePortalListRefresh } from './portal-refresh';
import { portalCall, styles, Status, statusWords, Notice, Tabs, DataTable, DownloadButtons, runDownload, DetailPanel, Facts, textMatch, sumOf, docFor, money, PORTAL_SHORT } from '../AccountingPortalKit';

var KIND_WORDS = { closed: 'Marked paid', settled: 'Settled in the Hub' };
var BUCKETS = [['current', 'Current'], ['1_30', '1–30 days'], ['31_60', '31–60 days'], ['61_90', '61–90 days'], ['over_90', 'Over 90 days']];
var BUCKET_WORDS = {}; BUCKETS.forEach(function (b) { BUCKET_WORDS[b[0]] = b[1]; });
var NOT_COUNTED = { draft: 1, void: 1, archived: 1 };
var KTC_TABS = [['invoices', 'Invoices'], ['customers', 'Customers'], ['statement', 'Statement'], ['open', 'Open balances'], ['writeoffs', 'Not paid'], ['credits', 'Credits']];
var NT_TABS = [['invoices', 'Invoices'], ['customers', 'Customers'], ['statement', 'Statement']];

// ── small local helpers
function shownStatus(r) { return r.status === 'open' && r.overdue ? 'overdue' : r.status; }
function yesNo(v) { return v ? 'Yes' : 'No'; }
function filled(v) { return v !== null && v !== undefined && v !== ''; }
function currenciesOf(rows) { var out = []; (rows || []).forEach(function (r) { var c = r.currency || 'USD'; if (out.indexOf(c) < 0) { out.push(c); } }); return out.sort(); }
function inCurrency(rows, cur) { return cur ? (rows || []).filter(function (r) { return (r.currency || 'USD') === cur; }) : (rows || []); }
function totalsOf(rows, keys) { var t = {}; keys.forEach(function (k) { t[k] = sumOf(rows, k); }); return t; }
function bucketLook(b, T) { return b === 'current' ? { background: T.line, color: T.text } : b === '1_30' ? { background: T.check, color: '#000' } : { background: T.gap, color: '#fff' }; }
function sectionOf(heading, columns, rows, totals, notes) { return { heading: heading, columns: columns, rows: rows || [], totals: (rows || []).length && totals ? totals : undefined, notes: notes || [] }; }
// one download of a sub-tab: p = the sub-tab's props (company, from, to, onError)
function save(kind, p, title, sections, notes) { p.onError(''); runDownload(kind, docFor(p.company, title, p.from, p.to, sections, notes), p.onError); }
function keyName(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }

function Chips(props) {
  var S = styles(props.theme);
  return <span role="group" aria-label={props.label || 'Filter'} style={{ display: 'inline-flex', flexWrap: 'wrap' }}>
    {(props.options || []).map(function (o) {
      var on = props.value === o[0];
      return <button key={o[0]} type="button" aria-pressed={on} onClick={function () { props.onChange(o[0]); }}
        style={Object.assign({}, S.btn, on ? S.btnOn : {}, { marginRight: -1 })}>{o[1] + (o[2] === undefined ? '' : ' (' + o[2] + ')')}</button>;
    })}
  </span>;
}
function SearchBox(props) {
  var S = styles(props.theme);
  return <input type="search" value={props.value} placeholder={props.placeholder} aria-label={props.placeholder}
    onChange={function (e) { props.onChange(e.target.value); }} style={Object.assign({}, S.ctl, { minWidth: 240 })} />;
}
function CurrencyPick(props) {
  var S = styles(props.theme);
  if (!props.list || props.list.length < 2) { return null; }
  return <select value={props.value} onChange={function (e) { props.onChange(e.target.value); }} aria-label="Currency" style={S.ctl}>
    {props.all !== false && <option value="">All currencies</option>}
    {props.list.map(function (c) { return <option key={c} value={c}>{c}</option>; })}
  </select>;
}
function NoteLines(props) {
  var S = styles(props.theme);
  var list = (props.notes || []).filter(Boolean);
  if (!list.length) { return null; }
  return <div style={{ margin: '0 0 10px' }}>{list.map(function (n, i) { return <div key={i} style={Object.assign({}, S.dim, { margin: '2px 0' })}>{n}</div>; })}</div>;
}
function SubHead(props) { var S = styles(props.theme); return <div style={{ fontSize: 13, fontWeight: 800, margin: '12px 0 6px', color: S.T.text }}>{props.children}</div>; }
function Spacer() { return <span style={{ flex: 1 }} />; }
function TotalsHint(props) {
  var S = styles(props.theme);
  if (props.mixed) { return <div style={Object.assign({}, S.dim, { marginTop: 6 })}>Totals are shown for one currency at a time — pick a currency.</div>; }
  if (props.leftOut) { return <div style={Object.assign({}, S.dim, { marginTop: 6 })}>{props.leftOut}</div>; }
  return null;
}

// ── one invoice, inline (never a pop-up): header facts, lines, payments, credits applied, settlement
function InvoiceDetail(props) {
  var S = styles(props.theme); var T = S.T;
  var [ans, setAns] = useState(null);
  var [err, setErr] = useState('');
  var [dlErr, setDlErr] = useState('');
  var req = useRef(0);
  useEffect(function () {
    req.current += 1; var my = req.current;
    setAns(null); setErr(''); setDlErr('');
    portalCall({ action: 'sales_invoice', company: props.company, id: props.id }).then(function (j) {
      if (my !== req.current) { return; }
      if (j && j.ok) { setAns(j); } else { setErr((j && j.error) || 'The invoice could not be read. Try again.'); }
    });
    return function () { req.current += 1; };
  }, [props.company, props.id]);

  var title = 'Invoice ' + (props.number || '');
  if (err) { return <DetailPanel theme={props.theme} title={title} onClose={props.onClose}><Notice theme={props.theme} kind="gap">{err}</Notice></DetailPanel>; }
  if (!ans) { return <DetailPanel theme={props.theme} title={title} onClose={props.onClose}><div style={S.dim}>Loading…</div></DetailPanel>; }

  var nt = ans.company === 'nextrade';
  var inv = ans.invoice || {};
  title = 'Invoice ' + (inv.number || props.number || '');
  var st = nt ? String(inv.status || '').toLowerCase() : shownStatus(inv);
  var facts;
  if (nt) {
    facts = [['Customer', inv.customer], ['Invoice date', inv.date], ['Currency', inv.currency], ['Subtotal', money(inv.subtotal)], ['Tax', money(inv.tax)],
      ['Total', money(inv.total)], ['In the books', yesNo(inv.in_books)], ['Source file', inv.source_file]];
  } else {
    var cu = ans.customer;
    var closedPart = Number(inv.closed_amount) || 0;
    facts = [['Customer', (cu && cu.name) || inv.customer], ['Contact', cu ? [cu.contact, cu.email, cu.phone].filter(Boolean).join(' · ') : ''],
      ['Invoice date', inv.date], ['Due date', inv.due], ['Terms', inv.terms], ['PO / SO number', inv.po], ['Release', inv.release], ['Source', inv.source],
      ['Currency', inv.currency], ['Total', money(inv.total)], ['Paid in Wave', money(inv.wave_paid)], ['Paid in the Hub', money(inv.hub_paid)],
      ['Not paid', closedPart > 0.005 ? money(closedPart) : ''], ['Why', closedPart > 0.005 ? (inv.why || inv.closed_reason || '') : ''], ['Marked paid on', closedPart > 0.005 ? inv.closed_on : ''],
      ['Balance', money(inv.balance)], ['Notes', inv.notes]];
  }
  facts = facts.filter(function (f) { return filled(f[1]); });
  var settled = ans.settled || null;
  var settledFacts = settled ? [['Settled on', settled.on], ['Agreed amount', filled(settled.amount) ? money(settled.amount) : ''], ['Settle note', settled.note], ['Settled by', settled.by]].filter(function (f) { return filled(f[1]); }) : [];

  var items = ans.items || [];
  var itemCols = [{ key: 'description', label: 'Description' }];
  if (!nt) { itemCols.push({ key: 'sku', label: 'SKU' }); }
  itemCols = itemCols.concat([{ key: 'quantity', label: 'Quantity', type: 'number' }, { key: 'unit_price', label: 'Unit price', type: 'money' }, { key: 'amount', label: 'Amount', type: 'money' }]);
  var itemTot = { amount: sumOf(items, 'amount') };

  function strike(r, node) { return r.voided ? <span style={{ textDecoration: 'line-through', color: T.dim }}>{node}</span> : node; }
  var pays = (ans.payments || []).map(function (p) {
    var bl = p.bank_line;
    return Object.assign({}, p, { bank_date: bl ? bl.date : '', account: bl ? bl.account : 'No bank line', void_words: p.voided ? 'Void' : '' });
  });
  var livePays = pays.filter(function (p) { return !p.voided; });
  var payCols = [
    { key: 'date', label: 'Date', type: 'date', render: function (r) { return strike(r, r.date || ''); } },
    { key: 'amount', label: 'Amount', type: 'money', render: function (r) { return strike(r, money(r.amount)); } },
    { key: 'source', label: 'How', render: function (r) { return strike(r, r.source || ''); } },
    { key: 'bank_date', label: 'Bank line date', type: 'date', render: function (r) { return strike(r, r.bank_date || ''); } },
    { key: 'account', label: 'Account', render: function (r) { return strike(r, r.account || ''); } },
    { key: 'memo', label: 'Memo' },
    { key: 'void_words', label: 'Status', render: function (r) { return r.voided ? <Status theme={props.theme} value="void_payment" label="Void" /> : ''; } },
  ];
  var payTot = { amount: sumOf(livePays, 'amount') };
  var creds = (ans.credits || []).map(function (c) { return Object.assign({}, c, { status_words: statusWords(c.status) }); });
  var credCols = [{ key: 'date', label: 'Date', type: 'date' }, { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'status_words', label: 'Status', render: function (r) { return <Status theme={props.theme} value={r.status} />; } }, { key: 'notes', label: 'Notes' }];

  function down(kind) {
    setDlErr('');
    var factRows = [{ k: 'Status', v: statusWords(st) }].concat(facts.map(function (f) { return { k: f[0], v: f[1] }; }));
    if (settled) { factRows.push({ k: 'Settled in the Hub', v: settled.words || '' }); settledFacts.forEach(function (f) { factRows.push({ k: f[0], v: f[1] }); }); }
    var two = [{ key: 'k', label: 'Item' }, { key: 'v', label: 'Detail' }];
    var secs = [sectionOf(title, two, factRows), sectionOf('Lines', itemCols, items, itemTot)];
    if (!nt) { secs.push(sectionOf('Payments', payCols, pays, payTot, livePays.length < pays.length ? ['Void payments are listed but not counted in the total.'] : [])); }
    if (creds.length) { secs.push(sectionOf('Customer credits applied', credCols, creds, { amount: sumOf(creds, 'amount') })); }
    runDownload(kind, docFor(props.company, title, '', '', secs, [ans.note]), setDlErr);
  }

  return <DetailPanel theme={props.theme} title={title} onClose={props.onClose}
    actions={<DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />}>
    {dlErr && <Notice theme={props.theme} kind="gap">{dlErr}</Notice>}
    <div style={{ marginBottom: 8 }}><Status theme={props.theme} value={st} /></div>
    <Facts theme={props.theme} rows={facts} />
    {settled && <div style={{ borderLeft: '4px solid ' + T.blue, background: '#111', padding: '8px 12px', marginBottom: 10 }}>
      <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 4 }}>Settled in the Hub</div>
      <div style={{ fontSize: 13, marginBottom: settledFacts.length ? 8 : 0 }}>{settled.words}</div>
      {settledFacts.length > 0 && <Facts theme={props.theme} rows={settledFacts} />}
    </div>}
    <SubHead theme={props.theme}>Lines</SubHead>
    <DataTable theme={props.theme} columns={itemCols} rows={items} totals={itemTot} maxHeight="40vh" empty="No lines on this invoice." rowKey={function (r, i) { return i; }} />
    {!nt && <div>
      <SubHead theme={props.theme}>Payments</SubHead>
      <DataTable theme={props.theme} columns={payCols} rows={pays} totals={payTot} maxHeight="40vh" empty="No payments recorded in the Hub." />
      {livePays.length < pays.length && <div style={Object.assign({}, S.dim, { marginTop: 4 })}>Void payments are struck through and not counted in the total.</div>}
    </div>}
    {creds.length > 0 && <div>
      <SubHead theme={props.theme}>Customer credits applied</SubHead>
      <DataTable theme={props.theme} columns={credCols} rows={creds} totals={{ amount: sumOf(creds, 'amount') }} maxHeight="30vh" />
    </div>}
    {ans.note && <div style={Object.assign({}, S.dim, { marginTop: 8 })}>{ans.note}</div>}
  </DetailPanel>;
}

// ── Invoices
function InvoicesTab(props) {
  var S = styles(props.theme);
  var nt = props.kind === 'nextrade';
  var [find, setFind] = useState('');
  var [chip, setChip] = useState('all');
  var [cur, setCur] = useState('');
  var [openRow, setOpenRow] = useState(null);
  var all = useMemo(function () {
    return (props.rows || []).map(function (r) {
      var st = shownStatus(r);
      // a marked-paid invoice (and a test invoice shown as void) says why in its status: Paid — bank fee, Paid — short, Void — test invoice …
      var words = r.closed_words && (st === 'marked_paid' || r.closed_kind === 'test') ? r.closed_words : statusWords(st);
      return Object.assign({}, r, { shown_status: st, status_words: words, in_books_words: yesNo(r.in_books === true) });
    });
  }, [props.rows]);
  var curs = currenciesOf(all);
  var CHIPS = nt ? [['all', 'All'], ['in', 'In the books'], ['out', 'Not in the books']]
    : [['all', 'All'], ['open', 'Open'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['settled', 'Settled'], ['marked_paid', 'Marked paid'], ['draft', 'Drafts'], ['void', 'Void']];
  function passes(r, c) {
    if (c === 'all') { return true; }
    if (c === 'in') { return r.in_books === true; }
    if (c === 'out') { return r.in_books !== true; }
    if (c === 'overdue') { return r.status === 'open' && r.overdue === true; }
    return r.status === c;
  }
  var base = all.filter(function (r) { return textMatch(r, find, ['number', 'customer', 'release']) && (!cur || (r.currency || 'USD') === cur); });
  var shown = base.filter(function (r) { return passes(r, chip); });
  var counted = (chip === 'draft' || chip === 'void') ? shown : shown.filter(function (r) { return !NOT_COUNTED[r.status]; });
  var mixed = currenciesOf(shown).length > 1;
  var totals = mixed ? null : totalsOf(counted, nt ? ['total'] : ['total', 'paid', 'not_paid', 'balance']);

  var cols = [{ key: 'number', label: 'Number' }, { key: 'date', label: 'Date', type: 'date' }];
  if (!nt) { cols.push({ key: 'due', label: 'Due', type: 'date' }); }
  cols.push({ key: 'customer', label: 'Customer' });
  if (curs.length > 1) { cols.push({ key: 'currency', label: 'Currency' }); }
  cols.push({ key: 'total', label: 'Total', type: 'money' });
  if (nt) { cols.push({ key: 'in_books_words', label: 'In the books', title: 'Counted in the Hub reports (from 1 Jun 2026)' }); }
  else {
    cols.push({ key: 'paid', label: 'Paid', type: 'money' });
    // Not paid + Why: what a marked-paid invoice never received, and why (blank on the others). Total = Paid + Not paid + Balance.
    cols.push({ key: 'not_paid', label: 'Not paid', type: 'money', title: 'Marked paid without this money: never received' });
    cols.push({ key: 'why', label: 'Why' });
    cols.push({ key: 'balance', label: 'Balance', type: 'money' });
  }
  cols.push({ key: 'status_words', label: 'Status', render: function (r) { return <Status theme={props.theme} value={r.shown_status} label={r.status_words} />; } });
  cols.push({ key: 'source', label: 'Source' });

  var chipLabel = CHIPS.filter(function (c) { return c[0] === chip; })[0];
  function down(kind) {
    var title = 'Sales — Invoices' + (chip !== 'all' && chipLabel ? ' (' + chipLabel[1] + ')' : '');
    save(kind, props, title, [sectionOf('Invoices', cols, shown, totals, counted.length < shown.length && totals ? ['Totals leave out drafts and void invoices.'] : [])], props.notes);
  }
  return <div>
    <div style={S.bar}>
      <SearchBox theme={props.theme} value={find} onChange={setFind} placeholder="Search number or customer" />
      <CurrencyPick theme={props.theme} list={curs} value={cur} onChange={setCur} />
      <Spacer />
      <DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    <div style={S.bar}><Chips theme={props.theme} label="Invoice status" value={chip} onChange={setChip} options={CHIPS.map(function (c) { return [c[0], c[1], base.filter(function (r) { return passes(r, c[0]); }).length]; })} /></div>
    {openRow && <InvoiceDetail key={openRow.id} theme={props.theme} company={props.company} id={openRow.id} number={openRow.number} onClose={function () { setOpenRow(null); }} />}
    <DataTable theme={props.theme} columns={cols} rows={shown} totals={totals} selectedKey={openRow ? openRow.id : null}
      onRowClick={function (r) { setOpenRow({ id: r.id, number: r.number }); }} empty="No invoices in this period." />
    <TotalsHint theme={props.theme} mixed={mixed} leftOut={counted.length < shown.length ? 'Totals leave out drafts and void invoices.' : ''} />
  </div>;
}

// ── Customers
function CustomersTab(props) {
  var S = styles(props.theme);
  var nt = props.kind === 'nextrade';
  var [find, setFind] = useState('');
  var [cur, setCur] = useState('');
  var [msg, setMsg] = useState('');
  var all = props.rows || [];
  var curs = currenciesOf(all);
  var shown = inCurrency(all, cur).filter(function (r) { return textMatch(r, find, ['customer']); });
  var mixed = currenciesOf(shown).length > 1;
  var cols = [{ key: 'customer', label: 'Customer' }, { key: 'currency', label: 'Currency' },
    { key: 'invoices', label: 'Invoices', type: 'number', title: 'Invoices dated in the period' }, { key: 'invoiced', label: 'Invoiced', type: 'money', title: 'Invoiced in the period' }];
  if (!nt) {
    cols = cols.concat([{ key: 'open_balance', label: 'Open balance', type: 'money', title: 'Open as of ' + (props.asOf || 'the end of the period') },
      { key: 'overdue', label: 'Overdue', type: 'money' }, { key: 'settled_balance', label: 'Settled in the Hub', type: 'money', title: 'Open in the books, settled inside the Hub' },
      { key: 'credit_available', label: 'Credit available', type: 'money' }]);
  }
  cols.push({ key: 'last_invoice', label: 'Last invoice', type: 'date' });
  var totals = mixed ? null : totalsOf(shown, nt ? ['invoices', 'invoiced'] : ['invoices', 'invoiced', 'open_balance', 'overdue', 'settled_balance', 'credit_available']);
  function pick(r) {
    if (!nt && !r.customer_id) { setMsg('That line has no customer record, so no statement can be made for it.'); return; }
    setMsg('');
    props.onPick({ value: nt ? r.customer : r.customer_id, currency: r.currency || 'USD' });
  }
  function down(kind) { save(kind, props, 'Sales — Customers', [sectionOf('Customers', cols, shown, totals, nt ? [] : ['Open balances as of ' + (props.asOf || props.to) + '.'])], props.notes); }
  return <div>
    <div style={S.bar}>
      <SearchBox theme={props.theme} value={find} onChange={setFind} placeholder="Search customer" />
      <CurrencyPick theme={props.theme} list={curs} value={cur} onChange={setCur} />
      <Spacer />
      <DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{'Click a customer to see the statement.' + (nt ? '' : ' Open balances are as of ' + (props.asOf || props.to) + '.')}</div>
    {msg && <Notice theme={props.theme} kind="check">{msg}</Notice>}
    <DataTable theme={props.theme} columns={cols} rows={shown} totals={totals} onRowClick={pick}
      rowKey={function (r) { return (r.customer_id || keyName(r.customer)) + '|' + (r.currency || 'USD'); }} empty="No customers with invoices or balances in this period." />
    <TotalsHint theme={props.theme} mixed={mixed} />
  </div>;
}

// ── Statement (one customer, one currency)
function StatementTab(props) {
  var S = styles(props.theme);
  var nt = props.kind === 'nextrade';
  var pick = props.pick || {};
  var [ans, setAns] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState(false);
  var req = useRef(0);
  var options = useMemo(function () {
    var seen = {}; var out = [];
    (props.customers || []).forEach(function (c) {
      var v = nt ? c.customer : c.customer_id; if (!v) { return; }
      var k = nt ? keyName(v) : v; if (seen[k]) { return; } seen[k] = 1;
      out.push({ value: v, label: c.customer || 'Customer' });
    });
    return out.sort(function (a, b) { return String(a.label).localeCompare(String(b.label)); });
  }, [props.customers, nt]);
  useEffect(function () {
    req.current += 1; var my = req.current;
    setAns(null); setErr('');
    if (!pick.value) { setBusy(false); return function () { req.current += 1; }; }
    setBusy(true);
    var body = { action: 'sales_statement', company: props.company, from: props.from, to: props.to, currency: pick.currency || '' };
    if (nt) { body.customer = pick.value; } else { body.customer_id = pick.value; }
    portalCall(body).then(function (j) {
      if (my !== req.current) { return; }
      setBusy(false);
      if (j && j.ok) { setAns(j); } else { setErr((j && j.error) || 'The statement could not be read. Try again.'); }
    });
    return function () { req.current += 1; };
  }, [props.company, props.from, props.to, pick.value, pick.currency, nt]);

  var lines = (ans && ans.lines) || [];
  var rows = ans ? [{ date: ans.from, type: '', ref: '', description: 'Opening balance', debit: null, credit: null, balance: ans.opening }].concat(lines) : [];
  var cols = [{ key: 'date', label: 'Date', type: 'date', sortable: false }, { key: 'type', label: 'Type', sortable: false }, { key: 'ref', label: 'Reference', sortable: false },
    { key: 'description', label: 'Description', sortable: false }, { key: 'debit', label: 'Debit', type: 'money', sortable: false },
    { key: 'credit', label: 'Credit', type: 'money', sortable: false }, { key: 'balance', label: 'Balance', type: 'money', sortable: false }];
  var totals = ans ? { date: 'Total · closing balance', debit: sumOf(lines, 'debit'), credit: sumOf(lines, 'credit'), balance: ans.closing } : null;
  var knownPick = options.some(function (o) { return nt ? keyName(o.value) === keyName(pick.value) : o.value === pick.value; });
  function down(kind) {
    if (!ans) { return; }
    var title = 'Customer statement — ' + (ans.customer || '');
    props.onError('');
    runDownload(kind, docFor(props.company, title, ans.from, ans.to, [sectionOf(title + ' (' + (ans.currency || 'USD') + ')', cols, rows, totals, [ans.note])], []), props.onError);
  }
  return <div>
    <div style={S.bar}>
      <select value={pick.value || ''} aria-label="Customer" style={Object.assign({}, S.ctl, { minWidth: 260 })}
        onChange={function (e) { props.onPick(e.target.value ? { value: e.target.value, currency: '' } : null); }}>
        <option value="">Pick a customer…</option>
        {!knownPick && pick.value && <option value={pick.value}>{(ans && ans.customer) || 'Picked customer'}</option>}
        {options.map(function (o) { return <option key={o.value} value={o.value}>{o.label}</option>; })}
      </select>
      {ans && (ans.currencies || []).length > 1 && <CurrencyPick theme={props.theme} all={false} list={ans.currencies} value={ans.currency}
        onChange={function (c) { props.onPick({ value: pick.value, currency: c }); }} />}
      <Spacer />
      <DownloadButtons theme={props.theme} disabled={!ans} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    {!pick.value && <div style={S.dim}>Pick a customer to see the statement for this period (or click a customer on the Customers tab).</div>}
    {busy && <div style={S.dim}>Loading…</div>}
    {err && <Notice theme={props.theme} kind="gap">{err}</Notice>}
    {ans && <div>
      <Facts theme={props.theme} rows={[['Customer', ans.customer], ['Currency', ans.currency || 'USD'], ['Period', ans.from + ' to ' + ans.to],
        ['Opening balance', money(ans.opening)], ['Closing balance', money(ans.closing)]]} />
      <DataTable theme={props.theme} columns={cols} rows={rows} totals={totals} rowKey={function (r, i) { return i; }} empty="Nothing for this customer in this period." />
      {ans.note && <div style={Object.assign({}, S.dim, { marginTop: 6 })}>{ans.note}</div>}
    </div>}
  </div>;
}

// ── Open balances (aging as of the period's end)
function OpenTab(props) {
  var S = styles(props.theme); var T = S.T;
  var [find, setFind] = useState('');
  var [bucket, setBucket] = useState('all');
  var [cur, setCur] = useState('');
  var [openRow, setOpenRow] = useState(null);
  var all = useMemo(function () {
    return (props.rows || []).map(function (r) { return Object.assign({}, r, { bucket_words: BUCKET_WORDS[r.bucket] || String(r.bucket || ''), settled_words: r.settled_in_hub ? 'Settled in the Hub' : '' }); });
  }, [props.rows]);
  var curs = currenciesOf(all);
  var base = inCurrency(all, cur).filter(function (r) { return textMatch(r, find, ['number', 'customer']); });
  var shown = bucket === 'all' ? base : base.filter(function (r) { return r.bucket === bucket; });
  var baseMixed = currenciesOf(base).length > 1;
  var mixed = currenciesOf(shown).length > 1;
  var totals = mixed ? null : totalsOf(shown, ['total', 'open']);
  var cols = [{ key: 'number', label: 'Number' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'customer', label: 'Customer' }];
  if (curs.length > 1) { cols.push({ key: 'currency', label: 'Currency' }); }
  cols = cols.concat([{ key: 'total', label: 'Total', type: 'money' }, { key: 'open', label: 'Open', type: 'money' },
    { key: 'days_past_due', label: 'Days past due', type: 'number' },
    { key: 'bucket_words', label: 'Bucket', sortValue: function (r) { return r.days_past_due || 0; },
      render: function (r) { return <span style={Object.assign({ display: 'inline-block', padding: '2px 7px', fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap' }, bucketLook(r.bucket, T))}>{r.bucket_words}</span>; } },
    { key: 'settled_words', label: 'Settled in the Hub', render: function (r) { return r.settled_in_hub ? <Status theme={props.theme} value="settled" label="Settled in the Hub" /> : ''; } }]);
  var asOf = props.asOf || props.to;
  function down(kind) {
    var title = 'Sales — Open balances as of ' + asOf + (bucket !== 'all' ? ' (' + BUCKET_WORDS[bucket] + ')' : '');
    var sums = BUCKETS.map(function (b) { var rs = base.filter(function (r) { return r.bucket === b[0]; }); return { bucket: b[1], count: rs.length, open: sumOf(rs, 'open') }; });
    var secs = [sectionOf('Open balances', cols, shown, totals, ['An invoice settled in the Hub stays open in the books and is marked.'])];
    if (!baseMixed) { secs.unshift(sectionOf('Summary by age', [{ key: 'bucket', label: 'Age' }, { key: 'count', label: 'Invoices', type: 'number' }, { key: 'open', label: 'Open', type: 'money' }], sums, { count: sumOf(sums, 'count'), open: sumOf(sums, 'open') })); }
    save(kind, props, title, secs, props.notes);
  }
  return <div>
    <div style={S.bar}>
      <SearchBox theme={props.theme} value={find} onChange={setFind} placeholder="Search number or customer" />
      <CurrencyPick theme={props.theme} list={curs} value={cur} onChange={setCur} />
      {bucket !== 'all' && <button type="button" style={S.btn} onClick={function () { setBucket('all'); }}>Show every age</button>}
      <Spacer />
      <DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
      {BUCKETS.map(function (b) {
        var rs = base.filter(function (r) { return r.bucket === b[0]; });
        var on = bucket === b[0];
        return <button key={b[0]} type="button" aria-pressed={on} title={'Show only ' + b[1]} onClick={function () { setBucket(on ? 'all' : b[0]); }}
          style={Object.assign({ border: '2px solid ' + (on ? T.text : 'transparent'), borderRadius: 0, padding: '8px 12px', minWidth: 140, textAlign: 'left', cursor: 'pointer' }, bucketLook(b[0], T))}>
          <div style={{ fontSize: 12, fontWeight: 700 }}>{b[1]}</div>
          <div style={{ fontSize: 16, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{baseMixed ? '—' : money(sumOf(rs, 'open'))}</div>
          <div style={{ fontSize: 11 }}>{rs.length + (rs.length === 1 ? ' invoice' : ' invoices')}</div>
        </button>;
      })}
    </div>
    <div style={Object.assign({}, S.dim, { marginBottom: 8 })}>{'As of ' + asOf + '. Click an age to show only those invoices; click an invoice for its detail. An invoice settled in the Hub stays open in the books and is marked.'}</div>
    {openRow && <InvoiceDetail key={openRow.id} theme={props.theme} company={props.company} id={openRow.id} number={openRow.number} onClose={function () { setOpenRow(null); }} />}
    <DataTable theme={props.theme} columns={cols} rows={shown} totals={totals} selectedKey={openRow ? openRow.id : null}
      onRowClick={function (r) { setOpenRow({ id: r.id, number: r.number }); }} empty="No open balances as of the end of this period." />
    <TotalsHint theme={props.theme} mixed={mixed} />
  </div>;
}

// ── Not paid (was "Write-offs"): marked paid without the full money, or settled inside the Hub. Nothing here is booked as a write-off.
function WriteoffsTab(props) {
  var S = styles(props.theme);
  var detail = props.settleDetail === true;
  var [find, setFind] = useState('');
  var [chip, setChip] = useState('all');
  var [openRow, setOpenRow] = useState(null);
  var all = useMemo(function () { return (props.rows || []).map(function (r) { return Object.assign({}, r, { kind_words: r.kind_words || KIND_WORDS[r.kind] || String(r.kind || '') }); }); }, [props.rows]);
  var base = all.filter(function (r) { return textMatch(r, find, ['number', 'customer', 'reason']); });
  var shown = chip === 'all' ? base : base.filter(function (r) { return r.kind === chip; });
  var mixed = currenciesOf(shown).length > 1;
  var cols = [{ key: 'number', label: 'Number' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer' },
    { key: 'kind_words', label: 'Status', render: function (r) { return <Status theme={props.theme} value={r.kind === 'settled' ? 'settled' : 'marked_paid'} label={r.kind_words} />; } }];
  if (currenciesOf(all).length > 1) { cols.push({ key: 'currency', label: 'Currency' }); }
  cols = cols.concat([{ key: 'amount', label: 'Not paid', type: 'money' }, { key: 'reason', label: 'Why' }, { key: 'on', label: 'Marked on', type: 'date' }]);
  if (detail) { cols = cols.concat([{ key: 'settle_amount', label: 'Settle amount', type: 'money' }, { key: 'settle_note', label: 'Note' }, { key: 'settled_by', label: 'By' }]); }
  var totals = mixed ? null : totalsOf(shown, detail ? ['amount', 'settle_amount'] : ['amount']);
  var CHIPS = [['all', 'All'], ['closed', 'Marked paid'], ['settled', 'Settled in the Hub']];
  function down(kind) { save(kind, props, 'Sales — Not paid', [sectionOf('Not paid', cols, shown, totals)], props.notes); }
  return <div>
    <div style={S.bar}>
      <SearchBox theme={props.theme} value={find} onChange={setFind} placeholder="Search number, customer or why" />
      <Chips theme={props.theme} label="Kind" value={chip} onChange={setChip} options={CHIPS.map(function (c) { return [c[0], c[1], c[0] === 'all' ? base.length : base.filter(function (r) { return r.kind === c[0]; }).length]; })} />
      <Spacer />
      <DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    {openRow && <InvoiceDetail key={openRow.id} theme={props.theme} company={props.company} id={openRow.id} number={openRow.number} onClose={function () { setOpenRow(null); }} />}
    <DataTable theme={props.theme} columns={cols} rows={shown} totals={totals} selectedKey={openRow ? openRow.key : null}
      rowKey={function (r) { return r.kind + ':' + r.id; }} onRowClick={function (r) { setOpenRow({ key: r.kind + ':' + r.id, id: r.id, number: r.number }); }}
      empty="Nothing marked paid or settled short in this period." />
    <TotalsHint theme={props.theme} mixed={mixed} />
  </div>;
}

// ── Customer credits (money a customer paid with no invoice to apply it to)
function CreditsTab(props) {
  var S = styles(props.theme);
  var [find, setFind] = useState('');
  var [chip, setChip] = useState('all');
  var [when, setWhen] = useState('all');
  var all = useMemo(function () { return (props.rows || []).map(function (r) { return Object.assign({}, r, { status_words: statusWords(r.status), applied_words: yesNo(!!r.applied_to_invoice_id) }); }); }, [props.rows]);
  var dated = when === 'period' ? all.filter(function (r) { return r.date && r.date >= props.from && r.date <= props.to; }) : all;
  var base = dated.filter(function (r) { return textMatch(r, find, ['customer', 'notes']); });
  function passes(r, c) { return c === 'all' ? true : c === 'applied' ? !!r.applied_to_invoice_id : !r.applied_to_invoice_id; }
  var shown = base.filter(function (r) { return passes(r, chip); });
  var cols = [{ key: 'customer', label: 'Customer' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'status_words', label: 'Status', render: function (r) { return <Status theme={props.theme} value={r.status} />; } },
    { key: 'applied_words', label: 'Applied to invoice' }, { key: 'notes', label: 'Notes' }];
  var totals = totalsOf(shown, ['amount']);
  var CHIPS = [['all', 'All'], ['open', 'Not applied'], ['applied', 'Applied']];
  function down(kind) {
    save(kind, props, 'Sales — Customer credits', [sectionOf('Customer credits', cols, shown, totals, [when === 'period' ? 'Credits dated in the period.' : 'Every credit from the start of the books you may see.'])], props.notes);
  }
  return <div>
    <div style={S.bar}>
      <SearchBox theme={props.theme} value={find} onChange={setFind} placeholder="Search customer or notes" />
      <Chips theme={props.theme} label="Applied" value={chip} onChange={setChip} options={CHIPS.map(function (c) { return [c[0], c[1], base.filter(function (r) { return passes(r, c[0]); }).length]; })} />
      <Chips theme={props.theme} label="Dates" value={when} onChange={setWhen} options={[['all', 'All dates'], ['period', 'Dated in this period']]} />
      <Spacer />
      <DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{'Money a customer paid with no invoice to apply it to. ' + (when === 'period' ? 'Showing the credits dated ' + props.from + ' to ' + props.to + '.' : 'The list holds every credit from the start of the books you may see, not only this period.')}</div>
    <DataTable theme={props.theme} columns={cols} rows={shown} totals={totals} empty="No customer credits." />
  </div>;
}

export default function PortalSales(props) {
  var company = props.company; var from = props.from; var to = props.to;
  var S = styles(props.theme);
  var flags = (props.scope && props.scope.companies && props.scope.companies[company]) || {};
  var allowed = flags.sales === true;
  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState(false);
  var [tab, setTab] = useState('invoices');
  var [pick, setPick] = useState(null);
  var [dlErr, setDlErr] = useState('');
  var req = useRef(0);

  useEffect(function () {
    req.current += 1; var my = req.current;
    setRes(null); setErr(''); setDlErr('');
    if (!allowed || !company) { setBusy(false); return function () { req.current += 1; }; }
    setBusy(true);
    portalCall({ action: 'sales', company: company, from: from, to: to }).then(function (j) {
      if (my !== req.current) { return; }
      setBusy(false);
      if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'The sales could not be read. Try again.'); }
    });
    return function () { req.current += 1; };
  }, [company, from, to, allowed]);
  useEffect(function () { setPick(null); }, [company]);
  var refresh = usePortalListRefresh({ action: 'sales', company, from, to }, allowed,
    busy, req, portalCall, setRes, setErr);

  var short = PORTAL_SHORT[company] || company || 'this company';
  if (!allowed) {
    return <div style={S.wrap}><div style={{ color: S.T.dim, fontSize: 13, padding: '8px 0' }}>{'Not switched on for this company. Sales for ' + short + ' is not switched on for you; the super admin switches it on in Settings.'}</div></div>;
  }
  var notes = (res && res.notes) || [];
  var kind = res ? res.kind : null;
  var tabs = kind === 'ktc' ? KTC_TABS : kind === 'nextrade' ? NT_TABS : [];
  var current = tabs.some(function (t) { return t[0] === tab; }) ? tab : 'invoices';
  var tp = { theme: props.theme, company: company, from: (res && res.from) || from, to: (res && res.to) || to, kind: kind, asOf: res && res.as_of, notes: notes, onError: setDlErr };

  return <div style={S.wrap}>
    <button type="button" style={S.btn} onClick={refresh.manual} disabled={refresh.disabled}>{refresh.refreshing ? 'Refreshing…' : 'Refresh'}</button>
    {err && <Notice theme={props.theme} kind="gap">{err}</Notice>}
    {(busy || (!res && !err)) && <div style={Object.assign({}, S.dim, { padding: '8px 0' })}>Loading…</div>}
    {res && kind === 'none' && <Notice theme={props.theme}>{notes.length ? notes.map(function (n, i) { return <div key={i}>{n}</div>; }) : 'No customer invoices are kept in the Hub for ' + short + '.'}</Notice>}
    {res && kind !== 'none' && <div>
      <Tabs theme={props.theme} tabs={tabs} value={current} onChange={function (k) { setDlErr(''); setTab(k); }} />
      <NoteLines theme={props.theme} notes={notes} />
      {dlErr && <Notice theme={props.theme} kind="gap">{dlErr}</Notice>}
      {current === 'invoices' && <InvoicesTab {...tp} rows={res.invoices} />}
      {current === 'customers' && <CustomersTab {...tp} rows={res.customers} onPick={function (p) { setPick(p); setTab('statement'); }} />}
      {current === 'statement' && <StatementTab {...tp} customers={res.customers} pick={pick} onPick={setPick} />}
      {current === 'open' && <OpenTab {...tp} rows={res.open} />}
      {current === 'writeoffs' && <WriteoffsTab {...tp} rows={res.writeoffs} settleDetail={res.settle_detail === true} />}
      {current === 'credits' && <CreditsTab {...tp} rows={res.credits} />}
    </div>}
  </div>;
}
