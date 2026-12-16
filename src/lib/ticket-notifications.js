// Server-only. The database supplies the current owner's one verified Hub mailbox.
const URL = 'https://hub.ktcus.com/';
const API = 'https://api.resend.com/emails';
const clean = value => String(value || '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
const escape = value => clean(value).replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[c]);

export function buildTicketMail(job, from) {
  const to = String(job.email || '');
  if (to.length > 254 || /[\s,;<>"\\]/.test(to) ||
      !/^[a-zA-Z0-9.!#$%&'*+/=?^_{}|~-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(to) ||
      !Array.isArray(job.items) || !job.items.length || !from) throw new Error('Invalid ticket mail');
  const rows = job.items.map(item => {
    if (item.restricted) return { label:'Restricted ticket', detail:'Sign in to the Hub to see the details.' };
    return { label:[clean(item.number) || 'Ticket',clean(item.status)].filter(Boolean).join(' · '),
      detail:clean(item.title) };
  });
  const multi = rows.length > 1;
  const number = !multi && !job.items[0].restricted && /^TKT-\d{1,12}$/.test(job.items[0].number) ? job.items[0].number : '';
  const subject = '[NextTrade] ' + (multi ? rows.length + ' tickets reassigned to you' : (number || 'Ticket') + ' reassigned to you');
  const hello = 'Hi ' + (clean(job.name) || 'there') + ',';
  const intro = multi ? 'You are now responsible for these tickets.' : 'You are now responsible for this ticket.';
  const action = 'Please review the latest comments, add a progress update or note any blocker, and close each ticket when the work is complete. Update open tickets at least every two workdays (Monday through Saturday).';
  const locate = 'Open Tickets in the Hub. You can search by ticket number.';
  const text = [hello, intro, ...rows.map(r => r.label + '\n' + r.detail), action, locate + '\n' + URL].join('\n\n');
  const html = '<div style="max-width:600px;margin:auto;color:#192536;font:16px/1.55 Arial,sans-serif"><p>' +
    escape(hello) + '</p><p>' + intro + '</p>' + rows.map(r =>
      '<p style="padding:14px 16px;background:#f2f6fa;border-left:4px solid #176bb2"><strong>' +
      escape(r.label) + '</strong><br><span dir="auto">' + escape(r.detail) + '</span></p>').join('') +
    '<p>' + action + '</p><p>' + locate + '</p><p><a href="' + URL +
    '" style="display:inline-block;padding:12px 20px;background:#1459a4;color:#fff;border-radius:6px;text-decoration:none">Open NextTrade Hub</a></p></div>';
  return { from, to, subject, text, html };
}

export async function sendTicketMail(job, env, fetchImpl = fetch) {
  if (!env.RESEND_API_KEY) return { outcome:'retry', error:'mail_unconfigured' };
  let mail;
  try { mail = buildTicketMail(job, env.NOTIFICATION_FROM_EMAIL || 'notifications@ktcus.com'); }
  catch { return { outcome:'failed', error:'invalid_mailbox_or_content' }; }
  try {
    const r = await fetchImpl(API, {
      method:'POST', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(8000),
      headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + env.RESEND_API_KEY,
        'Idempotency-Key':'ticket-reassigned/' + job.id },
      body:JSON.stringify(mail)
    });
    if (!r.ok) {
      const retry = r.status >= 500 || [408,409,425,429].includes(r.status);
      return { outcome:retry ? 'retry' : 'failed', error:'provider_' + r.status };
    }
    const data = await r.json();
    if (!data || typeof data.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(data.id))
      return {outcome:'retry',error:'missing_receipt'};
    return {outcome:'sent',provider_id:data.id};
  } catch { return {outcome:'retry',error:'unconfirmed'}; }
}

// A receipt check never initiates another send, even when the key is send-only.
export async function readTicketReceipt(providerId, env, fetchImpl = fetch) {
  if (!env.RESEND_API_KEY || typeof providerId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(providerId)) return 'unavailable';
  try {
    const r = await fetchImpl(API + '/' + providerId, {method:'GET',cache:'no-store',redirect:'error',
      headers:{Authorization:'Bearer ' + env.RESEND_API_KEY},signal:AbortSignal.timeout(5000)});
    if (r.status === 401 || r.status === 403) return 'unavailable';
    if (!r.ok) return null;
    const data = await r.json();
    if (data.id !== providerId) return null;
    return ['sent','delivered','bounced','complained','opened','clicked','failed','suppressed','delivery_delayed','queued'].includes(data.last_event)
      ? data.last_event : null;
  } catch { return null; }
}
