// NT exact cost matching — server side of "Match costs to orders (exact)" (NexTrade). Reads only; saving and removing go
// through one guarded database step each (hub_set_nextrade_cost_match / hub_remove_nextrade_cost_match).
import { billLineUnit, nameKey, unitKey } from './profitability';
import { loadNextradeInvoicesForCosts, NEXTRADE_EVIDENCE_BUSINESS } from './nextrade-invoice-evidence';
import { validSelectionDate } from './profitability-report-selections-server';
import { loadCashProfitability, nexttradeKtcSourceKeys } from './profitability-cash-source';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { EXACT_TOLERANCE, apportionBillLine, billLineChange, billLineCostCents, billLineOrigin, exactLineCost, indexMatches, lineMatchStatus, lineMatchesKey, releaseOrigin, roundQty } from './nextrade-exact-cost';

const COMPANY = 'NEXTRADE_BOOKS';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LIMIT = { request_bytes: 8192, page: 500, rows: 20000 };
const MATCH_COLUMNS = 'id,nextrade_invoice_id,invoice_source_hash,line_position,product_code,sold_quantity,unit,bill_id,bill_line_id,quantity,bill_line_qty,bill_line_cost,bill_line_unit,bill_line_description,state,created_by,created_at';
const list = value => Array.isArray(value) ? value : [];
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const num = value => value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null;

export async function readExactCostRequest(request) {
  if (Number(request.headers.get('content-length')) > LIMIT.request_bytes) throw error('Request is too large.', 413);
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > LIMIT.request_bytes) throw error('Request is too large.', 413);
  let body;
  try { body = JSON.parse(text); } catch { throw error('Invalid JSON request.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || !['list', 'match', 'remove'].includes(body.action)) throw error('Choose list, match or remove.');
  return body;
}

async function pages(build, what) {
  const rows = [];
  for (let start = 0; start < LIMIT.rows; start += LIMIT.page) {
    const result = await build().range(start, start + LIMIT.page - 1);
    if (result.error) throw Object.assign(error(what + ' could not be read. Nothing was changed.', 503), { db: result.error });
    rows.push(...list(result.data));
    if (list(result.data).length < LIMIT.page) return rows;
  }
  throw error('Too many ' + what + ' rows for one screen.', 413);
}

// Same period rule as the cost-mapping route (kept here so the two modules do not import each other).
export function exactCostPeriod(body, floor = null) {
  if (!validSelectionDate(body.from) || !validSelectionDate(body.to) || body.from > body.to
    || body.from < '2019-01-01' || Date.parse(body.to) - Date.parse(body.from) > 3660 * 86400000) throw error('Choose a valid period, no longer than ten years.');
  if (floor !== null && floor !== undefined && !validSelectionDate(floor)) throw error('The permitted history window could not be verified.', 503);
  return { from: floor && body.from < floor ? floor : body.from, to: body.to };
}

const notInstalled = e => ['PGRST205', '42P01'].includes(e?.code);

// Every ACTIVE exact match (all periods: pounds left on a bill line count every order).
// null = the table is not installed yet (the SQL has not been run): costing then simply has no exact matches.
export async function loadActiveNextradeMatches(db) {
  try {
    return await pages(() => db.from('nextrade_cost_matches').select(MATCH_COLUMNS).eq('company_id', COMPANY).eq('state', 'active').order('id'), 'Cost matches');
  } catch (e) {
    if (notInstalled(e.db)) return null;
    throw e;
  }
}

async function loadCandidateLines(db, floor) {
  const lines = await pages(() => db.from('vendor_bill_lines').select('id,bill_id,line_kind,description,qty,unit,amount,cost_amount')
    .order('id'), 'Bill lines');
  const ids = [...new Set(lines.map(l => l.bill_id))];
  const bills = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    (await pages(() => db.from('vendor_bills').select('id,bill_number,vendor_name,bill_date,currency,release_number,record_status,validation_status,disputed,wave_business_id,attachment_path')
      .in('id', chunk).order('id'), 'Bills')).filter(b => (!b.wave_business_id || b.wave_business_id === US_WAVE_BUSINESS_ID)
        && (!floor || String(b.bill_date || '') >= floor)).forEach(b => bills.set(b.id, b));
  }
  const usable = lines.filter(l => {
    const b = bills.get(l.bill_id);
    return b && b.record_status === 'active' && b.disputed !== true && l.line_kind === 'item';
  });
  // Keep authorized, unusable evidence for explaining existing matches; never offer it for a new match.
  return { lines: usable, bills, evidenceLines: lines.filter(l => bills.has(l.bill_id)) };
}

function matchView(m, billLines, bills, byBillLine) {
  const bl = billLines.get(m.bill_line_id), bill = bills.get(m.bill_id);
  const share = bl ? apportionBillLine(billLineCostCents(bl), bl.qty, byBillLine.get(m.bill_line_id) || []).get(m.id) : null;
  return { id: m.id, bill_id: m.bill_id, bill_line_id: m.bill_line_id, quantity: num(m.quantity), unit: m.unit,
    bill_number: bill?.bill_number || null, vendor: bill?.vendor_name || null, bill_date: bill?.bill_date || null,
    description: bl?.description || null, cents: Number.isSafeInteger(share) ? share : null, created_at: m.created_at,
    attachment_path: bill?.attachment_path || null, hidden: !bl || !bill, stale: false,
    bill_changed: bl ? billLineChange(m, bl) : null };
}

export async function listExactCostMatches(db, body, floor, { billDb }) {
  if (!billDb) throw error('Payroll-scoped bill access is required.', 503);
  const { from, to } = exactCostPeriod(body, floor);
  const start = from < '2026-06-01' ? '2026-06-01' : from;
  if (start > to) return { from, to, installed: true, orders: [], candidates: [], hints: {} };
  const invoices = await pages(() => db.from('nextrade_sales_invoices')
    .select('id,company_id,source_business_id,source_key,source_hash,invoice_number,invoice_date,customer,currency,subtotal,tax,total,status,included,revision,line_items')
    .eq('company_id', COMPANY).eq('source_business_id', NEXTRADE_EVIDENCE_BUSINESS).eq('included', true)
    .gte('invoice_date', start).lte('invoice_date', to).order('invoice_date').order('id'), 'NexTrade invoices');
  const enriched = await loadNextradeInvoicesForCosts(db, invoices, { floor });
  const matches = await loadActiveNextradeMatches(db);
  const { lines, bills, evidenceLines } = await loadCandidateLines(billDb, floor);
  const billLines = new Map(evidenceLines.map(l => [l.id, l]));
  const ktcSources = lines.length || matches?.length ? await currentKtcSources(billDb, floor) : new Set();
  const index = indexMatches(matches || []);
  // Descriptions already matched for a product code, and those linked to the code's product group.
  const preferred = {};
  (matches || []).forEach(m => {
    const bl = billLines.get(m.bill_line_id);
    if (!bl) return;
    const k = m.product_code + '|' + m.unit;
    (preferred[k] = preferred[k] || new Set()).add(nameKey(bl.description));
  });
  const linked = {};
  try {
    const maps = await pages(() => db.from('nextrade_cost_mappings').select('product_code,unit,group_id').eq('company_id', COMPANY).order('product_code'), 'Mappings');
    const groupIds = [...new Set(maps.map(m => m.group_id).filter(Boolean))];
    const names = groupIds.length ? await pages(() => db.from('pl_group_names').select('group_id,name_key,source,active').in('group_id', groupIds).eq('active', true).order('id'), 'Product names') : [];
    maps.forEach(m => { linked[m.product_code + '|' + m.unit] = names.filter(n => n.group_id === m.group_id && n.source === 'bill').map(n => n.name_key); });
  } catch { /* hints only — matching still works without them */ }

  const orders = enriched.invoices.map((invoice, i) => {
    const applied = enriched.results[i].applied;
    const release = String(invoice.invoice_number || '').trim();
    const orderLines = applied ? list(invoice.line_items).map(line => {
      const service = line.line_kind !== 'product';
      const unit = unitKey(line.unit) || null, sold = num(line.quantity);
      const mine = (index.bySale.get(lineMatchesKey(invoice.id, line.position)) || []);
      const views = mine.map(m => ({ ...matchView(m, billLines, bills, index.byBillLine),
        stale: m.invoice_source_hash !== invoice.source_hash || (m.sold_quantity !== null && m.sold_quantity !== undefined && sold !== null && Math.abs(Number(m.sold_quantity) - sold) > EXACT_TOLERANCE) }));
      const matched = roundQty(mine.reduce((n, m) => n + Number(m.quantity), 0));
      const exact = !service && sold > 0 && unit ? exactLineCost({ invoice, line, index, bills, billLines, ktcSources,
        reviews: new Map([...bills].map(([id, b]) => [id, b.validation_status])),
        sale: { unit, quantity: sold, currency: invoice.currency, release, invoice_date: invoice.invoice_date } }) : null;
      const status = service ? 'service' : !(sold > 0) || !unit ? 'no_quantity' : exact?.reason ? 'blocked' : lineMatchStatus(sold, matched);
      const costCents = status === 'matched' && Number.isSafeInteger(exact?.cost_cents) ? exact.cost_cents : null;
      return { position: line.position, product_code: line.product_code || null, description: line.description || null,
        quantity: sold, unit, amount: num(line.amount), line_kind: line.line_kind, status, matched_quantity: matched,
        quantity_status: lineMatchStatus(sold, matched), cost_cents: costCents, cost_blocked_reason: exact?.reason || null,
        matches: views.map(v => ({ ...v, cents: exact?.reason ? null : v.cents })),
        hint_preferred: [...(preferred[(line.product_code || '') + '|' + unit] || [])], hint_linked: linked[(line.product_code || '') + '|' + unit] || [] };
    }) : [];
    return { invoice_id: invoice.id, source_hash: invoice.source_hash, invoice_number: invoice.invoice_number, release,
      origin: releaseOrigin(release), invoice_date: invoice.invoice_date, customer: invoice.customer, currency: invoice.currency,
      evidence: applied, lines: orderLines };
  });
  const candidates = lines.map(l => {
    const bill = bills.get(l.bill_id), qty = num(l.qty), cost = billLineCostCents(l);
    const used = (index.byBillLine.get(l.id) || []).reduce((n, m) => n + Number(m.quantity), 0);
    return { bill_line_id: l.id, bill_id: l.bill_id, bill_number: bill.bill_number || null, vendor: bill.vendor_name || null,
      bill_date: bill.bill_date || null, currency: bill.currency || null, release_number: bill.release_number || null,
      review_status: bill.validation_status || 'unreviewed', description: l.description || '', name_key: nameKey(l.description), attachment_path: bill.attachment_path || null,
      unit: billLineUnit(l) || null, qty, cost_cents: cost, rate: qty > 0 && cost !== null ? cost / 100 / qty : null,
      left_qty: qty === null ? null : roundQty(Math.max(0, qty - used)), origin: billLineOrigin(l.description), line_kind: l.line_kind };
  }).map(c => ({ ...c, cost_blocked_reason: ktcSources.has(c.bill_id + '|' + c.description)
    ? 'This supplier line is already used by KTC. Shared KTC/NexTrade cost needs review.' : null }));
  return { from, to: to, installed: matches !== null, orders, candidates, tolerance: EXACT_TOLERANCE };
}

async function currentKtcSources(db, floor) {
  const report = await loadCashProfitability(db, { floor, includeNexttradeSales: true });
  return nexttradeKtcSourceKeys(report);
}

// RPC filtering cannot infer a payroll bill from a line or match UUID. Resolve through the scoped reader first.
async function visibleBillLine(db, lineId, floor, expectedBillId = null) {
  const result = await db.from('vendor_bill_lines').select('id,bill_id,description').eq('id', lineId).maybeSingle();
  if (result.error) throw error('Bill access could not be verified. Nothing was changed.', 503);
  const line = result.data;
  if (!line || (expectedBillId && line.bill_id !== expectedBillId)) throw error('Bill line or match not found.', 404);
  const header = await db.from('vendor_bills').select('id,bill_date,wave_business_id').eq('id', line.bill_id).maybeSingle();
  if (header.error) throw error('Bill access could not be verified. Nothing was changed.', 503);
  if (!header.data || (floor && String(header.data.bill_date || '') < floor)
    || (header.data.wave_business_id && header.data.wave_business_id !== US_WAVE_BUSINESS_ID)) throw error('Bill line or match not found.', 404);
  return line;
}

const RPC_MESSAGES = {
  NT_MATCH_INVALID: 'Enter a quantity above zero with at most 3 decimals.',
  NT_MATCH_INVOICE: 'This NexTrade invoice is not included, is before 1 June 2026, or is outside your permitted dates.',
  NT_MATCH_STALE: 'This invoice changed since the screen loaded. Press Refresh and try again.',
  NT_MATCH_LINE: 'This invoice line is not a product line with a quantity and unit.',
  NT_MATCH_BILL: 'This bill cannot be used: it is not active, is disputed, is in another currency or company, or is outside your permitted dates.',
  NT_MATCH_BILL_LINE: 'This bill line has no quantity or no cost.',
  NT_MATCH_UNIT: 'The bill line and the sale are in different units. Units are never converted.',
  NT_MATCH_ORIGIN: 'Different warehouse: Cambridge (1001) orders take Cambridge goods, Texas (1002) orders take Texas goods.',
  NT_MATCH_RELEASE: 'This bill belongs to a different release.',
  NT_MATCH_ORIGIN_UNKNOWN: 'This bill line does not say Cambridge or Texas and its bill is not tied to this release, so the warehouse cannot be confirmed.',
  NT_MATCH_STALE_MATCHES: 'This line still has matches from before the invoice changed. Remove those first.',
  NT_MATCH_BILL_LINE_FULL: 'Not enough left on this bill line — someone may have just used it. Press Refresh.',
  NT_MATCH_SALE_FULL: 'That is more than is left to match on this line.',
  NT_MATCH_NOT_FOUND: 'This match no longer exists. Press Refresh.',
  NT_MATCH_ALREADY_REMOVED: 'This match was already removed. Press Refresh.',
  NT_MATCH_FORBIDDEN: 'Bill line or match not found.',
};
function rpcFailure(result) {
  const msg = String(result.error?.message || '');
  const code = (msg.match(/NT_MATCH_[A-Z_]+/) || [])[0];
  if (code && RPC_MESSAGES[code]) throw error(RPC_MESSAGES[code], code === 'NT_MATCH_FORBIDDEN' ? 404 : /STALE|FULL|NOT_FOUND|ALREADY/.test(code) ? 409 : 400);
  if (notInstalled(result.error) || /hub_set_nextrade_cost_match|hub_remove_nextrade_cost_match/.test(msg)) throw error('Exact matching is not set up yet: its SQL (sql/nextrade-exact-cost-matches.sql) has not been run.', 503);
  throw error('The match could not be saved. Nothing was changed. Press Refresh and try again.', 503);
}

export async function saveExactCostMatch(db, body, actor, floor) {
  const quantity = num(body.quantity);
  if (!UUID.test(body.invoice_id || '') || !UUID.test(body.bill_line_id || '') || typeof body.source_hash !== 'string' || !body.source_hash
    || !Number.isSafeInteger(body.line_position) || body.line_position < 1 || !(quantity > 0) || Math.round(quantity * 1000) / 1000 !== quantity || !UUID.test(actor || ''))
    throw error('Choose a bill line and a quantity above zero (at most 3 decimals).');
  const line = await visibleBillLine(db, body.bill_line_id, floor);
  const ktcSources = await currentKtcSources(db, floor);
  if (ktcSources.has(line.bill_id + '|' + line.description)) throw error('This supplier line is already used by KTC. Shared KTC/NexTrade cost needs review before matching.', 409);
  const result = await db.rpc('hub_set_nextrade_cost_match', { p: { invoice_id: body.invoice_id, source_hash: body.source_hash,
    line_position: body.line_position, bill_line_id: body.bill_line_id, quantity: String(quantity), actor, floor: floor || null } });
  if (result.error) rpcFailure(result);
  return { match: result.data };
}

export async function removeExactCostMatch(db, body, actor, floor) {
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!UUID.test(body.match_id || '') || reason.length < 3 || reason.length > 500 || !UUID.test(actor || '')) throw error('Say in a few words why this match is removed.');
  const found = await db.from('nextrade_cost_matches').select('id,bill_id,bill_line_id').eq('company_id', COMPANY).eq('id', body.match_id).maybeSingle();
  if (found.error) throw error('Match access could not be verified. Nothing was changed.', 503);
  if (!found.data) throw error('Bill line or match not found.', 404);
  await visibleBillLine(db, found.data.bill_line_id, floor, found.data.bill_id);
  const result = await db.rpc('hub_remove_nextrade_cost_match', { p: { match_id: body.match_id, reason, actor, floor: floor || null } });
  if (result.error) rpcFailure(result);
  return { match: result.data };
}
