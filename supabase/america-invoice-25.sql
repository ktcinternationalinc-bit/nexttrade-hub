-- Existing releases are read only. Never create, edit or format a release here.
create function public.america_number_25(v text, r text default null) returns bigint
language sql immutable parallel safe set search_path='' as $$
  select case when upper(trim(v)) ~ '^(AMERICA[ #.-]*)?[0-9]{1,12}$'
    then regexp_replace(upper(trim(v)),'^AMERICA[ #.-]*','')::bigint
    when nullif(trim(r),'') is not null and left(trim(v),length(trim(r))+1)=trim(r)||'-'
      and substring(trim(v) from length(trim(r))+2) ~ '^[0-9]{1,12}$'
    then substring(trim(v) from length(trim(r))+2)::bigint end
$$;
create index warehouse_ref_by_release_25 on public.warehouse_reference_index_24 (release);
create index warehouse_america_number_25 on public.warehouse_reference_index_24 (public.america_number_25(america_reference,release));
-- Only the new numeric sequence is constrained. Historic conflicts are never renumbered.
create unique index accounting_america_new_25 on public.accounting_invoices (public.america_number_25(invoice_number,null))
 where wave_business_id='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
   and coalesce(currency,'')<>'EGP' and upper(trim(invoice_number)) like 'AMERICA%'
   and public.america_number_25(invoice_number,null)>=1884;

create function public.invoice_reference_lookup_25(p_release text,p_invoice uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  w public.warehouse_reference_index_24%rowtype;
  hit integer; num bigint;
begin
  select count(*) into hit from public.warehouse_reference_index_24
    where release=p_release and stage<>'cancelled';
  if hit>1 then return jsonb_build_object('conflict','Multiple Warehouse orders match. Please check the America reference.'); end if;
  select * into w from public.warehouse_reference_index_24 where release=p_release and stage<>'cancelled';
  num:=public.america_number_25(w.america_reference,w.release);
  if num is null or num<1 then return jsonb_build_object('empty',true); end if;
  if exists(select from public.warehouse_reference_index_24 where order_id<>w.order_id and
     public.america_number_25(america_reference,release)=num) then
    return jsonb_build_object('conflict','More than one order uses this historical America number. Check the order before invoicing.');
  end if;
  if exists(select from public.accounting_invoices i where i.id is distinct from p_invoice
    and i.wave_business_id='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
    and coalesce(i.currency,'')<>'EGP' and upper(trim(i.invoice_number)) like 'AMERICA%'
    and public.america_number_25(i.invoice_number,null)=num)
  then return jsonb_build_object('conflict','AMERICA '||num||' is already on an invoice. Open that invoice to review it.'); end if;
  return jsonb_build_object('invoice_number','AMERICA '||num,'warehouse_reference',w.america_reference,
    'release_number',w.release,'observed_at',w.observed_at);
end $$;
revoke all on function public.invoice_reference_lookup_25(text,uuid) from public,anon,authenticated;
grant execute on function public.invoice_reference_lookup_25(text,uuid) to service_role;

-- Update one cached record on an authenticated on-demand refresh. Never write to the Warehouse.
create function public.refresh_america_ref_25(p_id bigint,p_release text,p_stage text,p_ref text,p_seen timestamptz)
returns void language sql security invoker set search_path='' as $$
  insert into public.warehouse_reference_index_24 as r(order_id,release,stage,america_reference,observed_at)
    select p_id,p_release,p_stage,p_ref,p_seen where p_id>0 and p_seen between now()-interval '2 minutes' and now()+interval '2 minutes'
  on conflict(order_id) do update set release=excluded.release,stage=excluded.stage,
    america_reference=excluded.america_reference,observed_at=excluded.observed_at
    where r.observed_at < excluded.observed_at
$$;
grant insert,update on public.warehouse_reference_index_24 to service_role;
revoke all on function public.refresh_america_ref_25(bigint,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.refresh_america_ref_25(bigint,text,text,text,timestamptz) to service_role;

-- Guard direct saves too, independent of what was shown in the editor.
create function public.guard_america_invoice_25() returns trigger
language plpgsql security definer set search_path='' as $$
declare num bigint; expected jsonb; required_num bigint; order_key text; prior_key text;
begin
  if new.wave_business_id is distinct from 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
    or new.currency='EGP' then return new; end if;
  if upper(trim(new.invoice_number)) like 'AMERICA%' then num:=public.america_number_25(new.invoice_number,null); end if;
  -- Wave imports carry the order in the PO field. Read it only when there is
  -- no explicit release. Never copy it into the release column.
  order_key:=coalesce(nullif(btrim(new.release_number),''),
    case when new.source='wave_import' and nullif(btrim(new.wave_invoice_id),'') is not null
      then nullif(btrim(new.po_so_number),'') end);
  if tg_op='UPDATE' and old.invoice_number is not distinct from new.invoice_number then
    prior_key:=coalesce(nullif(btrim(old.release_number),''),
      case when old.source='wave_import' and nullif(btrim(old.wave_invoice_id),'') is not null
        then nullif(btrim(old.po_so_number),'') end);
    if prior_key is not distinct from order_key then return new; end if;
  end if;
  select public.america_number_25(america_reference,release) into required_num
    from public.warehouse_reference_index_24 where release=order_key and stage<>'cancelled'
      and public.america_number_25(america_reference,release)>=1884 limit 1;
  if num is null and required_num is null then return new; end if;
  if num<1884 and required_num is null then
    -- Older invoice collisions do not block a move between ordinary orders.
    if tg_op='UPDATE' and old.invoice_number is not distinct from new.invoice_number then return new; end if;
    if exists (select from public.accounting_invoices i where i.id is distinct from new.id
      and i.wave_business_id=new.wave_business_id and coalesce(i.currency,'')<>'EGP' and upper(trim(i.invoice_number)) like 'AMERICA%'
      and public.america_number_25(i.invoice_number,null)=num)
      then raise exception 'AMERICA % is already on an invoice.',num; end if;
    return new;
  end if;
  expected:=public.invoice_reference_lookup_25(order_key,new.id);
  if expected ? 'conflict' then raise exception '%',expected->>'conflict'; end if;
  if expected->>'invoice_number' is null then
    raise exception 'This America number is not confirmed by Warehouse. Check the order before saving the invoice.';
  end if;
  if tg_op='INSERT' and nullif(trim(new.invoice_number),'') is null and nullif(new.wave_invoice_id,'') is null then
    new.invoice_number:=expected->>'invoice_number';
  elsif trim(new.invoice_number) is distinct from (expected->>'invoice_number') then
    raise exception 'This Warehouse order requires invoice number %.',expected->>'invoice_number';
  end if;
  return new;
end $$;
revoke all on function public.guard_america_invoice_25() from public,anon,authenticated;
create trigger guard_america_invoice_25 before insert or update of invoice_number,release_number,po_so_number on public.accounting_invoices
  for each row execute function public.guard_america_invoice_25();
