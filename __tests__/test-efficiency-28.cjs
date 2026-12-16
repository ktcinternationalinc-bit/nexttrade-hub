const assert=require('node:assert/strict');
require('sucrase/register');
const React=global.React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const Panel=require('../src/components/WorkGrades').default;
const {shift}=require('../src/lib/supervisor-time');
const {workReport,weights,combine,efficiencyBenchmarks,efficiencyWeights}=require('../src/lib/work-grades');
const date=i=>shift('2027-04-01',i);
const day=(i,h=8)=>({date:date(i),logged:h*3600,active:h*1800});
const step=(person,i,n,kind='ticket_action')=>({person,date:date(i),n,source:'hub',kind});
const history=[{effective:date(-100),ratings:{ticket_action:10}}];
const member={id:'a',name:'Example',score:{points:90}};
const m={id:'a',name:'Example',days:[-5,-4,-3,-2,-1,0].map(i=>day(i))};
const rows=[-5,-4,-3,-2,-1].map(i=>step('a',i,8)).concat(step('a',0,11));
const other=['b','c','d'].map(id=>({id,days:[day(-1),day(0)]}));
const all=[...rows,step('b',-1,9),step('c',-1,10),step('d',-1,12),
  step('b',0,900),step('c',0,900),step('d',0,900),step('c',-1,500,'quality_pass')];
const team=(skip=[],people=[m,...other],events=all)=>efficiencyBenchmarks(people,events,skip,new Set(['a']),history);
const efficiency=team();
assert.deepEqual(efficiency,{a:{[date(0)]:{base:100,peers:3}}},'no self, future, same day or non-work checks and no peer records');
assert.deepEqual(team(['d']),{});
assert.deepEqual(team(['a']),{});
const long=Array.from({length:45},(_,i)=>i-45);
const past=['b','c','d'].map(id=>({id,days:long.map(i=>day(i,i<-15?8:10))}));
const work=past.flatMap(p=>long.map(i=>step(p.id,i,i<-30?99:i<-15?8:15)));
assert.equal(team([],[m,...past],work).a[date(0)].base,100,'30 days, 80 and 120 normalized');
assert.deepEqual(efficiencyWeights,{team:50,target:40,personal:10});
assert.equal(Object.values(weights).reduce((x,y)=>x+y),100);
assert.deepEqual(combine({timely:100,quality:0}),{overall:66.7,coverage:15});
const score=(hours,n,complete=true)=>workReport({id:'a',days:[day(0,hours)]},member,
  [step('a',0,n)],date(0),date(0),date(1),complete,[],{history});
for(const [hours,n,output,points] of [[4,5,50,42.5],[8,10,100,85],[10,10,80,68],[10,13,104,87.4],[8,13,130,100]]) {
  const s=score(hours,n);
  assert.equal(s.days[0].metrics.efficiency.value,output);
  assert.equal(s.scores.efficiency,points);
  assert.ok(s.provisional);
}
assert.equal(score(8,10,false).scores.efficiency,null);
assert.equal(score(0.5,10).scores.efficiency,null);
const full=workReport(m,member,rows,date(0),date(0),date(1),true,[],{history,efficiency:efficiency.a});
assert.deepEqual(full.days[0].metrics.efficiency.parts,{team:91,target:91,personal:100});
assert.equal(full.scores.efficiency,91.9);
const more=workReport({...m,days:[...m.days,day(1)]},member,[...rows,step('a',1,5)],date(0),date(1),date(2),true,[],{history,efficiency:efficiency.a});
assert.equal(more.sample.efficiency.parts.team.days,1);
assert.equal(more.sample.efficiency.parts.target.days,2);
assert.ok(Math.abs(more.scores.efficiency-(91*.5+(91+42.5)*.2+(100+53.125)*.05))<1e-9);
const zero=workReport(m,member,[],date(0),date(0),date(1),true,[],{history});
assert.equal(zero.scores.efficiency,0);
assert.equal(zero.sample.efficiency.parts.personal.score,null);

// Exercise the actual buttons and render their expanded content without network access.
const data={scope:['a'],rows,warehouse:true,hub:true,history,efficiency,incomplete:[]};
const props={data,report:[m],members:[member],from:date(0),to:date(0),today:date(1)};
const original=React.useState;
let open=null;
function render() {
  let first=true;
  React.useState=v=>{
    if(!first) return [v,()=>{}];
    first=false;
    return [open,v=>{open=v}];
  };
  try {return Panel(props)} finally {React.useState=original}
}
function button(node) {
  if(!React.isValidElement(node)) return;
  if(node.type==='button' && node.props['aria-label']==='Efficiency breakdown for Example') return node;
  return React.Children.toArray(node.props.children).map(button).find(Boolean);
}
assert.equal(button(render()).props['aria-expanded'],false);
button(render()).props.onClick();
const expanded=render();
assert.equal(button(expanded).props['aria-expanded'],true);
const html=renderToStaticMarkup(expanded).replace(/<[^>]*>/g,'');
for(const line of ['Team output · 50%','Eight-hour target · 40%','Personal history · 10%',
  '91.9 out of 100','team typically earns 100 points','usually earns 80 points','45.5 of 50 points earned',
  'Quality &amp; Accuracy5%','Timeliness10%']) assert.ok(html.includes(line),line);
button(expanded).props.onClick();
assert.equal(open,null);
data.incomplete=['a'];
button(render()).props.onClick();
assert.match(renderToStaticMarkup(render()),/Incomplete source/);
console.log('PASS 50/40/10, 8h output, medians, scope, partial comparisons, combined weights and click-through');
