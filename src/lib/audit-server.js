// v55.83-QI — ONE audit writer (Max, Nov 7 12:33: "should be audit of
// whoever changes or matches or creates or validates etc").
// Append-only, fail-soft: an audit hiccup NEVER blocks the actual work —
// but a skipped write is still visible because every row carries details.
// v55.83-AHB (Codex 12 Dec): a CHECKED audit for paths that must not go on without their history line (opening a file). true only when the
// insert answered without an error; the caller refuses the work otherwise. The fail-soft audit() above stays as it is everywhere else.
export async function auditStrict(db, actorId, action, entity, entityId, details) {
  try {
    var r = await db.from('hub_audit_log').insert({
      actor_id: actorId || null,
      action: String(action || 'unknown').substring(0, 60),
      entity: entity ? String(entity).substring(0, 40) : null,
      entity_id: entityId != null ? String(entityId).substring(0, 80) : null,
      details: details || null,
    });
    return !!r && !r.error;
  } catch (e) { return false; }
}
export async function audit(db, actorId, action, entity, entityId, details, feedActivity) {
  try {
    await db.from('hub_audit_log').insert({
      actor_id: actorId || null,
      action: String(action || 'unknown').substring(0, 60),
      entity: entity ? String(entity).substring(0, 40) : null,
      entity_id: entityId != null ? String(entityId).substring(0, 80) : null,
      details: actorId && feedActivity ? { ...details, work_feed: feedActivity } : details || null,
    });
  } catch (e) { /* fail-soft by design */ }
}
