-- Daily Meditation of the Day reward of 500 Denarii, effective 2026-12-24.
-- No historical backfill. Award only after the validated submission RPC succeeds.
-- Preserve all existing source types and idempotently credit one reward per user/date.
ALTER TABLE public.denarii_ledger_entries
  DROP CONSTRAINT denarii_ledger_entries_source_type_check,
  ADD CONSTRAINT denarii_ledger_entries_source_type_check CHECK ((source_type = ANY (ARRAY['game_level'::text, 'game_blitz'::text, 'quiz_reward'::text, 'fortune_quiz_reward'::text, 'relic_purchase'::text, 'relic_reward'::text, 'admin_adjustment'::text, 'hint_purchase'::text, 'answer_reveal'::text, 'freezer_daily'::text, 'freezer_weekly'::text, 'attendance'::text, 'arena_stake'::text, 'arena_fee'::text, 'arena_reward'::text, 'mobile_money'::text, 'campay_payment'::text, 'notification_opt_in'::text, 'challenge_submission'::text, 'dove_question_cost'::text, 'dove_question_reward'::text, 'hidden_item_purchase'::text, 'treasure_escrow'::text, 'treasure_reward'::text, 'treasure_refund'::text, 'mine_penalty'::text, 'mine_reward'::text, 'player_number_purchase'::text, 'fcx_ticket'::text, 'verse_quest'::text, 'meditation_reward'::text]))),
  ADD CONSTRAINT meditation_reward_amount_and_date_check
    CHECK (source_type <> 'meditation_reward' OR
      (amount = 500 AND source_reference IS NOT NULL
       AND source_reference ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       AND source_reference >= '2026-12-24'));
CREATE UNIQUE INDEX meditation_reward_once_per_user_date
  ON public.denarii_ledger_entries(user_id, source_reference)
  WHERE source_type = 'meditation_reward';

CREATE OR REPLACE FUNCTION public.enforce_owned_subscription_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  owner_id uuid := nullif(coalesce(to_jsonb(NEW)->>'user_id',to_jsonb(NEW)->>'sender_id'),'')::uuid;
BEGIN
  IF auth.uid() IS NULL OR auth.role()='service_role' OR owner_id IS DISTINCT FROM auth.uid()
     OR public.has_current_subscription_access(owner_id) THEN RETURN NEW; END IF;
  IF private.fc_billing_enabled() AND TG_TABLE_NAME IN ('tent_messages','tent_group_messages') THEN RETURN NEW; END IF;
  IF private.fc_billing_enabled() AND TG_TABLE_NAME='denarii_ledger_entries' AND to_jsonb(NEW)->>'source_type' IN ('relic_purchase','freezer_daily','freezer_weekly','hidden_item_purchase','hint_purchase','answer_reveal','arena_stake','arena_fee','arena_reward','relic_reward','attendance','admin_adjustment','fcx_ticket') THEN RETURN NEW; END IF;
  -- Daily meditation is free; only credit a real submitted record for the owner.
  IF TG_TABLE_NAME='denarii_ledger_entries'
     AND to_jsonb(NEW)->>'source_type'='meditation_reward'
     AND (to_jsonb(NEW)->>'amount')::integer=500
     AND EXISTS (
       SELECT 1 FROM public.daily_records dr
       WHERE dr.user_id=owner_id
         AND dr.record_date::text=to_jsonb(NEW)->>'source_reference'
         AND dr.meditation_submitted
         AND dr.meditation_submitted_at IS NOT NULL
         AND btrim(coalesce(dr.best_verse,''))<>''
         AND cardinality(regexp_split_to_array(btrim(coalesce(dr.meditation_text,'')), '\s+'))>=50
         AND btrim(coalesce(dr.daily_quote,''))<>''
         AND cardinality(regexp_split_to_array(btrim(dr.daily_quote), '\s+')) BETWEEN 1 AND 10
     ) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='scripture_verse_insights' AND NOT coalesce((to_jsonb(NEW)->>'is_question')::boolean,false) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='quiz_attempts' AND EXISTS (
    SELECT 1 FROM public.quiz_sessions WHERE id=(to_jsonb(NEW)->>'quiz_session_id')::uuid AND quiz_type='saturday'
  ) THEN RETURN NEW; END IF;
  -- Reward is free to every first-finder, even without a subscription.
  -- Validate an actual won discovery, not just a client-supplied source label.
  IF TG_TABLE_NAME='denarii_ledger_entries'
     AND to_jsonb(NEW)->>'source_type'='verse_quest'
     AND EXISTS (
       SELECT 1 FROM public.quarterly_verse_quests quest
       WHERE quest.id::text=to_jsonb(NEW)->>'source_reference'
         AND quest.winner_user_id=owner_id
         AND quest.prize_type='denarii'
         AND quest.claimed_at IS NOT NULL
         AND quest.prize_quantity=(to_jsonb(NEW)->>'amount')::integer
     ) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='denarii_ledger_entries' AND (
    to_jsonb(NEW)->>'source_type' IN ('game_level','game_blitz')
    OR (to_jsonb(NEW)->>'source_type'='quiz_reward' AND EXISTS (
      SELECT 1 FROM public.quiz_attempts a JOIN public.quiz_sessions s ON s.id=a.quiz_session_id
      WHERE a.id::text=to_jsonb(NEW)->>'source_reference' AND a.user_id=owner_id AND s.quiz_type='saturday'
    ))
  ) THEN RETURN NEW; END IF;
  -- Only the locked, in-progress cache claim can authorize its own ledger entry.
  IF TG_TABLE_NAME='denarii_ledger_entries' AND to_jsonb(NEW)->>'source_type' IN ('verse_quest','mine_penalty')
     AND EXISTS (
       SELECT 1 FROM public.bible_hidden_caches cache
       WHERE cache.id::text=to_jsonb(NEW)->>'source_reference' AND cache.opener_id=owner_id
         AND cache.opened_at IS NULL
         AND ((cache.kind='denarii' AND to_jsonb(NEW)->>'source_type'='verse_quest' AND (to_jsonb(NEW)->>'amount')::integer=100)
           OR (cache.kind='mine' AND to_jsonb(NEW)->>'source_type'='mine_penalty' AND (to_jsonb(NEW)->>'amount')::integer BETWEEN -25 AND -1))
     ) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Your subscription or free trial has expired.';
END;
$function$;

CREATE OR REPLACE FUNCTION public.denarii_entry_qualifies_for_marks(p_source_type text, p_amount integer, p_description text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(p_amount, 0) > 0
    AND p_source_type IN (
      'game_level',
      'game_blitz',
      'quiz_reward',
      'fortune_quiz_reward',
      'relic_reward',
      'attendance',
      'meditation_reward',
      'arena_reward',
      'notification_opt_in',
      'challenge_submission'
    )
    AND NOT (
      p_source_type = 'arena_reward'
      AND lower(coalesce(p_description, '')) LIKE '%refund%'
    );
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

  -- Only a successfully validated, current-day submission can earn this reward.
  -- The unique partial index makes resubmissions and concurrent calls idempotent.
  IF p_record_date >= date '2026-12-24' THEN
    INSERT INTO public.denarii_ledger_entries
      (user_id, amount, source_type, source_reference, description)
    VALUES
      (v_user_id, 500, 'meditation_reward', p_record_date::text, 'Meditation of the Day reward')
    ON CONFLICT (user_id, source_reference)
      WHERE source_type = 'meditation_reward'
      DO NOTHING;
  END IF;

  RETURN v_record;
END;
$function$;
