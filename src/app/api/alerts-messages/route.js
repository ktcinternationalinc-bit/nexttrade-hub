// /api/alerts-messages — v55.83-AIJ, the screen "Alerts & messages" (Max 23 Dec 2026: "where I can select who that message goes to
// originally ... an admin portal where I see all the messages that are sent ... Like only me").
// ONLY THE OWNER'S OWN SIGN-IN. On every single call the person is the verified person behind the sign-in token (never an id from the
// screen) and must be, at that moment, an active super admin AND the one person named in the server-only table hub_owner. Being a super
// admin is not enough: there is more than one. Anything missing or unreadable is a refusal, and a refusal shows nothing.
//   POST { action: 'me' }                                       -> { ok, owner }                 may this sign-in open the screen? (decides the menu line)
//   POST { action: 'rules' }                                    -> { ok, rows, people, names }   who gets which alert
//   POST { action: 'save', kind, on, people, next, was }        -> { ok, rows, ... }             change one alert (adds one line; the old one stays)
//   POST { action: 'changes' }                                  -> { ok, list }                  who changed what, and when
//   v55.83-AIP — the owner's own alerts (sql/v55-83-AIP-own-alerts.sql):
//   POST { action: 'own' }                                      -> { ok, rows, may, people }     his alerts, and what each one finds now
//   POST { action: 'own_try', rule, alert }                     -> { ok, now, blind, look }      what a rule would find now, before it is saved
//   POST { action: 'own_save', alert, was, on, away, rule, people, next } -> { ok, rows, ... }   make or change one (adds a version; the old one stays)
//   POST { action: 'own_changes' }                              -> { ok, list }                  who changed what, and when
//   POST { action: 'list', kind, person, waiting, before }      -> { ok, list, next, names }     every message, newest first, 20 at a time
//   POST { action: 'one', key, earlier }                        -> { ok, one, names }            one message in full, and how far it got with each person
//   v55.83-AMF: { action: 'remove_ask' | 'remove' | 'bring_back', chat, line | whole: true, reason } -> { ok, ... }  delete a message (line) or a whole conversation of anybody, and bring it back
// Reading marks nothing as read and tells nobody: list and one only read. Nothing can be edited here, and what is deleted can be brought back.
// Tables: sql/v55-83-AIJ-alert-rules.sql. Until it is run, and until one person is named in hub_owner, nobody sees the screen.
// SWC-safe: var + string concatenation only.
import { requireSignedIn, guardFail } from '../../../lib/route-guards';
import { ownerCheck, rulesView, saveRule, ruleChanges } from '../../../lib/alert-rules-server';
import { takeAgreementBack } from '../../../lib/agreements-server';
import { askRemove, removeIt, bringBack } from '../../../lib/chat-delete-server'; // v55.83-AMF
import { REMOVE_WHY } from '../../../lib/chat-removed';
import { listMessages, oneMessage } from '../../../lib/all-messages-server';
import { ownView, saveOwn, tryOwn, ownChanges } from '../../../lib/own-alerts-server'; // v55.83-AIP

export var dynamic = 'force-dynamic';
export var revalidate = 0;
export var fetchCache = 'force-no-store';
export var runtime = 'nodejs';
export var maxDuration = 30;

var NO_STORE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: NO_STORE }); }
var SORRY = 'This could not be read right now. Try again.';

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person.' }, 403); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) { body = {}; }
  var action = String(body.action || '');
  var db = who.db; var me = String(who.userId).toLowerCase();

  // the one door: everything below it is for the owner only
  var own = await ownerCheck(db, me);
  if (action === 'me') { return answer({ ok: true, owner: own.ok === true }); }
  if (own.ok !== true) {
    if (own.why === 'read') { return answer({ ok: false, error: SORRY }, 503); }
    return answer({ ok: false, error: 'This screen is only for the owner\'s own sign-in.' }, 403);
  }

  if (action === 'rules' || action === 'save') {
    if (action === 'save') {
      var s = await saveRule(db, me, body, Date.now());
      if (!s.ok) { return answer({ ok: false, error: s.error, stale: s.stale === true }, s.status || 400); }
    }
    var v = await rulesView(db);
    if (!v.ok) { return answer({ ok: false, saved: action === 'save', error: action === 'save' ? 'It is saved, but the list could not be read again. Press Refresh.' : SORRY }, 503); }
    return answer({ ok: true, me: me, rows: v.rows, people: v.people, gone: v.gone, names: v.names });
  }
  if (action === 'changes') {
    var c = await ruleChanges(db);
    if (!c.ok) { return answer({ ok: false, error: SORRY }, 503); }
    return answer({ ok: true, list: c.list, more: c.more });
  }
  if (action === 'own' || action === 'own_save') {
    if (action === 'own_save') {
      var os = await saveOwn(db, me, body, Date.now());
      if (!os.ok) { return answer({ ok: false, error: os.error, stale: os.stale === true }, os.status || 400); }
    }
    var ov = await ownView(db, Date.now());
    if (!ov.ok) { return answer({ ok: false, saved: action === 'own_save', not_ready: ov.why === 'not_ready', error: action === 'own_save' ? 'It is saved, but the list could not be read again. Press Refresh.' : SORRY }, 503); }
    return answer(Object.assign(ov, { me: me }));
  }
  if (action === 'own_try') {
    var ot = await tryOwn(db, body.rule, Date.now(), body.alert);
    return answer(ot.ok ? ot : { ok: false, error: ot.error }, ot.ok ? 200 : ot.status);
  }
  if (action === 'own_changes') {
    var oc = await ownChanges(db);
    if (!oc.ok) { return answer({ ok: false, error: SORRY }, 503); }
    return answer({ ok: true, list: oc.list });
  }
  if (action === 'list') {
    var l = await listMessages(db, body);
    if (!l.ok) { return answer({ ok: false, error: SORRY }, 503); }
    return answer({ ok: true, me: me, list: l.list, next: l.next, names: l.names, now: Date.now() });
  }
  if (action === 'one') {
    var o = await oneMessage(db, body.key, body.earlier);
    if (!o.ok) { return answer({ ok: false, error: o.why === 'gone' ? 'That message is not there.' : o.why === 'bad' ? 'That is not a message.' : SORRY }, o.why === 'gone' ? 404 : o.why === 'bad' ? 400 : 503); }
    return answer({ ok: true, me: me, one: o.one, names: o.names, now: Date.now() });
  }
  if (action === 'agree_back') { // v55.83-AKQ: an agreement that everybody agreed to is deleted by the owner; its conversation keeps the note
    var ab = await takeAgreementBack(db, me, body.id, false, true, body.reason);
    return ab.ok ? answer({ ok: true }) : answer({ ok: false, error: ab.why === 'agree_done' || ab.why === 'not_yours' ? 'This one cannot be deleted here.' : ab.why === 'agree_replaced' ? 'A newer agreement took its place already.' : ab.why === 'agree_reason' ? 'Write the reason why it is deleted.' : ab.why === 'agree_note' ? 'The reason is too long: at most 1,000 letters.' : SORRY }, ab.why === 'read' || ab.why === 'write' ? 503 : 409);
  }
  if (action === 'remove_ask' || action === 'remove' || action === 'bring_back') { // v55.83-AMF: only the owner is here (ownerCheck above), so any conversation
    var may = { boss: true, any: true };
    var g = action === 'remove_ask' ? await askRemove(db, me, body, may) : action === 'remove' ? await removeIt(db, me, body, may, Date.now()) : await bringBack(db, me, body, may);
    var w = REMOVE_WHY[g.why] || [SORRY, 503];
    return g.ok ? answer(g) : answer({ ok: false, error: w[0] }, w[1]);
  }
  return answer({ ok: false, error: 'Unknown action.' }, 400);
}
