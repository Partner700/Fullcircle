-- Separate five requested answers from the existing three relic assists.
ALTER TABLE private.intertent_duel_roles ADD COLUMN IF NOT EXISTS answer_assists integer NOT NULL DEFAULT 0 CHECK(answer_assists BETWEEN 0 AND 5);
CREATE OR REPLACE FUNCTION public.get_intertent_duel_roles(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE f private.intertent_fixtures%ROWTYPE; d private.intertent_duel_roles%ROWTYPE; actor uuid:=auth.uid(); sentry_seat integer; sentry_tent uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  SELECT * INTO f FROM private.intertent_fixtures WHERE room_id=p_room_id;
  SELECT * INTO d FROM private.intertent_duel_roles WHERE fixture_id=f.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.arena_participants a WHERE a.room_id=p_room_id AND a.user_id=actor AND a.forfeited_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM public.arena_viewers w WHERE w.room_id=p_room_id AND w.user_id=actor AND w.last_seen_at>now()-interval '2 minutes')
    AND NOT EXISTS(SELECT 1 FROM public.tents t WHERE t.id IN (d.home_tent_id,d.away_tent_id) AND t.sentry_id=actor) THEN RETURN NULL; END IF;
  SELECT CASE WHEN t.id=d.home_tent_id THEN 1 ELSE 2 END,t.id INTO sentry_seat,sentry_tent FROM public.tents t WHERE t.id IN(d.home_tent_id,d.away_tent_id) AND t.sentry_id=actor AND EXISTS(SELECT 1 FROM public.role_assignments a WHERE a.user_id=actor AND a.role='sentry' AND a.status IN('active','approved'));
  RETURN jsonb_build_object('stage',f.stage,'homePlayerId',f.player_ids[1],'awayPlayerId',f.player_ids[2],
     'spiritUserId',d.spirit_user_id,'remaining',CASE WHEN f.stage='final' THEN 0 ELSE 5-d.answer_assists END,'relicRemaining',CASE WHEN f.stage='final' THEN 0 ELSE 3-d.assists END,'requestQuestionId',d.requested_question_id,
     'sentrySeat',sentry_seat,'substitutionRemaining',CASE WHEN sentry_seat=1 THEN 1-d.home_substitutions WHEN sentry_seat=2 THEN 1-d.away_substitutions ELSE 0 END,
     'substitutes',CASE WHEN sentry_seat IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name) ORDER BY p.display_name),'[]') FROM public.profiles p WHERE p.id<>actor AND NOT(p.id=ANY(f.player_ids)) AND p.id IS DISTINCT FROM d.spirit_user_id AND private.intertent_duel_rep_allowed(p.id,sentry_tent,CASE WHEN sentry_seat=1 THEN d.home_roster ELSE d.away_roster END,d.excluded_player_ids,CASE WHEN sentry_seat=1 THEN d.home_allow_unqualified ELSE d.away_allow_unqualified END)) ELSE '[]'::jsonb END,
     'candidates',CASE WHEN f.stage<>'final' AND f.player_ids[1]=actor AND d.spirit_user_id IS NULL THEN
       (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name) ORDER BY p.display_name),'[]') FROM public.profiles p JOIN public.arena_viewers w ON w.user_id=p.id AND w.room_id=p_room_id WHERE private.intertent_spirit_eligible(p_room_id,d.home_tent_id,p.id)) ELSE '[]'::jsonb END);
END $function$;


CREATE OR REPLACE FUNCTION public.request_intertent_spirit_help(p_room_id uuid, p_question_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE f private.intertent_fixtures%ROWTYPE; d private.intertent_duel_roles%ROWTYPE; g public.arena_journey_games%ROWTYPE; actor uuid:=auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  PERFORM 1 FROM public.arena_rooms WHERE id=p_room_id AND status='playing' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The match is not live.'; END IF;
  SELECT * INTO STRICT g FROM public.arena_journey_games WHERE room_id=p_room_id FOR UPDATE;
  SELECT * INTO STRICT f FROM private.intertent_fixtures WHERE room_id=p_room_id FOR UPDATE;
  SELECT * INTO STRICT d FROM private.intertent_duel_roles WHERE fixture_id=f.id FOR UPDATE;
  IF f.stage='final' OR f.player_ids[1] IS DISTINCT FROM actor OR d.spirit_user_id IS NULL OR d.answer_assists>=5
    OR NOT private.intertent_spirit_eligible(p_room_id,d.home_tent_id,d.spirit_user_id)
    OR g.current_question_id IS DISTINCT FROM p_question_id OR p_question_id IS NULL
    OR g.state->>'currentQuestionPlayerId' IS DISTINCT FROM actor::text OR coalesce((g.state->>'awaitingRoll')::boolean,false)
    OR coalesce((g.state->>'questionDeadline')::timestamptz,'-infinity')<=now()
    OR coalesce((g.state->>'questionOpensAt')::timestamptz,'-infinity')>now() THEN RAISE EXCEPTION 'Spirit help is unavailable for this question.'; END IF;
  UPDATE private.intertent_duel_roles SET requested_question_id=p_question_id WHERE fixture_id=f.id;
END $function$;


CREATE OR REPLACE FUNCTION public.commit_intertent_spirit_action(p_room_id uuid, p_expected_version integer, p_next_state jsonb, p_command_id uuid, p_spirit_id uuid, p_question_id uuid, p_kind text, p_relic_slug text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE f private.intertent_fixtures%ROWTYPE; d private.intertent_duel_roles%ROWTYPE; g public.arena_journey_games%ROWTYPE; result jsonb; home_id uuid; v_relic uuid; board_relic boolean;
BEGIN
  IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'Arena commands are server-only.'; END IF;
  PERFORM 1 FROM public.arena_rooms WHERE id=p_room_id AND status IN ('playing','completed') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The match is not live.'; END IF;
  SELECT * INTO STRICT g FROM public.arena_journey_games WHERE room_id=p_room_id FOR UPDATE;
  SELECT * INTO STRICT f FROM private.intertent_fixtures WHERE room_id=p_room_id FOR UPDATE;
  SELECT * INTO STRICT d FROM private.intertent_duel_roles WHERE fixture_id=f.id FOR UPDATE;
  home_id:=f.player_ids[1];
  IF f.stage='final' OR d.spirit_user_id IS DISTINCT FROM p_spirit_id THEN RAISE EXCEPTION 'Spirit assistance is unavailable.'; END IF;
  IF EXISTS(SELECT 1 FROM public.arena_journey_commands WHERE room_id=p_room_id AND command_id=p_command_id AND actor_id=home_id) THEN RETURN jsonb_build_object('duplicate',true,'state',g.state); END IF;
  board_relic:=p_kind='relic' AND p_relic_slug IN('undo','standstill','the-ninety-nine','shield-of-faith','boomerang');
  IF f.result IS NOT NULL OR (p_kind='answer' AND d.answer_assists>=5) OR (p_kind='relic' AND d.assists>=3) OR g.version<>p_expected_version OR NOT private.intertent_spirit_eligible(p_room_id,d.home_tent_id,p_spirit_id)
     OR coalesce((g.state->'game'->>'matchDeadline')::timestamptz,'infinity')<=now() THEN RAISE EXCEPTION 'Spirit assistance is unavailable.'; END IF;
  IF NOT coalesce(board_relic,false) AND (g.state->>'currentQuestionPlayerId' IS DISTINCT FROM home_id::text OR g.current_question_id IS DISTINCT FROM p_question_id OR p_question_id IS NULL
     OR coalesce((g.state->>'awaitingRoll')::boolean,false) OR coalesce((g.state->>'questionDeadline')::timestamptz,'-infinity')<=now()
     OR coalesce((g.state->>'questionOpensAt')::timestamptz,'-infinity')>now()
     OR coalesce((g.state->>'pausedUntil')::timestamptz,'-infinity')>now() OR nullif(g.state->'game'->'shieldOffer','null'::jsonb) IS NOT NULL) THEN RAISE EXCEPTION 'Spirit assistance is unavailable.'; END IF;
  IF p_kind='answer' THEN
    IF d.requested_question_id IS DISTINCT FROM p_question_id OR p_relic_slug IS NOT NULL THEN RAISE EXCEPTION 'The representative must request help.'; END IF;
  ELSIF p_kind='relic' THEN
    IF board_relic THEN
      SELECT id INTO v_relic FROM public.relic_types WHERE slug=p_relic_slug AND is_active;
      UPDATE public.relic_inventory SET quantity=quantity-1 WHERE user_id=p_spirit_id AND relic_type_id=v_relic AND quantity>0;
      IF NOT FOUND THEN RAISE EXCEPTION 'You do not own this relic.'; END IF;
      INSERT INTO public.relic_usage_log(user_id,relic_type_id,effect_applied) VALUES(p_spirit_id,v_relic,'arena:'||p_room_id::text||':'||p_relic_slug);
    ELSE
      IF p_relic_slug IS NULL OR g.state->'questionAid'->'used' ? p_relic_slug THEN RAISE EXCEPTION 'This relic cannot be used.'; END IF;
      PERFORM journey_private.consume_arena_relic(p_spirit_id,p_room_id,p_relic_slug);
    END IF;
  ELSE RAISE EXCEPTION 'Invalid spirit action.'; END IF;
  result:=public.commit_arena_journey_turn(p_room_id,p_expected_version,p_next_state,p_command_id,home_id,NULL);
  IF NOT coalesce((result->>'duplicate')::boolean,false) THEN
    UPDATE private.intertent_duel_roles SET assists=assists+CASE WHEN p_kind='relic' THEN 1 ELSE 0 END,answer_assists=answer_assists+CASE WHEN p_kind='answer' THEN 1 ELSE 0 END,requested_question_id=CASE WHEN p_kind='answer' THEN NULL ELSE requested_question_id END WHERE fixture_id=f.id;
  ELSE RAISE EXCEPTION 'Duplicate command'; END IF;
  RETURN result;
END $function$;


CREATE OR REPLACE FUNCTION journey_private.set_human_match_clock()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE n integer; prior integer; started timestamptz; deadline timestamptz;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF NOT (old.state->'game' ? 'clockHumanCount') THEN RETURN new; END IF;
   prior := (old.state->'game'->>'clockHumanCount')::integer;
   deadline := (old.state->'game'->>'matchDeadline')::timestamptz;
   IF old.state->'game'->>'overtimeStarted'='true' THEN
     new.state := jsonb_set(new.state,'{game,overtimeStarted}','true'::jsonb);
   ELSIF new.state->'game'->>'overtimeStarted'='true' THEN
     IF clock_timestamp()<deadline THEN RAISE EXCEPTION 'Extra time can only start at the deadline.'; END IF;
     deadline := deadline + interval '5 minutes';
   END IF;
 ELSE
   prior := 0;
   SELECT started_at INTO STRICT started FROM public.arena_rooms WHERE id=new.room_id;
   deadline := started;
 END IF;
 SELECT count(distinct p->>'id') INTO n FROM jsonb_array_elements(new.state->'game'->'players') p WHERE p->>'id' <> '00000000-0000-0000-0000-000000000000';
 n := greatest(prior, least(4,greatest(1,n)));
 new.state := jsonb_set(new.state,'{game,clockHumanCount}',to_jsonb(n));
 new.state := jsonb_set(new.state,'{game,matchDeadline}',to_jsonb(deadline + (n-prior)*interval '20 minutes'));
 RETURN new;
END;
$$;
CREATE OR REPLACE FUNCTION journey_private.guard_match_close()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE top_ties integer;
BEGIN
 IF old.state->'game'->>'status'='playing' AND clock_timestamp()>=(old.state->'game'->>'matchDeadline')::timestamptz THEN
   IF coalesce(old.state->'game'->>'overtimeStarted','false')<>'true'
     AND new.state->'game'->>'overtimeStarted'='true'
     AND new.state->'game'->>'status'='playing'
     AND (new.state->'game'->>'matchDeadline')::timestamptz=(old.state->'game'->>'matchDeadline')::timestamptz+interval '5 minutes'
     AND (new.state #- '{game,version}' #- '{game,matchDeadline}' #- '{game,overtimeStarted}') =
         (old.state #- '{game,version}' #- '{game,matchDeadline}' #- '{game,overtimeStarted}') THEN
     SELECT count(*) INTO top_ties FROM (
       SELECT rank() OVER (ORDER BY greatest(0,coalesce((p->>'score')::numeric,(p->>'correctAnswers')::numeric,0)) DESC) place
       FROM jsonb_array_elements(old.state->'game'->'players') p WHERE NOT(p ? 'forfeitedPoints')
     ) ranked WHERE place=1;
     IF top_ties>=2 THEN RETURN new; END IF;
   END IF;
   IF new.state->'game'->>'status' IS DISTINCT FROM 'finished' OR new.state->'game'->>'closedByClock' IS DISTINCT FROM 'true' THEN
     RAISE EXCEPTION 'The Journey match advanced at the closing deadline.' USING errcode='PT409';
   END IF;
 END IF;
 RETURN new;
END;
$$;
