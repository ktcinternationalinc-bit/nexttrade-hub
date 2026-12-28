// v55.83-ALK — once a minute (vercel.json): an alert 15 minutes before a meeting, to everybody invited (meeting-soon-server.js).
// Only the timer may call it: a person's screen never rings anybody.
import { isCronCall } from '../../../../lib/route-guards';
import { createNoStoreClient } from '../../../../lib/no-store-db';
import { ringMeetingsSoon } from '../../../../lib/meeting-soon-server';
import { askAgain } from '../../../../lib/calendar-ask-server'; // v55.83-ALU: one reminder, a day before, to somebody who did not answer

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';
export const maxDuration = 60;

var reply = function (data, status) { return Response.json(data, { status: status || 200, headers: { 'Cache-Control': 'private, no-store' } }); };

export async function GET(req) {
  var env = process.env;
  if (!isCronCall(req, env)) return reply({ ok: false }, 401);
  if (env.VERCEL_ENV !== 'production') return reply({ ok: false }, 403); // a trial copy of the Hub rings nobody
  if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.NEXT_PUBLIC_SUPABASE_URL) return reply({ ok: false }, 503);
  var db = createNoStoreClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  var now = Date.now(); var r = await ringMeetingsSoon(db, env, now); // first what cannot wait
  var a = await askAgain(db, env, now); r.asked = a.people || 0;
  return reply(r, r.ok ? 200 : 503);
}
