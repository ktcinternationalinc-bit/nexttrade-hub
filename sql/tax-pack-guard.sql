-- Tax pack — OPTIONAL tightening of the existing "only the super admin can switch this on" database guard (5 Dec 2026).
-- Today the Settings screen already refuses anyone but the super admin for the two new Tax pack switches. This makes the DATABASE
-- refuse it too, exactly as it does for the other sensitive switches. It changes ONE existing guard function: the list of guarded
-- switches gets 2 more names ('tax_pack.view', 'tax_pack.payroll'). Every name guarded today stays guarded; nothing else changes.
-- No table or row is touched. Before (live, read 5 Dec 2026) the list was:
--   'pnl.view_margin', 'accounting.view_totals', 'bank.view_private', 'permissions.grant_sensitive', 'bank.add_transactions', 'invoice.delete', 'advances.manage'
create or replace function public.hub_guard_sensitive_grant()
returns trigger language plpgsql security definer set search_path to '' as $function$
BEGIN
  IF NEW.has_access IS TRUE AND NEW.module_name IN ('pnl.view_margin', 'accounting.view_totals', 'bank.view_private', 'permissions.grant_sensitive', 'bank.add_transactions', 'invoice.delete', 'advances.manage', 'tax_pack.view', 'tax_pack.payroll') THEN
    IF auth.uid() IS NULL OR coalesce(auth.jwt() ->> 'role', '') = 'service_role' THEN RETURN NEW; END IF;
    IF NOT public.hub_caller_is_super_admin() THEN
      RAISE EXCEPTION 'HUB_GUARD: only the super admin can switch on "%".', NEW.module_name;
    END IF;
  END IF;
  RETURN NEW;
END $function$;
-- Check after running (read-only): select pg_get_functiondef('public.hub_guard_sensitive_grant()'::regprocedure) ilike '%tax_pack.view%';  -- true
