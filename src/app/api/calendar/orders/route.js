// v55.83-ALV — the days of orders in my calendar (calendar-orders-server.js). US and Egypt come apart, each only when I may open its screen and
// switched it on. GET → { ready, us, egypt }. Reads only.
import { requireSignedIn, guardFail } from '../../../../lib/route-guards';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { canUseModule } from '../../../../lib/assistant-guard';
import { orderDays } from '../../../../lib/calendar-orders-server';

export var dynamic = 'force-dynamic';
export const revalidate = 0; // read anew every time: an order day that was changed shows at once
export const fetchCache = 'force-no-store';
export var maxDuration = 30;
var reply = function (data, status) { return Response.json(data, { status: status || 200, headers: { 'Cache-Control': 'private, no-store' } }); };

export async function GET(req) {
  var who = await requireSignedIn(req); if (who.error) { return guardFail(who); }
  try {
    var ctx = await loadUserPermissions(who.db, who.userId);
    if (!ctx || ctx.readError) { return reply({ ok: false, error: 'Your access could not be checked. Please try again.' }, 503); }
    if (!canUseModule(ctx, 'Calendar')) { return reply({ ok: false, error: 'The Calendar is switched off for you.' }, 403); }
    var r = await orderDays(who.db, String(who.userId).toLowerCase(), ctx, Date.now()); return reply(r, r.ok ? 200 : 503);
  } catch (err) { return reply({ ok: false, error: 'The days of the orders could not be read. Please try again.' }, 503); }
}
