import { NextResponse } from 'next/server';
import { readState, stateSecret } from '../../../../lib/gmail-oauth-state';
// Closed 5 Dec 2026 (Max: "Yes, close them now") — opens Google's consent screen only for a SIGNED state that the signed-in screen got
// from POST /api/gmail/connect-start (15 minutes); a user id typed into the address is no longer accepted.

// GET /api/gmail/connect — redirects user to Google OAuth consent screen
export async function GET(request) {
  try {
    var clientId = process.env.GOOGLE_CLIENT_ID;
    var redirectUri = process.env.GOOGLE_REDIRECT_URI;
    if (!clientId || !redirectUri) {
      return NextResponse.json({ error: 'Gmail not configured. Set GOOGLE_CLIENT_ID and GOOGLE_REDIRECT_URI in Vercel env vars.' }, { status: 500 });
    }

    // The signed state from /api/gmail/connect-start — checked here and again in the callback
    var url = new URL(request.url);
    var state = url.searchParams.get('state') || '';
    if (!readState(state, stateSecret(process.env), Date.now())) {
      return NextResponse.json({ error: 'This Gmail connect link is not valid or has expired. Open Settings → Communications and press Connect Gmail again.' }, { status: 403 });
    }

    var scopes = [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.modify'
    ].join(' ');

    var authUrl = 'https://accounts.google.com/o/oauth2/v2/auth'
      + '?client_id=' + encodeURIComponent(clientId)
      + '&redirect_uri=' + encodeURIComponent(redirectUri)
      + '&response_type=code'
      + '&scope=' + encodeURIComponent(scopes)
      + '&access_type=offline'
      + '&prompt=consent'
      + '&state=' + encodeURIComponent(state);

    return NextResponse.redirect(authUrl);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
