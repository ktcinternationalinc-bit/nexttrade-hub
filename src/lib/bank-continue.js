// v55.83-SH — Max, Nov 12 10:30: "the sync is NOT working. figure it out. and also it should give me an option only to sync from
//  last date if i reconnect ... (last previous transaction) .. not bring all of it again if i reconnect"
// A reconnected bank is a NEW Plaid link with new account ids; its first sync used to pull the whole history window again
// (thousands of lines, many Plaid pages) — the pull ran out of time, nothing was saved, and every later click repeated it.
// Now a link that has never finished a sync starts from the NEWEST transaction the Hub already shows for the same real
// accounts (same bank + same last-4, on links that are not archived). Var + concat only.
import { accountTwins } from './account-twins-server';

// → { date: 'YYYY-MM-DD' | null, others: [account ids of the SAME real accounts on OTHER live links] }
export async function hubNewestForConnection(db, conn) {
  var out = { date: null, others: [] };
  try {
    var pa = await db.from('plaid_accounts').select('plaid_account_id, wave_business_id, excluded_wave_business_id').eq('connection_id', conn.id);
    if (pa.error?.code === '42703') {
      pa = await db.from('plaid_accounts').select('plaid_account_id, wave_business_id').eq('connection_id', conn.id);
    }
    var active = (pa.data || []).filter(function (a) {
      return !a.excluded_wave_business_id || a.excluded_wave_business_id !== (a.wave_business_id || conn.wave_business_id);
    });
    var own = active.map(function (a) { return a.plaid_account_id; }).filter(Boolean);
    if (!own.length) { return out; }
    var tw = await accountTwins(db, own);
    var all = {}; own.forEach(function (a) { (tw[a] || []).forEach(function (t) { if (own.indexOf(t) < 0) { all[t] = true; } }); });
    var ids = Object.keys(all);
    if (!ids.length) { return out; }
    // only accounts whose link is still live (an archived duplicate link's rows are not shown on the Hub)
    var pr = await db.from('plaid_accounts').select('plaid_account_id, connection_id').in('plaid_account_id', ids);
    var cids = {}; ((pr && pr.data) || []).forEach(function (r) { if (r.connection_id) { cids[r.connection_id] = true; } });
    var live = {};
    if (Object.keys(cids).length) {
      var cr = await db.from('bank_connections').select('id, status').in('id', Object.keys(cids));
      ((cr && cr.data) || []).forEach(function (c) { if (c.status !== 'archived') { live[c.id] = true; } });
    }
    out.others = ((pr && pr.data) || []).filter(function (r) { return live[r.connection_id]; }).map(function (r) { return r.plaid_account_id; });
    if (!out.others.length) { return out; }
    // v55.83-TT (Codex QA 17 Nov) — PER ACCOUNT, not one newest date for the whole link: each account of this link continues from
    // ITS OWN newest line on the Hub; the link starts from the OLDEST of those, and if ANY account of the link has nothing on the
    // Hub yet, there is no continue date at all (the normal first window), so a new or older account is never skipped.
    var liveSet = {}; out.others.forEach(function (x) { liveSet[x] = true; });
    var companyByAccount = new Map(active.map(function (a) { return [a.plaid_account_id, a.wave_business_id || conn.wave_business_id]; }));
    out.by_account = {};
    var oldest = null; var anyMissing = false;
    for (var i = 0; i < own.length; i++) {
      var twins = (tw[own[i]] || []).filter(function (t) { return t !== own[i] && liveSet[t]; });
      var dA = null;
      if (twins.length) {
        var newest = db.from('bank_transactions').select('date').in('account_id', twins);
        var company = companyByAccount.get(own[i]);
        if (company) newest = newest.eq('wave_business_id', company);
        var nq = await newest.order('date', { ascending: false }).limit(1);
        dA = nq && nq.data && nq.data[0] && nq.data[0].date ? String(nq.data[0].date).substring(0, 10) : null;
      }
      out.by_account[own[i]] = dA;
      if (!dA) { anyMissing = true; } else if (!oldest || dA < oldest) { oldest = dA; }
    }
    out.date = anyMissing ? null : oldest;
  } catch (e) { /* fail-soft: no continue point → the normal first pull */ }
  return out;
}
