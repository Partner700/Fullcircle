-- Preserve actual qualifying evidence and the existing Sunday/quiz/insight rules.
-- Daily games and meditation share the same personal deadline and real Sundial window.
CREATE TEMP TABLE fc_sundial_game_repair ON COMMIT DROP AS
SELECT DISTINCT a.user_id,a.narrative_date
FROM public.game_attempts a
JOIN scripture_games.meditation_extension_windows w
 ON w.user_id=a.user_id AND w.record_date=a.narrative_date
 AND a.completed_at>=w.activated_at AND a.completed_at<w.expires_at
WHERE a.narrative_date>=date '2026-12-21' AND a.status='passed' AND a.level>=1
 AND a.completed_at>=private.deadline_9pm(a.user_id,a.narrative_date)
 AND scripture_games.meditation_submission_is_timely(a.user_id,a.narrative_date,a.completed_at)
 AND NOT public.streak_requirement_met(a.user_id,a.narrative_date);

CREATE OR REPLACE FUNCTION public.streak_requirement_met(p_user_id uuid, p_record_date date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_record_date >= date '2026-12-21' THEN
    -- Opening Today's Reading on Sunday is an additional qualifying activity.
    -- Use the resident's personal day and 21:00 deadline, just as the opening RPC does.
    IF extract(dow FROM p_record_date) = 0 AND EXISTS (
      SELECT 1 FROM public.daily_records r
      WHERE r.user_id = p_user_id AND r.record_date = p_record_date
        AND r.sunday_reading_opened_at >= private.deadline_day_start(p_user_id,p_record_date)
        AND r.sunday_reading_opened_at < private.deadline_9pm(p_user_id,p_record_date)
    ) THEN
      RETURN true;
    END IF;

    -- Weekly Saturday Quiz qualification remains valid alongside daily evidence.
    RETURN (
      extract(dow FROM p_record_date) = 6 AND EXISTS (
        SELECT 1 FROM public.quiz_attempts attempt
        JOIN public.quiz_sessions session ON session.id = attempt.quiz_session_id
        WHERE attempt.user_id = p_user_id
          AND session.session_date = p_record_date
          AND session.quiz_type = 'saturday'
          AND attempt.status IN ('submitted', 'timed_out')
      )
    ) OR EXISTS (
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
      AND scripture_games.meditation_submission_is_timely(p_user_id,p_record_date,a.completed_at)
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

CREATE OR REPLACE FUNCTION private.refresh_streak_after_level_one_pass()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.narrative_date = private.deadline_day_at(NEW.user_id,now()) AND NEW.status='passed' AND NEW.level>=1 AND NEW.completed_at >= private.deadline_day_start(NEW.user_id,NEW.narrative_date) AND scripture_games.meditation_submission_is_timely(NEW.user_id,NEW.narrative_date,NEW.completed_at) THEN
    PERFORM public.record_streak_achievement_day(NEW.user_id,NEW.narrative_date);
    PERFORM public.synchronize_daily_record_streak_valid(NEW.user_id,NEW.narrative_date);
    PERFORM public.refresh_user_streak_snapshot(NEW.user_id);
  END IF;
  RETURN NEW;
END; $function$;

-- Backfill only genuine, previously excluded passes. No manual adjustment or extra relic charge.
DO $repair$
DECLARE affected record;
BEGIN
 FOR affected IN SELECT * FROM pg_temp.fc_sundial_game_repair ORDER BY user_id,narrative_date LOOP
  IF public.streak_requirement_met(affected.user_id,affected.narrative_date) THEN
   PERFORM public.record_streak_achievement_day(affected.user_id,affected.narrative_date);
   PERFORM public.reconcile_forward_streak_from_date(affected.user_id,affected.narrative_date);
   PERFORM public.synchronize_daily_record_streak_valid(affected.user_id,affected.narrative_date);
   PERFORM public.refresh_user_streak_snapshot(affected.user_id);
  END IF;
 END LOOP;
END $repair$;
