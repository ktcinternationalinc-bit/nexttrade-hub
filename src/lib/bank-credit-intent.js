// Retain one unresolved instruction per user/deposit across a reload. Recording
// the intent before sending makes a lost reply safely retryable with the same ID.
function key(user, deposit) { return 'bank-credit-request:' + user + ':' + deposit; }

export function pendingCredit(storage, user, deposit) {
  const raw = storage.getItem(key(user, deposit));
  return raw === null ? null : JSON.parse(raw);
}

export function beginCredit(storage, user, deposit, customer, amount) {
  const prior = pendingCredit(storage, user, deposit);
  if (prior) return prior;
  const instruction = { request_id: crypto.randomUUID(), bank_transaction_id: deposit, customer_id: customer, amount };
  storage.setItem(key(user, deposit), JSON.stringify(instruction));
  return instruction;
}

export function finishCredit(storage, user, instruction) {
  const previous = pendingCredit(storage, user, instruction.bank_transaction_id);
  if (previous?.request_id === instruction.request_id) storage.removeItem(key(user, instruction.bank_transaction_id));
}
