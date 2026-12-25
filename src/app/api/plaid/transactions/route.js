import { authorizePlaidOperation, plaidJson, plaidError } from '../_auth';
import { mapPlaidTransaction, supersededPendingIds } from '../../../../lib/bank-ingest';
import { readBankJson, projectPlaidAccountMetadata } from '../../../../lib/bank-visibility';
import { accountTwins } from '../../../../lib/account-twins-server'; // v55.83-QS
import { hubNewestForConnection } from '../../../../lib/bank-continue'; // v55.83-SH
import { autoMatchSentWires } from '../../../../lib/wire-auto-match'; // v55.83-RZ — new bank lines → sent wires matched, bills PAID
import { autoLinkRtmWirePlans } from '../../../../lib/rtm-wire-plan-server'; // Max 6 Dec — RTM wires set up before the bank line
import { autoCloseVendorWires } from '../../../../lib/wire-vendor-auto-close'; // v55.83-ABK — new bank lines → approved vendor wires marked sent + paid
import { autoTwinCheck } from '../../../../lib/duplicates-server'; // v55.83-SU — the duplicate check runs by itself after a sync
import { privateScope, dropPrivate } from '../../../../lib/private-accounts-server'; // v55.83-TP — private bank accounts
import { settlePendingLines, oldestPendingDate } from '../../../../lib/pending-settle-server'; // v55.83-TU — pending lines settled every sync
import { runRulesAndRecord } from '../../../../lib/expense-rules-server'; // v55.83-UG — category rules run right after every sync
import { dedupeImportedRows } from '../../../../lib/bank-import-dedupe';
import { shiftDay } from '../../../../lib/bank-same-line'; // v55.83-AIV
import { keepCopiesPrivate } from '../../../../lib/bank-private-copies'; // v55.83-AIV
import { readOverlap } from '../../../../lib/bank-overlap-server';
import {routeBankAccounts} from '../../../../lib/bank-account-routing';
import { guardRowsBeforeWrite } from '../../../../lib/bank-sync-write-guard'; // GM 4 Dec — no write onto a removed link, no pulling a moved line back
import { settlementWarning, bankFreshness, explainQuiet, markNewerHolders } from '../../../../lib/bank-sync-health';
import { markCardCopies } from '../../../../lib/card-copies-server'; // v55.83-AJV — an additional card's charge that also comes in with the main card is counted once
import { saveBankBalances } from '../../../../lib/bank-total-server'; // v55.83-AJR — keep the balance the bank sends with every pull
import { payrollBillScope, payrollFilteredDb, requestNamesPayroll, payrollLinesNote } from '../../../../lib/payroll-bills'; // v55.83-ZD rev3 — payroll bank lines

// v55.83-X — Phase 1 bank ingestion. var + string-concat only (SWC constraint).
var PLAID_BASE = {
  sandbox: 'https://sandbox.plaid.com',
  development: 'https://development.plaid.com',
  production: 'https://production.plaid.com',
};

// POST — pull from Plaid (read-only) and upsert into bank_transactions.
// v55.83-SF (Max Nov 12 09:57: "i synced new transactions ... not getting new transactions") — this route had NO time limit set,
// and since RZ it also runs the wire matcher after saving the bank lines. Give it a full minute, and keep the matcher short.
export var maxDuration = 60;
var ONE_BY_ONE_MAX = 600; // v55.83-ABL — (ACT: no longer a limit) a refused pull is saved in blocks of a sixth of this; only a refused block goes line by line

export async function POST(req) {
  try {
    var access = await authorizePlaidOperation(req, 'bank_transactions.view', true);
    var supabase = access.db;
    var body = await readBankJson(req);
    var connection_id = body.connection_id;
    var start_date = body.start_date;
    // v55.83-QB — Deep re-pull (an explicit start_date backfill) is a
    // CONNECTION-management operation: require bank.connections unless the
    // caller is the cron or a verified super admin. Legacy behavior for
    // normal incremental sync is unchanged.
    if (body && body.start_date && access && access.via !== 'cron' && access.isVerifiedSuperAdmin !== true) {
      try { await authorizePlaidOperation(req, 'bank.connections', false); }
      catch (eQB2) { return plaidJson({ error: 'Deep re-pull history needs the "Bank: Manage Connections" permission — grant it in Settings → 🏦 Banking & Accounting Access.' }, { status: 403 }); }
    }
    var end_date = body.end_date;
    var env = process.env.PLAID_ENV || 'sandbox';
    var base = PLAID_BASE[env] || PLAID_BASE.sandbox;

    var connRes = await supabase.from('bank_connections').select('*').eq('id', connection_id).single();
    if (connRes.data?.status === 'archived') return plaidJson({ error: 'This bank link was deleted.' }, { status: 409 });
    // v55.83-QS — a MANUAL (CSV-only) account has nothing to pull from Plaid.
    if (connRes && connRes.data && (connRes.data.status === 'manual' || /^manual-/.test(String(connRes.data.plaid_item_id || '')))) {
      return plaidJson({ ok: true, manual: true, inserted: 0, synced: 0, note: 'Manual (CSV) account — add its transactions with 📄 Import statement CSV.' });
    }
    if (connRes.error || !connRes.data) return plaidJson({ error: 'Connection not found' }, { status: 404 });
    var conn = connRes.data;
    var bankOnly = /^bc_/.test(conn.wave_business_id);
    if (bankOnly && access.via !== 'cron' && access.isVerifiedSuperAdmin !== true) {
      return plaidJson({ error: 'Only a super admin can sync this bank.' }, { status: 403 });
    }
    // v55.83-DB — never sync an unassigned bank connection (would create untagged transactions that leak across silos)
    if (!conn.wave_business_id) { return plaidJson({ error: 'This bank connection is not assigned to an accounting silo. Assign it (Bank tab -> Unassigned Bank Data) before syncing.' }, { status: 409 }); }

    var today = new Date().toISOString().split('T')[0];
    var thirtyAgo = new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0];

    // v55.83-JR (Codex FAIL) — gap-free INCREMENTAL sync. Normal sync must pull FORWARD from the last
    // successful point, not the UI date window. Resolve the effective start_date in priority order:
    //   1. explicit start_date in the request (a deliberate full re-pull / admin backfill),
    //   2. last_successful_posted_date minus a 7-day overlap (catch late-posting / gap-fill),
    //   3. the admin's initial_backfill_start_date chosen at connect/re-link,
    //   4. 30 days ago (legacy default).
    // The end_date is always today. Ingestion stores the COMPLETE authorized history regardless of the
    // per-user UI visibility window (those are separate — visibility limits what employees SEE).
    var OVERLAP_DAYS = 7;
    var effStart = start_date || null;
    if (!effStart && conn.last_successful_posted_date) {
      effStart = new Date(new Date(conn.last_successful_posted_date).getTime() - OVERLAP_DAYS * 86400000).toISOString().split('T')[0];
    }
    // v55.83-SH (Max Nov 12 10:30: "only sync from last date if i reconnect ... not bring all of it again") — a link that has
    // never finished a sync (a reconnect) continues from the newest transaction the Hub already shows for the same real
    // accounts (minus the overlap). The whole history is pulled only when asked: ⏬ Re-pull history (an explicit start_date).
    var continuedFrom = null; var otherTwinAccts = [];
    try { var hn = await hubNewestForConnection(supabase, conn); otherTwinAccts = hn.others || []; if (!effStart && hn.date) { continuedFrom = hn.date; effStart = new Date(new Date(hn.date).getTime() - OVERLAP_DAYS * 86400000).toISOString().split('T')[0]; } } catch (eHN) { continuedFrom = null; }
    if (!effStart && conn.initial_backfill_start_date) { effStart = String(conn.initial_backfill_start_date).split('T')[0]; }
    if (!effStart) { effStart = thirtyAgo; }
    // v55.83-TU (Max, Nov 17) — reach back to the oldest line still PENDING on the Hub for this link (max 90 days), so this sync
    // learns what became of it (posted, or dropped by the bank). Lines already on the Hub are never doubled (upsert by bank id).
    var ownAccts = [];
    try { var oa = await supabase.from('plaid_accounts').select('plaid_account_id').eq('connection_id', conn.id); ownAccts = ((oa && oa.data) || []).map(function (a) { return a.plaid_account_id; }).filter(Boolean); } catch (eOA) { ownAccts = []; }
    var oldestPend = await oldestPendingDate(supabase, ownAccts, 90);
    if (oldestPend && oldestPend < effStart) { effStart = oldestPend; }
    var effEnd = end_date || today;

    // PAGE through /transactions/get until we've fetched every transaction in the window (Plaid caps a
    // single call at 500). Previously this only fetched offset:0 → a >500 backfill silently imported the
    // first page only. Now loop to total_transactions or fail loudly.
    var allTxns = [];
    var acctsFromPlaid = [];
    var totalAvail = null;
    var offset = 0;
    var pageGuard = 0;
    var data = null;
    var balFetchedAt = new Date().toISOString(); // v55.83-AJR — the balances come with the first page asked below
    while (pageGuard < 60) { // 60 pages * 500 = 30k cap (safety)
      pageGuard = pageGuard + 1;
      var plaidRes = await fetch(base + '/transactions/get', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: process.env.PLAID_CLIENT_ID,
          secret: process.env.PLAID_SECRET,
          access_token: conn.access_token,
          start_date: effStart,
          end_date: effEnd,
          options: { count: 500, offset: offset },
        }),
      });
      data = await plaidRes.json();
      if (data.error_code === 'PRODUCT_NOT_READY') {
        try { await supabase.from('bank_connections').update({ last_sync_status: 'preparing', last_sync_error: 'Plaid is still preparing transactions' }).eq('id', conn.id); } catch (ePrep) {}
        return plaidJson({ pending: true, error_code: 'PRODUCT_NOT_READY', message: 'Your bank is connected. Plaid is still preparing the first batch of transactions (usually under a minute). It will retry automatically.' });
      }
      if (data.error_code) { break; } // handled below
      var pageTxns = data.transactions || [];
      if (offset === 0) { acctsFromPlaid = data.accounts || []; totalAvail = data.total_transactions; }
      allTxns = allTxns.concat(pageTxns);
      if (!data.total_transactions || allTxns.length >= data.total_transactions || pageTxns.length === 0) { break; }
      offset = allTxns.length;
    }
    if (data && data.error_code) {
      // v55.83-JO — ITEM_LOGIN_REQUIRED / PENDING_EXPIRATION mean Plaid needs the user to re-auth this
      // bank (common in production, e.g. after a password change). Surface a re-link CTA + record the
      // error so the connection clearly shows WHY it stopped pulling (this is the "stale at June 11"
      // symptom: the item silently stopped syncing). Other error codes still surface their message.
      var needsRelink = (data.error_code === 'ITEM_LOGIN_REQUIRED' || data.error_code === 'PENDING_EXPIRATION');
      try { await supabase.from('bank_connections').update({ last_sync_status: 'error', last_sync_error: (data.error_message || data.error_code) }).eq('id', conn.id); } catch (eErr) {}
      return plaidJson({ error: data.error_message || data.error_code, error_code: data.error_code, needs_relink: needsRelink, connection_id: conn.id }, { status: 400 });
    }

    // v55.83-JU (Codex) — FAIL LOUD if we hit the page-safety cap before fetching the whole window.
    // Importing a partial set AND advancing last_successful_posted_date would create exactly the
    // silent historical gap we are eliminating. Do NOT upsert or move the marker — tell the admin to
    // narrow the backfill window (or sync in smaller passes).
    if (totalAvail != null && allTxns.length < totalAvail) {
      try { await supabase.from('bank_connections').update({ last_sync_status: 'error', last_sync_error: 'Backfill window too large: ' + totalAvail + ' transactions exceed the ' + (60 * 500) + '-row single-pass cap.' }).eq('id', conn.id); } catch (eCap) {}
      return plaidJson({ error: 'This backfill window has ' + totalAvail + ' transactions — more than one sync can pull in a single pass (' + (60 * 500) + '). Nothing was imported (to avoid a partial/gap). Narrow the backfill start date and try again, or backfill in smaller windows.', total: totalAvail, fetched: allTxns.length, partial: true, api_build_marker: 'v55.83-JU' }, { status: 400 });
    }
    // v55.83-ABL (Max, 3 Dec: "why isn't the sync new transactions working anymore") — the pull above can succeed and still bring
    // nothing new, because the BANK has not handed Plaid anything since its last delivery. Ask Plaid when that was, so the screen
    // can say it instead of looking broken. A free status call; any problem with it never touches the sync (fail-soft).
    var bankFresh = null;
    try {
      var igRes = await fetch(base + '/item/get', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET, access_token: conn.access_token }) });
      var ig = await igRes.json();
      if (ig && !ig.error_code) {
        var igT = (ig.status && ig.status.transactions) || {};
        var igE = (ig.item && ig.item.error) || null;
        bankFresh = bankFreshness({ last_update: igT.last_successful_update || null, last_failed: igT.last_failed_update || null, item_error: igE ? (igE.error_code || 'ERROR') : null, item_error_message: igE ? (igE.error_message || null) : null, consent_expires: (ig.item && ig.item.consent_expiration_time) || null }, new Date());
      }
    } catch (eIG) { bankFresh = null; }
    // v55.83-ACT — a quiet link: was another link to the same bank made since it last got anything? (that is why it went quiet)
    if (bankFresh && bankFresh.quiet && !bankFresh.item_error) {
      try {
        var nq = supabase.from('bank_connections').select('id, created_at, status').neq('id', conn.id).neq('status', 'archived').neq('status', 'manual');
        nq = conn.institution_id ? nq.eq('institution_id', conn.institution_id) : nq.eq('institution_name', conn.institution_name || '');
        var nr = await nq;
        // 5 Dec — does a newer link hold every account (last 4) of this one? Then there is nothing to do; if not, reconnect.
        if (!nr.error && nr.data && nr.data.length) {
          try {
            var nAcc = await supabase.from('plaid_accounts').select('connection_id, mask').in('connection_id', [conn.id].concat(nr.data.map(function (c) { return c.id; })));
            if (!nAcc.error) { nr.data = markNewerHolders(conn.id, nr.data, nAcc.data || []); }
          } catch (eNA) { /* unknown: treated as holding the accounts, as before */ }
        }
        if (!nr.error) { bankFresh = explainQuiet(bankFresh, nr.data || []); }
      } catch (eNQ) { /* the plain quiet note stays */ }
    }
    var rawTxns = allTxns; // v55.83-JR — ALL pages, not just the first 500
    // Index Plaid accounts so each transaction knows its account type/subtype
    // (depository vs credit). Credit/loan accounts get flagged unsupported.
    var accountsById = {};
    (acctsFromPlaid || []).forEach(function (a) { if (a && a.account_id) accountsById[a.account_id] = a; });

    // v55.83-IV — ACCOUNT-LEVEL silo: build a map of plaid_account_id -> wave_business_id from the
    // per-account assignment, so each transaction is stamped by its OWN account (6338 vs 6353), not
    // the whole connection. Also UPSERT plaid_accounts (names/masks) WITHOUT clobbering the assignment.
    var acctSiloMap = {};
    var paRes = await supabase.from('plaid_accounts').select('plaid_account_id, wave_business_id, excluded_wave_business_id').eq('connection_id', conn.id);
    if (paRes.error?.code === '42703') {
      paRes = await supabase.from('plaid_accounts').select('plaid_account_id, wave_business_id').eq('connection_id', conn.id);
    }
    if (paRes.error) return plaidJson({ error: 'Could not check company assignments for this bank link.' }, { status: 503 });
    var excludedAccounts = new Set();
    (paRes.data || []).forEach(function (a) {
      if (a.wave_business_id) acctSiloMap[a.plaid_account_id] = a.wave_business_id;
      if (a.excluded_wave_business_id && a.excluded_wave_business_id === (a.wave_business_id || conn.wave_business_id)) {
        excludedAccounts.add(a.plaid_account_id);
      }
    });
    const routing=routeBankAccounts(paRes.data||[],acctsFromPlaid||[],rawTxns,bankOnly?conn.wave_business_id:null);
    rawTxns=routing.allowed;
    acctSiloMap=routing.owners;
    for(const id of routing.waiting)excludedAccounts.add(id);
    if (acctsFromPlaid && acctsFromPlaid.length) {
      var paRows = acctsFromPlaid.map(function (a) {
        return { connection_id: conn.id, ...(bankOnly ? { wave_business_id: conn.wave_business_id, is_private: true } : {}), plaid_account_id: a.account_id, name: a.name || null, official_name: a.official_name || null, mask: a.mask || null, type: a.type || null, subtype: a.subtype || null };
      });
      // upsert names/masks; assignment columns are intentionally NOT in the payload so existing
      // wave_business_id assignments are preserved across syncs.
      const accountSave = await supabase.from('plaid_accounts').upsert(paRows, { onConflict: 'plaid_account_id' });
      if (accountSave?.error) return plaidJson({ error: 'Could not confirm the bank account assignment. Review this connection before importing.' }, { status: 409 });
    }
    // v55.83-AJR (Max, 24 Dec) — the bank sends each account's balance with every pull. Until now only the names were kept, so a saved
    // balance was as old as the day the bank was linked. Keep it, dated with the bank's own last delivery to this link. Only a balance
    // newer than the one on file is written, only on this link's own rows, and a problem here never stops the pull. If the bank
    // delivered again after the balances were asked for, nothing is saved this time: an older balance never gets a newer date.
    var balSave = null;
    try { balSave = await saveBankBalances(supabase, conn.id, acctsFromPlaid, bankFresh && bankFresh.last_update ? bankFresh.last_update : null, new Date().toISOString(), balFetchedAt); }
    catch (eBalSave) { balSave = { saved: 0, error: 'failed' }; }
    if (balSave && balSave.error) { console.error('[plaid/transactions] the bank balances were not saved: ' + balSave.error); }

    // v55.83-AIV — before any line is saved: an account that is private in the Hub stays private on this link too
    if (!bankOnly && acctsFromPlaid && acctsFromPlaid.length) {
      try { await keepCopiesPrivate(supabase, acctsFromPlaid.map(function (a) { return a.account_id; })); }
      catch (ePC) { return plaidJson({ error: 'Bank import paused. The Hub could not check which accounts are private. No transactions were saved by this pull. Try again.' }, { status: 503 }); }
    }

    var rows = rawTxns.map(function (t) { return mapPlaidTransaction(t, conn, accountsById, acctSiloMap); });

    // v55.83-QD (Max, Nov 7 11:59): "imports and plaid can be done for same
    // account and any duplicates to be flagged and ignored." The importer
    // already skips what Plaid pulled; this is the OTHER direction — a Plaid
    // sync skips transactions the CSV already brought in. Match is COUNTED
    // per (account, posted date, amount, direction) — descriptions differ
    // between a bank's CSV and Plaid, so the name is deliberately not part
    // of the key; the counting keeps legitimate same-day twins (the CSV had
    // both lines, so both slots exist). Stateless and deterministic: every
    // sync re-derives the same skips. Fail before writes if a lookup is incomplete.
    // v55.83-AIV (Max, 23 Dec: "always check for duplicates and filter out the duplicates") — PNC's link dates every line one day after
    // the statement, so the day before and after are looked at too, with the words compared (lib/bank-same-line.js).
    var manualDeduped = 0, oneDayApart = 0, twinsToCheck = 0;
    try {
      if (rows.length > 0) {
        var mdAccts = {}, days = [];
        rows.forEach(function (r) {
          var day = r.posted_date || r.date;
          if (!r.account_id || !r.plaid_transaction_id || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Incomplete bank line');
          mdAccts[r.account_id] = true;
          days.push(day);
        });
        days.sort();
        var mdMin = shiftDay(days[0], -1), mdMax = shiftDay(days[days.length - 1], 1);
        var twinsMD = await accountTwins(supabase, Object.keys(mdAccts), true);
        var asPlaid = {};
        Object.keys(mdAccts).forEach(function (pa) {
          twinsMD[pa].forEach(function (tw) {
            if (asPlaid[tw] && asPlaid[tw] !== pa) throw new Error('Ambiguous account match');
            asPlaid[tw] = pa;
          });
        });
        var lookIds = Object.keys(asPlaid);
        // Recheck aliases after saving account metadata, even on the very first sync.
        otherTwinAccts = lookIds.filter(function (x) { return !mdAccts[x]; });
        function overlapQuery(ids) {
          return supabase.from('bank_transactions')
            .select('id, account_id, date, posted_date, amount_abs, direction, plaid_transaction_id, pending, review_status, name, iso_currency, wave_business_id', { count: 'exact' })
            .in('account_id', ids)
            .or('and(posted_date.gte.' + mdMin + ',posted_date.lte.' + mdMax + '),and(posted_date.is.null,date.gte.' + mdMin + ',date.lte.' + mdMax + ')');
        }
        var manualRows = await readOverlap(function () { return overlapQuery(Object.keys(mdAccts)).like('plaid_transaction_id', 'manual-%'); });
        var oldRows = otherTwinAccts.length ? await readOverlap(function () { return overlapQuery(otherTwinAccts); }) : [];
        var seenRows = manualRows.concat(oldRows);
        if (seenRows.length) {
          var knownIds = {};
          for (var ki = 0; ki < rows.length; ki += 200) {
            var known = await supabase.from('bank_transactions').select('plaid_transaction_id', { count: 'exact' }).in('plaid_transaction_id', rows.slice(ki, ki + 200).map(function (r) { return r.plaid_transaction_id; }));
            if (known.error || !known.data || known.count !== known.data.length) throw new Error('Could not verify existing bank identities');
            known.data.forEach(function (r) { knownIds[r.plaid_transaction_id] = true; });
          }
          var deduped = dedupeImportedRows(rows, seenRows, asPlaid, knownIds, { oneDay: true, coverFrom: effStart });
          rows = deduped.rows; manualDeduped = deduped.skipped;
          oneDayApart = deduped.one_day; twinsToCheck = deduped.to_check;
        }
      }
    } catch (eMD) {
      return plaidJson({ error: 'Bank import paused. The Hub could not verify duplicates. No transactions were saved by this pull. Check the linked accounts and retry.' }, { status: 503 });
    }

    // GM 4 Dec (review a04ea90f) — re-checked right before the write: a link removed during this pull saves nothing, and a line that
    // already sits on another link (moved there by the duplicate-link clean-up) keeps it. lib/bank-sync-write-guard.js
    var writeGuard = await guardRowsBeforeWrite(supabase, conn.id, rows);
    if (writeGuard.stop) { return plaidJson({ error: writeGuard.error, archived: writeGuard.archived === true }, { status: writeGuard.status || 409 }); }
    rows = writeGuard.rows;
    var keptOnOtherLink = writeGuard.kept_on_other_link;

    var synced = 0;
    var refused = []; // v55.83-ABL — lines the database would not take (the rest of the pull is still saved)
    // v55.83-ABL — how many of these lines are NEW to the Hub (the rest were already here and are only refreshed). "34 processed"
    // read like 34 new lines when the bank had sent nothing new at all. A failed count is null, never a guess.
    var newLines = 0;
    try {
      var haveIds = {};
      for (var hi = 0; hi < rows.length; hi += 200) {
        var hv = await supabase.from('bank_transactions').select('plaid_transaction_id').in('plaid_transaction_id', rows.slice(hi, hi + 200).map(function (r) { return r.plaid_transaction_id; }));
        if (hv.error) { throw new Error('count'); }
        (hv.data || []).forEach(function (r) { haveIds[r.plaid_transaction_id] = true; });
      }
      newLines = rows.filter(function (r) { return !haveIds[r.plaid_transaction_id]; }).length;
    } catch (eNL) { newLines = null; }
    if (rows.length > 0) {
      // onConflict on plaid_transaction_id => idempotent dedupe. Payload carries
      // only bank-sourced fields, so a re-sync never clobbers a user's review
      // status / classification / links.
      var up = await supabase.from('bank_transactions').upsert(rows, { onConflict: 'plaid_transaction_id' });
      if (up.error) {
        // v55.83-ABL — the database refused the batch. It used to stop here, so ONE refused line (seen live: the database's own
        // duplicate rule tripping on a line that two links of the same account both hold) froze the whole link for weeks.
        // Now the lines are saved one by one: the good ones go in, the refused ones are counted and named, and the link's
        // continue-date is NOT moved forward (below), so the refused lines are asked for again on every later sync.
        console.error('[plaid] upsert error:', up.error.message);
        // v55.83-ACT (review 4 Dec) — a refused line holds the continue-date back, so each later pull is bigger; past 600 lines the
        // sync used to fail outright and the link froze again. Now the pull is saved in blocks of 100 lines: a block that goes in is
        // done in one step, and only a refused block is tried line by line (fast enough for any size).
        var savedOne = 0;
        var blockN = Math.max(1, Math.round(ONE_BY_ONE_MAX / 6));
        for (var bi = 0; bi < rows.length; bi += blockN) {
          var block = rows.slice(bi, bi + blockN);
          var bk = block.length < rows.length ? await supabase.from('bank_transactions').upsert(block, { onConflict: 'plaid_transaction_id' }) : up;
          if (!bk.error) { savedOne = savedOne + block.length; continue; }
          for (var ri = 0; ri < block.length; ri++) {
            var one = await supabase.from('bank_transactions').upsert([block[ri]], { onConflict: 'plaid_transaction_id' });
            if (one.error) { refused.push({ date: block[ri].posted_date || block[ri].date || null, amount: block[ri].amount_abs, reason: String(one.error.message || 'refused').substring(0, 200) }); }
            else { savedOne = savedOne + 1; }
          }
        }
        if (savedOne === 0) { return plaidJson({ error: up.error.message, refused: refused.length }, { status: 500 }); }
        synced = savedOne;
      } else {
        synced = rows.length;
      }
    }

    // v55.83-TU — pending lines that have POSTED (or that the bank dropped) are settled: a person's category / review moves to
    // the posted line and the pending copy is filed away in the duplicates log (restorable) — never deleted outright, never
    // double-counted. WC preserves an already-linked pending UUID for an exact same-money bank replacement;
    // conflicting work and changed amounts require review. (Was: a hard delete of the pending row.)
    var superseded = supersededPendingIds(rawTxns);
    var pendingSettled = null;
    try {
      var acctSet = {}; ownAccts.forEach(function (a) { if (!excludedAccounts.has(a)) acctSet[a] = true; }); rawTxns.forEach(function (t) { if (t && t.account_id) { acctSet[t.account_id] = true; } });
      var reported = {}; (acctsFromPlaid || []).forEach(function (a1) { if (a1 && a1.account_id && !excludedAccounts.has(a1.account_id)) { reported[a1.account_id] = true; } }); // only active accounts the bank reported this sync
      pendingSettled = await settlePendingLines(supabase, { rawTxns: rawTxns, accountIds: Object.keys(acctSet), windowStart: effStart, windowEnd: effEnd, reportedAccounts: reported, budgetMs: 6000 });
    } catch (ePS) { pendingSettled = null; }

    // v55.83-RZ (Max: "when the wire is actually sent and you see a transaction for that amount ... automatically match") —
    // fail-soft: a matcher problem never fails the bank sync.
    var wireMatch = null;
    // v55.83-SU (Max, Nov 15: "yes - also if bank linked twice it should know and prevent duplicates") — BEFORE anything is
    // matched to the new lines: the same bank line arriving through a second connection of the same account is cleared
    // (kept on file, restorable); anything less certain is only counted for a person. Fail-soft.
    var dupCheck = null;
    if (synced > 0 && !bankOnly) { try { dupCheck = await autoTwinCheck(supabase, { actorId: null, budgetMs: 5000 }); } catch (eDC) { dupCheck = null; } }
    if (synced > 0 && !bankOnly) { try { wireMatch = await autoMatchSentWires(supabase, { actorId: null, budgetMs: 4000 }); } catch (eWM) { wireMatch = null; } }
    // v55.83-ABK — after the sent wires: an approved wire straight to a vendor that the bank now shows (amount + vendor) closes by itself. Fail-soft.
    var wireClose = null;
    if (synced > 0 && !bankOnly) { try { wireClose = await autoCloseVendorWires(supabase, { actorId: null, budgetMs: 4000 }); } catch (eWC) { wireClose = null; } }
    // Max 6 Dec — an RTM wire set up before the bank line links itself once RTM's bank shows the money going out. Fail-soft.
    var rtmWires = null;
    if (synced > 0 && !bankOnly) { try { rtmWires = await autoLinkRtmWirePlans(supabase, { budgetMs: 4000 }); } catch (eRW) { rtmWires = null; } }
    // v55.83-UG — new lines arrive already categorized where a rule matches (blanks only; fail-soft — never blocks the sync)
    var rulesRun = null;
    if (synced > 0 && !bankOnly) { try { rulesRun = await runRulesAndRecord(supabase, 'bank sync'); } catch (eRR) { rulesRun = null; } }
    // v55.83-AJV — the last step, when the pending lines are settled and the categories are written: the second copy of an additional
    // card's charge (it comes in with the main card's feed too) is marked as a duplicate. Fail-soft; the next pull tries again.
    var cardCopy = null;
    if (synced > 0 && !bankOnly) { try { cardCopy = await markCardCopies(supabase, { connectionId: conn.id, accountIds: rawTxns.map(function (t) { return t && t.account_id; }), since: effStart }); } catch (eCC) { cardCopy = null; } }

    // v55.83-JR — compute the newest posted date overall + per account, and STORE the incremental
    // markers so the next sync pulls forward from here (the cursor for /transactions/get). Stored only
    // AFTER the upsert succeeded above (so a failed write never advances the marker → no gaps).
    var newestOverall = conn.last_successful_posted_date ? String(conn.last_successful_posted_date).split('T')[0] : null;
    var newestByAccount = {};
    rawTxns.forEach(function (t) {
      var d = (t.date || '').substring(0, 10);
      if (!d) { return; }
      if (!newestOverall || d > newestOverall) { newestOverall = d; }
      var aid = t.account_id;
      if (aid && (!newestByAccount[aid] || d > newestByAccount[aid])) { newestByAccount[aid] = d; }
    });
    var settlementIssue = settlementWarning(pendingSettled);
    // v55.83-ABL — what the link shows afterwards: refused lines, a bank that needs a new login, or a bank that has gone quiet
    var refusedNote = refused.length ? (refused.length + ' bank line(s) were refused by the database and are asked for again on the next sync: ' + refused[0].reason) : null;
    var freshNote = bankFresh && bankFresh.note ? bankFresh.note : null;
    var linkNote = [routing.waiting.size?'Choose the company for each new account in Bank accounts. Unassigned transactions are paused.':null,settlementIssue, refusedNote, freshNote].filter(function (x) { return !!x; }).join(' · ') || null; // ACT — every note shows (the first used to hide the others)
    var connPatch = { last_synced: new Date().toISOString(), last_sync_status: settlementIssue ? 'partial' : 'ok', last_sync_error: linkNote, last_successful_plaid_sync_at: new Date().toISOString() };
    if (newestOverall && !refused.length && !routing.waiting.size) { connPatch.last_successful_posted_date = newestOverall; }
    // schema-safe: if the JR columns aren't present yet, retry with the base fields only — but DO NOT
    // pretend the markers saved. v55.83-JT (Codex) — surface markers_persisted:false so the UI warns the
    // admin (otherwise the next sync silently falls back to the legacy 30-day window = the gap we fix).
    var markersPersisted = true;
    var markerError = null;
    var cu = await supabase.from('bank_connections').update(connPatch).eq('id', conn.id);
    if (cu && cu.error) {
      markersPersisted = false;
      markerError = cu.error.message || 'marker columns missing';
      try { await supabase.from('bank_connections').update({ last_synced: new Date().toISOString(), last_sync_status: settlementIssue ? 'partial' : 'ok', last_sync_error: linkNote }).eq('id', conn.id); } catch (eBase) {}
    }

    return plaidJson({
      duplicates_removed: dupCheck ? dupCheck.removed : 0, duplicates_to_review: dupCheck ? dupCheck.to_review : 0, // v55.83-SU
      awaiting_assignment:routing.waiting.size,
      card_copies_marked: cardCopy ? cardCopy.marked : 0, card_copies_left: cardCopy ? cardCopy.left : 0, // v55.83-AJV — marked by the Hub / left for a person, because somebody worked on that copy
      card_copies_error: cardCopy && cardCopy.error ? cardCopy.error : null,
      synced: synced,
      refused: refused.length, refused_lines: refused.slice(0, 20), // v55.83-ABL
      new_lines: newLines == null ? null : Math.max(0, Math.min(newLines, synced)), // v55.83-ABL — lines the Hub did not have before this sync
      bank_freshness: bankFresh, // v55.83-ABL — when the bank last gave Plaid fresh data
      balances_saved: balSave ? balSave.saved : 0, // v55.83-AJR — account balances that were newer than the ones on file
      balances_error: balSave && balSave.error ? balSave.error : null, // read | write | failed: the pull went on, the balances stayed as they were
      superseded: superseded.length,
      pending_settled: pendingSettled, // v55.83-TU
      settlement_warning: settlementIssue,
      rules_filled: rulesRun && !rulesRun.error ? (rulesRun.applied || 0) : null, // v55.83-UG
      accounts: projectPlaidAccountMetadata(acctsFromPlaid.filter(a => !excludedAccounts.has(a.account_id))),
      total: totalAvail,
      pages: pageGuard,
      window: { start: effStart, end: effEnd, incremental: !start_date },
      newest_posted_date: newestOverall,
      newest_by_account: newestByAccount,
      markers_persisted: markersPersisted,
      marker_error: markerError,
      one_day_apart: oneDayApart, same_amount_to_check: twinsToCheck, // v55.83-AIV — left out, one day apart / saved, but a person should look
      manual_deduped: manualDeduped, // v55.83-QD — flagged + ignored CSV twins (SH: + lines already on the Hub from the older link)
      continued_from: continuedFrom, // v55.83-SH
      kept_on_other_link: keptOnOtherLink, // GM 4 Dec — lines already on another link: refreshed, left where they sit
      wires_matched: wireMatch ? wireMatch.matched.length : 0, // v55.83-RZ
      vendor_wires_closed: wireClose && wireClose.closed ? wireClose.closed.length : 0, // v55.83-ABK
      rtm_wires_linked: rtmWires && rtmWires.linked ? rtmWires.linked.length : 0 // Max 6 Dec
    });
  } catch (e) {
    return plaidError(e);
  }
}

// GET — read stored transactions (no Plaid call). Filter by connection / review_status.
export async function GET(req) {
  try {
    var access = await authorizePlaidOperation(req, 'bank_transactions.view', false);
    var supabase = access.db;
    var payZD = await payrollBillScope(supabase, access.profileId); if (payZD.error) { return plaidJson({ error: payZD.error }, { status: payZD.status }); } // v55.83-ZD rev3 — payroll bank lines: super admin + P&L only
    supabase = payrollFilteredDb(supabase, payZD);
    var url = new URL(req.url);
    var connectionId = url.searchParams.get('connection_id');
    var reviewStatus = url.searchParams.get('review_status');
    var query = supabase.from('bank_transactions').select('*').order('posted_date', { ascending: false, nullsFirst: false });
    if (connectionId) query = query.eq('connection_id', connectionId);
    if (reviewStatus) query = query.eq('review_status', reviewStatus);
    var r = await query.limit(500);
    if (r.error) return plaidJson({ error: r.error.message }, { status: 500 });
    // v55.83-TP (Codex QA, Max Nov 17) — a PRIVATE account's lines only for the super admin / people granted 'bank.view_private'
    var scopeP = await privateScope(supabase, access.profileId);
    if (scopeP.error) return plaidJson({ error: scopeP.error + ' — nothing is shown rather than a private line.' }, { status: 503 });
    r.data = dropPrivate(r.data, scopeP);
    if (access.isVerifiedSuperAdmin !== true) r.data = r.data.filter(t => !/^bc_/.test(t.wave_business_id));
    return plaidJson({ transactions: r.data, payroll_lines_note: payrollLinesNote(payZD) });
  } catch (e) {
    return plaidError(e);
  }
}
