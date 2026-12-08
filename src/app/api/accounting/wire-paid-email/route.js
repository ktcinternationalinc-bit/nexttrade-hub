// Bills-paid email (Max 8 Dec 2026: "Yes, build it" — by hand, the vendor's email on file or typed in, all wires).
// A person opens a wire, presses ✉ Email, checks the draft and presses Send. Nothing is ever sent by itself.
// Actions:
//   suggest — for the bills of one wire: the addresses we know per vendor (Vendor contacts, the address a past paid-email went to,
//             the address the vendor emailed a bill from) + every paid-email already sent for these bills
//   send    — sends the email the person approved (Resend, same as ✉ Compose elsewhere), then writes it on EACH bill's history
//             (vendor_bill_events kind wire_paid_email_sent) and the audit trail. Refused unless every bill belongs to that wire.
// Who: signed in, and may see that kind of wire — Wires (View / Prepare / Sign Off / Send) for vendor and bank wires, the RTM Wires
// screen's own rights for an RTM wire; super admin always. Payroll bills follow the payroll rule (hidden = refused).
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { audit } from '../../../../lib/audit-server';
import { paidEmailProblem, vendorKey, isEmail } from '../../../../lib/wire-paid-email';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

var UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function fail(error, status) { return Response.json({ ok: false, error: error }, { status: status || 400 }); }
function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }
function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }); }

function canUse(perms, kind) {
  if (perms.isSuperAdmin === true) { return true; }
  var has = function (k) { return userHasPermission(perms, k) === true; };
  if (kind === 'rtm') {
    return (has('company.rtm.wires') || (has('accounting.view') && has('accounting.view_totals')))
      && (has('company.rtm.view') || has('company.rtm.manage')) && (has('bills.view') || has('bills.manage'));
  }
  return has('wires.view') || has('wires.prepare') || has('wires.signoff') || has('wires.send');
}

// the bill ids that really belong to this wire (never trust the list the screen sends)
async function billsOfWire(db, wire) {
  if (wire.kind === 'package') {
    var pl = await db.from('wire_package_lines').select('bill_id').eq('package_id', wire.id);
    if (pl.error) { return { error: pl.error.message }; }
    return { ids: (pl.data || []).map(function (x) { return x.bill_id; }) };
  }
  if (wire.kind === 'bank') {
    var bp = await db.from('vendor_bill_payments').select('bill_id, voided').eq('bank_transaction_id', wire.id);
    if (bp.error) { return { error: bp.error.message }; }
    return { ids: (bp.data || []).filter(function (x) { return x.voided !== true; }).map(function (x) { return x.bill_id; }) };
  }
  var rp = await db.from('rtm_wire_plans').select('allocations, status').eq('id', wire.id).maybeSingle();
  if (rp.error) { return { error: rp.error.message }; }
  if (!rp.data) { return { ids: [] }; }
  return { ids: (Array.isArray(rp.data.allocations) ? rp.data.allocations : []).map(function (a) { return a && a.bill_id; }).filter(Boolean) };
}

export async function POST(req) {
  var body = null;
  try { body = await req.json(); } catch (eJ) { return fail('The request could not be read.'); }
  if (['suggest', 'send'].indexOf(body && body.action) < 0) { return fail('Unknown action.'); }
  var who = await verifiedCaller(req, body, createClient);
  if (who.error) { return fail(who.error, who.status || 401); }
  var raw = admin();
  var perms = await loadUserPermissions(raw, who.userId);
  if (perms.readError) { return fail('Permissions could not be read — nothing was sent.', 503); }
  var wire = body.wire || {};
  if (['package', 'bank', 'rtm'].indexOf(wire.kind) < 0 || !wire.id) { return fail('Which wire is this for? Open the wire again.'); }
  if (wire.kind !== 'bank' && !UUID.test(String(wire.id))) { return fail('That wire id is not valid.'); }
  if (!canUse(perms, wire.kind)) { return fail(wire.kind === 'rtm' ? 'Emailing an RTM wire needs the RTM Wires rights.' : 'Emailing a wire needs Wires: View (or Prepare / Sign Off / Send).', 403); }
  var payroll = await payrollBillScope(raw, who.userId);
  if (payroll.error) { return fail(payroll.error, payroll.status || 403); }
  var db = payrollFilteredDb(raw, payroll);

  var asked = (Array.isArray(body.bill_ids) ? body.bill_ids : []).map(String).filter(function (x) { return UUID.test(x); });
  if (!asked.length || asked.length > 200) { return fail('The email must list the bills of this wire.'); }
  var own = await billsOfWire(raw, wire);
  if (own.error) { return fail('Could not read the wire: ' + own.error, 503); }
  var ownSet = {}; own.ids.forEach(function (x) { ownSet[String(x)] = true; });
  var stray = asked.filter(function (x) { return !ownSet[x]; });
  if (stray.length) { return fail(stray.length + ' of the bills are not on this wire any more. Open the wire again — nothing was sent.', 409); }
  var bq = await db.from('vendor_bills').select('id, vendor_name, bill_number').in('id', asked);
  if (bq.error) { return fail('Could not read the bills: ' + bq.error.message, 503); }
  var bills = bq.data || [];
  if (bills.length !== asked.length) { return fail('Some of these bills cannot be opened with your rights — nothing was sent.', 403); }

  if (body.action === 'suggest') {
    var byVendor = {}; var nameOf = {};
    bills.forEach(function (b) { var k = vendorKey(b.vendor_name); nameOf[k] = b.vendor_name; byVendor[k] = byVendor[k] || []; });
    function addSug(k, email, source) {
      var e = String(email || '').trim().toLowerCase();
      if (!byVendor[k] || !isEmail(e)) { return; }
      if (byVendor[k].some(function (s) { return s.email === e; })) { return; }
      byVendor[k].push({ email: e, source: source });
    }
    // 1. Vendor contacts (Shipping → Vendors)
    var vc = await raw.from('vendor_contacts').select('company_name, email, is_active');
    (vc.data || []).forEach(function (c) { if (c.is_active !== false) { addSug(vendorKey(c.company_name), c.email, 'Vendor contacts'); } });
    // 2 + 3. what earlier emails used: a paid-email we sent, or the address the vendor sent a bill from
    var names = Object.keys(nameOf).map(function (k) { return nameOf[k]; });
    var sameVendor = await raw.from('vendor_bills').select('id, vendor_name').in('vendor_name', names).limit(2000);
    var vById = {}; (sameVendor.data || []).forEach(function (b) { vById[b.id] = vendorKey(b.vendor_name); });
    var vIds = Object.keys(vById);
    if (vIds.length) {
      var ev = await raw.from('vendor_bill_events').select('bill_id, kind, details, created_at').in('bill_id', vIds.slice(0, 1000))
        .in('kind', ['wire_paid_email_sent', 'email_ingested']).order('created_at', { ascending: false }).limit(500);
      (ev.data || []).forEach(function (e) {
        var k = vById[e.bill_id]; var d = e.details || {};
        if (e.kind === 'wire_paid_email_sent') { (Array.isArray(d.to) ? d.to : []).forEach(function (t) { addSug(k, t, 'Used for an earlier paid-email'); }); }
        else { var m = String(d.from || '').match(/[^\s<>"]+@[^\s<>"]+/); if (m) { addSug(k, m[0], 'The vendor emailed a bill from it'); } }
      });
    }
    // every paid-email already sent for THESE bills
    var sent = await raw.from('vendor_bill_events').select('bill_id, actor_id, details, created_at').in('bill_id', asked).eq('kind', 'wire_paid_email_sent').order('created_at', { ascending: false }).limit(200);
    var actorIds = {}; (sent.data || []).forEach(function (s) { if (s.actor_id) { actorIds[s.actor_id] = true; } });
    var nm = {};
    if (Object.keys(actorIds).length) {
      var us = await raw.from('users').select('id, name, email').in('id', Object.keys(actorIds));
      (us.data || []).forEach(function (u) { nm[u.id] = u.name || u.email || 'someone'; });
    }
    var seenSend = {}; var history = [];
    (sent.data || []).forEach(function (s) {
      var d = s.details || {}; var key = d.send_id || (s.created_at + '|' + (d.to || []).join(','));
      if (seenSend[key]) { seenSend[key].bill_ids.push(s.bill_id); return; }
      seenSend[key] = { at: s.created_at, by: nm[s.actor_id] || 'someone', to: d.to || [], cc: d.cc || [], subject: d.subject || '', wire: d.wire || null, bill_ids: [s.bill_id] };
      history.push(seenSend[key]);
    });
    var out = {}; Object.keys(byVendor).forEach(function (k) { out[k] = byVendor[k]; });
    return Response.json({ ok: true, suggestions: out, history: history });
  }

  // send
  var p = { to: Array.isArray(body.to) ? body.to.map(function (x) { return String(x).trim().toLowerCase(); }) : [],
    cc: Array.isArray(body.cc) ? body.cc.map(function (x) { return String(x).trim().toLowerCase(); }).filter(Boolean) : [],
    subject: String(body.subject || '').trim().substring(0, 300), body: String(body.body || ''), bill_ids: asked, wire: wire };
  var problem = paidEmailProblem(p);
  if (problem) { return fail(problem); }
  var KEY = process.env.RESEND_API_KEY;
  if (!KEY) { return fail('Email is not set up on the Hub (RESEND_API_KEY missing in Vercel). Nothing was sent.', 503); }
  var FROM = process.env.NOTIFICATION_FROM_EMAIL || 'notifications@ktcus.com';
  var me = await raw.from('users').select('name, email').eq('id', who.userId).maybeSingle();
  var myName = (me.data && (me.data.name || me.data.email)) || 'KTC International';
  var replyTo = me.data && isEmail(me.data.email) ? me.data.email : null;
  var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  var html = '<div style="font-family:Consolas,Menlo,monospace;font-size:13px;line-height:1.6;color:#0f172a;white-space:pre-wrap">' + esc(p.body) + '</div>'
    + '<div style="margin-top:20px;font-family:Arial,sans-serif;font-size:11px;color:#64748b">Sent by ' + esc(myName) + ' via NextTrade Hub · KTC International</div>';
  var payload = { from: 'KTC International <' + FROM + '>', to: p.to, subject: p.subject, html: html, text: p.body };
  if (p.cc.length) { payload.cc = p.cc; }
  if (replyTo) { payload.reply_to = replyTo; }
  var res = null; var rj = {};
  try {
    res = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY }, body: JSON.stringify(payload) });
    rj = await res.json().catch(function () { return {}; });
  } catch (eS) { return fail('The email service did not answer (' + ((eS && eS.message) || 'network') + '). Nothing was sent — try again.', 502); }
  if (!res.ok) { return fail('The email was NOT sent: ' + (rj.message || ('email service error ' + res.status)), 502); }

  var sendId = rj.id || ('local-' + Date.now());
  var wireRec = { kind: wire.kind, id: String(wire.id), label: String(wire.label || '').substring(0, 80), date: String(wire.date || '').substring(0, 10), amount: r2(wire.amount), reference: String(wire.reference || '').substring(0, 80) };
  var rows = asked.map(function (bid) { return { bill_id: bid, kind: 'wire_paid_email_sent', actor_id: who.userId, details: { send_id: sendId, to: p.to, cc: p.cc, subject: p.subject, wire: wireRec } }; });
  var ins = await raw.from('vendor_bill_events').insert(rows);
  try {
    await raw.from('messages').insert({ channel: 'email', direction: 'outbound', from_address: FROM, to_address: p.to.join(', '), subject: p.subject, body: p.body.substring(0, 5000), status: 'sent', sent_by: who.userId, resend_id: rj.id || null });
  } catch (eM) { /* the messages log is optional */ }
  await audit(raw, who.userId, 'wire_paid_email_sent', 'wire_' + wire.kind, String(wire.id), { to: p.to, cc: p.cc, subject: p.subject, bills: asked.length, send_id: sendId });
  return Response.json({ ok: true, sent: true, id: rj.id || null, to: p.to, recorded: !ins.error,
    warning: ins.error ? 'The email WAS sent, but it could not be written on the bills (' + ins.error.message + ').' : '' });
}
