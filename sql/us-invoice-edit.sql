-- Install the expanded scoped U.S. invoice editor before releasing the app.
-- The prior signature, where installed, remains available for the prior app build.
begin;

CREATE OR REPLACE FUNCTION public.hub_edit_us_invoice(p_invoice uuid, p_actor uuid, p_expected timestamp with time zone, p_floor date, p_due date, p_notes text, p_terms text, p_reason text, p_items jsonb, p_original jsonb, p_details jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  invoice accounting_invoices%rowtype;
  new_customer_id uuid;
  new_date date;
  item record;
  product_name text;
  shipping_revision timestamptz;
  shipping jsonb := p_details->'shipping';
  current_items jsonb;
  total numeric;
  paid numeric;
  payment_count bigint;
  reopened boolean;
begin
  select * into invoice from accounting_invoices where id = p_invoice for update;
  if not found or invoice.wave_business_id is distinct from 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
    or invoice.currency = 'EGP' or coalesce(invoice.record_status, 'active') <> 'active'
    or (p_floor is not null and (invoice.invoice_date is null or invoice.invoice_date < p_floor)) then
    raise exception 'This invoice is outside your U.S. invoice edit access.';
  end if;

  perform id from accounting_invoice_items where invoice_id = p_invoice for update;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'description', description, 'quantity', quantity, 'unit_price', unit_price,
    'wave_product_id', wave_product_id, 'wave_product_name', wave_product_name,
    'wave_product_source', wave_product_source, 'sort_order', sort_order
  )), '[]'::jsonb)
  into current_items from accounting_invoice_items where invoice_id = p_invoice;
  if invoice.updated_at is distinct from p_expected or
    not (current_items @> p_original and p_original @> current_items) then
    raise exception 'The invoice changed. Close and reopen the editor before saving.';
  end if;

  reopened := coalesce(invoice.approval_status = 'approved', false);
  if reopened and coalesce(length(trim(p_reason)), 0) = 0 then
    raise exception 'Enter a reason for changing the approved invoice.';
  end if;

  new_date := case when p_details ? 'invoice_date' then (p_details->>'invoice_date')::date else invoice.invoice_date end;
  if p_floor is not null and (new_date is null or new_date < p_floor) then
    raise exception 'The invoice date is outside your invoice history access.';
  end if;

  select coalesce(sum(round(x.quantity * x.unit_price, 2)), 0) into total
  from jsonb_to_recordset(p_items) as x(quantity numeric(14,3), unit_price numeric(14,2));

  -- Use both Wave-imported and Hub payments. Never let an edit hide an overpayment.
  select round(coalesce(invoice.wave_imported_paid, 0) + coalesce(sum(amount), 0), 2), count(*)
    into paid, payment_count from accounting_invoice_payments
    where accounting_invoice_id = p_invoice and voided is not true
      and lower(coalesce(sync_status, '')) not in ('void', 'voided', 'cancelled', 'reversed', 'deleted');
  if total < paid then
    raise exception 'The new invoice total is below the amount already paid.';
  end if;

  new_customer_id := case when p_details ? 'accounting_customer_id' then (p_details->>'accounting_customer_id')::uuid else invoice.accounting_customer_id end;
  if new_customer_id is distinct from invoice.accounting_customer_id then
    if payment_count > 0 or coalesce(invoice.wave_imported_paid, 0) <> 0 then
      raise exception 'This invoice has payments. Remove or reverse them before changing the customer.';
    end if;
    perform 1 from accounting_customers c
      where c.id = new_customer_id
        and (c.wave_business_id = invoice.wave_business_id or nullif(c.wave_business_id, '') is null)
        and (c.business_id is not distinct from invoice.business_id or
          (c.business_id is null and c.wave_business_id = invoice.wave_business_id))
      for share;
    if not found then
      raise exception 'Pick an accounting customer from the U.S. business.' using errcode = '22023';
    end if;
  end if;

  if p_details ? 'shipping_expected' then
    select updated_at into shipping_revision from pl_invoice_terms where invoice_id = p_invoice for update;
    if shipping_revision is distinct from (p_details->>'shipping_expected')::timestamptz then
      raise exception 'The invoice shipping terms changed. Close and reopen the editor before saving.';
    end if;
  end if;

  delete from accounting_invoice_items
  where invoice_id = p_invoice and not exists (
    select 1 from jsonb_to_recordset(p_items) as x(id uuid) where x.id = accounting_invoice_items.id
  );
  for item in
    select value->>'description' as description, existing.id as existing_id, (value->>'id')::uuid as id,
      (value->>'quantity')::numeric(14,3) as quantity,
      (value->>'unit_price')::numeric(14,2) as unit_price, (ordinality - 1)::integer as position,
      value->>'wave_product_id' as product_id,
      value ? 'wave_product_id' and (value->>'wave_product_id') is distinct from existing.wave_product_id as product_changed
    from jsonb_array_elements(p_items) with ordinality
    left join accounting_invoice_items existing on existing.id = (value->>'id')::uuid and existing.invoice_id = p_invoice
  loop
    if item.id is not null and item.existing_id is null then
      raise exception 'Invalid invoice line. Close and reopen the editor before saving.';
    end if;
    product_name := null;
    if item.product_changed and item.product_id is not null then
      select name into product_name from wave_products
        where wave_business_id = invoice.wave_business_id and wave_product_id = item.product_id and is_archived is not true;
      if not found then
        raise exception 'Pick an active Wave product from the U.S. business.' using errcode = '22023';
      end if;
    end if;
    if item.id is null then
      insert into accounting_invoice_items
        (business_id, invoice_id, description, quantity, unit_price, line_total, sort_order, wave_product_id, wave_product_name, wave_product_source)
      values (invoice.business_id, p_invoice, item.description, item.quantity, item.unit_price,
        round(item.quantity * item.unit_price, 2), item.position, item.product_id, product_name,
        case when item.product_id is not null then 'selected' end);
    else
      update accounting_invoice_items set description = item.description, quantity = item.quantity,
        unit_price = item.unit_price, line_total = round(item.quantity * item.unit_price, 2),
        sort_order = item.position,
        wave_product_id = case when item.product_changed then item.product_id else wave_product_id end,
        wave_product_name = case when item.product_changed then product_name else wave_product_name end,
        wave_product_source = case when item.product_changed then (case when item.product_id is not null then 'selected' end) else wave_product_source end
      where id = item.id and invoice_id = p_invoice;
    end if;
  end loop;

  update accounting_invoices set due_date = p_due, notes = p_notes, terms = p_terms,
    accounting_customer_id = new_customer_id, invoice_date = new_date,
    invoice_number = case when p_details ? 'invoice_number' then p_details->>'invoice_number' else invoice.invoice_number end,
    release_number = case when p_details ? 'release_number' then p_details->>'release_number' else invoice.release_number end,
    total_amount = total, amount_paid = paid, balance_due = total - paid,
    payment_status = case when paid <= 0 then 'unpaid' when total = paid then 'paid' else 'partial' end,
    approval_status = case when reopened then 'internal_review' else invoice.approval_status end,
    ready_for_wave = case when reopened then false else invoice.ready_for_wave end,
    wave_sync_status = case when invoice.wave_invoice_id is not null then 'pending_sync' else invoice.wave_sync_status end,
    updated_by = p_actor, updated_at = now()
  where id = p_invoice;

  if shipping is not null then
    insert into pl_invoice_terms (invoice_id, basis, shipping_terms, shipping_cost_estimate, updated_by, updated_at)
    values (p_invoice, case when shipping->>'shipping_terms' = 'EXW' then 'EXW' else 'CNF' end,
      shipping->>'shipping_terms', (shipping->>'shipping_cost_estimate')::numeric, p_actor::text, now())
    on conflict (invoice_id) do update set basis = excluded.basis, shipping_terms = excluded.shipping_terms,
      shipping_cost_estimate = excluded.shipping_cost_estimate,
      embedded_transport = case when excluded.shipping_terms = 'EXW' then null else pl_invoice_terms.embedded_transport end,
      updated_by = excluded.updated_by, updated_at = excluded.updated_at
    where pl_invoice_terms.updated_at is not distinct from shipping_revision;
    if not found then
      raise exception 'The invoice shipping terms changed. Close and reopen the editor before saving.';
    end if;
  end if;

  if p_details ? 'shipping_override' then
    insert into hub_audit_log(actor_id, action, entity, entity_id, details)
    values (p_actor, 'shipping_markup_override', 'accounting_invoice', p_invoice::text, p_details->'shipping_override');
  end if;

  insert into hub_audit_log(actor_id, action, entity, entity_id, details)
  values (p_actor, 'us_invoice_edit', 'accounting_invoice', p_invoice::text,
    jsonb_build_object('reopened', reopened, 'reason', nullif(p_reason, ''),
      'previous_total', invoice.total_amount, 'total', total,
      'previous_details', jsonb_build_object('invoice_number', invoice.invoice_number, 'release_number', invoice.release_number,
        'invoice_date', invoice.invoice_date, 'accounting_customer_id', invoice.accounting_customer_id),
      'details', p_details - 'shipping_expected' - 'shipping_override'));
end;
$function$;

revoke all on function public.hub_edit_us_invoice(uuid, uuid, timestamptz, date, date, text, text, text, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.hub_edit_us_invoice(uuid, uuid, timestamptz, date, date, text, text, text, jsonb, jsonb, jsonb)
  to service_role;

commit;
