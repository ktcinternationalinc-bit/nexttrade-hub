-- v55.83-AKQ - a super admin can delete an agreement that everybody agreed to, with a reason (Max 26 Dec 2026: "once all the parties agree to it,
-- you cannot delete it unless a super admin comes in and deletes it" and "he'd have to put a reason why he deleted it"). Its writer cannot, and
-- nobody else can. Until everybody agreed, only the writer can delete it, as today. Nothing is really deleted: the agreement and every answer stay
-- in the two add-only tables; one line 'withdrawn' with the super admin's name and the reason is added, no screen shows the agreement any more,
-- and the conversation keeps its small note. Changes two functions. No table, no row and no right is changed. Can be run twice.
BEGIN;

CREATE OR REPLACE FUNCTION public.hub_agreement_answers_check() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $answer_check$
DECLARE a record; boss text;
BEGIN
  SELECT x.made_by, x.people, x.names INTO a FROM public.hub_agreements x WHERE x.id = NEW.agreement_id FOR UPDATE; -- one answer at a time
  SELECT u.name INTO boss FROM public.users u WHERE u.id = NEW.person_id AND u.role = 'super_admin' AND u.active IS TRUE; -- empty for everybody else
  IF a.made_by IS NULL OR NOT (NEW.person_id = ANY (a.people) OR (NEW.answer = 'withdrawn' AND boss IS NOT NULL)) THEN RAISE EXCEPTION 'agreement_not_yours'; END IF;
  IF NEW.answer <> 'seen' AND EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = NEW.agreement_id AND w.answer = 'withdrawn') THEN RAISE EXCEPTION 'agreement_withdrawn'; END IF;
  IF NEW.answer = 'seen' THEN
    IF NEW.person_id <> a.made_by THEN RAISE EXCEPTION 'agreement_not_yours'; END IF;
  ELSIF NEW.answer = 'withdrawn' THEN
    IF (SELECT count(*) FROM public.hub_agreement_answers w WHERE w.agreement_id = NEW.agreement_id AND w.answer = 'agreed') = cardinality(a.people) THEN
      IF boss IS NULL THEN RAISE EXCEPTION 'agreement_done'; END IF;                    -- everybody agreed: only a super admin
      IF btrim(COALESCE(NEW.note, '')) = '' THEN RAISE EXCEPTION 'agreement_reason'; END IF; -- and never without a reason
    ELSIF NEW.person_id <> a.made_by THEN RAISE EXCEPTION 'agreement_not_yours';        -- until then: only its writer
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = NEW.agreement_id AND w.answer = 'not_agreed' AND w.person_id <> NEW.person_id) THEN
    RAISE EXCEPTION 'agreement_refused';
  END IF;
  NEW.at := clock_timestamp();
  NEW.person_name := COALESCE(NULLIF(btrim(a.names ->> NEW.person_id::text), ''), NULLIF(btrim(boss), ''), 'Someone');
  RETURN NEW;
END
$answer_check$;

-- the Hub asks this number: from 2 on it shows a super admin the button on an agreement that everybody agreed to
CREATE OR REPLACE FUNCTION public.hub_messages_version() RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $version$ SELECT 2 $version$;

COMMIT;

-- check: version 2
-- SELECT public.hub_messages_version() AS version;
