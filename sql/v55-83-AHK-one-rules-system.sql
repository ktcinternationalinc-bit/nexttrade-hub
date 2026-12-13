-- v55.83-AHK — ONE rules system for KTC, Nextrade and RTM (Max 13 Dec 2026, plan B approved: "The rules should be in place where I'm
-- creating rules, and they're creating rules for it by themselves … It should create the rules automatically, looking for keywords. I should
-- be able to edit the rules"; "I should be able to see the rules").
-- What it adds (ADD ONLY — nothing is dropped, deleted or rewritten; every existing rule keeps working exactly as before):
--   KTC rules (us_expense_rules):     money in / out / both (default both = what every rule does today), an optional bank account,
--                                     an optional amount range.
--   Nextrade / RTM rules (company_rules): an optional bank account, an optional amount range, and "learned" or "written by a person".
--   The Nextrade / RTM rules the Hub already learned from a pick are marked "learned" (read from the Hub's own history); all others stay
--   "written by a person".
-- Safe to run twice. Run in the Supabase SQL editor (project rmwbcfulncgfandhlzvz) only after Max's own yes.

begin;

-- ── KTC rules ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.us_expense_rules add column if not exists direction  text;
alter table public.us_expense_rules add column if not exists account_id text;
alter table public.us_expense_rules add column if not exists amount_min numeric(14,2);
alter table public.us_expense_rules add column if not exists amount_max numeric(14,2);
update public.us_expense_rules set direction = 'any' where direction is null;
alter table public.us_expense_rules alter column direction set default 'any';
alter table public.us_expense_rules alter column direction set not null;

-- ── Nextrade / RTM rules ─────────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.company_rules add column if not exists account_id text;
alter table public.company_rules add column if not exists amount_min numeric(14,2);
alter table public.company_rules add column if not exists amount_max numeric(14,2);
alter table public.company_rules add column if not exists source     text;
update public.company_rules set source = 'manual' where source is null;
alter table public.company_rules alter column source set default 'manual';
alter table public.company_rules alter column source set not null;

-- ── the checks (added once) ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $ahk$
begin
  if not exists (select 1 from pg_constraint where conname = 'us_expense_rules_direction_chk') then
    alter table public.us_expense_rules add constraint us_expense_rules_direction_chk check (direction in ('in', 'out', 'any'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'us_expense_rules_amount_chk') then
    alter table public.us_expense_rules add constraint us_expense_rules_amount_chk
      check ((amount_min is null or amount_min >= 0) and (amount_max is null or amount_max >= 0) and (amount_min is null or amount_max is null or amount_min <= amount_max));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'company_rules_amount_chk') then
    alter table public.company_rules add constraint company_rules_amount_chk
      check ((amount_min is null or amount_min >= 0) and (amount_max is null or amount_max >= 0) and (amount_min is null or amount_max is null or amount_min <= amount_max));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'company_rules_source_chk') then
    alter table public.company_rules add constraint company_rules_source_chk check (source in ('manual', 'learned'));
  end if;
end
$ahk$;

-- ── the rules the Hub learned from a pick (its own history says so) ───────────────────────────────────────────────────────────────
update public.company_rules r
   set source = 'learned'
 where r.source = 'manual'
   and exists (select 1 from public.hub_audit_log a
                where a.action = 'company_rule_learned' and a.entity = 'company_rule' and a.entity_id = r.id::text);

commit;

-- Read-back (after running):
--   select direction, count(*) from public.us_expense_rules group by 1;                       -- every row 'any' (as before)
--   select source, count(*) from public.company_rules group by 1;                              -- 'learned' + 'manual'
--   select conname from pg_constraint where conname in ('us_expense_rules_direction_chk', 'us_expense_rules_amount_chk',
--     'company_rules_amount_chk', 'company_rules_source_chk');                                 -- 4 rows
