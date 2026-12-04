import { createClient } from '@supabase/supabase-js';
import { authorizeBankVisibility, bankVisibilityJson, bankVisibilityErrorResponse, readBankJson } from '../../../../lib/bank-visibility';
import { reportingPeriodAction } from '../../../../lib/reporting-periods-server';
import { ReportingPeriodError } from '../../../../lib/reporting-periods';
import { reportReadRequest, readReportResponse } from '../../../../lib/profitability-cash-request';
import { POST as cashReport } from '../profitability-cash-flow/route';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 180;
export async function POST(request) {
  try {
    const access = await authorizeBankVisibility(request, createClient, process.env);
    if (!access.isVerifiedSuperAdmin) return bankVisibilityJson({ ok: false, error: 'Reporting freezes and their financial history are super-admin only.' }, 403);
    const body = await readBankJson(request);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const result = await reportingPeriodAction({ db: access.db, actor: access.authUserId, body, today,
      build: process.env.VERCEL_GIT_COMMIT_SHA,
      readReport: async period => (await readReportResponse(cashReport, reportReadRequest(request, '/api/accounting/profitability-cash-flow', {
        action: 'report', date_from: period.from, date_to: period.to, currency: 'USD',
        include_ktc: true, include_nexttrade: false, include_nexttrade_sales: false,
      }), 'Management report')).report });
    return bankVisibilityJson({ ok: true, ...result });
  } catch (error) {
    if (error instanceof ReportingPeriodError) return bankVisibilityJson({ ok: false, error: error.message }, error.status);
    return bankVisibilityErrorResponse(error);
  }
}
