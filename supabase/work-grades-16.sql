-- Server-only daily aggregates. The caller supplies the authorized reporting scope.
-- Count immutable milestones once. Group repeat mutable actions per person, item and
-- Eastern day. Only the independent review date contributes agreement evidence.
create or replace function public.work_grade_days_16(p_from date,p_to date,p_users uuid[])
returns table(person uuid, day date, kind text, n bigint)
language sql stable security invoker set search_path = ''
as $work16$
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
closed as (
  select t.closed_by who,t.closed_at stamp,
    case when t.assigned_to=t.closed_by and t.due_date>=(t.created_at at time zone 'America/New_York')::date
      then (t.closed_at at time zone 'America/New_York')::date<=t.due_date end as timely
  from public.tickets t cross join bounds b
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
      when h.action in ('rtm_wire_plan_signed_off','commercial_message_approved','weight_check_validate_match',
                        'weight_check_accept_discrepancy','weight_check_link_confirmed') then 'approval'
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
$work16$;

revoke all on function public.work_grade_days_16(date,date,uuid[]) from public,anon,authenticated;
grant execute on function public.work_grade_days_16(date,date,uuid[]) to service_role;
notify pgrst,'reload schema';
