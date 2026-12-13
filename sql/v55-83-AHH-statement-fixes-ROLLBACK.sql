-- v55.83-AHH ROLLBACK — removes the statement fix and Wave / note reconcile functions. Keeps EVERYTHING else:
--   · wave_history.statement_fixes and every row in it (the history of fixes stays for good);
--   · every date change and take-out already made (rows in wave_history.date_overrides / excluded_transactions stay, so the
--     Hub's record stays as it was fixed — to put one back, use the history rows: they hold each row as it was);
--   · statements reconciled on the Wave record or with a note stay reconciled (the widened checks, the note column and
--     acct_stmt_reopen, which clears the note on reopen, stay so they can still be reopened).
-- After this, the Hub screens refuse the fix / Wave reconcile buttons with "the database step is not installed".
begin;
drop function if exists public.wave_stmt_fix_date(uuid, text, date, text, uuid, boolean, date);
drop function if exists public.wave_stmt_fix_exclude(uuid, text, text, text, uuid, boolean, date);
drop function if exists public.wave_stmt_fix_undo(uuid, bigint, text, uuid, boolean, date);
drop function if exists public.wave_stmt_fix_list(uuid, boolean);
drop function if exists public.acct_stmt_reconcile_wave(uuid, integer, uuid, boolean, text[]);
drop function if exists public.acct_stmt_reconcile_note(uuid, integer, uuid, boolean, text, bigint, text);
drop function if exists wave_history.stmt_fix_check(uuid, text, boolean, date, date);
drop function if exists wave_history.stmt_fix_txn(text);
drop function if exists wave_history.stmt_fix_same(jsonb, jsonb);
drop function if exists wave_history.stmt_fix_digits(text);
commit;
