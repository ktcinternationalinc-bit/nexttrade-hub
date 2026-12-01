-- KTC management-report preferences only. No accounting/source-book tables are modified.
begin;

create or replace function public.profitability_report_decisions_valid(d jsonb, rev integer)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare
  bucket text;
  entry record;
  entry_count integer := 0;
begin
  if rev < 1 or rev is null or jsonb_typeof(d) is distinct from 'object'
    or octet_length(d::text) > 256000 then return false; end if;
  if (select count(*) from jsonb_object_keys(d)) <> 2
    or jsonb_typeof(d->'categories') is distinct from 'object'
    or jsonb_typeof(d->'items') is distinct from 'object' then return false; end if;
  foreach bucket in array array['categories','items'] loop
    for entry in select key,value from jsonb_each(d->bucket) loop
      entry_count := entry_count + 1;
      if entry_count > 2000 or length(entry.key) not between 1 and 300 or entry.key <> btrim(entry.key)
        or entry.key ~ '[[:cntrl:]]' or lower(entry.key) in ('__proto__','prototype','constructor')
        or jsonb_typeof(entry.value) is distinct from 'object' then return false; end if;
      if (select count(*) from jsonb_object_keys(entry.value)) <> 2
        or jsonb_typeof(entry.value->'included') is distinct from 'boolean'
        or jsonb_typeof(entry.value->'revision') is distinct from 'number'
        or coalesce(entry.value->>'revision','') !~ '^[1-9][0-9]{0,9}$' then return false; end if;
      if (entry.value->>'revision')::numeric > rev then return false; end if;
    end loop;
  end loop;
  return true;
end
$$;
revoke all on function public.profitability_report_decisions_valid(jsonb,integer) from public,anon,authenticated;
grant execute on function public.profitability_report_decisions_valid(jsonb,integer) to service_role;

create table if not exists public.profitability_report_selections (
  company_id text not null default 'KTC' check (company_id='KTC'),
  basis text not null check (basis in ('profitability','cash')),
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and month >= '2019-01'),
  currency text not null check (currency in ('USD','CAD','EUR')),
  revision integer not null check (revision > 0),
  decisions jsonb not null check (public.profitability_report_decisions_valid(decisions,revision)),
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (company_id,month,basis,currency)
);
create table if not exists public.profitability_report_selection_events (
  id uuid primary key default gen_random_uuid(),
  company_id text not null check (company_id='KTC'),
  basis text not null,
  month text not null,
  currency text not null,
  revision integer not null check (revision > 0),
  actor_id uuid not null,
  kind text not null check (kind in ('category','item')),
  key text not null,
  included boolean not null,
  before_row jsonb,
  after_row jsonb not null,
  created_at timestamptz not null default now(),
  foreign key(company_id,month,basis,currency) references public.profitability_report_selections(company_id,month,basis,currency),
  unique(company_id,month,basis,currency,revision)
);
alter table public.profitability_report_selections enable row level security;
alter table public.profitability_report_selection_events enable row level security;
revoke all on public.profitability_report_selections,public.profitability_report_selection_events from public,anon,authenticated,service_role;
grant select,insert,update on public.profitability_report_selections to service_role;
grant select,insert on public.profitability_report_selection_events to service_role;

-- Only the authenticated server route may call this after its super-admin gate.
create or replace function public.hub_set_profitability_report_selection(p jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare
  actor uuid;
  history_floor date;
  expected integer;
  bucket text;
  decision_key text;
  next_revision integer;
  next_decisions jsonb;
  existing public.profitability_report_selections%rowtype;
  saved public.profitability_report_selections%rowtype;
  previous jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'REPORT_SELECTION_INVALID'; end if;
  if p->>'company_id' is distinct from 'KTC'
    or coalesce(p->>'basis','') not in ('profitability','cash')
    or coalesce(p->>'month','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or p->>'month' < '2019-01'
    or coalesce(p->>'currency','') not in ('USD','CAD','EUR')
    or coalesce(p->>'kind','') not in ('category','item')
    or jsonb_typeof(p->'key') is distinct from 'string'
    or length(coalesce(p->>'key','')) not between 1 and 300 or p->>'key' <> btrim(p->>'key')
    or p->>'key' ~ '[[:cntrl:]]' or lower(p->>'key') in ('__proto__','prototype','constructor')
    or jsonb_typeof(p->'included') is distinct from 'boolean'
    or jsonb_typeof(p->'revision') is distinct from 'number'
    or coalesce(p->>'revision','') !~ '^(0|[1-9][0-9]{0,9})$'
    or coalesce(p->>'actor','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or not (p ? 'floor') then raise exception 'REPORT_SELECTION_INVALID'; end if;
  if (p->>'revision')::numeric >= 2147483647 then raise exception 'REPORT_SELECTION_INVALID'; end if;
  if p->'floor' <> 'null'::jsonb and (jsonb_typeof(p->'floor') <> 'string'
    or p->>'floor' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then raise exception 'REPORT_SELECTION_INVALID'; end if;
  begin history_floor := (p->>'floor')::date;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'REPORT_SELECTION_INVALID'; end;
  if (p->>'month' || '-01')::date < history_floor then raise exception 'REPORT_SELECTION_HISTORY_WINDOW'; end if;
  actor := (p->>'actor')::uuid;
  expected := (p->>'revision')::integer;
  bucket := case when p->>'kind'='category' then 'categories' else 'items' end;
  decision_key := p->>'key';
  -- Covers missing-row creation races as well as updates; the operation is one short transaction.
  perform pg_advisory_xact_lock(724811,1);
  select * into existing from public.profitability_report_selections where company_id='KTC'
    and basis=p->>'basis' and month=p->>'month' and currency=p->>'currency' for update;
  if found then
    if existing.revision <> expected then raise exception 'REPORT_SELECTION_REVISION_CONFLICT'; end if;
    previous := to_jsonb(existing);
    next_decisions := existing.decisions;
  else
    if expected <> 0 then raise exception 'REPORT_SELECTION_REVISION_CONFLICT'; end if;
    next_decisions := '{"categories":{},"items":{}}'::jsonb;
    previous := null;
  end if;
  next_revision := expected+1;
  -- Repeating the same boolean still stamps a new revision: ordering versus a newer
  -- category/item override is meaningful even when the inclusion value is unchanged.
  next_decisions := jsonb_set(next_decisions,array[bucket,decision_key],
    jsonb_build_object('included',(p->>'included')::boolean,'revision',next_revision),true);
  if not public.profitability_report_decisions_valid(next_decisions,next_revision) then raise exception 'REPORT_SELECTION_LIMIT'; end if;
  if previous is null then
    insert into public.profitability_report_selections(company_id,basis,month,currency,revision,decisions,created_by,updated_by)
      values('KTC',p->>'basis',p->>'month',p->>'currency',next_revision,next_decisions,actor,actor) returning * into saved;
  else
    update public.profitability_report_selections set revision=next_revision,decisions=next_decisions,updated_by=actor,updated_at=now()
      where company_id='KTC' and basis=p->>'basis' and month=p->>'month' and currency=p->>'currency' returning * into saved;
  end if;
  insert into public.profitability_report_selection_events(company_id,basis,month,currency,revision,actor_id,kind,key,included,before_row,after_row)
    values('KTC',saved.basis,saved.month,saved.currency,saved.revision,actor,p->>'kind',decision_key,
      (p->>'included')::boolean,previous,to_jsonb(saved));
  return jsonb_build_object('row',to_jsonb(saved)-'created_by'-'updated_by');
end
$$;
revoke all on function public.hub_set_profitability_report_selection(jsonb) from public,anon,authenticated;
grant execute on function public.hub_set_profitability_report_selection(jsonb) to service_role;

commit;
