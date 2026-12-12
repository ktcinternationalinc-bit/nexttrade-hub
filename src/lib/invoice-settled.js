// Settled invoices (Max, 10 + 11 Dec 2026). One rule, used by the screens AND the server routes.
//
// Max 10 Dec: "a settlement button ... if they select the radio button that it's been settled, it'll no longer show as being
// overdue ... I don't want to change any of the balance ... it's been written off ... there has to be a place to put a message or
// notes". Max 11 Dec: "does not show as owed in customer statement ... a hidden settle fee ... paid in separate settle bucket that
// only super admin sees with amounts we placed when settling ... will remain open in the tax reports and official reporting";
// "only the admin can turn it on"; "for the regular, just say the balance 0 as per settlement"; "the settled amount will be the
// amount that the person puts in there"; "it shows as the order is closed"; "the profit, it'll be as profit is being calculated now".
//
//   OFFICIAL figures (tax pack, the books, Wave, the bank, profit): NOTHING changes. No payment, no bank line, no Wave change —
//     total_amount / wave_imported_paid / balance_due / payment_status are never written.
//   INSIDE THE HUB: a settled invoice shows "Settled — balance 0 as per settlement" (teal). It is not overdue, not red, not in
//     Still owed / Open A/R, never chased by a reminder, and its warehouse order may close. The customer statement does not show
//     it as owed, and the printed invoice says it was settled with balance 0.
//   WHO SEES WHAT: everyone sees only that it was settled (the invoice row holds ONE column, settled_at). The note, the settle
//     amount and who settled it are in accounting_invoice_settlements, which the browser cannot read: they reach only the super
//     admin and people with the "Mark invoices settled 🔒" switch, through /api/accounting/invoice-settle. The settle amounts add
//     up in the Settle bucket card (Accounting Dashboard), for the same people.
// Before sql/v55-83-invoice-settled.sql is run the column is simply missing: every helper here then says "not settled".
// Plain module (no 'use client'), var + concat: safe to import from server routes.
import { effectiveSwitch } from './permission-aliases';

export var INVOICE_SETTLE_PERM = 'invoice.settle';
export var SETTLE_NOTE_MAX = 1000;
export var SETTLED_LABEL = 'SETTLED';
export var SETTLED_BALANCE_TEXT = 'Balance 0 as per settlement';
// teal (Max 11 Dec: "teal is fine") — clearly not PAID green, not UNPAID red / pink, not PARTIAL yellow / orange
export var SETTLED_COLOURS = { row: '#ccfbf1', bar: '#0f766e', chip: '#2dd4bf', text: '#042f2e', darkChip: '#0f766e', darkText: '#ffffff' };

export function isInvoiceSettled(row) {
  return !!(row && row.settled_at && String(row.settled_at).trim() !== '');
}

// The balance the Hub's own screens use for "still owed / open / overdue": 0 for a settled invoice, else the balance given.
export function settledOpen(row, balance) {
  return isInvoiceSettled(row) ? 0 : (Number(balance) || 0);
}

// onMap: { name: true } (server ctx.mp) or the screen's modulePerms { name: true | false }; offMap: { name: true } (server ctx.deny).
// The super admin, or a person whose "Mark invoices settled 🔒" switch is ON. No role gives it by itself.
export function canSettleInvoices(isSuperAdmin, onMap, offMap) {
  if (isSuperAdmin === true) { return true; }
  var on = {}; var off = {};
  Object.keys(onMap || {}).forEach(function (k) { if (onMap[k] === true) { on[k] = true; } else if (onMap[k] === false) { off[k] = true; } });
  Object.keys(offMap || {}).forEach(function (k) { if (offMap[k] === true) { off[k] = true; } });
  return effectiveSwitch(on, off, INVOICE_SETTLE_PERM) === true;
}

export var INVOICE_SETTLE_DENIED = 'Settling an invoice needs the “Mark invoices settled 🔒” switch (Settings → 🏦 Banking & Accounting Access). Only the super admin can switch it on.';
export var SETTLE_SQL_MISSING = 'Settled invoices need one database update first (sql/v55-83-invoice-settled.sql). Nothing was changed.';

// true when a database error says the settled column / history table is not there yet (the SQL was not run)
export function isSettleSqlMissing(err) {
  var m = String((err && (err.message || err)) || '');
  return /settled_at|accounting_invoice_settlements/.test(m) && /does not exist|could not find|schema cache|not found/i.test(m);
}

// the note a person typed: trimmed, at most SETTLE_NOTE_MAX characters. '' = no note.
export function cleanSettleNote(s) {
  var t = String(s == null ? '' : s).replace(/\r\n/g, '\n').trim();
  return t.length > SETTLE_NOTE_MAX ? t.substring(0, SETTLE_NOTE_MAX) : t;
}

// the settle amount a person typed: '1,250.50' / '$1250.5' / 1250.5 → 1250.5 (2 decimals). Not a number, or below 0 → null.
export function parseSettleAmount(v) {
  if (v === null || v === undefined) { return null; }
  var s = typeof v === 'number' ? String(v) : String(v).replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) { return null; }
  var n = Math.round(Number(s) * 100) / 100;
  return isFinite(n) && n >= 0 ? n : null;
}

function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }

// Can this invoice be marked settled right now? { ok: true, amount } or { ok: false, code, msg }.
//   balance: the balance the Hub works out for it (total - Wave paid - Hub payments), before settling.
export function settleRefusal(inv, balance, note, amountIn) {
  if (!inv) { return { ok: false, code: 'not_found', msg: 'This invoice is not there any more — refresh the list.' }; }
  var rs = String(inv.record_status || '').toLowerCase();
  if (rs === 'void' || rs === 'voided' || rs === 'cancelled' || rs === 'archived' || rs === 'deleted') { return { ok: false, code: 'state', msg: 'This invoice is ' + rs + ' — it is not owed, so there is nothing to settle.' }; }
  var isDraft = inv.wave_status ? inv.wave_status === 'DRAFT' : inv.approval_status !== 'approved'; // the All Invoices draft rule
  if (isDraft) { return { ok: false, code: 'draft', msg: 'This invoice is still a draft — it is not owed yet.' }; }
  if (isInvoiceSettled(inv)) { return { ok: false, code: 'already', msg: 'This invoice is already marked settled — refresh the list.' }; }
  if (!(Math.round((Number(balance) || 0) * 100) > 0)) { return { ok: false, code: 'nothing_owed', msg: 'Nothing is owed on this invoice — only an invoice with a balance can be settled.' }; }
  var amount = parseSettleAmount(amountIn);
  if (amount === null) { return { ok: false, code: 'amount', msg: 'Type the settle amount — a number, 0 or more.' }; }
  if (amount > r2(inv.total_amount) + 0.004) { return { ok: false, code: 'amount_high', msg: 'The settle amount is more than the whole invoice ($' + r2(inv.total_amount).toFixed(2) + ') — check the number.' }; }
  if (!cleanSettleNote(note)) { return { ok: false, code: 'note', msg: 'Write a note first: why is this money no longer chased?' }; }
  return { ok: true, amount: amount };
}

export function undoRefusal(inv, note) {
  if (!inv) { return { ok: false, code: 'not_found', msg: 'This invoice is not there any more — refresh the list.' }; }
  if (!isInvoiceSettled(inv)) { return { ok: false, code: 'not_settled', msg: 'This invoice is not marked settled — refresh the list.' }; }
  if (!cleanSettleNote(note)) { return { ok: false, code: 'note', msg: 'Write why the settlement is undone.' }; }
  return { ok: true };
}

// The only field the server writes on the invoice. No money column, no note, no amount is ever in here.
export function settleFields(nowIso) { return { settled_at: nowIso }; }
export var UNSETTLE_FIELDS = { settled_at: null };
export var SETTLED_COLUMNS = ['settled_at'];

// History rows (accounting_invoice_settlements) → the settlement that stands now for each invoice: the newest row per invoice,
// kept only when it is a 'settle' (an 'undo' after it means the invoice is no longer settled). Oldest → newest by created_at.
export function currentSettlements(history) {
  var last = {};
  (history || []).slice().sort(function (a, b) { var x = String(a.created_at || ''); var y = String(b.created_at || ''); return x < y ? -1 : x > y ? 1 : 0; })
    .forEach(function (h) { if (h && h.invoice_id) { last[h.invoice_id] = h; } });
  return Object.keys(last).map(function (k) { return last[k]; }).filter(function (h) { return h.action === 'settle'; });
}

// The settlement that stands now for each of these invoices, read from the one settle table — for SHOWING to the super admin only
// (the Accounting portal's Sales section). It never feeds a balance, the books, the tax pack, P&L or profitability. → { error, byInvoice }
export async function settleDetailsFor(db, invoiceIds) {
  var ids = []; var seen = {};
  (invoiceIds || []).forEach(function (x) { if (x && !seen[x]) { seen[x] = 1; ids.push(x); } });
  var rows = [];
  for (var i = 0; i < ids.length; i += 200) {
    var r = await db.from('accounting_invoice_settlements').select('invoice_id, action, note, amount, balance_at_time, actor_name, created_at').in('invoice_id', ids.slice(i, i + 200));
    if (r.error) { return { error: r.error, byInvoice: {} }; }
    rows = rows.concat(r.data || []);
  }
  var by = {}; currentSettlements(rows).forEach(function (h) { by[h.invoice_id] = h; });
  return { error: null, byInvoice: by };
}

// The Settle bucket card: the settle amounts of every invoice settled now. invoicesById: { id: invoice row } — an invoice that is
// not settled any more on its row (or is missing) is left out, so the card always matches what the screens show.
export function settleBucket(history, invoicesById) {
  var list = currentSettlements(history).filter(function (h) { var inv = invoicesById && invoicesById[h.invoice_id]; return !invoicesById || isInvoiceSettled(inv); });
  var total = 0; var balance = 0;
  list.forEach(function (h) { total += Number(h.amount) || 0; balance += Number(h.balance_at_time) || 0; });
  return { count: list.length, total: r2(total), balance_at_time: r2(balance), rows: list };
}

// Short text for the people who may see it: 'Settled 2026-12-10 by Name — $1,200.00: the note'.
export function settledLine(row, detail) {
  if (!isInvoiceSettled(row)) { return ''; }
  var when = String(row.settled_at).substring(0, 10);
  if (!detail) { return 'Settled ' + when; }
  var who = String(detail.actor_name || '').trim();
  var amt = detail.amount === null || detail.amount === undefined ? '' : ' — $' + r2(detail.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var note = String(detail.note || '').trim();
  return 'Settled ' + when + (who ? ' by ' + who : '') + amt + (note ? ': ' + note : '');
}
