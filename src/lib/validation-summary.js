// What the first validation said, for the people who check a bill against the warehouse (Max, 7 Dec 2026: "when we check against
// the warehouse ... we should also see what the initial validation that happened, who validated it, and if there's any notes to the
// validation, so we can see all the notes for this before we give our own answer"). Read only. SWC-safe: var + concatenation.
// v55.83-AEL (Max 7 Dec: "It tells you exactly what the first signer did, what he validated, what they did, what notes were changed, what
// things they had to update") — each issue's ✓ Validated / ✗ Disputed answer (who, when, why) and every field changed while validating.
import { agreedLabel } from './bill-agreed-reduction';
import { answersText, wholeNote, writtenByHub } from './price-issue-notes';

export var SUMMARY_EVENT_KINDS = ['validated', 'validation_reopened', 'agreed_reduction', 'disputed', 'dispute_resolved'];
// the audit lines that mean "a field on the bill was changed or updated"
export var CHANGE_ACTIONS = ['bill_release_set', 'bill_reference_set', 'bill_direction_set', 'bill_validation_progress_saved', 'bill_amount_lowered_vendor_agreed', 'bill_shipping_flagged', 'bill_updated', 'bill_lines_saved'];
function txt(v) { return v == null ? '' : String(v).trim(); }
function usd(n) { return '$' + Number(n || 0).toFixed(2); }
var DIR_WORDS = { inbound: 'Inbound', outbound: 'Outbound', operational: 'Operational' };
function fromTo(label, x) { if (!x || typeof x !== 'object') { return ''; } return label + ' ' + (x.from ? txt(x.from).replace(/_/g, ' ') + ' → ' : 'set to ') + txt(x.to).replace(/_/g, ' '); }

// one audit line → plain words ('' when it is not a field change)
export function changeWords(action, details) {
  var d = details && typeof details === 'object' ? details : {};
  if (action === 'bill_release_set') { return 'release # ' + (d.from ? txt(d.from) + ' → ' : 'set to ') + txt(d.to) + (d.via ? ' (on the wire)' : ''); }
  if (action === 'bill_reference_set') { return 'reference ' + (d.from ? txt(d.from) + ' → ' : 'set to ') + txt(d.to) + (d.via ? ' (on the wire)' : ''); }
  if (action === 'bill_direction_set') { return 'marked ' + (DIR_WORDS[d.to] || txt(d.to)) + (d.from ? ' (was ' + (DIR_WORDS[d.from] || txt(d.from)) + ')' : '') + (d.via ? ' (on the wire)' : ''); }
  if (action === 'bill_validation_progress_saved') { return [fromTo('type', d.bill_type), fromTo('direction', d.shipment_direction)].filter(Boolean).join(' · '); }
  if (action === 'bill_amount_lowered_vendor_agreed') { return 'amount lowered ' + usd(d.from) + ' → ' + usd(d.to) + ' (vendor agreed' + (txt(d.contact) ? ', ' + txt(d.contact) : '') + ')' + (txt(d.reason) ? ': ' + txt(d.reason) : ''); }
  if (action === 'bill_shipping_flagged') { return 'flagged for review: ' + txt(d.reason); }
  if (action === 'bill_updated') { return 'bill details edited' + (d.amount != null ? ' (amount ' + usd(d.amount) + ')' : '') + (d.category ? ' · category ' + txt(d.category) : ''); }
  if (action === 'bill_lines_saved') { return 'bill lines edited (' + (Number(d.lines) || 0) + ' line' + (Number(d.lines) === 1 ? '' : 's') + ')'; }
  return '';
}

// bill = the vendor_bills row; events = its vendor_bill_events of SUMMARY_EVENT_KINDS (any order); names = { userId: 'Name' };
// auditRows (optional) = its hub_audit_log lines of CHANGE_ACTIONS
export function summarizeValidation(bill, events, names, auditRows) {
  var b = bill || {}, nm = names || {};
  var ev = (events || []).slice().sort(function (a, c) { return String(c.created_at || '').localeCompare(String(a.created_at || '')); });
  var lastV = ev.filter(function (e) { return e.kind === 'validated'; })[0] || null;
  var d = (lastV && lastV.details && typeof lastV.details === 'object') ? lastV.details : {};
  var issueNotes = d.issue_notes && typeof d.issue_notes === 'object' ? Object.keys(d.issue_notes).map(function (k) { return txt(d.issue_notes[k]); }).filter(Boolean) : [];
  // the answers given at this validation, plus any issue disputed since the last reopen (a dispute stops the validation)
  var lastReopen = ev.filter(function (e) { return e.kind === 'validation_reopened'; })[0] || null;
  var since = lastReopen ? String(lastReopen.created_at || '') : '';
  var decisions = (Array.isArray(d.issue_decisions) ? d.issue_decisions : []).map(function (r) {
    return { issue: txt(r.issue) || txt(r.text), text: txt(r.text), figures: txt(r.figures), decision: r.decision === 'disputed' ? 'disputed' : 'validated', note: txt(r.note),
      by_name: txt(r.by_name) || nm[r.by] || '', at: r.at || (lastV && lastV.created_at) || null };
  });
  ev.forEach(function (e) {
    var x = e.details && typeof e.details === 'object' ? e.details : {};
    if (e.kind !== 'disputed' || !x.issue || String(e.created_at || '') < since) { return; }
    decisions.push({ issue: txt(x.issue.issue) || txt(x.issue.text) || 'Issue', text: txt(x.issue.text), figures: '', decision: 'disputed', note: txt(x.reason), by_name: nm[e.actor_id] || '', at: e.created_at || null, ticket: txt(x.ticket) });
  });
  var until = (b.validation_status === 'validated' && (b.validated_at || (lastV && lastV.created_at))) ? String(b.validated_at || lastV.created_at) : '';
  var changes = [];
  (auditRows || []).slice().sort(function (a, c) { return String(a.at || '').localeCompare(String(c.at || '')); }).forEach(function (r) {
    var at = String(r.at || '');
    if (since && at && at < since) { return; }
    if (until && at && at > until) { return; }
    var w = changeWords(r.action, r.details); if (!w) { return; }
    changes.push({ at: r.at || null, by_name: nm[r.actor_id] || '', text: w.substring(0, 400) });
  });
  if (d.changed && typeof d.changed === 'object') { // what the validation itself changed (type / direction picked in the box)
    var cw = [fromTo('type', d.changed.bill_type), fromTo('direction', d.changed.shipment_direction)].filter(Boolean).join(' · ');
    if (cw) { changes.push({ at: lastV.created_at || null, by_name: nm[lastV.actor_id] || '', text: cw + ' (at validation)' }); }
  }
  return {
    status: txt(b.validation_status) || 'pending',
    validated: b.validation_status === 'validated',
    by_name: nm[b.validated_by] || (lastV && nm[lastV.actor_id]) || (b.validated_by ? '(unknown person)' : ''),
    at: b.validated_at || (lastV && lastV.created_at) || null,
    notes: !txt(b.validation_notes) || txt(b.validation_notes) === txt(d.notes) ? wholeNote(d.notes, d.issue_decisions) : txt(b.validation_notes), // v55.83-AMH: whole, never the cut one
    issue_notes: issueNotes,
    checks: ['matches_records', 'goods_received', 'charges_accurate'].filter(function (k) { return !!d.checks && d.checks[k] === true; }), // v55.83-AMH: what was ticked
    issue_decisions: decisions,
    changes: changes.slice(-20),
    disputed: b.disputed === true, dispute_reason: txt(b.dispute_reason),
    price_resolution: txt(b.price_resolved_note),
    price_resolved_by_name: nm[b.price_resolved_by] || '',
    order_override: Array.isArray(d.order_override) ? d.order_override.map(txt).filter(Boolean) : [],
    warehouse_reference: txt(b.warehouse_reference) || txt(d.warehouse_reference),
    agreed: agreedLabel(b), agreed_reason: txt(b.agreed_reduction_reason), agreed_contact: txt(b.agreed_reduction_contact),
    history: ev.map(function (e) {
      var x = e.details && typeof e.details === 'object' ? e.details : {};
      var said = e.kind === 'validated' ? wholeNote(x.notes, x.issue_decisions) : '';
      var what = e.kind === 'validated' ? 'validated' + (said ? ': ' + said : '')
        : e.kind === 'validation_reopened' ? 'reopened the validation' + (txt(x.reason) ? ': ' + txt(x.reason) : '')
        : e.kind === 'disputed' ? 'disputed the bill' + (x.issue && txt(x.issue.issue) ? ' (' + txt(x.issue.issue) + ')' : '') + (txt(x.reason) ? ': ' + txt(x.reason) : '') + (txt(x.ticket) ? ' — ticket ' + txt(x.ticket) : '')
        : e.kind === 'dispute_resolved' ? 'resolved the dispute' + (txt(x.resolution) ? ': ' + txt(x.resolution) : '')
        : 'lowered the amount to $' + Number(x.to || 0).toFixed(2) + ' (vendor agreed' + (txt(x.contact) ? ', ' + txt(x.contact) : '') + ')' + (txt(x.reason) ? ': ' + txt(x.reason) : '');
      return { kind: e.kind, at: e.created_at || null, by_name: nm[e.actor_id] || '', text: what };
    })
  };
}

// v55.83-AMH — the History of a bill (bill_history). One validation is one line with every answer whole and once: the event keeps the answers, the
// log has the note (cut at 1,000 characters before) and one more line for each answer. rows = both, before the doubles are taken out.
export function wholeValidations(rows) {
  var list = rows || []; var shown = [];
  function near(r) { // the validation this line belongs to: the same person, within two minutes, the closest one
    return list.filter(function (e) { return e._src === 'events' && e.action === 'bill_validated' && e.actor_id === r.actor_id && e.details && Array.isArray(e.details.issue_decisions) && e.details.issue_decisions.length; })
      .map(function (e) { return { e: e, gap: Math.abs(Date.parse(e.at) - Date.parse(r.at)) }; }).filter(function (x) { return x.gap <= 120000; }).sort(function (a, b) { return a.gap - b.gap; }).map(function (x) { return x.e; })[0] || null;
  }
  list.filter(function (r) { return r.action === 'bill_validated'; }).map(function (r) { return { r: r, e: near(r) }; }).filter(function (x) { return x.e; }).forEach(function (x) {
    var answers = x.e.details.issue_decisions; var note = txt(x.e.details.notes);
    x.whole = note && !writtenByHub(note) ? note + '\n' + answersText(answers) : wholeNote(note, answers); shown.push(x);
  });
  shown.forEach(function (x) { x.r.details = Object.assign({}, x.r.details, { notes: x.whole }); });
  return list.filter(function (r) {
    if (r.action !== 'bill_issue_decision' || !r.details || r.details.with_validation !== true) { return true; }
    var e = near(r); if (!e) { return true; }
    return !e.details.issue_decisions.some(function (a) { return txt(a.note) === txt(r.details.note) && txt(a.text) === txt(r.details.issue_text) && txt(a.issue) === txt(r.details.issue); });
  });
}

function isId(x) { return x && /^[0-9a-f-]{36}$/i.test(String(x)); }

// bills = vendor_bills rows (already read). One read each for the events, the audit lines and the names. → { billId: summary }
// Fail-soft: a read that fails leaves that part empty (the screen still opens).
export async function loadValidationSummaries(db, bills) {
  var list = (bills || []).filter(function (b) { return b && b.id; });
  var out = {}; if (!list.length) { return out; }
  var ids = list.map(function (b) { return b.id; });
  var events = [], auditRows = [];
  try { var ev = await db.from('vendor_bill_events').select('bill_id, kind, actor_id, details, created_at').in('bill_id', ids).in('kind', SUMMARY_EVENT_KINDS).order('created_at', { ascending: false }).limit(40 * ids.length); events = (ev && !ev.error && ev.data) || []; } catch (eE) { events = []; }
  try { var au = await db.from('hub_audit_log').select('entity_id, actor_id, action, details, at').eq('entity', 'vendor_bill').in('entity_id', ids.map(String)).in('action', CHANGE_ACTIONS).order('at', { ascending: false }).limit(40 * ids.length); auditRows = (au && !au.error && au.data) || []; } catch (eA) { auditRows = []; }
  var people = [];
  list.forEach(function (b) { people.push(b.validated_by, b.price_resolved_by); });
  events.forEach(function (e) { people.push(e.actor_id); var x = e.details || {}; (Array.isArray(x.issue_decisions) ? x.issue_decisions : []).forEach(function (r) { people.push(r && r.by); }); });
  auditRows.forEach(function (r) { people.push(r.actor_id); });
  people = Array.from(new Set(people.filter(isId)));
  var names = {};
  if (people.length) { try { var u = await db.from('users').select('id, name, email').in('id', people); ((u && u.data) || []).forEach(function (r) { names[r.id] = r.name || r.email || ''; }); } catch (eU) { names = {}; } }
  list.forEach(function (b) {
    out[b.id] = summarizeValidation(b, events.filter(function (e) { return e.bill_id === b.id; }), names, auditRows.filter(function (r) { return String(r.entity_id) === String(b.id); }));
  });
  return out;
}

export async function loadValidationSummary(db, billId) {
  try {
    var b = await db.from('vendor_bills').select('*').eq('id', billId).maybeSingle();
    if (b.error || !b.data) { return null; }
    var all = await loadValidationSummaries(db, [b.data]);
    return all[b.data.id] || null;
  } catch (e) { return null; } // the check still opens; the box just has no validation block
}
