-- Tier-scoped read-only geographical rankings. No community switching or payment changes.
CREATE OR REPLACE FUNCTION public.list_available_community_cities()
RETURNS TABLE(id uuid,country_code text,city text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT r.id,r.country_code,r.city FROM private.fc_regions r
 WHERE auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.role_assignments a
 WHERE a.user_id=auth.uid() AND a.status IN ('active','approved') AND a.role IN ('cadet','sentry','instructor'))
 ORDER BY r.country_code,r.city
$$;
REVOKE ALL ON FUNCTION public.list_available_community_cities() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.list_available_community_cities() TO authenticated;

CREATE OR REPLACE FUNCTION private.fc_expanded_board_score(p_user uuid,p_metric text)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(case p_metric
  when 'streak' then (select ss.current_streak::numeric from public.streakboard_snapshots ss where ss.user_id=p_user order by ss.snapshot_date desc limit 1)
  when 'figs' then public.get_user_lifetime_figs(p_user,null)
  when 'denarii' then (select sum(d.amount)::numeric from public.denarii_ledger_entries d where d.user_id=p_user)
  when 'marks' then public.calculate_normalized_marks(public.get_lifetime_qualifying_streak_days(p_user,NULL), public.get_qualifying_denarii_total(p_user,NULL),(select count(*) from public.arena_rooms ar where ar.winner_id=p_user and ar.status='completed'),public.get_user_lifetime_figs(p_user,NULL))
  when 'rhudes' then (select count(*)::numeric from public.arena_rooms a where a.winner_id=p_user and a.status='completed')
  when 'command' then (select count(distinct h.cadet_id)::numeric from private.leadership_memberships h where h.sentry_id=p_user and h.started_on<=timezone('Africa/Douala',now())::date and h.ended_on is null and public.streak_requirement_met(h.cadet_id,timezone('Africa/Douala',now())::date))
  when 'rite' then (select count(*)::numeric from private.rite_developments d where d.sentry_id=p_user)
 end,0)
$$;
REVOKE ALL ON FUNCTION private.fc_expanded_board_score(uuid,text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.get_expanded_challenge_board(p_metric text,p_audience text,p_scope text,p_country text DEFAULT NULL,p_region uuid DEFAULT NULL,p_bracket integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); tier text; home_country text; active_region uuid; country_filter text; region_filter uuid; result jsonb; actor_score numeric; staff_observer boolean:=false;
BEGIN
 IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.role_assignments a WHERE a.user_id=actor AND a.status IN ('active','approved') AND a.role IN ('cadet','sentry','instructor')) THEN RAISE EXCEPTION 'An active resident account is required'; END IF;
 IF p_metric IS NULL OR p_metric NOT IN ('streak','figs','denarii','marks','rhudes','command','rite') OR p_audience IS NULL OR p_audience NOT IN ('cadet','sentry') OR (p_audience='sentry' AND p_metric='denarii') OR (p_audience='cadet' AND p_metric IN ('command','rite')) THEN RAISE EXCEPTION 'Invalid board'; END IF;
 IF p_scope IS NULL OR p_scope NOT IN ('city','national','country','global','nations') THEN RAISE EXCEPTION 'Invalid geographical scope'; END IF;
 tier:=private.fc_tier(actor);
 SELECT r.country_code INTO home_country FROM private.fc_regions r WHERE r.id=private.fc_home_region(actor);
 active_region:=private.fc_active_region(actor);
 IF home_country IS NULL THEN RAISE EXCEPTION 'Confirm your home city first'; END IF;
 IF p_scope='city' THEN region_filter:=active_region;
 ELSIF p_scope='national' THEN
  IF tier NOT IN ('premium','international') THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Premium national board'; END IF;
  country_filter:=home_country; region_filter:=p_region;
 ELSIF p_scope='country' THEN
  IF tier<>'international' THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: International country board'; END IF;
  IF p_country IS NULL OR p_country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'Select a country'; END IF;
  country_filter:=p_country;region_filter:=p_region;
 ELSE
  IF tier<>'international' THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: International global board'; END IF;
 END IF;
 IF p_scope IN ('national','country') AND region_filter IS NOT NULL AND NOT EXISTS(SELECT 1 FROM private.fc_regions r WHERE r.id=region_filter AND r.country_code=country_filter) THEN RAISE EXCEPTION 'Invalid city for selected nation'; END IF;
 IF p_scope='city' AND active_region IS NULL THEN RAISE EXCEPTION 'No active city'; END IF;
 IF EXISTS(SELECT 1 FROM public.role_assignments a WHERE a.user_id=actor AND a.role=p_audience AND a.status IN ('active','approved')) THEN actor_score:=private.fc_expanded_board_score(actor,p_metric); ELSE actor_score:=0; staff_observer:=EXISTS(SELECT 1 FROM public.role_assignments a WHERE a.user_id=actor AND a.role='instructor' AND a.status IN ('active','approved')); END IF;
 WITH scored AS MATERIALIZED (
  SELECT p.id AS user_id,p.display_name,p.avatar_url,coalesce(m.country_code,p.country_code) AS country_code,m.region_name,
         private.fc_expanded_board_score(p.id,p_metric) AS score
  FROM public.profiles p LEFT JOIN private.fc_effective_regional_members m ON p.id=m.user_id
  WHERE coalesce(m.country_code,p.country_code) ~ '^[A-Z]{2}$'
    AND (country_filter IS NULL OR coalesce(m.country_code,p.country_code)=country_filter)
    AND (region_filter IS NULL OR m.region_key=region_filter::text)
    AND EXISTS(SELECT 1 FROM public.role_assignments a WHERE a.user_id=p.id AND a.role=p_audience AND a.status IN ('active','approved'))
 ), ranked AS MATERIALIZED (
  SELECT s.*,row_number() over(order by s.score desc,s.user_id)::integer AS rank
  FROM scored s WHERE s.score<>0
 ), counts AS (
  SELECT (SELECT count(*)::integer FROM ranked) AS competitive,(SELECT count(*)::integer FROM scored WHERE score=0) AS zeros,
   CASE WHEN staff_observer THEN 0 WHEN actor_score=0 THEN -1 ELSE coalesce((SELECT (r.rank-1)/10 FROM ranked r WHERE r.user_id=actor),
   (SELECT count(*)::integer/10 FROM ranked r WHERE r.score>actor_score OR (r.score=actor_score AND r.user_id<actor))) END AS own_bracket
 ), visible AS (
  SELECT c.*,CASE WHEN p_bracket IS NULL THEN c.own_bracket ELSE p_bracket END AS requested FROM counts c
 ), selected AS (
   SELECT r.user_id,r.display_name,r.avatar_url,r.country_code,r.region_name,r.score,r.rank
   FROM ranked r CROSS JOIN visible v
   WHERE p_scope NOT IN ('global','nations') AND v.own_bracket>=0 AND v.requested>=v.own_bracket AND (r.rank-1)/10=v.requested
   UNION ALL
   SELECT s.user_id,s.display_name,s.avatar_url,s.country_code,s.region_name,s.score,NULL::integer
   FROM scored s CROSS JOIN visible v WHERE s.score=0 AND p_scope NOT IN ('global','nations') AND v.requested=-1
   UNION ALL
   SELECT r.user_id,r.display_name,r.avatar_url,r.country_code,r.region_name,r.score,r.rank
   FROM ranked r WHERE p_scope='global' AND r.rank<=10
 ), nations AS (
  SELECT s.country_code,sum(s.score) AS score,count(*)::integer AS residents FROM scored s GROUP BY s.country_code
 ), ranked_nations AS (
  SELECT n.*,row_number() over(order by n.score desc,n.country_code)::integer AS rank FROM nations n
 )
 SELECT jsonb_build_object(
  'rows',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.rank NULLS LAST,s.display_name,s.user_id) FROM selected s),'[]'::jsonb),
  'nations',CASE WHEN p_scope='nations' THEN coalesce((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.rank) FROM ranked_nations n),'[]'::jsonb) ELSE '[]'::jsonb END,
  'brackets',CASE WHEN p_scope IN ('global','nations') THEN '[]'::jsonb ELSE
   coalesce((SELECT jsonb_agg(jsonb_build_object('id',g,'label','Positions '||(g*10+1)||'–'||least((g+1)*10,v.competitive)) ORDER BY g) FROM generate_series(greatest(v.own_bracket,0),(v.competitive-1)/10) g WHERE v.own_bracket>=0 AND v.competitive>0 AND g*10<v.competitive),'[]'::jsonb)
   || CASE WHEN v.zeros>0 THEN jsonb_build_array(jsonb_build_object('id',-1,'label','Zero-score category')) ELSE '[]'::jsonb END END,
  'own_bracket',v.own_bracket,'selected_bracket',v.requested,
  'allowed',p_scope IN ('global','nations') OR (v.requested=-1) OR (v.own_bracket>=0 AND v.requested>=v.own_bracket)
 ) INTO result FROM visible v;
 IF NOT coalesce((result->>'allowed')::boolean,false) THEN RAISE EXCEPTION 'Higher brackets are not visible'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.get_expanded_challenge_board(text,text,text,text,uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_expanded_challenge_board(text,text,text,text,uuid,integer) TO authenticated;
