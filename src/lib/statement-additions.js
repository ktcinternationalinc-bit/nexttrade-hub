import { blocksStatementAdd, canAddOnDate } from './statement-compare';
import { maskDigits } from './statement-reconcile';

function key(l) { return l.date + '/' + l.amount; }
function label(text) { return maskDigits(String(text || '')).trim().replace(/\s+/g, ' ').slice(0, 120); }
function normalized(text) { return label(text).toLowerCase().replace(/[^a-z0-9]/g, ''); }

// v55.83-ALA — a KTC month also has its Wave record: the lines are then checked against the bank side, and a line that the Wave record
// already has, or that is older than the bank feed, is never proposed
function bankSide(view) {
  return view && view.source !== 'feed' && Array.isArray(view.bank_lines)
    ? { ...view, source: 'feed', hub: view.bank_lines, wave: view.hub.filter(l => l.source === 'wave') } : view;
}

// Only propose groups when the entire current book is an exact subset of
// this statement. Never use a net balance difference to invent a transaction.
export function statementAdditions(d, pdf, ledger) {
  const view = bankSide(ledger);
  const s = d.statement;
  const opening = d.prior ? d.prior.closing_minor : s.opening_approved_by_name ? s.opening_minor : null;
  if (s.status !== 'open' || s.effective !== 'open' || s.changed_lines || d.gap || d.chain_break ||
      d.archive?.reconciled || d.too_many_lines || d.missing_lines?.length || !d.can_open_pdf ||
      !d.rights?.reconcile || !d.rights?.upload || !view?.can_add_line || view.source !== 'feed' ||
      !pdf?.checked || pdf.unread || !pdf.lines?.length || !Number.isSafeInteger(opening) ||
      pdf.opening !== opening || !Number.isSafeInteger(pdf.closing) || pdf.closing !== s.closing_minor ||
      pdf.periodFrom !== s.period_from || pdf.periodTo !== s.period_to ||
      pdf.lastFour !== d.account.last_four || pdf.kind !== d.account.kind) return [];

  const groups = new Map();
  let sum = 0;
  for (const p of pdf.lines) {
    if (!/^\d{4}-\d\d-\d\d$/.test(p.date) || p.date < s.period_from || p.date > s.period_to ||
        !Number.isSafeInteger(p.amount) || !p.amount || Math.abs(p.amount) > 10000000000) return [];
    sum += p.amount;
    if (!groups.has(key(p))) groups.set(key(p), { date: p.date, amount: p.amount, text: label(p.text), count: 0, ids: [] });
    const g = groups.get(key(p));
    g.count++;
    if (label(p.text) !== g.text) g.ambiguous = true;
  }
  if (!Number.isSafeInteger(sum) || sum !== (pdf.closing - opening) * (pdf.kind === 'card' ? -1 : 1)) return [];
  const period = l => l.date >= s.period_from && l.date <= s.period_to;
  const detail = d.lines.filter(period);
  const book = view.hub.filter(period);
  const actual = new Map(detail.map(l => [l.id, l]));
  if (actual.size !== detail.length || book.length !== detail.length) return [];
  for (const h of book) {
    const l = actual.get(h.id), g = groups.get(key(h));
    if (!h.id || !l || l.pending || l.duplicate || l.later_statement_to || l.changed ||
        key(l) !== key(h) || !g || g.ids.length >= g.count) return [];
    actual.delete(h.id);
    g.ids.push(h.id);
    if (normalized(h.text) !== normalized(g.text)) g.ambiguous = true;
  }
  const result = [];
  for (const g of groups.values()) {
    if (g.ids.length === g.count || g.ambiguous || !normalized(g.text)) continue;
    const matched = new Set(g.ids);
    if ([view.hub, d.lines].some(lines =>
      blocksStatementAdd(g, pdf.lines, lines.filter(l => !matched.has(l.id))))) continue;
    if (view.wave && (!canAddOnDate(ledger, g.date, true) || blocksStatementAdd(g, pdf.lines, view.wave))) continue;
    result.push({ ...g, ids: g.ids.sort(), missing: g.count - g.ids.length });
  }
  return result;
}

// Only accept the precise rows and counts shown at confirmation.
export function selectedAdditions(groups, selected) {
  if (!Array.isArray(selected) || !selected.length || selected.length > groups.length) return null;
  const remaining = new Map(groups.map(g => [key(g), g]));
  const approved = [];
  for (const item of selected) {
    const g = item && remaining.get(key(item));
    if (!g || item.text !== g.text || item.count !== g.count || item.missing !== g.missing ||
        !Array.isArray(item.ids) || item.ids.length !== g.ids.length ||
        g.ids.some((id, i) => id !== item.ids[i])) return null;
    remaining.delete(key(g));
    approved.push(g);
  }
  return approved;
}

// v55.83-ALA — the same money on the owner's other bank accounts, for a statement line the Hub does not have. rows: what the Hub found
// near that day ({ company, company_name, last_four, date, amount, text }), never the statement's own account.
//   · other: the other side of the money (in here, out there). sure = one of the two lines names the other account; without that only a
//     single line of 1,000.00 or more on the very same day counts, and the screen says "probably".
//   · again: the same company has the same amount in the same direction on another account: maybe it was entered there by mistake.
const days = (x, y) => Math.abs(Date.parse(x + 'T00:00:00Z') - Date.parse(y + 'T00:00:00Z')) / 86400000;
const names = (text, four) => /^\d{4}$/.test(four || '') && new RegExp('(?:^|\\D)' + four + '(?:\\D|$)').test(String(text || ''));
export function otherSideOf(line, rows, own) {
  const near = (rows || []).filter(r => r && Math.abs(r.amount) === Math.abs(line.amount) && days(r.date, line.date) <= OTHER_SIDE_DAYS &&
    !(r.company === own.company && r.last_four === own.last_four));
  const closest = list => list.slice().sort((x, y) => days(x.date, line.date) - days(y.date, line.date))[0] || null;
  const back = near.filter(r => r.amount === -line.amount);
  const named = back.filter(r => names(line.text, r.last_four) || names(r.text, own.last_four));
  const sameDay = back.filter(r => r.date === line.date);
  const other = named.length ? { ...closest(named), sure: true } : sameDay.length === 1 && Math.abs(line.amount) >= 100000 ? { ...sameDay[0], sure: false } : null;
  const again = other ? null : closest(near.filter(r => r.company === own.company && r.amount === line.amount));
  return { other, again };
}
export const OTHER_SIDE_DAYS = 5;
