// The reads behind invoice-shipping-breakdown.js. Reads only: nothing about an invoice, a bill or an order is changed. Server only (the
// service-role client is passed in). Which bills belong to an order comes from the same functions as the Orders screen.
import { relKey } from './profitability';
import { laneFigures, orderShippingCosts } from './order-shipping-costs';
import { loadOrderBills, loadTerms } from './order-shipping-costs-server';
import { savedShares, sharesOfBill, typedEstimates } from './bill-releases';
import { readIn } from './release-wire-server';
import { releaseRows } from './invoice-shipping-breakdown';

async function sourceInUse(db) {
  var setting = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
  if (setting.error) { throw new Error('The Warehouse copy in use could not be read.'); }
  return (setting.data && setting.data.value) || 'nextrade-staging';
}

// The warehouse order behind each release (its number opens the order). → { RELKEY: order number }, only where there is exactly one.
export async function ordersOfReleases(db, keys) {
  var source = await sourceInUse(db);
  var read = await db.from('pl_warehouse_shipping').select('id,order_id,release_key').eq('source', source).eq('section', 'main').eq('superseded', false).eq('in_latest_feed', true).in('release_key', keys);
  if (read.error) { throw new Error('The orders could not be read.'); }
  var out = {};
  keys.forEach(function (k) { var found = (read.data || []).filter(function (r) { return r.release_key === k && r.order_id; }); if (found.length === 1) { out[k] = String(found[0].order_id); } });
  return out;
}

// The other orders on the same bills: their expected amounts are compared together, so their invoice terms are needed too.
function withOthersOnTheirBills(rows, facts) {
  var found = new Map(rows.map(function (r) { return [r.id, r]; }));
  Array.from(found.values()).forEach(function (row) {
    var match = facts.matched.get(row.id);
    (match ? match.freight.concat(match.trucking) : []).forEach(function (b) {
      b.releases.forEach(function (r) { if (!found.has(r.rowId) && facts.rows.get(r.rowId)) { found.set(r.rowId, facts.rows.get(r.rowId)); } });
    });
  });
  return Array.from(found.values());
}

// releases = [{ key, raw }], parts = { RELKEY: { trucking, freight, other, bond } } as typed in the box on the invoice.
// may = { bills: true when this person may see what a bill cost, openBills: true when the person may open bills }, floor = the first day the person may see.
// db = the database WITHOUT the payroll bills. → [{ release, key, order_known, bills_error, rows, bondCents, empty }]
export async function shippingBreakdown(db, releases, parts, may, floor) {
  var facts = null; var problem = ''; var index = null; var shares = null;
  try {
    facts = await loadOrderBills(db, await sourceInUse(db), false); index = facts.index;
    var mine = releases.map(function (r) { return orderOf(r.key); }).filter(Boolean);
    await loadTerms(db, withOthersOnTheirBills(mine, facts), floor);
    if (may.bills) { shares = await readShares(mine); }
  } catch (e) { facts = null; problem = 'The orders and bills could not be read. Try again.'; } // said on the screen: never "no bill yet"

  function orderOf(key) { var found = index.releases.get(key) || []; return found.length === 1 && !found[0].conflict ? found[0] : null; }
  // the lines and the typed shares of the bills that cover more than one release
  async function readShares(rows) {
    var ids = [];
    rows.forEach(function (row) { var m = facts.matched.get(row.id); (m ? m.freight.concat(m.trucking) : []).forEach(function (b) { if (b.releases.length > 1 && ids.indexOf(b.id) < 0) { ids.push(b.id); } }); });
    if (!ids.length) { return null; }
    var keys = []; rows.forEach(function (row) { var m = facts.matched.get(row.id); (m ? m.freight.concat(m.trucking) : []).forEach(function (b) { b.releases.forEach(function (r) { if (keys.indexOf(r.key) < 0) { keys.push(r.key); } }); }); });
    var read = await Promise.all([
      readIn(db, 'vendor_bill_lines', 'id,bill_id,description,qty,unit,amount', 'bill_id', ids),
      readIn(db, 'vendor_bill_events', 'id,bill_id,kind,details,created_at', 'bill_id', ids),
      readIn(db, 'pl_release_part_estimates', 'release_key,part,amount', 'release_key', keys, 'release_key')
    ]);
    return { lines: read[0], saved: savedShares(read[1].filter(function (e) { return e.kind === 'release_shares'; })), typed: typedEstimates(read[2]) };
  }
  // what one release pays of a bill that covers several (the same shares as on the bill and in Profitability)
  function shareFor(key) { return function (lane) {
    if (!shares || lane.billedCents === null) { return null; }
    var row = orderOf(key); var m = facts.matched.get(row.id); var cents = 0;
    var bills = (m ? m.freight.concat(m.trucking) : []).filter(function (b) { return lane.parts.indexOf(b.kind) >= 0; });
    for (var i = 0; i < bills.length; i++) {
      var b = bills[i];
      if (b.releases.length < 2) { cents += b.cents; continue; }
      var whole = Object.assign({}, b.bill, { total_amount: b.cents / 100, shipment_comparisons: lane.parts.length > 1 ? [{ both: true }] : [] });
      var shared = sharesOfBill(whole, b.releases, shares.lines.filter(function (l) { return String(l.bill_id) === b.id; }), { index: index, typed: shares.typed, saved: shares.saved });
      var own = shared && shared.shares.filter(function (s) { return s.key === key; })[0];
      if (!own) { return null; }
      cents += own.cents;
    }
    return bills.length ? { cents: cents } : null;
  }; }

  return releases.map(function (r) {
    var row = facts ? orderOf(r.key) : null;
    var lanes = row && may.bills ? orderShippingCosts(row, { matched: facts.matched, rows: facts.rows, floor: floor }, function () { return { canOpenBills: may.openBills, canLeave: false }; }).lanes : null;
    var out = releaseRows({ typed: (parts || {})[r.key], lanes: lanes, shareOf: shareFor(r.key),
      figures: row ? { freight: laneFigures(row, 'freight'), trucking: laneFigures(row, 'trucking') } : {},
      billsState: problem ? 'unread' : !may.bills ? 'no_access' : row ? 'none' : 'no_order' });
    return Object.assign({ release: r.raw, key: r.key, order_known: !!row, bills_error: problem || null }, out);
  });
}

export function releaseList(values) {
  var seen = {}; var out = [];
  (Array.isArray(values) ? values : [values]).forEach(function (v) { var raw = String(v || '').trim().slice(0, 40); var key = relKey(raw); if (key && !seen[key]) { seen[key] = true; out.push({ key: key, raw: raw }); } });
  return out.slice(0, 6);
}
