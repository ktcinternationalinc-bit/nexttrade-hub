const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
require('sucrase/register');
const { reportingMonth, reportingDocument, periodHash, canonicalPeriod } = require('../src/lib/reporting-periods');
const { reportingPeriodAction } = require('../src/lib/reporting-periods-server');
const actor = '11111111-1111-4111-8111-111111111111';
const period = reportingMonth('2025-01', '2026-12-03');
function report() { return { schemaVersion: 1, status: 'partial', settings: { includeKtc: true, includeNexttrade: false, includeNexttradeSales: false },
  scope: { company: 'KTC', currency: 'USD', from: period.from, to: period.to, history_limited: false, private_accounts_filtered: false },
  profitability: { totals: { sales_cents: 10000, cost_cents: null }, rows: [{ id: 'order-1', cost_cents: null, sourceId: 'invoice-1' }] },
  cash: { totals: { net_cents: 10000 }, rows: [] }, coverage: { complete: false }, warnings: [{ code: 'missing_cost' }],
  selection_preferences: [{ revision: 3, choice: 'exclude', source_id: 'bill-1' }], generated_at: '2026-12-03T00:00:00Z' }; }
const recon = () => ({ installed: true, date: period.to, accounts: [{ account_id: 'synthetic-account', has_activity: true, reconciled: false, not_on_books: { count: 1 } }] });
function harness() {
  const rows = [], calls = []; let reads = 0, fail = false, mutate = false;
  const db = { from(table) {
    assert.equal(table, 'reporting_period_events'); let predicates = [], limit = 100, desc = false;
    const q = { select() { return q; }, eq(k,v) { predicates.push(r => r[k] === v); return q; },
      lt(k,v) { predicates.push(r => r[k] < v); return q; }, order() { desc = true; return q; }, limit(n) { limit = n; return q; },
      async maybeSingle() { return { data: rows.find(r => predicates.every(p => p(r))) || null }; },
      then(resolve,reject) { const data = rows.filter(r => predicates.every(p => p(r))).sort((a,b) => desc ? b.revision-a.revision : 0).slice(0,limit); return Promise.resolve({ data }).then(resolve,reject); } };
    return q;
  }, async rpc(name,args) {
    calls.push({name,args});
    if (name === 'clickbooks_us_recon_overview') return fail ? { error: { message: 'synthetic outage' } } : { data: recon() };
    assert.equal(name, 'hub_reporting_period_transition');
    const p = args.p;
    const row = { month: p.month, action: p.action, revision: p.expected_revision+1, reason: p.reason, actor_auth_id: p.actor_auth_id,
      request_id: p.request_id, preview_hash: p.preview_hash, recorded_at: '2026-12-03T00:00:01Z',
      document: p.document_text ? JSON.parse(p.document_text) : null, content_hash: p.document_text ? periodHash(JSON.parse(p.document_text)) : null,
      freeze_revision: p.action === 'reopen' ? p.expected_revision : null };
    rows.push(row); return { data: { event: row, replayed: false } };
  } };
  const call = body => reportingPeriodAction({ db, actor, body: { month: period.month, ...body }, today: '2026-12-03',
    readReport: async () => { reads++; const r=report(); if(mutate) r.profitability.totals.sales_cents += reads; return r; } });
  return { db, rows, calls, call, get reads() { return reads; }, fail() { fail=true; }, mutate() { mutate=true; } };
}
module.exports = { actor, period, report, recon };

test('completed whole months only, including historical months and leap years', () => {
  assert.equal(reportingMonth('2024-02','2026-12-03').to,'2024-02-29');
  for(const month of ['2026-12','2027-01','2025-13','2025-01-01']) assert.throws(()=>reportingMonth(month,'2026-12-03'));
});
test('snapshot preserves engine nulls, evidence and saved treatment; never a reconciled close', () => {
  const r=report(), before=canonicalPeriod(r), d=reportingDocument(r,recon(),period);
  assert.equal(d.report.profitability.totals.cost_cents,null); assert.deepEqual(d.report.selection_preferences,r.selection_preferences);
  assert.equal(d.assurance.reconciled_close,false); assert.equal(d.assurance.tax_ready,false);
  assert(d.assurance.gaps.includes('missing_cost')); assert(d.assurance.gaps.includes('bank_reconciliation_incomplete'));
  assert.equal(canonicalPeriod(r),before);
});
test('scope, restricted, missing report and unreadable reconciliation fail closed', () => {
  for(const change of [r=>r.scope.from='2025-01-02',r=>r.scope.currency='CAD',r=>r.scope.company='NEXTRADE',
    r=>r.scope.private_accounts_filtered=true,r=>r.status='restricted',r=>delete r.profitability.rows,r=>delete r.selection_preferences]) {
    const r=report();change(r);assert.throws(()=>reportingDocument(r,recon(),period));
  }
  assert.throws(()=>reportingDocument(report(),null,period));
});
test('preview is read only; double-read changes and reconciliation outage do not write', async () => {
  for(const mode of ['ok','change','outage']) { const h=harness(); if(mode==='change')h.mutate(); if(mode==='outage')h.fail();
    if(mode==='ok') { const p=await h.call({action:'preview'}); assert.equal(p.expected_revision,0);assert.equal(h.reads,2); }
    else await assert.rejects(h.call({action:'preview'}));
    assert.equal(h.rows.length,0); assert(!h.calls.some(c=>c.name==='hub_reporting_period_transition'));
  }
});
test('freeze, no overwrite, reopen, refreeze retain original evidence', async () => {
  const h=harness(), p=await h.call({action:'preview'});
  const f=await h.call({action:'freeze',preview_hash:p.preview_hash,expected_revision:0,reason:'Monthly management review',request_id:crypto.randomUUID()});
  const original=canonicalPeriod(f.event); assert.equal((await h.call({action:'status'})).state,'frozen');
  await assert.rejects(h.call({action:'preview'}),/Reopen/);
  await h.call({action:'reopen',expected_revision:1,reason:'Missing cost now available',request_id:crypto.randomUUID()});
  assert.equal((await h.call({action:'status'})).state,'open');
  assert.equal(canonicalPeriod((await h.call({action:'detail',revision:1})).event),original);
  const next=await h.call({action:'preview'});
  await h.call({action:'freeze',expected_revision:2,preview_hash:next.preview_hash,reason:'Revised management review',request_id:crypto.randomUUID()});
  assert.deepEqual(h.rows.map(r=>r.action),['freeze','reopen','freeze']);assert.equal(canonicalPeriod(h.rows[0]),original);
});
test('exact retry does not refetch successful capture; altered intent conflicts', async () => {
  const h=harness(), p=await h.call({action:'preview'}), body={action:'freeze',expected_revision:0,preview_hash:p.preview_hash,reason:'Monthly management review',request_id:crypto.randomUUID()};
  await h.call(body); const reads=h.reads;
  assert.equal((await h.call(body)).replayed,true);assert.equal(h.reads,reads);assert.equal(h.rows.length,1);
  await assert.rejects(h.call({...body,reason:'Different intent for retry'}),/different action/);
});
test('stale preview or revision never appends an event', async () => {
  const h=harness();
  await assert.rejects(h.call({action:'freeze',expected_revision:0,preview_hash:'a'.repeat(64),reason:'Monthly management review',request_id:crypto.randomUUID()}),/changed after preview/);
  await assert.rejects(h.call({action:'reopen',expected_revision:8,reason:'Monthly management review',request_id:crypto.randomUUID()}),/period changed/);
  assert.equal(h.rows.length,0);
});
test('corrupted saved evidence refuses read without rebuilding from live sources', async () => {
  const h=harness(), p=await h.call({action:'preview'});
  await h.call({action:'freeze',expected_revision:0,preview_hash:p.preview_hash,reason:'Monthly management review',request_id:crypto.randomUUID()});
  h.rows[0].document.report.profitability.totals.sales_cents++;
  const before=h.reads; await assert.rejects(h.call({action:'detail',revision:1}),/integrity/);assert.equal(h.reads,before);
});
test('actual route rejects staff and ignores client actor, company, document and financial values', async () => {
  const h=harness(); let superAdmin=false, sourceBody;
  function stub(file,exports) { const id=require.resolve(file);require.cache[id]={id,filename:id,loaded:true,exports}; }
  const original=require('../src/lib/bank-visibility');
  stub('../src/lib/bank-visibility',{...original,authorizeBankVisibility:async()=>({db:h.db,authUserId:actor,isVerifiedSuperAdmin:superAdmin})});
  stub('../src/app/api/accounting/profitability-cash-flow/route',{POST:async request=>{sourceBody=await request.json();return Response.json({ok:true,report:report()});}});
  const {POST}=require('../src/app/api/accounting/reporting-periods/route');
  const call=body=>POST(new Request('https://synthetic.invalid/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({month:'2025-01',...body})}));
  assert.equal((await call({action:'preview'})).status,403);assert.equal(h.calls.length,0);
  superAdmin=true;const p=await (await call({action:'preview',company:'NEXTRADE',document:{fake:true}})).json();assert.equal(p.ok,true);
  assert.equal(sourceBody.include_nexttrade,false);assert.equal(sourceBody.currency,'USD');assert.equal(sourceBody.date_from,period.from);
  const f=await (await call({action:'freeze',request_id:crypto.randomUUID(),expected_revision:0,reason:'Monthly management review',preview_hash:p.preview_hash,actor:'forged'})).json();
  assert.equal(f.event.actor_auth_id,actor);assert.equal(f.event.document.company,'KTC');
});
test('panel renders unknown costs and unverified status without a reconciled-close command', () => {
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const clientPath=require.resolve('../src/lib/supabase');
  require.cache[clientPath]={id:clientPath,filename:clientPath,loaded:true,exports:{supabase:{}}};
  const {FrozenReportSummary}=require('../src/components/ReportingPeriodPanel');
  const html=renderToStaticMarkup(React.createElement(FrozenReportSummary,{document:reportingDocument(report(),recon(),period)}));
  assert.match(html,/Unknown/);assert.match(html,/not reconciled books/);assert.match(html,/Saved qualifications/);
});
