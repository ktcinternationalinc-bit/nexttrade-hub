begin;

-- Install after the Tax Pack archive reconciliation and ClickBooks reporting
-- migrations. This script does not import statements, seed mappings, or post
-- any ledger entries.
--
-- Use the existing account UUID for feed accounts and preserve verified opening
-- and closing dates when a feed is disconnected. For an archived ledger match
-- or a feed whose account record was removed, resolve the key in Postgres and
-- store its digest here. Verify company,
-- currency, last four and private status before registering a historical account.
-- Use 'unmapped' when the account is known but its ledger match is ambiguous.
-- Only verified account metadata goes here. Feed accounts still appear from
-- plaid_accounts without a registration, but their lifecycle is marked unverified.
-- Historical accounts use an existing internal UUID and a ledger key digest.
create table if not exists public.monthly_bank_account_scope (
  account_id uuid primary key,
  company_id text not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  last_four text not null check (last_four ~ '^[0-9]{4}$'),
  is_private boolean not null,
  active_from date not null,
  active_to date check (active_to >= active_from),
  source text not null check (source in ('feed', 'ktc_wave', 'nextrade_wave', 'unmapped')),
  source_key_sha256 text,
  issuer text check(issuer in ('pnc','chase','td','boa','wells','usbank')),
  registered_by uuid, registered_at timestamptz,
  check (source not in ('ktc_wave', 'nextrade_wave') or source_key_sha256 is not null),
  check (source <> 'unmapped' or source_key_sha256 is null),
  check (source_key_sha256 ~ '^[0-9a-f]{64}$'),
  unique (company_id, source, source_key_sha256)
);

-- Opening is the balance in the books at the beginning of the expected period.
-- Populate only after independently confirming that the ledger covers the full period.
create table if not exists public.monthly_bank_ledger_checkpoints (
  account_id uuid not null,
  company_id text not null,
  month_start date not null check (extract(day from month_start) = 1 and month_start >= '2025-01-01'),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  period_from date not null,
  period_to date not null,
  opening_minor bigint not null check (abs(opening_minor) <= 99999999999999),
  primary key (company_id, account_id, month_start),
  check (month_start <= period_from and period_from <= period_to and period_to < month_start + interval '1 month')
);

create table if not exists public.monthly_bank_statements (
  company_id text not null,
  account_id uuid not null,
  month_start date not null check (extract(day from month_start) = 1 and month_start >= '2025-01-01'),
  revision integer not null check (revision > 0),
  statement_version integer not null check (statement_version > 0),
  statement jsonb not null,
  review jsonb not null,
  primary key (company_id, account_id, month_start)
);

create table if not exists public.monthly_bank_statement_audit (
  company_id text not null,
  account_id uuid not null,
  month_start date not null,
  revision integer not null,
  statement_version integer not null,
  actor uuid not null,
  at timestamptz not null default now(),
  action text not null check (action in ('upload', 'replace', 'auto', 'match', 'unmatch', 'exception', 'clear_exception')),
  detail jsonb not null,
  primary key (company_id, account_id, month_start, revision)
);

create table if not exists public.monthly_bank_statement_versions (
  company_id text not null, account_id uuid not null, month_start date not null,
  statement_version integer not null, statement jsonb not null, actor uuid not null,
  created_at timestamptz not null default now(),
  primary key (company_id, account_id, month_start, statement_version)
);
alter table public.monthly_bank_statement_versions enable row level security;
revoke all on public.monthly_bank_statement_versions from public, anon, authenticated, service_role;
grant select on public.monthly_bank_statement_versions to service_role;

alter table public.monthly_bank_account_scope enable row level security;
alter table public.monthly_bank_ledger_checkpoints enable row level security;
alter table public.monthly_bank_statements enable row level security;
alter table public.monthly_bank_statement_audit enable row level security;
revoke all on public.monthly_bank_account_scope, public.monthly_bank_ledger_checkpoints,
  public.monthly_bank_statements, public.monthly_bank_statement_audit from public, anon, authenticated, service_role;
grant select on public.monthly_bank_account_scope, public.monthly_bank_ledger_checkpoints,
  public.monthly_bank_statements, public.monthly_bank_statement_audit to service_role;
revoke insert, update, delete, truncate on public.monthly_bank_statements, public.monthly_bank_statement_audit from service_role;

create or replace function public.monthly_bank_accounts(
  p_company text, p_month date, p_private boolean, p_account uuid default null
) returns table (
  id uuid, last_four text, currency text, period_from date, period_to date,
  confirmed_period boolean, source text, source_key_sha256 text, feed_id text, archive_eligible boolean, issuer text
)
language sql stable security definer set search_path = '' as $$
  with accounts as (
    select a.id, case when a.mask ~ '^[0-9]{4}$' then a.mask end as last_four,
           case when a.iso_currency ~ '^[A-Z]{3}$' then a.iso_currency end as currency,
           a.is_private, a.plaid_account_id as feed_id, 'feed'::text as source,
           case lower(trim(c.institution_name))
             when 'pnc' then 'pnc' when 'pnc bank' then 'pnc' when 'chase' then 'chase'
             when 'jpmorgan chase bank' then 'chase' when 'td bank' then 'td' when 'bank of america' then 'boa'
             when 'wells fargo' then 'wells' when 'wells fargo bank' then 'wells' when 'u.s. bank' then 'usbank' end as issuer
    from public.plaid_accounts a
    left join public.bank_connections c on c.id = a.connection_id
    where a.wave_business_id = p_company and a.type in ('depository', 'checking', 'savings')
      and (p_account is null or a.id = p_account)
    union all
    select s.account_id, s.last_four, s.currency, s.is_private, null, s.source, s.issuer
    from public.monthly_bank_account_scope s
    where s.company_id = p_company and (s.source <> 'feed' or s.source_key_sha256 is not null)
      and (p_account is null or s.account_id = p_account)
      and not exists (select 1 from public.plaid_accounts a where a.id = s.account_id and a.wave_business_id is distinct from p_company)
      and not exists (select 1 from public.plaid_accounts a where a.id = s.account_id and a.wave_business_id = p_company
        and a.type in ('depository', 'checking', 'savings'))
  )
  select a.id, a.last_four, a.currency,
    greatest(p_month, s.active_from),
    least((p_month + interval '1 month - 1 day')::date, s.active_to),
    s.account_id is not null and s.source <> 'unmapped',
    case
      when a.feed_id is not null and p_company =
        'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk' and p_month >= '2026-11-01' then 'clickbooks'
      when p_company = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
        and p_month < '2026-11-01' and s.source is distinct from 'ktc_wave' then 'unmapped'
      when a.feed_id is not null and s.source = 'nextrade_wave' and p_month >= '2026-06-01' then 'feed'
      when p_company = 'NEXTRADE_BOOKS' and p_month < '2026-06-01'
        and s.source is distinct from 'nextrade_wave' then 'unmapped'
      else coalesce(s.source, a.source)
    end,
    s.source_key_sha256, a.feed_id,
    a.last_four is not null and a.currency = 'USD' and (
      select count(*) from accounts candidate where candidate.last_four = a.last_four and candidate.currency = a.currency
    ) = 1, coalesce(a.issuer,s.issuer)
  from accounts a
  left join public.monthly_bank_account_scope s on s.account_id = a.id and s.company_id = p_company
    and s.last_four = a.last_four and s.currency = a.currency
  where (p_private is true or (a.is_private is false and coalesce(s.is_private, false) is false
      and not exists (
        select 1 from public.plaid_accounts x where x.is_private is distinct from false
          and (x.id = a.id or (s.source = 'feed' and a.feed_id is null
            and encode(sha256(convert_to(x.plaid_account_id, 'UTF8')), 'hex') = s.source_key_sha256))
      )))
    and (s.active_from is null or s.active_from < p_month + interval '1 month')
    and (s.active_to is null or s.active_to >= p_month)
    and not exists (select 1 from public.plaid_accounts x where x.id = a.id
      and x.excluded_wave_business_id = p_company and x.hide_unlinked_transactions is true)
    and not exists (select 1 from public.monthly_bank_account_scope prior where prior.account_id=a.id and
      (prior.company_id <> p_company or prior.active_from >= p_month + interval '1 month' or prior.active_to < p_month
        or (p_private is not true and prior.is_private)))
  order by a.currency, a.last_four, a.id;
$$;

-- Super-admin permission is checked by the API. An archive-only account never
-- claims a ledger match. A reused suffix requires an explicit separate-account choice.
create or replace function public.monthly_bank_register_archive_account(
  p_company text, p_account uuid, p_month date, p_suffix text, p_currency text,
  p_private boolean, p_separate boolean, p_actor uuid, p_issuer text
) returns text language plpgsql security definer set search_path = '' as $$
declare existing public.monthly_bank_account_scope%rowtype;
begin
  if p_account is null or p_actor is null or p_private is null or p_separate is null
    or (p_issuer is not null and p_issuer not in ('pnc','chase','td','boa','wells','usbank'))
    or p_month is null or extract(day from p_month) <> 1 or p_month < '2025-01-01'
    or p_suffix is null or p_suffix !~ '^[0-9]{4}$' or p_currency is null or p_currency !~ '^[A-Z]{3}$'
    or p_company is null or p_company not in ('NEXTRADE_BOOKS','RTM_BOOKS','QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk') then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtext(p_company), hashtext(p_currency || p_suffix));
  select * into existing from public.monthly_bank_account_scope s where s.account_id=p_account;
  if found then
    return case when existing.company_id=p_company and existing.source='unmapped'
      and existing.currency=p_currency and existing.last_four=p_suffix and existing.is_private=p_private
      and existing.active_from=p_month and existing.issuer is not distinct from p_issuer then 'ok' else 'invalid' end;
  end if;
  if exists(select 1 from public.plaid_accounts where id=p_account) then return 'invalid'; end if;
  if not p_separate and (exists(select 1 from public.plaid_accounts where wave_business_id=p_company and mask=p_suffix and iso_currency=p_currency)
    or exists(select 1 from public.monthly_bank_account_scope where company_id=p_company and last_four=p_suffix and currency=p_currency)) then
    return 'confirm_separate';
  end if;
  insert into public.monthly_bank_account_scope(account_id,company_id,currency,last_four,is_private,active_from,source,issuer,registered_by,registered_at)
    values(p_account,p_company,p_currency,p_suffix,p_private,p_month,'unmapped',p_issuer,p_actor,now());
  return 'ok';
end;
$$;
revoke all on function public.monthly_bank_register_archive_account(text,uuid,date,text,text,boolean,boolean,uuid,text) from public, anon, authenticated;
grant execute on function public.monthly_bank_register_archive_account(text,uuid,date,text,text,boolean,boolean,uuid,text) to service_role;

-- Read only fields used by the matcher. Archived key digests are resolved
-- inside Postgres so display names, identifiers in memos and references stay out.
create or replace function public.monthly_bank_ledger(
  p_company text, p_month date, p_private boolean, p_account uuid
) returns jsonb language sql stable security definer set search_path = '' as $$
  with account as (
    select * from public.monthly_bank_accounts(p_company, p_month, p_private, p_account)
  ), cb_mapping as (
    select m.book_id, m.account_id, a.period_from, a.period_to
    from account a
    join clickbooks_us.books b on b.wave_business_id = p_company and b.currency = a.currency
    join clickbooks_us.bank_ledger_map m on m.book_id = b.id and m.provider_account_id = a.feed_id and m.reviewed
    join clickbooks_us.accounts ca on ca.id = m.account_id and ca.book_id = b.id
    where a.source = 'clickbooks' and ca.account_type = 'asset' and ca.is_bank_sensitive and not ca.needs_review
      and not exists (select 1 from clickbooks_us.bank_ledger_map other
        where other.book_id = m.book_id and other.account_id = m.account_id and other.provider_account_id <> m.provider_account_id)
  ), cb_lines as (
    select j.id, j.source_kind, j.entry_date, sum(l.debit_cents - l.credit_cents) as amount, m.period_from
    from cb_mapping m
    join clickbooks_us.journal_lines l on l.book_id = m.book_id and l.account_id = m.account_id
    join clickbooks_us.journals j on j.book_id = l.book_id and j.id = l.journal_id and j.status = 'posted'
    where j.entry_date <= m.period_to
    group by j.id, j.source_kind, j.entry_date, m.period_from
  ), activity as (
    select t.id::text as id, coalesce(t.posted_date, t.date)::date as day,
      case when t.pending is distinct from true and t.iso_currency = a.currency and t.amount_abs > 0
        and t.direction in ('in', 'out') then t.amount_abs * (case when t.direction = 'in' then 100 else -100 end) end as amount
    from account a
    join public.bank_transactions t on a.source = 'feed' and t.wave_business_id = p_company
      and (t.account_id = a.feed_id or (a.feed_id is null
        and encode(sha256(convert_to(t.account_id, 'UTF8')), 'hex') = a.source_key_sha256))
    where coalesce(t.posted_date, t.date) between a.period_from and a.period_to
      and t.review_status is distinct from 'duplicate'
    union all
    select 'k-' || e.month_start::text || '-' || e.source_row::text,
      coalesce(o.counts_on, e.posted_date),
      case when i.currency = a.currency then e.debit_minor - e.credit_minor end
    from account a
    join wave_history.imports i on a.source = 'ktc_wave' and p_company =
      'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
      and i.business_id = 'ktc' and i.is_current
    join wave_history.entries e using (business_id, month_start, revision)
    left join wave_history.entry_details d using (business_id, month_start, revision, source_row)
    left join wave_history.date_overrides o on o.business_id = d.business_id and o.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles rt on rt.business_id = e.business_id and rt.from_account_key = e.account_key and rt.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles ra on ra.business_id = e.business_id and ra.from_account_key = e.account_key and ra.wave_transaction_id = ''
    where coalesce(o.counts_on, e.posted_date) between a.period_from and a.period_to
      and encode(sha256(convert_to(coalesce(rt.to_account_key, ra.to_account_key, e.account_key), 'UTF8')), 'hex') = a.source_key_sha256
      and not exists (select 1 from wave_history.excluded_transactions x where x.business_id = d.business_id
        and x.wave_transaction_id = d.wave_transaction_id)
    union all
    select 'n-' || e.import_id::text || '-' || e.source_row::text,
      e.posted_date, case when i.currency = a.currency then e.debit_minor - e.credit_minor end
    from account a
    join wave_history.cash_imports i on a.source = 'nextrade_wave' and p_company = 'NEXTRADE_BOOKS'
      and i.company = 'Nextrade LLC' and i.basis = 'cash'
    join wave_history.cash_entries e on e.import_id = i.id
    where e.posted_date between a.period_from and a.period_to
      and encode(sha256(convert_to(e.account_key, 'UTF8')), 'hex') = a.source_key_sha256
    union all
    select id::text, entry_date, amount from cb_lines
    where entry_date >= period_from and (source_kind <> 'opening_balance' or entry_date > period_from) and amount <> 0
  ), limited as (
    select id, day, amount from activity order by day, id limit 3001
  ), cb_opening as (
    select coalesce(sum(amount), 0) as amount from cb_lines
    where entry_date < period_from or (entry_date = period_from and source_kind = 'opening_balance')
  )
  select jsonb_build_object(
    'opening', case when a.source = 'clickbooks' then
      (select amount from cb_opening where exists (select 1 from cb_mapping))
      else c.opening_minor end,
    'complete', c.opening_minor is not null and a.source <> 'unmapped' and
      (a.source <> 'clickbooks' or c.opening_minor = (select amount from cb_opening where exists (select 1 from cb_mapping))),
    'excludedDuplicates', case when a.source = 'feed' then (
      select count(*) from public.bank_transactions t where t.wave_business_id = p_company
        and (t.account_id = a.feed_id or (a.feed_id is null
          and encode(sha256(convert_to(t.account_id, 'UTF8')), 'hex') = a.source_key_sha256))
        and coalesce(t.posted_date, t.date) between a.period_from and a.period_to and t.review_status = 'duplicate'
    ) else 0 end,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'date', day, 'amount', amount) order by day, id) from limited), '[]'))
  from account a left join public.monthly_bank_ledger_checkpoints c on c.company_id = p_company and c.account_id = a.id
    and c.month_start = p_month and c.currency = a.currency and c.period_from = a.period_from and c.period_to = a.period_to;
$$;

create or replace function public.monthly_bank_ktc_archive_statement(p_month date, p_last_four text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('opening', s.opening_cents, 'closing', s.closing_cents, 'count', s.source_count,
    'deposits', s.deposits_cents, 'withdrawals', s.withdrawals_cents, 'verifiedAt', s.verified_at)
  from wave_history.ktc_bank_month_reconciliations s
  where s.month_start = p_month and s.account_mask = p_last_four
    and exists (
      select 1
      from jsonb_array_elements(public.tax_pack_archive_reconciliations(p_month, (p_month + interval '1 month - 1 day')::date)) r
      where r->>'account_mask' = p_last_four and r->>'status' = 'reconciled'
    );
$$;

create or replace function public.monthly_bank_statement_save(
  p_company text, p_account uuid, p_month date, p_private boolean, p_expected integer, p_version integer,
  p_copy jsonb, p_review jsonb, p_actor uuid, p_action text, p_detail jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  saved integer;
  reason_codes text[] := array['posting_date','repeated_amount','source_reference','activity_missing','coverage_missing','balance_difference','duplicate_activity','timing_difference'];
  status_codes text[] := array['Balanced','Needs review','Recheck required','Ready to reconcile','Exception explained','Archived · ledger coverage pending','Archived · ledger unavailable'];
  ledger_id_pattern text := '^(?:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|k-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{1,10}|n-[0-9]{1,16}-[0-9]{1,10})$';
begin
  if jsonb_typeof(p_review) is distinct from 'object' or jsonb_typeof(p_detail) is distinct from 'object' then return false; end if;
  if p_review - array['manual','run','exception','lastStatus'] <> '{}'::jsonb
    or p_detail - array['line','reason','ledgerId','status','matches','difference'] <> '{}'::jsonb
    or (p_review ? 'run' and p_review->'run' <> 'null'::jsonb and coalesce(p_review->>'run','') !~ '^[0-9a-f]{64}$')
    or (p_review ? 'lastStatus' and not coalesce(p_review->>'lastStatus'=any(status_codes),false))
    or (p_detail ? 'status' and not coalesce(p_detail->>'status'=any(status_codes),false))
    or (p_detail ? 'reason' and not coalesce(p_detail->>'reason'=any(reason_codes),false))
    or (p_detail ? 'ledgerId' and coalesce(p_detail->>'ledgerId','') !~ ledger_id_pattern)
    or (p_detail ? 'line' and coalesce(p_detail->>'line','') !~ '^[1-9][0-9]{0,3}$')
    or (p_detail ? 'matches' and coalesce(p_detail->>'matches','') !~ '^[0-9]{1,4}$')
    or (p_detail ? 'difference' and p_detail->'difference' <> 'null'::jsonb and coalesce(p_detail->>'difference','') !~ '^-?[0-9]{1,19}$')
    then return false; end if;
  if p_review ? 'manual' then
    if jsonb_typeof(p_review->'manual') is distinct from 'array' then return false; end if;
    if jsonb_array_length(p_review->'manual') > 3000 or exists (
      select 1 from jsonb_array_elements(p_review->'manual') x where case when jsonb_typeof(x)='object' then
        x - array['id','index','reason'] <> '{}'::jsonb or coalesce(x->>'id','') !~ ledger_id_pattern
        or coalesce(x->>'index','') !~ '^[0-9]{1,4}$' or not coalesce(x->>'reason'=any(reason_codes),false)
      else true end
    ) then return false; end if;
  end if;
  if p_review ? 'exception' and p_review->'exception' <> 'null'::jsonb then
    if jsonb_typeof(p_review->'exception') is distinct from 'object' then return false; end if;
    if (p_review->'exception') - array['signature','reason'] <> '{}'::jsonb
      or coalesce(p_review->'exception'->>'signature','') !~ '^[0-9a-f]{64}$'
      or not coalesce(p_review->'exception'->>'reason'=any(reason_codes),false) then return false; end if;
  end if;
  if jsonb_typeof(p_copy) is distinct from 'object' or not (p_copy ?& array[
    'month', 'currency', 'lastFour', 'from', 'to', 'opening', 'closing', 'count', 'lines'
  ]) then return false; end if;
  if (select count(*) from jsonb_object_keys(p_copy)) <> (case when p_copy ? 'issuer' then 10 else 9 end)
    or (p_copy ? 'issuer' and (jsonb_typeof(p_copy->'issuer') <> 'string' or p_copy->>'issuer' not in ('pnc','chase','td','boa','wells','usbank')))
    or jsonb_typeof(p_copy->'month') <> 'string'
    or jsonb_typeof(p_copy->'currency') <> 'string'
    or jsonb_typeof(p_copy->'from') <> 'string'
    or jsonb_typeof(p_copy->'to') <> 'string'
    or jsonb_typeof(p_copy->'lastFour') <> 'string'
    or p_copy->>'lastFour' !~ '^[0-9]{4}$'
    or p_copy->>'month' <> to_char(p_month, 'YYYY-MM')
    or p_copy->>'from' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or p_copy->>'to' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or jsonb_typeof(p_copy->'opening') <> 'number'
    or jsonb_typeof(p_copy->'closing') <> 'number'
    or jsonb_typeof(p_copy->'count') <> 'number'
    or jsonb_typeof(p_copy->'lines') <> 'array'
    then return false; end if;
  if (p_copy->>'opening') !~ '^-?[0-9]{1,14}$' or (p_copy->>'closing') !~ '^-?[0-9]{1,14}$'
    or (p_copy->>'count') !~ '^[0-9]{1,4}$' or (p_copy->>'count')::integer > 3000
    or jsonb_array_length(p_copy->'lines') > 3000
    or p_copy->>'from' > p_copy->>'to'
    or left(p_copy->>'from', 7) <> p_copy->>'month' or left(p_copy->>'to', 7) <> p_copy->>'month'
    or exists (
      select 1 from jsonb_array_elements(p_copy->'lines') as x(line)
      where case when jsonb_typeof(line) = 'array' then jsonb_array_length(line) <> 2
        or jsonb_typeof(line->0) <> 'string' or jsonb_typeof(line->1) <> 'number'
        or (line->>0) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or (line->>0) < p_copy->>'from' or (line->>0) > p_copy->>'to'
        or (line->>1) !~ '^-?[1-9][0-9]{0,13}$'
      else true end
    ) then return false; end if;
  -- Scope can change between preview and save. Recheck the live account and its
  -- mask within the write. The API verifies the full schema before this service-only call.
  if not exists (select 1 from public.monthly_bank_accounts(p_company, p_month, p_private, p_account) a
    where a.last_four = p_copy->>'lastFour' and a.currency = p_copy->>'currency'
      and (a.issuer is null or not p_copy ? 'issuer' or a.issuer = p_copy->>'issuer')) then
    return false;
  end if;
  if p_expected = 0 then
    if p_action <> 'upload' or p_version <> 1 then return false; end if;
    insert into public.monthly_bank_statements (company_id, account_id, month_start, revision, statement_version, statement, review)
    values (p_company, p_account, p_month, 1, p_version, p_copy, p_review)
    on conflict do nothing returning revision into saved;
  else
    update public.monthly_bank_statements
    set revision = p_expected + 1, statement_version = p_version, statement = p_copy, review = p_review
    where company_id = p_company and account_id = p_account and month_start = p_month and revision = p_expected
      and ((p_action='replace' and p_version=statement_version+1) or
        (p_action not in ('replace','upload') and p_version=statement_version and statement=p_copy))
    returning revision into saved;
  end if;
  if saved is null then return false; end if;
  if p_action in ('upload','replace') then
    insert into public.monthly_bank_statement_versions(company_id,account_id,month_start,statement_version,statement,actor)
      values(p_company,p_account,p_month,p_version,p_copy,p_actor);
  end if;
  insert into public.monthly_bank_statement_audit (company_id, account_id, month_start, revision, statement_version, actor, action, detail)
  values (p_company, p_account, p_month, saved, p_version, p_actor, p_action, p_detail);
  return true;
end;
$$;

-- Protect these three new switches without replacing any pre-existing sensitive-grant triggers.
create or replace function public.monthly_bank_statement_guard_grant() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.has_access and new.module_name in ('accountant.statements.ktc','accountant.statements.nextrade','accountant.statements.rtm')
    and coalesce(current_setting('role',true),'') not in ('postgres','service_role')
    and not coalesce(public.hub_caller_is_super_admin(),false) then
    raise exception 'Only the super admin may grant statement reconciliation.';
  end if;
  return new;
end;
$$;
create or replace trigger monthly_bank_statement_guard_grant before insert or update on public.module_permissions
for each row execute function public.monthly_bank_statement_guard_grant();
revoke all on function public.monthly_bank_statement_guard_grant() from public, anon, authenticated, service_role;

revoke all on function public.monthly_bank_accounts(text,date,boolean,uuid),
  public.monthly_bank_ledger(text,date,boolean,uuid),
  public.monthly_bank_ktc_archive_statement(date,text),
  public.monthly_bank_statement_save(text,uuid,date,boolean,integer,integer,jsonb,jsonb,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.monthly_bank_accounts(text,date,boolean,uuid),
  public.monthly_bank_ledger(text,date,boolean,uuid),
  public.monthly_bank_ktc_archive_statement(date,text),
  public.monthly_bank_statement_save(text,uuid,date,boolean,integer,integer,jsonb,jsonb,uuid,text,jsonb) to service_role;

commit;
