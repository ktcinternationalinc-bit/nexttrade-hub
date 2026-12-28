// ============================================================
// /api/nadia/watch
//
// Proactive intelligence — the AI watches the business in the background
// and writes ai_alerts rows for things you should know about.
//
// Two scanners run in parallel:
//   1. scanForAlerts() — original decision-engine alerts (overdue invoices,
//                        checks clearing soon, etc.)
//   2. buildBriefing() — Phase 2 priority engine. The top 3 items each
//                        run become candidate alerts if they aren't
//                        already in ai_alerts for today.
//
// Invocation:
//   GET  — cron (every 30 min per vercel.json)
//   POST — manual flush, optional body { user_id }
//
// Idempotency:
//   - ai_alerts has a unique index on (user, type, related_entity, day)
//     so re-running the scan in the same day never duplicates.
//   - upsert with ignoreDuplicates:true = "insert new only".
// ============================================================

import { createClient } from '@supabase/supabase-js';
import { scanForAlerts } from '../../../../lib/decision-engine';
import { loadUserPermissions, revenueSwitchedOff } from '../../../../lib/server-permissions'; // v55.83-XK
import { egyptAllowedCtx } from '../../../../lib/egypt-access'; // v55.83-AFJ
import * as briefingEngine from '../../../../lib/briefing-engine';
import { bothTimes, startOf } from '../../../../lib/meeting-clock'; // v55.83-ALK
import { isCronCall, requireSignedIn, sameCaller, guardFail } from '../../../../lib/route-guards';
// Closed 5 Dec 2026 (Max: "Yes, close them now") — GET = the Vercel cron only (Authorization: Bearer CRON_SECRET); POST (manual flush) = a signed-in
// person for THEMSELVES (the super admin: anyone, or every owner when no user_id is given).

var supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

// Load the user's view of the world (same data the greeter loads). Used
// by the briefing engine to compute their top 3 priorities.
async function loadUserBusinessContext(userId) {
  var today = new Date().toISOString().substring(0, 10);
  var results = await Promise.all([
    supabase.from('tickets').select('id, ticket_number, title, status, priority, due_date, assigned_to, created_at, updated_at').neq('status', 'Closed').limit(500),
    supabase.from('invoices').select('id, customer_name, customer_name_en, customer_id, invoice_date, total_collected, outstanding, order_number, invoice_number').limit(2000),
    supabase.from('checks').select('id, check_number, amount, status, due_date').eq('status', 'pending').limit(200),
    supabase.from('calendar_events').select('id, title, event_date, event_time, time_zone, all_day, assigned_to, description').is('cancelled_at', null).eq('event_date', today).limit(50),
    supabase.from('follow_ups').select('id, task, due_date, completed, customer_id, assigned_to').eq('completed', false).limit(200),
    supabase.from('customers').select('id, name, name_en').limit(500),
  ]);
  return {
    todayStr: today,
    nowMs: Date.now(),
    clock: { bothTimes: bothTimes, startOf: startOf }, // v55.83-ALK
    userId: userId,
    tickets: (results[0] && results[0].data) || [],
    invoices: (results[1] && results[1].data) || [],
    checks: (results[2] && results[2].data) || [],
    calendar_events: (results[3] && results[3].data) || [],
    follow_ups: (results[4] && results[4].data) || [],
    customers: (results[5] && results[5].data) || [],
  };
}

// Convert a briefing item into an ai_alerts row shape.
function briefingItemToAlert(item, userId) {
  return {
    target_user_id: userId,
    alert_type: 'briefing_' + (item.kind || 'generic'),
    severity: item.urgency === 'critical' ? 'critical' : item.urgency === 'high' ? 'high' : 'medium',
    subject: item.title,
    body: item.why,
    recommendation: item.action_label,
    related_entity_id: item.ref_id || null,
    // extras stored as JSON if the column exists — the db rejects keys it doesn't know about,
    // so only pack what we're sure exists
  };
}

async function runWatch(specificUserId) {
  var summary = { users_scanned: 0, alerts_written: 0, briefing_alerts_written: 0, errors: [] };

  // Find which users to scan. For cron with no body → all super_admins
  // (owners) get proactive alerts. For POST with user_id → just that user.
  var userIds = [];
  if (specificUserId) {
    userIds = [specificUserId];
  } else {
    try {
      var uRes = await supabase.from('users').select('id, role').eq('active', true);
      if (!uRes.error && uRes.data) {
        userIds = uRes.data
          .filter(function(u) { return u.role === 'super_admin' || u.role === 'admin'; })
          .map(function(u) { return u.id; });
      }
    } catch (e) { summary.errors.push('user lookup: ' + e.message); }
  }

  for (var i = 0; i < userIds.length; i++) {
    summary.users_scanned++;
    var uid = userIds[i];
    // v55.83-XK — the money alerts (customer balances, collections, overdue amounts) are never written for a person whose
    // "P&L: See sales & revenue" is off, nor when that cannot be checked (fail closed). The Gmail scan is not money and stays.
    var moneyOk = false;
    try { var ctxR = await loadUserPermissions(supabase, uid); moneyOk = !ctxR.readError && !revenueSwitchedOff(ctxR); } catch (eR) { moneyOk = false; }
    if (!moneyOk) { summary.revenue_skipped = (summary.revenue_skipped || 0) + 1; }
    // v55.83-AFJ (Max 9 Dec): Egypt invoices / checks / treasury only for the super admin or the Egypt Treasury permission (fail closed)
    var egyptOk = false;
    try { egyptOk = egyptAllowedCtx(ctxR); } catch (eE) { egyptOk = false; }
    if (!egyptOk) { summary.egypt_skipped = (summary.egypt_skipped || 0) + 1; }

    // SCAN 1 — original decision engine alerts
    if (moneyOk && egyptOk) try { // the decision engine reads only Egypt invoices / treasury / checks
      var alerts = await scanForAlerts(uid);
      if (alerts && alerts.length > 0) {
        var insRes = await supabase.from('ai_alerts')
          .upsert(alerts, {
            onConflict: 'target_user_id,alert_type,related_entity_id',
            ignoreDuplicates: true
          })
          .select('id');
        if (insRes.error) {
          summary.errors.push('scan-alerts upsert ' + uid + ': ' + insRes.error.message);
        } else {
          summary.alerts_written += (insRes.data && insRes.data.length) || 0;
        }
      }
    } catch (e) { summary.errors.push('scanForAlerts ' + uid + ': ' + e.message); }

    // SCAN 2 — Phase 2 briefing engine. Top 3 become alerts.
    if (moneyOk) try {
      var ctx = await loadUserBusinessContext(uid);
      if (!egyptOk) { ctx.invoices = []; ctx.checks = []; } // v55.83-AFJ: tickets / calendar / follow-ups stay; no Egypt money
      var briefing = briefingEngine.buildBriefing(ctx);
      if (briefing && briefing.top3 && briefing.top3.length > 0) {
        var briefingRows = briefing.top3.map(function(it) { return briefingItemToAlert(it, uid); });
        var bIns = await supabase.from('ai_alerts')
          .upsert(briefingRows, {
            onConflict: 'target_user_id,alert_type,related_entity_id',
            ignoreDuplicates: true
          })
          .select('id');
        if (bIns.error) {
          summary.errors.push('briefing upsert ' + uid + ': ' + bIns.error.message);
        } else {
          summary.briefing_alerts_written += (bIns.data && bIns.data.length) || 0;
        }
      }
    } catch (e) { summary.errors.push('briefing ' + uid + ': ' + e.message); }

    // v51.2 — SCAN 3: Gmail inbox monitor. Poll for unread messages and
    // create ai_alerts so Nadia can surface them in the next chat.
    // Best-effort: any failure is non-fatal (user may not have connected
    // Gmail, API may be down, etc.).
    try {
      var gmailAlerts = await scanGmailInbox(uid);
      if (gmailAlerts && gmailAlerts.length > 0) {
        var gIns = await supabase.from('ai_alerts')
          .upsert(gmailAlerts, {
            onConflict: 'target_user_id,alert_type,related_entity_id',
            ignoreDuplicates: true
          })
          .select('id');
        if (gIns.error) {
          summary.errors.push('gmail upsert ' + uid + ': ' + gIns.error.message);
        } else {
          summary.gmail_alerts_written = (summary.gmail_alerts_written || 0) + ((gIns.data && gIns.data.length) || 0);
        }
      }
    } catch (e) { summary.errors.push('gmail ' + uid + ': ' + e.message); }
  }
  return summary;
}

// v51.2 — Gmail inbox scan. Poll unread mail and generate alerts for
// messages from known customers/vendors. Cheap (one HTTP call per user
// who has connected Gmail). Skips users without tokens.
async function scanGmailInbox(userId) {
  var out = [];
  try {
    // Check if user has Gmail tokens stored.
    var tokRes = await supabase.from('user_integrations')
      .select('access_token, refresh_token')
      .eq('user_id', userId)
      .eq('provider', 'gmail')
      .maybeSingle();
    if (!tokRes || !tokRes.data || !tokRes.data.access_token) return out;

    // Pull unread from primary inbox, last ~20 messages.
    var listRes = await fetch(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=' +
        encodeURIComponent('is:unread in:inbox category:primary newer_than:1d') +
        '&maxResults=20',
      { headers: { Authorization: 'Bearer ' + tokRes.data.access_token } }
    );
    if (!listRes.ok) return out;
    var listData = await listRes.json();
    var msgs = (listData && listData.messages) || [];
    if (msgs.length === 0) return out;

    // Pull minimal metadata for each (fromFromHeader + subject).
    for (var i = 0; i < Math.min(msgs.length, 10); i++) {
      try {
        var mRes = await fetch(
          'https://gmail.googleapis.com/gmail/v1/users/me/messages/' + msgs[i].id +
            '?format=metadata&metadataHeaders=From&metadataHeaders=Subject',
          { headers: { Authorization: 'Bearer ' + tokRes.data.access_token } }
        );
        if (!mRes.ok) continue;
        var mData = await mRes.json();
        var hdrs = (mData && mData.payload && mData.payload.headers) || [];
        var getH = function(name) {
          for (var j = 0; j < hdrs.length; j++) if (hdrs[j].name === name) return hdrs[j].value;
          return '';
        };
        var from = getH('From') || '';
        var subject = getH('Subject') || '(no subject)';
        if (!from) continue;

        out.push({
          target_user_id: userId,
          alert_type: 'gmail_unread',
          severity: 'low',
          subject: 'Email from ' + from.substring(0, 80),
          body: subject.substring(0, 200),
          recommendation: 'Open Gmail or ask me to read it.',
          related_entity_id: msgs[i].id, // gmail message id; stable for dedup
        });
      } catch (_) {}
    }
  } catch (_) {}
  return out;
}

export async function GET(req) {
  if (!isCronCall(req, process.env)) { return guardFail({ error: 'This scan runs from the Hub schedule only.', status: 401 }); }
  try {
    var summary = await runWatch(null);
    return new Response(JSON.stringify(summary), {
      status: 200, headers: { 'Content-Type': 'application/json' },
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
    var isSuper = who.role === 'super_admin';
    var target = (body && body.user_id) || (isSuper ? null : who.userId);
    if (target && !isSuper && !sameCaller(who, target)) { return guardFail({ error: 'You can only run the scan for yourself.', status: 403 }); }
    var summary = await runWatch(target);
    return new Response(JSON.stringify(summary), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 500 });
  }
}
