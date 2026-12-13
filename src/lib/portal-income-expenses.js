// Tax portal → Income & expenses (Max 12 Dec 2026, with the Transaction history screenshot: "This is the type of functionality that
// needs to be integrated in this tax portal. We have all of the breakdowns of the income, the expenses. We can change it right in there.
// I need to see also the transactions themselves if I need to.").
// One company, one period: every income and expense category with its lines, debits, credits and amount, read from the SAME books, for the
// SAME dates, as the Profit & Loss (tax-pack-reports segmentsFor: KTC Wave to 31 Oct 2026 then the Hub books; Nextrade Wave cash history to
// 31 May 2026 then Hub bank lines; RTM Hub bank lines) — so the totals here are the P&L's totals. Click a category for its lines; a line of
// KTC's or Nextrade's archived Wave books, or a Hub bank line, can be moved to another category right there.
// Plain JS, no JSX: used by the Tax pack route (server) and by the screen. SWC-safe: var + string concatenation.
import { PAYROLL_RE, waveGroup, cashAccountClass, categoryGroup, cashAdjustFromWave } from './tax-pack-reports';
import { followWords } from './hub-follow'; // v55.83-AHR — a customer deposit split the way KTC transactions holds it

export var IE_GROUP_ORDER = ['income', 'cogs', 'expense', 'other_income', 'other_expense'];
export var IE_GROUP_LABELS = { income: 'Income', cogs: 'Cost of goods sold', expense: 'Expenses', other_income: 'Other income', other_expense: 'Other expenses' };
// the books a line can come from, in the words the screen uses
export var IE_BOOKS = { wave_ktc: 'KTC Wave books (kept in the Hub)', wave_cash: 'Nextrade Wave history (kept in the Hub)', hub_bank: 'Hub bank lines', clickbooks: 'Hub books (ClickBooks)' };
// where a line's category can be changed on this screen (KTC's Hub books from 1 Nov 2026 are changed in Banking → Bank transactions)
export var IE_MOVABLE = { wave_ktc: true, wave_cash: true, hub_bank: true };
export var IE_NOT_CATEGORISED = 'Not categorised yet';
export var IE_MAX_LINES = 5000;
var UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function n(v) { return Number(v || 0); }
function natural(group, debit, credit) { return group === 'income' || group === 'other_income' ? credit - debit : debit - credit; }
function isPayrollName(s) { return PAYROLL_RE.test(String(s || '')); }

// ---------- the category table ----------
// KTC Wave per-account totals (wave_history_ledger_totals) → rows. On the cash basis the P&L adds the visible cash-basis lines
// (change in customer / vendor balances): they are here too, marked, with no lines of their own.
export function ieRowsFromWave(totals, basis) {
  var rows = (totals || []).map(function (a) {
    var g = waveGroup(a); if (!g) { return null; }
    return { source: 'wave_ktc', group: g, account: a.account_name, key: a.account_key || null, lines: n(a.lines), debit_minor: n(a.debit_minor), credit_minor: n(a.credit_minor),
      amount_minor: natural(g, n(a.debit_minor), n(a.credit_minor)), uncategorized: /^Uncategorized/i.test(a.account_type || ''),
      payroll: isPayrollName(a.account_name) || a.account_type === 'Payroll Expense' };
  }).filter(Boolean);
  if (basis === 'cash') {
    cashAdjustFromWave(totals).forEach(function (r) {
      rows.push({ source: 'wave_ktc', group: r.group, account: r.account, key: null, lines: null, debit_minor: null, credit_minor: null, amount_minor: n(r.amount_minor), adjustment: true });
    });
  }
  return rows;
}
// Nextrade Wave cash per-account totals (tax_pack_cash_totals) → rows (balance-sheet accounts left out, as the P&L does)
export function ieRowsFromCash(totals) {
  return (totals || []).map(function (a) {
    var c = cashAccountClass(a.account_name, a.mapped_kind); if (!c.group) { return null; }
    return { source: 'wave_cash', group: c.group, account: a.account_name, key: a.account_key || null, lines: n(a.lines), debit_minor: n(a.debit_minor), credit_minor: n(a.credit_minor),
      amount_minor: natural(c.group, n(a.debit_minor), n(a.credit_minor)), guessed: !!c.guessed, uncategorized: !!c.uncategorized, payroll: isPayrollName(a.account_name),
      moved_lines: n(a.moved_lines) };
  }).filter(Boolean);
}
// ClickBooks (KTC's Hub books from 1 Nov 2026) P&L rows: amounts only — the Hub books' report does not count lines
export function ieRowsFromClickbooks(data) {
  return ((data && data.rows) || []).map(function (r) {
    var t = String(r.type || '').toLowerCase();
    var g = t === 'income' || t === 'revenue' ? 'income' : t === 'other_income' ? 'other_income' : t === 'cogs' || t === 'cost_of_goods_sold' ? 'cogs' : t === 'other_expense' ? 'other_expense' : t === 'expense' ? 'expense' : null;
    return g ? { source: 'clickbooks', group: g, account: r.name, key: null, lines: null, debit_minor: null, credit_minor: null, amount_minor: n(r.amountCents), payroll: isPayrollName(r.name) } : null;
  }).filter(Boolean);
}
// Hub bank lines + the company's categories → rows, counted exactly as the P&L counts them (tax-pack-reports pnlFromBank): pending lines
// and transfers between own accounts left out; a line with no category goes to "review" (not in the totals); a category that is not
// profit & loss (e.g. a loan) is left out.
export function ieRowsFromBank(lines, cats) {
  var byKey = {}; (cats || []).forEach(function (c) { byKey[c.key] = c; });
  var acc = {}; var review = { count: 0, money_in_minor: 0, money_out_minor: 0 };
  (lines || []).forEach(function (l) {
    if (!l || l.pending === true || l.transfer_group_id) { return; }
    var amt = Math.round(n(l.amount_abs) * 100); var isIn = l.direction === 'in';
    var c = byKey[l.company_category]; var g = c ? categoryGroup(c.kind) : null;
    if (!c) { review.count++; if (isIn) { review.money_in_minor += amt; } else { review.money_out_minor += amt; } return; }
    if (!g) { return; }
    var k = g + '|' + c.label;
    var r = acc[k] || (acc[k] = { source: 'hub_bank', group: g, account: c.label, key: c.key, lines: 0, debit_minor: 0, credit_minor: 0, amount_minor: 0, payroll: c.is_payroll === true });
    r.lines++; if (isIn) { r.credit_minor += amt; } else { r.debit_minor += amt; }
    r.amount_minor += natural(g, isIn ? 0 : amt, isIn ? amt : 0);
  });
  return { rows: Object.keys(acc).map(function (k) { return acc[k]; }), review: review };
}

// parts [{ source, rows, review? }] → the table: sections in P&L order, each category with its books, lines, debits, credits and
// amount; the P&L totals (the same sums as tax-pack-reports mergePnl); the lines still to categorise.
export function mergeIncomeExpenses(parts) {
  var sources = []; var byKey = {}; var review = { count: 0, money_in_minor: 0, money_out_minor: 0, by_source: {} };
  (parts || []).forEach(function (p) {
    if (sources.indexOf(p.source) < 0) { sources.push(p.source); }
    (p.rows || []).forEach(function (r) {
      if (!IE_GROUP_LABELS[r.group]) { return; }
      var k = r.group + '|' + r.account;
      var row = byKey[k] || (byKey[k] = { group: r.group, account: r.account, keys: {}, sources: [], amounts: {}, lines: 0, lines_known: true, debit_minor: 0, credit_minor: 0,
        amounts_known: true, amount_minor: 0, payroll: false, adjustment: false, uncategorized: false, guessed: false, moved_lines: 0 });
      if (row.sources.indexOf(r.source) < 0) { row.sources.push(r.source); }
      if (r.key) { row.keys[r.source] = r.key; }
      row.amounts[r.source] = n(row.amounts[r.source]) + n(r.amount_minor);
      if (r.lines === null || r.lines === undefined) { row.lines_known = false; } else { row.lines += n(r.lines); }
      if (r.debit_minor === null || r.debit_minor === undefined) { row.amounts_known = false; } else { row.debit_minor += n(r.debit_minor); row.credit_minor += n(r.credit_minor); }
      row.amount_minor += n(r.amount_minor);
      if (r.payroll) { row.payroll = true; } if (r.adjustment) { row.adjustment = true; } if (r.uncategorized) { row.uncategorized = true; } if (r.guessed) { row.guessed = true; }
      row.moved_lines += n(r.moved_lines);
    });
    if (p.review) { review.count += n(p.review.count); review.money_in_minor += n(p.review.money_in_minor); review.money_out_minor += n(p.review.money_out_minor); review.by_source[p.source] = p.review; }
  });
  var sections = IE_GROUP_ORDER.map(function (g) {
    var rows = Object.keys(byKey).map(function (k) { return byKey[k]; }).filter(function (r) { return r.group === g && (r.amount_minor !== 0 || r.lines > 0); })
      .sort(function (a, b) { return a.account < b.account ? -1 : a.account > b.account ? 1 : 0; });
    var t = { lines: 0, debit_minor: 0, credit_minor: 0, total_minor: 0 };
    rows.forEach(function (r) { t.lines += r.lines; t.debit_minor += r.amounts_known ? r.debit_minor : 0; t.credit_minor += r.amounts_known ? r.credit_minor : 0; t.total_minor += r.amount_minor; });
    return { group: g, label: IE_GROUP_LABELS[g], rows: rows, lines: t.lines, debit_minor: t.debit_minor, credit_minor: t.credit_minor, total_minor: t.total_minor };
  });
  function tot(g) { var s = sections.filter(function (x) { return x.group === g; })[0]; return s ? s.total_minor : 0; }
  var lines = 0; sections.forEach(function (s) { lines += s.lines; });
  return { sources: sources, sections: sections, lines: lines,
    income_minor: tot('income'), cogs_minor: tot('cogs'), gross_profit_minor: tot('income') - tot('cogs'), expense_minor: tot('expense'),
    other_income_minor: tot('other_income'), other_expense_minor: tot('other_expense'),
    net_minor: tot('income') - tot('cogs') - tot('expense') + tot('other_income') - tot('other_expense'), review: review };
}

// ---------- the lines behind one category ----------
// each line: { date, source, account, description, party, ref, bank, debit_minor, credit_minor, move: null | { book, ... }, moved_from,
//   doc: null | { kind: 'wave', bill, invoice, party } | { kind: 'bank', id }, no_doc, rule: null | { ... } }
// move = what the server needs to move THIS line (null = it cannot be moved here, with why in no_move).
// doc  = what the server needs to find THIS line's documents (v55.83-AGZ; null = the Hub holds none for it, with why in no_doc).
// rule = what a "Make a rule" form starts from (Hub bank lines only — rules never touch the Wave history).
// v55.83-AHO — Max 13 Dec: "I have to know what account it's from". In Wave the bank or card is only on the other side of the
// transaction (the Cash and Bank / Credit Card row); the category line carries the category. rows = every KTC Wave line of the period
// (wave_history_ledger_lines, line moves applied — a move never goes to a bank or card). → { wave transaction id: [bank / card names] }
var WAVE_BANK_TYPES = { 'Cash and Bank': true, 'Credit Card': true };
export function waveBanksByTxn(rows) {
  var out = {};
  (rows || []).forEach(function (r) {
    if (!r || !r.wave_transaction_id || !WAVE_BANK_TYPES[r.account_type] || !r.account_name) { return; }
    var k = String(r.wave_transaction_id); var list = out[k] || (out[k] = []);
    if (list.indexOf(r.account_name) < 0) { list.push(r.account_name); }
  });
  return out;
}
// banks (optional) = waveBanksByTxn(every line of the period). A line with no bank or card in its transaction (a journal entry, payroll)
// shows what Wave says is on the other side instead (other_side).
export function ieLinesFromWave(lines, banks) {
  return (lines || []).map(function (l) {
    var hasTxn = !!(l.wave_transaction_id && String(l.wave_transaction_id) !== '');
    var own = hasTxn && banks ? (banks[String(l.wave_transaction_id)] || []) : [];
    var billNo = cleanNo(l.bill_number); var invNo = cleanNo(l.invoice_number);
    // v55.83-AHR — a piece of a customer deposit that follows KTC transactions: it says so, and it is changed there (never moved here)
    var hf = l.hub_follow || null; var hfInv = hf && (hf.kind === 'sales_hub' || hf.kind === 'ar') && hf.refs && hf.refs.length ? hf.refs.join('; ') : null;
    if (hf) { hasTxn = false; }
    return { date: l.posted_date, source: 'wave_ktc', account: l.account_name, description: (hf ? followWords(hf) + ' — ' : '') + [l.description, l.line_description].filter(Boolean).join(' — '),
      party: l.customer || l.vendor || (hf && hf.kind === 'credit' && hf.refs ? hf.refs.join(', ') : ''), ref: l.invoice_number ? 'Invoice ' + l.invoice_number : l.bill_number ? 'Bill ' + l.bill_number : hfInv ? 'Invoice ' + hfInv : (l.transaction_ref || ''), bank: own.join(' + '),
      hub_follow: hf,
      other_side: own.length ? '' : String(l.other_accounts || '').substring(0, 200),
      debit_minor: n(l.debit_minor), credit_minor: n(l.credit_minor), wave_transaction_id: l.wave_transaction_id || null,
      move: hasTxn ? { book: 'wave_ktc', month: l.month_start, row: l.source_row } : null, no_move: hf ? 'This part follows KTC transactions — change it there (match or unmatch the deposit, or use the credit).' : hasTxn ? null : 'This Wave line has no transaction number.',
      doc: billNo || invNo ? { kind: 'wave', bill: billNo, invoice: invNo, party: String(l.vendor || l.customer || '').substring(0, 120) } : null,
      no_doc: billNo || invNo ? null : 'This Wave line carries no bill or invoice number, so there is nothing to look up in the Hub.', rule: null };
  });
}
export function ieLinesFromCash(lines) {
  return (lines || []).map(function (l) {
    return { date: l.posted_date, source: 'wave_cash', account: l.account_name, description: l.description || '', party: '', ref: 'Wave row ' + l.source_row, bank: '',
      debit_minor: n(l.debit_minor), credit_minor: n(l.credit_minor), moved_from: l.moved_from || null, moved_from_key: l.moved_from_key || null,
      move: { book: 'wave_cash', import_id: l.import_id, row: l.source_row }, no_move: null,
      doc: null, no_doc: 'Nextrade’s Wave history lines carry no bill or invoice number, so there is nothing to look up in the Hub.', rule: null };
  });
}
// one Hub bank line (as the Tax pack reads it) → a line; account = its category's label (or "Not categorised yet")
// privateAccounts (optional): { account_id: true } for private accounts — a rule is never made from a private account's line (the Hub's rule)
export function ieLinesFromBank(lines, cats, accountLabels, privateAccounts) {
  var byKey = {}; (cats || []).forEach(function (c) { byKey[c.key] = c; });
  return (lines || []).filter(function (l) { return l && l.pending !== true && !l.transfer_group_id; }).map(function (l) {
    var amt = Math.round(n(l.amount_abs) * 100); var c = byKey[l.company_category];
    var split = l.split_category === true; var real = UUID_RE.test(String(l.id || ''));
    var why = split ? 'This bank line is split across categories on its bill — change it in Purchases.' : !real ? 'This line comes from KTC’s Wave (a send to RTM), not from a Hub bank line.' : null;
    // the bank line itself (a split part points at its line)
    var lineId = split ? String(l.source_transaction_id || '') : String(l.id || '');
    var isLine = UUID_RE.test(lineId);
    var priv = !!(privateAccounts && l.account_id && privateAccounts[l.account_id]);
    return { date: l.posted_date || l.date, source: 'hub_bank', account: c ? c.label : IE_NOT_CATEGORISED, description: l.name || l.merchant_name || '', party: l.merchant_name || '', ref: '',
      bank: (accountLabels && accountLabels[l.account_id]) || '', debit_minor: l.direction === 'in' ? 0 : amt, credit_minor: l.direction === 'in' ? amt : 0,
      category_key: l.company_category || null, move: why ? null : { book: 'hub_bank', id: l.id, category_key: l.company_category || null }, no_move: why,
      doc: isLine ? { kind: 'bank', id: lineId } : null, no_doc: isLine ? null : 'This line comes from KTC’s Wave (a send to RTM): it is not a Hub bank line, so the Hub holds no document for it here.',
      rule: isLine && !priv ? { line_id: lineId, name: String(l.name || '').substring(0, 200), merchant_name: String(l.merchant_name || '').substring(0, 200), direction: l.direction === 'in' ? 'in' : 'out',
        category_key: l.company_category || null, blank: !l.company_category && !split } : null };
  });
}
function cleanNo(v) { var s = String(v === null || v === undefined ? '' : v).trim(); return s && s.length <= 60 ? s : null; }

// ---------- documents on a line (v55.83-AGZ; Max 12 Dec 2026: "it should be facilitated where they integrated with the documents") ----------
export var IE_NO_DOC = 'No document in the Hub';
export var IE_DOC_MAX = 300; // lines per question (the server refuses more)
// one key per line's documents: the same bank line, or the same numbers + party of a Wave line, are asked once
export function ieDocKey(l) {
  var d = l && l.doc; if (!d) { return null; }
  if (d.kind === 'bank') { return 'b:' + d.id; }
  if (d.kind === 'wave') { return 'w:' + [d.bill || '', d.invoice || '', d.party || ''].join('|'); }
  return null;
}
// the lines' documents still to ask for (asked = { key: true }) → questions of at most `max` lines: [{ keys, bank: [id], wave: [{ bill, invoice, party }] }]
export function ieDocRefs(lines, asked, max) {
  var size = max > 0 ? max : IE_DOC_MAX; var seen = {}; var out = []; var cur = null;
  (lines || []).forEach(function (l) {
    var k = ieDocKey(l); if (!k || seen[k] || (asked && asked[k])) { return; }
    seen[k] = true;
    if (!cur || cur.keys.length >= size) { cur = { keys: [], bank: [], wave: [], waveKeys: [] }; out.push(cur); }
    cur.keys.push(k);
    if (l.doc.kind === 'bank') { cur.bank.push(l.doc.id); } else { cur.wave.push({ bill: l.doc.bill || null, invoice: l.doc.invoice || null, party: l.doc.party || '' }); cur.waveKeys.push(k); }
  });
  return out;
}
// the server's answers for one question → { key: [document, …] } (statements: { bank line id: [statement PDF, …] }, from the statements route)
export function ieDocsMerge(q, answer, statements) {
  var out = {};
  q.keys.forEach(function (k) { out[k] = []; });
  var bd = (answer && answer.bank_docs) || {}; var wd = (answer && answer.wave_docs) || [];
  q.bank.forEach(function (id) { out['b:' + id] = [].concat(bd[id] || []).concat((statements && statements[id]) || []); });
  q.waveKeys.forEach(function (k, i) { out[k] = [].concat(wd[i] || []); });
  return out;
}
// the lines of ONE category (by its label) — or, with review, the bank lines with no category yet
export function ieLinesOf(lines, account, review) {
  return (lines || []).filter(function (l) { return review ? l.account === IE_NOT_CATEGORISED && l.source === 'hub_bank' : l.account === account; });
}
export function ieSortLines(lines) {
  return (lines || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
}
export function ieLinesResult(lines) {
  var all = ieSortLines(lines); var dr = 0, cr = 0;
  all.forEach(function (l) { dr += n(l.debit_minor); cr += n(l.credit_minor); });
  return { rows: all.slice(0, IE_MAX_LINES), count: all.length, complete: all.length <= IE_MAX_LINES, debit_minor: dr, credit_minor: cr };
}

// ---------- where a line can move to ----------
// KTC Wave: every income / expense account of KTC's books; Nextrade Wave cash: every account the P&L counts; Hub bank: the company's
// categories. Payroll accounts only for a person who may move payroll (the super admin).
export function ieTargetsFromWave(totals, mayPayroll) {
  var seen = {}; var out = [];
  (totals || []).forEach(function (a) {
    var g = waveGroup(a); if (!g || !a.account_key || seen[a.account_key]) { return; }
    var pay = isPayrollName(a.account_name) || a.account_type === 'Payroll Expense'; if (pay && !mayPayroll) { return; }
    seen[a.account_key] = true; out.push({ key: a.account_key, label: a.account_name, group: g, payroll: pay });
  });
  return sortTargets(out);
}
export function ieTargetsFromCash(totals, mayPayroll) {
  var seen = {}; var out = [];
  (totals || []).forEach(function (a) {
    var c = cashAccountClass(a.account_name, a.mapped_kind); if (!c.group || !a.account_key || seen[a.account_key]) { return; }
    var pay = isPayrollName(a.account_name); if (pay && !mayPayroll) { return; }
    seen[a.account_key] = true; out.push({ key: a.account_key, label: a.account_name, group: c.group, payroll: pay });
  });
  return sortTargets(out);
}
// the keys the Nextrade move may use (every P&L account of the cash history, payroll or not — the payroll rule is checked on its own)
export function iePnlKeysFromCash(totals) {
  return (totals || []).filter(function (a) { return a.account_key && cashAccountClass(a.account_name, a.mapped_kind).group; }).map(function (a) { return a.account_key; });
}
export function ieTargetsFromCategories(cats, mayPayroll) {
  return sortTargets((cats || []).filter(function (c) { return c && c.key && c.active !== false && (mayPayroll || c.is_payroll !== true); })
    .map(function (c) { return { key: c.key, label: c.label, group: categoryGroup(c.kind) || 'not_pnl', payroll: c.is_payroll === true }; }));
}
var TARGET_ORDER = { income: 1, cogs: 2, expense: 3, other_income: 4, other_expense: 5, not_pnl: 6 };
function sortTargets(list) {
  return list.sort(function (a, b) { var d = (TARGET_ORDER[a.group] || 9) - (TARGET_ORDER[b.group] || 9); if (d) { return d; } return a.label < b.label ? -1 : a.label > b.label ? 1 : 0; });
}
export var IE_TARGET_GROUP_LABELS = { income: 'Income', cogs: 'Cost of goods sold', expense: 'Expenses', other_income: 'Other income', other_expense: 'Other expenses', not_pnl: 'Not profit & loss (transfers, loans, owner)' };

// ---------- the server's answers to a move, in plain words ----------
export var IE_MOVE_WORDS = {
  who: 'Your sign-in could not be read. Nothing was changed.',
  reason: 'Say why in one line. Nothing was changed.',
  not_found: 'That line is no longer in the archived books — refresh. Nothing was changed.',
  no_transaction: 'This Wave line has no transaction number, so it cannot be moved on its own. Nothing was changed.',
  excluded: 'This Wave transaction is left out of the books (a duplicate). Nothing was changed.',
  before_window: 'This line is before the history you may see. Nothing was changed.',
  changed: 'This line was changed a moment ago by someone else. Refresh before saving. Nothing was changed.',
  not_income_expense: 'Only income and expense lines move here — bank, card, loan and owner lines stay as Wave filed them. Nothing was changed.',
  target_not_found: 'That account is not in these books. Pick one from the list. Nothing was changed.',
  target_not_income_expense: 'Pick an income or expense account. Nothing was changed.',
  payroll: 'Payroll lines are moved by the super admin only. Nothing was changed.',
  group: 'The lines of this Wave transaction in this account move together. Check every one and confirm. Nothing was changed yet.',
};
export var IE_MOVE_STATUS = { who: 401, reason: 400, not_found: 404, no_transaction: 409, excluded: 409, before_window: 403, changed: 409, not_income_expense: 409,
  target_not_found: 400, target_not_income_expense: 400, payroll: 403, group: 409 };
// KTC: one Wave transaction can have several lines in the same account; Wave's re-file moves them together (Codex 12 Dec 14:42 UTC:
// "show every affected row and require explicit group confirmation before writing"). The words for the confirm step.
export function ieGroupWords(n, account) {
  return 'This Wave transaction has ' + n + ' lines in ' + (account || 'this account') + ', and they move together. Check them below and confirm to move all ' + n + '. Nothing was changed yet.';
}
// A save whose answer was lost (Codex 12 Dec: "distinguish authoritative SQL refusal from unknown transport outcome"; 14:56: a code's shape
// alone does not prove nothing committed — 08007 / 40003 mean the outcome is unknown). Only KNOWN refusals say "Nothing was changed":
// PostgREST request errors (PGRST…, refused before the function runs) and the Postgres classes raised while the function runs, before
// anything commits — 22 (bad data), 23 (constraint), 42 (unknown name / no permission), P0 (raised by the function). Everything else
// (no code, 08 connection, 40 transaction rollback / outcome unknown, 53, 57, XX …) may have come AFTER the move was saved: "not confirmed".
export var IE_MOVE_UNKNOWN = 'The answer did not come back, so it is not confirmed whether the line moved. The lines are read again: check where it is now before trying again (saving again with the old category is refused if it already moved).';
// The same for a bank line's category (v55.83-AGX, Codex 12 Dec 15:32: "apply the same truthful unknown-outcome/readback handling to KTC bank-category updates").
export var IE_SET_UNKNOWN = 'The answer did not come back, so it is not confirmed whether the category changed. The line is read again: check its category now before trying again (saving again with the old category is refused if it already changed).';
export function ieDbRefused(err) { var c = err && err.code ? String(err.code) : ''; return /^PGRST/.test(c) || /^(22|23|42|P0)[0-9A-Z]{3}$/.test(c); }
