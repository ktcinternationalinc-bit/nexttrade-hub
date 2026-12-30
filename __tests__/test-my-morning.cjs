// v55.83-AMQ — THE ONE ALERT OF THE MORNING and the 24-hour order queue alert, through the real 10-minute job. Max 30 Dec 2026: "there should be an alert for all
// your open issues, a reminder, and then listed on one alert"; "build it and put it live for everyone ... it starts today at the time it's built, and it's sent to
// everyone"; "two separate lists: the new ones that were entered yesterday and the old ones that have still yet to be validated"; "there should be an alert if
// something's loading within 24 hours and there is no order queue".
// Invented people only. Run: node __tests__/test-my-morning.cjs
const fs=require('node:fs'), path=require('node:path');
const D=require('./helpers/hub-day.cjs'); const {hub,at,rule,alert,fact,bill,inv,opened,et,iso,BOSS,DANA,SAM,LEE,KIM,REX,PAT}=D;
const W=require('../src/lib/alert-watch-server'), M=require('../src/lib/my-morning-server'), S=require('../src/lib/one-list-server'), OL=require('../src/lib/open-lists-server'), SP=require('../src/lib/server-permissions'), O=require('../src/lib/own-alerts'), OS=require('../src/lib/own-alerts-server'), P=require('../src/lib/phone-alerts');
const ROOT=path.join(__dirname,'..'), rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');
let pass=0, fail=0; const check=(name,ok,info)=>{ if(ok) { pass++; console.log('  ✓ '+name); } else { fail++; console.log('  ✗ '+name+(info!==undefined ? '   → '+JSON.stringify(info).slice(0,1200) : '')); } };
const who=l=>l.map(p=>p.to).sort().join(), mine=l=>l.filter(p=>p.url==='/?list=mine');
let tick=0; const tk=(to,due,more={})=>({id:D.id(),ticket_number:'TKT-'+(100+ ++tick),title:'Call the trucker',status:'Open',priority:'medium',assigned_to:to,created_by:BOSS,due_date:due,is_private:false,created_at:iso(et('2026-12-01','10:00')),...more});
const run=async(db,date,clock)=>{ S.forgetKept(); return at(db,date,clock,W); };
// everybody has the Hub on the phone and on the computer, so "alerts are not on yet" is nobody's
const ready=(more={})=>{ const db=hub(more); db.t.hub_push_subscriptions.push(...db.t.hub_push_subscriptions.map(s=>({...s,id:s.id+'-pc',device_label:'Windows',endpoint:s.endpoint+'-pc'}))); return db; };
const phonesOnly=l=>l.filter(p=>!/-pc$/.test(p.to));

(async()=>{
  console.log('1. Eight in the morning');
  let db=ready({tickets:[tk(DANA,'2026-12-19'),tk(DANA,'2026-12-23'),tk(DANA,'2026-12-24'),tk(SAM,'2026-12-20'),tk(SAM,'2026-12-18',{status:'Closed'})],vendor_bills:[bill(),bill(),bill({created_at:iso(et('2026-11-05','15:00'))}),bill({created_at:iso(et('2026-06-09','15:00'))}),bill({validation_status:'validated'}),bill({created_at:iso(et('2026-10-05','15:00')),disputed:true})],invoices:[inv()]});
  let r=await run(db,'2026-12-23','07:50'); check('nothing before 8 New York',!r.rung.length,r.rung.map(p=>p.title));
  r=await run(db,'2026-12-23','08:05'); let l=phonesOnly(r.rung); check('one alert each for the people with something open, and no other alert beside it',who(l)==='Dana,Kim,Pat,Sam' && l.every(p=>p.url==='/?list=mine') && r.out.mine===4,l.map(p=>p.to+' '+p.title+' '+p.url));
  const say=n=>l.find(p=>p.to===n)||{}; check('Dana: three tickets, one of them due tomorrow',say('Dana').title==='KTC Hub · You have 3 open items' && /^3 tickets\./.test(say('Dana').body),say('Dana'));
  check('Kim, who validates bills: the new ones and the old ones apart, in ONE alert; no paid, validated or disputed one',say('Kim').title==='KTC Hub · You have 2 open items' && /2 new bills\. Also: 2 old bills not validated\./.test(say('Kim').body),say('Kim'));
  check('Pat, who has the Egypt side: only that',/Egypt invoice/.test(say('Pat').title+say('Pat').body) && !/bill/i.test(say('Pat').body),say('Pat'));
  check('no vendor, customer, title or amount on any phone',!/Example Haulers|Blue Buyer|trucker|450|TEST/.test(JSON.stringify(l)));
  check('Arabic beside the English on each',l.every(p=>/[\u0600-\u06ff]/.test(p.body)));
  r=await run(db,'2026-12-23','08:15'); check('ten minutes later: not again',!r.rung.length,r.rung.map(p=>p.title)); check('and nobody hears about late tickets, bills or invoices in a second alert',r.out.mine===undefined);
  r=await run(db,'2026-12-24','08:05'); l=phonesOnly(r.rung); check('the next morning everything that is still open comes again; the bills of the day before are old ones now',who(mine(l))==='Dana,Kim,Pat,Sam' && /4 old bills not validated/.test(say('Kim').title+say('Kim').body),say('Kim'));
  check('it was held up: until noon, not later',(await (async()=>{ const d=ready({tickets:[tk(DANA,'2026-12-19')]}); const a=await run(d,'2026-12-23','12:10'); const b=await run(d,'2026-12-24','11:50'); return !mine(a.rung).length && who(phonesOnly(mine(b.rung)))==='Dana'; })()));
  db=ready({tickets:[tk(DANA,'2026-12-19'),tk(SAM,'2026-12-27')]}); r=await run(db,'2026-12-27','08:05'); check('on a Sunday only what belongs to that day',who(phonesOnly(r.rung))==='Sam',r.rung.map(p=>p.to+p.title));
  db=ready(); r=await run(db,'2026-12-23','08:05'); check('nothing is open: no alert',!r.rung.length,r.rung.map(p=>p.title)); db.t.tickets.push(tk(DANA,'2026-12-19')); r=await run(db,'2026-12-23','09:15'); check('nothing was open at 8 and something comes in later that morning: no alert of the list on top of its own',!r.rung.length && db.wrong.length===0,r.rung.map(p=>p.title));
  db=ready({tickets:[tk(DANA,'2026-12-19')]}); const both=await Promise.all([run(db,'2026-12-23','08:05'),run(db,'2026-12-23','08:05')]); check('two jobs in the same moment: once',db.t.hub_alert_marks.filter(m=>/^mine:/.test(m.mark) && m.people.length).length===1,db.t.hub_alert_marks);
  db=ready({tickets:[tk(DANA,'2026-12-19')]}); db.broken=['tickets']; r=await run(db,'2026-12-23','08:05'); check('something cannot be read: it waits ten minutes',!mine(r.rung).length); db.broken=[]; r=await run(db,'2026-12-23','08:15'); check('and rings then',who(phonesOnly(mine(r.rung)))==='Dana'); 
  db=ready({tickets:[tk(DANA,'2026-12-19')]}); rule(db,'my_items',{is_on:false}); r=await run(db,'2026-12-23','08:05'); l=phonesOnly(r.rung); check('switched OFF in Alerts & messages: the separate daily alerts of before come back',!mine(l).length && l.some(p=>/tickets=late/.test(p.url)),l.map(p=>p.url));

  console.log('\n2. The first day: everybody once');
  check('the first day is the day of this version',/^2026-12-3[01]$|^2027-01-0\d$/.test(M.START_DAY),M.START_DAY);
  const start=M.START_DAY; db=ready({tickets:[tk(DANA,start)]}); r=await run(db,start,'13:20'); l=phonesOnly(mine(r.rung)); check('it goes to everybody of the team the moment it is live, also in the afternoon, also with nothing open; not to who has left',who(l)==='Boss,Dana,Kim,Lee,Pat,Rex,Sam',who(l));
  check('it says that this is new',/New from today/.test(say('Dana').body) && say('Sam').title==='KTC Hub · Your new morning list starts today',[say('Dana'),say('Sam')]);
  r=await run(db,start,'13:30'); check('once',!mine(r.rung).length); r=await run(ready(),start,'20:10'); check('not at night',!r.rung.length);
  const next=new Date(Date.parse(start+'T12:00:00Z')+86400000).toISOString().slice(0,10); r=await run(ready(),next,'13:20'); check('the day after: only at 8 AM again',!mine(r.rung).length);

  console.log('\n3. Nobody looked at the list for 2 hours');
  db=ready({tickets:[tk(DANA,'2026-12-19'),tk(SAM,'2026-12-19')]}); rule(db,'tickets_late',{next_people:[LEE]}); await run(db,'2026-12-23','08:05'); db.t.hub_loop_events.push({id:9001,at:iso(et('2026-12-23','08:40')),kind:'list_shown',subject:'LIST:'+SAM,person_id:SAM,actor_id:SAM,data:{n:1}});
  r=await run(db,'2026-12-23','10:15'); l=phonesOnly(r.rung); check('the next person hears about Dana\'s late tickets; Sam had the list on the screen',l.length===1 && l[0].to==='Lee' && /Dana/.test(l[0].title) && l[0].url.includes('of='+DANA),l); r=await run(db,'2026-12-23','10:25'); check('once',!r.rung.length,r.rung.map(p=>p.title));
  db=ready(); alert(db,{when:'shipped',not:'boxes',hours:24,pass:2,words:'blue words'},{people:[DANA,SAM],next:[LEE],since:et('2026-12-20','09:00')}); D.shipped(db,101,'2026-12-14',2); r=await run(db,'2026-12-23','08:05'); l=phonesOnly(r.rung); check('an own alert of the owner: its orders stand in the list, no list of its own rings',who(l)==='Dana,Sam' && l.every(p=>p.url==='/?list=mine'),l.map(p=>p.to+p.url));
  r=await run(db,'2026-12-23','10:15'); l=phonesOnly(r.rung); check('nobody looked for 2 hours: the next person of that alert hears it',who(l)==='Lee' && /list=own_boxes1/.test(l[0].url),l.map(p=>p.to+p.title+p.url));

  console.log('\n4. An order loads within 24 hours and nothing is in the order queue');
  const queue=(d,o={})=>alert(d,{when:'load_date',not:'queue',hours:1,pass:2,words:'blue words'},{people:[BOSS,DANA,SAM],next:[LEE],since:et('2026-12-01','09:00'),...o},'own_queue1');
  const order=(d,no,typed,load,q=0)=>{ for(const [f,v] of [['stage','preload'],['load',''],['left',''],['sip',''],['ship',''],['queue','0']]) fact(d,no,f,'2026-12-10','09:00',v); fact(d,no,'load',typed[0],typed[1],load); if(q) fact(d,no,'queue',typed[0],typed[1],String(q)); };
  const only=l9=>phonesOnly(l9).filter(p=>/^\/\?order=/.test(p.url)), first=l9=>only(l9).filter(p=>p.to!=='Lee');   // first: without the next person
  db=ready(); queue(db); order(db,301,['2026-12-23','09:55'],'2026-12-23 10:00'); r=await run(db,'2026-12-23','10:00'); l=only(r.rung); check('the load date was typed at 9:55 for 10:00 the same day: it rings at once, to all three, not an hour later',who(l)==='Boss,Dana,Sam' && l.every(p=>/loads today at 10:00 AM: nothing (is )?in the order queue/i.test(p.title)),l.map(p=>p.to+' '+p.title));
  check('it says what is missing, in English and Arabic, and none of the owner\'s words, no customer',l.length && /no release notes/.test(l[0].body) && /order queue/.test(l[0].body) && /[\u0600-\u06ff]/.test(l[0].body) && !/blue/.test(l[0].body),l[0]);
  r=await run(db,'2026-12-23','10:10'); check('once',!only(r.rung).length,only(r.rung).map(p=>p.title)); r=await run(db,'2026-12-23','12:20'); check('nobody opened it in 2 hours: the next person',who(only(r.rung))==='Lee',only(r.rung).map(p=>p.to+p.title));
  db=ready(); queue(db); order(db,302,['2026-12-21','11:00'],'2026-12-24 09:00'); r=await run(db,'2026-12-21','12:05'); check('typed three days before: it rings an hour later, as before',who(only(r.rung))==='Boss,Dana,Sam' && !/loads/.test(only(r.rung)[0].title),only(r.rung).map(p=>p.title));
  r=await run(db,'2026-12-23','08:35'); check('not again before the last 24 hours',!first(r.rung).length,r.rung.map(p=>p.to+p.title)); r=await run(db,'2026-12-23','09:05'); check('and once more when 24 hours are left, though it rang two days before',who(only(r.rung))==='Boss,Dana,Sam' && /loads tomorrow at 9:00 AM/.test(only(r.rung)[0].title),only(r.rung).map(p=>p.title));
  db=ready(); queue(db); order(db,303,['2026-12-22','11:00'],'2026-12-24 07:30'); await run(db,'2026-12-22','12:05'); r=await run(db,'2026-12-23','08:05'); check('the 24 hours began at night: it rings at 8 AM, although the morning alert comes too',first(r.rung).length===3 && ['Boss','Dana','Sam'].every(n=>mine(r.rung).some(p=>p.to===n)),r.rung.map(p=>p.to+p.url));
  db=ready(); queue(db); order(db,304,['2026-12-23','09:55'],'2026-12-23 14:00',11); r=await run(db,'2026-12-23','10:00'); check('its order queue is filled: nothing',!only(r.rung).length,r.rung.map(p=>p.title));
  db=ready(); queue(db); order(db,305,['2026-12-26','15:00'],'2026-12-28 10:00'); await run(db,'2026-12-26','16:05'); r=await run(db,'2026-12-26','16:15'); check('loads on Monday morning: the Sunday between is not counted, so it rings on Saturday, with the hour',db.t.hub_loop_events.some(e=>e.kind==='rang' && /loads on Mon, Dec 28 at 10:00 AM/.test(e.data.title)),db.t.hub_loop_events.map(e=>e.data.title));
  // on the list
  db=ready(); queue(db); order(db,306,['2026-12-23','09:55'],'2026-12-23 14:00'); await run(db,'2026-12-23','10:00'); S.forgetKept(); let ctx=await SP.loadUserPermissions(db,DANA), my=await S.myOneList(db,DANA,ctx,et('2026-12-23','10:05'));
  check('on the list of each it stands in red, with the hour',my.ok && my.things.filter(t=>t.kind==='soon').length===1 && /Loads today at 2:00 PM · nothing in the order queue/.test(my.things.find(t=>t.kind==='soon').sub),my.things);
  fact(db,306,'queue','2026-12-23','10:30',9); S.forgetKept(); my=await S.myOneList(db,DANA,ctx,et('2026-12-23','10:35')); check('the queue is filled: off the list by itself',my.ok && !my.things.some(t=>t.kind==='soon' || t.kind==='order'),my.things);
  check('the words',O.loadsWords(et('2026-12-24','09:00'),et('2026-12-23','12:00'))==='loads tomorrow at 9:00 AM' && O.loadsWords(et('2026-12-23','09:00'),et('2026-12-23','12:00'))==='should have loaded today at 9:00 AM');

  console.log('\n5. The two lists of bills, opened');
  db=ready({vendor_bills:[bill({bill_number:'NEW 1'}),bill({bill_number:'OLD 1',created_at:iso(et('2026-11-05','15:00'))}),bill({bill_number:'OLD 2',created_at:iso(et('2026-11-02','15:00'))}),bill({bill_number:'OLD 3',created_at:iso(et('2026-06-09','15:00')),validation_status:null}),bill({bill_number:'PAID',validation_status:'validated',created_at:iso(et('2026-06-09','15:00'))}),bill({bill_number:'TODAY',created_at:iso(et('2026-12-23','08:30'))})]});
  ctx=await SP.loadUserPermissions(db,KIM); let old=await OL.openListFor(db,ctx,'bills_old',et('2026-12-23','09:00'),KIM), fresh=await OL.openListFor(db,ctx,'bills',et('2026-12-23','09:00'),KIM);
  check('the old ones: every one of before yesterday that is not validated, with the month it was entered',old.ok && old.rows.map(x=>x.no||x.number||x.title).join().replace(/Bill /g,'')==='OLD 1,OLD 2,OLD 3' && /November 2026/.test(old.rows[0].group) && /June 2026/.test(old.rows[2].group),old.rows||old);
  check('the new ones: those of yesterday alone',fresh.ok && fresh.rows.length===1,fresh.rows); check('without the right to bills: neither',!(await OL.openListFor(db,await SP.loadUserPermissions(db,DANA),'bills_old',et('2026-12-23','09:00'),DANA)).ok);

  console.log('\n6. In its place');
  check('nothing was changed or deleted anywhere',db.wrong.length===0,db.wrong);
  const w=rd('src/lib/alert-watch-server.js'); check('the job counts the list after the other alerts of the run, and says how many',/myMorning\(db, rules, now, ring, tooLate\)/.test(w) && /out\.mine = listed\[0\]/.test(w));
  check('the alert opens the list',P.alertOpens('/?list=mine')==='/?list=mine' && !P.alertOpens('/?list=mine2') && P.alertOpens('/?list=bills_old')==='/?list=bills_old');
  check('What\'s New says it, and the runner knows this test',/v55\.83-AMQ/.test(rd('src/components/WhatsNewWidget.jsx')) && /test-my-morning\.cjs/.test(rd('scripts/run-accounting-bank-regression.js')));
  console.log('\n'+pass+' passed, '+fail+' failed'); process.exit(fail ? 1 : 0);
})().catch(e=>{ console.log('STOPPED '+(e && e.stack || e)); process.exit(1); });
