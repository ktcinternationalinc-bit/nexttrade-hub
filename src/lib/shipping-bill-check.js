import { fetchAllRows } from './profitability-load-server';
import { indexWarehouseShippingReferences, outboundBillConflicts, outboundBillReleases, splitReleases } from './warehouse-shipping';
import { WAREHOUSE_FEED_WINDOW } from './price-issue-notes';
import { WHO_PAYS_SINCE, PAYER_FIELDS, payerOf, priceOf, whoPaysPartGaps } from './invoice-who-pays';
import { estimateOf } from './bill-extra';
import { invoicePayersReady } from './invoice-payer-readiness';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { bothPartsEstimates } from './order-shipping-costs-server';
import { mayCoverBoth } from './order-shipping-costs';
import { extraCharges, listed, proposeOrders } from './bill-releases';

const transportParts = { shipping: 'freight', trucking: 'trucking' };
const shipmentCostTypes = ['shipping', 'trucking', 'bonded_brokerage', 'other_services'];
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function cents(amount) {
  return amount == null || amount === '' || !Number.isFinite(Number(amount)) ? null : Math.round(Number(amount) * 100);
}

export function isShippingBill(bill) {
  return shipmentCostTypes.includes(bill.bill_type) && !['inbound', 'operational'].includes(bill.shipment_direction);
}

function issue(code, text, details = {}) {
  return { code: 'shipment_' + code, text, ...details };
}

function receiptOrder(bill) {
  return (bill.created_at || bill.bill_date || '') + '|' + bill.id;
}

export function compareShippingBill(bill, lines, { warehouse, estimates, previousBills, combinedEstimates = [], both = null }) {
  const index = indexWarehouseShippingReferences(warehouse);
  const link = outboundBillReleases(bill, index);
  const flags = [];
  const transport = Boolean(transportParts[bill.bill_type]);
  const requiresOrder = transport && bill.shipment_direction === 'outbound';
  const result = { flags, releases: link.releases, match: { containers: link.containers, invoice: link.invoice }, comparisons: [], orders: [] };
  if (!link.releases.length) {
    if (requiresOrder) flags.push(issue('order_required', link.unresolved
      ? 'No unique Warehouse order for ' + link.unresolved.join(', ') + '. Confirm the release on the bill.'
      : 'No Warehouse order was matched. Enter the release, container, or an invoice number recorded for the order.', { rule_id: link.unresolved?.join(','), blocking: true }));
    return result;
  }

  const part = transportParts[bill.bill_type];
  const releases = link.releases.map(release => release.raw).join(', ');
  const key = link.releases.map(release => release.key).sort().join(',');
  const amount = cents(bill.total_amount);
  if (requiresOrder && bill.release_number) {
    const alternate = outboundBillReleases({ ...bill, release_number: null }, index);
    const disagrees = alternate.releases.filter(release => !link.releases.some(primary => primary.key === release.key));
    if (disagrees.length) flags.push(issue('order_conflict', 'The bill names release ' + releases + ', but its container or invoice number points to ' + disagrees.map(release => release.raw).join(', ') + '. Verify the order before validating.', { rule_id: key + ':' + disagrees.map(release => release.key).join(','), blocking: true }));
  }
  const unverified = link.releases.filter(release => {
    const orders = index.releases.get(release.key) || [];
    if (orders.length !== 1 || orders[0].conflict) return true;
    result.orders.push({ release: release.raw, order_id: orders[0].order_id });
    return false;
  });
  if (requiresOrder && unverified.length) {
    // Max 10 Dec: say WHY. Not in the Hub's copy at all = usually an order older than what the Warehouse sends; more than one = check which.
    // Same rule_id as before, so decisions already written on a bill stay attached to this issue.
    const notInCopy = unverified.filter(release => !(index.releases.get(release.key) || []).length);
    const several = unverified.filter(release => (index.releases.get(release.key) || []).length);
    const missingWords = notInCopy.length ? notInCopy.map(release => release.raw).join(', ') + (notInCopy.length === 1 ? ' is' : ' are') + ' not in the Warehouse orders the Hub receives. The Warehouse sends the Hub only ' + WAREHOUSE_FEED_WINDOW + ', so an older order is missing here even though it is still in the Warehouse. Look it up on the Warehouse Orders screen; if it is right, validate with your reason.' : '';
    const severalWords = several.length ? 'The Warehouse has more than one order, or a conflicting order, for ' + several.map(release => release.raw).join(', ') + '. Check on the Warehouse Orders screen which order this bill is for before validating.' : '';
    flags.push(issue('order_required', [missingWords, severalWords].filter(Boolean).join(' '), { rule_id: unverified.map(release => release.key).join(','), blocking: true, overridable: true, missing: several.length ? 'several' : 'not_in_copy' })); // AEF: the release is named, so a written note may clear it (the one-bill-per-release claim still applies)
  }
  const conflicts = outboundBillConflicts(previousBills, index);
  for (const release of link.releases) {
    const previous = (conflicts.get(release.key + ':' + bill.bill_type) || []).filter(other => other.validation_status === 'validated' || receiptOrder(other) < receiptOrder(bill));
    if (!previous.length) continue;
    flags.push(issue('duplicate_bill', release.raw + ' already has a ' + part + ' bill (' + previous.map(other => other.bill_number || other.vendor_name || 'unnumbered bill').join(', ') + '). Check whether this is a duplicate, a correction to the first bill, or a different release.', { rule_id: release.key + ':' + previous.map(other => other.id).sort().join(','), actual: amount === null ? undefined : amount / 100, blocking: true }));
  }
  if (amount === null || amount <= 0) return result;

  for (const line of extraCharges(lines)) {
    const charge = cents(line.amount);
    flags.push(issue('extra_charge', releases + ' · ' + line.description + ' (' + (bill.currency || 'USD') + ' ' + (charge / 100).toFixed(2) + '). Verify whether this charge was included in the estimate.', { line_no: line.line_no, rule_id: key + ':' + line.description, actual: charge / 100 }));
  }

  if (!part) {
    if (bill.bill_type === 'other_services' && bill.shipment_direction === 'outbound') {
      flags.push(issue('additional_service', releases + ' · additional service bill. Confirm that the service belongs to this shipment and was included in the estimate.', { rule_id: key, actual: amount / 100 }));
    }
    return result;
  }

  if (bill.currency && bill.currency !== 'USD') {
    flags.push(issue('currency', releases + ' · the bill is in ' + bill.currency + '. Compare it to the USD estimate using the applicable exchange rate.', { rule_id: key + ':' + bill.currency, actual: amount / 100 }));
    return result;
  }

  // both = this one bill covers the shipping and the trucking of its order: each source is the two parts together
  const parts = both ? ['freight', 'trucking'] : [part];
  const typedByRelease = new Map(estimates.map(row => [row.release_key + ':' + row.part, row.amount]));
  function quote(release, field) {
    const orders = index.releases.get(release.key) || [];
    return orders.length === 1 && !orders[0].conflict ? orders[0][field] : null;
  }
  const sources = [
    ['Hub estimate', (release, one) => typedByRelease.get(release.key + ':' + one) ?? quote(release, 'manual_' + one)],
    ['Nextrade Warehouse estimate', (release, one) => quote(release, one + '_estimate')],
  ];
  let compared = false;
  // Above the estimate, and another order is on the same booking or container: the first thing to look at is whether the bill is for that
  // order too. Only said here; a person adds the release.
  const more = transport ? proposeOrders(bill, warehouse).slice(0, 4) : [];
  const alsoFor = more.length ? ' ' + listed(more.map(order => order.raw)) + (more.length === 1 ? ' is' : ' are') + ' on the same ' + more[0].why + '. If this bill is for ' + (more.length === 1 ? 'that order' : 'those orders') + ' too, add the release to the bill.' : '';
  for (const [source, getAmount] of sources) {
    const values = link.releases.flatMap(release => parts.map(one => cents(getAmount(release, one))));
    if (values.some(value => value === null)) continue;
    compared = true;
    const expected = values.reduce((sum, value) => sum + value, 0);
    result.comparisons.push({ source, expected: expected / 100, actual: amount / 100, ...(both ? { both: true } : {}) });
    if (amount === expected) continue;
    flags.push(issue('amount_differs', releases + ' · ' + (both ? 'shipping and trucking' : part) + ' billed ' + dollars.format(amount / 100) + ' vs ' + source + ' ' + dollars.format(expected / 100) + ' (' + (amount > expected ? '+' : '−') + dollars.format(Math.abs(amount - expected) / 100) + ').' + (amount > expected ? alsoFor : ''), { rule_id: key + ':' + source, expected: expected / 100, actual: amount / 100 }));
  }
  if (link.releases.length === 1) {
    const release = link.releases[0];
    const otherType = bill.bill_type === 'shipping' ? 'trucking' : 'shipping';
    const counterpart = (conflicts.get(release.key + ':' + otherType) || []).filter(other => other.validation_status === 'validated' && (!other.currency || other.currency === 'USD') && outboundBillReleases(other, index).releases.length === 1);
    for (const combined of combinedEstimates) {
      const expected = cents(combined.amount);
      if (expected === null) continue;
      const bothBilled = counterpart.length === 1 && cents(counterpart[0].total_amount) !== null;
      const actual = amount + (bothBilled ? cents(counterpart[0].total_amount) : 0);
      if (!bothBilled && actual <= expected) continue;
      compared = true;
      const source = combined.source;
      result.comparisons.push({ source, expected: expected / 100, actual: actual / 100 });
      if (actual !== expected) flags.push(issue('combined_amount_differs', releases + ' · ' + (bothBilled ? 'shipping and trucking bills total ' : 'this bill alone is ') + dollars.format(actual / 100) + ' vs ' + source + ' ' + dollars.format(expected / 100) + '.', { rule_id: key + ':' + source, expected: expected / 100, actual: actual / 100 }));
    }
  }
  if (!compared && !combinedEstimates.length && bill.shipment_direction === 'outbound') {
    flags.push(issue('estimate_missing', releases + ' · no complete ' + part + ' estimate was found for this bill. Verify whether the billed cost was expected.', { rule_id: key + ':' + part, actual: amount / 100 }));
  }
  return result;
}

export async function checkShippingBill(db, bill, lines) {
  if (!isShippingBill(bill)) return { flags: [], releases: [] };
  const source = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
  if (source.error) throw new Error(source.error.message);
  const warehouse = await fetchAllRows(() => db.from('pl_warehouse_shipping')
    .select('id,section,order_id,release_key,release_number,status,conflict,flags,detail,freight_forwarder,trucker_name,freight_invoice,trucking_invoice,invoice_matches,freight_estimate,trucking_estimate,manual_freight,manual_trucking,booking_number,shipped_date,load_date')
    .eq('source', source.data?.value || 'nextrade-staging').eq('section', 'main').eq('superseded', false).eq('in_latest_feed', true).order('id'));
  const link = outboundBillReleases(bill, indexWarehouseShippingReferences(warehouse));
  if (!link.releases.length) return compareShippingBill(bill, lines, { warehouse, estimates: [], previousBills: [] });
  const singleRelease = link.releases.length === 1 ? link.releases[0] : null;
  const order = singleRelease && warehouse.find(row => row.release_key === singleRelease.key && !row.conflict);
  const invoiceId = order?.invoice_matches?.length === 1 ? order.invoice_matches[0].id : null;
  const part = transportParts[bill.bill_type];
  const [estimates, previousBills, releaseEstimate, invoiceEstimate, invoicePrices] = await Promise.all([
    fetchAllRows(() => db.from('pl_release_part_estimates').select('release_key,part,amount').in('release_key', link.releases.map(release => release.key)).order('release_key').order('part')),
    fetchAllRows(() => db.from('vendor_bills').select('id,bill_number,bill_date,vendor_name,created_at,total_amount,currency,bill_type,shipment_direction,validation_status,release_number,other_reference,warehouse_reference,disputed,shipment_releases:price_check->shipment_releases')
      .eq('record_status', 'active').eq('shipment_direction', 'outbound').in('bill_type', shipmentCostTypes).neq('id', bill.id).order('id')),
    singleRelease ? db.from('pl_release_estimates').select('outbound_estimate').eq('release_key', singleRelease.key).maybeSingle() : null,
    invoiceId ? singleInvoiceEstimate(db, invoiceId, singleRelease.key) : null,
    ktcPartPrices(db, invoiceId && part && warehouse.filter(row => row.release_key === singleRelease.key).length === 1 ? [{ invoiceId, releaseKey: singleRelease.key, part }] : []),
  ]);
  const combinedEstimates = [
    { source: 'Hub combined release estimate', amount: releaseEstimate?.data?.outbound_estimate },
    { source: 'Hub invoice shipping estimate', amount: invoiceEstimate },
  ].filter(estimate => cents(estimate.amount) !== null);
  // an order that names this company for the shipping and the trucking: does this one bill cover both?
  const oneCompany = part && link.releases.every(release => {
    const rows = warehouse.filter(row => row.release_key === release.key);
    return rows.length === 1 && mayCoverBoth(bill, rows[0]);
  });
  const both = oneCompany ? (await bothPartsEstimates(db, source.data?.value || 'nextrade-staging', [{ bill, releases: link.releases }])).get(bill.id) || null : null;
  const result = compareShippingBill(bill, lines, { warehouse, estimates, previousBills: previousBills.filter(other => !other.disputed), combinedEstimates, both });
  result.flags = result.flags.concat(await whoPaysFlags(db, bill, link.releases, warehouse));
  // The one estimate "Who paid the extra?" measures from: the same order the work feed uses (invoice price, warehouse quote, Hub estimate).
  const invoicePrice = invoicePrices[0];
  if (part) result.estimate = both || (invoicePrice == null ? estimateOf({ shipment_comparisons: result.comparisons }) : { source: 'invoice', cents: invoicePrice });
  return result;
}

// v55.83-AHT (Max 14 Dec: "if it's not clear, it goes into the validation notes") — an outbound trucking / shipping bill whose release's
// KTC invoice (made on or after 16 Nov 2026) does not say who pays that part, or the price KTC pays: a note in validation (the validator
// writes how it was checked), never a block. Nothing is said before sql/v55-83-AHT-invoice-who-pays.sql is run (no way to answer yet).
export async function whoPaysFlags(db, bill, releases, warehouse) {
  const part = transportParts[bill.bill_type];
  if (!part || !releases?.length || bill.shipment_direction !== 'outbound') return [];
  const keys = new Set(releases.map(release => release.key));
  const ids = [...new Set((warehouse || []).filter(row => keys.has(row.release_key) && !row.conflict)
    .flatMap(row => (row.invoice_matches || []).map(match => match?.id).filter(Boolean)))];
  if (!ids.length) return [];
  if (!await invoicePayersReady(db)) return [];
  const [invoices, terms] = await Promise.all([
    db.from('accounting_invoices').select('id, invoice_number, release_number, created_at, record_status, wave_business_id').in('id', ids),
    db.from('pl_invoice_terms').select('invoice_id,shipping_terms,' + PAYER_FIELDS).in('invoice_id', ids),
  ]);
  if (invoices.error) throw new Error(invoices.error.message);
  if (terms.error) throw new Error(terms.error.message);
  const termsOf = new Map((terms.data || []).map(row => [row.invoice_id, row]));
  const word = part === 'trucking' ? 'trucking' : 'shipping';
  return (invoices.data || [])
    .filter(invoice => (invoice.record_status || 'active') === 'active' && invoice.wave_business_id === US_WAVE_BUSINESS_ID
      && String(invoice.created_at || '').slice(0, 10) >= WHO_PAYS_SINCE)
    .sort((a, b) => String(a.invoice_number || '').localeCompare(String(b.invoice_number || '')))
    .flatMap(invoice => {
      const gaps = whoPaysPartGaps(termsOf.get(invoice.id), part);
      if (!gaps.length) return [];
      return [issue('invoice_who_pays', 'Invoice ' + (invoice.invoice_number || '(no number)') + (invoice.release_number ? ' for release ' + invoice.release_number : '')
        + ' does not say ' + gaps.join(' or ') + '. Check who pays the ' + word + ' before validating: KTC pays this bill only if KTC is responsible for the ' + word + '.'
        + ' The invoice is on the Work Feed list "Invoices that don\'t say who pays shipping and trucking".',
        { rule_id: String(invoice.id), blocking: false, invoice_id: invoice.id, part })];
    });
}

// What the release's one invoice says KTC pays for one part, in cents, for many bills at once. The same invoice the yellow box accepts:
// active, KTC's own, for this release alone. wants = [{ invoiceId, releaseKey, part }] → [cents, or null = not answered, no price, or the
// customer pays], in the same order. A read that fails throws: it is never "no price".
export async function ktcPartPrices(db, wants) {
  if (!wants.length || !await invoicePayersReady(db)) return wants.map(() => null);
  const ids = [...new Set(wants.map(want => want.invoiceId))];
  const invoices = new Map(); const terms = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const some = ids.slice(i, i + 100);
    const [invoiceRows, termRows] = await Promise.all([
      db.from('accounting_invoices').select('id,release_number,record_status,wave_business_id').in('id', some),
      db.from('pl_invoice_terms').select('invoice_id,' + PAYER_FIELDS).in('invoice_id', some),
    ]);
    if (invoiceRows.error || termRows.error) throw new Error('The invoice price for this shipment could not be read.');
    for (const row of invoiceRows.data || []) invoices.set(row.id, row);
    for (const row of termRows.data || []) terms.set(row.invoice_id, row);
  }
  return wants.map(({ invoiceId, releaseKey, part }) => {
    const invoice = invoices.get(invoiceId);
    if (!invoice || (invoice.record_status || 'active') !== 'active' || invoice.wave_business_id !== US_WAVE_BUSINESS_ID) return null;
    const releases = splitReleases(invoice.release_number);
    if (releases.length !== 1 || releases[0].key !== releaseKey || payerOf(terms.get(invoiceId), part) !== 'ktc') return null;
    return cents(priceOf(terms.get(invoiceId), part));
  });
}

// The same price for bills whose saved check is older than AJH and never kept it. bills = [{ id, bill_type, releaseKey }] → Map(id → cents)
export async function invoicePricesForBills(db, bills) {
  const source = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
  if (source.error) throw new Error('The Warehouse copy could not be read.');
  const keys = [...new Set(bills.map(bill => bill.releaseKey))]; const orders = new Map();
  for (let i = 0; i < keys.length; i += 100) {
    const rows = await db.from('pl_warehouse_shipping').select('release_key,conflict,invoice_matches').eq('source', source.data?.value || 'nextrade-staging')
      .eq('section', 'main').eq('superseded', false).eq('in_latest_feed', true).in('release_key', keys.slice(i, i + 100));
    if (rows.error) throw new Error('The Warehouse orders could not be read.');
    for (const row of rows.data || []) orders.set(row.release_key, (orders.get(row.release_key) || []).concat([row]));
  }
  const wants = bills.flatMap(bill => {
    const found = orders.get(bill.releaseKey) || [];
    const matches = found.length === 1 && !found[0].conflict && Array.isArray(found[0].invoice_matches) ? found[0].invoice_matches : [];
    return matches.length === 1 && matches[0]?.id ? [{ billId: bill.id, invoiceId: matches[0].id, releaseKey: bill.releaseKey, part: transportParts[bill.bill_type] }] : [];
  });
  const prices = await ktcPartPrices(db, wants);
  return new Map(wants.flatMap((want, i) => prices[i] == null ? [] : [[want.billId, prices[i]]]));
}

async function singleInvoiceEstimate(db, invoiceId, releaseKey) {
  const [invoice, terms] = await Promise.all([
    db.from('accounting_invoices').select('release_number').eq('id', invoiceId).maybeSingle(),
    db.from('pl_invoice_terms').select('shipping_cost_estimate').eq('invoice_id', invoiceId).maybeSingle(),
  ]);
  const releases = splitReleases(invoice.data?.release_number);
  return releases.length === 1 && releases[0].key === releaseKey ? terms.data?.shipping_cost_estimate : null;
}
