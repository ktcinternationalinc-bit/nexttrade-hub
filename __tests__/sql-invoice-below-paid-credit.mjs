// Invoice total below what is paid -> the extra becomes an open customer credit (Max, 10 Dec 2026).
// Runs the REAL sql/us-invoice-edit.sql (the live editor function, unchanged) and the REAL sql/v55-83-invoice-below-paid-credit.sql
// in a disposable in-memory Postgres (PGlite), with the live trigger guards copied as read on 10 Dec 2026. Synthetic rows only.
// RUN: PGLITE_DIR=D:/GITHUB/_test-tools/pglite node __tests__/sql-invoice-below-paid-credit.mjs
// OR on a real Postgres 16 server: EMBEDDED_PG_DIR=D:/GITHUB/_test-tools/epg node __tests__/sql-invoice-below-paid-credit.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(path.join(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'));
const { PGlite } = require('@electric-sql/pglite');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const check = (l, c, x) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ FAIL: ' + l + '  ' + JSON.stringify(x === undefined ? '' : x).slice(0, 600)); } };
const EPG = process.env.EMBEDDED_PG_DIR || '';
console.log('Invoice below paid -> customer credit: the real SQL in ' + (EPG ? 'a real Postgres server (embedded-postgres)' : 'PGlite'));

// A throwaway real Postgres server with the same small interface the checks use (exec / query / transaction / close).
async function realPostgres() {
  const req = createRequire(path.join(EPG, 'package.json'));
  const EmbeddedPostgres = (await import('file://' + req.resolve('embedded-postgres').replace(/\\/g, '/'))).default;
  const pg = req('pg');
  const dataDir = path.join(EPG, 'data-belowpaid-' + Date.now());
  const port = 54000 + Math.floor(Math.random() * 900);
  const server = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password: 'test-only', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'] });
  await server.initialise(); await server.start();
  const client = new pg.Client({ host: 'localhost', port, user: 'postgres', password: 'test-only', database: 'postgres' });
  await client.connect();
  const q = (sql, params) => client.query(sql, params || []);
  return {
    exec: (sql) => client.query(sql),
    query: q,
    transaction: async (fn) => {
      await client.query('begin');
      try { const out = await fn({ query: q, exec: (sql) => client.query(sql) }); await client.query('commit'); return out; }
      catch (e) { await client.query('rollback'); throw e; }
    },
    close: async () => { try { await client.end(); } catch (e0) { /* */ } try { await server.stop(); } catch (e1) { /* */ } try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e2) { /* throwaway test folder made above */ } },
  };
}

const V1 = fs.readFileSync(path.join(root, 'sql/us-invoice-edit.sql'), 'utf8');
const V2 = fs.readFileSync(path.join(root, 'sql/v55-83-invoice-below-paid-credit.sql'), 'utf8');
const USB = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const ACTOR = '99999999-9999-9999-9999-999999999999';
const CUST = 'c0000000-0000-0000-0000-000000000001', CUST2 = 'c0000000-0000-0000-0000-000000000002';
const BIZ = 'b0000000-0000-0000-0000-000000000001';
let seq = 0;
const uid = (p) => { seq++; return p + '0000000-0000-0000-0000-' + String(seq).padStart(12, '0'); };

async function fresh() {
  const db = EPG ? await realPostgres() : new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role; -- as Supabase does
    create table public.hub_audit_log (id uuid primary key default gen_random_uuid(), at timestamptz not null default now(), actor_id uuid, action text not null, entity text, entity_id text, details jsonb, created_at timestamptz not null default now());
    create table public.accounting_customers (id uuid primary key default gen_random_uuid(), business_id uuid, company_name text not null, wave_business_id text, wave_customer_id text);
    create table public.accounting_invoices (id uuid primary key default gen_random_uuid(), business_id uuid, invoice_number text, accounting_customer_id uuid, invoice_date date, due_date date, notes text, terms text,
      total_amount numeric(14,2) default 0, amount_paid numeric(14,2) default 0, balance_due numeric(14,2), payment_status text default 'unpaid', approval_status text default 'draft', ready_for_wave boolean default false,
      approved_by uuid, approved_at timestamptz, created_by uuid, updated_by uuid, created_at timestamptz default now(), updated_at timestamptz default now(), wave_invoice_id text, wave_sync_status text default 'not_synced',
      source text default 'hub', is_historical boolean default false, wave_imported_paid numeric default 0, record_status text default 'active', archived_at timestamptz, archived_by uuid, void_reason text,
      last_synced_at timestamptz, last_synced_hash text, wave_status text, currency text default 'USD', wave_business_id text, release_number text, po_so_number text, closed_reason text, closed_amount numeric, closed_at timestamptz);
    create table public.accounting_invoice_items (id uuid primary key default gen_random_uuid(), business_id uuid, invoice_id uuid not null, description text, quantity numeric(14,3) default 1, unit_price numeric(14,2) default 0,
      line_total numeric(14,2) default 0, sku text, product_ref text, sort_order integer default 0, created_at timestamptz default now(), wave_business_id text, wave_product_id text, wave_product_name text, wave_product_source text);
    create table public.accounting_invoice_payments (id uuid primary key default gen_random_uuid(), business_id uuid, accounting_invoice_id uuid, accounting_customer_id uuid, amount numeric not null default 0, payment_date date,
      source text default 'plaid_match', bank_transaction_id uuid, payment_match_id uuid, wave_payment_id text, sync_status text default 'pending_wave_sync', memo text, created_by uuid, created_at timestamptz default now(),
      updated_at timestamptz default now(), wave_business_id text, voided boolean default false, voided_at timestamptz, voided_by uuid, wave_invoice_id text, wave_customer_id text, last_synced_at timestamptz, sync_error text);
    create unique index uq_invpay_bank_txn_per_invoice on public.accounting_invoice_payments (accounting_invoice_id, bank_transaction_id) where (bank_transaction_id is not null);
    create unique index uq_invpay_wave_id on public.accounting_invoice_payments (wave_payment_id) where (wave_payment_id is not null);
    create table public.payment_matches (id uuid primary key default gen_random_uuid(), business_id uuid, bank_transaction_id uuid not null, invoice_id uuid not null, matched_amount numeric(14,2) not null, match_type text default 'full',
      is_manual_override boolean default false, notes text, matched_by uuid, matched_at timestamptz default now(), created_by uuid, updated_by uuid, created_at timestamptz default now(), updated_at timestamptz default now(),
      accounting_customer_id uuid, wave_business_id text, voided boolean default false, voided_at timestamptz, voided_by uuid);
    create table public.customer_credits (id uuid primary key default gen_random_uuid(), business_id uuid, customer_id uuid, source_transaction_id uuid, amount numeric not null, status text default 'open', applied_to_invoice_id uuid,
      notes text, created_by uuid, updated_by uuid, created_at timestamptz default now(), updated_at timestamptz default now(), accounting_customer_id uuid, wave_business_id text);
    create table public.bank_transactions (id uuid primary key default gen_random_uuid(), plaid_transaction_id text not null default gen_random_uuid()::text, date date not null default '2026-10-01', amount numeric(12,2) not null default 0,
      pending boolean default false, account_id text default 'acct-chase', matched_invoice_id uuid, business_id uuid, posted_date date, direction text default 'in', amount_abs numeric(14,2), review_status text default 'reviewed',
      linked_id uuid, transfer_group_id uuid, wave_business_id text);
    create table public.pl_invoice_terms (invoice_id uuid primary key, basis text, embedded_transport numeric, updated_by text, updated_at timestamptz not null default now(), shipping_terms text, shipping_cost_estimate numeric);
    create table public.wave_products (id uuid primary key default gen_random_uuid(), wave_business_id text not null, wave_product_id text not null, name text, is_archived boolean);
    create table public.party_money_entries (id uuid primary key default gen_random_uuid(), kind text, bank_transaction_id uuid);
    create table public.vendor_credit_applications (id uuid primary key default gen_random_uuid(), kind text, bank_transaction_id uuid, voided boolean default false);
    create table public.cash_entries (id uuid primary key default gen_random_uuid(), deposit_bank_transaction_id uuid, voided boolean default false);
    grant all on all tables in schema public to anon, authenticated, service_role;

    create function public.set_updated_at() returns trigger language plpgsql as $f$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $f$;
    create trigger trg_ai_updated before update on public.accounting_invoices for each row execute function public.set_updated_at();
    create trigger trg_invpay_updated before update on public.accounting_invoice_payments for each row execute function public.set_updated_at();
    create trigger trg_pm_updated before update on public.payment_matches for each row execute function public.set_updated_at();
    create trigger trg_cc_updated before update on public.customer_credits for each row execute function public.set_updated_at();
    -- live guards (read 10 Dec 2026)
    CREATE FUNCTION public.hub_cash_account() RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $f$ SELECT 'manual-acct-cash-on-hand-us'::text $f$;
    CREATE FUNCTION public.hub_bank_line_exclusive_use(p_line uuid) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $f$
    DECLARE v_n int;
    BEGIN
      IF p_line IS NULL THEN RETURN NULL; END IF;
      IF to_regclass('public.vendor_credit_applications') IS NOT NULL THEN
        EXECUTE 'select count(*) from public.vendor_credit_applications where kind = ''refund'' and bank_transaction_id = $1 and voided is not true' INTO v_n USING p_line;
        IF v_n > 0 THEN RETURN 'a vendor credit refund'; END IF; END IF;
      IF to_regclass('public.cash_entries') IS NOT NULL THEN
        EXECUTE 'select count(*) from public.cash_entries where deposit_bank_transaction_id = $1 and voided is not true' INTO v_n USING p_line;
        IF v_n > 0 THEN RETURN 'cash taken to the bank'; END IF; END IF;
      RETURN NULL;
    END $f$;
    CREATE FUNCTION public.hub_bank_line_exclusive_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
    DECLARE v_line uuid; v_new jsonb := to_jsonb(NEW); v_old jsonb; v_use text; v_active boolean := false;
    BEGIN
      IF coalesce(current_setting('hub.cash_write', true), '') = 'on' THEN RETURN NEW; END IF;
      IF TG_OP = 'UPDATE' THEN v_old := to_jsonb(OLD); END IF;
      IF TG_TABLE_NAME = 'customer_credits' THEN
        v_line := nullif(v_new->>'source_transaction_id', '')::uuid; v_active := (v_new->>'status' IS NULL OR v_new->>'status' = 'open');
      ELSIF TG_TABLE_NAME IN ('accounting_invoice_payments', 'payment_matches') THEN
        v_line := nullif(v_new->>'bank_transaction_id', '')::uuid; v_active := coalesce((v_new->>'voided')::boolean, false) IS NOT TRUE;
      ELSE v_line := nullif(v_new->>'bank_transaction_id', '')::uuid; v_active := true;
      END IF;
      IF NOT v_active OR v_line IS NULL THEN RETURN NEW; END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended('hub-bank-line:' || v_line::text, 0));
      v_use := public.hub_bank_line_exclusive_use(v_line);
      IF v_use IS NOT NULL THEN RAISE EXCEPTION 'HUB_GUARD: this bank line is % — undo that first; then it can be allocated.', v_use; END IF;
      RETURN NEW;
    END $f$;
    CREATE FUNCTION public.hub_cash_link_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
    BEGIN
      IF coalesce(current_setting('hub.cash_write', true), '') = 'on' THEN RETURN NEW; END IF;
      IF NEW.bank_transaction_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.bank_transactions t WHERE t.id = NEW.bank_transaction_id AND t.account_id = public.hub_cash_account())
         AND (TG_OP = 'INSERT' OR NEW.bank_transaction_id IS DISTINCT FROM OLD.bank_transaction_id) THEN
        RAISE EXCEPTION 'HUB_GUARD: a Cash on Hand line is matched only through Accounting → Cash on Hand.';
      END IF;
      RETURN NEW;
    END $f$;
    CREATE FUNCTION public.hub_refund_line_only() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
    DECLARE v_line uuid;
    BEGIN
      IF NEW.voided IS NOT TRUE THEN v_line := NEW.bank_transaction_id; END IF;
      IF v_line IS NOT NULL AND EXISTS (SELECT 1 FROM public.party_money_entries e WHERE e.kind = 'refund' AND e.bank_transaction_id = v_line) THEN
        RAISE EXCEPTION 'HUB_GUARD: that bank line is recorded as money back from a company. Nothing was changed.';
      END IF;
      RETURN NEW;
    END $f$;
    create trigger hub_bank_line_exclusive before insert or update of bank_transaction_id, voided on public.accounting_invoice_payments for each row execute function public.hub_bank_line_exclusive_guard();
    create trigger hub_cash_link_guard before insert or update of bank_transaction_id on public.accounting_invoice_payments for each row execute function public.hub_cash_link_guard();
    create trigger hub_refund_line_only before insert or update of bank_transaction_id, voided on public.accounting_invoice_payments for each row execute function public.hub_refund_line_only();
    create trigger hub_bank_line_exclusive before insert or update of source_transaction_id, status on public.customer_credits for each row execute function public.hub_bank_line_exclusive_guard();
    create trigger hub_bank_line_exclusive before insert or update of bank_transaction_id, voided on public.payment_matches for each row execute function public.hub_bank_line_exclusive_guard();
    create trigger hub_cash_link_guard before insert or update of bank_transaction_id on public.payment_matches for each row execute function public.hub_cash_link_guard();
    insert into public.accounting_customers (id, business_id, company_name, wave_business_id) values ('${CUST}', '${BIZ}', 'Test Buyer One', '${USB}'), ('${CUST2}', '${BIZ}', 'Test Buyer Two', '${USB}');
  `);
  return db;
}

// one invoice with lines and payments (each payment on its own deposit, with its Bank Review match row)
async function seed(db, o) {
  const inv = uid('a');
  const lines = o.lines || [[100, 10], [1, 500]];
  const total = lines.reduce((s, l) => s + Math.round(l[0] * l[1] * 100) / 100, 0);
  await db.query(`insert into public.accounting_invoices (id, business_id, invoice_number, accounting_customer_id, invoice_date, total_amount, amount_paid, balance_due, payment_status, approval_status,
      wave_invoice_id, wave_imported_paid, currency, wave_business_id, release_number) values ($1, $2, $3, $4, '2026-10-01', $5, 0, $5, 'unpaid', $6, $7, $8, $9, $10, '1002-9001')`,
    [inv, BIZ, o.number || 'TEST 1', o.customer || CUST, total, o.approval || 'draft', o.waveInvoice || null, o.waveImported || 0, o.currency || 'USD', o.business || USB]);
  const itemIds = [];
  for (let i = 0; i < lines.length; i++) {
    const id = uid('e'); itemIds.push(id);
    await db.query(`insert into public.accounting_invoice_items (id, business_id, invoice_id, description, quantity, unit_price, line_total, sort_order) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, BIZ, inv, 'Synthetic line ' + (i + 1), lines[i][0], lines[i][1], Math.round(lines[i][0] * lines[i][1] * 100) / 100, i]);
  }
  const pays = [];
  for (const p of (o.pays || [])) {
    const dep = p.noBank ? null : uid('d'); const pid = uid('f'); const mid = p.noBank ? null : uid('9');
    // a Cash on Hand line is written only by the cash screen's own functions, which switch hub.cash_write on (as live)
    await db.transaction(async (tx) => {
    if (p.account) { await tx.query("select set_config('hub.cash_write', 'on', true)"); }
    if (dep) {
      await tx.query(`insert into public.bank_transactions (id, date, posted_date, amount, amount_abs, review_status, pending, account_id, business_id, wave_business_id) values ($1, $2, $2, $3, $3, $4, $5, $6, $7, $8)`,
        [dep, p.date || '2026-10-05', p.amount, p.review || 'reviewed', p.pending === true, p.account || 'acct-chase', BIZ, USB]);
      await tx.query(`insert into public.payment_matches (id, business_id, wave_business_id, bank_transaction_id, invoice_id, accounting_customer_id, matched_amount, match_type) values ($1, $2, $3, $4, $5, $6, $7, 'partial')`,
        [mid, BIZ, USB, dep, inv, o.customer || CUST, p.amount]);
    }
    await tx.query(`insert into public.accounting_invoice_payments (id, business_id, wave_business_id, accounting_invoice_id, accounting_customer_id, amount, payment_date, source, bank_transaction_id, payment_match_id, wave_payment_id, sync_status, created_at)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [pid, BIZ, USB, inv, o.customer || CUST, p.amount, p.date || '2026-10-05', p.source || 'plaid_match', dep, mid, p.wavePayment || null, p.sync || (p.wavePayment ? 'synced' : 'pending_wave_sync'), (p.date || '2026-10-05') + 'T12:00:00Z']);
    });
    pays.push({ id: pid, dep, match: mid, amount: p.amount });
  }
  return { inv, itemIds, pays, total };
}

async function current(db, inv) {
  const r = (await db.query(`select updated_at::text as rev, (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'description', description, 'quantity', quantity, 'unit_price', unit_price,
      'wave_product_id', wave_product_id, 'wave_product_name', wave_product_name, 'wave_product_source', wave_product_source, 'sort_order', sort_order)), '[]'::jsonb) from public.accounting_invoice_items where invoice_id = $1) as original
    from public.accounting_invoices where id = $1`, [inv])).rows[0];
  return r;
}

// calls the new function as the app does (service role, one statement = one transaction)
async function edit(db, s, o) {
  const cur = await current(db, s.inv);
  const items = (o.lines || []).map((l, i) => ({ id: s.itemIds[i] || null, description: 'Synthetic line ' + (i + 1), quantity: String(l[0]), unit_price: String(l[1]) }));
  const args = [s.inv, ACTOR, o.expected || cur.rev, null, null, null, null, o.reason === undefined ? '' : o.reason, JSON.stringify(items), JSON.stringify(cur.original),
    JSON.stringify(o.details || {}), o.creditReason === undefined ? null : o.creditReason, o.creditExpected === undefined ? null : o.creditExpected];
  try {
    const out = await db.transaction(async (tx) => {
      await tx.query('set local role ' + (o.role || 'service_role'));
      return (await tx.query('select public.hub_edit_us_invoice_v2($1, $2, $3::timestamptz, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12, $13) as r', args)).rows[0].r;
    });
    return { ok: true, r: out };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}

const one = async (db, q, p) => (await db.query(q, p || [])).rows[0];
const all = async (db, q, p) => (await db.query(q, p || [])).rows;
const n = (x) => Number(x);
// every money row, so "nothing changed" is checked on all of them at once
const moneyHash = async (db) => (await one(db, `select md5(
  (select coalesce(string_agg(id || '|' || total_amount || '|' || amount_paid || '|' || coalesce(balance_due::text, '') || '|' || payment_status || '|' || approval_status || '|' || updated_at, ',' order by id), '') from public.accounting_invoices) ||
  (select coalesce(string_agg(id || '|' || amount || '|' || coalesce(voided, false) || '|' || coalesce(payment_match_id::text, '') || '|' || coalesce(sync_status, ''), ',' order by id), '') from public.accounting_invoice_payments) ||
  (select coalesce(string_agg(id || '|' || matched_amount || '|' || coalesce(voided, false), ',' order by id), '') from public.payment_matches) ||
  (select coalesce(string_agg(id || '|' || amount || '|' || status, ',' order by id), '') from public.customer_credits) ||
  (select coalesce(string_agg(id || '|' || quantity || '|' || unit_price, ',' order by id), '') from public.accounting_invoice_items) ||
  (select count(*)::text from public.hub_audit_log)) as h`)).h;
const depositAdds = async (db, dep) => n((await one(db, `select (select coalesce(sum(amount), 0) from public.accounting_invoice_payments where bank_transaction_id = $1 and voided is not true)
  + (select coalesce(sum(amount), 0) from public.customer_credits where source_transaction_id = $1 and coalesce(status, 'open') = 'open') as s`, [dep])).s);

const db = await fresh();
let err = null;
try { await db.exec(V1); } catch (e) { err = String(e.message || e); }
check('the live editor function (sql/us-invoice-edit.sql) installs', !err, err);
const v1Md5 = (await one(db, `select md5(pg_get_functiondef('public.hub_edit_us_invoice(uuid,uuid,timestamptz,date,date,text,text,text,jsonb,jsonb,jsonb)'::regprocedure)) m`)).m;
try { await db.exec(V2); } catch (e) { err = String(e.message || e); }
check('the new SQL installs', !err, err);
try { await db.exec(V2); } catch (e) { err = String(e.message || e); }
check('the new SQL runs a second time without error (re-runnable)', !err, err);
check('the old editor function is NOT changed by the new SQL', (await one(db, `select md5(pg_get_functiondef('public.hub_edit_us_invoice(uuid,uuid,timestamptz,date,date,text,text,text,jsonb,jsonb,jsonb)'::regprocedure)) m`)).m === v1Md5);
check('the SQL file deletes, drops, renames and truncates nothing', !/\b(drop|delete\s+from|truncate\s+(table\s+)?public|rename)\b/i.test(V2.replace(/--[^\n]*/g, '').replace(/revoke[^;]*;/gi, '')), null);

// ── 1. the main case: one payment of 15,000; the invoice goes from 15,000 to 13,000 → 2,000 becomes an open credit ──
{
  const s = await seed(db, { lines: [[10000, 1.5]], pays: [{ amount: 15000, date: '2026-10-05' }] });
  const before = await moneyHash(db);
  let r = await edit(db, s, { lines: [[10000, 1.1], [1, 2000]], creditExpected: 2000 });
  check('below paid with NO reason is refused', !r.ok && /below the amount already paid/.test(r.error) && /credit box/.test(r.error), r);
  check('… and nothing changed', (await moneyHash(db)) === before);
  r = await edit(db, s, { lines: [[10000, 1.1], [1, 2000]], creditReason: 'x'.repeat(501), creditExpected: 2000 });
  check('a reason over 500 characters is refused, nothing changed', !r.ok && /500 characters/.test(r.error) && (await moneyHash(db)) === before, r);
  r = await edit(db, s, { lines: [[10000, 1.1], [1, 2000]], creditReason: 'Short shipment agreed with the buyer', creditExpected: 1999 });
  check('a credit amount different from what the person saw is refused, nothing changed', !r.ok && /changed while you were editing/.test(r.error) && (await moneyHash(db)) === before, r);
  r = await edit(db, s, { lines: [[10000, 1.1], [1, 2000]], creditReason: 'Short shipment agreed with the buyer', creditExpected: 2000, details: { accounting_customer_id: CUST2 } });
  check('changing the customer at the same time is refused, nothing changed', !r.ok && /changing the customer/.test(r.error) && (await moneyHash(db)) === before, r);
  r = await edit(db, s, { lines: [[10000, 1.1], [1, 2000]], creditReason: 'Short shipment agreed with the buyer', creditExpected: 2000, expected: '2020-01-01 00:00:00+00' });
  check('an invoice changed since the editor opened is refused, nothing changed', !r.ok && /The invoice changed/.test(r.error) && (await moneyHash(db)) === before, r);

  const pBefore = await one(db, 'select count(*)::int c from public.accounting_invoice_payments');
  const mBefore = await one(db, 'select count(*)::int c from public.payment_matches');
  r = await edit(db, s, { lines: [[10000, 1.1], [1, 2000]], creditReason: '  Short shipment agreed with the buyer  ', creditExpected: 2000 });
  check('with a reason it saves', r.ok, r);
  check('the answer says 2,000.00 went to credit, paid 13,000, total 13,000', r.ok && n(r.r.credit_total) === 2000 && n(r.r.paid) === 13000 && n(r.r.total) === 13000 && r.r.credits.length === 1, r.r);
  const inv = await one(db, 'select total_amount, amount_paid, balance_due, payment_status, approval_status from public.accounting_invoices where id = $1', [s.inv]);
  check('invoice: total 13,000, paid 13,000, balance 0, status paid (paid = new total)', n(inv.total_amount) === 13000 && n(inv.amount_paid) === 13000 && n(inv.balance_due) === 0 && inv.payment_status === 'paid', inv);
  const pay = await one(db, 'select amount, voided, payment_match_id, bank_transaction_id, sync_status from public.accounting_invoice_payments where id = $1', [s.pays[0].id]);
  check('the payment row is kept (same id, same deposit) and now says 13,000', n(pay.amount) === 13000 && pay.voided === false && pay.bank_transaction_id === s.pays[0].dep && pay.sync_status === 'pending_wave_sync', pay);
  check('no payment row added or deleted (one per deposit + invoice stays true)', (await one(db, 'select count(*)::int c from public.accounting_invoice_payments')).c === pBefore.c);
  const oldM = await one(db, 'select matched_amount, voided, voided_by from public.payment_matches where id = $1', [s.pays[0].match]);
  check('the old Bank Review match row is kept with its old amount, now voided by the person', n(oldM.matched_amount) === 15000 && oldM.voided === true && oldM.voided_by === ACTOR, oldM);
  const newM = await one(db, 'select id, matched_amount, match_type, voided, bank_transaction_id, invoice_id from public.payment_matches where id = $1', [pay.payment_match_id]);
  check('a NEW match row says 13,000 (type overpayment) and the payment points to it', newM && newM.id !== s.pays[0].match && n(newM.matched_amount) === 13000 && newM.match_type === 'overpayment' && newM.voided === false && newM.bank_transaction_id === s.pays[0].dep && newM.invoice_id === s.inv, newM);
  check('match rows: one added, none deleted', (await one(db, 'select count(*)::int c from public.payment_matches')).c === mBefore.c + 1);
  const cr = await all(db, 'select * from public.customer_credits where source_transaction_id = $1', [s.pays[0].dep]);
  check('ONE open customer credit of 2,000 for the invoice customer, on the same deposit (the shape apply_credit reads)', cr.length === 1 && n(cr[0].amount) === 2000 && cr[0].status === 'open' && cr[0].accounting_customer_id === CUST && cr[0].business_id === BIZ && cr[0].wave_business_id === USB && cr[0].created_by === ACTOR, cr);
  check('the credit note names the invoice, the old and new total and the reason', cr.length === 1 && /TEST 1/.test(cr[0].notes) && /15,000\.00/.test(cr[0].notes) && /13,000\.00/.test(cr[0].notes) && /Reason: Short shipment agreed with the buyer$/.test(cr[0].notes), cr[0] && cr[0].notes);
  check('the deposit still adds up to 15,000 (payment 13,000 + credit 2,000): counted once', (await depositAdds(db, s.pays[0].dep)) === 15000);
  check('payments on the invoice add up to the new total (reports that sum payments stay right)', n((await one(db, 'select sum(amount) s from public.accounting_invoice_payments where accounting_invoice_id = $1 and voided is not true', [s.inv])).s) === 13000);
  const led = await all(db, 'select * from public.invoice_overpaid_to_credit where accounting_invoice_id = $1', [s.inv]);
  check('one history row: payment 15,000 -> 13,000, 2,000 moved, the credit, both match rows, totals, paid before, reason, who', led.length === 1 && n(led[0].payment_amount_before) === 15000 && n(led[0].payment_amount_after) === 13000 && n(led[0].moved_to_credit) === 2000
    && led[0].customer_credit_id === cr[0].id && led[0].old_match_id === s.pays[0].match && led[0].new_match_id === newM.id && n(led[0].invoice_total_before) === 15000 && n(led[0].invoice_total_after) === 13000
    && n(led[0].paid_before) === 15000 && led[0].reason === 'Short shipment agreed with the buyer' && led[0].created_by === ACTOR && led[0].bank_transaction_id === s.pays[0].dep, led);
  const au = await all(db, "select action, actor_id, details from public.hub_audit_log where entity_id = $1 order by created_at, action", [s.inv]);
  const auC = au.find((a) => a.action === 'us_invoice_overpaid_to_credit');
  check('audit: the normal edit row AND a credit row with who, why and the amounts', au.some((a) => a.action === 'us_invoice_edit') && auC && auC.actor_id === ACTOR && auC.details.reason === 'Short shipment agreed with the buyer'
    && n(auC.details.previous_total) === 15000 && n(auC.details.total) === 13000 && n(auC.details.paid_before) === 15000 && n(auC.details.moved_to_credit) === 2000 && auC.details.payments.length === 1, au);
  const items = await all(db, 'select quantity, unit_price, line_total from public.accounting_invoice_items where invoice_id = $1 order by sort_order', [s.inv]);
  check('the lines were saved by the old editor function (2 lines, 11,000 + 2,000)', items.length === 2 && n(items[0].line_total) === 11000 && n(items[1].line_total) === 2000, items);
  // a second save that does not go below paid makes no new credit
  r = await edit(db, s, { lines: [[10000, 1.1], [1, 2000]], creditReason: 'ignored' });
  check('saving again at the same total makes NO new credit and no new history row', r.ok && n(r.r.credit_total) === 0 && (await all(db, 'select id from public.customer_credits where source_transaction_id = $1', [s.pays[0].dep])).length === 1
    && (await all(db, 'select id from public.invoice_overpaid_to_credit where accounting_invoice_id = $1', [s.inv])).length === 1, r);
  r = await edit(db, s, { lines: [[10000, 1.2], [1, 2000]] });
  check('raising the total above paid later is an ordinary save (partly paid, no credit change)', r.ok && n(r.r.credit_total) === 0 && (await one(db, 'select payment_status, balance_due from public.accounting_invoices where id = $1', [s.inv])).payment_status === 'partial', r);
}

// ── 2. two payments: the newest gives back first (whole, so it is voided), the older one gives the rest ──
{
  const s = await seed(db, { number: 'TEST 2', lines: [[1, 15000]], pays: [{ amount: 6000, date: '2026-09-01' }, { amount: 9000, date: '2026-10-01' }] });
  const r = await edit(db, s, { lines: [[1, 4000]], creditReason: 'Goods returned', creditExpected: 11000 });
  check('two payments, new total 4,000: saves with 11,000 to credit', r.ok && n(r.r.credit_total) === 11000 && r.r.credits.length === 2, r);
  const newest = await one(db, 'select amount, voided, sync_status, voided_by from public.accounting_invoice_payments where id = $1', [s.pays[1].id]);
  check('the newest payment (9,000) is voided, NOT deleted, and keeps its amount', newest && newest.voided === true && n(newest.amount) === 9000 && newest.sync_status === 'void' && newest.voided_by === ACTOR, newest);
  check('its match row is voided, kept', (await one(db, 'select voided from public.payment_matches where id = $1', [s.pays[1].match])).voided === true);
  const older = await one(db, 'select amount, voided from public.accounting_invoice_payments where id = $1', [s.pays[0].id]);
  check('the older payment goes from 6,000 to 4,000', n(older.amount) === 4000 && older.voided === false, older);
  check('credits: 9,000 on the newest deposit and 2,000 on the older deposit, both open', n((await one(db, "select sum(amount) s from public.customer_credits where source_transaction_id = $1 and status = 'open'", [s.pays[1].dep])).s) === 9000
    && n((await one(db, "select sum(amount) s from public.customer_credits where source_transaction_id = $1 and status = 'open'", [s.pays[0].dep])).s) === 2000);
  check('both deposits still add up (9,000 and 6,000)', (await depositAdds(db, s.pays[1].dep)) === 9000 && (await depositAdds(db, s.pays[0].dep)) === 6000);
  const inv = await one(db, 'select amount_paid, balance_due, payment_status from public.accounting_invoices where id = $1', [s.inv]);
  check('invoice: paid 4,000, balance 0, paid', n(inv.amount_paid) === 4000 && n(inv.balance_due) === 0 && inv.payment_status === 'paid', inv);
  const led = await all(db, 'select payment_amount_before b, payment_amount_after a, moved_to_credit m, new_match_id from public.invoice_overpaid_to_credit where accounting_invoice_id = $1 order by moved_to_credit desc', [s.inv]);
  check('two history rows: 9,000 -> 0 (no new match) and 6,000 -> 4,000', led.length === 2 && n(led[0].b) === 9000 && n(led[0].a) === 0 && led[0].new_match_id === null && n(led[1].b) === 6000 && n(led[1].a) === 4000, led);
}

// ── 3. refusals: nothing changed in any of them ──
async function refused(label, seedOpts, editOpts, pattern) {
  const s = await seed(db, seedOpts);
  const before = await moneyHash(db);
  const r = await edit(db, s, editOpts);
  check(label, !r.ok && pattern.test(r.error) && (await moneyHash(db)) === before, r);
  return s;
}
await refused('payment already in Wave: refused, "Wave still shows the old payment … Needs: that payment corrected by hand in Wave and in the Hub together", nothing changed',
  { number: 'TEST W', waveInvoice: 'wave-inv-1', lines: [[1, 5000]], pays: [{ amount: 5000, wavePayment: 'wave-pay-1' }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /Wave still shows the old payment \(\$5,000\.00 paid 2026-10-05\).*Nothing was changed\. Needs: that payment corrected by hand in Wave and in the Hub together; ask Max\./);
await refused('a newest payment in Wave blocks even when an older one could cover it (newest first, no guessing), nothing changed',
  { number: 'TEST W2', waveInvoice: 'wave-inv-2', lines: [[1, 5000]], pays: [{ amount: 3000, date: '2026-09-01' }, { amount: 2000, date: '2026-10-01', wavePayment: 'wave-pay-2' }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /Wave still shows the old payment/);
await refused('deposit approved in Bank Review: refused with how to reopen it, nothing changed',
  { number: 'TEST A', lines: [[1, 5000]], pays: [{ amount: 5000, review: 'approved' }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /approved in Bank Review\. Reopen it there first/);
await refused('deposit marked duplicate: refused, nothing changed', { number: 'TEST D', lines: [[1, 5000]], pays: [{ amount: 5000, review: 'duplicate' }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /marked duplicate/);
await refused('deposit still pending: refused, nothing changed', { number: 'TEST P', lines: [[1, 5000]], pays: [{ amount: 5000, pending: true }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /still pending/);
await refused('Cash on Hand payment: refused (changed only in Cash on Hand), nothing changed', { number: 'TEST C', lines: [[1, 5000]], pays: [{ amount: 5000, account: 'manual-acct-cash-on-hand-us' }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /Cash on Hand/);
await refused('a customer credit put on this invoice: refused (undo it first), nothing changed', { number: 'TEST CC', lines: [[1, 5000]], pays: [{ amount: 5000, source: 'customer_credit' }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /customer credit put on it\. Undo that credit first/);
await refused('a payment with no bank deposit: refused, nothing changed', { number: 'TEST N', lines: [[1, 5000]], pays: [{ amount: 5000, noBank: true, source: 'manual' }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /not tied to a bank deposit/);
await refused('part of the extra would come out of a Wave-imported payment: refused with what Wave needs, nothing changed',
  { number: 'TEST WI', waveInvoice: 'wave-inv-3', waveImported: 5000, lines: [[1, 6000]], pays: [{ amount: 1000 }] },
  { lines: [[1, 3000]], creditReason: 'r', creditExpected: 3000 }, /Only \$1,000\.00 of the extra \$3,000\.00 .*Wave still shows that payment/);
await refused('an Egyptian-pound invoice stays outside (U.S. only), nothing changed', { number: 'TEST EGP', currency: 'EGP', lines: [[1, 5000]], pays: [{ amount: 5000 }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /outside your U\.S\. invoice edit access/);
await refused('an invoice of another business stays outside, nothing changed', { number: 'TEST OTHER', business: 'other-business', lines: [[1, 5000]], pays: [{ amount: 5000 }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /outside your U\.S\. invoice edit access/);
await refused('an approved invoice with no edit reason: the old function refuses and the credit step is undone with it',
  { number: 'TEST AP', approval: 'approved', lines: [[1, 5000]], pays: [{ amount: 5000 }] },
  { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 }, /Enter a reason for changing the approved invoice/);
{
  // the live bank-line guard refuses a credit on a line taken whole elsewhere: the whole save is undone
  const s = await seed(db, { number: 'TEST G', lines: [[1, 5000]], pays: [{ amount: 5000 }] });
  await db.query("insert into public.vendor_credit_applications (kind, bank_transaction_id) values ('refund', $1)", [s.pays[0].dep]);
  const before = await moneyHash(db);
  const r = await edit(db, s, { lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 });
  check('the live bank-line guard refuses the credit row: everything is undone, nothing changed', !r.ok && /HUB_GUARD/.test(r.error) && (await moneyHash(db)) === before, r);
}

// ── 4. approved invoice with a reason: returned for review AND the credit made ──
{
  const s = await seed(db, { number: 'TEST AP2', approval: 'approved', waveInvoice: 'wave-inv-4', lines: [[1, 5000]], pays: [{ amount: 5000 }] });
  const r = await edit(db, s, { lines: [[1, 4250.55]], reason: 'Price corrected', creditReason: 'Price corrected after shipment', creditExpected: 749.45 });
  const inv = await one(db, 'select approval_status, ready_for_wave, wave_sync_status, amount_paid, balance_due from public.accounting_invoices where id = $1', [s.inv]);
  check('approved invoice (in Wave, payment not in Wave): saved, returned for review, marked to re-send to Wave, 749.45 credit, balance 0',
    r.ok && inv.approval_status === 'internal_review' && inv.ready_for_wave === false && inv.wave_sync_status === 'pending_sync' && n(inv.amount_paid) === 4250.55 && n(inv.balance_due) === 0 && n(r.r.credit_total) === 749.45, { r, inv });
  check('the payment still waits for Wave, now 4,250.55 (Wave gets the right amount when it is pushed)', n((await one(db, 'select amount from public.accounting_invoice_payments where id = $1', [s.pays[0].id])).amount) === 4250.55
    && (await one(db, 'select sync_status from public.accounting_invoice_payments where id = $1', [s.pays[0].id])).sync_status === 'pending_wave_sync');
  check('the credit audit row says the invoice is in Wave', (await one(db, "select details from public.hub_audit_log where entity_id = $1 and action = 'us_invoice_overpaid_to_credit'", [s.inv])).details.in_wave === true);
}

// ── 5. not below paid: exactly the old function ──
{
  const s = await seed(db, { number: 'TEST OK', lines: [[1, 5000]], pays: [{ amount: 2000 }] });
  const r = await edit(db, s, { lines: [[1, 4500]] });
  const inv = await one(db, 'select total_amount, amount_paid, balance_due, payment_status from public.accounting_invoices where id = $1', [s.inv]);
  check('not below paid: saved by the old function, no credit, no history row', r.ok && n(r.r.credit_total) === 0 && n(inv.total_amount) === 4500 && n(inv.amount_paid) === 2000 && n(inv.balance_due) === 2500 && inv.payment_status === 'partial'
    && (await all(db, 'select id from public.invoice_overpaid_to_credit where accounting_invoice_id = $1', [s.inv])).length === 0, { r, inv });
}

// ── 6. who may run it / read it / change it ──
{
  const s = await seed(db, { number: 'TEST R', lines: [[1, 5000]], pays: [{ amount: 5000 }] });
  for (const role of ['anon', 'authenticated']) {
    const r = await edit(db, s, { role, lines: [[1, 4000]], creditReason: 'r', creditExpected: 1000 });
    check('the browser role "' + role + '" cannot run the new function', !r.ok && /permission denied/.test(r.error), r);
  }
  const led = async (role, q) => { try { await db.transaction(async (tx) => { await tx.query('set local role ' + role); await tx.query(q); }); return null; } catch (e) { return String(e.message || e); } };
  check('the browser roles cannot read the history table', /permission denied/.test(await led('anon', 'select * from public.invoice_overpaid_to_credit') || '') && /permission denied/.test(await led('authenticated', 'select * from public.invoice_overpaid_to_credit') || ''));
  check('the app (service role) can read the history', (await led('service_role', 'select * from public.invoice_overpaid_to_credit')) === null);
  check('the app cannot change a history row', /permission denied/.test(await led('service_role', "update public.invoice_overpaid_to_credit set reason = 'changed'") || ''));
  check('the app cannot delete a history row', /permission denied/.test(await led('service_role', 'delete from public.invoice_overpaid_to_credit') || ''));
  check('row level security is on for the history table', (await one(db, "select relrowsecurity r from pg_class where oid = 'public.invoice_overpaid_to_credit'::regclass")).r === true);
  check('history rows cannot say an amount that does not add up', /violates check constraint/.test(await led('service_role', `insert into public.invoice_overpaid_to_credit (accounting_invoice_id, accounting_customer_id, payment_id, bank_transaction_id, payment_amount_before, payment_amount_after, moved_to_credit, customer_credit_id, invoice_total_after, paid_before, reason)
    values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100, 90, 20, gen_random_uuid(), 80, 100, 'x')`) || ''));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
try { await db.close(); } catch (eClose) { /* */ }
process.exit(fail ? 1 : 0);
