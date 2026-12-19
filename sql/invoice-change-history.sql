-- Install after sql/preload-direct-confirmation.sql. Reapplying changes no data.
-- Only the invoice history reader can expose these versions to the app. The
-- ordinary Hub audit feed does not inherit access to line items or costs.
begin;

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

commit;
