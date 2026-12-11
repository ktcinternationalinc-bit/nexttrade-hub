// Profitability → In & out (stock) (Max 9 Dec 2026): per month since June 1 2026 — bought on supplier bills, scanned in at the NT
// warehouse, sold on invoices, shipped out of the warehouse, what is left, what it is worth at the average selling price (after the
// CNF shipping we pay), what we paid for it and the possible future profit. READ-ONLY: it writes nothing anywhere.
// Permissions: "Open Profitability" (pnl.view); prices / worth need the sales & revenue switch; future profit also needs
// "P&L: See profit & margin". Employees see only their history window. Payroll bills follow the Profitability rule.
// SWC-safe: var + string concatenation only.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { assertPermission, userHasPermission } from '../../../../lib/server-permissions';
import { privateScope } from '../../../../lib/private-accounts-server';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { payrollBillScope, payrollFilteredDb, pnlAccess } from '../../../../lib/payroll-bills';
import { revenueScope } from '../../../../lib/revenue-visibility';
import { MARGIN_PERMISSION } from '../../../../lib/margin-visibility';
import { stockInOutReport } from '../../../../lib/stock-in-out-server';
import { stripStockMoney } from '../../../../lib/stock-in-out';
import { stripBoardMoney } from '../../../../lib/stock-by-product';

export const maxDuration = 300;
var API_BUILD_MARKER = 'stock-in-out-v2-by-product';

function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY); }
function bad(msg, status) { return NextResponse.json({ ok: false, error: msg, api_build_marker: API_BUILD_MARKER }, { status: status || 400 }); }

export async function POST(req) {
  var db = admin();
  try {
    var body = {}; try { body = await req.json(); } catch (eB) { body = {}; }
    var who = await verifiedCaller(req, body, createClient);
    if (who.error) { return bad(who.error, who.status); }
    var userId = who.userId;
    var pv = await assertPermission(db, userId, 'pnl.view', req);
    if (!pv || pv.ok !== true) { return bad('Ask your super admin to turn on Open Profitability in Settings → Banking & Accounting Access.', 403); }
    var pay = await payrollBillScope(db, userId); if (pay.error) { return bad(pay.error, pay.status || 503); }
    var pnlOk = pay.isSuper === true || await pnlAccess(db, userId, req);
    var billsDb = payrollFilteredDb(db, pay);
    var readDb = pnlOk ? db : billsDb;
    var vwin = await windowFloorFor(db, pv.ctx); if (vwin.error) { return bad(vwin.error, 503); }
    var rs = await revenueScope(db, userId); if (rs.error) { return bad(rs.error, rs.status); }
    var mg = await assertPermission(db, userId, MARGIN_PERMISSION, req);
    var canReadPayments = userHasPermission(pv.ctx, 'accounting.view') &&
      userHasPermission(pv.ctx, 'accounting.view_totals') &&
      (userHasPermission(pv.ctx, 'bills.view') || userHasPermission(pv.ctx, 'bills.manage'));
    var out = await stockInOutReport(readDb, process.env, vwin.floor, {
      canReadPayments: canReadPayments,
      paymentDb: canReadPayments ? billsDb : null,
      privateAccounts: canReadPayments ? await privateScope(db, userId) : null
    });
    if (!out.ok) { return bad(out.error, out.status || 503); }
    var report = stripStockMoney(out.report, rs.canSee === true, !!(mg && mg.ok === true));
    if (report.by_product) { stripBoardMoney(report.by_product, rs.canSee === true, !!(mg && mg.ok === true)); }
    return NextResponse.json({ ok: true, report: report, api_build_marker: API_BUILD_MARKER });
  } catch (e) {
    return bad('The In & out report could not be built: ' + ((e && e.message) || 'unknown error') + '. Nothing was changed.', 500);
  }
}
