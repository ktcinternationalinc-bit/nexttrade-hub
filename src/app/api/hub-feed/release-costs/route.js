// HUB → WAREHOUSE release-costs feed (Max, 10 Dec 2026: "for the close section, you should be able to connect the freight forwarder
// bills and the trucker payment directly ... There should be either a freight forwarder payment and or a trucker payment.")
//
// READ ONLY. GET /api/hub-feed/release-costs?release=1002-1148[&order_id=123]
//   → { ok, release_number, generated_at, freight:[Bill], trucking:[Bill], unsorted:[Bill] }   (the rules: src/lib/release-costs-feed.js)
// For a machine (the Nextrade warehouse), not a person: no Hub sign-in. It is let in ONLY by a long secret in the
// X-Release-Costs-Token header, compared in constant time with WAREHOUSE_RELEASE_COSTS_TOKEN (at least 32 characters).
//   no / short secret configured → 503 (the feed is off) · wrong or missing token → 401 with an empty body.
// X-Release-Source (nextrade-live | nextrade-staging) says which warehouse copy asks; it is logged (staging is allowed).
// Only GET is exported: the token opens nothing else. Nothing is written. Every read is fresh (no Data Cache).
// House rule for API routes: var + concat only.

import { createNoStoreClient as createClient } from '../../../../lib/no-store-db';
import { createHash, timingSafeEqual } from 'node:crypto';
import { buildReleaseCosts, billsOnRelease, cleanRelease, closeCandidates, RELEASE_SOURCES, RELEASE_COSTS_BUILD } from '../../../../lib/release-costs-feed';
import { loadBillCredits } from '../../../../lib/vendor-credits-server';
import { applyVendorWirePaymentDates } from '../../../../lib/vendor-wire-payment-dates';
import { readIn, documentStates, wireProofForRelease } from '../../../../lib/release-wire-server';
import { sameVendor } from '../../../../lib/release-vendor';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';
export const maxDuration = 60;

var FEED_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'X-Release-Costs-Token, X-Release-Source' };
var HUB_URL = String(process.env.NEXT_PUBLIC_APP_URL || 'https://nexttrade-hub.vercel.app').replace(/\/+$/, ''); // the same Hub address the Orders report links to
var PAGE = 1000;
var BILL_COLS = 'id, vendor_name, bill_number, bill_date, currency, total_amount, record_status, deleted_at, validation_status, disputed, attachment_path, bill_type, shipment_direction, release_number, other_reference, warehouse_reference, wave_business_id, shipment_releases:price_check->shipment_releases, shipment_match:price_check->shipment_match';

function feedJson(body, status) { return Response.json(Object.assign({}, body, { api_build_marker: RELEASE_COSTS_BUILD }), { status: status || 200, headers: FEED_HEADERS }); }
function digest(s) { return createHash('sha256').update(String(s), 'utf8').digest(); }

// 'off' (no usable secret configured) | true | false — constant time, the length of the secret is not given away either
function tokenOk(request) {
  var expected = String(process.env.WAREHOUSE_RELEASE_COSTS_TOKEN || '');
  if (expected.length < 32 || /[\r\n]/.test(expected)) { return 'off'; }
  var given = String(request.headers.get('x-release-costs-token') || '');
  var same = timingSafeEqual(digest(given), digest(expected));
  return same && given.length === expected.length;
}

function missingTable(msg) { return /does not exist|schema cache|could not find the table/i.test(String(msg || '')); }

async function readAll(buildQ) {
  var out = []; var from = 0;
  while (out.length < 200000) {
    var res = await buildQ().range(from, from + PAGE - 1);
    if (res.error) { throw new Error(res.error.message); }
    var rows = res.data || []; out = out.concat(rows);
    if (rows.length < PAGE) { break; }
    from += PAGE;
  }
  return out;
}
export async function GET(request) {
  var state = tokenOk(request);
  if (state === 'off') { return feedJson({ ok: false, error: 'the release-costs feed is not configured (WAREHOUSE_RELEASE_COSTS_TOKEN)' }, 503); }
  if (state !== true) {
    console.warn('[release-costs] refused: wrong or missing token');
    return new Response(null, { status: 401, headers: FEED_HEADERS });
  }
  var source = String(request.headers.get('x-release-source') || '').trim().toLowerCase();
  if (RELEASE_SOURCES.indexOf(source) < 0) { return feedJson({ ok: false, error: 'X-Release-Source must be nextrade-live or nextrade-staging' }, 400); }
  var url; try { url = new URL(request.url); } catch (eU) { return feedJson({ ok: false, error: 'bad address' }, 400); }
  var release = cleanRelease(url.searchParams.get('release'));
  var closeIndex = url.searchParams.get('view') === 'close-index' && !url.searchParams.has('release');
  // The current Shipping in Process row travels with the request. Do not rely
  // on a possibly stale previous sync or on a different Warehouse source.
  var encoded = request.headers.get('x-close-orders');
  var scope = new Map();
  if (encoded) {
    try {
      if (encoded.length > 6400) { throw new Error(); }
      var pairs = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
      if (!Array.isArray(pairs) || pairs.length > 100) { throw new Error(); }
      pairs.forEach(function (row) {
        if (!Array.isArray(row) || row.length !== 3 || !cleanRelease(row[0]) || scope.has(cleanRelease(row[0])) ||
            row.some(function (field) { return typeof field !== 'string' || field.length > 255; })) { throw new Error(); }
        scope.set(cleanRelease(row[0]), { freight: row[1], trucking: row[2] });
      });
    } catch (badScope) { return feedJson({ ok: false, error: 'Invalid order scope' }, 400); }
  }
  if (closeIndex && !scope.size) { return feedJson({ ok: false, error: 'Order scope required' }, 400); }
  if (!release && !closeIndex) { return feedJson({ ok: false, error: 'release is required (a release number such as 1002-1234)' }, 400); }
  var orderRaw = String(url.searchParams.get('order_id') || '').trim();
  var orderId = /^\d{1,12}$/.test(orderRaw) ? orderRaw : null;
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return feedJson({ ok: false, error: 'the hub server database connection needs configuration' }, 503);
  }
  var db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  try {
    // 1. the bills (live ones; the release link needs every candidate, as on the Bills screen and in Profitability)
    var bills;
    try { bills = await readAll(function () { return db.from('vendor_bills').select(BILL_COLS + ', original_total_amount').eq('record_status', 'active').order('id'); }); }
    catch (eO) {
      if (!/original_total_amount/.test(String(eO && eO.message))) { throw eO; }
      bills = await readAll(function () { return db.from('vendor_bills').select(BILL_COLS).eq('record_status', 'active').order('id'); }); // agreed-reduction column not there yet: invoiced = total
    }
    // 2. the warehouse shipping rows (for bills that name a container / warehouse reference instead of the release)
    var whRows = [];
    try { whRows = await readAll(function () { return db.from('pl_warehouse_shipping').select('id, source, section, order_id, release_number, release_key, status, in_latest_feed, superseded, conflict, freight_forwarder, trucker_name, freight_invoice, trucking_invoice, invoice_matches, flags, detail').order('id'); }); }
    catch (eW) { if (!missingTable(eW && eW.message)) { throw eW; } whRows = []; }
    if (closeIndex) {
      // One authenticated read per list, independent of payments. No amounts,
      // documents, private IDs, bank or payment details in the batch response.
      var candidates = closeCandidates(bills, whRows).filter(function (c) { return scope.has(c.release); });
      var docs = await documentStates(db, candidates.map(function (c) { return c.bill; }));
      var rows = candidates.map(function (c) {
        return { release: c.release, role: c.role, vendor_matches: sameVendor(scope.get(c.release)[c.role], c.bill.vendor_name), document: docs.get(c.bill.id) };
      });
      return feedJson({ ok: true, view: 'close-index', generated_at: new Date().toISOString(), rows: rows }, 200);
    }
    var mine = billsOnRelease(release, bills, whRows);
    var ids = mine.map(function (b) { return b.id; });
    var files = await documentStates(db, mine);

    var pays = []; var credits = {}; var creditApps = []; var bankLines = {}; var priv = {}; var wireProof = null;
    if (ids.length) {
      // 3. their payments (void ones are dropped by the rules) and vendor credits (a failed credit read stops: never a wrong paid / open)
      pays = await readIn(db, 'vendor_bill_payments', 'id, bill_id, amount, paid_date, bank_transaction_id, method, voided', 'bill_id', ids);
      var cr = await loadBillCredits(db, ids);
      if (cr.error) { throw new Error(cr.error); }
      credits = cr.byBill || {}; creditApps = cr.apps || [];
      // 4. Wire verification is additional evidence. Its failure never hides
      // the underlying ledger or turns a payment into a verified wire.
      var bankIds = Array.from(new Set(pays.filter(function (p) { return p.voided !== true; })
        .map(function (p) { return p.bank_transaction_id; }).filter(Boolean)));
      try { wireProof = await wireProofForRelease(db, files, ids, bankIds, pays); }
      catch (eWires) { wireProof = null; }
      // Preserve the original RTM paid-date lookup even on older schemas.
      if (pays.some(function (p) { return p.method === 'rtm' && p.voided !== true; })) {
        try {
          var proof = wireProof ? wireProof.lines : await readIn(db, 'wire_package_lines', 'id, package_id, bill_id, payment_id, is_open, rtm_paid_date, rtm_file_id, rtm_confirmed_at', 'bill_id', ids);
          var pkgIds = []; proof.forEach(function (l) { if (l.package_id && pkgIds.indexOf(l.package_id) < 0) { pkgIds.push(l.package_id); } });
          var pkgs = wireProof ? Array.from(wireProof.packages.values()) : await readIn(db, 'wire_packages', 'id, status', 'id', pkgIds);
          var attached = {}; pkgs.forEach(function (p) { if (p.status === 'attached') { attached[p.id] = true; } });
          pays = applyVendorWirePaymentDates(pays, proof.filter(function (l) { return attached[l.package_id]; }));
        } catch (eP) { /* keep the Hub payment dates */ }
      }
      // 5. the bank lines the payments sit on: only the bank and a check number; a private account gives neither
      if (bankIds.length) {
        var lines = await readIn(db, 'bank_transactions', 'id, bank_source, check_number, account_id', 'id', bankIds);
        lines.forEach(function (l) { bankLines[l.id] = { bank_source: l.bank_source, check_number: l.check_number, account_id: l.account_id }; });
        var pq = await db.from('plaid_accounts').select('plaid_account_id, is_private').eq('is_private', true);
        if (pq.error) { priv = /is_private/.test(String(pq.error.message || '')) && /does not exist|schema cache/i.test(String(pq.error.message || '')) ? {} : null; }
        else { (pq.data || []).forEach(function (a) { if (a.plaid_account_id) { priv[a.plaid_account_id] = true; } }); }
      }
    }
    var out = buildReleaseCosts({ release: release, bills: mine, payments: pays, credits: credits, creditApps: creditApps, warehouseRows: whRows, bankLines: bankLines, privateAccounts: priv, wireProof: wireProof, files: files, hubUrl: HUB_URL });
    if (scope.has(release)) {
      ['freight','trucking'].forEach(function (role) {
        out[role].forEach(function (bill) { bill.vendor_matches = sameVendor(scope.get(release)[role], bill.vendor_name); });
      });
    }
    console.log('[release-costs] source=' + source + ' release=' + release + (orderId ? ' order_id=' + orderId : '') + ' freight=' + out.freight.length + ' trucking=' + out.trucking.length + ' unsorted=' + out.unsorted.length);
    return feedJson(out, 200);
  } catch (e) {
    console.error('[release-costs] read failed: ' + ((e && e.message) || 'error'));
    return feedJson({ ok: false, error: 'the release-costs feed could not read the Hub' }, 500);
  }
}
