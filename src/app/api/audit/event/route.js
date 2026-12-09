// /api/audit/event — audit coverage (Max 9 Dec 2026: "What doesn't it keep track of, the audit?").
// Records one download / export / print as a hub_audit_log line: WHO from the verified sign-in token (never from the body),
// WHEN = now, WHAT = which file (name + format) on which screen. Sent by src/components/ActionRecorder.jsx for every
// download link and every print in the Hub. Writes nothing else; a missing table or a refused insert is fail-soft
// (the person's download / print already happened). SWC-safe: var + string concatenation only.
//   POST { kind: 'download' | 'print', file, format, screen, page, title }  → { ok: true }
import { requireSignedIn, guardFail } from '../../../../lib/route-guards';
import { audit } from '../../../../lib/audit-server';
import { eventRow } from '../../../../lib/audit-event';

export var dynamic = 'force-dynamic';
var NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  var row = eventRow(body);
  if (!row) { return Response.json({ ok: false, error: 'Unknown kind — only download or print is recorded.' }, { status: 400, headers: NO_STORE }); }
  await audit(who.db, who.userId, row.action, row.entity, row.entityId, row.details);
  return Response.json({ ok: true }, { headers: NO_STORE });
}
