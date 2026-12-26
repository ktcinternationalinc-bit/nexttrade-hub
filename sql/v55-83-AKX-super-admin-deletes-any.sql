-- v55.83-AKX - a super admin can delete ANY agreement, with a reason (Max 26 Dec 2026: "What's the reason why I can't delete someone else's
-- agreement?"). Until now a super admin could delete only one that everybody agreed to; one that still waits could be deleted only by its writer.
-- Everybody else stays as today: the writer until everybody agreed, nobody else. Nothing is really deleted: the agreement and every answer stay in the
-- two add-only tables; one line 'withdrawn' with the super admin's name and the reason is added. Changes two functions. No table, no row and no
-- right is changed. Can be run twice. Undo: run sql/v55-83-AKQ-delete-agreed.sql again.
BEGIN;

CREATE OR REPLACE FUNCTION public.hub_agreement_answers_check() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $answer_check$
DECLARE a record; boss text; done boolean;
BEGIN
  SELECT x.made_by, x.people, x.names INTO a FROM public.hub_agreements x WHERE x.id = NEW.agreement_id FOR UPDATE; -- one answer at a time
  SELECT u.name INTO boss FROM public.users u WHERE u.id = NEW.person_id AND u.role = 'super_admin' AND u.active IS TRUE; -- empty for everybody else
  IF a.made_by IS NULL OR NOT (NEW.person_id = ANY (a.people) OR (NEW.answer = 'withdrawn' AND boss IS NOT NULL)) THEN RAISE EXCEPTION 'agreement_not_yours'; END IF;
  IF NEW.answer <> 'seen' AND EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = NEW.agreement_id AND w.answer = 'withdrawn') THEN RAISE EXCEPTION 'agreement_withdrawn'; END IF;
  IF NEW.answer = 'seen' THEN
    IF NEW.person_id <> a.made_by THEN RAISE EXCEPTION 'agreement_not_yours'; END IF;
  ELSIF NEW.answer = 'withdrawn' THEN
    done := (SELECT count(*) FROM public.hub_agreement_answers w WHERE w.agreement_id = NEW.agreement_id AND w.answer = 'agreed') = cardinality(a.people);
    IF boss IS NULL AND done THEN RAISE EXCEPTION 'agreement_done'; END IF;                              -- everybody agreed: only a super admin
    IF boss IS NULL AND NEW.person_id <> a.made_by THEN RAISE EXCEPTION 'agreement_not_yours'; END IF;   -- until then: its writer, or a super admin
    IF (done OR NEW.person_id <> a.made_by) AND btrim(COALESCE(NEW.note, '')) = '' THEN RAISE EXCEPTION 'agreement_reason'; END IF; -- never without a reason
  ELSIF EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = NEW.agreement_id AND w.answer = 'not_agreed' AND w.person_id <> NEW.person_id) THEN
    RAISE EXCEPTION 'agreement_refused';
  END IF;
  NEW.at := clock_timestamp();
  NEW.person_name := COALESCE(NULLIF(btrim(a.names ->> NEW.person_id::text), ''), NULLIF(btrim(boss), ''), 'Someone');
  RETURN NEW;
END
$answer_check$;

-- the Hub asks this number: from 3 on it shows a super admin the button on every agreement
CREATE OR REPLACE FUNCTION public.hub_messages_version() RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $version$ SELECT 3 $version$;

COMMIT;

-- check: version 3
-- SELECT public.hub_messages_version() AS version;
