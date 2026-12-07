CREATE OR REPLACE FUNCTION public.get_profile_cv(p_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, auth.uid());
  v_result jsonb;
  v_full boolean;
  v_competitive boolean;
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

  v_full := coalesce(auth.role() = 'service_role', false)
     OR v_caller = v_target
     OR public.is_instructor(v_caller)
     OR EXISTS (
       SELECT 1 FROM public.tents tent
       JOIN public.tent_members member ON member.tent_id = tent.id
       WHERE tent.sentry_id = v_caller AND member.user_id = v_target
     );

  IF NOT v_full THEN
    -- The community card intentionally excludes wallet, contact details and account metadata.
    -- Performance data remains subject to the existing camp visibility policy.
    v_competitive := camp_management.can_view_member_streak(v_target);
    IF v_competitive THEN
      SELECT s.current_streak, s.longest_streak INTO v_current, v_longest FROM public.get_authoritative_streak(v_target) s LIMIT 1;
      v_figs := public.get_user_lifetime_figs(v_target, NULL);
      SELECT count(*) INTO v_rhudes FROM public.arena_rooms r WHERE r.winner_id = v_target AND r.status = 'completed';
    END IF;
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
      'stats_visible', v_competitive,
      'wallet_visible', false,
      'current_streak', CASE WHEN v_competitive THEN v_current END,
      'longest_streak', CASE WHEN v_competitive THEN v_longest END,
      'total_figs', CASE WHEN v_competitive THEN v_figs END,
      'rhudes', CASE WHEN v_competitive THEN v_rhudes END,
      'marks', CASE WHEN v_competitive THEN public.calculate_normalized_marks(
        public.get_lifetime_qualifying_streak_days(profile.id, NULL),
        public.get_qualifying_denarii_total(profile.id, NULL),
        v_rhudes,
        v_figs) END,
      'completed_challenges', CASE WHEN v_competitive THEN (SELECT count(*) FROM public.challenge_submissions c WHERE c.user_id = profile.id AND c.status = 'approved') END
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
$$;

REVOKE ALL ON FUNCTION public.get_profile_cv(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_cv(uuid) TO authenticated, service_role;
