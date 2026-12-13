// v55.83-AHR (Max 13 Dec 2026: "whatever is on the KTC transactions, whatever's been matched as priority 1 ... If it's not there,
// then you use whatever's on the hub, on the Wave hub") — KTC's tax record (the Wave record kept in the Hub, up to 31 Oct 2026) FOLLOWS
// KTC transactions for customer deposits: each time a Tax portal report is read, a deposit tied to its Hub bank line is split the way
// KTC transactions holds it. Nothing is stored and Wave is never changed: the split is worked out on every read, so a match, an unmatch
// or a credit made in KTC transactions shows in the Tax portal the next time it opens.
//
// Which deposits follow: ONE bank line + ONE other line (no Wave invoice number — Wave's own invoice payments stay Wave's), and that other
// line sits in Uncategorized Income or one of the 9 Dec 2026 clean-up accounts below. The pieces (the 9 Dec rule for invoices kept):
//   invoice payment, invoice also in Wave   → Accounts Receivable (Wave already counted the sale)
//   invoice payment, invoice only in the Hub → Sales (invoiced in the Hub)
//   open customer credit (extra paid)       → Customer credits held (extra paid, not yet on an invoice) — income, as before
//   money parked as uncategorized           → Customer payments not matched to a Hub invoice
//   not placed in the Hub                   → stays where the tax record has it (from Sales (invoiced in the Hub) / Accounts
//                                             Receivable it goes back to "not matched": the Hub no longer has an invoice for it)
// A deposit with more payments and credits than its money is NOT split (it is listed to be fixed). Plain JS, client-safe.

export var FOLLOW_LAST_DAY = '2026-10-31'; // = KTC_WAVE_LAST_DAY: from 1 Nov 2026 the Hub books are KTC's book
export var FOLLOW_ACCOUNTS = {
  'Uncategorized Income': '["income","uncategorized income"]',
  'Customer payments not matched to a Hub invoice': '["income","customer payments not matched to a hub invoice"]',
  'Sales (invoiced in the Hub)': '["income","sales (invoiced in the hub)"]',
  'Accounts Receivable': '["other","accounts receivable"]',
};
export var FOLLOW_TARGETS = {
  sales_hub: { account_key: '["income","sales (invoiced in the hub)"]', account_name: 'Sales (invoiced in the Hub)', account_group: 'Income', account_type: 'Income', kind: 'income' },
  ar: { account_key: '["other","accounts receivable"]', account_name: 'Accounts Receivable', account_group: 'Asset', account_type: 'System Receivable Invoice', kind: 'other' },
  credit: { account_key: '["income","customer credits held (extra paid, not yet on an invoice)"]', account_name: 'Customer credits held (extra paid, not yet on an invoice)', account_group: 'Income', account_type: 'Income', kind: 'income' },
  parked: { account_key: '["income","customer payments not matched to a hub invoice"]', account_name: 'Customer payments not matched to a Hub invoice', account_group: 'Income', account_type: 'Income', kind: 'income' },
};
export var FOLLOW_ORDER = ['sales_hub', 'ar', 'credit', 'parked'];
var BANK_TYPES = { 'Cash and Bank': true, 'Credit Card': true };
function n(v) { var x = Number(v); return isFinite(x) ? Math.round(x) : 0; }
function cents(v) { var x = Number(v); return isFinite(x) ? Math.round(x * 100) : 0; }
function cleanNo(v) { var s = String(v === null || v === undefined ? '' : v).trim(); return s ? s : null; }
function lineKey(l) { return String(l.month_start).substring(0, 10) + '#' + l.source_row; }
export function followLineKey(l) { return lineKey(l); }
function uniq(a) { var o = []; (a || []).forEach(function (x) { if (x && o.indexOf(x) < 0) { o.push(x); } }); return o; }

// What KTC transactions holds for one Hub bank deposit (dollars in, cents out). payments: [{ amount, voided, sync_status, invoice: { number,
// in_wave, party } }] · credits: [{ amount, party }] (open only) · parked: [amount] (open only) → { hub_id, amount_minor, invoices, credits, parked_minor }
var VOID_SYNC = { void: 1, voided: 1, cancelled: 1, reversed: 1, deleted: 1 };
export function hubPlacement(hub, payments, credits, parked) {
  var out = { hub_id: hub && hub.id ? String(hub.id) : null, amount_minor: cents(hub && hub.amount_abs), invoices: [], credits: [], parked_minor: 0 };
  (payments || []).forEach(function (p) {
    if (!p || p.voided === true || VOID_SYNC[String(p.sync_status || '').toLowerCase()]) { return; }
    var m = cents(p.amount); if (!m) { return; }
    var inv = p.invoice || {};
    out.invoices.push({ minor: m, in_wave: !!inv.in_wave, ref: inv.number || null, party: inv.party || null });
  });
  (credits || []).forEach(function (c) { var m = cents(c && c.amount); if (m > 0) { out.credits.push({ minor: m, party: (c && c.party) || null }); } });
  (parked || []).forEach(function (a) { var m = cents(a); if (m > 0) { out.parked_minor += m; } });
  return out;
}

// txnLines: every line of ONE Wave transaction (wave_history_ledger_lines) · place: hubPlacement(...) of the Hub line tied to it
// → null (nothing changes) | { skip: 'over', ... } | { wave_transaction_id, side, bank, posted_date, from_account, from_key, pieces, rest_minor, hub_id }
export function planFollow(txnLines, place) {
  if (!place) { return null; }
  var lines = txnLines || [];
  var banks = lines.filter(function (l) { return BANK_TYPES[l.account_type]; });
  var rest = lines.filter(function (l) { return !BANK_TYPES[l.account_type]; });
  if (banks.length !== 1 || rest.length !== 1) { return null; }
  if (lines.some(function (l) { return cleanNo(l.invoice_number); })) { return null; } // Wave's own invoice payment: Wave decides
  var b = banks[0]; var s = rest[0];
  var dep = n(b.debit_minor) - n(b.credit_minor);
  if (!(dep > 0) || n(s.credit_minor) !== dep || n(s.debit_minor) !== 0) { return null; }
  var fromKey = FOLLOW_ACCOUNTS[s.account_name]; if (!fromKey) { return null; }
  if (place.amount_minor !== dep) { return null; }
  var sum = { sales_hub: 0, ar: 0, credit: 0, parked: 0 }; var refs = { sales_hub: [], ar: [], credit: [], parked: [] };
  (place.invoices || []).forEach(function (i) { var k = i.in_wave ? 'ar' : 'sales_hub'; sum[k] += i.minor; refs[k].push(i.ref ? (i.ref + (i.party ? ' · ' + i.party : '')) : (i.party || '')); });
  (place.credits || []).forEach(function (c) { sum.credit += c.minor; refs.credit.push(c.party || 'the customer'); });
  sum.parked += n(place.parked_minor);
  var placed = sum.sales_hub + sum.ar + sum.credit + sum.parked;
  var restMinor = dep - placed;
  if (restMinor < 0) { return { skip: 'over', over_minor: -restMinor, hub_id: place.hub_id, posted_date: String(s.posted_date || '').substring(0, 10), amount_minor: dep, from_account: s.account_name };}
  // money the Hub no longer has on an invoice cannot stay under an invoice account: it goes back to "not matched"
  if (restMinor > 0 && (s.account_name === 'Sales (invoiced in the Hub)' || s.account_name === 'Accounts Receivable')) { sum.parked += restMinor; refs.parked.push('not placed in KTC transactions'); restMinor = 0; }
  var pieces = [];
  FOLLOW_ORDER.forEach(function (k) { if (sum[k] > 0) { pieces.push({ target: k, minor: sum[k], refs: uniq(refs[k]) }); } });
  if (!pieces.length) { return null; }
  if (restMinor === 0 && pieces.length === 1 && FOLLOW_TARGETS[pieces[0].target].account_name === s.account_name) { return null; } // already where the Hub says
  return { wave_transaction_id: s.wave_transaction_id || null, side: s, bank: b, posted_date: String(s.posted_date || '').substring(0, 10), from_account: s.account_name, from_key: fromKey,
    pieces: pieces, rest_minor: restMinor, hub_id: place.hub_id, amount_minor: dep };
}

// plans → Wave lines with each followed side line replaced by its pieces (+ the rest, in the account it was in). The bank line's
// other_accounts names the pieces' accounts. Every piece carries hub_follow (what it is and why).
export function applyFollowToLines(rows, plans) {
  var bySide = {}; var byTxn = {};
  (plans || []).forEach(function (p) { if (p && p.pieces) { bySide[lineKey(p.side)] = p; if (p.wave_transaction_id) { byTxn[String(p.wave_transaction_id)] = p; } } });
  var out = [];
  (rows || []).forEach(function (r) {
    var p = bySide[lineKey(r)];
    if (p && r.account_name === p.side.account_name && n(r.credit_minor) === n(p.side.credit_minor)) {
      var count = p.pieces.length + (p.rest_minor > 0 ? 1 : 0);
      p.pieces.forEach(function (pc, i) {
        var t = FOLLOW_TARGETS[pc.target];
        out.push(Object.assign({}, r, { account_name: t.account_name, account_group: t.account_group, account_type: t.account_type, debit_minor: 0, credit_minor: pc.minor,
          hub_follow: { kind: pc.target, refs: pc.refs, hub_id: p.hub_id, from_account: p.from_account, piece: i + 1, pieces: count, amount_minor: p.amount_minor } }));
      });
      if (p.rest_minor > 0) { out.push(Object.assign({}, r, { credit_minor: p.rest_minor, hub_follow: { kind: 'rest', refs: [], hub_id: p.hub_id, from_account: p.from_account, piece: count, pieces: count, amount_minor: p.amount_minor } })); }
      return;
    }
    var q = r.wave_transaction_id ? byTxn[String(r.wave_transaction_id)] : null;
    if (q && BANK_TYPES[r.account_type]) {
      var names = q.pieces.map(function (pc) { return FOLLOW_TARGETS[pc.target].account_name; }); if (q.rest_minor > 0) { names.push(q.from_account); }
      out.push(Object.assign({}, r, { other_accounts: uniq(names).join(', '), hub_follow_bank: true })); return;
    }
    out.push(r);
  });
  return out;
}

// plans (already limited to the totals' dates) → per-account totals with the same moves. A plan whose old account is not in the totals
// is left out (nothing moves rather than a number that does not add up).
export function applyFollowToTotals(totals, plans) {
  var rows = (totals || []).map(function (a) { return Object.assign({}, a); });
  function find(key) { for (var i = 0; i < rows.length; i++) { if (rows[i].account_key === key) { return rows[i]; } } return null; }
  (plans || []).forEach(function (p) {
    if (!p || !p.pieces) { return; }
    var from = find(p.from_key); if (!from || n(from.credit_minor) < p.amount_minor) { return; }
    p.pieces.forEach(function (pc) {
      var t = FOLLOW_TARGETS[pc.target]; var to = find(t.account_key);
      if (!to) { to = { account_key: t.account_key, account_name: t.account_name, account_group: t.account_group, account_type: t.account_type, kind: t.kind, debit_minor: 0, credit_minor: 0, lines: 0 }; rows.push(to); }
      from.credit_minor = n(from.credit_minor) - pc.minor;
      to.credit_minor = n(to.credit_minor) + pc.minor; to.lines = n(to.lines) + 1;
    });
    if (!(p.rest_minor > 0)) { from.lines = n(from.lines) - 1; }
  });
  return rows.filter(function (a) { return !(n(a.lines) <= 0 && n(a.debit_minor) === 0 && n(a.credit_minor) === 0); });
}

// one deposit's split in words: "Sales (invoiced in the Hub) $600.00 + Customer credits held (...) $400.00"
function usd(minor) { return '$' + (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
export function followSummary(plan) {
  if (!plan || !plan.pieces) { return ''; }
  var bits = plan.pieces.map(function (pc) { return FOLLOW_TARGETS[pc.target].account_name + ' ' + usd(pc.minor); });
  if (plan.rest_minor > 0) { bits.push(plan.from_account + ' ' + usd(plan.rest_minor)); }
  return bits.join(' + ') + ' — follows KTC transactions (was ' + plan.from_account + ')';
}
// one line's words for the screens: "Follows KTC transactions: part 1 of 2 — invoice FIXTURE 101 · FIXTURE CO"
var KIND_WORDS = { sales_hub: 'invoice', ar: 'invoice (also in Wave)', credit: 'credit held for', parked: 'parked as uncategorized', rest: 'not placed in KTC transactions' };
export function followWords(hf) {
  if (!hf) { return ''; }
  var who = (hf.refs || []).join('; ');
  return 'Follows KTC transactions' + (hf.pieces > 1 ? ': part ' + hf.piece + ' of ' + hf.pieces : '') + ' — ' + KIND_WORDS[hf.kind] + (who && hf.kind !== 'parked' && hf.kind !== 'rest' ? ' ' + who : '') + ' (was ' + hf.from_account + ')';
}
