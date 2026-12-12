-- UNDO for sql/v55-83-AGW-portal-line-moves.sql — run only if the super admin decides to take the line moves out.
-- Puts the two Nextrade readers back EXACTLY as they are on live before AGW (read from live 12 Dec 2026), and removes the two move
-- functions so nothing new can be moved. Every table and every row is KEPT (wave_history.line_move_history, wave_history.cash_line_refiles,
-- and the KTC rows in wave_history.account_refiles): nothing is deleted.
-- THE UNDO IS NOT THE SAME FOR THE TWO COMPANIES (say this before anyone runs it):
--   KTC: lines already moved STAY MOVED in every report (the Tax pack, Transaction history, the P&L): their rows are in
--        wave_history.account_refiles, which was live before AGW and which every KTC reader uses. To put a KTC line back, move it back in
--        the portal BEFORE running this undo (afterwards nothing can move it).
--   Nextrade: lines already moved go BACK to where Wave filed them in every report as soon as this runs (the two readers below stop
--        reading wave_history.cash_line_refiles). The rows stay, so running sql/v55-83-AGW-portal-line-moves.sql again brings them back.
--   Both: the history of every move stays in wave_history.line_move_history.
begin;

drop function if exists public.wave_history_move_line(date, integer, text, text, text, uuid, boolean, date, integer);
drop function if exists public.tax_pack_cash_move_line(bigint, integer, text, text, text[], text, uuid, boolean, date);

create or replace function public.tax_pack_cash_totals(p_from date, p_to date)
returns jsonb language sql stable set search_path to '' as $function$
  select coalesce(jsonb_agg(to_jsonb(a) order by a.account_name, a.account_key), '[]'::jsonb) from (
    select e.account_key, max(e.account_name) as account_name, max(m.kind) as mapped_kind,
      sum(e.debit_minor) as debit_minor, sum(e.credit_minor) as credit_minor, count(*) as lines
    from wave_history.cash_entries e
    join wave_history.cash_imports i on i.id = e.import_id
    left join wave_history.cash_mappings m on m.account_key = e.account_key
    where i.company = 'Nextrade LLC' and i.basis = 'cash' and i.currency = 'USD'
      and e.posted_date >= p_from and e.posted_date <= p_to
    group by e.account_key
  ) a;
$function$;

create or replace function public.tax_pack_cash_lines(p_from date, p_to date, p_after_import bigint, p_after_row integer, p_limit integer)
returns jsonb language sql stable set search_path to '' as $function$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.import_id, x.source_row), '[]'::jsonb) from (
    select e.import_id, e.source_row, e.posted_date, e.account_key, e.account_name, e.description, e.debit_minor, e.credit_minor,
      m.kind as mapped_kind
    from wave_history.cash_entries e
    join wave_history.cash_imports i on i.id = e.import_id
    left join wave_history.cash_mappings m on m.account_key = e.account_key
    where i.company = 'Nextrade LLC' and i.basis = 'cash' and i.currency = 'USD'
      and e.posted_date >= p_from and e.posted_date <= p_to
      and (p_after_import is null or (e.import_id, e.source_row) > (p_after_import, coalesce(p_after_row, 0)))
    order by e.import_id, e.source_row
    limit least(greatest(coalesce(p_limit, 1000), 1), 1000)
  ) x;
$function$;

commit;
