// NextTrade-only product groups (Max 4 Dec 2026): database reads and the guarded saves.
// Until sql/nextrade-own-product-groups.sql is run, reads answer "not installed" and costing is unchanged.
import { nameKey, billLineUnit } from './profitability';
import { billLineOrigin } from './nextrade-exact-cost';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { NT_COST_SOURCES, validNtGroup } from './nextrade-own-groups';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const notInstalled = e => ['PGRST205', '42P01', '42703', 'PGRST204'].includes(e?.code);
// Reads (GM 4 Dec, same rule as the exact-cost and typed line-cost reads): ONLY "table does not exist" means
// "not installed"; a missing column, permission, timeout or connection error fails closed (no report, no list).
const tableMissing = e => ['PGRST205', '42P01'].includes(e?.code);
const PAGE = 1000, MAX_ROWS = 50000;

async function pages(query, label) {
  const rows = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const result = await query().range(offset, offset + PAGE - 1);
    if (result.error) { if (tableMissing(result.error)) return null; throw error(label + ' could not be loaded. Nothing was changed.', 503); }
    rows.push(...(result.data || []));
    if (!result.data || result.data.length < PAGE) return rows;
  }
  throw error(label + ' exceed the supported size.', 413);
}

// { installed, groups, billNames, estimates } — installed:false when the SQL has not been run yet.
export async function loadNextradeOwnGroups(db) {
  const groups = await pages(() => db.from('nextrade_product_groups')
    .select('id,display_name,cost_source,active,revision,created_at,updated_at').eq('company_id', 'NEXTRADE_BOOKS').order('id'), 'NextTrade-only groups');
  if (groups === null) return { installed: false, groups: [], billNames: [], estimates: [] };
  const billNames = await pages(() => db.from('nextrade_product_group_bill_names')
    .select('id,group_id,name_key,raw_name,active,created_at,removed_at,remove_reason').order('id'), 'NextTrade-only group bill names');
  const estimates = await pages(() => db.from('nextrade_product_group_estimates')
    .select('id,group_id,unit,cost_per_unit,currency,effective_from,note,created_at').order('id'), 'NextTrade-only group estimates');
  if (billNames === null || estimates === null) return { installed: false, groups: [], billNames: [], estimates: [] };
  if (!groups.every(validNtGroup)) throw error('Invalid NextTrade-only group rows. Reload before retrying.', 503);
  return { installed: true, groups, billNames, estimates: estimates.map(e => ({ ...e, cost_per_unit: Number(e.cost_per_unit) })) };
}

// Supplier goods-line names the person may see (payroll-scoped reader, inside the window, KTC US books or none),
// with which KTC groups already use each name and whether a NextTrade-only group has it.
export async function listBillNameCandidates(billDb, floor, { ktcBillNames = [], ntBillNames = [] } = {}) {
  const since = floor && floor > '2026-01-01' ? floor : '2026-01-01';
  const bills = await pages(() => billDb.from('vendor_bills').select('id,vendor_name,bill_date,record_status,disputed,wave_business_id')
    .eq('record_status', 'active').gte('bill_date', since).order('id'), 'Supplier bills');
  if (bills === null) throw error('Supplier bills could not be loaded.', 503);
  const usable = new Map(bills.filter(b => b.disputed !== true && (!b.wave_business_id || b.wave_business_id === US_WAVE_BUSINESS_ID)).map(b => [b.id, b]));
  const ids = [...usable.keys()], lines = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const found = await pages(() => billDb.from('vendor_bill_lines').select('id,bill_id,line_kind,description,qty,unit')
      .in('bill_id', chunk).eq('line_kind', 'item').order('id'), 'Supplier bill lines');
    if (found === null) throw error('Supplier bill lines could not be loaded.', 503);
    lines.push(...found);
  }
  const ktc = new Map();
  ktcBillNames.forEach(n => { if (!ktc.has(n.name_key)) ktc.set(n.name_key, new Set()); ktc.get(n.name_key).add(n.group_name); });
  const nt = new Map(ntBillNames.filter(n => n.active !== false).map(n => [nameKey(n.raw_name), n.group_id]));
  const out = new Map();
  for (const line of lines) {
    const key = nameKey(line.description), bill = usable.get(line.bill_id), unit = billLineUnit(line);
    if (!key || !bill || !unit) continue;
    if (!out.has(key)) out.set(key, { name_key: key, raw_names: new Map(), line_count: 0, quantity: 0, units: new Set(), vendors: new Set(),
      first_bill: bill.bill_date, last_bill: bill.bill_date });
    const item = out.get(key);
    item.line_count++; item.units.add(unit); item.vendors.add(String(bill.vendor_name || '').slice(0, 80));
    const raw = String(line.description || '').trim().slice(0, 500);
    item.raw_names.set(raw, (item.raw_names.get(raw) || 0) + 1);
    if (Number.isFinite(Number(line.qty))) item.quantity += Number(line.qty);
    if (bill.bill_date < item.first_bill) item.first_bill = bill.bill_date;
    if (bill.bill_date > item.last_bill) item.last_bill = bill.bill_date;
  }
  return [...out.values()].map(({ raw_names, units, vendors, ...item }) => {
    const raw = [...raw_names.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    return { ...item, raw_name: raw, quantity: Math.round(item.quantity * 1000) / 1000, units: [...units].sort(), vendors: [...vendors].sort(),
      origin: billLineOrigin(raw), ktc_group: ktc.has(item.name_key) ? [...ktc.get(item.name_key)].sort().join(', ') : null,
      nt_group_id: nt.get(item.name_key) || null };
  }).sort((a, b) => b.line_count - a.line_count || a.raw_name.localeCompare(b.raw_name));
}

const RPC_MESSAGES = {
  NT_GROUP_INVALID: 'Check the name, cost source, unit, rate and date, then try again.',
  NT_GROUP_CONFLICT: 'This group changed since you loaded it. Refresh before saving.',
  NT_GROUP_NOT_FOUND: 'That group or bill name was not found. Refresh and try again.',
  NT_GROUP_INACTIVE: 'This group is switched off. Switch it on first.',
  NT_GROUP_NAME_KTC: 'A KTC product group already uses that name. Map the code to the KTC group instead, or choose a different name.',
  NT_GROUP_NAME_TAKEN: 'That name is already used by another NextTrade-only group.',
  NT_GROUP_NAME_UNKNOWN: 'No supplier goods line with that name is visible to you. Pick a name from the list.',
};
async function rpc(db, name, p) {
  const result = await db.rpc(name, { p });
  if (result.error) {
    if (notInstalled(result.error) || /function .* does not exist/i.test(result.error.message || '')) throw error('NextTrade-only groups are not switched on yet: sql/nextrade-own-product-groups.sql has to be run once.', 503);
    const code = /NT_GROUP_[A-Z_]+/.exec(result.error.message || '')?.[0];
    if (code && RPC_MESSAGES[code]) throw error(RPC_MESSAGES[code], code === 'NT_GROUP_CONFLICT' ? 409 : 400);
    throw error('The change could not be saved. Refresh before retrying.', 503);
  }
  if (!result.data?.row) throw error('The saved change could not be confirmed. Refresh before retrying.', 503);
  return result.data.row;
}

export async function saveNtGroup(db, body, actor) {
  if (!UUID.test(actor || '') || typeof body.display_name !== 'string' || !NT_COST_SOURCES.includes(body.cost_source)
    || typeof body.active !== 'boolean' || !Number.isSafeInteger(body.revision) || body.revision < 0
    || !(body.id === null || body.id === undefined || UUID.test(body.id))) throw error('Give the group a name, where its cost comes from and the current revision.');
  const name = body.display_name.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) throw error('A group name needs 2 to 120 characters.');
  return { group: await rpc(db, 'hub_save_nextrade_product_group', { actor, id: body.id || null, revision: body.revision,
    display_name: name, cost_source: body.cost_source, active: body.active }) };
}

export async function setNtGroupBillName(db, billDb, body, actor, floor, candidates) {
  if (!UUID.test(actor || '') || !UUID.test(body.group_id || '') || !['add', 'remove'].includes(body.bill_action)
    || typeof body.raw_name !== 'string' || !body.raw_name.trim()) throw error('Choose a group and a supplier bill name.');
  if (body.bill_action === 'remove' && (typeof body.reason !== 'string' || body.reason.trim().length < 3)) throw error('Say why the name is removed (at least 3 characters).');
  if (body.bill_action === 'add') {
    const visible = (candidates || await listBillNameCandidates(billDb, floor)).find(c => c.name_key === nameKey(body.raw_name));
    if (!visible) throw error(RPC_MESSAGES.NT_GROUP_NAME_UNKNOWN);
    if (visible.ktc_group) throw error(RPC_MESSAGES.NT_GROUP_NAME_KTC);
  }
  return { bill_name: await rpc(db, 'hub_set_nextrade_group_bill_name', { actor, group_id: body.group_id, action: body.bill_action,
    raw_name: body.raw_name.trim(), reason: body.reason ? String(body.reason).trim() : null, floor: floor || null }) };
}

export async function addNtGroupEstimate(db, body, actor, floor) {
  const rate = typeof body.cost_per_unit === 'number' ? String(body.cost_per_unit) : body.cost_per_unit;
  if (!UUID.test(actor || '') || !UUID.test(body.group_id || '') || !['lb', 'kg', 't', 'yd', 'lm'].includes(body.unit)
    || typeof rate !== 'string' || !/^\d{1,9}(\.\d{1,6})?$/.test(rate) || !(Number(rate) > 0)
    || !/^\d{4}-\d{2}-\d{2}$/.test(body.effective_from || '')) throw error('Give a unit, a cost above zero (up to 6 decimals) and a start date.');
  if (body.effective_from < '2026-06-01') throw error('Estimates start on or after 1 June 2026 (the NextTrade cut-off).');
  if (floor && body.effective_from < floor) throw error('Choose a start date inside your permitted dates.');
  return { estimate: await rpc(db, 'hub_add_nextrade_group_estimate', { actor, group_id: body.group_id, unit: body.unit, cost_per_unit: rate,
    effective_from: body.effective_from, note: typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : null, floor: floor || null }) };
}
