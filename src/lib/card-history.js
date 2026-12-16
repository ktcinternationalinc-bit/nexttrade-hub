import { randomUUID } from 'node:crypto';
import { mapPlaidTransaction } from './bank-ingest';
import { readOverlap } from './bank-overlap-server';

const cardTypes = ['credit card','charge card','business credit card'];
const minute = 60000;
const norm = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g,'');
const day = d => d.toISOString().slice(0,10);
function fail(state) { throw Object.assign(new Error(state), { historyState:state }); }
function checked(res) {
  if (res.error || res.data == null) fail('database_retry');
  return res.data;
}
export function historyWindow(now) {
  const end = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(now);
  // Plaid limits initial collection to 730 days, but retains older entries on long-lived links.
  return { start:'1900-01-01', end, twoYears:day(new Date(Date.parse(end+'T12:00:00Z') - 730*86400000)) };
}

// Pick one current link per company/account. Never use archived links to contact Plaid.
export function cardGroups(accounts, connections, kind='credit') {
  const deposit = kind==='depository';
  const links = new Map(connections.map(c => [c.id,c]));
  const groups = new Map();
  for (const a of accounts) {
    const link = links.get(a.connection_id);
    if (!link || a.type!==kind || (!deposit && !cardTypes.includes(a.subtype))) continue;
    if (!['active','manual'].includes(link.status) && !(deposit && link.status==='archived')) continue;
    const company = a.wave_business_id || (link.status==='manual' || link.status==='archived' ? link.wave_business_id : null);
    if (!company || a.excluded_wave_business_id===company) continue;
    const bank = norm(link.institution_name);
    const key = JSON.stringify([company,bank,a.mask||a.id,a.iso_currency||'USD',deposit?a.subtype:'']);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push({a,link,company});
  }
  const cards = [];
  for (const items of groups.values()) {
    const live = items.filter(x=>x.link.status==='active' && x.link.wave_business_id)
      .sort((x,y)=> String(y.link.created_at).localeCompare(String(x.link.created_at)));
    const primary = live[0] || (deposit && items.find(i=>i.link.status==='manual'));
    if (!primary) continue;
    const ambiguous = !primary.a.mask || !primary.link.institution_name ||
      new Set(live.map(x=>x.link.id)).size !== live.length ||
      new Set(live.map(x=>x.link.institution_id).filter(Boolean)).size>1;
    // An old connection with a different assignment is a warning source only.
    // It can never satisfy the selected company's ledger.
    const foreign = deposit && live.length ? accounts.filter(a=>{
      const other=links.get(a.connection_id);
      return other?.status==='archived' && a.type===kind && a.mask===primary.a.mask &&
        a.subtype===primary.a.subtype && other.institution_id && other.institution_id===primary.link.institution_id &&
        (a.wave_business_id||other.wave_business_id)!==primary.company;
    }).map(a=>a.plaid_account_id) : [];
    cards.push({...primary, ambiguous, ids:items.map(x=>x.a.plaid_account_id),foreign});
  }
  return cards;
}

export async function getPages(call, account, range) {
  const byId = new Map();
  let total;
  do {
    const result = await call('/transactions/get', { start_date:range.start, end_date:range.end,
      options:{account_ids:[account.plaid_account_id],count:500,offset:byId.size} });
    const source = result.accounts?.find(x=>x.account_id===account.plaid_account_id);
    if (!source || source.type!==account.type || source.mask!==account.mask ||
        (source.subtype && source.subtype!==account.subtype)) fail('check_card');
    if (!Number.isInteger(result.total_transactions) || result.total_transactions<0 ||
        (total!=null && total!==result.total_transactions) || !Array.isArray(result.transactions)) fail('retry_pages');
    total = result.total_transactions;
    if ((!result.transactions.length && byId.size<total) || total>50000) fail('retry_pages');
    for (const t of result.transactions) {
      if (t.account_id!==account.plaid_account_id || !t.transaction_id || typeof t.pending!=='boolean' ||
          !Number.isFinite(t.amount) || !/^\d{4}-\d{2}-\d{2}$/.test(t.date) ||
          t.date<range.start || t.date>range.end || byId.has(t.transaction_id)) fail('retry_pages');
      byId.set(t.transaction_id,t);
    }
    if (byId.size>total) fail('retry_pages');
  } while (byId.size<total);
  return Array.from(byId.values());
}

const keyOf = t=> [t.wave_business_id,t.posted_date||t.date,t.direction,Math.round(Number(t.amount_abs)*100),t.iso_currency||'USD'].join('|');
function overlapKey(t) {
  const descr=norm(t.check_number || t.name || t.merchant_name).slice(0,80);
  return descr && keyOf({...t,wave_business_id:''})+'|'+descr;
}

// Count distinct posted lines in each date/amount group. A same-day repeat is real
// when the bank supplies two IDs, so only consume as many slots as already exist.
export function planHistory(incoming,stored,company) {
  const byId = new Map(stored.map(t=>[t.plaid_transaction_id,t]));
  const slots = new Map(), pending = new Set();
  for (const t of stored) {
    if (t.wave_business_id!==company || t.review_status==='duplicate') continue;
    if (t.pending) { pending.add(t.plaid_transaction_id); continue; }
    const k = keyOf(t);
    slots.set(k,(slots.get(k)||0)+1);
  }
  let matched=0, held=0, crossHeld=0;
  const otherCompany = new Set(stored.filter(t=>t.wave_business_id && t.wave_business_id!==company &&
    !t.pending && t.review_status!=='duplicate').map(overlapKey).filter(Boolean));
  const insert=[];
  for (const t of incoming) {
    const old=byId.get(t.plaid_transaction_id);
    if (!old) continue;
    if (old.review_status==='duplicate') continue;
    if (old.wave_business_id!==company || old.pending || keyOf(old)!==keyOf(t)) {held++;continue;}
    const k=keyOf(t);
    slots.set(k,Math.max(0,(slots.get(k)||0)-1));
    matched++;
  }
  for (const t of incoming) {
    const old=byId.get(t.plaid_transaction_id);
    if (old && old.review_status!=='duplicate') continue;
    const k=keyOf(t);
    if (slots.get(k)>0) { slots.set(k,slots.get(k)-1);matched++;continue; }
    if (old) {held++;continue;}
    if (otherCompany.has(overlapKey(t))) {held++;crossHeld++;continue;}
    if (t.pending_transaction_id && pending.has(t.pending_transaction_id)) {held++;continue;}
    insert.push(t);
  }
  return {insert,matched,held,crossHeld};
}

async function plaid(conn,path,params) {
  const env=process.env.PLAID_ENV || 'sandbox';
  if (!['production','development','sandbox'].includes(env)) fail('configuration');
  const response=await fetch('https://'+env+'.plaid.com'+path,{
    method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
    signal:AbortSignal.timeout(20000),
    body:JSON.stringify({...params,client_id:process.env.PLAID_CLIENT_ID,secret:process.env.PLAID_SECRET,access_token:conn.access_token})
  });
  const data=await response.json();
  if (data.error_code==='PRODUCT_NOT_READY') fail('preparing');
  if (data.error_code==='ITEM_LOGIN_REQUIRED') fail('reconnect');
  if (data.error_code==='INVALID_ACCOUNT_ID') fail('check_card');
  if (!response.ok || data.error_code) fail('provider_retry');
  return data;
}

async function loadStored(db,card,range) {
  return readOverlap(()=>db.from('bank_transactions')
    .select('id,plaid_transaction_id,account_id,wave_business_id,posted_date,date,amount_abs,direction,iso_currency,pending,review_status,name,merchant_name,check_number',{count:'exact'})
    .in('account_id',card.ids.concat(card.foreign))
    .or('and(posted_date.gte.'+range.start+',posted_date.lte.'+range.end+'),and(posted_date.is.null,date.gte.'+range.start+',date.lte.'+range.end+')'));
}

async function runCard(db,card,range,force) {
  const {a,company,link}=card, run=randomUUID();
  if (!checked(await db.rpc('claim_card_history',{p_id:a.id,p_company:company,p_run:run,p_force:force}))) return null;
  const detail={window_start:range.start,window_end:range.end,oldest_posted:null,newest_posted:null,
    fetched:null,posted:null,matched:null,held:null,added:0,months:null,provider_state:null};
  try {
    if (card.ambiguous) fail('check_card');
    const conn=checked(await db.from('bank_connections').select('id,institution_name,business_id,wave_business_id,access_token,status').eq('id',link.id).single());
    if (conn.status!=='active' || !conn.access_token || conn.wave_business_id!==link.wave_business_id) fail('check_card');
    const call=(path,params)=>plaid(conn,path,params);
    // Query readiness without persisting or advancing the regular sync cursor.
    try {
      const check=await call('/transactions/sync',{count:1});
      detail.provider_state=check.transactions_update_status||'UNKNOWN';
    } catch(e) {
      if (['reconnect','preparing'].includes(e.historyState)) throw e;
      detail.provider_state='UNKNOWN';
    }
    if (['INITIAL_UPDATE_COMPLETE','NOT_READY'].includes(detail.provider_state)) fail('preparing');
    const fetched=await getPages(call,a,range);
    const id=a.plaid_account_id;
    const rows=fetched.filter(t=>!t.pending).map(t=>mapPlaidTransaction(t,conn,{[id]:a},{[id]:company}));
    const days=rows.map(r=>r.date).sort();
    Object.assign(detail,{fetched:fetched.length,posted:rows.length,oldest_posted:days[0]||null,
      newest_posted:days[days.length-1]||null,months:new Set(days.map(d=>d.slice(0,7))).size});
    const plan=planHistory(rows,await loadStored(db,card,range),company);
    detail.matched=plan.matched;detail.held=plan.held;
    for (let i=0;i<plan.insert.length;i+=150) {
      const operation=a.type==='depository'?'insert_deposit_history':'insert_card_history';
      const n=checked(await db.rpc(operation,{p_id:a.id,p_run:run,p_rows:plan.insert.slice(i,i+150)}));
      detail.added+=n;
    }
    const verify=planHistory(rows,await loadStored(db,card,range),company);
    detail.held=verify.held+verify.insert.length;
    if(a.type==='depository') detail.cross_company_held=verify.crossHeld;
    if (detail.held) fail('review');
    const limited=!days.length || Date.parse(days[0])-Date.parse(range.twoYears)>31*86400000;
    detail.state=detail.provider_state!=='HISTORICAL_UPDATE_COMPLETE' ? 'unconfirmed' : limited ? 'available_only' : 'verified';
  } catch(e) { detail.state=e.historyState || 'retry'; }
  const delay={verified:43200,available_only:1440,review:720,reconnect:720,check_card:720,unconfirmed:120,preparing:5}[detail.state]||30;
  detail.checked_at=new Date().toISOString();
  detail.retry_at=new Date(Date.now()+delay*minute).toISOString();
  checked(await db.from('plaid_card_history').update(detail).eq('id',a.id).eq('run_id',run).select('id').single());
  return detail;
}

export async function cardHistory(db,mode,kind='credit') {
  const deposit=kind==='depository';
  const accounts=await readOverlap(()=>db.from('plaid_accounts')
    .select('id,plaid_account_id,connection_id,mask,type,subtype,wave_business_id,excluded_wave_business_id,iso_currency',{count:'exact'}).eq('type',kind));
  const connections=await readOverlap(()=>db.from('bank_connections')
    .select('id,created_at,status,institution_id,institution_name,wave_business_id',{count:'exact'}).in('status',deposit?['active','manual','archived']:['active','manual']));
  const cards=cardGroups(accounts,connections,kind);
  const prev=await readOverlap(()=>db.from('plaid_card_history').select('*',{count:'exact'}));
  const range=historyWindow(new Date());
  const result=[];
  const queue=cards.map(card=>({card,prior:prev.find(r=>r.id===card.a.id&&r.company===card.company)}))
    .sort((x,y)=>String(x.prior?.checked_at||'').localeCompare(String(y.prior?.checked_at||'')));
  async function worker(){
    while(queue.length){
      const {card,prior}=queue.shift();
      let d=prior;
      if (card.link.status==='manual') {
        if(mode==='cron') continue;
        d={state:'manual'};
      } else if(mode==='manual'||(mode==='cron'&&(!prior||Date.parse(prior.retry_at)<=Date.now()))){
        try {d=await runCard(db,card,range,mode==='manual')||prior;}
        catch {d={state:'database_retry'};}
      }
      let ledger={};
      if (deposit && mode!=='cron') {
        const saved=await loadStored(db,{...card,foreign:[]},range);
        const days=saved.filter(t=>t.wave_business_id===card.company&&!t.pending&&t.review_status!=='duplicate')
          .map(t=>t.posted_date||t.date).sort();
        ledger={hubFirst:days[0]||null,hubLast:days[days.length-1]||null,hubCount:days.length,
          subtype:card.a.subtype,crossHeld:d?.cross_company_held||0};
      }
      result.push({bank:card.link.institution_name,mask:card.a.mask,company:card.company,state:d?.state||'scheduled',
        ...ledger,
        checked:d?.checked_at,provider:d?.provider_state,matched:d?.matched,
        oldest:d?.oldest_posted,newest:d?.newest_posted,months:d?.months,posted:d?.posted,added:d?.added,held:d?.held});
    }
  }
  await Promise.all([worker(),worker()]);
  return result.sort((a,b)=>(a.bank+a.mask).localeCompare(b.bank+b.mask));
}
