-- Training Library (Max, 6 Dec 2026: "a training library ... organize it through AI ... upload ... have it organized in the library").
-- ADD-ONLY and re-runnable: three NEW tables + one NEW private storage bucket. Nothing existing is changed, dropped or renamed.
-- The tables are read and written ONLY by the Hub server (service role) through /api/training, which checks the signed-in person and
-- the training.* switches. The browser can never read or write them directly (RLS on, no policies, grants removed).
-- Files live in the PRIVATE bucket 'training-library' and open only through short-lived signed links the server makes.
-- Nothing is ever hard-deleted: an item or a category is ARCHIVED (archived_at) and can be restored.

begin;

-- 1. Categories (Max creates / renames / nests them; one level of subcategory under a category)
create table if not exists public.training_categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 120),
  parent_id   uuid references public.training_categories(id),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  archived_at timestamptz,
  archived_by uuid
);
-- the same name twice under the same parent is refused while both are in use
create unique index if not exists training_categories_live_name_uq
  on public.training_categories (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name)))
  where archived_at is null;

-- 2. Items (a file in the private bucket, or a link)
create table if not exists public.training_items (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('file', 'link')),
  title           text not null check (length(btrim(title)) between 1 and 300),
  summary         text,
  category_id     uuid references public.training_categories(id),
  subcategory_id  uuid references public.training_categories(id),
  tags            text[] not null default '{}',
  audience        text[] not null default '{}',          -- who it is for: role / department names ("Warehouse", "Accounting", "All staff")
  level           text check (level is null or level in ('beginner', 'intermediate', 'advanced')),
  storage_bucket  text,
  storage_path    text,
  file_name       text,
  mime_type       text,
  size_bytes      bigint,
  link_url        text,
  note            text,                                   -- what the uploader typed about it
  content_text    text,                                   -- text read from the file / the AI's digest of it (for search)
  search_text     text,                                   -- lower-case title + summary + tags + audience + categories + content (server keeps it)
  ai_status       text not null default 'pending' check (ai_status in ('pending', 'done', 'failed', 'skipped')),
  ai_suggestion   jsonb,                                  -- exactly what the AI suggested (kept even after a person changes it)
  ai_model        text,
  ai_error        text,
  reviewed_at     timestamptz,                            -- a person accepted / changed the filing
  reviewed_by     uuid,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  updated_at      timestamptz not null default now(),
  updated_by      uuid,
  archived_at     timestamptz,
  archived_by     uuid,
  archive_reason  text,
  constraint training_items_file_or_link check (
    (kind = 'file' and storage_path is not null) or (kind = 'link' and link_url is not null)
  )
);
create unique index if not exists training_items_storage_uq on public.training_items (storage_bucket, storage_path) where storage_path is not null;
create index if not exists training_items_category_idx on public.training_items (category_id, subcategory_id) where archived_at is null;
create index if not exists training_items_created_idx on public.training_items (created_at desc);

-- 3. Events: the history of every item (upload, AI filing, edit, move, archive, restore) AND the training record (who opened what, when)
create table if not exists public.training_events (
  id         bigserial primary key,
  item_id    uuid references public.training_items(id),
  category_id uuid references public.training_categories(id),
  user_id    uuid,
  action     text not null check (action in ('upload', 'ai_filed', 'ai_failed', 'edit', 'move', 'archive', 'restore', 'open',
                                              'category_create', 'category_rename', 'category_move', 'category_archive', 'category_restore')),
  details    jsonb,
  at         timestamptz not null default now()
);
create index if not exists training_events_user_idx on public.training_events (user_id, at desc);
create index if not exists training_events_item_idx on public.training_events (item_id, at desc);

-- 4. Locked to the server: RLS on with no policies, browser roles have no grants
alter table public.training_categories enable row level security;
alter table public.training_items      enable row level security;
alter table public.training_events     enable row level security;
revoke all on public.training_categories from anon, authenticated;
revoke all on public.training_items      from anon, authenticated;
revoke all on public.training_events     from anon, authenticated;
revoke all on sequence public.training_events_id_seq from anon, authenticated;
grant select, insert, update on public.training_categories to service_role;
grant select, insert, update on public.training_items      to service_role;
grant select, insert         on public.training_events     to service_role;
grant usage, select on sequence public.training_events_id_seq to service_role;

-- 4b. Nothing is ever deleted (Max's rule), enforced by the database too: DELETE and TRUNCATE are refused on all three tables,
--     and the history (training_events) can only be added to, never changed.
create or replace function public.training_refuse_change() returns trigger language plpgsql as $fn$
begin
  raise exception 'Training library: % on % is not allowed (nothing is deleted; archive instead)', tg_op, tg_table_name;
end
$fn$;
drop trigger if exists training_categories_no_delete on public.training_categories;
create trigger training_categories_no_delete before delete on public.training_categories for each row execute function public.training_refuse_change();
drop trigger if exists training_categories_no_truncate on public.training_categories;
create trigger training_categories_no_truncate before truncate on public.training_categories for each statement execute function public.training_refuse_change();
drop trigger if exists training_items_no_delete on public.training_items;
create trigger training_items_no_delete before delete on public.training_items for each row execute function public.training_refuse_change();
drop trigger if exists training_items_no_truncate on public.training_items;
create trigger training_items_no_truncate before truncate on public.training_items for each statement execute function public.training_refuse_change();
drop trigger if exists training_events_append_only on public.training_events;
create trigger training_events_append_only before update or delete on public.training_events for each row execute function public.training_refuse_change();
drop trigger if exists training_events_no_truncate on public.training_events;
create trigger training_events_no_truncate before truncate on public.training_events for each statement execute function public.training_refuse_change();
revoke all on function public.training_refuse_change() from public, anon, authenticated;

-- 5. The PRIVATE file store (no public links). Only the server's service role reads or writes it. Every storage rule on live today
--    names its own bucket, so none opens this one; the RESTRICTIVE rule below keeps it shut to the browser even if a broad rule is
--    ever added (same pattern as the Vault's vault_private_closed_to_browser).
insert into storage.buckets (id, name, public)
values ('training-library', 'training-library', false)
on conflict (id) do nothing;
do $pol$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'training_library_closed_to_browser') then
    create policy training_library_closed_to_browser on storage.objects as restrictive for all to anon, authenticated
      using (bucket_id <> 'training-library') with check (bucket_id <> 'training-library');
  end if;
end
$pol$;

-- 6. Starter categories (Max renames / adds / archives them in the screen). Only added when the table is empty.
insert into public.training_categories (name, sort_order)
select v.name, v.ord from (values
  ('Company & policies', 10),
  ('Warehouse & logistics', 20),
  ('Customs & shipping', 30),
  ('Accounting & finance', 40),
  ('Sales & customers', 50),
  ('Products & materials', 60),
  ('Systems & software (Hub, Nextrade)', 70),
  ('Safety', 80)
) as v(name, ord)
where not exists (select 1 from public.training_categories);

commit;

-- Read-back (run after; read-only):
-- select count(*) as categories from public.training_categories;
-- select id, public from storage.buckets where id = 'training-library';
-- select grantee, privilege_type from information_schema.role_table_grants where table_name like 'training_%' and grantee in ('anon','authenticated');  -- expect 0 rows
-- select policyname, permissive from pg_policies where schemaname = 'storage' and policyname = 'training_library_closed_to_browser';  -- expect 1 row, RESTRICTIVE
