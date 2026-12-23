import { checkShippingTerms, markupOverrideNote, breakdownIsComplete, releaseKeysOfText } from './shipping-terms';
import { isTransportLine } from './profitability';
import { checkWhoPays, whoPaysTermsProblem, actualShippingCost } from './invoice-who-pays';

export class DraftIssue extends Error {
  constructor(message,status=400) { super(message); this.status=status; }
}
function requireValue(ok,message) { if(!ok) throw new DraftIssue(message); }
function clean(v,max=500) {
  if(v==null) return '';
  requireValue(typeof v==='string' && v.length<=max && !v.includes('\0'),'Check the length and format of the invoice fields.');
  return v.trim();
}
function day(value) {
  const s=clean(value,10);
  if(!s) return null;
  requireValue(/^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0,10)===s,'Enter a valid invoice or due date.');
  return s;
}
function decimal(value,precision,label,signed=false) {
  if(value==null || (typeof value==='string' && !value.trim())) return null;
  const s=String(value).trim();
  requireValue((typeof value==='number'||typeof value==='string') && /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s) &&
    (signed || !s.startsWith('-')) && (s.split('.')[1]||'').replace(/0+$/,'').length<=precision &&
    Math.abs(Number(s))<10**(14-precision),
    'Check the '+label+'. Enter a '+(signed?'':'nonnegative ')+'number with up to '+precision+' decimal places.');
  return Number(s);
}
function customerHandles(value) {
  requireValue(value==null || typeof value==='boolean','Check who handles trucking and freight.');
  return value===true;
}
// Match PostgreSQL round(quantity * unit_price, 2), including negative half-cent discounts.
function lineCents({quantity,unit_price}) {
  const thousandths=BigInt(Math.round(quantity*1000));
  const price=BigInt(Math.round(Math.abs(unit_price)*100));
  const cents=(thousandths*price+500n)/1000n;
  return unit_price<0 ? -cents : cents;
}

export function visibleDraft(row,floor) {
  if(!floor) return true;
  const date=row.header?.invoice_date || String(row.created_at||'').slice(0,10);
  return !!date && date>=floor;
}
export function draftDetails(header,items,complete,floor,payersReady=false) {
  requireValue(header && typeof header==='object' && !Array.isArray(header) &&
    Array.isArray(items) && items.length<=500,'Provide invoice details and up to 500 lines.');
  const billTo=clean(header.accounting_customer_id);
  requireValue(!billTo || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(billTo),'Choose an accounting customer.');
  const info={
    accounting_customer_id:billTo||null,invoice_date:day(header.invoice_date),due_date:day(header.due_date),
    notes:clean(header.notes,10000),terms:clean(header.terms,5000),
    shipping_terms:clean(header.shipping_terms)||null,
    shipping_cost_estimate:decimal(header.shipping_cost_estimate,2,'shipping cost'),
    customer_does_trucking:customerHandles(header.customer_does_trucking),
    customer_does_freight:customerHandles(header.customer_does_freight),
    markup_override_note:clean(header.markup_override_note)
  };
  if(floor && info.invoice_date && info.invoice_date<floor) throw new DraftIssue('That date is outside your invoice history access.',403);
  if(payersReady) {
    const answers=checkWhoPays(header,!complete);
    requireValue(answers.ok,answers.error);
    const issue=whoPaysTermsProblem(info.shipping_terms,answers);
    if(complete) requireValue(!issue?.block,issue?.block);
    Object.assign(info,answers.value);
  }
  if(complete) {
    requireValue(billTo,'Choose the bill-to customer before confirming.');
    requireValue(info.invoice_date,'Enter an invoice date.');
    requireValue(!info.due_date || info.due_date>=info.invoice_date,'The due date must be on or after the invoice date.');
  }
  const lines=[];
  let cents=0n;
  for(const item of items) {
    requireValue(item && typeof item==='object' && !Array.isArray(item),'Check each invoice line.');
    const line={
      description:clean(item.description,4000),quantity:decimal(item.quantity,3,'quantity'),
      unit_price:decimal(item.unit_price,2,'unit price',true),sku:clean(item.sku),product_ref:clean(item.product_ref)
    };
    if(!line.description && !line.unit_price && !line.sku && !line.product_ref &&
      (line.quantity===null || line.quantity===1)) continue;
    if(complete) {
      requireValue(line.description && line.quantity>0 && line.unit_price!==null,'Enter a description, positive quantity and unit price on each line.');
      const amount=lineCents(line);
      requireValue(amount>-1e14 && amount<1e14,'Check each invoice line total.');
      cents+=amount;
    }
    lines.push(line);
  }
  if(complete) requireValue(lines.length && cents>0 && cents<1e14,'Enter at least one priced line and a positive invoice total.');
  return {header:info,items:lines};
}

export async function validateBilling(db,row,details) {
  const {header,items}=details;
  let actual=false;
  const payers=header.customer_does_trucking_answered===true;
  if(header.shipping_terms==='CNF_SEPARATE' || (payers && header.shipping_terms==='CNF_INCLUDED')) {
    const parts=await db.from('pl_release_part_estimates').select('release_key,part,amount')
      .in('release_key',releaseKeysOfText(row.release_number));
    if(parts.error || !Array.isArray(parts.data)) throw new DraftIssue('The shipping cost breakdown is unavailable. Please retry.',503);
    actual=breakdownIsComplete(parts.data,row.release_number);
    if(payers && actual) header.shipping_cost_estimate=actualShippingCost(header.shipping_cost_estimate,parts.data);
  }
  // The actual breakdown still controls markup. Otherwise use only KTC's estimated parts.
  if(payers && !actual && header.shipping_terms!=='EXW') {
    header.shipping_cost_estimate=checkWhoPays(header).ktcTotal;
  }
  const result=checkShippingTerms(header.shipping_terms,header.shipping_cost_estimate,
    items.map(i=>({description:i.description,amount:Number(lineCents(i))/100})),
    isTransportLine,{costIsActual:actual});
  requireValue(result.ok,result.error);
  if(result.markup) {
    const note=markupOverrideNote(header.markup_override_note);
    requireValue(note.ok,result.markup.warning+' '+note.error);
  }
  Object.assign(header,result.value);
}
