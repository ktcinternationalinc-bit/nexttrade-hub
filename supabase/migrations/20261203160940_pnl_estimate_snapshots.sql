-- Current-as-of evidence only. This is not a historical reconstruction of an
-- original estimate. Financial, warehouse and source accounting rows are read-only.
create or replace function public.hub_pnl_estimate_document_valid(d jsonb, company text, m text, c text)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  first_day date;
  last_day date;
  through_day date;
  section jsonb;
begin
  if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text) > 3145728
    or company is distinct from 'KTC' or c is distinct from 'USD'
    or m is null or m !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'
    or d->'schema_version' is distinct from '1'::jsonb
    or d->>'company_id' is distinct from company or d->>'month' is distinct from m
    or d->>'currency' is distinct from c or d->>'basis' is distinct from 'profitability'
    or d->>'kind' is distinct from 'current_as_of'
    or d->>'calculation_version' is distinct from 'ktc-order-costs-v1'
    or jsonb_typeof(d->'period') is distinct from 'object'
    or d#>>'{period,from}' is distinct from m || '-01'
    or coalesce(d#>>'{period,to}', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or jsonb_typeof(d->'original_estimate') is distinct from 'object'
    or d#>'{original_estimate,available}' is distinct from 'false'::jsonb
    or d#>>'{original_estimate,reason}' is distinct from 'not_captured_contemporaneously'
    or jsonb_typeof(d->'selection_revisions') is distinct from 'array'
    or d#>>'{reconstructed_baseline,kind}' is distinct from 'reconstructed_current_rules'
    then return false; end if;
  first_day := (m || '-01')::date;
  last_day := (first_day + interval '1 month - 1 day')::date;
  through_day := (d#>>'{period,to}')::date;
  if through_day::text <> d#>>'{period,to}' or through_day < first_day or through_day > last_day then return false; end if;
  foreach section in array array[d->'current', d->'reconstructed_baseline'] loop
    if jsonb_typeof(section) is distinct from 'object'
      or jsonb_typeof(section->'rows') is distinct from 'array'
      or jsonb_typeof(section->'totals') is distinct from 'object'
      or jsonb_typeof(section->'orders') is distinct from 'array' then return false; end if;
  end loop;
  if d ? 'capture_context' and jsonb_typeof(d->'capture_context') is distinct from 'object' then return false; end if;
  return true;
exception when others then return false;
end;
$$;
revoke all on function public.hub_pnl_estimate_document_valid(jsonb,text,text,text) from public, anon, authenticated, service_role;

-- Match the API's trimmed, control-free, 1000 UTF-16-code-unit reason contract.
create or replace function public.hub_pnl_estimate_reason_valid(r text)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select coalesce(length(r) between 1 and 1000
    and r = btrim(r, U&'\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    and r !~ U&'[\0001-\001F\007F]'
    and length(r) + length(regexp_replace(r, U&'[\0001-\FFFF]', '', 'g')) <= 1000, false);
$$;
revoke all on function public.hub_pnl_estimate_reason_valid(text) from public, anon, authenticated, service_role;

create table if not exists public.pnl_estimate_snapshots (
  id uuid primary key default gen_random_uuid(),
  company_id text not null check (company_id = 'KTC'),
  month text not null check (month ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
  currency text not null check (currency = 'USD'),
  revision integer not null check (revision > 0),
  request_id uuid not null unique,
  actor uuid not null,
  captured_at timestamptz not null default clock_timestamp(),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  document jsonb not null,
  reason text not null,
  unique (company_id, month, currency, revision),
  check (public.hub_pnl_estimate_document_valid(document, company_id, month, currency))
);
alter table public.pnl_estimate_snapshots drop constraint if exists pnl_estimate_snapshots_reason_check;
alter table public.pnl_estimate_snapshots add constraint pnl_estimate_snapshots_reason_check
  check (public.hub_pnl_estimate_reason_valid(reason));
alter table public.pnl_estimate_snapshots enable row level security;
revoke all on public.pnl_estimate_snapshots from public, anon, authenticated, service_role;
grant select on public.pnl_estimate_snapshots to service_role;

create or replace function public.hub_pnl_estimate_immutable()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.captured_at := clock_timestamp();
    return new;
  end if;
  raise exception using errcode = 'PT409', message = 'ESTIMATE_SNAPSHOT_IMMUTABLE';
end;
$$;
revoke all on function public.hub_pnl_estimate_immutable() from public, anon, authenticated, service_role;
drop trigger if exists pnl_estimate_snapshots_stamp on public.pnl_estimate_snapshots;
create trigger pnl_estimate_snapshots_stamp before insert on public.pnl_estimate_snapshots
  for each row execute function public.hub_pnl_estimate_immutable();
drop trigger if exists pnl_estimate_snapshots_no_change on public.pnl_estimate_snapshots;
create trigger pnl_estimate_snapshots_no_change before update or delete on public.pnl_estimate_snapshots
  for each row execute function public.hub_pnl_estimate_immutable();
drop trigger if exists pnl_estimate_snapshots_no_truncate on public.pnl_estimate_snapshots;
create trigger pnl_estimate_snapshots_no_truncate before truncate on public.pnl_estimate_snapshots
  for each statement execute function public.hub_pnl_estimate_immutable();

-- The API recomputes the document and its canonical hash using server data.
-- Only this service-role RPC may insert; no direct table mutation is granted.
create or replace function public.hub_capture_pnl_estimate_snapshot(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid;
  v_request uuid;
  v_expected integer;
  v_revision integer;
  prior public.pnl_estimate_snapshots%rowtype;
  saved public.pnl_estimate_snapshots%rowtype;
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 3162112 then
    raise exception using errcode = 'PT400', message = 'ESTIMATE_INVALID: OBJECT_OR_SIZE';
  end if;
  if exists (select 1 from jsonb_object_keys(p) k where k <> all(array[
    'company_id','month','currency','expected_revision','request_id','actor','content_hash','document','reason']))
    or jsonb_typeof(p->'actor') is distinct from 'string'
    or jsonb_typeof(p->'request_id') is distinct from 'string'
    or coalesce(p->>'actor', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or coalesce(p->>'request_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or jsonb_typeof(p->'expected_revision') is distinct from 'number'
    or coalesce(p->>'expected_revision', '') !~ '^(0|[1-9][0-9]{0,9})$'
    or (p->>'expected_revision')::numeric > 2147483646
    or jsonb_typeof(p->'content_hash') is distinct from 'string'
    or coalesce(p->>'content_hash', '') !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(p->'reason') is distinct from 'string'
    or not public.hub_pnl_estimate_reason_valid(p->>'reason')
    or not public.hub_pnl_estimate_document_valid(p->'document', p->>'company_id', p->>'month', p->>'currency') then
    raise exception using errcode = 'PT400', message = 'ESTIMATE_INVALID: PAYLOAD';
  end if;
  v_actor := (p->>'actor')::uuid;
  v_request := (p->>'request_id')::uuid;
  v_expected := (p->>'expected_revision')::integer;
  if not exists (select 1 from public.users where id = v_actor and role = 'super_admin') then
    raise exception using errcode = 'PT403', message = 'ESTIMATE_FORBIDDEN: SUPERADMIN_REQUIRED';
  end if;
  -- Request lock also protects retries whose conflicting payload changes month.
  perform pg_advisory_xact_lock(hashtextextended('pnl_estimate_request:' || v_request::text, 0));
  select * into prior from public.pnl_estimate_snapshots where request_id = v_request;
  if found then
    if prior.actor = v_actor and prior.company_id = p->>'company_id' and prior.month = p->>'month'
      and prior.currency = p->>'currency' and prior.revision = v_expected + 1
      and prior.content_hash = p->>'content_hash' and prior.document = p->'document' and prior.reason = p->>'reason' then
      return jsonb_build_object('ok', true, 'replayed', true, 'snapshot', to_jsonb(prior));
    end if;
    raise exception using errcode = 'PT409', message = 'ESTIMATE_CONFLICT: REQUEST_ID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pnl_estimate_period:' || (p->>'company_id') || ':' || (p->>'month') || ':' || (p->>'currency'), 0));
  select coalesce(max(revision), 0) into v_revision from public.pnl_estimate_snapshots
    where company_id = p->>'company_id' and month = p->>'month' and currency = p->>'currency';
  if v_revision <> v_expected then
    raise exception using errcode = 'PT409', message = 'ESTIMATE_CONFLICT: REVISION';
  end if;
  insert into public.pnl_estimate_snapshots(company_id, month, currency, revision, request_id, actor, content_hash, document, reason)
    values(p->>'company_id', p->>'month', p->>'currency', v_revision + 1, v_request, v_actor, p->>'content_hash', p->'document', p->>'reason')
    returning * into saved;
  return jsonb_build_object('ok', true, 'replayed', false, 'snapshot', to_jsonb(saved));
end;
$$;
revoke all on function public.hub_capture_pnl_estimate_snapshot(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.hub_capture_pnl_estimate_snapshot(jsonb) to service_role;
