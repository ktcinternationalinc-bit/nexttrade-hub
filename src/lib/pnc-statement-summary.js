// Shared by the statement archive and transaction importer. Neither path may
// infer a quiet period from an unchanged balance or a lack of readable rows.
const invalid = { error: 'Check the dates, balances and activity detail in the full bank statement.' };
const incomplete = { error: 'Cannot verify the activity and totals. Check that the statement includes every page.' };

export function pncStatementSummary(lines, pageCount, account, parseMoney, forImport = false) {
  const labels = lines.map(line => line.items.map(item => item.s).join(' ').replace(/\s+/g, ' ').trim());
  const start = labels.findIndex(s => /^balance summary$/i.test(s));
  if (start < 0) return null;
  const header = labels[start + 1];
  const wrapped = /^beginning deposits and checks and other ending$/i.test(header);
  if (!wrapped && !/^beginning balance deposits and other additions checks and other deductions ending balance$/i.test(header)) return null;
  const activity = labels.findIndex(s => /^activity detail$/i.test(s));
  const pncChecking = labels.some(s => /^PNC Bank\b/i.test(s)) && labels.some(s => /\bbusiness checking\b/i.test(s));
  if (!pncChecking && (!forImport || activity < 0)) return invalid;
  const values = start + (wrapped ? 3 : 2);
  if (labels.filter(s => /^balance summary$/i.test(s)).length !== 1 ||
      (wrapped && !/^balance other additions deductions balance$/i.test(labels[start + 2])) ||
      lines[values]?.page !== lines[start].page) return invalid;
  const figures = labels[values].replace(/\$\s+/g, '$').split(' ').map(parseMoney);
  if (figures.length !== 4 || figures.some(f => !f || (f.cr && (f.neg || f.dr)))) return invalid;
  const signed = f => f.neg || f.dr ? -f.cents : f.cents;
  const opening = signed(figures[0]), closing = signed(figures[3]);
  const deposits = figures[1].cents, deductions = figures[2].cents;
  if (figures[1].neg || figures[1].dr || figures[2].cr ||
      !account.lastFour || account.kind !== 'bank' || !account.periodFrom || !account.periodTo ||
      account.periodFrom > account.periodTo || account.unread ||
      (account.opening !== null && account.opening !== opening) ||
      (account.closing !== null && account.closing !== closing)) return invalid;

  // Check the physical page too. Two marks on one page cannot cover a missing page.
  const marks = labels.flatMap((s, i) => Array.from(s.matchAll(/\bPage (\d+) of (\d+)\b/gi),
    m => ({ page: lines[i].page, number: Number(m[1]), total: Number(m[2]) })));
  const totals = labels.filter(s => /^Total\s+\d+\s+.*\bTotal\b/i.test(s));
  const quiet = activity < 0;
  // The older single-line layout and transaction-only imports can be unnumbered.
  if (quiet || (wrapped && !forImport) || marks.length) {
    if (marks.length !== pageCount ||
        marks.some((m, i) => m.page !== i + 1 || m.number !== m.page || m.total !== pageCount)) return incomplete;
  }
  if (quiet) {
    if (account.lines.length || opening !== closing || deposits !== 0 || deductions !== 0 ||
        totals.length !== 1 || !/^Total 0 \$?0\.00 Total 0 \$?0\.00$/i.test(totals[0]) ||
        labels.some(s => /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s+.*\d+\.\d{2}\b/.test(s))) return incomplete;
  } else {
    let moneyIn = 0, moneyOut = 0, credits = 0, debits = 0;
    for (const row of account.lines) {
      if (!Number.isSafeInteger(row.amount) || !row.amount ||
          row.date < account.periodFrom || row.date > account.periodTo) return invalid;
      if (row.amount > 0) { moneyIn += row.amount; credits++; }
      else { moneyOut -= row.amount; debits++; }
    }
    // Net alone cannot detect an omitted deposit and withdrawal of equal size.
    if (!account.lines.length || moneyIn !== deposits || moneyOut !== deductions ||
        opening + moneyIn - moneyOut !== closing) return incomplete;
    if (wrapped || forImport || totals.length) {
      const m = totals.length === 1 && totals[0].match(/^Total (\d+) (\S+) Total (\d+) (\S+)$/i);
      if (!m || labels.indexOf(totals[0]) >= activity || Number(m[1]) !== credits || Number(m[3]) !== debits ||
          parseMoney(m[2])?.cents !== deposits || parseMoney(m[4])?.cents !== deductions) return incomplete;
    }
  }
  return { opening, closing, activity, pncChecking };
}
