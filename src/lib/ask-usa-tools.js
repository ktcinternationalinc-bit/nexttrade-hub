// Ask the Hub — the read-only look-up tools for the USA side, the NT warehouse and (apart) Egypt (Max 30 Dec 2026: "Why can't they get
// data from the U.S. side or go into the NT warehouse and do investigations like this? ... make sure they have access to it").
// PURE: the list of tools the assistant may call, who may use each one, and how a table of records is kept. The reads themselves are in
// ask-usa-server.js. No tool writes anything; there is no tool that changes a record. SWC-safe: var + string concatenation.
import { userHasPermission } from './server-permissions';

export var USA = 'USA'; export var EGYPT = 'EGYPT';

// ---------- who may use what: the same switches the Hub's own screens ask for ----------
// one = a switch; any = one of these. words = how Settings calls it. Every key also needs `accounting`, the switch that opens the USA
// books at all: some roles have “See invoices” by default, and that alone never opened a USA screen.
var P = {
  accounting: { one: 'accounting.view', words: '“ClickBooks (KTC Hub)” or “Wave Hub”' },
  books: { one: 'accounting.clickbooks.access', words: '“ClickBooks (KTC Hub)”' },
  invoices: { one: 'invoices.view', words: '“See invoices”' },
  balances: { one: 'ar.view_invoice_balances', words: '“AR: View Invoice Balances”' },
  customers: { one: 'customers.view', words: '“See customers”' },
  orders: { one: 'orders.monitor', words: '“See orders”' },
  bills: { any: ['bills.view', 'bills.manage'], words: '“See bills”' },
  wires: { any: ['wires.view', 'wires.prepare'], words: '“See wires”' },
  stock: { any: ['pnl.view', 'bills.weight_check.view'], words: '“Open Profitability” or “Warehouse check: View”' },
  bank: { one: 'bank_transactions.view', words: '“See bank transactions”' },
  bank_amounts: { one: 'bank.see_amounts', words: '“See transaction amounts”' },
  bank_all: { one: 'bank.view_all_accounts', words: '“See every bank account”' },
  totals: { one: 'accounting.view_totals', words: '“Money totals”' },
  insight: { one: 'accounting.managerial_insight', words: '“Managerial accounting insight”' }
};
export function may(ctx, key) {
  var p = P[key]; if (!p || !ctx || (key !== 'accounting' && userHasPermission(ctx, P.accounting.one) !== true)) { return false; }
  return p.one ? userHasPermission(ctx, p.one) === true : p.any.some(function (x) { return userHasPermission(ctx, x) === true; });
}
export function needWords(key) { return P[key] ? P[key].words : ''; }
// which switches this person does not have, in the words of the Settings screen
export function missing(ctx, keys) {
  function own(k) { var p = P[k]; return p.one ? userHasPermission(ctx, p.one) === true : p.any.some(function (x) { return userHasPermission(ctx, x) === true; }); }
  // “ClickBooks (KTC Hub)” opens the USA side by itself, so it is not named twice
  return (may(ctx, 'accounting') || keys.indexOf('accounting') >= 0 || (keys.indexOf('books') >= 0 && !own('books')) ? keys : ['accounting'].concat(keys)).filter(function (k) { return !own(k); }).map(needWords);
}
export function andWords(list) { return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ', and also ' + list[list.length - 1]; }

// every tool: `needs` = all of them; without one the tool answers with a refusal that names it. Parts of an answer that need more
// (what a customer owes, the bills of an order) are left out one by one in ask-usa-server.js and named there.
export var TOOL_NEEDS = {
  find_customer: [], customer_orders: ['accounting', 'orders'], order_in_full: ['accounting', 'orders'],
  invoices_list: ['invoices'], invoice_in_full: ['invoices'], invoice_lines: ['invoices'], payments_received: ['invoices', 'balances'],
  vendor_bills: ['books', 'bills'], shipments: ['accounting', 'orders'],
  warehouse_stock: ['stock'], order_pallets: ['stock'], warehouse_receipts: ['stock'],
  wires_sent: ['books', 'wires'], bank_lines: ['bank', 'bank_amounts', 'bank_all'], egypt_records: []
};
// Egypt: the Egypt Treasury switch opens the business, then each list has its own switch (assistant-guard readScope)
export var EGYPT_LISTS = { orders: ['sales', 'Sales'], order_lines: ['sales', 'Sales'], cash: ['treasury', 'Treasury'], checks: ['checks', 'Checks'], debts: ['debts', 'Debts'], customers: ['customers', 'Customers'] };

// the tools this person can use at all, and for the others which switch is missing (so the assistant does not have to try them one by one).
// Every tool still checks again when it runs.
export function toolsFor(ctx, scope) {
  var open = []; var closed = []; var sc = scope || {};
  TOOLS.forEach(function (t) {
    if (t.name === 'egypt_records') {
      var lists = Object.keys(EGYPT_LISTS).filter(function (k) { return sc[EGYPT_LISTS[k][0]] === true; });
      if (lists.length) { open.push(t); } if (lists.length < Object.keys(EGYPT_LISTS).length) { closed.push({ name: t.name, what: 'Egypt: ' + Object.keys(EGYPT_LISTS).filter(function (k) { return lists.indexOf(k) < 0; }).join(', ').replace(/_/g, ' '), needs: 'the Egypt “Treasury” switch, and also the switch of that list (“Sales”, “Checks”, “Debts” or “Customers”)' }); }
      return;
    }
    var ok = t.name === 'find_customer' ? may(ctx, 'orders') || may(ctx, 'invoices') || may(ctx, 'customers') || may(ctx, 'balances') : TOOL_NEEDS[t.name].every(function (k) { return may(ctx, k); });
    if (ok) { open.push(t); } else { closed.push({ name: t.name, what: TOOL_WHAT[t.name], needs: andWords(missing(ctx, TOOL_NEEDS[t.name].length ? TOOL_NEEDS[t.name] : ['customers'])) }); }
  });
  return { open: open, closed: closed };
}
export var TOOL_WHAT = { find_customer: 'USA customers', customer_orders: 'Warehouse orders', order_in_full: 'Warehouse orders', invoices_list: 'USA invoices', invoice_in_full: 'USA invoices', invoice_lines: 'USA invoice lines', payments_received: 'Customer payments', vendor_bills: 'Vendor bills', shipments: 'Warehouse shipments', warehouse_stock: 'Warehouse stock', order_pallets: 'Warehouse pallets', warehouse_receipts: 'Warehouse receipts', wires_sent: 'Wires', bank_lines: 'Bank lines', egypt_records: 'Egypt records' };

var DAY = { type: 'string', description: 'YYYY-MM-DD' };
function tool(name, description, props, required) {
  return { name: name, description: description, input_schema: { type: 'object', additionalProperties: false, properties: props, required: required || [] } };
}
var CUSTOMER = { type: 'string', description: 'The customer name as the person said it, any spelling, English or Arabic. The Hub searches near spellings itself.' };
var LIMIT = { type: 'integer', description: 'How many rows the person sees in the table (default 20, up to 200). You read the first 40 of them; the totals always count everything found.' };

export var TOOLS = [
  tool('find_customer', 'USA side. Find a customer by name in the Hub customer list AND in the NT warehouse orders, where the same customer is often written differently or under another company name. Use it when the question is about the customer as such, or when another tool did not find the name: the other tools search the name by themselves. Returns sure matches, near names to offer, and which Hub customer the warehouse name is invoiced under.', { name: CUSTOMER }, ['name']),
  tool('customer_orders', 'USA side. The NT warehouse orders of one customer, newest first: release number, status, dates, and the invoice number of each. Use for "last order", "what is open for X", "what did we ship to X".', {
    customer: CUSTOMER, status: { type: 'string', enum: ['all', 'shipped', 'not_shipped'], description: 'default all' }, limit: LIMIT }, ['customer']),
  tool('order_in_full', 'USA side. Everything the Hub holds about ONE order: warehouse status and dates, container, forwarder and trucker, its invoice with every product line, payments and what is open, expected shipping cost against the bills with the reason for a difference, other bills, and what changed in the warehouse. Use for any question about one order, a release number, "why did shipping cost more". The number can be a release (1002-…), a warehouse order number, a container, a booking or an invoice number.', {
    number: { type: 'string', description: 'release, warehouse order number, container, booking or invoice number' } }, ['number']),
  tool('invoices_list', 'USA side. Customer invoices with total, paid, open, due date and status. Use for "which invoices are open / late / paid", "how much does X owe", "what did we invoice in November". Totals are added up by the database.', {
    customer: CUSTOMER, status: { type: 'string', enum: ['all', 'open', 'overdue', 'paid'], description: 'default all' }, date_from: DAY, date_to: DAY,
    sort: { type: 'string', enum: ['newest', 'largest_open', 'most_overdue'] }, limit: LIMIT }),
  tool('invoice_in_full', 'USA side. One invoice: customer, dates, every product line, payments with dates, what is open, credits held for the customer, its release and warehouse status.', {
    number: { type: 'string', description: 'invoice number, for example the full number or only its digits' } }, ['number']),
  tool('invoice_lines', 'USA side. Search the product lines of all invoices: what a customer bought, at which price, how much of a product was sold in a period, the last price of a product. Quantity and amount are summed per product and unit by the database.', {
    product: { type: 'string', description: 'words of the product, for example foam, obsolete, seconds, roofing' }, customer: CUSTOMER, date_from: DAY, date_to: DAY, limit: LIMIT }),
  tool('payments_received', 'USA side. Customer payments recorded on invoices, with date, amount and invoice. This is the only proof that a customer paid.', {
    customer: CUSTOMER, date_from: DAY, date_to: DAY, limit: LIMIT }),
  tool('vendor_bills', 'USA side. Bills from suppliers, forwarders and truckers: what we owe, what is paid, overdue, disputed, which release they are for. With one bill number or one match it also returns the lines and the payments. For the shipping and trucking bills of one release use order_in_full: it also finds bills on which the release is missing.', {
    vendor: { type: 'string', description: 'supplier, forwarder or trucker name, any spelling' }, bill_number: { type: 'string' }, release: { type: 'string', description: 'release number the bill is for' },
    status: { type: 'string', enum: ['all', 'open', 'overdue', 'paid', 'disputed', 'not_checked'], description: 'default all' }, type: { type: 'string', enum: ['supplier', 'shipping', 'trucking', 'other_services'] },
    date_from: DAY, date_to: DAY, limit: LIMIT }),
  tool('shipments', 'USA side. What left the NT warehouse, or is planned to leave or to arrive, in a period. Use for "what shipped last week", "what arrives in January", "how many loads to Y". Set with_pounds only when weight is asked: it reads every pallet and takes up to a minute.', {
    customer: CUSTOMER, date_from: DAY, date_to: DAY, by: { type: 'string', enum: ['shipped', 'planned', 'arrival'], description: 'shipped = left the warehouse (default); planned = not left yet, by load date; arrival = arrival date' },
    place: { type: 'string', enum: ['USA', 'Canada'] }, with_pounds: { type: 'boolean' }, without_invoice: { type: 'boolean', description: 'only orders for which the Hub has no invoice yet' }, limit: LIMIT }),
  tool('warehouse_stock', 'NT warehouse. What is in the warehouse right now, pallet by pallet: pounds, yards, pallets, by product, grade, colour and place, and which orders the reserved pallets are for. Use for "how much of product Z do we have". Reads every pallet, takes up to a minute.', {
    product: { type: 'string', description: 'words of the product, grade or colour, for example seconds, foam, black. Empty = everything' }, place: { type: 'string', enum: ['USA', 'Canada'] },
    detail: { type: 'string', enum: ['product', 'grade_and_color', 'receipt'], description: 'how fine: per product (default), per grade and colour, or per receipt with its date' }, limit: LIMIT }),
  tool('order_pallets', 'NT warehouse. The pallets that were put on one order: product, grade, colour, pounds, yards, lot, pallet number, and the receipt each came in on. Use for "what was really loaded on order N" or to compare the loaded weight with the invoice. Takes up to a minute.', {
    release: { type: 'string', description: 'release number' } }, ['release']),
  tool('warehouse_receipts', 'NT warehouse. What came IN: receipts with date, supplier, reference, container and product weights. When exactly one receipt fits (give its number as reference), it also returns what the receipt held, what is still here and on which orders the rest went. Search by receipt number, reference, bill of lading or container, by product, or by date. Takes up to a minute.', {
    reference: { type: 'string', description: 'receipt number, supplier reference, bill of lading or container' }, product: { type: 'string' }, supplier: { type: 'string' }, date_from: DAY, date_to: DAY, limit: LIMIT }),
  tool('wires_sent', 'USA side. Wires prepared or sent in the Hub to suppliers and forwarders, with status, date, amount and the bills they pay.', {
    payee: { type: 'string' }, number: { type: 'integer', description: 'wire number in the Hub' }, date_from: DAY, date_to: DAY, limit: LIMIT }),
  tool('bank_lines', 'USA side. Lines of the bank statements in the Hub, by words, amount or date. A bank line alone never proves that an invoice or a bill is paid: use payments_received or vendor_bills for that.', {
    text: { type: 'string', description: 'words on the bank line' }, amount: { type: 'number' }, date_from: DAY, date_to: DAY, direction: { type: 'string', enum: ['in', 'out'] }, limit: LIMIT }),
  tool('egypt_records', 'EGYPT business only, in Egyptian pounds. Search all Egypt records, not only the newest ones listed above. The same customer often stands there under an English and an Arabic spelling; the answer names the other spellings with their sums. orders (sales invoices), order_lines, cash (treasury), checks, debts, customers. Never add an Egypt figure to a USA figure.', {
    list: { type: 'string', enum: ['orders', 'order_lines', 'cash', 'checks', 'debts', 'customers'] }, name: CUSTOMER, order_number: { type: 'string' }, text: { type: 'string', description: 'words in the description or category' },
    only_open: { type: 'boolean', description: 'orders with money still open, checks not collected' }, date_from: DAY, date_to: DAY, limit: LIMIT }, ['list'])
];

// what the person sees while the Hub is looking
export function stepWords(name, input) {
  var i = input || {}; var q = String(i.name || i.customer || i.number || i.release || i.vendor || i.payee || i.product || i.reference || i.text || i.bill_number || '').trim().slice(0, 60);
  var on = q ? ' “' + q + '”' : '';
  var W = { find_customer: 'Looking for the customer' + on, customer_orders: 'Reading the warehouse orders of' + on, order_in_full: 'Opening order' + on, invoices_list: 'Reading the USA invoices' + (q ? ' of' + on : ''),
    invoice_in_full: 'Opening invoice' + on, invoice_lines: 'Reading the product lines' + (q ? ' for' + on : ''), payments_received: 'Reading the payments received' + (q ? ' from' + on : ''), vendor_bills: 'Reading the vendor bills' + (q ? ' for' + on : ''),
    shipments: 'Reading the shipments' + (q ? ' to' + on : '') + (i.with_pounds ? ' and every pallet (up to a minute)' : ''), warehouse_stock: 'Counting the pallets in the warehouse' + (q ? ' for' + on : '') + ' (up to a minute)',
    order_pallets: 'Reading the pallets of' + on + ' (up to a minute)', warehouse_receipts: 'Reading what came into the warehouse' + (q ? ' for' + on : '') + ' (up to a minute)', wires_sent: 'Reading the wires' + (q ? ' to' + on : ''),
    bank_lines: 'Reading the bank lines' + (q ? ' for' + on : ''), egypt_records: 'Reading the Egypt ' + (i.list === 'cash' ? 'treasury' : String(i.list || 'records').replace('_', ' ')) + (q ? ' for' + on : '') };
  return W[name] || 'Looking it up';
}

// ---------- tables of records ----------
// A table is filled by the server from the records and shown to the person exactly like that: the assistant only places it ([[T1]]).
// cols: { k, label, t } with t = text | money | num | date | tag; rows: { k: value, _open: { k: what opens } }.
export var MAX_ROWS_SHOWN = 200; export var MAX_ROWS_TOLD = 40;
export function makeTables() {
  var list = [];
  return {
    list: list,
    add: function (t) {
      var id = 'T' + (list.length + 1); var rows = t.rows || [];
      var used = t.cols.filter(function (c) { return c.keep || rows.some(function (r) { return r[c.k] !== null && r[c.k] !== undefined && r[c.k] !== ''; }); });
      list.push({ id: id, title: t.title, business: t.business, source: t.source || '', currency: t.currency || '', cols: used, rows: rows.slice(0, MAX_ROWS_SHOWN), total_rows: t.total_rows || rows.length });
      // what the assistant reads: plain values, the first rows
      var told = { table: '[[' + id + ']]', title: t.title, columns: used.map(function (c) { return c.label; }), rows: rows.slice(0, t.tell || MAX_ROWS_TOLD).map(function (r) { return used.map(function (c) { var v = r[c.k]; return v === undefined ? null : v; }); }) };
      var all = t.total_rows || rows.length; if (all > told.rows.length) { told.rows_not_listed_here = all - told.rows.length; }
      return told;
    }
  };
}
function plainCell(c, v, currency) {
  if (v === null || v === undefined || v === '') { return '-'; }
  if ((c.t === 'money' || c.t === 'num') && typeof v === 'number') { return (c.t === 'money' && currency ? currency + ' ' : '') + v.toLocaleString('en-US', c.t === 'money' ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 2 }); }
  return String(v);
}
// the same table as lines of text: for the chats that show text only, for the saved conversation and for the next question
export function tableAsText(t, maxRows) {
  if (t.cols.length === 2 && t.total_rows <= 30) { return t.title + '\n' + t.rows.map(function (r) { return '• ' + plainCell(t.cols[0], r[t.cols[0].k], '') + ': ' + plainCell(t.cols[1], r[t.cols[1].k], t.currency); }).join('\n'); } // one record as a list of facts
  var n = maxRows || 12; var rows = t.rows.slice(0, n);
  var out = t.title + '\n' + rows.map(function (r) { return '• ' + t.cols.map(function (c) { var v = r[c.k]; return v === null || v === undefined || v === '' ? '' : (c.k === t.cols[0].k ? '' : c.label + ' ') + plainCell(c, v, t.currency); }).filter(Boolean).join(' · '); }).join('\n');
  return out + (t.total_rows > rows.length ? '\n(' + (t.total_rows - rows.length) + ' more)' : '');
}
export function placeTables(text, tables, maxRows) {
  return String(text || '').replace(/\[\[\s*(T\d+)\s*\]\]/g, function (_, id) { var t = (tables || []).filter(function (x) { return x.id === id; })[0]; return t ? '\n' + tableAsText(t, maxRows) + '\n' : ''; }).replace(/\n{3,}/g, '\n\n').trim();
}
// the tables the answer really placed, in that order
export function tablesUsed(text, tables) {
  var out = []; String(text || '').replace(/\[\[\s*(T\d+)\s*\]\]/g, function (_, id) { var t = (tables || []).filter(function (x) { return x.id === id; })[0]; if (t && out.indexOf(t) < 0) { out.push(t); } return ''; });
  return out;
}

// ---------- every figure in the answer must come from a record ----------
function numbersIn(text) {
  var out = []; String(text || '').replace(/(^|[^A-Za-z0-9.\-\/])\$?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![\dA-Za-z]|-\d|\/\d)/g, function (m, before, n) { out.push(Number(n.replace(/,/g, ''))); return m; });
  return out;
}
// both ways to read a comma: 12,345 as one number, and 12,345 as two values standing next to each other in a row of a table
function anyNumbers(text) { var set = {}; [/\d+(?:,\d{3})*(?:\.\d+)?/g, /\d+(?:\.\d+)?/g].forEach(function (re) { (String(text || '').match(re) || []).forEach(function (n) { set[Math.round(Number(n.replace(/,/g, '')) * 100)] = true; }); }); return set; }
// the figures of the answer that no record, no table and not the question itself holds. Small counts, years and rounded forms are fine.
export function strangeNumbers(answer, evidence) {
  var known = anyNumbers(evidence); var out = [];
  numbersIn(String(answer || '').replace(/\[\[.*?\]\]/g, ' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b\d{1,2}(:\d{2})?\s*(am|pm)\b/gi, ' ')).forEach(function (n) {
    if (n < 32 || (n >= 1990 && n <= 2100 && n === Math.floor(n))) { return; }
    if (known[Math.round(n * 100)]) { return; }
    // the same figure said without its cents
    var hit = n === Math.floor(n) && Object.keys(known).some(function (k) { return Math.round(Number(k) / 100) === n; });
    if (!hit && out.indexOf(n) < 0) { out.push(n); }
  });
  return out;
}
