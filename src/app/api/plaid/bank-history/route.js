import { authorizePlaidOperation, isPlaidCron, plaidJson, plaidError } from '../_auth';
import { cardHistory } from '../../../../lib/card-history';

export const dynamic='force-dynamic';
export const maxDuration=180;

async function handle(request,mode) {
  let access;
  try { access=await authorizePlaidOperation(request,'bank.connections',mode==='cron'); }
  catch(e) {return plaidError(e);}
  if (mode==='cron' ? access.via!=='cron' : !access.isVerifiedSuperAdmin) {
    return plaidJson({error:'Super admin required.'},{status:403});
  }
  try {
    const accounts=await cardHistory(access.db,mode,'depository');
    return plaidJson(mode==='cron'?{checked:accounts.length}:{accounts});
  } catch {
    return plaidJson({error:'Bank history could not be checked. No accounts were reassigned. Retry shortly.'},{status:503});
  }
}

export async function GET(request) {
  return handle(request,isPlaidCron(request,process.env)?'cron':'status');
}
export async function POST(request) {return handle(request,'manual');}
