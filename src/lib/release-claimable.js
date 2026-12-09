// Database load cut (Max, 7 Dec 2026 — the Hub database ran out of its disk allowance and stopped for 20 minutes).
// The office worker asks the Hub once a minute for the approved Warehouse requests, then asks to CLAIM each one. It was handed
// every go / rollback request ever made, so it asked about 8–9 long-finished requests every minute, four database reads each.
// This leaves out only the requests the database function release_claim (sql/warehouse-release-execution.sql) would refuse anyway:
//   · a request that already has a release_execution row (it was claimed once — release_claim refuses it for ever)
//   · a request that is no longer the newest entry for its change (release_claim refuses: latest <> request)
// Both facts can only stay true (execution rows are never removed, newer entries only get added), so a request left out here can
// never become claimable later. Anything this cannot read in full is handed out as before — release_claim still decides.
// Server-safe, no imports. SWC-safe: var + concatenation.

var READ_LIMIT = 5000;

// rows: the go / rollback requests · executions: release_execution rows · heads: { id, item_id } of release_signoffs, newest first
export function claimableRequests(rows, executions, heads) {
  var list = Array.isArray(rows) ? rows : [];
  var done = {}; var latest = {}; var i;
  var ex = Array.isArray(executions) ? executions : [];
  for (i = 0; i < ex.length; i++) { if (ex[i] && ex[i].request_id !== undefined && ex[i].request_id !== null) { done[String(ex[i].request_id)] = true; } }
  var hd = Array.isArray(heads) ? heads : [];
  for (i = 0; i < hd.length; i++) {
    if (!hd[i] || hd[i].item_id === undefined || hd[i].item_id === null) { continue; }
    var id = Number(hd[i].id); var key = String(hd[i].item_id);
    if (!(id > 0)) { continue; }
    if (latest[key] === undefined || id > latest[key]) { latest[key] = id; }
  }
  return list.filter(function (r) {
    if (!r) { return false; }
    if (done[String(r.id)]) { return false; }
    var top = latest[String(r.item_id)];
    // unknown change, or a request newer than anything read here → handed out (release_claim decides)
    if (top === undefined) { return true; }
    return !(Number(r.id) < top);
  });
}

// db: the service-role client of the worker route. → the requests still worth a claim call; on ANY doubt the list as it came.
export async function onlyClaimable(db, rows) {
  if (!Array.isArray(rows) || !rows.length) { return rows; }
  try {
    var ex = await db.from('release_execution').select('request_id').order('request_id', { ascending: false }).limit(READ_LIMIT);
    if (!ex || ex.error || !Array.isArray(ex.data)) { return rows; }
    // newest first: if the read is ever cut short, only OLD entries are missing, and an unknown change is handed out as before
    var heads = await db.from('release_signoffs').select('id, item_id').eq('scope', 'warehouse').order('id', { ascending: false }).limit(READ_LIMIT);
    if (!heads || heads.error || !Array.isArray(heads.data)) { return rows; }
    return claimableRequests(rows, ex.data, heads.data);
  } catch (e) { return rows; }
}
