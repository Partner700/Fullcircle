
CREATE TABLE IF NOT EXISTS private.intertent_tournament_substitutions (
  championship_id uuid NOT NULL REFERENCES private.intertent_championships(id),
  tent_id uuid NOT NULL REFERENCES public.tents(id),
  outgoing_id uuid NOT NULL REFERENCES public.profiles(id),
  incoming_id uuid NOT NULL REFERENCES public.profiles(id),
  sentry_id uuid NOT NULL REFERENCES public.profiles(id),
  substitution_limit integer NOT NULL CHECK(substitution_limit>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(championship_id,outgoing_id),
  UNIQUE(championship_id,incoming_id),
  CHECK(outgoing_id<>incoming_id)
);
ALTER TABLE private.intertent_tournament_substitutions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.intertent_tournament_substitutions FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.intertent_tournament_substitution_options(p_championship uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE tid uuid; d private.intertent_duel_competitions%ROWTYPE; roster uuid[]; slots uuid[]; cap integer; used integer; active boolean;
BEGIN
 SELECT t.id INTO tid FROM public.tents t JOIN private.intertent_championships c ON c.id=p_championship AND c.camp_id=private.scripture_question_camp(p_actor) WHERE t.sentry_id=p_actor AND c.status IN ('scheduled','playing') AND EXISTS(SELECT 1 FROM public.role_assignments a WHERE a.user_id=p_actor AND a.role='sentry' AND a.status IN ('active','approved')) AND EXISTS(SELECT 1 FROM private.intertent_fixtures f JOIN private.intertent_duel_roles dr ON dr.fixture_id=f.id WHERE f.championship_id=c.id AND t.id IN(dr.home_tent_id,dr.away_tent_id)) LIMIT 1;
 IF tid IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO d FROM private.intertent_duel_competitions WHERE championship_id=p_championship;
 SELECT coalesce(array_agg(DISTINCT x.id),ARRAY[]::uuid[]) INTO slots FROM (SELECT u.id FROM private.intertent_fixtures f JOIN private.intertent_duel_roles dr ON dr.fixture_id=f.id CROSS JOIN LATERAL unnest(f.player_ids) u(id) WHERE f.championship_id=p_championship AND (f.sides->>u.id::text)::uuid=tid UNION SELECT s.incoming_id FROM private.intertent_tournament_substitutions s WHERE s.championship_id=p_championship AND s.tent_id=tid) x WHERE NOT(x.id=ANY(d.excluded_player_ids));
 SELECT count(*),max(substitution_limit) INTO used,cap FROM private.intertent_tournament_substitutions WHERE championship_id=p_championship AND tent_id=tid;
 cap:=coalesce(cap,cardinality(slots));
 roster:=coalesce((SELECT array_agg(value::uuid) FROM jsonb_array_elements_text(d.representative_rosters->tid::text)),ARRAY[]::uuid[]);
 SELECT EXISTS(SELECT 1 FROM private.intertent_fixtures f JOIN private.intertent_duel_roles dr ON dr.fixture_id=f.id JOIN public.arena_rooms r ON r.id=f.room_id WHERE f.championship_id=p_championship AND tid IN(dr.home_tent_id,dr.away_tent_id) AND f.result IS NULL AND (r.status='playing' OR (r.status='waiting' AND EXISTS(SELECT 1 FROM public.arena_participants a WHERE a.room_id=r.id)))) INTO active;
 RETURN jsonb_build_object('tent_id',tid,'limit',cap,'used',used,'remaining',greatest(0,cap-used),'active',active,
 'outgoing',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name) ORDER BY p.display_name),'[]') FROM public.profiles p WHERE p.id=ANY(slots)),
 'incoming',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name) ORDER BY p.display_name),'[]') FROM public.tent_members m JOIN public.profiles p ON p.id=m.user_id WHERE m.tent_id=tid AND m.role='cadet' AND private.intertent_duel_rep_allowed(p.id,tid,roster,d.excluded_player_ids,tid=ANY(d.unqualified_tent_ids)) AND NOT EXISTS(SELECT 1 FROM private.intertent_fixtures f WHERE f.championship_id=p_championship AND p.id=ANY(f.player_ids))));
END $$;
REVOKE ALL ON FUNCTION private.intertent_tournament_substitution_options(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.get_intertent_tournament_substitution_options(p_championship uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
 RETURN private.intertent_tournament_substitution_options(p_championship,auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.get_intertent_tournament_substitution_options(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_intertent_tournament_substitution_options(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.substitute_intertent_tournament_player(p_championship uuid,p_outgoing uuid,p_incoming uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); opts jsonb; tid uuid; f private.intertent_fixtures%ROWTYPE; r public.arena_rooms%ROWTYPE; ids uuid[];
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
 PERFORM 1 FROM private.intertent_championships WHERE id=p_championship AND status IN ('scheduled','playing') FOR UPDATE;
 opts:=private.intertent_tournament_substitution_options(p_championship,actor);
 IF opts IS NULL OR (opts->>'remaining')::int<1 OR (opts->>'active')::boolean THEN RAISE EXCEPTION 'No tournament substitution is available while a match is active or after the limit is reached.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(opts->'outgoing') x WHERE x->>'id'=p_outgoing::text) OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(opts->'incoming') x WHERE x->>'id'=p_incoming::text) THEN RAISE EXCEPTION 'Select an eligible new representative and an active tournament player.'; END IF;
 tid:=(opts->>'tent_id')::uuid;
 -- Lock every unfinished fixture of the tent and recheck the live-room state.
 FOR f IN SELECT x.* FROM private.intertent_fixtures x JOIN private.intertent_duel_roles d ON d.fixture_id=x.id WHERE x.championship_id=p_championship AND x.result IS NULL AND tid IN(d.home_tent_id,d.away_tent_id) ORDER BY x.sequence FOR UPDATE OF x LOOP
   IF f.room_id IS NOT NULL THEN
     SELECT * INTO STRICT r FROM public.arena_rooms WHERE id=f.room_id FOR UPDATE;
     IF r.status NOT IN ('waiting','expired','cancelled') OR (r.status='waiting' AND EXISTS(SELECT 1 FROM public.arena_participants WHERE room_id=r.id)) THEN RAISE EXCEPTION 'A match is active or already entered.'; END IF;
   END IF;
   IF p_outgoing=ANY(f.player_ids) THEN
     ids:=array_replace(f.player_ids,p_outgoing,p_incoming);
     UPDATE private.intertent_fixtures SET player_ids=ids,sides=(sides-p_outgoing::text)||jsonb_build_object(p_incoming::text,tid::text) WHERE id=f.id;
     IF f.room_id IS NOT NULL THEN
       UPDATE public.arena_scheduled_matches SET player_ids=ids WHERE room_id=f.room_id;
       UPDATE public.arena_rooms SET tagged_user_ids=ids,creator_id=CASE WHEN creator_id=p_outgoing THEN p_incoming ELSE creator_id END WHERE id=f.room_id;
       DELETE FROM public.arena_viewers WHERE room_id=f.room_id AND user_id=p_incoming;
     END IF;
   END IF;
 END LOOP;
 INSERT INTO private.intertent_tournament_substitutions(championship_id,tent_id,outgoing_id,incoming_id,sentry_id,substitution_limit) VALUES(p_championship,tid,p_outgoing,p_incoming,actor,(opts->>'limit')::int);
 UPDATE private.intertent_duel_competitions SET excluded_player_ids=array_append(excluded_player_ids,p_outgoing) WHERE championship_id=p_championship;
 UPDATE private.intertent_duel_roles d SET excluded_player_ids=array_append(d.excluded_player_ids,p_outgoing) FROM private.intertent_fixtures f WHERE f.id=d.fixture_id AND f.championship_id=p_championship AND f.result IS NULL;
 -- Transfer the tournament standings credit, never the historical match lineup or wallet figs.
 UPDATE private.intertent_results r SET user_id=p_incoming FROM private.intertent_fixtures f WHERE r.fixture_id=f.id AND f.championship_id=p_championship AND r.user_id=p_outgoing AND r.tent_id=tid;
 PERFORM public.notify_user(p_incoming,actor,'arena','Tournament representative changed','You inherit the outgoing representative’s tournament points and remaining fixtures.','arena',jsonb_build_object('championship_id',p_championship));
 PERFORM public.notify_user(p_outgoing,actor,'arena','Tournament representative changed','Your tournament seat has been permanently reassigned.','arena',jsonb_build_object('championship_id',p_championship));
END $$;
REVOKE ALL ON FUNCTION public.substitute_intertent_tournament_player(uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.substitute_intertent_tournament_player(uuid,uuid,uuid) TO authenticated;

CREATE UNIQUE INDEX IF NOT EXISTS intertent_tent_absence_once ON public.denarii_ledger_entries(user_id,source_reference) WHERE source_type='admin_adjustment' AND source_reference LIKE 'intertent-tent-absence:%';

CREATE OR REPLACE FUNCTION public.commit_intertent_duel_substitution(p_room_id uuid, p_sentry_id uuid, p_replacement_id uuid, p_expected_version integer, p_next_state jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN RAISE EXCEPTION 'Substitutions are only permitted between tournament matches.'; END; $function$;
CREATE OR REPLACE FUNCTION public.get_intertent_championships()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor uuid:=auth.uid(); camp bigint; manager boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to view the championship.'; END IF;
  camp:=private.scripture_question_camp(actor); manager:=public.is_instructor(actor);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'status',c.status,'opening_at',c.opening_at,'can_manage',manager,'duel',EXISTS(SELECT 1 FROM private.intertent_duel_competitions d WHERE d.championship_id=c.id),
    'champion',coalesce((SELECT t.name FROM private.intertent_duel_competitions d JOIN public.tents t ON t.id=d.champion_tent_id WHERE d.championship_id=c.id),(SELECT display_name FROM public.profiles WHERE id=c.champion_id)),
    'finalist_tent_name',(SELECT t.name FROM private.intertent_duel_competitions d JOIN public.tents t ON t.id=d.finalist_tent_id WHERE d.championship_id=c.id),
    'player_rankings',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'number',p.player_number,'tent',t.name,'points',coalesce((SELECT sum(rr.points) FROM private.intertent_results rr JOIN private.intertent_fixtures ff ON ff.id=rr.fixture_id WHERE ff.championship_id=c.id AND rr.user_id=p.id),0),'figs',coalesce((SELECT sum(a.figs_earned) FROM public.arena_participants a JOIN private.intertent_fixtures ff ON ff.room_id=a.room_id WHERE ff.championship_id=c.id AND ff.result IS NOT NULL AND a.user_id=p.id),0),'removed',EXISTS(SELECT 1 FROM private.intertent_tournament_substitutions ss WHERE ss.championship_id=c.id AND ss.outgoing_id=p.id)) ORDER BY p.display_name),'[]') FROM (SELECT DISTINCT u.id,(f.sides->>u.id::text)::uuid AS tent_id FROM private.intertent_fixtures f CROSS JOIN LATERAL unnest(f.player_ids) u(id) WHERE f.championship_id=c.id UNION SELECT ss.incoming_id,ss.tent_id FROM private.intertent_tournament_substitutions ss WHERE ss.championship_id=c.id UNION SELECT ss.outgoing_id,ss.tent_id FROM private.intertent_tournament_substitutions ss WHERE ss.championship_id=c.id) players JOIN public.profiles p ON p.id=players.id JOIN public.tents t ON t.id=players.tent_id),
    'eligibility',CASE WHEN manager AND c.status='draft' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',p.id,'name',p.display_name,'qualified',private.intertent_qualified(p.id)) ORDER BY p.display_name),'[]') FROM public.profiles p WHERE p.id IN (SELECT DISTINCT u FROM private.intertent_fixtures f CROSS JOIN LATERAL unnest(f.player_ids) u WHERE f.championship_id=c.id)) ELSE '[]'::jsonb END,
    'standings',(SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',r.user_id,'name',p.display_name,'tent_id',r.tent_id,'tent_name',t.name,'matches',r.matches,'points',r.points,'average',round(r.average,3)) ORDER BY r.average DESC,r.answers DESC,r.score DESC,r.user_id),'[]') FROM private.intertent_rank(c.id,'group') r JOIN public.profiles p ON p.id=r.user_id JOIN public.tents t ON t.id=r.tent_id),
    'semifinal_standings',(SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',r.user_id,'name',p.display_name,'tent_id',r.tent_id,'tent_name',t.name,'matches',r.matches,'points',r.points) ORDER BY r.points DESC,r.answers DESC,r.score DESC,r.user_id),'[]') FROM private.intertent_rank(c.id,'semi') r JOIN public.profiles p ON p.id=r.user_id JOIN public.tents t ON t.id=r.tent_id),
    'fixtures',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'sequence',f.sequence,'stage',f.stage,'group_key',f.group_key,'leg',f.leg,'planned_at',f.planned_at,'room_id',f.room_id,'room_status',room.status,'journey_character_slug',CASE WHEN f.sequence>=18 AND room.status IS DISTINCT FROM 'playing' AND f.result IS NULL THEN NULL ELSE f.journey_character_slug END,'journey_secret',f.sequence>=18 AND room.status IS DISTINCT FROM 'playing' AND f.result IS NULL,'result',f.result,'home_tent_id',(SELECT d.home_tent_id FROM private.intertent_duel_roles d WHERE d.fixture_id=f.id),'away_tent_id',(SELECT d.away_tent_id FROM private.intertent_duel_roles d WHERE d.fixture_id=f.id),
      'sides',(SELECT coalesce(jsonb_agg(jsonb_build_object('tent_id',s.tent_id,'tent_name',s.tent_name,'players',s.players) ORDER BY s.first_slot),'[]') FROM (SELECT t.id tent_id,t.name tent_name,min(u.slot) first_slot,jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'player_number',p.player_number) ORDER BY u.slot) players FROM unnest(f.player_ids) WITH ORDINALITY u(uid,slot) JOIN public.profiles p ON p.id=u.uid JOIN public.tents t ON t.id=(f.sides->>u.uid::text)::uuid GROUP BY t.id,t.name) s)) ORDER BY f.sequence),'[]') FROM private.intertent_fixtures f LEFT JOIN public.arena_rooms room ON room.id=f.room_id WHERE f.championship_id=c.id AND (c.title NOT LIKE '%(archived)%' OR f.result IS NOT NULL))
  ) ORDER BY c.created_at DESC) FROM (SELECT * FROM private.intertent_championships WHERE camp_id=camp AND title<>'Superseded fixture schedule (archived)' ORDER BY created_at DESC LIMIT 4) c),'[]');
END; $function$
;
CREATE OR REPLACE FUNCTION private.process_intertent_late_penalties()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  fixture record;
  absent_player uuid;
  processed integer := 0;
  reference_key text;
  member_penalty record;
BEGIN
  FOR fixture IN
    SELECT f.id AS fixture_id, f.player_ids, r.id AS room_id, r.started_at
    FROM private.intertent_fixtures f
    JOIN public.arena_rooms r ON r.id=f.room_id
    JOIN public.arena_journey_games g ON g.room_id=r.id
    WHERE r.status IN ('playing','completed')
      AND r.started_at IS NOT NULL
      AND r.started_at + interval '15 minutes' <= now()
      AND f.result IS DISTINCT FROM '[]'::jsonb
      AND (g.turn_number > 0 OR EXISTS (
        SELECT 1 FROM public.arena_journey_commands c WHERE c.room_id=r.id
      ))
      AND (r.status='completed' OR EXISTS (
        SELECT 1 FROM public.arena_journey_commands c
        WHERE c.room_id=r.id AND c.created_at >= now() - interval '10 minutes'
      ))
      -- Ignore fully settled rooms before taking any locks. A repeated cron
      -- execution must not revisit rooms without an outstanding late player.
      AND EXISTS (
        SELECT 1
        FROM unnest(f.player_ids) AS scheduled(player_id)
        WHERE NOT EXISTS (
          SELECT 1 FROM public.arena_participants a
          WHERE a.room_id=r.id AND a.user_id=scheduled.player_id
            AND a.joined_at <= r.started_at + interval '15 minutes'
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.denarii_ledger_entries d
          WHERE d.user_id=scheduled.player_id AND d.source_type='admin_adjustment'
            AND d.source_reference='intertent-late-final:' || r.id::text
        )
      )
    ORDER BY r.started_at, r.id
  LOOP
    PERFORM 1 FROM public.arena_rooms WHERE id=fixture.room_id FOR UPDATE;
    reference_key := 'intertent-late-final:' || fixture.room_id::text;
    FOR absent_player IN
      SELECT player_id
      FROM unnest(fixture.player_ids) AS player_id
      WHERE NOT EXISTS (
        SELECT 1 FROM public.arena_participants a
        WHERE a.room_id=fixture.room_id AND a.user_id=player_id
          AND a.joined_at <= fixture.started_at + interval '15 minutes'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.denarii_ledger_entries d
        WHERE d.user_id=player_id AND d.source_type='admin_adjustment'
          AND d.source_reference=reference_key
      )
    LOOP
      BEGIN
        INSERT INTO public.denarii_ledger_entries
          (user_id,amount,source_type,source_reference,description)
        VALUES (absent_player,-5000,'admin_adjustment',reference_key,
                'Inter-Tent Championship · joined after 15-minute grace period')
        ON CONFLICT DO NOTHING;
        IF FOUND THEN processed := processed + 1; END IF;
      EXCEPTION WHEN raise_exception THEN
        RAISE WARNING 'Late Arena penalty could not be collected for fixture %',fixture.fixture_id;
      END;
    END LOOP;
  END LOOP;
  -- Award a collected no-show penalty only to the opponent who actually attended.
  -- Late joiners retain their original fee; a completed fixture is required.
  INSERT INTO public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
  SELECT opponent.player_id,5000,'arena_reward','scheduled:intertent-no-show:'||f.room_id::text,'Inter-Tent opponent no-show compensation'
  FROM private.intertent_fixtures f
  JOIN private.intertent_duel_roles d ON d.fixture_id=f.id
  JOIN public.arena_rooms r ON r.id=f.room_id
  CROSS JOIN LATERAL unnest(f.player_ids) AS absent(player_id)
  CROSS JOIN LATERAL unnest(f.player_ids) AS opponent(player_id)
  WHERE f.planned_at >= '2026-12-03 00:00:00+01'::timestamptz
    AND r.status='completed' AND f.result IS NOT NULL AND r.winner_id=opponent.player_id
    AND absent.player_id<>opponent.player_id
    AND EXISTS(SELECT 1 FROM public.arena_participants a WHERE a.room_id=r.id AND a.user_id=opponent.player_id)
    AND NOT EXISTS(SELECT 1 FROM public.arena_participants a WHERE a.room_id=r.id AND a.user_id=absent.player_id)
    AND EXISTS(SELECT 1 FROM public.denarii_ledger_entries l WHERE l.user_id=absent.player_id AND l.source_type='admin_adjustment' AND l.amount=-5000 AND l.source_reference='intertent-late-final:'||r.id::text)
    AND NOT EXISTS(SELECT 1 FROM public.denarii_ledger_entries l WHERE l.user_id=absent.player_id AND l.source_type='admin_adjustment' AND l.source_reference IN ('intertent-premature-refund:'||r.id::text,'intertent-cancel-refund:'||r.id::text))
  ON CONFLICT DO NOTHING;
  FOR member_penalty IN
    SELECT DISTINCT f.room_id, members.user_id
    FROM private.intertent_fixtures f JOIN private.intertent_duel_roles d ON d.fixture_id=f.id
    JOIN public.arena_rooms r ON r.id=f.room_id
    JOIN public.arena_journey_games g ON g.room_id=r.id
    CROSS JOIN LATERAL unnest(f.player_ids) absent(id)
    CROSS JOIN LATERAL (SELECT m.user_id FROM public.tent_members m WHERE m.tent_id=(f.sides->>absent.id::text)::uuid AND m.joined_at<=r.started_at UNION SELECT t.sentry_id FROM public.tents t WHERE t.id=(f.sides->>absent.id::text)::uuid AND t.sentry_id IS NOT NULL) members
    WHERE f.planned_at>='2026-12-03 00:00:00+01'::timestamptz AND r.status='completed' AND f.result IS NOT NULL AND r.started_at+interval '15 minutes'<=now()
      AND (g.turn_number>0 OR EXISTS(SELECT 1 FROM public.arena_journey_commands cmd WHERE cmd.room_id=r.id))
      AND r.winner_id IS NOT NULL AND r.winner_id<>absent.id
      AND EXISTS(SELECT 1 FROM public.arena_participants a WHERE a.room_id=r.id AND a.user_id=r.winner_id)
      AND NOT EXISTS(SELECT 1 FROM public.arena_participants a WHERE a.room_id=r.id AND a.user_id=absent.id)
      AND NOT EXISTS(SELECT 1 FROM public.denarii_ledger_entries l WHERE l.user_id=members.user_id AND l.source_type='admin_adjustment' AND l.source_reference='intertent-tent-absence:'||f.room_id::text)
  LOOP
    BEGIN
      INSERT INTO public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
      VALUES(member_penalty.user_id,-500,'admin_adjustment','intertent-tent-absence:'||member_penalty.room_id::text,'Inter-Tent Championship · tent no-show penalty') ON CONFLICT DO NOTHING;
    EXCEPTION WHEN raise_exception THEN RAISE WARNING 'Tent absence penalty could not be collected for room %',member_penalty.room_id;
    END;
  END LOOP;
  RETURN processed;
END;
$function$
;
