// v55.83-ABK — Max, 3 Dec: "for the wire paying vendor directly -- no need to enter the copy of the wire. you could verify it
//  directly from the ktc feeds...you will match the wire amount and the vendor and automatically close and mark as sent. If you are
//  unable to find it you will keep it open and give the option for user to manually enter the proof.. Otherwise it is fully automated."
//
// A wire straight to a VENDOR from our own bank, once both people have signed, waits for the bank. On every bank sync / statement
// import (and when Wires is opened) the Hub looks in KTC's own bank feed for the money going out:
//   same amount (to the cent, or up to $100 over — the extra-charge rule of Nov 12) AND the bank line names the vendor.
// Found → the wire is marked SENT (dated the bank line's date), the bank line is attached, its bills are recorded PAID and the wire
// is complete — nobody types a date, a reference or attaches a confirmation. The bank line itself is the proof.
// WHICH line (v55.83-ABL — Max, 3 Dec: "always look to find the closest match from date of wire but can go as far back as 4 months
// to find that first match"): of the lines that name the vendor and fit the amount, the one dated NEAREST the wire's date — the
// wire date typed on the wire; none typed = the day of the second signature — from four months before that date until today.
// Money that left before the second signature counts (wires are often written up after the bank sent them).
// Several approved wires to one vendor for one amount each get their OWN line: a wire with a typed wire date first (nearest
// pair first), then the others — and among those the wire with the older bills takes the older bank line.
// A person confirms with one click (or enters the proof by hand, as before) only when:
//   • no line names the vendor (the amount fits but the bank's words do not show who was paid),
//   • a wire already marked sent could also be that bank line,
//   • a person already verified that line's category (automation never touches a verified row).
// Wires to RTM Capital / NextTrade and requests drawn from a transfer are NOT touched here.
// No database change: the row keeps "sent by" = the person acting, or — when the Hub does it by itself — the second signer, whose
// signature released the wire (the database requires a person there); the history and the screen say the Hub found it in the bank.
import { audit } from './audit-server';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { packageLabel } from './wire-audit';
import { inChunks, checkWireBillValidation } from './wire-package-server';
import { loadPackage } from './wire-package-load';
import { attachWire, AUTO_FEE_MAX, MATCH_DAYS_AFTER, MATCH_DAYS_BEFORE } from './wire-auto-match';
import { bankLineNamesAny } from './wire-vendor-match';
import { etDateStr, todayET } from './et-time';
import { WORK_TABLES } from './bank-link-cleanup';

export var BANK_FEED_REF = 'bank feed';   // how a wire's reference starts when the bank feed itself was the proof
// v55.83-ABL (Max, 3 Dec: "the transaction is there yet you say you cant find it...make this work") — a wire signed days after the
// money left was hidden by a one-week look-back and the screen said "not seen in the bank yet". The Hub now looks four months back.
export var LOOK_BACK_MONTHS = 4;

function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }
function dayAdd(iso, n) { return new Date(new Date(String(iso).substring(0, 10) + 'T00:00:00Z').getTime() + n * 86400000).toISOString().substring(0, 10); }
function daysApart(a, b) { return Math.abs(Math.round((new Date(String(a).substring(0, 10) + 'T00:00:00Z').getTime() - new Date(String(b).substring(0, 10) + 'T00:00:00Z').getTime()) / 86400000)); }
// the same day N calendar months earlier (31 Jul − 1 month = 30 Jun)
export function monthsBack(iso, n) {
  var s = String(iso).substring(0, 10); var y = Number(s.substring(0, 4)); var m = Number(s.substring(5, 7)) - 1 - n; var d = Number(s.substring(8, 10));
  while (m < 0) { m += 12; y -= 1; }
  var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().substring(0, 10);
}

// is this the kind of wire the bank feed can close by itself? (a new wire from our bank straight to a vendor)
export function isVendorBankWire(pkg) { return !!pkg && pkg.payee_kind === 'vendor' && !pkg.funding_txn_id; }
export function sentFromBankFeed(pkg) { return !!pkg && String(pkg.bank_reference || '').indexOf(BANK_FEED_REF) === 0; }

// the day (Eastern time, the Hub's business day) the second signature went on
export function approvalDay(pkg) {
  var at = pkg && (pkg.signoff2_at || pkg.signoff1_at || pkg.updated_at);
  var d = at ? new Date(at) : null;
  return d && !isNaN(d.getTime()) ? etDateStr(d) : todayET();
}

// the wire's own date: the wire date typed on it; none typed = the day of the second signature
export function hasWireDate(pkg) { return !!pkg && /^\d{4}-\d{2}-\d{2}/.test(String(pkg.planned_send_date || '')); }
export function wireDay(pkg) { return hasWireDate(pkg) ? String(pkg.planned_send_date).substring(0, 10) : approvalDay(pkg); }

// every name the bank might show for this wire: the wire's payee and the vendor on each of its bills
export function vendorNamesOf(P) {
  var names = []; var add = function (n) { var s = String(n || '').trim(); if (s && names.indexOf(s) < 0) { names.push(s); } };
  add(P && P.pkg && P.pkg.payee_name);
  ((P && P.ctx && P.ctx.lines) || []).forEach(function (l) { add(l && l.bill && l.bill.vendor_name); });
  return names;
}

// bank lines that could be this approved vendor wire: money out, US books, settled, from four months before the wire's date until
// today, the wire's amount (or up to the extra-charge limit over), not used by anything else. Nearest the wire's date first.
export async function vendorWireCandidates(db, P, opts) {
  var o = opts || {}; var pkg = P.pkg;
  var want = r2(P.live && P.live.total);
  if (!(want > 0)) { return { want: want, list: [], from: null }; }
  var appr = approvalDay(pkg);
  var anchor = wireDay(pkg);
  var from = monthsBack(anchor < appr ? anchor : appr, LOOK_BACK_MONTHS);
  var billsLatest = '';
  ((P.ctx && P.ctx.lines) || []).forEach(function (l) { var bd = String((l && l.bill && l.bill.bill_date) || '').substring(0, 10); if (bd > billsLatest) { billsLatest = bd; } });
  var over = o.wide ? Math.max(AUTO_FEE_MAX, want * 0.02) : AUTO_FEE_MAX;
  var tq = await db.from('bank_transactions').select('id, date, posted_date, amount_abs, direction, pending, name, merchant_name, wave_business_id, review_status, third_party_payer, category_verified, transfer_group_id, matched_invoice_id')
    .eq('direction', 'out').eq('wave_business_id', US_WAVE_BUSINESS_ID).gte('date', from).gte('amount_abs', r2(want - 0.005)).lte('amount_abs', r2(want + over + 0.005)).order('date', { ascending: true }).limit(500);
  if (tq.error) { return { error: tq.error.message }; }
  var near = (tq.data || []).filter(function (t) { return t.direction === 'out' && t.pending !== true && t.review_status !== 'duplicate' && r2(t.amount_abs) >= want - 0.005 && r2(t.amount_abs) <= want + over + 0.005; });
  var ids = near.map(function (t) { return t.id; });
  var used = {};
  if (ids.length) {
    (await inChunks(db, 'vendor_bill_payments', 'bank_transaction_id, voided', 'bank_transaction_id', ids)).forEach(function (p) { if (p.voided !== true) { used[p.bank_transaction_id] = true; } });
    (await inChunks(db, 'wire_packages', 'id, bank_transaction_id', 'bank_transaction_id', ids)).forEach(function (k) { if (k.id !== pkg.id) { used[k.bank_transaction_id] = true; } });
    // v55.83-ACT (review 4 Dec) — a line already used by ANYTHING else (an invoice payment, a split, a transfer, a party entry, a vendor
    // credit, cash …) is not this wire. Before, only bill payments and wires were looked at, so last month's payment of a monthly
    // bill that a person had matched some other way could close this month's wire.
    for (var wt = 0; wt < WORK_TABLES.length; wt++) {
      var W = WORK_TABLES[wt];
      if (W.t === 'vendor_bill_payments' || (W.t === 'wire_packages' && W.c === 'bank_transaction_id')) { continue; }
      (await inChunks(db, W.t, W.c + (W.voided ? ', voided' : '') + (W.t === 'wire_packages' ? ', id' : ''), W.c, ids)).forEach(function (k) {
        if (W.voided && k.voided === true) { return; }
        if (W.t === 'wire_packages' && k.id === pkg.id) { return; }
        if (k[W.c]) { used[k[W.c]] = true; }
      });
    }
    near.forEach(function (t) { if (t.transfer_group_id || t.matched_invoice_id) { used[t.id] = true; } });
  }
  var names = vendorNamesOf(P);
  var firstAuto = dayAdd(appr, -MATCH_DAYS_BEFORE); // one day of slack, as for sent wires (banks post overnight)
  return { want: want, from: from, approved_on: appr, wire_day: anchor, has_wire_date: hasWireDate(pkg), bills_latest: billsLatest, names: names, list: near.filter(function (t) { return !used[t.id]; }).map(function (t) {
    var amt = r2(t.amount_abs); var text = String(t.name || '') + ' ' + String(t.merchant_name || '');
    return { id: t.id, date: t.posted_date || t.date, amount: amt, fee: r2(amt - want), name: t.merchant_name || t.name || '', exact: Math.abs(amt - want) <= 0.005, row: t,
      verified: t.category_verified === true, names_vendor: bankLineNamesAny(names, text), before_approval: String(t.date || t.posted_date || '').substring(0, 10) < firstAuto,
      // v55.83-ACT — money cannot have paid a bill that did not exist yet: a line dated before the newest bill on this wire is never
      // taken by itself (every wire closed from the bank so far left AFTER its newest bill). A person can still press “This is it”.
      before_bills: !!billsLatest && String(t.date || t.posted_date || '').substring(0, 10) < billsLatest,
      days_off: daysApart(String(t.date || t.posted_date || anchor), anchor),
      looks_like_wire: /\bWIRE\b|\bWT\b|FEDWIRE|SWIFT/i.test(text) };
  }).sort(function (a, b) { return (b.names_vendor - a.names_vendor) || (b.exact - a.exact) || (a.days_off - b.days_off) || (a.fee - b.fee) || String(a.date).localeCompare(String(b.date)); }) };
}

// could a wire already marked SENT also be waiting for this bank line? (same window the sent-wire matcher uses)
export function sentWireCouldClaim(sentList, c) {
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
  if (c.before_bills) { return 'the bank line is dated before the newest bill on this wire'; }
  if (x.sentClaim) { return 'a wire already marked sent could also be this bank line'; }
  if (c.verified) { return 'a person already verified that bank line’s category'; }
  return null;
}

// mark an approved vendor wire SENT from its bank line and record its bills paid on it — the bank line is the proof.
// actorId = the person who pressed "This is it"; null = the Hub did it by itself (then "sent by" is the second signer, see the top).
export async function sendVendorWireFromBank(db, P, bankRow, actorId, opts) {
  // Auto-close gathers candidates before sending. Reload so a reopened bill or
  // changed signature during that search cannot authorize a new payment.
  P = await loadPackage(db, P.pkg.id);
  if (!P || P.error || P.missing) { return { ok: false, status: 409, error: (P && P.error) || 'Could not reload this wire before sending.' }; }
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
  var validation = await checkWireBillValidation(db, P.rawLines);
  if (!validation.ok) { return validation; }
  var upS = await db.from('wire_packages').update({ status: 'sent', approved_total: total, sent_by: actorId || pkg.signoff2_by, sent_at: now, sent_date: sentDate, bank_reference: ref, updated_at: now })
    .eq('id', pkg.id).eq('status', 'draft').eq('updated_at', pkg.updated_at).select('*');
  if (upS.error) { return { ok: false, status: 400, error: upS.error.message }; }
  if (!upS.data || !upS.data.length) { return { ok: false, status: 409, error: 'Someone changed this wire at the same moment — nothing was written. Look again in a moment.' }; }
  await audit(db, actorId || null, 'wire_package_sent', 'wire_package', pkg.id, { total: total, sent_date: sentDate, bank_reference: ref, proof: null, from_bank_feed: true,
    bank_transaction_id: t0.id, bank_amount: r2(t0.amount_abs), bank_line: String(t0.merchant_name || t0.name || '').substring(0, 160), vendor_named: o.vendorNamed === true,
    matched: o.auto ? 'automatically by the Hub' : 'confirmed by a person', released_by: actorId ? null : pkg.signoff2_by, wire_date: pkg.planned_send_date || null, note: o.why || null });
  var a = await attachWire(db, upS.data[0], t0, actorId || null, { auto: !!o.auto, allowDifferent: !!o.allowDifferent, note: o.note || null, work: o.work });
  if (!a.ok && o.auto) {
    // v55.83-ACT (review 4 Dec) — two runs at the same moment (a bank sync and someone opening Wires) can pick different lines; the
    // loser used to stay SENT with the wrong date and no line. The Hub's own guess of a moment ago is taken back: the wire is
    // approved and waiting again (only if nothing else touched it), and the history says so.
    var back = await db.from('wire_packages').update({ status: 'draft', sent_by: null, sent_at: null, sent_date: null, bank_reference: null, updated_at: new Date().toISOString() })
      .eq('id', pkg.id).eq('status', 'sent').eq('updated_at', upS.data[0].updated_at).is('bank_transaction_id', null).select('id');
    if (!back.error && back.data && back.data.length) {
      await audit(db, null, 'wire_package_send_undone', 'wire_package', pkg.id, { bank_transaction_id: t0.id, sent_date: sentDate, why: String(a.error || '').substring(0, 300), from_bank_feed: true });
      return { ok: false, status: a.status || 409, undone: true, error: 'The bank line could not be attached (' + a.error + ') — the wire is approved and waiting again.' };
    }
  }
  if (!a.ok) {
    // the wire IS sent (the bank shows the money out) — it now waits like any sent wire; its bank line can be picked on the screen
    return { ok: false, sent: true, status: a.status || 409, error: 'The bank shows this wire, so it is marked SENT — but its bills could not be recorded paid yet: ' + a.error };
  }
  return { ok: true, sent_date: sentDate, bills_paid: a.bills_paid, bank_fee: a.bank_fee };
}

// every approved vendor wire → marked sent + paid from the bank line NEAREST its date that names the vendor and fits the amount
// (see WHICH line at the top), unless one of the "a person confirms" cases applies. Every approved wire is read BEFORE any is
// closed, so two wires never race for one line; if they cannot all be read this round, nothing is closed. Fail-soft: never throws.
export async function autoCloseVendorWires(db, opts) {
  var o = opts || {}; var started = Date.now(); var budget = o.budgetMs || 20000; var loadBudget = Math.max(budget, 15000);
  var out = { closed: [], needs_person: [], waiting: 0 };
  try {
    var r = await db.from('wire_packages').select('*').eq('status', 'draft').eq('payee_kind', 'vendor');
    if (r.error) { out.error = r.error.message; return out; }
    var ready = (r.data || []).filter(function (p) { return p.signoff1_by && p.signoff2_by && isVendorBankWire(p); });
    if (!ready.length) { return out; }
    var sr = await db.from('wire_packages').select('id, approved_total, sent_date').eq('status', 'sent');
    var sentList = (sr && sr.data) || [];
    var loaded = [];
    for (var i = 0; i < ready.length; i++) {
      if (Date.now() - started > loadBudget) { out.partial = true; break; }
      var P = await loadPackage(db, ready[i].id);
      if (!P || P.missing) { continue; }
      if (P.error) { out.partial = true; continue; }
      if (P.status !== 'ready_to_send') { continue; }
      var c = await vendorWireCandidates(db, P);
      if (c.error) { out.partial = true; continue; }
      var namedL = c.list.filter(function (x) { return x.names_vendor && !x.before_bills; });
      var exactL = namedL.filter(function (x) { return x.exact; });
      loaded.push({ P: P, list: c.list, usable: exactL.length ? exactL : namedL, hasDate: c.has_wire_date === true, day: c.wire_day, bills: c.bills_latest || '',
        key: String(c.want) + '|' + String(P.pkg.payee_name || '').trim().toLowerCase(), pick: null });
    }
    if (out.partial) { return out; } // a wire that could not be read may be the one a bank line belongs to — close nothing this round
    var taken = {};
    // v55.83-ACT (review 4 Dec) — wires of $10,000 and $10,050 to one vendor: the $10,050 line is the second wire's to the cent; the
    // first wire must not take it as "$50 extra charge".
    var exactFor = {};
    loaded.forEach(function (L) { L.usable.forEach(function (x) { if (x.exact) { exactFor[x.id] = true; } }); });
    var seqOf = function (L) { return Number(L.P.pkg.seq) || 0; };
    var closest = function (L) {
      var best = null;
      L.usable.forEach(function (x) { if (taken[x.id]) { return; } if (!x.exact && exactFor[x.id]) { return; } if (!best || x.days_off < best.days_off || (x.days_off === best.days_off && String(x.date) < String(best.date))) { best = x; } });
      return best;
    };
    // 1. wires with a typed wire date — the nearest wire-and-line pair first
    var dated = loaded.filter(function (L) { return L.hasDate; });
    for (var g = 0; g < dated.length; g++) {
      var bestL = null; var bestC = null;
      dated.forEach(function (L) {
        if (L.pick) { return; }
        var cc = closest(L);
        if (cc && (!bestC || cc.days_off < bestC.days_off || (cc.days_off === bestC.days_off && seqOf(L) < seqOf(bestL)))) { bestL = L; bestC = cc; }
      });
      if (!bestL) { break; }
      bestL.pick = bestC; taken[bestC.id] = true;
    }
    // 2. the others, in the order they were approved: each takes the free line nearest its date
    var rest = loaded.filter(function (L) { return !L.hasDate; }).sort(function (a, b) { return String(a.day).localeCompare(String(b.day)) || (seqOf(a) - seqOf(b)); });
    rest.forEach(function (L) { var cc = closest(L); if (cc) { L.pick = cc; taken[cc.id] = true; } });
    // 3. several of those to one vendor for one amount: the wire with the older bills takes the older bank line
    var groups = {};
    rest.forEach(function (L) { if (L.pick) { (groups[L.key] = groups[L.key] || []).push(L); } });
    Object.keys(groups).forEach(function (k) {
      var grp = groups[k];
      if (grp.length < 2) { return; }
      var ws = grp.slice().sort(function (a, b) { return String(a.bills).localeCompare(String(b.bills)) || (seqOf(a) - seqOf(b)); });
      var ls = grp.map(function (L) { return L.pick; }).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)); });
      var own = [];
      ws.forEach(function (L, q) { var mine = L.usable.filter(function (x) { return x.id === ls[q].id; })[0]; if (mine) { own.push(mine); } });
      if (own.length !== ws.length) { return; } // a line outside one wire's four months — keep the nearest-date pairing
      ws.forEach(function (L, q) { L.pick = own[q]; });
    });
    var closeStart = Date.now();
    for (var j = 0; j < loaded.length; j++) {
      var L = loaded[j]; var pkg = L.P.pkg;
      if (o.packageId && pkg.id !== o.packageId) { continue; }
      if (Date.now() - closeStart > budget) { break; }
      var pick = L.pick;
      var why = null;
      var asks = L.list.filter(function (x) { return !x.before_bills; });
      if (!pick) { why = L.usable.length ? null : (asks.length ? whyNotAuto(asks[0], {}) : null); } // every fitting line belongs to another wire = it waits
      else { why = whyNotAuto(pick, { sentClaim: sentWireCouldClaim(sentList, pick) }); }
      if (why || !pick) {
        if (why) { out.needs_person.push({ id: pkg.id, label: packageLabel(pkg), candidates: L.list.length, why: why }); } else { out.waiting++; }
        continue;
      }
      var s = await sendVendorWireFromBank(db, L.P, pick.row, o.actorId || null, { auto: true, vendorNamed: true, work: o.packageId === pkg.id ? o.work : undefined,
        why: 'nearest bank line to the wire date ' + L.day + ' (' + pick.days_off + (pick.days_off === 1 ? ' day' : ' days') + ' apart)' });
      if (s.ok) { out.closed.push({ id: pkg.id, label: packageLabel(pkg), bank_transaction_id: pick.id, sent_date: s.sent_date, bills_paid: s.bills_paid, bank_fee: s.bank_fee }); }
      else { out.needs_person.push({ id: pkg.id, label: packageLabel(pkg), candidates: L.list.length, why: s.error, sent: s.sent === true }); }
    }
  } catch (e) { out.error = (e && e.message) || 'auto-close failed'; }
  return out;
}
