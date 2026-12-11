import { taxPackIdentity } from './tax-pack-identity';
import { userHasPermission } from './server-permissions';
import { windowFloorFor } from './visibility-window-server';
import { BANK_COMPANY_IDS } from './tax-pack-server';
import { monthPeriod, statementToday, validMonth } from './monthly-bank-statement';

const deny = (error, status) => ({ ok: false, error, status });
export async function monthlyStatementScope(who, company, month, { needView = true, write = false, today = statementToday() } = {}) {
  if (!Object.hasOwn(BANK_COMPANY_IDS, company) || !who.companies?.includes(company)) return deny('This company is outside your Tax Pack access.', 403);
  if (!validMonth(month) || month > today.slice(0, 7)) return deny('Choose an available statement month.', 400);
  const canView = who.payroll === true;
  const canReview = canView && (who.superAdmin === true || userHasPermission(who.ctx, 'accountant.statements.' + company));
  if (needView && !canView) return deny('Full statements require Tax Pack payroll access.', 403);
  if (write && !canReview) return deny('Statement edits require Reconcile monthly statements for this company.', 403);
  const monthStart = monthPeriod(month).from;
  if (!who.superAdmin) {
    const window = await windowFloorFor(who.db, who.ctx);
    if (window.error) return deny('Statement access could not be verified.', 503);
    if (window.floor && monthStart < window.floor) return deny('This full month is outside your bank history access.', 403);
  }
  return { ok: true, db: who.db, actor: who.profileId, companyId: BANK_COMPANY_IDS[company], monthStart,
    privateAll: who.privateAll === true, canView, canReview };
}

export async function authorizeMonthlyStatementAccount(req, { company, month, accountId, write = false }) {
  const who = await taxPackIdentity(req);
  if (who.error) return deny(who.error, who.status);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(accountId || '')) return deny('Choose a bank account.', 400);
  const scope = await monthlyStatementScope(who, company, month, { write });
  if (!scope.ok) return scope;
  const result = await scope.db.rpc('monthly_bank_accounts', { p_company: scope.companyId, p_month: scope.monthStart,
    p_private: scope.privateAll, p_account: accountId });
  if (result.error || !Array.isArray(result.data)) return deny('Statement access could not be verified.', 503);
  if (result.data.length !== 1 || result.data[0].id !== accountId) return deny('That account is outside your access for this month.', 403);
  return { ...scope, accountId };
}
