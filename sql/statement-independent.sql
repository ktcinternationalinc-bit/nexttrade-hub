-- Additional service-only route. Manual, archive and standard auto RPCs stay unchanged.
begin;
do $$begin
  if (select md5(prosrc) from pg_proc where oid='public.acct_stmt_auto_reconcile(uuid,integer,uuid,boolean,jsonb,bigint,bigint)'::regprocedure) is distinct from '01e183e895dae629ef3190c96859a888'
    or (select md5(prosrc) from pg_proc where oid='public.acct_stmt_reconcile(uuid,integer,uuid,boolean)'::regprocedure) is distinct from '2d50357cf90b2ee4ca722cad388c9e3a'
  then raise exception 'Reconciliation source changed. Review before applying this migration.'; end if;
end $$;
CREATE OR REPLACE FUNCTION public.acct_stmt_verified_finish(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.acct_stmt_statements%rowtype;
  acc record;
  prev record;
  opening bigint;
  sum_in bigint; sum_out bigint; n integer;
  diff bigint;
  sig text;
begin
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, false);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;
  if s.closing_minor is null then return jsonb_build_object('error', 'no_closing'); end if;
  select * into acc from public.acct_stmt_account_list(array[s.company_id], p_private) a where a.account_key = s.account_key;
  select * into prev from public.acct_stmt_prior(s.id);
  if prev.id is not null then
    if prev.status <> 'open' then return jsonb_build_object('error', 'prior_open', 'prior_to', prev.period_to); end if;
    if public.acct_stmt_effective(prev.id) <> 'open' then return jsonb_build_object('error', 'prior_recheck', 'prior_to', prev.period_to); end if;
    if s.opening_minor is not null and s.opening_minor <> prev.closing_minor then
      return jsonb_build_object('error', 'chain_break', 'prior_closing', prev.closing_minor, 'opening', s.opening_minor);
    end if;
    opening := prev.closing_minor;
  else
    return jsonb_build_object('error', 'prior_open');
  end if;
  if public.acct_stmt_changed_lines(s.id) > 0 then return jsonb_build_object('error', 'changed'); end if;
  select coalesce(sum(amount_minor) filter (where amount_minor > 0), 0), coalesce(-sum(amount_minor) filter (where amount_minor < 0), 0), count(*)
    into sum_in, sum_out, n from public.acct_stmt_cleared where statement_id = s.id and removed_at is null;
  diff := s.closing_minor - (opening + (case when acc.kind = 'card' then sum_out - sum_in else sum_in - sum_out end));
  if diff <> 0 then return jsonb_build_object('error', 'difference', 'difference', diff); end if;
  select encode(sha256(convert_to(jsonb_build_array('acct-stmt-v1', s.id, opening, s.closing_minor,
      coalesce((select jsonb_agg(jsonb_build_array(c.bank_transaction_id, c.amount_minor, c.line_date) order by c.bank_transaction_id)
        from public.acct_stmt_cleared c where c.statement_id = s.id and c.removed_at is null), '[]'::jsonb))::text, 'UTF8')), 'hex')
    into sig;
  update public.acct_stmt_statements set status = 'reconciled', opening_minor = opening,
    opening_source = coalesce(s.opening_source, 'carried'), reconciled_by = p_actor, reconciled_at = now(), reconciled_signature = sig,
    revision = revision + 1 where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'reconcile',
    jsonb_build_object('status', s.status),
    jsonb_build_object('status', 'reconciled', 'independent', true, 'prior_open_id', prev.id, 'prior_open_to', prev.period_to, 'reason', 'Exact PDF matches and contiguous PDF balances. Prior remains open.', 'opening_minor', opening, 'closing_minor', s.closing_minor, 'cleared_in_minor', sum_in,
      'cleared_out_minor', sum_out, 'cleared_count', n, 'signature', sig));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1, 'signature', sig);
end;
$function$
;
revoke all on function public.acct_stmt_verified_finish(uuid,integer,uuid,boolean) from public,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.acct_stmt_auto_independent(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean, p_lines jsonb, p_opening bigint, p_closing bigint, p_prior uuid, p_pdf uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.acct_stmt_statements%rowtype;
  r jsonb;
  ids uuid[];
  required_ids uuid[];
  prev public.acct_stmt_statements%rowtype;
  next_revision integer;
begin
  if p_actor is null or p_lines is null or jsonb_typeof(p_lines) <> 'array'
    or jsonb_array_length(p_lines) > 6000 or p_opening is null or p_closing is null then
    return jsonb_build_object('error', 'invalid');
  end if;
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, false);
    if s.closing_minor is distinct from p_closing then
      return jsonb_build_object('error', 'revision');
    end if;
    if exists(select 1 from public.acct_stmt_cleared where statement_id=s.id and removed_at is null) then
      return jsonb_build_object('error', 'has_ticks');
    end if;
    select coalesce(array_agg((x->>'id')::uuid), '{}'::uuid[]) into ids from jsonb_array_elements(p_lines) x;
    if cardinality(ids) <> (select count(distinct v) from unnest(ids) v) then
      return jsonb_build_object('error', 'invalid');
    end if;
    -- Hold the selected source rows through the final signature, and compare the snapshot used to match.
    perform 1 from public.bank_transactions where id=any(ids) order by id for share;
    if exists(select 1 from jsonb_array_elements(p_lines) x
      left join public.acct_stmt_feed t on t.id=(x->>'id')::uuid
      where t.id is null or public.acct_stmt_signed(t.amount_abs,t.direction) is distinct from (x->>'amount')::bigint
        or coalesce(t.posted_date,t.date) is distinct from (x->>'date')::date) then
      return jsonb_build_object('error', 'changed');
    end if;
    if p_opening is distinct from coalesce((select closing_minor from public.acct_stmt_prior(s.id)), s.opening_minor) then
      return jsonb_build_object('error', 'chain_break');
    end if;
    select * into prev from public.acct_stmt_statements where id=p_prior
      and company_id=s.company_id and account_key=s.account_key for share;
    if not found or p_prior is distinct from (select id from public.acct_stmt_prior(s.id))
      or prev.status is distinct from 'open' or prev.period_to + 1 <> s.period_from
      or prev.closing_source is distinct from 'read' or prev.closing_minor is distinct from p_opening
      or s.closing_source is distinct from 'read' or s.opening_source='typed'
      or public.acct_stmt_changed_lines(prev.id)>0
      or not exists (select 1 from public.acct_stmt_files f where f.statement_id=prev.id
        and f.company_id=prev.company_id and f.account_key=prev.account_key
        and f.period_from=prev.period_from and f.period_to=prev.period_to)
      or p_pdf is null or p_pdf is distinct from (select id from public.acct_stmt_files
        where statement_id=s.id and company_id=s.company_id and account_key=s.account_key
        and period_from=s.period_from and period_to=s.period_to order by uploaded_at desc,id desc limit 1)
    then return jsonb_build_object('error','independent_source'); end if;
    -- Require every in-period entry, even if an omitted pair would net to zero.
    -- A pending transaction cannot be cleared by acct_stmt_tick.
    select coalesce(array_agg(t.id order by t.id),'{}'::uuid[]) into required_ids
    from public.acct_stmt_feed t where t.wave_business_id=s.company_id
      and public.acct_stmt_feed_key(s.company_id,t.account_id)=s.account_key
      and coalesce(t.posted_date,t.date) between s.period_from and s.period_to
      and t.review_status is distinct from 'duplicate';
    if required_ids is distinct from array(select unnest(ids) order by 1)
    then return jsonb_build_object('error','independent_rows'); end if;
    next_revision := s.revision;
    if cardinality(ids)>0 then
      r := public.acct_stmt_tick(s.id,next_revision,p_actor,p_private,ids,null,'auto');
      if r->>'ok' is distinct from 'true' then raise exception using errcode='P0002', message=r::text; end if;
      next_revision := (r->>'revision')::integer;
    end if;
    r := public.acct_stmt_verified_finish(s.id,next_revision,p_actor,p_private);
    if r->>'ok' is distinct from 'true' then raise exception using errcode='P0002', message=r::text; end if;
    return r || jsonb_build_object('count',cardinality(ids));
  exception
    when sqlstate 'P0001' then return jsonb_build_object('error',replace(sqlerrm,'acct_stmt:',''));
    when sqlstate 'P0002' then return sqlerrm::jsonb;
  end;
end;
$function$
;
revoke all on function public.acct_stmt_auto_independent(uuid,integer,uuid,boolean,jsonb,bigint,bigint,uuid,uuid) from public,anon,authenticated;
grant execute on function public.acct_stmt_auto_independent(uuid,integer,uuid,boolean,jsonb,bigint,bigint,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
