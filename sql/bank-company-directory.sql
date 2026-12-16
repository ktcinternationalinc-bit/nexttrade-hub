-- Bank-only companies. Apply after accounting-portal-statements.sql. Keeps existing IDs,
-- Wave registrations, bank data and PDF paths. No company is connected by this script.
begin;
set local lock_timeout = '5s';
create table if not exists public.acct_bank_companies (
  id text primary key default ('bc_' || replace(gen_random_uuid()::text,'-',''))
    check (id ~ '^bc_[0-9a-f]{32}$'),
  label text not null check (length(label) between 2 and 100 and label = btrim(label)
    and label !~ '[[:cntrl:]/\\|]' and lower(label) not in ('ktc','rtm','nextrade')),
  created_at timestamptz not null default now(),
  created_by uuid
);
create unique index if not exists acct_bank_companies_name on public.acct_bank_companies
  (lower(regexp_replace(label,'[[:space:]]+', ' ', 'g')));
alter table public.acct_bank_companies enable row level security;
revoke all on public.acct_bank_companies from public, anon, authenticated, service_role;
grant select,insert on public.acct_bank_companies to service_role;
insert into public.acct_bank_companies (label) values ('786 Ventures LLC'), ('Premier Executive Consulting LLC')
on conflict do nothing;

create or replace function public.acct_valid_bank_company(p_company text)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(p_company in ('QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk', 'NEXTRADE_BOOKS', 'RTM_BOOKS'),false)
    or exists (select 1 from public.acct_bank_companies where id = p_company)
$$;
revoke all on function public.acct_valid_bank_company(text) from public,anon,authenticated;
grant execute on function public.acct_valid_bank_company(text) to service_role;

-- Replace the three legacy allowlists in a single transaction, keeping validation enabled.
alter table public.acct_stmt_manual_accounts
  drop constraint acct_stmt_manual_accounts_company_id_check,
  add constraint acct_stmt_manual_accounts_company_id_check check (public.acct_valid_bank_company(company_id));
alter table public.acct_stmt_statements
  drop constraint acct_stmt_statements_company_id_check,
  add constraint acct_stmt_statements_company_id_check check (public.acct_valid_bank_company(company_id));
alter table public.acct_stmt_files
  drop constraint acct_stmt_files_storage_path_check,
  add constraint acct_stmt_files_storage_path_check check (
    storage_path ~ '^(ktc|nextrade|rtm|bc_[0-9a-f]{32})/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
    and (case when left(storage_path,3) = 'bc_' or left(company_id,3) = 'bc_'
      then split_part(storage_path,'/',1) = company_id and public.acct_valid_bank_company(company_id)
      else true end)
  );

-- Preserve the installed function versions. Abort and roll back if their allowlists have drifted.
do $$
declare
  allowed text := $list$('QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk', 'NEXTRADE_BOOKS', 'RTM_BOOKS')$list$;
  before_sql text; after_sql text;
begin
  before_sql := pg_get_functiondef('public.acct_stmt_account_list(text[],boolean)'::regprocedure);
  after_sql := replace(before_sql,'a.wave_business_id in '||allowed,'public.acct_valid_bank_company(a.wave_business_id)');
  if after_sql <> before_sql then execute after_sql;
  elsif strpos(before_sql,'public.acct_valid_bank_company(a.wave_business_id)')=0 then raise exception 'Account list needs review'; end if;
  before_sql := pg_get_functiondef('public.acct_stmt_add_manual_account(uuid,text,text,text,text,text,boolean,uuid)'::regprocedure);
  after_sql := replace(before_sql,'p_company not in '||allowed,'not public.acct_valid_bank_company(p_company)');
  if after_sql <> before_sql then execute after_sql;
  elsif strpos(before_sql,'not public.acct_valid_bank_company(p_company)')=0 then raise exception 'Manual account check needs review'; end if;
end $$;

-- A dedicated bank link cannot move existing accounts, lines or connections to/from
-- a new company through legacy account-assignment or relinking flows.
create or replace function public.acct_bank_company_fence()
returns trigger language plpgsql security definer set search_path='' as $$
declare parent_id text;
begin
  if tg_op = 'UPDATE' and old.wave_business_id is distinct from new.wave_business_id
    and (left(old.wave_business_id,3)='bc_' or left(new.wave_business_id,3)='bc_') then
    raise exception 'Bank-only companies require a dedicated bank link';
  end if;
  if tg_table_name <> 'bank_connections' then
    select wave_business_id into parent_id from public.bank_connections where id=new.connection_id;
    if (left(parent_id,3)='bc_' or left(new.wave_business_id,3)='bc_')
       and parent_id is distinct from new.wave_business_id then
      raise exception 'Bank company does not match the connection';
    end if;
  end if;
  if left(new.wave_business_id,3)='bc_' then
    if not public.acct_valid_bank_company(new.wave_business_id) then raise exception 'Unknown bank company'; end if;
    if tg_table_name='plaid_accounts' then new.is_private := true; end if;
  end if;
  return new;
end $$;
revoke all on function public.acct_bank_company_fence() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['bank_connections','plaid_accounts','bank_transactions'] loop
    execute format('drop policy if exists acct_bank_company_scope on public.%I',t);
    execute format('drop policy if exists acct_bank_company_anon on public.%I',t);
    execute format($p$create policy acct_bank_company_anon on public.%I as restrictive for all to anon
      using (left(coalesce(wave_business_id,''),3) <> 'bc_')
      with check (left(coalesce(wave_business_id,''),3) <> 'bc_')$p$, t);
    execute format($p$create policy acct_bank_company_scope on public.%I as restrictive for all to authenticated
      using (left(coalesce(wave_business_id,''),3) <> 'bc_')
      with check (left(coalesce(wave_business_id,''),3) <> 'bc_')$p$, t);
    execute format('drop trigger if exists acct_bank_company_fence on public.%I',t);
    execute format('create trigger acct_bank_company_fence before insert or update of wave_business_id%s on public.%I
      for each row execute function public.acct_bank_company_fence()',
      case t when 'plaid_accounts' then ',connection_id,is_private' when 'bank_transactions' then ',connection_id' else '' end, t);
  end loop;
end $$;
notify pgrst, 'reload schema';
commit;
