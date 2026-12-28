import { loadProfitabilityInput, fetchAllRows } from './profitability-load-server';
import { assembleProfitability, splitReleases } from './profitability-assemble';
import { projectForWindow } from './profitability-window';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { costEvidence } from './profitability-order-costs';
import { attachRtmServiceCoverage } from './profitability-rtm-coverage';
import { billLineUnit, nameKey, unitKey } from './profitability';
import { normalizeProductKey, pickCost } from './product-cost';
import { combinePartial, exactLineCost, indexMatches, ktcCostSourceKeys } from './nextrade-exact-cost';
import { ntGroupIndex, ntGroupInjection, pickNtEstimate } from './nextrade-own-groups';
import { loadInboundReportContextSafe } from './profitability-inbound-report-server';
import { indexNtLineCosts, ntLineKey, ntLineLatestId, ntLineUnit, pickNtLineCost } from './nextrade-line-costs';
import { createHash } from 'node:crypto';
import { canonicalEstimateSnapshot } from './profitability-estimate-snapshots';
import { indexWarehouseShippingReferences } from './warehouse-shipping';
import { releasesOn, sharesOfBill, typedEstimates } from './bill-releases';

const nexttradeContexts = new WeakMap();
const amount = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const cents = value => amount(value) === null ? null : Math.round(Number(value) * 100);
const list = value => Array.isArray(value) ? value : [];
const weightUnit = unit => ['lb', 'kg', 't'].includes(unit);

// Exact configured identities only. Imported ledger text is never parsed into a
// product, release, or quantity. This output is management evidence, not a posting.
export function buildNexttradeProductCosts(invoices, input, typedCosts = [], options = {}) {
  const records = [], syntheticInvoices = [], items = [], lineUnits = [];
  const costBills = list(input.bills).filter(bill => !bill.disputed && options.billReviews?.get(bill.id) !== 'disputed');
  const scopedNames = [...list(input.groupNames)], scopedUnits = [...list(input.nameUnits)];
  const knownReleases = new Set(costBills.flatMap(bill => splitReleases(bill.release_number).map(release => release.raw)));
  const activeGroups = new Map(list(input.groups).filter(g => g.active !== false).map(g => [g.id, nameKey(g.display_name) || g.id]));
  // Match assembleProfitability's oldest-group identity without merging rate rows.
  const canonicalGroupIds = new Map(), canonicalByName = new Map();
  list(input.groups).filter(g => g.active !== false).sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))
    || String(a.id).localeCompare(String(b.id))).forEach(group => {
    const key = nameKey(group.display_name) || ('id:' + group.id);
    if (!canonicalByName.has(key)) canonicalByName.set(key, group.id);
    canonicalGroupIds.set(group.id, canonicalByName.get(key));
  });
  const aliases = new Map();
  list(input.groupNames).filter(n => n.active !== false && n.source === 'invoice' && activeGroups.has(n.group_id)).forEach(n => {
    if (!aliases.has(n.name_key)) aliases.set(n.name_key, new Set());
    aliases.get(n.name_key).add(activeGroups.get(n.group_id));
  });
  // NT own groups (Claude, Max 4 Dec) — NextTrade-only groups: never added to KTC's groups or reports; they join
  // ONLY this NextTrade cost assembly, and only with supplier bill names that no KTC group uses.
  const ntIndex = ntGroupIndex(options.ntGroups);
  const ntInjected = ntGroupInjection(ntIndex, new Set(list(input.groupNames)
    .filter(n => n.active !== false && n.source === 'bill' && activeGroups.has(n.group_id)).map(n => n.name_key)));
  // NT exact match (Claude) — exact matches to supplier bill lines; see nextrade-exact-cost.js.
  const exactIndex = options.exactMatches ? indexMatches(options.exactMatches) : null;
  const exactBills = new Map(list(input.bills).map(bill => [bill.id, bill]));
  const exactBillLines = new Map(list(input.billLines).map(line => [line.id, line]));
  // Supplier lines any KTC order already uses (same release OR purchase average): the existing shared-source rule, never bypassed (Codex 3 Dec 07:00).
  const ktcSources = ktcCostSourceKeys(options.ktcCells);
  // NT typed line costs (Claude, Max 4 Dec) — costs typed on NextTrade lines (none until its SQL is run = costing unchanged).
  const lineCostIndex = options.lineCosts ? indexNtLineCosts(options.lineCosts) : null;
  const releaseBills = new Map(); // by the key of the release, so "1002-9001" and "10029001" are one: key → [{ bill, key, cents, all }]
  const shareRows = { index: indexWarehouseShippingReferences(list(input.warehouseRows)), typed: typedEstimates(input.partEstimates), saved: input.billShares };
  const linesByBill = new Map();
  list(input.billLines).forEach(line => { if (!linesByBill.has(line.bill_id)) linesByBill.set(line.bill_id, []); linesByBill.get(line.bill_id).push(line); });
  list(input.bills).forEach(bill => {
    const rel = String(bill.release_number || '').trim();
    if (!rel || !['trucking', 'shipping', 'other_services'].includes(bill.bill_type) || bill.record_status === 'deleted' || bill.record_status === 'void') return;
    if (options.floor && bill.bill_date && bill.bill_date < options.floor) return;
    const releases = releasesOn(rel);
    const shares = releases.length > 1 && input.billShares !== null ? sharesOfBill(bill, releases, linesByBill.get(bill.id) || [], shareRows) : null;
    releases.forEach((release, i) => {
      if (!releaseBills.has(release.key)) releaseBills.set(release.key, []);
      // several releases and the typed shares could not be read: the share is unknown (null), never the whole bill
      releaseBills.get(release.key).push({ bill, key: release.key, all: releases, cents: shares ? shares.shares[i].cents : releases.length > 1 ? null : cents(bill.total_amount) });
    });
  });
  // The bills on the release of an invoice line, one row for each bill. A line for several releases gets the shares of all of them together.
  const billsOnRelease = text => {
    const byBill = new Map();
    for (const { key } of releasesOn(text)) for (const part of releaseBills.get(key) || []) byBill.set(part.bill.id, (byBill.get(part.bill.id) || []).concat(part));
    return [...byBill.values()].map(parts => {
      const { bill, all } = parts[0], others = all.filter(release => !parts.some(part => part.key === release.key));
      return { bill_id: bill.id, vendor: bill.vendor_name || null, bill_number: bill.bill_number || null, date: bill.bill_date || null, bill_type: bill.bill_type,
        amount_cents: parts.some(part => part.cents === null) ? null : parts.reduce((sum, part) => sum + part.cents, 0), review_status: bill.disputed ? 'disputed' : bill.validation_status || null,
        ...(others.length ? { share_of_cents: cents(bill.total_amount), shared_with: others.map(release => release.raw) } : {}) };
    });
  };
  const typedLine = (record, invoice, line) => {
    const key = ntLineKey(line), unit = ntLineUnit(record.unit);
    const pick = lineCostIndex ? pickNtLineCost(lineCostIndex, { invoice_id: invoice.id, line_index: record.line_index, key, unit,
      invoice_date: invoice.invoice_date, floor: options.floor }) : null;
    record.typed_line = lineCostIndex ? { key, unit, latest_id: ntLineLatestId(lineCostIndex, invoice.id, record.line_index),
      kind: pick?.kind || null, rate: pick ? pick.rate : null, from_invoice: pick?.from_invoice || null, from_date: pick?.from_date || null } : null;
    return pick;
  };
  const typedEvidence = (record, pick, qty) => ({ method: pick.kind === 'line' ? 'nextrade_typed_line' : 'nextrade_last_typed',
    setup_source: 'nextrade_line_costs', setup_target: 'profitability', line_cost_id: pick.row.id, quantity: qty, unit: record.typed_line.unit,
    rate_per_unit: pick.rate, from_invoice: pick.from_invoice, from_date: pick.from_date, history_hidden: !!pick.history_hidden,
    effective_date: null, estimate: true, allocated_cents: record.cost_cents, bills: [], allocations: [] });
  const seen = new Set();
  for (const invoice of list(invoices)) {
    if (!invoice.id || seen.has(invoice.id)) throw new Error('Duplicate or missing NextTrade invoice identity in cost input');
    seen.add(invoice.id);
    if (options.floor && invoice.invoice_date < options.floor) continue;
    list(invoice.line_items).forEach((line, index) => {
      const quantity = amount(line.quantity), description = String(line.description || '').trim();
      const productCode = String(line.product_code || '').trim();
      const lookup = productCode || description;
      const unit = unitKey(line.unit);
      const mappings = list(options.nexttradeMappings).filter(mapping => productCode
        && String(mapping.product_code || '').trim() === productCode && unitKey(mapping.unit) === unit && unit);
      const mapping = mappings.length === 1 ? mappings[0] : null;
      const mappedGroup = mapping?.group_id ? activeGroups.get(mapping.group_id) : null;
      const ntGroup = !mapping?.group_id && mapping?.nt_group_id ? ntIndex.active.get(mapping.nt_group_id) || null : null;
      const candidates = mapping ? (mappedGroup ? new Set([mappedGroup]) : ntGroup ? new Set(['nt:' + ntGroup.id]) : null) : aliases.get(nameKey(lookup));
      const typed = pickCost(typedCosts.filter(c => normalizeProductKey(c.product_key) === normalizeProductKey(lookup)), invoice.invoice_date);
      const configuredUnit = unitKey(list(input.nameUnits).find(u => u.name_key === nameKey(lookup))?.unit);
      // A KTC alias unit describes its setup, not the original NextTrade invoice.
      const lineKind = String(line.line_kind || '').trim().toLowerCase();
      const exactInvoiceRelease = knownReleases.has(String(invoice.invoice_number || '').trim()) ? String(invoice.invoice_number).trim() : null;
      // Original Wave invoice headers use the warehouse release number. The
      // purchase pool need not repeat that release to establish Canada/Texas.
      // Never infer this from imported ledger prose or a partial reference.
      const originalRelease = invoice.original_invoice_evidence?.id && invoice.original_invoice_evidence?.evidence_hash
        && /^100[12]-\d+$/.test(String(invoice.invoice_number || '').trim()) ? String(invoice.invoice_number).trim() : null;
      const release = line.release_number || invoice.release_number || exactInvoiceRelease || originalRelease;
      const releaseResolution = line.release_number ? 'explicit_line' : invoice.release_number ? 'explicit_invoice'
        : exactInvoiceRelease ? 'exact_invoice_number' : originalRelease ? 'original_invoice_header' : 'unresolved';
      const identity = 'nexttrade-cost:' + invoice.id + ':' + index;
      const record = { invoice_id: invoice.id, source_key: invoice.source_key, revision: invoice.revision ?? null,
        line_index: index, line_id: line.id || null, invoice_date: invoice.invoice_date, invoice_number: invoice.invoice_number,
        customer: invoice.customer, currency: invoice.currency, invoice_included: invoice.included === true,
        invoice_status: invoice.status, description, product_code: productCode || null, line_kind: lineKind || null,
        quantity, unit: unit || null, configured_unit: configuredUnit || null, source_line_amount_cents: cents(line.amount),
        release_number: release || null, release_resolution: releaseResolution,
        cost_scope: 'goods_only', product_cost_applicable: lineKind !== 'service',
        nexttrade_mapping: mapping ? { product_code: productCode, unit, group_id: mapping.group_id, revision: mapping.revision,
          ...(mapping.nt_group_id ? { nt_group_id: mapping.nt_group_id } : {}) } : null,
        // NT cost reminders (Max 4 Dec) — display only: the linked KTC group's name, so the screen can say where to set the cost.
        mapped_group_name: mapping?.group_id ? list(input.groups).find(g => g.id === mapping.group_id)?.display_name || null : null,
        source_evidence: structuredClone({ evidence: line.evidence ?? null, evidence_id: line.evidence_id ?? null,
          unit_provenance: line.unit_provenance ?? null, unit_evidence: line.unit_evidence ?? null,
          original_invoice_evidence: invoice.original_invoice_evidence ?? null }),
        cost_cents: null, reason: null, allocations: [], cost_evidence: null };
      records.push(record);
      const totals = list(invoice.line_items).map(l => cents(l.amount));
      const invoiceValid = totals.length && totals.every(Number.isSafeInteger) && totals.reduce((a, b) => a + b, 0) === cents(invoice.subtotal)
        && cents(invoice.subtotal) !== null && cents(invoice.tax) !== null && cents(invoice.total) === cents(invoice.subtotal) + cents(invoice.tax);
      record.eligible = invoice.company_id === 'NEXTRADE_BOOKS' && invoice.source_business_id === 'ab963999-2347-4d70-9c92-1795c39c6f21'
        && invoice.included === true && invoiceValid && invoice.invoice_date >= '2026-06-01'
        && !/^(VOID|VOIDED|DELETED|CANCELLED|CANCELED|SAVED)$/i.test(invoice.status || '');
      if (lineKind === 'service') {
        // NT typed line costs (Max 4 Dec): freight / brokerage / rewinding cost typed on this line, else the last one typed
        // for the same service and unit; bills on the same release are shown beside it (they are not applied automatically).
        record.release_bills = billsOnRelease(release);
        const pick = typedLine(record, invoice, line);
        if (pick) {
          const qty = quantity > 0 ? quantity : 1;
          record.cost_cents = cents(qty * pick.rate);
          record.scope_note = pick.kind === 'line' ? 'Cost typed for this line' : 'Last cost typed for this service';
          record.cost_evidence = typedEvidence(record, pick, qty);
          return;
        }
        record.cost_cents = 0;
        record.scope_note = 'Service revenue is outside goods product cost; service expenses remain in their existing source scope';
        record.cost_evidence = { method: 'not_applicable', cost_scope: 'goods_only', product_cost_applicable: false,
          note: record.scope_note, estimate: false, allocated_cents: 0, bills: [], allocations: [] };
        return;
      }
      // NT exact match (Claude) — a line matched by hand to supplier bill lines is costed from those lines only:
      // it wins over the product mapping, typed costs and purchase averages. A PARTLY matched line keeps going through the
      // normal rules so its unmatched rest can use its own reliable estimate (combined after the claims loop below).
      if (exactIndex && quantity > 0 && unit && line.position !== undefined && line.position !== null) {
        const exact = exactLineCost({ invoice, line, index: exactIndex, bills: exactBills, billLines: exactBillLines, reviews: options.billReviews, ktcSources,
          sale: { unit, quantity, currency: invoice.currency, release: release || String(invoice.invoice_number || '').trim(), invoice_date: invoice.invoice_date } });
        if (exact?.partial) record._exactPartial = exact;
        else if (exact) {
          record._exact = true;
          record.cost_cents = exact.cost_cents;
          record.reason = exact.reason;
          record.allocations = exact.allocations;
          record.exact_matched_quantity = exact.matched_qty;
          record.cost_evidence = exact.evidence ? { ...exact.evidence, setup_source: 'nextrade_exact_match', setup_target: 'profitability', effective_date: null } : null;
          return;
        }
      }
      record.reason = quantity === null ? 'Product quantity missing from imported invoice line'
        : quantity <= 0 || amount(line.amount) < 0 ? 'Product quantity must be positive; returns require review'
        : invoice.currency !== 'USD' ? 'Product cost setup has no verified rate in this currency'
        : mappings.length > 1 ? 'Conflicting NextTrade product mappings require review'
        : options.nexttradeMappings !== undefined && !mapping ? 'Explicit NextTrade product code and unit mapping is required'
        : mapping && !mappedGroup && !ntGroup ? 'NextTrade product mapping is cleared or its cost group is unavailable'
        : candidates?.size > 1 ? 'Ambiguous configured product mapping'
        : !candidates?.size && !typed ? 'Product description has no exact configured mapping'
        : !unit ? 'Product unit missing or unsupported in original invoice evidence'
        : !mapping && configuredUnit && configuredUnit !== unit && !(weightUnit(configuredUnit) && weightUnit(unit)) ? 'Imported product unit conflicts with existing setup; no length-to-weight conversion applied'
        : lineKind && !['product', 'goods', 'item'].includes(lineKind) ? 'Invoice line kind requires review before goods costing'
        : !Number.isFinite(Date.parse(invoice.invoice_date + 'T00:00:00Z')) ? 'Invoice date missing or invalid' : null;
      // NT typed line costs (Max 4 Dec): "if there's a mapping, use the mapping; if not, use the last manual". Only a line
      // with NO mapping can use a typed cost; a mapped line never does.
      if (record.reason && !mapping && quantity > 0 && invoice.currency === 'USD' && unit
        && /mapping is required|no exact configured mapping/.test(record.reason)) {
        const pick = typedLine(record, invoice, line);
        if (pick) {
          record._line = true;
          record.reason = null;
          record.cost_cents = cents(quantity * pick.rate);
          record.cost_evidence = typedEvidence(record, pick, quantity);
          return;
        }
      }
      if (record.reason) return;
      // NT own groups (Claude) — an ESTIMATE group: quantity × the estimate in force on the invoice date, always marked as an estimate.
      if (ntGroup?.cost_source === 'estimate') {
        record._nt = true;
        const pick = pickNtEstimate(ntIndex.estimates.get(ntGroup.id), { unit, currency: invoice.currency, date: invoice.invoice_date, floor: options.floor });
        if (!pick) { record.reason = 'NextTrade-only group "' + ntGroup.display_name + '" has no estimate per ' + unit + ' in force on this date'; return; }
        record.cost_cents = cents(quantity * pick.rate);
        record.cost_evidence = { method: 'nextrade_group_estimate', setup_source: 'nextrade_product_groups', setup_target: 'profitability',
          nt_group_id: ntGroup.id, nt_group_name: ntGroup.display_name, estimate_id: pick.id, quantity, unit, rate_per_unit: pick.rate,
          effective_date: pick.effective_from, history_hidden: pick.history_hidden, estimate: true,
          allocated_cents: record.cost_cents, bills: [], allocations: [] };
        return;
      }
      record._identity = identity;
      record._typed = typed;
      // Length-only costing must not enter the legacy pounds-based assembler.
      if (!weightUnit(unit)) return;
      let syntheticName = productCode || null;
      if (mapping) {
        syntheticName = identity;
        scopedNames.push({ source: 'invoice', name_key: nameKey(syntheticName), raw_name: syntheticName,
          group_id: mapping.group_id || (ntGroup ? ntGroup.id : null), active: true });
        scopedUnits.push({ name_key: nameKey(syntheticName), unit, keep_unit: false });
      }
      syntheticInvoices.push({ id: identity, invoice_number: invoice.invoice_number, invoice_date: invoice.invoice_date,
        currency: invoice.currency, record_status: 'active', release_number: release || null });
      items.push({ id: identity, invoice_id: identity, description, wave_product_name: syntheticName,
        quantity, unit_price: amount(line.unit_price) ?? (amount(line.amount) / quantity) });
      lineUnits.push({ invoice_item_id: identity, unit });
    });
  }
  const assembled = assembleProfitability({ ...input, bills: costBills,
    groups: ntInjected.groups.length ? [...list(input.groups), ...ntInjected.groups] : input.groups,
    groupNames: [...scopedNames, ...ntInjected.groupNames], nameUnits: scopedUnits, invoices: syntheticInvoices, items,
    lineUnits, lineCosts: [], lineReleasePounds: [], terms: [], customerTerms: [], warehouseRows: [], warehouseOn: false });
  const byIdentity = new Map();
  assembled.cells.forEach(c => { if (!byIdentity.has(c.invoice_id)) byIdentity.set(c.invoice_id, []); byIdentity.get(c.invoice_id).push(c); });
  const claims = new Map();
  for (const record of records) {
    if (record._exact || record._nt || record._line || record.reason || !record.product_cost_applicable) continue;
    const cells = byIdentity.get(record._identity) || [];
    const lengthOnly = !weightUnit(record.unit);
    if (!lengthOnly && cells.length !== 1) { record.reason = 'Product or release mapping requires review'; continue; }
    const cell = lengthOnly ? null : cells[0];
    const typed = record._typed;
    const incompatibleSource = list(cell?.cost_sources).some(source => !weightUnit(billLineUnit(source)));
    record.cost_cents = incompatibleSource ? null : cents(cell?.base_cost);
    record.cost_evidence = cell && !incompatibleSource ? { ...costEvidence(cell, 'base_cost', options.billReviews || new Map(), options.floor),
      setup_source: 'profitability_product_setup', setup_target: 'profitability', group_id: cell.group_id,
      quantity: record.quantity, unit: record.unit, rate_per_unit: record.cost_cents === null ? null : record.cost_cents / 100 / record.quantity,
      effective_date: null, estimate: cell.cost_method !== 'release', allocations: [] } : null;
    if (record.cost_cents === null && record.unit === 'yd' && record.nexttrade_mapping?.group_id) {
      const groupId = canonicalGroupIds.get(record.nexttrade_mapping.group_id);
      const rates = list(input.groupCosts).filter(rate => rate.group_id === groupId);
      const manual = rates.length === 1 ? rates[0] : null;
      const rate = manual && typeof manual.cost_per_lb !== 'boolean' ? amount(manual.cost_per_lb) : null;
      // This legacy column stores a per-yard rate only when cost_unit is sold_unit.
      // Linear metres and pounds must not inherit it, and no supplier portion is claimed.
      if (manual?.cost_unit === 'sold_unit' && rate > 0) {
        record.cost_cents = cents(record.quantity * rate);
        record.cost_evidence = { method: 'manual', allocation_kind: 'manual_group',
          setup_source: 'profitability_product_setup', setup_target: 'profitability', group_id: groupId,
          quantity: record.quantity, unit: 'yd', rate_per_unit: rate, cost_unit: 'sold_unit',
          effective_date: null, estimate: true, allocated_cents: record.cost_cents, bills: [], allocations: [] };
      }
    }
    const typedCompatible = typed && unitKey(typed.unit) === record.unit && typed.currency === record.currency;
    if (record.cost_cents === null && typedCompatible && amount(typed.cost_per_unit) !== null && amount(typed.cost_per_unit) >= 0) {
      record.cost_cents = cents(record.quantity * Number(typed.cost_per_unit));
      record.cost_evidence = { method: 'typed_effective_cost', setup_source: 'product_costs', setup_target: 'pnl',
        product_key: typed.product_key, cost_id: options.floor && typed.effective_from < options.floor ? null : typed.id,
        quantity: record.quantity, unit: record.unit, rate_per_unit: Number(typed.cost_per_unit),
        effective_date: options.floor && typed.effective_from < options.floor ? null : typed.effective_from,
        history_hidden: !!options.floor && typed.effective_from < options.floor, estimate: true,
        allocated_cents: record.cost_cents, bills: [], allocations: [] };
    }
    if (!Number.isSafeInteger(record.cost_cents) || record.cost_cents < 0) {
      record.cost_cents = null;
      record.reason = typed && !typedCompatible ? 'Typed product cost requires a verified matching unit and currency'
        : lengthOnly || incompatibleSource ? 'Product cost requires compatible source units; no length-to-weight conversion applied'
        : 'Applicable product cost missing from existing setup';
      continue;
    }
    if (record.cost_evidence?.method === 'typed_effective_cost' || cell?.cost_method !== 'release') continue;
    if (cell.keep_unit || !(cell.pounds > 0)) { record.reason = 'Release product portion needs a verified compatible quantity'; record.cost_cents = null; continue; }
    for (const source of list(cell.cost_sources)) {
      const matches = list(input.billLines).filter(l => l.bill_id === source.bill_id && l.line_kind === 'item'
        && l.description === source.description && amount(l.qty) === source.qty && (l.unit || null) === source.unit
        && cents(l.cost_amount ?? l.amount) === cents(source.cost));
      if (matches.length !== 1 || !matches[0].id || !(source.pounds > 0) || cents(source.cost) === null) {
        record.reason = 'Supplier product portion identity is ambiguous'; record.cost_cents = null; break;
      }
      const sourceKey = source.bill_id + ':' + matches[0].id;
      const totalWeight = cell.cost_sources.reduce((n, s) => n + s.pounds, 0);
      const usedWeight = cell.pounds * source.pounds / totalWeight;
      const claim = { id: record._identity + ':' + sourceKey, bill_id: source.bill_id, bill_line_id: matches[0].id,
        source_date: source.bill_date, description: source.description,
        source_cost_cents: cents(source.cost), source_quantity: source.pounds, quantity: usedWeight,
        allocated_cents: Math.round(cents(source.cost) * usedWeight / source.pounds), currency: record.currency };
      record.allocations.push(claim);
      if (record.eligible) {
        if (!claims.has(sourceKey)) claims.set(sourceKey, []);
        claims.get(sourceKey).push({ record, claim });
      }
    }
  }
  // A shared source needs conserved product portions, not a bill-total match.
  // KTC purchase-pool use does not prove which units remain available to NextTrade.
  // NT exact match (Claude) — a bill line already matched exactly cannot also feed a release-method portion.
  const exactSourceKeys = new Set(records.flatMap(r => r._exactPartial ? r._exactPartial.allocations : r._exact && !r.reason ? r.allocations : [])
    .map(a => a.bill_id + ':' + a.bill_line_id));
  for (const [sourceKey, entries] of claims.entries()) {
    const { claim } = entries[0];
    if (exactSourceKeys.has(sourceKey)) {
      entries.forEach(({ record }) => { record.cost_cents = null; record.reason = 'This supplier bill line is matched exactly to a NexTrade order — match this line on Match costs too.'; });
      continue;
    }
    const ktcOverlap = list(options.ktcCells).some(c => list(c.cost_sources).some(s => s.bill_id === claim.bill_id && s.description === claim.description));
    const used = entries.reduce((n, e) => n + e.claim.quantity, 0);
    if (ktcOverlap || used > claim.source_quantity + 0.000001) {
      entries.forEach(({ record }) => { record.cost_cents = null;
        record.reason = ktcOverlap ? 'Shared KTC/NextTrade supplier product portion requires review' : 'Supplier product quantity overallocated across selected invoices'; });
    } else {
      const target = Math.round(claim.source_cost_cents * used / claim.source_quantity);
      const ordered = entries.map(e => ({ ...e, exact: claim.source_cost_cents * e.claim.quantity / claim.source_quantity }))
        .sort((a, b) => (b.exact % 1) - (a.exact % 1) || a.claim.id.localeCompare(b.claim.id));
      ordered.forEach(e => { e.claim.allocated_cents = Math.floor(e.exact); });
      let remainder = target - ordered.reduce((n, e) => n + e.claim.allocated_cents, 0);
      ordered.forEach(e => { if (remainder-- > 0) e.claim.allocated_cents++; });
    }
  }
  // NT exact match (Claude) — partly matched lines: exact part + the line's own reliable estimate for the rest, or unknown.
  records.filter(r => r._exactPartial).forEach(record => {
    const combined = combinePartial(record._exactPartial, { cost_cents: record.cost_cents, reason: record.reason,
      method: record.cost_evidence?.method || null, allocations: record.allocations }, record.quantity, record.unit);
    record.exact_matched_quantity = record._exactPartial.matched_qty;
    record.exact_known_cost_cents = combined.known_cents;
    record.cost_cents = combined.cost_cents;
    record.reason = combined.reason;
    record.allocations = combined.reason ? [] : combined.allocations;
    record.cost_evidence = combined.reason ? null : { ...combined.evidence, setup_source: 'nextrade_exact_match', setup_target: 'profitability', effective_date: null };
    delete record._exactPartial;
  });
  records.forEach(record => {
    delete record._identity; delete record._typed; delete record._exact; delete record._nt; delete record._line;
    if (record.reason) record.allocations = [];
    else if (record.allocations.length) record.cost_cents = record.allocations.reduce((n, a) => n + a.allocated_cents, 0);
    if (record.cost_evidence) {
      record.cost_evidence.product_code = record.product_code;
      record.cost_evidence.nexttrade_mapping = record.nexttrade_mapping;
      record.cost_evidence.release_number = record.release_number;
      record.cost_evidence.release_resolution = record.release_resolution;
      record.cost_evidence.source_evidence = record.source_evidence;
      record.cost_evidence.allocated_cents = record.cost_cents;
      record.cost_evidence.allocations = record.allocations;
      record.cost_evidence.rate_per_unit = record.cost_cents === null || !(record.quantity > 0) || !record.product_cost_applicable
        ? null : record.cost_cents / 100 / record.quantity;
    }
  });
  return records;
}

export function attachNexttradeProductCosts(profitability, invoices, { floor, nexttradeMappings, exactMatches, ntGroups, lineCosts } = {}) {
  const context = nexttradeContexts.get(profitability);
  if (!context) throw new Error('Product-cost setup context is unavailable');
  return { ...profitability, nexttrade_product_costs: buildNexttradeProductCosts(invoices, context.input, context.typedCosts,
    { floor, nexttradeMappings, exactMatches, ntGroups, lineCosts, ktcCells: context.ktcCells, reportSelections: context.reportSelections, billReviews: context.billReviews }) };
}

// The match screen uses the same all-period KTC source ownership as the report.
export function nexttradeKtcSourceKeys(profitability) {
  const context = nexttradeContexts.get(profitability);
  if (!context) throw new Error('Product-cost setup context is unavailable');
  return ktcCostSourceKeys(context.ktcCells);
}

// Cost confirmation must not change which customer invoices count as sales.
export function confirmedCostDb(db) {
  return {
    from(table) {
      const source = db.from(table);
      if (table !== 'vendor_bills') return source;
      return {
        select(columns) {
          return source.select(columns).eq('currency', 'USD')
            .eq('validation_status', 'validated').or('disputed.is.null,disputed.eq.false')
            .or('wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID);
        },
      };
    },
  };
}

export async function loadCashProfitability(db, { from, to, floor, includeNexttradeSales, reportSelections = [], inboundCostContext = null, strict = false }) {
  const reject = message => { const error = new Error(message); error.status = 503; throw error; };
  if (strict === true && (includeNexttradeSales || inboundCostContext || !Array.isArray(reportSelections))) reject('Strict capture requires freshly loaded KTC sources and saved selections.');
  const loaded = await loadProfitabilityInput(db, { strict: strict === true });
  if (strict === true) {
    const arrays = ['invoices', 'items', 'bills', 'billLines', 'warehouseRows', 'groups', 'groupNames', 'nameUnits', 'lineUnits', 'factors', 'terms',
      'lineReleasePounds', 'estimates', 'nameKinds', 'customerTerms', 'lineCosts', 'groupCosts', 'partEstimates', 'freeBillNames'];
    const flags = ['keep_unit_ready', 'shipping_terms_ready', 'kinds_ready', 'customer_terms_ready', 'manual_costs_ready', 'part_estimates_ready', 'free_names_ready'];
    if (!loaded?.input || arrays.some(key => !Array.isArray(loaded.input[key])) || flags.some(key => loaded.input[key] !== true)
      || loaded.input.warehouseOn !== true || !loaded.input.customerNames) reject('Strict profitability input is incomplete.');
    // Match assembleProfitability's isLive + USD population exactly. Draft,
    // proforma, voided and null statuses still enter that engine's calculations.
    const includedInvoices = loaded.input.invoices.filter(invoice =>
      !['void', 'cancelled', 'archived', 'deleted'].includes(invoice.record_status) && (invoice.currency || 'USD') === 'USD');
    const itemInvoices = new Set(loaded.input.items.map(item => item.invoice_id));
    if (includedInvoices.some(invoice => {
      const relevant = invoice.invoice_date >= from && invoice.invoice_date <= to;
      // Off-month lines participate in shared supplier allocations; unrelated old
      // empty invoices do not prevent capturing a different, complete month.
      return (relevant || itemInvoices.has(invoice.id)) && (!invoice.currency || !invoice.invoice_date
        || relevant && !itemInvoices.has(invoice.id));
    })) reject('Invoice currency, date or line input is missing.');
    const usdInvoices = new Set(includedInvoices.map(invoice => invoice.id));
    if (loaded.input.items.some(item => usdInvoices.has(item.invoice_id) && [item.quantity, item.unit_price].some(value =>
      value === null || value === undefined || value === '' || typeof value === 'boolean' || !Number.isFinite(Number(value)))))
      reject('Invoice quantity or sales price is missing.');
  }
  if (loaded.setup_needed) throw new Error('Shipment cost setup is not available. No profitability total was produced.');
  if (loaded.billsNote) throw new Error('Validated shipment bills could not be read. No profitability total was produced.');
  if (loaded.whNote) throw new Error('Warehouse shipment costs could not be verified. No profitability total was produced.');
  // D5 (Max 9 Dec) — a failed receipt-cost read keeps the 2¢ / lb default for every sale instead of stopping the report
  let inboundNote = null;
  if (!inboundCostContext) { const safe = await loadInboundReportContextSafe(db, { ...loaded.input, floor, strict }); inboundCostContext = safe.context; inboundNote = safe.note; }
  if (strict && inboundNote) reject('Receipt costs could not be verified for capture.');
  // Retain all sale quantities for allocation across invoices; the report engine applies
  // the authorized date range before returning rows. A period must not reuse a whole bill.
  // Customer-billed sales use the legacy invoice population, independently of the
  // cost-review gate. Included CNF shipping is a cost, never additional sales.
  const sales = assembleProfitability({ ...loaded.input });
  const eligible = await fetchAllRows(() => db.from('vendor_bills').select('id,validation_status,disputed', strict === true ? { count: 'exact' } : undefined)
    .eq('currency', 'USD')
    .or('wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID).order('id'), { strict: strict === true });
  if (strict === true && eligible.some(bill => !Object.hasOwn(bill, 'validation_status') || !Object.hasOwn(bill, 'disputed'))) reject('Bill review input is incomplete.');
  const billReviews = new Map(eligible.map(bill => [bill.id, bill.disputed ? 'disputed' : bill.validation_status]));
  const costBills = loaded.input.bills.filter(bill => billReviews.has(bill.id) && billReviews.get(bill.id) !== 'disputed');
  const report = projectForWindow(assembleProfitability({ ...loaded.input,
    bills: costBills, inboundCostContext }), floor);
  const estimates = assembleProfitability({ ...loaded.input, bills: [], billLines: [] });
  if (strict === true) estimates.cells.forEach(c => {
    c.cost_evidence = Object.fromEntries(['base_cost', 'commission', 'inbound_allowance', 'brokerage', 'bonded', 'trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share']
      .map(category => [category, costEvidence(c, category, new Map(), floor)]));
  });
  const estimateByCell = new Map(estimates.cells.map(c => [JSON.stringify([c.invoice_id, c.line_id, c.release]), c]));
  const releaseCells = new Map();
  report.cells.forEach(c => { if (!releaseCells.has(c.release)) releaseCells.set(c.release, []); releaseCells.get(c.release).push(c); });
  report.cells.forEach(c => {
    c.cost_review = { ...c.cost_review };
    c.cost_evidence = { ...c.cost_evidence };
    c.bonded_bills = c.origin === 'HOUSTON' ? costBills.filter(b => b.bill_type === 'bonded_brokerage'
      && b.shipment_direction !== 'operational' && String(b.release_number || '').replace(/[^a-z0-9]/gi, '') === c.release)
      .map(b => ({ bill_id: b.id, bill_number: b.bill_number, vendor: b.vendor_name, bill_date: b.bill_date, amount: Number(b.total_amount) })) : [];
    for (const category of ['base_cost', 'commission', 'inbound_allowance', 'brokerage', 'bonded', 'trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share']) {
      if (category !== 'inbound_allowance' || !c.inbound_receipt_cost?.applied) c.cost_evidence[category] = costEvidence(c, category, billReviews, floor);
      if (!['base_cost', 'commission', 'inbound_allowance'].includes(category) && c.release) {
        const peers = releaseCells.get(c.release);
        c.cost_evidence[category].allocation_weight_lb = peers.every(p => Number.isFinite(p.pounds)) ? peers.reduce((n, p) => n + p.pounds, 0) : null;
        c.cost_evidence[category].release_total_cents = peers.every(p => Number.isFinite(p[category])) ? peers.reduce((n, p) => n + Math.round(p[category] * 100), 0) : null;
      }
    }
    const baseline = estimateByCell.get(JSON.stringify([c.invoice_id, c.line_id, c.release]));
    for (const component of ['base_cost', 'commission', 'trucking_cost', 'freight_cost', 'bonded']) {
      if (component === 'base_cost' && c.cost_correction_applied) continue;
      const sources = component === 'base_cost' || component === 'commission' ? c.cost_sources || []
        : component === 'bonded' ? /^bill /.test(c.bonded_from || '') ? c.bonded_bills : []
        : (c.outbound_bills || []).filter(b => b.type === (component === 'trucking_cost' ? 'trucking' : 'shipping'));
      const ids = [...new Set(sources.map(b => b.bill_id).filter(Boolean))];
      if (!ids.length) continue;
      c.cost_review[component] = { bill_ids: ids, status: ids.every(id => billReviews.get(id) === 'validated') ? 'validated' : 'unreviewed',
        estimate_before_bill: baseline?.[component] ?? null };
    }
  });
  // Off-month RTM funding also needs the bill's itemized fee components. The
  // engine displays only period expenses and reserves historical coverage once.
  const expenseBillIds = new Set(loaded.input.bills.filter(bill => billReviews.has(bill.id) && bill.record_status === 'active'
    && bill.bill_date && (!floor || bill.bill_date >= floor)).map(bill => bill.id));
  const expenseBillLines = list(loaded.input.billLines).filter(line => expenseBillIds.has(line.bill_id))
    .map(({ id, bill_id, line_kind, description, amount }) => ({ id, bill_id, line_kind, description, amount }));
  const result = { ...report, can_see_margin: true, reviewed_costs_only: false, cost_review_available: true, window_floor: floor,
    cells: attachRtmServiceCoverage(report.cells, costBills, floor),
    expense_bill_lines: expenseBillLines,
    disputed_bill_ids: eligible.filter(bill => bill.disputed).map(bill => bill.id),
    estimate_cells: estimates.cells,
    sales_cells: sales.cells.map(({ invoice_id, line_id, release, goods_revenue, transport_revenue }) =>
      ({ invoice_id, line_id, release, goods_revenue, transport_revenue })),
    warehouse_note: loaded.whNote, cost_confirmation_rule: 'unreviewed_bills_provisional_recheck_on_validation' };
  if (includeNexttradeSales) {
    const typedCosts = await fetchAllRows(() => db.from('product_costs')
      .select('id,product_key,product_label,cost_per_unit,effective_from,currency').order('effective_from'));
    nexttradeContexts.set(result, { input: { ...loaded.input, bills: costBills },
      typedCosts, ktcCells: sales.cells, reportSelections, billReviews });
  }
  if (strict === true) {
    const lineCosts = new Map(loaded.input.lineCosts.map(row => [row.invoice_item_id, row]));
    const corrections = new Map(loaded.input.lineCostCorrections.map(row => [row.invoice_item_id, row]));
    const groupCosts = new Map(loaded.input.groupCosts.map(row => [row.group_id, row]));
    const invoiceTerms = new Map(loaded.input.terms.map(row => [row.invoice_id, row]));
    for (const cell of [...result.cells, ...result.estimate_cells]) cell.snapshot_source_context = {
      configured_line_cost: lineCosts.get(cell.line_id) || null,
      documented_correction: corrections.get(cell.line_id) || null,
      configured_group_cost: groupCosts.get(cell.group_id) || null,
      invoice_terms: invoiceTerms.get(cell.invoice_id) || null
    };
    // Hash exactly the loaded policy inputs, not wall-clock metadata or a rounded
    // display projection. Maps/sets in allocation context retain their contents.
    const source = JSON.parse(JSON.stringify({ input: loaded.input, eligible, inboundCostContext }, (key, value) =>
      value instanceof Map ? [...value.entries()] : value instanceof Set ? [...value.values()] : value));
    result.snapshot_input_validity = { strict: true, complete: true, inbound_receipts: inboundCostContext ? 'enabled' : 'disabled',
      source_digest: { algorithm: 'sha256', value: createHash('sha256').update(canonicalEstimateSnapshot(source)).digest('hex') } };
  }
  if (inboundNote && result && typeof result === 'object') result.inbound_note = inboundNote;
  return result;
}
