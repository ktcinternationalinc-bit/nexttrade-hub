// Transaction imports only. Keep the original PDFs in the browser. The server
// counts identical occurrences per request, so never split one posting date.
export function chunksByDate(rows) {
  const days = new Map();
  for (const row of rows) {
    if (!days.has(row.date)) days.set(row.date, []);
    days.get(row.date).push(row);
  }
  const chunks = [];
  let chunk = [];
  for (const date of Array.from(days.keys()).sort()) {
    const day = days.get(date);
    if (day.length > 2000) return null;
    if (chunk.length && chunk.length + day.length > 1000) {
      chunks.push(chunk);
      chunk = [];
    }
    chunk.push(...day);
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

export async function readTransactionBatch(files, read, progress, stopped) {
  const items = [];
  const seen = new Map();
  for (const file of files) {
    if (stopped()) break;
    const item = { id: items.length, name: file.name, selected: true, confirmed: false, next: 0,
      oneDay: 0, toCheck: [], bank: '',
      imported: 0, existing: 0, updated: 0, skipped: 0, removed: 0, review: 0, moneyIn: 0, moneyOut: 0 };
    items.push(item);
    progress(items.length, file.name);
    if (file.size > 50 * 1024 * 1024) { item.error = 'File exceeds 50 MB.'; continue; }
    try {
      const pdf = await read(file);
      if (!pdf.error && pdf.noActivity && pdf.rows?.length === 0 && pdf.accountMask &&
          pdf.periodFrom && pdf.periodTo && Number.isSafeInteger(pdf.balanceCents)) {
        Object.assign(item, { noActivity: true, selected: false, count: 0, pages: pdf.pages,
          bank: pdf.bankName || '', mask: pdf.accountMask, from: pdf.periodFrom, to: pdf.periodTo,
          balanceCents: pdf.balanceCents, pncChecking: pdf.pncChecking });
        continue;
      }
      if (pdf.error || !pdf.rows?.length) { item.error = pdf.error || 'No transactions found.'; continue; }
      const chunks = chunksByDate(pdf.rows);
      if (!chunks) { item.error = 'More than 2,000 transactions on one date. Review this file separately.'; continue; }
      item.mask = pdf.accountMask || '';
      item.bank = pdf.bankName || '';
      item.pncChecking = pdf.pncChecking;
      item.from = chunks[0][0].date;
      item.to = chunks[chunks.length - 1].slice(-1)[0].date;
      const key = JSON.stringify([item.mask, chunks]);
      if (seen.has(key)) { item.error = 'Same transactions as ' + seen.get(key) + '. Skipped.'; continue; }
      seen.set(key, file.name);
      item.chunks = chunks;
      item.count = pdf.rows.length;
      item.pages = pdf.pages;
      for (const row of pdf.rows) {
        const cents = Math.round(row.amount_abs * 100);
        if (row.direction === 'in') item.moneyIn += cents;
        else item.moneyOut += cents;
      }
    } catch {
      item.error = 'Could not read this PDF. Use an unlocked, text-based bank statement or import a CSV separately.';
    }
  }
  return items.sort((a,b) => (a.from || 'z').localeCompare(b.from || 'z'));
}

// Use the last four printed in each PDF, never substitute the chosen mask.
// Confirmation of an unreadable mask is tied to the current destination.
export function pdfState(item, account) {
  if (item.error) return item.error;
  if (item.done) return 'Saved';
  if (item.saving) return 'Importing…';
  if (item.noActivity && !account) return 'No activity';
  if (!account) return 'Select an account';
  if (account.connection_status === 'archived') return 'Choose an active account';
  if (item.mask && String(account.mask) !== item.mask) return 'Wrong account. PDF ends in ' + item.mask + '.';
  if (item.noActivity) return 'No activity';
  if (!item.mask && item.confirmed !== account.plaid_account_id) return 'Confirm account';
  if (!item.selected) return 'Excluded';
  return 'Ready';
}

// v55.83-AIV — "same amount, one day apart, other words": the line waits for a person. When they say it is a payment of its own, its whole
// group of dates goes again with that one line marked: the server needs every line of a day to count repeats.
export function markTwoPayments(rows, line) {
  let done = false;
  return rows.map(row => {
    if (done || row.two_payments || row.date !== line.date || row.amount_abs !== line.amount_abs || row.direction !== line.direction ||
        row.name !== line.name || String(row.check_number || '') !== String(line.check_number || '')) return row;
    done = true;
    return { ...row, two_payments: true };
  });
}

// account: the destination, or a function (item) => destination, so each PDF can go to the account printed on it.
export async function importTransactionBatch(items, account, send, update, stopped) {
  const accountOf = typeof account === 'function' ? account : () => account;
  const queue = items.filter(item => pdfState(item, accountOf(item)) === 'Ready');
  for (const entry of queue) {
    const item = { ...entry, saving: true, failure: '' };
    let fileRefused = false;
    if (stopped()) return;
    update({ ...item });
    try {
      while (item.next < item.chunks.length) {
        if (stopped()) break;
        const reply = await send({ action: 'import_rows', target_plaid_account_id: accountOf(entry).plaid_account_id,
          source_format: 'pdf', statement_account_last4: item.mask, rows: item.chunks[item.next] });
        if (!reply?.ok) {
          item.failure = reply?.error || 'Import not confirmed. Retry this file.';
          // Only a definite file-level refusal is safe to skip. Other 409s
          // cover closed accounts and company changes affecting the whole queue.
          fileRefused = (reply?.httpStatus === 409 && /^Possible PDF\/CSV overlap\./.test(item.failure)) ||
            (reply?.httpStatus === 400 && /^Every row failed validation\./.test(item.failure));
          break;
        }
        item.imported += reply.imported || 0;
        item.existing += reply.skipped_existing || 0;
        item.oneDay += reply.skipped_one_day || 0;
        const part = item.next;
        item.toCheck = item.toCheck.concat((reply.to_check || []).map(line => ({ ...line, chunk: part })));
        item.updated += reply.descriptions_updated || 0;
        item.skipped += reply.skipped_bad || 0;
        item.removed += reply.duplicates_removed || 0;
        item.review = reply.duplicates_to_review || 0;
        item.next++;
        update({ ...item });
      }
    } catch {
      item.failure = 'The connection was interrupted. Retry to check for saved rows and finish this file.';
    }
    item.saving = false;
    item.done = item.next === item.chunks.length;
    update({ ...item });
    // Stop after an uncertain response. Retrying starts at the first
    // unconfirmed chunk, leaving completed PDFs alone.
    if (item.failure && !fileRefused) break;
  }
}
