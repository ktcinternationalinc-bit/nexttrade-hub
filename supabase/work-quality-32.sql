-- One Quality grade, the owner's tasks and rules, and the owner's daily rating. December 2026.
-- Adds TEN new tables, one guard and one function. No existing table, row or function is changed.
-- The rules count from December 14, 2026.
--   work_task_rules_32    the tasks and rules. Every save is a new line, so this is also the history.
--   work_day_ratings_32   the owner's own rating for one person on one day. Every change is a new line.
--   work_mistakes_32      the owner's answer about a reopened invoice: our mistake, or something changed later.
--   work_order_facts_32   what the Hub saw on an order (load date, deposit answer, open boxes). A line only when it changes.
--   work_order_looks_32   when the Hub looked at the orders, so a late, older look can never replace a newer one.
--   work_done_32          "Done" for work the Hub cannot see, and the second person's answer.
--   work_excused_32       the owner's "this does not count" for one late order, ticket or mistake.
--   work_report_cards_32  the report cards the owner sent. A sent card is never changed: a corrected one is a new line.
--   work_card_replies_32  "I have read this", "I disagree with this line" and the owner's answer.
--   work_settings_32      one switch: may employees see their own list.
-- Nothing in these tables can be changed or deleted, not even by the Hub server. It can only read and add.
-- Signed-in browsers and the public key have no access at all. Until this is run the grades work exactly as before.
begin;

create table public.work_task_rules_32(
  id bigint generated always as identity primary key,
  task text not null check(task ~ '^[a-z][a-z0-9_]{1,47}$'),
  version integer not null check(version>0),
  effective date not null default ((now() at time zone 'America/New_York')::date) check(effective>=date '2026-12-14'),
  rule jsonb not null check(jsonb_typeof(rule)='object' and pg_column_size(rule)<8000),
  changed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique(task,version)   -- two open windows cannot both save the same version
);
create table public.work_day_ratings_32(
  id bigint generated always as identity primary key,
  person uuid not null references public.users(id),
  day date not null check(day>=date '2026-12-14'),
  version integer not null check(version>0),
  points smallint not null check(points in (-20,-10,0,5,10)),
  note text not null default '' check(char_length(note)<=500),
  changed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique(person,day,version)
);
create table public.work_mistakes_32(
  id bigint generated always as identity primary key,
  event bigint not null,                     -- the reopening itself: its line in the Hub's invoice history
  invoice uuid not null,
  day date not null,
  version integer not null check(version>0),
  answer text not null check(answer in ('ours','changed','undecided')),
  person uuid references public.users(id),   -- who made the invoice
  changed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique(event,version),
  check(answer<>'ours' or person is not null)
);
create table public.work_order_facts_32(
  order_id bigint not null check(order_id>0),
  -- queue, te and boxes (order queue lines, open T&E, open after-loading boxes) are for the owner's own alerts, a later build
  fact text not null check(fact in ('stage','load','deposit','orange','left','sip','ship','shipday','ended','queue','te','boxes')),
  seen_at timestamptz not null,
  value text not null check(char_length(value)<=48),
  primary key(order_id,fact,seen_at)
);
create table public.work_order_looks_32(
  seen_at timestamptz primary key
);
create table public.work_done_32(
  id bigint generated always as identity primary key,
  task text not null check(task ~ '^[a-z][a-z0-9_]{1,47}$'),
  day date not null check(day>=date '2026-12-14'),
  version integer not null check(version>0),
  state text not null check(state in ('done','undone','confirmed','refused')),
  person uuid not null references public.users(id),      -- who did the work
  note text not null default '' check(char_length(note)<=500),
  changed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique(task,day,version),
  check((state in ('done','undone'))=(changed_by=person))   -- nobody confirms their own work
);
create table public.work_excused_32(
  id bigint generated always as identity primary key,
  line text not null check(char_length(line) between 3 and 160),
  name text not null check(char_length(name)<=160),
  version integer not null check(version>0),
  counts boolean not null,
  note text not null default '' check(char_length(note)<=500),
  changed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique(line,version)
);
create table public.work_report_cards_32(
  id bigint generated always as identity primary key,
  person uuid not null references public.users(id),
  first_day date not null,
  last_day date not null check(last_day>=first_day),
  version integer not null check(version>0),
  card jsonb not null check(jsonb_typeof(card)='object' and pg_column_size(card)<200000),
  note text not null default '' check(char_length(note)<=1500),
  changed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique(person,first_day,last_day,version)
);
create table public.work_card_replies_32(
  id bigint generated always as identity primary key,
  card bigint not null references public.work_report_cards_32(id),
  kind text not null check(kind in ('read','disagree','answer')),
  line text not null default '' check(char_length(line)<=400),   -- the sentence of the card
  words text not null default '' check(char_length(words)<=1000),
  answers bigint references public.work_card_replies_32(id),     -- the owner's answer to this disagreement
  accepted boolean,
  changed_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  check((kind='answer')=(answers is not null and accepted is not null)),
  unique(answers)
);
create index work_card_replies_32_card on public.work_card_replies_32(card,id);
create table public.work_settings_32(
  version integer primary key check(version>0),
  own_view boolean not null,
  changed_by uuid not null references public.users(id),
  created_at timestamptz not null default now()
);

create function public.work_add_only_32() returns trigger
language plpgsql set search_path='' as $$
begin
  raise exception 'These records are never changed or deleted. Add a new line instead.';
end $$;
revoke all on function public.work_add_only_32() from public,anon,authenticated;

do $$
declare t text;
begin
  foreach t in array array['work_task_rules_32','work_day_ratings_32','work_mistakes_32','work_order_facts_32','work_order_looks_32',
    'work_done_32','work_excused_32','work_report_cards_32','work_card_replies_32','work_settings_32'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
    execute format('create trigger add_only before update or delete on public.%I for each row execute function public.work_add_only_32()',t);
    execute format('create trigger never_empty before truncate on public.%I for each statement execute function public.work_add_only_32()',t);
  end loop;
end $$;
grant select,insert on public.work_task_rules_32,public.work_day_ratings_32,public.work_mistakes_32,public.work_done_32,
  public.work_excused_32,public.work_report_cards_32,public.work_card_replies_32,public.work_settings_32 to service_role;
grant select on public.work_order_facts_32,public.work_order_looks_32 to service_role;

-- Called by the 15-minute order check. Writes a line only for a fact that differs from the last one. The time of every look is
-- written down first, also when nothing changed, and a look that is not newer than the last one changes nothing. An order that
-- is no longer in the warehouse list is marked ended, so its clocks stop. If more than 10 orders are missing at once the list
-- itself is in doubt, and none of them is marked.
create function public.observe_work_orders_32(p_seen timestamptz,p_rows jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer; gone bigint[];
begin
  if p_seen is null or p_seen>now()+interval '2 minutes' or p_seen<now()-interval '30 minutes' or jsonb_typeof(p_rows) is distinct from 'array'
  then raise exception 'invalid observation'; end if;
  perform pg_advisory_xact_lock(32320032);
  if exists(select 1 from public.work_order_looks_32 where seen_at>=p_seen) then return 0; end if;
  insert into public.work_order_looks_32(seen_at) values(p_seen);
  insert into public.work_order_facts_32(order_id,fact,seen_at,value)
  select x.id,f.key,p_seen,left(f.value,48)
  from jsonb_to_recordset(p_rows) x(id bigint,facts jsonb)
  cross join lateral jsonb_each_text(case when jsonb_typeof(x.facts)='object' then x.facts else '{}'::jsonb end) f
  left join lateral (select l.seen_at,l.value from public.work_order_facts_32 l
    where l.order_id=x.id and l.fact=f.key order by l.seen_at desc limit 1) last on true
  where x.id>0 and f.value is not null
    and f.key in ('stage','load','deposit','orange','left','sip','ship','shipday','ended','queue','te','boxes')
    and (last.seen_at is null or (last.seen_at<p_seen and last.value is distinct from left(f.value,48)))
  on conflict do nothing;
  get diagnostics n=row_count;
  select array_agg(l.order_id) into gone
  from (select distinct on (order_id,fact) order_id,fact,value,seen_at from public.work_order_facts_32
        where fact='ended' order by order_id,fact,seen_at desc) l
  where l.value='' and l.seen_at<p_seen and not exists(select 1 from jsonb_to_recordset(p_rows) x(id bigint) where x.id=l.order_id);
  if cardinality(gone) between 1 and 10 then
    insert into public.work_order_facts_32(order_id,fact,seen_at,value) select g,'ended',p_seen,'1' from unnest(gone) g on conflict do nothing;
    n:=n+cardinality(gone);
  end if;
  return n;
end $$;
revoke all on function public.observe_work_orders_32(timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.observe_work_orders_32(timestamptz,jsonb) to service_role;

commit;
notify pgrst,'reload schema';

-- UNDO: not needed. Put the previous build back and these tables stay unused.
