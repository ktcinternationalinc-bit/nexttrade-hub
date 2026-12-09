-- ============================================================================================================================
-- Audit coverage — one database trigger for the tables that people change from the screens (Max 9 Dec 2026:
-- "does it keep track of anything that's entered ... What doesn't it keep track of, the audit?").
-- STATUS: NOT RUN. Needs Max's own yes in chat. Add-only: one new table, three new functions, one index, triggers.
-- Nothing existing is dropped, renamed, truncated, updated or deleted. Undo block at the bottom (drops only what this adds).
--
-- What it does
--   * Every INSERT / UPDATE / DELETE on the tables listed in step 5 writes ONE audit_log line: who (the Hub person), when, which
--     table + row, what changed. It runs inside the database, so it also catches writes that skip the app's audit helpers and
--     direct calls with the public key.
--   * WHO = the Hub person behind the sign-in that made the request (sign-in e-mail → users row, the same match the app uses);
--     a server route that names the person in the request header x-hub-actor is trusted ONLY when the request runs as the
--     service role; anything else (automatic jobs, server routes without the header) is written with changed_by empty and
--     new_values._via = 'server' — still a when / what line.
--   * MONEY values (amount, total, price, cost, cash/bank in/out, balance, salary …) are shown as "***" in audit_log, which every
--     signed-in person can read today; the full before/after values go to audit_log_private, which only the super admin
--     (through the server) can read. SECRET values (password, token, account / routing number, IBAN, card …) are never stored
--     anywhere — the line only says "[hidden]" changed.
--   * An UPDATE that changed nothing that matters (only updated_at / last_seen / the assistant's memory) writes no line.
--   * The app's own audit line for the same change (dbInsert / dbUpdate / dbDelete / auditWrite) arriving right after the
--     trigger line is skipped, so each change is listed once (step 4).
--   * An audit failure never blocks the change itself (a warning in the database log instead).
--   * HR requests / complaints (can be anonymous), payroll, sign-in logs and tables that already keep their own history are
--     deliberately NOT included.
-- ============================================================================================================================
begin;

-- 1. the full money values, super admin only (no policies for anon / authenticated → only the server's service role can read)
create table if not exists public.audit_log_private (
  audit_id    uuid primary key references public.audit_log(id),
  table_name  text not null,
  record_id   uuid,
  old_values  jsonb,
  new_values  jsonb,
  created_at  timestamptz not null default now()
);
alter table public.audit_log_private enable row level security;
revoke all on public.audit_log_private from anon, authenticated;

-- 2. who is making this request → a users.id (or null)
create or replace function public.hub_audit_actor() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare sid uuid; pid uuid; claims jsonb; hdrs jsonb;
begin
  begin sid := auth.uid(); exception when others then sid := null; end;
  if sid is not null then
    select u.id into pid from public.users u join auth.users a on lower(a.email) = lower(u.email) where a.id = sid limit 1;
    if pid is null then select u.id into pid from public.users u where u.id = sid limit 1; end if;
    return pid;
  end if;
  begin
    claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    if coalesce(claims ->> 'role', '') = 'service_role' then
      hdrs := nullif(current_setting('request.headers', true), '')::jsonb;
      if coalesce(hdrs ->> 'x-hub-actor', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        select u.id into pid from public.users u where u.id = (hdrs ->> 'x-hub-actor')::uuid limit 1;
      end if;
    end if;
  exception when others then pid := null; end;
  return pid;
end $$;

-- 3. the trigger: one audit_log line per changed row (+ the full money values in audit_log_private)
create or replace function public.hub_audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  money_re  constant text := '(amount|total|price|cost|^rate$|_rate$|cash_in|cash_out|bank_in|bank_out|usd_in|usd_out|balance|outstanding|collected|foreign_amount|subtotal|salary|wage|payroll|fee|commission|margin|profit|debit|credit_limit)';
  secret_re constant text := '(password|passwd|secret|token|api_?key|private_key|access_key|account_number|routing|iban|swift|ssn|national_id|passport|card_number|cvv|pin_code)';
  name_keys constant text[] := array['ticket_number','invoice_number','order_number','proforma_number','bill_number','quote_number','release_number','reference_number','check_number','product_code','customer_name','account_name','recipient_name','title','name','name_en','description'];
  quiet     text[] := array['updated_at','updated_by','last_seen','last_active','last_login','ai_memory'];
  o jsonb; n jsonb; ch text[]; k text;
  o_pub jsonb := null; n_pub jsonb := null; o_full jsonb := null; n_full jsonb := null;
  money_changed text[] := array[]::text[]; has_money boolean := false;
  rid text; act text; who uuid; new_id uuid; age_h numeric;
begin
  begin
    if TG_NARGS > 0 and TG_ARGV[0] <> '' then quiet := quiet || string_to_array(TG_ARGV[0], ','); end if;
    if TG_OP = 'INSERT' then act := 'create'; n := to_jsonb(NEW); rid := n ->> 'id';
    elsif TG_OP = 'DELETE' then act := 'delete'; o := to_jsonb(OLD); rid := o ->> 'id';
    else
      act := 'update'; o := to_jsonb(OLD); n := to_jsonb(NEW); rid := n ->> 'id';
      select array_agg(e.key order by e.key) into ch from jsonb_each(n) e
       where e.value is distinct from (o -> e.key) and not (e.key = any(quiet));
      if ch is null then return null; end if;            -- nothing that matters changed: no line
      -- keep only what changed (+ the row's name fields, so the line says which invoice / customer it was)
      select jsonb_object_agg(e.key, o -> e.key) into o from jsonb_each(n) e where e.key = any(ch);
      select jsonb_object_agg(e.key, e.value) into n from jsonb_each(to_jsonb(NEW)) e where e.key = any(ch) or e.key = any(name_keys);
    end if;
    -- public copies: money → '***', secrets → '[hidden]'; full copies: secrets → '[hidden]' only
    if o is not null then
      select jsonb_object_agg(e.key, case when e.key ~* secret_re then to_jsonb('[hidden]'::text) when e.key ~* money_re and e.value <> 'null'::jsonb then to_jsonb('***'::text) else e.value end),
             jsonb_object_agg(e.key, case when e.key ~* secret_re then to_jsonb('[hidden]'::text) else e.value end)
        into o_pub, o_full from jsonb_each(o) e;
    end if;
    if n is not null then
      select jsonb_object_agg(e.key, case when e.key ~* secret_re then to_jsonb('[hidden]'::text) when e.key ~* money_re and e.value <> 'null'::jsonb then to_jsonb('***'::text) else e.value end),
             jsonb_object_agg(e.key, case when e.key ~* secret_re then to_jsonb('[hidden]'::text) else e.value end)
        into n_pub, n_full from jsonb_each(n) e;
    end if;
    select coalesce(array_agg(distinct x.key), array[]::text[]) into money_changed
      from (select key from jsonb_each(coalesce(o, '{}'::jsonb)) union all select key from jsonb_each(coalesce(n, '{}'::jsonb))) x
     where x.key ~* money_re and x.key !~* secret_re;
    has_money := array_length(money_changed, 1) is not null;
    who := public.hub_audit_actor();
    n_pub := coalesce(n_pub, '{}'::jsonb) || jsonb_build_object('_source', 'trigger')
             || case when who is null then jsonb_build_object('_via', 'server') else '{}'::jsonb end
             || case when rid is not null and rid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then jsonb_build_object('_record_ref', rid) else '{}'::jsonb end;
    if act = 'update' and (to_jsonb(OLD) ->> 'created_at') is not null then
      age_h := extract(epoch from (now() - (to_jsonb(OLD) ->> 'created_at')::timestamptz)) / 3600.0;
    end if;
    insert into public.audit_log (table_name, record_id, action, changed_by, old_values, new_values, is_late_edit, hours_since_creation, sensitive_fields_changed)
    values (TG_TABLE_NAME,
            case when rid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then rid::uuid else null end,
            act, who, o_pub, n_pub, coalesce(age_h > 24, false), case when age_h is null then null else round(age_h)::int end,
            case when act = 'update' and has_money then money_changed else null end)
    returning id into new_id;
    if has_money then
      insert into public.audit_log_private (audit_id, table_name, record_id, old_values, new_values)
      values (new_id, TG_TABLE_NAME, case when rid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then rid::uuid else null end, o_full, n_full);
    end if;
  exception when others then
    raise warning 'hub_audit_row: % % not audited: %', TG_TABLE_NAME, TG_OP, sqlerrm;  -- never block the change itself
  end;
  return null;
end $$;

-- 4. the app's own line for the same change, right after the trigger's line, is skipped (each change listed once)
create index if not exists audit_log_dedupe_idx on public.audit_log (table_name, record_id, created_at desc);
create or replace function public.hub_audit_skip_app_duplicate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(NEW.new_values ->> '_source', '') = 'trigger' or NEW.record_id is null then return NEW; end if;
  if exists (select 1 from public.audit_log a
              where a.table_name = NEW.table_name and a.record_id = NEW.record_id and a.action = NEW.action
                and a.created_at > now() - interval '2 minutes'
                and a.new_values ->> '_source' = 'trigger'
                and (a.changed_by is null or NEW.changed_by is null or a.changed_by = NEW.changed_by)) then
    return null;
  end if;
  return NEW;
end $$;
drop trigger if exists hub_audit_skip_app_duplicate on public.audit_log;  -- (this name is new; the line only makes a re-run safe)
create trigger hub_audit_skip_app_duplicate before insert on public.audit_log for each row execute function public.hub_audit_skip_app_duplicate();

-- 5. the tables (a table that does not exist is skipped; argument = extra "quiet" columns for that table)
do $$
declare t record;
begin
  for t in select * from (values
    -- money and books changed from the screens
    ('treasury', ''), ('invoices', ''), ('invoice_items', ''), ('checks', ''), ('egypt_bank_transactions', ''), ('egypt_bank_accounts', ''),
    ('egypt_bank_rules', ''), ('expense_rules', ''), ('fx_rates', ''), ('warehouse_advances', ''), ('warehouse_expenses', ''),
    ('warehouse_buckets', ''), ('warehouse_bucket_entries', ''), ('open_accounts', ''), ('open_account_entries', ''),
    ('open_account_invoices', ''), ('open_account_invoice_items', ''), ('purchase_orders', ''), ('purchase_order_items', ''),
    ('customs_clearances', ''), ('customs_rates', ''), ('customs_settings', ''), ('categories', ''), ('business_entities', ''),
    -- stock (Egypt inventory screens)
    ('inv_adjustments', ''), ('inv_movements', ''), ('inv_shipments', ''), ('inv_shipment_skus', ''), ('inv_fx_rates', ''),
    ('nexpac_expected_shipments', ''), ('nexpac_expected_lines', ''), ('inventory_list_rules', ''),
    -- CRM
    ('client_notes', ''), ('follow_ups', ''), ('contact_log', ''), ('customer_quotes', ''), ('quote_companies', ''), ('vendor_contacts', ''),
    ('meeting_notes', ''), ('attachments', ''),
    -- people and access
    ('users', 'voice_settings,voice_enabled'), ('module_permissions', ''), ('team_profiles', ''), ('notification_prefs', ''), ('company_profile', '')
  ) as v(name, quiet) loop
    if to_regclass('public.' || t.name) is null then
      raise notice 'audit trigger: table % does not exist — skipped', t.name;
      continue;
    end if;
    execute format('drop trigger if exists hub_audit_row on public.%I', t.name);  -- (this name is new; only makes a re-run safe)
    execute format('create trigger hub_audit_row after insert or update or delete on public.%I for each row execute function public.hub_audit_row(%L)', t.name, t.quiet);
  end loop;
end $$;

commit;

-- Check after running (read-only):
--   select table_name, action, changed_by, new_values->>'_via' via, created_at from audit_log where new_values->>'_source' = 'trigger' order by created_at desc limit 20;
--   select event_object_table from information_schema.triggers where trigger_name = 'hub_audit_row' order by 1;
--
-- UNDO (removes only what this file added; audit lines already written are kept):
--   begin;
--   do $$ declare t record; begin for t in select event_object_table n from information_schema.triggers where trigger_name = 'hub_audit_row' and trigger_schema = 'public' loop
--     execute format('drop trigger if exists hub_audit_row on public.%I', t.n); end loop; end $$;
--   drop trigger if exists hub_audit_skip_app_duplicate on public.audit_log;
--   drop function if exists public.hub_audit_skip_app_duplicate(); drop function if exists public.hub_audit_row(); drop function if exists public.hub_audit_actor();
--   -- audit_log_private and audit_log_dedupe_idx are left in place (they hold history / cost nothing); drop them only on Max's word.
--   commit;
