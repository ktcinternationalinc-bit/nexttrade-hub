// POST /api/gmail/connect-start (5 Dec 2026, Max: "Yes, close them now") — the signed-in screen asks for the address of the Google
// consent popup. Answers { ok, url } with a signed, 15-minute state for THIS person (see src/lib/gmail-oauth-state.js). SWC-safe.
import { NextResponse } from 'next/server';
import { requireSignedIn, guardFail } from '../../../../lib/route-guards';
import { signState, stateSecret } from '../../../../lib/gmail-oauth-state';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  var secret = stateSecret(process.env);
  if (!secret || !process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_REDIRECT_URI) {
    return NextResponse.json({ ok: false, error: 'Gmail is not configured on the server yet (Google keys missing).' }, { status: 500 });
  }
  var state = signState(who.authUserId, secret, Date.now());
  if (!state) { return NextResponse.json({ ok: false, error: 'Your sign-in could not be used to connect Gmail.' }, { status: 403 }); }
  return NextResponse.json({ ok: true, url: '/api/gmail/connect?state=' + encodeURIComponent(state) }, { headers: { 'Cache-Control': 'private, no-store' } });
}
