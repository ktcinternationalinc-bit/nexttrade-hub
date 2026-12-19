// Offline only. Run with node __tests__/test-preload-wave-isolation.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Module = require('node:module');
require('sucrase/register');
const { isHubPreload, PRELOAD_WAVE_REFUSAL, dryRunRecord, invoiceEligible, paymentEligible } = require('../src/lib/wave-sync-eligibility');
const { isPaymentVoid } = require('../src/lib/payment-matching');

const active = 'fixture-business';
const registry = { wave_business_id:active, writes_enabled:true, allow_invoice_push:true,
  allow_payment_push:true, is_production:true, production_push_unlocked:true };
const invoice = { id:'preload', source:'hub_preload', wave_business_id:active, invoice_number:'AMERICA 2000',
  total_amount:50, record_status:'active', approval_status:'approved', ready_for_wave:false };
const ordinary = { ...invoice, id:'ordinary', source:'hub', invoice_number:'AMERICA 2001' };
const payment = { id:'payment', accounting_invoice_id:invoice.id, wave_business_id:active,
  source:'manual', payment_date:'2026-12-19', amount:10, sync_status:'pending_wave_sync',
  wave_customer_id:'customer', bank_transaction_id:'deposit' };

// No change to ordinary approved invoices, even those with an unset readiness flag.
assert.equal(invoiceEligible(ordinary).eligible, true);
assert.equal(invoiceEligible({...ordinary, approval_status:'draft'}).eligible, false);
assert.equal(invoiceEligible({...ordinary, source:'wave_import'}).eligible, false);
assert.equal(paymentEligible(payment, {...ordinary, wave_invoice_id:'existing'}).eligible, true);
assert.equal(dryRunRecord({action:'invoice',record:{...invoice,ready_for_wave:true}}).message, PRELOAD_WAVE_REFUSAL);
assert.equal(dryRunRecord({action:'payment',record:{...payment,wave_invoice_id:'cached'},
  related:{invoice}}).message, PRELOAD_WAVE_REFUSAL);

// Run the actual queue builder without mounting the component or running its effects.
const ui = fs.readFileSync(require.resolve('../src/components/WaveSyncCenter.jsx'), 'utf8');
const builder = ui.match(/var queue = useMemo\((function \(\) \{[\s\S]+?\n  \}), \[customers,/);
assert.ok(builder, 'Wave Sync Center queue builder');
function queueKeys(row) {
  const result = vm.runInNewContext('(' + builder[1] + ')()', {
    active, isHubPreload, isPaymentVoid, invoices:[row,ordinary], customers:[], payments:[payment],
    bankTxns:[{id:'deposit',wave_business_id:active,category_status:'pending_wave_sync',wave_account_id:'acct'}],
    splitTxns:[], syncLog:[]
  });
  return Array.from(result, x=>x.key);
}
assert.deepEqual(queueKeys(invoice), ['invoice:ordinary']);
assert.deepEqual(queueKeys({...invoice,approval_status:'internal_review'}), ['invoice:ordinary']);
assert.deepEqual(queueKeys({...invoice,wave_invoice_id:'stale',wave_status:'DRAFT'}), ['invoice:ordinary']);
assert.deepEqual(queueKeys({...invoice,source:'hub'}), ['invoice:preload','invoice:ordinary','payment:payment']);

// Exercise the real route handlers with local doubles and no network or database.
function stub(name, exports) {
  const id = require.resolve(name), mod = new Module(id);
  mod.loaded = true;
  mod.exports = exports;
  require.cache[id] = mod;
}
Object.assign(process.env, {WAVE_ACCESS_TOKEN:'fixture', SUPABASE_SERVICE_ROLE_KEY:'fixture',
  NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid'});
let reads = 0, mutations = 0;
global.fetch = async (_, opts) => {
  if (!JSON.parse(opts.body).query.startsWith('query(')) {
    mutations++;
    throw Error('Unexpected Wave write');
  }
  reads++;
  return Response.json({data:{business:{invoices:{pageInfo:{totalPages:1},edges:[]}}}});
};
const data = {wave_business_registry:[registry], accounting_invoices:[invoice,ordinary],
  accounting_invoice_payments:[payment], fx_rates:[]};
const db = {
  from(table) {
    if (table === 'wave_sync_log') return {insert:async()=>({})};
    assert.ok(data[table], 'unexpected table ' + table);
    let rows = data[table];
    return {
      select(columns) {
        if (table === 'accounting_invoices' && columns !== '*') assert.match(columns,/\bsource\b/);
        return this;
      },
      eq(k,v) { rows = rows.filter(x=>x[k]===v); return this; },
      not(k,op,v) { rows = rows.filter(x=>x[k]!=v); return this; },
      in(k,ids) { rows = rows.filter(x=>ids.includes(x[k])); return this; },
      range() { return this; },
      single() { return Promise.resolve({data:rows[0]}); },
      then(resolve) { return Promise.resolve({data:rows}).then(resolve); }
    };
  },
  async rpc(name,args) {
    assert.equal(name,'hub_invoice_lifecycle_check');
    assert.equal(args.p.check_only,true);
    return {data:{ok:true,check_only:true}};
  }
};
stub('@supabase/supabase-js',{createClient:()=>db});
stub('../src/lib/wave-caller',{waveCaller:async()=>({userId:'tester'})});
stub('../src/lib/verified-caller',{verifiedCaller:async()=>({userId:'tester'})});
stub('../src/lib/server-permissions',{assertPermission:async()=>({ok:true}),loadUserPermissions:async()=>({isSuperAdmin:true})});
async function post(route, body={}) {
  const { POST } = require('../src/app/api/wave/'+route+'/route');
  const res = await POST({json:async()=>({businessId:active,wave_business_id:active,hub_record_id:invoice.id,...body})});
  return { status:res.status, result:await res.json() };
}
async function blocked(route, extra) {
  const {status,result} = await post(route,extra);
  assert.equal(status,409,route+' '+JSON.stringify(result));
  assert.equal(result.error,PRELOAD_WAVE_REFUSAL);
}
(async()=>{
  for (const dry_run of [true,false]) {
    await blocked('push-invoice-v2',{dry_run,source:'hub'});
    for (const wave_invoice_id of [null,'cached']) {
      data.accounting_invoice_payments = [{...payment,wave_invoice_id}];
      await blocked('push-payment',{hub_record_id:payment.id,dry_run});
    }
  }
  // A cached external ID cannot bypass verification of the linked invoice.
  data.accounting_invoice_payments = [{...payment,wave_invoice_id:'cached',accounting_invoice_id:'missing'}];
  const missing = await post('push-payment',{hub_record_id:payment.id});
  assert.equal(missing.status,409);
  assert.match(missing.result.error,/verify the linked Hub invoice/);
  // An ordinary invoice without a Wave ID still follows the existing push-first path.
  data.accounting_invoice_payments = [{...payment,accounting_invoice_id:ordinary.id}];
  const legacy = await post('push-payment',{hub_record_id:payment.id});
  assert.equal(legacy.status,400);
  assert.match(legacy.result.error,/Push the invoice first/);
  data.accounting_invoice_payments = [payment];
  const detail = (await post('reconcile-detail')).result;
  assert.equal(detail.ok,true,JSON.stringify(detail));
  assert.deepEqual(detail.diffs.map(d=>[d.hub_id,d.actions.match_hub.kind]), [['ordinary','push']]);
  const summary = (await post('reconcile')).result;
  assert.equal(summary.ok,true,JSON.stringify(summary));
  assert.equal(summary.hubNoWaveId,1);
  assert.equal(summary.hubCount,1);

  data.accounting_invoices = [{...invoice,wave_invoice_id:'stale'}];
  data.accounting_invoice_payments = [];
  await blocked('approve-invoice');
  await blocked('replace-invoice',{confirm_replace:true});
  await blocked('delete-invoice',{confirm_delete:true});
  assert.equal(reads,2);
  assert.equal(mutations,0);
  console.log('Passed Preload isolation, legacy eligibility, queue, reconciliation and Wave write guards.');
})().catch(err=>{console.error(err);process.exitCode=1;});
