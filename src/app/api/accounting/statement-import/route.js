// v55.83-QC — Manual CSV statement import (Max, Nov 7 11:52: "do we have a
// manual importer of csv if plaid is not working"). Built because Plaid's
// M&T connection delivered ONE transaction across four links — the 2-year
// history comes from the bank's own CSV export instead.
//
// Design rules:
//   - Rows land in bank_transactions SHAPED EXACTLY like Plaid rows
//     (same columns mapPlaidTransaction writes), so categorization, rules,
//     matching, transfers, Wave and every report treat them identically.
//   - Target is an EXISTING connected account (plaid_accounts row) — the
//     import inherits its silo; nothing is ever imported unassigned.
//   - DEDUPE BY DEFICIT: rows are grouped by (date, amount, direction,
//     normalized description); for each group only max(0, csv − stored)
//     rows import. Re-importing the same file adds NOTHING; legitimate
//     same-day identical charges are preserved; overlap with what Plaid
//     already pulled is skipped automatically.
//   - plaid_transaction_id = 'manual-' + sha1(account|key|occurrence):
//     deterministic, so the upsert is idempotent on top of the deficit rule.
//   - Validation never guesses: a bad row is reported, never "fixed".
import { verifiedCaller } from '../../../../lib/verified-caller'; // v55.83-WQ — the route acts only for the verified signed-in person
import { NextResponse } from 'next/server';
import { autoTwinCheck } from '../../../../lib/duplicates-server'; // v55.83-SU
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { assertPermission } from '../../../../lib/server-permissions';
import { audit } from '../../../../lib/audit-server'; // v55.83-QI
import { accountTwins } from '../../../../lib/account-twins-server'; // v55.83-QS
import { pairAcrossDays, markAnswered, onePerPayment, shiftDay, dayOf } from '../../../../lib/bank-same-line'; // v55.83-AIV
import { pairKey } from '../../../../lib/duplicate-detect'; // v55.83-AIV
import { oneTargetPerAccount } from '../../../../lib/bank-sections'; // v55.83-AIV
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { companyById } from '../../../../lib/companies'; // v55.83-TW
import { autoMatchSentWires } from '../../../../lib/wire-auto-match'; // v55.83-RZ
import { autoCloseVendorWires } from '../../../../lib/wire-vendor-auto-close'; // v55.83-ABK
import { autoLinkRtmWirePlans } from '../../../../lib/rtm-wire-plan-server'; // Max 6 Dec — RTM wires set up before the bank line

function db() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
}
function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }
// v55.83-RC — words a statement uses for the line TYPE, not the payee: an
// earlier import that stored one of these lost the real description.
var GENERIC_DESC = /^(|no description|debit|credit|dslip|check|cheque|deposit|withdrawal|transfer|fee|misc|pos|atm|ach|ach debit|ach credit|debit card|credit card|debit card purchase|card|payment|wire|wire in|wire out|incoming wire|outgoing wire|loan pmt|interest|dividend|[0-9 ]+)$/;
function normDesc(x) { return String(x || '').toLowerCase().replace(/\s+/g, ' ').trim().substring(0, 120); }
function isDate(x) { return /^\d{4}-\d{2}-\d{2}$/.test(String(x || '')); }

export async function POST(req) {
  try {
    var body = await req.json();
    var action = body.action;
    var whoWQ = await verifiedCaller(req, body, createClient); // v55.83-WQ (Codex 21 Nov, F3): never a user_id from the request
    if (whoWQ.error) { return NextResponse.json({ ok: false, error: whoWQ.error }, { status: whoWQ.status || 401 }); }
    var userId = whoWQ.userId;
    var d = db();
    if (!userId) { return NextResponse.json({ ok: false, error: 'user_id required.' }, { status: 401 }); }
    // v55.83-QB permission: importing statements is connection management.
    var gate = await assertPermission(d, userId, 'bank.connections', req);
    if (!gate.ok) { return NextResponse.json({ ok: false, error: 'Statement import needs the "Bank: Manage Connections" permission — grant it in Settings → 🏦 Banking & Accounting Access.' }, { status: gate.status || 403 }); }

    if (action === 'targets') {
      var accs = await d.from('plaid_accounts').select('plaid_account_id, name, mask, wave_business_id, connection_id, excluded_wave_business_id');
      if (accs.error?.code === '42703') accs = await d.from('plaid_accounts').select('plaid_account_id, name, mask, wave_business_id, connection_id');
      if (accs.error) { return NextResponse.json({ ok: false, error: accs.error.message }, { status: 400 }); }
      var conns = await d.from('bank_connections').select('id, institution_id, institution_name, status, wave_business_id, created_at');
      if (conns.error) return NextResponse.json({ ok: false, error: conns.error.message }, { status: 400 });
      var cMap = {}; ((conns.data) || []).forEach(function (c) { cMap[c.id] = c; });
      var out = (accs.data || []).filter(function (a) {
        var c = cMap[a.connection_id];
        return c && c.status !== 'archived' && (!a.excluded_wave_business_id || a.excluded_wave_business_id !== (a.wave_business_id || c.wave_business_id));
      }).map(function (a) {
        var c = cMap[a.connection_id] || {};
        return { plaid_account_id: a.plaid_account_id, name: a.name || 'account', mask: a.mask || '',
          institution: c.institution_name || '(bank)', connection_status: c.status || '',
          wave_business_id: a.wave_business_id || c.wave_business_id || null };
      }).filter(function (a) { return !!a.wave_business_id && !/^bc_/.test(a.wave_business_id) && (!body.company_scope || a.wave_business_id === body.company_scope); });
      // v55.83-AIV — an account that is here twice (its statements and its bank link) is ONE choice. A private copy is the one that is
      // used, so its lines stay hidden; which accounts are private is never sent to the screen.
      var privT = await d.from('plaid_accounts').select('plaid_account_id').eq('is_private', true);
      if (privT.error && !/is_private/.test(String(privT.error.message || ''))) { return NextResponse.json({ ok: false, error: privT.error.message }, { status: 400 }); }
      return NextResponse.json({ ok: true, accounts: oneTargetPerAccount(out, conns.data || [], accs.data || [], (privT.data || []).map(function (p) { return p.plaid_account_id; })) });
    }

    // v55.83-QS (Max, Nov 8 01:00: "i need to be able to add a csv file for
    // an account i cannot add from plaid... add a new account such as pnc").
    // A MANUAL account: a real bank_connections + plaid_accounts pair marked
    // status 'manual' (never pulled from Plaid), in the US books, with the
    // last-4 so a later Plaid connection is recognized as the SAME account.
    if (action === 'create_manual_account') {
      var instM = String(body.institution || '').trim().substring(0, 60);
      var nameM = String(body.name || '').trim().substring(0, 80);
      var maskM = String(body.mask || '').replace(/[^0-9]/g, '').slice(-4);
      if (!instM) { return NextResponse.json({ ok: false, error: 'Type the bank name (e.g. PNC).' }, { status: 400 }); }
      // v55.83-TW — the company is always picked on the screen (KTC / Nextrade / RTM); a request without one is refused, never put under KTC
      var compM = companyById(body.wave_business_id);
      if (!compM) { return NextResponse.json({ ok: false, error: 'Pick the company this account belongs to (KTC, Nextrade or RTM).' }, { status: 400 }); }
      var isCardM = body.account_type === 'credit'; // v55.83-TW — a credit card account (its statement rows say in/out themselves)
      if (maskM.length !== 4) { return NextResponse.json({ ok: false, error: 'Type the LAST 4 digits of the account — that is how a later Plaid connection is recognized as the same account (no duplicates).' }, { status: 400 }); }
      // same bank + same last-4 already exists → reuse it, never a second copy
      var manualAccountFields = 'plaid_account_id, name, mask, connection_id, wave_business_id';
      var exM = await d.from('plaid_accounts').select(manualAccountFields + ',excluded_wave_business_id').eq('mask', maskM);
      if (exM.error?.code === '42703') exM = await d.from('plaid_accounts').select(manualAccountFields).eq('mask', maskM);
      var instTokM = (instM.toLowerCase().match(/[a-z0-9]+/) || [''])[0];
      if (!exM.error && exM.data && exM.data.length) {
        var exConns = await d.from('bank_connections').select('id, institution_name, status, wave_business_id').in('id', exM.data.map(function (r) { return r.connection_id; }));
        var exHit = null;
        ((exConns && exConns.data) || []).forEach(function (c0) {
          if (c0.status === 'archived') return;
          var t0 = (String(c0.institution_name || '').toLowerCase().match(/[a-z0-9]+/) || [''])[0];
          if (t0 && t0 === instTokM) {
            exM.data.forEach(function (a0) {
              var company = a0.wave_business_id || c0.wave_business_id;
              if (a0.connection_id === c0.id && a0.excluded_wave_business_id !== company &&
                  (!exHit || company === compM.id)) exHit = { ...a0, wave_business_id: company };
            });
          }
        });
        if (exHit && exHit.wave_business_id && exHit.wave_business_id !== compM.id) { var otherC = companyById(exHit.wave_business_id); return NextResponse.json({ ok: false, error: 'That bank + last 4 is already in the Hub under ' + (otherC ? otherC.label : 'another company') + ' — one account belongs to one company. Nothing was added.' }, { status: 409 }); } // v55.83-TW
        if (exHit) { return NextResponse.json({ ok: true, existing: true, account: { plaid_account_id: exHit.plaid_account_id, name: exHit.name, mask: exHit.mask }, note: 'That account is already in the hub — importing into it.' }); }
      }
      var uid = crypto.randomUUID();
      var connRowM = { plaid_item_id: 'manual-' + uid, access_token: 'manual-no-plaid', institution_name: instM, status: 'manual', wave_business_id: compM.id };
      var connM = await d.from('bank_connections').insert(connRowM).select('id').single();
      if (connM.error && /status|check/i.test(connM.error.message || '')) { // a status rule refuses 'manual' → store as active; the manual- id prefix still keeps Plaid away
        connRowM.status = 'active';
        connM = await d.from('bank_connections').insert(connRowM).select('id').single();
      }
      if (connM.error) { return NextResponse.json({ ok: false, error: 'Could not create the account: ' + connM.error.message }, { status: 400 }); }
      var acctId = 'manual-acct-' + uid;
      var accM = await d.from('plaid_accounts').insert({ connection_id: connM.data.id, plaid_account_id: acctId, name: nameM || (instM + ' account'), official_name: nameM || null, mask: maskM, type: isCardM ? 'credit' : 'depository', subtype: isCardM ? 'credit card' : 'checking', iso_currency: 'USD', is_read_only: true, wave_business_id: compM.id, updated_at: new Date().toISOString() });
      if (accM.error) { return NextResponse.json({ ok: false, error: 'Could not create the account: ' + accM.error.message }, { status: 400 }); }
      await audit(d, userId, 'manual_account_created', 'plaid_account', acctId, { institution: instM, name: nameM, mask: maskM, company: compM.label, credit_card: isCardM });
      return NextResponse.json({ ok: true, created: true, account: { plaid_account_id: acctId, name: nameM || (instM + ' account'), mask: maskM, institution: instM } });
    }

    if (action === 'import_rows') {
      var target = String(body.target_plaid_account_id || '');
      if (!target) { return NextResponse.json({ ok: false, error: 'Pick the account these statement rows belong to.' }, { status: 400 }); }
      var acc = await d.from('plaid_accounts').select('plaid_account_id, name, mask, wave_business_id, connection_id, excluded_wave_business_id').eq('plaid_account_id', target).maybeSingle();
      if (acc.error?.code === '42703') acc = await d.from('plaid_accounts').select('plaid_account_id, name, mask, wave_business_id, connection_id').eq('plaid_account_id', target).maybeSingle();
      if (acc.error || !acc.data || /^bc_/.test(acc.data.wave_business_id)) { return NextResponse.json({ ok: false, error: 'Target account not found.' }, { status: 404 }); }
      var fromPdf = body.source_format === 'pdf';
      var statementMask = fromPdf ? String(body.statement_account_last4 || '') : '';
      if (statementMask && (!/^\d{4}$/.test(statementMask) || acc.data.mask !== statementMask)) {
        return NextResponse.json({ ok: false, error: 'The selected account does not match the last four digits on the PDF statement.' }, { status: 409 });
      }
      var connQ = await d.from('bank_connections').select('id, institution_name, wave_business_id, business_id, status').eq('id', acc.data.connection_id).maybeSingle();
      if (connQ.error) return NextResponse.json({ ok: false, error: connQ.error.message }, { status: 400 });
      var conn = (connQ && connQ.data) || {};
      if (conn.status === 'archived') return NextResponse.json({ ok: false, error: 'This bank link was deleted. Choose an active account.' }, { status: 409 });
      var silo = acc.data.wave_business_id || conn.wave_business_id || null;
      if (body.company_scope && silo !== body.company_scope) return NextResponse.json({ ok: false, error: 'Choose an account for the company shown.' }, { status: 409 });
      if (!silo) { return NextResponse.json({ ok: false, error: 'That account is not assigned to an accounting silo yet — assign it in the Bank tab first (imports must land in a silo).' }, { status: 409 }); }
      if (acc.data.excluded_wave_business_id === silo) return NextResponse.json({ ok: false, error: 'This account was removed from that company. Choose an active account.' }, { status: 409 });

      var rowsIn = Array.isArray(body.rows) ? body.rows : [];
      if (!rowsIn.length) { return NextResponse.json({ ok: false, error: 'No rows to import.' }, { status: 400 }); }
      if (rowsIn.length > 2000) { return NextResponse.json({ ok: false, error: 'Send at most 2,000 rows per request (the importer chunks automatically).' }, { status: 400 }); }

      // Validate — bad rows are REPORTED, never guessed into the books.
      var good = []; var bad = 0; var badWhy = [];
      rowsIn.forEach(function (r0, i0) {
        var dt = String(r0.date || '');
        var dir = r0.direction === 'out' ? 'out' : r0.direction === 'in' ? 'in' : null;
        var amt = r2(r0.amount_abs);
        var nm = String(r0.name || '').trim().substring(0, 300);
        var why = null;
        if (!isDate(dt)) { why = 'row ' + (i0 + 1) + ': date must be YYYY-MM-DD (got "' + dt + '")'; }
        else if (!dir) { why = 'row ' + (i0 + 1) + ': direction must be in or out'; }
        else if (!(amt > 0) || amt > 100000000) { why = 'row ' + (i0 + 1) + ': amount must be a positive number'; }
        else if (!nm) { why = 'row ' + (i0 + 1) + ': empty description'; }
        if (why) { bad++; if (badWhy.length < 5) { badWhy.push(why); } return; }
        var altsIn = Array.isArray(r0.alts) ? r0.alts.slice(0, 20).map(function (a0) { return normDesc(String(a0 || '').substring(0, 120)); }).filter(Boolean) : [];
        good.push({ date: dt, direction: dir, amount_abs: amt, name: nm, alts: altsIn, check_number: String(r0.check_number || '').trim() || null, two_payments: r0.two_payments === true });
      });
      if (!good.length) { return NextResponse.json({ ok: false, error: 'Every row failed validation. ' + badWhy.join(' · ') }, { status: 400 }); }

      var minD = good[0].date; var maxD = good[0].date;
      good.forEach(function (g) { if (g.date < minD) { minD = g.date; } if (g.date > maxD) { maxD = g.date; } });

      // DEFICIT DEDUPE against EVERYTHING already stored for this account in
      // the window — Plaid rows and earlier imports alike.
      // v55.83-QD (Max): CSV and Plaid on the SAME account. Two tiers:
      //   1. EXACT key (date|amount|direction|normalized description) vs
      //      rows from EARLIER IMPORTS — re-importing the same file is a
      //      no-op, while two legit same-day same-amount different-vendor
      //      lines both import.
      //   2. NAMELESS key (date|amount|direction) vs PLAID rows — a bank's
      //      CSV wording never matches Plaid's wording, so overlap with
      //      Plaid is caught by amount+date+direction, counted per
      //      occurrence (legit twins survive because the CSV carries both
      //      lines and Plaid carries both slots).
      // v55.83-QS — look across TWIN accounts (manual PNC •1234 ⇄ Plaid PNC
      // •1234): whichever door a transaction came through, it counts once.
      var twinsI = await accountTwins(d, [target]);
      // v55.83-RC — PAGED (a single request stops at 1,000 rows, so a big
      // re-import used to miss earlier lines and create duplicates), and rows
      // with no review status are no longer dropped from the comparison.
      // v55.83-AIV — one day more on each side: some banks date the link line the day after the statement
      var exRows = [];
      for (var pgE = 0; pgE < 40; pgE++) {
        var exP = await d.from('bank_transactions')
          .select('id, account_id, date, posted_date, amount_abs, direction, name, check_number, iso_currency, pending, plaid_transaction_id, review_status, bank_source, account_type, authorized_date, bank_datetime:raw->>datetime')
          .in('account_id', twinsI[target] || [target]).eq('wave_business_id', silo).gte('date', shiftDay(minD, -1)).lte('date', shiftDay(maxD, 1))
          .order('id', { ascending: true }).range(pgE * 1000, pgE * 1000 + 999);
        if (exP.error) { return NextResponse.json({ ok: false, error: exP.error.message }, { status: 400 }); }
        exRows = exRows.concat(exP.data || []);
        if (!exP.data || exP.data.length < 1000) { break; }
      }
      exRows = exRows.filter(function (t0) { return t0.review_status !== 'duplicate'; });
      var manualCount = {};
      var manualByBase = {}; // v55.83-RC — earlier imports by date|amount|direction (for description repair)
      exRows.forEach(function (t0) {
        var base0 = (t0.posted_date || t0.date) + '|' + r2(t0.amount_abs).toFixed(2) + '|' + t0.direction;
        if (/^manual-/.test(String(t0.plaid_transaction_id || ''))) {
          var k0 = base0 + '|' + normDesc(t0.name); manualCount[k0] = (manualCount[k0] || 0) + 1;
          (manualByBase[base0] = manualByBase[base0] || []).push(t0);
        }
      });
      // v55.83-RC (Max, Nov 8 13:59: "when you do an import for a bank you need
      // to include the transaction description. if i import the same file
      // again, you need to update it to include the description without
      // creating duplicates"). Pass 1 — the SAME line already imported with the
      // same words: kept as is. Pass 2 — the same line (date + amount +
      // direction) imported earlier WITHOUT its real description: its
      // description is repaired in place (one stored line per file line, its
      // category, matches and review untouched). Pass 3 — Plaid already
      // pulled it: kept. Only what is left is new.
      var insCount = {}; var toInsert = []; var skippedExisting = 0; var skippedOneDay = 0; var toCheck = [];
      var manualByKey = {}; var usedRow = {};
      Object.keys(manualByBase).forEach(function (b0) { manualByBase[b0].forEach(function (t1) { var k1 = b0 + '|' + normDesc(t1.name); (manualByKey[k1] = manualByKey[k1] || []).push(t1); }); });
      var leftover = [];
      // a line a person just called a payment of its own waits until the others have found their stored line
      good = good.filter(function (g) { return !g.two_payments; }).concat(good.filter(function (g) { return g.two_payments; }));
      good.forEach(function (g) { // pass 1 — same line, same words
        var k = g.date + '|' + g.amount_abs.toFixed(2) + '|' + g.direction + '|' + normDesc(g.name);
        var hit = (manualByKey[k] || []).filter(function (t1) { return !usedRow[t1.id]; })[0];
        if (hit) { usedRow[hit.id] = true; skippedExisting++; return; }
        leftover.push(g);
      });
      var toRename = []; var leftover2 = [];
      leftover.forEach(function (g) { // pass 2 — same line imported earlier with other (or no) words → repair the description
        var nk = g.date + '|' + g.amount_abs.toFixed(2) + '|' + g.direction;
        // the SAME file line only: the earlier import stored another column of
        // this very line (e.g. "DEBIT" from a Details/Type column) or a blank /
        // generic word — never a different real merchant on the same day+amount.
        var t2 = (manualByBase[nk] || []).filter(function (t1) {
          if (usedRow[t1.id]) { return false; }
          var nd = normDesc(t1.name);
          return GENERIC_DESC.test(nd.replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()) || (g.alts || []).indexOf(nd) >= 0;
        })[0];
        if (t2) {
          usedRow[t2.id] = true; skippedExisting++;
          if (g.name && g.name !== '(no description)' && normDesc(g.name) !== normDesc(t2.name)) { toRename.push({ id: t2.id, name: g.name }); }
          return;
        }
        leftover2.push(g);
      });
      // Pass 3 — the bank link already brought it in: the same day (whatever the words, as before), or one day apart with the same
      // words (v55.83-AIV; lib/bank-same-line.js). The same amount one day apart with OTHER words is asked, never dropped.
      function moneyOf(t0) { return r2(t0.amount_abs).toFixed(2) + '|' + t0.direction; }
      function stored0(t0, i0) { return { id: 's' + i0, key: moneyOf(t0), day: dayOf(t0.posted_date || t0.date), row: t0, near: t0.pending !== true && (t0.iso_currency || 'USD') === 'USD' }; }
      function fromStatement(t0) { return /^manual-/.test(String(t0.plaid_transaction_id || '')); }
      var linkLines = onePerPayment(exRows.filter(function (t0) { return !fromStatement(t0); }).map(stored0), function () { return false; });
      markAnswered(linkLines, exRows.filter(fromStatement).map(stored0));
      // The bank link shows nothing before its first line. A line of that first day may be the statement's line of the day before, or a
      // payment of its own whose twin the link never saw: a person says which.
      if (linkLines.length) {
        var firstL = await d.from('bank_transactions').select('date, posted_date').in('account_id', twinsI[target] || [target]).eq('wave_business_id', silo)
          .not('plaid_transaction_id', 'like', 'manual-%').order('date', { ascending: true }).limit(1);
        if (firstL.error) { return NextResponse.json({ ok: false, error: firstL.error.message }, { status: 400 }); }
        var linkStart = firstL.data && firstL.data[0] ? dayOf(firstL.data[0].posted_date || firstL.data[0].date) : '';
        linkLines.forEach(function (x0) { if (x0.near === true && x0.day <= linkStart) { x0.near = 'ask'; } });
      }
      var answers = pairAcrossDays(leftover2.map(function (g, i0) { return { id: 'r' + i0, key: moneyOf(g), day: g.date, row: g }; }), linkLines, null, 'statement');
      var formatConflicts = []; var answered = [];
      leftover2.forEach(function (g, gi) {
        var nk = g.date + '|' + g.amount_abs.toFixed(2) + '|' + g.direction;
        var k = nk + '|' + normDesc(g.name);
        var ans = answers['r' + gi];
        if (ans && ans.verdict === 'same') { skippedExisting++; if (ans.gap === 1) { skippedOneDay++; } return; } // the bank link already pulled it
        // PDF and CSV descriptions can differ even for the same bank entry.
        // Keep both records untouched when the date/amount match is inconclusive.
        var ambiguous = (manualByBase[nk] || []).some(function (stored) {
          return !usedRow[stored.id] && fromPdf !== /^\[PDF\]/.test(String(stored.bank_source || ''));
        });
        if (ambiguous) {
          if (formatConflicts.length < 5) { formatConflicts.push(g.date + ' · $' + g.amount_abs.toFixed(2) + (g.direction === 'out' ? ' out' : ' in')); }
          return;
        }
        if (ans && ans.verdict === 'check' && !g.two_payments) {
          toCheck.push({ date: g.date, name: g.name, direction: g.direction, amount_abs: g.amount_abs, check_number: g.check_number, hub_date: ans.stored.day, hub_name: ans.stored.row.name || '' });
          return;
        }
        insCount[k] = (insCount[k] || 0) + 1;
        var occ = (manualCount[k] || 0) + insCount[k]; // deterministic + collision-free vs existing manual ids
        var mid = 'manual-' + crypto.createHash('sha1').update(target + '|' + k + '|' + occ).digest('hex');
        if (ans && ans.verdict === 'check') { answered.push({ ptid: mid, stored: ans.stored.row.id }); } // a person said: two payments
        toInsert.push({
          connection_id: acc.data.connection_id || null,
          business_id: conn.business_id || null,
          wave_business_id: silo,
          bank_source: (fromPdf ? '[PDF] ' : '[CSV] ') + (conn.institution_name || 'statement'),
          plaid_transaction_id: mid,
          account_id: target,
          date: g.date,
          posted_date: g.date,
          authorized_date: null,
          amount: g.direction === 'out' ? g.amount_abs : -g.amount_abs, // Plaid convention: positive = money out
          amount_abs: g.amount_abs,
          direction: g.direction,
          iso_currency: 'USD',
          name: g.name,
          merchant_name: null,
          category: '',
          channel: 'statement_import',
          transaction_code: null,
          check_number: g.check_number,
          pending: false,
          pending_transaction_id: null,
          raw: { source: fromPdf ? 'pdf_statement_import' : 'csv_statement_import', imported_by: userId, imported_at: new Date().toISOString() },
          updated_at: new Date().toISOString(),
        });
      });
      if (formatConflicts.length) {
        return NextResponse.json({ ok: false, error: 'Possible PDF/CSV overlap. Review the existing transactions with the same date, amount and direction but different descriptions: ' + formatConflicts.join(', ') + '. Nothing from this batch was saved.' }, { status: 409 });
      }
      var renamed = 0;
      for (var rn = 0; rn < toRename.length; rn++) {
        var rU = await d.from('bank_transactions').update({ name: toRename[rn].name, updated_at: new Date().toISOString() })
          .eq('id', toRename[rn].id).like('plaid_transaction_id', 'manual-%').select('id'); // only lines an IMPORT created
        if (!rU.error && rU.data && rU.data.length) { renamed++; }
      }
      var inserted = 0;
      if (toInsert.length) {
        // Idempotent on plaid_transaction_id, same as the Plaid sync; a
        // re-run never clobbers review status / classification / matches
        // because this payload only carries bank-sourced fields.
        var up = await d.from('bank_transactions').upsert(toInsert, { onConflict: 'plaid_transaction_id' });
        if (up.error) { return NextResponse.json({ ok: false, error: up.error.message }, { status: 500 }); }
        inserted = toInsert.length;
      }
      if (answered.length) { // v55.83-AIV — "two payments" is remembered, so the duplicate list never asks the same question (fail-soft)
        try {
          var newR = await d.from('bank_transactions').select('id, plaid_transaction_id').in('plaid_transaction_id', answered.map(function (a0) { return a0.ptid; }));
          var idOf = {}; ((newR && newR.data) || []).forEach(function (n0) { idOf[n0.plaid_transaction_id] = n0.id; });
          var told = answered.filter(function (a0) { return idOf[a0.ptid]; }).map(function (a0) {
            return { pair_key: pairKey(idOf[a0.ptid], a0.stored), a_id: idOf[a0.ptid], b_id: a0.stored, note: 'Two payments, said at the statement import', dismissed_by: userId };
          });
          if (told.length) { await d.from('bank_duplicate_dismissals').upsert(told, { onConflict: 'pair_key' }); }
        } catch (eTP) { /* the lines are saved; the duplicate list may ask once more */ }
      }
      await audit(d, userId, 'statement_rows_imported', 'plaid_account', target, { source_format: fromPdf ? 'pdf' : 'csv', imported: inserted, skipped_existing: skippedExisting, skipped_one_day_apart: skippedOneDay, asked: toCheck.length, descriptions_updated: renamed, skipped_bad: bad, window: { from: minD, to: maxD } }); // v55.83-QI
      var dupC = null; // v55.83-SU — the duplicate check runs by itself after an upload (fail-soft; before wires are matched)
      if (inserted > 0) { try { dupC = await autoTwinCheck(d, { actorId: userId, budgetMs: 6000 }); } catch (eDu) { dupC = null; } }
      var wireM = null; // v55.83-RZ — imported lines may be the wires we sent: match them (fail-soft)
      if (inserted > 0 && silo === US_WAVE_BUSINESS_ID) { try { wireM = await autoMatchSentWires(d, { actorId: userId, budgetMs: 10000 }); } catch (eWM) { wireM = null; } }
      var wireV = null; // v55.83-ABK — an approved wire straight to a vendor that these lines now show closes by itself (the Hub, not the uploader, is on record)
      if (inserted > 0 && silo === US_WAVE_BUSINESS_ID) { try { wireV = await autoCloseVendorWires(d, { actorId: null, budgetMs: 8000 }); } catch (eWV) { wireV = null; } }
      var rtmW = null; // Max 6 Dec — an RTM wire set up before the bank line links itself when RTM's bank shows the money going out (fail-soft)
      if (inserted > 0 && silo === 'RTM_BOOKS') { try { rtmW = await autoLinkRtmWirePlans(d, { budgetMs: 8000 }); } catch (eRW) { rtmW = null; } }
      return NextResponse.json({ ok: true, imported: inserted, skipped_existing: skippedExisting, descriptions_updated: renamed, skipped_bad: bad,
        skipped_one_day: skippedOneDay, to_check: toCheck, // v55.83-AIV — left out one day apart / not saved until a person says which it is
        rtm_wires_linked: rtmW && rtmW.linked ? rtmW.linked.length : 0,
        wires_matched: wireM ? wireM.matched.length : 0, vendor_wires_closed: wireV && wireV.closed ? wireV.closed.length : 0,
        duplicates_removed: dupC ? dupC.removed : 0, duplicates_to_review: dupC ? dupC.to_review : 0,
        bad_examples: badWhy, window: { from: minD, to: maxD },
        us_books: silo === US_WAVE_BUSINESS_ID, // v55.83-RC — ClickBooks (USA) screens list US-silo accounts only
        account: { name: acc.data.name, mask: acc.data.mask } });
    }

    return NextResponse.json({ ok: false, error: 'Unknown action "' + action + '".' }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e && e.message) || 'Server error' }, { status: 500 });
  }
}
