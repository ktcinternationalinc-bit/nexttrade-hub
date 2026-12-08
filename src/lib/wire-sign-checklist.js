// v55.83 wire one-list (Max 8 Dec 2026): the second signer's list — one line per bill on the wire, one result, one action, the
// first validator's record and any difference a person already approved, then the signature on the same screen. Pure words and
// looks only (tested in __tests__/test-v55-83-wire-sign-one-list.js); the rules that block or allow signing stay on the server.
import { wireBillResult } from './wire-warehouse-review';

// one solid block per result (approved Hub look: true black, square, solid status blocks)
export var RESULT_LOOK = {
  pass: { label: 'PASS', bg: '#22c55e', fg: '#000000', border: '#22c55e' },
  reviewed: { label: 'PASS — REVIEWED', bg: '#000000', fg: '#22c55e', border: '#22c55e' },
  fail: { label: 'FAIL', bg: '#ef4444', fg: '#000000', border: '#ef4444' },
  service: { label: 'SERVICE', bg: '#a3a3a3', fg: '#000000', border: '#a3a3a3' },
  blocked: { label: 'CAN’T CHECK', bg: '#f59e0b', fg: '#000000', border: '#f59e0b' },
};

export function resultOf(bill) { return (bill && bill.result) || wireBillResult(bill || {}); }

// the one action a line offers (null when nothing is left to do on it)
export function lineAction(bill) {
  if (!bill || bill.confirmed) return null;
  var r = resultOf(bill);
  if (r === 'fail') return { key: 'look', label: 'Look at it' };
  if (r === 'service') return { key: 'view', label: 'View bill' };
  if (r === 'pass' || r === 'reviewed') return { key: 'confirm', label: 'Confirm' };
  return null;
}

export function whenET(s) {
  if (!s) return '';
  try { return new Date(s).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'; } catch (e) { return String(s); }
}

function num(n) { return Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }); }
function signed(n) { return (Number(n) > 0 ? '+' : '') + num(n); }

// "Folds Texas billed 3,957 lb vs warehouse 4,562 lb (+605 lb, +15.29%)" — the figures as they stood
export function figureWords(label, f, fallback) {
  if (!f || (f.billed == null && f.received == null)) return label + (fallback ? ' — ' + String(fallback).toLowerCase() : '');
  var u = f.unit ? ' ' + f.unit : '';
  var out = label + ' billed ' + (f.billed == null ? '—' : num(f.billed) + u) + ' vs warehouse ' + (f.received == null ? '—' : num(f.received) + u);
  if (f.diff != null) out += ' (' + signed(f.diff) + u + (f.pct != null ? ', ' + signed(f.pct) + '%' : '') + ')';
  return out;
}

// Max 8 Dec: "if there was a discrepancy and they approved it, you would have to put that" — one plain line per decided difference
export function approvalWords(a) {
  var who = (a.kind === 'resolve' ? 'Issue resolved by ' : 'Difference approved by ') + (a.by_name || 'someone') + (a.at ? ' · ' + whenET(a.at) : '');
  return who + ' — ' + figureWords(a.label || 'A line', a.figures, a.outcome_words) + (a.reason ? ' — note: “' + a.reason + '”' : '');
}
export function serviceNoteWords(n) {
  if (!n) return '';
  return 'Reviewed in Warehouse check by ' + (n.by_name || 'someone') + (n.at ? ' · ' + whenET(n.at) : '') + (n.reason ? ' — note: “' + n.reason + '”' : '');
}

// the short sentence on the line itself
export function lineDetail(bill) {
  var r = resultOf(bill);
  if (r === 'service') return 'Service charge — no warehouse quantities. Read the bill, then confirm.';
  if (r === 'blocked') return bill.reason || 'You cannot check this bill.';
  if (r === 'fail') {
    var f = bill.failing || [];
    if (!f.length) return bill.reason || 'The warehouse comparison is not complete.';
    return f.length + ' of ' + (bill.lines || f.length) + ' line' + ((bill.lines || f.length) === 1 ? '' : 's') + ' need' + (f.length === 1 ? 's' : '') + ' a decision: ' +
      f.slice(0, 3).map(function (x) { return x.label + ' (' + String(x.words || '').toLowerCase() + ')'; }).join(' · ') + (f.length > 3 ? ' …' : '');
  }
  if (r === 'reviewed') return 'Did not match by itself. ' + (bill.approvals || []).length + ' difference' + ((bill.approvals || []).length === 1 ? ' was' : 's were') + ' approved — see below.';
  return 'All ' + (bill.lines || 0) + ' line' + (bill.lines === 1 ? '' : 's') + ' match the warehouse.';
}

// what the first validator did (AEL `settled` on the wire line): who / when, each issue answered with the note, each change
export function validatorLines(settled) {
  var s = settled || null;
  if (!s) return { who: null, items: [{ tone: 'none', mark: '—', text: 'No validation record found for this bill.', note: '' }] };
  var items = [];
  (s.issue_decisions || []).forEach(function (d) {
    var ok = d.decision !== 'disputed';
    items.push({ tone: ok ? 'ok' : 'bad', mark: ok ? '✓ Validated —' : '✗ Disputed —', text: (d.issue || 'Issue') + (d.figures ? ' (' + d.figures + ')' : ''),
      note: (d.note ? 'Why: “' + d.note + '”' : '') + (d.by_name && d.by_name !== s.by_name ? ' · ' + d.by_name : '') });
  });
  (s.changes || []).forEach(function (c) { items.push({ tone: 'change', mark: 'Changed —', text: c.text || '', note: c.by_name && c.by_name !== s.by_name ? c.by_name : '' }); });
  if (s.agreed) items.push({ tone: 'change', mark: 'Agreed —', text: s.agreed, note: '' });
  (s.order_override || []).forEach(function (t) { items.push({ tone: 'change', mark: 'Without the warehouse order —', text: t, note: '' }); });
  if (s.price_resolution && !(s.issue_decisions || []).length) items.push({ tone: 'ok', mark: 'Price check —', text: s.price_resolution, note: '' });
  if (!items.length) items.push({ tone: 'none', mark: '—', text: 'No issues raised. Nothing changed.', note: '' });
  return { who: (s.by_name || 'someone') + (s.at ? ' · ' + whenET(s.at) : ''), items: items };
}

// the numbered path at the top: 1 Check bills → 2 Approve any failures → 3 Sign
export function checklistSteps(bills, signed) {
  var list = bills || [];
  var fails = list.filter(function (b) { return !b.confirmed && resultOf(b) === 'fail'; }).length;
  var others = list.filter(function (b) { return !b.confirmed && resultOf(b) !== 'fail'; }).length;
  var all = list.length > 0 && list.every(function (b) { return b.confirmed; });
  return [
    { n: 1, title: 'Check bills', sub: others ? others + ' to confirm' : 'Done', state: others ? 'current' : 'done' },
    { n: 2, title: 'Approve any failures', sub: fails ? fails + ' bill' + (fails === 1 ? '' : 's') + ' need' + (fails === 1 ? 's' : '') + ' your approval' : 'No failures left', state: fails ? (others ? 'waiting' : 'current') : 'done' },
    { n: 3, title: 'Sign', sub: signed ? 'Signed' : all ? 'Ready to sign' : 'Unlocks when every bill is confirmed', state: signed ? 'done' : all ? 'current' : 'waiting' },
  ];
}
