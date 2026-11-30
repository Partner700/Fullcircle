create or replace function public.open_bible_hidden_cache(p_cache_id uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
 reader_id uuid := auth.uid();
 cache public.bible_hidden_caches%rowtype;
 beneficiary uuid;
 transferred int;
 item_name text;
 message text;
begin
 if reader_id is null then raise exception 'Sign in to open a Bible cache.'; end if;
 select * into cache from public.bible_hidden_caches where id=p_cache_id for update;
 if not found then return 'This cache is unavailable.'; end if;
 if cache.opened_at is not null then
   if cache.opener_id=reader_id then return cache.receipt; end if;
   return 'Another reader already opened this cache.';
 end if;
 update public.bible_hidden_caches set opener_id=reader_id where id=cache.id;
 perform pg_advisory_xact_lock(hashtextextended('full-circle-wallet:'||reader_id::text,0));
 if cache.kind='mine' then
   select least(25,greatest(0,coalesce(sum(amount),0))) into transferred
   from public.denarii_ledger_entries where user_id=reader_id;
   if transferred>0 then
     select p.id into beneficiary from public.profiles p
     where p.id<>reader_id and p.onboarding_completed order by random() limit 1;
   end if;
   if beneficiary is not null then
     insert into public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description) values
       (reader_id,-transferred,'mine_penalty',cache.id::text,'Opened a hidden Bible mine'),
       (beneficiary,transferred,'mine_reward',cache.id::text,'Received Denarii from a hidden Bible mine');
     message:=format('Mine! %sD went from your balance to another randomly chosen player.',transferred);
   else
     message:='Mine! No Denarii were transferred.';
   end if;
 elsif cache.kind='relic' then
   select name into item_name from public.relic_types where id=cache.relic_id and is_active;
   if not found then raise exception 'This relic is temporarily unavailable.'; end if;
   insert into public.relic_inventory(user_id,relic_type_id,quantity,source_description)
     values(reader_id,cache.relic_id,1,'Hidden Bible cache')
     on conflict(user_id,relic_type_id) do update set quantity=public.relic_inventory.quantity+1;
   message:='You found a relic: '||item_name||'. It is now in your inventory.';
 else
   insert into public.denarii_ledger_entries(user_id,amount,source_type,source_reference,description)
     values(reader_id,100,'verse_quest',cache.id::text,'Hidden Bible cache reward');
   message:='You found 100D! It has been added to your balance.';
 end if;
 update public.bible_hidden_caches set opener_id=reader_id,recipient_id=beneficiary,receipt=message,opened_at=clock_timestamp()
 where id=cache.id;
 return message;
end $$;

CREATE OR REPLACE FUNCTION public.enforce_owned_subscription_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  owner_id uuid := nullif(coalesce(to_jsonb(NEW)->>'user_id',to_jsonb(NEW)->>'sender_id'),'')::uuid;
BEGIN
  IF auth.uid() IS NULL OR auth.role()='service_role' OR owner_id IS DISTINCT FROM auth.uid()
     OR public.has_current_subscription_access(owner_id) THEN RETURN NEW; END IF;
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
$function$
;
