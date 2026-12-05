import { authorizePlaidOperation, plaidJson, plaidError } from '../_auth';
import { readBankJson } from '../../../../lib/bank-visibility';
import { inheritCompaniesForNewLink } from '../../../../lib/bank-one-link-server';

const PLAID_BASE = {
  sandbox: 'https://sandbox.plaid.com',
  development: 'https://development.plaid.com',
  production: 'https://production.plaid.com',
};

export async function POST(req) {
  try {
    // v55.83-QB (Max): bank connections are their own permission; super admins
    // always pass (env-verified inside the authorizer). Legacy grants keep
    // working so nobody is locked out by the new key.
    let access;
    try { access = await authorizePlaidOperation(req, 'bank.connections', false); }
    catch (eQB) { access = await authorizePlaidOperation(req, 'categories.apply', false); }
    const supabase = access.db;
    const { public_token, metadata, wave_business_id, initial_backfill_start_date } = await readBankJson(req);
    const env = process.env.PLAID_ENV || 'sandbox';
    const base = PLAID_BASE[env] || PLAID_BASE.sandbox;

    // Exchange public token for access token
    const res = await fetch(`${base}/item/public_token/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: process.env.PLAID_CLIENT_ID,
        secret: process.env.PLAID_SECRET,
        public_token,
      }),
    });

    const data = await res.json();
    if (data.error_code) return plaidJson({ error: data.error_message }, { status: 400 });

    const { access_token, item_id } = data;
    const institution = metadata?.institution || {};

    // Store connection in Supabase. v55.83-JR — also record the admin's chosen backfill start date so
    // sync can pull history back to it. Schema-safe: if the JR column isn't present yet, retry without.
    const baseConn = {
      plaid_item_id: item_id,
      access_token,
      institution_id: institution.institution_id || null,
      institution_name: institution.name || 'Unknown Bank',
      status: 'active',
      wave_business_id: wave_business_id || null,
      last_synced: new Date().toISOString(),
    };
    const connInsert = Object.assign({}, baseConn);
    if (initial_backfill_start_date) { connInsert.initial_backfill_start_date = String(initial_backfill_start_date).substring(0, 10); }
    let conn, error;
    let backfillSaved = !!initial_backfill_start_date;
    ({ data: conn, error } = await supabase.from('bank_connections').upsert(connInsert, { onConflict: 'plaid_item_id' }).select().single());
    if (error && /initial_backfill_start_date|column/.test(error.message || '')) {
      // v55.83-JT (Codex) — the JR column is missing; don't silently drop the admin's chosen backfill
      // date. Save the base row but report backfill_saved:false so the UI warns to run the JR SQL.
      backfillSaved = false;
      ({ data: conn, error } = await supabase.from('bank_connections').upsert(baseConn, { onConflict: 'plaid_item_id' }).select().single());
    }
    if (error) return plaidJson({ error: 'The bank connection could not be stored.' }, { status: 500 });

    // Pull accounts for labels and ingestion. Balances stay server-side; the
    // migration denies direct browser reads, including through select('*').
    var accountsAssigned = !!wave_business_id; // v55.83-JY — did new accounts get stamped to the chosen silo?
    var accountAssignmentError = null;
    var accountsInherited = 0;
    try {
      const accRes = await fetch(`${base}/accounts/get`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: process.env.PLAID_CLIENT_ID,
          secret: process.env.PLAID_SECRET,
          access_token,
        }),
      });
      const accData = await accRes.json();
      if (accData && Array.isArray(accData.accounts) && conn && conn.id) {
        const accRows = accData.accounts.map((a) => ({
          connection_id: conn.id,
          business_id: conn.business_id || null,
          plaid_account_id: a.account_id,
          name: a.name || null,
          official_name: a.official_name || null,
          mask: a.mask || null,
          type: a.type || null,
          subtype: a.subtype || null,
          iso_currency: (a.balances && a.balances.iso_currency_code) || 'USD',
          current_balance: a.balances ? a.balances.current : null,
          available_balance: a.balances ? a.balances.available : null,
          is_read_only: true,
          updated_at: new Date().toISOString(),
        }));
        if (accRows.length) {
          await supabase.from('plaid_accounts').upsert(accRows, { onConflict: 'plaid_account_id' });
          // 5 Dec (Max: "a new link takes over from the old one") — the same bank sign-in can hold accounts of two companies (one
          // Chase sign-in: KTC + RTM). When an account of this NEW link is already on the Hub through another live link of the same
          // bank (same last 4), it keeps THAT account's company and is not taken out of it — it never inherits this link's company.
          // Only accounts that have no company yet are touched (a deliberate pick stays); no line is moved or re-stamped here, and
          // nothing is archived (the older link stays until a person finishes the Duplicate bank links clean-up). Fail-soft.
          try {
            var inherited = await inheritCompaniesForNewLink(supabase, conn, accRows);
            accountsInherited = inherited.count;
          } catch (eInh) { accountsInherited = 0; }
          // v55.83-JX (Max live: new accounts show "Unassigned" + landed under the wrong silo) — stamp
          // the connection's chosen silo onto its accounts that have NO assignment yet, so a KANDIL
          // connect shows its accounts under KANDIL immediately. Only NULL rows are touched, so an
          // account deliberately reassigned to another silo is preserved.
          if (wave_business_id) {
            // v55.83-JY (Codex) — don't hide a stamp failure; surface it so BankTab can warn instead of
            // the admin discovering "Unassigned" later.
            var stampRes = await supabase.from('plaid_accounts').update({ wave_business_id }).eq('connection_id', conn.id).is('wave_business_id', null);
            if (stampRes && stampRes.error) { accountsAssigned = false; accountAssignmentError = stampRes.error.message || 'account stamp failed'; }
          }
        }
      }
    } catch (accErr) {
      accountsAssigned = false;
      accountAssignmentError = (accErr && accErr.message) || String(accErr);
      // Connection still succeeds even if account pull fails; accounts refresh on next sync.
    }

    return plaidJson({ success: true, connection: { id: conn.id, institution_name: conn.institution_name }, backfill_saved: backfillSaved, requested_backfill_start_date: initial_backfill_start_date || null, accounts_assigned: accountsAssigned, account_assignment_error: accountAssignmentError, accounts_inherited: accountsInherited });
  } catch (e) {
    return plaidError(e);
  }
}
