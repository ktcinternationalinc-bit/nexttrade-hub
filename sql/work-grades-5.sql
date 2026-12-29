-- The new work grade, 0 to 10. December 2026.
-- Adds THREE new tables. No existing table, row or function is changed. Safe to run twice.
--   work_grade5_settings   who sees the grade, the manager's team, who answers for what. Every save is a new line, so this is also the history.
--   work_grade5_months     a month as it was closed. Calculated again = a new line, the old one stays.
--   work_grade5_notes      "This is not right" with the owner's answer, and "Waiting for somebody else" with its end.
-- Nothing in these tables can be changed or deleted, not even by the Hub server. It can only read and add.
-- Signed-in browsers and the public key have no access at all.
-- Until the first settings line is added nobody sees the new grade, and the older grade works exactly as before.
begin;

create table if not exists public.work_grade5_settings(
  version integer primary key check(version>0),   -- two open windows cannot both save the same version
  settings jsonb not null check(jsonb_typeof(settings)='object' and pg_column_size(settings)<60000),
  changed_by uuid references public.users(id),
  created_at timestamptz not null default now()
);
create table if not exists public.work_grade5_months(
  id bigint generated always as identity primary key,
  month text not null check(month ~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$' and month>='2026-12'),
  version integer not null check(version>0),
  snapshot jsonb not null check(jsonb_typeof(snapshot)='object' and pg_column_size(snapshot)<8000000),
  note text not null default '' check(char_length(note)<=500),
  changed_by uuid references public.users(id),     -- empty = closed by the Hub at the end of its 7 days
  created_at timestamptz not null default now(),
  unique(month,version)
);
create table if not exists public.work_grade5_notes(
  id bigint generated always as identity primary key,
  kind text not null check(kind in ('wrong','answer','waiting','ended')),
  person uuid not null references public.users(id),   -- whose grade it is about
  month text not null check(month ~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$'),
  line text not null default '' check(char_length(line)<=160),
  name text not null default '' check(char_length(name)<=160),
  words text not null default '' check(char_length(words)<=1000),
  answers bigint references public.work_grade5_notes(id),
  accepted boolean,
  changed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique(answers),                                    -- one answer, one end
  check((kind in ('answer','ended'))=(answers is not null)),
  check((kind='answer')=(accepted is not null))
);
create index if not exists work_grade5_notes_person on public.work_grade5_notes(person,id);

do $$
declare t text;
begin
  foreach t in array array['work_grade5_settings','work_grade5_months','work_grade5_notes'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
    execute format('grant select,insert on public.%I to service_role',t);
    execute format('drop trigger if exists add_only on public.%I',t);
    execute format('create trigger add_only before update or delete on public.%I for each row execute function public.work_add_only_32()',t);
    execute format('drop trigger if exists never_empty on public.%I',t);
    execute format('create trigger never_empty before truncate on public.%I for each statement execute function public.work_add_only_32()',t);
  end loop;
end $$;

commit;
notify pgrst,'reload schema';

-- UNDO: not needed. Choose "Only me" in Work grades → Settings, or put the previous build back: these tables stay unused.
