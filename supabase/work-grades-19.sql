alter table public.work_difficulty_versions add column owners jsonb not null default '{}'::jsonb
  check (jsonb_typeof(owners)='object' and pg_column_size(owners)<=8192);
grant insert (owners) on public.work_difficulty_versions to service_role;

-- Only the owner of the regular order stage can receive a verified deadline
-- result. Observe a known schedule *before* the deadline. Unresolved, changed,
-- short-notice or missing schedules are never backfilled as failures.
create table public.work_shipping_observations (
  order_id text primary key, owner_id uuid not null,
  scheduled timestamptz not null, due_at timestamptz not null,
  first_seen timestamptz not null, last_seen timestamptz not null,
  reached_at timestamptz, exempt boolean not null default false
);
alter table public.work_shipping_observations enable row level security;
revoke all on public.work_shipping_observations from public,anon,authenticated,service_role;
grant select,insert,update on public.work_shipping_observations to service_role;

create or replace function public.work_shipping_observe_19(p_observed timestamptz,p_rows jsonb)
returns integer language plpgsql security invoker set search_path='' as $observe$
declare
  assigned uuid;
  seen integer;
begin
  if p_observed is null or p_observed>statement_timestamp()+interval '1 minute'
    or p_observed<statement_timestamp()-interval '10 minutes' or jsonb_typeof(p_rows)<>'array' then return 0; end if;
  select u.id into assigned from (select owners->>'order_status' who,created_at from public.work_difficulty_versions
    where created_at<=p_observed order by version desc limit 1) v
    join public.users u on u.id::text=v.who and u.active;
  -- A previous recorded result is final. Exemption stays in place for an order
  -- with no new verifiable opportunity, even if a late transition appears.
  with submitted as (
    select * from jsonb_to_recordset(p_rows) as z(order_id text,scheduled timestamptz,due timestamptz,reached timestamptz,eligible boolean)
  )
  update public.work_shipping_observations o set last_seen=p_observed,
    exempt=case when assigned is distinct from o.owner_id or z.scheduled is distinct from o.scheduled
      or z.due is distinct from o.due_at or exists (
        select 1 from public.work_difficulty_versions v where v.created_at>o.first_seen and v.created_at<=p_observed
          and v.owners->>'order_status' is distinct from o.owner_id::text
      ) then true else o.exempt end,
    reached_at=case when z.reached>=o.first_seen and z.reached<=p_observed and z.scheduled=o.scheduled
      and z.due=o.due_at and assigned=o.owner_id then z.reached end
  from submitted z where z.order_id=o.order_id and not o.exempt and o.reached_at is null and p_observed>o.last_seen;
  get diagnostics seen = row_count;
  if assigned is null then return seen; end if;
  insert into public.work_shipping_observations as o(order_id,owner_id,scheduled,due_at,first_seen,last_seen)
    select z.order_id,assigned,z.scheduled,z.due,p_observed,p_observed
    from jsonb_to_recordset(p_rows) as z(order_id text,scheduled timestamptz,due timestamptz,reached timestamptz,eligible boolean)
    where z.order_id<>'' and z.eligible and z.reached is null and z.due>p_observed
      and z.scheduled-z.due=interval '30 hours'
  on conflict (order_id) do update set owner_id=excluded.owner_id,scheduled=excluded.scheduled,
    due_at=excluded.due_at,first_seen=excluded.first_seen,last_seen=excluded.last_seen,exempt=false
    where o.exempt and o.reached_at is null and o.last_seen<=p_observed;
  return seen;
end;
$observe$;
revoke all on function public.work_shipping_observe_19(timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.work_shipping_observe_19(timestamptz,jsonb) to service_role;

-- Server-only daily aggregates. The caller supplies the authorized reporting scope.
-- Count immutable milestones once. Group repeat mutable actions per person, item and
-- Eastern day. Only the independent review date contributes agreement evidence.
create or replace function public.work_grade_days_19(p_from date,p_to date,p_users uuid[])
returns table(person uuid, day date, kind text, n bigint)
language sql stable security invoker set search_path = ''
as $work19$
with bounds as (
  select coalesce(p_from, '-infinity'::date)::timestamp at time zone 'America/New_York' as lo,
         (p_to + 1)::timestamp at time zone 'America/New_York' as hi
),
-- Read prior lifecycle events before applying the report window. A later
-- revalidation cannot become a first check by moving the range forward.
history as materialized (
  select h.entity_id,h.actor_id,h.at,h.id,h.action,h.details
  from public.hub_audit_log h cross join bounds b
  where h.at < b.hi and h.entity_id <> '' and
    h.action in ('bill_created','bill_updated','bill_validated','bill_auto_validated_payroll',
                 'bill_auto_validated_nextrade','wire_package_signoff_1','wire_package_signoff_2')
),
first_event as (
  select distinct on (h.entity_id,h.action) h.*
  from history h
  where h.action in ('bill_created','bill_validated','wire_package_signoff_1','wire_package_signoff_2')
  order by h.entity_id,h.action,h.at,h.id
),
-- Agreement with the first independent validator, restricted to manually entered
-- fields that were actually present. A revision does not prove who made an error.
manual_checks as (
  select c.actor_id who,v.at stamp,
    case when v.details->>'bill_type_source_was'='manual'
           and nullif(v.details->>'bill_type_was','') is not null and nullif(v.details->>'bill_type','') is not null
      then v.details->>'bill_type_was'=v.details->>'bill_type' end as type_ok,
    case when v.details->>'direction_source_was'='manual'
           and nullif(v.details->>'direction_was','') is not null and nullif(v.details->>'shipment_direction','') is not null
      then v.details->>'direction_was'=v.details->>'shipment_direction' end as direction_ok
  from first_event c join first_event v on c.entity_id=v.entity_id cross join bounds b
  where c.action='bill_created' and v.action='bill_validated' and c.at<v.at and v.at>=b.lo
    and c.actor_id=any(p_users) and v.actor_id<>c.actor_id and c.details->>'from_nextrade_line' is null
    and not exists (select 1 from history r where r.entity_id=c.entity_id and r.at between c.at and v.at
      and r.action in ('bill_updated','bill_auto_validated_payroll','bill_auto_validated_nextrade'))
),
-- First submitted wire version vs first independent second approval. Pending,
-- self-approved and incomplete histories cannot establish first-pass acceptance.
wire_checks as (
  select a.actor_id who,z.at stamp,a.details->>'fingerprint'=z.details->>'fingerprint' as accepted
  from first_event a join first_event z on z.entity_id=a.entity_id cross join bounds b
  where a.action='wire_package_signoff_1' and z.action='wire_package_signoff_2'
    and a.actor_id=any(p_users) and a.at<z.at and z.at>=b.lo and a.actor_id<>z.actor_id
    and nullif(a.details->>'fingerprint','') is not null and nullif(z.details->>'fingerprint','') is not null
),
-- Public ticket work. A completed close has its own credit. The close comment,
-- attachments generated at creation and repeated edits are not new actions.
visible_tickets as materialized (
  select t.* from public.tickets t
  where not coalesce(t.is_private,false) and not coalesce(t.is_confidential,false)
    and t.private_to is null
),
manual as materialized (
  select a.table_name,a.action,a.record_id,a.changed_by who,a.created_at stamp,
    (a.created_at at time zone 'America/New_York')::date d,a.new_values v,a.old_values prev
  from public.audit_log a cross join bounds b
  where a.changed_by=any(p_users) and a.created_at>=b.lo and a.created_at<b.hi
    and a.action in ('create','update') and a.record_id is not null
    and a.table_name in ('tickets','ticket_comments','customers','client_notes','follow_ups','calendar_events','meeting_notes')
),
ticket_activity as (
  select m.who,m.d,t.id
  from manual m join visible_tickets t on t.id=m.record_id
  where m.table_name='tickets' and m.action='update'
    and m.prev is not null and (m.v->>'status') is distinct from 'Closed'
    and exists (select 1 from jsonb_each(m.v) f
      where f.key in ('priority','status','title','description','assigned_to','additional_assignees','due_date')
        and f.value is distinct from m.prev->f.key)
  union
  select m.who,m.d,t.id
  from manual m join public.ticket_comments c on c.id=m.record_id
  join visible_tickets t on t.id=c.ticket_id
  where m.table_name='ticket_comments' and m.action='create' and m.who=c.created_by
    and c.is_system is false and btrim(c.comment_text)<>''
    and c.comment_text not like '🔒 CLOSED by %' and c.comment_text not like '📎 Attached:%'
),
crm_changes as (
  select m.who,m.d,m.record_id as customer from manual m
  where m.table_name='customers' and m.action='update' and m.prev is not null
    and exists (select 1 from jsonb_each(m.v) f
      where f.key in ('name','name_en','name_ar','phone','email','address','notes','city','client_type','industry',
        'lead_source','group_name','tax_id','commercial_reg','payment_terms','preferred_contact','status','assigned_rep',
        'crm_status','last_contact_date','whatsapp','whatsapp_number','pipeline_stage','credit_limit')
        and f.value is distinct from m.prev->f.key)
  union
  select m.who,m.d,n.customer_id from manual m
  join public.client_notes n on n.id=m.record_id and n.created_by=m.who
  where m.table_name='client_notes' and m.action='create' and n.customer_id is not null
    and btrim(n.note_text)<>'' and n.note_text not like '📊 Pipeline stage changed:%'
),
meeting_work as (
  -- Invitations and assigned attendee lists alone do not prove participation.
  select x.who,x.event_id,min(x.stamp) stamp from (
    select e.checked_in_by who,e.id event_id,e.checked_in_at stamp
    from public.calendar_events e where e.checked_in_by=any(p_users) and e.checked_in_at is not null
    union all
    select n.author_id,n.event_id,n.created_at from public.meeting_notes n
    where n.author_id=any(p_users) and btrim(n.note_text)<>''
  ) x join public.calendar_events e on e.id=x.event_id
  where e.event_type='meeting' and e.cancelled_at is null and coalesce(e.status,'') not in ('cancelled','canceled')
    and (x.stamp at time zone 'America/New_York')::date>=e.event_date
  group by x.who,x.event_id
),
extra_work as (
  select distinct m.who,m.d,'ticket_created' as label,t.id from manual m join visible_tickets t on t.id=m.record_id
  where m.table_name='tickets' and m.action='create' and t.created_by=m.who
    and coalesce(t.ticket_number,'') !~ '^REC-[0-9]{8}-A[0-9]+$' and coalesce(t.title,'') not ilike '%AUTO:%'
  union all select a.who,a.d,'ticket_action',a.id from ticket_activity a
  union all select c.who,c.d,'crm_update',c.customer from crm_changes c
  union all
  select m.who,m.d,'crm_followup',m.record_id from manual m
  where m.table_name='follow_ups' and (m.action='create' or (m.action='update' and m.v->>'completed'='true'
    and m.prev->>'completed'='false'))
  group by m.who,m.d,m.record_id,m.action
  union all
  select distinct m.who,m.d,'calendar_entry',m.record_id from manual m
  where m.table_name='calendar_events' and (
    (m.action='create' and m.v->>'created_by'=m.who::text and m.v->>'event_date' is not null
      and (m.v->>'series_id' is null or m.v->>'is_series_master'='true'))
    or (m.action='update' and m.prev is not null and exists (
       select 1 from jsonb_each(m.v) f where f.key in ('event_date','event_time') and f.value is distinct from m.prev->f.key)))
  union all
  select x.who,(x.stamp at time zone 'America/New_York')::date,'meeting_checkin',x.event_id
  from meeting_work x cross join bounds b where x.stamp>=b.lo and x.stamp<b.hi
),
closed as (
  select t.closed_by who,t.closed_at stamp,
    case when t.assigned_to=t.closed_by and t.closed_at>=t.created_at
      and not exists (select 1 from public.audit_log a where a.table_name='tickets'
        and a.action='update' and a.record_id=t.id and a.created_at>t.closed_at
        and ((a.new_values ? 'assigned_to' and a.new_values->'assigned_to' is distinct from a.old_values->'assigned_to')
          or (a.new_values ? 'due_date' and a.new_values->'due_date' is distinct from a.old_values->'due_date')))
      and t.due_date>=(t.created_at at time zone 'America/New_York')::date
      then (t.closed_at at time zone 'America/New_York')::date<=t.due_date end as timely
  from visible_tickets t cross join bounds b
  where t.closed_at>=b.lo and t.closed_at<b.hi and t.closed_by=any(p_users)
    and t.status='Closed' and not coalesce(t.is_private,false) and not coalesce(t.is_confidential,false)
),
-- Allowlist successful human actions. Exclude automated mirrors, draft saves,
-- downloaded reports, silent batch categorization and automatic bank matches.
hub as (
  select h.actor_id who,h.at stamp,h.action,h.entity_id,
    case when h.details#>>'{work_feed,outcome}'='completed'
          and coalesce(h.details->>'auto','false')<>'true'
          and coalesce(h.details->>'matched','')<>'automatically by the Hub'
          and h.action<>'work_feed_corrected'
         then nullif(h.details#>>'{work_feed,task}','') end feed_task,
    h.entity, nullif(h.details->>'invoice_id','') invoice_id,
    case
      when h.action='bill_created' and h.details->>'from_nextrade_line' is null then 'bill_created'
      when h.action='bill_imported_from_file' then 'bill_imported'
      when h.action='bill_validated' then 'bill_validated'
      when h.action='bill_payment_recorded' then 'bill_paid'
      when h.action in ('wire_bill_reviewed','wire_warehouse_bill_confirmed') and h.details->>'bill_id'<>'' then 'bill_reviewed'
      when h.action in ('wire_package_prepared','rtm_wire_plan_created') then 'wire_prepared'
      when h.action='wire_package_signoff_1' then 'wire_signoff_1'
      when h.action='wire_package_signoff_2' then 'wire_signoff_2'
      when h.action='wire_package_sent' and coalesce(h.details->>'matched','')<>'automatically by the Hub'
        and (coalesce(h.details->>'from_bank_feed','false')='false' or h.details->>'matched'='confirmed by a person')
        then 'wire_sent'
      when h.action in ('weight_check_validate_match','weight_check_link_confirmed') then 'warehouse_match'
      when h.action in ('rtm_wire_plan_signed_off','commercial_message_approved','weight_check_accept_discrepancy') then 'approval'
      when h.action='order_deposit_status_set' and h.details->'from' is distinct from h.details->'to' then 'order_update'
      when h.action='order_closed_manually' and h.details->>'written_to_nextrade'='true' then 'order_update'
      when h.action='arrival_reminder_sent' and h.details->>'by_a_person'='true' then 'order_update'
      when h.action='invoice_shipping_terms_set' and h.details->'from' is distinct from h.details->'to' then 'order_update'
      when h.action in ('journal_entry_approved','commercial_message_retry_approved') then 'approval'
      when h.action in ('weight_check_map_saved','weight_check_map_changed','pl_manual_cost_set','pl_line_cost_corrected',
        'pl_line_unit_set','pl_line_release_pounds_set','pl_part_estimate_set','pl_outbound_estimate_set') then 'cost_entered'
      when h.action in ('order_report_archived','order_invoice_review_set','order_deposit_linked',
                        'order_report_unarchived','order_deposit_unlinked','order_override_set','order_override_ended',
                        'pl_warehouse_manual_correction','invoice_release_copied_from_po') then 'order_update'
      when h.action='company_line_categorized' and h.details->>'source'='manual'
        and h.details->>'to'<>'' and h.details->>'to' is distinct from h.details->>'from' then 'category'
      when h.action='bank_classify' and (nullif(h.details->>'classification','') is not null
           or nullif(h.details->>'wave_account_id','') is not null) then 'category'
      when h.action in ('deposit_matched_to_invoice','transfer_paired','rtm_bank_reconciled') then 'bank_match'
      when h.action='cost_entry_saved' and h.details->>'value' is not null then 'cost_entered'
      when h.action in ('company_rule_created','bill_rule_created','price_rule_created') then 'rule_created'
    end label,
    case
      when h.action in ('wire_bill_reviewed','wire_warehouse_bill_confirmed') then h.details->>'bill_id'
      when h.action='order_invoice_review_set' then (h.details-'revision'-'work_feed')::text
      when h.action in ('order_deposit_status_set','invoice_shipping_terms_set') then (h.details->'to')::text
      when h.action in ('order_deposit_linked','order_deposit_unlinked') then h.details->>'bank_transaction_id'
      when h.action in ('order_override_set','order_override_ended','pl_warehouse_manual_correction') then h.details::text
      when h.action='arrival_reminder_sent' then h.details->>'slot'
      when h.action='deposit_matched_to_invoice' then h.details->>'invoice_id'
      when h.action='bill_payment_recorded' then coalesce(h.details->>'bank_transaction_id',h.details->>'payment_id')
      when h.action='commercial_message_approved' then h.details->>'message'
      when h.action in ('weight_check_validate_match','weight_check_accept_discrepancy','weight_check_link_confirmed') then h.details->>'item_key'
    end subitem
  from public.hub_audit_log h cross join bounds b
  where h.actor_id=any(p_users) and h.entity_id<>'' and h.at>=b.lo and h.at<b.hi
    and (h.action not in ('bill_validated','wire_package_signoff_1','wire_package_signoff_2')
         or h.id in (select f.id from first_event f))
),
-- The conventional audit_log, rather than created_by, supplies the identity on
-- shipping records. Ignore invoice children, balance rollups, mirrored daily logs.
classic as (
  select a.changed_by who,a.created_at stamp,a.table_name,a.record_id,
    case
      when a.action='create' and a.table_name in ('shipping_rates') then 'rate_entered'
      when a.action='create' and a.table_name in ('shipping_quotes','customer_quotes','accounting_proformas') then 'quote_entered'
      when a.action='create' and a.table_name in ('invoices','accounting_invoices','open_account_invoices') then 'invoice_created'
      when a.action='create' and a.table_name in ('customers','accounting_customers') then 'customer_created'
      when a.action='create' and a.table_name in ('inventory_shipment_headers','inventory_products','inventory_stock_receipts') then 'inventory'
      when a.action='update' and a.table_name='treasury'
        and nullif(a.new_values->>'matched_bank_txn_id','') is not null
        and a.old_values->>'matched_bank_txn_id' is distinct from a.new_values->>'matched_bank_txn_id'
        and a.new_values->>'linked_invoice_id' is not null then 'bank_match'
      when a.action='update' and a.table_name='shipping_rates'
        and ((a.new_values->>'booked'='true' and a.old_values->>'booked'='false')
          or (a.new_values->>'booking_requested'='true' and a.old_values->>'booking_requested'='false'))
        then 'order_update'
      when a.action='update' and a.table_name='inventory_shipment_headers'
        and a.new_values->>'status'<>a.old_values->>'status' then 'order_update'
    end label
  from public.audit_log a cross join bounds b
  where a.changed_by=any(p_users) and a.created_at>=b.lo and a.created_at<b.hi and a.record_id is not null
    and a.table_name in ('shipping_rates','shipping_quotes','customer_quotes','accounting_proformas','invoices',
        'accounting_invoices','open_account_invoices','customers','accounting_customers','inventory_shipment_headers',
        'treasury','inventory_products','inventory_stock_receipts') and a.action in ('create','update')
),
events as (
  select h.who,(h.stamp at time zone 'America/New_York')::date d,h.label,h.action,h.entity_id,h.subitem,min(h.stamp) stamp
  from hub h where h.label is not null
  group by 1,2,3,4,5,6
),
-- /api/work-feed/activity reads completion metadata on the successful audit
-- action itself. Its existing score label wins over a second credit. A dated
-- feed check-off alone (work_feed_corrected), partial save or inferred task
-- disappearance is not a completion. Never return item details or titles.
feed as (
  select h.who,(h.stamp at time zone 'America/New_York')::date d,
         h.feed_task,h.entity,h.entity_id,
         case when bool_or(h.label is not null or exists (
           select 1 from classic a
           where a.who=h.who and a.label is not null
             and (a.stamp at time zone 'America/New_York')::date=(h.stamp at time zone 'America/New_York')::date and
             (a.record_id::text=h.entity_id or
               (a.label='invoice_created' and a.record_id::text=h.invoice_id))
         )) then 'work_feed_already_counted' else 'work_feed_closed' end label
  from hub h where h.feed_task is not null
  group by 1,2,3,4,5
),
-- Avoid scoring a bulk run as many independent decisions. Adjacent file
-- imports by the same actor or statement locks on the same account form
-- one run when no more than two minutes apart within an Eastern day.
runs as (
  select r.*,lag(stamp) over (partition by who,d,label,group_key order by stamp,item_key) prior_stamp
  from (
    select e.who,e.d,e.label,e.stamp,''::text group_key,e.entity_id item_key
    from events e where e.label='bill_imported'
    union all
    select s.reconciled_by,(s.reconciled_at at time zone 'America/New_York')::date,'statement_reconciled',
      s.reconciled_at,s.account_key::text,s.id::text
    from public.acct_stmt_statements s cross join bounds b
    where s.status='reconciled' and s.reconciled_by=any(p_users) and s.reconciled_at>=b.lo and s.reconciled_at<b.hi
  ) r
),
-- Use distinct approval stamps from authoritative records, folding matching
-- invoice status history and Wave approval events into one credited decision.
approvals as (
  select id,approved_by who,approved_at stamp from public.accounting_invoices
  union all select id,approved_by,approved_at from public.invoices
  union all select id,approved_by,approved_at from public.inv_adjustments
  union all select id,approved_by,approved_at from public.order_reconciliations
  union all select id,approved_by,approved_at from public.warehouse_buckets
  union all select w.hub_record_id,w.attempted_by,w.attempted_at from public.wave_sync_log w
    where w.action='approve' and w.entity_type='invoice' and w.success and not w.dry_run
  union all select a.record_id,a.changed_by,a.created_at from public.audit_log a
    where a.action='update' and a.table_name='accounting_invoices' and a.new_values->>'approval_status'='approved'
      and a.old_values->>'approval_status' is distinct from 'approved' and a.new_values->>'approved_by'=a.changed_by::text
),
combined as (
  select x.who,x.d,x.label from extra_work x
  union all
  select e.who,e.d,e.label from events e where e.label<>'bill_imported'
  union all
  select f.who,f.d,f.label from feed f
  union all
  select r.who,r.d,r.label from runs r where prior_stamp is null or stamp-prior_stamp>interval '2 minutes'
  union all
  select r.who,r.d,case when r.label='bill_imported' then 'bill_files' else 'statement_months' end from runs r
  union all
  select t.who,t.d,t.label from (
    select distinct a.who,(a.stamp at time zone 'America/New_York')::date d,a.label,a.table_name,a.record_id
    from classic a where a.label is not null
  ) t
  union all
  select a.who,(a.stamp at time zone 'America/New_York')::date,'approval'
  from approvals a cross join bounds b
  where a.who=any(p_users) and a.id is not null and a.stamp>=b.lo and a.stamp<b.hi
  group by a.who,a.id,(a.stamp at time zone 'America/New_York')::date
  union all
  select o.owner_id,(o.reached_at at time zone 'America/New_York')::date,
    case when o.reached_at<=o.due_at then 'shipping_timely_pass' else 'shipping_timely_fail' end
  from public.work_shipping_observations o cross join bounds b
  where not o.exempt and o.reached_at>=b.lo and o.reached_at<b.hi and o.owner_id=any(p_users)
  union all
  select c.who,(c.stamp at time zone 'America/New_York')::date,'ticket_closed' from closed c
  union all
  select c.who,(c.stamp at time zone 'America/New_York')::date,case when c.timely then 'timely_pass' else 'timely_fail' end
  from closed c where c.timely is not null
  union all
  select m.who,(m.stamp at time zone 'America/New_York')::date,
         case when coalesce(m.type_ok,true) and coalesce(m.direction_ok,true) then 'accuracy_pass' else 'accuracy_fail' end
  from manual_checks m where m.type_ok is not null or m.direction_ok is not null
  union all
  select w.who,(w.stamp at time zone 'America/New_York')::date,case when w.accepted then 'quality_pass' else 'quality_fail' end
  from wire_checks w
)
select c.who,c.d,c.label,count(*) from combined c
group by c.who,c.d,c.label order by c.who,c.d,c.label
$work19$;

revoke all on function public.work_grade_days_19(date,date,uuid[]) from public,anon,authenticated;
grant execute on function public.work_grade_days_19(date,date,uuid[]) to service_role;
notify pgrst,'reload schema';
