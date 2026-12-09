// Dedicated office worker channel. Its credential grants no general database/API access.
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { releaseDb } from '../../../../lib/release-db'; // v55.83-YW — no-store reads
import workerRules from '../../../../../release-management/lib/worker-authorization';
import selection from '../../../../../release-management/lib/selection';
import checkpoint from '../../../../../release-management/lib/warehouse-checkpoint';
import register from '../../../../../release-management/release-register.json';
import { readReleasePause } from '../../../../lib/release-pause'; // v55.83-YQ — the stop switch
import releaseWindow from '../../../../../release-management/lib/window'; // maintenance window (Max, 4 Dec 2026)
import { readWindows } from '../../../../lib/release-window';
import { onlyClaimable } from '../../../../lib/release-claimable'; // database load cut (Max, 7 Dec 2026)
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// v55.83-YW — GET database reads in this route are never kept in Next's Data Cache (it froze Change Schedule at 24 Nov 12:08 UTC)
export const revalidate = 0;
export const fetchCache = 'force-no-store';
function response(data, status = 200) { return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } }); }
export async function POST(request) {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('authorization') || '');
  if (!token) return response({ error: { message: 'Worker authentication required.' } }, 401);
  const db = releaseDb();
  const hash = crypto.createHash('sha256').update(token[1]).digest('hex');
  const auth = await db.from('release_worker_credentials').select('worker,enabled').eq('token_hash', hash).maybeSingle();
  if (auth.error || !auth.data?.enabled) return response({ error: { message: 'Worker authentication refused.' } }, 403);
  const worker = auth.data.worker;
  let body;
  try { body = await request.json(); } catch { return response({ error: { message: 'Invalid request.' } }, 400); }
  try {
    let result;
    switch (body.op) {
      case 'heartbeat':
        result = await db.from('release_worker_status').upsert({ id: 1, worker, enabled: body.enabled === true,
          version: [selection.DATA_WORKER_VERSION, selection.SCHEMA_WORKER_VERSION].includes(body.version) ? body.version : 'warehouse-worker-v1',
          last_seen: new Date().toISOString() }); break;
      case 'history': {
        // The worker reads history after claiming the exclusive execution lock.
        const claim = await db.from('release_execution').select('request_id').eq('worker', worker).eq('phase', 'running').maybeSingle();
        if (claim.error) return response({ error: { message: 'Active release claim could not be confirmed.' } }, 409);
        result = await db.from('release_signoffs').select('*').eq('scope', 'warehouse').order('id', { ascending: true }).limit(5000);
        if (result.error || !Array.isArray(result.data) || result.data.length >= 5000) break;
        const request = result.data.find(row => Number(row.id) === Number(claim.data?.request_id));
        if (claim.data?.request_id && !request) return response({ error: { message: 'Claimed request is missing from release history.' } }, 409);
        if (request?.detail?.versionCheckpoint != null) {
          const restore = checkpoint.warehouseCheckpoint(result.data, register.items).versions.find(version => version.id === request.detail.versionCheckpoint)?.restore;
          if (request.action !== 'rollback' || !restore ||
              restore.itemId !== request.item_id || restore.moveId !== Number(request.ref_id)) {
            return response({ error: { message: 'The verified Warehouse version changed before the restore. No code was restored.' } }, 409);
          }
        }
        break;
      }
      case 'requests': {
        result = await db.from('release_signoffs').select('*').eq('scope', 'warehouse').order('id', { ascending: true }).limit(5000).in('action', ['go', 'rollback']);
        // Database load cut (Max, 7 Dec 2026): requests release_claim would refuse anyway (already claimed once, or no longer the
        // newest entry for their change) are not handed out, so the worker stops asking about finished releases every minute.
        if (!result.error && Array.isArray(result.data)) result = { data: await onlyClaimable(db, result.data) };
        break;
      }
      case 'authorized':
        if (!/^[a-f0-9-]{36}$/i.test(body.userId || '')) return response({ error: { message: 'Invalid approver.' } }, 400);
        result = { data: await workerRules.authorized(db, body.userId, body.requireSuperAdmin === true) }; break;
      case 'claim':
        // v55.83-YQ (Max, 24 Nov) — while warehouse releases are STOPPED (or the switch cannot be read) no request is handed out.
        if ((await readReleasePause(db)).paused) return response({ data: false, paused: true });
        if (!Number.isSafeInteger(Number(body.request)) || Number(body.request) < 1) return response({ error: { message: 'Invalid request ID.' } }, 400);
        const candidate = await db.from('release_signoffs').select('detail').eq('id', body.request).eq('scope', 'warehouse').maybeSingle();
        if (candidate.error) return response({ error: { message: 'Request type could not be confirmed.' } }, 409);
        if (!selection.workerSupports(candidate.data?.detail?.candidate, body.version)) return response({ data: false });
        result = await db.rpc('release_claim', { p_request: body.request, p_worker: worker }); break;
      // Maintenance window (Max, 4 Dec 2026): the worker reads the window history and saves ONE result per request row.
      case 'windows': {
        const w = await readWindows(db);
        if (w.error) return response({ error: { message: w.error } }, 409);
        return response({ data: { installed: w.installed, rows: w.rows, running: w.running, paused: w.paused } });
      }
      case 'window_result': {
        if (!['opened', 'open_failed', 'closed', 'close_failed'].includes(body.action)) return response({ error: { message: 'Invalid window result.' } }, 400);
        if (!Number.isSafeInteger(Number(body.ref)) || Number(body.ref) < 1) return response({ error: { message: 'Invalid window request.' } }, 400);
        const detail = body.detail && typeof body.detail === 'object' && !Array.isArray(body.detail) ? body.detail : {};
        if (JSON.stringify(detail).length > 4000) return response({ error: { message: 'Window result too large.' } }, 400);
        const w = await readWindows(db);
        if (w.error || !w.installed) return response({ error: { message: 'Window history unavailable.' } }, 409);
        const state = releaseWindow.windowState(w.rows);
        if (!releaseWindow.resultAllowed(state, body.ref, body.action)) return response({ error: { message: 'This window step is not waiting for a result.' } }, 409);
        result = await db.from('release_windows').insert({ request_id: state.requestId, action: body.action, ref_id: Number(body.ref), recorded_by: worker, detail }).select('id').single();
        break;
      }
      case 'finish':
        result = await db.rpc('release_finish', { p_request: body.request, p_worker: worker, p_event: body.event, p_attention: body.attention }); break;
      default: return response({ error: { message: 'Unsupported worker operation.' } }, 400);
    }
    if (result.error) return response({ error: { message: 'Worker operation refused or database unavailable.' } }, 409);
    return response({ data: result.data });
  } catch { return response({ error: { message: 'Worker operation failed.' } }, 503); }
}
