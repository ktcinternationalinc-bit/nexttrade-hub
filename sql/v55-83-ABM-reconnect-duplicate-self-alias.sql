-- v55.83-ABM — applied to the live database on 3 Dec 2026 (Max: "fix database as well for duplicate").
-- The rule that marks a re-connected bank line as a copy (clickbooks_us.auto_mark_reconnect_duplicate, trigger
-- bank_txn_reconnect_dedupe on public.bank_transactions) looked up "the line this one is a copy of". When that
-- lookup came back to the SAME line, it tried to record "this line is a copy of itself", the database refused
-- (bank_transaction_duplicate_aliases_check) and the whole bank sync for that link failed. One duplicate Chase link
-- was frozen from 20 Nov for this reason.
-- The fix adds ONE line: when the kept line is this very line, there is nothing to record — leave.
-- It edits the function in place (so the rest stays exactly as it is), is safe to run twice, and changes nothing
-- unless it finds the one place it expects.
-- To undo: remove the line " if keeper = new.id then return new; end if;" from the function.
do $do$
declare d text; n int;
begin
  select pg_get_functiondef(p.oid) into d
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'clickbooks_us' and p.proname = 'auto_mark_reconnect_duplicate';
  if d is null then raise exception 'function clickbooks_us.auto_mark_reconnect_duplicate not found'; end if;
  if position('if keeper = new.id then return new; end if;' in d) > 0 then raise notice 'already fixed - nothing changed'; return; end if;
  n := (length(d) - length(replace(d, E'\n fp:=md5(', ''))) / length(E'\n fp:=md5(');
  if n <> 1 then raise exception 'expected the anchor once, found % times - nothing changed', n; end if;
  d := replace(d, E'\n fp:=md5(', E'\n if keeper = new.id then return new; end if;\n fp:=md5(');
  execute d;
end $do$;
