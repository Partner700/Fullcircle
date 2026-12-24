-- Staged consent-based notification outbox; no scheduler or sending enabled.
create table public.email_communication_preferences (
 user_id uuid primary key references auth.users(id) on delete cascade,
 reward_emails boolean not null default false,
 community_emails boolean not null default false
);
alter table public.email_communication_preferences enable row level security;
revoke all on public.email_communication_preferences from anon, authenticated;
grant select, insert, update on public.email_communication_preferences to authenticated;
create policy "Own email preference select" on public.email_communication_preferences for select to authenticated using ((select auth.uid()) = user_id);
create policy "Own email preference insert" on public.email_communication_preferences for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Own email preference update" on public.email_communication_preferences for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create table public.email_reward_outbox (
 id uuid primary key default gen_random_uuid(),
 notification_id uuid not null unique references public.user_notifications(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check (kind in ('award','bonus')),
 status text not null default 'pending' check (status in ('pending','claimed','sent','review','cancelled')),
 created_at timestamptz not null default now(),
 claimed_at timestamptz,
 sent_at timestamptz,
 provider_message_id text
);
alter table public.email_reward_outbox enable row level security;
revoke all on public.email_reward_outbox from anon, authenticated, public;
grant select, update on public.email_reward_outbox to service_role;
create index email_reward_outbox_pending_idx on public.email_reward_outbox (created_at) where status='pending';

create or replace function public.enqueue_email_reward() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.notification_type in ('award','reward','relic_reward') and exists (
  select 1 from public.email_communication_preferences p where p.user_id=new.recipient_id and p.reward_emails
 ) then
  insert into public.email_reward_outbox(notification_id,user_id,kind)
  values(new.id,new.recipient_id,case when new.notification_type='award' then 'award' else 'bonus' end)
  on conflict(notification_id) do nothing;
 end if;
 return new;
exception when others then
 -- Never block an in-app notification because an optional email queue fails.
 raise warning 'Email reward enqueue failed (SQLSTATE %)', SQLSTATE;
 return new;
end;
$$;
revoke all on function public.enqueue_email_reward() from public,anon,authenticated;
create trigger enqueue_email_reward_after_insert after insert on public.user_notifications
for each row execute function public.enqueue_email_reward();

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
   join auth.users u on u.id=o.user_id and u.email_confirmed_at is not null and u.email is not null
   join public.profiles p on p.id=o.user_id
   join pg_catalog.pg_timezone_names tz on tz.name=p.timezone
   where o.status='pending' and extract(hour from now() at time zone tz.name) between 8 and 19
   order by o.created_at
   limit greatest(0,least(20,coalesce(batch_size,10),
    200-(select count(*)::int from public.email_reward_outbox x where x.claimed_at > now()-interval '24 hours')))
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

-- Dedicated HMAC request authentication: no service-role key or Brevo key is sent by pg_net.
create table public.email_worker_requests (
 nonce uuid primary key,
 used_at timestamptz not null default now()
);
alter table public.email_worker_requests enable row level security;
revoke all on public.email_worker_requests from anon, authenticated, public;
create table public.email_worker_verifications (
 run_kind text primary key check(run_kind in ('health','test')),
 status text not null check(status in ('running','passed','failed','review')),
 updated_at timestamptz not null default now(),
 provider_message_id text,
 provider_status integer
);
alter table public.email_worker_verifications enable row level security;
revoke all on public.email_worker_verifications from anon, authenticated, public;
grant select, insert, update on public.email_worker_verifications to service_role;

do $$
begin
 if not exists(select 1 from vault.secrets where name='full_circle_email_worker_hmac') then
  perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'full_circle_email_worker_hmac','Dedicated signing secret for Full Circle email scheduler');
 end if;
end;
$$;

create or replace function public.authenticate_full_circle_email_worker(p_action text, p_epoch bigint, p_nonce uuid, p_signature text)
returns boolean
language plpgsql security definer set search_path='' as $$
declare expected text; accepted uuid;
begin
 if p_action not in ('health','test','dispatch') or p_epoch is null or p_nonce is null or p_signature is null or length(p_signature)<>64 or abs(extract(epoch from clock_timestamp())-p_epoch)>120 then return false; end if;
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
 if p_action not in ('health','test','dispatch') then raise exception 'Invalid email worker action'; end if;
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
