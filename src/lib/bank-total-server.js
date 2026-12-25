// The places the bank total touches the database (Max, 24 Dec 2026). The rule itself is in bank-total.js.
// Server-safe (no 'use client'). var + concatenation only.
import { bankTotal, balancesToSave, investmentBanksOf, leftOutCount, isPayrollAccountName } from './bank-total';

var ACCOUNT_COLS = 'plaid_account_id, connection_id, name, official_name, mask, type, current_balance, iso_currency, updated_at';

// The bank money of one company. Throws when the accounts cannot be read (the caller shows no balance row then).
//   opts.keep(rows) → the rows this reader may see. Not given → all rows.
//   opts.today      → 'YYYY-MM-DD' (the Hub's day)
// Returns what bankTotal returns, plus private_hidden: how many accounts that would be in the total were left out for this reader.
export async function readBankTotal(db, companyId, opts) {
  var o = opts || {};
  var ac = await db.from('plaid_accounts').select(ACCOUNT_COLS + ', excluded_wave_business_id').eq('wave_business_id', companyId);
  // a database from before "Unlink from company" has no such column: then no row can have been removed
  if (ac && ac.error && /excluded_wave_business_id/.test(String(ac.error.message || ''))) { ac = await db.from('plaid_accounts').select(ACCOUNT_COLS).eq('wave_business_id', companyId); }
  if (!ac || ac.error) { throw new Error('The bank accounts could not be read.'); }
  var all = ac.data || [];
  var seen = typeof o.keep === 'function' ? (o.keep(all) || []) : all;
  // every link of the company, also of rows the reader may not see: only to know at which bank an investment account sits
  var ids = {};
  all.forEach(function (a) { if (a && a.connection_id) { ids[a.connection_id] = true; } });
  var inst = {}; var dead = {};
  var idList = Object.keys(ids);
  if (idList.length) {
    // not readable → no bank is known, and the last 4 digits alone decide which copies are one account
    try {
      var cn = await db.from('bank_connections').select('id, institution_name, status').in('id', idList);
      if (cn && !cn.error) {
        (cn.data || []).forEach(function (c) { if (c && c.id) { inst[c.id] = c.institution_name || ''; if (c.status === 'archived') { dead[c.id] = true; } } });
      }
    } catch (eInst) { inst = {}; dead = {}; }
  }
  var out = bankTotal(seen, { institutions: inst, today: o.today, companyId: companyId, investmentBanks: investmentBanksOf(all, inst), deadLinks: dead });
  if (out) { out.private_hidden = leftOutCount(all, seen, { institutions: inst, companyId: companyId, deadLinks: dead }); }
  return out;
}

// The bank money as ONE reader may see it. The forecast calls only this, so the filtering cannot be forgotten at the call.
//   opts.privateScope(db, userId) and opts.dropPrivate(rows, scope, key): the Hub's own private-accounts check, handed in by the
//   route (lib/private-accounts-server). If the check is missing or fails, this throws and no balance row is shown.
//   opts.hidePayrollNames === true → a bank account named payroll is left out too (a reader who may not see payroll lines).
export async function bankMoneyForReader(db, companyId, userId, opts) {
  var o = opts || {};
  if (typeof o.privateScope !== 'function' || typeof o.dropPrivate !== 'function') { throw new Error('The private accounts check is missing.'); }
  var scope = await o.privateScope(db, userId);
  if (!scope || scope.error) { throw new Error((scope && scope.error) || 'The private accounts could not be checked.'); }
  return readBankTotal(db, companyId, { today: o.today, keep: function (rows) {
    var kept = o.dropPrivate(rows, scope, 'plaid_account_id') || [];
    if (o.hidePayrollNames === true) { kept = kept.filter(function (a) { return !isPayrollAccountName(a); }); }
    return kept;
  } });
}

// After a bank pull: keep the balance the bank sent with it, dated with the bank's own last delivery to this link.
// Never throws and never stops the pull. Only rows of THIS link are written, only their balance and its date, and each write
// repeats its own condition (still empty / still older), so two pulls at once can never put an older balance over a newer one.
export async function saveBankBalances(db, connectionId, plaidAccounts, asOf, nowIso, fetchedAtIso) {
  var res = { saved: 0, error: null };
  try {
    if (!connectionId || !asOf || !plaidAccounts || !plaidAccounts.length) { return res; }
    var cur = await db.from('plaid_accounts').select('plaid_account_id, name, official_name, type, current_balance, updated_at').eq('connection_id', connectionId);
    if (!cur || cur.error) { res.error = 'read'; return res; }
    var rows = balancesToSave(plaidAccounts, cur.data || [], asOf, nowIso, fetchedAtIso);
    for (var i = 0; i < rows.length; i++) {
      var q = db.from('plaid_accounts')
        .update({ current_balance: rows[i].current_balance, available_balance: rows[i].available_balance, updated_at: rows[i].updated_at })
        .eq('plaid_account_id', rows[i].plaid_account_id).eq('connection_id', connectionId);
      if (rows[i].guard === 'empty') { q = q.is('current_balance', null); }
      else if (rows[i].guard === 'undated') { q = q.is('updated_at', null); }
      else { q = q.lt('updated_at', rows[i].updated_at); }
      var up = await q.select('plaid_account_id');
      if (!up || up.error) { res.error = 'write'; } else { res.saved += (up.data || []).length; }
    }
  } catch (e) { res.error = 'failed'; }
  return res;
}
