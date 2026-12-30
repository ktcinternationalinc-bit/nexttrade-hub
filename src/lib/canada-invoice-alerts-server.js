// Private Hub alerts only. Reuse the monitor's verified production feed and
// its invoice matches (Release Number and Wave P.O./S.O., including splits).
import { ALERT_RECIPIENTS_DEFAULT, canadaDomestic, nyLocalToUtcMs, stageRank } from './order-lifecycle';
import { canGet, readRule } from './alert-rules-server';
import { MARKS_TABLE, alertIsOn } from './alert-rules';
import { loadUserPermissions, userHasPermission } from './server-permissions';
import { ALERT_LOG, alertLines } from './phone-alerts';

// Warehouse rollout in UTC. The owner also requested one existing shipment.
export const CANADA_INVOICE_ALERTS_FROM = '2026-12-30T16:15:12Z';
const kind = 'canada_invoice';
const clean = v => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
const subjectOf = id => 'CAINV:' + id;
const doneMark = (subject, state) => (state === 'withdrawn' ? 'ca-withdrawn:' : 'ca-done:') + subject;
const retryAfter = 5 * 60000;

function createdAt(order, oldestDay) {
  // A draft becomes an order only when the Warehouse issues its release.
  const raw = String(order.released_at || order.created_at || '').trim();
  if (raw.slice(0, 10) < oldestDay) return null;
  if (/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(raw)) return Date.parse(raw);
  return /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(raw) ? nyLocalToUtcMs(raw) : null;
}

// "Created" includes an active draft or internal review. An approved-only check
// would ask for a second invoice while the first one was still being prepared.
function state(ev) {
  const o = ev.order;
  // Closing a shipment in the Warehouse is independent of issuing its invoice.
  if (o.status === 'cancelled' || /^(0|false|no)$/i.test(clean(o.canada_domestic))) return 'withdrawn';
  if (!canadaDomestic(o) || stageRank(o.status) < 0 || !Array.isArray(ev.invoice?.all) ||
      Number(o.is_draft) === 1 || Number(o.in_house_order) === 1 || /^\s*test\b/i.test(o.customer_name || '') ||
      !clean(o.release_number) || /^\s*IH/i.test(o.release_number)) return null;
  return ev.invoice.all.some(i => (i.record_status || 'active') === 'active') ? 'invoiced' : 'open';
}

async function rows(query) {
  const result = await query;
  if (result?.error || !Array.isArray(result?.data)) throw Error('Canada invoice alert read unavailable');
  return result.data;
}

async function recipient(db) {
  // Pin one office login. Never use a display name, the editable deadline
  // distribution list, a role, or a fallback person.
  const email = ALERT_RECIPIENTS_DEFAULT.find(address => /^jasmine@ktcus\.com$/i.test(address));
  if (!email) return null;
  const users = await rows(db.from('users').select('id,email,active').ilike('email', email).eq('active', true).limit(2));
  if (users.length !== 1 || users[0].email?.toLowerCase() !== email.toLowerCase() || users[0].active !== true) return null;
  const person = users[0].id;
  const ctx = await loadUserPermissions(db, person);
  return canGet('orders', ctx) && canGet('invoice', ctx) && userHasPermission(ctx, 'invoices.create') ? person : null;
}

// Claims and completion records are append-only. A stale claim with no actual
// alert gets one new attempt. Concurrent scans contend for the same primary key.
async function claim(db, subject, mark, people) {
  const result = await db.from(MARKS_TABLE).insert({ mark, what: kind, subject, people });
  if (result?.error?.code === '23505') return false;
  if (!result || result.error) throw Error('Canada invoice alert claim unavailable');
  return true;
}

// Read the indexed history of this alert only. Ordinary US orders should not
// generate more queries as the feed grows. A withdrawn Canada tick can still
// close an earlier alert because the subject is tied to the Warehouse ID.
async function history(db) {
  const result = new Map();
  let after;
  for (;;) {
    let query = db.from(MARKS_TABLE).select('mark,subject,at').eq('what', kind).order('mark').limit(500);
    if (after) query = query.gt('mark', after);
    const records = await rows(query);
    for (const r of records) {
      if (!result.has(r.subject)) result.set(r.subject, []);
      result.get(r.subject).push(r);
    }
    if (records.length < 500) return result;
    after = records.at(-1).mark;
  }
}

export async function observeCanadaInvoices(db, all, env = process.env) {
  const stats = { created: 0, closed: 0, waiting: 0 };
  if (env.VERCEL_ENV !== 'production' || all.cfg?.source !== 'nextrade-live' ||
      !['nextradeindustries.com', 'www.nextradeindustries.com'].includes(all.cfg.host) ||
      all.feed?.ok !== true || all.feed.source !== all.cfg.source) return stats;
  const now = Date.parse(all.generated_at);
  const since = Date.parse(env.CANADA_INVOICE_ALERTS_FROM || CANADA_INVOICE_ALERTS_FROM);
  if (!Number.isFinite(since) || !Number.isFinite(now)) throw Error('Canada invoice alert time unavailable');
  if (now < since) return stats;
  const priorBySubject = await history(db);
  const oldestDay = new Date(since - 86400000).toISOString().slice(0, 10);
  const orders = new Map();
  for (const ev of all.orders || []) {
    const o = ev.order;
    if (!/^[1-9]\d{0,9}$/.test(o?.id)) continue;
    if (!canadaDomestic(o) && !priorBySubject.has(subjectOf(o.id))) continue;
    // Both identifiers must match. A release prefix or customer alone must
    // never include older orders in a new notification rollout.
    const requested = String(o.id) === '1761' && o.release_number === '1001-1706';
    const tracked = priorBySubject.has(subjectOf(o.id));
    const time = createdAt(o, requested || tracked ? '' : oldestDay);
    if (!Number.isFinite(time) || time > now || (time < since && !requested && !tracked)) continue;
    const status = state(ev);
    if (status) orders.set(subjectOf(o.id), { o, status, time });
  }
  let to, setting;
  const subjects = [...orders.keys()];
  for (let i = 0; i < subjects.length; i += 60) {
    const part = subjects.slice(i, i + 60);
    const pending = [];
    for (const subject of part) {
      const { o, status, time } = orders.get(subject);
      const prior = priorBySubject.get(subject) || [];
      if (prior.some(r => r.mark === doneMark(subject) || r.mark === doneMark(subject, 'withdrawn'))) continue;
      if (status !== 'open') {
        if (prior.length && await claim(db, subject, doneMark(subject, status), [])) stats.closed++;
        continue;
      }
      if (prior.some(r => !(Date.parse(r.at) <= now - retryAfter))) continue;
      pending.push({ subject, o, time, attempt: prior.length + 1 });
    }
    if (!pending.length) continue;
    const delivered = new Set((await rows(db.from(ALERT_LOG).select('subject').eq('kind', 'rang')
      .in('subject', pending.map(p => p.subject)).limit(1000))).map(e => e.subject));
    for (const { subject, o, time, attempt } of pending) {
      if (delivered.has(subject)) continue;
      // The owner can pause this one alert, never select other recipients or
      // forward it. Re-enabling does not send orders from the pause.
      setting ??= await readRule(db, kind);
      if (!setting.known) { stats.waiting++; continue; }
      if (!alertIsOn(kind, setting.rule) || (setting.rule?.on_since && !(time >= Date.parse(setting.rule.on_since)))) continue;
      if (to === undefined) to = await recipient(db);
      if (!to) { stats.waiting++; continue; }
      if (!await claim(db, subject, 'ca-invoice:' + subject + ':' + attempt, [to])) continue;
      const customer = clean(o.customer_name).slice(0, 130);
      const payload = {
        kind, id: String(o.id), url: '/?order=' + o.id,
        title: 'Canada domestic inland order ' + clean(o.release_number).slice(0, 70) + ' was created',
        body: (customer ? customer + ' · ' : '') + 'Please create the KTC invoice for this order.'
      };
      // Only a private Hub history line. No notification service or device is involved.
      const [line] = alertLines(payload, [to], [], null, now, subject);
      if (line?.subject !== subject) throw Error('Invalid Canada invoice alert');
      const saved = await db.from(ALERT_LOG).insert(line);
      if (saved?.error || !saved) throw Error('Canada invoice alert write unavailable');
      stats.created++;
    }
  }
  return stats;
}

// The alert list can refresh frequently. Ask only for completion marks, never
// a fresh Warehouse or invoice download. Unknown status leaves the alert open.
export async function completedCanadaInvoices(db, list) {
  const subjects = list.filter(a => a && !a.done_at && a.what === kind && /^CAINV:[1-9]\d{0,9}$/.test(a.subject)).map(a => a.subject);
  const done = {};
  for (let i = 0; i < subjects.length; i += 60) {
    const part = subjects.slice(i, i + 60);
    const keys = part.flatMap(subject => [doneMark(subject), doneMark(subject, 'withdrawn')]);
    const closed = await rows(db.from(MARKS_TABLE).select('mark,subject,at').eq('what', kind).in('mark', keys));
    for (const r of closed) done[r.subject] = { at: r.at, invoiced: r.mark === doneMark(r.subject) };
  }
  return done;
}
