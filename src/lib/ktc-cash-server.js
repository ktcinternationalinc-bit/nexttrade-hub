import { KTC_WAVE_LAST_DAY, categoryGroup } from './tax-pack-reports';
import { bankAccounts, bankLines, waveLines } from './tax-pack-server';
import { waveLinesFollow } from './hub-follow-server';
import { combineKtcSources } from './ktc-cash-reconciliation';
import { archiveCash, bankCash, bankPayrollCheck, cashSummary, hasWaveSettlements, waveDocumentIndex } from './ktc-cash';

export const directCash = (company, basis, segment) =>
  company === 'ktc' && basis === 'cash' && segment.to >= '2025-01-01';

const failed = message => ({ fail: message, status: 503 });
const money = cents => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const inRange = (l, s) => (l.posted_date || l.date) >= s.from && (l.posted_date || l.date) <= s.to;

// A category can be new to the Hub and have no matching historical account.
// Use only explicit, audited picks which still agree with the saved transaction.
// Read only the authorized bank rows, never write back a reporting decision.
export async function applyCashPicks(db, lines) {
  const candidates = lines.filter(l => l.category_source === 'classification' && l.classification &&
    !l.category_verified && !l.transfer_group_id && !l.pending && l.review_status !== 'duplicate' &&
    l.bank_source !== 'American Express' && (l.posted_date || l.date) <= KTC_WAVE_LAST_DAY);
  for (let i = 0; i < candidates.length; i += 100) {
    const batch = candidates.slice(i, i + 100);
    const remaining = new Map(batch.map(l => [l.id, l]));
    for (let page = 0; remaining.size; page++) {
      const r = await db.from('hub_audit_log').select('entity_id,details,at,id')
        .eq('entity','bank_transaction').eq('action','category_change')
        .in('entity_id',batch.map(l => l.id)).order('at',{ascending:false}).order('id',{ascending:false})
        .range(page * 500, page * 500 + 499);
      if (r.error || !Array.isArray(r.data)) return failed('Could not check saved KTC category changes. Refresh the report.');
      for (const a of r.data) {
        const line = remaining.get(a.entity_id);
        if (!line) continue;
        remaining.delete(a.entity_id);
        // A stale pick or undo must not revive the previous classification.
        line.cashPick = a.details?.company === 'ktc' && a.details.cash_pick === true && a.details.after === line.classification;
      }
      if (r.data.length < 500) break;
    }
  }
  return { ok: true };
}

async function load(db, who, s) {
  // Include neighbours of the requested dates to catch postings at month and year boundaries.
  const shift = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0,10);
  const from = shift(s.from, -8), to = shift(s.to, 8);
  const archive = await waveLinesFollow(db, from, to);
  if (archive.error || !archive.complete) return failed('The full KTC ledger could not be read.');
  const [feed, accounts, categories] = await Promise.all([
    bankLines(db, 'ktc', from, to), bankAccounts(db, 'ktc'),
    db.from('expense_categories').select('key,label,kind,active')
  ]);
  if (feed.error || accounts.error || categories.error || !categories.data)
    return failed('KTC transactions, accounts, categories could not be read. No partial totals are shown.');
  // 1654 has an existing RTM feed. Keep the overlapping KTC import visible in
  // Transactions for review but out of both income and expense totals here.
  const held = feed.rows.filter(l => l.bank_source === 'PNC' && (accounts.labels[l.account_id] || '').endsWith('1654') &&
    (l.posted_date || l.date) <= '2026-12-02');
  const brokerage = feed.rows.filter(l => l.bank_source === 'Wells Fargo' &&
    !l.classification && /^(Increase|Decrease) from Brokerage activity$/i.test(l.name || ''));
  const internal = feed.rows.filter(l => l.bank_source === 'Wells Fargo' &&
    !l.classification && /^ONLINE TRANSFER (TO|FROM) KTC INTERNATIONAL ENTERPRISES LLC BUSINESS /i.test(l.name || ''));
  const hold = new Set([...held, ...brokerage, ...internal]);
  const eligible = feed.rows.filter(l => !hold.has(l));
  const privateAdditional = Object.keys(accounts.private).some(id => accounts.private[id] && (accounts.labels[id] || '').endsWith('2035'));
  const allowed = l => who.privateAll || (!accounts.private[l.account_id] &&
    !(privateAdditional && l.bank_source === 'American Express' && String(l.card_owner || '').endsWith('2035')));
  // A split or a saved choice can move a matched journal to the bank date.
  // Both sides of a month/year boundary must use the same evidence. Only
  // enrich authorized neighbors, then trim the winning rows to this period.
  const window = { from: who.historyFloor && who.historyFloor > from ? who.historyFloor : from, to };
  const matching = eligible.filter(l => allowed(l) && inRange(l, window)).map(l => ({ ...l }));
  const picks = await applyCashPicks(db, matching);
  if (picks.fail) return picks;
  const byId = new Map(matching.map(l => [l.id, l]));
  const ids = Array.from(byId.keys());
  // Limit concurrency while checking every split. Never count both a parent and its parts.
  for (let i = 0; i < ids.length; i += 500) {
    const queries = [];
    for (let j = i; j < Math.min(ids.length, i + 500); j += 100) {
      queries.push(db.from('bank_transaction_splits').select('bank_transaction_id,category,split_amount,category_source,linked_type')
        .in('bank_transaction_id', ids.slice(j, j + 100)));
    }
    for (const splits of await Promise.all(queries)) {
      if (splits.error || !Array.isArray(splits.data) || splits.data.length >= 1000) return failed('Could not verify all KTC splits.');
      for (const sp of splits.data) {
        const line = byId.get(sp.bank_transaction_id);
        if (!line) continue;
        if (!line.parts) line.parts = [];
        line.hasAllocations = true;
        line.parts.push({ category: sp.category, source: sp.category_source, linkedType: sp.linked_type,
          minor: Math.round(Math.abs(Number(sp.split_amount)) * 100) });
      }
    }
  }
  // A parent amount is authoritative. Duplicate allocation sets can link the
  // same receipt twice. Keep the original splits in storage for review.
  const allocationReview = [];
  for (const line of matching) {
    const parts = line.parts;
    if (!parts || parts.reduce((sum, x) => sum + x.minor, 0) === Math.round(Number(line.amount_abs) * 100)) continue;
    if (inRange(line, s)) allocationReview.push(line);
    if (!line.classification || !parts.every(p => p.category === line.classification)) line.classification = null;
    delete line.parts;
  }
  // A one-year window on each side also covers payments posted before an
  // invoice. Only the document index sees the extra records. Neither cash flow
  // nor the detail rows, report dates or permission window expand.
  const context = [archive.rows];
  if (hasWaveSettlements(archive.rows)) {
    const begin = shift(s.from, -366);
    const floor = who.historyFloor && who.historyFloor > begin ? who.historyFloor : begin;
    const ranges = [[floor, shift(from,-1)], [shift(to,1), shift(s.to,366)]];
    const more = await Promise.all(ranges.filter(([a,b]) => a <= b).map(([a,b]) => waveLines(db,a,b)));
    for (const part of more) {
      if (part.error || !part.complete) return failed('Could not verify KTC payment categories. Refresh the report.');
      context.push(part.rows);
    }
  }
  const documents = waveDocumentIndex(context.flat().filter(l => !who.historyFloor || (l.posted_date || l.date) >= who.historyFloor));
  // A saved bank classification can replace its archive journal. Carry any
  // restriction over to that line without replacing the chosen category.
  const protectedIds = new Set();
  if (!who.payroll) {
    for (const r of archiveCash(archive.rows, documents).rows) {
      if (r.payroll || r.restricted) protectedIds.add(r.line.wave_transaction_id || r.line.transaction_ref);
    }
  }
  // The feed holds approved choices. A read must never promote a suggestion to a saved category.
  const active = new Set(categories.data.filter(c => c.active && categoryGroup(c.kind) &&
    c.label && !/^uncategori[sz]ed/i.test(c.label)).map(c => c.key));
  const merged = combineKtcSources(archive.rows, eligible.map(l => byId.get(l.id) || l), accounts, who.privateAll,
    KTC_WAVE_LAST_DAY, protectedIds, who.payroll ? null : bankPayrollCheck(accounts, categories.data), active);
  return { documents, held: held.filter(allowed), brokerage: brokerage.filter(allowed), allocationReview,
    archive: merged.archive, visible: merged.bank.filter(l => allowed(l) && inRange(l,s)), accounts,
    categories: categories.data, hidden: eligible.filter(l => inRange(l,s) && !allowed(l)).length };
}

// The cache is local to one authorized request. A monthly report reads each source once.
export async function cashSegment(db, who, s, out, range) {
  const whole = range && range.from <= s.from && range.to >= s.to ? range : s;
  const scope = { from: whole.from, to: whole.to };
  const cache = range || {};
  const key = ['ktc-cash', scope.from, scope.to].join('/');
  if (!cache[key]) {
    cache[key] = await load(db, who, scope);
    if (cache[key].hidden) out.private_left_out = (out.private_left_out || 0) + cache[key].hidden;
  }
  const data = cache[key];
  if (data.fail) return data;
  const held = data.held.filter(l => inRange(l,s)).length;
  if (held && out.notes) out.notes.push(held + ' PNC 1654 entries also appear in RTM. These entries await ownership review and are excluded from KTC cash totals.');
  const unallocated = data.brokerage.filter(l => inRange(l,s)).length;
  if (unallocated && out.notes) out.notes.push(unallocated + ' uncategorized brokerage movements are in Bank transactions for review. They are outside operating totals until classified.');
  const badSplits = data.allocationReview.filter(l => inRange(l,s)).length;
  if (badSplits && out.notes) out.notes.push('Please review the splits on ' + badSplits + (badSplits === 1 ? ' bank entry.' : ' bank entries.') + ' Each original payment counts once.');
  const archive = data.archive.filter(l => inRange(l, s));
  const a = archiveCash(archive, data.documents);
  const b = bankCash(data.visible.filter(l => inRange(l, s)), data.accounts, data.categories);
  const rows = a.rows.concat(b.rows);
  // Even a drill response contains period totals in its source notes.
  // Stop before preparing notes, exports, category totals or detail records.
  if (!who.payroll && rows.some(r => r.restricted || (r.settlement && r.payroll))) {
    return { fail: 'A Wave settlement contains payroll or its source could not be verified. Payroll access is required.', status: 403 };
  }
  const summary = cashSummary(rows, s.source);
  const t = a.totals;
  const net = t.collected - t.reversed;
  // Unpaid invoices and excluded card payments can carry payroll even
  // without a corresponding cash row. Omit monetary evidence in that case.
  const showAmounts = who.payroll || (!a.sensitiveEvidence && !rows.some(r => r.payroll));
  const note = showAmounts && s.source === 'wave_ktc' && (t.invoiced || net)
    ? 'Invoices issued ' + money(t.invoiced) + '. Payments received ' + money(t.collected) +
      ' less returns and reversals ' + money(t.reversed) + ' = ' + money(net) +
      ' net received on invoices. Cash less invoiced is ' + money(net - t.invoiced) + ' for comparison only.'
    : '';
  const label = 'KTC posted bank and card transactions with saved history';
  s.label = label;
  s.status = rows.length ? 'available' : 'empty';
  s.evidence = label + '. ' + b.copies + ' repeated Amex entries excluded. ' +
    (showAmounts && t.payments ? money(t.payments) + ' in Amex payments excluded from expenses. ' : '') + note;
  return { rows, archive, summary, note };
}
