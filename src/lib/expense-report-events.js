export const KTC_EXPENSES_CHANGED = 'nt-ktc-expenses-changed';

export function notifyKtcExpensesChanged(date, billId, wireChanged = false) {
  window.dispatchEvent(new CustomEvent(KTC_EXPENSES_CHANGED, { detail: { date, billId, wireChanged } }));
}
