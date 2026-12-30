// What happened with the customer: one choice in the form of a customer note. It stands in front of the words of the note, readable for everybody:
// "Spoke with the customer: he wants two rolls". Nothing chosen = the note alone, as before.
// Pure: no browser, no database.
// Who sees the choice. v55.83-AMZ, the owner on 30 December 2026: "show it to everybody ... from now". Nothing on that form says a word about grades.
export const KIND_FOR_ALL=true;
export const seesKinds=role=>KIND_FOR_ALL || role==='super_admin';
export const NOTE_KINDS=[
  {name:'Spoke with the customer',ar:'اتكلمت مع العميل'},
  {name:'Sent something',ar:'بعتله حاجة'},
  {name:'No answer',ar:'مردش'},
  {name:'Only a plan',ar:'لسه خطة'}
];
const PLAN=NOTE_KINDS[3].name, START=new RegExp('^\\s*('+NOTE_KINDS.map(k=>k.name).join('|')+')\\s*:\\s*','i');
export const ownWords=text=>String(text||'').replace(START,'');               // the words of the person, without the choice
export const isPlan=text=>START.exec(String(text||''))?.[1].toLowerCase()===PLAN.toLowerCase();
export const withKind=(kind,text)=>{ const words=ownWords(text).trim(); return NOTE_KINDS.some(k=>k.name===kind) && words ? kind+': '+words : String(text||''); };
