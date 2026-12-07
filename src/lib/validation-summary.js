// What the first validation said, for the people who check a bill against the warehouse (Max, 7 Dec 2026: "when we check against
// the warehouse ... we should also see what the initial validation that happened, who validated it, and if there's any notes to the
// validation, so we can see all the notes for this before we give our own answer"). Read only. SWC-safe: var + concatenation.
import { agreedLabel } from './bill-agreed-reduction';

export var SUMMARY_EVENT_KINDS = ['validated', 'validation_reopened', 'agreed_reduction'];
function txt(v) { return v == null ? '' : String(v).trim(); }

// bill = the vendor_bills row; events = its vendor_bill_events of SUMMARY_EVENT_KINDS (any order); names = { userId: 'Name' }
export function summarizeValidation(bill, events, names) {
  var b = bill || {}, nm = names || {};
  var ev = (events || []).slice().sort(function (a, c) { return String(c.created_at || '').localeCompare(String(a.created_at || '')); });
  var lastV = ev.filter(function (e) { return e.kind === 'validated'; })[0] || null;
  var d = (lastV && lastV.details && typeof lastV.details === 'object') ? lastV.details : {};
  var issueNotes = d.issue_notes && typeof d.issue_notes === 'object' ? Object.keys(d.issue_notes).map(function (k) { return txt(d.issue_notes[k]); }).filter(Boolean) : [];
  return {
    status: txt(b.validation_status) || 'pending',
    validated: b.validation_status === 'validated',
    by_name: nm[b.validated_by] || (lastV && nm[lastV.actor_id]) || (b.validated_by ? '(unknown person)' : ''),
    at: b.validated_at || (lastV && lastV.created_at) || null,
    notes: txt(b.validation_notes) || txt(d.notes),
    issue_notes: issueNotes,
    price_resolution: txt(b.price_resolved_note),
    price_resolved_by_name: nm[b.price_resolved_by] || '',
    order_override: Array.isArray(d.order_override) ? d.order_override.map(txt).filter(Boolean) : [],
    warehouse_reference: txt(b.warehouse_reference) || txt(d.warehouse_reference),
    agreed: agreedLabel(b), agreed_reason: txt(b.agreed_reduction_reason), agreed_contact: txt(b.agreed_reduction_contact),
    history: ev.map(function (e) {
      var x = e.details && typeof e.details === 'object' ? e.details : {};
      var what = e.kind === 'validated' ? 'validated' + (txt(x.notes) ? ': ' + txt(x.notes) : '')
        : e.kind === 'validation_reopened' ? 'reopened the validation' + (txt(x.reason) ? ': ' + txt(x.reason) : '')
        : 'lowered the amount to $' + Number(x.to || 0).toFixed(2) + ' (vendor agreed' + (txt(x.contact) ? ', ' + txt(x.contact) : '') + ')' + (txt(x.reason) ? ': ' + txt(x.reason) : '');
      return { kind: e.kind, at: e.created_at || null, by_name: nm[e.actor_id] || '', text: what.substring(0, 600) };
    })
  };
}

export async function loadValidationSummary(db, billId) {
  try {
    var b = await db.from('vendor_bills').select('*').eq('id', billId).maybeSingle();
    if (b.error || !b.data) { return null; }
    var ev = await db.from('vendor_bill_events').select('kind, actor_id, details, created_at').eq('bill_id', billId).in('kind', SUMMARY_EVENT_KINDS).order('created_at', { ascending: false }).limit(20);
    var events = (ev && !ev.error && ev.data) || [];
    var ids = [b.data.validated_by, b.data.price_resolved_by].concat(events.map(function (e) { return e.actor_id; }))
      .filter(function (x) { return x && /^[0-9a-f-]{36}$/i.test(String(x)); });
    var names = {};
    if (ids.length) { var u = await db.from('users').select('id, name, email').in('id', Array.from(new Set(ids))); ((u && u.data) || []).forEach(function (r) { names[r.id] = r.name || r.email || ''; }); }
    return summarizeValidation(b.data, events, names);
  } catch (e) { return null; } // the check still opens; the box just has no validation block
}
