import { createHash } from 'node:crypto';
import { monthlyStatementScope } from './monthly-statement-access';
import { archiveReconciliations } from './tax-pack-server';
import {
  MAX_MINOR, MAX_STATEMENT_LINES, MATCH_REASONS, EXCEPTION_REASONS, MASKED_COPY_HELP, STATEMENT_ISSUERS,
  exactKeys, monthPeriod, reconciliation, statementToday, validMonth, verifyMaskedStatement,
} from './monthly-bank-statement';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const READ_ERROR = 'Monthly bank statements could not be read. Check that the database update is installed and try again.';
const BASE = ['report', 'company', 'month', 'action'];
const TARGET = [...BASE, 'accountId'];
const WRITE = [...TARGET, 'revision'];
const MATCH_ID = /^(?:[0-9a-f-]{36}|k-\d{4}-\d{2}-\d{2}-\d{1,10}|n-\d{1,16}-\d{1,10})$/i;

function fail(error, status = 400) {
  return { status, body: { ok: false, error } };
}
function ok(body) {
  return { status: 200, body: { ok: true, ...body } };
}
function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function projectLedger(raw) {
  if (!raw || !Array.isArray(raw.lines) || raw.lines.length > MAX_STATEMENT_LINES) return null;
  const ids = new Set();
  const lines = [];
  let invalid = false;
  for (const line of raw.lines) {
    if (typeof line.id !== 'string' || !MATCH_ID.test(line.id) || ids.has(line.id) ||
        typeof line.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(line.date) ||
        !Number.isSafeInteger(line.amount) || Math.abs(line.amount) > MAX_MINOR || line.amount === 0) {
      invalid = true;
      continue;
    }
    ids.add(line.id);
    lines.push({ id: line.id, date: line.date, amount: line.amount });
  }
  const opening = Number.isSafeInteger(raw.opening) && Math.abs(raw.opening) <= MAX_MINOR ? raw.opening : null;
  const excludedDuplicates = Number.isSafeInteger(raw.excludedDuplicates) && raw.excludedDuplicates > 0 ? raw.excludedDuplicates : 0;
  return { lines, opening, complete: raw.complete === true && opening !== null, invalid, excludedDuplicates };
}

function statusOf(row, archive, canView) {
  if (!canView) return 'Statement access restricted';
  if (row) return row.lastStatus ? 'Last review: ' + row.lastStatus : 'Statement saved';
  if (archive) return archive.status === 'reconciled' ? 'Verified archive reconciliation' : 'Archive needs review';
  return 'Statement missing';
}

function scopedTable(db, table, company, month, accountId) {
  return db.from(table).select(table === 'monthly_bank_statements'
    ? 'account_id, revision, statement_version, statement, review'
    : 'revision, statement_version, actor, at, action, detail')
    .eq('company_id', company).eq('month_start', month).eq('account_id', accountId);
}

export async function monthlyStatementRequest(who, company, body, today = statementToday()) {
  const action = body.action;
  const shape = new Map([
    ['list', BASE], ['view', TARGET], ['audit', [...TARGET, 'before']], ['upload', [...WRITE, 'copy']], ['auto', WRITE],
    ['version', [...TARGET, 'version']], ['register', [...TARGET, 'lastFour', 'currency', 'privateAccount', 'separate', 'issuer']],
    ['match', [...WRITE, 'index', 'ledgerId', 'reason']], ['unmatch', [...WRITE, 'index', 'reason']],
    ['exception', [...WRITE, 'reason']], ['clear_exception', [...WRITE, 'reason']],
  ]).get(action);
  if (!shape || !exactKeys(body, shape) || !validMonth(body.month) || body.month > today.slice(0, 7))
    return fail('Choose a statement month from January 2025 through the current month.');
  const isWrite = !['list', 'view', 'audit', 'version', 'register'].includes(action);
  if (action !== 'list' && (typeof body.accountId !== 'string' || !UUID.test(body.accountId)))
    return fail('Choose a bank account.');
  const revision = body.revision;
  if (isWrite && (!Number.isInteger(revision) || revision < 0 || revision >= 2147483647))
    return fail('Reload this statement before editing.');
  if (action === 'audit' && (!Number.isInteger(body.before) || body.before < 1 || body.before > 2147483647))
    return fail('Invalid audit history cursor.');
  const authorization = await monthlyStatementScope(who, company, body.month, { needView: action !== 'list', write: isWrite, today });
  if (!authorization.ok) return fail(authorization.error, authorization.status);
  const { db, privateAll, canView, canReview, companyId } = authorization;
  if (action === 'register' && !(who.superAdmin && canReview)) return fail('A super admin can register a statement-only account.', 403);
  const period = monthPeriod(body.month);
  const month = period.from;
  if (action === 'register') {
    if (typeof body.lastFour !== 'string' || !/^\d{4}$/.test(body.lastFour) || typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency) ||
      typeof body.privateAccount !== 'boolean' || typeof body.separate !== 'boolean' ||
      (body.issuer !== null && (typeof body.issuer !== 'string' || !Object.hasOwn(STATEMENT_ISSUERS, body.issuer)))) return fail('Check the four digits, currency and issuer.');
    const registered = await db.rpc('monthly_bank_register_archive_account', { p_company: companyId, p_account: body.accountId,
      p_month: month, p_suffix: body.lastFour, p_currency: body.currency, p_private: body.privateAccount,
      p_separate: body.separate, p_actor: who.profileId, p_issuer: body.issuer });
    if (registered.error) return fail('Could not confirm registration. Retry with the same selection.', 503);
    if (registered.data === 'confirm_separate') return fail('Another account has this currency and suffix. Select it, or confirm this is a separate account.', 409);
    return registered.data === 'ok' ? ok({ accountId: body.accountId }) : fail('Account details changed. Reload before registering.', 409);
  }
  let upload;
  if (action === 'upload') {
    try { upload = verifyMaskedStatement(body.copy); }
    catch (_) { return fail(MASKED_COPY_HELP); }
    if (upload.month !== body.month || upload.to > today) return fail('Choose dates in the selected month through today.');
  }

  const scopeArgs = { p_company: companyId, p_month: month, p_private: privateAll === true };
  const scope = await db.rpc('monthly_bank_accounts', scopeArgs);
  if (scope.error || !Array.isArray(scope.data) || scope.data.length >= 1000) return fail(READ_ERROR, 503);
  const accounts = scope.data;
  const target = accounts.find(account => account.id === body.accountId);
  if (action !== 'list' && !target) return fail('That account is outside your access for this month.', 403);
  if (action === 'version') {
    if (!Number.isInteger(body.version) || body.version < 1) return fail('Choose an archived version.');
    const previous = await db.from('monthly_bank_statement_versions').select('statement').eq('company_id', companyId)
      .eq('account_id', target.id).eq('month_start', month).eq('statement_version', body.version).maybeSingle();
    if (previous.error || !previous.data) return fail('This archived version is unavailable.', 404);
    const archived = verifyMaskedStatement(previous.data.statement);
    if (archived.lastFour !== target.last_four || archived.currency !== target.currency || (archived.issuer && target.issuer && target.issuer !== archived.issuer))
      return fail('The account registration has changed. Verify the account before opening its copy.', 409);
    return ok({ statement: archived, version: body.version });
  }

  const archiveResult = company === 'ktc' && body.month.startsWith('2025-') && canView
    ? await archiveReconciliations(db, month, period.to)
    : { rows: [] };
  function archiveFor(account) {
    if (account.archive_eligible !== true) return null;
    return (archiveResult.rows || []).find(row => row.account_mask === account.last_four) || null;
  }

  if (action === 'list') {
    let saved = [];
    if (canView && accounts.length) {
      const result = await db.from('monthly_bank_statements').select('account_id,last_status:review->>lastStatus')
        .eq('company_id', companyId).eq('month_start', month).in('account_id', accounts.map(a => a.id));
      if (result.error) return fail(READ_ERROR, 503);
      saved = result.data || [];
    }
    const byAccount = new Map(saved.map(row => [row.account_id, { lastStatus: row.last_status }]));
    return ok({
      canReview, canView, canRegister: who.superAdmin && canReview, archiveUnavailable: !!archiveResult.error,
      accounts: accounts.map(account => ({
        id: account.id, lastFour: account.last_four, currency: account.currency, issuer: account.issuer || null,
        from: account.period_from, to: account.period_to, confirmedPeriod: account.confirmed_period,
        canUpload: !!(account.last_four && account.currency),
        status: statusOf(byAccount.get(account.id), archiveFor(account), canView),
      })),
    });
  }

  async function auditPage(before) {
    let query = scopedTable(db, 'monthly_bank_statement_audit', companyId, month, target.id)
      .order('revision', { ascending: false }).limit(101);
    if (before) query = query.lt('revision', before);
    const audit = await query;
    if (audit.error) return null;
    const history = (audit.data || []).slice(0, 100);
    if (history.length) {
      const users = await db.from('users').select('id,name').in('id', [...new Set(history.map(event => event.actor))]);
      if (!users.error) {
        for (const event of history) {
          const name = users.data?.find(person => person.id === event.actor)?.name;
          if (typeof name === 'string' && /^[\p{L}\p{M} .'-]{1,100}$/u.test(name)) event.reviewer = name;
        }
      }
    }
    return { history, nextBefore: audit.data?.length > 100 ? history.at(-1).revision : null };
  }
  if (action === 'audit') {
    const events = await auditPage(body.before);
    return events ? ok(events) : fail(READ_ERROR, 503);
  }

  const getSaved = () => scopedTable(db, 'monthly_bank_statements', companyId, month, target.id).maybeSingle();
  const result = await getSaved();
  if (result.error) return fail(READ_ERROR, 503);
  const saved = result.data;
  if (isWrite && (saved?.revision || 0) !== body.revision)
    return fail('Another change was saved. Reload the statement and try again.', 409);

  let statement = null;
  let version = saved?.statement_version || 0;
  let review = saved?.review || { manual: [], run: null, exception: null };
  if (saved) {
    try { statement = verifyMaskedStatement(saved.statement); }
    catch (_) { return fail(READ_ERROR, 503); }
    if (statement.lastFour !== target.last_four || statement.currency !== target.currency || (statement.issuer && target.issuer && statement.issuer !== target.issuer))
      return fail('The account mask or currency changed. Verify the account registration before opening its statement.', 409);
  }

  const archive = archiveFor(target);
  const expected = { from: target.period_from, to: target.period_to };
  let ledger = null;
  let checks = null;
  let signature = null;
  async function loadChecks() {
    const lr = await db.rpc('monthly_bank_ledger', { ...scopeArgs, p_account: target.id });
    if (!lr.error) ledger = projectLedger(lr.data);
    if (!ledger) return false;
    signature = digest({ ledger, expected, closed: today > expected.to });
    checks = reconciliation(statement, ledger, expected, review.manual, today);
    return true;
  }
  const stale = () => !!(review.run && review.run !== signature);
  const status = () => {
    if (!statement) return statusOf(null, archive, canView);
    if (!checks) return 'Archived · ledger unavailable';
    if (stale()) return 'Recheck required';
    if (!review.run && !ledger.complete) return 'Archived · ledger coverage pending';
    if (!review.run) return 'Ready to reconcile';
    if (checks.balanced) return 'Balanced';
    if (review.exception?.signature === signature) return 'Exception explained';
    return 'Needs review';
  };

  if (action === 'view') {
    if (statement) await loadChecks();
    const events = await auditPage();
    if (!events) return fail(READ_ERROR, 503);
    const summary = archive?.status === 'reconciled'
      ? await db.rpc('monthly_bank_ktc_archive_statement', { p_month: month, p_last_four: target.last_four })
      : null;
    return ok({
      revision: saved?.revision || 0, statement, version, status: status(), archive,
      archiveStatement: summary?.error ? null : summary?.data || null,
      checks, ledger, stale: stale(), exception: review.exception?.signature === signature ? review.exception.reason : null,
      canReview, ...events,
    });
  }

  let auditAction = action;
  let detail = {};
  if (upload) {
    if (upload.lastFour !== target.last_four || upload.currency !== target.currency || (upload.issuer && target.issuer && upload.issuer !== target.issuer))
      return fail('The issuer, masked suffix or currency differs from the selected account.');
    if (statement && digest(statement) === digest(upload)) return ok({ unchanged: true });
    auditAction = statement ? 'replace' : 'upload';
    statement = upload;
    version++;
    review = { manual: [], run: null, exception: null };
  } else {
    if (!statement) return fail('Save a masked statement first.');
    if (!await loadChecks()) return fail('The ledger could not be verified for this month. Try again after checking the source.', 503);
    if (action === 'match' || action === 'unmatch') {
      if (!Number.isInteger(body.index) || !statement.lines[body.index] || typeof body.reason !== 'string' || !Object.hasOwn(MATCH_REASONS, body.reason))
        return fail('Choose a statement line and a reason.');
      const prior = review.manual.find(link => link.index === body.index);
      if (action === 'unmatch' && !prior) return fail('This line has no manual match.');
      if (action === 'match') {
        const line = ledger.lines.find(candidate => candidate.id === body.ledgerId);
        if (!line || line.amount !== statement.lines[body.index][1] ||
            review.manual.some(link => link.id === line.id && link.index !== body.index))
          return fail('Choose an unused ledger transaction with the same signed amount.');
        if (prior?.id === line.id && prior.reason === body.reason && !stale()) return ok({ unchanged: true });
      }
      detail = { line: body.index + 1, reason: body.reason, ledgerId: action === 'match' ? body.ledgerId : prior.id };
      review.manual = review.manual.filter(link => link.index !== body.index);
      if (action === 'match') review.manual.push({ index: body.index, id: body.ledgerId, reason: body.reason });
      review.exception = null;
      checks = reconciliation(statement, ledger, expected, review.manual, today);
    }
    if (action === 'exception' || action === 'clear_exception') {
      if (typeof body.reason !== 'string' || !Object.hasOwn(EXCEPTION_REASONS, body.reason)) return fail('Choose a reason for this review.');
      if (action === 'exception' && checks.balanced) return fail('There is no unresolved difference to explain.');
      if (action === 'clear_exception' && !review.exception) return fail('There is no explained exception to clear.');
      if (action === 'exception' && review.exception?.signature === signature && review.exception.reason === body.reason)
        return ok({ unchanged: true });
      detail = { reason: body.reason };
      review.exception = action === 'exception' ? { signature, reason: body.reason } : null;
    }
    if (action === 'auto' && review.run === signature) return ok({ unchanged: true });
    if (review.exception && review.exception.signature !== signature) review.exception = null;
    review.run = signature;
    review.lastStatus = status();
    detail = { ...detail, status: status(), matches: checks.matches.length, difference: checks.closingDifference };
  }

  const savedResult = await db.rpc('monthly_bank_statement_save', {
    ...scopeArgs, p_account: target.id, p_expected: body.revision, p_version: version,
    p_copy: statement, p_review: review, p_actor: who.profileId, p_action: auditAction, p_detail: detail,
  });
  if (savedResult.error) return fail('The statement change could not be saved. Reload before retrying.', 503);
  if (savedResult.data !== true) return fail('The account or statement changed. Reload before retrying.', 409);
  return ok({ revision: body.revision + 1 });
}
