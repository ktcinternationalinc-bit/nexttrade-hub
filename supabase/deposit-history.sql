-- Share the existing server-only lease with the card job. Keep their insert gates separate.
alter table public.plaid_card_history add column cross_company_held integer;
-- Recheck the live assignment under lock. Never rewrite an existing bank line.
create function public.insert_deposit_history(p_id uuid,p_run uuid,p_rows jsonb)
returns integer language plpgsql set search_path='' as $$
declare card record; n integer;
begin
  select a.plaid_account_id as account_id,a.connection_id,h.company into strict card
  from public.plaid_card_history h join public.plaid_accounts a on a.id=h.id
  join public.bank_connections c on c.id=a.connection_id
  where h.id=p_id and h.run_id=p_run and h.state='checking' and h.retry_at>now()
    and c.status='active' and c.wave_business_id is not null and a.type='depository'
    and coalesce(a.wave_business_id,c.wave_business_id)=h.company
    and a.excluded_wave_business_id is distinct from h.company
    for share of h,a,c;
  if jsonb_array_length(p_rows)>250 or exists (
    select from jsonb_array_elements(p_rows) t where
    t->>'account_id' is distinct from card.account_id or
    t->>'connection_id' is distinct from card.connection_id::text or
    t->>'wave_business_id' is distinct from card.company or
    t->>'pending' is distinct from 'false' or t->>'account_type' is distinct from 'depository'
  ) then raise exception 'Deposit account assignment changed'; end if;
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
revoke all on function public.insert_deposit_history(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.insert_deposit_history(uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
