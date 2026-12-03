begin;

alter table public.plaid_accounts
  add column if not exists excluded_wave_business_id text;

grant select (excluded_wave_business_id) on public.plaid_accounts to authenticated;

commit;
