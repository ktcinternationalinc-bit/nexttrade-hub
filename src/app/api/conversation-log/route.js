// =====================================================================
// /api/conversation-log — GET endpoint for cross-device chat continuity
// =====================================================================
// v55.81 QA-16 (Max May 9 2026)
//
// Returns the user's saved conversation tail (up to 80 messages) for
// each persona. The browser merges this with its localStorage cache on
// dashboard mount so a user opening the dashboard on a fresh device
// still sees their history with Nadia / Jenna / Sara.
//
// Security: validates the supabase session and ensures the requested
// userId matches the authenticated user. A user cannot pull anyone
// else's conversation log.
//
// SWC/Vercel constraint reminder: var only, string concat (no template
// literals), no let/const inside the body.
// =====================================================================

import { createNoStoreClient as createClient } from '../../../lib/no-store-db'; // v55.83-YY — every read fresh (no Data Cache)
import { requireUser } from '../../../lib/phone-auth';
import { requireSignedIn, sameCaller, guardFail } from '../../../lib/route-guards';
// Closed 5 Dec 2026 (Max: "Yes, close them now") — no session = 401 (the soft mode is gone); the userId asked for must be the
// signed-in person (their Hub user id or their sign-in id).
export const dynamic = 'force-dynamic';
// v55.83-YY — this GET-only route never keeps its reads in Next's Data Cache (it would otherwise keep them forever, across deployments)
export const revalidate = 0;
export const fetchCache = 'force-no-store';

var supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

export async function GET(request) {
  var who = await requireSignedIn(request);
  if (who.error) { return guardFail(who); }
  try {
    var url = new URL(request.url);
    var requestedUserId = url.searchParams.get('userId');
    if (!requestedUserId) {
      return Response.json({ error: 'Missing userId' }, { status: 400 });
    }

    // Authenticate + verify the requestedUserId matches the session.
    // Soft-mode during rollout — same pattern as /api/ask.
    try {
      var auth = await requireUser(request);
      if (auth && auth.user) {
        if (auth.user.id !== requestedUserId && !sameCaller(who, requestedUserId)) {
          console.warn('[conversation-log] userId mismatch: session=' + auth.user.id + ' requested=' + requestedUserId);
          return Response.json({ error: 'forbidden' }, { status: 403 });
        }
      }
      if (auth && auth.fenced) { return Response.json({ error: auth.error }, { status: auth.status || 403 }); } // Tax pack accountant: refused (Max 5 Dec)
      if (!auth || !auth.user) { return Response.json({ error: 'Sign in again.' }, { status: 401 }); }
    } catch (e) {
      console.warn('[conversation-log] auth check threw, refusing:', e && e.message);
      return Response.json({ error: 'Sign in again.' }, { status: 401 });
    }

    var rows = await supabase.from('conversation_logs')
      .select('persona, messages, message_count, last_persisted_at')
      .eq('user_id', requestedUserId);

    var byPersona = { nadia: [], jenna: [], sara: [] };
    if (rows && rows.data) {
      for (var i = 0; i < rows.data.length; i++) {
        var row = rows.data[i];
        if (row.persona === 'nadia' || row.persona === 'jenna' || row.persona === 'sara') {
          byPersona[row.persona] = Array.isArray(row.messages) ? row.messages : [];
        }
      }
    }

    return Response.json({ byPersona: byPersona });
  } catch (e) {
    console.warn('[conversation-log] GET threw:', e && e.message);
    return Response.json({ error: 'internal' }, { status: 500 });
  }
}
