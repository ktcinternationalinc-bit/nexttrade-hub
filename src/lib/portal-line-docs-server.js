// Tax portal → Income & expenses: the documents the Hub already holds for each line (v55.83-AGZ; Max 12 Dec 2026: "it should be facilitated
// where they integrated with the documents"). Called ONLY by /api/accounting/accountant, AFTER that route checked the signed-in person, the
// company and its Reports switch (the lines on this screen are the Tax pack's). w.db is the person's payroll view: payroll bills and payroll
// bank lines are already left out for a person who may not see payroll.
//   Hub bank line (Nextrade / RTM)  → the KTC bills and invoices tied to it (a bill or invoice payment from the line, the line's own match or
//                                     link, and for Nextrade the KTC bill made from the line — the same links as the Bank transactions
//                                     detail), and any file attached to the line itself (attachments, parent_type 'bank_transaction').
//   KTC Wave line                   → the Hub's KTC bill / invoice with the same number (KTC US only — Egypt never).
//   Nextrade Wave history line      → nothing: those lines carry no bill or invoice number.
// Nothing here sends a storage path or a link. A bill's file opens through document_open (KTC, "Purchases" or "Documents" switched on for
// KTC); an invoice opens in the Hub's own invoice view (sales_invoice, "Sales" for KTC); a file attached to the line opens through
// line_file_open (the "Documents" switch of the company) — each checked again, a history line first, then a 60-second link. Bank statement
// PDFs come from /api/accounting/statements (line_statements), with that route's own rights.
// SWC-safe: var + string concatenation.
import { US_WAVE_BUSINESS_ID, businessOfInvoice } from './business-of';
import { NEXTRADE_COMPANY_ID } from './companies';
import { docName, docKind } from './bill-doc';
import { SIGNED_LINK_SECONDS } from './vault-access';

export var LINE_DOC_MAX = 300;
// the attachments parent_type of a bank line (AttachmentManager writes parentType/parentId/…)
export var LINE_FILE_PARENT = 'bank_transaction';
export var LINE_FILE_BUCKET = 'attachments';
var SHORT = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var CHUNK = 150;
// the bank line's own fields (the payroll test reads its words and categories; the links name its bill / invoice)
var LINE_COLS = 'id, date, account_id, name, merchant_name, classification, company_category, hub_category, wave_business_id, review_status, matched_invoice_id, linked_type, linked_id';
export var WORDS = {
  billNoRight: 'This is a KTC bill: its file opens for people with “Purchases” or “Documents” switched on for KTC.',
  billNoFile: 'The bill is in the Hub but no file is attached to it.',
  invoiceNoRight: 'This is a KTC invoice: it opens for people with “Sales” switched on for KTC.',
  invoiceView: 'An invoice has no stored file: it opens here as the Hub shows it.',
  lineFileElsewhere: 'This file is kept outside this line’s own folder, so it cannot be opened from here.',
  possibleOther: 'Same number, but the name on it is not the name on this line — a possible match only, not confirmed as this line’s document.',
  possibleNoName: 'Same number, but this line names no vendor or customer to confirm it — a possible match only, not confirmed as this line’s document.',
  auditFailed: 'The file was not opened: its history line could not be written. Nothing was shown — try again.',
};
// a document found by number only: listed as a POSSIBLE match, never opened from here, never presented as the line’s own (Codex 12 Dec)
function possibleOf(items, why) { return items.map(function (x) { return Object.assign({}, x, { possible: true, open: false, why: why, label: 'Possible match — ' + x.label }); }); }

function isUuid(s) { return typeof s === 'string' && UUID_RE.test(s); }
function d10(x) { return x ? String(x).substring(0, 10) : null; }
function r2(v) { return Math.round((Number(v) || 0) * 100) / 100; }
function ok(body) { return { status: 200, body: Object.assign({ ok: true }, body) }; }
function no(msg, st) { return { status: st || 400, body: { ok: false, error: msg } }; }
function readFail(what) { return no(what + ' could not be read right now — nothing was shown. Try again.', 503); }
function missingDb(e) { return !!(e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /does not exist|schema cache/i.test(String(e.message || '')))); }
function cleanNo(v) { var s = String(v === null || v === undefined ? '' : v).trim(); return s && s.length <= 60 ? s : null; }
function nkey(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
function addTo(map, k, v) { if (!isUuid(String(v || ''))) { return; } (map[k] = map[k] || []).push(v); }
function uniq(list) { var seen = {}; var out = []; list.forEach(function (x) { if (x && !seen[x]) { seen[x] = true; out.push(x); } }); return out; }
// rows whose column is one of the values, a part at a time; more(q) adds the other filters
async function readIn(db, table, cols, col, values, more) {
  var rows = []; var list = uniq(values);
  for (var i = 0; i < list.length; i += CHUNK) {
    var q = db.from(table).select(cols).in(col, list.slice(i, i + CHUNK));
    if (more) { q = more(q); }
    var r = await q;
    if (r.error) { return { error: r.error }; }
    rows = rows.concat(r.data || []);
  }
  return { rows: rows };
}

// a bank line this person may see here: this company's, not a duplicate, not on a hidden / private account (unless "view private"),
// not payroll unless they may see payroll (the Bank transactions detail's own test)
export function lineVisible(w, l) {
  if (!l || l.wave_business_id !== w.companyId || l.review_status === 'duplicate') { return false; }
  // the line itself must be inside the person’s history window (a missing or bad date fails closed) — a newer document never opens an old line
  if (w.floor) { var ld = d10(l.date); if (!ld || !/^\d{4}-\d{2}-\d{2}$/.test(ld) || ld < w.floor) { return false; } }
  var acc = w.accounts || {};
  if (l.account_id && ((acc.hidden && acc.hidden[l.account_id]) || (w.privateAll !== true && acc.private && acc.private[l.account_id]))) { return false; }
  if (w.payroll !== true && typeof w.isPayrollLine === 'function' && w.isPayrollLine(l)) { return false; }
  return true;
}

function billItems(w, b) {
  var label = 'Bill ' + (b.bill_number || '(no number)') + (b.vendor_name ? ' — ' + b.vendor_name : '');
  var base = { kind: 'bill', id: b.id, label: label, date: d10(b.bill_date), amount: r2(b.total_amount) };
  var out = [];
  [['main', b.attachment_path], ['validation', b.validation_attachment_path]].forEach(function (x) {
    if (!x[1]) { return; }
    out.push(Object.assign({}, base, { which: x[0], name: docName(x[1]), type: docKind(x[1]), label: x[0] === 'validation' ? 'Validation file — ' + label : label,
      open: w.ktcBills === true, why: w.ktcBills === true ? null : WORDS.billNoRight }));
  });
  if (!out.length) { out.push(Object.assign({}, base, { kind: 'bill_nofile', open: false, why: WORDS.billNoFile })); }
  return out;
}
function invoiceItem(w, i, custName) {
  return { kind: 'invoice', id: i.id, label: 'Invoice ' + (i.invoice_number || '(no number)') + (custName[i.accounting_customer_id] ? ' — ' + custName[i.accounting_customer_id] : ''),
    date: d10(i.invoice_date), amount: r2(i.total_amount), currency: i.currency || 'USD', open: w.ktcInvoices === true, why: w.ktcInvoices === true ? WORDS.invoiceView : WORDS.invoiceNoRight };
}
// KTC US bills / invoices only, never deleted, never before the person's history window (the same tests document_open and sales_invoice make)
function billOk(w, b) { return !!(b && b.wave_business_id === US_WAVE_BUSINESS_ID && !b.deleted_at && !(w.floor && d10(b.bill_date) < w.floor)); }
function invoiceOk(w, i) { return !!(i && i.wave_business_id === US_WAVE_BUSINESS_ID && businessOfInvoice(i) === 'US' && !(w.floor && d10(i.invoice_date) < w.floor)); }
var BILL_COLS = 'id, bill_number, vendor_name, bill_date, total_amount, attachment_path, validation_attachment_path, wave_business_id, deleted_at';
var INV_COLS = 'id, invoice_number, invoice_date, total_amount, currency, wave_business_id, accounting_customer_id';

async function customerNames(db, invoices) {
  var ids = uniq(invoices.map(function (i) { return i.accounting_customer_id; }));
  var out = {}; if (!ids.length) { return out; }
  var r = await readIn(db, 'accounting_customers', 'id, company_name', 'id', ids);
  (r.rows || []).forEach(function (c) { out[c.id] = c.company_name || ''; });
  return out;
}

// w = { company, companyId, db, floor, payroll, privateAll, isPayrollLine, accounts: { private, hidden }, ktcBills, ktcInvoices, lineFiles }
// body = { bank: [bank line id], wave: [{ bill, invoice, party }] } → { bank_docs: { id: [doc] }, wave_docs: [[doc]] (same order as body.wave), notes }
export async function lineDocuments(w, body) {
  var bankIn = Array.isArray(body.bank) ? body.bank : []; var waveIn = Array.isArray(body.wave) ? body.wave : [];
  if (bankIn.length > LINE_DOC_MAX || waveIn.length > LINE_DOC_MAX) { return no('Ask for the documents of at most ' + LINE_DOC_MAX + ' lines at a time.', 413); }
  var bankIds = uniq(bankIn.map(function (x) { return String(x || ''); }).filter(isUuid));
  var notes = []; var bankDocs = {}; var waveDocs = waveIn.map(function () { return []; });
  // ── 1. Hub bank lines ──
  if (bankIds.length) {
    var lr = await readIn(w.db, 'bank_transactions', LINE_COLS, 'id', bankIds,
      function (q) { return q.eq('wave_business_id', w.companyId); });
    if (lr.error) { return readFail('The bank lines'); }
    var oldLines = (lr.rows || []).filter(function (l) { return l && w.floor && !(d10(l.date) >= w.floor); }).length;
    var lines = (lr.rows || []).filter(function (l) { return lineVisible(w, l); });
    if (oldLines) { notes.push('Lines dated before ' + w.floor + ' (the history you may see) show no documents.'); }
    var ids = lines.map(function (l) { return l.id; });
    var billsFor = {}; var invFor = {};
    lines.forEach(function (l) {
      bankDocs[l.id] = [];
      if (l.matched_invoice_id) { addTo(invFor, l.id, l.matched_invoice_id); }
      if (l.linked_id && /invoice/.test(String(l.linked_type || ''))) { addTo(invFor, l.id, l.linked_id); }
      if (l.linked_id && /bill/.test(String(l.linked_type || ''))) { addTo(billsFor, l.id, l.linked_id); }
    });
    if (ids.length) {
      var bp = await readIn(w.db, 'vendor_bill_payments', 'bank_transaction_id, bill_id, voided', 'bank_transaction_id', ids);
      var ip = await readIn(w.db, 'accounting_invoice_payments', 'bank_transaction_id, accounting_invoice_id, voided', 'bank_transaction_id', ids);
      if (bp.error || ip.error) { return readFail('The bills and invoices tied to these lines'); }
      (bp.rows || []).forEach(function (p) { if (p.voided !== true && bankDocs[p.bank_transaction_id]) { addTo(billsFor, p.bank_transaction_id, p.bill_id); } });
      (ip.rows || []).forEach(function (p) { if (p.voided !== true && bankDocs[p.bank_transaction_id]) { addTo(invFor, p.bank_transaction_id, p.accounting_invoice_id); } });
      if (w.company === 'nextrade') { // the KTC bill made from this Nextrade line when it was categorized
        var lk = await readIn(w.db, 'company_bill_links', 'source_bank_transaction_id, bill_id, company_id, status', 'source_bank_transaction_id', ids,
          function (q) { return q.eq('company_id', NEXTRADE_COMPANY_ID).eq('status', 'active'); });
        if (lk.error) { return readFail('The KTC bills made from these lines'); }
        (lk.rows || []).forEach(function (x) { if (x.company_id === NEXTRADE_COMPANY_ID && x.status === 'active' && bankDocs[x.source_bank_transaction_id]) { addTo(billsFor, x.source_bank_transaction_id, x.bill_id); } });
      }
      var allBills = []; Object.keys(billsFor).forEach(function (k) { allBills = allBills.concat(billsFor[k]); });
      var allInv = []; Object.keys(invFor).forEach(function (k) { allInv = allInv.concat(invFor[k]); });
      var br = allBills.length ? await readIn(w.db, 'vendor_bills', BILL_COLS, 'id', allBills, function (q) { return q.eq('wave_business_id', US_WAVE_BUSINESS_ID); }) : { rows: [] };
      var ir = allInv.length ? await readIn(w.db, 'accounting_invoices', INV_COLS, 'id', allInv, function (q) { return q.eq('wave_business_id', US_WAVE_BUSINESS_ID); }) : { rows: [] };
      if (br.error || ir.error) { return readFail('The bills and invoices tied to these lines'); }
      var billBy = {}; var invBy = {}; var hiddenOld = 0;
      (br.rows || []).forEach(function (b) { if (billOk(w, b)) { billBy[b.id] = b; } else if (b && w.floor && d10(b.bill_date) < w.floor) { hiddenOld++; } });
      var invRows = (ir.rows || []).filter(function (i) { if (invoiceOk(w, i)) { return true; } if (i && w.floor && d10(i.invoice_date) < w.floor) { hiddenOld++; } return false; });
      invRows.forEach(function (i) { invBy[i.id] = i; });
      var cust = await customerNames(w.db, invRows);
      // files attached to the line itself (only with the company's Documents switch; a missing table is simply "none")
      var filesBy = {};
      if (w.lineFiles === true) {
        var fr = await readIn(w.db, 'attachments', '*', 'parent_id', ids, function (q) { return q.eq('parent_type', LINE_FILE_PARENT); });
        if (fr.error && !missingDb(fr.error)) { return readFail('The files attached to these lines'); }
        var lineDate = {}; lines.forEach(function (l) { lineDate[l.id] = d10(l.date); });
        (fr.rows || []).forEach(function (f) { if (f.parent_type === LINE_FILE_PARENT && f.is_private !== true && bankDocs[f.parent_id] && !(w.floor && lineDate[f.parent_id] < w.floor)) { (filesBy[f.parent_id] = filesBy[f.parent_id] || []).push(f); } });
      }
      lines.forEach(function (l) {
        var out = []; var seenB = {}; var seenI = {};
        (billsFor[l.id] || []).forEach(function (id) { if (seenB[id] || !billBy[id]) { return; } seenB[id] = true; out = out.concat(billItems(w, billBy[id])); });
        (invFor[l.id] || []).forEach(function (id) { if (seenI[id] || !invBy[id]) { return; } seenI[id] = true; out.push(invoiceItem(w, invBy[id], cust)); });
        (filesBy[l.id] || []).forEach(function (f) { out.push({ kind: 'line_file', id: f.id, line_id: l.id, label: 'File attached to this bank line', name: String(f.file_name || 'file').substring(0, 200), date: d10(f.uploaded_at), open: lineFilePathOk(f), why: lineFilePathOk(f) ? null : WORDS.lineFileElsewhere }); });
        bankDocs[l.id] = out;
      });
      if (hiddenOld) { notes.push('Documents dated before ' + w.floor + ' (the history you may see) are not listed.'); }
    }
  }
  // ── 2. KTC Wave lines: the Hub's KTC bill / invoice with the same number ──
  var refs = waveIn.map(function (x) { return { bill: cleanNo(x && x.bill), invoice: cleanNo(x && x.invoice), party: nkey(x && x.party) }; });
  if (w.company === 'ktc' && refs.some(function (r) { return r.bill || r.invoice; })) {
    var billNos = uniq(refs.map(function (r) { return r.bill; })); var invNos = uniq(refs.map(function (r) { return r.invoice; }));
    var wb = billNos.length ? await readIn(w.db, 'vendor_bills', BILL_COLS, 'bill_number', billNos, function (q) { return q.eq('wave_business_id', US_WAVE_BUSINESS_ID).is('deleted_at', null); }) : { rows: [] };
    var wi = invNos.length ? await readIn(w.db, 'accounting_invoices', INV_COLS, 'invoice_number', invNos, function (q) { return q.eq('wave_business_id', US_WAVE_BUSINESS_ID); }) : { rows: [] };
    if (wb.error || wi.error) { return readFail('The KTC bills and invoices'); }
    var byBillNo = {}; var byInvNo = {};
    (wb.rows || []).forEach(function (b) { if (billOk(w, b)) { (byBillNo[String(b.bill_number).trim()] = byBillNo[String(b.bill_number).trim()] || []).push(b); } });
    var wInv = (wi.rows || []).filter(function (i) { return invoiceOk(w, i); });
    wInv.forEach(function (i) { (byInvNo[String(i.invoice_number).trim()] = byInvNo[String(i.invoice_number).trim()] || []).push(i); });
    var wCust = await customerNames(w.db, wInv);
    refs.forEach(function (r, i) {
      var out = [];
      if (r.bill && byBillNo[r.bill]) {
        var bills = byBillNo[r.bill];
        // the same number used by more than one vendor: the one whose name is on the Wave line, when there is one
        var same = r.party ? bills.filter(function (b) { return nkey(b.vendor_name) === r.party; }) : [];
        if (same.length) { same.forEach(function (b) { out = out.concat(billItems(w, b)); }); }
        else { bills.forEach(function (b) { out = out.concat(possibleOf(billItems(w, b), r.party ? WORDS.possibleOther : WORDS.possibleNoName)); }); }
      }
      if (r.invoice && byInvNo[r.invoice]) {
        var invs = byInvNo[r.invoice];
        var sameI = r.party ? invs.filter(function (x) { return nkey(wCust[x.accounting_customer_id]) === r.party; }) : [];
        if (sameI.length) { sameI.forEach(function (x) { out.push(invoiceItem(w, x, wCust)); }); }
        else { invs.forEach(function (x) { out = out.concat(possibleOf([invoiceItem(w, x, wCust)], r.party ? WORDS.possibleOther : WORDS.possibleNoName)); }); }
      }
      waveDocs[i] = out;
    });
  }
  return ok({ company: w.company, bank_docs: bankDocs, wave_docs: waveDocs, notes: notes });
}

// only a path the Hub's own uploader makes for THIS line (bank_transaction/<line id>/<name>), never another folder; the path stays here
function lineFilePathOk(f) {
  var path = String((f && f.storage_path) || '');
  return path.indexOf(LINE_FILE_PARENT + '/' + f.parent_id + '/') === 0 && !/\.\.|\/\//.test(path);
}

// Open ONE file attached to a bank line: the file and its line checked again (this company, visible to this person), a history line, then
// a 60-second link. The storage path never leaves the server. w = lineDocuments' w + { raw, audit }
export async function lineFileOpen(w, body) {
  var id = String(body.id || '');
  if (!isUuid(id)) { return no('Pick a file.'); }
  var fr = await w.db.from('attachments').select('*').eq('id', id).eq('parent_type', LINE_FILE_PARENT).maybeSingle();
  if (fr.error) { return missingDb(fr.error) ? no('That file is not a ' + SHORT[w.company] + ' file you can see.', 404) : readFail('The file'); }
  var f = fr.data;
  if (!f || f.parent_type !== LINE_FILE_PARENT || !isUuid(String(f.parent_id || '')) || f.is_private === true) { return no('That file is not a ' + SHORT[w.company] + ' file you can see.', 404); }
  var lr = await w.db.from('bank_transactions').select(LINE_COLS).eq('id', f.parent_id).eq('wave_business_id', w.companyId).maybeSingle();
  if (lr.error) { return readFail('The bank line'); }
  if (!lr.data || !lineVisible(w, lr.data) || (w.floor && d10(lr.data.date) < w.floor)) { return no('That file is not a ' + SHORT[w.company] + ' file you can see.', 404); }
  var path = String(f.storage_path || '');
  if (!lineFilePathOk(f)) { return no(WORDS.lineFileElsewhere, 409); }
  // the history line FIRST, checked: no history line → no link (the fail-soft audit is not proof it was written)
  var logged = typeof w.auditStrict === 'function' ? await w.auditStrict('document_opened', 'bank_transaction_file', id, { company: w.company, line: f.parent_id, file: String(f.file_name || '').substring(0, 200), via: 'tax portal' }) : false;
  if (logged !== true) { return no(WORDS.auditFailed, 503); }
  var sg = await w.raw.storage.from(LINE_FILE_BUCKET).createSignedUrl(path, SIGNED_LINK_SECONDS);
  if (!sg || sg.error || !sg.data || !sg.data.signedUrl) { return no('The file could not be opened right now. It may have been removed from storage.', 503); }
  return ok({ url: sg.data.signedUrl, name: f.file_name || 'file', expires_in: SIGNED_LINK_SECONDS });
}
