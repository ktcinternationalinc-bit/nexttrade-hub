import { isCronCall } from '../../../lib/route-guards';
import { createNoStoreClient } from '../../../lib/no-store-db';
import { sendTicketMail, readTicketReceipt } from '../../../lib/ticket-notifications';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';
export const maxDuration = 60;

const wait = () => new Promise(resolve => setTimeout(resolve, 650));
const reply = (data, status = 200) => Response.json(data, { status, headers:{ 'Cache-Control':'private, no-store' } });

export async function GET(req) {
  const env = process.env;
  if (!isCronCall(req, env)) return reply({ok:false},401);
  if (env.VERCEL_ENV !== 'production') return reply({ok:false},403);
  if (!env.RESEND_API_KEY || !env.SUPABASE_SERVICE_ROLE_KEY || !env.NEXT_PUBLIC_SUPABASE_URL)
    return reply({ok:false},503);
  const deadline = Date.now() + 42500;
  const counts = {sent:0,retry:0,failed:0,checked:0};
  try {
    const db = createNoStoreClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY,
      { auth:{persistSession:false,autoRefreshToken:false} });
    for (let i=0; i<20 && Date.now()<deadline; i++) {
      const claim = await db.rpc('claim_ticket_mail_23');
      if (claim.error) return reply({ok:false,counts},503);
      const job = claim.data;
      if (!job) break;
      const result = await sendTicketMail(job,env);
      const ack = await db.rpc('finish_ticket_mail_23', {
        p_id:job.id, p_token:job.token, p_outcome:result.outcome,
        p_provider:result.provider_id || null, p_error:result.error || null
      });
      if (ack.error || ack.data !== true) return reply({ok:false,counts},503);
      counts[result.outcome]++;
      await wait();
    }
    if (Date.now()<deadline) {
      const table = 'ticket_reassignment_mail_23';
      const due = await db.from(table).select('id,provider_id,delivery_checks')
        .eq('state','sent').lt('delivery_checks',5).lte('next_try',new Date().toISOString()).order('next_try').limit(8);
      if (due.error) return reply({ok:false,counts},503);
      for (const row of due.data || []) {
        if (Date.now()>=deadline) break;
        const event = await readTicketReceipt(row.provider_id,env);
        const terminal = event && !['sent','queued','delivery_delayed'].includes(event);
        const update = await db.from(table).update({
          ...(event ? {delivery:event} : {}),
          delivery_checks:terminal ? 5 : row.delivery_checks+1,
          next_try:new Date(Date.now()+60000*Math.pow(3,row.delivery_checks)).toISOString()
        }).eq('id',row.id).eq('delivery_checks',row.delivery_checks);
        if (update.error) return reply({ok:false,counts},503);
        counts.checked++;
        await wait();
      }
    }
    return reply({ok:true,counts});
  } catch { return reply({ok:false,counts},503); }
}
