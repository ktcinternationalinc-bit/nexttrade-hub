import { isScopedUsInvoice, US_WAVE_BUSINESS_ID } from './business-of';

const clean = value => String(value ?? '').trim();

// The list editor has its own serial expansion. The invoice form only looks up one complete release.
export function referenceRelease(editing, waveBusiness, release) {
  const text = clean(release);
  if (!editing || !/^\d{3,4}-\d{2,5}$/.test(text)) return '';
  if (editing === 'new') return waveBusiness === US_WAVE_BUSINESS_ID ? text : '';
  return editing.id && isScopedUsInvoice(editing) && clean(editing.release_number) !== text ? text : '';
}

// The marker only lives on the editor header. Save builds its own explicit database payload.
export function changeInvoiceField(header, field, value) {
  const next = { ...header, [field]: value };
  if (field === 'release_number' && clean(value) !== clean(header.release_number) && header._americaFill) {
    if (header.invoice_number === header._americaFill.number) next.invoice_number = header._americaFill.previous;
    delete next._americaFill;
  }
  if (field === 'invoice_number') delete next._americaFill;
  return next;
}

export function applyReference(header, reference, automatic) {
  if (!reference || clean(header.release_number) !== reference.release_number ||
      (automatic && clean(header.invoice_number))) return header;
  return { ...header, invoice_number: reference.invoice_number,
    _americaFill: { number: reference.invoice_number, previous: header.invoice_number || '' } };
}

export function referenceProblem(release, result, number) {
  if (!release) return '';
  if (!result) return 'Checking the Warehouse reference…';
  if (result.error) return result.error;
  if (result.reference && number !== result.reference.invoice_number) {
    return 'Apply the matching invoice number or correct the release before saving.';
  }
  const typed = clean(number);
  const america = typed.match(/^AMERICA[ #.-]*(\d{1,12})$/i);
  if (result.canada) {
    if (typed && typed === result.canada.used) return 'Invoice # ' + typed + ' already exists for this order. Open that invoice instead of making a second one.';
    if (!typed || america) return 'This Canadian order has no America number. Use the order number ' + result.canada.invoice_number + ' as the invoice number.';
  }
  // The same rule as the database: from 1884 on, only the Warehouse gives America numbers.
  if (result.no_number && america && Number(america[1]) >= 1884) {
    return 'The Warehouse did not give this order an America number, so AMERICA ' + america[1] + ' cannot be used here.';
  }
  return '';
}

// v55.83-AKI: a ticked Canadian order without an America number carries its own order number. Filled in by itself only when the order has no
// invoice yet and the box is empty; anything typed stays until somebody presses the button.
export function applyCanadian(header, canada, automatic) {
  return !canada || (automatic && canada.used) ? header : applyReference(header, canada, automatic);
}

export function referenceHint(release, result) {
  if (!result) return '';
  if (result.canada) {
    return result.canada.used ? 'Canadian order, no America number. It already has invoice ' + result.canada.used + '.' :
      'Canadian order, no America number. The invoice number is the order number, ' + result.canada.invoice_number + '.';
  }
  return result.no_number && /^1001-/.test(release) ?
    'The Warehouse has no America number for this order. If it is a Canadian order, turn on Canada domestic on the order in the Warehouse, then press Check again.' : '';
}

// Ignore a late response even if session lookup or the transport ignores AbortSignal.
export function watchReference(hubFetch, release, invoiceId, publish) {
  let stopped = false;
  let timeout;
  const controller = new AbortController();
  const unavailable = 'Could not verify the Warehouse reference. Please retry.';
  const timer = setTimeout(async () => {
    timeout = setTimeout(() => {
      if (stopped) return;
      stopped = true;
      controller.abort();
      publish({ error: unavailable });
    }, 15000);
    try {
      const response = await hubFetch('/api/accounting/invoice-write', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ action: 'america_reference', release_number: release, invoice_id: invoiceId })
      });
      const data = await response.json();
      if (stopped) return;
      if (!response.ok || data?.ok !== true) {
        publish({ error: typeof data?.error === 'string' && data.error.trim() ? data.error : unavailable });
        return;
      }
      const ref = data.reference;
      if (ref !== null && (ref?.release_number !== release ||
          typeof ref.invoice_number !== 'string' || !ref.invoice_number.trim() ||
          typeof ref.warehouse_reference !== 'string' || !ref.warehouse_reference.trim())) {
        publish({ error: unavailable });
        return;
      }
      const canada = ref === null ? data.canada : null;
      if (canada && (canada.release_number !== release || canada.invoice_number !== release)) {
        publish({ error: unavailable });
        return;
      }
      publish(canada ? { reference: ref, canada } : ref === null && data.no_number === true ? { reference: ref, no_number: true } : { reference: ref });
    } catch {
      if (!stopped) publish({ error: unavailable });
    } finally {
      clearTimeout(timeout);
    }
  }, 350);
  return () => { stopped = true; clearTimeout(timer); clearTimeout(timeout); controller.abort(); };
}
