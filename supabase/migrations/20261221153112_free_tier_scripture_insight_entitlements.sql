-- Free residents can write their own regular insights. Paid access remains required for all other readers' insights and discoveries.
DROP POLICY IF EXISTS "Everyone can read scripture insights" ON public.scripture_verse_insights;
DROP POLICY IF EXISTS "subscription users insert scripture insights" ON public.scripture_verse_insights;
DROP POLICY IF EXISTS "subscription users update scripture insights" ON public.scripture_verse_insights;
DROP POLICY IF EXISTS premium_reader_insights ON public.scripture_verse_insights;
DROP POLICY IF EXISTS scripture_regular_insight_insert ON public.scripture_verse_insights;
DROP POLICY IF EXISTS scripture_regular_insight_update ON public.scripture_verse_insights;
CREATE POLICY fc_insight_read_own_or_paid ON public.scripture_verse_insights FOR SELECT TO authenticated USING (user_id=auth.uid() OR public.has_current_subscription_access(auth.uid()));
CREATE POLICY fc_insight_insert_own ON public.scripture_verse_insights FOR INSERT TO authenticated WITH CHECK (user_id=auth.uid() AND NOT coalesce(is_question,false));
CREATE POLICY fc_insight_update_own ON public.scripture_verse_insights FOR UPDATE TO authenticated USING (user_id=auth.uid() AND NOT coalesce(is_question,false)) WITH CHECK (user_id=auth.uid() AND NOT coalesce(is_question,false));
CREATE POLICY fc_discoveries_paid_only ON public.scripture_did_you_know AS RESTRICTIVE FOR SELECT TO public USING (public.has_current_subscription_access(auth.uid()));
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
CREATE OR REPLACE FUNCTION public.save_scripture_verse_insight_secure(p_narrative_id uuid, p_verse_reference text, p_body text, p_mentioned_user_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_insight_id uuid;
  v_previous_mentions uuid[] := '{}'::uuid[];
  v_mentions uuid[];
  v_recipient uuid;
  v_actor_name text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF nullif(btrim(coalesce(p_body, '')), '') IS NULL THEN RAISE EXCEPTION 'Insight text is required.'; END IF;
  IF char_length(btrim(p_body)) > 3000 THEN RAISE EXCEPTION 'Insight is too long.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.daily_narratives narrative WHERE narrative.id = p_narrative_id) THEN
    RAISE EXCEPTION 'Reading not found.';
  END IF;

  SELECT insight.id, insight.mentioned_user_ids
  INTO v_insight_id, v_previous_mentions
  FROM public.scripture_verse_insights insight
  WHERE insight.narrative_id = p_narrative_id
    AND insight.user_id = v_user_id
    AND insight.verse_reference = btrim(p_verse_reference) AND NOT insight.is_question
  FOR UPDATE;

  SELECT coalesce(array_agg(DISTINCT candidate.id), '{}'::uuid[])
  INTO v_mentions
  FROM public.profiles candidate
  WHERE candidate.id = ANY(coalesce(p_mentioned_user_ids, '{}'::uuid[]))
    AND candidate.id <> v_user_id;

  INSERT INTO public.scripture_verse_insights (
    narrative_id, user_id, verse_reference, body, mentioned_user_ids, updated_at
  ) VALUES (
    p_narrative_id, v_user_id, btrim(p_verse_reference), btrim(p_body), v_mentions, now()
  )
  ON CONFLICT (narrative_id, user_id, verse_reference) WHERE NOT is_question DO UPDATE
  SET body = excluded.body,
      mentioned_user_ids = excluded.mentioned_user_ids,
      updated_at = now()
  RETURNING id INTO v_insight_id;

  SELECT coalesce(nullif(btrim(profile.display_name), ''), 'A reader')
  INTO v_actor_name FROM public.profiles profile WHERE profile.id = v_user_id;

  FOR v_recipient IN
    SELECT unnest(v_mentions)
    EXCEPT
    SELECT unnest(coalesce(v_previous_mentions, '{}'::uuid[]))
  LOOP
    INSERT INTO public.user_notifications (
      recipient_id, actor_id, notification_type, title, body, action_key, metadata
    ) VALUES (
      v_recipient,
      v_user_id,
      'scripture_insight_mention',
      'You were mentioned in Today''s Reading',
      v_actor_name || ' mentioned you in an insight on ' || btrim(p_verse_reference) || '.',
      'narrative',
      jsonb_build_object('insight_id', v_insight_id, 'narrative_id', p_narrative_id, 'verse_reference', btrim(p_verse_reference))
    );
  END LOOP;

  RETURN v_insight_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.edit_scripture_verse_insight(p_insight_id uuid, p_body text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF char_length(btrim(coalesce(p_body, ''))) NOT BETWEEN 1 AND 3000 THEN RAISE EXCEPTION 'Insight must be between 1 and 3000 characters'; END IF;
  UPDATE public.scripture_verse_insights SET body = btrim(p_body), edited_at = now(), updated_at = now()
  WHERE id = p_insight_id AND user_id = auth.uid() AND (NOT is_question OR public.has_current_subscription_access(auth.uid()));
  IF NOT FOUND THEN RAISE EXCEPTION 'You can only edit your own insight.'; END IF;
  RETURN true;
END; $function$;
