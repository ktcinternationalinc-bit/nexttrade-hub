'use client';
// v55.83-QC — 📄 Import statement CSV (Max, Nov 7 11:52: "do we have a manual
// importer of csv if plaid is not working"). Plaid's M&T link delivered ONE
// transaction across four links — this is the guaranteed route: download the
// CSV from the bank's own online banking, upload it here, map the columns
// once, and every row flows into the SAME pipeline as a Plaid transaction
// (categories, rules, matching, transfers, Wave, tax reports).
//
// The file is parsed IN THE BROWSER (no upload of the raw file); only clean
// rows go to the server, which dedupes against everything already stored —
// re-importing the same file adds nothing, overlap with Plaid is skipped.
import { COMPANIES } from '../lib/companies'; // v55.83-TW
import React, { useState } from 'react';
import { readTransactionBatch, pdfState, importTransactionBatch, chunksByDate, markTwoPayments } from '../lib/transaction-pdf-batch';
import { targetForStatement, accountInFileName, bankChoices, bankNameKey } from '../lib/bank-sections'; // v55.83-AIV — the file finds its own account
import { hubFetch } from '../lib/hub-fetch'; // v55.83-WQ — every accounting call carries the signed-in person's token
import { readPdfPagesInBrowser } from '../lib/pdf-statement-browser';
import { readTransactionStatement } from '../lib/transaction-statement-reader';

function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

// Small CSV parser — quotes, escaped quotes, CRLF. No dependency.
export function parseCsv(text) {
  var rows = []; var row = []; var cur = ''; var inQ = false;
  var s = String(text || '');
  for (var i = 0; i < s.length; i++) {
    var ch = s[i];
    if (inQ) {
      if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else { inQ = false; } }
      else { cur += ch; }
    } else if (ch === '"') { inQ = true; }
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') { i++; }
      row.push(cur); cur = '';
      if (row.length > 1 || (row.length === 1 && row[0].trim() !== '')) { rows.push(row); }
      row = [];
    } else { cur += ch; }
    if (rows.length > 25000) { break; }
  }
  if (cur !== '' || row.length) { row.push(cur); if (row.length > 1 || row[0].trim() !== '') { rows.push(row); } }
  return rows;
}

// US bank statements: MM/DD/YYYY, M/D/YY, or already YYYY-MM-DD. Returns
// YYYY-MM-DD or null — never guesses day-first (US banks are month-first).
export function parseUsDate(x) {
  var v = String(x || '').trim();
  var m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) { return m[1] + '-' + m[2] + '-' + m[3]; }
  m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    var mo = Number(m[1]); var dy = Number(m[2]); var yr = Number(m[3]);
    if (yr < 100) { yr += 2000; }
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31 && yr >= 2000 && yr <= 2100) {
      return String(yr) + '-' + ('0' + mo).slice(-2) + '-' + ('0' + dy).slice(-2);
    }
  }
  return null;
}

// "$1,234.56", "(1,234.56)" = negative, "-15.00". Returns Number or null.
export function parseMoney(x) {
  var v = String(x == null ? '' : x).trim();
  if (!v) { return null; }
  var neg = /^\(.*\)$/.test(v);
  v = v.replace(/[(),$\s]/g, '');
  if (v === '' || v === '-') { return null; }
  var n = Number(v);
  if (!isFinite(n)) { return null; }
  return neg ? -Math.abs(n) : n;
}

// v55.83-RC (Max, Nov 8 13:59: "when you do an import for a bank you need to
// include the transaction description") — the CANDIDATE order decides, not the
// column order: a Chase file starts with "Details" (DEBIT/CREDIT) before
// "Description", and the old loop took "Details". An exact header name wins
// first, then the first header containing the best candidate.
function guessCol(headers, cands, avoid) {
  var hs = headers.map(function (h0) { return String(h0 || '').toLowerCase().trim(); });
  var skip = function (i0) { return (avoid || []).indexOf(i0) >= 0; };
  for (var j = 0; j < cands.length; j++) { for (var i = 0; i < hs.length; i++) { if (!skip(i) && hs[i] === cands[j]) { return i; } } }
  for (var j2 = 0; j2 < cands.length; j2++) { for (var i2 = 0; i2 < hs.length; i2++) { if (!skip(i2) && hs[i2].indexOf(cands[j2]) >= 0) { return i2; } } }
  return -1;
}

export default function StatementImport(props) {
  var COMPANY_LIST = [COMPANIES.ktc, COMPANIES.nextrade, COMPANIES.rtm]; // v55.83-TW — the account form always asks which company
  var userProfile = props.userProfile;
  var canUse = props.canUse === true;
  var s1 = useState(!!props.defaultOpen); var open = s1[0]; var setOpen = s1[1];
  var s2 = useState(null); var parsed = s2[0]; var setParsed = s2[1]; // {headers, rows}
  var s3 = useState(null); var map = s3[0]; var setMap = s3[1];       // {dateCol, descCol, mode, amountCol, debitCol, creditCol, negIsOut}
  var s4 = useState([]); var targets = s4[0]; var setTargets = s4[1];
  var s5 = useState(''); var target = s5[0]; var setTargetId = s5[1];
  var s6 = useState(false); var busy = s6[0]; var setBusy = s6[1];
  var s7 = useState(null); var result = s7[0]; var setResult = s7[1];
  var s8 = useState(''); var err = s8[0]; var setErr = s8[1];
  var s9 = useState(null); var newAcct = s9[0]; var setNewAcct = s9[1]; // v55.83-QS — {institution, name, mask} while adding a manual account
  var s10 = useState(false); var reading = s10[0]; var setReading = s10[1];
  var selectedAccount = targets.find(function (account) { return account.plaid_account_id === target; });
  const [autoPick, setAutoPick] = useState(null); // v55.83-AIV — { id }: the account read from the name of a CSV file
  const [otherBank, setOtherBank] = useState(false); // the bank of a new account is typed, not picked from the buttons
  const [items, setItems] = useState([]);
  const [progress, setProgress] = useState('');
  const [preview, setPreview] = useState(null);
  const [locked, setLocked] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const stopped = React.useRef(false);
  const running = React.useRef(false);
  const pauseRequested = React.useRef(false);
  const [paused, setPaused] = useState(false);
  function pauseBatch(value) {
    pauseRequested.current = value;
    setPaused(value);
  }
  const halt = () => stopped.current || pauseRequested.current;
  const working = (busy && locked) || (reading && !!progress);
  React.useEffect(() => {
    if (!working) return;
    props.onRunningChange?.(true);
    const warn = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      props.onRunningChange?.(false);
    };
  }, [working, props.onRunningChange]);
  React.useEffect(function () {
    stopped.current = false;
    if (props.defaultOpen && canUse) openPanel();
    return function () { stopped.current = true; };
  }, [props.defaultOpen, canUse]);

  function resetFiles() {
    pauseBatch(false);
    setResult(null); setErr(''); setParsed(null); setMap(null);
    setItems([]); setPreview(null); setProgress(''); setLocked(false); setAutoPick(null);
  }
  function setTarget(id) {
    setTargetId(id); setResult(null); setErr('');
    setItems(prev => prev.map(item => ({ ...item, confirmed: false })));
  }
  function patchItem(id, values) {
    if (!stopped.current) setItems(prev => prev.map(item => item.id === id ? { ...item, ...values } : item));
  }
  // v55.83-AIV (Max, 23 Dec: "if I manually enter any type of statements, it should know to put it in under that grouping") — each PDF
  // goes to the account printed on it; the account picked above counts when its last four agree, or when the PDF shows none.
  const accountOf = item => {
    const own = item.mask ? targetForStatement(targets, { mask: item.mask, bank: item.bank }) : null;
    const fits = selectedAccount && String(selectedAccount.mask) === item.mask && (!item.bank || bankNameKey(selectedAccount.institution) === bankNameKey(item.bank));
    return fits ? selectedAccount : own || selectedAccount;
  };
  const accountName = a => a ? a.institution + ' · ' + a.name + (a.mask ? ' ··' + a.mask : '') : '';
  const ready = items.filter(item => pdfState(item, accountOf(item)) === 'Ready');
  const pending = ready.reduce((sum, item) => sum + item.chunks.slice(item.next).reduce((n, ch) => n + ch.length, 0), 0);
  const total = field => items.reduce((n, item) => n + item[field], 0);
  const saved = items.filter(item => item.done).length;
  const quiet = items.filter(item => pdfState(item, accountOf(item)) === 'No activity').length;
  const toChoose = items.filter(item => !item.error && !item.noActivity && !item.done);
  const unready = items.length - ready.length - saved - quiet;
  const noHome = loadingAccounts ? null : toChoose.filter(item => item.mask && !targets.some(a => String(a.mask) === item.mask))[0]; // its account is not in the Hub yet
  const missing = noHome ? { bank: noHome.bank, mask: noHome.mask, pnc: !!noHome.pncChecking } : null;
  const usedAccounts = Array.from(new Set(items.filter(item => item.done || item.next > 0).map(item => (accountOf(item) || {}).plaid_account_id).filter(Boolean)));
  const landed = usedAccounts.length === 1 ? usedAccounts[0] : usedAccounts.length ? 'all' : target;
  const failed = ready.some(item => item.failure);
  // v55.83-AIV — a line that waits for "Same payment" / "Two payments" is not saved. Nobody leaves it behind without knowing.
  const waiting = items.reduce((n, item) => n + (item.toCheck || []).length, 0) + ((result && result.to_check) || []).length;
  const mayLeave = () => !waiting || window.confirm((waiting === 1 ? '1 line still needs your answer. It is' : waiting + ' lines still need your answer. They are') + ' NOT saved in the Hub.\n\nPress Cancel to go back and answer, or OK to leave ' + (waiting === 1 ? 'it' : 'them') + ' out. Uploading the same statement again asks you again.');
  React.useEffect(() => {
    if (!waiting) return;
    const warn = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [waiting > 0]);
  async function importPdfs() {
    if (running.current || busy || reading || newAcct || !ready.length) return;
    running.current = true;
    pauseBatch(false);
    setBusy(true); setLocked(true); setErr('');
    try {
      await importTransactionBatch(items, accountOf, api, item => patchItem(item.id, item), halt);
    } catch {
      setErr('The import stopped. Verify the results below before retrying.');
    } finally {
      running.current = false;
      if (!stopped.current) {
        setBusy(false);
        if (props.onImported) props.onImported(target);
      }
    }
  }

  // v55.83-AIV — a person answered "same payment" (nothing to save) or "two payments" (its dates go again with that line marked)
  async function answerLine(line, two, rows, accountId, format, last4) {
    if (!two) return { ok: true, imported: 0, to_check: null };
    return api({ action: 'import_rows', target_plaid_account_id: accountId, source_format: format, statement_account_last4: last4 || '', rows: markTwoPayments(rows, line) });
  }
  // what is still open after an answer: the server asks again only about the lines of that group nobody has answered
  function stillOpen(list, line, reply) {
    const rest = list.filter(x => x !== line);
    if (!reply.to_check) return rest;
    const same = (a, b) => a.date === b.date && a.name === b.name && a.amount_abs === b.amount_abs && a.direction === b.direction;
    const again = reply.to_check.slice();
    return rest.filter(x => { if (x.chunk !== line.chunk) return true; const i = again.findIndex(y => same(x, y)); if (i < 0) return false; again.splice(i, 1); return true; });
  }
  async function answerPdf(item, line, two) {
    if (running.current || busy) return;
    running.current = true; setBusy(true); setErr('');
    try {
      const j = await answerLine(line, two, item.chunks[line.chunk], (accountOf(item) || {}).plaid_account_id, 'pdf', item.mask);
      if (!j.ok) { setErr(j.error || 'This answer was not saved. Press the button again.'); return; }
      patchItem(item.id, { toCheck: stillOpen(item.toCheck, line, j), imported: item.imported + (j.imported || 0), samePaid: (item.samePaid || 0) + (two ? 0 : 1) });
      if (two && props.onImported) props.onImported(target);
    } catch { setErr('This answer was not saved. Check the connection and press the button again.'); }
    finally { running.current = false; if (!stopped.current) setBusy(false); }
  }
  async function answerCsv(line, two) {
    if (running.current || busy) return;
    running.current = true; setBusy(true); setErr('');
    try {
      const j = await answerLine(line, two, result.chunks[line.chunk], target, 'csv', '');
      if (!j.ok) { setErr(j.error || 'This answer was not saved. Press the button again.'); return; }
      setResult(r => ({ ...r, to_check: stillOpen(r.to_check, line, j), imported: r.imported + (j.imported || 0), same_paid: (r.same_paid || 0) + (two ? 0 : 1) }));
      if (two && props.onImported) props.onImported(target);
    } catch { setErr('This answer was not saved. Check the connection and press the button again.'); }
    finally { running.current = false; if (!stopped.current) setBusy(false); }
  }

  function api(payload) {
    return hubFetch('/api/accounting/statement-import', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ user_id: userProfile && userProfile.id, company_scope: props.companyId }, payload)) })
      .then(async function (r) { return { ...await r.json(), httpStatus: r.status }; });
  }
  // v55.83-QS (Max, Nov 8 01:00): add a bank Plaid can't connect (PNC) as a
  // MANUAL account, then import its CSV. Same bank + same last-4 later via
  // Plaid is recognized as the same account — nothing doubles either way.
  function createManual() {
    if (!newAcct || busy || locked || loadingAccounts) { return; }
    setBusy(true); setErr('');
    api({ action: 'create_manual_account', institution: newAcct.institution, name: newAcct.name, mask: newAcct.mask, wave_business_id: newAcct.company, account_type: newAcct.card ? 'credit' : 'bank' }).then(function (j) {
      if (j && j.ok && j.account) {
        var a = j.account;
        setTargets(function (prev) {
          var has = (prev || []).some(function (p) { return p.plaid_account_id === a.plaid_account_id; });
          return has ? prev : (prev || []).concat([{ plaid_account_id: a.plaid_account_id, name: a.name, mask: a.mask, institution: a.institution || newAcct.institution, connection_status: 'manual', wave_business_id: newAcct.company || null }]);
        });
        setTarget(a.plaid_account_id); setNewAcct(null); setOtherBank(false);
        setResult(null); setErr('');
        if (j.existing) { setErr('ℹ ' + (j.note || 'That account already exists — selected it.')); }
      } else { setErr((j && j.error) || 'Could not add the account.'); }
    }).catch(function () { setErr('Account creation could not be confirmed. Check the account list before retrying.'); })
      .finally(function () { setBusy(false); });
  }
  // v55.83-AIV — the form opens with what the statement says: its bank and its last four digits
  function startNewAccount(m) {
    var hit = m && m.bank ? bankChoices(targets).filter(function (b) { return bankNameKey(b) === bankNameKey(m.bank); })[0] : '';
    setOtherBank(!!(m && m.bank && !hit));
    setNewAcct({ institution: hit || (m && m.bank) || '', name: m && m.pnc ? 'Business Checking' : '', mask: (m && m.mask) || '', company: props.companyId || '', card: false });
  }
  function openPanel() {
    setOpen(true); setErr(''); setResult(null); setLoadingAccounts(true);
    api({ action: 'targets' }).then(function (j) {
      if (j && j.ok) {
        var eligible = (j.accounts || []).filter(function (a) { return !props.companyId || a.wave_business_id === props.companyId; });
        setTargets(eligible);
        setTargetId(function (current) { return eligible.some(function (a) { return a.plaid_account_id === current; }) ? current : ''; });
      }
      else { setErr((j && j.error) || 'Could not load the account list.'); }
    }).catch(function () { setErr('Could not load accounts. Close and reopen the importer.'); })
      .finally(function () { setLoadingAccounts(false); });
  }
  async function onFile(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length || busy || reading) return;
    e.target.value = '';
    setErr('');
    const isPdf = file => /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    if (files.length > 25) { setErr('Select up to 25 PDFs at once. Import the remaining statements in another group.'); return; }
    if (files.length > 1 && !files.every(isPdf)) { setErr('Select PDFs together or one CSV separately.'); return; }
    if (!mayLeave()) return;
    resetFiles(); setReading(true);
    var f = files[0];
    if (isPdf(f)) {
      try {
        const batch = await readTransactionBatch(files,
          file => file.arrayBuffer().then(readPdfPagesInBrowser).then(readTransactionStatement),
          (i, name) => setProgress('Reading PDF ' + i + ' of ' + files.length + ' · ' + name),
          halt);
        if (!stopped.current) {
          setItems(batch);
          // v55.83-AIV — one account in all the PDFs: it is picked in the list too
          const found = Array.from(new Set(batch.filter(item => item.mask).map(item => (targetForStatement(targets, { mask: item.mask, bank: item.bank }) || {}).plaid_account_id || '')));
          if (found.length === 1 && found[0]) setTargetId(found[0]);
        }
      } finally {
        if (!stopped.current) { setProgress(''); setReading(false); }
      }
      return;
    }
    var rd = new FileReader();
    rd.onerror = function () { setReading(false); setErr('Could not read this CSV.'); };
    rd.onload = function () {
      setReading(false);
      var rows = parseCsv(String(rd.result || ''));
      if (rows.length < 2) { setErr('That file has no data rows.'); return; }
      var headers = rows[0];
      // date: the FIRST date column, exactly as before — a re-import must land on the same dates or it would not recognise its own lines
      var dateCol = -1; headers.forEach(function (h1, i1) { if (dateCol < 0 && String(h1 || '').toLowerCase().indexOf('date') >= 0) { dateCol = i1; } });
      var descCol = guessCol(headers, ['description', 'transaction description', 'payee', 'merchant', 'narrative', 'name', 'memo', 'transaction details', 'details', 'detail', 'transaction']);
      var memoCol = guessCol(headers, ['memo', 'notes', 'note', 'additional info', 'reference'], [descCol]);
      var amountCol = guessCol(headers, ['amount']);
      var debitCol = guessCol(headers, ['debit', 'withdrawal', 'money out']);
      var creditCol = guessCol(headers, ['credit', 'deposit', 'money in']);
      var checkCol = guessCol(headers, ['check', 'cheque']);
      var mode = (debitCol >= 0 && creditCol >= 0 && amountCol < 0) ? 'debitcredit' : 'single';
      // v55.83-AIV — a CSV has no heading of its own; many banks put the bank and the last four in the file's name
      var named = accountInFileName(f.name, targets);
      var home = named && targetForStatement(targets, named);
      if (home && !target) { setTargetId(home.plaid_account_id); setAutoPick({ id: home.plaid_account_id }); }
      setParsed({ headers: headers, rows: rows.slice(1), fileName: f.name });
      setMap({ dateCol: dateCol, descCol: descCol, memoCol: memoCol, mode: mode, amountCol: amountCol, debitCol: debitCol, creditCol: creditCol, checkCol: checkCol, negIsOut: true });
    };
    rd.readAsText(f);
  }
  // One place turns a CSV row into {date, name, direction, amount_abs} or null.
  function normalize(r0) {
    if (!map) { return null; }
    var dt = parseUsDate(r0[map.dateCol]);
    if (!dt) { return null; }
    var nm = String(r0[map.descCol] || '').trim();
    // v55.83-RC — a separate memo column rides along ("PSEG · Bill pay 1234")
    var memo = map.memoCol >= 0 && map.memoCol !== map.descCol ? String(r0[map.memoCol] || '').trim() : '';
    if (memo && nm.toLowerCase().indexOf(memo.toLowerCase()) < 0) { nm = nm ? nm + ' · ' + memo : memo; }
    var dir = null; var amt = null;
    if (map.mode === 'debitcredit') {
      var dn = parseMoney(r0[map.debitCol]); var cn = parseMoney(r0[map.creditCol]);
      if (dn != null && Math.abs(dn) > 0) { dir = 'out'; amt = Math.abs(dn); }
      else if (cn != null && Math.abs(cn) > 0) { dir = 'in'; amt = Math.abs(cn); }
    } else {
      var n = parseMoney(r0[map.amountCol]);
      if (n == null || n === 0) { return null; }
      var outIsNeg = map.negIsOut !== false;
      dir = (n < 0) === outIsNeg ? 'out' : 'in';
      amt = Math.abs(n);
    }
    if (!dir || !(amt > 0)) { return null; }
    // alts = the line's OTHER text cells: on a re-import the server repairs a
    // line an earlier import stored with one of these (e.g. "DEBIT") instead of
    // its description — same line only, never a different payee.
    var alts = [];
    r0.forEach(function (c0, ci) { if (ci !== map.descCol && ci !== map.dateCol && ci !== map.amountCol && ci !== map.debitCol && ci !== map.creditCol) { var v0 = String(c0 || '').trim(); if (v0 && v0.length <= 120) { alts.push(v0); } } });
    return { date: dt, name: nm || '(no description)', direction: dir, amount_abs: Math.round(amt * 100) / 100, alts: alts,
      check_number: map.checkCol >= 0 ? String(r0[map.checkCol] || '').trim() : '' };
  }
  function normalizedAll() {
    var out = []; var badN = 0;
    ((parsed && parsed.rows) || []).forEach(function (r0) { var n = normalize(r0); if (n) { out.push(n); } else { badN++; } });
    return { rows: out, bad: badN };
  }
  function doImport() {
    if (busy || reading || newAcct) { return; }
    if (!target) { setErr('Pick which account these rows belong to.'); return; }

    var all = normalizedAll();
    if (!all.rows.length) { setErr('No readable rows with the current column mapping — fix the dropdowns.'); return; }
    setBusy(true); setErr(''); setResult(null);
    // v55.83-AIV — the lines of one day always go together: split over two requests, the second of two equal payments of that day looked
    // like one the Hub already had, and was left out
    var chunks = chunksByDate(all.rows);
    if (!chunks) { setBusy(false); setErr('More than 2,000 lines on one date. Split this file by date and import the parts.'); return; }
    var agg = { chunks: chunks, to_check: [], one_day: 0, count: all.rows.length, imported: 0, skipped_existing: 0, descriptions_updated: 0, skipped_bad: all.bad, from: null, to: null, dup_removed: 0, dup_review: 0 };
    var chain = Promise.resolve(true);
    chunks.forEach(function (ch, chI) {
      chain = chain.then(function (okSoFar) {
        if (!okSoFar) { return false; }
        return api({ action: 'import_rows', target_plaid_account_id: target, rows: ch, source_format: 'csv' }).then(function (j) {
          if (!j || !j.ok) { setErr((j && j.error) || 'Import failed part-way — what already imported stays (re-running is safe: nothing duplicates).'); return false; }
          agg.one_day += j.skipped_one_day || 0; agg.to_check = agg.to_check.concat((j.to_check || []).map(function (l0) { return Object.assign({ chunk: chI }, l0); }));
          agg.imported += j.imported || 0; agg.skipped_existing += j.skipped_existing || 0; agg.descriptions_updated += j.descriptions_updated || 0; if (j.us_books === false) { agg.not_us = true; } agg.skipped_bad += j.skipped_bad || 0; agg.dup_removed += j.duplicates_removed || 0; agg.dup_review = j.duplicates_to_review || 0; /* v55.83-SU */
          if (j.window) { if (!agg.from || j.window.from < agg.from) { agg.from = j.window.from; } if (!agg.to || j.window.to > agg.to) { agg.to = j.window.to; } }
          return true;
        });
      });
    });
    chain.then(function (okAll) { if (okAll) { setResult(agg); if (props.onImported) props.onImported(target); } }).catch(function () {
      setErr('The import connection was interrupted. Review the account and retry the same file to import any remaining rows.');
    }).finally(function () { setBusy(false); });
  }

  if (!canUse) { return null; }
  if (!open) {
    return <div className="mt-3"><button onClick={openPanel} className="px-3 py-1.5 rounded-lg text-[11px] font-extrabold" style={{ background: '#0f766e', color: '#ffffff' }}
      title="Import a bank-exported statement PDF or CSV and preview the transactions before saving.">
      📄 Import transactions (PDFs or CSV)</button></div>;
  }
  var all = parsed ? normalizedAll() : { rows: [], bad: 0 };
  var sumIn = 0; var sumOut = 0; var minD = null; var maxD = null;
  all.rows.forEach(function (r0) { if (r0.direction === 'in') { sumIn += r0.amount_abs; } else { sumOut += r0.amount_abs; } if (!minD || r0.date < minD) { minD = r0.date; } if (!maxD || r0.date > maxD) { maxD = r0.date; } });
  var selStyle = { color: '#0f172a', background: '#ffffff' };
  function colSel(label, key) {
    return <label className="text-[10px] font-bold" style={{ color: '#334155' }}>{label}
      <select value={map[key]} onChange={function (e) { var m2 = Object.assign({}, map); m2[key] = Number(e.target.value); setMap(m2); }}
        className="ml-1 px-1 py-0.5 rounded border border-slate-300 text-[10px] nt-light" style={selStyle}>
        <option value={-1}>—</option>
        {parsed.headers.map(function (h, i) { return <option key={i} value={i}>{String(h).substring(0, 24) || ('col ' + (i + 1))}</option>; })}
      </select></label>;
  }
  return <div className="mt-3 rounded-xl p-3" style={{ background: '#ffffff', border: '1px solid #e2e8f0' }}>
    <div className="flex gap-2 items-center flex-wrap mb-2">
      <div className="text-sm font-extrabold" style={{ color: '#0f172a' }}>Import transactions{props.companyId && COMPANY_LIST.some(c => c.id === props.companyId) ? ' · ' + COMPANY_LIST.find(c => c.id === props.companyId).label : ''}</div>
      <div className="flex-1" />
      <button disabled={reading || busy} onClick={function () { if (!mayLeave()) return; resetFiles(); setNewAcct(null); setOpen(false); if (props.onClose) props.onClose(); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>✕ close</button>
    </div>
    <div className="text-sm mb-3" style={{ color: '#475569' }}>Choose up to 25 bank PDFs or one CSV. The Hub reads the bank and the last four digits on each statement and picks the account. Lines the Hub already has are left out. PDFs must have selectable text.</div>
    <div className="flex gap-2 items-center flex-wrap mb-2">
      <input type="file" multiple accept=".csv,text/csv,.pdf,application/pdf" aria-label="Bank statement PDF or CSV" disabled={reading || busy} onChange={onFile} className="text-sm max-w-full" style={{ color: '#334155' }} />
      <select aria-label="Destination account" value={target} disabled={busy || locked || loadingAccounts || !!newAcct} onChange={function (e) { if (mayLeave()) setTarget(e.target.value); }} className="px-2 py-2 max-w-full rounded-lg border border-slate-300 text-sm nt-light" style={selStyle}>
        <option value="">{loadingAccounts ? 'Loading accounts…' : 'Choose account…'}</option>
        {targets.map(function (a) { return <option key={a.plaid_account_id} value={a.plaid_account_id}>{a.institution} · {a.name}{a.mask ? ' •' + a.mask : ''}{a.connection_status === 'archived' ? ' (archived link)' : a.connection_status === 'manual' ? ' (manual)' : ''}</option>; })}
      </select>
      {!newAcct && !locked && <button disabled={busy || loadingAccounts} onClick={function () { startNewAccount(missing); }} title="An account the Hub does not have yet, or a bank Plaid can't connect? Add it here, then import its statements into it."
        className="px-2 py-1 rounded-lg text-sm font-bold" style={{ background: '#0f766e', color: '#ffffff' }}>➕ account not in the list (e.g. PNC)</button>}
    </div>
    {!newAcct && missing && !busy && !locked && <div role="status" className="mb-2 rounded-lg p-2 text-sm font-bold flex gap-2 items-center flex-wrap" style={{ background: '#fffbeb', border: '1px solid #b45309', color: '#78350f' }}>
      <span>{(missing.bank || 'The account') + ' ending in ' + missing.mask + ' is not in the Hub yet.'}</span>
      <button type="button" onClick={function () { startNewAccount(missing); }} className="px-3 py-2 rounded-lg text-sm font-bold" style={{ background: '#0f766e', color: '#ffffff' }}>Add this account</button>
    </div>}
    {!newAcct && parsed && autoPick && autoPick.id === target && <div role="status" className="mb-2 rounded-lg p-2 text-sm font-bold" style={{ background: '#ecfdf5', border: '1px solid #047857', color: '#064e3b' }}>
      Account picked from the file name: {accountName(selectedAccount)}. Pick another one above if that is wrong.</div>}
    {newAcct && <div className="flex gap-2 items-center flex-wrap mb-2 rounded-lg p-2" style={{ background: '#f0fdfa', border: '1px solid #99f6e4' }}>
      <span className="text-sm font-extrabold w-full" style={{ color: '#134e4a' }}>New account: which bank?</span>
      <div className="w-full flex gap-2 flex-wrap items-center" role="group" aria-label="Bank of the new account">
        {bankChoices(targets).map(function (b) { var on = !otherBank && bankNameKey(newAcct.institution) === bankNameKey(b); return <button key={b} type="button" aria-pressed={on} onClick={function () { setOtherBank(false); setNewAcct(Object.assign({}, newAcct, { institution: b })); }}
          className="px-3 py-2 rounded-lg text-sm font-bold" style={{ background: on ? '#0f766e' : '#ffffff', color: on ? '#ffffff' : '#134e4a', border: '1px solid #0f766e' }}>{b}</button>; })}
        <button type="button" aria-pressed={otherBank} onClick={function () { setOtherBank(true); setNewAcct(Object.assign({}, newAcct, { institution: '' })); }}
          className="px-3 py-2 rounded-lg text-sm font-bold" style={{ background: otherBank ? '#0f766e' : '#ffffff', color: otherBank ? '#ffffff' : '#134e4a', border: '1px solid #0f766e' }}>Another bank…</button>
        {otherBank && <input value={newAcct.institution} onChange={function (e) { setNewAcct(Object.assign({}, newAcct, { institution: e.target.value })); }} placeholder="Bank name" aria-label="Bank name" className="px-2 py-2 rounded border border-slate-300 text-sm nt-light" style={{ width: 170 }} />}
      </div>
      <input value={newAcct.name} onChange={function (e) { setNewAcct(Object.assign({}, newAcct, { name: e.target.value })); }} placeholder="Account name (e.g. Business Checking)" className="px-2 py-2 rounded border border-slate-300 text-sm nt-light" style={{ width: 260 }} />
      {/* v55.83-TW — which company the account belongs to (always picked, never assumed) and bank vs credit card */}
      {!props.companyId && <select value={newAcct.company || ''} onChange={function (e) { setNewAcct(Object.assign({}, newAcct, { company: e.target.value })); }} className="px-2 py-2 rounded border border-slate-300 text-sm nt-light"><option value="">Company…</option>{COMPANY_LIST.map(function (c) { return <option key={c.id} value={c.id}>{c.label}</option>; })}</select>}
      <select value={newAcct.card ? 'credit' : 'bank'} onChange={function (e) { setNewAcct(Object.assign({}, newAcct, { card: e.target.value === 'credit' })); }} className="px-2 py-2 rounded border border-slate-300 text-sm nt-light"><option value="bank">Bank account</option><option value="credit">Credit card</option></select>
      <input value={newAcct.mask} onChange={function (e) { setNewAcct(Object.assign({}, newAcct, { mask: e.target.value })); }} placeholder="Last 4 digits" maxLength={4} className="px-2 py-2 rounded border border-slate-300 text-sm nt-light" style={{ width: 120 }} />
      <button onClick={createManual} disabled={busy} className="px-3 py-2 rounded-lg text-sm font-extrabold" style={{ background: '#0f766e', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>Add account ✓</button>
      <button onClick={function () { setNewAcct(null); setOtherBank(false); }} className="px-3 py-2 rounded-lg text-sm font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>cancel</button>
      <div className="w-full text-xs" style={{ color: '#134e4a' }}>The Hub uses the bank name and last four digits to recognize this same account if you link it through Plaid later.</div>
    </div>}
    {parsed && map && <div className="flex gap-3 items-center flex-wrap mb-2 rounded-lg p-2" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
      {colSel('Date', 'dateCol')}
      {colSel('Description', 'descCol')}
      {colSel('+ Memo (optional)', 'memoCol')}
      <label className="text-[10px] font-bold" style={{ color: '#334155' }}>Amounts
        <select value={map.mode} onChange={function (e) { setMap(Object.assign({}, map, { mode: e.target.value })); }} className="ml-1 px-1 py-0.5 rounded border border-slate-300 text-[10px] nt-light" style={selStyle}>
          <option value="single">one amount column</option>
          <option value="debitcredit">separate debit / credit columns</option>
        </select></label>
      {map.mode === 'single' && colSel('Amount', 'amountCol')}
      {map.mode === 'single' && <label className="text-[10px] font-bold" style={{ color: '#334155' }}>
        <select value={map.negIsOut ? 'neg' : 'pos'} onChange={function (e) { setMap(Object.assign({}, map, { negIsOut: e.target.value === 'neg' })); }} className="px-1 py-0.5 rounded border border-slate-300 text-[10px] nt-light" style={selStyle}>
          <option value="neg">negative = money out (most banks)</option>
          <option value="pos">positive = money out</option>
        </select></label>}
      {map.mode === 'debitcredit' && colSel('Debit (out)', 'debitCol')}
      {map.mode === 'debitcredit' && colSel('Credit (in)', 'creditCol')}
      {colSel('Check # (optional)', 'checkCol')}
    </div>}
    {reading && <div role="status" className="mb-2 text-[11px]" style={{ color: '#334155' }}>{progress || 'Reading the statement…'}</div>}
    {working && <div role="status" className="mb-2 text-sm" style={{ color: '#334155' }}>
      <button type="button" disabled={paused} onClick={() => pauseBatch(true)} className="rounded px-3 py-1 font-bold mr-2" style={{ background: '#9f1239', color: '#fff' }}>
        {paused ? 'Stopping…' : 'Stop'}
      </button>
      {paused ? 'Finishing the current step. Saved transactions stay in the account.' : 'Keep this tab open until the batch finishes or you stop it.'}
    </div>}
    {paused && !working && !locked && <p role="status" style={{ color: '#334155' }}>Reading stopped. Only the PDFs already read are listed. Nothing has been saved.</p>}
    {items.length > 0 && <section aria-label="PDF transaction preview" style={{ color: '#172e43', fontSize: 13, overflowWrap: 'anywhere' }}>
      <div className="flex items-center flex-wrap gap-2 my-3">
        <strong>{items.length} PDF{items.length === 1 ? '' : 's'} · {ready.length} ready · {saved} saved</strong>
        {quiet > 0 && <strong style={{ color: '#096353' }}>· {quiet} with no activity</strong>}
        {!busy && <button type="button" className="rounded px-3 py-1 font-bold" style={{ background: '#e2e8f0', color: '#334155' }} onClick={() => { if (mayLeave()) resetFiles(); }}>Clear list</button>}
      </div>
      {!selectedAccount && toChoose.some(item => !accountOf(item)) && <p className="mb-2 font-bold">
        {toChoose.filter(item => !accountOf(item)).reduce((n, item) => n + item.count, 0)} transactions have no account yet. Choose or add {missing ? (missing.bank || 'the account') + ' ending ' + missing.mask : 'the account'} above to save them.
      </p>}
      {quiet > 0 && <p className="mb-2">Statements with no activity were checked. There are no transactions to save for those periods.</p>}
      {(toChoose.length > 0 || busy && locked) && <button type="button" disabled={busy || !pending || !!newAcct} onClick={importPdfs}
        className="mb-3 rounded-lg px-4 py-2 font-bold disabled:opacity-50" style={{ background: '#0f766e', color: 'white' }}>
        {busy && locked ? 'Importing…' : !pending ? 'Save all transactions' :
          (failed ? 'Retry ' : paused && locked ? 'Resume ' : (unready ? 'Save ready files · Import ' : 'Save all · Import ')) +
          pending + ' transaction' + (pending === 1 ? '' : 's') + ' from ' + ready.length + ' PDF' + (ready.length === 1 ? '' : 's')}
      </button>}
      <div className="space-y-2" style={{ maxHeight: '48vh', overflowY: 'auto' }}>
        {items.map(item => {
          const home = accountOf(item);
          const status = pdfState(item, home);
          const selectable = status === 'Ready' || status === 'Excluded';
          const blocked = !selectable && status !== 'No activity' && !item.done && !item.saving;
          return <div key={item.id} className="rounded-lg p-3" style={{ background: item.failure || blocked ? '#fff7ed' : '#f1f5f9', border: '1px solid #d6e0e8' }}>
            <div className="flex flex-wrap items-center gap-2">
              {selectable && <input type="checkbox" checked={item.selected} disabled={busy} aria-label={'Include ' + item.name}
                onChange={e => patchItem(item.id, { selected: e.target.checked })} />}
              <strong>{item.name}</strong>
              {home && !item.error && <span className="font-bold" style={{ color: '#0f172a' }}>→ {accountName(home)}</span>}
              <span className="font-bold" style={{ color: item.failure || blocked ? '#92400e' : '#096353' }}>
                {item.failure ? 'Needs review' : status}
              </span>
            </div>
            {item.noActivity && <div>
              Ending {item.mask} · {item.from} – {item.to} · 0 transactions · Balance unchanged at {'$' + fmt(item.balanceCents / 100)}
            </div>}
            {item.chunks && <div>
              {item.mask && <span>Ending {item.mask} · </span>}{item.from} – {item.to} · {item.count} transactions · In ${fmt(item.moneyIn / 100)} · Out ${fmt(item.moneyOut / 100)}
              {status === 'Confirm account' && <label className="block mt-2 font-bold">
                <input type="checkbox" disabled={busy} onChange={e => patchItem(item.id, { confirmed: e.target.checked ? target : false })} /> No last four found. I verified this PDF belongs to {selectedAccount.institution} {selectedAccount.name} ending {selectedAccount.mask}.
              </label>}
              <div className="mt-1">
                <button type="button" aria-expanded={preview === item.id} onClick={() => setPreview(preview === item.id ? null : item.id)}
                  style={{ cursor: 'pointer', color: '#115e59', fontWeight: 700 }}>
                  {preview === item.id ? 'Hide transactions' : 'Preview transactions'}
                </button>
                {preview === item.id && <table className="w-full mt-1 text-xs"><tbody>
                  {item.chunks.map((chunk, c) => chunk.map((row, r) => <tr key={c + '-' + r}>
                    <td className="pr-2 whitespace-nowrap">{row.date}</td><td>{row.name}</td>
                    <td className="text-right font-bold" style={{ color: row.direction === 'out' ? '#991b1b' : '#065f46' }}>
                      {row.direction === 'out' ? '−$' : '+$'}{fmt(row.amount_abs)}
                    </td>
                  </tr>))}
                </tbody></table>}
              </div>
            </div>}
            {(item.done || item.next > 0) && <div className="font-bold mt-1">
              {item.count} on the statement · {item.imported} new added · {item.existing} already in the Hub, left out
              {item.oneDay > 0 && ' (' + item.oneDay + ' of them dated one day apart)'}
              {item.samePaid > 0 && ' · ' + item.samePaid + ' you said is the same payment'}
              {item.updated > 0 && ' · ' + item.updated + ' descriptions corrected'}
              {item.skipped > 0 && ' · ' + item.skipped + ' unreadable rows skipped'}
              {item.removed > 0 && ' · ' + item.removed + ' duplicate rows removed automatically (restorable)'}
              {item.review > 0 && ' · Check for duplicates to review possible matches'}
            </div>}
            <LinesToCheck lines={item.toCheck} busy={busy} onAnswer={(line, two) => answerPdf(item, line, two)} fmt={fmt} />
            {item.failure && <p role="alert" style={{ color: '#991b1b' }}>{item.failure}</p>}
          </div>;
        })}
      </div>
      <div role="status" className="my-2 font-bold">
        {newAcct && <div>Finish adding the new account or cancel before importing.</div>}
        {busy && locked && 'Importing… '}
        {locked && <span>{total('imported')} new added · {total('existing')} already in the Hub, left out · {total('skipped')} unreadable rows</span>}
        {paused && locked && !busy && pending > 0 && <div>Stopped. Saved transactions remain in the account. Resume to finish the remaining transactions.</div>}
        {!busy && failed && <div>Review the flagged PDFs. Saved transactions remain in the account. Retry or exclude the flagged files.</div>}
        {!busy && selectedAccount && unready > 0 && <div>Only ready PDFs will be imported. Review the other files above.</div>}
      </div>
      <div className="flex gap-2 items-center flex-wrap">
        {locked && !busy && <span>Use All dates for older transactions.</span>}
      </div>
    </section>}
    {!busy && (locked || result) && props.onViewTransactions && <button type="button" className="mt-2 px-3 py-2 font-bold rounded-lg"
      style={{ background: '#164e63', color: 'white' }} onClick={() => props.onViewTransactions(landed)}>View transactions</button>}
    {parsed && <div className="mb-1 break-all text-[11px] font-bold" style={{ color: '#0f172a' }}>{parsed.fileName}</div>}
    {parsed && <div className="mb-2">
      <div className="text-[10px] font-extrabold mb-1" style={{ color: '#0f172a' }}>
        {all.rows.length} readable row(s){all.bad > 0 ? ' · ' + all.bad + ' skipped (no date/amount — headers, totals, balance lines)' : ''}{minD ? ' · ' + minD + ' → ' + maxD : ''} · in +${fmt(sumIn)} · out −${fmt(sumOut)}</div>
      <div className="overflow-auto"><table className="w-full text-[10px]"><tbody style={{ color: '#0f172a' }}>
        {all.rows.slice(0, 5).map(function (r0, i) {
          return <tr key={i} style={{ borderBottom: '1px solid #f1f5f9' }}>
            <td className="py-0.5 pr-2 whitespace-nowrap">{r0.date}</td>
            <td className="py-0.5 pr-2">{r0.name.substring(0, 60)}</td>
            <td className="py-0.5 text-right font-extrabold tabular-nums" style={{ color: r0.direction === 'out' ? '#7f1d1d' : '#065f46' }}>{(r0.direction === 'out' ? '−$' : '+$') + fmt(r0.amount_abs)}</td></tr>;
        })}
      </tbody></table></div>
      {all.rows.length > 5 && <div className="text-[9px]" style={{ color: '#64748b' }}>…first 5 shown — the import takes all {all.rows.length}.</div>}
    </div>}
    {err && <div role="alert" className="text-sm font-bold mb-2 rounded p-2" style={{ background: '#fef2f2', color: '#7f1d1d' }}>{err}</div>}
    {result && <LinesToCheck lines={result.to_check} busy={busy} onAnswer={answerCsv} fmt={fmt} />}
    {result && <div className="text-sm font-bold mb-2 rounded p-2" style={{ background: '#ecfdf5', color: '#064e3b' }}>
      {result.count} on the statement ({result.from} → {result.to}) · {result.imported} new added · {result.skipped_existing} already in the Hub, left out{result.one_day ? ' (' + result.one_day + ' of them dated one day apart)' : ''}{result.same_paid ? ' · ' + result.same_paid + ' you said is the same payment' : ''}{result.descriptions_updated ? ' · ' + result.descriptions_updated + ' stored line(s) got their real description' : ''} · {result.skipped_bad} unreadable line(s).{result.dup_removed ? ' 🧹 ' + result.dup_removed + ' line(s) already in the Hub through another connection of this account were removed automatically (kept on file, can be restored).' : ''}{result.dup_review ? ' 🔍 ' + result.dup_review + ' possible duplicate(s) need a person — press “Check for duplicates”.' : ''} They now behave like any bank transaction — categorize in 📑 All Transactions (rules + bulk make it fast), match deposits to invoices, pair transfers. The 15-minute sync also runs your rules on them automatically.
        {result.window_hint !== false && result.from && result.from < '2026-01-01' ? ' Lines before Jan 1, 2026: in 📑 All Transactions press "All dates" to see them.' : ''}
        {result.not_us ? ' ⚠ This account is assigned to a NON-US silo, so ClickBooks (USA) screens do not list it — move it to the USA silo in the Bank tab if it is a US account.' : ''}</div>}
    {parsed && <button onClick={doImport} disabled={busy || !!newAcct || !target || all.rows.length === 0}
      className="px-3 py-1.5 rounded-lg text-[11px] font-extrabold" style={{ background: '#0f766e', color: '#ffffff', opacity: (busy || !!newAcct || !target || all.rows.length === 0) ? 0.5 : 1 }}>
      {busy ? 'Importing…' : 'Import ' + all.rows.length + ' row(s) ✓'}</button>}
  </div>;
}

// v55.83-AIV — the same amount stands in the Hub one day away with other words. It may be this payment or another one: only a person can say.
// Nothing is saved or left out by a guess.
function LinesToCheck(props) {
  const lines = props.lines || [];
  if (!lines.length) { return null; }
  return <div role="group" aria-label="Lines that need your answer" className="mt-2 mb-2 rounded-lg p-3 text-sm" style={{ background: '#fffbeb', border: '2px solid #b45309', color: '#451a03' }}>
    <strong>{lines.length === 1 ? '1 line needs your answer' : lines.length + ' lines need your answer'}</strong>
    <div className="mb-1">The Hub has the same amount one day away, with other words. Not saved yet.</div>
    {lines.map((l, i) => <div key={i} style={{ borderTop: '1px solid #d6b98a', padding: '8px 0' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '92px 92px minmax(0,1fr)', columnGap: 10, rowGap: 2, overflowWrap: 'anywhere' }}>
        <span>Statement</span><b style={{ whiteSpace: 'nowrap' }}>{l.date}</b><b>{l.name}</b>
        <span>In the Hub</span><b style={{ whiteSpace: 'nowrap' }}>{l.hub_date}</b><b>{l.hub_name || '(no words)'}</b>
      </div>
      <div className="flex items-center gap-2 flex-wrap mt-1">
        <b style={{ minWidth: 92 }}>{(l.direction === 'out' ? '−$' : '+$') + props.fmt(l.amount_abs)}</b>
        <button type="button" disabled={props.busy} onClick={() => props.onAnswer(l, false)} className="px-3 py-2 rounded-lg font-bold" style={{ background: '#0f766e', color: '#ffffff', opacity: props.busy ? 0.5 : 1 }}>Same payment</button>
        <button type="button" disabled={props.busy} onClick={() => props.onAnswer(l, true)} className="px-3 py-2 rounded-lg font-bold" style={{ background: '#ffffff', color: '#451a03', border: '1px solid #451a03', opacity: props.busy ? 0.5 : 1 }}>Two payments</button>
      </div>
    </div>)}
  </div>;
}
