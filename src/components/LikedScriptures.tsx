import { useEffect,useState,type ReactNode } from 'react';
import { BookOpen, BookMarked, ChevronDown } from 'lucide-react';
import { BIBLE_BOOKS,type BibleReadingLocation } from '../lib/bibleBooks';
import { dailyScriptureLocation,fetchReactedDailyScriptures,likeKey,likeLocation,type BibleLike,type ReactedDailyScripture } from '../lib/bibleLikes';
import { fetchDailyVerseReactions,reactToDailyVerse,fetchDailyVerseComments,commentOnDailyVerse,editDailyVerseComment,deleteDailyVerseComment } from '../lib/queries';
import { QuoteReactions,type QuoteReactionState } from './QuoteReactions';

type Entry={kind:'saved';key:string;bookIndex:number;location:BibleReadingLocation;reference:string;text:string;like:BibleLike}|{kind:'daily';key:string;bookIndex:number;location:BibleReadingLocation|null;reference:string;text:string;date:string};
const loadComments=(_:string,date:string)=>fetchDailyVerseComments(date);
export function LikedScriptures({userId,likes,loading,error,onRetry,onNavigate,onUnlike,renderVerse}:{userId:string;likes:BibleLike[];loading:boolean;error:string;onRetry:()=>void;onNavigate:(location:BibleReadingLocation)=>void;onUnlike:(like:BibleLike)=>Promise<void>;renderVerse:(location:BibleReadingLocation)=>ReactNode}) {
  const [daily,setDaily]=useState<ReactedDailyScripture[]>([]);
  const [dailyLoading,setDailyLoading]=useState(true);
  const [dailyError,setDailyError]=useState('');
  const [revision,setRevision]=useState(0);
  const [selectedBook,setSelectedBook]=useState<number|null>(null);
  const [limit,setLimit]=useState(20);
  const [expanded,setExpanded]=useState<string|null>(null);
  const [reactions,setReactions]=useState<Record<string,QuoteReactionState>>({});
  const [pending,setPending]=useState<string|null>(null);
  const [actionError,setActionError]=useState('');
  useEffect(()=>{let active=true;setDailyLoading(true);setDailyError('');void fetchReactedDailyScriptures().then(rows=>{if(active)setDaily(rows)}).catch(()=>{if(active)setDailyError('Daily scripture reactions could not load.')}).finally(()=>{if(active)setDailyLoading(false)});return()=>{active=false}},[userId,revision]);
  const entries:Entry[]=[
    ...likes.map(like=>({kind:'saved' as const,key:'saved:'+likeKey(like.book_index,like.chapter,like.verse),bookIndex:like.book_index,location:likeLocation(like),reference:`${BIBLE_BOOKS[like.book_index]?.name||'Scripture'} ${like.chapter}:${like.verse}`,text:like.verse_text,like})),
    ...daily.map(row=>{const location=dailyScriptureLocation(row.reference);return {kind:'daily' as const,key:'daily:'+row.narrative_date,bookIndex:location?.bookIndex??66,location,reference:row.reference,text:row.verse_text,date:row.narrative_date}})
  ];
  const groups=Array.from(new Set(entries.map(e=>e.bookIndex))).sort((a,b)=>a-b);
  const activeBook=selectedBook!==null&&groups.includes(selectedBook)?selectedBook:groups[0];
  const visible=entries.filter(e=>e.bookIndex===activeBook).sort((a,b)=>(a.location?.chapter??999)-(b.location?.chapter??999)||(a.location?.verse??0)-(b.location?.verse??0)||a.key.localeCompare(b.key)).slice(0,limit);
  const dates=visible.flatMap(e=>e.kind==='daily'?[e.date]:[]).join(',');
  useEffect(()=>{if(!dates)return;let active=true;void fetchDailyVerseReactions(dates.split(','),userId).then(state=>{if(active)setReactions(previous=>({...previous,...state}))}).catch(()=>{if(active)setActionError('Reactions could not load. Retry by switching books.')});return()=>{active=false}},[dates,userId,revision]);
  const react=async(date:string,type:string)=>{
    if(pending)return;setPending(date);setActionError('');
    try{await reactToDailyVerse(date,userId,type);const fresh=await fetchDailyVerseReactions([date],userId);setReactions(previous=>({...previous,...fresh}));if(!Object.values(fresh[date]||{}).some(r=>r.reacted))setDaily(previous=>previous.filter(row=>row.narrative_date!==date));}
    catch(e){setActionError((e as Error).message||'Could not update reaction.');}
    finally{setPending(null)}
  };
  return <section className="space-y-3" aria-label="Liked scriptures">
    <div className="card p-4"><h2 className="flex items-center gap-2 font-display text-lg font-bold text-ink"><BookMarked size={19} className="text-brass"/> Liked scriptures</h2><p className="mt-1 text-xs text-stone">{entries.length} saved verses and reacted daily scriptures</p></div>
    {(loading||dailyLoading)&&<p role="status" className="text-sm text-stone">Loading your scriptures…</p>}
    {(error||dailyError)&&<p role="alert" className="text-sm text-coral">{error||dailyError} <button className="underline" onClick={()=>{onRetry();setRevision(v=>v+1)}}>Retry</button></p>}
    {actionError&&<p role="alert" className="text-sm text-coral">{actionError}</p>}
    {!loading&&!dailyLoading&&!entries.length&&!error&&!dailyError&&<div className="card p-5 text-center"><BookMarked size={28} className="mx-auto mb-2 text-stone"/><p className="font-semibold text-ink">No liked scriptures yet</p><p className="text-xs text-stone">Hold a Bible verse for one second, or react to the Verse of the Day.</p></div>}
    {groups.length>0&&<div className="card p-3"><label className="mb-1 block text-xs font-semibold text-stone" htmlFor="liked-bible-book">Book</label><select id="liked-bible-book" className="input-field w-full" value={activeBook} onChange={e=>{setSelectedBook(Number(e.target.value));setLimit(20);setExpanded(null)}}>{groups.map(index=><option key={index} value={index}>{BIBLE_BOOKS[index]?.name||'Other readings'} ({entries.filter(e=>e.bookIndex===index).length})</option>)}</select></div>}
    {visible.map(entry=><article className="card space-y-2 p-4" key={entry.key}>
      <div className="flex items-center justify-between gap-2"><span className="font-display font-bold text-brass">{entry.reference}</span>{entry.kind==='saved'?<button className="btn-ghost text-xs text-stone" aria-label={`Unlike ${entry.reference}`} onClick={()=>void onUnlike(entry.like).catch(e=>setActionError(e.message))}>Remove highlight</button>:<span className="text-[10px] text-stone">{entry.date}</span>}</div>
      <p className="text-[15px] leading-7 text-ink whitespace-pre-line">{entry.text.replace(/\\n/g,'\n')}</p>
      {entry.kind==='daily'&&<QuoteReactions state={reactions[entry.date]} disabled={pending!==null||!reactions[entry.date]} onReact={type=>react(entry.date,type)} quoteUserId={userId} quoteRecordDate={entry.date} currentUserId={userId} fetchComments={loadComments} loadCommentPreview={false} onComment={(body,mentions)=>commentOnDailyVerse(entry.date,userId,body,null,mentions)} onReply={(body,parent,mentions)=>commentOnDailyVerse(entry.date,userId,body,parent,mentions)} onEditComment={editDailyVerseComment} onDeleteComment={deleteDailyVerseComment} commentsTitle="Scripture comments" commentPlaceholder="Comment on this scripture…" />}
      {entry.location&&<div className="flex flex-wrap gap-2"><button className="btn-secondary text-xs" onClick={()=>onNavigate(entry.location!)}><BookOpen size={14}/> Open in Bible</button>{entry.location.verse!==undefined&&<button className="btn-ghost text-xs" aria-expanded={expanded===entry.key} onClick={()=>setExpanded(expanded===entry.key?null:entry.key)}><ChevronDown size={14}/> {expanded===entry.key?'Close verse interactions':'Verse interactions'}</button>}</div>}
      {expanded===entry.key&&entry.location&&renderVerse(entry.location)}
    </article>)}
    {entries.filter(e=>e.bookIndex===activeBook).length>limit&&<button className="btn-secondary w-full" onClick={()=>setLimit(value=>value+20)}>Show more scriptures</button>}
  </section>;
}
