export const ACTIVITY_TASKS = {
  bill_flags: 'bills',
  bill_validate: 'bills',
  bill_ready: 'wires',
  wire_fix: 'wires',
  transfer_unused: 'wires',
  wire_sign: 'wires',
  wire_send: 'wires',
  wire_bank: 'wires',
  wire_proof: 'wires',
  supplier_costs_missing: 'costs',
  shipment_costs_missing: 'costs',
};

export function feedWork(item) {
  const task = item.key.split(':', 1)[0];
  return Object.hasOwn(ACTIVITY_TASKS, task) && item.target?.id
    ? { task, record: String(item.target.id) } : undefined;
}

export function feedActivity(origin, task, record, title, change, completed, restricted = false) {
  if (!Object.hasOwn(ACTIVITY_TASKS, task) || origin?.task !== task || !record || origin.record !== String(record)) return undefined;
  return { task, title: String(title).slice(0, 240), change, outcome: completed ? 'completed' : 'updated', restricted: !!restricted };
}
