CREATE OR REPLACE FUNCTION private.intertent_duel_advance(p_championship uuid, p_fixture uuid, p_winner uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE f private.intertent_fixtures%ROWTYPE; d private.intertent_duel_competitions%ROWTYPE; ranking uuid[]; next_f record; opponent uuid; bonus_player uuid; winning_tent uuid;
BEGIN
  SELECT * INTO STRICT f FROM private.intertent_fixtures WHERE id=p_fixture;
  SELECT * INTO STRICT d FROM private.intertent_duel_competitions WHERE championship_id=p_championship FOR UPDATE;
  IF f.stage='semi' THEN
    INSERT INTO public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
    VALUES(p_winner,4000,'arena_reward','scheduled:intertent-semi:'||f.id::text,'Inter-Tent semifinal leg winner') ON CONFLICT DO NOTHING;
  END IF;
  IF f.stage='final' THEN
    winning_tent:=(f.sides->>p_winner::text)::uuid;
    INSERT INTO public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
    VALUES(p_winner,300000,'arena_reward','scheduled:intertent-final:'||p_championship::text,'Inter-Tent Championship final prize') ON CONFLICT DO NOTHING;
    INSERT INTO public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
    SELECT DISTINCT m.user_id,5000,'arena_reward','scheduled:intertent-tent:'||p_championship::text,'Championship winning tent bonus'
    FROM public.tent_members m WHERE m.tent_id=winning_tent AND m.role='cadet'
    ON CONFLICT DO NOTHING;
    INSERT INTO public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
    SELECT t.sentry_id,10000,'arena_reward','scheduled:intertent-sentry:'||p_championship::text,'Championship winning sentry bonus'
    FROM public.tents t WHERE t.id=winning_tent AND t.sentry_id IS NOT NULL ON CONFLICT DO NOTHING;
    UPDATE private.intertent_duel_competitions SET champion_tent_id=(f.sides->>p_winner::text)::uuid WHERE championship_id=p_championship;
    UPDATE private.intertent_championships SET status='completed',champion_id=p_winner WHERE id=p_championship;
    RETURN;
  END IF;
  IF EXISTS(SELECT 1 FROM private.intertent_fixtures WHERE championship_id=p_championship AND stage=f.stage AND result IS NULL) THEN RETURN; END IF;
  SELECT array_agg(tent_id ORDER BY points DESC,score DESC,answers DESC,tent_id) INTO ranking FROM (
    SELECT r.tent_id,sum(r.points) points,sum(r.score) score,sum(r.answers) answers FROM private.intertent_results r JOIN private.intertent_fixtures x ON x.id=r.fixture_id WHERE x.championship_id=p_championship AND x.stage=f.stage GROUP BY r.tent_id
  ) ranked;
  IF f.stage='group' THEN
    IF cardinality(ranking)<>3 THEN RAISE EXCEPTION 'Three tent standings required.'; END IF;
    UPDATE private.intertent_duel_competitions SET finalist_tent_id=ranking[1] WHERE championship_id=p_championship;
    bonus_player:=private.intertent_duel_pick(p_championship,ranking[1]);
    IF bonus_player IS NOT NULL THEN
      INSERT INTO public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
      VALUES(bonus_player,10000,'arena_reward','scheduled:intertent-group:'||p_championship::text,'Inter-Tent group stage winning representative') ON CONFLICT DO NOTHING;
    END IF;
    FOR next_f IN SELECT id,leg FROM private.intertent_fixtures WHERE championship_id=p_championship AND stage='semi' AND room_id IS NULL ORDER BY leg LOOP
      PERFORM private.intertent_duel_seed(next_f.id,CASE WHEN next_f.leg=1 THEN ranking[2] ELSE ranking[3] END,CASE WHEN next_f.leg=1 THEN ranking[3] ELSE ranking[2] END);
      IF EXISTS(SELECT 1 FROM private.intertent_fixtures WHERE id=next_f.id AND planned_at>now()) THEN
        BEGIN PERFORM private.intertent_create_room(next_f.id); EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Duel fixture % needs scheduling: %',next_f.id,SQLERRM; END;
      END IF;
    END LOOP;
  ELSE
    IF cardinality(ranking)<>2 OR d.finalist_tent_id IS NULL THEN RAISE EXCEPTION 'Semifinal standings incomplete.'; END IF;
    FOR next_f IN SELECT id FROM private.intertent_fixtures WHERE championship_id=p_championship AND stage='final' AND room_id IS NULL LOOP
      PERFORM private.intertent_duel_seed(next_f.id,d.finalist_tent_id,ranking[1]);
      IF EXISTS(SELECT 1 FROM private.intertent_fixtures WHERE id=next_f.id AND planned_at>now()) THEN
        BEGIN PERFORM private.intertent_create_room(next_f.id); EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Duel final % needs scheduling: %',next_f.id,SQLERRM; END;
      END IF;
    END LOOP;
  END IF;
END $function$;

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
  RETURN processed;
END;
$function$;
