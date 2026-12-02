import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const user='00000000-0000-4000-8000-000000000001';
const box='00000000-0000-4000-8000-000000000002';
const box2='00000000-0000-4000-8000-000000000003';
try {
  await db.exec(`CREATE SCHEMA private; CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT '${user}'::uuid$$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY);
  CREATE TABLE public.bible_hidden_caches(id uuid PRIMARY KEY,opener_id uuid,opened_at timestamptz,receipt text);
  CREATE TABLE public.daily_narratives(narrative_date date PRIMARY KEY,scripture_reference text);
  CREATE TABLE public.custom_questions(narrative_date date,question_text text,question_type text,options jsonb,correct_answer text,scripture_reference text);
  CREATE FUNCTION public.open_bible_hidden_cache(p_cache_id uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$BEGIN
  UPDATE public.bible_hidden_caches SET opener_id=auth.uid(),opened_at=now(),receipt='You found 100D!' WHERE id=p_cache_id;
  RETURN 'You found 100D!'; END$$;
  INSERT INTO profiles VALUES('${user}');
  INSERT INTO bible_hidden_caches(id) VALUES('${box}'),('${box2}');
  INSERT INTO daily_narratives VALUES(timezone('Africa/Douala',now())::date,'Judges 13');
  INSERT INTO custom_questions VALUES(timezone('Africa/Douala',now())::date,'Who was promised to Manoah?','multiple_choice','["Samson","Gideon","Samuel","David"]','Samson','Judges 13:24');`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261202085000_mystery_box_daily_question.sql',import.meta.url),'utf8'));
  const get=async(id)=>(await db.query('select get_mystery_box_question($1) as result',[id])).rows[0].result;
  const answer=async(id,value)=>(await db.query('select answer_mystery_box_question($1,$2) as result',[id,value])).rows[0].result;
  const legacy=(await db.query('select open_bible_hidden_cache($1) as result',[box])).rows[0].result;
  assert.match(legacy,/Answer the Mystery Box question first/);
  const question=await get(box);
  assert.equal(question.status,'question'); assert.equal(question.reference,'Judges 13:24');
  assert.equal(Object.hasOwn(question,'correct_answer'),false);
  assert.deepEqual(await get(box),question);
  assert.match((await answer(box,'Gideon')).receipt,/Incorrect answer/);
  assert.match((await answer(box,'Samson')).receipt,/Incorrect answer/);
  assert.equal((await db.query('select opened_at from bible_hidden_caches where id=$1',[box])).rows[0].opened_at,null);
  await get(box2);
  assert.match((await answer(box2,'Samson')).receipt,/You found/);
  assert.match((await answer(box2,'Samson')).receipt,/You found/);
  assert.equal((await db.query('select count(*)::int n from bible_hidden_caches where opened_at is not null')).rows[0].n,1);
  console.log('Mystery Box daily question gate, wrong answer, correct settlement and idempotent receipt passed.');
} finally {await db.close();}
