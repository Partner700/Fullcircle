-- Increase confirmed morning-call attendance to 2,000 Denarii from 2026-12-24.
-- Preserve previous rewards and all streak logic; prevent duplicate credits per user/date.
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

  PERFORM pg_advisory_xact_lock(hashtextextended('attendance:'||p_cadet_id::text||':'||v_record_date::text,0));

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
    SELECT p_cadet_id, CASE WHEN v_record_date >= date '2026-12-24' THEN 2000 WHEN v_record_date >= date '2026-12-21' THEN 1000 ELSE 200 END, 'attendance', v_record_date::text, 'Attendance reward'
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.denarii_ledger_entries entry
      WHERE entry.user_id = p_cadet_id
        AND entry.source_type = 'attendance'
        AND entry.source_reference = v_record_date::text
    )
    RETURNING id INTO v_reward_id;
    v_reward_awarded := v_reward_id IS NOT NULL;
  ELSE
    WITH deleted AS (
      DELETE FROM public.denarii_ledger_entries entry
      WHERE entry.user_id = p_cadet_id
        AND entry.source_type = 'attendance'
        AND entry.source_reference = v_record_date::text
        AND entry.amount IN (200, 1000, 2000)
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

CREATE OR REPLACE FUNCTION public.reward_attendance(p_user_id uuid, p_record_date text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance:'||p_user_id::text||':'||p_record_date::date::text,0));
  IF NOT EXISTS (SELECT 1 FROM public.daily_records WHERE user_id=p_user_id AND record_date=p_record_date::date AND attendance_status='present' AND attendance_marked_by IS NOT NULL) THEN RETURN; END IF;
  INSERT INTO public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
  SELECT p_user_id,CASE WHEN p_record_date::date >= date '2026-12-24' THEN 2000 WHEN p_record_date::date >= date '2026-12-21' THEN 1000 ELSE 200 END,'attendance',p_record_date::date::text,'Attendance reward'
  WHERE NOT EXISTS(SELECT 1 FROM public.denarii_ledger_entries WHERE user_id=p_user_id AND source_type='attendance' AND source_reference=p_record_date::date::text);
END; $function$;
