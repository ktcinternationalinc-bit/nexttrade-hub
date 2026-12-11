-- Install after monthly-bank-statements.sql. PDF encryption and decryption happen
-- in the presenting browser. Only ciphertext, opaque IDs and filing metadata are stored.
begin;

create schema if not exists statement_archive_private;
revoke all on schema statement_archive_private from public, anon, authenticated, service_role;

create table if not exists statement_archive_private.originals (
  id uuid primary key default gen_random_uuid(),
  company_id text not null,
  account_id uuid not null,
  month_start date not null,
  statement_version integer not null check (statement_version >= 0),
  typed_statement_version integer generated always as (nullif(statement_version, 0)) stored,
  version integer not null check (version > 0),
  request_id uuid not null unique,
  actor uuid not null,
  stored_at timestamptz not null default clock_timestamp(),
  ciphertext bytea not null check (
    octet_length(ciphertext) between 54 and 3145777
    and substring(ciphertext from 1 for 5) = decode('4d53544f01', 'hex')
  ),
  unique (company_id, account_id, month_start, statement_version, version),
  foreign key (company_id, account_id, month_start, typed_statement_version)
    references public.monthly_bank_statement_versions(company_id, account_id, month_start, statement_version)
);
alter table statement_archive_private.originals enable row level security;
revoke all on statement_archive_private.originals from public, anon, authenticated, service_role;

create or replace function statement_archive_private.reject_original_change()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode = 'PT409', message = 'Stored originals are immutable.';
end;
$$;
revoke all on function statement_archive_private.reject_original_change() from public, anon, authenticated, service_role;
drop trigger if exists original_no_change on statement_archive_private.originals;
create trigger original_no_change before update or delete on statement_archive_private.originals
  for each row execute function statement_archive_private.reject_original_change();
drop trigger if exists original_no_truncate on statement_archive_private.originals;
create trigger original_no_truncate before truncate on statement_archive_private.originals
  for each statement execute function statement_archive_private.reject_original_change();

-- The Hub verifies the caller, filing-company grant, payroll access and bank
-- privacy on every request. Resolve the same currently visible account and saved
-- typed version again inside each database operation, including replay.
create or replace function statement_archive_private.check_scope(
  p_company text, p_account uuid, p_month date, p_private boolean, p_statement_version integer
) returns void language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_company is null or p_account is null or p_month is null or extract(day from p_month) <> 1
      or p_month < date '2025-01-01' or p_month > (current_timestamp at time zone 'America/New_York')::date
      or p_private is null or p_statement_version is null or p_statement_version < 0 then
    raise exception using errcode = 'PT400', message = 'Choose an available account, month and statement version.';
  end if;
  if p_statement_version = 0 then
    if exists (select 1 from public.monthly_bank_accounts(p_company, p_month, p_private, p_account) a
      where a.id=p_account and a.last_four ~ '^[0-9]{4}$' and a.currency ~ '^[A-Z]{3}$') then return; end if;
    raise exception using errcode = 'PT403', message = 'This account is unavailable for the month.';
  end if;
  if not exists (
    select 1 from public.monthly_bank_statement_versions v
    join public.monthly_bank_accounts(p_company, p_month, p_private, p_account) a on a.id = v.account_id
    where v.company_id = p_company and v.account_id = p_account and v.month_start = p_month
      and v.statement_version = p_statement_version and v.statement->>'month' = to_char(p_month, 'YYYY-MM')
      and v.statement->>'lastFour' = a.last_four and v.statement->>'currency' = a.currency
      and (a.issuer is null or v.statement->>'issuer' is null or v.statement->>'issuer' = a.issuer)
  ) then
    raise exception using errcode = 'PT403', message = 'This saved statement version is unavailable.';
  end if;
end;
$$;
revoke all on function statement_archive_private.check_scope(text,uuid,date,boolean,integer) from public, anon, authenticated, service_role;

create or replace function public.monthly_statement_original_list(
  p_company text, p_account uuid, p_month date, p_private boolean, p_statement_version integer
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  perform statement_archive_private.check_scope(p_company, p_account, p_month, p_private, p_statement_version);
  select jsonb_build_object('count', count(*), 'originals', coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'version', version, 'stored_bytes', octet_length(ciphertext), 'stored_at', stored_at
  ) order by version desc), '[]'::jsonb)) into result
    from statement_archive_private.originals
    where company_id=p_company and account_id=p_account and month_start=p_month and statement_version=p_statement_version;
  return result;
end;
$$;

create or replace function public.monthly_statement_original_get(
  p_company text, p_account uuid, p_month date, p_private boolean, p_statement_version integer, p_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  perform statement_archive_private.check_scope(p_company, p_account, p_month, p_private, p_statement_version);
  select jsonb_build_object('id', id, 'version', version, 'stored_bytes', octet_length(ciphertext),
    'stored_at', stored_at, 'cipher_b64', replace(encode(ciphertext, 'base64'), chr(10), '')) into result
    from statement_archive_private.originals
    where company_id=p_company and account_id=p_account and month_start=p_month
      and statement_version=p_statement_version and id=p_id;
  if not found then raise exception using errcode='PT404', message='This original is unavailable.'; end if;
  return result;
end;
$$;

create or replace function public.monthly_statement_original_save(
  p_company text, p_account uuid, p_month date, p_private boolean, p_statement_version integer,
  p_actor uuid, p_request uuid, p_expected_count integer, p_cipher_b64 text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  contents bytea;
  current_count integer;
  saved statement_archive_private.originals%rowtype;
  replayed boolean;
begin
  perform statement_archive_private.check_scope(p_company, p_account, p_month, p_private, p_statement_version);
  if p_actor is null or p_request is null or p_expected_count is null or p_expected_count < 0
    or p_expected_count >= 2147483647 or p_cipher_b64 is null or octet_length(p_cipher_b64) not between 72 and 4194372 then
    raise exception using errcode='PT400', message='Invalid encrypted original or save request.';
  end if;
  begin
    contents := decode(p_cipher_b64, 'base64');
  exception when data_exception then
    raise exception using errcode='PT400', message='Invalid encrypted original.';
  end;
  if octet_length(contents) not between 54 and 3145777 or substring(contents from 1 for 5) <> decode('4d53544f01', 'hex')
    or replace(encode(contents, 'base64'), chr(10), '') <> p_cipher_b64 then
    raise exception using errcode='PT400', message='Invalid encrypted original.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('monthly_original_request:' || p_request::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('monthly_original_version:' ||
    jsonb_build_array(p_company,p_account,p_month,p_statement_version)::text, 0));
  select count(*) into current_count from statement_archive_private.originals
    where company_id=p_company and account_id=p_account and month_start=p_month and statement_version=p_statement_version;
  select * into saved from statement_archive_private.originals where request_id=p_request;
  replayed := found;
  if replayed then
    if saved.company_id <> p_company or saved.account_id <> p_account or saved.month_start <> p_month
      or saved.statement_version <> p_statement_version or saved.actor <> p_actor
      or saved.version <> p_expected_count + 1 or saved.ciphertext <> contents then
      raise exception using errcode='PT409', message='This save request was used for a different original.';
    end if;
  else
    if p_expected_count <> current_count then
      raise exception using errcode='PT409', message='The original count changed. Reload before saving.';
    end if;
    insert into statement_archive_private.originals(company_id,account_id,month_start,statement_version,version,request_id,actor,ciphertext)
      values(p_company,p_account,p_month,p_statement_version,current_count+1,p_request,p_actor,contents) returning * into saved;
    current_count := current_count + 1;
  end if;
  return jsonb_build_object('id',saved.id,'version',saved.version,'stored_at',saved.stored_at,
    'stored_bytes',octet_length(saved.ciphertext),'count',current_count,'replayed',replayed);
end;
$$;

revoke all on function public.monthly_statement_original_list(text,uuid,date,boolean,integer),
  public.monthly_statement_original_get(text,uuid,date,boolean,integer,uuid),
  public.monthly_statement_original_save(text,uuid,date,boolean,integer,uuid,uuid,integer,text)
  from public, anon, authenticated, service_role;
grant execute on function public.monthly_statement_original_list(text,uuid,date,boolean,integer),
  public.monthly_statement_original_get(text,uuid,date,boolean,integer,uuid),
  public.monthly_statement_original_save(text,uuid,date,boolean,integer,uuid,uuid,integer,text)
  to service_role;
commit;
