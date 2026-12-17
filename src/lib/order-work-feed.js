import { nyLocalToUtcMs, releasesOf, stageRank, hasTime, canadaDomestic } from './order-lifecycle';
import { sectionLink, sectionLabel, STAGE_WORDS } from './order-sections';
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

function orderDay({ order, deadline }) {
  return calendarDay(order.shipped_date) || calendarDay(deadline?.scheduled) || calendarDay(order.created_at);
}

function paymentCents(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const cents = Number(match[1] + (match[2] || '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

// The Warehouse stores the sum of payment history in the wire amount fields.
// Keep one warning per saved invoice, including after the order closes. A corrected total clears it on refresh.
export function vendorPaymentWarnings(orders, { source, host }, floor) {
  const warnings = [];
  for (const evaluation of orders) {
    const { order, closedPaymentRow: row } = evaluation;
    const id = Number(order.id);
    if (!row || !Number.isSafeInteger(id) || id < 1 || order.status === 'cancelled' ||
        /^\s*test\b/i.test(order.customer_name || '') || (floor && orderDay(evaluation) < floor)) continue;
    function check(lane, invoice, status, total, paid, quote) {
      const totalCents = paymentCents(total);
      const paidCents = paymentCents(paid);
      if (status !== 'yes' || !totalCents || !paidCents || paidCents <= totalCents) return;
      warnings.push({
        key: [source, id, lane].join(':'), release: String(order.release_number || '').trim() || 'Order #' + id,
        lane, invoice: String(invoice || '').trim(), totalCents, paidCents, excessCents: paidCents - totalCents,
        quoteCents: paymentCents(quote),
        href: sectionLink('https://' + host + '/admin/orders/edit-order/' + id, 'closed'),
      });
    }
    // These two invoice field names are the original Warehouse column names.
    check('Freight forwarder', row.ff_invoivce, row.ff_paid, row.ff_invoice_total, row.ff_wire_amount, evaluation.shippingQuotes?.freight);
    check('Trucker', row.ff_invoice, row.trucker_paid, row.trucker_invoice_total, row.trucker_wire_amount, evaluation.shippingQuotes?.trucking);
  }
  return warnings;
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

// v55.83 (Max 11 Dec, order-stages notes 6 + 7) — what is still open in these stages. The order monitor attaches open_by_stage (the
// warehouse's own list when its copy sends one, else the Hub's mirror of the same rule, Canada domestic applied). Without it (older
// callers) the Hub's own checklist is used, Nextrade sections only.
const OPEN_STAGE_ORDER = ['preload', 'shipping_in_process', 'shipped', 'post_loading_documentation', 'end_stage', 'closed'];
function openIn(evaluation, stages) {
  const listed = evaluation.open_by_stage;
  if (listed && Array.isArray(listed.items)) return listed.items.filter(item => item && stages.includes(item.stage));
  const seen = new Set();
  return (evaluation.items || []).filter(item => item.applies && ['missing', 'waiting'].includes(item.status) && stages.includes(item.stage))
    .map(item => ({ stage: item.stage, key: item.key, label: item.label, section: hubItemSection(item, evaluation.deposit) }))
    .filter(item => SECTION_ORDER.includes(item.section) && !seen.has(item.key) && seen.add(item.key));
}
// v55.83 (Codex 11 Dec 15:48) — fields in these stages the Hub cannot see (an older warehouse copy without the field, bonded details the
// feed does not send). They are never open and never done: while any is left the item is not confirmed resolved. Older callers (no
// open_by_stage): the Hub checklist's untracked fields and the next move's not-sent details.
function unknownIn(evaluation, stages) {
  const listed = evaluation.open_by_stage;
  if (listed && Array.isArray(listed.items)) return Array.isArray(listed.unknown) ? listed.unknown.filter(item => item && stages.includes(item.stage)) : [{ stage: stages[0], key: 'unknown', label: 'the open-field check' }];
  const move = evaluation.next_move;
  const notSent = move && move.next && stages.includes(move.next.stage) && Array.isArray(move.needs) ? move.needs.filter(item => item.state === 'not_sent').map(item => ({ stage: move.next.stage, key: item.key, label: item.label })) : [];
  return (evaluation.items || []).filter(item => item.applies && item.status === 'untracked' && stages.includes(item.stage))
    .map(item => ({ stage: item.stage, key: item.key, label: item.label })).concat(notSent);
}
function checkWords(list) {
  const labels = [...new Set(list.map(item => item.label))];
  return labels.slice(0, 8).join(', ') + (labels.length > 8 ? ' and ' + (labels.length - 8) + ' more' : '');
}
function stagesOf(list) { return OPEN_STAGE_ORDER.filter(stage => list.some(item => item.stage === stage)); }
// "Booking Number, ERD" for one stage; "Pre-Load Ready — Deposit Received; Shipping In Process — Booking Number" for several
function openWords(list) {
  const stages = stagesOf(list);
  const labels = stage => list.filter(item => item.stage === stage).map(item => item.label).join(', ');
  return stages.length === 1 ? labels(stages[0]) : stages.map(stage => (STAGE_WORDS[stage] || stage) + ' — ' + labels(stage)).join('; ');
}
function earliestFix(link, list, fallback) {
  const sections = list.map(item => item.section).filter(section => SECTION_ORDER.includes(section))
    .sort((first, second) => SECTION_ORDER.indexOf(first) - SECTION_ORDER.indexOf(second));
  return nextradeFix(link, sections[0] || fallback);
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "12 Dec 2026" or "12 Dec 2026, 2:00 PM" (the warehouse stores New York time)
function dayWords(value) {
  const day = calendarDay(value);
  if (!day) return '';
  let words = Number(day.slice(8, 10)) + ' ' + MONTHS[Number(day.slice(5, 7)) - 1] + ' ' + day.slice(0, 4);
  const time = String(value).match(/[T ](\d{2}):(\d{2})/);
  if (time && hasTime(value)) { const hour = Number(time[1]); words += ', ' + ((hour % 12) || 12) + ':' + time[2] + (hour < 12 ? ' AM' : ' PM'); }
  return words;
}
// has the load date come? A load time: that moment has passed. A day only: that day has started (Eastern).
function loadMoment(value, now) {
  const day = calendarDay(value);
  if (!day) return null;
  const today = easternDay.format(now);
  if (hasTime(value)) { const at = nyLocalToUtcMs(value); return { come: at !== null && at <= now, today: day === today, timed: true }; }
  return { come: day <= today, today: day === today, timed: false };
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
    const day = orderDay(evaluation);
    if (floor && (!day || day < floor)) continue;

    const open = order.status !== 'closed';
    const title = 'Release ' + release;
    const scanned = items.some(item => item.key === 'item_shipped_scanned_out' && item.status === 'done');
    const scannedPast = scanned && shippedDateHasPassed(order.shipped_date, now);
    const shipped = rank >= shippedRank || scannedPast;
    const paperwork = items.filter(item => item.stage === 'post_loading_documentation' && item.key !== 'ktc_invoice_created');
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

    const canada = canadaDomestic(order) || evaluation.open_by_stage?.canada_domestic === true;
    // 6b (Max 11 Dec) — shipped, but fields are still open from Shipping In Process through End Stage (Closed is the close section)
    const openAfter = shipped && !canada ? openIn(evaluation, ['shipping_in_process', 'shipped', 'post_loading_documentation', 'end_stage']) : [];
    const docs = evaluation.client_docs;
    const clientDue = shipped && docs && ['pending','overdue'].includes(docs.state) && docs.due_at;
    if (clientDue && !openAfter.some(item => item.key === 'customer_email_all_paper_work' || item.label === 'Customer Email and all paperwork completed')) {
      openAfter.push({key:'customer_email_all_paper_work', stage:'post_loading_documentation', section:'post_loading_documentation', label:'Customer Email and all paperwork completed'});
    }
    const deadlineWords = clientDue ? ' Yasmeen Mahmoud · Client documents ' + (docs.state === 'overdue' ? 'overdue since ' : 'due by ') +
      new Date(docs.due_at).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) +
      ' ET. Send the client documents, then select Yes in Post-loading.' : '';
    const wrongStatus = rank < shippedRank;
    const shippedOn = dayWords(order.shipped_date);
    const paperworkFix = earliestFix(nextradeLink, openAfter, 'post_loading_documentation');
    // Codex 11 Dec 15:48: a field the Hub cannot see is never counted as done; the open-field check failing (open_by_stage null) neither
    const evidenceFailed = evaluation.open_by_stage === null;
    const unknownAfter = shipped && !canada ? unknownIn(evaluation, ['shipping_in_process', 'shipped', 'post_loading_documentation', 'end_stage']) : [];
    const bondedMissing = evaluation.open_by_stage ? 0 : notSentCount(evaluation, 'post_loading_documentation');
    add('order_paperwork', openAfter.length ? (shippedOn ? 'shipped on ' + shippedOn : 'shipped (no shipped date in Nextrade yet)') + ' — still open: ' + openWords(openAfter) + '.' + deadlineWords
        + (wrongStatus ? ' The Warehouse order still shows “' + (STAGE_WORDS[order.status] || order.status) + '”, not Shipped.' : '') : null,
      [paperworkFix ? 'Press “Fix in Nextrade → ' + paperworkFix.label + ' ↗”. The order opens in Nextrade at that section; click its heading to open it.' : 'Open the Order report, then its Warehouse link.',
        (stagesOf(openAfter).length > 1 ? 'Fill in, section by section: ' : 'In ' + (STAGE_WORDS[stagesOf(openAfter)[0]] || 'that section') + ', fill in: ') + openWords(openAfter) + (stagesOf(openAfter).length > 1 ? '. Press Submit after each section.' : '. Then press Submit.')]
        .concat(unknownAfter.length && evaluation.open_by_stage ? ['Also check in Nextrade — the Hub cannot see these here: ' + checkWords(unknownAfter) + '.'] : [])
        .concat(bondedMissing ? ['Bonded Houston order: also check its ' + bondedMissing + ' bonded details (BOL, seal photo, container, AES ITN, seal number, inspector, sign-off date, owner name) at the top of the Nextrade order page. They are not sent to the Hub.'] : []),
      (canada && !clientDue) || (shipped && !openAfter.length && !unknownAfter.length && !evidenceFailed), docs?.state === 'overdue' || wrongStatus || openAfter.some(item => item.stage === 'shipping_in_process' || item.stage === 'shipped'), false, paperworkFix);

    // 6a + note 7 (Max 11 Dec) — a load date is in and Pre-load / Shipping In Process is still open (a warning from the day the load date is
    // entered, urgent once it has come or the 30-hour rule is missed); or the load date has come and the order is still not Shipped.
    const loadValue = deadline?.scheduled || null;
    const load = loadValue ? loadMoment(loadValue, now) : null;
    const loadWords = load ? dayWords(loadValue) : '';
    const openBefore = !shipped && !canada ? openIn(evaluation, ['preload', 'shipping_in_process']) : [];
    const missedDeadline = rank < shippingRank && ['missed', 'short_notice', 'overdue_unshipped'].includes(deadline?.state);
    const notShipped = !shipped && !canada && !!load?.come ? openIn(evaluation, ['shipped']) : [];
    const unknownBefore = load && !shipped && !canada ? unknownIn(evaluation, ['preload', 'shipping_in_process']) : [];
    let loadIssue = null; let loadSteps = []; let loadFix = null;
    const when = !load ? '' : load.come ? (load.today && !load.timed ? ' is today' : ' has passed') : '';
    if (load && openBefore.length) {
      const names = stagesOf(openBefore).map(stage => STAGE_WORDS[stage] || stage).join(' and ');
      loadFix = earliestFix(nextradeLink, openBefore, 'shipping_in_process');
      loadIssue = '— load date ' + loadWords + when + ', and ' + names + ' ' + (stagesOf(openBefore).length > 1 ? 'are' : 'is') + ' not completed: ' + openWords(openBefore) + '.'
        + (missedDeadline && !load.come ? ' It also missed the Shipping In Process deadline (30 hours before loading).' : '');
      loadSteps = [loadFix ? 'Press “Fix in Nextrade → ' + loadFix.label + ' ↗”. The order opens in Nextrade at that section; click its heading to open it.' : 'Open the Order report, then its Warehouse link.',
        'Fill in: ' + openWords(openBefore) + (stagesOf(openBefore).length > 1 ? '. Press Submit after each section.' : '. Then press Submit.')]
        .concat(unknownBefore.length ? ['Also check in Nextrade — the Hub cannot see these here: ' + checkWords(unknownBefore) + '.'] : [])
        .concat([load.come ? 'The load date has come: bring the order status up to date in Nextrade now.' : 'Do this before the load date.']);
    } else if (load?.come && !shipped && !canada && !scannedPast) {
      loadFix = nextradeFix(nextradeLink, 'shipped'); // the scan-out tick and the shipped date are submitted in the Shipped form
      loadIssue = '— load date ' + loadWords + when + ', and the order is not marked Shipped yet' + (notShipped.length ? ' (still open: ' + openWords(notShipped) + ')' : '') + '.';
      loadSteps = [loadFix ? 'Press “Fix in Nextrade → ' + loadFix.label + ' ↗”. The order opens in Nextrade at that section; click its heading to open it.' : 'Open the Order report, then its Warehouse link.',
        'If the load left: tick Items Shipped and Scanned Out, enter the shipped date and press Submit. If it did not leave: change the load date in Shipping In Process.'];
    } else if (missedDeadline && !shipped && !canada) {
      loadFix = nextradeFix(nextradeLink, 'shipping_in_process');
      loadIssue = 'has a scheduled load but has missed the Shipping In Process deadline.';
      loadSteps = [loadFix ? 'Press “Fix in Nextrade → Shipping In Process ↗”. The order opens in Nextrade at that section; check the load date and time there.' : 'Open the Order report and verify the Warehouse load date and time.',
        'Complete the Warehouse requirements and move the order to Shipping In Process once it is ready.'];
    }

    const preloadSections = bySection(preloadMissing, evaluation.deposit);
    const preloadFix = preloadSections.length ? nextradeFix(nextradeLink, preloadSections[0].section) : null;
    const hubOnly = preloadMissing.filter(item => !SECTION_ORDER.includes(hubItemSection(item, evaluation.deposit))).map(item => item.label);
    // the load-date item above already names these fields with the load date: the order is listed once
    add('order_preload', order.status === 'preload' && !shipped && !canada && !(loadIssue && allowed.has('order_load_stage')) && preloadMissing.length ? 'needs items before Shipping In Process.' : null,
      [preloadFix ? 'Press “Fix in Nextrade → ' + preloadFix.label + ' ↗”. The order opens in Nextrade at that section; click its heading to open it.' : 'Open the Order report and check Pre-load and Shipping In Process.',
        'Provide: ' + preloadSections.map(group => 'in ' + sectionLabel(group.section) + ' — ' + group.labels.join(', ')).concat(hubOnly.length ? ['in the Hub — ' + hubOnly.join(', ')] : []).join('; ') + '.']
        .concat(preloadSections.length > 1 ? ['Submit each section after filling it in.'] : []),
      canada || (rank >= stageRank('preload') && checklistComplete(preload)), false, false, preloadFix);

    // not resolved while a load date is in and the Hub cannot see every Pre-load / Shipping In Process field (Codex 11 Dec 15:48)
    add('order_load_stage', loadIssue, loadSteps, !loadIssue && !(load && !shipped && !canada && (unknownBefore.length || evidenceFailed)), !!load?.come || missedDeadline, false, loadFix);
    const shippedFix = nextradeFix(nextradeLink, 'shipped');
    add('order_scan_stage', rank < shippedRank && scannedPast ? 'shows a completed scan-out and a passed ship date. The Warehouse order still needs the Shipped status.' : null,
      [shippedFix ? 'Press “Fix in Nextrade → Shipped ↗”. The order opens in Nextrade at that section; check the shipment there.' : 'Open the Order report and verify the shipment in Warehouse.',
        'Enter the shipped date, tick “I confirm the date is correct” and press Submit (or have the Warehouse team do it).'],
      rank >= shippedRank && scannedPast, true, false, shippedFix);
  }

  tasks.sort((first, second) => Number(second.paperworkReady) - Number(first.paperworkReady));
  return { tasks, resolved };
}
