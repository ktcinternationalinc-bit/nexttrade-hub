// ============================================================
// /api/events/generate-occurrences
// Materializes future recurring-event occurrences into calendar_events.
// Idempotent — safe to call repeatedly (unique index enforces dedup).
//
// Two invocation modes:
//   GET  — cron (daily at 02:00 UTC per vercel.json). Generates for ALL series.
//   POST — targeted. Body: { series_id: '...' } → generate just that series.
//          Used by CalendarTab right after creating a recurring event so the
//          user sees the next few occurrences immediately without waiting for cron.
//
// Horizon: 180 days forward from today. This keeps the table bounded for
// "every day" series (180 rows max) while still filling a useful lookahead.
// ============================================================

import { createClient } from '@supabase/supabase-js';
import { fillSeries } from '../../../../lib/calendar-change-server';
import { requireSignedIn, isCronCall, guardFail } from '../../../../lib/route-guards';
// Closed 5 Dec 2026 (Max: "Yes, close them now") — GET = the nightly timer (CRON_SECRET) or a signed-in person; POST = a signed-in person.

var supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

// v55.83-ALM — the days of one repeating entry are worked out and written in calendar-change-server.js (fillSeries), the same way after a
// change and every night: counted from the first day of the entry, on the clock it was typed on, with all its people, place and link
// (attendees, description, location, join_link, all_day). An entry that was called off makes no new days, and people who left are not
// invited to new ones. One day once: the unique index (series_id, event_date) passes over a day that is there.
async function generateForSeries(seriesId) { return fillSeries(supabase, seriesId, Date.now(), false); }

async function runAllSeries() {
  var summary = { series_processed: 0, total_inserted: 0, errors: [] };
  var mastersRes = await supabase
    .from('calendar_events')
    .select('series_id')
    .eq('is_series_master', true)
    .not('recurring', 'is', null)
    .neq('recurring', 'none');
  if (mastersRes.error) {
    summary.errors.push('master fetch: ' + mastersRes.error.message);
    return summary;
  }
  var masters = mastersRes.data || [];
  for (var i = 0; i < masters.length; i++) {
    if (!masters[i].series_id) continue;
    var r = await generateForSeries(masters[i].series_id);
    summary.series_processed++;
    summary.total_inserted += r.inserted;
    if (r.error) summary.errors.push(masters[i].series_id + ': ' + r.error);
  }
  return summary;
}

export async function GET(req) {
  if (!isCronCall(req)) { var who = await requireSignedIn(req); if (who.error) { return guardFail(who); } }
  try {
    var summary = await runAllSeries();
    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 500 });
  }
}

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  try {
    var body = await req.json().catch(function() { return {}; });
    if (body && body.series_id) {
      var r = await generateForSeries(body.series_id);
      return new Response(JSON.stringify(r), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    // No series_id → run all
    var summary = await runAllSeries();
    return new Response(JSON.stringify(summary), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 500 });
  }
}
