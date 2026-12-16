-- Preserve concurrent edits and the previous revision. The old combined
-- check-in/notes rating is superseded only on the new Eastern effective date.
do $settings$
declare
  prev public.work_difficulty_versions%rowtype;
  aman uuid;
  responsible jsonb;
  shared text[] := array['ticket_created','ticket_action','ticket_closed','work_feed_closed','approval'];
begin
  lock table public.work_difficulty_versions in share row exclusive mode;
  select * into strict prev from public.work_difficulty_versions order by version desc limit 1;
  select id into strict aman from public.users where active and trim(name)='Mahmoud Aman';
  responsible := (prev.owners-shared) || jsonb_build_object('rate_entered',aman,'rate_update',aman,'rate_import',aman);
  if prev.owners->>'quote_entered'=aman::text and not (responsible ? 'quote_update') then
    responsible := responsible || jsonb_build_object('quote_update',aman);
  end if;
  if prev.ratings->>'meeting_checkin' is distinct from '10'
    or responsible<>prev.owners or prev.co_owners ?| shared then
    insert into public.work_difficulty_versions(version,ratings,owners,co_owners,changed_by,saved_via)
    values(prev.version+1,prev.ratings||'{"meeting_checkin":10}'::jsonb,responsible,prev.co_owners-shared,
      '00000000-0000-0000-0000-000000000000','team_scoring_instructions_21');
  end if;
end;
$settings$;
