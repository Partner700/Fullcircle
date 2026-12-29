-- Resolve identities for existing readable chat conversations, not for arbitrary users.
-- Match the current SELECT policies on direct_messages and tent_messages.
-- Do not change message RLS, subscriptions, regional interaction, or private profile access.
CREATE OR REPLACE FUNCTION private.fc_readable_chat_identity_peers()
RETURNS TABLE(peer_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $function$
  WITH viewer AS MATERIALIZED (
    SELECT auth.uid() AS id, public.has_current_subscription_access(auth.uid()) AS subscribed, public.get_my_billing_tier() AS tier
    WHERE auth.uid() IS NOT NULL AND NOT coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
  )
  SELECT CASE WHEN m.sender_id=v.id THEN m.recipient_id ELSE m.sender_id END AS peer_id
  FROM viewer v
  JOIN public.direct_messages m ON m.sender_id=v.id OR m.recipient_id=v.id
  WHERE v.subscribed AND m.sender_id<>m.recipient_id
    AND public.fc_region_record_visible(m.region_id,m.sender_id)
  UNION
  SELECT CASE WHEN m.sender_id=v.id THEN m.recipient_id ELSE m.sender_id END AS peer_id
  FROM viewer v
  JOIN public.tent_messages m ON m.sender_id=v.id OR m.recipient_id=v.id
  WHERE (v.tier<>'legacy' OR v.subscribed) AND m.sender_id<>m.recipient_id;
$function$;
REVOKE ALL ON FUNCTION private.fc_readable_chat_identity_peers() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.get_camp_mention_candidates()
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, role text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH chat_peers AS MATERIALIZED (SELECT peer_id FROM private.fc_readable_chat_identity_peers())
  SELECT
    profile.id,
    coalesce(nullif(btrim(profile.display_name), ''), 'Camp member'),
    profile.avatar_url,
    CASE WHEN instructor.user_id IS NOT NULL THEN 'instructor' ELSE coalesce(active_role.role,'member') END
  FROM public.profiles profile
  LEFT JOIN camp_management.instructors instructor ON instructor.user_id = profile.id
  LEFT JOIN LATERAL (
    SELECT assignment.role
    FROM public.role_assignments assignment
    WHERE assignment.user_id = profile.id
      AND assignment.status IN ('active', 'approved')
    ORDER BY CASE assignment.role WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END
    LIMIT 1
  ) active_role ON true
  WHERE ((active_role.role IS NOT NULL OR instructor.user_id IS NOT NULL)
    AND (
      (public.fc_region_member_visible(profile.id) AND (public.fc_current_region_id() IS NOT NULL OR private.fc_same_tent(auth.uid(),profile.id)))
      OR (auth.uid() IS NOT NULL AND camp_management.member_camp(auth.uid()) IS NOT NULL AND camp_management.member_camp(auth.uid())=camp_management.member_camp(profile.id))
    ))
    OR EXISTS (SELECT 1 FROM chat_peers peer WHERE peer.peer_id = profile.id)
  ORDER BY lower(coalesce(nullif(btrim(profile.display_name), ''), 'Camp member'));
$function$;

CREATE OR REPLACE FUNCTION public.get_profile_cv(p_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, auth.uid());
  v_result jsonb;
  v_full boolean;
  v_legacy_visible boolean;
  v_figs numeric;
  v_rhudes bigint;
  v_current integer;
  v_longest integer;
BEGIN
  IF v_caller IS NULL OR v_target IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  -- Only established signed-in members may view a community profile.
  IF auth.role() IS DISTINCT FROM 'service_role' AND
     (coalesce((auth.jwt()->>'is_anonymous')::boolean, false) OR
      NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_caller)) THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  -- Approved read-only profile access expansion: National subscribers may see
  -- active residents in their nation (including those awaiting region assignment);
  -- International subscribers may see active residents across nations.
  -- Regional interaction and leaderboard bracket authorization are unchanged.
  v_legacy_visible := coalesce(public.fc_profile_visible(v_target), false);
  IF NOT v_legacy_visible AND NOT EXISTS (
    SELECT 1
    FROM public.profiles target
    JOIN private.fc_regions viewer_home
      ON viewer_home.id = private.fc_home_region(v_caller)
    LEFT JOIN private.fc_regions target_home
      ON target_home.id = private.fc_home_region(target.id)
    WHERE target.id = v_target
      AND EXISTS (
        SELECT 1 FROM public.role_assignments a
        WHERE a.user_id = v_caller AND a.status IN ('active','approved')
          AND a.role IN ('cadet','sentry','instructor')
      )
      AND EXISTS (
        SELECT 1 FROM public.role_assignments a
        WHERE a.user_id = target.id AND a.status IN ('active','approved')
          AND a.role IN ('cadet','sentry','instructor')
      )
      AND coalesce(target_home.country_code,target.country_code) ~ '^[A-Z]{2}$'
      AND (
        private.fc_tier(v_caller) = 'international'
        OR (private.fc_tier(v_caller) = 'premium'
          AND coalesce(target_home.country_code,target.country_code) = viewer_home.country_code)
      )
  ) THEN
    -- Shared Camp members and actual readable chat peers may see identity only, even across regions.
    -- Do not extend private profile rows, wallet, statistics or contact data.
    IF (v_caller IS NOT NULL AND camp_management.member_camp(v_caller) IS NOT NULL AND camp_management.member_camp(v_caller)=camp_management.member_camp(v_target))
       OR EXISTS (SELECT 1 FROM private.fc_readable_chat_identity_peers() peer WHERE peer.peer_id=v_target) THEN
      SELECT jsonb_build_object(
        'user_id', profile.id,
        'display_name', profile.display_name,
        'avatar_url', profile.avatar_url,
        'role', coalesce(active_role.role, 'cadet'),
        'stats_visible', false,
        'wallet_visible', false
      ) INTO v_result
      FROM public.profiles profile
      LEFT JOIN LATERAL (
        SELECT assignment.role FROM public.role_assignments assignment
        WHERE assignment.user_id = profile.id AND assignment.status IN ('active','approved')
        ORDER BY CASE assignment.role WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END, assignment.created_at DESC LIMIT 1
      ) active_role ON true
      WHERE profile.id = v_target;
      IF v_result IS NOT NULL THEN RETURN v_result; END IF;
    END IF;
    RAISE EXCEPTION 'This Full Circle profile is outside your available community.' USING ERRCODE = '42501';
  END IF;
  v_full := coalesce(auth.role() = 'service_role', false)
     OR v_caller = v_target
     OR public.is_instructor(v_caller)
     OR EXISTS (
       SELECT 1 FROM public.tents tent
       JOIN public.tent_members member ON member.tent_id = tent.id
       WHERE tent.sentry_id = v_caller AND member.user_id = v_target
     );

  -- Newly entitled cross-region views use only the existing aggregate projection.
  IF NOT v_legacy_visible OR NOT v_full THEN
    -- The member profile exposes only the requested aggregate profile statistics.
    -- Contact details, transaction records, payment data and account metadata remain excluded.
    SELECT s.current_streak, s.longest_streak INTO v_current, v_longest FROM public.get_authoritative_streak(v_target) s LIMIT 1;
    v_figs := public.get_user_lifetime_figs(v_target, NULL);
    SELECT count(*) INTO v_rhudes FROM public.arena_rooms r WHERE r.winner_id = v_target AND r.status = 'completed';
    SELECT jsonb_build_object(
      'user_id', profile.id,
      'display_name', profile.display_name,
      'avatar_url', profile.avatar_url,
      'role', coalesce(active_role.role, 'cadet'),
      'tent_id', home_tent.id,
      'tent_name', home_tent.name,
      'tent_house_id', home_tent.tent_house_id,
      'member_since', profile.created_at,
      'player_number', profile.player_number,
      'stats_visible', true,
      'wallet_visible', true,
      'total_denarii', (SELECT coalesce(sum(e.amount), 0)::bigint FROM public.denarii_ledger_entries e WHERE e.user_id = profile.id),
      'current_streak', v_current,
      'longest_streak', v_longest,
      'total_figs', v_figs,
      'rhudes', v_rhudes,
      'marks', public.calculate_normalized_marks(
        public.get_lifetime_qualifying_streak_days(profile.id, NULL),
        public.get_qualifying_denarii_total(profile.id, NULL),
        v_rhudes,
        v_figs),
      'completed_challenges', (SELECT count(*) FROM public.challenge_submissions c WHERE c.user_id = profile.id AND c.status = 'approved'),
      'awards_count', (SELECT count(*) FROM public.awards a WHERE a.award_target_type IS DISTINCT FROM 'tent' AND (a.user_id = profile.id OR a.award_target_id = profile.id))
    ) INTO v_result
    FROM public.profiles profile
    LEFT JOIN LATERAL (
      SELECT assignment.role FROM public.role_assignments assignment
      WHERE assignment.user_id = profile.id
        AND assignment.status IN ('active', 'approved', 'promoted')
        AND (assignment.end_date IS NULL OR assignment.end_date >= timezone('Africa/Douala', now())::date)
      ORDER BY CASE assignment.role WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END, assignment.created_at DESC LIMIT 1
    ) active_role ON true
    LEFT JOIN LATERAL (
      SELECT tent.id, tent.name, tent.tent_house_id FROM public.tents tent
      LEFT JOIN public.tent_members member ON member.tent_id = tent.id AND member.user_id = profile.id
      WHERE member.user_id IS NOT NULL OR tent.sentry_id = profile.id
      ORDER BY coalesce(member.joined_at, tent.created_at) DESC LIMIT 1
    ) home_tent ON true
    WHERE profile.id = v_target;
    IF v_result IS NULL THEN RAISE EXCEPTION 'This Full Circle profile does not exist.'; END IF;
    RETURN v_result;
  END IF;

  PERFORM private.release_expired_player_numbers(v_target);

  SELECT jsonb_build_object(
    'stats_visible', true,
    'wallet_visible', true,
    'user_id', profile.id,
    'display_name', profile.display_name,
    'avatar_url', profile.avatar_url,
    'role', coalesce(active_role.role, 'cadet'),
    'tent_id', home_tent.id,
    'tent_name', home_tent.name,
    'tent_house_id', home_tent.tent_house_id,
    'member_since', profile.created_at,
    'player_number', profile.player_number,
    'player_number_grace_until', profile.player_number_grace_until,
    'total_denarii', stats.total_denarii,
    'current_streak', stats.current_streak,
    'longest_streak', stats.longest_streak,
    'total_figs', stats.total_figs,
    'rhudes', stats.rhudes,
    'marks', stats.marks,
    'awards_count', (SELECT count(*) FROM public.awards a WHERE a.award_target_type IS DISTINCT FROM 'tent' AND (a.user_id = profile.id OR a.award_target_id = profile.id)),
    'completed_challenges', (SELECT count(*) FROM public.challenge_submissions challenge
      WHERE challenge.user_id = profile.id AND challenge.status = 'approved')
  )
  INTO v_result
  FROM public.profiles profile
  CROSS JOIN LATERAL public.get_user_live_stats(profile.id) stats
  LEFT JOIN LATERAL (
    SELECT assignment.role
    FROM public.role_assignments assignment
    WHERE assignment.user_id = profile.id
      AND assignment.status IN ('active', 'approved', 'promoted')
      AND (assignment.end_date IS NULL OR assignment.end_date >= timezone('Africa/Douala', now())::date)
    ORDER BY CASE assignment.role WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END,
             assignment.created_at DESC
    LIMIT 1
  ) active_role ON true
  LEFT JOIN LATERAL (
    SELECT tent.id, tent.name, tent.tent_house_id
    FROM public.tents tent
    LEFT JOIN public.tent_members member
      ON member.tent_id = tent.id
     AND member.user_id = profile.id
    WHERE member.user_id IS NOT NULL OR tent.sentry_id = profile.id
    ORDER BY coalesce(member.joined_at, tent.created_at) DESC
    LIMIT 1
  ) home_tent ON true
  WHERE profile.id = v_target;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'This Full Circle profile does not exist.';
  END IF;
  RETURN v_result;
END;
$function$;
