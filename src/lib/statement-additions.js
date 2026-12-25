import { blocksStatementAdd } from './statement-compare';
import { maskDigits } from './statement-reconcile';

function key(l) { return l.date + '/' + l.amount; }
function label(text) { return maskDigits(String(text || '')).trim().replace(/\s+/g, ' ').slice(0, 120); }
function normalized(text) { return label(text).toLowerCase().replace(/[^a-z0-9]/g, ''); }

// Only propose groups when the entire current book is an exact subset of
// this statement. Never use a net balance difference to invent a transaction.
export function statementAdditions(d, pdf, view) {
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
