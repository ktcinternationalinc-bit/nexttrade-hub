-- Wave archive in the Hub: re-file (rename) an archived Wave account or single Wave line WITHOUT touching Wave or deleting anything.
-- RUN on live 9 Dec 2026 with Max's yes (first use: KTC Nextrade Income -> Management fees from Nextrade; Nextrade ACH -> Interest income from Nextrade).
-- A line-level row wins over an account-wide row (wave_transaction_id = ''). Removing a row undoes it. Totals are unchanged; only names/groups move.
begin;

create table if not exists wave_history.account_refiles (
  business_id text not null,
  from_account_key text not null,
  wave_transaction_id text not null default '',   -- '' = every line of that account; otherwise only that Wave transaction
  to_account_key text not null, to_account_name text not null, to_account_type text not null, to_account_group text not null,
  to_kind text not null, reason text not null, decided_by text not null, added_at timestamptz not null default now(),
  primary key (business_id, from_account_key, wave_transaction_id));
alter table wave_history.account_refiles enable row level security;
revoke all on wave_history.account_refiles from public, anon, authenticated;
grant select on wave_history.account_refiles to service_role;

-- the rows themselves (which account / which Wave line gets which name) are business data: kept in the database only, never in this public repo

-- the two readers the Tax pack and Transaction history use: same as before, plus the new names (a line-level name wins over an account-wide one)
create or replace function public.wave_history_ledger_totals(p_business text, p_from date, p_to date)
 returns jsonb language sql stable set search_path to ''
as $function$
  select coalesce(jsonb_agg(to_jsonb(a) order by a.account_group, a.account_name, a.account_key), '[]'::jsonb) from (
    select coalesce(rt.to_account_key, ra.to_account_key, e.account_key) as account_key,
      max(coalesce(rt.to_account_name, ra.to_account_name, e.account_name)) as account_name,
      coalesce(rt.to_account_group, ra.to_account_group, e.account_group) as account_group,
      max(coalesce(rt.to_account_type, ra.to_account_type, e.account_type)) as account_type,
      coalesce(rt.to_kind, ra.to_kind, e.kind) as kind,
      sum(e.debit_minor) as debit_minor, sum(e.credit_minor) as credit_minor, count(*) as lines
    from wave_history.imports i join wave_history.entries e using (business_id, month_start, revision)
    left join wave_history.entry_details d using (business_id, month_start, revision, source_row)
    left join wave_history.date_overrides o on o.business_id = d.business_id and o.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles rt on rt.business_id = e.business_id and rt.from_account_key = e.account_key and rt.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles ra on ra.business_id = e.business_id and ra.from_account_key = e.account_key and ra.wave_transaction_id = ''
    where i.business_id = p_business and i.is_current
      and coalesce(o.counts_on, e.posted_date) >= p_from and coalesce(o.counts_on, e.posted_date) <= p_to
      and not exists (select 1 from wave_history.excluded_transactions x
                      where x.business_id = d.business_id and x.wave_transaction_id = d.wave_transaction_id)
    group by 1, 3, 5
  ) a;
$function$;

create or replace function public.wave_history_ledger_lines(p_business text, p_from date, p_to date, p_after_month date, p_after_row integer, p_limit integer)
 returns jsonb language sql stable set search_path to ''
as $function$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.month_start, x.source_row), '[]'::jsonb) from (
    select e.month_start, e.source_row, coalesce(o.counts_on, e.posted_date) as posted_date, o.wave_date as wave_posted_date,
      e.transaction_ref, e.description,
      coalesce(rt.to_account_name, ra.to_account_name, e.account_name) as account_name,
      coalesce(rt.to_account_group, ra.to_account_group, e.account_group) as account_group,
      coalesce(rt.to_account_type, ra.to_account_type, e.account_type) as account_type,
      e.other_accounts, e.debit_minor, e.credit_minor, d.wave_transaction_id, d.line_description, d.customer, d.vendor,
      d.invoice_number, d.bill_number, d.memo
    from wave_history.imports i join wave_history.entries e using (business_id, month_start, revision)
    left join wave_history.entry_details d using (business_id, month_start, revision, source_row)
    left join wave_history.date_overrides o on o.business_id = d.business_id and o.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles rt on rt.business_id = e.business_id and rt.from_account_key = e.account_key and rt.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles ra on ra.business_id = e.business_id and ra.from_account_key = e.account_key and ra.wave_transaction_id = ''
    where i.business_id = p_business and i.is_current
      and coalesce(o.counts_on, e.posted_date) >= p_from and coalesce(o.counts_on, e.posted_date) <= p_to
      and (p_after_month is null or (e.month_start, e.source_row) > (p_after_month, coalesce(p_after_row, 0)))
      and not exists (select 1 from wave_history.excluded_transactions x
                      where x.business_id = d.business_id and x.wave_transaction_id = d.wave_transaction_id)
    order by e.month_start, e.source_row
    limit least(greatest(coalesce(p_limit, 1000), 1), 1000)
  ) x;
$function$;

commit;
