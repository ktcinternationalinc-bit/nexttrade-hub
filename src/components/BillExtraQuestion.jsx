'use client';
// v55.83-AJH — "Who paid the extra?" on a bill above its estimate (Max, 24 Dec 2026: "was this overcharge given to the customer, or did we
// eat this charge? All this stuff should be documented somewhere."). The same question on the bill card, in Bills → Validate and in the
// wire's Validate window. Rules: lib/bill-extra.js (the server checks them again and saves the answer).
import React, { useState, useEffect } from 'react';
import { currentAnswer, extraProblem, centsText, answerTitle } from '../lib/bill-extra';
import { niceWhen } from '../lib/audit-words';
import css from './BillCard.module.css';

// What the question needs for one bill: is it switched on, the answers so far, the invoices of the release. api(body) → Promise.
// → { context: null (loading) | { ready, answers, invoices, … , failed }, reload }
export function useExtraContext(api, billId, wanted) {
  var s = useState(null); var context = s[0]; var setContext = s[1];
  var s2 = useState(0); var turn = s2[0]; var setTurn = s2[1];
  useEffect(function () {
    var live = true; setContext(null);
    if (!billId || !wanted) { return function () { live = false; }; }
    api({ action: 'bill_card', id: billId, question_only: true }).then(function (j) {
      if (live) { setContext(j && j.ok && j.extra ? Object.assign({ billId: billId }, j.extra) : { billId: billId, failed: true, error: (j && j.error) || 'The question did not load.' }); }
    });
    return function () { live = false; };
  }, [billId, !!wanted, turn]); // eslint-disable-line react-hooks/exhaustive-deps
  return { context: context && context.billId === billId ? context : null, reload: function () { setTurn(turn + 1); } };
}

// what still stops the validation because of the extra ('' = nothing)
export function extraStillNeeded(extra, context, value) {
  if (!extra) { return ''; }
  if (!context) { return 'wait for the question about the extra ' + centsText(extra.extraCents) + ' to load'; }
  if (context.failed || context.error) { return 'the question about the extra did not load: press “Try again” under it'; }
  if (!context.ready) { return ''; } // the database step was not run yet: nothing is asked
  if (!(value && value.answer) && currentAnswer(extra, context.answers)) { return ''; }
  var p = extraProblem(value, extra);
  return p ? 'who paid the extra: ' + p : '';
}

// one plain sentence on what the Hub sees on the customer's invoice. It never says the extra was charged.
export function invoiceWords(context) {
  var c = context || {};
  if (c.invoices_error) { return c.invoices_error; }
  if (c.restricted) { return 'The invoice of this release is shown to people who manage bills or may see invoices.'; }
  var list = c.invoices || [];
  if (!list.length) { return c.hidden ? 'The invoice of this release is older than the dates you can see.' : 'The Hub found no invoice for this release.'; }
  return list.map(function (i) {
    if (!i.lines.length) { return 'Invoice ' + i.number + ' has no line for trucking, storage or another extra.'; }
    return 'Invoice ' + i.number + ' has ' + i.lines.map(function (l) { return '“' + l.description + '”' + (l.amount == null ? '' : ' ' + centsText(Math.round(l.amount * 100))); }).join(' and ') + '. Check if the extra is in it.';
  }).join(' ');
}

export function ExtraAnswered(p) {
  var a = p.answer; var Tag = p.tag || 'div';
  return <Tag className={css.answered + ' ' + (p.className || '')} data-testid="extra-answered">
    <h3>{answerTitle(a)}</h3>
    <p>{a.answer === 'customer' ? 'On invoice ' + a.invoice_number + '. ' : ''}{'“' + a.note + '”'}<br /><span className={css.muted}>{(a.answered_by_name || 'Name not recorded') + ' · ' + niceWhen(a.answered_at)}</span></p>
    {p.onChange && <p><button type="button" className={css.link} onClick={p.onChange}>Change the answer</button></p>}
  </Tag>;
}

// The two buttons and the fields. value = { answer, amount, invoice_number, note }
export function ExtraFields(p) {
  var v = p.value || {}; var x = p.extra; var invoices = (p.context && p.context.invoices) || []; var all = (x.extraCents / 100).toFixed(2);
  function set(patch) { p.onChange(Object.assign({}, v, patch)); }
  function pick(answer) {
    if (answer === v.answer) { return; }
    set({ answer: answer }); // nothing is filled in: the amount and the invoice are the person's own answer
  }
  return <div>
    <div className={css.buttons} role="group" aria-label="Who paid the extra">
      <button type="button" className={css.button} aria-pressed={v.answer === 'customer'} disabled={p.disabled} onClick={function () { pick('customer'); }}>Charged to the customer</button>
      <button type="button" className={css.button} aria-pressed={v.answer === 'ktc'} disabled={p.disabled} onClick={function () { pick('ktc'); }}>KTC paid it</button>
    </div>
    {(v.answer === 'customer' || v.answer === 'ktc') && <div className={css.fields}>
      {v.answer === 'customer' && <><label>How much was charged
        <input className="nt-light" inputMode="decimal" value={v.amount || ''} disabled={p.disabled} onChange={function (e) { set({ amount: e.target.value }); }} />
        <span className={css.picks}><button type="button" className={css.pick} aria-pressed={v.amount === all} disabled={p.disabled} onClick={function () { set({ amount: all }); }}>{'All ' + centsText(x.extraCents)}</button></span></label>
        <label>On which invoice
          <input className="nt-light" value={v.invoice_number || ''} disabled={p.disabled} placeholder="Invoice number" onChange={function (e) { set({ invoice_number: e.target.value }); }} />
          {invoices.length > 0 && <span className={css.picks}>{invoices.map(function (i) { return <button type="button" key={i.id} className={css.pick} aria-pressed={v.invoice_number === i.number} disabled={p.disabled} onClick={function () { set({ invoice_number: i.number }); }}>{i.number}</button>; })}</span>}</label></>}
      <label className={css.wide}>{v.answer === 'customer' ? 'Note (who agreed, or how it was charged)' : 'Why did KTC pay it?'}
        <textarea className="nt-light" value={v.note || ''} maxLength={500} disabled={p.disabled} onChange={function (e) { set({ note: e.target.value }); }} /></label>
    </div>}
  </div>;
}

// The whole question as it stands inside a "Validate" window: nothing is saved here, the answer goes with "Mark validated".
export default function ExtraQuestion(p) {
  var x = p.extra; var c = p.context;
  var s = useState(false); var again = s[0]; var setAgain = s[1];
  if (!x || (c && !c.failed && !c.error && !c.ready)) { return null; }
  var answer = c && c.ready ? currentAnswer(x, c.answers) : null;
  if (answer && !again && !(p.value && p.value.answer)) { return <ExtraAnswered answer={answer} className={css.box} onChange={p.disabled ? null : function () { setAgain(true); }} />; }
  return <div className={css.ask + ' ' + css.box} data-testid="extra-question">
    <h3>{'Who paid the extra ' + centsText(x.extraCents) + '?'}</h3>
    {!c ? <p>Looking at the invoices of this release…</p> : c.failed || c.error ? <p>{(c.error || 'The question did not load.') + ' '}<button type="button" className={css.link} onClick={p.onReload}>Try again</button></p>
      : <><p>{'The bill is ' + centsText(x.billCents) + ', the estimate was ' + centsText(x.estimateCents) + '. '}<b>{invoiceWords(c)}</b></p>
        <ExtraFields value={p.value} extra={x} context={c} disabled={p.disabled} onChange={p.onChange} /></>}
  </div>;
}
