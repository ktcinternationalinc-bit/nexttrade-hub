import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { warehouseFeedConfig } from '../../../../lib/warehouse-feed-config';
import { readPreloadOrders } from '../../../../lib/preload-warehouse-27';
import { DraftIssue, draftDetails, validateBilling, visibleDraft } from '../../../../lib/preload-draft-27';
import { closeAsksOnConfirm } from '../../../../lib/preload-ask';
import { invoicePayersReady } from '../../../../lib/invoice-payer-readiness';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';

export const dynamic='force-dynamic';
export const maxDuration=60;

function response(body,status=200) {
  return NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
}
function failure(error) {
  return error instanceof DraftIssue ? response({ok:false,error:error.message},error.status) :
    response({ok:false,error:'Could not verify the draft. Reload Invoices before retrying.'},503);
}
function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,
    {auth:{persistSession:false,autoRefreshToken:false}});
}
async function access(req,body) {
  const who=await verifiedCaller(req,body,createClient);
  if(who.error || !who.userId) throw new DraftIssue(who.error||'Sign in again.',who.status||401);
  const db=admin();
  const ctx=await loadUserPermissions(db,who.userId);
  if(!ctx?.role || (ctx.readError && !ctx.isSuperAdmin)) throw new DraftIssue('Unable to verify invoice access.',503);
  const has=permission=>userHasPermission(ctx,permission);
  if(!has('invoices.view')) throw new DraftIssue('Invoice viewing access is required.',403);
  const win=await windowFloorFor(db,ctx);
  if(win.error) throw new DraftIssue('Unable to verify the invoice history window.',503);
  return {db,actor:who.userId,floor:win.floor,canWrite:has('invoices.create')||has('invoices.edit'),canConfirm:has('invoices.approve')};
}
async function list(db,floor) {
  const result=await db.rpc('list_preload_invoices_27');
  if(result.error || !Array.isArray(result.data)) throw new DraftIssue('Unable to load drafts. Please retry.',503);
  // Drafts sent for review before direct confirmation was introduced remain editable.
  return result.data.filter(row=>['draft','review'].includes(row.status) && visibleDraft(row,floor));
}
async function currentOrder(id) {
  const orders=await readPreloadOrders().catch(()=>{throw new DraftIssue('Could not reach Warehouse. Please retry.',503);});
  const order=orders.find(o=>o.order_id===id);
  if(!order) throw new DraftIssue('Check the Warehouse order, stage and reference before continuing.',409);
  return order;
}
// Only the live Warehouse can request a refresh. Its notification contains
// a lookup key, never invoice fields, user credentials or a posting action.
async function reserved(req,id) {
  const cfg=warehouseFeedConfig(process.env);
  const received=Buffer.from(req.headers.get('x-hub-feed-token')||'');
  const secret=Buffer.from(cfg.token||'');
  if(process.env.VERCEL_ENV!=='production' || cfg.error || cfg.source!=='nextrade-live' ||
      !secret.length || received.length!==secret.length || !timingSafeEqual(received,secret)) {
    throw new DraftIssue('Warehouse authentication required.',401);
  }
  const seen=new Date().toISOString(), order=await currentOrder(id);
  const db=admin();
  const index=await db.rpc('refresh_america_ref_25',{p_id:id,p_release:order.release,
    p_stage:order.stage,p_ref:order.america_reference,p_seen:seen});
  if(index.error) throw new DraftIssue('Warehouse index unavailable.',503);
  const enqueue=await db.rpc('observe_preload_customers_27',{p_orders:[order]});
  if(enqueue.error) throw new DraftIssue('Draft observation unavailable.',503);
  return response({ok:true});
}
// A confirmation can commit while the response is lost. Identify the posted
// invoice by its durable order link, never by searching for a similar number.
async function confirmation(db,id,floor) {
  const link=await db.from('preload_invoice_drafts_27')
    .select('order_id,invoice_id,invoice_number,release_number,created_at,header->>invoice_date')
    .eq('order_id',id).eq('status','confirmed').maybeSingle();
  if(link.error) throw new DraftIssue('Could not check the saved confirmation. Try again.',503);
  const d=link.data;
  if(!d?.invoice_id || Number(d.order_id)!==id ||
      !visibleDraft({created_at:d.created_at,header:{invoice_date:d.invoice_date}},floor)) return null;
  const posted=await db.from('accounting_invoices').select('id,invoice_number,release_number,invoice_date')
    .eq('id',d.invoice_id).eq('source','hub_preload').eq('wave_business_id',US_WAVE_BUSINESS_ID)
    .eq('currency','USD').eq('record_status','active').maybeSingle();
  if(posted.error) throw new DraftIssue('Could not verify the posted invoice. Try again.',503);
  const i=posted.data;
  if(!i || i.id!==d.invoice_id || i.invoice_number!==d.invoice_number || i.release_number!==d.release_number ||
      (floor && (!i.invoice_date || i.invoice_date<floor))) return null;
  return {order_id:id,status:'confirmed',invoice_id:i.id,invoice_number:i.invoice_number,
    release_number:i.release_number,already_confirmed:true};
}
export async function GET(req) {
  try {
    const {db,floor,canWrite,canConfirm}=await access(req,{});
    const check=new URL(req.url).searchParams.get('confirmed_order_id');
    if(check!==null) {
      if(!canConfirm) throw new DraftIssue('Invoice approval access is required.',403);
      const id=Number(check);
      if(!Number.isSafeInteger(id) || id<=0) throw new DraftIssue('Choose a valid order.');
      const draft=await confirmation(db,id,floor);
      if(!draft) throw new DraftIssue('No current confirmation could be verified. Check Invoices and refresh Drafts.',404);
      return response({ok:true,draft});
    }
    return response({ok:true,drafts:await list(db,floor),canWrite,canConfirm,who_pays_ready:await invoicePayersReady(db)});
  } catch(error) { return failure(error); }
}

export async function POST(req) {
  try {
    if(Number(req.headers.get('content-length'))>3000000) throw new DraftIssue('This invoice is too large.',413);
    const body=await req.json().catch(()=>null);
    const id=body?.order_id;
    if(!Number.isSafeInteger(id)||id<=0) throw new DraftIssue('Choose a valid order.');
    if(body.event==='america_reserved') return await reserved(req,id);
    const {db,actor,floor,canWrite,canConfirm}=await access(req,body);
    const {action,revision}=body;
    if(!['save','confirm'].includes(action) || !Number.isSafeInteger(revision) || revision<1)
      throw new DraftIssue('Choose a valid draft action.');
    const confirming=action==='confirm';
    if(confirming ? !canConfirm : !canWrite) throw new DraftIssue('You do not have access to this invoice action.',403);
    // An approver without edit access may only confirm the stored revision.
    // Treat even a partial or null payload as an edit, never silently merge it.
    const supplied='header' in body || 'items' in body;
    if(supplied && !canWrite) throw new DraftIssue('Editing this invoice requires invoice edit access.',403);
    const row=(await list(db,floor)).find(d=>Number(d.order_id)===id);
    if(!row && confirming) {
      const posted=await confirmation(db,id,floor);
      if(posted) return response({ok:true,draft:posted});
    }
    if(!row) throw new DraftIssue('The draft is unavailable. Refresh Invoices to check whether it was confirmed.',404);
    if(revision!==row.revision) throw new DraftIssue('This draft changed. Reload before continuing.',409);
    if(row.blocked_reason) throw new DraftIssue(row.blocked_reason,409);
    const source=confirming && !supplied ? row : body;
    const payersReady=await invoicePayersReady(db);
    if(!payersReady && (source.header?.customer_does_trucking_answered || source.header?.customer_does_freight_answered))
      throw new DraftIssue('Shipping estimates are unavailable. Please retry after the database update.',503);
    const details=draftDetails(source.header,source.items,confirming,floor,payersReady);
    if(confirming) {
      await validateBilling(db,row,details);
      const order=await currentOrder(id);
      if(order.release!==row.release_number || 'AMERICA '+order.america_reference!==row.invoice_number ||
         order.customer_name.trim().toLowerCase()!==row.warehouse_customer.trim().toLowerCase())
        throw new DraftIssue('The customer, release or America number changed. Verify the Warehouse order first.',409);
    }
    // The older routine ignores edits during confirmation. Never fall back to it.
    const result=await db.rpc(confirming && payersReady ? 'write_preload_invoice_shipping_1' : 'write_preload_invoice_direct_1',{p_order_id:id,p_revision:revision,p_actor:actor,
      p_action:action,p_header:details.header,p_items:details.items});
    if(result.error || !result.data) {
      if(confirming) {
        const posted=await confirmation(db,id,floor);
        if(posted) return response({ok:true,draft:posted});
      }
      if(['PGRST202','42883'].includes(result.error?.code))
        throw new DraftIssue('The Preload invoice update is unavailable. Ask an administrator to check the database upgrade.',503);
      const msg=result.error?.message||'';
      if(result.error?.code==='P0001' && /^(Select an active KTC US customer|This draft changed|Enter a reason|Choose shipping terms|The customer changed|Wait for a current Warehouse|An invoice already uses|Check the order details|Enter a positive shipping cost|Check the shipping cost|Check Warehouse\.|The Warehouse release|More than one Warehouse order|Open .{1,60} in the invoice list)/.test(msg))
        throw new DraftIssue(msg,409);
      throw new DraftIssue('Unable to save. Refresh Invoices and check the customer, lines and Warehouse reference.',409);
    }
    // Ask Max: a posted invoice closes its questions. Best effort, never part of the posting.
    if(confirming) await closeAsksOnConfirm(db,id);
    return response({ok:true,draft:result.data});
  } catch(error) { return failure(error); }
}
