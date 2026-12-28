// Citi Costco Business has a narrow ledger beside rewards on older forms
// and a full-width ledger on newer ones. A zero net change proves nothing:
// check purchases, credits, payments, fees and interest separately.
const words = items => items.map(i => i.s).join(' ').replace(/\s+/g,' ').trim();
const money = /^([+-]?)\s*\$((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})$/;
function cents(s) {
  const m = money.exec(s);
  if (!m) return null;
  const n = Number(m[2].replace(/[,.]/g,''));
  return Number.isSafeInteger(n) ? (m[1] === '-' ? -n : n) : null;
}
const labels = ['Previous balance','Payments','Credits','Purchases','Cash advances','Fees','Interest','New balance'];
const failure = () => ({ bank:'citi', bankName:'Citi', accounts:[], warnings:[
  'Citi statement incomplete. Verify every page, card number, posting date and activity total before importing or reconciling.'
] });
export function readCitiBusiness(raw, isoDate) {
  const first = raw.filter(l => l.page === 1);
  const header = first.map(l => words(l.items)).join('\n');
  if (!/Costco Anywhere Visa[®\s]*Business Card by Citi/i.test(header)) return null;
  const mask = header.match(/account number ending in:\s*(\d{4})\b/i);
  const period = header.match(/Billing Period:\s*(\d\d)\/(\d\d)\/(\d\d)\s*-\s*(\d\d)\/(\d\d)\/(\d\d)\b/i);
  if (!mask || !period) return failure();
  const from = isoDate(2000 + +period[3],+period[1],+period[2]);
  const to = isoDate(2000 + +period[6],+period[4],+period[5]);
  if (!from || !to || from > to || Date.parse(to)-Date.parse(from)>45*86400000) return failure();
  const summary = {};
  const summaryX = first.some(l=>l.items.some(i=>i.x>380 && /^Previous\b/i.test(i.s))) ? 380 : 310;
  for (const l of first) {
    // The tear-off payment coupon repeats the closing balance.
    if (Math.abs(l.y)>500) continue;
    const t = words(l.items.filter(i => i.x >= summaryX));
    for (const label of labels) {
      if (!t.startsWith(label+' ')) continue;
      const value = cents(t.slice(label.length).trim());
      if (value == null) continue;
      if (label in summary) return failure();
      summary[label] = value;
    }
  }
  if (labels.some(k => !(k in summary)) || summary['Cash advances'] !== 0) return failure();
  const tables = raw.filter(l => /^BUSINESS ACCOUNT SUMMARY\b/i.test(words(l.items)));
  if (tables.length !== 1) return failure();
  const start = raw.indexOf(tables[0]);
  const card = raw.slice(0,start).map(l => words(l.items)).join('\n').match(/Card ending in\s+\d{4}\b/gi) || [];
  if (card.length !== 1 || !card[0].endsWith(mask[1])) return failure();
  const narrow = tables[0].items[0].x > 50;
  const edge = narrow ? 400 : 590, desc = narrow ? 120 : 155, amountX = narrow ? 310 : 492;
  const totals = { Payments:0, Credits:0, Purchases:0, Fees:0, Interest:0 };
  let section, pending, bad = false, finished = false;
  const lines = [];
  for (let ix=start+1;ix<raw.length;ix++) {
    const l=raw[ix], items=l.items.filter(i=>i.x>=22 && i.x<edge), text=words(items);
    if (/^Payments, Credits and Adjustments/i.test(text)) section='Payments';
    if (/^Standard Purchases/i.test(text)) section='Purchases';
    if (/^Fees Charged/i.test(text)) section='Fees';
    if (/^Interest Charged$/i.test(text)) section='Interest';
    if (/^TOTAL INTEREST FOR THIS PERI\s*OD\b/i.test(text)) { finished=true; break; }
    const dates = items.filter(i=>i.x<desc && /^\d{2}\/\d{2}$/.test(i.s));
    if (dates.length) {
      if (pending || !section || dates.length>2) return failure();
      // A missing posting column must not turn a sale date into a posting date.
      // Fees and interest are printed with a single date in the left column.
      if (dates[dates.length-1].x<80 && section!=='Fees' && section!=='Interest') return failure();
      const [m,d] = dates[dates.length-1].s.split('/').map(Number);
      const date = [...new Set([+from.slice(0,4),+to.slice(0,4)])].map(y=>isoDate(y,m,d)).find(v=>v>=from && v<=to);
      if (!date) return failure();
      pending = {date,section,page:l.page,top:l.y,desc:[]};
    }
    const value=cents(words(items.filter(i=>i.x>=amountX)));
    if (!pending) {
      if (value && !/^TOTAL /i.test(text)) bad=true;
      continue;
    }
    if (pending.section!==section || pending.page!==l.page || Math.abs(l.y-pending.top)>30) return failure();
    // Multi-line merchants can straddle the date baseline. Include both
    // halves, but never take words or dollars from the rewards column.
    const details = row=>words(row.items.filter(i=>i.x>=desc && i.x<amountX));
    const near = row=>row && row.page===l.page && Math.abs(row.y-l.y)<6 && details(row);
    if (dates.length && near(raw[ix-1])) pending.desc.push(details(raw[ix-1]));
    pending.desc.push(details(l));
    if (value == null) continue;
    if (near(raw[ix+1])) pending.desc.push(details(raw[ix+1]));
    const name=pending.desc.join(' ').replace(/\s+/g,' ').trim().replace(/\d[\d-]{3,}\d/g,n=>'••'+n.slice(-4)).slice(0,120);
    if (!name || !value) return failure();
    let bucket=section;
    if (section==='Payments' && !/\b(?:AUTOPAY|PAYMENT|AUTO-PMT)\b/i.test(name)) bucket='Credits';
    totals[bucket]+=value;
    lines.push({date:pending.date,amount:-value,text:name});
    pending=null;
  }
  const opening=summary['Previous balance'],closing=summary['New balance'];
  if (!finished || pending || bad || !lines.length || Object.keys(totals).some(k=>totals[k]!==summary[k]) ||
      opening-lines.reduce((sum,l)=>sum+l.amount,0)!==closing) return failure();
  return {bank:'citi',bankName:'Citi',warnings:[],accounts:[{lastFour:mask[1],kind:'card',periodFrom:from,
    periodTo:to,opening,closing,lines,layout:'citi-business',checked:true,unread:0}]};
}
