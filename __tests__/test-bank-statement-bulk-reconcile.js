const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('sucrase/register');

const file = path.resolve(__dirname, '../src/components/BankStatementsPortal.jsx');
const source = fs.readFileSync(file, 'utf8');
const mod = new Module(file);
mod.filename = file;
mod.paths = Module._nodeModulePaths(path.dirname(file));
const realRequire = Module.createRequire(file);
mod.require = function (name) {
  if (name === '../lib/supabase') return { supabase: {} };
  if (name === '../lib/hub-fetch') return { hubFetch() { throw new Error('No live requests in this test'); } };
  return realRequire(name);
};
mod._compile(require('sucrase').transform(source, { transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', filePath: file }).code, file);
const { accountReconcileQueue, reconcileAccountStatements, Grid } = mod.exports;

const rights = { view: true, reconcile: true, payroll: true, upload: true };

test('verified Wells checks can be confirmed once and checked against the saved reconciliation', async () => {
  const {exactStatementFix,sameStatementFix}=require('../src/lib/statement-reconcile');
  const {readStatement}=require('../src/lib/statement-reader');
  function parse(row, total='360.00'){
    const lines=['Wells Fargo','September 1, 2026 to September 30, 2026','Account number: 00001234',
      'Beginning balance $846.00','Ending balance $486.00','Debits','Checks paid',
      'Number Amount Date Number Amount Date',row,'$'+total+' Total checks paid',
      '$360.00 Total debits','Daily ledger balance summary','08/31 846.00 09/04 666.00 09/14 486.00'];
    return readStatement([lines.map((str,i)=>({str,x:32,y:760-15*i,w:str.length*5}))]).accounts[0];
  }
  const repeat=['Wells Fargo','September 1, 2026 to September 30, 2026','Account number: 00001234',
    'Beginning balance $846.00','Ending balance $486.00','Debits','09/04 Check 360.00',
    'Summary of checks written (checks listed are also displayed in the preceding Transaction history)',
    'Number Date Amount','378 09/04 360.00'];
  const indexed=readStatement([repeat.map((str,i)=>({str,x:32,y:760-15*i,w:str.length*5}))]).accounts[0];
  assert.equal(indexed.checked,true); assert.equal(indexed.lines.length,1);
  const row='378 180.00 09/04 379 180.00 09/14';
  const read={...parse(row),fileId:'pdf'};
  assert.equal(read.checked,true);
  assert.deepEqual(read.lines.map(l=>[l.date,l.amount]),[['2026-09-04',-18000],['2026-09-14',-18000]]);
  for(const bad of [parse(row,'350.00'),parse(row.replace('379','378')),parse(row.replace('09/14','10/14')),parse(row.slice(0,-6))]){
    assert.equal(bad.checked,false); assert.equal(bad.lines.length,0);
  }
  const d=detail(item('test','09',{period_from:'2026-09-01',period_to:'2026-09-30'}));
  d.files[0].sha256='hash'; d.sum.opening=84600; d.prior.closing_minor=84600; d.statement.closing_minor=48600;
  d.lines=read.lines.map((l,i)=>({...l,id:'id'+i,in_period:true}));
  const fix=exactStatementFix(read,d);
  assert.equal(fix.lines.length,2);
  for(const change of [{files:[]},{rights:{...rights,payroll:false}},{rights:{...rights,reconcile:false}},
    {lines:[...d.lines,d.lines[1]]},{lines:[d.lines[0],{...d.lines[1],date:'2026-09-15'}]},
    {lines:d.lines.map(l=>({...l,pending:true}))},{statement:{...d.statement,status:'reconciled'}}]){
    assert.equal(exactStatementFix(read,{...d,...change}),null);
  }
  assert.equal(sameStatementFix(fix,{...fix,hash:'other'}),false);
  assert.equal(sameStatementFix(fix,{...fix,revision:9}),false);
  let chosen;
  const advice=mod.exports.ClearingAdvice({detail:d,read,onConfirmMatches:f=>{chosen=f;}});
  assert.match(renderToStaticMarkup(advice),/360\.00.*486\.00.*0\.00/);
  const button=React.Children.toArray(advice.props.children).find(el=>el.type==='button');
  button.props.onClick(); assert.deepEqual(chosen,fix);
  const saved={...d,statement:{...d.statement,effective:'reconciled'},sum:{book:48600,difference:0},
    lines:d.lines.map(l=>({...l,cleared:true,cleared_amount:l.amount}))};
  const calls=[];
  const ask=async body=>{calls.push(body.action);if(body.action==='detail')return saved;
    assert.deepEqual(body.confirmed_match,fix); assert.equal(body.read.lines[0].text,undefined);return {ok:true};};
  assert.equal(await mod.exports.applyConfirmedMatch(d,chosen,ask,async()=>read),saved);
  assert.deepEqual(calls,['auto_reconcile','detail']);
  await assert.rejects(mod.exports.applyConfirmedMatch(d,chosen,ask,async()=>({...read,fileId:'other'})),/changed/);
  assert.equal(calls.length,2);
  await assert.rejects(mod.exports.applyConfirmedMatch(d,chosen,async()=>d,async()=>read),/verify/);
});
function item(id, month, changes = {}) {
  return { id, company: 'nextrade', account_key: 'primary', files: 1, effective: 'open',
    period_from: '2025-' + month + '-01', period_to: '2025-' + month + '-28', ...changes };
}
function detail(s, changes = {}) {
  return { ok: true, company: s.company, rights, can_open_pdf: true, files: [{ id: 'pdf' }],
    statement: { ...s, status: 'open', closing_minor: 200, revision: 3, changed_lines: 0 },
    account: { kind: 'bank', last_four: '1234' }, sum: { opening: 100, difference: 100 },
    prior: { effective: 'reconciled', closing_minor: 100 },
    lines: [{ id: 'line', date: s.period_from, amount: 100, in_period: true }], missing_lines: [], ...changes };
}
function readPdf(d) {
  return { kind: 'bank', checked: true, lastFour: '1234', opening: 100, closing: 200,
    periodFrom: d.statement.period_from, periodTo: d.statement.period_to, lines: [{ date: d.statement.period_from, amount: 100 }] };
}

test('bulk queue is scoped to one account, skips missing PDFs and locked months, and runs in order', () => {
  const statements = [item('march', '03'), item('other account', '01', { account_key: 'secondary' }),
    item('missing PDF', '06', { files: 0 }), item('done', '01', { effective: 'reconciled' }),
    item('other company', '01', { company: 'rtm' }), item('review', '04', { effective: 'recheck' }), item('february', '02')];
  assert.deepEqual(accountReconcileQueue(statements, 'nextrade', 'primary').map(s => s.id), ['february', 'march', 'review']);
});

test('a difference and a failed PDF read do not stop later months, and nothing is posted for those months', async () => {
  const queue = [item('first', '01'), item('difference', '02'), item('unreadable', '03'), item('later', '04')];
  const progress = [];
  const writes = [];
  const checked = [];
  const results = await reconcileAccountStatements(queue, (r, n) => progress.push([r.id, n]), async body => {
    const s = queue.find(s => s.id === body.statement_id);
    if (body.action === 'detail') { checked.push(s.id); return detail(s); }
    writes.push([body.action, s.id, body.revision]);
    return { ok: true };
  }, async d => {
    if (d.statement.id === 'unreadable') throw new Error('Unreadable PDF');
    return { ...readPdf(d), closing: d.statement.id === 'difference' ? 229 : 200 };
  });
  assert.deepEqual(checked, ['first', 'first', 'difference', 'difference', 'unreadable', 'later', 'later']);
  assert.deepEqual(results.map(r => r.kind), ['reconciled', 'recheck', 'recheck', 'reconciled']);
  assert.deepEqual(writes, [['auto_reconcile', 'first', 3], ['auto_reconcile', 'later', 3]]);
  assert.deepEqual(progress, [['first', 1], ['difference', 2], ['unreadable', 3], ['later', 4]]);
});

test('saved ticks use standard reconcile and a refused prior balance still leaves later months in the run', async () => {
  const queue = [item('saved', '01'), item('next', '02')];
  const writes = [];
  const results = await reconcileAccountStatements(queue, () => {}, async body => {
    const s = queue.find(s => s.id === body.statement_id);
    if (body.action === 'detail') return s.id === 'next' ? detail(s) : detail(s, {
      lines: [{ id: 'line', cleared: true }], sum: { opening: 100, difference: 0 },
    });
    writes.push(body.action);
    return s.id === 'saved' ? { ok: false, error: 'The previous month must reconcile first.' } : { ok: true };
  }, readPdf);
  assert.deepEqual(writes, ['reconcile', 'auto_reconcile']);
  assert.equal(results[0].text, 'The previous month must reconcile first.');
  assert.equal(results[1].kind, 'reconciled');
});

test('the grid shows a bulk button only with permission, a red failed review and a yellow missing-PDF question mark', () => {
  const statement = item('review', '04', { effective: 'recheck' });
  const grid = { statements: [statement], archive: [], companies: [{ key: 'nextrade', name: 'Nextrade', rights }],
    accounts: [{ company: 'nextrade', account_key: 'primary', bank_name: 'Test Bank', kind: 'bank', last_four: '1234' }] };
  const props = { grid, bulkFailures: { review: 'Balance differs.' }, onOpen() {}, onEmpty() {}, onReconcile() {} };
  const html = renderToStaticMarkup(React.createElement(Grid, props));
  assert.match(html, /Reconcile all months \(1\)/);
  assert.match(html, /Bulk reconciliation needs review: Balance differs\.[\s\S]{0,300}background:#dc2626/);
  assert.match(html, /background:#facc15[^>]*>[^<]*<span aria-label="PDF missing" style="color:#111827[^>]*>\?<\/span>/);
  grid.companies[0].rights = { ...rights, payroll: false };
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(Grid, props)), /Reconcile all months/);
});

function january(s, changes = {}) {
  const d = detail(s, { first_statement: true, prior: null, rights: { ...rights, manage: true, approve: true } });
  d.statement.opening_minor = null;
  d.sum.opening = null;
  return { ...d, ...changes };
}

test('January 1 opening uses the verified PDF and the returned revisions, then still checks the lines', async () => {
  for (const agrees of [true, false]) {
    const s = item('jan', '01');
    const actions = [];
    const [result] = await reconcileAccountStatements([s], () => {}, async body => {
      actions.push([body.action, body.revision]);
      if (body.action === 'detail') {
        const d = january(s);
        if (actions.length > 1) {
          Object.assign(d.statement, { opening_minor: 100, opening_source: 'typed', opening_approved_by_name: 'Admin', revision: 5 });
          d.sum.opening = 100;
          if (!agrees) d.lines[0].amount = 101;
        }
        return d;
      }
      if (body.action === 'set_opening') assert.equal(body.minor, 100);
      return { ok: true, revision: body.revision + 1 };
    }, readPdf);
    assert.equal(result.started, true);
    assert.equal(result.kind, agrees ? 'reconciled' : 'recheck');
    assert.deepEqual(actions.filter(a => a[0] !== 'detail'), [['set_opening', 3], ['approve_opening', 4], ...(agrees ? [['auto_reconcile', 5]] : [])]);
  }
});

test('no first opening writes for another date, ordinary user, existing balance, reopened period or unverified PDF', async () => {
  for (const scenario of ['later', 'ordinary', 'existing', 'reopened', 'digits', 'dates', 'kind', 'closing', 'unread', 'totals']) {
    const s = item('first', '01', scenario === 'later' ? { period_from: '2026-01-08', period_to: '2026-02-07' } : {});
    const d = january(s);
    if (scenario === 'ordinary') d.rights = rights;
    if (scenario === 'existing') d.statement.opening_minor = 0;
    if (scenario === 'reopened') d.statement.reopened = true;
    const pdf = { ...readPdf(d), ...({ digits: { lastFour: '9999' }, dates: { periodTo: '2025-01-31' }, kind: { kind: 'card' },
      closing: { closing: 201 }, unread: { unread: 1 }, totals: { checked: false } })[scenario] };
    const writes = [];
    const [result] = await reconcileAccountStatements([s], () => {}, async body => {
      if (body.action !== 'detail') writes.push(body.action);
      return d;
    }, () => pdf);
    assert.deepEqual(writes, [], scenario);
    assert.equal(result.kind, 'recheck');
    if (scenario === 'later') assert.match(result.next, /opening balance/);
  }
});

test('a revision conflict never approves a changed opening or stops the rest of the queue', async () => {
  const queue = [item('first', '01'), item('later', '03')];
  const writes = [];
  const results = await reconcileAccountStatements(queue, () => {}, async body => {
    if (body.action === 'detail') return body.statement_id === 'first' ? january(queue[0]) : detail(queue[1]);
    writes.push(body.action);
    return { ok: true, revision: 9 };
  }, readPdf);
  assert.deepEqual(writes, ['set_opening', 'auto_reconcile']);
  assert.deepEqual(results.map(r => r.kind), ['recheck', 'reconciled']);
});

test('the account cell shows live progress and a link to the first problem, with later problems expandable', () => {
  const grid = { statements: [item('jan', '01')], archive: [], companies: [{ key: 'nextrade', name: 'Company', rights }],
    accounts: [{ company: 'nextrade', account_key: 'primary', bank_name: 'Test Bank', kind: 'bank', last_four: '1234' }] };
  const bulkRun = { company: 'nextrade', accountKey: 'primary', total: 2, checked: 0 };
  const render = () => renderToStaticMarkup(React.createElement(Grid, { grid, bulkRun }));
  assert.match(render(), /Reconciling…[\s\S]*Checking 1 of 2/);
  bulkRun.checked = 2;
  bulkRun.results = [{ id: 'jan', kind: 'recheck', period: '2025-01-31', text: 'Balance differs.' },
    { id: 'feb', kind: 'recheck', period: '2025-02-28', text: 'Previous month is open.' }];
  assert.match(render(), /2 checked · 0 reconciled · 2 to review[\s\S]*Open Jan 25[\s\S]*Balance differs[\s\S]*Other months to review \(1\)/);
  bulkRun.company = 'rtm';
  assert.doesNotMatch(render(), /Balance differs/);
});

test('the header displays the latest release from What’s New', () => {
  const page = fs.readFileSync(path.resolve(__dirname, '../src/app/page.jsx'), 'utf8');
  const history = fs.readFileSync(path.resolve(__dirname, '../src/components/WhatsNewWidget.jsx'), 'utf8');
  assert.match(page, /\{BUILD_HISTORY\[0\]\.version\}/);
  assert.match(history, /version: 'v55\.83-AHS\.4\.1'.*Statement comparisons/);
});

test('a possible missed PDF line shows the cause and a suggestion with an exact edit target only', () => {
  const { compareStatement, diagnose } = require('../src/lib/statement-compare');
  const line = { id: 'bank-id', date: '2025-03-07', amount: -1250, source: 'feed' };
  const match = { id: 'ok', date: '2025-03-02', amount: 5000, source: 'feed' };
  const c = compareStatement({ kind: 'bank', period: { from: '2025-03-01', to: '2025-03-31' },
    pdf: { opening: 1000, closing: 4750, lines: [match] }, hub: [line,match] });
  const x = diagnose(c, {}).find(d => d.kind === 'extra');
  const show = (candidate, open = true) => renderToStaticMarkup(React.createElement(mod.exports.DiagItem,
    { x, open, editable: new Map(candidate ? [[candidate.id,candidate]] : []), onEdit() {} }));
  assert.match(show(line), /Why:.*reader may have missed.*Suggested fix:.*original PDF.*Edit this line/);
  assert.doesNotMatch(show(null), /Edit this line/);
  assert.doesNotMatch(show(line,false), /Edit this line/);
  assert.doesNotMatch(show({ ...line, amount: 1250 }), /Edit this line/);
  assert.doesNotMatch(show({ ...line, id: 'different' }), /Edit this line/);
  x.row.hub[0].source = 'wave';
  assert.doesNotMatch(show(line), /Edit this line/);
});

test('each nearby equal withdrawal needs its own exact statement line', () => {
  const d = detail(item('review', '03'));
  d.sum.opening = 300;
  d.lines = [5, 6].map(n => ({ id: String(n), date: '2025-03-0' + n, amount: -50, in_period: true }));
  const read = { kind: 'bank', lastFour: '1234', opening: 300, closing: 200, checked: true,
    periodFrom: d.statement.period_from, periodTo: d.statement.period_to, lines: d.lines.map(l => ({ ...l })) };
  const advice = () => renderToStaticMarkup(React.createElement(mod.exports.ClearingAdvice, { detail: d, read }));
  assert.match(advice(), /press Reconcile automatically/);
  const { autoReconcilePlan } = require('../src/lib/statement-reconcile');
  assert.deepEqual(autoReconcilePlan(read, d).add, ['5','6']);
  assert.equal(autoReconcilePlan({ ...read, lines: read.lines.slice(0,1) }, d).ok, false);
  assert.equal(autoReconcilePlan(read, { ...d, lines: d.lines.slice(0,1) }).ok, false);
  assert.equal(autoReconcilePlan(read, { ...d, lines: [...d.lines,{...d.lines[0],id:'extra'}] }).ok, false);
  read.lines[1].date = '2025-03-07';
  assert.match(advice(), /Review before reconciling.*0.50 out.*03-05.*03-06.*dates and descriptions.*Save ticks/);
  assert.doesNotMatch(advice(), /press Reconcile automatically/);
  read.lines[1].date = d.lines[1].date = '2025-03-05';
  assert.match(advice(), /press Reconcile automatically/);
  d.lines.push({ ...d.lines[0], id: '7' });
  assert.doesNotMatch(advice(), /press Reconcile automatically/);
  read.lines.push({ ...read.lines[0] });
  read.closing = d.statement.closing_minor = 150;
  assert.deepEqual(autoReconcilePlan(read, d).add, ['5','6','7']);
  assert.equal(autoReconcilePlan(read, { ...d, lines: d.lines.slice(1) }).ok, false);
  d.lines[2].id = d.lines[0].id;
  assert.doesNotMatch(advice(), /press Reconcile automatically/);
});

test('editor shows reason, date, amount, removal and restore according to state', () => {
  const { LineGroup, eventText } = mod.exports;
  const line = { id: 'line1', amount: -100, date: '2025-01-01' };
  const props = { lines: [line], add: {}, rem: {}, editing: line.id, statement: item('jan','01') };
  const render = () => renderToStaticMarkup(React.createElement(LineGroup, props));
  assert.doesNotMatch(render(), /Save correction/);
  props.onEdit = () => {};
  assert.match(render(), /Transaction date[\s\S]*Transaction amount[\s\S]*Reason for correction[\s\S]*Save correction[\s\S]*Remove from reconciliation/);
  line.correction = 'removed'; line.duplicate = true;
  assert.match(render(), /Restore original/);
  assert.doesNotMatch(render(), /Save correction/);
  assert.match(eventText({action: 'line_fix', before: { amount_minor: 100, counts_on: line.date },
    after: { kind: 'feed_edit', amount_minor: 200, counts_on: line.date, reason: 'Verified via PDF' }}), /1\.00.*2\.00.*Verified via PDF/);
});
