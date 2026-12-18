// RTM Wires — a wire set up BEFORE the bank line (Max, 6 Dec 2026). Server side: set it up, cancel it, and link it to RTM's bank
// line — by itself when the rules in rtm-wire-plan-match.js find exactly one line, or by a person's one click.
// Funding is matched only when the posted payment is known. Bill reservations,
// sign-off, bank-line ownership and the exact total still apply.
// Nothing is deleted: a wire nobody wants is cancelled and kept.
import { pooledFundingScope } from './rtm-funding-server';
import { bankSnapshot, moneyCents } from './rtm-bank-reconciliation';
import { decideRtmWirePlans, planCandidates, planWantCents, cents, EXTRA_MAX_CENTS, LOOK_BACK_DAYS, sentOverdue } from './rtm-wire-plan-match';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { isPrivateRow } from './private-accounts-server';
import { loadBillCredits } from './vendor-credits-server';
import { audit } from './audit-server';

export var PLAN_COLS = 'id, created_by, created_at, wire_date, currency, allocations, bills_total, bank_fee, note, status, bank_transaction_id, reconciliation_id, linked_at, linked_by, linked_auto, extra_charge, cancelled_at, cancelled_by, cancel_reason, last_check, last_check_at, updated_at';
// Max 7 Dec 2026 — a wire is a DRAFT until “Send” (1st signature) and a second person's sign-off (it is sent; only then looked for)
export var OPEN_STATUSES = ['draft', 'to_sign', 'waiting'];
export var PLAN_COLS_SENT = PLAN_COLS + ', sent_by, sent_at, signoff_by, signoff_at';
export var SEND_SQL_MISSING = 'Send and the second sign-off need the database update sql/rtm-wire-send-and-undo.sql. Nothing was saved.';
export function isMissingSendColumns(err) { return !!(err && (err.code === '42703' || /sent_by|sent_at|signoff_by|signoff_at/.test(String(err.message || '')) && /does not exist|schema cache|Could not find/i.test(String(err.message || '')))); }
// read wires with the sign-off columns; before the SQL is run, the same read without them
export async function selectPlans(build) {
  var r = await build(PLAN_COLS_SENT);
  if (r && r.error && isMissingSendColumns(r.error)) { r = await build(PLAN_COLS); if (r && !r.error) { r.send_sql_missing = true; } }
  return r;
}
var LINE_COLS = 'id, date, posted_date, amount_abs, iso_currency, name, merchant_name, account_id, wave_business_id, direction, pending, review_status, transfer_group_id, matched_invoice_id';

export function isMissingTable(err) { return !!(err && (err.code === '42P01' || err.code === 'PGRST205' || /rtm_wire_plans/.test(String(err.message || '')) && /does not exist|schema cache/.test(String(err.message || '')))); }

function todayIso() { return new Date().toISOString().substring(0, 10); }
function addDays(iso, n) { var d = new Date(String(iso).substring(0, 10) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().substring(0, 10); }
function r2(n) { return Math.round(Number(n || 0) * 100) / 100; }

async function pages(make) {
  var all = [];
  for (var page = 0; page < 30; page++) {
    var r = await make().range(page * 1000, page * 1000 + 999);
    if (r.error) { throw new Error(r.error.message); }
    all = all.concat(r.data || []);
    if ((r.data || []).length < 1000) { return all; }
  }
  throw new Error('Too many rows; nothing incomplete is shown.');
}
async function inIds(db, table, select, field, ids) {
  var all = [], list = Array.from(new Set((ids || []).filter(Boolean)));
  for (var i = 0; i < list.length; i += 150) {
    var part = list.slice(i, i + 150);
    all = all.concat(await pages(function () { return db.from(table).select(select).in(field, part).order('id'); }));
  }
  return all;
}

// the waiting wires' portions, per bill and per funding transfer (so a new wire cannot promise the same money twice)
export function waitingPortions(plans, exceptId) {
  var byBill = {}, byFunding = {};
  (plans || []).forEach(function (p) {
    if (!p || OPEN_STATUSES.indexOf(p.status) < 0 || p.id === exceptId) { return; } // a draft promises its money too
    (Array.isArray(p.allocations) ? p.allocations : []).forEach(function (a) {
      var c = moneyCents(a && a.amount);
      if (!c) { return; }
      byBill[a.bill_id] = (byBill[a.bill_id] || 0) + c;
      if (a.funding_id) byFunding[a.funding_id] = (byFunding[a.funding_id] || 0) + c;
    });
  });
  return { byBill: byBill, byFunding: byFunding };
}

export async function loadWaitingPlans(raw) {
  var r = await selectPlans(function (cols) { return raw.from('rtm_wire_plans').select(cols).in('status', OPEN_STATUSES).order('wire_date'); });
  if (r.error) { return { error: r.error, missing: isMissingTable(r.error), plans: [] }; }
  return { plans: r.data || [], send_sql_missing: !!r.send_sql_missing };
}

// A USD draft reserves the bills only. Funding is checked when its debit posts.
export async function loadRtmSetup(raw, db, scope, currency, waiting) {
  var cur = String(currency || 'USD').toUpperCase();
  var bills = await pages(function () {
    return db.from('vendor_bills').select('id,vendor_name,bill_number,bill_date,total_amount,currency,category,release_number,validation_status,disputed,paid_via,record_status,shipment_direction,bill_type')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('record_status', 'active').order('id');
  });
  var links = await inIds(raw, 'company_bill_links', 'id,bill_id,company_id,status', 'bill_id', bills.map(function (b) { return b.id; }));
  var nt = {}; links.forEach(function (l) { if (l.company_id === 'NEXTRADE_BOOKS' && l.status === 'active') { nt[l.bill_id] = 1; } });
  var eligible = bills.filter(function (b) {
    return b.validation_status === 'validated' && !b.disputed && !nt[b.id] && (!b.paid_via || b.paid_via === 'RTM Capital') && String(b.currency || 'USD').toUpperCase() === cur;
  });
  // Max 7 Dec 2026: bills that pass every rule except validation are listed too, under their own heading, with ✓ Validate —
  // they can never be added to a wire until validated (the create check below still only takes setup.bills).
  var waitingValidation = bills.filter(function (b) {
    return b.validation_status !== 'validated' && !b.disputed && !nt[b.id] && (!b.paid_via || b.paid_via === 'RTM Capital') && String(b.currency || 'USD').toUpperCase() === cur;
  });
  var ids = eligible.map(function (b) { return b.id; });
  var allIds = ids.concat(waitingValidation.map(function (b) { return b.id; }));
  var pays = await inIds(db, 'vendor_bill_payments', 'id,bill_id,amount,voided', 'bill_id', allIds);
  var open = await inIds(db, 'wire_package_lines', 'id,bill_id,is_open', 'bill_id', ids);
  var onWire = {}; open.forEach(function (l) { if (l.is_open) { onWire[l.bill_id] = 1; } });
  var credits = await loadBillCredits(raw, allIds);
  if (credits.error) { throw new Error(credits.error); }
  var paid = {}; pays.forEach(function (p) { if (!p.voided) { paid[p.bill_id] = (paid[p.bill_id] || 0) + Number(p.amount || 0); } });
  var w = waitingPortions(waiting);
  var out = eligible.map(function (b) {
    var left = Number(b.total_amount || 0) - (paid[b.id] || 0) - (credits.byBill[b.id] || 0) - (w.byBill[b.id] || 0) / 100;
    return { id: b.id, vendor_name: b.vendor_name, bill_number: b.bill_number, bill_date: b.bill_date, release_number: b.release_number, category: b.category,
      total_amount: Number(b.total_amount || 0), open: Math.max(0, r2(left)), on_waiting_wire: r2((w.byBill[b.id] || 0) / 100), reserved: !!onWire[b.id] };
  });
  var toValidate = waitingValidation.map(function (b) {
    var left = Number(b.total_amount || 0) - (paid[b.id] || 0) - (credits.byBill[b.id] || 0);
    return { id: b.id, vendor_name: b.vendor_name, bill_number: b.bill_number, bill_date: b.bill_date, release_number: b.release_number, category: b.category,
      total_amount: Number(b.total_amount || 0), open: Math.max(0, r2(left)), validation_status: b.validation_status || 'pending', shipment_direction: b.shipment_direction || null, bill_type: b.bill_type || null };
  }).filter(function (b) { return b.open > 0; });
  if (cur === 'USD') return { pooled:true, bills:out, to_validate:toValidate, funding:[] };
  var funding = (await pages(function () {
    return db.from('bank_transactions').select('id,date,posted_date,amount_abs,iso_currency,name,account_id,pending,review_status,transfer_group_id')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('third_party_payer', 'RTM Capital').eq('direction', 'out').order('id');
  })).filter(function (x) { return !isPrivateRow(x, scope) && !x.pending && x.review_status !== 'duplicate' && !x.transfer_group_id && String(x.iso_currency || 'USD').toUpperCase() === cur; });
  for (var i = 0; i < funding.length; i++) {
    var f = funding[i];
    var st = await raw.rpc('hub_party_transfer_state', { p_txn: f.id, p_except: null });
    if (st.error) { throw new Error(st.error.message); }
    f.state = st.data.status;
    f.unallocated = Math.max(0, r2(Number(st.data.held) - Number(st.data.reserved) - (w.byFunding[f.id] || 0) / 100));
  }
  funding.sort(function (a, b) { return String(b.posted_date || b.date).localeCompare(String(a.posted_date || a.date)); });
  return { bills: out, to_validate: toValidate, funding: funding.filter(function (f) { return f.state !== 'confirmed' && f.unallocated > 0; }) };
}

// checks a new wire against the setup; → { error } or { allocations, bills_total, bank_fee }
export function checkNewPlan(body, setup) {
  var B = body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(B.wire_date || ''))) { return { error: 'Enter the wire date.' }; }
  var note = typeof B.note === 'string' ? B.note.trim() : '';
  if (note.length < 3 || note.length > 500) { return { error: 'Enter a note for this wire (3 to 500 characters).' }; }
  var list = Array.isArray(B.allocations) ? B.allocations : [];
  if (!list.length || list.length > 100) { return { error: 'Pick between 1 and 100 bill portions.' }; }
  var fee = moneyCents(B.bank_fee === '' || B.bank_fee == null ? '0' : B.bank_fee);
  if (fee === null) { return { error: 'Enter RTM\'s fee as an amount with up to two decimals (0 if none).' }; }
  var bills = {}, funds = {}, perBill = {}, perFund = {}, seen = {}, total = 0, clean = [];
  (setup.bills || []).forEach(function (b) { bills[b.id] = b; });
  (setup.funding || []).forEach(function (f) { funds[f.id] = f; });
  for (var i = 0; i < list.length; i++) {
    var a = list[i] || {};
    var c = moneyCents(a.amount);
    if (!c) { return { error: 'Every bill portion needs an amount above zero, with up to two decimals.' }; }
    var b = bills[a.bill_id], f = funds[a.funding_id];
    if (!b) { return { error: 'A bill is no longer payable through RTM (validated, not disputed, not NextTrade, not on another wire). Reload and pick again.' }; }
    if (b.reserved) { return { error: (b.vendor_name || 'A bill') + ' ' + (b.bill_number || '') + ' is on an open wire. Sort that wire out first.' }; }
    if (setup.pooled) {
      if (seen[a.bill_id]) return { error: 'Enter one amount for each bill on this wire.' };
      seen[a.bill_id] = 1;
      perBill[a.bill_id] = c;
      total += c;
      clean.push({ bill_id:a.bill_id, amount:(c / 100).toFixed(2) });
      continue;
    }
    if (!f) { return { error: 'A KTC funding transfer is no longer available. Reload and pick again.' }; }
    if (seen[a.bill_id + '|' + a.funding_id]) { return { error: 'The same bill and funding transfer are picked twice — put them in one portion.' }; }
    seen[a.bill_id + '|' + a.funding_id] = 1;
    perBill[a.bill_id] = (perBill[a.bill_id] || 0) + c;
    perFund[a.funding_id] = (perFund[a.funding_id] || 0) + c;
    total += c;
    clean.push({ bill_id: a.bill_id, funding_id: a.funding_id, amount: (c / 100).toFixed(2) });
  }
  var overB = Object.keys(perBill).filter(function (id) { return perBill[id] > moneyCents(bills[id].open.toFixed(2)); })[0];
  if (overB) { return { error: (bills[overB].vendor_name || 'A bill') + ' ' + (bills[overB].bill_number || '') + ': the portions are more than what is still open on it ($' + bills[overB].open.toFixed(2) + ').' }; }
  var overF = Object.keys(perFund).filter(function (id) { return perFund[id] > moneyCents(funds[id].unallocated.toFixed(2)); })[0];
  if (overF) { return { error: 'The KTC transfer of ' + (funds[overF].posted_date || funds[overF].date) + ' has only $' + funds[overF].unallocated.toFixed(2) + ' left for RTM wires.' }; }
  return { allocations: clean, bills_total: (total / 100).toFixed(2), bank_fee: (fee / 100).toFixed(2), wire_date: B.wire_date, note: note };
}

async function bankLinesForPlans(raw, plans) {
  if (!plans.length) { return []; }
  var from = plans.map(function (p) { return addDays(p.wire_date, -LOOK_BACK_DAYS); }).sort()[0];
  var lines = await pages(function () {
    return raw.from('bank_transactions').select(LINE_COLS).eq('wave_business_id', 'RTM_BOOKS').eq('direction', 'out').gte('date', from).order('id');
  });
  return lines;
}

// bank lines already used: reconciled, paying bills, on a wire, or claimed by another RTM wire
async function takenLines(raw, lines, plans) {
  var ids = lines.map(function (l) { return l.id; });
  var taken = {};
  (await inIds(raw, 'rtm_bank_reconciliations', 'id,bank_transaction_id,reversed_at', 'bank_transaction_id', ids)).forEach(function (r) { if (!r.reversed_at) { taken[r.bank_transaction_id] = 1; } });
  (await inIds(raw, 'vendor_bill_payments', 'id,bank_transaction_id,voided', 'bank_transaction_id', ids)).forEach(function (p) { if (!p.voided) { taken[p.bank_transaction_id] = 1; } });
  (await inIds(raw, 'wire_packages', 'id,bank_transaction_id,status', 'bank_transaction_id', ids)).forEach(function (w) { if (w.status !== 'cancelled' && w.status !== 'reversed') { taken[w.bank_transaction_id] = 1; } });
  (plans || []).forEach(function (p) { if (p.bank_transaction_id) { taken[p.bank_transaction_id] = 1; } });
  var credit = await raw.from('plaid_accounts').select('plaid_account_id').eq('type', 'credit');
  var card = {}; ((credit && credit.data) || []).forEach(function (a) { card[a.plaid_account_id] = 1; });
  lines.forEach(function (l) { if (card[l.account_id]) { taken[l.id] = 1; } });
  return taken;
}

export async function vendorNamesFor(raw, plans) {
  var ids = [];
  plans.forEach(function (p) { (p.allocations || []).forEach(function (a) { ids.push(a.bill_id); }); });
  var bills = await inIds(raw, 'vendor_bills', 'id,vendor_name', 'id', ids);
  var name = {}; bills.forEach(function (b) { name[b.id] = b.vendor_name; });
  plans.forEach(function (p) { p.vendors = Array.from(new Set((p.allocations || []).map(function (a) { return name[a.bill_id]; }).filter(Boolean))); });
}

// Link one waiting wire to one RTM bank line. o: { actor, auto, reason? }. → { ok, reconciliation_id, extra } or { ok:false, error }
export async function linkPlanToLine(raw, plan, line, o) {
  var want = planWantCents(plan), have = cents(line.amount_abs);
  if (have == null || have < want || have > want + EXTRA_MAX_CENTS) {
    return { ok: false, error: 'That bank line is $' + Number(line.amount_abs).toFixed(2) + ' but the wire is $' + (want / 100).toFixed(2) + ' — it must be the same, or up to $100 more.' };
  }
  var extra = (have - want) / 100;
  const snapshot = bankSnapshot(line);
  const pooled = snapshot.currency === 'USD' && snapshot.date >= '2025-01-01';
  // Older plans may have separate portions for one bill. Preserve the
  // approved bill totals and choose sources using the actual payment date.
  let allocations = plan.allocations;
  let sourceScope = {};
  if (pooled) {
    const portions = new Map();
    for (const part of allocations) {
      const amount = moneyCents(part.amount);
      if (!amount) return { ok:false, error:'Check the approved bill amounts.' };
      portions.set(part.bill_id,(portions.get(part.bill_id) || 0) + amount);
    }
    allocations = [...portions].map(([bill_id,value]) => ({bill_id,amount:(value / 100).toFixed(2)}));
    sourceScope = await pooledFundingScope(raw, o.db || raw, o.scope, snapshot.date, undefined, line.id);
  }
  var claim = await raw.from('rtm_wire_plans').update({ bank_transaction_id: line.id, updated_at: new Date().toISOString() })
    .eq('id', plan.id).eq('status', 'waiting').is('bank_transaction_id', null).select('id');
  if (claim.error || !(claim.data || []).length) {
    return { ok: false, error: claim.error && /unique|duplicate/i.test(claim.error.message || '') ? 'That bank line already belongs to another RTM wire.' : 'This wire is being linked by someone else right now. Look again in a moment.' };
  }
  var why = String(plan.note || '').trim() + ' — RTM wire set up ' + plan.wire_date + (o.auto ? '; found in the RTM bank by the Hub' : '; bank line picked by a person');
  var rpc;
  try {
    rpc = await raw.rpc(pooled ? 'hub_rtm_bank_reconcile_pool' : 'hub_rtm_bank_reconcile', { p: {
      ...(pooled ? { pool:true, plan_id:plan.id, ...sourceScope } : {}), action: 'approve', actor: o.actor, bank_transaction_id: line.id, request_id: 'rtmplan:' + plan.id + ':' + line.id,
      bank_snapshot: snapshot, allocations, bank_fee: (Math.round((Number(plan.bank_fee || 0) + extra) * 100) / 100).toFixed(2),
      reason: why.substring(0, 500), already_paid: true } });
  } catch {
    // An interrupted request may have committed. Leave its claim for
    // finishStuckClaims to verify before another attempt.
    return { ok:false, error:'The bank link could not be verified. Reopen the wire to check its status.' };
  }
  if (rpc.error) {
    var msg = String(rpc.error.message || 'The bank link failed').replace(/^[\s\S]*HUB_GUARD:\s*/, '');
    await raw.from('rtm_wire_plans').update({ bank_transaction_id: null, last_check: { decision: 'failed', line_id: line.id, why: msg }, last_check_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', plan.id).eq('status', 'waiting').eq('bank_transaction_id', line.id);
    return { ok: false, error: msg };
  }
  var now = new Date().toISOString();
  var upd = await raw.from('rtm_wire_plans').update({ status: 'linked', reconciliation_id: (rpc.data && rpc.data.id) || null, linked_at: now, linked_by: o.actor, linked_auto: !!o.auto,
    extra_charge: extra, last_check: { decision: 'linked', line_id: line.id, why: o.auto ? 'Found in the RTM bank.' : 'Linked by a person.' }, last_check_at: now, updated_at: now })
    .eq('id', plan.id).eq('status', 'waiting').eq('bank_transaction_id', line.id).select('id');
  await audit(raw, o.actor, 'rtm_wire_plan_linked', 'rtm_wire_plan', plan.id, { bank_transaction_id: line.id, reconciliation_id: (rpc.data && rpc.data.id) || null, extra_charge: extra, auto: !!o.auto, status_saved: !upd.error });
  return { ok: true, reconciliation_id: (rpc.data && rpc.data.id) || null, extra: extra };
}

// A wire claimed by a run that stopped half way: its reconciliation exists → finish; none after 10 minutes → let go of the line.
async function finishStuckClaims(raw, plans) {
  var stuck = plans.filter(function (p) { return p.bank_transaction_id; });
  for (var i = 0; i < stuck.length; i++) {
    var p = stuck[i];
    var rec = await raw.from('rtm_bank_reconciliations').select('id,reversed_at').eq('bank_transaction_id', p.bank_transaction_id).eq('request_id', 'rtmplan:' + p.id + ':' + p.bank_transaction_id).is('reversed_at', null).maybeSingle();
    var now = new Date().toISOString();
    if (rec && rec.data) {
      await raw.from('rtm_wire_plans').update({ status: 'linked', reconciliation_id: rec.data.id, linked_at: now, linked_by: p.created_by, linked_auto: true, updated_at: now })
        .eq('id', p.id).eq('status', 'waiting').eq('bank_transaction_id', p.bank_transaction_id);
      p.status = 'linked';
    } else if (Date.parse(p.updated_at) < Date.now() - 10 * 60000) {
      await raw.from('rtm_wire_plans').update({ bank_transaction_id: null, updated_at: now }).eq('id', p.id).eq('status', 'waiting').eq('bank_transaction_id', p.bank_transaction_id).eq('updated_at', p.updated_at);
      p.bank_transaction_id = null;
    }
  }
}

// Every waiting RTM wire whose bank line has arrived is linked by itself; the rest keep what the bank shows for a person.
// Fail-soft for the callers (bank sync, statement import, opening RTM Wires). → { linked: [...], needs_person: n, missing }
export async function autoLinkRtmWirePlans(raw, opts) {
  var o = opts || {};
  var started = Date.now(), budget = o.budgetMs || 8000;
  var w = await loadWaitingPlans(raw);
  if (w.error) { return { linked: [], needs_person: 0, missing: !!w.missing, error: w.missing ? null : String(w.error.message || w.error) }; }
  var plans = w.plans;
  if (!plans.length) { return { linked: [], needs_person: 0 }; }
  await finishStuckClaims(raw, plans);
  plans = plans.filter(function (p) { return p.status === 'waiting' && !p.bank_transaction_id; });
  if (!plans.length) { return { linked: [], needs_person: 0 }; }
  await vendorNamesFor(raw, plans);
  var lines = await bankLinesForPlans(raw, plans);
  var taken = await takenLines(raw, lines, w.plans);
  var byId = {}; lines.forEach(function (l) { byId[l.id] = l; });
  var decisions = decideRtmWirePlans(plans, lines, todayIso(), taken);
  var planBy = {}; plans.forEach(function (p) { planBy[p.id] = p; });
  var linked = [], person = 0;
  for (var i = 0; i < decisions.length; i++) {
    var d = decisions[i], p = planBy[d.plan_id];
    if (d.decision === 'auto' && Date.now() - started >= budget) { continue; } // out of time: the next look links it
    if (d.decision === 'auto') {
      var r = await linkPlanToLine(raw, p, byId[d.line_id], { actor: p.created_by, auto: true });
      if (r.ok) { linked.push({ plan_id: p.id, line_id: d.line_id, extra: r.extra, total: Number(p.bills_total) + Number(p.bank_fee) }); continue; }
      person++;
      continue; // linkPlanToLine kept the reason on the wire
    }
    if (d.decision === 'person') { person++; }
    await raw.from('rtm_wire_plans').update({ last_check: { decision: d.decision, why: d.why, candidates: d.candidates.slice(0, 5).map(function (c) { return c.id; }) }, last_check_at: new Date().toISOString() })
      .eq('id', p.id).eq('status', 'waiting');
  }
  return { linked: linked, needs_person: person };
}

// For the screen: the RTM wires (waiting first, then the last 60 days of linked / cancelled), with bills and the lines that fit.
export async function listRtmWirePlans(raw, db, scope) {
  var r = await selectPlans(function (cols) { return raw.from('rtm_wire_plans').select(cols).order('created_at', { ascending: false }).limit(300); });
  if (r.error) { return { error: r.error, missing: isMissingTable(r.error) }; }
  var all = r.data || [];
  var since = addDays(todayIso(), -60);
  var shown = all.filter(function (p) { return OPEN_STATUSES.indexOf(p.status) >= 0 || String(p.updated_at || '').substring(0, 10) >= since; });
  var billIds = [];
  shown.forEach(function (p) { (p.allocations || []).forEach(function (a) { billIds.push(a.bill_id); }); });
  var bills = await inIds(db, 'vendor_bills', 'id,vendor_name,bill_number,release_number', 'id', billIds);
  var bill = {}; bills.forEach(function (b) { bill[b.id] = b; });
  var waiting = shown.filter(function (p) { return p.status === 'waiting'; });
  waiting.forEach(function (p) { p.vendors = Array.from(new Set((p.allocations || []).map(function (a) { return bill[a.bill_id] && bill[a.bill_id].vendor_name; }).filter(Boolean))); });
  var lines = await bankLinesForPlans(raw, waiting);
  var taken = await takenLines(raw, lines, all);
  var linkedIds = shown.filter(function (p) { return p.bank_transaction_id; }).map(function (p) { return p.bank_transaction_id; });
  var linkedLines = await inIds(raw, 'bank_transactions', LINE_COLS, 'id', linkedIds);
  var lineBy = {}; linkedLines.forEach(function (l) { lineBy[l.id] = l; });
  var today = todayIso();
  var users = {};
  var uids = Array.from(new Set(shown.map(function (p) { return p.created_by; }).concat(shown.map(function (p) { return p.linked_by; })).concat(shown.map(function (p) { return p.cancelled_by; }))
    .concat(shown.map(function (p) { return p.sent_by; })).concat(shown.map(function (p) { return p.signoff_by; })).filter(Boolean)));
  if (uids.length) { var u = await raw.from('users').select('id,name,email').in('id', uids); ((u && u.data) || []).forEach(function (x) { users[x.id] = x.name || x.email || ''; }); }
  return { send_sql_missing: !!r.send_sql_missing, plans: shown.map(function (p) {
    var mine = lines.filter(function (l) { return !isPrivateRow(l, scope); });
    var overdue = p.status === 'waiting' && sentOverdue(p, today);
    var lines2 = p.status === 'waiting' ? planCandidates(p, mine, today, taken) : [];
    if (overdue && !lines2.length) { lines2 = planCandidates(p, mine, today, taken, { wide: true }); } // past the 7 days: show every line that fits, for a person
    var ln = p.bank_transaction_id ? lineBy[p.bank_transaction_id] : null;
    return { id: p.id, status: p.status, wire_date: p.wire_date, currency: p.currency, note: p.note, bills_total: Number(p.bills_total), bank_fee: Number(p.bank_fee),
      total: r2(Number(p.bills_total) + Number(p.bank_fee)), created_at: p.created_at, created_by_name: users[p.created_by] || '',
      bills: (p.allocations || []).map(function (a) { var b = bill[a.bill_id]; return { bill_id: a.bill_id, amount: Number(a.amount), vendor_name: b ? b.vendor_name : '(bill not visible to you)', bill_number: b ? b.bill_number : '', release_number: b ? b.release_number : '', bill_date: b ? b.bill_date : '' }; }), // bill_date: Max 8 Dec 2026 bills-paid email
      last_check: p.last_check || null, last_check_at: p.last_check_at,
      candidates: lines2.slice(0, 8),
      linked_line: ln && !isPrivateRow(ln, scope) ? { id: ln.id, date: ln.posted_date || ln.date, amount: Number(ln.amount_abs), text: ln.merchant_name || ln.name || '' } : null,
      linked_at: p.linked_at, linked_auto: p.linked_auto, linked_by_name: users[p.linked_by] || '', extra_charge: p.extra_charge == null ? null : Number(p.extra_charge),
      cancelled_at: p.cancelled_at, cancelled_by_name: users[p.cancelled_by] || '', cancel_reason: p.cancel_reason,
      reconciliation_id: p.reconciliation_id || null, sent_by: p.sent_by || null, sent_at: p.sent_at || null, sent_by_name: users[p.sent_by] || '', signoff_at: p.signoff_at || null, signoff_by_name: users[p.signoff_by] || '', overdue: overdue };
  }) };
}
