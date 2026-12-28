-- Current shared Tent membership, including its assigned Sentry, overrides geography.
CREATE OR REPLACE FUNCTION private.fc_same_tent(p_viewer uuid,p_target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
 SELECT p_viewer IS NOT NULL AND p_target IS NOT NULL AND EXISTS(
   SELECT 1 FROM public.tents t
   WHERE (t.sentry_id=p_viewer OR EXISTS(SELECT 1 FROM public.tent_members m WHERE m.tent_id=t.id AND m.user_id=p_viewer))
   AND (t.sentry_id=p_target OR EXISTS(SELECT 1 FROM public.tent_members m WHERE m.tent_id=t.id AND m.user_id=p_target))
 )
$function$;
REVOKE ALL ON FUNCTION private.fc_same_tent(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.fc_region_member_visible(p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT coalesce(auth.uid() IS NOT NULL AND (p_user=auth.uid() OR private.fc_same_tent(auth.uid(),p_user) OR (private.fc_active_region(auth.uid()) IS NOT NULL
   AND (private.fc_home_region(p_user)=private.fc_active_region(auth.uid()) OR private.fc_active_region(p_user)=private.fc_active_region(auth.uid())))),false)
$function$;

CREATE OR REPLACE FUNCTION public.fc_region_resident_visible(p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT coalesce(auth.uid() IS NOT NULL AND (private.fc_active_region(auth.uid())=private.fc_home_region(p_user) OR private.fc_same_tent(auth.uid(),p_user)),false)
$function$;

CREATE OR REPLACE FUNCTION public.fc_region_record_visible(p_region uuid, p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT coalesce(auth.uid() IS NOT NULL AND (private.fc_active_region(auth.uid())=coalesce(p_region,private.fc_home_region(p_owner)) OR private.fc_same_tent(auth.uid(),p_owner)),false)
$function$;

CREATE OR REPLACE FUNCTION public.fc_insight_visible(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT coalesce(auth.uid() IS NOT NULL AND (private.fc_active_region(auth.uid())=private.fc_insight_region(p_id) OR EXISTS(SELECT 1 FROM public.scripture_verse_insights i WHERE i.id=p_id AND private.fc_same_tent(auth.uid(),i.user_id))),false)
$function$;

CREATE OR REPLACE FUNCTION private.fc_room_visible_for(p_viewer uuid, p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT coalesce(p_viewer IS NOT NULL AND EXISTS(SELECT 1 FROM public.arena_rooms r WHERE r.id=p_id AND (
   private.fc_active_region(p_viewer)=coalesce(r.region_id,private.fc_home_region(r.creator_id))
   OR private.fc_same_tent(p_viewer,r.creator_id)
   OR (r.creator_id=p_viewer AND r.play_mode='machine')
   OR EXISTS(SELECT 1 FROM public.arena_scheduled_matches s WHERE s.room_id=r.id AND (p_viewer=ANY(s.player_ids) OR p_viewer=s.scheduled_by OR public.is_instructor(p_viewer)))
 )),false)
$function$;

CREATE OR REPLACE FUNCTION public.get_camp_mention_candidates()
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, role text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    profile.id,
    coalesce(nullif(btrim(profile.display_name), ''), 'Camp member'),
    profile.avatar_url,
    CASE WHEN instructor.user_id IS NOT NULL THEN 'instructor' ELSE active_role.role END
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
  WHERE (active_role.role IS NOT NULL OR instructor.user_id IS NOT NULL)
    AND public.fc_region_member_visible(profile.id) AND (public.fc_current_region_id() IS NOT NULL OR private.fc_same_tent(auth.uid(),profile.id))
  ORDER BY lower(coalesce(nullif(btrim(profile.display_name), ''), 'Camp member'));
$function$;

CREATE OR REPLACE FUNCTION private.fc_region_stamp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor uuid:=auth.uid(); owner_id uuid; current_city uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF NEW.region_id IS DISTINCT FROM OLD.region_id AND actor IS NOT NULL THEN RAISE EXCEPTION 'The original city cannot be changed.'; END IF;
   RETURN NEW;
 END IF;
 CASE TG_TABLE_NAME
 WHEN 'scripture_verse_insights' THEN owner_id:=NEW.user_id;
 WHEN 'daily_verse_comments' THEN owner_id:=NEW.commenter_user_id;
 WHEN 'daily_verse_reactions' THEN owner_id:=NEW.reactor_user_id;
 WHEN 'direct_messages' THEN owner_id:=NEW.sender_id;
 WHEN 'quiz_waiting_messages' THEN owner_id:=NEW.sender_id;
 WHEN 'arena_rooms' THEN owner_id:=NEW.creator_id;
 ELSE RAISE EXCEPTION 'Unsupported region row.';
 END CASE;
 IF actor IS NULL THEN NEW.region_id:=private.fc_home_region(owner_id); RETURN NEW; END IF;
 IF actor IS DISTINCT FROM owner_id THEN
   IF TG_TABLE_NAME='arena_rooms' AND public.is_instructor(actor) THEN NEW.region_id:=private.fc_active_region(actor); RETURN NEW; END IF;
   RAISE EXCEPTION 'This interaction must use your own account.';
 END IF;
 current_city:=private.fc_active_region(actor);
 IF TG_TABLE_NAME='arena_rooms' AND (to_jsonb(NEW)->>'play_mode'='machine' OR public.is_instructor(actor)) THEN NEW.region_id:=current_city; RETURN NEW; END IF;
 IF TG_TABLE_NAME='direct_messages' AND private.fc_same_tent(actor,(to_jsonb(NEW)->>'recipient_id')::uuid) THEN NEW.region_id:=current_city; RETURN NEW; END IF;
 IF current_city IS NULL THEN RAISE EXCEPTION 'Confirm your home city to interact with your community.'; END IF;
 IF TG_TABLE_NAME='direct_messages' AND NOT public.fc_region_member_visible((to_jsonb(NEW)->>'recipient_id')::uuid) THEN RAISE EXCEPTION 'Choose the member''s city before messaging them.'; END IF;
 IF TG_TABLE_NAME='daily_verse_comments' AND nullif(to_jsonb(NEW)->>'parent_comment_id','') IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM public.daily_verse_comments c WHERE c.id=(to_jsonb(NEW)->>'parent_comment_id')::uuid AND coalesce(c.region_id,private.fc_home_region(c.commenter_user_id))=current_city) THEN RAISE EXCEPTION 'The reply belongs to another city.'; END IF;
 IF TG_TABLE_NAME='arena_rooms' AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(NEW)->'tagged_user_ids')='array' THEN to_jsonb(NEW)->'tagged_user_ids' ELSE '[]'::jsonb END) t WHERE NOT public.fc_region_member_visible(t::uuid)) THEN RAISE EXCEPTION 'Choose players in your active city.'; END IF;
 NEW.region_id:=current_city; RETURN NEW;
END $function$;
