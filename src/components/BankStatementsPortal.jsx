'use client';
// Tax pack → Bank statements & reconciliation (Accounting portal Build 1, Dec 2026): the real statements, reconciled the way
// QuickBooks does it.
//   · the GRID: every account (bank and credit card) × every month of 2025–2026 by statement END date. Green = reconciled,
//     amber = Recheck / archive difference, red = uploaded but not reconciled, grey = no statement. Click a cell to open it.
//   · ADD A STATEMENT: the real PDF (any bank, credit cards too). It is read HERE, in the browser, for the period, the closing balance
//     and the lines (only the last 4 digits of the account are kept); then it goes straight into the private store through a
//     short-lived upload place the server makes. Nothing about the PDF is changed or masked.
//   · RECONCILE: the Hub's bank lines of the period ±3 days; ticks (auto from the PDF: same amount, date within 3 days, one to one;
//     or by hand); opening + cleared in − cleared out against the closing; at 0.00 → Reconcile (locked, who / when).
//   · REPORT: Excel and a paper (print) view.
// Every check is on the server (/api/accounting/statements). This screen only shows what the server allows.
import BankCompanyForm from './BankCompanyForm';
import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { hubFetch } from '../lib/hub-fetch';
import { readStatement, accountForLastFour, lineWordsOff } from '../lib/statement-reader';
import { compareStatement, compareHeadline, compareSheets, lineKind, diagnose, GROUP_TITLES, TYPE_WORDS, SOURCE_WORDS } from '../lib/statement-compare'; // v55.83-AHG (+ AHH diagnose)
import { autoMatch, reconcileSum, centsText, parseCents, lastFourLabel, monthCellStatus, STATUS_LABELS, autoReconcilePlan, canVerifyAfterOpen, archiveNote, archiveAgreeText } from '../lib/statement-reconcile';
import { exactStatementFix, sameStatementFix } from '../lib/statement-reconcile';
import { statementAdditions, selectedAdditions, otherSideOf } from '../lib/statement-additions';
import { reportSummaryRows, reportLineRows, reportLines, printHtml, accountTitle, statusText, shownStatus } from '../lib/statement-report';
import { todayET } from '../lib/et-time';
import { MULTI_MAX_FILES, MULTI_MAX_TOTAL_BYTES, MULTI_WORDS, multiFromRead, multiStates, multiSort, multiCounts, multiSkipped, assignBatchAccount, isMissingStatementPdf } from '../lib/statement-multi';

var ENDPOINT = '/api/accounting/statements';
var MAX_BYTES = 52428800;
var MULTI_NOT_CONFIRMED = 'Not confirmed: the answer was lost on the way. Press Refresh — if it was saved, its month shows it (the same PDF again is refused).'; // v55.83-AGY
var C = { bg: '#000', panel: '#0b0b0b', line: '#262626', text: '#f5f5f5', dim: '#a3a3a3', red: '#dc2626', amber: '#ca8a04', green: '#16a34a', grey: '#3f3f46', blue: '#2563eb' };
var ctl = { background: '#111', color: C.text, border: '1px solid ' + C.line, padding: '6px 8px', fontSize: 13, borderRadius: 0 };
var btn = Object.assign({}, ctl, { cursor: 'pointer' });
var on = { background: C.text, color: '#000', fontWeight: 700 };
var cell = { padding: '5px 8px', borderBottom: '1px solid ' + C.line, verticalAlign: 'top', fontSize: 13 };
var num = Object.assign({}, cell, { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' });
var head = Object.assign({}, cell, { color: C.dim, fontWeight: 700, textAlign: 'left', background: C.panel, fontSize: 12 });
var panel = { background: C.panel, border: '1px solid ' + C.line, padding: 14, marginTop: 12 };
var STATUS_COLOR = { reconciled: C.green, recheck: C.amber, open: C.red, none: C.grey, archive: C.green, archive_review: C.amber };
var STATUS_MARK = { reconciled: '✓', recheck: 'R', open: '!', none: '', archive: 'A', archive_review: 'A!' };
function block(color) { return { display: 'inline-block', background: color, color: '#fff', padding: '1px 6px', fontSize: 11, fontWeight: 700, marginRight: 6 }; }
function months() { var out = []; [2025, 2026].forEach(function (y) { for (var m = 1; m <= 12; m++) { out.push(y + '-' + (m < 10 ? '0' : '') + m); } }); return out; }
var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthLabel(ym) { return MONTH_NAMES[Number(ym.substring(5, 7)) - 1] + ' ' + ym.substring(2, 4); }
function monthEnd(ym) { var y = Number(ym.substring(0, 4)); var m = Number(ym.substring(5, 7)); var d = new Date(Date.UTC(y, m, 0)); return d.toISOString().substring(0, 10); }
function money(m) { return m === null || m === undefined ? '—' : centsText(m); }

function api(body) {
  return hubFetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
    return r.json().catch(function () { return { ok: false, lost: true, error: 'The server answered in a way this screen cannot read (' + r.status + ').' }; });
  }, function () { return { ok: false, lost: true, error: 'The Hub could not be reached. Check the connection and try again.' }; });
}
function apiBytes(body) {
  return hubFetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
    if (r.ok && /octet-stream/.test(r.headers.get('content-type') || '')) { return r.arrayBuffer(); }
    return r.json().catch(function () { return {}; }).then(function (j) { throw new Error((j && j.error) || 'The file could not be read (' + r.status + ').'); });
  });
}
function sha256Hex(buf) {
  return crypto.subtle.digest('SHA-256', buf).then(function (d) { return Array.prototype.map.call(new Uint8Array(d), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); });
}
function readPages(buf) {
  return import('../lib/pdf-statement-browser').then(function (m) { return m.readPdfPagesInBrowser(buf.slice(0), false); });
}
// the whole PDF, through the server in parts (each part checked there; the open is written down first). Also used by the Tax portal's
// Income & expenses to open the statement that covers a line (v55.83-AGZ).
export function fetchPdf(fileId) {
  return api({ action: 'open_start', file_id: fileId }).then(function (st) {
    if (!st || !st.ok) { throw new Error((st && st.error) || 'The PDF could not be opened.'); }
    var parts = []; var i = 0;
    function next() {
      if (i >= st.parts) { return null; }
      var n = i++;
      return apiBytes({ action: 'open_part', file_id: fileId, part: n, ticket: st.ticket, expires_at: st.expires_at }).then(function (b) { parts[n] = new Uint8Array(b); return next(); });
    }
    return next().then(function () {
      var all = new Uint8Array(st.bytes); var at = 0;
      parts.forEach(function (p) { all.set(p, at); at += p.length; });
      if (at !== st.bytes) { throw new Error('The PDF arrived incomplete. Try again.'); }
      return sha256Hex(all.buffer).then(function (h) { if (h !== st.sha256) { throw new Error('The PDF that arrived does not match its fingerprint. It was not shown.'); } return all.buffer; });
    });
  });
}

// v55.83-AHD — what happens right after a statement PDF is saved (the server has already recorded it; nothing here can undo that).
// Max 12 Dec 2026: "If something was previously reconciled and I upload the statements, just leave them as previously reconciled. There's
// no need to re-reconcile them again." Reconcile uploaded statements by themselves; anything that does not agree is "Recheck" with the
// concrete difference — never a made-up match, a plug entry, a category change, or "reconciled" only because the upload worked.
//   · a month the 2025 KTC archive shows as reconciled for this account: when the closing and the dates agree, it is accepted from the
//     archive (the database checks everything again, the chain included); when they do not, "Recheck" with the difference and the
//     archive status stays. Before the SQL step is installed the month simply stays "Reconciled (2025 archive)";
//   · any other open statement: reconciled by itself ONLY when the PDF adds up, its opening is the previous closing, every PDF line pairs
//     with exactly one Hub bank line and the difference is 0.00 (autoReconcilePlan). Otherwise nothing is ticked and the reasons show;
//   · a PDF added to a statement already reconciled: it stays reconciled; another closing on the new PDF is shown as a note.
// d: the upload_done answer; read: the reader's answer for this account; rights: the company's rights; call: the route (tests pass one).
// → Promise of { kind: 'archive' | 'reconciled' | 'recheck' | 'kept' | 'none', text }
export function afterUploadSteps(d, read, rights, call) {
  var ask = call || api;
  var tail = d && d.closing_note ? ' ' + d.closing_note.text : '';
  function done(kind, text) { return { kind: tail && kind === 'kept' && d.closing_note.difference_minor ? 'recheck' : kind, text: (String(text || '') + tail).trim() }; }
  if (!d || !d.ok) { return Promise.resolve({ kind: 'none', text: '' }); }
  if (d.status && d.status !== 'open') {
    return Promise.resolve(done('kept', d.status === 'reconciled' ? 'The statement stays ' + (d.reconciled_basis === 'archive' ? 'Reconciled (2025 archive)' : d.reconciled_basis === 'wave' ? 'Reconciled (Wave record)' : d.reconciled_basis === 'note' ? 'Reconciled with a note' : 'Reconciled') + ': adding a PDF never changes that.' : ''));
  }
  var a = d.archive;
  if (a && a.reconciled === true) {
    var c = a.check || {};
    if (c.state === 'agrees' && rights && rights.reconcile && Number.isSafeInteger(d.revision)) {
      return ask({ action: 'archive_accept', statement_id: d.statement_id, revision: d.revision }).then(function (j) {
        if (j && j.ok) { return done('archive', 'Accepted as reconciled from the 2025 archive. ' + archiveAgreeText(c) + ' No need to reconcile it again.'); }
        if (j && j.code === 'archive_not_installed') { return done('archive', 'Kept as Reconciled (2025 archive). ' + archiveAgreeText(c) + ' (The step that also records it in the new reconciliation is not installed yet — nothing breaks.)'); }
        return done('recheck', 'Shown as Reconciled (2025 archive), but not accepted into the new reconciliation: ' + ((j && j.error) || 'no answer from the Hub'));
      });
    }
    if (c.state === 'agrees' || c.state === 'unavailable') { return Promise.resolve(done('archive', 'Kept as Reconciled (2025 archive). ' + archiveAgreeText(c))); }
    return Promise.resolve(done('recheck', 'Kept as Reconciled (2025 archive). ' + (archiveNote(c) || '')));
  }
  if (!rights || !rights.reconcile) { return Promise.resolve(done('none', '')); }
  return autoReconcileSteps(d.statement_id, read && d.file_id ? Object.assign({}, read, { fileId: d.file_id }) : read, ask).then(function (r) { return done(r.kind, r.text); });
}
export function autoReconcileSteps(sid, read, call) {
  var ask = call || api;
  return ask({ action: 'detail', statement_id: sid }).then(function (det) {
    if (!det || !det.ok) { return { kind: 'recheck', text: 'Not reconciled automatically: the statement could not be read back (' + ((det && det.error) || 'no answer') + '). Open it and reconcile it by hand.' }; }
    var plan = autoReconcilePlan(read, det);
    if (!plan.ok) { return { kind: 'recheck', text: 'Not reconciled automatically — nothing was ticked. Recheck: ' + plan.reasons.join('; ') + '.' }; }
    return ask({ action: 'auto_reconcile', statement_id: sid, revision: det.statement.revision, read: lineWordsOff(read) }).then(function (r) {
      if (r && r.ok) { return { kind: 'reconciled', text: 'Reconciled automatically: ' + plan.count + ' PDF lines matched, difference 0.00. Locked, with who and when.' + (plan.independent ? ' The previous statement remains open.' : '') }; }
      // An unknown response is not a rejection. Never untick a potentially committed reconciliation.
      return ask({ action: 'detail', statement_id: sid }).then(function (latest) {
        if (latest && latest.ok && latest.statement.effective === 'reconciled') {
          return { kind: 'reconciled', text: 'Verified from the saved statement: reconciled and locked.' };
        }
        return { kind: 'recheck', text: r && r.lost ? 'Not confirmed. Refresh the statement to check the saved result before retrying.' : 'Recheck: ' + ((r && r.error) || 'The reconciliation result could not be confirmed.') };
      });
    });
  });
}

function readSavedStatement(d) {
  var files = d.files.slice().sort(function (a, b) { return String(b.uploaded_at).localeCompare(String(a.uploaded_at)) || String(b.id).localeCompare(String(a.id)); });
  return fetchPdf(files[0].id).then(readPages).then(function (pages) {
    var parsed = readStatement(pages);
    var matches = (parsed.accounts || []).filter(function (a) { return a.lastFour === d.account.last_four; });
    if (matches.length > 1) { throw new Error('More than one PDF account matches these digits. Review the PDF before reconciling.'); }
    var account = accountForLastFour(parsed, d.account.last_four);
    return account ? Object.assign({}, account, { fileId: files[0].id }) : account;
  });
}

function reconcileSavedStatement(d, read, call) {
  var s = d.statement;
  return afterUploadSteps({ ok: true, statement_id: s.id, status: s.status, revision: s.revision, archive: d.archive }, read, d.rights, call);
}

function compareSavedStatement(d, read, ledger) {
  var s = d.statement;
  return compareStatement({ kind: d.account.kind, period: { from: s.period_from, to: s.period_to },
    pdf: read || { lines: [] }, hub: ledger.hub, cross: ledger.cross, cross_from: ledger.source === 'feed' ? null : ledger.cross_from,
    saved: { opening: s.opening_minor, closing: s.closing_minor, prior_closing: d.prior ? d.prior.closing_minor : null,
      prior_to: d.prior ? d.prior.period_to : null, hub_opening: ledger.hub_opening, hub_opening_words: ledger.hub_opening_words } });
}

function verifiedSegment(d, pdf, checkSavedClosing = true) {
  var s = d.statement;
  return !!(pdf && pdf.checked && !pdf.unread && (pdf.lines?.length || pdf.verifiedNoActivity === true) && pdf.lastFour === d.account.last_four &&
    pdf.kind === d.account.kind && pdf.periodFrom === s.period_from && pdf.periodTo === s.period_to &&
    Number.isSafeInteger(pdf.opening) && Number.isSafeInteger(pdf.closing) && (!checkSavedClosing || pdf.closing === s.closing_minor));
}

// An account link alone doesn't cover statements issued before its first transaction.
function beforeBankFeed(d, ledger) {
  return d.company === 'ktc' && (ledger.source === 'wave' || ledger.source === 'wave+feed') &&
    /^\d{4}-\d{2}-\d{2}$/.test(ledger.cross_from) && d.statement.period_to < ledger.cross_from &&
    (!ledger.wave_last_day || d.statement.period_to <= ledger.wave_last_day);
}

// Compare against one book at a time. The prior statement supplies the opening,
// never the PDF being checked. Keep every Wave correction available separately.
export function statementComparison(d, pdf, ledger, prefer) {
  var original = { j: ledger, c: compareSavedStatement(d, pdf, ledger) };
  var s = d.statement;
  if (ledger.source !== 'feed' && !Array.isArray(ledger.bank_lines)) return original;
  var opening = d.prior && !d.gap ? d.prior.closing_minor : s.opening_approved_by_name ? s.opening_minor : null;
  var bank = Object.assign({}, ledger, { source: 'feed', hub: ledger.bank_lines || ledger.hub, cross: [],
    hub_opening: opening, hub_opening_words: d.prior ? 'prior statement closing' : 'approved opening',
    can_fix: false, can_reconcile_wave: false, bank_view: true });
  var feed = { j: bank, c: compareSavedStatement(d, pdf, bank) };
  if (ledger.source === 'feed') return feed;
  if (!prefer && s.status === 'open' && beforeBankFeed(d, ledger)) {
    return Object.assign(original, { alternate: feed });
  }
  var useBank = prefer === 'feed' || (!prefer && ledger.bank_available && s.status === 'open' && !d.archive?.reconciled) || (!prefer &&
    (s.reconciled_basis === 'lines' || (s.status === 'open' && !(d.archive && d.archive.reconciled))) &&
    verifiedSegment(d, pdf) && !d.chain_break && !d.gap &&
    (feed.c.status === 'agrees' || (original.c.status !== 'agrees' && feed.c.counts.match > original.c.counts.match)));
  return useBank ? Object.assign(feed, { alternate: original }) : Object.assign(original, { alternate: feed });
}

export function accountReconcileQueue(statements, company, accountKey) {
  return statements.filter(function (s) {
    return s.company === company && s.account_key === accountKey && s.files > 0 && (s.effective === 'open' || s.effective === 'recheck');
  }).sort(function (a, b) { return a.period_to.localeCompare(b.period_to) || a.period_from.localeCompare(b.period_from); });
}

export async function reconcileAccountStatements(queue, onProgress, call, readPdf) {
  var ask = call || api;
  var read = readPdf || readSavedStatement;
  var results = [];
  for (var s of queue) {
    var outcome;
    try {
      var d = await ask({ action: 'detail', statement_id: s.id });
      if (!d || !d.ok) { throw new Error((d && d.error) || 'The statement could not be loaded.'); }
      if (d.statement.effective === 'reconciled' || d.statement.status === 'void') {
        outcome = { kind: 'kept', text: 'The statement was already resolved.' };
      } else if (d.statement.status !== 'open') {
        outcome = { kind: 'recheck', text: 'Open this statement to review the changed lines and reopen it before reconciling again.' };
      } else if (!d.rights.reconcile || !d.can_open_pdf || !d.files.length) {
        outcome = { kind: 'recheck', text: 'Reconciliation needs access to the saved PDF and all statement lines.' };
      } else if (d.archive && d.archive.reconciled && (!d.archive.can_accept || d.statement.reopened)) {
        outcome = { kind: 'recheck', text: archiveNote(d.archive.check) || 'Open this month to review the existing archive reconciliation.' };
      } else {
        var pdf = await read(d);
        var started = false;
        if (needsFirstOpening(d) && d.rights.manage && d.rights.approve) {
          d = await startFirstAccount(d, pdf, ask);
          started = true;
        }
        outcome = await reconcileReadyMonth(d, pdf, ask);
        if (outcome.kind === 'recheck' && !(d.archive && d.archive.reconciled)) {
          var st = d.statement;
          if (d.first_statement && !st.opening_approved_by_name) {
            outcome.next = st.opening_minor === null
              ? 'Enter the first PDF’s opening balance and have it approved. Then run all months again.'
              : 'The opening balance needs approval. Then run all months again.';
          } else if (d.prior && d.prior.effective !== 'reconciled' && !canVerifyAfterOpen(d) && !(d.prior_archive && d.prior_archive.reconciled)) {
            outcome.next = 'Reconcile the previous statement ending ' + d.prior.period_to + ' first.';
          }
        }
        if (started) { outcome.started = true; }
      }
    } catch (e) {
      outcome = { kind: 'recheck', text: (e && e.message) || 'This statement could not be checked.' };
    }
    var result = { id: s.id, period: s.period_to, kind: outcome.kind, text: outcome.text, next: outcome.next, started: outcome.started };
    results.push(result);
    onProgress(result, results.length);
  }
  return results;
}

function needsFirstOpening(d) {
  var s = d.statement;
  var verifiedStart = s.closing_source === 'read' && d.files.length === 1; // v55.83-ALA — every company, not KTC alone
  return d.first_statement && !d.prior && !s.reopened && (verifiedStart || s.period_from === '2025-01-01') &&
    s.opening_minor === null && !s.opening_source && !s.opening_approved_at && !s.opening_approved_by_name &&
    !(d.archive && d.archive.reconciled);
}

function canStartMonth(d, pdf, file) {
  return !!(d && d.ok && d.statement.status === 'open' && d.can_open_pdf && Number.isSafeInteger(d.statement.revision) &&
    d.rights.reconcile && d.rights.manage && d.rights.approve && d.files.length === 1 &&
    file && d.files[0].id === file && needsFirstOpening(d) && verifiedSegment(d, pdf) &&
    /^[0-9]{4}$/.test(pdf.lastFour) && Array.isArray(pdf.lines) && (pdf.lines.length || pdf.opening === pdf.closing) &&
    !d.gap && !d.chain_break && !d.statement.changed_lines && !d.too_many_lines && !d.payroll_hidden_count);
}

// Re-read the saved file on click. A preview can be cached across uploads.
export async function startStatementMonth(d, preview, file, ask, readPdf) {
  var changed = 'The statement or PDF changed. Check the opening again before continuing.';
  if (!canStartMonth(d, preview, file)) { throw new Error(changed); }
  var current = await ask({ action: 'detail', statement_id: d.statement.id });
  if (!canStartMonth(current, preview, file) || current.statement.id !== d.statement.id ||
      current.statement.revision !== d.statement.revision) { throw new Error(changed); }
  var pdf = await readPdf(current);
  if (!pdf || pdf.fileId !== file || !canStartMonth(current, pdf, file) || pdf.opening !== preview.opening) {
    throw new Error(changed);
  }
  var approved = await startFirstAccount(current, pdf, ask);
  return reconcileReadyMonth(approved, pdf, ask);
}

// Only on an explicit click in the account row or in the month. The server checks both permissions and the
// super-admin exception for self-approval. Never approve a value from a different revision.
async function startFirstAccount(d, read, ask) {
  var s = d.statement;
  if ((d.company === 'ktc' || s.period_from !== '2025-01-01') && !verifiedSegment(d, read)) {
    throw new Error('Opening unchanged. Check that the PDF lists each transaction or confirms zero deposits and withdrawals.');
  }
  if (!read || !read.checked || read.unread || !/^[0-9]{4}$/.test(read.lastFour) ||
      read.lastFour !== d.account.last_four || read.kind !== d.account.kind ||
      read.periodFrom !== s.period_from || read.periodTo !== s.period_to || !Number.isSafeInteger(read.opening) ||
      !Number.isSafeInteger(read.closing) || read.closing !== s.closing_minor || !Number.isSafeInteger(s.revision)) {
    throw new Error('First opening unchanged. Check the PDF account, dates, balances and transaction totals.');
  }
  var saved = await ask({ action: 'set_opening', statement_id: s.id, revision: s.revision, minor: read.opening });
  if (!saved || !saved.ok || saved.revision !== s.revision + 1) {
    throw new Error((saved && saved.error) || 'Could not verify the saved opening. Review the first statement.');
  }
  var approved = await ask({ action: 'approve_opening', statement_id: s.id, revision: saved.revision });
  if (!approved || !approved.ok) {
    throw new Error((approved && approved.error) || 'Opening saved. Check its approval before continuing.');
  }
  var current = await ask({ action: 'detail', statement_id: s.id });
  var fresh = current && current.statement;
  if (!current || !current.ok || !fresh || fresh.id !== s.id || fresh.revision !== approved.revision ||
      fresh.status !== 'open' || fresh.opening_minor !== read.opening || !fresh.opening_approved_by_name ||
      !current.first_statement || !current.rights.reconcile || !current.can_open_pdf) {
    throw new Error('Refresh the first statement to verify its opening and approval.');
  }
  return current;
}

// ── v55.83-ALA — Max 26 Dec 2026, on two lines "On the statement, not in the Hub": "if it's asking me to confirm on the statement and I
// confirm … it should update it on the hub … your AI should do it for me", and "KTC, RTM, Premiere, Next Trade, everything should have the
// same functionality". ONE press now does the whole job, for every company:
//   1. a first statement: its opening is saved from the PDF and approved   2. the missing lines are added (the server reads the stored PDF
//   again itself and refuses anything that is not on it)   3. everything is compared again; the month locks only at 0.00.
// Every step is checked by the server; when one is refused the answer says what was done and what was not.

// an opening somebody typed, equal to the PDF's, that only waits for the approval this person may give
function canApproveOpening(d, pdf) {
  var s = d.statement;
  return !!(d.first_statement && !d.prior && s.status === 'open' && s.opening_source === 'typed' && !s.opening_approved_by_name && s.opening_minor === pdf.opening &&
    d.rights.approve && (d.rights.manage || !s.opening_typed_by_me) && verifiedSegment(d, pdf));
}
// the statement as it will be once the first opening is saved and approved (the Confirm button does that first)
function withPdfOpening(d, pdf, file) {
  if (d.prior || d.statement.opening_approved_by_name || !pdf || !(canStartMonth(d, pdf, file) || canApproveOpening(d, pdf))) { return d; }
  return Object.assign({}, d, { statement: Object.assign({}, d.statement, { opening_minor: pdf.opening, opening_approved_by_name: 'the first PDF' }) });
}
function openingKnown(d) { return d.prior ? d.prior.closing_minor : d.statement.opening_approved_by_name ? d.statement.opening_minor : null; }

var ADD_BLOCK = {
  card_history: 'Review the earlier Citi card history before adding a second copy.',
  right: 'Adding bank lines is for the people who may import bank lines and reconcile this company. The super admin gives that right.',
  currency: 'This account is not in US dollars, so its lines are not added from a statement. Add them under Bank transactions.',
  not_linked: 'This account is not in the Hub’s bank list, so there is no place to add the line to. Add the account in the Bank screen first.',
  link_unclear: 'This account is linked to the Hub more than once and no link can take the line. Check the links in the Bank screen.',
};
// why a line cannot be added right now, in the words of the thing that is really in the way; statement_id = the statement to open for it.
// null = nothing is in the way (the server still checks everything)
export function addBlockOf(d, read, view, file, busy) {
  var s = d.statement; var prior = d.prior;
  if (d.archive && d.archive.reconciled) { return { label: 'This month is reconciled in the 2025 archive, so nothing is added to it.' }; }
  if (busy && busy.ticks) { return { label: 'You have ticks that are not saved. Save or undo them first, then the Hub can add this line.' }; }
  if (busy && busy.editing) { return { label: 'You are correcting a line. Finish or cancel that first, then the Hub can add this line.' }; }
  if (s.changed_lines) { return { label: 'Lines ticked on this statement changed at the bank afterwards. Untick and tick them again first.' }; }
  if (d.gap && prior) { return { label: 'A statement is missing between ' + prior.period_to + ' and ' + s.period_from + '. Add that PDF first.' }; }
  if (!read || !read.checked || read.unread) { return { label: 'The PDF could not be read in full, so the Hub does not add lines from it. Open the PDF and add the line under Bank transactions.' }; }
  if (read.closing !== s.closing_minor) { return { label: 'The closing saved here (' + money(s.closing_minor) + ') is not the PDF’s closing (' + money(read.closing) + '). Correct the closing first.' }; }
  if (!verifiedSegment(d, read)) { return { label: 'The account or the dates on the PDF are not the ones of this statement, so the Hub does not add lines from it.' }; }
  if (prior && (d.chain_break || read.opening !== prior.closing_minor)) {
    return { label: 'The PDF opens at ' + money(read.opening) + ', but the statement before it (ending ' + prior.period_to + ') closes at ' + money(prior.closing_minor) + '. Check that statement first.', statement_id: prior.id };
  }
  if (!prior && openingKnown(withPdfOpening(d, read, file)) !== read.opening) {
    if (s.opening_minor !== null && s.opening_minor !== read.opening) { return { label: 'The opening saved here is ' + money(s.opening_minor) + ', the PDF opens at ' + money(read.opening) + '. Type the PDF’s opening first.' }; }
    if (!d.rights.approve || !d.rights.manage) { return { label: 'This is the first statement of the account. The super admin approves its opening (' + money(read.opening) + ') first.' }; }
    return { label: 'This is the first statement of the account. Type its opening (' + money(read.opening) + ') below and approve it first.' };
  }
  if (view && view.add_block) { return { label: ADD_BLOCK[view.add_block] || 'The Hub cannot add lines to this account.' }; }
  return null;
}

function linesOf(pdf) { return pdf.lines.map(function (l) { return l.date + '/' + l.amount; }).sort().join(','); }
function linesWord(n) { return n + (n === 1 ? ' line' : ' lines'); }

// The whole job of the Confirm button. d + preview + file: what the person saw; selected: the lines left ticked ({ date, amount, text, count,
// ids, missing }). → { ok, locked, changed, text }. changed = something was saved, even when a later step was refused.
export async function confirmStatementLines(d, preview, file, selected, bankView, send, readPdf, tell) {
  var say = tell || function () {}; var done = []; var halfOpening = false; var unsure = false;
  // every write is watched, so the answer never says "nothing was changed" when something was saved, or may have been
  async function ask(body) {
    var reads = body.action === 'detail' || body.action === 'compare_lines'; var r;
    try { r = await send(body); } catch (e) { if (!reads) { unsure = true; } throw e; }
    if (!reads && (!r || r.lost)) { unsure = true; }
    if (r && r.ok && body.action === 'set_opening') { halfOpening = true; }
    if (r && r.ok && body.action === 'approve_opening') { halfOpening = false; }
    return r;
  }
  function stop(why) {
    if (halfOpening) { done.push('the opening is saved, but not approved'); }
    return { ok: false, locked: false, changed: done.length > 0 || unsure, text: (done.length ? 'Not finished. Done: ' + done.join('; ') + '. Not done: ' : unsure ? 'Not confirmed. ' : 'Nothing was changed. ') + why +
      (unsure && !/Check again/.test(why) ? ' Press Check again to see what was saved.' : '') };
  }
  var old = 'The statement, its PDF or the bank lines changed in the meantime. Look at the new list, then confirm again.';
  try {
    if (!selected || !selected.length) { return stop('Tick at least one line.'); }
    say('Working: reading the bank’s PDF again…');
    var now = await ask({ action: 'detail', statement_id: d.statement.id });
    if (!now || !now.ok || now.statement.id !== d.statement.id || now.statement.revision !== d.statement.revision) { return stop((now && !now.ok && now.error) || old); }
    var pdf = await readPdf(now);
    if (!pdf || pdf.fileId !== file || !verifiedSegment(now, pdf) || pdf.opening !== preview.opening || linesOf(pdf) !== linesOf(preview)) { return stop(old); }
    // 1. the first opening
    if (!now.prior && !now.statement.opening_approved_by_name) {
      say('Working: saving the opening ' + money(pdf.opening) + '…');
      if (canStartMonth(now, pdf, file)) { now = await startFirstAccount(now, pdf, ask); }
      else if (canApproveOpening(now, pdf)) {
        var yes = await ask({ action: 'approve_opening', statement_id: now.statement.id, revision: now.statement.revision });
        if (!yes || !yes.ok) { return stop((yes && yes.error) || 'The opening could not be approved.'); }
        now = await ask({ action: 'detail', statement_id: d.statement.id });
        if (!now || !now.ok || !now.statement.opening_approved_by_name) { return stop('The opening could not be read back. Press Check again.'); }
      } else { return stop((addBlockOf(now, pdf, null, file) || { label: old }).label); }
      done.push('the opening ' + money(pdf.opening) + ' is saved and approved');
    }
    if (openingKnown(now) !== pdf.opening) { return stop(old); }
    // 2. the lines
    var view = await ask({ action: 'compare_lines', statement_id: d.statement.id });
    if (!view || !view.ok) { return stop((view && view.error) || 'The Hub’s own lines could not be read.'); }
    if (view.add_block || !view.can_add_line) { return stop(ADD_BLOCK[view.add_block] || old); }
    var groups = statementAdditions(now, pdf, view); var total = selected.reduce(function (n, g) { return n + g.missing; }, 0); var oneByOne = !groups.length;
    if (groups.length) {
      var approved = selectedAdditions(groups, selected);
      if (!approved) { return stop(old); }
      say('Working: adding ' + linesWord(total) + '…');
      var saved = await ask({ action: 'add_statement_lines', statement_id: d.statement.id, revision: now.statement.revision, file_id: file, selected: selected, confirmed: true });
      if (saved && saved.ok) { done.push(linesWord(saved.imported) + ' added'); }
      else if (saved && saved.code === 'pdf_unread') { oneByOne = true; }
      else { return stop((saved && saved.error) || 'The answer was lost. Press Check again to see whether the lines were added.'); }
    }
    if (oneByOne) {
      // other differences are left on this statement, or the server could not read the PDF by itself: each line on its own, checked on its own
      if (selected.some(function (g) { return g.missing !== 1 || g.count !== 1; })) { return stop('The same amount is more than once on this day, so it is not added line by line. Fix the other differences first.'); }
      var words = lineWordsOff(pdf); var added = 0;
      for (var g of selected) {
        say('Working: adding line ' + (added + 1) + ' of ' + selected.length + '…');
        var one = await ask({ action: 'add_statement_line', statement_id: d.statement.id, revision: now.statement.revision, file_id: file, bank_view: bankView === true,
          date: g.date, amount: g.amount, description: String(g.text || '').trim() || 'Statement transaction', confirmed: true,
          read: { lastFour: words.lastFour, kind: words.kind, periodFrom: words.periodFrom, periodTo: words.periodTo, opening: words.opening, closing: words.closing,
            checked: words.checked, unread: words.unread, lines: words.lines } });
        if (!one || !one.ok) { if (added) { done.push(linesWord(added) + ' added'); } return stop(g.date + ' ' + money(Math.abs(g.amount)) + ': ' + ((one && one.error) || 'the answer was lost. Press Check again to see whether it was added.')); }
        added++;
      }
      done.push(linesWord(added) + ' added');
    }
    // 3. the month
    say('Working: checking the whole statement again…');
    now = await ask({ action: 'detail', statement_id: d.statement.id });
    if (!now || !now.ok) { return stop('The statement could not be read back. Press Check again.'); }
    var end = await reconcileReadyMonth(now, pdf, ask);
    var locked = end.kind === 'reconciled';
    return { ok: true, locked: locked, changed: true, text: 'Done: ' + done.join('; ') + '. ' + (locked ? 'The statement and the Hub agree, difference 0.00. The month is reconciled and locked.' :
      'The month stays open. ' + String(end.text || '').replace(/^Not reconciled automatically — nothing was ticked\. /, '')) + ' New lines have no category yet: give them one under Bank transactions.' };
  } catch (e) { return stop((e && e.message) || 'The answer was lost. Press Check again to see what was saved.'); }
}

async function reconcileReadyMonth(d, read, ask) {
  var s = d.statement;
  var validPdf = read && read.checked && !read.unread && read.lastFour === d.account.last_four && read.kind === d.account.kind &&
    read.periodFrom === s.period_from && read.periodTo === s.period_to && Number.isSafeInteger(read.opening) &&
    read.opening === d.sum.opening && Number.isSafeInteger(read.closing) && read.closing === s.closing_minor;
  if (d.archive && d.archive.reconciled && (!read || read.lastFour !== d.account.last_four || read.kind !== d.account.kind ||
      read.periodFrom !== s.period_from || read.periodTo !== s.period_to || !Number.isSafeInteger(read.closing) || read.closing !== s.closing_minor)) {
    return { kind: 'recheck', text: 'The latest saved PDF does not confirm the archived account, period and closing balance.' };
  }
  if (!canVerifyAfterOpen(d) && !(d.archive && d.archive.reconciled) && validPdf && d.sum.difference === 0 && !d.chain_break && !d.gap && !s.changed_lines &&
      !d.missing_lines.length && d.lines.some(function (line) { return line.cleared; })) {
    return finishBulkReconcile(ask, d, 'reconcile', 'Reconciled and locked with the saved ticks.');
  }
  var result = await reconcileSavedStatement(d, read, ask);
  if (result.kind === 'archive') {
    var latest = await ask({ action: 'detail', statement_id: s.id });
    if (!latest || !latest.ok || latest.statement.effective !== 'reconciled') {
      return { kind: 'recheck', text: result.text };
    }
  }
  if (result.kind === 'recheck' && !canVerifyAfterOpen(d) && !(d.archive && d.archive.reconciled) && validPdf && d.company === 'ktc' && !d.chain_break && !d.gap) {
    var ledger = await ask({ action: 'compare_lines', statement_id: s.id });
    if (ledger && ledger.ok && (!ledger.bank_available || (beforeBankFeed(d, ledger) && verifiedSegment(d, read))) && ledger.can_reconcile_wave &&
        ledger.hub_opening === read.opening && compareSavedStatement(d, read, ledger).status === 'agrees') {
      return finishBulkReconcile(ask, d, 'reconcile_wave', 'Reconciled and locked on KTC’s Wave record.');
    }
  }
  return result;
}

async function finishBulkReconcile(ask, d, action, text) {
  var s = d.statement;
  var saved = await ask({ action: action, statement_id: s.id, revision: s.revision });
  if (saved && saved.ok) { return { kind: 'reconciled', text: text }; }
  if (saved && (saved.lost || saved.code === 'revision')) {
    var latest = await ask({ action: 'detail', statement_id: s.id });
    if (latest && latest.ok && latest.statement.effective === 'reconciled') {
      return { kind: 'reconciled', text: 'Verified from the saved statement: reconciled and locked.' };
    }
  }
  return { kind: 'recheck', text: (saved && saved.error) || 'The Hub could not confirm the reconciliation.' };
}
// the open KTC statements the server compared with a reconciled 2025 archive month of the same account and found equal (closing to the
// cent, dates lined up), oldest first — the chain is built month by month
export function acceptableArchive(grid) {
  return ((grid && grid.statements) || []).filter(function (s) {
    return s && s.company === 'ktc' && s.effective === 'open' && s.reopened !== true && s.archive_check && s.archive_check.state === 'agrees' && Number.isSafeInteger(s.revision);
  }).sort(function (a, b) { return a.period_to < b.period_to ? -1 : a.period_to > b.period_to ? 1 : 0; });
}
var KIND_COLOR = { archive: '#16a34a', reconciled: '#16a34a', recheck: '#ca8a04', kept: '#a3a3a3', none: '#a3a3a3' };
function Notice(props) {
  var n = props.notice; if (!n || !n.text) { return null; }
  return <div role="status" style={{ borderLeft: '4px solid ' + (KIND_COLOR[n.kind] || C.dim), background: '#111', padding: '6px 10px', marginTop: 8, fontSize: 13 }}>
    <b style={{ color: KIND_COLOR[n.kind] || C.dim }}>{n.kind === 'recheck' ? 'RECHECK' : n.kind === 'reconciled' ? 'RECONCILED' : n.kind === 'archive' ? 'RECONCILED (2025 ARCHIVE)' : 'SAVED'}</b> {n.text}
  </div>;
}

export default function BankStatementsPortal({ refreshVersion = 0 } = {}) {
  var [grid, setGrid] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState('');
  var [openId, setOpenId] = useState(null);
  var [notice, setNotice] = useState(null);      // v55.83-AHD — what happened right after the last save { id, kind, text }
  var [accepting, setAccepting] = useState('');
  var [upload, setUpload] = useState(null);     // { company, account_key, from, to, statement_id } when the add form is open
  var [multi, setMulti] = useState(false);       // v55.83-AGY — "+ Add many PDFs" open
  var [showArchive, setShowArchive] = useState(false);
  var [addAcct, setAddAcct] = useState(false);
  var [bulkRun, setBulkRun] = useState(null);
  var [bulkFailures, setBulkFailures] = useState({});
  var bulkRunning = useRef(false);
  var statementRef = useRef(null);
  function openMonth(id) {
    setUpload(null);
    setOpenId(id);
    requestAnimationFrame(function () {
      if (statementRef.current) { statementRef.current.scrollIntoView({ block: 'start' }); }
    });
  }
  var readCache = useRef({});                    // statement id → what the PDF reader found (kept in this browser only)

  function loadGrid() {
    setErr(''); setBusy('Reading the statements…');
    return api({ action: 'grid' }).then(function (j) { setBusy(''); if (j && j.ok) { setGrid(j); } else { setGrid(null); setErr((j && j.error) || 'Could not load.'); } });
  }
  useEffect(function () { loadGrid(); }, []);
  var shownVersion = useRef(refreshVersion);
  useEffect(function () {
    if (shownVersion.current === refreshVersion || busy || upload || multi || accepting || addAcct || bulkRunning.current) return;
    shownVersion.current = refreshVersion;
    loadGrid();
  }, [refreshVersion, busy, upload, multi, accepting, addAcct, bulkRun]);

  var canUpload = !!(grid && grid.companies.some(function (c) { return c.rights.upload; }));
  // v55.83-AHD — statements already uploaded for 2025 archive months whose closing and dates agree: accept them all, oldest first
  // (each one is checked again by the database, the chain included; one that is refused stops nothing else and says why)
  var ktcRights = grid ? ((grid.companies.filter(function (c) { return c.key === 'ktc'; })[0] || {}).rights || {}) : {};
  var acceptable = grid && ktcRights.reconcile ? acceptableArchive(grid) : [];
  function acceptAll() {
    if (accepting || !acceptable.length) { return; }
    var queue = acceptable.slice(); var ok = 0; var refused = [];
    setAccepting('Accepting ' + queue.length + ' month' + (queue.length === 1 ? '' : 's') + ' from the 2025 archive…');
    function next() {
      if (!queue.length) {
        setAccepting('');
        setNotice({ id: null, kind: refused.length ? 'recheck' : 'archive', text: ok + ' month' + (ok === 1 ? '' : 's') + ' accepted as reconciled from the 2025 archive.' + (refused.length ? ' Not accepted: ' + refused.join(' · ') : '') });
        loadGrid(); return;
      }
      var s = queue.shift();
      api({ action: 'archive_accept', statement_id: s.id, revision: s.revision }).then(function (j) {
        if (j && j.ok) { ok++; next(); return; }
        if (j && j.code === 'archive_not_installed') { setAccepting(''); setNotice({ id: null, kind: 'archive', text: j.error }); return; }
        refused.push(s.period_from + ' to ' + s.period_to + ': ' + ((j && j.error) || 'no answer')); next();
      });
    }
    next();
  }
  async function reconcileAccount(row, queue) {
    if (bulkRunning.current || accepting || !queue.length) { return; }
    bulkRunning.current = true;
    var run = { company: row.company, accountKey: row.key, total: queue.length, checked: 0 };
    setBulkRun(run);
    try {
      var results = await reconcileAccountStatements(queue, function (result, checked) {
        setBulkRun({ ...run, checked: checked });
        setBulkFailures(function (previous) {
          var next = Object.assign({}, previous);
          if (result.kind === 'recheck') { next[result.id] = result.text; } else { delete next[result.id]; }
          return next;
        });
      });
      await loadGrid();
      setBulkRun({ ...run, checked: queue.length, results: results });
    } catch (error) {
      setBulkRun({ ...run, results: [], error: 'Check interrupted. Refresh to verify the saved months before retrying.' });
    } finally {
      bulkRunning.current = false;
    }
  }
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 18, fontWeight: 800, margin: 0 }}>Bank statements &amp; reconciliation</h2>
        <span style={{ color: C.dim, fontSize: 13 }}>The real statement PDFs from the banks and card companies, and each statement reconciled against the Hub&apos;s bank lines.</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          {grid && grid.companies.some(function (c) { return c.rights.payroll; }) &&
            <button type="button" style={Object.assign({}, btn, on)} aria-expanded={showArchive}
              onClick={function () { setShowArchive(!showArchive); }}>View or download PDFs</button>}
          {canUpload && <button type="button" style={btn} onClick={function () { setUpload({}); setMulti(false); setOpenId(null); }}>+ Add a statement PDF</button>}
          {canUpload && <button type="button" style={btn} onClick={function () { setMulti(true); setUpload(null); setOpenId(null); }}>+ Add many PDFs</button>}
          {grid && grid.super_admin && <BankCompanyForm submit={api} onCreated={loadGrid} />}
          {grid && grid.super_admin && <button type="button" style={btn} onClick={function () { setAddAcct(!addAcct); }}>+ Account not in the bank feed</button>}
          <button type="button" style={btn} onClick={loadGrid}>Refresh</button>
        </span>
      </div>
      {showArchive && grid && <StatementDownloads grid={grid} />}
      <Legend />
      {acceptable.length > 0 && <div style={{ marginTop: 6, fontSize: 13, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={Object.assign({}, btn, { background: C.green, color: '#fff', fontWeight: 700 })} disabled={!!accepting || !!(bulkRun && !bulkRun.results)} onClick={acceptAll}>Accept the 2025 archive months that agree ({acceptable.length})</button>
        <span style={{ color: C.dim }}>Their PDF closing equals the archive closing to the cent and the dates line up. Each is checked again by the database, oldest first.</span>
        {accepting && <span style={{ color: C.dim }}>{accepting}</span>}
      </div>}
      {notice && !notice.id && <Notice notice={notice} />}
      {err && <div style={{ color: '#fca5a5', marginTop: 8 }}>{err}</div>}
      {busy && <div style={{ color: C.dim, marginTop: 8 }}>{busy}</div>}
      {addAcct && grid && <AddAccount grid={grid} onDone={function () { setAddAcct(false); loadGrid(); }} />}
      {multi && grid && <MultiUpload grid={grid} onClose={function () { setMulti(false); }} onDone={loadGrid}
        onSaved={function (sid, read) { if (read) { readCache.current[sid] = read; } }} onOpen={function (sid) { setUpload(null); setOpenId(sid); }} />}
      {upload && grid && <UploadForm grid={grid} preset={upload} onCancel={function () { setUpload(null); }}
        onSaved={function (sid, read, result) { if (read) { readCache.current[sid] = read; } setNotice(result && result.text ? { id: sid, kind: result.kind, text: result.text } : null); setUpload(null); loadGrid(); setOpenId(sid); }} />}
      {grid && <Grid grid={grid} openId={openId} bulkRun={bulkRun} bulkFailures={bulkFailures} bulkBusy={!!accepting || !!(bulkRun && !bulkRun.results)} onReconcile={reconcileAccount}
        onOpen={openMonth}
        onEmpty={function (company, key, ym) { setOpenId(null); setUpload({ company: company, account_key: key, from: ym + '-01', to: monthEnd(ym) }); }} />}
      <div ref={statementRef} style={{ scrollMarginTop: 70 }}>
      {openId && <StatementPanel refreshVersion={refreshVersion} key={openId} id={openId} acceptable={acceptable} readCache={readCache} notice={notice && notice.id === openId ? notice : null} onClose={function () { setOpenId(null); }} onOpen={function (sid) { setNotice(null); setOpenId(sid); }} onChanged={loadGrid}
        onAddFile={function (d) { setUpload({ company: d.company, account_key: d.statement.account_key, from: d.statement.period_from, to: d.statement.period_to, statement_id: d.statement.id }); }} />}
      </div>
    </div>
  );
}

function BulkReconcileResults({ run, onOpen, statements }) {
  // A manual confirmation can resolve a previous bulk warning while the grid stays open.
  if (run.results && statements) {
    var done = new Set(statements.filter(s => s.effective === 'reconciled').map(s => s.id));
    run = { ...run, results: run.results.map(r => r.kind === 'recheck' && done.has(r.id) ? { ...r, kind:'reconciled' } : r) };
  }
  var failures = run.results ? run.results.filter(function (r) { return r.kind === 'recheck'; }) : [];
  var reconciled = run.results ? run.results.filter(function (r) { return r.kind === 'reconciled' || r.kind === 'archive'; }).length : 0;
  var kept = run.total - reconciled - failures.length;
  function review(r) {
    return <div key={r.id} style={{ marginTop: 6, color: '#fca5a5' }}>
      <button type="button" style={btn} onClick={function () { onOpen(r.id); }}>Open {monthLabel(r.period)}</button>
      <div>{r.next || r.text}</div>
      {r.next && <details><summary style={{ cursor: 'pointer' }}>Full check</summary>{r.text}</details>}
    </div>;
  }
  return <div style={{ marginTop: 6, width: 260, maxWidth: '75vw', whiteSpace: 'normal', fontSize: 12, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
    <strong role="status">{run.error || (run.results
      ? run.checked + ' checked · ' + reconciled + ' reconciled · ' + failures.length + ' to review' + (kept ? ' · ' + kept + ' already resolved' : '')
      : run.checked < run.total ? 'Checking ' + (run.checked + 1) + ' of ' + run.total + '…' : 'Refreshing balances…')}</strong>
    {run.results && run.results.some(function (r) { return r.started; }) && <div>First statement opening approved from the PDF.</div>}
    {failures.length > 0 && review(failures[0])}
    {failures.length > 1 && <details style={{ marginTop: 6 }}>
      <summary style={{ cursor: 'pointer' }}>Other months to review ({failures.length - 1})</summary>
      <div style={{ maxHeight: 230, overflowY: 'auto' }}>{failures.slice(1).map(review)}</div>
    </details>}
  </div>;
}

function StatementDownloads({ grid }) {
  var companyNames = new Map(grid.companies.filter(function (c) { return c.rights.payroll; }).map(function (c) { return [c.key, c.name]; }));
  var withFiles = new Set(grid.statements.filter(function (s) { return s.files > 0; }).map(function (s) { return s.company + '|' + s.account_key; }));
  var accounts = grid.accounts.filter(function (a) { return companyNames.has(a.company) && withFiles.has(a.company + '|' + a.account_key); });
  var [selected, setSelected] = useState(function () { return accounts.map(function (a) { return a.company + '|' + a.account_key; }); });
  var [from, setFrom] = useState(grid.from);
  var [to, setTo] = useState(grid.to);
  var [files, setFiles] = useState(null);
  var [working, setWorking] = useState('');
  var [error, setError] = useState('');

  async function findFiles() {
    if (!selected.length) { return; }
    setWorking('Finding PDFs…'); setFiles(null); setError('');
    try {
      var result = await api({ action: 'download_manifest', accounts: selected, from: from, to: to });
      if (!result || !result.ok || !Array.isArray(result.files)) { throw new Error((result && result.error) || 'The PDFs could not be listed.'); }
      setFiles(result.files.slice().sort(function (a, b) {
        return a.company.localeCompare(b.company) || a.account_key.localeCompare(b.account_key) ||
          a.period_to.localeCompare(b.period_to) || a.id.localeCompare(b.id);
      }));
    } catch (e) { setError(e.message); } finally { setWorking(''); }
  }
  useEffect(function () { findFiles(); }, []);

  function updateSelection(key) {
    setSelected(function (current) { return current.includes(key) ? current.filter(function (k) { return k !== key; }) : current.concat(key); });
    setFiles(null); setError('');
  }

  async function viewFile(file) {
    var viewer = window.open('', '_blank');
    if (!viewer) { setError('Allow pop-ups to open this PDF.'); return; }
    viewer.opener = null;
    setWorking('Opening PDF…'); setError('');
    try {
      var buffer = await fetchPdf(file.id);
      var href = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
      viewer.location.href = href;
      setTimeout(function () { URL.revokeObjectURL(href); }, 300000);
    } catch (e) { viewer.close(); setError(e.message); } finally { setWorking(''); }
  }

  async function downloadFiles() {
    if (!files || !files.length) { return; }
    if (files.reduce(function (n, f) { return n + f.bytes; }, 0) > MULTI_MAX_TOTAL_BYTES) {
      setError('Choose a shorter period or fewer accounts to keep the download under 300 MB.'); return;
    }
    setError(''); setWorking('Preparing the ZIP…');
    try {
      var mod = await import('xlsx');
      var cfb = mod.CFB || mod.default.CFB;
      var zip = cfb.utils.cfb_new();
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        setWorking('Reading PDF ' + (i + 1) + ' of ' + files.length + '…');
        var bytes = new Uint8Array(await fetchPdf(f.id));
        var company = companyNames.get(f.company) || f.company;
        var accountName = (f.bank || 'Bank') + ' ' + f.last_four + ' (' + f.account_key.replace(/[^a-z0-9-]/gi, '-') + ')';
        var folder = [company, accountName].map(function (value) { return value.replace(/[^a-z0-9() -]/gi, '_'); }).join('/');
        cfb.utils.cfb_add(zip, folder + '/' + f.period_to + ' ' + f.id + '.pdf', bytes);
      }
      var blob = new Blob([cfb.write(zip, { fileType: 'zip', type: 'array' })], { type: 'application/zip' });
      var href = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = href; link.download = 'Bank statements ' + from + ' to ' + to + '.zip';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(function () { URL.revokeObjectURL(href); }, 60000);
    } catch (e) { setError(e.message); } finally { setWorking(''); }
  }

  return <section style={Object.assign({}, panel, { marginTop: 12 })} aria-label="Archived PDFs">
    <strong>Archived PDFs</strong>
    {accounts.length === 0 ? <p style={{ color: C.dim }}>There are no archived PDFs for accounts you can open.</p> : <>
      <fieldset disabled={!!working} style={{ border: 0, padding: 0, margin: '8px 0' }}>
        <legend>Accounts</legend>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {accounts.map(function (a) {
            var key = a.company + '|' + a.account_key;
            return <label key={key}><input type="checkbox" checked={selected.includes(key)} onChange={function () { updateSelection(key); }} /> {companyNames.get(a.company)} · {a.bank_name} {lastFourLabel(a.last_four)}</label>;
          })}
        </div>
      </fieldset>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <label>From <input type="date" style={ctl} value={from} min={grid.from} max={to || grid.to} disabled={!!working} onChange={function (e) { setFrom(e.target.value); setFiles(null); }} /></label>
        <label>Through <input type="date" style={ctl} value={to} min={from || grid.from} max={grid.to} disabled={!!working} onChange={function (e) { setTo(e.target.value); setFiles(null); }} /></label>
        <button type="button" style={btn} disabled={!!working || !selected.length || !from || !to || from > to} onClick={findFiles}>Show PDFs</button>
        {files && files.length > 0 && <button type="button" style={Object.assign({}, btn, on)} disabled={!!working} onClick={downloadFiles}>Download {files.length} as ZIP</button>}
      </div>
    </>}
    {working && <p role="status" style={{ color: C.dim }}>{working}</p>}
    {error && <p role="alert" style={{ color: '#fca5a5' }}>{error}</p>}
    {files && files.length === 0 && <p style={{ color: C.dim }}>No archived PDFs for those accounts in this period.</p>}
    {files && files.length > 0 && <div style={{ maxHeight: 340, overflow: 'auto', marginTop: 8 }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={head} scope="col">Account</th><th style={head} scope="col">Statement period</th><th style={head} scope="col">PDF</th></tr></thead>
        <tbody>{files.map(function (f) {
          return <tr key={f.id}>
            <td style={cell}>{companyNames.get(f.company)} · {f.bank} {lastFourLabel(f.last_four)}</td>
            <td style={cell}>{f.period_from} to {f.period_to}</td>
            <td style={cell}><button type="button" style={btn} disabled={!!working} onClick={function () { viewFile(f); }}>Open PDF</button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
  </section>;
}

function Legend() {
  var items = [['reconciled', 'Reconciled'], ['recheck', 'Recheck / difference'], ['open', 'Needs reconciliation'], ['none', 'Outside reporting period or not yet due'], ['archive', '2025 KTC archive reconciliation']];
  return <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', margin: '10px 0 4px', fontSize: 12, color: C.dim }}>
    {items.map(function (i) { return <span key={i[0]}><span style={Object.assign(block(STATUS_COLOR[i[0]]), { minWidth: 14, textAlign: 'center' })}>{STATUS_MARK[i[0]] || ' '}</span>{i[1]}</span>; })}
    <span><span style={Object.assign(block(C.amber), { color: '#000', fontSize: 9 })}>RECHECK</span>under a month: the new PDF does not agree with the 2025 archive (the archive stays reconciled; hover for the difference)</span>
    <span>Months are by the statement&apos;s END date.</span>
    <span><b style={{ background: '#facc15', color: '#111827', padding: '2px 6px', marginRight: 5 }}>?</b>Missing statement PDF · upload the file for this month</span>
  </div>;
}

function Grid(props) {
  var g = props.grid; var ms = months(); var today = todayET();
  var bulkFailures = props.bulkFailures || {};
  var rows = useMemo(function () {
    var list = g.accounts.map(function (a) { return { company: a.company, key: a.account_key, kind: a.kind, last_four: a.last_four, bank_name: a.bank_name, source: a.source }; });
    // 2025 KTC archive months of accounts that are no longer in the feed still get a row
    g.archive.forEach(function (x) {
      if (!list.some(function (r) { return r.company === 'ktc' && r.last_four === x.last_four && r.kind === 'bank'; })) {
        list.push({ company: 'ktc', key: 'archive:' + x.last_four, kind: 'bank', last_four: x.last_four, bank_name: 'Archive only', source: 'archive' });
      }
    });
    var order = {}; g.companies.forEach(function (c, i) { order[c.key] = i; });
    return list.sort(function (a, b) { return (order[a.company] - order[b.company]) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || String(a.last_four).localeCompare(String(b.last_four)); });
  }, [g]);
  var byCell = useMemo(function () {
    var m = {};
    g.statements.forEach(function (s) { var k = s.company + '|' + s.account_key + '|' + s.period_to.substring(0, 7); (m[k] = m[k] || []).push(s); });
    return m;
  }, [g]);
  var arch = useMemo(function () { var m = {}; g.archive.forEach(function (x) { m[x.last_four + '|' + x.month] = x; }); return m; }, [g]);
  var names = {}; g.companies.forEach(function (c) { names[c.key] = c; });
  if (!rows.length) { return <div style={Object.assign({}, panel, { color: C.dim })}>No bank or card accounts are open to you yet.</div>; }
  // v55.83-AHD: one shared rule (monthCellStatus, also used by the Home board and the report): a month the 2025 archive shows as
  // reconciled stays "Reconciled (2025 archive)" after its PDF is uploaded; when the PDF does not agree, a separate amber Recheck note
  function cellFor(r, ym) {
    var list = byCell[r.company + '|' + r.key + '|' + ym] || [];
    var archRow = r.company === 'ktc' && r.kind === 'bank' ? arch[r.last_four + '|' + ym] || null : null;
    var c = monthCellStatus(list, archRow);
    var failed = list.find(function (s) { return s.effective !== 'reconciled' && bulkFailures[s.id]; });
    if (failed) {
      c.status = 'open'; c.id = failed.id;
      c.title += '\nBulk reconciliation needs review: ' + bulkFailures[failed.id];
    }
    if (c.status === 'none') { c.title = 'No statement ending in ' + monthLabel(ym); }
    c.missingPdf = isMissingStatementPdf(ym, today, g.floor, list);
    if (c.missingPdf) { c.title = 'Missing statement PDF for ' + monthLabel(ym) + '. Upload the PDF for this account. ' + c.title; }
    return c;
  }
  return (
    <div style={{ overflowX: 'auto', border: '1px solid ' + C.line, marginTop: 8 }}>
      <table style={{ borderCollapse: 'collapse', minWidth: '100%' }}>
        <thead><tr>
          <th style={Object.assign({}, head, { position: 'sticky', left: 0, zIndex: 2, minWidth: 230 })}>Account</th>
          {ms.map(function (ym) { return <th key={ym} style={Object.assign({}, head, { textAlign: 'center', padding: '5px 3px', minWidth: 42 })}>{monthLabel(ym)}</th>; })}
        </tr></thead>
        <tbody>
          {rows.map(function (r) {
            var rights = names[r.company] ? names[r.company].rights : {};
            var queue = rights.reconcile && rights.payroll ? accountReconcileQueue(g.statements, r.company, r.key) : [];
            var run = rights.reconcile && rights.payroll && props.bulkRun && props.bulkRun.company === r.company &&
              props.bulkRun.accountKey === r.key ? props.bulkRun : null;
            return <tr key={r.company + r.key}>
              <td style={Object.assign({}, cell, { position: 'sticky', left: 0, background: C.panel, zIndex: 1, whiteSpace: 'nowrap' })}>
                <b>{names[r.company] ? names[r.company].name : r.company}</b> · {r.bank_name || (r.kind === 'card' ? 'Card' : 'Bank')} {lastFourLabel(r.last_four)}
                <span style={{ color: C.dim, fontSize: 11 }}>{r.kind === 'card' ? ' card' : ''}{r.source === 'manual' ? ' (added by hand)' : ''}</span>
                {queue.length > 0 && <div style={{ marginTop: 4 }}><button type="button" style={Object.assign({}, btn, { padding: '5px 9px', fontSize: 12, fontWeight: 700, background: '#1d4ed8', color: '#fff' })}
                  disabled={props.bulkBusy} onClick={function () { props.onReconcile(r, queue); }}>{run && !run.results ? 'Reconciling…' : 'Reconcile all months (' + queue.length + ')'}</button></div>}
                {rights.manage && rights.approve && queue.length > 0 &&                   <div style={{ maxWidth: 260, whiteSpace: 'normal', color: C.dim, fontSize: 11 }}>For a new account, this also saves and approves the verified first PDF opening.</div>}
                {run && <BulkReconcileResults run={run} statements={g.statements} onOpen={props.onOpen} />}
              </td>
              {ms.map(function (ym) {
                var c = cellFor(r, ym);
                var click = c.id ? function () { props.onOpen(c.id); } : (c.status === 'none' && rights.upload && r.source !== 'archive' ? function () { props.onEmpty(r.company, r.key, ym); } : null);
                var sel = c.id && c.id === props.openId;
                var MonthControl = click ? 'button' : 'div';
                var onlyMissing = c.missingPdf && c.status === 'none';
                var basis = c.status === 'reconciled' ? c.basis : null;
                var mark = basis === 'archive' ? 'A✓' : basis === 'wave' ? 'W✓' : basis === 'note' ? 'N✓' : STATUS_MARK[c.status];
                var label = (click ? (c.id ? 'View statement' : 'Add statement') + ' for ' : '') +
                  lastFourLabel(r.last_four) + ' in ' + monthLabel(ym) + ', ' + (STATUS_LABELS[basis] || STATUS_LABELS[c.status]) +
                  (c.count > 1 ? ', ' + c.count + ' statements' : '') + (c.missingPdf ? ', PDF missing' : '');
                return <td key={ym} title={c.title} style={{ padding: 2, borderBottom: '1px solid ' + C.line }}>
                  <MonthControl type={click ? 'button' : undefined} role={click ? undefined : 'img'} onClick={click || undefined} aria-label={label}
                    style={{ display: 'block', width: '100%', border: 0, padding: 0, cursor: click ? 'pointer' : 'default',
                      background: onlyMissing ? '#facc15' : basis === 'note' ? C.amber : STATUS_COLOR[c.status],
                      color: onlyMissing ? '#111827' : basis === 'note' ? '#000' : '#fff', fontWeight: 700, fontSize: onlyMissing ? 14 : 11,
                      textAlign: 'center', whiteSpace: 'nowrap', height: 20, lineHeight: '20px', outline: sel ? '2px solid #fff' : undefined }}>
                    {mark}{c.count > 1 ? '×' + c.count : ''}
                    {c.missingPdf && <span aria-label="PDF missing" style={{ color: '#111827', background: '#facc15', fontWeight: 900, marginLeft: onlyMissing ? 0 : 3, padding: '1px 3px' }}>?</span>}
                  </MonthControl>
                  {c.note && <div data-recheck="1" style={{ background: C.amber, color: '#000', fontWeight: 800, fontSize: 9, textAlign: 'center', height: 11, lineHeight: '11px' }}>RECHECK</div>}
                </td>;
              })}
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}

function AddAccount(props) {
  var [f, setF] = useState({ company: props.grid.companies[0] ? props.grid.companies[0].key : 'ktc', kind: 'bank', last_four: '', bank_name: '', is_private: false });
  var [msg, setMsg] = useState('');
  function set(k, v) { var n = Object.assign({}, f); n[k] = v; setF(n); }
  function save() {
    setMsg('Saving…');
    api(Object.assign({ action: 'add_account' }, f)).then(function (j) { if (j && j.ok) { props.onDone(); } else { setMsg((j && j.error) || 'Not saved.'); } });
  }
  return <div style={panel}>
    <b>Add an account that is not in the bank feed</b> <span style={{ color: C.dim, fontSize: 12 }}>(an old or closed account whose statements you have). Last 4 digits only.</span>
    <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <select style={ctl} value={f.company} onChange={function (e) { set('company', e.target.value); }}>{props.grid.companies.map(function (c) { return <option key={c.key} value={c.key}>{c.name}</option>; })}</select>
      <select style={ctl} value={f.kind} onChange={function (e) { set('kind', e.target.value); }}><option value="bank">Bank account</option><option value="card">Credit card</option></select>
      <input style={Object.assign({}, ctl, { width: 70 })} placeholder="1234" maxLength={4} value={f.last_four} onChange={function (e) { set('last_four', e.target.value.replace(/\D/g, '').substring(0, 4)); }} />
      <input style={Object.assign({}, ctl, { width: 200 })} placeholder="Bank name" maxLength={60} value={f.bank_name} onChange={function (e) { set('bank_name', e.target.value); }} />
      <label style={{ fontSize: 12, color: C.dim }}><input type="checkbox" checked={f.is_private} onChange={function (e) { set('is_private', e.target.checked); }} /> private</label>
      <button type="button" style={btn} onClick={save}>Add</button>
      {msg && <span style={{ color: C.dim, fontSize: 12 }}>{msg}</span>}
    </div>
  </div>;
}

function UploadForm(props) {
  var g = props.grid; var p = props.preset || {};
  var uploadable = g.companies.filter(function (c) { return c.rights.upload; });
  var [company, setCompany] = useState(p.company || (uploadable[0] ? uploadable[0].key : ''));
  var [key, setKey] = useState(p.account_key || '');
  var [from, setFrom] = useState(p.from || '');
  var [to, setTo] = useState(p.to || '');
  var [closing, setClosing] = useState('');
  var [closingSource, setClosingSource] = useState('typed');
  var [file, setFile] = useState(null);       // { name, size, buf, sha }
  var [found, setFound] = useState(null);     // the whole reader answer
  var [confirmed, setConfirmed] = useState(false);
  var [reading, setReading] = useState(false);
  var readRequest = useRef(0);
  var [msg, setMsg] = useState('');
  var [saving, setSaving] = useState(false);
  var fixed = !!p.statement_id;
  var accounts = g.accounts.filter(function (a) { return a.company === company; });
  var account = accounts.filter(function (a) { return a.account_key === key; })[0] || null;
  var verification = found ? multiFromRead(found, account ? account.last_four : '') : null;
  var read = account && verification && verification.seg;

  function applyRead(r, acc) {
    var seg = acc ? multiFromRead(r, acc.last_four).seg : null;
    if (!fixed) {
      setFrom(seg && seg.periodFrom ? seg.periodFrom : p.from || '');
      setTo(seg && seg.periodTo ? seg.periodTo : p.to || '');
    }
    var hasClosing = !!seg && seg.closing !== null && seg.closing !== undefined;
    setClosing(hasClosing ? centsText(seg.closing).replace('−', '-') : '');
    setClosingSource(hasClosing ? 'read' : 'typed');
  }
  function pick(e) {
    var f = e.target.files && e.target.files[0]; if (!f) { return; }
    var request = ++readRequest.current;
    setFile(null); setFound(null); setConfirmed(false); setReading(false); setMsg('');
    applyRead(null, null);
    if (f.size > MAX_BYTES) { setMsg('This file is bigger than 50 MB.'); return; }
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { setMsg('Choose the statement PDF.'); return; }
    setReading(true);
    setMsg('Reading the PDF here in your browser…');
    f.arrayBuffer().then(function (buf) {
      return sha256Hex(buf).then(function (sha) {
        return readPages(buf).then(function (pages) { return readStatement(pages); }, function () { return { accounts: [], warnings: ['This PDF could not be read automatically (it may be protected or a scanned picture). Type the dates and the closing balance; tick the lines by hand.'] }; }).then(function (r) {
          return { file: { name: f.name, size: f.size, buf: buf, sha: sha }, read: r };
        });
      });
    }).then(function (result) {
      if (request !== readRequest.current) { return; }
      var r = result.read;
      setFile(result.file);
      setFound(r);
      // Auto-select only when the same last four identify exactly one accessible account.
      var acc = account;
      if (!acc && !fixed) {
        var fours = multiFromRead(r).fours;
        if (fours.length === 1) {
          var choices = g.accounts.filter(function (a) { return a.last_four === fours[0] && uploadable.some(function (c) { return c.key === a.company; }); });
          if (choices.length === 1) { acc = choices[0]; setCompany(acc.company); setKey(acc.account_key); }
        }
      }
      applyRead(r, acc);
      setMsg('');
    }).catch(function () {
      if (request === readRequest.current) { setMsg('The file could not be read in this browser.'); }
    }).finally(function () {
      if (request === readRequest.current) { setReading(false); }
    });
  }
  function chooseAccount(k) { setKey(k); setConfirmed(false); var acc = accounts.find(function (a) { return a.account_key === k; }); if (found) { applyRead(found, acc); } }
  var closingMinor = closing.trim() === '' ? null : parseCents(closing);
  var accountVerified = account && verification && (verification.match || (verification.needs_confirm && confirmed));
  var ready = file && accountVerified && from && to && from <= to && (closing.trim() === '' || closingMinor !== null) && !reading && !saving;

  function save() {
    if (!ready) { return; }
    setSaving(true); setMsg('Making a private upload place…');
    var common = { company: company, account_key: key, sha256: file.sha, bytes: file.size, statement_id: p.statement_id || null };
    api(Object.assign({ action: 'upload_start', period_from: from, period_to: to }, common)).then(function (st) {
      if (!st || !st.ok) { throw new Error((st && st.error) || 'The upload could not start.'); }
      setMsg('Sending the PDF to the private store…');
      var blob = new Blob([file.buf], { type: 'application/pdf' });
      return supabase.storage.from(st.bucket).uploadToSignedUrl(st.path, st.token, blob, { contentType: 'application/pdf' }).then(function (u) {
        if (u && u.error) { throw new Error('The upload did not go through: ' + (u.error.message || 'try again') + '.'); }
        setMsg('Checking the file on the server…');
        return api(Object.assign({ action: 'upload_done', file_id: st.file_id, ticket: st.ticket, expires_at: st.expires_at, period_from: st.period_from, period_to: st.period_to,
          closing_minor: closingMinor, closing_source: closingSource }, common));
      });
    }).then(function (d) {
      if (!d || !d.ok) { throw new Error((d && d.error) || 'Not saved.'); }
      // v55.83-AHD — saved. Now: the 2025 archive (accept when it agrees), or reconcile by itself only when nothing is left to judge
      setMsg('Saved. Checking it against the 2025 archive / the Hub bank lines…');
      var rights = (uploadable.filter(function (c) { return c.key === company; })[0] || {}).rights || {};
      return afterUploadSteps(d, read, rights).then(function (res) { props.onSaved(d.statement_id, read, res); }, function () { props.onSaved(d.statement_id, read, { kind: 'none', text: 'Saved. The automatic check did not finish: open the statement to reconcile it.' }); });
    }).catch(function (e) { setSaving(false); setMsg((e && e.message) || 'Not saved.'); });
  }
  return <div style={panel}>
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
      <b>{fixed ? 'Add another PDF to this statement' : 'Add a statement PDF'}</b>
      <span style={{ color: C.dim, fontSize: 12 }}>Any bank or credit-card statement, exactly as the bank sent it (up to 50 MB). It is read in your browser; only the last 4 digits of the account are used.</span>
      <button type="button" style={Object.assign({}, btn, { marginLeft: 'auto' })} onClick={props.onCancel}>Close</button>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '8px 12px', marginTop: 10, alignItems: 'center', maxWidth: 760 }}>
      <span style={{ color: C.dim }}>PDF</span>
      <span><input type="file" accept="application/pdf,.pdf" onChange={pick} disabled={saving} style={{ color: C.text }} />{file && <span style={{ color: C.dim, fontSize: 12 }}> {file.name} · {(file.size / 1048576).toFixed(2)} MB</span>}</span>
      <span style={{ color: C.dim }}>Company</span>
      <select style={ctl} value={company} disabled={fixed || reading || saving} onChange={function (e) { setCompany(e.target.value); setKey(''); setConfirmed(false); if (found) { applyRead(found, null); } }}>{uploadable.map(function (c) { return <option key={c.key} value={c.key}>{c.name}</option>; })}</select>
      <span style={{ color: C.dim }}>Account</span>
      <select style={ctl} value={key} disabled={fixed || reading || saving} onChange={function (e) { chooseAccount(e.target.value); }}>
        <option value="">— choose —</option>
        {accounts.map(function (a) { return <option key={a.account_key} value={a.account_key}>{(a.bank_name || (a.kind === 'card' ? 'Card' : 'Bank')) + ' ' + lastFourLabel(a.last_four) + (a.kind === 'card' ? ' (card)' : '')}</option>; })}
      </select>
      <span style={{ color: C.dim }}>Statement period</span>
      <span><input type="date" style={ctl} value={from} disabled={fixed || saving} onChange={function (e) { setFrom(e.target.value); }} /> to <input type="date" style={ctl} value={to} disabled={fixed || saving} onChange={function (e) { setTo(e.target.value); }} /></span>
      {!fixed && <span style={{ color: C.dim }}>{account && account.kind === 'card' ? 'New balance (owed)' : 'Closing balance'}</span>}
      {!fixed && <span><input style={Object.assign({}, ctl, { width: 160, textAlign: 'right' })} value={closing} placeholder="as printed" disabled={saving} onChange={function (e) { setClosing(e.target.value); setClosingSource('typed'); }} />
        <span style={{ color: C.dim, fontSize: 12 }}> {closing.trim() === '' ? 'can be typed later' : closingMinor === null ? 'not a valid amount' : closingSource === 'read' ? 'read from the PDF' : 'typed'}</span></span>}
    </div>
    {found && <ReaderNote found={found} read={read} verification={verification} account={account} />}
    {account && verification && verification.needs_confirm && <label style={{ display: 'block', marginTop: 8, fontSize: 13 }}>
      <input type="checkbox" checked={confirmed} disabled={saving} onChange={function (e) { setConfirmed(e.target.checked); }} /> This PDF is for {lastFourLabel(account.last_four)}
    </label>}
    <div style={{ marginTop: 10, display: 'flex', gap: 10, alignItems: 'center' }}>
      <button type="button" style={Object.assign({}, btn, ready ? on : { opacity: 0.5 })} disabled={!ready} onClick={save}>Save the statement</button>
      {msg && <span style={{ color: /could not|not |bigger|Choose|did not/.test(msg) && !/Reading|Making|Sending|Checking/.test(msg) ? '#fca5a5' : C.dim, fontSize: 13 }}>{msg}</span>}
    </div>
  </div>;
}

// Read each PDF before assigning it to an account. A suffix that matches several available accounts needs an explicit choice.
// Archive the reviewed PDFs in date order using the same upload checks as for a single statement.
function MultiUpload(props) {
  var g = props.grid;
  var uploadable = g.companies.filter(function (c) { return c.rights.upload; });
  var [company, setCompany] = useState('');
  var [key, setKey] = useState('');
  var [items, setItems] = useState([]);
  var [msg, setMsg] = useState('');
  var [running, setRunning] = useState(false);
  var itemsRef = useRef([]); var seq = useRef(0);
  var rightsByCompany = new Map(uploadable.map(function (c) { return [c.key, c.rights]; }));
  var accounts = g.accounts.filter(function (a) { return rightsByCompany.has(a.company) && (!company || a.company === company); });
  function accountRef(a) { return a.company + '|' + a.account_key; }
  function accountLabel(a) { return (g.companies.find(c => c.key === a.company)?.name || a.company) + ' · ' + (a.bank_name || 'Bank') + ' ' + lastFourLabel(a.last_four); }
  var account = accounts.find(function (a) { return accountRef(a) === key; }) || null;
  function put(list) { itemsRef.current = multiSort(list); setItems(itemsRef.current); }
  function patch(id, fields) { put(itemsRef.current.map(function (it) { return it.id === id ? Object.assign({}, it, fields) : it; })); }

  function pick(e) {
    var files = Array.prototype.slice.call((e.target && e.target.files) || []); e.target.value = '';
    if (!files.length || !accounts.length) { return; }
    if (itemsRef.current.length + files.length > MULTI_MAX_FILES) { setMsg('At most ' + MULTI_MAX_FILES + ' PDFs at a time. Save these first, or choose fewer.'); return; }
    setMsg('');
    var fresh = files.map(function (f) {
      seq.current += 1;
      var notPdf = !/\.pdf$/i.test(f.name) && f.type !== 'application/pdf'; var big = f.size > MAX_BYTES;
      return { id: 'm' + seq.current, name: f.name, size: f.size, file: f, state: notPdf || big ? '' : 'reading', not_pdf: notPdf, too_big: !notPdf && big };
    });
    put(itemsRef.current.concat(fresh));
    var candidates = account ? [account] : accounts;
    var queue = fresh.filter(function (it) { return it.state === 'reading'; });
    function next() {
      if (!queue.length) { return null; }
      var it = queue.shift();
      return it.file.arrayBuffer().then(function (buf) {
        return sha256Hex(buf).then(function (sha) {
          return readPages(buf).then(function (pages) { return readStatement(pages); }, function () { return null; }).then(function (read) {
            var r = assignBatchAccount(read, candidates, account);
            // Keep the original file handle, so only the PDF being read needs a byte buffer.
            patch(it.id, Object.assign({}, r, { state: '', sha: sha, file: r.match || r.needs_confirm || r.needs_account ? it.file : null }));
          });
        });
      }).catch(function () { patch(it.id, { state: 'failed', error: 'This file could not be read in this browser.', file: null }); }).then(next);
    }
    next();
  }
  function saveOne(it) {
    var closingMinor = it.closing === null || it.closing === undefined ? null : it.closing;
    var common = { company: it.account.company, account_key: it.account.account_key, sha256: it.sha, bytes: it.size, statement_id: null };
    var stage = 'start';
    return api(Object.assign({ action: 'upload_start', period_from: it.from, period_to: it.to }, common)).then(function (st) {
      if (!st || !st.ok) { throw new Error((st && st.error) || 'The upload could not start.'); }
      stage = 'send';
      var blob = it.file.slice(0, it.size, 'application/pdf');
      return supabase.storage.from(st.bucket).uploadToSignedUrl(st.path, st.token, blob, { contentType: 'application/pdf' }).then(function (u) {
        if (u && u.error) { throw new Error('The upload did not go through: ' + (u.error.message || 'try again') + '.'); }
        stage = 'done';
        return api(Object.assign({ action: 'upload_done', file_id: st.file_id, ticket: st.ticket, expires_at: st.expires_at, period_from: st.period_from, period_to: st.period_to,
          closing_minor: closingMinor, closing_source: closingMinor === null ? 'typed' : 'read' }, common));
      });
    }).then(function (d) {
      // the last answer was lost: it may have been saved. Never "Not saved" — Refresh shows it; the same PDF again is refused by the server
      if (d && d.lost) { var e = new Error(MULTI_NOT_CONFIRMED); e.unconfirmed = true; throw e; }
      if (!d || !d.ok) { throw new Error((d && d.error) || 'Not saved.'); }
      return d;
    });
  }
  function saveAll() {
    if (running) { return; }
    var st0 = multiStates(itemsRef.current);
    var queue = itemsRef.current.filter(function (it, i) { return st0[i] === 'ready'; }).map(function (it) { return it.id; });
    if (!queue.length) { return; }
    setRunning(true);
    var n = 0; var total = queue.length; var saved = 0;
    function next() {
      if (!queue.length) {
        setRunning(false);
        var c = multiCounts(itemsRef.current);
        setMsg(saved + ' of ' + total + ' saved, each in its own month.' + (c.failed ? ' ' + c.failed + ' not saved — the reason is on its line.' : '') + (c.unconfirmed ? ' ' + c.unconfirmed + ' not confirmed — the answer was lost; press Refresh to see if they were saved (do not add them again until you have looked).' : ''));
        props.onDone(); return;
      }
      var id = queue.shift(); n += 1;
      var idx = -1; itemsRef.current.forEach(function (x, i) { if (x.id === id) { idx = i; } });
      if (idx < 0 || multiStates(itemsRef.current)[idx] !== 'ready') { next(); return; }
      var it = itemsRef.current[idx];
      patch(id, { state: 'saving' }); setMsg('Saving ' + n + ' of ' + total + '…');
      saveOne(it).then(function (d) {
        var sid = d.statement_id;
        saved += 1; patch(id, { state: 'saved', statement_id: sid, file: null });
        if (it.seg && props.onSaved) { props.onSaved(sid, it.seg); }
        // v55.83-AHD — in date order, one at a time, so each month can build on the one before (archive accept / reconcile by itself)
        return afterUploadSteps(d, it.seg || null, rightsByCompany.get(it.account.company)).then(function (res) { patch(id, { after: res }); }, function () { patch(id, { after: { kind: 'none', text: 'The automatic check did not finish: open the statement.' } }); });
      }, function (e) { patch(id, { state: 'failed', error: (e && e.message) || 'Not saved.', unconfirmed: !!(e && e.unconfirmed) }); }).then(next);
    }
    next();
  }
  var states = multiStates(items); var counts = multiCounts(items, states);
  var stColor = { ready: C.green, saved: C.green, failed: C.red, reading: C.grey, saving: C.blue };
  return <div style={panel}>
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
      <b>Add many statement PDFs</b>
      <span style={{ color: C.dim, fontSize: 12 }}>Add PDFs from several accounts at once (up to {MULTI_MAX_FILES} PDFs, 50 MB each). The last four digits identify the account, and the ending date identifies the month. Review any files marked “Needs you” before saving.</span>
      <button type="button" style={Object.assign({}, btn, { marginLeft: 'auto' })} disabled={running} onClick={props.onClose}>Close</button>
    </div>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
      <select style={ctl} value={company} disabled={running || items.length > 0} onChange={function (e) { setCompany(e.target.value); setKey(''); }} aria-label="Company"><option value="">All companies I can upload for</option>{uploadable.map(function (c) { return <option key={c.key} value={c.key}>{c.name}</option>; })}</select>
      <select style={ctl} value={key} disabled={running || items.length > 0} onChange={function (e) { setKey(e.target.value); }} aria-label="Account">
        <option value="">Match PDFs to accounts automatically</option>
        {accounts.map(function (a) { return <option key={accountRef(a)} value={accountRef(a)}>{accountLabel(a)}</option>; })}
      </select>
      <input type="file" multiple accept="application/pdf,.pdf" onChange={pick} disabled={!accounts.length || running} aria-label="Statement PDFs" style={{ color: C.text }} />
      {items.length > 0 && !running && <button type="button" style={btn} onClick={function () { put([]); setMsg(''); }}>Clear the list</button>}
    </div>
    {items.length > 0 && <div style={{ marginTop: 10, overflowX: 'auto' }}>
      <div style={{ fontSize: 13, marginBottom: 6 }}>{counts.total} PDF{counts.total === 1 ? '' : 's'}: {counts.ready} ready{counts.waiting ? ' · ' + counts.waiting + ' need you' : ''}{counts.skipped ? ' · ' + counts.skipped + ' not added' : ''}{counts.reading ? ' · ' + counts.reading + ' reading' : ''}{counts.saved ? ' · ' + counts.saved + ' saved' : ''}{counts.failed ? ' · ' + counts.failed + ' not saved' : ''}{counts.unconfirmed ? ' · ' + counts.unconfirmed + ' not confirmed' : ''}</div>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>
        {['#', 'PDF', 'Account (last 4)', 'Statement dates', 'Closing', 'Status'].map(function (h) { return <th key={h} style={head}>{h}</th>; })}
      </tr></thead><tbody>
        {items.map(function (it, i) {
          var s = states[i]; var skipped = multiSkipped(s);
          var typeDates = !running && (s === 'no_dates' || s === 'bad_dates' || (s === 'confirm' && (!it.from || !it.to)));
          return <tr key={it.id} style={skipped ? { opacity: 0.55 } : null}>
            <td style={cell}>{i + 1}</td>
            <td style={Object.assign({}, cell, { wordBreak: 'break-all' })}>{it.name}<div style={{ color: C.dim, fontSize: 11 }}>{(it.size / 1048576).toFixed(2)} MB</div></td>
            <td style={cell}>{it.match ? <span style={{ color: C.green, fontWeight: 700 }}>{accountLabel(it.account)} ✓</span>
              : it.other || it.mixed_accounts || it.unknown_account ? <span style={{ color: '#fca5a5' }}>ends in {it.fours.join(', ')}</span>
              : it.needs_account ? <select style={ctl} aria-label={'Account for ' + it.name} value="" disabled={running} onChange={function (e) {
                var target = it.choices.find(function (a) { return accountRef(a) === e.target.value; });
                if (target) { patch(it.id, Object.assign(assignBatchAccount(it.read, it.choices, target), { confirmed: false })); }
              }}><option value="">Choose account</option>{it.choices.map(function (a) { return <option key={accountRef(a)} value={accountRef(a)}>{accountLabel(a)}</option>; })}</select>
              : it.needs_confirm && it.account ? <label style={{ fontSize: 12 }}><input type="checkbox" disabled={running || s === 'saved' || s === 'saving'} checked={!!it.confirmed} onChange={function (e) { patch(it.id, { confirmed: e.target.checked }); }} /> This PDF is for {accountLabel(it.account)}</label>
              : <span style={{ color: C.dim }}>—</span>}</td>
            <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{typeDates ? <span>
              <input type="date" style={ctl} value={it.from || ''} onChange={function (e) { patch(it.id, { from: e.target.value }); }} aria-label="Statement start" /> to <input type="date" style={ctl} value={it.to || ''} onChange={function (e) { patch(it.id, { to: e.target.value }); }} aria-label="Statement end" />
            </span> : (it.from || it.to ? (it.from || '?') + ' to ' + (it.to || '?') : <span style={{ color: C.dim }}>—</span>)}</td>
            <td style={num}>{it.closing === null || it.closing === undefined ? <span style={{ color: C.dim }}>{s === 'ready' ? 'type later' : '—'}</span> : money(it.closing)}</td>
            <td style={cell}>
              <span style={block(stColor[s] || (skipped ? C.grey : C.amber))}>{MULTI_WORDS[s] && s !== 'confirm' && s !== 'no_dates' && s !== 'bad_dates' ? (s === 'saved' ? 'SAVED' : s === 'ready' ? 'READY' : s === 'failed' ? (it.unconfirmed ? 'NOT CONFIRMED' : 'NOT SAVED') : s === 'saving' ? 'SAVING' : s === 'reading' ? 'READING' : 'NOT ADDED') : 'NEEDS YOU'}</span>
              <span style={{ fontSize: 12, color: C.dim }}>{s === 'failed' ? it.error : s === 'ready' && !it.checked && it.closing !== null && it.closing !== undefined ? 'Read; check the totals when you reconcile.' : s === 'ready' || s === 'saved' || s === 'saving' || s === 'reading' ? '' : MULTI_WORDS[s]}</span>
              {s === 'saved' && it.statement_id && <button type="button" style={Object.assign({}, btn, { padding: '1px 8px', marginLeft: 6 })} onClick={function () { props.onOpen(it.statement_id); }}>Open</button>}
              {s === 'saved' && it.after && it.after.text && <div style={{ fontSize: 12, marginTop: 3, color: KIND_COLOR[it.after.kind] || C.dim }}>{it.after.text}</div>}
            </td>
          </tr>;
        })}
      </tbody></table>
    </div>}
    <div style={{ marginTop: 10, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <button type="button" style={Object.assign({}, btn, counts.ready && !running && !counts.reading ? on : { opacity: 0.5 })} disabled={!counts.ready || running || counts.reading > 0} onClick={saveAll}>Save all ready ({counts.ready})</button>
      {msg && <span style={{ color: /not saved|not confirmed|At most|bigger|could not/i.test(msg) ? '#fca5a5' : C.dim, fontSize: 13 }}>{msg}</span>}
    </div>
  </div>;
}

function ReaderNote(props) {
  var r = props.read; var f = props.found;
  var v = props.verification;
  if (v && (v.mixed_accounts || (v.other && props.account))) {
    return <p role="alert" style={{ marginTop: 10, color: '#fca5a5', fontSize: 13 }}>
      {v.mixed_accounts ? MULTI_WORDS.mixed_accounts : 'This PDF ends in ' + lastFourLabel(v.fours[0]) + '. Choose that account or upload a statement for ' + lastFourLabel(props.account.last_four) + '.'}
    </p>;
  }
  return <div style={{ marginTop: 10, borderLeft: '3px solid ' + (r && r.checked ? C.green : C.amber), paddingLeft: 10, fontSize: 13 }}>
    {r ? <div>
      Read from the PDF{f.bankName ? ' (' + f.bankName + ')' : ''}: {r.lastFour ? lastFourLabel(r.lastFour) + ' · ' : ''}{r.periodFrom || '?'} to {r.periodTo || '?'} · opening {money(r.opening)} · closing {money(r.closing)} · {r.lines.length} line{r.lines.length === 1 ? '' : 's'}
      {r.checked ? <span style={Object.assign(block(C.green), { marginLeft: 8 })}>ADDS UP</span> : <span style={Object.assign(block(C.amber), { marginLeft: 8 })}>CHECK BY HAND</span>}
    </div> : !props.account ? <div>Choose the account for this PDF.</div> : null}
    {props.account && v && v.needs_confirm && <div>{MULTI_WORDS.confirm}</div>}
    {(f.warnings || []).map(function (w, i) { return <div key={i} style={{ color: C.dim }}>{w}</div>; })}
  </div>;
}

export async function applyConfirmedMatch(d, expected, ask, readPdf) {
  const read = await readPdf(d);
  if (read?.fileId !== expected.file || !sameStatementFix(expected, exactStatementFix(read, d))) {
    throw new Error('The saved PDF or entries changed. Compare again before confirming.');
  }
  const reply = await ask({action:'auto_reconcile', statement_id:expected.statement, revision:expected.revision,
    read:lineWordsOff(read), confirmed_match:expected});
  const saved = await ask({action:'detail', statement_id:expected.statement});
  const cleared = saved?.lines?.filter(l => l.cleared) || [];
  const byId = new Map(cleared.map(l => [l.id, l]));
  if (!saved?.ok || saved.statement?.id !== expected.statement || saved.statement.effective !== 'reconciled' ||
      saved.sum?.difference !== 0 || saved.sum.book !== expected.closing || cleared.length !== expected.lines.length ||
      !expected.lines.every(([id,date,amount]) => byId.get(id)?.date === date && byId.get(id)?.cleared_amount === amount)) {
    throw new Error(reply?.error || 'Could not verify the result. Refresh before trying again.');
  }
  return saved;
}

function StatementPanel(props) {
  var [d, setD] = useState(null);
  var [err, setErr] = useState('');
  var [msg, setMsg] = useState('');
  var [add, setAdd] = useState({});        // id → true (ticked here, not saved yet)
  var [rem, setRem] = useState({});        // id → true (unticked here, not saved yet)
  var [opening, setOpening] = useState('');
  var [closing, setClosing] = useState('');
  var [showHistory, setShowHistory] = useState(false);
  var [working, setWorking] = useState(false);
  var [cmp, setCmp] = useState(null);        // v55.83-AHG — { c: the comparison, j: the Hub's side, at }
  var [cmpMsg, setCmpMsg] = useState('');
  var [cmpBusy, setCmpBusy] = useState(false);
  var comparedFor = useRef(null);
  var recheckBank = useRef(null);
  var [neighbourReads, setNeighbourReads] = useState({}); // v55.83-AHH — the statements before / after, read here (their words stay in this browser)
  var [fixBusy, setFixBusy] = useState(false);
  var [sides, setSides] = useState(null); // v55.83-ALA — { id, rows }: the same amounts on the other accounts, for the lines the Hub does not have
  var sidesFor = useRef(0);
  var [fixMsg, setFixMsg] = useState('');
  var [fixOpen, setFixOpen] = useState(null); // v55.83-AHN — the statement to open when Reconcile was refused because of it
  var [msgBad, setMsgBad] = useState(false);  // v55.83-AHN — a refusal shows in red, never grey
  var [editLine, setEditLine] = useState(null);
  var startingMonth = useRef(false);
  var confirmingMatch = useRef(false);
  var [startNotice, setStartNotice] = useState(null);

  function load() {
    setErr('');
    return api({ action: 'detail', statement_id: props.id }).then(function (j) {
      if (j && j.ok) { setD(j); setAdd({}); setRem({}); setOpening(''); setClosing(''); } else { setErr((j && j.error) || 'Could not load.'); }
    });
  }
  useEffect(function () { load(); setCmp(null); setCmpMsg(''); setFixMsg(''); setNeighbourReads({}); }, [props.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Defer a second user's correction while there are unsaved ticks or edits.
  var seenVersion = useRef(props.refreshVersion);
  useEffect(function () {
    if (seenVersion.current === props.refreshVersion || !d || working || cmpBusy || fixBusy || editLine ||
        opening || closing || Object.keys(add).length || Object.keys(rem).length || startingMonth.current) return;
    seenVersion.current = props.refreshVersion;
    comparedFor.current = null;
    setCmp(null); setCmpMsg(''); setNeighbourReads({});
    load();
  }, [props.refreshVersion, d, working, cmpBusy, fixBusy, editLine, opening, closing, add, rem]);
  // v55.83-AHG — the comparison runs by itself once for each statement opened (when this person may open the PDF and one is saved)
  useEffect(function () {
    if (!d || !d.statement || d.statement.id !== props.id || comparedFor.current === props.id) { return; }
    comparedFor.current = props.id;
    if (d.can_open_pdf && d.files && d.files.length) { runCompare(false); }
  }, [d, props.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function act(body, after) {
    setWorking(true); setMsg(''); setStartNotice(null);
    return api(Object.assign({ statement_id: props.id, revision: d.statement.revision }, body)).then(function (j) {
      setWorking(false);
      if (j && j.ok) {
        if (body.action === 'correct_line' || body.action === 'set_closing') {
          if (body.action === 'correct_line') recheckBank.current = props.id;
          setEditLine(null); comparedFor.current = null; setCmp(null); setShowHistory(true);
        }
        setMsgBad(false); if (after) { setMsg(after); } props.onChanged(); return load();
      }
      setMsgBad(true); setMsg((j && j.error) || 'Not done.');
      if (j && j.code === 'revision') { setEditLine(null); comparedFor.current = null; setCmp(null); load(); }
      return j;
    });
  }
  if (err) { return <div style={panel}><span style={{ color: '#fca5a5' }}>{err}</span> <button type="button" style={btn} onClick={props.onClose}>Close</button></div>; }
  if (!d) { return <div style={Object.assign({}, panel, { color: C.dim })}>Opening the statement…</div>; }

  var st = d.statement; var rights = d.rights; var card = d.account.kind === 'card';
  var locked = st.status !== 'open';
  var canTick = rights.reconcile && !locked && !d.too_many_lines;
  var pendingCount = Object.keys(add).length + Object.keys(rem).length;
  // the live figure while ticking (the server's own sum when nothing changed here, or when payroll lines are hidden from this person)
  var live = d.sum;
  if (pendingCount && !d.payroll_hidden_count) {
    var cl = [];
    d.lines.forEach(function (l) { var was = !!l.cleared; var now = (was && !rem[l.id]) || (!was && add[l.id]); if (now) { cl.push({ amount: was ? l.cleared_amount : l.amount }); } });
    d.missing_lines.forEach(function (m) { if (!rem[m.id]) { cl.push({ amount: m.amount }); } });
    live = reconcileSum(card ? 'card' : 'bank', d.sum.opening, d.sum.closing, cl);
  }
  function toggle(l) {
    if (!canTick) { return; }
    var a = Object.assign({}, add); var r = Object.assign({}, rem);
    if (l.cleared) { if (r[l.id]) { delete r[l.id]; } else { r[l.id] = true; } } else { if (a[l.id]) { delete a[l.id]; } else { a[l.id] = true; } }
    setAdd(a); setRem(r);
  }
  function tickable(l) { return !l.pending && !l.duplicate && !l.later_statement_to && l.amount !== null; }
  function autoTick() {
    var cached = props.readCache.current[props.id];
    var go = function (read) {
      if (!read || !read.lines || !read.lines.length) { setMsg('No lines could be read from the PDF. Tick the lines by hand.'); return; }
      var free = d.lines.filter(function (l) { return !l.cleared && !add[l.id] && tickable(l); }).map(function (l) { return { id: l.id, date: l.date, amount: l.amount }; });
      var taken = d.lines.filter(function (l) { return l.cleared && !rem[l.id]; }).map(function (l) { return { date: l.date, amount: l.cleared_amount }; });
      // lines already ticked use up their PDF line first
      var readLeft = read.lines.slice(); autoMatch(readLeft, taken.map(function (t, i) { return { id: 't' + i, date: t.date, amount: t.amount }; })).map(function (m) { return m.read; }).sort(function (x, y) { return y - x; }).forEach(function (i) { readLeft.splice(i, 1); });
      var pairs = autoMatch(readLeft, free);
      var a = Object.assign({}, add); pairs.forEach(function (p) { a[p.id] = true; });
      setAdd(a);
      setMsg(pairs.length + ' line' + (pairs.length === 1 ? '' : 's') + ' ticked from the PDF (same amount, date within 3 days). ' + (readLeft.length - pairs.length) + ' PDF line' + (readLeft.length - pairs.length === 1 ? '' : 's') + ' found no Hub line. Check, then Save ticks.');
    };
    if (cached) { go(cached); return; }
    if (!d.files.length) { setMsg('No PDF on this statement yet.'); return; }
    setMsg('Reading the PDF…');
    fetchPdf(d.files[d.files.length - 1].id).then(function (buf) { return readPages(buf); }).then(function (pages) {
      var r = readStatement(pages); var seg = accountForLastFour(r, d.account.last_four) || (r.accounts.length === 1 ? r.accounts[0] : null);
      if (seg) { props.readCache.current[props.id] = seg; }
      go(seg);
    }).catch(function (e) { setMsg((e && e.message) || 'The PDF could not be read. Tick the lines by hand.'); });
  }
  function saveTicks() {
    var a = Object.keys(add); var r = Object.keys(rem);
    if (!a.length && !r.length) { return; }
    act({ action: 'tick', add: a, remove: r, source: props.readCache.current[props.id] ? 'auto' : 'manual' }, 'Ticks saved.');
  }
  async function saveOpeningAndReconcile() {
    if (!offerOpening || working || fixBusy || cmpBusy || pendingCount || startingMonth.current || editLine) return;
    startingMonth.current = true;
    setWorking(true); setMsg(''); setFixMsg('');
    setStartNotice({ text: 'Verifying the saved PDF and opening balance…' });
    try {
      var result = await startStatementMonth(d, cmp.read, cmp.file, api, readSavedStatement);
      setStartNotice({ text: result.kind === 'recheck' ? 'Opening approved. ' + result.text : result.text,
        bad: result.kind === 'recheck' });
    } catch (e) {
      setStartNotice({ text: e.message || 'Check the saved opening and approval before trying again.', bad: true });
    } finally {
      // The opening can be saved even when approval or the final matching step fails.
      delete props.readCache.current[props.id];
      comparedFor.current = null; setCmp(null);
      props.onChanged();
      await load();
      startingMonth.current = false;
      setWorking(false);
    }
  }
  async function confirmMatches(expected) {
    if (working || pendingCount || opening || closing || editLine || cmpBusy || fixBusy || confirmingMatch.current ||
        st.id !== props.id || !expected || cmp?.file !== expected.file) return;
    confirmingMatch.current = true;
    setWorking(true); setFixOpen(null);
    say('Working… Rechecking the PDF and existing Hub entries.');
    try {
      const saved = await applyConfirmedMatch(d, expected, api, readSavedStatement);
      setD(saved);
      say('Done. Reconciled and locked. ' + expected.lines.length + ' existing entries cleared. Difference 0.00.');
    } catch (e) {
      say(e.message || 'The match could not be verified. Refresh to check the saved result.');
      await load();
    } finally {
      delete props.readCache.current[props.id];
      comparedFor.current = null; setCmp(null);
      confirmingMatch.current = false; setWorking(false); props.onChanged();
    }
  }
  function reconcileAutomatically() {
    if (working || pendingCount) { return; }
    setWorking(true); setMsg('Reading and matching the saved PDF...'); setStartNotice(null);
    if (!d.files.length) { setWorking(false); setMsg('Recheck: add a statement PDF first.'); return; }
    readSavedStatement(d).then(function (seg) {
      return reconcileSavedStatement(d, seg);
    }).then(function (result) { setMsg(result.text); props.onChanged(); return load(); })
      .catch(function (e) { setMsg('Recheck: ' + ((e && e.message) || 'The saved PDF could not be read.')); })
      .finally(function () { setWorking(false); });
  }
  function openPdf(fileId) {
    var w = window.open('', '_blank');
    if (w) { w.document.write('<p style="font-family:Arial">Opening the statement…</p>'); }
    setMsg('Opening the PDF…');
    fetchPdf(fileId).then(function (buf) {
      var url = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
      if (w) { w.location.href = url; } else { window.location.assign(url); }
      setMsg(''); setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
    }).catch(function (e) { if (w) { w.close(); } setMsg((e && e.message) || 'The PDF could not be opened.'); });
  }
  function excel() {
    var parts = reportLines(d);
    import('xlsx').then(function (XLSX) {
      var wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reportSummaryRows(d)), 'Reconciliation');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reportLineRows(parts.cleared)), 'Cleared');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reportLineRows(parts.outstanding)), 'Outstanding');
      XLSX.writeFile(wb, (d.company_name + '-' + (d.account.last_four || 'acct') + '-reconciliation-' + st.period_to + '.xlsx').replace(/[^A-Za-z0-9._-]/g, '-'));
    }).catch(function () { setMsg('The Excel file could not be made.'); });
  }
  // v55.83-AHG — the statement compared with the Hub: the PDF read here (its words stay in this browser), the Hub's lines from the server
  function runCompare(fresh) {
    if (!d) { return; }
    var dd = d;
    if (!dd.can_open_pdf) { setCmpMsg('The comparison reads the statement PDF, which shows payroll: it runs only for the people who may open the PDF.'); return; }
    if (!dd.files.length) { setCmpMsg('Add the statement PDF to compare it with the Hub.'); return; }
    setCmpBusy(true); setCmpMsg(fresh ? 'Reading the PDF and the Hub again…' : 'Comparing the statement with the Hub…');
    var cached = fresh ? null : props.readCache.current[props.id];
    var newest = dd.files.slice().sort(function (a, b) { return String(b.uploaded_at).localeCompare(String(a.uploaded_at)) || String(b.id).localeCompare(String(a.id)); })[0];
    var readP = cached ? Promise.resolve(cached) : fetchPdf(newest.id).then(readPages).then(function (pages) {
      var r = readStatement(pages); var seg = accountForLastFour(r, dd.account.last_four) || (r.accounts.length === 1 ? r.accounts[0] : null);
      if (seg) { props.readCache.current[props.id] = seg; }
      return seg;
    });
    Promise.all([readP, api({ action: 'compare_lines', statement_id: props.id })]).then(function (both) {
      var seg = both[0]; var j = both[1];
      if (!j || !j.ok) { setCmp(null); setCmpMsg('The comparison could not be made: ' + ((j && j.error) || 'no answer from the Hub') + '.'); return; }
      var view = statementComparison(dd, seg, j, recheckBank.current === props.id ? 'feed' : undefined);
      recheckBank.current = null;
      var c = view.c;
      setCmp(Object.assign(view, { read: seg, file: newest.id, at: new Date().toISOString() })); setCmpMsg('');
      if (c.groups.extra.length && (j.neighbours || []).length) { readNeighbours(j.neighbours, dd.account.last_four); }
      findOtherSides(dd, c);
    }).catch(function (e) { setCmp(null); setCmpMsg('The comparison could not be made: ' + ((e && e.message) || 'the PDF could not be read') + '.'); })
      .finally(function () { setCmpBusy(false); });
  }
  // only the dates and the amounts go to the Hub, never the PDF's words; without an answer the lines simply show no other side
  function findOtherSides(dd, c) {
    var turn = ++sidesFor.current; setSides(null);
    var seen = {}; var ask = [];
    c.rows.forEach(function (r) {
      var p = r.type === 'missing' && r.pdf[0]; if (!p || !p.amount || seen[p.date + '/' + p.amount]) { return; }
      seen[p.date + '/' + p.amount] = true; ask.push({ date: p.date, amount: p.amount });
    });
    if (!ask.length || ask.length > 60 || dd.statement.status !== 'open') { return; }
    api({ action: 'other_side', statement_id: dd.statement.id, lines: ask }).then(function (j) {
      if (j && j.ok && sidesFor.current === turn) { setSides({ id: dd.statement.id, rows: j.rows || [] }); }
    }, function () {});
  }
  function switchBook() {
    if (!cmp || !cmp.alternate) return;
    var next = cmp.alternate;
    setCmp(Object.assign({}, cmp, next, { alternate: { c: cmp.c, j: cmp.j } }));
    if (next.c.groups.extra.length && next.j.neighbours) readNeighbours(next.j.neighbours, d.account.last_four);
  }
  // v55.83-ALA — the Confirm button: the box (or the line) already shows everything it will do, so there is no second question
  async function addSelected(selected, mixed = false) {
    if (!selected.length || !cmp || !cmp.read || fixBusy || working || pendingCount || editLine || cmpBusy || opening || closing ||
        st.id !== props.id || confirmingMatch.current) return;
    confirmingMatch.current = true;
    setFixBusy(true); setFixOpen(null); say('Working…');
    try {
      const result = mixed
        ? await applyStatementFixes(d, cmp, selected, api, readSavedStatement, say)
        : await confirmStatementLines(d, cmp.read, cmp.file, selected, cmp.j.bank_view === true, api, readSavedStatement, say);
      say(result.text);
      if (cmp.j.bank_view === true) recheckBank.current = props.id; // the new comparison stays on the side that was just fixed
      if (result.changed) props.onChanged();
    } catch (_) { say('Could not verify the result. Check again before retrying.'); }
    finally {
      comparedFor.current = null; setCmp(null); delete props.readCache.current[props.id];
      try { await load(); } finally { confirmingMatch.current = false; setFixBusy(false); }
    }
  }
  function compareExcel() {
    if (!cmp) { return; }
    var sheets = compareSheets(cmp.c, accountTitle(d) + ' · ' + d.statement.period_from + ' to ' + d.statement.period_to);
    import('xlsx').then(function (XLSX) {
      var wb = XLSX.utils.book_new();
      Object.keys(sheets).forEach(function (k) { XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets[k]), k); });
      XLSX.writeFile(wb, (d.company_name + '-' + (d.account.last_four || 'acct') + '-compared-with-hub-' + d.statement.period_to + '.xlsx').replace(/[^A-Za-z0-9._-]/g, '-'));
    }).catch(function () { setCmpMsg('The Excel file could not be made.'); });
  }
  // v55.83-AHH — the statements just before and after this one (only when a Hub line is not on this statement): read in this browser,
  // kept in the same cache as the uploads; a PDF that cannot be read is simply not used
  function readNeighbours(list, lastFour) {
    list.forEach(function (nb) {
      if (!nb || !nb.id || !nb.file_id) { return; }
      function keep(v) { setNeighbourReads(function (m) { var o = Object.assign({}, m); o[nb.id] = v; return o; }); }
      var cached = props.readCache.current[nb.id];
      if (cached) { keep(cached); return; }
      fetchPdf(nb.file_id).then(readPages).then(function (pages) {
        var r = readStatement(pages); var seg = accountForLastFour(r, lastFour) || (r.accounts.length === 1 ? r.accounts[0] : null);
        if (seg) { props.readCache.current[nb.id] = seg; }
        keep(seg || null);
      }).catch(function () { keep(null); });
    });
  }
  // v55.83-AHH — one fix through the server (which checks everything again), then the comparison runs again
  function fixRun(body, done) {
    setFixBusy(true); setFixMsg('');
    return api(Object.assign({ statement_id: props.id }, body)).then(function (j) {
      setFixBusy(false);
      if (j && j.ok) { setFixMsg(done); props.onChanged(); load(); runCompare(false); return j; }
      setFixMsg((j && j.error) || 'Not done.');
      if (j && j.lost) { runCompare(false); }
      return null;
    }, function () { setFixBusy(false); setFixMsg('The answer was lost. Press Check again to see whether the fix was saved.'); });
  }
  function lineSays(l) { return l ? l.date + ' · ' + lineKind(l.amount, card) + ' ' + centsText(Math.abs(l.amount)) + (l.text ? ' · ' + l.text : '') + (l.category ? ' · ' + l.category : '') : ''; }
  function askReason(words, start) {
    var r = window.prompt(words + ' (at least 10 characters; it is kept with the fix)', start || '');
    if (r === null) { return null; }
    if (r.trim().length < 10) { setFixMsg('Give a reason of at least 10 characters. Nothing was changed.'); return null; }
    return r.trim().substring(0, 500);
  }
  function applyOffer(x) {
    if (!cmp || cmpBusy || fixBusy || working || editLine || pendingCount || st.id !== props.id) return;
    var offer = statementOffer(x, d, cmp, editable, card);
    if (!offer || !window.confirm(accountTitle(d) + '\n' + offer.preview +
      '\n\nApply this to reconciliation only? The original bank record stays unchanged. The month stays open.')) return;
    act(offer.body, 'Suggestion applied to reconciliation. Check the updated comparison and audit history.');
  }
  function doFix(s) {
    if (!s || fixBusy) { return; }
    if (s.action === 'add_line') { addSelected([{ date: s.line.date, amount: s.line.amount, text: String(s.line.text || ''), count: 1, ids: [], missing: 1 }]); return; }
    if (s.action === 'bank_view') { switchBook(); return; }
    if (s.action === 'open_prior') { if (props.onOpen && s.statement_id) { props.onOpen(s.statement_id); } return; }
    if (s.action === 'note') { noteReconcile(); return; }
    var head = 'Statement ' + st.period_from + ' to ' + st.period_to;
    if (s.action === 'exclude') {
      var why = s.reason || askReason('Why take this line out of the Hub?', head + ': ');
      if (!why) { return; }
      if (!window.confirm('Take this line out of the Hub’s record?\n\n' + lineSays(s.line) + '\n\n' + (s.effect ? s.effect + '\n\n' : '') + 'Wave itself is not changed. The fix is kept in this statement’s history and can be undone.')) { return; }
      fixRun({ action: 'fix_exclude', wave_transaction_id: s.wave_transaction_id, keep_transaction_id: s.keep_transaction_id || null, reason: why }, 'Done: the line was taken out of the Hub’s record. Compared again below.');
      return;
    }
    if (s.action === 'date') {
      var day = s.counts_on;
      if (!day) {
        day = window.prompt('The new Hub date for this line (YYYY-MM-DD), usually the date on the bank statement:\n\n' + lineSays(s.line), s.line ? s.line.date : '');
        if (day === null) { return; }
        day = day.trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { setFixMsg('Type the date as YYYY-MM-DD. Nothing was changed.'); return; }
      }
      var why2 = s.reason && s.counts_on ? s.reason : askReason('Why change the date to ' + day + '?', head + ': the bank has it on ' + day);
      if (!why2) { return; }
      if (!window.confirm('Change the Hub date of this line from ' + (s.line ? s.line.date : '?') + ' to ' + day + '?\n\n' + lineSays(s.line) + '\n\n' + (s.effect ? s.effect + '\n\n' : '') + 'Wave itself is not changed. The fix is kept in this statement’s history and can be undone.')) { return; }
      fixRun({ action: 'fix_date', wave_transaction_id: s.wave_transaction_id, counts_on: day, reason: why2 }, 'Done: the Hub date is now ' + day + '. Compared again below.');
    }
  }
  function undoFix(f) {
    if (!f || fixBusy) { return; }
    var why = askReason('Why undo this fix?', '');
    if (!why) { return; }
    fixRun({ action: 'fix_undo', fix_id: f.id, reason: why }, 'Done: the fix was undone. Compared again below.');
  }
  // v55.83-AHN — Max 13 Dec: "I click on the button and nothing happens". Reconcile is refused while the month before is still open; for
  // KTC the months before 2026 are the 2025 archive months whose closing agrees to the cent (the page lists them). Reconcile now accepts
  // those first, oldest first (the database checks each again, as the "Accept the 2025 archive months" button does), then reconciles
  // this month. Every answer shows right where the button was pressed (and at the bottom), a refusal in red with the statement to open.
  function archiveFirst() {
    var s0 = d && d.statement; if (!s0) { return []; }
    return (props.acceptable || []).filter(function (s) { return s.company === d.company && s.account_key === s0.account_key && s.period_to < s0.period_from; });
  }
  function monthOf(day) { return MONTH_NAMES[Number(String(day).substring(5, 7)) - 1] + ' ' + String(day).substring(0, 4); }
  function monthsText(list) { return list.map(function (s) { return monthOf(s.period_to); }).join(', '); }
  function chainWords(list) {
    return list.length ? 'First it accepts ' + (list.length === 1 ? 'the earlier month ' : list.length + ' earlier months ') + monthsText(list) + ' from the 2025 archive (each statement closing equals the archive to the cent; the database checks each again, oldest first).\n\n' : '';
  }
  function say(text) { setFixMsg(text); setMsg(text); setMsgBad(!/^(Done|Working)/.test(text)); }
  function reconcileChain(body, okText) {
    var list = archiveFirst(); var i = 0;
    setWorking(true); setFixOpen(null);
    function acceptNext() {
      if (i >= list.length) { return finish(); }
      var s = list[i++];
      say('Working: accepting ' + monthOf(s.period_to) + ' from the 2025 archive (' + i + ' of ' + list.length + ')…');
      return api({ action: 'archive_accept', statement_id: s.id, revision: s.revision }).then(function (j) {
        if (j && j.ok) { return acceptNext(); }
        setWorking(false); setFixOpen(s.id); props.onChanged();
        say('Not done: ' + monthOf(s.period_to) + ' could not be accepted from the 2025 archive — ' + ((j && j.error) || 'no answer from the Hub') + (i > 1 ? ' (' + monthsText(list.slice(0, i - 1)) + ' were accepted).' : '.') + ' This month is not reconciled yet. Open ' + monthOf(s.period_to) + ' to see why.');
        return null;
      });
    }
    function finish() {
      if (list.length) { say('Working: reconciling this month…'); }
      return api({ action: 'detail', statement_id: props.id }).then(function (det) {
        var rev = det && det.ok && det.statement ? det.statement.revision : d.statement.revision;
        return api(Object.assign({ statement_id: props.id, revision: rev }, body));
      }).then(function (j) {
        setWorking(false);
        if (j && j.ok) { say('Done: ' + okText + (list.length ? ' ' + monthsText(list) + ' accepted from the 2025 archive first.' : '')); props.onChanged(); return load(); }
        say('Not done: ' + ((j && j.error) || 'no answer from the Hub') + (list.length ? ' (' + monthsText(list) + ' were accepted from the 2025 archive.)' : ''));
        if (j && (j.code === 'prior_open' || j.code === 'prior_recheck') && d.prior && d.prior.id) { setFixOpen(d.prior.id); }
        if (list.length) { props.onChanged(); }
        if (list.length || (j && j.code === 'revision')) { load(); }
        return null;
      });
    }
    return acceptNext();
  }
  function waveReconcile() {
    if (working || fixBusy) { return; }
    if (!window.confirm(chainWords(archiveFirst()) + 'Reconcile and lock this statement on KTC’s Wave record?\n\nThe database checks again that the Wave record’s opening and closing for this account equal the statement’s. It can be reopened later with a reason.')) { return; }
    reconcileChain({ action: 'reconcile_wave' }, 'Reconciled on KTC’s Wave record and locked.');
  }
  function noteReconcile() {
    if (working || fixBusy || !cmp) { return; }
    var c0 = cmp.c;
    var n = window.prompt('Reconcile with a note: the difference (' + centsText(c0.difference || 0) + ') stays, and your note says why. At least 20 characters. The month then shows in amber with your note.', '');
    if (n === null) { return; }
    if (n.trim().length < 20) { setFixMsg('Write a note of at least 20 characters. Nothing was changed.'); return; }
    if (!window.confirm(chainWords(archiveFirst()) + 'Reconcile and lock this statement with ' + centsText(c0.difference || 0) + ' left?\n\nNote: ' + n.trim())) { return; }
    reconcileChain({ action: 'reconcile_note', note: n.trim().substring(0, 1000), hub_closing: typeof c0.hub.closing === 'number' ? c0.hub.closing : null, source: cmp.j.source }, 'Reconciled with a note and locked.');
  }
  function printView() { var w = window.open('', '_blank'); if (!w) { setMsg('Allow pop-ups for the Hub to print.'); return; } w.document.open(); w.document.write(printHtml(d)); w.document.close(); }
  function reason(words) { var r = window.prompt(words); return r && r.trim().length >= 5 ? r.trim() : (r === null ? null : ''); }

  var groups = [
    ['On this statement’s dates', d.lines.filter(function (l) { return l.in_period && !l.pending && !l.duplicate; })],
    ['Before the period (still outstanding, or ticked here)', d.lines.filter(function (l) { return !l.in_period && l.date < st.period_from && !l.pending && !l.duplicate; })],
    ['After the period (up to 3 days)', d.lines.filter(function (l) { return !l.in_period && l.date > st.period_to && !l.pending && !l.duplicate; })],
    ['Pending at the bank (not counted)', d.lines.filter(function (l) { return l.pending; })],
    ['Marked duplicate (shown beside, never counted)', d.lines.filter(function (l) { return l.duplicate && !l.pending && l.correction !== 'removed'; })],
    ['Removed from reconciliation', d.lines.filter(function (l) { return l.correction === 'removed'; })],
  ];
  var editing = !!(editLine || opening || closing);
  var addBlock = cmp && st.status === 'open' ? addBlockOf(d, cmp.read, cmp.j, cmp.file, { ticks: pendingCount > 0, editing: editing }) : null;
  var diag = cmp ? statementDiagnosis(d, cmp, addBlock, cmpBusy, neighbourReads) : [];
  // v55.83-ALA — every missing line the Hub can add goes into one Confirm box (one line too); KTC's bank side the same way
  const grouped = cmp && !addBlock && !cmpBusy && (!cmp.alternate || cmp.j.bank_view) &&
    cmp.c.counts.missing && !cmp.c.counts.extra && !cmp.c.counts.close
    ? statementAdditions(withPdfOpening(d, cmp.read, cmp.file), cmp.read, cmp.alternate ? cmp.alternate.j : cmp.j) : [];
  if (grouped.length) diag = diag.filter(x => x.kind !== 'missing' || !grouped.some(g =>
    x.row?.pdf[0]?.date === g.date && x.row.pdf[0].amount === g.amount));
  function sideOf(line) { return line && sides && sides.id === st.id ? otherSideOf(line, sides.rows, { company: d.company, last_four: d.account.last_four }) : null; }
  var diff = live.difference;
  var allowEdits = canTick && rights.payroll && !(d.archive && d.archive.reconciled);
  var editable = allowEdits ? editableLines(d) : new Map();
  const choices = cmp && !grouped.length && !editing && !pendingCount && !cmpBusy
    ? statementFixChoices(d, cmp, diag) : [];
  var firstOpen = !locked && d.first_statement && !(d.archive && d.archive.reconciled);
  var missingOpening = firstOpen && st.opening_minor === null;
  var awaitingApproval = firstOpen && st.opening_source === 'typed' && !st.opening_approved_by_name;
  var mayReconcile = rights.reconcile && !locked && !awaitingApproval && pendingCount === 0 && diff === 0 && !d.chain_break && st.changed_lines === 0;
  var offerOpening = missingOpening && !grouped.length && cmp && canStartMonth(d, cmp.read, cmp.file);
  var firstOpening = grouped.length && !d.prior && !st.opening_approved_by_name ? cmp.read.opening : null;
  return (
    <div style={panel}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 16 }}>{accountTitle(d)}</b>
        <span>{st.period_from} to {st.period_to}</span>
        <span style={block(st.status === 'void' ? C.grey : STATUS_COLOR[shownStatus(d).key] || C.grey)}>{missingOpening ? 'OPENING NOT SAVED YET' : awaitingApproval ? 'OPENING NEEDS APPROVAL' : statusText(d).toUpperCase()}</span>
        {st.reconciled_at && <span style={{ color: C.dim, fontSize: 12 }}>by {st.reconciled_by_name || '?'} · {String(st.reconciled_at).replace('T', ' ').substring(0, 16)} UTC{st.reconciled_basis === 'archive' ? ' · accepted from the 2025 archive' : st.reconciled_basis === 'wave' ? ' · on KTC’s Wave record' : st.reconciled_basis === 'note' ? ' · with a note' : ''}</span>}
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" style={btn} onClick={excel}>Excel</button>
          <button type="button" style={btn} onClick={printView}>Print</button>
          {d.can_reopen && <button type="button" style={btn} disabled={working} onClick={function () { var r = reason('Why reopen this statement? (at least 5 characters)'); if (r) { act({ action: 'reopen', reason: r }, 'Reopened.'); } else if (r === '') { setMsg('Give a reason (at least 5 characters).'); } }}>Reopen</button>}
          {rights.manage && st.status !== 'void' && <button type="button" style={btn} disabled={working} onClick={function () { var r = reason('Why void this statement? Its PDF and history are kept. (at least 5 characters)'); if (r) { act({ action: 'void', reason: r }, 'Voided.'); } else if (r === '') { setMsg('Give a reason (at least 5 characters).'); } }}>Void</button>}
          <button type="button" style={btn} onClick={props.onClose}>Close</button>
        </span>
      </div>
      {!offerOpening && !startNotice && <Notice notice={props.notice} />}
      {startNotice && <div role="status" style={{ color: startNotice.bad ? '#fca5a5' : C.text, marginTop: 10 }}>{startNotice.text}</div>}
      {offerOpening && <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: 12, marginTop: 10, background: '#101c32', borderLeft: '4px solid #60a5fa' }}>
        <div style={{ flex: '1 1 250px', fontSize: 14 }}>
          <b>First statement · PDF opening {money(cmp.read.opening)}</b>
          <div style={{ color: '#cbd5e1', marginTop: 4 }}>{pendingCount ? 'Save or undo your tick changes first.' :
            editLine ? 'Finish editing the line first.' : 'The opening will be saved and approved. The month locks only if the checks pass.'}</div>
        </div>
        <button type="button" style={{ ...btn, fontWeight: 700, padding: '10px 14px', background: '#1d4ed8', whiteSpace: 'normal' }}
          disabled={working || fixBusy || cmpBusy || !!pendingCount || !!editLine} onClick={saveOpeningAndReconcile}>
          Save {money(cmp.read.opening)} as the opening, approve it and reconcile
        </button>
      </div>}
      {st.status === 'reconciled' && st.reconciled_basis === 'note' && <div data-note-reconciled="1" style={{ background: C.amber, color: '#000', padding: '4px 8px', marginTop: 8, fontWeight: 700 }}>Reconciled with a note (a difference was left on purpose){st.reconciled_note ? ': ' + st.reconciled_note : ''}</div>}
      <ArchiveBanner d={d} working={working} onAccept={function () { act({ action: 'archive_accept' }, 'Accepted as reconciled from the 2025 archive.'); }} />
      {d.chain_break && <div style={{ background: C.red, color: '#fff', padding: '4px 8px', marginTop: 8, fontWeight: 700 }}>The opening balance ({money(st.opening_minor)}) does not match the previous statement&apos;s closing balance ({money(d.prior && d.prior.closing_minor)}). The chain is broken.</div>}
      {d.gap && <div style={{ color: '#fcd34d', marginTop: 6 }}>A statement seems to be missing between {d.prior.period_to} and {st.period_from}.</div>}
      {st.changed_lines > 0 && <div style={{ color: '#fcd34d', marginTop: 6 }}>{st.changed_lines} ticked line{st.changed_lines === 1 ? '' : 's'} changed in the bank feed after the reconcile (amount, date, deleted or marked duplicate). {d.can_reopen ? 'Reopen, untick and tick again.' : ''}</div>}
      {d.prior && d.prior.effective !== 'reconciled' && (d.prior_archive && d.prior_archive.reconciled === true
        ? <div style={{ color: C.dim, marginTop: 6 }}>The previous statement (ending {d.prior.period_to}) is kept as Reconciled (2025 archive){archiveNote(d.prior_archive.check) ? <span style={{ color: '#fcd34d' }}> — {archiveNote(d.prior_archive.check)}</span> : null}. {archiveFirst().length ? <span data-chain-note="1"> Reconcile does that for you: it first accepts {monthsText(archiveFirst())} from the archive (checked again by the database), then reconciles this month.</span> : ' To reconcile this one on top of it, that month is accepted from the archive first (open it: “Accept from the 2025 archive”).'}</div>
        : canVerifyAfterOpen(d) || st.status === 'reconciled'
          ? <div style={{ color: C.dim, marginTop: 6 }}>The statement ending {d.prior.period_to} remains open. {st.status === 'reconciled' ? 'This month is locked separately.' : 'Use Reconcile automatically to lock this month separately if both PDF balances agree and every date and amount matches exactly. Manual reconciliation still requires the previous month first.'}</div>
          : <div style={{ color: '#fcd34d', marginTop: 6 }}>The previous statement (ending {d.prior.period_to}) is not reconciled yet: it must be reconciled first.</div>)}
      {st.void_reason && <div style={{ color: C.dim, marginTop: 6 }}>Voided: {st.void_reason}</div>}
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10, padding: '8px 12px', borderLeft: '4px solid #fbbf24', background: '#241c0d', fontSize: 13 }}>
        <b style={{ color: '#fcd34d', fontSize: 15 }}>Statement PDF{d.files.length === 1 ? '' : 's'}:</b>{' '}
        {d.files.length ? d.files.map(function (f, i) {
          return <span key={f.id} style={{ marginRight: 12 }}>
            {d.can_open_pdf ? <button type="button" style={Object.assign({}, btn, { padding: '7px 14px', background: '#fbbf24', color: '#111', border: '1px solid #fde68a', fontWeight: 800 })} onClick={function () { openPdf(f.id); }}>Open PDF {d.files.length > 1 ? i + 1 : ''}</button> : <span style={{ color: C.dim }}>PDF {i + 1}</span>}
            <span style={{ color: C.dim, fontSize: 12 }}> {(f.bytes / 1048576).toFixed(2)} MB · {f.uploaded_by_name || '?'} · {String(f.uploaded_at || '').substring(0, 10)}</span>
          </span>;
        }) : <span style={{ color: C.dim }}>none</span>}
        {rights.upload && st.status !== 'void' && <button type="button" style={Object.assign({}, btn, { padding: '2px 8px' })} onClick={function () { props.onAddFile(d); }}>+ Add a PDF</button>}
        {!d.can_open_pdf && <div style={{ color: C.dim, fontSize: 12, marginTop: 4 }}>The PDF shows payroll, so it opens only for the super admin, the accountants switched on for this company&apos;s statements and people with Tax pack payroll.</div>}
      </div>
      <CompareView onSwitch={switchBook} cmp={cmp} busy={cmpBusy} msg={cmpMsg} card={card} open={st.status === 'open'} canReconcile={!!rights.reconcile} canPdf={d.can_open_pdf} hasPdf={d.files.length > 0} onAgain={function () { runCompare(true); }} onExcel={compareExcel}
        detail={d} offerOpening={offerOpening} onApply={applyOffer} editable={editable} onEdit={setEditLine} editing={editLine} pendingCount={pendingCount}
        choices={choices} additions={grouped} onAddSelected={addSelected} sideOf={sideOf} firstOpening={firstOpening}
        onConfirmMatches={!opening && !closing && !editLine && !cmpBusy && !working && !fixBusy ? confirmMatches : null}
        diag={diag} fixBusy={fixBusy || working} fixMsg={fixMsg} onFix={doFix} onUndo={undoFix} onReconcileWave={waveReconcile} onNote={noteReconcile} fixOpen={fixOpen} onOpenStatement={props.onOpen} />

      <div style={{ fontSize: 14, marginTop: 16 }}>
        <b>Cleared balance · {live.cleared_count} {live.cleared_count === 1 ? 'line' : 'lines'} ticked</b>
        <div style={{ color: C.dim, fontSize: 13, marginTop: 4 }}>
          Only ticked lines change this balance. Comparing the PDF does not tick transactions.
          {!locked && !live.cleared_count && diff !== null && diff !== 0 ? ' With no ticks, the amount remaining is the full change from opening to closing.' : ''}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginTop: 12 }}>
        <table style={{ borderCollapse: 'collapse', minWidth: 'min(420px, 100%)', maxWidth: '100%' }}><tbody>
          <tr><td style={cell}>{card ? 'Previous balance (opening)' : 'Opening balance'}</td><td style={num}>{money(live.opening)}</td>
            <td style={Object.assign({}, cell, { color: C.dim, fontSize: 12 })}>{st.opening_source === 'archive' ? 'the 2025 archive’s opening for this month' : d.first_statement ? (st.opening_minor === null ? 'first statement opening needed' : 'typed by ' + (st.opening_by_name || '?') + (st.opening_approved_by_name ? ', approved by ' + st.opening_approved_by_name : ', waiting for a second person')) : 'the previous statement’s closing (ending ' + d.prior.period_to + ')'}</td></tr>
          <tr><td style={cell}>{card ? '+ cleared charges' : '+ cleared money in'}</td><td style={num}>{money(card ? live.cleared_out : live.cleared_in)}</td><td style={cell}></td></tr>
          <tr><td style={cell}>{card ? '− cleared payments and credits' : '− cleared money out'}</td><td style={num}>{money(card ? live.cleared_in : live.cleared_out)}</td><td style={cell}></td></tr>
          <tr><td style={Object.assign({}, cell, { fontWeight: 700 })}>= cleared balance</td><td style={Object.assign({}, num, { fontWeight: 700 })}>{money(live.book)}</td><td style={cell}></td></tr>
          <tr><td style={cell}>{card ? 'Statement new balance' : 'Statement closing balance'}</td><td style={num}>{money(live.closing)}</td><td style={Object.assign({}, cell, { color: C.dim, fontSize: 12 })}>{st.closing_source ? (st.closing_source === 'read' ? 'read from the PDF' : 'typed') + (st.closing_by_name ? ' by ' + st.closing_by_name : '') : ''}</td></tr>
          <tr><td style={Object.assign({}, cell, { fontWeight: 800 })}>{locked ? 'Cleared difference' : 'Remaining to clear'}</td>
            <td style={Object.assign({}, num, { fontWeight: 800 })}><span style={block(diff === 0 ? C.green : diff === null || (!locked && !live.cleared_count) ? C.grey : C.red)}>{money(diff)}</span></td>
            <td style={Object.assign({}, cell, { color: C.dim, fontSize: 12 })}>Statement closing minus cleared balance{pendingCount ? ' · ' + pendingCount + ' tick change' + (pendingCount === 1 ? '' : 's') + ' not saved yet' : ''}</td></tr>
        </tbody></table>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 'min(280px, 100%)', maxWidth: '100%' }}>
          {rights.reconcile && !locked && d.first_statement && <span>
            {!offerOpening && cmp && verifiedSegment(d, cmp.read) && needsFirstOpening(d) &&
              <button type="button" style={btn} disabled={working} onClick={function () { setOpening((cmp.read.opening / 100).toFixed(2)); }}>Use PDF opening {money(cmp.read.opening)}</button>}
            <input style={Object.assign({}, ctl, { width: 130, textAlign: 'right' })} placeholder="opening" value={opening} onChange={function (e) { setOpening(e.target.value); }} />
            <button type="button" style={btn} disabled={working || parseCents(opening) === null} onClick={function () { act({ action: 'set_opening', minor: parseCents(opening) }, 'Opening saved. A second person must approve it.'); }}>Type the opening</button>
          </span>}
          {rights.approve && !locked && d.first_statement && st.opening_minor !== null && !st.opening_approved_by_name && (!st.opening_typed_by_me || (d.rights.manage)) &&
            <button type="button" style={btn} disabled={working} onClick={function () { act({ action: 'approve_opening' }, 'Opening approved.'); }}>Approve the opening {money(st.opening_minor)}</button>}
          {rights.reconcile && !locked && <span>
            <input style={Object.assign({}, ctl, { width: 130, textAlign: 'right' })} placeholder={card ? 'new balance' : 'closing'} value={closing} onChange={function (e) { setClosing(e.target.value); }} />
            <button type="button" style={btn} disabled={working || parseCents(closing) === null} onClick={function () { act({ action: 'set_closing', minor: parseCents(closing), source: 'typed' }, 'Closing saved.'); }}>{st.closing_minor === null ? 'Type the closing' : 'Change the closing'}</button>
          </span>}
          {canTick && <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" style={btn} disabled={working} onClick={autoTick}>Auto-tick from the PDF</button>
            {d.can_open_pdf && !offerOpening && <button type="button" style={btn} disabled={working || pendingCount > 0 || !d.files.length || missingOpening || awaitingApproval} onClick={reconcileAutomatically}>Reconcile automatically</button>}
            <button type="button" style={Object.assign({}, btn, pendingCount ? on : {})} disabled={working || !pendingCount} onClick={saveTicks}>Save ticks{pendingCount ? ' (' + pendingCount + ')' : ''}</button>
            {pendingCount > 0 && <button type="button" style={btn} onClick={function () { setAdd({}); setRem({}); }}>Undo</button>}
          </span>}
          {rights.reconcile && !locked && <button type="button" style={Object.assign({}, btn, mayReconcile ? { background: C.green, color: '#fff', fontWeight: 700 } : { opacity: 0.5 })} disabled={!mayReconcile || working}
            onClick={function () { if (archiveFirst().length) { if (window.confirm(chainWords(archiveFirst()) + 'Then reconcile and lock this statement?')) { reconcileChain({ action: 'reconcile' }, 'Reconciled and locked.'); } } else { act({ action: 'reconcile' }, 'Reconciled and locked.'); } }}>Reconcile</button>}
          {msg && <span data-panel-msg="1" style={{ color: msgBad ? '#fca5a5' : /^Done/.test(msg) ? '#86efac' : C.dim, fontSize: 13, fontWeight: msgBad ? 700 : 400 }}>{msg}</span>}
        </div>
      </div>

      {d.payroll_hidden_count > 0 && <div style={{ color: C.dim, fontSize: 12, marginTop: 6 }}>{d.payroll_hidden_count} payroll line{d.payroll_hidden_count === 1 ? ' is' : 's are'} shown as &quot;Payroll (hidden)&quot;. Their amounts are counted in every total.</div>}
      {d.too_many_lines && <div style={{ color: '#fcd34d', marginTop: 6 }}>This account has more than 6,000 bank lines in the period. The list is not shown.</div>}

      {d.missing_lines.length > 0 && <LineGroup title="Ticked, but no longer in the bank feed" lines={d.missing_lines.map(function (m) { return { id: m.id, date: m.date, amount: m.amount, cleared: 'manual', cleared_amount: m.amount, text: 'Deleted from the bank feed', missing: true }; })}
        add={add} rem={rem} toggle={canTick ? toggle : null} tickable={function () { return true; }} card={card} />}
      {groups.map(function (g) { return g[1].length ? <LineGroup key={g[0]} title={g[0]} lines={g[1]} add={add} rem={rem} toggle={canTick && !working && !editLine ? toggle : null} tickable={tickable} card={card}
        onEdit={allowEdits ? setEditLine : null}
        editing={editLine} pendingCount={pendingCount} working={working} act={act} statement={st} /> : null; })}

      <div style={{ marginTop: 12 }}>
        <button type="button" style={Object.assign({}, btn, { padding: '2px 8px' })} onClick={function () { setShowHistory(!showHistory); }}>{showHistory ? 'Hide' : 'Show'} audit history ({d.events.length})</button>
        {showHistory && <table style={{ borderCollapse: 'collapse', marginTop: 6, width: '100%' }}><tbody>
          {d.events.map(function (e) { return <tr key={e.id}><td style={Object.assign({}, cell, { whiteSpace: 'nowrap', color: C.dim })}>{String(e.at || '').replace('T', ' ').substring(0, 16)}</td><td style={cell}>{e.actor_name || '?'}</td><td style={cell}>{eventText(e)}</td></tr>; })}
        </tbody></table>}
      </div>
    </div>
  );
}

// v55.83-AHG — the statement compared with the Hub (Max 13 Dec 2026: "compare the hub with the statement and show possible concerns and
// differences to look at and to show what is right"). Read only: nothing is ticked, saved or changed by looking. The PDF's line words
// stay in this browser. On a phone every line is a stacked card (statement above, Hub below); on a wide screen side by side.
var TYPE_COLOR = { match: '#86efac', missing: '#fca5a5', extra: '#fca5a5', date_off: '#fcd34d', outside: '#fcd34d', split: '#a3a3a3', split_pdf: '#a3a3a3', amount_off: '#fca5a5' };
var LEVEL_STYLE = { gap: { bg: C.red, text: 'DIFFERENCE' }, check: { bg: C.amber, text: 'CHECK' }, info: { bg: C.grey, text: 'INFO' } };
export function ClearingAdvice({ detail, read, pendingCount, onConfirmMatches }) {
  if (pendingCount) { return <div>Review the ticked lines, then press Save ticks. Reconcile after you verify every line and the remaining amount is zero.</div>; }
  var fix = onConfirmMatches && exactStatementFix(read, detail);
  if (fix) {
    var totals = reconcileSum(read.kind, fix.opening, fix.closing, read.lines);
    return <div>
      <b>Suggested fix</b> · Clear {fix.lines.length} existing {fix.lines.length === 1 ? 'entry' : 'entries'} and lock this statement.
      <div>Every date and amount matches. Money in {money(totals.cleared_in)} · Money out {money(totals.cleared_out)} · Closing {money(fix.closing)} · Difference 0.00</div>
      <div>No new transactions or category changes.</div>
      <button type="button" style={GREEN_BTN} onClick={() => onConfirmMatches(fix)}>Confirm suggested fix and reconcile</button>
    </div>;
  }
  var plan = autoReconcilePlan(read, detail);
  if (plan.ok) { return <div>To lock this month, press Reconcile automatically. The Hub will recheck and tick the matching lines.</div>; }
  return <div style={{ color: '#fcd34d' }}>
    <b>Totals match. Review before reconciling.</b>
    <ul style={{ margin: '4px 0', paddingLeft: 18 }}>{plan.reasons.map(function (reason, i) { return <li key={i}>{reason}</li>; })}</ul>
  </div>;
}

// v55.83-ALA — where the other side of a missing line is, so a person can say yes without searching
function OtherSide({ side, indent }) {
  var hit = side && (side.other || side.again); if (!hit) { return null; }
  var words = hit.company_name + ' ••' + (hit.last_four || '?') + ' · ' + hit.date + ' · ' + (hit.amount < 0 ? 'money out ' : 'money in ') + money(Math.abs(hit.amount)) + (hit.text ? ' · ' + hit.text : '');
  return <span data-other-side={side.other ? (side.other.sure ? 'sure' : 'probably') : 'again'} style={{ display: 'block', marginLeft: indent || 0, overflowWrap: 'anywhere', color: side.other ? '#86efac' : '#fcd34d' }}>
    {side.other ? (side.other.sure ? 'The other side is in the Hub: ' : 'Probably the other side: ') : 'Careful, the same amount is already on another account: '}{words}</span>;
}

// v55.83-ALA — the Confirm box: which lines, and everything that one press does
export function SuggestedAdditions({ groups, card, busy, onAdd, sideOf, firstOpening, account }) {
  const [pick, setPick] = useState({});
  const sides = groups.map(g => sideOf ? sideOf(g) : null);
  // a line that may already be on another account of the same company starts unticked
  const isOn = i => pick[i] === undefined ? !(sides[i] && sides[i].again) : pick[i];
  const selected = groups.filter((g, i) => isOn(i));
  const count = selected.reduce((n, g) => n + g.missing, 0);
  const all = groups.reduce((n, g) => n + g.missing, 0);
  const net = selected.reduce((n, g) => n + g.missing * g.amount, 0);
  const steps = [];
  if (Number.isSafeInteger(firstOpening)) steps.push('Saves ' + money(firstOpening) + ' as the opening balance of this first statement, and approves it.');
  steps.push('Adds ' + linesWord(count) + (account ? ' to ' + account : ' to this account') + ' (net ' + money(net) + ').');
  steps.push(count < all ? 'Checks the statement again. The month stays open, because not every line is ticked.' : 'Checks the statement again, and locks the month only if the difference is 0.00.');
  return <fieldset data-confirm-lines="1" disabled={busy} style={{ border: '1px solid ' + C.green, borderLeft: '6px solid ' + C.green, background: '#0d1a12', padding: 12, margin: '10px 0', minWidth: 0 }}>
    <legend style={{ fontWeight: 700, fontSize: 14, padding: '0 6px' }}>Suggested fix</legend>
    <div style={{ fontWeight: 700, fontSize: 15 }}>The bank has {linesWord(all)} that the Hub does not have. Press Confirm and the Hub fixes it.</div>
    {groups.map((g, i) => <label key={g.date + '/' + g.amount} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '8px 0', borderBottom: '1px solid ' + C.line, cursor: 'pointer', fontSize: 14 }}>
      <input type="checkbox" checked={isOn(i)} style={{ width: 18, height: 18, flex: '0 0 auto', marginTop: 1 }} onChange={e => { const v = e.target.checked; setPick(p => ({ ...p, [i]: v })); }} />
      <span style={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>
        <span style={{ whiteSpace: 'nowrap' }}>{g.date}</span> · <b style={{ whiteSpace: 'nowrap' }}>{lineKind(g.amount, card)} {money(Math.abs(g.amount))}</b> · {g.text}
        {g.count > 1 && <span style={{ display: 'block', color: C.dim }}>{g.count} on the statement, {g.ids.length} in the Hub: adds {g.missing}</span>}
        <OtherSide side={sides[i]} />
      </span>
    </label>)}
    <div style={{ marginTop: 10, fontSize: 13 }}>When you press Confirm, the Hub:</div>
    <ol style={{ margin: '4px 0 10px', paddingLeft: 22, fontSize: 13, listStyle: 'decimal' }}>{steps.map(t => <li key={t} style={{ padding: '2px 0' }}>{t}</li>)}</ol>
    <button type="button" data-confirm-btn="1" style={{ ...GREEN_BTN, fontSize: 15, padding: '11px 22px', whiteSpace: 'normal' }} disabled={!count || busy} onClick={() => onAdd(selected)}>
      {busy ? 'Working…' : 'Confirm: add ' + linesWord(count)}
    </button>
  </fieldset>;
}

function fixColor(t) { return /^Done/.test(t) ? '#86efac' : /^Working/.test(t) ? C.dim : '#fca5a5'; }
export function citiEvidence(pdf, ledger) {
  if (pdf?.layout !== 'citi-business' || !pdf.checked || !Array.isArray(ledger?.citi_history) ||
      !['0030', '1055'].includes(pdf.lastFour) || pdf.periodFrom !== ledger.period?.from ||
      pdf.periodTo !== ledger.period?.to || ledger.company !== 'ktc' || ledger.last_four !== '1055') return null;
  const available = ledger.hub.concat(ledger.citi_history);
  const matches = pdf.lines.map(line => ({ line, hit: null }));
  const used = new Set();
  // Reserve exact dates first. An amount on a nearby date is a lead only.
  for (let days = 0; days <= 5; days++) {
    for (const row of matches) {
      if (row.hit) continue;
      const hits = available.filter(h => !used.has(h.id) && h.amount === row.line.amount &&
        Math.abs(Date.parse(h.date) - Date.parse(row.line.date)) === days * 86400000);
      if (!hits.length || (days && hits.length > 1)) continue;
      row.hit = hits[0];
      used.add(row.hit.id);
    }
  }
  return matches;
}

function CompareView(props) {
  var [showMatch, setShowMatch] = useState(false);
  const [feedOnlyFile, setFeedOnlyFile] = useState(null);
  var cm = props.cmp; var c = cm && cm.c; var j = cm && cm.j; var card = props.card;
  const evidence = cm && c && citiEvidence(cm.read, j);
  const showHistory = evidence && (!cm.file || cm.file !== feedOnlyFile);
  var again = props.canPdf && props.hasPdf ? <button type="button" style={btn} disabled={props.busy} onClick={props.onAgain}>{props.busy ? 'Checking…' : 'Check again'}</button> : null;
  var top = <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
    <b style={{ fontSize: 14 }}>Statement compared with the Hub</b>{again}
    {cm && cm.alternate ? <button type="button" style={btn} disabled={props.busy || props.fixBusy} onClick={props.onSwitch}>
      {j.bank_view ? 'Compare with Wave archive' : 'Compare with bank transactions'}</button> : null}
    {evidence && cm.file ? <button type="button" style={btn} onClick={()=>setFeedOnlyFile(showHistory ? cm.file : null)}>
      {showHistory ? 'Compare with feed only' : 'Review earlier Citi entries'}</button> : null}
    {c && !showHistory ? <button type="button" style={btn} onClick={props.onExcel}>Excel (comparison)</button> : null}
    {cm && cm.at ? <span style={{ color: C.dim, fontSize: 12 }}>checked {String(cm.at).replace('T', ' ').substring(0, 16)} UTC</span> : null}
  </div>;
  if (!c) {
    return <div data-compare="1" style={{ border: '1px solid ' + C.line, padding: 10, marginTop: 10 }}>{top}
      <div style={{ color: C.dim, fontSize: 13, marginTop: 4 }}>{props.msg || (!props.canPdf ? 'The comparison reads the statement PDF, which shows payroll: it runs only for the people who may open the PDF.' : !props.hasPdf ? 'Add the statement PDF to compare it with the Hub.' : 'Comparing the statement with the Hub…')}</div>
      {props.fixMsg ? <div data-fix-msg="1" role="status" style={{ fontSize: 14, marginTop: 6, fontWeight: 700, color: fixColor(props.fixMsg) }}>{props.fixMsg}</div> : null}
    </div>;
  }
  var color = c.status === 'agrees' ? C.green : c.status === 'unreadable' ? C.grey : C.red;
  var src = j.source === 'wave' ? 'KTC’s Wave record kept in the Hub' + (j.wave_accounts.length ? ' (' + j.wave_accounts.join(' / ') + ')' : '')
    : j.source === 'wave+feed' ? 'KTC’s Wave record kept in the Hub up to ' + j.wave_last_day + ', then the Hub bank feed' : 'the Hub bank feed';
  var srcNote = j.bank_view && cm.alternate && !j.hub.some(l => l.date >= c.period.from && l.date <= c.period.to) && c.counts.missing > 0
    ? ' No bank entries for this period. Check coverage before adding a line. The saved archive is available separately.'
    : j.bank_view && cm.alternate ? (cm.alternate.c.status === 'differs' ? ' Wave history differs. Compare with Wave archive to review it separately.' : ' Wave is available separately for historical review.') : j.company === 'ktc' && j.source === 'feed' && j.wave_last_day && c.period.from <= j.wave_last_day
    ? (j.wave_why === 'ambiguous' ? ' KTC’s Wave record has more than one account that could be this one, so the bank feed is used.' : ' No KTC Wave account ends in these digits, so the bank feed is used.') : '';
  var crossNote = j.source !== 'feed' ? (j.cross_from ? ' The bank feed of this account starts ' + j.cross_from + '; from then each line also says whether it is in the bank feed.' : ' This account has no bank feed lines.') : '';
  function rowMoney(v) { return v === null || v === undefined ? '—' : centsText(v); }
  function diffCell(a, b) {
    if (a === null || a === undefined || b === null || b === undefined) { return <td style={num}>—</td>; }
    var dlt = a - b;
    return <td style={num}><span style={dlt === 0 ? { color: '#86efac' } : block(C.red)}>{centsText(dlt)}</span></td>;
  }
  var sumRows = [
    ['Opening', c.statement.opening, c.hub.opening],
    [card ? 'Payments and credits' : 'Money in', c.statement.money_in, c.hub.money_in],
    [card ? 'Charges' : 'Money out', c.statement.money_out, c.hub.money_out],
    ['Net change', c.statement.net, c.hub.net],
    ['Closing', c.statement.closing, c.hub.closing]
  ];
  var order = ['missing', 'extra', 'close', 'match'];
  if (showHistory) {
    const exact = evidence.filter(r => r.hit?.date === r.line.date).length;
    const nearby = evidence.filter(r => r.hit && r.hit.date !== r.line.date).length;
    return <div data-compare="1" style={{border:'1px solid '+C.line,padding:10,marginTop:10}}>
      {top}
      <p>Printed card •{cm.read.lastFour} · Saved under Citi •1055 · {evidence.length} PDF entries</p>
      <p>Opening {money(cm.read.opening)} · Charges {money(evidence.reduce((total,r)=>total+Math.max(0,-r.line.amount),0))} · Payments and credits {money(evidence.reduce((total,r)=>total+Math.max(0,r.line.amount),0))} · Closing {money(cm.read.closing)}</p>
      <p>{exact} same date and amount · {nearby} other dates to check · {evidence.length-exact-nearby} without a match</p>
      <p>Review only. The earlier •0030 history and •1055 feed are shown separately. Check dates and card ownership before reconciling or adding anything.</p>
      <div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left'}}>
        <thead><tr><th>Posted</th><th>PDF description</th><th>Charge</th><th>Payment or credit</th><th>Possible Hub entry</th></tr></thead>
        <tbody>{evidence.map(({line,hit},i)=><tr key={i}>
          <td>{line.date}</td><td>{line.text}</td><td>{line.amount<0?money(-line.amount):'—'}</td>
          <td>{line.amount>0?money(line.amount):'—'}</td>
          <td>{hit ? (hit.source==='feed'?'•1055 feed':'•0030 history')+' · '+hit.date+' · '+hit.text : 'Review'}</td>
        </tr>)}</tbody>
      </table></div>
    </div>;
  }
  return <div data-compare="1" style={{ border: '1px solid ' + C.line, padding: 10, marginTop: 10 }}>
    {top}
    <div style={{ background: color, color: '#fff', fontWeight: 700, padding: '5px 8px', marginTop: 8 }}>{compareHeadline(c)}</div>
    {props.choices?.length > 1 && <FixChecklist key={cm.file + '/' + cm.at + '/' + j.source}
      choices={props.choices} busy={props.fixBusy || props.busy} onApply={props.onAddSelected}
      account={accountTitle(props.detail)} sideOf={props.sideOf} />}
    {props.additions?.length > 0 && <SuggestedAdditions key={cm.file + '/' + cm.at} groups={props.additions}
      card={card} busy={props.fixBusy || props.busy} onAdd={props.onAddSelected}
      sideOf={props.sideOf} firstOpening={props.firstOpening} account={accountTitle(props.detail)} />}
    {!props.offerOpening && !props.additions?.length && props.open && props.detail && props.detail.first_statement && props.detail.statement.opening_minor === null &&
       verifiedSegment(props.detail, cm.read) ? <div style={{ color: '#fde68a', fontSize: 13, marginTop: 4 }}>
        First statement. The PDF opens at {money(cm.read.opening)}. Save and approve that opening before closing the month.
      </div> : null}
    {!props.offerOpening && c.status === 'agrees' && props.open && props.canReconcile && j.source === 'feed' ? <div style={{ color: '#86efac', fontSize: 13, marginTop: 4 }}>
      <ClearingAdvice detail={props.detail} read={cm.read} pendingCount={props.pendingCount} onConfirmMatches={props.onConfirmMatches} />
    </div> : null}
    {props.fixMsg ? <div data-fix-msg="1" style={{ fontSize: 14, marginTop: 6, fontWeight: 700, color: fixColor(props.fixMsg) }}>{props.fixMsg}{props.fixOpen && props.onOpenStatement && !/^(Done|Working)/.test(props.fixMsg) ? <button type="button" data-open-blocker="1" style={Object.assign({}, btn, { marginLeft: 8 })} onClick={function () { props.onOpenStatement(props.fixOpen); }}>Open that statement</button> : null}</div> : null}
    {!props.offerOpening && c.status === 'agrees' && props.open && j.source !== 'feed' && j.can_reconcile_wave ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, marginTop: 6 }}>
      <span style={{ color: '#86efac' }}>Everything matches KTC’s Wave record for this month.</span>
      <button type="button" style={GREEN_BTN} disabled={props.fixBusy} onClick={props.onReconcileWave}>Reconcile (Wave record)</button>
      <span style={{ color: C.dim }}>locks the month; the database checks the Wave opening and closing again</span></div> : null}
    {c.status === 'agrees' && props.open && j.source !== 'feed' && !j.can_reconcile_wave ? <div style={{ color: '#86efac', fontSize: 13, marginTop: 4 }}>Everything matches KTC’s Wave record for this month.{j.fix_sql === false ? ' Locking it on the Wave record needs one database step that is not installed yet.' : !props.canReconcile ? ' Reconciling is for the people switched on to reconcile.' : ''}</div> : null}
    {c.status === 'differs' && props.open && j.can_note ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, marginTop: 6 }}>
      <span>Use the suggested fixes first. If a difference is understood and should stay, you can</span>
      <button type="button" style={AMBER_BTN} disabled={props.fixBusy} onClick={props.onNote}>Reconcile with a note</button></div> : null}
    {j.company === 'ktc' && j.source !== 'feed' && j.fix_sql === false ? <div style={{ color: C.dim, fontSize: 12, marginTop: 4 }}>The fix buttons need one database step that is not installed yet; the reasons and suggestions below still show.</div> : null}
    <div style={{ color: C.dim, fontSize: 12, marginTop: 4 }}>Hub side: {src} for {c.period.from} to {c.period.to} (lines up to 10 days either side are used to find dates that differ).{srcNote}{crossNote}{j.hub.length ? '' : ' The Hub has no lines for this account on these days.'}</div>
    <div style={{ overflowX: 'auto', marginTop: 8 }}>
      <table style={{ borderCollapse: 'collapse', minWidth: 'min(520px, 100%)' }}><thead><tr>
        <th style={head}></th><th style={Object.assign({}, head, { textAlign: 'right' })}>Statement</th><th style={Object.assign({}, head, { textAlign: 'right' })}>Hub</th><th style={Object.assign({}, head, { textAlign: 'right' })}>Difference</th>
      </tr></thead><tbody>
        {sumRows.map(function (r) { return <tr key={r[0]}><td style={cell}>{r[0]}</td><td style={num}>{rowMoney(r[1])}</td><td style={num}>{rowMoney(r[2])}</td>{diffCell(r[1], r[2])}</tr>; })}
      </tbody></table>
      {c.hub.closing != null && <div style={{ margin: '6px 0', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
        <b>Hub calculation</b> · {rowMoney(c.hub.opening == null ? c.statement.opening : c.hub.opening)} opening
        {' + '}{rowMoney(card ? c.hub.money_out : c.hub.money_in)} {card ? 'charges' : 'in'}
        {' − '}{rowMoney(card ? c.hub.money_in : c.hub.money_out)} {card ? 'payments and credits' : 'out'}
        {' = '}<b>{rowMoney(c.hub.closing)}</b> closing
      </div>}
      {c.hub.opening === null || c.hub.opening === undefined ? <div style={{ color: C.dim, fontSize: 12 }}>The Hub has no balance of its own for this account here, so its closing is the statement’s opening plus the Hub’s lines.</div> : null}
    </div>
    {(props.diag || []).length > 0 && <div style={{ marginTop: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>To look at ({props.diag.length}) — biggest first, each with why and the suggested fix</div>
      {props.diag.map(function (x, i) { return <DiagItem key={i} x={x} side={x.kind === 'missing' && props.sideOf && x.row ? props.sideOf(x.row.pdf[0]) : null} canFix={!!j.can_fix} canNote={!!j.can_note} open={props.open} busy={props.fixBusy} onFix={props.onFix}
        offer={statementOffer(x, props.detail, cm, props.editable, card)} onApply={props.onApply}
        alternatives={j.source === 'feed' && x.kind === 'missing' && !x.editTarget ? c.groups.extra.map(r => r.hub[0])
          .filter(h => { var l = props.editable.get(h.id); return l && l.amount === h.amount && l.date === h.date; }) : []}
        editable={props.editable} onEdit={props.onEdit} editBusy={props.editing || props.pendingCount || props.busy} />; })}
    </div>}
    {(j.fixes || []).length > 0 && <div data-fixes="1" style={{ marginTop: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>Fixes made from this statement ({j.fixes.length}) — kept for good; Wave itself is not changed</div>
      {j.fixes.map(function (f) {
        return <div key={f.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap', fontSize: 13, padding: '3px 0', borderBottom: '1px solid ' + C.line }}>
          <span style={{ color: C.dim, whiteSpace: 'nowrap' }}>{String(f.fixed_at || '').replace('T', ' ').substring(0, 16)} UTC · {f.fixed_by_name || '?'}</span>
          <span style={{ minWidth: 0, flex: '1 1 300px', textDecoration: f.undone ? 'line-through' : 'none' }}>{fixWords(f, props.card)}{f.reason ? <span style={{ color: C.dim }}>{' — ' + f.reason}</span> : null}</span>
          {f.undone ? <span style={{ color: C.dim }}>undone</span> : null}
          {f.can_undo && j.can_fix && props.open ? <button type="button" style={Object.assign({}, btn, { padding: '2px 8px' })} disabled={props.fixBusy} onClick={function () { props.onUndo(f); }}>Undo</button> : null}
        </div>;
      })}
    </div>}
    {order.map(function (g) {
      var rows = c.groups[g]; if (!rows.length) { return null; }
      var eff = rows.reduce(function (s, r) { return s + r.effect; }, 0);
      var open = g !== 'match' || showMatch;
      return <div key={g} style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontWeight: 700, fontSize: 13 }}>
          <span style={{ color: g === 'match' ? '#86efac' : g === 'close' ? '#fcd34d' : '#fca5a5' }}>{GROUP_TITLES[g]} ({rows.length})</span>
          {eff !== 0 ? <span style={{ color: C.dim, fontWeight: 400 }}>effect on the difference {centsText(eff)}</span> : null}
          {g === 'match' ? <button type="button" style={Object.assign({}, btn, { padding: '2px 8px' })} onClick={function () { setShowMatch(!showMatch); }}>{showMatch ? 'Hide' : 'Show'}</button> : null}
        </div>
        {open && rows.map(function (r, i) { return <CompareRow key={g + i} r={r} card={card} />; })}
      </div>;
    })}
  </div>;
}
// v55.83-AHH — one item of "To look at": what differs, why, the suggested fix (a button when it can be done from here), and the other ways
var GREEN_BTN = Object.assign({}, btn, { background: C.green, color: '#fff', border: '1px solid ' + C.green, fontWeight: 700 });
var AMBER_BTN = Object.assign({}, btn, { background: C.amber, color: '#000', border: '1px solid ' + C.amber, fontWeight: 700 });
// Only propose specific changes to an identified, currently editable line.
// The same revision, source state and permission checks run for manual corrections.
export function statementOffer(x, d, cm, editable, card) {
  if (!d || !cm || !cm.read || !d.rights?.reconcile || d.statement.status !== 'open' ||
      d.statement.changed_lines || d.archive?.reconciled || d.too_many_lines) return null;
  var st = d.statement, pdf = cm.read;
  if (x.kind === 'saved_closing' && verifiedSegment(d, pdf, false) && !cm.c.concerns.some(v => ['pdf_sum','unread','no_lines'].includes(v.kind))) {
    return { preview: 'Change saved closing from ' + money(st.closing_minor) + ' to the PDF closing ' + money(pdf.closing) + '.',
      body: { action: 'set_closing', source: 'read', minor: pdf.closing } };
  }
  if (!verifiedSegment(d, pdf) || !editable || !x.row || cm.j.source !== 'feed' ||
      cm.c.concerns.some(v => ['pdf_sum','no_lines','unread'].includes(v.kind))) return null;
  var h = x.editTarget || (x.row.hub.length === 1 && x.row.hub[0]);
  var line = h && h.source === 'feed' && editable.get(h.id);
  if (!line || line.date !== h.date || line.amount !== h.amount) return null;
  var body = { action:'correct_line', line_id:line.id, expected_minor:line.amount, expected_day:line.date,
    expected_state:line.correction || null };
  function describe(l) {
    return l.date + ' · ' + lineKind(l.amount, card) + ' ' + money(Math.abs(l.amount)) +
      (l.text ? ' · ' + l.text : '') + ' · ref ' + String(l.id).slice(-8);
  }
  if (x.kind === 'extra' && x.keepForReview) {
    var keep = x.keepForReview;
    if (!cm.c.rows.some(r => r.type === 'match' && r.hub[0]?.id === keep.id && r.pdf[0]?.date === keep.date) ||
        cm.c.rows.flatMap(r => r.hub).filter(l => l.amount === keep.amount).length !== 2 ||
        pdf.lines.filter(l => l.amount === keep.amount).length !== 1) return null;
    if (!d.lines.some(l => l.id === keep.id && l.date === keep.date && l.amount === keep.amount &&
      !l.pending && !l.duplicate && !l.payroll_hidden && l.in_period) || !line.in_period) return null;
    body.mode = 'remove';
    body.reason = 'Confirmed duplicate against the statement. Kept bank entry ' + keep.id + '.';
    return { preview: 'Remove only the possible duplicate ' + describe(h) + '. Keep ' + describe(keep) + '.', body };
  }
  if (!['date_off','outside','amount_off'].includes(x.kind) && !x.directionCheck) return null;
  if (['date_off','outside'].includes(x.kind) && (
      cm.c.rows.flatMap(r => r.hub).filter(l => l.amount === line.amount).length !== 1 ||
      pdf.lines.filter(l => l.amount === line.amount).length !== 1)) return null;
  var p = x.row.pdf.length === 1 && x.row.pdf[0];
  if (!p || !Number.isSafeInteger(p.amount) || !p.amount || p.date < st.period_from || p.date > st.period_to ||
      (p.date === line.date && p.amount === line.amount) ||
      d.lines.some(l => l.id !== line.id && !l.duplicate && l.date === p.date && l.amount === p.amount)) return null;
  body.mode = 'edit'; body.day = p.date; body.minor = p.amount;
  body.reason = 'Confirmed date, amount and direction against the statement PDF for ' + p.date + '.';
  return { preview: 'Change ' + describe(h) + ' to ' + p.date + ' · ' + lineKind(p.amount, card) + ' ' +
    money(Math.abs(p.amount)) + ' for reconciliation.', body };
}

function statementDiagnosis(d, cmp, addBlock, busy, neighbourReads = {}) {
  return diagnose(cmp.c, {
    canAdd: cmp.j.can_add_line && !addBlock && !busy, addBlock,
    importView: cmp.j.bank_view && cmp.alternate ? cmp.alternate.j : cmp.j,
    bankView: cmp.j.bank_view === true,
    alternate: cmp.alternate && cmp.alternate.j.hub,
    bankCandidates: d.lines || [],
    own_accounts: cmp.j.own_accounts || [], source: cmp.j.source, can_fix: !!cmp.j.can_fix, fix_range: cmp.j.fix_range || null,
    neighbours: (cmp.j.neighbours || []).map(nb => ({ position: nb.position, period_from: nb.period_from,
      period_to: nb.period_to, lines: neighbourReads[nb.id]?.lines || null })),
    prior: d.prior && !canVerifyAfterOpen(d) && d.statement.status === 'open' ? { id: d.prior.id,
      period_to: d.prior.period_to, status: d.prior.effective === 'reconciled' ? 'reconciled' : 'open' } : null
  });
}

function editableLines(d) {
  return new Map(d.lines.filter(l => !l.cleared && !l.pending && !l.duplicate && !l.payroll_hidden &&
    !l.later_statement_to && Number.isSafeInteger(l.amount)).map(l => [l.id, l]));
}

// Only fully specified suggestions can be selected. Manual alternatives,
// notes and decisions that require a new date stay in the individual rows.
export function statementFixChoices(d, cm, diag) {
  if (!d.can_open_pdf || !d.rights?.payroll || !d.rights.reconcile || d.statement.status !== 'open' ||
      d.statement.changed_lines || d.archive?.reconciled || d.too_many_lines || !verifiedSegment(d, cm.read)) return [];
  const editable = editableLines(d), card = d.account.kind === 'card';
  const issues = diag || statementDiagnosis(d, cm, addBlockOf(d, cm.read, cm.j, cm.file));
  const choices = [];
  for (const x of issues) {
    const s = x.suggest;
    const offer = statementOffer(x, d, cm, editable, card);
    if (offer?.body.action === 'correct_line') {
      choices.push({ ...offer, key: 'line/' + offer.body.line_id });
    } else if (s?.action === 'add_line' && cm.j.source === 'feed' && openingKnown(d) === cm.read.opening) {
      const p = s.line;
      if (cm.read.lines.filter(l => l.date === p.date && l.amount === p.amount).length !== 1) continue;
      const addition = { date: p.date, amount: p.amount, text: String(p.text || '').trim(), count: 1, ids: [], missing: 1 };
      choices.push({ key: 'add/' + p.date + '/' + p.amount, addition,
        preview: 'Add to Hub · ' + p.date + ' · ' + lineKind(p.amount, card) + ' ' + money(Math.abs(p.amount)) + ' · ' + addition.text });
    } else if (cm.j.can_fix && s?.wave_transaction_id && s.reason &&
        (s.action === 'exclude' || (s.action === 'date' && s.counts_on))) {
      const body = { action: 'fix_' + s.action, wave_transaction_id: s.wave_transaction_id, reason: s.reason };
      if (s.action === 'date') body.counts_on = s.counts_on;
      else body.keep_transaction_id = s.keep_transaction_id || null;
      choices.push({ key: 'wave/' + s.wave_transaction_id, body,
        preview: x.what + ' ' + s.label + ' ' + (s.effect || '') });
    }
  }
  return choices.filter(c => choices.filter(o => o.key === c.key).length === 1);
}

// Rebuild the suggestions before each write. The existing endpoints check
// permissions, revisions and source values and record each change separately.
export async function applyStatementFixes(d, cm, selected, ask, readPdf, tell = () => {}) {
  const id = d.statement.id;
  let revision = d.statement.revision, saved = 0, attempted = false;
  const stale = 'The statement or suggested fixes changed. Review the fresh comparison.';
  const edits = selected.filter(c => c.body);
  const adds = selected.filter(c => c.addition);
  try {
    if (!selected.length || new Set(selected.map(c => c.key)).size !== selected.length) throw Error(stale);
    const pdf = await readPdf(d);
    if (!pdf || pdf.fileId !== cm.file || !verifiedSegment(d, pdf) || pdf.opening !== cm.read.opening ||
        linesOf(pdf) !== linesOf(cm.read)) throw Error(stale);
    for (let i = 0; i < edits.length + (adds.length ? 1 : 0); i++) {
      const now = await ask({ action: 'detail', statement_id: id });
      if (!now?.ok || now.statement.id !== id || now.statement.revision !== revision ||
          !now.files.some(f => f.id === cm.file) || now.files.some(f => !d.files.some(old => old.id === f.id))) throw Error(stale);
      const ledger = await ask({ action: 'compare_lines', statement_id: id });
      if (!ledger?.ok || ledger.statement_id !== id) throw Error(stale);
      const fresh = statementComparison(now, pdf, ledger, cm.j.source === 'feed' ? 'feed' : 'wave');
      if (fresh.j.source !== cm.j.source) throw Error(stale);
      const available = statementFixChoices(now, { ...fresh, file: cm.file, read: pdf });
      const current = new Set(available.map(c => JSON.stringify(c)));
      if (![...edits.slice(i), ...adds].every(c => current.has(JSON.stringify(c)))) throw Error(stale);
      if (i === edits.length) {
        const result = await confirmStatementLines(now, pdf, cm.file, adds.map(c => c.addition),
          fresh.j.bank_view === true, ask, readPdf, tell);
        const prefix = saved ? saved + (saved === 1 ? ' correction saved. ' : ' corrections saved. ') : '';
        return { ...result, changed: !!saved || result.changed, text: (result.ok ? 'Done. ' : '') +
          prefix + result.text.replace(/^Done: /, '') };
      }
      const { body } = edits[i];
      tell('Working… Applying fix ' + (saved + 1) + ' of ' + selected.length);
      attempted = true;
      const result = await ask({ ...body, statement_id: id, revision });
      if (!result?.ok) throw Error(result?.error || 'Could not confirm this fix.');
      saved++;
      if (body.action === 'correct_line') {
        revision++;
        if (result.revision !== revision) throw Error(stale);
      }
    }
    return { ok: true, changed: true, text: 'Done. Saved ' + saved + ' of ' + selected.length +
      ' selected fixes. Review the refreshed comparison before reconciling.' };
  } catch (e) {
    return { ok: false, changed: attempted, text: 'Stopped. ' + saved + ' of ' + selected.length +
      ' fixes confirmed. ' + e.message + ' Check the refreshed statement before retrying.' };
  }
}

export function FixChecklist({ choices, account, busy, onApply, sideOf }) {
  const [picked, setPicked] = useState({});
  const chosen = choices.filter(c => picked[c.key] === c.preview);
  return <fieldset disabled={busy} style={{ border: '1px solid ' + C.green, margin: '10px 0', minWidth: 0, padding: 12 }}>
    <legend style={{ fontWeight: 700 }}>Apply suggested fixes together</legend>
    {choices.map(c => <label key={c.key} style={{ display: 'flex', gap: 8, padding: '9px 0', borderBottom: '1px solid ' + C.line }}>
      <input type="checkbox" style={{ width: 18, height: 18, flexShrink: 0 }} checked={chosen.includes(c)}
        onChange={e => { const value = e.target.checked ? c.preview : null; setPicked(old => ({ ...old, [c.key]: value })); }} />
      <span>{c.preview}{c.addition && sideOf && <OtherSide side={sideOf(c.addition)} />}</span>
    </label>)}
    <div style={{ margin: '10px 0' }}>Each fix saves separately. If one fails, the Hub stops and keeps earlier changes.
      {chosen.some(c => c.addition) ? ' Adding entries also reconciles and locks the month if all lines match and the difference is zero.' :
        ' The statement stays open.'}</div>
    <button type="button" style={GREEN_BTN} disabled={busy || !chosen.length}
      onClick={() => onApply(chosen, true)}>Confirm {chosen.length} selected {chosen.length === 1 ? 'fix' : 'fixes'} · {account}</button>
  </fieldset>;
}

function DiagItem(props) {
  var x = props.x; var ls = LEVEL_STYLE[x.level] || LEVEL_STYLE.info; var s = x.suggest;
  var candidate = x.editTarget || (x.row && x.row.hub && x.row.hub.length === 1 ? x.row.hub[0] : null);
  var line = props.open && candidate && candidate.source === 'feed' && props.editable && props.editable.get(candidate.id);
  var canEdit = line && line.date === candidate.date && line.amount === candidate.amount;
  var canDo = !!(s && (s.action === 'exclude' || s.action === 'date') && props.canFix && props.open);
  var alts = (x.alts || []).filter(function (a) { return a.action === 'note' ? (props.canNote && props.open) : (props.canFix && props.open); });
  return <div data-diag="1" style={{ fontSize: 13, padding: '5px 0', borderBottom: '1px solid ' + C.line }}>
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
      <span style={Object.assign({}, block(ls.bg), { flex: '0 0 auto', color: ls.bg === C.amber ? '#000' : '#fff' })}>{ls.text}</span><span style={{ minWidth: 0 }}>{x.what}</span>
    </div>
    {x.why ? <div style={{ marginTop: 3, paddingLeft: 10, borderLeft: '3px solid ' + C.line }}><b>Why: </b>{x.why}</div> : null}
    {props.side ? <div style={{ marginTop: 3, paddingLeft: 10, borderLeft: '3px solid ' + C.line }}><OtherSide side={props.side} /></div> : null}
    {s ? <div style={{ marginTop: 3, paddingLeft: 10, borderLeft: '3px solid ' + C.green }}><b style={{ color: '#86efac' }}>Suggested fix: </b>{s.label}{s.effect ? <span style={{ color: C.dim }}>{' — ' + s.effect}</span> : null}</div> : null}
    {props.open && props.alternatives?.length > 0 && <div style={{ marginTop: 6 }}>
      <select style={{...ctl,maxWidth:'100%'}} value="" aria-label="Correct an existing unmatched transaction" disabled={props.busy || !!props.editBusy}
        onChange={e => { if (e.target.value) props.onEdit(e.target.value); }}>
        <option value="">My correction · edit an unmatched line instead…</option>
        {props.alternatives.map(l => <option key={l.id} value={l.id}>{l.date} · {money(l.amount)} · {l.text} · {String(l.id).slice(-8)}</option>)}
      </select>
    </div>}
    {props.offer && <div style={{ marginTop: 6, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
      <div style={{ marginBottom: 5 }}>{props.offer.preview}</div>
      <button type="button" style={GREEN_BTN} disabled={!!props.editBusy || props.busy}
        onClick={() => props.onApply(x)}>Apply suggestion</button>
      <span style={{ color: C.dim, marginLeft: 8 }}>Reconciliation only · original bank record preserved</span>
    </div>}
    {(canEdit || canDo || (s && (s.action === 'open_prior' || s.action === 'bank_view' || (props.open && s.action === 'add_line'))) || alts.length > 0) && <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 5, paddingLeft: 10 }}>
      {canEdit && <button type="button" style={btn} disabled={!!props.editBusy || props.busy} onClick={function () { props.onEdit(line.id); }}>Edit this line · My correction</button>}
      {s && s.action === 'add_line' && props.open ? <button type="button" style={GREEN_BTN} disabled={props.busy} onClick={function () { props.onFix(s); }}>Confirm: add this line</button> : null}
      {s && s.action === 'bank_view' ? <button type="button" style={btn} disabled={props.busy} onClick={function () { props.onFix(s); }}>Use bank transactions</button> : null}
      {canDo ? <button type="button" style={GREEN_BTN} disabled={props.busy} onClick={function () { props.onFix(s); }}>Do the suggested fix</button> : null}
      {s && s.action === 'open_prior' ? <button type="button" style={btn} onClick={function () { props.onFix(s); }}>Open the previous statement</button> : null}
      {alts.length ? <select style={Object.assign({}, ctl, { maxWidth: '100%', minWidth: 0 })} value="" disabled={props.busy} onChange={function (e) { var a = alts[Number(e.target.value)]; if (a) { props.onFix(a); } }}>
        <option value="">Fix it another way…</option>
        {alts.map(function (a, k) { return <option key={k} value={k}>{a.label}</option>; })}
      </select> : null}
    </div>}
  </div>;
}
function fixWords(f, card) {
  var acct = (f.lines || []).filter(function (l) { return l.type === 'Cash and Bank' || l.type === 'Credit Card'; })[0] || (f.lines || [])[0];
  var amt = acct ? ' ' + centsText(Math.abs((acct.debit_minor || 0) - (acct.credit_minor || 0))) : '';
  var what = (f.lines || [])[0] ? ' (' + (f.lines[0].description || 'Wave line') + amt + ')' : '';
  if (f.kind === 'date') { return 'Hub date changed ' + (f.from || '?') + ' → ' + (f.to || '?') + what; }
  if (f.kind === 'exclude') { return 'Taken out of the Hub’s record' + what; }
  if (f.kind === 'undo') { return 'Undo of the fix made earlier' + what; }
  return f.kind;
}
function CompareRow(props) {
  var r = props.r; var card = props.card;
  function side(list, label, isHub) {
    return <div style={{ flex: '1 1 260px', minWidth: 0 }}>
      <div style={{ color: C.dim, fontSize: 11, fontWeight: 700 }}>{label}{isHub && list[0] ? ' · ' + (SOURCE_WORDS[list[0].source] || list[0].source) : ''}</div>
      {list.length ? list.map(function (l, i) {
        return <div key={i} style={{ fontSize: 13 }}>
          <span style={{ whiteSpace: 'nowrap' }}>{l.date}</span>{' · '}
          <b style={{ whiteSpace: 'nowrap' }}>{lineKind(l.amount, card)} {centsText(Math.abs(l.amount))}</b>
          {l.text ? <span style={{ color: C.dim }}>{' · ' + l.text}</span> : null}
          {isHub && l.category ? <span style={{ color: C.dim }}>{' · ' + l.category}</span> : null}
          {isHub && l.ref && l.ref.wave_date && l.ref.wave_date !== l.date ? <span style={{ color: '#fcd34d' }}>{' · its date was changed in the Hub (Wave: ' + l.ref.wave_date + ')'}</span> : null}
        </div>;
      }) : <div style={{ color: C.dim, fontSize: 13 }}>—</div>}
    </div>;
  }
  return <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '6px 0', borderBottom: '1px solid ' + C.line }}>
    {side(r.pdf, 'STATEMENT', false)}
    {side(r.hub, 'HUB', true)}
    <div style={{ flex: '0 1 170px', fontSize: 12 }}>
      <div style={{ color: TYPE_COLOR[r.type] || C.dim, fontWeight: 700 }}>{TYPE_WORDS[r.type]}</div>
      {r.effect ? <div>effect {centsText(r.effect)}</div> : null}
      {r.cross ? <div style={{ color: r.cross === 'not in the bank feed' ? '#fcd34d' : C.dim }}>{r.cross}</div> : null}
    </div>
  </div>;
}

// v55.83-AHD — the 2025 KTC archive month this statement ends in (same account only; the server decides). The archive keeps the month
// reconciled; a PDF that does not agree gets a separate amber Recheck line with the difference; nothing is changed by looking.
function ArchiveBanner(props) {
  var d = props.d; var a = d && d.archive; if (!a) { return null; }
  var st = d.statement || {};
  if (a.unavailable) { return <div style={{ color: C.dim, marginTop: 8, fontSize: 13 }}>The 2025 KTC archive could not be read right now, so this statement was not compared with it.</div>; }
  if (a.reconciled !== true) {
    return <div style={{ color: '#fcd34d', marginTop: 8, fontSize: 13 }}>The 2025 KTC archive month {a.month} needs review{a.difference_minor ? ' (difference ' + money(a.difference_minor) + ')' : ''}. This statement is reconciled on its own lines.</div>;
  }
  var note = archiveNote(a.check);
  return <div data-archive-banner="1" style={{ borderLeft: '4px solid ' + C.green, background: '#0f1f14', padding: '6px 10px', marginTop: 8, fontSize: 13 }}>
    <div><b style={{ color: C.green }}>Reconciled in the 2025 KTC archive</b> ({Number(a.matched_count) || 0} lines matched, difference 0.00{a.closing_minor === null || a.closing_minor === undefined ? '' : '; archive closing ' + money(a.closing_minor)}). {st.reconciled_basis === 'archive' ? 'Accepted here from the archive: no need to reconcile it again.' : 'This PDF is kept as the bank’s evidence: no need to reconcile it again.'}</div>
    {note ? <div style={{ background: C.amber, color: '#000', padding: '3px 8px', marginTop: 5, fontWeight: 700 }}>{note}</div> : <div style={{ color: C.dim, marginTop: 3 }}>{archiveAgreeText(a.check)}</div>}
    {a.can_accept && <button type="button" style={Object.assign({}, btn, { marginTop: 6, background: C.green, color: '#fff', fontWeight: 700 })} disabled={props.working} onClick={props.onAccept}>Accept from the 2025 archive</button>}
  </div>;
}

function eventText(e) {
  var a = e.after || {}; var b = e.before || {};
  if (e.action === 'create') { return 'Statement made for ' + a.period_from + ' to ' + a.period_to; }
  if (e.action === 'file') { return 'PDF added (' + (a.bytes ? (a.bytes / 1048576).toFixed(2) + ' MB' : '') + ')'; }
  if (e.action === 'open_file') { return 'PDF opened'; }
  if (e.action === 'closing') { return 'Closing ' + money(b.closing_minor) + ' → ' + money(a.closing_minor) + (a.closing_source ? ' (' + a.closing_source + ')' : ''); }
  if (e.action === 'opening') { return 'Opening typed: ' + money(a.opening_minor); }
  if (e.action === 'approve_opening') { return 'Opening approved'; }
  if (e.action === 'tick') { return (a.added ? a.added + ' ticked' : '') + (a.added && a.removed ? ', ' : '') + (a.removed ? a.removed + ' unticked' : '') + (a.source === 'auto' ? ' (from the PDF)' : ''); }
  if (e.action === 'reconcile') { return 'Reconciled and locked'; }
  if (e.action === 'archive_accept') { return 'Accepted as reconciled from the 2025 archive' + (a.month ? ' (' + String(a.month).substring(0, 7) + ')' : '') + ': closing ' + money(a.closing_minor) + ' equals the archive closing to the cent; locked'; }
  if (e.action === 'reopen') { return 'Reopened' + (b.basis === 'archive' ? ' (it was accepted from the 2025 archive)' : b.basis === 'wave' ? ' (it was reconciled on KTC’s Wave record)' : b.basis === 'note' ? ' (it was reconciled with a note)' : '') + (a.reason ? ': ' + a.reason : ''); }
  if (e.action === 'line_fix') {
    if (/^feed_/.test(a.kind || '')) {
      var verb = { feed_edit: 'Edited', feed_remove: 'Removed', feed_restore: 'Restored' }[a.kind];
      return verb + ' bank line ' + String(a.line_id || '').slice(-8) + ' · ' + b.counts_on + ' ' + money(b.amount_minor) +
        (a.kind === 'feed_remove' ? ' from reconciliation' : ' → ' + a.counts_on + ' ' + money(a.amount_minor)) + ' · ' + a.reason;
    }
    if (a.kind === 'date') { return 'Fix: the Hub date of a Wave line changed' + (b.counts_on ? ' from ' + b.counts_on : '') + ' to ' + a.counts_on + (a.reason ? ': ' + a.reason : ''); }
    if (a.kind === 'exclude') { return 'Fix: a Wave line taken out of the Hub’s record' + (a.reason ? ': ' + a.reason : ''); }
    if (a.kind === 'undo') { return 'Fix undone' + (a.reason ? ': ' + a.reason : ''); }
    return 'Fix';
  }
  if (e.action === 'wave_reconcile') { return 'Reconciled on KTC’s Wave record and locked (closing ' + money(a.closing_minor) + ')'; }
  if (e.action === 'note_reconcile') { return 'Reconciled with a note and locked' + (a.difference_minor ? ' (difference ' + money(a.difference_minor) + ' left)' : '') + (a.note ? ': ' + a.note : ''); }
  if (e.action === 'void') { return 'Voided' + (a.reason ? ': ' + a.reason : ''); }
  return e.action;
}

function LineEditor({ line, statement, onEdit, act, working, card }) {
  var editor = useRef(null);
  useEffect(function () { editor.current?.scrollIntoView({ block: 'center', inline: 'nearest' }); }, [line.id]);
  var [day, setDay] = useState(line.date);
  var [amount, setAmount] = useState((Math.abs(line.amount) / 100).toFixed(2));
  var [sign, setSign] = useState(line.amount < 0 ? -1 : 1);
  var [why, setWhy] = useState('');
  var [error, setError] = useState('');
  var removed = line.correction === 'removed';
  var cents = parseCents(amount);
  var blocked = working || why.trim().length < 10;
  function save(mode) {
    if (mode === 'remove' && !window.confirm('Remove this line from reconciliation? The original bank record will remain available.')) { return; }
    setError('');
    act({ action: 'correct_line', mode: mode, line_id: line.id, expected_minor: line.amount, expected_day: line.date,
      expected_state: line.correction || null, day: day, minor: sign * cents, reason: why.trim() },
      'Correction saved in audit history.').then(function (r) { if (r && !r.ok) { setError(r.error || 'Check the statement and try again.'); } });
  }
  return <div ref={editor} style={{ padding: 8, display: 'grid', gap: 6, minWidth: 215, whiteSpace: 'normal' }}>
    <b>Reconciliation only</b>
    {!removed && <>
      <input aria-label="Transaction date" style={ctl} type="date" min={statement.period_from} max={statement.period_to} value={day} onChange={e => setDay(e.target.value)} />
      <select aria-label="Direction" style={ctl} value={sign} onChange={e => setSign(Number(e.target.value))}>
        <option value="1">{card ? 'Payment / credit' : 'Money in'}</option><option value="-1">{card ? 'Charge' : 'Money out'}</option>
      </select>
      <input aria-label="Transaction amount" style={ctl} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
    </>}
    <textarea aria-label="Reason for correction" style={ctl} placeholder="Reason (10 characters minimum)" value={why} maxLength={300} onChange={e => setWhy(e.target.value)} />
    {!removed && <button type="button" style={btn} disabled={blocked || !(cents > 0) || !day || day < statement.period_from || day > statement.period_to ||
      (day === line.date && sign * cents === line.amount)} onClick={() => save('edit')}>Save correction</button>}
    {!removed && <button type="button" disabled={blocked} style={{ ...btn, color: '#fca5a5' }} onClick={() => save('remove')}>Remove from reconciliation</button>}
    {line.correction && <button type="button" style={btn} disabled={blocked} onClick={() => save('restore')}>Restore original</button>}
    <button type="button" style={btn} disabled={working} onClick={() => onEdit(null)}>Cancel</button>
    {error && <span role="alert" style={{ color: '#fca5a5' }}>{error}</span>}
  </div>;
}

function LineGroup(props) {
  var card = props.card;
  return <div style={{ marginTop: 12 }}>
    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>{props.title} ({props.lines.length})</div>
    <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%' }}>
      <thead><tr>
        <th style={Object.assign({}, head, { width: 34 })}>✓</th><th style={Object.assign({}, head, { width: 96 })}>Date</th><th style={head}>Description</th>
        <th style={Object.assign({}, head, { textAlign: 'right', width: 120 })}>{card ? 'Payment / credit' : 'Money in'}</th><th style={Object.assign({}, head, { textAlign: 'right', width: 120 })}>{card ? 'Charge' : 'Money out'}</th><th style={Object.assign({}, head, { width: 210 })}>Note</th>
      </tr></thead>
      <tbody>
        {props.lines.map(function (l) {
          var was = !!l.cleared; var now = (was && !props.rem[l.id]) || (!was && !!props.add[l.id]);
          var can = props.toggle && (was || props.tickable(l));
          var amt = was ? l.cleared_amount : l.amount;
          var note = l.later_statement_to ? 'cleared on the statement ending ' + l.later_statement_to : l.changed ? 'changed in the bank feed since it was ticked' : l.pending ? 'pending' : l.duplicate ? 'duplicate' : (was ? (l.cleared === 'auto' ? 'ticked from the PDF' : 'ticked') : '');
          var changedHere = was !== now;
          return <tr key={l.id} onClick={can ? function () { props.toggle(l); } : undefined} style={{ cursor: can ? 'pointer' : 'default', background: changedHere ? '#1e293b' : 'transparent', opacity: l.duplicate || l.pending ? 0.6 : 1 }}>
            <td style={cell}>{l.pending || l.duplicate || l.later_statement_to ? '' : <span style={{ display: 'inline-block', width: 14, height: 14, border: '1px solid ' + C.text, background: now ? C.green : 'transparent' }} />}</td>
            <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{l.date}</td>
            <td style={Object.assign({}, cell, { color: l.payroll_hidden ? C.dim : C.text })}>{l.text}</td>
            <td style={num}>{l.payroll_hidden ? '—' : amt !== null && amt > 0 ? centsText(amt) : ''}</td>
            <td style={num}>{l.payroll_hidden ? '—' : amt !== null && amt < 0 ? centsText(-amt) : ''}</td>
            <td style={Object.assign({}, cell, { color: l.changed ? '#fcd34d' : C.dim, fontSize: 12 })}>
              {l.correction === 'removed' ? 'Removed' : l.correction === 'edited' ? 'Corrected · ' + note : note}
              {props.onEdit && !l.pending && !l.payroll_hidden && !l.later_statement_to && (!l.duplicate || l.correction === 'removed') &&
                Number.isSafeInteger(l.amount) && <div onClick={e => e.stopPropagation()}>
                  {props.editing === l.id ? <LineEditor {...props} line={l} /> : was ? 'Untick and save before editing' :
                    <button type="button" style={btn} disabled={!!props.pendingCount || props.working || !!props.editing}
                      onClick={() => props.onEdit(l.id)}>{l.correction === 'removed' ? 'Restore' : 'Edit'}</button>}
                </div>}
            </td>
          </tr>;
        })}
      </tbody>
    </table></div>
  </div>;
}

// for the screen test (rendered with made-up data)
export { Grid, LineGroup, DiagItem, ReaderNote, Legend, ArchiveBanner, Notice, eventText };
