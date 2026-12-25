// One card charge that comes in twice. An additional card ("Additional <card name>") has its own feed, and its charges are
// repeated in the feed of the main card. The charge stays under the additional card (whose card it is); the second copy, in
// the main card's feed, is the one to mark.
// Pure rule: no database here (lib/card-copies-server does the reading and the marking). var + concatenation only.
//
// A copy is only named when ALL of this holds:
//   - the bank itself says, on the line in the main card's feed, that the charge was made with another card (the owner's last 4),
//   - that other card is one the Hub knows as an ADDITIONAL card of this main card: same bank, same company, same product name,
//     neither of the two private while the other is not, neither unlinked from the company,
//   - the additional card's own feed has the same charge: owner, day, authorized day, posted day, cents, direction, currency, words,
//   - one to one: two real equal charges on one day stay two, and one that is still waiting for its partner is left alone,
//   - both are settled. A pending line is never marked: the bank replaces it, and the settled line is checked when it comes,
//   - nobody has done any work on the copy (that part needs the database and is handed in as `held`).
import { isCardAccount, isAdditionalCardName, cardProducts, isRemovedFromCompany } from './bank-total';
import { bankNameKey } from './bank-sections';

export var CARD_COPY_ACTION = 'card_copy_marked';
export var CARD_COPY_LEFT_ACTION = 'card_copy_left';

function str(x) { return x === null || x === undefined ? '' : String(x); }
export function lastFour(x) { var d = str(x).replace(/\D/g, ''); return d.length >= 4 ? d.slice(-4) : ''; }

// The bank's name. Not known → '' and then no pair is made (a guess about the bank must never hide money).
function bankKey(a) {
  var k = str(bankNameKey(str(a && a.institution_name).toLowerCase())).replace(/[^a-z0-9]+/g, '');
  return !k || /^unknown/.test(k) ? '' : k;
}

// Which main card accounts repeat the charges of which additional card.
//   accounts: plaid_accounts rows + institution_name
// → [{ extra: { mask, ids: [] }, main: { mask, ids: [] } }]
export function extraCardPairs(accounts) {
  var usable = (accounts || []).filter(function (a) {
    return !!a && !!a.plaid_account_id && isCardAccount(a) && !!a.wave_business_id && !/^bc_/.test(a.wave_business_id) &&
      lastFour(a.mask) !== '' && bankKey(a) !== '' && !isRemovedFromCompany(a, a.wave_business_id);
  });
  var out = {};
  usable.filter(isAdditionalCardName).forEach(function (x) {
    var products = cardProducts(x);
    usable.forEach(function (m) {
      if (isAdditionalCardName(m) || m.wave_business_id !== x.wave_business_id || bankKey(m) !== bankKey(x)) { return; }
      if (lastFour(m.mask) === lastFour(x.mask) || (m.is_private === true) !== (x.is_private === true)) { return; }
      if (!cardProducts(m).some(function (p) { return products.indexOf(p) >= 0; })) { return; }
      var k = [x.wave_business_id, bankKey(x), lastFour(x.mask), lastFour(m.mask)].join('|');
      var g = out[k] || (out[k] = { extra: { mask: lastFour(x.mask), ids: [] }, main: { mask: lastFour(m.mask), ids: [] } });
      if (g.extra.ids.indexOf(x.plaid_account_id) < 0) { g.extra.ids.push(x.plaid_account_id); }
      if (g.main.ids.indexOf(m.plaid_account_id) < 0) { g.main.ids.push(m.plaid_account_id); }
    });
  });
  return Object.keys(out).sort().map(function (k) { return out[k]; });
}

// The charge itself. '' → something that identifies it is missing, and it is compared with nothing.
export function chargeKey(t) {
  if (!t) { return ''; }
  var cents = Math.round(Number(t.amount_abs) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0 || !t.date || !t.name || !t.iso_currency || !t.wave_business_id) { return ''; }
  if ((t.direction !== 'in' && t.direction !== 'out') || !lastFour(t.card_owner)) { return ''; }
  return JSON.stringify([t.wave_business_id, str(t.card_owner).trim(), str(t.date).substring(0, 10), str(t.authorized_date).substring(0, 10),
    str(t.posted_date).substring(0, 10), cents, t.direction, t.iso_currency, t.name]);
}

// What a person did on the line itself. '' → nothing.
// A category written by a rule is not a person's work; every other category is treated as one.
export function lineWork(t) {
  if (t.matched_invoice_id) { return 'matched to an invoice'; }
  if (t.transfer_group_id) { return 'linked as a transfer'; }
  if (t.linked_id) { return 'linked to another record'; }
  if (t.category_verified === true) { return 'its category was confirmed by a person'; }
  if (t.classification && t.category_source !== 'rule') { return 'its category was chosen by a person'; }
  if (!t.classification && t.category_source === 'cleared') { return 'a person took its category off'; }
  if (t.company_category && t.company_category_source !== 'rule') { return 'its company category was chosen by a person'; }
  if (t.reviewed_by || (t.review_status && t.review_status !== 'unreviewed' && t.review_status !== 'new')) { return 'a person reviewed it'; }
  if (str(t.notes).trim()) { return 'it has a note'; }
  if (t.advance_flag === true) { return 'it is marked as an advance'; }
  if (t.customer_id || t.accounting_customer_id) { return 'it is tied to a customer'; }
  return '';
}
function isSettled(t) { return t.pending !== true; }
function isMarked(t) { return t.review_status === 'duplicate'; }
function byId(a, b) { return str(a.id) < str(b.id) ? -1 : (str(a.id) > str(b.id) ? 1 : 0); }

// The copies of one pair.
//   rows: every line of both accounts for the days looked at (marked and pending ones too)
//   held: { line id: why it must stay } from the database checks. Not given → only what the line itself shows.
// → { mark: [{ copy, kept }], left: [{ copy, why }], waiting: number }
//   left    = it is a second copy, but somebody worked on it: a person decides
//   waiting = the other feed has not brought its partner yet, or the bank has not finished replacing a pending line
export function cardCopies(pair, rows, held) {
  var out = { mark: [], left: [], waiting: 0 };
  if (!pair) { return out; }
  var stay = held || {}; var groups = {}; var stillPending = {};
  (rows || []).forEach(function (t) { if (t && !isSettled(t) && t.plaid_transaction_id) { stillPending[t.plaid_transaction_id] = true; } });
  (rows || []).forEach(function (t) {
    if (!t || !t.id || !isSettled(t) || lastFour(t.card_owner) !== pair.extra.mask) { return; }
    var side = pair.extra.ids.indexOf(t.account_id) >= 0 ? 'kept' : (pair.main.ids.indexOf(t.account_id) >= 0 ? 'copies' : '');
    var k = side ? chargeKey(t) : '';
    if (!k) { return; }
    var g = groups[k] || (groups[k] = { kept: [], copies: [] });
    if (side === 'kept' && isMarked(t)) { return; } // marked on this side: it does not count, so it can keep nothing
    g[side].push(t);
  });
  Object.keys(groups).sort().forEach(function (k) {
    var kept = groups[k].kept.sort(byId); var copies = groups[k].copies.sort(byId);
    // the copies marked before each have their own partner already
    var used = copies.filter(isMarked).length;
    var worked = []; var free = [];
    copies.filter(function (t) { return !isMarked(t); }).forEach(function (t) {
      var why = lineWork(t) || stay[t.id] || '';
      if (why) { worked.push({ copy: t, why: why }); } else { free.push(t); }
    });
    // a copy with work on it takes its partner first, so that partner can never be used to hide another charge
    worked.forEach(function (w) { if (used < kept.length) { used++; out.left.push(w); } else { out.waiting++; } });
    free.forEach(function (t) {
      if (used >= kept.length || (t.pending_transaction_id && stillPending[t.pending_transaction_id])) { out.waiting++; return; }
      var k1 = kept[used]; used++;
      // "paid for another company" stands only on the copy: a person has to carry it over first
      if (t.third_party_payer && t.third_party_payer !== k1.third_party_payer) { out.left.push({ copy: t, why: 'it is marked as paid for ' + t.third_party_payer }); return; }
      out.mark.push({ copy: t, kept: k1 });
    });
  });
  return out;
}
