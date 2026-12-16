import {parseRuleMatch} from './bank-rule-match';

// Convert the input into one of the existing saved match modes.
export function ruleExpression(input) {
  const raw=String(input||'').replace(/[“”]/g,'"').trim();
  if (!raw || raw.length>200) return {error:'Enter up to 200 characters.'};
  const quoted=[];
  const clean=raw.replace(/"([^"]+)"/g,(_,part)=>{
    quoted.push(part.trim());
    return '\u0001';
  });
  if(clean.includes('"') || quoted.some(x=>!x) || raw.includes('\u0001')) return {error:'Close each pair of quotes and add the words inside.'};
  const either=/(^|\s)or(?=\s|$)/i.test(clean), both=clean.includes(',');
  if(either && both)return {error:'Choose OR for alternatives or commas for required words. Use one type per rule.'};
  if(!either && !both && !quoted.length)return parseRuleMatch(raw,'phrase');
  if(!either && !both && !/^\u0001(?:\s*\u0001)*$/.test(clean))return {error:'Separate quoted names with spaces, OR or commas.'};
  const pieces=both?clean.split(','):either?clean.split(/(?:^|\s)or(?=\s|$)/i):quoted.map(()=>'\u0001');
  let index=0;
  const parts=pieces.map(v=>v.trim()==='\u0001'?quoted[index++]:v.trim());
  if(parts.some(v=>!v || v.includes('\u0001')))return {error:'Enter a complete name on each side of the separator.'};
  if(parts.length===1)return parseRuleMatch(parts[0],'phrase');
  return parseRuleMatch(parts.map(x=>/^[\p{L}\p{N}]+$/u.test(x)?x:'"'+x+'"').join(', '),both?'all_keywords':'any_keyword');
}

export function expressionFor(rule) {
  const text=rule.keyword||'';
  if(rule.match_mode==='phrase')return /,|\sor\s/i.test(text)?'"'+text+'"':text;
  const pieces=text.match(/"[^"]+"|[^,\s]+/g)||[];
  return pieces.join(rule.match_mode==='all_keywords'?', ':' OR ');
}
