'use client';
// Books Home: the "Projected balance" row and the accounts behind it (Max, 24 Dec 2026).
// The numbers come from the server (src/lib/bank-total.js); this file only shows them.
// Every colour is set inline: dark text on a white or pale box, whatever the Hub skin does to text classes.
import React from 'react';
import { BALANCE_OLD_DAYS } from '../lib/bank-total';

var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmt(n) { if (n == null) { return '•••'; } return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function usd(n) { if (n == null) { return '•••'; } var v = Number(n) || 0; return (v < 0 ? '−$' : '$') + fmt(Math.abs(v)); }

// '2026-12-02' → '2 Dec' (the year is added when it is not this year)
export function shortDay(iso, today) {
  var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) { return ''; }
  var out = Number(m[3]) + ' ' + (MONTHS[Number(m[2]) - 1] || m[2]);
  return String(today || '').substring(0, 4) === m[1] ? out : out + ' ' + m[1];
}
export function daysOld(iso, today) {
  var a = Date.parse(String(iso || '').substring(0, 10)); var b = Date.parse(String(today || '').substring(0, 10));
  if (isNaN(a) || isNaN(b)) { return null; }
  return Math.max(0, Math.round((b - a) / 86400000));
}
function ageWords(days) { if (days == null) { return ''; } if (days <= 0) { return 'today'; } return days === 1 ? '1 day old' : days + ' days old'; }
// '••1234' for a real last 4; an account with no number (cash on hand) goes by its name
export function hasNumber(a) { return /^\d{2,6}$/.test(String((a && a.mask) || '')); }
export function accountLabel(a) { return hasNumber(a) ? '••' + a.mask : String((a && (a.name || a.mask)) || 'no number'); }
// An answer from a server older than this build has only the total: the row then reads as it did before.
export function hasBankSplit(bb) { return !!bb && typeof bb.bank === 'number' && typeof bb.cards === 'number'; }
function leftOutWords(n) { return n === 1 ? '1 account you may not see is not included' : n + ' accounts you may not see are not included'; }

// One table row: the label with how the bank money is made up, then one projected number per window.
export function ProjectedBalanceRow(props) {
  var bb = props.bankBalance; var buckets = props.buckets || {}; var order = props.bucketOrder || [];
  if (!bb) { return null; }
  var split = hasBankSplit(bb);
  var today = (split && bb.today) || props.today; // the Hub's day, as the server counted the ages
  var isOld = split && bb.oldest_days != null && bb.oldest_days >= BALANCE_OLD_DAYS;
  // cards owed are taken off; a card the bank owes US on (a credit) is added, and said so
  var cardWords = !split ? '' : bb.cards > 0 ? ' − cards ' + usd(bb.cards) : bb.cards < 0 ? ' + card credit ' + usd(-bb.cards) : '';
  return <tr style={{ borderTop: '1px solid #e2e8f0' }}>
    <td className="py-1 pr-2 font-bold whitespace-nowrap" style={{ color: '#1d4ed8' }}>💰 Projected balance
      {!split && <div className="text-[9px] font-semibold" style={{ color: '#64748b' }}>bank ${fmt(bb.total)} (as of {bb.as_of}) + position</div>}
      {split && <div className="text-[10px] font-semibold" style={{ color: '#334155', lineHeight: 1.5 }}>
        <div>{'bank ' + usd(bb.bank) + (cardWords || ' + position')}</div>
        {cardWords ? <div style={{ color: '#0f172a', fontWeight: 800 }}>{'= ' + usd(bb.total) + ' + position'}</div> : null}
        {bb.oldest ? <div style={{ color: isOld ? '#7f1d1d' : '#334155', fontWeight: isOld ? 800 : 600 }}>{'oldest balance: ' + shortDay(bb.oldest, today) + (bb.oldest_days != null ? ', ' + ageWords(bb.oldest_days) : '')}</div> : null}
        {bb.undated > 0 ? <div style={{ color: '#7f1d1d', fontWeight: 800 }}>{bb.undated === 1 ? '1 balance has no date' : bb.undated + ' balances have no date'}</div> : null}
        {bb.investments ? <div>{'investments ' + usd(bb.investments) + ': not counted'}</div> : null}
        {bb.private_hidden > 0 ? <div style={{ color: '#7f1d1d', fontWeight: 800 }}>{leftOutWords(bb.private_hidden)}</div> : null}
        {props.onToggle ? <button type="button" onClick={props.onToggle} className="mt-1 px-2 py-1 text-[11px] font-extrabold" style={{ background: '#ffffff', color: '#1d4ed8', border: '2px solid #1d4ed8' }}>{props.open ? 'Hide the accounts' : 'See the accounts'}</button> : null}
      </div>}
    </td>
    {order.map(function (b) {
      var run = buckets[b] ? Number(buckets[b].running) || 0 : 0;
      var pb = Math.round((bb.total + run) * 100) / 100;
      var pos2 = pb >= 0;
      return <td key={b} className="py-1 px-1 text-right font-extrabold tabular-nums" style={{ color: pos2 ? '#1e3a8a' : '#7f1d1d', background: pos2 ? '#eff6ff' : '#fff1f2' }}>{(pos2 ? '$' : '−$') + fmt(Math.abs(pb))}</td>;
    })}
  </tr>;
}

// The list behind the row: every account, its balance and the day of that balance, in the order it is added up.
export function BankMoneyPanel(props) {
  var bb = props.bankBalance;
  if (!hasBankSplit(bb)) { return null; }
  var today = bb.today || props.today;
  var list = bb.accounts || [];
  function of(kind) { return list.filter(function (a) { return a.kind === kind; }); }
  function accountLine(a, i) {
    var d = daysOld(a.as_of, today);
    var old = a.counted !== 0 && Math.round((Number(a.balance) || 0) * 100) !== 0 && (!a.as_of || (d != null && d >= BALANCE_OLD_DAYS));
    return <div key={a.kind + i} className="flex gap-2 items-baseline py-1" style={{ borderTop: '1px solid #e2e8f0' }}>
      <div className="flex-1 min-w-0 text-[12px]" style={{ color: '#0f172a' }}>
        <span style={{ fontWeight: 800 }}>{accountLabel(a)}</span>{hasNumber(a) && a.name ? ' · ' + a.name : ''}
        <div className="text-[11px]" style={{ color: old ? '#7f1d1d' : '#475569', fontWeight: old ? 800 : 600 }}>{a.as_of ? 'balance of ' + shortDay(a.as_of, today) + (d != null ? ', ' + ageWords(d) : '') : 'balance with no date'}</div>
        {a.link_removed ? <div className="text-[11px]" style={{ color: '#7f1d1d', fontWeight: 800 }}>Its bank link was removed: this balance will not update.</div> : null}
      </div>
      <div className="text-[13px] tabular-nums whitespace-nowrap" style={{ color: '#0f172a', fontWeight: 700 }}>{usd(a.balance)}</div>
    </div>;
  }
  function head(label, amount, strong) {
    return <div className="flex gap-2 items-baseline py-1.5" style={{ borderTop: '2px solid #0f172a', color: '#0f172a' }}>
      <div className="flex-1 text-[13px]" style={{ fontWeight: 800 }}>{label}</div>
      {amount === undefined ? null : <div className={(strong ? 'text-[16px]' : 'text-[14px]') + ' tabular-nums whitespace-nowrap'} style={{ fontWeight: 800 }}>{amount}</div>}
    </div>;
  }
  function apart(label, kind, amount) {
    var rows = of(kind);
    if (!rows.length) { return null; }
    return <div style={{ background: '#e2e8f0', padding: '4px 8px', marginTop: 6 }}>
      <div className="flex gap-2 items-baseline py-1" style={{ color: '#0f172a' }}>
        <div className="flex-1 text-[12px]" style={{ fontWeight: 800 }}>{label}</div>
        <div className="text-[13px] tabular-nums whitespace-nowrap" style={{ fontWeight: 800 }}>{usd(amount)}</div>
      </div>
      {rows.map(accountLine)}
    </div>;
  }
  var none = bb.no_balance || [];
  var hasApart = of('investment').length + of('brokerage_cash').length + of('card_inside').length + of('removed').length + of('other').length > 0;
  return <div className="hub-light mt-2 p-3" style={{ background: '#ffffff', border: '2px solid #1d4ed8', color: '#0f172a' }}>
    <div className="flex gap-2 items-center flex-wrap mb-1">
      <div className="text-[14px]" style={{ fontWeight: 800, color: '#0f172a' }}>Bank money in Projected balance</div>
      <div className="flex-1" />
      {props.onClose ? <button type="button" onClick={props.onClose} className="px-3 py-1.5 text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#0f172a', border: '2px solid #0f172a' }}>✕ Close</button> : null}
    </div>
    <div className="text-[12px] mb-2" style={{ color: '#334155' }}>Each balance is the last one the bank gave the Hub. The date beside it is the day of that balance.</div>
    {head('Bank accounts', usd(bb.bank))}
    {of('bank').map(accountLine)}
    {of('bank').length ? null : <div className="text-[12px] py-1" style={{ color: '#334155' }}>No bank account has a saved balance.</div>}
    {of('card').length ? head('Owed on cards', usd(-bb.cards)) : null}
    {of('card').map(accountLine)}
    {head('Bank, less cards', usd(bb.total), true)}
    {hasApart ? <div className="text-[13px] mt-3" style={{ fontWeight: 800, color: '#0f172a' }}>Shown, not counted</div> : null}
    {apart('Investments', 'investment', bb.investments)}
    {apart('Cash of an investment account: already inside it', 'brokerage_cash', bb.brokerage_cash)}
    {apart('Additional card: already inside its main card', 'card_inside', bb.cards_inside)}
    {apart('Removed from this company in Bank accounts', 'removed', bb.removed)}
    {apart('Other accounts: not a bank account or card, or not in US dollars', 'other', bb.other)}
    {none.length ? <div className="text-[12px] mt-3" style={{ color: '#334155' }}>
      <span style={{ fontWeight: 800, color: '#0f172a' }}>{none.length === 1 ? '1 account has no saved balance and is not counted: ' : none.length + ' accounts have no saved balance and are not counted: '}</span>
      {none.map(accountLabel).join(', ')}
    </div> : null}
    {bb.private_hidden > 0 ? <div className="text-[12px] mt-2" style={{ color: '#7f1d1d', fontWeight: 800 }}>{leftOutWords(bb.private_hidden) + '.'}</div> : null}
  </div>;
}
