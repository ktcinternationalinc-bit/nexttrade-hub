// v55.83 — Work feed "✓ Corrected" (Max, 10 Dec 2026: "The feeds — They need to have a button that will take me to the exact place where
// i can update or fix the issue. and a confirm button that it was corrected.").
// One table, work_feed_corrections (sql/v55-83-work-feed-corrected.sql — add-only, run by Max). Nothing here changes the item itself.
//   POST { action: 'claims', keys }         — for the items the caller's feed shows (keys), the latest OPEN "said corrected" of each: not
//                                             confirmed, said within 45 days and inside the caller's history window. Only keys whose feed task
//                                             the caller's switches show. ready:false = the table is not installed yet (no buttons shown).
//   POST { action: 'say', key, request_id }  — the caller says the item is corrected (who, when). The same click twice = one row. Audit row.
//   POST { action: 'confirmed', keys }      — the caller's feed checked again and no longer shows these: open rows get confirmed_at (once).
// Who may: a signed-in, active Hub user whose switches show that feed task (the same rule the feed itself uses). Team views only read.
// SWC-safe (var + concatenation).
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { audit } from '../../../../lib/audit-server';
import { egyptAccess } from '../../../../lib/egypt-access';
import { taskOf, meetsTask } from '../../../../lib/work-feed-tasks';
import { CORRECTED_TABLE, CORRECTED_DAYS, correctedTask, cleanKeys, openClaims } from '../../../../lib/work-feed-corrected';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

var API_BUILD_MARKER = 'v55.83-work-feed-corrected';
function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }); }
function out(body, status) { return NextResponse.json(Object.assign({ api_build_marker: API_BUILD_MARKER }, body), { status: status || 200, headers: { 'Cache-Control': 'private, no-store' } }); }
function bad(msg, status) { return out({ ok: false, error: msg }, status || 400); }
function notInstalled(e) { var m = String((e && e.message) || ''); return /work_feed_corrections/.test(m) && /does not exist|schema cache|not find/i.test(m); }

// the feed task's switches, as the feed itself decides them (Egypt invoices: the Egyptian Treasury switch)
function maySeeTask(ctx, task) {
  if (!ctx || !ctx.role || ctx.readError) { return false; }
  if (task === 'invoice_bank') { return egyptAccess(ctx.isSuperAdmin === true, ctx.mp); }
  var t = taskOf(task); if (!t || !t.live) { return false; }
  return meetsTask(t, function (p) { return userHasPermission(ctx, p); }) === true;
}

async function rowsFor(db, keys) {
  var since = new Date(Date.now() - CORRECTED_DAYS * 86400000).toISOString();
  var rows = [];
  for (var i = 0; i < keys.length; i += 100) {
    var r = await db.from(CORRECTED_TABLE).select('id, item_key, said_by, said_by_name, said_at, confirmed_at').in('item_key', keys.slice(i, i + 100)).gte('said_at', since).order('said_at', { ascending: false }).limit(5000);
    if (r.error) { return { error: r.error }; }
    rows = rows.concat(r.data || []);
  }
  return { rows: rows };
}

export async function POST(request) {
  var body = null; try { body = await request.json(); } catch (e0) { return bad('The request could not be read.'); }
  if (!body || typeof body !== 'object') { return bad('The request could not be read.'); }
  var db = admin();
  var who = await verifiedCaller(request, body, admin);
  if (who.error) { return bad(who.error, who.status || 401); }
  var ctx = await loadUserPermissions(db, who.userId);
  if (!ctx || !ctx.role || ctx.readError) { return bad('Your team access could not be verified.', 503); }
  var action = String(body.action || '');

  if (action === 'claims') {
    var keys = cleanKeys(body.keys); if (!keys) { return bad('No items named.'); }
    keys = keys.filter(function (k) { return maySeeTask(ctx, correctedTask(k)); });
    if (!keys.length) { return out({ ok: true, claims: {} }); } // nothing of theirs asked: says nothing about the table (no button is shown from this)
    var win = await windowFloorFor(db, ctx); if (win.error) { return bad(win.error, 503); }
    var got = await rowsFor(db, keys);
    if (got.error) { return notInstalled(got.error) ? out({ ok: true, ready: false, claims: {} }) : bad('The ✓ Corrected list could not be read. Refresh to try again.', 503); }
    return out({ ok: true, ready: true, claims: openClaims(got.rows, keys, Date.now(), win.floor || null) });
  }

  // writing needs the caller's own feed (a team view only reads)
  if (body.feed_for && String(body.feed_for) !== String(who.userId)) { return bad('A team member’s feed is read-only — they press ✓ Corrected on their own feed.', 403); }

  if (action === 'say') {
    var key = typeof body.key === 'string' ? body.key : ''; var task = correctedTask(key);
    if (!task) { return bad('That work feed item is not known.'); }
    if (!maySeeTask(ctx, task)) { return bad('Your switches do not show this work feed task, so it cannot be marked corrected.', 403); }
    var rid = typeof body.request_id === 'string' ? body.request_id.trim() : '';
    if (!/^[A-Za-z0-9:_.-]{8,100}$/.test(rid)) { return bad('The click id is missing — refresh and press ✓ Corrected again.'); }
    var prior = await db.from(CORRECTED_TABLE).select('id, item_key, said_by, said_by_name, said_at, confirmed_at').eq('request_id', rid).maybeSingle();
    if (prior.error) { return notInstalled(prior.error) ? bad('✓ Corrected needs its one-time database step first (sql/v55-83-work-feed-corrected.sql). Nothing was saved.', 503) : bad('✓ Corrected could not be checked. Nothing was saved — try again.', 503); }
    if (prior.data) {
      if (prior.data.item_key !== key || String(prior.data.said_by) !== String(who.userId)) { return bad('This click id was already used for something else — nothing was saved. Refresh and try again.', 409); }
      return out({ ok: true, already_recorded: true, claim: { said_at: prior.data.said_at, said_by: prior.data.said_by, said_by_name: prior.data.said_by_name } });
    }
    var u = await db.from('users').select('name').eq('id', who.userId).maybeSingle();
    var name = u && u.data && u.data.name ? String(u.data.name).substring(0, 120) : null;
    var ins = await db.from(CORRECTED_TABLE).insert({ item_key: key, task: task, said_by: who.userId, said_by_name: name, request_id: rid }).select('id, said_at, said_by, said_by_name').single();
    if (ins.error) {
      if (notInstalled(ins.error)) { return bad('✓ Corrected needs its one-time database step first (sql/v55-83-work-feed-corrected.sql). Nothing was saved.', 503); }
      if (/duplicate key|23505/.test(String(ins.error.message || '') + String(ins.error.code || ''))) { return bad('This click was already saved — refresh the feed.', 409); }
      // Codex 11 Dec 13:50: the insert's outcome is unknown here (it may have been written), so never say "nothing changed"
      return out({ ok: false, unconfirmed: true, error: '✓ Corrected was not confirmed — the Hub could not tell whether it was saved. Press ✓ Corrected again or ↻ Refresh to check.' }, 503);
    }
    await audit(db, who.userId, 'work_feed_corrected', 'work_feed_item', key, { task: task, request_id: rid, correction_id: ins.data.id });
    return out({ ok: true, claim: { said_at: ins.data.said_at, said_by: ins.data.said_by, said_by_name: ins.data.said_by_name } });
  }

  if (action === 'confirmed') {
    var ck = cleanKeys(body.keys); if (!ck) { return bad('No items named.'); }
    ck = ck.filter(function (k) { return maySeeTask(ctx, correctedTask(k)); }).slice(0, 200);
    if (!ck.length) { return out({ ok: true, confirmed: 0 }); }
    var now = new Date().toISOString(); var n = 0;
    for (var i = 0; i < ck.length; i += 100) {
      var up = await db.from(CORRECTED_TABLE).update({ confirmed_at: now }).in('item_key', ck.slice(i, i + 100)).is('confirmed_at', null).lte('said_at', now).select('id');
      if (up.error) { return notInstalled(up.error) ? out({ ok: true, ready: false, confirmed: 0 }) : bad('Could not record the confirmation — it is checked again on the next refresh.', 503); }
      n += (up.data || []).length;
    }
    return out({ ok: true, confirmed: n });
  }

  return bad('Unknown action.');
}
