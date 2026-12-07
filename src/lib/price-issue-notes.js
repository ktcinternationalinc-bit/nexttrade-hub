// v55.83-AEF — Max, 7 Dec 2026 (validating bill 18550): "give validation for every reason given to check .. needs clarity".
// One written note for EACH issue the Hub's check raised, instead of one note for all of them. Pure; safe on server and browser.
// SWC-safe (var + concatenation).
//   issueKey(flag, i)        → a stable key for one issue (code + what it is about)
//   noteRule(flag)           → 'note' (a note clears it) · 'override' (a stopping issue a note may clear) · 'fix' (must be corrected)
//   missingIssueNotes(...)   → what is still needed, issue by issue, in plain words
//   composeResolution(...)   → the one text kept on the bill and the audit trail: every issue with its note
export var ISSUE_NOTE_MIN = 10;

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

// only the notes for these issues, trimmed and capped — what the server keeps
export function cleanIssueNotes(flags, notes) {
  var out = {};
  (flags || []).forEach(function (f, i) { var n = noteFor(notes, f, i); if (n) { out[issueKey(f, i)] = n.substring(0, 1000); } });
  return out;
}
