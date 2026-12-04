// Super-admin watch (Max, 4 Dec 2026) — the third audit: bills the Hub / AI flagged (at any time) and what was paid on them,
// plus anything out of normal for a customer or vendor. SUPER ADMIN ONLY (verified sign-in + role read from the database;
// a failed read refuses). READ ONLY: no table is written, no flag or bill is changed. SWC-safe: var + string concatenation only.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions } from '../../../../lib/server-permissions';
import { fetchAllRows } from '../../../../lib/profitability-load-server';
import { WATCH_BUILD, flaggedBillRows, watchFindings } from '../../../../lib/super-admin-watch';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY); }
function out(body, status) { return NextResponse.json(Object.assign({ build: WATCH_BUILD }, body), { status: status || 200, headers: { 'Cache-Control': 'no-store' } }); }

export async function POST(req) {
  var body = {};
  try { body = (await req.json()) || {}; } catch (eB) { body = {}; }
  var who = await verifiedCaller(req, body, createClient);
  if (who.error) { return out({ ok: false, error: who.error }, who.status || 401); }
  var db = admin();
  var ctx = await loadUserPermissions(db, who.userId);
  if (ctx.readError) { return out({ ok: false, error: 'Your access could not be read right now — nothing shown. Try again.' }, 503); }
  if (ctx.isSuperAdmin !== true) { return out({ ok: false, error: 'This page is for the super admin only.' }, 403); }
  var action = String(body.action || 'load');
  if (action !== 'load') { return out({ ok: false, error: 'Unknown action.' }, 400); }
  try {
    var all = fetchAllRows;
    var bills = await all(function () { return db.from('vendor_bills').select('id, vendor_name, bill_number, bill_date, total_amount, category, record_status, validation_status, validated_by, validated_at, release_number, disputed, dispute_reason, price_check_status, price_check, price_check_at, price_resolved_by, price_resolved_at, price_resolved_note').order('id'); });
    var events = await all(function () { return db.from('vendor_bill_events').select('bill_id, kind, actor_id, details, created_at').order('created_at'); });
    var payments = await all(function () { return db.from('vendor_bill_payments').select('bill_id, amount, paid_date, voided').order('id'); });
    var audits = await all(function () { return db.from('hub_audit_log').select('action, entity_id, actor_id, details, created_at').eq('action', 'bill_price_resolution_cleared').order('created_at'); });
    var users = await all(function () { return db.from('users').select('id, name, email').order('id'); });
    var invoices = await all(function () { return db.from('accounting_invoices').select('id, invoice_number, accounting_customer_id, invoice_date, total_amount, amount_paid, terms, notes, record_status, is_historical, release_number').order('id'); });
    var items = await all(function () { return db.from('accounting_invoice_items').select('invoice_id, description, quantity, unit_price, line_total, wave_product_name').order('id'); });
    var customers = await all(function () { return db.from('accounting_customers').select('id, company_name, contact_name').order('id'); });
    var egypt = await all(function () { return db.from('invoices').select('id, order_number, customer_id, customer_name, customer_name_en, invoice_date, total_amount, total_collected, amount_paid').order('id'); });
    var userNames = {}; users.forEach(function (u) { userNames[u.id] = u.name || u.email || null; });
    var input = { bills: bills, events: events, payments: payments, audits: audits, userNames: userNames, invoices: invoices, items: items, customers: customers, egyptInvoices: egypt };
    return out({ ok: true, generated_at: new Date().toISOString(), flagged_bills: flaggedBillRows(input), findings: watchFindings(input),
      counts: { bills: bills.length, invoices: invoices.length, egypt_invoices: egypt.length } });
  } catch (e) {
    return out({ ok: false, error: 'The watch list could not be read: ' + ((e && e.message) || 'error') + '. Nothing was changed.' }, 503);
  }
}
