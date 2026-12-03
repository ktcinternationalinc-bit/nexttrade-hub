// v55.83-AAI rev2 — the pure rules of the 🧹 Wave clean-up worklists (route: src/app/api/accounting/ktc-worklists). No DB, testable.
// SWC-safe: var + concat. Server-safe (no 'use client' imports).
import { isPaymentVoid } from './payment-matching';
import { fundingIdentity, fundingPayerOfText, FUNDING_DESTINATIONS } from './party-funds';
// money IN from one of the funding accounts Max named (the same account endings as party-funds, read the other way: 'from CHK ...9909')
function fundingSourceOfText(text) {
  var t = String(text || '');
  for (var i = 0; i < FUNDING_DESTINATIONS.length; i++) { var d = FUNDING_DESTINATIONS[i]; if (new RegExp('\\bfrom\\s+(?:chk|checking|sav|savings)\\b[^0-9]{0,8}' + d.suffix + '(?![0-9])', 'i').test(t)) { return d.payer; } }
  return null;
}
function cents(n) { return Math.round((Number(n) || 0) * 100); }
function money(c) { return Math.round(c) / 100; }
// A line whose own rules live elsewhere: no one-click category from this screen, Bank Review only (the reason is shown).
export function guardOf(t) {
  if (!t) { return null; }
  var cls = String(t.classification || '').toLowerCase();
  if (t.transfer_group_id) { return 'Part of a transfer pair — change it in Bank Review, where both sides stay together.'; }
  if (/transfer/.test(cls)) { return 'Categorised as a transfer — change it in Bank Review, where its other side is checked.'; }
  if (/returned/.test(cls)) { return 'A returned check — it nets against its deposit; change it in Bank Review.'; }
  if (t.company_category) { return 'A company (Nextrade) line — it follows the Nextrade rules and the 1 June cut-off; change it in Bank Review.'; }
  var txt = String(t.name || '') + ' ' + String(t.merchant_name || '');
  var f = fundingIdentity(t) || (t.direction === 'in' ? { payer: fundingSourceOfText(txt) || fundingPayerOfText(txt) } : null);
  if (f && f.payer) { return 'Money involving ' + f.payer + ' (RTM / Nextrade funds) — it follows the funding rules; change it in Bank Review.'; }
  return null;
}
// Codex AAI-01: compare what the Hub applied from this bank line to the suggested invoice(s) with the Wave amount.
// → { state: 'linked' | 'partly_linked' | 'not_linked' | 'over_linked' | 'ambiguous' | 'no_amount' | 'no_bank_line', applied, remaining }
export function paymentState(expected, bankLineId, suggestions, paymentsOfLine) {
  var exp = cents(expected);
  var ids = {}; (suggestions || []).forEach(function (v) { ids[v.id] = 1; });
  var applied = 0;
  (paymentsOfLine || []).forEach(function (p) { if (!isPaymentVoid(p) && ids[p.accounting_invoice_id]) { applied += cents(p.amount); } });
  var out = { applied: money(applied), remaining: money(Math.max(exp - applied, 0)) };
  if (!bankLineId) { out.state = 'no_bank_line'; out.remaining = money(Math.max(exp, 0)); return out; }
  if (!(exp > 0)) { out.state = 'no_amount'; out.remaining = 0; return out; }
  if ((suggestions || []).length > 1) { out.state = 'ambiguous'; return out; }
  if (applied === 0) { out.state = 'not_linked'; return out; }
  if (Math.abs(applied - exp) <= 1) { out.state = 'linked'; out.remaining = 0; return out; }
  out.state = applied < exp ? 'partly_linked' : 'over_linked';
  return out;
}
export var STATE_TODO = {
  not_linked: function (c) { return 'Link this payment to invoice ' + (c.invoice_number || '?') + ' in Bank Review.'; },
  partly_linked: function (c, s) { return 'Only $' + s.applied.toFixed(2) + ' of this payment is linked to invoice ' + (c.invoice_number || '?') + ' — $' + s.remaining.toFixed(2) + ' is still to place. Check it in Bank Review.'; },
  over_linked: function (c, s) { return 'The Hub linked $' + s.applied.toFixed(2) + ' to invoice ' + (c.invoice_number || '?') + ' but Wave had $' + Number(c.amount || 0).toFixed(2) + ' — check it in Bank Review.'; },
  ambiguous: function (c) { return 'More than one Hub invoice has the number ' + (c.invoice_number || '?') + ' — pick the right one in Bank Review. This line stays open until a person checks it.'; },
  no_amount: function () { return 'The Wave amount is missing — check this payment by hand in Bank Review.'; },
  no_bank_line: function () { return 'Wave has this payment but no single Hub bank line matched — find it in Bank Review.'; },
};

