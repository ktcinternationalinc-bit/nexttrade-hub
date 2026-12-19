-- Apply after supabase/preload-invoice-27.sql. Safe to reapply.
-- The Hub route verifies write/approval access, validates the Warehouse order
-- and passes the selected revision's full sanitized header and lines. Only the
-- service role may call this routine. No existing invoice or draft is rewritten
-- during installation. Rows left in 'review' work like drafts on their next edit.
begin;

alter table public.pl_invoice_terms
  add column if not exists customer_does_trucking boolean not null default false,
  add column if not exists customer_does_freight boolean not null default false;

-- The shared audit trail has a wider audience than invoice details. Keep the
-- full versions here. Only the database's privileged writers can append them.
-- Changes after confirmation use invoice_id without a draft revision.
create table if not exists public.preload_invoice_history_1 (
  id bigint generated always as identity primary key,
  order_id bigint,
  revision integer,
  invoice_id uuid,
  actor_id uuid,
  actor_name text,
  at timestamptz not null default now(),
  action text not null,
  details jsonb not null,
  unique (order_id,revision),
  check (order_id is not null or invoice_id is not null)
);
create index if not exists preload_invoice_history_by_invoice_1 on public.preload_invoice_history_1(invoice_id,id desc);
alter table public.preload_invoice_history_1 enable row level security;
revoke all on public.preload_invoice_history_1 from public,anon,authenticated,service_role;
revoke all on sequence public.preload_invoice_history_1_id_seq from public,anon,authenticated,service_role;
grant select on public.preload_invoice_history_1 to service_role;

-- Generic Hub reapproval sets the Wave flag. Keep the originating source
-- and local-only status for invoices created by this workflow alone.
create or replace function public.keep_preload_invoice_local_1()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.source is distinct from old.source then
    raise exception 'The source of a Preload invoice cannot be changed.';
  end if;
  new.ready_for_wave:=false;
  return new;
end $$;
revoke all on function public.keep_preload_invoice_local_1() from public,anon,authenticated;
drop trigger if exists keep_preload_invoice_local_1 on public.accounting_invoices;
create trigger keep_preload_invoice_local_1 before update of source,ready_for_wave on public.accounting_invoices
  for each row when (old.source='hub_preload') execute function public.keep_preload_invoice_local_1();

-- A confirmed draft permanently owns the invoice number and release. Hard
-- deletion would leave a dangling link. Voiding and archiving are updates.
create or replace function public.keep_preload_invoice_link_1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.preload_invoice_drafts_27 d where d.invoice_id=old.id and d.status='confirmed') then
    raise exception 'This invoice is linked to a confirmed Preload order. Void or archive it instead.';
  end if;
  return old;
end $$;
revoke all on function public.keep_preload_invoice_link_1() from public,anon,authenticated,service_role;
drop trigger if exists keep_preload_invoice_link_1 on public.accounting_invoices;
create trigger keep_preload_invoice_link_1 before delete on public.accounting_invoices
  for each row when (old.source='hub_preload') execute function public.keep_preload_invoice_link_1();

-- Keep the old routine installed for rollback, but prevent old app instances
-- from confirming a stored review after the new workflow takes over. The two
-- versions interpret the confirmation payload differently.
revoke all on function public.write_preload_invoice_27(bigint,integer,text,uuid,jsonb,jsonb)
  from public,anon,authenticated,service_role;

create or replace function public.write_preload_invoice_direct_1(p_order_id bigint,p_revision integer,p_action text,p_actor uuid,p_header jsonb,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  us constant text:='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
  company constant uuid:='4df6b779-7747-47fd-86e9-cafa60a35b04';
  d public.preload_invoice_drafts_27%rowtype;
  h jsonb; lines jsonb; line jsonb; msg text; next_status text;
  customer uuid; issued date; due date; choice text; cost numeric(14,2);
  num bigint; total numeric:=0; amount numeric(14,2); shipping numeric:=0;
  reason text; override_details jsonb; editor uuid; detail jsonb; before_state jsonb; actor_label text;
begin
  select nullif(btrim(u.name),'') into actor_label from public.users u where u.id=p_actor and u.active is true for share;
  if not found then
    raise exception 'An active Hub user is required.';
  end if;
  perform 1 from public.warehouse_reference_index_24 where order_id=p_order_id for share;
  select * into d from public.preload_invoice_drafts_27 where order_id=p_order_id for update;
  if not found then raise exception 'Preload draft not found. Reload the invoice list.'; end if;
  if d.status='confirmed' and p_action='confirm' then
    -- A simultaneous request may have finished while this one waited for
    -- the row lock. Acknowledge only a retry of the exact submission.
    if p_revision=d.revision-1 and p_actor=d.updated_by and p_header=d.header and p_items=d.items then
      return to_jsonb(d);
    end if;
    raise exception 'This draft changed. Another confirmation was saved. Check the posted invoice before making further edits.';
  end if;
  if p_revision is distinct from d.revision then raise exception 'This draft changed. Reload it before continuing.'; end if;
  if d.status not in ('draft','review') or p_action is null or p_action not in ('save','confirm') then
    raise exception 'Choose Save draft or Confirm invoice for an open draft.';
  end if;
  next_status:=case when p_action='confirm' then 'confirmed' else 'draft' end;
  h:=p_header; lines:=p_items;
  if jsonb_typeof(h) is distinct from 'object' or jsonb_typeof(lines) is distinct from 'array' then
    raise exception 'Supply the draft header and invoice lines.';
  end if;
  if h ?| array['invoice_number','release_number','order_id','invoice_id','status','approval_status','approved_by',
                'wave_business_id','business_id','currency','source','ready_for_wave','wave_invoice_id'] then
    raise exception 'The Warehouse and invoice identifiers cannot be edited.';
  end if;
  if (h ? 'customer_does_trucking' and jsonb_typeof(h->'customer_does_trucking')<>'boolean')
    or (h ? 'customer_does_freight' and jsonb_typeof(h->'customer_does_freight')<>'boolean') then
    raise exception 'Check who handles trucking and freight.';
  end if;
  if jsonb_array_length(lines)>500 or exists(select from jsonb_array_elements(lines) a where jsonb_typeof(a)<>'object') then
    raise exception 'Supply at most 500 invoice lines.';
  end if;

  num:=public.america_number_25(d.invoice_number,null);
  perform public.preload_lock_27(public.preload_tokens_27(d.release_number,null),num);
  msg:=public.preload_block_27(d.order_id,d.release_number,num);
  if msg is not null then raise exception '%',msg; end if;

  if p_action='confirm' then
    select c.id into customer from public.accounting_customers c
      where c.id=nullif(h->>'accounting_customer_id','')::uuid and c.wave_business_id=us
        and c.status='active' and c.record_status='active' and c.merged_into is null for share;
    if not found then raise exception 'Select an active KTC US customer.'; end if;
    if coalesce(h->>'invoice_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or (nullif(h->>'due_date','') is not null and h->>'due_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
      raise exception 'Enter a valid invoice date and check the due date.';
    end if;
    issued:=(h->>'invoice_date')::date; due:=nullif(h->>'due_date','')::date;
    if due<issued then raise exception 'The due date cannot be before the invoice date.'; end if;
    choice:=h->>'shipping_terms';
    if choice in ('CNF_INCLUDED','CNF_SEPARATE') then
      if coalesce(h->>'shipping_cost_estimate','') !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' then
        raise exception 'Enter a positive shipping cost for CNF.';
      end if;
      cost:=(h->>'shipping_cost_estimate')::numeric;
      if cost<=0 or cost>10000000 then raise exception 'Check the shipping cost for CNF.'; end if;
    elsif choice is distinct from 'EXW' then
      raise exception 'Choose shipping terms before confirmation.';
    end if;
    if jsonb_array_length(lines)=0 then raise exception 'Add an invoice line before confirmation.'; end if;
    for line in select value from jsonb_array_elements(lines) loop
      if jsonb_typeof(line->'description') is distinct from 'string' or (line->>'description') !~ '[^[:space:]]'
         or coalesce(line->>'quantity','') !~ '^[0-9]{1,11}(\.[0-9]{1,3})?$'
         or coalesce(line->>'unit_price','') !~ '^-?[0-9]{1,12}(\.[0-9]{1,2})?$' then
        raise exception 'Check each line description, quantity and unit price.';
      end if;
      if (line->>'quantity')::numeric<=0 then raise exception 'Quantity must be positive.'; end if;
      -- Round each signed line to currency precision before summing.
      amount:=round((line->>'quantity')::numeric*(line->>'unit_price')::numeric,2);
      total:=total+amount;
      if amount>0 and line->>'description' ~* 'ship|freight|forward|truck|deliver|courier|cartage|drayage|overweight|over-weight|surcharge|demurrage|detention|chassis|شحن|توصيل' then
        shipping:=shipping+amount;
      end if;
    end loop;
    if total<=0 then raise exception 'Invoice total must be positive.'; end if;
    if total>=1000000000000 then raise exception 'Invoice total is too large.'; end if;
    -- Match the normal override policy only when both cost components are known.
    if choice='CNF_SEPARATE' and shipping>0 and shipping<round(cost*1.07,2)
        and (select count(distinct pe.part) from public.pl_release_part_estimates pe
          where pe.release_key=replace(d.release_number,'-','') and pe.part in ('trucking','freight') and pe.amount is not null)=2 then
      reason:=left(btrim(regexp_replace(coalesce(h->>'markup_override_note',''),'[[:space:]]+',' ','g')),500);
      if length(reason)<10 then raise exception 'Enter a reason of at least 10 characters to override the 7%% shipping markup.'; end if;
      override_details:=jsonb_build_object('rule','shipping charged must be at least our shipping cost + 7%',
        'overridden',true,'reason',reason,'shipping_terms',choice,'shipping_cost',cost,'minimum_required',round(cost*1.07,2),
        'shipping_charged',shipping,'short_by',round(cost*1.07,2)-shipping);
    end if;
  end if;

  editor:=d.updated_by;
  before_state:=jsonb_build_object('header',d.header,'items',d.items,'status',d.status,'revision',d.revision);
  update public.preload_invoice_drafts_27 set status=next_status,revision=revision+1,
    header=h,items=lines,updated_by=p_actor,updated_at=now(),
    invoice_id=case when p_action='confirm' then gen_random_uuid() end
    where order_id=d.order_id returning * into d;
  detail:=jsonb_build_object('warehouse_order_id',d.order_id,'release_number',d.release_number,
    'invoice_number',d.invoice_number,'invoice_id',d.invoice_id,'revision',d.revision,'status',d.status);
  if p_action='confirm' then
    -- Reserve this exact ID inside the same transaction before the ordinary
    -- insert triggers run. Any later failure rolls the draft and audit back too.
    insert into public.accounting_invoices(
      id,business_id,wave_business_id,currency,invoice_number,release_number,
      accounting_customer_id,invoice_date,due_date,notes,terms,total_amount,amount_paid,
      balance_due,payment_status,approval_status,ready_for_wave,approved_by,approved_at,
      created_by,updated_by,source,record_status)
    values(d.invoice_id,company,us,'USD',d.invoice_number,d.release_number,
      customer,issued,due,h->>'notes',h->>'terms',total,0,total,'unpaid','approved',false,
      p_actor,now(),coalesce(editor,p_actor),p_actor,'hub_preload','active');
    insert into public.accounting_invoice_items(
      invoice_id,business_id,wave_business_id,description,quantity,unit_price,line_total,sku,product_ref,sort_order)
    select d.invoice_id,company,us,btrim(x->>'description'),(x->>'quantity')::numeric,(x->>'unit_price')::numeric,
      round((x->>'quantity')::numeric*(x->>'unit_price')::numeric,2),x->>'sku',x->>'product_ref',n-1
    from jsonb_array_elements(lines) with ordinality as a(x,n);
    insert into public.pl_invoice_terms(invoice_id,basis,shipping_terms,shipping_cost_estimate,
        customer_does_trucking,customer_does_freight,updated_by)
      values(d.invoice_id,case when choice='EXW' then 'EXW' else 'CNF' end,choice,cost,
        coalesce((h->>'customer_does_trucking')::boolean,false),coalesce((h->>'customer_does_freight')::boolean,false),
        p_actor::text);
    if override_details is not null then
      insert into public.hub_audit_log(actor_id,action,entity,entity_id,details)
        values(p_actor,'shipping_markup_override','accounting_invoice',d.invoice_id::text,override_details);
    end if;
    insert into public.hub_audit_log(actor_id,action,entity,entity_id,details)
      values(p_actor,'invoice_approved','accounting_invoice',d.invoice_id::text,
        detail||jsonb_build_object('total_amount',total,'accounting_customer_id',customer,'previous_editor',editor));
  end if;
  insert into public.preload_invoice_history_1(order_id,revision,invoice_id,actor_id,actor_name,action,details)
    values(d.order_id,d.revision,d.invoice_id,p_actor,actor_label,'preload_invoice_'||p_action,
      detail||jsonb_build_object('transaction_id',pg_current_xact_id()::text,'actor_source','verified_user','before',before_state,
        'after',jsonb_build_object('header',d.header,'items',d.items,'status',d.status,'revision',d.revision)));
  insert into public.hub_audit_log(actor_id,action,entity,entity_id,details)
    values(p_actor,'preload_invoice_'||p_action,'preload_invoice',d.order_id::text,detail);
  return to_jsonb(d);
end $$;
revoke all on function public.write_preload_invoice_direct_1(bigint,integer,text,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.write_preload_invoice_direct_1(bigint,integer,text,uuid,jsonb,jsonb) to service_role;
notify pgrst, 'reload schema';

commit;
