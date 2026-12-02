-- Mystery Box question gate: one question per reader/box/Cameroon day.
CREATE TABLE private.mystery_box_attempts (
  cache_id uuid NOT NULL REFERENCES public.bible_hidden_caches(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  reading_date date NOT NULL,
  question_text text NOT NULL,
  choices jsonb NOT NULL,
  correct_answer text NOT NULL,
  scripture_reference text NOT NULL,
  answered_at timestamptz,
  is_correct boolean,
  receipt text,
  PRIMARY KEY(cache_id,user_id,reading_date)
);
ALTER TABLE private.mystery_box_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.mystery_box_attempts FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.open_bible_hidden_cache(uuid) SET SCHEMA private;
ALTER FUNCTION private.open_bible_hidden_cache(uuid) RENAME TO settle_mystery_box;
REVOKE ALL ON FUNCTION private.settle_mystery_box(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.open_bible_hidden_cache(p_cache_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); result text;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to open a Mystery Box.'; END IF;
 SELECT receipt INTO result FROM public.bible_hidden_caches WHERE id=p_cache_id AND opener_id=actor AND opened_at IS NOT NULL;
 RETURN coalesce(result,'Answer the Mystery Box question first. Please update Full Circle.');
END $$;
REVOKE ALL ON FUNCTION public.open_bible_hidden_cache(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_bible_hidden_cache(uuid) TO authenticated;

CREATE FUNCTION public.get_mystery_box_question(p_cache_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); today date:=timezone('Africa/Douala',now())::date; box public.bible_hidden_caches%ROWTYPE; a private.mystery_box_attempts%ROWTYPE; q record;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to open a Mystery Box.'; END IF;
 SELECT * INTO box FROM public.bible_hidden_caches WHERE id=p_cache_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unavailable','receipt','This Mystery Box is unavailable.'); END IF;
 IF box.opened_at IS NOT NULL THEN RETURN jsonb_build_object('status','settled','receipt',CASE WHEN box.opener_id=actor THEN box.receipt ELSE 'Another reader already opened this Mystery Box.' END); END IF;
 SELECT * INTO a FROM private.mystery_box_attempts WHERE cache_id=p_cache_id AND user_id=actor AND reading_date=today;
 IF NOT FOUND THEN
   SELECT c.question_text,c.options,c.correct_answer,coalesce(nullif(c.scripture_reference,''),n.scripture_reference) AS scripture_reference
   INTO q FROM public.custom_questions c JOIN public.daily_narratives n ON n.narrative_date=c.narrative_date
   WHERE c.narrative_date=today AND c.question_type='multiple_choice'
     AND jsonb_typeof(c.options)='array' AND jsonb_array_length(c.options)>=2
     AND c.options ? c.correct_answer AND btrim(c.question_text)<>'' AND btrim(c.correct_answer)<>''
   ORDER BY random() LIMIT 1;
   IF NOT FOUND THEN
     RETURN jsonb_build_object('status','unavailable','receipt','Today’s Scripture question is not available yet. Please try later.');
   END IF;
   INSERT INTO private.mystery_box_attempts(cache_id,user_id,reading_date,question_text,choices,correct_answer,scripture_reference)
   VALUES(p_cache_id,actor,today,q.question_text,(SELECT jsonb_agg(v ORDER BY random()) FROM jsonb_array_elements(q.options) v),q.correct_answer,q.scripture_reference)
   ON CONFLICT DO NOTHING;
   SELECT * INTO STRICT a FROM private.mystery_box_attempts WHERE cache_id=p_cache_id AND user_id=actor AND reading_date=today;
 END IF;
 IF a.answered_at IS NOT NULL THEN RETURN jsonb_build_object('status','settled','receipt',a.receipt); END IF;
 RETURN jsonb_build_object('status','question','question',a.question_text,'choices',a.choices,'reference',a.scripture_reference);
END $$;
REVOKE ALL ON FUNCTION public.get_mystery_box_question(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mystery_box_question(uuid) TO authenticated;

CREATE FUNCTION public.answer_mystery_box_question(p_cache_id uuid,p_answer text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); today date:=timezone('Africa/Douala',now())::date; a private.mystery_box_attempts%ROWTYPE; box public.bible_hidden_caches%ROWTYPE; answer_ok boolean; result text;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to open a Mystery Box.'; END IF;
 SELECT * INTO box FROM public.bible_hidden_caches WHERE id=p_cache_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unavailable','receipt','This Mystery Box is unavailable.'); END IF;
 IF box.opened_at IS NOT NULL THEN RETURN jsonb_build_object('status','settled','receipt',CASE WHEN box.opener_id=actor THEN box.receipt ELSE 'Another reader already opened this Mystery Box.' END); END IF;
 SELECT * INTO a FROM private.mystery_box_attempts WHERE cache_id=p_cache_id AND user_id=actor AND reading_date=today FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Open today’s Mystery Box question first.'; END IF;
 IF a.answered_at IS NOT NULL THEN RETURN jsonb_build_object('status','settled','receipt',a.receipt); END IF;
 IF p_answer IS NULL OR NOT (a.choices ? p_answer) THEN RAISE EXCEPTION 'Select one of the displayed answers.'; END IF;
 answer_ok:=p_answer=a.correct_answer;
 IF answer_ok THEN result:=private.settle_mystery_box(p_cache_id);
 ELSE result:='Incorrect answer. This Mystery Box remains unopened. Try again another day.'; END IF;
 UPDATE private.mystery_box_attempts SET answered_at=now(),is_correct=answer_ok,receipt=result WHERE cache_id=p_cache_id AND user_id=actor AND reading_date=today;
 RETURN jsonb_build_object('status','settled','receipt',result);
END $$;
REVOKE ALL ON FUNCTION public.answer_mystery_box_question(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.answer_mystery_box_question(uuid,text) TO authenticated;