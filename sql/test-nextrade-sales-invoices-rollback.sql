-- Run this COMPLETE file in one dedicated admin/postgres session AFTER the migration.
-- Requires SET ROLE service_role/anon/authenticated. Never run inside another transaction.
-- Synthetic UUID-scoped fixtures only; no existing invoices or source/KTC tables are changed.
-- The RPCs hold their advisory lock until ROLLBACK: run the whole file without pausing.
-- On any error, issue ROLLBACK or disconnect; never COMMIT this test transaction.
-- This proves database permissions, not Hub user grants (covered by the backend tests).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $smoke$
declare
  actor uuid := gen_random_uuid();
  tag text := 'SMOKE-' || upper(actor::text);
  business text := 'ab963999-2347-4d70-9c92-1795c39c6f21';
  base jsonb;
  request_base jsonb;
  changed jsonb;
  earlier jsonb;
  historical jsonb;
  draft jsonb;
  result jsonb;
  target uuid;
  historical_id uuid;
  draft_id uuid;
  saved_before jsonb;
  audit_count bigint;
  role_name text;
  denied boolean;
begin
  -- This role switch is local to the transaction and is undone by ROLLBACK.
  execute 'set local role service_role';
  base := jsonb_build_object(
    'source_key', 'wave:' || business || ':invoice:' || tag || '-Z',
    'invoice_number', tag || '-Z', 'invoice_date', '2026-06-01',
    'customer', 'SYNTHETIC ROLLBACK TEST ONLY', 'currency', 'USD', 'status', 'SENT',
    'subtotal', 100, 'tax', 5, 'total', 105,
    'line_items', jsonb_build_array(jsonb_build_object('description','Synthetic paper',
      'amount',100,'source_format','invoice_csv','source_row',2)),
    'source_business_id', business, 'source_file', 'synthetic-rollback-only.csv',
    'source_hash', repeat('a',64));
  request_base := jsonb_build_object('actor',actor,'floor',null,
    'source_business_id',business,'confirmed_company_name','Nextrade LLC');

  result := public.hub_import_nextrade_sales_invoices(request_base || jsonb_build_object('invoices',jsonb_build_array(base)));
  target := (result->'rows'->0->>'id')::uuid;
  if result->>'inserted' is distinct from '1' or result->'rows'->0->>'included' is distinct from 'false'
    or result->'rows'->0->>'revision' is distinct from '1' then raise exception 'SMOKE: import/default selection failed'; end if;
  if not exists(select from public.nextrade_sales_invoice_events where invoice_id=target
    and revision=1 and action='import' and actor_id=actor and before_row is null
    and after_row->>'company_id'='NEXTRADE_BOOKS' and after_row->>'status'='SENT') then
    raise exception 'SMOKE: import audit failed';
  end if;
  raise notice 'PASS import: unselected, uppercase, revision 1 and audit';

  result := public.hub_select_nextrade_sales_invoice(jsonb_build_object('actor',actor,'floor',null,
    'id',target,'included',true,'revision',1));
  if result->>'changed' is distinct from 'true' or result->'row'->>'included' is distinct from 'true'
    or result->'row'->>'revision' is distinct from '2' then raise exception 'SMOKE: selection failed'; end if;
  if not exists(select from public.nextrade_sales_invoice_events where invoice_id=target and revision=2
    and action='selection' and actor_id=actor and before_row->>'included'='false'
    and after_row->>'included'='true') then raise exception 'SMOKE: selection audit failed'; end if;
  begin
    perform public.hub_select_nextrade_sales_invoice(jsonb_build_object('actor',actor,'floor',null,
      'id',target,'included',false,'revision',1));
    raise exception 'SMOKE: stale revision was accepted';
  exception when raise_exception then
    if sqlerrm <> 'NT_INVOICE_REVISION_CONFLICT' then raise; end if;
  end;
  raise notice 'PASS selection and stale-revision conflict';

  result := public.hub_import_nextrade_sales_invoices(request_base || jsonb_build_object('invoices',
    jsonb_build_array(base || jsonb_build_object('source_file','renamed-synthetic.csv'))));
  if result->>'unchanged' is distinct from '1' or result->'rows'->0->>'included' is distinct from 'true'
    or result->'rows'->0->>'revision' is distinct from '2' then raise exception 'SMOKE: selected idempotence failed'; end if;
  if (select count(*) from public.nextrade_sales_invoice_events where invoice_id=target) <> 2 then
    raise exception 'SMOKE: idempotence created audit entries'; end if;
  raise notice 'PASS reimport idempotence preserves selection/revision/audit';

  select to_jsonb(i) into saved_before from public.nextrade_sales_invoices i where id=target;
  select count(*) into audit_count from public.nextrade_sales_invoice_events where actor_id=actor;
  -- The A key sorts before Z, proving a preceding successful insert/audit is rolled back.
  earlier := base || jsonb_build_object('source_key','wave:' || business || ':invoice:' || tag || '-A',
    'invoice_number',tag || '-A');
  changed := base || jsonb_build_object('subtotal',120,'total',125,'source_hash',repeat('b',64),
    'line_items',jsonb_build_array(jsonb_build_object('description','Changed synthetic paper','amount',120,'source_format','invoice_csv')));
  begin
    perform public.hub_import_nextrade_sales_invoices(request_base || jsonb_build_object('invoices',jsonb_build_array(earlier,changed)));
    raise exception 'SMOKE: selected changed batch was accepted';
  exception when raise_exception then
    if sqlerrm <> 'NT_INVOICE_SELECTION_CONFLICT' then raise; end if;
  end;
  if exists(select from public.nextrade_sales_invoices where source_key=earlier->>'source_key')
    or (select to_jsonb(i) from public.nextrade_sales_invoices i where id=target) is distinct from saved_before
    or (select count(*) from public.nextrade_sales_invoice_events where actor_id=actor) <> audit_count then
    raise exception 'SMOKE: selected changed batch was not atomic'; end if;
  raise notice 'PASS selected-change rollback removes preceding insert and audit';

  historical := base || jsonb_build_object('source_key','wave:' || business || ':invoice:' || tag || '-OLD',
    'invoice_number',tag || '-OLD','invoice_date','2026-05-31');
  result := public.hub_import_nextrade_sales_invoices(request_base || jsonb_build_object('invoices',jsonb_build_array(historical)));
  historical_id := (result->'rows'->0->>'id')::uuid;
  begin
    perform public.hub_select_nextrade_sales_invoice(jsonb_build_object('actor',actor,'floor',null,
      'id',historical_id,'included',true,'revision',1));
    raise exception 'SMOKE: pre-cutoff selection was accepted';
  exception when raise_exception then
    if sqlerrm <> 'NT_INVOICE_NOT_ELIGIBLE' then raise; end if;
  end;
  raise notice 'PASS history can be stored but pre-June-1 selection is blocked';

  begin
    perform public.hub_select_nextrade_sales_invoice(jsonb_build_object('actor',actor,'floor','2026-07-01',
      'id',target,'included',false,'revision',2));
    raise exception 'SMOKE: history-hidden selection was accepted';
  exception when raise_exception then
    if sqlerrm <> 'NT_INVOICE_NOT_FOUND' then raise; end if;
  end;
  begin
    perform public.hub_import_nextrade_sales_invoices(request_base || jsonb_build_object('floor','2026-07-01',
      'invoices',jsonb_build_array(earlier)));
    raise exception 'SMOKE: history-hidden import was accepted';
  exception when raise_exception then
    if sqlerrm <> 'NT_INVOICE_HISTORY_WINDOW' then raise; end if;
  end;
  begin
    perform public.hub_import_nextrade_sales_invoices(request_base || jsonb_build_object('floor','2026-07-01',
      'invoices',jsonb_build_array(base || jsonb_build_object('invoice_date','2026-07-01'))));
    raise exception 'SMOKE: hidden invoice date rewrite was accepted';
  exception when raise_exception then
    if sqlerrm <> 'NT_INVOICE_NOT_FOUND' then raise; end if;
  end;
  raise notice 'PASS atomic history floor, including existing-date rewrite protection';

  draft := base || jsonb_build_object('source_key','wave:' || business || ':invoice:' || tag || '-DRAFT',
    'invoice_number',tag || '-DRAFT','status','DRAFT');
  result := public.hub_import_nextrade_sales_invoices(request_base || jsonb_build_object('invoices',jsonb_build_array(draft)));
  draft_id := (result->'rows'->0->>'id')::uuid;
  result := public.hub_select_nextrade_sales_invoice(jsonb_build_object('actor',actor,'floor',null,
    'id',draft_id,'included',true,'revision',1));
  if result->'row'->>'status' is distinct from 'DRAFT' or result->'row'->>'included' is distinct from 'true' then
    raise exception 'SMOKE: provisional draft selection failed'; end if;
  raise notice 'PASS DRAFT is selectable without changing posting status';

  if has_table_privilege('service_role','public.nextrade_sales_invoices','DELETE')
    or has_table_privilege('service_role','public.nextrade_sales_invoice_events','UPDATE')
    or has_table_privilege('service_role','public.nextrade_sales_invoice_events','DELETE') then
    raise exception 'SMOKE: service-role deletion/audit privileges too broad'; end if;
  if (select count(*) from pg_class where oid in ('public.nextrade_sales_invoices'::regclass,
    'public.nextrade_sales_invoice_events'::regclass) and relrowsecurity) <> 2 then
    raise exception 'SMOKE: RLS not enabled'; end if;
  foreach role_name in array array['anon','authenticated'] loop
    execute 'reset role';
    execute format('set local role %I',role_name);
    denied := false;
    begin perform id from public.nextrade_sales_invoices where id=target;
    exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'SMOKE: % can read invoice table',role_name; end if;
    denied := false;
    begin perform id from public.nextrade_sales_invoice_events where invoice_id=target;
    exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'SMOKE: % can read audit table',role_name; end if;
    denied := false;
    begin perform public.hub_import_nextrade_sales_invoices(request_base || jsonb_build_object('invoices',jsonb_build_array(base)));
    exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'SMOKE: % can execute import RPC',role_name; end if;
    denied := false;
    begin perform public.hub_select_nextrade_sales_invoice(jsonb_build_object('actor',actor,'floor',null,
      'id',target,'included',true,'revision',2));
    exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'SMOKE: % can execute selection RPC',role_name; end if;
  end loop;
  execute 'reset role';
  raise notice 'PASS RLS, service-role privilege bounds, anon/authenticated denial';
end
$smoke$;

select 'PASS: all NextTrade smoke assertions completed; fixture transaction rolls back next' as smoke_result;
rollback;
