// v55.83-AIV (Max, 23 Dec 2026: "why arent these going under their respective banks in separate sections" and "if I manually enter any
// type of statements, it should know to put it in under that grouping").
// Which bank does a record belong to? The bank link carries the provider's bank id AND a name; an account kept from statements carries a
// name only. The Bank screen compared "id or name", so PNC's link and PNC's statement accounts never met: 9 boxes for one bank.
// Here a bank is its NAME, written one way, and every name seen with the same bank id is that same bank. Pure; var + concat.
import { isLive, accountCompanyOf } from './bank-one-link';

// The banks offered as buttons when an account is new (plus every bank already in the Hub).
export var KNOWN_BANKS = ['American Express', 'Chase', 'M&T Bank', 'PNC', 'TD Bank', 'Wells Fargo'];
var OTHER_NAMES = { amex: 'american express', 'jpmorgan chase': 'chase', 'jp morgan chase': 'chase', 'j p morgan chase': 'chase', 'm and t': 'm t', mt: 'm t' };
export var CASH_KEY = 'cash on hand';

export function bankNameKey(name) {
  var w = String(name || '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
  // "PNC Bank, N.A." and "PNC" are one bank; "Bank of America" keeps its own words ("of america"), so two "Bank of …" never meet
  var kept = w.filter(function (x) { return x && ['bank', 'na', 'the', 'national', 'association'].indexOf(x) < 0; });
  var k = (kept.length ? kept : w).join(' ');
  return OTHER_NAMES[k] || k;
}

// conns: every bank record (links, statement accounts, removed ones too) -> function (conn) -> the bank's key
export function bankKeys(conns) {
  var parent = {};
  function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
  function add(x) { if (parent[x] === undefined) { parent[x] = x; } return x; }
  function nameOf(c) { return c && c.institution_name ? bankNameKey(c.institution_name) : ''; }
  function idOf(c) { return c && c.institution_id ? 'id:' + String(c.institution_id).toLowerCase() : ''; }
  (conns || []).forEach(function (c) {
    var n = nameOf(c), i = idOf(c);
    if (n) { add(n); } if (i) { add(i); }
    if (n && i) { var a = find(n), b = find(i); if (a !== b) { parent[b] = a; } }
  });
  return function (c) {
    var x = nameOf(c) || idOf(c);
    if (!x) { return 'record:' + String((c && c.id) || '?'); } // nothing says which bank: it stands on its own
    return parent[x] === undefined ? x : find(x);
  };
}

export function isClosedAccount(a) { return /\bclosed\b/i.test(String((a && (a.name || a.official_name)) || '')); }

function labelOf(key, cards) {
  if (key === CASH_KEY) { return 'Cash on Hand'; }
  var live = cards.filter(function (c) { return isLive(c.primary) && c.primary.institution_name; })[0];
  if (live) { return live.primary.institution_name; }
  var known = KNOWN_BANKS.filter(function (n) { return bankNameKey(n) === key; })[0];
  return known || (cards[0] && cards[0].institution_name) || 'Bank';
}

// cards: signInCards(...).cards of one company -> one section per bank, A to Z, Cash on Hand last.
// [{ key, label, cash, cards, live: cards with a bank link, kept: cards kept by hand (statements, cash) }]
export function sectionsByBank(cards, keyOf) {
  var by = {}, order = [];
  (cards || []).forEach(function (card) {
    var k = keyOf(card.primary);
    if (!by[k]) { by[k] = []; order.push(k); }
    by[k].push(card);
  });
  return order.map(function (k) {
    return { key: k, label: labelOf(k, by[k]), cash: k === CASH_KEY, cards: by[k],
      live: by[k].filter(function (c) { return isLive(c.primary); }), kept: by[k].filter(function (c) { return !isLive(c.primary); }) };
  }).sort(function (a, b) { return (a.cash ? 1 : 0) - (b.cash ? 1 : 0) || String(a.label).localeCompare(String(b.label)); });
}

// open accounts first, closed ones at the bottom of their bank; inside each, by the last four digits
export function sortAccounts(rows) {
  return (rows || []).slice().sort(function (x, y) {
    return (isClosedAccount(x.a) ? 1 : 0) - (isClosedAccount(y.a) ? 1 : 0) || String(x.a.mask || '~').localeCompare(String(y.a.mask || '~')) || String(x.a.name || '').localeCompare(String(y.a.name || ''));
  });
}

// where an account's lines come from. ids: every copy of it; linked: a copy sits on a live bank link; lines: the screen's lines
export function linesComeFrom(ids, linked, lines) {
  var stmt = false, hand = false, feed = linked;
  (lines || []).forEach(function (t) {
    if (ids.indexOf(t.account_id) < 0) { return; }
    var p = String(t.plaid_transaction_id || '');
    if (/^manual-hand-/.test(p)) { hand = true; } else if (/^manual-/.test(p)) { stmt = true; } else if (p) { feed = true; }
  });
  if (feed && stmt) { return 'Bank link + statements'; }
  if (feed) { return 'Bank link'; }
  if (hand && !stmt) { return 'Typed by hand'; }
  return hand ? 'Statements + typed by hand' : 'Statements';
}

// ── the statement importer ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// targets: [{ plaid_account_id, mask, institution, connection_status, wave_business_id }]. The same real account (bank + last 4 + company)
// is one choice. Which copy receives the lines: a private one first (so its lines stay hidden), then the bank link, then the newest.
export function oneTargetPerAccount(targets, conns, accs, privateIds) {
  var keyOf = bankKeys(conns), connById = {}, accById = {}, priv = {};
  (conns || []).forEach(function (c) { connById[c.id] = c; });
  (accs || []).forEach(function (a) { accById[a.plaid_account_id] = a; });
  (privateIds || []).forEach(function (id) { priv[id] = true; });
  function rank(t) { var c = connById[(accById[t.plaid_account_id] || {}).connection_id]; return [priv[t.plaid_account_id] ? 0 : 1, isLive(c) ? 0 : 1, String((c && c.created_at) || '')]; }
  function better(a, b) { var x = rank(a), y = rank(b); return x[0] !== y[0] ? x[0] < y[0] : x[1] !== y[1] ? x[1] < y[1] : x[2] > y[2]; }
  var by = {}, out = [];
  (targets || []).forEach(function (t) {
    var a = accById[t.plaid_account_id] || {}, c = connById[a.connection_id];
    var k = t.mask && c ? keyOf(c) + '|' + (t.wave_business_id || accountCompanyOf(a, c)) + '|' + t.mask : 'one|' + t.plaid_account_id;
    if (by[k] === undefined) { by[k] = out.length; out.push(t); } else if (better(t, out[by[k]])) { out[by[k]] = t; }
  });
  return out;
}

// The account a statement belongs to: the last four printed on it, and its bank when the file says so. Only when exactly one fits.
export function targetForStatement(targets, file) {
  var mask = String((file && file.mask) || ''), bank = file && file.bank ? bankNameKey(file.bank) : '';
  if (!/^\d{4}$/.test(mask)) { return null; }
  var fit = (targets || []).filter(function (t) { return String(t.mask) === mask && t.connection_status !== 'archived' && (!bank || bankNameKey(t.institution) === bank); });
  return fit.length === 1 ? fit[0] : null;
}

// Bank buttons for a new account: the known banks and every bank already in the Hub, each once, A to Z.
export function bankChoices(targets) {
  var seen = {}, out = [];
  KNOWN_BANKS.concat((targets || []).map(function (t) { return t.institution; })).forEach(function (n) {
    var k = bankNameKey(n);
    if (!k || k === CASH_KEY || /^\(/.test(String(n)) || seen[k]) { return; }
    seen[k] = true; out.push(n);
  });
  return out.sort(function (a, b) { return String(a).localeCompare(String(b)); });
}

// "Chase9001_Activity20261201.CSV" -> { bank: 'Chase', mask: '9001' }. A CSV has no heading of its own; its file name often does.
// Only digits that ARE the last four of an account in the list count, so a date or a counter in the name is never taken for an account.
export function accountInFileName(name, targets) {
  var s = String(name || '').replace(/\.[a-z0-9]+$/i, ''), low = s.toLowerCase();
  var masks = (low.match(/\d+/g) || []).filter(function (d) { return d.length === 4; });
  var bank = bankChoices(targets).filter(function (n) { var k = bankNameKey(n).replace(/ /g, ''); return k.length > 2 && low.replace(/[^a-z]/g, '').indexOf(k) >= 0; })[0] || '';
  if (!bank && /amex/.test(low)) { bank = 'American Express'; }
  var hit = masks.filter(function (m, i) { return masks.indexOf(m) === i && (targets || []).some(function (t) { return String(t.mask) === m; }); });
  return hit.length === 1 && bank ? { bank: bank, mask: hit[0] } : null;
}
