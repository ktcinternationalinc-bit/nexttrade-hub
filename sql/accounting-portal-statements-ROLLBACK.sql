-- ROLLBACK for sql/accounting-portal-statements.sql (Accounting portal, Build 1 — bank statements and reconciliation).
-- Takes the Hub's way IN away and keeps every record (Max's rule: never delete data):
--   • drops the acct_stmt_* functions, so the statements screen answers "Database step not installed yet" and nothing can be written;
--   • takes the service role's read right off the acct_stmt_* tables;
--   • KEEPS the tables, every row in them, the private bucket 'bank-statements', every PDF in it, and the restrictive rule that keeps
--     the bucket shut to the browser. Running sql/accounting-portal-statements.sql again brings the screen back with all its data.
-- Nothing here deletes a row, a table, a file or a bucket.

begin;

drop function if exists public.acct_stmt_add_manual_account(uuid, text, text, text, text, text, boolean, uuid);
drop function if exists public.acct_stmt_log_open(uuid, uuid);
drop function if exists public.acct_stmt_file_for_open(uuid, boolean, date);
drop function if exists public.acct_stmt_void(uuid, integer, uuid, boolean, text);
drop function if exists public.acct_stmt_reopen(uuid, integer, uuid, boolean, text);
drop function if exists public.acct_stmt_reconcile(uuid, integer, uuid, boolean);
drop function if exists public.acct_stmt_tick(uuid, integer, uuid, boolean, uuid[], uuid[], text);
drop function if exists public.acct_stmt_approve_opening(uuid, integer, uuid, boolean, boolean);
drop function if exists public.acct_stmt_set_balance(uuid, integer, uuid, boolean, text, bigint, text);
drop function if exists public.acct_stmt_lock(uuid, integer, boolean, boolean);
drop function if exists public.acct_stmt_file_add(text, text, boolean, uuid, date, date, bigint, text, uuid, text, text, bigint, uuid);
drop function if exists public.acct_stmt_event(uuid, text, text, uuid, text, jsonb, jsonb);
drop function if exists public.acct_stmt_detail(uuid, boolean, date);
drop function if exists public.acct_stmt_grid(text[], boolean, date, date, date);
drop function if exists public.acct_stmt_archive(text[]);
drop function if exists public.acct_stmt_effective(uuid);
drop function if exists public.acct_stmt_changed_lines(uuid);
drop function if exists public.acct_stmt_prior(uuid);
drop function if exists public.acct_stmt_account_list(text[], boolean);
drop function if exists public.acct_stmt_feed_key(text, text);
drop function if exists public.acct_stmt_signed(numeric, text);
drop function if exists public.acct_stmt_inst_slug(text);
-- the append-only / never-delete guards stay: they protect the records that stay

do $rb$
begin
  if to_regclass('public.acct_stmt_statements') is not null then
    revoke all on public.acct_stmt_manual_accounts, public.acct_stmt_statements, public.acct_stmt_files, public.acct_stmt_file_opens,
      public.acct_stmt_cleared, public.acct_stmt_events from service_role;
  end if;
end
$rb$;

commit;

-- Read-back (read-only):
-- select count(*) from pg_proc where proname like 'acct_stmt_%';   -- expect 2 (acct_stmt_append_only, acct_stmt_no_delete)
-- select count(*) from public.acct_stmt_files;                     -- unchanged: the records are kept
