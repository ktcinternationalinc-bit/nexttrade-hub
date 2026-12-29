'use client';
// v55.83-AJH — one bill on one readable card (Max, 24 Dec 2026: "I need to be opening it up and see what messages were put, how they
// validated it, all that stuff ... I need this to look very professional and sharp and very easy on the eyes"). It opens under the bill in
// Bills. Everything that was in the old opened row is still here; editing the lines, the warehouse check and the payments are the folded
// parts at the bottom (children). Reads: bill_card + bill_history. The one thing it saves is the answer to "Who paid the extra?".
import React, { useState, useEffect, useRef } from 'react';
import { canHaveExtra, centsText, toCents, estimateFor, currentAnswer, estimateLabel, extraProblem } from '../lib/bill-extra';
import { chargesOfExtra, noteGap, paidEarly, shortCharge, tickWords } from '../lib/bill-accepted';
import { questionWords, sameAnswers } from '../lib/price-issue-notes';
import { describeAudit, niceDate, niceWhen } from '../lib/audit-words';
import { ExtraAnswered, ExtraFields, invoiceWords } from './BillExtraQuestion';
import { loadInRelease, shownReference } from '../lib/bill-shipment-details';
import { releasesOn } from '../lib/bill-releases';
import css from './BillCard.module.css';

var SHORT = 5; // history lines shown before "Show all"
function usd(n) { return '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

// A part loads the first time it is opened. Closing it only hides it, so nothing typed inside is lost.
export function Fold(p) {
  var s = useState(!!p.open); var open = s[0]; var setOpen = s[1];
  var seen = useRef(false); if (open) { seen.current = true; }
  useEffect(function () { if (p.open) { setOpen(true); } }, [!!p.open]);
  return <div className={css.fold}>
    <button type="button" aria-expanded={open} onClick={function () { setOpen(!open); }}><span>{p.title}</span><span aria-hidden="true">{open ? '−' : '+'}</span></button>
    {seen.current && <div hidden={!open}>{p.children}</div>}
  </div>;
}

// "Jul 30, 2026, by RTM Capital" — only from payments recorded on the bill, never guessed from the bank. A vendor credit is not a payment
// (no money moved) but it lowers what is owed, so it is always named with its amount.
export function creditOn(b) { return Number(b && b.credited) > 0.005 ? Number(b.credited) : 0; }
export function paidWords(b, payments) {
  var live = (payments || []).filter(function (p) { return !p.voided; }).sort(function (x, y) { return String(y.paid_date || '').localeCompare(String(x.paid_date || '')); });
  if (b.record_status !== 'active') { return 'Void'; }
  var credit = creditOn(b); var less = credit ? ', less vendor credit ' + usd(credit) : ''; var cash = live.length > 0 || Number(b.paid) > 0.005;
  if (b.status === 'PAID' || ((cash || credit) && !(Number(b.open) > 0.005))) {
    if (credit && !cash) { return 'Settled by vendor credit ' + usd(credit); }
    return (live.length ? niceDate(live[0].paid_date) : 'Yes') + (b.paid_via ? ', by ' + b.paid_via : '') + less;
  }
  if (cash) { return usd(b.paid) + ' so far' + less + ', ' + usd(b.open) + ' still open'; }
  return 'Not paid' + (credit ? less + ', ' + usd(b.open) + ' still open' : '') + (b.due_date ? ', due ' + niceDate(b.due_date) : '');
}

function personOf(v) { return v && v.by_name && v.by_name !== '(unknown person)' ? v.by_name : ''; }
function acceptedBy(v, b) { return personOf(v) || (b.validated_by ? 'Name not found' : 'The Hub, by itself'); }

// v55.83-AMH — WHY IT WAS ACCEPTED (Max, 29 Dec 2026: "it was validated.. where am i seeing the notes as to why it was validated"): the person, the
// words, what was ticked, which charges make the extra, and what the note leaves out, all in one place at the top of the card.
function WhyAccepted(p) {
  var b = p.bill; var v = p.v; var x = p.extra; var accepted = b.validation_status === 'validated'; var active = b.record_status === 'active'; var rows = [];
  if (v && accepted) {
    var ticks = tickWords(v.checks); if (ticks.length) { rows.push(['Ticked', ticks.join(' · ')]); }
    if (x && p.lines) { rows.push(['Extra ' + centsText(x.extraCents), p.charges.length ? p.charges.map(function (l) { return shortCharge(l.description) + ' ' + usd(l.amount); }).join(' · ') : 'The lines of the bill do not show which charge it is.']); }
    if (active && b.full_cents) { rows.push(['Amount', usd(b.total_amount) + ' is the unpaid rest of a bill of ' + centsText(b.full_cents) + ', so it is not compared with the estimate.']); }
    else if (active && canHaveExtra(b) && !p.estimate) { rows.push(['Expected', b.estimate_unread ? 'The expected amount could not be read now. Open the bill again.' : 'The Hub has no expected amount for this bill, so it cannot say if the bill is too high.']); }
    var early = active ? paidEarly(b, p.payments, v.at, niceDate) : ''; if (early) { rows.push(['Payment', early]); }
  }
  var gap = active ? noteGap(v, x, p.charges, p.answer) : ''; var who = personOf(v);
  return <section className={css.why} data-testid="why-accepted">
    <h3>{accepted ? 'Why it was accepted' : 'How it was validated'}</h3>
    <Validation v={v} loading={p.loading} bill={b} onValidate={p.onValidate} />
    {rows.length > 0 && <dl className={css.proof}>{rows.map(function (r) { return <div key={r[0]}><dt>{r[0]}</dt><dd>{r[1]}</dd></div>; })}</dl>}
    {gap && <div className={css.gap} data-testid="note-gap"><b>{gap}</b>
      {p.onWrite && <span>{who ? 'Ask ' + who + '.' : 'Ask about it.'}<button type="button" className={css.link} data-action="message-why" onClick={function () { p.onWrite(gap + (who ? ' ' + who + ' accepted it' + (v.at ? ' on ' + niceWhen(v.at) : '') + '.' : '')); }}>✉ Send a message about this</button></span>}</div>}
  </section>;
}

function Validation(p) {
  var v = p.v; var b = p.bill;
  if (!v) { return <p>{p.loading ? 'Loading…' : 'Could not be read. Close the bill and open it again.'}</p>; }
  var answers = v.issue_decisions || []; var manyOrders = releasesOn(b.release_number).length > 1;
  // the server writes the note from the answers when nothing was typed: the same words are not shown twice
  var note = v.notes && !answers.some(function (a) { return a.note && v.notes.indexOf(a.note) >= 0; }) ? v.notes : '';
  return <>
    {v.validated ? <p className={css.who}><b>{acceptedBy(v, b)}</b><span>{v.at ? niceWhen(v.at) : ''}</span></p>
      : <p className={css.who}><b>Not validated yet</b>{p.onValidate && <span><button type="button" className={css.link} onClick={p.onValidate}>Validate this bill</button></span>}</p>}
    {v.disputed && <p className={css.who}><b>Disputed</b><span>{v.dispute_reason}</span></p>}
    {note && <div className={css.quote}>{note}</div>}
    {sameAnswers(answers).map(function (a, i) { // one answer given to several questions is shown once, under its questions
      var many = a.questions.length > 1; var result = <span data-bad={a.decision === 'disputed'}>{a.decision === 'disputed' ? 'Disputed' : 'Accepted'}</span>;
      return <div key={i} className={css.answer}>
        <p className={css.question}>{many ? <b>{a.questions.length + ' questions, one answer'}</b> : <><b>Question:</b> {questionWords(a.questions[0], manyOrders)}</>}{result}</p>
        {many && <ul className={css.asked}>{a.questions.map(function (q, j) { return <li key={j}>{questionWords(q, manyOrders)}</li>; })}</ul>}
        <div className={css.quote}>{a.note || 'No note.'}</div>
        {a.by_name && (a.by_name !== v.by_name || a.decision === 'disputed') && <p className={css.signed}>{a.by_name + (a.at ? ' · ' + niceWhen(a.at) : '')}</p>}
      </div>;
    })}
    {!note && !answers.length && v.validated && <p>No note was written.</p>}
    {!answers.length && v.price_resolution && <div className={css.answer}><p className={css.question}><b>About the price check:</b></p><div className={css.quote}>{v.price_resolution}</div></div>}
    {((v.changes || []).length > 0 || v.agreed || (v.order_override || []).length > 0) && <ul className={css.changes}>
      {v.agreed && <li>{v.agreed}</li>}
      {(v.order_override || []).map(function (t, i) { return <li key={'o' + i}>{'Validated without the Warehouse order: ' + t}</li>; })}
      {(v.changes || []).map(function (c, i) { return <li key={i}>{'Changed: ' + c.text + (c.by_name ? ' (' + c.by_name + (c.at ? ', ' + niceWhen(c.at) : '') + ')' : '')}</li>; })}
    </ul>}
  </>;
}

function Charges(p) {
  if (!p.lines) { return <p>{p.loading ? 'Loading…' : 'The charges could not be read.'}</p>; }
  return <ul className={css.charges}>
    {p.lines.map(function (l, i) { return <li key={l.id || i} data-extra={(p.extra || []).indexOf(l) >= 0 || undefined}><span>{l.description || 'No description'}{l.qty != null && Number(l.qty) !== 1 ? ' · ' + l.qty + (l.unit ? ' ' + l.unit : '') : ''}</span><span>{l.amount == null ? '—' : usd(l.amount)}</span></li>; })}
    {!p.lines.length && <li><span>Not entered line by line</span><span /></li>}
    <li data-total="true"><span>Total</span><span>{usd(p.total)}</span></li>
  </ul>;
}

// v55.83-AMD.1: every word of every line, always, with its line breaks. It was cut after 150 letters, and with few lines there was no button to read the rest (Max 29 Dec 2026).
export function History(p) {
  var s = useState(false); var all = s[0]; var setAll = s[1];
  if (!p.rows) { return <p>{p.error || 'Loading…'}</p>; }
  if (!p.rows.length) { return <p>Nothing is recorded for this bill yet.</p>; }
  return <>
    <ol className={css.history}>{(all ? p.rows : p.rows.slice(0, SHORT)).map(function (r, i) {
      var d = describeAudit(r); var facts = d.facts.join(' · ');
      return <li key={i}><time>{niceWhen(r.at)}</time><b>{r.who}</b><span>{d.sentence}{facts && <small>{facts}</small>}</span></li>;
    })}</ol>
    {p.rows.length > SHORT && <button type="button" className={css.link + ' ' + css.more} onClick={function () { setAll(!all); }}>{all ? 'Show less' : 'Show all ' + p.rows.length + ' lines'}</button>}
  </>;
}

// props: bill (a row of the Bills list), payments, api, toast, canManage, extrasReady, category, file (the document viewer), onChanged,
// onClose, onValidate (only when this person may validate it), onWrite(words) (a message about this bill, null without Messages), orders (the releases on the bill), children (Fold parts)
export default function BillCard(p) {
  var b = p.bill; var x = b.extra || null; var api = p.api;
  var s1 = useState(null); var info = s1[0]; var setInfo = s1[1];
  var s2 = useState(null); var hist = s2[0]; var setHist = s2[1];
  var s3 = useState({}); var value = s3[0]; var setValue = s3[1];
  var s4 = useState(false); var asking = s4[0]; var setAsking = s4[1];
  var s5 = useState(false); var saving = s5[0]; var setSaving = s5[1];
  var s6 = useState(''); var err = s6[0]; var setErr = s6[1];
  var ctx = info && !info.failed ? info.extra : null;
  var saved = x && x.answer ? x.answer : null; var answer = saved || (x && ctx ? currentAnswer(x, ctx.answers) : null); // after a new price check the row has figures only
  var stamp = [b.id, b.validation_status, b.total_amount, b.paid, b.credited, b.attachment_path, saved && saved.id].join('|');
  useEffect(function () {
    var live = true;
    api({ action: 'bill_card', id: b.id }).then(function (j) { if (live) { setInfo(j && j.ok ? j : { failed: true, error: (j && j.error) || 'Could not load.' }); } });
    api({ action: 'bill_history', id: b.id }).then(function (j) { if (live) { setHist(j && j.ok ? { rows: j.rows || [] } : { error: (j && j.error) || 'The history could not be read.' }); } });
    return function () { live = false; };
  }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { if (p.recheck && p.onChecked) { api({ action: 'bill_lines', id: b.id }).then(function (j) { p.onChecked(b.id, j); }); } }, [b.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { setValue({}); setAsking(false); setErr(''); }, [b.id, answer && answer.id]);

  function save() {
    var miss = extraProblem(value, x); if (miss) { setErr(miss); return; }
    setSaving(true); setErr('');
    api({ action: 'save_extra_answer', id: b.id, extra_cents: x.extraCents, extra_answer: value }).then(function (j) {
      if (j && j.ok) { p.toast.success('Answer saved with your name.'); if (p.onChanged) { p.onChanged(); } setAsking(false); setValue({}); }
      else { setErr((j && j.error) || 'The answer was not saved.'); }
    }).finally(function () { setSaving(false); });
  }

  var est = estimateFor(b); var showEst = est && !b.full_cents && b.shipment_direction === 'outbound' && (b.bill_type === 'trucking' || b.bill_type === 'shipping');
  var billC = toCents(b.total_amount); var diff = showEst && billC !== null ? billC - est.cents : null;
  var ready = p.extrasReady === true; var needsAnswer = !!(ready && x && !answer);
  var release = b.shipment_release || b.release_number; var reference = shownReference(b) || b.shipment_reference || b.other_reference;
  if (shownReference(b) && String(release || '').trim() === loadInRelease(b)) { release = null; } // a load number typed in Release # is a reference, as in the list (Max 24 Dec)
  var customers = (ctx && ctx.customers) || [];
  var lines = info && !info.failed ? info.lines : null; var charges = chargesOfExtra(lines, x); var forOrders = b.order_estimate && b.order_releases.length > 1 ? ', ' + b.order_releases.length + ' orders' : '';
  var active = b.record_status === 'active'; var paid = active && !(Number(b.open) > 0.005); var credit = creditOn(b); var cash = Number(b.paid) > 0.005;
  return <article className={css.card} aria-label={'Bill ' + (b.bill_number || '') + ' of ' + b.vendor_name} data-testid="bill-card">
    <div className={css.top}>
      <div className={css.title}>{b.vendor_name}<span>{b.bill_number ? 'Bill ' + b.bill_number : 'No bill number'}</span></div>
      <div className={css.chips}>
        <span className={css.chip} data-tone={!active ? 'bad' : paid ? 'ok' : 'warn'}>{!active ? 'Void' : paid ? (credit && !cash ? 'Settled by credit' : 'Paid') : cash ? 'Part paid' : credit ? 'Credit taken off' : 'Not paid'}</span>
        <span className={css.chip} data-tone={b.validation_status === 'validated' ? 'ok' : 'warn'}>{b.validation_status === 'validated' ? 'Validated' : 'Not validated'}</span>
        {b.disputed === true && <span className={css.chip} data-tone="bad">Disputed</span>}
        {needsAnswer && <span className={css.chip} data-tone="warn">1 answer needed</span>}
        {p.onClose && <button type="button" className={css.close} onClick={p.onClose} aria-label="Close the bill">Close</button>}
      </div>
    </div>
    <dl className={css.facts}>
      <div><dt>{release || !reference ? (releasesOn(release).length > 1 ? 'Releases' : 'Release') : 'Reference'}</dt><dd>{release || reference || 'None'}</dd></div>
      <div><dt>Bill date</dt><dd>{b.bill_date ? niceDate(b.bill_date) : 'Not entered'}</dd></div>
      {customers.length ? <div><dt>Customer</dt><dd>{customers.join(', ')}</dd></div> : <div><dt>Category</dt><dd>{p.category || 'None'}</dd></div>}
      <div><dt>Paid</dt><dd>{paidWords(b, p.payments)}</dd></div>
    </dl>
    <dl className={css.money}>{showEst ? <>
      <div><dt>Estimate</dt><dd>{centsText(est.cents)}<small>{estimateLabel(est) + forOrders}</small></dd></div>
      <div><dt>Bill</dt><dd>{usd(b.total_amount)}</dd></div>
      <div data-extra={diff > 0}><dt>{diff > 0 ? 'Extra' : diff < 0 ? 'Under the estimate' : 'Difference'}</dt><dd>{diff === 0 ? 'None' : centsText(Math.abs(diff))}</dd></div></>
      : <><div><dt>Bill</dt><dd>{usd(b.total_amount)}</dd></div><div><dt>Paid</dt><dd>{usd(b.paid)}{credit > 0 && <small>{'Less vendor credit ' + usd(credit)}</small>}</dd></div><div><dt>Still open</dt><dd>{usd(b.open)}</dd></div></>}</dl>

    <div className={css.two}>
    <WhyAccepted v={info && !info.failed ? info.validation : null} loading={!info} bill={b} extra={ready ? x : null} answer={answer} estimate={est} lines={lines} charges={charges} payments={p.payments} onValidate={p.onValidate} onWrite={p.onWrite} />
    <section className={css.charged}><h3>What was charged</h3><Charges lines={lines} loading={!info} total={b.total_amount} extra={charges} /></section>
    {ready && x && answer && !asking && <ExtraAnswered tag="section" answer={answer} onChange={p.canManage && active ? function () { setAsking(true); } : null} />}
    {ready && x && (!answer || asking) && <section className={css.ask} data-testid="extra-ask">
      <h3>{'Who paid the extra ' + centsText(x.extraCents) + '?'}</h3>
      <p>{asking ? 'The first answer stays in the history. ' : 'Not answered yet. '}<b>{ctx ? invoiceWords(ctx) : info && info.failed ? 'The invoices could not be read.' : 'Looking at the invoices of this release…'}</b></p>
      {p.canManage && active ? <>
        <ExtraFields value={value} extra={x} context={ctx} disabled={saving} onChange={function (n) { setValue(n); setErr(''); }} />
        {value.answer && <div className={css.save}><button type="button" className={css.button} data-main="true" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save the answer'}</button><span>Your name and the time are saved with it.</span></div>}
        {asking && !value.answer && <div className={css.save}><button type="button" className={css.link} onClick={function () { setAsking(false); }}>Keep the first answer</button></div>}
        {err && <div className={css.error} role="alert">{err}</div>}
      </> : <p>Someone with “Bills: Manage” answers this.</p>}
    </section>}
    </div>

    {p.orders}

    <section><h3>Bill file</h3>{p.file}</section>
    <section><h3>History</h3>
      <History rows={hist && hist.rows} error={hist && hist.error} />
      {info && info.entered_by && <p className={css.muted + ' ' + css.more} style={{ marginTop: 12 }}>{'Entered in the Hub by ' + info.entered_by + (info.entered_at ? ', ' + niceWhen(info.entered_at) : '') + '.'}</p>}
    </section>
    {p.children}
  </article>;
}
