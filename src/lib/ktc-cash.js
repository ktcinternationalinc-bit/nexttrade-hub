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

// Invoices create a receivable, not cash. Use the settlement side at payment time.
// Leave direct sales, their refunds, fees and the accountant's other P&L entries intact.
export function archiveCash(lines) {
  const journals = new Map();
  for (const l of lines) {
    const id = txn(l);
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
      payroll: l.account_type === 'Payroll Expense' || PAYROLL_RE.test(account),
      uncategorized: /^Uncategorized/i.test(l.account_type || '') });
  }
  return { rows, totals };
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
      own.classification = r.classification;
      if (r.parts) own.parts = r.parts;
    }
  }
  return {lines:kept,copies:posted.length-kept.length};
}

export function bankCash(lines, accounts, categories) {
  const byKey = new Map(categories.map(c => [c.key, c]));
  for (const c of categories) if (c.label && !byKey.has(c.label)) byKey.set(c.label, c);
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
    for (const p of parts) {
      const c = byKey.get(p.category);
      if (c && (c.kind === 'transfer' || c.kind === 'not_pnl')) { excluded++; continue; }
      const kind = c && categoryGroup(c.kind);
      const group = kind || (incoming && !card ? 'income' : 'expense');
      const unknown = !kind || !c.label || /^uncategori[sz]ed/i.test(c.label);
      const account = unknown ? (group === 'income' ? 'Uncategorized Income' : 'Uncategorized Expense') : c.label;
      rows.push({ account, group, uncategorized: unknown, bank: amex && /\d{4}$/.test(r.card_owner || '') ? 'Amex ••' + r.card_owner.slice(-4) : accounts.labels[r.account_id] || 'Bank',
        payroll: !!accounts.payroll[r.account_id] || PAYROLL_RE.test(account),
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
    if (r.payroll) a.payroll = true;
  }
  return Array.from(byAccount.values());
}

export function cashDetails(result, source, accept, who) {
  const banks = waveBanksByTxn(result.archive);
  let leftOut = 0;
  const rows = [];
  for (const r of result.rows) {
    if (!accept(r)) continue;
    if (!who.payroll && (r.payroll || PAYROLL_RE.test(r.line.other_accounts || ''))) { leftOut++; continue; }
    const l = ieLinesFromWave([r.line], banks)[0];
    l.account = r.account;
    l.source = source;
    if (r.bank || r.settlement) {
      l.move = null;
      l.no_move = r.bank ? 'Edit the category in KTC Bank transactions.' : 'This receipt or payment follows its invoice or bill.';
      if (r.bank) { l.bank = r.bank; l.ref = 'KTC bank feed'; }
    }
    rows.push(l);
  }
  return { rows, leftOut };
}
