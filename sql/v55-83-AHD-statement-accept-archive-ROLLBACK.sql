-- UNDO for sql/v55-83-AHD-statement-accept-archive.sql — run only if the super admin decides to take "accept from the 2025 archive" out.
-- Removes the function acct_stmt_accept_archive, so nothing new can be accepted from the archive (the screen then says the step is not
-- installed and still shows the archive months as "Reconciled (2025 archive)", as before the SQL was run).
-- KEEPS everything else (Max's rule: never delete data):
--   · every statement already accepted stays reconciled, with its basis 'archive', its archive opening and its history row;
--   · the column reconciled_basis and the two widened checks stay (rows that use 'archive' / 'archive_accept' must stay valid);
--   · acct_stmt_reopen stays in its AHD form: it does everything the earlier one did, and it can still reopen an accepted month.
-- Nothing here deletes a row, a table, a column or a file.

begin;

drop function if exists public.acct_stmt_accept_archive(uuid, integer, uuid, boolean);

commit;

-- Read-back: select count(*) from pg_proc where proname = 'acct_stmt_accept_archive';   -- 0
