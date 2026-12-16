-- AHS.27. Only confirmed drafts enter the existing accounting tables.
-- No Warehouse writes. No changes to numbering, release generation or historic invoices.
create table public.preload_invoice_drafts_27 (
  order_id bigint primary key check (order_id>0),
  invoice_number text not null unique check (invoice_number ~ '^AMERICA [0-9]+$'),
  release_number text not null check (btrim(release_number)<>''),
  warehouse_customer text not null check (btrim(warehouse_customer)<>''),
  status text not null default 'draft' check (status in ('draft','review','confirmed')),
  revision integer not null default 1 check (revision>0),
  header jsonb not null default '{}' check (jsonb_typeof(header)='object'),
  items jsonb not null default '[]' check (jsonb_typeof(items)='array'),
  invoice_id uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check ((status='confirmed')=(invoice_id is not null))
);
create unique index preload_release_27 on public.preload_invoice_drafts_27(release_number);
alter table public.preload_invoice_drafts_27 enable row level security;
revoke all on public.preload_invoice_drafts_27 from public,anon,authenticated,service_role;
grant select on public.preload_invoice_drafts_27 to service_role;

-- Deliberately opt in to already-numbered, existing orders separately. A repeated
-- observation of the same order tomorrow must not undo a decision against backfill.
create table public.preload_before_rollout_27 (order_id bigint primary key);
alter table public.preload_before_rollout_27 enable row level security;
revoke all on public.preload_before_rollout_27 from public,anon,authenticated,service_role;

-- A complete release token, including when multiple releases are listed on the PO.
-- Never treat 1002-124 as a prefix match for 1002-1241.
create function public.preload_tokens_27(r text, po text) returns text[]
language sql immutable set search_path='' as $$
  select array(select distinct replace(v,'-','') from
    regexp_split_to_table(upper(coalesce(r,'')||' '||coalesce(po,'')), '[^A-Z0-9-]+') as v
    where replace(v,'-','')<>'')
$$;
revoke all on function public.preload_tokens_27(text,text) from public,anon,authenticated;

-- Serialize release and number claims, including a simultaneous old client or
-- import. A consistent lock order also handles invoices with multiple releases.
create function public.preload_lock_27(keys text[], num bigint) returns void
language plpgsql set search_path='' as $$
declare k integer;
begin
  for k in select distinct hashtext(v) from unnest(keys || array['AMERICA '||num::text]) as v
      where v is not null order by 1
  loop
    perform pg_advisory_xact_lock(8327,k);
  end loop;
end $$;
revoke all on function public.preload_lock_27(text[],bigint) from public,anon,authenticated;

create function public.preload_block_27(oid bigint, rel text, num bigint) returns text
language plpgsql set search_path='' as $$
declare w public.warehouse_reference_index_24%rowtype;
begin
  select * into w from public.warehouse_reference_index_24 where order_id=oid;
  if not found or w.stage is null or w.stage not in ('preload','shipping_in_process','shipped','post_loading_documentation','end_stage','closed') then
    return 'Check Warehouse. This order is no longer at an eligible stage.';
  end if;
  if w.observed_at < now()-interval '40 minutes' or w.observed_at > now()+interval '2 minutes' then
    return 'Wait for a current Warehouse update before continuing.';
  end if;
  if num is null or num<1884 or rel is null or rel !~ '^[0-9]{3,4}-[0-9]{2,5}$'
      or w.america_reference is distinct from num::text
      or w.release is distinct from rel or public.america_number_25(w.america_reference,w.release) is distinct from num then
    return 'The Warehouse release or America reference has changed. Check the order.';
  end if;
  if exists(select from public.warehouse_reference_index_24 x where x.order_id<>oid and
    ((x.release=rel and x.stage is distinct from 'cancelled') or public.america_number_25(x.america_reference,x.release)=num)) then
    return 'More than one Warehouse order uses this release or America number. Check both records.';
  end if;
  if exists(select from public.pl_warehouse_shipping s where s.source='nextrade-live' and s.section='main'
    and s.order_id=oid and (s.release_number is distinct from rel or s.customer_name ~* '^[[:space:]]*test\M'
      or s.status='cancelled' or s.superseded or s.conflict)) then
    return 'Check the order details in Warehouse before continuing.';
  end if;
  if exists(select from public.preload_invoice_drafts_27 d join public.pl_warehouse_shipping s
    on s.order_id=d.order_id and s.source='nextrade-live' and s.section='main'
    where d.order_id=oid and nullif(btrim(s.customer_name),'') is not null
      and lower(btrim(s.customer_name))<>lower(d.warehouse_customer)) then
    return 'The customer changed in Warehouse. Verify the order before continuing.';
  end if;
  if exists(select from public.accounting_invoices i
    where i.wave_business_id='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk' and coalesce(i.currency,'')<>'EGP'
      and (public.america_number_25(i.invoice_number,i.release_number)=num or
           public.america_number_25(i.invoice_number,rel)=num or
           replace(rel,'-','')=any(public.preload_tokens_27(i.release_number,i.po_so_number)))) then
    return 'An invoice already uses this number or release. Check the existing invoice before continuing.';
  end if;
  return null;
end $$;
revoke all on function public.preload_block_27(bigint,text,bigint) from public,anon,authenticated;

create function public.enqueue_preload_invoice_27(oid bigint, supplied_name text default null) returns integer
language plpgsql set search_path='' as $$
declare w public.warehouse_reference_index_24%rowtype; num bigint;
  cust text; acct uuid; h jsonb;
begin
  if exists(select from public.preload_before_rollout_27 where order_id=oid)
     or exists(select from public.preload_invoice_drafts_27 where order_id=oid) then return 0; end if;
  select * into w from public.warehouse_reference_index_24 where order_id=oid;
  num:=public.america_number_25(w.america_reference,w.release);
  if num is null or num<1884 or w.stage not in ('preload','shipping_in_process','shipped','post_loading_documentation') then return 0; end if;
  perform public.preload_lock_27(public.preload_tokens_27(w.release,null),num);
  if public.preload_block_27(oid,w.release,num) is not null then return 0; end if;
  select nullif(btrim(s.customer_name),'') into cust from public.pl_warehouse_shipping s
    where s.source='nextrade-live' and s.section='main' and s.order_id=oid and s.release_number=w.release;
  -- A new Warehouse snapshot can arrive before the P&L mirror.
  cust:=coalesce(nullif(btrim(supplied_name),''),cust);
  if cust is null or cust ~* '^test\M' then return 0; end if;
  select case when count(*)=1 then (array_agg(c.id))[1] end into acct
    from public.accounting_customers c
    where c.wave_business_id='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
      and c.status='active' and c.record_status='active' and c.merged_into is null
      and lower(btrim(c.company_name))=lower(cust);
  h:=jsonb_strip_nulls(jsonb_build_object('invoice_date',(now() at time zone 'America/New_York')::date,
    'accounting_customer_id',acct));
  insert into public.preload_invoice_drafts_27(order_id,invoice_number,release_number,warehouse_customer,header)
    values(oid,'AMERICA '||num,w.release,cust,h)
    on conflict do nothing;
  if not found then return 0; end if;
  insert into public.hub_audit_log(action,entity,entity_id,details)
    values ('preload_invoice_created','preload_invoice',oid::text,jsonb_build_object('release_number',w.release,'invoice_number','AMERICA '||num));
  return 1;
end $$;
revoke all on function public.enqueue_preload_invoice_27(bigint,text) from public,anon,authenticated;

-- Accept the customer from the same authenticated Warehouse read, with the
-- exact cached identity and stage. Never replace a saved customer's details.
create function public.observe_preload_customers_27(p_orders jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare r record; result integer:=0;
begin
  for r in
    select w.order_id,j.customer_name from jsonb_to_recordset(p_orders)
        as j(order_id bigint, release text, stage text, america_reference text, customer_name text)
      join public.warehouse_reference_index_24 w using(order_id,release,stage,america_reference)
      where w.stage in ('preload','shipping_in_process','shipped','post_loading_documentation')
        and public.america_number_25(w.america_reference,w.release)>=1884
        and nullif(btrim(j.customer_name),'') is not null
      order by w.order_id for share of w
  loop
    result:=result+public.enqueue_preload_invoice_27(r.order_id,r.customer_name);
  end loop;
  return result;
end $$;
revoke all on function public.observe_preload_customers_27(jsonb) from public,anon,authenticated;
grant execute on function public.observe_preload_customers_27(jsonb) to service_role;

create function public.preload_observed_27() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.enqueue_preload_invoice_27(new.order_id);
  return new;
exception when others then
  -- Only enqueue is rolled back. The next fresh observation retries it.
  raise warning 'Preload invoice enqueue for order % failed (%). Retry on refresh.',new.order_id,sqlstate;
  return new;
end $$;
revoke all on function public.preload_observed_27() from public,anon,authenticated;

-- Only the approval path can move a reserved invoice into accounting. Incoming
-- genuine Wave imports remain authoritative and block the local draft instead.
create function public.guard_preload_invoice_27() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  keys text[]; num bigint; d public.preload_invoice_drafts_27%rowtype;
  imported boolean:=current_setting('role',true) in ('service_role','postgres','none')
    and new.source='wave_import' and nullif(btrim(new.wave_invoice_id),'') is not null;
begin
  if tg_op='UPDATE' and exists(select from public.preload_invoice_drafts_27 d0
      where d0.invoice_id=old.id and (new.id is distinct from old.id
        or new.invoice_number is distinct from d0.invoice_number or new.release_number is distinct from d0.release_number
        or new.wave_business_id is distinct from old.wave_business_id or new.currency is distinct from old.currency)) then
    raise exception 'Keep the confirmed America number and Warehouse release together.';
  end if;
  if new.wave_business_id is distinct from 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
     or new.currency='EGP' then return new; end if;
  if tg_op='UPDATE' and old.invoice_number is not distinct from new.invoice_number
     and old.release_number is not distinct from new.release_number
     and old.po_so_number is not distinct from new.po_so_number
     and old.wave_business_id is not distinct from new.wave_business_id and old.currency is not distinct from new.currency then return new; end if;
  keys:=public.preload_tokens_27(new.release_number,new.po_so_number);
  num:=public.america_number_25(new.invoice_number,new.release_number);
  perform public.preload_lock_27(keys,num);
  for d in select * from public.preload_invoice_drafts_27
    where invoice_number='AMERICA '||num or replace(release_number,'-','')=any(keys)
       or invoice_number='AMERICA '||public.america_number_25(new.invoice_number,release_number)
  loop
    if d.invoice_id=new.id and new.invoice_number=d.invoice_number and new.release_number=d.release_number then
      continue;
    elsif imported is true and d.invoice_id is null and new.invoice_number=d.invoice_number and
          d.release_number=coalesce(nullif(btrim(new.release_number),''),btrim(new.po_so_number)) then
      continue;
    else
      raise exception 'Open % in the invoice list. This order already has an invoice or Preload draft.',d.invoice_number;
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.guard_preload_invoice_27() from public,anon,authenticated;
create trigger guard_preload_invoice_27 before insert or update of id,invoice_number,release_number,po_so_number,wave_business_id,currency
  on public.accounting_invoices for each row execute function public.guard_preload_invoice_27();

create trigger preload_observed_27 after insert or update on public.warehouse_reference_index_24
  for each row when (new.stage in ('preload','shipping_in_process','shipped','post_loading_documentation')
    and public.america_number_25(new.america_reference,new.release)>=1884)
  execute function public.preload_observed_27();
insert into public.preload_before_rollout_27(order_id)
  select order_id from public.warehouse_reference_index_24
  where stage in ('preload','shipping_in_process','shipped','post_loading_documentation','end_stage','closed')
    and public.america_number_25(america_reference,release)>=1884;

create function public.enable_preload_invoices_27(p_order_ids bigint[]) returns integer
language plpgsql security definer set search_path='' as $$
declare oid bigint; result integer:=0;
begin
  for oid in select order_id from public.preload_before_rollout_27 where order_id=any(p_order_ids) order by order_id for update
  loop
    delete from public.preload_before_rollout_27 where order_id=oid;
    result:=result+public.enqueue_preload_invoice_27(oid);
  end loop;
  return result;
end $$;
revoke all on function public.enable_preload_invoices_27(bigint[]) from public,anon,authenticated;
grant execute on function public.enable_preload_invoices_27(bigint[]) to service_role;

create function public.list_preload_invoices_27() returns jsonb
language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(d)||jsonb_build_object('stage',w.stage,
      'order_created',s.order_created,
      'blocked_reason',public.preload_block_27(d.order_id,d.release_number,public.america_number_25(d.invoice_number,null)))
    order by d.created_at desc,d.order_id desc),'[]'::jsonb)
  from public.preload_invoice_drafts_27 d
  left join public.warehouse_reference_index_24 w on w.order_id=d.order_id
  left join public.pl_warehouse_shipping s on s.source='nextrade-live' and s.section='main'
    and s.order_id=d.order_id and s.release_number=d.release_number
  where d.status<>'confirmed'
$$;
revoke all on function public.list_preload_invoices_27() from public,anon,authenticated;
grant execute on function public.list_preload_invoices_27() to service_role;

-- Existing numbered orders remain excluded except the two verified identities.
select public.enable_preload_invoices_27(array(
  select w.order_id from public.warehouse_reference_index_24 w
  join (values (1718,'1002-1229',1884),(1752,'1002-1241',1885)) as seed(oid,rel,num)
    on w.order_id=seed.oid and w.release=seed.rel and w.america_reference=seed.num::text
  join public.pl_warehouse_shipping s on s.order_id=w.order_id and s.source='nextrade-live' and s.section='main'
    and s.release_number=w.release and upper(btrim(s.customer_name))='MAA KIRPA'
));

-- The service route authenticates the actor and requires the normal US editor
-- or approver permission. Confirmation consumes the stored review verbatim.
create function public.write_preload_invoice_27(p_order_id bigint,p_revision integer,p_action text,p_actor uuid,p_header jsonb,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  us constant text:='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
  company constant uuid:='4df6b779-7747-47fd-86e9-cafa60a35b04';
  d public.preload_invoice_drafts_27%rowtype;
  h jsonb; lines jsonb; line jsonb; msg text; next_status text;
  customer uuid; issued date; due date; choice text; cost numeric(14,2);
  num bigint; total numeric(14,2):=0; amount numeric(14,2); shipping numeric(14,2):=0;
  reason text; override_details jsonb; editor uuid; detail jsonb;
begin
  if p_actor is null or not exists(select from public.users where id=p_actor and active is true) then
    raise exception 'An active Hub user is required.';
  end if;
  perform 1 from public.warehouse_reference_index_24 where order_id=p_order_id for share;
  select * into d from public.preload_invoice_drafts_27 where order_id=p_order_id for update;
  if not found then raise exception 'Preload draft not found. Reload the invoice list.'; end if;
  if d.status='confirmed' and p_action='confirm' then return to_jsonb(d); end if;
  if p_revision is distinct from d.revision then raise exception 'This draft changed. Reload it before continuing.'; end if;
  if d.status='draft' and p_action in ('save','review') then
    next_status:=case when p_action='review' then 'review' else 'draft' end;
    h:=p_header; lines:=p_items;
    if jsonb_typeof(h) is distinct from 'object' or jsonb_typeof(lines) is distinct from 'array' then
      raise exception 'Supply the draft header and invoice lines.';
    end if;
    if h ?| array['invoice_number','release_number','order_id','invoice_id','status','approval_status','approved_by','wave_business_id','business_id','currency'] then
      raise exception 'The Warehouse and invoice identifiers cannot be edited.';
    end if;
    if jsonb_array_length(lines)>500 or exists(select from jsonb_array_elements(lines) a where jsonb_typeof(a)<>'object') then
      raise exception 'Supply at most 500 invoice lines.';
    end if;
  elsif d.status='review' and p_action in ('reopen','confirm') then
    next_status:=case when p_action='confirm' then 'confirmed' else 'draft' end;
    h:=d.header; lines:=d.items;
  else
    raise exception 'Check the current status. Only a reviewed invoice can be confirmed.';
  end if;
  num:=public.america_number_25(d.invoice_number,null);
  perform public.preload_lock_27(public.preload_tokens_27(d.release_number,null),num);
  msg:=public.preload_block_27(d.order_id,d.release_number,num);
  if msg is not null then raise exception '%',msg; end if;

  if p_action in ('review','confirm') then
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
      raise exception 'Choose shipping terms before review.';
    end if;
    if jsonb_array_length(lines)=0 then raise exception 'Add an invoice line before review.'; end if;
    for line in select value from jsonb_array_elements(lines) loop
      if jsonb_typeof(line->'description') is distinct from 'string' or (line->>'description') !~ '[^[:space:]]'
         or coalesce(line->>'quantity','') !~ '^[0-9]{1,11}(\.[0-9]{1,3})?$'
         or coalesce(line->>'unit_price','') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then
        raise exception 'Check each line description, quantity and unit price.';
      end if;
      if (line->>'quantity')::numeric<=0 then raise exception 'Quantity must be positive.'; end if;
      if nullif(line->>'wave_product_id','') is not null then
        perform 1 from public.wave_products p where p.wave_business_id=us and p.wave_product_id=line->>'wave_product_id'
          and p.is_archived is not true and p.name=line->>'wave_product_name' for share;
        if not found then raise exception 'Check the selected KTC US product.'; end if;
      end if;
      amount:=round((line->>'quantity')::numeric*(line->>'unit_price')::numeric,2);
      total:=total+amount;
      if line->>'description' ~* 'ship|freight|forward|truck|deliver|courier|cartage|drayage|overweight|over-weight|surcharge|demurrage|detention|chassis|شحن|توصيل' then
        shipping:=shipping+amount;
      end if;
    end loop;
    if total<=0 then raise exception 'Invoice total must be positive.'; end if;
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
      customer,issued,due,h->>'notes',h->>'terms',total,0,total,'unpaid','approved',true,
      p_actor,now(),coalesce(editor,p_actor),p_actor,'hub','active');
    insert into public.accounting_invoice_items(
      invoice_id,business_id,wave_business_id,description,quantity,unit_price,line_total,sku,product_ref,
      sort_order,wave_product_id,wave_product_name,wave_product_source)
    select d.invoice_id,company,us,btrim(x->>'description'),(x->>'quantity')::numeric,(x->>'unit_price')::numeric,
      round((x->>'quantity')::numeric*(x->>'unit_price')::numeric,2),x->>'sku',x->>'product_ref',
      n-1,p.wave_product_id,p.name,case when p.wave_product_id is not null then 'selected' end
    from jsonb_array_elements(lines) with ordinality as a(x,n)
    left join public.wave_products p on p.wave_business_id=us and p.wave_product_id=nullif(x->>'wave_product_id','');
    insert into public.pl_invoice_terms(invoice_id,basis,shipping_terms,shipping_cost_estimate,updated_by)
      values(d.invoice_id,case when choice='EXW' then 'EXW' else 'CNF' end,choice,cost,p_actor::text);
    if override_details is not null then
      insert into public.hub_audit_log(actor_id,action,entity,entity_id,details)
        values(p_actor,'shipping_markup_override','accounting_invoice',d.invoice_id::text,override_details);
    end if;
    insert into public.hub_audit_log(actor_id,action,entity,entity_id,details)
      values(p_actor,'invoice_approved','accounting_invoice',d.invoice_id::text,
        detail||jsonb_build_object('total_amount',total,'accounting_customer_id',customer,'submitted_by',editor));
  end if;
  insert into public.hub_audit_log(actor_id,action,entity,entity_id,details)
    values(p_actor,'preload_invoice_'||p_action,'preload_invoice',d.order_id::text,detail);
  return to_jsonb(d);
end $$;
revoke all on function public.write_preload_invoice_27(bigint,integer,text,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.write_preload_invoice_27(bigint,integer,text,uuid,jsonb,jsonb) to service_role;
