-- Additive, server-only. Existing bank rows, categories and archive evidence stay unchanged.
-- A failure in either existing operation rolls back both, including their audit events.
begin;
create or replace function public.acct_stmt_auto_reconcile(
  p_statement uuid, p_revision integer, p_actor uuid, p_private boolean,
  p_lines jsonb, p_opening bigint, p_closing bigint
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.acct_stmt_statements%rowtype;
  r jsonb;
  ids uuid[];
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
      left join public.bank_transactions t on t.id=(x->>'id')::uuid
      where t.id is null or public.acct_stmt_signed(t.amount_abs,t.direction) is distinct from (x->>'amount')::bigint
        or coalesce(t.posted_date,t.date) is distinct from (x->>'date')::date) then
      return jsonb_build_object('error', 'changed');
    end if;
    if p_opening is distinct from coalesce((select closing_minor from public.acct_stmt_prior(s.id)), s.opening_minor) then
      return jsonb_build_object('error', 'chain_break');
    end if;
    next_revision := s.revision;
    if cardinality(ids)>0 then
      r := public.acct_stmt_tick(s.id,next_revision,p_actor,p_private,ids,null,'auto');
      if r->>'ok' is distinct from 'true' then raise exception using errcode='P0002', message=r::text; end if;
      next_revision := (r->>'revision')::integer;
    end if;
    r := public.acct_stmt_reconcile(s.id,next_revision,p_actor,p_private);
    if r->>'ok' is distinct from 'true' then raise exception using errcode='P0002', message=r::text; end if;
    return r || jsonb_build_object('count',cardinality(ids));
  exception
    when sqlstate 'P0001' then return jsonb_build_object('error',replace(sqlerrm,'acct_stmt:',''));
    when sqlstate 'P0002' then return sqlerrm::jsonb;
  end;
end;
$$;
revoke all on function public.acct_stmt_auto_reconcile(uuid,integer,uuid,boolean,jsonb,bigint,bigint) from public,anon,authenticated;
grant execute on function public.acct_stmt_auto_reconcile(uuid,integer,uuid,boolean,jsonb,bigint,bigint) to service_role;
commit;
