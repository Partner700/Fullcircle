import { supabase } from './supabase';
import { BIBLE_BOOKS, parseBibleReadingReference, type BibleReadingLocation } from './bibleBooks';

export type BibleLike = { book_index:number;chapter:number;verse:number;verse_text:string;edition:string;created_at:string };
export type ReactedDailyScripture = { narrative_date:string;reference:string;verse_text:string };
export const BIBLE_LIKES_CHANGED='full-circle-bible-likes-changed';
export const likeKey=(bookIndex:number,chapter:number,verse:number)=>[bookIndex,chapter,verse].join(':');
export const likeLocation=(like:BibleLike):BibleReadingLocation=>({bookIndex:like.book_index,chapter:like.chapter,verse:like.verse});
export function dailyScriptureLocation(reference:string) {
  return parseBibleReadingReference(reference.replace(/^([1-3])\s*Sam\b/i,'$1 Samuel').replace(/([A-Za-z])(\d)/,'$1 $2'));
}
export async function fetchBibleLikes(userId:string):Promise<BibleLike[]> {
  const all:BibleLike[]=[];
  for(let start=0;;start+=500){
    const {data,error}=await supabase.from('bible_verse_likes').select('book_index,chapter,verse,verse_text,edition,created_at').eq('user_id',userId).order('book_index').order('chapter').order('verse').range(start,start+499);
    if(error)throw error;
    all.push(...(data||[]));
    if(!data||data.length<500)return all;
  }
}
export async function setBibleVerseLike(userId:string, location:BibleReadingLocation, verseText:string, edition:string, liked:boolean) {
  if(location.verse===undefined||!BIBLE_BOOKS[location.bookIndex])throw new Error('Invalid verse.');
  const row={user_id:userId,book_index:location.bookIndex,chapter:location.chapter,verse:location.verse};
  const result=liked
    ?await supabase.from('bible_verse_likes').insert({...row,verse_text:verseText,edition})
    :await supabase.from('bible_verse_likes').delete().eq('user_id',userId).eq('book_index',row.book_index).eq('chapter',row.chapter).eq('verse',row.verse);
  if(result.error && !(liked&&result.error.code==='23505'))throw result.error;
  window.dispatchEvent(new Event(BIBLE_LIKES_CHANGED));
}
export async function fetchReactedDailyScriptures():Promise<ReactedDailyScripture[]> {
  const {data,error}=await supabase.rpc('get_my_reacted_daily_scriptures');
  if(error)throw error;
  return data||[];
}
