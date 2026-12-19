-- v55.83-AHX: Preload invoices. Direct Confirm, change history, optional Ask Max.
-- The WHOLE install in ONE transaction: installed together or not at all.
-- Built from the three tested files, in this order, with nothing added:
--   1. sql/preload-direct-confirmation.sql
--   2. sql/invoice-change-history.sql
--   3. sql/preload-ask-max.sql
-- Adds two tables and their guards. No existing row is changed and nothing is deleted.
-- For the LIVE release use the two step files instead (same statements, split so the Hub never stops):
--   sql/v55-83-AHX-release-step1-before-code.sql, then the code, then sql/v55-83-AHX-release-step2-after-code.sql.
-- Safe to run again.

begin;

-- ===== Part 1 of 3: sql/preload-direct-confirmation.sql =====
-- Apply after supabase/preload-invoice-27.sql. Safe to reapply.
-- The Hub route verifies write/approval access, validates the Warehouse order
-- and passes the selected revision's full sanitized header and lines. Only the
-- service role may call this routine. No existing invoice or draft is rewritten
-- during installation. Rows left in 'review' work like drafts on their next edit.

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

-- ===== Part 2 of 3: sql/invoice-change-history.sql =====
-- Install after sql/preload-direct-confirmation.sql. Reapplying changes no data.
-- Only the invoice history reader can expose these versions to the app. The
-- ordinary Hub audit feed does not inherit access to line items or costs.

create or replace function public.preload_history_created_1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.preload_invoice_history_1(order_id,revision,actor_name,at,action,details)
    values(new.order_id,new.revision,'Warehouse',new.created_at,'preload_invoice_created',
      jsonb_build_object('warehouse_order_id',new.order_id,'invoice_number',new.invoice_number,
        'release_number',new.release_number,'status',new.status,'revision',new.revision,
        'transaction_id',pg_current_xact_id()::text,'actor_source','warehouse',
        'before','{}'::jsonb,'after',jsonb_build_object('status',new.status,'revision',new.revision,
          'header',new.header,'items',new.items)));
  return null;
end $$;
revoke all on function public.preload_history_created_1() from public,anon,authenticated,service_role;
drop trigger if exists preload_history_created_1 on public.preload_invoice_drafts_27;
create trigger preload_history_created_1 after insert on public.preload_invoice_drafts_27
  for each row when (new.status='draft' and new.revision=1)
  execute function public.preload_history_created_1();

create or replace function public.invoice_change_history_1()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  us constant text:='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
  prior jsonb:=case when tg_op<>'INSERT' then to_jsonb(old) end;
  current_row jsonb:=case when tg_op<>'DELETE' then to_jsonb(new) end;
  op text:=lower(tg_op);
  kind text; keys text[]; old_values jsonb; new_values jsonb; context jsonb;
  invoice uuid; warehouse_order bigint; number_text text; release_text text;
  profile uuid; actor_label text; candidate text; auth_id uuid; attribution text;
  tx xid8:=pg_current_xact_id();
  parent_written boolean; parent_editor text;
begin
  if tg_table_name='accounting_invoices' then
    kind:='invoice';
    -- Do not include fields from another business on either side of a change.
    if prior->>'wave_business_id' is distinct from us or prior->>'currency'='EGP' then prior:=null; end if;
    if current_row->>'wave_business_id' is distinct from us or current_row->>'currency'='EGP' then current_row:=null; end if;
    if prior is null and current_row is null then return null; end if;
    if prior is null then op:='insert'; elsif current_row is null then op:='delete'; end if;
    keys:=array['invoice_number','release_number','po_so_number','invoice_date','due_date','accounting_customer_id',
      'currency','notes','terms','total_amount','amount_paid','balance_due','payment_status','approval_status','record_status'];
    context:=coalesce(current_row,prior);
    invoice:=(context->>'id')::uuid;
    number_text:=context->>'invoice_number'; release_text:=context->>'release_number';
  elsif tg_table_name='pl_release_part_estimates' then
    kind:='invoice_cost';
    keys:=array['part','amount','note'];
    context:=coalesce(current_row,prior);
    -- A release may have no Preload order. A collapsed key can also be
    -- ambiguous, in which case never copy costs to a guessed invoice.
    if op='update' and prior->>'release_key' is distinct from current_row->>'release_key' then prior:=null; op:='insert'; end if;
    select d.order_id,d.invoice_id,d.invoice_number,d.release_number
      into warehouse_order,invoice,number_text,release_text
      from (select p.*,count(*) over () as matches from public.preload_invoice_drafts_27 p
        where replace(p.release_number,'-','')=context->>'release_key') d where d.matches=1;
    if not found then return null; end if;
  elsif tg_table_name in ('accounting_invoice_items','pl_invoice_terms') then
    if tg_table_name='accounting_invoice_items' then
      kind:='invoice_item';
      keys:=array['description','quantity','unit_price','line_total','sku','product_ref','sort_order'];
    else
      kind:='invoice_terms';
      keys:=array['basis','embedded_transport','shipping_terms','shipping_cost_estimate',
                  'customer_does_trucking','customer_does_freight'];
    end if;
    context:=coalesce(current_row,prior);
    invoice:=(context->>'invoice_id')::uuid;
    -- A moved row must never expose its prior invoice to the new invoice's reader.
    if op='update' and prior->>'invoice_id' is distinct from current_row->>'invoice_id' then prior:=null; op:='insert'; end if;
    select i.invoice_number,i.release_number,i.xmin=tx::xid,i.updated_by::text
      into number_text,release_text,parent_written,parent_editor
      from public.accounting_invoices i where i.id=invoice and i.wave_business_id=us and i.currency is distinct from 'EGP';
    if not found then
      -- Child triggers are deferred. A header removed by this same transaction
      -- is known to be in scope only if its US delete event was recorded.
      if op<>'delete' then return null; end if;
      select h.details->>'invoice_number',h.details->>'release_number'
        into number_text,release_text from public.preload_invoice_history_1 h
        where h.invoice_id=invoice and h.action='invoice_delete' and h.xmin=tx::xid limit 1;
      if not found then return null; end if;
    end if;
  else
    return null;
  end if;

  -- The direct writer reserves the new invoice ID on its draft before writing
  -- header, items and terms. That one confirmation already includes every line.
  if op='insert' and kind<>'invoice_cost' and exists (
      select from public.preload_invoice_drafts_27 d where d.invoice_id=invoice and d.status='confirmed' and d.xmin=tx::xid
  ) then return null; end if;

  select coalesce(jsonb_object_agg(k,v),'{}') into old_values
    from jsonb_each(prior) as e(k,v) where k=any(keys);
  select coalesce(jsonb_object_agg(k,v),'{}') into new_values
    from jsonb_each(current_row) as e(k,v) where k=any(keys);
  if old_values=new_values then return null; end if;
  if op='update' and kind<>'invoice_cost' then
    -- Keep the position as context even when just a description or price changes.
    select coalesce(jsonb_object_agg(k,v),'{}') into old_values
      from jsonb_each(old_values) as e(k,v) where k='sort_order' or v is distinct from (new_values->k);
    select coalesce(jsonb_object_agg(k,v),'{}') into new_values
      from jsonb_each(new_values) as e(k,v) where old_values ? k;
  end if;

  -- An authenticated browser supplies no trusted actor columns. Resolve its
  -- sign-in using the same one-to-one profile map as the verified Hub routes.
  auth_id:=auth.uid();
  if auth_id is not null then
    if to_regprocedure('public.bank_visibility_identity_map()') is not null then
      select m.profile_id,m.name into profile,actor_label
        from public.bank_visibility_identity_map() m where m.auth_user_id=auth_id;
      attribution:='verified_user';
    end if;
  elsif current_setting('role',true)='service_role' or session_user='service_role' then
    -- Only server writes can identify the actor from an application column.
    -- Never assign a child edit to the last editor of an older header.
    if kind='invoice_item' and parent_written then
      candidate:=parent_editor;
      attribution:='same_transaction_invoice';
    elsif op<>'delete' and kind<>'invoice_item' then
      if op='insert' then
        candidate:=coalesce(current_row->>'updated_by',current_row->>'created_by');
      elsif kind='invoice' and current_row->>'record_status' in ('void','cancelled','archived')
         and current_row->>'record_status' is distinct from prior->>'record_status' then
        candidate:=current_row->>'archived_by';
      elsif current_row->>'updated_by' is distinct from prior->>'updated_by'
         or current_row->>'updated_at' is distinct from prior->>'updated_at'
         or current_row->>'approval_status' is distinct from prior->>'approval_status'
         or current_row->>'approved_at' is distinct from prior->>'approved_at' then
        candidate:=current_row->>'updated_by';
      end if;
      attribution:='service_record';
    end if;
    if candidate is not null then
      select u.id,u.name into profile,actor_label from public.users u
        where u.id::text=candidate and u.active is true;
    end if;
  end if;
  if profile is null then attribution:='unknown'; end if;

  insert into public.preload_invoice_history_1(order_id,invoice_id,actor_id,actor_name,action,details)
    values(warehouse_order,invoice,profile,actor_label,kind||'_'||op,
      jsonb_build_object('invoice_number',number_text,'release_number',release_text,
        'transaction_id',tx::text,'actor_source',attribution,'before',old_values,'after',new_values)
      || case when kind='invoice_item' then jsonb_build_object('item_id',context->'id','line',context->'sort_order')
              else '{}'::jsonb end);
  return null;
end $$;
revoke all on function public.invoice_change_history_1() from public,anon,authenticated,service_role;

drop trigger if exists invoice_change_history_1 on public.accounting_invoices;
create trigger invoice_change_history_1 after insert or update or delete on public.accounting_invoices
  for each row execute function public.invoice_change_history_1();

-- The scoped editor writes lines before updating the header. Wait until the
-- transaction is complete so even line-only edits use the current actor.
drop trigger if exists invoice_item_change_history_1 on public.accounting_invoice_items;
create constraint trigger invoice_item_change_history_1 after insert or update or delete on public.accounting_invoice_items
  deferrable initially deferred for each row execute function public.invoice_change_history_1();

drop trigger if exists invoice_terms_change_history_1 on public.pl_invoice_terms;
create constraint trigger invoice_terms_change_history_1 after insert or update or delete on public.pl_invoice_terms
  deferrable initially deferred for each row execute function public.invoice_change_history_1();

drop trigger if exists invoice_cost_change_history_1 on public.pl_release_part_estimates;
create trigger invoice_cost_change_history_1 after insert or update or delete on public.pl_release_part_estimates
  for each row execute function public.invoice_change_history_1();

-- ===== Part 3 of 3: sql/preload-ask-max.sql =====
-- Ask Max: an optional second look at a Preload draft invoice.
--
-- Add-only. One new table and its guard. No existing table, function or trigger is changed.
-- Confirming an invoice never reads this table: the question is advice, not a gate.
-- Only the Hub server (service_role) reads and writes it. Browsers have no access.
-- Nothing is ever deleted: a question is answered once, or closed, and stays on file.
-- Safe to run more than once.


create table if not exists public.preload_invoice_asks_1 (
  id bigint generated always as identity primary key,
  order_id bigint not null check (order_id > 0),
  revision integer not null check (revision >= 1),
  asked_by uuid not null,
  asked_by_name text,
  asked_at timestamptz not null default now(),
  note text check (note is null or char_length(note) <= 500),
  answer text check (answer in ('looks_good','changes')),
  answer_note text check (answer_note is null or char_length(answer_note) <= 1000),
  answered_revision integer check (answered_revision is null or answered_revision >= 1),
  answered_by uuid,
  answered_by_name text,
  answered_at timestamptz,
  closed_at timestamptz,
  closed_reason text check (closed_reason in ('confirmed','superseded')),
  constraint preload_invoice_asks_1_answer_whole check (
    (answer is null) = (answered_at is null) and (answer is null) = (answered_by is null)
    and (answer is null) = (answered_revision is null) and (answer is not null or answer_note is null)),
  constraint preload_invoice_asks_1_changes_say_what check (
    answer is distinct from 'changes' or char_length(btrim(coalesce(answer_note,''))) >= 3),
  constraint preload_invoice_asks_1_close_whole check ((closed_at is null) = (closed_reason is null))
);

-- One question at a time per draft: a new one replaces (closes) the open one.
create unique index if not exists preload_invoice_asks_1_one_open
  on public.preload_invoice_asks_1(order_id) where answer is null and closed_at is null;
create index if not exists preload_invoice_asks_1_by_order
  on public.preload_invoice_asks_1(order_id, id desc);

create or replace function public.preload_invoice_ask_guard_1() returns trigger
language plpgsql set search_path = public, pg_temp as $fn$
begin
  if tg_op = 'DELETE' then
    raise exception 'Ask Max records are kept. Nothing is deleted.';
  end if;
  if new.id is distinct from old.id or new.order_id is distinct from old.order_id
     or new.revision is distinct from old.revision or new.asked_by is distinct from old.asked_by
     or new.asked_by_name is distinct from old.asked_by_name or new.asked_at is distinct from old.asked_at
     or new.note is distinct from old.note then
    raise exception 'The question of an Ask Max record cannot be changed.';
  end if;
  if old.answer is not null and (new.answer is distinct from old.answer
     or new.answer_note is distinct from old.answer_note
     or new.answered_revision is distinct from old.answered_revision
     or new.answered_by is distinct from old.answered_by
     or new.answered_by_name is distinct from old.answered_by_name
     or new.answered_at is distinct from old.answered_at) then
    raise exception 'This Ask Max record is already answered.';
  end if;
  if old.closed_at is not null and (new.closed_at is distinct from old.closed_at
     or new.closed_reason is distinct from old.closed_reason) then
    raise exception 'This Ask Max record is already closed.';
  end if;
  if old.closed_at is not null and old.answer is null and new.answer is not null then
    raise exception 'This Ask Max record is closed.';
  end if;
  return new;
end
$fn$;

drop trigger if exists preload_invoice_ask_guard_1 on public.preload_invoice_asks_1;
create trigger preload_invoice_ask_guard_1
  before update or delete on public.preload_invoice_asks_1
  for each row execute function public.preload_invoice_ask_guard_1();

alter table public.preload_invoice_asks_1 enable row level security;
revoke all on public.preload_invoice_asks_1 from public, anon, authenticated, service_role;
grant select, insert, update on public.preload_invoice_asks_1 to service_role;
revoke all on function public.preload_invoice_ask_guard_1() from public, anon, authenticated, service_role;
notify pgrst, 'reload schema';

commit;
