// v55.83-AEF — Max, 7 Dec 2026 (validating bill 18550): "give validation for every reason given to check .. needs clarity".
// One written note for EACH issue the Hub's check raised, instead of one note for all of them. Pure; safe on server and browser.
// SWC-safe (var + concatenation).
//   issueKey(flag, i)        → a stable key for one issue (code + what it is about)
//   noteRule(flag)           → 'note' (a note clears it) · 'override' (a stopping issue a note may clear) · 'fix' (must be corrected)
//   missingIssueNotes(...)   → what is still needed, issue by issue, in plain words
//   composeResolution(...)   → the one text kept on the bill and the audit trail: every issue with its note
export var ISSUE_NOTE_MIN = 10;
// v55.83-AMH — what a person wrote is kept whole. It was cut without a word: an answer and the note at 1,000 characters, the price note at 4,000,
// a dispute at 500 (Max, 29 Dec 2026: "why am i not seeing the full history ...it is truncated"). A longer text than NOTE_MAX is refused in words.
export var NOTE_MAX = 10000;
export function tooLong(text, what) {
  var n = String(text == null ? '' : text).trim().length;
  return n > NOTE_MAX ? what + ' has ' + n.toLocaleString('en-US') + ' characters and the Hub keeps up to ' + NOTE_MAX.toLocaleString('en-US') + '. Make it shorter: nothing was saved.' : '';
}
// Everything typed in the validation window. '' = it all fits. With an answer for each issue, the price note is only those answers put together.
export function tooLongIn(v) {
  var d = v || {}; var answers = d.issue_decisions && typeof d.issue_decisions === 'object' ? d.issue_decisions : {}; var notes = d.price_notes && typeof d.price_notes === 'object' ? d.price_notes : {};
  var typed = [[d.notes, 'The note']].concat(Object.keys(answers).map(function (k) { return [answers[k] && answers[k].note, 'An answer']; }), Object.keys(notes).map(function (k) { return [notes[k], 'An answer']; }));
  if (typed.length === 1) { typed.push([d.price_resolution, 'The note about the price check']); }
  return typed.map(function (x) { return tooLong(x[0], x[1]); }).filter(Boolean)[0] || '';
}
// Max 10 Dec (bill 18550, release 1002-796: "This order does exist in the system ... what do you mean ... no warehouse order found").
// The Hub checks its OWN COPY of the Warehouse orders, and the Warehouse sends only these (nextrade-app HubFeedController.php shipping():
// created_at >= today − 2 years, OR shipped_date >= 2026-06-01, OR load_date >= 2026-06-01). If that feed window changes, change this line.
export var WAREHOUSE_FEED_WINDOW = 'orders created in the last 2 years, or shipped or loaded since 1 June 2026';

// A stopping issue a note may clear: no Warehouse order found for the release (e.g. an order older than the Hub's copy of the
// Warehouse). A duplicate bill for the same release, or a release that disagrees with its container / invoice, must be corrected.
// Only when the bill names its release (flag.overridable, or the older 'Verify the Warehouse order for …' wording): the database
// still claims that release, so the one-bill-per-release rule holds. With no release at all the bill must name one first.
function overridable(f) { return f.code === 'shipment_order_required' && (f.overridable === true || /^Verify the Warehouse order for /.test(String(f.text || ''))); }

export function issueKey(flag, i) {
  var f = flag || {};
  var about = f.rule_id != null && String(f.rule_id) !== '' ? String(f.rule_id) : (f.line_no != null ? 'line' + f.line_no : String(i == null ? 0 : i));
  return String(f.code || 'issue') + ':' + about;
}

export function noteRule(flag) {
  var f = flag || {};
  if (!f.blocking) { return 'note'; }
  return overridable(f) ? 'override' : 'fix';
}

export function issueTitle(flag) {
  var f = flag || {};
  return f.text || (f.cols && f.cols.issue) || f.code || 'Issue';
}

function noteFor(notes, flag, i) {
  var n = notes && notes[issueKey(flag, i)];
  return String(n == null ? '' : n).trim();
}

// [{ key, title, rule, why }] — empty when every issue has what it needs
export function missingIssueNotes(flags, notes) {
  var out = [];
  (flags || []).forEach(function (f, i) {
    var rule = noteRule(f);
    if (rule === 'fix') { out.push({ key: issueKey(f, i), title: issueTitle(f), rule: rule, why: 'must be corrected on the bill — a note cannot clear it' }); return; }
    if (noteFor(notes, f, i).length < ISSUE_NOTE_MIN) {
      out.push({ key: issueKey(f, i), title: issueTitle(f), rule: rule, why: rule === 'override' ? 'write why it is right to validate without the Warehouse order (' + ISSUE_NOTE_MIN + '+ characters)' : 'write how this issue was checked (' + ISSUE_NOTE_MIN + '+ characters)' });
    }
  });
  return out;
}

export function composeResolution(flags, notes) {
  var lines = [];
  (flags || []).forEach(function (f, i) {
    var n = noteFor(notes, f, i);
    if (n) { lines.push('• ' + String(issueTitle(f)).substring(0, 200) + ' → ' + n); }
  });
  return lines.join('\n');
}

// only the notes for these issues, trimmed — what the server keeps
export function cleanIssueNotes(flags, notes) {
  var out = {};
  (flags || []).forEach(function (f, i) { var n = noteFor(notes, f, i); if (n) { out[issueKey(f, i)] = n; } });
  return out;
}

// ── v55.83-AEL — Max, 7 Dec 2026: "right below the issue that's there, you should have a validation, validated or disputed. And with
// the validation, you need to put exactly why ... every place that needs to be validated has to have a place where you validate or
// dispute ... when they're both validated, you don't need to enter that second [how-verified box] ... it should go on the audit trail".
// One DECISION per issue: { decision: 'validated' | 'disputed', note, by, by_name, at }, keyed by issueKey(). Pure; server + browser.
export var DECISION_WORDS = { validated: 'Validated', disputed: 'Disputed' };

function money(n) { var v = Number(n); return isFinite(v) ? '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''; }
function moreLess(f) { var a = Number(f && f.actual), e = Number(f && f.expected); if (!isFinite(a) || !isFinite(e) || a === e) { return 'different from'; } return a > e ? 'more than' : 'less than'; }

// The issue in plain words (no codes). The full text the Hub wrote is shown under it.
export function issuePlainTitle(flag) {
  var f = flag || {}; var c = String(f.code || ''); var t = String(f.text || '');
  if (c === 'shipment_amount_differs') {
    var part = / · shipping and trucking billed /.test(t) ? 'Shipping and trucking' : / · freight billed /.test(t) ? 'Freight' : 'Trucking';
    var src = /Hub estimate/.test(t) ? 'the Hub estimate' : 'the warehouse estimate';
    return part + ' billed ' + moreLess(f) + ' ' + src;
  }
  if (c === 'shipment_combined_amount_differs') { return 'Shipping and trucking together cost ' + moreLess(f) + ' the estimate'; }
  if (c === 'shipment_order_required') { if (noteRule(f) !== 'override') { return 'No Warehouse order matched — the release # is missing or unclear'; } return f.missing === 'several' ? 'More than one Warehouse order has this release' : 'This order is not in the Hub’s copy of the Warehouse (usually an older order)'; }
  if (c === 'shipment_order_conflict') { return 'The release # and the container / invoice point to different orders'; }
  if (c === 'shipment_duplicate_bill') { return 'This release already has a bill like this (possible duplicate)'; }
  if (c === 'shipment_extra_charge') { return 'Extra charge that may not be in the estimate'; }
  if (c === 'shipment_additional_service') { return 'Additional service — check it belongs to this shipment'; }
  if (c === 'shipment_currency') { return 'The bill is not in US dollars'; }
  if (c === 'shipment_estimate_missing') { return 'No estimate to compare this cost with'; }
  if (c === 'shipment_manual') { return 'Flagged for review by a person'; }
  if (c === 'shipment_invoice_who_pays') { return 'The invoice does not say who pays the ' + (f.part === 'trucking' ? 'trucking' : 'shipping') + ' (or the price KTC pays)'; } // v55.83-AHT
  if (c === 'shipment_check_unavailable') { return 'The Warehouse order check could not run'; }
  // inbound trucking bills (Max 20 Dec) — inbound-bill-check.js
  if (c === 'shipment_inbound_no_reference') { return /^sale:/.test(String(f.rule_id || '')) ? 'The bill names a sale release, not an inbound load' : 'The bill names no load number'; }
  if (c === 'shipment_inbound_load_not_found') { return f.missing === 'warehouse_has_none' ? 'The warehouse has no receipt for this load' : 'The Hub has not read this load from the warehouse yet'; }
  if (c === 'shipment_inbound_not_received') { return 'The warehouse receipt for this load is not ready (draft, removed, nothing scanned in, or not fully read)'; }
  if (c === 'shipment_inbound_load_several') { return 'More than one warehouse receipt has this load number'; }
  if (c === 'shipment_inbound_bond_differs') { return 'The bond charge does not match bonded / not bonded in the warehouse'; }
  if (c === 'shipment_inbound_amount_differs') { return 'Billed ' + moreLess(f) + ' the usual amount for this load'; }
  if (c === 'shipment_inbound_billed_twice') { return 'This load is also on another bill (possible double billing)'; }
  if (c === 'shipment_inbound_no_vendor_bill') { return 'No vendor bill for the goods on this load in the Hub yet'; }
  if (c === 'shipment_inbound_type_differs') { return 'This vendor’s bills are inbound trucking, but this bill is marked differently'; }
  if (c === 'shipment_inbound_check_unavailable') { return 'The inbound warehouse check could not run'; }
  if (c === 'LINES_TOTAL') { return 'The bill lines do not add up to the total'; }
  if (c === 'QTY_X_PRICE') { return 'A line’s quantity × rate does not match its amount'; }
  if (c === 'UNIT_MISMATCH') { return 'Billed in a different unit than the price rule'; }
  if (c === 'PRICE_HIGH') { return 'Price higher than the price rule'; }
  if (c === 'PRICE_LOW') { return 'Price lower than the price rule'; }
  if (c === 'NO_UNIT_PRICE') { return 'A line has no quantity / rate, so its price cannot be checked'; }
  if (c === 'COMMISSION_MISSING') { return 'The commission line is missing'; }
  if (c === 'COMMISSION_RATE') { return 'Commission ' + moreLess(f) + ' the agreed rate'; }
  return (f.cols && f.cols.issue) || 'An issue the Hub found';
}

// "billed $2,450.00 · expected $1,850.00 · +$600.00" when the issue carries the figures
export function issueFigures(flag) {
  var f = flag || {}; var a = Number(f.actual), e = Number(f.expected);
  if (f.actual == null || f.expected == null || !isFinite(a) || !isFinite(e)) { return ''; }
  return 'billed ' + money(a) + ' · expected ' + money(e) + ' · ' + (a >= e ? '+' : '−') + money(a - e);
}

function txt(v) { return v == null ? '' : String(v).trim(); }
export function cleanDecision(d) {
  if (!d || typeof d !== 'object' || !DECISION_WORDS[d.decision]) { return null; }
  return { decision: d.decision, note: txt(d.note), by: d.by ? String(d.by).substring(0, 80) : null, by_name: d.by_name ? String(d.by_name).substring(0, 120) : null,
    at: d.at ? String(d.at).substring(0, 40) : null, ticket: d.ticket ? String(d.ticket).substring(0, 60) : null };
}
function decOf(decisions, flag, i) { return cleanDecision(decisions && decisions[issueKey(flag, i)]); }

// What is still needed, issue by issue, before the bill may be validated: [{ key, title, rule, why }]
export function missingIssueDecisions(flags, decisions) {
  var out = [];
  (flags || []).forEach(function (f, i) {
    var rule = noteRule(f); var d = decOf(decisions, f, i); var k = issueKey(f, i); var title = issuePlainTitle(f);
    if (d && d.decision === 'disputed') { out.push({ key: k, title: title, rule: rule, why: 'was disputed — the bill cannot be validated while an issue is disputed (work the dispute ticket, then change the answer)' }); return; }
    if (rule === 'fix') { out.push({ key: k, title: title, rule: rule, why: 'must be corrected on the bill — it cannot be validated with a note (you can dispute it)' }); return; }
    if (!d) { out.push({ key: k, title: title, rule: rule, why: 'press ✓ Validated or ✗ Disputed and say why' }); return; }
    if (d.note.length < ISSUE_NOTE_MIN) { out.push({ key: k, title: title, rule: rule, why: 'say exactly why (' + ISSUE_NOTE_MIN + '+ characters)' }); }
  });
  return out;
}

// the per-issue notes in the AEF shape ({ key: note }), validated answers only — the server's AEF rules then run unchanged
export function decisionNotes(flags, decisions) {
  var out = {};
  (flags || []).forEach(function (f, i) { var d = decOf(decisions, f, i); if (d && d.decision === 'validated' && d.note) { out[issueKey(f, i)] = d.note; } });
  return out;
}

// ── v55.83-AMH — the same answer given to five questions is ONE answer with its five questions. rows = decisionRows / the event's issue_decisions.
// → [{ decision, note, by_name, at, ticket, questions: [row, …] }] in the order the questions were asked
export function sameAnswers(rows) {
  var out = [];
  (rows || []).forEach(function (r) {
    if (!r) { return; }
    var key = [r.decision === 'disputed' ? 'disputed' : 'validated', txt(r.note), r.by || r.by_name || '', r.ticket || ''].join('|');
    var g = txt(r.note) ? out.filter(function (x) { return x.key === key; })[0] : null;
    if (g) { g.questions.push(r); return; }
    out.push({ key: key, decision: r.decision === 'disputed' ? 'disputed' : 'validated', note: txt(r.note), by_name: r.by_name || '', at: r.at || null, ticket: r.ticket || '', questions: [r] });
  });
  return out;
}
// One question in words. An extra charge is named: "Extra charge: Storage (2 days), $100.00". The release # is added only for a bill of several orders.
export function questionWords(r, release) {
  var q = r || {}; var m = /^(.+?) · (.+) \(([A-Z]{3}) ([\d.,]+)\)\. Verify whether this charge was included/.exec(txt(q.text));
  if (m) { return 'Extra charge: ' + m[2] + ', ' + (m[3] === 'USD' ? money(m[4].replace(/,/g, '')) : m[3] + ' ' + m[4]) + (release ? ', release ' + m[1] : ''); }
  return (txt(q.issue) || txt(q.text) || 'Issue') + (q.figures ? ' (' + q.figures + ')' : '');
}
var MADE = /^Checked issue by issue:/;
export function writtenByHub(note) { return MADE.test(txt(note)); }
// The answers as one text: a question with its answer on one line, or the questions under each other with their one answer after them.
export function answersText(rows) {
  var parts = sameAnswers(rows).map(function (g) {
    return g.questions.map(function (r) { return '• ' + questionWords(r); }).join('\n') + (g.questions.length > 1 ? '\n' : ' — ') + DECISION_WORDS[g.decision] + ': ' + g.note;
  });
  return parts.length ? 'Checked issue by issue:\n' + parts.join('\n') : '';
}
// The note as it was meant: one the Hub wrote from the answers is written again from them, whole (older ones were cut) and each answer once. Words a person typed are never touched.
export function wholeNote(stored, rows) {
  var s = txt(stored); var list = Array.isArray(rows) ? rows : [];
  return list.length && (!s || MADE.test(s)) ? answersText(list) : s;
}

// the how-verified record when every issue was answered (it replaces the separate "HOW did you verify it" box)
export function composeHowVerified(flags, decisions) { return answersText(decisionRows(flags, decisions)); }

// one row per issue for the audit trail and the Warehouse check: who, when, issue, decision, note
export function decisionRows(flags, decisions, fallback) {
  var fb = fallback || {}; var rows = [];
  (flags || []).forEach(function (f, i) {
    var d = decOf(decisions, f, i); if (!d) { return; }
    rows.push({ key: issueKey(f, i), code: String(f.code || ''), issue: issuePlainTitle(f), text: String(issueTitle(f)).substring(0, 300), figures: issueFigures(f) || undefined,
      decision: d.decision, note: d.note, by: d.by || fb.by || null, by_name: d.by_name || fb.by_name || null, at: d.at || fb.at || null, ticket: d.ticket || undefined });
  });
  return rows;
}

// the draft keeps each answer with WHO gave it and WHEN; an unchanged answer keeps its first stamp
export function stampDecisions(prev, next, who) {
  var out = {}; var w = who || {}; var p = prev && typeof prev === 'object' ? prev : {};
  if (!next || typeof next !== 'object' || Array.isArray(next)) { return out; }
  Object.keys(next).slice(0, 60).forEach(function (k) {
    var d = cleanDecision(next[k]); if (!d) { return; }
    var old = cleanDecision(p[k]);
    var same = old && old.decision === d.decision && old.note === d.note;
    out[String(k).substring(0, 300)] = { decision: d.decision, note: d.note, by: same ? old.by : (w.by || null), by_name: same ? old.by_name : (w.by_name || null), at: same ? old.at : (w.at || null), ticket: d.ticket || (old && old.ticket) || null };
  });
  return out;
}
