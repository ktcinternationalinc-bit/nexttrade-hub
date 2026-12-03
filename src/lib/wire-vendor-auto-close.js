// v55.83-ABK — Max, 3 Dec: "for the wire paying vendor directly -- no need to enter the copy of the wire. you could verify it
//  directly from the ktc feeds...you will match the wire amount and the vendor and automatically close and mark as sent. If you are
//  unable to find it you will keep it open and give the option for user to manually enter the proof.. Otherwise it is fully automated."
//
// A wire straight to a VENDOR from our own bank, once both people have signed, waits for the bank. On every bank sync / statement
// import (and when Wires is opened) the Hub looks in KTC's own bank feed for the money going out:
//   same amount (to the cent, or up to $100 over — the extra-charge rule of Nov 12) AND the bank line names the vendor.
// Found → the wire is marked SENT (dated the bank line's date), the bank line is attached, its bills are recorded PAID and the wire
// is complete — nobody types a date, a reference or attaches a confirmation. The bank line itself is the proof.
// It never guesses. A person confirms with one click (or enters the proof by hand, as before) when:
//   • no line names the vendor (the amount fits but the bank's words do not show who was paid),
//   • more than one line fits, or another open wire could claim the same line,
//   • a person already verified that line's category (automation never touches a verified row),
//   • the line is dated before the second signature (money that left before the approval is for a person to look at).
// Wires to RTM Capital / NextTrade and requests drawn from a transfer are NOT touched here.
// No database change: the row keeps "sent by" = the person acting, or — when the Hub does it by itself — the second signer, whose
// signature released the wire (the database requires a person there); the history and the screen say the Hub found it in the bank.
import { audit } from './audit-server';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { packageLabel } from './wire-audit';
import { inChunks } from './wire-package-server';
import { loadPackage } from './wire-package-load';
import { attachWire, AUTO_FEE_MAX, MATCH_DAYS_AFTER, MATCH_DAYS_BEFORE } from './wire-auto-match';
import { bankLineNamesAny } from './wire-vendor-match';
import { etDateStr, todayET } from './et-time';

export var BANK_FEED_REF = 'bank feed';   // how a wire's reference starts when the bank feed itself was the proof
export var LOOK_BACK_DAYS = 7;            // lines up to a week before the approval are LISTED (never taken automatically)

function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }
function dayAdd(iso, n) { return new Date(new Date(String(iso).substring(0, 10) + 'T00:00:00Z').getTime() + n * 86400000).toISOString().substring(0, 10); }

// is this the kind of wire the bank feed can close by itself? (a new wire from our bank straight to a vendor)
export function isVendorBankWire(pkg) { return !!pkg && pkg.payee_kind === 'vendor' && !pkg.funding_txn_id; }
export function sentFromBankFeed(pkg) { return !!pkg && String(pkg.bank_reference || '').indexOf(BANK_FEED_REF) === 0; }

// the day (Eastern time, the Hub's business day) the second signature went on
export function approvalDay(pkg) {
  var at = pkg && (pkg.signoff2_at || pkg.signoff1_at || pkg.updated_at);
  var d = at ? new Date(at) : null;
  return d && !isNaN(d.getTime()) ? etDateStr(d) : todayET();
}

// every name the bank might show for this wire: the wire's payee and the vendor on each of its bills
export function vendorNamesOf(P) {
  var names = []; var add = function (n) { var s = String(n || '').trim(); if (s && names.indexOf(s) < 0) { names.push(s); } };
  add(P && P.pkg && P.pkg.payee_name);
  ((P && P.ctx && P.ctx.lines) || []).forEach(function (l) { add(l && l.bill && l.bill.vendor_name); });
  return names;
}

// bank lines that could be this approved vendor wire: money out, US books, settled, from a week before the approval until today,
// the wire's amount (or up to the extra-charge limit over), not used by anything else
export async function vendorWireCandidates(db, P, opts) {
  var o = opts || {}; var pkg = P.pkg;
  var want = r2(P.live && P.live.total);
  if (!(want > 0)) { return { want: want, list: [], from: null }; }
  var appr = approvalDay(pkg);
  var base = pkg.planned_send_date && String(pkg.planned_send_date).substring(0, 10) < appr ? String(pkg.planned_send_date).substring(0, 10) : appr;
  var from = dayAdd(base, -LOOK_BACK_DAYS);
  var over = o.wide ? Math.max(AUTO_FEE_MAX, want * 0.02) : AUTO_FEE_MAX;
  var tq = await db.from('bank_transactions').select('id, date, posted_date, amount_abs, direction, pending, name, merchant_name, wave_business_id, review_status, third_party_payer, category_verified')
    .eq('direction', 'out').eq('wave_business_id', US_WAVE_BUSINESS_ID).gte('date', from).gte('amount_abs', r2(want - 0.005)).lte('amount_abs', r2(want + over + 0.005)).order('date', { ascending: true }).limit(500);
  if (tq.error) { return { error: tq.error.message }; }
  var near = (tq.data || []).filter(function (t) { return t.direction === 'out' && t.pending !== true && t.review_status !== 'duplicate' && r2(t.amount_abs) >= want - 0.005 && r2(t.amount_abs) <= want + over + 0.005; });
  var ids = near.map(function (t) { return t.id; });
  var used = {};
  if (ids.length) {
    (await inChunks(db, 'vendor_bill_payments', 'bank_transaction_id, voided', 'bank_transaction_id', ids)).forEach(function (p) { if (p.voided !== true) { used[p.bank_transaction_id] = true; } });
    (await inChunks(db, 'wire_packages', 'id, bank_transaction_id', 'bank_transaction_id', ids)).forEach(function (k) { if (k.id !== pkg.id) { used[k.bank_transaction_id] = true; } });
  }
  var names = vendorNamesOf(P);
  var firstAuto = dayAdd(appr, -MATCH_DAYS_BEFORE); // one day of slack, as for sent wires (banks post overnight)
  return { want: want, from: from, approved_on: appr, names: names, list: near.filter(function (t) { return !used[t.id]; }).map(function (t) {
    var amt = r2(t.amount_abs); var text = String(t.name || '') + ' ' + String(t.merchant_name || '');
    return { id: t.id, date: t.posted_date || t.date, amount: amt, fee: r2(amt - want), name: t.merchant_name || t.name || '', exact: Math.abs(amt - want) <= 0.005, row: t,
      verified: t.category_verified === true, names_vendor: bankLineNamesAny(names, text), before_approval: String(t.date || t.posted_date || '').substring(0, 10) < firstAuto,
      looks_like_wire: /\bWIRE\b|\bWT\b|FEDWIRE|SWIFT/i.test(text) };
  }).sort(function (a, b) { return (b.names_vendor - a.names_vendor) || (b.exact - a.exact) || (a.fee - b.fee) || String(a.date).localeCompare(String(b.date)); }) };
}

// could a wire already marked SENT also be waiting for this bank line? (same window the sent-wire matcher uses)
function sentWireCouldClaim(sentList, c) {
  var d = String(c.row.date || c.row.posted_date || '').substring(0, 10);
  for (var i = 0; i < sentList.length; i++) {
    var s = sentList[i]; var w = r2(s.approved_total);
    if (!s.sent_date || !(w > 0)) { continue; }
    if (c.amount >= w - 0.005 && c.amount <= w + AUTO_FEE_MAX + 0.005 && d >= dayAdd(s.sent_date, -MATCH_DAYS_BEFORE) && d <= dayAdd(s.sent_date, MATCH_DAYS_AFTER)) { return true; }
  }
  return false;
}

// why the Hub will NOT take this line by itself (null = it may)
export function whyNotAuto(c, o) {
  var x = o || {};
  if (!c.names_vendor) { return 'the bank line does not show the vendor’s name'; }
  if (x.contested) { return 'another approved wire to this vendor for the same amount could be this bank line'; }
  if (x.sentClaim) { return 'a wire already marked sent could also be this bank line'; }
  if (c.verified) { return 'a person already verified that bank line’s category'; }
  if (c.before_approval) { return 'the bank line is dated before the second signature'; }
  return null;
}

// mark an approved vendor wire SENT from its bank line and record its bills paid on it — the bank line is the proof.
// actorId = the person who pressed "This is it"; null = the Hub did it by itself (then "sent by" is the second signer, see the top).
export async function sendVendorWireFromBank(db, P, bankRow, actorId, opts) {
  var o = opts || {}; var pkg = P.pkg; var t0 = bankRow;
  if (!isVendorBankWire(pkg)) { return { ok: false, status: 409, error: 'Only a wire straight to a vendor from our own bank is closed from the bank feed.' }; }
  if (pkg.status !== 'draft' || P.status !== 'ready_to_send') { return { ok: false, status: 409, error: pkg.status === 'draft' ? 'Not approved yet: it needs a passing audit on the current bills and BOTH signatures.' : 'This wire is already ' + pkg.status + '.' }; }
  if (!pkg.signoff2_by) { return { ok: false, status: 409, error: 'This wire has no second signature.' }; }
  if (!t0 || t0.direction !== 'out') { return { ok: false, status: 409, error: 'A wire is MONEY OUT — that bank line is money in.' }; }
  if (t0.pending === true) { return { ok: false, status: 409, error: 'That bank line is still pending — it counts once it settles.' }; }
  if (t0.wave_business_id !== US_WAVE_BUSINESS_ID) { return { ok: false, status: 409, error: 'That bank line is not on the US books.' }; }
  if (t0.review_status === 'duplicate') { return { ok: false, status: 409, error: 'That bank line is marked a duplicate copy.' }; }
  var total = r2(P.live && P.live.total);
  if (!(total > 0)) { return { ok: false, status: 409, error: 'This wire has no amount.' }; }
  var diff = r2(r2(t0.amount_abs) - total);
  if (Math.abs(diff) > 0.005 && !(diff > 0 && diff <= AUTO_FEE_MAX + 0.005) && !o.allowDifferent) {
    return { ok: false, status: 409, error: 'The bank line is $' + r2(t0.amount_abs).toFixed(2) + ' but the wire is $' + total.toFixed(2) + ' (' + (diff > 0 ? '+' : '') + diff.toFixed(2) + '). More than a $' + AUTO_FEE_MAX + ' extra charge — only the super admin can accept it, with the reason.' };
  }
  var usedS = await db.from('vendor_bill_payments').select('id, voided').eq('bank_transaction_id', t0.id);
  if (((usedS && usedS.data) || []).some(function (p) { return p.voided !== true; })) { return { ok: false, status: 409, error: 'That bank line already pays other bills — pick the right line.' }; }
  var otherS = await db.from('wire_packages').select('id').eq('bank_transaction_id', t0.id);
  if (((otherS && otherS.data) || []).some(function (k) { return k.id !== pkg.id; })) { return { ok: false, status: 409, error: 'That bank line already belongs to another wire.' }; }
  var sentDate = String(t0.date || t0.posted_date || '').substring(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sentDate)) { return { ok: false, status: 409, error: 'That bank line has no date.' }; }
  if (sentDate > todayET()) { return { ok: false, status: 409, error: 'That bank line is dated in the future — it counts once that day has come.' }; }
  var ref = BANK_FEED_REF + ' ' + sentDate;
  var now = new Date().toISOString();
  var upS = await db.from('wire_packages').update({ status: 'sent', approved_total: total, sent_by: actorId || pkg.signoff2_by, sent_at: now, sent_date: sentDate, bank_reference: ref, updated_at: now })
    .eq('id', pkg.id).eq('status', 'draft').eq('updated_at', pkg.updated_at).select('*');
  if (upS.error) { return { ok: false, status: 400, error: upS.error.message }; }
  if (!upS.data || !upS.data.length) { return { ok: false, status: 409, error: 'Someone changed this wire at the same moment — nothing was written. Look again in a moment.' }; }
  await audit(db, actorId || null, 'wire_package_sent', 'wire_package', pkg.id, { total: total, sent_date: sentDate, bank_reference: ref, proof: null, from_bank_feed: true,
    bank_transaction_id: t0.id, bank_amount: r2(t0.amount_abs), bank_line: String(t0.merchant_name || t0.name || '').substring(0, 160), vendor_named: o.vendorNamed === true,
    matched: o.auto ? 'automatically by the Hub' : 'confirmed by a person', released_by: actorId ? null : pkg.signoff2_by, wire_date: pkg.planned_send_date || null, note: o.why || null });
  var a = await attachWire(db, upS.data[0], t0, actorId || null, { auto: !!o.auto, allowDifferent: !!o.allowDifferent, note: o.note || null, work: o.work });
  if (!a.ok) {
    // the wire IS sent (the bank shows the money out) — it now waits like any sent wire; its bank line can be picked on the screen
    return { ok: false, sent: true, status: a.status || 409, error: 'The bank shows this wire, so it is marked SENT — but its bills could not be recorded paid yet: ' + a.error };
  }
  return { ok: true, sent_date: sentDate, bills_paid: a.bills_paid, bank_fee: a.bank_fee };
}

// every approved vendor wire → marked sent + paid from its bank line, by itself, ONLY when exactly one line names the vendor and
// fits the amount, and none of the "a person confirms" cases at the top applies. Fail-soft: never throws.
export async function autoCloseVendorWires(db, opts) {
  var o = opts || {}; var started = Date.now(); var budget = o.budgetMs || 20000;
  var out = { closed: [], needs_person: [], waiting: 0 };
  try {
    var r = await db.from('wire_packages').select('*').eq('status', 'draft').eq('payee_kind', 'vendor');
    if (r.error) { out.error = r.error.message; return out; }
    var ready = (r.data || []).filter(function (p) { return p.signoff1_by && p.signoff2_by && isVendorBankWire(p); });
    if (!ready.length) { return out; }
    var sr = await db.from('wire_packages').select('id, approved_total, sent_date').eq('status', 'sent');
    var sentList = (sr && sr.data) || [];
    var loaded = []; var claims = {};
    for (var i = 0; i < ready.length; i++) {
      if (Date.now() - started > budget) { break; }
      var P = await loadPackage(db, ready[i].id);
      if (!P || P.error || P.missing || P.status !== 'ready_to_send') { continue; }
      var c = await vendorWireCandidates(db, P);
      if (c.error) { continue; }
      loaded.push({ P: P, list: c.list });
      c.list.forEach(function (x) { if (x.names_vendor) { claims[x.id] = (claims[x.id] || 0) + 1; } });
    }
    for (var j = 0; j < loaded.length; j++) {
      var L = loaded[j]; var pkg = L.P.pkg;
      if (o.packageId && pkg.id !== o.packageId) { continue; }
      if (Date.now() - started > budget) { break; }
      var named = L.list.filter(function (x) { return x.names_vendor; });
      var exact = named.filter(function (x) { return x.exact; });
      var pick = exact.length === 1 ? exact[0] : (exact.length === 0 && named.length === 1 ? named[0] : null);
      var why = null;
      if (!pick) { why = named.length > 1 ? named.length + ' bank lines to this vendor fit' : (L.list.length ? whyNotAuto(L.list[0], {}) : null); }
      else { why = whyNotAuto(pick, { contested: claims[pick.id] > 1, sentClaim: sentWireCouldClaim(sentList, pick) }); }
      if (why || !pick) {
        if (why) { out.needs_person.push({ id: pkg.id, label: packageLabel(pkg), candidates: L.list.length, why: why }); } else { out.waiting++; }
        continue;
      }
      var s = await sendVendorWireFromBank(db, L.P, pick.row, o.actorId || null, { auto: true, vendorNamed: true, work: o.packageId === pkg.id ? o.work : undefined });
      if (s.ok) { out.closed.push({ id: pkg.id, label: packageLabel(pkg), bank_transaction_id: pick.id, sent_date: s.sent_date, bills_paid: s.bills_paid, bank_fee: s.bank_fee }); }
      else { out.needs_person.push({ id: pkg.id, label: packageLabel(pkg), candidates: L.list.length, why: s.error, sent: s.sent === true }); }
    }
  } catch (e) { out.error = (e && e.message) || 'auto-close failed'; }
  return out;
}
