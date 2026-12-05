-- Tax pack — READ-ONLY functions (5 Dec 2026; Max: "25 was not filed. None of them were filed. So we need to have everything ready.")
-- ADD-ONLY: creates 3 new read functions. No table, row, column, grant or existing function is changed. Nothing is written.
-- Who may call them: only the server (service_role). The Hub route /api/accounting/tax-pack lets in only the verified super admin
-- or a person the super admin gave "Tax pack: view".
--   tax_pack_cash_totals   Nextrade's archived Wave history (cash basis, wave_history.cash_entries): debits and credits per account
--                          for a period, with the account's mapped kind when one was saved (wave_history.cash_mappings).
--   tax_pack_cash_lines    the same lines one by one (the general ledger), 1,000 at a time, in a fixed order.
--   tax_pack_reconciled_months  the months a KTC Hub bank account was reconciled to a bank statement (clickbooks_us.bank_reconciliations).
-- Until this file is run, the Tax pack says "Nextrade Wave history needs a database update" and shows the rest.

create or replace function public.tax_pack_cash_totals(p_from date, p_to date)
returns jsonb language sql stable set search_path to '' as $function$
  select coalesce(jsonb_agg(to_jsonb(a) order by a.account_name, a.account_key), '[]'::jsonb) from (
    select e.account_key, max(e.account_name) as account_name, max(m.kind) as mapped_kind,
      sum(e.debit_minor) as debit_minor, sum(e.credit_minor) as credit_minor, count(*) as lines
    from wave_history.cash_entries e
    join wave_history.cash_imports i on i.id = e.import_id
    left join wave_history.cash_mappings m on m.account_key = e.account_key
    where i.company = 'Nextrade LLC' and i.basis = 'cash' and i.currency = 'USD'
      and e.posted_date >= p_from and e.posted_date <= p_to
    group by e.account_key
  ) a;
$function$;

create or replace function public.tax_pack_cash_lines(p_from date, p_to date, p_after_import bigint, p_after_row integer, p_limit integer)
returns jsonb language sql stable set search_path to '' as $function$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.import_id, x.source_row), '[]'::jsonb) from (
    select e.import_id, e.source_row, e.posted_date, e.account_key, e.account_name, e.description, e.debit_minor, e.credit_minor,
      m.kind as mapped_kind
    from wave_history.cash_entries e
    join wave_history.cash_imports i on i.id = e.import_id
    left join wave_history.cash_mappings m on m.account_key = e.account_key
    where i.company = 'Nextrade LLC' and i.basis = 'cash' and i.currency = 'USD'
      and e.posted_date >= p_from and e.posted_date <= p_to
      and (p_after_import is null or (e.import_id, e.source_row) > (p_after_import, coalesce(p_after_row, 0)))
    order by e.import_id, e.source_row
    limit least(greatest(coalesce(p_limit, 1000), 1), 1000)
  ) x;
$function$;

create or replace function public.tax_pack_reconciled_months(p_from date, p_to date)
returns jsonb language sql stable set search_path to '' as $function$
  select coalesce(jsonb_agg(distinct to_char(r.statement_date, 'YYYY-MM')), '[]'::jsonb)
  from clickbooks_us.bank_reconciliations r
  where r.reconciled = true and r.statement_date >= p_from and r.statement_date <= p_to;
$function$;

revoke all on function public.tax_pack_cash_totals(date, date) from public, anon, authenticated;
revoke all on function public.tax_pack_cash_lines(date, date, bigint, integer, integer) from public, anon, authenticated;
revoke all on function public.tax_pack_reconciled_months(date, date) from public, anon, authenticated;
grant execute on function public.tax_pack_cash_totals(date, date) to service_role;
grant execute on function public.tax_pack_cash_lines(date, date, bigint, integer, integer) to service_role;
grant execute on function public.tax_pack_reconciled_months(date, date) to service_role;

-- Read-only checks after running (each must answer as written):
-- select count(*) from jsonb_array_elements(public.tax_pack_cash_totals('2021-01-01','2026-05-31'));        -- 73 accounts
-- select sum((a->>'debit_minor')::bigint) = sum((a->>'credit_minor')::bigint) from jsonb_array_elements(public.tax_pack_cash_totals('2000-01-01','2026-12-31')) a;  -- true
-- select has_function_privilege('authenticated', 'public.tax_pack_cash_lines(date,date,bigint,integer,integer)', 'execute');  -- false
