// Offline route, document metadata, wire and UI tests. All records are invented.
const assert = require('node:assert/strict');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('sucrase/register');

const { US_WAVE_BUSINESS_ID: US } = require('../src/lib/business-of');
const { RTM_COMPANY_ID: RTM } = require('../src/lib/companies');
const { sameVendor } = require('../src/lib/release-vendor');
const warningRules = require('../src/lib/bill-estimate-warnings');
const { differenceText } = warningRules;
const realDate = global.Date;
global.Date = class extends realDate {
  constructor(...args) { super(...(args.length ? args : ['2026-12-23T16:00:00Z'])); }
};

let data, viewer, floor, missing, doc, fail, accessDenied, renders;
const db = {
  storage: { from() { return { async info() { return { data: { metadata:{size:doc} } }; } }; } },
  from(table) {
    if (!Object.hasOwn(data,table)) throw new Error('Unexpected table ' + table);
    let list = data[table], insert, columns, single = false;
    return {
      select(value) { columns = value; return this; },
      order() { return this; },
      range(from,to) { list = list.slice(from,to+1); return this; },
      limit(n) { list = list.slice(0,n); return this; },
      eq(k,v) { list = list.filter(row => row[k] === v); return this; },
      in(k,values) { list = list.filter(row => values.includes(row[k])); return this; },
      maybeSingle() { single = true; return this; },
      not(k,op,v) { assert.equal(op,'is'); assert.equal(v,null); list = list.filter(row => row[k] != null); return this; },
      insert(rows) { assert.equal(table,'bill_estimate_reviews'); insert = [].concat(rows); return this; },
      then(resolve) {
        if (fail === table) return resolve({error:{code:'XX000'}});
        if (missing === 'terms' && table === 'pl_invoice_terms' && columns.includes('_answered')) return resolve({error:{code:'42703'}});
        if (missing === 'column' && table === 'bill_estimate_reviews' && columns.includes('bill_ids')) return resolve({error:{code:'PGRST204'}});
        if (missing === 'page' && table === 'bill_estimate_reviews' && !columns.includes('bill_ids')) return resolve({error:{code:'XX000'}});
        if (missing === 'table' && table === 'bill_estimate_reviews') return resolve({error:{code:'42P01'}});
        if (insert) {
          list = insert.map((row,i) => ({ ...row,id:'review' + data[table].length + i,seen_at:'2026-12-22' }));
          data[table].push(...list);
        }
        if (columns !== '*') {
          const keys = columns.split(',').map(k => k.trim().split(':')[0]);
          list = list.map(row => Object.fromEntries(keys.map(k => [k,row[k]])));
        }
        return resolve({data:single ? list[0] || null : list});
      }
    };
  }
};
// the comparison behind each line, as the route worked it out (the screen gets only the line)
let compared;
const watchedRules = { ...warningRules, warningLines: (open,...rest) => { compared = open; return warningRules.warningLines(open,...rest); } };
const load = Module._load;
const renderReact = { ...React, useEffect() {}, useState(value) { return [value?.loading ? renders : value, () => {}]; } };
const stubs = {
  '@supabase/supabase-js': {createClient: () => db},
  'verified-caller': {verifiedCaller: async () => accessDenied ? {error:'Denied',status:401} : {userId:'manager'}},
  'server-permissions': { loadUserPermissions: async () => viewer, userHasPermission: (v,k) => !!v[k] },
  'visibility-window-server': {windowFloorFor: async () => ({floor})},
  'payroll-bills': {
    payrollBillScope: async (raw,user) => {
      assert.equal(raw,db); assert.equal(user,'manager');
      return fail === 'payroll' ? {error:true} : {exclude:viewer.excludePayroll};
    },
    payrollFilteredDb: (raw,scope) => scope.exclude ? {
      storage:raw.storage,
      from:table => table==='vendor_bills' ? raw.from(table).in('id',[]) : raw.from(table)
    } : raw,
  },
  'audit-server': {audit:async () => {}},
  'hub-fetch': {}
};
Module._load = function(name,parent,...rest) {
  if (name === 'react' && parent.filename.endsWith('BillEstimateWarnings.jsx')) return renderReact;
  if (name.endsWith('/bill-estimate-warnings')) return watchedRules;
  const mock = stubs[name] || stubs[name.split('/').at(-1)];
  return mock || load.call(this,name,parent,...rest);
};
const { POST } = require('../src/app/api/work-feed/bill-estimate/route');
const Widget = require('../src/components/BillEstimateWarnings').default;
Module._load = load;

function reset() {
  viewer = {role:'manager','orders.manage':true,'accounting.view':true,'accounting.clickbooks.access':true,'bills.view':true};
  doc = 19; floor = null; accessDenied = missing = false; fail = null;
  data = {
    users:[{id:'manager',name:'Reviewer'}],pl_warehouse_settings:[{key:'active_source',value:'nextrade-live'}],
    pl_warehouse_shipping:[{id:4,order_id:74,source:'nextrade-live',section:'main',superseded:false,in_latest_feed:true,status:'shipped',
      is_shipped:true,ship_date:'2026-06-01',release_key:'81231',release_number:'8123-1',invoice_matches:[{id:'i'}],
      freight_forwarder:'Sample Freight LLC',freight_estimate:150,freight_final:120.01,bill_checks:[]}],
    accounting_invoices:[{id:'i',wave_business_id:US,record_status:'active',release_number:'8123-1'}],
    pl_invoice_terms:[{invoice_id:'i',customer_does_freight:false,customer_does_freight_answered:true,freight_cost_estimate:119.99}],
    vendor_bills:[{id:'a',record_status:'active',validation_status:'validated',shipment_direction:'outbound',bill_type:'shipping',
      vendor_name:'Sample Shipping',currency:'USD',release_number:'8123-1',bill_number:'A1',wave_business_id:US,total_amount:120,
      original_total_amount:140,attachment_path:'bills/original.pdf'}],
    vendor_bill_payments:[],vendor_credit_applications:[],wire_package_lines:[],wire_packages:[],
    rtm_bank_payment_links:[],rtm_bank_reconciliations:[],bank_transactions:[],bill_estimate_reviews:[],vendor_bill_lines:[],bill_extra_answers:[]
  };
}
const request = async (body = {}, status = 200) => {
  const res = await POST({ json:async () => body });
  const out = await res.json();
  assert.equal(res.status,status,JSON.stringify(out));
  return out;
};
// one comparison with the line a person sees for it
async function first() {
  const { lines } = await request(), w = compared[0];
  return w && { ...w, line: lines.find(l => l.items.some(i => i.key === w.key)) };
}
function linkedBills(warning) { return warning.line.bills.map(b => [b.id,b.number]).sort(); }
const bank = {id:'debit',posted_date:'2026-06-04',direction:'out',pending:false,wave_business_id:RTM,iso_currency:'USD',amount_abs:103};
function payment() {
  data.vendor_bill_payments = [{id:'p',bill_id:'a',voided:false,method:'wire',bank_transaction_id:'debit',amount:100,paid_date:'2026-06-03'}];
  data.vendor_credit_applications = [{id:'c',kind:'bill',bill_id:'a',amount:20,voided:false}];
  data.bank_transactions = [{...bank}];
}
async function run() {
  reset();
  assert(sameVendor('Sample Shipping','Sample LLC'));
  assert(!sameVendor('Shipping LLC','Logistics LLC'));
  const initial = await request(), warning = { ...compared[0], line: initial.lines[0] };
  assert.equal(initial.lines.length,1);
  assert.deepEqual(warning.differences.map(d => [d.kind,d.cents]),[['bill_vs_estimate',1],['bill_vs_typed',-1]]);
  assert.equal(warning.paidCents,null);
  assert.equal(warning.bills[0].originalCents,14000);
  assert.deepEqual(linkedBills(warning),[['a','A1']]);
  const order = {id:74,source:'nextrade-live',release:'8123-1'};
  assert.deepEqual(warning.line.order,order);
  assert(!JSON.stringify(initial).includes('original.pdf'));
  assert.match(differenceText(warning.differences[1]),/0\.01 less/);
  renders = { ...initial,viewer:'manager' };
  const html = renderToStaticMarkup(React.createElement(Widget,{userId:'manager',onOpen() {}}));
  for (const label of ['#facc15','SHIPPING COSTS TO CHECK · 1','8123-1','We expected','$119.99','$120.01','$120.00','$0.01 more','Say who paid the extra','See why']) assert(html.includes(label),label);
  floor = '2026-06-02'; assert.equal(await first(),undefined);
  reset(); floor = '2026-06-01';
  data.accounting_invoices[0].invoice_date = '2026-05-30';
  data.vendor_bills[0].bill_date = '2026-05-31';
  data.pl_warehouse_shipping[0].bill_checks = [{part:'freight',bills:[{id:'a'}]}];
  const scoped = await first();
  assert.equal(scoped.estimateSource,'Warehouse');
  assert.equal(scoped.billCents,null);
  assert.deepEqual(scoped.bills,[]);
  assert.deepEqual(scoped.line.bills,[]);
  assert.equal(scoped.line.billedCents,null);
  assert.match(scoped.line.sentence,/before the dates you can see/);
  reset(); viewer.excludePayroll=true;
  data.pl_warehouse_shipping[0].bill_checks = [{part:'freight',bills:[{id:'a'}]}];
  const excluded = await first();
  assert.equal(excluded.billCents,null);
  assert.deepEqual(excluded.line.bills,[]);
  fail='payroll';
  await request({},503);
  await request({action:'mark_seen',key:warning.key,fingerprint:warning.fingerprint,reason:'Reviewed'},503);
  assert.equal(data.bill_estimate_reviews.length,0);
  reset();
  floor = null; data.pl_warehouse_shipping[0].ship_date='2026-05-31'; assert.equal(await first(),undefined);
  reset(); data.pl_invoice_terms[0].customer_does_freight=true; assert.equal(await first(),undefined);
  reset(); data.pl_invoice_terms[0].customer_does_freight_answered=false; assert.equal((await first()).estimateCents,15000);
  reset(); data.accounting_invoices[0].release_number='8123-1,8123-2'; assert.equal((await first()).estimateCents,15000);
  reset(); data.pl_warehouse_shipping[0].trucker_name='Sample'; data.pl_warehouse_shipping[0].trucking_final=52;
  data.pl_invoice_terms[0]={invoice_id:'i',customer_does_freight:true,customer_does_trucking:false,customer_does_trucking_answered:true,trucking_cost_estimate:51};
  assert.equal((await first()).differences[0].cents,100);
  console.log('PASS cost estimates, customer switches, one cent over and under, date window and yellow warning');

  reset(); viewer['bills.view']=false;
  const restricted = await first();
  assert.deepEqual(restricted.line.bills,[]);
  assert.deepEqual(restricted.line.order,order);
  assert.equal(restricted.fingerprint,warning.fingerprint,'link permissions never change review evidence');
  viewer['bills.manage']=true;
  assert.deepEqual(linkedBills(await first()),[['a','A1']]);
  viewer={role:'super_admin',isSuperAdmin:true};
  assert.deepEqual(linkedBills(await first()),[['a','A1']]);
  reset(); data.vendor_bills=[];
  const unbilled = await first();
  assert.equal(unbilled.billStatus,'none');
  assert.deepEqual(unbilled.line.bills,[]);
  assert.deepEqual(unbilled.line.order,order);
  reset(); data.vendor_bills[0].validation_status='draft';
  const pending = await first();
  assert.equal(pending.billStatus,'waiting');
  assert.deepEqual(linkedBills(pending),[['a','A1']]);
  assert.deepEqual(pending.bills,[]);
  assert.equal(data.bill_estimate_reviews.length,0);
  const review = {action:'mark_seen',key:pending.key,fingerprint:pending.fingerprint,reason:'Checked tentative rate'};
  assert((await request(review)).saved);
  assert.deepEqual(data.bill_estimate_reviews[0].bill_ids,[],'navigation does not make a pending bill official');
  assert.deepEqual((await request()).lines,[]);
  data.vendor_bills[0].validation_status='validated';
  assert.notEqual((await first()).fingerprint,pending.fingerprint);
  console.log('PASS exact bill and order targets, bill permissions and separate review evidence');

  for (const patch of [{disputed:true},{record_status:'void'},{deleted_at:'today'},{currency:'CAD'},{validation_status:'draft'},
    {shipment_direction:'inbound'},{bill_type:'other_services'},{release_number:'8123-1,8123-2'},{release_number:'8812'},
    {vendor_name:'Different carrier'},{wave_business_id:RTM}]) {
    reset(); Object.assign(data.vendor_bills[0],patch);
    const w = await first();
    assert.equal(w.billCents,null,JSON.stringify(patch));
    assert(w.differences.some(d => d.kind==='typed_vs_estimate'));
    if (patch.deleted_at || patch.record_status || patch.shipment_direction || patch.bill_type ||
        patch.release_number==='8812' || patch.wave_business_id===RTM) assert.deepEqual(w.line.bills,[],JSON.stringify(patch));
  }
  reset(); doc=0;
  const missingDoc = await first();
  assert.equal(missingDoc.billStatus,'no_document');
  assert.deepEqual(linkedBills(missingDoc),[['a','A1']]);
  // v55.83-AJH (Max 24 Dec: "it doesn't go by what it's saying in this bill here"): a validated bill with no file IS compared, and the row
  // says that the file is missing. It never makes the bill "paid": that still needs the file.
  reset(); data.vendor_bills[0].attachment_path=null;
  const noFile = await first();
  assert.equal(noFile.billCents,12000);
  assert.equal(noFile.billStatus,'no_document');
  assert(noFile.differences.some(d => d.kind==='bill_vs_estimate'));
  assert.notEqual(noFile.paidStatus,'verified');
  assert.equal(noFile.paidCents,null);
  reset(); data.pl_warehouse_shipping[0].bill_checks=[{part:'freight',bills:[{id:'gone'}]}];
  const stale = await first();
  assert.equal(stale.billCents,null);
  assert.deepEqual(linkedBills(stale),[['a','A1']]);
  reset(); data.vendor_bills.push({...data.vendor_bills[0],id:'b',total_amount:10});
  data.vendor_bills.push({...data.vendor_bills[0],id:'other-lane',bill_type:'trucking'});
  const multiple = await first();
  assert.equal(multiple.billCents,13000);
  assert.deepEqual(linkedBills(multiple),[['a','A1'],['b','A1']],'distinguish same-number bills by ID and lane');
  data.vendor_bills[1].disputed=true; assert.equal((await first()).billCents,null);
  console.log('PASS stale, shared, disputed and incomplete bills never supply an official total');

  reset(); payment();
  assert.equal((await first()).paidCents,null,'payment row alone');
  data.wire_packages=[{id:'pkg',payee_kind:'vendor',status:'attached',approved_total:100,bank_fee:3,bank_transaction_id:'debit'}];
  data.wire_package_lines=[{id:'line',package_id:'pkg',payment_id:'p',bill_id:'a',amount:100,is_open:false}];
  let w=await first();
  assert.deepEqual([w.paidStatus,w.paidCents,w.creditCents],['verified',10000,2000]);
  assert(w.differences.some(d => d.kind==='cash_vs_estimate'));
  data.bank_transactions[0].pending=true; assert.equal((await first()).paidCents,null);
  data.bank_transactions[0].pending=false; data.wire_package_lines.push({...data.wire_package_lines[0],id:'extra'});
  assert.equal((await first()).paidStatus,'unmatched');
  reset(); payment(); data.vendor_bill_payments[0].bank_transaction_id='funding';
  data.bank_transactions.push({...bank,id:'funding',posted_date:'2026-06-02',third_party_payer:'RTM Capital',wave_business_id:US,amount_abs:100});
  data.rtm_bank_payment_links=[{id:'link',payment_id:'p',reconciliation_id:'rec',reversed_at:null}];
  data.rtm_bank_reconciliations=[{id:'rec',bank_transaction_id:'debit',bank_fee:3,reversed_at:null}];
  assert.equal((await first()).paidStatus,'verified');
  data.bank_transactions[0].amount_abs=102; assert.equal((await first()).paidCents,null);
  reset(); payment(); data.vendor_credit_applications[0].amount=120; data.vendor_bill_payments=[];
  w=await first(); assert.deepEqual([w.paidStatus,w.paidCents,w.creditCents],['credited',null,12000]);
  fail='wire_package_lines'; w=await first(); assert.deepEqual([w.paidStatus,w.paidCents,w.creditCents],['unavailable',null,null]);
  assert.equal(w.reviewable,false);
  await request({action:'mark_seen',key:w.key,fingerprint:w.fingerprint,reason:'Test unavailable'},409);
  console.log('PASS RTM debit and allocation proof, missing/ambiguous wires, credits apart from cash');

  reset(); const mark={action:'mark_seen',key:warning.key,fingerprint:warning.fingerprint,reason:'Extra unloading'};
  await request({...mark,reason:'   '},400); await request({...mark,reason:'x'.repeat(501)},400);
  await request({...mark,fingerprint:'stale'},409); assert.equal(data.bill_estimate_reviews.length,0);
  for (missing of ['terms','table','column','page']) {
    const result=await request();
    assert.equal(result.ready,false,missing);
    assert.equal(result.lines.length,1,missing);
    await request({...mark,fingerprint:result.lines[0].items[0].fingerprint},409);
    assert.equal(data.bill_estimate_reviews.length,0);
  }
  missing=false; assert((await request(mark)).saved); assert.deepEqual((await request()).lines,[]);
  assert.deepEqual(data.bill_estimate_reviews[0].bill_ids,['a']);
  missing='page'; assert.equal((await request()).lines.length,1); missing=false;
  assert.deepEqual((await request()).history,[]); await request(mark,409);
  data.vendor_bills[0].total_amount=121; assert.notEqual((await first()).fingerprint,mark.fingerprint);
  viewer={role:'super_admin',isSuperAdmin:true};
  const past=(await request()).history; assert.equal(past[0].reason,mark.reason); assert.equal(past[0].current,false);
  await request({feed_for:'other'},403);
  viewer={role:'manager','accounting.view':true}; await request({},403);
  viewer={role:'staff','orders.manage':true,'accounting.view':true}; await request({},403);
  accessDenied=true; await request({},401);
  console.log('PASS role and viewer isolation, mandatory reasons, review history and reopening after a change');
}
run().catch(e => { console.error(e); process.exitCode=1; }).finally(() => { global.Date=realDate; });
