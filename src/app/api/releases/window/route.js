// Maintenance window buttons on the Change Schedule (Max, 4 Dec 2026: "i need to have the power to move these items").
// POST { action: 'open' | 'close', request_id, head, confirm }  — super admin only.
//   open : asks the office worker to pause the live Warehouse (maintenance mode) and write the one-hour permit for
//          ONE approved database release; the release then starts on the worker's next check.
//   close: asks the worker to reopen the Warehouse (maintenance off) and record the live checks.
// This route moves nothing itself: it adds one append-only request row the worker acts on. SWC-safe (var + concat).
import { NextResponse } from 'next/server';
import { releaseDb } from '../../../../lib/release-db';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { requireReleaseManager, SIGNOFF_TABLE, SIGNOFF_COLUMNS } from '../../../../lib/release-signoff';
import { readWindows, WINDOW_TABLE } from '../../../../lib/release-window';
import { pauseSentence, readReleasePause } from '../../../../lib/release-pause';
import releaseWindow from '../../../../../release-management/lib/window';
import selection from '../../../../../release-management/lib/selection';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

function admin() { return releaseDb(); }
function deny(msg, status) { return NextResponse.json({ ok: false, error: msg }, { status: status || 403 }); }

export async function POST(request) {
  var who = await verifiedCaller(request, {}, admin);
  if (who.error) { return deny(who.error, who.status || 401); }
  var db = admin();
  var sa = await requireReleaseManager(db, who.userId);
  if (!sa.ok) { return deny(sa.error, sa.status); }
  if (!sa.isSuperAdmin) { return deny('Only a super admin can pause or reopen the Warehouse.', 403); }
  var body; try { body = await request.json(); } catch (e) { return deny('Invalid request.', 400); }
  var action = body && body.action;
  if (action !== 'open' && action !== 'close') { return deny('Unknown window action.', 400); }
  if (body.confirm !== (action === 'open' ? 'PAUSE' : 'REOPEN')) { return deny('Type ' + (action === 'open' ? 'PAUSE' : 'REOPEN') + ' to confirm.', 400); }
  var requestId = Number(body.request_id);
  if (!Number.isSafeInteger(requestId) || requestId < 1) { return deny('Invalid request number.', 400); }

  var w = await readWindows(db);
  if (!w.installed) { return deny('The maintenance window table is not installed yet (sql/release-maintenance-window.sql). Nothing was recorded.', 409); }
  if (w.error) { return deny(w.error + ' Nothing was recorded.', 409); }
  var state = releaseWindow.windowState(w.rows);
  // The screen must name the state it showed; a stale screen cannot add a second request.
  if (Number(body.head) !== state.head) { return deny('The maintenance window changed since your screen loaded. Refresh and try again.', 409); }

  if (action === 'open') {
    if (state.phase !== 'idle') { return deny('A maintenance window is already open or being opened (request #' + state.requestId + ').', 409); }
    var pz = await readReleasePause(db);
    if (pz.paused) { return deny(pauseSentence(pz) + ' Nothing was recorded.', 409); }
    if (w.running) { return deny('A release is running or needs recovery. Wait until it is finished.', 409); }
    var hist = await db.from(SIGNOFF_TABLE).select(SIGNOFF_COLUMNS).eq('scope', 'warehouse').order('id', { ascending: true }).limit(5000);
    if (hist.error || (hist.data || []).length >= 5000) { return deny('The release history could not be read in full. Nothing was recorded.', 409); }
    var row = (hist.data || []).find(function (r) { return Number(r.id) === requestId; });
    var problem = releaseWindow.requestProblem(row, hist.data || []);
    if (problem) { return deny(problem, 409); }
    var ws = await db.from('release_worker_status').select('enabled, last_seen, version').eq('id', 1).maybeSingle();
    if (ws.error || !ws.data || !ws.data.enabled || ws.data.version !== selection.SCHEMA_WORKER_VERSION || !(Date.now() - Date.parse(ws.data.last_seen) < 120000)) {
      return deny('The office worker is not checking in right now, so the Warehouse would not be paused. Wait until it shows online, then try again.', 409);
    }
  } else {
    if (state.phase !== 'open') { return deny(state.phase === 'closing' ? 'Reopening is already asked; the worker does it on its next check.' : 'No maintenance window is open.', 409); }
    if (Number(state.requestId) !== requestId) { return deny('The open window belongs to request #' + state.requestId + '.', 409); }
    if (w.running) { return deny('The release is still running. Reopen the Warehouse after it finishes.', 409); }
  }

  var ins = await db.from(WINDOW_TABLE).insert({ request_id: requestId, action: action, after_id: state.head, signed_by: who.userId, signed_by_name: sa.name || null,
    detail: { source: 'Hub Change Schedule' } }).select('id').single();
  if (ins.error) { return deny(ins.error.code === '23505' ? 'Someone else just changed the window. Refresh and try again.' : 'The request could not be saved. Nothing was recorded.', 409); }
  return NextResponse.json({ ok: true, id: ins.data.id,
    note: action === 'open' ? 'Asked. Within about a minute the office worker pauses the Warehouse, then the release starts. Keep this page open; it refreshes.'
      : 'Asked. Within about a minute the office worker reopens the Warehouse and records the live checks.' });
}
