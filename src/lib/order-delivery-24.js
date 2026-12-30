import { canadaDomestic, stageRank } from './order-lifecycle';
import { localTime } from './work-shipping-deadline';

const shipped = stageRank('shipped');
const field = 'customer_email_all_paper_work';
const windowMs = 48 * 60 * 60 * 1000;
const iso = ms => new Date(ms).toISOString();

// Calendar days are stored as local dates. Never reinterpret midnight as UTC
// and accidentally move a shipment to the preceding New York day.
function day(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d/.test(value)) return null;
  if (value.length !== 10) return localTime(value) === null ? null : value.slice(0, 10);
  const ms = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(ms) && iso(ms).slice(0, 10) === value ? value : null;
}

// Stored observations have an explicit timezone, unlike the Warehouse clock.
function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
      || !day(value.slice(0, 10))) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

// The history can contain same-stage saves. Only one unambiguous crossing
// directly into Shipped is evidence, never a later stage or a reopened cycle.
function shipment(order, history, now) {
  if (!Array.isArray(history) || !Number.isFinite(now)) return null;
  let event = null;
  for (const h of history) {
    if (!h || (h.order_id != null && String(h.order_id) !== String(order.id))) continue;
    const from = stageRank(h.previous_status), to = stageRank(h.changed_to);
    if (from >= shipped && to < shipped) return null;
    if (to < shipped || from >= shipped) continue;
    if (event || from < 0 || h.changed_to !== 'shipped') return null;
    const ms = localTime(h.created_at);
    if (ms === null || ms > now) return null;
    event = { ms, day: h.created_at.slice(0, 10) };
  }
  return event;
}

function clientDocuments(stages, start, now, prior) {
  const row = stages.post_loading_documentation;
  const columns = stages.capabilities?.requirement_columns;
  const tracked = (!Object.hasOwn(stages, 'capabilities') || (Array.isArray(columns) && columns.includes(field))) &&
    (!row || (Object.hasOwn(row, field) && row[field] !== undefined));
  const raw = row?.[field] == null ? '' : String(row[field]).trim().toLowerCase();
  const answer = raw === 'n/a' ? 'na' : raw;
  const value = tracked && ['yes','no','na'].includes(answer) ? answer : null;
  const due = start === null ? null : start + windowMs;
  const docs = {
    state: 'review', value, owner: 'Yasmeen Mahmoud',
    shipped_at: start === null ? null : iso(start),
    due_at: due === null ? null : iso(due), marked_at: null, proven_by: null,
  };
  if (value === 'na') return { ...docs, state: 'na' };
  if (start === null) return { ...docs, state: 'unverified' };
  if (!tracked || (answer && !value)) return docs;
  const updated = localTime(row?.updated_at);
  if (row?.updated_at != null && (updated === null || updated > now)) return docs;
  if (value !== 'yes') return { ...docs, state: now > due ? 'overdue' : 'pending' };

  // The operator who owns the deadline need not be the operator who checked
  // the box. This is a checklist observation, never proof of email delivery.
  const previous = instant(prior?.shipped_at) === start ? prior : null;
  const first = instant(previous?.first_yes);
  const open = instant(previous?.last_open);
  if ((previous?.first_yes != null && (first === null || first < start || first > now)) ||
      (previous?.last_open != null && (open === null || open < start || open > now))) return docs;

  if (updated !== null && updated < start) return docs;
  if (row.updated_at == null && row.created_at != null) {
    const created = localTime(row.created_at);
    if (created === null || created < start || created > now) return docs;
  }
  const seen = first ?? now;
  docs.marked_at = iso(seen);
  if (open !== null && open >= seen) return docs;
  // A row that has not changed since the deadline proves Yes by that time.
  // A later edit alone cannot establish when this particular field was set.
  const bound = updated !== null && (open === null || open < updated) ? Math.min(seen, updated) : seen;
  if (bound <= due) {
    docs.state = 'on_time';
    docs.proven_by = iso(bound);
  } else if (open !== null && open >= due) docs.state = 'late';
  return docs;
}

export function deliveryFacts24(o, stagesByStatus, history, nowMs, prior = null) {
  const result = { ship_day: null, client_docs: null, ship_at: null };
  const rank = stageRank(o?.status);
  if (rank < 0 || Number(o.is_draft) === 1 || /^\s*test\b/i.test(o.customer_name || '')) return result;
  const stages = stagesByStatus || {};
  const load = day(stages.shipping_in_process?.load_date);
  const ship = { state: 'pending', date: load, marked_at: null, owner: 'Mahmoud Aman' };
  if (rank < shipped) {
    if (load) result.ship_day = ship;
    return result;
  }

  const event = shipment(o, history, nowMs);
  const reported = day(o.shipped_date);
  result.ship_at = ship.marked_at = event ? iso(event.ms) : null;
  ship.state = 'review';
  if (event && load && load === reported && event.day >= load) {
    ship.state = event.day === load ? 'on_time' : 'late';
  }
  result.ship_day = ship;
  // Keep the actual shipment and mark papers inapplicable for the stored observation as well.
  if (canadaDomestic(o)) {
    result.client_docs = { state: 'na', value: 'na', due_at: null };
    return result;
  }
  // A late Shipped update is still useful for the same-day check, but it
  // cannot restart the customer's 48-hour clock on a different day.
  const start = event && event.day === reported ? event.ms : null;
  result.client_docs = clientDocuments(stages, start, nowMs, prior);
  return result;
}
