import { nyLocalToUtcMs, releasesOf, stageRank } from './order-lifecycle';

const shippedRank = stageRank('shipped');
const shippingRank = stageRank('shipping_in_process');
const easternDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});

const invoiceIssues = {
  awaiting: ['has no KTC invoice', 'Verify the release and customer before creating the invoice.'],
  missing_overdue: ['has no KTC invoice', 'Verify the release and customer before creating the invoice.'],
  draft_only: ['has a draft KTC invoice that has not been issued', 'Open the existing draft and finish it.'],
  in_approval: ['has a KTC invoice awaiting approval', 'Follow up on the existing invoice’s approval.'],
  cancelled_only: ['has only cancelled or void KTC invoices', 'Review the void or cancellation before deciding whether a replacement is needed.'],
};

function calendarDay(value) {
  const day = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
  const timestamp = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().startsWith(day) ? day : '';
}

function shippedDateHasPassed(value, now) {
  const day = calendarDay(value);
  if (!day) return false;
  if (!/[T ]\d\d:\d\d/.test(String(value)) || /[T ]00:00(?::00)?$/.test(String(value))) {
    return day < easternDay.format(now);
  }
  const timestamp = /(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? Date.parse(value) : nyLocalToUtcMs(value);
  return Number.isFinite(timestamp) && timestamp <= now;
}

function checklistMissing(items) {
  return items.filter(item => item.applies && ['missing', 'waiting'].includes(item.status));
}

function checklistComplete(items) {
  return items.length > 0 && items.every(item => !item.applies || ['done', 'na'].includes(item.status));
}

export function orderWorkFeed(orders, { source, taskKeys, floor, checks, archived, invoiceReviewed, now = Date.now() }) {
  const allowed = new Set(taskKeys);
  const checked = new Set(Array.isArray(checks) ? checks.slice(0, 2000) : []);
  const tasks = [];
  const resolved = [];
  const releaseCounts = new Map();
  for (const evaluation of orders) {
    if (evaluation.order.status === 'cancelled') continue;
    for (const release of releasesOf(evaluation.order.release_number)) {
      releaseCounts.set(release, (releaseCounts.get(release) || 0) + 1);
    }
  }

  for (const evaluation of orders) {
    const { order, items, deadline, invoice } = evaluation;
    const release = String(order.release_number || '').trim();
    const releaseKeys = releasesOf(release);
    const orderId = Number(order.id);
    const rank = stageRank(order.status);
    if (rank < 0 || !Number.isSafeInteger(orderId) || orderId < 1 || releaseKeys.length !== 1 ||
        releaseCounts.get(releaseKeys[0]) !== 1 || /^\s*test\b/i.test(order.customer_name || '') ||
        archived(order) || !Array.isArray(items)) continue;
    const day = calendarDay(order.shipped_date) || calendarDay(deadline?.scheduled) || calendarDay(order.created_at);
    if (floor && (!day || day < floor)) continue;

    const open = order.status !== 'closed';
    const title = 'Release ' + release;
    const scanned = items.some(item => item.key === 'item_shipped_scanned_out' && item.status === 'done');
    const scannedPast = scanned && shippedDateHasPassed(order.shipped_date, now);
    const shipped = rank >= shippedRank || scannedPast;
    const paperwork = items.filter(item => item.stage === 'post_loading_documentation' && item.key !== 'ktc_invoice_created');
    const paperworkMissing = checklistMissing(paperwork);
    const customerPaperwork = paperwork.find(item => item.key === 'customer_email_all_paper_work');
    const preload = items.filter(item => item.stage === 'preload' || item.stage === 'shipping_in_process');
    const preloadMissing = checklistMissing(preload);

    function add(task, issue, steps, completed, stuck = false, paperworkReady = false) {
      if (!allowed.has(task)) return;
      const key = [task, source, orderId, encodeURIComponent(release)].join(':');
      if (issue && open) {
        tasks.push({ key, title, issue: title + ' ' + issue, steps, todo: steps[0], stuck, paperworkReady,
          target: { kind: 'order', id: orderId, source, release } });
      } else if (completed && checked.has(key)) {
        resolved.push(key);
      }
    }

    const invoiceState = invoice?.state;
    const invoiceFlags = invoice?.blocking_flags || [];
    const matchesNeedReview = invoiceState === 'current' && invoiceFlags.length > 0
      || ['awaiting', 'missing_overdue'].includes(invoiceState) && !!invoice?.all?.length;
    const invoiceIssue = !shipped ? null : matchesNeedReview
      ? ['has an invoice match that needs review', 'Check the existing matches before issuing an invoice.']
      : Object.hasOwn(invoiceIssues, invoiceState) ? invoiceIssues[invoiceState] : null;
    if (!invoiceReviewed(evaluation)) {
      const paperworkStatus = customerPaperwork?.status === 'done' ? ' Warehouse marks the customer paperwork complete.'
        : customerPaperwork ? ' Warehouse has no completed customer-paperwork checkbox.' : ' Customer-paperwork status is unavailable.';
      add('order_no_invoice', invoiceIssue ? 'shipped and ' + invoiceIssue[0] + '.' + paperworkStatus : null,
        invoiceIssue ? ['Open the Order report and check its linked invoices and any match warnings.',
          invoiceFlags.length ? 'Resolve any invoice-link warning before issuing an invoice.' : invoiceIssue[1]] : [],
        shipped && invoice?.state === 'current' && invoiceFlags.length === 0, false, customerPaperwork?.status === 'done');
    }
    add('order_paperwork', shipped && paperworkMissing.length ? 'shipped with Warehouse paperwork still open.' : null,
      ['Open the Order report, then its Warehouse link.', 'Review and complete: ' + paperworkMissing.map(item => item.label).join(', ') + '.'],
      shipped && checklistComplete(paperwork));
    add('order_preload', order.status === 'preload' && !shipped && preloadMissing.length ? 'needs items before Shipping In Process.' : null,
      ['Open the Order report and check Pre-load and Shipping In Process.', 'Provide: ' + preloadMissing.map(item => item.label).join(', ') + '.'],
      rank >= stageRank('preload') && checklistComplete(preload));

    const lateLoad = rank < shippingRank && !shipped && ['missed', 'short_notice', 'overdue_unshipped'].includes(deadline?.state);
    add('order_load_stage', lateLoad ? 'has a scheduled load but has missed the Shipping In Process deadline.' : null,
      ['Open the Order report and verify the Warehouse load date and time.', 'Complete the Warehouse requirements and move the order to Shipping In Process once it is ready.'],
      rank >= shippingRank, true);
    add('order_scan_stage', rank < shippedRank && scannedPast ? 'shows a completed scan-out and a passed ship date. The Warehouse order still needs the Shipped status.' : null,
      ['Open the Order report and verify the shipment in Warehouse.', 'Have the Warehouse team update the order to Shipped.'],
      rank >= shippedRank && scannedPast, true);
  }

  tasks.sort((first, second) => Number(second.paperworkReady) - Number(first.paperworkReady));
  return { tasks, resolved };
}
