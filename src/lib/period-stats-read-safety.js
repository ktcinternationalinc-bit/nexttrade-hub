// Request-local checks for the legacy USD report; other bill actions keep their readers.
const KEYS = {
  accounting_invoices: 'id', accounting_invoice_payments: 'id', accounting_customers: 'id',
  vendor_bills: 'id', vendor_bill_payments: 'id', vendor_bill_lines: 'id', vendor_credit_applications: 'id',
  bank_transactions: 'id', bank_transaction_splits: 'id', plaid_accounts: 'plaid_account_id',
  expense_categories: 'key', paid_through_parties: 'name', party_money_entries: 'id',
  party_opening_balances: 'id', party_reconciliations: 'id', wire_packages: 'id', wire_package_lines: 'id',
  company_bill_links: 'id', company_categories: 'key', company_category_map: 'category_key',
  nextrade_ktc_pnl_exclusions: 'transaction_id', nextrade_bill_category_splits: 'transaction_id',
  hub_nextrade_managed_sales_lines: 'id',
};
export const PERIOD_STATS_MAX_ROWS = 20000;

export function createPeriodStatsReadSafety(client) {
  let failure = null;
  const pages = new Map();
  function stop(reason, currency = false) {
    if (!failure) {
      failure = new Error(currency
        ? 'The USD report cannot include non-USD or unknown currency in its cash, bills or bill payments. No currency conversion was performed and no report totals were returned.'
        : 'The tax report source could not be read completely (' + reason + '). No report totals were returned.');
      failure.code = currency ? 'PERIOD_STATS_CURRENCY_UNSUPPORTED' : 'PERIOD_STATS_READ_INCOMPLETE';
      failure.status = currency ? 422 : 503;
    }
    return { data: null, error: { code: failure.code, message: failure.message }, count: null };
  }
  function query(target, table, state) {
    return new Proxy(target, { get(object, property) {
      if (property === 'then') return (resolve, reject) => {
        if (failure) return Promise.resolve(stop('previous incomplete read')).then(resolve, reject);
        const ordered = object.order(KEYS[table], { ascending: true });
        return Promise.resolve(ordered).then(result => {
          if (result?.error) return state.range?.[0] > 0 ? stop('source page read failed') : result;
          const rows = state.single ? (result?.data == null ? [] : [result.data]) : result?.data;
          const count = result?.count;
          if (!Array.isArray(rows) || !Number.isSafeInteger(count) || count < 0) return stop('missing rows or exact count');
          if (count > PERIOD_STATS_MAX_ROWS) return stop('source exceeds the 20,000-row report limit');
          const start = state.range?.[0] || 0;
          const expected = state.range ? Math.min(Math.max(count - start, 0), state.range[1] - start + 1) : count;
          if (rows.length !== expected) return stop('truncated source page');
          const identity = JSON.stringify([table, state.steps]);
          if (state.range) {
            if (start === 0) pages.set(identity, { count, next: 0, ids: new Set() });
            const prior = pages.get(identity);
            if (!prior || prior.count !== count || prior.next !== start) return stop('source changed during pagination');
            for (const row of rows) {
              const id = row?.[KEYS[table]];
              if (id == null || prior.ids.has(String(id))) return stop('missing or repeated page identity');
              prior.ids.add(String(id));
            }
            prior.next += rows.length;
          }
          if (state.cash && rows.some(row => row.pending !== true && row.review_status !== 'duplicate'
            && row.iso_currency !== 'USD')) return stop('cash currency', true);
          return result;
        }).then(resolve, reject);
      };
      const method = object[property];
      if (typeof method !== 'function') return method;
      return (...args) => {
        if (property === 'select') {
          let fields = args[0] || '*';
          state.cash = table === 'bank_transactions' && (fields === '*' || fields.split(',').some(field => field.trim() === 'amount_abs'));
          if (fields !== '*') {
            const extra = state.cash ? [KEYS[table], 'iso_currency', 'pending', 'review_status'] : [KEYS[table]];
            const selected = new Set(fields.split(',').map(field => field.trim()));
            fields += extra.filter(field => !selected.has(field)).map(field => ',' + field).join('');
          }
          args = [fields, { ...args[1], count: 'exact' }];
        }
        if (property === 'range') state.range = [args[0], args[1]];
        else if (property !== 'limit') state.steps.push([property, ...args]);
        if (property === 'single' || property === 'maybeSingle') state.single = true;
        return query(method.apply(object, args), table, state);
      };
    } });
  }
  const db = new Proxy(client, { get(target, property) {
    if (property === 'from') return table => {
      const builder = target.from(table);
      return KEYS[table] ? query(builder, table, { steps: [], cash: false, range: null }) : builder;
    };
    if (property === 'rpc') return (name, args, options) => name === 'hub_nextrade_managed_sales_lines'
      ? query(target.rpc(name, args, { ...options, count: 'exact' }), name, { steps: [['rpc', name, args]], cash: false, range: null })
      : target.rpc(name, args, options);
    const value = target[property];
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  function assertBillCurrencies(bills, payments, from, to) {
    const byId = new Map(bills.map(bill => [String(bill.id), bill]));
    const inPeriod = date => date && date >= from && date <= to;
    const badBill = bills.some(bill => bill.record_status === 'active' && inPeriod(bill.bill_date) && bill.currency !== 'USD');
    const badPayment = payments.some(payment => payment.voided !== true && inPeriod(payment.paid_date)
      && byId.get(String(payment.bill_id))?.currency !== 'USD');
    if (badBill || badPayment) { stop('bill or payment currency', true); throw failure; }
  }
  return { db, get failure() { return failure; }, assertBillCurrencies, assertComplete() { if (failure) throw failure; } };
}
