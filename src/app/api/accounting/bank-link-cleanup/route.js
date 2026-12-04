// /api/accounting/bank-link-cleanup — v55.83-ABM (Max, 3 Dec).
// "If I want to delete duplicate bank [links] it should tell me which links do not have any matching" + "Yes, move them".
//   action 'picture' — for every bank with more than one link to the same accounts: what each link holds (counts only), which
//                      link the Hub keeps, and what cleaning each duplicate would do.
//   action 'clean'   — remove ONE duplicate link: it is archived (history kept, nothing deleted) and every line kept on it is moved
//                      to the same account on the kept link. Two steps: the first call answers with what will happen and a
//                      confirmation; the second call, carrying that confirmation, does it. If anything changed in between,
//                      nothing is written.
// Who: "bank.connections" (the permission that already deletes bank links) or the super admin. Moving lines also needs sight of
// every line (payroll lines are restricted) — the same rule as moving a bank account to another company.
// The engine is lib/bank-link-cleanup.js. SWC-safe: var + string concat.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPermission } from '../../../../lib/server-permissions';
import { authorizeBankIdentity, bankSuperAdminIds, readBankJson, BankVisibilityError, bankVisibilityErrorResponse } from '../../../../lib/bank-visibility';
import { payrollBillScope } from '../../../../lib/payroll-bills';
import { loadPicture, publicPicture, cleanDuplicateLink } from '../../../../lib/bank-link-cleanup';

var API_BUILD_MARKER = 'v55.83-ABM-bank-link-cleanup';
export var maxDuration = 60;

function isUuid(s) { return typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s); }

export async function POST(req) {
  try {
    var access = await authorizeBankIdentity(req, createClient, process.env);
    var db = access.db;
    var body = await readBankJson(req);
    if (body.user_id && body.user_id !== access.profileId && body.user_id !== access.authUserId) {
      throw new BankVisibilityError('The requested user does not match your verified sign-in. Refresh and retry.', 403);
    }
    var by = access.profileId;
    var action = body.action || '';
    var company = typeof body.wave_business_id === 'string' && body.wave_business_id.trim() ? body.wave_business_id.trim() : null;
    var verifiedSuper = false;
    try { verifiedSuper = bankSuperAdminIds(process.env).includes(access.authUserId); } catch (eS) { verifiedSuper = false; }
    var gate = verifiedSuper ? { ok: true } : await assertPermission(db, by, 'bank.connections', req);
    if (!gate.ok) { return NextResponse.json({ ok: false, error: gate.error, api_build_marker: API_BUILD_MARKER }, { status: gate.status }); }

    if (action === 'picture') {
      var pic = await loadPicture(db, company);
      // 4 Dec (review a04ea90f) — say up front whether this person may press the button, instead of a 403 after they press it.
      // Read only; when the check itself cannot be read the button is shown as not available (never the other way round).
      var canClean = verifiedSuper;
      if (!canClean) {
        try { var payP = await payrollBillScope(db, by); canClean = !payP.error && payP.canSeeLines === true; } catch (eP) { canClean = false; }
      }
      return NextResponse.json(Object.assign({ ok: true, api_build_marker: API_BUILD_MARKER, can_clean: canClean,
        can_clean_note: canClean ? null : 'Removing a duplicate link moves every line on it, and some lines may be restricted, so it needs P&L access or the super admin.' }, publicPicture(pic)));
    }

    if (action === 'clean') {
      if (!isUuid(body.connection_id)) { return NextResponse.json({ ok: false, error: 'Pick the bank link.' }, { status: 400 }); }
      var pay = await payrollBillScope(db, by);
      if (pay.error) { return NextResponse.json({ ok: false, error: pay.error }, { status: pay.status }); }
      if (!verifiedSuper && pay.canSeeLines !== true) {
        return NextResponse.json({ ok: false, error: 'Cleaning a duplicate bank link moves every line on it, and some lines may be restricted. It needs P&L access or the super admin. Nothing was changed.', api_build_marker: API_BUILD_MARKER }, { status: 403 });
      }
      var res = await cleanDuplicateLink(db, body.connection_id, by, typeof body.confirmation === 'string' ? body.confirmation : null, company);
      if (!res.ok) { return NextResponse.json(Object.assign({ api_build_marker: API_BUILD_MARKER }, res), { status: res.status || 409 }); }
      return NextResponse.json(Object.assign({ api_build_marker: API_BUILD_MARKER }, res));
    }

    return NextResponse.json({ ok: false, error: 'Unknown action: ' + action, api_build_marker: API_BUILD_MARKER }, { status: 400 });
  } catch (e) {
    if (e instanceof BankVisibilityError) { return bankVisibilityErrorResponse(e); }
    return NextResponse.json({ ok: false, error: (e && e.message) || String(e), api_build_marker: API_BUILD_MARKER }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, api_build_marker: API_BUILD_MARKER, route: '/api/accounting/bank-link-cleanup', company_scoped: true });
}
