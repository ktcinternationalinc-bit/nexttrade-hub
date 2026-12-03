// Internal evidence only. Callers must enforce NextTrade access and history scope.
// Enrichment returns a cost-only copy; never persist its line_items over the import.
export const NEXTRADE_EVIDENCE_COMPANY = 'NEXTRADE_BOOKS';
export const NEXTRADE_EVIDENCE_BUSINESS = 'ab963999-2347-4d70-9c92-1795c39c6f21';
export const NEXTRADE_EVIDENCE_CUTOFF = '2026-06-01';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;
const COST_EVIDENCE_COLUMNS = '*,nextrade_cost_unit_projection';
const STATUSES = ['DRAFT', 'POSTED', 'SENT', 'VIEWED', 'PAID', 'PARTIAL', 'PARTIALLY_PAID', 'OVERDUE', 'UNPAID', 'OPEN', 'APPROVED'];
const HEADERS = ['source_key', 'invoice_number', 'invoice_date', 'customer', 'currency'];
const INVOICE_COLUMNS = 'id,company_id,source_business_id,source_key,source_hash,invoice_number,invoice_date,customer,currency,subtotal,tax,total,status,included,revision,line_items';
const fail = (code, status = 422) => { throw Object.assign(new Error(code), { code, status }); };
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !value.includes('\0');
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const compact = value => String(value).replace(/\s+/g, ' ').trim();

// Decimal arithmetic avoids binary rounding when reconciling quantity * price.
function decimal(value, places, nullable = false) {
  if (value === null && nullable) return null;
  if (!['string', 'number'].includes(typeof value) || !/^-?\d{1,11}(?:\.\d+)?$/.test(String(value))) fail('NT_EVIDENCE_INVALID_NUMBER');
  let [whole, fraction = ''] = String(value).split('.');
  fraction = fraction.replace(/0+$/, '');
  if (fraction.length > places) fail('NT_EVIDENCE_INVALID_NUMBER');
  const negative = whole.startsWith('-');
  const scaled = BigInt(whole.replace('-', '')) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, '0'));
  if (scaled > 10000000000n * 10n ** BigInt(places)) fail('NT_EVIDENCE_INVALID_NUMBER');
  return negative ? -scaled : scaled;
}
const money = value => decimal(value, 2);
const number = (scaled, places) => scaled === null ? null : Number(scaled) / 10 ** places;
const decimalText = scaled => scaled === null ? null : (String(scaled / 1000000n) + '.' + String(scaled % 1000000n).padStart(6, '0')).replace(/\.?0+$/, '');
const quote = (source, value) => text(value, 10000) && source.includes(value);
const hasNumber = (source, value) => (String(source).replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || [])
  .some(token => { try { return decimal(token, 6) === decimal(value, 6); } catch { return false; } });

function eligible(invoice, floor) {
  if (floor !== null && floor !== undefined && !date(floor)) fail('NT_EVIDENCE_INVALID_FLOOR');
  if (!invoice || invoice.company_id !== NEXTRADE_EVIDENCE_COMPANY || invoice.source_business_id !== NEXTRADE_EVIDENCE_BUSINESS
    || !UUID.test(invoice.id || '') || !HASH.test(invoice.source_hash || '')
    || !text(invoice.source_key, 400) || !invoice.source_key.startsWith('wave:' + NEXTRADE_EVIDENCE_BUSINESS + ':invoice:')) fail('NT_EVIDENCE_WRONG_SOURCE');
  if (invoice.included !== true || !date(invoice.invoice_date) || invoice.invoice_date < NEXTRADE_EVIDENCE_CUTOFF
    || floor && invoice.invoice_date < floor || !STATUSES.includes(invoice.status)
    || !Number.isSafeInteger(invoice.revision) || invoice.revision < 1) fail('NT_EVIDENCE_NOT_ELIGIBLE', 409);
  if (!text(invoice.invoice_number, 160) || !text(invoice.customer, 500) || !['USD', 'CAD', 'EUR'].includes(invoice.currency)
    || money(invoice.subtotal) < 0n || money(invoice.tax) < 0n || money(invoice.total) <= 0n
    || money(invoice.subtotal) + money(invoice.tax) !== money(invoice.total)) fail('NT_EVIDENCE_HEADER_MISMATCH');
}

function observation(invoice, observed) {
  if (!plain(observed) || !HEADERS.every(key => observed[key] === invoice[key])
    || !['subtotal', 'tax', 'total'].every(key => money(observed[key]) === money(invoice[key]))) fail('NT_EVIDENCE_HEADER_MISMATCH');
  let url;
  try { url = new URL(observed.observed_url); } catch { fail('NT_EVIDENCE_INVALID_URL'); }
  const invoicePath = new RegExp('^/(?:business/)?' + NEXTRADE_EVIDENCE_BUSINESS + '/invoices?/([A-Za-z0-9_-]{1,160})(?:/view)?/?$').exec(url.pathname);
  if (url.protocol !== 'https:' || !['next.waveapps.com', 'my.waveapps.com'].includes(url.hostname)
    || url.port || url.username || url.password || url.search || url.hash
    || !invoicePath
    || !text(observed.observed_url, 2000)) fail('NT_EVIDENCE_INVALID_URL');
  const observedAt = observed.observed_at ?? null, observedDate = observed.observed_date ?? observedAt?.slice(0, 10);
  if (!date(observedDate) || observedAt !== null && (!text(observedAt, 40)
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(observedAt)
    || !date(observedAt.slice(0, 10)) || !Number.isFinite(Date.parse(observedAt)))) fail('NT_EVIDENCE_INVALID_OBSERVED_AT');
  const sourceKind = observed.source_kind ?? 'wave_rendered_text';
  const table = observed.original_table ?? null;
  if (sourceKind === 'wave_rendered_table') {
    if (!plain(table) || table.invoice_number !== invoice.invoice_number || !text(table.wave_invoice_id, 160)
      || invoicePath[1] !== table.wave_invoice_id || !Array.isArray(table.rows)
      || JSON.stringify(table.columns) !== JSON.stringify(['description', 'quantity', 'unit_price', 'amount'])) fail('NT_EVIDENCE_SOURCE_REQUIRED');
  } else if (sourceKind !== 'wave_rendered_text' || table !== null || !text(observed.original_text, 200000)
    || !compact(observed.original_text).includes(compact(invoice.invoice_number))
    || !compact(observed.original_text).includes(compact(invoice.customer))) fail('NT_EVIDENCE_SOURCE_REQUIRED');
  if (!Array.isArray(observed.lines) || !observed.lines.length || observed.lines.length > 500) fail('NT_EVIDENCE_INVALID_LINES');
  if (table && table.rows.length !== observed.lines.length) fail('NT_EVIDENCE_INVALID_LINES');
  let sum = 0n;
  const lines = observed.lines.map((line, index) => {
    if (!plain(line) || !text(line.description, 4000)) fail('NT_EVIDENCE_LINE_SOURCE_REQUIRED');
    const qty = decimal(line.quantity, 6, true), price = decimal(line.unit_price, 6, true), amount = money(line.amount);
    let sourceText = line.source_text;
    if (table) {
      const row = table.rows[index];
      if (!Array.isArray(row) || row.length !== 4 || row[0] !== line.description || decimal(row[1], 6, true) !== qty
        || decimal(row[2], 6, true) !== price || money(row[3]) !== amount) fail('NT_EVIDENCE_LINE_SOURCE_REQUIRED');
      sourceText = JSON.stringify(row);
    } else if (!quote(observed.original_text, sourceText) || !compact(sourceText).includes(compact(line.description))) fail('NT_EVIDENCE_LINE_SOURCE_REQUIRED');
    if (qty !== null && (qty < 0n || !table && !hasNumber(sourceText, line.quantity))
      || price !== null && (price < 0n || !table && !hasNumber(sourceText, line.unit_price))
      || !table && !hasNumber(sourceText, Math.abs(Number(line.amount)))) fail('NT_EVIDENCE_LINE_SOURCE_REQUIRED');
    if (qty !== null && price !== null && (qty * price + 5000000000n) / 10000000000n !== amount) fail('NT_EVIDENCE_LINE_AMOUNT_MISMATCH');
    const unit = line.unit ?? null, unitEvidence = line.unit_evidence ?? null;
    const provenance = line.unit_provenance ?? { kind: 'source_document' };
    const lineKind = line.line_kind ?? 'unknown';
    if (!['product', 'service', 'other', 'unknown'].includes(lineKind)) fail('NT_EVIDENCE_INVALID_LINE_KIND');
    if (!plain(provenance) || !['source_document', 'user_confirmation'].includes(provenance.kind)) fail('NT_EVIDENCE_UNIT_UNDOCUMENTED');
    if (unit !== null && !text(unit, 40)) fail('NT_EVIDENCE_UNIT_UNDOCUMENTED');
    if (provenance.kind === 'user_confirmation') {
      if (lineKind !== 'product' || unit === null || !UUID.test(provenance.actor_id || '') || !date(provenance.confirmed_date)
        || !text(provenance.statement, 4000) || !text(provenance.reference, 500) || unitEvidence !== null) fail('NT_EVIDENCE_UNIT_UNDOCUMENTED');
    } else if (unit !== null && (!quote(sourceText, unitEvidence) || !unitEvidence.toLowerCase().includes(unit.toLowerCase()))
      || unit === null && unitEvidence !== null) fail('NT_EVIDENCE_UNIT_UNDOCUMENTED');
    let weight = null;
    if (line.weight != null) {
      const w = line.weight;
      if (!plain(w) || !['line_total', 'per_unit'].includes(w.scope) || !text(w.unit, 40)
        || !quote(sourceText, w.evidence) || !w.evidence.toLowerCase().includes(w.unit.toLowerCase())
        || !hasNumber(w.evidence, w.value) || decimal(w.value, 6) <= 0n) fail('NT_EVIDENCE_WEIGHT_UNDOCUMENTED');
      weight = { value: decimalText(decimal(w.value, 6)), unit: w.unit, scope: w.scope, evidence: w.evidence };
    }
    sum += amount;
    return { position: index + 1, description: line.description, quantity: decimalText(qty), unit_price: decimalText(price),
      amount: number(amount, 2), source_text: sourceText, line_kind: lineKind, unit, unit_evidence: unitEvidence,
      unit_provenance: provenance.kind === 'source_document' ? { kind: 'source_document' }
        : { kind: provenance.kind, actor_id: provenance.actor_id, confirmed_date: provenance.confirmed_date,
          statement: provenance.statement, reference: provenance.reference }, weight };
  });
  if (sum !== money(invoice.subtotal)) fail('NT_EVIDENCE_SUBTOTAL_MISMATCH');
  return { ...Object.fromEntries(HEADERS.map(key => [key, invoice[key]])),
    subtotal: number(money(invoice.subtotal), 2), tax: number(money(invoice.tax), 2), total: number(money(invoice.total), 2),
    observed_url: observed.observed_url, observed_at: observedAt, observed_date: observedDate, source_kind: sourceKind,
    header_origin: table ? 'imported_invoice' : 'observed_original', original_table: table ? structuredClone(table) : null,
    original_text: table ? null : observed.original_text, lines };
}

export function prepareNextradeInvoiceEvidence(invoice, observed, { actor, floor = null } = {}) {
  if (!UUID.test(actor || '')) fail('NT_EVIDENCE_INVALID_ACTOR');
  eligible(invoice, floor);
  return { ...observation(invoice, observed), actor, floor, invoice_id: invoice.id,
    company_id: NEXTRADE_EVIDENCE_COMPANY, source_business_id: NEXTRADE_EVIDENCE_BUSINESS,
    invoice_revision: invoice.revision, invoice_source_hash: invoice.source_hash };
}

// A fresh included invoice snapshot is required at calculation time. Selection-only
// revisions may reuse evidence, but a changed import fingerprint may not.
export function enrichNextradeInvoiceForCosts(invoice, evidence, { floor = null } = {}) {
  try {
    eligible(invoice, floor);
    if (!evidence) fail('NT_EVIDENCE_UNAVAILABLE');
    if (!UUID.test(evidence.id || '') || !HASH.test(evidence.evidence_hash || '')
      || evidence.company_id !== NEXTRADE_EVIDENCE_COMPANY || evidence.source_business_id !== NEXTRADE_EVIDENCE_BUSINESS
      || evidence.invoice_id !== invoice.id || evidence.invoice_source_hash !== invoice.source_hash) fail('NT_EVIDENCE_STALE');
    const projection = evidence.nextrade_cost_unit_projection;
    if (projection != null && (!Array.isArray(projection.ids) || !projection.ids.length
      || !projection.ids.every(id => UUID.test(id)) || new Set(projection.ids).size !== projection.ids.length
      || !Array.isArray(projection.lines) || !Array.isArray(evidence.lines) || projection.lines.length !== evidence.lines.length
      || projection.ids.length > projection.lines.length)) fail('NT_EVIDENCE_INVALID_AMENDMENT');
    const checked = observation(invoice, projection ? { ...evidence, lines: projection.lines } : evidence);
    return { applied: true, reason: null, invoice: { ...invoice,
      line_items: checked.lines.map((line, index) => ({ ...line, observed_quantity: line.quantity,
        ...(projection && line.unit !== evidence.lines[index].unit ? { captured_unit: evidence.lines[index].unit } : {}),
        product_code: line.line_kind === 'product' ? line.description.split(/\r?\n/)[0].trim() : null,
        // Existing costing falls back to configured units. Withhold its quantity
        // when the original invoice does not document what was measured.
        quantity: line.unit && line.line_kind === 'product' ? line.quantity : null, id: 'nt-evidence:' + evidence.id + ':' + line.position,
        source_format: 'wave_original_invoice_evidence', evidence_id: evidence.id })),
      original_invoice_evidence: { id: evidence.id, evidence_hash: evidence.evidence_hash,
        ...(projection ? { cost_unit_amendment_ids: projection.ids } : {}),
        observed_url: evidence.observed_url, observed_at: evidence.observed_at, observed_date: checked.observed_date,
        source_kind: checked.source_kind, header_origin: checked.header_origin, provisional: invoice.status === 'DRAFT' } } };
  } catch (error) {
    if (!error.code?.startsWith('NT_EVIDENCE_')) throw error;
    return { applied: false, reason: error.code, invoice };
  }
}

function dbFailure(error) {
  const code = String(error?.message || '').match(/NT_EVIDENCE_[A-Z_]+/)?.[0];
  fail(code || 'NT_EVIDENCE_STORAGE_UNAVAILABLE', code ? 409 : 503);
}

// The RPC takes the same import/selection lock and rechecks this fresh read before
// inserting. No importer, selection, invoice UPDATE, or accounting API is called.
export async function saveNextradeInvoiceEvidence(db, { invoiceId, expectedRevision, observed }, { actor, floor = null } = {}) {
  if (!UUID.test(invoiceId || '') || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail('NT_EVIDENCE_INVALID_REQUEST');
  const current = await db.from('nextrade_sales_invoices').select(INVOICE_COLUMNS)
    .eq('company_id', NEXTRADE_EVIDENCE_COMPANY).eq('source_business_id', NEXTRADE_EVIDENCE_BUSINESS)
    .eq('id', invoiceId).eq('included', true).maybeSingle();
  if (current.error) dbFailure(current.error);
  if (!current.data) fail('NT_EVIDENCE_NOT_ELIGIBLE', 409);
  if (current.data.revision !== expectedRevision) fail('NT_EVIDENCE_REVISION_CONFLICT', 409);
  const p = prepareNextradeInvoiceEvidence(current.data, observed, { actor, floor });
  const saved = await db.rpc('hub_record_nextrade_invoice_evidence', { p });
  if (saved.error) dbFailure(saved.error);
  if (typeof saved.data?.changed !== 'boolean' || !enrichNextradeInvoiceForCosts(current.data, saved.data?.row, { floor }).applied) {
    fail('NT_EVIDENCE_SAVE_UNCONFIRMED', 503);
  }
  return saved.data;
}

// Optional server entry point for calculation: reread the invoice and evidence,
// and reject a stale report snapshot instead of reviving an excluded invoice.
export async function loadNextradeInvoiceForCosts(db, invoice, { floor = null } = {}) {
  eligible(invoice, floor);
  const current = await db.from('nextrade_sales_invoices').select(INVOICE_COLUMNS + ',nextrade_invoice_cost_unit_ids')
    .eq('company_id', NEXTRADE_EVIDENCE_COMPANY).eq('source_business_id', NEXTRADE_EVIDENCE_BUSINESS)
    .eq('id', invoice.id).eq('included', true).maybeSingle();
  if (current.error) dbFailure(current.error);
  if (!current.data || current.data.revision !== invoice.revision || current.data.source_hash !== invoice.source_hash) {
    return { applied: false, reason: 'NT_EVIDENCE_STALE_SNAPSHOT', invoice: null };
  }
  const evidence = await db.from('nextrade_invoice_evidence').select(COST_EVIDENCE_COLUMNS)
    .eq('company_id', NEXTRADE_EVIDENCE_COMPANY).eq('source_business_id', NEXTRADE_EVIDENCE_BUSINESS)
    .eq('invoice_id', invoice.id).eq('invoice_source_hash', current.data.source_hash).maybeSingle();
  if (evidence.error) dbFailure(evidence.error);
  const { nextrade_invoice_cost_unit_ids: ids, ...header } = current.data;
  if (!sameAmendments(ids, evidence.data)) return { applied: false, reason: 'NT_EVIDENCE_STALE_SNAPSHOT', invoice: null };
  return enrichNextradeInvoiceForCosts(header, evidence.data, { floor });
}

function sameAmendments(ids, evidence) {
  const current = ids ?? [];
  const projected = evidence?.nextrade_cost_unit_projection?.ids ?? [];
  return Array.isArray(current) && Array.isArray(projected) && current.length === projected.length
    && current.every((id, index) => UUID.test(id) && id === projected[index]);
}

// Authorized snapshots only, maximum 10000 invoices. No discovery of additional
// invoices and no source writes. A stale selected snapshot aborts the whole read;
// callers must not quietly drop its financial contribution from a report.
export async function loadNextradeInvoicesForCosts(db, invoices, { floor = null } = {}) {
  if (!Array.isArray(invoices) || invoices.length > 10000) fail('NT_EVIDENCE_INVALID_BATCH');
  if (floor !== null && !date(floor)) fail('NT_EVIDENCE_INVALID_FLOOR');
  const ids = new Set(), selected = [];
  for (const invoice of invoices) {
    if (!invoice || invoice.company_id !== NEXTRADE_EVIDENCE_COMPANY || invoice.source_business_id !== NEXTRADE_EVIDENCE_BUSINESS
      || !UUID.test(invoice.id || '') || !HASH.test(invoice.source_hash || '') || ids.has(invoice.id)
      || !Number.isSafeInteger(invoice.revision) || invoice.revision < (invoice.included ? 1 : 0)
      || typeof invoice.included !== 'boolean') fail('NT_EVIDENCE_INVALID_BATCH');
    ids.add(invoice.id);
    if (invoice.included) { eligible(invoice, floor); selected.push(invoice); }
  }
  const pageSize = 100;
  async function pages(build, maxRows) {
    const rows = [];
    for (let start = 0; start <= maxRows; start += pageSize) {
      const response = await build().range(start, start + pageSize - 1);
      if (response?.error) dbFailure(response.error);
      if (!Array.isArray(response?.data) || response.data.length > pageSize) fail('NT_EVIDENCE_INVALID_READ', 503);
      rows.push(...response.data);
      if (rows.length > maxRows) fail('NT_EVIDENCE_READ_LIMIT', 503);
      if (response.data.length < pageSize) return rows;
    }
    fail('NT_EVIDENCE_READ_LIMIT', 503);
  }
  const throughFloor = floor && floor > NEXTRADE_EVIDENCE_CUTOFF ? floor : NEXTRADE_EVIDENCE_CUTOFF;
  const scope = query => query.eq('company_id', NEXTRADE_EVIDENCE_COMPANY).eq('source_business_id', NEXTRADE_EVIDENCE_BUSINESS);
  async function currentRows(batch) {
    const expected = new Map(batch.map(row => [row.id, row]));
    const rows = await pages(() => scope(db.from('nextrade_sales_invoices').select(INVOICE_COLUMNS + ',nextrade_invoice_cost_unit_ids'))
      .in('id', [...expected.keys()]).eq('included', true).gte('invoice_date', throughFloor).order('id'), batch.length);
    const current = new Map();
    for (const row of rows) {
      const snapshot = expected.get(row.id);
      if (!snapshot || current.has(row.id)) fail('NT_EVIDENCE_INVALID_READ', 503);
      eligible(row, floor);
      if (row.revision !== snapshot.revision || row.source_hash !== snapshot.source_hash || row.status !== snapshot.status
        || !HEADERS.every(key => row[key] === snapshot[key])
        || !['subtotal', 'tax', 'total'].every(key => money(row[key]) === money(snapshot[key]))) fail('NT_EVIDENCE_STALE_SNAPSHOT', 409);
      current.set(row.id, row);
    }
    if (current.size !== expected.size) fail('NT_EVIDENCE_STALE_SNAPSHOT', 409);
    return current;
  }
  const evidenceByInvoice = new Map();
  for (let offset = 0; offset < selected.length; offset += pageSize) {
    const batch = selected.slice(offset, offset + pageSize);
    const current = await currentRows(batch), hashes = [...new Set(batch.map(row => row.source_hash))];
    const evidence = await pages(() => scope(db.from('nextrade_invoice_evidence').select(COST_EVIDENCE_COLUMNS))
      .in('invoice_id', [...current.keys()]).in('invoice_source_hash', hashes).gte('invoice_date', throughFloor)
      .order('invoice_id').order('invoice_source_hash').order('id'), batch.length * hashes.length);
    for (const row of evidence) {
      const invoice = current.get(row.invoice_id);
      if (!invoice || row.company_id !== NEXTRADE_EVIDENCE_COMPANY || row.source_business_id !== NEXTRADE_EVIDENCE_BUSINESS
        || !hashes.includes(row.invoice_source_hash)) fail('NT_EVIDENCE_INVALID_READ', 503);
      // The two IN filters can include a historical hash belonging to another
      // invoice in this batch; never match by amount, description, or invoice no.
      if (row.invoice_source_hash !== invoice.source_hash) continue;
      if (evidenceByInvoice.has(row.invoice_id)) fail('NT_EVIDENCE_CONFLICT', 409);
      evidenceByInvoice.set(row.invoice_id, row);
    }
  }
  // Recheck all selected snapshots after all evidence pages, catching a selection
  // or reimport change during the load, including changes to earlier batches.
  const fresh = new Map();
  for (let offset = 0; offset < selected.length; offset += pageSize) {
    for (const [id, row] of await currentRows(selected.slice(offset, offset + pageSize))) fresh.set(id, row);
  }
  const results = invoices.map(invoice => {
    if (!invoice.included) return { invoice_id: invoice.id, applied: false, reason: 'NT_EVIDENCE_NOT_SELECTED', invoice };
    const { nextrade_invoice_cost_unit_ids: ids, ...header } = fresh.get(invoice.id);
    const evidence = evidenceByInvoice.get(invoice.id);
    if (!sameAmendments(ids, evidence)) fail('NT_EVIDENCE_STALE_SNAPSHOT', 409);
    return { invoice_id: invoice.id, ...enrichNextradeInvoiceForCosts({ ...invoice, ...header }, evidence, { floor }) };
  });
  return { invoices: results.map(result => result.invoice),
    results: results.map(({ invoice, ...result }) => ({ ...result, evidence_id: result.applied ? invoice.original_invoice_evidence.id : null })) };
}
