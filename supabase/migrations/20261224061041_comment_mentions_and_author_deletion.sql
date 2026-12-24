-- Comment ownership, newest-first order, and paid individual mentions.
-- Preserve replies by clearing their parent reference instead of cascading deletion.
ALTER TABLE public.daily_verse_comments ADD COLUMN IF NOT EXISTS mentioned_user_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];
ALTER TABLE public.daily_verse_comments ADD COLUMN IF NOT EXISTS parent_comment_id uuid REFERENCES public.daily_verse_comments(id) ON DELETE SET NULL;
ALTER TABLE public.daily_quote_comments DROP CONSTRAINT daily_quote_comments_parent_comment_id_fkey,
  ADD CONSTRAINT daily_quote_comments_parent_comment_id_fkey FOREIGN KEY (parent_comment_id) REFERENCES public.daily_quote_comments(id) ON DELETE SET NULL;
ALTER TABLE public.scripture_insight_comments DROP CONSTRAINT scripture_insight_comments_parent_comment_id_fkey,
  ADD CONSTRAINT scripture_insight_comments_parent_comment_id_fkey FOREIGN KEY (parent_comment_id) REFERENCES public.scripture_insight_comments(id) ON DELETE SET NULL;

DROP POLICY IF EXISTS premium_insight_comments ON public.scripture_insight_comments;
CREATE POLICY daily_quote_comments_delete_own ON public.daily_quote_comments FOR DELETE TO authenticated USING ((SELECT auth.uid()) = commenter_user_id);
CREATE POLICY daily_verse_comments_delete_own ON public.daily_verse_comments FOR DELETE TO authenticated USING ((SELECT auth.uid()) = commenter_user_id);
REVOKE TRUNCATE ON public.daily_quote_comments, public.daily_verse_comments, public.scripture_insight_comments FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.enforce_comment_mentions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
DECLARE
  v_actor uuid := auth.uid();
  v_row jsonb := to_jsonb(NEW);
  v_requested uuid[] := coalesce(NEW.mentioned_user_ids,'{}'::uuid[]);
  v_mentions uuid[] := '{}'::uuid[];
  v_has_tag boolean := coalesce(NEW.body,'') ~ '(^|[^[:alnum:]_])@[[:alnum:]_]';
BEGIN
  IF v_actor IS NULL THEN RETURN NEW; END IF;
  -- An ordinary reply is free where the underlying comment feature is free.
  -- The parent must belong to the same discussion.
  IF NEW.parent_comment_id IS NOT NULL THEN
    IF NEW.parent_comment_id = NEW.id THEN RAISE EXCEPTION 'Invalid reply target.'; END IF;
    IF TG_TABLE_NAME='daily_quote_comments' AND NOT EXISTS (
      SELECT 1 FROM public.daily_quote_comments p WHERE p.id=NEW.parent_comment_id
        AND p.quote_user_id=(v_row->>'quote_user_id')::uuid
        AND p.quote_record_date=(v_row->>'quote_record_date')::date
    ) THEN RAISE EXCEPTION 'Reply target not found.'; END IF;
    IF TG_TABLE_NAME='daily_verse_comments' AND NOT EXISTS (
      SELECT 1 FROM public.daily_verse_comments p WHERE p.id=NEW.parent_comment_id
        AND p.narrative_date=(v_row->>'narrative_date')::date
    ) THEN RAISE EXCEPTION 'Reply target not found.'; END IF;
    IF TG_TABLE_NAME='scripture_insight_comments' AND NOT EXISTS (
      SELECT 1 FROM public.scripture_insight_comments p WHERE p.id=NEW.parent_comment_id
        AND p.insight_id=(v_row->>'insight_id')::uuid
    ) THEN RAISE EXCEPTION 'Reply target not found.'; END IF;
  END IF;
  IF TG_TABLE_NAME='scripture_insight_comments' AND nullif(v_row->>'mentioned_user_id','') IS NOT NULL THEN
    v_requested := v_requested || (v_row->>'mentioned_user_id')::uuid;
  END IF;
  IF TG_OP='UPDATE' AND NOT v_has_tag THEN v_requested := '{}'::uuid[]; END IF;
  IF v_has_tag OR cardinality(v_requested)>0 THEN
    IF NOT public.has_current_subscription_access(v_actor) THEN
      RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Tagging people in comments requires a subscription.' USING ERRCODE='42501';
    END IF;
    -- A selected UUID takes precedence. Legacy typed names are resolved only
    -- when unambiguous and visible to the actor within their camp.
    WITH candidates AS (SELECT * FROM public.get_camp_mention_candidates() WHERE user_id<>v_actor),
      matched AS (
        SELECT c.user_id FROM candidates c
        WHERE c.user_id=ANY(v_requested)
        UNION
        SELECT c.user_id FROM candidates c
        WHERE cardinality(v_requested)=0
          AND (SELECT count(*) FROM candidates x WHERE lower(x.display_name)=lower(c.display_name))=1
          AND strpos(lower(NEW.body),'@'||lower(c.display_name))>0
          AND (substring(NEW.body FROM strpos(lower(NEW.body),'@'||lower(c.display_name))+char_length(c.display_name)+1 FOR 1) !~ '[[:alnum:]_]')
      )
    SELECT coalesce(array_agg(DISTINCT user_id),'{}'::uuid[]) INTO v_mentions FROM matched;
    IF EXISTS(SELECT 1 FROM unnest(v_requested) requested(id) WHERE id<>v_actor AND NOT id=ANY(v_mentions))
      THEN RAISE EXCEPTION 'That member cannot be tagged in this discussion.'; END IF;
  END IF;
  NEW.mentioned_user_ids := v_mentions;
  IF TG_TABLE_NAME='scripture_insight_comments' THEN
    NEW.mentioned_user_id := v_mentions[1];
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE EXECUTE ON FUNCTION private.enforce_comment_mentions() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER enforce_quote_comment_mentions BEFORE INSERT OR UPDATE OF body, mentioned_user_ids ON public.daily_quote_comments FOR EACH ROW EXECUTE FUNCTION private.enforce_comment_mentions();
CREATE TRIGGER enforce_verse_comment_mentions BEFORE INSERT OR UPDATE OF body, mentioned_user_ids ON public.daily_verse_comments FOR EACH ROW EXECUTE FUNCTION private.enforce_comment_mentions();
CREATE TRIGGER enforce_insight_comment_mentions BEFORE INSERT OR UPDATE OF body, mentioned_user_ids, mentioned_user_id ON public.scripture_insight_comments FOR EACH ROW EXECUTE FUNCTION private.enforce_comment_mentions();

CREATE OR REPLACE FUNCTION public.get_daily_quote_comments(p_quote_user_id uuid, p_quote_record_date date)
 RETURNS TABLE(id uuid, body text, created_at timestamp with time zone, commenter_user_id uuid, parent_comment_id uuid, mentioned_user_ids uuid[], display_name text, avatar_url text, rank_label text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    c.id,
    c.body,
    c.created_at,
    c.commenter_user_id,
    c.parent_comment_id,
    c.mentioned_user_ids,
    p.display_name,
    p.avatar_url,
    initcap(COALESCE((
      SELECT ra.role
      FROM public.role_assignments ra
      WHERE ra.user_id = c.commenter_user_id
        AND ra.status = 'active'
      ORDER BY ra.created_at DESC
      LIMIT 1
    ), 'cadet')) AS rank_label
  FROM public.daily_quote_comments c
  JOIN public.profiles p ON p.id = c.commenter_user_id
  WHERE c.quote_user_id = p_quote_user_id
    AND c.quote_record_date = p_quote_record_date
  ORDER BY c.created_at DESC, c.id DESC
  LIMIT 60;
$function$;

CREATE OR REPLACE FUNCTION public.comment_on_daily_quote(p_quote_user_id uuid, p_quote_record_date date, p_commenter_user_id uuid, p_body text, p_parent_comment_id uuid DEFAULT NULL::uuid, p_mentioned_user_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_quote text;
  v_commenter_name text;
  v_body text := btrim(COALESCE(p_body, ''));
  v_comment_id uuid;
  v_parent_author uuid;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_commenter_user_id THEN
    RAISE EXCEPTION 'You can only comment as yourself';
  END IF;

  IF char_length(v_body) < 1 OR char_length(v_body) > 500 THEN
    RAISE EXCEPTION 'Comment must be between 1 and 500 characters';
  END IF;

  SELECT daily_quote INTO v_quote
  FROM public.daily_records
  WHERE user_id = p_quote_user_id
    AND record_date = p_quote_record_date
    AND NULLIF(btrim(COALESCE(daily_quote, '')), '') IS NOT NULL;

  IF v_quote IS NULL THEN
    RAISE EXCEPTION 'Quote not found';
  END IF;

  IF p_parent_comment_id IS NOT NULL THEN
    SELECT commenter_user_id INTO v_parent_author
    FROM public.daily_quote_comments
    WHERE id = p_parent_comment_id
      AND quote_user_id = p_quote_user_id
      AND quote_record_date = p_quote_record_date;

    IF v_parent_author IS NULL THEN
      RAISE EXCEPTION 'Comment to reply to was not found';
    END IF;
  END IF;

  INSERT INTO public.daily_quote_comments (
    quote_user_id,
    quote_record_date,
    commenter_user_id,
    body,
    parent_comment_id,
    mentioned_user_ids
  )
  VALUES (
    p_quote_user_id,
    p_quote_record_date,
    p_commenter_user_id,
    v_body,
    p_parent_comment_id,
    COALESCE(p_mentioned_user_ids, '{}')
  )
  RETURNING id INTO v_comment_id;

  SELECT display_name INTO v_commenter_name FROM public.profiles WHERE id = p_commenter_user_id;

  IF p_quote_user_id <> p_commenter_user_id THEN
    PERFORM public.notify_user(
      p_quote_user_id,
      p_commenter_user_id,
      'social',
      CASE WHEN p_parent_comment_id IS NULL THEN 'Quote comment' ELSE 'Quote reply' END,
      COALESCE(v_commenter_name, 'Someone') || CASE WHEN p_parent_comment_id IS NULL THEN ' commented on your quote.' ELSE ' replied under your quote.' END,
      'dashboard',
      jsonb_build_object(
        'quote_user_id', p_quote_user_id,
        'quote_record_date', p_quote_record_date,
        'comment_id', v_comment_id,
        'parent_comment_id', p_parent_comment_id
      )
    );
  END IF;

  IF v_parent_author IS NOT NULL AND v_parent_author NOT IN (p_commenter_user_id, p_quote_user_id) THEN
    PERFORM public.notify_user(
      v_parent_author,
      p_commenter_user_id,
      'social',
      'Quote reply',
      COALESCE(v_commenter_name, 'Someone') || ' replied to your quote comment.',
      'dashboard',
      jsonb_build_object(
        'quote_user_id', p_quote_user_id,
        'quote_record_date', p_quote_record_date,
        'comment_id', v_comment_id,
        'parent_comment_id', p_parent_comment_id
      )
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'comment_id', v_comment_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_text_message_mentions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row jsonb := to_jsonb(NEW);
  v_body text := btrim(coalesce(v_row ->> 'body', ''));
  v_actor_id uuid;
  v_actor_name text;
  v_action_key text;
  v_context_label text;
  v_metadata jsonb;
  v_mentions_all boolean;
  v_quote_user_id uuid;
  v_parent_author_id uuid;
  v_recipient record;
BEGIN
  IF v_body = '' OR (strpos(v_body, '@') = 0 AND NOT (TG_TABLE_NAME = 'daily_verse_comments' AND nullif(v_row ->> 'parent_comment_id', '') IS NOT NULL)) THEN
    RETURN NEW;
  END IF;

  v_mentions_all := v_body ~* '(^|[^[:alnum:]_])@all([^[:alnum:]_]|$)';
  v_actor_id := coalesce(
    nullif(v_row ->> 'sender_id', '')::uuid,
    nullif(v_row ->> 'commenter_user_id', '')::uuid,
    nullif(v_row ->> 'user_id', '')::uuid
  );
  IF v_actor_id IS NULL THEN RETURN NEW; END IF;

  SELECT coalesce(nullif(btrim(profile.display_name), ''), 'Someone')
  INTO v_actor_name
  FROM public.profiles profile
  WHERE profile.id = v_actor_id;

  CASE TG_TABLE_NAME
    WHEN 'tent_messages' THEN
      v_action_key := 'tent';
      v_context_label := 'a tent message';
    WHEN 'direct_messages' THEN
      v_action_key := 'tent';
      v_context_label := 'a direct message';
    WHEN 'arena_room_messages' THEN
      v_action_key := 'arena';
      v_context_label := 'Arena chat';
    WHEN 'quiz_waiting_messages' THEN
      v_action_key := 'quiz';
      v_context_label := 'quiz waiting-room chat';
    WHEN 'daily_quote_comments' THEN
      v_action_key := 'dashboard';
      v_context_label := 'a quote comment';
    WHEN 'daily_verse_comments' THEN
      v_action_key := 'dashboard';
      v_context_label := 'a verse comment';
    ELSE
      RETURN NEW;
  END CASE;

  v_quote_user_id := nullif(v_row ->> 'quote_user_id', '')::uuid;
  IF TG_TABLE_NAME = 'daily_quote_comments'
     AND nullif(v_row ->> 'parent_comment_id', '') IS NOT NULL
  THEN
    SELECT comment.commenter_user_id INTO v_parent_author_id
    FROM public.daily_quote_comments comment
    WHERE comment.id = (v_row ->> 'parent_comment_id')::uuid;
  END IF;

  v_metadata := jsonb_strip_nulls(jsonb_build_object(
    'source_table', TG_TABLE_NAME,
    'message_id', v_row ->> 'id',
    'tent_id', v_row ->> 'tent_id',
    'room_id', v_row ->> 'room_id',
    'quiz_session_id', v_row ->> 'quiz_session_id',
    'narrative_date', v_row ->> 'narrative_date',
    'quote_user_id', v_row ->> 'quote_user_id',
    'quote_record_date', v_row ->> 'quote_record_date',
    'mention_all', v_mentions_all
  ));

  -- Comment tags are stored as validated user IDs. Avoid display-name collisions
  -- and duplicate direct notifications from the quote-comment RPC.
  IF TG_TABLE_NAME IN ('daily_quote_comments', 'daily_verse_comments') AND NOT v_mentions_all THEN
    IF TG_TABLE_NAME = 'daily_verse_comments' AND nullif(v_row ->> 'parent_comment_id', '') IS NOT NULL THEN
      SELECT commenter_user_id INTO v_parent_author_id FROM public.daily_verse_comments
      WHERE id = (v_row ->> 'parent_comment_id')::uuid;
      IF v_parent_author_id IS NOT NULL AND v_parent_author_id <> v_actor_id THEN
        PERFORM public.notify_user(v_parent_author_id, v_actor_id, 'social', 'Verse reply',
          v_actor_name || ' replied to your scripture comment.', v_action_key, v_metadata);
      END IF;
    END IF;
    FOR v_recipient IN SELECT DISTINCT value::uuid AS id
      FROM jsonb_array_elements_text(coalesce(v_row -> 'mentioned_user_ids', '[]'::jsonb))
      WHERE value::uuid <> v_actor_id
        AND value::uuid IS DISTINCT FROM v_quote_user_id
        AND value::uuid IS DISTINCT FROM v_parent_author_id
    LOOP
      PERFORM public.notify_user(v_recipient.id, v_actor_id, 'message_mention', 'You were mentioned',
        v_actor_name || ' mentioned you in ' || v_context_label || '.', v_action_key, v_metadata);
    END LOOP;
    RETURN NEW;
  END IF;

  FOR v_recipient IN
    SELECT DISTINCT mentioned.id
    FROM (
      -- Existing display-name mentions continue to work in every supported
      -- message context.
      SELECT profile.id
      FROM public.profiles profile
      CROSS JOIN LATERAL (
        SELECT strpos(lower(v_body), '@' || lower(btrim(profile.display_name))) AS mention_position
      ) match
      WHERE profile.id <> v_actor_id
        AND nullif(btrim(profile.display_name), '') IS NOT NULL
        AND match.mention_position > 0
        AND (
          match.mention_position + char_length(btrim(profile.display_name)) >= char_length(v_body)
          OR substring(
            v_body
            FROM match.mention_position + char_length(btrim(profile.display_name)) + 1
            FOR 1
          ) !~ '[[:alnum:]_]'
        )
        AND EXISTS (
          SELECT 1
          FROM public.role_assignments assignment
          WHERE assignment.user_id = profile.id
            AND assignment.status IN ('active', 'approved', 'promoted')
        )

      UNION ALL

      -- @all is limited to people who can actually open the shared context.
      SELECT profile.id
      FROM public.profiles profile
      WHERE v_mentions_all
        AND profile.id <> v_actor_id
        AND EXISTS (
          SELECT 1
          FROM public.role_assignments assignment
          WHERE assignment.user_id = profile.id
            AND assignment.status IN ('active', 'approved', 'promoted')
        )
        AND (
          TG_TABLE_NAME IN ('daily_quote_comments', 'daily_verse_comments', 'quiz_waiting_messages')
          OR (
            TG_TABLE_NAME = 'arena_room_messages'
            AND EXISTS (
              SELECT 1
              FROM public.arena_participants participant
              WHERE participant.room_id = nullif(v_row ->> 'room_id', '')::uuid
                AND participant.user_id = profile.id
            )
          )
        )
        -- Quote authors and replied-to authors receive the normal contextual
        -- notification from comment_on_daily_quote, so do not duplicate it.
        AND profile.id IS DISTINCT FROM v_quote_user_id
        AND profile.id IS DISTINCT FROM v_parent_author_id
    ) mentioned
  LOOP
    PERFORM public.notify_user(
      v_recipient.id,
      v_actor_id,
      'message_mention',
      CASE WHEN v_mentions_all THEN 'Everyone was mentioned' ELSE 'You were mentioned' END,
      coalesce(v_actor_name, 'Someone')
        || CASE WHEN v_mentions_all THEN ' mentioned everyone in ' ELSE ' mentioned you in ' END
        || v_context_label || '.',
      v_action_key,
      v_metadata
    );
  END LOOP;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_owned_subscription_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  owner_id uuid := nullif(coalesce(to_jsonb(NEW)->>'user_id',to_jsonb(NEW)->>'sender_id'),'')::uuid;
BEGIN
  -- ON DELETE SET NULL must preserve replies even after a subscription expires.
  IF TG_TABLE_NAME='scripture_insight_comments' AND TG_OP='UPDATE'
     AND to_jsonb(NEW)->>'parent_comment_id' IS NULL
     AND (to_jsonb(NEW)-'parent_comment_id')=(to_jsonb(OLD)-'parent_comment_id')
     THEN RETURN NEW; END IF;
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
