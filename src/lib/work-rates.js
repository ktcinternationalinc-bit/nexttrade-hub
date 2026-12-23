// Which tickets ask for a shipping rate or a booking, and which line in Shipping answers them. Pure rules: no database, no current time.
const asks=/\b(rates?|bookings?|bk|quotations?|freight)\b|حجز|نولون|(سعر|أسعار|اسعار) ?(ال)?شحن/i;
const quote=/\bquotes?\b/i, shipping=/\b(ship|shipping|ocean|truck|trucking|container|port|fob|cif|cnf|lcl|fcl)\b/i;
const other=/\b(exchange|interest|tax|currency|fx) rates?\b|\brate (card|the)\b/i;
export function asksForRate(title) {
  const t=String(title||'');
  return !other.test(t) && (asks.test(t) || (quote.test(t) && shipping.test(t)));
}

// Words that are part of many places and say nothing alone.
const common=new Set(['port','ports','west','east','north','south','city','door','house','united','states','state','canada','america','from','with','rate','rates','shipping','booking','container','spot','weekly','quote','need','needed']);
// "Lattakia" and "Latakia" are one place: double letters count once.
const plain=text=>String(text||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/([a-z])\1+/g,'$1');
const words=text=>plain(text).split(/[^a-z0-9\u0600-\u06ff]+/).filter(w=>w.length>=4 && !common.has(w));
const compact=text=>String(text||'').toLowerCase().replace(/[^a-z0-9]/g,'');

// line = {places:[...], texts:[...], at}. A line answers a ticket when it carries the ticket number, or goes to a place named in the title.
export function answers(line,ticket) {
  const number=compact(ticket.number);
  if(number.length>=4 && line.texts.some(t=>compact(t).includes(number))) return true;
  const named=new Set(words(ticket.title));
  return line.places.some(place=>words(place).some(w=>named.has(w)));
}
export function firstAnswer(lines,ticket,since) {
  let first=null;
  for(const line of lines) if(line.at>=since && (first==null || line.at<first) && answers(line,ticket)) first=line.at;
  return first;
}
