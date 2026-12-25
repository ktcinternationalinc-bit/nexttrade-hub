// The bank money behind "Projected balance" on Books Home (Max, 24 Dec 2026).
//
// What was wrong: the forecast added the saved balance of EVERY account of the company, whatever kind it was.
//   - A credit card's balance is money owed. The bank sends it as a plain positive number, so card debt was added as cash.
//   - The investment accounts were added as bank money.
//   - The cash side of a brokerage account was added a second time (it is already inside its investment account).
//   - An account that had been removed from the company in Bank accounts was still added.
//   - A balance was saved only on the day a bank was linked, so the total could be weeks old.
//
// The rule, kept in this one file:
//   bank accounts (deposit accounts)                  counted
//   credit cards                                      subtracted: money owed
//   an additional card of the same card account       not counted: its balance is inside the main card
//   investment accounts                               shown apart, not counted
//   the cash side of a brokerage account              not counted: it is inside its investment account
//   an account removed from this company              shown apart, not counted
//   anything else (a loan, another currency, no type) shown apart, never added
// One real account is counted once, however many bank links hold it: same kind of account, same last 4 digits, same bank;
// the copy whose balance is the newest wins.
//
// Pure functions: no database and no clock of their own. Safe in the browser and on the server. var + concatenation only.

import { bankNameKey } from './bank-sections';

export var BALANCE_OLD_DAYS = 4; // a counted balance this many days old (or more) is shown as old: a weekend alone never reaches it

function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }
function cents(x) { return Math.round(num(x) * 100); }
function low(x) { return String(x === null || x === undefined ? '' : x).toLowerCase(); }
// first word of the bank's name, read as the Bank screen reads it ("JPMorgan Chase" and "Chase" are one bank). A link saved
// without a name ("Unknown Bank") has no bank.
function bankWord(x) { var m = bankNameKey(low(x)).match(/[a-z0-9]+/); var w = m ? m[0] : ''; return w === 'unknown' ? '' : w; }
function stamp(x) { var t = Date.parse(String(x || '')); return isNaN(t) ? 0 : t; }
function typeOf(a) { return low(a && a.type); }

// The calendar day in New York (the Hub's day). A plain 'YYYY-MM-DD' is kept as it is.
var etDays = null;
export function easternDay(x) {
  var s = String(x === null || x === undefined ? '' : x);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { return s; }
  var t = Date.parse(s);
  if (isNaN(t)) { return ''; }
  try {
    if (!etDays) { etDays = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }); }
    var out = etDays.format(new Date(t));
    if (/^\d{4}-\d{2}-\d{2}$/.test(out)) { return out; }
  } catch (e) { /* fall through to the plain day */ }
  return new Date(t).toISOString().substring(0, 10);
}

export function hasSavedBalance(a) {
  if (!a || a.current_balance === null || a.current_balance === undefined || a.current_balance === '') { return false; }
  return isFinite(Number(a.current_balance));
}
export function isCardAccount(a) { return typeOf(a) === 'credit'; }
export function isInvestmentAccount(a) { var t = typeOf(a); return t === 'investment' || t === 'brokerage'; }
export function isDepositAccount(a) { var t = typeOf(a); return t === 'depository' || t === 'cash'; }
function saysBrokerageCash(s) { return /\bbrok[a-z]*\b/i.test(String(s || '')) && /\bcash\b/i.test(String(s || '')); }
// "... Brokg Cash ...", "Brokerage Cash", "Cash (Brokerage)": the spending side of a brokerage account. By its name only;
// whether it is left out of the bank money is decided together with the bank's other accounts.
export function isBrokerageCashName(a) { return !!a && (saysBrokerageCash(a.name) || saysBrokerageCash(a.official_name)); }
function startsAdditional(s) { return /^\s*additional\b/i.test(String(s || '')); }
// "Additional <card name>": a second card on somebody else's card account.
export function isAdditionalCardName(a) { return !!a && (startsAdditional(a.name) || startsAdditional(a.official_name)); }
// the card's product, so an additional card is tied only to ITS main card: "Additional Sample Gold Card" → "samplegoldcard".
// A main card is read by both of its names, because a bank may write the product in only one of them. An additional card is
// read ONLY by the name that says "Additional": its other name can be a general one ("CREDIT CARD") that two different cards
// share, and that must never hide a real debt.
export function cardProducts(a) {
  var out = []; var extra = isAdditionalCardName(a);
  [a && a.name, a && a.official_name].forEach(function (n) {
    if (extra && !startsAdditional(n)) { return; }
    var p = low(n).replace(/^\s*additional\b/, '').replace(/[^a-z0-9]+/g, '');
    if (p && out.indexOf(p) < 0) { out.push(p); }
  });
  return out;
}
// a bank account whose name says payroll: left out for a reader who may not see payroll (the caller decides who that is).
// "payroll" anywhere in the name (as lib/payroll-bills reads a name), or one of the Hub's other payroll words (the list of
// PAYROLL_RE in lib/tax-pack-reports, repeated here because that file is far too large to load for one word list; a test
// keeps the two lists the same).
export var PAYROLL_NAME_WORDS = /\b(payroll|salar(?:y|ies)|wages?|gross pay|employer tax(?:es)?|warehouse staff)\b/i;
function saysPayroll(s) { var x = String(s || ''); return /payroll/i.test(x) || PAYROLL_NAME_WORDS.test(x); }
export function isPayrollAccountName(a) { return !!a && (saysPayroll(a.name) || saysPayroll(a.official_name)); }
// "Unlink from company" in Bank accounts marks the row, it does not move it: such a row is not this company's any more
export function isRemovedFromCompany(a, companyId) { return !!(a && companyId && a.excluded_wave_business_id && a.excluded_wave_business_id === companyId); }

// card / investment / loan / deposit: a checking account and a card with the same last 4 are never one account
function classOf(a) { if (isCardAccount(a)) { return 'card'; } if (isInvestmentAccount(a)) { return 'inv'; } if (typeOf(a) === 'loan') { return 'loan'; } return 'dep'; }
function bankOfRow(a, institutions) { return bankWord(institutions && a && a.connection_id ? institutions[a.connection_id] : ''); }
// last 4 digits that sit on at least one link whose bank is not known: for THOSE the bank is left out of the key, so a real
// account can never be counted twice. Every other last 4 keeps its bank.
function looseMasks(rows, institutions) {
  var loose = {};
  (rows || []).forEach(function (a) { if (a && a.mask && !bankOfRow(a, institutions)) { loose[String(a.mask)] = true; } });
  return loose;
}
export function realAccountKey(a, institutions, loose) {
  var bank = bankOfRow(a, institutions);
  if (a && a.mask) { return ((loose && loose[String(a.mask)]) ? '' : bank) + '|' + classOf(a) + '|' + String(a.mask); }
  if (a && a.name) { return bank + '|' + classOf(a) + '|name|' + low(a.name); }
  return 'id|' + String((a && a.plaid_account_id) || '');
}
// the banks at which the company holds an investment account, from ALL its rows (also the ones a reader may not see: only the
// bank's first word leaves here, never a name or an amount). Without it, hiding a private investment account would turn its
// cash side into bank money for exactly the reader who sees less.
export function investmentBanksOf(rows, institutions) {
  var out = {};
  (rows || []).forEach(function (a) { if (a && isInvestmentAccount(a)) { out[bankOfRow(a, institutions)] = true; } });
  return out;
}
// newer balance wins; the same moment is settled by the account id, never by the order the rows happen to arrive in
function isNewer(a, b) {
  if (!b) { return true; }
  var ta = stamp(a.updated_at); var tb = stamp(b.updated_at);
  if (ta !== tb) { return ta > tb; }
  return String(a.plaid_account_id || '') > String(b.plaid_account_id || '');
}

var KIND_ORDER = { bank: 0, card: 1, investment: 2, brokerage_cash: 3, card_inside: 4, removed: 5, other: 6 };

// accounts: rows of plaid_accounts of ONE company (plaid_account_id, connection_id, name, official_name, mask, type,
//           current_balance, iso_currency, updated_at, excluded_wave_business_id). Rows the reader may not see are taken out
//           before this is called.
// opts.institutions:    { connection_id: bank name }
// opts.companyId:       the company; a row removed from it in Bank accounts is shown apart, never counted
// opts.investmentBanks: from investmentBanksOf(all rows), see there
// opts.deadLinks:       { connection_id: true } for a bank link that was deleted: its balance will not refresh, and the list says so
// opts.today:           'YYYY-MM-DD' (or a time), for the age of the oldest balance
// Returns null when no account has a saved balance.
export function bankTotal(accounts, opts) { return compute(accounts, opts).result; }

// the rule; also says which real accounts (by key) are in the total, for leftOutCount below
function compute(accounts, opts) {
  var o = opts || {};
  var rows = (accounts || []).filter(function (a) { return !!a; });
  var inst = o.institutions || {};
  var loose = looseMasks(rows, inst);
  function bankOf(a) { return bankOfRow(a, inst); }

  // 1. one real account once: the newest balance among the copies that still belong to the company
  var groups = {}; var order = [];
  rows.forEach(function (a) {
    var k = realAccountKey(a, inst, loose);
    if (!groups[k]) { groups[k] = { best: null, bestOut: null, live: null }; order.push(k); }
    var g = groups[k];
    if (isRemovedFromCompany(a, o.companyId)) {
      if (hasSavedBalance(a) && isNewer(a, g.bestOut)) { g.bestOut = a; }
      return;
    }
    if (!g.live) { g.live = a; }
    if (hasSavedBalance(a) && isNewer(a, g.best)) { g.best = a; }
  });

  // 2. what the bank's other accounts say about this one
  var investAt = {}; var mainCards = {};
  Object.keys(o.investmentBanks || {}).forEach(function (b) { if (o.investmentBanks[b]) { investAt[b] = true; } });
  rows.forEach(function (a) { if (isInvestmentAccount(a)) { investAt[bankOf(a)] = true; } });
  order.forEach(function (k) {
    var b = groups[k].best;
    if (b && isCardAccount(b) && !isAdditionalCardName(b)) { cardProducts(b).forEach(function (p) { mainCards[bankOf(b) + '|' + p] = true; }); }
  });
  // at the same bank; or one of the two sits on a link whose bank is not known (then it cannot be ruled out, and money that
  // may already be inside an investment account is never added as cash)
  function besideInvestment(a) {
    var b = bankOf(a);
    if (investAt[b] === true || investAt[''] === true) { return true; }
    return !b && Object.keys(investAt).length > 0;
  }
  function insideMainCard(a) { return isAdditionalCardName(a) && cardProducts(a).some(function (p) { return mainCards[bankOf(a) + '|' + p] === true; }); }
  function kindOf(a) {
    if (String(a.iso_currency || 'USD').toUpperCase() !== 'USD') { return 'other'; }
    if (isCardAccount(a)) { return insideMainCard(a) ? 'card_inside' : 'card'; }
    if (isInvestmentAccount(a)) { return 'investment'; }
    if (isDepositAccount(a)) { return isBrokerageCashName(a) && besideInvestment(a) ? 'brokerage_cash' : 'bank'; }
    return 'other';
  }

  // 3. add up, in cents
  var sum = { bank: 0, card: 0, investment: 0, brokerage_cash: 0, card_inside: 0, removed: 0, other: 0 };
  var list = []; var noBalance = []; var countedKeys = {};
  order.forEach(function (k) {
    var g = groups[k];
    // a copy that still belongs to the company comes first: with no balance yet it is "no saved balance", never "removed"
    // "Unlink from company" marks only the copy on the newest link. An older copy left on a deleted link cannot be unlinked any
    // more, so it follows the newer decision instead of coming back as bank money.
    if (g.best && g.bestOut && o.deadLinks && o.deadLinks[g.best.connection_id] === true && isNewer(g.bestOut, g.best)) { g.best = null; g.live = null; }
    var a = g.best || (g.live ? null : g.bestOut);
    if (!a) { if (g.live) { noBalance.push({ name: g.live.name || null, mask: g.live.mask || null }); } return; }
    var kind = g.best ? kindOf(a) : 'removed';
    var c = cents(a.current_balance);
    sum[kind] += c;
    var item = { name: a.name || null, mask: a.mask || null, kind: kind, balance: c / 100, as_of: easternDay(a.updated_at), counted: kind === 'bank' ? 1 : kind === 'card' ? -1 : 0 };
    if (o.deadLinks && a.connection_id && o.deadLinks[a.connection_id] === true) { item.link_removed = true; }
    if (item.counted !== 0) { countedKeys[k] = true; }
    list.push(item);
  });
  if (!list.length) { return { result: null, countedKeys: countedKeys, loose: loose }; }
  list.sort(function (x, y) { return (KIND_ORDER[x.kind] - KIND_ORDER[y.kind]) || (Math.abs(y.balance) - Math.abs(x.balance)) || String(x.mask || '').localeCompare(String(y.mask || '')); });

  // 4. how old: over the balances that are in the total and are not zero (a zero adds nothing, whatever its age)
  var inTotal = list.filter(function (x) { return x.counted !== 0 && Math.round(x.balance * 100) !== 0; });
  var undated = inTotal.filter(function (x) { return !x.as_of; }).length; // a counted balance with no date can never pass as fresh
  var dated = inTotal.filter(function (x) { return !!x.as_of; });
  if (!dated.length) { dated = list.filter(function (x) { return x.counted !== 0 && x.as_of; }); }
  if (!dated.length) { dated = list.filter(function (x) { return !!x.as_of; }); }
  var oldest = ''; var newest = '';
  dated.forEach(function (x) { if (!oldest || x.as_of < oldest) { oldest = x.as_of; } if (x.as_of > newest) { newest = x.as_of; } });
  var today = easternDay(o.today);
  var oldestDays = null;
  if (today && oldest) { oldestDays = Math.max(0, Math.round((Date.parse(today) - Date.parse(oldest)) / 86400000)); }

  return { countedKeys: countedKeys, loose: loose, result: {
    total: (sum.bank - sum.card) / 100, // what the projection starts from: bank accounts less what is owed on cards
    bank: sum.bank / 100, cards: sum.card / 100,
    investments: sum.investment / 100, brokerage_cash: sum.brokerage_cash / 100, cards_inside: sum.card_inside / 100,
    removed: sum.removed / 100, other: sum.other / 100,
    as_of: newest || null, oldest: oldest || null, oldest_days: oldestDays, undated: undated, today: today || null,
    no_balance: noBalance, accounts: list
  } };
}

// How many real accounts that ARE in the bank money when nothing is hidden were left out for this reader (private, or
// payroll by name). Only a number leaves here. An account on two bank links is one account. What would not have been in the
// total anyway is not counted: an investment account, the cash side of one, an additional card inside its main card, an
// account removed from the company. An account the reader still sees through another bank link is not left out.
export function leftOutCount(allRows, seenRows, opts) {
  var o = opts || {};
  var inst = o.institutions || {};
  var all = (allRows || []).filter(function (a) { return !!a; });
  var full = compute(all, { institutions: inst, companyId: o.companyId, deadLinks: o.deadLinks });
  var seenKeys = {};
  (seenRows || []).forEach(function (a) {
    if (!a || !hasSavedBalance(a) || isRemovedFromCompany(a, o.companyId)) { return; }
    seenKeys[realAccountKey(a, inst, full.loose)] = true;
  });
  var n = 0;
  Object.keys(full.countedKeys).forEach(function (k) { if (!seenKeys[k]) { n++; } });
  return n;
}

// Which balances of this bank pull are worth saving. Pure.
//   plaidAccounts: the accounts list the pull returned ({ account_id, name, official_name, type, balances: { current, available, iso_currency_code } })
//   savedRows:     the rows the Hub holds for this link ({ plaid_account_id, name, official_name, type, current_balance, updated_at })
//   asOf:          when the bank last delivered to this link (ISO). Not known → nothing is saved: a balance is never given a date it does not have.
//   nowIso:        now (ISO); a delivery time in the future is not believed.
//   fetchedAtIso:  when the Hub began asking for these balances. A delivery the bank made AFTER that is not what was fetched,
//                  so nothing is saved (the next pull brings it): an older balance never gets a newer date.
// A balance is saved only when it is newer than the one on file, or when none is on file; each row says which (guard), so the
// write can refuse if another pull got there first.
// The cash side of a brokerage account is never given a balance of its own: not when an investment account is known on this
// link, and never when its balance on file is empty (two were emptied on purpose; the pull never fills them again).
// A balance in another currency is not saved: the row has no place that says so, and it would be read as US dollars.
export function balancesToSave(plaidAccounts, savedRows, asOf, nowIso, fetchedAtIso) {
  var out = [];
  var t = asOf ? Date.parse(String(asOf)) : NaN;
  if (isNaN(t)) { return out; }
  var now = nowIso ? Date.parse(String(nowIso)) : Date.now();
  if (!isNaN(now) && t > now + 5 * 60000) { return out; }
  if (fetchedAtIso !== undefined && fetchedAtIso !== null) {
    var f = Date.parse(String(fetchedAtIso));
    if (isNaN(f) || t > f) { return out; }
  }
  var saved = {}; var hasInvestment = false;
  (savedRows || []).forEach(function (r) { if (r && r.plaid_account_id) { saved[r.plaid_account_id] = r; if (isInvestmentAccount(r)) { hasInvestment = true; } } });
  var list = (plaidAccounts || []).filter(function (a) { return !!a; });
  if (list.some(function (a) { return isInvestmentAccount(a); })) { hasInvestment = true; }
  list.forEach(function (a) {
    if (!a.account_id) { return; }
    var b = a.balances || {};
    if (typeof b.current !== 'number' || !isFinite(b.current)) { return; }
    if (b.unofficial_currency_code) { return; }
    if (b.iso_currency_code && String(b.iso_currency_code).toUpperCase() !== 'USD') { return; }
    var row = saved[a.account_id];
    if (!row) { return; } // only an account the Hub already holds on this link
    var onFile = hasSavedBalance(row);
    var cashSide = (isDepositAccount(a) || isDepositAccount(row)) && (isBrokerageCashName(a) || isBrokerageCashName(row));
    if (cashSide && (hasInvestment || !onFile)) { return; }
    var guard = !onFile ? 'empty' : (stamp(row.updated_at) ? 'older' : 'undated');
    if (guard === 'older' && stamp(row.updated_at) >= t) { return; } // what is on file is as new, or newer
    out.push({ plaid_account_id: a.account_id, current_balance: b.current,
      available_balance: typeof b.available === 'number' && isFinite(b.available) ? b.available : null,
      updated_at: new Date(t).toISOString(), guard: guard });
  });
  return out;
}
