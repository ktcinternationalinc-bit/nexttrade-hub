-- Run the COMPLETE file in a dedicated admin/postgres session after the migration.
-- Requires SET ROLE service_role/anon/authenticated. No source-book writes.
-- Uses a vacant synthetic future month, under the same RPC lock, then ROLLBACK.
-- Never run inside another transaction. On any error issue ROLLBACK or disconnect.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $smoke$
declare
  actor uuid := gen_random_uuid();
  test_month text;
  p jsonb;
  result jsonb;
  saved_before jsonb;
  audit_before bigint;
  denied boolean;
  role_name text;
begin
  execute 'set local role service_role';
  perform pg_advisory_xact_lock(724811,1);
  select candidate into test_month from (
    select to_char(date '9000-01-01' + n*interval '1 month','YYYY-MM') candidate
    from generate_series(0,1199) n
  ) months where not exists(select from public.profitability_report_selections where month=candidate)
    order by candidate limit 1;
  if test_month is null then raise exception 'SMOKE: no vacant synthetic month; nothing changed'; end if;
  p := jsonb_build_object('company_id','KTC','actor',actor,'floor',null,
    'basis','profitability','month',test_month,'currency','USD','kind','category',
    'key','synthetic-freight','included',false,'revision',0);

  result := public.hub_set_profitability_report_selection(p);
  if result->'row'->>'revision' is distinct from '1'
    or result->'row'->'decisions'->'categories'->'synthetic-freight' is distinct from '{"included":false,"revision":1}'::jsonb then
    raise exception 'SMOKE: initial CAS creation failed'; end if;
  if not exists(select from public.profitability_report_selection_events where actor_id=actor
    and revision=1 and before_row is null and after_row->>'revision'='1') then
    raise exception 'SMOKE: creation audit missing'; end if;

  result := public.hub_set_profitability_report_selection(p || jsonb_build_object('kind','item','key','synthetic:bill','included',true,'revision',1));
  if result->'row'->>'revision' is distinct from '2'
    or result->'row'->'decisions'->'categories'->'synthetic-freight'->>'revision' is distinct from '1'
    or result->'row'->'decisions'->'items'->'synthetic:bill' is distinct from '{"included":true,"revision":2}'::jsonb then
    raise exception 'SMOKE: independent item override stamp failed'; end if;
  result := public.hub_set_profitability_report_selection(p || jsonb_build_object('revision',2));
  if result->'row'->'decisions'->'categories'->'synthetic-freight'->>'revision' is distinct from '3'
    or result->'row'->'decisions'->'items'->'synthetic:bill'->>'revision' is distinct from '2' then
    raise exception 'SMOKE: repeated boolean must restamp category without rewriting item'; end if;
  if not exists(select from public.profitability_report_selection_events where actor_id=actor
    and revision=3 and before_row->>'revision'='2' and after_row->>'revision'='3') then
    raise exception 'SMOKE: before/after audit failed'; end if;
  raise notice 'PASS creation, single-entry updates, revision ordering, repeated boolean and audit';

  select to_jsonb(s) into saved_before from public.profitability_report_selections s
    where month=test_month and basis='profitability' and currency='USD';
  select count(*) into audit_before from public.profitability_report_selection_events where actor_id=actor;
  begin
    perform public.hub_set_profitability_report_selection(p || jsonb_build_object('revision',1));
    raise exception 'SMOKE: stale revision accepted';
  exception when raise_exception then if sqlerrm <> 'REPORT_SELECTION_REVISION_CONFLICT' then raise; end if; end;
  begin
    perform public.hub_set_profitability_report_selection(p || jsonb_build_object('revision',3,'floor',test_month || '-02'));
    raise exception 'SMOKE: partial history month accepted';
  exception when raise_exception then if sqlerrm <> 'REPORT_SELECTION_HISTORY_WINDOW' then raise; end if; end;
  begin
    perform public.hub_set_profitability_report_selection(p || jsonb_build_object('revision',3,'key','__proto__'));
    raise exception 'SMOKE: prototype key accepted';
  exception when raise_exception then if sqlerrm <> 'REPORT_SELECTION_INVALID' then raise; end if; end;
  begin
    perform public.hub_set_profitability_report_selection(p || jsonb_build_object('revision',3,'company_id','NEXTRADE_BOOKS'));
    raise exception 'SMOKE: foreign company accepted';
  exception when raise_exception then if sqlerrm <> 'REPORT_SELECTION_INVALID' then raise; end if; end;
  if (select to_jsonb(s) from public.profitability_report_selections s where month=test_month and basis='profitability' and currency='USD')
    is distinct from saved_before or (select count(*) from public.profitability_report_selection_events where actor_id=actor) <> audit_before then
    raise exception 'SMOKE: failed mutations changed document or audit'; end if;
  raise notice 'PASS stale CAS, history and validation failures are atomic';

  result := public.hub_set_profitability_report_selection(p || jsonb_build_object('basis','cash'));
  if result->'row'->>'revision' is distinct from '1' then raise exception 'SMOKE: basis isolation failed'; end if;
  result := public.hub_set_profitability_report_selection(p || jsonb_build_object('currency','CAD'));
  if result->'row'->>'revision' is distinct from '1' then raise exception 'SMOKE: currency isolation failed'; end if;
  raise notice 'PASS basis and currency scope isolation';

  if has_table_privilege('service_role','public.profitability_report_selections','DELETE')
    or has_table_privilege('service_role','public.profitability_report_selection_events','UPDATE')
    or has_table_privilege('service_role','public.profitability_report_selection_events','DELETE') then
    raise exception 'SMOKE: service-role privileges too broad'; end if;
  if (select count(*) from pg_class where oid in ('public.profitability_report_selections'::regclass,
    'public.profitability_report_selection_events'::regclass) and relrowsecurity) <> 2 then
    raise exception 'SMOKE: RLS missing'; end if;
  foreach role_name in array array['anon','authenticated'] loop
    execute 'reset role'; execute format('set local role %I',role_name);
    denied := false;
    begin perform month from public.profitability_report_selections where month=test_month;
    exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'SMOKE: % can read selections',role_name; end if;
    denied := false;
    begin perform id from public.profitability_report_selection_events where actor_id=actor;
    exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'SMOKE: % can read audit',role_name; end if;
    denied := false;
    begin perform public.hub_set_profitability_report_selection(p || jsonb_build_object('revision',3));
    exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'SMOKE: % can invoke selection RPC',role_name; end if;
  end loop;
  execute 'reset role';
  raise notice 'PASS RLS, service-role bounds and anon/authenticated denial';
end
$smoke$;
select 'PASS: report-selection smoke assertions completed; all fixture changes roll back next' as smoke_result;
rollback;
