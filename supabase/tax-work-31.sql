-- Extend the existing scoped aggregate. No document details or transaction IDs leave the database.
begin;
create function public.work_grade_days_31(p_from date,p_to date,p_users uuid[])
returns table(person uuid, day date, kind text, n bigint)
language sql stable security invoker set search_path='' as $grades$
with events as materialized (
  select h.actor_id who,(h.at at time zone 'America/New_York')::date workday,
         h.entity,h.entity_id item,h.action,h.details j
  from public.hub_audit_log h
  where h.actor_id=any(p_users) and h.entity_id<>''
    and h.at >= greatest(p_from,date '2026-12-15')::timestamp at time zone 'America/New_York'
    and h.at < (p_to+1)::timestamp at time zone 'America/New_York'
    and h.action in ('company_line_categorized','bank_classify','category_change','company_category_set',
      'category_decide','category_tie','category_rule_saved','category_rule_on','category_rule_off',
      'category_rule_deleted','category_rule_applied_past','category_rules_run','archive_line_move',
      'journal_entry_written','journal_entry_approved','journal_entry_rejected','journal_entry_cancelled','document_opened')
), existing as (
  select distinct who,workday,item from events
  where (action='company_line_categorized' and j->>'source'='manual' and j->>'to'<>''
          and j->>'to' is distinct from j->>'from')
     or (action='bank_classify' and coalesce(nullif(j->>'classification',''),nullif(j->>'wave_account_id','')) is not null)
), steps as (
  select e.who,e.workday,e.entity,e.item,
    case
      -- A single confirmed transaction may emit several receipts. Exclude steps already counted by v24.
      when x.item is null and (
        (action='category_change' and j->>'screen' in ('portal_transactions','portal_income_expenses','all_transactions')
          and j->>'after'<>'' and j->>'after' is distinct from j->>'before')
        or (action='company_category_set' and j->>'via'='accountant' and j->>'category_key'<>'' and j->>'category_key' is distinct from j->>'before_category')
        or action='category_decide') then 'tax_category'
      when action='category_tie' and j->>'after' is distinct from j->>'before' then 'tax_tie'
      when (action='category_rule_saved' and j->'after' is distinct from j->'before')
        or action in ('category_rule_on','category_rule_off','category_rule_deleted') then 'tax_rule'
      when (action='category_rule_applied_past' and j->>'changed' ~ '^[1-9][0-9]*$')
        or (action='category_rules_run' and j->>'filled' ~ '^[1-9][0-9]*$') then 'tax_apply'
      when action='archive_line_move' and j->>'account' is distinct from j->>'before_account' then 'tax_archive'
      when action='journal_entry_written' then 'tax_journal'
      when action in ('journal_entry_approved','journal_entry_rejected','journal_entry_cancelled') then 'tax_review'
      when action='document_opened' and j->>'via' in ('accounting portal','tax portal') then 'tax_document'
    end label
  from events e left join existing x using(who,workday,item)
)
select * from public.work_grade_days_24(p_from,p_to,p_users)
union all
select who, workday, label,count(distinct (entity,item)) from steps where label is not null group by 1,2,3
$grades$;
revoke all on function public.work_grade_days_31(date,date,uuid[]) from public,anon,authenticated;
grant execute on function public.work_grade_days_31(date,date,uuid[]) to service_role;
commit;
