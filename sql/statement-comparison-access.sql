-- acct_stmt_feed runs these read-only functions as the querying role.
-- Keep direct browser access closed. Service reads must also resolve the nested bank-name helper.
begin;
grant execute on function public.acct_stmt_feed_key(text,text),
  public.acct_stmt_inst_slug(text), public.acct_stmt_signed(numeric,text) to service_role;
set local role service_role;
select count(*) from (select id, date, posted_date, amount_abs, direction, review_status
  from public.acct_stmt_feed where date >= date '2025-01-01' order by date,id limit 1) as probe;
reset role;
commit;
