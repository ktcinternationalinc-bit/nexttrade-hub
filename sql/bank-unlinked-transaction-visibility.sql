begin;

alter table public.plaid_accounts
  add column if not exists hide_unlinked_transactions boolean not null default false;

grant select (hide_unlinked_transactions) on public.plaid_accounts to authenticated;

commit;
