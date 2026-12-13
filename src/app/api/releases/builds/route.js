// 13 Dec 2026 (Max: "the change management on the hub for the NT warehouse system ... is just stale" — "Yes, build it").
// READ-ONLY and AUTHENTICATED: the warehouse build lists of the Change Schedule — On live now / Moved to live / Waiting on staging —
// read from each warehouse copy's own version history (GET /api/hub-feed/versions on that copy, secret token), with the
// snapshot file as a labelled fallback. Takes no caller input, writes nothing, returns no secrets. Same sign-in rule as /api/releases.
import { NextResponse } from 'next/server';
import { releaseDb } from '../../../../lib/release-db';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { readWarehouseBuilds } from '../../../../lib/warehouse-builds-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', 'Vary': 'Authorization' };
function admin() { return releaseDb(); }
function deny(msg, status) { return NextResponse.json({ ok: false, error: msg }, { status: status || 403, headers: HEADERS }); }

export async function GET(request) {
  var db = admin();
  var who = await verifiedCaller(request, {}, admin);
  if (who.error) { return deny(who.error, who.status || 401); }
  var ctx = await loadUserPermissions(db, who.userId);
  if (!ctx || !ctx.role || ctx.readError) { return deny('Your team access could not be verified.', 403); }
  try {
    var out = await readWarehouseBuilds(process.env);
    out.checkedAt = new Date().toISOString();
    return NextResponse.json(out, { headers: HEADERS });
  } catch (e) {
    return NextResponse.json({ ok: false, error: 'The warehouse build lists could not be worked out right now.' }, { status: 500, headers: HEADERS });
  }
}
