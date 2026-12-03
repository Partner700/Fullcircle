ALTER TABLE private.intertent_tournament_substitutions ADD COLUMN IF NOT EXISTS qualification_exception boolean NOT NULL DEFAULT false;
ALTER TABLE private.intertent_tournament_substitutions ADD COLUMN IF NOT EXISTS administrative_note text;

-- Resolve ownership without overwriting historical result rows, including when
-- two original representatives both appeared in the same legacy fixture.
CREATE OR REPLACE FUNCTION private.intertent_points_owner(p_championship uuid,p_player uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE chain(id,depth,path) AS (
   SELECT p_player,0,ARRAY[p_player]
   UNION ALL
   SELECT s.incoming_id,c.depth+1,c.path||s.incoming_id
   FROM chain c JOIN private.intertent_tournament_substitutions s
     ON s.championship_id=p_championship AND s.outgoing_id=c.id
   WHERE NOT(s.incoming_id=ANY(c.path))
 ) SELECT id FROM chain ORDER BY depth DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION private.intertent_points_owner(uuid,uuid) FROM PUBLIC,anon,authenticated;
;
CREATE OR REPLACE FUNCTION private.intertent_duel_rep_allowed(p_user uuid, p_tent uuid, p_roster uuid[], p_excluded uuid[], p_allow_unqualified boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT p_user IS NOT NULL AND NOT(p_user=ANY(p_excluded))
 AND NOT EXISTS(SELECT 1 FROM public.tents t WHERE t.id=p_tent AND t.sentry_id=p_user)
 AND NOT EXISTS(SELECT 1 FROM public.role_assignments a WHERE a.user_id=p_user AND a.role IN('sentry','instructor','admin') AND a.status IN('active','approved'))
 AND (p_allow_unqualified OR private.intertent_qualified(p_user) OR EXISTS(SELECT 1 FROM private.intertent_tournament_substitutions s JOIN private.intertent_championships c ON c.id=s.championship_id WHERE s.incoming_id=p_user AND s.tent_id=p_tent AND s.qualification_exception AND s.outgoing_id=ANY(p_excluded) AND c.status IN('scheduled','playing')))
 AND CASE WHEN cardinality(p_roster)>0 THEN p_user=ANY(p_roster)
   AND EXISTS(SELECT 1 FROM public.role_assignments a WHERE a.user_id=p_user AND a.role='cadet' AND a.status IN('active','approved'))
   AND NOT EXISTS(SELECT 1 FROM public.tent_members m WHERE m.user_id=p_user AND m.role='cadet' AND m.tent_id<>p_tent)
 ELSE EXISTS(SELECT 1 FROM public.tent_members m WHERE m.user_id=p_user AND m.tent_id=p_tent AND m.role='cadet') END;
$function$
;
CREATE OR REPLACE FUNCTION private.intertent_rank(p_championship uuid, p_stage text)
 RETURNS TABLE(user_id uuid, tent_id uuid, matches bigint, points bigint, average numeric, answers numeric, score numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT private.intertent_points_owner(p_championship,r.user_id),r.tent_id,count(*),sum(r.points),avg(r.points),avg(r.answers),avg(r.score)
  FROM private.intertent_results r JOIN private.intertent_fixtures f ON f.id=r.fixture_id
  WHERE f.championship_id=p_championship AND f.stage=p_stage GROUP BY private.intertent_points_owner(p_championship,r.user_id),r.tent_id;
$function$
;
CREATE OR REPLACE FUNCTION private.intertent_duel_pick(p_championship uuid, p_tent uuid, p_offset integer DEFAULT 0)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH competition AS (SELECT coalesce((SELECT array_agg(value::uuid) FROM jsonb_array_elements_text(dc.representative_rosters->p_tent::text)),ARRAY[]::uuid[]) roster,dc.excluded_player_ids,p_tent=ANY(dc.unqualified_tent_ids) allow_unqualified FROM private.intertent_duel_competitions dc WHERE dc.championship_id=p_championship), candidates AS (
    SELECT m.user_id,m.joined_at FROM public.tent_members m WHERE m.tent_id=p_tent AND m.role='cadet'
    UNION SELECT p.id, '-infinity'::timestamptz FROM public.profiles p CROSS JOIN competition c WHERE p.id=ANY(c.roster) AND NOT EXISTS(SELECT 1 FROM public.tent_members m WHERE m.user_id=p.id AND m.tent_id=p_tent AND m.role='cadet')
  ), eligible AS (
    SELECT m.user_id,row_number() OVER(ORDER BY coalesce((SELECT sum(r.points) FROM private.intertent_results r JOIN private.intertent_fixtures f ON f.id=r.fixture_id WHERE f.championship_id=p_championship AND private.intertent_points_owner(p_championship,r.user_id)=m.user_id),0) DESC,m.joined_at,m.user_id)-1 AS n,
      count(*) OVER() AS total
    FROM candidates m CROSS JOIN competition c
    WHERE private.intertent_duel_rep_allowed(m.user_id,p_tent,c.roster,c.excluded_player_ids,c.allow_unqualified)
  ) SELECT user_id FROM eligible WHERE n=mod(greatest(p_offset,0)::bigint,total) LIMIT 1;
$function$
;
CREATE OR REPLACE FUNCTION public.get_intertent_championships()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor uuid:=auth.uid(); camp bigint; manager boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to view the championship.'; END IF;
  camp:=private.scripture_question_camp(actor); manager:=public.is_instructor(actor);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'status',c.status,'opening_at',c.opening_at,'can_manage',manager,'duel',EXISTS(SELECT 1 FROM private.intertent_duel_competitions d WHERE d.championship_id=c.id),
    'champion',coalesce((SELECT t.name FROM private.intertent_duel_competitions d JOIN public.tents t ON t.id=d.champion_tent_id WHERE d.championship_id=c.id),(SELECT display_name FROM public.profiles WHERE id=c.champion_id)),
    'finalist_tent_name',(SELECT t.name FROM private.intertent_duel_competitions d JOIN public.tents t ON t.id=d.finalist_tent_id WHERE d.championship_id=c.id),
    'player_rankings',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'number',p.player_number,'tent',t.name,'points',coalesce((SELECT sum(rr.points) FROM private.intertent_results rr JOIN private.intertent_fixtures ff ON ff.id=rr.fixture_id WHERE ff.championship_id=c.id AND private.intertent_points_owner(c.id,rr.user_id)=p.id),0),'figs',coalesce((SELECT sum(a.figs_earned) FROM public.arena_participants a JOIN private.intertent_fixtures ff ON ff.room_id=a.room_id WHERE ff.championship_id=c.id AND ff.result IS NOT NULL AND a.user_id=p.id),0),'removed',EXISTS(SELECT 1 FROM private.intertent_tournament_substitutions ss WHERE ss.championship_id=c.id AND ss.outgoing_id=p.id)) ORDER BY p.display_name),'[]') FROM (SELECT DISTINCT u.id,(f.sides->>u.id::text)::uuid AS tent_id FROM private.intertent_fixtures f CROSS JOIN LATERAL unnest(f.player_ids) u(id) WHERE f.championship_id=c.id UNION SELECT ss.incoming_id,ss.tent_id FROM private.intertent_tournament_substitutions ss WHERE ss.championship_id=c.id UNION SELECT ss.outgoing_id,ss.tent_id FROM private.intertent_tournament_substitutions ss WHERE ss.championship_id=c.id) players JOIN public.profiles p ON p.id=players.id JOIN public.tents t ON t.id=players.tent_id),
    'eligibility',CASE WHEN manager AND c.status='draft' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',p.id,'name',p.display_name,'qualified',private.intertent_qualified(p.id)) ORDER BY p.display_name),'[]') FROM public.profiles p WHERE p.id IN (SELECT DISTINCT u FROM private.intertent_fixtures f CROSS JOIN LATERAL unnest(f.player_ids) u WHERE f.championship_id=c.id)) ELSE '[]'::jsonb END,
    'standings',(SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',r.user_id,'name',p.display_name,'tent_id',r.tent_id,'tent_name',t.name,'matches',r.matches,'points',r.points,'average',round(r.average,3)) ORDER BY r.average DESC,r.answers DESC,r.score DESC,r.user_id),'[]') FROM private.intertent_rank(c.id,'group') r JOIN public.profiles p ON p.id=r.user_id JOIN public.tents t ON t.id=r.tent_id),
    'semifinal_standings',(SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',r.user_id,'name',p.display_name,'tent_id',r.tent_id,'tent_name',t.name,'matches',r.matches,'points',r.points) ORDER BY r.points DESC,r.answers DESC,r.score DESC,r.user_id),'[]') FROM private.intertent_rank(c.id,'semi') r JOIN public.profiles p ON p.id=r.user_id JOIN public.tents t ON t.id=r.tent_id),
    'fixtures',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'sequence',f.sequence,'stage',f.stage,'group_key',f.group_key,'leg',f.leg,'planned_at',f.planned_at,'room_id',f.room_id,'room_status',room.status,'journey_character_slug',CASE WHEN f.sequence>=18 AND room.status IS DISTINCT FROM 'playing' AND f.result IS NULL THEN NULL ELSE f.journey_character_slug END,'journey_secret',f.sequence>=18 AND room.status IS DISTINCT FROM 'playing' AND f.result IS NULL,'result',f.result,'home_tent_id',(SELECT d.home_tent_id FROM private.intertent_duel_roles d WHERE d.fixture_id=f.id),'away_tent_id',(SELECT d.away_tent_id FROM private.intertent_duel_roles d WHERE d.fixture_id=f.id),
      'sides',(SELECT coalesce(jsonb_agg(jsonb_build_object('tent_id',s.tent_id,'tent_name',s.tent_name,'players',s.players) ORDER BY s.first_slot),'[]') FROM (SELECT t.id tent_id,t.name tent_name,min(u.slot) first_slot,jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'player_number',p.player_number) ORDER BY u.slot) players FROM unnest(f.player_ids) WITH ORDINALITY u(uid,slot) JOIN public.profiles p ON p.id=u.uid JOIN public.tents t ON t.id=(f.sides->>u.uid::text)::uuid GROUP BY t.id,t.name) s)) ORDER BY f.sequence),'[]') FROM private.intertent_fixtures f LEFT JOIN public.arena_rooms room ON room.id=f.room_id WHERE f.championship_id=c.id AND (c.title NOT LIKE '%(archived)%' OR f.result IS NOT NULL))
  ) ORDER BY c.created_at DESC) FROM (SELECT * FROM private.intertent_championships WHERE camp_id=camp AND title<>'Superseded fixture schedule (archived)' ORDER BY created_at DESC LIMIT 4) c),'[]');
END; $function$

;