-- Keep v20 available for immediate application rollback. This is a read-only
-- projection. It never changes ticket ownership, permissions or approval routing.
create or replace function public.work_grade_days_21(p_from date,p_to date,p_users uuid[])
returns table(person uuid, day date, kind text, n bigint)
language sql stable security invoker set search_path = ''
as $work21$
with bounds as (
  select date '2026-12-15' as launch,
         (statement_timestamp() at time zone 'America/New_York')::date as today
),
visible as materialized (
  select t.id,t.created_at,t.status,t.due_date,t.closed_at,t.closed_by
  from public.tickets t
  where t.is_private is not true and t.is_confidential is not true and t.private_to is null
),
-- The audit contains a full prior row and the changed fields. A bulk close
-- may supply only status. Reopening may leave an old closed_at on the ticket.
edits as materialized (
  select a.record_id as ticket,a.changed_by as actor,a.created_at as stamp,
         (a.created_at at time zone 'America/New_York')::date as et,
         a.old_values->>'status' as before_status,a.new_values->>'status' as after_status,
         case when a.old_values->>'due_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           then (a.old_values->>'due_date')::date end as prior_due,
         a.new_values ? 'due_date' and a.new_values->'due_date' is distinct from a.old_values->'due_date' as moved,
         a.new_values ? 'status' and a.new_values->'status' is distinct from a.old_values->'status' as transitioned,
         coalesce(a.old_values->>'is_private','false')='false'
           and coalesce(a.old_values->>'is_confidential','false')='false'
           and a.old_values->>'private_to' is null as was_public
  from public.audit_log a join visible t on t.id=a.record_id
  where a.table_name='tickets' and a.action='update' and a.created_at>=t.created_at
    and a.old_values ? 'status' and (a.new_values ? 'status' or a.new_values ? 'due_date'
      or a.new_values ? 'is_private' or a.new_values ? 'is_confidential' or a.new_values ? 'private_to')
),
-- Allow one closure per ticket, actor and day, including audited bulk closure.
-- Use an authoritative stamp only when there is no corresponding audit event.
closures as (
  select e.ticket,e.actor,e.et from edits e
  where e.was_public and e.transitioned and e.after_status='Closed' and e.actor=any(p_users)
  union
  select t.id,t.closed_by,(t.closed_at at time zone 'America/New_York')::date
  from visible t where t.status='Closed' and t.closed_by=any(p_users) and t.closed_at>=t.created_at
    and not exists (select 1 from edits e where e.ticket=t.id and e.transitioned
      and e.after_status='Closed' and e.stamp>=t.closed_at-interval '2 minutes')
),
-- First expired deadline wins. Moving a date before it expires is fine.
-- A later extension cannot erase a miss or score the same ticket twice.
dates as (
  select t.id as ticket,t.due_date as due from visible t
  union all
  select e.ticket,e.prior_due from edits e where e.moved and e.prior_due<e.et
),
deadlines as (
  select d.ticket,min(d.due) as due from dates d join visible t on t.id=d.ticket
  cross join bounds b
  where d.due>=(t.created_at at time zone 'America/New_York')::date and d.due<b.today
  group by d.ticket
),
-- Reconstruct the state at end of the due day. The first subsequent edit's
-- previous state preserves a miss when the ticket closes or reopens later.
at_deadline as (
  select d.ticket,d.due,t.created_at,t.closed_at,
         case when later.stamp is not null then later.before_status else t.status end as state,
         prior.after_status as verified_state,prior.et as transition_day
  from deadlines d join visible t on t.id=d.ticket cross join bounds b
  left join lateral (
    select e.* from edits e where e.ticket=t.id and e.et>d.due order by e.stamp limit 1
  ) later on true
  left join lateral (
    select e.* from edits e where e.ticket=t.id and e.transitioned and e.et<=d.due
    order by e.stamp desc limit 1
  ) prior on true
  where d.due>=b.launch and d.due>=coalesce(p_from,b.launch) and d.due<=p_to
    and (later.stamp is null or (later.was_public and later.prior_due=d.due))
),
outcomes as (
  select a.due,
    case
      when a.state='Closed' and a.verified_state='Closed' and a.transition_day>=b.launch then 'team_timely_pass'
      when a.state='Closed' and a.verified_state is null and a.closed_at>=a.created_at
        and (a.closed_at at time zone 'America/New_York')::date>=b.launch
        then case when (a.closed_at at time zone 'America/New_York')::date<=a.due
          then 'team_timely_pass' else 'team_timely_fail' end
      when a.state in ('New','Acknowledged','In Progress','Blocked','On Hold','Review','Reopened')
        and a.verified_state is distinct from 'Closed'
        and (a.closed_at is null or a.verified_state is not null or
          (a.closed_at at time zone 'America/New_York')::date>a.due) then 'team_timely_fail'
    end as result
  from at_deadline a cross join bounds b
),
shared as (
  select o.due,o.result,count(*) as events from outcomes o where o.result is not null group by 1,2
),
meetings as (
  select e.id,e.event_date,e.checked_in_by,e.checked_in_at from public.calendar_events e
  where e.event_type='meeting' and e.cancelled_at is null
    and lower(coalesce(e.status,'')) not in ('cancelled','canceled','postponed')
    and lower(coalesce(e.event_status,'')) not in ('cancelled','canceled','postponed')
),
-- The owner can appear in both the original calendar field and the new log.
-- Collapse by person and occurrence before filtering the report range.
attendance as (
  select m.id,x.person,min((x.stamp at time zone 'America/New_York')::date) as d
  from meetings m join (
    select event_id,person,checked_at as stamp from public.meeting_checkins_21
    union all select id,checked_in_by,checked_in_at from meetings
  ) x on x.event_id=m.id
  where x.person=any(p_users) and x.stamp<=statement_timestamp()
    and (x.stamp at time zone 'America/New_York')::date>=m.event_date
  group by m.id,x.person
),
notes as (
  select m.id,n.author_id,min((n.created_at at time zone 'America/New_York')::date) as d
  from public.meeting_notes n join meetings m on m.id=n.event_id
  where n.author_id=any(p_users) and btrim(n.note_text)<>'' and n.created_at<=statement_timestamp()
    and (n.created_at at time zone 'America/New_York')::date>=m.event_date
    and not exists(select 1 from attendance a where a.id=m.id and a.person=n.author_id)
  group by m.id,n.author_id
),
sales as materialized (
  select a.table_name as tbl,a.record_id as item,a.changed_by as actor,a.created_at as stamp,
         (a.created_at at time zone 'America/New_York')::date as d,a.action,a.new_values as v,a.old_values as prev
  from public.audit_log a cross join bounds b
  where a.table_name in ('accounting_proformas','accounting_invoices','shipping_rates','shipping_quotes','customer_quotes')
    and a.action in ('create','update','bulk_import') and a.changed_by is not null
    and a.created_at>=b.launch::timestamp at time zone 'America/New_York'
),
conversions as (
  select s.item as pi,i.id as invoice,s.actor,s.stamp from sales s
  join public.accounting_invoices i on i.id::text=s.v->>'converted_invoice_id' and i.created_by=s.actor
  where s.tbl='accounting_proformas' and s.action='update' and s.item is not null
    and s.prev->>'converted_invoice_id' is null and s.v->>'status'='converted'
    and s.v->>'updated_by'=s.actor::text
),
integrations as (
  select distinct on (l.pi,l.invoice) l.* from (
    select pi,invoice,actor,stamp from conversions
    union all
    select proforma_id,invoice_id,linked_by,linked_at from public.accounting_proforma_invoice_links
    where removed_at is null and linked_by is not null and linked_at is not null
  ) l order by l.pi,l.invoice,l.stamp,l.actor
),
edits_sales as (
  select distinct s.actor,s.d,s.tbl,s.item,case when s.tbl='shipping_rates' then 'rate_update'
    when s.tbl='accounting_proformas' then 'proforma_update' else 'quote_update' end as label
  from sales s where s.action='update' and s.item is not null and s.tbl<>'accounting_invoices'
    and s.v->>'converted_invoice_id' is null
    and exists (select 1 from jsonb_each(s.v) f where s.prev ? f.key and f.value is distinct from s.prev->f.key
      and f.key=any(case s.tbl
        when 'shipping_rates' then array['rate_amount','rate_currency','currency','vendor_name','shipping_line',
          'origin','destination','transport_mode','rate_type','container_type','transit_days','free_days',
          'port_fees','thc_fees','documentation_fees','customs_fees','other_fees','effective_date',
          'expiry_date','port_of_loading','port_of_discharge']
        when 'accounting_proformas' then array['proforma_number','accounting_customer_id','proforma_date',
          'valid_until','notes','terms','total_amount']
        else array['quote_number','quote_date','date','customer_name','customer_email','client_name','client_email',
          'origin','destination','port_of_loading','port_of_discharge','container_type','shipping_rate_id',
          'shipping_cost','shipping_vendor','shipping_line','trucking_cost','trucking_vendor','customs_cost',
          'client_shipping_fee','client_trucking_fee','client_customs_fee','client_service_fee','client_total',
          'status','valid_until','line_items','validity_days','notes','currency'] end))
),
added as (
  select a.person as who,a.d,'meeting_checkin' as label from attendance a
  union all select n.author_id,n.d,'meeting_note' from notes n
  union all select actor,d,label from edits_sales
  union all select distinct_pi.actor,distinct_pi.d,'proforma_created' from (
    select distinct s.actor,s.d,s.item from sales s where s.tbl='accounting_proformas'
      and s.action='create' and s.item is not null and s.v->>'created_by'=s.actor::text
      and coalesce(s.v->>'source','hub')='hub'
  ) distinct_pi
  union all select actor,(stamp at time zone 'America/New_York')::date,'proforma_linked' from integrations
  union all select s.actor,s.d,'rate_import' from sales s where s.tbl='shipping_rates'
    and s.action='bulk_import' and s.v->>'source'='shipping-rate-import'
    and (s.v->>'added' ~ '^[1-9][0-9]*$' or s.v->>'updated' ~ '^[1-9][0-9]*$')
  union all select h.actor_id,(h.at at time zone 'America/New_York')::date,'rate_entered'
    from public.hub_audit_log h where h.entity='assistant' and h.action='assistant_action'
      and h.entity_id='create_rate' and h.details->>'at'='yes'
  union all select h.actor_id,(h.at at time zone 'America/New_York')::date,'ticket_created'
    from public.hub_audit_log h join public.tickets t on t.ticket_number=h.details->>'record' and t.created_by=h.actor_id
    join visible v on v.id=t.id
    where h.entity='assistant' and h.action='assistant_action' and h.entity_id='create_ticket' and h.details->>'at'='yes'
      and not exists (select 1 from public.audit_log a where a.table_name='tickets' and a.action='create' and a.record_id=t.id)
    group by h.actor_id,(h.at at time zone 'America/New_York')::date,t.id
),
-- V20 recorded each pro forma as a quote and each PI conversion as an
-- ordinary invoice. Remove only the matching source counts before regrouping.
replaced as (
  select distinct s.actor,s.d,s.item,'quote_entered' as label from sales s
    where s.tbl='accounting_proformas' and s.action='create' and s.item is not null
  union all
  select distinct s.actor,s.d,s.item,'invoice_created' from sales s
    join conversions c on c.invoice=s.item and c.actor=s.actor
    where s.tbl='accounting_invoices' and s.action='create'
),
counts as (
select v.person,v.day,v.kind,v.n from public.work_grade_days_20(p_from,p_to,p_users) v cross join bounds b
where v.day<b.launch or v.kind not in ('ticket_closed','timely_pass','timely_fail','meeting_checkin')
union all
select a.who,a.d,a.label,count(*) from added a cross join bounds b
where a.who=any(p_users) and a.d>=b.launch and a.d>=coalesce(p_from,b.launch) and a.d<=p_to
group by a.who,a.d,a.label
union all
select r.actor,r.d,r.label,-count(*) from replaced r
where r.actor=any(p_users) and r.d>=coalesce(p_from,r.d) and r.d<=p_to
group by r.actor,r.d,r.label
union all
select c.actor,c.et,'ticket_closed',count(*) from closures c cross join bounds b
where c.et>=b.launch and c.et>=coalesce(p_from,b.launch) and c.et<=p_to
group by c.actor,c.et
union all
select u.id,s.due,s.result,s.events from shared s
join public.users u on u.active and u.id=any(p_users)
  and (u.created_at at time zone 'America/New_York')::date<=s.due
)
select c.person,c.day,c.kind,sum(c.n)::bigint from counts c
group by c.person,c.day,c.kind having sum(c.n)>0
$work21$;

revoke all on function public.work_grade_days_21(date,date,uuid[]) from public,anon,authenticated;
grant execute on function public.work_grade_days_21(date,date,uuid[]) to service_role;
notify pgrst,'reload schema';
