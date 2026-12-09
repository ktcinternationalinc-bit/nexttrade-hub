// /api/wave/registry-flags — v55.83-IZ. Save Wave business registry flags (production unlock + push
// flags) through the SERVICE-ROLE key so they actually persist. The client toggle wrote
// wave_business_registry directly and ignored the error/0-row result — under RLS (email-auth:
// users.id != auth.uid()) the write was silently filtered, so super-admins "couldn't unlock real KTC."
// Production push authorization is a real-money control and must not be a direct browser table write.
// SWC-safe: var + string concat.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPermission } from '../../../../lib/server-permissions';
import { audit } from '../../../../lib/audit-server'; // audit coverage (Max 9 Dec): a Wave setting change leaves a who/when/what line

var API_BUILD_MARKER = 'v55.83-IZ-registry-flags';
// Only these flags may be set through this route.
var ALLOWED = { production_push_unlocked: 1, writes_enabled: 1, allow_customer_push: 1, allow_invoice_push: 1, allow_payment_push: 1, allow_auto_push: 1 };

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
}

export async function POST(req) {
  var key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) { return NextResponse.json({ ok: false, error: 'Server key missing (SUPABASE_SERVICE_ROLE_KEY).', api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
  var db = admin();
  try {
    var body = await req.json();
    var by = body.user_id || null;
    var waveBusinessId = body.waveBusinessId || body.wave_business_id;
    var field = body.field;
    var value = body.value === true;

    var gate = await assertPermission(db, by, 'wave.settings.manage', req);
    if (!gate.ok) { return NextResponse.json({ ok: false, error: gate.error, api_build_marker: API_BUILD_MARKER }, { status: gate.status }); }
    if (!waveBusinessId || !field) { return NextResponse.json({ ok: false, error: 'waveBusinessId and field are required.', api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
    if (!ALLOWED[field]) { return NextResponse.json({ ok: false, error: 'Field not allowed: ' + field, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }

    // production_push_unlocked is the real-money master switch — require an actual super admin.
    if (field === 'production_push_unlocked') {
      var isSuper = false;
      if (by) {
        var uRes = await db.from('users').select('role').eq('id', by);
        var urow = (uRes && uRes.data && uRes.data.length) ? uRes.data[0] : null;
        if (urow && (urow.role === 'super_admin')) { isSuper = true; }
      }
      if (!isSuper) { return NextResponse.json({ ok: false, error: 'Only a super admin can enable/disable real production Wave push.', api_build_marker: API_BUILD_MARKER }, { status: 403 }); }
    }

    // Verify the registry row exists, then update + read back.
    // v55.83-JQ (Max live error: "column wave_business_registry.id does not exist") — this table's
    // primary key is wave_business_id, NOT id. Selecting/returning `id` errored the whole save. Use
    // wave_business_id everywhere.
    var regRes = await db.from('wave_business_registry').select('wave_business_id, is_production').eq('wave_business_id', waveBusinessId);
    if (regRes && regRes.error) { return NextResponse.json({ ok: false, error: regRes.error.message, api_build_marker: API_BUILD_MARKER }, { status: 400 }); }
    if (!(regRes && regRes.data && regRes.data.length)) { return NextResponse.json({ ok: false, error: 'No registry row for that Wave business — register it first.', api_build_marker: API_BUILD_MARKER }, { status: 404 }); }

    var patch = {}; patch[field] = value;
    var up = await db.from('wave_business_registry').update(patch).eq('wave_business_id', waveBusinessId).select();
    if (up && up.error) {
      var em = up.error.message || '';
      // v55.83-JP — the #1 reason the unlock "loops back OFF": the flag column doesn't exist on the
      // live DB, so the write errors. Make that actionable instead of a raw Postgres string.
      if (em.indexOf('column') >= 0 && (em.indexOf('does not exist') >= 0 || em.indexOf('schema cache') >= 0)) {
        return NextResponse.json({ ok: false, error: 'The "' + field + '" column is missing on wave_business_registry, so the switch cannot save. Run sql/v55-83-JP-registry-flags-ensure.sql in Supabase, then try again. (' + em + ')', missing_column: field, api_build_marker: API_BUILD_MARKER }, { status: 400 });
      }
      return NextResponse.json({ ok: false, error: em, api_build_marker: API_BUILD_MARKER }, { status: 400 });
    }
    if (!(up && up.data && up.data.length)) { return NextResponse.json({ ok: false, error: 'Update affected 0 rows — flag not saved.', api_build_marker: API_BUILD_MARKER }, { status: 500 }); }
    var row = up.data[0];
    // v55.83-JN (Codex P0 — "unlock snaps back OFF") — VERIFY the readback actually equals what we
    // asked for. If a DB trigger/RLS/coercion/stale-row left it different, the route must FAIL LOUD
    // with full diagnostics instead of reporting a false success that makes the UI snap the toggle off.
    if (row[field] !== value) {
      return NextResponse.json({ ok: false, error: 'Registry flag readback mismatch: requested ' + JSON.stringify(value) + ', saved ' + JSON.stringify(row[field]) + '. The database did not persist the change (check triggers/RLS on wave_business_registry).', requested: value, saved: row[field], wave_business_id: waveBusinessId, field: field, registry_label: row.label || null, api_build_marker: API_BUILD_MARKER }, { status: 409 });
    }
    await audit(db, gate.userId || by, 'wave_registry_flag_set', 'wave_business', waveBusinessId, { field: field, value: row[field], label: row.label || null });
    return NextResponse.json({ ok: true, field: field, value: row[field], row: row, requested: value, saved: row[field], wave_business_id: waveBusinessId, registry_label: row.label || null, api_build_marker: API_BUILD_MARKER });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e && e.message) || String(e), api_build_marker: API_BUILD_MARKER }, { status: 500 });
  }
}

export async function GET() { return NextResponse.json({ ok: true, route: '/api/wave/registry-flags', marker: API_BUILD_MARKER }); }
