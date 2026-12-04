// Profit ladder (Max 4 Dec 2026): one block at the top of Profitability that walks every
// number from sales to profit, so each step can be followed by eye.
// DISPLAY ONLY. Every amount is read from the report totals that profitability-cash-flow.js
// already returns. The only arithmetic here is the subtraction that shows a cost the engine
// already took away (product cost = products after CNF shipping - product profit; transport
// costs = shipping charged - transport profit; NextTrade sales still without a cost =
// NextTrade sales - known NT cost - known NT profit). Nothing here feeds back into a total.
//
// Each step reads either all FULL values or all KNOWN-SO-FAR values, the same way the engine
// builds its known subtotals, so a step adds up on screen. If it still does not add up (some
// orders miss one figure but not another) the step says so instead of hiding it.

const isNum = value => typeof value === 'number' && Number.isFinite(value);

// Full value when the engine produced one; otherwise its known subtotal, marked as partial.
function pick(totals, metric, useKnown) {
  const full = totals?.[metric];
  const known = totals?.['known_' + metric];
  if (!useKnown && isNum(full)) return { value: full, partial: false };
  if (isNum(known)) return { value: known, partial: !isNum(full) || useKnown && known !== full };
  if (isNum(full)) return { value: full, partial: false };
  return { value: null, partial: false, missing: full === undefined && known === undefined ? 'not_supplied' : 'not_available' };
}

function line(key, label, sign, read, extra = {}) {
  return { key, label, sign, value: read.value, partial: read.partial, missing: read.missing || null, ...extra };
}

function finish(step) {
  const parts = step.lines.filter(entry => entry.sign !== 0);
  const known = parts.every(entry => isNum(entry.value)) && isNum(step.result.value);
  const total = parts.reduce((acc, entry) => acc + (isNum(entry.value) ? entry.sign * entry.value : 0), 0);
  step.adds_up = known ? total === step.result.value : null;
  step.partial = step.result.partial || step.lines.some(entry => entry.partial);
  return step;
}

// A step is shown in "known so far" mode when its result has no full value.
function knownMode(totals, metric) { return !isNum(totals?.[metric]); }

// Same guard as MetricValue in ProfitabilityCashFlowTab: an older report that has NextTrade sales but no
// NextTrade cost totals cannot certify its combined totals, so only their known subtotals are shown.
function certified(totals) {
  const ntMetricsMissing = Number.isSafeInteger(totals.nexttrade_sales_cents) && totals.nexttrade_sales_cents !== 0
    && (totals.nexttrade_product_cost_cents === undefined || totals.nexttrade_order_profit_cents === undefined);
  if (!ntMetricsMissing) return totals;
  return { ...totals, shipment_profit_cents: null, shipment_cost_cents: null, operating_result_cents: null };
}

export function buildProfitLadder(rawTotals, options = {}) {
  if (!rawTotals || typeof rawTotals !== 'object') return null;
  const totals = certified(rawTotals);
  const ntIncluded = options.include_nexttrade_sales === true;
  const ntExpensesIncluded = options.include_nexttrade === true;
  const steps = [];

  // 1. Sales
  {
    const k = knownMode(totals, 'total_sales_cents');
    const lines = [
      line('goods_revenue_cents', 'Goods sales (KTC)', 1, pick(totals, 'goods_revenue_cents', k)),
      line('transport_revenue_cents', 'Shipping charged (KTC)', 1, pick(totals, 'transport_revenue_cents', k)),
    ];
    const ntSales = pick(totals, 'nexttrade_sales_cents', k);
    if (ntIncluded || isNum(ntSales.value) && ntSales.value !== 0) lines.push(line('nexttrade_sales_cents', 'NextTrade sales', 1, ntSales));
    steps.push(finish({ key: 'sales', title: '1. Sales', lines,
      result: line('total_sales_cents', 'Total sales', 0, pick(totals, 'total_sales_cents', k)),
      note: ntIncluded ? null : 'NextTrade sales are not included. Tick "Include NextTrade sales" above to add them.' }));
  }

  // 2. KTC goods. The shipping cost inside CNF prices is a cost of the goods, counted once here.
  {
    const k = knownMode(totals, 'goods_profit_cents') || knownMode(totals, 'product_net_revenue_cents');
    const goods = pick(totals, 'goods_revenue_cents', k);
    const cnf = pick(totals, 'cnf_shipping_cost_cents', k);
    const net = pick(totals, 'product_net_revenue_cents', k);
    const profit = pick(totals, 'goods_profit_cents', k);
    const productCost = !k && isNum(net.value) && isNum(profit.value) ? { value: net.value - profit.value, partial: false }
      : { value: null, partial: false, missing: 'incomplete' };
    steps.push(finish({ key: 'goods', title: '2. KTC goods', lines: [
      line('goods_revenue_cents', 'Goods sales', 1, goods),
      line('cnf_shipping_cost_cents', 'Shipping cost inside CNF prices', -1, cnf),
      line('product_net_revenue_cents', 'Products after CNF shipping', 0, net, { subtotal: true }),
      line('goods_profit_cents', 'Product cost (goods, commission, inbound, brokerage, bond)', -1, productCost, { derived: true, open: 'goods_profit_cents' }),
    ], result: line('goods_profit_cents', 'Product profit', 0, profit),
    note: 'The shipping cost inside CNF prices is taken away here, once. It is not in transport costs and not in operating expenses.' }));
    // The visible sum is goods - CNF - product cost; product cost is net - profit, so check goods - CNF = net too.
    const last = steps[steps.length - 1];
    if (last.adds_up !== null && isNum(goods.value) && isNum(cnf.value) && isNum(net.value)) last.adds_up = last.adds_up && goods.value - cnf.value === net.value;
  }

  // 3. KTC transport
  {
    const k = knownMode(totals, 'transport_profit_cents');
    const charged = pick(totals, 'transport_revenue_cents', k);
    const profit = pick(totals, 'transport_profit_cents', k);
    const costs = !k && isNum(charged.value) && isNum(profit.value) ? { value: charged.value - profit.value, partial: false }
      : { value: null, partial: false, missing: 'incomplete' };
    steps.push(finish({ key: 'transport', title: '3. KTC transport', lines: [
      line('transport_revenue_cents', 'Shipping charged', 1, charged),
      line('transport_profit_cents', 'Transport costs (freight and trucking billed separately)', -1, costs, { derived: true, open: 'transport_profit_cents' }),
    ], result: line('transport_profit_cents', 'Transport profit', 0, profit) }));
  }

  // 4. KTC order profit, always shown, even when NextTrade costs are incomplete.
  {
    const k = knownMode(totals, 'ktc_order_profit_cents');
    const gk = k || knownMode(totals, 'goods_profit_cents') || knownMode(totals, 'transport_profit_cents');
    steps.push(finish({ key: 'ktc', title: '4. KTC order profit', lines: [
      line('goods_profit_cents', 'Product profit', 1, pick(totals, 'goods_profit_cents', gk)),
      line('transport_profit_cents', 'Transport profit', 1, pick(totals, 'transport_profit_cents', gk)),
    ], result: line('ktc_order_profit_cents', 'KTC order profit', 0, pick(totals, 'ktc_order_profit_cents', k), { open: 'shipment_profit_cents' }) }));
  }

  // 5. NextTrade
  let ntPending = null;
  if (ntIncluded) {
    const k = knownMode(totals, 'nexttrade_order_profit_cents');
    const sales = pick(totals, 'nexttrade_sales_cents', k);
    const cost = pick(totals, 'nexttrade_product_cost_cents', k);
    const profit = pick(totals, 'nexttrade_order_profit_cents', k);
    const lines = [line('nexttrade_sales_cents', 'NextTrade sales', 1, sales)];
    if (k && isNum(sales.value) && isNum(cost.value) && isNum(profit.value)) {
      ntPending = sales.value - cost.value - profit.value;
      if (ntPending !== 0) lines.push(line('nexttrade_sales_cents', 'NextTrade sales still without a product cost (left out until a cost is set)', -1, { value: ntPending, partial: false }, { derived: true, pending: true, open: 'nexttrade_product_cost_cents' }));
    }
    lines.push(line('nexttrade_product_cost_cents', 'NextTrade product cost', -1, cost));
    steps.push(finish({ key: 'nexttrade', title: '5. NextTrade', lines,
      result: line('nexttrade_order_profit_cents', 'NextTrade order profit', 0, profit) }));
  }

  // 6. Total order profit (KTC + NextTrade)
  {
    const k = knownMode(totals, 'shipment_profit_cents');
    const lines = [line('ktc_order_profit_cents', 'KTC order profit', 1, pick(totals, 'ktc_order_profit_cents', k), { open: 'shipment_profit_cents' })];
    if (ntIncluded) lines.push(line('nexttrade_order_profit_cents', 'NextTrade order profit', 1, pick(totals, 'nexttrade_order_profit_cents', k)));
    steps.push(finish({ key: 'orders', title: ntIncluded ? '6. Total order profit (KTC + NextTrade)' : '6. Total order profit', lines,
      result: line('shipment_profit_cents', 'Total order profit', 0, pick(totals, 'shipment_profit_cents', k)) }));
  }

  // 7. Overhead -> internal operating result
  {
    const k = knownMode(totals, 'operating_result_cents');
    const lines = [
      line('shipment_profit_cents', 'Total order profit', 1, pick(totals, 'shipment_profit_cents', k)),
      line('operating_expenses_cents', 'KTC operating expenses', -1, pick(totals, 'operating_expenses_cents', k)),
    ];
    const ntExpenses = pick(totals, 'nexttrade_expenses_cents', k);
    if (ntExpensesIncluded || isNum(ntExpenses.value) && ntExpenses.value !== 0) lines.push(line('nexttrade_expenses_cents', 'NextTrade expenses', -1, ntExpenses));
    steps.push(finish({ key: 'operating', title: '7. Overhead and internal operating result', lines,
      result: line('operating_result_cents', 'Internal operating result', 0, pick(totals, 'operating_result_cents', k)) }));
  }

  return { steps, nexttrade_pending_sales_cents: ntPending, nexttrade_included: ntIncluded };
}
