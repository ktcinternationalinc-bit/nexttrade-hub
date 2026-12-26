// v55.83-AKU — what RTM held for KTC on 1 June 2026 (Max, 18 Dec 2026: "it should start June 1st, should start with the balance that we
// had on June 1st" and "anything in 2026 has to be removed from the 2026 pool"; 26 Dec 2026: the amount "for 2026 from June 1st").
//   sent   = KTC transfers to RTM's own bank accounts, 1 January to 31 May 2026
//   paid   = what RTM paid for KTC in those months, by the categories on RTM's bank lines (the one rule in rtm-provider-pays.js)
//   amount = sent − paid. 2025 is closed: nothing of it is carried over.
// The matching of RTM wires (sql/rtm-pooled-funding.sql) already works with this money. This file only lets the Funds screen and the P&L
// say the same number. It changes no tax figure and no professional fee: only what is HELD.
// Read-only. The figures are worked out from the bank lines every time, never typed in.
import { US_WAVE_BUSINESS_ID } from './business-of';
import { rtmProviderPays, rtmPaysAfterBills } from './rtm-provider-pays';

export const RTM_PARTY = 'RTM Capital';
export const RTM_START_DAY = '2026-06-01';
export const RTM_START_FROM = '2026-01-01';
const RTM_BOOKS = 'RTM_BOOKS';
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;
const dayOf = x => String((x && (x.posted_date || x.date)) || '').slice(0, 10);
const usd = x => String(x.iso_currency || 'USD').toUpperCase() === 'USD';
const live = x => x && x.direction === 'out' && x.pending !== true && x.review_status !== 'duplicate' && !x.transfer_group_id;
const early = x => dayOf(x) >= RTM_START_FROM && dayOf(x) < RTM_START_DAY;

// RTM's bank balance of that day was once written down as a "starting balance". It is cash KTC had already sent, so counting it next to
// the transfers counts it twice (the pool leaves it out for the same reason). It stays on file; it is no money to pay bills from.
export function isBankBalanceNote(o) {
  return !!o && o.party === RTM_PARTY && !o.corrects_id && /^rtm-\w{4}-opening-20260601$/i.test(String(o.request_id || ''));
}
// → the starting balances without those notes. A note that a live payment already uses is kept: a record in use is never hidden.
export function withoutBankBalanceNotes(openings, pays) {
  const used = new Set((pays || []).filter(p => p && p.voided !== true && p.party_opening_id).map(p => p.party_opening_id));
  const notes = new Set((openings || []).filter(o => isBankBalanceNote(o) && !used.has(o.id)).map(o => o.id));
  return (openings || []).filter(o => !notes.has(o.id) && !notes.has(o.corrects_id));
}

// Pure. accounts: KTC's and RTM's bank accounts; sent: KTC's bank lines; spent: RTM's bank lines; pays: KTC's bill payments.
// → null when no RTM bank account is connected.
export function rtmJuneStart({ accounts, sent, spent, pays }) {
  const open = (accounts || []).filter(a => a.type === 'depository' && a.is_private !== true);
  const ktc = new Set(open.filter(a => a.wave_business_id === US_WAVE_BUSINESS_ID).map(a => a.plaid_account_id));
  const rtm = open.filter(a => a.wave_business_id === RTM_BOOKS);
  if (!rtm.length) return null; // no RTM bank account is connected: there is nothing to start from
  const rtmIds = new Set(rtm.map(a => a.plaid_account_id));
  const rtmEnds = new Set(rtm.map(a => String(a.mask || '')).filter(m => /^\d{4}$/.test(m)));
  const seen = new Set();
  const transfers = (sent || []).filter(x => {
    if (!live(x) || !early(x) || !usd(x) || x.matched_invoice_id || !ktc.has(x.account_id)) return false;
    if (x.third_party_payer && x.third_party_payer !== RTM_PARTY) return false;
    const to = /\bto\s+(?:chk|checking)\b[^0-9]{0,8}(\d{4})(?!\d)/i.exec(String(x.name || ''));
    if (to ? !rtmEnds.has(to[1]) : x.third_party_payer !== RTM_PARTY) return false;
    const ref = (/transaction#:\s*(\d{6,})/i.exec(String(x.name || '')) || [])[1];
    const key = ref ? ref + '|' + r2(x.amount_abs) : 'line:' + x.id; // the same bank transfer on two lines counts once
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
  const provider = rtmProviderPays((spent || []).filter(x => rtmIds.has(x.account_id) && usd(x) && early(x)),
    { own: (accounts || []).map(a => a.mask).filter(Boolean) });
  const ids = new Set(transfers.map(x => x.id));
  // a bill payment already recorded on one of these transfers stands for RTM's own payment of it: counted once
  const charged = (pays || []).filter(p => p && p.voided !== true && ids.has(p.bank_transaction_id) && String(p.paid_date || '').slice(0, 10) < RTM_START_DAY)
    .map(p => ({ id: p.id, date: String(p.paid_date).slice(0, 10), amount: p.amount }));
  const { use } = rtmPaysAfterBills(charged, provider.pays);
  const total = r2(transfers.reduce((n, x) => n + r2(x.amount_abs), 0));
  const paid = r2(Object.values(use).reduce((n, x) => n + x, 0) + charged.reduce((n, x) => n + r2(x.amount), 0));
  return { as_of: RTM_START_DAY, from: RTM_START_FROM, sent: total, transfers: transfers.length, paid,
    amount: r2(Math.max(0, total - paid)), no_category: { ...provider.left.no_category } };
}

// fetchAll(build) → every row; it throws when a read fails, and so does this: never a guessed amount.
export async function readRtmJuneStart(db, fetchAll, pays) {
  const near = q => q.gte('date', '2025-12-15').lte('date', '2026-06-15').order('id', { ascending: true }); // the bank's own day decides, above
  const accounts = await fetchAll(() => db.from('plaid_accounts').select('plaid_account_id, mask, wave_business_id, type, is_private')
    .in('wave_business_id', [US_WAVE_BUSINESS_ID, RTM_BOOKS]).order('plaid_account_id', { ascending: true }));
  const cols = 'id, date, posted_date, amount_abs, iso_currency, name, merchant_name, account_id, direction, pending, review_status, transfer_group_id, matched_invoice_id, third_party_payer, company_category';
  const out = biz => db.from('bank_transactions').select(cols).eq('wave_business_id', biz).eq('direction', 'out');
  const [marked, named, spent] = await Promise.all([
    fetchAll(() => near(out(US_WAVE_BUSINESS_ID).eq('third_party_payer', RTM_PARTY))),
    fetchAll(() => near(out(US_WAVE_BUSINESS_ID).is('third_party_payer', null).ilike('name', '%to CH%'))),
    fetchAll(() => near(out(RTM_BOOKS))),
  ]);
  return rtmJuneStart({ accounts, sent: marked.concat(named), spent, pays });
}
