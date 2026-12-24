// QA pass on the Preload Confirm build (19 Dec): the small gaps found before the release, each held by a check.
// Offline only, made-up data. Run with node --test __tests__/test-preload-qa-fixes.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('sucrase/register');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').split('\r\n').join('\n');

test('a confirmed Preload invoice offers no hard delete, says why, and still offers void and archive', () => {
  const { invoiceLifecycle } = require('../src/lib/record-lifecycle');
  const preload = invoiceLifecycle({ source: 'hub_preload', record_status: 'active' }, {}, 'admin');
  assert.equal(preload.canHardDelete, false);
  assert.match(preload.blockReason, /confirmed from a Preload order/);
  assert.equal(preload.canVoid, true);
  assert.equal(preload.canArchive, true);
  // Nothing changes for an ordinary Hub invoice.
  const ordinary = invoiceLifecycle({ source: 'hub', record_status: 'active' }, {}, 'admin');
  assert.equal(ordinary.canHardDelete, true);
  assert.equal(ordinary.blockReason, '');
  assert.equal(invoiceLifecycle({}, {}, 'admin').canHardDelete, true);
  // The older reasons keep their order.
  assert.match(invoiceLifecycle({ source: 'hub_preload', wave_invoice_id: 'w' }, {}, 'admin').blockReason, /Wave/);
  assert.match(invoiceLifecycle({ source: 'wave_import' }, {}, 'admin').blockReason, /imported from Wave/);
});

test('every refusal of the Warehouse check reaches the person in its own words', () => {
  const route = read('src/app/api/accounting/preload-invoices/route.js');
  const list = route.match(/code==='P0001' && \/\^\((.+?)\)\/\.test\(msg\)/);
  assert.ok(list, 'the list of refusals shown as they are');
  const shown = new RegExp('^(' + list[1] + ')');
  // The texts come from the live order check (preload_block_27) and the "already has an invoice" guard.
  const sql = read('supabase/preload-invoice-27.sql');
  const block = sql.slice(sql.indexOf('function public.preload_block_27'));
  const texts = [...block.slice(0, block.indexOf('$$;')).matchAll(/return '([^']+)';/g)].map(m => m[1]);
  assert.ok(texts.length >= 7, 'the order check gives ' + texts.length + ' refusals');
  for (const text of texts) assert.match(text, shown, text);
  assert.match('Open AMERICA 2000 in the invoice list. This order already has an invoice or Preload draft.', shown);
  // A raw database fault still gets the general message, never its own text.
  assert.doesNotMatch('duplicate key value violates unique constraint', shown);
  assert.doesNotMatch('permission denied for table accounting_invoices', shown);
});

test('reopening a Preload invoice never marks it as waiting for Wave', () => {
  const route = read('src/app/api/accounting/invoice-write/route.js');
  const reopen = route.slice(route.indexOf("if (action === 'reopen')"));
  const part = reopen.slice(0, reopen.indexOf('var rres ='));
  assert.match(part, /if \(body\.wave_touch === true\) \{/);
  assert.match(part, /select\('source'\)\.eq\('id', invoiceId\)/);
  assert.match(part, /if \(!\(rsrc && rsrc\.data && rsrc\.data\.source === 'hub_preload'\)\) \{ rpatch\.wave_sync_status = 'pending_sync'; \}/);
  // Without the flag nothing is read and nothing is set, as before.
  assert.equal(part.split("rpatch.wave_sync_status = 'pending_sync'").length - 1, 1);
});

test('saved numbers and typed decimals agree, but blank is not zero', () => {
  const {recoverPreload}=require('../src/lib/preload-recovery');
  const data=v=>[{shipping_cost_estimate:v},[{unit_price:v}]];
  assert.equal(recoverPreload(data(100),data('120.00'),data(120)).conflicts.length,0);
  assert.equal(recoverPreload(data(100),data(''),data(0)).conflicts.length,2);
  assert.equal(recoverPreload(data(100),data('120.01'),data(120)).conflicts.length,2);
});
test('the history names every field the recording keeps', () => {
  const { invoiceHistoryEntry } = require('../src/lib/invoice-history');
  const invoice = invoiceHistoryEntry({ action: 'invoice_update', at: '2026-12-19T15:00:00Z', actor_name: 'Staff',
    details: { before: { po_so_number: 'PO 1' }, after: { po_so_number: 'PO 2' } } }, new Map(), true);
  assert.deepEqual(invoice.changes, [{ field: 'PO / SO number', before: 'PO 1', after: 'PO 2' }]);
  const terms = invoiceHistoryEntry({ action: 'invoice_terms_update', at: '2026-12-19T15:00:00Z', actor_name: 'Staff',
    details: { before: { basis: 'EXW', embedded_transport: 0 }, after: { basis: 'CNF', embedded_transport: 120 } } }, new Map(), true);
  assert.deepEqual(terms.changes, [{ field: 'Price basis', before: 'EXW', after: 'CNF' },
    { field: 'Shipping inside the price', before: '$0.00', after: '$120.00' }]);
  const line = invoiceHistoryEntry({ action: 'invoice_item_update', at: '2026-12-19T15:00:00Z', actor_name: 'Staff',
    details: { before: { sort_order: 0 }, after: { sort_order: 1 } } }, new Map(), true);
  assert.deepEqual(line.changes, [{ field: 'Line 2 · Position', before: 1, after: 2 }]);
});

test('the bell says which Invoices screen, and still carries no customer, amount or typed text', () => {
  const { askAlert } = require('../src/lib/preload-ask');
  const alert = askAlert({ invoice_number: 'AMERICA 2000', release_number: '1002-0000' }, 'Maker');
  assert.match(alert.body, /Open the Hub, then USA · Money in, then Invoices: it is at the top under Waiting for your answer\./);
  assert.match(alert.body, /The invoice can be confirmed without your answer\./);
  assert.doesNotMatch(alert.title + alert.body, /\$|customer/i);
});

test('the draft editor sends no second notice for an unchanged draft, and refreshes after an answer', () => {
  const ui = read('src/components/AccountingInvoicesTab.jsx');
  const open = ui.slice(ui.indexOf('function openPreload(row)'), ui.indexOf('async function postPreload(action)'));
  assert.match(open, /preloadOpened\.current = JSON\.stringify\(\[header, shown\]\);/);
  const ask = ui.slice(ui.indexOf('async function askMax()'), ui.indexOf('function openAskedDraft'));
  const guard = ask.indexOf('if (askWaiting && !askNote.trim() && preloadOpened.current === JSON.stringify([hdr, items]))');
  assert.ok(guard > 0, 'the guard is there');
  assert.ok(guard < ask.indexOf("updatePreload(preload, 'save'"), 'and it comes before anything is saved');
  assert.match(ui, /onWaiting=\{setAskWaiting\} onChanged=\{\(\) => setPreloadVersion\(v => v \+ 1\)\}/);
  // The undo file says exactly what stays protected.
  const undo = read('sql/v55-83-AHX-preload-confirm-rollback.sql');
  assert.match(undo, /cannot be hard-deleted, its source cannot be changed, and its ready-for-Wave/);
  assert.doesNotMatch(undo, /hard-deleted or sent to Wave/);
});
