import { privateScope, isPrivateRow } from './private-accounts-server';
import { windowFloorFor } from './visibility-window-server';

function failed(status, error, outcome) {
  return { status, body: { ok: false, error, outcome } };
}

// db is already permission-checked and payroll-filtered by bank-write.
export async function requestRemainderCredit(db, actor, input, ctx) {
  const { request_id: request, bank_transaction_id: deposit, customer_id: customer } = input;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const amount = input.amount == null || input.amount === '' ? null : String(input.amount);
  if (![request, deposit, customer].every(id => typeof id === 'string' && uuid.test(id)) ||
      amount !== null && (!/^\d{1,12}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0)) {
    return failed(400, 'Refresh Bank Review and enter a positive amount in dollars and cents.', 'invalid');
  }
  const access = await privateScope(db, actor);
  const window = await windowFloorFor(db, ctx);
  if (access.error || window.error) return failed(503, 'Account access could not be checked.', 'unconfirmed');
  const row = await db.from('bank_transactions').select('id,account_id,posted_date,date').eq('id', deposit).maybeSingle();
  if (row.error) return failed(503, 'The deposit could not be checked.', 'unconfirmed');
  if (!row.data?.account_id || isPrivateRow(row.data, access) ||
      window.floor && (row.data.posted_date || row.data.date || '') < window.floor) {
    return failed(404, 'Deposit unavailable in your accounts or reporting period.', 'restricted');
  }
  const unconfirmed = () => failed(503, 'The credit outcome is unconfirmed. Check this same request in Bank Review before starting another.', 'unconfirmed');
  try {
    const result = await db.rpc('hub_remainder_to_credit', {
      p_request: request, p_actor: actor, p_tx: deposit, p_customer: customer, p_amount: amount,
      p_account: row.data.account_id, p_floor: window.floor || null, p_check_only: input.check_only === true
    });
    if (result?.error?.code === 'P0001') return failed(409, result.error.message, 'rejected');
    if (['PGRST202','42883'].includes(result?.error?.code)) {
      return failed(503, 'The bank-credit database update is required before a request can be checked or saved.', 'unconfirmed');
    }
    if (result?.error || result?.data?.ok !== true ||
        (result.data.recorded !== false && !result.data.credit_id)) return unconfirmed();
    return { status: 200, body: result.data };
  } catch (_) { return unconfirmed(); }
}
