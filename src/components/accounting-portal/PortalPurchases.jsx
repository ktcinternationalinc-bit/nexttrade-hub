'use client';
// Accounting portal — Purchases (read-only). The vendor bills of ONE company for the period picked in the portal's top bar:
//   Bills (click one: its lines, payments, history and files, with its own Excel / PDF), Vendors (balances), Vendor statement
//   (one vendor, opening to closing balance), Vendor credits, and Payments & wires (which bank account paid, which wire).
// Who may see it: the server decides (/api/accounting/accountant, area "purchases" for this company; opening a file is the
// "documents" area). scope.companies[company] is only used to decide what to show. Payroll bills are left out by the server for a
// person who may not see payroll. Every figure is the server's answer; nothing is written from here.
// SWC-safe: var + string concatenation, no arrow functions, no template strings.
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePortalListRefresh } from './portal-refresh';
import { portalCall, styles, Status, statusWords, Notice, Tabs, DataTable, DownloadButtons, runDownload, DetailPanel, Facts, textMatch, sumOf, docFor, money, PORTAL_SHORT } from '../AccountingPortalKit';

var TABS = [['bills', 'Bills'], ['vendors', 'Vendors'], ['statement', 'Vendor statement'], ['credits', 'Vendor credits'], ['payments', 'Payments & wires']];
var WIRE_WORDS = { draft: 'Draft', sent: 'Sent', attached: 'Sent — bank line attached', cancelled: 'Cancelled', reversed: 'Undone' };
var WIRE_LOOK = { draft: 'draft', sent: 'paid', attached: 'paid', cancelled: 'cancelled', reversed: 'void' };
var NO_LINE = 'Not linked to a bank line';

// ── small local helpers
function filled(v) { return v !== null && v !== undefined && v !== ''; }
function yesNo(v) { return v ? 'Yes' : 'No'; }
function keyName(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
function currenciesOf(rows) { var out = []; (rows || []).forEach(function (r) { var c = r.currency || 'USD'; if (out.indexOf(c) < 0) { out.push(c); } }); return out.sort(); }
function inCurrency(rows, cur) { return cur ? (rows || []).filter(function (r) { return (r.currency || 'USD') === cur; }) : (rows || []); }
function totalsOf(rows, keys) { var t = {}; keys.forEach(function (k) { t[k] = sumOf(rows, k); }); return t; }
function sectionOf(heading, columns, rows, totals, notes) { return { heading: heading, columns: columns, rows: rows || [], totals: (rows || []).length && totals ? totals : undefined, notes: notes || [] }; }
function save(kind, p, title, sections, notes) { p.onError(''); runDownload(kind, docFor(p.company, title, p.from, p.to, sections, notes), p.onError); }
function whenText(at) { if (!at) { return ''; } var d = new Date(at); return isNaN(d.getTime()) ? String(at) : d.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }

function billShown(r) { return r.status === 'open' && r.overdue ? 'overdue' : r.status; }
function billWords(r) { return r.status === 'partial' && r.overdue ? 'Part paid, overdue' : statusWords(billShown(r)); }
function validatedWords(r) { return r.validated === 'validated' ? 'Validated' : r.status === 'void' ? '' : 'Not validated'; }
function wireWords(w) { return w ? (w.number || 'Wire') + ' — ' + (WIRE_WORDS[w.status] || statusWords(w.status)) + (w.sent ? ' (sent ' + w.sent + ')' : '') : ''; }
function payRow(p) { return Object.assign({}, p, { account_words: p.account || NO_LINE, wire_words: wireWords(p.wire), void_words: p.voided ? 'Void' : '' }); }
function billRowOut(r) { return Object.assign({}, r, { status_words: billWords(r), validated_words: validatedWords(r), document_words: r.has_document ? 'Yes' : '' }); }

function BillStatus(props) {
  var r = props.row;
  if (r.status === 'partial' && r.overdue) { return <span style={{ display: 'inline-flex', gap: 4 }}><Status theme={props.theme} value="partial" /><Status theme={props.theme} value="overdue" /></span>; }
  return <Status theme={props.theme} value={billShown(r)} />;
}
function Validated(props) {
  var S = styles(props.theme); var r = props.row;
  if (r.validated === 'validated') { return <Status theme={props.theme} value="paid" label="Validated" />; }
  return r.status === 'void' ? '' : <span style={S.dim}>Not validated</span>;
}
function WireCell(props) {
  var S = styles(props.theme); var w = props.wire;
  if (!w) { return ''; }
  return <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
    <span>{w.number || 'Wire'}</span>
    <Status theme={props.theme} value={WIRE_LOOK[w.status] || w.status} label={WIRE_WORDS[w.status] || statusWords(w.status)} />
    {w.sent && <span style={S.dim}>{'sent ' + w.sent}</span>}
  </span>;
}
// the payment columns (Payments & wires tab, and inside one bill)
function payColumns(theme, withBill) {
  var S = styles(theme); var T = S.T;
  function strike(r, node) { return r.voided ? <span style={{ textDecoration: 'line-through', color: T.dim }}>{node}</span> : node; }
  var cols = [{ key: 'date', label: 'Paid on', type: 'date', render: function (r) { return strike(r, r.date || ''); } }];
  if (withBill) {
    cols.push({ key: 'vendor', label: 'Vendor', render: function (r) { return strike(r, r.vendor || ''); } });
    cols.push({ key: 'bill', label: 'Bill', render: function (r) { return strike(r, r.bill || ''); } });
  }
  return cols.concat([
    { key: 'amount', label: 'Amount', type: 'money', render: function (r) { return strike(r, money(r.amount)); } },
    { key: 'method', label: 'Method', render: function (r) { return strike(r, r.method || ''); } },
    { key: 'account_words', label: 'From account', render: function (r) { return r.account ? strike(r, r.account) : <span style={{ color: T.dim }}>{NO_LINE}</span>; } },
    { key: 'bank_date', label: 'Bank date', type: 'date' },
    { key: 'wire_words', label: 'Wire', render: function (r) { return <WireCell theme={theme} wire={r.wire} />; } },
    { key: 'void_words', label: 'Status', render: function (r) { return r.voided ? <Status theme={theme} value="void_payment" label="Void" /> : ''; } },
  ]);
}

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

// a file the server sent as base64 → saved through a temporary link (nothing leaves the browser)
function saveBase64(b64, name, type) {
  try {
    var bin = atob(String(b64 || '')); var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) { bytes[i] = bin.charCodeAt(i); }
    var url = URL.createObjectURL(new Blob([bytes], { type: type || 'application/octet-stream' }));
    var a = document.createElement('a'); a.href = url; a.download = name || 'file'; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) { /* already gone */ } }, 1500);
    return { ok: true };
  } catch (e2) { return { ok: false, error: 'The file could not be saved (' + ((e2 && e2.message) || 'error') + ').' }; }
}
// Open / Download for one file (document_open: the server checks again, writes a history line, answers a 60-second link or the file)
function FileButtons(props) {
  var S = styles(props.theme); var T = S.T;
  var [busy, setBusy] = useState('');
  var [msg, setMsg] = useState(null);
  var alive = useRef(true);
  useEffect(function () { alive.current = true; return function () { alive.current = false; }; }, []);
  function go(asDownload) {
    setBusy(asDownload ? 'download' : 'open'); setMsg(null);
    var f = props.file || {};
    portalCall({ action: 'document_open', company: props.company, kind: f.kind, id: f.id, which: f.which || 'main', download: asDownload === true }).then(function (j) {
      if (!alive.current) { return; }
      setBusy('');
      if (!j || !j.ok) { setMsg({ err: true, text: (j && j.error) || 'The file could not be opened. Try again.' }); return; }
      if (j.url) {
        try { window.open(j.url, '_blank', 'noopener'); } catch (e) { /* the link below still works */ }
        setMsg({ text: asDownload ? 'The download opened in a new tab.' : 'The file opened in a new tab.', url: j.url });
        return;
      }
      if (j.base64) { var r = saveBase64(j.base64, j.name, j.content_type); setMsg(r.ok ? { text: 'Saved ' + (j.name || 'the file') + '.' } : { err: true, text: r.error }); return; }
      setMsg({ err: true, text: 'The answer held no file.' });
    });
  }
  if (!props.canOpen) { return <span style={S.dim}>Opening files needs Documents switched on for you.</span>; }
  return <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
    <button type="button" style={S.btn} disabled={!!busy} onClick={function () { go(false); }}>{busy === 'open' ? 'Opening…' : 'Open'}</button>
    <button type="button" style={S.btn} disabled={!!busy} onClick={function () { go(true); }}>{busy === 'download' ? 'Getting it…' : 'Download'}</button>
    {msg && msg.err && <span role="alert" style={{ background: T.gap, color: '#fff', padding: '3px 8px', fontSize: 12, fontWeight: 600 }}>{msg.text}</span>}
    {msg && !msg.err && <span style={S.dim}>{msg.text + ' '}{msg.url && <a href={msg.url} target="_blank" rel="noopener noreferrer" style={{ color: T.text, textDecoration: 'underline' }}>If nothing opened, use this link (works for one minute)</a>}</span>}
  </span>;
}

// ── one bill, inline (never a pop-up): facts, lines, payments, history, files
function BillDetail(props) {
  var S = styles(props.theme);
  var [ans, setAns] = useState(null);
  var [err, setErr] = useState('');
  var [dlErr, setDlErr] = useState('');
  var req = useRef(0);
  useEffect(function () {
    req.current += 1; var my = req.current;
    setAns(null); setErr(''); setDlErr('');
    portalCall({ action: 'purchase_bill', company: props.company, id: props.id }).then(function (j) {
      if (my !== req.current) { return; }
      if (j && j.ok) { setAns(j); } else { setErr((j && j.error) || 'The bill could not be read. Try again.'); }
    });
    return function () { req.current += 1; };
  }, [props.company, props.id]);

  var title = 'Bill ' + (props.number || '');
  if (err) { return <DetailPanel theme={props.theme} title={title} onClose={props.onClose}><Notice theme={props.theme} kind="gap">{err}</Notice></DetailPanel>; }
  if (!ans) { return <DetailPanel theme={props.theme} title={title} onClose={props.onClose}><div style={S.dim}>Loading…</div></DetailPanel>; }

  var b = ans.bill || {};
  title = 'Bill ' + (b.number || props.number || '') + (b.vendor ? ' — ' + b.vendor : '');
  var facts = [['Vendor', b.vendor], ['Bill number', b.number], ['Bill date', b.date], ['Due date', b.due], ['Category', b.category], ['Currency', b.currency],
    ['Total', money(b.total)], ['Paid', money(b.paid)], ['Balance', money(b.balance)], ['Validated', validatedWords(b)], ['Release', b.release],
    ['Bill type', b.bill_type ? String(b.bill_type).replace(/_/g, ' ') : ''], ['Paid via', b.paid_via ? String(b.paid_via).replace(/_/g, ' ') : ''], ['Notes', b.notes]]
    .filter(function (f) { return filled(f[1]); });

  var lines = ans.lines || [];
  var lineCols = [{ key: 'no', label: 'No', type: 'number' }, { key: 'kind', label: 'Kind' }, { key: 'description', label: 'Description' },
    { key: 'quantity', label: 'Quantity', type: 'number' }, { key: 'unit', label: 'Unit' }, { key: 'unit_price', label: 'Unit price', type: 'money' }, { key: 'amount', label: 'Amount', type: 'money' }];
  var lineTot = { amount: sumOf(lines, 'amount') };
  var pays = (ans.payments || []).map(payRow);
  var livePays = pays.filter(function (p) { return !p.voided; });
  var payCols = payColumns(props.theme, false);
  var payTot = { amount: sumOf(livePays, 'amount') };
  var hist = (ans.history || []).map(function (h) { return Object.assign({}, h, { at_words: whenText(h.at) }); });
  var histCols = [{ key: 'at_words', label: 'When', sortValue: function (r) { return String(r.at || ''); } }, { key: 'who', label: 'Who' }, { key: 'what', label: 'What' }];
  var docs = ans.documents || [];

  function down(kind) {
    setDlErr('');
    var two = [{ key: 'k', label: 'Item' }, { key: 'v', label: 'Detail' }];
    var factRows = [{ k: 'Status', v: billWords(b) }].concat(facts.map(function (f) { return { k: f[0], v: f[1] }; }));
    var secs = [sectionOf(title, two, factRows), sectionOf('Lines', lineCols, lines, lineTot),
      sectionOf('Payments', payCols, pays, payTot, livePays.length < pays.length ? ['Void payments are listed but not counted in the total.'] : []),
      sectionOf('History', histCols, hist)];
    if (docs.length) { secs.push(sectionOf('Files', [{ key: 'label', label: 'File' }, { key: 'name', label: 'Name' }, { key: 'type', label: 'Type' }], docs)); }
    runDownload(kind, docFor(props.company, title, '', '', secs, []), setDlErr);
  }

  return <DetailPanel theme={props.theme} title={title} onClose={props.onClose}
    actions={<DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />}>
    {dlErr && <Notice theme={props.theme} kind="gap">{dlErr}</Notice>}
    <div style={{ marginBottom: 8 }}><BillStatus theme={props.theme} row={b} /></div>
    <Facts theme={props.theme} rows={facts} />
    <SubHead theme={props.theme}>Lines</SubHead>
    <DataTable theme={props.theme} columns={lineCols} rows={lines} totals={lineTot} maxHeight="40vh" empty="No lines on this bill." rowKey={function (r, i) { return i; }} />
    <SubHead theme={props.theme}>Payments</SubHead>
    <DataTable theme={props.theme} columns={payCols} rows={pays} totals={payTot} maxHeight="40vh" empty="No payments recorded." />
    {livePays.length < pays.length && <div style={Object.assign({}, S.dim, { marginTop: 4 })}>Void payments are struck through and not counted in the total.</div>}
    <SubHead theme={props.theme}>Files</SubHead>
    {!docs.length && <div style={S.dim}>No file is attached to this bill.</div>}
    {docs.map(function (d) {
      return <div key={d.which + ':' + d.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0', borderBottom: '1px solid ' + S.T.line }}>
        <span style={{ fontWeight: 700, fontSize: 13, minWidth: 140 }}>{d.label || 'File'}</span>
        <span style={S.dim}>{(d.name || '') + (d.type ? ' · ' + String(d.type).toUpperCase() : '')}</span>
        <FileButtons theme={props.theme} company={props.company} file={d} canOpen={props.canOpenFiles} />
      </div>;
    })}
    <SubHead theme={props.theme}>History</SubHead>
    <DataTable theme={props.theme} columns={histCols} rows={hist} maxHeight="30vh" empty="No history lines for this bill." rowKey={function (r, i) { return i; }} />
  </DetailPanel>;
}

// ── Bills
function BillsTab(props) {
  var S = styles(props.theme);
  var [find, setFind] = useState('');
  var [chip, setChip] = useState('all');
  var [cur, setCur] = useState('');
  var [openRow, setOpenRow] = useState(null);
  var all = useMemo(function () { return (props.rows || []).map(billRowOut); }, [props.rows]);
  var curs = currenciesOf(all);
  var CHIPS = [['all', 'All'], ['open', 'Open'], ['partial', 'Part paid'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['void', 'Void']];
  function passes(r, c) {
    if (c === 'all') { return true; }
    if (c === 'overdue') { return (r.status === 'open' || r.status === 'partial') && r.overdue === true; }
    return r.status === c;
  }
  var base = all.filter(function (r) { return textMatch(r, find, ['number', 'vendor', 'category', 'release']) && (!cur || (r.currency || 'USD') === cur); });
  var shown = base.filter(function (r) { return passes(r, chip); });
  var counted = chip === 'void' ? shown : shown.filter(function (r) { return r.status !== 'void'; });
  var mixed = currenciesOf(shown).length > 1;
  var totals = mixed ? null : totalsOf(counted, ['total', 'paid', 'balance']);
  var cols = [{ key: 'number', label: 'Number' }, { key: 'vendor', label: 'Vendor' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'category', label: 'Category' }];
  if (curs.length > 1) { cols.push({ key: 'currency', label: 'Currency' }); }
  cols = cols.concat([{ key: 'total', label: 'Total', type: 'money' }, { key: 'paid', label: 'Paid', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' },
    { key: 'status_words', label: 'Status', render: function (r) { return <BillStatus theme={props.theme} row={r} />; } },
    { key: 'validated_words', label: 'Validated', render: function (r) { return <Validated theme={props.theme} row={r} />; } },
    { key: 'document_words', label: 'Document' }]);
  var chipLabel = CHIPS.filter(function (c) { return c[0] === chip; })[0];
  var leftOut = counted.length < shown.length ? 'Totals leave out void bills.' : '';
  function down(kind) {
    save(kind, props, 'Purchases — Bills' + (chip !== 'all' && chipLabel ? ' (' + chipLabel[1] + ')' : ''), [sectionOf('Bills', cols, shown, totals, leftOut && totals ? [leftOut] : [])], props.notes);
  }
  return <div>
    <div style={S.bar}>
      <SearchBox theme={props.theme} value={find} onChange={setFind} placeholder="Search number, vendor or category" />
      <CurrencyPick theme={props.theme} list={curs} value={cur} onChange={setCur} />
      <Spacer />
      <DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    <div style={S.bar}><Chips theme={props.theme} label="Bill status" value={chip} onChange={setChip} options={CHIPS.map(function (c) { return [c[0], c[1], base.filter(function (r) { return passes(r, c[0]); }).length]; })} /></div>
    {openRow && <BillDetail key={openRow.id} theme={props.theme} company={props.company} id={openRow.id} number={openRow.number} canOpenFiles={props.canOpenFiles} onClose={function () { setOpenRow(null); }} />}
    <DataTable theme={props.theme} columns={cols} rows={shown} totals={totals} selectedKey={openRow ? openRow.id : null}
      onRowClick={function (r) { setOpenRow({ id: r.id, number: r.number }); }} empty="No bills in this period." />
    <TotalsHint theme={props.theme} mixed={mixed} leftOut={leftOut} />
  </div>;
}

// ── Vendors
function VendorsTab(props) {
  var S = styles(props.theme);
  var [find, setFind] = useState('');
  var [cur, setCur] = useState('');
  var all = props.rows || [];
  var curs = currenciesOf(all);
  var shown = inCurrency(all, cur).filter(function (r) { return textMatch(r, find, ['vendor']); });
  var mixed = currenciesOf(shown).length > 1;
  var asOf = props.asOf || props.to;
  var cols = [{ key: 'vendor', label: 'Vendor' }, { key: 'currency', label: 'Currency' },
    { key: 'bills', label: 'Bills', type: 'number', title: 'Bills dated in the period' }, { key: 'billed', label: 'Billed', type: 'money', title: 'Billed in the period' },
    { key: 'paid', label: 'Paid', type: 'money', title: 'Paid in the period' }, { key: 'open_balance', label: 'Open balance', type: 'money', title: 'Open as of ' + asOf },
    { key: 'overdue', label: 'Overdue', type: 'money', title: 'Open and past due as of ' + asOf }, { key: 'credits', label: 'Credits', type: 'money', title: 'Active vendor credits up to ' + asOf },
    { key: 'last_bill', label: 'Last bill', type: 'date' }];
  var totals = mixed ? null : totalsOf(shown, ['bills', 'billed', 'paid', 'open_balance', 'overdue', 'credits']);
  function down(kind) { save(kind, props, 'Purchases — Vendors', [sectionOf('Vendors', cols, shown, totals, ['Open balances as of ' + asOf + '.'])], props.notes); }
  return <div>
    <div style={S.bar}>
      <SearchBox theme={props.theme} value={find} onChange={setFind} placeholder="Search vendor" />
      <CurrencyPick theme={props.theme} list={curs} value={cur} onChange={setCur} />
      <Spacer />
      <DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>{'Click a vendor to see the vendor statement. Open balances are as of ' + asOf + '.'}</div>
    <DataTable theme={props.theme} columns={cols} rows={shown} totals={totals} onRowClick={function (r) { props.onPick({ vendor: r.vendor, currency: r.currency || 'USD' }); }}
      rowKey={function (r) { return keyName(r.vendor) + '|' + (r.currency || 'USD'); }} empty="No vendors with bills, payments or balances in this period." />
    <TotalsHint theme={props.theme} mixed={mixed} />
  </div>;
}

// ── Vendor statement (one vendor, one currency)
function StatementTab(props) {
  var S = styles(props.theme);
  var pick = props.pick || {};
  var [ans, setAns] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState(false);
  var req = useRef(0);
  var options = useMemo(function () {
    var seen = {}; var out = [];
    (props.vendors || []).forEach(function (v) { var k = keyName(v.vendor); if (!k || seen[k]) { return; } seen[k] = 1; out.push(v.vendor); });
    return out.sort(function (a, b) { return String(a).localeCompare(String(b)); });
  }, [props.vendors]);
  useEffect(function () {
    req.current += 1; var my = req.current;
    setAns(null); setErr('');
    if (!pick.vendor) { setBusy(false); return function () { req.current += 1; }; }
    setBusy(true);
    portalCall({ action: 'vendor_statement', company: props.company, vendor: pick.vendor, from: props.from, to: props.to, currency: pick.currency || '' }).then(function (j) {
      if (my !== req.current) { return; }
      setBusy(false);
      if (j && j.ok) { setAns(j); } else { setErr((j && j.error) || 'The statement could not be read. Try again.'); }
    });
    return function () { req.current += 1; };
  }, [props.company, props.from, props.to, pick.vendor, pick.currency]);

  var lines = (ans && ans.lines) || [];
  var rows = ans ? [{ date: ans.from, type: '', ref: '', description: 'Opening balance', billed: null, paid: null, balance: ans.opening }].concat(lines) : [];
  var cols = [{ key: 'date', label: 'Date', type: 'date', sortable: false }, { key: 'type', label: 'Type', sortable: false }, { key: 'ref', label: 'Reference', sortable: false },
    { key: 'description', label: 'Description', sortable: false }, { key: 'billed', label: 'Billed', type: 'money', sortable: false },
    { key: 'paid', label: 'Paid', type: 'money', sortable: false }, { key: 'balance', label: 'Balance', type: 'money', sortable: false }];
  var totals = ans ? { date: 'Total · closing balance', billed: sumOf(lines, 'billed'), paid: sumOf(lines, 'paid'), balance: ans.closing } : null;
  var picked = options.filter(function (o) { return keyName(o) === keyName(pick.vendor); })[0] || '';
  function down(kind) {
    if (!ans) { return; }
    var title = 'Vendor statement — ' + (ans.vendor || '');
    props.onError('');
    runDownload(kind, docFor(props.company, title, ans.from, ans.to, [sectionOf(title + ' (' + (ans.currency || 'USD') + ')', cols, rows, totals, [ans.note])], []), props.onError);
  }
  return <div>
    <div style={S.bar}>
      <select value={picked || pick.vendor || ''} aria-label="Vendor" style={Object.assign({}, S.ctl, { minWidth: 260 })}
        onChange={function (e) { props.onPick(e.target.value ? { vendor: e.target.value, currency: '' } : null); }}>
        <option value="">Pick a vendor…</option>
        {!picked && pick.vendor && <option value={pick.vendor}>{pick.vendor}</option>}
        {options.map(function (o) { return <option key={o} value={o}>{o}</option>; })}
      </select>
      {ans && (ans.currencies || []).length > 1 && <CurrencyPick theme={props.theme} all={false} list={ans.currencies} value={ans.currency}
        onChange={function (c) { props.onPick({ vendor: pick.vendor, currency: c }); }} />}
      <Spacer />
      <DownloadButtons theme={props.theme} disabled={!ans} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    {!pick.vendor && <div style={S.dim}>Pick a vendor to see the statement for this period (or click a vendor on the Vendors tab).</div>}
    {busy && <div style={S.dim}>Loading…</div>}
    {err && <Notice theme={props.theme} kind="gap">{err}</Notice>}
    {ans && <div>
      <Facts theme={props.theme} rows={[['Vendor', ans.vendor], ['Currency', ans.currency || 'USD'], ['Period', ans.from + ' to ' + ans.to],
        ['Opening balance', money(ans.opening)], ['Closing balance', money(ans.closing)]]} />
      <DataTable theme={props.theme} columns={cols} rows={rows} totals={totals} rowKey={function (r, i) { return i; }} empty="Nothing for this vendor in this period." />
      {ans.note && <div style={Object.assign({}, S.dim, { marginTop: 6 })}>{ans.note}</div>}
    </div>}
  </div>;
}

// ── Vendor credits
function CreditsTab(props) {
  var S = styles(props.theme);
  var [find, setFind] = useState('');
  var [chip, setChip] = useState('all');
  var all = useMemo(function () { return (props.rows || []).map(function (r) { return Object.assign({}, r, { status_words: statusWords(r.status), document_words: r.has_document ? 'Yes' : '' }); }); }, [props.rows]);
  var base = all.filter(function (r) { return textMatch(r, find, ['number', 'vendor', 'category', 'reason']); });
  var shown = chip === 'all' ? base : base.filter(function (r) { return r.status === chip; });
  var counted = chip === 'void' ? shown : shown.filter(function (r) { return r.status !== 'void'; });
  var mixed = currenciesOf(shown).length > 1;
  var totals = mixed ? null : totalsOf(counted, ['amount']);
  var anyVoidReason = all.some(function (r) { return filled(r.void_reason); });
  var cols = [{ key: 'number', label: 'Number' }, { key: 'vendor', label: 'Vendor' }, { key: 'date', label: 'Date', type: 'date' }];
  if (currenciesOf(all).length > 1) { cols.push({ key: 'currency', label: 'Currency' }); }
  cols = cols.concat([{ key: 'amount', label: 'Amount', type: 'money' }, { key: 'category', label: 'Category' }, { key: 'reason', label: 'Reason' },
    { key: 'status_words', label: 'Status', render: function (r) { return <Status theme={props.theme} value={r.status} />; } }]);
  if (anyVoidReason) { cols.push({ key: 'void_reason', label: 'Void reason' }); }
  cols.push({ key: 'document_words', label: 'Document', render: function (r) {
    return r.has_document ? <FileButtons theme={props.theme} company={props.company} file={{ kind: 'credit', id: r.id, which: 'main' }} canOpen={props.canOpenFiles} /> : '';
  } });
  var CHIPS = [['all', 'All'], ['active', 'Active'], ['void', 'Void']];
  var leftOut = counted.length < shown.length ? 'Totals leave out void credits.' : '';
  function down(kind) { save(kind, props, 'Purchases — Vendor credits', [sectionOf('Vendor credits', cols, shown, totals, leftOut && totals ? [leftOut] : [])], props.notes); }
  return <div>
    <div style={S.bar}>
      <SearchBox theme={props.theme} value={find} onChange={setFind} placeholder="Search number, vendor, category or reason" />
      <Chips theme={props.theme} label="Credit status" value={chip} onChange={setChip} options={CHIPS.map(function (c) { return [c[0], c[1], c[0] === 'all' ? base.length : base.filter(function (r) { return r.status === c[0]; }).length]; })} />
      <Spacer />
      <DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    <DataTable theme={props.theme} columns={cols} rows={shown} totals={totals} empty="No vendor credits in this period." />
    <TotalsHint theme={props.theme} mixed={mixed} leftOut={leftOut} />
  </div>;
}

// ── Payments & wires
function PaymentsTab(props) {
  var S = styles(props.theme);
  var [find, setFind] = useState('');
  var [acct, setAcct] = useState('');
  var [method, setMethod] = useState('');
  var [openRow, setOpenRow] = useState(null);
  var all = useMemo(function () { return (props.rows || []).map(payRow); }, [props.rows]);
  function distinct(key) { var out = []; all.forEach(function (r) { var v = r[key] || ''; if (v && out.indexOf(v) < 0) { out.push(v); } }); return out.sort(); }
  var accounts = distinct('account_words');
  var methods = distinct('method');
  var shown = all.filter(function (r) {
    return textMatch(r, find, ['vendor', 'bill', 'wire_words', 'account_words', 'method']) && (!acct || r.account_words === acct) && (!method || r.method === method);
  });
  var live = shown.filter(function (r) { return !r.voided; });
  var totals = totalsOf(live, ['amount']);
  var cols = payColumns(props.theme, true);
  var leftOut = live.length < shown.length ? 'Void payments are struck through and not counted in the total.' : '';
  function down(kind) {
    var title = 'Purchases — Payments and wires' + (acct ? ' — ' + acct : '') + (method ? ' — ' + method : '');
    save(kind, props, title, [sectionOf('Payments and wires', cols, shown, totals, leftOut ? [leftOut] : [])], props.notes);
  }
  return <div>
    <div style={S.bar}>
      <SearchBox theme={props.theme} value={find} onChange={setFind} placeholder="Search vendor, bill or wire" />
      <select value={acct} onChange={function (e) { setAcct(e.target.value); }} aria-label="From account" style={S.ctl}>
        <option value="">Every account</option>
        {accounts.map(function (a) { return <option key={a} value={a}>{a}</option>; })}
      </select>
      <select value={method} onChange={function (e) { setMethod(e.target.value); }} aria-label="Method" style={S.ctl}>
        <option value="">Every method</option>
        {methods.map(function (m) { return <option key={m} value={m}>{m}</option>; })}
      </select>
      <Spacer />
      <DownloadButtons theme={props.theme} onExcel={function () { down('excel'); }} onPdf={function () { down('pdf'); }} />
    </div>
    <div style={Object.assign({}, S.dim, { marginBottom: 6 })}>Payments dated in the period. Click a payment to open its bill.</div>
    {openRow && <BillDetail key={openRow.id} theme={props.theme} company={props.company} id={openRow.id} number={openRow.number} canOpenFiles={props.canOpenFiles} onClose={function () { setOpenRow(null); }} />}
    <DataTable theme={props.theme} columns={cols} rows={shown} totals={totals} selectedKey={openRow ? openRow.key : null}
      onRowClick={function (r) { if (r.bill_id) { setOpenRow({ key: r.id, id: r.bill_id, number: r.bill }); } }} empty="No payments in this period." />
    <TotalsHint theme={props.theme} leftOut={leftOut} />
  </div>;
}

export default function PortalPurchases(props) {
  var company = props.company; var from = props.from; var to = props.to;
  var S = styles(props.theme);
  var flags = (props.scope && props.scope.companies && props.scope.companies[company]) || {};
  var allowed = flags.purchases === true;
  var canOpenFiles = flags.documents === true || flags.purchases === true; // a bill's own files open from Purchases (the server checks each file)
  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState(false);
  var [tab, setTab] = useState('bills');
  var [pick, setPick] = useState(null);
  var [dlErr, setDlErr] = useState('');
  var req = useRef(0);

  useEffect(function () {
    req.current += 1; var my = req.current;
    setRes(null); setErr(''); setDlErr('');
    if (!allowed || !company) { setBusy(false); return function () { req.current += 1; }; }
    setBusy(true);
    portalCall({ action: 'purchases', company: company, from: from, to: to }).then(function (j) {
      if (my !== req.current) { return; }
      setBusy(false);
      if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'The purchases could not be read. Try again.'); }
    });
    return function () { req.current += 1; };
  }, [company, from, to, allowed]);
  useEffect(function () { setPick(null); }, [company]);
  var refresh = usePortalListRefresh({ action: 'purchases', company, from, to }, allowed,
    busy, req, portalCall, setRes, setErr);

  var short = PORTAL_SHORT[company] || company || 'this company';
  if (!allowed) {
    return <div style={S.wrap}><div style={{ color: S.T.dim, fontSize: 13, padding: '8px 0' }}>{'Not switched on for this company. Purchases for ' + short + ' is not switched on for you; the super admin switches it on in Settings.'}</div></div>;
  }
  var notes = (res && res.notes) || [];
  var kind = res ? res.kind : null;
  var current = TABS.some(function (t) { return t[0] === tab; }) ? tab : 'bills';
  var tp = { theme: props.theme, company: company, from: (res && res.from) || from, to: (res && res.to) || to, asOf: res && res.as_of, notes: notes, onError: setDlErr, canOpenFiles: canOpenFiles };

  return <div style={S.wrap}>
    <button type="button" style={S.btn} onClick={refresh.manual} disabled={refresh.disabled}>{refresh.refreshing ? 'Refreshing…' : 'Refresh'}</button>
    {err && <Notice theme={props.theme} kind="gap">{err}</Notice>}
    {(busy || (!res && !err)) && <div style={Object.assign({}, S.dim, { padding: '8px 0' })}>Loading…</div>}
    {res && kind !== 'ktc' && <Notice theme={props.theme}>{notes.length ? notes.map(function (n, i) { return <div key={i}>{n}</div>; }) : 'No vendor bills are kept in the Hub for ' + short + '.'}</Notice>}
    {res && kind === 'ktc' && <div>
      <Tabs theme={props.theme} tabs={TABS} value={current} onChange={function (k) { setDlErr(''); setTab(k); }} />
      {res.payroll_hidden === true && <div style={Object.assign({}, S.dim, { margin: '0 0 4px' })}>Payroll bills are not shown to you.</div>}
      <NoteLines theme={props.theme} notes={notes} />
      {dlErr && <Notice theme={props.theme} kind="gap">{dlErr}</Notice>}
      {current === 'bills' && <BillsTab {...tp} rows={res.bills} />}
      {current === 'vendors' && <VendorsTab {...tp} rows={res.vendors} onPick={function (p) { setPick(p); setTab('statement'); }} />}
      {current === 'statement' && <StatementTab {...tp} vendors={res.vendors} pick={pick} onPick={setPick} />}
      {current === 'credits' && <CreditsTab {...tp} rows={res.credits} />}
      {current === 'payments' && <PaymentsTab {...tp} rows={res.payments} />}
    </div>}
  </div>;
}
