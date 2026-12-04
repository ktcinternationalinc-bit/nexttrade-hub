// Maintenance window history for Warehouse database releases (Max, 4 Dec 2026). Server only.
// Reads release_windows (append-only, sql/release-maintenance-window.sql) and whether a release is executing.
// A missing table means the SQL has not been run yet: the buttons stay hidden, nothing else changes.
// SWC-safe (var + concatenation).
import { tableMissing } from './release-signoff';
import { readReleasePause } from './release-pause';

export var WINDOW_TABLE = 'release_windows';
var WINDOW_COLUMNS = 'id, request_id, action, ref_id, after_id, signed_by_name, recorded_by, detail, created_at';

export async function readWindows(db) {
  var out = { installed: true, rows: [], running: false, paused: false, error: '' };
  try {
    var r = await db.from(WINDOW_TABLE).select(WINDOW_COLUMNS).order('id', { ascending: true }).limit(5000);
    if (r.error) {
      if (tableMissing(r.error)) { out.installed = false; return out; }
      out.error = 'The maintenance window history could not be read.'; return out;
    }
    out.rows = r.data || [];
    if (out.rows.length >= 5000) { out.error = 'The maintenance window history is too long to read in full.'; return out; }
    var e = await db.from('release_execution').select('request_id, phase').in('phase', ['running', 'attention']);
    if (e.error) { out.error = 'The release execution state could not be read.'; return out; }
    out.running = (e.data || []).length > 0;
    var p = await readReleasePause(db);
    out.paused = p.paused === true;
  } catch (err) { out.error = 'The maintenance window history could not be read.'; }
  return out;
}
