begin;

create table if not exists public.pl_line_cost_corrections (
  invoice_item_id uuid primary key references public.accounting_invoice_items(id) on delete cascade,
  description text not null check (length(btrim(description)) between 1 and 300),
  rate numeric check (rate between 0 and 1000),
  unit text not null check (unit in ('lb', 'yd', 'lm')),
  needs_cost boolean not null default false,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.pl_line_cost_corrections enable row level security;
revoke all on public.pl_line_cost_corrections from public, anon, authenticated;
grant select, insert, update on public.pl_line_cost_corrections to service_role;

-- America 1747 had a placeholder rate of $0.000001/lb. Retain the legacy
-- entry for reference and leave this report line pending a replacement rate.
with target as (
  select item.id, count(*) over () as matches
  from public.accounting_invoice_items item
  join public.accounting_invoices invoice on invoice.id = item.invoice_id
  join public.pl_line_costs entered on entered.invoice_item_id = item.id
  where lower(invoice.invoice_number) = 'america 1747'
    and invoice.release_number = '1002-1158'
    and invoice.invoice_date = date '2026-06-24'
    and invoice.currency = 'USD'
    and invoice.record_status = 'active'
    and item.description = 'STOCK PVC ROLLS BY KGs'
    and entered.cost_per_lb = 0.000001
    and entered.cost_unit = 'lb'
)
insert into public.pl_line_cost_corrections (invoice_item_id, description, unit, needs_cost)
select id, 'PVC leather', 'lb', true from target where matches = 1
on conflict (invoice_item_id) do nothing;

commit;
