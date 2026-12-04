-- KTC Wave archive — ADD-ONLY (4 Dec 2026, leaving-Wave session; Max: "I want to pull everything that we have in Wave into my system,
-- and we're going to use that to do the taxes"). Creates 4 NEW tables in wave_history. No existing table, row, function or grant is changed.
-- The ledger lines themselves go into the EXISTING wave_history.imports / entries through the EXISTING public.wave_history_save_month
-- (business_id 'ktc'; Nextrade stays 'nextrade' and is not touched).
--   source_files       one row per raw Wave file (sha256, size, kind, export date) — the exact bytes are kept in source_file_parts
--   source_file_parts  the raw bytes in parts of at most 1.5 MB; sha256 of all parts joined must equal source_files.sha256 (checked after every load by the loader and by the read-only verify SQL; the database itself does not enforce it)
--   entry_details      per ledger line, the export columns wave_history.entries has no place for (Wave Transaction ID, Account ID,
--                      customer, vendor, invoice #, bill #, line description, memo, sales tax, date added / last modified)
--   source_rows        the rows of customers.csv, vendors.csv and bill_items.csv (column name -> value)
-- Access: row-level security ON, no policy; anon / authenticated get nothing; only the server (service_role) may read and add.
-- Nothing can be updated or deleted through those grants (insert + select only).
create table if not exists wave_history.source_files (
  business_id text not null check (business_id ~ '^[a-z][a-z0-9_]{1,30}$'),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  file_name text not null check (length(file_name) between 1 and 240),
  file_kind text not null check (file_kind in ('accounting', 'customers', 'vendors', 'bill_items')),
  byte_size integer not null check (byte_size > 0),
  part_count integer not null check (part_count > 0),
  row_count integer not null check (row_count >= 0),
  exported_on date not null,
  loaded_by uuid not null,
  loaded_at timestamptz not null default now(),
  primary key (business_id, sha256)
);
create table if not exists wave_history.source_file_parts (
  business_id text not null,
  sha256 text not null,
  part_no integer not null check (part_no >= 1),
  bytes bytea not null check (octet_length(bytes) between 1 and 1500000),
  primary key (business_id, sha256, part_no),
  foreign key (business_id, sha256) references wave_history.source_files (business_id, sha256)
);
create table if not exists wave_history.entry_details (
  business_id text not null,
  month_start date not null,
  revision integer not null,
  source_row integer not null,
  source_sha256 text not null,
  wave_transaction_id text,
  account_id text,
  line_description text,
  customer text,
  vendor text,
  invoice_number text,
  bill_number text,
  memo text,
  amount_one_column text,
  amount_before_tax text,
  sales_tax_amount text,
  sales_tax_name text,
  date_added date,
  date_modified date,
  primary key (business_id, month_start, revision, source_row),
  foreign key (business_id, month_start, revision, source_row) references wave_history.entries (business_id, month_start, revision, source_row),
  foreign key (business_id, source_sha256) references wave_history.source_files (business_id, sha256)
);
create index if not exists entry_details_invoice on wave_history.entry_details (business_id, invoice_number) where invoice_number is not null;
create index if not exists entry_details_txn on wave_history.entry_details (business_id, wave_transaction_id);
create table if not exists wave_history.source_rows (
  business_id text not null,
  sha256 text not null,
  source_row integer not null check (source_row >= 2),
  fields jsonb not null check (jsonb_typeof(fields) = 'object'),
  primary key (business_id, sha256, source_row),
  foreign key (business_id, sha256) references wave_history.source_files (business_id, sha256)
);
alter table wave_history.source_files enable row level security;
alter table wave_history.source_file_parts enable row level security;
alter table wave_history.entry_details enable row level security;
alter table wave_history.source_rows enable row level security;
revoke all on wave_history.source_files, wave_history.source_file_parts, wave_history.entry_details, wave_history.source_rows from public, anon, authenticated;
grant select, insert on wave_history.source_files, wave_history.source_file_parts, wave_history.entry_details, wave_history.source_rows to service_role;

-- READ functions for the Hub's Wave archive reports (P&L, Balance Sheet, Trial Balance, General Ledger, per-year CSV).
-- Read-only (STABLE, no writes). Only the server (service_role) may call them; the Hub route lets only the verified super admin in.
-- Only the CURRENT revision of each archived month is read, so a month saved twice is never counted twice.
create or replace function public.wave_history_ledger_totals(p_business text, p_from date, p_to date)
returns jsonb language sql stable set search_path to '' as $function$
  select coalesce(jsonb_agg(to_jsonb(a) order by a.account_group, a.account_name, a.account_key), '[]'::jsonb) from (
    select e.account_key, max(e.account_name) as account_name, e.account_group, max(e.account_type) as account_type, e.kind,
      sum(e.debit_minor) as debit_minor, sum(e.credit_minor) as credit_minor, count(*) as lines
    from wave_history.imports i join wave_history.entries e using (business_id, month_start, revision)
    where i.business_id = p_business and i.is_current and e.posted_date >= p_from and e.posted_date <= p_to
    group by e.account_key, e.account_group, e.kind
  ) a;
$function$;
create or replace function public.wave_history_ledger_lines(p_business text, p_from date, p_to date, p_after_month date, p_after_row integer, p_limit integer)
returns jsonb language sql stable set search_path to '' as $function$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.month_start, x.source_row), '[]'::jsonb) from (
    select e.month_start, e.source_row, e.posted_date, e.transaction_ref, e.description, e.account_name, e.account_group, e.account_type,
      e.other_accounts, e.debit_minor, e.credit_minor, d.wave_transaction_id, d.line_description, d.customer, d.vendor,
      d.invoice_number, d.bill_number, d.memo
    from wave_history.imports i join wave_history.entries e using (business_id, month_start, revision)
    left join wave_history.entry_details d using (business_id, month_start, revision, source_row)
    where i.business_id = p_business and i.is_current and e.posted_date >= p_from and e.posted_date <= p_to
      and (p_after_month is null or (e.month_start, e.source_row) > (p_after_month, coalesce(p_after_row, 0)))
    order by e.month_start, e.source_row
    limit least(greatest(coalesce(p_limit, 1000), 1), 1000)
  ) x;
$function$;
revoke all on function public.wave_history_ledger_totals(text, date, date) from public, anon, authenticated;
revoke all on function public.wave_history_ledger_lines(text, date, date, date, integer, integer) from public, anon, authenticated;
grant execute on function public.wave_history_ledger_totals(text, date, date) to service_role;
grant execute on function public.wave_history_ledger_lines(text, date, date, date, integer, integer) to service_role;
