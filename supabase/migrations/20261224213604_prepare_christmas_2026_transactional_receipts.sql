
-- One-time Christmas 2026 transactional receipt outbox. No communications
-- preferences are changed and no jobs are inserted by this migration.
create table if not exists private.fc_christmas_2026_email_receipts (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null unique references private.fc_christmas_2026_premium_grants(user_id) on delete cascade,
 status text not null default 'pending' check(status in ('pending','claimed','accepted','suppressed','review','expired')),
 created_at timestamptz not null default now(),
 claimed_at timestamptz,
 finished_at timestamptz,
 provider_message_id text,
 provider_status integer
);
alter table private.fc_christmas_2026_email_receipts enable row level security;
revoke all on private.fc_christmas_2026_email_receipts from public,anon,authenticated,service_role;
create index if not exists fc_christmas_email_status_idx on private.fc_christmas_2026_email_receipts(status,created_at);

create or replace function public.claim_christmas_2026_receipts(batch_size integer default 5)
returns table(id uuid) language plpgsql security definer set search_path='' as $$
begin
 if coalesce(auth.jwt()->>'role','') <> 'service_role' then raise exception 'Unauthorized' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(21481672);
 update private.fc_christmas_2026_email_receipts o set status='review',finished_at=now()
 where o.status='claimed' and o.claimed_at<now()-interval '15 minutes';
 update private.fc_christmas_2026_email_receipts o set status='expired',finished_at=now()
 where o.status='pending' and now()>=timestamptz '2026-12-28 00:00:00+00';
 update private.fc_christmas_2026_email_receipts o set status='suppressed',finished_at=now()
 where o.status='pending' and (
 exists(select 1 from public.email_communication_preferences ep where ep.user_id=o.user_id and ep.reward_emails is false)
 or not exists(select 1 from auth.users u where u.id=o.user_id and u.email is not null and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
 );
 return query with picked as (
 select o.id from private.fc_christmas_2026_email_receipts o
 join public.profiles p on p.id=o.user_id
 left join public.email_activity ea on ea.user_id=o.user_id
 join pg_catalog.pg_timezone_names t on t.name=coalesce(ea.device_timezone,p.timezone)
 where o.status='pending' and extract(hour from now() at time zone t.name) between 8 and 19
 order by o.created_at,o.id
 limit greatest(0,least(5,coalesce(batch_size,5),
  200-(select count(*)::int from public.email_reward_outbox x where x.claimed_at>now()-interval '24 hours')-(select count(*)::int from public.email_community_outbox x where x.claimed_at>now()-interval '24 hours')-(select count(*)::int from private.fc_christmas_2026_email_receipts x where x.claimed_at>now()-interval '24 hours')))
 for update of o skip locked
 )
 update private.fc_christmas_2026_email_receipts o set status='claimed',claimed_at=now()
 from picked where o.id=picked.id returning o.id;
end $$;

create or replace function public.christmas_2026_receipt_recipient(p_id uuid)
returns table(id uuid,email text,display_name text,language text,first_units integer,premium_units integer,relic_types integer,premium_until text,december_freezers boolean)
language sql stable security definer set search_path='' as $$
 select o.id,u.email::text,left(coalesce(nullif(btrim(p.display_name),''),'Resident'),100),
 case when lower(coalesce(p.language_code,'')) like 'fr%' then 'fr' else 'en' end,
 coalesce(a.relic_units,0),b.relic_units,b.relic_count,
 to_char(b.period_end at time zone t.name,'YYYY-MM-DD'),
 exists(select 1 from private.fc_premium_freezer_grants f where f.user_id=o.user_id and f.grant_month=date '2026-12-01' and f.granted_at>=b.granted_at)
 from private.fc_christmas_2026_email_receipts o
 join private.fc_christmas_2026_premium_grants b on b.user_id=o.user_id
 left join private.fc_christmas_2026_grants a on a.user_id=o.user_id
 join auth.users u on u.id=o.user_id and u.email is not null and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
 join public.profiles p on p.id=o.user_id
 left join public.email_activity ea on ea.user_id=o.user_id
 join pg_catalog.pg_timezone_names t on t.name=coalesce(ea.device_timezone,p.timezone)
 where coalesce(auth.jwt()->>'role','')='service_role' and o.id=p_id and o.status='claimed'
 and now()<timestamptz '2026-12-28 00:00:00+00'
 and extract(hour from now() at time zone t.name) between 8 and 19
 and not exists(select 1 from public.email_communication_preferences ep where ep.user_id=o.user_id and ep.reward_emails is false)
$$;

create or replace function public.finish_christmas_2026_receipt(p_id uuid,p_status text,p_provider_status integer default null,p_provider_message_id text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare changed uuid;
begin
 if coalesce(auth.jwt()->>'role','') <> 'service_role' then raise exception 'Unauthorized' using errcode='42501'; end if;
 if p_status not in ('accepted','review','suppressed') or (p_status='accepted' and (p_provider_message_id is null or p_provider_status not between 200 and 299)) then raise exception 'Invalid receipt status'; end if;
 update private.fc_christmas_2026_email_receipts o set status=p_status,finished_at=now(),provider_status=p_provider_status,provider_message_id=left(p_provider_message_id,500)
 where o.id=p_id and o.status='claimed' returning o.id into changed;
 return changed is not null;
end $$;
revoke all on function public.claim_christmas_2026_receipts(integer) from public,anon,authenticated;
revoke all on function public.christmas_2026_receipt_recipient(uuid) from public,anon,authenticated;
revoke all on function public.finish_christmas_2026_receipt(uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.claim_christmas_2026_receipts(integer) to service_role;
grant execute on function public.christmas_2026_receipt_recipient(uuid) to service_role;
grant execute on function public.finish_christmas_2026_receipt(uuid,text,integer,text) to service_role;
