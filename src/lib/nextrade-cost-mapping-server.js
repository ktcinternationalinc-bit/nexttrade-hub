import { unitKey } from './profitability';
import { validSelectionDate } from './profitability-report-selections-server';
import { loadNextradeInvoicesForCosts, NEXTRADE_EVIDENCE_BUSINESS as NEXTRADE_WAVE_SOURCE } from './nextrade-invoice-evidence';
import { nextradeCostAvailability } from './nextrade-cost-availability';
import { loadCashProfitability, attachNexttradeProductCosts } from './profitability-cash-source';
import { payrollBillScope, payrollFilteredDb } from './payroll-bills';
import { loadActiveNextradeMatches } from './nextrade-exact-cost-server';
import { loadNextradeOwnGroups, listBillNameCandidates, saveNtGroup, setNtGroupBillName, addNtGroupEstimate } from './nextrade-own-groups-server';
import { ntGroupIndex, unmappedProducts, suggestNtMapping } from './nextrade-own-groups';

export const NEXTRADE_MAPPING_COMPANY = 'NEXTRADE_BOOKS';
export const NEXTRADE_MAPPING_UNITS = ['lb', 'kg', 't', 'yd', 'lm'];
export const NEXTRADE_MAPPING_LIMITS = { request_bytes: 8192, page_size: 200, records: 10000, read_bytes: 20000000, products: 2000 };
const COLUMNS = 'company_id,product_code,unit,group_id,revision,created_at,updated_at';
// NT own groups (Claude, Max 4 Dec): nt_group_id exists once sql/nextrade-own-product-groups.sql is run; before that the old columns are read.
const COLUMNS_NT = COLUMNS + ',nt_group_id';
const missingColumn = e => ['42703', 'PGRST204'].includes(e?.code) || /nt_group_id/.test(String(e?.message || ''));
export const NEXTRADE_MAPPING_ACTIONS = ['list', 'set', 'group_save', 'group_bill_name', 'group_estimate', 'group_bill_names', 'line_cost'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const validCode = v => typeof v === 'string' && v.length > 0 && v.length <= 200 && v === v.trim()
  && !/[\u0000-\u001f\u007f]/.test(v) && !['__proto__', 'prototype', 'constructor'].includes(v.toLowerCase());
const restricted = line => line.payroll === true || line.payroll_restricted === true || line.private === true
  || /^(payroll|salary|salaries|wages)$/i.test(line.category || '');
const money = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))
  && Number.isSafeInteger(Math.round(Number(v) * 100)) ? Math.round(Number(v) * 100) : null;

export async function readNextradeCostMappingRequest(request) {
  if (Number(request.headers.get('content-length')) > NEXTRADE_MAPPING_LIMITS.request_bytes) throw error('Mapping request is too large.', 413);
  if (!request.body) throw error('A JSON request is required.');
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > NEXTRADE_MAPPING_LIMITS.request_bytes) { await reader.cancel(); throw error('Mapping request is too large.', 413); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw error('Invalid JSON request.'); }
  if (!object(body) || !NEXTRADE_MAPPING_ACTIONS.includes(body.action)) throw error('Choose list, set or a NextTrade-only group change.');
  if (body.company_id !== undefined && body.company_id !== NEXTRADE_MAPPING_COMPANY
    || body.company !== undefined && body.company !== NEXTRADE_MAPPING_COMPANY) throw error('Only NextTrade mappings are supported.');
  return body;
}

export function nextradeMappingPeriod(body, floor = null) {
  if (!validSelectionDate(body.from) || !validSelectionDate(body.to) || body.from > body.to
    || body.from < '2019-01-01' || Date.parse(body.to) - Date.parse(body.from) > 3660 * 86400000) throw error('Choose a valid period, no longer than ten years.');
  if (floor !== null && !validSelectionDate(floor)) throw error('The permitted history window could not be verified.', 503);
  return { from: floor && body.from < floor ? floor : body.from, to: body.to };
}

async function pages(query) {
  const rows = [];
  let bytes = 0;
  for (let offset = 0; offset < NEXTRADE_MAPPING_LIMITS.records; offset += NEXTRADE_MAPPING_LIMITS.page_size) {
    const result = await query().range(offset, offset + NEXTRADE_MAPPING_LIMITS.page_size - 1);
    if (result.error || !Array.isArray(result.data)) throw error('Cost mapping evidence could not be loaded. Nothing was changed.', 503);
    bytes += Buffer.byteLength(JSON.stringify(result.data), 'utf8');
    if (bytes > NEXTRADE_MAPPING_LIMITS.read_bytes) throw error('Choose a shorter period; mapping evidence exceeds the supported size.', 413);
    rows.push(...result.data);
    if (result.data.length < NEXTRADE_MAPPING_LIMITS.page_size) return rows;
  }
  throw error('Choose a shorter period; mapping evidence exceeds the supported row count.', 413);
}

function validMapping(row) {
  return object(row) && row.company_id === NEXTRADE_MAPPING_COMPANY && validCode(row.product_code)
    && NEXTRADE_MAPPING_UNITS.includes(row.unit) && (row.group_id === null || UUID.test(row.group_id))
    && (row.nt_group_id === undefined || row.nt_group_id === null || UUID.test(row.nt_group_id)) && !(row.group_id && row.nt_group_id)
    && Number.isSafeInteger(row.revision) && row.revision > 0;
}

// Internal adapter read: productCodes must come from already-authorized invoice lines.
// No aliases, rates, invoice selections or source books are written or returned here.
export async function loadNextradeCostMappings(db, { productCodes }) {
  if (!Array.isArray(productCodes) || productCodes.length > NEXTRADE_MAPPING_LIMITS.products || !productCodes.every(validCode)) throw error('Invalid mapping product scope.');
  const codes = [...new Set(productCodes)], rows = [], seen = new Set();
  let columns = COLUMNS_NT;
  if (codes.length) {
    const probe = await db.from('nextrade_cost_mappings').select(COLUMNS_NT).eq('company_id', NEXTRADE_MAPPING_COMPANY)
      .in('product_code', codes.slice(0, 100)).order('product_code').order('unit').range(0, 0);
    if (probe.error && missingColumn(probe.error)) columns = COLUMNS;
  }
  for (let offset = 0; offset < codes.length; offset += 100) {
    const chunk = codes.slice(offset, offset + 100);
    const found = await pages(() => db.from('nextrade_cost_mappings').select(columns).eq('company_id', NEXTRADE_MAPPING_COMPANY)
      .in('product_code', chunk).order('product_code').order('unit'));
    for (const row of found) {
      const key = JSON.stringify([row.product_code, row.unit]);
      if (!validMapping(row) || !chunk.includes(row.product_code) || seen.has(key)) throw error('Invalid or conflicting saved cost mappings. Reload before retrying.', 503);
      seen.add(key); rows.push(row);
    }
  }
  return rows;
}

export function nextradeProductEvidence(invoices, { from, to }) {
  const products = new Map(), ids = new Set();
  for (const invoice of invoices) {
    if (invoice.company_id !== NEXTRADE_MAPPING_COMPANY || invoice.source_business_id !== NEXTRADE_WAVE_SOURCE
      || invoice.invoice_date < from || invoice.invoice_date > to) continue;
    if (!invoice.id || ids.has(invoice.id) || !Array.isArray(invoice.line_items)) throw error('Invalid or duplicate invoice evidence.', 503);
    ids.add(invoice.id);
    if (restricted(invoice)) continue;
    for (const line of invoice.line_items) {
      if (!object(line) || restricted(line) || line.line_kind !== 'product') continue;
      const code = typeof line.product_code === 'string' ? line.product_code.trim() : '';
      if (!validCode(code)) continue;
      const unit = unitKey(line.unit) || null, key = JSON.stringify([code, unit]);
      if (!products.has(key)) products.set(key, { product_code: code, unit, invoice_ids: new Set(), included_ids: new Set(), line_count: 0,
        units: new Set(), revenue_cents: {}, included_revenue_cents: {}, examples: [] });
      if (products.size > NEXTRADE_MAPPING_LIMITS.products) throw error('Choose a shorter period; too many product codes.', 413);
      const item = products.get(key);
      item.invoice_ids.add(invoice.id); item.line_count++;
      if (invoice.included === true) item.included_ids.add(invoice.id);
      if (typeof line.unit === 'string' && line.unit.trim()) item.units.add(line.unit.trim().slice(0, 80));
      const currency = ['USD', 'CAD', 'EUR'].includes(invoice.currency) ? invoice.currency : 'UNKNOWN';
      const amount = money(line.amount);
      for (const field of ['revenue_cents', ...(invoice.included === true ? ['included_revenue_cents'] : [])]) {
        const previous = item[field][currency] === undefined ? 0 : item[field][currency];
        const next = previous === null || amount === null ? null : previous + amount;
        item[field][currency] = Number.isSafeInteger(next) ? next : null;
      }
      if (item.examples.length < 3) item.examples.push({ invoice_number: invoice.invoice_number, invoice_date: invoice.invoice_date,
        description: String(line.description || '').slice(0, 1000), quantity: line.quantity ?? null, unit: line.unit ?? null });
    }
  }
  return [...products.values()].map(({ invoice_ids, included_ids, units, ...item }) => ({ ...item,
    invoice_count: invoice_ids.size, included_invoice_count: included_ids.size, units: [...units].sort(),
    description_examples: [...new Set(item.examples.map(example => example.description))] }))
    .sort((a, b) => a.product_code.localeCompare(b.product_code) || String(a.unit).localeCompare(String(b.unit)));
}

export async function listNextradeCostMappings(db, body, floor = null, { userId } = {}) {
  const { from, to } = nextradeMappingPeriod(body, floor);
  if (from > to) return { from, to, products: [], groups: [] };
  const invoices = await pages(() => db.from('nextrade_sales_invoices')
    .select('id,company_id,source_business_id,source_key,source_hash,invoice_number,invoice_date,customer,currency,subtotal,tax,total,status,included,revision,line_items')
    .eq('company_id', NEXTRADE_MAPPING_COMPANY).eq('source_business_id', NEXTRADE_WAVE_SOURCE)
    .gte('invoice_date', from).lte('invoice_date', to).order('id'));
  const enriched = await loadNextradeInvoicesForCosts(db, invoices, { floor });
  // Original-evidence validation, not ledger descriptions, supplies product codes.
  const products = nextradeProductEvidence(enriched.invoices.filter((invoice, index) => enriched.results[index].applied), { from, to });
  const rows = await loadNextradeCostMappings(db, { productCodes: [...new Set(products.map(p => p.product_code))] });
  const groups = await pages(() => db.from('pl_product_groups').select('id,display_name').eq('active', true).order('id'));
  const aliases = await pages(() => db.from('pl_group_names').select('group_id,raw_name').eq('active', true).order('id'));
  for (const group of groups) {
    const names = [...new Set(aliases.filter(row => row.group_id === group.id && row.raw_name).map(row => row.raw_name))]
      .sort((a, b) => a.length - b.length || a.localeCompare(b));
    group.display_label = groups.filter(other => other.display_name === group.display_name).length > 1
      ? `${group.display_name} - ${names[0] || group.id.slice(0, 8)}` : group.display_name;
  }
  const mappings = new Map(rows.map(r => [JSON.stringify([r.product_code, r.unit]), r]));
  // NT own groups (Claude, Max 4 Dec) — NextTrade-only groups count as an active mapping target too.
  const ntGroups = await safeOwnGroups(db), ntIdx = ntGroupIndex(ntGroups);
  const mappedProducts = products.map(p => {
    const mapping = mappings.get(JSON.stringify([p.product_code, p.unit])) || null;
    return { ...p, mapping, mapping_active: !!mapping?.group_id && groups.some(g => g.id === mapping.group_id)
      || !mapping?.group_id && !!mapping?.nt_group_id && ntIdx.active.has(mapping.nt_group_id) };
  });
  let costs = [], unavailable = false, exactMatches = null;
  // NT exact match (Claude) — lines matched exactly to supplier bill lines are costed too
  try { exactMatches = await loadActiveNextradeMatches(db); } catch { unavailable = true; }
  if (mappedProducts.some(p => p.mapping_active && p.included_invoice_count > 0) || exactMatches?.length) {
    try {
      // Only the route's verified identity may unlock scoped cost reads. Never
      // accept body.user_id here as a substitute for the authenticated caller.
      if (!userId) throw new Error('Verified cost scope unavailable');
      const payroll = await payrollBillScope(db, userId);
      if (payroll.error) throw new Error('Payroll cost scope unavailable');
      const costDb = payrollFilteredDb(db, payroll);
      // Match the report's full authorized selected population so a narrow month
      // cannot reuse supplier quantities already consumed by another NT invoice.
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const costFrom = floor && floor > '2026-06-01' ? floor : '2026-06-01', costTo = to > today ? to : today;
      const population = await pages(() => db.from('nextrade_sales_invoices')
        .select('id,company_id,source_business_id,source_key,source_hash,invoice_number,invoice_date,customer,currency,subtotal,tax,total,status,included,revision,line_items')
        .eq('company_id', NEXTRADE_MAPPING_COMPANY).eq('source_business_id', NEXTRADE_WAVE_SOURCE).eq('included', true)
        .gte('invoice_date', costFrom).lte('invoice_date', costTo).order('id'));
      const full = await loadNextradeInvoicesForCosts(db, population, { floor });
      const current = new Map(full.invoices.map(i => [i.id, i]));
      for (const invoice of enriched.invoices.filter(i => i.included)) {
        const fresh = current.get(invoice.id);
        if (!fresh || fresh.revision !== invoice.revision || fresh.source_hash !== invoice.source_hash) throw new Error('Cost evidence changed');
      }
      const codes = [...new Set(full.invoices.flatMap(i => i.line_items || []).map(l => typeof l.product_code === 'string' ? l.product_code.trim() : '').filter(validCode))];
      const allMappings = await loadNextradeCostMappings(db, { productCodes: codes });
      const loaded = await loadCashProfitability(costDb, { from: costFrom, to: costTo, floor, includeNexttradeSales: true });
      const costed = attachNexttradeProductCosts(loaded, full.invoices, { floor, nexttradeMappings: allMappings, exactMatches: exactMatches || undefined, ntGroups });
      if (!Array.isArray(costed.nexttrade_product_costs)) throw new Error('Cost results unavailable');
      costs = costed.nexttrade_product_costs;
    } catch { unavailable = true; }
  }
  let extra;
  try { extra = await ntGroupsOverview(db, { floor, ntGroups, groups }); }
  catch { extra = { nt_installed: ntGroups.installed, unmapped: null, nt_groups: [], nt_notes: ['The unmapped list and NextTrade-only groups could not be loaded just now. Refresh to retry.'] }; }
  if (ntGroups.failed) extra.nt_notes = [...(extra.nt_notes || []), 'NextTrade-only groups could not be read; codes mapped to them show cost unknown until Refresh works.'];
  return { from, to, groups, ...extra, products: nextradeCostAvailability(mappedProducts, enriched.invoices.filter((invoice, index) => enriched.results[index].applied), costs, { from, to, floor, unavailable }),
    evidence_scope: { selected_invoice_count: invoices.filter(i => i.included === true).length,
      enriched_invoice_count: enriched.results.filter(r => r.applied).length,
      unresolved_invoice_count: enriched.results.filter((r, index) => invoices[index].included === true && !r.applied).length } };
}

// Never lets a read problem with the new tables break the mapping list or the report: it shows as cost unknown, with a note.
export async function safeOwnGroups(db) {
  try { return await loadNextradeOwnGroups(db); }
  catch { return { installed: false, failed: true, groups: [], billNames: [], estimates: [] }; }
}

// NT own groups (Claude, Max 4 Dec): every unmapped product code since the cut-off (or the person's window), the
// NextTrade-only groups, and a suggestion per code (never saved by itself). Supplier bill names are a separate on-demand
// read (group_bill_names), so the list makes no extra payroll or bill reads.
async function ntGroupsOverview(db, { floor, ntGroups, groups }) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const fullFrom = floor && floor > '2026-06-01' ? floor : '2026-06-01';
  const notes = [];
  const all = await pages(() => db.from('nextrade_sales_invoices')
    .select('id,company_id,source_business_id,source_key,source_hash,invoice_number,invoice_date,customer,currency,subtotal,tax,total,status,included,revision,line_items')
    .eq('company_id', NEXTRADE_MAPPING_COMPANY).eq('source_business_id', NEXTRADE_WAVE_SOURCE)
    .gte('invoice_date', fullFrom).lte('invoice_date', today).order('id'));
  const enrichedAll = await loadNextradeInvoicesForCosts(db, all, { floor });
  const usable = enrichedAll.invoices.filter((invoice, index) => enrichedAll.results[index].applied && !restricted(invoice));
  const codes = [...new Set(usable.flatMap(i => i.line_items || []).map(l => typeof l.product_code === 'string' ? l.product_code.trim() : '').filter(validCode))];
  const allMappings = await loadNextradeCostMappings(db, { productCodes: codes });
  const ntIdx = ntGroupIndex(ntGroups);
  const activeMappings = allMappings.filter(m => m.group_id && groups.some(g => g.id === m.group_id) || !m.group_id && m.nt_group_id && ntIdx.active.has(m.nt_group_id));
  const unmapped = unmappedProducts(usable, activeMappings, { from: fullFrom, to: today }).map(product => ({ ...product,
    // a cleared mapping row keeps its revision, so the next save can follow it
    mapping: allMappings.find(m => m.product_code === product.product_code && m.unit === product.unit) || null,
    suggestion: suggestNtMapping(product, { mappings: activeMappings, ktcGroups: groups, ntGroups: ntGroups.groups, billNames: [] }) }));
  const estimatesVisible = e => !floor || e.effective_from >= floor;
  return { nt_installed: ntGroups.installed, unmapped, unmapped_from: fullFrom, unmapped_to: today, nt_notes: notes,
    nt_groups: ntGroups.groups.map(g => ({ ...g,
      bill_names: ntGroups.billNames.filter(n => n.group_id === g.id && n.active !== false).map(n => ({ raw_name: n.raw_name, created_at: n.created_at })),
      estimates: ntGroups.estimates.filter(e => e.group_id === g.id && estimatesVisible(e))
        .sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)) || String(b.created_at).localeCompare(String(a.created_at))),
      estimates_hidden: ntGroups.estimates.some(e => e.group_id === g.id && !estimatesVisible(e)) })) };
}

// Supplier goods-line names a NextTrade-only group may use (payroll-scoped, inside the person's dates), marked with
// the KTC group or NextTrade-only group that already uses each name.
export async function ntBillNameList(db, floor, userId) {
  if (!userId) throw error('Verified identity is required.', 401);
  const payroll = await payrollBillScope(db, userId);
  if (payroll.error) throw error('Payroll scope could not be verified. Nothing was shown.', 503);
  const ntGroups = await loadNextradeOwnGroups(db);
  const groups = await pages(() => db.from('pl_product_groups').select('id,display_name').eq('active', true).order('id'));
  const ktcNames = await pages(() => db.from('pl_group_names').select('group_id,name_key,source,active').eq('source', 'bill').eq('active', true).order('id'));
  const groupName = new Map(groups.map(g => [g.id, g.display_name]));
  return { bill_names: await listBillNameCandidates(payrollFilteredDb(db, payroll), floor, {
    ktcBillNames: ktcNames.filter(n => groupName.has(n.group_id)).map(n => ({ name_key: n.name_key, group_name: groupName.get(n.group_id) })),
    ntBillNames: ntGroups.billNames }) };
}

export async function nextradeGroupChange(db, body, actor, floor, userId) {
  if (body.action === 'group_bill_names') return ntBillNameList(db, floor, userId);
  if (body.action === 'group_save') return saveNtGroup(db, body, actor);
  if (body.action === 'group_estimate') return addNtGroupEstimate(db, body, actor, floor);
  // Adding a name is checked against the same list the person sees (payroll-scoped, with KTC's names marked); the database checks again.
  if (body.action === 'group_bill_name') return setNtGroupBillName(db, null, body, actor, floor,
    body.bill_action === 'add' ? (await ntBillNameList(db, floor, userId)).bill_names : []);
  throw error('Unknown NextTrade-only group change.');
}

export async function setNextradeCostMapping(db, body, actor, floor = null) {
  const { from, to } = nextradeMappingPeriod(body, floor);
  if (from > to) throw error('No invoice evidence is visible in this period.', 403);
  if (!validCode(body.product_code) || !NEXTRADE_MAPPING_UNITS.includes(body.unit)
    || !(body.group_id === null || typeof body.group_id === 'string' && UUID.test(body.group_id))
    || !Number.isSafeInteger(body.revision) || body.revision < 0 || body.revision >= 2147483647 || !UUID.test(actor)) throw error('Supply an exact product code, confirmed unit, group and current revision.');
  // NT own groups (Claude): a NextTrade-only target goes through the new guarded step; a KTC group or a clear keeps the original one.
  const ntTarget = body.nt_group_id !== undefined;
  if (ntTarget && !(body.nt_group_id === null || typeof body.nt_group_id === 'string' && UUID.test(body.nt_group_id)) || ntTarget && body.nt_group_id && body.group_id) throw error('Choose one group: a KTC group or a NextTrade-only group.');
  const result = ntTarget
    ? await db.rpc('hub_set_nextrade_cost_mapping_target', { p: { company_id: NEXTRADE_MAPPING_COMPANY,
      product_code: body.product_code, unit: body.unit, group_id: body.group_id, nt_group_id: body.nt_group_id, revision: body.revision, actor, floor, from, to } })
    : await db.rpc('hub_set_nextrade_cost_mapping', { p: { company_id: NEXTRADE_MAPPING_COMPANY,
      product_code: body.product_code, unit: body.unit, group_id: body.group_id, revision: body.revision, actor, floor, from, to } });
  if (result.error) {
    const msg = result.error.message || '';
    if (/MAPPING_CONFLICT/.test(msg) || result.error.code === '23505') throw error('Mapping changed. Reload before saving.', 409);
    if (/MAPPING_EVIDENCE/.test(msg)) throw error('No authorized invoice evidence confirms this code and unit.', 403);
    if (/MAPPING_GROUP|MAPPING_INVALID/.test(msg)) throw error('The mapping or selected active product group is invalid.');
    throw error('Cost mapping could not be saved. Reload before retrying.', 503);
  }
  const row = result.data?.row;
  if (!validMapping(row) || row.product_code !== body.product_code || row.unit !== body.unit
    || row.group_id !== body.group_id || ntTarget && (row.nt_group_id ?? null) !== body.nt_group_id
    || row.revision !== body.revision + 1) throw error('Mapping outcome could not be confirmed. Reload before retrying.', 503);
  return { row };
}
