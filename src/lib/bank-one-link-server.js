// 5 Dec 2026 (Max: "a new link takes over from the old one") — the database side of lib/bank-one-link.js.
// inheritCompaniesForNewLink: a NEW bank link's accounts that are already on the Hub through another live link of the same bank (same
// last 4) keep THAT account's company and are not taken out of it — they never inherit the new link's company. One Chase sign-in holds
// KTC and RTM accounts; linked again under RTM, KTC's accounts must stay KTC's.
// Reads the other live links of this bank and their accounts with the same last 4; writes only plaid_accounts rows of THIS link that
// have no company yet (a deliberate pick stays). Never moves or re-stamps a line, never archives a link. Var + string joins.
import { inheritedCompanies } from './bank-one-link';

// → { count: accounts given an existing company, companies: { plaid account id: company } }
export async function inheritCompaniesForNewLink(db, conn, accRows) {
  var masks = {}; (accRows || []).forEach(function (a) { if (a && a.mask) { masks[String(a.mask)] = true; } });
  if (!conn || !conn.id || !Object.keys(masks).length) { return { count: 0, companies: {} }; }
  var cq = db.from('bank_connections').select('id, status, institution_id, institution_name, wave_business_id').neq('id', conn.id);
  cq = conn.institution_id ? cq.eq('institution_id', conn.institution_id) : cq.eq('institution_name', conn.institution_name || '');
  var cr = await cq;
  if (cr.error) { return { count: 0, companies: {} }; }
  var others = (cr.data || []).filter(function (c) { return c.status !== 'archived' && c.status !== 'manual' && !/^bc_/.test(c.wave_business_id); });
  if (!others.length) { return { count: 0, companies: {} }; }
  var otherIds = others.map(function (c) { return c.id; });
  var ar = await db.from('plaid_accounts').select('plaid_account_id, connection_id, mask, wave_business_id, excluded_wave_business_id').in('connection_id', otherIds).in('mask', Object.keys(masks));
  if (ar.error && ar.error.code === '42703') { ar = await db.from('plaid_accounts').select('plaid_account_id, connection_id, mask, wave_business_id').in('connection_id', otherIds).in('mask', Object.keys(masks)); }
  if (ar.error) { return { count: 0, companies: {} }; }
  var pick = inheritedCompanies(accRows, ar.data || [], others);
  var done = {}; var count = 0;
  var ids = Object.keys(pick);
  for (var i = 0; i < ids.length; i++) {
    var up = await db.from('plaid_accounts').update({ wave_business_id: pick[ids[i]], excluded_wave_business_id: null })
      .eq('plaid_account_id', ids[i]).eq('connection_id', conn.id).is('wave_business_id', null).select('plaid_account_id');
    if (up.error && up.error.code === '42703') {
      up = await db.from('plaid_accounts').update({ wave_business_id: pick[ids[i]] }).eq('plaid_account_id', ids[i]).eq('connection_id', conn.id).is('wave_business_id', null).select('plaid_account_id');
    }
    if (!up.error && up.data && up.data.length) { count++; done[ids[i]] = pick[ids[i]]; }
  }
  return { count: count, companies: done };
}
