import { createHash } from 'node:crypto';

export const REPORTING_PERIOD_VERSION = 'ktc-management-freeze-v1';
export class ReportingPeriodError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function reportingMonth(month, today) {
  if (typeof month !== 'string' || !/^(20[2-9]\d)-(0[1-9]|1[0-2])$/.test(month)) throw new ReportingPeriodError('Choose a whole month from 2020 onward.');
  const from = month + '-01';
  const end = new Date(from + 'T00:00:00Z'); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
  const to = end.toISOString().slice(0, 10);
  if (to >= today) throw new ReportingPeriodError('Only a completed month can be frozen.');
  return { month, from, to };
}
export function canonicalPeriod(value) {
  return JSON.stringify(value, (_, item) => {
    if (typeof item === 'number' && !Number.isFinite(item)) throw new ReportingPeriodError('Invalid report amount.', 503);
    return item && !Array.isArray(item) && typeof item === 'object'
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item;
  });
}
export const periodHash = value => createHash('sha256').update(canonicalPeriod(value)).digest('hex');
export function reportingDocument(report, reconciliation, period) {
  if (!report || report.schemaVersion !== 1 || report.status === 'restricted' ||
      report.scope?.company !== 'KTC' || report.scope?.currency !== 'USD' || report.scope?.from !== period.from || report.scope?.to !== period.to ||
      report.scope.history_limited || report.scope.private_accounts_filtered || report.settings?.includeKtc !== true ||
      report.settings.includeNexttrade !== false || report.settings.includeNexttradeSales !== false ||
      !report.profitability?.totals || !Array.isArray(report.profitability.rows) || !report.cash?.totals || !Array.isArray(report.cash.rows) ||
      !Array.isArray(report.warnings) || !report.coverage || !Array.isArray(report.selection_preferences)) {
    throw new ReportingPeriodError('The full KTC/USD management report could not be verified. Nothing was frozen.', 503);
  }
  if (!reconciliation || typeof reconciliation.installed !== 'boolean' ||
      (reconciliation.installed && (reconciliation.date !== period.to || !Array.isArray(reconciliation.accounts)))) {
    throw new ReportingPeriodError('Month-end reconciliation evidence could not be read. Nothing was frozen.', 503);
  }
  // Preserve engine amounts, nulls, selections and evidence, without calculating another P&L.
  const savedReport = structuredClone(report);
  delete savedReport.generatedAt; delete savedReport.generated_at;
  const accounts = reconciliation.accounts || [];
  const gaps = ['historical_coverage_unverified', 'source_read_completeness_not_certified'];
  if (!reconciliation.installed) gaps.push('ledger_not_installed');
  if (!accounts.length) gaps.push('no_reconciliation_accounts');
  if (accounts.some(a => a.has_activity && (!a.reconciled || a.stale))) gaps.push('bank_reconciliation_incomplete');
  if (accounts.some(a => a.not_on_books?.count > 0)) gaps.push('unresolved_bank_posting_evidence');
  for (const warning of report.warnings) if (typeof warning?.code === 'string') gaps.push(warning.code);
  const document = { schema_version: 1, kind: 'management_reporting_freeze', version: REPORTING_PERIOD_VERSION,
    company: 'KTC', currency: 'USD', period, report: savedReport, reconciliation: structuredClone(reconciliation),
    assurance: { reconciled_close: false, tax_ready: false, original_estimate: false, history_complete: false,
      gaps: [...new Set(gaps)].sort(), statement: 'As-of management report only. Not reconciled books, a tax-ready close, or a lock on source financial records.' } };
  if (Buffer.byteLength(canonicalPeriod(document)) > 8_000_000) throw new ReportingPeriodError('This report is too large to freeze safely.', 413);
  return document;
}
export function verifyReportingEvent(event) {
  if (!event || !Number.isSafeInteger(event.revision) || !['freeze', 'reopen'].includes(event.action)) throw new ReportingPeriodError('Stored reporting history is invalid.', 503);
  if (event.action === 'freeze') {
    const d = event.document;
    if (!d || d.kind !== 'management_reporting_freeze' || d.company !== 'KTC' || d.currency !== 'USD' ||
        d.period?.month !== event.month || d.assurance?.reconciled_close !== false || d.assurance?.tax_ready !== false ||
        periodHash(d) !== event.content_hash) throw new ReportingPeriodError('Stored reporting evidence failed its integrity check.', 503);
    const stable = { ...d }; delete stable.capture_context;
    if (periodHash(stable) !== event.preview_hash) throw new ReportingPeriodError('Stored preview evidence failed its integrity check.', 503);
  }
  return event;
}
