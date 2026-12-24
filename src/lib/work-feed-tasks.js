// v55.83-AAH — Work assignments (Max, 27 Nov: "a dashboard where the admin or the super admin can select specific people, users for each
// task"). The list of feed task types, who may see each one today (the switches), and the stored assignment shape.
// An assignment NEVER grants anything: it only says whose job a task is. The feed still shows a task only to people whose switches
// already let them see it. Server-safe (no imports), SWC-safe (var + concatenation).
export var ASSIGNMENTS_KEY = 'work_feed_assignments';
export const COST_ENTRY_PERMISSION = 'accounting.cost_entry';
export const SHIPPING_QUOTE_TASK = 'shipping_quotes_missing';
export const SHIPPING_QUOTE_READ_PERMISSIONS = [
  ['accounting.view', 'accounting.clickbooks.access', 'accounting.wavehub.access'],
  ['orders.monitor'],
];
export const SHIPPING_QUOTE_PERMISSIONS = [...SHIPPING_QUOTE_READ_PERMISSIONS, ['orders.manage']];
// v55.83-AHT (Max 14 Dec) — KTC invoices from 16 Nov on that do not say who pays the trucking and the shipping (src/lib/invoice-who-pays.js)
export const INVOICE_WHO_PAYS_TASK = 'invoice_who_pays';
export const INVOICE_WHO_PAYS_PERMISSIONS = [['accounting.clickbooks.access', 'accounting.view'], ['invoices.create', 'invoices.edit']];
const ORDER_READ = [['accounting.view', 'accounting.clickbooks.access', 'accounting.wavehub.access'], ['orders.monitor']];
const ORDER_INVOICE = [...ORDER_READ, ['invoices.create', 'invoices.edit']];
const ORDER_MANAGE = [...ORDER_READ, ['orders.manage']];
const ORDER_INVOICE_WORDS = 'Accounting Access + Orders: Monitor + Invoices: Create or Edit';
const ORDER_MANAGE_WORDS = 'Accounting Access + Orders: Monitor + Orders: Manage';
export const ORDER_FEED_KEYS = ['order_no_invoice', 'order_paperwork', 'order_preload', 'order_load_stage', 'order_scan_stage'];

export function orderFeedKeys(has) {
  if (!has('accounting.view') || !has('orders.monitor')) return [];
  return ORDER_FEED_KEYS.filter(key => key === 'order_no_invoice'
    ? has('invoices.create') || has('invoices.edit')
    : has('orders.manage'));
}

// Admin/Manager is stored as "admin" in Settings. Staff who manage orders
// can still work on those orders without receiving management warnings.
export function reviewsVendorPayments(role, canManageOrders) {
  return role === 'super_admin' || (canManageOrders && ['admin', 'manager', 'accounting_manager'].includes(role));
}

export function orderFeedKey(taskId) {
  const key = String(taskId || '').split(':', 1)[0];
  return ORDER_FEED_KEYS.includes(key) ? key : null;
}
export const INBOUND_FEED_PERMISSIONS = ['pnl.view', 'pnl.view_margin', 'pnl.view_revenue', 'accounting.view_totals',
  'bills.weight_check.view', 'pnl.edit_costs', 'bills.manage', 'bills.weight_check.validate'];
// Seeing the load that needs a trucking bill (no dollars) needs only these two with KTC access; the eight above add the
// estimate and the cost mapping editor. The server decides the tier again on every read.
export const INBOUND_INTAKE_FEED_PERMISSIONS = ['bills.manage', 'bills.weight_check.view'];

// live: the feed shows these today. Later ones can be assigned now; their feed items come in later builds.
// needs: every group must be met; a group is met when ANY switch in it is on.
var KTC = ['accounting.clickbooks.access', 'accounting.view'];
var COSTS = [[COST_ENTRY_PERMISSION]];
export var FEED_TASKS = [
  { key: 'inbound_bill_missing', label: 'Warehouse loads with no trucking bill linked', job: 'Inbound trucking bills', live: true,
    needs: [KTC, ...INBOUND_INTAKE_FEED_PERMISSIONS.map(key => [key])], needsWords: 'Bills: Manage + Warehouse check: View (mapping the cost also needs the Profitability and cost switches)' },
  { key: 'inbound_bill_backfill', label: 'Older loads in shipped orders with no trucking bill linked', job: 'Inbound trucking bills', live: true,
    needs: [KTC, ...INBOUND_INTAKE_FEED_PERMISSIONS.map(key => [key])], needsWords: 'Bills: Manage + Warehouse check: View (mapping the cost also needs the Profitability and cost switches)' },
  { key: 'bill_flags', label: 'Price and shipping flags on bills', job: 'Bills', live: true, needs: [KTC, ['bills.manage']], needsWords: 'Bills: Manage' },
  { key: 'bill_validate', label: 'Bills to validate', job: 'Bills', live: true, needs: [KTC, ['bills.manage']], needsWords: 'Bills: Manage' },
  { key: 'bill_file_missing', label: 'Trucking and shipping bills with no file', job: 'Bills', live: true, needs: [KTC, ['bills.manage']], needsWords: 'Bills: Manage' },
  { key: 'bill_ready', label: 'Bills not paid (validated, not on a wire)', job: 'Wires — prepare', live: true, needs: [KTC, ['wires.prepare']], needsWords: 'Wires: Prepare' },
  { key: 'wire_fix', label: 'Pre-wires to finish', job: 'Wires — prepare', live: true, needs: [KTC, ['wires.prepare']], needsWords: 'Wires: Prepare' },
  { key: 'transfer_unused', label: 'Transfer money not used yet', job: 'Wires — prepare', live: true, needs: [KTC, ['wires.prepare']], needsWords: 'Wires: Prepare' },
  { key: 'wire_sign', label: 'Wires to sign', job: 'Wires — sign', live: true, needs: [KTC, ['wires.signoff']], needsWords: 'Wires: Sign Off' },
  { key: 'wire_send', label: 'Wires to send', job: 'Wires — send', live: true, needs: [KTC, ['wires.send']], needsWords: 'Wires: Send' },
  { key: 'wire_bank', label: 'Sent wires with no bank line', job: 'Wires — send', live: true, needs: [KTC, ['wires.send']], needsWords: 'Wires: Send' },
  { key: 'wire_proof', label: 'Paid wires waiting for proof', job: 'Wires — send', live: true, needs: [KTC, ['wires.send']], needsWords: 'Wires: Send' },
  { key: 'invoice_bank', label: 'Egypt invoices awaiting bank confirmation', job: 'Egypt bank confirmations', live: true, needs: [['Treasury']], needsWords: 'Treasury' }, // Max 9 Dec: Egyptian items only with the Egyptian Treasury switch
  { key: 'supplier_costs_missing', label: 'Missing supplier costs', job: 'Cost entry', live: true, needs: COSTS, needsWords: 'Cost Entry' },
  { key: 'shipment_costs_missing', label: 'Missing shipment costs and units', job: 'Cost entry', live: true, needs: COSTS, needsWords: 'Cost Entry' },
  { key: SHIPPING_QUOTE_TASK, label: 'Missing shipping rates or quotes', job: 'Warehouse shipping', live: true, needs: SHIPPING_QUOTE_PERMISSIONS, needsWords: 'Accounting Access + Orders: See orders and Work orders' },
  { key: 'order_no_invoice', label: 'Shipped orders awaiting an issued KTC invoice', job: 'Invoices', live: true, needs: ORDER_INVOICE, needsWords: ORDER_INVOICE_WORDS },
  { key: INVOICE_WHO_PAYS_TASK, label: 'Invoices that don\'t say who pays shipping and trucking', job: 'Invoices', live: true, needs: INVOICE_WHO_PAYS_PERMISSIONS, needsWords: 'Accounting Access + Invoices: Create or Edit' },
  { key: 'order_paperwork', label: 'Shipped orders with items still open', job: 'Order management', live: true, needs: ORDER_MANAGE, needsWords: ORDER_MANAGE_WORDS },
  { key: 'order_preload', label: 'Pre-load orders missing requirements', job: 'Order management', live: true, needs: ORDER_MANAGE, needsWords: ORDER_MANAGE_WORDS },
  { key: 'order_load_stage', label: 'Urgent: load date set, order status not up to date', job: 'Order management', live: true, needs: ORDER_MANAGE, needsWords: ORDER_MANAGE_WORDS },
  { key: 'order_scan_stage', label: 'Scanned-out orders awaiting Shipped status', job: 'Order management', live: true, needs: ORDER_MANAGE, needsWords: ORDER_MANAGE_WORDS },
  { key: 'collections', label: 'Customers overdue / arrival and final-payment reminders', job: 'Collections', live: false, needs: [], needsWords: '' },
  { key: 'bank_lines', label: 'Bank deposits to match / expenses to categorize', job: 'Bank', live: false, needs: [], needsWords: '' },
  { key: 'warehouse_check', label: 'Warehouse check FAIL / REVIEW to decide', job: 'Warehouse check', live: false, needs: [], needsWords: '' }
];
// v55.83-AJH — trucking and shipping bills with no file. With no main person or backup picked, each person is asked only for the bills they
// entered themselves (needs Bills: Manage, the switch that attaches a file).
export const BILL_FILE_TASK = 'bill_file_missing';
export function asksWhoEntered(assignments, canManageBills) {
  var a = assignments && assignments.tasks ? assignments.tasks[BILL_FILE_TASK] : null;
  return !!(assignments && assignments.tasks && canManageBills && !(a && (a.primary || a.backup)));
}
export function taskOf(key) { var hit = null; FEED_TASKS.forEach(function (t) { if (t.key === key) { hit = t; } }); return hit; }

// who may assign: the super admin and admins (Max: "the admin or the super admin")
export function canAssign(role) { return role === 'super_admin' || role === 'admin'; }

// the stored value → a clean map { taskKey: { primary, backup } } (unknown tasks and bad ids dropped)
export function cleanAssignments(v) {
  var out = {}; var t = (v && typeof v === 'object' && v.tasks && typeof v.tasks === 'object') ? v.tasks : {};
  FEED_TASKS.forEach(function (task) {
    var a = t[task.key]; if (!a || typeof a !== 'object') { return; }
    var p = typeof a.primary === 'string' && a.primary ? a.primary : null; var b = typeof a.backup === 'string' && a.backup ? a.backup : null;
    if (b && b === p) { b = null; }
    if (p || b) { out[task.key] = { primary: p, backup: b }; }
  });
  return out;
}

// does a person's permission check (has(perm) → bool) meet a task's switches? A later task with no switch list yet → null (not known)
export function meetsTask(task, has) {
  if (!task || !task.needs || !task.needs.length) { return null; }
  return task.needs.every(function (group) { return group.some(function (perm) { return has(perm) === true; }); });
}

// what the save changed, for the audit row
export function assignmentDiff(before, after) {
  var ch = [];
  FEED_TASKS.forEach(function (t) {
    var a = before[t.key] || {}; var b = after[t.key] || {};
    if ((a.primary || null) !== (b.primary || null) || (a.backup || null) !== (b.backup || null)) { ch.push({ task: t.key, from: { primary: a.primary || null, backup: a.backup || null }, to: { primary: b.primary || null, backup: b.backup || null } }); }
  });
  return ch;
}
