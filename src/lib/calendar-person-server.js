// v55.83-ALV — what each person chose for the own calendar (Max 28 Dec 2026, calendar step 4): the days of US orders and of Egypt shipments
// (two switches, both off until the person switches them on), the language, and the private link for the phone's own calendar.
// It stands in calendar_person (sql/calendar-links.sql), which only the server reads and writes. Before the script was run everything answers
// { ready: false } and the screen shows nothing of it.
// The link: a random secret of 32 bytes. Only its SHA-256 is kept, so it is shown once, when it is made; a new one takes the place of the old
// one, which stops at once. The secret is never written to a log, to an error or to the history: only that a link was made or switched off.
// Server only. Every function answers { ok, ... } and never throws. SWC-safe: var + string concatenation only.
import { createHash, randomBytes } from 'node:crypto';
import { notThere } from './calendar-rules';
import { canGet } from './alert-rules-server';
import { canSeeMoneyModule } from './assistant-guard';

export var TABLE = 'calendar_person';
var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var COLS = 'person_id, us_orders, egypt_orders, lang, link_hash, link_made_at, link_read_at';
var WHY = { bad: 'Something is missing. Please open it again.', read: 'It could not be read. Nothing was changed. Please try again.', write: 'It could not be saved. Nothing was changed. Please try again.',
  not_ready: 'This is not switched on yet.', side: 'You cannot see these orders in the Hub, so they cannot be shown in your calendar.' };
function no(why) { return { ok: false, why: why, error: WHY[why] || WHY.write }; }
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }

// The same doors as the screens themselves: US = the Order Monitor in Accounting, Egypt = Inbound Shipments in Inventory. One never opens the other.
export function sidesFor(ctx) { return { us: canGet('orders', ctx), egypt: canSeeMoneyModule(ctx, ['Inventory']) }; }

export function hashOf(secret) { return createHash('sha256').update(String(secret)).digest('hex'); }
export function newSecret() { return randomBytes(32).toString('hex'); }
export var SECRET = /^[0-9a-f]{64}$/;
export function feedPath(secret) { return '/api/calendar/feed/' + secret + '.ics'; }

async function rowOf(db, me) { return ask(db.from(TABLE).select(COLS).eq('person_id', me).limit(1)); }
function shown(row, may) {
  var r = row || {};
  return { ok: true, ready: true, lang: r.lang || '', may: may, on: { us: may.us && r.us_orders === true, egypt: may.egypt && r.egypt_orders === true }, link: { on: !!r.link_hash, made_at: r.link_hash ? r.link_made_at : null, read_at: r.link_hash ? r.link_read_at : null } };
}
export async function readMine(db, me, ctx) {
  if (!ID.test(me)) { return no('bad'); }
  var r = await rowOf(db, me); if (r.error) { return notThere(r.error) ? { ok: true, ready: false } : no('read'); }
  return shown((r.data || [])[0], sidesFor(ctx));
}
// b = { action: 'lang', lang } | { action: 'orders', side, on } | { action: 'link_new' } | { action: 'link_off' }
export async function changeMine(db, me, ctx, b, nowMs) {
  if (!ID.test(me) || !b) { return no('bad'); }
  var may = sidesFor(ctx); var iso = new Date(Number(nowMs) || Date.now()).toISOString(); var next = null; var secret = ''; var said = '';
  if (b.action === 'lang' && (b.lang === 'en' || b.lang === 'ar')) { next = { lang: b.lang }; }
  if (b.action === 'orders' && (b.side === 'us' || b.side === 'egypt') && typeof b.on === 'boolean') { if (b.on && !may[b.side]) { return no('side'); } next = b.side === 'us' ? { us_orders: b.on } : { egypt_orders: b.on }; }
  if (b.action === 'link_new') { secret = newSecret(); next = { link_hash: hashOf(secret), link_made_at: iso, link_read_at: null, link_hour: null, link_reads: 0 }; said = 'made'; }
  if (b.action === 'link_off') { next = { link_hash: null }; said = 'off'; }
  if (!next) { return no('bad'); }
  var w = await ask(db.from(TABLE).upsert(Object.assign({ person_id: me, updated_at: iso }, next), { onConflict: 'person_id' }).select(COLS)); // one line, only these columns: the others stay as they are
  if (w.error) { return no(notThere(w.error) ? 'not_ready' : 'write'); } var row = (w.data || [])[0]; if (!row) { return no('write'); }
  if (said) { await ask(db.from('audit_log').insert({ table_name: TABLE, record_id: me, action: 'update', changed_by: me, new_values: { phone_link: said } })); }
  return Object.assign(shown(row, may), secret ? { path: feedPath(secret) } : {});
}
