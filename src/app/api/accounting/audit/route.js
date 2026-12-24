// v55.83-QI — 🧾 AUDIT TRAIL (Max, Nov 7 12:33: "should be audit of whoever
// changes or matches or creates or validates etc.. separate audit record
// also permissioning"). Read-only merge of the hub's append-only audit log
// and the bill event trail, newest first, with actor names resolved.
// Viewing needs its own permission: audit.view (super admins always pass).
// There is NO write action here — audit rows cannot be edited or deleted
// through the app, by anyone.
import { payrollBillScope, payrollFilteredDb, requestNamesPayroll } from '../../../../lib/payroll-bills'; // v55.83-ZD
import { verifiedCaller } from '../../../../lib/verified-caller'; // v55.83-WQ — the route acts only for the verified signed-in person
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPermission, userHasPermission } from '../../../../lib/server-permissions';
import { addAuditSubjects, auditContext } from '../../../../lib/audit-subjects-server'; // v55.83-TH — plain names instead of ids (YC: + labels)
import { describeAudit } from '../../../../lib/audit-words'; // v55.83-YC — the search also finds the plain sentence

function db() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
}

export async function POST(req) {
  try {
    var body = await req.json();
    var d = db();
    var whoWQ = await verifiedCaller(req, body, createClient); // v55.83-WQ (Codex 21 Nov, F3): never a user_id from the request
    if (whoWQ.error) { return NextResponse.json({ ok: false, error: whoWQ.error }, { status: whoWQ.status || 401 }); }
    var userId = whoWQ.userId;
    // v55.83-ZD — payroll bills: SUPER ADMIN ONLY. Who is calling + the payroll list, read once (fails closed); for anyone else a request
    // naming a payroll bill / wire package is "not found", and every read below leaves payroll out (so every total excludes it).
    var payZD = await payrollBillScope(d, userId); if (payZD.error) { return Response.json({ ok: false, error: payZD.error }, { status: payZD.status }); }
    if (requestNamesPayroll(payZD, body)) { return Response.json({ ok: false, error: 'Not found.' }, { status: 404 }); }
    d = payrollFilteredDb(d, payZD);
    if (!userId) { return NextResponse.json({ ok: false, error: 'user_id required.' }, { status: 401 }); }
    var gateP1 = await assertPermission(d, userId, 'accounting.view', req); // v55.83-RE — P1 first
    if (!gateP1.ok) { return NextResponse.json({ ok: false, error: 'This needs "Accounting Access" (P1) — grant it in Settings → 🏦 Banking & Accounting Access.' }, { status: gateP1.status || 403 }); }
    var gate = await assertPermission(d, userId, 'audit.view', req);
    if (!gate.ok) { return NextResponse.json({ ok: false, error: 'The Audit Trail needs the "Audit: View Trail" permission — grant it in Settings → Module Access.' }, { status: gate.status || 403 }); }

    if (body.action !== 'list') { return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 }); }
    var limit = Math.min(Math.max(Number(body.limit) || 200, 20), 500);

    var rows = [];
    // v55.83-RL (Max, Nov 9 12:17: "did we create audit of approvals of wires and approvals of bills ... so we have records of who
    // checked") — a scope picks the record straight from the database (not only the newest few hundred rows)
    var scope = String(body.scope || 'all');
    var hq = d.from('hub_audit_log').select('at, actor_id, action, entity, entity_id, details');
    if (scope === 'wires') { hq = hq.in('entity', ['wire_package', 'wire_audit', 'bank_transaction']).like('action', '%wire%'); }
    if (scope === 'bills') { hq = hq.in('entity', ['vendor_bill', 'vendor_bill_payment']); }
    var hub = await hq.order('at', { ascending: false }).limit(limit);
    if (hub.error && /hub_audit_log/.test(hub.error.message || '')) {
      return NextResponse.json({ ok: false, needs_sql: true, error: 'Run sql/v55-83-QI-audit-log.sql first — the audit table does not exist yet.' }, { status: 503 });
    }
    (hub.data || []).forEach(function (r) { rows.push({ at: r.at, actor_id: r.actor_id, action: r.action, entity: r.entity, entity_id: r.entity_id, details: r.details, source: 'hub' }); });
    if (scope !== 'wires') try {
      var ev = await d.from('vendor_bill_events').select('created_at, actor_id, kind, bill_id, details').order('created_at', { ascending: false }).limit(limit);
      var billIds = {};
      (ev.data || []).forEach(function (e) { if (e.bill_id) { billIds[e.bill_id] = true; } });
      var bMap = {};
      var bIdList = Object.keys(billIds).slice(0, 300);
      if (bIdList.length) {
        var bq = await d.from('vendor_bills').select('id, vendor_name, bill_number').in('id', bIdList);
        (bq.data || []).forEach(function (b) { bMap[b.id] = (b.vendor_name || '') + (b.bill_number ? ' · ' + b.bill_number : ''); });
      }
      (ev.data || []).forEach(function (e) {
        rows.push({ at: e.created_at, actor_id: e.actor_id, action: 'bill_' + e.kind, entity: 'vendor_bill', entity_id: e.bill_id, subject: bMap[e.bill_id] || null, details: e.details, source: 'bill_events' });
      });
    } catch (eE) { /* bill events optional */ }

    rows.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    rows = rows.slice(0, limit);
    // Audit Trail has no per-document scope check. Keep the actor and action
    // but never expose raw invoice changes through subjects, search or JSON.
    // Scoped US editors can open the verified individual invoice history.
    var rights = gate.ctx;
    var invoiceValues = rights && (rights.isSuperAdmin === true || (!rights.readError &&
      !['accountant','client','customer','vendor'].includes(rights.role) &&
      userHasPermission(rights,'invoices.view') && ['invoices.create','invoices.edit','invoices.approve']
        .some(function (key) { return userHasPermission(rights,key); })));
    if (!invoiceValues) rows.forEach(function (r) {
      if (!/^(?:accounting_invoice(?:s|_items?)?|preload_invoice|nextrade_invoice_evidence)$/.test(r.entity)) return;
      r.details = null;
      r.values_restricted = true;
    });

    // resolve actor names (fail-soft)
    var names = {};
    try {
      var ids = {}; rows.forEach(function (r) { if (r.actor_id) { ids[r.actor_id] = true; } });
      var idl = Object.keys(ids);
      for (var i = 0; i < idl.length; i += 150) {
        var batch = idl.slice(i, i + 150);
        // the Hub's people live in "users" (same ids as sign-in); "profiles" kept as a fallback
        var ur = await d.from('users').select('id, name, email').in('id', batch);
        (ur.data || []).forEach(function (p) { names[p.id] = p.name || p.email; });
        var missing = batch.filter(function (id) { return !names[id]; });
        if (missing.length) {
          var pr = await d.from('profiles').select('id, name, email').in('id', missing);
          (pr.data || []).forEach(function (p) { names[p.id] = p.name || p.email; });
        }
      }
    } catch (eN) {}
    rows.forEach(function (r) { r.who = r.actor_id ? (names[r.actor_id] || 'User name unavailable') : 'The Hub (automatic)'; });
    try { await addAuditSubjects(d, rows.filter(function (r) { return !r.values_restricted; })); } catch (eS) { /* names are a nicety — the record still shows */ }

    // v55.83-YC — the category labels and Wave account names the plain sentences need (fail-soft: a missing name shows the key in words)
    var ctx = { cat: {}, wave: {} };
    try { ctx = await auditContext(d, rows); } catch (eC) { /* names are a nicety */ }
    var q = String(body.q || '').trim().toLowerCase();
    if (q) {
      rows = rows.filter(function (r) {
        var dw = { sentence: '', facts: [] }; try { dw = describeAudit(r, ctx); } catch (eD) { /* search the raw text only */ }
        return (dw.sentence + ' ' + dw.facts.join(' ') + ' ' + String(r.action).replace(/_/g, ' ') + ' ' + String(r.who) + ' ' + String(r.subject || '') + ' ' + String(r.entity_id || '') + ' ' + JSON.stringify(r.details || {}) + ' ' + JSON.stringify(r.refs || {})).toLowerCase().indexOf(q) >= 0;
      });
    }
    return NextResponse.json({ ok: true, rows: rows, count: rows.length, ctx: ctx });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e && e.message) || 'Server error' }, { status: 500 });
  }
}

