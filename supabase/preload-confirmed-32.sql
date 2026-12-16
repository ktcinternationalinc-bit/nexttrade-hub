-- AHS.32. Freeze the set of actual invoices present when the Preload queue
-- launched. Never infer legacy status from an editable, backdated invoice_date.
-- This register is independent of payment status and Wave export permissions.
create table public.legacy_invoice_confirmations_32 (
  invoice_id uuid primary key,
  confirmed_at timestamptz not null default now(),
  rollout_at timestamptz not null,
  check (confirmed_at >= rollout_at)
);
alter table public.legacy_invoice_confirmations_32 enable row level security;
revoke all on public.legacy_invoice_confirmations_32 from public, anon, authenticated, service_role;
grant select on public.legacy_invoice_confirmations_32 to authenticated, service_role;
create policy read_visible_invoice_confirmation_32 on public.legacy_invoice_confirmations_32
  for select to authenticated using (
    exists (select 1 from public.accounting_invoices i where i.id = legacy_invoice_confirmations_32.invoice_id)
  );

do $$
declare
  cutover constant timestamptz := '2026-12-16 14:04:34.563287+00';
  captured integer;
begin
  if (select count(*) from public.preload_invoice_drafts_27
        where (order_id,invoice_number) in ((1718,'AMERICA 1884'),(1752,'AMERICA 1885'))
        and created_at=cutover) <> 2 then
    raise exception 'Unexpected Preload rollout time';
  end if;
  insert into public.legacy_invoice_confirmations_32 (invoice_id,rollout_at)
    select i.id,cutover from public.accounting_invoices i
    where i.record_status='active' and i.created_at < cutover
      and not exists (select 1 from public.preload_invoice_drafts_27 d where d.invoice_id=i.id);
  get diagnostics captured = row_count;
  insert into public.hub_audit_log(action, entity, entity_id, details)
    values ('legacy_invoice_confirmation','accounting_invoices','preload-rollout-32',
      jsonb_build_object('confirmed',captured,'created_before',cutover,'source','Hub AHS.32 deployment',
        'scope','Active invoices entered before Preload drafts','wave_and_payments_changed',false));
end $$;

-- Keep the caller's existing invoice visibility. The left join has at most
-- one match per invoice and never joins unposted Warehouse drafts.
create view public.hub_invoice_register_32 with (security_invoker=true) as
  select i.*,
    case when i.record_status is distinct from 'active' then coalesce(i.record_status,'inactive')
         when c.invoice_id is not null or i.approval_status='approved' then 'confirmed'
         else 'pending_approval' end as hub_invoice_status,
    case when i.record_status='active' then
         coalesce(c.confirmed_at,case when i.approval_status='approved' then i.approved_at end)
    end as hub_confirmed_at
  from public.accounting_invoices i
  left join public.legacy_invoice_confirmations_32 c on c.invoice_id=i.id;
revoke all on public.hub_invoice_register_32 from public, anon, authenticated, service_role;
grant select on public.hub_invoice_register_32 to authenticated, service_role;
notify pgrst, 'reload schema';
