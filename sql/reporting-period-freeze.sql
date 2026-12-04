-- Review/install separately. No source financial tables or ClickBooks locks are changed.
begin;
create table if not exists public.reporting_period_events (
  month text not null check (month ~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$'),
  revision integer not null check (revision > 0),
  action text not null check (action in ('freeze', 'reopen')),
  request_id uuid not null unique,
  actor_auth_id uuid not null,
  reason text not null check (length(btrim(reason)) between 10 and 1000),
  recorded_at timestamptz not null default clock_timestamp(),
  preview_hash text,
  content_hash text,
  document jsonb,
  freeze_revision integer,
  primary key (month, revision),
  foreign key (month, freeze_revision) references public.reporting_period_events(month, revision),
  check ((action = 'freeze' and document is not null and content_hash ~ '^[a-f0-9]{64}$'
      and preview_hash ~ '^[a-f0-9]{64}$' and freeze_revision is null)
    or (action = 'reopen' and document is null and content_hash is null and preview_hash is null and freeze_revision is not null))
);
alter table public.reporting_period_events enable row level security;
revoke all on public.reporting_period_events from public, anon, authenticated, service_role;
grant select on public.reporting_period_events to service_role;

create or replace function public.reporting_period_deny_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception 'Reporting-period evidence is append-only'; end;
$$;
drop trigger if exists reporting_period_append_only on public.reporting_period_events;
create trigger reporting_period_append_only before update or delete on public.reporting_period_events
for each row execute function public.reporting_period_deny_mutation();
revoke all on function public.reporting_period_deny_mutation() from public, anon, authenticated, service_role;

create or replace function public.hub_reporting_period_transition(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prior public.reporting_period_events%rowtype;
  latest public.reporting_period_events%rowtype;
  saved public.reporting_period_events%rowtype;
  m text := p->>'month'; a text := p->>'action';
  req uuid; actor uuid; expected integer; why text := btrim(p->>'reason');
  doc jsonb; doc_text text := p->>'document_text'; content text; last_day date;
begin
  if jsonb_typeof(p) is distinct from 'object' or m is null or m !~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$'
     or a is null or a not in ('freeze','reopen') or why is null or length(why) not between 10 and 1000
     or coalesce(p->>'expected_revision','') !~ '^(0|[1-9][0-9]{0,8})$' then
    raise exception using errcode='PT400', message='Invalid reporting-period intent';
  end if;
  begin req := (p->>'request_id')::uuid; actor := (p->>'actor_auth_id')::uuid;
  exception when invalid_text_representation then raise exception using errcode='PT400', message='Invalid actor or request ID'; end;
  if req is null or actor is null then raise exception using errcode='PT400', message='Verified actor and request ID required'; end if;
  expected := (p->>'expected_revision')::integer;
  last_day := ((m || '-01')::date + interval '1 month - 1 day')::date;
  if last_day >= (clock_timestamp() at time zone 'America/New_York')::date then
    raise exception using errcode='PT400', message='Only completed months can be frozen';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('report-request:' || req::text, 0));
  select * into prior from public.reporting_period_events where request_id = req;
  if found then
    if prior.month <> m or prior.action <> a or prior.actor_auth_id <> actor or prior.reason <> why
       or prior.revision <> expected + 1 or prior.preview_hash is distinct from (p->>'preview_hash') then
      raise exception using errcode='PT409', message='REQUEST_CONFLICT';
    end if;
    return jsonb_build_object('event', to_jsonb(prior), 'replayed', true);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('report-month:' || m, 0));
  select * into latest from public.reporting_period_events where month = m order by revision desc limit 1;
  if coalesce(latest.revision, 0) <> expected then raise exception using errcode='PT409', message='REVISION_CONFLICT'; end if;
  if a = 'freeze' then
    if latest.action = 'freeze' then raise exception using errcode='PT409', message='REOPEN_REQUIRED'; end if;
    if doc_text is null or octet_length(doc_text) > 8500000 or coalesce(p->>'preview_hash','') !~ '^[a-f0-9]{64}$' then
      raise exception using errcode='PT400', message='Complete report evidence required';
    end if;
    doc := doc_text::jsonb;
    if jsonb_typeof(doc) is distinct from 'object' or doc->>'kind' is distinct from 'management_reporting_freeze'
       or doc->>'company' is distinct from 'KTC' or doc->>'currency' is distinct from 'USD'
       or doc#>>'{period,month}' is distinct from m or doc#>>'{period,from}' is distinct from m || '-01'
       or doc#>>'{period,to}' is distinct from last_day::text
       or doc#>'{assurance,reconciled_close}' is distinct from 'false'::jsonb
       or doc#>'{assurance,tax_ready}' is distinct from 'false'::jsonb
       or doc#>'{assurance,history_complete}' is distinct from 'false'::jsonb
       or jsonb_typeof(doc->'report') is distinct from 'object'
       or jsonb_typeof(doc->'reconciliation') is distinct from 'object'
       or jsonb_typeof(doc->'capture_context') is distinct from 'object' then
      raise exception using errcode='PT400', message='Unsupported or misleading reporting evidence';
    end if;
    content := encode(sha256(convert_to(doc_text, 'UTF8')), 'hex');
  else
    if latest.action is distinct from 'freeze' then raise exception using errcode='PT409', message='PERIOD_NOT_FROZEN'; end if;
    if doc_text is not null or p->>'preview_hash' is not null then raise exception using errcode='PT400', message='Reopen cannot replace saved report evidence'; end if;
  end if;
  insert into public.reporting_period_events(month,revision,action,request_id,actor_auth_id,reason,preview_hash,content_hash,document,freeze_revision)
  values(m,expected+1,a,req,actor,why,p->>'preview_hash',content,doc,case when a='reopen' then latest.revision end)
  returning * into saved;
  return jsonb_build_object('event', to_jsonb(saved), 'replayed', false);
end;
$$;
revoke all on function public.hub_reporting_period_transition(jsonb) from public, anon, authenticated;
grant execute on function public.hub_reporting_period_transition(jsonb) to service_role;
commit;
