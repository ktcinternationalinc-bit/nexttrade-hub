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
      row('ktc-copy', 'rent', -5000, { sourceType: 'vendor_bill', bill_id: 'rent-origin', nexttrade_bill_copy: true, included: false, selection_eligible: false, reason: 'Excluded reimbursement bridge' }),
      row('ktc-preferred', 'office', -7000, { sourceType: 'vendor_bill', bill_id: 'preferred-bill', who: 'Preferred KTC vendor', nexttrade_bill_copy: false, source_treatment: 'ktc_preferred' }),
      row('nt-covered', 'office', 0, { company: 'NextTrade', sourceType: 'nexttrade_expense', bill_id: 'preferred-bill', who: 'Covered NT source',
        source_amount_cents: 7000, included: false, selection_eligible: false, source_treatment: 'already_ktc', report_contribution_cents: 0, reason: 'Already included in preferred KTC expense' }));
    for (const basis of ['profitability', 'cash']) {
      data[basis].expenseSelectionRows = expenses.map(expense => ({ ...expense, source_included: expense.included, management_expense_cents: expense.credit_card ? 0 : expense.cents,
        ...reportSelectionMetadata(expense, basis, [...documents.values()], expense.selection_eligible !== false && !(basis === 'cash' && expense.credit_card), true) }));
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
  const item = id => review.getByRole('combobox', { name: `Include expense ${id}`, exact: true });
  const category = (month = '2026-11', currency = 'USD') => review.getByRole('combobox', { name: `Include category rent ${month} ${currency}`, exact: true });
  const openGroups = async () => {
    while (await review.locator('details:not([open]) > summary').count()) await review.locator('details:not([open]) > summary').first().click({ position: { x: 12, y: 12 } });
    await page.waitForTimeout(50);
  };
  const chooseMonth = value => withoutFetch('Expense month change', async () => {
    await review.getByLabel('Selection month', { exact: true }).selectOption(value);
    await openGroups();
  });
  const save = async (locator, selected) => {
    const before = saves.length;
    const choice = selected || (await locator.inputValue() === 'include' ? 'exclude' : 'include');
    await withoutFetch('Report selection save', async () => {
      const response = page.waitForResponse(value => value.url().endsWith('/profitability-report-selections'));
      await locator.selectOption(choice);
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
  assert.equal(await item('expense-a').inputValue(), 'include');
  assert.equal(await item('expense-b').inputValue(), 'default');
  assert(await item('expense-a').isEnabled(), 'All-month review can edit the item in its own month');
  assert(await category().isEnabled(), 'Each category is scoped to its displayed month');
  assert.equal(await category().inputValue(), 'mixed');
  const mixedOption = category().getByRole('option', { name: 'Mixed', exact: true });
  assert.deepEqual(await mixedOption.evaluate(option => ({ disabled: option.disabled, attribute: option.hasAttribute('disabled') })),
    { disabled: true, attribute: true }, 'Mixed is a disabled native option, not a selectable decision');
  assert(await review.getByText('Operating checking - 4821', { exact: false }).first().isVisible());
  assert.equal(await review.getByRole('button', { name: 'Bill', exact: true }).count(), 4, 'USD source bill links remain present');
  assert.equal(await review.getByRole('button', { name: 'Edit category', exact: true }).count(), 2);
  assert(await item('expense-ineligible').isDisabled(), 'Shipment overlap cannot be forced into expenses');
  const metric = page.getByRole('button', { name: 'KTC operating expenses breakdown', exact: true });
  const beforeTotal = await metric.innerText();
  let release;
  hold = new Promise(resolve => { release = resolve; });
  const started = page.waitForRequest(request => request.url().endsWith('/profitability-report-selections'));
  await item('expense-b').selectOption('include');
  await started;
  await review.getByRole('status').filter({ hasText: 'Saving report selection' }).waitFor();
  assert.equal(await item('expense-b').inputValue(), 'default', 'No optimistic success during an unconfirmed save');
  assert(await item('expense-a').isDisabled());
  assert(await page.getByRole('button', { name: 'Refresh report', exact: true }).isDisabled());
  assert.equal(saves.length, 1);
  assert.equal(saves[0].month, '2026-11', 'Full-period list uses the selected expense’s own month');
  hold = null; release();
  await review.getByRole('status').filter({ hasText: 'Selection saved.' }).waitFor();
  assert.equal(await item('expense-b').inputValue(), 'include', 'Excluded item can be included again');
  await save(category());
  assert.equal(await category().evaluate(select => select.closest('details').open), true, 'Category selector does not toggle disclosure');
  assert.equal(await item('expense-a').inputValue(), 'include', 'Later category choice preserves the first item override');
  assert.equal(await item('expense-b').inputValue(), 'include', 'Later category choice preserves the second item override');
  await save(item('expense-a'));
  assert.equal(await item('expense-a').inputValue(), 'exclude', 'One item can be excluded independently');
  assert.equal(await item('expense-b').inputValue(), 'include', 'Other item keeps its own decision');
  assert.equal(await category().inputValue(), 'mixed');
  await save(category());
  assert.equal(await item('expense-b').inputValue(), 'include');
  assert.equal(await metric.innerText(), beforeTotal, 'Totals remain unchanged until explicit Refresh');
  await refreshReport('Recalculate report totals');
  assert.notEqual(await metric.innerText(), beforeTotal);
  await chooseMonth('2026-11');
  assert.equal(await item('expense-a').inputValue(), 'exclude', 'Saved exclusion survives report refresh');
  assert.equal(await item('expense-b').inputValue(), 'include', 'Saved inclusion survives report refresh');
  await save(item('expense-a'));
  await save(item('expense-cad'), 'exclude');
  assert.equal(saves.at(-1).currency, 'CAD');
  assert.equal(saves.at(-1).revision, 0);
  assert.equal(await item('expense-a').inputValue(), 'include', 'Currency choices are independent');
  await chooseMonth('2026-10');
  await save(item('expense-old'), 'exclude');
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
  await chooseMonth('2026-10');
  assert.equal(await item('expense-old').inputValue(), 'default', 'Basis choices are independent');
  await save(item('expense-old'), 'exclude');
  assert.equal(await page.getByRole('button', { name: 'KTC bank net movement breakdown', exact: true }).innerText(), bankNet, 'Management selections leave actual bank net unchanged');
  assert.equal(saves.at(-1).basis, 'cash');
  assert.equal(saves.at(-1).revision, 0);
  await chooseMonth('2026-11');
  await withoutFetch('Account grouping', async () => {
    await review.getByLabel('Expense grouping').selectOption('account');
    assert.equal(await review.locator('table').count(), 0, 'New account groups start collapsed');
    await openGroups();
  });
  assert.equal(await review.getByRole('combobox', { name: /^Include category/ }).count(), 0, 'Account groups have no bulk action');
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
    const before = await item('expense-a').inputValue(), count = requests.length;
    await item('expense-a').selectOption(before === 'include' ? 'exclude' : 'include');
    await review.getByRole('alert').waitFor();
    assert.equal(await item('expense-a').inputValue(), before, mode + ' does not claim success');
    assert(await item('expense-a').isDisabled(), mode + ' locks stale retries');
    assert.equal(requests.length, count, mode + ' does not refresh');
  }
  failure = '';
  canManage = false;
  await reloadReport();
  await chooseMonth('2026-11');
  assert(await item('expense-a').isDisabled(), 'Server permission is required even for a local super-admin profile');
  assert.equal(await review.getByRole('combobox', { name: /^Include expense/ }).count(), 4, 'Read-only users retain visible records and disabled source controls');
  const readOnlyExpense = fixture({ include_ktc: true }).profitability.expenseSelectionRows[0];
  assert.equal(await item('expense-a').inputValue(), readOnlyExpense.selection_choice !== 'item'
    ? 'default' : readOnlyExpense.report_selected ? 'include' : 'exclude', 'Read-only controls retain the saved/default selection');
  canManage = true; includeNtFixture = true;
  await reloadReport(); await chooseMonth('2026-11');
  const ntCategory = review.getByRole('combobox', { name: 'Include category NextTrade rent 2026-11 USD', exact: true });
  const ktcBefore = await item('expense-a').inputValue();
  await save(ntCategory);
  assert.equal(saves.at(-1).key, 'nexttrade:rent');
  assert.equal(await item('nt-a').inputValue(), 'default');
  assert.equal(await item('nt-b').inputValue(), 'default');
  assert.equal(await item('expense-a').inputValue(), ktcBefore);
  await save(item('nt-a'));
  assert.equal(saves.at(-1).key, 'nexttrade:nt-a');
  assert.equal(await item('nt-a').inputValue(), 'include');
  assert.equal(await item('nt-b').inputValue(), 'default');
  await refreshReport(); await chooseMonth('2026-11');
  assert.equal(await item('nt-a').inputValue(), 'include', 'Nextrade inclusion persists');
  assert.equal(await item('nt-b').inputValue(), 'default', 'Nextrade category exclusion still supplies the default');
  await withoutFetch('Expense totals open the shared editable details', async () => {
    await metric.click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Expense company"]')?.value === 'KTC');
    assert.equal(await page.getByRole('region', { name: 'Selected total breakdown', exact: true }).count(), 0);
    await review.getByLabel('Expense treatment').selectOption('excluded');
    await openGroups();
    const copy = review.getByText('KTC copy of a NextTrade expense', { exact: true });
    assert(await copy.isVisible());
    assert.match(await copy.locator('..').innerText(), /NextTrade.*Rent vendor.*\$50\.00 counted/i);
    assert(await item('ktc-copy').isDisabled());
    await review.getByLabel('Expense treatment').selectOption('counted');
    await openGroups();
    assert(await item('ktc-preferred').isEnabled(), 'Preferred KTC bill remains included and editable');
    const preferred = item('ktc-preferred').locator('xpath=ancestor::tr');
    assert.match(await preferred.innerText(), /Covered NT source.*\$0\.00 counted.*KTC covered/i);
    assert.doesNotMatch(await preferred.innerText(), /KTC copy of a NextTrade expense/);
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

// Direct execution runs only merge-focused Node checks. The exported function
// above remains the browser regression invoked by the parent UI harness.
if (require.main === module) {
  const fs = require('node:fs');
  const React = require('react');
  const babel = require('next/dist/compiled/babel/core');
  const compile = file => babel.transformSync(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    babelrc: false, configFile: false, presets: [require('next/dist/compiled/babel/preset-react')],
    plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')],
  }).code;
  const selections = {}, drilldown = {}, component = {};
  new Function('exports', compile('src/lib/profitability-report-selections.js'))(selections);
  new Function('exports', compile('src/lib/profitability-cash-drilldown.js'))(drilldown);
  let fetches = 0, refreshes = 0;
  const effects = [];
  const hooks = { ...React, useState: value => [value, () => {}], useMemo: fn => fn(),
    useRef: value => ({ current: value }), useEffect: fn => { effects.push(fn); } };
  new Function('require', 'exports', compile('src/components/ProfitabilityExpenseSelection.jsx'))(name => {
    if (name === 'react') return hooks;
    if (name.endsWith('.module.css')) return {};
    if (name === '../lib/profitability-report-selections') return selections;
    if (name === '../lib/profitability-cash-drilldown') return drilldown;
    if (name === '../lib/hub-fetch') return { hubFetch: () => { fetches++; assert.fail('No automatic selection request'); } };
    throw new Error('Unexpected dependency: ' + name);
  }, component);
  const ktc = { id: 'ktc', company: 'KTC', month: '2026-11', category: 'rent', currency: 'USD', bill_id: 'shared',
    included: true, cents: 7000, source_amount_cents: 7000, report_contribution_cents: 7000, source_treatment: 'ktc_preferred', selection_eligible: true };
  const nt = { ...ktc, id: 'nt', company: 'NextTrade', included: false, cents: 0, source_treatment: 'already_ktc', report_contribution_cents: 0 };
  assert.equal(component.reviewTreatment(ktc), 'Counted / KTC preferred source');
  assert.equal(component.reviewTreatment(nt), 'Duplicate source / KTC covered');
  assert.match(component.linkedExpenseEvidence(ktc, [nt])[0], /NextTrade.*\$0\.00 counted.*KTC covered/);
  assert.match(component.linkedExpenseEvidence(nt, [ktc])[0], /KTC.*\$70\.00 counted.*KTC preferred source/);
  console.log('PASS preferred KTC and covered NT evidence use actual engine contribution/treatment');
  const incremental = { ...nt, included: true, cents: 3000, report_contribution_cents: 3000, source_treatment: 'incremental_nexttrade' };
  assert.match(component.linkedExpenseEvidence(ktc, [incremental])[0], /\$30\.00 counted.*incremental Nextrade/);
  assert.match(component.linkedExpenseEvidence(nt, [{ ...ktc, included: false, report_excluded: true, report_contribution_cents: 0 }])[0], /\$0\.00 counted.*User excluded/);
  console.log('PASS incremental portions and explicit exclusions do not claim whole bill counted');
  assert.deepEqual(component.linkedExpenseEvidence(ktc, [{ ...nt, status: 'restricted' }, { ...nt, currency: 'CAD' }, { ...nt, bill_id: 'other' }]), []);
  assert.deepEqual(component.linkedExpenseEvidence({ ...ktc, nexttrade_bill_copy: true }, []), [], 'Included KTC never becomes an excluded bridge label');
  assert.match(component.linkedExpenseEvidence({ ...ktc, included: false, nexttrade_bill_copy: true }, [])[0], /unavailable/);
  console.log('PASS linked evidence respects exact bill/currency identity, restrictions and actual bridge exclusion');
  const report = { selection_preferences: [], can_manage_selections: true, profitability: { expenseSelectionRows: [ktc, nt] } };
  const totals = [];
  const tree = component.default({ report, view: 'profitability', active: true, stale: true, loadedAt: 1, focus: { company: 'KTC', month: '2026-11' },
    onBusyChange: () => {}, onRefresh: () => { refreshes++; }, renderTotal: (company, month) => { totals.push([company, month]); return null; }, renderRows: () => null });
  let focused = 0, scrolled = 0;
  tree.ref.current = { scrollIntoView: () => { scrolled++; }, focus: () => { focused++; } };
  effects.forEach(fn => fn());
  assert.equal(focused, 1); assert.equal(scrolled, 1);
  assert.deepEqual(totals, [['KTC', ''], ['NextTrade', '']]);
  function nodes(node, all = []) {
    if (Array.isArray(node)) node.forEach(child => nodes(child, all));
    else if (React.isValidElement(node)) { all.push(node); nodes(node.props.children, all); }
    return all;
  }
  const refresh = nodes(tree).find(node => node.type === 'button' && node.props.children === 'Recalculate report totals');
  assert(refresh); assert.equal(refresh.props.disabled, false); assert.equal(refreshes, 0); assert.equal(fetches, 0);
  refresh.props.onClick(); assert.equal(refreshes, 1); assert.equal(fetches, 0);
  console.log('PASS focus, totals and loaded reset never auto-fetch; recalculation is explicit');
  const freight = { ...ktc, id: 'freight-a', category: 'freight', included: false, selection_default_included: false };
  const sibling = { ...freight, id: 'freight-b' };
  const override = { basis: 'profitability', month: freight.month, currency: 'USD', revision: 2,
    decisions: { categories: { freight: { included: false, revision: 2 } }, items: { 'freight-a': { included: true, revision: 1 } } } };
  const overridesTree = component.default({ view: 'profitability', active: true, onBusyChange: () => {},
    report: { ...report, selection_preferences: [override], profitability: { expenseSelectionRows: [freight, sibling] } },
    renderRows: (rows, control) => rows.map(row => React.createElement(React.Fragment, { key: row.id }, control(row))) });
  const firstControl = nodes(overridesTree).find(node => node.props['aria-label'] === 'Include expense freight-a');
  const secondControl = nodes(overridesTree).find(node => node.props['aria-label'] === 'Include expense freight-b');
  assert.equal(firstControl.props.value, 'include');
  assert.equal(secondControl.props.value, 'default');
  assert.equal(secondControl.props.disabled, false);
  assert.deepEqual(firstControl.props.children.filter(Boolean).map(option => option.props.value), ['default', 'include', 'exclude']);
  console.log('PASS eligible freight rows expose their own override and default independently of the category');
  const fee = { ...ktc, category: 'professional_fees', id: 'fee', sourceType: 'vendor_bill' };
  const applied = { ...fee, id: 'applied', sourceType: 'rtm_payment_explanation', included: false,
    report_contribution_cents: 0, status: 'payment_explanation', wire_id: 'rtm-wire', reduces_professional_fees: true };
  const covered = { ...fee, id: 'covered', included: false, status: 'rtm_funded_bill',
    rtm_covered_fee_cents: 44100, report_contribution_cents: 0 };
  const excluded = { ...fee, id: 'excluded', included: false, status: 'disputed_bill', report_contribution_cents: 0 };
  const feeGroups = [];
  const feeTree = component.default({ ...tree.props, view: 'profitability', active: true, onBusyChange: () => {},
    report: { ...report, profitability: { expenseSelectionRows: [fee, applied, covered, excluded] } },
    renderRows: feeRows => { feeGroups.push(feeRows); return null; } });
  const disclosureTitles = nodes(feeTree).filter(node => node.type.name === 'ExpenseGroup').map(node => node.props.title.props.children[0]);
  assert(disclosureTitles.includes('Counted Professional Fees'));
  assert(disclosureTitles.includes('Covered by linked RTM bills'));
  assert(disclosureTitles.includes('Not counted as Professional Fees'));
  assert.deepEqual(feeGroups, [[fee], [applied, covered], [excluded]]);
  assert.equal(component.reviewTreatment(applied), 'Linked bill payment');
  assert.equal(component.reviewTreatment(covered), 'Covered within the linked RTM bill');
  console.log('PASS Professional Fees separates fees counted on their own, amounts covered within RTM bills and excluded expenses');
  console.log('6 expense selection UI checks passed. Browser fixture not executed.');
}
