// Report-only projection. Original ledger, splits and provider records are never mutated.
import { waveGroup, categoryGroup, PAYROLL_RE } from './tax-pack-reports';
import { ieLinesFromWave, waveBanksByTxn } from './portal-income-expenses';

export const RECEIPTS = 'Customer payments received';
export const RETURNS = 'Customer payments returned or reversed';
const AR = 'System Receivable Invoice';
const AP = 'System Payable Bill';
const PRE = 'Customer Prepayments and Customer Credits';
const payment = /\b(?:AMERICAN EXPRESS|AMEX)\b.*\b(?:ACH PMT|EPAYMENT|PAYMENT|RETRY PYMT)/i;
const chasePayment = /\bCHASE CREDIT CRD\b.*\b(?:AUTOPAY|EPAY|PAYMENT)/i;
const day = r => r.posted_date || r.date;
const cents = r => Math.round(Number(r.amount_abs) * 100);
const txn = l => l.wave_transaction_id || l.transaction_ref;
const dc = l => Number(l.debit_minor || 0) - Number(l.credit_minor || 0);


const isMoney = l => ['Cash and Bank', 'Credit Card', 'Money in Transit'].includes(l.account_type) ||
  /\bWave Payments\b/i.test(l.other_accounts || '');
// KTC category keys can use underscores. A generic saved category must not
// undo the payroll signal on a counterparty, a split, or the bank reference.
const payrollText = value => !!value && PAYROLL_RE.test(String(value).replace(/_/g, ' '));
const isPayroll = l => l.bankPayroll === true || ['Payroll Expense','Due For Payroll'].includes(l.account_type) ||
  [l.account_name,l.other_accounts,l.description,l.line_description,l.memo,l.vendor,l.customer].some(payrollText);
const clean = v => String(v ?? '').trim().toLowerCase();
function documentKey(l) {
  if (l.hub_follow || (l.account_type !== AP && l.account_type !== AR)) return null;
  const bill = l.account_type === AP;
  const no = clean(bill ? l.bill_number : l.invoice_number);
  const party = clean(bill ? l.vendor : l.customer);
  return no && party ? JSON.stringify([l.account_type, no, party]) : null;
}

export function hasWaveSettlements(lines) {
  const paid = new Set(lines.filter(isMoney).map(txn));
  return lines.some(l => paid.has(txn(l)) && documentKey(l));
}

// Keep document evidence apart from posted money. A bill and its payment
// have different transaction IDs and may fall in separate reporting years.
// Never join by amount, contact alone, a guessed number or an invoice date.
export function waveDocumentIndex(lines) {
  const byTxn = new Map(), documents = new Map();
  for (const l of lines) {
    const id = txn(l);
    if (!id) continue;
    if (!byTxn.has(id)) byTxn.set(id, []);
    byTxn.get(id).push(l);
  }
  for (const journal of byTxn.values()) {
    if (journal.some(isMoney)) continue;
    const heads = journal.filter(l => l.account_type === AP || l.account_type === AR);
    for (const head of heads) {
      const key = documentKey(head);
      if (!key) continue;
      const bill = head.account_type === AP;
      const categories = new Map();
      let valid = heads.length === 1 && Number.isSafeInteger(dc(head)) && !!dc(head);
      let sum = 0;
      for (const part of journal) {
        if (part === head || !dc(part)) continue;
        const group = waveGroup(part), account = part.account_name;
        const partNo = clean(bill ? part.bill_number : part.invoice_number);
        const partParty = clean(bill ? part.vendor : part.customer);
        const amount = dc(part);
        if (!group || !clean(account) || part.account_group !== (bill ? 'Expense' : 'Income') ||
            !Number.isSafeInteger(amount) || Math.sign(amount) !== -Math.sign(dc(head)) ||
            (partNo && partNo !== clean(bill ? head.bill_number : head.invoice_number)) ||
            (partParty && partParty !== clean(bill ? head.vendor : head.customer))) valid = false;
        const k = JSON.stringify([group,account]);
        const value = categories.get(k) || { group, account, amount: 0, uncategorized: false };
        value.amount += Math.abs(amount);
        if (/^Uncategorized/i.test(part.account_type || '')) value.uncategorized = true;
        categories.set(k, value);
        sum += amount;
      }
      const document = { date:day(head), payroll:journal.some(isPayroll), amount:Math.abs(dc(head)),
        parts: valid && sum === -dc(head) ? Array.from(categories.values()) : [] };
      if (!documents.has(key)) documents.set(key, []);
      documents.get(key).push(document);
    }
  }
  return documents;
}

function settlement(l, documents, sensitive) {
  const key = documentKey(l);
  const originals = (documents.get(key) || []).filter(d =>
    !d.date || !day(l) || Math.abs(Date.parse(d.date) - Date.parse(day(l))) <= 366 * 86400000);
  const doc = originals.length === 1 && originals[0];
  const payroll = sensitive || originals.some(d => d.payroll);
  const amount = Math.abs(dc(l));
  const clear = doc && doc.parts.length && amount > 0 && amount <= doc.amount &&
    !(Number(l.debit_minor) && Number(l.credit_minor));
  if (!clear || (doc.parts.length > 1 && amount !== doc.amount)) {
    // An unknown bill can conceal payroll. Missing invoice details alone
    // don't make a customer receipt sensitive. Keep actual hints on either.
    return { payroll, restricted: l.account_type === AP && !clear && !l.hub_follow };
  }
  const parts = doc.parts.map(p => {
    const line = doc.parts.length === 1 ? l : { ...l,
      debit_minor: dc(l) > 0 ? p.amount : 0, credit_minor: dc(l) < 0 ? p.amount : 0 };
    return { line, account:p.account, group:p.group, settlement:true, payroll, uncategorized:p.uncategorized };
  });
  return { parts, payroll };
}

// Invoices create a receivable, not cash. Use the settlement side at payment time.
// Leave direct sales, their refunds, fees and the accountant's other P&L entries intact.
export function archiveCash(lines, documents = waveDocumentIndex(lines)) {
  const journals = new Map(), sensitive = new Set();
  let sensitiveEvidence = false;
  for (const l of lines) {
    const id = txn(l);
    if (isPayroll(l)) {
      sensitiveEvidence = true;
      if (id) sensitive.add(id);
    }
    if (!id) continue;
    if (!journals.has(id)) journals.set(id, new Set());
    journals.get(id).add(l.account_type);
  }
  const rows = [];
  const totals = { invoiced: 0, collected: 0, reversed: 0, payments: 0 };
  for (const l of lines) {
    const types = journals.get(txn(l)) || new Set();
    const money = types.has('Cash and Bank') || types.has('Credit Card') || types.has('Money in Transit') ||
      /\bWave Payments\b/i.test(l.other_accounts || '');
    const ar = l.account_type === AR;
    const ap = l.account_type === AP;
    const pre = l.account_type === PRE;
    let payroll = sensitive.has(txn(l)) || isPayroll(l), restricted = false;
    let account = l.account_name;
    let group = waveGroup(l);
    if (ar || ap || pre) {
      if (!money) {
        if (ar) totals.invoiced += dc(l);
        continue;
      }
      if (ar) {
        totals.collected += Number(l.credit_minor || 0);
        totals.reversed += Number(l.debit_minor || 0);
      }
      if (ap || ar) {
        const resolved = settlement(l, documents, payroll);
        if (resolved.parts) { rows.push(...resolved.parts); continue; }
        payroll = resolved.payroll;
        restricted = !!resolved.restricted;
      }
      account = ap ? 'Vendor bills paid' : pre ? 'Customer advances received' : dc(l) > 0 ? RETURNS : RECEIPTS;
      group = ap ? 'expense' : 'income';
    } else {
      if (!group) continue;
      if (!money && (types.has(AR) || types.has(AP) || types.has(PRE))) continue;
      if (dc(l) > 0 && chasePayment.test(l.description || '') && day(l) >= '2025-01-01') continue;
      if (group === 'expense' && payment.test(l.description || '') && dc(l) > 0 && day(l) >= '2025-01-01') {
        totals.payments += dc(l);
        continue;
      }
    }
    rows.push({ line: l, account, group, settlement: ar || ap || pre,
      payroll, restricted,
      uncategorized: /^Uncategorized/i.test(l.account_type || '') });
  }
  // Unpaid invoices and card payments can appear only in the source notes.
  return { rows, totals, sensitiveEvidence };
}

function amexKey(r) {
  return JSON.stringify([day(r), r.authorized_date || null, r.direction, cents(r), r.iso_currency, r.card_owner, r.name]);
}
// Only a 2035 cardholder transaction may be paired with the dedicated 2035 feed.
// Reserve each occurrence once. Keep same-value charges made by different people.
// A mirror already flagged by KTC was removed upstream and never comes through here.
export function cardCopies(lines, labels) {
  const kept = [], slots = new Map();
  const posted = lines.filter(r => !r.pending && r.review_status !== 'duplicate');
  const isCard = (r, mask) => r.bank_source === 'American Express' &&
    (labels[r.account_id] || '').endsWith(mask) && String(r.card_owner || '').endsWith('2035');
  for (const r of posted) {
    if (!isCard(r, '2035')) continue;
    const key = amexKey(r);
    if (!slots.has(key)) slots.set(key, []);
    slots.get(key).push(r);
  }
  for (const r of posted) {
    const pair = isCard(r, '4007') && slots.get(amexKey(r));
    if (!pair || !pair.length) { kept.push(r); continue; }
    const own = pair.shift();
    if (!own.classification && !own.parts && own.category_source !== 'cleared' && !own.category_verified) {
      if (r.classification || r.parts) own.inheritedFromCopy = true;
      own.classification = r.classification;
      if (r.parts) own.parts = r.parts;
    }
  }
  return {lines:kept,copies:posted.length-kept.length};
}

function categoryLookup(categories) {
  const byKey = new Map(categories.map(c => [c.key, c]));
  for (const c of categories) if (c.label && !byKey.has(c.label)) byKey.set(c.label, c);
  return byKey;
}

// Every split repeats the same description and merchant. If one part is
// protected, releasing a sibling can disclose payroll or the parent sum.
export function bankPayrollCheck(accounts, categories, byKey = categoryLookup(categories)) {
  function sensitiveCategory(key) {
    const c = byKey.get(key);
    return c?.is_payroll === true || [key,c?.label,c?.key].some(payrollText);
  }
  return r => !!accounts.payroll?.[r.account_id] ||
    [r.name,r.merchant_name,r.hub_category,r.company_category].some(payrollText) ||
    sensitiveCategory(r.classification) || !!r.parts?.some(p => sensitiveCategory(p.category));
}

export function bankCash(lines, accounts, categories) {
  const byKey = categoryLookup(categories);
  const isBankPayroll = bankPayrollCheck(accounts, categories, byKey);
  const unique = cardCopies(lines, accounts.labels);
  const rows = [];
  let excluded = 0;
  for (const r of unique.lines) {
    const amex = r.bank_source === 'American Express';
    const card = amex || accounts.cards[r.account_id];
    const incoming = r.direction === 'in';
    if (r.amount_abs == null || !Number.isSafeInteger(cents(r)) || !['in','out'].includes(r.direction)) throw Error('Invalid bank line');
    if (r.transfer_group_id ||
        (card && incoming && /^(?:(?:MOBILE|CUSTOMER SERVICE|ONLINE|AUTOPAY|AUTOMATIC) )?PAYMENT[ ,\-]+THANK(?: YOU)?\b/i.test(r.name || '')) ||
        (card && !incoming && /^RETURNED PAYMENT$/i.test(r.name || '')) ||
        (amex && !incoming && /^RETURNED (?:CHECK\/DECLI|AUTOPAY)/i.test(r.name || '')) ||
        (!card && !incoming && (payment.test(r.name || '') || chasePayment.test(r.name || '')))) { excluded++; continue; }
    const parts = r.parts || [{ category: r.classification, minor: cents(r) }];
    if (parts.reduce((s, x) => s + x.minor, 0) !== cents(r)) throw Error('Unbalanced split');
    const payroll = isBankPayroll(r);
    // Invoice allocation can leave the category blank. Inherit only on a
    // balanced, approved customer receipt. Never modify the stored allocation.
    const parent = byKey.get(r.classification);
    const inherit = r.parts && !card && incoming && !payroll && r.classification === 'customer_payment' &&
      parent?.active && parent.kind === 'income' && r.category_source !== 'cleared' &&
      parts.every(p => p.source !== 'cleared' && p.linkedType === 'invoice' &&
        (p.category == null || p.category === r.classification)) &&
      (r.category_verified || r.category_source === 'classification' ||
        (r.category_source == null && parts.some(p => p.category === r.classification)));
    // Use the same guarded category editor as Transactions, with the original
    // classification for its concurrency check. Never edit a parent from a part.
    const bankMove = !payroll && !r.waveRestricted && !r.parts && !r.hasAllocations &&
      !r.inheritedFromCopy && !r.matched_invoice_id && !r.linked_type && !r.linked_id &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r.id || '')
      ? { book: 'hub_bank', id: r.id, category_key: r.classification || null } : null;
    for (const p of parts) {
      const c = inherit && p.category == null ? parent : byKey.get(p.category);
      if (c && (c.kind === 'transfer' || c.kind === 'not_pnl')) { excluded++; continue; }
      const kind = c && categoryGroup(c.kind);
      const group = kind || (incoming && !card ? 'income' : 'expense');
      const unknown = !kind || !c.label || /^uncategori[sz]ed/i.test(c.label);
      const account = unknown ? (group === 'income' ? 'Uncategorized Income' : 'Uncategorized Expense') : c.label;
      rows.push({ account, group, uncategorized: unknown, bank: amex && /\d{4}$/.test(r.card_owner || '') ? 'Amex ••' + r.card_owner.slice(-4) : accounts.labels[r.account_id] || 'Bank',
        payroll, restricted: !!r.waveRestricted, bankMove,
        line: { posted_date: day(r), description: r.name || r.merchant_name, vendor: r.merchant_name,
          credit_minor: incoming ? p.minor : 0, debit_minor: incoming ? 0 : p.minor } });
    }
  }
  return { rows, excluded, copies: unique.copies };
}

export function cashSummary(rows, source) {
  const byAccount = new Map();
  for (const r of rows) {
    const key = r.group + '|' + r.account;
    if (!byAccount.has(key)) byAccount.set(key, { source, account: r.account, group: r.group,
      amount_minor: 0, debit_minor: 0, credit_minor: 0, lines: 0 });
    const a = byAccount.get(key);
    a.lines++;
    a.debit_minor += Number(r.line.debit_minor || 0);
    a.credit_minor += Number(r.line.credit_minor || 0);
    a.amount_minor += (r.group === 'income' || r.group === 'other_income' ? -1 : 1) * dc(r.line);
    if (r.uncategorized) a.uncategorized = true;
    if (r.payroll || r.restricted) a.payroll = true;
  }
  return Array.from(byAccount.values());
}

export function cashDetails(result, source, accept, who) {
  const banks = waveBanksByTxn(result.archive);
  let leftOut = 0;
  const rows = [];
  for (const r of result.rows) {
    if (!accept(r)) continue;
    if (!who.payroll && (r.payroll || r.restricted || PAYROLL_RE.test(r.line.other_accounts || ''))) { leftOut++; continue; }
    const l = ieLinesFromWave([r.line], banks)[0];
    l.account = r.account;
    l.source = source;
    if (r.bank || r.settlement) {
      l.move = r.bankMove || null;
      l.no_move = l.move ? null : r.bank ? 'Review the source or allocation in KTC Bank transactions.' : 'This receipt or payment follows its invoice or bill.';
      if (r.bank) { l.bank = r.bank; l.ref = 'KTC bank feed'; }
    }
    rows.push(l);
  }
  return { rows, leftOut };
}
