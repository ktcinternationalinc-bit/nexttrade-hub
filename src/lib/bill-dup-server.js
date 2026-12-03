// v55.83-QH — ONE duplicate radar for every way a bill enters the system
// (multi-file import and the bills email address). Max (Nov 7 12:26):
// "duplicates can be anything similar that need to be flagged such as same
// date or reference or release number or container number etc."
//
// Verdicts:
//   skip — same vendor + same bill number, active: a hard duplicate, never
//          entered twice (reported, with the existing bill named).
//   warn — use the Bills comparison rules and include recorded payment evidence.
//          Older bills without shipment references can also match on a reference in their notes.
// Fail-soft: any lookup error just means fewer flags, never a blocked import.

import { checkOne, pairVerdict } from './bill-dup-scan';
import { addBillShipmentDetails } from './bill-shipment-details-server';
import { billContainers } from './bill-shipment-evidence';
import { fetchAllPagesStrict } from './paged-fetch';

// reference-looking tokens: ≥5 chars, at least one digit (release numbers,
// container numbers, invoice refs) — plain words never match.
export function refTokens(text) {
  var out = []; var seen = {};
  var m = String(text || '').toUpperCase().match(/[A-Z0-9][A-Z0-9-]{4,}/g) || [];
  for (var i = 0; i < m.length && out.length < 6; i++) {
    var t = m[i].replace(/^-+|-+$/g, '');
    if (t.length < 5 || !/\d/.test(t) || /^\d{4}-\d{2}-\d{2}$/.test(t) || seen[t]) { continue; }
    seen[t] = true; out.push(t);
  }
  return out;
}

async function paidNote(db, billRow) {
  try {
    var pays = await db.from('vendor_bill_payments').select('amount, voided').eq('bill_id', billRow.id);
    var paid = 0; ((pays && pays.data) || []).forEach(function (p) { if (p.voided !== true) { paid += Number(p.amount) || 0; } });
    return paid >= (Number(billRow.total_amount) || 0) - 0.005 ? ' — and that one is already PAID' : '';
  } catch (e) { return ''; }
}

export async function billDupVerdict(db, d) {
  var out = { skip: null, warn: null };
  try {
    // 1. HARD duplicate: same vendor + same bill number, active → skip.
    if (d.vendor_name && d.bill_number) {
      var dup = await db.from('vendor_bills').select('id')
        .ilike('vendor_name', d.vendor_name).ilike('bill_number', d.bill_number)
        .eq('record_status', 'active').limit(1);
      if (!dup.error && dup.data && dup.data.length > 0) {
        out.skip = 'Duplicate of an existing active bill (' + d.vendor_name + ' ' + d.bill_number + ').';
        return out;
      }
    }
    var fetchAll = build => fetchAllPagesStrict((from, to) => build().range(from, to));
    var core = 'id, vendor_name, bill_number, bill_date, total_amount, notes';
    var load = fields => fetchAll(() => db.from('vendor_bills').select(fields).eq('record_status', 'active').order('id'));
    var bills = await load(core + ', release_number, other_reference, warehouse_reference, shipment_direction, bill_type').catch(() => load(core));
    var candidate = { ...d };
    if (candidate.release_number || candidate.other_reference) {
      try { await addBillShipmentDetails(db, fetchAll, [...bills, candidate], process.env, { includeReceipts: false }); }
      catch (e) { /* The invoice still provides duplicate evidence. */ }
    }
    var verdict = checkOne(candidate, bills);
    if (verdict.level) {
      var compared = bills.filter(b => verdict.others.includes(b.id) && pairVerdict(candidate, b).level === verdict.level).slice(0, 3);
      var payments = await Promise.all(compared.map(b => paidNote(db, b)));
      var paid = compared.filter((b, i) => payments[i]).map(b => b.bill_number || b.vendor_name);
      var heading = verdict.level === 'unlikely' ? 'UNLIKELY DUPLICATE' : 'POSSIBLE DUPLICATE';
      out.warn = '⚠ ' + heading + ' — ' + verdict.reasons.join(' · ').slice(0, 350) +
        (paid.length ? ' · Already paid: ' + paid.join(', ') : '') + '. Check before paying.';
    } else if (!billContainers(candidate).length) {
      // Preserve the generic-reference check for older imports without structured shipment references.
      var tokens = new Set(refTokens(String(d.bill_number || '') + ' ' + String(d.notes || '')));
      var hit = bills.find(b => !billContainers(b).length &&
        refTokens(String(b.bill_number || '') + ' ' + String(b.notes || '')).some(token => tokens.has(token)));
      if (hit) out.warn = '⚠ POSSIBLE DUPLICATE — shared reference with ' + (hit.vendor_name || '') + ' ' +
        (hit.bill_number || '') + (await paidNote(db, hit)) + '. Check before paying.';
    }
  } catch (e) { /* fail-soft: fewer flags, never a blocked import */ }
  return out;
}
