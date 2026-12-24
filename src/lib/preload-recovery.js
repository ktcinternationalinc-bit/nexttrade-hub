// Merge only the editor's writable values. IDs and references always come from
// the latest draft. Treat related fields and the ordered item list atomically.
export function recoverPreload(base, local, saved) {
  const [head, items] = saved;
  const mine = [{ ...head }, items], theirs = [{ ...head }, items];
  const conflicts = [];
  const groups = [
    ['Customer', 'accounting_customer_id'],
    ['Dates', 'invoice_date', 'due_date'],
    ['Notes', 'notes'], ['Terms', 'terms'],
    ['Shipping', 'shipping_terms', 'shipping_cost_estimate', 'markup_override_note',
      'customer_does_trucking', 'customer_does_freight', 'customer_does_trucking_answered',
      'customer_does_freight_answered', 'trucking_cost_estimate', 'freight_cost_estimate'],
    ['Line items']
  ];
  for (const [label, ...keys] of groups) {
    const part = form => keys.length ? Object.fromEntries(keys.map(k => [k, form[0][k] ?? ''])) : form[1];
    // Form controls return strings, while a saved price can be a JSON number.
    // Compare decimal values without treating blank as zero or normalizing text.
    const canonical = (key, value) => {
      if (!['shipping_cost_estimate','freight_cost_estimate','trucking_cost_estimate','unit_price','quantity'].includes(key)) return value;
      const text = String(value ?? '').trim();
      return /^-?\d+(?:\.\d+)?$/.test(text) ? text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : value;
    };
    const [before, typed, latest] = [base, local, saved].map(form => JSON.stringify(part(form), canonical));
    if (typed === before || typed === latest) continue;
    const conflict = before !== latest;
    if (conflict) conflicts.push({ label, typed: part(local), latest: part(saved) });
    for (const target of conflict ? [mine] : [mine, theirs]) {
      if (!keys.length) target[1] = local[1];
      else for (const k of keys) target[0][k] = local[0][k];
    }
  }
  return { mine, theirs, conflicts };
}
