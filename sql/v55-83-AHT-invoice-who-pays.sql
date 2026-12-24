-- DRAFT for review. Run only after approval, before deploying the matching Hub code.
-- Existing false values were defaults, so neither answer is inferred from false.
-- An existing true customer_does_* value already means the customer pays.
-- No invoice, bill, balance or draft is backfilled. No existing routine is replaced.
begin;
set local lock_timeout = '3s';

alter table public.pl_invoice_terms
  add column if not exists customer_does_trucking_answered boolean not null default false,
  add column if not exists customer_does_freight_answered boolean not null default false,
  add column if not exists trucking_cost_estimate numeric(14,2)
    check (trucking_cost_estimate between 0 and 10000000),
  add column if not exists freight_cost_estimate numeric(14,2)
    check (freight_cost_estimate between 0 and 10000000);

-- Called only inside the two new service-role routines below. The caller has
-- already locked the invoice and written its terms in this same transaction.
create or replace function public.apply_invoice_payers_1(p_invoice uuid,p_shipping jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  trucking boolean;
  freight boolean;
  t numeric;
  f numeric;
  total numeric;
  actual numeric;
  submitted numeric := (p_shipping->>'shipping_cost_estimate')::numeric;
  choice text := p_shipping->>'shipping_terms';
begin
  if jsonb_typeof(p_shipping->'customer_does_trucking') is distinct from 'boolean'
     or jsonb_typeof(p_shipping->'customer_does_freight') is distinct from 'boolean'
     or p_shipping->'customer_does_trucking_answered' is distinct from 'true'::jsonb
     or p_shipping->'customer_does_freight_answered' is distinct from 'true'::jsonb
     or choice is null or choice not in ('EXW','CNF_INCLUDED','CNF_SEPARATE') then
    raise exception 'Choose shipping terms and both payers.';
  end if;
  trucking := (p_shipping->>'customer_does_trucking')::boolean;
  freight := (p_shipping->>'customer_does_freight')::boolean;
  t := (p_shipping->>'trucking_cost_estimate')::numeric;
  f := (p_shipping->>'freight_cost_estimate')::numeric;
  total := coalesce(t,0)+coalesce(f,0);
  if trucking is distinct from (t is null) or freight is distinct from (f is null)
     or t not between 0 and 10000000 or f not between 0 and 10000000
     or t <> round(t,2) or f <> round(f,2)
     or total>10000000 then
    raise exception 'Check the shipping cost estimates and who pays each part.';
  end if;
  -- Match releaseKeysOfText and ShippingPartsBox. Only a complete trucking
  -- and freight breakdown on every release takes precedence over estimates.
  -- Other costs count in the actual total. Bond is informational.
  if choice <> 'EXW' then
    with parts as (
      select regexp_replace(upper(p.piece),'[^A-Z0-9]','','g') as k, p.n
      from public.accounting_invoices i
      cross join lateral regexp_split_to_table(coalesce(i.release_number,''),'[,;&/+]|\mand\M','i')
        with ordinality as p(piece,n)
      where i.id=p_invoice
    ), keys as (
      select k from parts where k<>'' group by k order by min(n) limit 6
    ), amounts as (
      select keys.k,
        count(distinct pe.part) filter (where pe.part in ('trucking','freight') and pe.amount is not null) as recorded,
        round(coalesce(sum(pe.amount) filter (where pe.part in ('trucking','freight','other')),0),2) as amount
      from keys left join public.pl_release_part_estimates pe on pe.release_key=keys.k
      group by keys.k
    )
    select case when count(*)>0 and bool_and(recorded=2) then sum(amount) end into actual from amounts;
    if total<=0 or submitted is null or submitted<=0
       or (actual is null and submitted is distinct from total)
       or (actual is not null and submitted<actual) then
      raise exception 'Check the shipping cost. CNF needs a positive estimate and must cover any complete breakdown.';
    end if;
  end if;
  -- The scoped writer set updated_by. Advance the revision again so the
  -- deferred history trigger can attribute this second write to that actor.
  update public.pl_invoice_terms set
    updated_at=clock_timestamp(),
    customer_does_trucking=trucking, customer_does_freight=freight,
    customer_does_trucking_answered=true, customer_does_freight_answered=true,
    trucking_cost_estimate=t, freight_cost_estimate=f
    where invoice_id=p_invoice and shipping_terms=choice
      and shipping_cost_estimate is not distinct from (case when choice='EXW' then null::numeric else submitted end);
  if not found then raise exception 'The invoice shipping terms could not be verified.'; end if;
end $$;
revoke all on function public.apply_invoice_payers_1(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.apply_invoice_payers_1(uuid,jsonb) to service_role;

-- Normal saves still use write_preload_invoice_direct_1 and retain an incomplete
-- header. On confirmation, preserve its version, Warehouse, customer, line,
-- markup and audit checks. A concurrent exact retry must not replay older costs.
-- As in the direct writer, the owner acquires the row locks. The service role
-- keeps SELECT only on drafts and can execute this wrapper only on the server.
create or replace function public.write_preload_invoice_shipping_1(
  p_order_id bigint,p_revision integer,p_action text,p_actor uuid,p_header jsonb,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  prior_status text;
  result jsonb;
begin
  if p_action is distinct from 'confirm' then raise exception 'Choose Confirm invoice.'; end if;
  -- Same lock order as write_preload_invoice_direct_1.
  perform 1 from public.users where id=p_actor and active is true for share;
  perform 1 from public.warehouse_reference_index_24 where order_id=p_order_id for share;
  select status into prior_status from public.preload_invoice_drafts_27 where order_id=p_order_id for update;
  result := public.write_preload_invoice_direct_1(p_order_id,p_revision,p_action,p_actor,p_header,p_items);
  if result->>'status' is distinct from 'confirmed' or result->>'invoice_id' is null then
    raise exception 'The confirmed invoice could not be verified.';
  end if;
  if prior_status is distinct from 'confirmed' then
    perform public.apply_invoice_payers_1((result->>'invoice_id')::uuid,p_header);
  end if;
  return result;
end $$;
revoke all on function public.write_preload_invoice_shipping_1(bigint,integer,text,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.write_preload_invoice_shipping_1(bigint,integer,text,uuid,jsonb,jsonb) to service_role;

-- Scoped U.S. invoice edits keep both existing editors and the extra-credit
-- result. If recording the two payer choices fails, the entire edit rolls back.
create or replace function public.hub_edit_us_invoice_shipping_1(
  p_invoice uuid,p_actor uuid,p_expected timestamptz,p_floor date,p_due date,p_notes text,
  p_terms text,p_reason text,p_items jsonb,p_original jsonb,p_details jsonb,
  p_credit_reason text default null,p_credit_expected numeric default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  result jsonb;
begin
  if not coalesce(p_details ? 'shipping_expected',false) or jsonb_typeof(p_details->'shipping') is distinct from 'object' then
    raise exception 'The invoice shipping terms changed. Reopen the invoice.';
  end if;
  if p_credit_reason is null then
    perform public.hub_edit_us_invoice(p_invoice,p_actor,p_expected,p_floor,p_due,p_notes,p_terms,
      p_reason,p_items,p_original,p_details);
  else
    result := public.hub_edit_us_invoice_v2(p_invoice,p_actor,p_expected,p_floor,p_due,p_notes,p_terms,
      p_reason,p_items,p_original,p_details,p_credit_reason,p_credit_expected);
  end if;
  perform public.apply_invoice_payers_1(p_invoice,p_details->'shipping');
  return result;
end $$;
revoke all on function public.hub_edit_us_invoice_shipping_1(uuid,uuid,timestamptz,date,date,text,text,text,jsonb,jsonb,jsonb,text,numeric) from public,anon,authenticated;
grant execute on function public.hub_edit_us_invoice_shipping_1(uuid,uuid,timestamptz,date,date,text,text,text,jsonb,jsonb,jsonb,text,numeric) to service_role;

notify pgrst, 'reload schema';
commit;
