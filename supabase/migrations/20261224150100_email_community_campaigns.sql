
-- Consent-aware community campaigns, provider suppression and device-local scheduling.
alter table public.email_communication_preferences add column community_opted_at timestamptz;
revoke insert,update on public.email_communication_preferences from authenticated;
grant insert(user_id,reward_emails,community_emails),update(user_id,reward_emails,community_emails) on public.email_communication_preferences to authenticated;
create or replace function public.set_email_community_consent() returns trigger language plpgsql set search_path='' as $$
begin
 if new.community_emails then
  if tg_op='INSERT' then new.community_opted_at:=now();
  elsif not old.community_emails then new.community_opted_at:=now();
  else new.community_opted_at:=old.community_opted_at;
  end if;
 else new.community_opted_at:=null; end if;
 return new;
end;
$$;
create trigger set_email_community_consent before insert or update on public.email_communication_preferences for each row execute function public.set_email_community_consent();
update public.email_communication_preferences set community_opted_at=now() where community_emails;

create table public.email_activity (
 user_id uuid primary key references auth.users(id) on delete cascade,
 seen_at timestamptz not null default now(),
 device_timezone text not null
);
alter table public.email_activity enable row level security;
revoke all on public.email_activity from public,anon,authenticated;
create or replace function public.record_email_activity(p_timezone text) returns boolean
language plpgsql security definer set search_path='' as $$
declare uid uuid:=(select auth.uid());
begin
 if uid is null or not exists(select 1 from public.email_communication_preferences p where p.user_id=uid and (p.community_emails or p.reward_emails)) then return false; end if;
 if not exists(select 1 from pg_catalog.pg_timezone_names t where t.name=p_timezone) then return false; end if;
 insert into public.email_activity(user_id,seen_at,device_timezone) values(uid,now(),p_timezone)
 on conflict(user_id) do update set seen_at=excluded.seen_at,device_timezone=excluded.device_timezone
 where email_activity.seen_at<now()-interval '1 hour' or email_activity.device_timezone<>excluded.device_timezone;
 return true;
end;
$$;
revoke all on function public.record_email_activity(text) from public,anon;
grant execute on function public.record_email_activity(text) to authenticated;

create table public.email_community_outbox (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('event','update','inactive')),
 source_kind text not null check(source_kind in ('fcx','quiz','match','release','inactive')),
 source_ref text not null,
 subject_detail text not null default '',
 language text not null check(language in ('en','fr')),
 status text not null default 'pending' check(status in ('pending','claimed','accepted','review','cancelled')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 claimed_at timestamptz,
 sent_at timestamptz,
 provider_campaign_id bigint,
 provider_list_id bigint,
 unique(user_id,source_kind,source_ref)
);
alter table public.email_community_outbox enable row level security;
revoke all on public.email_community_outbox from anon,authenticated,public;
grant select,update on public.email_community_outbox to service_role;
create index email_community_pending_idx on public.email_community_outbox(created_at) where status='pending';
create table public.email_campaign_config (
 key text primary key,
 value text not null
);
alter table public.email_campaign_config enable row level security;
revoke all on public.email_campaign_config from public,anon,authenticated;
grant select,insert,update on public.email_campaign_config to service_role;
create table public.email_release_observation (
 singleton boolean primary key default true check(singleton),
 release_number integer not null,
 observed_at timestamptz not null
);
alter table public.email_release_observation enable row level security;
revoke all on public.email_release_observation from public,anon,authenticated;
insert into public.email_release_observation(singleton,release_number,observed_at) values(true,327,now());

-- Only the service-side dispatcher may see verified recipients or activity estimates.
create view public.email_community_eligible with (security_invoker=true) as
select p.user_id,u.email::text email,case when lower(coalesce(pr.language_code,'')) like 'fr%' then 'fr' else 'en' end language,
 now() at time zone tz.name local_now,tz.name timezone,p.community_opted_at,
 greatest(coalesce(a.seen_at,u.created_at),coalesce(u.last_sign_in_at,u.created_at),
   coalesce((select max(x.started_at) from public.daily_game_runs x where x.user_id=p.user_id),u.created_at),
   coalesce((select max(x.submitted_at) from public.challenge_submissions x where x.user_id=p.user_id),u.created_at),
   coalesce((select max(x.created_at) from public.quiz_attempts x where x.user_id=p.user_id),u.created_at),
   coalesce((select max(x.created_at) from public.scripture_verse_insights x where x.user_id=p.user_id),u.created_at),
   coalesce((select max(x.played_at) from public.puzzle_trivia_activity x where x.user_id=p.user_id),u.created_at)
 ) last_engagement,a.seen_at
from public.email_communication_preferences p
join auth.users u on u.id=p.user_id and u.email_confirmed_at is not null and u.email is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
join public.profiles pr on pr.id=p.user_id
left join public.email_activity a on a.user_id=p.user_id
join pg_catalog.pg_timezone_names tz on tz.name=coalesce(a.device_timezone,pr.timezone)
where p.community_emails and p.community_opted_at is not null;
revoke all on public.email_community_eligible from public,anon,authenticated;
-- Views are read only through owner-executed service RPCs; no direct client grant.

create or replace function public.collect_email_community_jobs(p_release integer default null)
returns integer language plpgsql security definer set search_path='' as $$
declare n integer:=0; tmp integer;
begin
 perform pg_catalog.pg_advisory_xact_lock(21481672);
 if p_release between 327 and 99999 then
  update public.email_release_observation r set release_number=p_release,observed_at=now() where singleton and p_release>r.release_number;
 end if;
 -- FCX: registered attendees only; physical events are not broadcast to unrelated regions.
 insert into public.email_community_outbox(user_id,kind,source_kind,source_ref,subject_detail,language,expires_at)
 select e.user_id,'event','fcx',f.id::text,coalesce(f.title,'FCX')||' · '||f.event_date::text,e.language,(f.event_date::timestamp at time zone e.timezone)
 from public.email_community_eligible e join public.fcx_registrations r on r.user_id=e.user_id
 join public.fcx_events f on f.id=r.event_id and f.is_active
 where f.event_date=(e.local_now::date+1) and extract(hour from e.local_now) between 8 and 19
 on conflict(user_id,source_kind,source_ref) do nothing;
 get diagnostics tmp=row_count; n:=n+tmp;
 -- Weekly quiz: eligible opted-in members, local date/time in the message.
 insert into public.email_community_outbox(user_id,kind,source_kind,source_ref,subject_detail,language,expires_at)
 select e.user_id,'event','quiz',q.id::text,
 case when e.language='fr' then 'Quiz hebdomadaire · ' else 'Weekly Quiz · ' end||to_char(q.scheduled_start_time at time zone e.timezone,'YYYY-MM-DD HH24:MI'),e.language,q.scheduled_start_time
 from public.email_community_eligible e cross join public.quiz_sessions q
 where q.quiz_type='saturday' and q.status in ('scheduled','countdown') and q.scheduled_start_time>now()+interval '8 hours' and q.scheduled_start_time<=now()+interval '36 hours'
 and extract(hour from e.local_now) between 8 and 19
 on conflict(user_id,source_kind,source_ref) do nothing;
 get diagnostics tmp=row_count; n:=n+tmp;
 -- Match reminders only for the actual scheduled players (not all other cities).
 insert into public.email_community_outbox(user_id,kind,source_kind,source_ref,subject_detail,language,expires_at)
 select e.user_id,'event','match',m.room_id::text,
 case when e.language='fr' then 'Match Arena · ' else 'Arena match · ' end||to_char(m.starts_at at time zone e.timezone,'YYYY-MM-DD HH24:MI'),e.language,m.starts_at
 from public.email_community_eligible e join public.arena_scheduled_matches m on e.user_id::text=any(m.player_ids::text[])
 where m.starts_at>now()+interval '8 hours' and m.starts_at<=now()+interval '36 hours' and extract(hour from e.local_now) between 8 and 19
 on conflict(user_id,source_kind,source_ref) do nothing;
 get diagnostics tmp=row_count; n:=n+tmp;
 -- At most one app-release message per resident per seven days, after verified hosting release.
 insert into public.email_community_outbox(user_id,kind,source_kind,source_ref,subject_detail,language,expires_at)
 select e.user_id,'update','release',r.release_number::text,
 case when e.language='fr' then 'Version ' else 'Release ' end||r.release_number::text,e.language,r.observed_at+interval '7 days'
 from public.email_community_eligible e cross join public.email_release_observation r
 where r.release_number>327 and r.observed_at>e.community_opted_at and r.observed_at>now()-interval '7 days'
 and extract(hour from e.local_now) between 8 and 19
 and not exists(select 1 from public.email_community_outbox o where o.user_id=e.user_id and o.kind='update' and o.created_at>now()-interval '7 days' and o.status<>'cancelled')
 on conflict(user_id,source_kind,source_ref) do nothing;
 get diagnostics tmp=row_count; n:=n+tmp;
 -- A single gentle return invitation per inactivity episode, after at least one observed app visit.
 insert into public.email_community_outbox(user_id,kind,source_kind,source_ref,subject_detail,language,expires_at)
 select e.user_id,'inactive','inactive',to_char(e.last_engagement at time zone 'UTC','YYYY-MM-DD'),'',
 e.language,now()+interval '2 days'
 from public.email_community_eligible e where e.seen_at is not null and e.last_engagement<now()-interval '7 days'
 and e.community_opted_at<now()-interval '7 days' and extract(hour from e.local_now) between 8 and 19
 and not exists(select 1 from public.email_community_outbox o where o.user_id=e.user_id and o.kind='inactive' and o.status<>'cancelled' and o.created_at>now()-interval '30 days')
 on conflict(user_id,source_kind,source_ref) do nothing;
 get diagnostics tmp=row_count; n:=n+tmp;
 return n;
end;
$$;
revoke all on function public.collect_email_community_jobs(integer) from public,anon,authenticated;
grant execute on function public.collect_email_community_jobs(integer) to service_role;

-- Re-validate before provider contact processing and immediately before send.
create or replace function public.email_community_recipient(p_id uuid)
returns table(id uuid,email text,language text,kind text,detail text)
language sql stable security definer set search_path='' as $$
 select o.id,e.email,e.language,o.kind,o.subject_detail
 from public.email_community_outbox o join public.email_community_eligible e on e.user_id=o.user_id
 where o.id=p_id and o.status in ('pending','claimed') and o.expires_at>now()
 and o.language=e.language and extract(hour from e.local_now) between 8 and 19
 and (
 (o.source_kind='fcx' and exists(select 1 from public.fcx_events f join public.fcx_registrations r on r.event_id=f.id where f.id::text=o.source_ref and r.user_id=o.user_id and f.is_active and f.event_date>e.local_now::date))
 or (o.source_kind='quiz' and exists(select 1 from public.quiz_sessions q where q.id::text=o.source_ref and q.scheduled_start_time>now() and q.quiz_type='saturday' and q.status in ('scheduled','countdown') and q.scheduled_start_time=o.expires_at))
 or (o.source_kind='match' and exists(select 1 from public.arena_scheduled_matches m where m.room_id::text=o.source_ref and m.starts_at>now() and m.starts_at=o.expires_at and o.user_id::text=any(m.player_ids::text[])))
 or (o.source_kind='release' and exists(select 1 from public.email_release_observation r where r.release_number::text=o.source_ref and r.observed_at>e.community_opted_at))
 or (o.source_kind='inactive' and e.last_engagement<now()-interval '7 days' and to_char(e.last_engagement at time zone 'UTC','YYYY-MM-DD')=o.source_ref)
 );
$$;
revoke all on function public.email_community_recipient(uuid) from public,anon,authenticated;
grant execute on function public.email_community_recipient(uuid) to service_role;

create or replace function public.claim_email_community_batch(batch_size integer default 5)
returns table(id uuid,email text,language text,kind text,detail text)
language plpgsql security definer set search_path='' as $$
declare first_id uuid; available integer;
begin
 perform pg_catalog.pg_advisory_xact_lock(21481671); -- shared daily cap with reward claims
 update public.email_community_outbox o set status='cancelled' where o.status='pending' and (o.expires_at<=now() or not exists(select 1 from public.email_communication_preferences p where p.user_id=o.user_id and p.community_emails));
 update public.email_community_outbox o set status='review' where o.status='claimed' and o.claimed_at<now()-interval '15 minutes';
 if exists(select 1 from public.email_community_outbox o where o.status='claimed') then return; end if;
 available:=greatest(0,200-(select count(*)::int from public.email_reward_outbox w where w.claimed_at>now()-interval '24 hours')-(select count(*)::int from public.email_community_outbox w where w.claimed_at>now()-interval '24 hours'));
 if available=0 then return; end if;
 select o.id into first_id from public.email_community_outbox o where o.status='pending' and exists(select 1 from public.email_community_recipient(o.id)) order by case o.kind when 'event' then 1 when 'update' then 2 else 3 end,o.created_at limit 1;
 if first_id is null then return; end if;
 return query with selected as (
  select o.id from public.email_community_outbox o join public.email_community_outbox f on f.id=first_id and (f.kind,f.source_kind,f.source_ref,f.subject_detail,f.language)=(o.kind,o.source_kind,o.source_ref,o.subject_detail,o.language)
  where o.status='pending' and exists(select 1 from public.email_community_recipient(o.id))
  order by o.created_at limit greatest(0,least(5,available,coalesce(batch_size,5))) for update of o skip locked
 ),claimed as (
  update public.email_community_outbox o set status='claimed',claimed_at=now() from selected s where o.id=s.id returning o.id
 )
 select r.id,r.email,r.language,r.kind,r.detail from claimed c cross join lateral public.email_community_recipient(c.id) r;
end;
$$;
revoke all on function public.claim_email_community_batch(integer) from public,anon,authenticated;
grant execute on function public.claim_email_community_batch(integer) to service_role;
create or replace function public.claim_email_rewards(batch_size integer default 10)
returns table(id uuid, email text, language text, kind text)
language plpgsql security definer set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(21481671);
 -- Avoid backfill, stale promotions, duplicate sends and unresolved delivery attempts.
 update public.email_reward_outbox o set status='cancelled'
  where o.status='pending' and (o.created_at < now()-interval '3 days' or not exists (
   select 1 from public.email_communication_preferences p where p.user_id=o.user_id and p.reward_emails
  ));
 update public.email_reward_outbox o set status='review' where o.status='claimed' and o.claimed_at < now()-interval '15 minutes';
 return query
 with picked as (
   select o.id from public.email_reward_outbox o
   join public.email_communication_preferences ep on ep.user_id=o.user_id and ep.reward_emails
   join auth.users u on u.id=o.user_id and u.email_confirmed_at is not null and u.email is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
   join public.profiles p on p.id=o.user_id
   left join public.email_activity a on a.user_id=o.user_id
   join pg_catalog.pg_timezone_names tz on tz.name=coalesce(a.device_timezone,p.timezone)
   where o.status='pending' and extract(hour from now() at time zone tz.name) between 8 and 19
   order by o.created_at
   limit greatest(0,least(20,coalesce(batch_size,10),
    200-(select count(*)::int from public.email_reward_outbox x where x.claimed_at > now()-interval '24 hours')-(select count(*)::int from public.email_community_outbox x where x.claimed_at>now()-interval '24 hours')))
   for update of o skip locked
 ), claimed as (
   update public.email_reward_outbox o set status='claimed',claimed_at=now()
   from picked where o.id=picked.id returning o.id,o.user_id,o.kind
 )
 select c.id,u.email::text,case when lower(coalesce(p.language_code,'')) like 'fr%' then 'fr' else 'en' end,c.kind
 from claimed c join auth.users u on u.id=c.user_id join public.profiles p on p.id=c.user_id;
end;
$$;
revoke all on function public.claim_email_rewards(integer) from public,anon,authenticated;
grant execute on function public.claim_email_rewards(integer) to service_role;

create or replace function public.authenticate_full_circle_email_worker(p_action text, p_epoch bigint, p_nonce uuid, p_signature text)
returns boolean
language plpgsql security definer set search_path='' as $$
declare expected text; accepted uuid;
begin
 if p_action not in ('health','test','dispatch','community-health','community') or p_epoch is null or p_nonce is null or p_signature is null or length(p_signature)<>64 or abs(extract(epoch from clock_timestamp())-p_epoch)>120 then return false; end if;
 select encode(extensions.hmac(p_action||':'||p_epoch::text||':'||p_nonce::text,s.decrypted_secret,'sha256'),'hex')
 into expected from vault.decrypted_secrets s where s.name='full_circle_email_worker_hmac';
 if expected is null or expected<>p_signature then return false; end if;
 delete from public.email_worker_requests where used_at<now()-interval '1 day';
 insert into public.email_worker_requests(nonce) values(p_nonce) on conflict do nothing returning nonce into accepted;
 return accepted is not null;
end;
$$;
revoke all on function public.authenticate_full_circle_email_worker(text,bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.authenticate_full_circle_email_worker(text,bigint,uuid,text) to service_role;

create or replace function public.request_full_circle_email_worker(p_action text default 'dispatch')
returns bigint
language plpgsql security definer set search_path='' as $$
declare p_epoch bigint:=floor(extract(epoch from clock_timestamp()))::bigint;
 p_nonce uuid:=gen_random_uuid(); sig text; request_id bigint;
begin
 if p_action not in ('health','test','dispatch','community-health','community') then raise exception 'Invalid email worker action'; end if;
 select encode(extensions.hmac(p_action||':'||p_epoch::text||':'||p_nonce::text,s.decrypted_secret,'sha256'),'hex')
 into sig from vault.decrypted_secrets s where s.name='full_circle_email_worker_hmac';
 if sig is null then raise exception 'Worker signing secret unavailable'; end if;
 select net.http_post(
  url:='https://ovusyeqbmtvfcrlflrbf.supabase.co/functions/v1/full-circle-email',
  headers:=jsonb_build_object('Content-Type','application/json','X-FC-Email-Action',p_action,'X-FC-Email-Epoch',p_epoch::text,'X-FC-Email-Nonce',p_nonce::text,'X-FC-Email-Signature',sig),
  body:='{}'::jsonb, timeout_milliseconds:=85000
 ) into request_id;
 return request_id;
end;
$$;
revoke all on function public.request_full_circle_email_worker(text) from public,anon,authenticated;
grant execute on function public.request_full_circle_email_worker(text) to service_role;

alter table public.email_worker_verifications drop constraint email_worker_verifications_run_kind_check;
alter table public.email_worker_verifications add constraint email_worker_verifications_run_kind_check check(run_kind in ('health','test','community-health'));

create or replace function public.email_reward_recipient(p_id uuid)
returns table(id uuid,email text,language text,kind text)
language sql stable security definer set search_path='' as $$
 select o.id,u.email::text,case when lower(coalesce(p.language_code,'')) like 'fr%' then 'fr' else 'en' end,o.kind
 from public.email_reward_outbox o
 join public.email_communication_preferences ep on ep.user_id=o.user_id and ep.reward_emails
 join auth.users u on u.id=o.user_id and u.email_confirmed_at is not null and u.email is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
 join public.profiles p on p.id=o.user_id
 left join public.email_activity a on a.user_id=o.user_id
 join pg_catalog.pg_timezone_names t on t.name=coalesce(a.device_timezone,p.timezone)
 where o.id=p_id and o.status='claimed' and extract(hour from now() at time zone t.name) between 8 and 19;
$$;
revoke all on function public.email_reward_recipient(uuid) from public,anon,authenticated;
grant execute on function public.email_reward_recipient(uuid) to service_role;

-- The service worker reflects a provider unsubscribe as consent withdrawn.
create or replace function public.suppress_email_community_job(p_id uuid)
returns void language sql security definer set search_path='' as $$
 update public.email_communication_preferences p set community_emails=false
 where p.user_id=(select o.user_id from public.email_community_outbox o where o.id=p_id);
 update public.email_community_outbox set status='cancelled' where id=p_id and status='claimed';
$$;
revoke all on function public.suppress_email_community_job(uuid) from public,anon,authenticated;
grant execute on function public.suppress_email_community_job(uuid) to service_role;
