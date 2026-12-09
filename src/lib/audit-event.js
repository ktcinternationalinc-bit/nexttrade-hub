// Audit coverage (Max 9 Dec 2026) — one download / print record → its hub_audit_log fields. Pure, server-safe (no 'use client').
// Used by /api/audit/event. SWC-safe: var + string concatenation only.
var KINDS = { download: 'downloaded', print: 'printed' };

function clip(s, n) { var t = String(s === null || s === undefined ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim(); return t.length > n ? t.substring(0, n) : t; }

// → { action, entity, entityId, details } | null (unknown kind)
export function eventRow(body) {
  var b = body && typeof body === 'object' ? body : {};
  var action = KINDS[b.kind];
  if (!action) { return null; }
  var screen = clip(b.screen, 40) || clip(String(b.page || '').replace(/^\/+/, ''), 40) || 'hub';
  var file = clip(b.file, 80);
  return {
    action: action,
    entity: screen,
    entityId: file || null,
    details: { kind: b.kind, file: file || null, format: clip(b.format, 8) || null, screen: clip(b.screen, 60) || null, page: clip(b.page, 80) || null, title: clip(b.title, 120) || null },
  };
}
