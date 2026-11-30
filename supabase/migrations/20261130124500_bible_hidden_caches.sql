-- First-finder Bible caches. Only book lengths are public; placement and outcome stay on the server.
create table public.bible_hidden_caches (
 id uuid primary key default gen_random_uuid(),
 reference text not null unique,
 kind text not null check (kind in ('mine','denarii','relic')),
 relic_id uuid references public.relic_types(id),
 opener_id uuid references public.profiles(id) on delete set null,
 recipient_id uuid references public.profiles(id) on delete set null,
 receipt text,
 opened_at timestamptz,
 check ((kind='relic') = (relic_id is not null))
);
alter table public.bible_hidden_caches enable row level security;
revoke all on public.bible_hidden_caches from public, anon, authenticated;

-- Sample one verse in every chapter before taking a second verse from any chapter.
with books(book,sizes) as (values
    ('Genesis', array[31,25,24,26,32,22,24,22,29,32,32,20,18,24,21,16,27,33,38,18,34,24,20,67,34,35,46,22,35,43,55,32,20,31,29,43,36,30,23,23,57,38,34,34,28,34,31,22,33,26]),
    ('Exodus', array[22,25,22,31,23,30,25,32,35,29,10,51,22,31,27,36,16,27,25,26,36,31,33,18,40,37,21,43,46,38,18,35,23,35,35,38,29,31,43,38]),
    ('Leviticus', array[17,16,17,35,19,30,38,36,24,20,47,8,59,57,33,34,16,30,37,27,24,33,44,23,55,46,34]),
    ('Numbers', array[54,34,51,49,31,27,89,26,23,36,35,16,33,45,41,50,13,32,22,29,35,41,30,25,18,65,23,31,40,16,54,42,56,29,34,13]),
    ('Deuteronomy', array[46,37,29,49,33,25,26,20,29,22,32,32,18,29,23,22,20,22,21,20,23,30,25,22,19,19,26,68,29,20,30,52,29,12]),
    ('Joshua', array[18,24,17,24,15,27,26,35,27,43,23,24,33,15,63,10,18,28,51,9,45,34,16,33]),
    ('Judges', array[36,23,31,24,31,40,25,35,57,18,40,15,25,20,20,31,13,31,30,48,25]),
    ('Ruth', array[22,23,18,22]),
    ('1 Samuel', array[28,36,21,22,12,21,17,22,27,27,15,25,23,52,35,23,58,30,24,42,15,23,29,22,44,25,12,25,11,31,13]),
    ('2 Samuel', array[27,32,39,12,25,23,29,18,13,19,27,31,39,33,37,23,29,33,43,26,22,51,39,25]),
    ('1 Kings', array[53,46,28,34,18,38,51,66,28,29,43,33,34,31,34,34,24,46,21,43,29,53]),
    ('2 Kings', array[18,25,27,44,27,33,20,29,37,36,21,21,25,29,38,20,41,37,37,21,26,20,37,20,30]),
    ('1 Chronicles', array[54,55,24,43,26,81,40,40,44,14,47,40,14,17,29,43,27,17,19,8,30,19,32,31,31,32,34,21,30]),
    ('2 Chronicles', array[17,18,17,22,14,42,22,18,31,19,23,16,22,15,19,14,19,34,11,37,20,12,21,27,28,23,9,27,36,27,21,33,25,33,27,23]),
    ('Ezra', array[11,70,13,24,17,22,28,36,15,44]),
    ('Nehemiah', array[11,20,32,23,19,19,73,18,38,39,36,47,31]),
    ('Esther', array[22,23,15,17,14,14,10,17,32,3]),
    ('Job', array[22,13,26,21,27,30,21,22,35,22,20,25,28,22,35,22,16,21,29,29,34,30,17,25,6,14,23,28,25,31,40,22,33,37,16,33,24,41,30,24,34,17]),
    ('Psalms', array[6,12,8,8,12,10,17,9,20,18,7,8,6,7,5,11,15,50,14,9,13,31,6,10,22,12,14,9,11,12,24,11,22,22,28,12,40,22,13,17,13,11,5,26,17,11,9,14,20,23,19,9,6,7,23,13,11,11,17,12,8,12,11,10,13,20,7,35,36,5,24,20,28,23,10,12,20,72,13,19,16,8,18,12,13,17,7,18,52,17,16,15,5,23,11,13,12,9,9,5,8,28,22,35,45,48,43,13,31,7,10,10,9,8,18,19,2,29,176,7,8,9,4,8,5,6,5,6,8,8,3,18,3,3,21,26,9,8,24,13,10,7,12,15,21,10,20,14,9,6]),
    ('Proverbs', array[33,22,35,27,23,35,27,36,18,32,31,28,25,35,33,33,28,24,29,30,31,29,35,34,28,28,27,28,27,33,31]),
    ('Ecclesiastes', array[18,26,22,16,20,12,29,17,18,20,10,14]),
    ('Song of Solomon', array[17,17,11,16,16,13,13,14]),
    ('Isaiah', array[31,22,26,6,30,13,25,22,21,34,16,6,22,32,9,14,14,7,25,6,17,25,18,23,12,21,13,29,24,33,9,20,24,17,10,22,38,22,8,31,29,25,28,28,25,13,15,22,26,11,23,15,12,17,13,12,21,14,21,22,11,12,19,12,25,24]),
    ('Jeremiah', array[19,37,25,31,31,30,34,22,26,25,23,17,27,22,21,21,27,23,15,18,14,30,40,10,38,24,22,17,32,24,40,44,26,22,19,32,21,28,18,16,18,22,13,30,5,28,7,47,39,46,64,34]),
    ('Lamentations', array[22,22,66,22,22]),
    ('Ezekiel', array[28,10,27,17,17,14,27,18,11,22,25,28,23,23,8,63,24,32,14,49,32,31,49,27,17,21,36,26,21,26,18,32,33,31,15,38,28,23,29,49,26,20,27,31,25,24,23,35]),
    ('Daniel', array[21,49,30,37,31,28,28,27,27,21,45,13]),
    ('Hosea', array[11,23,5,19,15,11,16,14,17,15,12,14,16,9]),
    ('Joel', array[20,32,21]),
    ('Amos', array[15,16,15,13,27,14,17,14,15]),
    ('Obadiah', array[21]),
    ('Jonah', array[17,10,10,11]),
    ('Micah', array[16,13,12,13,15,16,20]),
    ('Nahum', array[15,13,19]),
    ('Habakkuk', array[17,20,19]),
    ('Zephaniah', array[18,15,20]),
    ('Haggai', array[15,23]),
    ('Zechariah', array[21,13,10,14,11,15,14,23,17,12,17,14,9,21]),
    ('Malachi', array[14,17,18,6]),
    ('Matthew', array[25,23,17,25,48,34,29,34,38,42,30,50,58,36,39,28,27,35,30,34,46,46,39,51,46,75,66,20]),
    ('Mark', array[45,28,35,41,43,56,37,38,50,52,33,44,37,72,47,20]),
    ('Luke', array[80,52,38,44,39,49,50,56,62,42,54,59,35,35,32,31,37,43,48,47,38,71,56,53]),
    ('John', array[51,25,36,54,47,71,53,59,41,42,57,50,38,31,27,33,26,40,42,31,25]),
    ('Acts', array[26,47,26,37,42,15,60,40,43,48,30,25,52,28,41,40,34,28,41,38,40,30,35,27,27,32,44,31]),
    ('Romans', array[32,29,31,25,21,23,25,39,33,21,36,21,14,23,33,27]),
    ('1 Corinthians', array[31,16,23,21,13,20,40,13,27,33,34,31,13,40,58,24]),
    ('2 Corinthians', array[24,17,18,18,21,18,16,24,15,18,33,21,14]),
    ('Galatians', array[24,21,29,31,26,18]),
    ('Ephesians', array[23,22,21,32,33,24]),
    ('Philippians', array[30,30,21,23]),
    ('Colossians', array[29,23,25,18]),
    ('1 Thessalonians', array[10,20,13,18,28]),
    ('2 Thessalonians', array[12,17,18]),
    ('1 Timothy', array[20,15,16,16,25,21]),
    ('2 Timothy', array[18,26,17,22]),
    ('Titus', array[16,15,15]),
    ('Philemon', array[25]),
    ('Hebrews', array[14,18,19,16,14,20,28,13,28,39,40,29,25]),
    ('James', array[27,26,18,17,20]),
    ('1 Peter', array[25,25,22,19,14]),
    ('2 Peter', array[21,22,18]),
    ('1 John', array[10,29,24,21,21]),
    ('2 John', array[13]),
    ('3 John', array[14]),
    ('Jude', array[25]),
    ('Revelation', array[20,29,22,11,14,17,17,13,21,11,19,17,18,20,8,21,18,24,21,15,27,21])
), verses as (
 select book,chapter,book||' '||chapter||':'||verse as ref
 from books cross join lateral generate_subscripts(sizes,1) chapter
 cross join lateral generate_series(1,sizes[chapter]) verse
), ranked as (
 select ref, row_number() over(partition by book,chapter order by random()) as position
 from verses where not exists (select 1 from public.quarterly_verse_quests q where q.reference=ref)
), picked as materialized (
 select ref from ranked order by position,random() limit 1800
), shuffled as (
 select ref,row_number() over(order by random()) n from picked
), relics as (
 select array_agg(id order by slug) ids from public.relic_types where is_active and slug in
 ('shield-of-faith','boomerang','freeze-timer','skip','reveal-reference','sword-goliath')
)
insert into public.bible_hidden_caches(reference,kind,relic_id)
select ref,case when n<=1200 then 'mine' when n<=1600 then 'relic' else 'denarii' end,
 case when n between 1201 and 1600 then ids[1+((n-1201)%cardinality(ids))::int] end
from shuffled cross join relics;

-- Keep the existing quiz API intact for older app versions.
create function public.get_bible_discoveries(p_references text[])
returns table(id uuid,reference text,question text,choices jsonb,prize_label text,attempted boolean,is_cache boolean)
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or cardinality(p_references) not between 1 and 180 then return; end if;
 return query
 with quizzes as materialized (select * from public.get_quarterly_verse_quests(p_references))
 select q.id,q.reference,q.question,q.choices,q.prize_label,q.attempted,false from quizzes q
 union all
 select c.id,c.reference,''::text,'[]'::jsonb,''::text,false,true from public.bible_hidden_caches c
 where c.opened_at is null and c.reference=any(p_references)
 and not exists(select 1 from quizzes q where q.reference=c.reference);
end $$;

create function public.open_bible_hidden_cache(p_cache_id uuid)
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
revoke all on function public.get_bible_discoveries(text[]),public.open_bible_hidden_cache(uuid) from public,anon;
grant execute on function public.get_bible_discoveries(text[]),public.open_bible_hidden_cache(uuid) to authenticated;
