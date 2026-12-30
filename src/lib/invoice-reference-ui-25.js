import { isScopedUsInvoice, US_WAVE_BUSINESS_ID } from './business-of';
import { stageRank } from './order-lifecycle';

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
  const note = referenceNote(release, result, number);
  return note && note.tone === 'stop' ? note.en : '';
}

// Two invisible marks: without them a browser draws 1001-9001 as 9001-1001 inside an Arabic line.
const ltr = text => '\u2066' + text + '\u2069';

// v55.83-AKV: what to do when the order has no America number, in English and Egyptian Arabic, one message at a time.
// tone: stop = Save waits · wait = to read · good = done. use = the order number the button fills in. again = show "Check again".
// v55.83-ALB (Max 26 Dec 2026: "only for the Canada ticked numbers"): the order number is the invoice number of a ticked order (canada) only.
export function referenceNote(release, result, number) {
  const own = result && result.canada;
  const used = own ? own.used : result && result.used;
  if (!release || !result || result.reference || !(own || result.no_number)) return null;
  const typed = clean(number);
  const america = typed.match(/^AMERICA[ #.-]*(\d{1,12})$/i);
  // The same rule as the database: from 1884 on, only the Warehouse gives America numbers.
  const refused = !own && america && Number(america[1]) >= 1884 ? 'AMERICA ' + america[1] : '';
  const canadian = /^1001-/.test(release);
  const unticked = !own && !used && canadian && typed === release;
  const say = (tone, en, ar, more) => ({ tone: refused || unticked ? 'stop' : tone, use: '', again: false, ...more,
    en: (refused ? refused + ' cannot be used here: the Warehouse did not give it to this order. '
      : unticked ? release + ' cannot be the invoice number. ' : '') + en,
    ar: (refused ? 'مينفعش تستخدم ' + ltr(refused) + ' هنا: المخزن ما ادّاهوش للأوردر ده. '
      : unticked ? 'مينفعش ' + ltr(release) + ' يبقى رقم الفاتورة. ' : '') + ar });
  if (used) {
    const none = used === 'without a number';
    const second = !typed || typed === used || typed === release || (own && america);
    return say(second ? 'stop' : 'wait',
      'This order already has ' + (none ? 'an invoice without a number' : 'invoice ' + used) + '. Open that invoice instead of making a second one.',
      'الأوردر ده ليه فاتورة بالفعل ' + (none ? 'من غير رقم' : 'رقمها ' + ltr(used)) + '. افتحها بدل ما تعمل فاتورة تانية.');
  }
  if (own) {
    return !typed || america
      ? say('stop', 'This Canadian order has no America number. Use the order number ' + own.invoice_number + ' as the invoice number.',
        'الأوردر الكندي ده مالوش رقم America. استخدم رقم الأوردر ' + ltr(own.invoice_number) + ' كرقم للفاتورة.', { use: own.invoice_number })
      : say('good', 'Canadian order, no America number. The invoice number is the order number, ' + own.invoice_number + '.',
        'أوردر كندي من غير رقم America. رقم الفاتورة هو رقم الأوردر ' + ltr(own.invoice_number) + '.', { use: typed === own.invoice_number ? '' : own.invoice_number });
  }
  if (canadian && result.stage === 'closed') {
    return say('wait', 'This order is not marked for domestic inland delivery and has no America number. It is closed, so nobody can tick it any more. Ask your manager which invoice number to use.',
      'الأوردر ده مش متعلّم عليه إنه شحن بري داخلي في كندا ومالوش رقم America. وهو مقفول، فمحدش يقدر يعلّم عليه دلوقتي. اسأل مديرك تستخدم رقم فاتورة إيه.');
  }
  if (canadian && stageRank(result.stage) >= stageRank('shipped')) {
    return say('wait', 'This order is not marked for domestic inland delivery and has no America number. Customer in Canada: open the order in the Warehouse, turn on “Canada domestic inland order” at the top and press Check again. The America number box there stays locked. Another country: ask your manager.',
      'الأوردر ده مش متعلّم عليه إنه شحن بري داخلي في كندا ومالوش رقم America. لو العميل في كندا: افتح الأوردر في المخزن، شغّل “Canada domestic inland order” من فوق واضغط Check again. خانة رقم America هناك هتفضل مقفولة. لو بلد تانية: اسأل مديرك.', { again: true });
  }
  if (result.stage === 'pending') {
    return say('wait', 'This order has no America number yet. The Warehouse gives it by itself at Pre-Load Ready. The box there is locked on purpose, nobody types in it.',
      'الأوردر ده لسه ما خدش رقم America. المخزن بيديه الرقم لوحده في Pre-Load Ready. الخانة هناك مقفولة بقصد، محدش بيكتب فيها.', { again: true });
  }
  if (result.stage === 'preload' || result.stage === 'shipping_in_process') {
    return say('wait', 'This order has no America number yet. The Warehouse gives it by itself when Shipping In Process is saved on the order. The box there is locked on purpose, nobody types in it.',
      'الأوردر ده لسه ما خدش رقم America. المخزن بيديه الرقم لوحده لما حد يحفظ Shipping In Process في الأوردر. الخانة هناك مقفولة بقصد، محدش بيكتب فيها.', { again: true });
  }
  if (stageRank(result.stage) >= stageRank('shipped')) {
    return refused ? say('stop', 'This order is already shipped, so it will not get an America number. Ask your manager which invoice number to use.',
      'الأوردر ده اتشحن خلاص، فمش هياخد رقم America. اسأل مديرك تستخدم رقم فاتورة إيه.') : null;
  }
  return refused || canadian ? say('wait', 'The Warehouse has no America number for this order yet. Press Check again in a few minutes.',
    'المخزن لسه ما ادّاش الأوردر ده رقم America. اضغط Check again بعد كام دقيقة.', { again: true }) : null;
}

// v55.83-AKI: a ticked Canadian order without an America number carries its own order number. Filled in by itself only when the order has no
// invoice yet and the box is empty; anything typed stays until somebody presses the button.
export function applyCanadian(header, own, automatic) {
  return !own || (automatic && own.used) ? header : applyReference(header, own, automatic);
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
      if (canada || ref !== null || data.no_number !== true) { publish(canada ? { reference: ref, canada } : { reference: ref }); return; }
      publish({ reference: ref, no_number: true, ...(typeof data.stage === 'string' ? { stage: data.stage } : {}), ...(data.used === null || typeof data.used === 'string' ? { used: data.used } : {}) });
    } catch {
      if (!stopped) publish({ error: unavailable });
    } finally {
      clearTimeout(timeout);
    }
  }, 350);
  return () => { stopped = true; clearTimeout(timer); clearTimeout(timeout); controller.abort(); };
}
