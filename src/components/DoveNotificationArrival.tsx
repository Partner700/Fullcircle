import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Coins, FileQuestion, Gem, Gift, Loader2, Mail, Sparkles, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchCampMentionCandidates, fetchUserNotifications, markNotificationRead } from '../lib/queries';
import { supabase } from '../lib/supabase';
import type { Profile, UserNotification } from '../lib/types';
import { isArenaScheduledResultArrival, isDoveArrival, isMessageArrival, isQuizArrival, isResourceGrantArrival, isTentActionRequest, isTentMessageAccepted, OPEN_TENT_REQUEST_EVENT } from '../lib/notificationArrival';
import { Dove } from './Dove';
import { TentHouseSymbol } from './TentHouseSymbol';
import { UserAvatar } from './UserAvatar';
import { TentGroupMessenger, TentMessenger } from './TentMessenger';
import { getOpenMessageContext, messageNotificationMatchesContext, OPEN_MESSAGE_CONTEXT_EVENT } from '../lib/messageOpenState';

type Props = {
  onNavigate: (actionKey: string, metadata?: Record<string, unknown>) => void;
};

function messageSenderId(notification: UserNotification) {
  return String(notification.metadata?.sender_id || notification.actor_id || '').trim();
}

function directMessageArrival(notification: UserNotification) {
  const sourceTable = String(notification.metadata?.source_table || '').toLowerCase();
  return String(notification.notification_type).toLowerCase() === 'direct_message'
    || sourceTable === 'direct_messages'
    || sourceTable === 'tent_messages'
    || Boolean(notification.metadata?.direct_message_id)
    || (Boolean(notification.metadata?.message_id) && !notification.metadata?.group_message_id && Boolean(notification.metadata?.tent_id));
}

export function DoveNotificationArrival({ onNavigate }: Props) {
  const { profile, role } = useAuth();
  const resident = role==='cadet' || role==='sentry';
  const [arrival, setArrival] = useState<UserNotification | null>(null);
  const [opening, setOpening] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [conversation, setConversation] = useState<{ recipient: Profile; tentId?: string } | null>(null);
  const [groupChat, setGroupChat] = useState<{ tentId: string; tentName: string } | null>(null);
  const surfacedRef = useRef(new Set<string>());
  const reviewingRequestRef = useRef<string | null>(null);
  const queuedRef = useRef<UserNotification[]>([]);

  const surface = useCallback((notification: UserNotification) => {
    if (!isDoveArrival(notification) || surfacedRef.current.has(notification.id)) return;
    surfacedRef.current.add(notification.id);
    if (isMessageArrival(notification) && messageNotificationMatchesContext(notification, getOpenMessageContext())) {
      void markNotificationRead(notification.id).catch(() => undefined);
      return;
    }
    setArrival((current) => {
      if (!current) return notification;
      queuedRef.current.push(notification);
      return current;
    });
  }, []);

  useEffect(() => {
    const retireOpenConversation = () => {
      const context = getOpenMessageContext();
      queuedRef.current = queuedRef.current.filter((notification) => {
        if (!isMessageArrival(notification) || !messageNotificationMatchesContext(notification, context)) return true;
        void markNotificationRead(notification.id).catch(() => undefined);
        return false;
      });
      setArrival((current) => {
        if (!current || !isMessageArrival(current) || !messageNotificationMatchesContext(current, context)) return current;
        void markNotificationRead(current.id).catch(() => undefined);
        return queuedRef.current.shift() || null;
      });
    };
    window.addEventListener(OPEN_MESSAGE_CONTEXT_EVENT, retireOpenConversation);
    return () => window.removeEventListener(OPEN_MESSAGE_CONTEXT_EVENT, retireOpenConversation);
  }, []);

  const advanceArrival = useCallback(() => {
    setRequestError('');
    setArrival(queuedRef.current.shift() || null);
  }, []);

  useEffect(() => {
    const reopen = (event: Event) => {
      const request = (event as CustomEvent<UserNotification>).detail;
      if (!request || (!isTentActionRequest(request) && !isTentMessageAccepted(request))) return;
      setRequestError('');
      setArrival(current => {if (current && current.id !== request.id) queuedRef.current.unshift(current); return request;});
    };
    window.addEventListener(OPEN_TENT_REQUEST_EVENT,reopen);
    return () => window.removeEventListener(OPEN_TENT_REQUEST_EVENT,reopen);
  }, []);

  useEffect(() => {
    if (!profile?.id) return;
    let active = true;
    const checkUnread = () => {
      if (document.visibilityState !== 'visible') return;
      void fetchUserNotifications(profile.id, 20).then((notifications) => {
        if (!active) return;
        const recentBoundary = Date.now() - 48 * 60 * 60 * 1000;
        const latest = notifications.find((notification) => (
          !notification.read_at
          && isDoveArrival(notification)
          && !surfacedRef.current.has(notification.id)
          && (isTentActionRequest(notification) || new Date(notification.created_at).getTime() >= recentBoundary)
        ));
        if (latest) surface(latest);
      }).catch(() => undefined);
    };
    const initial = window.setTimeout(checkUnread,900);
    const fallback = window.setInterval(checkUnread,60000);
    window.addEventListener('focus',checkUnread);

    const channel = supabase.channel(`dove_arrivals_${profile.id}`).on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'user_notifications', filter: `recipient_id=eq.${profile.id}` },
      (payload) => surface(payload.new as UserNotification),
    ).on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'user_notifications', filter: `recipient_id=eq.${profile.id}` },
      (payload) => {
        const updated = payload.new as UserNotification;
        if (!updated.read_at || reviewingRequestRef.current === updated.id) return;
        queuedRef.current = queuedRef.current.filter((notification) => notification.id !== updated.id);
        setArrival((current) => current?.id === updated.id ? (queuedRef.current.shift() || null) : current);
      },
    ).subscribe();

    return () => {
      active = false;
      window.clearTimeout(initial);
      window.clearInterval(fallback);
      window.removeEventListener('focus',checkUnread);
      void supabase.removeChannel(channel);
    };
  }, [profile?.id, surface]);

  const openTentConversation = async (senderId: string, tentId: string, createdAt: string) => {
    const {data} = await supabase.rpc('get_tent_group_info',{p_tent_id:tentId});
    const sender = (data as {members?: {user_id:string;name:string;avatar_url:string|null}[]} | null)?.members?.find(candidate => candidate.user_id === senderId);
    setConversation({recipient:{id:senderId,display_name:sender?.name || 'Full Circle member',email:null,avatar_url:sender?.avatar_url || null,whatsapp_number:null,created_at:createdAt},tentId});
  };
  const reviewRequest = async (approve: boolean) => {
    if(!arrival || !profile || opening || !isTentActionRequest(arrival))return;
    setOpening(true);setRequestError('');reviewingRequestRef.current=arrival.id;
    try {
      const {data,error}=await supabase.rpc('review_tent_group_action',{p_request_id:arrival.metadata?.request_id,p_approve:approve});
      if(error)throw error;
      const result=data as {status:string;kind:string;sender_id:string;tent_id:string};
      if(result.status==='approved'&&result.kind==='message'){if(resident)onNavigate('chats',{sender_id:result.sender_id,tent_id:result.tent_id});else await openTentConversation(result.sender_id,result.tent_id,arrival.created_at);}
      advanceArrival();
    } catch(e) {setRequestError((e as {message?:string}).message || 'Unable to review request.');}finally{reviewingRequestRef.current=null;setOpening(false);}
  };

  const openArrival = async () => {
    if (!arrival || !profile || opening) return;
    setOpening(true);
    await markNotificationRead(arrival.id).catch(() => undefined);

    try {
      if (isTentMessageAccepted(arrival)) {
        if(resident)onNavigate('chats', { ...arrival.metadata, sender_id: messageSenderId(arrival) });
        else await openTentConversation(messageSenderId(arrival),String(arrival.metadata?.tent_id||''),arrival.created_at);
        advanceArrival();return;
      }
      if (isQuizArrival(arrival)) {
        advanceArrival();
        onNavigate('quiz', arrival.metadata);
        return;
      }

      if (isResourceGrantArrival(arrival)) {
        advanceArrival();
        onNavigate(arrival.action_key || 'store', arrival.metadata);
        return;
      }

      if (isMessageArrival(arrival) && directMessageArrival(arrival)) {
        const senderId = messageSenderId(arrival);
        if (senderId) {
          const tentId = (
              String(arrival.metadata?.source_table || '').toLowerCase() === 'tent_messages'
              || (Boolean(arrival.metadata?.message_id) && Boolean(arrival.metadata?.tent_id))
            ) ? String(arrival.metadata?.tent_id || '') || undefined : undefined;
          if(resident) onNavigate('chats',{...arrival.metadata,sender_id:senderId,tent_id:tentId});
          else {const candidates=await fetchCampMentionCandidates().catch(()=>[]);const sender=candidates.find(c=>c.user_id===senderId);setConversation({recipient:{id:senderId,display_name:sender?.display_name||'Full Circle member',avatar_url:sender?.avatar_url||null,email:null,whatsapp_number:null,created_at:arrival.created_at},tentId});}
          advanceArrival();
          return;
        }
      }

      const tentId = String(arrival.metadata?.tent_id || '').trim();
      if (tentId) {
        if(resident)onNavigate('tent', arrival.metadata);else setGroupChat({tentId,tentName:arrival.title||'Tent chat'});
        advanceArrival();
        return;
      }

      advanceArrival();
      onNavigate(arrival.action_key || 'tent', arrival.metadata);
    } finally {
      setOpening(false);
    }
  };

  const actionRequest = arrival ? isTentActionRequest(arrival) : false;
  const resourceGrant = arrival ? isResourceGrantArrival(arrival) : false;
  const arenaResult = arrival ? isArenaScheduledResultArrival(arrival) : false;
  const arenaWinnerId = arenaResult ? String(arrival?.metadata?.winner_id || '') : '';
  const arenaWinnerName = arenaResult ? String(arrival?.metadata?.winner_name || 'Arena winner') : '';
  const arenaWinnerAvatar = arenaResult ? String(arrival?.metadata?.winner_avatar_url || '') : '';
  const arenaWinnerTent = arenaResult ? String(arrival?.metadata?.winner_tent_house_id || '') : '';
  const arenaWinnerAmount = arenaResult ? Number(arrival?.metadata?.winner_amount || 0) : 0;
  const denariiGranted = resourceGrant ? Number(arrival?.metadata?.denarii_amount || 0) : 0;
  const relicQuantity = resourceGrant ? Number(arrival?.metadata?.relic_quantity || 0) : 0;
  const relicName = resourceGrant ? String(arrival?.metadata?.relic_name || 'Relic') : '';
  const instructorMessage = resourceGrant ? String(arrival?.metadata?.instructor_message || '').trim() : '';
  const dismissArrival = () => {
    if (arrival && resourceGrant) void markNotificationRead(arrival.id).catch(() => undefined);
    advanceArrival();
  };
  const prompt = arrival && typeof document !== 'undefined' ? createPortal(
    <aside className={`fixed bottom-5 left-1/2 z-[2147483200] w-[min(92vw,26rem)] -translate-x-1/2 overflow-hidden rounded-lg border shadow-2xl backdrop-blur-xl animate-slide-up ${resourceGrant || arenaResult ? 'border-gold/70 bg-surface/98' : 'border-peri/45 bg-surface/96'}`} role="status" aria-live="polite">
      <div className="flex w-full items-center gap-3 px-4 py-3 pr-12 text-left">
        <span className="relative flex h-16 w-16 shrink-0 items-center justify-center">
          {arenaResult ? <UserAvatar userId={arenaWinnerId} name={arenaWinnerName} avatarUrl={arenaWinnerAvatar} loading="eager" showAwardBadge={false} className="h-14 w-14" />
            : <Dove size={62} className="animate-float" />}
          <span className={`absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-surface shadow-md ${resourceGrant || arenaResult ? 'bg-gold text-navy' : 'bg-peri text-white'}`}>
            {arenaResult && arenaWinnerTent ? <TentHouseSymbol houseId={arenaWinnerTent} size={19} /> : arenaResult ? <Coins size={15} /> : resourceGrant ? <Gift size={15} /> : isQuizArrival(arrival) ? <FileQuestion size={15} /> : <Mail size={15} />}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className={`flex items-center gap-1 text-[10px] font-black uppercase ${resourceGrant || arenaResult ? 'text-gold' : 'text-peri'}`}>
            {(resourceGrant || arenaResult) && <Sparkles size={11} />} {arenaResult ? 'Arena result' : resourceGrant ? 'Instructor gift' : 'Delivered by the Dove'}
          </span>
          <strong className="mt-0.5 block text-sm font-bold text-ink">{arrival.title}</strong>
          <span className={`mt-0.5 block text-xs leading-relaxed text-stone ${resourceGrant || actionRequest ? '' : 'line-clamp-2'}`}>{arrival.body}</span>
          {arenaResult && <span className="mt-2 inline-flex items-center gap-1.5 text-sm font-black text-ink"><Coins size={15} className="text-gold" /> {arenaWinnerName} · {arenaWinnerAmount.toLocaleString()} Denarii</span>}
          {resourceGrant && (denariiGranted > 0 || relicQuantity > 0) && (
            <span className="mt-2 flex flex-wrap gap-1.5">
              {denariiGranted > 0 && <span className="inline-flex items-center gap-1 rounded-full border border-gold/35 bg-gold/10 px-2 py-1 text-[10px] font-black text-ink"><Coins size={12} className="text-gold" /> {denariiGranted.toLocaleString()} Denarii</span>}
              {relicQuantity > 0 && <span className="inline-flex items-center gap-1 rounded-full border border-peri/30 bg-peri-soft px-2 py-1 text-[10px] font-black text-ink"><Gem size={12} className="text-peri" /> {relicQuantity.toLocaleString()} x {relicName}</span>}
            </span>
          )}
          {instructorMessage && <span className="mt-2 block rounded-md border-l-2 border-gold bg-gold/10 px-2.5 py-2 text-xs italic leading-relaxed text-ink">&ldquo;{instructorMessage}&rdquo;</span>}
          {actionRequest ? <span className="mt-2 flex flex-wrap gap-2"><button type="button" className="btn-primary px-3 py-1.5 text-xs" disabled={opening} onClick={()=>void reviewRequest(true)}>{opening?'Please wait...':'Approve'}</button><button type="button" className="btn-secondary px-3 py-1.5 text-xs" disabled={opening} onClick={()=>void reviewRequest(false)}>Deny</button></span> : <button type="button" onClick={() => void openArrival()} disabled={opening} className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-bold text-peri">
              {opening ? <Loader2 size={11} className="animate-spin" /> : arenaResult ? <Coins size={11} /> : resourceGrant ? <Gift size={11} /> : isQuizArrival(arrival) ? <FileQuestion size={11} /> : <Mail size={11} />}
              {opening ? 'Opening...' : arenaResult ? 'Open Arena' : resourceGrant ? 'View resources' : isQuizArrival(arrival) ? 'Open Weekly Quiz' : 'Open message'}
            </button>}
            {requestError&&<span role="alert" className="mt-1 block text-xs text-coral">{requestError}</span>}
        </span>
      </div>
      <button type="button" onClick={dismissArrival} className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-md text-stone hover:bg-surface-2 hover:text-ink" aria-label="Dismiss notification"><X size={16} /></button>
    </aside>,
    document.body,
  ) : null;

  return (
    <>
      {prompt}
      {conversation && profile && (
        <TentMessenger recipient={conversation.recipient} senderId={profile.id} tentId={conversation.tentId} onClose={() => setConversation(null)} />
      )}
      {groupChat && profile && (
        <TentGroupMessenger tentId={groupChat.tentId} senderId={profile.id} tentName={groupChat.tentName} onClose={() => setGroupChat(null)} />
      )}
    </>
  );
}
