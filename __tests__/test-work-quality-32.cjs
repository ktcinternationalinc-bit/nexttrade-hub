// One Quality grade, tasks and rules. Invented people, orders and tickets only.
const assert=require('node:assert/strict');
require('sucrase/register');
const q=require('../src/lib/work-quality');
const t=require('../src/lib/work-tasks');
const {orderFacts,orangeValue}=require('../src/lib/work-order-facts');
const {workReport,weights,combine,scoredGrade}=require('../src/lib/work-grades');
const {memberTime,dayOff}=require('../src/lib/supervisor-time');
const {addManagement}=require('../src/lib/work-management');

const at=(date,clock='00:00')=>Date.parse(new Date(Date.parse(date+'T'+clock+':00Z')+5*3600000).toISOString()); // December = UTC-5
const near=(a,b,what)=>assert.ok(Math.abs(a-b)<0.051,(what||'')+' '+a+' is not '+b);
let checks=0;
const test=(name,run)=>{ try { run(); checks++; } catch(error) { console.error('FAIL '+name); throw error; } };
// 2026-12-23 is a Wednesday. 2026-12-27 and 2027-01-03 are Sundays.
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', C='cccccccc-cccc-4ccc-8ccc-cccccccccccc';

test('hours leave Sunday out and nights move to 10 AM',()=>{
  assert.equal(q.hoursBetween(at('2026-12-26','12:00'),at('2026-12-28','12:00')),24);
  assert.equal(q.hoursBetween(at('2026-12-26','12:00'),at('2026-12-28','12:00'),true),48);
  assert.equal(q.addHours(at('2026-12-26','12:00'),48),at('2026-12-29','12:00'));
  assert.equal(q.addHours(at('2026-12-27','15:00'),8),at('2026-12-28','08:00'));
  assert.equal(q.daytime(at('2026-12-23','21:00')),at('2026-12-24','10:00'));
  assert.equal(q.daytime(at('2026-12-24','03:00')),at('2026-12-24','10:00'));
  assert.equal(q.daytime(at('2026-12-26','20:00')),at('2026-12-28','10:00'),'Saturday night ends Monday 10 AM');
  assert.equal(q.daytime(at('2026-12-23','14:00')),at('2026-12-23','14:00'));
  // The clock change on March 14, 2027 falls on a Sunday and costs nobody an hour.
  const before=Date.parse('2027-03-13T17:00:00Z'), after=Date.parse('2027-03-15T16:00:00Z');
  assert.equal(q.hoursBetween(before,after),24);
});
test('points come off every hour, faster after the first day',()=>{
  for(const [hours,score] of [[0,100],[4,92],[12,76],[24,52],[36,4],[37,0],[400,0]]) assert.equal(q.lateScore(hours),score);
});
test('late work counts each day until it is done, and never on Sunday',()=>{
  const due=at('2026-12-24','12:00');
  assert.deepEqual(q.resultDays({due,done:at('2026-12-24','11:00'),now:at('2026-12-30')}),[['2026-12-24',100]]);
  assert.deepEqual(q.resultDays({due,done:at('2026-12-24','16:00'),now:at('2026-12-30')}),[['2026-12-24',92]]);
  assert.deepEqual(q.resultDays({due,done:null,now:at('2026-12-28','12:00')}),
    [['2026-12-24',76],['2026-12-25',4],['2026-12-26',0],['2026-12-28',0]]);
  assert.deepEqual(q.resultDays({due,done:null,now:at('2026-12-24','09:00')}),[],'not due yet');
  assert.deepEqual(q.resultDays({due:at('2026-12-05'),done:at('2026-12-12'),now:at('2026-12-30')}),[],'finished before the first day');
  assert.deepEqual(q.resultDays({due:at('2026-12-10'),done:at('2026-12-14','15:00'),now:at('2026-12-30')}),[['2026-12-14',70]],'old lateness starts on the first graded day');
  assert.deepEqual(q.resultDays({due:Infinity,done:null,now:at('2026-12-30')}),[]);
});

test('nobody loses hours on a day when nobody who answers for the work was there',()=>{
  const here=date=>!['2026-12-24','2026-12-25'].includes(date);
  assert.equal(q.hoursBetween(at('2026-12-23','12:00'),at('2026-12-26','12:00'),false,here),24);
  assert.equal(q.dueWith(at('2026-12-24','15:00'),here),at('2026-12-26','15:00'),'the same hour of the next day somebody is there');
  assert.equal(q.dueWith(at('2026-12-25'),here),at('2026-12-27'),'the end of a day stays the end of a day');
  assert.equal(q.dueWith(at('2026-12-27','09:00'),here),at('2026-12-27','09:00')); assert.equal(q.dueWith(Infinity,here),Infinity); assert.equal(q.dueWith(5,()=>false),5,'nobody left at all');
  const due=at('2026-12-23','18:00');
  assert.deepEqual(q.resultDays({due,done:at('2026-12-26','02:00'),now:at('2026-12-30'),here}),[['2026-12-23',88],['2026-12-26',84]],'two days of vacation cost nothing');
  assert.deepEqual(q.resultDays({due:at('2026-12-27'),done:at('2026-12-27','10:00'),now:at('2026-12-30')}),[['2026-12-27',100]],'finished on Sunday, before any late hour');
});
test('a correction later never takes away what was on time',()=>{
  const list=(...x)=>x.map(([at,value])=>({at,value})), yes=v=>v==='yes';
  assert.deepEqual(q.firstDone(list([1,'']),yes),null);
  assert.deepEqual(q.firstDone(list([1,''],[5,'yes'],[7,'no'],[9,''],[12,'yes'],[20,'no']),yes),{at:5,proven:true,back:[[7,12],[20,null]]});
  assert.equal(q.firstDone(list([1,'yes']),yes).proven,false);
  assert.deepEqual(q.covered([]),{done:null,back:[]});
  assert.deepEqual(q.covered([{at:9,gone:null},{at:5,gone:7}]),{done:5,back:[[7,9]]});
  assert.deepEqual(q.covered([{at:5,gone:7},{at:6,gone:null}]),{done:5,back:[]},'matched to another invoice before the first match was cancelled');
  assert.deepEqual(q.covered([{at:5,gone:9},{at:6,gone:7}]),{done:5,back:[[9,null]]});
  const rule={hours:24,rate:2,rateAfter:4}, pay=back=>q.arrivalItems({arrived:at('2026-12-21','09:00'),done:at('2026-12-21','10:00'),loading:null,back},rule);
  assert.equal(pay([[at('2026-12-23','09:00'),at('2026-12-23','09:05')]]).length,1,'a quick correction neither costs nor earns');
  assert.deepEqual(pay([[at('2026-12-23','09:00'),at('2026-12-24','11:00')]])[1],{start:at('2026-12-23','09:00'),due:at('2026-12-24','09:00'),done:at('2026-12-24','11:00')},'left open again: a new clock');
});

const works=(id,date)=>!q.isSunday(date);
const ticket=x=>q.ticketDays({made:'2026-12-23',priority:'medium',updates:new Set(),works,today:'2026-12-31',
  states:[{day:'2026-12-23',owner:A,due:'2026-12-29',phase:'open'}],...x});
const scores=list=>Object.fromEntries(list.map(d=>[d.date.slice(5),d.score]));
test('a ticket nobody touches falls every workday',()=>{
  // 23 opened, 24 and 26... two silent workdays are fine, then 25 off each day, and 20 more each day after the due date.
  assert.deepEqual(scores(ticket()),{'12-23':100,'12-24':85,'12-25':85,'12-26':60,'12-28':35,'12-29':10,'12-30':0,'12-31':0});
});
test('a ticket updated every day keeps 100, every two days at least 85',()=>{
  const every=new Set(['24','25','26','28','29'].map(d=>A+'/2026-12-'+d));
  assert.ok(ticket({today:'2026-12-29',updates:every}).every(d=>d.score===100));
  const second=new Set(['25','28'].map(d=>A+'/2026-12-'+d));
  assert.ok(ticket({today:'2026-12-29',updates:second}).every(d=>d.score>=85));
  assert.equal(scores(ticket({today:'2026-12-29',updates:new Set([B+'/2026-12-25'])}))['12-28'],35,'someone else cannot do it for the owner');
});
test('past the due date a daily update is not enough',()=>{
  const every=new Set(['24','25','26','28','29','30','31'].map(d=>A+'/2026-12-'+d));
  assert.deepEqual([scores(ticket({updates:every}))['12-30'],scores(ticket({updates:every}))['12-31']],[80,60]);
});
test('moving the due date only works before it passes',()=>{
  const every=new Set(['24','25','26','28','29','30','31'].map(d=>A+'/2026-12-'+d));
  const moved=day=>ticket({updates:every,states:[{day:'2026-12-23',owner:A,due:'2026-12-24',phase:'open'},{day,owner:A,due:'2027-01-15',phase:'open'}]});
  assert.equal(scores(moved('2026-12-24'))['12-31'],100);
  assert.equal(scores(moved('2026-12-25'))['12-26'],60,'two workdays late, although it was moved');
});
test('without a due date the priority decides',()=>{
  const day=p=>ticket({priority:p,today:'2027-01-08',states:[{day:'2026-12-23',owner:A,due:null,phase:'open'}]}).find(d=>d.late>0)?.date;
  assert.equal(day('critical'),'2026-12-25'); assert.equal(day('high'),'2026-12-28'); assert.equal(day('medium'),'2026-12-30');
  assert.equal(day(null),'2026-12-30','no priority counts as Medium'); assert.equal(day('low'),'2027-01-05');
});
test('old late tickets are late from the first day, without a grace day',()=>{
  const old=ticket({made:'2026-11-02',today:'2026-12-15',states:[{day:'2026-12-13',owner:A,due:'2026-12-01',phase:'open'}]});
  assert.equal(old[0].date,'2026-12-14'); assert.equal(old[0].late,1); assert.equal(old[0].score,65);
});
test('a new owner starts clean, a closed ticket stops, Resolved does not',()=>{
  const handed=ticket({made:'2026-12-01',states:[{day:'2026-12-13',owner:A,due:'2026-12-10',phase:'open'},{day:'2026-12-26',owner:B,due:'2026-12-10',phase:'open'}]});
  const b=handed.filter(d=>d.person===B);
  assert.equal(b[0].date,'2026-12-26'); assert.equal(b[0].score,100); assert.equal(b[0].late,0);
  assert.ok(handed.filter(d=>d.person===A).every(d=>d.date<'2026-12-26' && d.late>0));
  const closed=ticket({states:[{day:'2026-12-23',owner:A,due:'2026-12-29',phase:'open'},{day:'2026-12-28',owner:A,due:'2026-12-29',phase:'closed'}]});
  assert.equal(closed.at(-1).date,'2026-12-28'); assert.equal(closed.at(-1).score,100); assert.equal(closed.at(-1).closed,true);
  const resolved=ticket({states:[{day:'2026-12-23',owner:A,due:'2026-12-29',phase:'open'},{day:'2026-12-24',owner:A,due:'2026-12-29',phase:'excluded'}]});
  assert.equal(resolved.at(-1).date,'2026-12-31');
  const hidden=ticket({states:[{day:'2026-12-23',owner:A,due:'2026-12-29',phase:'open'},{day:'2026-12-24',owner:null,due:null,phase:'excluded'}]});
  assert.equal(hidden.at(-1).date,'2026-12-23','a ticket made private leaves the grade');
});
test('a ticket closed on a Sunday or a day off is finished work',()=>{
  const closed=due=>ticket({updates:new Set([A+'/2026-12-26']),states:[{day:'2026-12-23',owner:A,due,phase:'open'},{day:'2026-12-27',owner:A,due,phase:'closed'}]});
  assert.deepEqual([closed('2026-12-29').at(-1).date,closed('2026-12-29').at(-1).score,closed('2026-12-29').at(-1).closed],['2026-12-27',100,true]);
  assert.deepEqual([closed('2026-12-24').at(-1).date,closed('2026-12-24').at(-1).closed,closed('2026-12-24').at(-1).late],['2026-12-26',true,2],'late: no new late day, and it is closed');
});
test('closed late stays late for the one who closed it, whatever happens to the ticket later that day',()=>{
  const late=(...more)=>ticket({made:'2026-12-14',today:'2026-12-18',updates:new Set([A+'/2026-12-16']),states:[{day:'2026-12-14',owner:A,due:'2026-12-14',phase:'open'},{day:'2026-12-17',owner:A,due:'2026-12-14',phase:'closed'},...more]});
  const mine=list=>list.filter(d=>d.person===A && d.date==='2026-12-17').map(d=>[d.score,d.late,d.due,d.closed]), alone=late(), reopened={day:'2026-12-17',owner:B,due:'2026-12-25',phase:'open'};
  assert.deepEqual(mine(alone),[[40,3,'2026-12-14',true]]);
  assert.deepEqual(mine(late(reopened)),mine(alone),'opened again the same day by somebody else');
  assert.deepEqual(late(reopened).filter(d=>d.person===B).map(d=>[d.date,d.score,d.late]),[['2026-12-18',85,0]]);
  const both=late(reopened,{day:'2026-12-17',owner:B,due:'2026-12-25',phase:'closed'});
  assert.deepEqual([mine(both),both.filter(d=>d.person===B).map(d=>[d.date,d.score,d.closed])],[mine(alone),[['2026-12-17',100,true]]],'both closed it that day: each with their own dates');
  assert.deepEqual(mine(late({...reopened,owner:A})),mine(alone)); assert.deepEqual(mine(late({...reopened,owner:A},{...reopened,owner:A,phase:'closed'})),mine(alone),'closing it twice is no second chance');
  const sunday=ticket({made:'2026-12-14',today:'2026-12-21',states:[{day:'2026-12-14',owner:A,due:'2026-12-16',phase:'open'},{day:'2026-12-20',owner:A,due:'2026-12-16',phase:'closed'},{day:'2026-12-20',owner:B,due:'2026-12-25',phase:'open'}]}).filter(d=>d.person===A);
  assert.deepEqual([sunday.at(-1).date,sunday.at(-1).closed],['2026-12-19',true],'late, closed on a Sunday, opened again the same Sunday');
});
test('a quarter of undone work is worked out at once, and every day starts at midnight in New York',()=>{
  const {nyLocalToUtcMs}=require('../src/lib/order-lifecycle');
  for(const d of ['2026-12-14','2027-03-13','2027-03-14','2027-03-15','2027-11-06','2027-11-07','2027-11-08']) for(let n=0;n<2;n++) { assert.equal(q.dayStart(d),nyLocalToUtcMs(d+' 00:00:00')); assert.equal(q.etDay(q.dayStart(d)),d); assert.equal(q.etDay(q.dayStart(d)-1)<d,true); }
  assert.deepEqual([q.dayStart('2027-03-15')-q.dayStart('2027-03-14'),q.dayStart('2027-11-08')-q.dayStart('2027-11-07')],[23*3600000,25*3600000]);
  const began=Date.now(); for(let n=0;n<20;n++) assert.ok(q.resultDays({due:q.dayStart('2027-01-02')+n*3600000,done:null,now:q.dayStart('2027-04-01')}).length>70);
  assert.ok(Date.now()-began<3000,'20 items of a quarter took '+(Date.now()-began)+' ms');
});
test('today is not held against anyone before it ends, and days off do not count',()=>{
  const today=ticket({today:'2026-12-26'}).at(-1);
  assert.equal(today.score,85);
  const off=(id,date)=>works(id,date) && !(date>='2026-12-24' && date<='2026-12-28');
  assert.deepEqual(scores(ticket({works:off,today:'2026-12-30'})),{'12-23':100,'12-29':85,'12-30':65},'the deadline already passed yesterday, today is not a silent day yet');
});

const clean=(task,extra={})=>({...t.startingRules({order_status:A,bank_match:A,crm_update:A,wire_signoff_2:A},{ship_day:A,client_docs:A})[task],...extra});
const change=(...list)=>list.map(([date,clock,value])=>({at:at(date,clock),value}));
const run=(order,rule,now)=>q.orderItems({load:[],deposit:[],orange:[],...order},rule,now).flatMap(i=>q.resultDays({...rule,...i,now}));
test('load date typed: 8 hours to leave Pending, or take the date out',()=>{
  const rule=clean('pending_load'), now=at('2026-12-30');
  const typed={load:change(['2026-12-22','09:00',''],['2026-12-23','09:00','2026-12-29 09:00'])};
  assert.deepEqual(run({...typed,left:at('2026-12-23','16:00')},rule,now),[['2026-12-23',100]]);
  assert.deepEqual(run({...typed,left:at('2026-12-23','19:00')},rule,now),[['2026-12-23',96]]);
  assert.deepEqual(run({load:change(['2026-12-22','09:00',''],['2026-12-23','09:00','2026-12-29 09:00'],['2026-12-23','12:00',''])},rule,now),[],'taken out in time');
  assert.deepEqual(run({load:change(['2026-12-22','09:00',''],['2026-12-23','09:00','2026-12-29 09:00'],['2026-12-23','21:00',''])},rule,now),[['2026-12-23',92]],'taken out 4 hours late');
  const evening={load:change(['2026-12-22','09:00',''],['2026-12-23','15:00','2026-12-29 09:00'])};
  assert.deepEqual(run({...evening,left:at('2026-12-24','09:30')},rule,now),[['2026-12-24',100]],'11 PM becomes 10 AM');
  assert.deepEqual(run({load:change(['2026-12-22','09:00',''],['2026-12-23','06:00','2026-12-23 09:00']),left:at('2026-12-23','11:00')},rule,now),[['2026-12-23',96]],'never later than loading');
  // Moving the date to another day does not restart the 8 hours.
  const moved=run({load:change(['2026-12-22','09:00',''],['2026-12-23','09:00','2026-12-29 09:00'],['2026-12-23','16:00','2026-12-31 09:00']),left:at('2026-12-23','19:00')},rule,now);
  assert.deepEqual(moved,[['2026-12-23',96]]);
});
test('In Process within 12 hours and by the loading hour, and it waits for the deposit',()=>{
  const rule=clean('in_process'), now=at('2026-12-31');
  const typed=change(['2026-12-22','09:00',''],['2026-12-23','06:00','2026-12-29 09:00']);
  assert.deepEqual(run({load:typed,inProcess:at('2026-12-23','18:00')},rule,now),[['2026-12-23',100]]);
  assert.deepEqual(run({load:typed,inProcess:at('2026-12-23','20:00')},rule,now),[['2026-12-23',96]]);
  const short=change(['2026-12-22','09:00',''],['2026-12-29','06:00','2026-12-29 09:00']);
  assert.deepEqual(run({load:short,inProcess:at('2026-12-29','10:00')},rule,now),[['2026-12-29',98]],'the loading hour comes first');
  const waits={load:typed,deposit:change(['2026-12-22','09:00','no'])};
  assert.deepEqual(run(waits,rule,at('2026-12-29','08:00')),[],'the customer has not paid, so the 12 hours wait');
  assert.equal(run(waits,rule,at('2026-12-29','11:00')).length,1,'but not past the loading hour');
  const paid={load:typed,deposit:change(['2026-12-22','09:00','no'],['2026-12-24','09:00','yes']),inProcess:at('2026-12-24','15:00')};
  assert.deepEqual(run(paid,rule,now),[['2026-12-24',100]]);
  // What the customer does after the work was done, or after the time was over, takes nothing away.
  const mid=change(['2026-12-14','09:00',''],['2026-12-14','20:00','2026-12-21 09:00']), done=x=>run({load:mid,inProcess:at('2026-12-15','16:00'),...x},rule,at('2026-12-22')), yes=['2026-12-14','09:00','yes'];
  const six=[['2026-12-15',88]]; assert.deepEqual(done({deposit:change(yes)}),six); assert.deepEqual(done({deposit:change(yes,['2026-12-16','09:00','no'])}),six,'"No" a day after it was done'); assert.deepEqual(done({deposit:change(yes,['2026-12-16','09:00','no'],['2026-12-17','09:00','yes'])}),six);
  assert.deepEqual(done({deposit:change(yes,['2026-12-15','12:00','no'])}),[['2026-12-15',96],['2026-12-15',100]],'two hours late before the customer had to pay: that miss stays');
  assert.deepEqual(done({inProcess:null,deposit:change(yes,['2026-12-15','12:00','no'],['2026-12-16','06:00','yes'])}).slice(0,2),[['2026-12-15',96],['2026-12-16',88]],'paid: a new clock of 12 hours');
  assert.deepEqual(done({inProcess:null,deposit:change(yes,['2026-12-15','12:00','no'])}),[['2026-12-15',96],['2026-12-21',70]],'still not paid: late again only at the loading hour');
  assert.deepEqual(done({deposit:change(['2026-12-14','09:00','no'],['2026-12-15','18:00','yes'])}),[['2026-12-15',100]],'done while the customer had not paid');
  assert.equal(q.orderItems({load:change(['2026-12-14','09:00',''],['2026-12-15','11:00','2026-12-21 09:00']),deposit:change(yes,['2026-12-15','11:00','no']),orange:[]},{...rule,hours:0},at('2026-12-22')).length,1,'no time at all: still an answer, never an endless walk');
  const undated={load:change(['2026-12-22','09:00',''],['2026-12-29','08:00','2026-12-29']),inProcess:at('2026-12-29','17:00')};
  assert.deepEqual(run(undated,rule,now),[['2026-12-29',100]],'no hour typed gives the whole day');
});
test('marked Shipped on the loading day, or the date is moved before that day ends',()=>{
  const rule=clean('ship_day'), now=at('2026-12-31'), load=change(['2026-12-22','09:00','2026-12-24 09:00']);
  assert.deepEqual(run({load,shipped:at('2026-12-24','18:00')},rule,now),[['2026-12-24',100]]);
  assert.deepEqual(run({load,shipped:at('2026-12-25','06:00')},rule,now),[['2026-12-25',88]]);
  const moved=late=>change(['2026-12-22','09:00','2026-12-24 09:00'],[late,'10:00','2026-12-29 09:00']);
  assert.deepEqual(run({load:moved('2026-12-24'),shipped:at('2026-12-29','12:00')},rule,now),[['2026-12-29',100]]);
  assert.deepEqual(run({load:moved('2026-12-25'),shipped:at('2026-12-29','12:00')},rule,now),[['2026-12-25',80],['2026-12-29',100]],'moving it later keeps the miss');
  const old=change(['2026-12-28','12:00','2026-12-03 09:00']);
  assert.deepEqual(run({load:old,shipped:at('2026-12-28','14:00')},rule,now),[['2026-12-28',96]],'an old date counts from the first look');
  assert.deepEqual(run({load:old,shipped:at('2026-12-24','14:00')},rule,now),[],'late before the first look is not proven');
});
test('an order that is put back for a correction keeps its first time',()=>{
  const load=change(['2026-12-22','09:00',''],['2026-12-23','09:00','2026-12-24 09:00']), now=at('2026-12-31'), back=(from,to)=>[[at(...from),to&&at(...to)]];
  const ship=(x,l=load)=>run({load:l,shipped:at('2026-12-24','12:00'),...x},clean('ship_day'),now);
  assert.deepEqual(ship({back:{shipped:back(['2026-12-26','10:00'],['2026-12-29','15:00'])}}),[['2026-12-24',100]]);
  assert.deepEqual(ship({shipped:at('2026-12-23','12:00'),back:{shipped:back(['2026-12-23','13:00'])}}).map(d=>d[0]),['2026-12-23','2026-12-25','2026-12-26','2026-12-28','2026-12-29','2026-12-30'],'pressed too early and put back: the loading day is asked again');
  const left=x=>run({load,left:at('2026-12-23','10:00'),...x},clean('pending_load'),now);
  assert.deepEqual(left({back:{left:back(['2026-12-28','10:00'],['2026-12-28','12:00'])}}),[['2026-12-23',100]]);
  assert.deepEqual(left({back:{left:back(['2026-12-28','10:00'],['2026-12-29','10:00'])}}),[['2026-12-23',100],['2026-12-29',80]],'8 hours again, and never less than that day');
  const docs=x=>run({shipped:at('2026-12-22','12:00'),invoiced:at('2026-12-22','13:00'),papers:at('2026-12-23','09:00'),...x},clean('invoice_docs'),now);
  assert.deepEqual(docs({sent:null}),[],'put back: not shipped now'); assert.deepEqual(docs({sent:at('2026-12-28','09:00')}),[['2026-12-28',100]],'shipped again: the documents are already there');
  assert.deepEqual(docs({papers:at('2026-12-28','09:00'),sent:at('2026-12-28','09:30'),shippedDay:'2026-12-22'}),docs({papers:at('2026-12-28','09:00')}),'the same shipping day: opening it again buys no time');
  const boxes=(...list)=>run({shipped:at('2026-12-22','12:00'),orange:change(...list)},clean('orange',{on:true}),now);
  assert.deepEqual(boxes(['2026-12-22','12:00','3'],['2026-12-23','09:00','0'],['2026-12-26','09:00','1'],['2026-12-26','09:30','0']),[['2026-12-23',100]]);
  assert.deepEqual(boxes(['2026-12-22','12:00','3'],['2026-12-23','09:00','0'],['2026-12-26','09:00','1'],['2026-12-28','14:00','0']),[['2026-12-23',100],['2026-12-28',90]]);
});
test('the deposit answer must be there before the loading day in Eastern time',()=>{
  const rule=clean('deposit_answer'), now=at('2026-12-31'), load=change(['2026-12-22','09:00','2026-12-24 09:00']);
  const answers=(...list)=>run({load,deposit:change(...list),shipped:at('2026-12-24','15:00')},rule,now);
  assert.deepEqual(answers(['2026-12-22','09:00',''],['2026-12-23','23:59','yes']),[['2026-12-23',100]]);
  assert.deepEqual(answers(['2026-12-22','09:00',''],['2026-12-24','00:00','yes']),[['2026-12-24',98]]);
  assert.deepEqual(answers(['2026-12-22','09:00',''],['2026-12-24','08:00','yes']),[['2026-12-24',84]]);
  assert.deepEqual(answers(['2026-12-22','09:00',''],['2026-12-24','11:00','na']),[['2026-12-24',78]]);
  assert.equal(answers(['2026-12-22','09:00',''],['2026-12-24','08:00','amount'])[0][1],52,'Yes without the amount is not an answer');
  assert.equal(answers(['2026-12-22','09:00','no'])[0][1],52,'the order left without its deposit');
  assert.deepEqual(run({load,deposit:change(['2026-12-22','09:00','no'])},rule,now),[],'No is honest while the order waits');
  assert.deepEqual(answers(['2026-12-29','09:00','yes']),[],'already filled when the Hub looked the first time');
});
test('after shipping: orange boxes in 24 hours, invoice and documents in 48, without Sunday',()=>{
  const now=at('2026-12-31'), orange=clean('orange',{on:true}), docs=clean('invoice_docs');
  const shipped=at('2026-12-26','12:00');
  assert.deepEqual(run({shipped,orange:change(['2026-12-26','12:00','4'],['2026-12-28','11:00','0'])},orange,now),[['2026-12-28',100]]);
  assert.deepEqual(run({shipped,orange:change(['2026-12-26','12:00','4'],['2026-12-28','14:00','0'])},orange,now),[['2026-12-28',96]]);
  assert.deepEqual(run({shipped,orange:change(['2026-12-26','12:00','x'])},orange,now),[],'the Hub cannot see all boxes');
  assert.deepEqual(run({shipped:at('2026-12-02','12:00'),orange:change(['2026-12-23','12:00','0'])},orange,now),[],'filled before the Hub looked');
  assert.deepEqual(run({shipped:at('2026-12-02','12:00'),orange:change(['2026-12-28','12:00','3'],['2026-12-28','16:00','0'])},orange,now),[['2026-12-28',92]],'counts from the first look');
  assert.deepEqual(run({shipped,invoiced:at('2026-12-20'),papers:at('2026-12-29','12:00')},docs,now),[['2026-12-29',100]]);
  assert.deepEqual(run({shipped,invoiced:at('2026-12-30','12:00'),papers:at('2026-12-29','12:00')},docs,now),[['2026-12-29',76],['2026-12-30',52]],'both are needed');
  assert.deepEqual(run({shipped,invoiced:at('2026-12-20'),papersNotNeeded:true},docs,now),[['2026-12-26',100]]);
  assert.deepEqual(run({shipped,papersUnproven:true,invoiced:at('2026-12-20')},docs,now),[],'nobody saw when it was marked');
  assert.deepEqual(run({shipped:at('2026-11-20'),invoiced:null},docs,now),[],'older orders go on the clean-up list');
  assert.equal(run({shipped:at('2026-12-29','12:00'),shippedDay:'2026-12-24',invoiced:null},docs,now)[0][0],'2026-12-28','a late press buys no time');
  assert.deepEqual(run({shipped,ended:at('2026-12-28')},docs,now),[],'a cancelled order stops');
});
test('customer money: 24 hours without Sunday, and always before loading',()=>{
  const rule=clean('deposit_in');
  assert.equal(q.arrivalItem({arrived:at('2026-12-26','19:00'),done:null,loading:null},rule).due,at('2026-12-28','19:00'));
  assert.equal(q.arrivalItem({arrived:at('2026-12-23','19:00'),done:null,loading:at('2026-12-24','09:00')},rule).due,at('2026-12-24','09:00'));
});
test('everyone loses only their own share, and an absent person passes it on',()=>{
  for(const [share,score] of [[1,44],[0.7,60.8],[0.3,83.2],[0.15,91.6]]) near(q.sharedScore(44,share),score);
  const people=[{id:A,share:70},{id:B,share:30}];
  assert.deepEqual(q.sharesOn(people,'d',()=>false),[{id:A,share:0.7},{id:B,share:0.3}]);
  assert.deepEqual(q.sharesOn(people,'d',id=>id===A),[{id:B,share:1}]);
  assert.deepEqual(q.sharesOn(people,'d',()=>true),[]);
});
const blank={tickets:[],items:[],good:[],bad:[],ratings:[]};
test('the Quality grade of a period',()=>{
  const facts={...blank,tickets:[['2026-12-23',80],['2026-12-24',60]],good:[['2026-12-23',20]],
    bad:[{date:'2026-12-24',kind:'bill_reopened',label:'x'}],
    items:[{task:'invoice_docs',label:'Order 1',days:[['2026-12-23',100,1]]},{task:'invoice_docs',label:'Order 2',days:[['2026-12-23',40,1],['2026-12-24',0,1]]}]};
  const g=q.qualityPeriod(facts,'2026-12-23','2026-12-24',2);
  assert.equal(g.parts.tickets,70); near(g.parts.duties,(100+20+85)/3); assert.equal(g.parts.mistakes,80);
  near(g.score,0.35*70+0.35*(205/3)+0.3*80);
  assert.equal(g.lines[0].items,2); assert.equal(g.lines[0].onTime,1);
  assert.equal(q.qualityPeriod(facts,'2026-12-01','2026-12-13'),null,'earlier periods stay as they were');
  assert.equal(q.qualityPeriod(blank,'2026-12-23','2026-12-24').score,null);
  assert.equal(q.qualityPeriod({...blank,good:[['2026-12-23',3]]},'2026-12-23','2026-12-24').parts.mistakes,null,'five checks are needed');
  near(q.qualityPeriod({...blank,good:[['2026-12-23',50]],bad:[{date:'2026-12-23',kind:'invoice_reopened'}]},null,'2026-12-24').parts.mistakes,100*50/60);
});
test('one good or bad ticket does not decide a grade, ten do',()=>{
  near(q.withOkay([100]),92.5); near(q.withOkay(Array(10).fill(100)),98.6); near(q.withOkay([0]),42.5); near(q.withOkay(Array(10).fill(0)),7.7);
});
test('the whole grade: 40, 30, 30 from December 14, the old parts before',()=>{
  const person={id:A,start:'2026-12-01',score:{points:80}}, member={id:A,name:'Ada',days:[]};
  const facts={...blank,tickets:[['2026-12-23',60]]};
  const now=workReport(member,person,[],'2026-12-21','2026-12-26','2026-12-30',true,[],{quality:facts});
  assert.deepEqual(now.weights,{attendance:40,productivity:30,quality:30});
  assert.equal(now.coverage,70); near(now.overall,(80*40+60*30)/70); assert.equal(Object.values(now.weights).reduce((a,b)=>a+b),100); assert.ok(!('efficiency' in now.scores)); assert.ok(!('timely' in now.scores));
  const old=workReport(member,person,[],'2026-12-07','2026-12-12','2026-12-30',true,[],{quality:facts});
  assert.equal(old.weights,undefined); assert.equal(old.coverage,35); assert.equal(old.overall,80);
  assert.deepEqual(weights,{attendance:35,productivity:30,quality:5,timely:10});
  assert.deepEqual(combine({attendance:80,timely:0}),{coverage:45,overall:62.2});
});
test('a score counts five times: 25 points of the day for every step, without any Quality grade too',()=>{
  const person={id:A,start:'2026-12-01',score:{points:80}}, member={id:A,name:'Ada',days:[]};
  const rate=(points,from,to)=>workReport(member,person,[],from,to,'2027-01-30',true,[],{quality:{...blank,ratings:[{date:'2027-01-05',points,note:''}]}});
  assert.equal(rate(-20,'2027-01-04','2027-01-09').overall,63.3);
  assert.equal(rate(20,'2027-01-04','2027-01-09').overall,96.7,'good counts as much as bad');
  assert.equal(rate(-20,'2027-01-01','2027-01-31').overall,76.2,'a month of 26 workdays');
  assert.equal(rate(-10,'2027-01-05','2027-01-05').overall,30); assert.equal(rate(-20,'2027-01-05','2027-01-05').overall,0);
  assert.equal(rate(-20,'2027-01-04','2027-01-09').beforeRating,80);
  assert.equal(rate(10,'2027-01-05','2027-01-05').overall,100);
  assert.equal(rate(0,'2027-01-05','2027-01-05').overall,80);
  assert.equal(rate(-20,'2027-01-06','2027-01-09').overall,80,'another day is not touched');
});
test('the manager score 0 to 10 moves the whole grade by the same amount for everybody and leaves the parts alone',()=>{
  assert.deepEqual([0,1,2,3,4,5,6,7,8,9,10].map(q.pointsOf),[-25,-20,-15,-10,-5,0,5,10,15,20,25]);
  for(let s=0;s<=10;s++) { assert.equal(q.scoreOf(q.pointsOf(s)),s); assert.ok(q.isDayPoints(q.pointsOf(s))); }
  for(const wrong of [-30,30,7,-1,2.5,NaN,null,undefined,'5']) assert.equal(q.isDayPoints(wrong),false,String(wrong));
  const move=(scores,adjustment)=>scoredGrade(scores,{adjustment}), full={attendance:80,productivity:60,quality:60};
  assert.deepEqual([0,3,5,7,10].map(s=>q.gradeMove(q.pointsOf(s))),[-125,-50,0,50,125]);
  const low=move(full,-100/6), only=move({quality:60},-100/6);
  assert.deepEqual(low,{coverage:100,overall:51.3,beforeRating:68}); assert.deepEqual(only,{coverage:30,overall:43.3,beforeRating:60},'somebody with only a Quality grade loses the same');
  assert.equal(move({...full,quality:5},-100/6).overall,34.8,'a low Quality grade does not swallow the score'); assert.equal(move({...full,quality:98},100/6).overall,96.1,'nor does a high one');
  assert.equal(move(full,-125).overall,0,'the grade never goes under 0'); assert.equal(move(full,125).overall,100,'nor over 100');
  const none=move({attendance:80,quality:null},-10); assert.equal(none.overall,70); assert.equal(move({},-10).overall,null);
  for(const same of [scoredGrade(full,{adjustment:0}),scoredGrade(full,{})]) { assert.equal(same.overall,68); assert.ok(!('beforeRating' in same)); }
  assert.equal(scoredGrade({attendance:80,timely:0},null).overall,62.2,'earlier periods stay as they were');
  // a week: two scores on two of six workdays, and a 5 counts for nothing
  const facts={...blank,tickets:[['2027-01-05',60]],ratings:[['2027-01-04',-20],['2027-01-05',10],['2027-01-06',0]].map(([date,points])=>({date,points,note:''}))};
  const week=workReport({id:A,name:'Ada',days:[]},{id:A,start:'2026-12-01',score:{points:80}},[],'2027-01-04','2027-01-09','2027-01-30',true,[],{quality:facts});
  near(week.sample.quality.adjustment,-50/6); assert.equal(week.sample.quality.score,60); assert.equal(week.scores.quality,60); assert.equal(week.sample.quality.ratings.length,2);
  near(week.beforeRating-week.overall,50/6,'the whole grade'); near((60*30+80*40)/70,week.beforeRating);
});
test('a score is spread over the days this person is expected, whatever the weekly day off is',()=>{
  const facts={...blank,tickets:[['2027-01-05',60]],ratings:[{date:'2027-01-04',points:-20,note:''}]}, monday='2027-01-04';
  const week=(calendar,from=monday,to='2027-01-10')=>{ const m={id:A,name:'Ada',since:'2026-01-01',days:[],...(calendar ? {calendar} : {})}, person=memberTime(m,{from,to},'2027-01-30');
    return {...workReport(m,{...person,score:{points:80}},[],from,to,'2027-01-30',true,[],{quality:facts}),expected:person.days.filter(d=>!d.off).length}; };
  const sunday=week({off:{},vacation:{}}), friday=week({off:{[monday]:'2027-01-08'},vacation:{}}), away=week({off:{},vacation:{'2027-01-06':true}}), old=week(null);
  assert.deepEqual([sunday,friday,away,old].map(w=>w.expected),[6,6,5,6]);
  for(const w of [sunday,friday,old]) { near(w.sample.quality.adjustment,-100/6); assert.equal(w.beforeRating,71.4); assert.equal(w.overall,54.7); }
  near(away.sample.quality.adjustment,-100/5,'five expected days with a vacation day');
  // before the calendar started a Sunday was never expected, also for somebody who has a calendar now
  assert.equal(dayOff({calendar:{off:{},vacation:{}}},'2026-07-05'),true); assert.equal(dayOff({calendar:{off:{[monday]:'2027-01-08'},vacation:{}}},'2027-01-10'),false); assert.equal(dayOff({calendar:{off:{[monday]:'2027-01-08'},vacation:{}}},'2027-01-08'),true);
});
test('the daily score of a team member does not move the manager',()=>{
  const facts=points=>({...blank,tickets:[['2027-01-05',60]],ratings:points ? [{date:'2027-01-05',points,note:''}] : []});
  const person=id=>({id,start:'2026-12-01',score:{points:80}}), report=(id,points)=>workReport({id,name:id,days:[]},person(id),[],'2027-01-04','2027-01-09','2027-01-30',true,[],{quality:facts(points)});
  const lead=points=>{ const team=[report(A,0),report(B,points)]; addManagement(team,{id:A,team:[B]}); return team; }, [calm]=lead(0), [boss,worker]=lead(-25);
  assert.ok(worker.overall<worker.beforeRating); assert.equal(boss.overall,calm.overall); assert.equal(boss.management.score,calm.management.score); assert.equal(boss.management.parts.quality.score,60);
});
test('the manager grade reads Quality in new periods and Timeliness in old ones',()=>{
  const row=(id,scores,extra)=>({id,overall:70,coverage:100,complete:true,scores,...extra});
  const fresh=addManagement([row('boss',{},{weights:q.qualityWeights}),row('a',{attendance:80,productivity:60,quality:40})],{id:'boss',team:['a']})[0];
  near(fresh.management.score,(80*40+60*35+40*25)/100); assert.ok(fresh.management.parts.quality);
  const old=addManagement([row('boss',{}),row('a',{attendance:80,productivity:60,timely:40})],{id:'boss',team:['a']})[0];
  assert.ok(old.management.parts.timely && !old.management.parts.quality);
});

test('tasks and rules: what the screen may save',()=>{
  const good={name:'  Call the <b>forwarder</b> ',starts:'load_date',done:'in_process',hours:12,rate:2,rateAfter:4,on:true,night:true,dayEnd:true,
    people:[{id:B,share:30},{id:A,share:70}],secret:'x'};
  const {rule}=t.checkRule(good,new Set([A,B]));
  assert.equal(rule.name,'Call the b forwarder /b'); assert.deepEqual(rule.people.map(p=>p.share),[70,30]);
  assert.ok(rule.night && !rule.dayEnd && !('secret' in rule));
  const bad=x=>t.checkRule({...good,...x},new Set([A,B])).error;
  for(const x of [{name:''},{starts:'toString'},{starts:'__proto__'},{done:'orange'},{hours:-1},{hours:0},{hours:NaN},{hours:'12'},{hours:1000},{rate:-5},{rate:101},
    {people:[{id:A,share:60},{id:B,share:30}]},{people:[{id:A,share:50},{id:A,share:50}]},{people:[{id:C,share:100}]},{people:[{id:'x',share:100}]},
    {people:[{id:A,share:33.3},{id:B,share:66.7}]},{people:[]},{people:null},{on:'yes'}]) assert.ok(bad(x),JSON.stringify(x));
  assert.equal(t.checkRule({...good,on:false,people:[]}).error,undefined,'a task can be off without people');
  assert.ok(t.checkRule({name:'Week list',starts:'weekly',done:'work',when:0,kinds:['crm_update'],on:true,people:[{id:A,share:100}]}).error,'no Sundays');
  assert.ok(t.checkRule({name:'Week list',starts:'weekly',done:'work',when:1,kinds:['constructor'],on:true,people:[{id:A,share:100}]}).error);
  assert.deepEqual(t.checkRule({name:'Week list',starts:'weekly',done:'work',when:1,kinds:['crm_update'],on:true,people:[{id:A,share:100}]}).rule.when,1);
});
test('US and Egypt stay on separate lists',()=>{
  const day=x=>t.checkRule({name:'Daily entries',starts:'workday',done:'work',on:true,people:[{id:A,share:100}],...x});
  assert.equal(day({list:'egypt',kinds:['egypt_treasury']}).rule.list,'egypt'); assert.equal(day({kinds:['bank_match']}).rule.list,'us');
  assert.ok(day({list:'us',kinds:['egypt_treasury']}).error); assert.ok(day({list:'egypt',kinds:['egypt_treasury','bank_match']}).error);
  assert.ok(day({list:'egypt',starts:'shipped',done:'docs'}).error);
});
test('the first list uses the people the Hub already has, and every default is valid',()=>{
  const first=t.startingRules({order_status:A,bank_match:B,crm_update:C,wire_signoff_2:C},{ship_day:A,client_docs:B});
  assert.equal(Object.keys(first).length,14); assert.equal(first.rates.on,false,'nobody enters rates in this list');
  for(const [key,rule] of Object.entries(first)) assert.equal(t.checkRule(rule).error,undefined,key);
  assert.equal(first.orange.on,false,'nobody owns the orange boxes yet'); assert.deepEqual(first.deposit_in.people,[{id:B,share:100}]);
  assert.equal(t.startingRules({},{}).crm.on,false);
});
test('a change counts from the day it is saved and never before',()=>{
  const first=t.startingRules({crm_update:A},{}), start=t.startingHistory([{version:1,effective:'2026-12-15',owners:{crm_update:A}}]);
  const list=t.taskList([{task:'crm',version:2,effective:'2026-12-28',rule:{...first.crm,name:'Third'}},{task:'crm',version:1,effective:'2026-12-28',rule:{...first.crm,name:'Second'}},
    {task:'own_calls',version:1,effective:'2026-12-29',rule:{...first.crm,name:'Calls'}}],start);
  const crm=list.find(x=>x.task==='crm'), own=list.find(x=>x.task==='own_calls');
  assert.equal(t.ruleOn(crm,'2026-12-26').name,'CRM update'); assert.equal(t.ruleOn(crm,'2026-12-28').name,'Third'); assert.equal(crm.version,2);
  assert.equal(t.ruleOn(own,'2026-12-28'),null); assert.equal(own.own,true);
  assert.equal(t.newTaskKey('Call the port!',new Set(['own_call_the_port'])),'own_call_the_port_2'); assert.match(t.newTaskKey('ميناء',new Set()),/^own_[a-z0-9_]+$/);
});

test('another person in Task difficulty counts from that day, and the days before keep the first one',()=>{
  const saved=[{version:1,effective:'2026-12-10',owners:{}},{version:2,effective:'2026-12-15',owners:{crm_update:B}},{version:3,effective:'2026-12-15',owners:{crm_update:A}},{version:4,effective:'2026-12-16',owners:{crm_update:A,bank_match:C}},
    {version:5,effective:'2026-12-22',owners:{crm_update:B,bank_match:C}},{version:6,effective:'2026-12-28',owners:{}}];
  const start=t.startingHistory(saved,{ship_day:C}), who=(list,task,date)=>t.ruleOn(list.find(x=>x.task===task),date).people[0]?.id;
  let list=t.taskList([],start);
  assert.deepEqual(['2026-12-14','2026-12-21','2026-12-22','2026-12-28'].map(d=>who(list,'crm',d)),[A,A,B,undefined]);
  assert.equal(who(list,'deposit_in','2026-12-14'),C,'the first one recorded counts from the first day'); assert.equal(who(list,'ship_day','2026-12-14'),C); assert.equal(list.find(x=>x.task==='ship_day').history.length,1);
  assert.equal(list.length,14); assert.equal(t.taskList([],t.startingHistory([])).find(x=>x.task==='crm').rule.on,false);
  const own={...t.startingRules({crm_update:C}).crm};
  list=t.taskList([{task:'crm',version:1,effective:'2026-12-23',created_at:'2026-12-23T15:00:00Z',rule:own}],start);
  assert.deepEqual(['2026-12-21','2026-12-22','2026-12-23','2026-12-28'].map(d=>who(list,'crm',d)),[A,B,C,C],'after the first save on the screen only the screen counts');
  assert.ok(!list.find(x=>x.task==='crm').history.some(h=>h.effective==='2026-12-28')); assert.equal(list.find(x=>x.task==='crm').version,1);
});

test('what the 15-minute order check writes down',()=>{
  const order=(id,status,extra={})=>({order:{id,status,release_number:'1009-'+id,customer_name:'Blue Kite',...extra}});
  const all={generated_at:'2026-12-24T15:00:00.000Z',feed:{
    status_history:[{order_id:1,previous_status:'pending',changed_to:'preload',created_at:'2026-12-23 09:00:00'},{order_id:1,previous_status:'preload',changed_to:'shipping_in_process',created_at:'2026-12-23 11:00:00'},
      {order_id:5,previous_status:'preload',changed_to:'shipping_in_process',created_at:'2026-12-23 11:00:00'},{order_id:5,previous_status:'shipping_in_process',changed_to:'pending',created_at:'2026-12-23 12:00:00'}],
    requirements:[{id:1,order_id:1,order_status:'shipping_in_process',load_date:'2026-12-29 09:00:00',load_time_known:1,updated_at:'2026-12-22 09:00:00'},
      {id:2,order_id:1,order_status:'shipping_in_process',load_date:'2026-12-30 00:00:00',load_time_known:0,updated_at:'2026-12-23 09:00:00'},
      {id:3,order_id:1,order_status:'preload',deposit_received:'Yes',deposit_amount:'$1,500.00'},{id:4,order_id:5,order_status:'preload',deposit_received:'yes',deposit_amount:''}]},
    orders:[order(1,'shipping_in_process'),order(2,'pending',{is_draft:1}),order(3,'pending',{customer_name:'Test customer'}),order(4,'pending',{release_number:'IH-22'}),
      order(5,'pending'),order(6,'shipped',{shipped_date:'2026-11-20'}),{...order(7,'shipped',{shipped_date:'2026-12-22'}),open_by_stage:{source:'warehouse',items:[{stage:'shipping_in_process',key:'seal'},{stage:'post_loading_documentation',key:'cbp_form_7501_number'},{stage:'post_loading_documentation',key:'customer_email_all_paper_work'},{stage:'shipped',key:'ktc_report_sent'},{stage:'end_stage',key:'final_payment'}],unknown:[]}},order(8,'cancelled')]};
  const rows=new Map(orderFacts(all).map(r=>[r.id,r.facts]));
  assert.deepEqual([...rows.keys()],['1','5','7','8']);
  assert.equal(rows.get('1').load,'2026-12-30','the newest version, and no made-up midnight'); assert.equal(rows.get('1').deposit,'yes');
  assert.equal(rows.get('1').left,'2026-12-23T14:00:00.000Z'); assert.equal(rows.get('1').sip,'2026-12-23T16:00:00.000Z'); assert.equal(rows.get('1').ended,'');
  assert.equal(rows.get('5').left,'','a reopened order has no answer'); assert.equal(rows.get('5').deposit,'amount');
  assert.equal(rows.get('7').orange,'2','the box before loading and the T&E number after it, never the paperwork or the end stage'); assert.equal(rows.get('7').shipday,'2026-12-22'); assert.equal(rows.get('8').ended,'1');
  const bonded=(...keys)=>orangeValue({source:'warehouse',items:keys.map(key=>({stage:'post_loading_documentation',key})),unknown:[]});
  assert.deepEqual([bonded('cbp_form_7501_number','seal_number'),bonded('seal_photo_path'),bonded('pre_shipping_docs','ktc_invoice_created','obsolete_report'),bonded()],['2','1','0','0']);
  assert.equal(orangeValue({source:'warehouse+hub',items:[],unknown:[{stage:'post_loading_documentation',key:null}]}),'x','a box after loading the Hub cannot see');
  assert.equal(orangeValue({source:'hub',items:[],unknown:[]}),'x'); assert.equal(orangeValue(null),'x');
  assert.deepEqual(orderFacts({...all,generated_at:'nonsense'}),[]); assert.deepEqual(orderFacts({...all,feed:{}}),[]);
});
console.log('PASS '+checks+' groups: order clocks, tickets, shares, mistakes, daily rating, weights, rules, order observations');
