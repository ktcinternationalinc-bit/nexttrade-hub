import { REPORTING_PERIOD_VERSION, ReportingPeriodError, reportingMonth, reportingDocument, canonicalPeriod, periodHash, verifyReportingEvent } from './reporting-periods';

const TABLE = 'reporting_period_events';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
function readError(result) {
  if (result?.error) throw new ReportingPeriodError('Reporting history is unavailable. The reporting-period schema must be installed and readable.', 503);
  return result.data;
}
export async function reportingPeriodAction({ db, actor, body, today, readReport, build = null, now = () => new Date().toISOString() }) {
  const period = reportingMonth(body.month, today);
  if (!['status', 'detail', 'preview', 'freeze', 'reopen'].includes(body.action)) throw new ReportingPeriodError('Unknown reporting-period action.');
  const latestRead = () => db.from(TABLE).select('*').eq('month', period.month).order('revision', { ascending: false }).limit(1);
  if (body.action === 'status') {
    const latest = readError(await latestRead());
    const before = body.before_revision;
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) throw new ReportingPeriodError('Invalid history cursor.');
    let q = db.from(TABLE).select('month,revision,action,reason,actor_auth_id,recorded_at,content_hash,preview_hash,request_id,freeze_revision')
      .eq('month', period.month).order('revision', { ascending: false });
    if (before) q = q.lt('revision', before);
    const events = readError(await q.limit(21));
    if (!Array.isArray(latest) || !Array.isArray(events)) throw new ReportingPeriodError('Reporting history is incomplete.', 503);
    return { state: latest[0]?.action === 'freeze' ? 'frozen' : 'open', revision: latest[0]?.revision || 0,
      current: latest[0] ? verifyReportingEvent(latest[0]) : null, events: events.slice(0, 20),
      next_before_revision: events.length > 20 ? events[19].revision : null };
  }
  if (body.action === 'detail') {
    if (!Number.isSafeInteger(body.revision) || body.revision < 1) throw new ReportingPeriodError('Choose a saved revision.');
    const event = readError(await db.from(TABLE).select('*').eq('month', period.month).eq('revision', body.revision).maybeSingle());
    if (!event) throw new ReportingPeriodError('Saved revision not found.', 404);
    return { event: verifyReportingEvent(event) };
  }
  const changing = body.action === 'freeze' || body.action === 'reopen';
  if (changing && (!UUID.test(body.request_id || '') || !Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0 ||
      typeof body.reason !== 'string' || body.reason.trim().length < 10 || body.reason.trim().length > 1000 ||
      (body.action === 'freeze' && !HASH.test(body.preview_hash || '')))) throw new ReportingPeriodError('Supply a request ID, current revision, preview hash and a reason of 10 to 1,000 characters.');
  const intent = changing ? { month: period.month, action: body.action, request_id: body.request_id,
    expected_revision: body.expected_revision, reason: body.reason.trim(), actor_auth_id: actor,
    preview_hash: body.action === 'freeze' ? body.preview_hash : null } : null;
  if (changing) {
    const prior = readError(await db.from(TABLE).select('*').eq('request_id', body.request_id).maybeSingle());
    if (prior) {
      if (prior.month !== intent.month || prior.action !== intent.action || prior.actor_auth_id !== actor || prior.reason !== intent.reason ||
          prior.revision !== intent.expected_revision + 1 || prior.preview_hash !== intent.preview_hash) throw new ReportingPeriodError('This request ID belongs to a different action.', 409);
      return { event: verifyReportingEvent(prior), replayed: true };
    }
  }
  const latest = readError(await latestRead());
  if (!Array.isArray(latest)) throw new ReportingPeriodError('Reporting state is unreadable.', 503);
  const current = latest[0], revision = current?.revision || 0;
  if (changing && revision !== body.expected_revision) throw new ReportingPeriodError('The period changed. Refresh before acting.', 409);
  if (body.action !== 'reopen' && current?.action === 'freeze') throw new ReportingPeriodError('Reopen the reporting period before freezing another version.', 409);
  if (body.action === 'reopen' && current?.action !== 'freeze') throw new ReportingPeriodError('This reporting period is already open.', 409);
  let document = null;
  if (body.action !== 'reopen') {
    const started = now();
    const read = async () => {
      const report = await readReport(period);
      const recon = await db.rpc('clickbooks_us_recon_overview', { p_date: period.to });
      if (recon.error) throw new ReportingPeriodError('Reconciliation evidence is unavailable. Nothing was frozen.', 503);
      return reportingDocument(report, recon.data, period);
    };
    const first = await read(), second = await read();
    const hash = periodHash(second);
    if (periodHash(first) !== hash) throw new ReportingPeriodError('Report evidence changed during the read. Preview again; nothing was frozen.', 409);
    if (body.action === 'preview') return { document: second, preview_hash: hash, expected_revision: revision,
      read_interval: { started_at: started, finished_at: now(), atomic: false } };
    if (hash !== body.preview_hash) throw new ReportingPeriodError('The report changed after preview. Preview again before freezing.', 409);
    document = { ...second, capture_context: { read_started_at: started, read_finished_at: now(), atomic: false,
      build: { version: REPORTING_PERIOD_VERSION, commit_sha: /^[a-f0-9]{40}$/i.test(build || '') ? build : null } } };
  }
  const result = await db.rpc('hub_reporting_period_transition', { p: { ...intent,
    document_text: document ? canonicalPeriod(document) : null } });
  if (result.error) throw new ReportingPeriodError(result.error.code === 'PT409' ? 'The period changed or this request conflicts. Refresh before acting.' : 'The reporting action was not confirmed. Refresh history before retrying.', result.error.code === 'PT409' ? 409 : 503);
  if (!result.data?.event) throw new ReportingPeriodError('The reporting action was not confirmed. Refresh history before retrying.', 503);
  return { event: verifyReportingEvent(result.data.event), replayed: result.data.replayed === true };
}
