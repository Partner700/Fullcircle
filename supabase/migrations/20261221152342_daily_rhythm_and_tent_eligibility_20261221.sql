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
      AND r.meditation_submitted_at >= (p_record_date::timestamp AT TIME ZONE 'Africa/Douala')
      AND r.meditation_submitted_at < ((p_record_date + time '21:00') AT TIME ZONE 'Africa/Douala')
    ) OR EXISTS (
      SELECT 1 FROM public.game_attempts a
      WHERE a.user_id=p_user_id AND a.narrative_date=p_record_date AND a.level>=1 AND a.status='passed'
      AND a.completed_at >= (p_record_date::timestamp AT TIME ZONE 'Africa/Douala')
      AND a.completed_at < ((p_record_date + time '21:00') AT TIME ZONE 'Africa/Douala')
    ) OR (
      SELECT count(*)>=3 AND coalesce(sum(cardinality(regexp_split_to_array(trim(i.body),'[[:space:]]+'))),0)>=100
      FROM public.scripture_verse_insights i
      WHERE i.user_id=p_user_id AND NOT coalesce(i.is_question,false) AND trim(i.body)<>''
      AND i.created_at >= (p_record_date::timestamp AT TIME ZONE 'Africa/Douala')
      AND i.created_at < ((p_record_date+1)::timestamp AT TIME ZONE 'Africa/Douala')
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
CREATE OR REPLACE FUNCTION public.compute_strict_streak(p_user_id uuid)
 RETURNS TABLE(current_streak integer, longest_streak integer, consecutive_inactive integer, cumulative_inactive integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today date := timezone('Africa/Douala', now())::date;
  v_local_time time := timezone('Africa/Douala', now())::time;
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
      ELSIF extract(dow FROM v_check) = 0 THEN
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
CREATE OR REPLACE FUNCTION public.is_streak_day_complete(p_user_id uuid, p_date date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_date >= date '2026-12-21' THEN RETURN public.streak_requirement_met(p_user_id,p_date) OR public.streak_day_is_protected(p_user_id,p_date) OR public.streak_day_is_restored(p_user_id,p_date) OR public.streak_day_is_purchased(p_user_id,p_date); END IF;
  IF NOT public.is_required_streak_day(p_date) THEN
    RETURN false;
  END IF;

  IF EXTRACT(DOW FROM p_date) = 6 THEN
    RETURN
      EXISTS (
        SELECT 1
        FROM public.quiz_attempts qa
        JOIN public.quiz_sessions qs ON qs.id = qa.quiz_session_id
        WHERE qa.user_id = p_user_id
          AND qs.session_date = p_date
          AND qs.quiz_type = 'saturday'
          AND qa.status = 'submitted'
      )
      OR EXISTS (
        SELECT 1
        FROM public.daily_records dr
        WHERE dr.user_id = p_user_id
          AND dr.record_date = p_date
          AND COALESCE(dr.streak_valid, false) = true
      )
      OR EXISTS (
        SELECT 1
        FROM public.streak_freezers sf
        WHERE sf.user_id = p_user_id
          AND sf.applied_to_date = p_date
          AND sf.freezer_type = 'weekly'
          AND sf.source = 'relic'
      );
  END IF;

  RETURN
    EXISTS (
      SELECT 1
      FROM public.daily_records dr
      WHERE dr.user_id = p_user_id
        AND dr.record_date = p_date
        AND (
          COALESCE(dr.streak_valid, false) = true
          OR (
            COALESCE(dr.attendance_status, 'unmarked') = 'present'
            AND COALESCE(dr.meditation_submitted, false) = true
            AND (
              dr.meditation_submitted_at IS NULL
              OR scripture_games.meditation_submission_is_timely(dr.user_id,dr.record_date,dr.meditation_submitted_at)
            )
          )
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.streak_freezers sf
      WHERE sf.user_id = p_user_id
        AND sf.applied_to_date = p_date
        AND (sf.expires_at IS NULL OR sf.expires_at >= p_date)
    );
END;
$function$;
CREATE OR REPLACE FUNCTION public.mark_cadet_attendance(p_sentry_id uuid, p_cadet_id uuid, p_record_date text, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_local_now timestamp := timezone('Africa/Douala', now());
  v_record_date date;
  v_day_type text;
  v_attendance_late boolean;
  v_record public.daily_records%ROWTYPE;
  v_reward_awarded boolean := false;
  v_reward_removed boolean := false;
  v_reward_id uuid;
BEGIN
  IF v_caller IS NULL OR v_caller IS DISTINCT FROM p_sentry_id THEN
    RAISE EXCEPTION 'You can only mark attendance from your own account.';
  END IF;
  IF p_record_date !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'Invalid attendance date.';
  END IF;
  v_record_date := p_record_date::date;
  IF v_record_date IS DISTINCT FROM v_local_now::date THEN
    RAISE EXCEPTION 'Attendance can only be marked for today.';
  END IF;
  IF p_status NOT IN ('present', 'absent') THEN
    RAISE EXCEPTION 'Attendance status must be present or absent.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.tent_members cadet_member
    JOIN public.tents tent ON tent.id = cadet_member.tent_id
    LEFT JOIN public.tent_members sentry_member
      ON sentry_member.tent_id = tent.id
      AND sentry_member.user_id = v_caller
      AND sentry_member.role = 'sentry'
    WHERE cadet_member.user_id = p_cadet_id
      AND cadet_member.role = 'cadet'
      AND (tent.sentry_id = v_caller OR sentry_member.id IS NOT NULL)
  )
  AND NOT public.is_instructor(v_caller) THEN
    RAISE EXCEPTION 'You can only mark attendance for cadets in your assigned tent.';
  END IF;

  v_day_type := CASE
    WHEN extract(dow FROM v_record_date) = 0 THEN 'sunday'
    WHEN extract(dow FROM v_record_date) = 6 THEN 'saturday'
    ELSE 'weekday'
  END;
  v_attendance_late := v_local_now::time >= time '12:00';

  INSERT INTO public.daily_records (
    user_id, record_date, day_type, attendance_status,
    attendance_marked_at, attendance_marked_by, attendance_late,
    meditation_submitted, streak_valid
  ) VALUES (
    p_cadet_id, v_record_date, v_day_type, p_status,
    now(), v_caller, v_attendance_late, false,
    CASE WHEN v_day_type = 'sunday' THEN NULL ELSE false END
  )
  ON CONFLICT (user_id, record_date) DO UPDATE SET
    day_type = EXCLUDED.day_type,
    attendance_status = EXCLUDED.attendance_status,
    attendance_marked_at = CASE
      WHEN public.daily_records.attendance_marked_at IS NOT NULL
      THEN public.daily_records.attendance_marked_at
      ELSE EXCLUDED.attendance_marked_at
    END,
    attendance_marked_by = EXCLUDED.attendance_marked_by,
    attendance_late = CASE
      WHEN public.daily_records.attendance_marked_at IS NOT NULL
      THEN coalesce(public.daily_records.attendance_late, false)
      ELSE EXCLUDED.attendance_late
    END,
    streak_valid = CASE
      WHEN EXCLUDED.day_type = 'sunday' THEN NULL
      WHEN EXCLUDED.day_type = 'weekday' THEN
        EXCLUDED.attendance_status = 'present'
        AND coalesce(public.daily_records.meditation_submitted, false)
        AND (
          public.daily_records.meditation_submitted_at IS NULL
          OR scripture_games.meditation_submission_is_timely(public.daily_records.user_id,public.daily_records.record_date,public.daily_records.meditation_submitted_at)
        )
      ELSE coalesce(public.daily_records.quiz_attempt_id IS NOT NULL, false)
    END
  RETURNING * INTO v_record;

  -- Marking at least one cadet before midday supplies the sentry's attendance
  -- half. Their own meditation completes the weekday streak immediately.
  IF v_day_type = 'weekday' AND NOT v_attendance_late AND public.is_sentry(v_caller) THEN
    INSERT INTO public.daily_records (
      user_id, record_date, day_type, attendance_status,
      attendance_marked_at, attendance_marked_by, attendance_late,
      meditation_submitted, streak_valid
    ) VALUES (
      v_caller, v_record_date, v_day_type, 'present',
      now(), v_caller, false, false, false
    )
    ON CONFLICT (user_id, record_date) DO UPDATE SET
      day_type = EXCLUDED.day_type,
      attendance_status = CASE
        WHEN coalesce(public.daily_records.attendance_status, 'unmarked') <> 'absent' THEN 'present'
        ELSE public.daily_records.attendance_status
      END,
      attendance_marked_at = coalesce(public.daily_records.attendance_marked_at, EXCLUDED.attendance_marked_at),
      attendance_marked_by = EXCLUDED.attendance_marked_by,
      attendance_late = false,
      streak_valid = CASE
        WHEN coalesce(public.daily_records.attendance_status, 'unmarked') <> 'absent'
          AND coalesce(public.daily_records.meditation_submitted, false)
          AND (
            public.daily_records.meditation_submitted_at IS NULL
            OR scripture_games.meditation_submission_is_timely(public.daily_records.user_id,public.daily_records.record_date,public.daily_records.meditation_submitted_at)
          )
        THEN true
        ELSE coalesce(public.daily_records.streak_valid, false)
      END;
  END IF;

  IF p_status = 'present' THEN
    INSERT INTO public.denarii_ledger_entries (
      user_id, amount, source_type, source_reference, description
    )
    SELECT p_cadet_id, 1000, 'attendance', v_record_date::text, 'Attendance reward'
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.denarii_ledger_entries entry
      WHERE entry.user_id = p_cadet_id
        AND entry.source_type = 'attendance'
        AND entry.source_reference = v_record_date::text
        AND entry.amount IN (200, 1000)
    )
    RETURNING id INTO v_reward_id;
    v_reward_awarded := v_reward_id IS NOT NULL;
  ELSE
    WITH deleted AS (
      DELETE FROM public.denarii_ledger_entries entry
      WHERE entry.user_id = p_cadet_id
        AND entry.source_type = 'attendance'
        AND entry.source_reference = v_record_date::text
        AND entry.amount IN (200, 1000)
      RETURNING entry.id
    )
    SELECT EXISTS(SELECT 1 FROM deleted) INTO v_reward_removed;
  END IF;

  PERFORM public.synchronize_daily_record_streak_valid(p_cadet_id,v_record_date);
  PERFORM public.synchronize_daily_record_streak_valid(v_caller,v_record_date);
  SELECT * INTO v_record FROM public.daily_records WHERE user_id=p_cadet_id AND record_date=v_record_date;
  RETURN jsonb_build_object(
    'record_id', v_record.id,
    'attendance_status', v_record.attendance_status,
    'attendance_late', v_record.attendance_late,
    'reward_awarded', v_reward_awarded,
    'reward_removed', v_reward_removed,
    'devotion_submitted', coalesce(v_record.meditation_submitted, false),
    'streak_valid', v_record.streak_valid
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.reward_attendance(p_user_id uuid,p_record_date text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.daily_records WHERE user_id=p_user_id AND record_date=p_record_date::date AND attendance_status='present' AND attendance_marked_by IS NOT NULL) THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance:'||p_user_id::text||':'||p_record_date,0));
  INSERT INTO public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
  SELECT p_user_id,CASE WHEN p_record_date::date>=date '2026-12-21' THEN 1000 ELSE 200 END,'attendance',p_record_date,'Attendance reward'
  WHERE NOT EXISTS(SELECT 1 FROM public.denarii_ledger_entries WHERE user_id=p_user_id AND source_type='attendance' AND source_reference=p_record_date);
END; $$;
REVOKE EXECUTE ON FUNCTION public.reward_attendance(uuid,text) FROM PUBLIC, anon;
CREATE OR REPLACE FUNCTION public.get_tent_join_options()
 RETURNS TABLE(id uuid, name text, profile_image_url text, cadet_count bigint, cadet_limit integer, requested boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select t.id, t.name, t.profile_image_url, public.tent_cadet_count(t.id)::bigint,
    public.tent_cadet_limit(t.id)::integer, exists (
      select 1 from public.tent_join_requests r
      where r.user_id = auth.uid() and r.tent_id = t.id and r.status = 'pending'
    )
  from public.tents t
  where auth.uid() is not null and t.camp_id = 1
    and not camp_management.is_admin()
    and exists (select 1 from public.role_assignments r
      where r.user_id = auth.uid() and r.role = 'cadet' and r.status in ('active', 'approved'))
    and not exists (select 1 from public.tent_members m where m.user_id = auth.uid())
    and (exists (select 1 from private.resident_tent_trials where user_id = auth.uid())
      or coalesce((select s.longest_streak >= 3 from public.compute_strict_streak(auth.uid()) s), false))
  order by t.name, t.id;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_resident_tent_eligibility()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  first_join boolean;
  eligible boolean;
  previously_joined boolean;
begin
  if TG_TABLE_NAME = 'tent_members' and to_jsonb(NEW)->>'role' <> 'cadet' then return NEW; end if;
  select exists(select 1 from private.resident_tent_trials where user_id = NEW.user_id) into previously_joined;
  if not previously_joined then
    select longest_streak >= 3 into eligible from public.compute_strict_streak(NEW.user_id);
    if not coalesce(eligible, false) then raise exception 'Reach a 3-day streak to unlock Tent access.'; end if;
  end if;
  if TG_TABLE_NAME = 'tent_join_requests' then return NEW; end if;
  insert into private.resident_tent_trials(user_id) values (NEW.user_id)
    on conflict do nothing returning true into first_join;
  if coalesce(first_join, false) and not exists (
    select 1 from public.subscriptions where user_id = NEW.user_id and status in ('active','grace')
      and public.has_current_subscription_access(NEW.user_id)
  ) then
    insert into public.subscriptions(user_id,status,trial_started_at,trial_ends_at)
      values (NEW.user_id,'trial',now(),now()+interval '1 month')
      on conflict (user_id) do update set status='trial',trial_started_at=excluded.trial_started_at,
        trial_ends_at=excluded.trial_ends_at,current_period_end=null,updated_at=now();
  end if;
  return NEW;
end;
$function$;

CREATE OR REPLACE FUNCTION public.respond_to_tent_invitation(p_invitation_id uuid, p_accept boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid := auth.uid(); i private.tent_invitations%rowtype; t public.tents%rowtype; eligible boolean;
begin
  if actor is null then raise exception 'Sign in to respond to an invitation.'; end if;
  perform 1 from public.profiles where id=actor for update;
  select * into i from private.tent_invitations where id=p_invitation_id and recipient_id=actor and status='pending' for update;
  if not found then raise exception 'Pending invitation not found.'; end if;
  if p_accept is null then raise exception 'Choose whether to accept or decline.'; end if;
  if not p_accept then
    update private.tent_invitations set status='declined',responded_at=now() where id=i.id;
    return true;
  end if;
  select * into t from public.tents where id=i.tent_id and camp_id=1 for update;
  if not found or not (t.sentry_id is not distinct from i.invited_by or exists(select 1 from public.tent_members m where m.tent_id=i.tent_id and m.user_id=i.invited_by and m.role='sentry')) then raise exception 'This invitation is no longer valid.'; end if;
  if not exists(select 1 from public.role_assignments where user_id=actor and role='cadet' and status in ('active','approved')) or exists(select 1 from public.tent_members where user_id=actor) then raise exception 'Only unassigned active residents can accept invitations.'; end if;
  select longest_streak>= 3 into eligible from public.compute_strict_streak(actor);
  if not coalesce(eligible,false) then raise exception 'Reach a 3-day streak before accepting this invitation.'; end if;
  if public.tent_cadet_count(t.id)>=public.tent_cadet_limit(t.id) then raise exception 'This tent is full. Your invitation remains pending.'; end if;
  update private.tent_invitations set status='accepted',responded_at=now() where id=i.id;
  insert into public.tent_members(tent_id,user_id,role) values(t.id,actor,'cadet');
  update public.tent_join_requests set status='cancelled',reviewed_at=now() where user_id=actor and status='pending';
  perform public.notify_user(i.invited_by,actor,'tent_join_request','Tent invitation accepted','A resident accepted your invitation to ' || t.name || '.','cadets',jsonb_build_object('tent_id',t.id,'invitation_id',i.id));
  return true;
end; $function$;

CREATE OR REPLACE FUNCTION public.get_my_tent_invitations()
 RETURNS TABLE(invitation_id uuid, tent_name text, sentry_name text, longest_streak integer, has_space boolean, can_accept boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare streak integer; actor uuid := auth.uid();
begin
  if actor is null or exists(select 1 from public.tent_members where user_id=actor) then return; end if;
  if not exists(select 1 from private.tent_invitations where recipient_id=actor and status='pending') then return; end if;
  select s.longest_streak into streak from public.compute_strict_streak(actor) s;
  return query select i.id,t.name,p.display_name,coalesce(streak,0),public.tent_cadet_count(t.id)<public.tent_cadet_limit(t.id),
    coalesce(streak,0)>= 3 and public.tent_cadet_count(t.id)<public.tent_cadet_limit(t.id)
  from private.tent_invitations i join public.tents t on t.id=i.tent_id join public.profiles p on p.id=i.invited_by
  where i.recipient_id=actor and i.status='pending' and t.camp_id=1
    and (t.sentry_id=i.invited_by or exists(select 1 from public.tent_members m where m.tent_id=t.id and m.user_id=i.invited_by and m.role='sentry'))
  order by i.created_at desc;
end; $function$;
CREATE OR REPLACE FUNCTION private.refresh_streak_from_insight() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid; d date;
BEGIN
  IF TG_OP='DELETE' THEN uid:=OLD.user_id; d:=timezone('Africa/Douala',OLD.created_at)::date; ELSE uid:=NEW.user_id; d:=timezone('Africa/Douala',NEW.created_at)::date; END IF;
  IF d >= date '2026-12-21' THEN
    PERFORM public.record_streak_achievement_day(uid,d);
    PERFORM public.reconcile_forward_streak_from_date(uid,d);
    PERFORM public.synchronize_daily_record_streak_valid(uid,d);
    PERFORM public.refresh_user_streak_snapshot(uid);
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
REVOKE EXECUTE ON FUNCTION private.refresh_streak_from_insight() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS refresh_streak_from_insight ON public.scripture_verse_insights;
CREATE TRIGGER refresh_streak_from_insight AFTER INSERT OR UPDATE OF body OR DELETE ON public.scripture_verse_insights FOR EACH ROW EXECUTE FUNCTION private.refresh_streak_from_insight();
