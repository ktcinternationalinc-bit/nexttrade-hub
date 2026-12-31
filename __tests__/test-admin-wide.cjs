// Admin & HR uses the whole window and its wide tables have scroll bars you can see. v55.83-AMC.
// Max 29 Dec 2026: "i need a scroll bar to see the rest of screen and or increase the screen" (Logins, the table ended in the middle of "Idle").
// The REAL rules and the REAL drawing; the bars themselves move in Edge only. node __tests__/test-admin-wide.cjs
const fs=require('fs'),path=require('path');const ROOT=path.join(__dirname,'..');
require(path.join(ROOT,'node_modules/sucrase/register'));
const React=global.React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
let pass=0,fail=0;const check=(name,ok,info)=>{ok?pass++:fail++;console.log((ok?'  ✓ ':'  ✗ ')+name+(ok||info===undefined?'':'  → '+JSON.stringify(info).slice(0,400)))};
const rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');

const {pageIsWide}=require(path.join(ROOT,'src/lib/wide-view.js'));
check('Admin & HR is always wide, also when Wide view of Profitability is off',pageIsWide('admin','',false)===true && pageIsWide('admin','bills',true)===true);
check('every other page keeps its width',['dashboard','crm','tickets','calendar','settings',undefined].every(t=>pageIsWide(t,'profitability',true)===false) && pageIsWide('accounting','bills',true)===false);
check('Profitability still listens to its button',pageIsWide('accounting','profitability',true)===true && pageIsWide('accounting','profitability',false)===false);

const WideTable=require(path.join(ROOT,'src/components/WideTable.jsx')).default;
const html=renderToStaticMarkup(React.createElement(WideTable,{label:'Attendance',maxHeight:440,style:{borderRadius:6}},React.createElement('table',null,React.createElement('tbody'))));
check('a table: the clear bars, the upper bar only after it was measured, the table once',/^<div class="clear-bars"><div aria-hidden="true" hidden=""/.test(html) && html.split('<table>').length===2,html);
check('its height and look are kept',/overflow-x:auto;overflow-y:auto;max-height:440px;border-radius:6px/.test(html),html);
check('nothing to reach with the keyboard while everything fits',!/tabindex/i.test(html));

const css=rd('src/app/globals.css');
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);
const light=h=>{const [r,g,b]=rgb(h);return .2126*r+.7152*g+.0722*b};
const track=css.match(/\.clear-bars ::-webkit-scrollbar-track \{ background: (#[0-9a-f]{6})/)?.[1],thumb=css.match(/\.clear-bars ::-webkit-scrollbar-thumb \{ background: (#[0-9a-f]{6})/)?.[1];
check('the bar stands out from its track, at least 4.5 to 1',track && thumb && (light(thumb)+.05)/(light(track)+.05)>=4.5,[track,thumb]);
check('the bar is 14 pixels with a mouse',/\.clear-bars ::-webkit-scrollbar \{ width: 14px; height: 14px; \}/.test(css));

const sup=rd('src/components/SupervisorTime.jsx'),comp=rd('src/components/AttendanceComparison.jsx'),work=rd('src/components/WorkGrades.jsx'),hours=rd('src/components/AttendanceTable.jsx');
check('every wide table of Logins stands in it, none scrolls by itself any more',sup.split('<WideTable').length===2 && comp.split('<WideTable').length===2 && work.split('<WideTable').length===2 && ![sup,comp,work].some(s=>/overflowX:'auto'/.test(s)));
check('the attendance never needs a bar: one card per person below 860 pixels, columns that fit from there on',/@container \(min-width:860px\)/.test(hours) && /minmax\(0,1fr\)/.test(hours) && !/overflow|<table/.test(hours));
check('the rest of Admin & HR has the clear bars too',/return \(<div className="clear-bars">/.test(rd('src/components/AdminTab.jsx')));
console.log('\n'+pass+' passed, '+fail+' failed');if(fail)process.exit(1);
