import { nyLocalToUtcMs, releasesOf, stageRank } from './order-lifecycle';
import { sectionLink, sectionLabel } from './order-sections';
import { hubItemSection } from './order-next-move';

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

// v55.83 (Max 10 Dec: "a button that will take me to the exact place where i can update or fix the issue") — where each order item is fixed.
// A Nextrade fix is the order's edit page at the section's form (the section heading; the person clicks it open). Only a link that
// looks like a Nextrade order edit page is used (sectionLink checks it); no link → no Fix button, the Order report stays the way in.
function nextradeFix(link, section) {
  const href = sectionLink(link, section);
  return href ? { kind: 'nextrade', href, section, label: sectionLabel(section) } : null;
}

// the Nextrade sections, in stage order, where these Hub checklist items are entered (Hub-only items such as a bank deposit match are left out)
const SECTION_ORDER = ['order_details', 'preload', 'shipping_in_process', 'shipped', 'post_loading_documentation', 'end_stage', 'closed'];
function bySection(items, deposit) {
  const out = [];
  for (const item of items) {
    const section = hubItemSection(item, deposit);
    if (!SECTION_ORDER.includes(section)) continue;
    let group = out.find(entry => entry.section === section);
    if (!group) { group = { section, labels: [] }; out.push(group); }
    group.labels.push(item.label);
  }
  return out.sort((first, second) => SECTION_ORDER.indexOf(first.section) - SECTION_ORDER.indexOf(second.section));
}

// a single live draft / in-approval invoice on the release is opened straight in the invoice editor (only its id travels)
function invoiceFix(invoice) {
  if (!invoice || !['draft_only', 'in_approval'].includes(invoice.state)) return null;
  const want = invoice.state === 'in_approval' ? ['internal_review'] : ['draft', '', null, undefined];
  const live = (invoice.all || []).filter(item => (item.record_status || 'active') === 'active' && want.includes(item.approval_status));
  return live.length === 1 && live[0].id != null ? { kind: 'invoice', id: live[0].id } : null;
}

// bonded Houston (USA) orders: Post Load Documentation also needs details the warehouse does not send to the Hub
function notSentCount(evaluation, stage) {
  const move = evaluation.next_move;
  if (!move || !move.next || move.next.stage !== stage || !Array.isArray(move.needs)) return 0;
  return move.needs.filter(item => item.state === 'not_sent').length;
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

    const nextradeLink = evaluation.links?.nextrade || null;

    function add(task, issue, steps, completed, stuck = false, paperworkReady = false, fix = null) {
      if (!allowed.has(task)) return;
      const key = [task, source, orderId, encodeURIComponent(release)].join(':');
      if (issue && open) {
        tasks.push({ key, title, issue: title + ' ' + issue, steps, todo: steps[0], stuck, paperworkReady,
          target: { kind: 'order', id: orderId, source, release }, fix });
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
      const openInvoice = invoiceIssue && !invoiceFlags.length && !matchesNeedReview ? invoiceFix(invoice) : null;
      add('order_no_invoice', invoiceIssue ? 'shipped and ' + invoiceIssue[0] + '.' + paperworkStatus : null,
        invoiceIssue ? [openInvoice ? 'Press “Open the invoice →” — it opens in the invoice editor.' : 'Open the Order report and check its linked invoices and any match warnings.',
          invoiceFlags.length ? 'Resolve any invoice-link warning before issuing an invoice.' : invoiceIssue[1]] : [],
        shipped && invoice?.state === 'current' && invoiceFlags.length === 0, false, customerPaperwork?.status === 'done', openInvoice);
    }

    const paperworkFix = nextradeFix(nextradeLink, 'post_loading_documentation');
    const bondedMissing = notSentCount(evaluation, 'post_loading_documentation');
    add('order_paperwork', shipped && paperworkMissing.length ? 'shipped with Warehouse paperwork still open.' : null,
      [paperworkFix ? 'Press “Fix in Nextrade → Post Load Documentation ↗”. The order opens in Nextrade at that section; click its heading to open it.' : 'Open the Order report, then its Warehouse link.',
        'In Post Load Documentation, fill in: ' + paperworkMissing.map(item => item.label).join(', ') + '. Then press Submit.']
        .concat(bondedMissing ? ['Bonded Houston order: also check its ' + bondedMissing + ' bonded details (BOL, seal photo, container, AES ITN, seal number, inspector, sign-off date, owner name) at the top of the Nextrade order page. They are not sent to the Hub.'] : []),
      shipped && checklistComplete(paperwork), false, false, paperworkFix);

    const preloadSections = bySection(preloadMissing, evaluation.deposit);
    const preloadFix = preloadSections.length ? nextradeFix(nextradeLink, preloadSections[0].section) : null;
    const hubOnly = preloadMissing.filter(item => !SECTION_ORDER.includes(hubItemSection(item, evaluation.deposit))).map(item => item.label);
    add('order_preload', order.status === 'preload' && !shipped && preloadMissing.length ? 'needs items before Shipping In Process.' : null,
      [preloadFix ? 'Press “Fix in Nextrade → ' + preloadFix.label + ' ↗”. The order opens in Nextrade at that section; click its heading to open it.' : 'Open the Order report and check Pre-load and Shipping In Process.',
        'Provide: ' + preloadSections.map(group => 'in ' + sectionLabel(group.section) + ' — ' + group.labels.join(', ')).concat(hubOnly.length ? ['in the Hub — ' + hubOnly.join(', ')] : []).join('; ') + '.']
        .concat(preloadSections.length > 1 ? ['Submit each section after filling it in.'] : []),
      rank >= stageRank('preload') && checklistComplete(preload), false, false, preloadFix);

    const lateLoad = rank < shippingRank && !shipped && ['missed', 'short_notice', 'overdue_unshipped'].includes(deadline?.state);
    const loadFix = nextradeFix(nextradeLink, 'shipping_in_process');
    add('order_load_stage', lateLoad ? 'has a scheduled load but has missed the Shipping In Process deadline.' : null,
      [loadFix ? 'Press “Fix in Nextrade → Shipping In Process ↗”. The order opens in Nextrade at that section; check the load date and time there.' : 'Open the Order report and verify the Warehouse load date and time.',
        'Complete the Warehouse requirements and move the order to Shipping In Process once it is ready.'],
      rank >= shippingRank, true, false, loadFix);
    const shippedFix = nextradeFix(nextradeLink, 'shipped');
    add('order_scan_stage', rank < shippedRank && scannedPast ? 'shows a completed scan-out and a passed ship date. The Warehouse order still needs the Shipped status.' : null,
      [shippedFix ? 'Press “Fix in Nextrade → Shipped ↗”. The order opens in Nextrade at that section; check the shipment there.' : 'Open the Order report and verify the shipment in Warehouse.',
        'Enter the shipped date, tick “I confirm the date is correct” and press Submit (or have the Warehouse team do it).'],
      rank >= shippedRank && scannedPast, true, false, shippedFix);
  }

  tasks.sort((first, second) => Number(second.paperworkReady) - Number(first.paperworkReady));
  return { tasks, resolved };
}
