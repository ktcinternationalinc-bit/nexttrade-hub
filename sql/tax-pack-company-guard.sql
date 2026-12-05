-- Tax pack per-company switches (Max, 5 Dec 2026: "specific to specific companies, okay, for the tax purposes").
-- ADD-ONLY change to the database guard: only the super admin may switch ON the three new Tax pack company switches
--   tax_pack.company.ktc / tax_pack.company.nextrade / tax_pack.company.rtm
-- All 9 names already guarded on live (read 5 Dec 2026) are kept exactly; nothing else in the function changes.
-- The Hub server already refuses these switches for anyone but the super admin (/api/admin/permissions); this adds the
-- database's own check for a write that does not go through the Hub server.
-- NOT RUN — Max approves and runs SQL himself. Safe to run more than once.

begin;

create or replace function public.hub_guard_sensitive_grant()
returns trigger language plpgsql security definer set search_path to '' as $function$
BEGIN
  IF NEW.has_access IS TRUE AND NEW.module_name IN ('pnl.view_margin', 'accounting.view_totals', 'bank.view_private', 'permissions.grant_sensitive', 'bank.add_transactions', 'invoice.delete', 'advances.manage', 'tax_pack.view', 'tax_pack.payroll', 'tax_pack.company.ktc', 'tax_pack.company.nextrade', 'tax_pack.company.rtm') THEN
    IF auth.uid() IS NULL OR coalesce(auth.jwt() ->> 'role', '') = 'service_role' THEN RETURN NEW; END IF;
    IF NOT public.hub_caller_is_super_admin() THEN
      RAISE EXCEPTION 'HUB_GUARD: only the super admin can switch on "%".', NEW.module_name;
    END IF;
  END IF;
  RETURN NEW;
END $function$;

commit;

-- Check afterwards (read only): every one of the 12 names should say true.
-- select n, position(quote_literal(n) in pg_get_functiondef('public.hub_guard_sensitive_grant()'::regprocedure)) > 0 as guarded
-- from unnest(array['pnl.view_margin','accounting.view_totals','bank.view_private','permissions.grant_sensitive','bank.add_transactions',
--   'invoice.delete','advances.manage','tax_pack.view','tax_pack.payroll','tax_pack.company.ktc','tax_pack.company.nextrade','tax_pack.company.rtm']) n;
