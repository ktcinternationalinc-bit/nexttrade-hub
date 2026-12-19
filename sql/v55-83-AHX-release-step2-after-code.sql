-- v55.83-AHX release, STEP 2 of 2. Run AFTER the v55.83-AHX code is live and Save on a Preload draft was checked.
-- The ONE statement of this release that changes something the Hub already had:
-- the Hub server may no longer call the old Preload writer. The function itself stays installed.
-- Undo: sql/v55-83-AHX-preload-confirm-rollback.sql gives it back.
-- Safe to run again.

begin;

-- Keep the old routine installed for rollback, but prevent old app instances
-- from confirming a stored review after the new workflow takes over. The two
-- versions interpret the confirmation payload differently.
revoke all on function public.write_preload_invoice_27(bigint,integer,text,uuid,jsonb,jsonb)
  from public,anon,authenticated,service_role;
notify pgrst, 'reload schema';

commit;
