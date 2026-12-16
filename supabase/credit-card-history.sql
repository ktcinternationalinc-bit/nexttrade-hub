-- Separate from normal bank sync. Only the Hub server can claim a card or see its progress.
create table public.plaid_card_history (
  id uuid primary key references public.plaid_accounts(id) on delete cascade,
  company text not null,
  checked_at timestamptz not null default now(),
  retry_at timestamptz not null,
  state text not null,
  window_start date, window_end date, oldest_posted date, newest_posted date,
  fetched integer, posted integer, added integer, matched integer, held integer,
  months integer, provider_state text, attempts integer not null default 1,
  run_id uuid not null
);
alter table public.plaid_card_history enable row level security;
revoke all on public.plaid_card_history from public, anon, authenticated;
grant select, insert, update on public.plaid_card_history to service_role;

create function public.claim_card_history(p_id uuid,p_company text,p_run uuid,p_force boolean)
returns boolean language sql set search_path='' as $$
  with claim as (
    insert into public.plaid_card_history as h(id,company,run_id,state,retry_at)
    values (p_id,p_company,p_run,'checking',now()+interval '4 minutes')
    on conflict (id) do update set
      company=excluded.company,run_id=excluded.run_id,state='checking',checked_at=now(),
      retry_at=excluded.retry_at,attempts=h.attempts+1
    where h.retry_at<=now() or ((p_force or h.company<>p_company) and h.state<>'checking')
    returning 1
  ) select exists(select 1 from claim);
$$;
revoke all on function public.claim_card_history(uuid,text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_card_history(uuid,text,uuid,boolean) to service_role;

-- Recheck the live assignment under lock. Never rewrite an existing bank line.
create function public.insert_card_history(p_id uuid,p_run uuid,p_rows jsonb)
returns integer language plpgsql set search_path='' as $$
declare card record; n integer;
begin
  select a.plaid_account_id as account_id,a.connection_id,h.company into strict card
  from public.plaid_card_history h join public.plaid_accounts a on a.id=h.id
  join public.bank_connections c on c.id=a.connection_id
  where h.id=p_id and h.run_id=p_run and h.state='checking' and h.retry_at>now()
    and c.status='active' and c.wave_business_id is not null and a.type='credit'
    and a.subtype in ('credit card','business credit card','charge card')
    and coalesce(a.wave_business_id,c.wave_business_id)=h.company
    and a.excluded_wave_business_id is distinct from h.company
    for share of h,a,c;
  if jsonb_array_length(p_rows)>250 or exists (
    select from jsonb_array_elements(p_rows) t where
    t->>'account_id' is distinct from card.account_id or
    t->>'connection_id' is distinct from card.connection_id::text or
    t->>'wave_business_id' is distinct from card.company or
    t->>'pending' is distinct from 'false' or t->>'account_type' is distinct from 'credit'
  ) then raise exception 'Card assignment changed'; end if;
  insert into public.bank_transactions (
    connection_id,business_id,wave_business_id,bank_source,plaid_transaction_id,account_id,
    date,posted_date,authorized_date,amount,amount_abs,direction,iso_currency,name,merchant_name,
    category,channel,transaction_code,check_number,pending,pending_transaction_id,
    account_type,account_subtype,unsupported_account,raw,updated_at)
  select connection_id,business_id,wave_business_id,bank_source,plaid_transaction_id,account_id,
    date,posted_date,authorized_date,amount,amount_abs,direction,iso_currency,name,merchant_name,
    category,channel,transaction_code,check_number,pending,pending_transaction_id,
    account_type,account_subtype,unsupported_account,raw,updated_at
  from jsonb_populate_recordset(null::public.bank_transactions,p_rows)
  on conflict (plaid_transaction_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.insert_card_history(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.insert_card_history(uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
