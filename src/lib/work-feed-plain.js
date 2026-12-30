// Work feed tidy-up (Max, 5 Dec: "This whole part is so confusing ... I want the drill downs as drill downs ... Consolidate all of my
// work feed under the top headings with a drill down button ... I need more clarification on what this is. Clear it up.").
// WORDING AND DISPLAY ONLY. Every group starts as one closed heading with one plain sentence; the long explanation and the steps sit
// behind "How to fix". Nothing here decides which tasks exist, any amount, any permission or what counts as resolved.
// Pure (no imports), so the tests can read it directly.

// One plain sentence per group: what it is and why it matters. Under 25 words, no jargon.
export const GROUP_PLAIN = {
  inbound_bill_missing: 'Truck deliveries to the warehouse with no trucking bill tied to them yet. Until one is, profit uses an estimate (2¢ per lb).',
  inbound_bill_backfill: 'Older truck deliveries (before 1 June 2026) whose goods already shipped but still have no trucking bill tied. Kept apart from daily work.',
  bill_flags: 'Bills where the price or shipping charge does not match what was expected. Check them against the vendor’s invoice before they can be validated.',
  bill_validate: 'Vendor bills nobody has checked yet. A bill cannot be paid until someone confirms its type and ticks the three checks.',
  bill_file_missing: 'Trucking and shipping bills typed in without the vendor’s paper. Without it nobody can check the amount later.',
  bill_ready: 'Checked bills due within 7 days or already late that are not on any wire yet. Put them on a wire to pay them.',
  wire_fix: 'Payment wires being prepared that failed the Hub’s automatic check or were not checked yet. Fix what it says so they can be signed.',
  wire_sign: 'Wires waiting for your signature. Every wire needs two different people to sign before money can be sent.',
  wire_send: 'Wires with both signatures that still have to be sent at the bank. The money has not left yet.',
  wire_bank: 'Wires marked as sent, but the money going out has not shown up in the bank after 7 days.',
  wire_proof: 'Paid wires still missing the payer’s proof that the money reached each vendor. The wire is not finished until every bill has proof.',
  transfer_unused: 'Money sent to the company that pays our vendors, not yet used on any bill. Use it, or book it as their fee.',
  invoice_bank: 'Egypt invoices where a customer payment was recorded as a bank payment but not yet matched to a line on the bank statement.',
  supplier_costs_missing: 'Invoice lines with no supplier cost entered, so their profit cannot be worked out. Enter what we paid per pound or yard.',
  shipment_costs_missing: 'Releases missing what we paid for trucking or shipping, or invoice lines missing a unit or pounds. Profit is incomplete until entered.',
  shipping_quotes_missing: 'Releases in the Warehouse app with no shipping rate or quote entered. Enter it there so the shipping cost is known.',
  invoice_who_pays: 'KTC invoices from 16 Nov on that do not say who pays the trucking and the shipping, or the price KTC pays.',
  order_no_invoice: 'Shipped orders whose KTC invoice is missing, still a draft, awaiting approval or needs checking. The customer may not be billed yet.',
  order_paperwork: 'Shipped orders with items still open in Nextrade. Each row names the shipped date and every open item, stage by stage.',
  order_preload: 'Orders still in Pre-load that are missing items needed before they can move to Shipping In Process.',
  order_load_stage: 'Orders with a load date while Pre-load or Shipping In Process is still open, or not Shipped after it. Urgent once the date comes.',
  order_scan_stage: 'Orders scanned out of the warehouse with a passed ship date, but still not marked Shipped in the Warehouse app.',
  collections: 'Customers who are overdue, plus arrival and final-payment reminders. Not in the feed yet; coming in a later build.',
  bank_lines: 'Bank deposits to match to invoices and expenses to sort into categories. Not in the feed yet; coming in a later build.',
  warehouse_check: 'Warehouse checks that came back FAIL or REVIEW and need a decision. Not in the feed yet; coming in a later build.'
};
export function groupPlain(key) { return GROUP_PLAIN[key] || 'Items that need someone to look at them and correct what is wrong.'; }

// Short words under each count at the top.
export const TILE_HINTS = {
  todo: 'Open work for you',
  stuck: 'Late or blocked: do these first',
  pay: 'Checked bills due soon, not on a wire',
  backfill: 'Loads before June with no trucking bill',
  resolved: 'Done while this page is open'
};

// The status block on a closed heading: red when anything in it is stuck, amber when it is waiting (an item waiting a day or more,
// or a list that could not be refreshed), otherwise neutral.
export function groupTone(group) {
  const items = (group && group.items) || [];
  const stuck = items.filter(item => item && item.stuck).length;
  if (stuck) return { tone: 'stuck', label: stuck + ' STUCK' };
  if (group?.stale || items.some(item => item && (item.stale || Number(item.age) > 0))) return { tone: 'waiting', label: 'WAITING' };
  return { tone: 'open', label: 'OPEN' };
}

// The owner words on a heading. ownerLine() (WorkFeed.jsx) gives '' when the assignments could not be read: then nothing is claimed.
export function ownerWords(line) {
  if (!line) return '';
  return line === 'Owner: not assigned' ? 'No owner yet' : line;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortDay(value, thisYear) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return '';
  return Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + (Number(m[1]) === thisYear ? '' : ' ' + m[1]);
}
function firstSentence(text) {
  const at = text.search(/[.!?] (?=[A-Z0-9])/);
  return at > 0 ? text.slice(0, at + 1) : text;
}

// The ONE line an item shows when its group is open. The full explanation (issue) moves behind "How to fix" when this line is shorter.
// Inbound loads: "Load 2067 · received 5 Jun · 36,182 lb" (the estimate stays in the amount column).
export function rowFact(item, now) {
  const x = item || {};
  const issue = String(x.issue || x.title || '');
  if (x.receipt && x.receipt.id) {
    const thisYear = (now instanceof Date ? now : new Date()).getFullYear();
    const parts = ['Load ' + x.receipt.id + (x.receipt.reference ? ' (ref ' + x.receipt.reference + ')' : '')];
    const day = shortDay(x.receipt.date, thisYear);
    parts.push(day ? 'received ' + day : 'receipt date not known');
    if (typeof x.weight_lb === 'number' && isFinite(x.weight_lb)) parts.push(Math.round(x.weight_lb).toLocaleString('en-US') + ' lb');
    const state = x.state === 'bill_not_linked' ? 'a possible bill is entered, not tied yet' : x.state === 'bill_missing' ? 'no bill entered' : x.state === 'bill_review' ? 'no bill found yet' : '';
    if (state) parts.push(state);
    return { text: parts.join(' · '), explanation: issue };
  }
  const short = issue.length > 140 ? firstSentence(issue) : issue;
  return { text: short, explanation: short === issue ? '' : issue };
}

// The steps shown ONCE at the top of an opened group: the steps every item shares, or the plain guide below when items differ.
const GROUP_GUIDE = {
  bill_flags: ['Press Go resolve — Bills opens on this bill with its checks open.', 'Compare the flagged price, amount or added shipping charge with the vendor’s invoice and the Warehouse order.', 'Say what is right (accept it, or correct the bill) and note it in the validation notes. The flag clears.'],
  wire_send: ['Press Go resolve — Wires opens on this wire.', 'Send the wire at the bank.', 'A wire straight to a vendor closes by itself when the bank shows the money going out. Any other wire: press “📤 Mark as sent” with the bank confirmation.'],
  inbound_bill_missing: ['Press the button on the load (Review cost mapping, or Go resolve when you can only see Bills).', 'Find the trucker’s bill for that load. If it is not entered, enter it in Bills with the load’s reference.', 'Tie the bill to the load and check the pounds. When the whole load is covered it leaves this list.'],
  inbound_bill_backfill: ['Press the button on the load (Review cost mapping, or Go resolve when you can only see Bills).', 'Find the trucker’s bill for that load. If it is not entered, enter it in Bills with the load’s reference.', 'Tie the bill to the load and check the pounds. When the whole load is covered it leaves this list.'],
  supplier_costs_missing: ['Press Enter cost on the line.', 'Pick the invoice line and type what we paid the supplier in USD per pound or yard.', 'Save. The lines it covers leave this list.'],
  shipment_costs_missing: ['Press the Enter button on the line (cost, unit or weights).', 'Type what we paid for trucking or shipping (zero if there was no charge), choose the unit, or enter the pounds per release.', 'Save. It leaves this list.'],
  shipping_quotes_missing: ['Press Open release — the release opens in the Warehouse app.', 'Go to Shipping In Process and enter the missing rate or quote.', 'Save the release. It leaves this list after the next Warehouse shipping sync.'],
  // v55.83 (Max 10 Dec) — order items: "Fix in Nextrade → <section> ↗" opens the order's Nextrade edit page at the right section (new tab)
  order_no_invoice: ['Press “Open the invoice →” when the row has it — the draft or the invoice awaiting approval opens in the invoice editor. Otherwise press Go resolve — the Order report opens on that release.', 'Check its linked invoices and any warning about the match.', 'Create, finish or approve the KTC invoice. It leaves this list once a clean invoice is issued.'],
  order_paperwork: ['Press “Fix in Nextrade ↗”. The order opens in Nextrade (new tab) at the earliest section with something open; click its heading to open it.', 'Fill in the items the row names, section by section, and press Submit after each.', 'It leaves this list when nothing is open any more, or the order is set to Canada domestic inland order. “Order report →” shows the Hub’s full list.'],
  order_preload: ['Press “Fix in Nextrade ↗”. The order opens in Nextrade (new tab) at the section the button names; click its heading to open it.', 'Fill in the missing items the row names and press Submit.', 'It leaves this list when the Warehouse shows them done. “Order report →” shows the Hub’s full list.'],
  order_load_stage: ['Press “Fix in Nextrade ↗”. The order opens in Nextrade (new tab) at the earliest section with something open.', 'Fill in the fields the row names and press Submit. If the load already left, mark it Shipped; if it did not, change the load date.', 'It leaves this list when the order is up to date. It also leaves when the order is cancelled or set to Canada domestic inland order.'],
  order_scan_stage: ['Press “Fix in Nextrade → Shipped ↗”. The order opens in Nextrade (new tab) at that section.', 'Check the shipment, enter the shipped date and tick “I confirm the date is correct”.', 'Press Submit (or have the Warehouse team do it). It leaves this list once the order shows Shipped.']
};
function sameSteps(a, b) { return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((step, i) => step === b[i]); }
export function groupSteps(group) {
  const items = (group && group.items) || [];
  const first = items[0] && items[0].steps;
  if (Array.isArray(first) && first.length && items.every(item => sameSteps(item.steps, first))) return { steps: first, shared: true };
  return { steps: GROUP_GUIDE[group?.key] || (Array.isArray(first) && first.length ? first : ['Press the button on the line and correct what is wrong.']), shared: false };
}

// What an item's own "How to fix" holds: the long explanation (when the row shows a shorter line) and its own steps (when they differ
// from the group's). null = nothing beyond the group's How to fix.
export function itemHelp(item, groupHelp) {
  const fact = rowFact(item);
  const steps = Array.isArray(item?.steps) && item.steps.length && !(groupHelp && groupHelp.shared && sameSteps(item.steps, groupHelp.steps)) ? item.steps : [];
  if (!fact.explanation && !steps.length) return null;
  return { explanation: fact.explanation, steps };
}

// Plain title + one sentence for the screens a button opens inside the feed.
export function costEntryIntro(task) {
  const entry = (task && task.entry) || {};
  const title = entry.kind === 'supplier' ? 'Enter the supplier cost' : entry.kind === 'unit' ? 'Choose the unit' : entry.kind === 'release_split' ? 'Enter the pounds on each release'
    : 'Enter the ' + (entry.part === 'freight' ? 'shipping' : 'trucking') + ' cost';
  return { title, text: (task && task.todo ? task.todo + ' ' : '') + 'Type it below and press Save. Nothing changes until you save.' };
}
export function inboundIntro(task) {
  const load = task && task.receipt && task.receipt.id ? 'load ' + task.receipt.id : 'this load';
  return { title: 'Tie a trucking bill to ' + load,
    text: 'Profit uses the 2¢ per lb estimate until the trucker’s real bill is tied to the load. Press Refresh mappings, pick the bill, add '
      + load + ' (marked “Work feed load”), check the pounds and dollars, write a short reason, then press Save allocation.' };
}
export const PALLET_LINKS_INTRO = 'Optional check: which shipped orders used pallets from these loads. Press Load orders, tick up to 5 orders, then Refresh selected to re-check them with the Warehouse.';
export const BACK_TO_FEED = 'Back to my work feed';
