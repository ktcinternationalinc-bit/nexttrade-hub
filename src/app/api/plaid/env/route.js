import { NextResponse } from 'next/server';
import { requireSignedIn, guardFail } from '../../../../lib/route-guards';
// Closed 5 Dec 2026 (Max: "Yes, close them now") — a signed-in person only.
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

// v55.83-BU — lightweight status probe for the Bank tab. Reports which Plaid
// environment is active and whether the keys are present in Vercel, WITHOUT
// creating a link token or calling Plaid. Never returns the secret itself.
export async function GET(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  try {
    const env = process.env.PLAID_ENV || 'sandbox';
    const hasClientId = !!process.env.PLAID_CLIENT_ID;
    const hasSecret = !!process.env.PLAID_SECRET;
    return NextResponse.json({ env: env, hasClientId: hasClientId, hasSecret: hasSecret, hasKeys: hasClientId && hasSecret });
  } catch (e) {
    return NextResponse.json({ env: 'unknown', hasClientId: false, hasSecret: false, hasKeys: false, error: e.message }, { status: 500 });
  }
}
