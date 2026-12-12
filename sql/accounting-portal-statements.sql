-- Accounting portal, Build 1 — bank statements and QuickBooks-style reconciliation (Max, 11 Dec 2026: "I want the actual freaking
-- statement to be uploaded ... so anybody can see it ... The account, you just look at the last 4 digits, period.").
--
-- WHAT THIS ADDS (nothing existing is dropped, emptied or changed; the old monthly statement tables stay as they are):
--   1. a PRIVATE storage bucket 'bank-statements' (PDF only, 50 MB a file) that the browser can never read or list: the Hub server
--      hands out a one-time signed upload place and streams every open itself after checking who is asking;
--   2. acct_stmt_manual_accounts  — an account that is not in the bank feed (a closed account, a card with no link), last 4 only;
--   3. acct_stmt_statements       — one row per statement: company, account, period from–to (any dates, not a calendar month),
--                                   opening (typed once and approved by a second person, or carried from the previous statement),
--                                   closing (read from the PDF or typed), Reconciled by / at and the lock signature;
--   4. acct_stmt_files            — APPEND-ONLY: one row per uploaded PDF (company, account, period, sha256, bytes, who, when);
--   5. acct_stmt_file_opens       — APPEND-ONLY: every time somebody opens a statement PDF;
--   6. acct_stmt_cleared          — the cleared-line set (a line clears on one statement only; un-ticking keeps the row, stamped);
--   7. acct_stmt_events           — APPEND-ONLY history: who, when, what, before and after;
--   8. functions the Hub server calls (service role only): account list, grid (ONE call for every account × month), statement
--      detail, file add, balances, opening approval, tick / untick, reconcile, reopen, void, open-log, manual account.
-- RLS is on for every table, the browser roles get nothing, and the service role only reads tables: every write goes through the
-- functions below, which check the account, the company and the revision inside the database.
-- Account numbers: only the last 4 digits are ever stored. Company ids: KTC, Nextrade, RTM only — KANDIL EGYPT is never here.
-- Re-runnable: every step is "if not exists" / "create or replace".
-- Undo: sql/accounting-portal-statements-ROLLBACK.sql (removes the functions so the screen says "not installed"; keeps all data).

begin;

-- 1. The private bucket ---------------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bank-statements', 'bank-statements', false, 52428800, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 52428800, allowed_mime_types = array['application/pdf'];
-- No rule opens this bucket to the browser; the RESTRICTIVE rule keeps it shut even if a broad rule is ever added elsewhere
-- (same pattern as vault_private_closed_to_browser / training_library_closed_to_browser).
do $pol$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'bank_statements_closed_to_browser') then
    create policy bank_statements_closed_to_browser on storage.objects as restrictive for all to anon, authenticated
      using (bucket_id <> 'bank-statements') with check (bucket_id <> 'bank-statements');
  end if;
end
$pol$;

-- 2. Tables ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.acct_stmt_manual_accounts (
  id uuid primary key,
  company_id text not null check (company_id in ('QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk', 'NEXTRADE_BOOKS', 'RTM_BOOKS')),
  kind text not null check (kind in ('bank', 'card')),
  last_four text not null check (last_four ~ '^[0-9]{4}$'),
  bank_name text not null check (char_length(bank_name) between 1 and 60 and bank_name !~ '[0-9]{5}'),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  is_private boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (company_id, kind, last_four, bank_name)
);

create table if not exists public.acct_stmt_statements (
  id uuid primary key,
  company_id text not null check (company_id in ('QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk', 'NEXTRADE_BOOKS', 'RTM_BOOKS')),
  account_key text not null check (account_key ~ '^(bank|card):[0-9]{4}:[a-z0-9]{1,40}$'
    or account_key ~ '^manual:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  period_from date not null,
  period_to date not null,
  opening_minor bigint check (abs(opening_minor) <= 99999999999999),
  opening_source text check (opening_source in ('typed', 'carried')),
  opening_by uuid, opening_at timestamptz,
  opening_approved_by uuid, opening_approved_at timestamptz,
  closing_minor bigint check (abs(closing_minor) <= 99999999999999),
  closing_source text check (closing_source in ('read', 'typed')),
  closing_by uuid, closing_at timestamptz,
  status text not null default 'open' check (status in ('open', 'reconciled', 'void')),
  reconciled_by uuid, reconciled_at timestamptz,
  reconciled_signature text check (reconciled_signature ~ '^[0-9a-f]{64}$'),
  void_reason text check (char_length(void_reason) <= 300),
  revision integer not null default 1 check (revision > 0),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check (period_from <= period_to and period_to - period_from <= 400 and period_from >= date '2020-01-01'),
  check ((opening_minor is null) = (opening_source is null)),
  check ((closing_minor is null) = (closing_source is null)),
  check (status <> 'reconciled' or (reconciled_by is not null and reconciled_at is not null and reconciled_signature is not null
    and opening_minor is not null and closing_minor is not null))
);
create index if not exists acct_stmt_statements_account on public.acct_stmt_statements (company_id, account_key, period_to);

create table if not exists public.acct_stmt_files (
  id uuid primary key,
  statement_id uuid not null references public.acct_stmt_statements (id),
  company_id text not null,
  account_key text not null,
  period_from date not null,
  period_to date not null,
  storage_path text not null unique check (storage_path ~ '^(ktc|nextrade|rtm)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes bigint not null check (bytes between 5 and 52428800),
  uploaded_by uuid not null,
  uploaded_at timestamptz not null default now(),
  unique (statement_id, sha256)
);
create index if not exists acct_stmt_files_statement on public.acct_stmt_files (statement_id);

create table if not exists public.acct_stmt_file_opens (
  id bigserial primary key,
  file_id uuid not null references public.acct_stmt_files (id),
  statement_id uuid not null,
  company_id text not null,
  opened_by uuid not null,
  opened_at timestamptz not null default now()
);

create table if not exists public.acct_stmt_cleared (
  id bigserial primary key,
  statement_id uuid not null references public.acct_stmt_statements (id),
  company_id text not null,
  account_key text not null,
  bank_transaction_id uuid not null,
  amount_minor bigint not null,
  line_date date not null,
  source text not null check (source in ('auto', 'manual')),
  cleared_by uuid not null,
  cleared_at timestamptz not null default now(),
  removed_by uuid,
  removed_at timestamptz,
  check ((removed_by is null) = (removed_at is null))
);
-- a bank line clears on ONE live statement only
create unique index if not exists acct_stmt_cleared_live on public.acct_stmt_cleared (company_id, account_key, bank_transaction_id) where removed_at is null;
create index if not exists acct_stmt_cleared_statement on public.acct_stmt_cleared (statement_id) where removed_at is null;

create table if not exists public.acct_stmt_events (
  id bigserial primary key,
  statement_id uuid,
  company_id text not null,
  account_key text not null,
  actor uuid not null,
  at timestamptz not null default now(),
  action text not null check (action in ('create', 'file', 'closing', 'opening', 'approve_opening', 'tick', 'reconcile', 'reopen',
    'void', 'open_file', 'add_account')),
  before jsonb,
  after jsonb
);
create index if not exists acct_stmt_events_statement on public.acct_stmt_events (statement_id, id);

-- Append-only and never-delete guards (they hold for every role, the table owner included)
create or replace function public.acct_stmt_append_only() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Statement records are kept for good: % on % is not allowed.', tg_op, tg_table_name;
end;
$$;
create or replace function public.acct_stmt_no_delete() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Statement records are never deleted (% on %). Void or un-tick instead.', tg_op, tg_table_name;
end;
$$;
drop trigger if exists acct_stmt_files_append_only on public.acct_stmt_files;
create trigger acct_stmt_files_append_only before update or delete on public.acct_stmt_files for each row execute function public.acct_stmt_append_only();
drop trigger if exists acct_stmt_file_opens_append_only on public.acct_stmt_file_opens;
create trigger acct_stmt_file_opens_append_only before update or delete on public.acct_stmt_file_opens for each row execute function public.acct_stmt_append_only();
drop trigger if exists acct_stmt_events_append_only on public.acct_stmt_events;
create trigger acct_stmt_events_append_only before update or delete on public.acct_stmt_events for each row execute function public.acct_stmt_append_only();
drop trigger if exists acct_stmt_statements_no_delete on public.acct_stmt_statements;
create trigger acct_stmt_statements_no_delete before delete on public.acct_stmt_statements for each row execute function public.acct_stmt_no_delete();
drop trigger if exists acct_stmt_cleared_no_delete on public.acct_stmt_cleared;
create trigger acct_stmt_cleared_no_delete before delete on public.acct_stmt_cleared for each row execute function public.acct_stmt_no_delete();
drop trigger if exists acct_stmt_manual_accounts_no_delete on public.acct_stmt_manual_accounts;
create trigger acct_stmt_manual_accounts_no_delete before delete on public.acct_stmt_manual_accounts for each row execute function public.acct_stmt_no_delete();
-- truncate is refused for everyone too
drop trigger if exists acct_stmt_files_no_truncate on public.acct_stmt_files;
create trigger acct_stmt_files_no_truncate before truncate on public.acct_stmt_files for each statement execute function public.acct_stmt_append_only();
drop trigger if exists acct_stmt_events_no_truncate on public.acct_stmt_events;
create trigger acct_stmt_events_no_truncate before truncate on public.acct_stmt_events for each statement execute function public.acct_stmt_append_only();

alter table public.acct_stmt_manual_accounts enable row level security;
alter table public.acct_stmt_statements enable row level security;
alter table public.acct_stmt_files enable row level security;
alter table public.acct_stmt_file_opens enable row level security;
alter table public.acct_stmt_cleared enable row level security;
alter table public.acct_stmt_events enable row level security;
revoke all on public.acct_stmt_manual_accounts, public.acct_stmt_statements, public.acct_stmt_files, public.acct_stmt_file_opens,
  public.acct_stmt_cleared, public.acct_stmt_events from public, anon, authenticated, service_role;
grant select on public.acct_stmt_manual_accounts, public.acct_stmt_statements, public.acct_stmt_files, public.acct_stmt_file_opens,
  public.acct_stmt_cleared, public.acct_stmt_events to service_role;
revoke all on sequence public.acct_stmt_file_opens_id_seq, public.acct_stmt_cleared_id_seq, public.acct_stmt_events_id_seq
  from public, anon, authenticated, service_role;

-- 3. Small helpers --------------------------------------------------------------------------------------------------------------
create or replace function public.acct_stmt_inst_slug(p text) returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(left(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '', 'g'), 40), ''), 'bank');
$$;
-- + money in, − money out, in cents; null when the line cannot be read as money
create or replace function public.acct_stmt_signed(p_abs numeric, p_direction text) returns bigint language sql immutable set search_path = '' as $$
  select case when p_abs > 0 and p_direction in ('in', 'out') then round(p_abs * 100)::bigint * (case when p_direction = 'in' then 1 else -1 end) end;
$$;
-- the account key of one bank-feed account id inside a company (null = unknown account)
create or replace function public.acct_stmt_feed_key(p_company text, p_feed text) returns text language sql stable set search_path = '' as $$
  select min((case when a.type = 'credit' then 'card' else 'bank' end) || ':' || a.mask || ':' || public.acct_stmt_inst_slug(c.institution_name))
  from public.plaid_accounts a left join public.bank_connections c on c.id = a.connection_id
  where a.plaid_account_id = p_feed and a.wave_business_id = p_company and a.mask ~ '^[0-9]{4}$'
    and a.type in ('depository', 'checking', 'savings', 'credit');
$$;

-- 4. Accounts: every bank and card account of the companies asked for, one row per REAL account (company + kind + last 4 + bank).
-- Relinked copies of the same account are one account. Private = any copy not explicitly public (fails closed).
create or replace function public.acct_stmt_account_list(p_companies text[], p_private boolean)
returns table (company_id text, account_key text, kind text, last_four text, bank_name text, currency text,
  is_private boolean, payroll_account boolean, source text, feed_ids text[])
language sql stable security definer set search_path = '' as $$
  with feed as (
    select a.wave_business_id as company_id,
      case when a.type = 'credit' then 'card' else 'bank' end as kind,
      a.mask as last_four,
      public.acct_stmt_inst_slug(c.institution_name) as inst,
      c.institution_name, a.iso_currency, a.is_private, a.name, a.plaid_account_id
    from public.plaid_accounts a
    left join public.bank_connections c on c.id = a.connection_id
    where a.wave_business_id = any (p_companies)
      and a.wave_business_id in ('QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk', 'NEXTRADE_BOOKS', 'RTM_BOOKS')
      and a.mask ~ '^[0-9]{4}$'
      and a.type in ('depository', 'checking', 'savings', 'credit')
      and not (a.excluded_wave_business_id is not distinct from a.wave_business_id and a.hide_unlinked_transactions is true)
  ), grouped as (
    select f.company_id, f.kind || ':' || f.last_four || ':' || f.inst as account_key, f.kind, f.last_four,
      left(coalesce(min(f.institution_name), 'Bank'), 60) as bank_name,
      case when count(distinct f.iso_currency) = 1 then min(f.iso_currency) end as currency,
      bool_or(f.is_private is distinct from false) as is_private,
      bool_or(coalesce(f.name, '') ~* '\m(payroll|salary|salaries|wages?|gross pay|employer tax(es)?|warehouse staff)\M') as payroll_account,
      'feed'::text as source,
      array_agg(distinct f.plaid_account_id) filter (where f.plaid_account_id is not null) as feed_ids
    from feed f
    group by f.company_id, f.kind, f.last_four, f.inst
  ), manual as (
    select m.company_id, 'manual:' || m.id::text, m.kind, m.last_four, m.bank_name, m.currency, m.is_private,
      coalesce(m.bank_name, '') ~* '\m(payroll|salary|salaries|wages?)\M', 'manual'::text, array[]::text[]
    from public.acct_stmt_manual_accounts m
    where m.company_id = any (p_companies)
  )
  select * from (select * from grouped union all select * from manual) x
  where p_private is true or x.is_private is false
  order by x.company_id, x.kind, x.last_four, x.account_key;
$$;

-- 5. Status of one statement as the screens show it: void | reconciled | recheck | open.
-- Recheck = reconciled, then a cleared bank line changed (amount, date, deleted, marked duplicate, went pending, moved account)
-- or the opening no longer equals the previous statement's closing.
create or replace function public.acct_stmt_prior(p_statement uuid)
returns table (id uuid, period_from date, period_to date, closing_minor bigint, status text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.period_from, p.period_to, p.closing_minor, p.status
  from public.acct_stmt_statements s
  join public.acct_stmt_statements p on p.company_id = s.company_id and p.account_key = s.account_key
    and p.status <> 'void' and p.id <> s.id and p.period_to < s.period_from
  where s.id = p_statement
  order by p.period_to desc
  limit 1;
$$;

create or replace function public.acct_stmt_changed_lines(p_statement uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer
  from public.acct_stmt_cleared c
  left join public.bank_transactions t on t.id = c.bank_transaction_id
  where c.statement_id = p_statement and c.removed_at is null and (
    t.id is null
    or t.review_status is not distinct from 'duplicate'
    or t.pending is true
    or coalesce(t.posted_date, t.date) is distinct from c.line_date
    or public.acct_stmt_signed(t.amount_abs, t.direction) is distinct from c.amount_minor
    or t.wave_business_id is distinct from c.company_id
    or public.acct_stmt_feed_key(c.company_id, t.account_id) is distinct from c.account_key);
$$;

create or replace function public.acct_stmt_effective(p_statement uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when s.status = 'void' then 'void'
    when s.status = 'open' then 'open'
    when public.acct_stmt_changed_lines(s.id) > 0 then 'recheck'
    when exists (select 1 from public.acct_stmt_prior(s.id) p where p.closing_minor is distinct from s.opening_minor) then 'recheck'
    else 'reconciled' end
  from public.acct_stmt_statements s where s.id = p_statement;
$$;

-- 6. KTC 2025 archive reconciliations (sql/ktc-archive-reconcile.sql), reused in the grid. Missing → empty, never an error.
create or replace function public.acct_stmt_archive(p_companies text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not ('QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk' = any (p_companies)) then return '[]'::jsonb; end if;
  begin
    execute 'select public.tax_pack_archive_reconciliations($1, $2)' into result using date '2025-01-01', date '2025-12-31';
  exception when undefined_function or undefined_table or invalid_schema_name then
    return '[]'::jsonb;
  end;
  return coalesce(result, '[]'::jsonb);
end;
$$;

-- 7. The grid: every account × every month, in ONE call. The screen buckets statements by the month of their end date.
-- p_floor: the visibility window's first day for everyone but the super admin (null = no limit).
create or replace function public.acct_stmt_grid(p_companies text[], p_private boolean, p_from date, p_to date, p_floor date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with acc as (
    select * from public.acct_stmt_account_list(p_companies, p_private)
  ), st as (
    select s.id, s.company_id, s.account_key, s.period_from, s.period_to, s.status, s.closing_minor, s.opening_minor,
      s.reconciled_at, public.acct_stmt_effective(s.id) as effective,
      (select count(*) from public.acct_stmt_files f where f.statement_id = s.id) as files
    from public.acct_stmt_statements s
    join acc on acc.company_id = s.company_id and acc.account_key = s.account_key
    where s.status <> 'void' and s.period_to between p_from and p_to
      and (p_floor is null or s.period_from >= p_floor)
  )
  select jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('company_id', a.company_id, 'account_key', a.account_key, 'kind', a.kind,
        'last_four', a.last_four, 'bank_name', a.bank_name, 'currency', a.currency, 'payroll_account', a.payroll_account,
        'source', a.source) order by a.company_id, a.kind, a.last_four) from acc a), '[]'::jsonb),
    'statements', coalesce((select jsonb_agg(jsonb_build_object('id', st.id, 'company_id', st.company_id, 'account_key', st.account_key,
        'period_from', st.period_from, 'period_to', st.period_to, 'effective', st.effective, 'files', st.files,
        'has_closing', st.closing_minor is not null, 'reconciled_at', st.reconciled_at) order by st.period_to) from st), '[]'::jsonb),
    'archive', (select coalesce(jsonb_agg(r.v), '[]'::jsonb) from jsonb_array_elements(public.acct_stmt_archive(p_companies)) as r(v)
      where p_floor is null or (r.v->>'month')::date >= p_floor));
$$;

-- 8. One statement with everything the reconcile screen needs. null = not there or not visible to this person.
create or replace function public.acct_stmt_detail(p_statement uuid, p_private boolean, p_floor date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.acct_stmt_statements%rowtype;
  acc record;
  prev record;
  first_from date;
  win_from date;
  win_to date;
  lines jsonb;
  line_count integer;
begin
  select * into s from public.acct_stmt_statements where id = p_statement;
  if not found then return null; end if;
  if p_floor is not null and s.period_from < p_floor then return null; end if;
  select * into acc from public.acct_stmt_account_list(array[s.company_id], p_private) a where a.account_key = s.account_key;
  if not found then return null; end if;
  select * into prev from public.acct_stmt_prior(s.id);
  select min(x.period_from) into first_from from public.acct_stmt_statements x
    where x.company_id = s.company_id and x.account_key = s.account_key and x.status <> 'void';
  win_from := least(coalesce(first_from, s.period_from), s.period_from) - 3;
  win_to := s.period_to + 3;
  -- lines in the window that are not cleared on an EARLIER statement, plus every line cleared on this one (wherever it is now)
  with feeds as (
    select a.plaid_account_id from public.plaid_accounts a
    where a.wave_business_id = s.company_id and public.acct_stmt_feed_key(s.company_id, a.plaid_account_id) = s.account_key
  ), l as (
    select t.id, coalesce(t.posted_date, t.date) as day, public.acct_stmt_signed(t.amount_abs, t.direction) as amount_minor,
      t.pending is true as pending, t.review_status is not distinct from 'duplicate' as duplicate, t.iso_currency as currency,
      t.name, t.merchant_name, t.category, t.hub_category, t.company_category, t.classification, t.wave_category_name
    from public.bank_transactions t
    where (t.wave_business_id = s.company_id and t.account_id in (select f.plaid_account_id from feeds f)
        and coalesce(t.posted_date, t.date) between win_from and win_to)
      or t.id in (select c.bank_transaction_id from public.acct_stmt_cleared c where c.statement_id = s.id and c.removed_at is null)
  ), tagged as (
    select l.*, here.source as cleared_source, here.amount_minor as cleared_amount, here.line_date as cleared_date,
      other.statement_id as other_statement, op.period_to as other_period_to
    from l
    left join public.acct_stmt_cleared here on here.statement_id = s.id and here.bank_transaction_id = l.id and here.removed_at is null
    left join public.acct_stmt_cleared other on other.company_id = s.company_id and other.account_key = s.account_key
      and other.bank_transaction_id = l.id and other.removed_at is null and other.statement_id <> s.id
    left join public.acct_stmt_statements op on op.id = other.statement_id
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'date', t.day, 'amount', t.amount_minor, 'pending', t.pending, 'duplicate', t.duplicate,
      'currency', t.currency, 'name', t.name, 'merchant_name', t.merchant_name, 'category', t.category, 'hub_category', t.hub_category,
      'company_category', t.company_category, 'classification', t.classification, 'wave_category_name', t.wave_category_name,
      'cleared', t.cleared_source, 'cleared_amount', t.cleared_amount, 'cleared_date', t.cleared_date,
      'later_statement_to', t.other_period_to) order by t.day, t.id), '[]'::jsonb)
    into line_count, lines
  from tagged t
  where t.other_statement is null or t.other_period_to > s.period_to;
  return jsonb_build_object(
    'statement', jsonb_build_object('id', s.id, 'company_id', s.company_id, 'account_key', s.account_key,
      'period_from', s.period_from, 'period_to', s.period_to, 'status', s.status, 'effective', public.acct_stmt_effective(s.id),
      'opening_minor', s.opening_minor, 'opening_source', s.opening_source, 'opening_by', s.opening_by, 'opening_at', s.opening_at,
      'opening_by_name', (select u.name from public.users u where u.id = s.opening_by),
      'opening_approved_by', s.opening_approved_by, 'opening_approved_at', s.opening_approved_at,
      'opening_approved_by_name', (select u.name from public.users u where u.id = s.opening_approved_by),
      'closing_minor', s.closing_minor, 'closing_source', s.closing_source, 'closing_at', s.closing_at,
      'closing_by_name', (select u.name from public.users u where u.id = s.closing_by),
      'reconciled_at', s.reconciled_at, 'reconciled_by_name', (select u.name from public.users u where u.id = s.reconciled_by),
      'void_reason', s.void_reason, 'revision', s.revision, 'created_at', s.created_at,
      'changed_lines', public.acct_stmt_changed_lines(s.id)),
    'account', jsonb_build_object('company_id', acc.company_id, 'account_key', acc.account_key, 'kind', acc.kind,
      'last_four', acc.last_four, 'bank_name', acc.bank_name, 'currency', acc.currency, 'payroll_account', acc.payroll_account,
      'source', acc.source),
    'prior', case when prev.id is null then null else jsonb_build_object('id', prev.id, 'period_from', prev.period_from,
      'period_to', prev.period_to, 'closing_minor', prev.closing_minor, 'status', prev.status,
      'effective', public.acct_stmt_effective(prev.id)) end,
    'window', jsonb_build_object('from', win_from, 'to', win_to),
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'bytes', f.bytes, 'sha256', f.sha256, 'uploaded_at', f.uploaded_at,
      'uploaded_by_name', (select u.name from public.users u where u.id = f.uploaded_by)) order by f.uploaded_at)
      from public.acct_stmt_files f where f.statement_id = s.id), '[]'::jsonb),
    'line_count', line_count,
    -- ticked lines that are no longer in the bank feed at all (deleted): shown so they can be un-ticked
    'missing_lines', coalesce((select jsonb_agg(jsonb_build_object('id', c.bank_transaction_id, 'amount', c.amount_minor, 'date', c.line_date)
      order by c.line_date) from public.acct_stmt_cleared c where c.statement_id = s.id and c.removed_at is null
      and not exists (select 1 from public.bank_transactions t where t.id = c.bank_transaction_id)), '[]'::jsonb),
    'lines', case when line_count > 6000 then '[]'::jsonb else lines end,
    'events', coalesce((select jsonb_agg(e order by e.id desc) from (
      select ev.id, ev.action, ev.at, ev.before, ev.after, (select u.name from public.users u where u.id = ev.actor) as actor_name
      from public.acct_stmt_events ev where ev.statement_id = s.id order by ev.id desc limit 300) e), '[]'::jsonb));
end;
$$;

-- 9. Writes. Each returns jsonb { ok: true, ... } or { error: '<code>' }; the API turns codes into plain words.
create or replace function public.acct_stmt_event(p_statement uuid, p_company text, p_account text, p_actor uuid, p_action text,
  p_before jsonb, p_after jsonb) returns void language sql security definer set search_path = '' as $$
  insert into public.acct_stmt_events (statement_id, company_id, account_key, actor, action, before, after)
  values (p_statement, p_company, p_account, p_actor, p_action, p_before, p_after);
$$;

-- A file is added (and its statement made the first time). p_statement null = a new statement for that period (or the one already
-- there with the very same dates).
create or replace function public.acct_stmt_file_add(p_company text, p_account_key text, p_private boolean, p_statement uuid,
  p_from date, p_to date, p_closing bigint, p_closing_source text, p_file uuid, p_path text, p_sha256 text, p_bytes bigint,
  p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  sid uuid := p_statement;
  made boolean := false;
  s public.acct_stmt_statements%rowtype;
  dup record;
begin
  if p_actor is null or p_file is null or p_company is null or p_account_key is null then return jsonb_build_object('error', 'invalid'); end if;
  if not exists (select 1 from public.acct_stmt_account_list(array[p_company], p_private) a where a.account_key = p_account_key) then
    return jsonb_build_object('error', 'account');
  end if;
  perform pg_advisory_xact_lock(hashtext('acct_stmt'), hashtext(p_company || '|' || p_account_key));
  select f.period_from, f.period_to into dup from public.acct_stmt_files f join public.acct_stmt_statements x on x.id = f.statement_id
    where f.company_id = p_company and f.account_key = p_account_key and f.sha256 = p_sha256 and x.status <> 'void' limit 1;
  if found then return jsonb_build_object('error', 'duplicate', 'period_from', dup.period_from, 'period_to', dup.period_to); end if;
  if sid is null then
    if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 400 or p_from < date '2020-01-01' then
      return jsonb_build_object('error', 'period');
    end if;
    select x.id into sid from public.acct_stmt_statements x where x.company_id = p_company and x.account_key = p_account_key
      and x.status <> 'void' and x.period_from = p_from and x.period_to = p_to;
    if sid is null then
      if exists (select 1 from public.acct_stmt_statements x where x.company_id = p_company and x.account_key = p_account_key
          and x.status <> 'void' and x.period_from <= p_to and x.period_to >= p_from) then
        return jsonb_build_object('error', 'overlap');
      end if;
      if p_closing is not null and (abs(p_closing) > 99999999999999 or p_closing_source not in ('read', 'typed')) then
        return jsonb_build_object('error', 'invalid');
      end if;
      sid := gen_random_uuid();
      insert into public.acct_stmt_statements (id, company_id, account_key, period_from, period_to, closing_minor, closing_source,
        closing_by, closing_at, created_by)
      values (sid, p_company, p_account_key, p_from, p_to, p_closing, case when p_closing is null then null else p_closing_source end,
        case when p_closing is null then null else p_actor end, case when p_closing is null then null else now() end, p_actor);
      made := true;
      perform public.acct_stmt_event(sid, p_company, p_account_key, p_actor, 'create', null,
        jsonb_build_object('period_from', p_from, 'period_to', p_to, 'closing_minor', p_closing, 'closing_source', p_closing_source));
    end if;
  end if;
  select * into s from public.acct_stmt_statements where id = sid for update;
  if not found or s.company_id <> p_company or s.account_key <> p_account_key then return jsonb_build_object('error', 'statement'); end if;
  if s.status = 'void' then return jsonb_build_object('error', 'void'); end if;
  insert into public.acct_stmt_files (id, statement_id, company_id, account_key, period_from, period_to, storage_path, sha256, bytes, uploaded_by)
  values (p_file, sid, p_company, p_account_key, s.period_from, s.period_to, p_path, p_sha256, p_bytes, p_actor);
  perform public.acct_stmt_event(sid, p_company, p_account_key, p_actor, 'file', null,
    jsonb_build_object('file_id', p_file, 'sha256', p_sha256, 'bytes', p_bytes));
  return jsonb_build_object('ok', true, 'statement_id', sid, 'file_id', p_file, 'created', made);
end;
$$;

-- Lock one statement for a write: visible, the expected revision, and (unless p_any) still open.
create or replace function public.acct_stmt_lock(p_statement uuid, p_revision integer, p_private boolean, p_any boolean)
returns public.acct_stmt_statements language plpgsql security definer set search_path = '' as $$
declare s public.acct_stmt_statements%rowtype;
begin
  select * into s from public.acct_stmt_statements where id = p_statement for update;
  if not found then raise exception using errcode = 'P0001', message = 'acct_stmt:statement'; end if;
  if not exists (select 1 from public.acct_stmt_account_list(array[s.company_id], p_private) a where a.account_key = s.account_key) then
    raise exception using errcode = 'P0001', message = 'acct_stmt:statement';
  end if;
  if s.revision <> p_revision then raise exception using errcode = 'P0001', message = 'acct_stmt:revision'; end if;
  if not p_any and s.status = 'reconciled' then raise exception using errcode = 'P0001', message = 'acct_stmt:locked'; end if;
  if not p_any and s.status = 'void' then raise exception using errcode = 'P0001', message = 'acct_stmt:void'; end if;
  return s;
end;
$$;

-- The closing (read from the PDF or typed) or, for the FIRST statement of an account only, the typed opening.
create or replace function public.acct_stmt_set_balance(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean,
  p_which text, p_minor bigint, p_source text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.acct_stmt_statements%rowtype;
begin
  if p_actor is null or p_minor is null or abs(p_minor) > 99999999999999 then return jsonb_build_object('error', 'invalid'); end if;
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, false);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;
  if p_which = 'closing' then
    if p_source not in ('read', 'typed') then return jsonb_build_object('error', 'invalid'); end if;
    update public.acct_stmt_statements set closing_minor = p_minor, closing_source = p_source, closing_by = p_actor, closing_at = now(),
      revision = revision + 1 where id = s.id;
    perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'closing',
      jsonb_build_object('closing_minor', s.closing_minor, 'closing_source', s.closing_source),
      jsonb_build_object('closing_minor', p_minor, 'closing_source', p_source));
  elsif p_which = 'opening' then
    if exists (select 1 from public.acct_stmt_prior(s.id)) then return jsonb_build_object('error', 'has_prior'); end if;
    update public.acct_stmt_statements set opening_minor = p_minor, opening_source = 'typed', opening_by = p_actor, opening_at = now(),
      opening_approved_by = null, opening_approved_at = null, revision = revision + 1 where id = s.id;
    perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'opening',
      jsonb_build_object('opening_minor', s.opening_minor, 'opening_source', s.opening_source, 'approved', s.opening_approved_at is not null),
      jsonb_build_object('opening_minor', p_minor, 'opening_source', 'typed', 'approved', false));
  else
    return jsonb_build_object('error', 'invalid');
  end if;
  return jsonb_build_object('ok', true, 'revision', s.revision + 1);
end;
$$;

-- A typed first opening needs a SECOND person (or the super admin: p_super, checked by the Hub server from the sign-in)
create or replace function public.acct_stmt_approve_opening(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean,
  p_super boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.acct_stmt_statements%rowtype;
begin
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, false);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;
  if s.opening_source is distinct from 'typed' or s.opening_approved_at is not null then return jsonb_build_object('error', 'nothing_to_approve'); end if;
  if s.opening_by = p_actor and p_super is not true then return jsonb_build_object('error', 'same_person'); end if;
  update public.acct_stmt_statements set opening_approved_by = p_actor, opening_approved_at = now(), revision = revision + 1 where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'approve_opening',
    jsonb_build_object('opening_minor', s.opening_minor, 'approved', false),
    jsonb_build_object('opening_minor', s.opening_minor, 'approved', true, 'by_super_admin', p_super is true and s.opening_by = p_actor));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1);
end;
$$;

-- Tick (clear) and un-tick bank lines. All or nothing: one line that does not belong refuses the whole change.
create or replace function public.acct_stmt_tick(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean,
  p_add uuid[], p_remove uuid[], p_source text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.acct_stmt_statements%rowtype;
  acc record;
  first_from date;
  bad uuid;
  before_count integer; before_sum bigint;
  added integer := 0; removed integer := 0;
begin
  if p_actor is null or p_source not in ('auto', 'manual') or coalesce(cardinality(p_add), 0) + coalesce(cardinality(p_remove), 0) = 0
    or coalesce(cardinality(p_add), 0) > 6000 or coalesce(cardinality(p_remove), 0) > 6000 then
    return jsonb_build_object('error', 'invalid');
  end if;
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, false);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;
  select * into acc from public.acct_stmt_account_list(array[s.company_id], p_private) a where a.account_key = s.account_key;
  select min(x.period_from) into first_from from public.acct_stmt_statements x
    where x.company_id = s.company_id and x.account_key = s.account_key and x.status <> 'void';
  select count(*), coalesce(sum(amount_minor), 0) into before_count, before_sum from public.acct_stmt_cleared
    where statement_id = s.id and removed_at is null;
  if coalesce(cardinality(p_remove), 0) > 0 then
    select r into bad from unnest(p_remove) r where not exists (select 1 from public.acct_stmt_cleared c
      where c.statement_id = s.id and c.bank_transaction_id = r and c.removed_at is null) limit 1;
    if bad is not null then return jsonb_build_object('error', 'not_cleared', 'line', bad); end if;
    update public.acct_stmt_cleared set removed_by = p_actor, removed_at = now()
      where statement_id = s.id and removed_at is null and bank_transaction_id = any (p_remove);
    get diagnostics removed = row_count;
  end if;
  if coalesce(cardinality(p_add), 0) > 0 then
    select d.a into bad from (select distinct x as a from unnest(p_add) as x) d
    where not exists (
      select 1 from public.bank_transactions t
      where t.id = d.a and t.wave_business_id = s.company_id
        and public.acct_stmt_feed_key(s.company_id, t.account_id) = s.account_key
        and t.pending is not true and t.review_status is distinct from 'duplicate'
        and public.acct_stmt_signed(t.amount_abs, t.direction) is not null
        and (acc.currency is null or t.iso_currency is null or t.iso_currency = acc.currency)
        and coalesce(t.posted_date, t.date) between least(coalesce(first_from, s.period_from), s.period_from) - 3 and s.period_to + 3)
      or exists (select 1 from public.acct_stmt_cleared c where c.company_id = s.company_id and c.account_key = s.account_key
        and c.bank_transaction_id = d.a and c.removed_at is null)
    limit 1;
    if bad is not null then return jsonb_build_object('error', 'line', 'line', bad); end if;
    insert into public.acct_stmt_cleared (statement_id, company_id, account_key, bank_transaction_id, amount_minor, line_date, source, cleared_by)
    select s.id, s.company_id, s.account_key, t.id, public.acct_stmt_signed(t.amount_abs, t.direction), coalesce(t.posted_date, t.date), p_source, p_actor
    from public.bank_transactions t where t.id = any (p_add);
    get diagnostics added = row_count;
  end if;
  update public.acct_stmt_statements set revision = revision + 1 where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'tick',
    jsonb_build_object('cleared_count', before_count, 'cleared_sum_minor', before_sum),
    jsonb_build_object('added', coalesce(to_jsonb(p_add), '[]'::jsonb), 'removed', coalesce(to_jsonb(p_remove), '[]'::jsonb), 'source', p_source,
      'cleared_count', before_count + added - removed,
      'cleared_sum_minor', (select coalesce(sum(amount_minor), 0) from public.acct_stmt_cleared where statement_id = s.id and removed_at is null)));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1, 'added', added, 'removed', removed);
end;
$$;

-- Reconcile: opening + cleared money in − cleared money out = closing (a card: opening + charges − payments = closing), to the cent.
-- The database does the sum itself, then locks the statement with who, when and a signature of the cleared lines.
create or replace function public.acct_stmt_reconcile(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
    if prev.status <> 'reconciled' then return jsonb_build_object('error', 'prior_open', 'prior_to', prev.period_to); end if;
    if public.acct_stmt_effective(prev.id) <> 'reconciled' then return jsonb_build_object('error', 'prior_recheck', 'prior_to', prev.period_to); end if;
    if s.opening_minor is not null and s.opening_minor <> prev.closing_minor then
      return jsonb_build_object('error', 'chain_break', 'prior_closing', prev.closing_minor, 'opening', s.opening_minor);
    end if;
    opening := prev.closing_minor;
  else
    if s.opening_source is distinct from 'typed' then return jsonb_build_object('error', 'no_opening'); end if;
    if s.opening_approved_at is null then return jsonb_build_object('error', 'opening_not_approved'); end if;
    opening := s.opening_minor;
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
    jsonb_build_object('status', 'reconciled', 'opening_minor', opening, 'closing_minor', s.closing_minor, 'cleared_in_minor', sum_in,
      'cleared_out_minor', sum_out, 'cleared_count', n, 'signature', sig));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1, 'signature', sig);
end;
$$;

-- Reopen a reconciled statement with a reason (the Hub server lets the super admin reopen any; the accountant of that company only one
-- that shows Recheck). The old lock stays in history.
create or replace function public.acct_stmt_reopen(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.acct_stmt_statements%rowtype;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 300 then return jsonb_build_object('error', 'reason'); end if;
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, true);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;
  if s.status <> 'reconciled' then return jsonb_build_object('error', 'not_reconciled'); end if;
  update public.acct_stmt_statements set status = 'open', reconciled_by = null, reconciled_at = null, reconciled_signature = null,
    opening_minor = case when s.opening_source = 'carried' then null else s.opening_minor end,
    opening_source = case when s.opening_source = 'carried' then null else s.opening_source end,
    revision = revision + 1 where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'reopen',
    jsonb_build_object('status', 'reconciled', 'reconciled_by', s.reconciled_by, 'reconciled_at', s.reconciled_at,
      'signature', s.reconciled_signature, 'opening_minor', s.opening_minor, 'opening_source', s.opening_source),
    jsonb_build_object('status', 'open', 'reason', btrim(p_reason)));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1);
end;
$$;

-- Void a statement entered by mistake (open only; super admin only via the Hub server). Its files stay; its ticks are released.
create or replace function public.acct_stmt_void(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.acct_stmt_statements%rowtype; released integer;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 300 then return jsonb_build_object('error', 'reason'); end if;
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, false);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;
  update public.acct_stmt_cleared set removed_by = p_actor, removed_at = now() where statement_id = s.id and removed_at is null;
  get diagnostics released = row_count;
  update public.acct_stmt_statements set status = 'void', void_reason = btrim(p_reason), revision = revision + 1 where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'void',
    jsonb_build_object('status', s.status), jsonb_build_object('status', 'void', 'reason', btrim(p_reason), 'released_lines', released));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1);
end;
$$;

-- Which file, and may this person reach it? (null = no). The Hub server streams it only after acct_stmt_log_open succeeded.
create or replace function public.acct_stmt_file_for_open(p_file uuid, p_private boolean, p_floor date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('file_id', f.id, 'statement_id', f.statement_id, 'company_id', f.company_id, 'account_key', f.account_key,
    'storage_path', f.storage_path, 'bytes', f.bytes, 'sha256', f.sha256, 'period_from', f.period_from, 'period_to', f.period_to)
  from public.acct_stmt_files f
  where f.id = p_file
    and (p_floor is null or f.period_from >= p_floor)
    and exists (select 1 from public.acct_stmt_account_list(array[f.company_id], p_private) a where a.account_key = f.account_key);
$$;

create or replace function public.acct_stmt_log_open(p_file uuid, p_actor uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare f public.acct_stmt_files%rowtype;
begin
  select * into f from public.acct_stmt_files where id = p_file;
  if not found or p_actor is null then return false; end if;
  insert into public.acct_stmt_file_opens (file_id, statement_id, company_id, opened_by) values (f.id, f.statement_id, f.company_id, p_actor);
  perform public.acct_stmt_event(f.statement_id, f.company_id, f.account_key, p_actor, 'open_file', null, jsonb_build_object('file_id', f.id));
  return true;
end;
$$;

-- An account that is not in the bank feed (the Hub server lets only the super admin call this). Last 4 only.
create or replace function public.acct_stmt_add_manual_account(p_id uuid, p_company text, p_kind text, p_last_four text, p_bank_name text,
  p_currency text, p_private boolean, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_id is null or p_actor is null or p_private is null or p_kind not in ('bank', 'card') or p_last_four !~ '^[0-9]{4}$'
    or p_currency !~ '^[A-Z]{3}$' or p_bank_name is null or char_length(btrim(p_bank_name)) not between 1 and 60 or p_bank_name ~ '[0-9]{5}'
    or p_company not in ('QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk', 'NEXTRADE_BOOKS', 'RTM_BOOKS') then
    return jsonb_build_object('error', 'invalid');
  end if;
  if exists (select 1 from public.acct_stmt_account_list(array[p_company], true) a where a.kind = p_kind and a.last_four = p_last_four) then
    return jsonb_build_object('error', 'exists');
  end if;
  insert into public.acct_stmt_manual_accounts (id, company_id, kind, last_four, bank_name, currency, is_private, created_by)
  values (p_id, p_company, p_kind, p_last_four, btrim(p_bank_name), p_currency, p_private, p_actor);
  perform public.acct_stmt_event(null, p_company, 'manual:' || p_id::text, p_actor, 'add_account', null,
    jsonb_build_object('kind', p_kind, 'last_four', p_last_four, 'bank_name', btrim(p_bank_name), 'private', p_private));
  return jsonb_build_object('ok', true, 'account_key', 'manual:' || p_id::text);
end;
$$;

-- 10. Who may call what: the Hub server (service role) only. Nothing for the browser roles.
do $grants$
declare fn text;
begin
  foreach fn in array array[
    'public.acct_stmt_append_only()', 'public.acct_stmt_no_delete()',
    'public.acct_stmt_inst_slug(text)', 'public.acct_stmt_signed(numeric,text)', 'public.acct_stmt_feed_key(text,text)',
    'public.acct_stmt_account_list(text[],boolean)', 'public.acct_stmt_prior(uuid)', 'public.acct_stmt_changed_lines(uuid)',
    'public.acct_stmt_effective(uuid)', 'public.acct_stmt_archive(text[])', 'public.acct_stmt_grid(text[],boolean,date,date,date)',
    'public.acct_stmt_detail(uuid,boolean,date)',
    'public.acct_stmt_event(uuid,text,text,uuid,text,jsonb,jsonb)',
    'public.acct_stmt_file_add(text,text,boolean,uuid,date,date,bigint,text,uuid,text,text,bigint,uuid)',
    'public.acct_stmt_lock(uuid,integer,boolean,boolean)', 'public.acct_stmt_set_balance(uuid,integer,uuid,boolean,text,bigint,text)',
    'public.acct_stmt_approve_opening(uuid,integer,uuid,boolean,boolean)', 'public.acct_stmt_tick(uuid,integer,uuid,boolean,uuid[],uuid[],text)',
    'public.acct_stmt_reconcile(uuid,integer,uuid,boolean)', 'public.acct_stmt_reopen(uuid,integer,uuid,boolean,text)',
    'public.acct_stmt_void(uuid,integer,uuid,boolean,text)', 'public.acct_stmt_file_for_open(uuid,boolean,date)',
    'public.acct_stmt_log_open(uuid,uuid)', 'public.acct_stmt_add_manual_account(uuid,text,text,text,text,text,boolean,uuid)'
  ] loop
    execute 'revoke all on function ' || fn || ' from public, anon, authenticated, service_role';
  end loop;
  foreach fn in array array[
    'public.acct_stmt_account_list(text[],boolean)', 'public.acct_stmt_grid(text[],boolean,date,date,date)',
    'public.acct_stmt_detail(uuid,boolean,date)',
    'public.acct_stmt_file_add(text,text,boolean,uuid,date,date,bigint,text,uuid,text,text,bigint,uuid)',
    'public.acct_stmt_set_balance(uuid,integer,uuid,boolean,text,bigint,text)', 'public.acct_stmt_approve_opening(uuid,integer,uuid,boolean,boolean)',
    'public.acct_stmt_tick(uuid,integer,uuid,boolean,uuid[],uuid[],text)', 'public.acct_stmt_reconcile(uuid,integer,uuid,boolean)',
    'public.acct_stmt_reopen(uuid,integer,uuid,boolean,text)', 'public.acct_stmt_void(uuid,integer,uuid,boolean,text)',
    'public.acct_stmt_file_for_open(uuid,boolean,date)', 'public.acct_stmt_log_open(uuid,uuid)',
    'public.acct_stmt_add_manual_account(uuid,text,text,text,text,text,boolean,uuid)'
  ] loop
    execute 'grant execute on function ' || fn || ' to service_role';
  end loop;
end
$grants$;

commit;

-- Read-back (run after; read-only):
-- select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'bank-statements';            -- 1 row, public = false
-- select policyname, permissive from pg_policies where schemaname = 'storage' and policyname = 'bank_statements_closed_to_browser'; -- RESTRICTIVE
-- select table_name, grantee, privilege_type from information_schema.role_table_grants
--   where table_name like 'acct_stmt_%' and grantee in ('anon', 'authenticated');                                    -- expect 0 rows
-- select count(*) as accounts from public.acct_stmt_account_list(array['QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk', 'NEXTRADE_BOOKS', 'RTM_BOOKS'], true);
