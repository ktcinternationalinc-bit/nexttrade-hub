// Loaded by test-profitability-cash-ui.js; uses its real component fixture and local API mocks.
const assert = require('assert/strict');
const path = require('path');

module.exports = async function testExpenseSelections({ page, report, row, compile, refreshReport, reloadReport, withoutFetch, requests, output, setFixture }) {
  const selections = {};
  new Function('exports', compile('src/lib/profitability-report-selections.js'))(selections);
  const { reportSelectionMetadata, selectionScopeKey } = selections;
  const documents = new Map();
  const initial = { company_id: 'KTC', basis: 'profitability', month: '2026-11', currency: 'USD', revision: 2,
    decisions: { categories: { rent: { included: false, revision: 1 } }, items: { 'expense-a': { included: true, revision: 2 } } } };
  documents.set(selectionScopeKey(initial), initial);
  let canManage = true, failure = '', hold = null, includeNtFixture = false;
  const saves = [];
  const fixture = options => {
    const data = report(options);
    const expenses = [
      row('expense-a', 'rent', -10000, { account_id: 'checking', account_label: 'Operating checking - 4821', bill_category: 'rent', ref: 'B-1001' }),
      row('expense-b', 'rent', -20000, { account_id: 'card', account_label: 'Company card - 2274', bill_category: 'rent', ref: 'B-1002', credit_card: true }),
      row('expense-old', 'rent', -3000, { month: '2026-10', date: '2026-10-18', account_id: 'checking', account_label: 'Operating checking - 4821' }),
      row('expense-cad', 'rent', -5000, { currency: 'CAD', account_id: 'cad', account_label: 'Canadian checking' }),
      row('expense-ineligible', 'shipment_cost', -40000, { selection_eligible: false, reason: 'Shipment overlap allocation is not verified', included: false }),
    ];
    if (includeNtFixture) expenses.push(row('nt-a', 'rent', -5000, { company: 'NextTrade', sourceType: 'nexttrade_expense', bill_id: 'rent-origin', who: 'Rent vendor', source_transaction_id: 'nt-a' }),
      row('nt-b', 'rent', -6000, { company: 'NextTrade', sourceType: 'nexttrade_expense', bill_id: null, source_transaction_id: 'nt-b' }),
      row('ktc-copy', 'rent', -5000, { sourceType: 'vendor_bill', bill_id: 'rent-origin', nexttrade_bill_copy: true, included: false, selection_eligible: false }));
    for (const basis of ['profitability', 'cash']) {
      data[basis].expenseSelectionRows = expenses.map(expense => ({ ...expense, source_included: expense.included, management_expense_cents: expense.credit_card ? 0 : expense.cents,
        ...reportSelectionMetadata(expense, basis, [...documents.values()], expense.selection_eligible !== false && !(basis === 'cash' && expense.credit_card)) }));
      data[basis].expenseSelectionRows.forEach(expense => { if (expense.report_excluded) expense.included = false; });
      if (basis === 'profitability') data[basis].totals.operating_expenses_cents = data[basis].expenseSelectionRows.filter(expense => expense.currency === 'USD' && expense.selection_eligible && expense.report_selected).reduce((sum, expense) => sum + expense.cents, 0);
      else {
        const eligible = data[basis].expenseSelectionRows.filter(expense => expense.currency === 'USD' && expense.selection_eligible);
        data[basis].totals.ktc_management_expenses_cents = eligible.filter(expense => expense.report_selected).reduce((sum, expense) => sum + expense.management_expense_cents, 0);
        data[basis].totals.ktc_expense_excluded_cents = eligible.filter(expense => !expense.report_selected).reduce((sum, expense) => sum + expense.management_expense_cents, 0);
      }
    }
    data.can_manage_selections = canManage;
    if (canManage) data.selection_preferences = [...documents.values()];
    return data;
  };
  setFixture(fixture);
  await page.route('**/api/accounting/profitability-report-selections', async route => {
    const body = route.request().postDataJSON();
    saves.push(body);
    assert.equal(route.request().headers().authorization, 'Bearer fixture-bearer');
    assert.equal(body.user_id, 'fixture-user');
    assert.equal(body.action, 'set');
    assert.equal(route.request().method(), 'POST');
    if (hold) await hold;
    if (failure === 'network') return route.abort('failed');
    if (failure === 'conflict') return route.fulfill({ status: 409, json: { ok: false, error: 'Report selections changed. Reload the report before trying again.' } });
    if (failure === 'unavailable') return route.fulfill({ status: 503, json: { ok: false, error: 'Selection storage is temporarily unavailable.' } });
    if (failure === 'unconfirmed') return route.fulfill({ json: { ok: true, row: documents.get(selectionScopeKey(body)) } });
    const key = selectionScopeKey(body), previous = documents.get(key);
    assert.equal(body.revision, previous?.revision ?? 0, 'CAS uses the complete monthly document revision');
    const next = { company_id: 'KTC', basis: body.basis, month: body.month, currency: body.currency, revision: body.revision + 1,
      decisions: JSON.parse(JSON.stringify(previous?.decisions || { categories: {}, items: {} })) };
    next.decisions[body.kind === 'category' ? 'categories' : 'items'][body.key] = { included: body.included, revision: next.revision };
    documents.set(key, next);
    await route.fulfill({ json: { ok: true, row: next } });
  });
  const review = page.getByRole('region', { name: 'Expense review', exact: true });
  const item = id => review.getByRole('checkbox', { name: `Include expense ${id}`, exact: true });
  const category = (month = '2026-11', currency = 'USD') => review.getByRole('checkbox', { name: `Include category rent ${month} ${currency}`, exact: true });
  const openGroups = async () => {
    while (await review.locator('details:not([open]) > summary').count()) await review.locator('details:not([open]) > summary').first().click({ position: { x: 12, y: 12 } });
    await page.waitForTimeout(50);
  };
  const chooseMonth = value => withoutFetch('Expense month change', async () => {
    await review.getByLabel('Selection month', { exact: true }).selectOption(value);
    await openGroups();
  });
  const save = async locator => {
    const before = saves.length;
    await withoutFetch('Report selection save', async () => {
      const response = page.waitForResponse(value => value.url().endsWith('/profitability-report-selections'));
      await locator.click();
      await response;
      await review.getByRole('status').filter({ hasText: 'Selection saved.' }).waitFor();
    });
    assert.equal(saves.length, before + 1);
    assert(await page.getByText(/Source records changed. Displayed amounts/).isVisible());
  };
  await page.setViewportSize({ width: 1440, height: 1000 });
  await reloadReport();
  assert.equal(await review.locator('table').count(), 0, 'Collapsed groups do not render source tables');
  await withoutFetch('Expand expense groups', openGroups);
  assert(await item('expense-a').isChecked());
  assert(!await item('expense-b').isChecked());
  assert(await item('expense-a').isEnabled(), 'Profitability is editable across all report months');
  assert(await category().isEnabled());
  assert.equal(await category().evaluate(input => input.indeterminate), true);
  assert(await review.getByText('Operating checking - 4821', { exact: false }).first().isVisible());
  assert.equal(await review.getByRole('button', { name: 'Bill', exact: true }).count(), 4, 'USD source bill links remain present');
  assert.equal(await review.getByRole('button', { name: 'Edit category', exact: true }).count(), 2);
  assert.equal(await item('expense-ineligible').count(), 0, 'Shipment overlap has no include control');
  const metric = page.getByRole('button', { name: 'KTC operating expenses breakdown', exact: true });
  const beforeTotal = await metric.innerText();
  let release;
  hold = new Promise(resolve => { release = resolve; });
  const started = page.waitForRequest(request => request.url().endsWith('/profitability-report-selections'));
  await item('expense-b').click();
  await started;
  await review.getByRole('status').filter({ hasText: 'Saving report selection' }).waitFor();
  assert(!await item('expense-b').isChecked(), 'No optimistic success during an unconfirmed save');
  assert(await item('expense-a').isDisabled());
  assert(await page.getByRole('button', { name: 'Refresh report', exact: true }).isDisabled());
  assert.equal(saves.length, 1);
  assert.equal(saves[0].month, '2026-11', 'Full-period list uses the selected expense’s own month');
  hold = null; release();
  await review.getByRole('status').filter({ hasText: 'Selection saved.' }).waitFor();
  assert(await item('expense-b').isChecked(), 'Excluded item can be included again');
  await save(category());
  assert.equal(await category().evaluate(input => input.closest('details').open), true, 'Category checkbox does not toggle disclosure');
  assert(!await item('expense-a').isChecked() && !await item('expense-b').isChecked(), 'Later category choice overrides both older item choices');
  await save(item('expense-a'));
  assert(await item('expense-a').isChecked() && !await item('expense-b').isChecked(), 'Later item overrides category only for itself');
  assert.equal(await category().evaluate(input => input.indeterminate), true);
  await save(category());
  assert(await item('expense-b').isChecked());
  await save(item('expense-a'));
  assert.equal(await metric.innerText(), beforeTotal, 'Totals remain unchanged until explicit Refresh');
  await refreshReport('Recalculate report totals');
  assert.notEqual(await metric.innerText(), beforeTotal);
  await chooseMonth('2026-11');
  assert(!await item('expense-a').isChecked() && await item('expense-b').isChecked(), 'Saved choices survive report refresh');
  await save(item('expense-a'));
  await save(item('expense-cad'));
  assert.equal(saves.at(-1).currency, 'CAD');
  assert.equal(saves.at(-1).revision, 0);
  assert(await item('expense-a').isChecked(), 'Currency choices are independent');
  await chooseMonth('2026-10');
  await save(item('expense-old'));
  assert.equal(saves.at(-1).month, '2026-10');
  assert.equal(saves.at(-1).revision, 0);
  await withoutFetch('Cash view change', () => page.getByRole('tab', { name: 'Cash Movement', exact: true }).click());
  assert(await page.getByRole('button', { name: 'Selected KTC expenses breakdown', exact: true }).isVisible());
  assert(await page.getByRole('button', { name: 'Report-excluded expenses (adjustment) breakdown', exact: true }).isVisible());
  const bankNet = await page.getByRole('button', { name: 'KTC bank net movement breakdown', exact: true }).innerText();
  await withoutFetch('Management adjustment drilldown', async () => {
    await page.getByRole('button', { name: 'Filtered management movement breakdown', exact: true }).click();
    const detail = page.getByRole('region', { name: 'Selected total breakdown', exact: true });
    await detail.getByRole('button', { name: '+ Report-excluded expenses (adjustment)', exact: true }).click();
    assert(await detail.getByRole('heading', { name: 'Report-excluded expenses (adjustment) / Full period', exact: true }).isVisible());
    await detail.getByRole('button', { name: 'Close breakdown', exact: true }).click();
  });
  assert(await item('expense-old').isChecked(), 'Basis choices are independent');
  await save(item('expense-old'));
  assert.equal(await page.getByRole('button', { name: 'KTC bank net movement breakdown', exact: true }).innerText(), bankNet, 'Management selections leave actual bank net unchanged');
  assert.equal(saves.at(-1).basis, 'cash');
  assert.equal(saves.at(-1).revision, 0);
  await chooseMonth('2026-11');
  await withoutFetch('Account grouping', async () => {
    await review.getByLabel('Expense grouping').selectOption('account');
    assert.equal(await review.locator('table').count(), 0, 'New account groups start collapsed');
    await openGroups();
  });
  assert.equal(await review.getByRole('checkbox', { name: /^Include category/ }).count(), 0, 'Account groups have no bulk action');
  assert(await item('expense-b').isDisabled(), 'Card activity cannot change cash movement');
  assert(await review.getByText('Card activity; no cash movement effect', { exact: true }).isVisible());
  assert(await item('expense-a').isEnabled());
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await review.scrollIntoViewIfNeeded();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page-level overflow at ' + width);
    await page.screenshot({ path: path.join(output, `expense-selection-${width}.png`) });
  }
  await withoutFetch('External source invalidation', () => page.evaluate(() => window.dispatchEvent(new Event('nt-ktc-expenses-changed'))));
  assert(await item('expense-a').isDisabled());
  for (const mode of ['conflict', 'unconfirmed', 'unavailable', 'network']) {
    failure = mode;
    await reloadReport();
    await chooseMonth('2026-11');
    const before = await item('expense-a').isChecked(), count = requests.length;
    await item('expense-a').click();
    await review.getByRole('alert').waitFor();
    assert.equal(await item('expense-a').isChecked(), before, mode + ' does not claim success');
    assert(await item('expense-a').isDisabled(), mode + ' locks stale retries');
    assert.equal(requests.length, count, mode + ' does not refresh');
  }
  failure = '';
  canManage = false;
  await reloadReport();
  await chooseMonth('2026-11');
  assert(await item('expense-a').isDisabled(), 'Server permission is required even for a local super-admin profile');
  assert.equal(await review.getByRole('checkbox', { name: /^Include expense/ }).count(), 3, 'Only eligible records show checkboxes');
  assert.equal(await item('expense-a').isChecked(), fixture({ include_ktc: true }).profitability.expenseSelectionRows[0].report_selected);
  canManage = true; includeNtFixture = true;
  await reloadReport(); await chooseMonth('2026-11');
  const ntCategory = review.getByRole('checkbox', { name: 'Include category NextTrade rent 2026-11 USD', exact: true });
  const ktcBefore = await item('expense-a').isChecked();
  await save(ntCategory);
  assert.equal(saves.at(-1).key, 'nexttrade:rent');
  assert(!await item('nt-a').isChecked() && !await item('nt-b').isChecked());
  assert.equal(await item('expense-a').isChecked(), ktcBefore);
  await save(item('nt-a'));
  assert.equal(saves.at(-1).key, 'nexttrade:nt-a');
  assert(await item('nt-a').isChecked() && !await item('nt-b').isChecked());
  await refreshReport(); await chooseMonth('2026-11');
  assert(await item('nt-a').isChecked() && !await item('nt-b').isChecked(), 'Nextrade choices persist');
  await withoutFetch('Expense totals open the shared editable details', async () => {
    await metric.click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Expense company"]')?.value === 'KTC');
    assert.equal(await page.getByRole('region', { name: 'Selected total breakdown', exact: true }).count(), 0);
    await review.getByLabel('Expense treatment').selectOption('excluded');
    await openGroups();
    const copy = review.getByText('KTC copy of a NextTrade expense', { exact: true });
    assert(await copy.isVisible());
    assert.match(await copy.locator('..').innerText(), /NextTrade.*Rent vendor.*\$50\.00 counted/i);
    assert.equal(await item('ktc-copy').count(), 0);
    await page.getByRole('button', { name: 'NextTrade expenses breakdown', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Expense company"]')?.value === 'NextTrade');
    assert.equal(await review.getByLabel('Selection month').inputValue(), '');
    await openGroups();
    assert(await item('nt-a').isEnabled());
  });
  await withoutFetch('Company filter', async () => {
    await review.getByLabel('Expense company').selectOption('NextTrade');
    await openGroups();
    assert.equal(await item('expense-a').count(), 0);
    assert.equal(await item('nt-a').count(), 1);
  });
  console.log('PASS expense selection UI: KTC/Nextrade category/item isolation, persistence, company filter, monthly CAS, reinclude, basis/currency isolation, manual refresh, source links, read-only, stale failures, desktop/mobile');
};
