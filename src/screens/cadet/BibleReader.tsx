import { isAppBackEdge } from '../../lib/appBackNavigation';
import { useAppBackLayer } from '../../hooks/useAppBackLayer';
import { useVerseLongPress } from '../../lib/useVerseLongPress';
import { useReactedScriptureKeys } from '../../lib/useReactedScriptureKeys';
import { LikedScriptures } from '../../components/LikedScriptures';
import { BIBLE_LIKES_CHANGED,fetchBibleLikes,likeKey,likeLocation,setBibleVerseLike,type BibleLike } from '../../lib/bibleLikes';
import { ScriptureBookmark, type ReadingOrigin } from '../../components/ScriptureBookmark';
import { useEffect, useLayoutEffect, useRef, useState, type TouchEvent } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, HelpCircle, Heart, Lightbulb, MessageCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSubscriptionAccess } from '../../context/SubscriptionAccessContext';
import { CommentMentionPicker } from '../../components/CommentMentionPicker';
import { selectedMentionIds, type SelectedMention } from '../../lib/commentInteractions';
import { AppSelect } from '../../components/AppSelect';
import { PanelImageBackdrop } from '../../components/PanelImageBackdrop';
import { ScriptureQuestionComposer, type ScriptureQuestionTarget } from '../../components/ScriptureQuestion';
import { BIBLE_BOOKS, validBibleReadingLocation, type BibleReadingLocation } from '../../lib/bibleBooks';
import { readBibleReadingLocation, saveBibleReadingLocation } from '../../lib/bibleReadingLocation';
import { useScriptureVerseMarks, SCRIPTURE_QUESTION_RESOLVED_EVENT } from '../../lib/useScriptureVerseMarks';
import { fetchEditionChapter, readScriptureEdition, saveScriptureEdition, SCRIPTURE_EDITIONS } from '../../lib/scriptureEditions';
import { useReadingPosition } from '../../lib/useReadingPosition';
import { addVerseInsightComment, deleteVerseInsightComment, fetchPanelImageSetting, fetchVerseInsights, toggleVerseInsightReaction } from '../../lib/queries';
import { supabase } from '../../lib/supabase';
import { InstructorVerseExtras, useInstructorVerseExtras } from '../../components/InstructorVerseExtras';
import { ChapterDiscoveryPanel } from '../../components/ChapterDiscoveryPanel';
import { ChapterSummary, ReadingContext, VerseThreads, useScriptureThreads } from '../../components/ScriptureConnections';
import { chapterDiscoveryFacts } from '../../lib/chapterDiscoveryFacts';
import type { PanelImageSetting } from '../../lib/types';

const books = BIBLE_BOOKS.map((book, index) => ({
  value: String(index),
  label: book.name,
  description: index < 39 ? 'Old Testament' : 'New Testament',
}));
const editions = SCRIPTURE_EDITIONS.filter(item => item.value !== 'published');
const reactions = [
  { key: 'heart', Icon: Heart, label: 'Like' },
  { key: 'lightbulb', Icon: Lightbulb, label: 'Thinking about it' },
] as const;

export function BibleReader({ initialLocation, readingOrigin, onReturnToReading, embeddedVerse, onEmbeddedNavigate }: { initialLocation?: BibleReadingLocation | null; readingOrigin?: ReadingOrigin | null; onReturnToReading?: () => void; embeddedVerse?: boolean; onEmbeddedNavigate?: (location:BibleReadingLocation)=>void } = {}) {
  const { profile } = useAuth();
  const { hasPremiumAccess, requirePremiumAccess } = useSubscriptionAccess();
  const [commentMentions,setCommentMentions]=useState<SelectedMention[]>([]);
  const [likedView,setLikedView]=useState(false);
  const [likes,setLikes]=useState<{userId:string;rows:BibleLike[]}|null>(null);
  const [likesLoading,setLikesLoading]=useState(true);
  const [likesError,setLikesError]=useState('');
  const [likeRevision,setLikeRevision]=useState(0);
  const [likePending,setLikePending]=useState<string|null>(null);
  const likePendingRef=useRef(false);
  const myLikes=likes?.userId===profile?.id?likes?.rows||[]:[];
  const likedKeys=new Set(myLikes.map(row=>likeKey(row.book_index,row.chapter,row.verse)));
  const reactedDailyKeys=useReactedScriptureKeys(profile?.id);
  const bindVerseHold=useVerseLongPress();
  useEffect(()=>{if(!profile?.id){setLikesLoading(false);return}let active=true;setLikesLoading(true);setLikesError('');void fetchBibleLikes(profile.id).then(rows=>{if(active)setLikes({userId:profile.id,rows})}).catch(()=>{if(active)setLikesError('Liked scriptures could not load.')}).finally(()=>{if(active)setLikesLoading(false)});return()=>{active=false}},[profile?.id,likeRevision]);
  useEffect(()=>{const changed=()=>setLikeRevision(value=>value+1);window.addEventListener(BIBLE_LIKES_CHANGED,changed);return()=>window.removeEventListener(BIBLE_LIKES_CHANGED,changed)},[]);
  const changeLike=async(location:BibleReadingLocation,verseText:string,edition:string,liked:boolean)=>{
    if(!profile?.id||location.verse===undefined||likePendingRef.current)return;
    const userId=profile.id,key=likeKey(location.bookIndex,location.chapter,location.verse);
    const previous=myLikes.find(row=>likeKey(row.book_index,row.chapter,row.verse)===key);
    const next:BibleLike={book_index:location.bookIndex,chapter:location.chapter,verse:location.verse,verse_text:verseText,edition,created_at:new Date().toISOString()};
    const apply=(row:BibleLike|undefined)=>setLikes(current=>{
      const rows=current?.userId===userId?current.rows:[];
      const remaining=rows.filter(item=>likeKey(item.book_index,item.chapter,item.verse)!==key);
      return {userId,rows:row?[...remaining,row]:remaining};
    });
    likePendingRef.current=true;setLikePending(key);setLikesError('');
    apply(liked?next:undefined);
    try{await setBibleVerseLike(userId,location,verseText,edition,liked);}
    catch(e){apply(previous);setLikesError((e as Error).message||'Could not update liked scripture.');}
    finally{likePendingRef.current=false;setLikePending(null)}
  };
  const [location, setLocation] = useState(() => validBibleReadingLocation(initialLocation) || readBibleReadingLocation(profile?.id));
  const {bookIndex,chapter}=location;
  const [pendingTarget,setPendingTarget]=useState<BibleReadingLocation|null>(()=>validBibleReadingLocation(initialLocation));
  const [threadHighlight,setThreadHighlight]=useState<BibleReadingLocation|null>(null);
  useEffect(()=>{if(!threadHighlight)return;const timer=window.setTimeout(()=>setThreadHighlight(null),5000);return()=>window.clearTimeout(timer);},[threadHighlight]);
  const reader = useRef<HTMLDivElement>(null);
  const swipeStart = useRef<{ identifier: number; x: number; y: number } | null>(null);
  const [edition, setEdition] = useState(() => {
    const stored = readScriptureEdition(profile?.id);
    return stored === 'published' ? 'web' : stored;
  });
  const book = BIBLE_BOOKS[bookIndex];
  const [artwork, setArtwork] = useState<PanelImageSetting | null>(null);
  const [text, setText] = useState<Awaited<ReturnType<typeof fetchEditionChapter>> | null>(null);
  const [textError, setTextError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [insights, setInsights] = useState<Awaited<ReturnType<typeof fetchVerseInsights>>>([]);
  const [insightError, setInsightError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [openVerse, setOpenVerse] = useState<number | null>(null);
  const [question, setQuestion] = useState<ScriptureQuestionTarget | null>(null);
  const [draft, setDraft] = useState('');
  const [replyTarget, setReplyTarget] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const verseMark = useScriptureVerseMarks(profile?.id, text?.verses.map(verse => `${book.name} ${chapter}:${verse.number}`) || []);
  const instructorExtras = useInstructorVerseExtras(text?.verses.map(verse => `${book.name} ${chapter}:${verse.number}`) || []);

  const threadLinks = useScriptureThreads(text?.verses.map(verse => `${book.name} ${chapter}:${verse.number}`) || []);
  const [trail,setTrail]=useState<BibleReadingLocation[]>([]);
  const jumpTo = (next: BibleReadingLocation) => {
    if (next.bookIndex === bookIndex && next.chapter === chapter) { setLocation(next); setPendingTarget(next); return; }
    setLocation(next); setPendingTarget(next); setText(null); setInsights([]); setOpenVerse(null); setInsightError('');
  };
  const navigateConnection = (next: BibleReadingLocation, source?: number) => {
    if(embeddedVerse){onEmbeddedNavigate?.(next);return;}
    const anchor = {bookIndex,chapter,verse:source ?? location.verse};
    if(next.bookIndex===anchor.bookIndex && next.chapter===anchor.chapter && next.verse===anchor.verse) return;
    setTrail(previous=>[...previous,anchor]);
    jumpTo(next);
  };
  const goBack = () => {
    const previous=trail[trail.length-1];
    if(previous){setTrail(current=>current.slice(0,-1));jumpTo(previous);}
    else if(readingOrigin) onReturnToReading?.();
  };
  useAppBackLayer(!embeddedVerse && (likedView || trail.length > 0 || Boolean(readingOrigin && onReturnToReading)), () => {
    if (likedView) setLikedView(false);
    else goBack();
  });
  useReadingPosition(reader,profile?.id,`bible-${book.slug}-${chapter}`,Boolean(text)&&!embeddedVerse&&!likedView,Boolean(pendingTarget),true);
  useEffect(()=>{if(!embeddedVerse)saveBibleReadingLocation(profile?.id,{bookIndex,chapter});},[profile?.id,bookIndex,chapter,embeddedVerse]);
  useLayoutEffect(()=>{
    if(embeddedVerse||likedView||!text||!pendingTarget||pendingTarget.bookIndex!==bookIndex||pendingTarget.chapter!==chapter)return;
    const target=pendingTarget.verse===undefined?null:reader.current?.querySelector<HTMLElement>(`[data-bible-verse="${pendingTarget.verse}"]`);
    if(target){target.scrollIntoView({block:'start',behavior:'instant'});setThreadHighlight({...pendingTarget});}
    else window.scrollTo({top:0,behavior:'instant'});
    setPendingTarget(null);
  },[text,pendingTarget,bookIndex,chapter,embeddedVerse,likedView]);

  useEffect(() => {
    if(embeddedVerse)return;
    let active = true;
    void fetchPanelImageSetting('meditation').then(image => { if (active) setArtwork(image); }).catch(() => {});
    return () => { active = false; };
  }, [embeddedVerse]);
  useEffect(() => {
    const controller = new AbortController();
    setText(null);
    setTextError(false);
    void fetchEditionChapter(edition, book.slug, chapter, controller.signal).then(result => {
      if (!controller.signal.aborted) setText(result);
    }).catch(() => { if (!controller.signal.aborted) setTextError(true); });
    return () => controller.abort();
  }, [edition, book.slug, chapter, retry]);
  useEffect(() => {
    let active = true;
    if (!text?.verses.length) return;
    setInsightError('');
    const references = text.verses.map(verse => `${book.name} ${chapter}:${verse.number}`);
    // Include insights written in Today's Reading as well as directly in the
    // Bible. Reading existing discussions must not depend on subscription.
    void fetchVerseInsights({ book: book.slug, chapter }, profile?.id, references)
      .then(rows => { if (active) setInsights(rows); })
      .catch(() => {
        if (active) setInsightError('Insights could not be loaded. Try again.');
      });
    return () => { active = false; };
  }, [book.slug, book.name, chapter, profile?.id, refresh, text, hasPremiumAccess]);

  useEffect(() => {
    const refreshDiscussion = () => {
      if (document.visibilityState === 'visible') setRefresh(value => value + 1);
    };
    const onResolved = () => setRefresh(value => value + 1);
    window.addEventListener(SCRIPTURE_QUESTION_RESOLVED_EVENT, onResolved);
    window.addEventListener('focus', refreshDiscussion);
    document.addEventListener('visibilitychange', refreshDiscussion);
    window.addEventListener('online', refreshDiscussion);
    return () => {
      window.removeEventListener(SCRIPTURE_QUESTION_RESOLVED_EVENT, onResolved);
      window.removeEventListener('focus', refreshDiscussion);
      document.removeEventListener('visibilitychange', refreshDiscussion);
      window.removeEventListener('online', refreshDiscussion);
    };
  }, []);

  const resetThread = () => {
    setDraft('');
    setReply('');
    setReplyTarget(null);
    setError('');
  };
  const openChapter = (nextBook: number, nextChapter: number) => {
    const next={bookIndex:nextBook,chapter:nextChapter};
    setLocation(next);
    setPendingTarget(next);
    saveBibleReadingLocation(profile?.id,next);
    setText(null);
    setInsights([]);
    setInsightError('');
    setOpenVerse(null);
    resetThread();
  };
  const move = (direction: -1 | 1) => {
    const nextChapter = chapter + direction;
    if (nextChapter >= 1 && nextChapter <= book.chapters) openChapter(bookIndex, nextChapter);
    else {
      const nextBook = bookIndex + direction;
      if (BIBLE_BOOKS[nextBook]) openChapter(nextBook, direction === 1 ? 1 : BIBLE_BOOKS[nextBook].chapters);
    }
  };
  const turnPage = (direction: -1 | 1) => {
    if (direction === -1 && bookIndex === 0 && chapter === 1) return;
    if (direction === 1 && bookIndex === BIBLE_BOOKS.length - 1 && chapter === book.chapters) return;
    move(direction);
    reader.current?.scrollIntoView({ block: 'start' });
  };
  const startSwipe = (event: TouchEvent<HTMLElement>) => {
    swipeStart.current = null;
    if (embeddedVerse||event.touches.length !== 1 || window.getSelection()?.toString()) return;
    if (event.target instanceof Element && event.target.closest('button, a, input, textarea, select, [contenteditable]')) return;
    const touch = event.touches[0];
    if (isAppBackEdge(touch.clientX, window.innerWidth)) return;
    swipeStart.current = { identifier: touch.identifier, x: touch.clientX, y: touch.clientY };
  };
  const finishSwipe = (event: TouchEvent<HTMLElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start || event.touches.length || window.getSelection()?.toString()) return;
    const touch = Array.from(event.changedTouches).find(item => item.identifier === start.identifier);
    if (!touch) return;
    const horizontal = touch.clientX - start.x;
    const vertical = touch.clientY - start.y;
    if (Math.abs(horizontal) >= 64 && Math.abs(horizontal) > Math.abs(vertical) * 1.5) {
      turnPage(horizontal < 0 ? 1 : -1);
    }
  };
  const updateThread = async (action: () => Promise<unknown>, ownInsight = false) => {
    if ((!ownInsight && !requirePremiumAccess()) || busy) return;
    setError('');
    setBusy(true);
    try {
      await action();
      setRefresh(value => value + 1);
    } catch (failure) {
      setError((failure as { message?: string })?.message || 'This change could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const postInsight = (reference: string) => updateThread(async () => {
    if (!profile?.id) return;
    const { error: failure } = await supabase.from('scripture_verse_insights').insert({
      bible_book: book.slug, bible_chapter: chapter, verse_reference: reference,
      user_id: profile.id, body: draft.trim(),
    });
    if (failure) throw failure;
    window.dispatchEvent(new Event(SCRIPTURE_QUESTION_RESOLVED_EVENT));
    setDraft('');
  }, true);
  const ask = (reference: string, verse: number) => {
    if (!requirePremiumAccess()) return;
    setOpenVerse(verse);
    resetThread();
    setQuestion({ reference, chapter: { book: book.slug, chapter } });
  };

  const openFromCollection=(target:BibleReadingLocation)=>{setLikedView(false);jumpTo(target);resetThread();};
  if(!embeddedVerse&&likedView&&profile?.id)return <div className="today-reading-screen mx-auto max-w-3xl space-y-4">
    <div className="card flex items-center justify-between gap-2 p-3"><h1 className="flex items-center gap-2 font-display text-xl font-bold text-peri"><BookOpen size={21}/> Bible</h1><button className="btn-secondary text-xs" onClick={()=>setLikedView(false)}><ChevronLeft size={14}/> Back to Bible</button></div>
    <LikedScriptures key={profile.id} userId={profile.id} likes={myLikes} loading={likesLoading} error={likesError} onRetry={()=>setLikeRevision(v=>v+1)} onNavigate={openFromCollection} onUnlike={row=>changeLike(likeLocation(row),row.verse_text,row.edition,false)} renderVerse={target=><BibleReader key={likeKey(target.bookIndex,target.chapter,target.verse||0)} initialLocation={target} embeddedVerse onEmbeddedNavigate={openFromCollection}/>}/>
  </div>;
  return <div ref={reader} className={embeddedVerse?"space-y-2":"today-reading-screen mx-auto max-w-3xl space-y-4"}>
    {!embeddedVerse&&<><ScriptureBookmark count={trail.length+(readingOrigin?1:0)} onBack={goBack} />
    <section className="card reading-glass-panel relative isolate overflow-hidden border-border p-5"
      data-artwork-theme={artwork?.url ? 'night' : undefined}>
      <PanelImageBackdrop image={artwork} opacityOverride={58} veilClassName="welcome-slide-veil" modeFilter={false} />
      <div className="relative z-10 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="flex items-center gap-2 font-display text-2xl font-bold text-peri"><BookOpen size={24} /> Bible</h1>{profile?.id&&<button className="btn-secondary text-xs" onClick={()=>{setLikedView(true);window.scrollTo({top:0,behavior:'instant'})}}>Liked scriptures</button>}</div>
        <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-3">
          <div className="min-w-0">
            <p className="mb-1 text-xs font-semibold text-stone">Book</p>
            <AppSelect
              ariaLabel="Book"
              value={String(bookIndex)}
              options={books}
              onChange={value => {
                const nextBook = Number(value);
                if (nextBook !== bookIndex) openChapter(nextBook, 1);
              }}
            />
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold text-stone">Chapter</p>
            <AppSelect
              ariaLabel="Chapter"
              buttonClassName="tabular-nums gap-2"
              value={String(chapter)}
              options={Array.from({ length: book.chapters }, (_, index) => {
                const number = String(index + 1);
                return { value: number, label: number };
              })}
              onChange={value => {
                const nextChapter = Number(value);
                if (nextChapter !== chapter) openChapter(bookIndex, nextChapter);
              }}
            />
          </div>
          <div className="col-span-2">
            <p className="mb-1 text-xs font-semibold text-stone">Bible edition</p>
            <AppSelect
              ariaLabel="Bible edition"
              value={edition}
              options={editions}
              onChange={value => {
                if (value === edition) return;
                setText(null);
                setEdition(value);
                saveScriptureEdition(value,profile?.id);
              }}
            />
          </div>
        </div>
      </div>
    </section></>}
    <section className="reading-glass-panel relative isolate overflow-hidden rounded-2xl border p-4 sm:p-6"
      style={{ touchAction: 'pan-y pinch-zoom' }}
      onTouchStart={startSwipe} onTouchEnd={finishSwipe}
      onTouchCancel={() => { swipeStart.current = null; }}>
      <div className="relative z-10">
        {!embeddedVerse&&<><h2 className="mb-1 font-display text-xl font-bold text-peri">{book.name} {chapter}</h2><p className="mb-3 text-xs text-stone">Hold a verse for one second to save or remove its highlight.</p></>}
        {likesError&&<p role="alert" className="mb-2 text-xs text-coral">{likesError} <button className="underline" onClick={()=>setLikeRevision(v=>v+1)}>Retry</button></p>}
        {!embeddedVerse&&<ReadingContext key={`${book.name} ${chapter}`} reference={`${book.name} ${chapter}`} edition={edition} onNavigate={navigateConnection} />}
        {!text && !textError && <p role="status">Loading chapter…</p>}
        {textError && <div role="alert"><p>This chapter could not load.</p><button className="btn-secondary mt-2" onClick={() => setRetry(value => value + 1)}>Try again</button></div>}
        {text?.verses.length ? (() => {
          const discoveries = chapterDiscoveryFacts(book.name, chapter, text.verses, instructorExtras.facts);
          return text.verses.filter(verse=>!embeddedVerse||verse.number===initialLocation?.verse).map(verse => {
          const reference = `${book.name} ${chapter}:${verse.number}`;
          const rows = insights.filter(item => item.verse_reference === reference && (hasPremiumAccess || (item.user_id === profile?.id && !item.is_question)));
          const key=likeKey(bookIndex,chapter,verse.number);
          const saved=likedKeys.has(key);
          const reacted=reactedDailyKeys.has(key)||rows.some(item=>Object.values(item.reactions||{}).some(reaction=>Boolean((reaction as {reacted?:boolean})?.reacted)));
          const personalHighlight = verseMark(reference);
          const verseHighlightClass = personalHighlight === 'question-pending' ? 'verse-highlight-tagged'
            : personalHighlight === 'question-answered' ? 'verse-highlight-answered'
              : personalHighlight === 'insight' ? 'verse-highlight-mine' : '';
          return <article key={verse.number} data-bible-verse={verse.number} data-verse-reference={reference} style={{scrollMarginTop:'calc(var(--app-header-height, 64px) + 12px)', ...(threadHighlight?.bookIndex===bookIndex && threadHighlight?.chapter===chapter && threadHighlight?.verse===verse.number ? {backgroundColor:'rgba(59,130,246,0.22)',boxShadow:'inset 0 0 0 2px #3b82f6'} : {})}} className={`space-y-2 rounded-xl border px-2 py-3 transition-colors duration-300 ${verseHighlightClass || 'border-transparent'}`}>
            <p className={`verse-hold-target text-[15px] leading-8 text-ink ${saved||reacted?'verse-liked-text':''}`} role={profile?.id?'button':undefined} tabIndex={profile?.id?0:undefined} aria-pressed={profile?.id?saved:undefined} aria-label={profile?.id?`${reference}. ${saved?'Saved. Hold to remove highlight.':'Hold to save scripture.'} ${verse.text}`:undefined} {...bindVerseHold(()=>void changeLike({bookIndex,chapter,verse:verse.number},verse.text,edition,!saved),!!profile?.id&&!likePending)}><span className="mr-2 font-bold text-brass">{verse.number}.</span>{verse.text}</p>
            {hasPremiumAccess ? <ChapterDiscoveryPanel facts={discoveries.filter(fact => fact.reference === reference)} /> : discoveries.some(fact=>fact.reference===reference) && <button type="button" className="btn-ghost text-xs" onClick={()=>requirePremiumAccess('Unlock Scripture discoveries')}>Unlock Scripture discoveries</button>}
            <VerseThreads key={reference} reference={reference} links={threadLinks(reference)} onNavigate={next=>navigateConnection(next,verse.number)} />
            {hasPremiumAccess && instructorExtras.facts[reference] && <p className="inline-flex items-center rounded-full border border-sky-500/45 bg-sky-500/10 px-2 py-1 text-[11px] font-bold text-brass">Did You Know? · Open the fact below</p>}
            {(instructorExtras.contexts[reference] || instructorExtras.facts[reference] || instructorExtras.quests[reference]) && (
              <InstructorVerseExtras context={instructorExtras.contexts[reference]}
                fact={hasPremiumAccess ? instructorExtras.facts[reference] : undefined}
                quest={instructorExtras.quests[reference]} onClaimed={instructorExtras.refresh} />
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn-ghost text-xs" aria-expanded={openVerse === verse.number} onClick={() => {
                if (openVerse !== verse.number) setRefresh(value => value + 1);
                setOpenVerse(openVerse === verse.number ? null : verse.number);
                resetThread();
              }}><MessageCircle size={14} /> {`Insights & comments${rows.length ? ` (${rows.length})` : ''}`}</button>
              <button type="button" className="btn-ghost text-xs" aria-label={`Ask a question about ${reference}`} onClick={() => ask(reference, verse.number)}><HelpCircle size={16} /> Ask a question</button>
            </div>
            {openVerse === verse.number && <div className="space-y-3 rounded-xl border border-border bg-surface p-3">
              {insightError && <p role="alert" className="text-xs text-coral">{insightError} <button type="button" className="underline" onClick={() => setRefresh(value => value + 1)}>Retry</button></p>}
              {rows.map(item => <div key={item.id} className="space-y-2 border-b border-border pb-3">
                <p className="text-sm font-semibold">{(Array.isArray(item.profiles) ? item.profiles[0] : item.profiles)?.display_name || 'Reader'}{item.is_question ? ' · Question' : ''}</p>
                <p className="whitespace-pre-wrap text-sm">{item.body}</p>
                <div className="flex flex-wrap gap-1">
                  {reactions.map(({ key, Icon, label }) => <button key={key} type="button" className="btn-ghost text-xs" title={label} aria-label={label}
                    disabled={busy} aria-pressed={item.reactions?.[key]?.reacted ?? false}
                    onClick={() => void updateThread(() => toggleVerseInsightReaction(item.id, key))}>
                    <Icon size={14} fill={item.reactions?.[key]?.reacted ? 'currentColor' : 'none'} /> {item.reactions?.[key]?.count ?? 0}
                  </button>)}
                  <button className="btn-ghost text-xs" aria-label="Ask a question" onClick={() => ask(reference, verse.number)}><HelpCircle size={15} /></button>
                  <button type="button" className="btn-ghost text-xs" onClick={() => { if(!requirePremiumAccess('Comment on scripture insights'))return; setReplyTarget(replyTarget === item.id ? null : item.id); setReply('');setCommentMentions([]); }}>Comment</button>
                </div>
                {item.comments?.map(comment => <div key={comment.id} className="ml-3 border-l border-brass/40 pl-3 text-sm">
                  <p className="font-semibold">{comment.profile?.display_name || 'Reader'}</p><p className="whitespace-pre-wrap">{comment.body}</p>{comment.user_id===profile?.id && <button type="button" className="text-xs text-coral" onClick={()=>{if(window.confirm('Delete your comment? Other replies will remain.'))void updateThread(()=>deleteVerseInsightComment(comment.id),true);}}>Delete</button>}
                </div>)}
                {replyTarget === item.id && <div className="space-y-2">
                  <textarea className="input-field w-full" aria-label="Your comment" value={reply} maxLength={1200} onChange={event => setReply(event.target.value)} />
                  <CommentMentionPicker disabled={busy} onSelect={candidate=>{setCommentMentions(current=>[...current,candidate]);setReply(current=>`${current} @${candidate.display_name} `);}}/>
                  <button className="btn-secondary text-xs" disabled={busy || !reply.trim()} onClick={() => void updateThread(async () => {
                    if (!profile?.id) return;
                    await addVerseInsightComment({ insightId: item.id, userId: profile.id, body: reply, mentionedUserIds: selectedMentionIds(reply,commentMentions) });
                    window.dispatchEvent(new Event(SCRIPTURE_QUESTION_RESOLVED_EVENT));
                    setReply('');
                    setCommentMentions([]);
                    setReplyTarget(null);
                  })}>Send comment</button>
                </div>}
              </div>)}
              {!hasPremiumAccess && <button type="button" className="btn-secondary text-xs" onClick={()=>requirePremiumAccess('Read and participate in camp scripture discussions')}>Unlock camp discussions</button>}
              <textarea className="input-field w-full" aria-label="Your insight" placeholder="Write an insight" maxLength={3000}
                value={draft} onChange={event => setDraft(event.target.value)} />
              <button className="btn-secondary text-xs" disabled={busy || !draft.trim()} onClick={() => void postInsight(reference)}>Post insight</button>
              {error && <p role="alert" className="text-sm text-coral">{error}</p>}
            </div>}
          </article>;
        }); })() : null}
        {!embeddedVerse&&text?.verses.length ? <ChapterSummary reference={`${book.name} ${chapter}`} onNavigate={navigateConnection} /> : null}
        {text?.credit && <p className="mt-4 whitespace-pre-line text-xs text-stone">{text.credit}</p>}
      </div>
    </section>
    {!embeddedVerse&&<nav aria-label="Bible chapters" className="flex justify-between gap-2">
      <button className="btn-secondary" disabled={bookIndex === 0 && chapter === 1} onClick={() => turnPage(-1)}><ChevronLeft size={16} /> Previous chapter</button>
      <button className="btn-secondary" disabled={bookIndex === BIBLE_BOOKS.length - 1 && chapter === book.chapters} onClick={() => turnPage(1)}>Next chapter <ChevronRight size={16} /></button>
    </nav>}
    {question && <ScriptureQuestionComposer target={question} close={() => setQuestion(null)} onPosted={() => setRefresh(value => value + 1)} />}
  </div>;
}
