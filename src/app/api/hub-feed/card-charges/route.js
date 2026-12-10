// Receipt reconciliation feed (Max 10 Dec 2026). GET /api/hub-feed/card-charges?masks=1111,2222&since=2026-11-01
// HUB -> WAREHOUSE. Called only by the NexTrade warehouse Receipt Reconciliation screen
// (Authorization: Bearer RECEIPT_FEED_TOKEN; no token set = switched off, 503). READ ONLY; credit cards only;
// lines the Hub marked as duplicates left out; date, amount, merchant, bank text and pending only.
// House rule for API routes: var + concat only.
import { createNoStoreClient as createClient } from '../../../../lib/no-store-db'; // v55.83-YY — every read fresh (no Data Cache)
import { tokenOk, parseQuery, loadCardCharges } from '../../../../lib/card-charge-feed';
export const dynamic = 'force-dynamic';
// v55.83-YY — this GET-only route never keeps its reads in Next's Data Cache
export const revalidate = 0;
export const fetchCache = 'force-no-store';

var FEED_HEADERS = { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', Vary: 'Authorization' };

function feedJson(body, status) {
  return Response.json(body, { status: status || 200, headers: FEED_HEADERS });
}

export async function GET(req) {
  var secret = process.env.RECEIPT_FEED_TOKEN || '';
  if (secret.length < 32) { return feedJson({ ok: false, error: 'The card feed is not switched on.' }, 503); }
  if (!tokenOk(req.headers.get('authorization'), secret)) { return feedJson({ ok: false, error: 'Not allowed.' }, 401); }
  var url = new URL(req.url);
  var today = new Date().toISOString().substring(0, 10);
  var q = parseQuery(url.searchParams.get('masks'), url.searchParams.get('since'), today);
  if (q.error) { return feedJson({ ok: false, error: q.error }, 400); }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) { return feedJson({ ok: false, error: 'Server database not configured.' }, 503); }
  try {
    var db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    var out = await loadCardCharges(db, q.masks, q.since);
    return feedJson({ ok: true, masks: q.masks, since: q.since, count: out.charges.length, truncated: out.truncated, charges: out.charges });
  } catch (e) {
    return feedJson({ ok: false, error: 'Could not read the card lines.' }, 500);
  }
}
