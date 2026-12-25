import { createHash } from 'crypto';

// Keep the original one-line key for occurrence one so both import actions
// contend on the same unique transaction ID, even on a retry or re-upload.
export function statementImportRecord(plan, account, connection, row, actor, occurrence = 1) {
  const amount = Math.round(row.amount_abs * 100) * (row.direction === 'out' ? -1 : 1);
  const parts = ['statement-line', plan.company, plan.accountKey, 'USD', row.date, row.direction, amount];
  if (occurrence > 1) parts.push(occurrence);
  const id = 'manual-' + createHash('sha256').update(parts.join('|')).digest('hex');
  return { connection_id: account.connection_id, account_id: plan.target, business_id: connection.business_id || null,
    wave_business_id: plan.company, bank_source: '[PDF] ' + (connection.institution_name || 'statement'), plaid_transaction_id: id,
    date: row.date, posted_date: row.date, amount: row.direction === 'out' ? row.amount_abs : -row.amount_abs,
    amount_abs: row.amount_abs, direction: row.direction, iso_currency: 'USD', name: row.name, category: '',
    channel: 'statement_import', pending: false, raw: { source: 'pdf_statement_import', imported_by: actor,
      imported_at: new Date().toISOString(), statement_line: plan.evidence } };
}

export function statementGroupRecords(plan, account, connection, actor) {
  return plan.groups.flatMap(g => Array.from({ length: g.missing }, (_, i) => {
    const occurrence = g.ids.length + i + 1;
    const evidence = { ...plan.evidence, occurrence, statement_count: g.count, existing_ids: g.ids };
    return statementImportRecord({ ...plan, evidence }, account, connection,
      { date: g.date, direction: g.amount > 0 ? 'in' : 'out', amount_abs: Math.abs(g.amount) / 100, name: g.text },
      actor, occurrence);
  }));
}
