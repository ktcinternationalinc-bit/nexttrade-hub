// Disposable PostgreSQL. Run from any checkout with the repository test dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
require('sucrase/register');
const { reviewNextradeCostUnits } = require('../src/lib/nextrade-invoices-server');
const { prepareNextradeInvoiceEvidence, loadNextradeInvoiceForCosts, loadNextradeInvoicesForCosts,
  NEXTRADE_EVIDENCE_BUSINESS: business } = require('../src/lib/nextrade-invoice-evidence');
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); }
catch { ({ PGlite } = createRequire(path.resolve(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite')); }
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const actor = uuid(9), staff = uuid(8), group = uuid(7);
const company = 'NEXTRADE_BOOKS';
const readSql = file => fs.readFileSync(path.join(__dirname, '..', 'sql', file + '.sql'), 'utf8');

async function setup(db) {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema hub_private;
    create function hub_private.bill_is_payroll(uuid) returns boolean language sql as 'select false';
    create table public.users (id uuid primary key, role text);
    create table public.hub_audit_log(actor_id uuid,action text,entity text,entity_id text,details jsonb);
    create table public.pl_product_groups (id uuid primary key, active boolean);
    create table public.vendor_bills (id uuid primary key, vendor_name text, bill_number text, bill_date date,
      currency text, release_number text, record_status text, disputed boolean, wave_business_id text);
    create table public.vendor_bill_lines (id uuid primary key, bill_id uuid, line_kind text, description text,
      qty numeric, unit text, amount numeric, cost_amount numeric);
    grant usage on schema public, hub_private to service_role;
    grant select,insert on public.hub_audit_log to service_role;
    grant select on public.users,public.pl_product_groups,public.vendor_bills,public.vendor_bill_lines to service_role;
  `);
  for (const name of ['nextrade-sales-invoices','nextrade-invoice-evidence','nextrade-cost-mapping',
    'nextrade-exact-cost-matches','nextrade-cost-unit-amendments','nextrade-cost-unit-amendments']) await db.exec(readSql(name));
  await db.query("insert into public.users values ($1,'super_admin'),($2,'staff')", [actor,staff]);
  await db.query('insert into public.pl_product_groups values ($1,true)', [group]);
}

async function seedInvoice(db, invoice, observed) {
  await db.query(`insert into public.nextrade_sales_invoices(id,company_id,source_business_id,source_key,source_hash,invoice_number,
    invoice_date,customer,currency,status,subtotal,tax,total,line_items,source_file,included,revision,created_by,updated_by)
    select id,company_id,source_business_id,source_key,source_hash,invoice_number,invoice_date,customer,currency,status,
      subtotal,tax,total,line_items,'fixture.csv',included,revision,$2,$2
    from jsonb_populate_record(null::public.nextrade_sales_invoices,$1::jsonb)`, [JSON.stringify(invoice), actor]);
  const payload = prepareNextradeInvoiceEvidence(invoice, observed, { actor });
  return (await db.query('select public.hub_record_nextrade_invoice_evidence($1) as result', [JSON.stringify(payload)])).rows[0].result.row;
}

// Run the loaders against the real Postgres tables and the computed fields
// declared in their PostgREST select. All filters, sorting and paging run in SQL.
function client(db, onRead) {
  const relations = { nextrade_sales_invoices: 'nextrade_invoice_cost_unit_ids', nextrade_invoice_evidence: 'nextrade_cost_unit_projection', nextrade_cost_matches: null };
  return { from(table) {
    assert(Object.hasOwn(relations,table));
    const where = [], params = [], order = [];
    let computed = false;
    async function read(start, end) {
      if (onRead) await onRead(table);
      const extra = computed ? ',public.' + relations[table] + '(r) as ' + relations[table] : '';
      const statement = 'select to_jsonb(result) as value from (select r.*' + extra + ' from public.' + table +
        ' r where ' + where.join(' and ') + (order.length ? ' order by ' + order.join(',') : '') +
        ' limit ' + (end-start+1) + ' offset ' + start + ') result';
      return (await db.query(statement,params)).rows.map(row=>row.value);
    }
    const q = {
      select(columns) { computed = columns.split(',').includes(relations[table]); return q; },
      eq(k,v) { params.push(v); where.push(k+'=$'+params.length); return q; },
      gte(k,v) { params.push(v); where.push(k+'>=$'+params.length); return q; },
      in(k,v) { params.push(v); where.push(k+'=any($'+params.length+')'); return q; },
      order(k) { order.push(k); return q; },
      async maybeSingle() { return { data:(await read(0,1))[0] ?? null }; },
      async range(start,end) { return { data:await read(start,end) }; }
    };
    return q;
  }};
}

function fixture(n) {
  const number = '1001-90' + n, qty = 10 + n;
  const rows = [['AFOT\nSynthetic obsolete leather',qty,2,qty*2],['OTHER',1,3,3]];
  const invoice = { id:uuid(100+n),company_id:company,source_business_id:business,source_key:'wave:'+business+':invoice:'+number,
    source_hash:n.toString(16).repeat(64),invoice_number:number,invoice_date:'2026-06-10',customer:'Fixture',currency:'USD',
    subtotal:qty*2+3,tax:0,total:qty*2+3,status:'SENT',included:true,revision:2,
    line_items:[{description:'Journal',amount:qty*2+3,quantity:null,unit_price:null}] };
  const observed = { ...invoice,source_kind:'wave_rendered_table',observed_date:'2026-06-10',
    observed_url:'https://next.waveapps.com/'+business+'/invoices/wave-'+n+'/view',
    original_table:{ invoice_number:number,wave_invoice_id:'wave-'+n,columns:['description','quantity','unit_price','amount'],rows },
    lines:rows.map(([description,quantity,unit_price,amount])=>({description,quantity,unit_price,amount,line_kind:'product',unit:'lb',
      unit_provenance:{kind:'user_confirmation',actor_id:actor,confirmed_date:'2026-06-10',reference:'Fixture initial confirmation',statement:'Pounds'} })) };
  return {invoice,observed};
}

async function main() {
  const db = new PGlite();
  try {
    await setup(db);
    const rows = [];
    for (let n=1;n<=5;n++) {
      const source = fixture(n);
      const evidence = await seedInvoice(db,source.invoice,source.observed);
      rows.push({ ...source,evidence });
    }
    const invoices = rows.map(row=>row.invoice);
    const requests = rows.map(({invoice,evidence})=>({
      invoice_id:invoice.id,invoice_number:invoice.invoice_number,invoice_revision:invoice.revision,source_hash:invoice.source_hash,
      evidence_id:evidence.id,original_evidence_hash:evidence.evidence_hash,line_position:1,product_code:'AFOT',old_unit:'lb',new_unit:'yd',
      quantity:evidence.lines[0].quantity,selling_price_usd:evidence.lines[0].unit_price,line_sales_usd:evidence.lines[0].amount,
      source:{kind:'user_confirmation',confirmed_date:'2026-06-11',statement:'Canadian obsolete leather was sold by the yard.',reference:'Fixture owner approval'}
    }));
    const query = async (sql,params=[]) => (await db.query(sql,params)).rows;
    const amend = async (changes,user=actor,floor=null) => (await query('select public.hub_amend_nextrade_cost_units($1,$2,$3) as r',
      [JSON.stringify(changes),user,floor]))[0].r;
    const map = async unit => (await query('select public.hub_set_nextrade_cost_mapping($1) as r',[JSON.stringify({
      actor,company_id:company,from:'2026-06-01',to:'2026-06-30',product_code:'AFOT',unit,group_id:group,revision:0,floor:null })]))[0].r.row;
    const match = async (i,pos,billLine) => (await query('select public.hub_set_nextrade_cost_match($1) as r',[JSON.stringify({
      actor,invoice_id:invoices[i].id,source_hash:invoices[i].source_hash,line_position:pos,bill_line_id:billLine,quantity:1 })]))[0].r;
    const originals = () => query('select to_jsonb(e) as row from public.nextrade_invoice_evidence e order by e.id');
    const headers = () => query('select to_jsonb(i) as row from public.nextrade_sales_invoices i order by i.id');
    const storedBefore = await originals(), headersBefore = await headers();
    await db.query("insert into public.vendor_bills values ($1,'Fixture','A','2026-06-01','USD',null,'active',false,null)",[uuid(20)]);
    await db.query("insert into public.vendor_bill_lines values ($1,$3,'item','Cambridge roll (LBS)',100,'lb',100,100),($2,$3,'item','Cambridge roll (YDS)',100,'yd',125,125)",[uuid(21),uuid(22),uuid(20)]);
    await db.exec('set role service_role');
    await assert.rejects(map('yd'),/NT_MAPPING_EVIDENCE/);
    await assert.rejects(match(0,1,uuid(22)),/NT_MATCH_UNIT/);
    const protectedMatch = await match(2,1,uuid(21));
    const siblingMatch = await match(0,2,uuid(21));
    await assert.rejects(amend([requests[0],requests[2]]),/NT_UNIT_ACTIVE_MATCH/);
    const count = () => query('select count(*)::int as n from public.nextrade_cost_unit_amendments').then(data=>data[0].n);
    assert.equal(await count(),0);
    for (const change of [{source_hash:'f'.repeat(64)},{original_evidence_hash:'f'.repeat(64)},{invoice_revision:3},
      {evidence_id:rows[4].evidence.id},{quantity:999},{selling_price_usd:'5'},{line_sales_usd:1},{line_position:2},
      {old_unit:'lm'},{product_code:'OTHER'},{invoice_number:'wrong'}]) {
      await assert.rejects(amend([requests[0],{...requests[1],...change}]),/NT_UNIT_STALE/);
      assert.equal(await count(),0);
    }
    await assert.rejects(amend([requests[0],requests[0]]),/NT_UNIT_DUPLICATE/);
    await assert.rejects(amend([requests[0]],staff),/NT_UNIT_FORBIDDEN/);
    await assert.rejects(amend([requests[0]],actor,'2026-07-01'),/NT_UNIT_SCOPE/);
    assert.equal(await count(),0);
    const api = client(db);
    const before = await loadNextradeInvoicesForCosts(api,invoices);
    const review = amendments => reviewNextradeCostUnits(api,amendments,null);
    const batch = requests.slice(0,2);
    const seen = await review(batch);
    assert.deepEqual(seen.rows.map(r=>[r.captured_unit,r.effective_unit,r.proposed_unit,r.already_recorded]),[['lb','lb','yd',false],['lb','lb','yd',false]]);
    assert.deepEqual(seen.rows.map(r=>r.amount),[22,24]);
    assert.deepEqual(seen.rows.map(r=>r.customer),['Fixture','Fixture']);
    await assert.rejects(review([requests[2]]),/active supplier allocation/);
    await assert.rejects(review([batch[0],batch[0]]),/same invoice line twice/);
    await assert.rejects(review([batch[0],{...batch[1],line_sales_usd:'24.0000000000000001'}]),/differs from/);
    await assert.rejects(review([batch[0],{...batch[1],original_evidence_hash:'e'.repeat(64)}]),/differs from/);
    await assert.rejects(review([{...batch[0],old_unit:'yards'}]),/identifiers, units/);
    await assert.rejects(reviewNextradeCostUnits(api,batch,'2026-07-01'),/permitted history/);
    assert.equal(await count(),0);
    const saved = await amend(requests.slice(0,2));
    assert.equal(saved.inserted,2); assert.equal(new Set(saved.amendment_ids).size,2);
    const rechecked = await review(batch);
    assert.deepEqual(rechecked.rows.map(r=>[r.captured_unit,r.effective_unit,r.already_recorded]),[['lb','yd',true],['lb','yd',true]]);
    await assert.rejects(review([{...batch[1],source:{...batch[1].source,reference:'Another confirmation'}}]),/different unit confirmation/);
    const after = await loadNextradeInvoicesForCosts(api,invoices);
    for (const [i,row] of after.invoices.entries()) {
      const single = await loadNextradeInvoiceForCosts(api,invoices[i]);
      assert.equal(single.applied,true,single.reason);
      assert.deepEqual(single.invoice.line_items,row.line_items);
      assert.equal(row.line_items[0].unit,i<2?'yd':'lb');
      assert.deepEqual(row.line_items[1],before.invoices[i].line_items[1]);
      if (i<2) {
        assert.equal(row.original_invoice_evidence.evidence_hash,rows[i].evidence.evidence_hash);
        assert.deepEqual(row.original_invoice_evidence.cost_unit_amendment_ids,[saved.amendment_ids[i]]);
        assert.equal(row.line_items[0].unit_provenance.reference,requests[i].source.reference);
        assert.equal(row.line_items[0].amount,before.invoices[i].line_items[0].amount);
      } else assert.deepEqual(row,before.invoices[i]);
    }
    assert.equal((await map('yd')).unit,'yd'); assert.equal((await map('lb')).unit,'lb');
    await assert.rejects(match(0,1,uuid(21)),/NT_MATCH_UNIT/);
    assert.equal((await match(0,1,uuid(22))).unit,'yd');
    assert.deepEqual(await amend(requests.slice(0,2)),{inserted:0,amendment_ids:saved.amendment_ids});
    assert.equal((await query("select count(*)::int as n from public.hub_audit_log where action='nextrade_cost_unit_amended'"))[0].n,2);
    await assert.rejects(amend([{...requests[0],new_unit:'lm'}]),/NT_UNIT_CONFLICT/);
    for (const match of [protectedMatch,siblingMatch]) assert.deepEqual(
      (await query('select to_jsonb(m) as row from public.nextrade_cost_matches m where id=$1',[match.id]))[0].row,match);
    assert.deepEqual(await originals(),storedBefore); assert.deepEqual(await headers(),headersBefore);
    // Commit a different line's amendment after the evidence page, before final headers.
    let reads = 0;
    const changing = client(db,async table=>{
      if (table==='nextrade_sales_invoices' && ++reads===2) await amend([requests[3]]);
    });
    await assert.rejects(loadNextradeInvoicesForCosts(changing,invoices),/NT_EVIDENCE_STALE_SNAPSHOT/);
    let changed = false;
    const singleChanging = client(db,async table=>{
      if (table==='nextrade_invoice_evidence' && !changed) { changed=true; await amend([requests[4]]); }
    });
    assert.equal((await loadNextradeInvoiceForCosts(singleChanging,invoices[4])).reason,'NT_EVIDENCE_STALE_SNAPSHOT');
    await db.exec('reset role');
    for (const verb of ['delete from','truncate']) await assert.rejects(db.exec(verb+' public.nextrade_cost_unit_amendments'),/NT_UNIT_IMMUTABLE/);
    await assert.rejects(db.exec('update public.nextrade_cost_unit_amendments set new_unit=new_unit'),/NT_UNIT_IMMUTABLE/);
    for (const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      await assert.rejects(amend([requests[0]]),/permission denied/);
      await assert.rejects(query('select * from public.nextrade_cost_unit_amendments'),/permission denied/);
      await db.exec('reset role');
    }
    await db.query('update public.nextrade_sales_invoices set source_hash=$1,revision=3 where id=$2',['e'.repeat(64),invoices[0].id]);
    const fresh = {...invoices[0],source_hash:'e'.repeat(64),revision:3};
    assert.equal((await loadNextradeInvoiceForCosts(api,fresh)).reason,'NT_EVIDENCE_UNAVAILABLE');
    assert.equal((await loadNextradeInvoiceForCosts(api,invoices[0])).reason,'NT_EVIDENCE_STALE_SNAPSHOT');
    console.log('PASS: both readers, atomic source pins, retry, existing allocations, mapping and exact units, mixed-snapshot refusal, source replacement, append-only audit and access.');
  } finally { await db.close(); }
}
if (require.main === module) main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports = { setup, seedInvoice, client };
