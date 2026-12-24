'use client';

import { useEffect, useRef, useState } from 'react';
import { useAccountingRefresh } from './CategoryPicker';
import { hubFetch } from '../lib/hub-fetch';
import MonthlyStatementOriginal from './MonthlyStatementOriginal';
import { archiveStatementPdf, PDF_INTAKE_HELP, readIssuedStatementFile } from '../lib/monthly-issued-statement';
import { TP_COMPANIES } from '../lib/tax-pack-reports';
import {
  FIRST_STATEMENT_MONTH, MASKED_COPY_HELP, MATCH_REASONS, EXCEPTION_REASONS, STATEMENT_ISSUERS,
  downloadText, readMaskedStatementFile, statementToday, templateText,
} from '../lib/monthly-bank-statement';

const button = 'rounded border border-slate-500 bg-slate-800 px-3 py-1.5 text-sm text-slate-100 disabled:opacity-50';
const input = 'rounded border border-slate-500 bg-slate-900 px-2 py-1.5 text-sm text-slate-100';
const surface = 'my-3 rounded border border-slate-700 bg-slate-900 p-4';
const warning = 'my-3 rounded border border-amber-700 bg-amber-950 p-3 text-sm text-amber-100';

async function call(body, signal) {
  const response = await hubFetch('/api/accounting/tax-pack', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ report: 'monthly_statements', ...body }),
  });
  const answer = await response.json();
  if (!answer.ok) return { error: answer.error || 'Could not load monthly statements.' };
  return answer;
}

function money(minor, currency) {
  if (minor === null || minor === undefined) return 'Unverified';
  const amount = BigInt(minor);
  const absolute = (amount < 0n ? -amount : amount).toString().padStart(3, '0');
  return (amount < 0n ? '−' : '') + currency + ' ' + absolute.slice(0, -2) + '.' + absolute.slice(-2);
}

function download(text, name, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Reasons({ options, value, change }) {
  return <select className={input} aria-label="Review reason" value={value} onChange={event => change(event.target.value)}>
    <option value="">Choose a reason</option>
    {Object.entries(options).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
  </select>;
}

function StatementTable({ copy, checks, choose }) {
  const matches = new Map((checks?.matches || []).map(match => [match.index, match]));
  const ambiguous = new Set(checks?.ambiguous || []);
  return <div>
    <p className="my-2 text-sm">{copy.issuer ? 'Issuer shown on the supplied PDF: ' + STATEMENT_ISSUERS[copy.issuer] : 'Source: supplied masked CSV'}</p>
    <dl className="my-3 grid gap-3 text-sm sm:grid-cols-4">
      <div><dt className="text-slate-300">Statement period</dt><dd>{copy.from} to {copy.to}</dd></div>
      <div><dt className="text-slate-300">Opening balance</dt><dd>{money(copy.opening, copy.currency)}</dd></div>
      <div><dt className="text-slate-300">Closing balance</dt><dd>{money(copy.closing, copy.currency)}</dd></div>
      <div><dt className="text-slate-300">Transactions</dt><dd>{copy.lines.length} of {copy.count} expected</dd></div>
    </dl>
    {copy.lines.length > 0 && <div className="max-h-72 overflow-auto">
      <table className="w-full text-left text-sm">
        <thead><tr className="text-slate-300"><th scope="col">Line</th><th scope="col">Posted date</th><th scope="col">Amount</th>
          {checks && <th scope="col">Match</th>}{choose && <th scope="col">Review</th>}</tr></thead>
        <tbody>{copy.lines.map(([date, amount], index) => <tr key={index} className="border-t border-slate-700">
          <td className="py-1">{index + 1}</td><td>{date}</td><td>{money(amount, copy.currency)}</td>
          {checks && <td>{matches.has(index) ? (matches.get(index).reason ? 'Manual match' : 'Suggested match') : ambiguous.has(index) ? 'Ambiguous' : 'Unmatched'}</td>}
          {choose && <td><button type="button" className={button} onClick={() => choose(index)} aria-label={'Review line ' + (index + 1)}>Review</button></td>}
        </tr>)}</tbody>
      </table>
    </div>}
  </div>;
}

function AccountStatement({ account, company, month, refreshList }) {
  const [detail, setDetail] = useState(null);
  const [pending, setPending] = useState(null);
  const [line, setLine] = useState(null);
  const [ledgerId, setLedgerId] = useState('');
  const [reason, setReason] = useState('');
  const [exceptionReason, setExceptionReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [older, setOlder] = useState([]);
  const [olderBefore, setOlderBefore] = useState(undefined);
  const fileInput = useRef(null);
  useAccountingRefresh(() => setReload(n => n + 1),
    !!detail && !busy && !pending && !line && !ledgerId && !reason && !exceptionReason);

  useEffect(() => {
    const controller = new AbortController();
    call({ company, month, action: 'view', accountId: account.id }, controller.signal).then(answer => {
      if (answer.error) setError(answer.error);
      else setDetail(answer);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Could not open this statement.');
    });
    return () => controller.abort();
  }, [account.id, company, month, reload]);

  function resetReview() { setLine(null); setReason(''); setLedgerId(''); setExceptionReason(''); }
  function reloadDetail() {
    setDetail(null);
    setOlder([]);
    setOlderBefore(undefined);
    setReload(value => value + 1);
  }
  async function save(action, data = {}) {
    setBusy(true);
    setError('');
    try {
      const answer = await call({ company, month, action, accountId: account.id, revision: detail.revision, ...data });
      if (answer.error) setError(answer.error);
      else {
        setPending(null);
        resetReview();
        reloadDetail();
        refreshList();
      }
    } catch (_) {
      setError('Could not confirm the change. Reload before retrying.');
    } finally {
      setBusy(false);
    }
  }
  async function preview(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPending(null);
    setError('');
    setBusy(true);
    let pdf = file.type === 'application/pdf';
    try {
      if (!file.type) pdf = await file.slice(0, 5).text() === '%PDF-';
      const copy = pdf ? await readIssuedStatementFile(file) : await readMaskedStatementFile(file);
      if (copy.month !== month || copy.lastFour !== account.lastFour || copy.currency !== account.currency || copy.to > statementToday() ||
        (copy.issuer && account.issuer && copy.issuer !== account.issuer)) {
        setError('The issuer, statement month, currency or last four digits do not match this account.');
      } else setPending(copy);
    } catch (_) {
      setError(pdf ? PDF_INTAKE_HELP : MASKED_COPY_HELP);
    } finally {
      setBusy(false);
    }
  }

  if (!detail) return <div className={surface} role={error ? 'alert' : 'status'}>{error || 'Loading statement…'}
    {error && <> <button type="button" className={button} onClick={() => { setError(''); setReload(value => value + 1); }}>Retry</button></>}
  </div>;
  const { statement, status, checks, ledger, archive, archiveStatement, history, canReview } = detail;
  const cursor = olderBefore === undefined ? detail.nextBefore : olderBefore;
  async function loadOlder() {
    setBusy(true);
    try {
      const answer = await call({ company, month, accountId: account.id, action: 'audit', before: cursor });
      if (answer.error) setError(answer.error);
      else {
        setOlder(value => [...value, ...answer.history]);
        setOlderBefore(answer.nextBefore);
      }
    } catch (_) {
      setError('Could not load older review actions.');
    } finally {
      setBusy(false);
    }
  }
  const manual = checks?.matches.find(match => match.index === line && match.reason);
  const reserved = new Set((checks?.matches || []).filter(match => match.reason && match.index !== line).map(match => match.id));
  const options = (ledger?.lines || []).filter(entry => line !== null && entry.amount === statement.lines[line][1] && !reserved.has(entry.id));
  const missing = new Set(checks?.missing || []);
  return <section className={surface} aria-label="Selected bank statement">
    <div className="flex flex-wrap items-center gap-3">
      <h3 className="text-lg font-bold">{account.issuer && STATEMENT_ISSUERS[account.issuer] + ' · '}{account.currency || 'Currency unverified'} {account.lastFour ? '•••• ' + account.lastFour : 'Mask unverified'}</h3>
      <span role="status" className={status === 'Balanced' ? 'text-emerald-300' : 'text-amber-200'}>
        {status}
      </span>
    </div>
    {!account.confirmedPeriod && <p className="text-sm text-slate-300">Account opening and closing dates are unverified.</p>}
    {error && <div className={warning} role="alert">{error} <button type="button" className={button} onClick={() => {
      setError(''); setPending(null); resetReview(); reloadDetail();
    }}>Reload</button></div>}
    {archive && <p className="my-3 text-sm">
      KTC 2025 archive evidence · {archive.status === 'reconciled' ? 'Verified' : 'Needs review'}
      {archive.matched_count !== null && ' · ' + archive.matched_count + ' matched'}
      {archive.difference_cents !== null && ' · difference ' + money(archive.difference_cents, 'USD')}
      {archiveStatement?.verifiedAt && ' · reviewed ' + new Date(archiveStatement.verifiedAt).toLocaleDateString('en-US', { timeZone: 'America/New_York' })}
    </p>}
    {archiveStatement && <dl className="my-3 grid gap-2 text-sm sm:grid-cols-5" aria-label="Verified archived statement totals">
      <div><dt>Archived opening</dt><dd>{money(archiveStatement.opening, 'USD')}</dd></div>
      <div><dt>Archived deposits</dt><dd>{money(archiveStatement.deposits, 'USD')}</dd></div>
      <div><dt>Archived withdrawals</dt><dd>{money(archiveStatement.withdrawals, 'USD')}</dd></div>
      <div><dt>Archived closing</dt><dd>{money(archiveStatement.closing, 'USD')}</dd></div>
      <div><dt>Archived transactions</dt><dd>{archiveStatement.count}</dd></div>
    </dl>}


    <MonthlyStatementOriginal company={company} month={month} accountId={account.id} canReview={canReview} statementVersion={detail.version || 0} />
    {canReview && account.canUpload && <details className="my-3" open={pending ? true : undefined}>
      <summary className="cursor-pointer text-sm font-semibold">{statement ? 'Replace monthly statement' : 'Add monthly statement'}</summary>
      <p className="my-2 max-w-3xl text-sm text-slate-300">
        Choose an already masked, text-based USD bank statement, or fill in the masked CSV template.
        Your device extracts the statement period, currency, last four digits, balances and dated amounts.
        A supported PDF also supplies the issuing bank. Only the checked fields in the preview are archived.
        The downloadable PDF is a new statement data copy. Scans and uncertain layouts are refused.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => download(
          templateText(month, account), 'masked-statement-template.csv'
        )}>Download CSV template</button>
        <button type="button" className={button} disabled={busy} onClick={() => fileInput.current?.click()}>Select masked statement</button>
        <input hidden ref={fileInput} type="file" aria-label="Masked statement PDF or CSV" accept=".pdf,application/pdf,.csv,text/csv" onChange={preview} />
      </div>
      {pending && <div className={surface}>
        <h4 className="font-semibold">Local preview · {pending.currency} •••• {pending.lastFour}</h4>
        <StatementTable copy={pending} />
        {statement && <p className="my-2 text-sm text-amber-200">Replacing this copy starts a fresh review. Previous actions stay in the audit history.</p>}
        <button type="button" className={button} disabled={busy} onClick={() => save('upload', { copy: pending })}>
          {statement ? 'Confirm replacement' : 'Save masked statement'}
        </button>{' '}
        <button type="button" className={button} disabled={busy} onClick={() => setPending(null)}>Discard preview</button>
      </div>}
    </details>}

    {statement && <>
      <div className="my-2 flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => download(archiveStatementPdf(statement), 'statement-data-' + month + '.pdf', 'application/pdf')}>Download statement PDF</button>
        <button type="button" className={button} onClick={() => download(downloadText(statement), 'masked-statement-' + month + '.csv')}>Download masked CSV</button>
        {canReview && <button type="button" className={button} disabled={busy} onClick={() => save('auto')}>Auto reconcile</button>}
      </div>
      {!ledger && <div className={warning} role="alert">Ledger could not be checked for this month.</div>}
      {!!ledger?.excludedDuplicates && <p className={warning}>{ledger.excludedDuplicates} ledger entries already marked as duplicates were excluded.</p>}
      {(detail.stale || checks?.warnings.length > 0) && <div className={warning} role="status">
        {detail.stale && <p>The inputs changed since the last run. Run Auto reconcile again.</p>}
        <ul className="list-inside list-disc">{checks?.warnings.map(message => <li key={message}>{message}</li>)}</ul>
      </div>}
      {checks && <dl className="my-3 grid gap-2 text-sm sm:grid-cols-4">
        <div><dt>Opening difference</dt><dd>{money(checks.openingDifference, statement.currency)}</dd></div>
        <div><dt>Closing difference</dt><dd>{money(checks.closingDifference, statement.currency)}</dd></div>
        <div><dt>Activity difference</dt><dd>{money(checks.activityDifference, statement.currency)}</dd></div>
        <div><dt>Statement arithmetic difference</dt><dd>{money(checks.internalDifference, statement.currency)}</dd></div>
      </dl>}
      <StatementTable copy={statement} checks={checks} choose={canReview && ledger ? index => {
        resetReview(); setLine(index);
      } : null} />
      {missing.size > 0 && <details className="my-3 text-sm">
        <summary className="cursor-pointer">{missing.size} unmatched ledger transactions</summary>
        <ul className="max-h-52 overflow-auto">{ledger.lines.filter(entry => missing.has(entry.id)).map(entry =>
          <li key={entry.id}>{entry.date} · {money(entry.amount, statement.currency)} · {entry.id}</li>
        )}</ul>
      </details>}
      {line !== null && <fieldset className="my-3 flex flex-wrap items-center gap-2 border border-slate-700 p-3">
        <legend className="px-1">Manual match for statement line {line + 1}</legend>
        <select className={input} aria-label="Ledger transaction" value={ledgerId} onChange={event => setLedgerId(event.target.value)}>
          <option value="">Select a ledger transaction</option>
          {options.map(entry => <option value={entry.id} key={entry.id}>{entry.date} · {money(entry.amount, statement.currency)} · {entry.id}</option>)}
        </select>
        <Reasons options={MATCH_REASONS} value={reason} change={setReason} />
        <button type="button" className={button} disabled={busy || !ledgerId || !reason} onClick={() => save('match', { index: line, ledgerId, reason })}>Save match</button>
        {manual && <button type="button" className={button} disabled={busy || !reason} onClick={() => save('unmatch', { index: line, reason })}>Remove manual match</button>}
        <button type="button" className={button} onClick={resetReview}>Cancel</button>
      </fieldset>}
      {detail.exception && <p className="my-2 text-sm text-amber-200">Explained exception · {EXCEPTION_REASONS[detail.exception]}</p>}
      {canReview && checks && (!checks.balanced || detail.exception) && <div className="my-3 flex flex-wrap items-center gap-2">
        <Reasons options={EXCEPTION_REASONS} value={exceptionReason} change={setExceptionReason} />
        {!checks.balanced && <button type="button" className={button} disabled={busy || !exceptionReason} onClick={() =>
          save('exception', { reason: exceptionReason })}>Record explained exception</button>}
        {detail.exception && <button type="button" className={button} disabled={busy || !exceptionReason} onClick={() =>
          save('clear_exception', { reason: exceptionReason })}>Clear exception</button>}
      </div>}
    </>}
    {!!history.length && <details className="my-3 text-sm">
      <summary className="cursor-pointer">Review history</summary>
      <ol className="my-2 space-y-1">{[...history, ...older].map(event => <li key={event.revision}>
        {new Date(event.at).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET · {event.reviewer || event.actor} · {
          { upload: 'Statement saved', replace: 'Statement replaced', auto: 'Auto reconcile', match: 'Match saved',
            unmatch: 'Match removed', exception: 'Exception explained', clear_exception: 'Exception cleared' }[event.action]
        } · Copy {event.statement_version}
        {['upload', 'replace'].includes(event.action) && event.statement_version !== detail.version &&
          <button type="button" className={button} onClick={async () => {
            try {
              const answer = await call({ company, month, accountId: account.id, action: 'version', version: event.statement_version });
              if (answer.error) { setError(answer.error); return; }
              download(archiveStatementPdf(answer.statement), 'statement-data-' + month + '-v' + event.statement_version + '.pdf', 'application/pdf');
            } catch (_) { setError('Could not open that archived version.'); }
          }}>Download copy {event.statement_version}</button>}
        {event.detail.line && ' · Line ' + event.detail.line}
        {event.detail.reason && ' · ' + (MATCH_REASONS[event.detail.reason] || EXCEPTION_REASONS[event.detail.reason])}
        {event.detail.status && ' · ' + event.detail.status}
      </li>)}</ol>
      {cursor && <button type="button" className={button} disabled={busy} onClick={loadOlder}>Load older actions</button>}
    </details>}
  </section>;
}

function RegisterStatementAccount({ company, month, accounts, saved }) {
  const [suffix, setSuffix] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [issuer, setIssuer] = useState('');
  const [privateAccount, setPrivate] = useState(true);
  const [separate, setSeparate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const requestId = useRef(null);
  const duplicate = accounts.some(account => account.lastFour === suffix && account.currency === currency);
  async function register() {
    if (busy || !/^\d{4}$/.test(suffix) || !/^[A-Z]{3}$/.test(currency) || (duplicate && !separate)) return;
    setBusy(true); setMessage('');
    requestId.current ??= crypto.randomUUID();
    try {
      const answer = await call({ company, month, action: 'register', accountId: requestId.current,
        lastFour: suffix, currency, issuer: issuer || null, privateAccount, separate });
      if (answer.error) { setMessage(answer.error); return; }
      saved(answer.accountId);
    } catch (_) { setMessage('Registration was not confirmed. Retry with the same account details.'); }
    finally { setBusy(false); }
  }
  return <details className={surface}><summary className="cursor-pointer font-semibold">Register a statement-only account</summary>
    <p className="my-2 text-sm">Use this for a bank account missing from the list. Archiving begins in {month}. Ledger matching stays pending until the bank account is independently linked.</p>
    <fieldset disabled={busy} className="flex flex-wrap items-end gap-3 text-sm">
      <label>Last four digits <input className={input} value={suffix} maxLength={4} inputMode="numeric" autoComplete="off"
        onPaste={e => { e.preventDefault(); setMessage('Type just the final four digits shown on the masked statement.'); }}
        onDrop={e => e.preventDefault()} onChange={e => { setSuffix(e.target.value.replace(/\D/g, '').slice(0,4)); setSeparate(false); requestId.current=null; }} /></label>
      <label>Currency <input className={input} value={currency} size={3} maxLength={3} autoComplete="off" onChange={e => { setCurrency(e.target.value.toUpperCase().replace(/[^A-Z]/g,'')); setSeparate(false); requestId.current=null; }} /></label>
      <label>Issuing bank <select className={input} value={issuer} onChange={e => { setIssuer(e.target.value); requestId.current=null; }}>
        <option value="">Other or unverified issuer</option>{Object.entries(STATEMENT_ISSUERS).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label><input type="checkbox" checked={privateAccount} onChange={e => { setPrivate(e.target.checked); requestId.current=null; }} /> Private account</label>
      <label><input type="checkbox" checked={separate} onChange={e => setSeparate(e.target.checked)} /> I verified this is a separate account from any with the same suffix</label>
      <button type="button" className={button} disabled={!/^\d{4}$/.test(suffix) || !/^[A-Z]{3}$/.test(currency) || (duplicate && !separate)} onClick={register}>Register account</button>
    </fieldset>{message && <p role="alert" className={warning}>{message}</p>}
  </details>;
}

export default function MonthlyBankStatements({ companies }) {
  const current = statementToday().slice(0, 7);
  const [company, setCompany] = useState(companies[0]);
  const [month, setMonth] = useState(current);
  const [accountId, setAccountId] = useState('');
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useAccountingRefresh(() => setVersion(n => n + 1), !!summary);
  useEffect(() => {
    if (!month || month < FIRST_STATEMENT_MONTH || month > current || !company) return undefined;
    const controller = new AbortController();
    call({ company, month, action: 'list' }, controller.signal).then(answer => {
      if (controller.signal.aborted) return;
      if (answer.error) setError(answer.error);
      else setSummary(answer);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Could not load monthly bank accounts.');
    });
    return () => controller.abort();
  }, [company, month, current, version]);
  function change(setter, value) {
    setSummary(null); setError(''); setAccountId(''); setter(value);
  }
  const account = summary?.accounts.find(item => item.id === accountId);
  return <section className="my-4">
    <h2 className="mb-3 text-lg font-bold">Monthly bank statement reconciliation</h2>
    <div className="flex flex-wrap gap-4">
      <label className="flex items-center gap-2 text-sm">Company
        <select className={input} value={company} onChange={event => change(setCompany, event.target.value)}>
          {companies.map(key => <option value={key} key={key}>{TP_COMPANIES[key].short}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">Statement month
        <input type="month" className={input} value={month} min={FIRST_STATEMENT_MONTH} max={current} onChange={event => change(setMonth, event.target.value)} />
      </label>
    </div>
    {error && <p className={warning} role="alert">{error}</p>}
    {!error && !summary && (month >= FIRST_STATEMENT_MONTH && month <= current
      ? <p role="status">Loading bank accounts…</p>
      : <p role="status">Choose a month from January 2025 through the current month.</p>)}
    {summary && <>
      {summary.canRegister && <RegisterStatementAccount key={company + ':' + month} company={company} month={month} accounts={summary.accounts}
        saved={id => { setAccountId(id); setSummary(null); setVersion(v => v + 1); }} />}
      {summary.archiveUnavailable && <p className={warning}>KTC archive evidence is unavailable for this month.</p>}
      {!summary.canView && <p className={warning}>Full statements and reconciliations require the Tax Pack payroll permission.</p>}
      {!summary.accounts.length && <p className="my-3 text-sm">No bank accounts are available for this company and month.</p>}
      <ul className="my-3 flex flex-wrap gap-2">{summary.accounts.map(item => {
        const ambiguous = summary.accounts.some(other => other.id !== item.id && other.lastFour === item.lastFour && other.currency === item.currency);
        return <li key={item.id}>
          <button className={button + (item.id === accountId ? ' ring-2 ring-sky-400' : '')} type="button" disabled={!summary.canView}
            onClick={() => setAccountId(item.id)} aria-pressed={item.id === accountId}>
            {item.issuer && STATEMENT_ISSUERS[item.issuer] + ' · '}{item.currency || 'Currency unverified'} · {item.lastFour ? '•••• ' + item.lastFour : 'Mask unverified'}
            {ambiguous && ' · Account ' + item.id} <span className="block text-left text-xs text-slate-300">
              {item.status}
            </span>
          </button>
        </li>;
      })}</ul>
      {account && summary.canView && <AccountStatement key={company + ':' + month + ':' + account.id}
        account={account} company={company} month={month} refreshList={() => setVersion(value => value + 1)} />}
    </>}
  </section>;
}
