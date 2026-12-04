// NextTrade-only product groups (Max 4 Dec 2026). Pure helpers, no database access.
// A NextTrade-only group exists only for NextTrade costing: it is never added to KTC's product groups,
// never offered to KTC reports and never changes a KTC number. Its cost comes either from supplier
// bill-line names that no KTC group uses (same purchase rules as any group), or from a typed ESTIMATE.
import { nameKey, unitKey } from './profitability';

const list = v => Array.isArray(v) ? v : [];
export const NT_GROUP_LABEL_PREFIX = 'NextTrade only: ';
export const NT_COST_SOURCES = ['supplier_bills', 'estimate'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const STOP = new Set(['lbs', 'lb', 'yds', 'yd', 'cam', 'tex', 'cambridge', 'texas', 'the', 'and', 'grade', 'stock', 'roll', 'rolls', 'goods', 'inventory']);

export function validNtGroup(row) {
  return !!row && typeof row === 'object' && UUID.test(row.id || '') && typeof row.display_name === 'string'
    && row.display_name.trim().length >= 2 && NT_COST_SOURCES.includes(row.cost_source) && typeof row.active === 'boolean'
    && Number.isSafeInteger(row.revision) && row.revision > 0;
}

// { groups, billNames, estimates } from the database → lookups used by costing and the screen.
export function ntGroupIndex(ntGroups) {
  const groups = list(ntGroups?.groups).filter(validNtGroup);
  const active = new Map(groups.filter(g => g.active).map(g => [g.id, g]));
  const billNames = new Map(), estimates = new Map();
  list(ntGroups?.billNames).filter(n => n && n.active !== false && active.has(n.group_id) && nameKey(n.raw_name)).forEach(n => {
    if (!billNames.has(n.group_id)) billNames.set(n.group_id, []);
    billNames.get(n.group_id).push({ name_key: nameKey(n.raw_name), raw_name: n.raw_name });
  });
  list(ntGroups?.estimates).filter(e => e && active.has(e.group_id)).forEach(e => {
    if (!estimates.has(e.group_id)) estimates.set(e.group_id, []);
    estimates.get(e.group_id).push(e);
  });
  return { all: new Map(groups.map(g => [g.id, g])), active, billNames, estimates };
}

// The newest estimate for this unit and currency that is in force on the invoice date (later date wins; same date → later entry wins).
// An estimate older than the person's permitted window is still used, but its date and id are hidden (same rule as typed product costs).
export function pickNtEstimate(estimates, { unit, currency, date, floor = null }) {
  const u = unitKey(unit);
  const usable = list(estimates).filter(e => unitKey(e.unit) === u && u && e.currency === currency && String(e.effective_from || '') <= String(date || '')
    && Number(e.cost_per_unit) > 0 && Number.isFinite(Number(e.cost_per_unit)))
    .sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const pick = usable[0];
  if (!pick) return null;
  const hidden = !!floor && pick.effective_from < floor;
  return { id: hidden ? null : pick.id, rate: Number(pick.cost_per_unit), unit: u, currency: pick.currency,
    effective_from: hidden ? null : pick.effective_from, history_hidden: hidden };
}

// Supplier-bill groups are given to the NextTrade-only cost assembly as extra groups + bill names.
// A name that a KTC group already uses is never taken (the database refuses it too); it is left out here as well.
export function ntGroupInjection(index, ktcBillNameKeys) {
  const ktc = ktcBillNameKeys instanceof Set ? ktcBillNameKeys : new Set(ktcBillNameKeys || []);
  const groups = [], groupNames = [], skipped = [];
  for (const group of index.active.values()) {
    if (group.cost_source !== 'supplier_bills') continue;
    groups.push({ id: group.id, display_name: NT_GROUP_LABEL_PREFIX + group.display_name, active: true, created_at: group.created_at || null });
    for (const n of index.billNames.get(group.id) || []) {
      if (ktc.has(n.name_key)) { skipped.push({ group_id: group.id, raw_name: n.raw_name }); continue; }
      groupNames.push({ source: 'bill', name_key: n.name_key, raw_name: n.raw_name, group_id: group.id, active: true });
    }
  }
  return { groups, groupNames, skipped };
}

const words = s => nameKey(s).split(' ').filter(w => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
const stem = w => w.replace(/(ies)$/, 'y').replace(/(es|s)$/, '');
const shares = (a, b) => { const x = new Set(words(a).map(stem)); return words(b).map(stem).some(w => x.has(w)); };

// Every product code + unit on any authorized NextTrade invoice from the cut-off, that has no active mapping.
export function unmappedProducts(invoices, mappings, { from, to }) {
  const mapped = new Set(list(mappings).filter(m => m.group_id || m.nt_group_id).map(m => JSON.stringify([m.product_code, m.unit])));
  const out = new Map();
  for (const invoice of list(invoices)) {
    if (invoice.invoice_date < from || invoice.invoice_date > to) continue;
    for (const line of list(invoice.line_items)) {
      if (!line || line.line_kind !== 'product' || line.payroll === true || line.payroll_restricted === true || line.private === true) continue;
      const code = typeof line.product_code === 'string' ? line.product_code.trim() : '';
      if (!code) continue;
      const unit = unitKey(line.unit) || null, key = JSON.stringify([code, unit]);
      if (mapped.has(key)) continue;
      if (!out.has(key)) out.set(key, { product_code: code, unit, first_seen: invoice.invoice_date, last_seen: invoice.invoice_date,
        line_count: 0, included_line_count: 0, quantity: 0, quantity_known: true, invoices: new Set(), origins: new Set(), description_examples: [] });
      const item = out.get(key);
      item.line_count++; if (invoice.included === true) item.included_line_count++;
      item.invoices.add(invoice.id);
      if (invoice.invoice_date < item.first_seen) item.first_seen = invoice.invoice_date;
      if (invoice.invoice_date > item.last_seen) item.last_seen = invoice.invoice_date;
      const q = Number(line.quantity);
      if (Number.isFinite(q) && line.quantity !== null && line.quantity !== '') item.quantity += q; else item.quantity_known = false;
      const prefix = /^(100[123])-/.exec(String(invoice.invoice_number || '').trim());
      item.origins.add(prefix ? prefix[1] : 'other');
      const description = String(line.description || '').slice(0, 300);
      if (item.description_examples.length < 3 && !item.description_examples.includes(description)) item.description_examples.push(description);
    }
  }
  return [...out.values()].map(({ invoices: ids, origins, ...item }) => ({ ...item, invoice_count: ids.size,
    quantity: item.quantity_known ? Math.round(item.quantity * 1000) / 1000 : null, origins: [...origins].sort(),
    unit_known: !!item.unit }))
    .sort((a, b) => String(b.last_seen).localeCompare(String(a.last_seen)) || a.product_code.localeCompare(b.product_code));
}

// A suggestion only — never saved by itself. Order: the same code already mapped in another unit; exactly one
// group (NextTrade-only first, then KTC) sharing a real word; exactly one free supplier bill name (no KTC group)
// from the same warehouse sharing a real word → "make a NextTrade-only group from it".
export function suggestNtMapping(product, { mappings = [], ktcGroups = [], ntGroups = [], billNames = [] } = {}) {
  const text = [product.product_code, ...list(product.description_examples)].join(' ');
  const sameCode = list(mappings).filter(m => m.product_code === product.product_code && m.unit !== product.unit && (m.group_id || m.nt_group_id));
  if (sameCode.length === 1) {
    const m = sameCode[0];
    return m.nt_group_id ? { kind: 'nt', nt_group_id: m.nt_group_id, why: product.product_code + ' in ' + m.unit + ' already uses this group' }
      : { kind: 'ktc', group_id: m.group_id, why: product.product_code + ' in ' + m.unit + ' already uses this group' };
  }
  const nt = list(ntGroups).filter(g => g.active && shares(text, g.display_name));
  if (nt.length === 1) return { kind: 'nt', nt_group_id: nt[0].id, why: 'Name matches "' + nt[0].display_name + '"' };
  const ktc = list(ktcGroups).filter(g => shares(text, g.display_name));
  if (!nt.length && ktc.length === 1) return { kind: 'ktc', group_id: ktc[0].id, why: 'Name matches KTC group "' + ktc[0].display_name + '"' };
  const canada = list(product.origins).includes('1001'), texas = list(product.origins).includes('1002');
  const free = list(billNames).filter(b => !b.ktc_group && !b.nt_group_id && shares(text, b.raw_name)
    && (!canada || texas || b.origin === 'CANADA') && (!texas || canada || b.origin === 'HOUSTON'));
  if (!nt.length && !ktc.length && free.length === 1) {
    const name = words(product.product_code)[0] || words(free[0].raw_name)[0] || product.product_code;
    return { kind: 'new_nt', name: name.charAt(0).toUpperCase() + name.slice(1) + (canada && !texas ? ' (Canada)' : ''),
      bill_name: free[0].raw_name, why: 'Supplier bills "' + free[0].raw_name + '" belong to no KTC group' };
  }
  return null;
}
