// v55.83-AIV — one real bank account can sit in the Hub more than once (its statements, its bank link, a newer bank link). A private
// account is private on EVERY copy: the database hides lines by the copy they sit on, so one copy without the mark shows them to the team.
// A copy is the same bank and the same last four digits (lib/account-twins-server). var + concat.
import { accountTwins } from './account-twins-server';
import { bankNameKey } from './bank-sections';

export function noPrivateColumn(e) { var m = String((e && e.message) || ''); return (e && e.code === '42703') || (/is_private/.test(m) && /does not exist|schema cache/i.test(m)); }

// Every copy of this account, itself included.
export async function copiesOf(db, accountId) {
  var t = await accountTwins(db, [accountId]);
  return t[accountId] && t[accountId].length ? t[accountId] : [accountId];
}

// Marks the given accounts private when another copy of the same account already is. Never takes a mark away.
// -> { marked: [ids] }. Throws when it cannot tell: the caller must not save lines on an account it could not check.
export async function keepCopiesPrivate(db, accountIds) {
  var ids = (accountIds || []).filter(Boolean);
  if (!ids.length) { return { marked: [] }; }
  var priv = await db.from('plaid_accounts').select('plaid_account_id, mask, connection_id').eq('is_private', true);
  if (priv.error) { if (noPrivateColumn(priv.error)) { return { marked: [] }; } throw new Error('Could not check which accounts are private.'); }
  var isPriv = {}, byMask = {};
  (priv.data || []).forEach(function (a) { isPriv[a.plaid_account_id] = true; if (a.mask) { (byMask[String(a.mask)] = byMask[String(a.mask)] || []).push(a); } });
  if (!Object.keys(byMask).length) { return { marked: [] }; }
  var mine = await db.from('plaid_accounts').select('plaid_account_id, mask, connection_id').in('plaid_account_id', ids);
  if (mine.error) { throw new Error('Could not check which accounts are private.'); }
  var ask = (mine.data || []).filter(function (a) { return !isPriv[a.plaid_account_id] && a.mask && byMask[String(a.mask)]; });
  if (!ask.length) { return { marked: [] }; }
  // read here and not through accountTwins: that one says "no copy" when a read fails, and here a failed read must stop the caller.
  // A removed bank link counts too: a private account that is linked again starts private.
  var connIds = {};
  ask.forEach(function (a) { connIds[a.connection_id] = true; byMask[String(a.mask)].forEach(function (p) { connIds[p.connection_id] = true; }); });
  var conns = await db.from('bank_connections').select('id, institution_name').in('id', Object.keys(connIds));
  if (conns.error || !conns.data) { throw new Error('Could not check which accounts are private.'); }
  var nameOf = {}; conns.data.forEach(function (c) { nameOf[c.id] = String(c.institution_name || ''); });
  function firstWord(x) { return (x.toLowerCase().match(/[a-z0-9]+/) || [''])[0]; }
  function sameBank(x, y) { return !!x && !!y && (bankNameKey(x) === bankNameKey(y) || firstWord(x) === firstWord(y)); }
  var mark = ask.filter(function (a) { return byMask[String(a.mask)].some(function (p) { return sameBank(nameOf[a.connection_id], nameOf[p.connection_id]); }); })
    .map(function (a) { return a.plaid_account_id; });
  if (!mark.length) { return { marked: [] }; }
  var up = await db.from('plaid_accounts').update({ is_private: true }).in('plaid_account_id', mark).select('plaid_account_id');
  if (up.error || !up.data || up.data.length !== mark.length) { throw new Error('Could not keep a private account private.'); }
  return { marked: mark };
}
