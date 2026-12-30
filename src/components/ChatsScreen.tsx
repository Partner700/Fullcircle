import { CHAT_READ_EVENT, type ChatReadDetail } from '../lib/messageOpenState';
import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, MessageCircle, Tent as TentIcon, Loader2, Search, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useSubscriptionAccess } from '../context/SubscriptionAccessContext';
import { fetchCampMentionCandidates, fetchPanelImageSettings, markNotificationRead, type CampMentionCandidate } from '../lib/queries';
import { searchChatPeople } from '../lib/chatPeopleSearch';
import { useAppBackLayer } from '../hooks/useAppBackLayer';
import { type Profile, type UserNotification, type PanelImageSetting } from '../lib/types';
import { storeScriptureTarget, scriptureTargetFromMetadata } from '../lib/scriptureNavigation';
import { requestAppNavigation } from '../lib/appNavigation';
import { UserAvatar } from './UserAvatar';
import { TentMessenger } from './TentMessenger';
import { PanelImageBackdrop } from './PanelImageBackdrop';

type Row = { id: string; sender_id: string; recipient_id: string; body: string; created_at: string; read_at: string | null; tent_id?: string };
type Peer = Pick<Profile, 'id' | 'display_name' | 'avatar_url'>;
type Conversation = { peer: Peer; tentId?: string; latest?: Row; unread: number };
type Insight = { id: string; narrative_id: string; verse_reference: string; body: string; is_question: boolean };
type Reply = { notification: UserNotification; insight?: Insight; response?: string };
const NOTIFICATION_TYPES = ['tent_message_request','tent_message_request_result','scripture_insight_reply','scripture_insight_mention'];
const PAGE = 100;

function InboxPanelArtwork({ image, reading = false }: { image?: PanelImageSetting; reading?: boolean }) {
  return <PanelImageBackdrop
    image={image}
    opacityOverride={reading ? 58 : Math.max(58, image?.adjustments?.opacity ?? 0)}
    veilClassName={reading ? '' : 'message-space-veil'}
    textGradient={reading}
  />;
}

export function ChatsScreen({ tent, target, onTent, onConversationChange }: {
  tent?: { id: string; name: string; display_name?: string | null; profile_image_url?: string | null } | null;
  target?: Record<string, unknown> | null;
  onTent: () => void;
  onConversationChange: (open: boolean) => void;
}) {
  const { profile } = useAuth();
  const { hasAccess, requireSubscription } = useSubscriptionAccess();
  const [tab, setTab] = useState<'Chats' | 'Requests' | 'Replies'>('Chats');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [directory, setDirectory] = useState<{ viewerId: string; people: CampMentionCandidate[] } | null>(null);
  const [requests, setRequests] = useState<UserNotification[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [resolved,setResolved]=useState<Record<string,string>>({});
  const uid = profile?.id;
  useEffect(() => { setSearchQuery(''); setDirectory(null); }, [uid, hasAccess]);
  const searching = hasAccess && Boolean(searchQuery.trim());
  const availablePeople = hasAccess && directory && directory.viewerId === uid ? directory.people : [];
  const searchResults = searchChatPeople(availablePeople, searchQuery, uid || '');
  const [artwork, setArtwork] = useState<Record<string, PanelImageSetting>>({});
  useEffect(() => {
    let cancelled = false;
    setArtwork({});
    if (uid) void fetchPanelImageSettings(['messages', 'reading']).then(images => {
      if (!cancelled) setArtwork(images);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [uid]);
  const messageArtwork = artwork.messages;
  const readingArtwork = artwork.reading;
  const load = useCallback(async () => {
    if (!uid) return;
    setError('');
    try {
      const notes = supabase.from('user_notifications').select('*').eq('recipient_id', uid).in('notification_type', NOTIFICATION_TYPES).order('created_at', { ascending: false }).limit(limit);
      const [direct, pairs, notifications, candidates] = await Promise.all([
        hasAccess ? supabase.from('direct_messages').select('id,sender_id,recipient_id,body,created_at,read_at').or('sender_id.eq.'+uid+',recipient_id.eq.'+uid).order('created_at', { ascending: false }).limit(limit) : Promise.resolve({data: [],error:null}),
        hasAccess ? supabase.from('tent_messages').select('id,sender_id,recipient_id,body,created_at,read_at,tent_id').or('sender_id.eq.'+uid+',recipient_id.eq.'+uid).order('created_at', { ascending: false }).limit(limit) : Promise.resolve({data: [],error:null}),
        notes, hasAccess ? fetchCampMentionCandidates() : Promise.resolve([]),
      ]);
      if (direct.error || pairs.error || notifications.error) throw direct.error || pairs.error || notifications.error;
      const rows = [...(direct.data || []), ...(pairs.data || [])] as Row[];
      rows.sort((a,b)=>b.created_at.localeCompare(a.created_at));
      setDirectory(hasAccess ? { viewerId: uid, people: candidates } : null);
      const people = new Map(candidates.map(p=>[p.user_id,p]));
      const map = new Map<string,Conversation>();
      rows.forEach(row=>{
        const id = row.sender_id === uid ? row.recipient_id : row.sender_id;
        const key = id+':'+(row.tent_id || '');
        const unread = row.recipient_id === uid && !row.read_at ? 1 : 0;
        const existing = map.get(key);
        if(existing) {existing.unread += unread; return;}
        const p = people.get(id);
        map.set(key,{peer:{id,display_name:p?.display_name || 'Full Circle member',avatar_url:p?.avatar_url || null},tentId:row.tent_id,latest:row,unread});
      });
      setConversations([...map.values()]);
      const items = (notifications.data || []) as UserNotification[];
      setRequests(items.filter(n=>n.notification_type.startsWith('tent_message_request')));
      const replyNotes = items.filter(n=>n.notification_type.startsWith('scripture_insight_'));
      const ids = [...new Set(replyNotes.map(n=>String(n.metadata?.insight_id || '')).filter(Boolean))];
      const commentIds = [...new Set(replyNotes.map(n=>String(n.metadata?.comment_id || '')).filter(Boolean))];
      const [insights, comments] = hasAccess ? await Promise.all([
        ids.length ? supabase.from('scripture_verse_insights').select('id,narrative_id,verse_reference,body,is_question').in('id',ids) : Promise.resolve({data:[]}),
        commentIds.length ? supabase.from('scripture_insight_comments').select('id,body').in('id',commentIds) : Promise.resolve({data:[]}),
      ]) : [{data:[]},{data:[]}];
      const byInsight = new Map((insights.data || []).map(i=>[i.id,i as Insight]));
      const byComment = new Map((comments.data || []).map(c=>[c.id,c.body as string]));
      setReplies(replyNotes.map(n=>({notification:n,insight:byInsight.get(String(n.metadata?.insight_id)),response:byComment.get(String(n.metadata?.comment_id))})));
      setMore((direct.data?.length || 0)>=limit || (pairs.data?.length || 0)>=limit || items.length>=limit);
    } catch { setError('Unable to load chats. Please try again.'); }
    finally { setLoading(false); }
  },[uid,hasAccess,limit]);
  useEffect(() => {
    const read = (event: Event) => {
      const detail = (event as CustomEvent<ChatReadDetail>).detail;
      if (!uid || (detail.userId && detail.userId !== uid)) return;
      const context = detail.context;
      if (context && context.kind !== 'tent_group') setConversations(items => items.map(c => c.peer.id === context.senderId && (c.tentId || '') === (context.kind === 'tent_direct' ? context.tentId : '') ? {...c, unread: 0} : c));
      if (detail.notificationId) {
        setRequests(items => items.map(n => n.id === detail.notificationId ? {...n, read_at: detail.readAt} : n));
        setReplies(items => items.map(r => r.notification.id === detail.notificationId ? {...r, notification: {...r.notification, read_at: detail.readAt}} : r));
      }
      void load();
    };
    window.addEventListener(CHAT_READ_EVENT, read);
    return () => window.removeEventListener(CHAT_READ_EVENT, read);
  }, [uid, load]);
  useEffect(()=>{void load(); if(!uid) return;
    const channel=supabase.channel('chats-inbox-'+uid)
      .on('postgres_changes',{event:'*',schema:'public',table:'user_notifications',filter:'recipient_id=eq.'+uid},()=>void load())
      .on('postgres_changes',{event:'*',schema:'public',table:'direct_messages',filter:'recipient_id=eq.'+uid},()=>void load())
      .on('postgres_changes',{event:'*',schema:'public',table:'tent_messages',filter:'recipient_id=eq.'+uid},()=>void load()).subscribe();
    return ()=>{void supabase.removeChannel(channel);};
  },[uid,load]);
  useEffect(()=>{
    if(!target) return;
    if(target.inbox_tab==='Requests') {setTab('Requests'); return;}
    if(target.inbox_tab==='Replies') {setTab('Replies'); return;}
    const id=typeof target.sender_id==='string'?target.sender_id:typeof target.recipient_id==='string'?target.recipient_id:null;
    if(!id || id===uid || !hasAccess) return;
    let cancelled=false;
    void fetchCampMentionCandidates().then(list=>{
      if(cancelled)return;
      const p=list.find(x=>x.user_id===id);
      if(!p){setError('This resident is not available in your current community.');return;}
      setSelected({peer:{id,display_name:p.display_name,avatar_url:p.avatar_url || null},tentId:typeof target.tent_id==='string'?target.tent_id:undefined,unread:0});
    }).catch(()=>setError('Unable to open this chat.'));
    return ()=>{cancelled=true;};
  },[target,uid,hasAccess]);
  useEffect(()=>{onConversationChange(Boolean(selected));return ()=>onConversationChange(false);},[selected,onConversationChange]);
  // Keep the originating search and inbox tab so Back restores the same list.
  useAppBackLayer(!selected && (Boolean(searchQuery.trim()) || tab !== 'Chats'), () => {
    if (tab !== 'Chats') setTab('Chats');
    else setSearchQuery('');
  });
  const open=(c:Conversation)=>{if(requireSubscription()){setSelected(c);}};
  const openPerson=(person:CampMentionCandidate)=>{
    if(!uid || !hasAccess || person.user_id===uid || directory?.viewerId!==uid) return;
    const existing=conversations.find(c=>c.peer.id===person.user_id && (c.latest?.sender_id===uid || c.latest?.recipient_id===uid));
    const peer={id:person.user_id,display_name:person.display_name,avatar_url:person.avatar_url || null};
    open(existing ? {...existing,peer} : {peer,unread:0});
  };
  const review=async(n:UserNotification,approve:boolean)=>{
    if(busy || !requireSubscription())return;
    setBusy(n.id);setError('');
    try{
      const {data,error}=await supabase.rpc('review_tent_group_action',{p_request_id:n.metadata?.request_id,p_approve:approve});
      if(error)throw error;
      await markNotificationRead(n.id);
      setResolved(old=>({...old,[n.id]:String(data?.status||'Reviewed')}));
      if(data?.status==='approved' && data?.sender_id) requestAppNavigation('chats',{sender_id:data.sender_id,tent_id:data.tent_id});
      await load();
    }catch(e){const message=(e as {message?:string})?.message||'';if(message.includes('already been resolved'))setResolved(old=>({...old,[n.id]:'Already reviewed'}));else setError('Unable to review this request. Please try again.');}finally{setBusy(null);}
  };
  if(selected && uid) return <TentMessenger embedded recipient={selected.peer} senderId={uid} tentId={selected.tentId} onClose={()=>{setSelected(null);void load();}} onMessagesRead={()=>void load()}/>;
  return <section className="space-y-3">
    <div className="grid grid-cols-3 rounded-xl border border-border bg-surface p-1 gap-1">
      {(['Chats','Requests','Replies'] as const).map(t=><button key={t} type="button" onClick={()=>setTab(t)} className={'rounded-lg px-1 py-2 text-xs font-bold '+(tab===t?'bg-brass-soft text-brass':'text-stone')}>{t}{t==='Requests'&&requests.some(n=>!n.read_at)&&<span className="ml-1 text-coral">•</span>}{t==='Replies'&&replies.some(r=>!r.notification.read_at)&&<span className="ml-1 text-coral">•</span>}</button>)}
    </div>
    {error&&<p role="alert" className="text-xs text-coral">{error} <button className="underline" onClick={()=>void load()}>Retry</button></p>}
    {tab==='Chats'&&<div data-artwork-theme={messageArtwork?.url ? 'night' : undefined} className="card relative isolate overflow-hidden">
      <InboxPanelArtwork image={messageArtwork}/>
      {hasAccess&&<div className="relative z-10 border-b border-border p-3">
        <div className="flex items-center gap-2 rounded-xl border border-border bg-surface/90 px-3">
          <Search size={18} className="shrink-0 text-stone" aria-hidden="true"/>
          <input type="search" aria-label="Search people to message" placeholder="Search people" value={searchQuery} onChange={event=>setSearchQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent py-3 text-base text-ink placeholder:text-stone focus:outline-none"/>
          {searchQuery&&<button type="button" onClick={()=>setSearchQuery('')} className="icon-btn h-9 w-9 shrink-0" aria-label="Clear people search"><X size={17}/></button>}
        </div>
      </div>}
      {searching?<div className="relative z-10 divide-y divide-border" aria-live="polite">
        {searchResults.map(person=><div key={person.user_id} className="flex w-full items-center gap-3 p-3">
          <UserAvatar userId={person.user_id} name={person.display_name} avatarUrl={person.avatar_url} showAwardBadge={false} className="h-11 w-11 shrink-0"/>
          <button type="button" onClick={()=>openPerson(person)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-label={`Message ${person.display_name}`}>
            <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-ink">{person.display_name}</strong><span className="block truncate text-xs capitalize text-stone">{person.role}</span></span>
            <MessageCircle size={19} className="shrink-0 text-brass" aria-hidden="true"/>
          </button>
        </div>)}
        {!searchResults.length&&<p className="p-4 text-xs text-stone">{error?'Unable to load people. Try again.':directory?.viewerId!==uid||loading?'Loading people…':'No matching people in your available community.'}</p>}
      </div>:<div className="relative z-10 divide-y divide-border">
      <button type="button" onClick={onTent} className="flex w-full items-center gap-3 p-3 text-left">
        <span className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl bg-brass-soft text-brass">{tent?.profile_image_url?<img className="h-full w-full object-cover" src={tent.profile_image_url} alt=""/>:<TentIcon size={23}/>}</span>
        <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-ink">{tent?.display_name||tent?.name||'My Tent'}</strong><span className="text-xs text-stone">{tent?'Tent group chat':'Find your tent'}</span></span><ChevronRight size={16} className="text-stone"/>
      </button>
      {conversations.map(c=><button key={c.peer.id+':'+(c.tentId||'')} type="button" onClick={()=>open(c)} className="flex w-full items-center gap-3 p-3 text-left">
        <UserAvatar userId={c.peer.id} name={c.peer.display_name} avatarUrl={c.peer.avatar_url} className="h-11 w-11 shrink-0"/>
        <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-ink">{c.peer.display_name}{c.tentId?' · Tent':''}</strong><span className="block truncate text-xs text-stone">{c.latest?.body}</span></span>{c.unread>0&&<span className="rounded-full bg-brass px-2 py-1 text-xs font-bold text-white">{c.unread}</span>}
      </button>)}
      {!hasAccess&&<button className="w-full p-3 text-left text-sm text-brass" onClick={()=>requireSubscription()}>Subscribe to open private chats.</button>}
      {hasAccess&&!loading&&!conversations.length&&<p className="p-4 text-xs text-stone">New conversations will appear here.</p>}
      </div>}
    </div>}
    {tab==='Requests'&&<div className="space-y-2">{requests.map(n=><div key={n.id} data-artwork-theme={messageArtwork?.url ? 'night' : undefined} className="card relative isolate overflow-hidden p-3"><InboxPanelArtwork image={messageArtwork}/><div className="relative z-10"><strong className="text-sm text-ink">{n.title}</strong><p className="mt-1 text-xs text-stone">{n.body}</p>{n.notification_type==='tent_message_request'&&resolved[n.id]?<p className="mt-2 text-xs text-stone capitalize">{resolved[n.id]}</p>:n.notification_type==='tent_message_request'?<div className="mt-3 grid grid-cols-2 gap-2"><button className="btn-secondary text-xs" disabled={!!busy} onClick={()=>void review(n,false)}>Decline</button><button className="btn-primary text-xs" disabled={!!busy} onClick={()=>void review(n,true)}>Accept</button></div>:n.metadata?.approved===true?<button className="btn-secondary mt-2 text-xs" onClick={()=>requestAppNavigation('chats',n.metadata)}>Open chat</button>:null}</div></div>)}{!requests.length&&!loading&&<div data-artwork-theme={messageArtwork?.url ? 'night' : undefined} className="card relative isolate overflow-hidden p-4"><InboxPanelArtwork image={messageArtwork}/><p className="relative z-10 text-sm text-stone">No message requests.</p></div>}</div>}
    {tab==='Replies'&&<div className="space-y-2">{replies.map(({notification:n,insight,response})=><button key={n.id} type="button" data-artwork-theme={readingArtwork?.url ? 'night' : undefined} className="card relative isolate block w-full overflow-hidden p-3 text-left" onClick={()=>{if(!requireSubscription())return;const metadata={...n.metadata,insight_id:insight?.id||n.metadata?.insight_id,narrative_id:insight?.narrative_id||n.metadata?.narrative_id,verse_reference:insight?.verse_reference||n.metadata?.verse_reference,notification_id:n.id};const target=scriptureTargetFromMetadata(metadata);if(!target?.insightId&&!target?.commentId){setError('The original discussion is no longer available.');return;}storeScriptureTarget(target);requestAppNavigation('narrative',metadata);}}>
      <InboxPanelArtwork image={readingArtwork} reading/>
      <div className="relative z-10"><div className="flex items-center gap-2"><MessageCircle size={16} className="text-brass"/><strong className="text-sm text-ink">{insight?.is_question?'Reply to your question':'Scripture reply'}</strong>{!n.read_at&&<span className="h-2 w-2 rounded-full bg-coral"/>}</div><blockquote className="my-2 border-l-2 border-brass pl-2 text-xs text-stone"><strong>{insight?.verse_reference||String(n.metadata?.verse_reference||'Original scripture discussion')}</strong>{insight?.body&&<p className="line-clamp-3">{insight.body}</p>}</blockquote><p className="text-xs text-ink">{response||n.body}</p><span className="mt-2 block text-xs text-brass">Open discussion</span></div>
    </button>)}{!replies.length&&!loading&&<div data-artwork-theme={readingArtwork?.url ? 'night' : undefined} className="card relative isolate overflow-hidden p-4"><InboxPanelArtwork image={readingArtwork} reading/><p className="relative z-10 text-sm text-stone">Replies to your insights and questions will appear here.</p></div>}</div>}
    {loading&&<Loader2 className="mx-auto animate-spin text-brass" size={20}/>}
    {more&&<button type="button" className="btn-secondary w-full text-xs" onClick={()=>setLimit(n=>n+PAGE)}>Load earlier</button>}
  </section>;
}
