// Shared by direct RTM matching and by a signed plan when the debit posts.
// Only callers on the server decide which KTC transfers may be considered.
import { US_WAVE_BUSINESS_ID } from './business-of';
import { isPrivateRow } from './private-accounts-server';
import { rtmProviderPays, rtmPaysAfterBills, RTM_PROVIDER_PAYS_UNTIL } from './rtm-provider-pays';

export async function rows(make) {
  const all = [];
  for (let page = 0; page < 30; page++) {
    const r = await make().range(page * 1000, page * 1000 + 999);
    if (r.error) throw new Error(r.error.message);
    all.push(...r.data);
    if (r.data.length < 1000) return all;
  }
  throw new Error('Too many source records; no incomplete reconciliation is shown.');
}
export async function inRows(db, table, select, field, ids) {
  const all = [];
  for (let i = 0; i < ids.length; i += 150) all.push(...await rows(() => db.from(table).select(select).in(field, ids.slice(i, i + 150)).order('id')));
  return all;
}

// Reconstruct the pre-June usage using the same provider categories as
// Internal and Profitability. The writer already subtracts funded payments.
// No opening balance is added. This data never comes from the browser.
async function historicalUsage(raw, funding, paidDate, bankId) {
  if (paidDate >= '2027-01-01') return [];
  // In early January prior-December funds are candidates too. Reconstruct
  // that year's usage before considering any such remaining funds.
  const year = Number(paidDate.slice(0,4));
  const since = paidDate <= year + '-01-07' && year > 2025 ? (year - 1) + '-01-01' : year + '-01-01';
  const accounts = await rows(() => raw.from('plaid_accounts').select('plaid_account_id,mask,wave_business_id,type,is_private')
    .in('wave_business_id',[US_WAVE_BUSINESS_ID,'RTM_BOOKS']).order('plaid_account_id'));
  const pool = new Set(accounts.filter(a => a.wave_business_id === 'RTM_BOOKS' && a.type === 'depository' && !a.is_private).map(a => a.plaid_account_id));
  const lines = await rows(() => raw.from('bank_transactions')
    .select('id,account_id,posted_date,date,direction,amount_abs,iso_currency,company_category,name,merchant_name,pending,review_status,transfer_group_id')
    .eq('wave_business_id','RTM_BOOKS').eq('direction','out').order('id'));
  const { pays } = rtmProviderPays(lines.filter(x => pool.has(x.account_id) && (x.iso_currency || 'USD').toUpperCase() === 'USD'
    && x.id !== bankId && (x.posted_date || x.date) >= since && (x.posted_date || x.date) <= paidDate), { own:accounts.map(a => a.mask).filter(Boolean) });
  const pastIds = funding.filter(x => (x.posted_date || x.date) >= since && (x.posted_date || x.date) < RTM_PROVIDER_PAYS_UNTIL).map(x => x.id);
  const charged = await inRows(raw, 'vendor_bill_payments', 'id,paid_date,amount,voided,bank_transaction_id', 'bank_transaction_id', pastIds);
  const { use } = rtmPaysAfterBills(charged.filter(x => !x.voided).map(x => ({...x, date:x.paid_date})), pays);
  return pays.filter(x => use[x.id] > 0).map(x => ({date:x.date, amount:use[x.id]}));
}

export async function markedFunding(db, scope, snapshot) {
  return (await rows(() => db.from('bank_transactions').select('id,date,posted_date,amount_abs,iso_currency,name,account_id,pending,review_status,transfer_group_id')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('third_party_payer', 'RTM Capital').eq('direction', 'out').order('id')))
      .filter(x => !isPrivateRow(x, scope) && !x.pending && x.review_status !== 'duplicate' && !x.transfer_group_id && (x.posted_date || x.date) <= snapshot.date && (x.iso_currency || 'USD').toUpperCase() === snapshot.currency);
}

export async function pooledFundingScope(raw, db, scope, paidDate, known, bankId) {
  try {
    const funding = known || await markedFunding(db, scope, { date:paidDate, currency:'USD' });
    const ids = funding.map(f => f.id);
    const unmarked = await rows(() => db.from('bank_transactions').select('id,account_id')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction','out').is('third_party_payer',null)
      .ilike('name','%to CH%').order('id'));
    for (const f of unmarked) if (!isPrivateRow(f,scope)) ids.push(f.id);
    const prior = await historicalUsage(raw, funding, paidDate, bankId);
    return { eligible_funding_ids:ids, prior_usage:prior };
  } catch {
    // Never guess at availability when the KTC history cannot be verified.
    // The writer still enforces every bank, bill, period and plan check.
    return { eligible_funding_ids:[], prior_usage:[], funding_lookup_failed:true };
  }
}
