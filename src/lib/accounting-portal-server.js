// The Accounting portal's data sections, server side (Max, 11-12 Dec 2026: "put it into one big portal that's user-friendly, that's easy
// to understand, and comparable or better than QuickBooks and Wave Financials"; "Journal entries need to be in the accounting area. They
// need to have access to all the transactions and how we categorize them."; "Payroll for accountant's always and super admin.").
// Called ONLY by /api/accounting/accountant, AFTER that route has checked the signed-in person, the company and the area switch.
// Every read here:
//   • goes through the connection the route hands over (w.db): payroll bills / lines / audit rows are already left out for a person who
//     may not see payroll (seesPayroll: the super admin, every accountant, "Tax pack: payroll");
//   • keeps US and Egypt apart: KTC = the KTC US business and never Egyptian pounds (business-of.js), Nextrade / RTM = their own books;
//     KANDIL EGYPT, Egypt customers, Egypt invoices and the Treasury are never read;
//   • hides private bank accounts (is_private) unless the person may see them (w.privateAll);
//   • starts no earlier than the history window's first day (w.floor; null for the super admin).
// Writes: ONLY the journal entry steps (write → waiting for approval; approve / reject by a DIFFERENT person; cancel by the writer) through
// the ledger's own database functions, and the history lines for opened documents. Nothing else is ever changed here.
// SWC-safe: var + string concatenation, no arrow functions, no template strings.
import { US_WAVE_BUSINESS_ID, businessOfInvoice } from './business-of';
import { NEXTRADE_COMPANY_ID, RTM_COMPANY_ID } from './companies';
import { isArEligible } from './ar-eligibility';
import { isInvoiceClosed, invoiceClosedTag, wavePaidWithoutClosed, CLOSED_KIND_WORDS, latestCloseReviews, closedKindOf, closedWhy } from './invoice-closed';
import { isInvoiceSettled, settleDetailsFor } from './invoice-settled';
import { isPaymentVoid } from './payment-matching';
import { PAYROLL_RE } from './tax-pack-reports';
import { docBucket, docName, docKind } from './bill-doc';
import { BOOKS, BOOK_COMPANY, OPEN_FILE_KINDS, FILE_KINDS, contentType } from './ktc-wave-archive';
import { vaultAdminId } from './vault-admin';
import { VAULT_BUCKET, SIGNED_LINK_SECONDS, indexNodes, grantMap, accessFor, pathLabel, isHiddenByArchive, opensInline } from './vault-access';
import { describeAudit } from './audit-words';
import { addAuditSubjects, auditContext } from './audit-subjects-server';
import { REPORTS_USE_VISIBILITY_WINDOW } from './accountant-access';

export var PORTAL_COMPANY_IDS = { ktc: US_WAVE_BUSINESS_ID, nextrade: NEXTRADE_COMPANY_ID, rtm: RTM_COMPANY_ID };
var SHORT = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
var PAGE = 1000;
var MAX_ROWS = 60000;
var MAX_ARCHIVE_FILE_BYTES = 3200000; // the same limit as the archived-books route (a reply must stay under 4.5 MB once base64-encoded)
var MAX_CLOSE_MONTHS = 13;
var MAX_AUDIT_ROWS = 1000;
export var DB_STEP_MISSING = 'Database step not installed yet (sql/accounting-portal-journal.sql — the super admin runs it). Nothing was saved.';
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(s) { return typeof s === 'string' && UUID_RE.test(s); }
function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function d10(x) { return x ? String(x).substring(0, 10) : null; }
export function realDate(s) { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) { return false; } var d = new Date(s + 'T00:00:00Z'); return !isNaN(d.getTime()) && d.toISOString().substring(0, 10) === s; }
function nkey(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
function ok(body) { return { status: 200, body: Object.assign({ ok: true }, body) }; }
function no(msg, st, extra) { return { status: st || 400, body: Object.assign({ ok: false, error: msg }, extra || {}) }; }
export function isMissingDb(e) {
  return !!(e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache|could not find the function/i.test(String(e.message || ''))));
}
function readFail(what) { return no(what + ' could not be read right now — nothing was shown. Try again.', 503); }
function within(d, from, to) { var x = d10(d); return !!x && x >= from && x <= to; }
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }

// every row, a page at a time. build() → a fresh query
async function readPaged(build) {
  var out = [];
  for (var p = 0; p * PAGE < MAX_ROWS; p++) {
    var r = await build().range(p * PAGE, p * PAGE + PAGE - 1);
    if (r.error) { return { error: r.error }; }
    out = out.concat(r.data || []);
    if (!r.data || r.data.length < PAGE) { return { rows: out }; }
  }
  return { error: { message: 'too many rows' }, capped: true };
}
// rows whose column is in a list of ids, 200 at a time
async function readIn(db, table, cols, col, ids, extra) {
  var list = []; var seen = {};
  (ids || []).forEach(function (x) { if (x !== null && x !== undefined && x !== '' && !seen[x]) { seen[x] = 1; list.push(x); } });
  var out = [];
  for (var i = 0; i < list.length; i += 200) {
    var q = db.from(table).select(cols).in(col, list.slice(i, i + 200));
    if (extra) { q = extra(q); }
    var r = await q;
    if (r.error) { return { error: r.error }; }
    out = out.concat(r.data || []);
  }
  return { rows: out };
}
// a select that retries without columns an older database does not have yet
async function selectTolerant(run, cols, optional) {
  var r = await run(cols);
  var c = cols;
  for (var i = 0; r.error && i < optional.length; i++) {
    if (new RegExp(optional[i]).test(String(r.error.message || ''))) { c = c.replace(new RegExp(',\\s*' + optional[i] + '\\b'), ''); r = await run(c); }
  }
  return r;
}
async function peopleNames(db, ids) {
  var out = {};
  var r = await readIn(db, 'users', 'id, name, email', 'id', (ids || []).filter(isUuid));
  (r.rows || []).forEach(function (u) { out[u.id] = u.name || u.email || 'Someone'; });
  return out;
}
// bank account id → 'Name ••1234' ('Private account' for a private one the person may not see)
export async function accountLabels(db, ids, privateAll) {
  var out = {};
  var want = (ids || []).filter(function (x) { return !!x; });
  if (!want.length) { return { labels: out }; }
  var r = await readIn(db, 'plaid_accounts', 'plaid_account_id, name, mask, is_private', 'plaid_account_id', want);
  if (r.error && /is_private/.test(String(r.error.message || ''))) { r = await readIn(db, 'plaid_accounts', 'plaid_account_id, name, mask', 'plaid_account_id', want); }
  if (r.error) { return { error: r.error }; }
  (r.rows || []).forEach(function (a) {
    out[a.plaid_account_id] = (a.is_private === true && privateAll !== true) ? 'Private account' : ((a.name || 'Account') + (a.mask ? ' ••' + a.mask : ''));
  });
  return { labels: out };
}
function startOf(w, from) { return w.floor && from < w.floor ? w.floor : from; }
function windowNote(w, from) { return w.floor && from < w.floor ? 'You can see the books from ' + w.floor + ' on — the period starts there for you.' : null; }

// ═════════════════════════════════════════════════════ SALES ═════════════════════════════════════════════════════════════════════
var INV_COLS = 'id, invoice_number, invoice_date, due_date, accounting_customer_id, total_amount, wave_imported_paid, currency, wave_business_id, wave_status, approval_status, record_status, source, wave_invoice_id, closed_reason, closed_amount, closed_at, release_number, po_so_number, terms, settled_at';
var PAY_COLS = 'id, accounting_invoice_id, amount, payment_date, source, bank_transaction_id, voided, sync_status, memo';
var CLOSE_REVIEW_COLS = 'id, accounting_invoice_id, kind, fee_shown, note, decided_by, decided_at';
function reviewOf(data, inv) { return (data.reviews && data.reviews[inv.id]) || null; }

// the status the accountant reads: open / paid / settled / marked_paid / draft / void (+ overdue on an open invoice)
// marked_paid (was 'written_off' until 13 Dec 2026): closed in the Hub without the full money — nothing was written off (Max 13 Dec).
// review = the invoice's newest invoice_close_reviews row (or none): a test invoice reads as void.
export function invoiceStatus(inv, balance, asOf, review) {
  var rs = String(inv.record_status || 'active');
  if (rs === 'void' || rs === 'cancelled' || rs === 'deleted') { return { status: 'void', overdue: false }; }
  if (rs === 'archived') { return { status: 'archived', overdue: false }; }
  if (inv.wave_status === 'DRAFT') { return { status: 'draft', overdue: false }; }
  if (!isArEligible(inv)) { return { status: 'void', overdue: false }; }
  if (closedKindOf(inv, review) === 'test') { return { status: 'void', overdue: false }; }
  if (balance <= 0.005) { return { status: (isInvoiceClosed(inv) && num(inv.closed_amount) > 0.005) ? 'marked_paid' : 'paid', overdue: false }; }
  if (isInvoiceSettled(inv)) { return { status: 'settled', overdue: false }; }
  var due = d10(inv.due_date) || d10(inv.invoice_date);
  return { status: 'open', overdue: !!(due && asOf && due < asOf) };
}
function agingBucket(days) { return days <= 0 ? 'current' : days <= 30 ? '1_30' : days <= 60 ? '31_60' : days <= 90 ? '61_90' : 'over_90'; }

// KTC's US invoices up to a date (from the window's first day), their payments, customers and customer credits
async function loadKtcSales(w, to) {
  var db = w.db;
  var ir = await selectTolerant(function (cols) {
    return readPaged(function () {
      var q = db.from('accounting_invoices').select(cols).eq('wave_business_id', US_WAVE_BUSINESS_ID).lte('invoice_date', to);
      if (w.floor) { q = q.gte('invoice_date', w.floor); }
      return q.order('invoice_date').order('id');
    });
  }, INV_COLS, ['settled_at']);
  if (ir.error) { return { error: ir.error, capped: ir.capped }; }
  // US only: the KTC US business and not Egyptian pounds (KANDIL EGYPT and EGP invoices never)
  var invs = (ir.rows || []).filter(function (i) { return i.wave_business_id === US_WAVE_BUSINESS_ID && businessOfInvoice(i) === 'US'; });
  var ids = invs.map(function (i) { return i.id; });
  var pr = await readIn(db, 'accounting_invoice_payments', PAY_COLS, 'accounting_invoice_id', ids);
  if (pr.error) { return { error: pr.error }; }
  var cr = await readIn(db, 'accounting_customers', 'id, company_name, contact_name, email, phone, status, record_status', 'id', invs.map(function (i) { return i.accounting_customer_id; }));
  if (cr.error) { return { error: cr.error }; }
  var cc = await db.from('customer_credits').select('id, accounting_customer_id, amount, status, applied_to_invoice_id, source_transaction_id, notes, created_at, wave_business_id').eq('wave_business_id', US_WAVE_BUSINESS_ID);
  if (cc.error && !isMissingDb(cc.error)) { return { error: cc.error }; }
  // why each closed invoice is short (newest review row; table not installed yet = no reviews, the closed reason is shown)
  var rv = await readIn(db, 'invoice_close_reviews', CLOSE_REVIEW_COLS, 'accounting_invoice_id', invs.filter(isInvoiceClosed).map(function (i) { return i.id; }));
  if (rv.error && !isMissingDb(rv.error)) { return { error: rv.error }; }
  var custs = {}; (cr.rows || []).forEach(function (c) { custs[c.id] = c; });
  var payBy = {}; (pr.rows || []).forEach(function (p) { (payBy[p.accounting_invoice_id] = payBy[p.accounting_invoice_id] || []).push(p); });
  var credits = ((cc && cc.data) || []).filter(function (c) { return c.wave_business_id === US_WAVE_BUSINESS_ID && (!w.floor || !c.created_at || d10(c.created_at) >= w.floor) && (!c.created_at || d10(c.created_at) <= to); });
  return { invoices: invs, payBy: payBy, custs: custs, credits: credits, reviews: rv.error ? {} : latestCloseReviews(rv.rows) };
}
function custName(data, inv) { var c = data.custs[inv.accounting_customer_id]; return (c && c.company_name) || 'Customer not named'; }
// paid: Wave's paid figure (the closed part counted separately) + the Hub's dated payments (up to asOf when given)
function invoiceMoney(data, inv, asOf) {
  var hub = 0; var hubAll = 0;
  (data.payBy[inv.id] || []).forEach(function (p) { if (isPaymentVoid(p)) { return; } hubAll += num(p.amount); if (!asOf || !p.payment_date || d10(p.payment_date) <= asOf) { hub += num(p.amount); } });
  var wave = num(inv.wave_imported_paid);
  var total = num(inv.total_amount);
  return { total: r2(total), wave_paid: r2(wavePaidWithoutClosed(inv)), closed: r2(wave - wavePaidWithoutClosed(inv)), hub_paid: r2(hubAll),
    balance: r2(total - wave - hubAll), balance_as_of: r2(total - wave - hub) };
}
function invoiceRow(data, inv, today) {
  var m = invoiceMoney(data, inv, null);
  var review = reviewOf(data, inv);
  var st = invoiceStatus(inv, m.balance, today, review);
  var tag = invoiceClosedTag(inv);
  var kind = closedKindOf(inv, review); var isShort = !!kind && m.closed > 0.005;
  return { id: inv.id, number: inv.invoice_number || '', date: d10(inv.invoice_date), due: d10(inv.due_date), customer_id: inv.accounting_customer_id || null, customer: custName(data, inv),
    currency: inv.currency || 'USD', total: m.total, paid: r2(m.wave_paid + m.hub_paid), closed_amount: m.closed, balance: m.balance > 0 ? m.balance : 0, status: st.status, overdue: st.overdue,
    settled_on: isInvoiceSettled(inv) ? d10(inv.settled_at) : null, closed_reason: tag ? tag.label : null, source: inv.wave_invoice_id || inv.source === 'wave_import' ? 'Wave' : 'Hub',
    release: inv.release_number || null,
    // Not paid: what was never received on a closed invoice, and why (blank on every other invoice). Total = Paid + Not paid + Balance.
    not_paid: isShort ? m.closed : null, closed_kind: kind || null, closed_words: kind ? CLOSED_KIND_WORDS[kind] : null, why: isShort ? closedWhy(inv, review) : null };
}

export async function sales(w, body) {
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!realDate(from) || !realDate(to) || from > to) { return no('Choose a valid period.'); }
  var useFrom = startOf(w, from);
  var notes = []; var wn = windowNote(w, from); if (wn) { notes.push(wn); }
  if (useFrom > to) { return ok({ company: w.company, from: useFrom, to: to, kind: 'none', invoices: [], customers: [], open: [], writeoffs: [], credits: [], notes: ['This period is before the history you may see (from ' + w.floor + ').'] }); }
  if (w.company === 'rtm') {
    return ok({ company: 'rtm', from: useFrom, to: to, kind: 'none', invoices: [], customers: [], open: [], writeoffs: [], credits: [],
      notes: ['RTM keeps no customer invoices in the Hub. Its income is its bank lines (see Transactions).'] });
  }
  if (w.company === 'nextrade') { return nextradeSales(w, useFrom, to, notes); }
  var data = await loadKtcSales(w, to);
  if (data.error) { return data.capped ? no('This period holds too many invoices — choose a shorter period.', 422) : readFail('The invoices'); }
  var today = w.today;
  var invoices = []; var open = []; var writeoffs = []; var byCust = {};
  data.invoices.forEach(function (inv) {
    var row = invoiceRow(data, inv, today);
    var inPeriod = within(inv.invoice_date, useFrom, to);
    if (inPeriod) { invoices.push(row); }
    var m = invoiceMoney(data, inv, to);
    var st = invoiceStatus(inv, m.balance_as_of, to, reviewOf(data, inv));
    var ck = (inv.accounting_customer_id || 'none') + '|' + (inv.currency || 'USD');
    var c = byCust[ck] || (byCust[ck] = { customer_id: inv.accounting_customer_id || null, customer: row.customer, currency: inv.currency || 'USD', invoices: 0, invoiced: 0, open_balance: 0, overdue: 0, settled_balance: 0, last_invoice: null, credit_available: 0 });
    if (inPeriod && st.status !== 'draft' && st.status !== 'void' && st.status !== 'archived') { c.invoices += 1; c.invoiced = r2(c.invoiced + m.total); }
    if (!c.last_invoice || d10(inv.invoice_date) > c.last_invoice) { c.last_invoice = d10(inv.invoice_date); }
    // open balances as of the end of the period — official: a settled invoice stays open in the books (Max 11 Dec 2026), it is marked
    if ((st.status === 'open' || st.status === 'settled') && m.balance_as_of > 0.005) {
      var due = d10(inv.due_date) || d10(inv.invoice_date); var days = daysBetween(due, to);
      open.push({ id: inv.id, number: row.number, date: row.date, due: due, customer_id: row.customer_id, customer: row.customer, currency: row.currency, total: m.total,
        open: m.balance_as_of, days_past_due: days > 0 ? days : 0, bucket: agingBucket(days), settled_in_hub: st.status === 'settled' });
      c.open_balance = r2(c.open_balance + m.balance_as_of);
      if (st.status === 'settled') { c.settled_balance = r2(c.settled_balance + m.balance_as_of); }
      if (days > 0 && st.status === 'open') { c.overdue = r2(c.overdue + m.balance_as_of); }
    }
    // Not paid (the tab was "Write-offs"): marked paid without the full money, or settled inside the Hub — when the invoice or the
    // mark falls in the period. A test invoice is void, never a sale: not listed. Nothing here is booked as a write-off.
    var tag = invoiceClosedTag(inv);
    if (tag && m.closed > 0.005 && row.closed_kind !== 'test' && (inPeriod || within(inv.closed_at, useFrom, to))) {
      writeoffs.push({ id: inv.id, kind: 'closed', closed_kind: row.closed_kind, kind_words: row.closed_words, number: row.number, date: row.date, customer: row.customer, currency: row.currency,
        amount: m.closed, not_paid: m.closed, on: d10(inv.closed_at), reason: row.why || String(inv.closed_reason || '') });
    }
    if (isInvoiceSettled(inv) && m.balance > 0.005 && (inPeriod || within(inv.settled_at, useFrom, to))) {
      writeoffs.push({ id: inv.id, kind: 'settled', number: row.number, date: row.date, customer: row.customer, currency: row.currency, amount: m.balance, on: d10(inv.settled_at),
        not_paid: m.balance, kind_words: 'Settled in the Hub', reason: 'Settled inside the Hub — balance 0 as per settlement. It stays open in the tax reports and the books.' });
    }
  });
  // customer credits (money a customer paid with no invoice to apply it to)
  var credits = data.credits.map(function (cr) {
    var cu = data.custs[cr.accounting_customer_id];
    return { id: cr.id, customer_id: cr.accounting_customer_id || null, customer: (cu && cu.company_name) || 'Customer', amount: r2(cr.amount), status: cr.status || 'open', applied_to_invoice_id: cr.applied_to_invoice_id || null, date: d10(cr.created_at), notes: cr.notes || '' };
  });
  credits.forEach(function (cr) { if (cr.status === 'open' && !cr.applied_to_invoice_id) { var k = (cr.customer_id || 'none') + '|USD'; if (byCust[k]) { byCust[k].credit_available = r2(byCust[k].credit_available + cr.amount); } } });
  var customers = Object.keys(byCust).map(function (k) { return byCust[k]; }).filter(function (c) { return c.invoices > 0 || c.open_balance > 0.005 || c.credit_available > 0.005; })
    .sort(function (a, b) { return b.open_balance - a.open_balance || String(a.customer).localeCompare(String(b.customer)); });
  // settle detail (the agreed amount, the note, who) — the super admin only (invoice-settled.js: never sent to anyone else)
  if (w.superAdmin) {
    var sids = writeoffs.filter(function (x) { return x.kind === 'settled'; }).map(function (x) { return x.id; });
    if (sids.length) {
      var sh = await settleDetailsFor(w.db, sids); // shown only; the settle table is read through invoice-settled.js, never for any total
      if (!sh.error) { var cur = sh.byInvoice; writeoffs.forEach(function (x) { var h = x.kind === 'settled' && cur[x.id]; if (h) { x.settle_amount = r2(h.amount); x.settle_note = h.note || ''; x.settled_by = h.actor_name || ''; } }); }
    }
  }
  invoices.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)); });
  open.sort(function (a, b) { return b.days_past_due - a.days_past_due; });
  notes.push('Invoices of the KTC US business only. Egypt invoices are never shown here.');
  notes.push('Drafts are Wave drafts (never sent). Settled invoices show balance 0 inside the Hub but stay open in the books and the tax reports.');
  notes.push('Marked paid = closed in the Hub without the full money. Not paid shows what was never received and Why says why (for example a bank fee taken from the wire). Nothing is booked as a write-off.');
  return ok({ company: 'ktc', from: useFrom, to: to, as_of: to, kind: 'ktc', invoices: invoices, customers: customers, open: open, writeoffs: writeoffs, credits: credits, notes: notes, settle_detail: w.superAdmin === true });
}

var NT_INV_COLS = 'id, invoice_number, invoice_date, customer, currency, status, subtotal, tax, total, included, source_file, company_id';
async function nextradeSales(w, from, to, notes) {
  var r = await readPaged(function () { return w.db.from('nextrade_sales_invoices').select(NT_INV_COLS).eq('company_id', NEXTRADE_COMPANY_ID).gte('invoice_date', from).lte('invoice_date', to).order('invoice_date').order('id'); });
  if (r.error) { return isMissingDb(r.error) ? ok({ company: 'nextrade', from: from, to: to, kind: 'nextrade', invoices: [], customers: [], open: [], writeoffs: [], credits: [], notes: ['Nextrade’s invoices are not loaded in the Hub yet.'] }) : readFail('The Nextrade invoices'); }
  var byCust = {};
  var invoices = (r.rows || []).filter(function (i) { return i.company_id === NEXTRADE_COMPANY_ID; }).map(function (i) {
    var k = nkey(i.customer) + '|' + (i.currency || 'USD');
    var c = byCust[k] || (byCust[k] = { customer_id: null, customer: i.customer || 'Customer not named', currency: i.currency || 'USD', invoices: 0, invoiced: 0, open_balance: null, overdue: null, settled_balance: 0, last_invoice: null, credit_available: 0 });
    c.invoices += 1; c.invoiced = r2(c.invoiced + num(i.total)); if (!c.last_invoice || d10(i.invoice_date) > c.last_invoice) { c.last_invoice = d10(i.invoice_date); }
    return { id: i.id, number: i.invoice_number || '', date: d10(i.invoice_date), due: null, customer_id: null, customer: i.customer || 'Customer not named', currency: i.currency || 'USD',
      total: r2(i.total), paid: null, balance: null, status: String(i.status || '').toUpperCase() === 'POSTED' ? 'posted' : String(i.status || '').toLowerCase(), overdue: false,
      in_books: i.included === true, source: 'Wave (imported)' };
  });
  invoices.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  notes.push('Nextrade’s invoices are imported from its Wave. Their payments are Nextrade’s bank lines (see Transactions), so balances are not kept here. “In the books” = counted in the Hub reports (from 1 Jun 2026).');
  return ok({ company: 'nextrade', from: from, to: to, as_of: to, kind: 'nextrade', invoices: invoices, customers: Object.keys(byCust).map(function (k) { return byCust[k]; }), open: [], writeoffs: [], credits: [], notes: notes });
}

export async function salesInvoice(w, body) {
  var id = String(body.id || '');
  if (!isUuid(id)) { return no('Pick one invoice.'); }
  if (w.company === 'rtm') { return no('That invoice is not an RTM invoice you can see.', 404); }
  if (w.company === 'nextrade') {
    var nr = await w.db.from('nextrade_sales_invoices').select(NT_INV_COLS + ', line_items').eq('id', id).eq('company_id', NEXTRADE_COMPANY_ID).maybeSingle();
    if (nr.error) { return readFail('The invoice'); }
    var n = nr.data;
    if (!n || n.company_id !== NEXTRADE_COMPANY_ID || (w.floor && d10(n.invoice_date) < w.floor)) { return no('That invoice is not a Nextrade invoice you can see.', 404); }
    var items = Array.isArray(n.line_items) ? n.line_items : [];
    return ok({ company: 'nextrade', invoice: { id: n.id, number: n.invoice_number, date: d10(n.invoice_date), customer: n.customer, currency: n.currency || 'USD', status: n.status, subtotal: r2(n.subtotal), tax: r2(n.tax), total: r2(n.total), in_books: n.included === true, source_file: n.source_file || '' },
      items: items.map(function (x) { return { description: String((x && (x.description || x.product || x.name)) || ''), quantity: num(x && (x.quantity || x.qty)), unit_price: r2(x && (x.unit_price || x.price)), amount: r2(x && (x.amount || x.total || x.line_total)) }; }),
      payments: [], credits: [], note: 'Nextrade’s payments are its bank lines (see Transactions).' });
  }
  var ir = await selectTolerant(function (cols) { return w.db.from('accounting_invoices').select(cols + ', notes').eq('id', id).eq('wave_business_id', US_WAVE_BUSINESS_ID).maybeSingle(); }, INV_COLS, ['settled_at']);
  if (ir.error) { return readFail('The invoice'); }
  var inv = ir.data;
  // another business (KANDIL EGYPT), Egyptian pounds, or before the history window → "not found", never named
  if (!inv || inv.wave_business_id !== US_WAVE_BUSINESS_ID || businessOfInvoice(inv) !== 'US' || (w.floor && d10(inv.invoice_date) < w.floor)) { return no('That invoice is not a KTC invoice you can see.', 404); }
  var it = await w.db.from('accounting_invoice_items').select('id, description, quantity, unit_price, line_total, sku, sort_order, wave_product_name').eq('invoice_id', id).order('sort_order');
  if (it.error) { return readFail('The invoice lines'); }
  var pr = await w.db.from('accounting_invoice_payments').select(PAY_COLS).eq('accounting_invoice_id', id).order('payment_date');
  if (pr.error) { return readFail('The payments'); }
  var cu = inv.accounting_customer_id ? await w.db.from('accounting_customers').select('id, company_name, contact_name, email, phone').eq('id', inv.accounting_customer_id).maybeSingle() : { data: null };
  var cc = await w.db.from('customer_credits').select('id, amount, status, applied_to_invoice_id, notes, created_at, wave_business_id').eq('applied_to_invoice_id', id);
  var data = { payBy: {}, custs: {}, reviews: {} }; data.payBy[id] = pr.data || []; if (cu && cu.data) { data.custs[cu.data.id] = cu.data; }
  if (isInvoiceClosed(inv)) {
    var rv1 = await readIn(w.db, 'invoice_close_reviews', CLOSE_REVIEW_COLS, 'accounting_invoice_id', [id]);
    if (rv1.error && !isMissingDb(rv1.error)) { return readFail('Why the invoice is short'); }
    data.reviews = rv1.error ? {} : latestCloseReviews(rv1.rows);
  }
  var row = invoiceRow(data, inv, w.today);
  // the bank lines the payments came from (date and account ••last4; a private account stays "Private account")
  var lineIds = (pr.data || []).map(function (p) { return p.bank_transaction_id; }).filter(isUuid);
  var lines = await readIn(w.db, 'bank_transactions', 'id, date, account_id, amount_abs, direction, name, wave_business_id', 'id', lineIds);
  var lineBy = {}; (lines.rows || []).forEach(function (l) { lineBy[l.id] = l; });
  var labs = await accountLabels(w.db, (lines.rows || []).map(function (l) { return l.account_id; }), w.privateAll);
  var labels = labs.labels || {};
  var payments = (pr.data || []).map(function (p) {
    var l = lineBy[p.bank_transaction_id];
    return { id: p.id, date: d10(p.payment_date), amount: r2(p.amount), source: p.source === 'plaid_match' ? 'Bank match' : p.source === 'manual_payment' ? 'Recorded by hand' : p.source === 'customer_credit' ? 'Customer credit' : (p.source || 'Payment'),
      voided: isPaymentVoid(p), memo: p.memo || '', bank_line: l ? { date: d10(l.date), account: labels[l.account_id] || 'Bank account', amount: r2(l.amount_abs) } : null };
  });
  var m = invoiceMoney(data, inv, null);
  var settle = null;
  if (isInvoiceSettled(inv)) {
    settle = { on: d10(inv.settled_at), words: 'Settled inside the Hub — balance 0 as per settlement. It stays open in the books and the tax reports.' };
    if (w.superAdmin) {
      var sh = await settleDetailsFor(w.db, [id]);
      var curS = sh.error ? null : sh.byInvoice[id];
      if (curS) { settle.amount = r2(curS.amount); settle.note = curS.note || ''; settle.by = curS.actor_name || ''; }
    }
  }
  return ok({ company: 'ktc', invoice: Object.assign(row, { terms: inv.terms || '', notes: inv.notes || '', po: inv.po_so_number || '', wave_paid: m.wave_paid, hub_paid: m.hub_paid,
      wave_status: inv.wave_status || null, approval_status: inv.approval_status || null, record_status: inv.record_status || 'active', closed_on: d10(inv.closed_at) }),
    customer: cu && cu.data ? { id: cu.data.id, name: cu.data.company_name, contact: cu.data.contact_name || '', email: cu.data.email || '', phone: cu.data.phone || '' } : null,
    items: (it.data || []).map(function (x) { return { description: x.description || x.wave_product_name || '', sku: x.sku || '', quantity: num(x.quantity), unit_price: r2(x.unit_price), amount: r2(x.line_total) }; }),
    payments: payments, credits: ((cc && cc.data) || []).filter(function (c) { return c.wave_business_id === US_WAVE_BUSINESS_ID; }).map(function (c) { return { id: c.id, amount: r2(c.amount), status: c.status, date: d10(c.created_at), notes: c.notes || '' }; }),
    settled: settle });
}

// One customer's statement for a period: opening balance, every invoice / payment / closed / settled line, running balance (one currency)
export async function salesStatement(w, body) {
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!realDate(from) || !realDate(to) || from > to) { return no('Choose a valid period.'); }
  var useFrom = startOf(w, from);
  if (w.company !== 'ktc') {
    if (w.company === 'rtm') { return no('RTM keeps no customer invoices in the Hub.', 404); }
    var name = String(body.customer || '').trim();
    if (!name) { return no('Pick a customer.'); }
    var nr = await readPaged(function () { return w.db.from('nextrade_sales_invoices').select(NT_INV_COLS).eq('company_id', NEXTRADE_COMPANY_ID).lte('invoice_date', to).order('invoice_date').order('id'); });
    if (nr.error) { return readFail('The Nextrade invoices'); }
    var ntAll = (nr.rows || []).filter(function (i) { return i.company_id === NEXTRADE_COMPANY_ID && nkey(i.customer) === nkey(name) && (!w.floor || d10(i.invoice_date) >= w.floor); });
    if (!ntAll.length) { return no('That customer has no Nextrade invoices you can see.', 404); }
    var ntCur = []; ntAll.forEach(function (i) { var c = i.currency || 'USD'; if (ntCur.indexOf(c) < 0) { ntCur.push(c); } });
    var ntC = ntCur.indexOf(String(body.currency || '')) >= 0 ? String(body.currency) : (ntCur.indexOf('USD') >= 0 ? 'USD' : ntCur[0]);
    var ev = ntAll.filter(function (i) { return (i.currency || 'USD') === ntC && d10(i.invoice_date) >= useFrom; })
      .map(function (i) { return { date: d10(i.invoice_date), type: 'Invoice', ref: i.invoice_number || '', description: 'Invoice (from Wave)', debit: r2(i.total), credit: 0 }; });
    var run0 = 0; ev.forEach(function (e) { run0 = r2(run0 + e.debit - e.credit); e.balance = run0; });
    return ok({ company: 'nextrade', customer: name, currency: ntC, currencies: ntCur, from: useFrom, to: to, opening: 0, lines: ev, closing: run0,
      note: 'Nextrade’s payments are its bank lines, so this statement lists the invoices only.' });
  }
  var cid = String(body.customer_id || '');
  if (!isUuid(cid)) { return no('Pick a customer.'); }
  var data = await loadKtcSales(w, to);
  if (data.error) { return data.capped ? no('This period holds too many invoices — choose a shorter period.', 422) : readFail('The invoices'); }
  var mine = data.invoices.filter(function (i) { return i.accounting_customer_id === cid; });
  if (!mine.length || !data.custs[cid]) { return no('That customer has no KTC invoices you can see.', 404); }
  var currencies = []; mine.forEach(function (i) { var c = i.currency || 'USD'; if (currencies.indexOf(c) < 0) { currencies.push(c); } });
  var currency = currencies.indexOf(String(body.currency || '')) >= 0 ? String(body.currency) : (currencies.indexOf('USD') >= 0 ? 'USD' : currencies[0]);
  var events = [];
  mine.filter(function (i) { return (i.currency || 'USD') === currency && isArEligible(i) && i.wave_status !== 'DRAFT' && closedKindOf(i, reviewOf(data, i)) !== 'test'; }).forEach(function (i) {
    var m = invoiceMoney(data, i, null); var ref = i.invoice_number || '';
    events.push({ date: d10(i.invoice_date), type: 'Invoice', ref: ref, description: 'Invoice', debit: m.total, credit: 0 });
    if (m.wave_paid > 0.005) { events.push({ date: d10(i.invoice_date), type: 'Payment', ref: ref, description: 'Paid (recorded in Wave)', debit: 0, credit: m.wave_paid }); }
    var tag = invoiceClosedTag(i);
    if (tag && m.closed > 0.005) { var ck = closedKindOf(i, reviewOf(data, i)); events.push({ date: d10(i.invoice_date), type: 'Marked paid', ref: ref, description: CLOSED_KIND_WORDS[ck] + '. ' + closedWhy(i, reviewOf(data, i)) + ' (no payment recorded)', debit: 0, credit: m.closed }); }
    (data.payBy[i.id] || []).forEach(function (p) {
      if (isPaymentVoid(p)) { return; }
      var pd = d10(p.payment_date) || d10(i.invoice_date); if (pd > to || (w.floor && pd < w.floor)) { return; }
      events.push({ date: pd, type: 'Payment', ref: ref, description: p.source === 'plaid_match' ? 'Payment (bank)' : p.source === 'customer_credit' ? 'Customer credit applied' : 'Payment', debit: 0, credit: r2(p.amount) });
    });
    if (isInvoiceSettled(i) && m.balance > 0.005 && d10(i.settled_at) <= to) { events.push({ date: d10(i.settled_at), type: 'Settled', ref: ref, description: 'Settled — nothing more due (balance 0 as per settlement)', debit: 0, credit: m.balance }); }
  });
  events.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || (a.type === 'Invoice' ? -1 : 1); });
  var opening = 0; var lines = [];
  events.forEach(function (e) { if (e.date < useFrom) { opening = r2(opening + e.debit - e.credit); } else if (e.date <= to) { lines.push(e); } });
  var run = opening; lines.forEach(function (e) { run = r2(run + e.debit - e.credit); e.balance = run; });
  return ok({ company: 'ktc', customer_id: cid, customer: data.custs[cid].company_name || 'Customer', currency: currency, currencies: currencies, from: useFrom, to: to, opening: opening, lines: lines, closing: run,
    note: 'The customer statement shows a settled invoice as nothing more due (as the customer sees it); the books keep it open.' });
}

// ═════════════════════════════════════════════════════ PURCHASES ═════════════════════════════════════════════════════════════════
var BILL_COLS = 'id, vendor_name, bill_number, bill_date, due_date, currency, total_amount, category, record_status, wave_business_id, attachment_path, validation_status, validation_attachment_path, paid_via, release_number, bill_type, deleted_at, notes';
var BILL_PAY_COLS = 'id, bill_id, amount, paid_date, bank_transaction_id, method, voided';
function billStatus(b, paid, today) {
  var rs = String(b.record_status || 'active');
  if (rs !== 'active') { return { status: 'void', overdue: false }; }
  var total = num(b.total_amount);
  if (total - paid <= 0.005) { return { status: 'paid', overdue: false }; }
  var due = d10(b.due_date) || d10(b.bill_date);
  return { status: paid > 0.005 ? 'partial' : 'open', overdue: !!(due && today && due < today) };
}
async function loadKtcPurchases(w, to) {
  var db = w.db;
  var br = await readPaged(function () {
    var q = db.from('vendor_bills').select(BILL_COLS).eq('wave_business_id', US_WAVE_BUSINESS_ID).is('deleted_at', null).lte('bill_date', to);
    if (w.floor) { q = q.gte('bill_date', w.floor); }
    return q.order('bill_date').order('id');
  });
  if (br.error) { return { error: br.error, capped: br.capped }; }
  var bills = (br.rows || []).filter(function (b) { return b.wave_business_id === US_WAVE_BUSINESS_ID && !b.deleted_at; });
  var pr = await readIn(db, 'vendor_bill_payments', BILL_PAY_COLS, 'bill_id', bills.map(function (b) { return b.id; }));
  if (pr.error) { return { error: pr.error }; }
  var cr = await db.from('vendor_credits').select('id, vendor_name, credit_number, credit_date, currency, total_amount, category, reason, attachment_path, record_status, void_reason, voided_at, wave_business_id').eq('wave_business_id', US_WAVE_BUSINESS_ID).lte('credit_date', to);
  if (cr.error && !isMissingDb(cr.error)) { return { error: cr.error }; }
  var cats = await db.from('expense_categories').select('key, label');
  var catLabel = {}; ((cats && cats.data) || []).forEach(function (c) { catLabel[c.key] = c.label; });
  var payBy = {}; (pr.rows || []).forEach(function (p) { (payBy[p.bill_id] = payBy[p.bill_id] || []).push(p); });
  var credits = ((cr && cr.data) || []).filter(function (c) { return c.wave_business_id === US_WAVE_BUSINESS_ID && (!w.floor || d10(c.credit_date) >= w.floor); });
  return { bills: bills, payBy: payBy, payments: pr.rows || [], credits: credits, catLabel: catLabel };
}
function billPaid(data, b, asOf) { var s = 0; (data.payBy[b.id] || []).forEach(function (p) { if (p.voided === true) { return; } if (!asOf || !p.paid_date || d10(p.paid_date) <= asOf) { s += num(p.amount); } }); return r2(s); }
function billRow(data, b, today) {
  var paid = billPaid(data, b, null); var st = billStatus(b, paid, today);
  return { id: b.id, number: b.bill_number || '', vendor: b.vendor_name || 'Vendor not named', date: d10(b.bill_date), due: d10(b.due_date), currency: b.currency || 'USD', total: r2(b.total_amount),
    paid: paid, balance: st.status === 'void' ? 0 : Math.max(0, r2(num(b.total_amount) - paid)), status: st.status, overdue: st.overdue, category: b.category ? (data.catLabel[b.category] || b.category) : null,
    validated: b.validation_status || null, has_document: !!(b.attachment_path || b.validation_attachment_path), release: b.release_number || null };
}
// payment rows → with the bank account ••last4 and the wire package that paid them
async function paymentRows(w, data, pays) {
  var lineIds = pays.map(function (p) { return p.bank_transaction_id; }).filter(isUuid);
  var lr = await readIn(w.db, 'bank_transactions', 'id, date, account_id, amount_abs, wave_business_id', 'id', lineIds);
  if (lr.error) { return { error: lr.error }; }
  var lineBy = {}; (lr.rows || []).forEach(function (l) { lineBy[l.id] = l; });
  var lab = await accountLabels(w.db, (lr.rows || []).map(function (l) { return l.account_id; }), w.privateAll);
  if (lab.error) { return { error: lab.error }; }
  var wl = await readIn(w.db, 'wire_package_lines', 'id, package_id, bill_id, payment_id, amount', 'payment_id', pays.map(function (p) { return p.id; }));
  var pkgOf = {}; ((wl && wl.rows) || []).forEach(function (x) { if (x.payment_id) { pkgOf[x.payment_id] = x.package_id; } });
  var pk = await readIn(w.db, 'wire_packages', 'id, seq, status, sent_date, payee_name, approved_total, bank_transaction_id', 'id', Object.keys(pkgOf).map(function (k) { return pkgOf[k]; }));
  var pkgBy = {}; ((pk && pk.rows) || []).forEach(function (x) { pkgBy[x.id] = x; });
  var billBy = {}; data.bills.forEach(function (b) { billBy[b.id] = b; });
  return { rows: pays.map(function (p) {
    var b = billBy[p.bill_id] || {}; var l = lineBy[p.bank_transaction_id]; var pkg = pkgBy[pkgOf[p.id]];
    return { id: p.id, date: d10(p.paid_date), amount: r2(p.amount), bill_id: p.bill_id, bill: b.bill_number || '', vendor: b.vendor_name || '', method: p.method === 'wire' ? 'Wire' : p.method === 'rtm' ? 'Paid through RTM' : p.method === 'historical_reconciliation' ? 'Matched from history' : (p.method || 'Payment'),
      account: l ? (lab.labels[l.account_id] || 'Bank account') : null, bank_date: l ? d10(l.date) : null, wire: pkg ? { number: 'Wire #' + pkg.seq, status: pkg.status, sent: d10(pkg.sent_date), payee: pkg.payee_name || '' } : null, voided: p.voided === true };
  }) };
}

export async function purchases(w, body) {
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!realDate(from) || !realDate(to) || from > to) { return no('Choose a valid period.'); }
  var useFrom = startOf(w, from);
  var notes = []; var wn = windowNote(w, from); if (wn) { notes.push(wn); }
  var empty = { company: w.company, from: useFrom, to: to, as_of: to, kind: 'none', bills: [], vendors: [], payments: [], credits: [], payroll_hidden: w.payroll !== true };
  if (useFrom > to) { return ok(Object.assign(empty, { notes: ['This period is before the history you may see (from ' + w.floor + ').'] })); }
  if (w.company !== 'ktc') {
    return ok(Object.assign(empty, { notes: [SHORT[w.company] + ' keeps a cash book: its costs are its bank lines with their categories (see Transactions). ' +
      (w.company === 'nextrade' ? 'Nextrade costs charged on to KTC appear as KTC bills.' : 'RTM keeps no vendor bills in the Hub.')] }));
  }
  var data = await loadKtcPurchases(w, to);
  if (data.error) { return data.capped ? no('This period holds too many bills — choose a shorter period.', 422) : readFail('The bills'); }
  var today = w.today; var bills = []; var byVendor = {};
  data.bills.forEach(function (b) {
    var row = billRow(data, b, today);
    if (within(b.bill_date, useFrom, to)) { bills.push(row); }
    var k = nkey(b.vendor_name) + '|' + (b.currency || 'USD');
    var v = byVendor[k] || (byVendor[k] = { vendor: b.vendor_name || 'Vendor not named', currency: b.currency || 'USD', bills: 0, billed: 0, paid: 0, open_balance: 0, overdue: 0, credits: 0, last_bill: null });
    if (row.status === 'void') { return; }
    if (within(b.bill_date, useFrom, to)) { v.bills += 1; v.billed = r2(v.billed + row.total); }
    var paidTo = billPaid(data, b, to); var openTo = Math.max(0, r2(num(b.total_amount) - paidTo));
    v.open_balance = r2(v.open_balance + openTo);
    var due = d10(b.due_date) || d10(b.bill_date); if (openTo > 0.005 && due < to) { v.overdue = r2(v.overdue + openTo); }
    if (!v.last_bill || d10(b.bill_date) > v.last_bill) { v.last_bill = d10(b.bill_date); }
  });
  data.payments.forEach(function (p) { if (p.voided === true || !within(p.paid_date, useFrom, to)) { return; } var b = data.bills.filter(function (x) { return x.id === p.bill_id; })[0]; if (!b) { return; } var k = nkey(b.vendor_name) + '|' + (b.currency || 'USD'); if (byVendor[k]) { byVendor[k].paid = r2(byVendor[k].paid + num(p.amount)); } });
  var credits = data.credits.map(function (c) {
    var k = nkey(c.vendor_name) + '|' + (c.currency || 'USD');
    // credits up to the end of the period lower what is owed (the vendor statement counts them the same way)
    if (String(c.record_status || 'active') === 'active') { var v = byVendor[k] || (byVendor[k] = { vendor: c.vendor_name || 'Vendor', currency: c.currency || 'USD', bills: 0, billed: 0, paid: 0, open_balance: 0, overdue: 0, credits: 0, last_bill: null }); v.credits = r2(v.credits + num(c.total_amount)); v.open_balance = r2(v.open_balance - num(c.total_amount)); }
    return { id: c.id, number: c.credit_number || '', vendor: c.vendor_name || '', date: d10(c.credit_date), currency: c.currency || 'USD', amount: r2(c.total_amount), category: c.category ? (data.catLabel[c.category] || c.category) : null,
      reason: c.reason || '', status: String(c.record_status || 'active') === 'active' ? 'active' : 'void', void_reason: c.void_reason || '', has_document: !!c.attachment_path };
  }).filter(function (c) { return within(c.date, useFrom, to); });
  var periodPays = data.payments.filter(function (p) { return within(p.paid_date, useFrom, to); });
  var pr = await paymentRows(w, data, periodPays);
  if (pr.error) { return readFail('The payments'); }
  var vendors = Object.keys(byVendor).map(function (k) { return byVendor[k]; }).filter(function (v) { return v.bills > 0 || v.open_balance > 0.005 || v.paid > 0.005 || v.credits > 0.005; })
    .sort(function (a, b) { return b.open_balance - a.open_balance || String(a.vendor).localeCompare(String(b.vendor)); });
  bills.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  var payments = pr.rows.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  notes.push('Bills of the KTC US business. Vendor balances are as of ' + to + ': open bills less vendor credits (a minus balance = the vendor owes KTC). The Credits column counts every credit up to that day; the Vendor credits list shows the period.');
  if (w.payroll !== true) { notes.push('Payroll bills and their payments are not shown to you (the super admin and the accountants see them).'); }
  return ok({ company: 'ktc', from: useFrom, to: to, as_of: to, kind: 'ktc', bills: bills, vendors: vendors, payments: payments, credits: credits, payroll_hidden: w.payroll !== true, notes: notes });
}

export async function purchaseBill(w, body) {
  var id = String(body.id || '');
  if (!isUuid(id)) { return no('Pick one bill.'); }
  if (w.company !== 'ktc') { return no('That bill is not a ' + SHORT[w.company] + ' bill you can see.', 404); }
  var br = await w.db.from('vendor_bills').select(BILL_COLS).eq('id', id).eq('wave_business_id', US_WAVE_BUSINESS_ID).maybeSingle();
  if (br.error) { return readFail('The bill'); }
  var b = br.data;
  if (!b || b.wave_business_id !== US_WAVE_BUSINESS_ID || b.deleted_at || (w.floor && d10(b.bill_date) < w.floor)) { return no('That bill is not a KTC bill you can see.', 404); }
  var lr = await w.db.from('vendor_bill_lines').select('id, line_no, line_kind, description, qty, unit, unit_price, amount').eq('bill_id', id).order('line_no');
  if (lr.error) { return readFail('The bill lines'); }
  var pr = await w.db.from('vendor_bill_payments').select(BILL_PAY_COLS).eq('bill_id', id).order('paid_date');
  if (pr.error) { return readFail('The payments'); }
  var ev = await w.db.from('vendor_bill_events').select('id, kind, actor_id, details, created_at').eq('bill_id', id).order('created_at');
  var cats = await w.db.from('expense_categories').select('key, label');
  var data = { bills: [b], payBy: {}, catLabel: {} }; data.payBy[id] = pr.data || [];
  ((cats && cats.data) || []).forEach(function (c) { data.catLabel[c.key] = c.label; });
  var pays = await paymentRows(w, data, pr.data || []);
  if (pays.error) { return readFail('The payments'); }
  var evRows = (ev && !ev.error && ev.data) || [];
  var names = await peopleNames(w.db, evRows.map(function (e) { return e.actor_id; }));
  var row = billRow(data, b, w.today);
  return ok({ company: 'ktc', bill: Object.assign(row, { notes: b.notes || '', paid_via: b.paid_via || null, bill_type: b.bill_type || null }),
    lines: (lr.data || []).map(function (l) { return { no: l.line_no, kind: l.line_kind || '', description: l.description || '', quantity: l.qty === null || l.qty === undefined ? null : num(l.qty), unit: l.unit || '', unit_price: l.unit_price === null || l.unit_price === undefined ? null : r2(l.unit_price), amount: r2(l.amount) }; }),
    payments: pays.rows,
    history: evRows.map(function (e) { return { at: e.created_at, what: String(e.kind || '').replace(/_/g, ' '), who: e.actor_id ? (names[e.actor_id] || 'Someone') : 'The Hub (automatic)' }; }),
    documents: [b.attachment_path ? { kind: 'bill', id: b.id, which: 'main', name: docName(b.attachment_path), type: docKind(b.attachment_path), label: 'The bill' } : null,
      b.validation_attachment_path ? { kind: 'bill', id: b.id, which: 'validation', name: docName(b.validation_attachment_path), type: docKind(b.validation_attachment_path), label: 'Validation file' } : null].filter(Boolean) });
}

export async function vendorStatement(w, body) {
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!realDate(from) || !realDate(to) || from > to) { return no('Choose a valid period.'); }
  var vendor = String(body.vendor || '').trim();
  if (!vendor) { return no('Pick a vendor.'); }
  if (w.company !== 'ktc') { return no(SHORT[w.company] + ' keeps no vendor bills in the Hub.', 404); }
  var useFrom = startOf(w, from);
  var data = await loadKtcPurchases(w, to);
  if (data.error) { return data.capped ? no('This period holds too many bills — choose a shorter period.', 422) : readFail('The bills'); }
  var mine = data.bills.filter(function (b) { return nkey(b.vendor_name) === nkey(vendor) && String(b.record_status || 'active') === 'active'; });
  var creds = data.credits.filter(function (c) { return nkey(c.vendor_name) === nkey(vendor) && String(c.record_status || 'active') === 'active'; });
  if (!mine.length && !creds.length) { return no('That vendor has no KTC bills you can see.', 404); }
  var currencies = []; mine.concat(creds).forEach(function (x) { var c = x.currency || 'USD'; if (currencies.indexOf(c) < 0) { currencies.push(c); } });
  var currency = currencies.indexOf(String(body.currency || '')) >= 0 ? String(body.currency) : (currencies.indexOf('USD') >= 0 ? 'USD' : currencies[0]);
  var events = [];
  mine.filter(function (b) { return (b.currency || 'USD') === currency; }).forEach(function (b) {
    events.push({ date: d10(b.bill_date), type: 'Bill', ref: b.bill_number || '', description: 'Bill' + (b.category ? ' — ' + (data.catLabel[b.category] || b.category) : ''), billed: r2(b.total_amount), paid: 0 });
    (data.payBy[b.id] || []).forEach(function (p) { if (p.voided === true || !p.paid_date || d10(p.paid_date) > to || (w.floor && d10(p.paid_date) < w.floor)) { return; } events.push({ date: d10(p.paid_date), type: 'Payment', ref: b.bill_number || '', description: p.method === 'wire' ? 'Paid by wire' : p.method === 'rtm' ? 'Paid through RTM' : 'Payment', billed: 0, paid: r2(p.amount) }); });
  });
  creds.filter(function (c) { return (c.currency || 'USD') === currency; }).forEach(function (c) { events.push({ date: d10(c.credit_date), type: 'Credit', ref: c.credit_number || '', description: 'Vendor credit' + (c.reason ? ' — ' + c.reason : ''), billed: 0, paid: r2(c.total_amount) }); });
  events.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || (a.type === 'Bill' ? -1 : 1); });
  var opening = 0; var lines = [];
  events.forEach(function (e) { if (e.date < useFrom) { opening = r2(opening + e.billed - e.paid); } else if (e.date <= to) { lines.push(e); } });
  var run = opening; lines.forEach(function (e) { run = r2(run + e.billed - e.paid); e.balance = run; });
  return ok({ company: 'ktc', vendor: mine.length ? mine[0].vendor_name : creds[0].vendor_name, currency: currency, currencies: currencies, from: useFrom, to: to, opening: opening, lines: lines, closing: run,
    note: 'Balance = what KTC owes this vendor (bills less payments and credits).' + (w.payroll !== true ? ' Payroll bills are not shown to you.' : '') });
}

// ═════════════════════════════════════════════════════ JOURNAL ENTRIES ═══════════════════════════════════════════════════════════
// KTC: the ledger's own journal steps (sql/v55-83-SL-journal-entries.sql): the same entries the Journal entries screen shows and approves.
// Nextrade / RTM: their own entries on their categories (sql/accounting-portal-journal.sql, the super admin runs it); until then
// "Database step not installed yet". The two-person rule is in the database too: whoever approves or rejects is never the writer.
function centsOf(v) { var raw = String(v === null || v === undefined ? '' : v).replace(/[$,\s]/g, ''); if (raw === '') { return 0; } if (!/^\d+(\.\d{1,2})?$/.test(raw)) { return null; } return Math.round(Number(raw) * 100); }
function isPayrollName(s) { return PAYROLL_RE.test(String(s || '')); }
async function companyCategories(db, cid) {
  var r = await db.from('company_categories').select('key, label, kind, is_payroll, active, company_id').eq('company_id', cid).order('label');
  if (r.error) { return { error: r.error }; }
  return { rows: (r.data || []).filter(function (c) { return c.company_id === cid; }) };
}
async function journalRead(w) {
  if (w.company === 'ktc') {
    var l = await w.db.rpc('clickbooks_us_mj_list');
    if (l.error) { return isMissingDb(l.error) ? { installed: false } : { error: l.error }; }
    var a = await w.db.rpc('clickbooks_us_mj_accounts');
    var accounts = (a && !a.error && Array.isArray(a.data) ? a.data : []).map(function (x) { return { id: x.id, code: x.code || '', name: x.name || '', type: x.type || '', payroll: isPayrollName(x.name) }; });
    return { installed: true, entries: Array.isArray(l.data) ? l.data : [], accounts: accounts };
  }
  var cid = PORTAL_COMPANY_IDS[w.company];
  var r = await w.db.rpc('hub_company_journal_list', { p_company: cid });
  if (r.error) { return isMissingDb(r.error) ? { installed: false } : { error: r.error }; }
  var cats = await companyCategories(w.db, cid);
  if (cats.error) { return { error: cats.error }; }
  var accounts2 = cats.rows.filter(function (c) { return c.active !== false; }).map(function (c) { return { id: c.key, code: '', name: c.label || c.key, type: c.kind || '', payroll: c.is_payroll === true || isPayrollName(c.label) }; });
  var entries = (Array.isArray(r.data) ? r.data : []).filter(function (e) { return !e.company_id || e.company_id === cid; });
  return { installed: true, entries: entries, accounts: accounts2 };
}
function entryOut(w, e) {
  var lines = Array.isArray(e.lines) ? e.lines : [];
  var dr = 0; var cr = 0; lines.forEach(function (x) { dr += Math.round(num(x.debit) * 100); cr += Math.round(num(x.credit) * 100); });
  return { id: e.id, label: e.label || '', date: d10(e.date), description: e.description || '', status: e.status === 'pending' ? 'waiting' : e.status, total: r2(e.total),
    written_by: e.created_by_name || 'Someone', written_at: e.created_at || null, mine: !!(w.authUserId && e.created_by === w.authUserId),
    decided_by: e.decided_by_name || null, decided_at: e.decided_at || null, note: e.decide_note || null, reverses: e.reverses || null, reversed_by: e.reversed_by || null,
    lines: lines.map(function (x) { return { account: (x.code ? x.code + ' ' : '') + (x.name || x.account_id || x.category_key || ''), debit: r2(x.debit), credit: r2(x.credit), memo: x.memo || '' }; }),
    debits: r2(dr / 100), credits: r2(cr / 100), balanced: dr === cr };
}
function entryTouchesPayroll(e) { return (Array.isArray(e.lines) ? e.lines : []).some(function (x) { return isPayrollName(x.name) || x.is_payroll === true; }); }

export async function journalList(w, body) {
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!realDate(from) || !realDate(to) || from > to) { return no('Choose a valid period.'); }
  var useFrom = startOf(w, from);
  var jr = await journalRead(w);
  if (jr.error) { return readFail('The journal entries'); }
  var canWrite = !!(w.scope && w.scope.journal === true);
  if (!jr.installed) {
    return ok({ company: w.company, installed: false, from: useFrom, to: to, entries: [], accounts: [], can_write: false, can_approve: false,
      message: w.company === 'ktc' ? 'The ledger’s journal entries are not installed yet (sql/v55-83-SL-journal-entries.sql).' : 'Database step not installed yet (sql/accounting-portal-journal.sql — the super admin runs it). ' + SHORT[w.company] + ' journal entries open once it is.' });
  }
  var payLeft = 0;
  var entries = jr.entries.filter(function (e) {
    var dt = d10(e.date);
    if (w.floor && dt < w.floor) { return false; }
    if (e.status !== 'pending' && !(dt >= useFrom && dt <= to)) { return false; } // waiting entries always show
    if (w.payroll !== true && entryTouchesPayroll(e)) { payLeft++; return false; }
    return true;
  }).map(function (e) { return entryOut(w, e); });
  var accounts = jr.accounts.filter(function (a) { return w.superAdmin || !a.payroll; });
  // writing needs the one-entry-per-submission step (sql/accounting-portal-journal.sql) for every company, KTC included
  var writeNote = null;
  if (canWrite) {
    if (!w.authUserId) { canWrite = false; writeNote = 'Your sign-in could not be verified — sign in again to write an entry.'; }
    else { var pr = await w.raw.rpc('hub_portal_journal_submission', { p_request_id: '00000000-0000-4000-8000-000000000000', p_actor: w.authUserId });
      if (pr.error) { canWrite = false; writeNote = isMissingDb(pr.error) ? 'Writing entries opens once the database step is installed (sql/accounting-portal-journal.sql — the super admin runs it).' : 'Writing entries is not available right now — try again in a minute.'; } }
  }
  var cap = w.company === 'ktc' ? 200 : 500;
  return ok({ company: w.company, installed: true, from: useFrom, to: to, entries: entries, accounts: canWrite ? accounts : [], can_write: canWrite, write_note: writeNote, can_approve: w.canApproveJournals === true,
    payroll_left_out: payLeft, list_cut: jr.entries.length >= cap ? 'The ledger lists its newest ' + cap + ' entries — an older entry is not in this list.' : null, rules: 'An entry needs at least two lines; debits must equal credits. It waits for a different person’s approval before it is in the books. Bank accounts and the receivable / payable / transfer control accounts are kept by the system and cannot be used.' +
      (w.superAdmin ? '' : ' Payroll accounts are used by the super admin only.') });
}

// Every Save carries the form's submission number (request_id, made once per form). The database keeps number → entry: the same number
// again with the same entry returns the entry already made (a lost answer, a double click) — never a second entry; the same number with
// different lines is refused. journal_check answers "was submission N saved?" so the screen never offers a blind second Save.
var SAME_ID_DIFFERENT = 'This entry was already saved with different lines. Nothing was saved — refresh the list to see the saved entry.';
export async function journalWrite(w, body) {
  var requestId = String(body.request_id || '');
  if (!isUuid(requestId)) { return no('This form has no submission number — refresh the page and write the entry again. Nothing was saved.'); }
  var date = String(body.date || '');
  if (!realDate(date)) { return no('Pick the date of the entry.'); }
  if (date > w.today) { return no('The date cannot be in the future.'); }
  if (w.floor && date < w.floor) { return no('The date is before the history you may see (from ' + w.floor + '). Nothing was saved.', 403); }
  var desc = String(body.description || '').trim();
  if (desc.length < 5) { return no('Say what the entry is for (at least 5 characters).'); }
  if (desc.length > 500) { return no('Keep the description under 500 characters.'); }
  var inL = Array.isArray(body.lines) ? body.lines : [];
  if (inL.length > 60) { return no('At most 40 lines in one entry (this one has ' + inL.length + ' rows).'); }
  var jr = await journalRead(w);
  if (jr.error) { return no('The accounts could not be read right now — nothing was saved.', 503); }
  if (!jr.installed) { return no(w.company === 'ktc' ? 'The ledger’s journal entries are not installed yet (sql/v55-83-SL-journal-entries.sql). Nothing was saved.' : DB_STEP_MISSING, 503); }
  var acc = {}; jr.accounts.forEach(function (a) { acc[a.id] = a; });
  var lines = []; var dr = 0; var cr = 0; var touchesPayroll = false;
  for (var i = 0; i < inL.length; i++) {
    var x = inL[i] || {}; var key = String(x.account_id || x.category_key || '');
    var d = centsOf(x.debit); var c = centsOf(x.credit);
    if (!key && !d && !c) { continue; } // an empty row
    if (d === null || c === null) { return no('Line ' + (i + 1) + ': amounts are numbers like 1250.00.'); }
    var a = acc[key];
    if (!a) { return no('Line ' + (i + 1) + ': pick one of ' + SHORT[w.company] + '’s accounts.'); }
    if ((d > 0) === (c > 0)) { return no('Line ' + (i + 1) + ': enter an amount in debit OR in credit, not both and not zero.'); }
    if (a.payroll && !w.superAdmin) { return no('Line ' + (i + 1) + ': payroll accounts are used by the super admin only. Nothing was saved.', 403); }
    if (a.payroll) { touchesPayroll = true; }
    dr += d; cr += c;
    var memo = String(x.memo || '').substring(0, 200);
    lines.push(w.company === 'ktc' ? { account_id: key, debit_cents: d, credit_cents: c, memo: memo } : { category_key: key, debit_cents: d, credit_cents: c, memo: memo });
  }
  if (lines.length < 2) { return no('An entry needs at least two lines.'); }
  if (lines.length > 40) { return no('At most 40 lines in one entry.'); }
  if (dr !== cr) { return no('The entry does not balance: debits ' + (dr / 100).toFixed(2) + ' and credits ' + (cr / 100).toFixed(2) + ' differ by ' + (Math.abs(dr - cr) / 100).toFixed(2) + '. Nothing was saved.'); }
  var r = await w.raw.rpc('hub_portal_journal_create', { p_company: w.company, p_request_id: requestId, p_date: date, p_description: desc, p_lines: lines, p_actor: w.authUserId, p_actor_name: w.myName || null });
  if (r.error) {
    if (isMissingDb(r.error)) { return no(DB_STEP_MISSING, 503); }
    var em = String(r.error.message || '');
    if (/PJ_SAME_ID_DIFFERENT/.test(em)) { return no(SAME_ID_DIFFERENT, 409); }
    // an error with no database code is a lost connection, not a refusal: answer 502 so the screen checks whether it was saved
    if (!r.error.code) { return no('The answer from the database was lost. Use “Check whether it was saved” — it may already be saved.', 502); }
    return no(em.replace(/^[A-Z_]+: /, '') || 'The ledger refused the entry. Nothing was saved.', 400);
  }
  var rid = r.data && r.data.id;
  if (!rid) { return no('The ledger did not confirm the entry. Use “Check whether it was saved” before saving again.', 502); }
  var replayed = r.data.replayed === true;
  // the history line only when the entry was made now (a replay made nothing). Payroll-flagged lines stay out of other people's audit trail.
  var auditNow = !replayed;
  // a replay after the first answer was lost on the way back from the database: that first call wrote no history line, so write it once now
  var jdet = { company: w.company, date: date, total: dr / 100, via: 'accounting portal', status: 'waiting approval', request_id: requestId, payroll: touchesPayroll || undefined, recovered: replayed || undefined };
  if (auditNow) { await w.audit('journal_entry_written', 'journal_entry_request', rid, jdet); } else { await auditJournalOnce(w, rid, jdet); }
  return ok({ id: rid, status: 'waiting', total: r2(dr / 100), replayed: replayed, request_id: requestId,
    message: replayed ? 'Already saved — this is the same entry; no second entry was made. It waits for a different person’s approval.' : 'Saved. It waits for a different person’s approval (the super admin or a person with “Journals: approve”) before it is in the books.' });
}

// "was submission N saved?" — read only; only the writer's own submission is answered, for this company
// The history line for an entry made through the portal, written once: when the database saved the entry but its answer was lost before
// the server could write the line, the next replay OR the next "was it saved?" check writes it (marked recovered). Never a second line.
async function auditJournalOnce(w, rid, det) {
  var ex = await w.raw.from('hub_audit_log').select('id').eq('action', 'journal_entry_written').eq('entity_id', String(rid)).limit(1);
  if (ex.error || (ex.data && ex.data.length)) { return false; }
  await w.audit('journal_entry_written', 'journal_entry_request', rid, det); return true;
}

export async function journalCheck(w, body) {
  var requestId = String(body.request_id || '');
  if (!isUuid(requestId)) { return no('Which submission?'); }
  var r = await w.raw.rpc('hub_portal_journal_submission', { p_request_id: requestId, p_actor: w.authUserId });
  if (r.error) { return isMissingDb(r.error) ? no(DB_STEP_MISSING.replace(' Nothing was saved.', ''), 503) : readFail('The submission'); }
  var d = r.data || {};
  if (d.found !== true || d.company !== w.company || !d.entry_id) { return ok({ request_id: requestId, saved: false, message: 'This entry was not saved. You can save it now — it is still the same submission, so it cannot be saved twice.' }); }
  var entry = null;
  var jr = await journalRead(w);
  var raw = null;
  if (!jr.error && jr.installed) { raw = jr.entries.filter(function (x) { return x.id === d.entry_id; })[0] || null; if (raw && (w.payroll === true || !entryTouchesPayroll(raw))) { entry = entryOut(w, raw); } }
  // the save's answer was lost before its history line was written and the screen only checked: write that line now, once
  await auditJournalOnce(w, d.entry_id, { company: w.company, date: raw ? d10(raw.date) : undefined, total: raw ? r2(raw.total) : undefined, via: 'accounting portal', status: 'waiting approval', request_id: requestId,
    payroll: raw && entryTouchesPayroll(raw) ? true : undefined, recovered: true, found_by: 'check' });
  return ok({ request_id: requestId, saved: true, id: d.entry_id, entry: entry, message: 'It was saved' + (entry ? ' as ' + entry.label : '') + '. No second entry is needed.' });
}

export async function journalDecide(w, body) {
  var id = String(body.id || '');
  if (!isUuid(id)) { return no('Which entry?'); }
  var approve = body.approve === true;
  var note = String(body.note || '').trim();
  if (!approve && note.length < 5) { return no('Say why it is rejected (at least 5 characters).'); }
  var jr = await journalRead(w);
  if (jr.error) { return no('The journal entries could not be read right now — nothing was changed.', 503); }
  if (!jr.installed) { return no(w.company === 'ktc' ? 'The ledger’s journal entries are not installed yet. Nothing was changed.' : DB_STEP_MISSING.replace('saved', 'changed'), 503); }
  var e = jr.entries.filter(function (x) { return x.id === id; })[0];
  if (!e || (w.floor && d10(e.date) < w.floor) || (w.payroll !== true && entryTouchesPayroll(e))) { return no('That entry is not a ' + SHORT[w.company] + ' entry you can see.', 404); }
  if (e.status !== 'pending') { return no('This entry was already ' + e.status + '.', 409); }
  // two people: the writer never approves or rejects their own entry (the database refuses it as well)
  if (w.authUserId && e.created_by === w.authUserId) { return no('A second person has to approve or reject it — not the person who wrote it. Nothing was changed.', 409); }
  var r = w.company === 'ktc'
    ? await w.raw.rpc('clickbooks_us_mj_decide', { p_id: id, p_approve: approve, p_note: note, p_actor: w.authUserId, p_actor_name: w.myName || null })
    : await w.raw.rpc('hub_company_journal_decide', { p_company: PORTAL_COMPANY_IDS[w.company], p_id: id, p_approve: approve, p_note: note, p_actor: w.authUserId, p_actor_name: w.myName || null });
  if (r.error) { return isMissingDb(r.error) ? no(DB_STEP_MISSING.replace('saved', 'changed'), 503) : no(String(r.error.message || 'The ledger refused it. Nothing was changed.'), 409); }
  await w.audit(approve ? 'journal_entry_approved' : 'journal_entry_rejected', 'journal_entry_request', id, { company: w.company, via: 'accounting portal', note: note || undefined });
  return ok({ id: id, status: approve ? 'approved' : 'rejected' });
}

export async function journalCancel(w, body) {
  var id = String(body.id || '');
  if (!isUuid(id)) { return no('Which entry?'); }
  var jr = await journalRead(w);
  if (jr.error) { return no('The journal entries could not be read right now — nothing was changed.', 503); }
  if (!jr.installed) { return no(DB_STEP_MISSING.replace('saved', 'changed'), 503); }
  var e = jr.entries.filter(function (x) { return x.id === id; })[0];
  if (!e || (w.floor && d10(e.date) < w.floor)) { return no('That entry is not a ' + SHORT[w.company] + ' entry you can see.', 404); }
  if (e.created_by !== w.authUserId) { return no('Only the person who wrote it can cancel it.', 403); }
  if (e.status !== 'pending') { return no('This entry was already ' + e.status + '.', 409); }
  var r = w.company === 'ktc' ? await w.raw.rpc('clickbooks_us_mj_cancel', { p_id: id, p_actor: w.authUserId }) : await w.raw.rpc('hub_company_journal_cancel', { p_company: PORTAL_COMPANY_IDS[w.company], p_id: id, p_actor: w.authUserId });
  if (r.error) { return isMissingDb(r.error) ? no(DB_STEP_MISSING.replace('saved', 'changed'), 503) : no(String(r.error.message || 'Not cancelled.'), 409); }
  await w.audit('journal_entry_cancelled', 'journal_entry_request', id, { company: w.company, via: 'accounting portal' });
  return ok({ id: id, status: 'cancelled' });
}

// ═════════════════════════════════════════════════════ MONTH-END AND AUDIT TRAIL ═══════════════════════════════════════════════════
export function monthEnds(from, to, today) {
  var out = []; var y = Number(from.substring(0, 4)); var m = Number(from.substring(5, 7));
  for (var i = 0; i < 400; i++) {
    var end = new Date(Date.UTC(y, m, 0)).toISOString().substring(0, 10);
    if (end.substring(0, 7) > to.substring(0, 7)) { break; }
    out.push({ month: end.substring(0, 7), end: end, over: end < today });
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
}
export async function closeStatus(w, body) {
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!realDate(from) || !realDate(to) || from > to) { return no('Choose a valid period.'); }
  var useFrom = startOf(w, from);
  if (useFrom > to) { return ok({ company: w.company, kept: false, months: [], note: 'This period is before the history you may see (from ' + w.floor + ').' }); }
  var months = monthEnds(useFrom, to, w.today);
  if (w.company !== 'ktc') {
    return ok({ company: w.company, kept: false, from: useFrom, to: to, months: months.map(function (x) { return { month: x.month, end: x.end, status: 'not_kept' }; }),
      note: SHORT[w.company] + ' keeps a cash book from its bank lines: no month is closed or locked in the Hub. Its monthly bank statements and reconciliation are in the Statements section.' });
  }
  var trimmed = false;
  if (months.length > MAX_CLOSE_MONTHS) { months = months.slice(months.length - MAX_CLOSE_MONTHS); trimmed = true; }
  var hist = await w.raw.rpc('hub_portal_close_history');
  var history = hist.error ? null : (Array.isArray(hist.data) ? hist.data : []).filter(function (h) { return !h.at || (d10(h.at) <= to && (!w.floor || d10(h.at) >= w.floor)); });
  var seeAccounts = w.superAdmin === true || w.canBalances === true;
  var locked = null; var opening = null; var out = [];
  for (var i = 0; i < months.length; i++) {
    var mo = months[i];
    if (!mo.over) { out.push({ month: mo.month, end: mo.end, status: 'not_over' }); continue; }
    var o = await w.raw.rpc('clickbooks_us_recon_overview', { p_date: mo.end });
    if (o.error) { if (isMissingDb(o.error)) { return ok({ company: 'ktc', kept: false, months: [], note: 'Month-end is not installed yet (sql/v55-83-SK-reconcile-close.sql).' }); } return readFail('Month-end'); }
    var d = o.data || {};
    if (d.installed === false) { return ok({ company: 'ktc', kept: false, months: [], note: 'The KTC ledger is not installed yet.' }); }
    locked = d.locked_through || null; opening = d.opening_cutoff || null;
    var accts = (Array.isArray(d.accounts) ? d.accounts : []).filter(function (a) { return a.has_activity; });
    var rec = accts.filter(function (a) { return a.reconciled; }).length;
    var row = { month: mo.month, end: mo.end, status: opening && mo.end <= opening ? 'before_books' : (locked && mo.end <= locked ? 'closed' : 'open'), accounts_to_reconcile: accts.length, accounts_reconciled: rec };
    // names, balances and differences are bank balances: the super admin and "see bank balances" only
    if (seeAccounts) { row.accounts = accts.map(function (a) { return { name: a.name, reconciled: a.reconciled === true, difference: a.difference === null || a.difference === undefined ? null : r2(a.difference), saved_at: a.saved_at || null }; }); }
    out.push(row);
  }
  // who closed / reopened and when (the ledger's event log, through sql/accounting-portal-journal.sql)
  var events = null;
  if (history) {
    var names = await peopleNames(w.raw, history.map(function (h) { return h.actor_id; }));
    events = history.map(function (h) { return { at: h.at, what: h.kind === 'period_closed' ? 'Closed the books through ' + (h.through || '') : 'Reopened the books' + (h.to ? ' (closed through ' + h.to + ')' : ' (all months open)'), who: h.actor_name || names[h.actor_id] || 'Someone', reason: h.reason || null, through: h.through || h.to || null }; });
    out.forEach(function (r) {
      if (r.status !== 'closed') { return; }
      var last = history.filter(function (h) { return h.kind === 'period_closed' && h.through && h.through >= r.end; }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); })[0];
      if (last) { r.closed_by = last.actor_name || names[last.actor_id] || 'Someone'; r.closed_at = last.at; }
    });
  }
  return ok({ company: 'ktc', kept: true, from: useFrom, to: to, locked_through: locked, opening_cutoff: opening, months: out, events: events, trimmed: trimmed,
    note: (trimmed ? 'Only the last ' + MAX_CLOSE_MONTHS + ' months of the period are shown — choose a shorter period for earlier months. ' : '') +
      (history ? '' : 'Who closed each month shows once the database step is installed (sql/accounting-portal-journal.sql). ') +
      (seeAccounts ? '' : 'Bank account names and balances are shown to people who may see bank balances.') });
}

// Which company an audit row belongs to (null = not tied to one company: left out)
function companyOfId(cid) { return cid === US_WAVE_BUSINESS_ID ? 'ktc' : cid === NEXTRADE_COMPANY_ID ? 'nextrade' : cid === RTM_COMPANY_ID ? 'rtm' : null; }
export async function auditTrail(w, body) {
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!realDate(from) || !realDate(to) || from > to) { return no('Choose a valid period.'); }
  var useFrom = startOf(w, from);
  if (useFrom > to) { return ok({ company: w.company, rows: [], count: 0, note: 'This period is before the history you may see (from ' + w.floor + ').' }); }
  var hr = await readPaged(function () { return w.db.from('hub_audit_log').select('id, at, actor_id, action, entity, entity_id, details').gte('at', useFrom + 'T00:00:00Z').lte('at', to + 'T23:59:59.999Z').order('at', { ascending: false }).order('id', { ascending: false }); });
  if (hr.error) { return hr.capped ? no('This period holds too many history lines — choose a shorter period.', 422) : readFail('The audit trail'); }
  var rows = (hr.rows || []).map(function (r) { return { at: r.at, actor_id: r.actor_id, action: r.action, entity: r.entity === 'bank_transactions' ? 'bank_transaction' : r.entity === 'accounting_invoices' ? 'accounting_invoice' : r.entity, entity_id: r.entity_id, details: r.details || {}, source: 'hub' }; });
  var ev = await readPaged(function () { return w.db.from('vendor_bill_events').select('id, created_at, actor_id, kind, bill_id, details').gte('created_at', useFrom + 'T00:00:00Z').lte('created_at', to + 'T23:59:59.999Z').order('created_at', { ascending: false }); });
  if (!ev.error) { (ev.rows || []).forEach(function (e) { rows.push({ at: e.created_at, actor_id: e.actor_id, action: 'bill_' + e.kind, entity: 'vendor_bill', entity_id: e.bill_id, details: e.details || {}, source: 'bill_events' }); }); }
  // the company of each row, from the record it is about
  function ids(ent) { return rows.filter(function (r) { return r.entity === ent && isUuid(String(r.entity_id || '')); }).map(function (r) { return r.entity_id; }); }
  var payR = await readIn(w.db, 'vendor_bill_payments', 'id, bill_id', 'id', ids('vendor_bill_payment'));
  var payBill = {}; (payR.rows || []).forEach(function (p) { payBill[p.id] = p.bill_id; });
  var billR = await readIn(w.db, 'vendor_bills', 'id, wave_business_id', 'id', ids('vendor_bill').concat(Object.keys(payBill).map(function (k) { return payBill[k]; })));
  var billCo = {}; (billR.rows || []).forEach(function (b) { billCo[b.id] = companyOfId(b.wave_business_id); });
  var lineR = await readIn(w.db, 'bank_transactions', 'id, wave_business_id, account_id', 'id', ids('bank_transaction'));
  var lineCo = {}; var lineAcc = {}; (lineR.rows || []).forEach(function (l) { lineCo[l.id] = companyOfId(l.wave_business_id); lineAcc[l.id] = l.account_id; });
  var itemR = await readIn(w.db, 'accounting_invoice_items', 'id, invoice_id', 'id', ids('accounting_invoice_item'));
  var itemInv = {}; (itemR.rows || []).forEach(function (x) { itemInv[x.id] = x.invoice_id; });
  var invR = await readIn(w.db, 'accounting_invoices', 'id, wave_business_id, currency, accounting_customer_id, source, wave_invoice_id', 'id', ids('accounting_invoice').concat(Object.keys(itemInv).map(function (k) { return itemInv[k]; })));
  var invCo = {}; (invR.rows || []).forEach(function (i) { invCo[i.id] = (i.wave_business_id === US_WAVE_BUSINESS_ID && businessOfInvoice(i) === 'US') ? 'ktc' : null; });
  var credR = await readIn(w.db, 'customer_credits', 'id, wave_business_id', 'id', ids('customer_credit'));
  var credCo = {}; (credR.rows || []).forEach(function (c) { credCo[c.id] = c.wave_business_id === US_WAVE_BUSINESS_ID ? 'ktc' : null; });
  var privAcc = {};
  if (!w.privateAll) { var pr = await readIn(w.db, 'plaid_accounts', 'plaid_account_id, is_private', 'plaid_account_id', Object.keys(lineAcc).map(function (k) { return lineAcc[k]; })); if (pr.error) { return readFail('The bank accounts'); } (pr.rows || []).forEach(function (a) { if (a.is_private === true) { privAcc[a.plaid_account_id] = true; } }); }
  var notTied = 0; var privLeft = 0;
  function co(r) {
    var d = r.details || {};
    var named = String(d.company || '').toLowerCase();
    if (named === 'ktc' || named === 'nextrade' || named === 'rtm') { return named; }
    if (d.company_id) { var c0 = companyOfId(d.company_id); if (c0) { return c0; } }
    if (r.entity === 'bank_transaction') { return lineCo[r.entity_id] || null; }
    if (r.entity === 'vendor_bill') { return billCo[r.entity_id] || null; }
    if (r.entity === 'vendor_bill_payment') { return billCo[payBill[r.entity_id]] || null; }
    if (r.entity === 'accounting_invoice') { return invCo[r.entity_id] || null; }
    if (r.entity === 'accounting_invoice_item') { return invCo[itemInv[r.entity_id]] || null; }
    if (r.entity === 'customer_credit') { return credCo[r.entity_id] || null; }
    return null;
  }
  var kept = rows.filter(function (r) {
    var c = co(r);
    if (!c) { notTied++; return false; }
    if (c !== w.company) { return false; }
    if (r.entity === 'bank_transaction' && privAcc[lineAcc[r.entity_id]]) { privLeft++; return false; }
    if (w.payroll !== true && r.details && (r.details.payroll === true || r.details.is_payroll === true)) { return false; } // payroll stays with the people who see payroll
    return true;
  });
  var q = String(body.q || '').trim().toLowerCase();
  kept.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
  var more = kept.length > MAX_AUDIT_ROWS; kept = kept.slice(0, MAX_AUDIT_ROWS);
  var names = await peopleNames(w.db, kept.map(function (r) { return r.actor_id; }));
  try { await addAuditSubjects(w.db, kept); } catch (eS) { /* names are a nicety */ }
  var ctx = { cat: {}, wave: {} }; try { ctx = await auditContext(w.db, kept); } catch (eC) { /* names are a nicety */ }
  var out = kept.map(function (r) {
    var dw = { sentence: '', facts: [] }; try { dw = describeAudit(r, ctx); } catch (eD) { dw = { sentence: String(r.action || '').replace(/_/g, ' '), facts: [] }; }
    return { at: r.at, who: r.actor_id ? (names[r.actor_id] || 'Someone') : 'The Hub (automatic)', what: dw.sentence || String(r.action || '').replace(/_/g, ' '), facts: dw.facts || [], subject: r.subject || null, action: r.action, entity: r.entity };
  }).filter(function (r) { return !q || (r.what + ' ' + r.facts.join(' ') + ' ' + r.who + ' ' + (r.subject || '') + ' ' + r.action).toLowerCase().indexOf(q) >= 0; });
  return ok({ company: w.company, from: useFrom, to: to, rows: out, count: out.length, more: more, not_tied_left_out: notTied, private_left_out: privLeft, payroll_hidden: w.payroll !== true,
    note: 'History lines about this company’s bank lines, bills, payments, invoices and credits. Lines not tied to one company are not shown here.' + (w.payroll !== true ? ' Payroll lines are not shown to you.' : '') + (more ? ' Only the newest ' + MAX_AUDIT_ROWS + ' lines are shown — choose a shorter period.' : '') });
}

// ═════════════════════════════════════════════════════ DOCUMENTS ═══════════════════════════════════════════════════════════════════
function booksOf(company) { return Object.keys(BOOKS).filter(function (b) { return BOOK_COMPANY[b] === company; }); }
// the archived books' files follow the archived-books route: undated, so hidden only while the reports' window switch is on
function archiveRefused(w) { return REPORTS_USE_VISIBILITY_WINDOW === true && !!w.floor; }
async function vaultWorld(w) {
  var admin = !!(w.superAdmin && w.profileId && w.profileId === await vaultAdminId(w.raw));
  var n = await readPaged(function () { return w.raw.from('vault_nodes').select('id, parent_id, kind, name, created_by, archived_at'); });
  if (n.error) { return { error: n.error }; }
  var g = { rows: [] };
  if (!admin) { g = await readPaged(function () { return w.raw.from('vault_grants').select('id, node_id, user_id, can_upload, revoked_at').eq('user_id', w.profileId).is('revoked_at', null); }); if (g.error) { return { error: g.error }; } }
  return { admin: admin, nodes: n.rows, byId: indexNodes(n.rows), gm: grantMap(g.rows, w.profileId, n.rows) };
}

export async function documents(w, body) {
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!realDate(from) || !realDate(to) || from > to) { return no('Choose a valid period.'); }
  var useFrom = startOf(w, from);
  var notes = []; var out = { bills: [], archive: [], vault: [] };
  // 1. bill and vendor-credit attachments (KTC) in the period
  if (w.company === 'ktc' && useFrom <= to) {
    var br = await readPaged(function () { return w.db.from('vendor_bills').select('id, vendor_name, bill_number, bill_date, total_amount, attachment_path, validation_attachment_path, wave_business_id, deleted_at').eq('wave_business_id', US_WAVE_BUSINESS_ID).is('deleted_at', null).gte('bill_date', useFrom).lte('bill_date', to).order('bill_date', { ascending: false }); });
    if (br.error) { return br.capped ? no('This period holds too many bills — choose a shorter period.', 422) : readFail('The bills'); }
    (br.rows || []).forEach(function (b) {
      if (b.wave_business_id !== US_WAVE_BUSINESS_ID || b.deleted_at) { return; }
      if (b.attachment_path) { out.bills.push({ kind: 'bill', id: b.id, which: 'main', name: docName(b.attachment_path), type: docKind(b.attachment_path), label: 'Bill ' + (b.bill_number || '') + ' — ' + (b.vendor_name || ''), date: d10(b.bill_date), amount: r2(b.total_amount) }); }
      if (b.validation_attachment_path) { out.bills.push({ kind: 'bill', id: b.id, which: 'validation', name: docName(b.validation_attachment_path), type: docKind(b.validation_attachment_path), label: 'Validation file — bill ' + (b.bill_number || '') + ' — ' + (b.vendor_name || ''), date: d10(b.bill_date), amount: r2(b.total_amount) }); }
    });
    var vc = await w.db.from('vendor_credits').select('id, vendor_name, credit_number, credit_date, total_amount, attachment_path, wave_business_id').eq('wave_business_id', US_WAVE_BUSINESS_ID).gte('credit_date', useFrom).lte('credit_date', to);
    ((vc && !vc.error && vc.data) || []).forEach(function (c) { if (c.attachment_path && c.wave_business_id === US_WAVE_BUSINESS_ID) { out.bills.push({ kind: 'credit', id: c.id, which: 'main', name: docName(c.attachment_path), type: docKind(c.attachment_path), label: 'Vendor credit ' + (c.credit_number || '') + ' — ' + (c.vendor_name || ''), date: d10(c.credit_date), amount: r2(c.total_amount) }); } });
    if (w.payroll !== true) { notes.push('Payroll bills and their files are not shown to you.'); }
  }
  // 2. saved files of the company's archived books (Wave / QuickBooks): tax forms, payroll reports, exports
  if (archiveRefused(w)) { notes.push('The archived books’ files are not dated, so they are not shown while the history window applies to you.'); }
  else {
    var left = 0;
    var bks = booksOf(w.company);
    for (var i = 0; i < bks.length; i++) {
      var fl = await w.raw.rpc('wave_history_files', { p_business: bks[i] });
      if (fl.error) { if (isMissingDb(fl.error)) { continue; } return readFail('The archived books’ files'); }
      (Array.isArray(fl.data) ? fl.data : []).forEach(function (f) {
        if (w.payroll !== true && OPEN_FILE_KINDS[f.file_kind] !== 1) { left++; return; }
        out.archive.push({ kind: 'archive', business: bks[i], id: f.sha256, name: f.file_name, type: String(f.file_name || '').split('.').pop().toLowerCase(), label: (FILE_KINDS[f.file_kind] || f.file_kind || 'File') + (f.folder ? ' — ' + f.folder : ''),
          book: BOOKS[bks[i]].label, file_kind: f.file_kind, size: num(f.byte_size), date: d10(f.exported_on) || null });
      });
    }
    if (left) { notes.push(left + ' saved files hold payroll amounts or staff details and are not shown to you.'); }
  }
  // 3. the vault folders shared with this person (folder rights; vault folders are not tied to one company)
  var vw = await vaultWorld(w);
  if (vw.error) { if (!isMissingDb(vw.error)) { return readFail('The vault'); } }
  else {
    var visible = vw.nodes.filter(function (n) { return accessFor(vw.byId, vw.gm, n.id, vw.admin).view && !isHiddenByArchive(vw.byId, n.id); }).map(function (n) { return n.id; });
    var fr = await readIn(w.raw, 'vault_files', 'id, node_id, file_name, content_type, size_bytes, status, uploaded_at, archived_at', 'node_id', visible);
    if (fr.error) { return readFail('The vault files'); }
    (fr.rows || []).forEach(function (f) {
      if (f.status !== 'active' || f.archived_at) { return; }
      out.vault.push({ kind: 'vault', id: f.id, name: f.file_name, type: String(f.file_name || '').split('.').pop().toLowerCase(), label: pathLabel(vw.byId, f.node_id), size: num(f.size_bytes), date: d10(f.uploaded_at), opens_inline: opensInline(f.content_type) });
    });
    notes.push('Vault folders are not tied to one company: the same shared folders show under every company.');
  }
  out.bills.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  out.vault.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  return ok({ company: w.company, from: useFrom, to: to, bills: out.bills, archive: out.archive, vault: out.vault, notes: notes });
}

// Open or download ONE file: the same checks again for this file, a history line, then a 60-second link (or the file itself)
export async function documentOpen(w, body) {
  var kind = String(body.kind || ''); var id = String(body.id || ''); var asDownload = body.download === true;
  if (kind === 'bill' || kind === 'credit') {
    if (w.company !== 'ktc' || !isUuid(id)) { return no('That file is not a ' + SHORT[w.company] + ' file you can see.', 404); }
    var row = null; var path = '';
    if (kind === 'bill') {
      var br = await w.db.from('vendor_bills').select('id, bill_date, attachment_path, validation_attachment_path, wave_business_id, deleted_at').eq('id', id).eq('wave_business_id', US_WAVE_BUSINESS_ID).maybeSingle();
      if (br.error) { return readFail('The bill'); }
      row = br.data; if (row && (row.deleted_at || row.wave_business_id !== US_WAVE_BUSINESS_ID || (w.floor && d10(row.bill_date) < w.floor))) { row = null; }
      path = row ? (String(body.which || 'main') === 'validation' ? row.validation_attachment_path : row.attachment_path) : '';
    } else {
      var cr = await w.db.from('vendor_credits').select('id, credit_date, attachment_path, wave_business_id').eq('id', id).eq('wave_business_id', US_WAVE_BUSINESS_ID).maybeSingle();
      if (cr.error) { return readFail('The vendor credit'); }
      row = cr.data; if (row && (row.wave_business_id !== US_WAVE_BUSINESS_ID || (w.floor && d10(row.credit_date) < w.floor))) { row = null; }
      path = row ? row.attachment_path : '';
    }
    if (!row || !path || /\.\.|^\//.test(String(path))) { return no('That file is not a KTC file you can see.', 404); }
    await w.audit('document_opened', kind === 'bill' ? 'vendor_bill' : 'vendor_credit', id, { company: 'ktc', file: docName(path), download: asDownload, via: 'accounting portal' });
    var sg = await w.raw.storage.from(docBucket(path)).createSignedUrl(path, SIGNED_LINK_SECONDS, asDownload ? { download: docName(path) } : undefined);
    if (!sg || sg.error || !sg.data || !sg.data.signedUrl) { return no('The file could not be opened right now. It may have been removed from storage.', 503); }
    return ok({ url: sg.data.signedUrl, name: docName(path), download: asDownload, expires_in: SIGNED_LINK_SECONDS });
  }
  if (kind === 'archive') {
    var business = String(body.business || '');
    if (booksOf(w.company).indexOf(business) < 0) { return no('That file is not a ' + SHORT[w.company] + ' file you can see.', 404); }
    if (!/^[a-f0-9]{64}$/.test(id)) { return no('Choose a file.'); }
    if (archiveRefused(w)) { return no('The saved files are not dated, so they are not shown while the history window applies to you. Nothing was shown.', 403); }
    var fb = await w.raw.rpc('wave_history_file_bytes', { p_business: business, p_sha256: id });
    if (fb.error) { return isMissingDb(fb.error) ? no('The archived books are not installed yet.', 503) : readFail('The file'); }
    var f = Array.isArray(fb.data) ? fb.data[0] : fb.data;
    var buf = f && typeof f.bytes === 'string' ? Buffer.from(f.bytes.indexOf('\\x') === 0 ? f.bytes.substring(2) : f.bytes, f.bytes.indexOf('\\x') === 0 ? 'hex' : 'base64') : null;
    if (!f || !buf) { return no('File not found.', 404); }
    if (w.payroll !== true && OPEN_FILE_KINDS[f.file_kind] !== 1) { return no('This file holds payroll amounts or staff details — it opens for the super admin and the accountants only. Nothing was sent.', 403); }
    if (buf.length > MAX_ARCHIVE_FILE_BYTES) { return no('This file is too large to open here (' + Math.round(buf.length / 1048576) + ' MB).', 413); }
    if (f.byte_size !== undefined && buf.length !== Number(f.byte_size)) { return no('The saved file is not complete — nothing was sent.', 500); }
    await w.audit('document_opened', 'archived_book_file', id.substring(0, 16), { company: w.company, book: business, file: f.file_name, via: 'accounting portal', payroll: OPEN_FILE_KINDS[f.file_kind] !== 1 ? true : undefined });
    return ok({ name: f.file_name, content_type: contentType(f.file_name), base64: buf.toString('base64'), download: true });
  }
  if (kind === 'vault') {
    if (!isUuid(id)) { return no('Pick a file.'); }
    var fr = await w.raw.from('vault_files').select('id, node_id, file_name, storage_path, content_type, status, archived_at').eq('id', id).maybeSingle();
    if (fr.error) { return isMissingDb(fr.error) ? no('The Vault is not installed yet.', 503) : readFail('The file'); }
    var vf = fr.data;
    if (!vf || vf.status !== 'active' || vf.archived_at) { return no('That file was not found.', 404); }
    var vw = await vaultWorld(w); if (vw.error) { return readFail('The vault'); }
    if (!accessFor(vw.byId, vw.gm, vf.node_id, vw.admin).view || isHiddenByArchive(vw.byId, vf.node_id)) { return no('You do not have access to this vault folder.', 403); }
    var dl = asDownload || !opensInline(vf.content_type);
    var le = await w.raw.from('vault_events').insert({ actor_id: w.profileId, action: dl ? 'download' : 'view', node_id: vf.node_id, file_id: vf.id, target_user_id: null, detail: { file_name: vf.file_name, via: 'accounting portal' } });
    if (le && le.error) { return no('The history line could not be written, so the file was not opened. Try again.', 503); }
    var vs = await w.raw.storage.from(VAULT_BUCKET).createSignedUrl(vf.storage_path, SIGNED_LINK_SECONDS, dl ? { download: vf.file_name } : undefined);
    if (!vs || vs.error || !vs.data || !vs.data.signedUrl) { return no('The file could not be opened right now. Try again.', 503); }
    return ok({ url: vs.data.signedUrl, name: vf.file_name, download: dl, expires_in: SIGNED_LINK_SECONDS });
  }
  return no('Pick a file.');
}
