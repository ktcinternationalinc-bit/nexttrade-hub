// v55.83-ABK — the one loader of a wire package (its lines, the audit input, the live fingerprint and status), moved here unchanged
// from the wire-packages route so the bank sync can ask the SAME question the Wires screen asks: is this wire approved and ready?
import { auditPackage, packageFingerprint, packageStatus, applyOverrides } from './wire-audit';
import { packageContext } from './wire-package-server';
import { markNextradeBills } from './nextrade-bill-links-server'; // v55.83-XX — Nextrade bills: no validation step on a NextTrade wire

export async function loadPackage(db, id) {
  var pr = await db.from('wire_packages').select('*').eq('id', id).maybeSingle();
  if (pr.error) { return { error: pr.error }; }
  if (!pr.data) { return { missing: true }; }
  var lr = await db.from('wire_package_lines').select('*').eq('package_id', id).order('created_at', { ascending: true });
  if (lr.error) { return { error: lr.error }; }
  var ctx = await packageContext(db, id, lr.data || []);
  var pkg = pr.data;
  // v55.83-XX — which bills are Nextrade bills (looked up here, never from the screen). On a wire to NextTrade such a bill needs no
  // validation step; on any other wire it blocks (NEXTRADE_BILL_ONLY). A failed lookup marks nothing: on a NextTrade wire the bill stays
  // NOT exempt; on another wire the check blocks until the lookup works (NEXTRADE_CHECK_FAILED).
  var nbP = await markNextradeBills(db, ctx.billBy || {});
  var input = { pkg: pkg, lines: ctx.lines, sameRelease: ctx.sameRelease, sameNumber: ctx.sameNumber, sameIdentity: ctx.sameIdentity, sameOther: ctx.sameOther, knownReleases: ctx.knownReleases, otherOpen: ctx.otherOpen, nextradeCheckFailed: !nbP.ok };
  var hash = packageFingerprint(pkg, ctx.lines);
  // v55.83-RL — approved overrides (who + why) for THIS exact wire turn their ⛔ into ↷; the rest still block
  var ovr = [];
  try { var orq = await db.from('wire_package_overrides').select('*').eq('package_id', id).order('overridden_at', { ascending: true }); if (!orq.error) { ovr = orq.data || []; } } catch (eOv) { ovr = []; }
  // once attached, the bills ARE paid by this wire — judge the frozen audit, not "paid before" by itself
  var live = applyOverrides(auditPackage(input), ovr, hash);
  // v55.83-RJ (review gap 6) — proof that the vendors were paid is asked from RTM-type companies only (NextTrade: bills only, no proof step)
  var paidThrough = pkg.payee_kind === 'service_provider' || (!!pkg.funding_txn_id && pkg.payee_kind !== 'vendor'); // v55.83-SQ — a request to NextTrade works like one to RTM: their wire copies are expected
  var rtmPending = paidThrough ? ctx.lines.filter(function (l) { return !l.rtm.confirmed_at; }).length : 0;
  // v55.83-WZ (Codex 10:22) — a wire approved BEFORE a new block existed (e.g. a duplicate or a disputed bill that could then be
  // overridden) is re-checked live: while today's checks find a block, it is flagged, not ready to send
  var stP = packageStatus(pkg, hash, rtmPending); if (stP === 'ready_to_send' && live && live.pass !== true) { stP = 'flagged'; }
  return { pkg: pkg, rawLines: lr.data || [], ctx: ctx, input: input, live: live, hash: hash, overrides: ovr, status: stP, rtmPending: rtmPending, paidThrough: paidThrough, nextradeCheckError: nbP.ok ? null : (nbP.error || 'read failed') };
}
