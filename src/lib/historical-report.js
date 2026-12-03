export const HISTORICAL_TEMPLATES = {
  customers_weight: { label: 'Customers by shipped weight', unit: 'lb', period: 'year' },
  customers_shipments: { label: 'Customers by shipment count', unit: 'shipments', period: 'year' },
  customers_paid: { label: 'Customers by payments received', unit: 'USD', period: 'year' },
  inbound_products: { label: 'Inbound weight by product and warehouse', unit: 'lb', period: 'year' },
  nextrade_expenses: { label: 'NexTrade operating expenses by category', unit: 'USD', period: 'month' },
};

function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function historicalFilters(input, today) {
  if (!input || !Object.hasOwn(HISTORICAL_TEMPLATES, input.template)) {
    return { error: 'Choose a historical report template.' };
  }
  const template = HISTORICAL_TEMPLATES[input.template];
  const from = input.date_from ?? '2021-01-01';
  const to = input.date_to ?? today;
  const period = input.period ?? template.period;
  const warehouse = input.warehouse ?? 'all';
  const groupFilter = input.group_filter ?? '';
  if (!validDay(from) || !validDay(to) || from > to || to > today || from < '2021-01-01') {
    return { error: 'Choose a valid date range between January 1, 2021 and today.' };
  }
  if (!['overall', 'year', 'month'].includes(period) || !['all', 'Canada', 'Texas'].includes(warehouse)) {
    return { error: 'Choose a supported period and warehouse.' };
  }
  if (warehouse !== 'all' && ['customers_paid', 'nextrade_expenses'].includes(input.template)) {
    return { error: 'Warehouse filtering is available for shipment and inbound reports only.' };
  }
  if (typeof groupFilter !== 'string' || groupFilter.length > 100) return { error: 'Enter a filter of up to 100 characters.' };
  return { ...template, template: input.template, from, to, period, warehouse, groupFilter: groupFilter.trim() };
}

const customerAliases = new Map([
  ['elite', 'Elite Paper'], ['elite paper', 'Elite Paper'],
  ['fzg', 'MAA KIRPA / FZG'], ['fzg global', 'MAA KIRPA / FZG'], ['maa kirpa', 'MAA KIRPA / FZG'],
  ['ktc egypt', 'Al Moustafa / KTC Egypt'], ['al moustafa', 'Al Moustafa / KTC Egypt'],
  ['almoustafa', 'Al Moustafa / KTC Egypt'], ['al moustafa co for import export', 'Al Moustafa / KTC Egypt'],
  ['jai', 'JAI / Jda India Co'], ['jda india co', 'JAI / Jda India Co'],
]);

export function historicalCustomer(value) {
  const name = String(value || '').trim();
  const key = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (/^abu fas[ei]f$/.test(key)) return null;
  return customerAliases.get(key) || name || 'Unknown customer';
}

export function productFamily(value) {
  if (/\b(?:seconds?|2nds?)\b/i.test(value)) return 'Seconds';
  if (/\b(?:thirds?|3rds?)\b/i.test(value)) return 'Thirds';
  return 'Other products';
}

export function summarizeHistoricalReport(filters, entries, notes) {
  const groups = new Map();
  const familyGroups = new Map();
  const textFilter = filters.template.startsWith('customers_') ? historicalCustomer(filters.groupFilter) : filters.groupFilter;
  const normalizedFilter = filters.groupFilter ? (textFilter || filters.groupFilter).toLowerCase() : '';
  for (const entry of entries) {
    if (entry.date < filters.from || entry.date > filters.to) continue;
    if (filters.warehouse !== 'all' && entry.warehouse !== filters.warehouse) continue;
    if (normalizedFilter && !entry.label.toLowerCase().includes(normalizedFilter)) continue;
    const period = filters.period === 'overall' ? 'Overall' : entry.date.slice(0, filters.period === 'year' ? 4 : 7);
    const place = entry.warehouse && filters.template === 'inbound_products' ? entry.warehouse : '';
    const family = filters.template === 'inbound_products' ? productFamily(entry.label) : null;
    const groupKey = JSON.stringify([period, entry.label.toLowerCase(), place]);
    if (!groups.has(groupKey)) groups.set(groupKey, { period, label: entry.label, warehouse: place, items: [], amount: 0 });
    const group = groups.get(groupKey);
    group.amount += entry.amount;
    group.items.push(entry);
    if (family) {
      const familyKey = JSON.stringify([period, place]);
      if (!familyGroups.has(familyKey)) familyGroups.set(familyKey, { period, warehouse: place, combined: 0, other: 0 });
      const split = familyGroups.get(familyKey);
      if (family === 'Other products') split.other += entry.amount;
      else split.combined += entry.amount;
    }
  }
  const rows = [...groups.values()].sort((first, second) =>
    first.period.localeCompare(second.period) || first.warehouse.localeCompare(second.warehouse)
    || second.amount - first.amount || first.label.localeCompare(second.label));
  let previousBucket = null;
  let rank = 0;
  const previousYears = new Map();
  for (const row of rows) {
    const bucket = JSON.stringify([row.period, row.warehouse]);
    if (bucket !== previousBucket) rank = 0;
    previousBucket = bucket;
    row.rank = ++rank;
    row.amount /= filters.unit === 'shipments' ? 1 : 100;
    if (filters.template === 'inbound_products' && filters.period === 'year') {
      const groupKey = JSON.stringify([row.label.toLowerCase(), row.warehouse]);
      const previous = previousYears.get(groupKey);
      row.yearChange = null;
      if (previous && Number(row.period) === Number(previous.period) + 1 && previous.amount > 0
        && `${previous.period}-01-01` >= filters.from && `${row.period}-12-31` <= filters.to) {
        row.yearChange = Math.round((row.amount - previous.amount) / previous.amount * 1000) / 10;
      }
      previousYears.set(groupKey, row);
    }
  }
  const familyRows = [...familyGroups.values()].sort((first, second) =>
    first.period.localeCompare(second.period) || first.warehouse.localeCompare(second.warehouse));
  return { filters, rows, notes, familyRows: familyRows.map(row => ({ ...row, combined: row.combined / 100, other: row.other / 100 })) };
}
