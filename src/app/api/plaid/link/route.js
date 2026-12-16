import { authorizePlaidOperation, plaidJson, plaidError } from '../_auth';
import { readBankJson } from '../../../../lib/bank-visibility';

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
    // GM review 5 Dec: repairing a bank link (Reconnect) needs the Bank connections permission itself; the legacy categories.apply
    // grant may only start a new connection. Checked before the body is read (the check may look at the request).
    var viaConnections = true;
    try { await authorizePlaidOperation(req, 'bank.connections', false); } catch (eRC) { viaConnections = false; }
    const body = (await readBankJson(req)) || {};
    const env = process.env.PLAID_ENV || 'sandbox';
    const base = PLAID_BASE[env] || PLAID_BASE.sandbox;

    // 5 Dec (Max: "one link per bank") — RECONNECT repairs the SAME bank link (Plaid "update mode": a link token made with that link's
    // own access key). The bank keeps sending to this link and no second link is made, so the bank never stops feeding an older one.
    // The access key is read on the server and never leaves it. Nothing else changes: same link, same accounts, same lines.
    var reconnectId = typeof body.connection_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.connection_id) ? body.connection_id : null;
    var updateToken = null;
    if (body.connection_id && !reconnectId) { return plaidJson({ error: 'Pick the bank link to reconnect.', env: env }, { status: 400 }); }
    if (reconnectId && !viaConnections) { return plaidJson({ error: 'Reconnecting a bank link needs the Bank connections permission.', env: env }, { status: 403 }); }
    if (reconnectId) {
      var cr = await access.db.from('bank_connections').select('id, status, access_token, wave_business_id').eq('id', reconnectId).maybeSingle();
      if (String(cr.data?.wave_business_id || '').startsWith('bc_') && access.isVerifiedSuperAdmin !== true) {
        return plaidJson({ error: 'Only a super admin can reconnect this bank.' }, { status: 403 });
      }
      if (cr.error || !cr.data || !cr.data.access_token || cr.data.status === 'archived' || cr.data.status === 'manual') {
        return plaidJson({ error: 'That bank link could not be found. Use + Connect Bank instead.', env: env }, { status: 404 });
      }
      updateToken = cr.data.access_token;
    }
    var tokenBody = {
      client_id: process.env.PLAID_CLIENT_ID,
      secret: process.env.PLAID_SECRET,
      user: { client_user_id: access.authUserId },
      client_name: 'KTC NextTrade Hub',
      country_codes: ['US'],
      language: 'en',
    };
    if (updateToken) {
      tokenBody.access_token = updateToken; // update mode: no products, the link keeps its own
    } else {
      tokenBody.products = ['transactions'];
      // v55.83-PU (Max, Nov 7 05:57/06:01: "prepull of bank transactions from
      // 2 years... only show me the one from the previous month") — without
      // days_requested Plaid ingests its DEFAULT ~90 days at connect, so the
      // "All (2 years)" backfill had nothing older to pull. 730 is Plaid's
      // maximum. Existing connections must be RECONNECTED once after this
      // deploys for Plaid to ingest the older history.
      Object.assign(tokenBody, { transactions: { days_requested: 730 } });
    }

    const res = await fetch(`${base}/link/token/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tokenBody),
    });

    const data = await res.json();
    if (data.error_code) return plaidJson({ error: data.error_message, env: env }, { status: 400 });
    return plaidJson({ link_token: data.link_token, env: env, reconnect: !!updateToken });
  } catch (e) {
    return plaidError(e);
  }
}
