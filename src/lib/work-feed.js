// v55.83-AAA — 📋 My work feed, build 1 (Max, 27 Nov: "feeds everyone gets depending on roles so they know items that need to be updated
// or corrected with a button that takes you to the exact place that needs to be reviewed and updated and then a back button to take you
// back to your feed" … "professional work feed - sharp and clear and user friendly with EXACT issues. How to resolve section and button
// that takes you there to resolve and then when resolved it goes to resolved grouping"). PURE: it only re-shapes what the Hub ALREADY
// decides needs fixing — the 🔔 Waiting for me sections (waitingFor in waiting-list.js, built from the Bills and Wires lists the server
// already filtered for this person) and the invoices awaiting bank confirmation (same filter + gate as the home screen's existing card).
// No new business rule, nothing written.

import { COST_FEED_KEYS } from './profitability-work-feed';
import { SHIPPING_QUOTE_TASK, taskOf } from './work-feed-tasks';
import { INBOUND_BILL_TASK, INBOUND_BILL_BACKFILL, cannotAssessWords } from './inbound-bill-work-feed';

export const INBOUND_FEED_KEYS = [INBOUND_BILL_TASK, INBOUND_BILL_BACKFILL];
const array = value => Array.isArray(value) ? value : [];
const receiptKey = target => target?.source && target?.receipt_id ? target.source + '|' + target.receipt_id : null;
export function isInboundItem(item) { return item?.target?.kind === 'inbound_cost_mapping' || INBOUND_FEED_KEYS.some(key => item?.key?.startsWith(key + ':')); }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function storedWhen(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(time)) return '';
  const d = new Date(time), two = n => String(n).padStart(2, '0');
  return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ', ' + two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()) + ' UTC';
}
// What the inbound list covers, in plain words. It is the Hub's stored copy of the
// warehouse, never "the warehouse up to a date".
export function inboundCoverageLine(coverage) {
  const c = coverage || {}, how = ' To fetch loads: Accounting, Bills, Warehouse check (needs Warehouse check: Validate).';
  if (c.population !== 'stored_receipts_only' || !Number.isSafeInteger(c.count) || c.count < 0) return 'Which warehouse loads were checked could not be confirmed.';
  if (!c.count) return 'No warehouse loads are stored in the Hub for the dates you may see, so none were checked.' + how;
  const when = storedWhen(c.newest_stored_at);
  return 'Checked the ' + c.count + ' warehouse load' + (c.count === 1 ? '' : 's') + ' stored in the Hub' + (when ? '; the newest stored copy is from ' + when : '')
    + '. A load that was never fetched, or that changed at the warehouse since its copy was stored, is not checked here.' + how;
}
function cannotAssessNotice(skipped) {
  const rows = skipped.filter(item => item && item.receipt_id);
  if (!rows.length) return '';
  const names = rows.slice(0, 8).map(item => 'load ' + item.receipt_id + ' (' + cannotAssessWords(item.reason) + ')');
  return rows.length + ' stored load' + (rows.length === 1 ? '' : 's') + ' could not be checked and ' + (rows.length === 1 ? 'is' : 'are') + ' not in this list: '
    + names.join('; ') + (rows.length > 8 ? '; and ' + (rows.length - 8) + ' more' : '') + '. This does not say whether a bill is linked.';
}

// Missing from a response never means completed. Only explicit same-scope receipt
// coverage can resolve this queue; old evidence is retained as unverified.
// subjectId set = a manager's read-only look at that person's feed: nothing is kept
// from an earlier answer and nothing can resolve.
export function inboundFeedState(response, previous, userId, subjectId) {
  const r = response || {}, scope = r.scope, team = !!subjectId;
  if (team) previous = null;
  const valid = r.ok === true && r.installed === true && r.read_complete === true && r.scope_invalidated !== true
    && !(r.status >= 400) && r.stale !== true && r.unavailable !== true
    && ['nextrade-live', 'nextrade-staging'].includes(r.source) && scope?.user_id === userId && typeof scope.key === 'string' && !!scope.key
    && ['mapping', 'intake'].includes(r.tier) && scope.tier === r.tier
    && (team ? r.read_only === true && scope.subject_id === subjectId : r.read_only !== true && !scope.subject_id)
    && ['tasks', 'backfill', 'skipped', 'coverage', 'verified_receipt_keys', 'resolvable_receipt_keys'].every(key => Array.isArray(r[key]));
  const scopeKey = valid ? r.source + '|' + scope.key : null;
  // An earlier list is kept only under the scope it was read with. A server answer
  // that failed must name the caller's verified scope (same key = same switches,
  // history and payroll scope); one that names none keeps nothing. Only a request
  // that never reached the route (no answer from it at all) keeps the list as unverified.
  const canKeep = r.scope_invalidated !== true && previous?.scope?.user_id === userId && ![401, 403].includes(r.status)
    && (scope ? scope.user_id === userId && typeof scope.key === 'string' && scope.key === previous.scope.key : r.unavailable !== true)
    && (!r.source || r.source === previous.source);
  // kept false = no earlier list is held any more, so an editor opened from it must close too.
  if (!valid) return { ...(canKeep ? previous : {}), ok: false, stale: true, kept: !!canKeep, scopeInvalidated: r.scope_invalidated === true, resolvable: [],
    tasks: (canKeep ? array(previous.tasks) : []).map(item => ({ ...item, stale: true })),
    backfill: (canKeep ? array(previous.backfill) : []).map(item => ({ ...item, stale: true })),
    notice: r.error || 'Inbound bill coverage could not be verified. No items were marked resolved.' };
  const skipped = new Set(r.skipped.filter(Boolean).map(item => item.source + '|' + item.receipt_id));
  // Where an item may send the person. A candidate bill opens the cost mapping editor
  // (mapping tier) or that bill in Bills (intake tier); a load with no candidate opens Bills.
  // An intake answer carrying money or an editor target is refused, not trimmed.
  function destination(item) {
    const target = item.target, ids = target.candidate_bill_ids;
    if (r.tier === 'intake' && (item.amount || Object.keys(item).some(key => /cents|releases/.test(key)) || target.kind === 'inbound_cost_mapping')) return false;
    if (item.state === 'bill_not_linked') {
      if (target.kind === 'inbound_cost_mapping') return r.tier === 'mapping' && Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === 'string' && id.length > 0);
      return target.kind === 'bill' && r.tier === 'intake' && typeof target.id === 'string' && target.id.length > 0;
    }
    return item.state === 'bill_review' && target.kind === 'acct' && target.sub === 'bills';
  }
  function tasks(items, group) {
    const seen = new Set();
    return items.filter(item => item && item.group === group && item.tier === r.tier
      && item.target && item.target.source === r.source && item.target.receipt_id
      && item.key === group + ':' + r.source + ':' + item.target.receipt_id
      && (team ? item.read_only === true : item.read_only !== true)
      && destination(item) && !skipped.has(receiptKey(item.target)))
      .filter(item => { if (seen.has(item.key)) return false; seen.add(item.key); return true; })
      .map(item => ({ ...item, stale: false }));
  }
  const daily = tasks(r.tasks, INBOUND_BILL_TASK), backfill = tasks(r.backfill, INBOUND_BILL_BACKFILL);
  const open = new Set([...daily, ...backfill].map(item => receiptKey(item.target)));
  const verified = new Set(r.verified_receipt_keys), covered = new Set(r.coverage
    .filter(item => item?.can_resolve === true && ['covered', 'needs_review'].includes(item.state)).map(item => item.key));
  const resolvable = team ? [] : r.resolvable_receipt_keys.filter(key => typeof key === 'string' && key.startsWith(r.source + '|')
    && verified.has(key) && covered.has(key) && !skipped.has(key) && !open.has(key));
  if (previous?.scopeKey === scopeKey) {
    for (const item of [...array(previous.tasks), ...array(previous.backfill)]) {
      const key = receiptKey(item.target);
      if (!open.has(key) && !resolvable.includes(key)) {
        (item.group === INBOUND_BILL_BACKFILL ? backfill : daily).push({ ...item, stale: true }); open.add(key);
      }
    }
  }
  daily.sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high'));
  return { ok: true, stale: false, source: r.source, scope, scopeKey, snapshot: r.snapshot, tier: r.tier, readOnly: team, tasks: daily, backfill,
    skipped: r.skipped, resolvable, notice: cannotAssessNotice(r.skipped), coverageLine: inboundCoverageLine(r.receipt_coverage),
    changedScope: !!previous?.scopeKey && previous.scopeKey !== scopeKey };
}

// The short line shown next to the Back button on the screen the button opens (the ZN "What to do here" line)
var TODO = {
  bill_flags: 'Look at the flagged price or amount on this bill and say what is right.',
  bill_validate: 'Finish this bill’s validation checks, then press “✓ Mark validated”.',
  bill_ready: 'This bill is validated and due soon — put it on a wire.',
  wire_fix: 'Fix what the wire check says, then press “🤖 Check again”.',
  wire_sign: 'Open each bill on this wire, check it, then sign.',
  wire_send: 'Send this wire at the bank, then press “📤 Mark as sent” with the confirmation.',
  wire_wait_bank: 'Send this wire at the bank. Nothing to enter — the Hub marks it sent and paid when the bank shows it.', // v55.83-ABK
  wire_bank: 'Check the sent date, or pick the bank line for this wire by hand.',
  wire_proof: 'Attach the payer’s proof of payment and tick the bills it covers.',
  transfer_unused: 'Build a request from this money, or book the rest as their service fee.',
  invoice_bank: 'Match the bank payment on this invoice to the bank statement.'
};
export function todoFor(sectionKey) { return TODO[sectionKey] || 'Review this and correct what is wrong.'; }

// HOW TO RESOLVE — the steps, in order, as they are on the screen the button opens
var STEPS = {
  bill_flags: ['Press Go resolve — Bills opens on this bill with its checks open.', 'Compare the flagged price or amount with the vendor’s invoice.', 'Say what is right (accept the price, or correct the bill). The flag clears.'],
  bill_validate: ['Press Go resolve — Bills opens on this bill with its validation checks open.', 'Pick the bill type and inbound / outbound, and tick each of the 3 checks you actually did.', 'Press “✓ Mark validated”. The bill can now go on a wire.'],
  bill_ready: ['Press Go resolve — Bills opens on this bill.', 'Go to Wires and build a wire (or add it to an open one) that pays this bill.', 'Once it is on a wire it leaves this list.'],
  wire_fix: ['Press Go resolve — Wires opens on this wire.', 'Read what the check found and correct it (bills, amounts or payee).', 'Press “🤖 Check again”. When it passes it goes to signing.'],
  wire_sign: ['Press Go resolve — Wires opens on this wire.', 'Open each bill on it and check it against the paperwork.', 'Sign. A second, different person signs after you.'],
  wire_send: ['Press Go resolve — Wires opens on this wire.', 'Send the wire at the bank.', 'Press “📤 Mark as sent” and attach the bank confirmation.'],
  wire_wait_bank: ['Send the wire to the vendor at the bank, for the exact amount.', 'Do nothing in the Hub: on the next bank sync it finds the money going out to that vendor, marks the wire sent and the bills paid.', 'Not closed after a week? Press Go resolve — Wires opens on this wire: press “🔗 This is it” on the right bank line, or “✍ Enter the proof by hand”.'],
  wire_bank: ['Press Go resolve — Wires opens on this wire.', 'Check that the sent date is right (correct it if not).', 'If the bank line is there under another date or text, pick it by hand.'],
  wire_proof: ['Press Go resolve — Wires opens on this wire.', 'Attach the payer’s proof that it paid the vendors.', 'Tick the bills that proof covers. When every bill has proof the wire is done.'],
  transfer_unused: ['Press Go resolve — Wires opens.', 'Build a request that uses this transfer’s money for validated bills,', 'or book the rest as the company’s service fee.'],
  invoice_bank: ['Press Go resolve — the invoice opens.', 'Find the payment in the bank statement.', 'Confirm the payment against that bank line. The invoice leaves this list.']
};
export function stepsFor(sectionKey) { return STEPS[sectionKey] || ['Press Go resolve and correct what is wrong.']; }

// THE ISSUE — one exact sentence naming the bill / wire / invoice and what is wrong with it
function issueFor(key, x) {
  var t = x.title || ''; var d = x.detail || '';
  if (key === 'bill_flags') { return t + ': ' + (x.shipping?.length ? x.shipping.join(' ') : 'the price check flagged a price or amount that does not match the rules.'); }
  if (key === 'bill_validate') { return t + ': not validated yet' + (/\bstarted\b/.test(d) ? ' (validation was started but not finished)' : '') + ' — it cannot be paid until it is.'; }
  if (key === 'bill_ready') { return t + ': validated but on no wire, and ' + (x.chip ? x.chip.replace(/^late · /, 'late by ') : 'due soon') + '.'; }
  if (key === 'wire_fix') { return t + ': ' + (/problem/.test(d) ? 'the wire check found a problem.' : 'not checked yet.'); }
  if (key === 'wire_sign') { return t + ': waiting for your signature' + (/one signature in/.test(d) ? ' (one signature is already in).' : '.'); }
  if (key === 'wire_wait_bank') { return t + ': both signatures are in — waiting for the bank to show the money going out.'; }
  if (key === 'wire_send') { return t + ': both signatures are in, but it is not sent yet.'; }
  if (key === 'wire_bank') { return t + ': marked sent, but no bank line found after 7 days.'; }
  if (key === 'wire_proof') { return t + ': paid, but proof of payment to the vendors is missing (' + d.replace(/^.*?(\d+ bill\(s\) without proof).*$/, '$1') + ').'; }
  if (key === 'transfer_unused') { return t + ': ' + (x.amount || 'money') + ' of it is not used by any bill or fee yet.'; }
  return t + (d ? ': ' + d : '');
}

// Where the button goes. kind 'bill' = Accounting → Bills opened ON that bill; 'wire' = Accounting → Wires opened ON that wire;
// 'acct' = an Accounting screen; 'invoice' = Sales → that invoice.
function targetFor(section, item) {
  if (item.kind === 'bill') { return { kind: 'bill', id: item.id, bill_number: item.bill_number || '', title: item.title, section: section.key }; }
  if (section.key === 'transfer_unused') { return { kind: 'acct', sub: 'wires', id: item.id }; }
  if (section.go === 'wires') { return { kind: 'wire', id: item.id }; }
  return { kind: 'acct', sub: section.go || 'waiting' };
}

// input: { waiting: waitingFor(...) result | null, invoices: [...] | null (only passed when the person may see them) }
// → { groups: [{ key, lane ('main' | 'pay'), area, title, hint, items: [{ key, title, issue, steps, detail, amount, chip, stuck, todo, target }] }], total, stuck }
export function buildFeed(input) {
  var i = input || {}; var groups = [];
  if (i.inbound) {
    [[INBOUND_BILL_TASK, 'main', i.inbound.tasks], [INBOUND_BILL_BACKFILL, 'backfill', i.inbound.backfill]].forEach(([key, lane, items]) => {
      if (items?.length) groups.push({ key, lane, priority: key === INBOUND_BILL_TASK ? 'high' : 'normal', area: 'Inbound trucking',
        title: taskOf(key).label, items, stale: i.inbound.stale, resolution: 'explicit_receipt' });
    });
  }
  ((i.waiting && i.waiting.sections) || []).forEach(function (s) {
    var items = (s.items || []).map(function (x) {
      var wk = s.key === 'wire_send' && /waiting for the bank/.test(String(x.detail || '')) ? 'wire_wait_bank' : s.key; // v55.83-ABK — a vendor wire needs no confirmation: its own words
      const steps = x.shipping?.length ? ['Open bill validation and check the matched Warehouse order.', 'Compare the invoice and any added charge to the estimate. Correct a wrong order or duplicate before validating.', 'Record the outcome in the validation notes.'] : stepsFor(wk);
      return { key: s.key + ':' + x.id, title: x.title, issue: issueFor(wk, x), steps, detail: x.detail, amount: x.amount, age: x.age, chip: x.chip || null, stuck: !!x.stuck, todo: todoFor(wk), target: targetFor(s, x) };
    });
    // Max 27 Nov: "the bills no paid should be in it's own group away for the main feed but can be selected" — validated bills waiting to be
    // put on a wire (paid) go to their own lane, 💸 Bills not paid, chosen with its own count; they are not in the main To do.
    if (items.length) { groups.push({ key: s.key, lane: s.key === 'bill_ready' ? 'pay' : 'main', area: 'USA Accounting', title: s.key === 'bill_ready' ? 'Bills not paid — validated, not on a wire yet' : s.title, hint: s.hint, items: items }); }
  });
  if (i.invoices) {
    var inv = (i.invoices || []).filter(function (v) { return v && v.id && Number(v.total_pending_bank || 0) > 0; })
      .sort(function (a, b) { return Number(b.total_pending_bank || 0) - Number(a.total_pending_bank || 0); });
    if (inv.length) {
      groups.push({ key: 'invoice_bank', lane: 'main', area: 'Egypt Finance', title: 'Invoices awaiting bank confirmation', hint: 'A payment was recorded as a bank payment but is not matched to the bank statement yet.',
        items: inv.map(function (v) {
          var t = 'Invoice ' + (v.order_number || '—') + ' · ' + (v.customer_name || v.customer_name_en || '—');
          return { key: 'invoice_bank:' + v.id, title: t, issue: t + ': ' + fmtNum(v.total_pending_bank) + ' EGP is recorded as a bank payment but not matched to the bank statement.', steps: stepsFor('invoice_bank'),
            detail: (v.invoice_date ? 'dated ' + String(v.invoice_date).substring(0, 10) : ''), amount: fmtNum(v.total_pending_bank) + ' EGP',
            age: null, chip: null, stuck: false, todo: todoFor('invoice_bank'), target: { kind: 'invoice', id: v.id } };
        }) });
    }
  }
  COST_FEED_KEYS.forEach(function (key) {
    var items = (i.costTasks || []).filter(function (task) { return task.group === key; });
    if (items.length) { groups.push({ key: key, lane: 'main', area: 'USA Accounting', title: taskOf(key).label, items: items }); }
  });
  if (i.shippingTasks?.length) {
    groups.push({ key: SHIPPING_QUOTE_TASK, lane: 'main', area: 'Warehouse', title: taskOf(SHIPPING_QUOTE_TASK).label, items: i.shippingTasks, stale: !!i.shippingStale });
  }
  return tally(groups, i.inbound);
}

// counts per lane: total / stuck = the main feed only; payTotal / payStuck = 💸 Bills not paid
// v55.83-AFI — Max 9 Dec 2026: "In the work feed, I should only see the stuff that's associated to me that I've become either a backup
// or I'm the main person ... Otherwise, I shouldn't see everybody's work feed. I only see my stuff." A feed keeps ONLY the task groups
// this person is the owner (primary) or the backup of in ⚙ Work assignments — the super admin included. Work that nobody owns is in no
// one's feed; it is returned as `unowned` so the person who sets owners is told (nothing silently lost). Pure.
//   asg = { tasks: { key: { primary, backup } } } | null (not read) → nothing is shown (never everybody's work).
export function mineOnly(feed, asg, personId) {
  if (!feed) { return { feed: feed, unowned: [] }; }
  var tasks = (asg && asg.tasks) || null;
  var unowned = [];
  var keep = (feed.groups || []).filter(function (g) {
    var a = tasks ? tasks[g.key] : null;
    if (tasks && (!a || (!a.primary && !a.backup)) && g.items && g.items.length) { unowned.push({ key: g.key, title: g.title || g.key, n: g.items.length }); }
    return !!(a && personId && (a.primary === personId || a.backup === personId));
  });
  return { feed: tally(keep, feed.inbound), unowned: unowned };
}
export function tally(groups, inbound) {
  var t = { groups: groups || [], total: 0, stuck: 0, payTotal: 0, payStuck: 0, backfillTotal: 0 };
  if (inbound) t.inbound = inbound;
  t.groups.forEach(function (g) { var pay = g.lane === 'pay'; g.items.forEach(function (x) { if (g.lane === 'backfill') { t.backfillTotal++; } else if (pay) { t.payTotal++; if (x.stuck) { t.payStuck++; } } else { t.total++; if (x.stuck) { t.stuck++; } } }); });
  return t;
}
function fmtNum(n) { return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

// What changed between two loads of the feed. An item that is no longer in the fresh feed = resolved; the item the person opened
// and that is still there = Still open. before / after: buildFeed results. Returns { fixed: [{ group, groupTitle, area, item }], openedKey, openedStillOpen }
export function compareFeed(before, after, openedKey) {
  var now = {};
  ((after && after.groups) || []).forEach(function (g) { g.items.forEach(function (x) { now[x.key] = true; }); });
  var fixed = [];
  ((before && before.groups) || []).forEach(function (g) {
    g.items.forEach(function (x) {
      if (isInboundItem(x) && !(before.inbound?.scopeKey && before.inbound.scopeKey === after?.inbound?.scopeKey
        && after.inbound.ok && after.inbound.resolvable.includes(receiptKey(x.target)))) return;
      if (!now[x.key]) { fixed.push({ group: g.key, groupTitle: g.title, area: g.area || '', item: x }); }
    });
  });
  return { fixed: fixed, openedKey: openedKey || null, openedStillOpen: !!(openedKey && now[openedKey]) };
}

// The RESOLVED group: what left the feed while this page was open, newest first, each once. If an item comes BACK into the feed
// (someone reopened it), it leaves Resolved again. at = time label. Kept only in the open page — nothing is stored.
export function addResolved(resolved, fixed, after, at) {
  var now = {};
  ((after && after.groups) || []).forEach(function (g) { g.items.forEach(function (x) { now[x.key] = true; }); });
  var seen = {}; var out = [];
  (fixed || []).forEach(function (f) {
    if (isInboundItem(f?.item) && !(after?.inbound?.ok && after.inbound.resolvable.includes(receiptKey(f.item.target)))) return;
    if (f && f.item && !seen[f.item.key] && !now[f.item.key]) { seen[f.item.key] = 1; out.push({ key: f.item.key, title: f.item.title, issue: f.item.issue || '', group: f.group || '', groupTitle: f.groupTitle, area: f.area || '', at: at || '',
    ...(isInboundItem(f.item) ? { inbound_scope: after?.inbound?.scopeKey, receipt_key: receiptKey(f.item.target) } : {}) }); } });
  (resolved || []).forEach(function (r) {
    if (r?.inbound_scope && (!after?.inbound?.ok || r.inbound_scope !== after.inbound.scopeKey || !after.inbound.resolvable.includes(r.receipt_key))) return;
    if (r && !seen[r.key] && !now[r.key]) { seen[r.key] = 1; out.push(r); }
  });
  return out.slice(0, 50);
}
