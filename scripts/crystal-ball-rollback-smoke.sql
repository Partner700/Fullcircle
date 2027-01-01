DO $test$
DECLARE u uuid:=gen_random_uuid(); s uuid; q uuid; a uuid; dq uuid; dr uuid; relic uuid; result jsonb; r2 jsonb; before_qty integer; after_qty integer;
BEGIN
  BEGIN
    INSERT INTO auth.users(id,email,aud,role,raw_user_meta_data,created_at,updated_at)
    VALUES(u,'crystal-smoke-'||u||'@example.invalid','authenticated','authenticated','{"display_name":"Rollback Crystal Test"}',now(),now());
    INSERT INTO public.profiles(id,display_name) VALUES(u,'Rollback Crystal Test') ON CONFLICT(id) DO NOTHING;
    PERFORM set_config('request.jwt.claim.sub',u::text,true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
    IF auth.uid() IS DISTINCT FROM u THEN RAISE EXCEPTION 'Synthetic auth failed'; END IF;
    SELECT id INTO relic FROM public.relic_types WHERE slug='witch-ball-endor';
    INSERT INTO public.relic_inventory(user_id,relic_type_id,quantity) VALUES(u,relic,3)
    ON CONFLICT(user_id,relic_type_id) DO UPDATE SET quantity=3,personal_only_quantity=0;
    INSERT INTO public.quiz_sessions(session_date,title,scheduled_start_time,countdown_opens_at,live_opens_at,live_closes_at,status,quiz_type)
    VALUES(date '2099-01-01','Rollback Crystal Test',now(),now()-interval '1 min',now()-interval '1 min',now()+interval '1 hour','live','saturday') RETURNING id INTO s;
    INSERT INTO public.generated_questions(quiz_session_id,question_index,difficulty_tag,mechanic_type,question_payload)
    VALUES(s,1,'hard','multiple_choice','{"type":"multiple_choice","question":"Test question","options":["A","B","C","D"],"correct_answer":"B"}') RETURNING id INTO q;
    INSERT INTO public.quiz_attempts(user_id,quiz_session_id,status) VALUES(u,s,'in_progress') RETURNING id INTO a;
    result:=public.use_quiz_question_relic(a,q,'witch-ball-endor');
    IF result->>'revealed_answer' <> 'B' OR (result->>'figs_earned')::int <> 1 OR result->>'notice' NOT LIKE '%Correct answer: B%' THEN RAISE EXCEPTION 'Quiz answer/fig missing'; END IF;
    r2:=public.use_quiz_question_relic(a,q,'witch-ball-endor');
    IF NOT coalesce((r2->>'reused')::bool,false) THEN RAISE EXCEPTION 'Quiz retry was not idempotent'; END IF;
    IF (public.save_quiz_response(a,q,'"A"'::jsonb)->>'accepted')::bool THEN RAISE EXCEPTION 'Wrong edit replaced paid answer'; END IF;
    IF NOT EXISTS(select 1 from public.question_responses where quiz_attempt_id=a and question_id=q and answer='"B"'::jsonb and assisted_by_relic) THEN RAISE EXCEPTION 'Quiz correct answer not stored'; END IF;
    SELECT id INTO dq FROM public.custom_questions WHERE is_approved AND question_type='multiple_choice' AND nullif(correct_answer,'') IS NOT NULL LIMIT 1;
    IF dq IS NULL THEN RAISE EXCEPTION 'No daily question fixture'; END IF;
    INSERT INTO public.daily_game_runs(user_id,narrative_date,level,mode,question_ids)
    VALUES(u,current_date,1,'normal',jsonb_build_array(dq)) RETURNING id INTO dr;
    result:=public.use_daily_game_question_aid(dr,dq,'witch-ball-endor');
    IF NOT coalesce((result->>'correct')::bool,false) OR (result->>'figs_earned')::int <> 1 OR nullif(result->'answer_payload'->>'correct_answer','') IS NULL THEN RAISE EXCEPTION 'Daily answer/fig missing'; END IF;
    r2:=public.use_daily_game_question_aid(dr,dq,'witch-ball-endor');
    IF NOT coalesce((r2->>'reused')::bool,false) OR (r2->>'total_figs')::int<>1 THEN RAISE EXCEPTION 'Daily retry was not idempotent'; END IF;
    SELECT quantity INTO after_qty FROM public.relic_inventory WHERE user_id=u AND relic_type_id=relic;
    IF after_qty<>1 THEN RAISE EXCEPTION 'Unexpected inventory %',after_qty; END IF;
    RAISE EXCEPTION USING ERRCODE='P7111',MESSAGE='Rollback successful test';
  EXCEPTION WHEN SQLSTATE 'P7111' THEN NULL;
  END;
END $test$;
SELECT 'PASS: quiz and daily correct answer, 1 Fig, retry, inventory, stale edit; all test data rolled back' AS result;