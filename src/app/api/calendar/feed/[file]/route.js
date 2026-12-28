// v55.83-ALV — the private link of the phone's own calendar (calendar-feed-server.js). Open on purpose: a calendar app cannot sign in. The long
// secret at the end of the address is the key, each person makes and switches off their own (api/calendar/mine). It only reads.
// Nothing of the address is ever written down here, not even when something goes wrong.
import { createNoStoreClient } from '../../../../../lib/no-store-db';
import { feedFor } from '../../../../../lib/calendar-feed-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';
export const maxDuration = 30;

var give = function (status, text, type) {
  return new Response(text, { status: status, headers: Object.assign({ 'Content-Type': (type || 'text/plain') + '; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }, status === 429 ? { 'Retry-After': '3600' } : {}) });
};

export async function GET(req, { params }) {
  try {
    var env = process.env; if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.NEXT_PUBLIC_SUPABASE_URL) { return give(404, 'Not found'); }
    var db = createNoStoreClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    var p = await params; var r = await feedFor(db, p && p.file, Date.now());
    return give(r.status, r.text, r.file ? 'text/calendar' : '');
  } catch (err) { return give(503, 'Please try again later'); }
}
