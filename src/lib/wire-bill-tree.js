// v55.83-VK — the bill picker of a wire to a company (NextTrade / RTM) as a tree (Max, 19 Nov 2026: "the nextrade bills should
// be filterable and aggregated together where you can pay all in the tree or pay specific in the tree to wire";
// "when i am selecting bills for a wire i should be able to have them filter by nextrade if i am wiring to nextrade").
// Pure: which bills to list, how they group, and what ticking a whole group does. No money moves here — ticking only fills
// the wire draft exactly like ticking each bill by hand; the server checks every amount again on save.
// Safe on server and browser. SWC-safe (var + concatenation).
import { wireReady } from './wire-audit';
function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

export function canTick(bill) { return wireReady(bill); }

// A refreshed/reopened bill must not retain an old selection. Missing bills stay
// in the existing stale-selection UI so the person can explicitly remove them.
export function validatedPicks(picks, bills) {
  var pk = Object.assign({}, picks || {});
  (bills || []).forEach(function (b) { if (!wireReady(b)) { delete pk[b.id]; } });
  return pk;
}

// onlyTheirs = true → only bills already marked "paid through" that company, plus any other bill already ticked on this wire
export function wireBillsToShow(bills, picks, onlyTheirs) {
  var all = bills || [];
  if (!onlyTheirs) { return all; }
  return all.filter(function (b) { return !b.needs_mark || (picks && picks[b.id] != null); });
}

// Max, 7 Dec 2026 (New wire, NexPac chip picked, every vendor's bills still listed): "select the nexpac corp above and it should only
// show me the nexpac corp bills and not all bills.. also start with validated first then unvalidated".
// vendors = the chips picked under "For which vendor(s)?" (empty = every vendor). A bill already ticked on this wire always stays in
// view, so nothing on the wire is hidden. Validated bills come first, then the unvalidated ones; each part keeps its order.
export function billsForChosenVendors(bills, vendors, picks) {
  var want = (vendors || []).map(function (v) { return String(v); });
  var kept = (bills || []).filter(function (b) {
    return !want.length || want.indexOf(String(b.vendor_name || '')) >= 0 || !!(picks && picks[b.id] != null);
  });
  return kept.filter(function (b) { return wireReady(b); }).concat(kept.filter(function (b) { return !wireReady(b); }));
}

// v55.83-AEG — Max, 7 Dec 2026: "validate now should let me do it in a pop up window ... all previously added and validated bills on this
// wire should automatically save and the validated new one should automatically update as validated after it is validated in pop up".
// The wire editor after a bill was validated in the pop-up: that bill shows validated (with the type / direction picked), every tick
// already on the wire is kept, and the new bill is ticked for what is still owed — unless a direct wire already pays another vendor.
// Returns { ed, ticked, why }. Never removes a tick. The server checks every amount again on save.
export function afterValidated(ed, bill, dir, btype) {
  if (!ed || !ed.bills || !bill) { return { ed: ed, ticked: false, why: null }; }
  var bills = ed.bills.map(function (x) {
    return String(x.id) === String(bill.id) ? Object.assign({}, x, { validation_status: 'validated', shipment_direction: dir || x.shipment_direction, bill_type: btype || x.bill_type }) : x;
  });
  var picks = Object.assign({}, ed.picks || {});
  var why = null;
  if (picks[bill.id] == null) {
    var other = null;
    if (ed.kind === 'vendor') {
      Object.keys(picks).forEach(function (id) { var y = bills.filter(function (z) { return String(z.id) === String(id); })[0]; if (y && y.vendor_name !== bill.vendor_name && !other) { other = y.vendor_name; } });
    }
    if (other) { why = 'this wire already pays ' + other + ' (one vendor per direct wire)'; }
    else if (!(Number(bill.open) > 0.005)) { why = 'nothing is left to pay on it'; }
    else { picks[bill.id] = String(bill.open); }
  }
  var ticked = picks[bill.id] != null && (ed.picks || {})[bill.id] == null;
  return { ed: Object.assign({}, ed, { bills: bills, picks: picks }), ticked: ticked, why: why };
}

// [{ vendor, bills: [...], count, open, ticked, tickable, pay }] sorted by vendor name; bills keep their order
export function groupByVendor(bills, picks) {
  var by = {}; var order = [];
  (bills || []).forEach(function (b) {
    var v = String(b.vendor_name || '(no vendor)');
    if (!by[v]) { by[v] = { vendor: v, bills: [], count: 0, open: 0, ticked: 0, tickable: 0, pay: 0 }; order.push(v); }
    var g = by[v]; g.bills.push(b); g.count++; g.open = r2(g.open + (Number(b.open) || 0));
    if (canTick(b, picks)) { g.tickable++; }
    if (canTick(b) && picks && picks[b.id] != null) { g.ticked++; g.pay = r2(g.pay + (Number(String(picks[b.id]).replace(/,/g, '')) || 0)); }
  });
  order.sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0; });
  return order.map(function (v) { return by[v]; });
}

export function groupTotals(bills, picks) {
  var t = { count: 0, open: 0, ticked: 0, tickable: 0, pay: 0 };
  (bills || []).forEach(function (b) {
    t.count++; t.open = r2(t.open + (Number(b.open) || 0));
    if (canTick(b, picks)) { t.tickable++; }
    if (canTick(b) && picks && picks[b.id] != null) { t.ticked++; t.pay = r2(t.pay + (Number(String(picks[b.id]).replace(/,/g, '')) || 0)); }
  });
  return t;
}

// Tick (on = true) or untick every bill of a group. Ticking fills each with what is still owed on it, never touches a bill
// already ticked (an amount typed by hand stays), and skips bills that are not validated yet.
export function tickGroup(picks, bills, on) {
  var pk = validatedPicks(picks, bills);
  (bills || []).forEach(function (b) {
    if (on) { if (pk[b.id] == null && wireReady(b) && Number(b.open) > 0.005) { pk[b.id] = String(b.open); } }
    else if (pk[b.id] != null) { delete pk[b.id]; }
  });
  return pk;
}

// v55.83-XX — "Pay ▸ From a KTC transfer to NextTrade" opens a new NextTrade wire with ONE bill ticked for what is still owed on it.
// Only a bill the server listed as tickable is ticked; otherwise the reason is given and nothing is ticked. The transfer is never picked.
export function presetPick(picks, bills, billId) {
  var pk = validatedPicks(picks, bills);
  var b = (bills || []).filter(function (x) { return x && String(x.id) === String(billId); })[0];
  if (!billId) { return { picks: pk, ticked: false, why: null }; }
  if (!b) { return { picks: pk, ticked: false, why: 'That bill is not in the list of open bills for this wire (it may already be paid or fully on another wire). Refresh the Nextrade bills.' }; }
  if (!canTick(b, pk)) { return { picks: pk, ticked: false, why: 'That bill cannot be ticked yet (it needs validating first).' }; }
  if (!(Number(b.open) > 0.005)) { return { picks: pk, ticked: false, why: 'Nothing is left to pay on that bill.' }; }
  if (pk[b.id] == null) { pk[b.id] = String(b.open); }
  return { picks: pk, ticked: true, why: null, bill: b };
}

// Nextrade bills in their own section (Max, 3 Dec 2026: "we can make payments all at once, or we can make them as groups") — "Pay ▸" on a
// category or vendor group opens ONE new NextTrade wire with every bill of the group ticked, each for what is still owed on it. Each bill
// goes through presetPick (same rules); the ones that could not be ticked are listed with the reason. The transfer is never picked.
export function presetPickMany(picks, bills, billIds) {
  var pk = Object.assign({}, picks || {}); var ticked = []; var skipped = []; var seen = Object.create(null);
  (billIds || []).forEach(function (id) {
    if (!id || seen[String(id)]) { return; }
    seen[String(id)] = true;
    var r = presetPick(pk, bills, id);
    pk = r.picks;
    if (r.ticked) { ticked.push(r.bill); } else { skipped.push({ id: id, why: r.why }); }
  });
  // Codex 3 Dec finding 4: the total is what is ACTUALLY selected — a bill already ticked for part of its balance keeps that amount
  // read the amount the same way groupTotals does: a typed "1,000.00" is 1000.00, not NaN (Codex 3 Dec 18:20)
  var c = 0; ticked.forEach(function (b) { c += Math.round((Number(String(pk[b.id]).replace(/,/g, '')) || 0) * 100); });
  return { picks: pk, ticked: ticked, skipped: skipped, total: c / 100 };
}

// Codex 3 Dec finding 1: an open_bills answer may fill the wire editor only if it is for the payee still open AND it is the newest request
// (seq === latest). An older answer for the same payee — e.g. from before a group "Pay ▸" opened a new wire — is dropped.
export function isCurrentBillsReply(ed, kind, payee, seq, latest) {
  if (!ed || ed.kind !== kind || String(ed.payee || '') !== String(payee || '')) { return false; }
  return seq === latest;
}

// Max, 10 Dec 2026 (screenshot: a wire straight to NexPac, a Concentric bill ticked, every NexPac bill greyed out): "when sending wire
// for nexpac to vendor directly .. i am not able to select multiple validated bills..only one". A wire straight to a vendor pays ONE vendor,
// and the first tick decided which. Choosing a vendor now makes the wire that vendor's: ticks on any other vendor's bills are taken off and
// named (never silently). A tick on a bill no longer in the list is left alone.
export function switchWireVendor(bills, picks, vendor) {
  var byId = {}; (bills || []).forEach(function (b) { byId[String(b.id)] = b; });
  var kept = {}; var dropped = [];
  Object.keys(picks || {}).forEach(function (k) { var b = byId[String(k)]; if (b && String(b.vendor_name || '') !== String(vendor || '')) { dropped.push(b); } else { kept[k] = picks[k]; } });
  return { picks: kept, dropped: dropped };
}
