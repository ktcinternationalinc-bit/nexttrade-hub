-- Lower a bill's amount during validation when the vendor agreed (Max, 7 Dec 2026; one person signs it off). Add-only, safe to run
-- twice. The bill keeps its ORIGINAL invoiced amount here forever; total_amount becomes the agreed amount the Hub uses everywhere.
alter table public.vendor_bills add column if not exists original_total_amount numeric;
alter table public.vendor_bills add column if not exists agreed_reduction_reason text;
alter table public.vendor_bills add column if not exists agreed_reduction_contact text;
alter table public.vendor_bills add column if not exists agreed_reduction_by uuid;
alter table public.vendor_bills add column if not exists agreed_reduction_at timestamptz;
comment on column public.vendor_bills.original_total_amount is 'The amount the vendor invoiced, kept when the bill was lowered at validation (vendor agreed). NULL = never lowered.';
