-- KTC 2025 bank-month evidence. Seed the 24 reviewed rows separately.
begin;

create table if not exists wave_history.ktc_bank_month_reconciliations (
  account_mask text not null check (account_mask in ('6338', '6353')),
  month_start date not null check (
    month_start between date '2025-01-01' and date '2025-12-01'
    and extract(day from month_start) = 1
  ),
  status text not null check (status in ('reconciled', 'needs_review')),
  source_file_name text not null check (char_length(source_file_name) between 1 and 180),
  source_sha256 text not null check (source_sha256 ~ '^[a-f0-9]{64}$'),
  source_basis text not null check (source_basis in ('csv', 'zero_activity_rollforward')),
  source_count integer not null check (source_count >= 0),
  archive_count integer not null check (archive_count >= 0),
  matched_count integer not null check (matched_count >= 0),
  opening_cents bigint not null,
  deposits_cents bigint not null check (deposits_cents >= 0),
  withdrawals_cents bigint not null check (withdrawals_cents >= 0),
  closing_cents bigint not null,
  difference_cents bigint not null,
  archive_signature text not null check (archive_signature ~ '^[a-f0-9]{64}$'),
  verified_at timestamptz not null default now(),
  verified_by text not null check (btrim(verified_by) <> ''),
  evidence_note text,
  primary key (account_mask, month_start),
  check (matched_count <= least(source_count, archive_count)),
  check (closing_cents = opening_cents + deposits_cents - withdrawals_cents),
  check (source_basis <> 'zero_activity_rollforward' or (
    source_count = 0 and deposits_cents = 0 and withdrawals_cents = 0
  )),
  check (status <> 'reconciled' or (
    source_count = archive_count and matched_count = source_count and difference_cents = 0
  ))
);

alter table wave_history.ktc_bank_month_reconciliations enable row level security;
revoke all on wave_history.ktc_bank_month_reconciliations from public, anon, authenticated;
grant select on wave_history.ktc_bank_month_reconciliations to service_role;

create or replace function wave_history.ktc_bank_month_archive_signatures(p_from date, p_to date)
returns table (account_mask text, month_start date, archive_signature text)
language sql stable security invoker set search_path = '' as $function$
  with account_scope(account_mask, account_key) as (
    values ('6338', '["other","plat bus checking (338)"]'),
           ('6353', '["other","plat bus checking (353)"]')
  ), periods as (
    select raw_month::date as month_start, (raw_month + interval '1 month')::date as next_month
    from generate_series(timestamp '2025-01-01', timestamp '2025-12-01', interval '1 month') as dates(raw_month)
    where raw_month::date >= p_from
      and (raw_month + interval '1 month' - interval '1 day')::date <= p_to
  ), current_imports as (
    select i.business_id, i.month_start, i.revision, i.fingerprint, i.currency
    from wave_history.imports i
    where i.business_id = 'ktc' and i.is_current
  ), monthly_import as (
    select i.month_start, jsonb_agg(jsonb_build_array(i.revision, i.fingerprint, i.currency)) as revision_evidence
    from current_imports i join periods p using (month_start)
    group by i.month_start
    having count(*) = 1 and bool_and(i.currency = 'USD')
  ), archive_cutoff as (
    select max(next_month) as date_after_last_month from periods
  ), bank_lines as (
    select e.month_start as import_month, e.source_row, e.account_key as original_key,
      coalesce(rt.to_account_key, ra.to_account_key, e.account_key) as effective_key,
      e.posted_date, coalesce(o.counts_on, e.posted_date) as effective_date,
      e.debit_minor, e.credit_minor, e.description, d.wave_transaction_id, i.revision, i.fingerprint
    from current_imports i join wave_history.entries e using (business_id, month_start, revision)
    left join wave_history.entry_details d using (business_id, month_start, revision, source_row)
    left join wave_history.date_overrides o on o.business_id = d.business_id and o.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles rt on rt.business_id = e.business_id and rt.from_account_key = e.account_key and rt.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles ra on ra.business_id = e.business_id and ra.from_account_key = e.account_key and ra.wave_transaction_id = ''
    cross join archive_cutoff cutoff
    where i.currency = 'USD'
      and exists (select 1 from account_scope a where a.account_key in (e.account_key, coalesce(rt.to_account_key, ra.to_account_key, e.account_key)))
      and (e.posted_date < cutoff.date_after_last_month or o.counts_on < cutoff.date_after_last_month)
      and not exists (select 1 from wave_history.excluded_transactions x where x.business_id = d.business_id and x.wave_transaction_id = d.wave_transaction_id)
  )
  select a.account_mask, p.month_start,
    encode(sha256(convert_to(jsonb_build_array(
      'ktc-bank-month-v1', a.account_key, p.month_start, m.revision_evidence,
      coalesce(sum(b.debit_minor - b.credit_minor) filter (
        where b.effective_key = a.account_key and b.effective_date < p.month_start
      ), 0),
      coalesce(jsonb_agg(jsonb_build_array(
        b.import_month, b.revision, b.fingerprint, b.source_row, b.original_key, b.effective_key,
        b.posted_date, b.effective_date, b.debit_minor, b.credit_minor, b.description, b.wave_transaction_id
      ) order by b.import_month, b.source_row) filter (
        where (b.posted_date >= p.month_start and b.posted_date < p.next_month)
           or (b.effective_date >= p.month_start and b.effective_date < p.next_month)
      ), '[]'::jsonb)
    )::text, 'UTF8')), 'hex') as archive_signature
  from periods p
  join monthly_import m using (month_start)
  cross join account_scope a
  left join bank_lines b on a.account_key in (b.original_key, b.effective_key)
    and ((b.effective_key = a.account_key and b.effective_date < p.month_start)
      or (b.posted_date >= p.month_start and b.posted_date < p.next_month)
      or (b.effective_date >= p.month_start and b.effective_date < p.next_month))
  group by a.account_mask, a.account_key, p.month_start, m.revision_evidence;
$function$;

-- Seeding can use the same signature calculation as reads. No status is recorded here.
create or replace function wave_history.ktc_bank_month_archive_signature(p_account_mask text, p_month_start date)
returns text language sql stable security invoker set search_path = '' as $function$
  select s.archive_signature
  from wave_history.ktc_bank_month_archive_signatures(p_month_start, (p_month_start + interval '1 month' - interval '1 day')::date) s
  where s.account_mask = p_account_mask and s.month_start = p_month_start;
$function$;

create or replace function public.tax_pack_archive_reconciliations(p_from date, p_to date)
returns jsonb language sql stable security invoker set search_path = '' as $function$
  with visible_accounts as (
    select a.mask as account_mask
    from public.wave_business_registry b
    join public.plaid_accounts a on a.wave_business_id = b.wave_business_id
    -- KTC production Wave business; the archive has its own identifier ('ktc').
    where b.wave_business_id = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
      and b.is_production is true and a.mask in ('6338', '6353')
    group by a.mask
    having count(*) filter (where a.is_private is true) = 0
  ), result as (
    select v.account_mask, v.month_start as month,
      case when v.archive_signature = s.archive_signature then v.status else 'needs_review' end as status,
      case when v.archive_signature = s.archive_signature then v.matched_count end as matched_count,
      case when v.archive_signature = s.archive_signature then v.difference_cents end as difference_cents
    from wave_history.ktc_bank_month_reconciliations v
    join visible_accounts a using (account_mask)
    left join wave_history.ktc_bank_month_archive_signatures(p_from, p_to) s using (account_mask, month_start)
    where v.month_start >= p_from and (v.month_start + interval '1 month' - interval '1 day')::date <= p_to
  )
  select coalesce(jsonb_agg(to_jsonb(result) order by account_mask, month), '[]'::jsonb) from result;
$function$;

revoke all on function wave_history.ktc_bank_month_archive_signatures(date, date) from public, anon, authenticated;
revoke all on function wave_history.ktc_bank_month_archive_signature(text, date) from public, anon, authenticated;
revoke all on function public.tax_pack_archive_reconciliations(date, date) from public, anon, authenticated;
grant execute on function wave_history.ktc_bank_month_archive_signatures(date, date) to service_role;
grant execute on function wave_history.ktc_bank_month_archive_signature(text, date) to service_role;
grant execute on function public.tax_pack_archive_reconciliations(date, date) to service_role;

commit;
