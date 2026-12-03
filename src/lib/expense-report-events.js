export const KTC_EXPENSES_CHANGED = 'nt-ktc-expenses-changed';
export const NEXTRADE_COST_UNITS_CHANGED = 'nt-nextrade-cost-units-changed';

export function notifyKtcExpensesChanged(date, billId, wireChanged = false) {
  window.dispatchEvent(new CustomEvent(KTC_EXPENSES_CHANGED, { detail: { date, billId, wireChanged } }));
}
