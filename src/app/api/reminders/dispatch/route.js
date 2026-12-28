// ============================================================
// /api/reminders/dispatch
// Scans scheduled_reminders for due rows (scheduled_for <= now, sent_at null)
// and fires them through notifyServer, then stamps sent_at.
//
// Idempotency: each row is re-fetched AND its sent_at set in the same
// conditional update (sent_at IS NULL) to protect against double-dispatch
// if two invocations race. If the UPDATE returns zero rows, another worker
// already claimed it.
//
// Invocation:
//   GET  — cron. Processes up to BATCH_LIMIT due rows.
//   POST — same. Accepts { limit: N } override for manual flush.
// ============================================================

import { createClient } from '@supabase/supabase-js';
import { notifyServer } from '../../../../lib/notify-server';
import { isCronCall, requireSignedIn, guardFail } from '../../../../lib/route-guards';
import { createNoStoreClient } from '../../../../lib/no-store-db';
import { watchAlertsSoon } from '../../../../lib/alert-watch-server'; // v55.83-AIJ
import { eventMail } from '../../../../lib/meeting-soon'; // v55.83-ALK
// Closed 5 Dec 2026 (Max: "Yes, close them now") — the Vercel cron (Authorization: Bearer CRON_SECRET) or a signed-in person
// (the Calendar screen flushes due reminders when it opens). The batch stays capped at BATCH_LIMIT.

export var maxDuration = 60; // v55.83-AIJ — time for the alerts after the reminders

async function allowDispatch(req) {
  if (isCronCall(req, process.env)) { return null; }
  var who = await requireSignedIn(req);
  return who.error ? guardFail(who) : null;
}

var supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

var BATCH_LIMIT = 200;

// v55.83-ALK — the words of an e-mail about a calendar entry are made when it leaves, from the entry as it is now: the time on both
// clocks, and no e-mail about a meeting that was called off, or that this person declined, or "in 30 minutes" after it started.
// An entry that cannot be read keeps the words that were written down with the reminder.
async function eventsOf(rows) {
  var ids = [];
  rows.forEach(function (r) { if (r.target_kind === 'event' && r.target_id && ids.indexOf(r.target_id) === -1) { ids.push(r.target_id); } });
  var out = {};
  if (!ids.length) { return out; }
  try {
    var e = await supabase.from('calendar_events').select('*').in('id', ids);
    if (!e.error) { (e.data || []).forEach(function (x) { out[x.id] = x; }); }
  } catch (err) { /* the words written down are used */ }
  return out;
}

async function dispatchOne(row, event) {
  // Claim the row: update sent_at IFF still null. If another worker grabbed
  // it, our update affects 0 rows and we bail.
  var claimRes = await supabase
    .from('scheduled_reminders')
    .update({ sent_at: new Date().toISOString() })
    .eq('id', row.id)
    .is('sent_at', null)
    .select('id')
    .single();

  if (claimRes.error || !claimRes.data) {
    // Either a concurrent worker beat us, or the row was deleted. Either way, skip.
    return { id: row.id, skipped: true, reason: 'already_claimed_or_gone' };
  }

  // Actually send. notifyServer writes notifications_log + tries Resend.
  var type = 'reminder';
  if (row.remind_type === 'day_before') type = 'reminder';
  if (row.remind_type === 'day_of') type = 'reminder';
  if (row.remind_type === '30min_before') type = 'reminder';

  var subj = row.subject_snapshot || 'Reminder';
  var body = row.body_snapshot || '<p>Reminder</p>';
  var now = event ? eventMail(event, row.target_user_id, row.remind_type, Date.now(), row.scheduled_for) : null;
  if (now && now.skip) {
    await supabase.from('scheduled_reminders').update({ send_result: { sent: false, reason: now.skip } }).eq('id', row.id);
    return { id: row.id, skipped: true, reason: now.skip };
  }
  if (now) { subj = now.subject; body = now.body; }

  try {
    var res = await notifyServer(type, [row.target_user_id], subj, body, row.created_by);
    // Stamp the send result for the audit trail
    await supabase
      .from('scheduled_reminders')
      .update({ send_result: res })
      .eq('id', row.id);
    return { id: row.id, sent: true, result: res };
  } catch (e) {
    // Mark as sent (so we don't retry in a tight loop) but record the error
    await supabase
      .from('scheduled_reminders')
      .update({ send_result: { sent: false, reason: e.message } })
      .eq('id', row.id);
    return { id: row.id, sent: false, error: e.message };
  }
}

async function runDispatch(limit) {
  var cap = Number.isFinite(+limit) && +limit > 0 ? Math.min(Math.floor(+limit), BATCH_LIMIT) : BATCH_LIMIT;
  var nowIso = new Date().toISOString();

  var dueRes = await supabase
    .from('scheduled_reminders')
    .select('id, target_user_id, target_kind, target_id, remind_type, scheduled_for, subject_snapshot, body_snapshot, created_by')
    .is('sent_at', null)
    .lte('scheduled_for', nowIso)
    .order('scheduled_for', { ascending: true })
    .limit(cap);

  if (dueRes.error) return { processed: 0, error: dueRes.error.message };

  var due = dueRes.data || [];
  var sent = 0, skipped = 0, failed = 0, details = [];
  var events = await eventsOf(due);
  for (var i = 0; i < due.length; i++) {
    var r = await dispatchOne(due[i], events[due[i].target_id]);
    details.push(r);
    if (r.sent) sent++;
    else if (r.skipped) skipped++;
    else failed++;
  }

  return { processed: due.length, sent: sent, skipped: skipped, failed: failed };
}

// v55.83-AIJ — after the reminders, the same 10-minute job looks at the alerts: pass on what nobody opened in 2 hours, new bills to be
// checked, tickets past their due date (Set-up → Alerts & messages). Only the timer does it, never a person's screen. An extra: it
// never throws, comes after the reminders are done, has what is left of the job's time (began = when the job started) and can neither hold up nor undo a reminder.
async function lookAtAlerts(began) {
  try {
    return await watchAlertsSoon(createNoStoreClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }), process.env, 0, 0, began);
  } catch (e) { return { ok: false, note: 'error' }; }
}

export async function GET(req) {
  var refused = await allowDispatch(req);
  if (refused) { return refused; }
  var began = Date.now();
  try {
    var summary = await runDispatch();
    if (isCronCall(req, process.env)) { summary.alerts = await lookAtAlerts(began); }
    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 500 });
  }
}

export async function POST(req) {
  var refused = await allowDispatch(req);
  if (refused) { return refused; }
  try {
    var body = await req.json().catch(function() { return {}; });
    var summary = await runDispatch(body && body.limit);
    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 500 });
  }
}
