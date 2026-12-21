-- Residents' existing city membership is retained; regional rankings group by geographical zones.
CREATE TABLE IF NOT EXISTS private.fc_country_zone_map(country_code text PRIMARY KEY,zone_code text NOT NULL,zone_name text NOT NULL);
ALTER TABLE private.fc_country_zone_map ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_country_zone_map FROM PUBLIC,anon,authenticated;
INSERT INTO private.fc_country_zone_map VALUES ('CM','AC','Central Africa'),('NG','AW','Western Africa'),('US','NA','North America') ON CONFLICT(country_code) DO UPDATE SET zone_code=excluded.zone_code,zone_name=excluded.zone_name;
CREATE OR REPLACE VIEW private.fc_effective_regional_members AS
 SELECT p.id user_id, coalesce(r.country_code,p.country_code) country_code,
   coalesce(z.zone_code,r.id::text) region_key,coalesce(z.zone_name,r.city) region_name,z.zone_code
 FROM public.profiles p LEFT JOIN private.fc_region_members m ON m.user_id=p.id
 LEFT JOIN private.fc_regions r ON r.id=m.region_id
 LEFT JOIN private.fc_country_zone_map z ON z.country_code=coalesce(r.country_code,p.country_code)
 WHERE z.zone_code IS NOT NULL OR r.id IS NOT NULL;
REVOKE ALL ON private.fc_effective_regional_members FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.get_my_region() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('id',m.region_key,'country_code',m.country_code,'city',m.region_name,'zone_code',m.zone_code)
 FROM private.fc_effective_regional_members m WHERE m.user_id=auth.uid() AND auth.uid() IS NOT NULL;
$$;
CREATE OR REPLACE FUNCTION public.get_regional_challenge_board(p_metric text, p_audience text DEFAULT 'cadet'::text)
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, score numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); region text;
begin
  if actor is null then raise exception 'Sign in to view regional rankings.'; end if;
  if not exists(select 1 from public.role_assignments where role_assignments.user_id=actor and status in ('active','approved') and role in ('cadet','sentry','instructor')) then raise exception 'An active resident account is required.'; end if;
  if p_metric is null or p_metric not in ('streak','figs','denarii','rhudes','command','rite') or p_audience is null or p_audience not in ('cadet','sentry') then raise exception 'Invalid board.'; end if;
  if p_audience='sentry' and p_metric='denarii' or p_audience='cadet' and p_metric in ('command','rite') then raise exception 'Invalid board for this audience.'; end if;
  select m.region_key into region from private.fc_effective_regional_members m where m.user_id=actor;
  if region is null then return; end if;
  return query select p.id,p.display_name,p.avatar_url,coalesce(case p_metric
    when 'streak' then (select s.current_streak::numeric from public.get_authoritative_streak(p.id) s limit 1)
    when 'figs' then public.get_user_lifetime_figs(p.id,null)
    when 'denarii' then (select sum(d.amount)::numeric from public.denarii_ledger_entries d where d.user_id=p.id)
    when 'rhudes' then (select count(*)::numeric from public.arena_rooms a where a.winner_id=p.id and a.status='completed')
    when 'command' then (select count(distinct h.cadet_id)::numeric from private.leadership_memberships h where h.sentry_id=p.id and h.started_on<=timezone('Africa/Douala',now())::date and h.ended_on is null and public.streak_requirement_met(h.cadet_id,timezone('Africa/Douala',now())::date))
    when 'rite' then (select count(*)::numeric from private.rite_developments d where d.sentry_id=p.id)
  end,0) from private.fc_effective_regional_members m join public.profiles p on p.id=m.user_id
  where m.region_key=region and exists(select 1 from public.role_assignments a where a.user_id=p.id and a.role=p_audience and a.status in ('active','approved'))
  order by 4 desc,p.id;
end; $function$
;
