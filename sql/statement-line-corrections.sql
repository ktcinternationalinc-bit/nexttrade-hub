-- Reconciliation only. Original feed rows and PDFs are never updated.
begin;
set local lock_timeout = '5s';
create table public.acct_stmt_line_changes (
  line_id uuid primary key, company_id text not null, account_key text not null,
  original_day date not null, original_minor bigint not null,
  new_day date not null, new_minor bigint not null check (new_minor <> 0),
  removed boolean not null, statement_id uuid not null references public.acct_stmt_statements(id)
);
alter table public.acct_stmt_line_changes enable row level security;
revoke all on public.acct_stmt_line_changes from public, anon, authenticated, service_role;

-- Do not carry an override across a changed source transaction, account or company.
create view public.acct_stmt_feed as
select t.id, t.wave_business_id, t.account_id,
  coalesce(c.new_day,t.date) as date, coalesce(c.new_day,t.posted_date) as posted_date,
  coalesce(abs(c.new_minor)/100.0,t.amount_abs) as amount_abs,
  case when c.new_minor > 0 then 'in' when c.new_minor < 0 then 'out' else t.direction end as direction,
  case when c.removed then 'duplicate' else t.review_status end as review_status,
  case when c.removed then 'removed' when c.line_id is not null then 'edited' end as correction,
  t.pending,t.iso_currency,t.name,t.merchant_name,t.category,t.hub_category,t.company_category,t.classification,t.wave_category_name
from public.bank_transactions t left join public.acct_stmt_line_changes c on c.line_id=t.id
  and c.company_id=t.wave_business_id and c.account_key=public.acct_stmt_feed_key(t.wave_business_id,t.account_id)
  and c.original_day=coalesce(t.posted_date,t.date) and c.original_minor=public.acct_stmt_signed(t.amount_abs,t.direction)
  and t.review_status is distinct from 'duplicate' and t.pending is not true;
revoke all on public.acct_stmt_feed from public, anon, authenticated;
grant select on public.acct_stmt_feed to service_role;

-- Keep all existing account, approval and locking logic. Abort if a parallel release changed any expected definition.
do $migration$
declare f record; def text; installed int := 0;
begin
  for f in select p.oid,p.proname,md5(p.prosrc) as actual,expected.digest from pg_proc p
    join (values ('acct_stmt_changed_lines','4a3cc58e81bc5ed048ed3f865fdb300d'),
      ('acct_stmt_detail','385b7fbbaa76ae37623ef8986b4caaac'),
      ('acct_stmt_tick','c3a12bbc8266980b77299002da6d5f74'),
      ('acct_stmt_auto_reconcile','23e1a111d4726c93b2acfe81139e6ed3')) expected(name,digest)
      on expected.name=p.proname where p.pronamespace='public'::regnamespace
  loop
    if f.actual <> f.digest then raise exception 'Recheck % before installing corrections', f.proname; end if;
    def := replace(pg_get_functiondef(f.oid),'public.bank_transactions t','public.acct_stmt_feed t');
    if f.proname='acct_stmt_detail' then
      def := replace(def,'t.name, t.merchant_name,','t.correction, t.name, t.merchant_name,');
      def := replace(def,'''duplicate'', t.duplicate,','''duplicate'', t.duplicate, ''correction'', t.correction,');
    elsif f.proname='acct_stmt_tick' then
      def := replace(def,'select d.a into bad','perform 1 from public.bank_transactions where id=any(p_add) order by id for share;
    select d.a into bad');
    end if;
    execute def;
    installed := installed + 1;
  end loop;
  if installed <> 4 then raise exception 'Missing statement functions'; end if;
end $migration$;

create function public.acct_stmt_correct_line(p_statement uuid,p_revision integer,p_actor uuid,p_private boolean,
  p_line uuid,p_mode text,p_day date,p_minor bigint,p_expected_day date,p_expected_minor bigint,
  p_expected_state text,p_reason text,p_floor date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  s public.acct_stmt_statements%rowtype;
  t public.bank_transactions%rowtype;
  v public.acct_stmt_feed%rowtype;
  old_day date; old_minor bigint; raw_day date; raw_minor bigint;
  before_data jsonb; after_data jsonb;
begin
  if p_actor is null or p_line is null or p_revision is null or p_mode is null or p_mode not in ('edit','remove','restore')
    or coalesce(length(trim(p_reason)),0) not between 10 and 300 then return jsonb_build_object('error','invalid'); end if;
  begin
    s := public.acct_stmt_lock(p_statement,p_revision,p_private,false);
  exception when sqlstate 'P0001' then return jsonb_build_object('error',replace(sqlerrm,'acct_stmt:','')); end;
  select * into t from public.bank_transactions where id=p_line for update;
  if not found or t.wave_business_id is distinct from s.company_id or t.pending is true or t.review_status='duplicate'
    or public.acct_stmt_feed_key(s.company_id,t.account_id) is distinct from s.account_key
    then return jsonb_build_object('error','line'); end if;
  select * into v from public.acct_stmt_feed where id=p_line;
  old_day := coalesce(v.posted_date,v.date); old_minor := public.acct_stmt_signed(v.amount_abs,v.direction);
  raw_day := coalesce(t.posted_date,t.date); raw_minor := public.acct_stmt_signed(t.amount_abs,t.direction);
  if old_day is null or old_minor is null or old_day is distinct from p_expected_day or old_minor is distinct from p_expected_minor
    or v.correction is distinct from p_expected_state then return jsonb_build_object('error','revision'); end if;
  if s.period_from < p_floor or old_day < p_floor or raw_day < p_floor
    or not (old_day between s.period_from - 3 and s.period_to + 3)
    or exists(select 1 from public.acct_stmt_cleared where bank_transaction_id=p_line and removed_at is null)
    or exists(select 1 from public.acct_stmt_statements other where other.company_id=s.company_id and other.account_key=s.account_key
      and other.status='reconciled' and (old_day between other.period_from and other.period_to
        or raw_day between other.period_from and other.period_to))
    then return jsonb_build_object('error','line_locked'); end if;
  if p_mode='restore' then
    if v.correction is null then return jsonb_build_object('error','revision'); end if;
    p_day:=raw_day; p_minor:=raw_minor;
  elsif v.correction='removed' then return jsonb_build_object('error','revision');
  elsif p_mode='remove' then p_day:=old_day; p_minor:=old_minor;
  elsif p_day is null or p_day not between s.period_from and s.period_to or p_minor is null or p_minor=0
    or p_minor not between -99999999999999 and 99999999999999 or (p_day=old_day and p_minor=old_minor)
    then return jsonb_build_object('error','invalid'); end if;
  if p_mode='restore' then
    delete from public.acct_stmt_line_changes where line_id=p_line;
  else
    insert into public.acct_stmt_line_changes values (p_line,s.company_id,s.account_key,raw_day,raw_minor,p_day,p_minor,p_mode='remove',s.id)
    on conflict (line_id) do update set company_id=excluded.company_id,account_key=excluded.account_key,
      original_day=excluded.original_day,original_minor=excluded.original_minor,new_day=excluded.new_day,new_minor=excluded.new_minor,
      removed=excluded.removed,statement_id=excluded.statement_id;
  end if;
  before_data:=jsonb_build_object('line_id',p_line,'counts_on',old_day,'amount_minor',old_minor,'state',v.correction);
  after_data:=jsonb_build_object('line_id',p_line,'kind','feed_'||p_mode,'counts_on',p_day,'amount_minor',p_minor,'reason',trim(p_reason));
  perform public.acct_stmt_event(s.id,s.company_id,s.account_key,p_actor,'line_fix',before_data,after_data);
  -- Shared audit points to the protected statement. Keep amounts and private reasons inside its access boundary.
  insert into public.hub_audit_log(actor_id,action,entity,entity_id,details)
    values(p_actor,'statement_line_'||p_mode,'bank_statement',s.id::text,
      jsonb_build_object('line_id',p_line,'period_to',s.period_to,'history','See statement audit for protected details'));
  update public.acct_stmt_statements set revision=revision+1 where id=s.id;
  return jsonb_build_object('ok',true,'revision',s.revision+1);
end;
$$;
revoke all on function public.acct_stmt_correct_line(uuid,integer,uuid,boolean,uuid,text,date,bigint,date,bigint,text,text,date) from public,anon,authenticated;
grant execute on function public.acct_stmt_correct_line(uuid,integer,uuid,boolean,uuid,text,date,bigint,date,bigint,text,text,date) to service_role;
notify pgrst,'reload schema';
commit;
