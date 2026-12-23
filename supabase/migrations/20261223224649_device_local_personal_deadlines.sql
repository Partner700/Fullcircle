-- Device zones take effect prospectively; prior days preserve their original deadlines.
CREATE TABLE private.personal_deadline_timezones (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  effective_date date NOT NULL,
  timezone text NOT NULL,
  starts_at timestamptz NOT NULL,
  PRIMARY KEY(user_id,effective_date)
);
ALTER TABLE private.personal_deadline_timezones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.personal_deadline_timezones FROM PUBLIC, anon, authenticated;
CREATE INDEX personal_deadline_timezones_start_idx ON private.personal_deadline_timezones(user_id,starts_at DESC);

CREATE FUNCTION private.deadline_zone_for_date(p_user uuid,p_day date)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT z.timezone FROM private.personal_deadline_timezones z WHERE z.user_id=p_user AND z.effective_date<=p_day ORDER BY z.effective_date DESC LIMIT 1),'Africa/Douala');
$$;
CREATE FUNCTION private.deadline_zone_at(p_user uuid,p_at timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT z.timezone FROM private.personal_deadline_timezones z WHERE z.user_id=p_user AND z.starts_at<=p_at ORDER BY z.starts_at DESC LIMIT 1),'Africa/Douala');
$$;
CREATE FUNCTION private.deadline_day_at(p_user uuid,p_at timestamptz)
RETURNS date LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT least(timezone(private.deadline_zone_at(p_user,p_at),p_at)::date,
   coalesce((SELECT min(z.effective_date)-1 FROM private.personal_deadline_timezones z WHERE z.user_id=p_user AND z.starts_at>p_at),'infinity'::date));
$$;
CREATE FUNCTION private.deadline_day_start(p_user uuid,p_day date)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT greatest(p_day::timestamp AT TIME ZONE private.deadline_zone_for_date(p_user,p_day),
   coalesce((SELECT z.starts_at FROM private.personal_deadline_timezones z WHERE z.user_id=p_user AND z.effective_date=p_day),'-infinity'::timestamptz));
$$;
CREATE FUNCTION private.deadline_9pm(p_user uuid,p_day date)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT (p_day+time '21:00') AT TIME ZONE private.deadline_zone_for_date(p_user,p_day);
$$;
CREATE FUNCTION private.deadline_day_shortened(p_user uuid,p_day date)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (SELECT 1 FROM private.personal_deadline_timezones z WHERE z.user_id=p_user AND z.effective_date=p_day AND z.starts_at>=private.deadline_9pm(p_user,p_day));
$$;
REVOKE EXECUTE ON FUNCTION private.deadline_zone_for_date(uuid,date), private.deadline_zone_at(uuid,timestamptz),
 private.deadline_day_at(uuid,timestamptz), private.deadline_day_start(uuid,date), private.deadline_9pm(uuid,date),
 private.deadline_day_shortened(uuid,date) FROM PUBLIC,anon,authenticated;

-- Only the authenticated user can report their device timezone. Server timestamps remain authoritative.
CREATE FUNCTION public.sync_my_deadline_timezone(p_timezone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); v_now timestamptz; active_zone text; target text:=btrim(p_timezone);
  effective_day date; activation timestamptz; next_zone text; next_day date; next_at timestamptz;
BEGIN
  IF uid IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=uid) THEN RAISE EXCEPTION 'Authentication and profile required.'; END IF;
  IF target IS NULL OR length(target)>80 OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name=target) THEN RAISE EXCEPTION 'Unknown device time zone.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('deadline-timezone:'||uid::text,0));
  v_now:=clock_timestamp();
  active_zone:=private.deadline_zone_at(uid,v_now);
  SELECT z.timezone,z.effective_date,z.starts_at INTO next_zone,next_day,next_at
    FROM private.personal_deadline_timezones z WHERE z.user_id=uid AND z.starts_at>v_now ORDER BY z.starts_at LIMIT 1;
  IF target IS DISTINCT FROM coalesce(next_zone,active_zone) THEN
    DELETE FROM private.personal_deadline_timezones WHERE user_id=uid AND starts_at>v_now;
    IF target<>active_zone THEN
      effective_day:=greatest(timezone(active_zone,v_now)::date, timezone(target,v_now)::date)+1;
      activation:=greatest(effective_day::timestamp AT TIME ZONE active_zone,effective_day::timestamp AT TIME ZONE target);
      INSERT INTO private.personal_deadline_timezones(user_id,effective_date,timezone,starts_at)
        VALUES(uid,effective_day,target,activation);
    END IF;
  END IF;
  SELECT z.timezone,z.effective_date,z.starts_at INTO next_zone,next_day,next_at
    FROM private.personal_deadline_timezones z WHERE z.user_id=uid AND z.starts_at>v_now ORDER BY z.starts_at LIMIT 1;
  RETURN jsonb_build_object('server_now',v_now,'timezone',active_zone,'record_date',private.deadline_day_at(uid,v_now),
    'next_timezone',next_zone,'next_date',next_day,'next_starts_at',next_at);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.sync_my_deadline_timezone(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sync_my_deadline_timezone(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.refresh_user_streak_snapshot(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today date := private.deadline_day_at(p_user_id,now());
  v_snapshot_id uuid;
  v_tent_id uuid;
  v_tent_house_id text;
  v_streak record;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles profile WHERE profile.id = p_user_id
  ) THEN
    RETURN jsonb_build_object('refreshed', false, 'reason', 'profile_not_found');
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('full-circle-streak-snapshot:' || p_user_id::text, 0)
  );

  SELECT * INTO v_streak
  FROM public.get_authoritative_streak(p_user_id)
  LIMIT 1;

  SELECT member.tent_id, tent.tent_house_id
  INTO v_tent_id, v_tent_house_id
  FROM public.tent_members member
  LEFT JOIN public.tents tent ON tent.id = member.tent_id
  WHERE member.user_id = p_user_id
  ORDER BY member.joined_at DESC NULLS LAST
  LIMIT 1;

  INSERT INTO public.streakboard_snapshots AS published(
    snapshot_date,
    user_id,
    tent_id,
    tent_house_id,
    current_streak,
    longest_streak
  ) VALUES (
    v_today,
    p_user_id,
    v_tent_id,
    v_tent_house_id,
    coalesce(v_streak.current_streak, 0),
    coalesce(v_streak.longest_streak, 0)
  )
  ON CONFLICT (snapshot_date, user_id) DO UPDATE
  SET tent_id = coalesce(EXCLUDED.tent_id, published.tent_id),
      tent_house_id = coalesce(EXCLUDED.tent_house_id, published.tent_house_id),
      current_streak = EXCLUDED.current_streak,
      longest_streak = greatest(
        coalesce(published.longest_streak, 0),
        coalesce(EXCLUDED.longest_streak, 0),
        coalesce(EXCLUDED.current_streak, 0)
      )
  RETURNING id INTO v_snapshot_id;

  RETURN jsonb_build_object(
    'refreshed', true,
    'user_id', p_user_id,
    'snapshot_id', v_snapshot_id,
    'snapshot_date', v_today,
    'current_streak', coalesce(v_streak.current_streak, 0),
    'longest_streak', coalesce(v_streak.longest_streak, 0)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.streak_achievement_source(p_user_id uuid, p_achievement_date date)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today date := private.deadline_day_at(p_user_id,now());
BEGIN
  IF p_user_id IS NULL
    OR p_achievement_date IS NULL
    OR p_achievement_date > v_today
    OR NOT EXISTS (SELECT 1 FROM public.profiles profile WHERE profile.id = p_user_id)
  THEN
    RETURN NULL;
  END IF;

  IF public.streak_requirement_met(p_user_id, p_achievement_date) THEN
    RETURN 'earned';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.streak_achievement_verified_restorations verification
    WHERE verification.user_id = p_user_id
      AND verification.achievement_date = p_achievement_date
  ) THEN
    RETURN 'restored';
  END IF;

  -- Purchases, freezers, relic protection, and unsupported continuity edits
  -- may affect current_streak but never create demonstrated achievement.
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.compute_historical_longest_streak(p_user_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_start date;
  v_today date := private.deadline_day_at(p_user_id,now());
  v_check date;
  v_run integer := 0;
  v_longest integer := 0;
  v_snapshot_longest integer := 0;
BEGIN
  SELECT MIN(activity_date)
  INTO v_start
  FROM (
    SELECT dr.record_date AS activity_date
    FROM public.daily_records dr
    WHERE dr.user_id = p_user_id

    UNION ALL

    SELECT qs.session_date
    FROM public.quiz_attempts qa
    JOIN public.quiz_sessions qs ON qs.id = qa.quiz_session_id
    WHERE qa.user_id = p_user_id
      AND qs.quiz_type = 'saturday'

    UNION ALL

    SELECT sf.applied_to_date
    FROM public.streak_freezers sf
    WHERE sf.user_id = p_user_id
      AND sf.applied_to_date IS NOT NULL
  ) activity;

  IF v_start IS NOT NULL THEN
    FOR v_check IN
      SELECT generate_series(v_start, v_today, interval '1 day')::date
    LOOP
      IF NOT public.is_required_streak_day(v_check) THEN
        CONTINUE;
      END IF;

      IF public.is_streak_day_complete(p_user_id, v_check) THEN
        v_run := v_run + 1;
        v_longest := GREATEST(v_longest, v_run);
      ELSE
        v_run := 0;
      END IF;
    END LOOP;
  END IF;

  SELECT COALESCE(MAX(ss.longest_streak), 0)
  INTO v_snapshot_longest
  FROM public.streakboard_snapshots ss
  WHERE ss.user_id = p_user_id;

  RETURN GREATEST(v_longest, v_snapshot_longest);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rebase_forward_streak_from_manual_anchor(p_user_id uuid, p_effective_date date, p_current_streak integer, p_longest_streak integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today date := private.deadline_day_at(p_user_id,now());
  v_baseline_date date;
  v_state public.streak_forward_daily_states%ROWTYPE;
  v_later public.streak_forward_daily_states%ROWTYPE;
  v_current integer := greatest(coalesce(p_current_streak, 0), 0);
  v_longest integer := greatest(coalesce(p_longest_streak, 0), coalesce(p_current_streak, 0), 0);
  v_consecutive integer := 0;
  v_cumulative integer := 0;
  v_opening integer := 0;
BEGIN
  IF p_user_id IS NULL OR p_effective_date IS NULL OR p_effective_date > v_today THEN
    RETURN jsonb_build_object('rebased', false, 'reason', 'invalid_anchor');
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('full-circle-recovery-anchor:' || p_user_id::text, 0)
  );

  SELECT baseline.baseline_date
  INTO v_baseline_date
  FROM public.streak_forward_baselines baseline
  WHERE baseline.user_id = p_user_id
  FOR UPDATE;

  IF v_baseline_date IS NULL OR p_effective_date <= v_baseline_date THEN
    RETURN jsonb_build_object('rebased', false, 'reason', 'anchor_precedes_forward_engine');
  END IF;

  SELECT state.*
  INTO v_state
  FROM public.streak_forward_daily_states state
  WHERE state.user_id = p_user_id
    AND state.record_date = p_effective_date
  FOR UPDATE;

  IF FOUND THEN
    v_cumulative := v_state.cumulative_inactive;
    v_opening := greatest(v_current - 1, 0);
    UPDATE public.streak_forward_daily_states state
    SET opening_streak = v_opening,
        current_streak = v_current,
        longest_streak = greatest(state.longest_streak, v_longest, v_current),
        consecutive_inactive = 0,
        outcome = 'restored',
        restored = true,
        settled = true,
        evaluated_at = clock_timestamp()
    WHERE state.user_id = p_user_id
      AND state.record_date = p_effective_date;
  ELSE
    SELECT coalesce(previous.cumulative_inactive, baseline.cumulative_inactive, 0)
    INTO v_cumulative
    FROM public.streak_forward_baselines baseline
    LEFT JOIN LATERAL (
      SELECT state.cumulative_inactive
      FROM public.streak_forward_daily_states state
      WHERE state.user_id = p_user_id
        AND state.record_date < p_effective_date
      ORDER BY state.record_date DESC
      LIMIT 1
    ) previous ON true
    WHERE baseline.user_id = p_user_id;

    v_opening := greatest(v_current - 1, 0);
    INSERT INTO public.streak_forward_daily_states (
      user_id,
      record_date,
      opening_streak,
      current_streak,
      longest_streak,
      consecutive_inactive,
      cumulative_inactive,
      outcome,
      requirement_met,
      purchased,
      restored,
      protected,
      settled,
      evaluated_at
    ) VALUES (
      p_user_id,
      p_effective_date,
      v_opening,
      v_current,
      v_longest,
      0,
      v_cumulative,
      'restored',
      false,
      false,
      true,
      false,
      true,
      clock_timestamp()
    );
  END IF;

  FOR v_later IN
    SELECT state.*
    FROM public.streak_forward_daily_states state
    WHERE state.user_id = p_user_id
      AND state.record_date > p_effective_date
      AND state.record_date <= v_today
    ORDER BY state.record_date
    FOR UPDATE
  LOOP
    v_opening := v_current;
    v_cumulative := greatest(v_cumulative, v_later.cumulative_inactive);

    IF v_later.outcome IN ('earned', 'purchased', 'restored') THEN
      v_current := v_current + 1;
      v_consecutive := 0;
    ELSIF v_later.outcome = 'missed' THEN
      v_current := 0;
      v_consecutive := v_consecutive + 1;
    ELSIF v_later.outcome = 'frozen' THEN
      v_consecutive := 0;
    ELSIF v_later.outcome = 'pending' THEN
      v_consecutive := v_later.consecutive_inactive;
    END IF;

    v_longest := greatest(v_longest, v_later.longest_streak, v_current);
    UPDATE public.streak_forward_daily_states state
    SET opening_streak = v_opening,
        current_streak = v_current,
        longest_streak = v_longest,
        consecutive_inactive = v_consecutive,
        cumulative_inactive = v_cumulative,
        evaluated_at = clock_timestamp()
    WHERE state.user_id = p_user_id
      AND state.record_date = v_later.record_date;
  END LOOP;

  PERFORM public.refresh_user_streak_snapshot(p_user_id);
  RETURN jsonb_build_object(
    'rebased', true,
    'user_id', p_user_id,
    'effective_date', p_effective_date,
    'current_streak', v_current,
    'longest_streak', v_longest
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.activate_simons_purse(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_inventory public.relic_inventory%ROWTYPE;
  v_relic public.relic_types%ROWTYPE;
  v_today date := private.deadline_day_at(p_user_id,now());
  v_saturday date;
  v_protected_date date;
  v_protected_days integer := 0;
  v_row_id uuid;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'You can only use your own relics.';
  END IF;

  SELECT * INTO v_relic
  FROM public.relic_types
  WHERE slug = 'simons-purse';
  IF NOT FOUND THEN RAISE EXCEPTION 'Simon''s Purse was not found.'; END IF;

  SELECT * INTO v_inventory
  FROM public.relic_inventory
  WHERE user_id = p_user_id
    AND relic_type_id = v_relic.id
    AND quantity > 0
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'You do not own Simon''s Purse.'; END IF;

  v_saturday := v_today + ((6 - extract(dow FROM v_today)::integer + 7) % 7);
  IF v_saturday = v_today THEN v_saturday := v_today + 7; END IF;
  v_protected_date := v_today;

  WHILE v_protected_date < v_saturday AND v_protected_days < 5 LOOP
    IF extract(dow FROM v_protected_date) BETWEEN 1 AND 5
      AND NOT public.streak_requirement_met(p_user_id, v_protected_date) THEN
      SELECT id INTO v_row_id
      FROM public.streak_freezers
      WHERE user_id = p_user_id
        AND applied_to_date = v_protected_date
        AND used_at IS NULL
      ORDER BY CASE WHEN source = 'simons_purse' THEN 0 ELSE 1 END, purchased_at DESC
      LIMIT 1
      FOR UPDATE;

      IF FOUND THEN
        UPDATE public.streak_freezers
        SET source = 'simons_purse',
            freezer_type = 'daily',
            expires_at = v_saturday
        WHERE id = v_row_id;
      ELSE
        INSERT INTO public.streak_freezers (user_id, freezer_type, source, applied_to_date, expires_at)
        VALUES (p_user_id, 'daily', 'simons_purse', v_protected_date, v_saturday);
      END IF;

      v_protected_days := v_protected_days + 1;
    END IF;
    v_protected_date := v_protected_date + 1;
  END LOOP;

  IF v_protected_days = 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'effect', 'streak_shield_week',
      'protected_days', 0,
      'message', 'No unearned weekday before Saturday needs Simon''s Purse right now. Your relic was not used.'
    );
  END IF;

  UPDATE public.relic_inventory
  SET quantity = quantity - 1
  WHERE id = v_inventory.id;

  INSERT INTO public.relic_usage_log (user_id, relic_type_id, effect_applied)
  VALUES (p_user_id, v_relic.id, 'streak_shield_week:' || v_protected_days::text || ':no_double_day');

  RETURN jsonb_build_object(
    'success', true,
    'effect', 'streak_shield_week',
    'protected_days', v_protected_days,
    'message', 'Simon''s Purse protected ' || v_protected_days || ' unearned weekday(s) before Saturday.'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.use_simons_coin(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_relic_id uuid;
  v_inventory_id uuid;
  v_today date := private.deadline_day_at(p_user_id,now());
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'You can only use your own relics.';
  END IF;

  IF extract(dow FROM v_today) NOT BETWEEN 1 AND 5 THEN
    RETURN jsonb_build_object(
      'success', false,
      'effect', 'streak_coin_day',
      'protected_date', v_today,
      'message', 'Simon''s Coin is used only for an uncompleted weekday.'
    );
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('full-circle-simons-coin:' || p_user_id::text || ':' || v_today::text, 0)
  );

  IF public.streak_requirement_met(p_user_id, v_today) THEN
    RETURN jsonb_build_object(
      'success', false,
      'effect', 'streak_coin_day',
      'protected_date', v_today,
      'message', 'Today is already earned. Simon''s Coin was not used.'
    );
  END IF;

  IF public.streak_day_is_purchased(p_user_id, v_today) THEN
    RETURN jsonb_build_object(
      'success', false,
      'effect', 'streak_coin_day',
      'protected_date', v_today,
      'message', 'A Simon streak day is already active today. Your coin was not used.'
    );
  END IF;

  SELECT relic.id INTO v_relic_id
  FROM public.relic_types relic
  WHERE relic.slug = 'simons-coin';
  IF v_relic_id IS NULL THEN RAISE EXCEPTION 'Simon''s Coin was not found.'; END IF;

  SELECT inventory.id INTO v_inventory_id
  FROM public.relic_inventory inventory
  WHERE inventory.user_id = p_user_id
    AND inventory.relic_type_id = v_relic_id
    AND inventory.quantity > 0
  FOR UPDATE;
  IF v_inventory_id IS NULL THEN RAISE EXCEPTION 'You do not own Simon''s Coin.'; END IF;

  INSERT INTO public.streak_freezers(
    user_id,
    freezer_type,
    source,
    applied_to_date,
    activated_at,
    protection_ends_at,
    protected_through_date,
    expires_at
  ) VALUES (
    p_user_id,
    'daily',
    'simons_coin',
    v_today,
    now(),
    now() + interval '24 hours',
    v_today,
    v_today + 1
  );

  UPDATE public.relic_inventory inventory
  SET quantity = inventory.quantity - 1
  WHERE inventory.id = v_inventory_id;

  INSERT INTO public.relic_usage_log(user_id, relic_type_id, effect_applied)
  VALUES (p_user_id, v_relic_id, 'streak_coin_day:' || v_today::text);

  RETURN jsonb_build_object(
    'success', true,
    'effect', 'streak_coin_day',
    'protected_date', v_today,
    'message', 'Simon''s Coin added one streak day for today.'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_lifetime_qualifying_streak_days(p_user_id uuid, p_before_date date DEFAULT NULL::date)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH clock AS (
    SELECT least(
      coalesce(p_before_date, private.deadline_day_at(p_user_id,now()) + 1),
      private.deadline_day_at(p_user_id,now()) + 1
    ) AS exclusive_end
  )
  SELECT count(*)::bigint
  FROM public.streak_achievement_days achievement
  CROSS JOIN clock
  WHERE achievement.user_id = p_user_id
    AND achievement.achievement_date < clock.exclusive_end;
$function$;

CREATE OR REPLACE FUNCTION public.compute_strict_streak(p_user_id uuid)
 RETURNS TABLE(current_streak integer, longest_streak integer, consecutive_inactive integer, cumulative_inactive integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today date := private.deadline_day_at(p_user_id,now());
  v_local_time time := timezone(private.deadline_zone_at(p_user_id,now()),now())::time;
  v_anchor_date date;
  v_anchor_evaluated_at timestamptz;
  v_check date;
  v_current integer := 0;
  v_longest integer := 0;
  v_consecutive integer := 0;
  v_cumulative integer := 0;
  v_opening integer := 0;
  v_requirement_met boolean := false;
  v_restored boolean := false;
  v_purchased boolean := false;
  v_protected boolean := false;
  v_has_saturday_quiz boolean := false;
  v_deadline_passed boolean := false;
  v_outcome text := 'pending';
  v_settled boolean := false;
  v_baseline public.streak_forward_baselines%ROWTYPE;
  v_latest public.streak_forward_daily_states%ROWTYPE;
  v_existing public.streak_forward_daily_states%ROWTYPE;
  v_manual public.streak_manual_adjustments%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles profile WHERE profile.id = p_user_id
  ) THEN
    RETURN QUERY SELECT 0, 0, 0, 0;
    RETURN;
  END IF;

  /* This row lock serializes evidence-trigger, board-read, and cron refreshes
     for one person without blocking the rest of the camp. */
  INSERT INTO public.streak_forward_baselines (
    user_id,
    baseline_date,
    current_streak,
    longest_streak,
    consecutive_inactive,
    cumulative_inactive
  ) VALUES (p_user_id, v_today - 1, 0, 0, 0, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT baseline.*
  INTO v_baseline
  FROM public.streak_forward_baselines baseline
  WHERE baseline.user_id = p_user_id
  FOR UPDATE;

  v_anchor_date := v_baseline.baseline_date;
  v_anchor_evaluated_at := v_baseline.captured_at;
  v_current := v_baseline.current_streak;
  v_longest := greatest(v_baseline.longest_streak, v_current);
  v_consecutive := v_baseline.consecutive_inactive;
  v_cumulative := v_baseline.cumulative_inactive;

  /* A settled forward state is immutable. It is the only ordinary source for
     tomorrow's opening value; pre-cutover records are never replayed. */
  SELECT state.*
  INTO v_latest
  FROM public.streak_forward_daily_states state
  WHERE state.user_id = p_user_id
    AND state.record_date > v_baseline.baseline_date
    AND state.record_date < v_today
    AND state.settled
  ORDER BY state.record_date DESC
  LIMIT 1;

  IF FOUND THEN
    v_anchor_date := v_latest.record_date;
    v_anchor_evaluated_at := v_latest.evaluated_at;
    v_current := v_latest.current_streak;
    v_longest := greatest(v_longest, v_latest.longest_streak, v_current);
    v_consecutive := v_latest.consecutive_inactive;
    v_cumulative := v_latest.cumulative_inactive;
  END IF;

  /* Reviewed restorations and recovery relics deliberately establish a new
     value. Old manual repairs before the cutover baseline are ignored. */
  SELECT adjustment.*
  INTO v_manual
  FROM public.streak_manual_adjustments adjustment
  WHERE adjustment.user_id = p_user_id
    AND adjustment.effective_date <= v_today
    AND (
      adjustment.effective_date > v_anchor_date
      OR adjustment.created_at > v_anchor_evaluated_at
    )
  ORDER BY adjustment.effective_date DESC, adjustment.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    IF v_manual.effective_date > v_anchor_date THEN
      v_anchor_date := v_manual.effective_date;
    END IF;
    v_anchor_evaluated_at := greatest(v_anchor_evaluated_at, v_manual.created_at);
    v_current := greatest(v_current, v_manual.current_streak, 0);
    v_longest := greatest(v_longest, v_manual.longest_streak, v_current);
    v_consecutive := 0;
  END IF;

  v_check := v_anchor_date + 1;
  WHILE v_check <= v_today LOOP
    /* Once a former day has settled, later edits to old attendance or quiz
       rows cannot rewrite the current streak. Explicit restoration remains
       available through the reviewed/manual path above. */
    IF v_check < v_today THEN
      SELECT state.*
      INTO v_existing
      FROM public.streak_forward_daily_states state
      WHERE state.user_id = p_user_id
        AND state.record_date = v_check
        AND state.settled;

      IF FOUND THEN
        v_current := v_existing.current_streak;
        v_longest := greatest(v_longest, v_existing.longest_streak, v_current);
        v_consecutive := v_existing.consecutive_inactive;
        v_cumulative := v_existing.cumulative_inactive;
        v_check := v_check + 1;
        CONTINUE;
      END IF;
    END IF;

    v_opening := v_current;
    v_requirement_met := public.streak_requirement_met(p_user_id, v_check);
    v_restored := public.streak_day_is_restored(p_user_id, v_check);
    v_purchased := public.streak_day_is_purchased(p_user_id, v_check);
    v_protected := public.streak_day_is_protected(p_user_id, v_check);
    v_deadline_passed := v_check < v_today
      OR (v_check < date '2026-12-21' AND v_check = v_today AND v_local_time >= time '21:00'
          AND NOT (extract(dow FROM v_check) BETWEEN 1 AND 5 AND EXISTS (
            SELECT 1 FROM scripture_games.meditation_extension_windows w
            WHERE w.user_id=p_user_id AND w.record_date=v_check
              AND now()>=w.activated_at AND now()<w.expires_at
          )));
    v_has_saturday_quiz := extract(dow FROM v_check) = 6 AND EXISTS (
      SELECT 1
      FROM public.quiz_sessions session
      WHERE session.session_date = v_check
        AND session.quiz_type = 'saturday'
    );
    v_settled := false;

    IF v_requirement_met THEN
      v_outcome := 'earned';
      v_current := v_opening + 1;
      v_longest := greatest(v_longest, v_current);
      v_consecutive := 0;
      v_settled := true;
    ELSIF v_restored THEN
      v_outcome := 'restored';
      v_current := v_opening + 1;
      v_longest := greatest(v_longest, v_current);
      v_consecutive := 0;
      v_settled := true;
    ELSIF v_purchased THEN
      v_outcome := 'purchased';
      v_current := v_opening + 1;
      v_longest := greatest(v_longest, v_current);
      v_consecutive := 0;
      v_settled := true;
    ELSE
      /* A freezer is consumed only when the 21:00 deadline actually passes.
         Before then, the active streak remains pending and can still be
         earned normally. */
      IF v_deadline_passed
        AND NOT v_protected
        AND v_opening > 0
        AND extract(dow FROM v_check) BETWEEN 1 AND 5
        AND NOT private.deadline_day_shortened(p_user_id,v_check)
      THEN
        v_protected := public.activate_streak_freezer_for_date(p_user_id, v_check);
      END IF;

      IF v_deadline_passed AND v_protected THEN
        v_outcome := 'frozen';
        v_current := v_opening;
        v_consecutive := 0;
        v_settled := true;
      ELSIF NOT v_deadline_passed THEN
        v_outcome := 'pending';
        v_current := v_opening;
        v_settled := false;
      ELSIF private.deadline_day_shortened(p_user_id,v_check) OR extract(dow FROM v_check) = 0 THEN
        /* Sunday reading is an optional bonus. Not opening it is neutral. */
        v_outcome := 'neutral';
        v_current := v_opening;
        v_settled := true;
      ELSIF extract(dow FROM v_check) = 6 AND NOT v_has_saturday_quiz THEN
        /* A Saturday without a released weekly quiz cannot break a streak. */
        v_outcome := 'neutral';
        v_current := v_opening;
        v_settled := true;
      ELSE
        v_outcome := 'missed';
        v_current := 0;
        v_consecutive := v_consecutive + 1;
        v_cumulative := v_cumulative + 1;
        v_settled := true;
      END IF;
    END IF;

    INSERT INTO public.streak_forward_daily_states AS state (
      user_id,
      record_date,
      opening_streak,
      current_streak,
      longest_streak,
      consecutive_inactive,
      cumulative_inactive,
      outcome,
      requirement_met,
      purchased,
      restored,
      protected,
      settled,
      evaluated_at
    ) VALUES (
      p_user_id,
      v_check,
      v_opening,
      v_current,
      v_longest,
      v_consecutive,
      v_cumulative,
      v_outcome,
      v_requirement_met,
      v_purchased,
      v_restored,
      v_protected AND v_deadline_passed,
      v_settled,
      now()
    )
    ON CONFLICT (user_id, record_date) DO UPDATE
    SET opening_streak = EXCLUDED.opening_streak,
        current_streak = EXCLUDED.current_streak,
        longest_streak = EXCLUDED.longest_streak,
        consecutive_inactive = EXCLUDED.consecutive_inactive,
        cumulative_inactive = EXCLUDED.cumulative_inactive,
        outcome = EXCLUDED.outcome,
        requirement_met = EXCLUDED.requirement_met,
        purchased = EXCLUDED.purchased,
        restored = EXCLUDED.restored,
        protected = EXCLUDED.protected,
        settled = EXCLUDED.settled,
        evaluated_at = now()
    WHERE (state.opening_streak, state.current_streak, state.longest_streak,
           state.consecutive_inactive, state.cumulative_inactive, state.outcome,
           state.requirement_met, state.purchased, state.restored, state.protected, state.settled)
      IS DISTINCT FROM
          (EXCLUDED.opening_streak, EXCLUDED.current_streak, EXCLUDED.longest_streak,
           EXCLUDED.consecutive_inactive, EXCLUDED.cumulative_inactive, EXCLUDED.outcome,
           EXCLUDED.requirement_met, EXCLUDED.purchased, EXCLUDED.restored, EXCLUDED.protected, EXCLUDED.settled);

    v_check := v_check + 1;
  END LOOP;

  RETURN QUERY SELECT v_current, v_longest, v_consecutive, v_cumulative;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_forward_streak_from_date(p_user_id uuid, p_record_date date)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today date := private.deadline_day_at(p_user_id,now());
  v_state public.streak_forward_daily_states%ROWTYPE;
  v_later public.streak_forward_daily_states%ROWTYPE;
  v_anchor public.streak_manual_adjustments%ROWTYPE;
  v_opening integer := 0;
  v_current integer := 0;
  v_longest integer := 0;
  v_consecutive integer := 0;
  v_cumulative integer := 0;
  v_cumulative_delta integer := 0;
  v_requirement_met boolean := false;
  v_restored boolean := false;
  v_purchased boolean := false;
  v_protected boolean := false;
  v_has_saturday_quiz boolean := false;
  v_outcome text := 'neutral';
BEGIN
  IF p_user_id IS NULL OR p_record_date IS NULL OR p_record_date >= v_today THEN
    RETURN false;
  END IF;

  PERFORM 1
  FROM public.streak_forward_baselines baseline
  WHERE baseline.user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT state.*
  INTO v_state
  FROM public.streak_forward_daily_states state
  WHERE state.user_id = p_user_id
    AND state.record_date = p_record_date
    AND state.settled
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT coalesce(previous.consecutive_inactive, baseline.consecutive_inactive, 0)
  INTO v_consecutive
  FROM public.streak_forward_baselines baseline
  LEFT JOIN LATERAL (
    SELECT state.consecutive_inactive
    FROM public.streak_forward_daily_states state
    WHERE state.user_id = p_user_id
      AND state.record_date < p_record_date
      AND state.settled
    ORDER BY state.record_date DESC
    LIMIT 1
  ) previous ON true
  WHERE baseline.user_id = p_user_id;

  v_current := v_state.opening_streak;
  v_longest := greatest(v_state.longest_streak, v_current);
  v_requirement_met := public.streak_requirement_met(p_user_id, p_record_date);
  v_restored := public.streak_day_is_restored(p_user_id, p_record_date);
  v_purchased := public.streak_day_is_purchased(p_user_id, p_record_date);
  v_protected := public.streak_day_is_protected(p_user_id, p_record_date);
  v_has_saturday_quiz := extract(dow FROM p_record_date) = 6 AND EXISTS (
    SELECT 1
    FROM public.quiz_sessions session
    WHERE session.session_date = p_record_date
      AND session.quiz_type = 'saturday'
  );

  IF NOT v_requirement_met
    AND NOT v_restored
    AND NOT v_purchased
    AND NOT v_protected
    AND v_current > 0
    AND extract(dow FROM p_record_date) BETWEEN 1 AND 5
    AND NOT private.deadline_day_shortened(p_user_id,p_record_date)
  THEN
    v_protected := public.activate_streak_freezer_for_date(p_user_id, p_record_date);
  END IF;

  IF v_requirement_met THEN
    v_outcome := 'earned';
    v_current := v_current + 1;
    v_consecutive := 0;
  ELSIF v_restored THEN
    v_outcome := 'restored';
    v_current := v_current + 1;
    v_consecutive := 0;
  ELSIF v_purchased THEN
    v_outcome := 'purchased';
    v_current := v_current + 1;
    v_consecutive := 0;
  ELSIF v_protected THEN
    v_outcome := 'frozen';
    v_consecutive := 0;
  ELSIF private.deadline_day_shortened(p_user_id,p_record_date) OR extract(dow FROM p_record_date) = 0
    OR (extract(dow FROM p_record_date) = 6 AND NOT v_has_saturday_quiz)
  THEN
    v_outcome := 'neutral';
  ELSE
    v_outcome := 'missed';
    v_current := 0;
    v_consecutive := v_consecutive + 1;
  END IF;

  v_cumulative_delta := CASE WHEN v_outcome = 'missed' THEN 1 ELSE 0 END
    - CASE WHEN v_state.outcome = 'missed' THEN 1 ELSE 0 END;
  v_cumulative := greatest(0, v_state.cumulative_inactive + v_cumulative_delta);
  v_longest := greatest(v_longest, v_current);

  UPDATE public.streak_forward_daily_states state
  SET current_streak = v_current,
      longest_streak = v_longest,
      consecutive_inactive = v_consecutive,
      cumulative_inactive = v_cumulative,
      outcome = v_outcome,
      requirement_met = v_requirement_met,
      purchased = v_purchased,
      restored = v_restored,
      protected = v_protected,
      evaluated_at = now()
  WHERE state.user_id = p_user_id
    AND state.record_date = p_record_date;

  FOR v_later IN
    SELECT state.*
    FROM public.streak_forward_daily_states state
    WHERE state.user_id = p_user_id
      AND state.record_date > p_record_date
      AND state.record_date < v_today
      AND state.settled
    ORDER BY state.record_date
    FOR UPDATE
  LOOP
    v_opening := v_current;
    IF v_later.outcome IN ('earned', 'purchased', 'restored') THEN
      v_current := v_current + 1;
      v_consecutive := 0;
    ELSIF v_later.outcome = 'missed' THEN
      v_current := 0;
      v_consecutive := v_consecutive + 1;
    ELSIF v_later.outcome = 'frozen' THEN
      v_consecutive := 0;
    END IF;

    v_longest := greatest(v_longest, v_later.longest_streak, v_current);
    v_cumulative := greatest(0, v_later.cumulative_inactive + v_cumulative_delta);

    UPDATE public.streak_forward_daily_states state
    SET opening_streak = v_opening,
        current_streak = v_current,
        longest_streak = v_longest,
        consecutive_inactive = v_consecutive,
        cumulative_inactive = v_cumulative,
        evaluated_at = now()
    WHERE state.user_id = p_user_id
      AND state.record_date = v_later.record_date;
  END LOOP;

  SELECT adjustment.* INTO v_anchor
  FROM public.streak_manual_adjustments adjustment
  JOIN public.streak_forward_baselines baseline
    ON baseline.user_id = adjustment.user_id
  WHERE adjustment.user_id = p_user_id
    AND adjustment.effective_date BETWEEN p_record_date AND v_today
    AND adjustment.effective_date > baseline.baseline_date
    AND (
      adjustment.reason ILIKE '%Redemption Coin%'
      OR adjustment.reason ILIKE '%Revival relic%'
      OR adjustment.reason ILIKE '%Thief''s Request%'
    );

  IF FOUND THEN
    /* Restore the explicit anchor, then replay stored outcomes after it.
       A genuine later missed day still resets the streak. */
    PERFORM public.rebase_forward_streak_from_manual_anchor(
      v_anchor.user_id,
      v_anchor.effective_date,
      v_anchor.current_streak,
      v_anchor.longest_streak
    );
  ELSE
    PERFORM public.refresh_user_streak_snapshot(p_user_id);
  END IF;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.find_latest_lost_streak_date(p_user_id uuid)
 RETURNS date
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_start date;
  v_today date := private.deadline_day_at(p_user_id,now());
  v_after_cutoff boolean := CASE WHEN v_today >= date '2026-12-21' THEN false ELSE now()>=private.deadline_9pm(p_user_id,v_today) END;
  v_check date;
  v_run integer := 0;
  v_candidate date;
  v_explicit_absence boolean;
BEGIN
  SELECT MIN(activity_date)
  INTO v_start
  FROM (
    SELECT dr.record_date AS activity_date
    FROM public.daily_records dr
    WHERE dr.user_id = p_user_id
      AND (
        COALESCE(dr.streak_valid, false) = true
        OR (
          COALESCE(dr.attendance_status, 'unmarked') = 'present'
          AND COALESCE(dr.meditation_submitted, false) = true
        )
      )

    UNION ALL

    SELECT qs.session_date
    FROM public.quiz_attempts qa
    JOIN public.quiz_sessions qs ON qs.id = qa.quiz_session_id
    WHERE qa.user_id = p_user_id
      AND qs.quiz_type = 'saturday'
      AND qa.status = 'submitted'
  ) completed_activity;

  IF v_start IS NULL THEN
    RETURN NULL;
  END IF;

  FOR v_check IN
    SELECT generate_series(v_start, v_today, interval '1 day')::date
  LOOP
    IF NOT public.is_required_streak_day(v_check) THEN
      CONTINUE;
    END IF;

    IF public.is_streak_day_complete(p_user_id, v_check) THEN
      v_run := v_run + 1;
      CONTINUE;
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.daily_records dr
      WHERE dr.user_id = p_user_id
        AND dr.record_date = v_check
        AND dr.attendance_status = 'absent'
    )
    INTO v_explicit_absence;

    IF v_check = v_today AND NOT v_after_cutoff AND NOT v_explicit_absence THEN
      CONTINUE;
    END IF;

    IF v_run > 0 THEN
      v_candidate := v_check;
    END IF;
    v_run := 0;
  END LOOP;

  RETURN v_candidate;
END;
$function$;

CREATE OR REPLACE FUNCTION public.use_relic(p_user_id uuid, p_relic_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_inventory public.relic_inventory%ROWTYPE;
  v_relic public.relic_types%ROWTYPE;
  v_today date := private.deadline_day_at(p_user_id,now());
  v_join_date date;
  v_last_recoverable_date date;
  v_lost_streak_date date;
  v_recover_date date;
  v_restored_days integer := 0;
  v_days_on_platform integer := 0;
  v_retroactive_denarii integer := 0;
  v_talent_denarii integer := 6000;
  v_saturday_date date;
  v_protected_date date;
  v_inserted_days integer := 0;
  v_row_count integer := 0;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'You can only use your own relics.';
  END IF;

  IF p_relic_slug IN ('thieves-request','redemption-coin') THEN
    RETURN public.use_streak_recovery_relic(p_relic_slug);
  END IF;

  IF p_relic_slug = 'simons-purse' THEN
    RETURN public.activate_simons_purse(p_user_id);
  END IF;

  SELECT * INTO v_relic
  FROM public.relic_types
  WHERE slug = p_relic_slug;
  IF NOT FOUND THEN RAISE EXCEPTION 'Relic not found.'; END IF;

  IF v_relic.effect_type NOT IN (
    'revive_lost_streak',
    'resurrect_lost_streak',
    'restore_join_streak',
    'streak_shield_week',
    'grant_one_talent'
  ) THEN
    RAISE EXCEPTION 'This relic is used inside a game or quiz, not from the Market.';
  END IF;

  SELECT * INTO v_inventory
  FROM public.relic_inventory
  WHERE user_id = p_user_id
    AND relic_type_id = v_relic.id
    AND quantity > 0
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'You do not own this relic.'; END IF;

  SELECT (profile.created_at AT TIME ZONE 'Africa/Douala')::date
  INTO v_join_date
  FROM public.profiles profile
  WHERE profile.id = p_user_id;
  v_join_date := COALESCE(v_join_date, v_today);
  v_last_recoverable_date := v_today
    - CASE WHEN v_today < date '2026-12-21' AND now()>=private.deadline_9pm(p_user_id,v_today) THEN 0 ELSE 1 END;

  IF v_relic.effect_type IN ('revive_lost_streak', 'resurrect_lost_streak') THEN
    v_lost_streak_date := public.find_latest_recoverable_streak_gap(
      p_user_id,
      v_last_recoverable_date
    );

    IF v_lost_streak_date IS NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'effect', v_relic.effect_type,
        'streak_revived', false,
        'message', 'No unrepaired streak-breaking day was found. Your relic was not used.'
      );
    END IF;

    UPDATE public.relic_inventory
    SET quantity = quantity - 1
    WHERE id = v_inventory.id;

    INSERT INTO public.streak_freezers (user_id, freezer_type, source, applied_to_date)
    SELECT p_user_id, 'weekly', 'relic', v_lost_streak_date
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.streak_freezers existing
      WHERE existing.user_id = p_user_id
        AND existing.used_at IS NULL
        AND existing.applied_to_date = v_lost_streak_date
    );

    IF v_relic.effect_type = 'revive_lost_streak' THEN
      v_days_on_platform := greatest(v_last_recoverable_date - v_join_date, 0);
      v_retroactive_denarii := v_days_on_platform * 650;
      IF v_retroactive_denarii > 0 THEN
        INSERT INTO public.denarii_ledger_entries (user_id, amount, source_type, description)
        VALUES (p_user_id, v_retroactive_denarii, 'relic_reward', v_relic.name || ': retroactive reward');
      END IF;
      INSERT INTO public.denarii_ledger_entries (user_id, amount, source_type, description)
      VALUES (p_user_id, v_talent_denarii, 'relic_reward', v_relic.name || ': one talent awarded');
    END IF;

    INSERT INTO public.relic_usage_log (user_id, relic_type_id, effect_applied)
    VALUES (p_user_id, v_relic.id, v_relic.effect_type || ':' || v_lost_streak_date::text);

    RETURN jsonb_build_object(
      'success', true,
      'effect', v_relic.effect_type,
      'streak_revived', true,
      'revived_date', v_lost_streak_date,
      'denarii_awarded', CASE
        WHEN v_relic.effect_type = 'revive_lost_streak' THEN v_retroactive_denarii + v_talent_denarii
        ELSE 0
      END,
      'message', v_relic.name || ' repaired the streak-breaking day of '
        || to_char(v_lost_streak_date, 'DD Mon YYYY') || '.'
    );
  END IF;

  IF v_relic.effect_type = 'restore_join_streak' THEN
    FOR v_recover_date IN
      SELECT day::date
      FROM generate_series(v_join_date, v_last_recoverable_date, interval '1 day') AS day
      WHERE (
        extract(dow FROM day) BETWEEN 1 AND 5
        OR (
          extract(dow FROM day) = 6
          AND EXISTS (
            SELECT 1 FROM public.quiz_sessions session
            WHERE session.session_date = day::date
              AND session.quiz_type = 'saturday'
          )
        )
      )
      AND NOT public.streak_requirement_met(p_user_id, day::date)
      AND NOT EXISTS (
        SELECT 1 FROM public.streak_freezers saved
        WHERE saved.user_id = p_user_id
          AND saved.used_at IS NULL
          AND saved.applied_to_date = day::date
      )
    LOOP
      INSERT INTO public.streak_freezers (user_id, freezer_type, source, applied_to_date)
      VALUES (p_user_id, 'weekly', 'redemption', v_recover_date);
      v_restored_days := v_restored_days + 1;
    END LOOP;

    IF v_restored_days = 0 THEN
      RETURN jsonb_build_object(
        'success', false,
        'effect', 'restore_join_streak',
        'restored_days', 0,
        'message', 'There are no eligible missed streak days to restore. Your coin was not used.'
      );
    END IF;

    UPDATE public.relic_inventory
    SET quantity = quantity - 1
    WHERE id = v_inventory.id;
    INSERT INTO public.relic_usage_log (user_id, relic_type_id, effect_applied)
    VALUES (p_user_id, v_relic.id, 'restore_join_streak:' || v_restored_days::text);

    RETURN jsonb_build_object(
      'success', true,
      'effect', 'restore_join_streak',
      'restored_days', v_restored_days,
      'message', 'Redemption Coin restored ' || v_restored_days
        || ' eligible streak day(s) from your Full Circle history.'
    );
  END IF;

  IF v_relic.effect_type = 'streak_shield_week' THEN
    v_saturday_date := v_today + ((6 - extract(dow FROM v_today)::integer + 7) % 7);
    IF v_saturday_date = v_today THEN v_saturday_date := v_today + 7; END IF;
    v_protected_date := v_today;
    WHILE v_inserted_days < 5 LOOP
      v_protected_date := v_protected_date + 1;
      EXIT WHEN v_protected_date >= v_saturday_date;
      IF extract(dow FROM v_protected_date) BETWEEN 1 AND 5 THEN
        INSERT INTO public.streak_freezers (
          user_id, freezer_type, source, applied_to_date, expires_at
        )
        SELECT
          p_user_id, 'daily', 'relic', v_protected_date, v_saturday_date
        WHERE NOT EXISTS (
          SELECT 1 FROM public.streak_freezers existing
          WHERE existing.user_id = p_user_id
            AND existing.used_at IS NULL
            AND existing.applied_to_date = v_protected_date
        );
        GET DIAGNOSTICS v_row_count = ROW_COUNT;
        v_inserted_days := v_inserted_days + v_row_count;
      END IF;
    END LOOP;

    IF v_inserted_days = 0 THEN
      RETURN jsonb_build_object(
        'success', false,
        'effect', 'streak_shield_week',
        'protected_days', 0,
        'message', 'There are no unprotected weekdays before Saturday. Your relic was not used.'
      );
    END IF;

    UPDATE public.relic_inventory
    SET quantity = quantity - 1
    WHERE id = v_inventory.id;
    INSERT INTO public.relic_usage_log (user_id, relic_type_id, effect_applied)
    VALUES (p_user_id, v_relic.id, 'streak_shield_week:' || v_inserted_days::text);

    RETURN jsonb_build_object(
      'success', true,
      'effect', 'streak_shield_week',
      'protected_days', v_inserted_days,
      'message', 'Simon''s Purse protected up to five upcoming weekdays.'
    );
  END IF;

  UPDATE public.relic_inventory
  SET quantity = quantity - 1
  WHERE id = v_inventory.id;
  INSERT INTO public.denarii_ledger_entries (user_id, amount, source_type, description)
  VALUES (p_user_id, v_talent_denarii, 'relic_reward', 'Master''s Reward: one talent awarded');
  INSERT INTO public.relic_usage_log (user_id, relic_type_id, effect_applied)
  VALUES (p_user_id, v_relic.id, 'grant_one_talent');

  RETURN jsonb_build_object(
    'success', true,
    'effect', 'grant_one_talent',
    'denarii_awarded', v_talent_denarii,
    'message', 'The Master''s Reward awarded one talent.'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.streak_requirement_met(p_user_id uuid, p_record_date date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_record_date >= date '2026-12-21' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.daily_records r
      WHERE r.user_id=p_user_id AND r.record_date=p_record_date
      AND r.meditation_submitted IS TRUE
      AND r.meditation_submitted_at >= private.deadline_day_start(p_user_id,p_record_date)
      AND (r.meditation_submitted_at < private.deadline_9pm(p_user_id,p_record_date)
        OR (p_record_date >= date '2026-12-24'
            AND scripture_games.meditation_submission_is_timely(p_user_id,p_record_date,r.meditation_submitted_at)))
    ) OR EXISTS (
      SELECT 1 FROM public.game_attempts a
      WHERE a.user_id=p_user_id AND a.narrative_date=p_record_date AND a.level>=1 AND a.status='passed'
      AND a.completed_at >= private.deadline_day_start(p_user_id,p_record_date)
      AND a.completed_at < private.deadline_9pm(p_user_id,p_record_date)
    ) OR (
      SELECT count(*)>=3 AND coalesce(sum(cardinality(regexp_split_to_array(trim(i.body),'[[:space:]]+'))),0)>=100
      FROM public.scripture_verse_insights i
      WHERE i.user_id=p_user_id AND NOT coalesce(i.is_question,false) AND trim(i.body)<>''
      AND i.created_at >= private.deadline_day_start(p_user_id,p_record_date)
      AND i.created_at < private.deadline_day_start(p_user_id,p_record_date+1)
    );
  END IF;
  IF p_record_date < date '2026-08-10' AND EXISTS (
    SELECT 1
    FROM public.daily_records historical
    WHERE historical.user_id = p_user_id
      AND historical.record_date = p_record_date
      AND historical.streak_valid IS TRUE
  ) THEN
    RETURN true;
  END IF;

  IF extract(dow FROM p_record_date) = 0 THEN
    RETURN p_record_date >= date '2026-08-02' AND EXISTS (
      SELECT 1
      FROM public.daily_records record
      WHERE record.user_id = p_user_id
        AND record.record_date = p_record_date
        AND record.sunday_reading_opened_at IS NOT NULL
        AND (record.sunday_reading_opened_at AT TIME ZONE 'Africa/Douala')::time < time '21:00'
    );
  END IF;

  IF extract(dow FROM p_record_date) = 6 THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.quiz_attempts attempt
      JOIN public.quiz_sessions session ON session.id = attempt.quiz_session_id
      WHERE attempt.user_id = p_user_id
        AND session.session_date = p_record_date
        AND session.quiz_type = 'saturday'
        AND attempt.status IN ('submitted', 'timed_out')
    );
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.daily_records record
    WHERE record.user_id = p_user_id
      AND record.record_date = p_record_date
      AND coalesce(record.meditation_submitted, false)
      AND (
        (
          record.meditation_submitted_at IS NOT NULL
          AND scripture_games.meditation_submission_is_timely(record.user_id,record.record_date,record.meditation_submitted_at)
        )
        OR (
          p_record_date < date '2026-08-10'
          AND record.meditation_submitted_at IS NULL
        )
      )
      AND (
        /* The authorized sentry/instructor status is the attendance fact.
           The entry timestamp remains available for punctuality reporting. */
        (
          p_record_date >= date '2026-11-10'
          AND EXISTS (
            SELECT 1
            FROM public.game_attempts attempt
            WHERE attempt.user_id = p_user_id
              AND attempt.narrative_date = p_record_date
              AND attempt.level = 1
              AND attempt.status = 'passed'
              AND attempt.completed_at >= (p_record_date::timestamp AT TIME ZONE 'Africa/Douala')
              AND scripture_games.meditation_submission_is_timely(p_user_id,p_record_date,attempt.completed_at)
          )
        )
        OR (
          (
            p_record_date < (SELECT starts_on FROM private.resident_streak_rollout WHERE singleton)
            OR EXISTS (
              SELECT 1 FROM public.tent_members membership
              WHERE membership.user_id = p_user_id
                AND timezone('Africa/Douala', membership.joined_at)::date <= p_record_date
            )
            OR EXISTS (
              SELECT 1 FROM public.subscription_payment_deliveries period
              WHERE period.user_id = p_user_id
                AND timezone('Africa/Douala', period.period_start)::date <= p_record_date
                AND period.period_end > (p_record_date::timestamp AT TIME ZONE 'Africa/Douala')
            )
            OR EXISTS (
              SELECT 1 FROM public.subscriptions subscription
              WHERE subscription.user_id = p_user_id
                AND subscription.status IN ('active', 'grace', 'expired')
                AND timezone('Africa/Douala', subscription.created_at)::date <= p_record_date
                AND (
                  subscription.current_period_end > (p_record_date::timestamp AT TIME ZONE 'Africa/Douala')
                  OR (subscription.current_period_end IS NULL AND subscription.status IN ('active', 'grace'))
                )
                AND NOT EXISTS (
                  SELECT 1 FROM public.subscription_payment_deliveries period
                  WHERE period.user_id = p_user_id
                )
            )
          )
          AND (
            coalesce(record.attendance_status, 'unmarked') = 'present'
            OR EXISTS (
              /* Sentry duty is still earned only by actually recording at least
                 one cadet before noon. This branch is intentionally unchanged. */
              SELECT 1
              FROM public.daily_records marked
              WHERE marked.record_date = p_record_date
                AND marked.attendance_marked_by = p_user_id
                AND marked.attendance_marked_at IS NOT NULL
                AND (marked.attendance_marked_at AT TIME ZONE 'Africa/Douala')::time < time '12:00'
            )
          )
        )
      )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION scripture_games.meditation_submission_is_timely(p_user uuid, p_day date, p_submitted_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT p_submitted_at IS NOT NULL
  AND private.deadline_day_at(p_user,p_submitted_at)=p_day
  AND p_submitted_at>=private.deadline_day_start(p_user,p_day)
  AND p_submitted_at<private.deadline_day_start(p_user,p_day+1)
  AND (p_submitted_at<private.deadline_9pm(p_user,p_day) OR EXISTS(
   SELECT 1 FROM scripture_games.meditation_extension_windows w
   WHERE w.user_id=p_user AND w.record_date=p_day
    AND p_submitted_at>=w.activated_at AND p_submitted_at<w.expires_at
  ))
$function$;

CREATE OR REPLACE FUNCTION public.submit_daily_meditation(p_record_date date, p_meditation_text text, p_best_verse text, p_daily_quote text)
 RETURNS daily_records
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_submission_at timestamptz := clock_timestamp();
  v_local_day date := private.deadline_day_at(v_user_id,v_submission_at);
  v_day_type text;
  v_record public.daily_records%ROWTYPE;
  v_meditation_words integer;
  v_quote_words integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_record_date IS DISTINCT FROM v_local_day THEN
    RAISE EXCEPTION 'Meditations can only be submitted for today.';
  END IF;

  v_day_type := CASE
    WHEN extract(dow FROM p_record_date) = 0 THEN 'sunday'
    WHEN extract(dow FROM p_record_date) = 6 THEN 'saturday'
    ELSE 'weekday'
  END;

  IF v_day_type = 'sunday' THEN
    RAISE EXCEPTION 'Sunday is the day of rest; no meditation is required.';
  END IF;

  IF NOT scripture_games.meditation_submission_is_timely(v_user_id,p_record_date,v_submission_at) THEN
    RAISE EXCEPTION 'Streak submissions close at 9:00 PM.';
  END IF;

  v_meditation_words := cardinality(regexp_split_to_array(btrim(coalesce(p_meditation_text, '')), '\s+'));
  v_quote_words := cardinality(regexp_split_to_array(btrim(coalesce(p_daily_quote, '')), '\s+'));

  IF btrim(coalesce(p_best_verse, '')) = '' THEN
    RAISE EXCEPTION 'Select your best verse before submitting.';
  END IF;
  IF v_meditation_words < 50 THEN
    RAISE EXCEPTION 'Meditation of the Day must contain at least 50 words.';
  END IF;
  IF btrim(coalesce(p_daily_quote, '')) = '' OR v_quote_words < 1 OR v_quote_words > 10 THEN
    RAISE EXCEPTION 'Quote of the Day must contain between 1 and 10 words.';
  END IF;

  INSERT INTO public.daily_records (
    user_id, record_date, day_type, meditation_submitted,
    meditation_submitted_at, meditation_text, best_verse, daily_quote,
    streak_valid
  ) VALUES (
    v_user_id, p_record_date, v_day_type, true,
    v_submission_at, btrim(p_meditation_text), btrim(p_best_verse), btrim(p_daily_quote),
    CASE
      WHEN v_day_type = 'weekday' THEN false
      ELSE false
    END
  )
  ON CONFLICT (user_id, record_date) DO UPDATE SET
    day_type = EXCLUDED.day_type,
    meditation_submitted = true,
    meditation_submitted_at = v_submission_at,
    meditation_text = EXCLUDED.meditation_text,
    best_verse = EXCLUDED.best_verse,
    daily_quote = EXCLUDED.daily_quote,
    streak_valid = CASE
      WHEN EXCLUDED.day_type = 'weekday' THEN
        coalesce(public.daily_records.attendance_status, 'unmarked') = 'present'
      ELSE coalesce(public.daily_records.quiz_attempt_id IS NOT NULL, false)
    END
  RETURNING * INTO v_record;

  RETURN v_record;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_meditation_streak(p_user_id uuid, p_date date, p_text text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_local_day date := private.deadline_day_at(p_user_id,now());
  v_day_type text;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'You can only submit your own meditation.';
  END IF;
  IF p_date IS DISTINCT FROM v_local_day THEN
    RAISE EXCEPTION 'Meditations can only be submitted for today.';
  END IF;
  IF NOT scripture_games.meditation_submission_is_timely(p_user_id,p_date,now()) THEN
    RAISE EXCEPTION 'Streak submissions close at 9:00 PM.';
  END IF;

  v_day_type := CASE
    WHEN extract(dow FROM p_date) = 0 THEN 'sunday'
    WHEN extract(dow FROM p_date) = 6 THEN 'saturday'
    ELSE 'weekday'
  END;
  IF v_day_type = 'sunday' THEN
    RAISE EXCEPTION 'Sunday is the day of rest; no meditation is required.';
  END IF;

  INSERT INTO public.daily_records (
    user_id, record_date, day_type, meditation_submitted,
    meditation_submitted_at, meditation_text, streak_valid
  ) VALUES (
    p_user_id, p_date, v_day_type, true, now(), p_text, false
  )
  ON CONFLICT (user_id, record_date) DO UPDATE SET
    day_type = EXCLUDED.day_type,
    meditation_submitted = true,
    meditation_submitted_at = now(),
    meditation_text = coalesce(p_text, public.daily_records.meditation_text),
    streak_valid = CASE
      WHEN EXCLUDED.day_type = 'weekday' THEN
        coalesce(public.daily_records.attendance_status, 'unmarked') = 'present'
      ELSE coalesce(public.daily_records.quiz_attempt_id IS NOT NULL, false)
    END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_meditation_extension_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE uid uuid:=auth.uid(); v_now timestamptz:=clock_timestamp(); v_day date:=private.deadline_day_at(uid,v_now); v_end timestamptz;
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
 SELECT max(expires_at) INTO v_end FROM scripture_games.meditation_extension_windows WHERE user_id=uid AND record_date=v_day;
 RETURN jsonb_build_object('server_now',v_now,'record_date',v_day,'expires_at',v_end,
  'owned',coalesce((SELECT sum(i.quantity) FROM public.relic_inventory i JOIN public.relic_types t ON t.id=i.relic_type_id WHERE i.user_id=uid AND t.slug='hezekiahs-sundial'),0),
  'cost',(SELECT denarii_cost FROM public.relic_types WHERE slug='hezekiahs-sundial'));
END $function$;

CREATE OR REPLACE FUNCTION public.use_meditation_extension()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE uid uuid:=auth.uid(); v_now timestamptz; v_day date; v_end timestamptz;
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=uid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Account not found.'; END IF;
 v_now:=clock_timestamp(); v_day:=private.deadline_day_at(uid,v_now);
 IF v_now<private.deadline_9pm(uid,v_day) THEN RAISE EXCEPTION 'Use Hezekiah''s Sundial after the 9 PM meditation deadline.'; END IF;
 IF extract(dow FROM v_day)=0 THEN RAISE EXCEPTION 'Sunday is the day of rest; no meditation extension is needed.'; END IF;
 IF EXISTS(SELECT 1 FROM public.daily_records WHERE user_id=uid AND record_date=v_day AND meditation_submitted) THEN RAISE EXCEPTION 'Today''s meditation is already submitted.'; END IF;
 IF EXISTS(SELECT 1 FROM scripture_games.meditation_extension_windows WHERE user_id=uid AND record_date=v_day AND expires_at>v_now) THEN RAISE EXCEPTION 'Your current meditation window is still active.'; END IF;
 v_end:=least(v_now+interval '15 minutes',private.deadline_day_start(uid,v_day+1),((v_day+1)::timestamp AT TIME ZONE private.deadline_zone_for_date(uid,v_day)));
 IF v_end<=v_now THEN RAISE EXCEPTION 'The local midnight deadline has passed.'; END IF;
 PERFORM scripture_games.consume_relic(uid,'hezekiahs-sundial','meditation-extension:'||v_day);
 INSERT INTO scripture_games.meditation_extension_windows(user_id,record_date,activated_at,expires_at) VALUES(uid,v_day,v_now,v_end);
 RETURN public.get_meditation_extension_status()||jsonb_build_object('success',true,'message','Hezekiah''s Sundial is active. Submit your meditation before the countdown ends.');
END $function$;

CREATE OR REPLACE FUNCTION private.refresh_streak_after_level_one_pass()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.narrative_date = private.deadline_day_at(NEW.user_id,now()) AND NEW.status='passed' AND NEW.level>=1 AND NEW.completed_at >= private.deadline_day_start(NEW.user_id,NEW.narrative_date) AND NEW.completed_at < private.deadline_9pm(NEW.user_id,NEW.narrative_date) THEN
    PERFORM public.record_streak_achievement_day(NEW.user_id,NEW.narrative_date);
    PERFORM public.synchronize_daily_record_streak_valid(NEW.user_id,NEW.narrative_date);
    PERFORM public.refresh_user_streak_snapshot(NEW.user_id);
  END IF;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION private.refresh_streak_from_insight()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE uid uuid; d date;
BEGIN
  IF TG_OP='DELETE' THEN uid:=OLD.user_id; d:=private.deadline_day_at(uid,OLD.created_at); ELSE uid:=NEW.user_id; d:=private.deadline_day_at(uid,NEW.created_at); END IF;
  IF d >= date '2026-12-21' THEN
    PERFORM public.record_streak_achievement_day(uid,d);
    PERFORM public.reconcile_forward_streak_from_date(uid,d);
    PERFORM public.synchronize_daily_record_streak_valid(uid,d);
    PERFORM public.refresh_user_streak_snapshot(uid);
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.reconcile_forward_streak_after_daily_correction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.record_date < private.deadline_day_at(NEW.user_id,now()) THEN
    PERFORM public.reconcile_forward_streak_from_date(NEW.user_id, NEW.record_date);

    IF NEW.attendance_marked_by IS NOT NULL
      AND NEW.attendance_marked_by IS DISTINCT FROM NEW.user_id
    THEN
      PERFORM public.reconcile_forward_streak_from_date(
        NEW.attendance_marked_by,
        NEW.record_date
      );
    END IF;

    IF TG_OP = 'UPDATE'
      AND OLD.attendance_marked_by IS NOT NULL
      AND OLD.attendance_marked_by IS DISTINCT FROM NEW.attendance_marked_by
      AND OLD.attendance_marked_by IS DISTINCT FROM OLD.user_id
    THEN
      PERFORM public.reconcile_forward_streak_from_date(
        OLD.attendance_marked_by,
        OLD.record_date
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_forward_streak_after_quiz_correction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_session_date date;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  SELECT session.session_date
  INTO v_session_date
  FROM public.quiz_sessions session
  WHERE session.id = NEW.quiz_session_id;

  IF v_session_date < private.deadline_day_at(NEW.user_id,now()) THEN
    PERFORM public.reconcile_forward_streak_from_date(NEW.user_id, v_session_date);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.activate_streak_freezer_for_date(p_user_id uuid, p_record_date date)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_deadline timestamptz := private.deadline_9pm(p_user_id,p_record_date);
  v_freezer public.streak_freezers%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR extract(dow FROM p_record_date) NOT BETWEEN 1 AND 5 THEN RETURN false; END IF;
  -- Toolbar/stat RPCs can arrive together. Serialize activation per user so
  -- concurrent reads cannot consume two freezers for the same missed day.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  IF (p_record_date >= date '2026-12-21' AND now() < private.deadline_day_start(p_user_id,p_record_date+1)) OR private.deadline_day_shortened(p_user_id,p_record_date) OR now() < v_deadline OR public.streak_requirement_met(p_user_id, p_record_date) THEN RETURN false; END IF;
  IF public.streak_day_is_protected(p_user_id, p_record_date) THEN RETURN true; END IF;

  -- Daily freezers always have priority.
  SELECT * INTO v_freezer
  FROM public.streak_freezers freezer
  WHERE freezer.user_id = p_user_id
    AND freezer.freezer_type = 'daily'
    AND freezer.used_at IS NULL
    AND freezer.applied_to_date IS NULL
    AND freezer.purchased_at <= v_deadline
  ORDER BY freezer.purchased_at, freezer.id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF FOUND THEN
    UPDATE public.streak_freezers
    SET applied_to_date = p_record_date,
        protected_through_date = p_record_date,
        activated_at = v_deadline,
        protection_ends_at = v_deadline + interval '24 hours',
        expires_at = (p_record_date + 1)
    WHERE id = v_freezer.id;
    RETURN true;
  END IF;

  -- A weekly freezer is used only when no daily freezer can protect this day.
  SELECT * INTO v_freezer
  FROM public.streak_freezers freezer
  WHERE freezer.user_id = p_user_id
    AND freezer.freezer_type = 'weekly'
    AND freezer.used_at IS NULL
    AND freezer.applied_to_date IS NULL
    AND freezer.purchased_at <= v_deadline
  ORDER BY freezer.purchased_at, freezer.id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF FOUND THEN
    UPDATE public.streak_freezers
    SET applied_to_date = p_record_date,
        protected_through_date = p_record_date + 6,
        activated_at = v_deadline,
        protection_ends_at = v_deadline + interval '7 days',
        expires_at = p_record_date + 7
    WHERE id = v_freezer.id;
    RETURN true;
  END IF;

  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_streak_protection_state()
 RETURNS TABLE(active boolean, protection_kind text, freezer_type text, activated_at timestamp with time zone, protection_ends_at timestamp with time zone, applied_to_date date)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  PERFORM 1 FROM public.compute_strict_streak(v_user_id);
  RETURN QUERY
  SELECT true,
    CASE WHEN freezer.source IN ('simons_purse', 'simons_coin') THEN freezer.source ELSE 'freezer' END,
    freezer.freezer_type, freezer.activated_at, freezer.protection_ends_at, freezer.applied_to_date
  FROM public.streak_freezers freezer
  WHERE freezer.user_id = v_user_id AND freezer.applied_to_date IS NOT NULL
    AND freezer.protection_ends_at > now()
    AND NOT EXISTS (
      SELECT 1 FROM generate_series(freezer.applied_to_date + 1, private.deadline_day_at(v_user_id,now()), interval '1 day') day
      WHERE public.streak_requirement_met(v_user_id, day::date)
    )
  ORDER BY CASE WHEN freezer.source IN ('simons_purse', 'simons_coin') THEN 0 ELSE 1 END,
    freezer.activated_at DESC NULLS LAST LIMIT 1;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::text, NULL::text, NULL::timestamptz, NULL::timestamptz, NULL::date;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_toolbar_stats_v3()
 RETURNS TABLE(user_id uuid, total_denarii bigint, current_streak integer, longest_streak integer, consecutive_inactive integer, cumulative_inactive integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  RETURN QUERY
  WITH strict AS (
    SELECT * FROM public.compute_strict_streak(v_user_id) LIMIT 1
  ),
  latest_snapshot AS (
    SELECT snapshot.current_streak, snapshot.longest_streak
    FROM public.streakboard_snapshots snapshot
    WHERE snapshot.user_id = v_user_id
      AND snapshot.snapshot_date >= private.deadline_day_at(v_user_id,now()) - 7
    ORDER BY snapshot.snapshot_date DESC, snapshot.created_at DESC
    LIMIT 1
  )
  SELECT
    v_user_id,
    public.get_user_denarii_total(v_user_id)::bigint,
    CASE
      WHEN COALESCE(strict.current_streak, 0) = 0
        AND COALESCE(strict.consecutive_inactive, 0) = 0
      THEN GREATEST(COALESCE(strict.current_streak, 0), COALESCE(latest_snapshot.current_streak, 0))
      ELSE COALESCE(strict.current_streak, 0)
    END::integer,
    GREATEST(COALESCE(strict.longest_streak, 0), COALESCE(latest_snapshot.longest_streak, 0))::integer,
    COALESCE(strict.consecutive_inactive, 0)::integer,
    COALESCE(strict.cumulative_inactive, 0)::integer
  FROM strict
  LEFT JOIN latest_snapshot ON true
  LIMIT 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.use_streak_recovery_relic(p_relic_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 uid uuid:=auth.uid(); v_today date:=private.deadline_day_at(uid,now());
 v_join date; v_relic public.relic_types; v_current integer; v_longest integer;
 v_target integer; v_earned integer; v_baseline integer; v_anchor date;
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
 IF p_relic_slug NOT IN ('thieves-request','redemption-coin') OR p_relic_slug IS NULL THEN RAISE EXCEPTION 'Choose a streak recovery relic.'; END IF;
 SELECT timezone('Africa/Douala',created_at)::date INTO v_join FROM public.profiles WHERE id=uid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Account not found.'; END IF;
 SELECT * INTO v_relic FROM public.relic_types WHERE slug=p_relic_slug AND is_active;
 IF NOT FOUND THEN RAISE EXCEPTION 'Relic not found.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.relic_inventory WHERE user_id=uid AND relic_type_id=v_relic.id AND quantity>0) THEN RAISE EXCEPTION 'You do not own this relic.'; END IF;
 SELECT current_streak,longest_streak INTO v_current,v_longest FROM public.compute_strict_streak(uid);
 v_current:=coalesce(v_current,0);v_longest:=coalesce(v_longest,0);
 IF p_relic_slug='redemption-coin' THEN
  v_target:=greatest(1,v_today-v_join+1);
 ELSE
  -- Count each genuinely earned/verified day once, across every broken streak.
  WITH earned_dates AS (
   SELECT achievement_date AS day FROM public.streak_achievement_days WHERE user_id=uid AND source_kind IN ('earned','restored') AND achievement_date<=v_today
   UNION
   SELECT day::date FROM generate_series(v_join,v_today,interval '1 day') day WHERE public.streak_requirement_met(uid,day::date)
  ) SELECT count(*)::integer INTO v_earned FROM earned_dates;
  -- Reviewed pre-ledger evidence establishes a minimum, never an account-age
  -- restoration or a purchased-day balance.
  SELECT minimum_qualifying_days,effective_date INTO v_baseline,v_anchor
  FROM public.streak_achievement_baselines WHERE user_id=uid
   AND coalesce(source_reference,'') !~* 'redemption|purchased|simons|simon.s|thief';
  IF FOUND THEN
   WITH earned_dates AS (
    SELECT achievement_date AS day FROM public.streak_achievement_days WHERE user_id=uid AND source_kind IN ('earned','restored') AND achievement_date<=v_today
    UNION SELECT day::date FROM generate_series(v_join,v_today,interval '1 day') day WHERE public.streak_requirement_met(uid,day::date)
   ) SELECT greatest(v_earned,v_baseline+count(*)::integer) INTO v_earned FROM earned_dates WHERE day>v_anchor;
  END IF;
  v_target:=v_earned;
 END IF;
 IF v_target<=v_current THEN
  RETURN jsonb_build_object('success',false,'restored_days',0,'message','There are no additional streak days to restore. Your relic was not used.');
 END IF;
 UPDATE public.relic_inventory SET quantity=quantity-1 WHERE user_id=uid AND relic_type_id=v_relic.id AND quantity>0;
 INSERT INTO public.streak_manual_adjustments(user_id,effective_date,current_streak,longest_streak,reason,created_at)
 VALUES(uid,v_today,v_target,greatest(v_target,v_longest),CASE WHEN p_relic_slug='redemption-coin' THEN 'Redemption Coin restored streak to Full Circle account age' ELSE 'The Thief''s Request restored previously earned streak days' END,clock_timestamp())
 ON CONFLICT(user_id) DO UPDATE SET effective_date=EXCLUDED.effective_date,current_streak=EXCLUDED.current_streak,
 longest_streak=greatest(public.streak_manual_adjustments.longest_streak,EXCLUDED.longest_streak),reason=EXCLUDED.reason,created_at=EXCLUDED.created_at;
 IF p_relic_slug='thieves-request' AND NOT public.streak_requirement_met(uid,v_today)
  AND NOT EXISTS(SELECT 1 FROM public.streak_achievement_days WHERE user_id=uid AND achievement_date=v_today AND source_kind IN ('earned','restored')) THEN
  INSERT INTO scripture_games.thief_recovery_day_credits(user_id,record_date,restored_streak)
  VALUES(uid,v_today,v_target) ON CONFLICT(user_id,record_date) DO NOTHING;
 END IF;
 INSERT INTO public.relic_usage_log(user_id,relic_type_id,effect_applied)
 VALUES(uid,v_relic.id,CASE WHEN p_relic_slug='redemption-coin' THEN 'restore_join_streak:' ELSE 'restore_earned_streak:' END||v_target);
 PERFORM public.refresh_user_streak_snapshot(uid);
 RETURN jsonb_build_object('success',true,'effect',CASE WHEN p_relic_slug='redemption-coin' THEN 'restore_join_streak' ELSE 'restore_earned_streak' END,
  'current_streak',v_target,'restored_days',v_target-v_current,'denarii_awarded',0,
  'message',v_relic.name||' restored your streak to '||v_target||' days.');
END $function$;

CREATE OR REPLACE FUNCTION public.apply_redemption_coin_account_age()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_join_date date;
  v_use_date date := private.deadline_day_at(NEW.user_id,coalesce(NEW.created_at,now()));
  v_account_days integer;
BEGIN
  IF coalesce(NEW.effect_applied, '') NOT LIKE 'restore_join_streak:%' THEN
    RETURN NEW;
  END IF;

  SELECT (profile.created_at AT TIME ZONE 'Africa/Douala')::date
  INTO v_join_date
  FROM public.profiles profile
  WHERE profile.id = NEW.user_id;

  IF v_join_date IS NULL THEN
    RETURN NEW;
  END IF;

  v_account_days := greatest(1, v_use_date - v_join_date + 1);

  INSERT INTO public.streak_manual_adjustments AS adjustment (
    user_id,
    effective_date,
    current_streak,
    longest_streak,
    reason,
    created_at
  ) VALUES (
    NEW.user_id,
    v_use_date,
    v_account_days,
    v_account_days,
    'Redemption Coin restored streak to Full Circle account age',
    now()
  )
  ON CONFLICT (user_id) DO UPDATE
  SET effective_date = greatest(adjustment.effective_date, EXCLUDED.effective_date),
      current_streak = greatest(adjustment.current_streak, EXCLUDED.current_streak),
      longest_streak = greatest(
        adjustment.longest_streak,
        adjustment.current_streak,
        EXCLUDED.longest_streak,
        EXCLUDED.current_streak
      ),
      reason = CASE
        WHEN EXCLUDED.current_streak >= adjustment.current_streak THEN EXCLUDED.reason
        ELSE adjustment.reason
      END,
      created_at = now();

  PERFORM public.refresh_user_streak_snapshot(NEW.user_id);
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.materialize_revival_relic_streak(p_user_id uuid, p_used_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cutoff date;
  v_join_date date;
  v_restored integer := 0;
  v_live_current integer := 0;
  v_live_longest integer := 0;
  v_recovered_current integer := 0;
  v_anchor_current integer := 0;
  v_anchor_longest integer := 0;
BEGIN
  IF p_user_id IS NULL OR p_used_at IS NULL THEN
    RETURN jsonb_build_object('materialized', false, 'reason', 'missing_relic_use');
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('full-circle-revival-relic:' || p_user_id::text, 0)
  );

  SELECT (profile.created_at AT TIME ZONE 'Africa/Douala')::date
  INTO v_join_date
  FROM public.profiles profile
  WHERE profile.id = p_user_id;

  IF v_join_date IS NULL THEN
    RETURN jsonb_build_object('materialized', false, 'reason', 'profile_not_found');
  END IF;

  v_cutoff := private.deadline_day_at(p_user_id,p_used_at)
    - CASE
        WHEN private.deadline_day_at(p_user_id,p_used_at)<date '2026-12-21' AND p_used_at>=private.deadline_9pm(p_user_id,private.deadline_day_at(p_user_id,p_used_at)) THEN 0
        ELSE 1
      END;

  IF v_cutoff < v_join_date THEN
    RETURN jsonb_build_object('materialized', false, 'reason', 'no_eligible_day');
  END IF;

  SELECT
    coalesce(streak.current_streak, 0),
    coalesce(streak.longest_streak, 0)
  INTO v_live_current, v_live_longest
  FROM public.get_authoritative_streak(p_user_id) streak
  LIMIT 1;

  /* This may return zero when use_relic() already inserted the repaired row.
     Zero is an idempotent success, not a reason to skip the forward anchor. */
  v_restored := public.restore_thiefs_request_history(p_user_id, v_cutoff);

  SELECT count(*)::integer
  INTO v_recovered_current
  FROM generate_series(v_join_date, v_cutoff, interval '1 day') day(record_date)
  WHERE (
      extract(dow FROM day.record_date) BETWEEN 1 AND 5
      OR (
        extract(dow FROM day.record_date) = 0
        AND day.record_date::date >= date '2026-08-02'
      )
      OR (
        extract(dow FROM day.record_date) = 6
        AND EXISTS (
          SELECT 1
          FROM public.quiz_sessions session
          WHERE session.session_date = day.record_date::date
            AND session.quiz_type = 'saturday'
        )
      )
    )
    AND (
      public.streak_requirement_met(p_user_id, day.record_date::date)
      OR public.streak_day_is_restored(p_user_id, day.record_date::date)
      OR public.streak_day_is_purchased(p_user_id, day.record_date::date)
    );

  IF v_recovered_current <= 0 THEN
    RETURN jsonb_build_object(
      'materialized', false,
      'reason', 'no_recovered_streak',
      'restoration_rows_added', v_restored
    );
  END IF;

  INSERT INTO public.streak_manual_adjustments AS adjustment (
    user_id,
    effective_date,
    current_streak,
    longest_streak,
    reason,
    created_at
  ) VALUES (
    p_user_id,
    v_cutoff,
    v_recovered_current,
    greatest(v_live_longest, v_live_current, v_recovered_current),
    'Revival relic permanently restored the streak through ' || v_cutoff::text,
    clock_timestamp()
  )
  ON CONFLICT (user_id) DO UPDATE
  SET effective_date = greatest(adjustment.effective_date, EXCLUDED.effective_date),
      current_streak = greatest(adjustment.current_streak, EXCLUDED.current_streak),
      longest_streak = greatest(
        adjustment.longest_streak,
        adjustment.current_streak,
        EXCLUDED.longest_streak,
        EXCLUDED.current_streak
      ),
      reason = CASE
        WHEN EXCLUDED.current_streak >= adjustment.current_streak THEN EXCLUDED.reason
        ELSE adjustment.reason
      END,
      created_at = clock_timestamp()
  RETURNING current_streak, longest_streak
  INTO v_anchor_current, v_anchor_longest;

  PERFORM public.refresh_user_streak_snapshot(p_user_id);

  RETURN jsonb_build_object(
    'materialized', true,
    'user_id', p_user_id,
    'cutoff_date', v_cutoff,
    'restoration_rows_added', v_restored,
    'current_streak', v_anchor_current,
    'longest_streak', v_anchor_longest
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_sunday_reading_engagement(p_user_id uuid, p_record_date date, p_engagement text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'You can only record your own reading activity.';
  END IF;
  IF p_engagement IS DISTINCT FROM 'reading_interaction' THEN RETURN false; END IF;
  IF p_record_date <> private.deadline_day_at(p_user_id,now())
    OR extract(dow FROM p_record_date) <> 0
    OR now()>=private.deadline_9pm(p_user_id,p_record_date)
  THEN
    RETURN false;
  END IF;

  INSERT INTO public.daily_records(
    user_id, record_date, day_type, attendance_status,
    meditation_submitted, streak_valid, sunday_reading_opened_at
  ) VALUES (
    p_user_id, p_record_date, 'sunday', 'unmarked', false, true, now()
  )
  ON CONFLICT (user_id, record_date) DO UPDATE
  SET day_type = 'sunday',
      streak_valid = true,
      sunday_reading_opened_at = coalesce(
        public.daily_records.sunday_reading_opened_at,
        EXCLUDED.sunday_reading_opened_at
      );

  PERFORM public.synchronize_daily_record_streak_valid(p_user_id, p_record_date);
  PERFORM public.refresh_user_streak_snapshot(p_user_id);
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_sunday_reading_open(p_user_id uuid, p_record_date date DEFAULT NULL::date)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE local_now timestamptz := clock_timestamp(); local_day date:=private.deadline_day_at(p_user_id,local_now);
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'You can only record your own reading activity.';
  END IF;
  p_record_date:=coalesce(p_record_date,local_day);
  IF p_record_date IS DISTINCT FROM local_day OR extract(dow FROM p_record_date)<>0
    OR local_now>=private.deadline_9pm(p_user_id,local_day) OR NOT EXISTS (
      SELECT 1 FROM public.daily_narratives WHERE narrative_date=p_record_date
    ) THEN RETURN false; END IF;
  INSERT INTO public.daily_records(user_id,record_date,day_type,attendance_status,meditation_submitted,streak_valid,sunday_reading_opened_at)
    VALUES(p_user_id,p_record_date,'sunday','unmarked',false,true,clock_timestamp())
  ON CONFLICT (user_id,record_date) DO UPDATE
    SET sunday_reading_opened_at=coalesce(daily_records.sunday_reading_opened_at,excluded.sunday_reading_opened_at),
        streak_valid=true;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION private.drop_inactive_tent_cadets()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  local_day date;
  candidate record;
  live_streak integer;
begin
  for candidate in
    select m.id, m.user_id, m.joined_at
    from public.tent_members m
    where m.role = 'cadet'
      and timezone('Africa/Douala', m.joined_at)::date <= private.deadline_day_at(m.user_id,now()) - 5
    order by m.user_id
  loop
    -- Insight submissions remain eligible through the user's local midnight.
    local_day:=private.deadline_day_at(candidate.user_id,now())-1;
    -- The canonical engine settles missing days and honors active freezers,
    -- reviewed restorations and purchases before checking eligibility.
    select s.current_streak into live_streak
    from public.compute_strict_streak(candidate.user_id) s;

    if live_streak = 0 and (
      select count(*) = 5
        and bool_and(s.settled and s.current_streak = 0
          and not s.protected and s.outcome in ('missed', 'neutral')
          and not public.streak_day_is_protected(candidate.user_id, s.record_date))
      from public.streak_forward_daily_states s
      where s.user_id = candidate.user_id
        and s.record_date between local_day - 4 and local_day
    ) then
      -- Only the exact cadet membership is removed. Preserve account, role,
      -- camp, subscription, currency, history and unrelated memberships.
      delete from public.tent_members m
      where m.id = candidate.id and m.user_id = candidate.user_id
        and m.joined_at = candidate.joined_at and m.role = 'cadet';
    end if;
  end loop;
end;
$function$;
NOTIFY pgrst, 'reload schema';
