create table public.bible_verse_likes (
 user_id uuid not null references public.profiles(id) on delete cascade,
 book_index smallint not null check(book_index between 0 and 65),
 chapter smallint not null check(chapter between 1 and 150),
 verse smallint not null check(verse between 1 and 176),
 verse_text text not null check(char_length(verse_text) between 1 and 5000),
 edition text not null check(char_length(edition) between 1 and 32),
 created_at timestamptz not null default now(),
 primary key(user_id,book_index,chapter,verse)
);
alter table public.bible_verse_likes enable row level security;
revoke all on public.bible_verse_likes from public,anon,authenticated;
grant select,insert,delete on public.bible_verse_likes to authenticated;
create policy bible_likes_read_own on public.bible_verse_likes for select to authenticated using ((select auth.uid())=user_id);
create policy bible_likes_insert_own on public.bible_verse_likes for insert to authenticated with check ((select auth.uid())=user_id);
create policy bible_likes_delete_own on public.bible_verse_likes for delete to authenticated using ((select auth.uid())=user_id);
create or replace function public.get_my_reacted_daily_scriptures()
returns table(narrative_date date,reference text,verse_text text)
language sql stable security invoker set search_path=''
as $$
  select n.narrative_date,coalesce(
    (select v->>'reference' from jsonb_array_elements(case when jsonb_typeof(n.highlighted_verses)='array' then n.highlighted_verses else '[]'::jsonb end) v
      where regexp_replace(lower(replace(v->>'text',chr(92)||'n',' ')),'[^[:alnum:]]','','g')=norm.text_key limit 1),
    (select v->>'reference' from public.daily_narratives prev cross join lateral jsonb_array_elements(case when jsonb_typeof(prev.highlighted_verses)='array' then prev.highlighted_verses else '[]'::jsonb end) v
      where n.scripture_reference='Sunday Scripture Highlights' and prev.narrative_date between n.narrative_date-7 and n.narrative_date-1
      and regexp_replace(lower(replace(v->>'text',chr(92)||'n',' ')),'[^[:alnum:]]','','g')=norm.text_key order by prev.narrative_date desc limit 1),
    case when n.narrative_date='2026-07-27' and n.verse_of_day like 'For I am not ashamed of the Good News of Christ%' then 'Romans 1:16'
    when n.narrative_date='2026-07-29' and n.verse_of_day='Let brotherly love continue.' then 'Hebrews 13:1'
    when n.narrative_date='2026-08-14' and n.verse_of_day='Be on your guard; stand firm in the faith; be courageous; be strong.' then '1 Corinthians 16:13'
    when n.narrative_date='2026-09-15' and n.verse_of_day like '%Whoever slanders his neighbor secretly%' then 'Psalms 101:5'
    when n.narrative_date='2026-11-13' and n.verse_of_day like 'One man of you shall chase a thousand%' then 'Joshua 23:10'
    when n.narrative_date='2026-11-18' and n.verse_of_day like 'They were left to test Israel by them%' then 'Judges 3:4'
    when n.narrative_date='2026-11-27' and n.verse_of_day like 'The children of Israel said to Yahweh%' then 'Judges 10:15-16'
    when n.narrative_date='2026-12-01' and n.verse_of_day like 'The children of Israel again did that which was evil%forty years.' then 'Judges 13:1'
    end,n.scripture_reference),n.verse_of_day
  from public.daily_narratives n
  cross join lateral (select regexp_replace(lower(replace(n.verse_of_day,chr(92)||'n',' ')),'[^[:alnum:]]','','g') text_key) norm
  where (select auth.uid()) is not null and nullif(trim(n.verse_of_day),'') is not null
    and exists(select 1 from public.daily_verse_reactions r where r.narrative_date=n.narrative_date and r.reactor_user_id=(select auth.uid()))
  order by n.narrative_date desc;
$$;
revoke all on function public.get_my_reacted_daily_scriptures() from public,anon;
grant execute on function public.get_my_reacted_daily_scriptures() to authenticated;
